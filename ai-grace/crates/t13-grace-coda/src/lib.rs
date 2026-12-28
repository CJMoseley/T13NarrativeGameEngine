//! `t13-grace-coda`: Sovereign pure-Rust inference runtime for `T13-GRACE`.
//!
//! Loads CRC-32 verified `T13GRACE_CKPT_V1`/`V2` checkpoints trained offline via CUDA/PyTorch,
//! conditions forward steps on `PortolanSplatAtlas` Metric/Void splats with `scopes.json`
//! enforcement, executes reversible `Cl(4,0)` SoA layers, unwinds logits via an
//! $O(1)$-state Stage 2a SSM Unwinder with fail-closed `Nodens` loop detection,
//! provides `CliffordJepaPredictor` for embodied NPC/option/card-play ranking, and
//! enforces zero-trust verifiable networked AI offloading (`offload`).

pub mod checkpoint;
pub mod engram_cache;
pub mod facet_jepa;
pub mod jepa;
pub mod offload;
pub mod unwinder;

pub use engram_cache::{CachedSsmState, EngramCacheKey, SsmEngramCache};
pub use facet_jepa::{
    encode_hashed_text, AnnexKnotAssessment, FacetAssessment, FacetJepaAssessor,
    DEFAULT_ANTI_FACETS, FACET_IS_YANG, FACET_NAMES, FJEP_MAGIC, FJEP_VERSION, ROLE_NAMES,
};

pub use checkpoint::{
    GraceCheckpoint, CKPT_MAGIC, CKPT_V2_MAGIC, CKPT_V2_VERSION, CKPT_V3_MAGIC, CKPT_V3_VERSION,
    CKPT_V4_MAGIC, CKPT_V4_VERSION, CKPT_V5_MAGIC, CKPT_V5_VERSION, CKPT_V6_MAGIC, CKPT_V6_VERSION,
    CKPT_VERSION,
};
pub use jepa::{
    CliffordJepaPredictor, EmbodiedActionCandidate, EmbodiedSensorFrame, JepaCandidateOption,
    JepaDecisionGoal, JepaScoredOption, NpcActionDomain, SensorComputeTier,
};
pub use offload::{
    execute_offload_job_on_worker, hash_ssm_state, verify_offload_receipt_with_spotcheck,
    ComputeNodeRole, OffloadExecutionReceipt, OffloadJobEnvelope, OffloadWorkerDescriptor,
    PeerTrustLedger, PeerTrustRecord, VerificationVerdict,
};
pub use unwinder::{GenerationResult, GraceInferenceEngine, StepOutput};
