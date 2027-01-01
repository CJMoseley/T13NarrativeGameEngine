//! Full 63-Landmark Stacked 4D Portolan Atlas Builder & Persistent Store Exporter.
//!
//! Constructs the canonical 63-Portolan stacked 4D Atlas across 4 orthogonal strata:
//! - Stratum 0 (`1..=24`, `w=0.0`): T13 Rules, Facets, Sway, Boons, Cards, Loom, Gematria
//! - Stratum 1 (`25..=40`, `w=2.0`): Engine Architecture & Codebase (`src/t13ne`, `crates`, `server`, `mcp`)
//! - Stratum 2 (`41..=55`, `w=4.0`): Embodied NPC JEPA & Zero-Trust Offload
//! - Stratum 3 (`56..=63`, `w=6.0`): Boundary, `Void` & Anchor Guard Portolans
//!
//! Seeds `PureMetric (0x91)` curvature splats from a verified `GraceCheckpoint`,
//! projects `rules` (100%), `architecture` (100%), and stratified `codebase` chunks
//! through `CanonicalPortolanProjector` into verified `Semantic (0xA1)` splats with
//! exact 48-byte 6-ring `CascadingReferentPyramid`s, persists everything into the 7-CF
//! `LsmStore`, and exports a GitHub-safe paged `T13BNDL1` bundle + `atlas_index.json`.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use t13_grace_algebra::{Multivector4D, Rotor4D};
use t13_grace_coda::{
    extract_checkpoint_splat_projection, extract_gele_reference, GeleFile, GraceCheckpoint,
};
use t13_grace_core::{
    ScopeLevel, SplatContentTag, SplatEncoding, SplatFileType, SplatLanguage, Utid,
};
use t13_grace_kernels::CanonicalPortolanProjector;
use t13_grace_memory::{
    encode_scoped_edge_splat_payload, minkowski_distance_4d, CascadingReferentPyramid,
    DocumentEdgeMiner, EdgeDirectionality, PortolanChainAddress, PortolanFrameNode,
    PortolanSplatAtlas, ScopedEdgeMetadata, SplatOriginKind, SplatProvenance, StructuralSplat,
    StructuralSplatKind, DEFAULT_MARKOV_CAP,
};
use t13_grace_store::{
    export_paged_manifold_bundle, import_paged_manifold_bundle, key_engram, BundlePortolanRecord,
    BundleProvenance, BundleSplatRecord, BundleSplatType, GraceColumnFamily, GraceStorageEngine,
    LsmStore, ManifoldBundle, StorageConfig,
};

const FEAT_DIM: usize = 64;

#[derive(Copy, Clone)]
struct LandmarkDef {
    id: u64,
    stratum: u32,
    w: f64,
    name: &'static str,
    keywords: &'static str,
}

const CANONICAL_LANDMARKS: [LandmarkDef; 63] = [
    // Stratum 0: T13 Rules, Facets, Sway, Boons, Cards, Loom, Gematria (IDs 1..=24, w=0.0)
    LandmarkDef {
        id: 1,
        stratum: 0,
        w: 0.0,
        name: "t13_scale_and_harmony",
        keywords: "t13 scale harmonic resonance pitch mode interval",
    },
    LandmarkDef {
        id: 2,
        stratum: 0,
        w: 0.0,
        name: "musical_modes_and_keys",
        keywords: "musical mode key roman chord tone harmonic",
    },
    LandmarkDef {
        id: 3,
        stratum: 0,
        w: 0.0,
        name: "yin_yang_facets",
        keywords: "facet yin yang 24 polar pair attribute trait",
    },
    LandmarkDef {
        id: 4,
        stratum: 0,
        w: 0.0,
        name: "sway_balance",
        keywords: "sway balance pool spend tension drift",
    },
    LandmarkDef {
        id: 5,
        stratum: 0,
        w: 0.0,
        name: "boons_and_values",
        keywords: "boon value score draw cost glow tier",
    },
    LandmarkDef {
        id: 6,
        stratum: 0,
        w: 0.0,
        name: "cards_and_hands",
        keywords: "card hand deck draw discard suit trump",
    },
    LandmarkDef {
        id: 7,
        stratum: 0,
        w: 0.0,
        name: "quest_spread_hexagrams",
        keywords: "quest spread hexagram changing line tao bit",
    },
    LandmarkDef {
        id: 8,
        stratum: 0,
        w: 0.0,
        name: "iching_character_rules",
        keywords: "iching character gain condition unchanging power",
    },
    LandmarkDef {
        id: 9,
        stratum: 0,
        w: 0.0,
        name: "plot_and_yarn_loom",
        keywords: "plot yarn loom cycle epic scene cascade",
    },
    LandmarkDef {
        id: 10,
        stratum: 0,
        w: 0.0,
        name: "ordeals_and_stakes",
        keywords: "ordeal stake consequence conflict resolution test",
    },
    LandmarkDef {
        id: 11,
        stratum: 0,
        w: 0.0,
        name: "narrative_tricks",
        keywords: "trick promise karmic shift plight discord geas schism",
    },
    LandmarkDef {
        id: 12,
        stratum: 0,
        w: 0.0,
        name: "snapfire_resolution",
        keywords: "snapfire pois snap failure reaction speed",
    },
    LandmarkDef {
        id: 13,
        stratum: 0,
        w: 0.0,
        name: "monster_tiers",
        keywords: "monster banal intrepid bold monstrous twisted pool",
    },
    LandmarkDef {
        id: 14,
        stratum: 0,
        w: 0.0,
        name: "warp_embodiments",
        keywords: "warp fray snag manifestation monster event",
    },
    LandmarkDef {
        id: 15,
        stratum: 0,
        w: 0.0,
        name: "psychosocial_spaces",
        keywords: "psychosocial space private clique underworld mercurial",
    },
    LandmarkDef {
        id: 16,
        stratum: 0,
        w: 0.0,
        name: "empathic_maps",
        keywords: "empathic map triangular hexagonal elemental temperament",
    },
    LandmarkDef {
        id: 17,
        stratum: 0,
        w: 0.0,
        name: "gematria_agentic",
        keywords: "gematria full facade soul nascent ghost digraph",
    },
    LandmarkDef {
        id: 18,
        stratum: 0,
        w: 0.0,
        name: "species_and_incarna",
        keywords: "species incarna origin lineage biology",
    },
    LandmarkDef {
        id: 19,
        stratum: 0,
        w: 0.0,
        name: "proficiencies_annexes",
        keywords: "proficiency annex skill talent power genre era",
    },
    LandmarkDef {
        id: 20,
        stratum: 0,
        w: 0.0,
        name: "style_reserves",
        keywords: "style reserve furious finesse constraint card",
    },
    LandmarkDef {
        id: 21,
        stratum: 0,
        w: 0.0,
        name: "death_and_immortality",
        keywords: "death immortality chi negation quantum dodge chronolith",
    },
    LandmarkDef {
        id: 22,
        stratum: 0,
        w: 0.0,
        name: "referee_scope_3ref",
        keywords: "referee secret hidden scope 3=ref redaction",
    },
    LandmarkDef {
        id: 23,
        stratum: 0,
        w: 0.0,
        name: "diegetic_masking",
        keywords: "diegetic ui masking player jargon standalone",
    },
    LandmarkDef {
        id: 24,
        stratum: 0,
        w: 0.0,
        name: "wormhole_racers_setting",
        keywords: "wormhole racers ship corridor league crew chrono",
    },
    // Stratum 1: Engine Architecture & Codebase (IDs 25..=40, w=2.0)
    LandmarkDef {
        id: 25,
        stratum: 1,
        w: 2.0,
        name: "code_t13ne_core",
        keywords: "src/t13ne core controls camera performance governor",
    },
    LandmarkDef {
        id: 26,
        stratum: 1,
        w: 2.0,
        name: "code_t13ne_mechanics",
        keywords: "src/t13ne mechanics monster extended rules style trophy",
    },
    LandmarkDef {
        id: 27,
        stratum: 1,
        w: 2.0,
        name: "code_t13ne_ai",
        keywords: "src/t13ne ai aiservice gematria compaction skilltree oracle",
    },
    LandmarkDef {
        id: 28,
        stratum: 1,
        w: 2.0,
        name: "code_studio_editor",
        keywords: "src/t13ne studio editor window graph code inspector",
    },
    LandmarkDef {
        id: 29,
        stratum: 1,
        w: 2.0,
        name: "code_wormhole_adapter",
        keywords: "games/wormhole-racers adapter league yarnteller",
    },
    LandmarkDef {
        id: 30,
        stratum: 1,
        w: 2.0,
        name: "crate_rules_wasm",
        keywords: "crates/t13-rules-wasm wasm deterministic rules",
    },
    LandmarkDef {
        id: 31,
        stratum: 1,
        w: 2.0,
        name: "crate_ai_sim",
        keywords: "crates/t13-ai-sim steering economy bracket faction",
    },
    LandmarkDef {
        id: 32,
        stratum: 1,
        w: 2.0,
        name: "crate_net",
        keywords: "crates/t13-net delta snapshot checksum lobby redact",
    },
    LandmarkDef {
        id: 33,
        stratum: 1,
        w: 2.0,
        name: "crate_vm",
        keywords: "crates/t13-vm opcode bytecode vm runtime",
    },
    LandmarkDef {
        id: 34,
        stratum: 1,
        w: 2.0,
        name: "crate_physics",
        keywords: "crates/t13-physics physics body collision rigid",
    },
    LandmarkDef {
        id: 35,
        stratum: 1,
        w: 2.0,
        name: "crate_core_ecs",
        keywords: "crates/t13-core-ecs ecs entity component system",
    },
    LandmarkDef {
        id: 36,
        stratum: 1,
        w: 2.0,
        name: "crate_client_native",
        keywords: "crates/t13-client-native native desktop loopback bridge",
    },
    LandmarkDef {
        id: 37,
        stratum: 1,
        w: 2.0,
        name: "server_authority",
        keywords: "server express websocket authority narrative write flow",
    },
    LandmarkDef {
        id: 38,
        stratum: 1,
        w: 2.0,
        name: "mcp_knowledge_index",
        keywords: "mcp t13-knowledge-index server schema tool",
    },
    LandmarkDef {
        id: 39,
        stratum: 1,
        w: 2.0,
        name: "ttrpg_companion",
        keywords: "ttrpg-companion view author tabletop session",
    },
    LandmarkDef {
        id: 40,
        stratum: 1,
        w: 2.0,
        name: "ai_grace_workspace",
        keywords: "ai-grace clifford portolan pyramid lsm coda jepa",
    },
    // Stratum 2: Embodied NPC JEPA & Zero-Trust Offload (IDs 41..=55, w=4.0)
    LandmarkDef {
        id: 41,
        stratum: 2,
        w: 4.0,
        name: "jepa_nav_probes",
        keywords: "navigation probe obstacle clearance bulkhead flank",
    },
    LandmarkDef {
        id: 42,
        stratum: 2,
        w: 4.0,
        name: "jepa_nav_corridor",
        keywords: "navigation corridor apex speed retreat hazard",
    },
    LandmarkDef {
        id: 43,
        stratum: 2,
        w: 4.0,
        name: "jepa_nav_void_avoid",
        keywords: "navigation void repulsion reactor minkowski safe",
    },
    LandmarkDef {
        id: 44,
        stratum: 2,
        w: 4.0,
        name: "jepa_combat_parry",
        keywords: "combat telegraph strike parry deflect defensive",
    },
    LandmarkDef {
        id: 45,
        stratum: 2,
        w: 4.0,
        name: "jepa_combat_flank",
        keywords: "combat flank range cover pulse turn",
    },
    LandmarkDef {
        id: 46,
        stratum: 2,
        w: 4.0,
        name: "jepa_combat_protect",
        keywords: "combat ally pinned assertive extraction stance",
    },
    LandmarkDef {
        id: 47,
        stratum: 2,
        w: 4.0,
        name: "jepa_speech_deescalate",
        keywords: "speech calm de-escalation trust arousal mode",
    },
    LandmarkDef {
        id: 48,
        stratum: 2,
        w: 4.0,
        name: "jepa_speech_pact",
        keywords: "speech cooperative pact dominance mutual honesty",
    },
    LandmarkDef {
        id: 49,
        stratum: 2,
        w: 4.0,
        name: "jepa_speech_ghost",
        keywords: "speech rumor ghost splat contradiction clarify",
    },
    LandmarkDef {
        id: 50,
        stratum: 2,
        w: 4.0,
        name: "jepa_emotion_betrayal",
        keywords: "emotion betrayal trust arousal guarded transition",
    },
    LandmarkDef {
        id: 51,
        stratum: 2,
        w: 4.0,
        name: "jepa_emotion_bond",
        keywords: "emotion victory valence crew bond harmony",
    },
    LandmarkDef {
        id: 52,
        stratum: 2,
        w: 4.0,
        name: "jepa_emotion_recoil",
        keywords: "emotion weft recoil vigilance protective composure",
    },
    LandmarkDef {
        id: 53,
        stratum: 2,
        w: 4.0,
        name: "jepa_card_harmony",
        keywords: "card play harmonic lead synergy reconciliation",
    },
    LandmarkDef {
        id: 54,
        stratum: 2,
        w: 4.0,
        name: "jepa_env_puzzle",
        keywords: "environment solve puzzle switch gate lookahead vision",
    },
    LandmarkDef {
        id: 55,
        stratum: 2,
        w: 4.0,
        name: "offload_canary_verify",
        keywords: "offload canary spotcheck dedicated node trust ledger",
    },
    // Stratum 3: Boundary, Void & Anchor Guard Portolans (IDs 56..=63, w=6.0)
    LandmarkDef {
        id: 56,
        stratum: 3,
        w: 6.0,
        name: "void_forbidden_hp_xp",
        keywords: "void forbidden hp xp hit points experience",
    },
    LandmarkDef {
        id: 57,
        stratum: 3,
        w: 6.0,
        name: "void_scope_3ref_leak",
        keywords: "void secret leak 3=ref unauthorized player",
    },
    LandmarkDef {
        id: 58,
        stratum: 3,
        w: 6.0,
        name: "void_nondiegetic_jargon",
        keywords: "void non-diegetic jargon wormhole tabletop leak",
    },
    LandmarkDef {
        id: 59,
        stratum: 3,
        w: 6.0,
        name: "void_illegal_action",
        keywords: "void illegal out of bounds action injection",
    },
    LandmarkDef {
        id: 60,
        stratum: 3,
        w: 6.0,
        name: "void_sabotage_tamper",
        keywords: "void sabotage dumb boss tamper crc32 quarantine",
    },
    LandmarkDef {
        id: 61,
        stratum: 3,
        w: 6.0,
        name: "anchor_canonical_terms",
        keywords: "anchor canonical terminology mode scale harmonic",
    },
    LandmarkDef {
        id: 62,
        stratum: 3,
        w: 6.0,
        name: "anchor_authority_rule",
        keywords: "anchor ai suggests rules commands referee commit",
    },
    LandmarkDef {
        id: 63,
        stratum: 3,
        w: 6.0,
        name: "anchor_offline_determinism",
        keywords: "anchor offline deterministic fallback seed zero daemon",
    },
];

#[derive(Clone, Debug)]
pub struct AtlasBuildSummary {
    pub portolans: usize,
    pub anchor_splats: usize,
    pub metric_splats: usize,
    pub void_splats: usize,
    pub semantic_splats: usize,
    pub edge_splats: usize,
    pub context_region_splats: usize,
    pub polarity_boundary_splats: usize,
    pub affine_boundary_splats: usize,
    pub inference_scope_splats: usize,
    pub velocity_splats: usize,
    pub warp_splats: usize,
    pub gele_reference_splats: usize,
    pub total_splats: usize,
    pub bundle_pages: usize,
    pub bundle_total_bytes: usize,
    pub bundle_crc32: u32,
    pub lsm_dir: PathBuf,
    pub paged_atlas_dir: PathBuf,
}

fn fnv1a_bytes(data: &[u8]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for &b in data {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

fn context_region_payload(label: &str, radius: f32, direction: &[f32]) -> Vec<u8> {
    let mut payload = Vec::new();
    payload.extend_from_slice(&(label.len() as u32).to_le_bytes());
    payload.extend_from_slice(label.as_bytes());
    payload.extend_from_slice(&radius.to_le_bytes());
    payload.extend_from_slice(&(direction.len() as u32).to_le_bytes());
    for &v in direction {
        payload.extend_from_slice(&v.to_le_bytes());
    }

    payload.extend_from_slice(&0.15_f32.to_le_bytes());
    payload.extend_from_slice(&0.10_f32.to_le_bytes());
    payload.push(0);
    payload
}

fn bundle_provenance(
    origin_kind: u8,
    source_ref: impl Into<String>,
    evidence_summary: impl Into<String>,
) -> BundleProvenance {
    bundle_provenance_at(origin_kind, source_ref, 0, evidence_summary)
}

fn bundle_provenance_at(
    origin_kind: u8,
    source_ref: impl Into<String>,
    first_seen_step: u64,
    evidence_summary: impl Into<String>,
) -> BundleProvenance {
    let source_ref = source_ref.into();
    let context_hash = fnv1a_bytes(source_ref.as_bytes());
    let model_stack_hash = if origin_kind == 7 { context_hash } else { 0 };
    BundleProvenance {
        origin_kind,
        source_ref,
        first_seen_step,
        context_hash,
        evidence_summary: evidence_summary.into(),
        model_stack_hash,
    }
}

fn checkpoint_model_lineage(ckpt_dir: &Path, ckpt: &GraceCheckpoint) -> String {
    let model = ckpt_dir
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("unknown-model");
    let mut model_card = String::new();
    for name in ["manifest.t13ckpt.json", "training_report.json"] {
        if let Ok(text) = fs::read_to_string(ckpt_dir.join(name)) {
            let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
            model_card.push_str(&format!(" {name}={}", &compact[..compact.len().min(512)]));
        }
    }
    format!(
        "model={model}; checkpoint={}; vocab={}; layers={}; d_ssm={}; source_tensors=stage6-grace;{}",
        ckpt_dir.display(),
        ckpt.vocab_size,
        ckpt.num_layers,
        ckpt.d_ssm,
        model_card
    )
}

fn rotor_payload(rotor: &Rotor4D, out: &mut Vec<u8>) {
    out.extend_from_slice(&rotor.scalar.to_le_bytes());
    for &v in &rotor.bivectors {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&rotor.pseudoscalar.to_le_bytes());
}

/// Deterministic L2-normalized 64-D semantic embedding from words + char trigrams.
fn hash_embed_64(text: &str) -> Vec<f32> {
    let mut vec = vec![0.0_f32; FEAT_DIM];
    let lower = text.to_ascii_lowercase();
    for word in lower.split(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '/') {
        if word.len() < 2 {
            continue;
        }
        let h = fnv1a_bytes(word.as_bytes());
        let idx = (h as usize) % FEAT_DIM;
        let sign = if ((h >> 8) & 1) == 0 { 1.0 } else { -1.0 };
        vec[idx] += sign * 1.5;
    }
    let bytes = lower.as_bytes();
    if bytes.len() >= 3 {
        for win in bytes.windows(3).take(256) {
            let h = fnv1a_bytes(win);
            let idx = (h as usize) % FEAT_DIM;
            let sign = if ((h >> 12) & 1) == 0 { 1.0 } else { -1.0 };
            vec[idx] += sign * 0.35;
        }
    }
    let norm = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 1e-8 {
        let inv = 1.0 / norm;
        for v in &mut vec {
            *v *= inv;
        }
    } else {
        vec[0] = 1.0;
    }
    vec
}

fn canonical_landmark_coords() -> [[f64; 4]; 63] {
    std::array::from_fn(|i| {
        let lm = &CANONICAL_LANDMARKS[i];
        let (local_idx, count_in_stratum) = match lm.stratum {
            0 => (i as f64, 24.0),
            1 => ((i - 24) as f64, 16.0),
            2 => ((i - 40) as f64, 15.0),
            _ => ((i - 55) as f64, 8.0),
        };
        let angle = (local_idx / count_in_stratum) * std::f64::consts::TAU;
        let radius = 3.0 + (lm.stratum as f64) * 0.6;
        let z = ((local_idx * 1.37).sin()) * 1.5;
        [radius * angle.cos(), radius * angle.sin(), z, lm.w]
    })
}

fn extract_json_str(line: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let pos = line.find(&needle)?;
    let tail = &line[pos + needle.len()..];
    if key == "text" {
        return tail.rfind("\"}").map(|end| tail[..end].to_string());
    }
    tail.find('"').map(|end| tail[..end].to_string())
}

fn extract_json_u8(line: &str, key: &str) -> Option<u8> {
    let needle = format!("\"{key}\":");
    let pos = line.find(&needle)?;
    let tail = line[pos + needle.len()..].trim_start();
    let end = tail
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(tail.len());
    tail[..end].parse::<u8>().ok()
}

pub fn build_full_portolan_atlas(
    curriculum_path: &Path,
    ckpt_dir: &Path,
    lsm_dir: &Path,
    paged_bundle_dir: &Path,
    page_size_bytes: usize,
    max_code_splats: usize,
) -> Result<AtlasBuildSummary, String> {
    let ckpt = GraceCheckpoint::load_any(ckpt_dir)?;
    let model_lineage = checkpoint_model_lineage(ckpt_dir, &ckpt);
    let coords_4d = canonical_landmark_coords();
    let lm_embeddings: Vec<Vec<f32>> = CANONICAL_LANDMARKS
        .iter()
        .map(|lm| hash_embed_64(&format!("{} {}", lm.name, lm.keywords)))
        .collect();
    let projector = CanonicalPortolanProjector::calibrate(&lm_embeddings, &coords_4d)?;

    // Reset target LSM dir cleanly for deterministic rebuilds
    if lsm_dir.exists() {
        let _ = fs::remove_dir_all(lsm_dir);
    }
    let mut lsm = LsmStore::open(lsm_dir.to_path_buf(), StorageConfig::default())?;
    let mut atlas = PortolanSplatAtlas::new();
    let mut bundle_portolans = Vec::with_capacity(63);
    let mut bundle_splats = Vec::new();
    let mut per_portolan_splats: BTreeMap<u64, usize> = BTreeMap::new();

    // 1. Insert all 63 stacked 4D Portolan frame nodes with 8 nearest neighbor references
    for i in 0..63 {
        let lm = &CANONICAL_LANDMARKS[i];
        let mut neighbors: Vec<(u64, f64)> = (0..63)
            .filter(|&j| j != i)
            .map(|j| {
                let d = minkowski_distance_4d(coords_4d[i], coords_4d[j], 1.0);
                (CANONICAL_LANDMARKS[j].id, d)
            })
            .collect();
        neighbors.sort_by(|a, b| a.1.total_cmp(&b.1));
        let refs: Vec<u64> = neighbors.into_iter().take(8).map(|(id, _)| id).collect();

        atlas.insert_portolan(
            PortolanFrameNode {
                portolan_id: lm.id,
                shard_id: lm.stratum,
                coords: coords_4d[i],
                stacking_axis: 3,
                shared_dim_id: lm.stratum,
                chain_addr: PortolanChainAddress::default(),
                neighbor_rings: refs.clone(),
                pheromone_density: 1.0,
                standing_wave_energy: 1.0,
            },
            Some(&mut lsm),
        )?;
        bundle_portolans.push(BundlePortolanRecord {
            shard_id: lm.stratum,
            portolan_id: lm.id,
            coords: coords_4d[i],
            stacking_axis: 3,
            shared_dim_id: lm.stratum,
            referenced_portolans: refs,
        });
    }

    let mut next_splat_id = 1u64;
    let mut anchor_count = 0usize;
    let mut metric_count = 0usize;
    let mut void_count = 0usize;
    let mut semantic_count = 0usize;
    let mut edge_count = 0usize;
    let mut context_region_count = 0usize;
    let mut polarity_boundary_count = 0usize;
    let mut affine_boundary_count = 0usize;
    let mut inference_scope_count = 0usize;
    let mut velocity_count = 0usize;
    let mut warp_count = 0usize;
    let mut gele_reference_count = 0usize;
    let mut edge_miner = DocumentEdgeMiner::new();
    let mut semantic_docs: Vec<(u64, u64, [f64; 4], u32, Vec<u32>)> = Vec::new();

    // 2. Seed 63 Anchor Splats + 63 PureMetric (0x91) curvature splats from Pass 2 checkpoint
    for i in 0..63 {
        let lm = &CANONICAL_LANDMARKS[i];
        let mut dists = [0.0_f64; 63];
        for j in 0..63 {
            dists[j] = minkowski_distance_4d(coords_4d[i], coords_4d[j], 1.0);
        }
        let pyr = CascadingReferentPyramid::encode_from_distances(&dists, 6.0);
        let scope = if lm.id == 22 || lm.id == 57 {
            ScopeLevel::Referee
        } else {
            ScopeLevel::Public
        };

        // Anchor splat
        let aid = next_splat_id;
        next_splat_id += 1;
        atlas.promote_canonical_splat(
            StructuralSplat {
                splat_id: aid,
                shard_id: lm.stratum,
                owner_portolan_id: lm.id,
                kind: StructuralSplatKind::Anchor {
                    coords: coords_4d[i],
                },
                provenance: SplatProvenance {
                    creator: "t13-atlas-builder".into(),
                    policy_version: 2,
                    revision_id: 1,
                    parent_revision_id: 0,
                    evidence_summary: format!("canonical_landmark:{}", lm.name),
                    verified_independently: true,
                    scope,
                    content_tag: if lm.stratum == 1 {
                        SplatContentTag::new(
                            SplatFileType::SourceCode,
                            SplatLanguage::Rust,
                            SplatEncoding::Utf8,
                        )
                    } else {
                        SplatContentTag::new(
                            SplatFileType::PlainText,
                            SplatLanguage::T13LoreProse,
                            SplatEncoding::Utf8,
                        )
                    },

                    origin_kind: SplatOriginKind::Canonical,
                    source_ref: format!("canonical-landmark:{}", lm.name),
                    first_seen_step: 0,
                    context_hash: 0,
                },
            },
            Some(&mut lsm),
        )?;
        let lm_tag = if lm.stratum == 1 {
            SplatContentTag::new(
                SplatFileType::SourceCode,
                SplatLanguage::Rust,
                SplatEncoding::Utf8,
            )
        } else {
            SplatContentTag::new(
                SplatFileType::PlainText,
                SplatLanguage::T13LoreProse,
                SplatEncoding::Utf8,
            )
        };
        bundle_splats.push(BundleSplatRecord {
            splat_id: aid,
            owner_portolan_id: lm.id,
            splat_type: BundleSplatType::Anchor,
            revision_id: 1,
            parent_revision_id: 0,
            scope: scope as u8,
            content_tag: lm_tag.to_bytes(),
            creator: "t13-atlas-builder".into(),
            provenance: bundle_provenance(
                1,
                format!("canonical-landmark:{}", lm.name),
                lm.keywords,
            ),
            cascading_rings: pyr.to_raw_rings(),
            payload: lm.name.as_bytes().to_vec(),
        });
        anchor_count += 1;
        *per_portolan_splats.entry(lm.id).or_default() += 1;

        // PureMetric (0x91) splat seeded from trained Pass 2 layer bivectors + grade biases
        let mid = next_splat_id;
        next_splat_id += 1;
        let biv = ckpt.layer_bivectors[i % ckpt.layer_bivectors.len()];
        let mut mv = Multivector4D::ZERO;
        mv.blades[0] = ckpt.grade_biases[0];
        for b in 0..6 {
            mv.blades[5 + b] = biv[b];
        }
        mv.blades[15] = ckpt.grade_biases[4];
        atlas.promote_canonical_splat(
            StructuralSplat {
                splat_id: mid,
                shard_id: lm.stratum,
                owner_portolan_id: lm.id,
                kind: StructuralSplatKind::PureMetric {
                    multivector: mv,
                    curvature_constant: 1.0,
                    influence_radius: 2.5,
                    coords: coords_4d[i],
                    pyramid: pyr,
                },
                provenance: SplatProvenance {
                    creator: "t13-grace-pass2".into(),
                    policy_version: 2,
                    revision_id: 1,
                    parent_revision_id: 0,
                    evidence_summary: format!("learned_metric:{}", lm.name),
                    verified_independently: true,
                    scope,
                    content_tag: lm_tag,

                    origin_kind: SplatOriginKind::ModelWeights,
                    source_ref: model_lineage.clone(),
                    first_seen_step: 0,
                    context_hash: 0,
                },
            },
            Some(&mut lsm),
        )?;
        let mut mv_bytes = Vec::with_capacity(64);
        for blade in mv.blades {
            mv_bytes.extend_from_slice(&blade.to_le_bytes());
        }
        bundle_splats.push(BundleSplatRecord {
            splat_id: mid,
            owner_portolan_id: lm.id,
            splat_type: BundleSplatType::PureMetric,
            revision_id: 1,
            parent_revision_id: 0,
            scope: scope as u8,
            content_tag: lm_tag.to_bytes(),
            creator: "t13-grace-pass2".into(),
            provenance: bundle_provenance(
                7,
                model_lineage.clone(),
                format!("learned_metric:{}", lm.name),
            ),
            cascading_rings: pyr.to_raw_rings(),
            payload: mv_bytes,
        });
        metric_count += 1;
        *per_portolan_splats.entry(lm.id).or_default() += 1;
    }

    // 3. Seed 8 Void contradiction/forbidden repellers on guard Portolans 56..=63 (first 5 are Void guards)
    for lm_id in 56u64..=60u64 {
        let i = (lm_id - 1) as usize;
        let lm = &CANONICAL_LANDMARKS[i];
        let mut dists = [0.0_f64; 63];
        for j in 0..63 {
            dists[j] = minkowski_distance_4d(coords_4d[i], coords_4d[j], 1.0);
        }
        let pyr = CascadingReferentPyramid::encode_from_distances(&dists, 6.0);
        let vid = next_splat_id;
        next_splat_id += 1;
        atlas.promote_canonical_splat(
            StructuralSplat {
                splat_id: vid,
                shard_id: lm.stratum,
                owner_portolan_id: lm.id,
                kind: StructuralSplatKind::Void {
                    coords: coords_4d[i],
                    negative_opacity: 8.0,
                    radius: 2.0,
                },
                provenance: SplatProvenance {
                    creator: "t13-firewall".into(),
                    policy_version: 2,
                    revision_id: 1,
                    parent_revision_id: 0,
                    evidence_summary: format!("void_guard:{}", lm.name),
                    verified_independently: true,
                    scope: ScopeLevel::Public,
                    content_tag: SplatContentTag::new(
                        SplatFileType::PlainText,
                        SplatLanguage::T13LoreProse,
                        SplatEncoding::Utf8,
                    ),

                    origin_kind: SplatOriginKind::Canonical,
                    source_ref: format!("canonical-void:{}", lm.name),
                    first_seen_step: 0,
                    context_hash: 0,
                },
            },
            Some(&mut lsm),
        )?;
        bundle_splats.push(BundleSplatRecord {
            splat_id: vid,
            owner_portolan_id: lm.id,
            splat_type: BundleSplatType::Void,
            revision_id: 1,
            parent_revision_id: 0,
            scope: ScopeLevel::Public as u8,
            content_tag: SplatContentTag::new(
                SplatFileType::PlainText,
                SplatLanguage::T13LoreProse,
                SplatEncoding::Utf8,
            )
            .to_bytes(),
            creator: "t13-firewall".into(),
            provenance: bundle_provenance(
                1,
                format!("canonical-void:{}", lm.name),
                "verified contradiction repeller",
            ),
            cascading_rings: pyr.to_raw_rings(),
            payload: lm.name.as_bytes().to_vec(),
        });
        void_count += 1;
        *per_portolan_splats.entry(lm.id).or_default() += 1;
    }

    // 4. Project curriculum chunks into Semantic (0xA1) splats with exact 48B 6-ring pyramids
    let raw_curriculum = fs::read_to_string(curriculum_path)
        .map_err(|e| format!("read curriculum {:?} failed: {e}", curriculum_path))?;
    let mut rules_lines = Vec::new();
    let mut arch_lines = Vec::new();
    let mut code_lines = Vec::new();
    for line in raw_curriculum.lines() {
        if line.contains("\"domain\":\"codebase\"") {
            code_lines.push(line);
        } else if line.contains("\"domain\":\"architecture\"") {
            arch_lines.push(line);
        } else {
            rules_lines.push(line);
        }
    }

    let mut selected_lines =
        Vec::with_capacity(rules_lines.len() + arch_lines.len() + max_code_splats);
    selected_lines.extend(rules_lines);
    selected_lines.extend(arch_lines);
    if !code_lines.is_empty() && max_code_splats > 0 {
        let stride = (code_lines.len() / max_code_splats).max(1);
        for line in code_lines.iter().step_by(stride).take(max_code_splats) {
            selected_lines.push(*line);
        }
    }

    for line in selected_lines {
        let Some(text) = extract_json_str(line, "text") else {
            continue;
        };
        let domain = extract_json_str(line, "domain").unwrap_or_else(|| "rules".into());
        let src = extract_json_str(line, "source").unwrap_or_else(|| "unknown".into());
        let scope_u8 = extract_json_u8(line, "scope").unwrap_or(ScopeLevel::Player as u8);
        let scope = if scope_u8 >= ScopeLevel::Referee as u8 {
            ScopeLevel::Referee
        } else {
            ScopeLevel::Player
        };
        let emb = hash_embed_64(&format!("{src} {text}"));
        let (projected_coords, pyramid) = projector.project_to_shared_portolan(&emb, 6.0)?;

        // Nearest Portolan owner among the 63 canonical landmarks
        let mut best_lm_idx = 0usize;
        let mut best_dist = f64::INFINITY;
        for (idx, c) in coords_4d.iter().enumerate() {
            let d = minkowski_distance_4d(projected_coords, *c, 1.0);
            if d < best_dist {
                best_dist = d;
                best_lm_idx = idx;
            }
        }
        let owner = &CANONICAL_LANDMARKS[best_lm_idx];
        let confidence = match domain.as_str() {
            "rules" => 0.95_f32,
            "architecture" => 0.85_f32,
            _ => 0.80_f32,
        };
        let sid = next_splat_id;
        next_splat_id += 1;
        let utid = Utid((fnv1a_bytes(src.as_bytes()) as u32) % ckpt.vocab_size);
        let local_polar = [
            projected_coords[0],
            projected_coords[1],
            projected_coords[2],
            projected_coords[3],
        ];

        let mut sem_tag = SplatContentTag::detect(Some(&src), &text);
        if domain == "rules"
            && matches!(
                sem_tag.file_type,
                SplatFileType::PlainText | SplatFileType::Markdown
            )
        {
            sem_tag.language = SplatLanguage::T13LoreProse;
        }
        atlas.promote_canonical_splat(
            StructuralSplat {
                splat_id: sid,
                shard_id: owner.stratum,
                owner_portolan_id: owner.id,
                kind: StructuralSplatKind::Semantic {
                    utid,
                    local_polar,
                    pyramid,
                    activation: 1.0,
                    confidence,
                },
                provenance: SplatProvenance {
                    creator: format!("curriculum:{domain}"),
                    policy_version: 2,
                    revision_id: 1,
                    parent_revision_id: 0,
                    evidence_summary: src.clone(),
                    verified_independently: true,
                    scope,
                    content_tag: sem_tag,

                    origin_kind: SplatOriginKind::TrainingData,
                    source_ref: src.clone(),
                    first_seen_step: semantic_count as u64,
                    context_hash: 0,
                },
            },
            Some(&mut lsm),
        )?;

        // Persist compact source engram reference in cf_engrams
        let ek = key_engram(
            owner.stratum as u8,
            fnv1a_bytes(format!("{src}:{sid}").as_bytes()),
        );
        lsm.put(GraceColumnFamily::Engrams, &ek, src.as_bytes())?;

        let mut payload = Vec::with_capacity(4 + 32);
        payload.extend_from_slice(&utid.0.to_le_bytes());
        for c in local_polar {
            payload.extend_from_slice(&(c as f32).to_le_bytes());
        }
        bundle_splats.push(BundleSplatRecord {
            splat_id: sid,
            owner_portolan_id: owner.id,
            splat_type: BundleSplatType::Semantic,
            revision_id: 1,
            parent_revision_id: 0,
            scope: scope as u8,
            content_tag: sem_tag.to_bytes(),
            creator: domain.clone(),
            provenance: bundle_provenance_at(
                2,
                src.clone(),
                semantic_count as u64,
                format!("{domain} curriculum row"),
            ),
            cascading_rings: pyramid.to_raw_rings(),
            payload,
        });
        semantic_count += 1;
        *per_portolan_splats.entry(owner.id).or_default() += 1;

        let doc_tokens: Vec<u32> = text
            .to_ascii_lowercase()
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
            .filter(|w| w.len() >= 2)
            .map(|w| (fnv1a_bytes(w.as_bytes()) as u32) % ckpt.vocab_size.max(1))
            .collect();
        edge_miner.add_document(&doc_tokens);
        semantic_docs.push((owner.id, sid, projected_coords, utid.0, doc_tokens));
    }

    // 4b. Mine Cross-Portolan & Intra-Portolan Edge (0xC1) splats
    let mined_edges = edge_miner.mine_splat_edges(&semantic_docs, 16, 0.2, 4, DEFAULT_MARKOV_CAP);
    for edge in mined_edges {
        let eid = next_splat_id;
        next_splat_id += 1;
        let owner_idx = (edge.from_portolan_id.saturating_sub(1) as usize).min(62);
        let owner = &CANONICAL_LANDMARKS[owner_idx];
        let edge_meta = ScopedEdgeMetadata {
            scope_floor: ScopeLevel::Public,
            scope_ceiling: ScopeLevel::Private,
            domain_pair_hash: fnv1a_bytes(
                format!(
                    "{}:{}",
                    owner.stratum,
                    CANONICAL_LANDMARKS[(edge.to_portolan_id.saturating_sub(1) as usize).min(62)]
                        .stratum
                )
                .as_bytes(),
            ),
            directionality: EdgeDirectionality::Directed,
            weight: edge.transition_prob.max(0.0),
            polarity_boundary_id: None,
            boundary_epoch: 1,
        };
        let payload = encode_scoped_edge_splat_payload(
            edge.from_portolan_id,
            edge.from_splat_id,
            edge.to_portolan_id,
            edge.to_splat_id,
            edge.relation,
            edge.threshold,
            edge.transition_prob,
            &edge.rotor,
            edge.target_token_id,
            &edge_meta,
        );
        atlas.promote_canonical_splat(
            StructuralSplat {
                splat_id: eid,
                shard_id: owner.stratum,
                owner_portolan_id: edge.from_portolan_id,
                kind: StructuralSplatKind::Edge {
                    from_portolan_id: edge.from_portolan_id,
                    from_splat_id: edge.from_splat_id,
                    to_portolan_id: edge.to_portolan_id,
                    to_splat_id: edge.to_splat_id,
                    relation: edge.relation,
                    threshold: edge.threshold,
                    transition_prob: edge.transition_prob,
                    rotor: edge.rotor,
                    target_token_id: edge.target_token_id,
                },
                provenance: SplatProvenance {
                    creator: "t13-edge-miner".into(),
                    policy_version: 2,
                    revision_id: 1,
                    parent_revision_id: 0,
                    evidence_summary: format!("edge:{:?}", edge.relation),
                    verified_independently: true,
                    scope: ScopeLevel::Public,
                    content_tag: if owner.stratum == 1 {
                        SplatContentTag::new(
                            SplatFileType::SourceCode,
                            SplatLanguage::Rust,
                            SplatEncoding::Utf8,
                        )
                    } else {
                        SplatContentTag::new(
                            SplatFileType::PlainText,
                            SplatLanguage::T13LoreProse,
                            SplatEncoding::Utf8,
                        )
                    },

                    origin_kind: SplatOriginKind::TrainingData,
                    source_ref: "t13_curriculum.jsonl".into(),
                    first_seen_step: 0,
                    context_hash: 0,
                },
            },
            Some(&mut lsm),
        )?;
        let edge_tag = if owner.stratum == 1 {
            SplatContentTag::new(
                SplatFileType::SourceCode,
                SplatLanguage::Rust,
                SplatEncoding::Utf8,
            )
        } else {
            SplatContentTag::new(
                SplatFileType::PlainText,
                SplatLanguage::T13LoreProse,
                SplatEncoding::Utf8,
            )
        };
        bundle_splats.push(BundleSplatRecord {
            splat_id: eid,
            owner_portolan_id: edge.from_portolan_id,
            splat_type: BundleSplatType::Edge,
            revision_id: 1,
            parent_revision_id: 0,
            scope: ScopeLevel::Public as u8,
            content_tag: edge_tag.to_bytes(),
            creator: "t13-edge-miner".into(),
            provenance: bundle_provenance(
                2,
                "t13_curriculum.jsonl",
                format!("statistical edge: {:?}", edge.relation),
            ),
            cascading_rings: [0u64; 6],
            payload: payload.to_vec(),
        });
        edge_count += 1;
        *per_portolan_splats
            .entry(edge.from_portolan_id)
            .or_default() += 1;
    }

    // 4c. Populate one region per landmark and explicit scope shadows where privacy applies.
    let mut region_ids = BTreeMap::new();
    for i in 0..63 {
        let lm = &CANONICAL_LANDMARKS[i];
        let sid = next_splat_id;
        next_splat_id += 1;
        region_ids.insert(lm.id, sid);
        let projection = extract_checkpoint_splat_projection(&ckpt, i);
        let payload = context_region_payload(lm.name, 2.5, &projection.region_direction);
        bundle_splats.push(BundleSplatRecord {
            splat_id: sid,
            owner_portolan_id: lm.id,
            splat_type: BundleSplatType::ContextRegion,
            revision_id: 1,
            parent_revision_id: 0,
            scope: if lm.id == 22 || lm.id == 57 {
                ScopeLevel::Referee as u8
            } else {
                ScopeLevel::Player as u8
            },
            content_tag: SplatContentTag::new(
                SplatFileType::PlainText,
                SplatLanguage::T13LoreProse,
                SplatEncoding::Utf8,
            )
            .to_bytes(),
            creator: "t13-region-populator".into(),
            provenance: bundle_provenance(
                7,
                model_lineage.clone(),
                format!("checkpoint projected region:{}", lm.name),
            ),
            cascading_rings: [0; 6],
            payload,
        });
        context_region_count += 1;
        *per_portolan_splats.entry(lm.id).or_default() += 1;
    }

    // 4d. Polarity gates span the four strata; opposite polarity is masked, never averaged.
    let mut polarity_boundary_ids = BTreeMap::new();
    for (source, target) in [(24u64, 25u64), (40, 41), (55, 56), (22, 23)] {
        let sid = next_splat_id;
        next_splat_id += 1;
        polarity_boundary_ids.insert(source, sid);
        let owner_idx = source.saturating_sub(1) as usize;
        let mut payload = Vec::new();
        for &coord in &coords_4d[owner_idx] {
            payload.extend_from_slice(&coord.to_le_bytes());
        }
        let projection = extract_checkpoint_splat_projection(&ckpt, owner_idx);
        payload.extend_from_slice(&projection.polarity.to_le_bytes());
        payload.extend_from_slice(&0.0_f32.to_le_bytes());
        payload.extend_from_slice(&projection.polarity_softness.to_le_bytes());
        payload.extend_from_slice(&2.0_f32.to_le_bytes());
        rotor_payload(&projection.bridge_rotor, &mut payload);
        payload.extend_from_slice(
            &fnv1a_bytes(CANONICAL_LANDMARKS[owner_idx].name.as_bytes()).to_le_bytes(),
        );
        payload.extend_from_slice(
            &fnv1a_bytes(
                CANONICAL_LANDMARKS[target.saturating_sub(1) as usize]
                    .name
                    .as_bytes(),
            )
            .to_le_bytes(),
        );
        bundle_splats.push(BundleSplatRecord {
            splat_id: sid,
            owner_portolan_id: source,
            splat_type: BundleSplatType::PolarityBoundary,
            revision_id: 1,
            parent_revision_id: 0,
            scope: if source == 22 {
                ScopeLevel::Referee as u8
            } else {
                ScopeLevel::Player as u8
            },
            content_tag: [0; 4],
            creator: "t13-polarity-gate".into(),
            provenance: bundle_provenance(
                7,
                model_lineage.clone(),
                format!("checkpoint polarity gate:{}->{}", source, target),
            ),
            cascading_rings: [0; 6],
            payload,
        });
        polarity_boundary_count += 1;
        *per_portolan_splats.entry(source).or_default() += 1;
    }
    for record in &mut bundle_splats {
        if record.splat_type != BundleSplatType::Edge || record.payload.len() < 108 {
            continue;
        }
        let source = u64::from_le_bytes(record.payload[0..8].try_into().unwrap());
        if let Some(boundary_id) = polarity_boundary_ids.get(&source) {
            record.payload[83] = 1;
            record.payload[96..104].copy_from_slice(&boundary_id.to_le_bytes());
        }
    }

    // 4e. Affine frame handoffs keep cross-stratum coordinate changes explicit and bounded.
    for (source, target) in [(1u64, 25u64), (25, 41), (41, 56)] {
        let sid = next_splat_id;
        next_splat_id += 1;
        let source_idx = source.saturating_sub(1) as usize;
        let mut payload = Vec::new();
        for &coord in &coords_4d[source_idx] {
            payload.extend_from_slice(&coord.to_le_bytes());
        }
        let projection = extract_checkpoint_splat_projection(&ckpt, source_idx);
        for value in projection.affine_matrix {
            payload.extend_from_slice(&value.to_le_bytes());
        }
        for (i, value) in projection.affine_translation.into_iter().enumerate() {
            let frame_delta =
                (coords_4d[target.saturating_sub(1) as usize][i] - coords_4d[source_idx][i]) as f32;
            payload.extend_from_slice(&(frame_delta.clamp(-2.0, 2.0) + value).to_le_bytes());
        }
        payload.extend_from_slice(&8.0_f32.to_le_bytes());
        payload.extend_from_slice(
            &fnv1a_bytes(CANONICAL_LANDMARKS[source_idx].name.as_bytes()).to_le_bytes(),
        );
        payload.extend_from_slice(
            &fnv1a_bytes(
                CANONICAL_LANDMARKS[target.saturating_sub(1) as usize]
                    .name
                    .as_bytes(),
            )
            .to_le_bytes(),
        );
        bundle_splats.push(BundleSplatRecord {
            splat_id: sid,
            owner_portolan_id: source,
            splat_type: BundleSplatType::AffineBoundary,
            revision_id: 1,
            parent_revision_id: 0,
            scope: ScopeLevel::Player as u8,
            content_tag: [0; 4],
            creator: "t13-affine-bridge".into(),
            provenance: bundle_provenance(
                7,
                model_lineage.clone(),
                format!("checkpoint affine bridge:{}->{}", source, target),
            ),
            cascading_rings: [0; 6],
            payload,
        });
        affine_boundary_count += 1;
        *per_portolan_splats.entry(source).or_default() += 1;
    }

    // 4f. Ephemeral inference scopes make 3=ref isolation explicit at region boundaries.
    for lm_id in [22u64, 57] {
        let sid = next_splat_id;
        next_splat_id += 1;
        let mut payload = Vec::new();
        for &coord in &coords_4d[lm_id.saturating_sub(1) as usize] {
            payload.extend_from_slice(&coord.to_le_bytes());
        }
        payload.extend_from_slice(&2.5_f32.to_le_bytes());
        payload.push(ScopeLevel::Referee as u8);
        payload.push(ScopeLevel::Private as u8);
        payload.extend_from_slice(&region_ids[&lm_id].to_le_bytes());
        payload.extend_from_slice(&u64::MAX.to_le_bytes());
        bundle_splats.push(BundleSplatRecord {
            splat_id: sid,
            owner_portolan_id: lm_id,
            splat_type: BundleSplatType::InferenceScope,
            revision_id: 1,
            parent_revision_id: 0,
            scope: ScopeLevel::Referee as u8,
            content_tag: [0; 4],
            creator: "t13-inference-scope-shadow".into(),
            provenance: bundle_provenance(
                1,
                format!("scope-ref:portolan-{lm_id}"),
                "explicit scope shadow",
            ),
            cascading_rings: [0; 6],
            payload,
        });
        inference_scope_count += 1;
        *per_portolan_splats.entry(lm_id).or_default() += 1;
    }

    // 4g. Checkpoint-derived SSM velocity guides route wake/takeover without mutating metrics.
    for i in 0..63 {
        let lm = &CANONICAL_LANDMARKS[i];
        let sid = next_splat_id;
        next_splat_id += 1;
        let projection = extract_checkpoint_splat_projection(&ckpt, i);
        let mut payload = Vec::new();
        for &coord in &coords_4d[i] {
            payload.extend_from_slice(&coord.to_le_bytes());
        }
        for value in projection.velocity {
            payload.extend_from_slice(&value.to_le_bytes());
        }
        payload.extend_from_slice(&2.0_f32.to_le_bytes());
        payload.extend_from_slice(&projection.velocity_decay.to_le_bytes());
        bundle_splats.push(BundleSplatRecord {
            splat_id: sid,
            owner_portolan_id: lm.id,
            splat_type: BundleSplatType::Velocity,
            revision_id: 1,
            parent_revision_id: 0,
            scope: if lm.id == 22 || lm.id == 57 {
                ScopeLevel::Referee as u8
            } else {
                ScopeLevel::Player as u8
            },
            content_tag: [0; 4],
            creator: "t13-ssm-velocity-guide".into(),
            provenance: bundle_provenance(
                7,
                model_lineage.clone(),
                format!("checkpoint SSM velocity:{}", lm.name),
            ),
            cascading_rings: [0; 6],
            payload,
        });
        velocity_count += 1;
        *per_portolan_splats.entry(lm.id).or_default() += 1;
    }

    // 4h. Checkpoint attention asymmetry bends local navigation without mutating metrics.
    let warp_owner = 14u64;
    let sid = next_splat_id;
    next_splat_id += 1;
    let warp_projection =
        extract_checkpoint_splat_projection(&ckpt, warp_owner.saturating_sub(1) as usize);
    let mut payload = Vec::new();
    for &coord in &coords_4d[13] {
        payload.extend_from_slice(&coord.to_le_bytes());
    }
    for &v in &warp_projection.warp_deflection {
        payload.extend_from_slice(&v.to_le_bytes());
    }
    rotor_payload(&Rotor4D::IDENTITY, &mut payload);
    payload.extend_from_slice(&1.75_f32.to_le_bytes());
    payload.extend_from_slice(&0.25_f32.to_le_bytes());
    bundle_splats.push(BundleSplatRecord {
        splat_id: sid,
        owner_portolan_id: warp_owner,
        splat_type: BundleSplatType::Warp,
        revision_id: 1,
        parent_revision_id: 0,
        scope: ScopeLevel::Player as u8,
        content_tag: [0; 4],
        creator: "t13-warp-referent".into(),
        provenance: bundle_provenance(
            7,
            model_lineage.clone(),
            "checkpoint attention Q/K asymmetry",
        ),
        cascading_rings: [0; 6],
        payload,
    });
    warp_count += 1;
    *per_portolan_splats.entry(warp_owner).or_default() += 1;

    // 4i. Index existing portable GELE files as cold references attached to stable Portolans.
    let gele_dir = paged_bundle_dir
        .parent()
        .map(|parent| parent.join("gele_library"))
        .unwrap_or_else(|| paged_bundle_dir.join("gele_library"));
    if gele_dir.is_dir() {
        for entry in fs::read_dir(&gele_dir)
            .map_err(|error| format!("read GELE library {gele_dir:?} failed: {error}"))?
            .flatten()
            .filter(|entry| {
                entry
                    .path()
                    .extension()
                    .and_then(|extension| extension.to_str())
                    == Some("gele")
            })
        {
            let file = GeleFile::load_from_file(&entry.path())?;
            let owner_index = (fnv1a_bytes(file.profile.profile_id.as_bytes()) as usize) % 63;
            let owner = &CANONICAL_LANDMARKS[owner_index];
            let sid = next_splat_id;
            next_splat_id += 1;
            let (_, payload) = extract_gele_reference(&file, coords_4d[owner_index], 0.08, 2.5);
            bundle_splats.push(BundleSplatRecord {
                splat_id: sid,
                owner_portolan_id: owner.id,
                splat_type: BundleSplatType::GeleReference,
                revision_id: 1,
                parent_revision_id: 0,
                scope: file.profile.mode.max_scope() as u8,
                content_tag: [0; 4],
                creator: format!("gele-library:{}", file.author),
                provenance: bundle_provenance(
                    8,
                    entry.path().display().to_string(),
                    file.summary.clone(),
                ),
                cascading_rings: [0; 6],
                payload,
            });
            gele_reference_count += 1;
            *per_portolan_splats.entry(owner.id).or_default() += 1;
        }
    }

    // Flush & reopen LsmStore to verify durable WAL + SSTable persistence
    lsm.flush_cf(GraceColumnFamily::PortolanMaps)?;
    lsm.flush_cf(GraceColumnFamily::SplatsCanonical)?;
    lsm.flush_cf(GraceColumnFamily::Engrams)?;
    drop(lsm);
    let _reopened = LsmStore::open(lsm_dir.to_path_buf(), StorageConfig::default())?;

    // 5. Export GitHub-safe paged T13BNDL1 manifold bundle & verify round-trip closure
    let bundle = ManifoldBundle {
        format_version: 5,
        portolans: bundle_portolans,
        splats: bundle_splats,
    };
    let manifest = export_paged_manifold_bundle(paged_bundle_dir, &bundle, page_size_bytes)?;
    let restored = import_paged_manifold_bundle(paged_bundle_dir)?;
    if restored.portolans.len() != 63 || restored.splats.len() != bundle.splats.len() {
        return Err("Paged bundle round-trip count mismatch".into());
    }

    // Write human-readable atlas_index.json
    let mut index_json = String::new();
    index_json.push_str("{\n");
    index_json.push_str("  \"format\": \"T13GRACE_PORTOLAN_ATLAS_INDEX_V3\",\n");
    index_json.push_str("  \"grace_spec_version\": \"0.b.1\",\n");
    index_json.push_str(&format!("  \"portolans\": {},\n", bundle.portolans.len()));
    index_json.push_str(&format!("  \"anchor_splats\": {anchor_count},\n"));
    index_json.push_str(&format!("  \"metric_splats\": {metric_count},\n"));
    index_json.push_str(&format!("  \"void_splats\": {void_count},\n"));
    index_json.push_str(&format!("  \"semantic_splats\": {semantic_count},\n"));
    index_json.push_str(&format!("  \"edge_splats\": {edge_count},\n"));
    index_json.push_str(&format!(
        "  \"context_region_splats\": {context_region_count},\n"
    ));
    index_json.push_str(&format!(
        "  \"polarity_boundary_splats\": {polarity_boundary_count},\n"
    ));
    index_json.push_str(&format!(
        "  \"affine_boundary_splats\": {affine_boundary_count},\n"
    ));
    index_json.push_str(&format!(
        "  \"inference_scope_splats\": {inference_scope_count},\n"
    ));
    index_json.push_str(&format!("  \"warp_splats\": {warp_count},\n"));
    index_json.push_str(&format!("  \"velocity_splats\": {velocity_count},\n"));
    index_json.push_str(&format!(
        "  \"gele_reference_splats\": {gele_reference_count},\n"
    ));
    index_json.push_str(&format!("  \"total_splats\": {},\n", bundle.splats.len()));
    index_json.push_str("  \"landmarks\": [\n");
    for (i, lm) in CANONICAL_LANDMARKS.iter().enumerate() {
        let c = coords_4d[i];
        let sc = per_portolan_splats.get(&lm.id).copied().unwrap_or(0);
        let comma = if i + 1 < 63 { "," } else { "" };
        index_json.push_str(&format!(
            "    {{ \"id\": {}, \"stratum\": {}, \"name\": \"{}\", \"coords\": [{:.3}, {:.3}, {:.3}, {:.1}], \"splat_count\": {} }}{}\n",
            lm.id, lm.stratum, lm.name, c[0], c[1], c[2], c[3], sc, comma
        ));
    }
    index_json.push_str("  ]\n}\n");
    fs::write(paged_bundle_dir.join("atlas_index.json"), index_json)
        .map_err(|e| format!("write atlas_index.json failed: {e}"))?;
    let _ =
        edge_miner.export_token_priors_json(&paged_bundle_dir.join("atlas_edge_priors.json"), 8)?;

    Ok(AtlasBuildSummary {
        portolans: 63,
        anchor_splats: anchor_count,
        metric_splats: metric_count,
        void_splats: void_count,
        semantic_splats: semantic_count,
        edge_splats: edge_count,
        context_region_splats: context_region_count,
        polarity_boundary_splats: polarity_boundary_count,
        affine_boundary_splats: affine_boundary_count,
        inference_scope_splats: inference_scope_count,
        velocity_splats: velocity_count,
        warp_splats: warp_count,
        gele_reference_splats: gele_reference_count,
        total_splats: bundle.splats.len(),
        bundle_pages: manifest.page_count,
        bundle_total_bytes: manifest.total_bytes,
        bundle_crc32: manifest.payload_crc32,
        lsm_dir: lsm_dir.to_path_buf(),
        paged_atlas_dir: paged_bundle_dir.to_path_buf(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn builds_63_portolan_atlas_persists_lsm_and_paged_bundle() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("t13_atlas_build_{nonce}"));
        fs::create_dir_all(&root).unwrap();

        let curr = root.join("curr.jsonl");
        fs::write(
            &curr,
            "{\"id\":\"r1\",\"source\":\"docs/rules/Sway.md\",\"domain\":\"rules\",\"scope\":1,\"is_rule\":true,\"confidence\":0.95,\"text\":\"Sway balances Yin and Yang facets across T13 scenes.\"}\n\
             {\"id\":\"a1\",\"source\":\"docs/guides/GraceAIGuide.md\",\"domain\":\"architecture\",\"scope\":1,\"is_rule\":false,\"confidence\":0.85,\"text\":\"Portolan Atlas stores 6-ring cascading referent pyramids.\"}\n\
             {\"id\":\"c1\",\"source\":\"crates/t13-net/src/lib.rs\",\"domain\":\"codebase\",\"scope\":1,\"is_rule\":false,\"confidence\":0.80,\"text\":\"[T13Code: crates/t13-net/src/lib.rs] t13_net_snapshot_checksum computes FNV-1a.\"}\n",
        )
        .unwrap();

        let ckpt_dir = root.join("ckpt");
        GraceCheckpoint::deterministic_init(64, 4, 64, 2, 42)
            .save_paged_dir(&ckpt_dir, 4096, true)
            .unwrap();

        let lsm_dir = root.join("lsm");
        let paged_dir = root.join("atlas");
        let summary =
            build_full_portolan_atlas(&curr, &ckpt_dir, &lsm_dir, &paged_dir, 4096, 10).unwrap();

        assert_eq!(summary.portolans, 63);
        assert_eq!(summary.anchor_splats, 63);
        assert_eq!(summary.metric_splats, 63);
        assert_eq!(summary.void_splats, 5);
        assert_eq!(summary.semantic_splats, 3);
        assert!(summary.edge_splats > 0);
        assert_eq!(summary.context_region_splats, 63);
        assert_eq!(summary.polarity_boundary_splats, 4);
        assert_eq!(summary.affine_boundary_splats, 3);
        assert_eq!(summary.inference_scope_splats, 2);
        assert_eq!(summary.velocity_splats, 63);
        assert_eq!(summary.warp_splats, 1);
        assert!(paged_dir.join("atlas_index.json").is_file());
        assert!(paged_dir.join("atlas_edge_priors.json").is_file());
        assert!(paged_dir.join("manifest.t13bndl.json").is_file());
        let restored = import_paged_manifold_bundle(&paged_dir).unwrap();
        assert!(restored
            .splats
            .iter()
            .any(|s| s.splat_type == BundleSplatType::PolarityBoundary));
        assert!(restored
            .splats
            .iter()
            .any(|s| s.splat_type == BundleSplatType::Warp));

        let _ = fs::remove_dir_all(&root);
    }
}
