//! `t13-grace-store`: 7-Column-Family RocksDB-class persistent storage engine,
//! NTFS-safe binary key encoding (zero `:`), content-addressed `.awb` cold vault,
//! atomic manifold bundles with transitive Portolan reference-closure checks,
//! and GitHub-safe paged artifact storage (`T13GRACE_PAGED_V1`) + preflight audit.

pub mod bundle;
pub mod crc32;
pub mod lsm;
pub mod paged;
pub mod subnet_pack;
pub mod vault;

pub use bundle::{
    decode_manifold_bundle_bytes, encode_manifold_bundle_bytes, export_manifold_bundle,
    export_paged_manifold_bundle, import_manifold_bundle, import_paged_manifold_bundle,
    validate_bundle_closure, BundlePortolanRecord, BundleProvenance, BundleSplatRecord,
    BundleSplatType, ManifoldBundle,
};
pub use crc32::crc32_ieee;
pub use lsm::{
    key_engram, key_portolan, key_shadow_page, key_splat, GraceColumnFamily, GraceStorageEngine,
    LsmStore, StorageConfig, WriteOp,
};
pub use paged::{
    audit_github_directory, read_paged_artifact, write_paged_artifact, GitHubAuditReport,
    PageEntry, PagedArtifactManifest, DEFAULT_PAGE_SIZE_BYTES, GITHUB_HARD_LIMIT_BYTES,
    GITHUB_WARN_LIMIT_BYTES, MAX_SAFE_PAGE_SIZE_BYTES, PAGED_FORMAT_ID,
};
pub use subnet_pack::{
    apply_xor_differential_mask, decode_aligned_subnet, encode_aligned_subnet,
    xor_differential_mask, AlignedSubnetPacket, SUBNET_PACK_MAGIC,
};
pub use vault::{AwbHeader, ColdVault};
