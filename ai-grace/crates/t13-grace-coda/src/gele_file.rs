//! Shareable `.gele` (`T13GELE1`) binary file format for portable NPC, game,
//! Referee, and developer Grace states.
//!
//! Layout:
//! - `[0..8]`   Magic `b"T13GELE1"`
//! - `[8..12]`  Format version `u32 LE` (`1`)
//! - `[12..16]` Flags `u32 LE` (bit 0 = packet present, bit 1 = player-scope capped)
//! - `[16..20]` `ckpt_crc32: u32 LE` (source checkpoint CRC for upgrade rehydration)
//! - `[20..24]` `atlas_rev: u32 LE`
//! - `[24..28]` `meta_len: u32 LE` (`<= 65536`)
//! - `[28..28+meta_len]` Compact UTF-8 JSON metadata (`GraceStateProfile` + `author`)
//! - `[..+256]` Exact 256-byte `GelePacket` payload (`gele_to_bytes`)
//! - `[last 4]` Whole-file IEEE CRC-32 checksum over all preceding bytes
//!
//! Security invariant: `from_bytes` always strips `mcp_tools` from `NpcActor` and
//! `GamePlayer` profiles so shared community `.gele` files can never smuggle
//! developer/MCP privileges into gameplay.

use std::fs;
use std::path::Path;

use t13_grace_core::GelePacket;
use t13_grace_store::crc32_ieee;

use crate::engram_cache::{gele_from_bytes, gele_to_bytes, GraceProfileMode, GraceStateProfile};
use crate::mini_json::{json_escape, parse_json, JsonValue};

pub const GELE_FILE_MAGIC: &[u8; 8] = b"T13GELE1";
pub const GELE_FILE_VERSION: u32 = 1;
const MAX_META_BYTES: usize = 64 * 1024;

#[derive(Clone, Debug)]
pub struct GeleFile {
    pub profile: GraceStateProfile,
    pub display_name: String,
    pub t13nge_id: String,
    pub summary: String,
    pub author: String,
    pub ckpt_crc32: u32,
    pub atlas_rev: u32,
    pub packet: GelePacket,
}

fn json_str_array(items: &[String]) -> String {
    items
        .iter()
        .map(|s| format!("\"{}\"", json_escape(s)))
        .collect::<Vec<_>>()
        .join(",")
}

fn parse_str_array(v: Option<&JsonValue>) -> Vec<String> {
    v.and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

impl GeleFile {
    pub fn to_bytes(&self) -> Result<Vec<u8>, String> {
        let p = &self.profile;
        let meta = format!(
            "{{\"id\":\"{}\",\"displayName\":\"{}\",\"t13ngeId\":\"{}\",\"summary\":\"{}\",\"mode\":\"{}\",\"game\":\"{}\",\"genre\":\"{}\",\"era\":\"{}\",\"tags\":[{}],\"mcpTools\":[{}],\"extraContext\":\"{}\",\"author\":\"{}\"}}",
            json_escape(&p.profile_id),
            json_escape(&self.display_name),
            json_escape(&self.t13nge_id),
            json_escape(&self.summary),
            p.mode.as_str(),
            json_escape(&p.game),
            json_escape(&p.genre),
            json_escape(&p.era),
            json_str_array(&p.tags),
            json_str_array(&p.mcp_tools),
            json_escape(&p.extra_context),
            json_escape(&self.author),
        );
        let meta_bytes = meta.as_bytes();
        if meta_bytes.len() > MAX_META_BYTES {
            return Err(format!("GeleFile metadata exceeds {} bytes", MAX_META_BYTES));
        }

        let mut flags: u32 = 1; // bit 0: packet present
        if matches!(
            p.mode,
            GraceProfileMode::NpcActor | GraceProfileMode::GamePlayer
        ) {
            flags |= 2; // bit 1: player-scope capped
        }

        let pkt_bytes = gele_to_bytes(&self.packet);
        let mut buf = Vec::with_capacity(28 + meta_bytes.len() + 256 + 4);
        buf.extend_from_slice(GELE_FILE_MAGIC);
        buf.extend_from_slice(&GELE_FILE_VERSION.to_le_bytes());
        buf.extend_from_slice(&flags.to_le_bytes());
        buf.extend_from_slice(&self.ckpt_crc32.to_le_bytes());
        buf.extend_from_slice(&self.atlas_rev.to_le_bytes());
        buf.extend_from_slice(&(meta_bytes.len() as u32).to_le_bytes());
        buf.extend_from_slice(meta_bytes);
        buf.extend_from_slice(&pkt_bytes);
        let crc = crc32_ieee(&buf);
        buf.extend_from_slice(&crc.to_le_bytes());
        Ok(buf)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < 28 + 256 + 4 {
            return Err("GeleFile too short".into());
        }
        let body = &bytes[..bytes.len() - 4];
        let stored_crc = u32::from_le_bytes([
            bytes[bytes.len() - 4],
            bytes[bytes.len() - 3],
            bytes[bytes.len() - 2],
            bytes[bytes.len() - 1],
        ]);
        if crc32_ieee(body) != stored_crc {
            return Err("GeleFile CRC-32 mismatch".into());
        }
        if &body[0..8] != GELE_FILE_MAGIC {
            return Err("Invalid .gele file magic (expected T13GELE1)".into());
        }
        let ver = u32::from_le_bytes([body[8], body[9], body[10], body[11]]);
        if ver != GELE_FILE_VERSION {
            return Err(format!("Unsupported .gele version {ver}"));
        }
        let ckpt_crc32 = u32::from_le_bytes([body[16], body[17], body[18], body[19]]);
        let atlas_rev = u32::from_le_bytes([body[20], body[21], body[22], body[23]]);
        let meta_len = u32::from_le_bytes([body[24], body[25], body[26], body[27]]) as usize;
        if meta_len > MAX_META_BYTES || 28 + meta_len + 256 != body.len() {
            return Err("Corrupt .gele metadata length".into());
        }
        let meta_str = std::str::from_utf8(&body[28..28 + meta_len])
            .map_err(|_| "Invalid UTF-8 in .gele metadata".to_string())?;
        let val = parse_json(meta_str)?;
        let mode = val
            .get("mode")
            .and_then(|v| v.as_str())
            .map(GraceProfileMode::from_str_lossy)
            .unwrap_or(GraceProfileMode::NpcActor);
        let mut mcp_tools = parse_str_array(val.get("mcpTools"));
        // Security invariant: never allow community NPC/Player .gele files to carry MCP tools.
        if matches!(mode, GraceProfileMode::NpcActor | GraceProfileMode::GamePlayer) {
            mcp_tools.clear();
        }
        let profile = GraceStateProfile {
            profile_id: val
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("unnamed")
                .to_string(),
            mode,
            game: val.get("game").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            genre: val.get("genre").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            era: val.get("era").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            tags: parse_str_array(val.get("tags")),
            mcp_tools,
            extra_context: val
                .get("extraContext")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
        };
        let display_name = val
            .get("displayName")
            .and_then(|v| v.as_str())
            .unwrap_or(&profile.game)
            .to_string();
        let t13nge_id = val
            .get("t13ngeId")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let summary = val
            .get("summary")
            .and_then(|v| v.as_str())
            .unwrap_or(&profile.extra_context)
            .to_string();
        let author = val
            .get("author")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let pkt_slice: &[u8; 256] = body[28 + meta_len..28 + meta_len + 256]
            .try_into()
            .map_err(|_| "Invalid 256-byte GelePacket slice".to_string())?;
        let packet = gele_from_bytes(pkt_slice)?;

        Ok(Self {
            profile,
            display_name,
            t13nge_id,
            summary,
            author,
            ckpt_crc32,
            atlas_rev,
            packet,
        })
    }

    pub fn save_to_file(&self, path: &Path) -> Result<usize, String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Create dir {:?} failed: {e}", parent))?;
        }
        let bytes = self.to_bytes()?;
        let len = bytes.len();
        let tmp = path.with_extension("gele.tmp");
        fs::write(&tmp, &bytes).map_err(|e| format!("Write {:?} failed: {e}", tmp))?;
        fs::rename(&tmp, path).map_err(|e| format!("Rename {:?} -> {:?} failed: {e}", tmp, path))?;
        Ok(len)
    }

    pub fn load_from_file(path: &Path) -> Result<Self, String> {
        let bytes = fs::read(path).map_err(|e| format!("Read {:?} failed: {e}", path))?;
        Self::from_bytes(&bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use t13_grace_core::PCodeHeader;

    #[test]
    fn gele_file_roundtrips_tamper_checks_and_sanitizes_mcp_tools() {
        let gf = GeleFile {
            profile: GraceStateProfile {
                profile_id: "fiona_talbot".into(),
                mode: GraceProfileMode::NpcActor,
                game: "Ironmaster".into(),
                genre: "Gaslamp Detective".into(),
                era: "Victorian".into(),
                tags: vec!["Theriocephalic".into(), "Forensics".into()],
                mcp_tools: vec!["SHOULD_BE_STRIPPED".into()],
                extra_context: "Sleuth Sensor detective".into(),
            },
            display_name: "Detective Fiona Talbot".into(),
            t13nge_id: "t13:npc:ironmaster:fiona_talbot".into(),
            summary: "Hermetically engineered Theriocephalic Talbot detective at Scotland Yard.".into(),
            author: "T13NGE".into(),
            ckpt_crc32: 0x2144_DF1C,
            atlas_rev: 1,
            packet: GelePacket {
                multivector_channels: [0.25; 16],
                meta_kv: [-0.5; 16],
                p_code: PCodeHeader::default(),
                metabolic_half_life: 0.9,
                reserved_padding: [0; 60],
            },
        };
        let raw = gf.to_bytes().unwrap();
        let decoded = GeleFile::from_bytes(&raw).unwrap();
        assert_eq!(decoded.profile.profile_id, "fiona_talbot");
        assert_eq!(decoded.display_name, "Detective Fiona Talbot");
        assert_eq!(decoded.t13nge_id, "t13:npc:ironmaster:fiona_talbot");
        assert!(decoded.summary.contains("Theriocephalic"));
        assert_eq!(decoded.profile.mode, GraceProfileMode::NpcActor);
        assert!(decoded.profile.mcp_tools.is_empty(), "NpcActor .gele must strip mcp_tools");
        assert_eq!(decoded.packet.multivector_channels, [0.25; 16]);
        assert_eq!(decoded.author, "T13NGE");

        let mut bad = raw;
        bad[10] ^= 0xAA;
        assert!(GeleFile::from_bytes(&bad).is_err());
    }
}
