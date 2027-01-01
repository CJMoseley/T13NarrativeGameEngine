//! Demand-paged System-RAM Portolan Splat Streamer (Ring 0-2 Hot LRU working set).
//!
//! Keeps a cold per-Portolan index (`BTreeMap<u64, PortolanFrameNode>` +
//! `BTreeMap<u64, Vec<StructuralSplat>>`) in System RAM and maintains a Hot LRU
//! working set capped strictly at `max_resident_portolans` (default `7` =
//! Ring 0 + Ring 1 + Ring 2).

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::path::Path;

use t13_grace_algebra::{Bivector4D, LieAlgebraRotorMap, Multivector4D, Rotor4D};
use t13_grace_core::{ScopeLevel, SplatContentTag, Utid};
use t13_grace_store::{import_paged_manifold_bundle, BundleSplatType};

use crate::portolan_atlas::{CascadingReferentPyramid, PortolanChainAddress, PortolanFrameNode};
use crate::splats::{
    decode_scoped_edge_splat_payload, PortolanSplatAtlas, SplatOriginKind, SplatProvenance,
    StructuralSplat, StructuralSplatKind,
};

const MAX_EDGE_LOG_PRIORS: usize = 16;
pub const MAX_ACTIVE_PORTOLANS: usize = 64;
pub const PORTOLAN_SLOT_VEC_DIM: usize = 24;
pub const MAX_STREAMED_SPLATS: usize = 1024;
pub const ACTIVE_SPLAT_VEC_DIM: usize = 24;

#[derive(Clone, Debug)]
pub struct StreamedSplatTile {
    pub primary_portolan_id: u64,
    pub active_portolan_ids: Vec<u64>,
    pub primary_coords: [f64; 4],
    pub metric_rotor: Rotor4D,
    pub void_penalty: f32,
    pub edge_log_priors: Vec<(u32, f32)>,
    pub context_basis_4d: Vec<[f64; 4]>,
    pub dominant_content_tag: SplatContentTag,
    pub portolan_slot_vectors: Vec<[f32; PORTOLAN_SLOT_VEC_DIM]>,
    pub portolan_tree_bias: Vec<Vec<f32>>,
    pub active_splat_vectors: Vec<[f32; ACTIVE_SPLAT_VEC_DIM]>,
}

impl StreamedSplatTile {
    pub fn empty() -> Self {
        Self {
            primary_portolan_id: 0,
            active_portolan_ids: Vec::new(),
            primary_coords: [0.0; 4],
            metric_rotor: Rotor4D::IDENTITY,
            void_penalty: 0.0,
            edge_log_priors: Vec::new(),
            context_basis_4d: Vec::new(),
            dominant_content_tag: SplatContentTag::default(),
            portolan_slot_vectors: Vec::new(),
            portolan_tree_bias: Vec::new(),
            active_splat_vectors: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct StreamerStats {
    pub resident_portolans: usize,
    pub max_resident_portolans: usize,
    pub cache_hits: u64,
    pub cache_misses: u64,
    pub evictions: u64,
}

#[inline]
fn scope_allows(viewer_scope: ScopeLevel, item_scope: ScopeLevel) -> bool {
    match viewer_scope {
        ScopeLevel::Dev | ScopeLevel::Private => true,
        ScopeLevel::Referee => item_scope <= ScopeLevel::Referee,
        ScopeLevel::Player | ScopeLevel::Public => item_scope <= ScopeLevel::Player,
    }
}

#[inline]
fn scope_from_u8(v: u8) -> ScopeLevel {
    match v {
        0 => ScopeLevel::Dev,
        1 => ScopeLevel::Public,
        2 => ScopeLevel::Player,
        3 => ScopeLevel::Referee,
        _ => ScopeLevel::Private,
    }
}

#[inline]
fn hash_tokens_u64(tokens: &[u32]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &t in tokens {
        h ^= t as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

#[inline]
fn read_f32_le(bytes: &[u8], off: usize) -> Option<f32> {
    let slice = bytes.get(off..off + 4)?;
    Some(f32::from_le_bytes(slice.try_into().ok()?))
}

#[inline]
fn read_f64_le(bytes: &[u8], off: usize) -> Option<f64> {
    let slice = bytes.get(off..off + 8)?;
    Some(f64::from_le_bytes(slice.try_into().ok()?))
}

#[inline]
fn euclidean_dist_sq_4d(a: [f64; 4], b: [f64; 4]) -> f64 {
    let dx = a[0] - b[0];
    let dy = a[1] - b[1];
    let dz = a[2] - b[2];
    let dw = a[3] - b[3];
    dx * dx + dy * dy + dz * dz + dw * dw
}

fn resolve_tile_from_slices(
    primary_id: u64,
    active_ids: Vec<u64>,
    primary_coords: [f64; 4],
    active_splats: &[&StructuralSplat],
    tokens: &[u32],
    token_priors: &BTreeMap<u32, Vec<(u32, f32)>>,
    viewer_scope: ScopeLevel,
    markov_cap: f32,
) -> StreamedSplatTile {
    let cap = markov_cap.clamp(0.0, 0.85);
    let mut biv_acc = [0.0_f32; 6];
    let mut metric_count = 0usize;
    let mut void_penalty = 0.0_f32;
    let mut context_basis_4d = Vec::new();
    let mut prior_scores: BTreeMap<u32, f32> = BTreeMap::new();

    for splat in active_splats {
        if !scope_allows(viewer_scope, splat.provenance.scope) {
            continue;
        }
        match &splat.kind {
            StructuralSplatKind::PureMetric {
                multivector,
                coords,
                ..
            } => {
                for i in 0..6 {
                    biv_acc[i] += multivector.blades[5 + i];
                }
                metric_count += 1;
                context_basis_4d.push(*coords);
            }
            StructuralSplatKind::Void {
                negative_opacity,
                coords,
                ..
            } => {
                void_penalty += negative_opacity.abs();
                context_basis_4d.push(*coords);
            }
            StructuralSplatKind::Edge {
                transition_prob,
                target_token_id: Some(tok),
                ..
            } => {
                let p = transition_prob.clamp(0.0, 1.0);
                let bonus = (p.ln_1p() * cap).min(cap);
                let entry = prior_scores.entry(*tok).or_insert(0.0);
                if bonus > *entry {
                    *entry = bonus;
                }
            }
            StructuralSplatKind::Anchor { coords } => {
                context_basis_4d.push(*coords);
            }
            StructuralSplatKind::ContextRegion { coords, .. } => {
                context_basis_4d.push(*coords);
            }
            _ => {}
        }
    }

    if let Some(&last_tok) = tokens.last() {
        if let Some(list) = token_priors.get(&last_tok) {
            for &(next_tok, weight) in list {
                let bonus = (weight.max(0.0).min(1.0) * cap).min(cap);
                let entry = prior_scores.entry(next_tok).or_insert(0.0);
                if bonus > *entry {
                    *entry = bonus;
                }
            }
        }
    }

    let metric_rotor = if metric_count > 0 {
        let inv = 1.0 / metric_count as f32;
        let gen = Bivector4D {
            components: [
                biv_acc[0] * inv,
                biv_acc[1] * inv,
                biv_acc[2] * inv,
                biv_acc[3] * inv,
                biv_acc[4] * inv,
                biv_acc[5] * inv,
            ],
            _pad: [0.0; 2],
        };
        Rotor4D::exp_map(&gen)
    } else {
        Rotor4D::IDENTITY
    };

    let mut dominant_tag = SplatContentTag::default();
    let mut tag_counts: BTreeMap<[u8; 4], usize> = BTreeMap::new();
    let mut active_splat_vectors = Vec::new();
    let tok_set: HashSet<u32> = tokens.iter().copied().collect();
    let tok_buckets: HashSet<u32> = tokens.iter().map(|&t| t % 64).collect();

    for splat in active_splats {
        if !scope_allows(viewer_scope, splat.provenance.scope) {
            continue;
        }
        *tag_counts
            .entry(splat.provenance.content_tag.to_bytes())
            .or_insert(0) += 1;
        let is_primary = splat.owner_portolan_id == primary_id;
        let resonance = match &splat.kind {
            StructuralSplatKind::Anchor { .. } | StructuralSplatKind::PureMetric { .. } => {
                if is_primary {
                    0.65
                } else {
                    0.30
                }
            }
            StructuralSplatKind::Semantic {
                utid, confidence, ..
            } => {
                if tok_buckets.contains(&(utid.0 % 64)) {
                    0.75
                } else if is_primary && *confidence >= 0.90 {
                    0.45
                } else {
                    0.10
                }
            }
            StructuralSplatKind::Edge {
                transition_prob,
                target_token_id,
                ..
            } => {
                if target_token_id.map_or(false, |t| tok_set.contains(&t)) {
                    0.85
                } else if is_primary && *transition_prob >= 0.35 {
                    0.40
                } else {
                    0.08
                }
            }
            StructuralSplatKind::Void {
                negative_opacity, ..
            } => {
                if *negative_opacity > 0.0 {
                    0.60
                } else {
                    0.0
                }
            }
            _ => 0.0,
        };
        if resonance < 0.32 {
            continue;
        }
        let tproj = splat.provenance.content_tag.to_compact_proj();
        let mut sv = [0.0_f32; ACTIVE_SPLAT_VEC_DIM];
        match &splat.kind {
            StructuralSplatKind::PureMetric {
                multivector,
                coords,
                ..
            } => {
                sv[0] = 1.0;
                for i in 0..4 {
                    sv[4 + i] = (coords[i] as f32) * 0.1;
                }
                for i in 0..6 {
                    sv[8 + i] = multivector.blades[5 + i];
                }
                sv[14] = resonance;
                sv[15] = 1.0;
            }
            StructuralSplatKind::Semantic {
                local_polar,
                activation,
                confidence,
                ..
            } => {
                sv[1] = 1.0;
                for i in 0..4 {
                    sv[4 + i] = (local_polar[i] as f32) * 0.1;
                }
                sv[14] = *activation * resonance;
                sv[15] = *confidence;
            }
            StructuralSplatKind::Edge {
                transition_prob,
                rotor,
                ..
            } => {
                sv[2] = 1.0;
                sv[8] = rotor.scalar;
                for i in 0..5 {
                    sv[9 + i] = rotor.bivectors[i];
                }
                sv[14] = *transition_prob;
                sv[15] = resonance;
            }
            StructuralSplatKind::Void {
                coords,
                negative_opacity,
                ..
            } => {
                sv[3] = 1.0;
                for i in 0..4 {
                    sv[4 + i] = (coords[i] as f32) * 0.1;
                }
                sv[14] = -negative_opacity.abs().min(4.0);
                sv[15] = 1.0;
            }
            _ => {}
        }
        sv[16..24].copy_from_slice(&tproj);
        active_splat_vectors.push(sv);
    }
    if let Some((best_tb, _)) = tag_counts.into_iter().max_by_key(|&(_, c)| c) {
        dominant_tag = SplatContentTag::from_bytes(best_tb);
    }

    let mut edge_log_priors: Vec<(u32, f32)> = prior_scores.into_iter().collect();
    edge_log_priors.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });
    edge_log_priors.truncate(MAX_EDGE_LOG_PRIORS);

    StreamedSplatTile {
        primary_portolan_id: primary_id,
        active_portolan_ids: active_ids,
        primary_coords,
        metric_rotor,
        void_penalty,
        edge_log_priors,
        context_basis_4d,
        dominant_content_tag: dominant_tag,
        portolan_slot_vectors: Vec::new(),
        portolan_tree_bias: Vec::new(),
        active_splat_vectors,
    }
}

#[derive(Clone, Debug)]
pub struct DynamicSplatSummary {
    pub splat_id: u64,
    pub owner_portolan_id: u64,
    pub kind_label: String,
    pub content_tag: String,
    pub preview: String,
}

pub struct DemandPagedSplatStreamer {
    max_resident_portolans: usize,
    cold_portolans: BTreeMap<u64, PortolanFrameNode>,
    cold_splats: BTreeMap<u64, Vec<StructuralSplat>>,
    hot_order: VecDeque<u64>,
    hot_splats: BTreeMap<u64, Vec<StructuralSplat>>,
    token_priors: BTreeMap<u32, Vec<(u32, f32)>>,
    cache_hits: u64,
    cache_misses: u64,
    evictions: u64,
    next_dynamic_splat_id: u64,
    minted_semantic_count: usize,
    shadow_splat_count: usize,
    preanchor_splat_count: usize,
    gele_count: usize,
    dynamic_summaries: VecDeque<DynamicSplatSummary>,
}

impl DemandPagedSplatStreamer {
    pub fn from_atlas(atlas: &PortolanSplatAtlas, max_resident_portolans: usize) -> Self {
        let mut cold_portolans = BTreeMap::new();
        for (&id, node) in &atlas.portolans {
            cold_portolans.insert(id, node.clone());
        }
        let mut cold_splats: BTreeMap<u64, Vec<StructuralSplat>> = BTreeMap::new();
        for splat in atlas.splats.values() {
            cold_splats
                .entry(splat.owner_portolan_id)
                .or_default()
                .push(splat.clone());
        }
        Self {
            max_resident_portolans: max_resident_portolans.max(1),
            cold_portolans,
            cold_splats,
            hot_order: VecDeque::new(),
            hot_splats: BTreeMap::new(),
            token_priors: BTreeMap::new(),
            cache_hits: 0,
            cache_misses: 0,
            evictions: 0,
            next_dynamic_splat_id: 1_000_000,
            minted_semantic_count: 0,
            shadow_splat_count: 0,
            preanchor_splat_count: 0,
            gele_count: 0,
            dynamic_summaries: VecDeque::new(),
        }
    }

    pub fn from_bundle_dir(dir: &Path, max_resident_portolans: usize) -> Result<Self, String> {
        let bundle = import_paged_manifold_bundle(dir)?;
        let mut cold_portolans = BTreeMap::new();
        for p in bundle.portolans {
            cold_portolans.insert(
                p.portolan_id,
                PortolanFrameNode {
                    portolan_id: p.portolan_id,
                    shard_id: p.shard_id,
                    coords: p.coords,
                    stacking_axis: p.stacking_axis,
                    shared_dim_id: p.shared_dim_id,
                    chain_addr: PortolanChainAddress::default(),
                    neighbor_rings: p.referenced_portolans,
                    pheromone_density: 0.0,
                    standing_wave_energy: 0.0,
                },
            );
        }

        let mut cold_splats: BTreeMap<u64, Vec<StructuralSplat>> = BTreeMap::new();
        for s in bundle.splats {
            let scope = scope_from_u8(s.scope);
            let pyramid = CascadingReferentPyramid {
                ring0_1x64: s.cascading_rings[0],
                ring1_2x32: s.cascading_rings[1],
                ring2_4x16: s.cascading_rings[2],
                ring3_8x8: s.cascading_rings[3],
                ring4_16x4: s.cascading_rings[4],
                ring5_32x2: s.cascading_rings[5],
            };
            let kind = match s.splat_type {
                BundleSplatType::Edge => match decode_scoped_edge_splat_payload(&s.payload) {
                    Some((k, _)) => k,
                    None => continue,
                },
                BundleSplatType::PureMetric => {
                    let mut blades = [0.0_f32; 16];
                    if s.payload.len() >= 64 {
                        for (i, blade) in blades.iter_mut().enumerate() {
                            *blade = read_f32_le(&s.payload, i * 4).unwrap_or(0.0);
                        }
                    } else {
                        blades[0] = 1.0;
                    }
                    let coords = cold_portolans
                        .get(&s.owner_portolan_id)
                        .map(|n| n.coords)
                        .unwrap_or([0.0; 4]);
                    StructuralSplatKind::PureMetric {
                        multivector: Multivector4D { blades },
                        curvature_constant: 0.0,
                        influence_radius: 1.0,
                        coords,
                        pyramid,
                    }
                }
                BundleSplatType::Void => {
                    let coords = if s.payload.len() >= 32 {
                        [
                            read_f64_le(&s.payload, 0).unwrap_or(0.0),
                            read_f64_le(&s.payload, 8).unwrap_or(0.0),
                            read_f64_le(&s.payload, 16).unwrap_or(0.0),
                            read_f64_le(&s.payload, 24).unwrap_or(0.0),
                        ]
                    } else {
                        cold_portolans
                            .get(&s.owner_portolan_id)
                            .map(|n| n.coords)
                            .unwrap_or([0.0; 4])
                    };
                    let negative_opacity = read_f32_le(&s.payload, 32).unwrap_or(1.0);
                    let radius = read_f32_le(&s.payload, 36).unwrap_or(1.0);
                    StructuralSplatKind::Void {
                        coords,
                        negative_opacity,
                        radius,
                    }
                }
                BundleSplatType::Anchor => {
                    let coords = cold_portolans
                        .get(&s.owner_portolan_id)
                        .map(|n| n.coords)
                        .unwrap_or([0.0; 4]);
                    StructuralSplatKind::Anchor { coords }
                }
                BundleSplatType::Semantic => {
                    let coords = cold_portolans
                        .get(&s.owner_portolan_id)
                        .map(|n| n.coords)
                        .unwrap_or([0.0; 4]);
                    StructuralSplatKind::Semantic {
                        utid: Utid(s.splat_id as u32),
                        local_polar: coords,
                        pyramid,
                        activation: 1.0,
                        confidence: 1.0,
                    }
                }
                BundleSplatType::Boundary | BundleSplatType::Velocity => continue,
                BundleSplatType::ContextRegion => {
                    let coords = cold_portolans
                        .get(&s.owner_portolan_id)
                        .map(|n| n.coords)
                        .unwrap_or([0.0; 4]);
                    StructuralSplatKind::ContextRegion {
                        label: s.creator.clone(),
                        coords,
                        radius_4d: 1.0,
                        direction_sig: Vec::new(),
                        min_cosine: 0.0,
                        steering_gain: 0.0,
                        hard_reject: false,
                    }
                }
                BundleSplatType::PolarityBoundary
                | BundleSplatType::AffineBoundary
                | BundleSplatType::InferenceScope
                | BundleSplatType::Warp
                | BundleSplatType::GeleReference => continue,
            };

            let splat = StructuralSplat {
                splat_id: s.splat_id,
                shard_id: cold_portolans
                    .get(&s.owner_portolan_id)
                    .map(|n| n.shard_id)
                    .unwrap_or(0),
                owner_portolan_id: s.owner_portolan_id,
                kind,
                provenance: SplatProvenance {
                    creator: s.creator,
                    policy_version: bundle.format_version,
                    revision_id: s.revision_id,
                    parent_revision_id: s.parent_revision_id,
                    evidence_summary: String::new(),
                    verified_independently: true,
                    scope,
                    content_tag: SplatContentTag::from_bytes(s.content_tag),

                    origin_kind: SplatOriginKind::from_u8(s.provenance.origin_kind),
                    source_ref: s.provenance.source_ref.clone(),
                    first_seen_step: s.provenance.first_seen_step,
                    context_hash: s.provenance.context_hash,
                },
            };
            cold_splats
                .entry(s.owner_portolan_id)
                .or_default()
                .push(splat);
        }

        Ok(Self {
            max_resident_portolans: max_resident_portolans.max(1),
            cold_portolans,
            cold_splats,
            hot_order: VecDeque::new(),
            hot_splats: BTreeMap::new(),
            token_priors: BTreeMap::new(),
            cache_hits: 0,
            cache_misses: 0,
            evictions: 0,
            next_dynamic_splat_id: 1_000_000,
            minted_semantic_count: 0,
            shadow_splat_count: 0,
            preanchor_splat_count: 0,
            gele_count: 0,
            dynamic_summaries: VecDeque::new(),
        })
    }

    pub fn attach_token_priors(&mut self, priors: BTreeMap<u32, Vec<(u32, f32)>>) {
        self.token_priors = priors;
    }

    fn is_portolan_visible(&self, portolan_id: u64, viewer_scope: ScopeLevel) -> bool {
        match self.cold_splats.get(&portolan_id) {
            None => true,
            Some(splats) if splats.is_empty() => true,
            Some(splats) => splats
                .iter()
                .any(|s| scope_allows(viewer_scope, s.provenance.scope)),
        }
    }

    fn pick_primary_portolan(&self, tokens: &[u32], viewer_scope: ScopeLevel) -> Option<u64> {
        let mut candidates: Vec<u64> = self
            .cold_portolans
            .keys()
            .copied()
            .filter(|&id| self.is_portolan_visible(id, viewer_scope))
            .collect();
        if candidates.is_empty() {
            return None;
        }
        // Prefer non-Void-only Portolans when available.
        let non_void: Vec<u64> = candidates
            .iter()
            .copied()
            .filter(|&id| match self.cold_splats.get(&id) {
                None => true,
                Some(list) => list.iter().any(|s| {
                    scope_allows(viewer_scope, s.provenance.scope)
                        && !matches!(s.kind, StructuralSplatKind::Void { .. })
                }),
            })
            .collect();
        if !non_void.is_empty() {
            candidates = non_void;
        }
        let h = hash_tokens_u64(tokens) as usize;
        Some(candidates[h % candidates.len()])
    }

    /// Prompt-resonance Portolan selection (`1..=max_resident_portolans`).
    /// Never pads with low-resonance filler Portolans!
    fn gather_resonant_portolans(
        &self,
        tokens: &[u32],
        primary_id: u64,
        viewer_scope: ScopeLevel,
    ) -> Vec<u64> {
        let Some(primary_node) = self.cold_portolans.get(&primary_id) else {
            return vec![primary_id];
        };
        let tok_set: HashSet<u32> = tokens.iter().copied().collect();

        let mut non_primary: Vec<(f32, u64)> = Vec::new();
        for (&id, node) in &self.cold_portolans {
            if !self.is_portolan_visible(id, viewer_scope) || id == primary_id {
                continue;
            }
            let mut score = 0.0_f32;
            if primary_node.neighbor_rings.contains(&id) {
                score += 0.25;
            }
            let dist = euclidean_dist_sq_4d(primary_node.coords, node.coords).sqrt() as f32;
            score += 0.20 / (1.0 + dist * 0.5);
            if !tok_set.is_empty() {
                if let Some(list) = self.cold_splats.get(&id) {
                    let mut hits = 0usize;
                    let sample_cap = list.len().min(64);
                    for sp in &list[..sample_cap] {
                        if !scope_allows(viewer_scope, sp.provenance.scope) {
                            continue;
                        }
                        match &sp.kind {
                            StructuralSplatKind::Semantic { utid, .. }
                                if tok_set.contains(&utid.0) =>
                            {
                                hits += 1;
                            }
                            StructuralSplatKind::Edge {
                                target_token_id: Some(t),
                                ..
                            } if tok_set.contains(t) => {
                                hits += 2;
                            }
                            _ => {}
                        }
                    }
                    score += ((hits as f32 * 4.0) / sample_cap.max(1) as f32).min(0.85);
                }
            }
            non_primary.push((score, id));
        }

        let mut scored: Vec<(f32, u64)> = vec![(2.0, primary_id)];
        if !non_primary.is_empty() {
            let n = non_primary.len() as f32;
            let mean = non_primary.iter().map(|(s, _)| *s).sum::<f32>() / n;
            let var = non_primary
                .iter()
                .map(|(s, _)| (s - mean) * (s - mean))
                .sum::<f32>()
                / n;
            let threshold = (mean + 0.55 * var.sqrt()).clamp(0.22, 0.75);
            for (s, id) in non_primary {
                if s >= threshold {
                    scored.push((s, id));
                }
            }
        }
        scored.sort_by(|a, b| {
            b.0.partial_cmp(&a.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.1.cmp(&b.1))
        });
        scored.truncate(self.max_resident_portolans);
        scored.into_iter().map(|(_, id)| id).collect()
    }

    /// Dynamically adjust the memory-bounded active/resident Portolan cap at runtime.
    pub fn set_max_resident_portolans(&mut self, cap: usize) {
        self.max_resident_portolans = cap.max(1);
        while self.hot_order.len() > self.max_resident_portolans {
            if let Some(oldest) = self.hot_order.pop_front() {
                self.hot_splats.remove(&oldest);
                self.evictions += 1;
            }
        }
    }

    /// Register a new inactive/cold Portolan and its splats for new domain data.
    /// Cold Atlas storage is unbounded; only simultaneously active/resident Portolans
    /// are capped by `max_resident_portolans`.
    pub fn register_dynamic_portolan(
        &mut self,
        node: PortolanFrameNode,
        splats: Vec<StructuralSplat>,
    ) {
        let pid = node.portolan_id;
        self.cold_portolans.insert(pid, node);
        self.cold_splats.insert(pid, splats);
    }

    pub fn total_portolan_count(&self) -> usize {
        self.cold_portolans.len()
    }

    pub fn total_splat_count(&self) -> usize {
        self.cold_splats.values().map(|v| v.len()).sum()
    }

    fn touch_lru(&mut self, portolan_id: u64) {
        if self.hot_splats.contains_key(&portolan_id) {
            self.cache_hits += 1;
            if let Some(pos) = self.hot_order.iter().position(|&id| id == portolan_id) {
                self.hot_order.remove(pos);
            }
            self.hot_order.push_back(portolan_id);
            return;
        }

        self.cache_misses += 1;
        while self.hot_order.len() >= self.max_resident_portolans {
            if let Some(oldest) = self.hot_order.pop_front() {
                self.hot_splats.remove(&oldest);
                self.evictions += 1;
            }
        }
        let splats = self
            .cold_splats
            .get(&portolan_id)
            .cloned()
            .unwrap_or_default();
        self.hot_splats.insert(portolan_id, splats);
        self.hot_order.push_back(portolan_id);
    }

    fn populate_portolan_slots_and_bias(
        &self,
        tile: &mut StreamedSplatTile,
        viewer_scope: ScopeLevel,
    ) {
        let count = tile.active_portolan_ids.len();
        tile.portolan_slot_vectors = vec![[0.0; PORTOLAN_SLOT_VEC_DIM]; count];
        tile.portolan_tree_bias = vec![vec![-1e4; count]; count];
        for i in 0..count {
            let pid = tile.active_portolan_ids[i];
            let Some(node) = self.cold_portolans.get(&pid) else {
                continue;
            };
            let mut slot = [0.0_f32; PORTOLAN_SLOT_VEC_DIM];
            for c in 0..4 {
                slot[c] = (node.coords[c] as f32) * 0.1;
            }
            let splats = self
                .hot_splats
                .get(&pid)
                .or_else(|| self.cold_splats.get(&pid));
            let mut biv_acc = [0.0_f32; 6];
            let mut m_cnt = 0usize;
            let mut sem_acc = [0.0_f32; 4];
            let mut s_cnt = 0usize;
            let mut void_acc = 0.0_f32;
            let mut tot_cnt = 0usize;
            let mut slot_tag = tile.dominant_content_tag;
            if let Some(list) = splats {
                for sp in list {
                    if !scope_allows(viewer_scope, sp.provenance.scope) {
                        continue;
                    }
                    if tot_cnt == 0 {
                        slot_tag = sp.provenance.content_tag;
                    }
                    tot_cnt += 1;
                    match &sp.kind {
                        StructuralSplatKind::PureMetric { multivector, .. } => {
                            for b in 0..6 {
                                biv_acc[b] += multivector.blades[5 + b];
                            }
                            m_cnt += 1;
                        }
                        StructuralSplatKind::Semantic { local_polar, .. } => {
                            for c in 0..4 {
                                sem_acc[c] += (local_polar[c] as f32) * 0.1;
                            }
                            s_cnt += 1;
                        }
                        StructuralSplatKind::Void {
                            negative_opacity, ..
                        } => {
                            void_acc += negative_opacity.abs();
                        }
                        _ => {}
                    }
                }
            }
            slot[4] = 1.0;
            if m_cnt > 0 {
                let inv = 1.0 / m_cnt as f32;
                for b in 0..6 {
                    slot[5 + b] = biv_acc[b] * inv;
                }
            }
            if s_cnt > 0 {
                let inv = 1.0 / s_cnt as f32;
                for c in 0..4 {
                    slot[12 + c] = sem_acc[c] * inv;
                }
            }
            slot[16] = (tot_cnt as f32).ln_1p() * 0.25;
            slot[17] = void_acc.min(4.0) * 0.25;
            let tproj = slot_tag.to_compact_proj();
            slot[18..24].copy_from_slice(&tproj[..6]);
            tile.portolan_slot_vectors[i] = slot;

            for j in 0..count {
                let pj = tile.active_portolan_ids[j];
                let Some(nj) = self.cold_portolans.get(&pj) else {
                    continue;
                };
                let dist = euclidean_dist_sq_4d(node.coords, nj.coords).sqrt().min(5.0) as f32;
                let mut bias = -0.10 * dist;
                if i == j {
                    bias += 0.50;
                } else if node.neighbor_rings.contains(&pj) {
                    bias += 0.35;
                }
                tile.portolan_tree_bias[i][j] = bias;
            }
        }
    }

    pub fn stream_sequence_tiles(
        &mut self,
        tokens: &[u32],
        segment_stride: usize,
        viewer_scope: ScopeLevel,
        markov_cap: f32,
    ) -> Vec<StreamedSplatTile> {
        let stride = segment_stride.max(1);
        if tokens.is_empty() {
            return vec![StreamedSplatTile::empty()];
        }
        let mut tiles = Vec::with_capacity((tokens.len() + stride - 1) / stride);
        let mut start = 0usize;
        while start < tokens.len() {
            let end = (start + stride).min(tokens.len());
            let tile = self.stream_tile_for_tokens(&tokens[start..end], viewer_scope, markov_cap);
            tiles.push(tile);
            start = end;
        }
        tiles
    }

    pub fn stream_tile_for_tokens(
        &mut self,
        tokens: &[u32],
        viewer_scope: ScopeLevel,
        markov_cap: f32,
    ) -> StreamedSplatTile {
        let Some(primary_id) = self.pick_primary_portolan(tokens, viewer_scope) else {
            return StreamedSplatTile::empty();
        };

        let active_ids = self.gather_resonant_portolans(tokens, primary_id, viewer_scope);
        for &id in &active_ids {
            self.touch_lru(id);
        }

        let primary_coords = self
            .cold_portolans
            .get(&primary_id)
            .map(|n| n.coords)
            .unwrap_or([0.0; 4]);
        let active_splats: Vec<&StructuralSplat> = active_ids
            .iter()
            .filter_map(|id| self.hot_splats.get(id))
            .flat_map(|list| list.iter())
            .collect();

        let mut tile = resolve_tile_from_slices(
            primary_id,
            active_ids,
            primary_coords,
            &active_splats,
            tokens,
            &self.token_priors,
            viewer_scope,
            markov_cap,
        );
        self.populate_portolan_slots_and_bias(&mut tile, viewer_scope);
        tile
    }

    pub fn stream_batch_tiles(
        &mut self,
        batch_tokens: &[&[u32]],
        viewer_scope: ScopeLevel,
        markov_cap: f32,
    ) -> Vec<StreamedSplatTile> {
        if batch_tokens.is_empty() {
            return Vec::new();
        }
        // Pre-warm needed Portolans into the Hot LRU cache on the calling thread.
        let plans: Vec<Option<(u64, Vec<u64>, [f64; 4])>> = batch_tokens
            .iter()
            .map(|tokens| {
                let primary_id = self.pick_primary_portolan(tokens, viewer_scope)?;
                let active_ids = self.gather_resonant_portolans(tokens, primary_id, viewer_scope);
                for &id in &active_ids {
                    self.touch_lru(id);
                }
                let coords = self
                    .cold_portolans
                    .get(&primary_id)
                    .map(|n| n.coords)
                    .unwrap_or([0.0; 4]);
                Some((primary_id, active_ids, coords))
            })
            .collect();

        let cold_splats = &self.cold_splats;
        let token_priors = &self.token_priors;

        std::thread::scope(|s| {
            let handles: Vec<_> = batch_tokens
                .iter()
                .zip(plans.iter())
                .map(|(tokens, plan)| {
                    s.spawn(move || {
                        let Some((primary_id, active_ids, coords)) = plan else {
                            return StreamedSplatTile::empty();
                        };
                        let active_splats: Vec<&StructuralSplat> = active_ids
                            .iter()
                            .filter_map(|id| cold_splats.get(id))
                            .flat_map(|list| list.iter())
                            .collect();
                        resolve_tile_from_slices(
                            *primary_id,
                            active_ids.clone(),
                            *coords,
                            &active_splats,
                            tokens,
                            token_priors,
                            viewer_scope,
                            markov_cap,
                        )
                    })
                })
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        })
    }

    pub fn stats(&self) -> StreamerStats {
        StreamerStats {
            resident_portolans: self.hot_splats.len(),
            max_resident_portolans: self.max_resident_portolans,
            cache_hits: self.cache_hits,
            cache_misses: self.cache_misses,
            evictions: self.evictions,
        }
    }

    pub fn memory_formation_counts(&self) -> (usize, usize, usize, usize) {
        (
            self.minted_semantic_count,
            self.shadow_splat_count,
            self.preanchor_splat_count,
            self.gele_count,
        )
    }

    pub fn recent_dynamic_summaries(&self) -> Vec<DynamicSplatSummary> {
        self.dynamic_summaries.iter().cloned().collect()
    }

    fn push_dynamic_summary(&mut self, sum: DynamicSplatSummary) {
        if self.dynamic_summaries.len() >= 256 {
            self.dynamic_summaries.pop_front();
        }
        self.dynamic_summaries.push_back(sum);
    }

    pub fn mint_training_semantic_splat(
        &mut self,
        portolan_id: u64,
        lead_token: u32,
        tag: SplatContentTag,
        preview: String,
        loss_signal: f32,
    ) -> u64 {
        let sid = self.next_dynamic_splat_id;
        self.next_dynamic_splat_id += 1;
        self.minted_semantic_count += 1;
        let sp = StructuralSplat {
            splat_id: sid,
            shard_id: 0,
            owner_portolan_id: portolan_id,
            kind: StructuralSplatKind::Semantic {
                utid: t13_grace_core::Utid(lead_token),
                local_polar: [0.1, 0.2, 0.0, (loss_signal as f64).clamp(0.1, 10.0)],
                pyramid: crate::CascadingReferentPyramid::default(),
                activation: 1.0,
                confidence: (1.0 / (1.0 + loss_signal.max(0.0))).clamp(0.05, 0.99),
            },
            provenance: SplatProvenance {
                creator: "grace_v0a3_live".to_string(),
                policy_version: 1,
                revision_id: 1,
                parent_revision_id: 0,
                evidence_summary: preview.clone(),
                verified_independently: false,
                scope: ScopeLevel::Player,
                content_tag: tag,

                origin_kind: SplatOriginKind::TrainingData,
                source_ref: preview.clone(),
                first_seen_step: 0,
                context_hash: 0,
            },
        };
        let list = self.cold_splats.entry(portolan_id).or_default();
        if list.len() < 1024 {
            list.push(sp.clone());
        }
        if let Some(hot) = self.hot_splats.get_mut(&portolan_id) {
            if hot.len() < 1024 {
                hot.push(sp);
            }
        }
        self.push_dynamic_summary(DynamicSplatSummary {
            splat_id: sid,
            owner_portolan_id: portolan_id,
            kind_label: "Semantic".to_string(),
            content_tag: format!(
                "{}/{}/{}",
                tag.file_type.as_str(),
                tag.language.as_str(),
                tag.encoding.as_str()
            ),
            preview,
        });
        sid
    }

    pub fn form_shadow_and_preanchor(
        &mut self,
        portolan_id: u64,
        coords: [f64; 4],
        step: u64,
        tag: SplatContentTag,
        preview: String,
    ) -> (u64, u64) {
        let shadow_id = self.next_dynamic_splat_id;
        self.next_dynamic_splat_id += 1;
        let pre_id = self.next_dynamic_splat_id;
        self.next_dynamic_splat_id += 1;
        self.shadow_splat_count += 1;
        self.preanchor_splat_count += 1;
        let t_str = format!(
            "{}/{}/{}",
            tag.file_type.as_str(),
            tag.language.as_str(),
            tag.encoding.as_str()
        );
        self.push_dynamic_summary(DynamicSplatSummary {
            splat_id: shadow_id,
            owner_portolan_id: portolan_id,
            kind_label: "Shadow".to_string(),
            content_tag: t_str.clone(),
            preview: preview.clone(),
        });
        let sp = StructuralSplat {
            splat_id: pre_id,
            shard_id: 0,
            owner_portolan_id: portolan_id,
            kind: StructuralSplatKind::PendingAnchor {
                coords,
                expiry_step: step + 200,
            },
            provenance: SplatProvenance {
                creator: "grace_v0a3_preanchor".to_string(),
                policy_version: 1,
                revision_id: 1,
                parent_revision_id: 0,
                evidence_summary: preview.clone(),
                verified_independently: false,
                scope: ScopeLevel::Player,
                content_tag: tag,

                origin_kind: SplatOriginKind::InternalThought,
                source_ref: preview.clone(),
                first_seen_step: 0,
                context_hash: 0,
            },
        };
        let list = self.cold_splats.entry(portolan_id).or_default();
        if list.len() < 1024 {
            list.push(sp);
        }
        self.push_dynamic_summary(DynamicSplatSummary {
            splat_id: pre_id,
            owner_portolan_id: portolan_id,
            kind_label: "PreAnchor".to_string(),
            content_tag: t_str,
            preview,
        });
        (shadow_id, pre_id)
    }

    pub fn promote_mature_preanchors(&mut self, current_step: u64) -> usize {
        let mut promoted = 0usize;
        for list in self.cold_splats.values_mut() {
            for sp in list.iter_mut() {
                if let StructuralSplatKind::PendingAnchor {
                    coords,
                    expiry_step,
                } = sp.kind
                {
                    if current_step >= expiry_step {
                        sp.kind = StructuralSplatKind::Anchor { coords };
                        promoted += 1;
                    }
                }
            }
        }
        promoted
    }

    pub fn record_gele_thought(
        &mut self,
        portolan_id: u64,
        tag: SplatContentTag,
        summary: String,
    ) -> u64 {
        let sid = self.next_dynamic_splat_id;
        self.next_dynamic_splat_id += 1;
        self.gele_count += 1;
        self.push_dynamic_summary(DynamicSplatSummary {
            splat_id: sid,
            owner_portolan_id: portolan_id,
            kind_label: "GELE".to_string(),
            content_tag: format!(
                "{}/{}/{}",
                tag.file_type.as_str(),
                tag.language.as_str(),
                tag.encoding.as_str()
            ),
            preview: summary,
        });
        sid
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::splats::{EdgeRelationKind, EdgeThresholdMode};

    fn make_test_atlas() -> PortolanSplatAtlas {
        let mut atlas = PortolanSplatAtlas::new();
        for i in 1u64..=6 {
            let node = PortolanFrameNode {
                portolan_id: i,
                shard_id: 0,
                coords: [i as f64 * 10.0, 0.0, 0.0, 0.0],
                stacking_axis: 0,
                shared_dim_id: 0,
                chain_addr: PortolanChainAddress::default(),
                neighbor_rings: if i < 6 { vec![i + 1] } else { vec![1] },
                pheromone_density: 0.0,
                standing_wave_energy: 0.0,
            };
            atlas.insert_portolan(node, None).unwrap();

            let scope = if i == 6 {
                ScopeLevel::Referee
            } else {
                ScopeLevel::Player
            };
            let mut blades = [0.0_f32; 16];
            blades[5] = 0.05 * i as f32;
            let splat = StructuralSplat {
                splat_id: i * 100,
                shard_id: 0,
                owner_portolan_id: i,
                kind: StructuralSplatKind::PureMetric {
                    multivector: Multivector4D { blades },
                    curvature_constant: 0.0,
                    influence_radius: 5.0,
                    coords: [i as f64 * 10.0, 0.0, 0.0, 0.0],
                    pyramid: CascadingReferentPyramid::default(),
                },
                provenance: SplatProvenance {
                    creator: "test".into(),
                    policy_version: 1,
                    revision_id: 1,
                    parent_revision_id: 0,
                    evidence_summary: String::new(),
                    verified_independently: true,
                    scope,
                    content_tag: SplatContentTag::default(),

                    origin_kind: SplatOriginKind::Unknown,
                    source_ref: String::new(),
                    first_seen_step: 0,
                    context_hash: 0,
                },
            };
            atlas.promote_canonical_splat(splat, None).unwrap();

            let edge = StructuralSplat {
                splat_id: i * 100 + 1,
                shard_id: 0,
                owner_portolan_id: i,
                kind: StructuralSplatKind::Edge {
                    from_portolan_id: i,
                    from_splat_id: i * 100,
                    to_portolan_id: i,
                    to_splat_id: i * 100,
                    relation: EdgeRelationKind::Next,
                    threshold: EdgeThresholdMode::Structural,
                    transition_prob: 0.7,
                    rotor: Rotor4D::IDENTITY,
                    target_token_id: Some(i as u32),
                },
                provenance: SplatProvenance {
                    creator: "test".into(),
                    policy_version: 1,
                    revision_id: 1,
                    parent_revision_id: 0,
                    evidence_summary: String::new(),
                    verified_independently: true,
                    scope,
                    content_tag: SplatContentTag::default(),

                    origin_kind: SplatOriginKind::Unknown,
                    source_ref: String::new(),
                    first_seen_step: 0,
                    context_hash: 0,
                },
            };
            atlas.promote_canonical_splat(edge, None).unwrap();
        }
        atlas
    }

    #[test]
    fn lru_eviction_caps_resident_portolans() {
        let atlas = make_test_atlas();
        let mut streamer = DemandPagedSplatStreamer::from_atlas(&atlas, 3);
        for tok in 1u32..=20 {
            let tile = streamer.stream_tile_for_tokens(&[tok], ScopeLevel::Player, 0.5);
            assert!(tile.active_portolan_ids.len() <= 3);
            assert!(streamer.stats().resident_portolans <= 3);
        }
        let st = streamer.stats();
        assert_eq!(st.max_resident_portolans, 3);
        assert!(st.resident_portolans <= 3);
        assert!(st.cache_misses > 0);
        assert!(st.evictions > 0);
    }

    #[test]
    fn referee_scope_is_isolated_from_player_view() {
        let atlas = make_test_atlas();
        let mut streamer = DemandPagedSplatStreamer::from_atlas(&atlas, 6);
        for tok in 0u32..32 {
            let tile = streamer.stream_tile_for_tokens(&[tok], ScopeLevel::Player, 0.5);
            assert!(!tile.active_portolan_ids.contains(&6));
            assert!(!tile.edge_log_priors.iter().any(|&(t, _)| t == 6));
        }
    }

    #[test]
    fn parallel_stream_batch_tiles_matches_batch_len() {
        let atlas = make_test_atlas();
        let mut streamer = DemandPagedSplatStreamer::from_atlas(&atlas, 3);
        let b0 = [1u32, 2, 3];
        let b1 = [4u32, 5, 6];
        let b2 = [7u32, 8, 9];
        let batch: [&[u32]; 3] = [&b0, &b1, &b2];
        let tiles = streamer.stream_batch_tiles(&batch, ScopeLevel::Referee, 0.5);
        assert_eq!(tiles.len(), 3);
        for tile in tiles {
            assert!(!tile.active_portolan_ids.is_empty());
            assert!(tile.active_portolan_ids.len() <= 3);
        }
    }
}
