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
