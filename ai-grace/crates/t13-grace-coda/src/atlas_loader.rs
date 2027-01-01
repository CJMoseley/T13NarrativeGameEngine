//! Live loader & token-to-4D retrieval helpers for paged `T13BNDL1` Portolan Atlas bundles.

use std::collections::HashMap;
use std::path::Path;

use t13_grace_algebra::{Multivector4D, Rotor4D};
use t13_grace_core::{ScopeLevel, SplatContentTag, Utid};
use t13_grace_memory::{
    decode_gele_reference_payload, decode_scoped_edge_splat_payload, minkowski_distance_4d,
    CascadingReferentPyramid, EdgeRelationKind, EdgeThresholdMode, PortolanChainAddress,
    PortolanFrameNode, PortolanSplatAtlas, SplatOriginKind, SplatProvenance, StructuralSplat,
    StructuralSplatKind,
};
use t13_grace_store::{import_paged_manifold_bundle, BundleSplatType};

#[inline]
fn scope_from_u8(v: u8) -> ScopeLevel {
    match v {
        0 => ScopeLevel::Dev,
        1 => ScopeLevel::Public,
        2 => ScopeLevel::Player,
        3 => ScopeLevel::Referee,
        9 => ScopeLevel::Private,
        _ => ScopeLevel::Public,
    }
}

fn f32_at(payload: &[u8], offset: usize) -> Option<f32> {
    Some(f32::from_le_bytes(
        payload.get(offset..offset + 4)?.try_into().ok()?,
    ))
}

fn f64_at(payload: &[u8], offset: usize) -> Option<f64> {
    Some(f64::from_bits(u64::from_le_bytes(
        payload.get(offset..offset + 8)?.try_into().ok()?,
    )))
}

fn u64_at(payload: &[u8], offset: usize) -> Option<u64> {
    Some(u64::from_le_bytes(
        payload.get(offset..offset + 8)?.try_into().ok()?,
    ))
}

fn rotor_at(payload: &[u8], offset: usize) -> Option<Rotor4D> {
    let b = payload.get(offset..offset + 32)?;
    Some(Rotor4D {
        scalar: f32_at(b, 0)?,
        bivectors: [
            f32_at(b, 4)?,
            f32_at(b, 8)?,
            f32_at(b, 12)?,
            f32_at(b, 16)?,
            f32_at(b, 20)?,
            f32_at(b, 24)?,
        ],
        pseudoscalar: f32_at(b, 28)?,
    })
}

fn payload_coords(payload: &[u8], fallback: [f64; 4]) -> [f64; 4] {
    if payload.len() < 32 {
        return fallback;
    }
    [
        f64_at(payload, 0).unwrap_or(fallback[0]),
        f64_at(payload, 8).unwrap_or(fallback[1]),
        f64_at(payload, 16).unwrap_or(fallback[2]),
        f64_at(payload, 24).unwrap_or(fallback[3]),
    ]
}

/// Loads a paged `T13BNDL1` bundle directory into a live in-memory `PortolanSplatAtlas`.
pub fn load_portolan_atlas_from_bundle_dir(dir: &Path) -> Result<PortolanSplatAtlas, String> {
    let bundle = import_paged_manifold_bundle(dir)?;
    let mut atlas = PortolanSplatAtlas::new();
    let mut frame_meta: HashMap<u64, (u32, [f64; 4])> =
        HashMap::with_capacity(bundle.portolans.len());

    for p in &bundle.portolans {
        frame_meta.insert(p.portolan_id, (p.shard_id, p.coords));
        atlas.insert_portolan(
            PortolanFrameNode {
                portolan_id: p.portolan_id,
                shard_id: p.shard_id,
                coords: p.coords,
                stacking_axis: p.stacking_axis,
                shared_dim_id: p.shared_dim_id,
                chain_addr: PortolanChainAddress::default(),
                neighbor_rings: p.referenced_portolans.clone(),
                pheromone_density: 1.0,
                standing_wave_energy: 1.0,
            },
            None,
        )?;
    }

    for rec in &bundle.splats {
        let Some(&(shard_id, owner_coords)) = frame_meta.get(&rec.owner_portolan_id) else {
            continue;
        };
        let scope = scope_from_u8(rec.scope);
        let pyramid = CascadingReferentPyramid::from_raw_rings(rec.cascading_rings);
        let mut evidence_summary = String::new();

        let mut edge_metadata = None;
        let kind = match rec.splat_type {
            BundleSplatType::Anchor => {
                evidence_summary = String::from_utf8_lossy(&rec.payload).into_owned();
                StructuralSplatKind::Anchor {
                    coords: owner_coords,
                }
            }
            BundleSplatType::PureMetric => {
                let mut mv = Multivector4D::ZERO;
                if rec.payload.len() >= 64 {
                    for i in 0..16 {
                        let b = &rec.payload[i * 4..i * 4 + 4];
                        mv.blades[i] = f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
                    }
                }
                StructuralSplatKind::PureMetric {
                    multivector: mv,
                    curvature_constant: 1.0,
                    influence_radius: 2.5,
                    coords: owner_coords,
                    pyramid,
                }
            }
            BundleSplatType::Void => {
                evidence_summary = String::from_utf8_lossy(&rec.payload).into_owned();
                StructuralSplatKind::Void {
                    coords: owner_coords,
                    negative_opacity: 8.0,
                    radius: 2.0,
                }
            }
            BundleSplatType::Semantic => {
                let (utid, local_polar) = if rec.payload.len() >= 20 {
                    let u = u32::from_le_bytes([
                        rec.payload[0],
                        rec.payload[1],
                        rec.payload[2],
                        rec.payload[3],
                    ]);
                    let mut lp = [0.0_f64; 4];
                    for i in 0..4 {
                        let off = 4 + i * 4;
                        let f = f32::from_le_bytes([
                            rec.payload[off],
                            rec.payload[off + 1],
                            rec.payload[off + 2],
                            rec.payload[off + 3],
                        ]);
                        lp[i] = f as f64;
                    }
                    (Utid(u), lp)
                } else {
                    (Utid(0), owner_coords)
                };
                StructuralSplatKind::Semantic {
                    utid,
                    local_polar,
                    pyramid,
                    activation: 1.0,
                    confidence: 0.85,
                }
            }
            BundleSplatType::Boundary => {
                eprintln!(
                    "Quarantined unconsumed {:?} splat {}: no placeholder value entered runtime",
                    rec.splat_type, rec.splat_id
                );
                continue;
            }
            BundleSplatType::Velocity => {
                if rec.payload.len() < 56 {
                    eprintln!(
                        "Quarantined malformed Velocity splat {}: expected 56-byte payload",
                        rec.splat_id
                    );
                    continue;
                }
                let mut velocity = [0.0; 4];
                for i in 0..4 {
                    velocity[i] = f32_at(&rec.payload, 32 + i * 4).unwrap_or(0.0);
                }
                StructuralSplatKind::Velocity {
                    coords: payload_coords(&rec.payload, owner_coords),
                    velocity,
                    influence_range: f32_at(&rec.payload, 48).unwrap_or(1.0),
                    decay: f32_at(&rec.payload, 52).unwrap_or(0.0).clamp(0.0, 1.0),
                }
            }
            BundleSplatType::ContextRegion => {
                let payload_len = rec.payload.len();
                let label_len = if payload_len >= 4 {
                    u32::from_le_bytes(rec.payload[0..4].try_into().unwrap()) as usize
                } else {
                    0
                };
                let has_v4 = label_len > 0 && 4 + label_len <= payload_len;
                let label = if has_v4 {
                    String::from_utf8_lossy(&rec.payload[4..4 + label_len]).into_owned()
                } else {
                    String::from_utf8_lossy(&rec.payload).into_owned()
                };
                evidence_summary = label.clone();
                let offset = 4 + label_len;
                let radius_4d = if has_v4 {
                    f32_at(&rec.payload, offset).unwrap_or(2.5)
                } else {
                    2.5
                };
                let direction_len = if has_v4 {
                    u32::from_le_bytes(
                        rec.payload
                            .get(offset + 4..offset + 8)
                            .unwrap_or(&[0; 4])
                            .try_into()
                            .unwrap_or([0; 4]),
                    ) as usize
                } else {
                    0
                };
                let mut direction_sig = Vec::with_capacity(direction_len);
                for i in 0..direction_len {
                    if let Some(v) = f32_at(&rec.payload, offset + 8 + i * 4) {
                        direction_sig.push(v);
                    }
                }
                let tail = offset + 8 + direction_len * 4;
                StructuralSplatKind::ContextRegion {
                    label,
                    coords: owner_coords,
                    radius_4d,
                    direction_sig,
                    min_cosine: f32_at(&rec.payload, tail).unwrap_or(0.25),
                    steering_gain: f32_at(&rec.payload, tail + 4).unwrap_or(0.15),
                    hard_reject: rec.payload.get(tail + 8).copied().unwrap_or(0) != 0,
                }
            }
            BundleSplatType::PolarityBoundary => {
                let coords = payload_coords(&rec.payload, owner_coords);
                StructuralSplatKind::PolarityBoundary {
                    coords,
                    polarity: f32_at(&rec.payload, 32).unwrap_or(1.0),
                    threshold: f32_at(&rec.payload, 36).unwrap_or(0.0),
                    softness: f32_at(&rec.payload, 40).unwrap_or(0.25),
                    radius: f32_at(&rec.payload, 44).unwrap_or(1.0),
                    bridge_rotor: rotor_at(&rec.payload, 48).unwrap_or(Rotor4D::IDENTITY),
                    source_domain_hash: u64_at(&rec.payload, 80).unwrap_or(0),
                    target_domain_hash: u64_at(&rec.payload, 88).unwrap_or(0),
                }
            }
            BundleSplatType::AffineBoundary => {
                let mut matrix = [0.0_f32; 16];
                for i in 0..16 {
                    matrix[i] = f32_at(&rec.payload, 32 + i * 4).unwrap_or(if i % 5 == 0 {
                        1.0
                    } else {
                        0.0
                    });
                }
                let mut translation = [0.0; 4];
                for i in 0..4 {
                    translation[i] = f32_at(&rec.payload, 96 + i * 4).unwrap_or(0.0);
                }
                StructuralSplatKind::AffineBoundary {
                    coords: payload_coords(&rec.payload, owner_coords),
                    matrix,
                    translation,
                    max_condition_number: f32_at(&rec.payload, 112).unwrap_or(8.0),
                    source_domain_hash: u64_at(&rec.payload, 116).unwrap_or(0),
                    target_domain_hash: u64_at(&rec.payload, 124).unwrap_or(0),
                }
            }
            BundleSplatType::InferenceScope => StructuralSplatKind::InferenceScope {
                coords: payload_coords(&rec.payload, owner_coords),
                radius: f32_at(&rec.payload, 32).unwrap_or(1.0),
                scope_floor: scope_from_u8(rec.payload.get(36).copied().unwrap_or(0)),
                scope_ceiling: scope_from_u8(rec.payload.get(37).copied().unwrap_or(9)),
                region_splat_id: u64_at(&rec.payload, 38).unwrap_or(0),
                expires_at_epoch: u64_at(&rec.payload, 46).unwrap_or(u64::MAX),
            },
            BundleSplatType::Warp => {
                let mut deflection = [0.0; 4];
                for i in 0..4 {
                    deflection[i] = f32_at(&rec.payload, 32 + i * 4).unwrap_or(0.0);
                }
                StructuralSplatKind::Warp {
                    coords: payload_coords(&rec.payload, owner_coords),
                    deflection,
                    rotor: rotor_at(&rec.payload, 48).unwrap_or(Rotor4D::IDENTITY),
                    influence_radius: f32_at(&rec.payload, 80).unwrap_or(1.0),
                    strength: f32_at(&rec.payload, 84).unwrap_or(0.0),
                }
            }
            BundleSplatType::GeleReference => {
                let Some(kind) = decode_gele_reference_payload(&rec.payload, owner_coords) else {
                    eprintln!(
                        "Rejected malformed GeleReference splat {}: invalid payload",
                        rec.splat_id
                    );
                    continue;
                };
                kind
            }
            BundleSplatType::Edge => {
                if let Some((kind, metadata)) = decode_scoped_edge_splat_payload(&rec.payload) {
                    edge_metadata = Some(metadata);
                    kind
                } else if rec.payload.len() >= 80 {
                    // Kept for malformed legacy diagnostics; normal legacy payloads decode above.
                    let p = &rec.payload;
                    let u64_at = |o: usize| u64::from_le_bytes(p[o..o + 8].try_into().unwrap());
                    let u32_at = |o: usize| u32::from_le_bytes(p[o..o + 4].try_into().unwrap());
                    let f32_at = |o: usize| f32::from_le_bytes(p[o..o + 4].try_into().unwrap());
                    let from_portolan_id = u64_at(0);
                    let from_splat_id = u64_at(8);
                    let to_portolan_id = u64_at(16);
                    let to_splat_id = u64_at(24);
                    let relation = match p[32] {
                        0 => EdgeRelationKind::Contains,
                        1 => EdgeRelationKind::PartOf,
                        2 => EdgeRelationKind::Next,
                        3 => EdgeRelationKind::Associates,
                        4 => EdgeRelationKind::Depicts,
                        5 => EdgeRelationKind::StochasticTransition,
                        6 => EdgeRelationKind::Metaphor,
                        7 => EdgeRelationKind::Contradicts,
                        8 => EdgeRelationKind::CrossModelEquivalent,
                        _ => EdgeRelationKind::Associates,
                    };
                    let allow_cross_stratum = p[34] != 0;
                    let has_target_token = p[35] != 0;
                    let threshold_param = f32_at(36);
                    let threshold = match p[33] {
                        0 => EdgeThresholdMode::Structural,
                        1 => EdgeThresholdMode::Gated {
                            min_activation: threshold_param,
                        },
                        2 => EdgeThresholdMode::Stochastic {
                            temperature: threshold_param,
                        },
                        3 => EdgeThresholdMode::Metaphorical {
                            min_analogy_resonance: threshold_param,
                            allow_cross_stratum,
                        },
                        4 => EdgeThresholdMode::Inhibitory {
                            trigger_activation: threshold_param,
                        },
                        _ => EdgeThresholdMode::Structural,
                    };
                    let transition_prob = f32_at(40);
                    let target_token_id = if has_target_token {
                        Some(u32_at(44))
                    } else {
                        None
                    };
                    let rotor = Rotor4D {
                        scalar: f32_at(48),
                        bivectors: [
                            f32_at(52),
                            f32_at(56),
                            f32_at(60),
                            f32_at(64),
                            f32_at(68),
                            f32_at(72),
                        ],
                        pseudoscalar: f32_at(76),
                    };
                    StructuralSplatKind::Edge {
                        from_portolan_id,
                        from_splat_id,
                        to_portolan_id,
                        to_splat_id,
                        relation,
                        threshold,
                        transition_prob,
                        rotor,
                        target_token_id,
                    }
                } else {
                    StructuralSplatKind::Edge {
                        from_portolan_id: rec.owner_portolan_id,
                        from_splat_id: rec.splat_id,
                        to_portolan_id: rec.owner_portolan_id,
                        to_splat_id: rec.splat_id,
                        relation: EdgeRelationKind::Associates,
                        threshold: EdgeThresholdMode::Structural,
                        transition_prob: 0.0,
                        rotor: Rotor4D::IDENTITY,
                        target_token_id: None,
                    }
                }
            }
        };

        atlas.promote_canonical_splat(
            StructuralSplat {
                splat_id: rec.splat_id,
                shard_id,
                owner_portolan_id: rec.owner_portolan_id,
                kind,
                provenance: SplatProvenance {
                    creator: rec.creator.clone(),
                    policy_version: 2,
                    revision_id: rec.revision_id,
                    parent_revision_id: rec.parent_revision_id,
                    evidence_summary: if rec.provenance.evidence_summary.is_empty() {
                        evidence_summary
                    } else {
                        rec.provenance.evidence_summary.clone()
                    },
                    verified_independently: true,
                    scope,
                    content_tag: SplatContentTag::from_bytes(rec.content_tag),
                    origin_kind: SplatOriginKind::from_u8(rec.provenance.origin_kind),
                    source_ref: rec.provenance.source_ref.clone(),
                    first_seen_step: rec.provenance.first_seen_step,
                    context_hash: rec.provenance.context_hash,
                },
            },
            None,
        )?;
        atlas.set_splat_model_stack(rec.splat_id, rec.provenance.model_stack_hash);
        if let Some(metadata) = edge_metadata {
            atlas.set_edge_metadata(rec.splat_id, metadata);
        }
    }

    Ok(atlas)
}

/// Maps prompt token IDs onto a deterministic 4D query coordinate in `atlas`,
/// respecting `viewer_scope` so Referee-only splats never influence Player queries
/// and preferring non-Void Portolans so normal prompts do not land on guard zones.
pub fn estimate_query_pos_from_tokens(
    atlas: &PortolanSplatAtlas,
    tokens: &[u32],
    viewer_scope: ScopeLevel,
) -> [f64; 4] {
    if tokens.is_empty() || atlas.portolans.is_empty() {
        return [0.0; 4];
    }
    let void_portolans: std::collections::HashSet<u64> = atlas
        .splats
        .values()
        .filter(|s| matches!(s.kind, StructuralSplatKind::Void { .. }))
        .map(|s| s.owner_portolan_id)
        .collect();

    let mut sum = [0.0_f64; 4];
    let mut count = 0.0_f64;

    for splat in atlas.splats.values() {
        if splat.provenance.scope > viewer_scope
            || void_portolans.contains(&splat.owner_portolan_id)
        {
            continue;
        }
        if let StructuralSplatKind::Semantic {
            utid, local_polar, ..
        } = &splat.kind
        {
            if tokens.contains(&utid.0) {
                for i in 0..4 {
                    sum[i] += local_polar[i];
                }
                count += 1.0;
            }
        }
    }

    if count > 0.0 {
        return [
            sum[0] / count,
            sum[1] / count,
            sum[2] / count,
            sum[3] / count,
        ];
    }

    // Deterministic fallback: centroid of token-hashed non-Void Portolan frames.
    let mut keys: Vec<u64> = atlas
        .portolans
        .keys()
        .copied()
        .filter(|pid| !void_portolans.contains(pid))
        .collect();
    if keys.is_empty() {
        keys = atlas.portolans.keys().copied().collect();
    }
    keys.sort_unstable();
    let n = keys.len();
    for &tok in tokens {
        let pid = keys[(tok as usize) % n];
        if let Some(p) = atlas.portolans.get(&pid) {
            for i in 0..4 {
                sum[i] += p.coords[i];
            }
            count += 1.0;
        }
    }
    if count > 0.0 {
        [
            sum[0] / count,
            sum[1] / count,
            sum[2] / count,
            sum[3] / count,
        ]
    } else {
        [0.0; 4]
    }
}

/// Returns the nearest `k` scope-permitted `Anchor` splats `(owner_portolan_id, name, distance)`.
pub fn retrieve_top_anchors(
    atlas: &PortolanSplatAtlas,
    query_pos: [f64; 4],
    viewer_scope: ScopeLevel,
    k: usize,
) -> Vec<(u64, String, f64)> {
    let mut out = Vec::new();
    for splat in atlas.splats.values() {
        if splat.provenance.scope > viewer_scope {
            continue;
        }
        if let StructuralSplatKind::Anchor { coords } = &splat.kind {
            let d = minkowski_distance_4d(query_pos, *coords, 1.0);
            out.push((
                splat.owner_portolan_id,
                splat.provenance.evidence_summary.clone(),
                d,
            ));
        }
    }
    out.sort_by(|a, b| a.2.total_cmp(&b.2));
    out.truncate(k);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_real_canonical_atlas_if_present() {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../models/t13-canonical-atlas");
        if !p.exists() {
            return;
        }
        let atlas = load_portolan_atlas_from_bundle_dir(&p).unwrap();
        assert_eq!(atlas.portolans.len(), 63);
        assert!(atlas.splats.len() > 5000);
        assert_eq!(atlas.edge_metadata.len(), 20_576);
        assert_eq!(
            atlas
                .splats
                .values()
                .filter(|s| matches!(s.kind, StructuralSplatKind::Velocity { .. }))
                .count(),
            63
        );
        assert_eq!(
            atlas
                .splats
                .values()
                .filter(|s| matches!(s.kind, StructuralSplatKind::GeleReference { .. }))
                .count(),
            2
        );
        assert!(atlas
            .splats
            .values()
            .filter(|s| s.provenance.origin_kind == SplatOriginKind::ModelWeights)
            .all(|s| s.provenance.source_ref.starts_with("model=")));
        assert!(atlas.splat_model_stacks.len() >= 63);
        assert_eq!(
            atlas
                .splats
                .values()
                .filter(|s| matches!(s.kind, StructuralSplatKind::ContextRegion { .. }))
                .count(),
            63
        );
        assert_eq!(
            atlas
                .splats
                .values()
                .filter(|s| matches!(s.kind, StructuralSplatKind::PolarityBoundary { .. }))
                .count(),
            4
        );
        assert_eq!(
            atlas
                .splats
                .values()
                .filter(|s| matches!(s.kind, StructuralSplatKind::Warp { .. }))
                .count(),
            1
        );
        let q = estimate_query_pos_from_tokens(&atlas, &[12, 42, 99], ScopeLevel::Player);
        assert!(q.iter().all(|v| v.is_finite()));
        let anchors = retrieve_top_anchors(&atlas, q, ScopeLevel::Player, 3);
        assert_eq!(anchors.len(), 3);
        // Referee-only anchors must be redacted from Player scope
        for (pid, _, _) in &anchors {
            assert_ne!(*pid, 22);
            assert_ne!(*pid, 57);
        }
    }

    #[test]
    fn normal_prompts_avoid_false_void_penalty_on_canonical_atlas() {
        let atlas_p =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../models/t13-canonical-atlas");
        let tok_p = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../models/t13-grace-gemma4-all-stage6/bpe_tokenizer.json");
        if !atlas_p.exists() || !tok_p.exists() {
            return;
        }
        let atlas = load_portolan_atlas_from_bundle_dir(&atlas_p).unwrap();
        let tok = crate::bpe::GraceBpeTokenizer::from_file(&tok_p).unwrap();
        for prompt in [
            "During an Ordeal, when a character draws a card of",
            "Fiona stepped into the rain-slicked courtyard and smelled",
            "export class T13Session {",
        ] {
            let ids = tok.encode(prompt);
            let qpos = estimate_query_pos_from_tokens(&atlas, &ids, ScopeLevel::Player);
            let vp = atlas.void_repulsion_penalty(qpos);
            assert!(
                vp < 0.05,
                "Expected negligible void penalty for '{prompt}', got {vp} at {qpos:?}"
            );
        }
    }
}
