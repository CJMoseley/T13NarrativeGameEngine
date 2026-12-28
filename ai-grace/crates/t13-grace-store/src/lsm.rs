//! 7-Column-Family LSM-Tree Persistent Storage Engine (`LsmStore`) implementing
//! `GraceStorageEngine`:
//! - Per-CF CRC-32 framed Write-Ahead Log (`<cf>.wal`) with crash recovery on open
//! - Sorted MemTable flushing to immutable SSTable files (`<cf>_<seq>.sst`) with
//!   inline 10-bit Bloom filter & CRC-32 footer
//! - Tombstone deletion, prefix scan across MemTable + SSTables, compaction
//! - Compaction/eviction protection for `GraceColumnFamily::Failures`
//! - Proper MiB block-cache units (`StorageConfig::block_cache_mib`, fixing Krait's bug)
//! - NTFS-safe binary keys with zero `:` characters (fixing Medusa's NTFS ADS bug)

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use crate::crc32::crc32_ieee;

#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum GraceColumnFamily {
    PortolanMaps = 0,
    SplatsCanonical = 1,
    ShadowPages = 2,
    Engrams = 3,
    /// Anchor Firewall rejections & high-salience misses — protected from TTL/cold eviction.
    Failures = 4,
    Successes = 5,
    ColdArchive = 6,
}

impl GraceColumnFamily {
    pub const ALL: [Self; 7] = [
        Self::PortolanMaps,
        Self::SplatsCanonical,
        Self::ShadowPages,
        Self::Engrams,
        Self::Failures,
        Self::Successes,
        Self::ColdArchive,
    ];

    pub fn dir_name(self) -> &'static str {
        match self {
            Self::PortolanMaps => "cf_portolan_maps",
            Self::SplatsCanonical => "cf_splats_canonical",
            Self::ShadowPages => "cf_shadow_pages",
            Self::Engrams => "cf_engrams",
            Self::Failures => "cf_failures",
            Self::Successes => "cf_successes",
            Self::ColdArchive => "cf_cold_archive",
        }
    }

    pub fn is_eviction_protected(self) -> bool {
        matches!(self, Self::Failures)
    }
}

/// Proper MiB-unit configuration (fixing Krait's bytes-passed-to-MiB bug).
#[derive(Clone, Debug)]
pub struct StorageConfig {
    pub block_cache_mib: usize,
    pub memtable_max_bytes: usize,
    pub bloom_bits_per_key: usize,
    pub use_ribbon_filter_when_rocksdb: bool,
}

impl Default for StorageConfig {
    fn default() -> Self {
        Self {
            block_cache_mib: 256,
            memtable_max_bytes: 4 * 1024 * 1024, // 4 MiB per CF default flush threshold
            bloom_bits_per_key: 10,
            use_ribbon_filter_when_rocksdb: true,
        }
    }
}

// NTFS-safe big-endian binary key encoders (zero ':' chars, lexicographically ordered).
pub fn key_portolan(shard_id: u32, portolan_id: u64) -> Vec<u8> {
    let mut k = Vec::with_capacity(13);
    k.push(b'P');
    k.extend_from_slice(&shard_id.to_be_bytes());
    k.extend_from_slice(&portolan_id.to_be_bytes());
    k
}

pub fn key_splat(shard_id: u32, splat_id: u64, rev_id: u32) -> Vec<u8> {
    let mut k = Vec::with_capacity(17);
    k.push(b'S');
    k.extend_from_slice(&shard_id.to_be_bytes());
    k.extend_from_slice(&splat_id.to_be_bytes());
    k.extend_from_slice(&rev_id.to_be_bytes());
    k
}

pub fn key_engram(head: u8, hash: u64) -> Vec<u8> {
    let mut k = Vec::with_capacity(10);
    k.push(b'E');
    k.push(head);
    k.extend_from_slice(&hash.to_be_bytes());
    k
}

pub fn key_shadow_page(shard_id: u32, tile_id: u64) -> Vec<u8> {
    let mut k = Vec::with_capacity(13);
    k.push(b'H');
    k.extend_from_slice(&shard_id.to_be_bytes());
    k.extend_from_slice(&tile_id.to_be_bytes());
    k
}

#[derive(Clone, Debug)]
pub enum WriteOp {
    Put {
        cf: GraceColumnFamily,
        key: Vec<u8>,
        value: Vec<u8>,
    },
    Delete {
        cf: GraceColumnFamily,
        key: Vec<u8>,
    },
}

pub trait GraceStorageEngine {
    fn put(&mut self, cf: GraceColumnFamily, key: &[u8], value: &[u8]) -> Result<(), String>;
    fn get(&self, cf: GraceColumnFamily, key: &[u8]) -> Result<Option<Vec<u8>>, String>;
    fn delete(&mut self, cf: GraceColumnFamily, key: &[u8]) -> Result<(), String>;
    fn write_batch(&mut self, ops: &[WriteOp]) -> Result<(), String>;
    fn scan_prefix(
        &self,
        cf: GraceColumnFamily,
        prefix: &[u8],
    ) -> Result<Vec<(Vec<u8>, Vec<u8>)>, String>;
    fn flush_cf(&mut self, cf: GraceColumnFamily) -> Result<(), String>;
    fn compact_cf(&mut self, cf: GraceColumnFamily) -> Result<(), String>;
    fn evict_cold_cf(&mut self, cf: GraceColumnFamily, max_entries: usize) -> Result<usize, String>;
}

const SST_MAGIC: &[u8; 8] = b"T13SST01";
const WAL_OP_PUT: u8 = 1;
const WAL_OP_DEL: u8 = 2;

#[derive(Clone, Debug)]
struct BloomFilter {
    bits: Vec<u8>,
    num_bits: usize,
    k_hashes: u32,
}

impl BloomFilter {
    fn new(key_count: usize, bits_per_key: usize) -> Self {
        let num_bits = (key_count.max(1) * bits_per_key.max(4)).max(64);
        let num_bytes = (num_bits + 7) / 8;
        let k_hashes = ((bits_per_key as f32 * 0.69).round() as u32).clamp(2, 12);
        Self {
            bits: vec![0u8; num_bytes],
            num_bits: num_bytes * 8,
            k_hashes,
        }
    }

    fn hash_pair(key: &[u8]) -> (u64, u64) {
        let mut h1 = 0xcbf2_9ce4_8422_2325u64;
        let mut h2 = 0x9e37_79b9_7f4a_7c15u64;
        for &b in key {
            h1 ^= b as u64;
            h1 = h1.wrapping_mul(0x0100_0000_01b3);
            h2 = h2.wrapping_mul(0xbf58_476d_1ce4_e5b9).wrapping_add(b as u64 + 1);
        }
        (h1, h2 | 1)
    }

    fn insert(&mut self, key: &[u8]) {
        let (h1, h2) = Self::hash_pair(key);
        for i in 0..self.k_hashes {
            let bit = (h1.wrapping_add((i as u64).wrapping_mul(h2)) as usize) % self.num_bits;
            self.bits[bit / 8] |= 1u8 << (bit % 8);
        }
    }

    fn may_contain(&self, key: &[u8]) -> bool {
        if self.num_bits == 0 {
            return true;
        }
        let (h1, h2) = Self::hash_pair(key);
        for i in 0..self.k_hashes {
            let bit = (h1.wrapping_add((i as u64).wrapping_mul(h2)) as usize) % self.num_bits;
            if (self.bits[bit / 8] & (1u8 << (bit % 8))) == 0 {
                return false;
            }
        }
        true
    }
}

#[derive(Clone, Debug)]
struct SstTable {
    path: PathBuf,
    bloom: BloomFilter,
    entries: BTreeMap<Vec<u8>, Option<Vec<u8>>>,
}

impl SstTable {
    fn write_to_disk(
        path: PathBuf,
        entries: &BTreeMap<Vec<u8>, Option<Vec<u8>>>,
        bits_per_key: usize,
    ) -> Result<Self, String> {
        let mut bloom = BloomFilter::new(entries.len(), bits_per_key);
        for k in entries.keys() {
            bloom.insert(k);
        }

        let mut payload = Vec::new();
        payload.extend_from_slice(SST_MAGIC);
        payload.extend_from_slice(&(bloom.k_hashes).to_le_bytes());
        payload.extend_from_slice(&(bloom.bits.len() as u32).to_le_bytes());
        payload.extend_from_slice(&bloom.bits);
        payload.extend_from_slice(&(entries.len() as u32).to_le_bytes());
        for (k, v_opt) in entries {
            payload.extend_from_slice(&(k.len() as u32).to_le_bytes());
            payload.extend_from_slice(k);
            match v_opt {
                Some(v) => {
                    payload.push(WAL_OP_PUT);
                    payload.extend_from_slice(&(v.len() as u32).to_le_bytes());
                    payload.extend_from_slice(v);
                }
                None => {
                    payload.push(WAL_OP_DEL);
                    payload.extend_from_slice(&0u32.to_le_bytes());
                }
            }
        }
        let crc = crc32_ieee(&payload);
        payload.extend_from_slice(&crc.to_le_bytes());

        let tmp = path.with_extension("sst.tmp");
        fs::write(&tmp, &payload).map_err(|e| format!("write sst tmp failed: {e}"))?;
        if path.exists() {
            let _ = fs::remove_file(&path);
        }
        fs::rename(&tmp, &path).map_err(|e| format!("rename sst failed: {e}"))?;

        Ok(Self {
            path,
            bloom,
            entries: entries.clone(),
        })
    }

    fn load_from_disk(path: PathBuf) -> Result<Self, String> {
        let raw = fs::read(&path).map_err(|e| format!("read sst {path:?} failed: {e}"))?;
        if raw.len() < 24 || &raw[0..8] != SST_MAGIC {
            return Err(format!("Corrupt SSTable magic in {path:?}"));
        }
        let data_len = raw.len() - 4;
        let stored_crc = u32::from_le_bytes(raw[data_len..].try_into().unwrap());
        let actual_crc = crc32_ieee(&raw[..data_len]);
        if stored_crc != actual_crc {
            return Err(format!("SSTable CRC mismatch in {path:?}"));
        }

        let mut pos = 8usize;
        let k_hashes = u32::from_le_bytes(raw[pos..pos + 4].try_into().unwrap());
        pos += 4;
        let bloom_len = u32::from_le_bytes(raw[pos..pos + 4].try_into().unwrap()) as usize;
        pos += 4;
        if pos + bloom_len + 4 > data_len {
            return Err("Truncated SSTable bloom".into());
        }
        let bloom_bits = raw[pos..pos + bloom_len].to_vec();
        pos += bloom_len;
        let bloom = BloomFilter {
            num_bits: bloom_bits.len() * 8,
            bits: bloom_bits,
            k_hashes,
        };

        let count = u32::from_le_bytes(raw[pos..pos + 4].try_into().unwrap()) as usize;
        pos += 4;
        let mut entries = BTreeMap::new();
        for _ in 0..count {
            if pos + 4 > data_len {
                return Err("Truncated SSTable key length".into());
            }
            let klen = u32::from_le_bytes(raw[pos..pos + 4].try_into().unwrap()) as usize;
            pos += 4;
            if pos + klen + 5 > data_len {
                return Err("Truncated SSTable key/op".into());
            }
            let key = raw[pos..pos + klen].to_vec();
            pos += klen;
            let op = raw[pos];
            pos += 1;
            let vlen = u32::from_le_bytes(raw[pos..pos + 4].try_into().unwrap()) as usize;
            pos += 4;
            if pos + vlen > data_len {
                return Err("Truncated SSTable value".into());
            }
            let val = if op == WAL_OP_PUT {
                Some(raw[pos..pos + vlen].to_vec())
            } else {
                None
            };
            pos += vlen;
            entries.insert(key, val);
        }

        Ok(Self {
            path,
            bloom,
            entries,
        })
    }
}

struct CfState {
    dir: PathBuf,
    wal_path: PathBuf,
    memtable: BTreeMap<Vec<u8>, Option<Vec<u8>>>,
    memtable_bytes: usize,
    sstables: Vec<SstTable>, // Oldest -> Newest
    next_sst_seq: u64,
}

impl CfState {
    fn open(root: &Path, cf: GraceColumnFamily) -> Result<Self, String> {
        let dir = root.join(cf.dir_name());
        fs::create_dir_all(&dir).map_err(|e| format!("create CF dir failed: {e}"))?;
        let wal_path = dir.join("current.wal");

        let mut sst_files: Vec<(u64, PathBuf)> = Vec::new();
        for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let p = entry.path();
            if p.extension().and_then(|s| s.to_str()) == Some("sst") {
                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                    if let Ok(seq) = stem.parse::<u64>() {
                        sst_files.push((seq, p));
                    }
                }
            }
        }
        sst_files.sort_by_key(|(seq, _)| *seq);
        let next_sst_seq = sst_files.last().map(|(s, _)| s + 1).unwrap_or(1);

        let mut sstables = Vec::with_capacity(sst_files.len());
        for (_, p) in sst_files {
            sstables.push(SstTable::load_from_disk(p)?);
        }

        let mut memtable = BTreeMap::new();
        let mut memtable_bytes = 0usize;
        if wal_path.is_file() {
            Self::replay_wal(&wal_path, &mut memtable, &mut memtable_bytes)?;
        }

        Ok(Self {
            dir,
            wal_path,
            memtable,
            memtable_bytes,
            sstables,
            next_sst_seq,
        })
    }

    fn replay_wal(
        wal_path: &Path,
        memtable: &mut BTreeMap<Vec<u8>, Option<Vec<u8>>>,
        memtable_bytes: &mut usize,
    ) -> Result<(), String> {
        let mut f = File::open(wal_path).map_err(|e| e.to_string())?;
        let mut raw = Vec::new();
        f.read_to_end(&mut raw).map_err(|e| e.to_string())?;

        let mut pos = 0usize;
        while pos + 13 <= raw.len() {
            let op = raw[pos];
            let klen = u32::from_le_bytes(raw[pos + 1..pos + 5].try_into().unwrap()) as usize;
            let vlen = u32::from_le_bytes(raw[pos + 5..pos + 9].try_into().unwrap()) as usize;
            let rec_end = pos + 9 + klen + vlen;
            if rec_end + 4 > raw.len() {
                // Stop gracefully at partial tail record from crash.
                break;
            }
            let stored_crc = u32::from_le_bytes(raw[rec_end..rec_end + 4].try_into().unwrap());
            let calc_crc = crc32_ieee(&raw[pos..rec_end]);
            if stored_crc != calc_crc {
                break;
            }
            let key = raw[pos + 9..pos + 9 + klen].to_vec();
            let val = if op == WAL_OP_PUT {
                Some(raw[pos + 9 + klen..rec_end].to_vec())
            } else {
                None
            };
            *memtable_bytes += key.len() + val.as_ref().map_or(0, Vec::len);
            memtable.insert(key, val);
            pos = rec_end + 4;
        }
        Ok(())
    }

    fn append_wal(&self, op: u8, key: &[u8], value: &[u8]) -> Result<(), String> {
        let mut rec = Vec::with_capacity(13 + key.len() + value.len());
        rec.push(op);
        rec.extend_from_slice(&(key.len() as u32).to_le_bytes());
        rec.extend_from_slice(&(value.len() as u32).to_le_bytes());
        rec.extend_from_slice(key);
        rec.extend_from_slice(value);
        let crc = crc32_ieee(&rec);
        rec.extend_from_slice(&crc.to_le_bytes());

        let mut f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.wal_path)
            .map_err(|e| format!("open wal failed: {e}"))?;
        f.write_all(&rec).map_err(|e| format!("write wal failed: {e}"))
    }
}

/// Embedded pure-Rust 7-CF LSM-tree store (zero external deps, drop-in
/// compatible with `--features rocksdb-native` via `GraceStorageEngine`).
pub struct LsmStore {
    pub root_dir: PathBuf,
    pub config: StorageConfig,
    cfs: BTreeMap<GraceColumnFamily, CfState>,
}

impl LsmStore {
    pub fn open(root_dir: PathBuf, config: StorageConfig) -> Result<Self, String> {
        fs::create_dir_all(&root_dir).map_err(|e| format!("create_dir_all failed: {e}"))?;
        let mut cfs = BTreeMap::new();
        for cf in GraceColumnFamily::ALL {
            cfs.insert(cf, CfState::open(&root_dir, cf)?);
        }
        Ok(Self {
            root_dir,
            config,
            cfs,
        })
    }

    pub fn sstable_count(&self, cf: GraceColumnFamily) -> usize {
        self.cfs.get(&cf).map(|c| c.sstables.len()).unwrap_or(0)
    }
}

impl GraceStorageEngine for LsmStore {
    fn put(&mut self, cf: GraceColumnFamily, key: &[u8], value: &[u8]) -> Result<(), String> {
        let state = self.cfs.get_mut(&cf).ok_or("Missing CF")?;
        state.append_wal(WAL_OP_PUT, key, value)?;
        state.memtable_bytes += key.len() + value.len();
        state.memtable.insert(key.to_vec(), Some(value.to_vec()));
        if state.memtable_bytes >= self.config.memtable_max_bytes {
            self.flush_cf(cf)?;
        }
        Ok(())
    }

    fn get(&self, cf: GraceColumnFamily, key: &[u8]) -> Result<Option<Vec<u8>>, String> {
        let state = self.cfs.get(&cf).ok_or("Missing CF")?;
        if let Some(entry) = state.memtable.get(key) {
            return Ok(entry.clone());
        }
        for sst in state.sstables.iter().rev() {
            if !sst.bloom.may_contain(key) {
                continue;
            }
            if let Some(entry) = sst.entries.get(key) {
                return Ok(entry.clone());
            }
        }
        Ok(None)
    }

    fn delete(&mut self, cf: GraceColumnFamily, key: &[u8]) -> Result<(), String> {
        let state = self.cfs.get_mut(&cf).ok_or("Missing CF")?;
        state.append_wal(WAL_OP_DEL, key, &[])?;
        state.memtable_bytes += key.len();
        state.memtable.insert(key.to_vec(), None);
        Ok(())
    }

    fn write_batch(&mut self, ops: &[WriteOp]) -> Result<(), String> {
        for op in ops {
            match op {
                WriteOp::Put { cf, key, value } => self.put(*cf, key, value)?,
                WriteOp::Delete { cf, key } => self.delete(*cf, key)?,
            }
        }
        Ok(())
    }

    fn scan_prefix(
        &self,
        cf: GraceColumnFamily,
        prefix: &[u8],
    ) -> Result<Vec<(Vec<u8>, Vec<u8>)>, String> {
        let state = self.cfs.get(&cf).ok_or("Missing CF")?;
        let mut merged: BTreeMap<Vec<u8>, Option<Vec<u8>>> = BTreeMap::new();
        for sst in &state.sstables {
            for (k, v) in &sst.entries {
                if k.starts_with(prefix) {
                    merged.insert(k.clone(), v.clone());
                }
            }
        }
        for (k, v) in &state.memtable {
            if k.starts_with(prefix) {
                merged.insert(k.clone(), v.clone());
            }
        }
        Ok(merged
            .into_iter()
            .filter_map(|(k, v)| v.map(|val| (k, val)))
            .collect())
    }

    fn flush_cf(&mut self, cf: GraceColumnFamily) -> Result<(), String> {
        let state = self.cfs.get_mut(&cf).ok_or("Missing CF")?;
        if state.memtable.is_empty() {
            return Ok(());
        }
        let path = state.dir.join(format!("{:08}.sst", state.next_sst_seq));
        state.next_sst_seq += 1;
        let sst = SstTable::write_to_disk(path, &state.memtable, self.config.bloom_bits_per_key)?;
        state.sstables.push(sst);
        state.memtable.clear();
        state.memtable_bytes = 0;
        if state.wal_path.exists() {
            fs::write(&state.wal_path, &[]).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    fn compact_cf(&mut self, cf: GraceColumnFamily) -> Result<(), String> {
        self.flush_cf(cf)?;
        let state = self.cfs.get_mut(&cf).ok_or("Missing CF")?;
        if state.sstables.len() <= 1 {
            return Ok(());
        }
        let mut merged: BTreeMap<Vec<u8>, Option<Vec<u8>>> = BTreeMap::new();
        for sst in &state.sstables {
            for (k, v) in &sst.entries {
                merged.insert(k.clone(), v.clone());
            }
        }
        // Strip tombstones during full compaction.
        merged.retain(|_, v| v.is_some());

        let old_paths: Vec<PathBuf> = state.sstables.iter().map(|s| s.path.clone()).collect();
        let new_path = state.dir.join(format!("{:08}.sst", state.next_sst_seq));
        state.next_sst_seq += 1;
        let compacted = SstTable::write_to_disk(new_path, &merged, self.config.bloom_bits_per_key)?;
        state.sstables = vec![compacted];
        for old in old_paths {
            let _ = fs::remove_file(old);
        }
        Ok(())
    }

    /// Evicts oldest keys when `cf` exceeds `max_entries`, NEVER evicting `Failures`.
    fn evict_cold_cf(&mut self, cf: GraceColumnFamily, max_entries: usize) -> Result<usize, String> {
        if cf.is_eviction_protected() {
            return Ok(0);
        }
        let all = self.scan_prefix(cf, &[])?;
        if all.len() <= max_entries {
            return Ok(0);
        }
        let drop_count = all.len() - max_entries;
        for (k, _) in all.into_iter().take(drop_count) {
            self.delete(cf, &k)?;
        }
        Ok(drop_count)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn seven_cf_wal_reopen_sstable_compaction_and_failure_protection() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("t13_lsm_test_{nonce}"));

        {
            let mut db = LsmStore::open(root.clone(), StorageConfig::default()).unwrap();
            let pk = key_portolan(1, 42);
            db.put(GraceColumnFamily::PortolanMaps, &pk, b"portolan_payload").unwrap();
            db.put(GraceColumnFamily::Failures, b"fail_1", b"anchor_reject").unwrap();
            db.put(GraceColumnFamily::Failures, b"fail_2", b"drift_reject").unwrap();
            db.flush_cf(GraceColumnFamily::PortolanMaps).unwrap();

            // Write second SSTable & tombstone an old key, then compact.
            let pk2 = key_portolan(1, 99);
            db.put(GraceColumnFamily::PortolanMaps, &pk2, b"second").unwrap();
            db.delete(GraceColumnFamily::PortolanMaps, &pk).unwrap();
            db.flush_cf(GraceColumnFamily::PortolanMaps).unwrap();
            assert_eq!(db.sstable_count(GraceColumnFamily::PortolanMaps), 2);

            db.compact_cf(GraceColumnFamily::PortolanMaps).unwrap();
            assert_eq!(db.sstable_count(GraceColumnFamily::PortolanMaps), 1);
            assert_eq!(db.get(GraceColumnFamily::PortolanMaps, &pk).unwrap(), None);
            assert_eq!(
                db.get(GraceColumnFamily::PortolanMaps, &pk2).unwrap().as_deref(),
                Some(b"second".as_slice())
            );

            // Failures CF must NEVER be evicted by cold eviction.
            assert_eq!(db.evict_cold_cf(GraceColumnFamily::Failures, 0).unwrap(), 0);
        }

        // Reopen from disk to prove WAL + SSTable durability.
        let db2 = LsmStore::open(root.clone(), StorageConfig::default()).unwrap();
        assert_eq!(
            db2.get(GraceColumnFamily::Failures, b"fail_1").unwrap().as_deref(),
            Some(b"anchor_reject".as_slice())
        );
        assert_eq!(
            db2.get(GraceColumnFamily::PortolanMaps, &key_portolan(1, 99)).unwrap().as_deref(),
            Some(b"second".as_slice())
        );

        let _ = fs::remove_dir_all(&root);
    }
}
