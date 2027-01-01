//! `t13-grace-memory`: Stacked 4D Portolan Atlas, 48-byte 6-ring
//! `CascadingReferentPyramid` (`1x64b, 2x32b, 4x16b, 8x8b, 16x4b, 32x2b`),
//! polymorphic `StructuralSplat`s (`0xA1` Semantic, `0x91` PureMetric, Anchor,
//! PendingAnchor, Boundary, Void, Velocity), `OmniVector256`, durable 4-CF/7-CF
//! persistence, `Krait` Familiarizer, and `Phasm` Verisimilitude.

pub mod familiarizer;
pub mod manifold;
pub mod persistence;
pub mod portolan_atlas;
pub mod scouts;
pub mod splat_streamer;
pub mod splats;
pub mod statistical_edges;
pub mod verisimilitude;

pub use familiarizer::{EngramRecord, FamiliarizerIndex};
pub use manifold::{
    ManifoldCartography, ManifoldStore, MvmEntryPacked, OmniVector256, PortolanAnchor,
};
pub use persistence::{ColumnFamily, LocalTieredStore, TieredMemoryPersistence};
pub use portolan_atlas::{
    compute_gravitational_centre, minkowski_distance_4d, CascadingReferentPyramid,
    PendingAnchorLifecycle, PendingAnchorSplat, PortolanChainAddress, PortolanFrameNode,
};
pub use scouts::{apply_coherence_ltd, LingeringScout, LingeringScoutPool, PlasticHebbianSlot};
pub use splat_streamer::{
    DemandPagedSplatStreamer, StreamedSplatTile, StreamerStats, ACTIVE_SPLAT_VEC_DIM,
    MAX_ACTIVE_PORTOLANS, MAX_STREAMED_SPLATS, PORTOLAN_SLOT_VEC_DIM,
};
pub use splats::{
    cosine_similarity_f32, decode_edge_splat_payload, decode_gele_reference_payload,
    decode_scoped_edge_splat_payload, encode_edge_splat_payload, encode_gele_reference_payload,
    encode_scoped_edge_splat_payload, evaluate_ephemeral_context_region, ClusterGranularity,
    ContextRegionEval, CrossModelBinding, EdgeDirectionality, EdgeRelationKind, EdgeThresholdMode,
    EdgeTransferDecision, PortolanPurpose, PortolanSplatAtlas, ScopedEdgeMetadata, SplatOriginKind,
    SplatProvenance, StructuralSplat, StructuralSplatKind,
};
pub use statistical_edges::{
    DocumentEdgeMiner, MinedEdgeSplat, DEFAULT_MARKOV_CAP, MAX_MARKOV_CAP,
};
pub use verisimilitude::{
    AuthorityAtlas, FirstOccurrenceLedger, FirstOccurrenceRecord, GhostSplat, SourceTrustTier,
    VerisimilitudeMatrix,
};
