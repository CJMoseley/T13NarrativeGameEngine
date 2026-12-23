//! DNGE Dual-Mode Latency, Precision Continuum, and Homeostatic Tax governor.

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ExecutionMode {
    /// Low-latency deterministic Layer 0 / compressed sweep (<16 ms budget).
    Reflexive,
    /// High-fidelity async cognitive inference & hydration stalls.
    Cognitive,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum PrecisionTier {
    Ternary1_5Bit,
    Int4,
    Fp16,
    Bf16Shadow,
}

#[derive(Clone, Debug)]
pub struct HomeostaticGovernor {
    pub vram_budget_bytes: u64,
    pub active_vram_bytes: u64,
    pub base_tax_mu: f32,
    pub system_pressure: f32, // 0.0..=1.0 (from EnginePerformanceGovernor)
    pub surprise_threshold: f32,
}

impl Default for HomeostaticGovernor {
    fn default() -> Self {
        Self {
            vram_budget_bytes: 2 * 1024 * 1024 * 1024, // 2 GiB default cap
            active_vram_bytes: 0,
            base_tax_mu: 0.05,
            system_pressure: 0.0,
            surprise_threshold: 0.45,
        }
    }
}

impl HomeostaticGovernor {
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

    /// Homeostatic edge pruning rule: returns true if an edge should be pruned.
    pub fn should_prune_edge(&self, edge_salience: f32) -> bool {
        let pressure_multiplier = 1.0 + self.system_pressure * 2.0;
        edge_salience < self.base_tax_mu * pressure_multiplier
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn governor_switches_modes_and_prunes_under_pressure() {
        let mut gov = HomeostaticGovernor::default();
        assert_eq!(gov.select_mode(0.2), ExecutionMode::Reflexive);
        assert_eq!(gov.select_mode(0.7), ExecutionMode::Cognitive);

        gov.system_pressure = 0.9;
        assert_eq!(gov.select_mode(0.95), ExecutionMode::Reflexive);
        assert_eq!(gov.select_precision(ExecutionMode::Reflexive), PrecisionTier::Ternary1_5Bit);
        assert!(gov.should_prune_edge(0.1));
        assert!(!gov.should_prune_edge(0.3));
    }
}
