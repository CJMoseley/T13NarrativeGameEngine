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

/// Optional per-generation guardrails applied during sampling & readout.
#[derive(Clone, Copy, Debug, Default)]
pub struct GenerationConstraints<'a> {
    /// Vocabulary-sized mask where `true` forces `logits[tok] = -inf` before sampling.
    pub forbidden_token_mask: Option<&'a [bool]>,
    /// Optional unit Context Region steering vector (`len == d_ssm`).
    pub context_steering_vec: Option<&'a [f32]>,
    /// Steering blend gain applied to `y_t` before `lm_head` (e.g. `0.05..=0.25`).
    pub steering_gain: f32,
    /// Mild repetition penalty applied over the last 32 emitted tokens (`1.0` = off).
    pub repeat_penalty: f32,
    /// Diffusion-inspired prior-contrast guidance scale (`0.0` = off; typical `0.15..=0.5`).
    pub cfg_guidance_scale: f32,
    /// Optional recurrent looped-inference depth multiplier (`1` = standard single pass).
    pub inference_loops: u32,
}

/// Strategy for combining multi-threaded parallel Upthink `GelePacket` branches.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum BranchCombineMode {
    /// Selects the single highest-energy branch passing Context Region & Void checks.
    SelectBest,
    /// Boltzmann-weights all valid branches by manifold energy into a consensus `GelePacket`
    /// and unwinds from the aggregated Downthink plan.
    AggregateConsensus,
}

/// Summary of one parallel Upthink branch evaluated during multi-threaded inference.
#[derive(Clone, Debug)]
pub struct ParallelBranchSummary {
    pub branch_index: usize,
    pub temp_variance: f32,
    pub gele_hex: String,
    pub manifold_energy: f32,
    pub context_cosine: f32,
    pub in_context_region: bool,
    pub hit_void_portolan: bool,
    pub weight: f32,
}

/// Portolan woken during prompt ingestion (`"input"`) or live generation (`"output"`).
#[derive(Clone, Debug, PartialEq)]
pub struct WokenPortolan {
    pub portolan_id: u64,
    pub name: String,
    pub distance: f32,
    pub hit_step: usize,
    pub role: &'static str,
}

/// Stage 1 output: prompt ingested into a canonical 256-byte `GelePacket` + prefilled state
/// + Upthink plan & InfoNCE Contrastive Context-Region anchor.
#[derive(Clone, Debug)]
pub struct IngestedPromptGele {
    pub prompt_tokens: Vec<u32>,
    pub input_pos_4d: [f64; 4],
    pub prompt_latent_sig: Vec<f32>,
    pub upthink_plan: Vec<f32>,
    pub contrastive_plan_sig: Vec<f32>,
    pub downthink_bias: Vec<f32>,
    pub packet: t13_grace_core::GelePacket,
    pub prefilled_state: crate::engram_cache::CachedSsmState,
}

/// Stage 2 output: Portolan context frame woken from the ingested `GelePacket`.
#[derive(Clone, Debug)]
pub struct PortolanContextFrame {
    pub woken_input_portolans: Vec<WokenPortolan>,
    pub context_coords_4d: [f64; 4],
    pub context_radius_4d: f32,
    pub context_steering_vec: Vec<f32>,
    pub contrastive_target_sig: Vec<f32>,
    pub void_penalty: f32,
}

/// Stage 3 output: generated text + live-woken output Portolans + Context Region evaluation.
#[derive(Clone, Debug)]
pub struct UnwindPipelineResult {
    pub text: String,
    pub generation: GenerationResult,
    pub gen_latent_sig: Vec<f32>,
    pub final_pos_4d: [f64; 4],
    pub woken_output_portolans: Vec<WokenPortolan>,
    pub context_eval: t13_grace_memory::ContextRegionEval,
    pub mean_token_prob: f32,
    pub repeat_ratio: f32,
    pub hit_void_portolan: bool,
    pub stopped_by_eos: bool,
    pub upthink_steps: u32,
    pub contrastive_space: bool,
}

/// Diffusion-inspired composite energy score for ranking multi-pass refinements.
/// Higher is better: rewards Context Region alignment & confidence while penalizing
/// Void repulsion and repetition loops.
pub fn composite_manifold_energy(res: &UnwindPipelineResult) -> f32 {
    let void_hit_pen = if res.hit_void_portolan { 1.25 } else { 0.0 };
    res.context_eval.max_cosine
        - 0.5 * res.generation.max_void_penalty
        - void_hit_pen
        - 0.35 * res.repeat_ratio
        + 0.15 * res.mean_token_prob
}

pub struct GraceInferenceEngine {
    pub checkpoint: std::sync::Arc<GraceCheckpoint>,
    pub ssm_state: Vec<f32>,
    /// V4 per-layer Cross-Portolan Attention SSM state bank (`[L * P * slot_dim]`).
    pub portolan_states: Vec<f32>,
    /// V5 causal depthwise Conv1D(k=4) ring buffer (`[L * d_ssm * 4]`).
    pub conv_buf: Vec<f32>,
    /// V5 per-layer ring cursor in `0..4` (avoids shifting `d_ssm * 4` floats every token).
    pub conv_pos: Vec<usize>,
    /// V5 Global Meta-SSM coordinator state per layer (`[L * slot_dim]`).
    pub meta_states: Vec<f32>,
    /// V6 medium-episodic temporal coordinator state per layer (`[L * slot_dim]`).
    pub meta_states_med: Vec<f32>,
    /// V7 Hybrid SWA-GQA K ring buffer (`[L * swa_window * kv_dim]`).
    pub swa_k_buf: Vec<f32>,
    /// V7 Hybrid SWA-GQA V ring buffer (`[L * swa_window * kv_dim]`).
    pub swa_v_buf: Vec<f32>,
    /// V7 per-layer SWA ring write cursor.
    pub swa_pos: Vec<usize>,
    /// V7 per-layer active SWA token count (`0..=swa_window`).
    pub swa_len: Vec<usize>,
    /// V7 live activation counts per Micro-Expert (`[num_experts]`).
    pub expert_activations: Vec<u64>,
    /// V7 recurrent looped-inference depth (`1` = standard single pass).
    pub runtime_inference_loops: u32,
    /// V7 frozen Dedicated Output-to-Input Cross-Attention K memory (`[L * mem_len * kv_dim]`).
    pub xattn_mem_k: Vec<f32>,
    /// V7 frozen Dedicated Output-to-Input Cross-Attention V memory (`[L * mem_len * kv_dim]`).
    pub xattn_mem_v: Vec<f32>,
    /// V7 frozen Cross-Attention memory length (prompt tokens + Upthink plan slots).
    pub xattn_mem_len: usize,
    /// Precomputed static `Cl(4,0)` layer rotors (`[L * C]`) — eliminates `L * C` `exp_map` calls/tok.
    cached_layer_rotors: Vec<Rotor4D>,
    /// Precomputed `logit(clamp(cp_ssm_a, 0.01, 0.99))` — eliminates `L * P * sd` `ln()` calls/tok.
    cached_cp_ssm_logit_a: Vec<f32>,
    /// Precomputed `sigmoid(meta_ssm_a)` and `sigmoid(meta_ssm_a_med)`.
    cached_meta_ag: Vec<f32>,
    cached_meta_ag_med: Vec<f32>,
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
        let ps_len = (checkpoint.num_layers as usize)
            * (checkpoint.num_portolan_slots as usize)
            * (checkpoint.slot_dim as usize);
        let conv_len = if checkpoint.conv_w.is_empty() {
            0
        } else {
            (checkpoint.num_layers as usize) * d * 4
        };
        let meta_len = if checkpoint.meta_ssm_a.is_empty() {
            0
        } else {
            (checkpoint.num_layers as usize) * (checkpoint.slot_dim as usize)
        };
        let meta_med_len = if checkpoint.meta_ssm_a_med.is_empty() {
            0
        } else {
            (checkpoint.num_layers as usize) * (checkpoint.slot_dim as usize)
        };
        let cached_layer_rotors: Vec<Rotor4D> = checkpoint
            .layer_bivectors
            .iter()
            .map(|&comps| {
                Rotor4D::exp_map(&Bivector4D {
                    components: comps,
                    _pad: [0.0; 2],
                })
            })
            .collect();
        let cached_cp_ssm_logit_a: Vec<f32> = checkpoint
            .cp_ssm_a
            .iter()
            .map(|&a| {
                let ab = a.clamp(0.01, 0.99);
                (ab / (1.0 - ab)).ln()
            })
            .collect();
        let cached_meta_ag: Vec<f32> = checkpoint
            .meta_ssm_a
            .iter()
            .map(|&a| 1.0 / (1.0 + (-a).exp()))
            .collect();
        let cached_meta_ag_med: Vec<f32> = checkpoint
            .meta_ssm_a_med
            .iter()
            .map(|&a| 1.0 / (1.0 + (-a).exp()))
            .collect();
        let conv_pos_len = if checkpoint.conv_w.is_empty() {
            0
        } else {
            checkpoint.num_layers as usize
        };
        let use_v7 = checkpoint.n_heads > 0
            && checkpoint.swa_window > 0
            && !checkpoint.attn_q_proj.is_empty();
        let (swa_k_len, swa_l_len) = if use_v7 {
            let head_dim = (checkpoint.d_ssm as usize) / (checkpoint.n_heads as usize);
            let kv_dim = (checkpoint.n_kv_heads as usize) * head_dim;
            let l = checkpoint.num_layers as usize;
            let w = checkpoint.swa_window as usize;
            (l * w * kv_dim, l)
        } else {
            (0, 0)
        };
        let n_exp = checkpoint.num_experts as usize;
        Ok(Self {
            checkpoint: std::sync::Arc::new(checkpoint),
            ssm_state: vec![0.0_f32; d],
            portolan_states: vec![0.0_f32; ps_len],
            conv_buf: vec![0.0_f32; conv_len],
            conv_pos: vec![0usize; conv_pos_len],
            meta_states: vec![0.0_f32; meta_len],
            meta_states_med: vec![0.0_f32; meta_med_len],
            swa_k_buf: vec![0.0_f32; swa_k_len],
            swa_v_buf: vec![0.0_f32; swa_k_len],
            swa_pos: vec![0usize; swa_l_len],
            swa_len: vec![0usize; swa_l_len],
            expert_activations: vec![0u64; n_exp],
            runtime_inference_loops: 1,
            xattn_mem_k: Vec::new(),
            xattn_mem_v: Vec::new(),
            xattn_mem_len: 0,
            cached_layer_rotors,
            cached_cp_ssm_logit_a,
            cached_meta_ag,
            cached_meta_ag_med,
            last_latent_y: vec![0.0_f32; d],
            position: 0,
            director: KraitDirector::default(),
            nodens: NodensStandingWaveDetector::default(), // default OFF per SPEC_12 §6.2
            kan_stripe: KanSplineStripe::new(-4.0, 4.0, 6, 1.0, 0.0),
            rng: Xoshiro256StarStar::seed(seed),
        })
    }

    pub fn reseed(&mut self, seed: u64) {
        self.rng = Xoshiro256StarStar::seed(seed);
    }

    pub fn reset_state(&mut self) {
        self.ssm_state.fill(0.0);
        self.portolan_states.fill(0.0);
        self.conv_buf.fill(0.0);
        self.conv_pos.fill(0);
        self.meta_states.fill(0.0);
        self.meta_states_med.fill(0.0);
        self.swa_k_buf.fill(0.0);
        self.swa_v_buf.fill(0.0);
        self.swa_pos.fill(0);
        self.swa_len.fill(0);
        self.xattn_mem_k.clear();
        self.xattn_mem_v.clear();
        self.xattn_mem_len = 0;
        self.last_latent_y.fill(0.0);
        self.position = 0;
        self.nodens.reset();
    }

    /// Creates a zero-copy worker engine sharing the `Arc<GraceCheckpoint>` for parallel
    /// multi-threaded Upthink / `GelePacket` branch execution.
    pub fn fork_branch_worker(&self, seed: u64) -> Self {
        Self {
            checkpoint: std::sync::Arc::clone(&self.checkpoint),
            ssm_state: self.ssm_state.clone(),
            portolan_states: self.portolan_states.clone(),
            conv_buf: self.conv_buf.clone(),
            conv_pos: self.conv_pos.clone(),
            meta_states: self.meta_states.clone(),
            meta_states_med: self.meta_states_med.clone(),
            swa_k_buf: self.swa_k_buf.clone(),
            swa_v_buf: self.swa_v_buf.clone(),
            swa_pos: self.swa_pos.clone(),
            swa_len: self.swa_len.clone(),
            expert_activations: vec![0u64; self.expert_activations.len()],
            runtime_inference_loops: self.runtime_inference_loops,
            xattn_mem_k: self.xattn_mem_k.clone(),
            xattn_mem_v: self.xattn_mem_v.clone(),
            xattn_mem_len: self.xattn_mem_len,
            cached_layer_rotors: self.cached_layer_rotors.clone(),
            cached_cp_ssm_logit_a: self.cached_cp_ssm_logit_a.clone(),
            cached_meta_ag: self.cached_meta_ag.clone(),
            cached_meta_ag_med: self.cached_meta_ag_med.clone(),
            last_latent_y: self.last_latent_y.clone(),
            position: self.position,
            director: KraitDirector::default(),
            nodens: NodensStandingWaveDetector::default(),
            kan_stripe: self.kan_stripe.clone(),
            rng: Xoshiro256StarStar::seed(seed),
        }
    }

    /// Returns `true` if this checkpoint contains V7 Upthink + Contrastive heads.
    pub fn has_upthink(&self) -> bool {
        self.checkpoint.upthink_steps > 0
            && self.checkpoint.upthink_dim > 0
            && !self.checkpoint.upthink_gate_w.is_empty()
    }

    /// Pre-projects frozen `[Input Hidden States || Upthink Plan Slots]` into every layer's
    /// Dedicated Output-to-Input Cross-Attention KV memory bank.
    pub fn set_cross_attn_memory(&mut self, mem_vecs: &[Vec<f32>]) {
        if mem_vecs.is_empty() || self.checkpoint.xattn_k_proj.is_empty() || self.checkpoint.n_heads == 0 {
            self.xattn_mem_k.clear();
            self.xattn_mem_v.clear();
            self.xattn_mem_len = 0;
            return;
        }
        let d = self.checkpoint.d_ssm as usize;
        let l = self.checkpoint.num_layers as usize;
        let nh = self.checkpoint.n_heads as usize;
        let nkv = self.checkpoint.n_kv_heads as usize;
        let kv_dim = nkv * (d / nh);
        let m = mem_vecs.len();
        self.xattn_mem_k = vec![0.0_f32; l * m * kv_dim];
        self.xattn_mem_v = vec![0.0_f32; l * m * kv_dim];
        self.xattn_mem_len = m;
        for layer in 0..l {
            let kv_base = layer * kv_dim * d;
            for (t, mv) in mem_vecs.iter().enumerate() {
                let out_off = (layer * m + t) * kv_dim;
                for i in 0..kv_dim {
                    let kr = &self.checkpoint.xattn_k_proj[kv_base + i * d..kv_base + (i + 1) * d];
                    let vr = &self.checkpoint.xattn_v_proj[kv_base + i * d..kv_base + (i + 1) * d];
                    let mut dk = 0.0_f32;
                    let mut dv = 0.0_f32;
                    for j in 0..d.min(mv.len()) {
                        dk += kr[j] * mv[j];
                        dv += vr[j] * mv[j];
                    }
                    self.xattn_mem_k[out_off + i] = dk;
                    self.xattn_mem_v[out_off + i] = dv;
                }
            }
        }
    }

    /// Runs `K` silent `2x` higher-dimensional (`2 * d_ssm`) Upthink cycles over `h_last`.
    /// Optional `temp_var > 0.0` injects deterministic perturbation for parallel branches.
    pub fn run_upthink_cycles(
        &self,
        h_last: &[f32],
        steps_override: Option<u32>,
        temp_var: f32,
        seed: u64,
    ) -> (Vec<Vec<f32>>, Vec<f32>, Vec<f32>, Vec<f32>) {
        let d = self.checkpoint.d_ssm as usize;
        if !self.has_upthink() || h_last.len() < d {
            let mut unit = h_last.to_vec();
            let n = unit.iter().map(|&v| v * v).sum::<f32>().sqrt();
            if n > 1e-6 {
                for v in &mut unit {
                    *v /= n;
                }
            }
            return (vec![h_last.to_vec()], h_last.to_vec(), unit, vec![0.0_f32; d]);
        }
        let steps = steps_override.unwrap_or(self.checkpoint.upthink_steps).clamp(1, 8) as usize;
        let uh = d * 2;
        let ud = self.checkpoint.upthink_dim as usize;
        let mut u = h_last[..d].to_vec();
        if temp_var > 0.0 {
            let mut rng = Xoshiro256StarStar::seed(seed);
            for slot in &mut u {
                let r = (((rng.next_u64() >> 40) as f32) / ((1u32 << 24) as f32) * 2.0 - 1.0);
                *slot += r * temp_var;
            }
        }
        let mut trace = Vec::with_capacity(steps);
        for _ in 0..steps {
            let mut ms = 0.0_f32;
            for &val in &u {
                ms += val * val;
            }
            let inv_rms = 1.0 / (ms / (d as f32) + 1e-6).sqrt();
            let mut un = vec![0.0_f32; d];
            for i in 0..d {
                un[i] = u[i] * inv_rms * self.checkpoint.upthink_ln_gamma[i];
            }
            let mut hid = vec![0.0_f32; uh];
            for k in 0..uh {
                let gr = &self.checkpoint.upthink_gate_w[k * d..(k + 1) * d];
                let ur = &self.checkpoint.upthink_up_w[k * d..(k + 1) * d];
                let mut dg = 0.0_f32;
                let mut du = 0.0_f32;
                for j in 0..d {
                    dg += gr[j] * un[j];
                    du += ur[j] * un[j];
                }
                hid[k] = (dg / (1.0 + (-dg).exp())) * du;
            }
            for i in 0..d {
                let dr = &self.checkpoint.upthink_down_w[i * uh..(i + 1) * uh];
                let mut dot = 0.0_f32;
                for k in 0..uh {
                    dot += dr[k] * hid[k];
                }
                u[i] += dot;
            }
            trace.push(u.clone());
        }
        // Final plan RMSNorm
        let mut ms_p = 0.0_f32;
        for &val in &u {
            ms_p += val * val;
        }
        let inv_rms_p = 1.0 / (ms_p / (d as f32) + 1e-6).sqrt();
        let mut u_plan = vec![0.0_f32; d];
        for i in 0..d {
            u_plan[i] = u[i] * inv_rms_p * self.checkpoint.upthink_plan_ln_gamma[i];
        }
        // InfoNCE contrastive plan projection
        let mut c_plan = vec![0.0_f32; ud];
        for i in 0..ud {
            let row = &self.checkpoint.contrast_plan_proj[i * d..(i + 1) * d];
            let mut dot = 0.0_f32;
            for j in 0..d {
                dot += row[j] * u_plan[j];
            }
            c_plan[i] = dot;
        }
        let cn = c_plan.iter().map(|&v| v * v).sum::<f32>().sqrt();
        if cn > 1e-6 {
            for v in &mut c_plan {
                *v /= cn;
            }
        }
        // Pre-logit Downthink steering bias
        let mut dt_bias = vec![0.0_f32; d];
        for i in 0..d {
            let row = &self.checkpoint.downthink_proj[i * d..(i + 1) * d];
            let mut dot = 0.0_f32;
            for j in 0..d {
                dot += row[j] * u_plan[j];
            }
            dt_bias[i] = dot;
        }
        (trace, u_plan, c_plan, dt_bias)
    }

    /// Projects a generated latent mean into the InfoNCE Contrastive Context-Region space
    /// (zero-mean-centered L2 fallback for legacy V6 checkpoints without an Upthink head).
    pub fn project_contrastive_answer(&self, raw_gen_lat_mean: &[f32]) -> Vec<f32> {
        let d = self.checkpoint.d_ssm as usize;
        if self.has_upthink() && raw_gen_lat_mean.len() >= d {
            let ud = self.checkpoint.upthink_dim as usize;
            let mut out = vec![0.0_f32; ud];
            for i in 0..ud {
                let row = &self.checkpoint.contrast_ans_proj[i * d..(i + 1) * d];
                let mut dot = 0.0_f32;
                for j in 0..d {
                    dot += row[j] * raw_gen_lat_mean[j];
                }
                out[i] = dot;
            }
            let n = out.iter().map(|&v| v * v).sum::<f32>().sqrt();
            if n > 1e-6 {
                for v in &mut out {
                    *v /= n;
                }
            }
            return out;
        }
        // Zero-mean centered fallback eliminates raw anisotropy floor on V6
        let mean = if !raw_gen_lat_mean.is_empty() {
            raw_gen_lat_mean.iter().sum::<f32>() / (raw_gen_lat_mean.len() as f32)
        } else {
            0.0
        };
        let mut out: Vec<f32> = raw_gen_lat_mean.iter().map(|&v| v - mean).collect();
        let n = out.iter().map(|&v| v * v).sum::<f32>().sqrt();
        if n > 1e-6 {
            for v in &mut out {
                *v /= n;
            }
        }
        out
    }

    /// Computes logits from `self.last_latent_y + y_extra_bias` (true pre-logit Downthink steering!).
    pub fn compute_steered_logits(&self, y_extra_bias: &[f32], void_penalty: f32) -> Vec<f32> {
        let v = self.checkpoint.vocab_size as usize;
        let d = self.checkpoint.d_ssm as usize;
        let damp = 1.0 / (1.0 + void_penalty.max(0.0));
        let mut y = self.last_latent_y.clone();
        for i in 0..d.min(y_extra_bias.len()) {
            y[i] += y_extra_bias[i];
        }
        let lm_head = &self.checkpoint.lm_head;
        let mut logits = vec![0.0_f32; v];
        for (tok, slot) in logits.iter_mut().enumerate() {
            let row = &lm_head[tok * d..(tok + 1) * d];
            let mut acc = 0.0_f32;
            for i in 0..d {
                acc += y[i] * row[i];
            }
            *slot = acc * damp;
        }
        logits
    }

    /// Captures the complete recurrent state for `SsmEngramCache` / `T13SSTM1` persistence.
    pub fn capture_state(&self) -> crate::engram_cache::CachedSsmState {
        crate::engram_cache::CachedSsmState {
            ssm_state: self.ssm_state.clone(),
            portolan_states: self.portolan_states.clone(),
            conv_buf: self.conv_buf.clone(),
            conv_pos: self.conv_pos.clone(),
            meta_states: self.meta_states.clone(),
            meta_states_med: self.meta_states_med.clone(),
            last_latent_y: self.last_latent_y.clone(),
            position: self.position,
            swa_k_buf: self.swa_k_buf.clone(),
            swa_v_buf: self.swa_v_buf.clone(),
            swa_pos: self.swa_pos.clone(),
            swa_len: self.swa_len.clone(),
        }
    }

    /// Restores a previously captured recurrent state if all buffer lengths match this checkpoint.
    pub fn restore_state(&mut self, state: &crate::engram_cache::CachedSsmState) -> Result<(), String> {
        if state.ssm_state.len() != self.ssm_state.len()
            || state.portolan_states.len() != self.portolan_states.len()
            || state.conv_buf.len() != self.conv_buf.len()
            || state.conv_pos.len() != self.conv_pos.len()
            || state.meta_states.len() != self.meta_states.len()
            || state.meta_states_med.len() != self.meta_states_med.len()
            || state.last_latent_y.len() != self.last_latent_y.len()
        {
            return Err("CachedSsmState dimensions do not match loaded checkpoint".into());
        }
        self.ssm_state.copy_from_slice(&state.ssm_state);
        self.portolan_states.copy_from_slice(&state.portolan_states);
        self.conv_buf.copy_from_slice(&state.conv_buf);
        self.conv_pos.copy_from_slice(&state.conv_pos);
        self.meta_states.copy_from_slice(&state.meta_states);
        self.meta_states_med.copy_from_slice(&state.meta_states_med);
        self.last_latent_y.copy_from_slice(&state.last_latent_y);
        if state.swa_k_buf.len() == self.swa_k_buf.len()
            && state.swa_v_buf.len() == self.swa_v_buf.len()
            && state.swa_pos.len() == self.swa_pos.len()
            && state.swa_len.len() == self.swa_len.len()
        {
            self.swa_k_buf.copy_from_slice(&state.swa_k_buf);
            self.swa_v_buf.copy_from_slice(&state.swa_v_buf);
            self.swa_pos.copy_from_slice(&state.swa_pos);
            self.swa_len.copy_from_slice(&state.swa_len);
        } else {
            self.swa_k_buf.fill(0.0);
            self.swa_v_buf.fill(0.0);
            self.swa_pos.fill(0);
            self.swa_len.fill(0);
        }
        self.position = state.position;
        self.nodens.reset();
        Ok(())
    }

    /// Gently conditions the episodic temporal coordinator (`meta_states_med`) using
    /// an NPC's compact 256-byte `GelePacket` without scrambling `portolan_states` or
    /// the SWA-GQA KV window.
    pub fn hotswap_npc_gele(&mut self, pkt: &t13_grace_core::GelePacket, blend: f32) {
        let w = (blend.clamp(0.0, 1.0) * 0.08).clamp(0.0, 0.12);
        let keep = 1.0 - w;
        for (i, slot) in self.meta_states_med.iter_mut().enumerate() {
            *slot = keep * (*slot) + w * pkt.meta_kv[i % 16];
        }
        self.nodens.reset();
    }

    /// Prefills `tokens` into the current recurrent state without resetting.
    pub fn prefill_tokens(
        &mut self,
        tokens: &[u32],
        atlas: Option<&PortolanSplatAtlas>,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> f32 {
        let mut max_void = 0.0_f32;
        for &tok in tokens {
            let out = self.step_token(tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
        }
        max_void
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
        let metric_rotor_opt = if let Some(portolan_atlas) = atlas {
            let (_, metric_rotor) =
                portolan_atlas.blend_metric_rotor(query_pos, viewer_scope, Bivector4D::ZERO);
            bank.apply_rotors_reversible(&[metric_rotor]);
            void_penalty = portolan_atlas.void_repulsion_penalty(query_pos);
            Some(metric_rotor)
        } else {
            None
        };

        // 4. Stacked reversible Cl(4,0) rotor layers + equivariant Grade-Norm SiLU gate
        //    (V4-V6: Cross-Portolan Attention SSM; V7 Hybrid: SWA-GQA + Portolan SSM + SwiGLU/Micro-Experts)
        let p_slots = self.checkpoint.num_portolan_slots as usize;
        let slot_dim = self.checkpoint.slot_dim as usize;
        let key_dim = self.checkpoint.key_dim as usize;
        let use_v6 = key_dim > 0 && !self.checkpoint.portolan_keys.is_empty();
        let use_v7 = self.checkpoint.n_heads > 0
            && self.checkpoint.swa_window > 0
            && !self.checkpoint.attn_q_proj.is_empty();
        let use_cp = p_slots > 0 && slot_dim > 0 && (!self.checkpoint.cp_route_w.is_empty() || use_v6);
        let mut x_resid = emb_row.to_vec();
        let mut layer_gs: Vec<Vec<f32>> = if use_v6 { Vec::with_capacity(l) } else { Vec::new() };
        for layer in 0..l {
            // V7 Branch 1: Sliding-Window Grouped-Query Attention (SWA-GQA) with RoPE
            if use_v7 {
                let nh = self.checkpoint.n_heads as usize;
                let nkv = self.checkpoint.n_kv_heads as usize;
                let head_dim = d / nh;
                let kv_dim = nkv * head_dim;
                let win = self.checkpoint.swa_window as usize;
                let gqa_group = nh / nkv;

                let mut ms_a = 0.0_f32;
                for &val in &x_resid {
                    ms_a += val * val;
                }
                let inv_rms_a = 1.0 / (ms_a / (d as f32) + 1e-6).sqrt();
                let mut xa = vec![0.0_f32; d];
                for i in 0..d {
                    xa[i] = x_resid[i] * inv_rms_a * self.checkpoint.attn_ln_gamma[layer * d + i];
                }

                let mut q = vec![0.0_f32; d];
                let q_base = layer * d * d;
                for i in 0..d {
                    let row = &self.checkpoint.attn_q_proj[q_base + i * d..q_base + (i + 1) * d];
                    let mut dot = 0.0_f32;
                    for j in 0..d {
                        dot += row[j] * xa[j];
                    }
                    q[i] = dot;
                }
                let mut k = vec![0.0_f32; kv_dim];
                let mut v_cur = vec![0.0_f32; kv_dim];
                let kv_base = layer * kv_dim * d;
                for i in 0..kv_dim {
                    let kr = &self.checkpoint.attn_k_proj[kv_base + i * d..kv_base + (i + 1) * d];
                    let vr = &self.checkpoint.attn_v_proj[kv_base + i * d..kv_base + (i + 1) * d];
                    let mut dk = 0.0_f32;
                    let mut dv = 0.0_f32;
                    for j in 0..d {
                        dk += kr[j] * xa[j];
                        dv += vr[j] * xa[j];
                    }
                    k[i] = dk;
                    v_cur[i] = dv;
                }

                // Exact pairwise RoPE (theta=10000.0) on Q and K matching PyTorch trainer
                let pos_f = self.position as f32;
                let half_hd = head_dim / 2;
                for h in 0..nh {
                    let off = h * head_dim;
                    for idx in 0..half_hd {
                        let freq = 10000.0_f32.powf(-(2.0 * idx as f32) / (head_dim as f32));
                        let angle = pos_f * freq;
                        let (sn, cs) = angle.sin_cos();
                        let q0 = q[off + idx];
                        let q1 = q[off + half_hd + idx];
                        q[off + idx] = q0 * cs - q1 * sn;
                        q[off + half_hd + idx] = q0 * sn + q1 * cs;
                    }
                }
                for h in 0..nkv {
                    let off = h * head_dim;
                    for idx in 0..half_hd {
                        let freq = 10000.0_f32.powf(-(2.0 * idx as f32) / (head_dim as f32));
                        let angle = pos_f * freq;
                        let (sn, cs) = angle.sin_cos();
                        let k0 = k[off + idx];
                        let k1 = k[off + half_hd + idx];
                        k[off + idx] = k0 * cs - k1 * sn;
                        k[off + half_hd + idx] = k0 * sn + k1 * cs;
                    }
                }

                // Push (K, V) into sliding-window ring buffer
                let write_pos = self.swa_pos[layer];
                let ring_base = layer * win * kv_dim;
                let slot_off = ring_base + write_pos * kv_dim;
                self.swa_k_buf[slot_off..slot_off + kv_dim].copy_from_slice(&k);
                self.swa_v_buf[slot_off..slot_off + kv_dim].copy_from_slice(&v_cur);
                self.swa_pos[layer] = (write_pos + 1) % win;
                if self.swa_len[layer] < win {
                    self.swa_len[layer] += 1;
                }
                let active_len = self.swa_len[layer];
                let inv_sqrt_hd = 1.0 / (head_dim as f32).sqrt();

                let mut attn_out = vec![0.0_f32; d];
                let mut scores = vec![0.0_f32; active_len];
                for h in 0..nh {
                    let kvh = h / gqa_group;
                    let q_off = h * head_dim;
                    let kv_h_off = kvh * head_dim;
                    let mut max_s = f32::NEG_INFINITY;
                    for t in 0..active_len {
                        let k_off = ring_base + t * kv_dim + kv_h_off;
                        let mut dot = 0.0_f32;
                        for j in 0..head_dim {
                            dot += q[q_off + j] * self.swa_k_buf[k_off + j];
                        }
                        let s = dot * inv_sqrt_hd;
                        scores[t] = s;
                        if s > max_s {
                            max_s = s;
                        }
                    }
                    let mut sum_e = 0.0_f32;
                    for s in &mut scores {
                        *s = (*s - max_s).exp();
                        sum_e += *s;
                    }
                    let inv_sum = 1.0 / sum_e.max(1e-8);
                    for j in 0..head_dim {
                        let mut acc = 0.0_f32;
                        for t in 0..active_len {
                            let v_off = ring_base + t * kv_dim + kv_h_off;
                            acc += (scores[t] * inv_sum) * self.swa_v_buf[v_off + j];
                        }
                        attn_out[q_off + j] = acc;
                    }
                }
                let o_base = layer * d * d;
                for i in 0..d {
                    let row = &self.checkpoint.attn_o_proj[o_base + i * d..o_base + (i + 1) * d];
                    let mut dot = 0.0_f32;
                    for j in 0..d {
                        dot += row[j] * attn_out[j];
                    }
                    x_resid[i] += dot;
                }

                // Dedicated Output-to-Input Cross-Attention against frozen [Input || Upthink] KV bank
                if self.xattn_mem_len > 0 && !self.checkpoint.xattn_q_proj.is_empty() {
                    let xq_dim = d / 2;
                    let xnh = (nh / 2).max(1);
                    let x_group = (xnh / nkv).max(1);
                    let m = self.xattn_mem_len;
                    let mut ms_x = 0.0_f32;
                    for &val in &x_resid {
                        ms_x += val * val;
                    }
                    let inv_rms_x = 1.0 / (ms_x / (d as f32) + 1e-6).sqrt();
                    let mut xx = vec![0.0_f32; d];
                    for i in 0..d {
                        xx[i] = x_resid[i] * inv_rms_x * self.checkpoint.xattn_ln_gamma[layer * d + i];
                    }
                    let mut xq = vec![0.0_f32; xq_dim];
                    let xq_base = layer * xq_dim * d;
                    for i in 0..xq_dim {
                        let row = &self.checkpoint.xattn_q_proj[xq_base + i * d..xq_base + (i + 1) * d];
                        let mut dot = 0.0_f32;
                        for j in 0..d {
                            dot += row[j] * xx[j];
                        }
                        xq[i] = dot;
                    }
                    let mut xout = vec![0.0_f32; xq_dim];
                    let mut xscores = vec![0.0_f32; m];
                    let m_base = layer * m * kv_dim;
                    for h in 0..xnh {
                        let kvh = (h / x_group).min(nkv - 1);
                        let q_off = h * head_dim;
                        let kv_h_off = kvh * head_dim;
                        let mut max_s = f32::NEG_INFINITY;
                        for t in 0..m {
                            let k_off = m_base + t * kv_dim + kv_h_off;
                            let mut dot = 0.0_f32;
                            for j in 0..head_dim {
                                dot += xq[q_off + j] * self.xattn_mem_k[k_off + j];
                            }
                            let s = dot * inv_sqrt_hd;
                            xscores[t] = s;
                            if s > max_s {
                                max_s = s;
                            }
                        }
                        let mut sum_e = 0.0_f32;
                        for s in &mut xscores {
                            *s = (*s - max_s).exp();
                            sum_e += *s;
                        }
                        let inv_sum = 1.0 / sum_e.max(1e-8);
                        for j in 0..head_dim {
                            let mut acc = 0.0_f32;
                            for t in 0..m {
                                let v_off = m_base + t * kv_dim + kv_h_off;
                                acc += (xscores[t] * inv_sum) * self.xattn_mem_v[v_off + j];
                            }
                            xout[q_off + j] = acc;
                        }
                    }
                    let xo_base = layer * d * xq_dim;
                    for i in 0..d {
                        let row = &self.checkpoint.xattn_o_proj[xo_base + i * xq_dim..xo_base + (i + 1) * xq_dim];
                        let mut dot = 0.0_f32;
                        for j in 0..xq_dim {
                            dot += row[j] * xout[j];
                        }
                        x_resid[i] += dot;
                    }
                }
            }

            if use_cp {
                let mut ms = 0.0_f32;
                for &val in &x_resid {
                    ms += val * val;
                }
                let inv_rms = 1.0 / (ms / (d as f32) + 1e-6).sqrt();
                bank = CliffordBankSoA::new(c);
                let use_conv = !self.checkpoint.conv_w.is_empty();
                let cb_base = layer * d * 4;
                let cur_pos = if use_conv { self.conv_pos[layer] } else { 0 };
                for i in 0..d {
                    let mut xn = x_resid[i] * inv_rms * self.checkpoint.ln_gamma[layer * d + i];
                    if use_conv {
                        let off = cb_base + i * 4;
                        self.conv_buf[off + cur_pos] = xn;
                        let p0 = (cur_pos + 1) & 3;
                        let p1 = (cur_pos + 2) & 3;
                        let p2 = (cur_pos + 3) & 3;
                        xn = self.checkpoint.conv_w[off] * self.conv_buf[off + p0]
                            + self.checkpoint.conv_w[off + 1] * self.conv_buf[off + p1]
                            + self.checkpoint.conv_w[off + 2] * self.conv_buf[off + p2]
                            + self.checkpoint.conv_w[off + 3] * self.conv_buf[off + cur_pos];
                    }
                    bank.lanes[i % 16][(i / 16) % c] += xn;
                }
                if use_conv {
                    self.conv_pos[layer] = (cur_pos + 1) & 3;
                }
                // Preserve Portolan Atlas metric rotor on layer 0 (fixes V6 discard bug)
                if layer == 0 {
                    if let Some(mr) = metric_rotor_opt {
                        bank.apply_rotors_reversible(&[mr]);
                    }
                }
            }
            bank.apply_rotors_reversible(&self.cached_layer_rotors[layer * c..(layer + 1) * c]);
            bank.apply_grade_norm_silu_gate(&self.checkpoint.grade_biases);

            if use_cp {
                let mut x_cl = vec![0.0_f32; d];
                for ch in 0..c {
                    let mv: Multivector4D = bank.get_mv(ch);
                    for blade in 0..16 {
                        x_cl[(ch * 16 + blade) % d] += mv.blades[blade];
                    }
                }
                // Portolan Router: V6 Coordinate-Keyed Routing OR V4/V5 fixed matrix
                let mut alpha = vec![0.0_f32; p_slots];
                let mut max_a = f32::NEG_INFINITY;
                if use_v6 {
                    let rq_base = layer * key_dim * d;
                    let mut rq = vec![0.0_f32; key_dim];
                    for k in 0..key_dim {
                        let row = &self.checkpoint.cp_route_q[rq_base + k * d..rq_base + (k + 1) * d];
                        let mut dot = 0.0_f32;
                        for i in 0..d {
                            dot += row[i] * x_cl[i];
                        }
                        rq[k] = dot;
                    }
                    let inv_sqrt_kd = 1.0 / (key_dim as f32).sqrt();
                    for p in 0..p_slots {
                        let k_row = &self.checkpoint.portolan_keys[p * key_dim..(p + 1) * key_dim];
                        let mut dot = 0.0_f32;
                        for k in 0..key_dim {
                            dot += k_row[k] * rq[k];
                        }
                        let val = dot * inv_sqrt_kd;
                        alpha[p] = val;
                        if val > max_a {
                            max_a = val;
                        }
                    }
                } else {
                    let rw_base = layer * p_slots * d;
                    for p in 0..p_slots {
                        let row = &self.checkpoint.cp_route_w[rw_base + p * d..rw_base + (p + 1) * d];
                        let mut dot = 0.0_f32;
                        for i in 0..d {
                            dot += row[i] * x_cl[i];
                        }
                        alpha[p] = dot;
                        if dot > max_a {
                            max_a = dot;
                        }
                    }
                }
                let mut sum_a = 0.0_f32;
                for a in &mut alpha {
                    *a = (*a - max_a).exp();
                    sum_a += *a;
                }
                for a in &mut alpha {
                    *a /= sum_a.max(1e-8);
                }
                // Input projection u_t = cp_in_proj @ x_cl
                let ip_base = layer * slot_dim * d;
                let mut u_t = vec![0.0_f32; slot_dim];
                for j in 0..slot_dim {
                    let row = &self.checkpoint.cp_in_proj[ip_base + j * d..ip_base + (j + 1) * d];
                    let mut dot = 0.0_f32;
                    for i in 0..d {
                        dot += row[i] * x_cl[i];
                    }
                    u_t[j] = dot;
                }
                // Per-Portolan selective SSM state update
                let st_base = layer * p_slots * slot_dim;
                for p in 0..p_slots {
                    let p_off = st_base + p * slot_dim;
                    let ap = alpha[p];
                    for j in 0..slot_dim {
                        let logit_a = self.cached_cp_ssm_logit_a[p_off + j];
                        let z = logit_a + self.checkpoint.cp_ssm_delta_w[p_off + j] * u_t[j];
                        let a_eff = 1.0 / (1.0 + (-z).exp());
                        self.portolan_states[p_off + j] =
                            a_eff * self.portolan_states[p_off + j] + ap * u_t[j];
                    }
                }
                // Optional V5: 16x16 Meta-Attention between the Portolan SSMs + Global Meta-SSM coordinator
                let inv_sqrt_sd = 1.0 / (slot_dim as f32).sqrt();
                let use_meta = !self.checkpoint.meta_proj_w.is_empty() && !self.checkpoint.meta_ssm_a.is_empty();
                let mut h_meta = vec![0.0_f32; p_slots * slot_dim];
                if use_meta {
                    let mp_base = layer * slot_dim * slot_dim;
                    let mut m_proj = vec![0.0_f32; p_slots * slot_dim];
                    for p in 0..p_slots {
                        let p_off = st_base + p * slot_dim;
                        for j in 0..slot_dim {
                            let row = &self.checkpoint.meta_proj_w[mp_base + j * slot_dim..mp_base + (j + 1) * slot_dim];
                            let mut dot = 0.0_f32;
                            for k in 0..slot_dim {
                                dot += row[k] * self.portolan_states[p_off + k];
                            }
                            m_proj[p * slot_dim + j] = dot;
                        }
                    }
                    for p in 0..p_slots {
                        let mut scores = vec![0.0_f32; p_slots];
                        let mut max_ms = f32::NEG_INFINITY;
                        for q_idx in 0..p_slots {
                            let q_off = st_base + q_idx * slot_dim;
                            let mut s = 0.0_f32;
                            for j in 0..slot_dim {
                                s += m_proj[p * slot_dim + j] * self.portolan_states[q_off + j];
                            }
                            s *= inv_sqrt_sd;
                            if use_v6 {
                                s += self.checkpoint.tree_bias[p * p_slots + q_idx];
                            }
                            scores[q_idx] = s;
                            if s > max_ms {
                                max_ms = s;
                            }
                        }
                        let mut sum_ms = 0.0_f32;
                        for s in &mut scores {
                            *s = (*s - max_ms).exp();
                            sum_ms += *s;
                        }
                        let p_off = st_base + p * slot_dim;
                        for j in 0..slot_dim {
                            let mut agg = 0.0_f32;
                            for q_idx in 0..p_slots {
                                agg += (scores[q_idx] / sum_ms.max(1e-8))
                                    * self.portolan_states[st_base + q_idx * slot_dim + j];
                            }
                            h_meta[p * slot_dim + j] = self.portolan_states[p_off + j] + 0.25 * agg;
                        }
                    }
                    // Global Meta-SSM coordinator (V6 blends Fast + Medium timescales)
                    let g_off = layer * slot_dim;
                    let mut g_l = if use_v6 { vec![0.0_f32; slot_dim] } else { Vec::new() };
                    for j in 0..slot_dim {
                        let mut mean_h = 0.0_f32;
                        for p in 0..p_slots {
                            mean_h += h_meta[p * slot_dim + j];
                        }
                        mean_h /= p_slots as f32;
                        let ag = self.cached_meta_ag[g_off + j];
                        self.meta_states[g_off + j] = ag * self.meta_states[g_off + j] + (1.0 - ag) * mean_h;
                        if use_v6 {
                            let ag_m = self.cached_meta_ag_med[g_off + j];
                            self.meta_states_med[g_off + j] = ag_m * self.meta_states_med[g_off + j] + (1.0 - ag_m) * mean_h;
                            g_l[j] = 0.5 * (self.meta_states[g_off + j] + self.meta_states_med[g_off + j]);
                        }
                    }
                    if use_v6 {
                        layer_gs.push(g_l);
                    }
                } else {
                    h_meta.copy_from_slice(&self.portolan_states[st_base..st_base + p_slots * slot_dim]);
                }

                // Cross-Portolan Attention O(P)
                let qp_base = layer * slot_dim * d;
                let mut q = vec![0.0_f32; slot_dim];
                for j in 0..slot_dim {
                    let row = &self.checkpoint.cp_q_proj[qp_base + j * d..qp_base + (j + 1) * d];
                    let mut dot = 0.0_f32;
                    for i in 0..d {
                        dot += row[i] * x_cl[i];
                    }
                    q[j] = dot;
                }
                let mut attn = vec![0.0_f32; p_slots];
                let mut max_s = f32::NEG_INFINITY;
                for p in 0..p_slots {
                    let mut s = 0.0_f32;
                    for j in 0..slot_dim {
                        s += q[j] * h_meta[p * slot_dim + j];
                    }
                    s *= inv_sqrt_sd;
                    attn[p] = s;
                    if s > max_s {
                        max_s = s;
                    }
                }
                let mut sum_s = 0.0_f32;
                for s in &mut attn {
                    *s = (*s - max_s).exp();
                    sum_s += *s;
                }
                for s in &mut attn {
                    *s /= sum_s.max(1e-8);
                }
                let mut ctx = vec![0.0_f32; slot_dim];
                for p in 0..p_slots {
                    let wp = attn[p];
                    for j in 0..slot_dim {
                        ctx[j] += wp * h_meta[p * slot_dim + j];
                    }
                }
                if use_meta {
                    let g_off = layer * slot_dim;
                    for j in 0..slot_dim {
                        let gv = if use_v6 {
                            0.5 * (self.meta_states[g_off + j] + self.meta_states_med[g_off + j])
                        } else {
                            self.meta_states[g_off + j]
                        };
                        ctx[j] += 0.25 * gv;
                    }
                }
                let op_base = layer * d * slot_dim;
                for i in 0..d {
                    let row = &self.checkpoint.cp_o_proj[op_base + i * slot_dim..op_base + (i + 1) * slot_dim];
                    let mut y_cp = 0.0_f32;
                    for j in 0..slot_dim {
                        y_cp += row[j] * ctx[j];
                    }
                    x_resid[i] += y_cp;
                }
                // V7 Branch 3: Shared SwiGLU + Sparse Top-K Persisted Micro-Experts
                if use_v7 {
                    let mr = self.checkpoint.mix_rank as usize;
                    let mut ms_f = 0.0_f32;
                    for &val in &x_resid {
                        ms_f += val * val;
                    }
                    let inv_rms_f = 1.0 / (ms_f / (d as f32) + 1e-6).sqrt();
                    let mut xf = vec![0.0_f32; d];
                    for i in 0..d {
                        xf[i] = x_resid[i] * inv_rms_f * self.checkpoint.ffn_ln_gamma[layer * d + i];
                    }
                    // Shared SwiGLU
                    let mut swig = vec![0.0_f32; mr];
                    let fg_base = layer * mr * d;
                    for k in 0..mr {
                        let gr = &self.checkpoint.ffn_gate[fg_base + k * d..fg_base + (k + 1) * d];
                        let ur = &self.checkpoint.ffn_up[fg_base + k * d..fg_base + (k + 1) * d];
                        let mut dg = 0.0_f32;
                        let mut du = 0.0_f32;
                        for j in 0..d {
                            dg += gr[j] * xf[j];
                            du += ur[j] * xf[j];
                        }
                        let silu_g = dg / (1.0 + (-dg).exp());
                        swig[k] = silu_g * du;
                    }
                    let fd_base = layer * d * mr;
                    for i in 0..d {
                        let dr = &self.checkpoint.ffn_down[fd_base + i * mr..fd_base + (i + 1) * mr];
                        let mut dot = 0.0_f32;
                        for k in 0..mr {
                            dot += dr[k] * swig[k];
                        }
                        x_resid[i] += dot;
                    }
                    // Sparse Top-K Micro-Experts
                    let ne = self.checkpoint.num_experts as usize;
                    let er = self.checkpoint.expert_rank as usize;
                    let top_k = (self.checkpoint.expert_top_k as usize).clamp(1, ne.max(1));
                    if ne > 0 && er > 0 {
                        let mut scores = Vec::with_capacity(ne);
                        let rw_base = layer * ne * d;
                        for e in 0..ne {
                            let row = &self.checkpoint.exp_router_w[rw_base + e * d..rw_base + (e + 1) * d];
                            let mut dot = 0.0_f32;
                            for j in 0..d {
                                dot += row[j] * xf[j];
                            }
                            scores.push((e, dot));
                        }
                        scores.sort_by(|a, b| b.1.total_cmp(&a.1));
                        let max_s = scores[0].1;
                        let mut exp_w = vec![0.0_f32; top_k];
                        let mut sum_w = 0.0_f32;
                        for k in 0..top_k {
                            let w = (scores[k].1 - max_s).exp();
                            exp_w[k] = w;
                            sum_w += w;
                        }
                        let inv_sqrt_er = 1.0 / (er as f32).sqrt();
                        for k in 0..top_k {
                            let e = scores[k].0;
                            let w = exp_w[k] / sum_w.max(1e-8);
                            if e < self.expert_activations.len() {
                                self.expert_activations[e] += 1;
                            }
                            let ev_base = (layer * ne + e) * er * d;
                            let eu_base = (layer * ne + e) * d * er;
                            let mut hid = vec![0.0_f32; er];
                            for r in 0..er {
                                let vr = &self.checkpoint.exp_v[ev_base + r * d..ev_base + (r + 1) * d];
                                let mut dot = 0.0_f32;
                                for j in 0..d {
                                    dot += vr[j] * xf[j];
                                }
                                hid[r] = dot / (1.0 + (-dot).exp());
                            }
                            for i in 0..d {
                                let ur = &self.checkpoint.exp_u[eu_base + i * er..eu_base + (i + 1) * er];
                                let mut dot = 0.0_f32;
                                for r in 0..er {
                                    dot += ur[r] * hid[r];
                                }
                                x_resid[i] += w * dot * inv_sqrt_er;
                            }
                        }
                    }
                    continue;
                }
                let mr = self.checkpoint.mix_rank as usize;
                if mr > 0 && !self.checkpoint.layer_mix_u.is_empty() && !self.checkpoint.layer_mix_v.is_empty() {
                    let v_base = layer * mr * d;
                    let u_base = layer * d * mr;
                    let mut hidden = vec![0.0_f32; mr];
                    for k in 0..mr {
                        let v_row = &self.checkpoint.layer_mix_v[v_base + k * d..v_base + (k + 1) * d];
                        let mut dot = 0.0_f32;
                        for i in 0..d {
                            dot += v_row[i] * x_cl[i];
                        }
                        hidden[k] = dot / (1.0 + (-dot).exp());
                    }
                    let inv_sqrt_r = 1.0 / (mr as f32).sqrt();
                    for i in 0..d {
                        let u_row = &self.checkpoint.layer_mix_u[u_base + i * mr..u_base + (i + 1) * mr];
                        let mut delta = 0.0_f32;
                        for k in 0..mr {
                            delta += u_row[k] * hidden[k];
                        }
                        x_resid[i] += delta * inv_sqrt_r;
                    }
                }
                continue;
            }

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

        // 6. Stage 2a O(1) SSM Unwinder recurrence (V1-V3) OR V4-V6 final RMSNorm output
        let mut y_t = vec![0.0_f32; d];
        if use_cp {
            if use_v6 && !layer_gs.is_empty() {
                // Vertical LxL Cross-Layer Meta-Meta-Attention over [g_1(t)..g_L(t)]
                let inv_sqrt_sd = 1.0 / (slot_dim as f32).sqrt();
                let mut v_scores = vec![0.0_f32; layer_gs.len()];
                let mut max_vs = f32::NEG_INFINITY;
                for (li, gl) in layer_gs.iter().enumerate() {
                    let mut dot = 0.0_f32;
                    for j in 0..slot_dim {
                        dot += gl[j] * self.checkpoint.vert_attn_q[j];
                    }
                    let val = dot * inv_sqrt_sd;
                    v_scores[li] = val;
                    if val > max_vs {
                        max_vs = val;
                    }
                }
                let mut sum_vs = 0.0_f32;
                for s in &mut v_scores {
                    *s = (*s - max_vs).exp();
                    sum_vs += *s;
                }
                let mut g_vert = vec![0.0_f32; slot_dim];
                for (li, gl) in layer_gs.iter().enumerate() {
                    let wl = v_scores[li] / sum_vs.max(1e-8);
                    for j in 0..slot_dim {
                        g_vert[j] += wl * gl[j];
                    }
                }
                for i in 0..d {
                    let row = &self.checkpoint.vert_o_proj[i * slot_dim..(i + 1) * slot_dim];
                    let mut dot = 0.0_f32;
                    for j in 0..slot_dim {
                        dot += row[j] * g_vert[j];
                    }
                    x_resid[i] += dot;
                }
            }
            let mut ms = 0.0_f32;
            for &v in &x_resid {
                ms += v * v;
            }
            let inv_rms = 1.0 / (ms / (d as f32) + 1e-6).sqrt();
            for i in 0..d {
                y_t[i] = x_resid[i] * inv_rms * self.checkpoint.final_ln_gamma[i];
            }
        } else {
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
        }
        self.last_latent_y.copy_from_slice(&y_t);

        // 7. Dimension-matched DUCHESS un-embedding (lm_head: [V, d_ssm])
        //    Parallelized across CPU cores via zero-dep `std::thread::scope` with 4-way unrolled dot product.
        let mut logits = vec![0.0_f32; v];
        let damp = 1.0 / (1.0 + void_penalty.max(0.0));
        let lm_head = &self.checkpoint.lm_head;
        let dot_row = |row: &[f32], y: &[f32]| -> f32 {
            let mut s0 = 0.0_f32;
            let mut s1 = 0.0_f32;
            let mut s2 = 0.0_f32;
            let mut s3 = 0.0_f32;
            let chunks = d / 4;
            for c in 0..chunks {
                let b = c * 4;
                s0 += y[b] * row[b];
                s1 += y[b + 1] * row[b + 1];
                s2 += y[b + 2] * row[b + 2];
                s3 += y[b + 3] * row[b + 3];
            }
            let mut acc = (s0 + s1) + (s2 + s3);
            for i in (chunks * 4)..d {
                acc += y[i] * row[i];
            }
            acc * damp
        };
        if v >= 2048 {
            let n_threads = std::thread::available_parallelism()
                .map(|n| n.get().min(8))
                .unwrap_or(4);
            let chunk_size = (v + n_threads - 1) / n_threads;
            std::thread::scope(|s| {
                for (t_idx, out_chunk) in logits.chunks_mut(chunk_size).enumerate() {
                    let row_start = t_idx * chunk_size;
                    let y_ref = &y_t;
                    s.spawn(move || {
                        for (local_i, slot) in out_chunk.iter_mut().enumerate() {
                            let tok = row_start + local_i;
                            let row = &lm_head[tok * d..(tok + 1) * d];
                            *slot = dot_row(row, y_ref);
                        }
                    });
                }
            });
        } else {
            for (tok, slot) in logits.iter_mut().enumerate() {
                let row = &lm_head[tok * d..(tok + 1) * d];
                *slot = dot_row(row, &y_t);
            }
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

    /// Convenience end-to-end pure-Rust text generation: encodes `prompt` with
    /// `GraceBpeTokenizer`, projects prompt tokens onto `atlas` (if supplied),
    /// runs autoregressive decoding, and decodes the generated tokens.
    #[allow(clippy::too_many_arguments)]
    pub fn generate_text(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
    ) -> (String, GenerationResult, [f64; 4]) {
        let prompt_tokens = tokenizer.encode(prompt);
        let query_pos = atlas
            .map(|a| crate::atlas_loader::estimate_query_pos_from_tokens(a, &prompt_tokens, viewer_scope))
            .unwrap_or([0.0; 4]);
        let res = self.generate(
            &prompt_tokens,
            max_new_tokens,
            temperature,
            top_k,
            atlas,
            query_pos,
            viewer_scope,
        );
        let text = tokenizer.decode(&res.tokens);
        (text, res, query_pos)
    }

    /// Continues generation from the current warm recurrent state without resetting.
    #[allow(clippy::too_many_arguments)]
    pub fn generate_continuing(
        &mut self,
        prompt_tokens: &[u32],
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> GenerationResult {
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

    /// Continues pure-Rust text generation from the current warm recurrent state.
    #[allow(clippy::too_many_arguments)]
    pub fn generate_text_continuing(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
    ) -> (String, GenerationResult, [f64; 4]) {
        self.generate_text_continuing_guided(
            tokenizer,
            prompt,
            max_new_tokens,
            temperature,
            top_k,
            atlas,
            viewer_scope,
            GenerationConstraints::default(),
        )
    }

    /// Continues pure-Rust text generation with optional diegetic logit masking,
    /// repetition penalty, and Context Region steering vector guidance.
    /// Also returns `(prompt_mean_latent, gen_mean_latent)` for Context Region verification.
    #[allow(clippy::too_many_arguments)]
    pub fn generate_text_continuing_guided(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        constraints: GenerationConstraints<'_>,
    ) -> (String, GenerationResult, [f64; 4]) {
        let (text, res, qpos, _gen_lat) = self.generate_text_continuing_guided_with_latent(
            tokenizer,
            prompt,
            max_new_tokens,
            temperature,
            top_k,
            atlas,
            viewer_scope,
            constraints,
        );
        (text, res, qpos)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn generate_text_continuing_guided_with_latent(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        constraints: GenerationConstraints<'_>,
    ) -> (String, GenerationResult, [f64; 4], Vec<f32>) {
        let prompt_tokens = tokenizer.encode(prompt);
        let query_pos = atlas
            .map(|a| crate::atlas_loader::estimate_query_pos_from_tokens(a, &prompt_tokens, viewer_scope))
            .unwrap_or([0.0; 4]);
        let d = self.checkpoint.d_ssm as usize;
        let mut last_out = None;
        let mut max_void = 0.0_f32;
        let mut halted = false;

        for &tok in &prompt_tokens {
            let out = self.step_token(tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            last_out = Some(out);
        }

        let mut generated = Vec::with_capacity(max_new_tokens);
        let mut gen_lat_sum = vec![0.0_f32; d];
        let mut gen_lat_cnt = 0usize;
        let repeat_pen = if constraints.repeat_penalty > 1.0 {
            constraints.repeat_penalty
        } else {
            1.0
        };

        for _ in 0..max_new_tokens {
            let next_tok = match &mut last_out {
                Some(out) => {
                    if let Some(mask) = constraints.forbidden_token_mask {
                        for (i, &banned) in mask.iter().enumerate() {
                            if banned && i < out.logits.len() {
                                out.logits[i] = f32::NEG_INFINITY;
                            }
                        }
                    }
                    if repeat_pen > 1.0 {
                        let start = generated.len().saturating_sub(32);
                        for &prev in &generated[start..] {
                            let idx = prev as usize;
                            if idx < out.logits.len() && out.logits[idx].is_finite() {
                                if out.logits[idx] > 0.0 {
                                    out.logits[idx] /= repeat_pen;
                                } else {
                                    out.logits[idx] *= repeat_pen;
                                }
                            }
                        }
                    }
                    self.sample_token(&out.logits, temperature, top_k)
                }
                None => 0,
            };
            if tokenizer.eos_id() == Some(next_tok) {
                break;
            }
            generated.push(next_tok);
            let mut out = self.step_token(next_tok, atlas, query_pos, viewer_scope, 0.0);
            for i in 0..d {
                gen_lat_sum[i] += self.last_latent_y[i];
            }
            gen_lat_cnt += 1;
            if constraints.steering_gain > 0.0 {
                if let Some(sv) = constraints.context_steering_vec {
                    let g = constraints.steering_gain.clamp(0.0, 0.35);
                    let mut bias = vec![0.0_f32; d];
                    for i in 0..d.min(sv.len()) {
                        bias[i] = g * sv[i];
                    }
                    out.logits = self.compute_steered_logits(&bias, out.void_penalty);
                }
            }
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            if out.standing_wave_halted {
                halted = true;
                break;
            }
            last_out = Some(out);
        }
        if gen_lat_cnt > 0 {
            let inv = 1.0 / (gen_lat_cnt as f32);
            for v in &mut gen_lat_sum {
                *v *= inv;
            }
        }
        let text = tokenizer.decode(&generated);
        (
            text,
            GenerationResult {
                tokens: generated,
                halted_by_nodens: halted,
                max_void_penalty: max_void,
            },
            query_pos,
            gen_lat_sum,
        )
    }

    /// Stage 1 of the separated pipeline: ingests `prompt` into the current warm (or reset)
    /// engine state, computes its unit-normalized `prompt_latent_sig`, and packs a canonical
    /// 256-byte `GelePacket`.
    pub fn ingest_prompt_to_gele(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        ckpt_crc32: u32,
        atlas_rev: u32,
    ) -> IngestedPromptGele {
        let prompt_tokens = tokenizer.encode(prompt);
        let input_pos_4d = atlas
            .map(|a| crate::atlas_loader::estimate_query_pos_from_tokens(a, &prompt_tokens, viewer_scope))
            .unwrap_or([0.0; 4]);
        let d = self.checkpoint.d_ssm as usize;
        let mut lat_sum = vec![0.0_f32; d];
        for &tok in &prompt_tokens {
            let _ = self.step_token(tok, atlas, input_pos_4d, viewer_scope, 0.0);
            for i in 0..d {
                lat_sum[i] += self.last_latent_y[i];
            }
        }
        let norm = lat_sum.iter().map(|&v| v * v).sum::<f32>().sqrt();
        if norm > 1e-6 {
            let inv = 1.0 / norm;
            for v in &mut lat_sum {
                *v *= inv;
            }
        }
        let prefilled_state = self.capture_state();
        let key = crate::engram_cache::EngramCacheKey::new(&prompt_tokens, ckpt_crc32, atlas_rev);
        let packet = crate::engram_cache::pack_state_to_gele(
            &prefilled_state,
            key,
            key.prefix_hash,
            [0.0; 4],
            1.0,
            0.95,
        );
        let (up_trace, upthink_plan, contrastive_plan_sig, downthink_bias) =
            self.run_upthink_cycles(&self.last_latent_y, None, 0.0, key.prefix_hash);
        // Freeze Input latent summary + Upthink trace into Dedicated Output-to-Input Cross-Attn memory
        let mut xattn_mem = Vec::with_capacity(1 + up_trace.len());
        xattn_mem.push(lat_sum.clone());
        xattn_mem.extend(up_trace);
        self.set_cross_attn_memory(&xattn_mem);
        IngestedPromptGele {
            prompt_tokens,
            input_pos_4d,
            prompt_latent_sig: lat_sum,
            upthink_plan,
            contrastive_plan_sig,
            downthink_bias,
            packet,
            prefilled_state,
        }
    }

    /// Stage 2 of the separated pipeline: processes the ingested `GelePacket` against the
    /// `PortolanSplatAtlas` to wake top-3 Input Portolans and construct a Context Region frame.
    pub fn process_gele_against_portolans(
        ingested: &IngestedPromptGele,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        radius_4d: f32,
    ) -> PortolanContextFrame {
        let mut woken_input_portolans = Vec::new();
        let mut void_penalty = 0.0_f32;
        let mut steering_vec = ingested.prompt_latent_sig.clone();

        if let Some(a) = atlas {
            void_penalty = a.void_repulsion_penalty(ingested.input_pos_4d);
            for (pid, name, dist) in crate::atlas_loader::retrieve_top_anchors(a, ingested.input_pos_4d, viewer_scope, 3) {
                woken_input_portolans.push(WokenPortolan {
                    portolan_id: pid,
                    name,
                    distance: dist as f32,
                    hit_step: 0,
                    role: "input",
                });
            }
            let region_eval = a.evaluate_context_region(
                ingested.input_pos_4d,
                &ingested.prompt_latent_sig,
                viewer_scope,
            );
            if region_eval.matched_regions > 0 && !region_eval.steering_vec.is_empty() {
                for i in 0..steering_vec.len().min(region_eval.steering_vec.len()) {
                    steering_vec[i] = 0.7 * steering_vec[i] + 0.3 * region_eval.steering_vec[i];
                }
                let n = steering_vec.iter().map(|&v| v * v).sum::<f32>().sqrt();
                if n > 1e-6 {
                    for v in &mut steering_vec {
                        *v /= n;
                    }
                }
            }
        }

        PortolanContextFrame {
            woken_input_portolans,
            context_coords_4d: ingested.input_pos_4d,
            context_radius_4d: radius_4d,
            context_steering_vec: steering_vec,
            contrastive_target_sig: ingested.contrastive_plan_sig.clone(),
            void_penalty,
        }
    }

    /// Stage 3 of the separated pipeline: unwinds output tokens from the ingested state
    /// while dynamically waking Output Portolans hit during generation (every 4 tokens + final)
    /// and validating the final trajectory against the prompt's Context Region.
    #[allow(clippy::too_many_arguments)]
    pub fn unwind_with_live_portolan_waking(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        ingested: &IngestedPromptGele,
        frame: &PortolanContextFrame,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        constraints: GenerationConstraints<'_>,
        min_context_cos: f32,
    ) -> UnwindPipelineResult {
        let _ = self.restore_state(&ingested.prefilled_state);
        let d = self.checkpoint.d_ssm as usize;
        let mut cur_pos_4d = ingested.input_pos_4d;
        let mut woken_output_portolans: Vec<WokenPortolan> = Vec::new();
        let mut seen_out: Vec<u64> = frame.woken_input_portolans.iter().map(|w| w.portolan_id).collect();
        let mut generated = Vec::with_capacity(max_new_tokens);
        let mut gen_lat_sum = vec![0.0_f32; d];
        let mut max_void = frame.void_penalty;
        let mut halted = false;
        let mut prob_sum = 0.0_f32;
        let repeat_pen = if constraints.repeat_penalty > 1.0 {
            constraints.repeat_penalty
        } else {
            1.0
        };

        // Produce first output logits from last prompt token state
        let mut last_logits = {
            let lm_head = &self.checkpoint.lm_head;
            let v = self.checkpoint.vocab_size as usize;
            let y = &self.last_latent_y;
            let mut l = vec![0.0_f32; v];
            for (tok, slot) in l.iter_mut().enumerate() {
                let row = &lm_head[tok * d..(tok + 1) * d];
                let mut acc = 0.0_f32;
                for i in 0..d {
                    acc += y[i] * row[i];
                }
                *slot = acc;
            }
            l
        };

        for step in 0..max_new_tokens {
            if let Some(mask) = constraints.forbidden_token_mask {
                for (i, &banned) in mask.iter().enumerate() {
                    if banned && i < last_logits.len() {
                        last_logits[i] = f32::NEG_INFINITY;
                    }
                }
            }
            if repeat_pen > 1.0 {
                let start = generated.len().saturating_sub(32);
                for &prev in &generated[start..] {
                    let idx = prev as usize;
                    if idx < last_logits.len() && last_logits[idx].is_finite() {
                        if last_logits[idx] > 0.0 {
                            last_logits[idx] /= repeat_pen;
                        } else {
                            last_logits[idx] *= repeat_pen;
                        }
                    }
                }
            }
            if constraints.cfg_guidance_scale > 0.0 {
                let mut sum_l = 0.0_f64;
                let mut cnt_l = 0usize;
                for &v in &last_logits {
                    if v.is_finite() {
                        sum_l += v as f64;
                        cnt_l += 1;
                    }
                }
                if cnt_l > 0 {
                    let mean_l = (sum_l / (cnt_l as f64)) as f32;
                    let g = constraints.cfg_guidance_scale.clamp(0.0, 1.0);
                    for v in &mut last_logits {
                        if v.is_finite() {
                            *v += g * (*v - mean_l);
                        }
                    }
                }
            }
            let next_tok = self.sample_token(&last_logits, temperature, top_k);
            // Track sampled token probability for energy scoring
            {
                let mut max_l = f32::NEG_INFINITY;
                for &v in &last_logits {
                    if v.is_finite() && v > max_l {
                        max_l = v;
                    }
                }
                if max_l.is_finite() {
                    let mut denom = 0.0_f32;
                    for &v in &last_logits {
                        if v.is_finite() {
                            denom += (v - max_l).exp();
                        }
                    }
                    let chosen = last_logits.get(next_tok as usize).copied().unwrap_or(max_l);
                    if denom > 1e-8 && chosen.is_finite() {
                        prob_sum += ((chosen - max_l).exp() / denom).clamp(0.0, 1.0);
                    }
                }
            }
            generated.push(next_tok);

            let out = self.step_token(next_tok, atlas, cur_pos_4d, viewer_scope, 0.0);
            if constraints.steering_gain > 0.0 && !frame.context_steering_vec.is_empty() {
                let g = constraints.steering_gain.clamp(0.0, 0.35);
                for i in 0..d.min(frame.context_steering_vec.len()) {
                    self.last_latent_y[i] = (1.0 - g) * self.last_latent_y[i] + g * frame.context_steering_vec[i];
                }
            }
            for i in 0..d {
                gen_lat_sum[i] += self.last_latent_y[i];
            }
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }

            // Dynamically wake Output Portolans hit every 4 tokens (and on final token)
            if let Some(a) = atlas {
                if (step + 1) % 4 == 0 || step + 1 == max_new_tokens {
                    let win_start = generated.len().saturating_sub(8);
                    let win_pos = crate::atlas_loader::estimate_query_pos_from_tokens(
                        a,
                        &generated[win_start..],
                        viewer_scope,
                    );
                    for k in 0..4 {
                        cur_pos_4d[k] = 0.5 * cur_pos_4d[k] + 0.5 * win_pos[k];
                    }
                    for (pid, name, dist) in crate::atlas_loader::retrieve_top_anchors(a, cur_pos_4d, viewer_scope, 2) {
                        if !seen_out.contains(&pid) {
                            seen_out.push(pid);
                            woken_output_portolans.push(WokenPortolan {
                                portolan_id: pid,
                                name,
                                distance: dist as f32,
                                hit_step: step + 1,
                                role: "output",
                            });
                        }
                    }
                }
            }

            if out.standing_wave_halted {
                halted = true;
                break;
            }
            last_logits = out.logits;
        }

        if !generated.is_empty() {
            let inv = 1.0 / (generated.len() as f32);
            for v in &mut gen_lat_sum {
                *v *= inv;
            }
        }
        let mut context_eval = t13_grace_memory::evaluate_ephemeral_context_region(
            frame.context_coords_4d,
            frame.context_radius_4d,
            &frame.contrastive_target_sig,
            min_context_cos,
            cur_pos_4d,
            &self.project_contrastive_answer(&gen_lat_sum),
        );
        let hit_void_portolan = max_void >= 0.5
            || frame.woken_input_portolans.iter().any(|w| w.name.to_ascii_lowercase().contains("void"))
            || woken_output_portolans.iter().any(|w| w.name.to_ascii_lowercase().contains("void"));
        if hit_void_portolan {
            context_eval.in_region = false;
        }
        let stopped_by_eos = tokenizer.eos_id().map(|e| generated.last().copied() == Some(e)).unwrap_or(false);
        let mean_token_prob = if !generated.is_empty() {
            prob_sum / (generated.len() as f32)
        } else {
            0.0
        };
        let repeat_ratio = if generated.len() >= 3 {
            let mut seen = std::collections::HashSet::new();
            let total = generated.len() - 2;
            for w in generated.windows(3) {
                seen.insert((w[0], w[1], w[2]));
            }
            1.0 - (seen.len() as f32 / total as f32)
        } else {
            0.0
        };
        let text = tokenizer.decode(&generated);
        UnwindPipelineResult {
            text,
            generation: GenerationResult {
                tokens: generated,
                halted_by_nodens: halted,
                max_void_penalty: max_void,
            },
            gen_latent_sig: gen_lat_sum,
            final_pos_4d: cur_pos_4d,
            woken_output_portolans,
            context_eval,
            mean_token_prob,
            repeat_ratio,
            hit_void_portolan,
            stopped_by_eos,
            upthink_steps: self.checkpoint.upthink_steps,
            contrastive_space: self.has_upthink(),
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

    #[test]
    fn capture_restore_and_continuing_generation_are_bit_exact() {
        let ckpt = GraceCheckpoint::deterministic_init(32, 4, 64, 2, 77);
        let mut e_full = GraceInferenceEngine::new(ckpt.clone(), 123).unwrap();
        let mut e_split = GraceInferenceEngine::new(ckpt, 123).unwrap();

        let prefix = [1u32, 4, 7, 11];
        let cont = [2u32, 9];

        let _ = e_full.prefill_tokens(&prefix, None, [0.0; 4], ScopeLevel::Player);
        let out_full = e_full.generate_continuing(&cont, 6, 0.0, 1, None, [0.0; 4], ScopeLevel::Player);

        let _ = e_split.prefill_tokens(&prefix, None, [0.0; 4], ScopeLevel::Player);
        let snap = e_split.capture_state();
        e_split.reset_state();
        e_split.restore_state(&snap).unwrap();
        let out_split = e_split.generate_continuing(&cont, 6, 0.0, 1, None, [0.0; 4], ScopeLevel::Player);

        assert_eq!(out_full.tokens, out_split.tokens);
    }
}
