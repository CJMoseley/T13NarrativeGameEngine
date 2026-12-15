import test from 'node:test';
import assert from 'node:assert/strict';
import {
    COMPETENCY_TIERS,
    HyperspacePlaneEnvironment,
    HyperspaceRacerAI
} from '../src/t13ne/games/wormhole-racers/HyperspacePlaneEnvironment.js';

test('HyperspacePlaneEnvironment: floor/ceiling surfaces, lateral bounds, and shield-roll flip transition', () => {
    const env = new HyperspacePlaneEnvironment({
        halfWidth: 20,
        halfHeight: 10,
        flipDuration: 0.4
    });

    const ship = env.registerShip('player-1', { x: 25, z: 0, vx: 50, vz: 60, surface: 'floor' });
    assert.equal(ship.surface, 'floor');
    assert.equal(ship.y, -10);
    assert.equal(ship.x, 20, 'initial x should be clamped to halfWidth');

    // Trigger shield-roll flip from floor to ceiling
    const flipRes = env.triggerFlip('player-1', { shieldRoll: true });
    assert.equal(flipRes.ok, true);
    assert.equal(flipRes.from, 'floor');
    assert.equal(flipRes.to, 'ceiling');

    // Mid-flip step
    env.step(0.2);
    assert.equal(ship.flipping, true);
    assert.ok(ship.y > -10 && ship.y < 10, 'ship y should be mid-air during flip');
    assert.ok(ship.shieldRoll > 0 && ship.shieldRoll < Math.PI, 'shieldRoll should interpolate during flip');
    assert.equal(ship.x, 20, 'lateral x should remain clamped at +halfWidth');

    // Complete flip
    env.step(0.25);
    assert.equal(ship.flipping, false);
    assert.equal(ship.surface, 'ceiling');
    assert.equal(ship.y, 10);
    assert.equal(ship.shieldRoll, Math.PI);
});

test('HyperspacePlaneEnvironment: connecting vortices track ships and apply lateral/swirl disruption on contact', () => {
    const env = new HyperspacePlaneEnvironment({ halfWidth: 24, halfHeight: 8 });
    const ship = env.registerShip('racer-1', { x: 12, z: 50, vx: 0, vz: 0, surface: 'ceiling' });
    const vortex = env.spawnConnectingVortex({
        id: 'v-track',
        x: 0,
        z: 50,
        radius: 3.0,
        trackingRange: 60,
        trackingSpeed: 20,
        swirlForce: 25
    });

    assert.equal(vortex.yMin, -8);
    assert.equal(vortex.yMax, 8);

    // Step so vortex tracks toward ship.x = 8
    env.step(0.2);
    assert.equal(vortex.targetShipId, 'racer-1');
    assert.ok(vortex.x > 0, 'vortex should move laterally toward tracked ship');

    // Advance until contact occurs
    let contacted = false;
    for (let i = 0; i < 10; i++) {
        const state = env.step(0.1);
        if (state.lastContacts.length > 0) {
            contacted = true;
            break;
        }
    }

    assert.equal(contacted, true, 'connecting vortex should intercept ship across floor-to-ceiling span');
    assert.ok(Math.abs(ship.swirlVelocity) > 0, 'contact should apply swirlVelocity');
    assert.ok(ship.disruptionTimer > 0, 'contact should set disruptionTimer');
});

test('HyperspaceRacerAI: supports COMPETENCY_TIERS (novice..apex), juke lines, and tactical flips', () => {
    const tierNames = Object.keys(COMPETENCY_TIERS);
    assert.deepEqual(tierNames, ['novice', 'adept', 'veteran', 'elite', 'apex']);
    assert.ok(COMPETENCY_TIERS.apex.lookAhead > COMPETENCY_TIERS.novice.lookAhead);
    assert.ok(COMPETENCY_TIERS.apex.jukePrecision > COMPETENCY_TIERS.novice.jukePrecision);

    const env = new HyperspacePlaneEnvironment({ halfWidth: 24, halfHeight: 8 });
    const ship = env.registerShip('ai-apex', { x: 0, z: 0, vz: 80, surface: 'floor' });
    env.spawnConnectingVortex({ id: 'v1', x: 0.5, z: 25, radius: 3.5, trackingSpeed: 10 });

    const apexAI = new HyperspaceRacerAI({ tier: 'apex', shipId: 'ai-apex' });
    const noviceAI = new HyperspaceRacerAI({ tier: 'novice', shipId: 'ai-apex' });

    const state = env.getState();
    const apexDecision = apexAI.evaluateStep(ship, state);
    const noviceDecision = noviceAI.evaluateStep(ship, state);

    assert.equal(apexDecision.tier, 'apex');
    assert.equal(apexDecision.threatVortexId, 'v1');
    assert.ok(Math.abs(apexDecision.steerX) > 0, 'apex AI should steer laterally to juke around vortex');
    assert.equal(apexDecision.shouldFlip, true, 'apex AI should trigger tactical flip on tight close threat');
    assert.equal(noviceDecision.shouldFlip, false, 'novice AI should not trigger tactical flip');
});
