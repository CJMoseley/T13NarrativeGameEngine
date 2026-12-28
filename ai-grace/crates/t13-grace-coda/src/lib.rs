//! `t13-grace-coda`: Sovereign pure-Rust inference runtime for `T13-Grace`.
//!
//! Loads CRC-32 verified `T13GRACE_CKPT_V1`/`V2` checkpoints trained offline via CUDA/PyTorch,
//! conditions forward steps on `PortolanSplatAtlas` Metric/Void splats with `scopes.json`
//! enforcement, executes reversible `Cl(4,0)` SoA layers, unwinds logits via an
//! $O(1)$-state Stage 2a SSM Unwinder with fail-closed `Nodens` loop detection,
//! and provides `CliffordJepaPredictor` for zero-generation option/card-play ranking.

pub mod checkpoint;
pub mod jepa;
pub mod unwinder;

pub use checkpoint::{GraceCheckpoint, CKPT_MAGIC, CKPT_V2_MAGIC, CKPT_V2_VERSION, CKPT_VERSION};
pub use jepa::{
    CliffordJepaPredictor, JepaCandidateOption, JepaDecisionGoal, JepaScoredOption,
};
pub use unwinder::{GenerationResult, GraceInferenceEngine, StepOutput};
