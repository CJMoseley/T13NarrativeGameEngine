//! METIS Bicameral Sleep Stability Gate and Nightmare Stall diagnostic records.

#[derive(Debug, Clone, PartialEq)]
pub struct NightmareStallCoord {
    pub cycle: u64,
    pub candidate_val_ce: f32,
    pub baseline_val_ce: f32,
    pub delta_ce: f32,
    pub portolan_coords_4d: [f32; 4],
    pub suggested_domain: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BicameralDecision {
    pub accepted: bool,
    pub nightmare: Option<NightmareStallCoord>,
}

#[derive(Debug, Clone, Copy)]
pub struct BicameralSleepGate {
    pub max_allowed_regression: f32,
}

impl Default for BicameralSleepGate {
    fn default() -> Self {
        Self {
            max_allowed_regression: 0.02,
        }
    }
}

impl BicameralSleepGate {
    pub fn evaluate_compaction(
        &self,
        cycle: u64,
        baseline_val_ce: f32,
        candidate_val_ce: f32,
        portolan_coords_4d: [f32; 4],
        domain: impl Into<String>,
    ) -> BicameralDecision {
        let delta_ce = candidate_val_ce - baseline_val_ce;
        if delta_ce <= self.max_allowed_regression {
            BicameralDecision {
                accepted: true,
                nightmare: None,
            }
        } else {
            BicameralDecision {
                accepted: false,
                nightmare: Some(NightmareStallCoord {
                    cycle,
                    candidate_val_ce,
                    baseline_val_ce,
                    delta_ce,
                    portolan_coords_4d,
                    suggested_domain: domain.into(),
                }),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bicameral_gate_accepts_stable_and_emits_nightmare_on_regression() {
        let gate = BicameralSleepGate::default();
        let ok = gate.evaluate_compaction(10, 3.50, 3.51, [0.5, 0.5, 0.5, 0.5], "t13_rules");
        assert!(ok.accepted);
        assert!(ok.nightmare.is_none());

        let bad = gate.evaluate_compaction(11, 3.50, 3.65, [0.2, 0.8, 0.1, 0.4], "rust_codegen");
        assert!(!bad.accepted);
        let nm = bad.nightmare.unwrap();
        assert_eq!(nm.cycle, 11);
        assert!((nm.delta_ce - 0.15).abs() < 1e-4);
        assert_eq!(nm.suggested_domain, "rust_codegen");
    }
}
