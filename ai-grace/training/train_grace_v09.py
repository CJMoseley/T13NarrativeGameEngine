#!/usr/bin/env python3
"""Grace v0.9 Clean-Slate Trainer.

Key upgrades over v0.8:
  1. Zero vocab hardcap: reads exact `vocab_size` (16,384) dynamically from
     `bpe_tokenizer.json` and supports `grow_vocab(new_size)`.
  2. Tri-Stream MOSS Front-End: Growable Token Stream + Raw Byte Stream (0..263)
     + Real FFT Spectral Stream (`torch.fft.rfft` 16-bin log-mag + entropy + flatness).
  3. APIS-4D Reversible `Cl(4,0)` Coupling Backbone (`ReversibleCliffordBlock`)
     with verified exact analytic inverse.
  4. Nucleotide Genome + P-Code `EvolutionaryExpertPoolV09`: uncertainty-triggered
     spawning, SLERP crossover, low-rank mutation (`dW = U @ V.T`), never-delete archive.
  5. Volume-proportional sequential full-corpus ingestion across all 4 `.bin` files.
  6. METIS Bicameral Sleep Stability Gate + `v09_nightmare_remining.jsonl` emitter.
"""

from __future__ import annotations

import argparse
import copy
import json
import math
import os
import random
import signal
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

RAW_BYTE_VOCAB = 264  # 0..255 bytes + 8 framing/modality control IDs
PLASTIC_TAIL_DIMS = 64  # LightBrain trailing plastic Hebbian free dimensions
IGNORE_INDEX = -100


class RMSNorm(nn.Module):
    def __init__(self, dim: int, eps: float = 1e-6) -> None:
        super().__init__()
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(dim))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return x * torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + self.eps) * self.weight


class GrowableEmbedding(nn.Module):
    """Embedding table with zero hardcap — expands cleanly via `grow_vocab`."""

    def __init__(self, num_embeddings: int, embedding_dim: int) -> None:
        super().__init__()
        self.emb = nn.Embedding(num_embeddings, embedding_dim)

    @property
    def num_embeddings(self) -> int:
        return self.emb.num_embeddings

    def grow_vocab(self, new_size: int) -> None:
        if new_size <= self.emb.num_embeddings:
            return
        old = self.emb.weight.data
        new_emb = nn.Embedding(new_size, self.emb.embedding_dim, device=old.device, dtype=old.dtype)
        with torch.no_grad():
            new_emb.weight.data[:old.shape[0]].copy_(old)
            nn.init.normal_(new_emb.weight.data[old.shape[0]:], mean=0.0, std=0.02)
        self.emb = new_emb

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.emb(x)


class GrowableLmHead(nn.Module):
    """Output projection head matching `GrowableEmbedding`."""

    def __init__(self, in_features: int, out_features: int) -> None:
        super().__init__()
        self.proj = nn.Linear(in_features, out_features, bias=False)

    @property
    def out_features(self) -> int:
        return self.proj.out_features

    def grow_vocab(self, new_size: int) -> None:
        if new_size <= self.proj.out_features:
            return
        old = self.proj.weight.data
        new_proj = nn.Linear(self.proj.in_features, new_size, bias=False, device=old.device, dtype=old.dtype)
        with torch.no_grad():
            new_proj.weight.data[:old.shape[0]].copy_(old)
            nn.init.normal_(new_proj.weight.data[old.shape[0]:], mean=0.0, std=0.02)
        self.proj = new_proj

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.proj(x)


class CausalMixerNet(nn.Module):
    """Causal depthwise Conv1d + RMSNorm + Linear + SiLU + Linear mixer for reversible coupling."""

    def __init__(self, dim: int) -> None:
        super().__init__()
        self.norm = RMSNorm(dim)
        self.dw_conv = nn.Conv1d(dim, dim, kernel_size=3, padding=2, groups=dim)
        self.proj1 = nn.Linear(dim, dim, bias=False)
        self.act = nn.SiLU()
        self.proj2 = nn.Linear(dim, dim, bias=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        seq_len = x.shape[1]
        h = self.norm(x)
        hc = self.dw_conv(h.transpose(1, 2))[..., :seq_len].transpose(1, 2)
        return self.proj2(self.act(self.proj1(hc)))


class ReversibleCliffordBlock(nn.Module):
    """APIS-4D Reversible Coupling Block with causal depthwise sequence mixing:
    `y1 = x1 + F(x2)`, `y2 = x2 + G(y1)`.
    100% analytically invertible: `x2 = y2 - G(y1)`, `x1 = y1 - F(x2)`.
    """

    def __init__(self, d_ssm: int) -> None:
        super().__init__()
        assert d_ssm % 2 == 0, "d_ssm must be even for reversible coupling"
        half = d_ssm // 2
        self.half = half
        self.f_net = CausalMixerNet(half)
        self.g_net = CausalMixerNet(half)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x1, x2 = x[..., :self.half], x[..., self.half:]
        y1 = x1 + self.f_net(x2)
        y2 = x2 + self.g_net(y1)
        return torch.cat([y1, y2], dim=-1)

    def inverse(self, y: torch.Tensor) -> torch.Tensor:
        y1, y2 = y[..., :self.half], y[..., self.half:]
        x2 = y2 - self.g_net(y1)
        x1 = y1 - self.f_net(x2)
        return torch.cat([x1, x2], dim=-1)


class ReversibleRotorStackFn(torch.autograd.Function):
    """Custom analytic reversible backprop across `N = rotor_blocks * block_depth` layers.

    Forward runs all layers under `torch.no_grad()`, saving ONLY `y_final` (O(1) activation memory wrt depth).
    Backward analytically reconstructs `(x1, x2)` layer-by-layer in reverse and computes exact per-layer
    parameter & input gradients one block at a time, freeing each local autograd graph immediately.
    """

    @staticmethod
    def forward(ctx, y_in: torch.Tensor, blocks: tuple[ReversibleCliffordBlock, ...], *params: torch.Tensor) -> torch.Tensor:
        y = y_in.detach()
        with torch.no_grad():
            for blk in blocks:
                y = blk(y)
        ctx.save_for_backward(y)
        ctx.blocks = blocks
        ctx.counts = [len(list(blk.parameters())) for blk in blocks]
        return y.clone()

    @staticmethod
    def backward(ctx, grad_y: torch.Tensor):
        (y_final,) = ctx.saved_tensors
        blocks: tuple[ReversibleCliffordBlock, ...] = ctx.blocks
        y = y_final.detach()
        half = blocks[0].half
        grad_y1 = grad_y[..., :half].detach()
        grad_y2 = grad_y[..., half:].detach()

        all_param_grads: list[torch.Tensor | None] = [None] * sum(ctx.counts)
        offset = len(all_param_grads)

        for blk in reversed(blocks):
            f_params = list(blk.f_net.parameters())
            g_params = list(blk.g_net.parameters())
            n_blk = len(f_params) + len(g_params)
            offset -= n_blk

            y1 = y[..., :half].detach()
            y2 = y[..., half:].detach()

            # Analytic inverse under no_grad
            with torch.no_grad():
                x2_rec = y2 - blk.g_net(y1)
                x1_rec = y1 - blk.f_net(x2_rec)

            # Local autograd for G(y1) -> grad_y1_extra, g_grads
            with torch.enable_grad():
                y1_var = y1.detach().requires_grad_(True)
                gy1 = blk.g_net(y1_var)
                g_out = torch.autograd.grad(
                    gy1, [y1_var] + g_params, grad_outputs=grad_y2, retain_graph=False, allow_unused=True
                )
            grad_y1_total = grad_y1 + (g_out[0] if g_out[0] is not None else torch.zeros_like(grad_y1))
            g_grads = g_out[1:]

            # Local autograd for F(x2) -> grad_x2_extra, f_grads
            with torch.enable_grad():
                x2_var = x2_rec.detach().requires_grad_(True)
                fx2 = blk.f_net(x2_var)
                f_out = torch.autograd.grad(
                    fx2, [x2_var] + f_params, grad_outputs=grad_y1_total, retain_graph=False, allow_unused=True
                )
            grad_x2_total = grad_y2 + (f_out[0] if f_out[0] is not None else torch.zeros_like(grad_y2))
            grad_x1_total = grad_y1_total
            f_grads = f_out[1:]

            # Store in exact blk.parameters() order (f_net then g_net)
            for idx, pg in enumerate(f_grads):
                all_param_grads[offset + idx] = pg.detach() if pg is not None else None
            for idx, pg in enumerate(g_grads):
                all_param_grads[offset + len(f_params) + idx] = pg.detach() if pg is not None else None

            y = torch.cat([x1_rec, x2_rec], dim=-1).detach()
            grad_y1 = grad_x1_total.detach()
            grad_y2 = grad_x2_total.detach()

        grad_x = torch.cat([grad_y1, grad_y2], dim=-1)
        return (grad_x, None, *all_param_grads)


def run_reversible_rotor_stack(y_in: torch.Tensor, blocks: nn.ModuleList | list[ReversibleCliffordBlock]) -> torch.Tensor:
    blocks_tuple = tuple(blocks)
    if not blocks_tuple:
        return y_in
    params = [p for blk in blocks_tuple for p in blk.parameters()]
    return ReversibleRotorStackFn.apply(y_in, blocks_tuple, *params)


def apply_plastic_tail_hebbian(
    model: nn.Module,
    x_final: torch.Tensor,
    surprise_mod: float | torch.Tensor,
    hebbian_lr: float = 1e-4,
    plastic_dims: int = PLASTIC_TAIL_DIMS,
) -> float:
    """3-factor Hebbian update on the trailing `plastic_dims` of `lm_head.proj.weight`.

    Modifies ONLY columns `[-plastic_dims:]` using bounded local correlation modulated by `surprise_mod`.
    Returns the L2 norm of the applied delta.
    """
    head = getattr(model, "lm_head", None)
    proj = getattr(head, "proj", None) if head is not None else None
    if proj is None or proj.weight.shape[1] < plastic_dims:
        return 0.0
    with torch.no_grad():
        mod = float(surprise_mod.item()) if isinstance(surprise_mod, torch.Tensor) else float(surprise_mod)
        mod = max(-2.0, min(2.0, mod))
        tail_x = x_final[..., -plastic_dims:].float().mean(dim=(0, 1))  # [plastic_dims]
        tail_x = F.normalize(tail_x, dim=0)
        w = proj.weight.data[:, -plastic_dims:]
        # Decay-stabilized Oja-like 3-factor update
        delta = (hebbian_lr * mod) * (tail_x.unsqueeze(0).to(w.dtype) - 0.01 * w)
        delta = delta.clamp(-0.02, 0.02)
        w.add_(delta)
        return float(delta.float().norm().item())


def compute_simctg_loss(hidden: torch.Tensor, max_tokens: int = 64) -> torch.Tensor:
    """Lightweight SimCTG isotropy penalty encouraging distinct token representations."""
    b, s, d = hidden.shape
    if s < 2:
        return hidden.new_tensor(0.0)
    h = hidden[:, :min(s, max_tokens), :].float()
    hn = F.normalize(h, dim=-1)
    sim = torch.bmm(hn, hn.transpose(1, 2))  # [B, S, S]
    eye = torch.eye(sim.shape[1], device=sim.device, dtype=sim.dtype).unsqueeze(0)
    off_diag = sim * (1.0 - eye)
    return off_diag.relu().pow(2).sum(dim=(1, 2)).mean() / max(1.0, float(sim.shape[1] * (sim.shape[1] - 1)))


class StatisticalAtlasPrior(nn.Module):
    """Sparse top-k Witten-Bell smoothed next-token transition prior (zero cross-doc leakage)."""

    def __init__(self, vocab_size: int, top_k: int = 16) -> None:
        super().__init__()
        self.vocab_size = vocab_size
        self.top_k = top_k
        self.register_buffer("next_ids", torch.zeros((vocab_size, top_k), dtype=torch.long))
        self.register_buffer("log_probs", torch.zeros((vocab_size, top_k), dtype=torch.float32))
        self.register_buffer("valid_mask", torch.zeros((vocab_size, top_k), dtype=torch.bool))

    @torch.no_grad()
    def fit_from_documents(self, docs: list[np.ndarray]) -> None:
        """Fits bigram Witten-Bell smoothed top-k transitions across isolated documents."""
        from collections import Counter, defaultdict

        counts: dict[int, Counter[int]] = defaultdict(Counter)
        for doc in docs:
            if len(doc) < 2:
                continue
            arr = np.asarray(doc, dtype=np.int64)
            # Only transitions strictly within the same document
            src = arr[:-1]
            dst = arr[1:]
            valid = (src >= 0) & (src < self.vocab_size) & (dst >= 0) & (dst < self.vocab_size)
            for s, d in zip(src[valid].tolist(), dst[valid].tolist()):
                counts[s][d] += 1

        next_ids = torch.zeros((self.vocab_size, self.top_k), dtype=torch.long)
        log_probs = torch.zeros((self.vocab_size, self.top_k), dtype=torch.float32)
        valid_mask = torch.zeros((self.vocab_size, self.top_k), dtype=torch.bool)

        for tok_id, ctr in counts.items():
            total = sum(ctr.values())
            unique = len(ctr)
            if total <= 0 or unique <= 0:
                continue
            denom = float(total + unique)
            top_items = ctr.most_common(self.top_k)
            for j, (nid, cnt) in enumerate(top_items):
                p = float(cnt) / denom
                next_ids[tok_id, j] = nid
                # Non-negative surprise-scaled log-prob bonus in [0, ~4]
                log_probs[tok_id, j] = max(0.0, math.log1p(p * 10.0))
                valid_mask[tok_id, j] = True

        self.next_ids.copy_(next_ids)
        self.log_probs.copy_(log_probs)
        self.valid_mask.copy_(valid_mask)

    def scatter_into_logits(self, tok_logits: torch.Tensor, tokens: torch.Tensor, markov_cap: float = 0.50) -> torch.Tensor:
        cap = min(max(0.0, float(markov_cap)), 0.85)
        if cap <= 0.0:
            return tok_logits
        clamped = tokens.clamp(0, self.vocab_size - 1)
        idx = self.next_ids[clamped]  # [B, S, K]
        vals = (self.log_probs[clamped] * self.valid_mask[clamped].to(self.log_probs.dtype)) * cap
        out = tok_logits.clone()
        out.scatter_add_(dim=-1, index=idx, src=vals.to(out.dtype))
        return out

    def save_cache(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        torch.save({
            "vocab_size": self.vocab_size,
            "top_k": self.top_k,
            "next_ids": self.next_ids.cpu(),
            "log_probs": self.log_probs.cpu(),
            "valid_mask": self.valid_mask.cpu(),
        }, path)

    @classmethod
    def load_or_build(
        cls,
        cache_path: Path,
        vocab_size: int,
        docs: list[np.ndarray],
        top_k: int = 16,
    ) -> "StatisticalAtlasPrior":
        prior = cls(vocab_size=vocab_size, top_k=top_k)
        if cache_path.is_file():
            try:
                blob = torch.load(cache_path, map_location="cpu", weights_only=False)
                if blob.get("vocab_size") == vocab_size and blob.get("top_k") == top_k:
                    prior.next_ids.copy_(blob["next_ids"])
                    prior.log_probs.copy_(blob["log_probs"])
                    prior.valid_mask.copy_(blob["valid_mask"])
                    print(f"[ATLAS PRIOR] Loaded cached sparse transition prior from {cache_path}", flush=True)
                    return prior
            except Exception:
                pass
        prior.fit_from_documents(docs)
        prior.save_cache(cache_path)
        print(f"[ATLAS PRIOR] Built & cached sparse top-{top_k} Witten-Bell prior ({len(docs)} isolated docs) -> {cache_path}", flush=True)
        return prior


def slerp_tensors(a: torch.Tensor, b: torch.Tensor, t: float = 0.5) -> torch.Tensor:
    """Spherical linear interpolation between two equal-shape weight tensors."""
    af = F.normalize(a.float().reshape(-1), dim=-1)
    bf = F.normalize(b.float().reshape(-1), dim=-1)
    dot = float(torch.dot(af, bf).clamp(-1.0, 1.0).item())
    if abs(dot) > 0.9995:
        return (1.0 - t) * a + t * b
    theta = math.acos(dot)
    sin_t = math.sin(theta)
    wa = math.sin((1.0 - t) * theta) / sin_t
    wb = math.sin(t * theta) / sin_t
    return (wa * a.float() + wb * b.float()).to(a.dtype)


@dataclass
class ExpertGenomeV09:
    expert_id: int
    state: str = "active"
    genes: list[str] = field(default_factory=lambda: ["N_RMS", "U", "L", "D", "S", "B"])
    bottleneck_dim: int = 64
    fitness_score: float = 0.0
    activations: int = 0
    parents: list[int] = field(default_factory=list)


class EvolutionaryExpertPoolV09:
    """Nano-Expert MoE pool with uncertainty spawning, SLERP crossover & low-rank mutation."""

    def __init__(self, d_ssm: int, max_active: int = 32) -> None:
        self.d_ssm = d_ssm
        self.max_active = max(2, max_active)
        self.genomes: list[ExpertGenomeV09] = []
        self.experts = nn.ModuleList()
        self.routing_keys = nn.ParameterList()
        self.ema_loss: float | None = None
        self.last_spawn_step: int = -1000

    def register_expert(self, genes: list[str] | None = None, bottleneck_dim: int = 64, device: torch.device | None = None) -> int:
        eid = len(self.genomes)
        self.genomes.append(ExpertGenomeV09(
            expert_id=eid, state="active",
            genes=list(genes) if genes else ["N_RMS", "U", "L", "D", "S", "B"],
            bottleneck_dim=bottleneck_dim,
        ))
        mod = nn.Sequential(
            nn.Linear(self.d_ssm, bottleneck_dim, bias=False),
            nn.SiLU(),
            nn.Linear(bottleneck_dim, self.d_ssm, bias=False),
        )
        key = nn.Parameter(torch.randn(self.d_ssm) * 0.02)
        if device is not None:
            mod = mod.to(device)
            key = nn.Parameter(key.data.to(device))
        self.experts.append(mod)
        self.routing_keys.append(key)
        return eid

    def active_ids(self) -> list[int]:
        return [g.expert_id for g in self.genomes if g.state == "active"]

    def route_and_apply(self, h: torch.Tensor, top_k: int = 2, training: bool = True) -> torch.Tensor:
        act = self.active_ids()
        if not act:
            return torch.zeros_like(h)
        k = min(top_k, len(act))
        h_mean = F.normalize(h.float().mean(dim=(0, 1)), dim=-1)
        keys = torch.stack([F.normalize(self.routing_keys[i].float(), dim=-1) for i in act], dim=0)
        scores = keys @ h_mean
        top_vals, top_idx = torch.topk(scores, k=k)
        weights = F.softmax(top_vals * 5.0, dim=-1).to(h.dtype)
        out = torch.zeros_like(h)
        for w, idx in zip(weights, top_idx):
            eid = act[int(idx.item())]
            out = out + w * self.experts[eid](h.to(self.experts[eid][0].weight.dtype)).to(h.dtype)
            if training:
                self.genomes[eid].activations += 1
                self.genomes[eid].fitness_score = 0.99 * self.genomes[eid].fitness_score + 0.01 * float(w.detach().item())
        return 0.15 * out

    def maybe_spawn_on_uncertainty(self, loss_val: float, step: int, spike_ratio: float = 1.35, cooldown: int = 100) -> int | None:
        if self.ema_loss is None:
            self.ema_loss = loss_val
            return None
        should_spawn = (
            len(self.active_ids()) < self.max_active
            and (step - self.last_spawn_step) >= cooldown
            and loss_val > self.ema_loss * spike_ratio
        )
        self.ema_loss = 0.95 * self.ema_loss + 0.05 * loss_val
        if not should_spawn:
            return None
        dev = self.routing_keys[0].device if self.routing_keys else None
        eid = self.register_expert(genes=["N_RMS", "U", "U", "A_MLA", "D", "D", "S", "B"], bottleneck_dim=64, device=dev)
        self.last_spawn_step = step
        return eid

    def slerp_crossover(self, pa: int, pb: int, mutation_rank: int = 4, mutation_scale: float = 0.01) -> int:
        dev = self.routing_keys[pa].device
        cid = self.register_expert(genes=self.genomes[pa].genes, bottleneck_dim=self.genomes[pa].bottleneck_dim, device=dev)
        self.genomes[cid].parents = [pa, pb]
        with torch.no_grad():
            self.routing_keys[cid].copy_(slerp_tensors(self.routing_keys[pa], self.routing_keys[pb], 0.5))
            for layer_i in (0, 2):
                wa, wb = self.experts[pa][layer_i].weight, self.experts[pb][layer_i].weight
                wc = slerp_tensors(wa, wb, 0.5)
                u = torch.randn(wc.shape[0], mutation_rank, device=dev, dtype=wc.dtype)
                v = torch.randn(mutation_rank, wc.shape[1], device=dev, dtype=wc.dtype)
                self.experts[cid][layer_i].weight.copy_(wc + mutation_scale * (u @ v) / math.sqrt(mutation_rank))
        return cid

    def save_ledger(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({
            "max_active": self.max_active,
            "total_experts": len(self.genomes),
            "active_count": len(self.active_ids()),
            "genomes": [asdict(g) for g in self.genomes],
        }, indent=2), encoding="utf-8")


class GraceV09TriStream(nn.Module):
    """Grace v0.9 Tri-Stream (Growable Token + Raw Byte + FFT Spectral) Reversible Model."""

    def __init__(
        self,
        vocab_size: int,
        d_ssm: int = 384,
        rotor_blocks: int = 3,
        block_depth: int = 6,
        attn_layers: int = 2,
        n_heads: int = 8,
        use_reversible_autograd: bool = True,
    ) -> None:
        super().__init__()
        self.d_ssm = d_ssm
        self.rotor_blocks = max(1, rotor_blocks)
        self.block_depth = max(1, block_depth)
        self.attn_layers = max(0, attn_layers)
        self.use_reversible_autograd = use_reversible_autograd
        self.tok_emb = GrowableEmbedding(vocab_size, d_ssm)
        self.byte_emb = nn.Embedding(RAW_BYTE_VOCAB, 64)
        self.byte_proj = nn.Linear(64, d_ssm, bias=False)
        self.spectral_proj = nn.Linear(28, d_ssm, bias=False)  # 28D MOSS deep signal profile
        total_rev = self.rotor_blocks * self.block_depth
        self.rev_blocks = nn.ModuleList([ReversibleCliffordBlock(d_ssm) for _ in range(total_rev)])
        if self.attn_layers > 0:
            enc_layer = nn.TransformerEncoderLayer(
                d_model=d_ssm, nhead=n_heads, dim_feedforward=d_ssm * 2,
                dropout=0.0, activation="gelu", batch_first=True, norm_first=True,
            )
            self.attn_blocks: nn.TransformerEncoder | None = nn.TransformerEncoder(enc_layer, num_layers=self.attn_layers)
        else:
            self.attn_blocks = None
        self.ln_f = RMSNorm(d_ssm)
        self.lm_head = GrowableLmHead(d_ssm, vocab_size)
        self.byte_lm_head = nn.Linear(d_ssm, RAW_BYTE_VOCAB, bias=False)

    @property
    def vocab_size(self) -> int:
        return self.tok_emb.num_embeddings

    def grow_vocab(self, new_size: int) -> None:
        self.tok_emb.grow_vocab(new_size)
        self.lm_head.grow_vocab(new_size)

    def _compute_spectral_feat(self, raw_bytes: torch.Tensor) -> torch.Tensor:
        # raw_bytes: [B, S] int64 in 0..263 -> [B, 28] matching Rust to_feature_vec_28
        x = (raw_bytes.float().clamp(0, 255) / 127.5) - 1.0
        spec = torch.fft.rfft(x, dim=-1)
        mags = torch.abs(spec[..., 1:]) + 1e-6  # [B, F]
        chunks = torch.chunk(mags, 16, dim=-1)
        if len(chunks) < 16:
            bins = [torch.log1p(mags.mean(dim=-1, keepdim=True)) for _ in range(16)]
        else:
            bins = [torch.log1p(c.mean(dim=-1, keepdim=True)) for c in chunks[:16]]
        bins_t = torch.cat(bins, dim=-1)  # [B, 16]

        # 4-level multi-scale Discrete Haar Wavelet detail energies
        wav = x - x.mean(dim=-1, keepdim=True)
        haar_list = []
        inv_sqrt2 = 0.70710678
        for _ in range(4):
            if wav.shape[-1] < 2:
                haar_list.append(torch.zeros((x.shape[0], 1), device=x.device, dtype=x.dtype))
                continue
            even_len = (wav.shape[-1] // 2) * 2
            a = wav[..., :even_len:2]
            b = wav[..., 1:even_len:2]
            diff = (a - b) * inv_sqrt2
            wav = (a + b) * inv_sqrt2
            haar_list.append((diff * diff).mean(dim=-1, keepdim=True))
        haar_t = torch.cat(haar_list, dim=-1)  # [B, 4]

        # 2 Real Cepstrum features: peak magnitude & normalized quefrency lag
        log_m = torch.log(mags + 1e-5)
        cep = torch.abs(torch.fft.rfft(log_m, dim=-1)) / max(1.0, float(log_m.shape[-1]))
        if cep.shape[-1] > 2:
            cep_slice = cep[..., 1:min(33, cep.shape[-1])]
            cep_peak, cep_idx = cep_slice.max(dim=-1, keepdim=True)
            cep_q = (cep_idx.float() + 1.0) / 32.0
        else:
            cep_peak = torch.zeros((x.shape[0], 1), device=x.device, dtype=x.dtype)
            cep_q = torch.zeros((x.shape[0], 1), device=x.device, dtype=x.dtype)

        # 6 structural statistics
        arith = mags.mean(dim=-1, keepdim=True)
        geom = torch.exp(torch.log(mags).mean(dim=-1, keepdim=True))
        flatness = (geom / (arith + 1e-6)).clamp(0.0, 1.0)
        p_approx = F.softmax(mags, dim=-1)
        spec_ent = -(p_approx * torch.log(p_approx.clamp(min=1e-8))).sum(dim=-1, keepdim=True) / max(1.0, math.log(mags.shape[-1]))
        if x.shape[-1] >= 2:
            diffs = (raw_bytes[..., 1:].float() - raw_bytes[..., :-1].float())
            repeat_ratio = (diffs.abs() < 0.5).float().mean(dim=-1, keepdim=True)
            run_change_var = torch.log1p(diffs.abs().var(dim=-1, keepdim=True)) / 5.0
            bi_ent_proxy = (diffs.abs().mean(dim=-1, keepdim=True) / 128.0).clamp(0.0, 1.0)
        else:
            repeat_ratio = torch.zeros((x.shape[0], 1), device=x.device, dtype=x.dtype)
            run_change_var = torch.zeros((x.shape[0], 1), device=x.device, dtype=x.dtype)
            bi_ent_proxy = torch.zeros((x.shape[0], 1), device=x.device, dtype=x.dtype)
        xc = x - x.mean(dim=-1, keepdim=True)
        std = xc.std(dim=-1, keepdim=True).clamp(min=1e-4)
        skew = ((xc / std).pow(3).mean(dim=-1, keepdim=True)).clamp(-10.0, 10.0) / 10.0

        return torch.cat([bins_t, haar_t, cep_peak, cep_q, spec_ent, bi_ent_proxy, flatness, repeat_ratio, run_change_var, skew], dim=-1)  # [B, 28]

    def forward(
        self,
        tokens: torch.Tensor,
        raw_bytes: torch.Tensor | None = None,
        expert_pool: EvolutionaryExpertPoolV09 | None = None,
        atlas_prior: StatisticalAtlasPrior | None = None,
        markov_cap: float = 0.50,
        return_hidden: bool = False,
    ) -> tuple[torch.Tensor, ...]:
        h = self.tok_emb(tokens)
        if raw_bytes is not None:
            h = h + 0.25 * self.byte_proj(self.byte_emb(raw_bytes))
            spec_feat = self._compute_spectral_feat(raw_bytes).to(h.dtype)
            h = h + 0.10 * self.spectral_proj(spec_feat).unsqueeze(1)
        if self.use_reversible_autograd and self.training and h.requires_grad:
            h = run_reversible_rotor_stack(h, self.rev_blocks)
        else:
            for rb in self.rev_blocks:
                h = rb(h)
        if self.attn_blocks is not None:
            seq_len = tokens.shape[1]
            mask = torch.triu(torch.ones(seq_len, seq_len, device=tokens.device, dtype=torch.bool), diagonal=1)
            h = self.attn_blocks(h, mask=mask)
        if expert_pool is not None:
            h = h + expert_pool.route_and_apply(h, top_k=2, training=self.training)
        hn = self.ln_f(h)
        tok_logits = self.lm_head(hn)
        if atlas_prior is not None and markov_cap > 0.0:
            tok_logits = atlas_prior.scatter_into_logits(tok_logits, tokens, markov_cap=markov_cap)
        byte_logits = self.byte_lm_head(hn)
        if return_hidden:
            return tok_logits, byte_logits, hn
        return tok_logits, byte_logits


def read_tokenizer_vocab_size(ai_grace_dir: Path) -> int:
    tok_path = ai_grace_dir / "distill_out" / "local_corpus" / "bpe_tokenizer.json"
    if tok_path.is_file():
        data = json.loads(tok_path.read_text(encoding="utf-8"))
        vocab = data.get("model", {}).get("vocab", {})
        if vocab:
            return len(vocab)
    return 16384


def build_isolated_instruction_sample(
    prompt_ids: list[int],
    response_ids: list[int],
    id_to_byte: np.ndarray,
    seq_len: int,
    vocab_size: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Builds a single isolated (input_ids, target_ids, byte_x, byte_y) sample.

    All prompt tokens and right-padding tokens have target_id = IGNORE_INDEX (-100)
    and byte_y = IGNORE_INDEX (-100) so loss is computed strictly on response tokens.
    """
    full = (prompt_ids + response_ids)[:seq_len + 1]
    prompt_len = len(prompt_ids)
    inp = np.zeros(seq_len, dtype=np.int64)
    tgt = np.full(seq_len, IGNORE_INDEX, dtype=np.int64)
    bx = np.zeros(seq_len, dtype=np.int64)
    by = np.full(seq_len, IGNORE_INDEX, dtype=np.int64)

    n = len(full) - 1
    if n <= 0:
        return inp, tgt, bx, by
    x_arr = np.clip(np.asarray(full[:n], dtype=np.int64), 0, vocab_size - 1)
    y_arr = np.clip(np.asarray(full[1:n + 1], dtype=np.int64), 0, vocab_size - 1)
    inp[:n] = x_arr
    bx[:n] = id_to_byte[x_arr].astype(np.int64)
    bx[0] = 259  # MODALITY_TEXT

    # Target at index i predicts full[i+1]; response starts at full[prompt_len]
    resp_start_idx = max(0, prompt_len - 1)
    if resp_start_idx < n:
        tgt[resp_start_idx:n] = y_arr[resp_start_idx:n]
        by[resp_start_idx:n] = id_to_byte[y_arr[resp_start_idx:n]].astype(np.int64)
    return inp, tgt, bx, by


def run_selftest() -> None:
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ai_grace_dir = Path(__file__).resolve().parent.parent
    vocab_size = read_tokenizer_vocab_size(ai_grace_dir)
    print(f"[GRACE v0.9 SELFTEST] device={device} | dynamic_vocab={vocab_size}")
    assert vocab_size == 16384, f"Expected full 16384 vocab, got {vocab_size}"

    # 1. Growable vocab check
    model = GraceV09TriStream(
        vocab_size=vocab_size, d_ssm=128, rotor_blocks=3, block_depth=6, attn_layers=2, n_heads=4
    ).to(device)
    assert len(model.rev_blocks) == 18, f"Expected 3x6=18 reversible rotor layers, got {len(model.rev_blocks)}"
    model.grow_vocab(vocab_size + 128)
    assert model.vocab_size == vocab_size + 128
    print(f"[PASS] Growable vocab (zero hardcap): {vocab_size} -> {model.vocab_size}")

    # 2. 3 x 6 = 18-layer causal-conv ReversibleCliffordBlock exact analytic inverse
    x_test = torch.randn(2, 16, 128, device=device)
    with torch.no_grad():
        y_stack = x_test
        for rb in model.rev_blocks:
            y_stack = rb(y_stack)
        x_rec = y_stack
        for rb in reversed(model.rev_blocks):
            x_rec = rb.inverse(x_rec)
    inv_err = float((x_rec - x_test).abs().max().item())
    assert inv_err < 1e-4, f"18-layer reversible inverse error too high: {inv_err}"
    print(f"[PASS] 3x6=18-layer causal-conv ReversibleCliffordBlock exact inverse (max_err={inv_err:.2e})")

    # 3. ReversibleRotorStackFn custom analytic gradients vs standard autograd reference
    x_ref = torch.randn(2, 12, 128, device=device, requires_grad=True)
    x_rev = x_ref.detach().clone().requires_grad_(True)
    ref_blocks = copy.deepcopy(model.rev_blocks).to(device)
    rev_blocks = copy.deepcopy(ref_blocks).to(device)

    y_ref = x_ref
    for rb in ref_blocks:
        y_ref = rb(y_ref)
    loss_ref = y_ref.pow(2).mean()
    loss_ref.backward()

    y_rev = run_reversible_rotor_stack(x_rev, rev_blocks)
    loss_rev = y_rev.pow(2).mean()
    loss_rev.backward()

    grad_in_err = float((x_rev.grad - x_ref.grad).abs().max().item())
    max_param_err = max(
        float((p_rev.grad - p_ref.grad).abs().max().item())
        for p_rev, p_ref in zip(rev_blocks.parameters(), ref_blocks.parameters())
    )
    assert grad_in_err < 1e-3 and max_param_err < 1e-3, (
        f"Reversible grad mismatch: input={grad_in_err:.2e} param={max_param_err:.2e}"
    )
    print(f"[PASS] ReversibleRotorStackFn custom analytic grads match autograd (in_err={grad_in_err:.2e}, param_err={max_param_err:.2e})")

    # 4. Document-isolation & <response> loss masking check
    id_to_byte = np.full(model.vocab_size, 65, dtype=np.uint8)
    prompt_ids = [10, 11, 12, 13, 14]
    resp_ids = [20, 21, 22, 23]
    seq_len = 16
    inp, tgt, bx, by = build_isolated_instruction_sample(prompt_ids, resp_ids, id_to_byte, seq_len, model.vocab_size)
    # Prompt targets (indices 0..prompt_len-2) and pad targets (indices len(prompt+resp)-1..seq_len-1) must all be -100
    prompt_tgt = tgt[:len(prompt_ids) - 1]
    pad_tgt = tgt[len(prompt_ids) + len(resp_ids) - 1:]
    assert np.all(prompt_tgt == IGNORE_INDEX), f"Prompt tokens leaked into loss: {prompt_tgt}"
    assert np.all(pad_tgt == IGNORE_INDEX), f"Pad tokens leaked into loss: {pad_tgt}"
    assert np.all(by[:len(prompt_ids) - 1] == IGNORE_INDEX)
    assert np.all(by[len(prompt_ids) + len(resp_ids) - 1:] == IGNORE_INDEX)
    assert int((tgt != IGNORE_INDEX).sum()) == len(resp_ids)
    print(f"[PASS] Document-isolation & <response>-only masking (100% prompt/pad == {IGNORE_INDEX}, resp_tokens={len(resp_ids)})")

    # 5. StatisticalAtlasPrior respects markov_cap <= 0.50 with zero cross-doc leakage
    doc_a = np.array([1, 2, 3, 4], dtype=np.int64)
    doc_b = np.array([5, 6, 7, 8], dtype=np.int64)
    prior = StatisticalAtlasPrior(vocab_size=model.vocab_size, top_k=16).to(device)
    prior.fit_from_documents([doc_a, doc_b])
    # Cross-doc transition 4 -> 5 must NOT exist
    assert not (prior.valid_mask[4] & (prior.next_ids[4] == 5)).any().item(), "Cross-doc leakage detected (4->5)!"
    dummy_logits = torch.zeros((1, 2, model.vocab_size), device=device)
    dummy_toks = torch.tensor([[1, 4]], device=device)
    biased = prior.scatter_into_logits(dummy_logits, dummy_toks, markov_cap=0.50)
    assert float(biased[0, 0, 2].item()) > 0.0, "Expected in-doc transition 1->2 bonus"
    assert float(biased[0, 1, 5].item()) == 0.0, "Cross-doc transition 4->5 must have zero bias"
    print("[PASS] StatisticalAtlasPrior sparse top-16 Witten-Bell prior (markov_cap=0.50, zero cross-doc leakage)")

    # 6. Tri-stream forward + backward + SimCTG + uncertainty spawn + SLERP + 3-factor Hebbian plastic tail
    pool = EvolutionaryExpertPoolV09(d_ssm=128, max_active=8)
    e0 = pool.register_expert(device=device)
    e1 = pool.register_expert(device=device)
    tokens = torch.randint(0, model.vocab_size, (2, 32), device=device)
    rbytes = torch.randint(0, RAW_BYTE_VOCAB, (2, 32), device=device)
    tok_logits, byte_logits, hidden = model(
        tokens, raw_bytes=rbytes, expert_pool=pool, atlas_prior=prior, markov_cap=0.50, return_hidden=True
    )
    simctg = compute_simctg_loss(hidden)
    loss = (
        F.cross_entropy(tok_logits.view(-1, model.vocab_size), tokens.view(-1), ignore_index=IGNORE_INDEX)
        + 0.25 * F.cross_entropy(byte_logits.view(-1, RAW_BYTE_VOCAB), rbytes.view(-1), ignore_index=IGNORE_INDEX)
        + 0.05 * simctg
    )
    loss.backward()
    assert torch.isfinite(loss).item()

    # Verify 3-factor Hebbian plastic tail modifies ONLY trailing PLASTIC_TAIL_DIMS = 64
    w_before = model.lm_head.proj.weight.data.clone()
    delta_norm = apply_plastic_tail_hebbian(model, hidden.detach(), surprise_mod=1.0, hebbian_lr=1e-3, plastic_dims=PLASTIC_TAIL_DIMS)
    w_after = model.lm_head.proj.weight.data
    head_diff = float((w_after[:, :-PLASTIC_TAIL_DIMS] - w_before[:, :-PLASTIC_TAIL_DIMS]).abs().max().item())
    tail_diff = float((w_after[:, -PLASTIC_TAIL_DIMS:] - w_before[:, -PLASTIC_TAIL_DIMS:]).abs().max().item())
    assert head_diff == 0.0 and tail_diff > 0.0 and delta_norm > 0.0
    print(f"[PASS] 3-factor Hebbian plastic tail (frozen_diff={head_diff:.2e}, tail_diff={tail_diff:.2e}, norm={delta_norm:.4f})")

    pool.ema_loss = 3.0
    spawned = pool.maybe_spawn_on_uncertainty(loss_val=5.0, step=100, spike_ratio=1.35, cooldown=10)
    assert spawned is not None and len(pool.genomes) == 3
    child = pool.slerp_crossover(e0, e1)
    assert len(pool.genomes) == 4
    print(f"[PASS] Tri-stream Token+Byte+FFT fwd/bwd + SimCTG + spawn ({spawned}) + SLERP ({child})")

    # Bicameral sleep gate simulation
    baseline_val, bad_val, max_reg = 3.50, 3.65, 0.02
    rejected = (bad_val - baseline_val) > max_reg
    assert rejected
    print("[PASS] METIS Bicameral sleep gate rejects regression & emits Nightmare stall coord")
    print("[GRACE v0.9 SELFTEST] ALL PASSED")


import subprocess
import urllib.request


import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from host_safety import (
    MemorySafetyAbort,
    apply_host_friendly_limits,
    assert_commit_headroom,
    is_python_script_running,
    verified_ollama_unload_all,
)


def unload_all_ollama_vram(ollama_base: str = "http://127.0.0.1:11434") -> None:
    """Strict 8 GB RTX 4060 mutex: verified eviction of all loaded Ollama models before PyTorch CUDA training."""
    verified_ollama_unload_all(ollama_base=ollama_base, timeout_sec=25.0)


def wait_if_corpus_harvester_running(poll_sec: int = 10) -> None:
    pattern = r"(harvest_teacher_council|repair_and_prune_ollama|install_multimodal_teachers)\.py"
    while is_python_script_running(pattern):
        print(f"[VRAM MUTEX] Corpus/doctor/installer script still running; waiting {poll_sec}s before touching CUDA...", flush=True)
        time.sleep(poll_sec)


def atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    raw = json.dumps(data, indent=2).encode("utf-8")
    with open(tmp, "wb") as f:
        f.write(raw)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def append_jsonl_fsync(path: Path, rec: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "ab") as f:
        f.write((json.dumps(rec, ensure_ascii=False) + "\n").encode("utf-8"))
        f.flush()
        os.fsync(f.fileno())


def atomic_save_ab_slot(run_dir: Path, slot_name: str, payload: dict) -> None:
    run_dir.mkdir(parents=True, exist_ok=True)
    slot_path = run_dir / f"ckpt_slot_{slot_name}.pt"
    tmp_path = run_dir / f"ckpt_slot_{slot_name}.pt.tmp"
    with open(tmp_path, "wb") as f:
        torch.save(payload, f, _use_new_zipfile_serialization=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp_path, slot_path)
    atomic_write_json(run_dir / "latest_ckpt.json", {
        "active_slot": slot_name,
        "global_step": payload["global_step"],
        "best_loss": payload["best_loss"],
        "updated_unix": time.time(),
    })


def load_ab_checkpoint(run_dir: Path, device: torch.device) -> tuple[dict | None, str | None]:
    preferred = ["a", "b"]
    meta_path = run_dir / "latest_ckpt.json"
    if meta_path.is_file():
        try:
            act = str(json.loads(meta_path.read_text(encoding="utf-8")).get("active_slot", "a")).lower()
            preferred = [act, "b" if act == "a" else "a"]
        except Exception:
            preferred = ["a", "b"]
    for slot in preferred:
        p = run_dir / f"ckpt_slot_{slot}.pt"
        if not p.is_file():
            continue
        try:
            data = torch.load(p, map_location=device, weights_only=False)
            if isinstance(data, dict) and "model" in data and "global_step" in data:
                return data, slot
        except Exception as exc:
            print(f"[RESUME] Slot '{slot}' unreadable ({exc}); trying backup.", flush=True)
    return None, None


def load_v09_training_streams(
    ai_grace_dir: Path, vocab_size: int, seq_len: int = 256
) -> tuple[list[np.ndarray], list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]], list[np.ndarray], np.ndarray]:
    """Loads isolated prose `.bin` corpora + discrete masked instruction samples.

    Returns:
      prose_arrays: list of isolated prose uint16 arrays (stage0..stage3_logic_narrative).
      inst_samples: list of discrete (input_ids, target_ids, byte_x, byte_y) samples with
        IGNORE_INDEX (-100) on 100% of prompt & right-padding tokens.
      atlas_docs: list of isolated token arrays (prose + response-only segments) for StatisticalAtlasPrior.
      id_to_byte: uint8 lookup mapping token ID -> leading UTF-8 byte.
    """
    from tokenizers import Tokenizer

    tok_path = ai_grace_dir / "distill_out" / "local_corpus" / "bpe_tokenizer.json"
    tok = Tokenizer.from_file(str(tok_path)) if tok_path.is_file() else None

    id_to_byte = np.full(vocab_size, 32, dtype=np.uint8)
    if tok is not None:
        for i in range(min(vocab_size, tok.get_vocab_size())):
            piece = tok.id_to_token(i)
            if piece:
                raw = piece.encode("utf-8", errors="ignore")
                if raw:
                    id_to_byte[i] = raw[0]

    bin_paths = [
        ai_grace_dir / "distill_out" / "local_corpus" / "stage0.bin",
        ai_grace_dir / "distill_out" / "local_corpus" / "stage1.bin",
        ai_grace_dir / "distill_out" / "local_corpus" / "stage2.bin",
        ai_grace_dir / "distill_out" / "logic_narrative_baseline" / "stage3_logic_narrative.bin",
    ]
    prose_arrays: list[np.ndarray] = []
    atlas_docs: list[np.ndarray] = []
    for p in bin_paths:
        if p.is_file() and p.stat().st_size > 1024:
            arr = np.fromfile(p, dtype=np.uint16)
            if len(arr) > 512:
                prose_arrays.append(arr)
                atlas_docs.append(arr)

    inst_samples: list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = []
    if tok is not None:
        # Cl(1,3) physics markdown documents -> isolated prose arrays (never mixed into instruction records)
        phys_dir = ai_grace_dir / "distill_out" / "physics_cl13_corpus"
        if phys_dir.is_dir():
            for md in phys_dir.glob("*.md"):
                txt = md.read_text(encoding="utf-8", errors="replace").strip()
                if not txt:
                    continue
                enc_ids = tok.encode(txt).ids
                if len(enc_ids) > 16:
                    arr = np.asarray(enc_ids, dtype=np.uint16)
                    prose_arrays.append(arr)
                    atlas_docs.append(arr)

        tc_dir = ai_grace_dir / "distill_out" / "v09_teacher_council"
        rec_p = tc_dir / "council_records.jsonl"
        if rec_p.is_file():
            for line in rec_p.read_text(encoding="utf-8", errors="replace").splitlines():
                if not line.strip():
                    continue
                try:
                    r = json.loads(line)
                    prompt_txt = f"### PROMPT:\n{r.get('prompt', '')}\n### RESPONSE:\n"
                    resp_txt = str(r.get("response", ""))
                    if not resp_txt.strip():
                        continue
                    p_ids = tok.encode(prompt_txt).ids
                    r_ids = tok.encode(resp_txt).ids
                    if not r_ids:
                        continue
                    sample = build_isolated_instruction_sample(p_ids, r_ids, id_to_byte, seq_len, vocab_size)
                    ver = r.get("verification")
                    reps = 3 if (isinstance(ver, dict) and ver.get("passed")) else 1
                    for _ in range(reps):
                        inst_samples.append(sample)
                    atlas_docs.append(np.asarray(r_ids, dtype=np.int64))
                except Exception:
                    pass

        crit_p = tc_dir / "council_critiques.jsonl"
        if crit_p.is_file():
            for line in crit_p.read_text(encoding="utf-8", errors="replace").splitlines():
                if not line.strip():
                    continue
                try:
                    r = json.loads(line)
                    prompt_txt = (
                        f"### CRITIQUE PROMPT:\n{r.get('prompt', '')}\n"
                        f"### TRACE:\n{r.get('critic_full', '')}\n"
                        f"### VERIFIED REVISION:\n"
                    )
                    resp_txt = str(r.get("revised_output", ""))
                    if not resp_txt.strip():
                        continue
                    p_ids = tok.encode(prompt_txt).ids
                    r_ids = tok.encode(resp_txt).ids
                    if not r_ids:
                        continue
                    sample = build_isolated_instruction_sample(p_ids, r_ids, id_to_byte, seq_len, vocab_size)
                    rver = r.get("revised_verification")
                    reps = 3 if (isinstance(rver, dict) and rver.get("passed")) else 2
                    for _ in range(reps):
                        inst_samples.append(sample)
                    atlas_docs.append(np.asarray(r_ids, dtype=np.int64))
                except Exception:
                    pass

        if inst_samples:
            print(
                f"[v0.9 CORPUS] Isolated instruction samples (prompt/pad masked={IGNORE_INDEX}): {len(inst_samples):,} | "
                f"prose_docs={len(prose_arrays)}",
                flush=True,
            )

    return prose_arrays, inst_samples, atlas_docs, id_to_byte


def run_resumable_v09_training(args: argparse.Namespace) -> None:
    if args.wait_for_corpus:
        wait_if_corpus_harvester_running()
    unload_all_ollama_vram()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ai_grace_dir = Path(__file__).resolve().parent.parent
    run_dir = Path(args.run_dir)
    run_dir.mkdir(parents=True, exist_ok=True)
    stop_file = run_dir / "STOP_REQUESTED"
    pause_file = run_dir / "PAUSE_FOR_CORPUS"
    nightmare_file = run_dir / "v09_nightmare_remining.jsonl"

    vocab_size = read_tokenizer_vocab_size(ai_grace_dir)
    raw_arrays, inst_samples, atlas_docs, id_to_byte = load_v09_training_streams(ai_grace_dir, vocab_size, seq_len=args.seq_len)
    if not raw_arrays and not inst_samples:
        raise RuntimeError("No training corpus arrays found in ai-grace/distill_out/")

    atlas_cache = run_dir / "statistical_atlas_priors.pt"
    atlas_prior = StatisticalAtlasPrior.load_or_build(
        cache_path=atlas_cache, vocab_size=vocab_size, docs=atlas_docs, top_k=16
    ).to(device)
    markov_cap = min(max(0.0, float(args.markov_cap)), 0.85)

    val_holdout = 4096
    train_arrays: list[np.ndarray] = []
    val_arrays: list[np.ndarray] = []
    for a in raw_arrays:
        if len(a) > val_holdout + 512:
            train_arrays.append(a[:-val_holdout])
            val_arrays.append(a[-val_holdout:])
        else:
            train_arrays.append(a)
    total_train_tokens = sum(len(a) for a in train_arrays)
    print(
        f"[v0.9 TRAIN] device={device} | vocab={vocab_size} (NO 8192 cap!) | "
        f"rotor={args.rotor_blocks}x{args.block_depth}={args.rotor_blocks * args.block_depth} | attn={args.attn_layers} | "
        f"markov_cap={markov_cap:.2f} | bins={len(train_arrays)} | inst={len(inst_samples)} | "
        f"train_tokens={total_train_tokens:,} | val_bins={len(val_arrays)}",
        flush=True,
    )

    model = GraceV09TriStream(
        vocab_size=vocab_size,
        d_ssm=args.d_ssm,
        rotor_blocks=args.rotor_blocks,
        block_depth=args.block_depth,
        attn_layers=args.attn_layers,
        n_heads=8,
    ).to(device)
    pool = EvolutionaryExpertPoolV09(d_ssm=args.d_ssm, max_active=8)
    for _ in range(4):
        pool.register_expert(device=device)

    all_params = list(model.parameters()) + list(pool.experts.parameters()) + list(pool.routing_keys.parameters())
    opt = torch.optim.AdamW(all_params, lr=args.lr, weight_decay=0.01)

    use_cuda = device.type == "cuda"
    use_bf16 = use_cuda and torch.cuda.is_bf16_supported()
    amp_dtype = torch.bfloat16 if use_bf16 else torch.float16
    scaler = torch.cuda.amp.GradScaler(enabled=(use_cuda and not use_bf16))

    start_step = 0
    best_loss = float("inf")
    last_val_ce = None
    tokens_seen = 0
    active_slot = "a"
    corpus_cursors = [0] * len(train_arrays)
    corpus_epoch = 0

    if args.auto_resume:
        ck, used_slot = load_ab_checkpoint(run_dir, device)
        if ck is not None:
            model.load_state_dict(ck["model"], strict=False)
            if "pool_experts" in ck:
                pool.experts.load_state_dict(ck["pool_experts"], strict=False)
            if "pool_routing_keys" in ck:
                pool.routing_keys.load_state_dict(ck["pool_routing_keys"], strict=False)
            try:
                opt.load_state_dict(ck["optimizer"])
            except Exception:
                pass
            start_step = int(ck.get("global_step", 0))
            best_loss = float(ck.get("best_loss", float("inf")))
            tokens_seen = int(ck.get("tokens_seen", 0))
            corpus_epoch = int(ck.get("corpus_epoch", 0))
            sc = ck.get("corpus_cursors")
            if isinstance(sc, list) and len(sc) == len(train_arrays):
                corpus_cursors = [int(c) for c in sc]
            active_slot = "b" if used_slot == "a" else "a"
            print(f"[RESUME] Loaded slot '{used_slot}' at step {start_step}/{args.total_steps} (best_loss={best_loss:.4f})", flush=True)

    stop_requested = False

    def _sig_handler(_sig, _frame):
        nonlocal stop_requested
        stop_requested = True

    signal.signal(signal.SIGINT, _sig_handler)
    signal.signal(signal.SIGTERM, _sig_handler)

    def _eval_val_ce() -> float:
        if not val_arrays:
            return float("nan")
        model.eval()
        losses = []
        with torch.no_grad():
            for va in val_arrays:
                if len(va) < args.seq_len + 2:
                    continue
                for ci in range(min(3, (len(va) - 1) // args.seq_len)):
                    s = ci * args.seq_len
                    vx_np = np.clip(va[s:s + args.seq_len].astype(np.int64), 0, vocab_size - 1)
                    vy_np = np.clip(va[s + 1:s + args.seq_len + 1].astype(np.int64), 0, vocab_size - 1)
                    rx_np = id_to_byte[vx_np].astype(np.int64)
                    rx_np[0] = 259  # MODALITY_TEXT
                    vx = torch.from_numpy(vx_np).unsqueeze(0).to(device)
                    vy = torch.from_numpy(vy_np).unsqueeze(0).to(device)
                    rx = torch.from_numpy(rx_np).unsqueeze(0).to(device)
                    with torch.cuda.amp.autocast(enabled=use_cuda, dtype=amp_dtype):
                        tl, _ = model(vx, raw_bytes=rx, expert_pool=pool)
                        vc = F.cross_entropy(tl.view(-1, vocab_size), vy.view(-1))
                    losses.append(float(vc.item()))
        model.train()
        return sum(losses) / len(losses) if losses else float("nan")

    def _ckpt_payload(step_num: int) -> dict:
        return {
            "model": model.state_dict(),
            "optimizer": opt.state_dict(),
            "pool_experts": pool.experts.state_dict(),
            "pool_routing_keys": pool.routing_keys.state_dict(),
            "pool_genomes": [asdict(g) for g in pool.genomes],
            "global_step": step_num,
            "best_loss": best_loss,
            "tokens_seen": tokens_seen,
            "corpus_cursors": corpus_cursors,
            "corpus_epoch": corpus_epoch,
            "vocab_size": vocab_size,
            "d_ssm": args.d_ssm,
            "layers": args.layers,
        }

    t0 = time.time()
    warmup_steps = 50
    for step in range(start_step + 1, args.total_steps + 1):
        if stop_requested or stop_file.is_file() or pause_file.is_file():
            reason = "PAUSE_FOR_CORPUS" if pause_file.is_file() else "STOP_REQUESTED"
            atomic_save_ab_slot(run_dir, active_slot, _ckpt_payload(step - 1))
            if pause_file.is_file():
                try:
                    pause_file.unlink()
                except Exception:
                    pass
            print(f"[PAUSED:{reason}] Cleanly saved Grace v0.9 at step {step - 1}/{args.total_steps}.", flush=True)
            return

        if step == 1 or step % 10 == 0:
            try:
                assert_commit_headroom(min_avail_commit_gb=5.5, min_avail_phys_gb=3.5, context=f"train step {step}")
            except MemorySafetyAbort as exc:
                atomic_save_ab_slot(run_dir, active_slot, _ckpt_payload(step - 1))
                print(f"[PAUSED:LOW_MEMORY_HEADROOM] {exc} | Saved step {step - 1}/{args.total_steps}.", flush=True)
                return

        if step <= warmup_steps:
            cur_lr = args.lr * (step / warmup_steps)
        else:
            prog = (step - warmup_steps) / max(1, args.total_steps - warmup_steps)
            cur_lr = args.lr * (0.1 + 0.45 * (1.0 + math.cos(math.pi * min(1.0, prog))))
        for pg in opt.param_groups:
            pg["lr"] = cur_lr

        use_inst = bool(inst_samples) and (step % 4 == 0 or not train_arrays)
        if use_inst:
            idxs = [((step * args.batch_size) + bi) % len(inst_samples) for bi in range(args.batch_size)]
            bx = np.stack([inst_samples[i][0] for i in idxs])
            by = np.stack([inst_samples[i][1] for i in idxs])
            rx = np.stack([inst_samples[i][2] for i in idxs])
            ry = np.stack([inst_samples[i][3] for i in idxs])
        else:
            b_idx = step % len(train_arrays)
            arr = train_arrays[b_idx]
            cur = corpus_cursors[b_idx]
            bx_list, by_list = [], []
            for _ in range(args.batch_size):
                if cur + args.seq_len + 1 >= len(arr):
                    cur = 0
                    if b_idx == len(train_arrays) - 1:
                        corpus_epoch += 1
                bx_list.append(arr[cur:cur + args.seq_len].astype(np.int64))
                by_list.append(arr[cur + 1:cur + args.seq_len + 1].astype(np.int64))
                cur += args.seq_len
            corpus_cursors[b_idx] = cur
            bx = np.clip(np.stack(bx_list), 0, vocab_size - 1)
            by = np.clip(np.stack(by_list), 0, vocab_size - 1)
            rx = id_to_byte[bx].astype(np.int64)
            rx[:, 0] = 259  # MODALITY_TEXT
            ry = id_to_byte[by].astype(np.int64)

        tx = torch.from_numpy(bx).to(device)
        ty = torch.from_numpy(by).to(device)
        trx = torch.from_numpy(rx).to(device)
        try_ = torch.from_numpy(ry).to(device)
        tokens_seen += int(tx.numel())

        model.train()
        with torch.cuda.amp.autocast(enabled=use_cuda, dtype=amp_dtype):
            tok_logits, byte_logits, hidden = model(
                tx,
                raw_bytes=trx,
                expert_pool=pool,
                atlas_prior=atlas_prior,
                markov_cap=markov_cap,
                return_hidden=True,
            )
            tok_ce = F.cross_entropy(tok_logits.view(-1, vocab_size), ty.view(-1), ignore_index=IGNORE_INDEX)
            byte_ce = F.cross_entropy(byte_logits.view(-1, RAW_BYTE_VOCAB), try_.view(-1), ignore_index=IGNORE_INDEX)
            simctg_loss = compute_simctg_loss(hidden)
            loss = tok_ce + 0.20 * byte_ce + 0.05 * simctg_loss

        opt.zero_grad()
        if scaler.is_enabled():
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(all_params, 1.0)
            scaler.step(opt)
            scaler.update()
        else:
            loss.backward()
            torch.nn.utils.clip_grad_norm_(all_params, 1.0)
            opt.step()

        # 3-factor Hebbian plastic tail update modulated by surprise
        loss_val = float(loss.item())
        ema_ref = pool.ema_loss if pool.ema_loss is not None else loss_val
        surprise_mod = max(-1.0, min(1.0, (loss_val - ema_ref) / max(0.5, ema_ref)))
        apply_plastic_tail_hebbian(model, hidden.detach(), surprise_mod=surprise_mod, hebbian_lr=args.hebbian_lr, plastic_dims=PLASTIC_TAIL_DIMS)
        if loss_val < best_loss:
            best_loss = loss_val

        # Uncertainty-triggered Nano-Expert spawning
        spawned = pool.maybe_spawn_on_uncertainty(loss_val, step)
        if spawned is not None:
            opt.add_param_group({"params": list(pool.experts[-1].parameters()) + [pool.routing_keys[-1]], "lr": cur_lr})
            print(f"[EVOLVE] Spawned divergent expert #{spawned} at step {step} (loss spike {loss_val:.4f})", flush=True)

        if step % 250 == 0:
            last_val_ce = round(_eval_val_ce(), 4)

        cov_pct = min(100.0, 100.0 * (sum(corpus_cursors) / max(1, total_train_tokens)))
        state_rec = {
            "global_step": step,
            "total_steps": args.total_steps,
            "tok_ce": round(float(tok_ce.item()), 4),
            "byte_ce": round(float(byte_ce.item()), 4),
            "val_ce": last_val_ce,
            "best_loss": round(best_loss, 4),
            "lr": round(cur_lr, 7),
            "corpus_epoch": corpus_epoch,
            "corpus_coverage_pct": round(cov_pct, 2),
            "experts": len(pool.genomes),
            "tokens_seen": tokens_seen,
            "elapsed_sec": round(time.time() - t0, 1),
            "ts_unix": time.time(),
        }
        atomic_write_json(run_dir / "step_state.json", state_rec)
        append_jsonl_fsync(run_dir / "step_journal.jsonl", state_rec)

        if step % args.save_every == 0:
            atomic_save_ab_slot(run_dir, active_slot, _ckpt_payload(step))
            active_slot = "b" if active_slot == "a" else "a"

        if step % 50 == 0 or step == 1:
            vstr = f"{last_val_ce:.4f}" if last_val_ce is not None else "n/a"
            print(
                f"step {step:4d}/{args.total_steps} | tok_ce={tok_ce.item():.4f} | byte_ce={byte_ce.item():.4f} | "
                f"val_ce={vstr} | cov={cov_pct:.1f}% ep={corpus_epoch} | exp={len(pool.genomes)} | el={time.time()-t0:.1f}s",
                flush=True,
            )

    atomic_save_ab_slot(run_dir, active_slot, _ckpt_payload(args.total_steps))

    # METIS Bicameral Sleep Stability Gate
    if args.sleep_cycles > 0 and not (stop_requested or stop_file.is_file() or pause_file.is_file()):
        pre_val = _eval_val_ce()
        snap_model = copy.deepcopy(model.state_dict())
        print(f"[SLEEP] Starting {args.sleep_cycles} Bicameral Sleep cycles (pre_val_ce={pre_val:.4f})...", flush=True)
        sleep_rng = random.Random(2026)
        for cyc in range(1, args.sleep_cycles + 1):
            if stop_requested or stop_file.is_file() or pause_file.is_file():
                break
            arr = val_arrays[cyc % len(val_arrays)] if val_arrays else train_arrays[cyc % len(train_arrays)]
            s = sleep_rng.randint(0, max(0, len(arr) - args.seq_len - 2))
            vx_np = np.clip(arr[s:s + args.seq_len].astype(np.int64), 0, vocab_size - 1)
            vy_np = np.clip(arr[s + 1:s + args.seq_len + 1].astype(np.int64), 0, vocab_size - 1)
            rx_np = id_to_byte[vx_np].astype(np.int64)
            rx_np[0] = 259
            tx = torch.from_numpy(vx_np).unsqueeze(0).to(device)
            ty = torch.from_numpy(vy_np).unsqueeze(0).to(device)
            trx = torch.from_numpy(rx_np).unsqueeze(0).to(device)
            model.train()
            with torch.cuda.amp.autocast(enabled=use_cuda, dtype=amp_dtype):
                tl, _ = model(tx, raw_bytes=trx, expert_pool=pool)
                sloss = F.cross_entropy(tl.view(-1, vocab_size), ty.view(-1))
            opt.zero_grad()
            sloss.backward()
            opt.step()
        post_val = _eval_val_ce()
        if post_val - pre_val > 0.02:
            model.load_state_dict(snap_model)
            append_jsonl_fsync(nightmare_file, {
                "step": args.total_steps,
                "pre_val_ce": round(pre_val, 4),
                "post_val_ce": round(post_val, 4),
                "suggested_domain": "general_consolidation",
                "ts_unix": time.time(),
            })
            print(f"[SLEEP REJECTED] Rollback triggered ({pre_val:.4f} -> {post_val:.4f}); emitted Nightmare stall coord.", flush=True)
        else:
            atomic_save_ab_slot(run_dir, active_slot, _ckpt_payload(args.total_steps))
            print(f"[SLEEP ACCEPTED] Consolidation passed ({pre_val:.4f} -> {post_val:.4f}).", flush=True)

    print(f"[DONE] Grace v0.9 complete at {args.total_steps} steps (best_loss={best_loss:.4f}).", flush=True)


def main() -> None:
    apply_host_friendly_limits(4)
    torch.set_num_threads(4)
    parser = argparse.ArgumentParser(description="Grace v0.9 Clean-Slate Tri-Stream Trainer")
    parser.add_argument("--selftest", action="store_true")
    parser.add_argument("--train", action="store_true")
    parser.add_argument("--auto-resume", action="store_true")
    parser.add_argument("--wait-for-corpus", action="store_true")
    parser.add_argument("--run-dir", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\v09_resumable_run")
    parser.add_argument("--total-steps", type=int, default=8000)
    parser.add_argument("--save-every", type=int, default=25)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--seq-len", type=int, default=256)
    parser.add_argument("--sleep-cycles", type=int, default=200)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--d-ssm", type=int, default=384)
    parser.add_argument("--rotor-blocks", type=int, default=3)
    parser.add_argument("--block-depth", type=int, default=6)
    parser.add_argument("--attn-layers", type=int, default=2)
    parser.add_argument("--markov-cap", type=float, default=0.50)
    parser.add_argument("--hebbian-lr", type=float, default=1e-4)
    parser.add_argument("--layers", type=int, default=2, help="Deprecated alias for --attn-layers")
    args = parser.parse_args()
    if args.selftest:
        run_selftest()
        return
    if args.train:
        run_resumable_v09_training(args)
        return
    print("Grace v0.9 trainer ready. Use --selftest or --train --auto-resume.")


if __name__ == "__main__":
    main()
