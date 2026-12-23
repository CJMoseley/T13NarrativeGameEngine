//! `Project-Krait` Familiarizer: 4-head multi-head hashed Engram index with
//! Authoritative Rule Learning (**0.95 confidence** for canonical T13 rulebooks).

use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
pub struct EngramRecord {
    pub key: String,
    pub payload: String,
    pub confidence: f32,
    pub is_authoritative_rule: bool,
}

/// 4-head hashed Engram table minimizing collision false positives.
#[derive(Default)]
pub struct FamiliarizerIndex {
    buckets: [HashMap<u64, EngramRecord>; 4],
}

fn fnv1a_seeded(data: &[u8], seed: u64) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64 ^ seed;
    for &b in data {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

const SEEDS: [u64; 4] = [
    0x9e37_79b9_7f4a_7c15,
    0xbf58_476d_1ce4_e5b9,
    0x94d0_49bb_1331_11eb,
    0xd6e8_feb8_6659_fd93,
];

impl FamiliarizerIndex {
    pub fn new() -> Self {
        Self::default()
    }

    /// Ingests an Engram; source paths containing `"rule"` or `"manual"` receive
    /// authoritative confidence (`0.95`).
    pub fn ingest(&mut self, source_name: &str, key: &str, payload: &str, base_confidence: f32) {
        let lower = source_name.to_ascii_lowercase();
        let is_authoritative_rule = lower.contains("rule") || lower.contains("manual");
        let confidence = if is_authoritative_rule {
            0.95_f32.max(base_confidence)
        } else {
            base_confidence.clamp(0.0, 0.90)
        };
        let record = EngramRecord {
            key: key.to_string(),
            payload: payload.to_string(),
            confidence,
            is_authoritative_rule,
        };
        for (head, &seed) in SEEDS.iter().enumerate() {
            let h = fnv1a_seeded(key.as_bytes(), seed);
            let slot = &mut self.buckets[head];
            let replace = slot
                .get(&h)
                .map(|old| confidence >= old.confidence)
                .unwrap_or(true);
            if replace {
                slot.insert(h, record.clone());
            }
        }
    }

    /// Returns the matching Engram only if supported by at least 2 hash heads.
    pub fn lookup(&self, key: &str) -> Option<&EngramRecord> {
        let mut best: Option<&EngramRecord> = None;
        let mut matches = 0u32;
        for (head, &seed) in SEEDS.iter().enumerate() {
            let h = fnv1a_seeded(key.as_bytes(), seed);
            if let Some(rec) = self.buckets[head].get(&h) {
                if rec.key == key {
                    matches += 1;
                    if best.map(|b| rec.confidence > b.confidence).unwrap_or(true) {
                        best = Some(rec);
                    }
                }
            }
        }
        (matches >= 2).then_some(best).flatten()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authoritative_rule_overrides_casual_dialogue() {
        let mut idx = FamiliarizerIndex::new();
        idx.ingest("session_chat.log", "sway_cost", "Costs 2 Chi", 0.4);
        idx.ingest("docs/rules/Sway.md", "sway_cost", "Canonical Sway rules", 0.5);
        let rec = idx.lookup("sway_cost").unwrap();
        assert!(rec.is_authoritative_rule);
        assert!((rec.confidence - 0.95).abs() < 1e-6);
        assert_eq!(rec.payload, "Canonical Sway rules");
    }
}
