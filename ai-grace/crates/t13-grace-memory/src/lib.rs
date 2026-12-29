//! `t13-grace-memory`: Stacked 4D Portolan Atlas, 48-byte 6-ring
//! `CascadingReferentPyramid` (`1x64b, 2x32b, 4x16b, 8x8b, 16x4b, 32x2b`),
//! polymorphic `StructuralSplat`s (`0xA1` Semantic, `0x91` PureMetric, Anchor,
//! PendingAnchor, Boundary, Void, Velocity), `OmniVector256`, durable 4-CF/7-CF
//! persistence, `Krait` Familiarizer, and `Phasm` Verisimilitude.

pub mod familiarizer;
pub mod manifold;
pub mod persistence;
pub mod portolan_atlas;
pub mod splats;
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
pub use splats::{
    cosine_similarity_f32, evaluate_ephemeral_context_region, ContextRegionEval,
    PortolanSplatAtlas, SplatProvenance, StructuralSplat, StructuralSplatKind,
};
pub use verisimilitude::{
    AuthorityAtlas, FirstOccurrenceLedger, FirstOccurrenceRecord, GhostSplat, SourceTrustTier,
    VerisimilitudeMatrix,
};
