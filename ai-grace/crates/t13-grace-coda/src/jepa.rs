//! Clifford-JEPA latent option & card-play decision engine (`CliffordJepaPredictor`).
//!
//! Scores finite T13 candidate options (card play from hand, Sway spend, Plot beats,
//! Stances) directly in `Cl(4,0)` + SSM latent space and stacked 4D Portolan space
//! **without decoding a single text token**.

use t13_grace_core::ScopeLevel;
use t13_grace_memory::{minkowski_distance_4d, PortolanSplatAtlas};

use crate::unwinder::GraceInferenceEngine;

/// Candidate gameplay/narrative action proposed by T13's deterministic rules engine.
#[derive(Clone, Debug)]
pub struct JepaCandidateOption {
    pub option_id: String,
    pub option_tokens: Vec<u32>,
    /// Optional explicit Portolan displacement; `[0.0; 4]` uses pure latent displacement.
    pub predicted_portolan_offset: [f64; 4],
    /// Normalized harmonic score from `T13AgenticGematriaBridge` in `[-1.0, 1.0]`.
    pub gematria_harmonic_score: f32,
    /// Minimum viewer scope required to see/evaluate this option (`3=ref` hidden from players).
    pub required_scope: ScopeLevel,
}

/// Energy target for ranking candidate options in latent + Portolan space.
#[derive(Clone, Debug)]
pub struct JepaDecisionGoal {
    /// Target post-SSM latent vector (`len == d_ssm`, or empty to score by Portolan coords only).
    pub target_latent: Vec<f32>,
    pub goal_portolan_coords: [f64; 4],
    pub latent_weight: f32,
    pub portolan_weight: f32,
    pub void_weight: f32,
    pub harmonic_weight: f32,
}

impl Default for JepaDecisionGoal {
    fn default() -> Self {
        Self {
            target_latent: Vec::new(),
            goal_portolan_coords: [0.0; 4],
            latent_weight: 1.0,
            portolan_weight: 1.0,
            void_weight: 2.0,
            harmonic_weight: 0.5,
        }
    }
}

/// Scored candidate option (lower `total_energy` = better alignment with goal).
#[derive(Clone, Debug, PartialEq)]
pub struct JepaScoredOption {
    pub option_id: String,
    pub total_energy: f32,
    pub latent_l2_sq: f32,
    pub minkowski_dist_sq: f32,
    pub void_penalty: f32,
    pub harmonic_bonus: f32,
    pub predicted_coords: [f64; 4],
}

pub struct CliffordJepaPredictor;

impl CliffordJepaPredictor {
    /// Ranks legal T13 candidate options using shared context prefill + zero-generation
    /// latent Clifford/SSM transitions + Portolan Minkowski/Void/Gematria energy scoring.
    pub fn rank_options(
        engine: &mut GraceInferenceEngine,
        context_tokens: &[u32],
        candidates: &[JepaCandidateOption],
        goal: &JepaDecisionGoal,
        atlas: Option<&PortolanSplatAtlas>,
        base_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> Vec<JepaScoredOption> {
        engine.reset_state();
        for &tok in context_tokens {
            let _ = engine.step_token(tok, atlas, base_pos, viewer_scope, 0.0);
        }

        // Snapshot context state so every candidate branches from the exact same latent state.
        let snap_ssm = engine.ssm_state.clone();
        let snap_latent = engine.last_latent_y.clone();
        let snap_pos = engine.position;
        let snap_nodens = engine.nodens.clone();

        let mut scored = Vec::with_capacity(candidates.len());
        for cand in candidates {
            // Strictly enforce `scopes.json` privacy (e.g., never leak 3=ref options to players).
            if cand.required_scope > viewer_scope {
                continue;
            }

            engine.ssm_state.copy_from_slice(&snap_ssm);
            engine.last_latent_y.copy_from_slice(&snap_latent);
            engine.position = snap_pos;
            engine.nodens = snap_nodens.clone();

            for &tok in &cand.option_tokens {
                let _ = engine.step_token(tok, atlas, base_pos, viewer_scope, 0.0);
            }

            let z_next = &engine.last_latent_y;
            let z_norm = z_next
                .iter()
                .map(|v| v * v)
                .sum::<f32>()
                .sqrt()
                .max(1e-6);

            let mut pred_coords = base_pos;
            for a in 0..4 {
                let latent_disp = if a < z_next.len() {
                    (z_next[a] / z_norm) as f64
                } else {
                    0.0
                };
                pred_coords[a] += latent_disp + cand.predicted_portolan_offset[a];
            }

            let latent_l2_sq = if !goal.target_latent.is_empty() {
                let n = z_next.len().min(goal.target_latent.len()).max(1);
                let mut sum = 0.0_f32;
                for i in 0..n {
                    let d = z_next[i] - goal.target_latent[i];
                    sum += d * d;
                }
                sum / (n as f32)
            } else {
                0.0
            };

            let m_dist = minkowski_distance_4d(pred_coords, goal.goal_portolan_coords, 1.0) as f32;
            let minkowski_dist_sq = m_dist * m_dist;
            let void_penalty = atlas
                .map(|a| a.void_repulsion_penalty(pred_coords))
                .unwrap_or(0.0);
            let harmonic_bonus = cand.gematria_harmonic_score.clamp(-1.0, 1.0);

            let total_energy = goal.latent_weight * latent_l2_sq
                + goal.portolan_weight * minkowski_dist_sq
                + goal.void_weight * void_penalty
                - goal.harmonic_weight * harmonic_bonus;

            scored.push(JepaScoredOption {
                option_id: cand.option_id.clone(),
                total_energy,
                latent_l2_sq,
                minkowski_dist_sq,
                void_penalty,
                harmonic_bonus,
                predicted_coords: pred_coords,
            });
        }

        // Restore engine to post-context snapshot.
        engine.ssm_state = snap_ssm;
        engine.last_latent_y = snap_latent;
        engine.position = snap_pos;
        engine.nodens = snap_nodens;

        scored.sort_by(|a, b| {
            a.total_energy
                .total_cmp(&b.total_energy)
                .then_with(|| a.option_id.cmp(&b.option_id))
        });
        scored
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use t13_grace_memory::{
        PortolanChainAddress, PortolanFrameNode, SplatProvenance, StructuralSplat,
        StructuralSplatKind,
    };

    use crate::checkpoint::GraceCheckpoint;

    #[test]
    fn jepa_ranks_goal_aligned_card_avoids_void_and_redacts_referee_options() {
        let ckpt = GraceCheckpoint::deterministic_init(32, 4, 64, 2, 77);
        let mut engine = GraceInferenceEngine::new(ckpt, 13).unwrap();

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
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 99,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::Void {
                        coords: [5.0, 0.0, 0.0, 0.0],
                        negative_opacity: 10.0,
                        radius: 2.0,
                    },
                    provenance: SplatProvenance {
                        creator: "firewall".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: "forbidden contradiction zone".into(),
                        verified_independently: true,
                        scope: ScopeLevel::Public,
                    },
                },
                None,
            )
            .unwrap();

        let candidates = vec![
            JepaCandidateOption {
                option_id: "card_harmonic_lead".into(),
                option_tokens: vec![2, 4],
                predicted_portolan_offset: [1.0, 0.0, 0.0, 0.0],
                gematria_harmonic_score: 0.9,
                required_scope: ScopeLevel::Player,
            },
            JepaCandidateOption {
                option_id: "card_void_trap".into(),
                option_tokens: vec![3, 5],
                predicted_portolan_offset: [5.0, 0.0, 0.0, 0.0],
                gematria_harmonic_score: 0.2,
                required_scope: ScopeLevel::Player,
            },
            JepaCandidateOption {
                option_id: "card_referee_secret".into(),
                option_tokens: vec![1],
                predicted_portolan_offset: [1.0, 0.0, 0.0, 0.0],
                gematria_harmonic_score: 1.0,
                required_scope: ScopeLevel::Referee,
            },
        ];

        let goal = JepaDecisionGoal {
            goal_portolan_coords: [1.0, 0.0, 0.0, 0.0],
            ..Default::default()
        };

        let ranked_player = CliffordJepaPredictor::rank_options(
            &mut engine,
            &[1, 6],
            &candidates,
            &goal,
            Some(&atlas),
            [0.0; 4],
            ScopeLevel::Player,
        );
        assert_eq!(ranked_player.len(), 2, "Referee option must be filtered for Player");
        assert_eq!(ranked_player[0].option_id, "card_harmonic_lead");
        assert!(ranked_player[1].void_penalty > 5.0);
        assert!(ranked_player[0].total_energy < ranked_player[1].total_energy);
    }
}
