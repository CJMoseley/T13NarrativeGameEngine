//! Hybrid CPU-RAM + GPU inference executor combining `GraceInferenceEngine`,
//! `DemandPagedSplatStreamer` (Ring 0-2 Hot LRU working set in System RAM),
//! and `HybridComputeBackend` (GPU tiled-GEMM when active, CPU fallback otherwise).

use t13_grace_algebra::contrastive_decode_logits;
use t13_grace_core::ScopeLevel;
use t13_grace_kernels::HybridComputeBackend;
use t13_grace_memory::{DemandPagedSplatStreamer, StreamedSplatTile};

use crate::unwinder::GraceInferenceEngine;

pub struct HybridCpuGpuInferenceExecutor {
    pub engine: GraceInferenceEngine,
    pub streamer: DemandPagedSplatStreamer,
    pub backend: HybridComputeBackend,
}

impl HybridCpuGpuInferenceExecutor {
    pub fn new(
        engine: GraceInferenceEngine,
        streamer: DemandPagedSplatStreamer,
        max_gpu_arena_bytes: usize,
    ) -> Self {
        Self {
            engine,
            streamer,
            backend: HybridComputeBackend::init(max_gpu_arena_bytes),
        }
    }

    /// Executes `[batch, d_ssm] x [vocab_size, d_ssm]^T` via `HybridComputeBackend::matmul_nt`.
    pub fn batched_lm_head_readout(&mut self, hidden_states: &[f32], batch: usize) -> Vec<f32> {
        let d_ssm = self.engine.checkpoint.d_ssm as usize;
        let vocab_size = self.engine.checkpoint.vocab_size as usize;
        if batch == 0 || d_ssm == 0 || vocab_size == 0 {
            return Vec::new();
        }
        let lm_head = if self.engine.checkpoint.tied_embeddings
            || self.engine.checkpoint.lm_head.is_empty()
        {
            &self.engine.checkpoint.embed_proj
        } else {
            &self.engine.checkpoint.lm_head
        };
        self.backend
            .matmul_nt(hidden_states, lm_head, batch, vocab_size, d_ssm)
    }

    /// Streams the active Ring 0-2 Portolan tile from System RAM, executes `lm_head`
    /// via `HybridComputeBackend`, applies `tile.edge_log_priors` + DoLa
    /// (`contrastive_decode_logits`) + `tile.void_penalty` damping, and returns
    /// generated token IDs alongside the active `StreamedSplatTile`.
    pub fn generate_hybrid_text_ids(
        &mut self,
        prompt_tokens: &[u32],
        max_new_tokens: usize,
        viewer_scope: ScopeLevel,
        markov_cap: f32,
    ) -> (Vec<u32>, StreamedSplatTile) {
        let mut generated = Vec::with_capacity(max_new_tokens);
        let mut context: Vec<u32> = prompt_tokens.to_vec();
        let d_ssm = self.engine.checkpoint.d_ssm as usize;
        let vocab_size = self.engine.checkpoint.vocab_size as usize;

        let mut last_tile =
            self.streamer
                .stream_tile_for_tokens(&context, viewer_scope, markov_cap);

        if d_ssm == 0 || vocab_size == 0 || max_new_tokens == 0 {
            return (generated, last_tile);
        }

        let mut hidden = vec![0.0_f32; d_ssm];
        let mut shallow_hidden = vec![0.0_f32; d_ssm];

        for _ in 0..max_new_tokens {
            let tile = self
                .streamer
                .stream_tile_for_tokens(&context, viewer_scope, markov_cap);

            // Build a deterministic context hidden state from token embeddings + metric rotor scalar.
            hidden.fill(0.0);
            shallow_hidden.fill(0.0);
            let rotor_scale = tile.metric_rotor.scalar.clamp(0.25, 2.0);
            if !context.is_empty() {
                let last_idx = (context[context.len() - 1] as usize) % vocab_size;
                let last_row =
                    &self.engine.checkpoint.embed_proj[last_idx * d_ssm..(last_idx + 1) * d_ssm];
                for i in 0..d_ssm {
                    shallow_hidden[i] = last_row[i];
                }
                let inv_len = 1.0 / (context.len().min(8) as f32);
                let start = context.len().saturating_sub(8);
                for &tok in &context[start..] {
                    let idx = (tok as usize) % vocab_size;
                    let row = &self.engine.checkpoint.embed_proj[idx * d_ssm..(idx + 1) * d_ssm];
                    for i in 0..d_ssm {
                        hidden[i] += row[i] * inv_len * rotor_scale;
                    }
                }
            }

            let deep_logits = self.batched_lm_head_readout(&hidden, 1);
            let shallow_logits = self.batched_lm_head_readout(&shallow_hidden, 1);

            let mut logits = contrastive_decode_logits(&deep_logits, &shallow_logits, 0.25, 0.05);

            // Apply Ring 0-2 Edge (0xC1) log-priors and attached token priors.
            for &(tok_id, bonus) in &tile.edge_log_priors {
                let idx = tok_id as usize;
                if idx < logits.len() && logits[idx].is_finite() {
                    logits[idx] += bonus;
                }
            }

            // Apply Void penalty damping so contradictory manifolds flatten logits.
            if tile.void_penalty > 0.0 {
                let damp = 1.0 / (1.0 + tile.void_penalty);
                for l in &mut logits {
                    if l.is_finite() {
                        *l *= damp;
                    }
                }
            }

            // Argmax selection with deterministic tie-breaking.
            let mut best_tok = 0usize;
            let mut best_val = f32::NEG_INFINITY;
            for (idx, &val) in logits.iter().enumerate() {
                if val > best_val {
                    best_val = val;
                    best_tok = idx;
                }
            }

            let next_id = best_tok as u32;
            generated.push(next_id);
            context.push(next_id);
            last_tile = tile;
        }

        (generated, last_tile)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use t13_grace_algebra::{Multivector4D, Rotor4D};
    use t13_grace_memory::{
        CascadingReferentPyramid, EdgeRelationKind, EdgeThresholdMode, PortolanChainAddress,
        PortolanFrameNode, PortolanSplatAtlas, SplatOriginKind, SplatProvenance, StructuralSplat,
        StructuralSplatKind,
    };

    use crate::checkpoint::GraceCheckpoint;

    fn tiny_checkpoint() -> GraceCheckpoint {
        let vocab_size = 8u32;
        let d_ssm = 4u32;
        let mut embed_proj = vec![0.0_f32; (vocab_size * d_ssm) as usize];
        for v in 0..vocab_size as usize {
            for d in 0..d_ssm as usize {
                embed_proj[v * d_ssm as usize + d] =
                    ((v + 1) as f32 * 0.1) * ((d + 1) as f32 * 0.25);
            }
        }
        let lm_head = embed_proj.clone();
        GraceCheckpoint {
            vocab_size,
            num_channels: 1,
            d_ssm,
            num_layers: 1,
            mix_rank: 0,
            littlebit2_rank: 0,
            num_portolan_slots: 0,
            slot_dim: 0,
            tied_embeddings: false,
            grade_biases: [0.0; 5],
            layer_bivectors: vec![[0.0; 6]],
            ssm_a: vec![-1.0; d_ssm as usize],
            ssm_b: vec![0.1; d_ssm as usize],
            ssm_c: vec![0.1; d_ssm as usize],
            ssm_d: vec![1.0; d_ssm as usize],
            ssm_delta_w: Vec::new(),
            jepa_action_head: Vec::new(),
            layer_mix_u: Vec::new(),
            layer_mix_v: Vec::new(),
            cp_route_w: Vec::new(),
            cp_ssm_a: Vec::new(),
            cp_ssm_delta_w: Vec::new(),
            cp_in_proj: Vec::new(),
            cp_q_proj: Vec::new(),
            cp_o_proj: Vec::new(),
            ln_gamma: Vec::new(),
            final_ln_gamma: Vec::new(),
            conv_w: Vec::new(),
            meta_proj_w: Vec::new(),
            meta_ssm_a: Vec::new(),
            key_dim: 0,
            portolan_keys: Vec::new(),
            tree_bias: Vec::new(),
            cp_route_q: Vec::new(),
            meta_ssm_a_med: Vec::new(),
            vert_attn_q: Vec::new(),
            vert_o_proj: Vec::new(),
            n_heads: 0,
            n_kv_heads: 0,
            swa_window: 0,
            num_experts: 0,
            expert_rank: 0,
            expert_top_k: 0,
            attn_ln_gamma: Vec::new(),
            ffn_ln_gamma: Vec::new(),
            exp_router_w: Vec::new(),
            attn_q_proj: Vec::new(),
            attn_k_proj: Vec::new(),
            attn_v_proj: Vec::new(),
            attn_o_proj: Vec::new(),
            ffn_gate: Vec::new(),
            ffn_up: Vec::new(),
            ffn_down: Vec::new(),
            exp_v: Vec::new(),
            exp_u: Vec::new(),
            upthink_steps: 0,
            upthink_dim: 0,
            upthink_ln_gamma: Vec::new(),
            upthink_plan_ln_gamma: Vec::new(),
            loop_gate: Vec::new(),
            upthink_gate_w: Vec::new(),
            upthink_up_w: Vec::new(),
            upthink_down_w: Vec::new(),
            contrast_plan_proj: Vec::new(),
            contrast_ans_proj: Vec::new(),
            downthink_proj: Vec::new(),
            xattn_ln_gamma: Vec::new(),
            xattn_q_proj: Vec::new(),
            xattn_k_proj: Vec::new(),
            xattn_v_proj: Vec::new(),
            xattn_o_proj: Vec::new(),
            embed_proj,
            lm_head,
        }
    }

    fn tiny_atlas() -> PortolanSplatAtlas {
        let mut atlas = PortolanSplatAtlas::new();
        atlas
            .insert_portolan(
                PortolanFrameNode {
                    portolan_id: 1,
                    shard_id: 0,
                    coords: [0.0, 0.0, 0.0, 0.0],
                    stacking_axis: 0,
                    shared_dim_id: 0,
                    chain_addr: PortolanChainAddress::default(),
                    neighbor_rings: Vec::new(),
                    pheromone_density: 0.0,
                    standing_wave_energy: 0.0,
                },
                None,
            )
            .unwrap();
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 10,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::PureMetric {
                        multivector: Multivector4D { blades: [0.0; 16] },
                        curvature_constant: 0.0,
                        influence_radius: 1.0,
                        coords: [0.0, 0.0, 0.0, 0.0],
                        pyramid: CascadingReferentPyramid::default(),
                    },
                    provenance: SplatProvenance {
                        creator: "test".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: String::new(),
                        verified_independently: true,
                        scope: ScopeLevel::Player,
                        content_tag: t13_grace_core::SplatContentTag::default(),

                        origin_kind: SplatOriginKind::Unknown,
                        source_ref: String::new(),
                        first_seen_step: 0,
                        context_hash: 0,
                    },
                },
                None,
            )
            .unwrap();
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 11,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::Edge {
                        from_portolan_id: 1,
                        from_splat_id: 10,
                        to_portolan_id: 1,
                        to_splat_id: 10,
                        relation: EdgeRelationKind::Next,
                        threshold: EdgeThresholdMode::Structural,
                        transition_prob: 0.8,
                        rotor: Rotor4D::IDENTITY,
                        target_token_id: Some(3),
                    },
                    provenance: SplatProvenance {
                        creator: "test".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: String::new(),
                        verified_independently: true,
                        scope: ScopeLevel::Player,
                        content_tag: t13_grace_core::SplatContentTag::default(),

                        origin_kind: SplatOriginKind::Unknown,
                        source_ref: String::new(),
                        first_seen_step: 0,
                        context_hash: 0,
                    },
                },
                None,
            )
            .unwrap();
        atlas
    }

    #[test]
    fn batched_lm_head_and_hybrid_generate_work() {
        let ckpt = tiny_checkpoint();
        let atlas = tiny_atlas();
        let streamer = DemandPagedSplatStreamer::from_atlas(&atlas, 7);
        let engine = GraceInferenceEngine::new(ckpt, 42).unwrap();
        let mut exec = HybridCpuGpuInferenceExecutor::new(engine, streamer, 16 * 1024 * 1024);

        let hidden = vec![1.0_f32, 0.5, 0.25, 0.1, 0.2, 0.4, 0.6, 0.8];
        let logits = exec.batched_lm_head_readout(&hidden, 2);
        assert_eq!(logits.len(), 2 * 8);

        let (tokens, tile) = exec.generate_hybrid_text_ids(&[1, 2], 4, ScopeLevel::Player, 0.5);
        assert_eq!(tokens.len(), 4);
        assert_eq!(tile.primary_portolan_id, 1);
        assert!(tile.edge_log_priors.iter().any(|&(t, _)| t == 3));
    }
}
