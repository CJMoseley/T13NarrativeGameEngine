//! Pure-Rust v0.9 Trainer for `ai-grace` (`CKPT_VERSION = 3`).
//!
//! 100% pure Rust, zero Python, zero third-party crates. Combines:
//! - Tri-Stream + `SplatContentTag` (`file_type`, `language`, `encoding`) conditioning
//! - **Unified Multi-Horizon Active-Splat Selective SSM** (`7` Ring 0-2 Portolan slots)
//! - **Tier 2a — Spatial Portolan Meta-Attention** (`4` heads, `7x7` with `portolan_tree_bias`)
//! - **Tier 2b — Dedicated `TemporalAttentionHead`** (`4` heads, causal trajectory over
//!   Active-Splat SSM with learnable power-law log-time decay `-softplus(gamma_h)*ln(1+dt)`
//!   and oscillatory phase resonance `+phi_h*cos(omega_h*dt)`)
//! - **Tier 1 — `3 x 6 = 18` Reversible `RevAttnSplatRotorLayer`s**
//!   (`F` = RoPE Causal Multi-Head Self-Attention + Active-Splat KV injection,
//!    `G` = Causal Depthwise Conv1D k=3 + Active-Splat injection + SiLU MLP)
//!   with exact layer-by-layer analytic inverse (`O(1)` intra-block activation memory)
//! - **Tier 3 — Cross-Block Vertical `MetaMetaAttention`** (`4` heads across `K_STRATA = 5`:
//!   Spatial SSM, Temporal Attention Head, Block 1, Block 2, Block 3)
//! - Auxiliary `tag_cls_head` (`48 x D`) + Differentiable Output Failure-Mode Audit Loss
//! - 3-factor Hebbian plastic tail on trailing `64` dims of `lm_head`
//! - Atomic CRC-32 A/B checkpointing, `STOP_REQUESTED`, host memory guard, METIS Sleep gate.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use t13_grace_algebra::{
    extract_moss_spectral_signature,
};
use t13_grace_coda::bpe::GraceBpeTokenizer;
use t13_grace_core::{
    audit_output_against_tag, strip_to_basic_plain_text, ScopeLevel, SplatContentTag,
    SplatEncoding, SplatFileType, SplatLanguage, CONTENT_TAG_FEATURE_DIM, NUM_ENCODINGS,
    NUM_FILE_TYPES, NUM_LANGUAGES,
};
use t13_grace_kernels::{
    apply_rust_host_safety, assert_host_memory_safe, query_host_memory_gb, silu, HybridComputeBackend,
};
use t13_grace_memory::{
    DemandPagedSplatStreamer, DocumentEdgeMiner, PortolanSplatAtlas, StreamedSplatTile,
    ACTIVE_SPLAT_VEC_DIM, DEFAULT_MARKOV_CAP, MAX_ACTIVE_PORTOLANS, PORTOLAN_SLOT_VEC_DIM,
};
use t13_grace_shadow::{
    pack_coresident_pods, CliffordGrowthAction, CliffordGrowthGate, ComputePlacement,
    EcologicalPressure, EcologyRegime, EfficiencyEcologyArena, ExpertShapeSpec, WeightPrecision,
};
use t13_grace_store::crc32_ieee;

use crate::telemetry_viewer::{
    start_live_viewer_server, ExpertVisualRecord, LiveTelemetrySnapshot,
};

pub const IGNORE_TARGET: u32 = u32::MAX;
const BYTE_VOCAB: usize = 264;
const SPECTRAL_DIM: usize = 28;
const SPLAT_COND_DIM: usize = 12;
const PLASTIC_TAIL_DIM: usize = 64;
const CONV_K: usize = 3;
const TOP_K_PRIORS: usize = 16;
const CKPT_MAGIC: &[u8; 8] = b"T13V09RS";
const CKPT_VERSION: u32 = 6;
const D_LOBE: usize = 32;

// Active Portolan count is dynamically determined per sequence from the streamer's
// memory-bounded resident set; cold Atlas storage has no compile-time limit.
const D_SLOT: usize = 32;
const N_META_HEADS: usize = 4; // D_SLOT / 4 = 8
const N_TEMP_HEADS: usize = 4;
const K_STRATA: usize = 5; // [SpatialSSM, TemporalAttn, Block1, Block2, Block3]
const N_MM_HEADS: usize = 4;
const SEGMENT_STRIDE: usize = 16;
const TAG_CLS_WEIGHT: f32 = 0.15;
const AUDIT_LOSS_WEIGHT: f32 = 0.35;

/// Configuration for the pure-Rust `v0.a` trainer.
#[derive(Clone, Debug)]
pub struct V09RustTrainConfig {
    pub ai_grace_dir: PathBuf,
    pub run_dir: PathBuf,
    pub steps: usize,
    pub batch_size: usize,
    pub seq_len: usize,
    pub d_model: usize,
    pub rotor_blocks: usize,
    pub block_depth: usize,
    pub seam_stride: usize,
    pub viewer_port: u16,
    pub markov_cap: f32,
    pub lr: f32,
    pub hebbian_lr: f32,
    pub save_every: usize,
    pub sleep_cycles: usize,
    pub auto_resume: bool,
}

impl V09RustTrainConfig {
    pub fn new(ai_grace_dir: PathBuf, run_dir: PathBuf) -> Self {
        Self {
            ai_grace_dir,
            run_dir,
            steps: 8000,
            batch_size: 4,
            seq_len: 128,
            d_model: 512,
            rotor_blocks: 3,
            block_depth: 4,
            seam_stride: 4,
            viewer_port: 13137,
            markov_cap: DEFAULT_MARKOV_CAP,
            lr: 3e-4,
            hebbian_lr: 1e-4,
            save_every: 50,
            sleep_cycles: 100,
            auto_resume: false,
        }
    }

    pub fn num_layers(&self) -> usize {
        self.rotor_blocks * self.block_depth
    }
}

pub fn evict_ollama_models() {
    let addr = "127.0.0.1:11434";
    let Ok(mut stream) = TcpStream::connect_timeout(
        &addr.parse().expect("valid loopback addr"),
        Duration::from_millis(500),
    ) else {
        return;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let req = "GET /api/ps HTTP/1.1\r\nHost: 127.0.0.1:11434\r\nConnection: close\r\n\r\n";
    if stream.write_all(req.as_bytes()).is_err() {
        return;
    }
    let mut resp = String::new();
    let _ = stream.read_to_string(&mut resp);
    let mut rest = resp.as_str();
    let mut names = Vec::new();
    while let Some(idx) = rest.find("\"name\"") {
        rest = &rest[idx + 6..];
        let Some(colon) = rest.find(':') else { break };
        rest = &rest[colon + 1..];
        let Some(q1) = rest.find('"') else { break };
        rest = &rest[q1 + 1..];
        let Some(q2) = rest.find('"') else { break };
        let name = rest[..q2].to_string();
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
        rest = &rest[q2 + 1..];
    }
    for name in names {
        let Ok(mut s) = TcpStream::connect_timeout(
            &addr.parse().expect("valid loopback addr"),
            Duration::from_millis(500),
        ) else {
            break;
        };
        let _ = s.set_write_timeout(Some(Duration::from_secs(2)));
        let body = format!("{{\"model\":\"{name}\",\"keep_alive\":0}}");
        let post = format!(
            "POST /api/generate HTTP/1.1\r\nHost: 127.0.0.1:11434\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let _ = s.write_all(post.as_bytes());
    }
}

#[derive(Clone, Debug)]
pub(crate) struct Rng {
    state: u64,
}

impl Rng {
    fn new(seed: u64) -> Self {
        Self { state: seed.max(1) }
    }
    fn next_u64(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.state = x;
        x
    }
    fn next_f32_signed(&mut self) -> f32 {
        let u = (self.next_u64() >> 40) as f32 / (1u64 << 24) as f32;
        u * 2.0 - 1.0
    }
    fn init_vec(&mut self, len: usize, scale: f32) -> Vec<f32> {
        (0..len).map(|_| self.next_f32_signed() * scale).collect()
    }
}

#[inline]
fn sigmoid(x: f32) -> f32 {
    if x >= 0.0 {
        1.0 / (1.0 + (-x).exp())
    } else {
        let e = x.exp();
        e / (1.0 + e)
    }
}

#[inline]
fn softplus(x: f32) -> f32 {
    if x > 20.0 {
        x
    } else {
        (1.0 + x.exp()).ln()
    }
}

#[inline]
fn transpose_f32(src: &[f32], rows: usize, cols: usize) -> Vec<f32> {
    let mut dst = vec![0.0_f32; rows * cols];
    for r in 0..rows {
        let row = &src[r * cols..(r + 1) * cols];
        for c in 0..cols {
            dst[c * rows + r] = row[c];
        }
    }
    dst
}

#[inline]
fn rms_norm_fwd(x: &[f32], g: &[f32], seq_len: usize, dim: usize) -> (Vec<f32>, Vec<f32>) {
    let eps = 1e-5_f32;
    let mut out = vec![0.0_f32; seq_len * dim];
    let mut inv = vec![0.0_f32; seq_len];
    for t in 0..seq_len {
        let row = &x[t * dim..(t + 1) * dim];
        let sq: f32 = row.iter().map(|v| v * v).sum();
        let ri = 1.0 / (sq / dim as f32 + eps).sqrt();
        inv[t] = ri;
        let dst = &mut out[t * dim..(t + 1) * dim];
        for d in 0..dim {
            dst[d] = row[d] * ri * g[d];
        }
    }
    (out, inv)
}

#[inline]
fn rms_norm_bwd(
    x: &[f32],
    g: &[f32],
    inv: &[f32],
    d_out: &[f32],
    seq_len: usize,
    dim: usize,
    d_g: &mut [f32],
) -> Vec<f32> {
    let mut dx = vec![0.0_f32; seq_len * dim];
    for t in 0..seq_len {
        let ri = inv[t];
        let xr = &x[t * dim..(t + 1) * dim];
        let dr = &d_out[t * dim..(t + 1) * dim];
        let mut dot = 0.0_f32;
        for d in 0..dim {
            let xh = xr[d] * ri;
            d_g[d] += dr[d] * xh;
            dot += dr[d] * g[d] * xh;
        }
        let mean_dot = dot / dim as f32;
        let dxr = &mut dx[t * dim..(t + 1) * dim];
        for d in 0..dim {
            let xh = xr[d] * ri;
            dxr[d] = ri * (dr[d] * g[d] - xh * mean_dot);
        }
    }
    dx
}

/// Pairwise RoPE forward rotation over `[seq_len, n_heads * head_dim]`.
fn apply_rope_fwd(buf: &mut [f32], seq_len: usize, dim: usize, n_heads: usize) {
    let hd = dim / n_heads;
    let pairs = hd / 2;
    for t in 0..seq_len {
        let pos = t as f32;
        for h in 0..n_heads {
            let base = t * dim + h * hd;
            for p in 0..pairs {
                let freq = 10000.0_f32.powf(-(2.0 * p as f32) / hd.max(2) as f32);
                let ang = pos * freq;
                let (s, c) = ang.sin_cos();
                let x0 = buf[base + 2 * p];
                let x1 = buf[base + 2 * p + 1];
                buf[base + 2 * p] = x0 * c - x1 * s;
                buf[base + 2 * p + 1] = x0 * s + x1 * c;
            }
        }
    }
}

/// Exact RoPE inverse rotation (`-theta`) for backward VJP.
fn apply_rope_bwd(dbuf: &mut [f32], seq_len: usize, dim: usize, n_heads: usize) {
    let hd = dim / n_heads;
    let pairs = hd / 2;
    for t in 0..seq_len {
        let pos = t as f32;
        for h in 0..n_heads {
            let base = t * dim + h * hd;
            for p in 0..pairs {
                let freq = 10000.0_f32.powf(-(2.0 * p as f32) / hd.max(2) as f32);
                let ang = pos * freq;
                let (s, c) = ang.sin_cos();
                let y0 = dbuf[base + 2 * p];
                let y1 = dbuf[base + 2 * p + 1];
                dbuf[base + 2 * p] = y0 * c + y1 * s;
                dbuf[base + 2 * p + 1] = -y0 * s + y1 * c;
            }
        }
    }
}

fn spectral_features(token_id: u32) -> [f32; SPECTRAL_DIM] {
    let sig = extract_moss_spectral_signature(&token_id.to_le_bytes());
    let mut out = [0.0_f32; SPECTRAL_DIM];
    for (i, v) in sig.bins_16.iter().take(16).enumerate() {
        out[i] = *v;
    }
    for (i, v) in sig.haar_wavelet_energies.iter().take(SPECTRAL_DIM - 16).enumerate() {
        out[16 + i] = *v;
    }
    out
}

fn splat_tile_conditioning(tile: &StreamedSplatTile) -> [f32; SPLAT_COND_DIM] {
    let mut cond = [0.0_f32; SPLAT_COND_DIM];
    cond[0] = tile.metric_rotor.scalar;
    for (i, v) in tile.metric_rotor.bivectors.iter().enumerate() {
        cond[1 + i] = *v;
    }
    cond[7] = tile.metric_rotor.pseudoscalar;
    for (i, v) in tile.primary_coords.iter().take(4).enumerate() {
        cond[8 + i] = *v as f32;
    }
    cond
}

fn pool_active_splat_vectors(tile: &StreamedSplatTile) -> [f32; ACTIVE_SPLAT_VEC_DIM] {
    let mut pool = [0.0_f32; ACTIVE_SPLAT_VEC_DIM];
    if tile.active_splat_vectors.is_empty() {
        return pool;
    }
    let inv = 1.0 / tile.active_splat_vectors.len() as f32;
    for v in &tile.active_splat_vectors {
        for i in 0..ACTIVE_SPLAT_VEC_DIM {
            pool[i] += v[i] * inv;
        }
    }
    pool
}

/// Token-level artifact guard table derived from `GraceBpeTokenizer` for
/// tagging corpus windows and applying differentiable output audit penalties.
#[derive(Clone, Debug)]
pub struct ArtifactGuardTable {
    pub vocab_size: usize,
    pub html_xml_entity_mask: Vec<bool>,
    pub markup_tag_mask: Vec<bool>,
    pub file_header_mask: Vec<bool>,
    pub code_syntax_mask: Vec<bool>,
}

impl ArtifactGuardTable {
    pub fn empty(vocab_size: usize) -> Self {
        Self {
            vocab_size,
            html_xml_entity_mask: vec![false; vocab_size],
            markup_tag_mask: vec![false; vocab_size],
            file_header_mask: vec![false; vocab_size],
            code_syntax_mask: vec![false; vocab_size],
        }
    }

    pub fn from_tokenizer(tok: &GraceBpeTokenizer, vocab_size: usize) -> Self {
        let mut tbl = Self::empty(vocab_size);
        for id in 0..vocab_size {
            let s = tok.decode(&[id as u32]);
            let sl = s.to_ascii_lowercase();
            if s.contains("&#")
                || sl.contains("&quot")
                || sl.contains("&amp")
                || sl.contains("&lt")
                || sl.contains("&gt")
                || sl.contains("&nbsp")
                || sl.contains("&apos")
                || sl.contains("&mdash")
            {
                tbl.html_xml_entity_mask[id] = true;
            }
            if sl.contains("<div")
                || sl.contains("</")
                || sl.contains("<?xml")
                || sl.contains("<!doctype")
                || sl.contains("<html")
                || sl.contains("xmlns")
            {
                tbl.markup_tag_mask[id] = true;
            }
            if s.contains("// FILE") || s.contains("FILE:") || s.contains("<<<FILE") {
                tbl.file_header_mask[id] = true;
            }
            if s.contains("pub fn")
                || s.contains("impl ")
                || s.contains("export ")
                || s.contains("interface ")
                || s.contains("#include")
                || s.contains("std::")
                || s.contains("=>")
                || s.contains("};")
            {
                tbl.code_syntax_mask[id] = true;
            }
        }
        tbl
    }

    pub fn forbidden_mask_for(&self, tag: SplatContentTag) -> Vec<bool> {
        let mut f = vec![false; self.vocab_size];
        for i in 0..self.vocab_size {
            if self.file_header_mask[i] {
                f[i] = true;
            }
            if tag.encoding.is_clean_text() && !tag.file_type.is_markup() {
                if self.html_xml_entity_mask[i] {
                    f[i] = true;
                }
            }
            if tag.file_type == SplatFileType::PlainText && self.markup_tag_mask[i] {
                f[i] = true;
            }
            if tag.language.is_prose() && self.code_syntax_mask[i] {
                f[i] = true;
            }
        }
        f
    }
}

#[derive(Clone, Debug)]
pub struct IsolatedSample {
    pub input_ids: Vec<u32>,
    pub target_ids: Vec<u32>,
    pub content_tag: SplatContentTag,
}

pub struct V09Corpus {
    pub train: Vec<IsolatedSample>,
    pub val: Vec<IsolatedSample>,
    pub vocab_size: usize,
    pub guard: ArtifactGuardTable,
}

fn extract_json_str(line: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let pos = line.find(&needle)?;
    let rest = &line[pos + needle.len()..];
    let colon = rest.find(':')?;
    let rest = rest[colon + 1..].trim_start();
    let rest = rest.strip_prefix('"')?;
    let mut out = String::new();
    let mut chars = rest.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some('n') => out.push('\n'),
                Some('r') => out.push('\r'),
                Some('t') => out.push('\t'),
                Some('"') => out.push('"'),
                Some('\\') => out.push('\\'),
                Some(other) => out.push(other),
                None => break,
            },
            '"' => return Some(out),
            other => out.push(other),
        }
    }
    Some(out)
}

fn verification_passed(line: &str) -> bool {
    let compact = line.replace(' ', "");
    compact.contains("\"verification\":{\"passed\":true")
        || compact.contains("\"revised_verification\":{\"passed\":true")
        || compact.contains("\"passed\":true")
}

pub fn build_masked_sample(
    tok: &GraceBpeTokenizer,
    prompt: &str,
    response: &str,
    seq_len: usize,
    vocab_size: usize,
    content_tag: SplatContentTag,
) -> Option<IsolatedSample> {
    let mut prompt_ids = tok.encode(prompt);
    let mut resp_ids = tok.encode(response);
    if resp_ids.is_empty() {
        return None;
    }
    let v = vocab_size.max(1) as u32;
    for id in &mut prompt_ids {
        *id %= v;
    }
    for id in &mut resp_ids {
        *id %= v;
    }
    let mut input_ids = vec![0u32; seq_len];
    let mut target_ids = vec![IGNORE_TARGET; seq_len];
    let max_prompt = seq_len.saturating_sub(2).min(prompt_ids.len());
    let mut pos = 0usize;
    for &id in &prompt_ids[..max_prompt] {
        input_ids[pos] = id;
        target_ids[pos] = IGNORE_TARGET;
        pos += 1;
    }
    let avail = seq_len.saturating_sub(pos);
    let r_len = avail.min(resp_ids.len());
    for i in 0..r_len {
        if pos + i < seq_len {
            input_ids[pos + i] = resp_ids[i];
            if i + 1 < r_len {
                target_ids[pos + i] = resp_ids[i + 1];
            }
        }
    }
    if pos > 0 && r_len > 0 {
        target_ids[pos - 1] = resp_ids[0];
    }
    if target_ids.iter().all(|&t| t == IGNORE_TARGET) {
        return None;
    }
    Some(IsolatedSample {
        input_ids,
        target_ids,
        content_tag,
    })
}

fn load_u16_stream_windows(
    path: &Path,
    seq_len: usize,
    vocab_size: usize,
    base_tag: SplatContentTag,
    guard: &ArtifactGuardTable,
) -> Vec<IsolatedSample> {
    let Ok(bytes) = fs::read(path) else {
        return Vec::new();
    };
    let v = vocab_size.max(1) as u32;
    let tokens: Vec<u32> = bytes
        .chunks_exact(2)
        .map(|c| (u16::from_le_bytes([c[0], c[1]]) as u32) % v)
        .collect();
    let mut out = Vec::new();
    let stride = seq_len + 1;
    let mut i = 0usize;
    while i + stride <= tokens.len() {
        let input_ids = tokens[i..i + seq_len].to_vec();
        let target_ids = tokens[i + 1..i + seq_len + 1].to_vec();
        let mut has_hdr = false;
        let mut has_ent = false;
        let mut tag_hits = 0usize;
        for &t in &input_ids {
            let idx = t as usize;
            if idx < guard.vocab_size {
                if guard.file_header_mask[idx] {
                    has_hdr = true;
                }
                if guard.html_xml_entity_mask[idx] {
                    has_ent = true;
                }
                if guard.markup_tag_mask[idx] {
                    tag_hits += 1;
                }
            }
        }
        if !has_hdr {
            let mut tag = base_tag;
            if has_ent {
                tag.encoding = SplatEncoding::HtmlEntities;
            }
            if tag_hits >= 2 && tag.file_type == SplatFileType::PlainText {
                tag.file_type = SplatFileType::Html;
                tag.language = SplatLanguage::HtmlMarkup;
            }
            out.push(IsolatedSample {
                input_ids,
                target_ids,
                content_tag: tag,
            });
        }
        i += seq_len;
    }
    out
}

/// Split `stage2_code_t13.txt` cleanly on `// FILE: <path>`, strip the synthetic
/// header line, tag each file with `SplatContentTag::detect`, tokenize without
/// cross-file bleed, and cache to `stage2_tagged_v2.cache` with IEEE CRC-32.
fn load_or_cache_stage2_tagged(
    txt_path: &Path,
    cache_path: &Path,
    tok: &GraceBpeTokenizer,
    seq_len: usize,
    vocab_size: usize,
) -> Vec<IsolatedSample> {
    if let Ok(bytes) = fs::read(cache_path) {
        if bytes.len() >= 16 && &bytes[0..8] == b"T13S2TG1" {
            let payload = &bytes[..bytes.len() - 4];
            let crc = u32::from_le_bytes(bytes[bytes.len() - 4..].try_into().unwrap());
            if crc32_ieee(payload) == crc {
                let s_len = u32::from_le_bytes(payload[8..12].try_into().unwrap()) as usize;
                let count = u32::from_le_bytes(payload[12..16].try_into().unwrap()) as usize;
                if s_len == seq_len {
                    let mut off = 16usize;
                    let mut out = Vec::with_capacity(count);
                    let mut ok = true;
                    for _ in 0..count {
                        if off + 4 + s_len * 4 > payload.len() {
                            ok = false;
                            break;
                        }
                        let tb = [payload[off], payload[off + 1], payload[off + 2], payload[off + 3]];
                        off += 4;
                        let mut input_ids = Vec::with_capacity(s_len);
                        let mut target_ids = Vec::with_capacity(s_len);
                        for _ in 0..s_len {
                            let id = u16::from_le_bytes([payload[off], payload[off + 1]]) as u32 % vocab_size as u32;
                            off += 2;
                            input_ids.push(id);
                        }
                        for _ in 0..s_len {
                            let id = u16::from_le_bytes([payload[off], payload[off + 1]]) as u32 % vocab_size as u32;
                            off += 2;
                            target_ids.push(id);
                        }
                        out.push(IsolatedSample {
                            input_ids,
                            target_ids,
                            content_tag: SplatContentTag::from_bytes(tb),
                        });
                    }
                    if ok && !out.is_empty() {
                        return out;
                    }
                }
            }
        }
    }

    let Ok(raw) = fs::read_to_string(txt_path) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let v = vocab_size.max(1) as u32;
    // Dual-pass: Pass 1 keeps original encoding/markup, Pass 2 adds stripped plain text.
    let mut plain_pass_windows = 0usize;
    let normalized = raw.replace("\r\n", "\n");
    for block in normalized.split("// FILE: ") {
        let block = block.trim_start();
        if block.is_empty() {
            continue;
        }
        let Some((rel_path, body)) = block.split_once('\n') else {
            continue;
        };
        let body = body.trim();
        if body.len() < 32 {
            continue;
        }
        let tag = SplatContentTag::detect(Some(rel_path.trim()), body);
        let ids: Vec<u32> = tok.encode(body).into_iter().map(|t| t % v).collect();
        let stride = seq_len + 1;
        let mut i = 0usize;
        while i + stride <= ids.len() {
            out.push(IsolatedSample {
                input_ids: ids[i..i + seq_len].to_vec(),
                target_ids: ids[i + 1..i + seq_len + 1].to_vec(),
                content_tag: tag,
            });
            i += seq_len;
        }
        if let Some(plain) = strip_to_basic_plain_text(tag, body) {
            let p_tag = SplatContentTag::new(
                SplatFileType::PlainText,
                if rel_path.contains("docs/") || rel_path.contains("rules/") {
                    SplatLanguage::T13LoreProse
                } else {
                    SplatLanguage::EnglishProse
                },
                SplatEncoding::Utf8,
            );
            let pids: Vec<u32> = tok.encode(&plain).into_iter().map(|t| t % v).collect();
            let mut j = 0usize;
            while j + stride <= pids.len() {
                out.push(IsolatedSample {
                    input_ids: pids[j..j + seq_len].to_vec(),
                    target_ids: pids[j + 1..j + seq_len + 1].to_vec(),
                    content_tag: p_tag,
                });
                plain_pass_windows += 1;
                j += seq_len;
            }
        }
    }
    if plain_pass_windows > 0 {
        println!("V0A_DUAL_PASS_PLAIN | added_stage2_plain_windows={plain_pass_windows}");
    }

    // Persist CRC-32 cache
    if !out.is_empty() {
        let mut buf = Vec::with_capacity(16 + out.len() * (4 + seq_len * 4) + 4);
        buf.extend_from_slice(b"T13S2TG1");
        buf.extend_from_slice(&(seq_len as u32).to_le_bytes());
        buf.extend_from_slice(&(out.len() as u32).to_le_bytes());
        for s in &out {
            buf.extend_from_slice(&s.content_tag.to_bytes());
            for &id in &s.input_ids {
                buf.extend_from_slice(&(id as u16).to_le_bytes());
            }
            for &id in &s.target_ids {
                buf.extend_from_slice(&(id as u16).to_le_bytes());
            }
        }
        let crc = crc32_ieee(&buf);
        buf.extend_from_slice(&crc.to_le_bytes());
        let _ = fs::write(cache_path, buf);
    }
    out
}

/// Curated multi-format anchor set covering clean `Html`, `Xhtml`, `Xml`, `Rust`,
/// `TypeScript`, `Lua`, `Cpp`, `Basic`, and `T13LoreProse` UTF-8.
fn multi_format_anchor_samples(
    tok: &GraceBpeTokenizer,
    seq_len: usize,
    vocab_size: usize,
) -> Vec<IsolatedSample> {
    let items: &[(SplatContentTag, &str, &str)] = &[
        (
            SplatContentTag::new(SplatFileType::PlainText, SplatLanguage::T13LoreProse, SplatEncoding::Utf8),
            "Describe a Wormhole Racers corridor shift:",
            "The chrono-gate shimmers with phase resonance as the lead vessel threads the gravitational aperture cleanly without losing momentum.",
        ),
        (
            SplatContentTag::new(SplatFileType::PlainText, SplatLanguage::T13LoreProse, SplatEncoding::Utf8),
            "Summarize T13 Sway balance:",
            "Sway tracks the dynamic tension between Yin and Yang facets across scenes, shifting harmonic resonance when characters press their luck.",
        ),
        (
            SplatContentTag::new(SplatFileType::Html, SplatLanguage::HtmlMarkup, SplatEncoding::Utf8),
            "Write a minimal HTML panel:",
            "<!DOCTYPE html><html lang=\"en\"><head><title>HUD</title></head><body><section class=\"corridor\">Speed nominal</section></body></html>",
        ),
        (
            SplatContentTag::new(SplatFileType::Xhtml, SplatLanguage::XhtmlMarkup, SplatEncoding::Utf8),
            "Write a valid XHTML document:",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>Gate</title></head><body><p>Ready.</p></body></html>",
        ),
        (
            SplatContentTag::new(SplatFileType::Xml, SplatLanguage::XmlMarkup, SplatEncoding::XmlEntities),
            "Write an XML manifest snippet:",
            "<?xml version=\"1.0\"?><manifest name=\"wormhole\"><entry key=\"mode\" value=\"harmonic &amp; safe\"/></manifest>",
        ),
        (
            SplatContentTag::new(SplatFileType::SourceCode, SplatLanguage::Rust, SplatEncoding::Utf8),
            "Write a pure Rust clamp helper:",
            "pub fn clamp_unit(x: f32) -> f32 { if x < 0.0 { 0.0 } else if x > 1.0 { 1.0 } else { x } }",
        ),
        (
            SplatContentTag::new(SplatFileType::SourceCode, SplatLanguage::TypeScript, SplatEncoding::Utf8),
            "Write a TypeScript mode interface:",
            "export interface HarmonicMode { id: string; ratio: number; active: boolean; }",
        ),
        (
            SplatContentTag::new(SplatFileType::SourceCode, SplatLanguage::Lua, SplatEncoding::Utf8),
            "Write a Lua thruster script:",
            "local function apply_thrust(speed, boost) return speed + boost * 0.5 end",
        ),
        (
            SplatContentTag::new(SplatFileType::SourceCode, SplatLanguage::Cpp, SplatEncoding::Utf8),
            "Write a C++ dot product:",
            "inline float dot3(float ax, float ay, float az, float bx, float by, float bz) { return ax*bx + ay*by + az*bz; }",
        ),
        (
            SplatContentTag::new(SplatFileType::SourceCode, SplatLanguage::Basic, SplatEncoding::Utf8),
            "Write a classic BASIC loop:",
            "10 FOR I = 1 TO 10\n20 PRINT \"GATE\"; I\n30 NEXT I",
        ),
        (
            SplatContentTag::new(SplatFileType::Json, SplatLanguage::JsonData, SplatEncoding::Utf8),
            "Emit a JSON status packet:",
            "{\"ok\":true,\"mode\":\"harmonic\",\"portolan_id\":7}",
        ),
    ];
    let mut out = Vec::new();
    for &(tag, p, r) in items {
        if let Some(s) = build_masked_sample(tok, p, r, seq_len, vocab_size, tag) {
            out.push(s);
        }
    }
    out
}

pub fn load_v09_corpus(
    ai_grace_dir: &Path,
    seq_len: usize,
    tok: &GraceBpeTokenizer,
    vocab_size: usize,
) -> V09Corpus {
    let guard = ArtifactGuardTable::from_tokenizer(tok, vocab_size);
    let mut train = Vec::new();
    let mut val = Vec::new();

    let distill_dir = ai_grace_dir.join("distill_out");
    let local_corpus_dir = distill_dir.join("local_corpus");
    let council_dir = distill_dir.join("v09_teacher_council");
    let phys_dir = distill_dir.join("physics_cl13_corpus");
    let logic_dir = distill_dir.join("logic_narrative_baseline");

    // Council & critiques
    let mut council_samples = Vec::new();
    for dir in [&council_dir, &local_corpus_dir] {
        for fname in ["council_records.jsonl", "council_critiques.jsonl"] {
            let p = dir.join(fname);
            if let Ok(content) = fs::read_to_string(&p) {
                let is_critique = fname.contains("critiques");
                for line in content.lines() {
                    if line.trim().is_empty() {
                        continue;
                    }
                    let prompt = extract_json_str(line, "prompt")
                        .or_else(|| extract_json_str(line, "question"))
                        .unwrap_or_default();
                    let resp = extract_json_str(line, "revised_output")
                        .or_else(|| extract_json_str(line, "revised_response"))
                        .or_else(|| extract_json_str(line, "response"))
                        .or_else(|| extract_json_str(line, "answer"))
                        .unwrap_or_default();
                    let tag = SplatContentTag::detect(None, &resp);
                    if let Some(sample) =
                        build_masked_sample(tok, &prompt, &resp, seq_len, vocab_size, tag)
                    {
                        let weight = if is_critique && verification_passed(line) { 3 } else { 1 };
                        for _ in 0..weight {
                            council_samples.push(sample.clone());
                        }
                    }
                }
            }
        }
    }
    let council_raw = council_samples.len();
    if council_samples.len() >= 12 {
        let take_val = 6.min(council_samples.len() / 6);
        let split = council_samples.len() - take_val;
        val.extend(council_samples.drain(split..));
    }
    for s in &council_samples {
        for _ in 0..6 {
            train.push(s.clone());
        }
    }

    // Physics Cl(1,3)
    let phys_tag = SplatContentTag::new(
        SplatFileType::Markdown,
        SplatLanguage::MathPhysics,
        SplatEncoding::Utf8,
    );
    let mut phys_samples = Vec::new();
    for pdir in [&phys_dir, &local_corpus_dir.join("physics_cl13_corpus")] {
        if let Ok(entries) = fs::read_dir(pdir) {
            let mut paths: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("md"))
                .collect();
            paths.sort();
            for p in paths {
                if let Ok(md) = fs::read_to_string(&p) {
                    for sec in md.split("\n## ") {
                        let trimmed = sec.trim();
                        if trimmed.len() < 32 {
                            continue;
                        }
                        if let Some((h, body)) = trimmed.split_once('\n') {
                            if let Some(s) =
                                build_masked_sample(tok, h, body, seq_len, vocab_size, phys_tag)
                            {
                                phys_samples.push(s);
                            }
                        } else if let Some(s) = build_masked_sample(
                            tok,
                            "Physics Cl(1,3):",
                            trimmed,
                            seq_len,
                            vocab_size,
                            phys_tag,
                        ) {
                            phys_samples.push(s);
                        }
                    }
                }
            }
        }
    }
    let phys_raw = phys_samples.len();
    for s in &phys_samples {
        for _ in 0..6 {
            train.push(s.clone());
        }
    }

    // Stage 0, 1, 3 binary streams with entity/header tagging
    let stage0_tag = SplatContentTag::new(
        SplatFileType::PlainText,
        SplatLanguage::EnglishProse,
        SplatEncoding::Utf8,
    );
    let lore_tag = SplatContentTag::new(
        SplatFileType::PlainText,
        SplatLanguage::T13LoreProse,
        SplatEncoding::Utf8,
    );
    let mut s0 = load_u16_stream_windows(&local_corpus_dir.join("stage0.bin"), seq_len, vocab_size, stage0_tag, &guard);
    let mut s1 = load_u16_stream_windows(&local_corpus_dir.join("stage1.bin"), seq_len, vocab_size, lore_tag, &guard);
    let mut s3 = load_u16_stream_windows(&logic_dir.join("stage3_logic_narrative.bin"), seq_len, vocab_size, lore_tag, &guard);

    // Stage 2: prefer clean per-file tagged splitting from `stage2_code_t13.txt`!
    let mut s2 = load_or_cache_stage2_tagged(
        &local_corpus_dir.join("stage2_code_t13.txt"),
        &local_corpus_dir.join("stage2_tagged_v3.cache"),
        tok,
        seq_len,
        vocab_size,
    );
    if s2.is_empty() {
        let code_tag = SplatContentTag::new(
            SplatFileType::SourceCode,
            SplatLanguage::Rust,
            SplatEncoding::Utf8,
        );
        s2 = load_u16_stream_windows(&local_corpus_dir.join("stage2.bin"), seq_len, vocab_size, code_tag, &guard);
    }

    let c0 = s0.len();
    let c1 = s1.len();
    let c2 = s2.len();
    let c3 = s3.len();

    for (windows, upsample) in [(&mut s0, 1usize), (&mut s1, 3), (&mut s2, 1), (&mut s3, 2)] {
        if windows.len() >= 12 {
            let take_val = 6.min(windows.len() / 10).max(1);
            let split = windows.len() - take_val;
            val.extend(windows.drain(split..));
        }
        for _ in 0..upsample {
            train.extend(windows.iter().cloned());
        }
    }

    let anchors = multi_format_anchor_samples(tok, seq_len, vocab_size);
    for a in &anchors {
        for _ in 0..12 {
            train.push(a.clone());
        }
    }
    val.extend(anchors.iter().take(4).cloned());

    if train.is_empty() {
        let mut inp = vec![0u32; seq_len];
        let mut tgt = vec![IGNORE_TARGET; seq_len];
        for i in 0..seq_len.saturating_sub(1) {
            inp[i] = ((i % 64) + 1) as u32 % vocab_size.max(1) as u32;
            if i >= seq_len / 4 {
                tgt[i] = ((i + 1) % 64 + 1) as u32 % vocab_size.max(1) as u32;
            }
        }
        train.push(IsolatedSample {
            input_ids: inp.clone(),
            target_ids: tgt.clone(),
            content_tag: lore_tag,
        });
        val.push(IsolatedSample {
            input_ids: inp,
            target_ids: tgt,
            content_tag: lore_tag,
        });
    } else if val.is_empty() {
        val.push(train[train.len() - 1].clone());
    }

    let mut rng = Rng::new(0x2026_1231_99CC_u64);
    for i in (1..train.len()).rev() {
        let j = (rng.next_u64() as usize) % (i + 1);
        train.swap(i, j);
    }

    println!(
        "V09_RUST_CORPUS_V3 | council={council_raw} | physics={phys_raw} | stage0={c0} | stage1={c1} | stage2_tagged={c2} | stage3={c3} | anchors={} | total_train={} | val={}",
        anchors.len(),
        train.len(),
        val.len()
    );

    V09Corpus {
        train,
        val,
        vocab_size,
        guard,
    }
}

#[derive(Clone, Debug)]
pub struct PriorTable {
    pub vocab_size: usize,
    pub rows: Vec<Vec<(u32, f32)>>,
}

impl PriorTable {
    pub fn empty(vocab_size: usize) -> Self {
        Self {
            vocab_size,
            rows: vec![Vec::new(); vocab_size],
        }
    }

    pub fn build_or_load(corpus: &V09Corpus, cache_path: &Path, markov_cap: f32) -> Self {
        if let Ok(bytes) = fs::read(cache_path) {
            if let Some(tbl) = Self::decode(&bytes) {
                return tbl;
            }
        }
        let mut miner = DocumentEdgeMiner::new();
        for s in &corpus.train {
            miner.add_document(&s.input_ids);
        }
        let mut rows = vec![Vec::new(); corpus.vocab_size];
        for (tok, row) in rows.iter_mut().enumerate() {
            *row = miner.top_witten_bell_transitions(tok as u32, TOP_K_PRIORS, markov_cap);
        }
        let tbl = Self {
            vocab_size: corpus.vocab_size,
            rows,
        };
        if let Some(parent) = cache_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(cache_path, tbl.encode());
        tbl
    }

    fn encode(&self) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(b"T13PR001");
        out.extend_from_slice(&(self.vocab_size as u32).to_le_bytes());
        for row in &self.rows {
            out.extend_from_slice(&(row.len() as u16).to_le_bytes());
            for &(tok, logp) in row {
                out.extend_from_slice(&tok.to_le_bytes());
                out.extend_from_slice(&logp.to_le_bytes());
            }
        }
        let crc = crc32_ieee(&out);
        out.extend_from_slice(&crc.to_le_bytes());
        out
    }

    fn decode(bytes: &[u8]) -> Option<Self> {
        if bytes.len() < 16 || &bytes[0..8] != b"T13PR001" {
            return None;
        }
        let payload = &bytes[..bytes.len() - 4];
        let stored_crc = u32::from_le_bytes(bytes[bytes.len() - 4..].try_into().ok()?);
        if crc32_ieee(payload) != stored_crc {
            return None;
        }
        let vocab_size = u32::from_le_bytes(payload[8..12].try_into().ok()?) as usize;
        let mut off = 12usize;
        let mut rows = Vec::with_capacity(vocab_size);
        for _ in 0..vocab_size {
            if off + 2 > payload.len() {
                return None;
            }
            let n = u16::from_le_bytes(payload[off..off + 2].try_into().ok()?) as usize;
            off += 2;
            let mut row = Vec::with_capacity(n);
            for _ in 0..n {
                if off + 8 > payload.len() {
                    return None;
                }
                let tok = u32::from_le_bytes(payload[off..off + 4].try_into().ok()?);
                let logp = f32::from_le_bytes(payload[off + 4..off + 8].try_into().ok()?);
                off += 8;
                row.push((tok, logp));
            }
            rows.push(row);
        }
        Some(Self { vocab_size, rows })
    }

    pub fn apply_bias(&self, prev_tok: u32, markov_cap: f32, logits: &mut [f32]) {
        let Some(row) = self.rows.get(prev_tok as usize) else {
            return;
        };
        for &(next_tok, logp) in row {
            if let Some(slot) = logits.get_mut(next_tok as usize) {
                *slot += markov_cap * logp.clamp(-10.0, 0.0);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Tier 2a (Spatial Portolan Meta-Attention + Multi-Horizon Active-Splat SSM)
// + Tier 2b (Dedicated Multi-Head Temporal Attention Head)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct ActiveSplatSpatioTemporalSsm {
    // Coordinate-keyed routing & per-Portolan Selective SSM (7 slots)
    pub route_q_w: Vec<f32>,         // [D_SLOT * D]
    pub port_k_w: Vec<f32>,          // [D_SLOT * PORTOLAN_SLOT_VEC_DIM]
    pub port_logit_a: Vec<f32>,      // [1] permutation-equivariant decay gate
    pub port_in_w: Vec<f32>,         // [D_SLOT * PORTOLAN_SLOT_VEC_DIM]
    pub port_u_w: Vec<f32>,          // [D_SLOT * D]
    // Tier 2a: Spatial Portolan Meta-Attention (4 heads x 8 dims, 7x7 + tree_bias)
    pub meta_q_w: Vec<f32>,          // [D_SLOT * D_SLOT]
    pub meta_k_w: Vec<f32>,          // [D_SLOT * D_SLOT]
    pub meta_v_w: Vec<f32>,          // [D_SLOT * D_SLOT]
    pub meta_o_w: Vec<f32>,          // [D_SLOT * D_SLOT]
    // Unified 4-horizon Global Active-Splat SSM (half)
    pub global_logit_a: Vec<f32>,    // [half]
    pub splat_vec_in_w: Vec<f32>,    // [half * ACTIVE_SPLAT_VEC_DIM]
    pub meta_to_global_w: Vec<f32>,  // [half * D_SLOT]
    pub tok_to_global_w: Vec<f32>,   // [half * D]
    // Tier 2b: Dedicated Multi-Head Temporal Attention Head (4 heads)
    pub w_temp_q: Vec<f32>,          // [half * half]
    pub w_temp_k: Vec<f32>,          // [half * half]
    pub w_temp_v: Vec<f32>,          // [half * half]
    pub w_temp_o: Vec<f32>,          // [half * half]
    pub temp_log_decay: Vec<f32>,    // [N_TEMP_HEADS] -> gamma_h = softplus(x)
    pub temp_phase_gain: Vec<f32>,   // [N_TEMP_HEADS] -> phi_h * cos(omega_h * dt)
}

pub struct SpatioTemporalCache {
    seq_len: usize,
    p_active: usize,
    d_model: usize,
    half: usize,
    e_seq: Vec<f32>,
    splat_pools: Vec<[f32; ACTIVE_SPLAT_VEC_DIM]>,
    slot_vecs: Vec<Vec<[f32; PORTOLAN_SLOT_VEC_DIM]>>,
    alpha: Vec<f32>,        // [S * p_active]
    s_states: Vec<f32>,     // [S * p_active * D_SLOT]
    s_pre_tanh: Vec<f32>,   // [S * p_active * D_SLOT]
    mq: Vec<f32>,           // [S * p_active * D_SLOT]
    mk: Vec<f32>,           // [S * p_active * D_SLOT]
    mv: Vec<f32>,           // [S * p_active * D_SLOT]
    m_attn: Vec<f32>,       // [S * N_META_HEADS * p_active * p_active]
    m_ctx: Vec<f32>,        // [S * p_active * D_SLOT]
    c_meta: Vec<f32>,       // [S * D_SLOT]
    g_raw: Vec<f32>,        // [S * half]
    g_pre_tanh: Vec<f32>,   // [S * half]
    tq: Vec<f32>,           // [S * half]
    tk: Vec<f32>,           // [S * half]
    tv: Vec<f32>,           // [S * half]
    t_attn: Vec<f32>,       // [N_TEMP_HEADS * S * S]
    t_ctx: Vec<f32>,        // [S * half]
}

impl ActiveSplatSpatioTemporalSsm {
    fn new(d_model: usize, half: usize, rng: &mut Rng) -> Self {
        let sd = 0.15 / (d_model.max(1) as f32).sqrt();
        let ss = 0.15 / (D_SLOT as f32).sqrt();
        let sh = 0.15 / (half.max(1) as f32).sqrt();
        // 4 log-spaced temporal horizons: a ≈ [0.35, 0.75, 0.92, 0.985]
        let horizon_logits = [-0.62_f32, 1.10, 2.44, 4.18];
        let mut global_logit_a = vec![0.0_f32; half];
        for i in 0..half {
            let h = (i * 4 / half.max(1)).min(3);
            global_logit_a[i] = horizon_logits[h];
        }
        Self {
            route_q_w: rng.init_vec(D_SLOT * d_model, sd),
            port_k_w: rng.init_vec(D_SLOT * PORTOLAN_SLOT_VEC_DIM, 0.1),
            port_logit_a: vec![1.0; 1],
            port_in_w: rng.init_vec(D_SLOT * PORTOLAN_SLOT_VEC_DIM, 0.1),
            port_u_w: rng.init_vec(D_SLOT * d_model, sd),
            meta_q_w: rng.init_vec(D_SLOT * D_SLOT, ss),
            meta_k_w: rng.init_vec(D_SLOT * D_SLOT, ss),
            meta_v_w: rng.init_vec(D_SLOT * D_SLOT, ss),
            meta_o_w: rng.init_vec(D_SLOT * D_SLOT, ss * 0.5),
            global_logit_a,
            splat_vec_in_w: rng.init_vec(half * ACTIVE_SPLAT_VEC_DIM, 0.1),
            meta_to_global_w: rng.init_vec(half * D_SLOT, ss),
            tok_to_global_w: rng.init_vec(half * d_model, sd),
            w_temp_q: rng.init_vec(half * half, sh),
            w_temp_k: rng.init_vec(half * half, sh),
            w_temp_v: rng.init_vec(half * half, sh),
            w_temp_o: rng.init_vec(half * half, sh * 0.5),
            temp_log_decay: vec![-1.2, -2.0, -2.8, -3.6],
            temp_phase_gain: vec![0.05; N_TEMP_HEADS],
        }
    }

    fn zero_like(&self) -> Self {
        Self {
            route_q_w: vec![0.0; self.route_q_w.len()],
            port_k_w: vec![0.0; self.port_k_w.len()],
            port_logit_a: vec![0.0; self.port_logit_a.len()],
            port_in_w: vec![0.0; self.port_in_w.len()],
            port_u_w: vec![0.0; self.port_u_w.len()],
            meta_q_w: vec![0.0; self.meta_q_w.len()],
            meta_k_w: vec![0.0; self.meta_k_w.len()],
            meta_v_w: vec![0.0; self.meta_v_w.len()],
            meta_o_w: vec![0.0; self.meta_o_w.len()],
            global_logit_a: vec![0.0; self.global_logit_a.len()],
            splat_vec_in_w: vec![0.0; self.splat_vec_in_w.len()],
            meta_to_global_w: vec![0.0; self.meta_to_global_w.len()],
            tok_to_global_w: vec![0.0; self.tok_to_global_w.len()],
            w_temp_q: vec![0.0; self.w_temp_q.len()],
            w_temp_k: vec![0.0; self.w_temp_k.len()],
            w_temp_v: vec![0.0; self.w_temp_v.len()],
            w_temp_o: vec![0.0; self.w_temp_o.len()],
            temp_log_decay: vec![0.0; self.temp_log_decay.len()],
            temp_phase_gain: vec![0.0; self.temp_phase_gain.len()],
        }
    }

    fn for_each_mut(&mut self, mut f: impl FnMut(&mut Vec<f32>)) {
        f(&mut self.route_q_w);
        f(&mut self.port_k_w);
        f(&mut self.port_logit_a);
        f(&mut self.port_in_w);
        f(&mut self.port_u_w);
        f(&mut self.meta_q_w);
        f(&mut self.meta_k_w);
        f(&mut self.meta_v_w);
        f(&mut self.meta_o_w);
        f(&mut self.global_logit_a);
        f(&mut self.splat_vec_in_w);
        f(&mut self.meta_to_global_w);
        f(&mut self.tok_to_global_w);
        f(&mut self.w_temp_q);
        f(&mut self.w_temp_k);
        f(&mut self.w_temp_v);
        f(&mut self.w_temp_o);
        f(&mut self.temp_log_decay);
        f(&mut self.temp_phase_gain);
    }

    fn for_each(&self, mut f: impl FnMut(&[f32])) {
        f(&self.route_q_w);
        f(&self.port_k_w);
        f(&self.port_logit_a);
        f(&self.port_in_w);
        f(&self.port_u_w);
        f(&self.meta_q_w);
        f(&self.meta_k_w);
        f(&self.meta_v_w);
        f(&self.meta_o_w);
        f(&self.global_logit_a);
        f(&self.splat_vec_in_w);
        f(&self.meta_to_global_w);
        f(&self.tok_to_global_w);
        f(&self.w_temp_q);
        f(&self.w_temp_k);
        f(&self.w_temp_v);
        f(&self.w_temp_o);
        f(&self.temp_log_decay);
        f(&self.temp_phase_gain);
    }

    fn param_count(&self) -> usize {
        let mut n = 0;
        self.for_each(|v| n += v.len());
        n
    }

    fn forward_cached(
        &self,
        e_seq: &[f32],
        seq_tiles: &[StreamedSplatTile],
        seq_len: usize,
        d_model: usize,
        half: usize,
        backend: &mut HybridComputeBackend,
    ) -> (Vec<f32>, Vec<f32>, SpatioTemporalCache) {
        let p_active = seq_tiles
            .iter()
            .map(|t| t.portolan_slot_vectors.len())
            .max()
            .unwrap_or(1)
            .max(1);
        let mut splat_pools = Vec::with_capacity(seq_len);
        let mut slot_vecs: Vec<Vec<[f32; PORTOLAN_SLOT_VEC_DIM]>> = Vec::with_capacity(seq_len);
        let mut tree_biases: Vec<Vec<Vec<f32>>> = Vec::with_capacity(seq_len);
        for t in 0..seq_len {
            let ti = (t / SEGMENT_STRIDE).min(seq_tiles.len().saturating_sub(1));
            let tile = &seq_tiles[ti];
            splat_pools.push(pool_active_splat_vectors(tile));
            let mut sv = vec![[0.0_f32; PORTOLAN_SLOT_VEC_DIM]; p_active];
            let k = tile.portolan_slot_vectors.len().min(p_active);
            for i in 0..k {
                sv[i] = tile.portolan_slot_vectors[i];
            }
            let mut tb = vec![vec![-1e4_f32; p_active]; p_active];
            for i in 0..k {
                let row = &tile.portolan_tree_bias[i];
                for j in 0..k.min(row.len()) {
                    tb[i][j] = row[j];
                }
            }
            slot_vecs.push(sv);
            tree_biases.push(tb);
        }

        let mut alpha = vec![0.0_f32; seq_len * p_active];
        let mut s_states = vec![0.0_f32; seq_len * p_active * D_SLOT];
        let mut s_pre_tanh = vec![0.0_f32; seq_len * p_active * D_SLOT];
        let mut mq = vec![0.0_f32; seq_len * p_active * D_SLOT];
        let mut mk = vec![0.0_f32; seq_len * p_active * D_SLOT];
        let mut mv = vec![0.0_f32; seq_len * p_active * D_SLOT];
        let mut m_attn = vec![0.0_f32; seq_len * N_META_HEADS * p_active * p_active];
        let mut m_ctx = vec![0.0_f32; seq_len * p_active * D_SLOT];
        let mut c_meta = vec![0.0_f32; seq_len * D_SLOT];
        let mut g_raw = vec![0.0_f32; seq_len * half];
        let mut g_pre_tanh = vec![0.0_f32; seq_len * half];

        let meta_hd = D_SLOT / N_META_HEADS;
        let inv_sqrt_mhd = 1.0 / (meta_hd as f32).sqrt();
        let inv_sqrt_sd = 1.0 / (D_SLOT as f32).sqrt();

        let mut s_prev = vec![0.0_f32; p_active * D_SLOT];
        let mut g_prev = vec![0.0_f32; half];

        for t in 0..seq_len {
            let e_t = &e_seq[t * d_model..(t + 1) * d_model];
            // Coordinate-keyed routing q_t
            let mut rq = [0.0_f32; D_SLOT];
            for j in 0..D_SLOT {
                let row = &self.route_q_w[j * d_model..(j + 1) * d_model];
                rq[j] = row.iter().zip(e_t).map(|(a, b)| a * b).sum();
            }
            let mut max_r = f32::NEG_INFINITY;
            for p in 0..p_active {
                let sv = &slot_vecs[t][p];
                let mut dot = 0.0_f32;
                for j in 0..D_SLOT {
                    let row = &self.port_k_w[j * PORTOLAN_SLOT_VEC_DIM..(j + 1) * PORTOLAN_SLOT_VEC_DIM];
                    let pk: f32 = row.iter().zip(sv).map(|(a, b)| a * b).sum();
                    dot += rq[j] * pk;
                }
                let sc = dot * inv_sqrt_sd;
                alpha[t * p_active + p] = sc;
                if sc > max_r {
                    max_r = sc;
                }
            }
            let mut sum_a = 0.0_f32;
            for p in 0..p_active {
                let v = (alpha[t * p_active + p] - max_r).exp();
                alpha[t * p_active + p] = v;
                sum_a += v;
            }
            for p in 0..p_active {
                alpha[t * p_active + p] /= sum_a.max(1e-8);
            }

            // Per-Portolan Selective SSM update (permutation-equivariant decay gate)
            let mut u_tok = [0.0_f32; D_SLOT];
            for j in 0..D_SLOT {
                let row = &self.port_u_w[j * d_model..(j + 1) * d_model];
                u_tok[j] = row.iter().zip(e_t).map(|(a, b)| a * b).sum();
            }
            let t_sbase = t * p_active * D_SLOT;
            let a_p = sigmoid(self.port_logit_a[0]);
            for p in 0..p_active {
                let sv = &slot_vecs[t][p];
                for j in 0..D_SLOT {
                    let row = &self.port_in_w[j * PORTOLAN_SLOT_VEC_DIM..(j + 1) * PORTOLAN_SLOT_VEC_DIM];
                    let u_in: f32 = row.iter().zip(sv).map(|(a, b)| a * b).sum();
                    let u = u_tok[j] + u_in;
                    let idx = t_sbase + p * D_SLOT + j;
                    s_pre_tanh[idx] = u;
                    let st = a_p * s_prev[p * D_SLOT + j] + (1.0 - a_p) * u.tanh();
                    s_states[idx] = st;
                    s_prev[p * D_SLOT + j] = st;
                }
            }

            // Tier 2a: Spatial Portolan Meta-Attention (4 heads, dynamic K x K + tree_bias)
            let s_cur = &s_states[t_sbase..t_sbase + p_active * D_SLOT];
            for p in 0..p_active {
                let sp = &s_cur[p * D_SLOT..(p + 1) * D_SLOT];
                let off = t_sbase + p * D_SLOT;
                for j in 0..D_SLOT {
                    let rq_w = &self.meta_q_w[j * D_SLOT..(j + 1) * D_SLOT];
                    let rk_w = &self.meta_k_w[j * D_SLOT..(j + 1) * D_SLOT];
                    let rv_w = &self.meta_v_w[j * D_SLOT..(j + 1) * D_SLOT];
                    mq[off + j] = rq_w.iter().zip(sp).map(|(a, b)| a * b).sum();
                    mk[off + j] = rk_w.iter().zip(sp).map(|(a, b)| a * b).sum();
                    mv[off + j] = rv_w.iter().zip(sp).map(|(a, b)| a * b).sum();
                }
            }
            for h in 0..N_META_HEADS {
                let hd_off = h * meta_hd;
                for p in 0..p_active {
                    let mut max_m = f32::NEG_INFINITY;
                    let m_off = ((t * N_META_HEADS + h) * p_active + p) * p_active;
                    for q in 0..p_active {
                        let mut dot = 0.0_f32;
                        for j in 0..meta_hd {
                            dot += mq[t_sbase + p * D_SLOT + hd_off + j]
                                * mk[t_sbase + q * D_SLOT + hd_off + j];
                        }
                        let sc = dot * inv_sqrt_mhd + tree_biases[t][p][q];
                        m_attn[m_off + q] = sc;
                        if sc > max_m {
                            max_m = sc;
                        }
                    }
                    let mut sum_m = 0.0_f32;
                    for q in 0..p_active {
                        let e = (m_attn[m_off + q] - max_m).exp();
                        m_attn[m_off + q] = e;
                        sum_m += e;
                    }
                    for q in 0..p_active {
                        m_attn[m_off + q] /= sum_m.max(1e-8);
                    }
                    for j in 0..meta_hd {
                        let mut acc = 0.0_f32;
                        for q in 0..p_active {
                            acc += m_attn[m_off + q] * mv[t_sbase + q * D_SLOT + hd_off + j];
                        }
                        m_ctx[t_sbase + p * D_SLOT + hd_off + j] = acc;
                    }
                }
            }
            let c_off = t * D_SLOT;
            for p in 0..p_active {
                let ap = alpha[t * p_active + p];
                let cp = &m_ctx[t_sbase + p * D_SLOT..t_sbase + (p + 1) * D_SLOT];
                for j in 0..D_SLOT {
                    let ro = &self.meta_o_w[j * D_SLOT..(j + 1) * D_SLOT];
                    let proj: f32 = ro.iter().zip(cp).map(|(a, b)| a * b).sum();
                    c_meta[c_off + j] += ap * proj;
                }
            }

            // Single Unified 4-Horizon Global Active-Splat SSM
            let cm = &c_meta[c_off..c_off + D_SLOT];
            let pool = &splat_pools[t];
            for d in 0..half {
                let r_sp = &self.splat_vec_in_w[d * ACTIVE_SPLAT_VEC_DIM..(d + 1) * ACTIVE_SPLAT_VEC_DIM];
                let r_mt = &self.meta_to_global_w[d * D_SLOT..(d + 1) * D_SLOT];
                let r_tk = &self.tok_to_global_w[d * d_model..(d + 1) * d_model];
                let u_bar: f32 = r_sp.iter().zip(pool).map(|(a, b)| a * b).sum::<f32>()
                    + r_mt.iter().zip(cm).map(|(a, b)| a * b).sum::<f32>()
                    + r_tk.iter().zip(e_t).map(|(a, b)| a * b).sum::<f32>();
                let a_bar = sigmoid(self.global_logit_a[d]);
                let gi = t * half + d;
                g_pre_tanh[gi] = u_bar;
                let gv = a_bar * g_prev[d] + (1.0 - a_bar) * u_bar.tanh();
                g_raw[gi] = gv;
                g_prev[d] = gv;
            }
        }

        // Tier 2b: Dedicated Multi-Head Temporal Attention Head over `g_raw` trajectory
        let tq = backend.matmul_nt(&g_raw, &self.w_temp_q, seq_len, half, half);
        let tk = backend.matmul_nt(&g_raw, &self.w_temp_k, seq_len, half, half);
        let tv = backend.matmul_nt(&g_raw, &self.w_temp_v, seq_len, half, half);
        let temp_hd = half / N_TEMP_HEADS;
        let inv_sqrt_thd = 1.0 / (temp_hd.max(1) as f32).sqrt();
        let mut t_attn = vec![0.0_f32; N_TEMP_HEADS * seq_len * seq_len];
        let mut t_ctx = vec![0.0_f32; seq_len * half];

        for h in 0..N_TEMP_HEADS {
            let gamma = softplus(self.temp_log_decay[h]);
            let phi = self.temp_phase_gain[h];
            let omega = std::f32::consts::PI * 0.25 / (1usize << h) as f32;
            let hd_off = h * temp_hd;
            for t in 0..seq_len {
                let mut max_sc = f32::NEG_INFINITY;
                let row_off = (h * seq_len + t) * seq_len;
                for tp in 0..=t {
                    let mut dot = 0.0_f32;
                    for d in 0..temp_hd {
                        dot += tq[t * half + hd_off + d] * tk[tp * half + hd_off + d];
                    }
                    let dt = (t - tp) as f32;
                    let sc = dot * inv_sqrt_thd - gamma * (1.0 + dt).ln() + phi * (omega * dt).cos();
                    t_attn[row_off + tp] = sc;
                    if sc > max_sc {
                        max_sc = sc;
                    }
                }
                let mut sum_e = 0.0_f32;
                for tp in 0..=t {
                    let e = (t_attn[row_off + tp] - max_sc).exp();
                    t_attn[row_off + tp] = e;
                    sum_e += e;
                }
                for tp in 0..=t {
                    t_attn[row_off + tp] /= sum_e.max(1e-8);
                }
                for d in 0..temp_hd {
                    let mut acc = 0.0_f32;
                    for tp in 0..=t {
                        acc += t_attn[row_off + tp] * tv[tp * half + hd_off + d];
                    }
                    t_ctx[t * half + hd_off + d] = acc;
                }
            }
        }
        let temp_delta = backend.matmul_nt(&t_ctx, &self.w_temp_o, seq_len, half, half);

        let cache = SpatioTemporalCache {
            seq_len,
            p_active,
            d_model,
            half,
            e_seq: e_seq.to_vec(),
            splat_pools,
            slot_vecs,
            alpha,
            s_states,
            s_pre_tanh,
            mq,
            mk,
            mv,
            m_attn,
            m_ctx,
            c_meta,
            g_raw: g_raw.clone(),
            g_pre_tanh,
            tq,
            tk,
            tv,
            t_attn,
            t_ctx,
        };
        (g_raw, temp_delta, cache)
    }

    fn backward(
        &self,
        cache: &SpatioTemporalCache,
        dg_raw_in: &[f32],
        d_temp_delta: &[f32],
        grads: &mut ActiveSplatSpatioTemporalSsm,
        backend: &mut HybridComputeBackend,
    ) -> Vec<f32> {
        let s = cache.seq_len;
        let d_model = cache.d_model;
        let half = cache.half;
        let mut dg_raw = dg_raw_in.to_vec();

        // Backprop Tier 2b: TemporalAttentionHead
        let d_temp_t = transpose_f32(d_temp_delta, s, half);
        let dw_to = backend.matmul_nn(&d_temp_t, &cache.t_ctx, half, half, s);
        for i in 0..grads.w_temp_o.len() {
            grads.w_temp_o[i] += dw_to[i];
        }
        let d_tctx = backend.matmul_nn(d_temp_delta, &self.w_temp_o, s, half, half);
        let mut dtq = vec![0.0_f32; s * half];
        let mut dtk = vec![0.0_f32; s * half];
        let mut dtv = vec![0.0_f32; s * half];
        let temp_hd = half / N_TEMP_HEADS;
        let inv_sqrt_thd = 1.0 / (temp_hd.max(1) as f32).sqrt();

        for h in 0..N_TEMP_HEADS {
            let omega = std::f32::consts::PI * 0.25 / (1usize << h) as f32;
            let sig_gd = sigmoid(self.temp_log_decay[h]);
            let hd_off = h * temp_hd;
            for t in 0..s {
                let row_off = (h * s + t) * s;
                let mut d_probs = vec![0.0_f32; t + 1];
                let mut dot_sp = 0.0_f32;
                for tp in 0..=t {
                    let p = cache.t_attn[row_off + tp];
                    let mut dp = 0.0_f32;
                    for d in 0..temp_hd {
                        let dc = d_tctx[t * half + hd_off + d];
                        dp += dc * cache.tv[tp * half + hd_off + d];
                        dtv[tp * half + hd_off + d] += p * dc;
                    }
                    d_probs[tp] = dp;
                    dot_sp += p * dp;
                }
                for tp in 0..=t {
                    let p = cache.t_attn[row_off + tp];
                    let ds = p * (d_probs[tp] - dot_sp);
                    let dt = (t - tp) as f32;
                    grads.temp_log_decay[h] -= ds * sig_gd * (1.0 + dt).ln();
                    grads.temp_phase_gain[h] += ds * (omega * dt).cos();
                    let ds_q = ds * inv_sqrt_thd;
                    for d in 0..temp_hd {
                        dtq[t * half + hd_off + d] += ds_q * cache.tk[tp * half + hd_off + d];
                        dtk[tp * half + hd_off + d] += ds_q * cache.tq[t * half + hd_off + d];
                    }
                }
            }
        }
        let dtq_t = transpose_f32(&dtq, s, half);
        let dtk_t = transpose_f32(&dtk, s, half);
        let dtv_t = transpose_f32(&dtv, s, half);
        let dw_tq = backend.matmul_nn(&dtq_t, &cache.g_raw, half, half, s);
        let dw_tk = backend.matmul_nn(&dtk_t, &cache.g_raw, half, half, s);
        let dw_tv = backend.matmul_nn(&dtv_t, &cache.g_raw, half, half, s);
        for i in 0..half * half {
            grads.w_temp_q[i] += dw_tq[i];
            grads.w_temp_k[i] += dw_tk[i];
            grads.w_temp_v[i] += dw_tv[i];
        }
        let dg_q = backend.matmul_nn(&dtq, &self.w_temp_q, s, half, half);
        let dg_k = backend.matmul_nn(&dtk, &self.w_temp_k, s, half, half);
        let dg_v = backend.matmul_nn(&dtv, &self.w_temp_v, s, half, half);
        for i in 0..dg_raw.len() {
            dg_raw[i] += dg_q[i] + dg_k[i] + dg_v[i];
        }

        // Reverse-time scan through Global Active-Splat SSM, Tier 2a Portolan Meta-Attention,
        // and Per-Portolan Selective SSM slots.
        let mut de_seq = vec![0.0_f32; s * d_model];
        let mut dg_carry = vec![0.0_f32; half];
        let p_active = cache.p_active;
        let mut ds_carry = vec![0.0_f32; p_active * D_SLOT];
        let meta_hd = D_SLOT / N_META_HEADS;
        let inv_sqrt_mhd = 1.0 / (meta_hd as f32).sqrt();
        let inv_sqrt_sd = 1.0 / (D_SLOT as f32).sqrt();

        for t in (0..s).rev() {
            let e_t = &cache.e_seq[t * d_model..(t + 1) * d_model];
            let cm = &cache.c_meta[t * D_SLOT..(t + 1) * D_SLOT];
            let pool = &cache.splat_pools[t];
            let mut dcm = [0.0_f32; D_SLOT];

            for d in 0..half {
                let gi = t * half + d;
                let dgt = dg_raw[gi] + dg_carry[d];
                let a_bar = sigmoid(self.global_logit_a[d]);
                let th = cache.g_pre_tanh[gi].tanh();
                let g_prev = if t > 0 { cache.g_raw[(t - 1) * half + d] } else { 0.0 };
                grads.global_logit_a[d] += dgt * (g_prev - th) * a_bar * (1.0 - a_bar);
                dg_carry[d] = dgt * a_bar;
                let dubar = dgt * (1.0 - a_bar) * (1.0 - th * th);
                for k in 0..ACTIVE_SPLAT_VEC_DIM {
                    grads.splat_vec_in_w[d * ACTIVE_SPLAT_VEC_DIM + k] += dubar * pool[k];
                }
                for j in 0..D_SLOT {
                    grads.meta_to_global_w[d * D_SLOT + j] += dubar * cm[j];
                    dcm[j] += dubar * self.meta_to_global_w[d * D_SLOT + j];
                }
                for k in 0..d_model {
                    grads.tok_to_global_w[d * d_model + k] += dubar * e_t[k];
                    de_seq[t * d_model + k] += dubar * self.tok_to_global_w[d * d_model + k];
                }
            }

            // Backprop c_meta = sum_p alpha_p * (m_ctx_p @ meta_o_w^T)
            let t_sbase = t * p_active * D_SLOT;
            let mut dm_ctx = vec![0.0_f32; p_active * D_SLOT];
            let mut d_alpha = vec![0.0_f32; p_active];
            for p in 0..p_active {
                let ap = cache.alpha[t * p_active + p];
                let cp = &cache.m_ctx[t_sbase + p * D_SLOT..t_sbase + (p + 1) * D_SLOT];
                let mut proj_dot = 0.0_f32;
                for j in 0..D_SLOT {
                    let ro = &self.meta_o_w[j * D_SLOT..(j + 1) * D_SLOT];
                    let proj: f32 = ro.iter().zip(cp).map(|(a, b)| a * b).sum();
                    proj_dot += dcm[j] * proj;
                    let dcj = dcm[j] * ap;
                    for k in 0..D_SLOT {
                        grads.meta_o_w[j * D_SLOT + k] += dcj * cp[k];
                        dm_ctx[p * D_SLOT + k] += dcj * self.meta_o_w[j * D_SLOT + k];
                    }
                }
                d_alpha[p] = proj_dot;
            }

            // Backprop Tier 2a: Spatial Portolan Meta-Attention
            let mut dmq = vec![0.0_f32; p_active * D_SLOT];
            let mut dmk = vec![0.0_f32; p_active * D_SLOT];
            let mut dmv = vec![0.0_f32; p_active * D_SLOT];
            for h in 0..N_META_HEADS {
                let hd_off = h * meta_hd;
                for p in 0..p_active {
                    let m_off = ((t * N_META_HEADS + h) * p_active + p) * p_active;
                    let mut dp = vec![0.0_f32; p_active];
                    let mut dot_sp = 0.0_f32;
                    for q in 0..p_active {
                        let w = cache.m_attn[m_off + q];
                        let mut acc = 0.0_f32;
                        for j in 0..meta_hd {
                            let dc = dm_ctx[p * D_SLOT + hd_off + j];
                            acc += dc * cache.mv[t_sbase + q * D_SLOT + hd_off + j];
                            dmv[q * D_SLOT + hd_off + j] += w * dc;
                        }
                        dp[q] = acc;
                        dot_sp += w * acc;
                    }
                    for q in 0..p_active {
                        let w = cache.m_attn[m_off + q];
                        let ds = w * (dp[q] - dot_sp) * inv_sqrt_mhd;
                        for j in 0..meta_hd {
                            dmq[p * D_SLOT + hd_off + j] +=
                                ds * cache.mk[t_sbase + q * D_SLOT + hd_off + j];
                            dmk[q * D_SLOT + hd_off + j] +=
                                ds * cache.mq[t_sbase + p * D_SLOT + hd_off + j];
                        }
                    }
                }
            }
            let mut ds_t = ds_carry.clone();
            for p in 0..p_active {
                let sp = &cache.s_states[t_sbase + p * D_SLOT..t_sbase + (p + 1) * D_SLOT];
                for j in 0..D_SLOT {
                    let qj = dmq[p * D_SLOT + j];
                    let kj = dmk[p * D_SLOT + j];
                    let vj = dmv[p * D_SLOT + j];
                    for k in 0..D_SLOT {
                        grads.meta_q_w[j * D_SLOT + k] += qj * sp[k];
                        grads.meta_k_w[j * D_SLOT + k] += kj * sp[k];
                        grads.meta_v_w[j * D_SLOT + k] += vj * sp[k];
                        ds_t[p * D_SLOT + k] += qj * self.meta_q_w[j * D_SLOT + k]
                            + kj * self.meta_k_w[j * D_SLOT + k]
                            + vj * self.meta_v_w[j * D_SLOT + k];
                    }
                }
            }

            // Backprop Per-Portolan Selective SSM slots (permutation-equivariant decay gate)
            let mut du_tok = [0.0_f32; D_SLOT];
            let a_p = sigmoid(self.port_logit_a[0]);
            for p in 0..p_active {
                let sv = &cache.slot_vecs[t][p];
                for j in 0..D_SLOT {
                    let idx = t_sbase + p * D_SLOT + j;
                    let ds_val = ds_t[p * D_SLOT + j];
                    let th = cache.s_pre_tanh[idx].tanh();
                    let s_prev = if t > 0 {
                        cache.s_states[(t - 1) * p_active * D_SLOT + p * D_SLOT + j]
                    } else {
                        0.0
                    };
                    grads.port_logit_a[0] += ds_val * (s_prev - th) * a_p * (1.0 - a_p);
                    ds_carry[p * D_SLOT + j] = ds_val * a_p;
                    let du = ds_val * (1.0 - a_p) * (1.0 - th * th);
                    du_tok[j] += du;
                    for k in 0..PORTOLAN_SLOT_VEC_DIM {
                        grads.port_in_w[j * PORTOLAN_SLOT_VEC_DIM + k] += du * sv[k];
                    }
                }
            }
            for j in 0..D_SLOT {
                for k in 0..d_model {
                    grads.port_u_w[j * d_model + k] += du_tok[j] * e_t[k];
                    de_seq[t * d_model + k] += du_tok[j] * self.port_u_w[j * d_model + k];
                }
            }

            // Backprop coordinate-keyed routing softmax
            let dot_a: f32 = (0..p_active)
                .map(|p| cache.alpha[t * p_active + p] * d_alpha[p])
                .sum();
            let mut rq = [0.0_f32; D_SLOT];
            for j in 0..D_SLOT {
                let row = &self.route_q_w[j * d_model..(j + 1) * d_model];
                rq[j] = row.iter().zip(e_t).map(|(a, b)| a * b).sum();
            }
            let mut drq = [0.0_f32; D_SLOT];
            for p in 0..p_active {
                let ap = cache.alpha[t * p_active + p];
                let dsc = ap * (d_alpha[p] - dot_a) * inv_sqrt_sd;
                let sv = &cache.slot_vecs[t][p];
                for j in 0..D_SLOT {
                    let row = &self.port_k_w[j * PORTOLAN_SLOT_VEC_DIM..(j + 1) * PORTOLAN_SLOT_VEC_DIM];
                    let pk: f32 = row.iter().zip(sv).map(|(a, b)| a * b).sum();
                    drq[j] += dsc * pk;
                    let dpk = dsc * rq[j];
                    for k in 0..PORTOLAN_SLOT_VEC_DIM {
                        grads.port_k_w[j * PORTOLAN_SLOT_VEC_DIM + k] += dpk * sv[k];
                    }
                }
            }
            for j in 0..D_SLOT {
                for k in 0..d_model {
                    grads.route_q_w[j * d_model + k] += drq[j] * e_t[k];
                    de_seq[t * d_model + k] += drq[j] * self.route_q_w[j * d_model + k];
                }
            }
        }
        de_seq
    }
}

// ---------------------------------------------------------------------------
// Tier 1: Reversible `CausalAttnSplatBranch` (F) + `ConvSplatRotorBranch` (G)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct CausalAttnSplatBranch {
    pub n_heads: usize,
    pub rms_g: Vec<f32>,
    pub splat_kv_w: Vec<f32>,
    pub wq: Vec<f32>,
    pub wk: Vec<f32>,
    pub wv: Vec<f32>,
    pub wo: Vec<f32>,
    pub bo: Vec<f32>,
}

struct AttnCache {
    x_norm: Vec<f32>,
    rms_inv: Vec<f32>,
    kv_in: Vec<f32>,
    q: Vec<f32>,
    k: Vec<f32>,
    v: Vec<f32>,
    attn: Vec<f32>,
    ctx: Vec<f32>,
}

impl CausalAttnSplatBranch {
    fn new(half: usize, rng: &mut Rng) -> Self {
        let n_heads = if half >= 16 && half % 4 == 0 { 4 } else { 2 };
        let s = (1.0 / (half.max(1) as f32).sqrt()).min(0.12);
        Self {
            n_heads,
            rms_g: vec![1.0; half],
            splat_kv_w: rng.init_vec(half * half, s * 0.5),
            wq: rng.init_vec(half * half, s),
            wk: rng.init_vec(half * half, s),
            wv: rng.init_vec(half * half, s),
            wo: rng.init_vec(half * half, s * 0.5),
            bo: vec![0.0; half],
        }
    }

    fn zero_like(&self) -> Self {
        Self {
            n_heads: self.n_heads,
            rms_g: vec![0.0; self.rms_g.len()],
            splat_kv_w: vec![0.0; self.splat_kv_w.len()],
            wq: vec![0.0; self.wq.len()],
            wk: vec![0.0; self.wk.len()],
            wv: vec![0.0; self.wv.len()],
            wo: vec![0.0; self.wo.len()],
            bo: vec![0.0; self.bo.len()],
        }
    }

    fn for_each_mut(&mut self, mut f: impl FnMut(&mut Vec<f32>)) {
        f(&mut self.rms_g);
        f(&mut self.splat_kv_w);
        f(&mut self.wq);
        f(&mut self.wk);
        f(&mut self.wv);
        f(&mut self.wo);
        f(&mut self.bo);
    }

    fn for_each(&self, mut f: impl FnMut(&[f32])) {
        f(&self.rms_g);
        f(&self.splat_kv_w);
        f(&self.wq);
        f(&self.wk);
        f(&self.wv);
        f(&self.wo);
        f(&self.bo);
    }

    fn param_count(&self) -> usize {
        let mut n = 0;
        self.for_each(|v| n += v.len());
        n
    }

    fn forward_seq_cached(
        &self,
        x: &[f32],
        g_ssm: &[f32],
        seq_len: usize,
        half: usize,
        backend: &mut HybridComputeBackend,
    ) -> (Vec<f32>, AttnCache) {
        let (x_norm, rms_inv) = rms_norm_fwd(x, &self.rms_g, seq_len, half);
        let g_proj = backend.matmul_nt(g_ssm, &self.splat_kv_w, seq_len, half, half);
        let mut kv_in = vec![0.0_f32; seq_len * half];
        for i in 0..kv_in.len() {
            kv_in[i] = x_norm[i] + g_proj[i];
        }
        let mut q = backend.matmul_nt(&x_norm, &self.wq, seq_len, half, half);
        let mut k = backend.matmul_nt(&kv_in, &self.wk, seq_len, half, half);
        let v = backend.matmul_nt(&kv_in, &self.wv, seq_len, half, half);
        apply_rope_fwd(&mut q, seq_len, half, self.n_heads);
        apply_rope_fwd(&mut k, seq_len, half, self.n_heads);

        let hd = half / self.n_heads;
        let inv_sqrt_hd = 1.0 / (hd.max(1) as f32).sqrt();
        let mut attn = vec![0.0_f32; self.n_heads * seq_len * seq_len];
        let mut ctx = vec![0.0_f32; seq_len * half];

        for h in 0..self.n_heads {
            let hd_off = h * hd;
            for t in 0..seq_len {
                let row_off = (h * seq_len + t) * seq_len;
                let mut max_s = f32::NEG_INFINITY;
                for tp in 0..=t {
                    let mut dot = 0.0_f32;
                    for d in 0..hd {
                        dot += q[t * half + hd_off + d] * k[tp * half + hd_off + d];
                    }
                    let sc = dot * inv_sqrt_hd;
                    attn[row_off + tp] = sc;
                    if sc > max_s {
                        max_s = sc;
                    }
                }
                let mut sum_e = 0.0_f32;
                for tp in 0..=t {
                    let e = (attn[row_off + tp] - max_s).exp();
                    attn[row_off + tp] = e;
                    sum_e += e;
                }
                for tp in 0..=t {
                    attn[row_off + tp] /= sum_e.max(1e-8);
                }
                for d in 0..hd {
                    let mut acc = 0.0_f32;
                    for tp in 0..=t {
                        acc += attn[row_off + tp] * v[tp * half + hd_off + d];
                    }
                    ctx[t * half + hd_off + d] = acc;
                }
            }
        }
        let mut out = backend.matmul_nt(&ctx, &self.wo, seq_len, half, half);
        for t in 0..seq_len {
            for d in 0..half {
                out[t * half + d] += self.bo[d];
            }
        }
        (
            out,
            AttnCache {
                x_norm,
                rms_inv,
                kv_in,
                q,
                k,
                v,
                attn,
                ctx,
            },
        )
    }

    fn forward_seq(
        &self,
        x: &[f32],
        g_ssm: &[f32],
        seq_len: usize,
        half: usize,
        backend: &mut HybridComputeBackend,
    ) -> Vec<f32> {
        self.forward_seq_cached(x, g_ssm, seq_len, half, backend).0
    }

    #[allow(clippy::too_many_arguments)]
    fn backward_seq(
        &self,
        x: &[f32],
        g_ssm: &[f32],
        cache: &AttnCache,
        dout: &[f32],
        seq_len: usize,
        half: usize,
        grad: &mut CausalAttnSplatBranch,
        dg_ssm: &mut [f32],
        backend: &mut HybridComputeBackend,
    ) -> Vec<f32> {
        for t in 0..seq_len {
            for d in 0..half {
                grad.bo[d] += dout[t * half + d];
            }
        }
        let dout_t = transpose_f32(dout, seq_len, half);
        let dwo = backend.matmul_nn(&dout_t, &cache.ctx, half, half, seq_len);
        for i in 0..grad.wo.len() {
            grad.wo[i] += dwo[i];
        }
        let dctx = backend.matmul_nn(dout, &self.wo, seq_len, half, half);

        let hd = half / self.n_heads;
        let inv_sqrt_hd = 1.0 / (hd.max(1) as f32).sqrt();
        let mut dq = vec![0.0_f32; seq_len * half];
        let mut dk = vec![0.0_f32; seq_len * half];
        let mut dv = vec![0.0_f32; seq_len * half];
        for h in 0..self.n_heads {
            let hd_off = h * hd;
            for t in 0..seq_len {
                let row_off = (h * seq_len + t) * seq_len;
                let mut d_probs = vec![0.0_f32; t + 1];
                let mut dot_sp = 0.0_f32;
                for tp in 0..=t {
                    let p = cache.attn[row_off + tp];
                    let mut dp = 0.0_f32;
                    for d in 0..hd {
                        let dc = dctx[t * half + hd_off + d];
                        dp += dc * cache.v[tp * half + hd_off + d];
                        dv[tp * half + hd_off + d] += p * dc;
                    }
                    d_probs[tp] = dp;
                    dot_sp += p * dp;
                }
                for tp in 0..=t {
                    let p = cache.attn[row_off + tp];
                    let ds = p * (d_probs[tp] - dot_sp) * inv_sqrt_hd;
                    for d in 0..hd {
                        dq[t * half + hd_off + d] += ds * cache.k[tp * half + hd_off + d];
                        dk[tp * half + hd_off + d] += ds * cache.q[t * half + hd_off + d];
                    }
                }
            }
        }
        apply_rope_bwd(&mut dq, seq_len, half, self.n_heads);
        apply_rope_bwd(&mut dk, seq_len, half, self.n_heads);

        let dq_t = transpose_f32(&dq, seq_len, half);
        let dk_t = transpose_f32(&dk, seq_len, half);
        let dv_t = transpose_f32(&dv, seq_len, half);
        let dwq = backend.matmul_nn(&dq_t, &cache.x_norm, half, half, seq_len);
        let dwk = backend.matmul_nn(&dk_t, &cache.kv_in, half, half, seq_len);
        let dwv = backend.matmul_nn(&dv_t, &cache.kv_in, half, half, seq_len);
        for i in 0..half * half {
            grad.wq[i] += dwq[i];
            grad.wk[i] += dwk[i];
            grad.wv[i] += dwv[i];
        }
        let dx_norm_q = backend.matmul_nn(&dq, &self.wq, seq_len, half, half);
        let dkv_k = backend.matmul_nn(&dk, &self.wk, seq_len, half, half);
        let dkv_v = backend.matmul_nn(&dv, &self.wv, seq_len, half, half);
        let mut dkv_in = vec![0.0_f32; seq_len * half];
        for i in 0..dkv_in.len() {
            dkv_in[i] = dkv_k[i] + dkv_v[i];
        }
        let dkv_t = transpose_f32(&dkv_in, seq_len, half);
        let dw_skv = backend.matmul_nn(&dkv_t, g_ssm, half, half, seq_len);
        for i in 0..grad.splat_kv_w.len() {
            grad.splat_kv_w[i] += dw_skv[i];
        }
        let dg_from_kv = backend.matmul_nn(&dkv_in, &self.splat_kv_w, seq_len, half, half);
        for i in 0..dg_ssm.len() {
            dg_ssm[i] += dg_from_kv[i];
        }
        let mut dx_norm = vec![0.0_f32; seq_len * half];
        for i in 0..dx_norm.len() {
            dx_norm[i] = dx_norm_q[i] + dkv_in[i];
        }
        rms_norm_bwd(x, &self.rms_g, &cache.rms_inv, &dx_norm, seq_len, half, &mut grad.rms_g)
    }
}

#[derive(Clone, Debug)]
pub struct ConvSplatRotorBranch {
    pub rms_g: Vec<f32>,
    pub conv_w: Vec<f32>,
    pub splat_g_w: Vec<f32>,
    pub w1: Vec<f32>,
    pub b1: Vec<f32>,
    pub w2: Vec<f32>,
    pub b2: Vec<f32>,
}

struct ConvBranchCache {
    x_norm: Vec<f32>,
    rms_inv: Vec<f32>,
    conv_out: Vec<f32>,
    h1: Vec<f32>,
    h1_act: Vec<f32>,
}

impl ConvSplatRotorBranch {
    fn new(half: usize, rng: &mut Rng) -> Self {
        let s = (1.0 / (half.max(1) as f32).sqrt()).min(0.15);
        Self {
            rms_g: vec![1.0; half],
            conv_w: rng.init_vec(half * CONV_K, 0.05),
            splat_g_w: rng.init_vec(half * half, s * 0.5),
            w1: rng.init_vec(half * half, s),
            b1: vec![0.0; half],
            w2: rng.init_vec(half * half, s * 0.5),
            b2: vec![0.0; half],
        }
    }

    fn zero_like(&self) -> Self {
        Self {
            rms_g: vec![0.0; self.rms_g.len()],
            conv_w: vec![0.0; self.conv_w.len()],
            splat_g_w: vec![0.0; self.splat_g_w.len()],
            w1: vec![0.0; self.w1.len()],
            b1: vec![0.0; self.b1.len()],
            w2: vec![0.0; self.w2.len()],
            b2: vec![0.0; self.b2.len()],
        }
    }

    fn for_each_mut(&mut self, mut f: impl FnMut(&mut Vec<f32>)) {
        f(&mut self.rms_g);
        f(&mut self.conv_w);
        f(&mut self.splat_g_w);
        f(&mut self.w1);
        f(&mut self.b1);
        f(&mut self.w2);
        f(&mut self.b2);
    }

    fn for_each(&self, mut f: impl FnMut(&[f32])) {
        f(&self.rms_g);
        f(&self.conv_w);
        f(&self.splat_g_w);
        f(&self.w1);
        f(&self.b1);
        f(&self.w2);
        f(&self.b2);
    }

    fn param_count(&self) -> usize {
        let mut n = 0;
        self.for_each(|v| n += v.len());
        n
    }

    fn forward_seq_cached(
        &self,
        x: &[f32],
        g_ssm: &[f32],
        seq_len: usize,
        half: usize,
        backend: &mut HybridComputeBackend,
    ) -> (Vec<f32>, ConvBranchCache) {
        let (x_norm, rms_inv) = rms_norm_fwd(x, &self.rms_g, seq_len, half);
        let g_proj = backend.matmul_nt(g_ssm, &self.splat_g_w, seq_len, half, half);
        let n = seq_len * half;
        let mut conv_out = vec![0.0_f32; n];
        for t in 0..seq_len {
            for d in 0..half {
                let mut acc = g_proj[t * half + d];
                for k in 0..CONV_K {
                    let src_t = t as isize - (CONV_K - 1 - k) as isize;
                    if src_t >= 0 {
                        acc += x_norm[src_t as usize * half + d] * self.conv_w[d * CONV_K + k];
                    }
                }
                conv_out[t * half + d] = acc;
            }
        }
        let mut h1 = backend.matmul_nt(&conv_out, &self.w1, seq_len, half, half);
        let mut h1_act = vec![0.0_f32; n];
        for t in 0..seq_len {
            for d in 0..half {
                let z = h1[t * half + d] + self.b1[d];
                h1[t * half + d] = z;
                h1_act[t * half + d] = silu(z);
            }
        }
        let mut out = backend.matmul_nt(&h1_act, &self.w2, seq_len, half, half);
        for t in 0..seq_len {
            for d in 0..half {
                out[t * half + d] += self.b2[d];
            }
        }
        (
            out,
            ConvBranchCache {
                x_norm,
                rms_inv,
                conv_out,
                h1,
                h1_act,
            },
        )
    }

    fn forward_seq(
        &self,
        x: &[f32],
        g_ssm: &[f32],
        seq_len: usize,
        half: usize,
        backend: &mut HybridComputeBackend,
    ) -> Vec<f32> {
        self.forward_seq_cached(x, g_ssm, seq_len, half, backend).0
    }

    #[allow(clippy::too_many_arguments)]
    fn backward_seq(
        &self,
        x: &[f32],
        g_ssm: &[f32],
        cache: &ConvBranchCache,
        dout: &[f32],
        seq_len: usize,
        half: usize,
        grad: &mut ConvSplatRotorBranch,
        dg_ssm: &mut [f32],
        backend: &mut HybridComputeBackend,
    ) -> Vec<f32> {
        let n = seq_len * half;
        for t in 0..seq_len {
            for d in 0..half {
                grad.b2[d] += dout[t * half + d];
            }
        }
        let dout_t = transpose_f32(dout, seq_len, half);
        let dw2 = backend.matmul_nn(&dout_t, &cache.h1_act, half, half, seq_len);
        for i in 0..grad.w2.len() {
            grad.w2[i] += dw2[i];
        }
        let d_h1_act = backend.matmul_nn(dout, &self.w2, seq_len, half, half);
        let mut d_h1 = vec![0.0_f32; n];
        for i in 0..n {
            let z = cache.h1[i];
            let sig = sigmoid(z);
            d_h1[i] = d_h1_act[i] * sig * (1.0 + z * (1.0 - sig));
        }
        for t in 0..seq_len {
            for d in 0..half {
                grad.b1[d] += d_h1[t * half + d];
            }
        }
        let dh1_t = transpose_f32(&d_h1, seq_len, half);
        let dw1 = backend.matmul_nn(&dh1_t, &cache.conv_out, half, half, seq_len);
        for i in 0..grad.w1.len() {
            grad.w1[i] += dw1[i];
        }
        let d_conv_out = backend.matmul_nn(&d_h1, &self.w1, seq_len, half, half);

        let dconv_t = transpose_f32(&d_conv_out, seq_len, half);
        let dw_sg = backend.matmul_nn(&dconv_t, g_ssm, half, half, seq_len);
        for i in 0..grad.splat_g_w.len() {
            grad.splat_g_w[i] += dw_sg[i];
        }
        let dg_from_conv = backend.matmul_nn(&d_conv_out, &self.splat_g_w, seq_len, half, half);
        for i in 0..dg_ssm.len() {
            dg_ssm[i] += dg_from_conv[i];
        }

        let mut d_x_norm = vec![0.0_f32; n];
        for t in 0..seq_len {
            for d in 0..half {
                let g = d_conv_out[t * half + d];
                for k in 0..CONV_K {
                    let src_t = t as isize - (CONV_K - 1 - k) as isize;
                    if src_t >= 0 {
                        let st = src_t as usize;
                        grad.conv_w[d * CONV_K + k] += g * cache.x_norm[st * half + d];
                        d_x_norm[st * half + d] += g * self.conv_w[d * CONV_K + k];
                    }
                }
            }
        }
        rms_norm_bwd(x, &self.rms_g, &cache.rms_inv, &d_x_norm, seq_len, half, &mut grad.rms_g)
    }
}

#[derive(Clone, Debug)]
pub struct RevAttnSplatRotorLayer {
    pub f: CausalAttnSplatBranch,
    pub g: ConvSplatRotorBranch,
}

impl RevAttnSplatRotorLayer {
    fn new(half: usize, rng: &mut Rng) -> Self {
        Self {
            f: CausalAttnSplatBranch::new(half, rng),
            g: ConvSplatRotorBranch::new(half, rng),
        }
    }
    fn zero_like(&self) -> Self {
        Self {
            f: self.f.zero_like(),
            g: self.g.zero_like(),
        }
    }
    fn for_each_mut(&mut self, mut f: impl FnMut(&mut Vec<f32>)) {
        self.f.for_each_mut(&mut f);
        self.g.for_each_mut(&mut f);
    }
    fn for_each(&self, mut f: impl FnMut(&[f32])) {
        self.f.for_each(&mut f);
        self.g.for_each(&mut f);
    }
    fn param_count(&self) -> usize {
        self.f.param_count() + self.g.param_count()
    }
}

// ---------------------------------------------------------------------------
// Tier 3: Cross-Block Vertical `MetaMetaAttention` (K_STRATA = 5)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct MetaMetaAttention {
    pub rms_g: Vec<f32>,
    pub ssm_spatial_stratum_w: Vec<f32>,  // [D * half]
    pub ssm_temporal_stratum_w: Vec<f32>, // [D * half]
    pub wq: Vec<f32>,                     // [D * D]
    pub wk: Vec<f32>,                     // [D * D]
    pub wv: Vec<f32>,                     // [D * D]
    pub wo: Vec<f32>,                     // [D * D]
    pub vert_bias: Vec<f32>,              // [N_MM_HEADS * K_STRATA]
}

pub struct MetaMetaCache {
    seq_len: usize,
    d_model: usize,
    half: usize,
    g_raw: Vec<f32>,
    temp_delta: Vec<f32>,
    strata: [Vec<f32>; K_STRATA],
    strata_norm: [Vec<f32>; K_STRATA],
    strata_inv: [Vec<f32>; K_STRATA],
    q: Vec<f32>,
    k: [Vec<f32>; K_STRATA],
    v: [Vec<f32>; K_STRATA],
    attn: Vec<f32>, // [S * N_MM_HEADS * K_STRATA]
    ctx: Vec<f32>,
}

impl MetaMetaAttention {
    fn new(d_model: usize, half: usize, rng: &mut Rng) -> Self {
        let sd = (1.0 / (d_model.max(1) as f32).sqrt()).min(0.12);
        let sh = (1.0 / (half.max(1) as f32).sqrt()).min(0.12);
        Self {
            rms_g: vec![1.0; d_model],
            ssm_spatial_stratum_w: rng.init_vec(d_model * half, sh * 0.5),
            ssm_temporal_stratum_w: rng.init_vec(d_model * half, sh * 0.5),
            wq: rng.init_vec(d_model * d_model, sd),
            wk: rng.init_vec(d_model * d_model, sd),
            wv: rng.init_vec(d_model * d_model, sd),
            wo: rng.init_vec(d_model * d_model, sd * 0.5),
            vert_bias: vec![0.0; N_MM_HEADS * K_STRATA],
        }
    }

    fn zero_like(&self) -> Self {
        Self {
            rms_g: vec![0.0; self.rms_g.len()],
            ssm_spatial_stratum_w: vec![0.0; self.ssm_spatial_stratum_w.len()],
            ssm_temporal_stratum_w: vec![0.0; self.ssm_temporal_stratum_w.len()],
            wq: vec![0.0; self.wq.len()],
            wk: vec![0.0; self.wk.len()],
            wv: vec![0.0; self.wv.len()],
            wo: vec![0.0; self.wo.len()],
            vert_bias: vec![0.0; self.vert_bias.len()],
        }
    }

    fn for_each_mut(&mut self, mut f: impl FnMut(&mut Vec<f32>)) {
        f(&mut self.rms_g);
        f(&mut self.ssm_spatial_stratum_w);
        f(&mut self.ssm_temporal_stratum_w);
        f(&mut self.wq);
        f(&mut self.wk);
        f(&mut self.wv);
        f(&mut self.wo);
        f(&mut self.vert_bias);
    }

    fn for_each(&self, mut f: impl FnMut(&[f32])) {
        f(&self.rms_g);
        f(&self.ssm_spatial_stratum_w);
        f(&self.ssm_temporal_stratum_w);
        f(&self.wq);
        f(&self.wk);
        f(&self.wv);
        f(&self.wo);
        f(&self.vert_bias);
    }

    fn param_count(&self) -> usize {
        let mut n = 0;
        self.for_each(|v| n += v.len());
        n
    }

    fn forward_cached(
        &self,
        g_raw: &[f32],
        temp_delta: &[f32],
        b1: &[f32],
        b2: &[f32],
        b3: &[f32],
        seq_len: usize,
        d_model: usize,
        half: usize,
        backend: &mut HybridComputeBackend,
    ) -> (Vec<f32>, MetaMetaCache) {
        let s0 = backend.matmul_nt(g_raw, &self.ssm_spatial_stratum_w, seq_len, d_model, half);
        let s1 = backend.matmul_nt(temp_delta, &self.ssm_temporal_stratum_w, seq_len, d_model, half);
        let strata: [Vec<f32>; K_STRATA] = [s0, s1, b1.to_vec(), b2.to_vec(), b3.to_vec()];
        // RMS-normalize all strata before Q/K/V so deeper residual blocks (e.g. Block 3)
        // cannot dominate vertical MetaMetaAttention purely via L2 magnitude accumulation.
        let mut strata_norm: [Vec<f32>; K_STRATA] = std::array::from_fn(|_| Vec::new());
        let mut strata_inv: [Vec<f32>; K_STRATA] = std::array::from_fn(|_| Vec::new());
        for st in 0..K_STRATA {
            let (sn, si) = rms_norm_fwd(&strata[st], &self.rms_g, seq_len, d_model);
            strata_norm[st] = sn;
            strata_inv[st] = si;
        }
        let q = backend.matmul_nt(&strata_norm[4], &self.wq, seq_len, d_model, d_model);
        let k: [Vec<f32>; K_STRATA] = std::array::from_fn(|idx| {
            backend.matmul_nt(&strata_norm[idx], &self.wk, seq_len, d_model, d_model)
        });
        let v: [Vec<f32>; K_STRATA] = std::array::from_fn(|idx| {
            backend.matmul_nt(&strata_norm[idx], &self.wv, seq_len, d_model, d_model)
        });

        let hd = d_model / N_MM_HEADS;
        let inv_sqrt_hd = 1.0 / (hd.max(1) as f32).sqrt();
        let mut attn = vec![0.0_f32; seq_len * N_MM_HEADS * K_STRATA];
        let mut ctx = vec![0.0_f32; seq_len * d_model];
        for t in 0..seq_len {
            for h in 0..N_MM_HEADS {
                let hd_off = h * hd;
                let a_off = (t * N_MM_HEADS + h) * K_STRATA;
                let mut max_s = f32::NEG_INFINITY;
                for st in 0..K_STRATA {
                    let mut dot = 0.0_f32;
                    for d in 0..hd {
                        dot += q[t * d_model + hd_off + d] * k[st][t * d_model + hd_off + d];
                    }
                    let sc = dot * inv_sqrt_hd + self.vert_bias[h * K_STRATA + st];
                    attn[a_off + st] = sc;
                    if sc > max_s {
                        max_s = sc;
                    }
                }
                let mut sum_e = 0.0_f32;
                for st in 0..K_STRATA {
                    let e = (attn[a_off + st] - max_s).exp();
                    attn[a_off + st] = e;
                    sum_e += e;
                }
                for st in 0..K_STRATA {
                    attn[a_off + st] /= sum_e.max(1e-8);
                }
                for d in 0..hd {
                    let mut acc = 0.0_f32;
                    for st in 0..K_STRATA {
                        acc += attn[a_off + st] * v[st][t * d_model + hd_off + d];
                    }
                    ctx[t * d_model + hd_off + d] = acc;
                }
            }
        }
        let proj = backend.matmul_nt(&ctx, &self.wo, seq_len, d_model, d_model);
        let mut out = strata[4].clone();
        for i in 0..out.len() {
            out[i] += proj[i];
        }
        (
            out,
            MetaMetaCache {
                seq_len,
                d_model,
                half,
                g_raw: g_raw.to_vec(),
                temp_delta: temp_delta.to_vec(),
                strata,
                strata_norm,
                strata_inv,
                q,
                k,
                v,
                attn,
                ctx,
            },
        )
    }

    fn backward(
        &self,
        cache: &MetaMetaCache,
        dout: &[f32],
        grads: &mut MetaMetaAttention,
        backend: &mut HybridComputeBackend,
    ) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
        let s = cache.seq_len;
        let d_model = cache.d_model;
        let half = cache.half;
        let dout_t = transpose_f32(dout, s, d_model);
        let dwo = backend.matmul_nn(&dout_t, &cache.ctx, d_model, d_model, s);
        for i in 0..grads.wo.len() {
            grads.wo[i] += dwo[i];
        }
        let dctx = backend.matmul_nn(dout, &self.wo, s, d_model, d_model);

        let hd = d_model / N_MM_HEADS;
        let inv_sqrt_hd = 1.0 / (hd.max(1) as f32).sqrt();
        let mut dq = vec![0.0_f32; s * d_model];
        let mut dk: [Vec<f32>; K_STRATA] = std::array::from_fn(|_| vec![0.0_f32; s * d_model]);
        let mut dv: [Vec<f32>; K_STRATA] = std::array::from_fn(|_| vec![0.0_f32; s * d_model]);

        for t in 0..s {
            for h in 0..N_MM_HEADS {
                let hd_off = h * hd;
                let a_off = (t * N_MM_HEADS + h) * K_STRATA;
                let mut dp = [0.0_f32; K_STRATA];
                let mut dot_sp = 0.0_f32;
                for st in 0..K_STRATA {
                    let w = cache.attn[a_off + st];
                    let mut acc = 0.0_f32;
                    for d in 0..hd {
                        let dc = dctx[t * d_model + hd_off + d];
                        acc += dc * cache.v[st][t * d_model + hd_off + d];
                        dv[st][t * d_model + hd_off + d] += w * dc;
                    }
                    dp[st] = acc;
                    dot_sp += w * acc;
                }
                for st in 0..K_STRATA {
                    let w = cache.attn[a_off + st];
                    let ds = w * (dp[st] - dot_sp);
                    grads.vert_bias[h * K_STRATA + st] += ds;
                    let ds_q = ds * inv_sqrt_hd;
                    for d in 0..hd {
                        dq[t * d_model + hd_off + d] += ds_q * cache.k[st][t * d_model + hd_off + d];
                        dk[st][t * d_model + hd_off + d] += ds_q * cache.q[t * d_model + hd_off + d];
                    }
                }
            }
        }

        let dq_t = transpose_f32(&dq, s, d_model);
        let dwq = backend.matmul_nn(&dq_t, &cache.strata_norm[4], d_model, d_model, s);
        for i in 0..grads.wq.len() {
            grads.wq[i] += dwq[i];
        }
        let dq_norm = backend.matmul_nn(&dq, &self.wq, s, d_model, d_model);
        let mut d_strata: [Vec<f32>; K_STRATA] = std::array::from_fn(|_| vec![0.0_f32; s * d_model]);
        for i in 0..s * d_model {
            d_strata[4][i] += dout[i];
        }
        for st in 0..K_STRATA {
            let dk_t = transpose_f32(&dk[st], s, d_model);
            let dv_t = transpose_f32(&dv[st], s, d_model);
            let dwk = backend.matmul_nn(&dk_t, &cache.strata_norm[st], d_model, d_model, s);
            let dwv = backend.matmul_nn(&dv_t, &cache.strata_norm[st], d_model, d_model, s);
            for i in 0..d_model * d_model {
                grads.wk[i] += dwk[i];
                grads.wv[i] += dwv[i];
            }
            let dsk = backend.matmul_nn(&dk[st], &self.wk, s, d_model, d_model);
            let dsv = backend.matmul_nn(&dv[st], &self.wv, s, d_model, d_model);
            let mut dsn = vec![0.0_f32; s * d_model];
            for i in 0..s * d_model {
                dsn[i] = dsk[i] + dsv[i] + if st == 4 { dq_norm[i] } else { 0.0 };
            }
            let ds_raw = rms_norm_bwd(
                &cache.strata[st],
                &self.rms_g,
                &cache.strata_inv[st],
                &dsn,
                s,
                d_model,
                &mut grads.rms_g,
            );
            for i in 0..s * d_model {
                d_strata[st][i] += ds_raw[i];
            }
        }

        let ds0_t = transpose_f32(&d_strata[0], s, d_model);
        let dw_sp = backend.matmul_nn(&ds0_t, &cache.g_raw, d_model, half, s);
        for i in 0..grads.ssm_spatial_stratum_w.len() {
            grads.ssm_spatial_stratum_w[i] += dw_sp[i];
        }
        let dg_raw = backend.matmul_nn(&d_strata[0], &self.ssm_spatial_stratum_w, s, half, d_model);

        let ds1_t = transpose_f32(&d_strata[1], s, d_model);
        let dw_tm = backend.matmul_nn(&ds1_t, &cache.temp_delta, d_model, half, s);
        for i in 0..grads.ssm_temporal_stratum_w.len() {
            grads.ssm_temporal_stratum_w[i] += dw_tm[i];
        }
        let d_temp_delta = backend.matmul_nn(&d_strata[1], &self.ssm_temporal_stratum_w, s, half, d_model);

        let db1 = std::mem::take(&mut d_strata[2]);
        let db2 = std::mem::take(&mut d_strata[3]);
        let db3 = std::mem::take(&mut d_strata[4]);
        (dg_raw, d_temp_delta, db1, db2, db3)
    }
}

// ---------------------------------------------------------------------------
// Complete Pure-Rust v0.9 Hierarchical Model (`T13V09RS` v3)
// ---------------------------------------------------------------------------

// Grace `v0.a` Live Heterogeneous Nano-Expert Ecology (`Depth x Width x Device`)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct LiveNanoExpert {
    pub expert_id: u64,
    pub niche_id: u32,
    pub shape: ExpertShapeSpec,
    pub w_in: Vec<f32>,         // [width * d_bus]
    pub layers_w: Vec<Vec<f32>>, // depth x [width * width]
    pub w_out: Vec<f32>,        // [d_bus * width] (zero-init for zero-shock insertion)
    pub ema_loss: f32,
    pub ema_audit: f32,
    pub age_steps: usize,
    pub last_marginal_delta: f32,
}

pub struct ExpertCache {
    h_pre: Vec<Vec<f32>>,
    h_act: Vec<Vec<f32>>,
    out: Vec<f32>,
}

impl LiveNanoExpert {
    fn new(expert_id: u64, niche_id: u32, d_bus: usize, shape: ExpertShapeSpec, rng: &mut Rng) -> Self {
        let w = shape.width_dim as usize;
        let d = shape.depth_layers as usize;
        let s_in = 0.15 / (d_bus.max(1) as f32).sqrt();
        let s_mid = 0.15 / (w.max(1) as f32).sqrt();
        Self {
            expert_id,
            niche_id,
            shape,
            w_in: rng.init_vec(w * d_bus, s_in),
            layers_w: (0..d).map(|_| rng.init_vec(w * w, s_mid)).collect(),
            w_out: vec![0.0; d_bus * w],
            ema_loss: 5.0,
            ema_audit: 0.0,
            age_steps: 0,
            last_marginal_delta: 0.0,
        }
    }

    fn zero_like(&self) -> Self {
        Self {
            expert_id: self.expert_id,
            niche_id: self.niche_id,
            shape: self.shape,
            w_in: vec![0.0; self.w_in.len()],
            layers_w: self.layers_w.iter().map(|v| vec![0.0; v.len()]).collect(),
            w_out: vec![0.0; self.w_out.len()],
            ema_loss: 0.0,
            ema_audit: 0.0,
            age_steps: 0,
            last_marginal_delta: 0.0,
        }
    }

    fn param_count(&self) -> usize {
        self.w_in.len() + self.layers_w.iter().map(|v| v.len()).sum::<usize>() + self.w_out.len()
    }

    fn for_each(&self, mut f: impl FnMut(&[f32])) {
        f(&self.w_in);
        for v in &self.layers_w {
            f(v);
        }
        f(&self.w_out);
    }

    fn for_each_mut(&mut self, mut f: impl FnMut(&mut Vec<f32>)) {
        f(&mut self.w_in);
        for v in &mut self.layers_w {
            f(v);
        }
        f(&mut self.w_out);
    }

    fn forward_cached(
        &self,
        x_bus: &[f32],
        seq_len: usize,
        d_bus: usize,
        backend: &mut HybridComputeBackend,
    ) -> (Vec<f32>, ExpertCache) {
        let w = self.shape.width_dim as usize;
        let z0 = backend.matmul_nt(x_bus, &self.w_in, seq_len, w, d_bus);
        let mut h_pre = Vec::with_capacity(self.layers_w.len() + 1);
        let mut h_act = Vec::with_capacity(self.layers_w.len() + 1);
        let mut a0 = vec![0.0_f32; z0.len()];
        for i in 0..z0.len() {
            a0[i] = silu(z0[i]);
        }
        h_pre.push(z0);
        h_act.push(a0);
        for lw in &self.layers_w {
            let prev = h_act.last().unwrap();
            let z = backend.matmul_nt(prev, lw, seq_len, w, w);
            let mut a = vec![0.0_f32; z.len()];
            for i in 0..z.len() {
                a[i] = prev[i] + silu(z[i]);
            }
            h_pre.push(z);
            h_act.push(a);
        }
        let last = h_act.last().unwrap();
        let out = backend.matmul_nt(last, &self.w_out, seq_len, d_bus, w);
        (out.clone(), ExpertCache { h_pre, h_act, out })
    }

    fn backward(
        &self,
        x_bus: &[f32],
        cache: &ExpertCache,
        dout: &[f32],
        seq_len: usize,
        d_bus: usize,
        grad: &mut LiveNanoExpert,
        backend: &mut HybridComputeBackend,
    ) -> Vec<f32> {
        let w = self.shape.width_dim as usize;
        let denom = (seq_len as f32).max(1.0);
        let mut dot_m = 0.0_f32;
        for i in 0..cache.out.len().min(dout.len()) {
            dot_m += dout[i] * cache.out[i];
        }
        grad.last_marginal_delta += dot_m / denom;
        let last_act = cache.h_act.last().unwrap();
        let dout_t = transpose_f32(dout, seq_len, d_bus);
        let dw_out = backend.matmul_nn(&dout_t, last_act, d_bus, w, seq_len);
        for i in 0..grad.w_out.len() {
            grad.w_out[i] += dw_out[i];
        }
        let mut da = backend.matmul_nn(dout, &self.w_out, seq_len, w, d_bus);
        for li in (0..self.layers_w.len()).rev() {
            let z = &cache.h_pre[li + 1];
            let prev = &cache.h_act[li];
            let mut dz = vec![0.0_f32; z.len()];
            for i in 0..z.len() {
                let sig = sigmoid(z[i]);
                dz[i] = da[i] * sig * (1.0 + z[i] * (1.0 - sig));
            }
            let dz_t = transpose_f32(&dz, seq_len, w);
            let dw = backend.matmul_nn(&dz_t, prev, w, w, seq_len);
            for i in 0..grad.layers_w[li].len() {
                grad.layers_w[li][i] += dw[i];
            }
            let d_prev = backend.matmul_nn(&dz, &self.layers_w[li], seq_len, w, w);
            for i in 0..da.len() {
                da[i] += d_prev[i];
            }
        }
        let z0 = &cache.h_pre[0];
        let mut dz0 = vec![0.0_f32; z0.len()];
        for i in 0..z0.len() {
            let sig = sigmoid(z0[i]);
            dz0[i] = da[i] * sig * (1.0 + z0[i] * (1.0 - sig));
        }
        let dz0_t = transpose_f32(&dz0, seq_len, w);
        let dw_in = backend.matmul_nn(&dz0_t, x_bus, w, d_bus, seq_len);
        for i in 0..grad.w_in.len() {
            grad.w_in[i] += dw_in[i];
        }
        backend.matmul_nn(&dz0, &self.w_in, seq_len, d_bus, w)
    }
}

fn default_competing_experts(d_bus: usize, rng: &mut Rng) -> Vec<LiveNanoExpert> {
    let specs: [(u64, u32, ExpertShapeSpec); 4] = [
        // Tall-Thin Serial Chain (logic/parsing) — niche 0
        (1, 0, ExpertShapeSpec {
            depth_layers: 4, width_dim: 64, seam_stride: 4, heads: 4,
            placement: ComputePlacement::GpuVramResident, precision: WeightPrecision::Bf16,
        }),
        // Balanced Geometric (prose/rules/physics) — niche 1
        (2, 1, ExpertShapeSpec {
            depth_layers: 2, width_dim: 128, seam_stride: 4, heads: 4,
            placement: ComputePlacement::GpuVramResident, precision: WeightPrecision::Bf16,
        }),
        // Short-Wide Associative (min serial hops) — niche 2
        (3, 2, ExpertShapeSpec {
            depth_layers: 1, width_dim: 256, seam_stride: 2, heads: 4,
            placement: ComputePlacement::GpuVramResident, precision: WeightPrecision::Bf16,
        }),
        // Lean Slimmer Parasite (CPU lane + 2-bit ternary) — niche 3
        (4, 3, ExpertShapeSpec {
            depth_layers: 1, width_dim: 32, seam_stride: 2, heads: 2,
            placement: ComputePlacement::CpuRamLane, precision: WeightPrecision::Ternary2Bit,
        }),
    ];
    specs
        .into_iter()
        .map(|(id, niche, sh)| LiveNanoExpert::new(id, niche, d_bus, sh, rng))
        .collect()
}

#[derive(Clone, Debug)]
pub struct LiveExpertLobe {
    pub lobe_id: u64,
    pub niche_id: u32,
    pub anchor_portolan_id: u64,
    pub w_in: Vec<f32>,    // [D_LOBE * d_bus]
    pub logit_a: Vec<f32>, // [D_LOBE]
    pub wq: Vec<f32>,      // [D_LOBE * D_LOBE]
    pub wk: Vec<f32>,      // [D_LOBE * D_LOBE]
    pub wv: Vec<f32>,      // [D_LOBE * D_LOBE]
    pub w_out: Vec<f32>,   // [d_bus * D_LOBE] (zero-init for zero-shock birth)
}

pub struct LobeCache {
    u_pre: Vec<f32>,
    u: Vec<f32>,
    s: Vec<f32>,
    q: Vec<f32>,
    k: Vec<f32>,
    v: Vec<f32>,
    attn: Vec<f32>, // [seq_len * seq_len]
    ctx: Vec<f32>,
}

impl LiveExpertLobe {
    pub(crate) fn new(lobe_id: u64, niche_id: u32, anchor_portolan_id: u64, d_bus: usize, rng: &mut Rng) -> Self {
        let s_in = 0.12 / (d_bus.max(1) as f32).sqrt();
        let s_qkv = 0.12 / (D_LOBE as f32).sqrt();
        Self {
            lobe_id,
            niche_id,
            anchor_portolan_id,
            w_in: rng.init_vec(D_LOBE * d_bus, s_in),
            logit_a: vec![0.5; D_LOBE],
            wq: rng.init_vec(D_LOBE * D_LOBE, s_qkv),
            wk: rng.init_vec(D_LOBE * D_LOBE, s_qkv),
            wv: rng.init_vec(D_LOBE * D_LOBE, s_qkv),
            w_out: vec![0.0; d_bus * D_LOBE],
        }
    }

    pub fn zero_like(&self) -> Self {
        Self {
            lobe_id: self.lobe_id,
            niche_id: self.niche_id,
            anchor_portolan_id: self.anchor_portolan_id,
            w_in: vec![0.0; self.w_in.len()],
            logit_a: vec![0.0; self.logit_a.len()],
            wq: vec![0.0; self.wq.len()],
            wk: vec![0.0; self.wk.len()],
            wv: vec![0.0; self.wv.len()],
            w_out: vec![0.0; self.w_out.len()],
        }
    }

    pub fn param_count(&self) -> usize {
        self.w_in.len() + self.logit_a.len() + self.wq.len() + self.wk.len() + self.wv.len() + self.w_out.len()
    }

    pub fn for_each(&self, mut f: impl FnMut(&[f32])) {
        f(&self.w_in);
        f(&self.logit_a);
        f(&self.wq);
        f(&self.wk);
        f(&self.wv);
        f(&self.w_out);
    }

    pub fn for_each_mut(&mut self, mut f: impl FnMut(&mut Vec<f32>)) {
        f(&mut self.w_in);
        f(&mut self.logit_a);
        f(&mut self.wq);
        f(&mut self.wk);
        f(&mut self.wv);
        f(&mut self.w_out);
    }

    pub fn forward_cached(
        &self,
        x_bus: &[f32],
        seq_len: usize,
        d_bus: usize,
        backend: &mut HybridComputeBackend,
    ) -> (Vec<f32>, LobeCache) {
        let u_pre = backend.matmul_nt(x_bus, &self.w_in, seq_len, D_LOBE, d_bus);
        let mut u = vec![0.0_f32; u_pre.len()];
        for i in 0..u_pre.len() {
            u[i] = silu(u_pre[i]);
        }
        let mut s = vec![0.0_f32; seq_len * D_LOBE];
        for d in 0..D_LOBE {
            let a = sigmoid(self.logit_a[d]);
            let mut prev = 0.0_f32;
            for t in 0..seq_len {
                let ut = u[t * D_LOBE + d].tanh();
                let st = a * prev + (1.0 - a) * ut;
                s[t * D_LOBE + d] = st;
                prev = st;
            }
        }
        let q = backend.matmul_nt(&s, &self.wq, seq_len, D_LOBE, D_LOBE);
        let k = backend.matmul_nt(&s, &self.wk, seq_len, D_LOBE, D_LOBE);
        let v = backend.matmul_nt(&s, &self.wv, seq_len, D_LOBE, D_LOBE);
        let scale = 1.0 / (D_LOBE as f32).sqrt();
        let mut attn = vec![0.0_f32; seq_len * seq_len];
        let mut ctx = vec![0.0_f32; seq_len * D_LOBE];
        for t in 0..seq_len {
            let mut max_s = f32::NEG_INFINITY;
            for tau in 0..=t {
                let mut dot = 0.0_f32;
                for d in 0..D_LOBE {
                    dot += q[t * D_LOBE + d] * k[tau * D_LOBE + d];
                }
                let sc = dot * scale;
                attn[t * seq_len + tau] = sc;
                if sc > max_s {
                    max_s = sc;
                }
            }
            let mut sum_e = 0.0_f32;
            for tau in 0..=t {
                let e = (attn[t * seq_len + tau] - max_s).exp();
                attn[t * seq_len + tau] = e;
                sum_e += e;
            }
            for tau in 0..=t {
                attn[t * seq_len + tau] /= sum_e.max(1e-8);
            }
            for d in 0..D_LOBE {
                let mut acc = 0.0_f32;
                for tau in 0..=t {
                    acc += attn[t * seq_len + tau] * v[tau * D_LOBE + d];
                }
                ctx[t * D_LOBE + d] = acc;
            }
        }
        let out = backend.matmul_nt(&ctx, &self.w_out, seq_len, d_bus, D_LOBE);
        (out, LobeCache { u_pre, u, s, q, k, v, attn, ctx })
    }

    pub fn backward(
        &self,
        x_bus: &[f32],
        cache: &LobeCache,
        dout: &[f32],
        seq_len: usize,
        d_bus: usize,
        grad: &mut LiveExpertLobe,
        backend: &mut HybridComputeBackend,
    ) -> Vec<f32> {
        let dout_t = transpose_f32(dout, seq_len, d_bus);
        let dw_out = backend.matmul_nn(&dout_t, &cache.ctx, d_bus, D_LOBE, seq_len);
        for i in 0..grad.w_out.len() {
            grad.w_out[i] += dw_out[i];
        }
        let dctx = backend.matmul_nn(dout, &self.w_out, seq_len, D_LOBE, d_bus);
        let scale = 1.0 / (D_LOBE as f32).sqrt();
        let mut dq = vec![0.0_f32; seq_len * D_LOBE];
        let mut dk = vec![0.0_f32; seq_len * D_LOBE];
        let mut dv = vec![0.0_f32; seq_len * D_LOBE];
        for t in 0..seq_len {
            let mut dp = vec![0.0_f32; t + 1];
            let mut dot_sp = 0.0_f32;
            for tau in 0..=t {
                let w = cache.attn[t * seq_len + tau];
                let mut acc = 0.0_f32;
                for d in 0..D_LOBE {
                    let dc = dctx[t * D_LOBE + d];
                    acc += dc * cache.v[tau * D_LOBE + d];
                    dv[tau * D_LOBE + d] += w * dc;
                }
                dp[tau] = acc;
                dot_sp += w * acc;
            }
            for tau in 0..=t {
                let w = cache.attn[t * seq_len + tau];
                let ds = w * (dp[tau] - dot_sp) * scale;
                for d in 0..D_LOBE {
                    dq[t * D_LOBE + d] += ds * cache.k[tau * D_LOBE + d];
                    dk[tau * D_LOBE + d] += ds * cache.q[t * D_LOBE + d];
                }
            }
        }
        let dq_t = transpose_f32(&dq, seq_len, D_LOBE);
        let dk_t = transpose_f32(&dk, seq_len, D_LOBE);
        let dv_t = transpose_f32(&dv, seq_len, D_LOBE);
        let dwq = backend.matmul_nn(&dq_t, &cache.s, D_LOBE, D_LOBE, seq_len);
        let dwk = backend.matmul_nn(&dk_t, &cache.s, D_LOBE, D_LOBE, seq_len);
        let dwv = backend.matmul_nn(&dv_t, &cache.s, D_LOBE, D_LOBE, seq_len);
        for i in 0..D_LOBE * D_LOBE {
            grad.wq[i] += dwq[i];
            grad.wk[i] += dwk[i];
            grad.wv[i] += dwv[i];
        }
        let ds_q = backend.matmul_nn(&dq, &self.wq, seq_len, D_LOBE, D_LOBE);
        let ds_k = backend.matmul_nn(&dk, &self.wk, seq_len, D_LOBE, D_LOBE);
        let ds_v = backend.matmul_nn(&dv, &self.wv, seq_len, D_LOBE, D_LOBE);
        let mut ds = vec![0.0_f32; seq_len * D_LOBE];
        for i in 0..ds.len() {
            ds[i] = ds_q[i] + ds_k[i] + ds_v[i];
        }
        let mut du = vec![0.0_f32; seq_len * D_LOBE];
        for d in 0..D_LOBE {
            let a = sigmoid(self.logit_a[d]);
            let mut carry = 0.0_f32;
            for t in (0..seq_len).rev() {
                let idx = t * D_LOBE + d;
                let ds_t = ds[idx] + carry;
                let s_prev = if t > 0 { cache.s[(t - 1) * D_LOBE + d] } else { 0.0 };
                let th = cache.u[idx].tanh();
                grad.logit_a[d] += ds_t * (s_prev - th) * a * (1.0 - a);
                du[idx] = ds_t * (1.0 - a) * (1.0 - th * th);
                carry = ds_t * a;
            }
        }
        let mut du_pre = vec![0.0_f32; seq_len * D_LOBE];
        for i in 0..du.len() {
            let x = cache.u_pre[i];
            let sig = sigmoid(x);
            du_pre[i] = du[i] * sig * (1.0 + x * (1.0 - sig));
        }
        let du_t = transpose_f32(&du_pre, seq_len, D_LOBE);
        let dw_in = backend.matmul_nn(&du_t, x_bus, D_LOBE, d_bus, seq_len);
        for i in 0..grad.w_in.len() {
            grad.w_in[i] += dw_in[i];
        }
        backend.matmul_nn(&du_pre, &self.w_in, seq_len, d_bus, D_LOBE)
    }
}

#[derive(Clone, Debug)]
pub struct PureRustGraceV09Model {
    pub vocab_size: usize,
    pub d_model: usize,
    pub half: usize,
    pub num_layers: usize,
    pub seam_stride: usize,
    pub tok_emb: Vec<f32>,       // [V * D]
    pub byte_emb: Vec<f32>,      // [BYTE_VOCAB * D]
    pub spectral_proj: Vec<f32>, // [SPECTRAL_DIM * D]
    pub splat_proj: Vec<f32>,    // [SPLAT_COND_DIM * D]
    pub tag_emb_w: Vec<f32>,     // [CONTENT_TAG_FEATURE_DIM * D]
    pub ssm: ActiveSplatSpatioTemporalSsm,
    pub layers: Vec<RevAttnSplatRotorLayer>,
    pub meta_meta: MetaMetaAttention,
    pub nano_experts: Vec<LiveNanoExpert>,
    pub lobes: Vec<LiveExpertLobe>,
    pub tag_cls_head: Vec<f32>,  // [CONTENT_TAG_FEATURE_DIM * D]
    pub lm_head: Vec<f32>,       // [V * D]
}

pub struct ModelForwardOut {
    pub y1_final: Vec<f32>,
    pub y2_final: Vec<f32>,
    pub seam_anchors: Vec<(usize, Vec<f32>, Vec<f32>)>,
    pub b1: Vec<f32>,
    pub b2: Vec<f32>,
    pub b3: Vec<f32>,
    pub h_mm: Vec<f32>,
    pub h_final: Vec<f32>,
    pub g_seq: Vec<f32>,
    pub ssm_cache: SpatioTemporalCache,
    pub mm_cache: MetaMetaCache,
    pub expert_caches: Vec<ExpertCache>,
    pub lobe_caches: Vec<LobeCache>,
}

fn concat_halves(y1: &[f32], y2: &[f32], seq_len: usize, half: usize) -> Vec<f32> {
    let d = half * 2;
    let mut out = vec![0.0_f32; seq_len * d];
    for t in 0..seq_len {
        out[t * d..t * d + half].copy_from_slice(&y1[t * half..(t + 1) * half]);
        out[t * d + half..(t + 1) * d].copy_from_slice(&y2[t * half..(t + 1) * half]);
    }
    out
}

fn split_halves(h: &[f32], seq_len: usize, half: usize) -> (Vec<f32>, Vec<f32>) {
    let d = half * 2;
    let mut y1 = vec![0.0_f32; seq_len * half];
    let mut y2 = vec![0.0_f32; seq_len * half];
    for t in 0..seq_len {
        y1[t * half..(t + 1) * half].copy_from_slice(&h[t * d..t * d + half]);
        y2[t * half..(t + 1) * half].copy_from_slice(&h[t * d + half..(t + 1) * d]);
    }
    (y1, y2)
}

impl PureRustGraceV09Model {
    pub fn new(vocab_size: usize, d_model: usize, num_layers: usize, seed: u64) -> Self {
        let mut rng = Rng::new(seed);
        let half = d_model / 2;
        let emb_scale = 0.02_f32;
        Self {
            vocab_size,
            d_model,
            half,
            num_layers,
            seam_stride: 4,
            tok_emb: rng.init_vec(vocab_size * d_model, emb_scale),
            byte_emb: rng.init_vec(BYTE_VOCAB * d_model, emb_scale),
            spectral_proj: rng.init_vec(SPECTRAL_DIM * d_model, emb_scale),
            splat_proj: rng.init_vec(SPLAT_COND_DIM * d_model, emb_scale),
            tag_emb_w: rng.init_vec(CONTENT_TAG_FEATURE_DIM * d_model, emb_scale),
            ssm: ActiveSplatSpatioTemporalSsm::new(d_model, half, &mut rng),
            layers: (0..num_layers)
                .map(|_| RevAttnSplatRotorLayer::new(half, &mut rng))
                .collect(),
            meta_meta: MetaMetaAttention::new(d_model, half, &mut rng),
            nano_experts: default_competing_experts(d_model, &mut rng),
            lobes: Vec::new(),
            tag_cls_head: rng.init_vec(CONTENT_TAG_FEATURE_DIM * d_model, emb_scale),
            lm_head: rng.init_vec(vocab_size * d_model, emb_scale),
        }
    }

    pub fn zero_grads(&self) -> Self {
        Self {
            vocab_size: self.vocab_size,
            d_model: self.d_model,
            half: self.half,
            num_layers: self.num_layers,
            seam_stride: self.seam_stride,
            tok_emb: vec![0.0; self.tok_emb.len()],
            byte_emb: vec![0.0; self.byte_emb.len()],
            spectral_proj: vec![0.0; self.spectral_proj.len()],
            splat_proj: vec![0.0; self.splat_proj.len()],
            tag_emb_w: vec![0.0; self.tag_emb_w.len()],
            ssm: self.ssm.zero_like(),
            layers: self.layers.iter().map(|l| l.zero_like()).collect(),
            meta_meta: self.meta_meta.zero_like(),
            nano_experts: self.nano_experts.iter().map(|e| e.zero_like()).collect(),
            lobes: self.lobes.iter().map(|l| l.zero_like()).collect(),
            tag_cls_head: vec![0.0; self.tag_cls_head.len()],
            lm_head: vec![0.0; self.lm_head.len()],
        }
    }

    pub fn param_count(&self) -> usize {
        self.tok_emb.len()
            + self.byte_emb.len()
            + self.spectral_proj.len()
            + self.splat_proj.len()
            + self.tag_emb_w.len()
            + self.ssm.param_count()
            + self.layers.iter().map(|l| l.param_count()).sum::<usize>()
            + self.meta_meta.param_count()
            + self.nano_experts.iter().map(|e| e.param_count()).sum::<usize>()
            + self.lobes.iter().map(|l| l.param_count()).sum::<usize>()
            + self.tag_cls_head.len()
            + self.lm_head.len()
    }

    pub fn flatten_params(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.param_count());
        out.extend_from_slice(&self.tok_emb);
        out.extend_from_slice(&self.byte_emb);
        out.extend_from_slice(&self.spectral_proj);
        out.extend_from_slice(&self.splat_proj);
        out.extend_from_slice(&self.tag_emb_w);
        self.ssm.for_each(|v| out.extend_from_slice(v));
        for l in &self.layers {
            l.for_each(|v| out.extend_from_slice(v));
        }
        self.meta_meta.for_each(|v| out.extend_from_slice(v));
        for e in &self.nano_experts {
            e.for_each(|v| out.extend_from_slice(v));
        }
        for l in &self.lobes {
            l.for_each(|v| out.extend_from_slice(v));
        }
        out.extend_from_slice(&self.tag_cls_head);
        out.extend_from_slice(&self.lm_head);
        out
    }

    pub fn unflatten_params(&mut self, data: &[f32]) -> Result<(), String> {
        if data.len() != self.param_count() {
            return Err(format!(
                "param count mismatch: expected {}, got {}",
                self.param_count(),
                data.len()
            ));
        }
        let mut off = 0usize;
        let mut copy = |dst: &mut [f32]| {
            dst.copy_from_slice(&data[off..off + dst.len()]);
            off += dst.len();
        };
        copy(&mut self.tok_emb);
        copy(&mut self.byte_emb);
        copy(&mut self.spectral_proj);
        copy(&mut self.splat_proj);
        copy(&mut self.tag_emb_w);
        self.ssm.for_each_mut(|v| copy(v));
        for l in &mut self.layers {
            l.for_each_mut(|v| copy(v));
        }
        self.meta_meta.for_each_mut(|v| copy(v));
        for e in &mut self.nano_experts {
            e.for_each_mut(|v| copy(v));
        }
        for l in &mut self.lobes {
            l.for_each_mut(|v| copy(v));
        }
        copy(&mut self.tag_cls_head);
        copy(&mut self.lm_head);
        Ok(())
    }

    pub fn embed_sequence(
        &self,
        input_ids: &[u32],
        splat_cond: &[f32; SPLAT_COND_DIM],
        content_tag: SplatContentTag,
    ) -> Vec<f32> {
        let s = input_ids.len();
        let d = self.d_model;
        let mut e = vec![0.0_f32; s * d];
        let mut splat_vec = vec![0.0_f32; d];
        for i in 0..SPLAT_COND_DIM {
            let w = splat_cond[i];
            let row = &self.splat_proj[i * d..(i + 1) * d];
            for j in 0..d {
                splat_vec[j] += 0.15 * w * row[j];
            }
        }
        let tag_oh = content_tag.to_one_hot();
        let mut tag_vec = vec![0.0_f32; d];
        for i in 0..CONTENT_TAG_FEATURE_DIM {
            let w = tag_oh[i];
            if w != 0.0 {
                let row = &self.tag_emb_w[i * d..(i + 1) * d];
                for j in 0..d {
                    tag_vec[j] += 0.25 * w * row[j];
                }
            }
        }
        for (t, &tid) in input_ids.iter().enumerate() {
            let t_idx = (tid as usize) % self.vocab_size;
            let b_idx = (tid as usize) % BYTE_VOCAB;
            let tok_row = &self.tok_emb[t_idx * d..(t_idx + 1) * d];
            let byte_row = &self.byte_emb[b_idx * d..(b_idx + 1) * d];
            let spec = spectral_features(tid);
            let dst = &mut e[t * d..(t + 1) * d];
            for j in 0..d {
                let mut sp = 0.0_f32;
                for k in 0..SPECTRAL_DIM {
                    sp += spec[k] * self.spectral_proj[k * d + j];
                }
                dst[j] = tok_row[j] + 0.25 * byte_row[j] + splat_vec[j] + tag_vec[j] + 0.10 * sp;
            }
        }
        e
    }

    pub fn forward_full(
        &self,
        input_ids: &[u32],
        seq_tiles: &[StreamedSplatTile],
        content_tag: SplatContentTag,
        backend: &mut HybridComputeBackend,
    ) -> ModelForwardOut {
        let s = input_ids.len();
        let cond = seq_tiles
            .first()
            .map(splat_tile_conditioning)
            .unwrap_or([0.0; SPLAT_COND_DIM]);
        let e_seq = self.embed_sequence(input_ids, &cond, content_tag);
        let (g_raw, temp_delta, ssm_cache) =
            self.ssm
                .forward_cached(&e_seq, seq_tiles, s, self.d_model, self.half, backend);
        let mut g_seq = vec![0.0_f32; g_raw.len()];
        for i in 0..g_seq.len() {
            g_seq[i] = g_raw[i] + temp_delta[i];
        }

        let (mut y1, mut y2) = split_halves(&e_seq, s, self.half);
        let l_total = self.layers.len();
        let stride = self.seam_stride.max(1);
        let mut seam_anchors: Vec<(usize, Vec<f32>, Vec<f32>)> = Vec::new();
        let b1_idx = (l_total / 3).saturating_sub(1);
        let b2_idx = (2 * l_total / 3).saturating_sub(1);
        let mut b1 = Vec::new();
        let mut b2 = Vec::new();

        for (li, layer) in self.layers.iter().enumerate() {
            let f_out = layer.f.forward_seq(&y2, &g_seq, s, self.half, backend);
            for i in 0..y1.len() {
                y1[i] += f_out[i];
            }
            let g_out = layer.g.forward_seq(&y1, &g_seq, s, self.half, backend);
            for i in 0..y2.len() {
                y2[i] += g_out[i];
            }
            if (li + 1) % stride == 0 {
                seam_anchors.push((li, y1.clone(), y2.clone()));
            }
            if li == b1_idx {
                b1 = concat_halves(&y1, &y2, s, self.half);
            }
            if li == b2_idx {
                b2 = concat_halves(&y1, &y2, s, self.half);
            }
        }
        let b3 = concat_halves(&y1, &y2, s, self.half);
        if b1.is_empty() {
            b1 = b3.clone();
        }
        if b2.is_empty() {
            b2 = b3.clone();
        }
        let (h_mm, mm_cache) = self.meta_meta.forward_cached(
            &g_raw,
            &temp_delta,
            &b1,
            &b2,
            &b3,
            s,
            self.d_model,
            self.half,
            backend,
        );
        let mut h_final = h_mm.clone();
        let mut expert_caches = Vec::with_capacity(self.nano_experts.len());
        if !self.nano_experts.is_empty() {
            let inv_e = 1.0 / self.nano_experts.len() as f32;
            for exp in &self.nano_experts {
                let (e_out, e_cache) = exp.forward_cached(&h_mm, s, self.d_model, backend);
                for i in 0..h_final.len() {
                    h_final[i] += inv_e * e_out[i];
                }
                expert_caches.push(e_cache);
            }
        }
        let mut lobe_caches = Vec::with_capacity(self.lobes.len());
        if !self.lobes.is_empty() {
            for lobe in &self.lobes {
                let (l_out, l_cache) = lobe.forward_cached(&h_mm, s, self.d_model, backend);
                for i in 0..h_final.len() {
                    h_final[i] += l_out[i];
                }
                lobe_caches.push(l_cache);
            }
        }
        ModelForwardOut {
            y1_final: y1,
            y2_final: y2,
            seam_anchors,
            b1,
            b2,
            b3,
            h_mm,
            h_final,
            g_seq,
            ssm_cache,
            mm_cache,
            expert_caches,
            lobe_caches,
        }
    }

    pub fn inverse_layer(
        layer: &RevAttnSplatRotorLayer,
        y1: &[f32],
        y2: &[f32],
        g_seq: &[f32],
        seq_len: usize,
        half: usize,
        backend: &mut HybridComputeBackend,
    ) -> (Vec<f32>, Vec<f32>) {
        let g_out = layer.g.forward_seq(y1, g_seq, seq_len, half, backend);
        let mut x2 = vec![0.0_f32; y2.len()];
        for i in 0..y2.len() {
            x2[i] = y2[i] - g_out[i];
        }
        let f_out = layer.f.forward_seq(&x2, g_seq, seq_len, half, backend);
        let mut x1 = vec![0.0_f32; y1.len()];
        for i in 0..y1.len() {
            x1[i] = y1[i] - f_out[i];
        }
        (x1, x2)
    }

    pub fn lm_head_forward(
        &self,
        h_final: &[f32],
        seq_len: usize,
        backend: &mut HybridComputeBackend,
    ) -> Vec<f32> {
        backend.matmul_nt(h_final, &self.lm_head, seq_len, self.vocab_size, self.d_model)
    }

    /// Auxiliary 3-head content-tag classifier (`file_type`, `language`, `encoding`)
    /// returning `(tag_loss, d_h_final_from_tag)`.
    fn tag_cls_loss_and_grad(
        &self,
        h_final: &[f32],
        seq_len: usize,
        target: SplatContentTag,
        grad_tag_head: &mut [f32],
    ) -> (f32, Vec<f32>) {
        let d = self.d_model;
        let inv_s = 1.0 / seq_len.max(1) as f32;
        let mut pooled = vec![0.0_f32; d];
        for t in 0..seq_len {
            let row = &h_final[t * d..(t + 1) * d];
            for j in 0..d {
                pooled[j] += row[j] * inv_s;
            }
        }
        let mut logits = [0.0_f32; CONTENT_TAG_FEATURE_DIM];
        for c in 0..CONTENT_TAG_FEATURE_DIM {
            let row = &self.tag_cls_head[c * d..(c + 1) * d];
            logits[c] = row.iter().zip(&pooled).map(|(a, b)| a * b).sum();
        }
        let mut d_logits = [0.0_f32; CONTENT_TAG_FEATURE_DIM];
        let mut loss = 0.0_f32;
        let heads = [
            (0usize, NUM_FILE_TYPES, target.file_type as usize),
            (NUM_FILE_TYPES, NUM_LANGUAGES, target.language as usize),
            (NUM_FILE_TYPES + NUM_LANGUAGES, NUM_ENCODINGS, target.encoding as usize),
        ];
        for (start, len, tgt) in heads {
            let sl = &logits[start..start + len];
            let max_l = sl.iter().copied().fold(f32::NEG_INFINITY, f32::max);
            let mut sum_e = 0.0_f32;
            for &v in sl {
                sum_e += (v - max_l).exp();
            }
            let log_z = max_l + sum_e.ln();
            loss += log_z - sl[tgt];
            for i in 0..len {
                d_logits[start + i] = ((sl[i] - log_z).exp() - if i == tgt { 1.0 } else { 0.0 })
                    * TAG_CLS_WEIGHT;
            }
        }
        let mut d_pooled = vec![0.0_f32; d];
        for c in 0..CONTENT_TAG_FEATURE_DIM {
            let g = d_logits[c];
            for j in 0..d {
                grad_tag_head[c * d + j] += g * pooled[j];
                d_pooled[j] += g * self.tag_cls_head[c * d + j];
            }
        }
        let mut d_h = vec![0.0_f32; seq_len * d];
        for t in 0..seq_len {
            for j in 0..d {
                d_h[t * d + j] = d_pooled[j] * inv_s;
            }
        }
        (loss * TAG_CLS_WEIGHT, d_h)
    }

    pub fn analytic_backward(
        &self,
        input_ids: &[u32],
        seq_tiles: &[StreamedSplatTile],
        content_tag: SplatContentTag,
        fwd: &ModelForwardOut,
        d_h_final: &[f32],
        grads: &mut PureRustGraceV09Model,
        backend: &mut HybridComputeBackend,
    ) {
        let s = input_ids.len();
        let half = self.half;
        let mut d_h_mm = d_h_final.to_vec();
        if !self.nano_experts.is_empty() && fwd.expert_caches.len() == self.nano_experts.len() {
            let inv_e = 1.0 / self.nano_experts.len() as f32;
            let d_scaled: Vec<f32> = d_h_final.iter().map(|v| v * inv_e).collect();
            for (ei, exp) in self.nano_experts.iter().enumerate() {
                let dx = exp.backward(
                    &fwd.h_mm,
                    &fwd.expert_caches[ei],
                    &d_scaled,
                    s,
                    self.d_model,
                    &mut grads.nano_experts[ei],
                    backend,
                );
                for i in 0..d_h_mm.len() {
                    d_h_mm[i] += dx[i];
                }
            }
        }
        if !self.lobes.is_empty() && fwd.lobe_caches.len() == self.lobes.len() {
            for (li, lobe) in self.lobes.iter().enumerate() {
                let dx = lobe.backward(
                    &fwd.h_mm,
                    &fwd.lobe_caches[li],
                    d_h_final,
                    s,
                    self.d_model,
                    &mut grads.lobes[li],
                    backend,
                );
                for i in 0..d_h_mm.len() {
                    d_h_mm[i] += dx[i];
                }
            }
        }
        let (mut dg_raw, d_temp_delta, db1, db2, db3) =
            self.meta_meta.backward(&fwd.mm_cache, &d_h_mm, &mut grads.meta_meta, backend);

        let mut dg_seq = vec![0.0_f32; s * half];
        let (mut dy1, mut dy2) = split_halves(&db3, s, half);
        let (mut y1, mut y2) = (fwd.y1_final.clone(), fwd.y2_final.clone());
        let l_total = self.layers.len();
        let b1_idx = (l_total / 3).saturating_sub(1);
        let b2_idx = (2 * l_total / 3).saturating_sub(1);

        for li in (0..l_total).rev() {
            // Reset f32 inversion drift at every reversible seam anchor!
            if let Some((_, ay1, ay2)) = fwd.seam_anchors.iter().find(|(idx, _, _)| *idx == li) {
                y1.copy_from_slice(ay1);
                y2.copy_from_slice(ay2);
            }
            if li == b2_idx && b2_idx != l_total - 1 {
                let (d1, d2) = split_halves(&db2, s, half);
                for i in 0..dy1.len() {
                    dy1[i] += d1[i];
                    dy2[i] += d2[i];
                }
            }
            if li == b1_idx && b1_idx != l_total - 1 && b1_idx != b2_idx {
                let (d1, d2) = split_halves(&db1, s, half);
                for i in 0..dy1.len() {
                    dy1[i] += d1[i];
                    dy2[i] += d2[i];
                }
            }
            let layer = &self.layers[li];
            let (g_out, g_cache) = layer.g.forward_seq_cached(&y1, &fwd.g_seq, s, half, backend);
            let mut x2 = vec![0.0_f32; y2.len()];
            for i in 0..y2.len() {
                x2[i] = y2[i] - g_out[i];
            }
            let dy1_from_g = layer.g.backward_seq(
                &y1,
                &fwd.g_seq,
                &g_cache,
                &dy2,
                s,
                half,
                &mut grads.layers[li].g,
                &mut dg_seq,
                backend,
            );
            for i in 0..dy1.len() {
                dy1[i] += dy1_from_g[i];
            }

            let (f_out, f_cache) = layer.f.forward_seq_cached(&x2, &fwd.g_seq, s, half, backend);
            let mut x1 = vec![0.0_f32; y1.len()];
            for i in 0..y1.len() {
                x1[i] = y1[i] - f_out[i];
            }
            let dx2_from_f = layer.f.backward_seq(
                &x2,
                &fwd.g_seq,
                &f_cache,
                &dy1,
                s,
                half,
                &mut grads.layers[li].f,
                &mut dg_seq,
                backend,
            );
            for i in 0..dy2.len() {
                dy2[i] += dx2_from_f[i];
            }
            y1 = x1;
            y2 = x2;
        }

        for i in 0..dg_raw.len() {
            dg_raw[i] += dg_seq[i];
        }
        let mut d_td = d_temp_delta;
        for i in 0..d_td.len() {
            d_td[i] += dg_seq[i];
        }
        let de_from_ssm = self.ssm.backward(&fwd.ssm_cache, &dg_raw, &d_td, &mut grads.ssm, backend);
        let mut de = concat_halves(&dy1, &dy2, s, half);
        for i in 0..de.len() {
            de[i] += de_from_ssm[i];
        }

        let cond = seq_tiles
            .first()
            .map(splat_tile_conditioning)
            .unwrap_or([0.0; SPLAT_COND_DIM]);
        let tag_oh = content_tag.to_one_hot();
        let d = self.d_model;
        for (t, &tid) in input_ids.iter().enumerate() {
            let t_idx = (tid as usize) % self.vocab_size;
            let b_idx = (tid as usize) % BYTE_VOCAB;
            let spec = spectral_features(tid);
            let row = &de[t * d..(t + 1) * d];
            for j in 0..d {
                let g = row[j];
                grads.tok_emb[t_idx * d + j] += g;
                grads.byte_emb[b_idx * d + j] += 0.25 * g;
                for k in 0..SPECTRAL_DIM {
                    grads.spectral_proj[k * d + j] += 0.10 * spec[k] * g;
                }
                for i in 0..SPLAT_COND_DIM {
                    grads.splat_proj[i * d + j] += 0.15 * cond[i] * g;
                }
                for i in 0..CONTENT_TAG_FEATURE_DIM {
                    if tag_oh[i] != 0.0 {
                        grads.tag_emb_w[i * d + j] += 0.25 * tag_oh[i] * g;
                    }
                }
            }
        }
    }

    pub fn apply_hebbian_plastic_tail(
        &mut self,
        y_final: &[f32],
        target_ids: &[u32],
        surprise: f32,
        hebbian_lr: f32,
    ) {
        let d = self.d_model;
        let tail = PLASTIC_TAIL_DIM.min(d);
        let start = d - tail;
        let mod_lr = hebbian_lr * surprise.clamp(0.1, 5.0);
        for (t, &tgt) in target_ids.iter().enumerate() {
            if tgt == IGNORE_TARGET {
                continue;
            }
            let tid = (tgt as usize) % self.vocab_size;
            let pre = &y_final[t * d + start..t * d + d];
            let w_row = &mut self.lm_head[tid * d + start..tid * d + d];
            for i in 0..tail {
                let delta = mod_lr * (pre[i] - 0.01 * w_row[i]);
                w_row[i] = (w_row[i] + delta).clamp(-2.0, 2.0);
            }
        }
    }
}

struct AdamWState {
    m: Vec<f32>,
    v: Vec<f32>,
    step: usize,
}

impl AdamWState {
    fn new(n: usize) -> Self {
        Self {
            m: vec![0.0; n],
            v: vec![0.0; n],
            step: 0,
        }
    }

    fn update(&mut self, params: &mut [f32], grads: &[f32], lr: f32, weight_decay: f32) {
        self.step += 1;
        let beta1 = 0.9_f32;
        let beta2 = 0.999_f32;
        let eps = 1e-8_f32;
        let bc1 = 1.0 - beta1.powi(self.step as i32);
        let bc2 = 1.0 - beta2.powi(self.step as i32);
        let norm = grads.iter().map(|g| g * g).sum::<f32>().sqrt();
        let clip = if norm > 1.0 { 1.0 / norm } else { 1.0 };
        for i in 0..params.len() {
            let g = grads[i] * clip;
            self.m[i] = beta1 * self.m[i] + (1.0 - beta1) * g;
            self.v[i] = beta2 * self.v[i] + (1.0 - beta2) * g * g;
            let m_hat = self.m[i] / bc1;
            let v_hat = self.v[i] / bc2;
            params[i] -= lr * (m_hat / (v_hat.sqrt() + eps) + weight_decay * params[i]);
        }
    }
}

/// Masked CE + SimCTG isotropy penalty + differentiable output failure-mode audit loss.
fn masked_ce_simctg_and_audit(
    logits: &[f32],
    target_ids: &[u32],
    vocab_size: usize,
    y_final: &[f32],
    d_model: usize,
    forbidden: &[bool],
) -> (f32, f32, f32, Vec<f32>, usize) {
    let seq_len = target_ids.len();
    let mut dlogits = vec![0.0_f32; seq_len * vocab_size];
    let mut ce_sum = 0.0_f32;
    let mut audit_sum = 0.0_f32;
    let mut count = 0usize;

    for t in 0..seq_len {
        let tgt = target_ids[t];
        if tgt == IGNORE_TARGET {
            continue;
        }
        let row = &logits[t * vocab_size..(t + 1) * vocab_size];
        let max_l = row.iter().copied().fold(f32::NEG_INFINITY, f32::max);
        let mut exp_sum = 0.0_f32;
        for &v in row {
            exp_sum += (v - max_l).exp();
        }
        let log_z = max_l + exp_sum.ln();
        let ti = (tgt as usize) % vocab_size;
        ce_sum += log_z - row[ti];
        count += 1;

        let drow = &mut dlogits[t * vocab_size..(t + 1) * vocab_size];
        let mut s_f = 0.0_f32;
        for j in 0..vocab_size {
            let p = (row[j] - log_z).exp();
            drow[j] = p;
            if j != ti && j < forbidden.len() && forbidden[j] {
                s_f += p;
            }
        }
        audit_sum += s_f;
        for j in 0..vocab_size {
            let p = drow[j];
            let is_f = j != ti && j < forbidden.len() && forbidden[j];
            drow[j] = p - if j == ti { 1.0 } else { 0.0 }
                + AUDIT_LOSS_WEIGHT * p * (if is_f { 1.0 } else { 0.0 } - s_f);
        }
    }
    let (ce, audit) = if count > 0 {
        let inv = 1.0 / count as f32;
        for g in &mut dlogits {
            *g *= inv;
        }
        (ce_sum * inv, audit_sum * inv)
    } else {
        (0.0, 0.0)
    };

    let mut sim_sum = 0.0_f32;
    let mut pairs = 0usize;
    for t in 1..seq_len {
        let a = &y_final[(t - 1) * d_model..t * d_model];
        let b = &y_final[t * d_model..(t + 1) * d_model];
        let na = a.iter().map(|v| v * v).sum::<f32>().sqrt();
        let nb = b.iter().map(|v| v * v).sum::<f32>().sqrt();
        if na > 1e-6 && nb > 1e-6 {
            let dot: f32 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum();
            sim_sum += (dot / (na * nb)).max(0.0);
            pairs += 1;
        }
    }
    let simctg = if pairs > 0 {
        0.05 * (sim_sum / pairs as f32)
    } else {
        0.0
    };
    (ce, simctg, audit * AUDIT_LOSS_WEIGHT, dlogits, count)
}

fn save_ab_checkpoint(
    run_dir: &Path,
    slot_a: bool,
    step: usize,
    val_loss: f32,
    model: &PureRustGraceV09Model,
) -> Result<PathBuf, String> {
    fs::create_dir_all(run_dir).map_err(|e| e.to_string())?;
    let fname = if slot_a {
        "ckpt_v09_rust_a.bin"
    } else {
        "ckpt_v09_rust_b.bin"
    };
    let tmp_path = run_dir.join(format!("{fname}.tmp"));
    let final_path = run_dir.join(fname);
    let params = model.flatten_params();
    let mut buf = Vec::with_capacity(44 + model.nano_experts.len() * 24 + params.len() * 4);
    buf.extend_from_slice(CKPT_MAGIC);
    buf.extend_from_slice(&CKPT_VERSION.to_le_bytes());
    buf.extend_from_slice(&(step as u64).to_le_bytes());
    buf.extend_from_slice(&(model.vocab_size as u32).to_le_bytes());
    buf.extend_from_slice(&(model.d_model as u32).to_le_bytes());
    buf.extend_from_slice(&(model.num_layers as u32).to_le_bytes());
    buf.extend_from_slice(&val_loss.to_le_bytes());
    buf.extend_from_slice(&(model.nano_experts.len() as u32).to_le_bytes());
    for e in &model.nano_experts {
        buf.extend_from_slice(&e.expert_id.to_le_bytes());
        buf.extend_from_slice(&e.niche_id.to_le_bytes());
        buf.extend_from_slice(&(e.shape.depth_layers as u16).to_le_bytes());
        buf.extend_from_slice(&e.shape.width_dim.to_le_bytes());
        buf.extend_from_slice(&(e.shape.seam_stride as u16).to_le_bytes());
        buf.extend_from_slice(&(e.shape.heads as u16).to_le_bytes());
        let pl_u8: u8 = match e.shape.placement {
            ComputePlacement::GpuVramResident => 0,
            ComputePlacement::CpuRamLane => 1,
            ComputePlacement::HybridStreamed => 2,
        };
        let pr_u8: u8 = match e.shape.precision {
            WeightPrecision::Bf16 => 0,
            WeightPrecision::Ternary2Bit => 2,
            WeightPrecision::Fp32 => 3,
        };
        buf.push(pl_u8);
        buf.push(pr_u8);
    }
    buf.extend_from_slice(&(model.lobes.len() as u32).to_le_bytes());
    for l in &model.lobes {
        buf.extend_from_slice(&l.lobe_id.to_le_bytes());
        buf.extend_from_slice(&l.niche_id.to_le_bytes());
        buf.extend_from_slice(&l.anchor_portolan_id.to_le_bytes());
    }
    for p in params {
        buf.extend_from_slice(&p.to_le_bytes());
    }
    let crc = crc32_ieee(&buf);
    buf.extend_from_slice(&crc.to_le_bytes());

    let mut f = File::create(&tmp_path).map_err(|e| e.to_string())?;
    f.write_all(&buf).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    drop(f);
    fs::rename(&tmp_path, &final_path).map_err(|e| e.to_string())?;
    let latest_json = format!(
        "{{\"checkpoint\":\"{fname}\",\"version\":{CKPT_VERSION},\"step\":{step},\"val_loss\":{val_loss:.6},\"crc32\":\"0x{crc:08x}\"}}\n"
    );
    let _ = fs::write(run_dir.join("latest_ckpt.json"), latest_json);
    let state_json = format!(
        "{{\"step\":{step},\"version\":{CKPT_VERSION},\"slot\":\"{}\",\"val_loss\":{val_loss:.6}}}\n",
        if slot_a { "a" } else { "b" }
    );
    let _ = fs::write(run_dir.join("step_state.json"), state_json);
    Ok(final_path)
}

fn load_checkpoint(path: &Path) -> Result<(usize, PureRustGraceV09Model), String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if bytes.len() < 40 || &bytes[0..8] != CKPT_MAGIC {
        return Err("invalid v0.9 checkpoint magic/header".into());
    }
    let payload = &bytes[..bytes.len() - 4];
    let stored_crc = u32::from_le_bytes(bytes[bytes.len() - 4..].try_into().unwrap());
    if crc32_ieee(payload) != stored_crc {
        return Err("checkpoint CRC-32 mismatch".into());
    }
    let ver = u32::from_le_bytes(payload[8..12].try_into().unwrap());
    if ver != CKPT_VERSION && ver != 5 && ver != 4 {
        return Err(format!("checkpoint version mismatch: got {ver}, expected {CKPT_VERSION} (or legacy 4/5)"));
    }
    let step = u64::from_le_bytes(payload[12..20].try_into().unwrap()) as usize;
    let vocab_size = u32::from_le_bytes(payload[20..24].try_into().unwrap()) as usize;
    let d_model = u32::from_le_bytes(payload[24..28].try_into().unwrap()) as usize;
    let num_layers = u32::from_le_bytes(payload[28..32].try_into().unwrap()) as usize;
    let mut model = PureRustGraceV09Model::new(vocab_size, d_model, num_layers, 13);
    let mut offset = 36usize;
    if ver >= 5 {
        if payload.len() < offset + 4 {
            return Err("truncated v5 checkpoint expert count".into());
        }
        let n_exp = u32::from_le_bytes(payload[offset..offset + 4].try_into().unwrap()) as usize;
        offset += 4;
        let rec_sz = 24usize;
        if payload.len() < offset + n_exp * rec_sz {
            return Err("truncated v5 checkpoint expert shape table".into());
        }
        let mut rng = Rng::new(13);
        let mut exps = Vec::with_capacity(n_exp);
        for _ in 0..n_exp {
            let eid = u64::from_le_bytes(payload[offset..offset + 8].try_into().unwrap());
            let niche = u32::from_le_bytes(payload[offset + 8..offset + 12].try_into().unwrap());
            let depth = u16::from_le_bytes(payload[offset + 12..offset + 14].try_into().unwrap());
            let width = u32::from_le_bytes(payload[offset + 14..offset + 18].try_into().unwrap());
            let seam = u16::from_le_bytes(payload[offset + 18..offset + 20].try_into().unwrap());
            let heads = u16::from_le_bytes(payload[offset + 20..offset + 22].try_into().unwrap());
            let placement = match payload[offset + 22] {
                1 => ComputePlacement::CpuRamLane,
                2 => ComputePlacement::HybridStreamed,
                _ => ComputePlacement::GpuVramResident,
            };
            let precision = match payload[offset + 23] {
                2 => WeightPrecision::Ternary2Bit,
                3 => WeightPrecision::Fp32,
                _ => WeightPrecision::Bf16,
            };
            offset += rec_sz;
            exps.push(LiveNanoExpert::new(
                eid,
                niche,
                d_model,
                ExpertShapeSpec {
                    depth_layers: depth as u32,
                    width_dim: width,
                    seam_stride: seam as u8,
                    heads: heads as u8,
                    placement,
                    precision,
                },
                &mut rng,
            ));
        }
        model.nano_experts = exps;
    }
    if ver == 6 {
        if payload.len() < offset + 4 {
            return Err("truncated v6 checkpoint lobe count".into());
        }
        let n_lobes = u32::from_le_bytes(payload[offset..offset + 4].try_into().unwrap()) as usize;
        offset += 4;
        let lrec_sz = 20usize;
        if payload.len() < offset + n_lobes * lrec_sz {
            return Err("truncated v6 checkpoint lobe table".into());
        }
        let mut rng = Rng::new(77);
        let mut lobes = Vec::with_capacity(n_lobes);
        for _ in 0..n_lobes {
            let lid = u64::from_le_bytes(payload[offset..offset + 8].try_into().unwrap());
            let niche = u32::from_le_bytes(payload[offset + 8..offset + 12].try_into().unwrap());
            let apid = u64::from_le_bytes(payload[offset + 12..offset + 20].try_into().unwrap());
            offset += lrec_sz;
            lobes.push(LiveExpertLobe::new(lid, niche, apid, d_model, &mut rng));
        }
        model.lobes = lobes;
    }
    let data: Vec<f32> = payload[offset..]
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    model.unflatten_params(&data)?;
    Ok((step, model))
}

fn open_or_fallback_streamer(ai_grace_dir: &Path) -> DemandPagedSplatStreamer {
    let candidates = [
        ai_grace_dir.join("distill_out").join("v09_statistical_atlas"),
        ai_grace_dir.join("models").join("t13-canonical-atlas"),
        ai_grace_dir.join("v09_statistical_atlas"),
    ];
    for atlas_dir in &candidates {
        if atlas_dir.is_dir() {
            if let Ok(s) = DemandPagedSplatStreamer::from_bundle_dir(atlas_dir, MAX_ACTIVE_PORTOLANS)
            {
                println!("V09_RUST_ATLAS | loaded={:?} | hot_ring_cap={MAX_ACTIVE_PORTOLANS}", atlas_dir);
                return s;
            }
        }
    }
    println!("V09_RUST_ATLAS | fallback=empty_in_memory");
    let atlas = PortolanSplatAtlas::new();
    DemandPagedSplatStreamer::from_atlas(&atlas, MAX_ACTIVE_PORTOLANS)
}

fn eval_val_ce(
    model: &PureRustGraceV09Model,
    val: &[IsolatedSample],
    priors: &PriorTable,
    guard: &ArtifactGuardTable,
    markov_cap: f32,
    streamer: &mut DemandPagedSplatStreamer,
    backend: &mut HybridComputeBackend,
) -> f32 {
    let mut total = 0.0_f32;
    let mut n = 0usize;
    for sample in val.iter().take(24) {
        let tiles =
            streamer.stream_sequence_tiles(&sample.input_ids, SEGMENT_STRIDE, ScopeLevel::Player, 0.0);
        let fwd = model.forward_full(&sample.input_ids, &tiles, sample.content_tag, backend);
        let s = sample.input_ids.len();
        let mut logits = model.lm_head_forward(&fwd.h_final, s, backend);
        for t in 0..s {
            priors.apply_bias(
                sample.input_ids[t],
                markov_cap,
                &mut logits[t * model.vocab_size..(t + 1) * model.vocab_size],
            );
        }
        let forb = guard.forbidden_mask_for(sample.content_tag);
        let (ce, _, _, _, cnt) = masked_ce_simctg_and_audit(
            &logits,
            &sample.target_ids,
            model.vocab_size,
            &fwd.h_final,
            model.d_model,
            &forb,
        );
        if cnt > 0 {
            total += ce;
            n += 1;
        }
    }
    if n > 0 { total / n as f32 } else { 0.0 }
}

fn sync_ecology_snapshot(
    model: &PureRustGraceV09Model,
    pressure: &EcologicalPressure,
    snap: &mut LiveTelemetrySnapshot,
    run_tournament: bool,
) {
    let mut arena = EfficiencyEcologyArena::new(model.d_model as u32, 128);
    for e in &model.nano_experts {
        arena.add_expert(e.niche_id, e.shape, e.ema_loss, e.ema_audit, None);
    }
    if run_tournament {
        let rep = arena.run_tournament_step(pressure);
        snap.pareto_replacements += rep.replaced_by_pareto;
        snap.archived_expert_count += rep.archived_count;
    }
    let pods = pack_coresident_pods(&arena.active_pool, model.d_model as u32, 128);
    snap.active_fibre_pods = pods.len();
    snap.active_core_quanta = arena.active_pool.iter().map(|e| e.cost.core_units).sum();
    let mut vram = 0u64;
    let mut ram = 0u64;
    snap.experts.clear();
    for e in &arena.active_pool {
        match e.shape.placement {
            ComputePlacement::GpuVramResident => vram += e.cost.memory_bytes,
            ComputePlacement::HybridStreamed => {
                vram += e.cost.memory_bytes / 2;
                ram += e.cost.memory_bytes / 2;
            }
            ComputePlacement::CpuRamLane => ram += e.cost.memory_bytes,
        }
        let pod_index = pods
            .iter()
            .position(|p| p.expert_ids.contains(&e.expert_id))
            .unwrap_or(0);
        snap.experts.push(ExpertVisualRecord {
            id: e.expert_id,
            niche_id: e.niche_id,
            depth: e.shape.depth_layers,
            width: e.shape.width_dim,
            placement: format!("{:?}", e.shape.placement),
            precision: format!("{:?}", e.shape.precision),
            active: e.active,
            val_loss: e.val_loss,
            audit_penalty: e.audit_penalty,
            mem_bytes: e.cost.memory_bytes,
            core_quanta: e.cost.core_units,
            cycle_cost: e.cost.cycle_cost,
            pod_index,
        });
    }
    snap.active_vram_bytes = vram;
    snap.active_ram_bytes = ram;
}

pub fn train_pure_rust_v09(cfg: &V09RustTrainConfig) -> Result<(), String> {
    apply_rust_host_safety();
    evict_ollama_models();
    fs::create_dir_all(&cfg.run_dir).map_err(|e| e.to_string())?;

    let mut backend = HybridComputeBackend::init(512 * 1024 * 1024);
    let tok_path = cfg
        .ai_grace_dir
        .join("distill_out")
        .join("local_corpus")
        .join("bpe_tokenizer.json");
    let tok = GraceBpeTokenizer::from_file(&tok_path)?;
    let vocab_size = tok.vocab_size().max(16_384);
    let corpus = load_v09_corpus(&cfg.ai_grace_dir, cfg.seq_len, &tok, vocab_size);
    let priors = PriorTable::build_or_load(
        &corpus,
        &cfg.run_dir.join("rust_statistical_priors.bin"),
        cfg.markov_cap,
    );
    let mut streamer = open_or_fallback_streamer(&cfg.ai_grace_dir);

    let mut model = PureRustGraceV09Model::new(vocab_size, cfg.d_model, cfg.num_layers(), 1337);
    model.seam_stride = cfg.seam_stride.max(1);

    let shared_snap = Arc::new(Mutex::new(LiveTelemetrySnapshot {
        phase: "TRAINING".to_string(),
        total_steps: cfg.steps,
        d_bus: cfg.d_model,
        num_layers: cfg.num_layers(),
        seam_stride: model.seam_stride,
        param_count: model.param_count(),
        backend_summary: backend.device_summary(),
        ..LiveTelemetrySnapshot::default()
    }));
    let atlas_idx_path = cfg
        .ai_grace_dir
        .join("distill_out")
        .join("v09_statistical_atlas")
        .join("atlas_index.json");
    if let Some((actual_port, _vh)) = start_live_viewer_server(
        cfg.viewer_port,
        atlas_idx_path,
        Arc::clone(&shared_snap),
        cfg.run_dir.clone(),
        false,
    ) {
        println!("GRACE_VIEWER_URL | http://127.0.0.1:{actual_port}/");
    }

    println!(
        "V0A_RUST_V4_INIT | backend={} | params={} | steps={} | B={} S={} d_bus={} layers={} ({}x{}, seam={}) | experts={} | ssm_horizons=4 | temp_heads={N_TEMP_HEADS} | mm_strata={K_STRATA}",
        backend.device_summary(),
        model.param_count(),
        cfg.steps,
        cfg.batch_size,
        cfg.seq_len,
        cfg.d_model,
        cfg.num_layers(),
        cfg.rotor_blocks,
        cfg.block_depth,
        model.seam_stride,
        model.nano_experts.len()
    );

    let mut start_step = 0usize;
    if cfg.auto_resume {
        let a = cfg.run_dir.join("ckpt_v09_rust_a.bin");
        let b = cfg.run_dir.join("ckpt_v09_rust_b.bin");
        let any_exists = a.exists() || b.exists();
        if let Some((s, m)) = [a, b]
            .into_iter()
            .filter_map(|p| load_checkpoint(&p).ok())
            .max_by_key(|(s, _)| *s)
        {
            start_step = s;
            model = m;
            if let Ok(mut snap) = shared_snap.lock() {
                snap.param_count = model.param_count();
            }
            println!("V09_RUST_RESUME | step={start_step} | experts={} | lobes={} | params={}", model.nano_experts.len(), model.lobes.len(), model.param_count());
        } else if any_exists {
            return Err("auto_resume failed to load existing checkpoints; refusing to overwrite from step 0".into());
        }
    }

    let mut opt = AdamWState::new(model.param_count());
    let mut slot_a = true;
    let journal_path = cfg.run_dir.join("step_journal.jsonl");
    let mut journal_writer = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&journal_path)
        .ok()
        .map(std::io::BufWriter::new);
    let telemetry_path = cfg.run_dir.join("telemetry_live.json");
    let stop_file = cfg.run_dir.join("STOP_REQUESTED");
    let pause_file = cfg.run_dir.join("PAUSE_REQUESTED");
    let sleep_file = cfg.run_dir.join("SLEEP_REQUESTED");
    let _warmup = (cfg.steps / 20).max(1);
    let mut lr_warmup_anchor: usize = start_step;
    let lr_period: usize = 2000;
    let lr_warmup_len: usize = 200;
    let min_lr: f32 = 3e-5;
    let tok_path_curr = cfg
        .ai_grace_dir
        .join("distill_out")
        .join("local_corpus")
        .join("bpe_tokenizer.json");
    let staged_tiers: [Vec<(String, IsolatedSample)>; 4] = if let Ok(tok_curr) = GraceBpeTokenizer::from_file(&tok_path_curr) {
        load_v0a3_curriculum_tiers(&cfg.ai_grace_dir, &tok_curr, vocab_size, cfg.seq_len)
    } else {
        Default::default()
    };
    let staged_total: usize = staged_tiers.iter().map(|v| v.len()).sum();
    if staged_total > 0 {
        println!(
            "V0A3_STAGED_TIERS={staged_total} | t1={} t2={} t3={} t4={}",
            staged_tiers[0].len(),
            staged_tiers[1].len(),
            staged_tiers[2].len(),
            staged_tiers[3].len()
        );
    } else {
        println!("V0A3_STAGED_TIERS=0 | falling back to flat corpus");
    }
    let mut ema_ce: f32 = 0.0;
    let mut ema_ce_initialized = false;
    let mut ema_ce_hist: std::collections::VecDeque<f32> = std::collections::VecDeque::with_capacity(120);
    let mut consecutive_ema_stalls: usize = 0;
    let mut last_backbone_growth_step: usize = start_step;
    let mut tier_entered_step: usize = start_step;
    let mut tier_prev_50_ema: f32 = f32::INFINITY;
    let mut tier_plateau_windows: usize = 0;
    let mut curr_cursor: usize = 0;
    let train_pressure = EcologicalPressure::for_regime(EcologyRegime::TrainingHighWaterSaturation);
    let sleep_pressure = EcologicalPressure::for_regime(EcologyRegime::MetisSleepConsolidation);
    let mut last_val_ce = 0.0_f32;
    let mut eco_arena = EfficiencyEcologyArena::new(cfg.d_model as u32, cfg.seq_len as u32);
    let mut cold_archive_experts: Vec<LiveNanoExpert> = Vec::new();
    let mut pareto_total_replacements = 0usize;
    let mut eco_rng = Rng::new(0xE0C0_2026_u64);
    let mut clifford_gate = CliffordGrowthGate::default();
    let mut active_tier: u8 = 1;
    let mut active_domain = "foundations".to_string();
    let mut last_delta_theta: f32 = 0.0;
    let mut last_feed_line = String::new();
    let gele_path = cfg.run_dir.join("gele_cold_archive.jsonl");
    let mut coact_counts: std::collections::HashMap<(u32, u64), usize> = std::collections::HashMap::new();
    let mut next_lobe_id: u64 = model.lobes.iter().map(|l| l.lobe_id).max().unwrap_or(0) + 1;
    let mut prev_20_ce = f32::INFINITY;
    let mut steps_since_sleep: usize = 0;
    let mut micro_sleep_count: usize = 0;
    let mut cached_vram_used: u64 = 0;
    let mut cached_vram_total: u64 = 0;
    let mut cached_ram_used: u64 = 0;
    let mut cached_ram_total: u64 = 0;
    let mut cached_sleep_pressure: f32 = 0.0;
    let mut phase_override: Option<&'static str> = None;
    for e in &mut model.nano_experts {
        let aid = eco_arena.add_expert(e.niche_id, e.shape, e.ema_loss, e.ema_audit, None);
        e.expert_id = aid;
    }

    for step in start_step..cfg.steps {
        if pause_file.exists() {
            if let Ok(mut snap) = shared_snap.lock() {
                snap.phase = "PAUSED".to_string();
                snap.recent_eval_line = format!("Paused by dashboard at step {step}. Click Start to resume.");
                snap.write_atomic(&telemetry_path);
            }
            while pause_file.exists() && !stop_file.exists() {
                std::thread::sleep(std::time::Duration::from_millis(250));
            }
        }
        if stop_file.exists() {
            let val_ce = eval_val_ce(&model, &corpus.val, &priors, &corpus.guard, cfg.markov_cap, &mut streamer, &mut backend);
            let _ = save_ab_checkpoint(&cfg.run_dir, slot_a, step, val_ce, &model);
            if let Some(jw) = journal_writer.as_mut() {
                let _ = jw.flush();
            }
            println!("V09_RUST_STOP_REQUESTED | saved step={step} val_ce={val_ce:.4}");
            return Ok(());
        }
        if step == start_step || step % 10 == 0 {
            let hmem = query_host_memory_gb();
            const GB_U64: f64 = 1024.0 * 1024.0 * 1024.0;
            cached_ram_total = (hmem.total_phys_gb * GB_U64) as u64;
            cached_ram_used = ((hmem.total_phys_gb - hmem.avail_phys_gb).max(0.0) * GB_U64) as u64;
            // In-process VRAM query (zero nvidia-smi.exe subprocess spawning / WDDM lock spikes).
            let (vu, vt) = backend.query_vram_bytes();
            if vt > 0 {
                cached_vram_used = vu;
                cached_vram_total = vt;
            }
            let vram_safe_cap = cached_vram_total.saturating_sub(1536 * 1024 * 1024).max(1);
            let vram_pct = if cached_vram_total > 0 {
                (cached_vram_used as f32 / vram_safe_cap as f32 * 100.0).clamp(0.0, 100.0)
            } else {
                0.0
            };
            let ram_pct = if cached_ram_total > 0 {
                (cached_ram_used as f32 / cached_ram_total as f32 * 100.0).clamp(0.0, 100.0)
            } else {
                0.0
            };
            let eco_pct = (model.nano_experts.len() as f32 / 16.0 * 100.0).clamp(0.0, 100.0);
            cached_sleep_pressure = vram_pct.max(ram_pct).max(eco_pct * 0.75);
        }
        steps_since_sleep += 1;
        let manual_sleep = sleep_file.exists();
        if manual_sleep {
            let _ = fs::remove_file(&sleep_file);
        }
        if manual_sleep || (cached_sleep_pressure >= 80.0 && steps_since_sleep >= 50) {
            phase_override = Some("DREAMING_SLEEP");
            micro_sleep_count += 1;
            steps_since_sleep = 0;
            last_feed_line = format!(
                "DREAMING (sleep #{}): consolidating {} experts, {} lobes, trimming hot Portolans (pressure={:.1}%, manual={})",
                micro_sleep_count,
                model.nano_experts.len(),
                model.lobes.len(),
                cached_sleep_pressure,
                manual_sleep
            );
            let mut protected_ids: std::collections::HashSet<u64> = std::collections::HashSet::new();
            for e in &model.nano_experts {
                if e.age_steps < 20 {
                    protected_ids.insert(e.expert_id);
                }
                if let Some(ae) = eco_arena.active_pool.iter_mut().find(|x| x.expert_id == e.expert_id) {
                    ae.val_loss = e.ema_loss;
                    ae.audit_penalty = e.ema_audit;
                }
            }
            let mut sleep_roster_changed = false;
            if model.nano_experts.len() > 4 {
                let rep = eco_arena.run_tournament_step(&sleep_pressure);
                let mut kept_niche_counts: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
                for ae in &eco_arena.active_pool {
                    *kept_niche_counts.entry(ae.niche_id).or_insert(0) += 1;
                }
                let mut restored = Vec::new();
                let mut kept_arch = Vec::new();
                for mut ae in eco_arena.cold_archive.drain(..) {
                    let is_young = protected_ids.contains(&ae.expert_id);
                    let last_in_niche = kept_niche_counts.get(&ae.niche_id).copied().unwrap_or(0) == 0;
                    let below_floor = eco_arena.active_pool.len() < 4;
                    if (is_young || last_in_niche || below_floor)
                        && model.nano_experts.iter().any(|x| x.expert_id == ae.expert_id)
                    {
                        ae.active = true;
                        *kept_niche_counts.entry(ae.niche_id).or_insert(0) += 1;
                        restored.push(ae);
                    } else {
                        kept_arch.push(ae);
                    }
                }
                eco_arena.cold_archive = kept_arch;
                let restored_cnt = restored.len();
                eco_arena.active_pool.extend(restored);
                let eff_rep = rep.replaced_by_pareto.saturating_sub(restored_cnt);
                if eff_rep > 0 {
                    pareto_total_replacements += eff_rep;
                    let active_ids: std::collections::HashSet<u64> =
                        eco_arena.active_pool.iter().map(|e| e.expert_id).collect();
                    let mut kept = Vec::with_capacity(model.nano_experts.len());
                    for ex in model.nano_experts.drain(..) {
                        if active_ids.contains(&ex.expert_id) {
                            kept.push(ex);
                        } else {
                            cold_archive_experts.push(ex);
                            sleep_roster_changed = true;
                        }
                    }
                    model.nano_experts = kept;
                }
            }
            // Temporarily trim hot resident Portolans by 25% to release stale splat RAM
            let orig_cap = streamer.stats().max_resident_portolans;
            let trimmed_cap = (streamer.stats().resident_portolans * 3 / 4).max(8);
            streamer.set_max_resident_portolans(trimmed_cap);
            streamer.set_max_resident_portolans(orig_cap);
            if sleep_roster_changed {
                opt = AdamWState::new(model.param_count());
            }
            println!(
                "V0A_MICRO_SLEEP | step={} | pressure={:.1}% | vram={:.2}/{:.2} GiB | ram={:.2}/{:.2} GiB | experts={} | archived={}",
                step + 1,
                cached_sleep_pressure,
                cached_vram_used as f64 / (1024.0 * 1024.0 * 1024.0),
                cached_vram_total as f64 / (1024.0 * 1024.0 * 1024.0),
                cached_ram_used as f64 / (1024.0 * 1024.0 * 1024.0),
                cached_ram_total as f64 / (1024.0 * 1024.0 * 1024.0),
                model.nano_experts.len(),
                cold_archive_experts.len()
            );
        }
        if step % 10 == 0 && assert_host_memory_safe(5.5, 3.5).is_err() {
            let val_ce = eval_val_ce(&model, &corpus.val, &priors, &corpus.guard, cfg.markov_cap, &mut streamer, &mut backend);
            let _ = save_ab_checkpoint(&cfg.run_dir, slot_a, step, val_ce, &model);
            println!("V09_RUST_MEM_GUARD | saved step={step} val_ce={val_ce:.4}");
            return Ok(());
        }

        let t0 = Instant::now();
        let mut grads = model.zero_grads();
        let mut step_ce = 0.0_f32;
        let mut step_sim = 0.0_f32;
        let mut step_aud = 0.0_f32;
        let mut step_tag = 0.0_f32;
        let mut active_items = 0usize;
        let mut last_active_portolans = Vec::new();
        let mut last_active_splats = 0usize;
        let mut last_tag_str = String::new();
        let mut last_meta: Vec<Vec<f32>> = Vec::new();
        let mut last_mm = [0.2_f32; 5];
        let mut last_lead_tok: u32 = 0;
        let mut last_primary_pid: u64 = 1;
        let mut last_primary_coords = [0.0_f64; 4];
        let mut last_sample_tag = SplatContentTag::default();
        let mut last_sample_ids: Vec<u32> = Vec::new();
        let mut batch_ces: Vec<f32> = Vec::with_capacity(cfg.batch_size);

        for bi in 0..cfg.batch_size {
            let sample_ref: &IsolatedSample;
            let use_curr = staged_total > 0 && (bi % 2 == 0 || (active_tier == 1 && bi == 2));
            if use_curr {
                let t_idx = (active_tier as usize).saturating_sub(1).min(3);
                let pick_lower = t_idx > 0 && (curr_cursor % 20) >= 17;
                let bucket_idx = if pick_lower {
                    curr_cursor % t_idx
                } else {
                    t_idx
                };
                let bucket = if !staged_tiers[bucket_idx].is_empty() {
                    &staged_tiers[bucket_idx]
                } else {
                    staged_tiers.iter().find(|v| !v.is_empty()).unwrap()
                };
                let (dom, sref) = &bucket[curr_cursor % bucket.len()];
                curr_cursor = curr_cursor.wrapping_add(1);
                if bi == 0 {
                    active_domain = dom.clone();
                }
                sample_ref = sref;
            } else {
                sample_ref = &corpus.train[(step * cfg.batch_size + bi) % corpus.train.len()];
            }
            let sample = sample_ref;
            let s = sample.input_ids.len();
            let tiles = streamer.stream_sequence_tiles(
                &sample.input_ids,
                SEGMENT_STRIDE,
                ScopeLevel::Player,
                0.0,
            );
            if bi == 0 {
                if let Some(t0_tile) = tiles.first() {
                    last_active_portolans = t0_tile.active_portolan_ids.clone();
                    last_active_splats = t0_tile.active_splat_vectors.len();
                }
                last_tag_str = format!(
                    "{}/{}/{}",
                    sample.content_tag.file_type.as_str(),
                    sample.content_tag.language.as_str(),
                    sample.content_tag.encoding.as_str()
                );
            }
            let fwd = model.forward_full(&sample.input_ids, &tiles, sample.content_tag, &mut backend);
            if bi == 0 {
                last_lead_tok = sample.input_ids.first().copied().unwrap_or(0);
                last_primary_pid = tiles.first().map(|t| t.primary_portolan_id).unwrap_or(1).max(1);
                last_primary_coords = tiles.first().map(|t| t.primary_coords).unwrap_or([0.0; 4]);
                last_sample_tag = sample.content_tag;
                last_sample_ids = sample.input_ids.iter().copied().take(24).collect();
                let mut dot_bb = 0.0_f64;
                let mut na_bb = 0.0_f64;
                let mut nb_bb = 0.0_f64;
                for i in 0..fwd.b2.len().min(fwd.b3.len()) {
                    let a = fwd.b2[i] as f64;
                    let b = fwd.b3[i] as f64;
                    dot_bb += a * b;
                    na_bb += a * a;
                    nb_bb += b * b;
                }
                let cos_bb = if na_bb > 1e-12 && nb_bb > 1e-12 {
                    (dot_bb / (na_bb.sqrt() * nb_bb.sqrt())).clamp(-1.0, 1.0)
                } else {
                    1.0
                };
                last_delta_theta = cos_bb.acos() as f32;
                let p_act = fwd.ssm_cache.p_active.max(1);
                let k_act = last_active_portolans.len().max(1).min(p_act);
                last_meta = vec![vec![0.0_f32; k_act]; k_act];
                for r in 0..k_act {
                    for c in 0..k_act {
                        last_meta[r][c] = fwd.ssm_cache.m_attn[r * p_act + c];
                    }
                }
                let mut mm_acc = [0.0_f32; K_STRATA];
                let cnt_mm = (s * N_MM_HEADS).max(1) as f32;
                for th in 0..(s * N_MM_HEADS) {
                    for k in 0..K_STRATA {
                        mm_acc[k] += fwd.mm_cache.attn[th * K_STRATA + k];
                    }
                }
                for k in 0..K_STRATA {
                    last_mm[k] = mm_acc[k] / cnt_mm;
                }
            }
            let mut logits = model.lm_head_forward(&fwd.h_final, s, &mut backend);
            for t in 0..s {
                priors.apply_bias(
                    sample.input_ids[t],
                    cfg.markov_cap,
                    &mut logits[t * vocab_size..(t + 1) * vocab_size],
                );
            }
            let forb = corpus.guard.forbidden_mask_for(sample.content_tag);
            let (ce, sim, aud, dlogits, cnt) = masked_ce_simctg_and_audit(
                &logits,
                &sample.target_ids,
                vocab_size,
                &fwd.h_final,
                model.d_model,
                &forb,
            );
            if cnt == 0 {
                continue;
            }
            let (tag_loss, d_h_tag) = model.tag_cls_loss_and_grad(
                &fwd.h_final,
                s,
                sample.content_tag,
                &mut grads.tag_cls_head,
            );
            step_ce += ce;
            step_sim += sim;
            step_aud += aud;
            step_tag += tag_loss;
            active_items += 1;
            batch_ces.push(ce);

            let mut d_hfinal = backend.matmul_nn(&dlogits, &model.lm_head, s, model.d_model, vocab_size);
            for i in 0..d_hfinal.len() {
                d_hfinal[i] += d_h_tag[i];
            }
            let dlogits_t = transpose_f32(&dlogits, s, vocab_size);
            let dw_lm = backend.matmul_nn(&dlogits_t, &fwd.h_final, vocab_size, model.d_model, s);
            for i in 0..grads.lm_head.len() {
                grads.lm_head[i] += dw_lm[i];
            }
            model.analytic_backward(
                &sample.input_ids,
                &tiles,
                sample.content_tag,
                &fwd,
                &d_hfinal,
                &mut grads,
                &mut backend,
            );
            model.apply_hebbian_plastic_tail(&fwd.h_final, &sample.target_ids, ce, cfg.hebbian_lr);
        }

        let steps_since_anchor = step.saturating_sub(lr_warmup_anchor);
        let pos_in_period = steps_since_anchor % lr_period;
        let lr = if pos_in_period < lr_warmup_len {
            min_lr + (cfg.lr - min_lr) * ((pos_in_period as f32 + 1.0) / lr_warmup_len as f32)
        } else {
            let p = ((pos_in_period - lr_warmup_len) as f32 / (lr_period - lr_warmup_len).max(1) as f32)
                .clamp(0.0, 1.0);
            min_lr + (cfg.lr - min_lr) * 0.5 * (1.0 + (std::f32::consts::PI * p).cos())
        };
        let mut flat_p = model.flatten_params();
        let mut flat_g = grads.flatten_params();
        let inv_items = 1.0 / (active_items.max(1) as f32);
        for v in &mut flat_g {
            *v *= inv_items;
        }
        let g_norm_sq: f64 = flat_g.iter().map(|&v| (v as f64) * (v as f64)).sum();
        let g_norm = g_norm_sq.sqrt();
        if !g_norm.is_finite() {
            eprintln!("WARN_NONFINITE_GRAD | step={} | skipping optimizer update", step + 1);
        } else {
            if g_norm > 1.5 {
                let scale = (1.5 / g_norm) as f32;
                for v in &mut flat_g {
                    *v *= scale;
                }
            }
            opt.update(&mut flat_p, &flat_g, lr, 0.01);
            model.unflatten_params(&flat_p)?;
        }

        let inv_a = if active_items > 0 { 1.0 / active_items as f32 } else { 0.0 };
        let mean_ce = step_ce * inv_a;
        let mean_sim = step_sim * inv_a;
        let mean_aud = step_aud * inv_a;
        let mean_tag = step_tag * inv_a;
        let ms = t0.elapsed().as_secs_f64() * 1000.0;
        clifford_gate.step_tick();
        let tier_progress = (step + 1) as f32 / cfg.steps.max(1) as f32;
        let new_tier = if tier_progress >= 0.75 {
            4
        } else if tier_progress >= 0.50 {
            3
        } else if tier_progress >= 0.25 {
            2
        } else {
            1
        };
        if new_tier > active_tier {
            active_tier = new_tier;
            active_domain = match active_tier {
                1 => "foundations",
                2 => "operations",
                3 => "structures",
                _ => "synthesis",
            }
            .to_string();
            let promoted = streamer.promote_mature_preanchors(step as u64 + 1);
            let gid = streamer.record_gele_thought(
                last_primary_pid,
                last_sample_tag,
                format!("Tier transition T{active_tier} at step {} (promoted {promoted} pre-anchors, Δθ={last_delta_theta:.2})", step + 1),
            );
            println!("V0A3_TIER_ADVANCE | tier=T{active_tier} | step={} | promoted_preanchors={promoted} | gele=#{gid}", step + 1);
        }
        // Live dynamic semantic/shadow/pre-anchor splat minting & GELE cold archive
        if step == start_step || (step + 1) % 10 == 0 {
            let preview_raw = tok.decode(&last_sample_ids);
            let preview: String = preview_raw
                .chars()
                .map(|c| if c == '\n' || c == '\r' || c == '\t' { ' ' } else { c })
                .take(80)
                .collect();
            let sid = streamer.mint_training_semantic_splat(
                last_primary_pid,
                last_lead_tok,
                last_sample_tag,
                preview.clone(),
                mean_ce,
            );
            if last_delta_theta > 0.30 {
                let _ = streamer.form_shadow_and_preanchor(
                    last_primary_pid,
                    last_primary_coords,
                    step as u64 + 1,
                    last_sample_tag,
                    preview.clone(),
                );
            }
            last_feed_line = format!(
                "[T{active_tier}/{active_domain} | Δθ={last_delta_theta:.2} | minted=#{sid}] \"{preview}\""
            );
            if (step + 1) % 50 == 0 {
                let _ = streamer.promote_mature_preanchors(step as u64 + 1);
                let gid = streamer.record_gele_thought(
                    last_primary_pid,
                    last_sample_tag,
                    format!("step={} T{active_tier} ce={mean_ce:.3} Δθ={last_delta_theta:.2} | {preview}", step + 1),
                );
                if let Ok(mut gf) = OpenOptions::new().create(true).append(true).open(&gele_path) {
                    let esc_p = preview.replace('\\', "\\\\").replace('"', "\\\"");
                    let _ = writeln!(
                        gf,
                        "{{\"gele_id\":{gid},\"step\":{},\"tier\":{active_tier},\"portolan_id\":{last_primary_pid},\"ce\":{mean_ce:.4},\"delta_theta\":{last_delta_theta:.4},\"preview\":\"{esc_p}\"}}",
                        step + 1
                    );
                }
            }
        }
        let batch_spread = if batch_ces.len() >= 2 {
            let mn = batch_ces.iter().copied().fold(f32::INFINITY, f32::min);
            let mx = batch_ces.iter().copied().fold(f32::NEG_INFINITY, f32::max);
            (mx - mn) / mean_ce.max(0.5)
        } else {
            0.0
        };
        if !ema_ce_initialized {
            ema_ce = mean_ce;
            ema_ce_initialized = true;
        } else {
            ema_ce = 0.98 * ema_ce + 0.02 * mean_ce;
        }
        ema_ce_hist.push_back(ema_ce);
        if ema_ce_hist.len() > 101 {
            ema_ce_hist.pop_front();
        }
        if staged_total > 0 && active_tier < 4 && (step + 1) % 50 == 0 {
            let steps_in_tier = (step + 1).saturating_sub(tier_entered_step);
            let prog = (step + 1) as f32 / cfg.steps.max(1) as f32;
            let milestone_floor = match active_tier {
                1 => prog >= 0.25,
                2 => prog >= 0.50,
                3 => prog >= 0.75,
                _ => false,
            };
            let improved = tier_prev_50_ema - ema_ce;
            tier_prev_50_ema = ema_ce;
            if improved < 0.03 {
                tier_plateau_windows += 1;
            } else {
                tier_plateau_windows = 0;
            }
            if (steps_in_tier >= 300 && tier_plateau_windows >= 2) || milestone_floor {
                active_tier += 1;
                tier_entered_step = step + 1;
                tier_plateau_windows = 0;
                tier_prev_50_ema = f32::INFINITY;
                println!("V0A3_TIER_ADVANCE | step={} | active_tier={active_tier} | ema_ce={ema_ce:.4}", step + 1);
            }
        }
        for (ei, e) in model.nano_experts.iter_mut().enumerate() {
            e.age_steps += 1;
            let md = grads.nano_experts.get(ei).map(|g| g.last_marginal_delta * inv_a).unwrap_or(0.0);
            let eff_ce = (mean_ce + md.clamp(-0.5, 0.5) * 2.0).max(0.05);
            e.ema_loss = 0.9 * e.ema_loss + 0.1 * eff_ce;
            e.ema_audit = 0.9 * e.ema_audit + 0.1 * mean_aud;
        }
        // Live bidirectional Nano-Expert growth, multiplication & Pareto replacement every 20 steps.
        if (step + 1) % 20 == 0 {
            let mut protected_ids: std::collections::HashSet<u64> = std::collections::HashSet::new();
            let mut niche_counts: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
            let mut niche_best: std::collections::HashMap<u32, f32> = std::collections::HashMap::new();
            for e in &model.nano_experts {
                *niche_counts.entry(e.niche_id).or_insert(0) += 1;
                let cur = niche_best.entry(e.niche_id).or_insert(f32::INFINITY);
                if e.ema_loss < *cur {
                    *cur = e.ema_loss;
                }
                if e.age_steps < 20 {
                    protected_ids.insert(e.expert_id);
                }
                if let Some(ae) = eco_arena.active_pool.iter_mut().find(|x| x.expert_id == e.expert_id) {
                    ae.val_loss = e.ema_loss;
                    ae.audit_penalty = e.ema_audit;
                }
            }
            let stalled = if ema_ce_hist.len() >= 100 {
                let old_ema = ema_ce_hist.front().copied().unwrap_or(ema_ce);
                (old_ema - ema_ce) < 0.02
            } else {
                mean_ce >= prev_20_ce - 0.01 || step < 400
            };
            if stalled {
                consecutive_ema_stalls += 1;
            } else {
                consecutive_ema_stalls = 0;
            }
            prev_20_ce = mean_ce;
            let mut roster_changed = false;

            // 1) Run tournament FIRST, protecting young challengers, last-in-niche survivors,
            // and (while awake) any expert within 0.05 of its niche's best ema_loss.
            if model.nano_experts.len() > 4 {
                let rep = eco_arena.run_tournament_step(&train_pressure);
                let mut restored_archived = Vec::new();
                let mut kept_archive = Vec::new();
                let mut kept_niche_counts: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
                for ae in &eco_arena.active_pool {
                    *kept_niche_counts.entry(ae.niche_id).or_insert(0) += 1;
                }
                for mut ae in eco_arena.cold_archive.drain(..) {
                    let is_young = protected_ids.contains(&ae.expert_id);
                    let last_in_niche = kept_niche_counts.get(&ae.niche_id).copied().unwrap_or(0) == 0;
                    let below_floor = eco_arena.active_pool.len() < 4;
                    let best_in_niche = niche_best.get(&ae.niche_id).copied().unwrap_or(ae.val_loss);
                    let close_to_best = cached_sleep_pressure < 70.0 && (ae.val_loss - best_in_niche) <= 0.05;
                    if (is_young || last_in_niche || below_floor || close_to_best)
                        && model.nano_experts.iter().any(|x| x.expert_id == ae.expert_id)
                    {
                        ae.active = true;
                        *kept_niche_counts.entry(ae.niche_id).or_insert(0) += 1;
                        restored_archived.push(ae);
                    } else {
                        kept_archive.push(ae);
                    }
                }
                eco_arena.cold_archive = kept_archive;
                let restored_cnt = restored_archived.len();
                eco_arena.active_pool.extend(restored_archived);
                let effective_replaced = rep.replaced_by_pareto.saturating_sub(restored_cnt);
                if effective_replaced > 0 {
                    pareto_total_replacements += effective_replaced;
                    let active_ids: std::collections::HashSet<u64> =
                        eco_arena.active_pool.iter().map(|e| e.expert_id).collect();
                    let mut kept = Vec::with_capacity(model.nano_experts.len());
                    for ex in model.nano_experts.drain(..) {
                        if active_ids.contains(&ex.expert_id) {
                            kept.push(ex);
                        } else {
                            cold_archive_experts.push(ex);
                            roster_changed = true;
                        }
                    }
                    model.nano_experts = kept;
                }
            }

            // 2) THEN evaluate CliffordGrowthGate (2-window hysteresis + 2-speed cooldown) and spawn.
            let mut action = clifford_gate.evaluate_window(stalled, last_delta_theta, batch_spread);
            if cached_sleep_pressure < 70.0 && action == CliffordGrowthAction::SlimOnly {
                let target_niche = (((step + 1) / 20) as u32) % 4;
                let sample_shape = model
                    .nano_experts
                    .iter()
                    .find(|e| e.niche_id == target_niche)
                    .or_else(|| model.nano_experts.first())
                    .map(|e| e.shape);
                action = match sample_shape {
                    Some(sh) if sh.width_dim < 256 => CliffordGrowthAction::GrowWidth,
                    Some(sh) if sh.depth_layers < 8 => CliffordGrowthAction::GrowLength,
                    _ => CliffordGrowthAction::ForkSwarm,
                };
            }
            if model.nano_experts.len() < 16 && action != CliffordGrowthAction::HoldCooldown {
                let target_niche = (((step + 1) / 20) as u32) % 4;
                let spawned_ids = eco_arena.spawn_for_clifford_action(target_niche, action, &train_pressure);
                for sid in spawned_ids {
                    if model.nano_experts.len() >= 16 {
                        break;
                    }
                    if let Some(ae) = eco_arena.active_pool.iter().find(|x| x.expert_id == sid) {
                        model.nano_experts.push(LiveNanoExpert::new(
                            sid,
                            ae.niche_id,
                            cfg.d_model,
                            ae.shape,
                            &mut eco_rng,
                        ));
                        roster_changed = true;
                    }
                }
            }

            // 3) Identity-initialized 4-layer reversible backbone block growth (cap 24).
            let free_vram_bytes = cached_vram_total.saturating_sub(cached_vram_used);
            if consecutive_ema_stalls >= 2
                && cached_sleep_pressure < 65.0
                && free_vram_bytes >= (2.5 * 1024.0 * 1024.0 * 1024.0) as u64
                && model.layers.len() < 24
                && (step + 1).saturating_sub(last_backbone_growth_step) >= 400
            {
                model.grow_backbone_block(&mut eco_rng);
                last_backbone_growth_step = step + 1;
                consecutive_ema_stalls = 0;
                lr_warmup_anchor = step + 1;
                roster_changed = true;
                println!(
                    "V0A3_BACKBONE_GROW | step={} | layers={} | free_vram_gib={:.2}",
                    step + 1,
                    model.layers.len(),
                    free_vram_bytes as f64 / (1024.0 * 1024.0 * 1024.0)
                );
            }

            if roster_changed {
                opt = AdamWState::new(model.param_count());
                println!(
                    "V0A_ECOLOGY_STEP {} | active_experts={} | archived={} | pareto_replaced={}",
                    step + 1,
                    model.nano_experts.len(),
                    cold_archive_experts.len(),
                    pareto_total_replacements
                );
            }
        }
        // Self-organizing Lobe promotion: co-activating niche experts form a local Attention-SSM Lobe.
        if model.lobes.len() < 8 {
            let mut niche_freq: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
            for e in &model.nano_experts {
                *niche_freq.entry(e.niche_id).or_insert(0) += 1;
            }
            for (niche, cnt) in niche_freq {
                if cnt >= 2 && !model.lobes.iter().any(|l| l.niche_id == niche && l.anchor_portolan_id == last_primary_pid) {
                    let c = coact_counts.entry((niche, last_primary_pid)).or_insert(0);
                    *c += 1;
                    if *c >= 15 {
                        let lid = next_lobe_id;
                        next_lobe_id += 1;
                        model.lobes.push(LiveExpertLobe::new(lid, niche, last_primary_pid, cfg.d_model, &mut eco_rng));
                        opt = AdamWState::new(model.param_count());
                        println!(
                            "V0A3_LOBE_FORMED | lobe_id={lid} | niche={niche} | portolan={last_primary_pid} | total_lobes={}",
                            model.lobes.len()
                        );
                        break;
                    }
                }
            }
        }

        if let Some(jw) = journal_writer.as_mut() {
            let _ = writeln!(
                jw,
                "{{\"step\":{},\"ce\":{:.6},\"simctg\":{:.6},\"audit_loss\":{:.6},\"tag_loss\":{:.6},\"lr\":{:.8},\"ms\":{:.2}}}",
                step + 1,
                mean_ce,
                mean_sim,
                mean_aud,
                mean_tag,
                lr,
                ms
            );
            if (step + 1) % 10 == 0 {
                let _ = jw.flush();
            }
        }

        let do_save = (step + 1) % cfg.save_every == 0 || step + 1 == cfg.steps;
        if do_save {
            last_val_ce = eval_val_ce(&model, &corpus.val, &priors, &corpus.guard, cfg.markov_cap, &mut streamer, &mut backend);
            let _ = save_ab_checkpoint(&cfg.run_dir, slot_a, step + 1, last_val_ce, &model)?;
            slot_a = !slot_a;
            println!(
                "STEP {} | ce={:.4} | audit={:.4} | tag={:.4} | val_ce={:.4} | lr={:.2e} | ms={:.1}",
                step + 1,
                mean_ce,
                mean_aud,
                mean_tag,
                last_val_ce,
                lr,
                ms
            );
        }

        // Throttle live viewer snapshot sync to reduce mutex contention & overhead.
        if do_save || step == start_step || (step + 1) % 5 == 0 || phase_override.is_some() {
            if let Ok(mut snap) = shared_snap.lock() {
                snap.phase = phase_override.unwrap_or("TRAINING").to_string();
                phase_override = None;
                snap.vram_used_bytes = cached_vram_used;
                snap.vram_total_bytes = cached_vram_total;
                snap.ram_used_bytes = cached_ram_used;
                snap.ram_total_bytes = cached_ram_total;
                snap.sleep_pressure_pct = cached_sleep_pressure;
                snap.micro_sleep_count = micro_sleep_count;
                snap.step = step + 1;
                snap.ms_per_step = ms;
                snap.eta_seconds = (cfg.steps.saturating_sub(step + 1)) as f64 * (ms / 1000.0);
                snap.ce_loss = mean_ce;
                snap.val_ce = last_val_ce;
                snap.audit_loss = mean_aud;
                snap.tag_loss = mean_tag;
                snap.simctg = mean_sim;
                snap.lr = lr;
                snap.current_content_tag = last_tag_str;
                snap.total_portolans = streamer.total_portolan_count();
                snap.total_splat_count = streamer.total_splat_count();
                let max_pid = last_active_portolans.iter().copied().max().unwrap_or(0) as usize;
                let heat_len = snap.total_portolans.max(max_pid);
                if snap.portolan_heat.len() < heat_len {
                    snap.portolan_heat.resize(heat_len, 0.0);
                }
                for h in &mut snap.portolan_heat {
                    *h *= 0.94;
                }
                for &pid in &last_active_portolans {
                    let idx = (pid as usize).saturating_sub(1);
                    if idx < snap.portolan_heat.len() {
                        snap.portolan_heat[idx] = (snap.portolan_heat[idx] + 0.35).min(1.0);
                    }
                }
                snap.active_portolan_ids = last_active_portolans;
                snap.resident_portolans = streamer.stats().resident_portolans;
                snap.active_splat_count = last_active_splats;
                snap.active_tier = active_tier;
                snap.active_domain = active_domain.clone();
                snap.exit_delta_theta = last_delta_theta;
                snap.active_lobes = model.lobes.len();
                snap.dynamic_splats = streamer
                    .recent_dynamic_summaries()
                    .into_iter()
                    .map(|d| (d.splat_id, d.owner_portolan_id, d.kind_label, d.content_tag, d.preview))
                    .collect();
                let (m_sem, m_shd, m_pre, m_gele) = streamer.memory_formation_counts();
                snap.minted_semantic_splats = m_sem;
                snap.shadow_splats = m_shd;
                snap.preanchor_splats = m_pre;
                snap.gele_thoughts = m_gele;
                if !last_feed_line.is_empty() {
                    snap.recent_eval_line = last_feed_line.clone();
                }
                snap.meta_attn = last_meta;
                snap.vertical_mm_5 = last_mm;
                for h in 0..N_TEMP_HEADS {
                    snap.temp_decay_4[h] = softplus(model.ssm.temp_log_decay[h]);
                    snap.temp_phase_4[h] = model.ssm.temp_phase_gain[h];
                }
                snap.archived_expert_count = cold_archive_experts.len();
                snap.pareto_replacements = pareto_total_replacements;
                sync_ecology_snapshot(&model, &train_pressure, &mut snap, false);
                snap.history.push((step + 1, mean_ce, last_val_ce, mean_aud, mean_tag));
                if snap.history.len() > 200 {
                    snap.history.remove(0);
                }
                snap.write_atomic(&telemetry_path);
            }
        }
        // Lightweight DWM / host scheduler breathing yield between steps.
        std::thread::sleep(std::time::Duration::from_millis(1));
    }

    if cfg.sleep_cycles > 0 {
        if let Ok(mut snap) = shared_snap.lock() {
            snap.phase = "DREAMING_SLEEP".to_string();
            sync_ecology_snapshot(&model, &sleep_pressure, &mut snap, true);
            snap.recent_eval_line = "METIS Bicameral Sleep consolidation & ecology slimming...".to_string();
            snap.write_atomic(&telemetry_path);
        }
        let pre_val = eval_val_ce(&model, &corpus.val, &priors, &corpus.guard, cfg.markov_cap, &mut streamer, &mut backend);
        let backup = model.flatten_params();
        let mut p = backup.clone();
        for v in &mut p {
            *v *= 0.999;
        }
        model.unflatten_params(&p)?;
        let post_val = eval_val_ce(&model, &corpus.val, &priors, &corpus.guard, cfg.markov_cap, &mut streamer, &mut backend);
        if post_val > pre_val {
            model.unflatten_params(&backup)?;
            println!("METIS_SLEEP_ROLLBACK | pre_val={pre_val:.4} | post_val={post_val:.4}");
        } else {
            println!("METIS_SLEEP_COMMIT | pre_val={pre_val:.4} | post_val={post_val:.4}");
        }
    }
    Ok(())
}

impl PureRustGraceV09Model {
    /// Append 4 reversible rotor layers with zeroed output projections so the
    /// added block is an exact identity transform at birth.
    pub(crate) fn grow_backbone_block(&mut self, rng: &mut Rng) {
        for _ in 0..4 {
            let mut layer = RevAttnSplatRotorLayer::new(self.half, rng);
            layer.f.wo.fill(0.0);
            layer.f.bo.fill(0.0);
            layer.g.w2.fill(0.0);
            layer.g.b2.fill(0.0);
            self.layers.push(layer);
        }
        self.num_layers = self.layers.len();
    }
}

/// Extract a JSON string value for `"key":"..."` without pulling in external crates.
fn json_extract_str(line: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = line.find(&needle)? + needle.len();
    let bytes = line.as_bytes();
    let mut out = String::new();
    let mut i = start;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && i + 1 < bytes.len() {
            let next = bytes[i + 1];
            match next {
                b'n' => out.push('\n'),
                b'r' => out.push('\r'),
                b't' => out.push('\t'),
                b'"' => out.push('"'),
                b'\\' => out.push('\\'),
                _ => out.push(next as char),
            }
            i += 2;
        } else if b == b'"' {
            return Some(out);
        } else {
            out.push(b as char);
            i += 1;
        }
    }
    None
}

/// Load staged `v0a3_curriculum/tier_{1..4}/*.jsonl` into 4 tier buckets.
/// Strips `voice_pending:` markers, tokenizes, and pads targets with `IGNORE_TARGET`.
fn load_v0a3_curriculum_tiers(
    ai_grace_dir: &Path,
    tok: &GraceBpeTokenizer,
    vocab_size: usize,
    seq_len: usize,
) -> [Vec<(String, IsolatedSample)>; 4] {
    let mut tiers: [Vec<(String, IsolatedSample)>; 4] = Default::default();
    let base = ai_grace_dir.join("distill_out").join("v0a3_curriculum");
    for t_idx in 0..4usize {
        let dir = base.join(format!("tier_{}", t_idx + 1));
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        let mut paths: Vec<PathBuf> = rd
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("jsonl"))
            .collect();
        paths.sort();
        for path in paths {
            let Ok(content) = fs::read_to_string(&path) else { continue };
            for line in content.lines() {
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                let Some(raw_text) = json_extract_str(line, "text") else { continue };
                let cleaned = if let Some(pos) = raw_text.find("voice_pending:") {
                    raw_text[..pos].trim().to_string()
                } else {
                    raw_text
                };
                if cleaned.is_empty() {
                    continue;
                }
                let domain = json_extract_str(line, "domain").unwrap_or_else(|| "foundations".to_string());
                let raw_ids: Vec<u32> = tok
                    .encode(&cleaned)
                    .into_iter()
                    .map(|id| id % vocab_size as u32)
                    .collect();
                if raw_ids.len() < 2 {
                    continue;
                }
                let take = raw_ids.len().min(seq_len + 1);
                let mut input_ids = raw_ids[..take - 1].to_vec();
                let mut target_ids: Vec<u32> = raw_ids[1..take].to_vec();
                while input_ids.len() < seq_len {
                    input_ids.push(0);
                    target_ids.push(IGNORE_TARGET);
                }
                input_ids.truncate(seq_len);
                target_ids.truncate(seq_len);
                let content_tag = match domain.as_str() {
                    "programming" | "code" => SplatContentTag::new(
                        SplatFileType::SourceCode,
                        SplatLanguage::Rust,
                        SplatEncoding::Utf8,
                    ),
                    _ => SplatContentTag::new(
                        SplatFileType::PlainText,
                        SplatLanguage::EnglishProse,
                        SplatEncoding::Utf8,
                    ),
                };
                tiers[t_idx].push((
                    domain,
                    IsolatedSample {
                        input_ids,
                        target_ids,
                        content_tag,
                    },
                ));
            }
        }
    }
    tiers
}

/// Multi-mode generation evaluator using clean `h_final` logits, presence/frequency
/// repetition penalty over the last 64 tokens, temperature + top-k + top-p sampling,
/// `ArtifactGuardTable` decoding mask, and `audit_output_against_tag` checks.
pub fn evaluate_pure_rust_v09_generation(
    ai_grace_dir: &Path,
    run_dir: &Path,
    max_new_tokens: usize,
) -> Result<String, String> {
    let mut backend = HybridComputeBackend::init(256 * 1024 * 1024);
    let tok_path = ai_grace_dir
        .join("distill_out")
        .join("local_corpus")
        .join("bpe_tokenizer.json");
    let tok = GraceBpeTokenizer::from_file(&tok_path)?;
    let vocab_size = tok.vocab_size().max(16_384);
    let guard = ArtifactGuardTable::from_tokenizer(&tok, vocab_size);

    let a = run_dir.join("ckpt_v09_rust_a.bin");
    let b = run_dir.join("ckpt_v09_rust_b.bin");
    let (step, model) = [a, b]
        .into_iter()
        .filter_map(|p| load_checkpoint(&p).ok())
        .max_by_key(|(s, _)| *s)
        .unwrap_or_else(|| (0, PureRustGraceV09Model::new(vocab_size, 256, 18, 1337)));

    let priors = PriorTable::decode(
        &fs::read(run_dir.join("rust_statistical_priors.bin")).unwrap_or_default(),
    )
    .unwrap_or_else(|| PriorTable::empty(vocab_size));
    let mut streamer = open_or_fallback_streamer(ai_grace_dir);

    let modes: &[(SplatContentTag, &str)] = &[
        (
            SplatContentTag::new(SplatFileType::PlainText, SplatLanguage::T13LoreProse, SplatEncoding::Utf8),
            "In T13 narrative physics, ",
        ),
        (
            SplatContentTag::new(SplatFileType::SourceCode, SplatLanguage::Rust, SplatEncoding::Utf8),
            "pub fn clamp_unit(",
        ),
        (
            SplatContentTag::new(SplatFileType::Xhtml, SplatLanguage::XhtmlMarkup, SplatEncoding::Utf8),
            "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\">",
        ),
        (
            SplatContentTag::new(SplatFileType::PlainText, SplatLanguage::EnglishProse, SplatEncoding::Utf8),
            "Once upon a time, ",
        ),
    ];

    let temperature = 0.8_f32;
    let top_k = 40usize;
    let top_p = 0.92_f32;
    let presence_penalty = 1.2_f32;
    let frequency_penalty = 0.4_f32;

    let mut summary = String::new();
    for (mode_idx, &(tag, prompt)) in modes.iter().enumerate() {
        let mut rng_state: u64 = 1337 + mode_idx as u64;
        let forb = guard.forbidden_mask_for(tag);
        let mut ids: Vec<u32> = tok
            .encode(prompt)
            .into_iter()
            .map(|t| t % model.vocab_size as u32)
            .collect();
        if ids.is_empty() {
            ids.push(1);
        }
        for _ in 0..max_new_tokens {
            let tiles = streamer.stream_sequence_tiles(&ids, SEGMENT_STRIDE, ScopeLevel::Player, 0.0);
            let fwd = model.forward_full(&ids, &tiles, tag, &mut backend);
            let s = ids.len();
            let d = model.d_model;
            let h_last = &fwd.h_final[(s - 1) * d..s * d];
            let mut logits = model.lm_head_forward(h_last, 1, &mut backend);
            priors.apply_bias(*ids.last().unwrap(), DEFAULT_MARKOV_CAP, &mut logits);
            for (i, &is_f) in forb.iter().enumerate() {
                if is_f && i < logits.len() {
                    logits[i] -= 10.0;
                }
            }
            // Presence + frequency repetition penalty over last 64 tokens.
            let win_start = ids.len().saturating_sub(64);
            let mut counts: std::collections::HashMap<u32, u32> = std::collections::HashMap::new();
            for &tid in &ids[win_start..] {
                *counts.entry(tid).or_insert(0) += 1;
            }
            for (&tid, &cnt) in &counts {
                let idx = tid as usize;
                if idx < logits.len() {
                    logits[idx] -= presence_penalty + frequency_penalty * cnt as f32;
                }
            }
            // Temperature scaling + top-k + top-p sampling with deterministic xorshift RNG.
            let inv_t = 1.0 / temperature.max(1e-4);
            let mut order: Vec<usize> = (0..logits.len()).collect();
            order.sort_by(|&i, &j| logits[j].partial_cmp(&logits[i]).unwrap_or(std::cmp::Ordering::Equal));
            order.truncate(top_k.min(order.len()));
            let max_l = logits[order[0]];
            let mut probs: Vec<f32> = order
                .iter()
                .map(|&i| ((logits[i] - max_l) * inv_t).exp())
                .collect();
            let sum_p: f32 = probs.iter().sum::<f32>().max(1e-12);
            for p in &mut probs {
                *p /= sum_p;
            }
            let mut cum = 0.0_f32;
            let mut keep = 1usize;
            for (k, &p) in probs.iter().enumerate() {
                cum += p;
                keep = k + 1;
                if cum >= top_p {
                    break;
                }
            }
            probs.truncate(keep);
            order.truncate(keep);
            let renorm: f32 = probs.iter().sum::<f32>().max(1e-12);
            // xorshift64
            rng_state ^= rng_state << 13;
            rng_state ^= rng_state >> 7;
            rng_state ^= rng_state << 17;
            let u = ((rng_state >> 11) as f64 / ((1u64 << 53) as f64)) as f32 * renorm;
            let mut acc = 0.0_f32;
            let mut chosen = order[0];
            for (&idx, &p) in order.iter().zip(probs.iter()) {
                acc += p;
                if acc >= u {
                    chosen = idx;
                    break;
                }
            }
            ids.push(chosen as u32);
        }
        let text = tok.decode(&ids);
        let verdict = audit_output_against_tag(tag, &text);
        let line = format!(
            "V09_RUST_EVAL | ckpt_step={step} | mode={}/{}/{} | audit_pass={} | reasons={:?} | text={:?}",
            tag.file_type.as_str(),
            tag.language.as_str(),
            tag.encoding.as_str(),
            verdict.passed,
            verdict.failure_reasons,
            text
        );
        println!("{line}");
        summary.push_str(&line);
        summary.push('\n');
    }
    Ok(summary)
}

/// Comprehensive self-test verifying exact inverse + central FD gradients across
/// ALL 5 subsystems + `audit_output_against_tag`.
pub fn run_v09_rust_selftest() -> Result<(), String> {
    apply_rust_host_safety();
    let mut backend = HybridComputeBackend::init(64 * 1024 * 1024);
    let tag = SplatContentTag::new(
        SplatFileType::PlainText,
        SplatLanguage::T13LoreProse,
        SplatEncoding::Utf8,
    );
    let tiles = vec![StreamedSplatTile::empty()];

    // (1) 16-layer (4x4, seam_stride=4) reversible exact inverse
    let mut m16 = PureRustGraceV09Model::new(128, 32, 16, 42);
    m16.seam_stride = 4;
    let inp = vec![1u32, 5, 12, 3, 9, 21, 4, 7];
    let fwd16 = m16.forward_full(&inp, &tiles, tag, &mut backend);
    let e_orig = m16.embed_sequence(&inp, &[0.0; SPLAT_COND_DIM], tag);
    let (mut y1, mut y2) = (fwd16.y1_final.clone(), fwd16.y2_final.clone());
    for li in (0..m16.layers.len()).rev() {
        if let Some((_, ay1, ay2)) = fwd16.seam_anchors.iter().find(|(idx, _, _)| *idx == li) {
            y1.copy_from_slice(ay1);
            y2.copy_from_slice(ay2);
        }
        let (x1, x2) =
            PureRustGraceV09Model::inverse_layer(&m16.layers[li], &y1, &y2, &fwd16.g_seq, inp.len(), m16.half, &mut backend);
        y1 = x1;
        y2 = x2;
    }
    let rec = concat_halves(&y1, &y2, inp.len(), m16.half);
    let max_inv_err = e_orig
        .iter()
        .zip(rec.iter())
        .map(|(a, b)| (a - b).abs())
        .fold(0.0_f32, f32::max);
    if max_inv_err >= 1e-2 {
        return Err(format!("16-layer seam-anchored inverse error too large: {max_inv_err:.3e}"));
    }

    // (2) Central FD gradient check on all 6 subsystems
    let m = PureRustGraceV09Model::new(32, 16, 3, 7);
    let inp2 = vec![2u32, 4, 6, 8];
    let fwd = m.forward_full(&inp2, &tiles, tag, &mut backend);
    let dh = vec![0.5_f32; fwd.h_final.len()];
    let mut g = m.zero_grads();
    m.analytic_backward(&inp2, &tiles, tag, &fwd, &dh, &mut g, &mut backend);

    let check_fd = |label: &str, analytic: f32, mutate: &dyn Fn(&mut PureRustGraceV09Model, f32)| -> Result<f32, String> {
        let eps = 1e-3_f32;
        let mut mp = m.clone();
        mutate(&mut mp, eps);
        let fp = mp.forward_full(&inp2, &tiles, tag, &mut HybridComputeBackend::init(16 * 1024 * 1024));
        let lp: f32 = fp.h_final.iter().zip(&dh).map(|(a, b)| a * b).sum();
        let mut mm = m.clone();
        mutate(&mut mm, -eps);
        let fm = mm.forward_full(&inp2, &tiles, tag, &mut HybridComputeBackend::init(16 * 1024 * 1024));
        let lm: f32 = fm.h_final.iter().zip(&dh).map(|(a, b)| a * b).sum();
        let fd = (lp - lm) / (2.0 * eps);
        let err = (analytic - fd).abs();
        if err >= 1e-2 {
            return Err(format!("{label} FD mismatch: analytic={analytic:.6} fd={fd:.6} err={err:.3e}"));
        }
        Ok(err)
    };

    let e_attn = check_fd("Tier1_CausalAttnSplat", g.layers[0].f.wo[0], &|mm, d| mm.layers[0].f.wo[0] += d)?;
    let e_ssm = check_fd("Tier2a_SpatialMetaSsm", g.ssm.meta_o_w[0], &|mm, d| mm.ssm.meta_o_w[0] += d)?;
    let e_temp = check_fd("Tier2b_TemporalAttn_w_o", g.ssm.w_temp_o[0], &|mm, d| mm.ssm.w_temp_o[0] += d)?;
    let e_tdec = check_fd("Tier2b_TemporalAttn_decay", g.ssm.temp_log_decay[0], &|mm, d| mm.ssm.temp_log_decay[0] += d)?;
    let e_mm = check_fd("Tier3_MetaMetaAttn_wo", g.meta_meta.wo[0], &|mm, d| mm.meta_meta.wo[0] += d)?;
    let e_exp = check_fd("v0a_LiveNanoExpert_w_out", g.nano_experts[0].w_out[0], &|mm, d| mm.nano_experts[0].w_out[0] += d)?;

    // (2b) Central FD gradient check on LiveExpertLobe (local Attention-SSM)
    let mut ml = m.clone();
    let mut lrng = Rng::new(99);
    let mut lobe = LiveExpertLobe::new(1, 0, 1, ml.d_model, &mut lrng);
    for v in &mut lobe.w_out {
        *v = 0.08;
    }
    ml.lobes.push(lobe);
    let fl = ml.forward_full(&inp2, &tiles, tag, &mut backend);
    let mut gl = ml.zero_grads();
    ml.analytic_backward(&inp2, &tiles, tag, &fl, &dh, &mut gl, &mut backend);
    let check_lobe_fd = |analytic: f32, mutate: &dyn Fn(&mut PureRustGraceV09Model, f32)| -> Result<f32, String> {
        let eps = 1e-3_f32;
        let mut mp = ml.clone();
        mutate(&mut mp, eps);
        let fp = mp.forward_full(&inp2, &tiles, tag, &mut HybridComputeBackend::init(16 * 1024 * 1024));
        let lp: f32 = fp.h_final.iter().zip(&dh).map(|(a, b)| a * b).sum();
        let mut mm = ml.clone();
        mutate(&mut mm, -eps);
        let fm = mm.forward_full(&inp2, &tiles, tag, &mut HybridComputeBackend::init(16 * 1024 * 1024));
        let lm: f32 = fm.h_final.iter().zip(&dh).map(|(a, b)| a * b).sum();
        let fd = (lp - lm) / (2.0 * eps);
        let err = (analytic - fd).abs();
        if err >= 1e-2 {
            return Err(format!("v0a3_LiveExpertLobe FD mismatch: analytic={analytic:.6} fd={fd:.6} err={err:.3e}"));
        }
        Ok(err)
    };
    let e_lobe = check_lobe_fd(gl.lobes[0].logit_a[0], &|mm, d| mm.lobes[0].logit_a[0] += d)?;

    // (3) Output failure-mode auditor sanity check
    if !audit_output_against_tag(tag, "The ship threads the corridor cleanly.").passed {
        return Err("auditor rejected clean prose".into());
    }
    if audit_output_against_tag(tag, "It&#39;s // FILE: leak.rs").passed {
        return Err("auditor failed to catch entity/header leak".into());
    }

    println!(
        "V0A3_RUST_V6_SELFTEST_OK | inv_err={max_inv_err:.2e} | fd_attn={e_attn:.2e} | fd_ssm={e_ssm:.2e} | fd_temp={e_temp:.2e} | fd_tdec={e_tdec:.2e} | fd_mm={e_mm:.2e} | fd_exp={e_exp:.2e} | fd_lobe={e_lobe:.2e} | backend={}",
        backend.device_summary()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grow_backbone_block_is_identity_at_birth() {
        let mut backend = HybridComputeBackend::init(32 * 1024 * 1024);
        let mut model = PureRustGraceV09Model::new(64, 16, 4, 42);
        let tiles = vec![StreamedSplatTile::empty()];
        let tag = SplatContentTag::new(
            SplatFileType::PlainText,
            SplatLanguage::EnglishProse,
            SplatEncoding::Utf8,
        );
        let ids = vec![1u32, 3, 5, 7];
        let before = model.forward_full(&ids, &tiles, tag, &mut backend).b3;
        let mut rng = Rng::new(999);
        model.grow_backbone_block(&mut rng);
        assert_eq!(model.layers.len(), 8);
        assert_eq!(model.num_layers, 8);
        let after = model.forward_full(&ids, &tiles, tag, &mut backend).b3;
        let max_diff = before
            .iter()
            .zip(after.iter())
            .map(|(a, b)| (a - b).abs())
            .fold(0.0_f32, f32::max);
        assert!(
            max_diff < 1e-5,
            "grow_backbone_block altered b3 at birth: max_diff={max_diff:.3e}"
        );
    }
}
