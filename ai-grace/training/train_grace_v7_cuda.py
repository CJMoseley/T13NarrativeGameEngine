#!/usr/bin/env python3
"""Offline RTX 4060 CUDA Trainer for T13-Grace V7 Hybrid (`T13GCKP7`).

Architecture (every layer matches `ai-grace/crates/t13-grace-coda/src/unwinder.rs` 1:1):
  1. Sliding-Window Grouped-Query Attention (SWA-GQA) with exact pairwise RoPE
     (gives exact token-level recall of character names, clues, and grammar).
  2. 3-Axis Unbounded Hierarchical Portolan Meta-Attention SSM (Horizontal CoordKey+TreeBias,
     Temporal Fast+Med coordinators, Vertical 6x6 readout) + Clifford RoPE / Rotors.
  3. Shared SwiGLU FFN + Sparse Top-K Persisted, Lockable Micro-Experts (`T13EXP01`)
     with load-balancing auxiliary loss and `--freeze-experts` gradient masking.
  4. Joint 6-Domain Embodied NPC JEPA action head.
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import sys
import time
import zlib
from pathlib import Path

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
from train_grace_v6_cuda import (
    build_jepa_domain_dataset,
    pack_matrix_bf16,
    pack_matrix_int8_rowwise,
)

CKPT_V7_MAGIC = b"T13GCKP7"
CKPT_V7_VERSION = 7
MICRO_EXPERT_MAGIC = b"T13EXP01"

EXPERT_DOMAINS = [
    "general_english",
    "narrative_prose",
    "t13_rules_math",
    "code_js_rust",
    "ironmaster_lore",
    "referee_secrets",
    "dialogue_character",
    "reasoning_structure",
]


def apply_pairwise_rope(x: torch.Tensor, base: float = 10000.0) -> torch.Tensor:
    """Exact pairwise RoPE matching Rust `unwinder.rs`: x `[B, H, T, D]`."""
    _, _, seq_len, head_dim = x.shape
    half = head_dim // 2
    idx = torch.arange(half, device=x.device, dtype=torch.float32)
    freqs = base ** (-(2.0 * idx) / float(head_dim))
    pos = torch.arange(seq_len, device=x.device, dtype=torch.float32)
    angles = pos.unsqueeze(-1) * freqs.unsqueeze(0)  # [T, half]
    cs = torch.cos(angles).to(x.dtype).view(1, 1, seq_len, half)
    sn = torch.sin(angles).to(x.dtype).view(1, 1, seq_len, half)
    x0 = x[..., :half]
    x1 = x[..., half:]
    return torch.cat([x0 * cs - x1 * sn, x0 * sn + x1 * cs], dim=-1)


def build_swa_causal_mask(seq_len: int, swa_window: int, device: torch.device) -> torch.Tensor:
    """Boolean mask `[1, 1, T, T]` where True = allowed to attend."""
    idx = torch.arange(seq_len, device=device)
    diff = idx.unsqueeze(1) - idx.unsqueeze(0)  # row - col
    return ((diff >= 0) & (diff < swa_window)).view(1, 1, seq_len, seq_len)


class GraceV7Hybrid(nn.Module):
    def __init__(
        self,
        vocab_size: int = 16384,
        num_channels: int = 32,
        d_ssm: int = 512,
        num_layers: int = 6,
        num_portolan_slots: int = 16,
        slot_dim: int = 128,
        mix_rank: int = 256,
        key_dim: int = 32,
        n_heads: int = 8,
        n_kv_heads: int = 2,
        swa_window: int = 256,
        num_experts: int = 8,
        expert_rank: int = 64,
        expert_top_k: int = 2,
        tied_embeddings: bool = True,
    ) -> None:
        super().__init__()
        assert d_ssm % n_heads == 0
        assert n_heads % n_kv_heads == 0
        self.vocab_size = vocab_size
        self.num_channels = num_channels
        self.d_ssm = d_ssm
        self.num_layers = num_layers
        self.P = num_portolan_slots
        self.slot_dim = slot_dim
        self.mix_rank = mix_rank
        self.key_dim = key_dim
        self.n_heads = n_heads
        self.n_kv_heads = n_kv_heads
        self.head_dim = d_ssm // n_heads
        self.kv_dim = n_kv_heads * self.head_dim
        self.swa_window = swa_window
        self.num_experts = num_experts
        self.expert_rank = expert_rank
        self.expert_top_k = expert_top_k
        self.tied_embeddings = tied_embeddings

        self.embed_proj = nn.Parameter(torch.randn(vocab_size, d_ssm) * 0.02)
        self.grade_biases = nn.Parameter(torch.tensor([0.0, 0.1, 0.0, -0.05, 0.0]))
        self.layer_bivectors = nn.Parameter(torch.randn(num_layers, num_channels, 6) * 0.05)

        self.attn_norms = nn.ModuleList([RMSNorm(d_ssm) for _ in range(num_layers)])
        self.norms = nn.ModuleList([RMSNorm(d_ssm) for _ in range(num_layers)])
        self.ffn_norms = nn.ModuleList([RMSNorm(d_ssm) for _ in range(num_layers)])
        self.final_norm = RMSNorm(d_ssm)

        # Branch 1: SWA-GQA
        self.attn_q_proj = nn.Parameter(torch.randn(num_layers, d_ssm, d_ssm) * 0.02)
        self.attn_k_proj = nn.Parameter(torch.randn(num_layers, self.kv_dim, d_ssm) * 0.02)
        self.attn_v_proj = nn.Parameter(torch.randn(num_layers, self.kv_dim, d_ssm) * 0.02)
        self.attn_o_proj = nn.Parameter(torch.randn(num_layers, d_ssm, d_ssm) * 0.02)

        # Branch 2: 3-Axis Portolan SSM
        self.conv_w = nn.Parameter(torch.zeros(num_layers, d_ssm, 4))
        with torch.no_grad():
            self.conv_w[:, :, -1] = 1.0
        self.portolan_keys = nn.Parameter(torch.randn(num_portolan_slots, key_dim) * 0.1)
        self.tree_bias = nn.Parameter(torch.zeros(num_portolan_slots, num_portolan_slots))
        self.cp_route_q = nn.Parameter(torch.randn(num_layers, key_dim, d_ssm) * 0.02)
        self.cp_ssm_a = nn.Parameter(torch.full((num_layers, num_portolan_slots, slot_dim), 0.85))
        self.cp_ssm_delta_w = nn.Parameter(torch.zeros(num_layers, num_portolan_slots, slot_dim))
        self.cp_in_proj = nn.Parameter(torch.randn(num_layers, slot_dim, d_ssm) * 0.02)
        self.cp_q_proj = nn.Parameter(torch.randn(num_layers, slot_dim, d_ssm) * 0.02)
        self.cp_o_proj = nn.Parameter(torch.randn(num_layers, d_ssm, slot_dim) * 0.02)
        self.meta_proj_w = nn.Parameter(torch.randn(num_layers, slot_dim, slot_dim) * 0.02)
        self.meta_ssm_a = nn.Parameter(torch.full((num_layers, slot_dim), 1.0))
        self.meta_ssm_a_med = nn.Parameter(torch.full((num_layers, slot_dim), 3.0))
        self.vert_attn_q = nn.Parameter(torch.randn(slot_dim) * 0.05)
        self.vert_o_proj = nn.Parameter(torch.randn(d_ssm, slot_dim) * 0.02)

        # Branch 3: Shared SwiGLU + Persisted Micro-Experts
        self.ffn_gate = nn.Parameter(torch.randn(num_layers, mix_rank, d_ssm) * 0.02)
        self.ffn_up = nn.Parameter(torch.randn(num_layers, mix_rank, d_ssm) * 0.02)
        self.ffn_down = nn.Parameter(torch.randn(num_layers, d_ssm, mix_rank) * 0.01)

        self.exp_router_w = nn.Parameter(torch.randn(num_layers, num_experts, d_ssm) * 0.02)
        self.exp_v = nn.Parameter(torch.randn(num_layers, num_experts, expert_rank, d_ssm) * 0.02)
        self.exp_u = nn.Parameter(torch.randn(num_layers, num_experts, d_ssm, expert_rank) * 0.01)

        self.jepa_action_head = nn.Parameter(torch.randn(6, d_ssm) * 0.02)

        self.register_buffer("cayley", build_cl40_cayley_table(torch.device("cpu")))
        self.register_buffer(
            "rev_signs",
            torch.tensor([1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 1], dtype=torch.float32),
        )

    def forward(self, token_ids: torch.Tensor, return_hidden: bool = False, return_aux: bool = False):
        bsz, seq_len = token_ids.shape
        dev = token_ids.device
        cayley = self.cayley.to(dev)
        x = F.embedding(token_ids, self.embed_proj)

        rotors = exp_map_bivector(self.layer_bivectors)
        rotors_rev = reverse_mv(rotors, self.rev_signs)
        inv_sqrt_sd = 1.0 / math.sqrt(self.slot_dim)
        inv_sqrt_kd = 1.0 / math.sqrt(self.key_dim)
        inv_sqrt_er = 1.0 / math.sqrt(self.expert_rank)
        gqa_group = self.n_heads // self.n_kv_heads
        swa_mask = build_swa_causal_mask(seq_len, self.swa_window, dev)
        layer_gs = []
        aux_lb_loss = torch.zeros((), device=dev, dtype=torch.float32)

        for l in range(self.num_layers):
            # 1. SWA-GQA Branch
            xa = self.attn_norms[l](x)
            q = F.linear(xa, self.attn_q_proj[l]).view(bsz, seq_len, self.n_heads, self.head_dim).transpose(1, 2)
            k = F.linear(xa, self.attn_k_proj[l]).view(bsz, seq_len, self.n_kv_heads, self.head_dim).transpose(1, 2)
            v = F.linear(xa, self.attn_v_proj[l]).view(bsz, seq_len, self.n_kv_heads, self.head_dim).transpose(1, 2)
            q = apply_pairwise_rope(q)
            k = apply_pairwise_rope(k)
            if gqa_group > 1:
                k = k.repeat_interleave(gqa_group, dim=1)
                v = v.repeat_interleave(gqa_group, dim=1)
            if seq_len <= self.swa_window:
                attn_out = F.scaled_dot_product_attention(q, k, v, is_causal=True)
            else:
                attn_out = F.scaled_dot_product_attention(q, k, v, attn_mask=swa_mask)
            attn_out = attn_out.transpose(1, 2).contiguous().view(bsz, seq_len, self.d_ssm)
            x = x + F.linear(attn_out, self.attn_o_proj[l])

            # 2. Portolan SSM Branch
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

            rq = F.linear(x_cl, self.cp_route_q[l])
            alpha = F.softmax(F.linear(rq, self.portolan_keys) * inv_sqrt_kd, dim=-1)
            u_seq = F.linear(x_cl, self.cp_in_proj[l])
            q_seq = F.linear(x_cl, self.cp_q_proj[l])

            a_base = torch.clamp(self.cp_ssm_a[l], 0.01, 0.99)
            logit_a = torch.log(a_base / (1.0 - a_base))
            dw = self.cp_ssm_delta_w[l]
            u_exp = u_seq.unsqueeze(2)
            a_eff = torch.sigmoid(logit_a.view(1, 1, self.P, self.slot_dim) + dw.view(1, 1, self.P, self.slot_dim) * u_exp)
            h_all = parallel_ssm_scan(a_eff, alpha.unsqueeze(-1) * u_exp)

            h_flat = h_all.reshape(bsz * seq_len, self.P, self.slot_dim)
            m_proj = F.linear(h_flat, self.meta_proj_w[l])
            meta_scores = torch.bmm(m_proj, h_flat.transpose(1, 2)) * inv_sqrt_sd + self.tree_bias.unsqueeze(0)
            h_meta_flat = h_flat + 0.25 * torch.bmm(F.softmax(meta_scores, dim=-1), h_flat)
            h_meta = h_meta_flat.reshape(bsz, seq_len, self.P, self.slot_dim)

            mean_h = h_meta.mean(dim=2)
            ag_f = torch.sigmoid(self.meta_ssm_a[l]).view(1, 1, self.slot_dim).expand_as(mean_h)
            ag_m = torch.sigmoid(self.meta_ssm_a_med[l]).view(1, 1, self.slot_dim).expand_as(mean_h)
            g_l = 0.5 * (
                parallel_ssm_scan(ag_f, (1.0 - ag_f) * mean_h)
                + parallel_ssm_scan(ag_m, (1.0 - ag_m) * mean_h)
            )
            layer_gs.append(g_l)

            q_flat = q_seq.reshape(bsz * seq_len, 1, self.slot_dim)
            w = F.softmax(torch.bmm(q_flat, h_meta_flat.transpose(1, 2)) * inv_sqrt_sd, dim=-1)
            ctx_seq = torch.bmm(w, h_meta_flat).reshape(bsz, seq_len, self.slot_dim) + 0.25 * g_l
            x = x + F.linear(ctx_seq, self.cp_o_proj[l])

            # 3. Shared SwiGLU + Sparse Top-K Micro-Experts
            xf = self.ffn_norms[l](x)
            y_shared = F.linear(
                F.silu(F.linear(xf, self.ffn_gate[l])) * F.linear(xf, self.ffn_up[l]),
                self.ffn_down[l],
            )
            r_logits = F.linear(xf, self.exp_router_w[l])  # [B, T, E]
            r_probs_all = F.softmax(r_logits.float(), dim=-1)
            topk_vals, topk_idx = torch.topk(r_logits, k=self.expert_top_k, dim=-1)
            topk_w = F.softmax(topk_vals.float(), dim=-1).to(xf.dtype)

            # Switch-style load balancing loss
            if return_aux:
                mean_p = r_probs_all.mean(dim=(0, 1))
                onehot = F.one_hot(topk_idx, num_classes=self.num_experts).float().mean(dim=(0, 1, 2))
                aux_lb_loss = aux_lb_loss + float(self.num_experts) * (mean_p * onehot).sum()

            y_exp = torch.zeros_like(xf)
            for e in range(self.num_experts):
                mask = (topk_idx == e)
                if not mask.any():
                    continue
                e_w = (topk_w * mask.to(topk_w.dtype)).sum(dim=-1, keepdim=True)
                hid = F.silu(F.linear(xf, self.exp_v[l, e]))
                e_out = F.linear(hid, self.exp_u[l, e]) * inv_sqrt_er
                y_exp = y_exp + e_w * e_out
            x = x + y_shared + y_exp

        # Vertical 6x6 readout
        g_stack = torch.stack(layer_gs, dim=2)
        v_scores = (g_stack * self.vert_attn_q.view(1, 1, 1, self.slot_dim)).sum(dim=-1) * inv_sqrt_sd
        v_attn = F.softmax(v_scores, dim=-1).unsqueeze(-1)
        g_vert = (v_attn * g_stack).sum(dim=2)
        x = x + F.linear(g_vert, self.vert_o_proj)

        h_norm = self.final_norm(x)
        logits = F.linear(h_norm, self.embed_proj)
        if return_hidden and return_aux:
            return logits, h_norm, aux_lb_loss / float(self.num_layers)
        if return_hidden:
            return logits, h_norm
        if return_aux:
            return logits, aux_lb_loss / float(self.num_layers)
        return logits

    def apply_frozen_expert_masks(self, frozen_indices: list[int]) -> None:
        if not frozen_indices:
            return
        with torch.no_grad():
            for e in frozen_indices:
                if 0 <= e < self.num_experts:
                    if self.exp_router_w.grad is not None:
                        self.exp_router_w.grad[:, e, :].zero_()
                    if self.exp_v.grad is not None:
                        self.exp_v.grad[:, e, :, :].zero_()
                    if self.exp_u.grad is not None:
                        self.exp_u.grad[:, e, :, :].zero_()

    def serialize_v7_bytes(self) -> bytes:
        with torch.no_grad():
            buf = bytearray()
            flags = 1 if self.tied_embeddings else 0
            buf.extend(CKPT_V7_MAGIC)
            buf.extend(
                struct.pack(
                    "<17I",
                    CKPT_V7_VERSION,
                    self.vocab_size,
                    self.num_channels,
                    self.d_ssm,
                    self.num_layers,
                    self.mix_rank,
                    self.key_dim,
                    self.P,
                    self.slot_dim,
                    self.n_heads,
                    self.n_kv_heads,
                    self.swa_window,
                    self.num_experts,
                    self.expert_rank,
                    self.expert_top_k,
                    flags,
                    0,
                )
            )
            ln_g = torch.cat([n.weight for n in self.norms], dim=0)
            attn_ln_g = torch.cat([n.weight for n in self.attn_norms], dim=0)
            ffn_ln_g = torch.cat([n.weight for n in self.ffn_norms], dim=0)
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
                attn_ln_g.reshape(-1),
                ffn_ln_g.reshape(-1),
                self.exp_router_w.reshape(-1),
            ]:
                vals = tensor.detach().cpu().to(torch.float32).contiguous().tolist()
                buf.extend(struct.pack(f"<{len(vals)}f", *vals))

            for l in range(self.num_layers):
                buf.extend(pack_matrix_bf16(self.cp_route_q[l]))
                buf.extend(pack_matrix_bf16(self.cp_in_proj[l]))
                buf.extend(pack_matrix_bf16(self.cp_q_proj[l]))
                buf.extend(pack_matrix_bf16(self.cp_o_proj[l]))
                buf.extend(pack_matrix_bf16(self.meta_proj_w[l]))
                buf.extend(pack_matrix_bf16(self.attn_q_proj[l]))
                buf.extend(pack_matrix_bf16(self.attn_k_proj[l]))
                buf.extend(pack_matrix_bf16(self.attn_v_proj[l]))
                buf.extend(pack_matrix_bf16(self.attn_o_proj[l]))
                buf.extend(pack_matrix_bf16(self.ffn_gate[l]))
                buf.extend(pack_matrix_bf16(self.ffn_up[l]))
                buf.extend(pack_matrix_bf16(self.ffn_down[l]))
                if self.num_experts > 0 and self.expert_rank > 0:
                    buf.extend(pack_matrix_bf16(self.exp_v[l].reshape(-1, self.d_ssm)))
                    buf.extend(pack_matrix_bf16(self.exp_u[l].reshape(-1, self.expert_rank)))
            buf.extend(pack_matrix_bf16(self.vert_o_proj))
            buf.extend(pack_matrix_int8_rowwise(self.embed_proj))
            crc = zlib.crc32(buf) & 0xFFFFFFFF
            buf.extend(struct.pack("<I", crc))
            return bytes(buf)

    def save_micro_expert(self, expert_idx: int, out_path: Path) -> int:
        buf = bytearray()
        buf.extend(MICRO_EXPERT_MAGIC)
        buf.extend(struct.pack("<5I", 1, self.num_layers, self.d_ssm, self.expert_rank, expert_idx))
        for l in range(self.num_layers):
            rw = self.exp_router_w[l, expert_idx].detach().cpu().to(torch.float32).contiguous().tolist()
            buf.extend(struct.pack(f"<{len(rw)}f", *rw))
            buf.extend(pack_matrix_bf16(self.exp_v[l, expert_idx]))
            buf.extend(pack_matrix_bf16(self.exp_u[l, expert_idx]))
        crc = zlib.crc32(buf) & 0xFFFFFFFF
        buf.extend(struct.pack("<I", crc))
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(bytes(buf))
        return len(buf)


def write_experts_manifest(model: GraceV7Hybrid, out_dir: Path, frozen: list[int], pass_rates: dict | None = None) -> None:
    exp_dir = out_dir / "experts"
    exp_dir.mkdir(parents=True, exist_ok=True)
    entries = []
    for e in range(model.num_experts):
        name = EXPERT_DOMAINS[e] if e < len(EXPERT_DOMAINS) else f"expert_{e}"
        fpath = exp_dir / f"expert_{e:02d}_{name}.t13exp"
        nbytes = model.save_micro_expert(e, fpath)
        entries.append({
            "index": e,
            "name": name,
            "file": f"experts/{fpath.name}",
            "bytes": nbytes,
            "preserved": e in frozen,
            "passRate": (pass_rates or {}).get(name),
        })
    manifest = {
        "format": "T13EXP01_MANIFEST_V1",
        "numExperts": model.num_experts,
        "expertRank": model.expert_rank,
        "expertTopK": model.expert_top_k,
        "experts": entries,
    }
    (out_dir / "micro_experts_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Train T13-Grace V7 Hybrid (SWA-GQA + Portolan SSM + Micro-Experts)")
    parser.add_argument("--corpus-dir", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\local_corpus")
    parser.add_argument("--paged-out", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\v7_stage")
    parser.add_argument("--pt-out", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\grace_v7_base.pt")
    parser.add_argument("--resume-from", type=str, default=None)
    parser.add_argument("--stage3-bin", type=str, default=None)
    parser.add_argument("--steps", type=int, default=4000)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--grad-accum", type=int, default=2)
    parser.add_argument("--seq-len", type=int, default=256)
    parser.add_argument("--lr", type=float, default=5e-4)
    parser.add_argument("--min-lr", type=float, default=4e-5)
    parser.add_argument("--eval-every", type=int, default=400)
    parser.add_argument("--freeze-experts", type=str, default="")
    parser.add_argument("--parity-test", action="store_true")
    args = parser.parse_args()

    if args.parity_test:
        torch.manual_seed(77)
        m = GraceV7Hybrid(
            vocab_size=64, num_channels=4, d_ssm=64, num_layers=2,
            num_portolan_slots=4, slot_dim=16, mix_rank=32, key_dim=8,
            n_heads=4, n_kv_heads=2, swa_window=16, num_experts=4, expert_rank=8, expert_top_k=2,
        ).eval()
        raw = m.serialize_v7_bytes()
        assert raw[:8] == CKPT_V7_MAGIC
        toks = torch.tensor([[1, 5, 9, 13]], dtype=torch.long)
        with torch.no_grad():
            logits = m(toks)
        assert torch.isfinite(logits).all()
        print(f"[PARITY] V7 serialized={len(raw)} bytes, logits shape={tuple(logits.shape)}, finite=True")
        return

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    corpus_dir = Path(args.corpus_dir)
    s0 = np.fromfile(corpus_dir / "stage0.bin", dtype=np.uint16)
    s1 = np.fromfile(corpus_dir / "stage1.bin", dtype=np.uint16)
    s2 = np.fromfile(corpus_dir / "stage2.bin", dtype=np.uint16)
    s3 = np.fromfile(args.stage3_bin, dtype=np.uint16) if args.stage3_bin and Path(args.stage3_bin).is_file() else None

    # Reserve last 1% of each stage for validation
    val0, tr0 = s0[-max(2048, len(s0) // 100):], s0[:-max(2048, len(s0) // 100)]
    val1, tr1 = s1[-max(2048, len(s1) // 100):], s1[:-max(2048, len(s1) // 100)]
    val2, tr2 = s2[-max(2048, len(s2) // 100):], s2[:-max(2048, len(s2) // 100)]

    model = GraceV7Hybrid().to(device)
    if args.resume_from and Path(args.resume_from).is_file():
        ck = torch.load(args.resume_from, map_location=device, weights_only=False)
        model.load_state_dict(ck["model"])
        print(f"[V7] Resumed from {args.resume_from}")

    n_params = sum(p.numel() for p in model.parameters())
    print(f"[V7] device={device} params={n_params:,} ({n_params/1e6:.2f}M)")

    frozen = [int(x.strip()) for x in args.freeze_experts.split(",") if x.strip().isdigit()]
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.05, betas=(0.9, 0.95))
    jepa_x, jepa_y = build_jepa_domain_dataset(corpus_dir / "bpe_tokenizer.json", max_len=48)
    jepa_x, jepa_y = jepa_x.to(device), jepa_y.to(device)
    rng = np.random.default_rng(1337)

    t0 = time.time()
    best_val = float("inf")
    init_ce = None
    last_ce = None
    for step in range(1, args.steps + 1):
        model.train()
        progress = (step - 1) / max(1, args.steps - 1)
        lr = args.min_lr + 0.5 * (args.lr - args.min_lr) * (1.0 + math.cos(math.pi * progress))
        for pg in opt.param_groups:
            pg["lr"] = lr

        opt.zero_grad(set_to_none=True)
        step_loss = 0.0
        for _ in range(args.grad_accum):
            u = rng.random()
            if s3 is not None:
                arr = tr0 if u < 0.35 else (tr1 if u < 0.55 else (tr2 if u < 0.75 else s3))
            else:
                arr = tr0 if u < 0.55 else (tr1 if u < 0.72 else tr2)
            x, y = sample_batch(arr, args.batch_size, args.seq_len, device)
            with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=(device.type == "cuda")):
                logits, aux_lb = model(x, return_aux=True)
                ce = F.cross_entropy(logits.reshape(-1, model.vocab_size), y.reshape(-1))
                loss = (ce + 0.01 * aux_lb) / float(args.grad_accum)
            loss.backward()
            step_loss += ce.item() / float(args.grad_accum)

        if step % 20 == 0:
            with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=(device.type == "cuda")):
                _, h_j = model(jepa_x, return_hidden=True)
                z_pool = h_j.mean(dim=1)
                j_logits = F.linear(z_pool, model.jepa_action_head)
                j_loss = 0.25 * F.cross_entropy(j_logits, jepa_y)
            j_loss.backward()

        model.apply_frozen_expert_masks(frozen)
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()

        if init_ce is None:
            init_ce = step_loss
        last_ce = step_loss

        if step % args.eval_every == 0 or step == 1 or step == args.steps:
            model.eval()
            with torch.no_grad():
                v_losses = []
                for va in (val0, val1, val2):
                    xv, yv = sample_batch(va, min(8, args.batch_size), args.seq_len, device)
                    with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=(device.type == "cuda")):
                        vl = model(xv)
                        vce = F.cross_entropy(vl.reshape(-1, model.vocab_size), yv.reshape(-1)).item()
                    v_losses.append(vce)
                val_ce = float(np.mean(v_losses))
                _, h_je = model(jepa_x, return_hidden=True)
                j_acc = (F.linear(h_je.mean(dim=1), model.jepa_action_head).argmax(dim=-1) == jepa_y).float().mean().item()
            if val_ce < best_val:
                best_val = val_ce
                Path(args.pt_out).parent.mkdir(parents=True, exist_ok=True)
                torch.save({"model": model.state_dict(), "val_ce": val_ce, "step": step}, args.pt_out)
            el = time.time() - t0
            print(
                f"step {step:5d}/{args.steps} | lr={lr:.2e} | tr_ce={step_loss:.4f} | "
                f"val_ce={val_ce:.4f} (ppl={math.exp(min(val_ce, 10)):.2f}) | "
                f"jepa_acc={j_acc:.3f} | elapsed={el:.1f}s",
                flush=True,
            )

    # Export best checkpoint as paged T13GCKP7
    best = torch.load(args.pt_out, map_location=device, weights_only=False)
    model.load_state_dict(best["model"])
    model.eval()
    raw_bytes = model.serialize_v7_bytes()
    out_dir = Path(args.paged_out)
    out_dir.mkdir(parents=True, exist_ok=True)
    mf = write_paged_checkpoint_dir(out_dir, raw_bytes, "T13GCKP7", MAX_SAFE_PAGE_BYTES)
    tok_src = corpus_dir / "bpe_tokenizer.json"
    if tok_src.is_file():
        (out_dir / "bpe_tokenizer.json").write_bytes(tok_src.read_bytes())
    write_experts_manifest(model, out_dir, frozen)
    report = {
        "model_name": "t13-grace-v7-hybrid",
        "format": "T13GCKP7",
        "architecture": "Hybrid SWA-GQA (win=256, 8q/2kv) + 3-Axis Portolan SSM + Shared SwiGLU + 8 Persisted Micro-Experts",
        "params": n_params,
        "steps": args.steps,
        "initial_ce": round(init_ce or 0.0, 4),
        "final_ce": round(last_ce or 0.0, 4),
        "best_val_ce": round(best_val, 4),
        "best_val_ppl": round(math.exp(min(best_val, 10)), 2),
        "checkpoint": mf,
    }
    (out_dir / "training_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"[V7] Exported {len(raw_bytes)/(1024*1024):.2f} MiB ({mf['page_count']} pages) -> {out_dir}")


if __name__ == "__main__":
    main()
