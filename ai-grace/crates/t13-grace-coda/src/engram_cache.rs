//! Versioned Rebuildable SSM Engram Cache (`SPEC_13 §9`).
//!
//! Keys `(fnv1a(prefix_tokens), ckpt_crc32, atlas_rev)` -> cached Portolan SSM state
//! so repeated T13 rule headers and system prompts skip redundant prefill while
//! invalidating automatically whenever the checkpoint or Portolan Atlas changes.

use std::collections::HashMap;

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

#[derive(Clone, Debug)]
pub struct CachedSsmState {
    pub ssm_state: Vec<f32>,
    pub portolan_states: Vec<f32>,
    pub meta_states: Vec<f32>,
    pub meta_states_med: Vec<f32>,
    pub position: usize,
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

        cache.insert(
            k1,
            CachedSsmState {
                ssm_state: vec![1.0, 2.0],
                portolan_states: vec![0.5],
                meta_states: vec![0.2],
                meta_states_med: vec![0.1],
                position: 4,
            },
        );
        assert!(cache.get(&k1).is_some());
        assert_eq!(cache.get(&k1).unwrap().position, 4);
        assert!(cache.get(&k_stale_ckpt).is_none());
        assert!(cache.get(&k_stale_atlas).is_none());
    }
}
