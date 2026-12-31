/**
 * wormhole_rules.js
 * Minimal game-specific rule layer for Wormhole Racers (Author 2.0 Game Package).
 * Heavy physics/ECS/audio/UI/AI/net live in `crates/t13-*`.
 * Status: Pre-playtest WIP (piloting functional, repair & gunner mini-games stubbed).
 */

export const DANGER_CLASSES = Object.freeze({
  STANDARD: 'standard',
  HAZARDOUS: 'hazardous',
  EXTREME: 'extreme',
});

/**
 * Determines whether a zero-shared-note Mode mismatch should eject the ship.
 * Standard raceways warn + apply drag/heat instead of instant ejection.
 */
export function canEjectOnModeMismatch({ dangerClass = 'standard', instability = 0, sharedNotes = 0, forceBreach = false } = {}) {
  if (forceBreach) return true;
  if (sharedNotes > 0) return false;
  return dangerClass === DANGER_CLASSES.EXTREME || Number(instability) >= 0.82;
}

export function computeHarmonicBoost(consonance = 1.0, onBeat = false) {
  const base = Math.max(0.5, Math.min(1.5, 0.75 + consonance * 0.5));
  return onBeat ? base * 1.25 : base;
}

export function computeLeaguePoints(placement = 1, finisherCount = 8) {
  if (placement < 1) return 0;
  return Math.max(0, (finisherCount + 1 - placement) * 3);
}

// WIP Mini-game stubs (not yet implemented/playtested)
export function createEngineerRepairStub() {
  return { status: 'wip_stub', minigame: 'engineer_repair', implemented: false };
}

export function createGunnerTargetingStub() {
  return { status: 'wip_stub', minigame: 'gunner_targeting', implemented: false };
}

/**
 * Canonical user-corrected 24-Facet <-> Cl(1,3) physical property correlations.
 * Overridable per game under T13's Optional Rule.
 */
export const CANONICAL_FACET_PHYSICS_MAP = Object.freeze({
  0:  { name: 'Awe',      tier: 'direct',     property: 'emission',              weight: 1.0 },
  1:  { name: 'Burden',   tier: 'contextual', property: 'material_load',         weight: 0.5 },
  2:  { name: 'Craft',    tier: 'contextual', property: 'guided_adaptation',     weight: 0.6 },
  3:  { name: 'Dominion', tier: 'direct',     property: 'spatial_volume_set',    weight: 1.0 },
  4:  { name: 'Enigma',   tier: 'direct',     property: 'information_deficit',   weight: 1.0 },
  5:  { name: 'Fury',     tier: 'direct',     property: 'noise_perturbation',    weight: 1.0 },
  6:  { name: 'Gossamer', tier: 'direct',     property: 'force',                 weight: 1.0 },
  7:  { name: 'Heresy',   tier: 'direct',     property: 'information_anomaly',   weight: 1.0 },
  8:  { name: 'Inertia',  tier: 'direct',     property: 'inertial_mass',         weight: 1.0 },
  9:  { name: 'Jeer',     tier: 'direct',     property: 'reflection',            weight: 1.0 },
  10: { name: 'Key',      tier: 'direct',     property: 'information_clarity',   weight: 1.0 },
  11: { name: 'Liberty',  tier: 'direct',     property: 'degrees_of_freedom',    weight: 1.0 },
  12: { name: 'Miasma',   tier: 'direct',     property: 'entropy_decay',         weight: 1.0 },
  13: { name: 'Nature',   tier: 'contextual', property: 'unguided_evolution',    weight: 0.5 },
  14: { name: 'Orthodox', tier: 'direct',     property: 'information_fidelity',  weight: 1.0 },
  15: { name: 'Phoenix',  tier: 'direct',     property: 'heat_consumption',      weight: 1.0 },
  16: { name: 'Quiet',    tier: 'direct',     property: 'noise_suppression',     weight: 1.0 },
  17: { name: 'Rook',     tier: 'direct',     property: 'structural_resilience', weight: 1.0 },
  18: { name: 'Sin',      tier: 'direct',     property: 'matter',                weight: 1.0 },
  19: { name: 'Trial',    tier: 'contextual', property: 'applied_stress',        weight: 0.8 },
  20: { name: 'Virtue',   tier: 'direct',     property: 'energy',                weight: 1.0 },
  21: { name: 'Wyrd',     tier: 'direct',     property: 'axiomatic_invariant',   weight: 1.0 },
  22: { name: 'Yonder',   tier: 'direct',     property: 'spatial_distance',      weight: 1.0 },
  23: { name: 'Zeal',     tier: 'direct',     property: 'acceleration',          weight: 1.0 },
});

export function evaluateCl13CorridorField({
  chiEnv = 0.05,
  rhoOverlap = 1.2,
  dR = 0.85,
  dPerp = 1.075,
  b0Ratio = 0.4,
  noisePerturbation = 0.65,
  omegaC1 = 0.5,
  omegaC2 = 1.5,
  thermalFlux = 0.35,
  entropyRate = 0.25,
  informationClarity = 0.65,
  emissionFlux = 0.60,
  reflectionAlbedo = 0.70,
  canonicalFidelity = 0.60,
  energyDensity = 0.85,
  matterDensity = 0.15,
  temporalDeltaS = 0,
  branchId = 0,
  eta = 0.5,
  dEffBase = 3.0,
} = {}) {
  const chi = Math.max(1e-12, chiEnv);
  const nuQumond = 0.5 + Math.sqrt(0.25 + 1.0 / chi);
  const dbiCs2 = Math.max(0, Math.min(1, 1 - b0Ratio * b0Ratio));
  const dEff = Math.max(2, Math.min(16, dEffBase - eta * Math.log(1 + Math.max(0, rhoOverlap))));
  const vortexRegime = noisePerturbation >= omegaC2 ? 2 : (noisePerturbation >= omegaC1 ? 1 : 0);
  const throatTraversable = chi < 1.0 && rhoOverlap > 0.25 && dbiCs2 > 0.05 && vortexRegime < 2;
  const ctcParadoxAvoided = temporalDeltaS < 0;
  return {
    chiEnv: chi,
    nuQumond,
    dEff,
    dR,
    dPerp,
    dbiCs2,
    noisePerturbation,
    thermalFlux,
    entropyRate,
    informationClarity,
    emissionFlux,
    reflectionAlbedo,
    canonicalFidelity,
    energyDensity,
    matterDensity,
    rhoOverlap,
    vortexRegime,
    throatTraversable,
    ctcParadoxAvoided,
    targetBranchId: ctcParadoxAvoided ? branchId + 1 : branchId,
  };
}

export function evaluateFacetAgainstCl13({ facetId = 0, baseDifficulty = 10, actorBoon = 10, field = evaluateCl13CorridorField() } = {}) {
  const binding = CANONICAL_FACET_PHYSICS_MAP[facetId] || CANONICAL_FACET_PHYSICS_MAP[0];
  let raw = 0;
  if (binding.tier !== 'none') {
    switch (binding.property) {
      case 'inertial_mass': raw = 0.4; break;
      case 'acceleration': raw = field.dbiCs2 * 2 - 1; break;
      case 'force': raw = (Math.min(10, field.nuQumond) - 1) * 0.25; break;
      case 'material_load': raw = (1 - field.dbiCs2) * 2; break;
      case 'noise_perturbation': raw = field.noisePerturbation - 0.5; break;
      case 'noise_suppression': raw = 0.5 - field.noisePerturbation; break;
      case 'heat_consumption': raw = field.thermalFlux - 0.25; break;
      case 'entropy_decay': raw = field.entropyRate - 0.15; break;
      case 'spatial_volume_set': raw = (field.dEff - 3) * 0.5; break;
      case 'spatial_distance': raw = (field.dPerp - field.dR) * 2; break;
      case 'information_clarity': raw = (field.informationClarity - 0.5) * 2; break;
      case 'information_deficit': raw = (0.5 - field.informationClarity) * 2; break;
      case 'axiomatic_invariant': raw = 1 - Math.min(1, Math.abs(field.dEff - 3)); break;
      case 'degrees_of_freedom': raw = field.rhoOverlap * 0.5; break;
      case 'structural_resilience': raw = field.dbiCs2 * 2 - 1; break;
      case 'applied_stress': raw = (field.noisePerturbation + field.thermalFlux) * 0.5; break;
      case 'unguided_evolution': raw = field.entropyRate * 0.5; break;
      case 'guided_adaptation': raw = field.informationClarity * 0.5; break;
      case 'emission': raw = field.emissionFlux - 0.3; break;
      case 'reflection': raw = field.reflectionAlbedo - 0.3; break;
      case 'information_fidelity': raw = (field.canonicalFidelity - 0.5) * 2; break;
      case 'information_anomaly': raw = (0.5 - field.canonicalFidelity) * 2; break;
      case 'energy': raw = field.energyDensity - 0.5; break;
      case 'matter': raw = field.matterDensity - 0.5; break;
      default: raw = 0;
    }
  }
  const boonModifier = binding.tier === 'none' ? 0 : raw * binding.weight;
  const effectiveDifficulty = Math.max(1, baseDifficulty - boonModifier * 0.5);
  return { facetId, property: binding.property, tier: binding.tier, boonModifier, effectiveDifficulty, expectedMargin: actorBoon + boonModifier - effectiveDifficulty };
}
