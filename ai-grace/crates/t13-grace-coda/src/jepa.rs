//! Clifford-JEPA latent option & embodied NPC decision engine (`CliffordJepaPredictor`).
//!
//! Scores finite T13 candidate options (navigation, combat attack/defense, speech choices,
//! emotional/psychosocial shifts, card play from hand, and multi-step environment
//! problem-solving) directly in `Cl(4,0)` + SSM latent space and stacked 4D Portolan space
//! **without decoding a single text token**.

use t13_grace_core::ScopeLevel;
use t13_grace_memory::{minkowski_distance_4d, PortolanSplatAtlas};

use crate::unwinder::GraceInferenceEngine;

/// Primary embodied NPC / T13 gameplay action domains scored by `CliffordJepaPredictor`.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum NpcActionDomain {
    Navigation,
    CombatAttack,
    SpeechChoice,
    EmotionalShift,
    CardPlay,
    EnvironmentSolve,
}

impl NpcActionDomain {
    pub const ALL: [Self; 6] = [
        Self::Navigation,
        Self::CombatAttack,
        Self::SpeechChoice,
        Self::EmotionalShift,
        Self::CardPlay,
        Self::EnvironmentSolve,
    ];

    #[inline]
    pub const fn as_index(self) -> usize {
        match self {
            Self::Navigation => 0,
            Self::CombatAttack => 1,
            Self::SpeechChoice => 2,
            Self::EmotionalShift => 3,
            Self::CardPlay => 4,
            Self::EnvironmentSolve => 5,
        }
    }

    #[inline]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Navigation => "Navigation",
            Self::CombatAttack => "CombatAttack",
            Self::SpeechChoice => "SpeechChoice",
            Self::EmotionalShift => "EmotionalShift",
            Self::CardPlay => "CardPlay",
            Self::EnvironmentSolve => "EnvironmentSolve",
        }
    }
}

/// Hardware-scaled perception tiers feeding the **same** `Cl(4,0)` + Portolan JEPA frame.
#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum SensorComputeTier {
    /// Modest CPU/GPU: 8 radial distance/occlusion probes + kinematics.
    Tier0DistanceProbes = 0,
    /// Adds 4D emotional appraisal (`[valence, arousal, dominance, trust]`) + Gematria harmony.
    Tier1Psychosocial = 1,
    /// Adds local tactical cover/threat affordance summary.
    Tier2TacticalGrid = 2,
    /// Powerful local or offloaded GPU: projects camera/viewport patch latents.
    Tier3CameraVisionLatent = 3,
}

impl SensorComputeTier {
    /// Selects the highest sustainable perception tier for available VRAM and governor pressure.
    pub fn select_for_hardware(available_vram_mib: u64, system_pressure: f32) -> Self {
        if system_pressure > 0.80 || available_vram_mib < 2048 {
            Self::Tier0DistanceProbes
        } else if available_vram_mib < 4096 {
            Self::Tier1Psychosocial
        } else if available_vram_mib < 8192 {
            Self::Tier2TacticalGrid
        } else {
            Self::Tier3CameraVisionLatent
        }
    }
}

/// Multi-modal sensor frame conditioned on the active `SensorComputeTier`.
#[derive(Clone, Debug)]
pub struct EmbodiedSensorFrame {
    pub active_tier: SensorComputeTier,
    /// 8 radial normalized clearance rays around the agent (`0.0 = blocked`, `1.0 = clear`).
    pub distance_probes_8: [f32; 8],
    pub target_rel_pos: [f64; 4],
    /// `[valence, arousal, dominance, trust]` in `[-1.0, 1.0]`.
    pub emotional_state: [f32; 4],
    /// Local tactical grid summary (used when `active_tier >= Tier2TacticalGrid`).
    pub tactical_affordances: Vec<f32>,
    /// Camera/viewport patch latent (used when `active_tier >= Tier3CameraVisionLatent`).
    pub vision_camera_latent: Vec<f32>,
}

impl Default for EmbodiedSensorFrame {
    fn default() -> Self {
        Self {
            active_tier: SensorComputeTier::Tier0DistanceProbes,
            distance_probes_8: [1.0; 8],
            target_rel_pos: [0.0; 4],
            emotional_state: [0.0; 4],
            tactical_affordances: Vec::new(),
            vision_camera_latent: Vec::new(),
        }
    }
}

impl EmbodiedSensorFrame {
    /// Deterministically quantizes active sensor channels (up to `self.active_tier`)
    /// into structured token IDs within `0..vocab_size` to condition `GraceInferenceEngine`.
    pub fn encode_sensor_tokens(&self, vocab_size: u32) -> Vec<u32> {
        let v = vocab_size.max(16);
        let base_slot = v.saturating_sub(64);
        let quant = |x: f32, lo: f32, hi: f32, bins: u32| -> u32 {
            let t = ((x - lo) / (hi - lo).max(1e-6)).clamp(0.0, 1.0);
            ((t * (bins.saturating_sub(1) as f32)).round() as u32) % v
        };

        let mut tokens = Vec::with_capacity(20);
        // Tier 0: 8 radial distance probes (always included)
        for (i, &probe) in self.distance_probes_8.iter().enumerate() {
            let bin = quant(probe, 0.0, 1.0, 4);
            tokens.push((base_slot + (i as u32 * 4) + bin) % v);
        }
        // Tier 1: 4D emotional/psychosocial appraisal
        if self.active_tier >= SensorComputeTier::Tier1Psychosocial {
            for (i, &e) in self.emotional_state.iter().enumerate() {
                let bin = quant(e, -1.0, 1.0, 4);
                tokens.push((base_slot + 32 + (i as u32 * 4) + bin) % v);
            }
        }
        // Tier 2: compact tactical affordances (up to 4 pooled values)
        if self.active_tier >= SensorComputeTier::Tier2TacticalGrid {
            for (i, &val) in self.tactical_affordances.iter().take(4).enumerate() {
                let bin = quant(val, -1.0, 1.0, 4);
                tokens.push((base_slot + 48 + (i as u32 * 4) + bin) % v);
            }
        }
        // Tier 3: compact camera/vision latent summary (up to 4 pooled values)
        if self.active_tier >= SensorComputeTier::Tier3CameraVisionLatent {
            for (i, &val) in self.vision_camera_latent.iter().take(4).enumerate() {
                let bin = quant(val, -2.0, 2.0, 4);
                tokens.push((base_slot + (i as u32 * 2) + bin) % v);
            }
        }
        tokens
    }

    /// Computes physical obstacle repulsion penalty along `move_dir_xy` using the 8 radial probes.
    /// Rays are ordered counter-clockwise starting at `+X` (`0, π/4, π/2, ...`).
    pub fn probe_obstacle_penalty(&self, move_dir_xy: [f64; 2]) -> f32 {
        let len = (move_dir_xy[0] * move_dir_xy[0] + move_dir_xy[1] * move_dir_xy[1]).sqrt();
        if len < 1e-6 {
            return 0.0;
        }
        let mut angle = move_dir_xy[1].atan2(move_dir_xy[0]);
        if angle < 0.0 {
            angle += std::f64::consts::TAU;
        }
        let sector = ((angle / (std::f64::consts::TAU / 8.0)).round() as usize) % 8;
        let clearance = self.distance_probes_8[sector].clamp(0.0, 1.0);
        // Sharp penalty as clearance approaches 0 (blocked wall/hazard).
        if clearance < 0.5 {
            (1.0 - clearance * 2.0).powi(2) * 8.0
        } else {
            0.0
        }
    }
}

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

/// Embodied NPC candidate wrapping `JepaCandidateOption` with domain metadata and
/// optional 2nd-step lookahead rollout tokens for multi-step problem solving.
#[derive(Clone, Debug)]
pub struct EmbodiedActionCandidate {
    pub domain: NpcActionDomain,
    pub option: JepaCandidateOption,
    pub follow_up_tokens: Vec<u32>,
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
    /// Computes the softmax distribution over the 6 embodied NPC action domains using
    /// the checkpoint's trained `jepa_action_head` (`[6 * d_ssm]`) against `engine.last_latent_y`.
    /// Returns `None` if the checkpoint has no trained `jepa_action_head`.
    pub fn predict_domain_distribution(engine: &GraceInferenceEngine) -> Option<[f32; 6]> {
        let d = engine.checkpoint.d_ssm as usize;
        let head = &engine.checkpoint.jepa_action_head;
        if d == 0 || head.len() != 6 * d || engine.last_latent_y.len() < d {
            return None;
        }
        let z = &engine.last_latent_y[..d];
        let mut logits = [0.0_f32; 6];
        let mut max_l = f32::NEG_INFINITY;
        for (idx, slot) in logits.iter_mut().enumerate() {
            let row = &head[idx * d..(idx + 1) * d];
            let dot: f32 = row.iter().zip(z.iter()).map(|(&a, &b)| a * b).sum();
            *slot = dot;
            if dot > max_l {
                max_l = dot;
            }
        }
        let mut probs = [0.0_f32; 6];
        let mut sum = 0.0_f32;
        for i in 0..6 {
            let e = (logits[i] - max_l).exp();
            probs[i] = e;
            sum += e;
        }
        let inv = if sum > 1e-12 { 1.0 / sum } else { 1.0 / 6.0 };
        for p in &mut probs {
            *p *= inv;
        }
        Some(probs)
    }

    /// Cosine alignment between `jepa_action_head[domain]` and latent vector `z`.
    #[inline]
    pub fn domain_cosine_alignment(
        engine: &GraceInferenceEngine,
        domain: NpcActionDomain,
        z: &[f32],
    ) -> f32 {
        let d = engine.checkpoint.d_ssm as usize;
        let head = &engine.checkpoint.jepa_action_head;
        if d == 0 || head.len() != 6 * d || z.len() < d {
            return 0.0;
        }
        let idx = domain.as_index();
        let row = &head[idx * d..(idx + 1) * d];
        let mut dot = 0.0_f32;
        let mut rn = 0.0_f32;
        let mut zn = 0.0_f32;
        for i in 0..d {
            dot += row[i] * z[i];
            rn += row[i] * row[i];
            zn += z[i] * z[i];
        }
        let denom = (rn.sqrt() * zn.sqrt()).max(1e-6);
        (dot / denom).clamp(-1.0, 1.0)
    }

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

        let snap_ssm = engine.ssm_state.clone();
        let snap_latent = engine.last_latent_y.clone();
        let snap_pos = engine.position;
        let snap_nodens = engine.nodens.clone();

        let mut scored = Vec::with_capacity(candidates.len());
        for cand in candidates {
            if cand.required_scope > viewer_scope {
                continue;
            }
            let s = Self::score_single_from_snapshot(
                engine,
                &snap_ssm,
                &snap_latent,
                snap_pos,
                &snap_nodens,
                cand,
                &[],
                0.0,
                goal,
                atlas,
                base_pos,
                viewer_scope,
            );
            scored.push(s);
        }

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

    /// Ranks embodied NPC actions across navigation, combat, speech, emotion, card play,
    /// and multi-step environment problem-solving, conditioned on `EmbodiedSensorFrame`.
    pub fn rank_embodied_actions(
        engine: &mut GraceInferenceEngine,
        context_tokens: &[u32],
        sensors: &EmbodiedSensorFrame,
        candidates: &[EmbodiedActionCandidate],
        goal: &JepaDecisionGoal,
        atlas: Option<&PortolanSplatAtlas>,
        base_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> Vec<JepaScoredOption> {
        let mut full_ctx = sensors.encode_sensor_tokens(engine.checkpoint.vocab_size);
        full_ctx.extend_from_slice(context_tokens);

        engine.reset_state();
        for &tok in &full_ctx {
            let _ = engine.step_token(tok, atlas, base_pos, viewer_scope, 0.0);
        }

        let snap_ssm = engine.ssm_state.clone();
        let snap_latent = engine.last_latent_y.clone();
        let snap_pos = engine.position;
        let snap_nodens = engine.nodens.clone();

        let mut scored = Vec::with_capacity(candidates.len());
        for cand in candidates {
            if cand.option.required_scope > viewer_scope {
                continue;
            }
            let obstacle_pen = match cand.domain {
                NpcActionDomain::Navigation
                | NpcActionDomain::CombatAttack
                | NpcActionDomain::EnvironmentSolve => sensors.probe_obstacle_penalty([
                    cand.option.predicted_portolan_offset[0],
                    cand.option.predicted_portolan_offset[1],
                ]),
                _ => 0.0,
            };
            let mut s = Self::score_single_from_snapshot(
                engine,
                &snap_ssm,
                &snap_latent,
                snap_pos,
                &snap_nodens,
                &cand.option,
                &cand.follow_up_tokens,
                obstacle_pen,
                goal,
                atlas,
                base_pos,
                viewer_scope,
            );
            let domain_cos =
                Self::domain_cosine_alignment(engine, cand.domain, &engine.last_latent_y);
            s.total_energy -= 0.35 * domain_cos;
            scored.push(s);
        }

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

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn score_single_from_snapshot(
        engine: &mut GraceInferenceEngine,
        snap_ssm: &[f32],
        snap_latent: &[f32],
        snap_pos: usize,
        snap_nodens: &t13_grace_kernels::NodensStandingWaveDetector,
        cand: &JepaCandidateOption,
        follow_up_tokens: &[u32],
        extra_void_penalty: f32,
        goal: &JepaDecisionGoal,
        atlas: Option<&PortolanSplatAtlas>,
        base_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> JepaScoredOption {
        engine.ssm_state.copy_from_slice(snap_ssm);
        engine.last_latent_y.copy_from_slice(snap_latent);
        engine.position = snap_pos;
        engine.nodens = snap_nodens.clone();

        // Snapshot & restore V4/V5/V6/V7 recurrent states so candidate scoring is order-independent.
        let saved_portolan = engine.portolan_states.clone();
        let saved_conv_buf = engine.conv_buf.clone();
        let saved_conv_pos = engine.conv_pos.clone();
        let saved_meta = engine.meta_states.clone();
        let saved_meta_med = engine.meta_states_med.clone();
        let saved_swa_k = engine.swa_k_buf.clone();
        let saved_swa_v = engine.swa_v_buf.clone();
        let saved_swa_pos = engine.swa_pos.clone();
        let saved_swa_len = engine.swa_len.clone();

        for &tok in &cand.option_tokens {
            let _ = engine.step_token(tok, atlas, base_pos, viewer_scope, 0.0);
        }
        let z_primary = engine.last_latent_y.clone();

        // Optional discounted 2nd-step lookahead rollout for multi-step problem solving.
        let z_next = if !follow_up_tokens.is_empty() {
            for &tok in follow_up_tokens {
                let _ = engine.step_token(tok, atlas, base_pos, viewer_scope, 0.0);
            }
            let z_follow = &engine.last_latent_y;
            z_primary
                .iter()
                .zip(z_follow.iter())
                .map(|(&a, &b)| 0.3 * a + 0.7 * b)
                .collect::<Vec<f32>>()
        } else {
            z_primary
        };

        engine.portolan_states = saved_portolan;
        engine.conv_buf = saved_conv_buf;
        engine.conv_pos = saved_conv_pos;
        engine.meta_states = saved_meta;
        engine.meta_states_med = saved_meta_med;
        engine.swa_k_buf = saved_swa_k;
        engine.swa_v_buf = saved_swa_v;
        engine.swa_pos = saved_swa_pos;
        engine.swa_len = saved_swa_len;

        let z_norm = z_next.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-6);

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
            .unwrap_or(0.0)
            + extra_void_penalty;
        let harmonic_bonus = cand.gematria_harmonic_score.clamp(-1.0, 1.0);

        let total_energy = goal.latent_weight * latent_l2_sq
            + goal.portolan_weight * minkowski_dist_sq
            + goal.void_weight * void_penalty
            - goal.harmonic_weight * harmonic_bonus;

        JepaScoredOption {
            option_id: cand.option_id.clone(),
            total_energy,
            latent_l2_sq,
            minkowski_dist_sq,
            void_penalty,
            harmonic_bonus,
            predicted_coords: pred_coords,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use t13_grace_memory::{
        PortolanChainAddress, PortolanFrameNode, SplatOriginKind, SplatProvenance, StructuralSplat,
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
        assert_eq!(
            ranked_player.len(),
            2,
            "Referee option must be filtered for Player"
        );
        assert_eq!(ranked_player[0].option_id, "card_harmonic_lead");
        assert!(ranked_player[1].void_penalty > 5.0);
        assert!(ranked_player[0].total_energy < ranked_player[1].total_energy);
    }

    #[test]
    fn embodied_jepa_steers_around_probe_obstacles_and_scales_sensor_tiers() {
        assert_eq!(
            SensorComputeTier::select_for_hardware(1500, 0.2),
            SensorComputeTier::Tier0DistanceProbes
        );
        assert_eq!(
            SensorComputeTier::select_for_hardware(12000, 0.9),
            SensorComputeTier::Tier0DistanceProbes
        );
        assert_eq!(
            SensorComputeTier::select_for_hardware(3072, 0.3),
            SensorComputeTier::Tier1Psychosocial
        );
        assert_eq!(
            SensorComputeTier::select_for_hardware(6144, 0.3),
            SensorComputeTier::Tier2TacticalGrid
        );
        assert_eq!(
            SensorComputeTier::select_for_hardware(12288, 0.3),
            SensorComputeTier::Tier3CameraVisionLatent
        );

        let ckpt = GraceCheckpoint::deterministic_init(128, 4, 64, 2, 55);
        let mut engine = GraceInferenceEngine::new(ckpt, 7).unwrap();

        let sensors = EmbodiedSensorFrame {
            active_tier: SensorComputeTier::Tier1Psychosocial,
            // Sector 0 (+X) is blocked by a wall (0.05 clearance); Sector 2 (+Y) is clear (1.0).
            distance_probes_8: [0.05, 0.8, 1.0, 1.0, 1.0, 1.0, 0.9, 0.8],
            target_rel_pos: [2.0, 1.0, 0.0, 0.0],
            emotional_state: [0.3, 0.7, 0.2, 0.5],
            tactical_affordances: vec![],
            vision_camera_latent: vec![],
        };
        assert_eq!(sensors.encode_sensor_tokens(128).len(), 12); // 8 probes + 4 emotion

        let actions = vec![
            EmbodiedActionCandidate {
                domain: NpcActionDomain::Navigation,
                option: JepaCandidateOption {
                    option_id: "move_into_wall_plus_x".into(),
                    option_tokens: vec![2],
                    predicted_portolan_offset: [1.0, 0.0, 0.0, 0.0],
                    gematria_harmonic_score: 0.2,
                    required_scope: ScopeLevel::Player,
                },
                follow_up_tokens: vec![],
            },
            EmbodiedActionCandidate {
                domain: NpcActionDomain::EnvironmentSolve,
                option: JepaCandidateOption {
                    option_id: "flank_clear_plus_y_then_switch".into(),
                    option_tokens: vec![3],
                    predicted_portolan_offset: [0.0, 1.0, 0.0, 0.0],
                    gematria_harmonic_score: 0.4,
                    required_scope: ScopeLevel::Player,
                },
                follow_up_tokens: vec![4, 5],
            },
        ];

        let goal = JepaDecisionGoal {
            goal_portolan_coords: [1.0, 1.0, 0.0, 0.0],
            ..Default::default()
        };
        let ranked = CliffordJepaPredictor::rank_embodied_actions(
            &mut engine,
            &[1],
            &sensors,
            &actions,
            &goal,
            None,
            [0.0; 4],
            ScopeLevel::Player,
        );
        assert_eq!(ranked[0].option_id, "flank_clear_plus_y_then_switch");
        assert!(ranked[1].void_penalty > 5.0);
    }

    #[test]
    fn trained_jepa_action_head_predicts_domain_distribution() {
        let mut ckpt = GraceCheckpoint::deterministic_init(64, 4, 32, 2, 77);
        let d = ckpt.d_ssm as usize;
        ckpt.jepa_action_head = vec![0.0_f32; 6 * d];
        let mut engine = GraceInferenceEngine::new(ckpt, 7).unwrap();
        engine.last_latent_y = vec![0.0_f32; d];
        engine.last_latent_y[0] = 1.0;
        // Strongly align domain 4 (CardPlay) with e_0
        std::sync::Arc::make_mut(&mut engine.checkpoint).jepa_action_head[4 * d] = 6.0;
        let probs = CliffordJepaPredictor::predict_domain_distribution(&engine).unwrap();
        let sum: f32 = probs.iter().sum();
        assert!((sum - 1.0).abs() < 1e-4);
        assert!(probs[NpcActionDomain::CardPlay.as_index()] > 0.9);
        assert!(
            CliffordJepaPredictor::domain_cosine_alignment(
                &engine,
                NpcActionDomain::CardPlay,
                &engine.last_latent_y
            ) > 0.99
        );
    }
}
