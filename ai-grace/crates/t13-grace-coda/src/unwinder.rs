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
        Ok(Self {
            checkpoint,
            ssm_state: vec![0.0_f32; d],
            portolan_states: vec![0.0_f32; ps_len],
            conv_buf: vec![0.0_f32; conv_len],
            conv_pos: vec![0usize; conv_pos_len],
            meta_states: vec![0.0_f32; meta_len],
            meta_states_med: vec![0.0_f32; meta_med_len],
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
        self.last_latent_y.fill(0.0);
        self.position = 0;
        self.nodens.reset();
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
        self.position = state.position;
        self.nodens.reset();
        Ok(())
    }

    /// Hotswaps an NPC's compact 256-byte `GelePacket` directly into the engine's
    /// recurrent state in `< 0.05 ms` without re-prefilling establishing tokens.
    pub fn hotswap_npc_gele(&mut self, pkt: &t13_grace_core::GelePacket, blend: f32) {
        let w = blend.clamp(0.0, 1.0);
        let keep = 1.0 - w;
        for (i, slot) in self.last_latent_y.iter_mut().enumerate() {
            *slot = keep * (*slot) + w * pkt.multivector_channels[i % 16];
        }
        for (i, slot) in self.ssm_state.iter_mut().enumerate() {
            *slot = keep * (*slot) + w * pkt.multivector_channels[i % 16];
        }
        for (i, slot) in self.portolan_states.iter_mut().enumerate() {
            *slot = keep * (*slot) + w * pkt.meta_kv[i % 16];
        }
        for (i, slot) in self.meta_states.iter_mut().enumerate() {
            *slot = keep * (*slot) + w * pkt.meta_kv[i % 16];
        }
        for (i, slot) in self.meta_states_med.iter_mut().enumerate() {
            *slot = keep * (*slot) + w * pkt.meta_kv[i % 16];
        }
        let pos = pkt.p_code.h_genome[3] as usize;
        if pos > 0 && pos <= 4096 {
            self.position = pos;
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
        if let Some(portolan_atlas) = atlas {
            let (_, metric_rotor) =
                portolan_atlas.blend_metric_rotor(query_pos, viewer_scope, Bivector4D::ZERO);
            bank.apply_rotors_reversible(&[metric_rotor]);
            void_penalty = portolan_atlas.void_repulsion_penalty(query_pos);
        }

        // 4. Stacked reversible Cl(4,0) rotor layers + equivariant Grade-Norm SiLU gate
        //    (V4 runs Per-Layer Cross-Portolan Attention SSM when `num_portolan_slots > 0`)
        let p_slots = self.checkpoint.num_portolan_slots as usize;
        let slot_dim = self.checkpoint.slot_dim as usize;
        let key_dim = self.checkpoint.key_dim as usize;
        let use_v6 = key_dim > 0 && !self.checkpoint.portolan_keys.is_empty();
        let use_cp = p_slots > 0 && slot_dim > 0 && (!self.checkpoint.cp_route_w.is_empty() || use_v6);
        let mut x_resid = emb_row.to_vec();
        let mut layer_gs: Vec<Vec<f32>> = if use_v6 { Vec::with_capacity(l) } else { Vec::new() };
        for layer in 0..l {
            if use_cp {
                let mut ms = 0.0_f32;
                for &v in &x_resid {
                    ms += v * v;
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
        let prompt_tokens = tokenizer.encode(prompt);
        let query_pos = atlas
            .map(|a| crate::atlas_loader::estimate_query_pos_from_tokens(a, &prompt_tokens, viewer_scope))
            .unwrap_or([0.0; 4]);
        let res = self.generate_continuing(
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
