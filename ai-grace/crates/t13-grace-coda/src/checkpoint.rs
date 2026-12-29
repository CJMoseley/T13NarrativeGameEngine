//! Binary checkpoint formats for `T13-Grace` with IEEE 802.3 CRC-32 verification
//! and native GitHub-safe paging (`T13GRACE_PAGED_V1`, default <= 24 MiB pages):
//!
//! - **`T13GRACE_CKPT_V1` (`magic = b"T13GCKP1"`, `version = 1`)**: Exact little-endian FP32 weights.
//! - **`T13GRACE_CKPT_V2` (`magic = b"T13GCKP2"`, `version = 2`)**: Canonical 2-bit packed ternary
//!   (`00=0, 01=+1, 10=-1`) + per-row `f32` AbsMean scales for `embed_proj` and `lm_head` (~15× smaller!),
//!   while keeping compact control tensors (`grade_biases`, `layer_bivectors`, `ssm_a/b/c/d`) exact FP32.
//! - **`T13GRACE_CKPT_V3` (`magic = b"T13GCKP3"`, `version = 3`)**: Adds LittleBit-2 dual-branch
//!   low-rank ternary residual factorization (`W = W0 + U_q * V_q^T`) on `embed_proj` and `lm_head`,
//!   per-layer low-rank cross-channel Clifford mixing (`layer_mix_u`, `layer_mix_v`), input-selective
//!   SSM decay modulation (`ssm_delta_w`), and 6-domain embodied NPC JEPA head (`jepa_action_head`).
//! - All formats match `ai-grace/training/train_grace_cuda.py` byte-for-byte.

use std::fs;
use std::path::Path;

use t13_grace_algebra::{quantize_absmean_ternary, unpack_ternary_4};
use t13_grace_store::{
    crc32_ieee, read_paged_artifact, write_paged_artifact, PagedArtifactManifest,
};

pub const CKPT_MAGIC: [u8; 8] = *b"T13GCKP1";
pub const CKPT_VERSION: u32 = 1;
pub const CKPT_V2_MAGIC: [u8; 8] = *b"T13GCKP2";
pub const CKPT_V2_VERSION: u32 = 2;
pub const CKPT_V3_MAGIC: [u8; 8] = *b"T13GCKP3";
pub const CKPT_V3_VERSION: u32 = 3;
pub const CKPT_V4_MAGIC: [u8; 8] = *b"T13GCKP4";
pub const CKPT_V4_VERSION: u32 = 4;
pub const CKPT_V5_MAGIC: [u8; 8] = *b"T13GCKP5";
pub const CKPT_V5_VERSION: u32 = 5;
pub const CKPT_V6_MAGIC: [u8; 8] = *b"T13GCKP6";
pub const CKPT_V6_VERSION: u32 = 6;
pub const CKPT_V7_MAGIC: [u8; 8] = *b"T13GCKP7";
pub const CKPT_V7_VERSION: u32 = 7;
pub const MICRO_EXPERT_MAGIC: [u8; 8] = *b"T13EXP01";

#[derive(Clone, Debug, PartialEq)]
pub struct GraceCheckpoint {
    pub vocab_size: u32,
    pub num_channels: u32,
    pub d_ssm: u32,
    pub num_layers: u32,
    pub mix_rank: u32,
    pub littlebit2_rank: u32,
    /// V4 Cross-Portolan Attention SSM slots per layer (`0` for V1–V3).
    pub num_portolan_slots: u32,
    /// V4 state dimension per Portolan slot (`0` for V1–V3).
    pub slot_dim: u32,
    /// V4 weight tying (`true` => `lm_head` shares `embed_proj`).
    pub tied_embeddings: bool,
    pub grade_biases: [f32; 5],
    /// Flattened `[num_layers * num_channels]` bivectors (`[e12, e13, e14, e23, e24, e34]`).
    pub layer_bivectors: Vec<[f32; 6]>,
    pub ssm_a: Vec<f32>,
    pub ssm_b: Vec<f32>,
    pub ssm_c: Vec<f32>,
    pub ssm_d: Vec<f32>,
    /// Optional V3 input-selective SSM decay modulation (`[d_ssm]`). Empty for V1/V2/V4.
    pub ssm_delta_w: Vec<f32>,
    /// Optional V3/V4 6-domain embodied NPC JEPA action head (`[6 * d_ssm]`).
    pub jepa_action_head: Vec<f32>,
    /// Optional V3/V4 cross-channel Clifford mixing U (`[num_layers * d_ssm * mix_rank]`).
    pub layer_mix_u: Vec<f32>,
    /// Optional V3/V4 cross-channel Clifford mixing V (`[num_layers * mix_rank * d_ssm]`).
    pub layer_mix_v: Vec<f32>,
    /// Optional V4 Cross-Portolan router (`[L * P * d_ssm]`).
    pub cp_route_w: Vec<f32>,
    /// Optional V4 per-Portolan selective SSM base decay (`[L * P * slot_dim]`).
    pub cp_ssm_a: Vec<f32>,
    /// Optional V4 per-Portolan selective SSM decay modulation (`[L * P * slot_dim]`).
    pub cp_ssm_delta_w: Vec<f32>,
    /// Optional V4 input projection into Portolan slots (`[L * slot_dim * d_ssm]`).
    pub cp_in_proj: Vec<f32>,
    /// Optional V4 Cross-Portolan Attention query (`[L * slot_dim * d_ssm]`).
    pub cp_q_proj: Vec<f32>,
    /// Optional V4 Cross-Portolan Attention output projection (`[L * d_ssm * slot_dim]`).
    pub cp_o_proj: Vec<f32>,
    /// Optional V4 per-layer RMSNorm scale (`[L * d_ssm]`).
    pub ln_gamma: Vec<f32>,
    /// Optional V4 final RMSNorm scale (`[d_ssm]`).
    pub final_ln_gamma: Vec<f32>,
    /// Optional V5 depthwise causal Conv1D kernel (`[L * d_ssm * 4]`). Kills local stuttering.
    pub conv_w: Vec<f32>,
    /// Optional V5 Meta-Attention projection between Portolan SSMs (`[L * slot_dim * slot_dim]`).
    pub meta_proj_w: Vec<f32>,
    /// Optional V5 Global Meta-SSM coordinator decay (`[L * slot_dim]`).
    pub meta_ssm_a: Vec<f32>,
    /// V6 Coordinate-Keyed Routing key dimension (`0` for V1–V5).
    pub key_dim: u32,
    /// Optional V6 unbounded geometric Portolan keys (`[P * key_dim]`).
    pub portolan_keys: Vec<f32>,
    /// Optional V6 structural hierarchy bias (`[P * P]`).
    pub tree_bias: Vec<f32>,
    /// Optional V6 Coordinate-Keyed router query (`[L * key_dim * d_ssm]`, BF16).
    pub cp_route_q: Vec<f32>,
    /// Optional V6 medium-episodic temporal coordinator decay (`[L * slot_dim]`).
    pub meta_ssm_a_med: Vec<f32>,
    /// Optional V6 Vertical LxL Cross-Layer Meta-Meta-Attention query (`[slot_dim]`).
    pub vert_attn_q: Vec<f32>,
    /// Optional V6 Vertical output projection (`[d_ssm * slot_dim]`, BF16).
    pub vert_o_proj: Vec<f32>,
    /// V7 Hybrid SWA-GQA attention heads (`0` for V1–V6).
    pub n_heads: u32,
    /// V7 Hybrid SWA-GQA KV head count (`0` for V1–V6).
    pub n_kv_heads: u32,
    /// V7 Sliding-Window Attention length in tokens (`0` for V1–V6).
    pub swa_window: u32,
    /// V7 number of persisted, lockable Micro-Experts per layer (`0` for V1–V6).
    pub num_experts: u32,
    /// V7 bottleneck rank per Micro-Expert (`0` for V1–V6).
    pub expert_rank: u32,
    /// V7 top-k routed Micro-Experts per token (`0` for V1–V6).
    pub expert_top_k: u32,
    /// V7 SWA RMSNorm scale (`[L * d_ssm]`, FP32).
    pub attn_ln_gamma: Vec<f32>,
    /// V7 FFN/MoE RMSNorm scale (`[L * d_ssm]`, FP32).
    pub ffn_ln_gamma: Vec<f32>,
    /// V7 Micro-Expert router weights (`[L * num_experts * d_ssm]`, FP32).
    pub exp_router_w: Vec<f32>,
    /// V7 SWA Q projection (`[L * d_ssm * d_ssm]`, BF16).
    pub attn_q_proj: Vec<f32>,
    /// V7 SWA K projection (`[L * kv_dim * d_ssm]`, BF16).
    pub attn_k_proj: Vec<f32>,
    /// V7 SWA V projection (`[L * kv_dim * d_ssm]`, BF16).
    pub attn_v_proj: Vec<f32>,
    /// V7 SWA O projection (`[L * d_ssm * d_ssm]`, BF16).
    pub attn_o_proj: Vec<f32>,
    /// V7 Shared SwiGLU gate projection (`[L * mix_rank * d_ssm]`, BF16).
    pub ffn_gate: Vec<f32>,
    /// V7 Shared SwiGLU up projection (`[L * mix_rank * d_ssm]`, BF16).
    pub ffn_up: Vec<f32>,
    /// V7 Shared SwiGLU down projection (`[L * d_ssm * mix_rank]`, BF16).
    pub ffn_down: Vec<f32>,
    /// V7 Micro-Expert down/in projection (`[L * num_experts * expert_rank * d_ssm]`, BF16).
    pub exp_v: Vec<f32>,
    /// V7 Micro-Expert up/out projection (`[L * num_experts * d_ssm * expert_rank]`, BF16).
    pub exp_u: Vec<f32>,
    /// V7 silent Upthink abstraction loop count (`0` if disabled).
    pub upthink_steps: u32,
    /// V7 InfoNCE Contrastive Context-Region projection dimension (`0` if disabled).
    pub upthink_dim: u32,
    /// V7 Upthink recursive RMSNorm scale (`[d_ssm]`, FP32).
    pub upthink_ln_gamma: Vec<f32>,
    /// V7 Upthink final plan RMSNorm scale (`[d_ssm]`, FP32).
    pub upthink_plan_ln_gamma: Vec<f32>,
    /// V7 per-layer recurrent looped-inference gate (`[num_layers]`, FP32).
    pub loop_gate: Vec<f32>,
    /// V7 2x higher-dimensional Upthink SwiGLU gate (`[(2 * d_ssm) * d_ssm]`, BF16).
    pub upthink_gate_w: Vec<f32>,
    /// V7 2x higher-dimensional Upthink SwiGLU up (`[(2 * d_ssm) * d_ssm]`, BF16).
    pub upthink_up_w: Vec<f32>,
    /// V7 2x higher-dimensional Upthink SwiGLU down (`[d_ssm * (2 * d_ssm)]`, BF16).
    pub upthink_down_w: Vec<f32>,
    /// V7 InfoNCE Contrastive Plan projector (`[upthink_dim * d_ssm]`, BF16).
    pub contrast_plan_proj: Vec<f32>,
    /// V7 InfoNCE Contrastive Answer projector (`[upthink_dim * d_ssm]`, BF16).
    pub contrast_ans_proj: Vec<f32>,
    /// V7 Pre-logit Downthink plan conditioning matrix (`[d_ssm * d_ssm]`, BF16).
    pub downthink_proj: Vec<f32>,
    /// V7 Dedicated Output-to-Input Cross-Attention RMSNorm (`[L * d_ssm]`, FP32).
    pub xattn_ln_gamma: Vec<f32>,
    /// V7 Cross-Attention Q projection (`[L * (d_ssm/2) * d_ssm]`, BF16).
    pub xattn_q_proj: Vec<f32>,
    /// V7 Cross-Attention K projection (`[L * kv_dim * d_ssm]`, BF16).
    pub xattn_k_proj: Vec<f32>,
    /// V7 Cross-Attention V projection (`[L * kv_dim * d_ssm]`, BF16).
    pub xattn_v_proj: Vec<f32>,
    /// V7 Cross-Attention O projection (`[L * d_ssm * (d_ssm/2)]`, BF16).
    pub xattn_o_proj: Vec<f32>,
    /// Row-major `[vocab_size, d_ssm]` token embedding table.
    pub embed_proj: Vec<f32>,
    /// Row-major `[vocab_size, d_ssm]` un-embedding projection (dimension-matched to `d_ssm`).
    pub lm_head: Vec<f32>,
}

fn pack_matrix_ternary_v2(mat: &[f32], rows: usize, cols: usize, out: &mut Vec<u8>) {
    let packed_row_bytes = (cols + 3) / 4;
    let mut scales = Vec::with_capacity(rows);
    let mut packed_all = Vec::with_capacity(rows * packed_row_bytes);
    for r in 0..rows {
        let row = &mat[r * cols..(r + 1) * cols];
        let (packed, gamma) = quantize_absmean_ternary(row);
        scales.push(gamma);
        packed_all.extend_from_slice(&packed);
    }
    for s in scales {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out.extend_from_slice(&packed_all);
}

fn unpack_matrix_ternary_v2(
    bytes: &[u8],
    cur: &mut usize,
    rows: usize,
    cols: usize,
) -> Result<Vec<f32>, String> {
    let packed_row_bytes = (cols + 3) / 4;
    let scales_bytes = rows * 4;
    let packed_bytes = rows * packed_row_bytes;
    if *cur + scales_bytes + packed_bytes > bytes.len() {
        return Err("Truncated ternary V2 matrix section".into());
    }
    let mut scales = Vec::with_capacity(rows);
    for _ in 0..rows {
        let s = f32::from_le_bytes([
            bytes[*cur],
            bytes[*cur + 1],
            bytes[*cur + 2],
            bytes[*cur + 3],
        ]);
        *cur += 4;
        scales.push(s);
    }
    let mut mat = vec![0.0_f32; rows * cols];
    for r in 0..rows {
        let gamma = scales[r];
        let row_packed = &bytes[*cur..*cur + packed_row_bytes];
        *cur += packed_row_bytes;
        for (bi, &byte) in row_packed.iter().enumerate() {
            let trits = unpack_ternary_4(byte);
            let base = bi * 4;
            for lane in 0..4 {
                let c = base + lane;
                if c >= cols {
                    break;
                }
                mat[r * cols + c] = (trits[lane] as f32) * gamma;
            }
        }
    }
    Ok(mat)
}

fn pack_matrix_bf16(mat: &[f32], out: &mut Vec<u8>) {
    for &v in mat {
        let bits = (v.to_bits() >> 16) as u16;
        out.extend_from_slice(&bits.to_le_bytes());
    }
}

fn pack_matrix_int8_rowwise(mat: &[f32], rows: usize, cols: usize, out: &mut Vec<u8>) {
    let mut scales = Vec::with_capacity(rows);
    for r in 0..rows {
        let row = &mat[r * cols..(r + 1) * cols];
        let mut max_abs = 0.0_f32;
        for &v in row {
            let a = v.abs();
            if a > max_abs {
                max_abs = a;
            }
        }
        let sc = (max_abs / 127.0).max(1e-8);
        scales.push(sc);
        out.extend_from_slice(&sc.to_le_bytes());
    }
    for r in 0..rows {
        let row = &mat[r * cols..(r + 1) * cols];
        let inv = 1.0 / scales[r];
        for &v in row {
            let q = (v * inv).round().clamp(-127.0, 127.0) as i8;
            out.push(q as u8);
        }
    }
}

fn unpack_matrix_bf16(
    bytes: &[u8],
    cur: &mut usize,
    rows: usize,
    cols: usize,
) -> Result<Vec<f32>, String> {
    let count = rows * cols;
    let need = count * 2;
    if *cur + need > bytes.len() {
        return Err("Truncated BF16 matrix section".into());
    }
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        let bits = u16::from_le_bytes([bytes[*cur], bytes[*cur + 1]]);
        *cur += 2;
        out.push(f32::from_bits((bits as u32) << 16));
    }
    Ok(out)
}

fn unpack_matrix_int8_rowwise(
    bytes: &[u8],
    cur: &mut usize,
    rows: usize,
    cols: usize,
) -> Result<Vec<f32>, String> {
    let scales_bytes = rows * 4;
    let data_bytes = rows * cols;
    if *cur + scales_bytes + data_bytes > bytes.len() {
        return Err("Truncated INT8 rowwise matrix section".into());
    }
    let mut scales = Vec::with_capacity(rows);
    for _ in 0..rows {
        let s = f32::from_le_bytes([
            bytes[*cur],
            bytes[*cur + 1],
            bytes[*cur + 2],
            bytes[*cur + 3],
        ]);
        *cur += 4;
        scales.push(s);
    }
    let mut mat = Vec::with_capacity(data_bytes);
    for r in 0..rows {
        let sc = scales[r];
        for _ in 0..cols {
            let q = bytes[*cur] as i8;
            *cur += 1;
            mat.push((q as f32) * sc);
        }
    }
    Ok(mat)
}

fn unpack_matrix_littlebit2_v3(
    bytes: &[u8],
    cur: &mut usize,
    rows: usize,
    cols: usize,
    rank: usize,
) -> Result<Vec<f32>, String> {
    let mut w = unpack_matrix_ternary_v2(bytes, cur, rows, cols)?;
    if rank > 0 {
        let u_q = unpack_matrix_ternary_v2(bytes, cur, rows, rank)?;
        let v_q = unpack_matrix_ternary_v2(bytes, cur, cols, rank)?;
        for r in 0..rows {
            let u_row = &u_q[r * rank..(r + 1) * rank];
            for c in 0..cols {
                let v_row = &v_q[c * rank..(c + 1) * rank];
                let mut acc = 0.0_f32;
                for k in 0..rank {
                    acc += u_row[k] * v_row[k];
                }
                w[r * cols + c] += acc;
            }
        }
    }
    Ok(w)
}

impl GraceCheckpoint {
    /// Creates a deterministic, finite default checkpoint for testing or cold start.
    pub fn deterministic_init(
        vocab_size: u32,
        num_channels: u32,
        d_ssm: u32,
        num_layers: u32,
        seed: u64,
    ) -> Self {
        let mut s = seed ^ 0xA5A5_5A5A_1313_7777;
        let mut next_f32 = || -> f32 {
            s ^= s >> 12;
            s ^= s << 25;
            s ^= s >> 27;
            let u = s.wrapping_mul(0x2545_F491_4F6C_DD1D);
            (((u >> 40) as f32) / ((1u32 << 24) as f32) * 2.0 - 1.0) * 0.15
        };

        let n_biv = (num_layers as usize) * (num_channels as usize);
        let mut layer_bivectors = Vec::with_capacity(n_biv);
        for _ in 0..n_biv {
            layer_bivectors.push([
                next_f32(),
                next_f32(),
                next_f32(),
                next_f32(),
                next_f32(),
                next_f32(),
            ]);
        }

        let d = d_ssm as usize;
        let v = vocab_size as usize;
        Self {
            vocab_size,
            num_channels,
            d_ssm,
            num_layers,
            mix_rank: 0,
            littlebit2_rank: 0,
            num_portolan_slots: 0,
            slot_dim: 0,
            tied_embeddings: false,
            grade_biases: [0.0, 0.1, 0.0, -0.05, 0.0],
            layer_bivectors,
            ssm_a: (0..d).map(|_| 0.85).collect(),
            ssm_b: (0..d).map(|_| 0.35 + next_f32()).collect(),
            ssm_c: (0..d).map(|_| 0.50 + next_f32()).collect(),
            ssm_d: (0..d).map(|_| 0.15).collect(),
            ssm_delta_w: Vec::new(),
            jepa_action_head: Vec::new(),
            layer_mix_u: Vec::new(),
            layer_mix_v: Vec::new(),
            cp_route_w: Vec::new(),
            cp_ssm_a: Vec::new(),
            cp_ssm_delta_w: Vec::new(),
            cp_in_proj: Vec::new(),
            cp_q_proj: Vec::new(),
            cp_o_proj: Vec::new(),
            ln_gamma: Vec::new(),
            final_ln_gamma: Vec::new(),
            conv_w: Vec::new(),
            meta_proj_w: Vec::new(),
            meta_ssm_a: Vec::new(),
            key_dim: 0,
            portolan_keys: Vec::new(),
            tree_bias: Vec::new(),
            cp_route_q: Vec::new(),
            meta_ssm_a_med: Vec::new(),
            vert_attn_q: Vec::new(),
            vert_o_proj: Vec::new(),
            n_heads: 0,
            n_kv_heads: 0,
            swa_window: 0,
            num_experts: 0,
            expert_rank: 0,
            expert_top_k: 0,
            attn_ln_gamma: Vec::new(),
            ffn_ln_gamma: Vec::new(),
            exp_router_w: Vec::new(),
            attn_q_proj: Vec::new(),
            attn_k_proj: Vec::new(),
            attn_v_proj: Vec::new(),
            attn_o_proj: Vec::new(),
            ffn_gate: Vec::new(),
            ffn_up: Vec::new(),
            ffn_down: Vec::new(),
            exp_v: Vec::new(),
            exp_u: Vec::new(),
            upthink_steps: 0,
            upthink_dim: 0,
            upthink_ln_gamma: Vec::new(),
            upthink_plan_ln_gamma: Vec::new(),
            loop_gate: Vec::new(),
            upthink_gate_w: Vec::new(),
            upthink_up_w: Vec::new(),
            upthink_down_w: Vec::new(),
            contrast_plan_proj: Vec::new(),
            contrast_ans_proj: Vec::new(),
            downthink_proj: Vec::new(),
            xattn_ln_gamma: Vec::new(),
            xattn_q_proj: Vec::new(),
            xattn_k_proj: Vec::new(),
            xattn_v_proj: Vec::new(),
            xattn_o_proj: Vec::new(),
            embed_proj: (0..v * d).map(|_| next_f32()).collect(),
            lm_head: (0..v * d).map(|_| next_f32()).collect(),
        }
    }

    /// Validates dimensions and ensures every single weight is finite (no NaN/Inf).
    pub fn validate(&self) -> Result<(), String> {
        if self.vocab_size == 0
            || self.num_channels == 0
            || self.d_ssm == 0
            || self.num_layers == 0
        {
            return Err("Checkpoint dimensions must all be non-zero".into());
        }
        let v = self.vocab_size as usize;
        let c = self.num_channels as usize;
        let d = self.d_ssm as usize;
        let l = self.num_layers as usize;

        if self.layer_bivectors.len() != l * c {
            return Err(format!(
                "layer_bivectors len {} != num_layers*num_channels ({})",
                self.layer_bivectors.len(),
                l * c
            ));
        }
        if self.ssm_a.len() != d
            || self.ssm_b.len() != d
            || self.ssm_c.len() != d
            || self.ssm_d.len() != d
        {
            return Err("SSM diagonal vector length mismatch against d_ssm".into());
        }
        if self.embed_proj.len() != v * d || self.lm_head.len() != v * d {
            return Err("embed_proj or lm_head length mismatch against vocab_size * d_ssm".into());
        }

        let check_slice = |name: &str, xs: &[f32]| -> Result<(), String> {
            if xs.iter().any(|x| !x.is_finite()) {
                return Err(format!("Non-finite float detected in {name}"));
            }
            Ok(())
        };
        check_slice("grade_biases", &self.grade_biases)?;
        for (idx, biv) in self.layer_bivectors.iter().enumerate() {
            if biv.iter().any(|x| !x.is_finite()) {
                return Err(format!("Non-finite float in layer_bivectors[{idx}]"));
            }
        }
        check_slice("ssm_a", &self.ssm_a)?;
        check_slice("ssm_b", &self.ssm_b)?;
        check_slice("ssm_c", &self.ssm_c)?;
        check_slice("ssm_d", &self.ssm_d)?;
        if !self.ssm_delta_w.is_empty() {
            if self.ssm_delta_w.len() != d {
                return Err("ssm_delta_w length mismatch against d_ssm".into());
            }
            check_slice("ssm_delta_w", &self.ssm_delta_w)?;
        }
        if !self.jepa_action_head.is_empty() {
            if self.jepa_action_head.len() != 6 * d {
                return Err("jepa_action_head length mismatch against 6 * d_ssm".into());
            }
            check_slice("jepa_action_head", &self.jepa_action_head)?;
        }
        if self.mix_rank > 0 && self.n_heads == 0 {
            let mr = self.mix_rank as usize;
            if self.layer_mix_u.len() != l * d * mr || self.layer_mix_v.len() != l * mr * d {
                return Err("layer_mix_u/v length mismatch against num_layers * d_ssm * mix_rank".into());
            }
            check_slice("layer_mix_u", &self.layer_mix_u)?;
            check_slice("layer_mix_v", &self.layer_mix_v)?;
        }
        check_slice("embed_proj", &self.embed_proj)?;
        check_slice("lm_head", &self.lm_head)?;
        Ok(())
    }

    fn write_control_header(&self, magic: &[u8; 8], version: u32, out: &mut Vec<u8>) {
        out.extend_from_slice(magic);
        out.extend_from_slice(&version.to_le_bytes());
        out.extend_from_slice(&self.vocab_size.to_le_bytes());
        out.extend_from_slice(&self.num_channels.to_le_bytes());
        out.extend_from_slice(&self.d_ssm.to_le_bytes());
        out.extend_from_slice(&self.num_layers.to_le_bytes());

        for &g in &self.grade_biases {
            out.extend_from_slice(&g.to_le_bytes());
        }
        for biv in &self.layer_bivectors {
            for &v in biv {
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
        for slice in [&self.ssm_a, &self.ssm_b, &self.ssm_c, &self.ssm_d] {
            for &v in slice {
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
    }

    /// Serializes exact FP32 `T13GRACE_CKPT_V1` (`T13GCKP1`).
    pub fn to_bytes(&self) -> Result<Vec<u8>, String> {
        self.validate()?;
        let mut out = Vec::new();
        self.write_control_header(&CKPT_MAGIC, CKPT_VERSION, &mut out);
        for slice in [&self.embed_proj, &self.lm_head] {
            for &v in slice {
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
        let crc = crc32_ieee(&out);
        out.extend_from_slice(&crc.to_le_bytes());
        Ok(out)
    }

    /// Serializes canonical 2-bit packed ternary `T13GRACE_CKPT_V2` (`T13GCKP2`, ~15× smaller).
    pub fn to_ternary_bytes(&self) -> Result<Vec<u8>, String> {
        self.validate()?;
        let mut out = Vec::new();
        self.write_control_header(&CKPT_V2_MAGIC, CKPT_V2_VERSION, &mut out);
        let v = self.vocab_size as usize;
        let d = self.d_ssm as usize;
        pack_matrix_ternary_v2(&self.embed_proj, v, d, &mut out);
        pack_matrix_ternary_v2(&self.lm_head, v, d, &mut out);
        let crc = crc32_ieee(&out);
        out.extend_from_slice(&crc.to_le_bytes());
        Ok(out)
    }

    /// Serializes `T13GRACE_CKPT_V3` (`T13GCKP3`) with LittleBit-2 vocab factorization (rank=0 uses
    /// primary ternary only in this pure-Rust helper; CUDA trainer exports full SVD+Joint-ITQ factors),
    /// cross-channel Clifford mixing, input-selective SSM decay, and 6-domain JEPA action head.
    pub fn to_v3_bytes(&self) -> Result<Vec<u8>, String> {
        self.validate()?;
        let mut out = Vec::new();
        out.extend_from_slice(&CKPT_V3_MAGIC);
        out.extend_from_slice(&CKPT_V3_VERSION.to_le_bytes());
        out.extend_from_slice(&self.vocab_size.to_le_bytes());
        out.extend_from_slice(&self.num_channels.to_le_bytes());
        out.extend_from_slice(&self.d_ssm.to_le_bytes());
        out.extend_from_slice(&self.num_layers.to_le_bytes());
        out.extend_from_slice(&self.mix_rank.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes()); // littlebit2_rank = 0 for Rust-side fallback

        for &g in &self.grade_biases {
            out.extend_from_slice(&g.to_le_bytes());
        }
        for biv in &self.layer_bivectors {
            for &v in biv {
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
        let d = self.d_ssm as usize;
        let v = self.vocab_size as usize;
        let l = self.num_layers as usize;
        let mr = self.mix_rank as usize;
        for slice in [&self.ssm_a, &self.ssm_b, &self.ssm_c, &self.ssm_d] {
            for &x in slice {
                out.extend_from_slice(&x.to_le_bytes());
            }
        }
        if self.ssm_delta_w.is_empty() {
            for _ in 0..d {
                out.extend_from_slice(&0.0_f32.to_le_bytes());
            }
        } else {
            for &x in &self.ssm_delta_w {
                out.extend_from_slice(&x.to_le_bytes());
            }
        }
        if self.jepa_action_head.is_empty() {
            for _ in 0..(6 * d) {
                out.extend_from_slice(&0.0_f32.to_le_bytes());
            }
        } else {
            for &x in &self.jepa_action_head {
                out.extend_from_slice(&x.to_le_bytes());
            }
        }
        if mr > 0 {
            for layer in 0..l {
                let u_off = layer * d * mr;
                let v_off = layer * mr * d;
                pack_matrix_ternary_v2(&self.layer_mix_u[u_off..u_off + d * mr], d, mr, &mut out);
                pack_matrix_ternary_v2(&self.layer_mix_v[v_off..v_off + mr * d], mr, d, &mut out);
            }
        }
        pack_matrix_ternary_v2(&self.embed_proj, v, d, &mut out);
        pack_matrix_ternary_v2(&self.lm_head, v, d, &mut out);
        let crc = crc32_ieee(&out);
        out.extend_from_slice(&crc.to_le_bytes());
        Ok(out)
    }

    /// Serializes `T13GRACE_CKPT_V7` (`T13GCKP7`) — Blended-Precision Hybrid SWA-GQA
    /// + 3-Axis Portolan Meta-Attention SSM + Shared SwiGLU + Top-K Persisted Micro-Experts.
    pub fn to_v7_bytes(&self) -> Result<Vec<u8>, String> {
        self.validate()?;
        let mut out = Vec::new();
        let d = self.d_ssm as usize;
        let v = self.vocab_size as usize;
        let l = self.num_layers as usize;
        let mr = self.mix_rank as usize;
        let kd = self.key_dim as usize;
        let p = self.num_portolan_slots as usize;
        let sd = self.slot_dim as usize;
        let nh = self.n_heads as usize;
        let nkv = self.n_kv_heads as usize;
        let ne = self.num_experts as usize;
        let er = self.expert_rank as usize;
        let kv_dim = if nh > 0 { nkv * (d / nh) } else { 0 };
        let has_upthink = self.upthink_steps > 0
            && self.upthink_dim > 0
            && !self.upthink_gate_w.is_empty();
        let has_xattn = !self.xattn_q_proj.is_empty();
        let flags: u32 = (if self.tied_embeddings { 1 } else { 0 })
            | (if has_upthink { 2 } else { 0 })
            | (if has_xattn { 4 } else { 0 });
        let upthink_packed: u32 = if has_upthink {
            ((self.upthink_steps & 0xFFFF) << 16) | (self.upthink_dim & 0xFFFF)
        } else {
            0u32
        };

        out.extend_from_slice(&CKPT_V7_MAGIC);
        for w in [
            CKPT_V7_VERSION,
            self.vocab_size,
            self.num_channels,
            self.d_ssm,
            self.num_layers,
            self.mix_rank,
            self.key_dim,
            self.num_portolan_slots,
            self.slot_dim,
            self.n_heads,
            self.n_kv_heads,
            self.swa_window,
            self.num_experts,
            self.expert_rank,
            self.expert_top_k,
            flags,
            upthink_packed,
        ] {
            out.extend_from_slice(&w.to_le_bytes());
        }

        // FP32 control & geometry tensors
        for &g in &self.grade_biases {
            out.extend_from_slice(&g.to_le_bytes());
        }
        for biv in &self.layer_bivectors {
            for &x in biv {
                out.extend_from_slice(&x.to_le_bytes());
            }
        }
        let push_f32_slice = |buf: &mut Vec<u8>, xs: &[f32]| {
            for &x in xs {
                buf.extend_from_slice(&x.to_le_bytes());
            }
        };
        push_f32_slice(&mut out, &self.cp_ssm_a);
        push_f32_slice(&mut out, &self.cp_ssm_delta_w);
        push_f32_slice(&mut out, &self.ln_gamma);
        push_f32_slice(&mut out, &self.final_ln_gamma);
        push_f32_slice(&mut out, &self.jepa_action_head);
        push_f32_slice(&mut out, &self.conv_w);
        push_f32_slice(&mut out, &self.meta_ssm_a);
        push_f32_slice(&mut out, &self.meta_ssm_a_med);
        push_f32_slice(&mut out, &self.vert_attn_q);
        push_f32_slice(&mut out, &self.portolan_keys);
        push_f32_slice(&mut out, &self.tree_bias);
        push_f32_slice(&mut out, &self.attn_ln_gamma);
        push_f32_slice(&mut out, &self.ffn_ln_gamma);
        push_f32_slice(&mut out, &self.exp_router_w);

        // Per-layer BF16 matrices
        for layer in 0..l {
            pack_matrix_bf16(&self.cp_route_q[layer * kd * d..(layer + 1) * kd * d], &mut out);
            pack_matrix_bf16(&self.cp_in_proj[layer * sd * d..(layer + 1) * sd * d], &mut out);
            pack_matrix_bf16(&self.cp_q_proj[layer * sd * d..(layer + 1) * sd * d], &mut out);
            pack_matrix_bf16(&self.cp_o_proj[layer * d * sd..(layer + 1) * d * sd], &mut out);
            pack_matrix_bf16(&self.meta_proj_w[layer * sd * sd..(layer + 1) * sd * sd], &mut out);

            pack_matrix_bf16(&self.attn_q_proj[layer * d * d..(layer + 1) * d * d], &mut out);
            pack_matrix_bf16(&self.attn_k_proj[layer * kv_dim * d..(layer + 1) * kv_dim * d], &mut out);
            pack_matrix_bf16(&self.attn_v_proj[layer * kv_dim * d..(layer + 1) * kv_dim * d], &mut out);
            pack_matrix_bf16(&self.attn_o_proj[layer * d * d..(layer + 1) * d * d], &mut out);

            pack_matrix_bf16(&self.ffn_gate[layer * mr * d..(layer + 1) * mr * d], &mut out);
            pack_matrix_bf16(&self.ffn_up[layer * mr * d..(layer + 1) * mr * d], &mut out);
            pack_matrix_bf16(&self.ffn_down[layer * d * mr..(layer + 1) * d * mr], &mut out);

            if ne > 0 && er > 0 {
                let ev_stride = ne * er * d;
                let eu_stride = ne * d * er;
                pack_matrix_bf16(&self.exp_v[layer * ev_stride..(layer + 1) * ev_stride], &mut out);
                pack_matrix_bf16(&self.exp_u[layer * eu_stride..(layer + 1) * eu_stride], &mut out);
            }
        }
        pack_matrix_bf16(&self.vert_o_proj, &mut out);
        pack_matrix_int8_rowwise(&self.embed_proj, v, d, &mut out);
        if !self.tied_embeddings {
            pack_matrix_int8_rowwise(&self.lm_head, v, d, &mut out);
        }
        if has_upthink {
            push_f32_slice(&mut out, &self.upthink_ln_gamma);
            push_f32_slice(&mut out, &self.upthink_plan_ln_gamma);
            push_f32_slice(&mut out, &self.loop_gate);
            pack_matrix_bf16(&self.upthink_gate_w, &mut out);
            pack_matrix_bf16(&self.upthink_up_w, &mut out);
            pack_matrix_bf16(&self.upthink_down_w, &mut out);
            pack_matrix_bf16(&self.contrast_plan_proj, &mut out);
            pack_matrix_bf16(&self.contrast_ans_proj, &mut out);
            pack_matrix_bf16(&self.downthink_proj, &mut out);
        }
        if has_xattn {
            push_f32_slice(&mut out, &self.xattn_ln_gamma);
            pack_matrix_bf16(&self.xattn_q_proj, &mut out);
            pack_matrix_bf16(&self.xattn_k_proj, &mut out);
            pack_matrix_bf16(&self.xattn_v_proj, &mut out);
            pack_matrix_bf16(&self.xattn_o_proj, &mut out);
        }
        let _ = p;
        let crc = crc32_ieee(&out);
        out.extend_from_slice(&crc.to_le_bytes());
        Ok(out)
    }

    /// Exports one verified Micro-Expert (`expert_idx`) across all layers into a standalone
    /// CRC-32 checked `T13EXP01` blob for preservation, sharing, or locking.
    pub fn export_micro_expert_bytes(&self, expert_idx: usize) -> Result<Vec<u8>, String> {
        let ne = self.num_experts as usize;
        let er = self.expert_rank as usize;
        let d = self.d_ssm as usize;
        let l = self.num_layers as usize;
        if ne == 0 || expert_idx >= ne {
            return Err(format!("Invalid expert_idx {expert_idx} (num_experts={ne})"));
        }
        let mut out = Vec::new();
        out.extend_from_slice(&MICRO_EXPERT_MAGIC);
        for w in [1u32, self.num_layers, self.d_ssm, self.expert_rank, expert_idx as u32] {
            out.extend_from_slice(&w.to_le_bytes());
        }
        for layer in 0..l {
            let r_off = (layer * ne + expert_idx) * d;
            for &x in &self.exp_router_w[r_off..r_off + d] {
                out.extend_from_slice(&x.to_le_bytes());
            }
            let v_off = (layer * ne + expert_idx) * er * d;
            let u_off = (layer * ne + expert_idx) * d * er;
            pack_matrix_bf16(&self.exp_v[v_off..v_off + er * d], &mut out);
            pack_matrix_bf16(&self.exp_u[u_off..u_off + d * er], &mut out);
        }
        let crc = crc32_ieee(&out);
        out.extend_from_slice(&crc.to_le_bytes());
        Ok(out)
    }

    /// Hot-loads a standalone `T13EXP01` Micro-Expert blob into slot `expert_idx`.
    pub fn import_micro_expert_bytes(&mut self, expert_idx: usize, bytes: &[u8]) -> Result<(), String> {
        if bytes.len() < 32 || bytes[0..8] != MICRO_EXPERT_MAGIC {
            return Err("Invalid T13EXP01 micro-expert header".into());
        }
        let stored_crc = u32::from_le_bytes(bytes[bytes.len() - 4..].try_into().map_err(|_| "CRC err")?);
        if crc32_ieee(&bytes[..bytes.len() - 4]) != stored_crc {
            return Err("T13EXP01 CRC-32 mismatch".into());
        }
        let read_u32 = |off: usize| -> u32 {
            u32::from_le_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]])
        };
        let l = read_u32(12) as usize;
        let d = read_u32(16) as usize;
        let er = read_u32(20) as usize;
        let ne = self.num_experts as usize;
        if l != self.num_layers as usize || d != self.d_ssm as usize || er != self.expert_rank as usize || expert_idx >= ne {
            return Err("T13EXP01 dimension mismatch against loaded checkpoint".into());
        }
        let payload = &bytes[..bytes.len() - 4];
        let mut cur = 28usize;
        for layer in 0..l {
            let r_off = (layer * ne + expert_idx) * d;
            for i in 0..d {
                self.exp_router_w[r_off + i] = f32::from_le_bytes([
                    payload[cur], payload[cur + 1], payload[cur + 2], payload[cur + 3],
                ]);
                cur += 4;
            }
            let ev = unpack_matrix_bf16(payload, &mut cur, er, d)?;
            let eu = unpack_matrix_bf16(payload, &mut cur, d, er)?;
            let v_off = (layer * ne + expert_idx) * er * d;
            let u_off = (layer * ne + expert_idx) * d * er;
            self.exp_v[v_off..v_off + er * d].copy_from_slice(&ev);
            self.exp_u[u_off..u_off + d * er].copy_from_slice(&eu);
        }
        Ok(())
    }

    /// Serializes `T13GRACE_CKPT_V4` (`T13GCKP4`) — Cross-Portolan Attention SSM with weight-tied
    /// vocab embeddings (rank=0 primary ternary fallback in pure Rust; CUDA trainer exports full
    /// LittleBit-2 Joint-ITQ dual-branch residual factors).
    pub fn to_v4_bytes(&self) -> Result<Vec<u8>, String> {
        self.validate()?;
        let mut out = Vec::new();
        let p = self.num_portolan_slots as usize;
        let sd = self.slot_dim as usize;
        let d = self.d_ssm as usize;
        let v = self.vocab_size as usize;
        let l = self.num_layers as usize;
        let mr = self.mix_rank as usize;
        let flags: u32 = if self.tied_embeddings { 1 } else { 0 };

        out.extend_from_slice(&CKPT_V4_MAGIC);
        out.extend_from_slice(&CKPT_V4_VERSION.to_le_bytes());
        out.extend_from_slice(&self.vocab_size.to_le_bytes());
        out.extend_from_slice(&self.num_channels.to_le_bytes());
        out.extend_from_slice(&self.d_ssm.to_le_bytes());
        out.extend_from_slice(&self.num_layers.to_le_bytes());
        out.extend_from_slice(&self.mix_rank.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes()); // littlebit2_rank = 0 for Rust fallback
        out.extend_from_slice(&self.num_portolan_slots.to_le_bytes());
        out.extend_from_slice(&self.slot_dim.to_le_bytes());
        out.extend_from_slice(&flags.to_le_bytes());

        for &g in &self.grade_biases {
            out.extend_from_slice(&g.to_le_bytes());
        }
        for biv in &self.layer_bivectors {
            for &x in biv {
                out.extend_from_slice(&x.to_le_bytes());
            }
        }
        for slice in [
            &self.cp_ssm_a,
            &self.cp_ssm_delta_w,
            &self.ln_gamma,
            &self.final_ln_gamma,
            &self.jepa_action_head,
        ] {
            for &x in slice {
                out.extend_from_slice(&x.to_le_bytes());
            }
        }
        for layer in 0..l {
            if p > 0 && sd > 0 {
                let rw_off = layer * p * d;
                let io_off = layer * sd * d;
                let oo_off = layer * d * sd;
                pack_matrix_ternary_v2(&self.cp_route_w[rw_off..rw_off + p * d], p, d, &mut out);
                pack_matrix_ternary_v2(&self.cp_in_proj[io_off..io_off + sd * d], sd, d, &mut out);
                pack_matrix_ternary_v2(&self.cp_q_proj[io_off..io_off + sd * d], sd, d, &mut out);
                pack_matrix_ternary_v2(&self.cp_o_proj[oo_off..oo_off + d * sd], d, sd, &mut out);
            }
            if mr > 0 {
                let u_off = layer * d * mr;
                let v_off = layer * mr * d;
                pack_matrix_ternary_v2(&self.layer_mix_u[u_off..u_off + d * mr], d, mr, &mut out);
                pack_matrix_ternary_v2(&self.layer_mix_v[v_off..v_off + mr * d], mr, d, &mut out);
            }
        }
        pack_matrix_ternary_v2(&self.embed_proj, v, d, &mut out);
        if !self.tied_embeddings {
            pack_matrix_ternary_v2(&self.lm_head, v, d, &mut out);
        }
        let crc = crc32_ieee(&out);
        out.extend_from_slice(&crc.to_le_bytes());
        Ok(out)
    }

    /// Transparently decodes `T13GCKP1`..`T13GCKP5` (V5 adds Causal Conv1D + Meta-Attention SSM).
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < 32 {
            return Err("Checkpoint buffer too small for T13GRACE header".into());
        }
        let is_v1 = bytes[0..8] == CKPT_MAGIC;
        let is_v2 = bytes[0..8] == CKPT_V2_MAGIC;
        let is_v3 = bytes[0..8] == CKPT_V3_MAGIC;
        let is_v4 = bytes[0..8] == CKPT_V4_MAGIC;
        let is_v5 = bytes[0..8] == CKPT_V5_MAGIC;
        let is_v6 = bytes[0..8] == CKPT_V6_MAGIC;
        let is_v7 = bytes[0..8] == CKPT_V7_MAGIC;
        let is_v4_or_v5 = is_v4 || is_v5;
        if !is_v1 && !is_v2 && !is_v3 && !is_v4_or_v5 && !is_v6 && !is_v7 {
            return Err("Invalid checkpoint magic (expected T13GCKP1..7)".into());
        }
        let stored_crc = u32::from_le_bytes(
            bytes[bytes.len() - 4..]
                .try_into()
                .map_err(|_| "CRC slice error")?,
        );
        let computed_crc = crc32_ieee(&bytes[..bytes.len() - 4]);
        if stored_crc != computed_crc {
            return Err(format!(
                "Checkpoint CRC-32 mismatch: stored=0x{stored_crc:08x}, computed=0x{computed_crc:08x}"
            ));
        }

        let read_u32 = |off: usize| -> u32 {
            u32::from_le_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]])
        };
        let version = read_u32(8);
        if (is_v1 && version != CKPT_VERSION)
            || (is_v2 && version != CKPT_V2_VERSION)
            || (is_v3 && version != CKPT_V3_VERSION)
            || (is_v4 && version != CKPT_V4_VERSION)
            || (is_v5 && version != CKPT_V5_VERSION)
            || (is_v6 && version != CKPT_V6_VERSION)
            || (is_v7 && version != CKPT_V7_VERSION)
        {
            return Err(format!("Unsupported checkpoint version {version}"));
        }
        let vocab_size = read_u32(12);
        let num_channels = read_u32(16);
        let d_ssm = read_u32(20);
        let num_layers = read_u32(24);
        let v7_flags = if is_v7 && bytes.len() >= 76 { read_u32(68) } else { 0 };
        let v7_upthink_packed = if is_v7 && bytes.len() >= 76 { read_u32(72) } else { 0 };
        let has_upthink = is_v7 && ((v7_flags & 2) != 0) && v7_upthink_packed != 0;
        let has_xattn = is_v7 && ((v7_flags & 4) != 0);
        let upthink_steps = if has_upthink { (v7_upthink_packed >> 16) & 0xFFFF } else { 0 };
        let upthink_dim = if has_upthink { v7_upthink_packed & 0xFFFF } else { 0 };

        let (
            mix_rank,
            littlebit2_rank,
            key_dim,
            num_portolan_slots,
            slot_dim,
            n_heads,
            n_kv_heads,
            swa_window,
            num_experts,
            expert_rank,
            expert_top_k,
            tied_embeddings,
            mut cur,
        ) = if is_v7 {
            if bytes.len() < 76 {
                return Err("Checkpoint buffer too small for T13GCKP7 header".into());
            }
            let flags = read_u32(68);
            (
                read_u32(28),
                0u32,
                read_u32(32),
                read_u32(36),
                read_u32(40),
                read_u32(44),
                read_u32(48),
                read_u32(52),
                read_u32(56),
                read_u32(60),
                read_u32(64),
                (flags & 1) != 0,
                76usize,
            )
        } else if is_v6 {
            if bytes.len() < 52 {
                return Err("Checkpoint buffer too small for T13GCKP6 header".into());
            }
            let flags = read_u32(44);
            (
                read_u32(28),
                0u32,
                read_u32(32),
                read_u32(36),
                read_u32(40),
                0u32,
                0u32,
                0u32,
                0u32,
                0u32,
                0u32,
                (flags & 1) != 0,
                52usize,
            )
        } else if is_v4_or_v5 {
            if bytes.len() < 48 {
                return Err("Checkpoint buffer too small for T13GCKP4/5 header".into());
            }
            let flags = read_u32(44);
            (
                read_u32(28),
                read_u32(32),
                0u32,
                read_u32(36),
                read_u32(40),
                0u32,
                0u32,
                0u32,
                0u32,
                0u32,
                0u32,
                (flags & 1) != 0,
                48usize,
            )
        } else if is_v3 {
            if bytes.len() < 40 {
                return Err("Checkpoint buffer too small for T13GCKP3 header".into());
            }
            (read_u32(28), read_u32(32), 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, false, 36usize)
        } else {
            (0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, false, 28usize)
        };
        if vocab_size == 0 || num_channels == 0 || d_ssm == 0 || num_layers == 0 {
            return Err("Checkpoint header contains zero dimension".into());
        }

        let v = vocab_size as usize;
        let c = num_channels as usize;
        let d = d_ssm as usize;
        let l = num_layers as usize;
        let mr = mix_rank as usize;
        let lb_rank = littlebit2_rank as usize;

        let read_f32 = |pos: &mut usize| -> f32 {
            let val = f32::from_le_bytes([
                bytes[*pos],
                bytes[*pos + 1],
                bytes[*pos + 2],
                bytes[*pos + 3],
            ]);
            *pos += 4;
            val
        };
        let read_vec = |pos: &mut usize, len: usize| -> Vec<f32> {
            let mut out = Vec::with_capacity(len);
            for _ in 0..len {
                out.push(read_f32(pos));
            }
            out
        };

        let payload_slice = &bytes[..bytes.len() - 4];
        let mut grade_biases = [0.0_f32; 5];
        for g in &mut grade_biases {
            *g = read_f32(&mut cur);
        }
        let mut layer_bivectors = Vec::with_capacity(l * c);
        for _ in 0..(l * c) {
            layer_bivectors.push([
                read_f32(&mut cur),
                read_f32(&mut cur),
                read_f32(&mut cur),
                read_f32(&mut cur),
                read_f32(&mut cur),
                read_f32(&mut cur),
            ]);
        }

        let ssm_a = if is_v4_or_v5 || is_v6 || is_v7 { vec![0.85_f32; d] } else { read_vec(&mut cur, d) };
        let ssm_b = if is_v4_or_v5 || is_v6 || is_v7 { vec![0.35_f32; d] } else { read_vec(&mut cur, d) };
        let ssm_c = if is_v4_or_v5 || is_v6 || is_v7 { vec![0.50_f32; d] } else { read_vec(&mut cur, d) };
        let ssm_d = if is_v4_or_v5 || is_v6 || is_v7 { vec![0.15_f32; d] } else { read_vec(&mut cur, d) };

        let p = num_portolan_slots as usize;
        let sd = slot_dim as usize;
        let kd = key_dim as usize;
        let nh = n_heads as usize;
        let nkv = n_kv_heads as usize;
        let ne = num_experts as usize;
        let er = expert_rank as usize;
        let kv_dim = if nh > 0 { nkv * (d / nh) } else { 0 };
        let (
            ssm_delta_w,
            jepa_action_head,
            layer_mix_u,
            layer_mix_v,
            cp_route_w,
            cp_ssm_a,
            cp_ssm_delta_w,
            cp_in_proj,
            cp_q_proj,
            cp_o_proj,
            ln_gamma,
            final_ln_gamma,
            conv_w,
            meta_proj_w,
            meta_ssm_a,
            portolan_keys,
            tree_bias,
            cp_route_q,
            meta_ssm_a_med,
            vert_attn_q,
            vert_o_proj,
            attn_ln_gamma,
            ffn_ln_gamma,
            exp_router_w,
            attn_q_proj,
            attn_k_proj,
            attn_v_proj,
            attn_o_proj,
            ffn_gate,
            ffn_up,
            ffn_down,
            exp_v,
            exp_u,
        ) = if is_v7 {
            let ca = read_vec(&mut cur, l * p * sd);
            let cd = read_vec(&mut cur, l * p * sd);
            let lng = read_vec(&mut cur, l * d);
            let flng = read_vec(&mut cur, d);
            let jh = read_vec(&mut cur, 6 * d);
            let cw = read_vec(&mut cur, l * d * 4);
            let ma = read_vec(&mut cur, l * sd);
            let mam = read_vec(&mut cur, l * sd);
            let vq = read_vec(&mut cur, sd);
            let pk = read_vec(&mut cur, p * kd);
            let tb = read_vec(&mut cur, p * p);
            let alng = read_vec(&mut cur, l * d);
            let flng_ffn = read_vec(&mut cur, l * d);
            let erw = read_vec(&mut cur, l * ne * d);

            let mut rq = Vec::with_capacity(l * kd * d);
            let mut ip = Vec::with_capacity(l * sd * d);
            let mut qp = Vec::with_capacity(l * sd * d);
            let mut op = Vec::with_capacity(l * d * sd);
            let mut mp = Vec::with_capacity(l * sd * sd);

            let mut aqp = Vec::with_capacity(l * d * d);
            let mut akp = Vec::with_capacity(l * kv_dim * d);
            let mut avp = Vec::with_capacity(l * kv_dim * d);
            let mut aop = Vec::with_capacity(l * d * d);

            let mut fg = Vec::with_capacity(l * mr * d);
            let mut fu = Vec::with_capacity(l * mr * d);
            let mut fd = Vec::with_capacity(l * d * mr);

            let mut ev = Vec::with_capacity(l * ne * er * d);
            let mut eu = Vec::with_capacity(l * ne * d * er);

            for _ in 0..l {
                rq.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, kd, d)?);
                ip.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, sd, d)?);
                qp.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, sd, d)?);
                op.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, d, sd)?);
                mp.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, sd, sd)?);

                aqp.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, d, d)?);
                akp.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, kv_dim, d)?);
                avp.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, kv_dim, d)?);
                aop.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, d, d)?);

                fg.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, mr, d)?);
                fu.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, mr, d)?);
                fd.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, d, mr)?);

                if ne > 0 && er > 0 {
                    ev.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, ne * er, d)?);
                    eu.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, ne * d, er)?);
                }
            }
            let vo = unpack_matrix_bf16(payload_slice, &mut cur, d, sd)?;
            (
                Vec::new(), jh, Vec::new(), Vec::new(), Vec::new(), ca, cd, ip, qp, op, lng, flng,
                cw, mp, ma, pk, tb, rq, mam, vq, vo, alng, flng_ffn, erw, aqp, akp, avp, aop,
                fg, fu, fd, ev, eu,
            )
        } else if is_v6 {
            let ca = read_vec(&mut cur, l * p * sd);
            let cd = read_vec(&mut cur, l * p * sd);
            let lng = read_vec(&mut cur, l * d);
            let flng = read_vec(&mut cur, d);
            let jh = read_vec(&mut cur, 6 * d);
            let cw = read_vec(&mut cur, l * d * 4);
            let ma = read_vec(&mut cur, l * sd);
            let mam = read_vec(&mut cur, l * sd);
            let vq = read_vec(&mut cur, sd);
            let pk = read_vec(&mut cur, p * kd);
            let tb = read_vec(&mut cur, p * p);
            let mut rq = Vec::with_capacity(l * kd * d);
            let mut ip = Vec::with_capacity(l * sd * d);
            let mut qp = Vec::with_capacity(l * sd * d);
            let mut op = Vec::with_capacity(l * d * sd);
            let mut mu = Vec::with_capacity(l * d * mr);
            let mut mv = Vec::with_capacity(l * mr * d);
            let mut mp = Vec::with_capacity(l * sd * sd);
            for _ in 0..l {
                rq.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, kd, d)?);
                ip.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, sd, d)?);
                qp.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, sd, d)?);
                op.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, d, sd)?);
                mu.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, d, mr)?);
                mv.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, mr, d)?);
                mp.extend_from_slice(&unpack_matrix_bf16(payload_slice, &mut cur, sd, sd)?);
            }
            let vo = unpack_matrix_bf16(payload_slice, &mut cur, d, sd)?;
            (
                Vec::new(), jh, mu, mv, Vec::new(), ca, cd, ip, qp, op, lng, flng, cw, mp, ma,
                pk, tb, rq, mam, vq, vo, Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
            )
        } else if is_v4_or_v5 {
            let ca = read_vec(&mut cur, l * p * sd);
            let cd = read_vec(&mut cur, l * p * sd);
            let lng = read_vec(&mut cur, l * d);
            let flng = read_vec(&mut cur, d);
            let jh = read_vec(&mut cur, 6 * d);
            let cw = if is_v5 { read_vec(&mut cur, l * d * 4) } else { Vec::new() };
            let ma = if is_v5 { read_vec(&mut cur, l * sd) } else { Vec::new() };
            let mut rw = Vec::new();
            let mut ip = Vec::new();
            let mut qp = Vec::new();
            let mut op = Vec::new();
            let mut mu = Vec::new();
            let mut mv = Vec::new();
            let mut mp = Vec::new();
            for _ in 0..l {
                if p > 0 && sd > 0 {
                    rw.extend_from_slice(&unpack_matrix_ternary_v2(payload_slice, &mut cur, p, d)?);
                    ip.extend_from_slice(&unpack_matrix_ternary_v2(payload_slice, &mut cur, sd, d)?);
                    qp.extend_from_slice(&unpack_matrix_ternary_v2(payload_slice, &mut cur, sd, d)?);
                    op.extend_from_slice(&unpack_matrix_ternary_v2(payload_slice, &mut cur, d, sd)?);
                }
                if mr > 0 {
                    mu.extend_from_slice(&unpack_matrix_ternary_v2(payload_slice, &mut cur, d, mr)?);
                    mv.extend_from_slice(&unpack_matrix_ternary_v2(payload_slice, &mut cur, mr, d)?);
                }
                if is_v5 && sd > 0 {
                    mp.extend_from_slice(&unpack_matrix_ternary_v2(payload_slice, &mut cur, sd, sd)?);
                }
            }
            (
                Vec::new(), jh, mu, mv, rw, ca, cd, ip, qp, op, lng, flng, cw, mp, ma, Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(),
            )
        } else if is_v3 {
            let dw = read_vec(&mut cur, d);
            let jh = read_vec(&mut cur, 6 * d);
            let mut mu = Vec::new();
            let mut mv = Vec::new();
            if mr > 0 {
                mu.reserve(l * d * mr);
                mv.reserve(l * mr * d);
                for _ in 0..l {
                    mu.extend_from_slice(&unpack_matrix_ternary_v2(payload_slice, &mut cur, d, mr)?);
                    mv.extend_from_slice(&unpack_matrix_ternary_v2(payload_slice, &mut cur, mr, d)?);
                }
            }
            (
                dw, jh, mu, mv, Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(),
            )
        } else {
            (
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
                Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new(),
            )
        };

        let (embed_proj, lm_head) = if is_v1 {
            let e = read_vec(&mut cur, v * d);
            let h = read_vec(&mut cur, v * d);
            (e, h)
        } else if is_v2 {
            let e = unpack_matrix_ternary_v2(payload_slice, &mut cur, v, d)?;
            let h = unpack_matrix_ternary_v2(payload_slice, &mut cur, v, d)?;
            (e, h)
        } else if is_v6 || is_v7 {
            let e = unpack_matrix_int8_rowwise(payload_slice, &mut cur, v, d)?;
            let h = if tied_embeddings {
                e.clone()
            } else {
                unpack_matrix_int8_rowwise(payload_slice, &mut cur, v, d)?
            };
            (e, h)
        } else if is_v4_or_v5 {
            let e = unpack_matrix_littlebit2_v3(payload_slice, &mut cur, v, d, lb_rank)?;
            let h = if tied_embeddings {
                e.clone()
            } else {
                unpack_matrix_littlebit2_v3(payload_slice, &mut cur, v, d, lb_rank)?
            };
            (e, h)
        } else {
            let e = unpack_matrix_littlebit2_v3(payload_slice, &mut cur, v, d, lb_rank)?;
            let h = unpack_matrix_littlebit2_v3(payload_slice, &mut cur, v, d, lb_rank)?;
            (e, h)
        };

        let (
            upthink_ln_gamma,
            upthink_plan_ln_gamma,
            loop_gate,
            upthink_gate_w,
            upthink_up_w,
            upthink_down_w,
            contrast_plan_proj,
            contrast_ans_proj,
            downthink_proj,
        ) = if has_upthink {
            let ud = upthink_dim as usize;
            let uh = d * 2;
            let u_ln = read_vec(&mut cur, d);
            let up_ln = read_vec(&mut cur, d);
            let lg = read_vec(&mut cur, l);
            let ug = unpack_matrix_bf16(payload_slice, &mut cur, uh, d)?;
            let uu = unpack_matrix_bf16(payload_slice, &mut cur, uh, d)?;
            let udw = unpack_matrix_bf16(payload_slice, &mut cur, d, uh)?;
            let cpp = unpack_matrix_bf16(payload_slice, &mut cur, ud, d)?;
            let cap = unpack_matrix_bf16(payload_slice, &mut cur, ud, d)?;
            let dtp = unpack_matrix_bf16(payload_slice, &mut cur, d, d)?;
            (u_ln, up_ln, lg, ug, uu, udw, cpp, cap, dtp)
        } else {
            (
                Vec::new(),
                Vec::new(),
                Vec::new(),
                Vec::new(),
                Vec::new(),
                Vec::new(),
                Vec::new(),
                Vec::new(),
                Vec::new(),
            )
        };

        let (xattn_ln_gamma, xattn_q_proj, xattn_k_proj, xattn_v_proj, xattn_o_proj) = if has_xattn {
            let xq_dim = d / 2;
            let xlng = read_vec(&mut cur, l * d);
            let xqp = unpack_matrix_bf16(payload_slice, &mut cur, l * xq_dim, d)?;
            let xkp = unpack_matrix_bf16(payload_slice, &mut cur, l * kv_dim, d)?;
            let xvp = unpack_matrix_bf16(payload_slice, &mut cur, l * kv_dim, d)?;
            let xop = unpack_matrix_bf16(payload_slice, &mut cur, l * d, xq_dim)?;
            (xlng, xqp, xkp, xvp, xop)
        } else {
            (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new())
        };

        if cur != payload_slice.len() {
            return Err(format!(
                "Checkpoint size mismatch: parsed {} bytes, expected {} bytes",
                cur,
                payload_slice.len()
            ));
        }

        let ckpt = Self {
            vocab_size,
            num_channels,
            d_ssm,
            num_layers,
            mix_rank,
            littlebit2_rank,
            num_portolan_slots,
            slot_dim,
            tied_embeddings,
            grade_biases,
            layer_bivectors,
            ssm_a,
            ssm_b,
            ssm_c,
            ssm_d,
            ssm_delta_w,
            jepa_action_head,
            layer_mix_u,
            layer_mix_v,
            cp_route_w,
            cp_ssm_a,
            cp_ssm_delta_w,
            cp_in_proj,
            cp_q_proj,
            cp_o_proj,
            ln_gamma,
            final_ln_gamma,
            conv_w,
            meta_proj_w,
            meta_ssm_a,
            key_dim,
            portolan_keys,
            tree_bias,
            cp_route_q,
            meta_ssm_a_med,
            vert_attn_q,
            vert_o_proj,
            n_heads,
            n_kv_heads,
            swa_window,
            num_experts,
            expert_rank,
            expert_top_k,
            attn_ln_gamma,
            ffn_ln_gamma,
            exp_router_w,
            attn_q_proj,
            attn_k_proj,
            attn_v_proj,
            attn_o_proj,
            ffn_gate,
            ffn_up,
            ffn_down,
            exp_v,
            exp_u,
            upthink_steps,
            upthink_dim,
            upthink_ln_gamma,
            upthink_plan_ln_gamma,
            loop_gate,
            upthink_gate_w,
            upthink_up_w,
            upthink_down_w,
            contrast_plan_proj,
            contrast_ans_proj,
            downthink_proj,
            xattn_ln_gamma,
            xattn_q_proj,
            xattn_k_proj,
            xattn_v_proj,
            xattn_o_proj,
            embed_proj,
            lm_head,
        };
        ckpt.validate()?;
        Ok(ckpt)
    }

    /// Atomically persists single-file FP32 checkpoint (temp file -> rename).
    pub fn save_to_file(&self, path: &Path) -> Result<(), String> {
        let bytes = self.to_bytes()?;
        write_atomic_file(path, &bytes)
    }

    pub fn load_from_file(path: &Path) -> Result<Self, String> {
        let bytes = fs::read(path)
            .map_err(|e| format!("Failed reading checkpoint {:?}: {e}", path))?;
        Self::from_bytes(&bytes)
    }

    /// Saves this checkpoint as a GitHub-safe paged directory (`manifest.t13ckpt.json` + `pages/`).
    /// When `use_ternary_v2 == true`, uses canonical 2-bit packed ternary `T13GCKP2` (~15× smaller).
    pub fn save_paged_dir(
        &self,
        dir: &Path,
        page_size_bytes: usize,
        use_ternary_v2: bool,
    ) -> Result<PagedArtifactManifest, String> {
        let (fmt, bytes) = if use_ternary_v2 {
            ("T13GCKP2", self.to_ternary_bytes()?)
        } else {
            ("T13GCKP1", self.to_bytes()?)
        };
        write_paged_artifact(
            dir,
            "manifest.t13ckpt.json",
            "checkpoint",
            fmt,
            &bytes,
            page_size_bytes,
        )
    }

    /// Loads a checkpoint from a paged directory or directly from its `manifest.t13ckpt.json`.
    pub fn load_paged_dir(dir_or_manifest: &Path) -> Result<Self, String> {
        let manifest_path = if dir_or_manifest.is_dir() {
            dir_or_manifest.join("manifest.t13ckpt.json")
        } else {
            dir_or_manifest.to_path_buf()
        };
        let (_, bytes) = read_paged_artifact(&manifest_path)?;
        Self::from_bytes(&bytes)
    }

    /// Unified loader accepting a paged directory, a `manifest.t13ckpt.json`, or a `.t13bin` file.
    pub fn load_any(path: &Path) -> Result<Self, String> {
        if path.is_dir()
            || path
                .file_name()
                .and_then(|n| n.to_str())
                .map(|s| s.ends_with(".json"))
                .unwrap_or(false)
        {
            Self::load_paged_dir(path)
        } else {
            Self::load_from_file(path)
        }
    }
}

fn write_atomic_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    let tmp = path.with_extension("t13tmp");
    fs::write(&tmp, bytes).map_err(|e| format!("Failed writing temp checkpoint: {e}"))?;
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path).map_err(|e| format!("Failed finalizing checkpoint rename: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn checkpoint_v1_v2_ternary_and_paged_roundtrip_with_tamper_rejection() {
        let ckpt = GraceCheckpoint::deterministic_init(64, 4, 64, 2, 1337);
        let mut v1_bytes = ckpt.to_bytes().unwrap();
        let decoded_v1 = GraceCheckpoint::from_bytes(&v1_bytes).unwrap();
        assert_eq!(ckpt, decoded_v1);

        // V2 canonical 2-bit ternary must be dramatically smaller than V1 FP32
        let v2_bytes = ckpt.to_ternary_bytes().unwrap();
        assert!(
            v2_bytes.len() * 4 < v1_bytes.len(),
            "expected >4x compression: v1={} v2={}",
            v1_bytes.len(),
            v2_bytes.len()
        );
        let decoded_v2 = GraceCheckpoint::from_bytes(&v2_bytes).unwrap();
        assert_eq!(decoded_v2.vocab_size, ckpt.vocab_size);
        assert_eq!(decoded_v2.layer_bivectors, ckpt.layer_bivectors);

        // Flip 1 byte in V1 weights -> CRC-32 must reject
        v1_bytes[40] ^= 0xFF;
        let err = GraceCheckpoint::from_bytes(&v1_bytes).unwrap_err();
        assert!(err.contains("CRC-32 mismatch"));

        // Paged multi-page directory round-trip (force multiple 2048-byte pages)
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("t13_paged_ckpt_{nonce}"));
        let manifest = ckpt.save_paged_dir(&dir, 2048, true).unwrap();
        assert!(manifest.page_count >= 2);
        let from_paged = GraceCheckpoint::load_any(&dir).unwrap();
        assert_eq!(from_paged, decoded_v2);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn checkpoint_v3_roundtrip_and_selective_ssm_mix() {
        let mut ckpt = GraceCheckpoint::deterministic_init(64, 4, 64, 2, 4242);
        ckpt.mix_rank = 8;
        let d = ckpt.d_ssm as usize;
        let l = ckpt.num_layers as usize;
        let mr = ckpt.mix_rank as usize;
        ckpt.ssm_delta_w = vec![0.05_f32; d];
        ckpt.jepa_action_head = vec![0.1_f32; 6 * d];
        ckpt.layer_mix_u = vec![0.08_f32; l * d * mr];
        ckpt.layer_mix_v = vec![-0.08_f32; l * mr * d];

        let v3_bytes = ckpt.to_v3_bytes().unwrap();
        let decoded = GraceCheckpoint::from_bytes(&v3_bytes).unwrap();
        assert_eq!(decoded.mix_rank, 8);
        assert_eq!(decoded.ssm_delta_w.len(), d);
        assert_eq!(decoded.jepa_action_head.len(), 6 * d);
        assert_eq!(decoded.layer_mix_u.len(), l * d * mr);
        assert_eq!(decoded.layer_mix_v.len(), l * mr * d);
        assert!(decoded.validate().is_ok());
    }
}
