#!/usr/bin/env python3
"""Offline RTX 4060 CUDA Trainer for T13-Grace (Cl(4,0) SoA + Grade-Norm SiLU + Stage 2a O(1) SSM).

Trains a differentiable Clifford-SSM student model on PyTorch CUDA (or CPU fallback)
against cached Gemma 4 top-K logprobs (`llamacpp_cache_<tag>.jsonl`) or `--smoke-test`
synthetic targets, and exports:
  - Single-file `T13GCKP1` (FP32) or `T13GCKP2` (canonical 2-bit packed ternary, ~15x smaller)
  - GitHub-safe Paged Directories (`--paged-out <dir>`, `T13GRACE_PAGED_V1`, default <= 24 MiB/page,
    zero Git LFS, zero HuggingFace) + lossless `utid_vocab_map.json` + `training_report.json`

Offline training utility ONLY — never bundled inside T13NGE's Rust/WASM runtime.
"""

from __future__ import annotations

import argparse
import collections
import json
import os
import struct
import zlib
from pathlib import Path

import torch
import torch.nn as nn
import torch.nn.functional as F

CKPT_V1_MAGIC = b"T13GCKP1"
CKPT_V1_VERSION = 1
CKPT_V2_MAGIC = b"T13GCKP2"
CKPT_V2_VERSION = 2
CKPT_V3_MAGIC = b"T13GCKP3"
CKPT_V3_VERSION = 3
PAGED_FORMAT_ID = "T13GRACE_PAGED_V1"
MAX_SAFE_PAGE_BYTES = 32 * 1024 * 1024  # 32 MiB ceiling (< GitHub 50 MiB warn / 100 MiB block)

BLADE_MASKS = [
    0b0000,
    0b0001, 0b0010, 0b0100, 0b1000,
    0b0011, 0b0101, 0b1001, 0b0110, 0b1010, 0b1100,
    0b0111, 0b1011, 0b1101, 0b1110,
    0b1111,
]
MASK_TO_BLADE = {m: i for i, m in enumerate(BLADE_MASKS)}
GRADE_RANGES = [(0, 1), (1, 5), (5, 11), (11, 15), (15, 16)]


def _basis_sign(a: int, b: int) -> float:
    inv = 0
    for i in range(4):
        if (b >> i) & 1:
            inv += bin(a >> (i + 1)).count("1")
    return 1.0 if (inv & 1) == 0 else -1.0


def build_cl40_cayley_table(device: torch.device) -> torch.Tensor:
    t = torch.zeros((16, 16, 16), dtype=torch.float32, device=device)
    for i, ma in enumerate(BLADE_MASKS):
        for j, mb in enumerate(BLADE_MASKS):
            k = MASK_TO_BLADE[ma ^ mb]
            t[i, j, k] = _basis_sign(ma, mb)
    return t


def absmean_ternary_ste_per_row(w: torch.Tensor) -> torch.Tensor:
    """Per-row 1.58-bit AbsMean ternary STE matching canonical T13GCKP2 row packing."""
    gamma = w.abs().mean(dim=-1, keepdim=True).clamp(min=1e-6)
    w_q = gamma * torch.clamp(torch.round(w / gamma), -1.0, 1.0)
    return w + (w_q - w).detach()


def pack_matrix_ternary_v2(mat: torch.Tensor) -> bytes:
    """Packs `[rows, cols]` float tensor into canonical T13GCKP2 (00=0, 01=+1, 10=-1)."""
    mat_cpu = mat.detach().cpu().to(torch.float32).contiguous()
    rows, cols = mat_cpu.shape
    packed_row_bytes = (cols + 3) // 4

    scales = mat_cpu.abs().mean(dim=-1).clamp(min=1e-6)  # [rows]
    trits = torch.clamp(torch.round(mat_cpu / scales.unsqueeze(-1)), -1.0, 1.0).to(torch.int8)

    out = bytearray()
    out.extend(struct.pack(f"<{rows}f", *scales.tolist()))

    trits_list = trits.tolist()
    for r in range(rows):
        row_t = trits_list[r]
        for bi in range(packed_row_bytes):
            base = bi * 4
            byte = 0
            for lane in range(4):
                c = base + lane
                if c >= cols:
                    break
                v = row_t[c]
                code = 0b01 if v > 0 else (0b10 if v < 0 else 0b00)
                byte |= code << (lane * 2)
            out.append(byte)
    return bytes(out)


def dequantize_ternary_per_row(mat: torch.Tensor) -> torch.Tensor:
    scales = mat.abs().mean(dim=-1, keepdim=True).clamp(min=1e-6)
    trits = torch.clamp(torch.round(mat / scales), -1.0, 1.0)
    return trits * scales


def pack_matrix_littlebit2_v3(mat: torch.Tensor, rank: int, itq_iters: int = 10) -> tuple[bytes, dict]:
    """LittleBit-2 dual-branch packing: primary ternary W0 + Joint-ITQ low-rank residual U_q @ V_q^T.

    Matches `t13-grace-coda::unpack_matrix_littlebit2_v3` byte-for-byte.
    """
    mat_cpu = mat.detach().cpu().to(torch.float32).contiguous()
    rows, cols = mat_cpu.shape
    w0_bytes = pack_matrix_ternary_v2(mat_cpu)
    w0_deq = dequantize_ternary_per_row(mat_cpu)
    mse_v2 = float(((mat_cpu - w0_deq) ** 2).mean().item())

    if rank <= 0:
        return w0_bytes, {"rank": 0, "mse_v2": mse_v2, "mse_v3": mse_v2, "mse_ratio": 1.0}

    r = min(rank, rows, cols)
    residual = mat_cpu - w0_deq
    # Move residual to GPU if available for fast SVD
    svd_dev = mat.device if mat.is_cuda else torch.device("cpu")
    res_d = residual.to(svd_dev)
    u, s, vh = torch.linalg.svd(res_d, full_matrices=False)
    sqrt_s = torch.sqrt(s[:r].clamp(min=1e-12))
    a = u[:, :r] * sqrt_s.unsqueeze(0)        # [rows, r]
    b = vh[:r, :].T * sqrt_s.unsqueeze(0)     # [cols, r]

    # Joint-ITQ alternating orthogonal Procrustes rotation Q in O(r)
    q = torch.eye(r, dtype=torch.float32, device=svd_dev)
    for _ in range(itq_iters):
        aq = dequantize_ternary_per_row(a @ q)
        bq = dequantize_ternary_per_row(b @ q)
        m_mat = a.T @ aq + b.T @ bq
        uq, _, vhq = torch.linalg.svd(m_mat, full_matrices=False)
        q = uq @ vhq

    a_rot = (a @ q).cpu()
    b_rot = (b @ q).cpu()
    u_bytes = pack_matrix_ternary_v2(a_rot)
    v_bytes = pack_matrix_ternary_v2(b_rot)

    a_deq = dequantize_ternary_per_row(a_rot)
    b_deq = dequantize_ternary_per_row(b_rot)
    recon = w0_deq + a_deq @ b_deq.T
    mse_v3 = float(((mat_cpu - recon) ** 2).mean().item())
    ratio = mse_v3 / max(mse_v2, 1e-12)
    return w0_bytes + u_bytes + v_bytes, {
        "rank": r,
        "mse_v2": round(mse_v2, 8),
        "mse_v3": round(mse_v3, 8),
        "mse_ratio": round(ratio, 4),
    }


def write_paged_checkpoint_dir(
    out_dir: Path,
    payload: bytes,
    payload_format: str,
    page_size_bytes: int,
) -> dict:
    if page_size_bytes <= 0 or page_size_bytes > MAX_SAFE_PAGE_BYTES:
        raise ValueError(
            f"page_size_bytes ({page_size_bytes}) must be in (0, {MAX_SAFE_PAGE_BYTES}] for GitHub safety"
        )
    pages_dir = out_dir / "pages"
    pages_dir.mkdir(parents=True, exist_ok=True)
    for old in pages_dir.glob("*.t13pg"):
        old.unlink()

    pages = []
    total_len = len(payload)
    offset = 0
    idx = 0
    while offset < total_len or idx == 0:
        chunk = payload[offset : offset + page_size_bytes]
        rel = f"pages/page_{idx:04d}.t13pg"
        full = out_dir / rel
        tmp = full.with_suffix(".t13pg.tmp")
        with open(tmp, "wb") as f:
            f.write(chunk)
        os.replace(tmp, full)
        pages.append(
            {
                "index": idx,
                "file": rel,
                "bytes": len(chunk),
                "crc32": f"0x{(zlib.crc32(chunk) & 0xFFFFFFFF):08x}",
            }
        )
        offset += len(chunk)
        idx += 1
        if offset >= total_len:
            break

    manifest = {
        "format": PAGED_FORMAT_ID,
        "kind": "checkpoint",
        "payload_format": payload_format,
        "total_bytes": total_len,
        "page_size_bytes": page_size_bytes,
        "page_count": len(pages),
        "payload_crc32": f"0x{(zlib.crc32(payload) & 0xFFFFFFFF):08x}",
        "github_safe_max_page_bytes": MAX_SAFE_PAGE_BYTES,
        "pages": pages,
    }
    manifest_path = out_dir / "manifest.t13ckpt.json"
    tmp_m = manifest_path.with_suffix(".json.tmp")
    with open(tmp_m, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    os.replace(tmp_m, manifest_path)
    return manifest


def exp_map_bivector(biv: torch.Tensor) -> torch.Tensor:
    half = -0.5 * biv
    b12, b13, b14, b23, b24, b34 = half.unbind(dim=-1)
    s = (half * half).sum(dim=-1)
    w = 2.0 * (b12 * b34 - b13 * b24 + b14 * b23)

    dual = torch.stack([b34, -b24, b23, b14, -b13, b12], dim=-1)
    bp = 0.5 * (half + dual)
    bm = 0.5 * (half - dual)

    theta_p = torch.sqrt(torch.clamp(s + w, min=0.0) + 1e-12)
    theta_m = torch.sqrt(torch.clamp(s - w, min=0.0) + 1e-12)

    cp = torch.cos(theta_p)
    cm = torch.cos(theta_m)
    sp = torch.where(theta_p > 1e-5, torch.sin(theta_p) / theta_p, torch.ones_like(theta_p))
    sm = torch.where(theta_m > 1e-5, torch.sin(theta_m) / theta_m, torch.ones_like(theta_m))

    scalar = 0.5 * (cp + cm)
    biv_out = sp.unsqueeze(-1) * bp + sm.unsqueeze(-1) * bm
    pseudo = 0.5 * (cm - cp)

    norm = torch.sqrt(scalar * scalar + (biv_out * biv_out).sum(dim=-1) + pseudo * pseudo + 1e-12)
    scalar = scalar / norm
    biv_out = biv_out / norm.unsqueeze(-1)
    pseudo = pseudo / norm

    mv = torch.zeros(biv.shape[:-1] + (16,), dtype=biv.dtype, device=biv.device)
    mv[..., 0] = scalar
    mv[..., 5:11] = biv_out
    mv[..., 15] = pseudo
    return mv


def reverse_mv(mv: torch.Tensor, signs: torch.Tensor | None = None) -> torch.Tensor:
    if signs is None:
        signs = torch.tensor(
            [1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 1],
            dtype=mv.dtype,
            device=mv.device,
        )
    return mv * signs


def gp(a: torch.Tensor, b: torch.Tensor, cayley: torch.Tensor) -> torch.Tensor:
    return torch.einsum("...i,...j,ijk->...k", a, b, cayley)


class T13GraceStudent(nn.Module):
    """Differentiable mirror of `t13-grace-coda::GraceInferenceEngine`."""

    def __init__(
        self,
        vocab_size: int,
        num_channels: int,
        d_ssm: int,
        num_layers: int,
        ternary_ste: bool = False,
        mix_rank: int = 0,
        use_selective_ssm: bool = False,
    ) -> None:
        super().__init__()
        self.vocab_size = vocab_size
        self.num_channels = num_channels
        self.d_ssm = d_ssm
        self.num_layers = num_layers
        self.ternary_ste = ternary_ste
        self.mix_rank = mix_rank
        self.use_selective_ssm = use_selective_ssm

        self.grade_biases = nn.Parameter(torch.tensor([0.0, 0.1, 0.0, -0.05, 0.0]))
        self.layer_bivectors = nn.Parameter(torch.randn(num_layers, num_channels, 6) * 0.08)
        self.ssm_a = nn.Parameter(torch.full((d_ssm,), 0.85))
        self.ssm_b = nn.Parameter(torch.full((d_ssm,), 0.35))
        self.ssm_c = nn.Parameter(torch.full((d_ssm,), 0.50))
        self.ssm_d = nn.Parameter(torch.full((d_ssm,), 0.15))
        self.ssm_delta_w = nn.Parameter(torch.zeros(d_ssm))
        self.jepa_action_head = nn.Parameter(torch.randn(6, d_ssm) * 0.05)
        if mix_rank > 0:
            self.layer_mix_u = nn.Parameter(torch.randn(num_layers, d_ssm, mix_rank) * 0.01)
            self.layer_mix_v = nn.Parameter(torch.randn(num_layers, mix_rank, d_ssm) * 0.06)
        else:
            self.register_parameter("layer_mix_u", None)
            self.register_parameter("layer_mix_v", None)
        self.embed_proj = nn.Parameter(torch.randn(vocab_size, d_ssm) * 0.15)
        self.lm_head = nn.Parameter(torch.randn(vocab_size, d_ssm) * 0.15)
        self.register_buffer("cayley", build_cl40_cayley_table(torch.device("cpu")))
        self.register_buffer(
            "rev_signs",
            torch.tensor(
                [1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 1],
                dtype=torch.float32,
            ),
        )

    def forward_sequence_with_latents(
        self, token_ids: torch.Tensor
    ) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """Returns `(logits [B, T, V], latents_y [B, T, d_ssm], emb_seq [B, T, d_ssm])`."""
        bsz, seq_len = token_ids.shape
        device = token_ids.device
        cayley = self.cayley.to(device)

        emb_w = absmean_ternary_ste_per_row(self.embed_proj) if self.ternary_ste else self.embed_proj
        head_w = absmean_ternary_ste_per_row(self.lm_head) if self.ternary_ste else self.lm_head

        rotors = exp_map_bivector(self.layer_bivectors)
        rotors_rev = reverse_mv(rotors, self.rev_signs)

        ch_idx = torch.arange(self.num_channels, device=device, dtype=torch.float32)
        freqs = 10000.0 ** (-2.0 * ch_idx / max(self.num_channels, 1))

        h = torch.zeros((bsz, self.d_ssm), dtype=torch.float32, device=device)
        a_clamped = torch.clamp(self.ssm_a, -0.999, 0.999)

        logits_steps = []
        latent_steps = []
        emb_steps = []
        for pos in range(seq_len):
            tids = token_ids[:, pos] % self.vocab_size
            emb = F.embedding(tids, emb_w)
            emb_steps.append(emb)

            if self.d_ssm == self.num_channels * 16:
                bank = emb.reshape(bsz, self.num_channels, 16)
            else:
                flat_bank = torch.zeros(
                    (bsz, self.num_channels * 16), dtype=torch.float32, device=device
                )
                idx = torch.arange(self.d_ssm, device=device) % (self.num_channels * 16)
                flat_bank = flat_bank.index_add(1, idx, emb)
                bank = flat_bank.reshape(bsz, self.num_channels, 16)

            theta = float(pos) * freqs
            rope_biv = torch.zeros((self.num_channels, 6), dtype=torch.float32, device=device)
            rope_biv[:, 0] = theta
            rope_biv[:, 5] = 0.5 * theta
            r_rope = exp_map_bivector(rope_biv).unsqueeze(0)
            r_rope_rev = reverse_mv(r_rope, self.rev_signs)
            bank = gp(gp(r_rope, bank, cayley), r_rope_rev, cayley)

            for layer in range(self.num_layers):
                r_l = rotors[layer].unsqueeze(0)
                r_l_rev = rotors_rev[layer].unsqueeze(0)
                bank = gp(gp(r_l, bank, cayley), r_l_rev, cayley)

                gated_parts = []
                for g, (start, end) in enumerate(GRADE_RANGES):
                    sl = bank[..., start:end]
                    gnorm = torch.sqrt((sl * sl).sum(dim=-1, keepdim=True) + 1e-12)
                    gate = torch.sigmoid(gnorm + self.grade_biases[g])
                    gated_parts.append(sl * gate)
                bank = torch.cat(gated_parts, dim=-1)

                # Optional V3 residual cross-channel Clifford mixing matching unwinder.rs
                if self.mix_rank > 0 and self.layer_mix_u is not None and self.layer_mix_v is not None:
                    tmp = bank.reshape(bsz, self.num_channels * 16)
                    if self.num_channels * 16 != self.d_ssm:
                        t2 = torch.zeros((bsz, self.d_ssm), dtype=torch.float32, device=device)
                        idx_m = torch.arange(self.num_channels * 16, device=device) % self.d_ssm
                        tmp = t2.index_add(1, idx_m, tmp)
                    u_m = absmean_ternary_ste_per_row(self.layer_mix_u[layer]) if self.ternary_ste else self.layer_mix_u[layer]
                    v_m = absmean_ternary_ste_per_row(self.layer_mix_v[layer]) if self.ternary_ste else self.layer_mix_v[layer]
                    hid = F.silu(F.linear(tmp, v_m))
                    delta = F.linear(hid, u_m) / (self.mix_rank ** 0.5)
                    if self.d_ssm == self.num_channels * 16:
                        bank = bank + delta.reshape(bsz, self.num_channels, 16)
                    else:
                        fb = torch.zeros((bsz, self.num_channels * 16), dtype=torch.float32, device=device)
                        idx_d = torch.arange(self.d_ssm, device=device) % (self.num_channels * 16)
                        fb = fb.index_add(1, idx_d, delta)
                        bank = bank + fb.reshape(bsz, self.num_channels, 16)

            flat = bank.reshape(bsz, self.num_channels * 16)
            if self.num_channels * 16 == self.d_ssm:
                x_t = flat
            else:
                x_t = torch.zeros((bsz, self.d_ssm), dtype=torch.float32, device=device)
                idx_out = torch.arange(self.num_channels * 16, device=device) % self.d_ssm
                x_t = x_t.index_add(1, idx_out, flat)

            if self.use_selective_ssm:
                a_base = torch.clamp(self.ssm_a, 0.01, 0.99)
                logit_a = torch.log(a_base / (1.0 - a_base))
                a_eff = torch.sigmoid(logit_a.unsqueeze(0) + self.ssm_delta_w.unsqueeze(0) * x_t)
                h = a_eff * h + self.ssm_b * x_t
            else:
                h = a_clamped * h + self.ssm_b * x_t
            y_t = self.ssm_c * h + self.ssm_d * x_t
            latent_steps.append(y_t)

            logits_t = F.linear(y_t, head_w)
            logits_steps.append(logits_t)

        return (
            torch.stack(logits_steps, dim=1),
            torch.stack(latent_steps, dim=1),
            torch.stack(emb_steps, dim=1),
        )

    def forward_sequence(self, token_ids: torch.Tensor) -> torch.Tensor:
        logits, _, _ = self.forward_sequence_with_latents(token_ids)
        return logits

    def grassmann_simplicity_loss(self) -> torch.Tensor:
        b = self.layer_bivectors
        wedge = 2.0 * (b[..., 0] * b[..., 5] - b[..., 1] * b[..., 4] + b[..., 2] * b[..., 3])
        return (wedge * wedge).mean()

    def serialize_checkpoint_bytes(
        self, pack_ternary: bool = False, pack_v3: bool = False, littlebit2_rank: int = 0
    ) -> tuple[str, bytes, dict]:
        with torch.no_grad():
            buf = bytearray()
            lb_stats: dict = {}
            if pack_v3:
                magic = CKPT_V3_MAGIC
                version = CKPT_V3_VERSION
                fmt_label = "T13GCKP3"
                buf.extend(magic)
                buf.extend(
                    struct.pack(
                        "<7I",
                        version,
                        self.vocab_size,
                        self.num_channels,
                        self.d_ssm,
                        self.num_layers,
                        self.mix_rank,
                        littlebit2_rank,
                    )
                )
                for tensor in [
                    self.grade_biases,
                    self.layer_bivectors.reshape(-1),
                    self.ssm_a,
                    self.ssm_b,
                    self.ssm_c,
                    self.ssm_d,
                    self.ssm_delta_w if self.use_selective_ssm else torch.zeros_like(self.ssm_delta_w),
                    self.jepa_action_head.reshape(-1),
                ]:
                    vals = tensor.detach().cpu().to(torch.float32).contiguous().tolist()
                    buf.extend(struct.pack(f"<{len(vals)}f", *vals))
                if self.mix_rank > 0 and self.layer_mix_u is not None and self.layer_mix_v is not None:
                    for layer in range(self.num_layers):
                        buf.extend(pack_matrix_ternary_v2(self.layer_mix_u[layer]))
                        buf.extend(pack_matrix_ternary_v2(self.layer_mix_v[layer]))
                emb_bytes, emb_stats = pack_matrix_littlebit2_v3(self.embed_proj, littlebit2_rank)
                head_bytes, head_stats = pack_matrix_littlebit2_v3(self.lm_head, littlebit2_rank)
                buf.extend(emb_bytes)
                buf.extend(head_bytes)
                lb_stats = {"embed_proj": emb_stats, "lm_head": head_stats}
                crc = zlib.crc32(buf) & 0xFFFFFFFF
                buf.extend(struct.pack("<I", crc))
                return fmt_label, bytes(buf), lb_stats

            magic = CKPT_V2_MAGIC if pack_ternary else CKPT_V1_MAGIC
            version = CKPT_V2_VERSION if pack_ternary else CKPT_V1_VERSION
            fmt_label = "T13GCKP2" if pack_ternary else "T13GCKP1"

            buf.extend(magic)
            buf.extend(
                struct.pack(
                    "<5I",
                    version,
                    self.vocab_size,
                    self.num_channels,
                    self.d_ssm,
                    self.num_layers,
                )
            )
            for tensor in [
                self.grade_biases,
                self.layer_bivectors.reshape(-1),
                self.ssm_a,
                self.ssm_b,
                self.ssm_c,
                self.ssm_d,
            ]:
                vals = tensor.detach().cpu().to(torch.float32).contiguous().tolist()
                buf.extend(struct.pack(f"<{len(vals)}f", *vals))

            if pack_ternary:
                buf.extend(pack_matrix_ternary_v2(self.embed_proj))
                buf.extend(pack_matrix_ternary_v2(self.lm_head))
            else:
                emb_w = (
                    absmean_ternary_ste_per_row(self.embed_proj)
                    if self.ternary_ste
                    else self.embed_proj
                )
                head_w = (
                    absmean_ternary_ste_per_row(self.lm_head)
                    if self.ternary_ste
                    else self.lm_head
                )
                for tensor in [emb_w.reshape(-1), head_w.reshape(-1)]:
                    vals = tensor.detach().cpu().to(torch.float32).contiguous().tolist()
                    buf.extend(struct.pack(f"<{len(vals)}f", *vals))

            crc = zlib.crc32(buf) & 0xFFFFFFFF
            buf.extend(struct.pack("<I", crc))
            return fmt_label, bytes(buf), lb_stats

    def save_outputs(self, args: argparse.Namespace) -> dict:
        fmt_label, payload, lb_stats = self.serialize_checkpoint_bytes(
            pack_ternary=args.pack_ternary,
            pack_v3=args.pack_v3,
            littlebit2_rank=args.littlebit2_rank,
        )
        info = {"payload_format": fmt_label, "total_bytes": len(payload)}
        if lb_stats:
            info["littlebit2"] = lb_stats
        if args.out:
            out_path = Path(args.out)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = out_path.with_suffix(".t13tmp")
            with open(tmp_path, "wb") as f:
                f.write(payload)
            os.replace(tmp_path, out_path)
            info["single_file"] = str(out_path)
        if args.paged_out:
            page_bytes = min(int(args.page_size_mib * 1024 * 1024), MAX_SAFE_PAGE_BYTES)
            manifest = write_paged_checkpoint_dir(
                Path(args.paged_out), payload, fmt_label, page_bytes
            )
            info["paged_dir"] = args.paged_out
            info["page_count"] = manifest["page_count"]
            info["payload_crc32"] = manifest["payload_crc32"]
        return info


def build_utid_vocab_map(records: list[dict], max_vocab: int) -> tuple[dict[int, int], list[int]]:
    """Builds a deterministic collision-free frequency-ordered Gemma4 -> compact UTID map."""
    freq: collections.Counter[int] = collections.Counter()
    for rec in records:
        for t in rec.get("tokens", []):
            freq[int(t)] += 2
        for step in rec.get("top_logprobs", []):
            for pair in step:
                freq[int(pair[0])] += 1

    # Slot 0 = <UNK>, slots 1..(max_vocab-1) = most frequent Gemma 4 token IDs
    top_ids = [tok_id for tok_id, _ in freq.most_common(max_vocab - 1)]
    gemma_to_utid = {tok_id: idx + 1 for idx, tok_id in enumerate(top_ids)}
    utid_to_gemma = [0] + top_ids
    return gemma_to_utid, utid_to_gemma


def run_smoke_test(args: argparse.Namespace, device: torch.device) -> None:
    torch.manual_seed(1337)
    vocab_size = args.vocab_size
    model = T13GraceStudent(
        vocab_size=vocab_size,
        num_channels=args.num_channels,
        d_ssm=args.d_ssm,
        num_layers=args.num_layers,
        ternary_ste=args.ternary_ste,
        mix_rank=args.mix_rank,
        use_selective_ssm=args.use_selective_ssm,
    ).to(device)

    batch_tokens = (
        torch.tensor(
            [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16]],
            dtype=torch.long,
            device=device,
        )
        % vocab_size
    )
    teacher_logits = torch.randn((4, 4, vocab_size), device=device) * 0.5
    for b in range(4):
        for t in range(4):
            target_tok = (int(batch_tokens[b, t].item()) + 1) % vocab_size
            teacher_logits[b, t, target_tok] += 4.5
    teacher_probs = F.softmax(teacher_logits, dim=-1)

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    initial_kl = None
    final_kl = None
    for _ in range(args.steps):
        opt.zero_grad()
        student_logits = model.forward_sequence(batch_tokens)
        student_log_probs = F.log_softmax(student_logits, dim=-1)
        kl = F.kl_div(student_log_probs, teacher_probs, reduction="batchmean") / batch_tokens.shape[1]
        loss = kl + 0.01 * model.grassmann_simplicity_loss()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        val = float(kl.item())
        if initial_kl is None:
            initial_kl = val
        final_kl = val

    out_info = model.save_outputs(args)
    print(
        f"T13-Grace CUDA smoke-test COMPLETE | device={device} | ternary_ste={args.ternary_ste} "
        f"| pack_ternary={args.pack_ternary} | steps={args.steps} | initial_kl={initial_kl:.6f} "
        f"| final_kl={final_kl:.6f} | out={out_info}"
    )


def run_cache_distill(args: argparse.Namespace, device: torch.device) -> None:
    torch.manual_seed(1337)
    cache_paths = [Path(p.strip()) for p in args.cache if p.strip()]
    records = []
    teacher_counts: dict[str, int] = {}
    for cache_path in cache_paths:
        if not cache_path.exists():
            continue
        with open(cache_path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                rec = json.loads(line)
                if rec.get("tokens") and rec.get("top_logprobs"):
                    tag = str(rec.get("model", cache_path.stem))
                    # Weight larger Gemma 4 teachers slightly higher in multi-teacher KL
                    if "31b" in tag:
                        rec["_weight"] = 1.5
                    elif "26b" in tag:
                        rec["_weight"] = 1.35
                    elif "e4b" in tag:
                        rec["_weight"] = 1.15
                    else:
                        rec["_weight"] = 1.0
                    records.append(rec)
                    teacher_counts[tag] = teacher_counts.get(tag, 0) + 1
    if not records:
        raise RuntimeError(f"No usable distillation records found in {cache_paths}")

    gemma_to_utid, utid_to_gemma = build_utid_vocab_map(records, args.vocab_size)
    vocab_size = max(len(utid_to_gemma), 64)

    # Pre-encode & right-pad all sequences into a single batched GPU tensor [N, T_max]
    # (strictly causal SSM -> right-padding has zero effect on valid pos_index logits!)
    seqs_list: list[list[int]] = []
    weights_list: list[float] = []
    # Flat supervised target lists: (seq_idx, pos_idx, t_ids, t_probs, weight)
    flat_targets: list[tuple[int, int, torch.Tensor, torch.Tensor, float]] = []
    total_supervised_steps = 0

    for rec in records:
        prompt_toks = [gemma_to_utid[int(t)] for t in rec["tokens"][-args.max_ctx :] if int(t) in gemma_to_utid]
        steps_lp = rec["top_logprobs"]
        if not prompt_toks or not steps_lp:
            continue
        seq = list(prompt_toks)
        rec_weight = float(rec.get("_weight", 1.0))
        seq_idx = len(seqs_list)
        added_any = False
        for step_idx, step_pairs in enumerate(steps_lp):
            if not step_pairs:
                continue
            # OOV <pad> leak fix: never fold OOV Gemma tokens into UTID 0 (<pad>).
            # Skip any supervised step whose top-1 teacher token is outside the UTID map.
            best_raw = int(step_pairs[0][0])
            if best_raw not in gemma_to_utid:
                break
            merged: dict[int, float] = {}
            for raw_tid, lp in step_pairs:
                rt = int(raw_tid)
                if rt not in gemma_to_utid:
                    continue
                utid = gemma_to_utid[rt]
                if utid in merged:
                    a, b = merged[utid], float(lp)
                    m = max(a, b)
                    merged[utid] = m + float(
                        torch.log(
                            torch.exp(torch.tensor(a - m)) + torch.exp(torch.tensor(b - m))
                        ).item()
                    )
                else:
                    merged[utid] = float(lp)
            if not merged:
                break
            t_ids = torch.tensor(list(merged.keys()), dtype=torch.long, device=device)
            t_lps = torch.tensor(list(merged.values()), dtype=torch.float32, device=device)
            t_probs = F.softmax(t_lps, dim=-1)
            pos_index = len(prompt_toks) - 1 + step_idx
            flat_targets.append((seq_idx, pos_index, t_ids, t_probs, rec_weight))
            seq.append(gemma_to_utid[best_raw])
            total_supervised_steps += 1
            added_any = True

        if added_any:
            seqs_list.append(seq[:-1])
            weights_list.append(rec_weight)

    max_len = max(len(s) for s in seqs_list)
    padded = [s + [0] * (max_len - len(s)) for s in seqs_list]
    batch_inp = torch.tensor(padded, dtype=torch.long, device=device)  # [N, T_max]
    n_seqs = len(seqs_list)

    # Pad sparse top-K targets into dense [M, K_max] tensors for single-shot vectorized KL on GPU
    n_terms = len(flat_targets)
    k_max = max(int(t[2].numel()) for t in flat_targets)
    tgt_seq_idx = torch.tensor([t[0] for t in flat_targets], dtype=torch.long, device=device)
    tgt_pos_idx = torch.tensor([t[1] for t in flat_targets], dtype=torch.long, device=device)
    tgt_weights = torch.tensor([t[4] for t in flat_targets], dtype=torch.float32, device=device)
    tgt_ids = torch.zeros((n_terms, k_max), dtype=torch.long, device=device)
    tgt_probs = torch.zeros((n_terms, k_max), dtype=torch.float32, device=device)
    for row_i, (_, _, ids_t, probs_t, _) in enumerate(flat_targets):
        k_len = int(ids_t.numel())
        tgt_ids[row_i, :k_len] = ids_t
        tgt_probs[row_i, :k_len] = probs_t
    tgt_entropy_term = torch.where(
        tgt_probs > 1e-12, tgt_probs * torch.log(tgt_probs.clamp(min=1e-12)), torch.zeros_like(tgt_probs)
    ).sum(dim=-1)
    tgt_top1_ids = tgt_ids.gather(1, torch.argmax(tgt_probs, dim=-1, keepdim=True)).squeeze(1)
    total_w = float(tgt_weights.sum().item())

    model = T13GraceStudent(
        vocab_size=vocab_size,
        num_channels=args.num_channels,
        d_ssm=args.d_ssm,
        num_layers=args.num_layers,
        ternary_ste=args.ternary_ste,
        mix_rank=args.mix_rank,
        use_selective_ssm=args.use_selective_ssm,
    ).to(device)
    # Training-only JEPA transition predictor (does not alter serialized T13GCKP1/2 format)
    jepa_predictor = nn.Linear(args.d_ssm * 2, args.d_ssm).to(device)
    opt = torch.optim.AdamW(
        list(model.parameters()) + list(jepa_predictor.parameters()),
        lr=args.lr,
        weight_decay=1e-4,
    )
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(
        opt, T_max=max(args.steps, 1), eta_min=args.lr * 0.05
    )

    initial_kl = None
    final_kl = None
    final_jepa_loss = 0.0
    final_rel_loss = 0.0
    top1_acc = 0.0
    for step_num in range(args.steps):
        opt.zero_grad()
        if n_seqs > args.batch_size:
            batch_ids = torch.randperm(n_seqs, device=device)[: args.batch_size]
            mask = torch.isin(tgt_seq_idx, batch_ids)
            b_inp = batch_inp[batch_ids]
            # Remap global seq indices in `mask` -> local indices 0..batch_size
            remap = torch.full((n_seqs,), -1, dtype=torch.long, device=device)
            remap[batch_ids] = torch.arange(batch_ids.numel(), device=device)
            b_seq_idx = remap[tgt_seq_idx[mask]]
            b_pos_idx = tgt_pos_idx[mask]
            b_t_ids = tgt_ids[mask]
            b_t_probs = tgt_probs[mask]
            b_weights = tgt_weights[mask]
            b_ent = tgt_entropy_term[mask]
            b_top1 = tgt_top1_ids[mask]
            b_total_w = float(b_weights.sum().item())
        else:
            b_inp = batch_inp
            b_seq_idx = tgt_seq_idx
            b_pos_idx = tgt_pos_idx
            b_t_ids = tgt_ids
            b_t_probs = tgt_probs
            b_weights = tgt_weights
            b_ent = tgt_entropy_term
            b_top1 = tgt_top1_ids
            b_total_w = total_w

        logits_all, latents_y, emb_seq = model.forward_sequence_with_latents(b_inp)
        sel_logits = logits_all[b_seq_idx, b_pos_idx]
        sel_log_probs = F.log_softmax(sel_logits, dim=-1)
        gathered_lp = sel_log_probs.gather(1, b_t_ids)
        kl_per_term = b_ent - (b_t_probs * gathered_lp).sum(dim=-1)
        mean_kl = (kl_per_term * b_weights).sum() / max(b_total_w, 1e-6)

        # JEPA next-state latent predictive loss + VICReg variance anti-collapse hinge
        if latents_y.shape[1] >= 2:
            pred_in = torch.cat([latents_y[:, :-1, :], emb_seq[:, 1:, :]], dim=-1)
            pred_next = F.normalize(jepa_predictor(pred_in), dim=-1)
            true_next = F.normalize(latents_y[:, 1:, :].detach(), dim=-1)
            jepa_pred_loss = (1.0 - (pred_next * true_next).sum(dim=-1)).mean()
        else:
            jepa_pred_loss = torch.tensor(0.0, device=device)

        z_final = latents_y[:, -1, :]
        if z_final.shape[0] >= 2:
            var_hinge = F.relu(1.0 - z_final.std(dim=0, unbiased=False)).mean()
            d_mat = torch.cdist(z_final, z_final, p=2.0)
            rms_d = torch.sqrt((d_mat * d_mat).mean() + 1e-8)
            d_norm = d_mat / rms_d
            rel_loss = (d_norm - 1.0).pow(2).mean()
        else:
            var_hinge = torch.tensor(0.0, device=device)
            rel_loss = torch.tensor(0.0, device=device)

        jepa_total = jepa_pred_loss + 0.1 * var_hinge
        jepa_margin_loss = torch.tensor(0.0, device=device)
        if args.pass3_jepa and z_final.shape[0] >= 2:
            # Pass 3 Contrastive Embodied NPC JEPA across the 6 action domains:
            # Positive = matching latent state, Negative = Void/wall/illegal negated-shifted state
            domain_idx = torch.arange(z_final.shape[0], device=device) % 6
            h_norm = F.normalize(model.jepa_action_head, dim=-1)
            z_norm = F.normalize(z_final, dim=-1)
            pos_score = (z_norm * h_norm[domain_idx]).sum(dim=-1)
            neg_state = F.normalize(-z_final.roll(shifts=1, dims=0), dim=-1)
            neg_score = (neg_state * h_norm[domain_idx]).sum(dim=-1)
            jepa_margin_loss = F.relu(0.5 - (pos_score - neg_score)).mean()
        loss = (
            mean_kl
            + 0.05 * jepa_total
            + 0.05 * jepa_margin_loss
            + 0.02 * rel_loss
            + 0.01 * model.grassmann_simplicity_loss()
        )
        loss.backward()
        torch.nn.utils.clip_grad_norm_(
            list(model.parameters()) + list(jepa_predictor.parameters()), 1.0
        )
        opt.step()
        if step_num < 25:
            warmup_scale = float(step_num + 1) / 25.0
            for pg in opt.param_groups:
                pg["lr"] = args.lr * warmup_scale
        else:
            sched.step()
        val = float(mean_kl.item())
        if initial_kl is None:
            initial_kl = val
        final_kl = val
        final_jepa_loss = float(jepa_total.item())
        final_rel_loss = float(rel_loss.item())
        if (step_num + 1) % 70 == 0 or step_num == 0 or step_num == args.steps - 1:
            preds = torch.argmax(sel_logits, dim=-1)
            top1_acc = float((preds == b_top1).float().mean().item())
            print(
                f"  step {step_num + 1}/{args.steps} | kl={val:.4f} | jepa={final_jepa_loss:.4f} | top1={top1_acc:.4f}",
                flush=True,
            )

    out_info = model.save_outputs(args)

    # Save collision-free UTID vocabulary map & training report right into the paged dir
    if args.paged_out:
        pdir = Path(args.paged_out)
        with open(pdir / "utid_vocab_map.json", "w", encoding="utf-8") as f:
            json.dump(
                {
                    "format": "T13GRACE_UTID_MAP_V1",
                    "teacher": args.teacher_name,
                    "vocab_size": vocab_size,
                    "active_mapped_tokens": len(utid_to_gemma) - 1,
                    "utid_to_gemma_id": utid_to_gemma,
                },
                f,
                indent=2,
            )
            f.write("\n")
        with open(pdir / "training_report.json", "w", encoding="utf-8") as f:
            json.dump(
                {
                    "model_name": pdir.name,
                    "pass_id": args.pass_id,
                    "teacher": args.teacher_name,
                    "teacher_breakdown": teacher_counts,
                    "device": str(device),
                    "vocab_size": vocab_size,
                    "num_channels": args.num_channels,
                    "d_ssm": args.d_ssm,
                    "num_layers": args.num_layers,
                    "ternary_ste": args.ternary_ste,
                    "pack_ternary": args.pack_ternary,
                    "records": n_seqs,
                    "supervised_steps": total_supervised_steps,
                    "train_steps": args.steps,
                    "initial_kl": round(initial_kl or 0.0, 6),
                    "final_kl": round(final_kl or 0.0, 6),
                    "final_jepa_loss": round(final_jepa_loss, 6),
                    "final_rel_loss": round(final_rel_loss, 6),
                    "teacher_top1_agreement": round(top1_acc, 4),
                    "checkpoint": out_info,
                },
                f,
                indent=2,
            )
            f.write("\n")

    print(
        f"T13-Grace CUDA distillation COMPLETE | device={device} | teachers={teacher_counts} "
        f"| records={n_seqs} | supervised_steps={total_supervised_steps} | vocab={vocab_size} "
        f"| steps={args.steps} | initial_kl={initial_kl:.6f} | final_kl={final_kl:.6f} "
        f"| top1_agreement={top1_acc:.4f} | out={out_info}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Offline CUDA trainer for T13-Grace")
    parser.add_argument("--smoke-test", action="store_true", help="Run synthetic GPU smoke-test")
    parser.add_argument(
        "--cache",
        type=str,
        action="append",
        default=[],
        help="Path(s) to llamacpp_cache_<tag>.jsonl (repeatable for multi-teacher distillation)",
    )
    parser.add_argument("--out", type=str, default="", help="Optional single-file .t13bin path")
    parser.add_argument("--paged-out", type=str, default="", help="GitHub-safe paged output directory")
    parser.add_argument("--page-size-mib", type=float, default=24.0, help="Max MiB per page (<=32 MiB)")
    parser.add_argument("--teacher-name", type=str, default="gemma4:e2b")
    parser.add_argument("--vocab-size", type=int, default=64)
    parser.add_argument("--num-channels", type=int, default=4)
    parser.add_argument("--d-ssm", type=int, default=64)
    parser.add_argument("--num-layers", type=int, default=2)
    parser.add_argument("--max-ctx", type=int, default=24, help="Prompt context tokens per sequence")
    parser.add_argument("--steps", type=int, default=80)
    parser.add_argument("--batch-size", type=int, default=64, help="Mini-batch sequences per CUDA step")
    parser.add_argument("--pass-id", type=int, default=2, help="Distillation pass identifier")
    parser.add_argument("--lr", type=float, default=3e-2)
    parser.add_argument("--ternary-ste", action="store_true", help="Enable 1.58-bit AbsMean STE")
    parser.add_argument("--pack-ternary", action="store_true", help="Export canonical 2-bit T13GCKP2 (~15x smaller)")
    parser.add_argument("--mix-rank", type=int, default=0, help="V3 cross-channel Clifford mixing rank (0=disabled)")
    parser.add_argument("--littlebit2-rank", type=int, default=0, help="V3 LittleBit-2 Joint-ITQ residual rank (0=disabled)")
    parser.add_argument("--use-selective-ssm", action="store_true", help="V3 input-selective SSM decay modulation")
    parser.add_argument("--pass3-jepa", action="store_true", help="Enable Pass 3 contrastive embodied NPC JEPA margin loss")
    parser.add_argument("--pack-v3", action="store_true", help="Export LittleBit-2 T13GCKP3 checkpoint")
    parser.add_argument("--cpu", action="store_true", help="Force CPU execution")
    args = parser.parse_args()

    if not args.out and not args.paged_out:
        raise SystemExit("Specify --out <file.t13bin> and/or --paged-out <dir>")

    device = torch.device("cuda" if (torch.cuda.is_available() and not args.cpu) else "cpu")
    if args.smoke_test:
        run_smoke_test(args, device)
    elif args.cache:
        run_cache_distill(args, device)
    else:
        raise SystemExit("Specify either --smoke-test or --cache <path>")


if __name__ == "__main__":
    main()
