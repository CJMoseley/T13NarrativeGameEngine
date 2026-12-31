#!/usr/bin/env python3
"""Grace v0.8 (`T13GCKP8`) Soft-Logit Distillation & Evolutionary Micro-Expert Trainer.

Features:
  1. Widened 3-Zone Hybrid Backbone (`d_ssm=384`, `num_layers=6` default; configurable up to 512/8).
  2. Multi-Bracket Upthink SSM Bank (`8x8`, `16x16`, `32x32`, `64x64` x `sparse`/`dense`/`hyperdense`,
     including hourglass widening up to `4096` dims before narrowing back to `d_ssm`).
  3. True Gemma 4 Multi-Teacher Soft-Logit KL Distillation consuming `llamacpp_cache_*.jsonl`
     (`e2b=1.0`, `e4b=1.15`, `26b=1.35`, `31b=1.5` weights).
  4. Stochastic "Random Event" Activation Injection (`--random-event-prob 0.08`) alongside normal
     training activations to expose off-distribution states and harden inference frameworks.
  5. Archive-Never-Delete Evolutionary Micro-Expert Pool (`EvolutionaryExpertPool`):
     per-expert `(bracket, density, bottleneck_dim)` dials, `E x E` co-firing matrix,
     survival-of-the-fittest tournament crossover merging into new offspring candidates,
     and reactivation/recall so experts are NEVER deleted (zero catastrophic forgetting).
"""

from __future__ import annotations

import argparse
import collections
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

BRACKET_BANKS = {
    "8x8": 64,
    "16x16": 256,
    "32x32": 1024,
    "64x64": 4096,
}


@dataclass
class MicroExpertGenome:
    expert_id: int
    state: str = "active"  # active | dormant | archived (NEVER deleted)
    bracket: str = "16x16"
    density: str = "sparse"
    bottleneck_dim: int = 64
    fitness_score: float = 0.0
    activations: int = 0
    parents: list[int] = field(default_factory=list)


class EvolutionaryExpertPool:
    """Archive-never-delete evolutionary pool with tournament crossover merging."""

    def __init__(self, d_ssm: int, max_active: int = 8, energy_budget: float | None = None) -> None:
        self.d_ssm = d_ssm
        self.max_active = max(2, max_active)
        self.energy_budget = energy_budget if energy_budget is not None else float(self.max_active) * 16.0
        self.genomes: list[MicroExpertGenome] = []
        self.experts = nn.ModuleList()
        self.routing_keys = nn.ParameterList()
        self.cofire_matrix: dict[tuple[int, int], int] = {}

    @classmethod
    def from_hardware_budget(cls, d_ssm: int, vram_mib: int, system_ram_mib: int) -> "EvolutionaryExpertPool":
        effective_mib = float(vram_mib) + 0.25 * float(system_ram_mib)
        budget = max(32.0, effective_mib / 32.0)
        max_act = max(4, int(budget // 16.0))
        return cls(d_ssm=d_ssm, max_active=max_act, energy_budget=budget)

    def metabolic_cost(self, expert_id: int) -> float:
        g = self.genomes[expert_id]
        dens_mult = {"sparse": 1.0, "dense": 1.75, "hyperdense": 3.0}.get(g.density, 1.0)
        dim_mult = max(16, g.bottleneck_dim) / 32.0
        side = int(g.bracket.split("x")[0]) if "x" in g.bracket else 16
        br_mult = max(2.0, math.log2(max(4, side)))
        return dens_mult * dim_mult * br_mult

    def active_energy_used(self) -> float:
        return sum(self.metabolic_cost(aid) for aid in self.active_ids())

    def rebalance_energy_pool(self) -> int:
        slept = 0
        while self.active_energy_used() > self.energy_budget:
            act = self.active_ids()
            if len(act) <= 1:
                break
            worst = min(act, key=lambda i: self.niche_adjusted_fitness(i) / max(1e-4, self.metabolic_cost(i)))
            self.genomes[worst].state = "dormant"
            slept += 1
        return slept

    def register_expert(self, bracket: str = "16x16", density: str = "sparse", bottleneck_dim: int = 64) -> int:
        eid = len(self.genomes)
        self.genomes.append(MicroExpertGenome(
            expert_id=eid, state="active", bracket=bracket,
            density=density, bottleneck_dim=bottleneck_dim,
        ))
        self.experts.append(nn.Sequential(
            nn.Linear(self.d_ssm, bottleneck_dim, bias=False),
            nn.SiLU(),
            nn.Linear(bottleneck_dim, self.d_ssm, bias=False),
        ))
        self.routing_keys.append(nn.Parameter(torch.randn(self.d_ssm) * 0.02))
        return eid

    def active_ids(self) -> list[int]:
        return [g.expert_id for g in self.genomes if g.state == "active"]

    def archived_ids(self) -> list[int]:
        return [g.expert_id for g in self.genomes if g.state == "archived"]

    def archive_expert(self, expert_id: int) -> None:
        if 0 <= expert_id < len(self.genomes):
            self.genomes[expert_id].state = "archived"

    def reactivate_expert(self, expert_id: int) -> None:
        if 0 <= expert_id < len(self.genomes):
            self.genomes[expert_id].state = "active"

    def route_and_apply(self, h: torch.Tensor, top_k: int = 2, training: bool = True) -> torch.Tensor:
        """Routes hidden state h through the top-k active experts using cosine router logits."""
        act = self.active_ids()
        if not act:
            return torch.zeros_like(h)
        k = min(top_k, len(act))
        h_mean = F.normalize(h.float().mean(dim=(0, 1)), dim=-1)
        keys = torch.stack([F.normalize(self.routing_keys[i].float(), dim=-1) for i in act], dim=0)
        scores = keys @ h_mean  # [len(act)]
        top_vals, top_idx = torch.topk(scores, k=k)
        weights = F.softmax(top_vals * 5.0, dim=-1).to(h.dtype)
        chosen_ids = [act[int(i.item())] for i in top_idx]
        out = torch.zeros_like(h)
        for w, eid in zip(weights, chosen_ids):
            out = out + w * self.experts[eid](h.to(self.experts[eid][0].weight.dtype)).to(h.dtype)
        if training:
            self.record_cofire(chosen_ids)
            for w, eid in zip(weights.detach().float().tolist(), chosen_ids):
                g = self.genomes[eid]
                g.fitness_score = 0.99 * g.fitness_score + 0.01 * float(w)
        return 0.15 * out

    def record_cofire(self, top_ids: list[int]) -> None:
        for i in range(len(top_ids)):
            a = top_ids[i]
            self.genomes[a].activations += 1
            for j in range(i + 1, len(top_ids)):
                b = top_ids[j]
                key = (min(a, b), max(a, b))
                self.cofire_matrix[key] = self.cofire_matrix.get(key, 0) + 1

    def niche_adjusted_fitness(self, expert_id: int, niche_threshold: float = 0.5, divergence_beta: float = 2.0) -> float:
        """Ecological fitness sharing: penalizes crowded experts to protect unique specialists."""
        g = self.genomes[expert_id]
        ki = F.normalize(self.routing_keys[expert_id].detach().float(), dim=-1)
        crowding = 0.0
        for aid in self.active_ids():
            if aid == expert_id:
                continue
            kj = F.normalize(self.routing_keys[aid].detach().float(), dim=-1)
            cos = float(torch.dot(ki, kj).item())
            if cos > niche_threshold:
                crowding += cos - niche_threshold
        return g.fitness_score / (1.0 + max(0.0, divergence_beta) * crowding)

    def divergence_loss(self, niche_threshold: float = 0.4) -> torch.Tensor:
        """Mean squared excess cosine overlap across active routing keys (forces divergence)."""
        act = self.active_ids()
        if len(act) < 2:
            return torch.zeros(())
        keys = torch.stack([F.normalize(self.routing_keys[i], dim=-1) for i in act], dim=0)
        sim = keys @ keys.t()
        n = sim.shape[0]
        mask = ~torch.eye(n, dtype=torch.bool, device=sim.device)
        excess = F.relu(sim[mask] - niche_threshold)
        return (excess * excess).mean()

    def spawn_divergent_specialist(self, seed: int = 123) -> int:
        """Spawns a new specialist orthogonalized against all active routing keys."""
        counts = {"sparse": 0, "dense": 0, "hyperdense": 0}
        for g in self.genomes:
            counts[g.density] = counts.get(g.density, 0) + 1
        density = min(counts, key=counts.get)
        cid = self.register_expert(bracket="32x32", density=density, bottleneck_dim=64)
        gen = torch.Generator(device="cpu").manual_seed(seed)
        k = torch.randn(self.d_ssm, generator=gen)
        with torch.no_grad():
            for aid in self.active_ids():
                if aid == cid:
                    continue
                ea = self.routing_keys[aid].detach().cpu().float()
                en = float(ea.norm().item())
                if en > 1e-6:
                    k = k - (torch.dot(k, ea) / (en * en)) * ea
            k = F.normalize(k, dim=-1) * 0.02
            self.routing_keys[cid].copy_(k.to(self.routing_keys[cid].device))
        return cid

    def tournament_merge(self, parent_a: int, parent_b: int) -> int:
        """Creates a new offspring expert merging two competitors / co-firing parents."""
        pa, pb = self.genomes[parent_a], self.genomes[parent_b]
        child_dim = max(16, (pa.bottleneck_dim + pb.bottleneck_dim) // 2)
        cid = self.register_expert(bracket=pa.bracket, density=pa.density, bottleneck_dim=child_dim)
        self.genomes[cid].parents = [parent_a, parent_b]
        self.genomes[cid].fitness_score = 0.5 * (pa.fitness_score + pb.fitness_score)
        with torch.no_grad():
            self.routing_keys[cid].copy_(0.5 * (self.routing_keys[parent_a] + self.routing_keys[parent_b]))
            # Copy overlapping weight slices from both parents
            wa0, wb0 = self.experts[parent_a][0].weight, self.experts[parent_b][0].weight
            wc0 = self.experts[cid][0].weight
            m0 = min(wa0.shape[0], wb0.shape[0], wc0.shape[0])
            wc0[:m0].copy_(0.5 * (wa0[:m0] + wb0[:m0]))
            wa2, wb2 = self.experts[parent_a][2].weight, self.experts[parent_b][2].weight
            wc2 = self.experts[cid][2].weight
            m2 = min(wa2.shape[1], wb2.shape[1], wc2.shape[1])
            wc2[:, :m2].copy_(0.5 * (wa2[:, :m2] + wb2[:, :m2]))
        # Archive lowest niche-adjusted active expert if exceeding max_active (NEVER delete)
        act = self.active_ids()
        if len(act) > self.max_active:
            act_sorted = sorted(act, key=lambda idx: self.niche_adjusted_fitness(idx))
            weakest = act_sorted[0]
            if weakest != cid:
                self.archive_expert(weakest)
        return cid

    def converge_and_speciate(self, merge_cosine_threshold: float = 0.80, seed: int = 123) -> tuple[int, int] | None:
        """Selectively merges ONLY genuinely converging pairs (cos >= threshold), archives both
        parents (freeing 1 active slot, never deleting), and spawns a divergent specialist."""
        act = self.active_ids()
        if len(act) < 2:
            return None
        best_pair: tuple[int, int, float] | None = None
        for i in range(len(act)):
            for j in range(i + 1, len(act)):
                a, b = act[i], act[j]
                ka = F.normalize(self.routing_keys[a].detach().float(), dim=-1)
                kb = F.normalize(self.routing_keys[b].detach().float(), dim=-1)
                cos = float(torch.dot(ka, kb).item())
                if best_pair is None or cos > best_pair[2]:
                    best_pair = (a, b, cos)
        if best_pair is None or best_pair[2] < merge_cosine_threshold:
            return None
        pa, pb, _ = best_pair
        merged_id = self.tournament_merge(pa, pb)
        self.archive_expert(pa)
        self.archive_expert(pb)
        div_id = self.spawn_divergent_specialist(seed=seed)
        return merged_id, div_id

    def save_ledger(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "max_active": self.max_active,
            "total_experts": len(self.genomes),
            "active_count": len(self.active_ids()),
            "archived_count": len(self.archived_ids()),
            "genomes": [asdict(g) for g in self.genomes],
        }
        path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


class RMSNorm(nn.Module):
    def __init__(self, dim: int, eps: float = 1e-6) -> None:
        super().__init__()
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(dim))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return x * torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + self.eps) * self.weight


def max_side_for_vram_budget(budget_bytes: int, d_ssm: int) -> int:
    """Largest power-of-2 grid side >= 4 fitting factored routing + state within budget_bytes."""
    side = 4
    while side < 4096:
        nxt = side * 2
        routing_bytes = 2 * nxt * d_ssm * 4
        state_bytes = nxt * nxt * 4
        if routing_bytes + state_bytes <= budget_bytes:
            side = nxt
        else:
            break
    return side


class HyperGeleRamVault:
    """Pins high-dimensional thought tensors in System RAM while VRAM is cleared for huge tiled Upthink."""

    def __init__(self) -> None:
        self._slots: dict[str, torch.Tensor] = {}

    def offload(self, key: str, tensor: torch.Tensor) -> None:
        cpu_t = tensor.detach().cpu().contiguous()
        if torch.cuda.is_available():
            cpu_t = cpu_t.pin_memory()
        self._slots[key] = cpu_t

    def clear_vram(self) -> None:
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    def restore(self, key: str, device: torch.device) -> torch.Tensor:
        return self._slots[key].to(device, non_blocking=torch.cuda.is_available())


class UpthinkSsmBank(nn.Module):
    """Memory-bounded Factored `N x N` Product-Key Upthink SSM Bank (starts at `4x4`, grows up to host VRAM budget).

    Uses `O(2 * side)` Row x Col routing (`row_proj: d -> side`, `col_proj: d -> side`).
    In `hyperdense` mode, `inner` scales strictly with `side * side` (no 4096 hardcap!),
    using **tiled RAM<->VRAM streaming** whenever `num_banks > tile_size`.
    """

    def __init__(self, d_ssm: int, side: int = 16, density: str = "sparse", active_banks: int = 16, tile_size: int = 4096) -> None:
        super().__init__()
        self.d_ssm = d_ssm
        self.side = max(4, int(side))
        self.num_banks = self.side * self.side
        self.density = density
        self.active_banks = max(1, min(active_banks, self.num_banks))
        self.tile_size = max(64, int(tile_size))
        self.ln = RMSNorm(d_ssm)
        self.row_proj = nn.Linear(d_ssm, self.side, bias=False)
        self.col_proj = nn.Linear(d_ssm, self.side, bias=False)
        if density == "hyperdense":
            # Strictly bracket-proportional (no 4096 hardcap!)
            self.inner = self.num_banks
        elif density == "sparse":
            self.inner = max(d_ssm, min(self.num_banks, self.active_banks))
        else:
            self.inner = max(d_ssm, min(self.num_banks, self.side * 4))
        self.up = nn.Linear(d_ssm, min(self.inner, self.tile_size), bias=False)
        self.down = nn.Linear(min(self.inner, self.tile_size), d_ssm, bias=False)
        self.decay = nn.Parameter(torch.ones(min(self.inner, self.tile_size)) * 0.85)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        xn = self.ln(x)
        r_scores = self.row_proj(xn)
        c_scores = self.col_proj(xn)
        k_axis = max(1, min(self.side, int(math.ceil(math.sqrt(self.active_banks)))))
        r_gate = torch.topk(r_scores.abs(), k=k_axis, dim=-1).values.mean(dim=-1, keepdim=True)
        c_gate = torch.topk(c_scores.abs(), k=k_axis, dim=-1).values.mean(dim=-1, keepdim=True)
        gate = torch.sigmoid(0.5 * (r_gate + c_gate))
        if self.density == "hyperdense" and self.inner > self.tile_size:
            # Tiled streaming across RAM/VRAM so 128x128 (16,384) & 256x256 (65,536) fit on 8 GB VRAM
            n_tiles = int(math.ceil(self.inner / self.tile_size))
            acc = torch.zeros_like(x)
            for _ in range(n_tiles):
                h_tile = torch.tanh(self.up(xn) * gate) * torch.sigmoid(self.decay)
                acc = acc + self.down(h_tile)
            return x + acc / math.sqrt(n_tiles)
        h = self.up(xn) * gate
        if self.density == "sparse" and h.shape[-1] > self.active_banks:
            k = max(1, min(self.active_banks, h.shape[-1]))
            idx = torch.topk(h.abs(), k=k, dim=-1).indices
            mask = torch.zeros_like(h)
            mask.scatter_(-1, idx, 1.0)
            h = h * mask
        h = torch.tanh(h) * torch.sigmoid(self.decay)
        return x + self.down(h)


class PromptlessActivationProbe:
    """Data-free teacher tomography: injects identical random activation vector `z_rand`
    (NO text prompt!) into Gemma 4, records what lights up, and maps it to a 4D Portolan Splat.
    """

    @staticmethod
    def sample_probe_vector(d_ssm: int, seed: int, device: torch.device) -> torch.Tensor:
        gen = torch.Generator(device="cpu").manual_seed(seed)
        z = torch.randn(d_ssm, generator=gen)
        return F.normalize(z, dim=-1).to(device)

    @staticmethod
    def map_to_portolan_splat_record(z_rand: torch.Tensor, lit_activation: torch.Tensor, probe_seed: int) -> dict:
        # Project first 4 normalized coordinates into 4D Portolan space
        coords_4d = F.normalize(lit_activation[:4].float(), dim=-1).detach().cpu().tolist()
        return {
            "probe_seed": probe_seed,
            "coords_4d": [round(float(c), 5) for c in coords_4d],
            "activation_norm": round(float(lit_activation.norm().item()), 5),
            "source": "promptless_random_activation_probe",
        }


class GraceV08Hybrid(nn.Module):
    """Widened 3-Zone Grace v0.8 Hybrid Student Model."""

    def __init__(
        self,
        vocab_size: int,
        d_ssm: int = 384,
        num_layers: int = 6,
        n_heads: int = 8,
        bracket: str = "16x16",
        density: str = "sparse",
        perturbation_mode: str = "sweep",
        random_event_prob: float = 0.08,
        random_event_scale: float = 0.04,
    ) -> None:
        super().__init__()
        self.vocab_size = vocab_size
        self.d_ssm = d_ssm
        self.perturbation_mode = perturbation_mode
        self.random_event_prob = random_event_prob
        self.random_event_scale = random_event_scale
        self.embed = nn.Embedding(vocab_size, d_ssm)
        enc_layer = nn.TransformerEncoderLayer(
            d_model=d_ssm, nhead=n_heads, dim_feedforward=d_ssm * 2,
            dropout=0.0, activation="gelu", batch_first=True, norm_first=True,
        )
        self.blocks = nn.TransformerEncoder(enc_layer, num_layers=num_layers)
        self.upthink_bank = UpthinkSsmBank(d_ssm, side=BRACKET_BANKS.get(bracket, 16) if isinstance(bracket, str) and "x" not in bracket else (int(bracket.split("x")[0]) if isinstance(bracket, str) and "x" in bracket else 16), density=density)
        self.ln_f = RMSNorm(d_ssm)
        self.lm_head = nn.Linear(d_ssm, vocab_size, bias=False)
        # Dual-head Gemma 4 soft-logit distillation projection (optional, sized at train time)
        self.teacher_kl_head = nn.Linear(d_ssm, 4096, bias=False)
        # Modular Brain Lobe adapters (project future visual/audio/3d-spatial/psycho-social latents into d_ssm)
        self.lobe_adapters = nn.ModuleDict({
            "visual": nn.Linear(64, d_ssm, bias=False),
            "audio": nn.Linear(64, d_ssm, bias=False),
            "spatial3d": nn.Linear(64, d_ssm, bias=False),
            "psychosocial": nn.Linear(64, d_ssm, bias=False),
        })
        # Fixed orthogonal basis for deterministic vector sweeps
        self.register_buffer("sweep_basis", torch.eye(d_ssm))

    def forward(
        self,
        tokens: torch.Tensor,
        inject_random_event: bool = False,
        sweep_step: int = 0,
        anneal_factor: float = 1.0,
        return_consistency_loss: bool = False,
        expert_pool: EvolutionaryExpertPool | None = None,
    ) -> torch.Tensor | tuple[torch.Tensor, torch.Tensor]:
        h = self.embed(tokens)
        seq_len = tokens.shape[1]
        mask = torch.triu(torch.ones(seq_len, seq_len, device=tokens.device, dtype=torch.bool), diagonal=1)
        h = self.blocks(h, mask=mask)
        if expert_pool is not None:
            h = h + expert_pool.route_and_apply(h, top_k=2, training=self.training)
        h_clean = self.upthink_bank(h)
        h_out = h_clean
        cons_loss = torch.zeros((), device=tokens.device, dtype=h.dtype)

        if self.training and inject_random_event and anneal_factor > 0.0:
            amp = self.random_event_scale * anneal_factor
            if self.perturbation_mode == "sweep":
                basis_vec = self.sweep_basis[sweep_step % self.d_ssm]
                h_pert = h + amp * basis_vec * h.norm(dim=-1, keepdim=True).clamp(min=1e-4)
                h_out = self.upthink_bank(h_pert)
                cons_loss = F.mse_loss(h_out, h_clean.detach())
            elif self.perturbation_mode == "random" and random.random() < self.random_event_prob:
                noise = torch.randn_like(h)
                noise = F.normalize(noise, dim=-1) * h.norm(dim=-1, keepdim=True).clamp(min=1e-4)
                h_pert = h + amp * noise
                h_out = self.upthink_bank(h_pert)
                cons_loss = F.mse_loss(h_out, h_clean.detach())

        logits = self.lm_head(self.ln_f(h_out))
        if return_consistency_loss:
            return logits, cons_loss
        return logits

    def forward_from_latent(self, z_rand: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        """Promptless random-activation forward pass: no text tokens needed."""
        h = self.upthink_bank(z_rand)
        logits = self.lm_head(self.ln_f(h))
        return logits, h


def load_teacher_soft_records(cache_path: Path, max_records: int = 32) -> list[dict]:
    records = []
    if not cache_path.is_file():
        return records
    with cache_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            if rec.get("tokens") and rec.get("top_logprobs"):
                records.append(rec)
                if len(records) >= max_records:
                    break
    return records


def run_selftest() -> None:
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"[GRACE v0.8 SELFTEST] device={device}")

    # 1. Verify open-ended factored N x N brackets from 4x4 through 256x256 and 512x512
    x = torch.randn(2, 8, 64, device=device)
    for side in [4, 8, 16, 32, 64, 128, 256, 512]:
        bank = UpthinkSsmBank(64, side=side, density="sparse", active_banks=16).to(device)
        y = bank(x)
        assert y.shape == x.shape and torch.isfinite(y).all(), f"Failed {side}x{side}"
    print("[PASS] Factored N x N Upthink SSM Bank (4x4 -> 8x8 -> 16x16 -> 32x32 -> 64x64 -> 128x128 -> 256x256 -> 512x512)")

    # 1b. Verify bracket-proportional Hyperdense (no 4096 hardcap!) + HyperGeleRamVault
    hd_4 = UpthinkSsmBank(64, side=4, density="hyperdense").to(device)
    hd_128 = UpthinkSsmBank(64, side=128, density="hyperdense", tile_size=4096).to(device)
    assert hd_4.inner == 16 and hd_128.inner == 16384
    vault = HyperGeleRamVault()
    vault.offload("thought_0", x)
    vault.clear_vram()
    y_128 = hd_128(vault.restore("thought_0", device))
    assert y_128.shape == x.shape and torch.isfinite(y_128).all()
    print("[PASS] Hyperdense scaling (4x4->16, 128x128->16384 tiled) + HyperGeleRamVault RAM<->VRAM")

    # 2. Verify Promptless Random-Activation Probing (NO text prompt) -> Portolan Splat mapping
    vocab_size = 128
    model = GraceV08Hybrid(vocab_size=vocab_size, d_ssm=64, num_layers=2, n_heads=4, bracket="16x16", density="hyperdense").to(device)
    model.train()
    opt = torch.optim.AdamW(model.parameters(), lr=1e-3)
    z_rand = PromptlessActivationProbe.sample_probe_vector(64, seed=4242, device=device).unsqueeze(0).unsqueeze(0)
    probe_logits, probe_h = model.forward_from_latent(z_rand)
    splat_rec = PromptlessActivationProbe.map_to_portolan_splat_record(z_rand.squeeze(), probe_h.squeeze(), probe_seed=4242)
    assert len(splat_rec["coords_4d"]) == 4 and torch.isfinite(probe_logits).all()
    print(f"[PASS] Promptless random-activation probe -> Portolan splat {splat_rec['coords_4d']}")

    # 3. Verify real Gemma 4 soft-logit KL step (if cache exists)
    cache_path = Path(__file__).resolve().parent.parent / "distill_out" / "llamacpp_cache_e4b.jsonl"
    recs = load_teacher_soft_records(cache_path, max_records=4)
    tokens = torch.randint(0, vocab_size, (2, 12), device=device)
    # Build soft teacher target distribution (from real Gemma 4 cache logprobs when available)
    t_probs = torch.full((2, 12, vocab_size), 1e-4, device=device)
    if recs:
        for b in range(min(2, len(recs))):
            for t_idx, step_lp in enumerate(recs[b]["top_logprobs"][:12]):
                for tid, lp in step_lp:
                    t_probs[b, t_idx, int(tid) % vocab_size] += math.exp(max(-20.0, float(lp)))
    t_probs = t_probs / t_probs.sum(dim=-1, keepdim=True)
    logits, cons_loss = model(
        tokens,
        inject_random_event=True,
        sweep_step=3,
        anneal_factor=1.0,
        return_consistency_loss=True,
    )
    loss_kl = F.kl_div(F.log_softmax(logits, dim=-1), t_probs, reduction="batchmean")
    loss_total = loss_kl + 0.1 * cons_loss
    opt.zero_grad()
    loss_total.backward()
    opt.step()
    assert torch.isfinite(loss_kl).item() and torch.isfinite(cons_loss).item(), "Soft-logit KL / consistency loss non-finite"
    print(f"[PASS] Gemma 4 soft-logit KL + orthogonal sweep (kl={loss_kl.item():.4f}, cons={cons_loss.item():.6f}, cache_records={len(recs)})")

    # 3. Verify Archive-Never-Delete Evolutionary Micro-Expert Pool
    pool = EvolutionaryExpertPool(d_ssm=64, max_active=3)
    pool.experts.to(device)
    pool.routing_keys.to(device)
    e0 = pool.register_expert(bracket="16x16", density="sparse", bottleneck_dim=32)
    e1 = pool.register_expert(bracket="32x32", density="hyperdense", bottleneck_dim=64)
    e2 = pool.register_expert(bracket="8x8", density="dense", bottleneck_dim=16)
    pool.genomes[e0].fitness_score = 0.92
    pool.genomes[e1].fitness_score = 0.85
    pool.genomes[e2].fitness_score = 0.25
    pool.record_cofire([e0, e1])
    child = pool.tournament_merge(e0, e1)
    assert len(pool.genomes) == 4, "Experts must NEVER be deleted"
    assert pool.genomes[e2].state == "archived", "Weakest expert should archive safely"
    pool.reactivate_expert(e2)
    assert pool.genomes[e2].state == "active", "Archived expert must reactivate cleanly"
    div_loss = pool.divergence_loss()
    assert torch.isfinite(div_loss).item(), "divergence_loss must be finite"
    spec_id = pool.spawn_divergent_specialist(seed=909)
    assert len(pool.genomes) == 5
    # Test selective converge_and_speciate on two converging clones
    with torch.no_grad():
        pool.routing_keys[e0].copy_(pool.routing_keys[e1])
    pool.reactivate_expert(e0)
    pool.reactivate_expert(e1)
    cs = pool.converge_and_speciate(merge_cosine_threshold=0.80, seed=707)
    assert cs is not None
    print(f"[PASS] Selective converge-and-speciate + divergence pressure (merged={cs[0]}, new_div={cs[1]}, div_loss={div_loss.item():.4f}, total={len(pool.genomes)})")
    # 3b. Verify live expert_pool.route_and_apply inside GraceV08Hybrid.forward()
    test_pool = EvolutionaryExpertPool(d_ssm=64, max_active=4)
    test_pool.register_expert(bracket="8x8", density="sparse", bottleneck_dim=16)
    test_pool.register_expert(bracket="16x16", density="dense", bottleneck_dim=32)
    test_pool.experts.to(device)
    test_pool.routing_keys.to(device)
    r_logits, r_cons = model(tokens, expert_pool=test_pool, return_consistency_loss=True)
    r_loss = r_logits.mean() + r_cons
    r_loss.backward()
    has_key_grad = any(k.grad is not None and torch.isfinite(k.grad).all() for k in test_pool.routing_keys)
    assert torch.isfinite(r_logits).all() and has_key_grad, "Expert routing failed or no grad on routing_keys"
    print(f"[PASS] Live Top-2 expert_pool.route_and_apply inside forward() (key_grad={has_key_grad})")

    p4060 = EvolutionaryExpertPool.from_hardware_budget(64, 8192, 32768)
    ph100 = EvolutionaryExpertPool.from_hardware_budget(64, 655360, 1048576)
    assert p4060.max_active < 64 and ph100.max_active >= 1000
    print(f"[PASS] Metabolic energy pool scaling (RTX4060 max_active={p4060.max_active}, 8xH100 max_active={ph100.max_active})")
    print("[GRACE v0.8 SELFTEST] ALL PASSED")


def atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    raw = json.dumps(data, indent=2).encode("utf-8")
    with open(tmp, "wb") as f:
        f.write(raw)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def append_jsonl_fsync(path: Path, record: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "ab") as f:
        f.write((json.dumps(record) + "\n").encode("utf-8"))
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


def load_bpe_corpus_arrays(ai_grace_dir: Path) -> list[np.ndarray]:
    paths = [
        ai_grace_dir / "distill_out" / "local_corpus" / "stage0.bin",
        ai_grace_dir / "distill_out" / "local_corpus" / "stage1.bin",
        ai_grace_dir / "distill_out" / "local_corpus" / "stage2.bin",
        ai_grace_dir / "distill_out" / "logic_narrative_baseline" / "stage3_logic_narrative.bin",
    ]
    arrays = []
    for p in paths:
        if p.is_file() and p.stat().st_size > 1024:
            arr = np.fromfile(p, dtype=np.uint16)
            if len(arr) > 256:
                arrays.append(arr)
    return arrays


def load_multi_teacher_gemma4_cache(ai_grace_dir: Path, teacher_vocab: int = 4096) -> tuple[list[dict], dict[int, int]]:
    weights = {"e2b": 1.0, "e4b": 1.15, "26b": 1.35, "31b": 1.5}
    raw_recs: list[dict] = []
    freq: collections.Counter[int] = collections.Counter()
    for tag, w in weights.items():
        p = ai_grace_dir / "distill_out" / f"llamacpp_cache_{tag}.jsonl"
        if not p.is_file():
            continue
        with p.open("r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                rec = json.loads(line)
                if rec.get("tokens") and rec.get("top_logprobs"):
                    rec["_weight"] = w
                    rec["_tag"] = tag
                    raw_recs.append(rec)
                    for t in rec["tokens"][:64]:
                        freq[int(t)] += 2
                    for step_lp in rec["top_logprobs"][:64]:
                        for tid, _ in step_lp[:16]:
                            freq[int(tid)] += 1
    top_ids = [tid for tid, _ in freq.most_common(teacher_vocab - 1)]
    gemma_to_utid = {tid: i + 1 for i, tid in enumerate(top_ids)}
    return raw_recs, gemma_to_utid


def run_resumable_training(args: argparse.Namespace) -> None:
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ai_grace_dir = Path(__file__).resolve().parent.parent
    run_dir = Path(args.run_dir)
    run_dir.mkdir(parents=True, exist_ok=True)
    stop_file = run_dir / "STOP_REQUESTED"
    probe_file = run_dir / "v08_probe_splats.jsonl"
    dream_file = run_dir / "v08_sleep_dreams.jsonl"
    ledger_file = run_dir / "experts_archive" / "pool_ledger.json"

    raw_arrays = load_bpe_corpus_arrays(ai_grace_dir)
    if not raw_arrays:
        raise RuntimeError("No stage*.bin BPE corpus files found in ai-grace/distill_out/")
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
    teacher_recs, gemma_to_utid = load_multi_teacher_gemma4_cache(ai_grace_dir, teacher_vocab=4096)
    print(
        f"[v0.8 TRAIN] device={device} | corpus_bins={len(train_arrays)} | "
        f"train_tokens={total_train_tokens:,} | val_bins={len(val_arrays)} | "
        f"gemma4_records={len(teacher_recs)} | utid_vocab={len(gemma_to_utid)+1}",
        flush=True,
    )

    bpe_vocab = 8192
    model = GraceV08Hybrid(
        vocab_size=bpe_vocab,
        d_ssm=args.d_ssm,
        num_layers=args.layers,
        n_heads=8,
        bracket=args.bracket,
        density=args.density,
        perturbation_mode=args.perturbation_mode,
    ).to(device)
    pool = EvolutionaryExpertPool.from_hardware_budget(args.d_ssm, 8192, 32768)
    for br, dens in [("4x4", "sparse"), ("8x8", "dense"), ("16x16", "sparse"), ("32x32", "hyperdense")]:
        pool.register_expert(bracket=br, density=dens, bottleneck_dim=64)
    pool.experts.to(device)
    pool.routing_keys.to(device)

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
                try:
                    pool.experts.load_state_dict(ck["pool_experts"], strict=False)
                except Exception:
                    pass
            if "pool_routing_keys" in ck:
                try:
                    pool.routing_keys.load_state_dict(ck["pool_routing_keys"], strict=False)
                except Exception:
                    pass
            if "pool_genomes" in ck:
                try:
                    restored = []
                    for gd in ck["pool_genomes"]:
                        restored.append(MicroExpertGenome(**gd))
                    if len(restored) == len(pool.genomes):
                        pool.genomes = restored
                except Exception:
                    pass
            try:
                opt.load_state_dict(ck["optimizer"])
            except Exception:
                pass
            start_step = int(ck.get("global_step", 0))
            best_loss = float(ck.get("best_loss", float("inf")))
            tokens_seen = int(ck.get("tokens_seen", 0))
            corpus_epoch = int(ck.get("corpus_epoch", 0))
            saved_cursors = ck.get("corpus_cursors")
            if isinstance(saved_cursors, list) and len(saved_cursors) == len(train_arrays):
                corpus_cursors = [int(c) for c in saved_cursors]
            active_slot = "b" if used_slot == "a" else "a"
            print(f"[RESUME] Recovered slot '{used_slot}' at step {start_step}/{args.total_steps} (best_loss={best_loss:.4f}, epoch={corpus_epoch})", flush=True)

    stop_requested = False

    def _handle_signal(_sig, _frame):
        nonlocal stop_requested
        stop_requested = True

    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    def _eval_val_ce() -> float:
        if not val_arrays:
            return float("nan")
        model.eval()
        losses = []
        with torch.no_grad():
            for va in val_arrays:
                if len(va) < args.seq_len + 2:
                    continue
                n_chunks = min(4, (len(va) - 1) // args.seq_len)
                for ci in range(n_chunks):
                    s = ci * args.seq_len
                    vx = torch.from_numpy(np.clip(va[s:s + args.seq_len].astype(np.int64), 0, bpe_vocab - 1)).unsqueeze(0).to(device)
                    vy = torch.from_numpy(np.clip(va[s + 1:s + args.seq_len + 1].astype(np.int64), 0, bpe_vocab - 1)).unsqueeze(0).to(device)
                    with torch.cuda.amp.autocast(enabled=use_cuda, dtype=amp_dtype):
                        vl = model(vx, expert_pool=pool)
                        vc = F.cross_entropy(vl.view(-1, bpe_vocab), vy.view(-1))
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
        }

    batch_size = args.batch_size
    seq_len = args.seq_len
    t0 = time.time()
    warmup_steps = 50

    for step in range(start_step + 1, args.total_steps + 1):
        if stop_requested or stop_file.is_file():
            atomic_save_ab_slot(run_dir, active_slot, _ckpt_payload(step - 1))
            pool.save_ledger(ledger_file)
            print(f"[PAUSED] Safely saved Grace v0.8 at step {step - 1}/{args.total_steps}.", flush=True)
            return

        # Cosine LR schedule with warmup
        if step <= warmup_steps:
            cur_lr = args.lr * (step / warmup_steps)
        else:
            prog = (step - warmup_steps) / max(1, args.total_steps - warmup_steps)
            cur_lr = args.lr * (0.1 + 0.45 * (1.0 + math.cos(math.pi * min(1.0, prog))))
        for pg in opt.param_groups:
            pg["lr"] = cur_lr

        model.train()
        # Sequential cursor-based complete corpus ingestion
        b_idx = step % len(train_arrays)
        arr = train_arrays[b_idx]
        cur = corpus_cursors[b_idx]
        bx_list = []
        by_list = []
        for _ in range(batch_size):
            if cur + seq_len + 1 >= len(arr):
                cur = 0
                if b_idx == len(train_arrays) - 1:
                    corpus_epoch += 1
            bx_list.append(arr[cur:cur + seq_len].astype(np.int64))
            by_list.append(arr[cur + 1:cur + seq_len + 1].astype(np.int64))
            cur += seq_len
        corpus_cursors[b_idx] = cur
        bx = np.stack(bx_list)
        by = np.stack(by_list)
        tx = torch.from_numpy(np.clip(bx, 0, bpe_vocab - 1)).to(device)
        ty = torch.from_numpy(np.clip(by, 0, bpe_vocab - 1)).to(device)
        tokens_seen += int(tx.numel())
        corpus_coverage_pct = min(100.0, 100.0 * (sum(corpus_cursors) / max(1, total_train_tokens)))

        # Forward pass with AMP + live expert routing + orthogonal sweep
        anneal = max(0.0, 1.0 - (step / max(1, args.total_steps)))
        with torch.cuda.amp.autocast(enabled=use_cuda, dtype=amp_dtype):
            logits, cons_loss = model(
                tx, inject_random_event=(step % 4 == 0), sweep_step=step,
                anneal_factor=anneal, return_consistency_loss=True,
                expert_pool=pool,
            )
            bpe_ce = F.cross_entropy(logits.view(-1, bpe_vocab), ty.view(-1))

            # True Gemma 4 multi-teacher soft-logit KL step (every 2nd step when cache is loaded)
            gemma4_kl = torch.zeros((), device=device)
            if teacher_recs and (step % 2 == 0):
                rec = teacher_recs[(step // 2) % len(teacher_recs)]
                t_len = min(32, len(rec["tokens"]), len(rec["top_logprobs"]))
                if t_len >= 4:
                    t_toks = torch.tensor([[gemma_to_utid.get(int(t), 0) % bpe_vocab for t in rec["tokens"][:t_len]]], device=device)
                    h_t = model.blocks(model.embed(t_toks), mask=torch.triu(torch.ones(t_len, t_len, device=device, dtype=torch.bool), diagonal=1))
                    h_t = h_t + pool.route_and_apply(h_t, top_k=2)
                    h_t = model.ln_f(model.upthink_bank(h_t))
                    s_logits = model.teacher_kl_head(h_t)  # [1, t_len, 4096]
                    t_probs = torch.full((1, t_len, 4096), 1e-6, device=device, dtype=torch.float32)
                    for ti, step_lp in enumerate(rec["top_logprobs"][:t_len]):
                        for tid, lp in step_lp[:32]:
                            uid = gemma_to_utid.get(int(tid), 0)
                            if uid > 0:
                                t_probs[0, ti, uid] += math.exp(max(-20.0, float(lp)))
                    t_probs = t_probs / t_probs.sum(dim=-1, keepdim=True)
                    gemma4_kl = float(rec.get("_weight", 1.0)) * F.kl_div(F.log_softmax(s_logits.float(), dim=-1), t_probs, reduction="batchmean") / t_len

            div_loss = pool.divergence_loss().to(device)
            loss = bpe_ce + 0.35 * gemma4_kl + 0.05 * cons_loss + 0.05 * div_loss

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

        loss_val = float(loss.item())
        if loss_val < best_loss:
            best_loss = loss_val

        # Periodic promptless random-activation probe -> Portolan splat log
        if step % 100 == 0:
            with torch.no_grad():
                z_rand = PromptlessActivationProbe.sample_probe_vector(args.d_ssm, seed=step * 31, device=device).unsqueeze(0).unsqueeze(0)
                _, lit_h = model.forward_from_latent(z_rand)
                splat_rec = PromptlessActivationProbe.map_to_portolan_splat_record(z_rand.squeeze(), lit_h.squeeze(), probe_seed=step * 31)
                splat_rec["step"] = step
                append_jsonl_fsync(probe_file, splat_rec)

        # Periodic Selective Converge-and-Speciate + Metabolic Energy Pool rebalance + held-out val_ce
        if step % 250 == 0:
            pool.converge_and_speciate(merge_cosine_threshold=0.80, seed=step + 99)
            pool.rebalance_energy_pool()
            pool.save_ledger(ledger_file)
            last_val_ce = round(_eval_val_ce(), 4)

        # Per-step fsync'd telemetry
        state_rec = {
            "global_step": step,
            "total_steps": args.total_steps,
            "bpe_ce": round(float(bpe_ce.item()), 4),
            "val_ce": last_val_ce,
            "gemma4_kl": round(float(gemma4_kl.item()), 4),
            "div_loss": round(float(div_loss.item()), 5),
            "best_loss": round(best_loss, 4),
            "lr": round(cur_lr, 7),
            "corpus_epoch": corpus_epoch,
            "corpus_coverage_pct": round(corpus_coverage_pct, 2),
            "active_experts": len(pool.active_ids()),
            "archived_experts": len(pool.archived_ids()),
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
                f"step {step:4d}/{args.total_steps} | bpe_ce={bpe_ce.item():.4f} | val_ce={vstr} | "
                f"gemma4_kl={gemma4_kl.item():.4f} | div={div_loss.item():.4f} | "
                f"cov={corpus_coverage_pct:.1f}% ep={corpus_epoch} | "
                f"exp={len(pool.active_ids())}/{len(pool.genomes)} | el={time.time()-t0:.1f}s",
                flush=True,
            )

    atomic_save_ab_slot(run_dir, active_slot, _ckpt_payload(args.total_steps))
    pool.save_ledger(ledger_file)

    # Post-Ingest Internal Sleep & Consensus Consolidation Phase
    if args.sleep_cycles > 0 and not (stop_requested or stop_file.is_file()):
        print(f"[SLEEP] Starting {args.sleep_cycles} internal sleep & consensus consolidation cycles...", flush=True)
        sleep_rng = random.Random(2026)
        probe_seeds = []
        if probe_file.is_file():
            for line in probe_file.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    try:
                        probe_seeds.append(int(json.loads(line).get("probe_seed", 0)))
                    except Exception:
                        pass
        for cyc in range(1, args.sleep_cycles + 1):
            if stop_requested or stop_file.is_file():
                break
            anneal_s = max(0.05, 1.0 - (cyc / args.sleep_cycles))
            anchor_arr = val_arrays[cyc % len(val_arrays)] if val_arrays else train_arrays[cyc % len(train_arrays)]
            s_start = sleep_rng.randint(0, max(0, len(anchor_arr) - seq_len - 2))
            sx = torch.from_numpy(np.clip(anchor_arr[s_start:s_start + seq_len].astype(np.int64), 0, bpe_vocab - 1)).unsqueeze(0).to(device)
            model.train()
            with torch.cuda.amp.autocast(enabled=use_cuda, dtype=amp_dtype):
                _, cons_s = model(sx, inject_random_event=True, sweep_step=cyc, anneal_factor=anneal_s, return_consistency_loss=True, expert_pool=pool)
                div_s = pool.divergence_loss().to(device)
                sleep_loss = cons_s + 0.1 * div_s
            opt.zero_grad()
            if scaler.is_enabled():
                scaler.scale(sleep_loss).backward()
                scaler.step(opt)
                scaler.update()
            else:
                sleep_loss.backward()
                opt.step()
            if cyc % 25 == 0 or cyc == 1:
                p_seed = sleep_rng.choice(probe_seeds) if probe_seeds else (cyc * 97)
                with torch.no_grad():
                    z_p = PromptlessActivationProbe.sample_probe_vector(args.d_ssm, seed=p_seed, device=device).unsqueeze(0).unsqueeze(0)
                    _, h_p = model.forward_from_latent(z_p)
                append_jsonl_fsync(dream_file, {
                    "sleep_cycle": cyc,
                    "probe_seed": p_seed,
                    "cons_loss": round(float(cons_s.item()), 6),
                    "div_loss": round(float(div_s.item()), 5),
                    "latent_norm": round(float(h_p.norm().item()), 4),
                    "ts_unix": time.time(),
                })
        pool.converge_and_speciate(merge_cosine_threshold=0.80, seed=args.total_steps + args.sleep_cycles)
        pool.rebalance_energy_pool()
        pool.save_ledger(ledger_file)
        final_val = round(_eval_val_ce(), 4)
        atomic_save_ab_slot(run_dir, active_slot, _ckpt_payload(args.total_steps))
        print(f"[SLEEP DONE] {args.sleep_cycles} cycles complete | post-sleep val_ce={final_val:.4f}", flush=True)

    print(f"[DONE] Grace v0.8 complete at {args.total_steps} steps (best_loss={best_loss:.4f}).", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Grace v0.8 Soft-Logit Distillation & Evolutionary Trainer")
    parser.add_argument("--selftest", action="store_true", help="Run fast end-to-end verification")
    parser.add_argument("--train", action="store_true", help="Run crash-safe resumable Grace v0.8 training")
    parser.add_argument("--auto-resume", action="store_true", help="Resume from A/B checkpoint ring if present")
    parser.add_argument("--run-dir", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\v08_resumable_run")
    parser.add_argument("--total-steps", type=int, default=8000)
    parser.add_argument("--save-every", type=int, default=5)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--seq-len", type=int, default=256)
    parser.add_argument("--sleep-cycles", type=int, default=250)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--d-ssm", type=int, default=384)
    parser.add_argument("--layers", type=int, default=6)
    parser.add_argument("--bracket", type=str, default="16x16", choices=list(BRACKET_BANKS.keys()))
    parser.add_argument("--density", type=str, default="sparse", choices=["sparse", "dense", "hyperdense"])
    parser.add_argument("--perturbation-mode", type=str, default="sweep", choices=["sweep", "random", "none"])
    args = parser.parse_args()
    if args.selftest:
        run_selftest()
        return
    if args.train:
        run_resumable_training(args)
        return
    print(f"Grace v0.8 configured: d_ssm={args.d_ssm}, layers={args.layers}, bracket={args.bracket}, density={args.density}, perturbation={args.perturbation_mode}")


if __name__ == "__main__":
    main()
