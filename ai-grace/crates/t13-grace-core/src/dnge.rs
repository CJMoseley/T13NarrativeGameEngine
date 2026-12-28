//! DNGE Dual-Mode Latency, canonical Precision Continuum (near=high, far=coarse),
//! bounded sigmoid Homeostatic Tax (`SPEC_06 §9.6`), fixed STDP plasticity rule,
//! and V3 4D slice-chaining `SliceCrossoverMeta` (`GELE_Spec.md`).

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ExecutionMode {
    /// Low-latency deterministic Layer 0 / compressed sweep (<16 ms budget, zero online weight mutation).
    Reflexive,
    /// High-fidelity async cognitive inference & localized BF16 hydration stalls.
    Cognitive,
}

/// Canonical Precision Continuum (resolving `SPEC_02` vs `SPEC_12 §6.3` inversion):
/// Near focus = high precision (`Tier0` BF16/FP32), far = coarse (`Tier4` Ternary).
#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum PrecisionTier {
    Bf16Shadow = 0,     // Near focus (d < 2.0): 16-bit BF16 / FP32 active learning
    Fp16OrFp8 = 1,      // Mid-near (2.0 <= d < 5.0): 16-bit / 8-bit boundary interp
    Int4 = 2,           // Mid-far (5.0 <= d < 10.0): 4-bit structured routing
    Int2 = 3,           // Dense static flow
    Ternary1_5Bit = 4,  // Far (d >= 10.0): 1.58-bit ternary compass / sparse path
}

impl PrecisionTier {
    /// Maps Minkowski distance `d_m` to observer-relative precision tier (near = high precision).
    #[inline]
    pub fn from_minkowski_distance(d_m: f64) -> Self {
        if d_m < 2.0 {
            Self::Bf16Shadow
        } else if d_m < 5.0 {
            Self::Fp16OrFp8
        } else if d_m < 10.0 {
            Self::Int4
        } else {
            Self::Ternary1_5Bit
        }
    }
}

/// V3 4D slice-chaining metadata (`GELE_Spec.md` Meta-KVQ, exact 32 bytes).
#[repr(C, align(8))]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct SliceCrossoverMeta {
    pub head_crossover_hash: u64, // Verifies overlap with slice k - 1
    pub tail_crossover_hash: u64, // Verifies overlap with slice k + 1
    pub entropy_score: f32,       // Topological entropy H_topo for Upthinking/Bloom trigger
    pub dim_start: u16,
    pub dim_end: u16,
    pub total_dims: u32,
    pub route_tag: u32,
}

const _: () = assert!(core::mem::size_of::<SliceCrossoverMeta>() == 32);

/// Fixed STDP synaptic weight update (fixes `SPEC_04 §4B` negative-dt sign bug).
/// `dt = t_post - t_pre`: causal (`dt > 0`) strengthens, anti-causal (`dt < 0`) decays properly as `|dt| -> inf`.
#[inline]
pub fn stdp_delta(dt: f32, a_plus: f32, a_minus: f32, tau_plus: f32, tau_minus: f32) -> f32 {
    if dt > 0.0 {
        a_plus * (-dt / tau_plus.max(1e-6)).exp()
    } else if dt < 0.0 {
        -a_minus * (-dt.abs() / tau_minus.max(1e-6)).exp()
    } else {
        0.0
    }
}

#[derive(Clone, Debug)]
pub struct HomeostaticGovernor {
    pub vram_budget_bytes: u64,
    pub vram_target_bytes: u64,
    pub vram_scale_bytes: u64,
    pub active_vram_bytes: u64,
    pub mu_min: f32,
    pub mu_max: f32,
    pub system_pressure: f32, // 0.0..=1.0 (from EnginePerformanceGovernor)
    pub surprise_threshold: f32,
}

impl Default for HomeostaticGovernor {
    fn default() -> Self {
        let budget = 2 * 1024 * 1024 * 1024u64; // 2 GiB default cap
        Self {
            vram_budget_bytes: budget,
            vram_target_bytes: (budget * 3) / 4,
            vram_scale_bytes: 256 * 1024 * 1024,
            active_vram_bytes: 0,
            mu_min: 0.01,
            mu_max: 0.25,
            system_pressure: 0.0,
            surprise_threshold: 0.45,
        }
    }
}

impl HomeostaticGovernor {
    /// Bounded sigmoid homeostatic tax (`SPEC_06 §9.6`), non-singular even at/beyond budget.
    pub fn current_tax_mu(&self) -> f32 {
        let diff = (self.active_vram_bytes as f64) - (self.vram_target_bytes as f64);
        let scale = (self.vram_scale_bytes.max(1)) as f64;
        let x = (diff / scale).clamp(-40.0, 40.0);
        let sig = (1.0 / (1.0 + (-x).exp())) as f32;
        let base = self.mu_min + (self.mu_max - self.mu_min) * sig;
        (base * (1.0 + self.system_pressure)).min(self.mu_max * 2.0)
    }

    /// Selects Reflexive vs Cognitive mode respecting `system_pressure` and surprise.
    pub fn select_mode(&self, local_surprise: f32) -> ExecutionMode {
        if self.system_pressure > 0.85 || self.active_vram_bytes >= self.vram_budget_bytes {
            return ExecutionMode::Reflexive;
        }
        if local_surprise >= self.surprise_threshold {
            ExecutionMode::Cognitive
        } else {
            ExecutionMode::Reflexive
        }
    }

    pub fn select_precision(&self, mode: ExecutionMode) -> PrecisionTier {
        match mode {
            ExecutionMode::Reflexive => {
                if self.system_pressure > 0.8 {
                    PrecisionTier::Ternary1_5Bit
                } else {
                    PrecisionTier::Int4
                }
            }
            ExecutionMode::Cognitive => PrecisionTier::Bf16Shadow,
        }
    }

    /// Homeostatic edge erosion/pruning check using bounded sigmoid tax.
    pub fn should_prune_edge(&self, edge_salience: f32) -> bool {
        edge_salience < self.current_tax_mu()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn governor_uses_bounded_sigmoid_and_near_high_precision() {
        let mut gov = HomeostaticGovernor::default();
        assert_eq!(gov.select_mode(0.2), ExecutionMode::Reflexive);
        assert_eq!(gov.select_mode(0.7), ExecutionMode::Cognitive);

        // Even at or beyond budget, sigmoid tax stays finite and bounded.
        gov.active_vram_bytes = gov.vram_budget_bytes * 2;
        gov.system_pressure = 0.9;
        let mu = gov.current_tax_mu();
        assert!(mu.is_finite() && mu <= gov.mu_max * 2.0 + 1e-6);
        assert_eq!(gov.select_mode(0.95), ExecutionMode::Reflexive);
        assert_eq!(gov.select_precision(ExecutionMode::Reflexive), PrecisionTier::Ternary1_5Bit);

        // Canonical distance mapping: near=BF16, far=Ternary
        assert_eq!(PrecisionTier::from_minkowski_distance(0.5), PrecisionTier::Bf16Shadow);
        assert_eq!(PrecisionTier::from_minkowski_distance(3.0), PrecisionTier::Fp16OrFp8);
        assert_eq!(PrecisionTier::from_minkowski_distance(7.5), PrecisionTier::Int4);
        assert_eq!(PrecisionTier::from_minkowski_distance(12.0), PrecisionTier::Ternary1_5Bit);
    }

    #[test]
    fn fixed_stdp_decays_properly_for_negative_dt() {
        let near_neg = stdp_delta(-1.0, 0.1, 0.1, 10.0, 10.0);
        let far_neg = stdp_delta(-100.0, 0.1, 0.1, 10.0, 10.0);
        assert!(near_neg < 0.0);
        assert!(far_neg.abs() < near_neg.abs());
        assert!(far_neg.is_finite());
    }
}
