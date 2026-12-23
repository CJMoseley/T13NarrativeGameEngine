//! Tiered 4-column-family episodic persistence (`cf_failures`, `cf_successes`,
//! `cf_evicted_cold`, `cf_telemetry_snapshots`).
//!
//! Uses a pure-Rust in-memory + optional durable file-backed log so the workspace
//! builds with zero external C++ / RocksDB dependencies.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ColumnFamily {
    /// High-salience misses & Anchor Firewall rejections (protected from eviction).
    Failures,
    /// Verified attractor paths promoted to long-term memory.
    Successes,
    /// Routine LFU evictions.
    EvictedCold,
    /// Forensic state checkpoints.
    TelemetrySnapshots,
}

pub trait TieredMemoryPersistence {
    fn persist_failure_snapshot(&mut self, payload: &[u8]) -> Result<(), String>;
    fn persist_success(&mut self, payload: &[u8]) -> Result<(), String>;
    fn replay_failures(&self, limit: usize) -> Vec<Vec<u8>>;
    fn evict_cold_lfu(&mut self, memory_budget_bytes: usize);
}

#[derive(Default)]
pub struct LocalTieredStore {
    root_dir: Option<PathBuf>,
    failures: Vec<Vec<u8>>,
    successes: Vec<Vec<u8>>,
    evicted_cold: Vec<Vec<u8>>,
    telemetry: Vec<Vec<u8>>,
}

impl LocalTieredStore {
    pub fn in_memory() -> Self {
        Self::default()
    }

    pub fn with_dir(dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all failed: {e}"))?;
        Ok(Self {
            root_dir: Some(dir),
            ..Self::default()
        })
    }

    pub fn failure_count(&self) -> usize {
        self.failures.len()
    }

    pub fn success_count(&self) -> usize {
        self.successes.len()
    }

    pub fn total_bytes(&self) -> usize {
        let sum = |v: &Vec<Vec<u8>>| v.iter().map(Vec::len).sum::<usize>();
        sum(&self.failures) + sum(&self.successes) + sum(&self.evicted_cold) + sum(&self.telemetry)
    }

    fn append_disk(&self, cf_name: &str, payload: &[u8]) -> Result<(), String> {
        let Some(ref dir) = self.root_dir else {
            return Ok(());
        };
        let path = dir.join(format!("{cf_name}.log"));
        let mut f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .map_err(|e| format!("open {path:?} failed: {e}"))?;
        let len = payload.len() as u32;
        f.write_all(&len.to_le_bytes())
            .and_then(|_| f.write_all(payload))
            .map_err(|e| format!("write {path:?} failed: {e}"))
    }
}

impl TieredMemoryPersistence for LocalTieredStore {
    fn persist_failure_snapshot(&mut self, payload: &[u8]) -> Result<(), String> {
        self.append_disk("cf_failures", payload)?;
        self.failures.push(payload.to_vec());
        Ok(())
    }

    fn persist_success(&mut self, payload: &[u8]) -> Result<(), String> {
        self.append_disk("cf_successes", payload)?;
        self.successes.push(payload.to_vec());
        Ok(())
    }

    fn replay_failures(&self, limit: usize) -> Vec<Vec<u8>> {
        self.failures.iter().take(limit).cloned().collect()
    }

    /// Evicts cold/telemetry entries first, NEVER evicting `cf_failures`.
    fn evict_cold_lfu(&mut self, memory_budget_bytes: usize) {
        while self.total_bytes() > memory_budget_bytes && !self.evicted_cold.is_empty() {
            self.evicted_cold.remove(0);
        }
        while self.total_bytes() > memory_budget_bytes && !self.telemetry.is_empty() {
            self.telemetry.remove(0);
        }
        while self.total_bytes() > memory_budget_bytes && !self.successes.is_empty() {
            let cold = self.successes.remove(0);
            self.evicted_cold.push(cold);
            if self.evicted_cold.len() > 1 {
                self.evicted_cold.remove(0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failures_are_protected_from_cold_eviction() {
        let mut store = LocalTieredStore::in_memory();
        store.persist_failure_snapshot(b"anchor_reject").unwrap();
        for i in 0..10u8 {
            store.persist_success(&vec![i; 16]).unwrap();
        }
        store.evict_cold_lfu(32);
        assert_eq!(store.failure_count(), 1);
        assert_eq!(store.replay_failures(1)[0], b"anchor_reject");
    }
}
