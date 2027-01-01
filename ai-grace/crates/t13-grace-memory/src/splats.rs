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
#[repr(u8)]
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum SplatOriginKind {
    #[default]
    Unknown = 0,
    Canonical = 1,
    TrainingData = 2,
    ReadPrompt = 3,
    Conversation = 4,
    InternalThought = 5,
    Speculation = 6,
    ModelWeights = 7,
    GelePacket = 8,
    Runtime = 9,
}

impl SplatOriginKind {
    pub fn from_u8(value: u8) -> Self {
        match value {
            1 => Self::Canonical,
            2 => Self::TrainingData,
            3 => Self::ReadPrompt,
            4 => Self::Conversation,
            5 => Self::InternalThought,
            6 => Self::Speculation,
            7 => Self::ModelWeights,
            8 => Self::GelePacket,
            9 => Self::Runtime,
            _ => Self::Unknown,
        }
    }
}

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
    pub origin_kind: SplatOriginKind,
    pub source_ref: String,
    pub first_seen_step: u64,
    pub context_hash: u64,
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
    CrossModelEquivalent,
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

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum EdgeDirectionality {
    Symmetric,
    Directed,
    Antisymmetric,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ScopedEdgeMetadata {
    pub scope_floor: ScopeLevel,
    pub scope_ceiling: ScopeLevel,
    pub domain_pair_hash: u64,
    pub directionality: EdgeDirectionality,
    pub weight: f32,
    pub polarity_boundary_id: Option<u64>,
    pub boundary_epoch: u32,
}

impl Default for ScopedEdgeMetadata {
    fn default() -> Self {
        Self {
            scope_floor: ScopeLevel::Dev,
            scope_ceiling: ScopeLevel::Private,
            domain_pair_hash: 0,
            directionality: EdgeDirectionality::Directed,
            weight: 1.0,
            polarity_boundary_id: None,
            boundary_epoch: 0,
        }
    }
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
    /// Signed gate between coordinate, domain, or scope regimes.
    PolarityBoundary {
        coords: [f64; 4],
        polarity: f32,
        threshold: f32,
        softness: f32,
        radius: f32,
        bridge_rotor: Rotor4D,
        source_domain_hash: u64,
        target_domain_hash: u64,
    },
    /// Bounded affine handoff between domain coordinate frames.
    AffineBoundary {
        coords: [f64; 4],
        matrix: [f32; 16],
        translation: [f32; 4],
        max_condition_number: f32,
        source_domain_hash: u64,
        target_domain_hash: u64,
    },
    /// Scope-aware ephemeral shadow used to bound inference-domain transfer.
    InferenceScope {
        coords: [f64; 4],
        radius: f32,
        scope_floor: ScopeLevel,
        scope_ceiling: ScopeLevel,
        region_splat_id: u64,
        expires_at_epoch: u64,
    },
    /// Local rotor deflection that bends query coordinates without changing stored metrics.
    Warp {
        coords: [f64; 4],
        deflection: [f32; 4],
        rotor: Rotor4D,
        influence_radius: f32,
        strength: f32,
    },
    /// Cold-reference to a `.gele` packet; the packet remains in the GELE library,
    /// while the Portolan stores only identity, applicability, and blend metadata.
    GeleReference {
        coords: [f64; 4],
        gele_id: String,
        gele_ref_hash: u64,
        blend: f32,
        influence_radius: f32,
        checkpoint_crc32: u32,
        atlas_revision: u32,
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
        EdgeRelationKind::CrossModelEquivalent => 8,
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
    decode_scoped_edge_splat_payload(p).map(|(kind, _)| kind)
}

pub fn encode_scoped_edge_splat_payload(
    from_portolan_id: u64,
    from_splat_id: u64,
    to_portolan_id: u64,
    to_splat_id: u64,
    relation: EdgeRelationKind,
    threshold: EdgeThresholdMode,
    transition_prob: f32,
    rotor: &Rotor4D,
    target_token_id: Option<u32>,
    metadata: &ScopedEdgeMetadata,
) -> [u8; 116] {
    let mut out = [0u8; 116];
    out[..80].copy_from_slice(&encode_edge_splat_payload(
        from_portolan_id,
        from_splat_id,
        to_portolan_id,
        to_splat_id,
        relation,
        threshold,
        transition_prob,
        rotor,
        target_token_id,
    ));
    out[80] = metadata.scope_floor as u8;
    out[81] = metadata.scope_ceiling as u8;
    out[82] = match metadata.directionality {
        EdgeDirectionality::Symmetric => 0,
        EdgeDirectionality::Directed => 1,
        EdgeDirectionality::Antisymmetric => 2,
    };
    out[83] = u8::from(metadata.polarity_boundary_id.is_some());
    out[84..92].copy_from_slice(&metadata.domain_pair_hash.to_le_bytes());
    out[92..96].copy_from_slice(&metadata.weight.to_le_bytes());
    out[96..104].copy_from_slice(&metadata.polarity_boundary_id.unwrap_or(0).to_le_bytes());
    out[104..108].copy_from_slice(&metadata.boundary_epoch.to_le_bytes());
    out[108..116].copy_from_slice(&u64::MAX.to_le_bytes());
    out
}

pub fn encode_gele_reference_payload(
    coords: [f64; 4],
    gele_id: &str,
    gele_ref_hash: u64,
    blend: f32,
    influence_radius: f32,
    checkpoint_crc32: u32,
    atlas_revision: u32,
) -> Vec<u8> {
    let id = gele_id.as_bytes();
    let mut payload = Vec::with_capacity(60 + id.len());
    for coord in coords {
        payload.extend_from_slice(&coord.to_le_bytes());
    }
    payload.extend_from_slice(&gele_ref_hash.to_le_bytes());
    payload.extend_from_slice(&blend.clamp(0.0, 1.0).to_le_bytes());
    payload.extend_from_slice(&influence_radius.abs().to_le_bytes());
    payload.extend_from_slice(&checkpoint_crc32.to_le_bytes());
    payload.extend_from_slice(&atlas_revision.to_le_bytes());
    payload.extend_from_slice(&(id.len() as u32).to_le_bytes());
    payload.extend_from_slice(id);
    payload
}

pub fn decode_gele_reference_payload(
    payload: &[u8],
    fallback_coords: [f64; 4],
) -> Option<StructuralSplatKind> {
    if payload.len() < 60 {
        return None;
    }
    let read_f64 = |offset: usize| {
        f64::from_bits(u64::from_le_bytes(
            payload[offset..offset + 8].try_into().unwrap(),
        ))
    };
    let read_f32 =
        |offset: usize| f32::from_le_bytes(payload[offset..offset + 4].try_into().unwrap());
    let read_u32 =
        |offset: usize| u32::from_le_bytes(payload[offset..offset + 4].try_into().unwrap());
    let id_len = read_u32(56) as usize;
    if id_len == 0 || payload.len() != 60 + id_len {
        return None;
    }
    let coords = [read_f64(0), read_f64(8), read_f64(16), read_f64(24)];
    let _ = fallback_coords;
    Some(StructuralSplatKind::GeleReference {
        coords,
        gele_id: String::from_utf8(payload[60..].to_vec()).ok()?,
        gele_ref_hash: u64::from_le_bytes(payload[32..40].try_into().ok()?),
        blend: read_f32(40).clamp(0.0, 1.0),
        influence_radius: read_f32(44).abs(),
        checkpoint_crc32: read_u32(48),
        atlas_revision: read_u32(52),
    })
}

pub fn decode_scoped_edge_splat_payload(
    p: &[u8],
) -> Option<(StructuralSplatKind, ScopedEdgeMetadata)> {
    if p.len() < 80 {
        return None;
    }
    let read_u64 = |off: usize| -> u64 { u64::from_le_bytes(p[off..off + 8].try_into().unwrap()) };
    let read_u32 = |off: usize| -> u32 { u32::from_le_bytes(p[off..off + 4].try_into().unwrap()) };
    let read_f32 = |off: usize| -> f32 { f32::from_le_bytes(p[off..off + 4].try_into().unwrap()) };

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
        8 => EdgeRelationKind::CrossModelEquivalent,
        _ => return None,
    };

    let allow_cross_stratum = p[34] != 0;
    let target_token_id = if p[35] != 0 { Some(read_u32(44)) } else { None };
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

    let kind = StructuralSplatKind::Edge {
        from_portolan_id,
        from_splat_id,
        to_portolan_id,
        to_splat_id,
        relation,
        threshold,
        transition_prob,
        rotor,
        target_token_id,
    };
    if p.len() < 108 {
        return Some((kind, ScopedEdgeMetadata::default()));
    }
    let scope_from = |v: u8| match v {
        0 => ScopeLevel::Dev,
        1 => ScopeLevel::Public,
        2 => ScopeLevel::Player,
        3 => ScopeLevel::Referee,
        9 => ScopeLevel::Private,
        _ => ScopeLevel::Public,
    };
    let metadata = ScopedEdgeMetadata {
        scope_floor: scope_from(p[80]),
        scope_ceiling: scope_from(p[81]),
        directionality: match p[82] {
            0 => EdgeDirectionality::Symmetric,
            2 => EdgeDirectionality::Antisymmetric,
            _ => EdgeDirectionality::Directed,
        },
        domain_pair_hash: u64::from_le_bytes(p[84..92].try_into().ok()?),
        weight: f32::from_le_bytes(p[92..96].try_into().ok()?),
        polarity_boundary_id: if p[83] != 0 {
            Some(u64::from_le_bytes(p[96..104].try_into().ok()?))
        } else {
            None
        },
        boundary_epoch: u32::from_le_bytes(p[104..108].try_into().ok()?),
    };
    Some((kind, metadata))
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

#[derive(Clone, Debug, PartialEq)]
pub struct EdgeTransferDecision {
    pub allowed: bool,
    pub effective_weight: f32,
    pub conflict: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CrossModelBinding {
    pub source_portolan_id: u64,
    pub source_splat_id: u64,
    pub source_model_stack: u64,
    pub target_portolan_id: u64,
    pub target_splat_id: u64,
    pub target_model_stack: u64,
    pub confidence: f32,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum PortolanPurpose {
    Geometry,
    Narrative,
    Navigation,
    Memory,
    Validation,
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
    let norm = v
        .iter()
        .map(|&x| (x as f64) * (x as f64))
        .sum::<f64>()
        .sqrt();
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
    pub edge_metadata: BTreeMap<u64, ScopedEdgeMetadata>,
    pub splat_model_stacks: BTreeMap<u64, u64>,
    pub active_model_stack: Option<u64>,
}

impl PortolanSplatAtlas {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_edge_metadata(&mut self, splat_id: u64, metadata: ScopedEdgeMetadata) {
        self.edge_metadata.insert(splat_id, metadata);
    }

    pub fn set_splat_model_stack(&mut self, splat_id: u64, model_stack_hash: u64) {
        if model_stack_hash != 0 {
            self.splat_model_stacks.insert(splat_id, model_stack_hash);
        }
    }

    pub fn select_model_stack(&mut self, model_stack_hash: Option<u64>) {
        self.active_model_stack = model_stack_hash;
    }

    pub fn best_model_stack_for_purpose(
        &self,
        portolan_id: u64,
        purpose: PortolanPurpose,
        viewer_scope: ScopeLevel,
    ) -> Option<u64> {
        let mut candidates: BTreeMap<u64, (usize, u64)> = BTreeMap::new();
        for splat in self.splats.values() {
            if splat.owner_portolan_id != portolan_id || splat.provenance.scope > viewer_scope {
                continue;
            }
            let Some(stack) = self.splat_model_stacks.get(&splat.splat_id).copied() else {
                continue;
            };
            let purpose_matches = match purpose {
                PortolanPurpose::Geometry => matches!(
                    splat.kind,
                    StructuralSplatKind::PureMetric { .. }
                        | StructuralSplatKind::Warp { .. }
                        | StructuralSplatKind::AffineBoundary { .. }
                ),
                PortolanPurpose::Narrative => matches!(
                    splat.kind,
                    StructuralSplatKind::Semantic { .. }
                        | StructuralSplatKind::ContextRegion { .. }
                ),
                PortolanPurpose::Navigation => matches!(
                    splat.kind,
                    StructuralSplatKind::Velocity { .. } | StructuralSplatKind::Edge { .. }
                ),
                PortolanPurpose::Memory => matches!(
                    splat.kind,
                    StructuralSplatKind::GeleReference { .. }
                        | StructuralSplatKind::PendingAnchor { .. }
                ),
                PortolanPurpose::Validation => matches!(
                    splat.kind,
                    StructuralSplatKind::Void { .. }
                        | StructuralSplatKind::PolarityBoundary { .. }
                        | StructuralSplatKind::InferenceScope { .. }
                ),
            };
            if purpose_matches {
                let quality = usize::from(splat.provenance.verified_independently);
                let entry = candidates.entry(stack).or_default();
                entry.0 += quality + 1;
                entry.1 = entry.1.max(splat.provenance.context_hash);
            }
        }
        candidates
            .into_iter()
            .max_by(
                |(stack_a, (score_a, context_a)), (stack_b, (score_b, context_b))| {
                    score_a
                        .cmp(score_b)
                        .then_with(|| context_a.cmp(context_b))
                        .then_with(|| stack_b.cmp(stack_a))
                },
            )
            .map(|(stack, _)| stack)
    }

    pub fn suggest_cross_model_bindings(
        &self,
        source_model_stack: u64,
        target_model_stack: u64,
        viewer_scope: ScopeLevel,
        minimum_confidence: f32,
        max_per_source: usize,
    ) -> Vec<CrossModelBinding> {
        let mut targets = Vec::new();
        for target in self.splats.values() {
            if target.provenance.scope > viewer_scope
                || self.splat_model_stacks.get(&target.splat_id).copied()
                    != Some(target_model_stack)
            {
                continue;
            }
            if let StructuralSplatKind::Semantic {
                utid, local_polar, ..
            } = &target.kind
            {
                targets.push((target, utid.0, *local_polar));
            }
        }
        let mut bindings = Vec::new();
        for source in self.splats.values() {
            if source.provenance.scope > viewer_scope
                || self.splat_model_stacks.get(&source.splat_id).copied()
                    != Some(source_model_stack)
            {
                continue;
            }
            let StructuralSplatKind::Semantic {
                utid: source_utid,
                local_polar: source_polar,
                ..
            } = &source.kind
            else {
                continue;
            };
            let mut candidates = targets
                .iter()
                .filter_map(|(target, target_utid, target_polar)| {
                    let id_match = *target_utid == source_utid.0;
                    let source_match = !source.provenance.source_ref.is_empty()
                        && source.provenance.source_ref == target.provenance.source_ref;
                    if !id_match && !source_match {
                        return None;
                    }
                    let distance = euclidean_distance_4d(*source_polar, *target_polar);
                    let confidence = if source_match { 0.15 } else { 0.0 }
                        + if id_match { 0.65 } else { 0.0 }
                        + (-(distance as f32) / 4.0).exp() * 0.20;
                    (confidence >= minimum_confidence).then_some((confidence, *target))
                })
                .collect::<Vec<_>>();
            candidates.sort_by(|a, b| {
                b.0.partial_cmp(&a.0)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.1.splat_id.cmp(&b.1.splat_id))
            });
            for (confidence, target) in candidates.into_iter().take(max_per_source.max(1)) {
                bindings.push(CrossModelBinding {
                    source_portolan_id: source.owner_portolan_id,
                    source_splat_id: source.splat_id,
                    source_model_stack,
                    target_portolan_id: target.owner_portolan_id,
                    target_splat_id: target.splat_id,
                    target_model_stack,
                    confidence,
                });
            }
        }
        bindings
    }

    fn model_stack_visible(&self, splat_id: u64) -> bool {
        match (
            self.active_model_stack,
            self.splat_model_stacks.get(&splat_id),
        ) {
            (Some(active), Some(stack)) => active == *stack,
            (Some(_), None) => true,
            _ => true,
        }
    }

    fn model_stack_matches_purpose(
        &self,
        splat: &StructuralSplat,
        purpose: PortolanPurpose,
        viewer_scope: ScopeLevel,
    ) -> bool {
        if !self.model_stack_visible(splat.splat_id) {
            return false;
        }
        let Some(stack) = self.splat_model_stacks.get(&splat.splat_id) else {
            return true;
        };
        self.best_model_stack_for_purpose(splat.owner_portolan_id, purpose, viewer_scope)
            .map_or(true, |best| best == *stack)
    }

    pub fn edge_allowed_for_scope(&self, edge_splat_id: u64, viewer_scope: ScopeLevel) -> bool {
        let metadata = self
            .edge_metadata
            .get(&edge_splat_id)
            .cloned()
            .unwrap_or_default();
        if viewer_scope == ScopeLevel::Dev || viewer_scope == ScopeLevel::Private {
            return true;
        }
        viewer_scope >= metadata.scope_floor && viewer_scope <= metadata.scope_ceiling
    }

    pub fn boundary_transfer_gate(
        &self,
        boundary_id: u64,
        source_polarity: f32,
    ) -> Option<(f32, Rotor4D)> {
        let boundary = self.splats.get(&boundary_id)?;
        let StructuralSplatKind::PolarityBoundary {
            polarity,
            threshold,
            softness,
            bridge_rotor,
            ..
        } = &boundary.kind
        else {
            return None;
        };
        let signed = ((*polarity) * source_polarity - *threshold) / softness.abs().max(1e-4);
        Some((signed.tanh(), *bridge_rotor))
    }

    pub fn edge_transfer_decision(
        &self,
        edge_splat_id: u64,
        viewer_scope: ScopeLevel,
        activation: f32,
        source_polarity: f32,
    ) -> Option<EdgeTransferDecision> {
        let edge = self.splats.get(&edge_splat_id)?;
        let StructuralSplatKind::Edge {
            threshold,
            transition_prob,
            ..
        } = &edge.kind
        else {
            return None;
        };
        if !self.edge_allowed_for_scope(edge_splat_id, viewer_scope)
            || !threshold.allows_traversal(activation, true)
        {
            return Some(EdgeTransferDecision {
                allowed: false,
                effective_weight: 0.0,
                conflict: 0.0,
            });
        }
        let metadata = self
            .edge_metadata
            .get(&edge_splat_id)
            .cloned()
            .unwrap_or_default();
        let (gate, conflict) = if let Some(boundary_id) = metadata.polarity_boundary_id {
            match self.boundary_transfer_gate(boundary_id, source_polarity) {
                Some((gate, _)) if gate > 0.0 => (gate, 0.0),
                Some((gate, _)) => (0.0, gate.abs()),
                None => (0.0, 1.0),
            }
        } else {
            (1.0, 0.0)
        };
        if gate <= 0.0 {
            return Some(EdgeTransferDecision {
                allowed: false,
                effective_weight: 0.0,
                conflict,
            });
        }
        Some(EdgeTransferDecision {
            allowed: true,
            effective_weight: metadata.weight.abs().max(*transition_prob).min(1.0) * gate,
            conflict: 0.0,
        })
    }

    pub fn edge_wake_support(&self, portolan_id: u64, viewer_scope: ScopeLevel) -> f32 {
        self.splats
            .values()
            .filter_map(|splat| {
                let StructuralSplatKind::Edge {
                    from_portolan_id,
                    to_portolan_id,
                    ..
                } = splat.kind
                else {
                    return None;
                };
                if from_portolan_id != portolan_id && to_portolan_id != portolan_id {
                    return None;
                }
                self.edge_transfer_decision(splat.splat_id, viewer_scope, 1.0, 1.0)
                    .filter(|decision| decision.allowed)
                    .map(|decision| decision.effective_weight)
            })
            .sum()
    }

    pub fn velocity_wake_support(
        &self,
        portolan_id: u64,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> f32 {
        let Some(owner) = self.portolans.get(&portolan_id) else {
            return 0.0;
        };
        let heading = [
            owner.coords[0] - query_pos[0],
            owner.coords[1] - query_pos[1],
            owner.coords[2] - query_pos[2],
            owner.coords[3] - query_pos[3],
        ];
        let heading_norm = heading.iter().map(|v| v * v).sum::<f64>().sqrt();
        if heading_norm <= 1e-9 {
            return 0.0;
        }
        let mut support = 0.0_f32;
        for splat in self.splats.values() {
            if !self.model_stack_matches_purpose(splat, PortolanPurpose::Navigation, viewer_scope) {
                continue;
            }
            if splat.owner_portolan_id != portolan_id || splat.provenance.scope > viewer_scope {
                continue;
            }
            if let StructuralSplatKind::Velocity {
                velocity,
                influence_range,
                decay,
                ..
            } = &splat.kind
            {
                let alignment = heading
                    .iter()
                    .zip(velocity)
                    .map(|(axis, component)| *axis / heading_norm * f64::from(*component))
                    .sum::<f64>() as f32;
                let distance = euclidean_distance_4d(query_pos, owner.coords);
                let falloff = (-distance / influence_range.abs().max(1e-4)).exp() * *decay;
                support += (alignment.max(0.0) + 0.05) * falloff;
            }
        }
        support.clamp(0.0, 2.0)
    }

    pub fn retrieve_gele_references(
        &self,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
        limit: usize,
        checkpoint_crc32: u32,
        atlas_revision: u32,
    ) -> Vec<(u64, String, f64, f32)> {
        let mut references = self
            .splats
            .values()
            .filter_map(|splat| {
                if splat.provenance.scope > viewer_scope {
                    return None;
                }
                let StructuralSplatKind::GeleReference {
                    coords,
                    gele_id,
                    blend,
                    influence_radius,
                    checkpoint_crc32: stored_checkpoint,
                    atlas_revision: stored_atlas,
                    ..
                } = &splat.kind
                else {
                    return None;
                };
                if (*stored_checkpoint != 0 && *stored_checkpoint != checkpoint_crc32)
                    || (*stored_atlas != 0 && *stored_atlas != atlas_revision)
                {
                    return None;
                }
                let distance = euclidean_distance_4d(query_pos, *coords);
                (distance <= influence_radius.abs().max(1e-4))
                    .then(|| (splat.splat_id, gele_id.clone(), distance as f64, *blend))
            })
            .collect::<Vec<_>>();
        references.sort_by(|a, b| a.2.total_cmp(&b.2));
        references.truncate(limit);
        references
    }

    pub fn boundary_epoch(&self) -> u32 {
        self.edge_metadata
            .values()
            .map(|metadata| metadata.boundary_epoch)
            .max()
            .unwrap_or(0)
    }

    pub fn contains_context_regions(&self) -> bool {
        self.splats
            .values()
            .any(|splat| matches!(splat.kind, StructuralSplatKind::ContextRegion { .. }))
    }

    /// Applies passive Warp splats to a query coordinate without mutating atlas geometry.
    pub fn resolve_warped_position(
        &self,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> [f64; 4] {
        let mut out = query_pos;
        for splat in self.splats.values() {
            if !self.model_stack_matches_purpose(splat, PortolanPurpose::Geometry, viewer_scope) {
                continue;
            }
            if splat.provenance.scope > viewer_scope {
                continue;
            }
            if let StructuralSplatKind::Warp {
                coords,
                deflection,
                influence_radius,
                strength,
                ..
            } = &splat.kind
            {
                let d = euclidean_distance_4d(query_pos, *coords);
                let radius = influence_radius.abs().max(1e-4);
                if d <= radius * 2.0 {
                    let weight =
                        (-2.0 * (d / radius) * (d / radius)).exp() * strength.abs().min(1.0);
                    for i in 0..4 {
                        out[i] += deflection[i] as f64 * weight as f64;
                    }
                }
            }
        }
        out
    }

    /// Applies the nearest bounded affine frame handoff while preserving the original atlas.
    pub fn resolve_affine_position(
        &self,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> [f64; 4] {
        let mut best: Option<(&[f32; 16], &[f32; 4], f32)> = None;
        for splat in self.splats.values() {
            if !self.model_stack_matches_purpose(splat, PortolanPurpose::Geometry, viewer_scope) {
                continue;
            }
            if splat.provenance.scope > viewer_scope {
                continue;
            }
            if let StructuralSplatKind::AffineBoundary {
                coords,
                matrix,
                translation,
                max_condition_number,
                ..
            } = &splat.kind
            {
                let distance = euclidean_distance_4d(query_pos, *coords);
                if distance <= 2.5 && best.as_ref().map_or(true, |best| best.2 > distance) {
                    let row_norm_max = (0..4)
                        .map(|row| {
                            matrix[row * 4..row * 4 + 4]
                                .iter()
                                .map(|v| v.abs())
                                .sum::<f32>()
                        })
                        .fold(0.0_f32, f32::max);
                    let limit = max_condition_number.abs().max(1.0);
                    if row_norm_max.is_finite() && row_norm_max <= limit {
                        best = Some((matrix, translation, distance));
                    }
                }
            }
        }
        let Some((matrix, translation, distance)) = best else {
            return query_pos;
        };
        let weight = (1.0 - distance / 2.5).max(0.0);
        let mut transformed = [0.0_f64; 4];
        for row in 0..4 {
            transformed[row] = matrix[row * 4] as f64 * query_pos[0]
                + matrix[row * 4 + 1] as f64 * query_pos[1]
                + matrix[row * 4 + 2] as f64 * query_pos[2]
                + matrix[row * 4 + 3] as f64 * query_pos[3]
                + translation[row] as f64;
        }
        [
            query_pos[0] * (1.0 - weight as f64) + transformed[0] * weight as f64,
            query_pos[1] * (1.0 - weight as f64) + transformed[1] * weight as f64,
            query_pos[2] * (1.0 - weight as f64) + transformed[2] * weight as f64,
            query_pos[3] * (1.0 - weight as f64) + transformed[3] * weight as f64,
        ]
    }

    /// Extracts a 28D MOSS deep signal signature from `raw_bytes` and attaches it to `splat_id`.
    pub fn attach_signal_to_splat(
        &mut self,
        splat_id: u64,
        raw_bytes: &[u8],
    ) -> MossSpectralSignature {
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
        let query_pos = self.resolve_affine_position(
            self.resolve_warped_position(query_pos, viewer_scope),
            viewer_scope,
        );
        for splat in self.splats.values() {
            if !self.model_stack_matches_purpose(splat, PortolanPurpose::Geometry, viewer_scope) {
                continue;
            }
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
                let scope_shadow_rejects = self.splats.values().any(|scope_splat| {
                    if let StructuralSplatKind::InferenceScope {
                        scope_floor,
                        scope_ceiling,
                        region_splat_id,
                        expires_at_epoch,
                        ..
                    } = scope_splat.kind
                    {
                        region_splat_id == splat.splat_id
                            && expires_at_epoch != 0
                            && (viewer_scope < scope_floor || viewer_scope > scope_ceiling)
                    } else {
                        false
                    }
                });
                if scope_shadow_rejects {
                    continue;
                }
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
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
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

                origin_kind: SplatOriginKind::Unknown,
                source_ref: String::new(),
                first_seen_step: 0,
                context_hash: 0,
            },
        };
        assert!(atlas
            .promote_canonical_splat(unverified.clone(), Some(&mut db))
            .is_err());

        // Verified splat promotes & persists into cf_splats_canonical.
        let mut verified = unverified;
        verified.provenance.verified_independently = true;
        verified.provenance.evidence_summary = "canonical T13 rule".into();
        atlas
            .promote_canonical_splat(verified, Some(&mut db))
            .unwrap();

        let (_, rotor) =
            atlas.blend_metric_rotor([0.1, 0.0, 0.0, 0.0], ScopeLevel::Player, Bivector4D::ZERO);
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

                        origin_kind: SplatOriginKind::Unknown,
                        source_ref: String::new(),
                        first_seen_step: 0,
                        context_hash: 0,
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

                        origin_kind: SplatOriginKind::Unknown,
                        source_ref: String::new(),
                        first_seen_step: 0,
                        context_hash: 0,
                    },
                },
                None,
            )
            .unwrap();

        let pass_eval = atlas.evaluate_context_region(
            [1.2, 0.0, 0.0, 0.0],
            &[0.9, 0.2, 0.0, 0.0],
            ScopeLevel::Player,
        );
        assert_eq!(pass_eval.matched_regions, 1);
        assert!(pass_eval.in_region);
        assert!(pass_eval.max_cosine > 0.9);
        assert!((pass_eval.steering_vec[0] - 1.0).abs() < 1e-5);

        let fail_eval = atlas.evaluate_context_region(
            [1.2, 0.0, 0.0, 0.0],
            &[0.0, 1.0, 0.0, 0.0],
            ScopeLevel::Player,
        );
        assert!(!fail_eval.in_region);
        assert!(fail_eval.max_cosine.abs() < 1e-5);
    }

    fn verified_provenance(scope: ScopeLevel) -> SplatProvenance {
        SplatProvenance {
            creator: "test".into(),
            policy_version: 1,
            revision_id: 1,
            parent_revision_id: 0,
            evidence_summary: "verified".into(),
            verified_independently: true,
            scope,
            content_tag: SplatContentTag::default(),
            origin_kind: SplatOriginKind::Unknown,
            source_ref: String::new(),
            first_seen_step: 0,
            context_hash: 0,
        }
    }

    #[test]
    fn scoped_edges_reject_players_and_polarity_conflicts() {
        let mut atlas = PortolanSplatAtlas::new();
        for pid in [1u64, 2] {
            atlas
                .insert_portolan(
                    PortolanFrameNode {
                        portolan_id: pid,
                        shard_id: 0,
                        coords: [pid as f64, 0.0, 0.0, 0.0],
                        stacking_axis: 0,
                        shared_dim_id: 0,
                        chain_addr: PortolanChainAddress::default(),
                        neighbor_rings: vec![3 - pid],
                        pheromone_density: 1.0,
                        standing_wave_energy: 1.0,
                    },
                    None,
                )
                .unwrap();
        }
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 10,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::Edge {
                        from_portolan_id: 1,
                        from_splat_id: 100,
                        to_portolan_id: 2,
                        to_splat_id: 200,
                        relation: EdgeRelationKind::Next,
                        threshold: EdgeThresholdMode::Structural,
                        transition_prob: 0.7,
                        rotor: Rotor4D::IDENTITY,
                        target_token_id: Some(9),
                    },
                    provenance: verified_provenance(ScopeLevel::Referee),
                },
                None,
            )
            .unwrap();
        atlas.set_edge_metadata(
            10,
            ScopedEdgeMetadata {
                scope_floor: ScopeLevel::Referee,
                scope_ceiling: ScopeLevel::Private,
                boundary_epoch: 7,
                ..ScopedEdgeMetadata::default()
            },
        );
        assert!(
            !atlas
                .edge_transfer_decision(10, ScopeLevel::Player, 1.0, 1.0)
                .unwrap()
                .allowed
        );
        assert!(
            atlas
                .edge_transfer_decision(10, ScopeLevel::Referee, 1.0, 1.0)
                .unwrap()
                .allowed
        );

        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 20,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::PolarityBoundary {
                        coords: [1.0, 0.0, 0.0, 0.0],
                        polarity: -1.0,
                        threshold: 0.0,
                        softness: 0.1,
                        radius: 1.0,
                        bridge_rotor: Rotor4D::IDENTITY,
                        source_domain_hash: 1,
                        target_domain_hash: 2,
                    },
                    provenance: verified_provenance(ScopeLevel::Public),
                },
                None,
            )
            .unwrap();
        atlas.set_edge_metadata(
            10,
            ScopedEdgeMetadata {
                scope_floor: ScopeLevel::Player,
                scope_ceiling: ScopeLevel::Private,
                polarity_boundary_id: Some(20),
                boundary_epoch: 7,
                ..ScopedEdgeMetadata::default()
            },
        );
        let conflict = atlas
            .edge_transfer_decision(10, ScopeLevel::Player, 1.0, 1.0)
            .unwrap();
        assert!(!conflict.allowed);
        assert!(conflict.conflict > 0.9);
    }

    #[test]
    fn warp_bends_query_without_mutating_metric_coordinates() {
        let mut atlas = PortolanSplatAtlas::new();
        atlas
            .insert_portolan(
                PortolanFrameNode {
                    portolan_id: 1,
                    shard_id: 0,
                    coords: [0.0; 4],
                    stacking_axis: 0,
                    shared_dim_id: 0,
                    chain_addr: PortolanChainAddress::default(),
                    neighbor_rings: Vec::new(),
                    pheromone_density: 1.0,
                    standing_wave_energy: 1.0,
                },
                None,
            )
            .unwrap();
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 30,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::Warp {
                        coords: [0.0; 4],
                        deflection: [1.0, 0.0, 0.0, 0.0],
                        rotor: Rotor4D::IDENTITY,
                        influence_radius: 2.0,
                        strength: 0.5,
                    },
                    provenance: verified_provenance(ScopeLevel::Player),
                },
                None,
            )
            .unwrap();
        let warped = atlas.resolve_warped_position([0.0; 4], ScopeLevel::Player);
        assert!(warped[0] > 0.4);
        assert!(matches!(
            atlas.splats[&30].kind,
            StructuralSplatKind::Warp {
                coords: [0.0, 0.0, 0.0, 0.0],
                ..
            }
        ));
    }

    #[test]
    fn scoped_edge_payload_preserves_legacy_and_v4_metadata() {
        let legacy = encode_edge_splat_payload(
            1,
            10,
            2,
            20,
            EdgeRelationKind::Associates,
            EdgeThresholdMode::Structural,
            0.4,
            &Rotor4D::IDENTITY,
            Some(7),
        );
        let (_, legacy_meta) = decode_scoped_edge_splat_payload(&legacy).unwrap();
        assert_eq!(legacy_meta, ScopedEdgeMetadata::default());

        let metadata = ScopedEdgeMetadata {
            scope_floor: ScopeLevel::Referee,
            scope_ceiling: ScopeLevel::Private,
            domain_pair_hash: 1234,
            directionality: EdgeDirectionality::Antisymmetric,
            weight: 0.9,
            polarity_boundary_id: Some(99),
            boundary_epoch: 8,
        };
        let encoded = encode_scoped_edge_splat_payload(
            1,
            10,
            2,
            20,
            EdgeRelationKind::Associates,
            EdgeThresholdMode::Structural,
            0.4,
            &Rotor4D::IDENTITY,
            Some(7),
            &metadata,
        );
        let (_, decoded) = decode_scoped_edge_splat_payload(&encoded).unwrap();
        assert_eq!(decoded, metadata);
    }

    #[test]
    fn gele_reference_round_trips_with_epoch_and_source_identity() {
        let encoded = encode_gele_reference_payload(
            [1.0, 2.0, 3.0, 4.0],
            "fiona_talbot",
            0xAA55,
            0.08,
            2.5,
            0x1234_5678,
            5,
        );
        let decoded = decode_gele_reference_payload(&encoded, [0.0; 4]).unwrap();
        assert!(matches!(
            decoded,
            StructuralSplatKind::GeleReference {
                gele_ref_hash: 0xAA55,
                checkpoint_crc32: 0x1234_5678,
                atlas_revision: 5,
                ..
            }
        ));
    }

    #[test]
    fn cross_model_bindings_require_semantic_and_keep_model_stacks_distinct() {
        let mut atlas = PortolanSplatAtlas::new();
        for (splat_id, portolan_id, model_stack, source) in [
            (100, 1, 11, "rules/source.md"),
            (200, 2, 22, "rules/source.md"),
        ] {
            atlas
                .insert_portolan(
                    PortolanFrameNode {
                        portolan_id,
                        shard_id: 0,
                        coords: [portolan_id as f64, 0.0, 0.0, 0.0],
                        stacking_axis: 0,
                        shared_dim_id: 0,
                        chain_addr: PortolanChainAddress::default(),
                        neighbor_rings: vec![],
                        pheromone_density: 1.0,
                        standing_wave_energy: 1.0,
                    },
                    None,
                )
                .unwrap();
            atlas
                .promote_canonical_splat(
                    StructuralSplat {
                        splat_id,
                        shard_id: 0,
                        owner_portolan_id: portolan_id,
                        kind: StructuralSplatKind::Semantic {
                            utid: Utid(42),
                            local_polar: [1.0, 0.1, 0.0, 0.0],
                            pyramid: CascadingReferentPyramid::default(),
                            activation: 1.0,
                            confidence: 0.9,
                        },
                        provenance: SplatProvenance {
                            creator: "test-model".into(),
                            policy_version: 1,
                            revision_id: 1,
                            parent_revision_id: 0,
                            evidence_summary: "same source".into(),
                            verified_independently: true,
                            scope: ScopeLevel::Player,
                            content_tag: SplatContentTag::default(),
                            origin_kind: SplatOriginKind::ModelWeights,
                            source_ref: source.into(),
                            first_seen_step: 0,
                            context_hash: 7,
                        },
                    },
                    None,
                )
                .unwrap();
            atlas.set_splat_model_stack(splat_id, model_stack);
        }
        let bindings = atlas.suggest_cross_model_bindings(11, 22, ScopeLevel::Player, 0.8, 1);
        assert_eq!(bindings.len(), 1);
        assert_eq!(bindings[0].source_portolan_id, 1);
        assert_eq!(bindings[0].target_portolan_id, 2);
        assert_ne!(
            bindings[0].source_model_stack,
            bindings[0].target_model_stack
        );
        assert!(bindings[0].confidence >= 0.8);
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

            origin_kind: SplatOriginKind::Unknown,
            source_ref: String::new(),
            first_seen_step: 0,
            context_hash: 0,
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
        add_edge(
            &mut atlas,
            1,
            1,
            100,
            1,
            101,
            EdgeRelationKind::Contains,
            EdgeThresholdMode::Structural,
            1.0,
            None,
        );
        add_edge(
            &mut atlas,
            2,
            1,
            101,
            2,
            201,
            EdgeRelationKind::Depicts,
            EdgeThresholdMode::Gated {
                min_activation: 0.6,
            },
            1.0,
            None,
        );
        add_edge(
            &mut atlas,
            3,
            1,
            101,
            3,
            301,
            EdgeRelationKind::Metaphor,
            EdgeThresholdMode::Metaphorical {
                min_analogy_resonance: 0.5,
                allow_cross_stratum: true,
            },
            0.8,
            None,
        );
        add_edge(
            &mut atlas,
            4,
            1,
            101,
            1,
            102,
            EdgeRelationKind::StochasticTransition,
            EdgeThresholdMode::Stochastic { temperature: 1.0 },
            0.7,
            Some(42),
        );
        add_edge(
            &mut atlas,
            5,
            1,
            101,
            1,
            103,
            EdgeRelationKind::Contradicts,
            EdgeThresholdMode::Inhibitory {
                trigger_activation: 0.8,
            },
            0.5,
            Some(99),
        );

        assert_eq!(atlas.cluster_children(100, ScopeLevel::Player), vec![101]);
        assert_eq!(atlas.cross_portolan_edges(1, ScopeLevel::Player).len(), 2);

        // Low activation (0.3) without metaphor: Stochastic + Inhibitory (0.3 < 0.8) pass; Gated (0.6) & Metaphor blocked
        assert_eq!(
            atlas
                .traversable_edges(101, ScopeLevel::Player, 0.3, false)
                .len(),
            2
        );
        // High activation (0.9) with metaphor: Gated + Metaphor + Stochastic pass; Inhibitory (0.9 >= 0.8) blocked
        assert_eq!(
            atlas
                .traversable_edges(101, ScopeLevel::Player, 0.9, true)
                .len(),
            3
        );

        // Configurable Markov cap: 0.50 default preserved, 0.99 clamped to 0.95 ceiling
        let (_, w50, _) = atlas.stochastic_edge_prior(101, ScopeLevel::Player, 0.9, 0.50, 0.0, 0.5);
        assert!((w50 - 0.50).abs() < 1e-6);
        let (probs, w, misfire) =
            atlas.stochastic_edge_prior(101, ScopeLevel::Player, 0.9, 0.99, 1e-4, 5e-5);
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

                        origin_kind: SplatOriginKind::Unknown,
                        source_ref: String::new(),
                        first_seen_step: 0,
                        context_hash: 0,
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
