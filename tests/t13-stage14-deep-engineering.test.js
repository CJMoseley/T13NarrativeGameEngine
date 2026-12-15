import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WOUND_FRESHNESS_STATES,
  RELIABILITY_PROFILES,
  CANONICAL_FUELS,
  POWER_PLANT_ARCHITECTURES,
  parseEfficiencyRatio,
  createEngineeringComponent,
  getEffectiveComponentOutput,
  tickComponentBurnout,
  evaluatePowerPlantAndConduits,
  createFogOfWarTechTree,
  createRepairTuningMinigame,
} from '../src/t13ne/games/wormhole-racers/DeepEngineeringSystem.js';

test('M:N and NNN:NNN efficiency ratios, Wound/Freshness states (never hp), and Salvage vs Factory profiles', () => {
  const r1 = parseEfficiencyRatio('3:4');
  assert.equal(r1.input, 3);
  assert.equal(r1.output, 4);

  const r2 = parseEfficiencyRatio('120:180');
  assert.equal(r2.input, 120);
  assert.equal(r2.output, 180);
  assert.equal(r2.nominalEfficiency, 1.5);

  const factoryComp = createEngineeringComponent({
    id: 'eng_factory',
    efficiencyRatio: '100:150',
    reliability: 'FACTORY',
  });
  const salvageComp = createEngineeringComponent({
    id: 'eng_salvage',
    efficiencyRatio: '100:150',
    reliability: 'SALVAGE',
  });

  assert.equal('hp' in factoryComp, false);
  assert.equal(factoryComp.woundState, 'FRESH');
  assert.ok(salvageComp.thermalThreshold < factoryComp.thermalThreshold);
  assert.ok(RELIABILITY_PROFILES.SALVAGE.degradationRate > RELIABILITY_PROFILES.FACTORY.degradationRate);

  // Per-tick burnout check: thermal burnout
  const res = tickComponentBurnout(salvageComp, { dt: 1, thermalDelta: 120, coolingRate: 0 });
  assert.equal(res.burnedOut, true);
  assert.equal(res.reason, 'THERMAL_BURNOUT');
  assert.equal(salvageComp.woundState, 'BURNED_OUT');

  const out = getEffectiveComponentOutput(salvageComp, 1.0);
  assert.equal(out.effectiveOutput, 0);
  assert.equal(WOUND_FRESHNESS_STATES.includes(out.woundState), true);
});

test('All 8 canonical fuels and 6 power-plant architectures with Plasma-to-Electrical bottleneck and conduit load balancing', () => {
  const expectedFuels = [
    'Sugars/Proteins',
    'Long-Chain Hydrocarbons',
    'Methane',
    'Fissile',
    'Fusion',
    'Dark Matter',
    'Zero-Point',
    'Protomatter',
  ];
  assert.deepEqual(Object.keys(CANONICAL_FUELS), expectedFuels);
  assert.equal(Object.keys(POWER_PLANT_ARCHITECTURES).length, 6);

  const sim = evaluatePowerPlantAndConduits({
    architectureId: 'PROTOMATTER_CONVERTER',
    fuelId: 'Protomatter',
    throttle: 1.5,
    conduits: [
      { id: 'thrusters', maxCapacity: 300 },
      { id: 'shields', maxCapacity: 200 },
      { id: 'weapons', maxCapacity: 150 },
    ],
    demands: {
      thrusters: 280,
      shields: 200,
      weapons: 120,
    },
  });

  assert.equal(sim.bottlenecked, true);
  assert.equal(sim.electricalOutput, POWER_PLANT_ARCHITECTURES.PROTOMATTER_CONVERTER.plasmaToElectricalCap);
  assert.ok(sim.supplyRatio < 1);
  assert.ok(sim.allocations.thrusters.delivered < 280);
});

test('Discovery-based Fog-of-War Tech Tree and species-styled interactive repair & tuning minigame', () => {
  const tree = createFogOfWarTechTree([
    { id: 'exotic_coil', name: 'Exotic Harmonic Coil', tier: 4, prerequisites: [] },
    { id: 'zero_point_tap', name: 'Zero-Point Tap', tier: 6, prerequisites: ['exotic_coil'] },
  ]);

  assert.equal(tree.getVisibleTechTree().length, 0);
  assert.equal(tree.unlockNode('exotic_coil').reason, 'FOG_OF_WAR_LOCKED');

  const disc = tree.discoverNode('exotic_coil', 'salvage');
  assert.equal(disc.ok, true);
  assert.equal(disc.state, 'DISCOVERED');
  assert.equal(tree.getVisibleTechTree().length, 1);

  assert.equal(tree.unlockNode('exotic_coil').ok, true);
  assert.equal(tree.getNodeState('exotic_coil'), 'UNLOCKED');

  const comp = createEngineeringComponent({
    id: 'vex_drive',
    efficiencyRatio: '50:75',
    woundState: 'WOUNDED',
  });
  const minigame = createRepairTuningMinigame('VEXARI', comp);
  assert.equal(minigame.mechanic, 'HARMONIC_PHASE');

  for (let i = 0; i < 3; i += 1) {
    minigame.attemptRepair(minigame.getTargetPhase());
  }
  assert.equal(comp.woundState, 'SCUFFED');

  const tuned = minigame.attemptTune(15);
  assert.equal(tuned.efficiencyRatio, '50:90');
});
