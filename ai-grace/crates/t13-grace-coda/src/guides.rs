use std::collections::BTreeMap;

use t13_grace_algebra::{GeometricAlgebraEngine, Multivector4D, Rotor4D};
use t13_grace_core::ScopeLevel;

#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct GuideKey {
    pub task_signature: u64,
    pub checkpoint_crc32: u32,
    pub atlas_revision: u32,
    pub scope_level: u8,
    pub boundary_epoch: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct InferenceGuide {
    pub reference_state: Vec<f32>,
    pub bridge_rotor: Rotor4D,
    pub invariant_mask: Vec<bool>,
    pub precondition_mask: u64,
    pub solver_ref: String,
    pub confidence_floor: f32,
    pub created_epoch: u32,
    pub ttl_epochs: u32,
    pub hit_count: u64,
    pub false_accept_count: u64,
}

impl InferenceGuide {
    pub fn identity_for_reference(
        reference_state: Vec<f32>,
        solver_ref: impl Into<String>,
        created_epoch: u32,
        confidence_floor: f32,
        ttl_epochs: u32,
    ) -> Self {
        let len = reference_state.len();
        Self {
            reference_state,
            bridge_rotor: Rotor4D::IDENTITY,
            invariant_mask: vec![true; len],
            precondition_mask: 1,
            solver_ref: solver_ref.into(),
            confidence_floor,
            created_epoch,
            ttl_epochs,
            hit_count: 0,
            false_accept_count: 0,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct GuideVerification {
    pub applicable: bool,
    pub accepted: bool,
    pub escalated: bool,
    pub d_parallel: f32,
    pub d_perp: f32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GuideTelemetry {
    pub hits: u64,
    pub guide_misses: u64,
    pub false_accept_escalations: u64,
}

#[derive(Clone, Debug, Default)]
pub struct GuideIndex {
    guides: BTreeMap<GuideKey, InferenceGuide>,
    telemetry: GuideTelemetry,
}

impl GuideIndex {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn key(
        task_signature: u64,
        checkpoint_crc32: u32,
        atlas_revision: u32,
        scope: ScopeLevel,
        boundary_epoch: u32,
    ) -> GuideKey {
        GuideKey {
            task_signature,
            checkpoint_crc32,
            atlas_revision,
            scope_level: scope as u8,
            boundary_epoch,
        }
    }

    pub fn insert(&mut self, key: GuideKey, guide: InferenceGuide) {
        self.guides.insert(key, guide);
    }

    pub fn telemetry(&self) -> &GuideTelemetry {
        &self.telemetry
    }

    #[allow(clippy::too_many_arguments)]
    pub fn verify(
        &mut self,
        key: GuideKey,
        candidate_state: &[f32],
        current_epoch: u32,
        preconditions: u64,
        confidence: f32,
        theta_parallel: f32,
        theta_perp: f32,
    ) -> GuideVerification {
        let Some(guide) = self.guides.get_mut(&key) else {
            self.telemetry.guide_misses += 1;
            return GuideVerification {
                applicable: false,
                accepted: false,
                escalated: true,
                d_parallel: 1.0,
                d_perp: 1.0,
            };
        };
        let age = current_epoch.saturating_sub(guide.created_epoch);
        let applicable = age <= guide.ttl_epochs
            && (guide.precondition_mask & preconditions) == guide.precondition_mask
            && confidence >= guide.confidence_floor;
        if !applicable {
            self.telemetry.guide_misses += 1;
            return GuideVerification {
                applicable: false,
                accepted: false,
                escalated: true,
                d_parallel: 1.0,
                d_perp: 1.0,
            };
        }
        let candidate = bridge_project(candidate_state, &guide.bridge_rotor);
        let reference = bridge_project(&guide.reference_state, &guide.bridge_rotor);
        let norm_candidate = candidate.iter().map(|v| v * v).sum::<f32>().sqrt();
        let norm_reference = reference.iter().map(|v| v * v).sum::<f32>().sqrt();
        let dot = candidate
            .iter()
            .zip(reference.iter())
            .map(|(a, b)| a * b)
            .sum::<f32>();
        let d_parallel = 1.0 - dot / (norm_candidate * norm_reference + f32::EPSILON);
        let residual_sq = candidate
            .iter()
            .enumerate()
            .map(|(i, value)| {
                if guide.invariant_mask.get(i).copied().unwrap_or(true) {
                    0.0
                } else {
                    value * value
                }
            })
            .sum::<f32>();
        let d_perp = residual_sq.sqrt() / (norm_candidate + f32::EPSILON);
        let accepted = d_parallel <= theta_parallel && d_perp <= theta_perp;
        guide.hit_count += 1;
        self.telemetry.hits += 1;
        if !accepted {
            guide.false_accept_count += 1;
            self.telemetry.false_accept_escalations += 1;
        }
        GuideVerification {
            applicable: true,
            accepted,
            escalated: !accepted,
            d_parallel,
            d_perp,
        }
    }
}

fn bridge_project(state: &[f32], rotor: &Rotor4D) -> Vec<f32> {
    let mut projected = Vec::with_capacity(state.len());
    for chunk in state.chunks(16) {
        let mut blades = [0.0; 16];
        blades[..chunk.len()].copy_from_slice(chunk);
        projected.extend_from_slice(
            &Multivector4D { blades }.rotor_sandwich(rotor).blades[..chunk.len()],
        );
    }
    projected
}

pub fn task_signature(text: &str) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    for byte in text.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

#[cfg(test)]
mod tests {
    use super::*;

    fn guide() -> InferenceGuide {
        InferenceGuide {
            reference_state: vec![1.0; 16],
            bridge_rotor: Rotor4D::IDENTITY,
            invariant_mask: vec![true; 16],
            precondition_mask: 0b11,
            solver_ref: "full-solver".into(),
            confidence_floor: 0.8,
            created_epoch: 7,
            ttl_epochs: 2,
            hit_count: 0,
            false_accept_count: 0,
        }
    }

    #[test]
    fn guide_epoch_and_scope_are_part_of_exact_cache_key() {
        let mut index = GuideIndex::new();
        let key = GuideIndex::key(11, 22, 1, ScopeLevel::Player, 7);
        index.insert(key, guide());
        let stale = GuideIndex::key(11, 22, 1, ScopeLevel::Player, 8);
        assert!(
            !index
                .verify(stale, &[1.0; 16], 7, 0b11, 1.0, 0.1, 0.1)
                .applicable
        );
        let leaked = GuideIndex::key(11, 22, 1, ScopeLevel::Referee, 7);
        assert!(
            !index
                .verify(leaked, &[1.0; 16], 7, 0b11, 1.0, 0.1, 0.1)
                .applicable
        );
    }

    #[test]
    fn bridge_verifier_accepts_aligned_state_and_escalates_scope_leakage() {
        let mut index = GuideIndex::new();
        let key = GuideIndex::key(11, 22, 1, ScopeLevel::Player, 7);
        index.insert(key, guide());
        assert!(
            index
                .verify(key, &[1.0; 16], 7, 0b11, 1.0, 0.001, 0.001)
                .accepted
        );

        let mut leaky = guide();
        let mut mask = vec![true; 16];
        mask[15] = false;
        leaky.invariant_mask = mask;
        index.insert(key, leaky);
        let mut candidate = vec![1.0; 16];
        candidate[15] = 10.0;
        assert!(
            index
                .verify(key, &candidate, 7, 0b11, 1.0, 0.5, 0.1)
                .escalated
        );
    }

    #[test]
    fn guide_verification_never_mutates_reference_state() {
        let mut index = GuideIndex::new();
        let key = GuideIndex::key(11, 22, 1, ScopeLevel::Player, 7);
        let original = vec![1.0; 16];
        index.insert(
            key,
            InferenceGuide::identity_for_reference(
                original.clone(),
                "immutable-reference",
                7,
                0.0,
                8,
            ),
        );
        let _ = index.verify(key, &[2.0; 16], 7, 1, 1.0, 0.2, 0.2);
        assert_eq!(index.guides[&key].reference_state, original);
    }
}
