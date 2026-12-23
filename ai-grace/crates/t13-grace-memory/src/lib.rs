//! `t13-grace-memory`: Spatially addressable `OmniVector256` manifold with bitwise
//! Hamming sweeps, durable 4-column-family persistence, `Krait` Familiarizer
//! authoritative rulebook Engrams, and `Phasm` Ghost Splats / Verisimilitude.

pub mod familiarizer;
pub mod manifold;
pub mod persistence;
pub mod verisimilitude;

pub use familiarizer::{EngramRecord, FamiliarizerIndex};
pub use manifold::{
    ManifoldCartography, ManifoldStore, MvmEntryPacked, OmniVector256, PortolanAnchor,
};
pub use persistence::{ColumnFamily, LocalTieredStore, TieredMemoryPersistence};
pub use verisimilitude::{GhostSplat, SourceTrustTier, VerisimilitudeMatrix};
