//! `t13-grace-coda`: Sovereign pure-Rust inference runtime for `T13-GRACE`.
//!
//! Loads CRC-32 verified `T13GRACE_CKPT_V1`/`V2` checkpoints trained offline via CUDA/PyTorch,
//! conditions forward steps on `PortolanSplatAtlas` Metric/Void splats with `scopes.json`
//! enforcement, executes reversible `Cl(4,0)` SoA layers, unwinds logits via an
//! $O(1)$-state Stage 2a SSM Unwinder with fail-closed `Nodens` loop detection,
//! provides `CliffordJepaPredictor` for embodied NPC/option/card-play ranking, and
//! enforces zero-trust verifiable networked AI offloading (`offload`).

pub mod atlas_loader;
pub mod bpe;
pub mod checkpoint;
pub mod engram_cache;
pub mod facet_jepa;
pub mod gele_file;
pub mod guides;
pub mod hybrid_executor;
pub mod jepa;
pub mod lobes;
pub mod mini_json;
pub mod offload;
pub mod splat_extract;
pub mod unwinder;
pub mod v09_runtime;

pub use atlas_loader::{
    estimate_query_pos_from_tokens, load_portolan_atlas_from_bundle_dir, retrieve_top_anchors,
};
pub use bpe::GraceBpeTokenizer;
pub use engram_cache::{
    gele_from_bytes, gele_from_hex, gele_to_bytes, gele_to_hex, pack_state_to_gele, CachedSsmState,
    EngramCacheKey, GraceProfileMode, GraceStateProfile, HyperGelePacket, SsmEngramCache,
    HYPER_GELE_MAGIC, HYPER_GELE_VERSION, STATE_MAGIC,
};
pub use facet_jepa::{
    encode_hashed_text, AnnexKnotAssessment, FacetAssessment, FacetJepaAssessor,
    DEFAULT_ANTI_FACETS, FACET_IS_YANG, FACET_NAMES, FJEP_MAGIC, FJEP_VERSION, ROLE_NAMES,
};
pub use gele_file::{GeleFile, GELE_FILE_MAGIC, GELE_FILE_VERSION};
pub use guides::{
    task_signature, GuideIndex, GuideKey, GuideTelemetry, GuideVerification, InferenceGuide,
};
pub use hybrid_executor::HybridCpuGpuInferenceExecutor;

pub use checkpoint::{
    GraceCheckpoint, CKPT_MAGIC, CKPT_V2_MAGIC, CKPT_V2_VERSION, CKPT_V3_MAGIC, CKPT_V3_VERSION,
    CKPT_V4_MAGIC, CKPT_V4_VERSION, CKPT_V5_MAGIC, CKPT_V5_VERSION, CKPT_V6_MAGIC, CKPT_V6_VERSION,
    CKPT_V7_MAGIC, CKPT_V7_VERSION, CKPT_VERSION, MICRO_EXPERT_MAGIC,
};
pub use jepa::{
    CliffordJepaPredictor, EmbodiedActionCandidate, EmbodiedSensorFrame, JepaCandidateOption,
    JepaDecisionGoal, JepaScoredOption, NpcActionDomain, SensorComputeTier,
};
pub use lobes::{BrainLobeRegistry, GraceLobeKind, LobeDescriptor, LobeMessage};
pub use offload::{
    execute_offload_job_on_worker, hash_ssm_state, verify_offload_receipt_with_spotcheck,
    ComputeNodeRole, OffloadExecutionReceipt, OffloadJobEnvelope, OffloadWorkerDescriptor,
    PeerTrustLedger, PeerTrustRecord, VerificationVerdict,
};
pub use splat_extract::{
    audit_checkpoint_splat_coverage, extract_checkpoint_splat_projection, extract_gele_reference,
    extract_model_stack_bridge, CheckpointSignalCoverage, CheckpointSignalStatus,
    CheckpointSplatProjection, ModelStackBridgeProjection,
};
pub use unwinder::{
    composite_manifold_energy, sparse_hd_upthink_expand, upthink_ssm_bank_step, AdaptiveLoopConfig,
    AdaptiveLoopPolicy, BranchCombineMode, ExpertPoolState, GenerationConstraints,
    GenerationResult, GraceInferenceEngine, IngestedPromptGele, MicroExpertGenome,
    NeverDeleteExpertPool, ParallelBranchSummary, ParallelPipelineOutcome, PortolanContextFrame,
    StepOutput, ThinkingEffort, ThoughtPattern, UnwindPipelineResult, UpthinkBracket,
    UpthinkDensity, WokenPortolan,
};
pub use v09_runtime::{
    apply_deterministic_anchor_mask, compute_expert_fingerprint_64d, rollback_and_perturb,
    should_bypass_deep_upthink, should_spawn_on_uncertainty, token_entropy_nats,
    trophic_resonance_softmax, DeterministicAnchorKind, ExpertGenomeSpec, MtmRollbackCheckpoint,
    NucleotideGene,
};
