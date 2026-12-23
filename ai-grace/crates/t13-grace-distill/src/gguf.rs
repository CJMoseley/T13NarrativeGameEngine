//! Bounded-memory streaming GGUF v2/v3 header, KV metadata, vocab,
//! tensor-index parser, and panel dequantizer in pure Rust (`PWCA §3.3` safety
//! caps, zero full-tensor allocation, 1 MiB buffered header reads).

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

const GGUF_MAGIC: &[u8; 4] = b"GGUF";
const MAX_TENSOR_COUNT: u64 = 100_000;
const MAX_KV_COUNT: u64 = 100_000;
const MAX_STRING_LEN: u64 = 16 * 1024 * 1024;
const MAX_ARRAY_LEN: u64 = 2_000_000;
const MAX_DIMS: u32 = 8;

#[derive(Clone, Debug)]
pub struct GgufTensorInfo {
    pub name: String,
    pub dims: Vec<u64>,
    pub ggml_type: u32,
    pub relative_offset: u64,
}

#[derive(Clone, Debug)]
pub struct GgufHeader {
    pub version: u32,
    pub architecture: Option<String>,
    pub embedding_length: Option<u64>,
    pub block_count: Option<u64>,
    pub head_count: Option<u64>,
    pub bos_token_id: Option<u64>,
    pub eos_token_id: Option<u64>,
    pub vocab: Vec<String>,
    pub tensors: Vec<GgufTensorInfo>,
    pub data_start_offset: u64,
    pub file_size: u64,
}

/// Human-readable name for a `ggml_type` ID.
pub fn ggml_type_name(id: u32) -> &'static str {
    match id {
        0 => "F32",
        1 => "F16",
        2 => "Q4_0",
        3 => "Q4_1",
        6 => "Q5_0",
        7 => "Q5_1",
        8 => "Q8_0",
        9 => "Q8_1",
        10 => "Q2_K",
        11 => "Q3_K",
        12 => "Q4_K",
        13 => "Q5_K",
        14 => "Q6_K",
        15 => "Q8_K",
        16 => "IQ2_XXS",
        17 => "IQ2_XS",
        18 => "IQ3_XXS",
        19 => "IQ1_S",
        20 => "IQ4_NL",
        21 => "IQ3_S",
        22 => "IQ2_S",
        23 => "IQ4_XS",
        29 => "IQ1_M",
        30 => "BF16",
        34 => "TQ1_0",
        35 => "TQ2_0",
        _ => "UNKNOWN",
    }
}

/// Converts IEEE-754 binary16 bits to finite `f32`.
#[inline]
pub fn f16_to_f32(bits: u16) -> f32 {
    let sign = ((bits >> 15) & 1) as u32;
    let exp = ((bits >> 10) & 0x1F) as i32;
    let mant = (bits & 0x03FF) as u32;
    let f = if exp == 0 {
        if mant == 0 {
            0.0_f32
        } else {
            (mant as f32) * 2.0_f32.powi(-24)
        }
    } else if exp == 31 {
        0.0_f32
    } else {
        let f_bits = (sign << 31) | (((exp + 112) as u32) << 23) | (mant << 13);
        f32::from_bits(f_bits)
    };
    if f.is_finite() {
        if sign == 1 && exp == 0 && mant != 0 {
            -f
        } else {
            f
        }
    } else {
        0.0
    }
}

/// Converts BF16 bits to finite `f32`.
#[inline]
pub fn bf16_to_f32(bits: u16) -> f32 {
    let f = f32::from_bits((bits as u32) << 16);
    if f.is_finite() { f } else { 0.0 }
}

/// Bounded panel dequantizer returning up to `max_floats` finite `f32` values.
/// Exact for `F32`, `F16`, `BF16`, `Q8_0`, and `Q4_0`; safe signed-byte projection
/// fallback for K-quant / IQ-quant formats so inspection/warm-start never panics.
pub fn dequantize_panel_sample(ggml_type: u32, raw: &[u8], max_floats: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(max_floats.min(raw.len()));
    match ggml_type {
        0 => {
            // F32
            for chunk in raw.chunks_exact(4) {
                if out.len() >= max_floats {
                    break;
                }
                let v = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                out.push(if v.is_finite() { v } else { 0.0 });
            }
        }
        1 => {
            // F16
            for chunk in raw.chunks_exact(2) {
                if out.len() >= max_floats {
                    break;
                }
                out.push(f16_to_f32(u16::from_le_bytes([chunk[0], chunk[1]])));
            }
        }
        30 => {
            // BF16
            for chunk in raw.chunks_exact(2) {
                if out.len() >= max_floats {
                    break;
                }
                out.push(bf16_to_f32(u16::from_le_bytes([chunk[0], chunk[1]])));
            }
        }
        8 => {
            // Q8_0: 34 bytes per 32 elements (f16 scale + 32 x i8)
            for block in raw.chunks_exact(34) {
                let d = f16_to_f32(u16::from_le_bytes([block[0], block[1]]));
                for &q in &block[2..34] {
                    if out.len() >= max_floats {
                        break;
                    }
                    let v = (q as i8) as f32 * d;
                    out.push(if v.is_finite() { v } else { 0.0 });
                }
                if out.len() >= max_floats {
                    break;
                }
            }
        }
        2 => {
            // Q4_0: 18 bytes per 32 elements (f16 scale + 16 nibble bytes)
            for block in raw.chunks_exact(18) {
                let d = f16_to_f32(u16::from_le_bytes([block[0], block[1]]));
                for &byte in &block[2..18] {
                    if out.len() >= max_floats {
                        break;
                    }
                    let lo = ((byte & 0x0F) as i8 - 8) as f32 * d;
                    out.push(if lo.is_finite() { lo } else { 0.0 });
                    if out.len() >= max_floats {
                        break;
                    }
                    let hi = (((byte >> 4) & 0x0F) as i8 - 8) as f32 * d;
                    out.push(if hi.is_finite() { hi } else { 0.0 });
                }
                if out.len() >= max_floats {
                    break;
                }
            }
        }
        _ => {
            // Safe bounded projection for K-quant / IQ-quant formats.
            for &b in raw.iter().take(max_floats) {
                out.push(((b as i8) as f32) / 127.0);
            }
        }
    }
    out
}

fn read_u32_le<R: Read>(r: &mut R) -> Result<u32, String> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b).map_err(|e| format!("read_u32_le failed: {e}"))?;
    Ok(u32::from_le_bytes(b))
}

fn read_u64_le<R: Read>(r: &mut R) -> Result<u64, String> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b).map_err(|e| format!("read_u64_le failed: {e}"))?;
    Ok(u64::from_le_bytes(b))
}

fn read_string<R: Read>(r: &mut R, remaining_cap: u64) -> Result<String, String> {
    let len = read_u64_le(r)?;
    if len > MAX_STRING_LEN || len > remaining_cap {
        return Err(format!("GGUF string length {len} exceeds safety cap"));
    }
    let mut buf = vec![0u8; len as usize];
    r.read_exact(&mut buf).map_err(|e| format!("read_string failed: {e}"))?;
    String::from_utf8(buf).map_err(|e| format!("GGUF string invalid UTF-8: {e}"))
}

enum KvMeta {
    None,
    Str(String),
    Uint(u64),
}

fn read_kv_value<R: Read>(r: &mut R, val_type: u32, file_size: u64) -> Result<KvMeta, String> {
    match val_type {
        0 => {
            let mut b = [0u8; 1];
            r.read_exact(&mut b).map_err(|e| e.to_string())?;
            Ok(KvMeta::Uint(b[0] as u64))
        }
        1 | 7 => {
            let mut b = [0u8; 1];
            r.read_exact(&mut b).map_err(|e| e.to_string())?;
            Ok(KvMeta::None)
        }
        2 => {
            let mut b = [0u8; 2];
            r.read_exact(&mut b).map_err(|e| e.to_string())?;
            Ok(KvMeta::Uint(u16::from_le_bytes(b) as u64))
        }
        3 => {
            let mut b = [0u8; 2];
            r.read_exact(&mut b).map_err(|e| e.to_string())?;
            Ok(KvMeta::None)
        }
        4 => Ok(KvMeta::Uint(read_u32_le(r)? as u64)),
        5 | 6 => {
            let mut b = [0u8; 4];
            r.read_exact(&mut b).map_err(|e| e.to_string())?;
            Ok(KvMeta::None)
        }
        8 => Ok(KvMeta::Str(read_string(r, file_size)?)),
        10 => Ok(KvMeta::Uint(read_u64_le(r)?)),
        11 | 12 => {
            let mut b = [0u8; 8];
            r.read_exact(&mut b).map_err(|e| e.to_string())?;
            Ok(KvMeta::None)
        }
        9 => {
            let elem_type = read_u32_le(r)?;
            let count = read_u64_le(r)?;
            if count > MAX_ARRAY_LEN {
                return Err(format!("GGUF array count {count} exceeds cap"));
            }
            for _ in 0..count {
                read_kv_value(r, elem_type, file_size)?;
            }
            Ok(KvMeta::None)
        }
        other => Err(format!("Unknown GGUF KV value type {other}")),
    }
}

impl GgufHeader {
    pub fn parse_file(path: &Path) -> Result<Self, String> {
        let f = File::open(path).map_err(|e| format!("open {path:?} failed: {e}"))?;
        let file_size = f.metadata().map_err(|e| e.to_string())?.len();
        let mut reader = BufReader::with_capacity(1 << 20, f);
        Self::parse_reader(&mut reader, file_size)
    }

    pub fn parse_reader<R: Read + Seek>(r: &mut R, file_size: u64) -> Result<Self, String> {
        let mut magic = [0u8; 4];
        r.read_exact(&mut magic).map_err(|e| format!("read magic failed: {e}"))?;
        if &magic != GGUF_MAGIC {
            return Err("Invalid GGUF magic".into());
        }

        let version = read_u32_le(r)?;
        if version != 2 && version != 3 {
            return Err(format!("Unsupported GGUF version {version}"));
        }

        let tensor_count = read_u64_le(r)?;
        let kv_count = read_u64_le(r)?;
        if tensor_count > MAX_TENSOR_COUNT {
            return Err(format!("tensor_count {tensor_count} exceeds safety cap"));
        }
        if kv_count > MAX_KV_COUNT {
            return Err(format!("kv_count {kv_count} exceeds safety cap"));
        }

        let mut architecture = None;
        let mut embedding_length = None;
        let mut block_count = None;
        let mut head_count = None;
        let mut bos_token_id = None;
        let mut eos_token_id = None;
        let mut vocab = Vec::new();
        let mut alignment = 32u64;

        for _ in 0..kv_count {
            let key = read_string(r, file_size)?;
            let val_type = read_u32_le(r)?;
            if key == "tokenizer.ggml.tokens" && val_type == 9 {
                let elem_type = read_u32_le(r)?;
                let count = read_u64_le(r)?;
                if elem_type != 8 || count > MAX_ARRAY_LEN {
                    return Err("Invalid tokenizer.ggml.tokens array".into());
                }
                vocab.reserve(count as usize);
                for _ in 0..count {
                    vocab.push(read_string(r, file_size)?);
                }
            } else {
                let meta = read_kv_value(r, val_type, file_size)?;
                match (key.as_str(), meta) {
                    ("general.alignment", KvMeta::Uint(al)) if al > 0 => alignment = al,
                    ("general.architecture", KvMeta::Str(s)) => architecture = Some(s),
                    ("tokenizer.ggml.bos_token_id", KvMeta::Uint(v)) => bos_token_id = Some(v),
                    ("tokenizer.ggml.eos_token_id", KvMeta::Uint(v)) => eos_token_id = Some(v),
                    (k, KvMeta::Uint(v)) if k.ends_with(".embedding_length") => {
                        embedding_length = Some(v)
                    }
                    (k, KvMeta::Uint(v)) if k.ends_with(".block_count") => block_count = Some(v),
                    (k, KvMeta::Uint(v)) if k.ends_with(".attention.head_count") => {
                        head_count = Some(v)
                    }
                    _ => {}
                }
            }
        }

        let mut tensors = Vec::with_capacity(tensor_count as usize);
        for _ in 0..tensor_count {
            let name = read_string(r, file_size)?;
            let n_dims = read_u32_le(r)?;
            if n_dims > MAX_DIMS {
                return Err(format!("Tensor '{name}' n_dims {n_dims} exceeds max {MAX_DIMS}"));
            }
            let mut dims = Vec::with_capacity(n_dims as usize);
            for _ in 0..n_dims {
                dims.push(read_u64_le(r)?);
            }
            let ggml_type = read_u32_le(r)?;
            let relative_offset = read_u64_le(r)?;
            tensors.push(GgufTensorInfo {
                name,
                dims,
                ggml_type,
                relative_offset,
            });
        }

        let pos = r.stream_position().map_err(|e| e.to_string())?;
        let rem = pos % alignment;
        let data_start_offset = if rem == 0 {
            pos
        } else {
            pos.checked_add(alignment - rem)
                .ok_or_else(|| "data_start_offset overflow".to_string())?
        };
        if data_start_offset > file_size {
            return Err("GGUF data_start_offset exceeds file size".into());
        }
        for t in &tensors {
            let abs = data_start_offset
                .checked_add(t.relative_offset)
                .ok_or_else(|| format!("Tensor '{}' offset overflow", t.name))?;
            if abs > file_size {
                return Err(format!("Tensor '{}' offset {abs} exceeds file size {file_size}", t.name));
            }
        }

        Ok(Self {
            version,
            architecture,
            embedding_length,
            block_count,
            head_count,
            bos_token_id,
            eos_token_id,
            vocab,
            tensors,
            data_start_offset,
            file_size,
        })
    }

    /// Reads a bounded panel slice from a tensor without allocating the entire tensor.
    pub fn read_tensor_panel<R: Read + Seek>(
        &self,
        r: &mut R,
        tensor: &GgufTensorInfo,
        byte_offset: u64,
        out: &mut [u8],
    ) -> Result<(), String> {
        let abs = self
            .data_start_offset
            .checked_add(tensor.relative_offset)
            .and_then(|v| v.checked_add(byte_offset))
            .ok_or_else(|| "Panel offset overflow".to_string())?;
        let end = abs
            .checked_add(out.len() as u64)
            .ok_or_else(|| "Panel end overflow".to_string())?;
        if end > self.file_size {
            return Err("Panel read extends past EOF".into());
        }
        r.seek(SeekFrom::Start(abs)).map_err(|e| e.to_string())?;
        r.read_exact(out).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn write_str(buf: &mut Vec<u8>, s: &str) {
        buf.extend_from_slice(&(s.len() as u64).to_le_bytes());
        buf.extend_from_slice(s.as_bytes());
    }

    #[test]
    fn parses_synthetic_gguf_v3_and_reads_panel() {
        let mut buf = Vec::new();
        buf.extend_from_slice(b"GGUF");
        buf.extend_from_slice(&3u32.to_le_bytes());
        buf.extend_from_slice(&1u64.to_le_bytes());
        buf.extend_from_slice(&3u64.to_le_bytes());

        write_str(&mut buf, "general.architecture");
        buf.extend_from_slice(&8u32.to_le_bytes());
        write_str(&mut buf, "gemma4");

        write_str(&mut buf, "gemma4.embedding_length");
        buf.extend_from_slice(&4u32.to_le_bytes());
        buf.extend_from_slice(&2048u32.to_le_bytes());

        write_str(&mut buf, "tokenizer.ggml.tokens");
        buf.extend_from_slice(&9u32.to_le_bytes());
        buf.extend_from_slice(&8u32.to_le_bytes());
        buf.extend_from_slice(&2u64.to_le_bytes());
        write_str(&mut buf, "<bos>");
        write_str(&mut buf, "T13");

        write_str(&mut buf, "blk.0.weight");
        buf.extend_from_slice(&2u32.to_le_bytes());
        buf.extend_from_slice(&4u64.to_le_bytes());
        buf.extend_from_slice(&4u64.to_le_bytes());
        buf.extend_from_slice(&0u32.to_le_bytes());
        buf.extend_from_slice(&0u64.to_le_bytes());

        while buf.len() % 32 != 0 {
            buf.push(0);
        }
        buf.extend_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);

        let file_size = buf.len() as u64;
        let mut cur = Cursor::new(buf);
        let hdr = GgufHeader::parse_reader(&mut cur, file_size).unwrap();
        assert_eq!(hdr.version, 3);
        assert_eq!(hdr.architecture.as_deref(), Some("gemma4"));
        assert_eq!(hdr.embedding_length, Some(2048));
        assert_eq!(hdr.vocab, vec!["<bos>", "T13"]);

        let mut panel = [0u8; 4];
        hdr.read_tensor_panel(&mut cur, &hdr.tensors[0], 4, &mut panel).unwrap();
        assert_eq!(panel, [5, 6, 7, 8]);
    }

    #[test]
    fn dequantizers_return_expected_finite_values() {
        // f16(1.0) = 0x3C00
        assert!((f16_to_f32(0x3C00) - 1.0).abs() < 1e-6);
        // bf16(1.0) = 0x3F80
        assert!((bf16_to_f32(0x3F80) - 1.0).abs() < 1e-6);

        // Q8_0 block: scale 1.0, values 2, -3, ...
        let mut q8 = [0u8; 34];
        q8[0..2].copy_from_slice(&0x3C00u16.to_le_bytes());
        q8[2] = 2u8;
        q8[3] = (-3i8) as u8;
        let out_q8 = dequantize_panel_sample(8, &q8, 4);
        assert!((out_q8[0] - 2.0).abs() < 1e-5);
        assert!((out_q8[1] + 3.0).abs() < 1e-5);

        // Q4_0 block: scale 1.0, byte 0xA9 => lo=9-8=1, hi=10-8=2
        let mut q4 = [0u8; 18];
        q4[0..2].copy_from_slice(&0x3C00u16.to_le_bytes());
        q4[2] = 0xA9;
        let out_q4 = dequantize_panel_sample(2, &q4, 4);
        assert!((out_q4[0] - 1.0).abs() < 1e-5);
        assert!((out_q4[1] - 2.0).abs() < 1e-5);
    }

    #[test]
    fn rejects_bad_magic_and_huge_tensor_count() {
        let mut cur = Cursor::new(b"BAD!....".to_vec());
        assert!(GgufHeader::parse_reader(&mut cur, 8).is_err());

        let mut huge = Vec::new();
        huge.extend_from_slice(b"GGUF");
        huge.extend_from_slice(&3u32.to_le_bytes());
        huge.extend_from_slice(&u64::MAX.to_le_bytes());
        huge.extend_from_slice(&0u64.to_le_bytes());
        let len = huge.len() as u64;
        assert!(GgufHeader::parse_reader(&mut Cursor::new(huge), len).is_err());
    }
}
