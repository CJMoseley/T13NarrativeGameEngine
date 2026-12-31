//! Live loader & token-to-4D retrieval helpers for paged `T13BNDL1` Portolan Atlas bundles.

use std::collections::HashMap;
use std::path::Path;

use t13_grace_algebra::{Multivector4D, Rotor4D};
use t13_grace_core::{ScopeLevel, SplatContentTag, Utid};
use t13_grace_memory::{
    minkowski_distance_4d, CascadingReferentPyramid, EdgeRelationKind, EdgeThresholdMode,
    PortolanChainAddress, PortolanFrameNode, PortolanSplatAtlas, SplatProvenance, StructuralSplat,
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

/// Loads a paged `T13BNDL1` bundle directory into a live in-memory `PortolanSplatAtlas`.
pub fn load_portolan_atlas_from_bundle_dir(dir: &Path) -> Result<PortolanSplatAtlas, String> {
    let bundle = import_paged_manifold_bundle(dir)?;
    let mut atlas = PortolanSplatAtlas::new();
    let mut frame_meta: HashMap<u64, (u32, [f64; 4])> = HashMap::with_capacity(bundle.portolans.len());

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

        let kind = match rec.splat_type {
            BundleSplatType::Anchor => {
                evidence_summary = String::from_utf8_lossy(&rec.payload).into_owned();
                StructuralSplatKind::Anchor { coords: owner_coords }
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
            BundleSplatType::Boundary => StructuralSplatKind::Boundary {
                translation_matrix: [0.0; 16],
            },
            BundleSplatType::Velocity => StructuralSplatKind::Velocity {
                coords: owner_coords,
                velocity: [0.0; 4],
                influence_range: 1.0,
                decay: 0.9,
            },
            BundleSplatType::ContextRegion => {
                let label = String::from_utf8_lossy(&rec.payload).into_owned();
                evidence_summary = label.clone();
                StructuralSplatKind::ContextRegion {
                    label,
                    coords: owner_coords,
                    radius_4d: 2.5,
                    direction_sig: Vec::new(),
                    min_cosine: 0.25,
                    steering_gain: 0.15,
                    hard_reject: false,
                }
            }
            BundleSplatType::Edge => {
                if rec.payload.len() >= 80 {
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
                    evidence_summary,
                    verified_independently: true,
                    scope,
                    content_tag: SplatContentTag::from_bytes(rec.content_tag),
                },
            },
            None,
        )?;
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
        if splat.provenance.scope > viewer_scope || void_portolans.contains(&splat.owner_portolan_id) {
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
        return [sum[0] / count, sum[1] / count, sum[2] / count, sum[3] / count];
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
        [sum[0] / count, sum[1] / count, sum[2] / count, sum[3] / count]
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
        let atlas_p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../models/t13-canonical-atlas");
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
