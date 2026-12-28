//! Sovereign pure-Rust 24-Facet Context-Conditioned Word-to-Proficiency JEPA (`T13FJEP1`).
//!
//! Zero external dependencies: uses deterministic FNV-1a signed char 3/4/5-gram + word hashing
//! into `HASH_DIM = 2048` -> BF16 input projections -> GELU hidden (`128`) -> FP32 outputs:
//!   - `24` Facet logits (multi-label resonance across all 24 canonical T13 Facets)
//!   - `5` Role logits (`Root/Quality`, `Channel/Verb`, `Tangle/Umbral/Nimbed`, `HitchType`, `Gnarl`)
//!   - `1` Atomicity logit (`Grade-1 Atomic Thread` vs `Grade-2+ Compound/Knot`)
//!   - `4` Clifford `Cl(4,0)` Grade-1 vector coordinates (so `u ^ v` bivectors preserve
//!     antisymmetric `Root -> Channel` ordering).

use std::fs;
use std::path::Path;

use t13_grace_algebra::{GeometricAlgebraEngine, Multivector4D};
use t13_grace_store::crc32_ieee;

pub const FJEP_MAGIC: [u8; 8] = *b"T13FJEP1";
pub const FJEP_VERSION: u32 = 1;

pub const FACET_NAMES: [&str; 24] = [
    "Awe", "Burden", "Craft", "Dominion", "Enigma", "Fury",
    "Gossamer", "Heresy", "Inertia", "Jeer", "Key", "Liberty",
    "Miasma", "Nature", "Orthodox", "Phoenix", "Quiet", "Rook",
    "Sin", "Trial", "Virtue", "Wyrd", "Yonder", "Zeal",
];

pub const FACET_IS_YANG: [bool; 24] = [
    true, false, true, true, false, true,
    true, true, false, false, true, true,
    false, false, false, true, false, false,
    true, true, false, false, false, true,
];

/// Canonical default Anti-Facet pairings from `docs/rules/Facet-Folio.md`.
pub const DEFAULT_ANTI_FACETS: [usize; 24] = [
    9, 6, 13, 22, 10, 16,
    1, 14, 23, 0, 4, 21,
    15, 2, 7, 12, 5, 19,
    20, 17, 18, 11, 3, 8,
];

pub const ROLE_NAMES: [&str; 5] = [
    "Root/Quality",
    "Channel/Verb",
    "Tangle/Umbral/Nimbed",
    "HitchType",
    "Gnarl",
];

#[derive(Clone, Debug)]
pub struct FacetAssessment {
    pub word: String,
    pub context: Option<String>,
    /// All 24 Facets sorted descending by sigmoid probability `(index, name, prob)`.
    pub ranked_facets: Vec<(usize, &'static str, f32)>,
    /// 12 dynamic bipolar `(yang_idx, yin_idx, yang_prob - yin_prob)` pairs using the active
    /// setting's Anti-Facet pairing table (supports custom swaps with zero retraining).
    pub pair_bipolar_sway: [(usize, usize, f32); 12],
    /// Softmax probabilities over `ROLE_NAMES`.
    pub role_scores: [f32; 5],
    pub top_role: &'static str,
    pub atomicity_prob: f32,
    pub clifford_grade_label: &'static str,
    pub grade1_vector: Multivector4D,
}

#[derive(Clone, Debug)]
pub struct AnnexKnotAssessment {
    pub root_word: String,
    pub channel_word: String,
    pub root_top_facet: &'static str,
    pub channel_top_facet: &'static str,
    /// Antisymmetric Grade-2 bivector blades `[e12, e13, e14, e23, e24, e34]` of `u ^ v`.
    pub bivector_blades: [f32; 6],
    pub bivector_norm: f32,
    /// Cosine alignment between Root and Channel Grade-1 vectors (`+1` harmonic, `-1` antipodal tension).
    pub harmonic_alignment: f32,
    pub note: String,
}

pub struct FacetJepaAssessor {
    pub hash_dim: usize,
    pub hidden_dim: usize,
    pub out_dim: usize,
    w_word: Vec<f32>, // [hidden_dim * hash_dim]
    w_ctx: Vec<f32>,  // [hidden_dim * hash_dim]
    b_in: Vec<f32>,   // [hidden_dim]
    w_out: Vec<f32>,  // [out_dim * hidden_dim]
    b_out: Vec<f32>,  // [out_dim]
}

#[inline]
fn bf16_to_f32(bits: u16) -> f32 {
    f32::from_bits((bits as u32) << 16)
}

#[inline]
fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x.clamp(-20.0, 20.0)).exp())
}

#[inline]
fn gelu(x: f32) -> f32 {
    // Exact erf-free tanh approximation matching PyTorch's GELU smoothly
    0.5 * x * (1.0 + (0.797_884_6 * (x + 0.044_715 * x * x * x)).tanh())
}

#[inline]
fn fnv1a_32(data: &[u8]) -> u32 {
    let mut h: u32 = 0x811C_9DC5;
    for &b in data {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

/// Deterministic FNV-1a signed char 3/4/5-gram + word hash encoder (matches Python exactly).
pub fn encode_hashed_text(text: &str, dim: usize) -> Vec<f32> {
    let mut vec = vec![0.0_f32; dim];
    let s = text.trim().to_lowercase();
    if s.is_empty() || dim == 0 {
        return vec;
    }
    for tok in s.split_whitespace() {
        let mut buf = Vec::with_capacity(tok.len() + 2);
        buf.extend_from_slice(b"w:");
        buf.extend_from_slice(tok.as_bytes());
        let h = fnv1a_32(&buf);
        let idx = (h as usize) % dim;
        let sign = if (h >> 31) & 1 == 0 { 1.0 } else { -1.0 };
        vec[idx] += 2.0 * sign;
    }
    let padded = format!("<{s}>");
    let b_pad = padded.as_bytes();
    for k in [3usize, 4, 5] {
        if b_pad.len() < k {
            continue;
        }
        for i in 0..=(b_pad.len() - k) {
            let h = fnv1a_32(&b_pad[i..i + k]);
            let idx = (h as usize) % dim;
            let sign = if (h >> 31) & 1 == 0 { 1.0 } else { -1.0 };
            vec[idx] += sign;
        }
    }
    // Structural atomicity hash tags (matches Python exactly)
    let toks: Vec<&str> = s.split_whitespace().collect();
    let n_words = toks.len();
    let mut add_tag = |tag: &[u8], weight: f32| {
        let h = fnv1a_32(tag);
        let idx = (h as usize) % dim;
        let sign = if (h >> 31) & 1 == 0 { 1.0 } else { -1.0 };
        vec[idx] += weight * sign;
    };
    if n_words == 1 {
        add_tag(b"struct:single_word", 2.5);
    } else if n_words >= 2 {
        add_tag(b"struct:multi_word", 3.0);
        add_tag(b"struct:compound_len", 2.0);
        if toks.iter().any(|t| t.ends_with("ing")) {
            add_tag(b"struct:gerund_compound", 2.5);
        }
    }
    let raw = text.trim();
    if raw
        .as_bytes()
        .windows(2)
        .any(|w| w[0].is_ascii_lowercase() && w[1].is_ascii_uppercase())
    {
        add_tag(b"struct:camelcase", 4.0);
        add_tag(b"struct:compound_len", 2.5);
    }
    let norm = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 1e-6 {
        let inv = 1.0 / norm;
        for v in &mut vec {
            *v *= inv;
        }
    }
    vec
}

impl FacetJepaAssessor {
    pub fn load(path: &Path) -> Result<Self, String> {
        let bytes = fs::read(path).map_err(|e| format!("failed to read {}: {e}", path.display()))?;
        Self::from_bytes(&bytes)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < 8 + 16 + 4 {
            return Err("T13FJEP1 buffer too short".into());
        }
        if bytes[..8] != FJEP_MAGIC {
            return Err("Invalid T13FJEP1 magic".into());
        }
        let body_len = bytes.len() - 4;
        let expected_crc = u32::from_le_bytes(bytes[body_len..].try_into().unwrap());
        let actual_crc = crc32_ieee(&bytes[..body_len]);
        if expected_crc != actual_crc {
            return Err(format!(
                "T13FJEP1 CRC-32 mismatch: expected 0x{expected_crc:08x}, got 0x{actual_crc:08x}"
            ));
        }
        let version = u32::from_le_bytes(bytes[8..12].try_into().unwrap());
        if version != FJEP_VERSION {
            return Err(format!("Unsupported T13FJEP1 version: {version}"));
        }
        let hash_dim = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
        let hidden_dim = u32::from_le_bytes(bytes[16..20].try_into().unwrap()) as usize;
        let out_dim = u32::from_le_bytes(bytes[20..24].try_into().unwrap()) as usize;
        if out_dim < 34 {
            return Err(format!("Unexpected T13FJEP1 out_dim: {out_dim}"));
        }

        let in_elems = hidden_dim * hash_dim;
        let out_elems = out_dim * hidden_dim;
        let expected_len = 24 + in_elems * 2 + in_elems * 2 + hidden_dim * 4 + out_elems * 4 + out_dim * 4 + 4;
        if bytes.len() != expected_len {
            return Err(format!(
                "T13FJEP1 byte size mismatch: expected {expected_len}, got {}",
                bytes.len()
            ));
        }

        let mut off = 24;
        let read_bf16 = |src: &[u8], off: &mut usize, count: usize| -> Vec<f32> {
            let mut out = Vec::with_capacity(count);
            for _ in 0..count {
                let u = u16::from_le_bytes([src[*off], src[*off + 1]]);
                *off += 2;
                out.push(bf16_to_f32(u));
            }
            out
        };
        let read_f32 = |src: &[u8], off: &mut usize, count: usize| -> Vec<f32> {
            let mut out = Vec::with_capacity(count);
            for _ in 0..count {
                let v = f32::from_le_bytes([src[*off], src[*off + 1], src[*off + 2], src[*off + 3]]);
                *off += 4;
                out.push(v);
            }
            out
        };

        let w_word = read_bf16(bytes, &mut off, in_elems);
        let w_ctx = read_bf16(bytes, &mut off, in_elems);
        let b_in = read_f32(bytes, &mut off, hidden_dim);
        let w_out = read_f32(bytes, &mut off, out_elems);
        let b_out = read_f32(bytes, &mut off, out_dim);

        Ok(Self {
            hash_dim,
            hidden_dim,
            out_dim,
            w_word,
            w_ctx,
            b_in,
            w_out,
            b_out,
        })
    }

    pub fn assess_word(
        &self,
        word: &str,
        context: Option<&str>,
        custom_anti_facets: Option<&[usize; 24]>,
    ) -> FacetAssessment {
        let w_h = encode_hashed_text(word, self.hash_dim);
        let c_h = encode_hashed_text(context.unwrap_or(""), self.hash_dim);

        let mut hidden = vec![0.0_f32; self.hidden_dim];
        for i in 0..self.hidden_dim {
            let row = i * self.hash_dim;
            let mut acc = self.b_in[i];
            for j in 0..self.hash_dim {
                acc += self.w_word[row + j] * w_h[j] + self.w_ctx[row + j] * c_h[j];
            }
            hidden[i] = gelu(acc);
        }

        let mut out = vec![0.0_f32; self.out_dim];
        for i in 0..self.out_dim {
            let row = i * self.hidden_dim;
            let mut acc = self.b_out[i];
            for j in 0..self.hidden_dim {
                acc += self.w_out[row + j] * hidden[j];
            }
            out[i] = acc;
        }

        let mut probs = [0.0_f32; 24];
        let mut ranked: Vec<(usize, &'static str, f32)> = Vec::with_capacity(24);
        for i in 0..24 {
            let p = sigmoid(out[i]);
            probs[i] = p;
            ranked.push((i, FACET_NAMES[i], p));
        }
        ranked.sort_by(|a, b| b.2.total_cmp(&a.2));

        let anti_map = custom_anti_facets.unwrap_or(&DEFAULT_ANTI_FACETS);
        let mut pair_bipolar_sway = [(0usize, 0usize, 0.0_f32); 12];
        let mut seen = [false; 24];
        let mut p_idx = 0usize;
        for i in 0..24 {
            if seen[i] {
                continue;
            }
            let j = anti_map[i];
            seen[i] = true;
            seen[j] = true;
            if p_idx < 12 {
                let (ya, yi) = if FACET_IS_YANG[i] { (i, j) } else { (j, i) };
                pair_bipolar_sway[p_idx] = (ya, yi, probs[ya] - probs[yi]);
                p_idx += 1;
            }
        }

        let role_logits = &out[24..29];
        let max_r = role_logits.iter().copied().fold(f32::NEG_INFINITY, f32::max);
        let mut exp_r = [0.0_f32; 5];
        let mut sum_r = 0.0_f32;
        for i in 0..5 {
            exp_r[i] = (role_logits[i] - max_r).exp();
            sum_r += exp_r[i];
        }
        let mut best_r = 0usize;
        let mut role_scores = [0.0_f32; 5];
        for i in 0..5 {
            role_scores[i] = exp_r[i] / sum_r.max(1e-6);
            if role_scores[i] > role_scores[best_r] {
                best_r = i;
            }
        }

        let atomicity_prob = sigmoid(out[29]);
        let clifford_grade_label = if atomicity_prob >= 0.5 {
            "Grade-1 Atomic Thread"
        } else {
            "Grade-2+ Compound/Knot"
        };
        let grade1_vector = Multivector4D::vector(out[30], out[31], out[32], out[33]);

        FacetAssessment {
            word: word.to_string(),
            context: context.map(|s| s.to_string()),
            ranked_facets: ranked,
            pair_bipolar_sway,
            role_scores,
            top_role: ROLE_NAMES[best_r],
            atomicity_prob,
            clifford_grade_label,
            grade1_vector,
        }
    }

    /// Evaluates a 2-Thread Skill Annex `(Root, Channel)` as a `Cl(4,0)` Grade-2 bivector `u ^ v`.
    pub fn assess_annex_knot(&self, root_word: &str, channel_word: &str) -> AnnexKnotAssessment {
        let ra = self.assess_word(root_word, Some("role: root proficiency"), None);
        let ca = self.assess_word(channel_word, Some("role: channel verb"), None);
        let u = ra.grade1_vector;
        let v = ca.grade1_vector;
        let gp = u.geometric_product(&v);
        // Extract the 6 Grade-2 bivector blades (`e12, e13, e14, e23, e24, e34`)
        let biv = [
            gp.blades[5], gp.blades[6], gp.blades[7], gp.blades[8], gp.blades[9], gp.blades[10],
        ];
        let biv_norm = biv.iter().map(|x| x * x).sum::<f32>().sqrt();
        let dot = u.blades[1] * v.blades[1]
            + u.blades[2] * v.blades[2]
            + u.blades[3] * v.blades[3]
            + u.blades[4] * v.blades[4];
        let nu = (u.blades[1] * u.blades[1]
            + u.blades[2] * u.blades[2]
            + u.blades[3] * u.blades[3]
            + u.blades[4] * u.blades[4])
            .sqrt();
        let nv = (v.blades[1] * v.blades[1]
            + v.blades[2] * v.blades[2]
            + v.blades[3] * v.blades[3]
            + v.blades[4] * v.blades[4])
            .sqrt();
        let align = if nu > 1e-6 && nv > 1e-6 {
            (dot / (nu * nv)).clamp(-1.0, 1.0)
        } else {
            0.0
        };
        let note = if align < -0.35 {
            "High Anti-Facet tension (dynamic/contrasting Knot — strong drama potential).".to_string()
        } else if align > 0.55 {
            "Harmonic chord (reinforcing Facets — smooth Skill synergy).".to_string()
        } else {
            "Orthogonal weave (complementary Root -> Channel Threads).".to_string()
        };

        AnnexKnotAssessment {
            root_word: root_word.to_string(),
            channel_word: channel_word.to_string(),
            root_top_facet: ra.ranked_facets[0].1,
            channel_top_facet: ca.ranked_facets[0].1,
            bivector_blades: biv,
            bivector_norm: biv_norm,
            harmonic_alignment: align,
            note,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic_assessor() -> Vec<u8> {
        let hdim = 16usize;
        let hid = 8usize;
        let odim = 34usize;
        let mut buf = Vec::new();
        buf.extend_from_slice(&FJEP_MAGIC);
        buf.extend_from_slice(&FJEP_VERSION.to_le_bytes());
        buf.extend_from_slice(&(hdim as u32).to_le_bytes());
        buf.extend_from_slice(&(hid as u32).to_le_bytes());
        buf.extend_from_slice(&(odim as u32).to_le_bytes());
        let to_bf16 = |f: f32| -> [u8; 2] { ((f.to_bits() >> 16) as u16).to_le_bytes() };
        for i in 0..(hid * hdim) {
            let v = ((i % 7) as f32 - 3.0) * 0.05;
            buf.extend_from_slice(&to_bf16(v));
        }
        for i in 0..(hid * hdim) {
            let v = ((i % 5) as f32 - 2.0) * 0.03;
            buf.extend_from_slice(&to_bf16(v));
        }
        for _ in 0..hid {
            buf.extend_from_slice(&0.01_f32.to_le_bytes());
        }
        for i in 0..(odim * hid) {
            let v = ((i % 9) as f32 - 4.0) * 0.04;
            buf.extend_from_slice(&v.to_le_bytes());
        }
        for i in 0..odim {
            buf.extend_from_slice(&((i as f32 - 17.0) * 0.02).to_le_bytes());
        }
        let crc = crc32_ieee(&buf);
        buf.extend_from_slice(&crc.to_le_bytes());
        buf
    }

    #[test]
    fn roundtrip_t13fjep1_crc_and_custom_antifacet_swap() {
        let mut raw = synthetic_assessor();
        let assessor = FacetJepaAssessor::from_bytes(&raw).expect("valid T13FJEP1");
        let a_default = assessor.assess_word("Locks", None, None);
        let mut custom = DEFAULT_ANTI_FACETS;
        // Swap Gossamer (6) <-> Orthodox (14) and Heresy (7) <-> Burden (1)
        custom[6] = 14;
        custom[14] = 6;
        custom[7] = 1;
        custom[1] = 7;
        let a_custom = assessor.assess_word("Locks", None, Some(&custom));
        assert_ne!(a_default.pair_bipolar_sway, a_custom.pair_bipolar_sway);

        // Corrupt 1 byte and verify CRC-32 rejection
        raw[30] ^= 0xFF;
        assert!(FacetJepaAssessor::from_bytes(&raw).is_err());
    }

    #[test]
    fn clifford_bivector_root_channel_antisymmetry() {
        let assessor = FacetJepaAssessor::from_bytes(&synthetic_assessor()).unwrap();
        let u = assessor.assess_word("Locks", None, None).grade1_vector;
        let v = assessor.assess_word("Tools", None, None).grade1_vector;
        let uv = u.geometric_product(&v);
        let vu = v.geometric_product(&u);
        for k in 5..=10 {
            assert!(
                (uv.blades[k] + vu.blades[k]).abs() < 1e-4,
                "blade {k} not antisymmetric: {} vs {}",
                uv.blades[k],
                vu.blades[k]
            );
        }
    }
}
