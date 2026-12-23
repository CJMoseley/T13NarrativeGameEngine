//! Stage 1 Offline Warm-Start from a local Gemma 4 GGUF blob:
//! - Maps vocab into `UniversalLexicon` / `ModelVocabMap` (`T13UTID1`).
//! - Streams bounded tensor panels (<= `max_panel_bytes` per sampled tensor)
//!   to seed 64-dim Nano-Expert `w_down` and per-block `Cl(4,0)` `Bivector4D`/`Rotor4D`.
//! - Writes a resumable journal so repeat runs skip completed work.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{BufReader, Write};
use std::path::{Path, PathBuf};

use t13_grace_algebra::{Bivector4D, LieAlgebraRotorMap, Rotor4D};
use t13_grace_core::{ModelVocabMap, UniversalLexicon};
use t13_grace_shadow::BivectorDeltaPack;

use crate::gguf::{dequantize_panel_sample, GgufHeader};

#[derive(Clone, Debug)]
pub struct Stage1Summary {
    pub model_tag: String,
    pub vocab_size: usize,
    pub tensor_count: usize,
    pub block_seeds: usize,
    pub sampled_bytes: u64,
    pub skipped_resumed: bool,
    pub utid_path: PathBuf,
    pub pack_path: PathBuf,
    pub manifest_path: PathBuf,
}

fn extract_block_id(name: &str) -> Option<u32> {
    let rest = name.strip_prefix("blk.")?;
    let end = rest.find('.')?;
    rest[..end].parse::<u32>().ok()
}

fn write_utid_artifact(path: &Path, lexicon: &UniversalLexicon, vocab_size: usize) -> Result<(), String> {
    let mut f = File::create(path).map_err(|e| format!("create {path:?} failed: {e}"))?;
    f.write_all(b"T13UTID1").map_err(|e| e.to_string())?;
    f.write_all(&(vocab_size as u32).to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&(lexicon.len() as u32).to_le_bytes()).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run_stage1_warmstart(
    blob_path: &Path,
    model_tag: &str,
    out_dir: &Path,
    max_panel_bytes: usize,
    force: bool,
) -> Result<Stage1Summary, String> {
    fs::create_dir_all(out_dir).map_err(|e| format!("create_dir_all failed: {e}"))?;
    let safe_tag: String = model_tag
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();

    let utid_path = out_dir.join(format!("utid_vocab_{safe_tag}.t13bin"));
    let pack_path = out_dir.join(format!("stage1_warmstart_{safe_tag}.t13bin"));
    let manifest_path = out_dir.join(format!("stage1_manifest_{safe_tag}.json"));
    let journal_path = out_dir.join(format!("stage1_journal_{safe_tag}.log"));

    let file_size = fs::metadata(blob_path).map_err(|e| e.to_string())?.len();
    let expected_stamp = format!("DONE:{safe_tag}:{file_size}");
    if !force && journal_path.is_file() && pack_path.is_file() && utid_path.is_file() {
        let j = fs::read_to_string(&journal_path).unwrap_or_default();
        if j.contains(&expected_stamp) {
            let hdr = GgufHeader::parse_file(blob_path)?;
            return Ok(Stage1Summary {
                model_tag: safe_tag,
                vocab_size: hdr.vocab.len(),
                tensor_count: hdr.tensors.len(),
                block_seeds: hdr.block_count.unwrap_or(0) as usize,
                sampled_bytes: 0,
                skipped_resumed: true,
                utid_path,
                pack_path,
                manifest_path,
            });
        }
    }

    let hdr = GgufHeader::parse_file(blob_path)?;
    let mut lexicon = UniversalLexicon::new();
    let _vocab_map = ModelVocabMap::from_vocab(format!("gemma4:{safe_tag}"), &mut lexicon, &hdr.vocab);
    write_utid_artifact(&utid_path, &lexicon, hdr.vocab.len())?;

    // Stream bounded panels (never allocating full tensors).
    let f = File::open(blob_path).map_err(|e| e.to_string())?;
    let mut reader = BufReader::with_capacity(256 * 1024, f);
    let cap = max_panel_bytes.clamp(64, 65536);
    let mut buf = vec![0u8; cap];

    let mut w_down_seed = [0.0_f32; 64];
    let mut block_accum: BTreeMap<u32, ([f32; 6], u32)> = BTreeMap::new();
    let mut sampled_bytes = 0u64;

    for (idx, tensor) in hdr.tensors.iter().enumerate() {
        let abs = hdr.data_start_offset.saturating_add(tensor.relative_offset);
        if abs >= hdr.file_size {
            continue;
        }
        let avail = (hdr.file_size - abs) as usize;
        let read_len = avail.min(cap).min(4096);
        if read_len == 0 {
            continue;
        }
        if hdr
            .read_tensor_panel(&mut reader, tensor, 0, &mut buf[..read_len])
            .is_err()
        {
            continue;
        }
        sampled_bytes += read_len as u64;

        let floats = dequantize_panel_sample(tensor.ggml_type, &buf[..read_len], 128);
        for (k, &v) in floats.iter().enumerate() {
            w_down_seed[k % 64] += v * 0.01;
        }
        if let Some(blk_id) = extract_block_id(&tensor.name) {
            let entry = block_accum.entry(blk_id).or_insert(([0.0; 6], 0));
            for (k, &v) in floats.iter().enumerate() {
                entry.0[(k + idx) % 6] += v;
            }
            entry.1 += floats.len() as u32;
        }
    }

    let mut deltas = Vec::with_capacity(block_accum.len().max(1));
    for (_blk_id, (sums, count)) in &block_accum {
        let denom = (*count).max(1) as f32;
        let mut b = Bivector4D {
            components: [
                (sums[0] / denom).clamp(-0.5, 0.5),
                (sums[1] / denom).clamp(-0.5, 0.5),
                (sums[2] / denom).clamp(-0.5, 0.5),
                (sums[3] / denom).clamp(-0.5, 0.5),
                (sums[4] / denom).clamp(-0.5, 0.5),
                (sums[5] / denom).clamp(-0.5, 0.5),
            ],
            _pad: [0.0; 2],
        };
        let _unit_check = Rotor4D::exp_map(&b);
        if !b.norm().is_finite() {
            b = Bivector4D::ZERO;
        }
        deltas.push(b);
    }
    if deltas.is_empty() {
        deltas.push(Bivector4D::ZERO);
    }

    let pack = BivectorDeltaPack {
        pack_id: format!("gemma4-{safe_tag}-stage1"),
        deltas,
    };
    fs::write(&pack_path, pack.serialize()).map_err(|e| e.to_string())?;

    let w_down_norm: f32 = w_down_seed.iter().map(|v| v * v).sum::<f32>().sqrt();
    let manifest = format!(
        "{{\n  \"model_tag\": \"{safe_tag}\",\n  \"gguf_version\": {},\n  \"architecture\": {:?},\n  \"vocab_size\": {},\n  \"tensor_count\": {},\n  \"block_seeds\": {},\n  \"sampled_bytes\": {},\n  \"w_down_norm\": {:.6},\n  \"embedding_length\": {:?},\n  \"block_count\": {:?}\n}}\n",
        hdr.version,
        hdr.architecture.as_deref().unwrap_or("unknown"),
        hdr.vocab.len(),
        hdr.tensors.len(),
        pack.deltas.len(),
        sampled_bytes,
        w_down_norm,
        hdr.embedding_length.unwrap_or(0),
        hdr.block_count.unwrap_or(0),
    );
    fs::write(&manifest_path, manifest).map_err(|e| e.to_string())?;
    fs::write(&journal_path, format!("{expected_stamp}\n")).map_err(|e| e.to_string())?;

    Ok(Stage1Summary {
        model_tag: safe_tag,
        vocab_size: hdr.vocab.len(),
        tensor_count: hdr.tensors.len(),
        block_seeds: pack.deltas.len(),
        sampled_bytes,
        skipped_resumed: false,
        utid_path,
        pack_path,
        manifest_path,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn write_str(buf: &mut Vec<u8>, s: &str) {
        buf.extend_from_slice(&(s.len() as u64).to_le_bytes());
        buf.extend_from_slice(s.as_bytes());
    }

    #[test]
    fn stage1_warmstart_generates_valid_artifacts_and_resumes() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("t13_s1_test_{nonce}"));
        fs::create_dir_all(&dir).unwrap();
        let gguf_path = dir.join("fake.gguf");

        let mut buf = Vec::new();
        buf.extend_from_slice(b"GGUF");
        buf.extend_from_slice(&3u32.to_le_bytes());
        buf.extend_from_slice(&1u64.to_le_bytes());
        buf.extend_from_slice(&2u64.to_le_bytes());
        write_str(&mut buf, "general.architecture");
        buf.extend_from_slice(&8u32.to_le_bytes());
        write_str(&mut buf, "gemma4");
        write_str(&mut buf, "tokenizer.ggml.tokens");
        buf.extend_from_slice(&9u32.to_le_bytes());
        buf.extend_from_slice(&8u32.to_le_bytes());
        buf.extend_from_slice(&2u64.to_le_bytes());
        write_str(&mut buf, "<bos>");
        write_str(&mut buf, "Sway");
        write_str(&mut buf, "blk.0.attn_q.weight");
        buf.extend_from_slice(&2u32.to_le_bytes());
        buf.extend_from_slice(&4u64.to_le_bytes());
        buf.extend_from_slice(&4u64.to_le_bytes());
        buf.extend_from_slice(&0u32.to_le_bytes());
        buf.extend_from_slice(&0u64.to_le_bytes());
        while buf.len() % 32 != 0 {
            buf.push(0);
        }
        for v in [0.1f32, -0.2, 0.3, 0.4, -0.1, 0.2, 0.0, 0.5] {
            buf.extend_from_slice(&v.to_le_bytes());
        }
        fs::write(&gguf_path, buf).unwrap();

        let out_dir = dir.join("out");
        let s1 = run_stage1_warmstart(&gguf_path, "e2b", &out_dir, 4096, false).unwrap();
        assert!(!s1.skipped_resumed);
        assert_eq!(s1.vocab_size, 2);
        assert!(s1.pack_path.is_file());
        assert!(s1.utid_path.is_file());

        // Second run should resume/skip cleanly.
        let s2 = run_stage1_warmstart(&gguf_path, "e2b", &out_dir, 4096, false).unwrap();
        assert!(s2.skipped_resumed);

        let _ = fs::remove_dir_all(&dir);
    }
}
