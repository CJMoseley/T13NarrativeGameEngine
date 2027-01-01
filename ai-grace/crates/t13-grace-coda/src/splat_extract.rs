use t13_grace_algebra::{Bivector4D, LieAlgebraRotorMap, Rotor4D};
use t13_grace_memory::{encode_gele_reference_payload, StructuralSplatKind};

use crate::checkpoint::GraceCheckpoint;
use crate::gele_file::GeleFile;

#[derive(Clone, Debug, PartialEq)]
pub struct CheckpointSplatProjection {
    pub region_direction: Vec<f32>,
    pub polarity: f32,
    pub polarity_softness: f32,
    pub bridge_rotor: Rotor4D,
    pub affine_matrix: [f32; 16],
    pub affine_translation: [f32; 4],
    pub warp_deflection: [f32; 4],
    pub velocity: [f32; 4],
    pub velocity_decay: f32,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum CheckpointSignalStatus {
    Encoded,
    PartiallyEncoded,
    Quarantined,
    MissingSplatType,
    NotPresent,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CheckpointSignalCoverage {
    pub family: &'static str,
    pub tensors: &'static str,
    pub status: CheckpointSignalStatus,
    pub recommended_splat: &'static str,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ModelStackBridgeProjection {
    pub affine_matrix: [f32; 16],
    pub translation: [f32; 4],
    pub correction_rotor: Rotor4D,
    pub condition_bound: f32,
}

fn window_mean(values: &[f32], landmark_index: usize, landmark_count: usize) -> f32 {
    if values.is_empty() || landmark_count == 0 {
        return 0.0;
    }
    let width = (values.len() / landmark_count).max(1);
    let start = landmark_index.saturating_mul(width) % values.len();
    let end = (start + width).min(values.len());
    values[start..end]
        .iter()
        .filter(|value| value.is_finite())
        .sum::<f32>()
        / (end.saturating_sub(start).max(1) as f32)
}

fn normalized_direction(values: &[f32], landmark_index: usize, width: usize) -> Vec<f32> {
    if values.is_empty() || width == 0 {
        return vec![0.0; width];
    }
    let stride = (values.len() / 63).max(1);
    let mut out = (0..width)
        .map(|axis| {
            let idx = (landmark_index * stride + axis * 31) % values.len();
            values[idx].clamp(-2.0, 2.0)
        })
        .collect::<Vec<_>>();
    let norm = out.iter().map(|value| value * value).sum::<f32>().sqrt();
    if norm > 1e-6 {
        for value in &mut out {
            *value /= norm;
        }
    } else if !out.is_empty() {
        let axis = landmark_index % out.len();
        out[axis] = 1.0;
    }
    out
}

fn qk_asymmetry(ckpt: &GraceCheckpoint, landmark_index: usize) -> [f32; 4] {
    let pair_count = ckpt.attn_q_proj.len().min(ckpt.attn_k_proj.len());
    std::array::from_fn(|axis| {
        if pair_count == 0 {
            return 0.0;
        }
        let stride = (pair_count / 63).max(1);
        let offset = landmark_index * stride + axis * 97;
        let sample_count = stride.min(32);
        let mut acc = 0.0;
        for sample in 0..sample_count {
            let idx = (offset + sample) % pair_count;
            acc += ckpt.attn_q_proj[idx] - ckpt.attn_k_proj[idx];
        }
        (acc / sample_count.max(1) as f32).clamp(-0.35, 0.35)
    })
}

pub fn extract_checkpoint_splat_projection(
    ckpt: &GraceCheckpoint,
    landmark_index: usize,
) -> CheckpointSplatProjection {
    let landmark_count = 63;
    let loop_value = window_mean(&ckpt.loop_gate, landmark_index, landmark_count);
    let polarity = if loop_value.abs() < 1e-5 {
        ckpt.grade_biases[2].signum()
    } else {
        loop_value.signum()
    };
    let bivector = ckpt
        .layer_bivectors
        .get(landmark_index % ckpt.layer_bivectors.len().max(1))
        .copied()
        .unwrap_or([0.0; 6]);
    let bridge_rotor = Rotor4D::exp_map(&Bivector4D {
        components: bivector,
        _pad: [0.0; 2],
    });

    let affine_source = if !ckpt.downthink_proj.is_empty() {
        ckpt.downthink_proj.as_slice()
    } else {
        ckpt.cp_route_q.as_slice()
    };
    let affine_matrix = std::array::from_fn(|matrix_index| {
        let row = matrix_index / 4;
        let col = matrix_index % 4;
        if affine_source.is_empty() {
            return if row == col { 1.0 } else { 0.0 };
        }
        let idx = (landmark_index * 16 + matrix_index * 29) % affine_source.len();
        if row == col {
            1.0 + affine_source[idx].clamp(-0.125, 0.125)
        } else {
            affine_source[idx].clamp(-0.125, 0.125)
        }
    });
    let affine_translation = std::array::from_fn(|axis| {
        window_mean(
            if !ckpt.meta_ssm_a_med.is_empty() {
                &ckpt.meta_ssm_a_med
            } else {
                &ckpt.ssm_delta_w
            },
            landmark_index + axis,
            landmark_count,
        )
        .clamp(-0.5, 0.5)
    });
    let velocity = std::array::from_fn(|axis| {
        let base = window_mean(
            &ckpt.ssm_a,
            (landmark_index + axis) % landmark_count,
            landmark_count,
        );
        let delta = window_mean(
            &ckpt.ssm_delta_w,
            (landmark_index + axis) % landmark_count,
            landmark_count,
        );
        ((base - 0.5) * 0.5 + delta).clamp(-0.5, 0.5)
    });
    let direction_source = if !ckpt.contrast_plan_proj.is_empty() {
        ckpt.contrast_plan_proj.as_slice()
    } else if !ckpt.downthink_proj.is_empty() {
        ckpt.downthink_proj.as_slice()
    } else {
        ckpt.embed_proj.as_slice()
    };

    CheckpointSplatProjection {
        region_direction: normalized_direction(direction_source, landmark_index, 16),
        polarity,
        polarity_softness: 0.05 + loop_value.abs().min(0.45),
        bridge_rotor,
        affine_matrix,
        affine_translation,
        warp_deflection: qk_asymmetry(ckpt, landmark_index),
        velocity,
        velocity_decay: (0.5
            + window_mean(&ckpt.ssm_a, landmark_index, landmark_count).abs() * 0.49)
            .min(0.99),
    }
}

pub fn extract_gele_reference(
    file: &GeleFile,
    coords: [f64; 4],
    blend: f32,
    influence_radius: f32,
) -> (StructuralSplatKind, Vec<u8>) {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    for byte in file.profile.profile_id.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    let kind = StructuralSplatKind::GeleReference {
        coords,
        gele_id: file.profile.profile_id.clone(),
        gele_ref_hash: hash,
        blend: blend.clamp(0.0, 1.0),
        influence_radius: influence_radius.abs(),
        checkpoint_crc32: file.ckpt_crc32,
        atlas_revision: file.atlas_rev,
    };
    let payload = encode_gele_reference_payload(
        coords,
        &file.profile.profile_id,
        hash,
        blend,
        influence_radius,
        file.ckpt_crc32,
        file.atlas_rev,
    );
    (kind, payload)
}

pub fn audit_checkpoint_splat_coverage(ckpt: &GraceCheckpoint) -> Vec<CheckpointSignalCoverage> {
    let status = |present: bool, encoded: CheckpointSignalStatus| {
        if present {
            encoded
        } else {
            CheckpointSignalStatus::NotPresent
        }
    };
    vec![
        CheckpointSignalCoverage {
            family: "Geometric metric",
            tensors: "grade_biases, layer_bivectors",
            status: CheckpointSignalStatus::Encoded,
            recommended_splat: "PureMetric",
        },
        CheckpointSignalCoverage {
            family: "Context direction",
            tensors: "contrast_plan_proj, downthink_proj, embed_proj",
            status: CheckpointSignalStatus::Encoded,
            recommended_splat: "ContextRegion",
        },
        CheckpointSignalCoverage {
            family: "Polarity gate",
            tensors: "loop_gate, grade_biases, layer_bivectors",
            status: status(!ckpt.loop_gate.is_empty(), CheckpointSignalStatus::Encoded),
            recommended_splat: "PolarityBoundary",
        },
        CheckpointSignalCoverage {
            family: "Affine frame handoff",
            tensors: "downthink_proj, cp_route_q, meta_ssm_a_med",
            status: status(
                !ckpt.downthink_proj.is_empty() || !ckpt.cp_route_q.is_empty(),
                CheckpointSignalStatus::Encoded,
            ),
            recommended_splat: "AffineBoundary",
        },
        CheckpointSignalCoverage {
            family: "Attention asymmetry",
            tensors: "attn_q_proj, attn_k_proj",
            status: status(
                !ckpt.attn_q_proj.is_empty() && !ckpt.attn_k_proj.is_empty(),
                CheckpointSignalStatus::Encoded,
            ),
            recommended_splat: "Warp",
        },
        CheckpointSignalCoverage {
            family: "Temporal velocity",
            tensors: "ssm_a, ssm_delta_w",
            status: CheckpointSignalStatus::Encoded,
            recommended_splat: "Velocity",
        },
        CheckpointSignalCoverage {
            family: "Selective flux",
            tensors: "ssm_b, ssm_c, ssm_d, conv_w, cp_ssm_delta_w, meta_proj_w",
            status: status(
                !ckpt.ssm_b.is_empty() || !ckpt.conv_w.is_empty(),
                CheckpointSignalStatus::MissingSplatType,
            ),
            recommended_splat: "Flux",
        },
        CheckpointSignalCoverage {
            family: "Grammar/constraint basis",
            tensors: "contrast_plan_proj, contrast_ans_proj, xattn_q/k/v/o",
            status: status(
                !ckpt.contrast_ans_proj.is_empty() || !ckpt.xattn_q_proj.is_empty(),
                CheckpointSignalStatus::PartiallyEncoded,
            ),
            recommended_splat: "GrammarRegion",
        },
        CheckpointSignalCoverage {
            family: "Portolan routing",
            tensors: "cp_route_w, cp_route_q, portolan_keys, tree_bias",
            status: status(
                !ckpt.cp_route_w.is_empty() || !ckpt.portolan_keys.is_empty(),
                CheckpointSignalStatus::MissingSplatType,
            ),
            recommended_splat: "RoutingGate",
        },
        CheckpointSignalCoverage {
            family: "Expert/mode activation",
            tensors: "exp_router_w, exp_v, exp_u, expert_top_k",
            status: status(
                ckpt.num_experts > 0 && !ckpt.exp_router_w.is_empty(),
                CheckpointSignalStatus::MissingSplatType,
            ),
            recommended_splat: "Mode",
        },
        CheckpointSignalCoverage {
            family: "Vertical/episodic memory",
            tensors: "meta_ssm_a, meta_ssm_a_med, vert_attn_q, vert_o_proj",
            status: status(
                !ckpt.meta_ssm_a.is_empty() || !ckpt.meta_ssm_a_med.is_empty(),
                CheckpointSignalStatus::PartiallyEncoded,
            ),
            recommended_splat: "InferenceScopeShadow / GeleReference",
        },
    ]
}

pub fn extract_model_stack_bridge(
    reference: &CheckpointSplatProjection,
    target: &CheckpointSplatProjection,
) -> ModelStackBridgeProjection {
    let mut affine_matrix = [0.0_f32; 16];
    for i in 0..16 {
        affine_matrix[i] = if reference.affine_matrix[i].abs() < 1e-6 {
            0.0
        } else {
            (target.affine_matrix[i] / reference.affine_matrix[i]).clamp(-1.5, 1.5)
        };
    }
    let translation = std::array::from_fn(|axis| {
        target.affine_translation[axis] - reference.affine_translation[axis]
    });
    let reference_bivector = Rotor4D::log_map(&reference.bridge_rotor);
    let target_bivector = Rotor4D::log_map(&target.bridge_rotor);
    let correction_rotor = Rotor4D::exp_map(&Bivector4D {
        components: std::array::from_fn(|axis| {
            target_bivector.components[axis] - reference_bivector.components[axis]
        }),
        _pad: [0.0; 2],
    });
    ModelStackBridgeProjection {
        affine_matrix,
        translation,
        correction_rotor,
        condition_bound: 4.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn extracts_bounded_non_mutating_checkpoint_projections() {
        let path =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../models/t13-grace-gemma4-all-stage6");
        if !path.exists() {
            return;
        }
        let ckpt = GraceCheckpoint::load_any(&path).unwrap();
        let before = ckpt.clone();
        let projection = extract_checkpoint_splat_projection(&ckpt, 7);
        assert_eq!(ckpt, before);
        assert!(projection.polarity.abs() <= 1.0);
        assert!(projection.polarity_softness > 0.0);
        assert_eq!(projection.affine_matrix.len(), 16);
        assert_eq!(projection.region_direction.len(), 16);
        assert!(projection
            .warp_deflection
            .iter()
            .all(|value| value.is_finite() && value.abs() <= 0.35));
        assert!(projection.velocity_decay <= 0.99);
    }
}
