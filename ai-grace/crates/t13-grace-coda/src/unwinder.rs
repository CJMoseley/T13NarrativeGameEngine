//! Clean sequential, race-free Stage 2a inference pipeline (`GraceInferenceEngine`):
//!
//! `token_id` -> `embed_proj` -> `CliffordBankSoA` (`[16][C]`)
//! -> Clifford RoPE (`SPEC_06 §4.2`)
//! -> `PortolanSplatAtlas` Metric Splat Lie-algebra rotor blend + Void repulsion (`scopes.json` enforced)
//! -> `num_layers` × (Reversible `Cl(4,0)` Rotors + Grade-Norm SiLU Gate)
//! -> Stage 2a Thoth / Mamba-3 $O(1)$ SSM Unwinder (`h_t = A*h_{t-1} + B*x_t`, `y_t = C*h_t + D*x_t`)
//! -> Dimension-matched `lm_head` logits (`SPEC_12 §12` fix)
//! -> Fail-closed `Nodens` standing-wave detector -> Deterministic seeded sampler.

use t13_grace_algebra::{Bivector4D, LieAlgebraRotorMap, Multivector4D, Rotor4D};
use t13_grace_core::ScopeLevel;
use t13_grace_kernels::{
    CliffordBankSoA, DirectorDecision, KanSplineStripe, KraitDirector, NodensStandingWaveDetector,
};
use t13_grace_memory::PortolanSplatAtlas;
use t13_grace_shadow::Xoshiro256StarStar;

use crate::checkpoint::GraceCheckpoint;

#[derive(Clone, Debug)]
pub struct StepOutput {
    pub logits: Vec<f32>,
    pub standing_wave_halted: bool,
    pub void_penalty: f32,
    pub director_decision: DirectorDecision,
}

#[derive(Clone, Debug)]
pub struct GenerationResult {
    pub tokens: Vec<u32>,
    pub halted_by_nodens: bool,
    pub max_void_penalty: f32,
}

pub struct GraceInferenceEngine {
    pub checkpoint: GraceCheckpoint,
    pub ssm_state: Vec<f32>,
    pub last_latent_y: Vec<f32>,
    pub position: usize,
    pub director: KraitDirector,
    pub nodens: NodensStandingWaveDetector,
    pub kan_stripe: KanSplineStripe,
    pub rng: Xoshiro256StarStar,
}

impl GraceInferenceEngine {
    pub fn new(checkpoint: GraceCheckpoint, seed: u64) -> Result<Self, String> {
        checkpoint.validate()?;
        let d = checkpoint.d_ssm as usize;
        Ok(Self {
            checkpoint,
            ssm_state: vec![0.0_f32; d],
            last_latent_y: vec![0.0_f32; d],
            position: 0,
            director: KraitDirector::default(),
            nodens: NodensStandingWaveDetector::default(), // default OFF per SPEC_12 §6.2
            kan_stripe: KanSplineStripe::new(-4.0, 4.0, 6, 1.0, 0.0),
            rng: Xoshiro256StarStar::seed(seed),
        })
    }

    pub fn reset_state(&mut self) {
        self.ssm_state.fill(0.0);
        self.last_latent_y.fill(0.0);
        self.position = 0;
        self.nodens.reset();
    }

    /// Executes one sequential, race-free forward step on `token_id`.
    pub fn step_token(
        &mut self,
        token_id: u32,
        atlas: Option<&PortolanSplatAtlas>,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
        system_pressure: f32,
    ) -> StepOutput {
        let v = self.checkpoint.vocab_size as usize;
        let c = self.checkpoint.num_channels as usize;
        let d = self.checkpoint.d_ssm as usize;
        let l = self.checkpoint.num_layers as usize;
        let tid = (token_id as usize) % v;

        // 1. Token embedding lookup -> pack into SoA [16][C] Clifford bank
        let emb_row = &self.checkpoint.embed_proj[tid * d..(tid + 1) * d];
        let mut bank = CliffordBankSoA::new(c);
        for (i, &val) in emb_row.iter().enumerate() {
            let ch = (i / 16) % c;
            let blade = i % 16;
            bank.lanes[blade][ch] += val;
        }

        // 2. Clifford RoPE at current sequence position
        bank.apply_clifford_rope(self.position, 10000.0);

        // 3. Optional Portolan Splat Atlas Metric rotor blend + Void repulsion
        let mut void_penalty = 0.0_f32;
        if let Some(portolan_atlas) = atlas {
            let (_, metric_rotor) =
                portolan_atlas.blend_metric_rotor(query_pos, viewer_scope, Bivector4D::ZERO);
            bank.apply_rotors_reversible(&[metric_rotor]);
            void_penalty = portolan_atlas.void_repulsion_penalty(query_pos);
        }

        // 4. Stacked reversible Cl(4,0) rotor layers + equivariant Grade-Norm SiLU gate
        let mut layer_rotors = Vec::with_capacity(c);
        for layer in 0..l {
            layer_rotors.clear();
            for ch in 0..c {
                let comps = self.checkpoint.layer_bivectors[layer * c + ch];
                let biv = Bivector4D {
                    components: comps,
                    _pad: [0.0; 2],
                };
                layer_rotors.push(Rotor4D::exp_map(&biv));
            }
            bank.apply_rotors_reversible(&layer_rotors);
            bank.apply_grade_norm_silu_gate(&self.checkpoint.grade_biases);

            // Optional V3 residual cross-channel Clifford mixing:
            // delta = U * silu(V * flat) / sqrt(mix_rank)
            let mr = self.checkpoint.mix_rank as usize;
            if mr > 0 && !self.checkpoint.layer_mix_u.is_empty() && !self.checkpoint.layer_mix_v.is_empty() {
                let mut tmp = vec![0.0_f32; d];
                for ch in 0..c {
                    let mv: Multivector4D = bank.get_mv(ch);
                    for blade in 0..16 {
                        let idx = (ch * 16 + blade) % d;
                        tmp[idx] += mv.blades[blade];
                    }
                }
                let v_base = layer * mr * d;
                let u_base = layer * d * mr;
                let mut hidden = vec![0.0_f32; mr];
                for k in 0..mr {
                    let v_row = &self.checkpoint.layer_mix_v[v_base + k * d..v_base + (k + 1) * d];
                    let mut dot = 0.0_f32;
                    for i in 0..d {
                        dot += v_row[i] * tmp[i];
                    }
                    let sig = 1.0 / (1.0 + (-dot).exp());
                    hidden[k] = dot * sig;
                }
                let inv_sqrt_r = 1.0 / (mr as f32).sqrt();
                for i in 0..d {
                    let u_row = &self.checkpoint.layer_mix_u[u_base + i * mr..u_base + (i + 1) * mr];
                    let mut delta = 0.0_f32;
                    for k in 0..mr {
                        delta += u_row[k] * hidden[k];
                    }
                    let ch = (i / 16) % c;
                    let blade = i % 16;
                    bank.lanes[blade][ch] += delta * inv_sqrt_r;
                }
            }
        }

        // 5. Collapse [16][C] SoA bank -> d_ssm vector `x_t`
        let mut x_t = vec![0.0_f32; d];
        for ch in 0..c {
            let mv: Multivector4D = bank.get_mv(ch);
            for blade in 0..16 {
                let idx = (ch * 16 + blade) % d;
                x_t[idx] += mv.blades[blade];
            }
        }
        // Apply KAN spline activation only when spline coefficients are active
        if self.kan_stripe.w_spline.abs() > 1e-6 {
            for val in &mut x_t {
                *val = self.kan_stripe.eval(*val);
            }
        }

        // Compute normalized energy proxy for KraitDirector telemetry
        let x_norm = x_t.iter().map(|v| v * v).sum::<f32>().sqrt();
        let entropy_proxy = (x_norm / (d as f32).sqrt()).clamp(0.0, 1.0);
        let director_decision = self.director.select_mode(entropy_proxy, system_pressure);

        // 6. Stage 2a O(1) SSM Unwinder recurrence: h_t = A * h_{t-1} + B * x_t; y_t = C * h_t + D * x_t
        //    (with optional V3 input-selective decay modulation `ssm_delta_w`)
        let mut y_t = vec![0.0_f32; d];
        let use_selective = !self.checkpoint.ssm_delta_w.is_empty();
        for i in 0..d {
            let a = if use_selective {
                let a_base = self.checkpoint.ssm_a[i].clamp(0.01, 0.99);
                let logit_a = (a_base / (1.0 - a_base)).ln();
                let z = logit_a + self.checkpoint.ssm_delta_w[i] * x_t[i];
                1.0 / (1.0 + (-z).exp())
            } else {
                self.checkpoint.ssm_a[i].clamp(-0.999, 0.999)
            };
            let h_new = a * self.ssm_state[i] + self.checkpoint.ssm_b[i] * x_t[i];
            self.ssm_state[i] = h_new;
            y_t[i] = self.checkpoint.ssm_c[i] * h_new + self.checkpoint.ssm_d[i] * x_t[i];
        }
        self.last_latent_y.copy_from_slice(&y_t);

        // 7. Dimension-matched DUCHESS un-embedding (lm_head: [V, d_ssm])
        let mut logits = vec![0.0_f32; v];
        let damp = 1.0 / (1.0 + void_penalty.max(0.0));
        for tok in 0..v {
            let row = &self.checkpoint.lm_head[tok * d..(tok + 1) * d];
            let mut dot = 0.0_f32;
            for i in 0..d {
                dot += y_t[i] * row[i];
            }
            logits[tok] = dot * damp;
        }

        // 8. Fail-closed Nodens standing-wave check
        let standing_wave_halted = self.nodens.observe(&self.ssm_state);
        self.position += 1;

        StepOutput {
            logits,
            standing_wave_halted,
            void_penalty,
            director_decision,
        }
    }

    /// Deterministic top-k / temperature sampler backed by `Xoshiro256StarStar`.
    pub fn sample_token(&mut self, logits: &[f32], temperature: f32, top_k: usize) -> u32 {
        if logits.is_empty() {
            return 0;
        }
        if temperature <= 1e-5 || top_k <= 1 {
            let mut best_i = 0usize;
            let mut best_v = f32::NEG_INFINITY;
            for (i, &v) in logits.iter().enumerate() {
                if v.is_finite() && v > best_v {
                    best_v = v;
                    best_i = i;
                }
            }
            return best_i as u32;
        }

        let mut indexed: Vec<(usize, f32)> = logits
            .iter()
            .enumerate()
            .filter(|(_, v)| v.is_finite())
            .map(|(i, &v)| (i, v / temperature))
            .collect();
        if indexed.is_empty() {
            return 0;
        }
        indexed.sort_by(|a, b| b.1.total_cmp(&a.1));
        indexed.truncate(top_k.min(indexed.len()));

        let max_l = indexed[0].1;
        let mut probs = Vec::with_capacity(indexed.len());
        let mut sum = 0.0_f32;
        for &(_, l) in &indexed {
            let p = (l - max_l).exp();
            probs.push(p);
            sum += p;
        }

        let u = (((self.rng.next_u64() >> 40) as f32) / ((1u32 << 24) as f32)) * sum;
        let mut acc = 0.0_f32;
        for (&(tok, _), &p) in indexed.iter().zip(probs.iter()) {
            acc += p;
            if u <= acc {
                return tok as u32;
            }
        }
        indexed.last().map(|&(tok, _)| tok as u32).unwrap_or(0)
    }

    /// Runs prompt prefill + autoregressive decoding with optional Portolan Splat conditioning.
    pub fn generate(
        &mut self,
        prompt_tokens: &[u32],
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> GenerationResult {
        self.reset_state();
        let mut last_out = None;
        let mut max_void = 0.0_f32;
        let mut halted = false;

        for &tok in prompt_tokens {
            let out = self.step_token(tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            last_out = Some(out);
        }

        let mut generated = Vec::with_capacity(max_new_tokens);
        for _ in 0..max_new_tokens {
            let next_tok = match &last_out {
                Some(out) => self.sample_token(&out.logits, temperature, top_k),
                None => 0,
            };
            generated.push(next_tok);
            let out = self.step_token(next_tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            if out.standing_wave_halted {
                halted = true;
                break;
            }
            last_out = Some(out);
        }

        GenerationResult {
            tokens: generated,
            halted_by_nodens: halted,
            max_void_penalty: max_void,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use t13_grace_memory::{
        CascadingReferentPyramid, PortolanChainAddress, PortolanFrameNode, SplatProvenance,
        StructuralSplat, StructuralSplatKind,
    };

    #[test]
    fn deterministic_generation_responds_to_metric_and_void_splats() {
        let ckpt = GraceCheckpoint::deterministic_init(32, 4, 64, 2, 99);
        let mut e1 = GraceInferenceEngine::new(ckpt.clone(), 42).unwrap();
        let mut e2 = GraceInferenceEngine::new(ckpt.clone(), 42).unwrap();

        let g1 = e1.generate(&[1, 5, 9], 6, 0.7, 8, None, [0.0; 4], ScopeLevel::Player);
        let g2 = e2.generate(&[1, 5, 9], 6, 0.7, 8, None, [0.0; 4], ScopeLevel::Player);
        assert_eq!(g1.tokens, g2.tokens);
        assert!(!g1.halted_by_nodens);

        // Now attach a Portolan Atlas with a Metric Splat + Void Splat
        let mut atlas = PortolanSplatAtlas::new();
        atlas
            .insert_portolan(
                PortolanFrameNode {
                    portolan_id: 1,
                    shard_id: 0,
                    coords: [0.0; 4],
                    stacking_axis: 3,
                    shared_dim_id: 3,
                    chain_addr: PortolanChainAddress::default(),
                    neighbor_rings: vec![1],
                    pheromone_density: 1.0,
                    standing_wave_energy: 1.0,
                },
                None,
            )
            .unwrap();
        let mut mv = Multivector4D::ZERO;
        mv.blades[5] = 0.85; // e12 curvature
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 1,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::PureMetric {
                        multivector: mv,
                        curvature_constant: 1.0,
                        influence_radius: 2.0,
                        coords: [0.0; 4],
                        pyramid: CascadingReferentPyramid::encode_from_distances(&[1.0; 63], 15.0),
                    },
                    provenance: SplatProvenance {
                        creator: "test".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: "verified rule".into(),
                        verified_independently: true,
                        scope: ScopeLevel::Player,
                    },
                },
                None,
            )
            .unwrap();
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 2,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::Void {
                        coords: [0.0; 4],
                        negative_opacity: 4.0,
                        radius: 2.0,
                    },
                    provenance: SplatProvenance {
                        creator: "firewall".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: "forbidden zone".into(),
                        verified_independently: true,
                        scope: ScopeLevel::Public,
                    },
                },
                None,
            )
            .unwrap();

        let mut e3 = GraceInferenceEngine::new(ckpt, 42).unwrap();
        let step_plain = e1.step_token(3, None, [0.0; 4], ScopeLevel::Player, 0.0);
        let step_atlas = e3.step_token(3, Some(&atlas), [0.0; 4], ScopeLevel::Player, 0.0);
        assert!(step_atlas.void_penalty > 3.9);
        assert_ne!(step_plain.logits, step_atlas.logits);
    }
}
