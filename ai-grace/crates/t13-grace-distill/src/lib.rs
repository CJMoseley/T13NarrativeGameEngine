//! `t13-grace-distill`: Offline-only bounded-memory streaming GGUF/Safetensors
//! reader, native Ollama store resolver, local `llama.cpp` server teacher cache,
//! T13 curriculum builder, Stage 1 warm-start, progressive Gemma 4 -> `T13-Grace`
//! KL distillation harness, and `T13GRACE_CKPT_V1` verifier.

pub mod atlas_builder;
pub mod curriculum;
pub mod curriculum_v0a3;
pub mod distill;
pub mod gguf;
pub mod llamacpp_teacher;
pub mod ollama_store;
pub mod ollama_teacher;
pub mod safetensors;
pub mod stage1_warmstart;
pub mod telemetry_viewer;
pub mod v09_rust_trainer;

pub use atlas_builder::{build_full_portolan_atlas, AtlasBuildSummary};
pub use curriculum::{build_t13_curriculum, CurriculumSummary};
pub use distill::{
    kl_divergence, softmax, DistillationReport, DistillationStage, MockGemmaTeacher,
    SsmDistillStudent, TeacherLogitProvider,
};
pub use gguf::{dequantize_panel_sample, ggml_type_name, GgufHeader, GgufTensorInfo};
pub use llamacpp_teacher::{
    parse_completion_top_logprobs, parse_embedding_response, parse_tokenize_response,
    run_llamacpp_teacher_cache, LlamaCppDistillReport, LlamaCppHttpClient,
};
pub use ollama_store::{discover_ollama_models, resolve_gemma4_model, OllamaModelEntry, VramTier};
pub use ollama_teacher::{run_stage2a_pipeline, OllamaHttpClient, Stage2aRunReport};
pub use safetensors::{SafetensorsHeader, SafetensorsTensorInfo};
pub use stage1_warmstart::{run_stage1_warmstart, Stage1Summary};
pub use telemetry_viewer::{
    start_live_viewer_server, ExpertVisualRecord, LiveTelemetrySnapshot,
};
pub use v09_rust_trainer::{
    build_masked_sample, evaluate_pure_rust_v09_generation, evict_ollama_models, load_v09_corpus,
    run_v09_rust_selftest, train_pure_rust_v09, ActiveSplatSpatioTemporalSsm, ArtifactGuardTable,
    CausalAttnSplatBranch, ConvSplatRotorBranch, IsolatedSample, MetaMetaAttention, PriorTable,
    PureRustGraceV09Model, RevAttnSplatRotorLayer, V09Corpus, V09RustTrainConfig, IGNORE_TARGET,
};
