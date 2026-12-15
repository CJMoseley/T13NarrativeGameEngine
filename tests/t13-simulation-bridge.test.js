import test from 'node:test';
import assert from 'node:assert/strict';

import { T13CueBus } from '../src/t13ne/modules/systems/T13CueBus.js';
import { T13SimulationBridge, createSimulationBridge } from '../src/t13ne/modules/systems/T13SimulationBridge.js';
import { WOUND_FRESHNESS_STATES } from '../src/t13ne/modules/systems/T13SessionRules.js';
import { createBasicWormholeRacer, createShipComponentDescendant } from '../src/t13ne/procgen/ships/T13ShipBlueprint.js';

function assertNoHpLeakage(obj) {
    const json = JSON.stringify(obj);
    assert.equal(/"hp"\s*:/i.test(json), false, 'Unexpected "hp" key leaked');
    assert.equal(/"maxHp"\s*:/i.test(json), false, 'Unexpected "maxHp" key leaked');
}

test('T13SimulationBridge translates physics impulse into canonical T13 Stakes, WOUND_LEVELS (1-6), Freshness, and Boon-Die Stress', () => {
    const cueBus = new T13CueBus();
    const bridge = createSimulationBridge({ cueBus });

    const low = bridge.translateImpulse({ impulse: 4, mass: 2, shieldAbsorption: 0.2, boonDie: 2 });
    assert.ok(low.wound.level >= 1 && low.wound.level <= 6);
    assert.ok(WOUND_FRESHNESS_STATES.includes(low.wound.freshness));
    assert.ok(low.stress >= 1);
    assert.ok(low.stakes);
    assertNoHpLeakage(low);

    const high = bridge.translateImpulse({ impulse: 60, mass: 2, shieldAbsorption: 0, boonDie: 1 });
    assert.ok(high.wound.level >= low.wound.level);
    assert.equal(high.wound.level, 6);
    assert.equal(high.wound.levelName, 'Carnage');
    assertNoHpLeakage(high);

    const history = cueBus.getHistory({ type: 'WOUND_INFLICTED' });
    assert.equal(history.length, 2);
    assertNoHpLeakage(history);
});

test('T13SimulationBridge translates thermal load and emits ATMOSPHERE_SHIFT on overload', () => {
    const cueBus = new T13CueBus();
    const bridge = new T13SimulationBridge({ cueBus });

    const overload = bridge.translateThermalLoad({
        thermalLoad: 125,
        coolingCapacity: 100,
        targetId: 'sparrow',
        componentId: 'comp-heatsink',
        boonDie: 2
    });

    assert.equal(overload.wound.freshness, 'Festering');
    assert.ok(overload.wound.level >= 1 && overload.wound.level <= 6);
    assertNoHpLeakage(overload);

    const shifts = cueBus.getHistory({ type: 'ATMOSPHERE_SHIFT' });
    assert.equal(shifts.length, 1);
    assert.equal(shifts[0].payload.reason, 'thermal_overload');
});

test('T13SimulationBridge translates harmonic dissonance and emits HITCH_TRIGGERED on high dissonance', () => {
    const cueBus = new T13CueBus();
    const bridge = new T13SimulationBridge({ cueBus });

    const res = bridge.translateHarmonicDissonance({
        dissonance: 0.75,
        frequencyDeltaHz: 110,
        subharmonicRatio: 0.85,
        targetId: 'sparrow',
        componentId: 'sparrow_vortex_drive',
        boonDie: 1
    });

    assert.ok(res.wound.level >= 4);
    assert.ok(res.stress >= 1);
    assertNoHpLeakage(res);

    const hitches = cueBus.getHistory({ type: 'HITCH_TRIGGERED' });
    assert.equal(hitches.length, 1);
    assert.equal(hitches[0].payload.reason, 'harmonic_dissonance');
});

test('T13ShipBlueprint uses canonical T13 WOUND_LEVELS, Freshness, and T13CompositeDescendant slots with zero hp/maxHp', () => {
    const comp = createShipComponentDescendant({ id: 'test_comp', usage: 'thrusters' });
    assert.equal('hp' in comp, false);
    assert.equal('maxHp' in comp, false);
    assert.equal(comp.woundLevel, 0);
    assert.equal(comp.woundState, 'Unwounded');
    assert.equal(comp.freshness, 'Fresh');

    const racer = createBasicWormholeRacer();
    assert.ok(racer.composite);
    assert.ok(Array.isArray(racer.composite.mountSlots) && racer.composite.mountSlots.length > 0);
    assert.ok(racer.components.every(c => c.descendantType === 'ShipComponent' && c.incarna && c.wealthSway > 0));
    assert.ok(racer.components.every(c => !('hp' in c) && !('maxHp' in c)));

    const bridge = createSimulationBridge();
    const firstComp = racer.components[0];
    const eventResult = bridge.applySimulationEvent({
        type: 'impulse',
        impulse: 35,
        mass: 2,
        targetId: racer.id,
        componentId: firstComp.instanceID || firstComp.id,
        boonDie: 1
    }, racer.composite);

    assert.ok(eventResult.compositeResult);
    assert.ok(eventResult.wound.level >= 1 && eventResult.wound.level <= 6);
    assertNoHpLeakage(eventResult);
});
