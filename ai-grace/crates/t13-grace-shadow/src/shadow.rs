//! Blue-Green CPU Shadow Brain, SLERP soft-merge (`gamma = 0.01`), and
//! deterministic `Xoshiro256**` Counterfactual Sleep Dreaming.

use t13_grace_algebra::{Bivector4D, GeometricAlgebraEngine, LieAlgebraRotorMap, Multivector4D, Rotor4D};
use t13_grace_core::ScopeLevel;
use t13_grace_memory::TieredMemoryPersistence;

use crate::firewall::{AnchorValidationFirewall, FirewallVerdict, ShadowUpdatePayload};

/// Deterministic `Xoshiro256**` PRNG matching T13NGE determinism policy.
#[derive(Clone, Debug)]
pub struct Xoshiro256StarStar {
    state: [u64; 4],
}

impl Xoshiro256StarStar {
    pub fn seed(seed: u64) -> Self {
        let mut z = seed;
        let mut next_splitmix = || {
            z = z.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut x = z;
            x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            x ^ (x >> 31)
        };
        Self {
            state: [
                next_splitmix(),
                next_splitmix(),
                next_splitmix(),
                next_splitmix(),
            ],
        }
    }

    pub fn next_u64(&mut self) -> u64 {
        let result = (self.state[1].wrapping_mul(5)).rotate_left(7).wrapping_mul(9);
        let t = self.state[1] << 17;
        self.state[2] ^= self.state[0];
        self.state[3] ^= self.state[1];
        self.state[1] ^= self.state[2];
        self.state[0] ^= self.state[3];
        self.state[2] ^= t;
        self.state[3] = self.state[3].rotate_left(45);
        result
    }

    /// Uniform float in `[-1.0, 1.0)`.
    pub fn next_signed_f32(&mut self) -> f32 {
        let u = ((self.next_u64() >> 40) as f32) / ((1u32 << 24) as f32);
        2.0 * u - 1.0
    }
}

pub trait ShadowOptimizationEngine {
    fn step_bivector_descent(&mut self, grad_b: &Bivector4D, learning_rate: f32) -> ShadowUpdatePayload;
    fn run_anchor_firewall(
        &self,
        payload: &ShadowUpdatePayload,
        firewall: &AnchorValidationFirewall,
        store: &mut dyn TieredMemoryPersistence,
    ) -> FirewallVerdict;
}

pub trait LiveManifoldMerger {
    fn stream_slerp_update(&mut self, payload: &ShadowUpdatePayload, gamma: f32) -> Result<(), String>;
}

/// Novel dream recombination produced by reactivating two older splats during sleep.
#[derive(Clone, Debug)]
pub struct DreamRecombination {
    pub splat_a: u64,
    pub splat_b: u64,
    pub proposed_rotor: Rotor4D,
    pub frequency_hz: f32,
}

pub struct ShadowBrain {
    pub live_rotor: Rotor4D,
    pub shadow_bivector: Bivector4D,
    rng: Xoshiro256StarStar,
}

impl ShadowBrain {
    pub fn new(seed: u64) -> Self {
        Self {
            live_rotor: Rotor4D::IDENTITY,
            shadow_bivector: Bivector4D::ZERO,
            rng: Xoshiro256StarStar::seed(seed),
        }
    }

    /// Counterfactual Sleep Dreaming: searches deterministic perturbations around
    /// the shadow bivector and returns the best candidate minimizing anchor drift.
    pub fn counterfactual_sleep_dream(
        &mut self,
        firewall: &AnchorValidationFirewall,
        iterations: usize,
        sigma: f32,
    ) -> Option<ShadowUpdatePayload> {
        let score_rotor = |r: &Rotor4D| -> f32 {
            firewall
                .anchors
                .iter()
                .map(|a| {
                    let mv = Multivector4D {
                        blades: a.input_bundle.multivector_channels,
                    };
                    mv.rotor_sandwich(r).l2_distance(&a.expected_attractor)
                })
                .sum()
        };

        let mut best_b = self.shadow_bivector;
        let mut best_r = Rotor4D::exp_map(&best_b);
        let mut best_loss = score_rotor(&best_r);

        for _ in 0..iterations {
            let mut cand = best_b;
            for c in &mut cand.components {
                *c += self.rng.next_signed_f32() * sigma;
            }
            let r = Rotor4D::exp_map(&cand);
            let loss = score_rotor(&r);
            if loss < best_loss {
                best_loss = loss;
                best_b = cand;
                best_r = r;
            }
        }

        self.shadow_bivector = best_b;
        Some(ShadowUpdatePayload {
            target_layer_id: 0,
            pack_id: "sleep-dream".into(),
            bivector_deltas: vec![best_b],
            updated_rotors: vec![best_r],
            proposed_metadata: "Counterfactual sleep dream update".into(),
            claimed_scope: ScopeLevel::Player,
        })
    }

    /// Sleep-Cycle Frequency-Sweep Recovery: systematically nudges the shadow bivector
    /// across all 6 `Cl(4,0)` blade axes at sweeping frequencies/amplitudes and optimizes
    /// recovery back onto canonical anchors, returning `(payload, recovery_loss)`.
    pub fn frequency_sweep_recovery_dream(
        &mut self,
        firewall: &AnchorValidationFirewall,
        sweep_steps: usize,
        max_amplitude: f32,
    ) -> (ShadowUpdatePayload, f32) {
        let score_rotor = |r: &Rotor4D| -> f32 {
            firewall
                .anchors
                .iter()
                .map(|a| {
                    let mv = Multivector4D {
                        blades: a.input_bundle.multivector_channels,
                    };
                    mv.rotor_sandwich(r).l2_distance(&a.expected_attractor)
                })
                .sum()
        };

        let steps = sweep_steps.max(1);
        let mut best_b = self.shadow_bivector;
        let mut best_r = Rotor4D::exp_map(&best_b);
        let mut best_loss = score_rotor(&best_r);

        for s in 0..steps {
            let phase = (s as f32) / (steps as f32);
            let axis = s % 6;
            let amp = max_amplitude * (1.0 - phase); // annealed sweep
            let mut nudged = best_b;
            nudged.components[axis] += amp * (std::f32::consts::TAU * (1.0 + 3.0 * phase)).sin();
            // Evaluate recovery back toward zero-drift anchor
            let r_n = Rotor4D::exp_map(&nudged);
            let loss_n = score_rotor(&r_n);
            if loss_n < best_loss {
                best_loss = loss_n;
                best_b = nudged;
                best_r = r_n;
            }
            // Pull back along opposite sign to train recovery
            let mut rec = nudged;
            rec.components[axis] -= amp * 0.5;
            let r_rec = Rotor4D::exp_map(&rec);
            let loss_rec = score_rotor(&r_rec);
            if loss_rec < best_loss {
                best_loss = loss_rec;
                best_b = rec;
                best_r = r_rec;
            }
        }

        self.shadow_bivector = best_b;
        (
            ShadowUpdatePayload {
                target_layer_id: 0,
                pack_id: "sleep-freq-sweep".into(),
                bivector_deltas: vec![best_b],
                updated_rotors: vec![best_r],
                proposed_metadata: "Sleep-cycle frequency-sweep recovery update".into(),
                claimed_scope: ScopeLevel::Player,
            },
            best_loss,
        )
    }

    /// Sleep-Cycle Random Old-Splat Reactivation: pairs older splat IDs using `Xoshiro256**`
    /// to propose novel dream inferences without overwriting canonical facts.
    pub fn random_splat_reactivation_dream(
        &mut self,
        old_splat_ids: &[u64],
        pair_count: usize,
    ) -> Vec<DreamRecombination> {
        if old_splat_ids.len() < 2 || pair_count == 0 {
            return Vec::new();
        }
        let n = old_splat_ids.len();
        let mut out = Vec::with_capacity(pair_count);
        for i in 0..pair_count {
            let a = (self.rng.next_u64() as usize) % n;
            let mut b = (self.rng.next_u64() as usize) % n;
            if b == a {
                b = (a + 1) % n;
            }
            let mut biv = Bivector4D::ZERO;
            for c in &mut biv.components {
                *c = self.rng.next_signed_f32() * 0.15;
            }
            out.push(DreamRecombination {
                splat_a: old_splat_ids[a],
                splat_b: old_splat_ids[b],
                proposed_rotor: Rotor4D::exp_map(&biv),
                frequency_hz: 1.0 + (i as f32) * 0.5,
            });
        }
        out
    }
}

impl ShadowOptimizationEngine for ShadowBrain {
    fn step_bivector_descent(&mut self, grad_b: &Bivector4D, learning_rate: f32) -> ShadowUpdatePayload {
        for i in 0..6 {
            self.shadow_bivector.components[i] -= learning_rate * grad_b.components[i];
        }
        let r_shadow = Rotor4D::exp_map(&self.shadow_bivector);
        ShadowUpdatePayload {
            target_layer_id: 0,
            pack_id: "shadow-step".into(),
            bivector_deltas: vec![self.shadow_bivector],
            updated_rotors: vec![r_shadow],
            proposed_metadata: "Validated shadow bivector update".into(),
            claimed_scope: ScopeLevel::Player,
        }
    }

    fn run_anchor_firewall(
        &self,
        payload: &ShadowUpdatePayload,
        firewall: &AnchorValidationFirewall,
        store: &mut dyn TieredMemoryPersistence,
    ) -> FirewallVerdict {
        firewall.validate(payload, store)
    }
}

impl LiveManifoldMerger for ShadowBrain {
    fn stream_slerp_update(&mut self, payload: &ShadowUpdatePayload, gamma: f32) -> Result<(), String> {
        let Some(target) = payload.updated_rotors.first() else {
            return Err("Missing target rotor".into());
        };
        self.live_rotor = Rotor4D::slerp(&self.live_rotor, target, gamma.clamp(0.0, 1.0));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use t13_grace_core::GelePacket;
    use t13_grace_memory::LocalTieredStore;

    #[test]
    fn approved_shadow_update_slerp_merges_smoothly() {
        let mut brain = ShadowBrain::new(13);
        let mut input = GelePacket::default();
        input.multivector_channels[1] = 1.0;
        let expected = Multivector4D::vector(1.0, 0.0, 0.0, 0.0);
        let fw = AnchorValidationFirewall::new(vec![crate::firewall::AnchorTestCase {
            anchor_id: 1,
            input_bundle: input,
            expected_attractor: expected,
            max_drift_tolerance: 0.25,
            required_scope: ScopeLevel::Player,
        }]);
        let mut store = LocalTieredStore::in_memory();

        let payload = brain.step_bivector_descent(&Bivector4D::new(0.1, 0.0, 0.0, 0.0, 0.0, 0.0), 0.5);
        assert_eq!(brain.run_anchor_firewall(&payload, &fw, &mut store), FirewallVerdict::Approved);
        brain.stream_slerp_update(&payload, 0.01).unwrap();
        assert!((brain.live_rotor.norm() - 1.0).abs() < 1e-5);
        assert!(brain.live_rotor.dot(&Rotor4D::IDENTITY) > 0.999);
    }

    #[test]
    fn sleep_dreaming_reduces_anchor_loss() {
        let mut brain = ShadowBrain::new(99);
        brain.shadow_bivector = Bivector4D::new(0.4, 0.0, 0.0, 0.0, 0.0, 0.0);
        let mut input = GelePacket::default();
        input.multivector_channels[1] = 1.0;
        let fw = AnchorValidationFirewall::new(vec![crate::firewall::AnchorTestCase {
            anchor_id: 7,
            input_bundle: input,
            expected_attractor: Multivector4D::vector(1.0, 0.0, 0.0, 0.0),
            max_drift_tolerance: 1.0,
            required_scope: ScopeLevel::Player,
        }]);
        let before = Multivector4D { blades: input.multivector_channels }
            .rotor_sandwich(&Rotor4D::exp_map(&brain.shadow_bivector))
            .l2_distance(&fw.anchors[0].expected_attractor);
        let dreamed = brain.counterfactual_sleep_dream(&fw, 64, 0.08).unwrap();
        let after = Multivector4D { blades: input.multivector_channels }
            .rotor_sandwich(&dreamed.updated_rotors[0])
            .l2_distance(&fw.anchors[0].expected_attractor);
        assert!(after < before);
    }

    #[test]
    fn sleep_frequency_sweep_and_random_splat_reactivation() {
        let mut brain = ShadowBrain::new(2026);
        brain.shadow_bivector = Bivector4D::new(0.35, -0.2, 0.1, 0.0, 0.0, 0.0);
        let mut input = GelePacket::default();
        input.multivector_channels[1] = 1.0;
        let fw = AnchorValidationFirewall::new(vec![crate::firewall::AnchorTestCase {
            anchor_id: 9,
            input_bundle: input,
            expected_attractor: Multivector4D::vector(1.0, 0.0, 0.0, 0.0),
            max_drift_tolerance: 1.0,
            required_scope: ScopeLevel::Player,
        }]);
        let before = Multivector4D { blades: input.multivector_channels }
            .rotor_sandwich(&Rotor4D::exp_map(&brain.shadow_bivector))
            .l2_distance(&fw.anchors[0].expected_attractor);
        let (payload, after) = brain.frequency_sweep_recovery_dream(&fw, 36, 0.18);
        assert_eq!(payload.pack_id, "sleep-freq-sweep");
        assert!(after <= before);

        let dreams = brain.random_splat_reactivation_dream(&[10, 20, 30, 40, 50], 4);
        assert_eq!(dreams.len(), 4);
        for d in &dreams {
            assert_ne!(d.splat_a, d.splat_b);
            assert!((d.proposed_rotor.norm() - 1.0).abs() < 1e-4);
        }
    }
}
