//! `t13-grace-shadow`: Blue-Green CPU Shadow Brain, Anchor Validation Firewall,
//! asynchronous SLERP soft-merge (`gamma = 0.01`), swappable `BivectorDeltaPack`,
//! and deterministic `Xoshiro256**` Counterfactual Sleep Dreaming.

pub mod bicameral;
pub mod ecology_v0a;
pub mod firewall;
pub mod shadow;

pub use bicameral::{BicameralDecision, BicameralSleepGate, NightmareStallCoord};
pub use ecology_v0a::{
    pack_coresident_pods, pareto_efficiency_dominates, CliffordGrowthAction, CliffordGrowthGate,
    CoResidentPod, CompetingExpertEntry, ComputePlacement, EcologicalPressure, EcologyRegime,
    EcologyTournamentReport, EfficiencyEcologyArena, ExpertShapeSpec, ResourceCostVector,
    ShapeArchetype, WeightPrecision, DEFAULT_BUS_DIM, MIN_ALGEBRAIC_DIM,
};
pub use firewall::{
    AnchorTestCase, AnchorValidationFirewall, BivectorDeltaPack, FirewallVerdict,
    ShadowUpdatePayload,
};
pub use shadow::{
    DreamRecombination, LiveManifoldMerger, ShadowBrain, ShadowOptimizationEngine,
    Xoshiro256StarStar,
};
