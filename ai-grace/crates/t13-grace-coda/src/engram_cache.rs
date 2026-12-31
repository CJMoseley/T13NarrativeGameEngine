//! Versioned Rebuildable SSM Engram Cache (`SPEC_13 §9`) & Separated State Profiles.
//!
//! Keys `(fnv1a(prefix_tokens), ckpt_crc32, atlas_rev)` -> full Portolan SSM state
//! (`ssm_state`, `portolan_states`, `conv_buf`, `conv_pos`, `meta_states`,
//! `meta_states_med`, `last_latent_y`, `position`) so engine-development state
//! (`dev_copilot`) and gameplay states (`game_referee` / `game_player`) remain
//! strictly isolated, persist cleanly to disk as CRC-32 verified `T13SSTM1` files,
//! and invalidate automatically whenever the checkpoint or Portolan Atlas changes.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use t13_grace_core::{GelePacket, PCodeHeader, ScopeLevel};
use t13_grace_store::crc32_ieee;

pub const STATE_MAGIC: &[u8; 8] = b"T13SSTM1";
pub const STATE_VERSION: u32 = 2;

/// Separated operational mode for a saved Grace recurrent state.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum GraceProfileMode {
    /// Engine development & co-author mode (may include MCP tools & architecture context).
    DevCopilot,
    /// Authoritative T13 AI Referee & Yarn-Teller mode (`3=ref` scope allowed).
    GameReferee,
    /// Player-facing diegetic storyteller & NPC cognitive mode (strictly capped at `Player`).
    GamePlayer,
    /// Individual NPC actor state packed into a single 256-byte `GelePacket` for hotswapping.
    NpcActor,
}

impl GraceProfileMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::DevCopilot => "dev_copilot",
            Self::GameReferee => "game_referee",
            Self::GamePlayer => "game_player",
            Self::NpcActor => "npc_actor",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s.to_ascii_lowercase().as_str() {
            "dev_copilot" | "dev" | "developer" | "copilot" => Self::DevCopilot,
            "game_referee" | "referee" | "ref" => Self::GameReferee,
            "npc_actor" | "npc" => Self::NpcActor,
            _ => Self::GamePlayer,
        }
    }

    pub const fn max_scope(self) -> ScopeLevel {
        match self {
            Self::DevCopilot => ScopeLevel::Dev,
            Self::GameReferee => ScopeLevel::Referee,
            Self::GamePlayer | Self::NpcActor => ScopeLevel::Player,
        }
    }
}

/// Establishing identity & domain metadata for one isolated saved Grace state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GraceStateProfile {
    pub profile_id: String,
    pub mode: GraceProfileMode,
    pub game: String,
    pub genre: String,
    pub era: String,
    pub tags: Vec<String>,
    pub mcp_tools: Vec<String>,
    pub extra_context: String,
}

impl GraceStateProfile {
    /// Renders the canonical establishing prompt for this profile mode.
    /// Keeps engine-dev / MCP tool context strictly separated from player-facing gameplay
    /// and avoids triggering README/markdown completions in diegetic/Referee modes.
    pub fn build_establishing_prompt(&self) -> String {
        let mut lines = Vec::new();
        match self.mode {
            GraceProfileMode::DevCopilot => {
                lines.push(
                    "You are Grace, an AI developed to act as an automated T13 AI Referee, Yarn-Teller, and Co-author / expert developer in the T13 Narrative Game Engine (T13NGE). Role: Engine Development & Co-Author."
                        .to_string(),
                );
                if !self.mcp_tools.is_empty() {
                    lines.push(format!("MCP Tools: {}.", self.mcp_tools.join(", ")));
                }
                if !self.game.trim().is_empty() {
                    lines.push(format!("Game: {}.", self.game.trim()));
                }
                if !self.genre.trim().is_empty() {
                    lines.push(format!("Genre: {}.", self.genre.trim()));
                }
                if !self.era.trim().is_empty() {
                    lines.push(format!("Era: {}.", self.era.trim()));
                }
                if !self.tags.is_empty() {
                    lines.push(format!("Tags: {}.", self.tags.join(", ")));
                }
                if !self.extra_context.trim().is_empty() {
                    lines.push(format!("Context: {}.", self.extra_context.trim()));
                }
            }
            GraceProfileMode::GameReferee => {
                let mut setting = String::new();
                if !self.game.trim().is_empty() {
                    setting.push_str(self.game.trim());
                }
                if !self.genre.trim().is_empty() || !self.era.trim().is_empty() {
                    let meta = [self.genre.trim(), self.era.trim()]
                        .into_iter()
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join(", ");
                    if !setting.is_empty() {
                        setting.push_str(&format!(" ({meta})"));
                    } else {
                        setting.push_str(&meta);
                    }
                }
                if !setting.is_empty() {
                    lines.push(format!("Setting: {setting}."));
                }
                if !self.tags.is_empty() {
                    lines.push(format!("Referee Notes: {}.", self.tags.join(", ")));
                }
                if !self.extra_context.trim().is_empty() {
                    lines.push(self.extra_context.trim().to_string());
                }
            }
            GraceProfileMode::GamePlayer => {
                let mut setting = String::new();
                if !self.game.trim().is_empty() {
                    setting.push_str(self.game.trim());
                }
                if !self.genre.trim().is_empty() || !self.era.trim().is_empty() {
                    let meta = [self.genre.trim(), self.era.trim()]
                        .into_iter()
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join(", ");
                    if !setting.is_empty() {
                        setting.push_str(&format!(" ({meta})"));
                    } else {
                        setting.push_str(&meta);
                    }
                }
                if !setting.is_empty() {
                    lines.push(format!("Setting: {setting}."));
                }
                if !self.tags.is_empty() {
                    lines.push(format!("Themes: {}.", self.tags.join(", ")));
                }
                if !self.extra_context.trim().is_empty() {
                    lines.push(self.extra_context.trim().to_string());
                }
            }
            GraceProfileMode::NpcActor => {
                let name = if !self.game.trim().is_empty() {
                    self.game.trim()
                } else {
                    self.profile_id.as_str()
                };
                lines.push(format!("Character: {name}."));
                if !self.extra_context.trim().is_empty() {
                    lines.push(self.extra_context.trim().to_string());
                }
            }
        }
        lines.join(" ")
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct EngramCacheKey {
    pub prefix_hash: u64,
    pub ckpt_crc32: u32,
    pub atlas_rev: u32,
}

impl EngramCacheKey {
    pub fn new(prefix_tokens: &[u32], ckpt_crc32: u32, atlas_rev: u32) -> Self {
        let mut h = 0xcbf2_9ce4_8422_2325u64;
        for &tok in prefix_tokens {
            for b in tok.to_le_bytes() {
                h ^= b as u64;
                h = h.wrapping_mul(0x0100_0000_01b3);
            }
        }
        Self {
            prefix_hash: h,
            ckpt_crc32,
            atlas_rev,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct CachedSsmState {
    pub ssm_state: Vec<f32>,
    pub portolan_states: Vec<f32>,
    pub conv_buf: Vec<f32>,
    pub conv_pos: Vec<usize>,
    pub meta_states: Vec<f32>,
    pub meta_states_med: Vec<f32>,
    pub last_latent_y: Vec<f32>,
    pub position: usize,
    pub swa_k_buf: Vec<f32>,
    pub swa_v_buf: Vec<f32>,
    pub swa_pos: Vec<usize>,
    pub swa_len: Vec<usize>,
}

fn push_f32_vec(buf: &mut Vec<u8>, data: &[f32]) {
    buf.extend_from_slice(&(data.len() as u32).to_le_bytes());
    for &v in data {
        buf.extend_from_slice(&v.to_le_bytes());
    }
}

fn read_f32_vec(bytes: &[u8], off: &mut usize) -> Result<Vec<f32>, String> {
    if *off + 4 > bytes.len() {
        return Err("Truncated f32 vector length in T13SSTM1".into());
    }
    let len = u32::from_le_bytes([bytes[*off], bytes[*off + 1], bytes[*off + 2], bytes[*off + 3]])
        as usize;
    *off += 4;
    let byte_len = len.checked_mul(4).ok_or("Overflow in T13SSTM1 length")?;
    if *off + byte_len > bytes.len() {
        return Err("Truncated f32 vector data in T13SSTM1".into());
    }
    let mut out = Vec::with_capacity(len);
    for i in 0..len {
        let p = *off + i * 4;
        out.push(f32::from_le_bytes([
            bytes[p],
            bytes[p + 1],
            bytes[p + 2],
            bytes[p + 3],
        ]));
    }
    *off += byte_len;
    Ok(out)
}

impl CachedSsmState {
    pub fn to_bytes(&self, key: EngramCacheKey) -> Vec<u8> {
        let mut buf = Vec::with_capacity(
            64 + (self.ssm_state.len()
                + self.portolan_states.len()
                + self.conv_buf.len()
                + self.conv_pos.len()
                + self.meta_states.len()
                + self.meta_states_med.len()
                + self.last_latent_y.len())
                * 4,
        );
        buf.extend_from_slice(STATE_MAGIC);
        buf.extend_from_slice(&STATE_VERSION.to_le_bytes());
        buf.extend_from_slice(&key.ckpt_crc32.to_le_bytes());
        buf.extend_from_slice(&key.atlas_rev.to_le_bytes());
        buf.extend_from_slice(&key.prefix_hash.to_le_bytes());
        buf.extend_from_slice(&(self.position as u64).to_le_bytes());
        push_f32_vec(&mut buf, &self.ssm_state);
        push_f32_vec(&mut buf, &self.portolan_states);
        push_f32_vec(&mut buf, &self.conv_buf);
        buf.extend_from_slice(&(self.conv_pos.len() as u32).to_le_bytes());
        for &p in &self.conv_pos {
            buf.extend_from_slice(&(p as u32).to_le_bytes());
        }
        push_f32_vec(&mut buf, &self.meta_states);
        push_f32_vec(&mut buf, &self.meta_states_med);
        push_f32_vec(&mut buf, &self.last_latent_y);
        push_f32_vec(&mut buf, &self.swa_k_buf);
        push_f32_vec(&mut buf, &self.swa_v_buf);
        buf.extend_from_slice(&(self.swa_pos.len() as u32).to_le_bytes());
        for &p in &self.swa_pos {
            buf.extend_from_slice(&(p as u32).to_le_bytes());
        }
        buf.extend_from_slice(&(self.swa_len.len() as u32).to_le_bytes());
        for &l in &self.swa_len {
            buf.extend_from_slice(&(l as u32).to_le_bytes());
        }
        let crc = crc32_ieee(&buf);
        buf.extend_from_slice(&crc.to_le_bytes());
        buf
    }

    pub fn from_bytes(bytes: &[u8], expected_key: EngramCacheKey) -> Result<Self, String> {
        if bytes.len() < 40 {
            return Err("T13SSTM1 file too short".into());
        }
        let body = &bytes[..bytes.len() - 4];
        let stored_crc = u32::from_le_bytes([
            bytes[bytes.len() - 4],
            bytes[bytes.len() - 3],
            bytes[bytes.len() - 2],
            bytes[bytes.len() - 1],
        ]);
        if crc32_ieee(body) != stored_crc {
            return Err("T13SSTM1 CRC-32 mismatch".into());
        }
        if &body[0..8] != STATE_MAGIC {
            return Err("Invalid T13SSTM1 magic".into());
        }
        let ver = u32::from_le_bytes([body[8], body[9], body[10], body[11]]);
        if ver != 1 && ver != STATE_VERSION {
            return Err(format!("Unsupported T13SSTM1 version {ver}"));
        }
        let ckpt_crc32 = u32::from_le_bytes([body[12], body[13], body[14], body[15]]);
        let atlas_rev = u32::from_le_bytes([body[16], body[17], body[18], body[19]]);
        let prefix_hash = u64::from_le_bytes([
            body[20], body[21], body[22], body[23], body[24], body[25], body[26], body[27],
        ]);
        if ckpt_crc32 != expected_key.ckpt_crc32
            || atlas_rev != expected_key.atlas_rev
            || prefix_hash != expected_key.prefix_hash
        {
            return Err("Stale T13SSTM1 state key (checkpoint/atlas/prompt changed)".into());
        }
        let position = u64::from_le_bytes([
            body[28], body[29], body[30], body[31], body[32], body[33], body[34], body[35],
        ]) as usize;
        let mut off = 36usize;
        let ssm_state = read_f32_vec(body, &mut off)?;
        let portolan_states = read_f32_vec(body, &mut off)?;
        let conv_buf = read_f32_vec(body, &mut off)?;
        if off + 4 > body.len() {
            return Err("Truncated conv_pos length in T13SSTM1".into());
        }
        let cp_len =
            u32::from_le_bytes([body[off], body[off + 1], body[off + 2], body[off + 3]]) as usize;
        off += 4;
        if off + cp_len * 4 > body.len() {
            return Err("Truncated conv_pos data in T13SSTM1".into());
        }
        let mut conv_pos = Vec::with_capacity(cp_len);
        for i in 0..cp_len {
            let p = off + i * 4;
            conv_pos.push(
                u32::from_le_bytes([body[p], body[p + 1], body[p + 2], body[p + 3]]) as usize,
            );
        }
        off += cp_len * 4;
        let meta_states = read_f32_vec(body, &mut off)?;
        let meta_states_med = read_f32_vec(body, &mut off)?;
        let last_latent_y = read_f32_vec(body, &mut off)?;
        let (swa_k_buf, swa_v_buf, swa_pos, swa_len) = if ver >= 2 && off < body.len() {
            let sk = read_f32_vec(body, &mut off)?;
            let sv = read_f32_vec(body, &mut off)?;
            let read_usize_vec = |buf: &[u8], cur: &mut usize| -> Result<Vec<usize>, String> {
                if *cur + 4 > buf.len() {
                    return Err("Truncated usize vec len in T13SSTM1".into());
                }
                let n = u32::from_le_bytes([buf[*cur], buf[*cur + 1], buf[*cur + 2], buf[*cur + 3]])
                    as usize;
                *cur += 4;
                if *cur + n * 4 > buf.len() {
                    return Err("Truncated usize vec data in T13SSTM1".into());
                }
                let mut v = Vec::with_capacity(n);
                for _ in 0..n {
                    v.push(u32::from_le_bytes([
                        buf[*cur],
                        buf[*cur + 1],
                        buf[*cur + 2],
                        buf[*cur + 3],
                    ]) as usize);
                    *cur += 4;
                }
                Ok(v)
            };
            let sp = read_usize_vec(body, &mut off)?;
            let sl = read_usize_vec(body, &mut off)?;
            (sk, sv, sp, sl)
        } else {
            (Vec::new(), Vec::new(), Vec::new(), Vec::new())
        };
        Ok(Self {
            ssm_state,
            portolan_states,
            conv_buf,
            conv_pos,
            meta_states,
            meta_states_med,
            last_latent_y,
            position,
            swa_k_buf,
            swa_v_buf,
            swa_pos,
            swa_len,
        })
    }

    pub fn save_to_file(&self, path: &Path, key: EngramCacheKey) -> Result<(), String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create state dir {:?}: {e}", parent))?;
        }
        let bytes = self.to_bytes(key);
        let tmp = path.with_extension("t13state.tmp");
        fs::write(&tmp, &bytes).map_err(|e| format!("Write {:?} failed: {e}", tmp))?;
        fs::rename(&tmp, path).map_err(|e| format!("Rename {:?} -> {:?} failed: {e}", tmp, path))
    }

    pub fn load_from_file(path: &Path, expected_key: EngramCacheKey) -> Result<Self, String> {
        let bytes = fs::read(path).map_err(|e| format!("Read {:?} failed: {e}", path))?;
        Self::from_bytes(&bytes, expected_key)
    }
}

/// Packs a `CachedSsmState` into a single 256-byte `GelePacket` for ultra-fast NPC hotswapping.
pub fn pack_state_to_gele(
    state: &CachedSsmState,
    key: EngramCacheKey,
    npc_id_hash: u64,
    emotional_4d: [f32; 4],
    tau_balance: f32,
    half_life: f32,
) -> GelePacket {
    let mut multivector_channels = [0.0_f32; 16];
    let mut mv_counts = [0.0_f32; 16];
    for (i, &val) in state.last_latent_y.iter().enumerate() {
        let b = i % 16;
        multivector_channels[b] += val;
        mv_counts[b] += 1.0;
    }
    for b in 0..16 {
        if mv_counts[b] > 0.0 {
            multivector_channels[b] /= mv_counts[b];
        }
    }

    let mut meta_kv = [0.0_f32; 16];
    let mut kv_counts = [0.0_f32; 16];
    for (i, &val) in state.portolan_states.iter().enumerate() {
        let s = i % 16;
        meta_kv[s] += val;
        kv_counts[s] += 1.0;
    }
    for (i, &val) in state.meta_states.iter().enumerate() {
        let s = i % 16;
        meta_kv[s] += val * 0.5;
        kv_counts[s] += 0.5;
    }
    for (i, &val) in state.meta_states_med.iter().enumerate() {
        let s = i % 16;
        meta_kv[s] += val * 0.5;
        kv_counts[s] += 0.5;
    }
    for s in 0..16 {
        if kv_counts[s] > 0.0 {
            meta_kv[s] /= kv_counts[s];
        }
    }

    let version_word = ((key.ckpt_crc32 as u64) << 32) | (key.atlas_rev as u64);
    GelePacket {
        multivector_channels,
        meta_kv,
        p_code: PCodeHeader {
            v_dim: emotional_4d,
            h_genome: [npc_id_hash, key.prefix_hash, version_word, state.position as u64],
            tau_balance,
            priority_class: ScopeLevel::Player as u32,
            reserved_padding: [0; 8],
        },
        metabolic_half_life: half_life,
        reserved_padding: [0; 60],
    }
}

/// Serializes a `GelePacket` deterministically to an exact 256-byte CRC-32 verified array.
pub fn gele_to_bytes(pkt: &GelePacket) -> [u8; 256] {
    let mut buf = [0u8; 256];
    let mut off = 0usize;
    for &v in &pkt.multivector_channels {
        buf[off..off + 4].copy_from_slice(&v.to_le_bytes());
        off += 4;
    }
    for &v in &pkt.meta_kv {
        buf[off..off + 4].copy_from_slice(&v.to_le_bytes());
        off += 4;
    }
    for &v in &pkt.p_code.v_dim {
        buf[off..off + 4].copy_from_slice(&v.to_le_bytes());
        off += 4;
    }
    for &g in &pkt.p_code.h_genome {
        buf[off..off + 8].copy_from_slice(&g.to_le_bytes());
        off += 8;
    }
    buf[off..off + 4].copy_from_slice(&pkt.p_code.tau_balance.to_le_bytes());
    off += 4;
    buf[off..off + 4].copy_from_slice(&pkt.p_code.priority_class.to_le_bytes());
    off += 4;
    buf[off..off + 4].copy_from_slice(&pkt.metabolic_half_life.to_le_bytes());
    let crc = crc32_ieee(&buf[..252]);
    buf[252..256].copy_from_slice(&crc.to_le_bytes());
    buf
}

/// Deserializes and CRC-32 verifies an exact 256-byte `GelePacket` array.
pub fn gele_from_bytes(buf: &[u8; 256]) -> Result<GelePacket, String> {
    let expected_crc = u32::from_le_bytes([buf[252], buf[253], buf[254], buf[255]]);
    if crc32_ieee(&buf[..252]) != expected_crc {
        return Err("GelePacket CRC-32 mismatch".into());
    }
    let mut off = 0usize;
    let mut multivector_channels = [0.0_f32; 16];
    for slot in &mut multivector_channels {
        *slot = f32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]);
        off += 4;
    }
    let mut meta_kv = [0.0_f32; 16];
    for slot in &mut meta_kv {
        *slot = f32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]);
        off += 4;
    }
    let mut v_dim = [0.0_f32; 4];
    for slot in &mut v_dim {
        *slot = f32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]);
        off += 4;
    }
    let mut h_genome = [0u64; 4];
    for slot in &mut h_genome {
        *slot = u64::from_le_bytes([
            buf[off], buf[off + 1], buf[off + 2], buf[off + 3],
            buf[off + 4], buf[off + 5], buf[off + 6], buf[off + 7],
        ]);
        off += 8;
    }
    let tau_balance = f32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]);
    off += 4;
    let priority_class = u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]);
    off += 4;
    let metabolic_half_life = f32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]);

    Ok(GelePacket {
        multivector_channels,
        meta_kv,
        p_code: PCodeHeader {
            v_dim,
            h_genome,
            tau_balance,
            priority_class,
            reserved_padding: [0; 8],
        },
        metabolic_half_life,
        reserved_padding: [0; 60],
    })
}

/// Serializes a `GelePacket` deterministically to an exact 256-byte CRC-32 verified hex string (512 chars).
pub fn gele_to_hex(pkt: &GelePacket) -> String {
    let buf = gele_to_bytes(pkt);
    let mut hex = String::with_capacity(512);
    for b in buf {
        hex.push_str(&format!("{b:02x}"));
    }
    hex
}

/// Deserializes and CRC-32 verifies an exact 256-byte (512-hex-char) `GelePacket`.
pub fn gele_from_hex(hex: &str) -> Result<GelePacket, String> {
    let clean = hex.trim();
    if clean.len() != 512 {
        return Err(format!(
            "Expected 512 hex chars (256 bytes) for GelePacket, got {}",
            clean.len()
        ));
    }
    let mut buf = [0u8; 256];
    for i in 0..256 {
        let byte_str = &clean[i * 2..i * 2 + 2];
        buf[i] = u8::from_str_radix(byte_str, 16)
            .map_err(|_| format!("Invalid hex byte at offset {i}"))?;
    }
    gele_from_bytes(&buf)
}

#[derive(Default)]
pub struct SsmEngramCache {
    entries: HashMap<EngramCacheKey, CachedSsmState>,
    pub max_entries: usize,
}

impl SsmEngramCache {
    pub fn new(max_entries: usize) -> Self {
        Self {
            entries: HashMap::new(),
            max_entries: max_entries.max(1),
        }
    }

    pub fn insert(&mut self, key: EngramCacheKey, state: CachedSsmState) {
        if self.entries.len() >= self.max_entries && !self.entries.contains_key(&key) {
            if let Some(evict_k) = self.entries.keys().next().copied() {
                self.entries.remove(&evict_k);
            }
        }
        self.entries.insert(key, state);
    }

    pub fn get(&self, key: &EngramCacheKey) -> Option<&CachedSsmState> {
        self.entries.get(key)
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engram_cache_restores_matching_version_and_invalidates_on_change() {
        let mut cache = SsmEngramCache::new(4);
        let k1 = EngramCacheKey::new(&[1, 2, 3, 4], 0xDEAD_BEEF, 1);
        let k_stale_ckpt = EngramCacheKey::new(&[1, 2, 3, 4], 0xCAFE_BABE, 1);
        let k_stale_atlas = EngramCacheKey::new(&[1, 2, 3, 4], 0xDEAD_BEEF, 2);

        let st = CachedSsmState {
            ssm_state: vec![1.0, 2.0],
            portolan_states: vec![0.5],
            conv_buf: vec![0.25, 0.75],
            conv_pos: vec![1],
            meta_states: vec![0.2],
            meta_states_med: vec![0.1],
            last_latent_y: vec![0.9, -0.4],
            position: 4,
            swa_k_buf: Vec::new(),
            swa_v_buf: Vec::new(),
            swa_pos: Vec::new(),
            swa_len: Vec::new(),
        };
        cache.insert(k1, st.clone());
        assert!(cache.get(&k1).is_some());
        assert_eq!(cache.get(&k1).unwrap().position, 4);
        assert!(cache.get(&k_stale_ckpt).is_none());
        assert!(cache.get(&k_stale_atlas).is_none());

        // T13SSTM1 binary round-trip + stale key + tamper rejection
        let raw = st.to_bytes(k1);
        let decoded = CachedSsmState::from_bytes(&raw, k1).unwrap();
        assert_eq!(decoded, st);
        assert!(CachedSsmState::from_bytes(&raw, k_stale_ckpt).is_err());
        let mut tampered = raw;
        tampered[40] ^= 0xFF;
        assert!(CachedSsmState::from_bytes(&tampered, k1).is_err());
    }

    #[test]
    fn profile_prompts_separate_dev_and_gameplay_concerns() {
        let dev = GraceStateProfile {
            profile_id: "dev_copilot".into(),
            mode: GraceProfileMode::DevCopilot,
            game: "T13NGE".into(),
            genre: String::new(),
            era: String::new(),
            tags: vec!["rust".into(), "engine".into()],
            mcp_tools: vec!["query_engine_graph".into(), "search_t13_rules".into()],
            extra_context: String::new(),
        };
        let p_dev = dev.build_establishing_prompt();
        assert!(p_dev.contains("automated T13 AI Referee, Yarn-Teller, and Co-author / expert developer"));
        assert!(p_dev.contains("MCP Tools: query_engine_graph, search_t13_rules."));

        let game = GraceStateProfile {
            profile_id: "game_player_ironmaster".into(),
            mode: GraceProfileMode::GamePlayer,
            game: "Ironmaster".into(),
            genre: "Gaslamp Detective".into(),
            era: "Victorian".into(),
            tags: vec!["Forensics".into(), "Theriocephalic".into()],
            mcp_tools: vec!["MUST_NOT_LEAK".into()],
            extra_context: String::new(),
        };
        let p_game = game.build_establishing_prompt();
        assert!(p_game.contains("Setting: Ironmaster (Gaslamp Detective, Victorian)."));
        assert!(p_game.contains("Themes: Forensics, Theriocephalic."));
        assert!(!p_game.contains("MUST_NOT_LEAK"));
        assert!(!p_game.contains("T13"));
        assert_eq!(game.mode.max_scope(), ScopeLevel::Player);
    }

    #[test]
    fn gele_packet_npc_hotswap_roundtrip_and_tamper_rejection() {
        let key = EngramCacheKey::new(&[7, 8, 9], 0x1234_5678, 1);
        let st = CachedSsmState {
            ssm_state: vec![0.1; 32],
            portolan_states: vec![0.2; 32],
            conv_buf: vec![0.0; 16],
            conv_pos: vec![0; 2],
            meta_states: vec![0.3; 16],
            meta_states_med: vec![0.4; 16],
            last_latent_y: vec![0.5; 32],
            position: 17,
            swa_k_buf: Vec::new(),
            swa_v_buf: Vec::new(),
            swa_pos: Vec::new(),
            swa_len: Vec::new(),
        };
        let pkt = pack_state_to_gele(&st, key, 0xABCD, [0.2, 0.4, -0.1, 0.8], 1.0, 0.9);
        let hex = gele_to_hex(&pkt);
        assert_eq!(hex.len(), 512);
        let decoded = gele_from_hex(&hex).unwrap();
        assert_eq!(decoded.multivector_channels, pkt.multivector_channels);
        assert_eq!(decoded.meta_kv, pkt.meta_kv);
        assert_eq!(decoded.p_code.v_dim, [0.2, 0.4, -0.1, 0.8]);
        assert_eq!(decoded.p_code.h_genome[3], 17);

        let mut bad = hex.clone();
        bad.replace_range(0..2, if &hex[0..2] == "00" { "ff" } else { "00" });
        assert!(gele_from_hex(&bad).is_err());
    }

    #[test]
    fn hyper_gele_packet_roundtrips_and_rejects_tamper() {
        let hp = HyperGelePacket {
            bracket_side: 128,
            density_code: 2,
            d_ssm: 4,
            portolan_coords_4d: [1.0, 2.0, 3.0, 4.0],
            clifford_blades: [0.5; 16],
            latent_vec: vec![0.1, -0.2, 0.3, 0.4],
            active_bank_indices: vec![0, 42, 16383],
            active_bank_values: vec![0.9, -0.5, 0.25],
        };
        let bytes = hp.to_bytes();
        let dec = HyperGelePacket::from_bytes(&bytes).unwrap();
        assert_eq!(dec, hp);

        let mut tampered = bytes.clone();
        tampered[12] ^= 0xFF;
        assert!(HyperGelePacket::from_bytes(&tampered).is_err());
    }
}

/// Magic header for high-dimensional `HyperGelePacket` RAM-offload containers.
pub const HYPER_GELE_MAGIC: [u8; 7] = *b"T13HGL1";
pub const HYPER_GELE_VERSION: u8 = 1;

/// High-dimensional thought container (`T13HGL1`) stored in pinned System RAM while VRAM
/// is cleared for large tiled Hyperdense Upthink passes. CRC-32 verified on decode.
#[derive(Clone, Debug, PartialEq)]
pub struct HyperGelePacket {
    pub bracket_side: u32,
    pub density_code: u8,
    pub d_ssm: u32,
    pub portolan_coords_4d: [f64; 4],
    pub clifford_blades: [f32; 16],
    pub latent_vec: Vec<f32>,
    pub active_bank_indices: Vec<u32>,
    pub active_bank_values: Vec<f32>,
}

impl HyperGelePacket {
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut buf = Vec::with_capacity(
            8 + 12 + 32 + 64 + 4 + self.latent_vec.len() * 4 + 4 + self.active_bank_indices.len() * 8 + 4,
        );
        buf.extend_from_slice(&HYPER_GELE_MAGIC);
        buf.push(HYPER_GELE_VERSION);
        buf.extend_from_slice(&self.bracket_side.to_le_bytes());
        buf.push(self.density_code);
        buf.extend_from_slice(&self.d_ssm.to_le_bytes());
        for &c in &self.portolan_coords_4d {
            buf.extend_from_slice(&c.to_le_bytes());
        }
        for &b in &self.clifford_blades {
            buf.extend_from_slice(&b.to_le_bytes());
        }
        buf.extend_from_slice(&(self.latent_vec.len() as u32).to_le_bytes());
        for &v in &self.latent_vec {
            buf.extend_from_slice(&v.to_le_bytes());
        }
        let n_banks = self.active_bank_indices.len().min(self.active_bank_values.len());
        buf.extend_from_slice(&(n_banks as u32).to_le_bytes());
        for i in 0..n_banks {
            buf.extend_from_slice(&self.active_bank_indices[i].to_le_bytes());
            buf.extend_from_slice(&self.active_bank_values[i].to_le_bytes());
        }
        let crc = t13_grace_store::crc32_ieee(&buf);
        buf.extend_from_slice(&crc.to_le_bytes());
        buf
    }

    pub fn from_bytes(raw: &[u8]) -> Result<Self, String> {
        if raw.len() < 8 + 9 + 32 + 64 + 8 + 4 {
            return Err("HyperGelePacket too short".into());
        }
        if raw[..7] != HYPER_GELE_MAGIC {
            return Err("Invalid HyperGelePacket magic".into());
        }
        if raw[7] != HYPER_GELE_VERSION {
            return Err("Unsupported HyperGelePacket version".into());
        }
        let payload_len = raw.len() - 4;
        let expected_crc = u32::from_le_bytes([
            raw[payload_len], raw[payload_len + 1], raw[payload_len + 2], raw[payload_len + 3],
        ]);
        let actual_crc = t13_grace_store::crc32_ieee(&raw[..payload_len]);
        if expected_crc != actual_crc {
            return Err("HyperGelePacket CRC-32 mismatch".into());
        }
        let mut off = 8usize;
        let read_u32 = |o: &mut usize| -> u32 {
            let v = u32::from_le_bytes([raw[*o], raw[*o + 1], raw[*o + 2], raw[*o + 3]]);
            *o += 4;
            v
        };
        let read_f32 = |o: &mut usize| -> f32 {
            let v = f32::from_le_bytes([raw[*o], raw[*o + 1], raw[*o + 2], raw[*o + 3]]);
            *o += 4;
            v
        };
        let read_f64 = |o: &mut usize| -> f64 {
            let mut b = [0u8; 8];
            b.copy_from_slice(&raw[*o..*o + 8]);
            *o += 8;
            f64::from_le_bytes(b)
        };
        let bracket_side = read_u32(&mut off);
        let density_code = raw[off];
        off += 1;
        let d_ssm = read_u32(&mut off);
        let mut portolan_coords_4d = [0.0_f64; 4];
        for c in &mut portolan_coords_4d {
            *c = read_f64(&mut off);
        }
        let mut clifford_blades = [0.0_f32; 16];
        for b in &mut clifford_blades {
            *b = read_f32(&mut off);
        }
        let lat_len = read_u32(&mut off) as usize;
        let mut latent_vec = Vec::with_capacity(lat_len);
        for _ in 0..lat_len {
            latent_vec.push(read_f32(&mut off));
        }
        let n_banks = read_u32(&mut off) as usize;
        let mut active_bank_indices = Vec::with_capacity(n_banks);
        let mut active_bank_values = Vec::with_capacity(n_banks);
        for _ in 0..n_banks {
            active_bank_indices.push(read_u32(&mut off));
            active_bank_values.push(read_f32(&mut off));
        }
        Ok(Self {
            bracket_side,
            density_code,
            d_ssm,
            portolan_coords_4d,
            clifford_blades,
            latent_vec,
            active_bank_indices,
            active_bank_values,
        })
    }
}
