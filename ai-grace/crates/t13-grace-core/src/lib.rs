//! `t13-grace-core`: Memory-bounded 64 KiB `FibrePage` layouts, `GelePacket`,
//! `PCodeHeader`, DNGE Dual-Mode latency governor, `UTID` Universal Tokenizer
//! mapping, and canonical T13 `scopes.json` / terminology guards.

pub mod content_tag;
pub mod dnge;
pub mod fibre;
pub mod scopes;
pub mod utid;

pub use content_tag::{
    audit_output_against_tag, decode_html_xml_entities, strip_to_basic_plain_text,
    ContentTagAuditVerdict, SplatContentTag, SplatEncoding, SplatFileType, SplatLanguage,
    CONTENT_TAG_FEATURE_DIM, NUM_ENCODINGS, NUM_FILE_TYPES, NUM_LANGUAGES,
};
pub use dnge::{stdp_delta, ExecutionMode, HomeostaticGovernor, PrecisionTier, SliceCrossoverMeta};
pub use fibre::{
    FibreExecutionLifecycle, FibrePage, FibreStateMachine, GelePacket, ModalState,
    PCodeAttractionResolver, PCodeHeader, TileBlock, LOCAL_CTX_SLOTS, PAGE_SIZE_BYTES,
    SSM_STATE_DIM, TILE_DIM, TILE_ELEMENTS,
};
pub use scopes::{
    redact_for_scope, validate_diegetic_text, validate_t13_terminology, ScopeLevel, ScopedItem,
};
pub use utid::{ModelVocabMap, UniversalLexicon, Utid};
