//! Content-addressed `.awb` Cold Vault (adapted from Medusa NAGA, fixed for
//! Windows NTFS safety with zero `:` characters, atomic temp-write + rename,
//! and CRC-32 payload integrity verification).

use std::fs;
use std::path::{Path, PathBuf};

use crate::crc32::crc32_ieee;

const AWB_MAGIC: &[u8; 8] = b"T13AWB01";

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct AwbHeader {
    pub version: u16,
    pub precision_tier: u8,
    pub payload_size: u64,
    pub crc32: u32,
}

pub struct ColdVault {
    pub vault_dir: PathBuf,
}

fn content_hash_hex(data: &[u8]) -> String {
    let mut h1 = 0xcbf2_9ce4_8422_2325u64;
    let mut h2 = 0x9e37_79b9_7f4a_7c15u64;
    for &b in data {
        h1 ^= b as u64;
        h1 = h1.wrapping_mul(0x0100_0000_01b3);
        h2 ^= (b as u64).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        h2 = h2.rotate_left(13);
    }
    format!("{h1:016x}{h2:016x}")
}

impl ColdVault {
    pub fn open(vault_dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&vault_dir).map_err(|e| format!("create vault dir failed: {e}"))?;
        Ok(Self { vault_dir })
    }

    /// Writes a cold blob atomically and returns its NTFS-safe content-addressed ID (`awb-<hex>`).
    pub fn put_blob(&self, precision_tier: u8, payload: &[u8]) -> Result<String, String> {
        let id = format!("awb-{}", content_hash_hex(payload));
        let path = self.vault_dir.join(format!("{id}.awb"));
        if path.is_file() {
            return Ok(id);
        }
        let crc = crc32_ieee(payload);
        let mut out = Vec::with_capacity(23 + payload.len());
        out.extend_from_slice(AWB_MAGIC);
        out.extend_from_slice(&1u16.to_le_bytes());
        out.push(precision_tier);
        out.extend_from_slice(&(payload.len() as u64).to_le_bytes());
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(payload);

        let tmp = self.vault_dir.join(format!("{id}.awb.tmp"));
        fs::write(&tmp, &out).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
        Ok(id)
    }

    pub fn get_blob(&self, id: &str) -> Result<(AwbHeader, Vec<u8>), String> {
        if id.contains(':') || id.contains("..") || id.contains('/') || id.contains('\\') {
            return Err(format!("Unsafe vault id '{id}'"));
        }
        let path = self.vault_dir.join(format!("{id}.awb"));
        let raw = fs::read(&path).map_err(|e| format!("read vault blob failed: {e}"))?;
        if raw.len() < 23 || &raw[0..8] != AWB_MAGIC {
            return Err("Invalid .awb magic".into());
        }
        let version = u16::from_le_bytes(raw[8..10].try_into().unwrap());
        let precision_tier = raw[10];
        let payload_size = u64::from_le_bytes(raw[11..19].try_into().unwrap());
        let crc = u32::from_le_bytes(raw[19..23].try_into().unwrap());
        let payload = raw[23..].to_vec();
        if payload.len() as u64 != payload_size {
            return Err("Vault blob size mismatch".into());
        }
        if crc32_ieee(&payload) != crc {
            return Err("Vault blob CRC-32 mismatch".into());
        }
        Ok((
            AwbHeader {
                version,
                precision_tier,
                payload_size,
                crc32: crc,
            },
            payload,
        ))
    }

    pub fn blob_path(&self, id: &str) -> PathBuf {
        self.vault_dir.join(format!("{id}.awb"))
    }

    pub fn exists(&self, id: &str) -> bool {
        Path::new(&self.blob_path(id)).is_file()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn vault_round_trip_and_rejects_unsafe_ntfs_colon_keys() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("t13_vault_test_{nonce}"));
        let vault = ColdVault::open(dir.clone()).unwrap();
        let id = vault.put_blob(0, b"bf16 shadow page payload").unwrap();
        assert!(!id.contains(':'));
        let (hdr, data) = vault.get_blob(&id).unwrap();
        assert_eq!(hdr.precision_tier, 0);
        assert_eq!(data, b"bf16 shadow page payload");
        assert!(vault.get_blob("01:BC_proj").is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
