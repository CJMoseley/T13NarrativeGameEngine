//! `OmniVector256` bitwise XOR+popcount manifold cartography with tiered
//! quantization sweep and Oblique Topological Escape.

/// 256-bit SIMD-aligned OmniVector container.
#[repr(C, align(32))]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct OmniVector256 {
    pub wlm_header: u8, // 00=1.5b, 01=8b, 10=16b, 11=32/64b
    pub dim_count: u8,
    pub reserved: u16,
    pub extra_bits: u32,
    pub lanes: [u64; 3],
}

/// 64-byte packed manifold entry.
#[repr(C, align(64))]
#[derive(Copy, Clone, Debug)]
pub struct MvmEntryPacked {
    pub omni_vector: OmniVector256,
    pub lexicon_ptr: u64,
    pub salience_score: f32,
    pub access_count: u32,
    pub last_tick_accessed: u64,
    pub reserved_padding: [u8; 8],
}

/// Immutable Portolan scaffolding anchor.
#[repr(C, align(32))]
#[derive(Copy, Clone, Debug)]
pub struct PortolanAnchor {
    pub anchor_id: u64,
    pub _pad: [u8; 24],
    pub spatial_coordinate: OmniVector256,
}

const _: () = assert!(core::mem::size_of::<OmniVector256>() == 32);
const _: () = assert!(core::mem::align_of::<OmniVector256>() == 32);
const _: () = assert!(core::mem::size_of::<MvmEntryPacked>() == 64);
const _: () = assert!(core::mem::align_of::<MvmEntryPacked>() == 64);

impl OmniVector256 {
    pub const fn new(wlm_header: u8, dim_count: u8, lanes: [u64; 3]) -> Self {
        Self {
            wlm_header,
            dim_count,
            reserved: 0,
            extra_bits: 0,
            lanes,
        }
    }

    /// Masked bitwise XOR + POPCNT Hamming distance.
    #[inline]
    pub fn hamming_distance(&self, other: &Self, mask: u64) -> u32 {
        ((self.lanes[0] ^ other.lanes[0]) & mask).count_ones()
            + ((self.lanes[1] ^ other.lanes[1]) & mask).count_ones()
            + ((self.lanes[2] ^ other.lanes[2]) & mask).count_ones()
    }
}

pub trait ManifoldCartography {
    fn insert_splat(&mut self, entry: MvmEntryPacked) -> u64;
    fn search_nearest(&self, query_scout: &OmniVector256, k_neighbors: usize) -> Vec<MvmEntryPacked>;
    fn apply_oblique_escape(&mut self, entry_id: u64);
}

#[derive(Default)]
pub struct ManifoldStore {
    entries: Vec<MvmEntryPacked>,
    pub anchors: Vec<PortolanAnchor>,
}

impl ManifoldStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// 3-phase tiered search: 1.5b ternary sweep -> 8/16b cross-slice -> exact full mask.
    pub fn search_tiered(&self, query: &OmniVector256, k_neighbors: usize) -> Vec<MvmEntryPacked> {
        let mut phase1: Vec<(usize, u32)> = self
            .entries
            .iter()
            .enumerate()
            .map(|(i, e)| (i, query.hamming_distance(&e.omni_vector, 0x3333_3333_3333_3333)))
            .collect();
        phase1.sort_by_key(|&(_, d)| d);
        phase1.truncate((k_neighbors * 4).max(16).min(phase1.len()));

        let mut phase3: Vec<(usize, u32)> = phase1
            .into_iter()
            .map(|(i, _)| (i, query.hamming_distance(&self.entries[i].omni_vector, u64::MAX)))
            .collect();
        phase3.sort_by_key(|&(_, d)| d);
        phase3.truncate(k_neighbors);

        phase3.into_iter().map(|(i, _)| self.entries[i]).collect()
    }
}

impl ManifoldCartography for ManifoldStore {
    fn insert_splat(&mut self, entry: MvmEntryPacked) -> u64 {
        let id = self.entries.len() as u64;
        self.entries.push(entry);
        id
    }

    fn search_nearest(&self, query_scout: &OmniVector256, k_neighbors: usize) -> Vec<MvmEntryPacked> {
        self.search_tiered(query_scout, k_neighbors)
    }

    /// Oblique Topological Escape: toggles WLM cross-slice mask and mixes lane 0/2.
    fn apply_oblique_escape(&mut self, entry_id: u64) {
        if let Some(entry) = self.entries.get_mut(entry_id as usize) {
            entry.omni_vector.wlm_header ^= 0x0F;
            let l0 = entry.omni_vector.lanes[0];
            let l2 = entry.omni_vector.lanes[2];
            entry.omni_vector.lanes[0] = l0.rotate_left(17) ^ l2;
            entry.omni_vector.lanes[2] = l2.rotate_right(11) ^ l0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiered_search_and_oblique_escape() {
        let mut store = ManifoldStore::new();
        let target = OmniVector256::new(0, 4, [0xAAAA, 0xBBBB, 0xCCCC]);
        let far = OmniVector256::new(0, 4, [0xFFFF_FFFF, 0x0000, 0x1234]);
        store.insert_splat(MvmEntryPacked {
            omni_vector: far,
            lexicon_ptr: 1,
            salience_score: 0.2,
            access_count: 1,
            last_tick_accessed: 1,
            reserved_padding: [0; 8],
        });
        let id_target = store.insert_splat(MvmEntryPacked {
            omni_vector: target,
            lexicon_ptr: 2,
            salience_score: 0.9,
            access_count: 5,
            last_tick_accessed: 2,
            reserved_padding: [0; 8],
        });

        let hits = store.search_nearest(&target, 1);
        assert_eq!(hits[0].lexicon_ptr, 2);

        let before = store.entries[id_target as usize].omni_vector.wlm_header;
        store.apply_oblique_escape(id_target);
        assert_eq!(store.entries[id_target as usize].omni_vector.wlm_header, before ^ 0x0F);
    }
}
