/**
 * Stage 14: Deep Engineering and Tech Tree System
 *
 * Implements:
 * 1. M:N / NNN:NNN component efficiency ratios, per-tick thermal/harmonic burnout checks,
 *    canonical T13 Wound/Freshness partial degradation states (never hp),
 *    and Salvage vs Factory reliability profiles.
 * 2. All 8 canonical fuels and 6 power-plant architectures with explicit
 *    Plasma-to-Electrical conversion bottlenecks and conduit load balancing.
 * 3. Discovery-based Fog-of-War Tech Tree (salvage, observation, experimental tuning)
 *    and species-styled interactive repair & tuning minigame controllers.
 */

export const WOUND_FRESHNESS_STATES = Object.freeze([
  'FRESH',
  'SCUFFED',
  'WOUNDED',
  'SEVERELY_WOUNDED',
  'CRITICAL',
  'BURNED_OUT',
]);

export const RELIABILITY_PROFILES = Object.freeze({
  FACTORY: Object.freeze({
    id: 'FACTORY',
    label: 'Factory Spec',
    thermalTolerance: 1.0,
    harmonicTolerance: 1.0,
    variance: 0.04,
    degradationRate: 1.0,
    overclockCeiling: 1.15,
  }),
  SALVAGE: Object.freeze({
    id: 'SALVAGE',
    label: 'Salvage / Jury-Rigged',
    thermalTolerance: 0.82,
    harmonicTolerance: 0.78,
    variance: 0.18,
    degradationRate: 1.35,
    overclockCeiling: 1.3,
  }),
});

export const CANONICAL_FUELS = Object.freeze({
  'Sugars/Proteins': Object.freeze({
    id: 'Sugars/Proteins',
    tier: 1,
    energyDensity: 18,
    thermalLoad: 0.15,
    harmonicNoise: 0.05,
    volatility: 0.05,
  }),
  'Long-Chain Hydrocarbons': Object.freeze({
    id: 'Long-Chain Hydrocarbons',
    tier: 1,
    energyDensity: 34,
    thermalLoad: 0.32,
    harmonicNoise: 0.1,
    volatility: 0.12,
  }),
  Methane: Object.freeze({
    id: 'Methane',
    tier: 2,
    energyDensity: 46,
    thermalLoad: 0.28,
    harmonicNoise: 0.14,
    volatility: 0.18,
  }),
  Fissile: Object.freeze({
    id: 'Fissile',
    tier: 3,
    energyDensity: 85,
    thermalLoad: 0.55,
    harmonicNoise: 0.25,
    volatility: 0.3,
  }),
  Fusion: Object.freeze({
    id: 'Fusion',
    tier: 4,
    energyDensity: 140,
    thermalLoad: 0.72,
    harmonicNoise: 0.42,
    volatility: 0.38,
  }),
  'Dark Matter': Object.freeze({
    id: 'Dark Matter',
    tier: 5,
    energyDensity: 210,
    thermalLoad: 0.35,
    harmonicNoise: 0.78,
    volatility: 0.55,
  }),
  'Zero-Point': Object.freeze({
    id: 'Zero-Point',
    tier: 6,
    energyDensity: 310,
    thermalLoad: 0.48,
    harmonicNoise: 0.88,
    volatility: 0.68,
  }),
  Protomatter: Object.freeze({
    id: 'Protomatter',
    tier: 7,
    energyDensity: 450,
    thermalLoad: 0.92,
    harmonicNoise: 0.95,
    volatility: 0.9,
  }),
});

export const POWER_PLANT_ARCHITECTURES = Object.freeze({
  BIO_METABOLIC_REACTOR: Object.freeze({
    id: 'BIO_METABOLIC_REACTOR',
    name: 'Bio-Metabolic Reactor',
    compatibleFuels: ['Sugars/Proteins'],
    baseRatio: '12:18',
    plasmaGenerationCap: 40,
    plasmaToElectricalCap: 32,
    conversionEfficiency: 0.8,
    thermalRejectionRate: 0.45,
  }),
  COMBUSTION_TURBINE: Object.freeze({
    id: 'COMBUSTION_TURBINE',
    name: 'Combustion Turbine',
    compatibleFuels: ['Long-Chain Hydrocarbons', 'Methane'],
    baseRatio: '25:40',
    plasmaGenerationCap: 85,
    plasmaToElectricalCap: 64,
    conversionEfficiency: 0.75,
    thermalRejectionRate: 0.55,
  }),
  FISSION_CORE: Object.freeze({
    id: 'FISSION_CORE',
    name: 'Fission Core',
    compatibleFuels: ['Fissile'],
    baseRatio: '60:110',
    plasmaGenerationCap: 160,
    plasmaToElectricalCap: 120,
    conversionEfficiency: 0.75,
    thermalRejectionRate: 0.65,
  }),
  TOKAMAK_FUSION: Object.freeze({
    id: 'TOKAMAK_FUSION',
    name: 'Tokamak Fusion Plant',
    compatibleFuels: ['Fusion', 'Methane'],
    baseRatio: '100:210',
    plasmaGenerationCap: 280,
    plasmaToElectricalCap: 210,
    conversionEfficiency: 0.75,
    thermalRejectionRate: 0.78,
  }),
  SINGULARITY_TAP: Object.freeze({
    id: 'SINGULARITY_TAP',
    name: 'Singularity Tap',
    compatibleFuels: ['Dark Matter', 'Zero-Point'],
    baseRatio: '150:360',
    plasmaGenerationCap: 460,
    plasmaToElectricalCap: 320,
    conversionEfficiency: 0.7,
    thermalRejectionRate: 0.7,
  }),
  PROTOMATTER_CONVERTER: Object.freeze({
    id: 'PROTOMATTER_CONVERTER',
    name: 'Protomatter Converter',
    compatibleFuels: ['Protomatter', 'Zero-Point', 'Dark Matter'],
    baseRatio: '200:540',
    plasmaGenerationCap: 700,
    plasmaToElectricalCap: 400,
    conversionEfficiency: 0.64,
    thermalRejectionRate: 0.85,
  }),
});

const DEGRADATION_MULTIPLIER = Object.freeze({
  FRESH: 1.0,
  SCUFFED: 0.92,
  WOUNDED: 0.78,
  SEVERELY_WOUNDED: 0.58,
  CRITICAL: 0.35,
  BURNED_OUT: 0.0,
});

/**
 * Parse an M:N or NNN:NNN efficiency ratio string or object.
 * @param {string|{input:number,output:number}} ratio
 * @returns {{input:number, output:number, ratioString:string, nominalEfficiency:number}}
 */
export function parseEfficiencyRatio(ratio) {
  let input = 1;
  let output = 1;
  if (typeof ratio === 'string') {
    const match = ratio.trim().match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
    if (!match) {
      throw new Error(`Invalid M:N efficiency ratio: "${ratio}"`);
    }
    input = Number(match[1]);
    output = Number(match[2]);
  } else if (ratio && typeof ratio === 'object') {
    input = Number(ratio.input);
    output = Number(ratio.output);
  } else {
    throw new Error('Efficiency ratio must be a "M:N" string or { input, output } object');
  }
  if (!Number.isFinite(input) || !Number.isFinite(output) || input <= 0 || output < 0) {
    throw new Error(`Invalid numeric values in efficiency ratio: ${input}:${output}`);
  }
  return {
    input,
    output,
    ratioString: `${input}:${output}`,
    nominalEfficiency: output / input,
  };
}

/**
 * Create a component with M:N efficiency ratio, canonical T13 Wound/Freshness state,
 * and Salvage vs Factory reliability profile.
 */
export function createEngineeringComponent({
  id,
  name,
  efficiencyRatio = '10:12',
  reliability = 'FACTORY',
  woundState = 'FRESH',
  thermalThreshold = 100,
  harmonicThreshold = 100,
} = {}) {
  const parsed = parseEfficiencyRatio(efficiencyRatio);
  const profile = RELIABILITY_PROFILES[reliability] || RELIABILITY_PROFILES.FACTORY;
  if (!WOUND_FRESHNESS_STATES.includes(woundState)) {
    throw new Error(`Invalid T13 Wound/Freshness state: ${woundState}`);
  }
  return {
    id: id || `comp_${Math.random().toString(36).slice(2, 8)}`,
    name: name || 'Unnamed Component',
    efficiencyRatio: parsed.ratioString,
    inputLoad: parsed.input,
    outputYield: parsed.output,
    nominalEfficiency: parsed.nominalEfficiency,
    reliability: profile.id,
    woundState,
    thermalAccumulation: 0,
    harmonicAccumulation: 0,
    thermalThreshold: thermalThreshold * profile.thermalTolerance,
    harmonicThreshold: harmonicThreshold * profile.harmonicTolerance,
    wearProgress: 0,
    burnedOut: woundState === 'BURNED_OUT',
  };
}

/**
 * Compute effective M:N output accounting for Wound/Freshness state and reliability.
 */
export function getEffectiveComponentOutput(component, loadFactor = 1.0) {
  const degMult = DEGRADATION_MULTIPLIER[component.woundState] ?? 0;
  const clampedLoad = Math.max(0, loadFactor);
  const effectiveOutput = component.outputYield * degMult * clampedLoad;
  return {
    inputDraw: component.inputLoad * clampedLoad,
    effectiveOutput,
    effectiveRatio: `${(component.inputLoad * clampedLoad).toFixed(1)}:${effectiveOutput.toFixed(1)}`,
    degradationMultiplier: degMult,
    woundState: component.woundState,
  };
}

/**
 * Per-tick thermal and harmonic burnout check + partial degradation stepping.
 */
export function tickComponentBurnout(component, {
  dt = 1,
  thermalDelta = 0,
  harmonicDelta = 0,
  coolingRate = 4,
  dampingRate = 4,
} = {}) {
  if (component.woundState === 'BURNED_OUT') {
    component.burnedOut = true;
    return { burnedOut: true, woundState: 'BURNED_OUT', reason: 'ALREADY_BURNED_OUT' };
  }

  const profile = RELIABILITY_PROFILES[component.reliability] || RELIABILITY_PROFILES.FACTORY;
  component.thermalAccumulation = Math.max(
    0,
    component.thermalAccumulation + (thermalDelta - coolingRate) * dt
  );
  component.harmonicAccumulation = Math.max(
    0,
    component.harmonicAccumulation + (harmonicDelta - dampingRate) * dt
  );

  const thermalRatio = component.thermalAccumulation / component.thermalThreshold;
  const harmonicRatio = component.harmonicAccumulation / component.harmonicThreshold;

  let reason = null;
  if (thermalRatio >= 1.0) {
    reason = 'THERMAL_BURNOUT';
  } else if (harmonicRatio >= 1.0) {
    reason = 'HARMONIC_BURNOUT';
  }

  if (reason) {
    component.woundState = 'BURNED_OUT';
    component.burnedOut = true;
    return {
      burnedOut: true,
      woundState: component.woundState,
      reason,
      thermalRatio,
      harmonicRatio,
    };
  }

  // Partial degradation when stressed above 65% of either threshold
  const stress = Math.max(thermalRatio, harmonicRatio);
  if (stress > 0.65) {
    component.wearProgress += (stress - 0.65) * 0.5 * profile.degradationRate * dt;
    while (component.wearProgress >= 1.0) {
      component.wearProgress -= 1.0;
      const idx = WOUND_FRESHNESS_STATES.indexOf(component.woundState);
      if (idx >= 0 && idx < WOUND_FRESHNESS_STATES.length - 1) {
        component.woundState = WOUND_FRESHNESS_STATES[idx + 1];
      }
    }
  }

  component.burnedOut = component.woundState === 'BURNED_OUT';
  return {
    burnedOut: component.burnedOut,
    woundState: component.woundState,
    reason: null,
    thermalRatio,
    harmonicRatio,
  };
}

/**
 * Simulate power-plant output with explicit Plasma-to-Electrical conversion bottleneck
 * and conduit load balancing.
 */
export function evaluatePowerPlantAndConduits({
  architectureId,
  fuelId,
  throttle = 1.0,
  conduits = [],
  demands = {},
} = {}) {
  const arch = POWER_PLANT_ARCHITECTURES[architectureId];
  if (!arch) throw new Error(`Unknown power-plant architecture: ${architectureId}`);
  const fuel = CANONICAL_FUELS[fuelId];
  if (!fuel) throw new Error(`Unknown canonical fuel: ${fuelId}`);
  if (!arch.compatibleFuels.includes(fuelId)) {
    throw new Error(`Fuel "${fuelId}" is incompatible with architecture "${architectureId}"`);
  }

  const ratio = parseEfficiencyRatio(arch.baseRatio);
  const clampedThrottle = Math.max(0, Math.min(1.5, throttle));
  const rawPlasma = Math.min(
    arch.plasmaGenerationCap,
    ratio.output * (fuel.energyDensity / 100) * clampedThrottle
  );

  // Explicit Plasma-to-Electrical conversion bottleneck
  const idealElectrical = rawPlasma * arch.conversionEfficiency;
  const electricalOutput = Math.min(arch.plasmaToElectricalCap, idealElectrical);
  const bottlenecked = idealElectrical > arch.plasmaToElectricalCap;
  const wasteHeat = (rawPlasma - electricalOutput) * (1 - arch.thermalRejectionRate * 0.5);

  // Conduit load balancing
  const totalDemand = conduits.reduce((sum, c) => sum + Math.max(0, demands[c.id] ?? 0), 0);
  const scale = totalDemand > 0 ? Math.min(1, electricalOutput / totalDemand) : 1;

  const allocations = {};
  for (const conduit of conduits) {
    const requested = Math.max(0, demands[conduit.id] ?? 0);
    const scaled = requested * scale;
    const cap = conduit.maxCapacity ?? Infinity;
    const delivered = Math.min(cap, scaled);
    allocations[conduit.id] = {
      requested,
      delivered,
      conduitCapped: scaled > cap,
      utilization: cap > 0 && Number.isFinite(cap) ? delivered / cap : 0,
    };
  }

  return {
    architectureId,
    fuelId,
    rawPlasma,
    electricalOutput,
    bottlenecked,
    bottleneckCap: arch.plasmaToElectricalCap,
    wasteHeat,
    totalDemand,
    supplyRatio: scale,
    allocations,
  };
}

/**
 * Discovery-based Fog-of-War Tech Tree.
 */
export function createFogOfWarTechTree(initialNodes = []) {
  const nodes = new Map();
  for (const node of initialNodes) {
    nodes.set(node.id, {
      id: node.id,
      name: node.name,
      tier: node.tier ?? 1,
      prerequisites: [...(node.prerequisites || [])],
      discoveryMethods: [...(node.discoveryMethods || ['salvage', 'observation', 'experimental_tuning'])],
      state: node.state || 'UNKNOWN', // UNKNOWN | DISCOVERED | UNLOCKED
      discoveredBy: node.discoveredBy || null,
    });
  }

  return {
    discoverNode(nodeId, method) {
      const node = nodes.get(nodeId);
      if (!node) throw new Error(`Unknown tech node: ${nodeId}`);
      if (!node.discoveryMethods.includes(method)) {
        return { ok: false, reason: 'INVALID_DISCOVERY_METHOD', state: node.state };
      }
      if (node.state === 'UNKNOWN') {
        node.state = 'DISCOVERED';
        node.discoveredBy = method;
      }
      return { ok: true, state: node.state, discoveredBy: node.discoveredBy };
    },

    unlockNode(nodeId) {
      const node = nodes.get(nodeId);
      if (!node) throw new Error(`Unknown tech node: ${nodeId}`);
      if (node.state === 'UNKNOWN') {
        return { ok: false, reason: 'FOG_OF_WAR_LOCKED', state: node.state };
      }
      for (const preId of node.prerequisites) {
        const pre = nodes.get(preId);
        if (!pre || pre.state !== 'UNLOCKED') {
          return { ok: false, reason: 'MISSING_PREREQUISITE', missing: preId };
        }
      }
      node.state = 'UNLOCKED';
      return { ok: true, state: node.state };
    },

    getVisibleTechTree() {
      return Array.from(nodes.values())
        .filter((n) => n.state !== 'UNKNOWN')
        .map((n) => ({ ...n }));
    },

    getNodeState(nodeId) {
      return nodes.get(nodeId)?.state ?? null;
    },
  };
}

const SPECIES_MINIGAME_STYLES = Object.freeze({
  HUMAN: { mechanic: 'TORQUE_CALIBRATION', tolerance: 0.15, stepsRequired: 2 },
  KRELL: { mechanic: 'THERMAL_BLEED', tolerance: 0.12, stepsRequired: 3 },
  VEXARI: { mechanic: 'HARMONIC_PHASE', tolerance: 0.1, stepsRequired: 3 },
  SILICATE: { mechanic: 'CRYSTAL_RESONANCE', tolerance: 0.08, stepsRequired: 2 },
  MYCELIAL: { mechanic: 'SPORE_GRAFTING', tolerance: 0.18, stepsRequired: 2 },
});

/**
 * Species-styled interactive repair & tuning minigame controller.
 */
export function createRepairTuningMinigame(speciesId, component) {
  const style = SPECIES_MINIGAME_STYLES[speciesId] || SPECIES_MINIGAME_STYLES.HUMAN;
  let progress = 0;
  let targetPhase = 0.5;

  return {
    speciesId,
    mechanic: style.mechanic,
    getProgress: () => progress,
    getTargetPhase: () => targetPhase,

    attemptRepair(inputValue) {
      const delta = Math.abs(inputValue - targetPhase);
      if (delta <= style.tolerance) {
        progress += 1;
        targetPhase = Number(((targetPhase + 0.27) % 1).toFixed(2));
        if (progress >= style.stepsRequired) {
          const idx = WOUND_FRESHNESS_STATES.indexOf(component.woundState);
          if (idx > 0) {
            component.woundState = WOUND_FRESHNESS_STATES[idx - 1];
            component.burnedOut = component.woundState === 'BURNED_OUT';
          }
          progress = 0;
          return { hit: true, completed: true, woundState: component.woundState };
        }
        return { hit: true, completed: false, progress };
      }
      return { hit: false, completed: false, progress };
    },

    attemptTune(boostOutputDelta = 1) {
      const newOutput = component.outputYield + boostOutputDelta;
      component.outputYield = Math.max(0, newOutput);
      component.efficiencyRatio = `${component.inputLoad}:${component.outputYield}`;
      component.nominalEfficiency = component.outputYield / component.inputLoad;
      return {
        efficiencyRatio: component.efficiencyRatio,
        nominalEfficiency: component.nominalEfficiency,
      };
    },
  };
}
