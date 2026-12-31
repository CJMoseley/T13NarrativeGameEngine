//! `t13-grace-shadow`: Blue-Green CPU Shadow Brain, Anchor Validation Firewall,
//! asynchronous SLERP soft-merge (`gamma = 0.01`), swappable `BivectorDeltaPack`,
//! and deterministic `Xoshiro256**` Counterfactual Sleep Dreaming.

pub mod bicameral;
pub mod firewall;
pub mod shadow;

pub use bicameral::{BicameralDecision, BicameralSleepGate, NightmareStallCoord};
pub use firewall::{
    AnchorTestCase, AnchorValidationFirewall, BivectorDeltaPack, FirewallVerdict,
    ShadowUpdatePayload,
};
pub use shadow::{
    DreamRecombination, LiveManifoldMerger, ShadowBrain, ShadowOptimizationEngine,
    Xoshiro256StarStar,
};
