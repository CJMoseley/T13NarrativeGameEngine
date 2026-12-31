//! `t13-grace-kernels`: Compute side of the `SPEC_15` Vector Duality ("HIVE Vectors")
//! plus the `SPEC_16` Universal Vector Translator (UVT) bridging dense latents,
//! Structure-of-Arrays `[16][C]` `Cl(4,0)` compute banks, and stacked 4D Portolan polar memory.

pub mod clifford_soa;
pub mod gpu_hybrid;
pub mod kan_nano;
pub mod reversible_backprop;
pub mod uvt;

pub use clifford_soa::{
    entropy_gated_clifford_attention, silu, CliffordBankSoA, GRADE_RANGES,
};
pub use gpu_hybrid::{
    apply_rust_host_safety, assert_host_memory_safe, query_host_memory_gb, HostMemoryStatus,
    HybridComputeBackend,
};
pub use kan_nano::{
    DirectorDecision, InvertedNanoExpertRouter, KanSplineStripe, KraitDirector,
    NanoExpertOutput, NodensStandingWaveDetector,
};
pub use reversible_backprop::{
    LinearSiLULinear, ReversibleRotorLayer, StackedSixRotorBackbone,
};
pub use uvt::{
    portolan_polar_to_vector4, project_to_portolan_polar, CanonicalPortolanProjector,
    ProjectionProfile,
};
