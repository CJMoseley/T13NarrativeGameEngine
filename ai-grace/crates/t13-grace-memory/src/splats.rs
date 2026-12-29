//! Polymorphic Flat `StructuralSplat` Taxonomy + `PortolanSplatAtlas` backed by
//! `t13-grace-store` (`cf_portolan_maps`, `cf_splats_canonical`, `cf_cold_archive`).
//!
//! Enforces:
//! - `SPEC_06 §1.2`: Frequency/confidence alone NEVER promote working memory to
//!   canonical PHASM storage without independent verification.
//! - `PureMetric (0x91)` Lie-algebra bivector blending -> guaranteed unit `Rotor4D`.
//! - `Void` splats act strictly as negative-opacity contradiction/forbidden repellers.

use std::collections::BTreeMap;

use t13_grace_algebra::{Bivector4D, LieAlgebraRotorMap, Multivector4D, Rotor4D};
use t13_grace_core::{ScopeLevel, Utid};
use t13_grace_store::{key_portolan, key_splat, GraceColumnFamily, GraceStorageEngine};

use crate::portolan_atlas::{CascadingReferentPyramid, PortolanFrameNode};

#[inline]
fn euclidean_distance_4d(a: [f64; 4], b: [f64; 4]) -> f32 {
    let dx = a[0] - b[0];
    let dy = a[1] - b[1];
    let dz = a[2] - b[2];
    let dw = a[3] - b[3];
    (dx * dx + dy * dy + dz * dz + dw * dw).sqrt() as f32
}

/// `SPEC_01 §4.2` provenance & versioned revision metadata.
#[derive(Clone, Debug, PartialEq)]
pub struct SplatProvenance {
    pub creator: String,
    pub policy_version: u32,
    pub revision_id: u32,
    pub parent_revision_id: u32,
    pub evidence_summary: String,
    pub verified_independently: bool,
    pub scope: ScopeLevel,
}

#[derive(Clone, Debug)]
pub enum StructuralSplatKind {
    Anchor {
        coords: [f64; 4],
    },
    PendingAnchor {
        coords: [f64; 4],
        expiry_step: u64,
    },
    /// Semantic Splat (`0xA1`): local 4D polar vector `(θ1, θ2, θ3, ρ)` in Ring 0
    /// + 48-byte 6-ring cascading referent pyramid across 63 stacked Portolans.
    Semantic {
        utid: Utid,
        local_polar: [f64; 4],
        pyramid: CascadingReferentPyramid,
        activation: f32,
        confidence: f32,
    },
    /// Pure Metric Splat (`0x91`): full 16-blade `Cl(4,0)` multivector + 6-ring pyramid.
    PureMetric {
        multivector: Multivector4D,
        curvature_constant: f32,
        influence_radius: f32,
        coords: [f64; 4],
        pyramid: CascadingReferentPyramid,
    },
    Boundary {
        translation_matrix: [f32; 16],
    },
    /// Void Splat: strictly negative-opacity contradiction/forbidden-zone repeller.
    Void {
        coords: [f64; 4],
        negative_opacity: f32,
        radius: f32,
    },
    Velocity {
        coords: [f64; 4],
        velocity: [f32; 4],
        influence_range: f32,
        decay: f32,
    },
    /// Context Region Splat (`0xB1`): soft steering + hard pass/fail boundary
    /// constraining generated latent vectors to stay inside an active narrative,
    /// lore, or task region.
    ContextRegion {
        label: String,
        coords: [f64; 4],
        radius_4d: f32,
        direction_sig: Vec<f32>,
        min_cosine: f32,
        steering_gain: f32,
        hard_reject: bool,
    },
}

/// Evaluation result returned by `PortolanSplatAtlas::evaluate_context_region`
/// or `evaluate_ephemeral_context_region`.
#[derive(Clone, Debug, PartialEq)]
pub struct ContextRegionEval {
    pub matched_regions: usize,
    pub in_region: bool,
    pub min_distance_4d: f32,
    pub max_cosine: f32,
    pub steering_vec: Vec<f32>,
}

/// Computes cosine similarity between two float slices (`0.0` if empty or zero-norm).
#[inline]
pub fn cosine_similarity_f32(a: &[f32], b: &[f32]) -> f32 {
    let n = a.len().min(b.len());
    if n == 0 {
        return 0.0;
    }
    let mut dot = 0.0_f64;
    let mut na = 0.0_f64;
    let mut nb = 0.0_f64;
    for i in 0..n {
        let av = a[i] as f64;
        let bv = b[i] as f64;
        dot += av * bv;
        na += av * av;
        nb += bv * bv;
    }
    let denom = (na * nb).sqrt();
    if denom < 1e-12 {
        0.0
    } else {
        (dot / denom) as f32
    }
}

/// Normalizes a vector in-place to unit L2 length.
#[inline]
fn normalize_vec_unit(v: &mut [f32]) {
    let norm = v.iter().map(|&x| (x as f64) * (x as f64)).sum::<f64>().sqrt();
    if norm > 1e-12 {
        let inv = (1.0 / norm) as f32;
        for x in v.iter_mut() {
            *x *= inv;
        }
    }
}

/// Evaluates an ephemeral (per-turn dynamic prompt/Pattern) `ContextRegion` constraint
/// against a 4D query coordinate and candidate latent signature vector.
pub fn evaluate_ephemeral_context_region(
    coords: [f64; 4],
    radius_4d: f32,
    direction_sig: &[f32],
    min_cosine: f32,
    query_pos: [f64; 4],
    latent_sig: &[f32],
) -> ContextRegionEval {
    let dist = euclidean_distance_4d(query_pos, coords);
    let cos = cosine_similarity_f32(direction_sig, latent_sig);
    let in_dist = radius_4d <= 0.0 || dist <= radius_4d;
    let in_cos = direction_sig.is_empty() || cos >= min_cosine;
    let mut steering_vec = direction_sig.to_vec();
    normalize_vec_unit(&mut steering_vec);
    ContextRegionEval {
        matched_regions: 1,
        in_region: in_dist && in_cos,
        min_distance_4d: dist,
        max_cosine: cos,
        steering_vec,
    }
}

#[derive(Clone, Debug)]
pub struct StructuralSplat {
    pub splat_id: u64,
    pub shard_id: u32,
    pub owner_portolan_id: u64,
    pub kind: StructuralSplatKind,
    pub provenance: SplatProvenance,
}

/// Stacked 4D Portolan Atlas & Splat Registry with durable 7-CF persistence hooks.
#[derive(Default)]
pub struct PortolanSplatAtlas {
    pub portolans: BTreeMap<u64, PortolanFrameNode>,
    pub splats: BTreeMap<u64, StructuralSplat>,
}

impl PortolanSplatAtlas {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn insert_portolan(
        &mut self,
        node: PortolanFrameNode,
        store: Option<&mut dyn GraceStorageEngine>,
    ) -> Result<(), String> {
        if let Some(db) = store {
            let k = key_portolan(node.shard_id, node.portolan_id);
            let mut val = Vec::with_capacity(48);
            for &c in &node.coords {
                val.extend_from_slice(&c.to_le_bytes());
            }
            val.push(node.stacking_axis);
            val.extend_from_slice(&node.shared_dim_id.to_le_bytes());
            db.put(GraceColumnFamily::PortolanMaps, &k, &val)?;
        }
        self.portolans.insert(node.portolan_id, node);
        Ok(())
    }

    /// Promotes a splat into canonical storage. Enforces `SPEC_06 §1.2`: non-transient
    /// canonical promotion requires `verified_independently == true` (frequency/confidence
    /// alone are never sufficient).
    pub fn promote_canonical_splat(
        &mut self,
        splat: StructuralSplat,
        store: Option<&mut dyn GraceStorageEngine>,
    ) -> Result<(), String> {
        if !self.portolans.contains_key(&splat.owner_portolan_id) {
            return Err(format!(
                "Owner portolan {} missing from atlas",
                splat.owner_portolan_id
            ));
        }
        if !splat.provenance.verified_independently {
            return Err(
                "SPEC_06 §1.2 violation: cannot promote unverified splat to canonical PHASM store"
                    .into(),
            );
        }
        if let Some(db) = store {
            let k = key_splat(splat.shard_id, splat.splat_id, splat.provenance.revision_id);
            let mut val = Vec::new();
            val.extend_from_slice(&splat.owner_portolan_id.to_le_bytes());
            val.push(splat.provenance.scope as u8);
            match &splat.kind {
                StructuralSplatKind::Semantic { pyramid, utid, .. } => {
                    val.push(0xA1);
                    val.extend_from_slice(&utid.0.to_le_bytes());
                    for r in pyramid.to_raw_rings() {
                        val.extend_from_slice(&r.to_le_bytes());
                    }
                }
                StructuralSplatKind::PureMetric {
                    multivector,
                    pyramid,
                    ..
                } => {
                    val.push(0x91);
                    for b in &multivector.blades {
                        val.extend_from_slice(&b.to_le_bytes());
                    }
                    for r in pyramid.to_raw_rings() {
                        val.extend_from_slice(&r.to_le_bytes());
                    }
                }
                _ => {
                    val.push(0x01);
                }
            }
            db.put(GraceColumnFamily::SplatsCanonical, &k, &val)?;
        }
        self.splats.insert(splat.splat_id, splat);
        Ok(())
    }

    /// Blends Grade-2 bivectors of nearby `PureMetric (0x91)` splats in Lie-algebra
    /// space and maps once via `Rotor4D::exp_map`, guaranteeing an exact unit 4D rotor.
    /// Uses spherical 4D Euclidean distance so distant light-cone points never bleed across strata.
    pub fn blend_metric_rotor(
        &self,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
        base_bivector: Bivector4D,
    ) -> (Bivector4D, Rotor4D) {
        let mut eff = base_bivector;
        for splat in self.splats.values() {
            if splat.provenance.scope > viewer_scope {
                continue;
            }
            if let StructuralSplatKind::PureMetric {
                multivector,
                influence_radius,
                coords,
                ..
            } = &splat.kind
            {
                let d = euclidean_distance_4d(query_pos, *coords);
                let r = influence_radius.max(1e-4);
                if d > r * 2.0 {
                    continue;
                }
                let w = (-2.0 * (d / r) * (d / r)).exp();
                for i in 0..6 {
                    eff.components[i] += w * multivector.blades[5 + i];
                }
            }
        }
        let rotor = Rotor4D::exp_map(&eff);
        (eff, rotor)
    }

    /// Computes repulsive deflection force from nearby `Void` splats (contradictions /
    /// forbidden regions) using spherical 4D Euclidean distance so unrelated prompts
    /// along the Minkowski light-cone never trigger false global logit damping.
    pub fn void_repulsion_penalty(&self, query_pos: [f64; 4]) -> f32 {
        let mut penalty = 0.0_f32;
        for splat in self.splats.values() {
            if let StructuralSplatKind::Void {
                coords,
                negative_opacity,
                radius,
            } = &splat.kind
            {
                let d = euclidean_distance_4d(query_pos, *coords);
                let r = radius.max(1e-4);
                if d < r * 2.0 {
                    penalty += negative_opacity * (-2.0 * (d / r) * (d / r)).exp();
                }
            }
        }
        penalty
    }

    /// Dimensional Referent Traversal (`SPEC_15 §3`): returns the splat's cascading
    /// pyramid if hit directly, or interpolates surrounding splats in the active Portolan.
    pub fn resolve_referent_pyramid(
        &self,
        portolan_id: u64,
        direct_splat_id: Option<u64>,
        viewer_scope: ScopeLevel,
        far_pivot: f64,
    ) -> Option<CascadingReferentPyramid> {
        if let Some(id) = direct_splat_id {
            if let Some(s) = self.splats.get(&id) {
                if s.provenance.scope <= viewer_scope {
                    match &s.kind {
                        StructuralSplatKind::Semantic { pyramid, .. }
                        | StructuralSplatKind::PureMetric { pyramid, .. } => return Some(*pyramid),
                        _ => {}
                    }
                }
            }
        }
        let mut neighbors = Vec::new();
        for s in self.splats.values() {
            if s.owner_portolan_id != portolan_id || s.provenance.scope > viewer_scope {
                continue;
            }
            match &s.kind {
                StructuralSplatKind::Semantic {
                    pyramid,
                    activation,
                    ..
                } => neighbors.push(((*activation).max(0.1) as f64, pyramid)),
                StructuralSplatKind::PureMetric { pyramid, .. } => neighbors.push((1.0, pyramid)),
                _ => {}
            }
        }
        if neighbors.is_empty() {
            None
        } else {
            Some(CascadingReferentPyramid::interpolate_unmapped(
                &neighbors, far_pivot,
            ))
        }
    }

    /// Evaluates all visible `ContextRegion (0xB1)` splats in the atlas against
    /// `(query_pos, latent_sig)` and returns a pass/fail gate plus unit steering vector.
    pub fn evaluate_context_region(
        &self,
        query_pos: [f64; 4],
        latent_sig: &[f32],
        viewer_scope: ScopeLevel,
    ) -> ContextRegionEval {
        let mut matched_regions = 0usize;
        let mut min_distance_4d = f32::INFINITY;
        let mut max_cosine = f32::NEG_INFINITY;
        let mut any_pass = false;
        let mut any_hard = false;
        let mut steer_accum: Vec<f32> = Vec::new();

        for splat in self.splats.values() {
            if splat.provenance.scope > viewer_scope {
                continue;
            }
            if let StructuralSplatKind::ContextRegion {
                coords,
                radius_4d,
                direction_sig,
                min_cosine,
                steering_gain,
                hard_reject,
                ..
            } = &splat.kind
            {
                matched_regions += 1;
                let dist = euclidean_distance_4d(query_pos, *coords);
                let cos = cosine_similarity_f32(direction_sig, latent_sig);
                if dist < min_distance_4d {
                    min_distance_4d = dist;
                }
                if cos > max_cosine {
                    max_cosine = cos;
                }
                let in_dist = *radius_4d <= 0.0 || dist <= *radius_4d;
                let in_cos = direction_sig.is_empty() || cos >= *min_cosine;
                if in_dist && in_cos {
                    any_pass = true;
                }
                if *hard_reject {
                    any_hard = true;
                }
                if *steering_gain > 0.0 && !direction_sig.is_empty() {
                    if steer_accum.len() < direction_sig.len() {
                        steer_accum.resize(direction_sig.len(), 0.0);
                    }
                    let mut u = direction_sig.clone();
                    normalize_vec_unit(&mut u);
                    for (i, &val) in u.iter().enumerate() {
                        steer_accum[i] += (*steering_gain) * val;
                    }
                }
            }
        }

        if matched_regions == 0 {
            return ContextRegionEval {
                matched_regions: 0,
                in_region: true,
                min_distance_4d: 0.0,
                max_cosine: 1.0,
                steering_vec: Vec::new(),
            };
        }
        normalize_vec_unit(&mut steer_accum);
        ContextRegionEval {
            matched_regions,
            in_region: if any_hard { any_pass } else { true },
            min_distance_4d,
            max_cosine,
            steering_vec: steer_accum,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::portolan_atlas::PortolanChainAddress;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};
    use t13_grace_store::{LsmStore, StorageConfig};

    #[test]
    fn metric_splat_blend_produces_unit_rotor_and_enforces_promotion_gate() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("t13_atlas_test_{nonce}"));
        let mut db = LsmStore::open(dir.clone(), StorageConfig::default()).unwrap();

        let mut atlas = PortolanSplatAtlas::new();
        atlas
            .insert_portolan(
                PortolanFrameNode {
                    portolan_id: 1,
                    shard_id: 0,
                    coords: [0.0, 0.0, 0.0, 0.0],
                    stacking_axis: 3,
                    shared_dim_id: 3,
                    chain_addr: PortolanChainAddress::default(),
                    neighbor_rings: vec![1],
                    pheromone_density: 1.0,
                    standing_wave_energy: 1.0,
                },
                Some(&mut db),
            )
            .unwrap();

        let mut mv = Multivector4D::ZERO;
        mv.blades[5] = 0.6; // e12
        mv.blades[10] = 0.4; // e34 (general 4D double rotation)
        let pyr = CascadingReferentPyramid::encode_from_distances(&[1.0; 63], 15.0);

        // Unverified candidate MUST be rejected (SPEC_06 §1.2).
        let unverified = StructuralSplat {
            splat_id: 10,
            shard_id: 0,
            owner_portolan_id: 1,
            kind: StructuralSplatKind::PureMetric {
                multivector: mv,
                curvature_constant: 1.0,
                influence_radius: 2.0,
                coords: [0.0, 0.0, 0.0, 0.0],
                pyramid: pyr,
            },
            provenance: SplatProvenance {
                creator: "scout".into(),
                policy_version: 1,
                revision_id: 1,
                parent_revision_id: 0,
                evidence_summary: "self-agreement only".into(),
                verified_independently: false,
                scope: ScopeLevel::Player,
            },
        };
        assert!(atlas.promote_canonical_splat(unverified.clone(), Some(&mut db)).is_err());

        // Verified splat promotes & persists into cf_splats_canonical.
        let mut verified = unverified;
        verified.provenance.verified_independently = true;
        verified.provenance.evidence_summary = "canonical T13 rule".into();
        atlas.promote_canonical_splat(verified, Some(&mut db)).unwrap();

        let (_, rotor) = atlas.blend_metric_rotor([0.1, 0.0, 0.0, 0.0], ScopeLevel::Player, Bivector4D::ZERO);
        let prod = rotor.compose(&rotor.reverse());
        assert!((prod.scalar - 1.0).abs() < 1e-4);
        assert!(prod.pseudoscalar.abs() < 1e-4);

        // Void splat repels nearby query.
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 20,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::Void {
                        coords: [0.0, 0.0, 0.0, 0.0],
                        negative_opacity: 5.0,
                        radius: 2.0,
                    },
                    provenance: SplatProvenance {
                        creator: "firewall".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: "forbidden HP/XP zone".into(),
                        verified_independently: true,
                        scope: ScopeLevel::Public,
                    },
                },
                Some(&mut db),
            )
            .unwrap();
        assert!(atlas.void_repulsion_penalty([0.0, 0.0, 0.0, 0.0]) > 4.9);

        // Verify persisted record in LSM store.
        let persisted = db
            .get(GraceColumnFamily::SplatsCanonical, &key_splat(0, 10, 1))
            .unwrap();
        assert!(persisted.is_some());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn context_region_splat_accepts_in_region_and_rejects_orthogonal_vectors() {
        let mut atlas = PortolanSplatAtlas::new();
        atlas
            .insert_portolan(
                PortolanFrameNode {
                    portolan_id: 7,
                    shard_id: 0,
                    coords: [1.0, 0.0, 0.0, 0.0],
                    stacking_axis: 0,
                    shared_dim_id: 0,
                    chain_addr: PortolanChainAddress::default(),
                    neighbor_rings: vec![7],
                    pheromone_density: 1.0,
                    standing_wave_energy: 1.0,
                },
                None,
            )
            .unwrap();
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 700,
                    shard_id: 0,
                    owner_portolan_id: 7,
                    kind: StructuralSplatKind::ContextRegion {
                        label: "ironmaster_scene".into(),
                        coords: [1.0, 0.0, 0.0, 0.0],
                        radius_4d: 2.0,
                        direction_sig: vec![1.0, 0.0, 0.0, 0.0],
                        min_cosine: 0.5,
                        steering_gain: 0.25,
                        hard_reject: true,
                    },
                    provenance: SplatProvenance {
                        creator: "test".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: "verified context cone".into(),
                        verified_independently: true,
                        scope: ScopeLevel::Player,
                    },
                },
                None,
            )
            .unwrap();

        let pass_eval =
            atlas.evaluate_context_region([1.2, 0.0, 0.0, 0.0], &[0.9, 0.2, 0.0, 0.0], ScopeLevel::Player);
        assert_eq!(pass_eval.matched_regions, 1);
        assert!(pass_eval.in_region);
        assert!(pass_eval.max_cosine > 0.9);
        assert!((pass_eval.steering_vec[0] - 1.0).abs() < 1e-5);

        let fail_eval =
            atlas.evaluate_context_region([1.2, 0.0, 0.0, 0.0], &[0.0, 1.0, 0.0, 0.0], ScopeLevel::Player);
        assert!(!fail_eval.in_region);
        assert!(fail_eval.max_cosine.abs() < 1e-5);
    }
}
