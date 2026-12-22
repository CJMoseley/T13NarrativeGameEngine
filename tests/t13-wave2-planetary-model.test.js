import test from 'node:test';
import assert from 'node:assert/strict';

import {
    REGIME_TAGS,
    CRUSTAL_MODES,
    FLUID_PROPERTIES,
    resolveStellarBoundaryConditions,
    calculateTransitAndCommLag,
    synthesizePlanetaryRegime,
    synthesizeCrustalRelief,
    evaluateCrustalReliefAt,
    runCoupledHydrologyAndErosion,
    exportRequirementVector,
    simulateUniversalPlanet
} from '../src/t13ne/procgen/planet/UniversalPlanetaryModel.js';

test('Wave 2.1: Regime-First Planetary Synthesis & seed isolation across all 7 regime tags', () => {
    const a = simulateUniversalPlanet({ name: 'Aurelia', seed: 'aurelia-1', visualSeed: 'vis-1', orbitalDistanceAU: 1.0, typeHint: 'Terrestrial' });
    const b = simulateUniversalPlanet({ name: 'Aurelia', seed: 'aurelia-1', visualSeed: 'vis-999', orbitalDistanceAU: 1.0, typeHint: 'Terrestrial' });
    assert.deepEqual(a.requirementVector, b.requirementVector);
    assert.ok(a.requirementVector.regime_tags.includes('terrestrial_hydro'));

    const cryo = synthesizePlanetaryRegime({ seed: 'titan-1', orbitalDistanceAU: 9.5, typeHint: 'Cryo', meanTempK: 94, surfacePressureAtm: 1.45 });
    assert.ok(cryo.regimeTags.includes('cryo_alkane'));
    assert.equal(cryo.envelope.activeLiquid, 'CH4/C2H6');

    const molten = synthesizePlanetaryRegime({ seed: 'io-1', orbitalDistanceAU: 0.15, typeHint: 'Molten Volcanic', meanTempK: 1450, surfacePressureAtm: 0.5 });
    assert.ok(molten.regimeTags.includes('molten_silicate'));
    assert.equal(molten.envelope.activeLiquid, 'SILICATE_LAVA');

    const eyeball = synthesizePlanetaryRegime({ seed: 'eyeball-1', isTidallyLocked: true, meanTempK: 255, surfacePressureAtm: 0.8 });
    assert.ok(eyeball.regimeTags.includes('tidally_locked_eyeball'));

    const gas = synthesizePlanetaryRegime({ seed: 'jove-1', typeHint: 'Gas Giant', radiusEarth: 11.2 });
    assert.ok(gas.regimeTags.includes('gas_giant_envelope'));

    const airless = synthesizePlanetaryRegime({ seed: 'luna-1', typeHint: 'Airless', radiusEarth: 0.27, surfacePressureAtm: 0 });
    assert.ok(airless.regimeTags.includes('airless_body'));

    const ring = synthesizePlanetaryRegime({ seed: 'saturn-ring', isRing: true });
    assert.ok(ring.regimeTags.includes('ring_system'));
    assert.equal(REGIME_TAGS.length, 7);
});

test('Wave 2.2: Configurable [Fe/H] stellar metallicity, frost lines & transit lag tau', () => {
    const metalPoor = resolveStellarBoundaryConditions({ starClass: 'G', metallicityFeH: -1.4, seed: 's1' });
    const metalRich = resolveStellarBoundaryConditions({ starClass: 'G', metallicityFeH: 0.45, seed: 's1' });
    assert.equal(metalPoor.metallicityFeH, -1.4);
    assert.equal(metalRich.metallicityFeH, 0.45);
    assert.ok(metalRich.heavyElementRatio > metalPoor.heavyElementRatio);
    assert.ok(metalPoor.frostLineAU > 4.0);

    const lagNear = calculateTransitAndCommLag({ distanceAU: 1.0, interstellarDistanceParsec: 0 });
    const lagFar = calculateTransitAndCommLag({ distanceAU: 1.0, interstellarDistanceParsec: 25, wormholeHops: 0 });
    const lagWormhole = calculateTransitAndCommLag({ distanceAU: 1.0, interstellarDistanceParsec: 25, wormholeHops: 4 });
    assert.ok(lagFar.tau > lagNear.tau);
    assert.ok(lagWormhole.tau < lagFar.tau);
});

test('Wave 2.3 & 2.4: Crustal relief modes, spherical continuity & coupled hydrology/erosion', () => {
    const hydroSim = simulateUniversalPlanet({ seed: 'tect-1', typeHint: 'Terrestrial', radiusEarth: 1.1, surfacePressureAtm: 1.0, meanTempK: 288 }, { plateCount: 32, gridWidth: 24, gridHeight: 12 });
    assert.equal(hydroSim.relief.crustalMode, 'active_plate_tectonics');
    assert.equal(hydroSim.hydrology.skipHydraulic, false);
    assert.equal(hydroSim.hydrology.fluid.id, 'H2O');
    // Polar seam continuity check: u=0 and u=1 at same v should match
    const h0 = evaluateCrustalReliefAt(hydroSim.relief, 0.0, 0.5);
    const h1 = evaluateCrustalReliefAt(hydroSim.relief, 1.0, 0.5);
    assert.ok(Math.abs(h0 - h1) < 0.001);

    const airlessSim = simulateUniversalPlanet({ seed: 'airless-1', typeHint: 'Airless', radiusEarth: 0.25, surfacePressureAtm: 0 });
    assert.equal(airlessSim.relief.crustalMode, 'airless_cratered');
    assert.equal(airlessSim.hydrology.skipHydraulic, true);

    const cryoSim = simulateUniversalPlanet({ seed: 'cryo-1', typeHint: 'Cryo', meanTempK: 95, surfacePressureAtm: 1.5 });
    assert.equal(cryoSim.relief.crustalMode, 'tidal_icy');
    assert.equal(cryoSim.hydrology.fluid.id, 'CH4/C2H6');

    assert.ok(CRUSTAL_MODES.includes('stagnant_lid'));
    assert.ok(FLUID_PROPERTIES.NH3.evaporiteTag === 'ammonia_salt_pan');
});

test('Wave 2.5: Exported Requirement Vector is deeply frozen & includes epochal_events', () => {
    const sim = simulateUniversalPlanet({ seed: 'contract-1', typeHint: 'Terrestrial', orbitalDistanceAU: 1.0 });
    const rv = sim.requirementVector;
    assert.equal(Object.isFrozen(rv), true);
    assert.equal(Object.isFrozen(rv.pressure_and_oxidizer), true);
    assert.equal(Object.isFrozen(rv.regime_tags), true);
    assert.equal(Object.isFrozen(rv.epochal_events), true);
    assert.throws(() => { rv.surface_gravity_g = 99; }, TypeError);
    assert.ok(Array.isArray(rv.epochal_events) && rv.epochal_events.length >= 1);
});
