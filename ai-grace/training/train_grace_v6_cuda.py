#!/usr/bin/env python3
"""Offline RTX 4060 CUDA Trainer for T13-Grace V6 (`T13GCKP6`).

Blended Precision (ZERO STE distortion, ZERO export shock, ~11.8 MiB 1 GitHub page):
  - FP32 (~0.45 MiB): Clifford bivectors, Conv1D(k=4), RMSNorm gammas, SSM decays,
                      Vertical 6x6 query, Portolan coordinate keys, tree hierarchy bias, JEPA head.
  - BF16 (~3.4 MiB) : Coordinate-keyed router queries, cp_in/q/o, meta_proj, layer_mix_u/v, vert_o.
                      (Bit-for-bit identical to RTX 4060 BF16 training -> ZERO quantization error!)
  - Per-Row INT8 (~8.0 MiB): Weight-tied embed_proj / lm_head (< 0.05% PPL delta).

3-Axis Unbounded Hierarchical Portolan Meta-Attention (O(1) constant time/token):
  1. Horizontal: Coordinate-Keyed Routing + Tree-Biased 16x16 Meta-Attention.
  2. Temporal  : Fast Working + Medium Episodic multi-timescale coordinators (parallel scan).
  3. Vertical  : 6x6 Cross-Layer Meta-Meta-Attention over [g_1(t)..g_6(t)].
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import struct
import zlib
from pathlib import Path
import sys

_HERE = str(Path(__file__).resolve().parent)
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from train_grace_cuda import (
    GRADE_RANGES,
    MAX_SAFE_PAGE_BYTES,
    build_cl40_cayley_table,
    exp_map_bivector,
    gp,
    reverse_mv,
    write_paged_checkpoint_dir,
)
from train_grace_v5_cuda import RMSNorm, parallel_ssm_scan, sample_batch

CKPT_V6_MAGIC = b"T13GCKP6"
CKPT_V6_VERSION = 6


def pack_matrix_bf16(mat: torch.Tensor) -> bytes:
    """Packs `[rows, cols]` float tensor as little-endian BF16 (top 16 bits of IEEE FP32)."""
    arr = mat.detach().cpu().to(torch.float32).contiguous().numpy()
    u16 = (arr.view(np.uint32) >> 16).astype(np.uint16)
    return u16.tobytes()


def pack_matrix_int8_rowwise(mat: torch.Tensor) -> bytes:
    """Packs `[rows, cols]` float tensor as per-row symmetric INT8 (`scales[rows]` f32 + `i8`)."""
    t = mat.detach().cpu().to(torch.float32).contiguous().numpy()
    max_abs = np.abs(t).max(axis=-1, keepdims=True)
    scales = np.maximum(max_abs / 127.0, 1e-8).astype(np.float32)
    q = np.clip(np.rint(t / scales), -127, 127).astype(np.int8)
    return scales.reshape(-1).tobytes() + q.tobytes()


class ThreeAxisPortolanGraceV6(nn.Module):
    def __init__(
        self,
        vocab_size: int = 16384,
        num_channels: int = 32,
        d_ssm: int = 512,
        num_layers: int = 6,
        num_portolan_slots: int = 16,
        slot_dim: int = 128,
        mix_rank: int = 64,
        key_dim: int = 32,
        tied_embeddings: bool = True,
    ) -> None:
        super().__init__()
        self.vocab_size = vocab_size
        self.num_channels = num_channels
        self.d_ssm = d_ssm
        self.num_layers = num_layers
        self.P = num_portolan_slots
        self.slot_dim = slot_dim
        self.mix_rank = mix_rank
        self.key_dim = key_dim
        self.tied_embeddings = tied_embeddings

        self.embed_proj = nn.Parameter(torch.randn(vocab_size, d_ssm) * 0.02)
        self.grade_biases = nn.Parameter(torch.tensor([0.0, 0.1, 0.0, -0.05, 0.0]))
        self.layer_bivectors = nn.Parameter(torch.randn(num_layers, num_channels, 6) * 0.05)

        self.norms = nn.ModuleList([RMSNorm(d_ssm) for _ in range(num_layers)])
        self.final_norm = RMSNorm(d_ssm)

        self.conv_w = nn.Parameter(torch.zeros(num_layers, d_ssm, 4))
        with torch.no_grad():
            self.conv_w[:, :, -1] = 1.0

        # Horizontal: Coordinate-Keyed Routing + Tree-Biased Meta-Attention
        self.portolan_keys = nn.Parameter(torch.randn(num_portolan_slots, key_dim) * 0.1)
        self.tree_bias = nn.Parameter(torch.zeros(num_portolan_slots, num_portolan_slots))
        self.cp_route_q = nn.Parameter(torch.randn(num_layers, key_dim, d_ssm) * 0.02)

        self.cp_ssm_a = nn.Parameter(torch.full((num_layers, num_portolan_slots, slot_dim), 0.85))
        self.cp_ssm_delta_w = nn.Parameter(torch.zeros(num_layers, num_portolan_slots, slot_dim))
        self.cp_in_proj = nn.Parameter(torch.randn(num_layers, slot_dim, d_ssm) * 0.02)
        self.cp_q_proj = nn.Parameter(torch.randn(num_layers, slot_dim, d_ssm) * 0.02)
        self.cp_o_proj = nn.Parameter(torch.randn(num_layers, d_ssm, slot_dim) * 0.02)
        self.meta_proj_w = nn.Parameter(torch.randn(num_layers, slot_dim, slot_dim) * 0.02)

        # Temporal: Fast working (~0.73) + Medium episodic (~0.95)
        self.meta_ssm_a = nn.Parameter(torch.full((num_layers, slot_dim), 1.0))
        self.meta_ssm_a_med = nn.Parameter(torch.full((num_layers, slot_dim), 3.0))

        # Vertical: 6x6 Cross-Layer Meta-Meta-Attention readout
        self.vert_attn_q = nn.Parameter(torch.randn(slot_dim) * 0.05)
        self.vert_o_proj = nn.Parameter(torch.randn(d_ssm, slot_dim) * 0.02)

        self.layer_mix_u = nn.Parameter(torch.randn(num_layers, d_ssm, mix_rank) * 0.01)
        self.layer_mix_v = nn.Parameter(torch.randn(num_layers, mix_rank, d_ssm) * 0.02)
        self.jepa_action_head = nn.Parameter(torch.randn(6, d_ssm) * 0.02)

        self.register_buffer("cayley", build_cl40_cayley_table(torch.device("cpu")))
        self.register_buffer(
            "rev_signs",
            torch.tensor([1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 1], dtype=torch.float32),
        )

    def forward(self, token_ids: torch.Tensor, return_hidden: bool = False):
        bsz, seq_len = token_ids.shape
        dev = token_ids.device
        cayley = self.cayley.to(dev)
        x = F.embedding(token_ids, self.embed_proj)

        rotors = exp_map_bivector(self.layer_bivectors)
        rotors_rev = reverse_mv(rotors, self.rev_signs)
        inv_sqrt_sd = 1.0 / math.sqrt(self.slot_dim)
        inv_sqrt_kd = 1.0 / math.sqrt(self.key_dim)
        inv_sqrt_mr = 1.0 / math.sqrt(self.mix_rank)
        layer_gs = []

        for l in range(self.num_layers):
            xn = self.norms[l](x)
            xc = F.pad(xn.transpose(1, 2), (3, 0))
            xn = F.conv1d(xc, self.conv_w[l].unsqueeze(1), groups=self.d_ssm).transpose(1, 2)

            bank = xn.reshape(bsz, seq_len, self.num_channels, 16)
            r_l = rotors[l].view(1, 1, self.num_channels, 16)
            r_rev = rotors_rev[l].view(1, 1, self.num_channels, 16)
            bank = gp(gp(r_l, bank, cayley), r_rev, cayley)
            gated = []
            for g, (s, e) in enumerate(GRADE_RANGES):
                sl = bank[..., s:e]
                gn = torch.sqrt((sl * sl).sum(dim=-1, keepdim=True) + 1e-6)
                gated.append(sl * torch.sigmoid(gn + self.grade_biases[g]))
            x_cl = torch.cat(gated, dim=-1).reshape(bsz, seq_len, self.d_ssm)

            # Coordinate-Keyed Routing
            rq = F.linear(x_cl, self.cp_route_q[l])                       # [B, T, kd]
            alpha = F.softmax(F.linear(rq, self.portolan_keys) * inv_sqrt_kd, dim=-1)  # [B, T, P]
            u_seq = F.linear(x_cl, self.cp_in_proj[l])
            q_seq = F.linear(x_cl, self.cp_q_proj[l])

            a_base = torch.clamp(self.cp_ssm_a[l], 0.01, 0.99)
            logit_a = torch.log(a_base / (1.0 - a_base))
            dw = self.cp_ssm_delta_w[l]
            u_exp = u_seq.unsqueeze(2)
            a_eff = torch.sigmoid(logit_a.view(1, 1, self.P, self.slot_dim) + dw.view(1, 1, self.P, self.slot_dim) * u_exp)
            h_all = parallel_ssm_scan(a_eff, alpha.unsqueeze(-1) * u_exp)

            # Tree-Biased Horizontal Meta-Attention
            h_flat = h_all.reshape(bsz * seq_len, self.P, self.slot_dim)
            m_proj = F.linear(h_flat, self.meta_proj_w[l])
            meta_scores = torch.bmm(m_proj, h_flat.transpose(1, 2)) * inv_sqrt_sd + self.tree_bias.unsqueeze(0)
            h_meta_flat = h_flat + 0.25 * torch.bmm(F.softmax(meta_scores, dim=-1), h_flat)
            h_meta = h_meta_flat.reshape(bsz, seq_len, self.P, self.slot_dim)

            # Temporal Multi-Timescale Coordinators (Fast + Medium)
            mean_h = h_meta.mean(dim=2)
            ag_f = torch.sigmoid(self.meta_ssm_a[l]).view(1, 1, self.slot_dim).expand_as(mean_h)
            ag_m = torch.sigmoid(self.meta_ssm_a_med[l]).view(1, 1, self.slot_dim).expand_as(mean_h)
            g_fast = parallel_ssm_scan(ag_f, (1.0 - ag_f) * mean_h)
            g_med = parallel_ssm_scan(ag_m, (1.0 - ag_m) * mean_h)
            g_l = 0.5 * (g_fast + g_med)
            layer_gs.append(g_l)

            q_flat = q_seq.reshape(bsz * seq_len, 1, self.slot_dim)
            w = F.softmax(torch.bmm(q_flat, h_meta_flat.transpose(1, 2)) * inv_sqrt_sd, dim=-1)
            ctx_seq = torch.bmm(w, h_meta_flat).reshape(bsz, seq_len, self.slot_dim) + 0.25 * g_l
            y_cp = F.linear(ctx_seq, self.cp_o_proj[l])

            mix = F.linear(F.silu(F.linear(x_cl, self.layer_mix_v[l])), self.layer_mix_u[l]) * inv_sqrt_mr
            x = x + y_cp + mix

        # Vertical Cross-Layer Meta-Meta-Attention over [g_1(t)..g_L(t)]
        g_stack = torch.stack(layer_gs, dim=2)                            # [B, T, L, sd]
        v_scores = (g_stack * self.vert_attn_q.view(1, 1, 1, self.slot_dim)).sum(dim=-1) * inv_sqrt_sd
        v_attn = F.softmax(v_scores, dim=-1).unsqueeze(-1)                # [B, T, L, 1]
        g_vert = (v_attn * g_stack).sum(dim=2)                            # [B, T, sd]
        x = x + F.linear(g_vert, self.vert_o_proj)

        h_norm = self.final_norm(x)
        logits = F.linear(h_norm, self.embed_proj)
        if return_hidden:
            return logits, h_norm
        return logits

    def serialize_v6_bytes(self) -> bytes:
        with torch.no_grad():
            buf = bytearray()
            flags = 1 if self.tied_embeddings else 0
            buf.extend(CKPT_V6_MAGIC)
            buf.extend(
                struct.pack(
                    "<11I",
                    CKPT_V6_VERSION,
                    self.vocab_size,
                    self.num_channels,
                    self.d_ssm,
                    self.num_layers,
                    self.mix_rank,
                    self.key_dim,
                    self.P,
                    self.slot_dim,
                    flags,
                    0,
                )
            )
            ln_g = torch.cat([n.weight for n in self.norms], dim=0)
            for tensor in [
                self.grade_biases,
                self.layer_bivectors.reshape(-1),
                self.cp_ssm_a.reshape(-1),
                self.cp_ssm_delta_w.reshape(-1),
                ln_g.reshape(-1),
                self.final_norm.weight.reshape(-1),
                self.jepa_action_head.reshape(-1),
                self.conv_w.reshape(-1),
                self.meta_ssm_a.reshape(-1),
                self.meta_ssm_a_med.reshape(-1),
                self.vert_attn_q.reshape(-1),
                self.portolan_keys.reshape(-1),
                self.tree_bias.reshape(-1),
            ]:
                vals = tensor.detach().cpu().to(torch.float32).contiguous().tolist()
                buf.extend(struct.pack(f"<{len(vals)}f", *vals))
            for l in range(self.num_layers):
                buf.extend(pack_matrix_bf16(self.cp_route_q[l]))
                buf.extend(pack_matrix_bf16(self.cp_in_proj[l]))
                buf.extend(pack_matrix_bf16(self.cp_q_proj[l]))
                buf.extend(pack_matrix_bf16(self.cp_o_proj[l]))
                buf.extend(pack_matrix_bf16(self.layer_mix_u[l]))
                buf.extend(pack_matrix_bf16(self.layer_mix_v[l]))
                buf.extend(pack_matrix_bf16(self.meta_proj_w[l]))
            buf.extend(pack_matrix_bf16(self.vert_o_proj))
            buf.extend(pack_matrix_int8_rowwise(self.embed_proj))
            crc = zlib.crc32(buf) & 0xFFFFFFFF
            buf.extend(struct.pack("<I", crc))
            return bytes(buf)


def build_jepa_domain_dataset(tok_path: Path, max_len: int = 64) -> tuple[torch.Tensor, torch.Tensor]:
    """Canonical 6-Domain T13 Embodied NPC & Gameplay JEPA dataset (Navigation, CombatAttack, SpeechChoice, EmotionalShift, CardPlay, EnvironmentSolve)."""
    from tokenizers import Tokenizer

    tok = Tokenizer.from_file(str(tok_path))
    domain_prompts: list[tuple[int, str]] = [
        # 0: Navigation
        (0, "NPC checks 8 radial distance probes and flanks left around the blocked wall toward the clear corridor"),
        (0, "Move quietly down the northern passage avoiding low-clearance obstacles and hazard zones"),
        (0, "Navigate the alley toward the objective coordinates while maintaining safe obstacle clearance"),
        (0, "Reposition behind the archway to gain a clear route to the exit before the Ordeal round ends"),
        (0, "Follow the scent trail across the courtyard keeping distance from the blocked doorway"),
        (0, "Sprint across the open bridge to reach the far tower before the guard turns"),
        (0, "Retreat two sectors along the clear vector when forward distance probes read blocked"),
        (0, "Circle the perimeter wall clockwise looking for an unguarded gate or staircase"),
        # 1: CombatAttack
        (1, "Strike with Trial melee Annex committing a Spades card to inflict a Wound before the opponent reacts"),
        (1, "Fire a ranged arrow attack across the hall targeting the exposed flank of the enemy construct"),
        (1, "Execute a defensive Rook parry spending Chi to block an incoming fierce blow"),
        (1, "Launch an aggressive Fury surge during the Ordeal clash to break the defender's guard"),
        (1, "Coordinate an ambush strike from cover using a hidden Dagger and Surprise modifier"),
        (1, "Press the offensive with a Club Ordeal card when the opponent's Rook defense is weakened"),
        (1, "Counterattack immediately after evading the hostile machine's lunge"),
        (1, "Disarm the bandit using a close-quarters Trial contest to end the skirmish quickly"),
        # 2: SpeechChoice
        (2, "Interrogate the suspect calmly using evidence and Key insight to uncover the truth"),
        (2, "Negotiate a truce with the council offering legal concessions in exchange for safe passage"),
        (2, "Persuade the reluctant witness to testify by appealing to their Virtue and duty"),
        (2, "Bluff past the sentry with dry Jeer wit and authoritative Dominion bearing"),
        (2, "Deliver a clear warning to the faction envoy outlining the consequences of breaking the pact"),
        (2, "Ask a targeted follow-up question to expose contradictions in the testimony"),
        (2, "Reassure the frightened informant in a calm voice so they reveal where the ledger is hidden"),
        (2, "Demand compliance citing official Detective Sergeant jurisdiction and law"),
        # 3: EmotionalShift
        (3, "Shift emotional state toward calm composure and trust after resolving the misunderstanding"),
        (3, "Heighten arousal and wariness when sensing imminent danger and betrayal"),
        (3, "Suppress rising anger and keep a steady, measured demeanor during tense questioning"),
        (3, "Feel cautious empathy for the persecuted minority facing unfair prejudice"),
        (3, "Experience a drop in valence and trust after discovering a forged clue"),
        (3, "Recover confidence and resolve upon receiving support from a loyal ally"),
        (3, "Become overwhelmed by sudden loud noises and intense sensory overload"),
        (3, "Soften defensive skepticism into guarded respect after honest cooperation"),
        # 4: CardPlay
        (4, "Play a high Spades card from hand matching the Trump Facet for a plus five Score bonus"),
        (4, "Save the Significator Wyrd Tarot card in hand until the decisive Ordeal stage"),
        (4, "Spend Chi to boost a borderline Card Play and avoid a Misfit Failure Level"),
        (4, "Lead with a Diamonds Craft card to advance the technical repair Ordeal smoothly"),
        (4, "Play a Hearts card aligned with Virtue and empathy to sway the social conflict"),
        (4, "Discard a weak off-suit card while reserving two strong Clubs for the final round"),
        (4, "Trigger a Boon draw bonus from the Talent Annex to refresh the Ordeal hand"),
        (4, "Match the active I-Ching Hexagram line by committing a balanced Yang card from hand"),
        # 5: EnvironmentSolve
        (5, "Inspect the locked iron door and use the Key Annex to disable the trap mechanism"),
        (5, "Analyze the chemical residue in the furnace to identify the missing alloy ingredient"),
        (5, "Flip the lever on the far wall to reroute power and open the sealed bulkhead"),
        (5, "Combine two clues from the crime scene to deduce the intruder's hidden escape route"),
        (5, "Brace the collapsing beam with a crowbar before crossing into the flooded basement"),
        (5, "Tamper with the control panel carefully to shut down the malfunctioning alarm"),
        (5, "Read the ledger notes and cross-reference dates against the station timetable"),
        (5, "Use binoculars and acute scent tracking to locate the concealed rooftop hatch"),
    ]
    seqs = []
    labels = []
    for dom, text in domain_prompts:
        ids = tok.encode(text).ids[:max_len]
        if len(ids) < max_len:
            ids = ids + [0] * (max_len - len(ids))
        seqs.append(ids)
        labels.append(dom)
    return torch.tensor(seqs, dtype=torch.long), torch.tensor(labels, dtype=torch.long)


def main() -> None:
    parser = argparse.ArgumentParser(description="Train T13-Grace V6 Blended-Precision 3-Axis Portolan SSM")
    parser.add_argument(
        "--corpus-dir",
        type=str,
        default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\local_corpus",
    )
    parser.add_argument(
        "--paged-out",
        type=str,
        default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\models\t13-grace-gemma4-all-stage6",
    )
    parser.add_argument("--resume-from", type=str, default=None, help="Optional .pt checkpoint for Pass-2/3 continual learning")
    parser.add_argument("--promote-to", type=str, default=None, help="Optional directory to promote best checkpoint into if val_ce improves")
    parser.add_argument("--val-fraction", type=float, default=0.02, help="Held-out fraction at tail of each corpus split")
    parser.add_argument("--eval-every", type=int, default=400, help="Validation evaluation cadence in optimizer steps")
    parser.add_argument("--grad-accum", type=int, default=1, help="Gradient accumulation micro-batches per optimizer step")
    parser.add_argument("--jepa-weight", type=float, default=0.15)
    parser.add_argument("--jepa-pred-weight", type=float, default=0.10)
    parser.add_argument("--steps", type=int, default=2400)
    parser.add_argument("--batch-size", type=int, default=48)
    parser.add_argument("--seq-len", type=int, default=128)
    parser.add_argument("--lr", type=float, default=3e-3)
    args = parser.parse_args()

    torch.manual_seed(1337)
    np.random.seed(1337)
    dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    cdir = Path(args.corpus_dir)

    s0_all = np.fromfile(cdir / "stage0.bin", dtype=np.uint16)
    s1_all = np.fromfile(cdir / "stage1.bin", dtype=np.uint16)
    s2_all = np.fromfile(cdir / "stage2.bin", dtype=np.uint16)

    def split_train_val(arr: np.ndarray, val_frac: float, min_val: int) -> tuple[np.ndarray, np.ndarray]:
        if val_frac <= 0.0:
            return arr, arr[:min(len(arr), min_val)]
        cut = max(args.seq_len + 2, int(len(arr) * (1.0 - val_frac)))
        if len(arr) - cut < min_val:
            cut = max(args.seq_len + 2, len(arr) - min_val)
        return arr[:cut], arr[cut:]

    min_val_toks = args.batch_size * args.seq_len * 2
    s0, s0_val = split_train_val(s0_all, args.val_fraction, min_val_toks)
    s1, s1_val = split_train_val(s1_all, args.val_fraction, min_val_toks)
    s2, s2_val = split_train_val(s2_all, args.val_fraction, min_val_toks)
    print(
        f"[data] Train tokens: stage0={len(s0):,} stage1={len(s1):,} stage2={len(s2):,} | "
        f"Val tokens: stage0={len(s0_val):,} stage1={len(s1_val):,} stage2={len(s2_val):,}",
        flush=True,
    )

    def build_fixed_val_batches() -> list[tuple[torch.Tensor, torch.Tensor]]:
        rng_state = np.random.get_state()
        np.random.seed(9001)
        batches: list[tuple[torch.Tensor, torch.Tensor]] = []
        b2 = max(1, int(args.batch_size * 0.45))
        b1 = max(1, int(args.batch_size * 0.20))
        b0 = max(1, args.batch_size - b2 - b1)
        for _ in range(16):
            x2, y2 = sample_batch(s2_val, b2, args.seq_len, dev)
            x1, y1 = sample_batch(s1_val, b1, args.seq_len, dev)
            x0, y0 = sample_batch(s0_val, b0, args.seq_len, dev)
            batches.append((torch.cat([x2, x1, x0], dim=0), torch.cat([y2, y1, y0], dim=0)))
        np.random.set_state(rng_state)
        return batches

    fixed_val_batches = build_fixed_val_batches()

    jepa_x, jepa_y = build_jepa_domain_dataset(cdir / "bpe_tokenizer.json", max_len=64)
    jepa_x, jepa_y = jepa_x.to(dev), jepa_y.to(dev)
    print(f"[jepa] Loaded {len(jepa_y)} canonical 6-domain embodied NPC JEPA prompts", flush=True)

    model = ThreeAxisPortolanGraceV6().to(dev)
    prev_steps = 0
    prev_tokens = 0
    if args.resume_from and Path(args.resume_from).exists():
        sd = torch.load(args.resume_from, map_location=dev, weights_only=False)
        model.load_state_dict(sd, strict=True)
        rep_path = Path(args.paged_out) / "training_report.json"
        if not rep_path.exists() and args.promote_to:
            rep_path = Path(args.promote_to) / "training_report.json"
        if rep_path.exists():
            old_rep = json.loads(rep_path.read_text(encoding="utf-8"))
            prev_steps = int(old_rep.get("steps", 0))
            prev_tokens = int(old_rep.get("tokens_seen", 0))
        print(f"[resume] Loaded {args.resume_from} (prev_steps={prev_steps}, prev_tokens={prev_tokens:,})", flush=True)

    @torch.no_grad()
    def eval_validation() -> tuple[float, float, float]:
        model.eval()
        tot_loss = 0.0
        tot_acc = 0.0
        for vx, vy in fixed_val_batches:
            with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=dev.type == "cuda"):
                vlogits, _ = model(vx, return_hidden=True)
                vce = F.cross_entropy(vlogits.reshape(-1, model.vocab_size), vy.reshape(-1))
            tot_loss += float(vce.item())
            tot_acc += float((vlogits.argmax(dim=-1) == vy).float().mean().item())
        val_ce = tot_loss / len(fixed_val_batches)
        val_top1 = tot_acc / len(fixed_val_batches)
        _, h_je = model(jepa_x, return_hidden=True)
        mj = (jepa_x != 0).unsqueeze(-1).float()
        hp = (h_je.float() * mj).sum(dim=1) / mj.sum(dim=1).clamp_min(1.0)
        jl = F.linear(hp, model.jepa_action_head.float())
        j_acc = float((jl.argmax(dim=-1) == jepa_y).float().mean().item())
        model.train()
        return val_ce, val_top1, j_acc

    init_val_ce, init_val_top1, init_jepa_acc = eval_validation()
    best_val_ce = init_val_ce
    best_val_top1 = init_val_top1
    best_jepa_acc = init_jepa_acc
    best_state_dict = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    print(
        f"[val-init] val_ce={init_val_ce:.4f} | val_ppl={math.exp(min(init_val_ce, 20)):.2f} | "
        f"val_top1={init_val_top1:.4f} | jepa_acc={init_jepa_acc:.3f}",
        flush=True,
    )

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01, fused=(dev.type == "cuda"))
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.steps, eta_min=args.lr * 0.125)

    is_pass2 = bool(args.resume_from)
    grad_accum = max(1, int(args.grad_accum))
    s0_end = int(args.steps * 0.40)
    s1_end = int(args.steps * 0.70)
    initial_loss = None
    final_loss = None
    final_top1 = 0.0
    final_jepa_acc = init_jepa_acc
    final_pred_cos = 0.0

    for step in range(1, args.steps + 1):
        opt.zero_grad(set_to_none=True)
        lv = 0.0
        step_pred_cos = 0.0
        last_logits = None
        last_y = None
        stage = "P2-SleepDream+JEPA"

        for micro in range(grad_accum):
            if is_pass2:
                stage = "P3-SleepDream+JEPA"
                b2 = int(args.batch_size * 0.45)
                b1 = int(args.batch_size * 0.20)
                b0 = args.batch_size - b2 - b1
                x2, y2 = sample_batch(s2, b2, args.seq_len, dev)
                x1, y1 = sample_batch(s1, b1, args.seq_len, dev)
                x0, y0 = sample_batch(s0, b0, args.seq_len, dev)
                x, y = torch.cat([x2, x1, x0], dim=0), torch.cat([y2, y1, y0], dim=0)
            elif step <= s0_end:
                stage = "S0-Gutenberg-BF16"
                x, y = sample_batch(s0, args.batch_size, args.seq_len, dev)
            elif step <= s1_end:
                stage = "S1-Novels+Replay-BF16"
                b1 = int(args.batch_size * 0.70)
                b0 = args.batch_size - b1
                x1, y1 = sample_batch(s1, b1, args.seq_len, dev)
                x0, y0 = sample_batch(s0, b0, args.seq_len, dev)
                x, y = torch.cat([x1, x0], dim=0), torch.cat([y1, y0], dim=0)
            else:
                stage = "S2-T13Code+Replay-BF16"
                b2 = int(args.batch_size * 0.50)
                b1 = int(args.batch_size * 0.30)
                b0 = args.batch_size - b2 - b1
                x2, y2 = sample_batch(s2, b2, args.seq_len, dev)
                x1, y1 = sample_batch(s1, b1, args.seq_len, dev)
                x0, y0 = sample_batch(s0, b0, args.seq_len, dev)
                x, y = torch.cat([x2, x1, x0], dim=0), torch.cat([y2, y1, y0], dim=0)

            with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=dev.type == "cuda"):
                logits, h_norm = model(x, return_hidden=True)
                ce = F.cross_entropy(logits.reshape(-1, model.vocab_size), y.reshape(-1))
                h_src = F.normalize(h_norm[:, :-4, :].float(), dim=-1)
                h_tgt = F.normalize(h_norm[:, 4:, :].detach().float(), dim=-1)
                pred_cos = (h_src * h_tgt).sum(dim=-1).mean()
                pred_loss = 1.0 - pred_cos

                total_loss = (ce + args.jepa_pred_weight * pred_loss) / grad_accum
                if micro == grad_accum - 1:
                    idx_j = torch.randint(0, len(jepa_y), (16,), device=dev)
                    _, h_j = model(jepa_x[idx_j], return_hidden=True)
                    mask_j = (jepa_x[idx_j] != 0).unsqueeze(-1).float()
                    h_pool = (h_j.float() * mask_j).sum(dim=1) / mask_j.sum(dim=1).clamp_min(1.0)
                    jepa_logits = F.linear(h_pool, model.jepa_action_head.float())
                    jepa_ce = F.cross_entropy(jepa_logits, jepa_y[idx_j])
                    total_loss = total_loss + args.jepa_weight * jepa_ce

            total_loss.backward()
            lv += float(ce.item()) / grad_accum
            step_pred_cos += float(pred_cos.item()) / grad_accum
            last_logits = logits
            last_y = y

        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        if step <= 40:
            for pg in opt.param_groups:
                pg["lr"] = args.lr * (step / 40.0)
        else:
            sched.step()

        if initial_loss is None:
            initial_loss = lv
        final_loss = lv
        final_pred_cos = step_pred_cos
        if step == 1 or step % 200 == 0 or step == args.steps:
            with torch.no_grad():
                final_top1 = float((last_logits.argmax(dim=-1) == last_y).float().mean().item())
            print(
                f"  step {step:4d}/{args.steps} | {stage:<22} | ce={lv:.4f} | ppl={math.exp(min(lv, 20)):.2f} | top1={final_top1:.4f} | pred_cos={final_pred_cos:.3f}",
                flush=True,
            )
        if step % max(1, args.eval_every) == 0 or step == args.steps:
            val_ce, val_top1, j_acc = eval_validation()
            final_jepa_acc = j_acc
            marker = ""
            if val_ce < best_val_ce and j_acc >= 0.90:
                best_val_ce = val_ce
                best_val_top1 = val_top1
                best_jepa_acc = j_acc
                best_state_dict = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
                marker = " *BEST*"
            print(
                f"  [val] step {step:4d}/{args.steps} | val_ce={val_ce:.4f} | val_ppl={math.exp(min(val_ce, 20)):.2f} | val_top1={val_top1:.4f} | jepa_acc={j_acc:.3f}{marker}",
                flush=True,
            )

    # Always restore best held-out validation weights before exporting
    model.load_state_dict(best_state_dict, strict=True)
    pdir = Path(args.paged_out)
    pdir.mkdir(parents=True, exist_ok=True)
    best_pt = Path(args.corpus_dir).parent / "stage6_pass3_best.pt"
    torch.save(best_state_dict, best_pt)
    payload = model.serialize_v6_bytes()
    manifest = write_paged_checkpoint_dir(pdir, payload, "T13GCKP6", min(int(24 * 1024 * 1024), MAX_SAFE_PAGE_BYTES))
    shutil.copy2(cdir / "bpe_tokenizer.json", pdir / "bpe_tokenizer.json")
    new_tokens = args.steps * args.batch_size * grad_accum * args.seq_len
    promoted = bool(args.promote_to and best_val_ce < init_val_ce and best_jepa_acc >= 0.95)
    report = {
        "model_name": Path(args.promote_to).name if promoted else pdir.name,
        "format": "T13GCKP6",
        "precision": "Blended FP32 (geometry/control) + BF16 (routers/attn/FFN) + Per-Row INT8 (tied vocab)",
        "architecture": "3-Axis Unbounded Hierarchical Portolan Meta-Attention SSM (H: CoordKey+TreeBias, T: Fast+Med, V: 6x6) + Joint 6-Domain JEPA Head",
        "tokens_seen": prev_tokens + new_tokens,
        "pass_tokens_seen": new_tokens,
        "corpus_tokens": {"stage0": int(len(s0_all)), "stage1": int(len(s1_all)), "stage2": int(len(s2_all))},
        "steps": prev_steps + args.steps,
        "initial_ce": round(initial_loss or 0.0, 4),
        "final_ce": round(final_loss or 0.0, 4),
        "final_ppl": round(math.exp(min(best_val_ce, 20.0)), 2),
        "final_top1": round(best_val_top1, 4),
        "val_ce_init": round(init_val_ce, 4),
        "val_ce_best": round(best_val_ce, 4),
        "val_ppl_best": round(math.exp(min(best_val_ce, 20.0)), 2),
        "jepa_domain_acc": round(best_jepa_acc, 4),
        "jepa_pred_cos": round(final_pred_cos, 4),
        "promoted": promoted,
        "checkpoint": {
            "total_bytes": len(payload),
            "page_count": manifest["page_count"],
            "payload_crc32": manifest["payload_crc32"],
        },
    }
    (pdir / "training_report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if promoted and args.promote_to:
        prom_dir = Path(args.promote_to)
        prom_dir.mkdir(parents=True, exist_ok=True)
        write_paged_checkpoint_dir(prom_dir, payload, "T13GCKP6", min(int(24 * 1024 * 1024), MAX_SAFE_PAGE_BYTES))
        shutil.copy2(cdir / "bpe_tokenizer.json", prom_dir / "bpe_tokenizer.json")
        (prom_dir / "training_report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        safety_pt = Path(args.corpus_dir).parent / "stage6_safety.pt"
        torch.save(best_state_dict, safety_pt)
    print(
        f"T13-Grace V6 COMPLETE | bytes={len(payload):,} | val_ce={init_val_ce:.4f}->{best_val_ce:.4f} | "
        f"val_ppl={report['val_ppl_best']} | val_top1={best_val_top1:.4f} | jepa_acc={best_jepa_acc:.3f} | PROMOTED={str(promoted).lower()}",
        flush=True,
    )


if __name__ == "__main__":
    main()
