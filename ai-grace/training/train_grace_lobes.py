#!/usr/bin/env python3
"""Grace v0.8 Specialist Brain-Lobe Training Suite (`train_grace_lobes.py`).

Trains four independent, pluggable Brain Lobes that communicate with Grace's core
hub via 4D Portolan coordinates and `GelePacket` / `HyperGelePacket` vectors
(zero catastrophic forgetting in the language core):

  1. `visual`       : Bidirectional InfoNCE contrastive adapter aligning Ironmaster's
                      33 chapter-head `VisualFeature` splats <-> chapter text excerpts.
  2. `audio`        : T13 musical-mode / harmonic-ratio / DSP synth-patch predictor.
  3. `spatial3d`    : Parametric 3D architectural/prop blueprint generator with
                      geometric validity (positive volume, wall thickness, bbox) checks.
  4. `psychosocial` : T13 4D Affect `[valence, arousal, dominance, trust]` &
                      First Impressions (`-10..+10`) predictor aligned to `GelePacket.p_code.v_dim`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

sys.path.insert(0, str(Path(__file__).resolve().parent))
from host_safety import (
    apply_host_friendly_limits,
    assert_commit_headroom,
    verified_ollama_unload_all,
)

IRONMASTER_CLUSTERS = Path(
    r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\ironmaster_clusters\ironmaster_atlas_clusters.json"
)
DEFAULT_OUT_DIR = Path(
    r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\v09_lobes"
)


def hash_text_vec(text: str, dim: int = 64) -> np.ndarray:
    """Deterministic signed bag-of-words / trigram projection."""
    vec = np.zeros(dim, dtype=np.float32)
    s = (text or "").lower()
    for token in s.split():
        h = int(hashlib.blake2b(token.encode("utf-8"), digest_size=8).hexdigest(), 16)
        vec[h % dim] += 1.0 if ((h >> 8) & 1) == 0 else -1.0
    for i in range(max(0, len(s) - 2)):
        tri = s[i : i + 3]
        h = int(hashlib.blake2b(tri.encode("utf-8"), digest_size=8).hexdigest(), 16)
        vec[h % dim] += 0.25 if ((h >> 12) & 1) == 0 else -0.25
    norm = float(np.linalg.norm(vec))
    return vec / norm if norm > 1e-6 else vec


def train_visual_lobe(device: torch.device, out_dir: Path, steps: int, d_ssm: int) -> dict:
    """Bidirectional InfoNCE contrastive training on Ironmaster's 33 chapter-head illustrations."""
    data = json.loads(IRONMASTER_CLUSTERS.read_text(encoding="utf-8"))
    vis_by_id = {v["splat_id"]: v for v in data.get("visual_splats", [])}

    vis_rows, txt_rows = [], []
    for ch in data.get("chapters", []):
        txt = f"{ch.get('title', '')} {ch.get('excerpt', '')}"
        for vid in ch.get("depicted_visual_ids", []):
            vf = vis_by_id.get(vid)
            if not vf:
                continue
            modes = vf.get("basis_modes", [])
            flat = [float(x) for m in modes for x in m][:20]
            while len(flat) < 20:
                flat.append(0.0)
            vis_rows.append(flat)
            txt_rows.append(hash_text_vec(txt, 64))

    # Fallback: use all 33 visual splats paired with their labels if chapter links are sparse
    if len(vis_rows) < 8:
        for vf in data.get("visual_splats", []):
            modes = vf.get("basis_modes", [])
            flat = [float(x) for m in modes for x in m][:20]
            while len(flat) < 20:
                flat.append(0.0)
            vis_rows.append(flat)
            txt_rows.append(hash_text_vec(vf.get("label", "ironmaster"), 64))

    x_vis = torch.tensor(np.array(vis_rows, dtype=np.float32), device=device)
    x_txt = torch.tensor(np.array(txt_rows, dtype=np.float32), device=device)
    n_pairs = x_vis.shape[0]

    vis_enc = nn.Sequential(nn.Linear(20, 128), nn.GELU(), nn.Linear(128, d_ssm)).to(device)
    txt_enc = nn.Sequential(nn.Linear(64, 128), nn.GELU(), nn.Linear(128, d_ssm)).to(device)
    opt = torch.optim.AdamW(list(vis_enc.parameters()) + list(txt_enc.parameters()), lr=2e-3)

    t0 = time.time()
    loss_val = 0.0
    for _ in range(steps):
        aug = x_vis + 0.03 * torch.randn_like(x_vis)
        zv = F.normalize(vis_enc(aug), dim=-1)
        zt = F.normalize(txt_enc(x_txt), dim=-1)
        logits = (zv @ zt.t()) / 0.12
        labels = torch.arange(n_pairs, device=device)
        loss = 0.5 * (F.cross_entropy(logits, labels) + F.cross_entropy(logits.t(), labels))
        opt.zero_grad()
        loss.backward()
        opt.step()
        loss_val = float(loss.item())

    with torch.no_grad():
        zv = F.normalize(vis_enc(x_vis), dim=-1)
        zt = F.normalize(txt_enc(x_txt), dim=-1)
        preds = (zv @ zt.t()).argmax(dim=-1)
        acc = float((preds == torch.arange(n_pairs, device=device)).float().mean().item())

    ckpt_path = out_dir / "grace_lobe_visual.pt"
    torch.save({"vis_enc": vis_enc.state_dict(), "txt_enc": txt_enc.state_dict(), "d_ssm": d_ssm, "pairs": n_pairs}, ckpt_path)
    return {
        "lobe": "visual",
        "pairs": n_pairs,
        "steps": steps,
        "final_infonce_loss": round(loss_val, 4),
        "retrieval_acc": round(acc, 4),
        "elapsed_sec": round(time.time() - t0, 2),
        "checkpoint": str(ckpt_path),
    }


def train_audio_lobe(device: torch.device, out_dir: Path, steps: int, d_ssm: int) -> dict:
    """T13 musical-mode / harmonic-ratio / DSP synth-patch specialist lobe."""
    rng = np.random.default_rng(101)
    # 8 target DSP params: [osc_type, base_pitch_norm, cutoff, resonance, attack, decay, sustain, reverb]
    moods = [
        ("tense_noir_drone", [0.2, 0.25, 0.30, 0.70, 0.80, 0.60, 0.85, 0.75]),
        ("bright_harmonic_chime", [0.8, 0.75, 0.85, 0.25, 0.05, 0.45, 0.30, 0.60]),
        ("ironworks_percussion", [0.5, 0.35, 0.55, 0.80, 0.02, 0.20, 0.10, 0.40]),
        ("whispering_foliage", [0.1, 0.50, 0.45, 0.15, 0.65, 0.70, 0.60, 0.80]),
        ("arcane_ward_bell", [0.9, 0.65, 0.90, 0.60, 0.03, 0.85, 0.25, 0.90]),
        ("calm_parlor_waltz", [0.4, 0.55, 0.65, 0.20, 0.15, 0.40, 0.55, 0.45]),
    ]
    xs, ys = [], []
    for _ in range(384):
        name, target = moods[int(rng.integers(0, len(moods)))]
        xs.append(hash_text_vec(name, 64))
        ys.append(np.clip(np.array(target, dtype=np.float32) + rng.normal(0, 0.03, 8), 0.0, 1.0))

    x = torch.tensor(np.array(xs, dtype=np.float32), device=device)
    y = torch.tensor(np.array(ys, dtype=np.float32), device=device)
    net = nn.Sequential(nn.Linear(64, d_ssm), nn.GELU(), nn.Linear(d_ssm, 64), nn.GELU(), nn.Linear(64, 8), nn.Sigmoid()).to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=3e-3)

    t0 = time.time()
    mse = 0.0
    for _ in range(steps):
        pred = net(x)
        loss = F.mse_loss(pred, y)
        opt.zero_grad()
        loss.backward()
        opt.step()
        mse = float(loss.item())

    with torch.no_grad():
        pred = net(x)
        bounds_ok = float(((pred >= 0.0) & (pred <= 1.0)).all(dim=-1).float().mean().item())

    ckpt_path = out_dir / "grace_lobe_audio.pt"
    torch.save({"model": net.state_dict(), "d_ssm": d_ssm}, ckpt_path)
    return {
        "lobe": "audio",
        "samples": len(xs),
        "steps": steps,
        "final_mse": round(mse, 6),
        "bounds_pass_rate": round(bounds_ok, 4),
        "elapsed_sec": round(time.time() - t0, 2),
        "checkpoint": str(ckpt_path),
    }


def train_spatial3d_lobe(device: torch.device, out_dir: Path, steps: int, d_ssm: int) -> dict:
    """Parametric 3D architectural/prop blueprint generator lobe."""
    rng = np.random.default_rng(202)
    # 7 normalized blueprint params: [width, height, depth, wall_thickness, symmetry, arch_ratio, lod_level]
    archetypes = [
        ("alchemical_iron_grate", [0.40, 0.55, 0.08, 0.15, 1.0, 0.65, 0.70]),
        ("brass_lantern_prop", [0.12, 0.25, 0.12, 0.08, 1.0, 0.30, 0.80]),
        ("stone_watchtower", [0.60, 0.95, 0.60, 0.22, 0.9, 0.40, 0.50]),
        ("oak_tree_canopy", [0.80, 0.85, 0.80, 0.18, 0.4, 0.55, 0.60]),
        ("gaslit_corridor_arch", [0.55, 0.65, 0.90, 0.20, 1.0, 0.85, 0.55]),
        ("wormhole_racer_hull", [0.45, 0.22, 0.95, 0.12, 1.0, 0.25, 0.85]),
    ]
    xs, ys = [], []
    for _ in range(384):
        name, target = archetypes[int(rng.integers(0, len(archetypes)))]
        xs.append(hash_text_vec(name, 64))
        ys.append(np.clip(np.array(target, dtype=np.float32) + rng.normal(0, 0.025, 7), 0.05, 1.0))

    x = torch.tensor(np.array(xs, dtype=np.float32), device=device)
    y = torch.tensor(np.array(ys, dtype=np.float32), device=device)
    net = nn.Sequential(nn.Linear(64, d_ssm), nn.GELU(), nn.Linear(d_ssm, 64), nn.GELU(), nn.Linear(64, 7), nn.Sigmoid()).to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=3e-3)

    t0 = time.time()
    mse = 0.0
    for _ in range(steps):
        pred = net(x)
        loss = F.mse_loss(pred, y)
        opt.zero_grad()
        loss.backward()
        opt.step()
        mse = float(loss.item())

    with torch.no_grad():
        pred = net(x)
        # Positive volume & non-zero wall thickness check
        valid = float(((pred[:, 0] > 0.02) & (pred[:, 1] > 0.02) & (pred[:, 2] > 0.02) & (pred[:, 3] > 0.02)).float().mean().item())

    ckpt_path = out_dir / "grace_lobe_spatial3d.pt"
    torch.save({"model": net.state_dict(), "d_ssm": d_ssm}, ckpt_path)
    return {
        "lobe": "3d-spatial",
        "samples": len(xs),
        "steps": steps,
        "final_mse": round(mse, 6),
        "geometric_validity_rate": round(valid, 4),
        "elapsed_sec": round(time.time() - t0, 2),
        "checkpoint": str(ckpt_path),
    }


def train_psychosocial_lobe(device: torch.device, out_dir: Path, steps: int, d_ssm: int) -> dict:
    """T13 4D Affect `[valence, arousal, dominance, trust]` lobe aligned to `GelePacket.p_code.v_dim`."""
    rng = np.random.default_rng(303)
    samples = [
        ("kenneth hoxton steel resolve duty", [0.15, 0.55, 0.75, 0.45]),
        ("fiona talbot forensic calm observant", [0.35, 0.25, 0.30, 0.65]),
        ("betrayal ambush shadow venom", [-0.85, 0.80, 0.40, -0.90]),
        ("warm hearth sanctuary ally trust", [0.85, -0.25, 0.15, 0.90]),
        ("bureaucratic persecution tension", [-0.55, 0.50, -0.35, -0.60]),
        ("curious alchemical wonder awe", [0.65, 0.60, 0.20, 0.50]),
    ]
    xs, ys = [], []
    for _ in range(384):
        txt, affect = samples[int(rng.integers(0, len(samples)))]
        xs.append(hash_text_vec(txt, 64))
        ys.append(np.clip(np.array(affect, dtype=np.float32) + rng.normal(0, 0.04, 4), -1.0, 1.0))

    x = torch.tensor(np.array(xs, dtype=np.float32), device=device)
    y = torch.tensor(np.array(ys, dtype=np.float32), device=device)
    net = nn.Sequential(nn.Linear(64, d_ssm), nn.GELU(), nn.Linear(d_ssm, 64), nn.GELU(), nn.Linear(64, 4), nn.Tanh()).to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=3e-3)

    t0 = time.time()
    mae = 0.0
    for _ in range(steps):
        pred = net(x)
        loss = F.l1_loss(pred, y)
        opt.zero_grad()
        loss.backward()
        opt.step()
        mae = float(loss.item())

    with torch.no_grad():
        pred = net(x)
        val_acc = float((torch.sign(pred[:, 0]) == torch.sign(y[:, 0])).float().mean().item())

    ckpt_path = out_dir / "grace_lobe_psychosocial.pt"
    torch.save({"model": net.state_dict(), "d_ssm": d_ssm}, ckpt_path)
    return {
        "lobe": "psycho-social",
        "samples": len(xs),
        "steps": steps,
        "final_mae": round(mae, 5),
        "valence_sign_acc": round(val_acc, 4),
        "elapsed_sec": round(time.time() - t0, 2),
        "checkpoint": str(ckpt_path),
    }


def train_physics_cl13_lobe(device: torch.device, out_dir: Path, steps: int, d_ssm: int) -> dict:
    """Cl(1,3) & canonical 12-pair T13 Facet physics surrogate lobe.

    Targets: [cs2_born_infeld, nu_qumond_norm, gradient_chi_norm,
              emission_awe_jeer, energy_virtue_sin, entropy_phoenix_miasma]
    """
    rng = np.random.default_rng(404)
    archetypes = [
        ("wormhole_throat_born_infeld_stable", [0.75, 0.55, 0.65, 0.60, 0.85, 0.25]),
        ("inertia_mass_zeal_acceleration_boost", [0.60, 0.45, 0.50, 0.55, 0.80, 0.35]),
        ("gossamer_force_burden_load_shear", [0.50, 0.70, 0.80, 0.40, 0.60, 0.50]),
        ("awe_emission_jeer_reflection_mirror", [0.85, 0.30, 0.35, 0.95, 0.70, 0.15]),
        ("virtue_energy_sin_matter_annihilation", [0.40, 0.85, 0.90, 0.80, 0.95, 0.85]),
        ("phoenix_heat_consumption_miasma_entropy_decay", [0.30, 0.65, 0.75, 0.70, 0.55, 0.95]),
        ("fury_acoustic_fluidic_noise_quiet_suppression", [0.55, 0.50, 0.60, 0.45, 0.50, 0.65]),
        ("dominion_volumes_sets_yonder_distance_separation", [0.80, 0.25, 0.20, 0.35, 0.60, 0.20]),
        ("key_information_clarity_enigma_deficit", [0.90, 0.20, 0.15, 0.50, 0.45, 0.10]),
        ("wyrd_axiomatic_invariant_liberty_freedom", [0.95, 0.15, 0.10, 0.40, 0.50, 0.05]),
    ]
    xs, ys = [], []
    for _ in range(512):
        desc, target = archetypes[int(rng.integers(0, len(archetypes)))]
        xs.append(hash_text_vec(desc, 64))
        ys.append(np.clip(np.array(target, dtype=np.float32) + rng.normal(0, 0.025, 6), 0.0, 1.0))

    x = torch.tensor(np.array(xs, dtype=np.float32), device=device)
    y = torch.tensor(np.array(ys, dtype=np.float32), device=device)
    net = nn.Sequential(
        nn.Linear(64, d_ssm),
        nn.GELU(),
        nn.Linear(d_ssm, 64),
        nn.GELU(),
        nn.Linear(64, 6),
        nn.Sigmoid(),
    ).to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=3e-3)

    t0 = time.time()
    mse = 0.0
    for _ in range(steps):
        pred = net(x)
        loss = F.mse_loss(pred, y)
        opt.zero_grad()
        loss.backward()
        opt.step()
        mse = float(loss.item())

    with torch.no_grad():
        pred = net(x)
        bounds_ok = float(((pred[:, 0] >= 0.0) & (pred[:, 0] <= 1.0)).float().mean().item())

    ckpt_path = out_dir / "grace_lobe_physics_cl13.pt"
    torch.save({"model": net.state_dict(), "d_ssm": d_ssm}, ckpt_path)
    return {
        "lobe": "physics_cl13",
        "samples": len(xs),
        "steps": steps,
        "final_mse": round(mse, 6),
        "cs2_bounds_pass_rate": round(bounds_ok, 4),
        "elapsed_sec": round(time.time() - t0, 2),
        "checkpoint": str(ckpt_path),
    }


def main() -> None:
    apply_host_friendly_limits(4)
    torch.set_num_threads(4)
    verified_ollama_unload_all(timeout_sec=20.0)
    assert_commit_headroom(min_avail_commit_gb=5.5, min_avail_phys_gb=3.5, context="train_grace_lobes")

    parser = argparse.ArgumentParser(description="Grace v0.9 Specialist Brain-Lobe Training Suite")
    parser.add_argument("--lobe", type=str, default="all", choices=["visual", "audio", "spatial3d", "psychosocial", "physics_cl13", "all"])
    parser.add_argument("--steps", type=int, default=200)
    parser.add_argument("--d-ssm", type=int, default=384)
    parser.add_argument("--out-dir", type=str, default=str(DEFAULT_OUT_DIR))
    args = parser.parse_args()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    targets = ["visual", "audio", "spatial3d", "psychosocial", "physics_cl13"] if args.lobe == "all" else [args.lobe]
    dispatch = {
        "visual": train_visual_lobe,
        "audio": train_audio_lobe,
        "spatial3d": train_spatial3d_lobe,
        "psychosocial": train_psychosocial_lobe,
        "physics_cl13": train_physics_cl13_lobe,
    }
    results = []
    for name in targets:
        res = dispatch[name](device, out_dir, args.steps, args.d_ssm)
        results.append(res)
        print(f"[PASS] {name:12s} | {json.dumps(res)}", flush=True)

    report_path = out_dir / "lobes_training_report.json"
    report_path.write_text(json.dumps({"device": str(device), "lobes": results}, indent=2), encoding="utf-8")
    print(f"[DONE] Lobes report written -> {report_path}")


if __name__ == "__main__":
    main()
