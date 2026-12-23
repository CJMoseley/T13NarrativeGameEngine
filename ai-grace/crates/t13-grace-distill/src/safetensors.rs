//! Bounded-memory streaming Safetensors header & tensor-index parser (zero pickle).

use std::fs::File;
use std::io::Read;
use std::path::Path;

const MAX_HEADER_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct SafetensorsTensorInfo {
    pub name: String,
    pub dtype: String,
    pub data_start: u64,
    pub data_end: u64,
}

#[derive(Clone, Debug)]
pub struct SafetensorsHeader {
    pub data_base_offset: u64,
    pub file_size: u64,
    pub tensors: Vec<SafetensorsTensorInfo>,
}

impl SafetensorsHeader {
    pub fn parse_file(path: &Path) -> Result<Self, String> {
        let mut f = File::open(path).map_err(|e| format!("open {path:?} failed: {e}"))?;
        let file_size = f.metadata().map_err(|e| e.to_string())?.len();
        Self::parse_reader(&mut f, file_size)
    }

    pub fn parse_reader<R: Read>(r: &mut R, file_size: u64) -> Result<Self, String> {
        if file_size < 8 {
            return Err("Safetensors file too small".into());
        }
        let mut len_buf = [0u8; 8];
        r.read_exact(&mut len_buf).map_err(|e| e.to_string())?;
        let header_len = u64::from_le_bytes(len_buf);
        if header_len > MAX_HEADER_BYTES || header_len > file_size - 8 {
            return Err(format!("Safetensors header_len {header_len} out of bounds"));
        }

        let mut json_bytes = vec![0u8; header_len as usize];
        r.read_exact(&mut json_bytes).map_err(|e| e.to_string())?;
        let json = String::from_utf8(json_bytes).map_err(|e| format!("Invalid UTF-8 header: {e}"))?;

        let data_base_offset = 8u64 + header_len;
        let data_bytes = file_size - data_base_offset;
        let tensors = parse_minimal_safetensors_json(&json, data_bytes)?;

        Ok(Self {
            data_base_offset,
            file_size,
            tensors,
        })
    }
}

/// Minimal zero-dependency extractor for Safetensors top-level tensor entries.
fn parse_minimal_safetensors_json(
    json: &str,
    data_bytes: u64,
) -> Result<Vec<SafetensorsTensorInfo>, String> {
    let mut out = Vec::new();
    let mut rest = json;
    while let Some(pos) = rest.find("\"data_offsets\"") {
        let before = &rest[..pos];
        let after = &rest[pos + "\"data_offsets\"".len()..];

        let name = before
            .rsplit("\"dtype\"")
            .nth(1)
            .and_then(|s| s.rsplit(':').nth(1))
            .and_then(|s| s.rsplit('"').nth(1))
            .unwrap_or("unknown")
            .to_string();

        let dtype = before
            .rsplit("\"dtype\"")
            .next()
            .and_then(|s| s.split('"').nth(2))
            .unwrap_or("F32")
            .to_string();

        let bracket_start = after
            .find('[')
            .ok_or_else(|| "Missing '[' in data_offsets".to_string())?;
        let bracket_end = after[bracket_start..]
            .find(']')
            .ok_or_else(|| "Missing ']' in data_offsets".to_string())?;
        let pair_str = &after[bracket_start + 1..bracket_start + bracket_end];
        let mut nums = pair_str.split(',').map(|s| s.trim().parse::<u64>());
        let start = nums
            .next()
            .ok_or_else(|| "Missing data_offsets start".to_string())?
            .map_err(|e| format!("Bad data_offsets start: {e}"))?;
        let end = nums
            .next()
            .ok_or_else(|| "Missing data_offsets end".to_string())?
            .map_err(|e| format!("Bad data_offsets end: {e}"))?;
        if end < start || end > data_bytes {
            return Err(format!(
                "Safetensors tensor '{name}' offsets [{start}, {end}] exceed data size {data_bytes}"
            ));
        }

        out.push(SafetensorsTensorInfo {
            name,
            dtype,
            data_start: start,
            data_end: end,
        });
        rest = &after[bracket_start + bracket_end + 1..];
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn parses_valid_safetensors_and_rejects_oob_offsets() {
        let json = r#"{"w":{"dtype":"BF16","shape":[2,2],"data_offsets":[0,8]}}"#;
        let mut buf = Vec::new();
        buf.extend_from_slice(&(json.len() as u64).to_le_bytes());
        buf.extend_from_slice(json.as_bytes());
        buf.extend_from_slice(&[0u8; 8]);
        let size = buf.len() as u64;
        let hdr = SafetensorsHeader::parse_reader(&mut Cursor::new(buf), size).unwrap();
        assert_eq!(hdr.tensors.len(), 1);
        assert_eq!(hdr.tensors[0].data_end, 8);

        let bad_json = r#"{"w":{"dtype":"BF16","shape":[2,2],"data_offsets":[0,999]}}"#;
        let mut bad = Vec::new();
        bad.extend_from_slice(&(bad_json.len() as u64).to_le_bytes());
        bad.extend_from_slice(bad_json.as_bytes());
        bad.extend_from_slice(&[0u8; 8]);
        let bad_size = bad.len() as u64;
        assert!(SafetensorsHeader::parse_reader(&mut Cursor::new(bad), bad_size).is_err());
    }
}
