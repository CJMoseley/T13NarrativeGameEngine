//! `Project-Phasm` Ghost Splats & Verisimilitude Calibration Matrix with
//! Accumulative Contradiction (weak aligned signals flag adjudication rather
//! than silently overwriting Referee-verified canon).

use std::collections::HashMap;

#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum SourceTrustTier {
    UnverifiedHypothesis = 0,
    NpcRumor = 1,
    SessionLog = 2,
    RefereeVerified = 3,
    CanonRules = 4,
}

impl SourceTrustTier {
    pub fn base_weight(self) -> f32 {
        match self {
            Self::UnverifiedHypothesis => 0.10,
            Self::NpcRumor => 0.25,
            Self::SessionLog => 0.60,
            Self::RefereeVerified => 0.90,
            Self::CanonRules => 1.00,
        }
    }
}

#[derive(Clone, Debug)]
pub struct GhostSplat {
    pub fact_key: String,
    pub canonical_claim: String,
    pub canonical_tier: SourceTrustTier,
    pub contradicting_claim: Option<String>,
    pub contradiction_weight: f32,
    pub flagged_for_referee: bool,
}

#[derive(Default)]
pub struct VerisimilitudeMatrix {
    entries: HashMap<String, GhostSplat>,
    pub escalation_threshold: f32,
}

impl VerisimilitudeMatrix {
    pub fn new(escalation_threshold: f32) -> Self {
        Self {
            entries: HashMap::new(),
            escalation_threshold,
        }
    }

    pub fn record_claim(&mut self, key: &str, claim: &str, tier: SourceTrustTier) {
        let entry = self.entries.entry(key.to_string()).or_insert_with(|| GhostSplat {
            fact_key: key.to_string(),
            canonical_claim: claim.to_string(),
            canonical_tier: tier,
            contradicting_claim: None,
            contradiction_weight: 0.0,
            flagged_for_referee: false,
        });

        if claim == entry.canonical_claim {
            if tier > entry.canonical_tier {
                entry.canonical_tier = tier;
            }
            return;
        }

        if tier >= entry.canonical_tier && tier >= SourceTrustTier::RefereeVerified {
            entry.canonical_claim = claim.to_string();
            entry.canonical_tier = tier;
            entry.contradicting_claim = None;
            entry.contradiction_weight = 0.0;
            entry.flagged_for_referee = false;
            return;
        }

        // Accumulative Contradiction: weak signals accumulate uncertainty weight.
        entry.contradicting_claim = Some(claim.to_string());
        entry.contradiction_weight += tier.base_weight();
        if entry.contradiction_weight >= self.escalation_threshold {
            entry.flagged_for_referee = true;
        }
    }

    pub fn get(&self, key: &str) -> Option<&GhostSplat> {
        self.entries.get(key)
    }
}

/// First-occurrence citation record ("where Grace first read what").
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FirstOccurrenceRecord {
    pub source_uri: String,
    pub line_or_chunk: String,
    pub turn_id: u64,
    pub timestamp_ms: u64,
}

/// Tracks the first-seen provenance citation for every concept/fact/neologism.
#[derive(Default)]
pub struct FirstOccurrenceLedger {
    records: HashMap<String, FirstOccurrenceRecord>,
}

impl FirstOccurrenceLedger {
    pub fn new() -> Self {
        Self::default()
    }

    /// Records the citation ONLY if `term_key` has never been seen before.
    pub fn record_if_first(&mut self, term_key: &str, rec: FirstOccurrenceRecord) -> bool {
        if self.records.contains_key(term_key) {
            return false;
        }
        self.records.insert(term_key.to_string(), rec);
        true
    }

    pub fn get(&self, term_key: &str) -> Option<&FirstOccurrenceRecord> {
        self.records.get(term_key)
    }

    pub fn len(&self) -> usize {
        self.records.len()
    }

    pub fn is_empty(&self) -> bool {
        self.records.is_empty()
    }
}

/// Original `Project-Phasm` Authority Atlas with bootstrap domain priors and
/// recursive source self-vetting (`trust` shifts gently toward observed accuracy).
#[derive(Default)]
pub struct AuthorityAtlas {
    sources: HashMap<String, f32>,
}

impl AuthorityAtlas {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn trust_for(&mut self, source_uri: &str) -> f32 {
        if let Some(&t) = self.sources.get(source_uri) {
            return t;
        }
        let lower = source_uri.to_ascii_lowercase();
        let prior = if lower.contains("docs/rules") || lower.contains("canon") {
            0.95
        } else if lower.contains("docs/architecture") || lower.contains("crates/") || lower.contains("src/") {
            0.85
        } else if lower.contains("novel") || lower.contains("paradox") || lower.contains("ironmaster") {
            0.70
        } else if lower.contains("chat") || lower.contains("rumor") {
            0.30
        } else {
            0.50
        };
        self.sources.insert(source_uri.to_string(), prior);
        prior
    }

    /// Recursively updates a source's authority via exponential moving average.
    pub fn update_source_authority(&mut self, source_uri: &str, observed_accuracy: f32, lr: f32) -> f32 {
        let cur = self.trust_for(source_uri);
        let alpha = lr.clamp(0.01, 0.50);
        let updated = (cur * (1.0 - alpha) + observed_accuracy.clamp(0.0, 1.0) * alpha).clamp(0.05, 0.99);
        self.sources.insert(source_uri.to_string(), updated);
        updated
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accumulative_contradiction_flags_without_overwriting_canon() {
        let mut vm = VerisimilitudeMatrix::new(0.6);
        vm.record_claim("port_status", "Open", SourceTrustTier::RefereeVerified);
        vm.record_claim("port_status", "Blockaded", SourceTrustTier::NpcRumor);
        assert!(!vm.get("port_status").unwrap().flagged_for_referee);
        vm.record_claim("port_status", "Blockaded", SourceTrustTier::NpcRumor);
        vm.record_claim("port_status", "Blockaded", SourceTrustTier::NpcRumor);
        let entry = vm.get("port_status").unwrap();
        assert_eq!(entry.canonical_claim, "Open");
        assert!(entry.flagged_for_referee);
    }
}
