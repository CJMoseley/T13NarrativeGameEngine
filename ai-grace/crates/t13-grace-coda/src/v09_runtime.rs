//! Grace v0.9 runtime primitives: APIS-4D nucleotide genome DSL, P-Code
//! trophic routing, METIS deterministic anchoring, NACTE entropy-gated bypass,
//! MTM state rollback with perturbation redirect, and uncertainty-triggered
//! expert spawning + 64D cold-archive fingerprinting.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NucleotideGene {
    U,
    D,
    L,
    ABase,
    AGqa,
    AMla,
    NRms,
    S,
    B,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ExpertGenomeSpec {
    pub genes: Vec<NucleotideGene>,
}

impl ExpertGenomeSpec {
    /// Enforces the APIS-4D strict 4D GELE `U/D` equilibrium contract.
    pub fn validate_ud_balance(&self) -> bool {
        let u_count = self.genes.iter().filter(|&&g| g == NucleotideGene::U).count();
        let d_count = self.genes.iter().filter(|&&g| g == NucleotideGene::D).count();
        u_count == d_count
    }

    /// Compact 12-float P-Code vector: `[dim_tag, balance_tau, 9 gene freqs, len_norm]`.
    pub fn pcode_vector(&self, dim_tag: f32, balance_tau: f32) -> [f32; 12] {
        let mut out = [0.0_f32; 12];
        out[0] = dim_tag;
        out[1] = balance_tau;
        let denom = self.genes.len().max(1) as f32;
        for &g in &self.genes {
            let idx = match g {
                NucleotideGene::U => 2,
                NucleotideGene::D => 3,
                NucleotideGene::L => 4,
                NucleotideGene::ABase => 5,
                NucleotideGene::AGqa => 6,
                NucleotideGene::AMla => 7,
                NucleotideGene::NRms => 8,
                NucleotideGene::S => 9,
                NucleotideGene::B => 10,
            };
            out[idx] += 1.0 / denom;
        }
        out[11] = (self.genes.len() as f32 / 16.0).min(1.0);
        out
    }
}

/// Inner-product trophic resonance softmax over expert affinity vectors.
pub fn trophic_resonance_softmax(pcode: &[f32], expert_affinities: &[Vec<f32>]) -> Vec<f32> {
    if expert_affinities.is_empty() {
        return Vec::new();
    }
    let scale = (pcode.len().max(1) as f32).sqrt();
    let scores: Vec<f32> = expert_affinities
        .iter()
        .map(|aff| {
            let dot: f32 = pcode.iter().zip(aff.iter()).map(|(a, b)| a * b).sum();
            dot / scale
        })
        .collect();
    let max_s = scores.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    let exps: Vec<f32> = scores.iter().map(|s| (s - max_s).exp()).collect();
    let sum: f32 = exps.iter().sum::<f32>().max(1e-8);
    exps.into_iter().map(|e| e / sum).collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeterministicAnchorKind {
    Unconstrained,
    JsonObject,
    T13SheetSlot,
    DiegeticMasked,
}

/// Applies hard deterministic logit masks for structured schemas, T13 sheet
/// slots (forbids `/`), and diegetic prose (forbids non-diegetic jargon).
pub fn apply_deterministic_anchor_mask(
    logits: &mut [f32],
    vocab_tokens: &[String],
    anchor: DeterministicAnchorKind,
) {
    if anchor == DeterministicAnchorKind::Unconstrained {
        return;
    }
    let jargon = ["T13", "HP", "XP", "Boon"];
    for (logit, tok) in logits.iter_mut().zip(vocab_tokens.iter()) {
        match anchor {
            DeterministicAnchorKind::Unconstrained => {}
            DeterministicAnchorKind::T13SheetSlot => {
                if tok.contains('/') {
                    *logit = f32::NEG_INFINITY;
                }
            }
            DeterministicAnchorKind::DiegeticMasked => {
                let trimmed = tok.trim();
                if jargon.iter().any(|&j| trimmed.eq_ignore_ascii_case(j)) {
                    *logit = f32::NEG_INFINITY;
                }
            }
            DeterministicAnchorKind::JsonObject => {
                if tok.contains("```") {
                    *logit = f32::NEG_INFINITY;
                }
            }
        }
    }
}

/// Shannon entropy (in nats) of a logit distribution.
pub fn token_entropy_nats(logits: &[f32]) -> f32 {
    if logits.is_empty() {
        return 0.0;
    }
    let max_l = logits.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    if !max_l.is_finite() {
        return 0.0;
    }
    let exps: Vec<f32> = logits.iter().map(|&l| (l - max_l).exp()).collect();
    let sum: f32 = exps.iter().sum::<f32>().max(1e-12);
    let mut h = 0.0_f32;
    for e in exps {
        let p = e / sum;
        if p > 1e-12 {
            h -= p * p.ln();
        }
    }
    h
}

pub fn should_bypass_deep_upthink(entropy_nats: f32, threshold: f32) -> bool {
    entropy_nats < threshold
}

#[derive(Debug, Clone, PartialEq)]
pub struct MtmRollbackCheckpoint {
    pub step_idx: usize,
    pub hidden_state: Vec<f32>,
    pub entropy_nats: f32,
}

/// Restores a medium-term checkpoint and injects deterministic seeded
/// perturbation noise to redirect reasoning away from a stall.
pub fn rollback_and_perturb(ckpt: &MtmRollbackCheckpoint, seed: u64, sigma: f32) -> Vec<f32> {
    let mut state = seed.wrapping_add(0x9E37_79B9_7F4A_7C15);
    ckpt.hidden_state
        .iter()
        .map(|&v| {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let u = ((state >> 33) as f32) / (u32::MAX as f32 / 2.0) - 0.5;
            v + sigma * (u * 2.0)
        })
        .collect()
}

/// Returns `true` when loss spikes past `spike_ratio * ema_loss` and pool has capacity.
pub fn should_spawn_on_uncertainty(
    loss: f32,
    ema_loss: f32,
    spike_ratio: f32,
    active_count: usize,
    max_active: usize,
) -> bool {
    active_count < max_active && ema_loss > 0.0 && loss > ema_loss * spike_ratio
}

/// Computes a unit-normalized 64D activation fingerprint from arbitrary expert weights.
pub fn compute_expert_fingerprint_64d(weights: &[f32]) -> [f32; 64] {
    let mut fp = [0.0_f32; 64];
    for (i, &w) in weights.iter().enumerate() {
        fp[i % 64] += w;
    }
    let norm = fp.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 1e-8 {
        for v in &mut fp {
            *v /= norm;
        }
    }
    fp
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn genome_balance_and_trophic_routing() {
        let balanced = ExpertGenomeSpec {
            genes: vec![
                NucleotideGene::NRms,
                NucleotideGene::U,
                NucleotideGene::U,
                NucleotideGene::D,
                NucleotideGene::D,
                NucleotideGene::AMla,
                NucleotideGene::S,
                NucleotideGene::B,
            ],
        };
        assert!(balanced.validate_ud_balance());
        let pcode = balanced.pcode_vector(1.0, 0.0);
        let probs = trophic_resonance_softmax(&pcode, &[pcode.to_vec(), vec![0.0; 12]]);
        assert!(probs[0] > probs[1]);
        assert!(((probs[0] + probs[1]) - 1.0).abs() < 1e-5);

        let unbalanced = ExpertGenomeSpec {
            genes: vec![NucleotideGene::U, NucleotideGene::U, NucleotideGene::D],
        };
        assert!(!unbalanced.validate_ud_balance());
    }

    #[test]
    fn deterministic_anchors_mask_expected_tokens() {
        let vocab = vec!["sword".into(), "scent/smell".into(), "T13".into(), "HP".into()];
        let mut sheet_logits = vec![1.0, 2.0, 1.5, 0.5];
        apply_deterministic_anchor_mask(&mut sheet_logits, &vocab, DeterministicAnchorKind::T13SheetSlot);
        assert!(sheet_logits[1].is_infinite() && sheet_logits[1].is_sign_negative());
        assert!(sheet_logits[0].is_finite());

        let mut diegetic_logits = vec![1.0, 1.0, 3.0, 2.0];
        apply_deterministic_anchor_mask(&mut diegetic_logits, &vocab, DeterministicAnchorKind::DiegeticMasked);
        assert!(diegetic_logits[2].is_infinite() && diegetic_logits[3].is_infinite());
        assert!(diegetic_logits[0].is_finite());
    }

    #[test]
    fn entropy_bypass_rollback_and_spawning() {
        assert!(should_bypass_deep_upthink(token_entropy_nats(&[10.0, 0.0, 0.0]), 0.5));
        assert!(!should_bypass_deep_upthink(token_entropy_nats(&[1.0, 1.0, 1.0, 1.0]), 0.5));

        let ckpt = MtmRollbackCheckpoint {
            step_idx: 12,
            hidden_state: vec![0.1, -0.2, 0.3, 0.4],
            entropy_nats: 2.1,
        };
        let pert = rollback_and_perturb(&ckpt, 42, 0.05);
        assert_eq!(pert.len(), ckpt.hidden_state.len());
        assert!((pert[0] - ckpt.hidden_state[0]).abs() > 0.0);

        assert!(should_spawn_on_uncertainty(5.0, 3.0, 1.35, 4, 32));
        assert!(!should_spawn_on_uncertainty(3.5, 3.0, 1.35, 4, 32));
        assert!(!should_spawn_on_uncertainty(5.0, 3.0, 1.35, 32, 32));

        let fp = compute_expert_fingerprint_64d(&(0..256).map(|i| i as f32 * 0.01).collect::<Vec<_>>());
        let norm: f32 = fp.iter().map(|v| v * v).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-4);
    }
}
