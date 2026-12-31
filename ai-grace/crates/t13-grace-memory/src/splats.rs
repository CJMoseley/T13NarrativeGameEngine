//! Polymorphic Flat `StructuralSplat` Taxonomy + `PortolanSplatAtlas` backed by
//! `t13-grace-store` (`cf_portolan_maps`, `cf_splats_canonical`, `cf_cold_archive`).
//!
//! Enforces:
//! - `SPEC_06 §1.2`: Frequency/confidence alone NEVER promote working memory to
//!   canonical PHASM storage without independent verification.
//! - `PureMetric (0x91)` Lie-algebra bivector blending -> guaranteed unit `Rotor4D`.
//! - `Void` splats act strictly as negative-opacity contradiction/forbidden repellers.

use std::collections::BTreeMap;

use t13_grace_algebra::{
    extract_moss_spectral_signature, Bivector4D, LieAlgebraRotorMap, MossSpectralSignature,
    Multivector4D, Rotor4D,
};
use t13_grace_core::{ScopeLevel, SplatContentTag, Utid};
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
    pub content_tag: SplatContentTag,
}

/// Granularity tier inside a hierarchical nested semantic splat cluster
/// (`Book -> Story -> Chapter -> Paragraph -> Sentence -> Phrase -> TokenChain`).
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum ClusterGranularity {
    Book,
    Story,
    Chapter,
    Paragraph,
    Sentence,
    Phrase,
    TokenChain,
}

/// Typed relation carried by a Cross-Portolan `Edge` splat (`0xC1`).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum EdgeRelationKind {
    Contains,
    PartOf,
    Next,
    Associates,
    Depicts,
    StochasticTransition,
    Metaphor,
    Contradicts,
}

/// Threshold/gating behavior governing when an `Edge` splat may fire.
#[derive(Copy, Clone, Debug, PartialEq)]
pub enum EdgeThresholdMode {
    /// Structural container/hierarchy edge (always traversable within scope).
    Structural,
    /// Requires active node excitation `>= min_activation`.
    Gated { min_activation: f32 },
    /// Sampled continuation edge (always subject to the `λ_max <= 0.85` Markov cap).
    Stochastic { temperature: f32 },
    /// Analogical / cross-stratum leap allowed only in creative/divergent/intuitive modes.
    Metaphorical {
        min_analogy_resonance: f32,
        allow_cross_stratum: bool,
    },
    /// Suppresses downstream continuation once `activation >= trigger_activation`.
    Inhibitory { trigger_activation: f32 },
}

impl EdgeThresholdMode {
    #[inline]
    pub fn allows_traversal(self, activation: f32, allow_metaphorical: bool) -> bool {
        match self {
            Self::Structural => true,
            Self::Gated { min_activation } => activation >= min_activation,
            Self::Stochastic { .. } => true,
            Self::Metaphorical {
                min_analogy_resonance,
                ..
            } => allow_metaphorical && activation >= min_analogy_resonance,
            Self::Inhibitory { trigger_activation } => activation < trigger_activation,
        }
    }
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
    /// Cross-Portolan `Edge` Splat (`0xC1`): typed directional link connecting any two
    /// splats (intra- or cross-Portolan) with a threshold gating policy.
    Edge {
        from_portolan_id: u64,
        from_splat_id: u64,
        to_portolan_id: u64,
        to_splat_id: u64,
        relation: EdgeRelationKind,
        threshold: EdgeThresholdMode,
        transition_prob: f32,
        rotor: Rotor4D,
        target_token_id: Option<u32>,
    },
    /// Multi-Image `VisualFeature` Interference Splat (`0xD1`): stores a compact low-rank
    /// feature basis extracted from CLIP / SigLIP / Gemma 4 vision encoders.
    VisualFeature {
        label: String,
        coords: [f64; 4],
        encoder_id: String,
        basis_dim: u16,
        basis_modes: Vec<Vec<f32>>,
        mode_weights: Vec<f32>,
        source_image_count: u32,
    },
    /// Deep Pre-Ingestion Signal Splat (`0xE1`): FFT, Haar Wavelets, Real Cepstrum,
    /// LZ77 compressibility, entropy, and statistical moments attached to a Portolan/splat.
    SignalEnvelope {
        coords: [f64; 4],
        source_splat_id: u64,
        raw_bytes_preview: Vec<u8>,
        signature: MossSpectralSignature,
    },
}

/// Encodes a `StructuralSplatKind::Edge` into the canonical 80-byte little-endian
/// `BundleSplatType::Edge (0xC1)` payload layout.
#[allow(clippy::too_many_arguments)]
pub fn encode_edge_splat_payload(
    from_portolan_id: u64,
    from_splat_id: u64,
    to_portolan_id: u64,
    to_splat_id: u64,
    relation: EdgeRelationKind,
    threshold: EdgeThresholdMode,
    transition_prob: f32,
    rotor: &Rotor4D,
    target_token_id: Option<u32>,
) -> [u8; 80] {
    let mut out = [0u8; 80];
    out[0..8].copy_from_slice(&from_portolan_id.to_le_bytes());
    out[8..16].copy_from_slice(&from_splat_id.to_le_bytes());
    out[16..24].copy_from_slice(&to_portolan_id.to_le_bytes());
    out[24..32].copy_from_slice(&to_splat_id.to_le_bytes());

    let relation_tag: u8 = match relation {
        EdgeRelationKind::Contains => 0,
        EdgeRelationKind::PartOf => 1,
        EdgeRelationKind::Next => 2,
        EdgeRelationKind::Associates => 3,
        EdgeRelationKind::Depicts => 4,
        EdgeRelationKind::StochasticTransition => 5,
        EdgeRelationKind::Metaphor => 6,
        EdgeRelationKind::Contradicts => 7,
    };
    let (threshold_tag, allow_cross_stratum, threshold_param): (u8, u8, f32) = match threshold {
        EdgeThresholdMode::Structural => (0, 0, 0.0),
        EdgeThresholdMode::Gated { min_activation } => (1, 0, min_activation),
        EdgeThresholdMode::Stochastic { temperature } => (2, 0, temperature),
        EdgeThresholdMode::Metaphorical {
            min_analogy_resonance,
            allow_cross_stratum,
        } => (3, u8::from(allow_cross_stratum), min_analogy_resonance),
        EdgeThresholdMode::Inhibitory { trigger_activation } => (4, 0, trigger_activation),
    };
    let (has_target_token, target_tok): (u8, u32) = match target_token_id {
        Some(id) => (1, id),
        None => (0, 0),
    };

    out[32] = relation_tag;
    out[33] = threshold_tag;
    out[34] = allow_cross_stratum;
    out[35] = has_target_token;
    out[36..40].copy_from_slice(&threshold_param.to_le_bytes());
    out[40..44].copy_from_slice(&transition_prob.to_le_bytes());
    out[44..48].copy_from_slice(&target_tok.to_le_bytes());

    out[48..52].copy_from_slice(&(rotor.scalar as f32).to_le_bytes());
    for i in 0..6 {
        let start = 52 + i * 4;
        out[start..start + 4].copy_from_slice(&(rotor.bivectors[i] as f32).to_le_bytes());
    }
    out[76..80].copy_from_slice(&(rotor.pseudoscalar as f32).to_le_bytes());
    out
}

/// Decodes the canonical 80-byte little-endian `BundleSplatType::Edge (0xC1)` payload
/// back into a `StructuralSplatKind::Edge`.
pub fn decode_edge_splat_payload(p: &[u8]) -> Option<StructuralSplatKind> {
    if p.len() < 80 {
        return None;
    }
    let read_u64 = |off: usize| -> u64 {
        u64::from_le_bytes(p[off..off + 8].try_into().unwrap())
    };
    let read_u32 = |off: usize| -> u32 {
        u32::from_le_bytes(p[off..off + 4].try_into().unwrap())
    };
    let read_f32 = |off: usize| -> f32 {
        f32::from_le_bytes(p[off..off + 4].try_into().unwrap())
    };

    let from_portolan_id = read_u64(0);
    let from_splat_id = read_u64(8);
    let to_portolan_id = read_u64(16);
    let to_splat_id = read_u64(24);

    let relation = match p[32] {
        0 => EdgeRelationKind::Contains,
        1 => EdgeRelationKind::PartOf,
        2 => EdgeRelationKind::Next,
        3 => EdgeRelationKind::Associates,
        4 => EdgeRelationKind::Depicts,
        5 => EdgeRelationKind::StochasticTransition,
        6 => EdgeRelationKind::Metaphor,
        7 => EdgeRelationKind::Contradicts,
        _ => return None,
    };

    let allow_cross_stratum = p[34] != 0;
    let target_token_id = if p[35] != 0 {
        Some(read_u32(44))
    } else {
        None
    };
    let threshold_param = read_f32(36);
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
        _ => return None,
    };

    let transition_prob = read_f32(40);
    let rotor = Rotor4D {
        scalar: read_f32(48),
        bivectors: [
            read_f32(52),
            read_f32(56),
            read_f32(60),
            read_f32(64),
            read_f32(68),
            read_f32(72),
        ],
        pseudoscalar: read_f32(76),
    };

    Some(StructuralSplatKind::Edge {
        from_portolan_id,
        from_splat_id,
        to_portolan_id,
        to_splat_id,
        relation,
        threshold,
        transition_prob,
        rotor,
        target_token_id,
    })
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
    pub signal_attachments: BTreeMap<u64, MossSpectralSignature>,
}

impl PortolanSplatAtlas {
    pub fn new() -> Self {
        Self::default()
    }

    /// Extracts a 28D MOSS deep signal signature from `raw_bytes` and attaches it to `splat_id`.
    pub fn attach_signal_to_splat(&mut self, splat_id: u64, raw_bytes: &[u8]) -> MossSpectralSignature {
        let sig = extract_moss_spectral_signature(raw_bytes);
        self.signal_attachments.insert(splat_id, sig.clone());
        sig
    }

    /// Retrieves any attached deep signal signature for `splat_id`.
    pub fn splat_signal(&self, splat_id: u64) -> Option<&MossSpectralSignature> {
        self.signal_attachments.get(&splat_id)
    }

    /// Averages the 28D deep signal vectors across all `SignalEnvelope` splats and
    /// `signal_attachments` owned by `portolan_id`.
    pub fn aggregate_portolan_signal_vec28(&self, portolan_id: u64) -> Option<[f32; 28]> {
        let mut acc = [0.0_f32; 28];
        let mut count = 0usize;
        for (&sid, splat) in &self.splats {
            if splat.owner_portolan_id != portolan_id {
                continue;
            }
            if let StructuralSplatKind::SignalEnvelope { signature, .. } = &splat.kind {
                let v = signature.to_feature_vec_28();
                for i in 0..28 {
                    acc[i] += v[i];
                }
                count += 1;
            } else if let Some(sig) = self.signal_attachments.get(&sid) {
                let v = sig.to_feature_vec_28();
                for i in 0..28 {
                    acc[i] += v[i];
                }
                count += 1;
            }
        }
        if count == 0 {
            return None;
        }
        let inv = 1.0 / count as f32;
        for x in &mut acc {
            *x *= inv;
        }
        Some(acc)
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
                } => {
                    val.push(0xC1);
                    let enc = encode_edge_splat_payload(
                        *from_portolan_id,
                        *from_splat_id,
                        *to_portolan_id,
                        *to_splat_id,
                        *relation,
                        *threshold,
                        *transition_prob,
                        rotor,
                        *target_token_id,
                    );
                    val.extend_from_slice(&enc);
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

    /// Returns all outgoing `Edge` splats originating from `from_splat_id` visible to `viewer_scope`.
    pub fn outgoing_edges(
        &self,
        from_splat_id: u64,
        viewer_scope: ScopeLevel,
    ) -> Vec<&StructuralSplat> {
        self.splats
            .values()
            .filter(|s| {
                s.provenance.scope <= viewer_scope
                    && matches!(
                        s.kind,
                        StructuralSplatKind::Edge { from_splat_id: f, .. } if f == from_splat_id
                    )
            })
            .collect()
    }

    /// Returns outgoing `Edge` splats from `from_splat_id` whose `EdgeThresholdMode` permits traversal.
    pub fn traversable_edges(
        &self,
        from_splat_id: u64,
        viewer_scope: ScopeLevel,
        activation: f32,
        allow_metaphorical: bool,
    ) -> Vec<&StructuralSplat> {
        self.splats
            .values()
            .filter(|s| {
                s.provenance.scope <= viewer_scope
                    && match s.kind {
                        StructuralSplatKind::Edge {
                            from_splat_id: f,
                            threshold,
                            ..
                        } => {
                            f == from_splat_id
                                && threshold.allows_traversal(activation, allow_metaphorical)
                        }
                        _ => false,
                    }
            })
            .collect()
    }

    /// Returns all `Edge` splats connecting `portolan_id` to a different Portolan.
    pub fn cross_portolan_edges(
        &self,
        portolan_id: u64,
        viewer_scope: ScopeLevel,
    ) -> Vec<&StructuralSplat> {
        self.splats
            .values()
            .filter(|s| {
                s.provenance.scope <= viewer_scope
                    && matches!(
                        s.kind,
                        StructuralSplatKind::Edge {
                            from_portolan_id,
                            to_portolan_id,
                            ..
                        } if from_portolan_id != to_portolan_id
                            && (from_portolan_id == portolan_id || to_portolan_id == portolan_id)
                    )
            })
            .collect()
    }

    /// Returns child splat IDs connected via `EdgeRelationKind::Contains`.
    pub fn cluster_children(&self, parent_splat_id: u64, viewer_scope: ScopeLevel) -> Vec<u64> {
        self.splats
            .values()
            .filter_map(|s| {
                if s.provenance.scope > viewer_scope {
                    return None;
                }
                match s.kind {
                    StructuralSplatKind::Edge {
                        from_splat_id,
                        to_splat_id,
                        relation: EdgeRelationKind::Contains,
                        ..
                    } if from_splat_id == parent_splat_id => Some(to_splat_id),
                    _ => None,
                }
            })
            .collect()
    }

    /// Returns `(normalized_token_probs, clamped_markov_weight, synaptic_misfire)`.
    /// Clamps Markov weight to `0.0..=0.95` (leaving `>= 5%` live neural composition; recommended default `0.50`)
    /// and triggers a PageRank-style random teleportation misfire when `rng_u01 < misfire_prob`.
    pub fn stochastic_edge_prior(
        &self,
        from_splat_id: u64,
        viewer_scope: ScopeLevel,
        activation: f32,
        max_markov_weight: f32,
        misfire_prob: f32,
        rng_u01: f32,
    ) -> (Vec<(u32, f32)>, f32, bool) {
        let cap = max_markov_weight.clamp(0.0, 0.95);
        let misfire = misfire_prob > 0.0 && rng_u01 >= 0.0 && rng_u01 < misfire_prob;
        let mut raw: Vec<(u32, f32)> = Vec::new();
        let mut total = 0.0_f32;
        for s in self.splats.values() {
            if s.provenance.scope > viewer_scope {
                continue;
            }
            if let StructuralSplatKind::Edge {
                from_splat_id: f,
                threshold,
                transition_prob,
                target_token_id: Some(tok),
                ..
            } = s.kind
            {
                if f == from_splat_id
                    && transition_prob > 0.0
                    && threshold.allows_traversal(activation, misfire)
                {
                    raw.push((tok, transition_prob));
                    total += transition_prob;
                }
            }
        }
        if total > 1e-8 {
            let inv = 1.0 / total;
            for (_, p) in &mut raw {
                *p *= inv;
            }
        }
        let weight = if raw.is_empty() { 0.0 } else { cap };
        (raw, weight, misfire)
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
                content_tag: SplatContentTag::default(),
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
                        content_tag: SplatContentTag::default(),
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
                        content_tag: SplatContentTag::default(),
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

    #[test]
    fn threshold_edge_types_nested_clusters_and_markov_cap() {
        let mut atlas = PortolanSplatAtlas::new();
        for pid in [1u64, 2u64, 3u64] {
            atlas
                .insert_portolan(
                    PortolanFrameNode {
                        portolan_id: pid,
                        shard_id: 0,
                        coords: [pid as f64, 0.0, 0.0, 0.0],
                        stacking_axis: 0,
                        shared_dim_id: 0,
                        chain_addr: PortolanChainAddress::default(),
                        neighbor_rings: vec![pid],
                        pheromone_density: 1.0,
                        standing_wave_energy: 1.0,
                    },
                    None,
                )
                .unwrap();
        }
        let prov = |scope: ScopeLevel| SplatProvenance {
            creator: "test".into(),
            policy_version: 1,
            revision_id: 1,
            parent_revision_id: 0,
            evidence_summary: "v0.8 edge test".into(),
            verified_independently: true,
            scope,
            content_tag: SplatContentTag::default(),
        };
        let add_edge = |atlas: &mut PortolanSplatAtlas,
                        id: u64,
                        fp: u64,
                        fs: u64,
                        tp: u64,
                        ts: u64,
                        rel: EdgeRelationKind,
                        thr: EdgeThresholdMode,
                        prob: f32,
                        tok: Option<u32>| {
            atlas
                .promote_canonical_splat(
                    StructuralSplat {
                        splat_id: id,
                        shard_id: 0,
                        owner_portolan_id: fp,
                        kind: StructuralSplatKind::Edge {
                            from_portolan_id: fp,
                            from_splat_id: fs,
                            to_portolan_id: tp,
                            to_splat_id: ts,
                            relation: rel,
                            threshold: thr,
                            transition_prob: prob,
                            rotor: Rotor4D::IDENTITY,
                            target_token_id: tok,
                        },
                        provenance: prov(ScopeLevel::Player),
                    },
                    None,
                )
                .unwrap();
        };

        // VisualFeature splat for "A Maid's Tale"
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 201,
                    shard_id: 0,
                    owner_portolan_id: 2,
                    kind: StructuralSplatKind::VisualFeature {
                        label: "ironmaster_item_010".into(),
                        coords: [1.0, 0.0, 0.0, 0.0],
                        encoder_id: "clip_local".into(),
                        basis_dim: 4,
                        basis_modes: vec![vec![1.0, 0.0, 0.0, 0.0]],
                        mode_weights: vec![1.0],
                        source_image_count: 33,
                    },
                    provenance: prov(ScopeLevel::Player),
                },
                None,
            )
            .unwrap();

        // Book (100) -> Story (101) -> Depicts VisualFeature (201) across Portolans
        add_edge(&mut atlas, 1, 1, 100, 1, 101, EdgeRelationKind::Contains, EdgeThresholdMode::Structural, 1.0, None);
        add_edge(&mut atlas, 2, 1, 101, 2, 201, EdgeRelationKind::Depicts, EdgeThresholdMode::Gated { min_activation: 0.6 }, 1.0, None);
        add_edge(&mut atlas, 3, 1, 101, 3, 301, EdgeRelationKind::Metaphor, EdgeThresholdMode::Metaphorical { min_analogy_resonance: 0.5, allow_cross_stratum: true }, 0.8, None);
        add_edge(&mut atlas, 4, 1, 101, 1, 102, EdgeRelationKind::StochasticTransition, EdgeThresholdMode::Stochastic { temperature: 1.0 }, 0.7, Some(42));
        add_edge(&mut atlas, 5, 1, 101, 1, 103, EdgeRelationKind::Contradicts, EdgeThresholdMode::Inhibitory { trigger_activation: 0.8 }, 0.5, Some(99));

        assert_eq!(atlas.cluster_children(100, ScopeLevel::Player), vec![101]);
        assert_eq!(atlas.cross_portolan_edges(1, ScopeLevel::Player).len(), 2);

        // Low activation (0.3) without metaphor: Stochastic + Inhibitory (0.3 < 0.8) pass; Gated (0.6) & Metaphor blocked
        assert_eq!(atlas.traversable_edges(101, ScopeLevel::Player, 0.3, false).len(), 2);
        // High activation (0.9) with metaphor: Gated + Metaphor + Stochastic pass; Inhibitory (0.9 >= 0.8) blocked
        assert_eq!(atlas.traversable_edges(101, ScopeLevel::Player, 0.9, true).len(), 3);

        // Configurable Markov cap: 0.50 default preserved, 0.99 clamped to 0.95 ceiling
        let (_, w50, _) = atlas.stochastic_edge_prior(101, ScopeLevel::Player, 0.9, 0.50, 0.0, 0.5);
        assert!((w50 - 0.50).abs() < 1e-6);
        let (probs, w, misfire) = atlas.stochastic_edge_prior(101, ScopeLevel::Player, 0.9, 0.99, 1e-4, 5e-5);
        assert!((w - 0.95).abs() < 1e-6);
        assert!(misfire);
        assert_eq!(probs.len(), 1);
        assert_eq!(probs[0].0, 42);
    }

    #[test]
    fn signal_envelope_and_attachment_aggregate_to_vec28() {
        let mut atlas = PortolanSplatAtlas::new();
        atlas
            .insert_portolan(
                PortolanFrameNode {
                    portolan_id: 7,
                    shard_id: 0,
                    coords: [0.0, 0.0, 0.0, 0.0],
                    stacking_axis: 0,
                    shared_dim_id: 0,
                    chain_addr: crate::portolan_atlas::PortolanChainAddress::default(),
                    neighbor_rings: Vec::new(),
                    pheromone_density: 0.0,
                    standing_wave_energy: 0.0,
                },
                None,
            )
            .unwrap();
        let sample = b"Detective Fiona Talbot inspects the alchemical iron grate.";
        let sig = extract_moss_spectral_signature(sample);
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 700,
                    shard_id: 0,
                    owner_portolan_id: 7,
                    kind: StructuralSplatKind::SignalEnvelope {
                        coords: [0.1, 0.2, 0.3, 0.4],
                        source_splat_id: 0,
                        raw_bytes_preview: sample.to_vec(),
                        signature: sig,
                    },
                    provenance: SplatProvenance {
                        creator: "test".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: "signal test".into(),
                        verified_independently: true,
                        scope: ScopeLevel::Player,
                        content_tag: SplatContentTag::default(),
                    },
                },
                None,
            )
            .unwrap();
        atlas.attach_signal_to_splat(700, sample);
        assert!(atlas.splat_signal(700).is_some());
        let agg = atlas.aggregate_portolan_signal_vec28(7).unwrap();
        assert!(agg.iter().all(|v| v.is_finite()));
        assert!(agg.iter().any(|&v| v.abs() > 1e-4));
    }
}
