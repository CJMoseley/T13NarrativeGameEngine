import test from 'node:test';
import assert from 'node:assert/strict';

import { HarpoonLaunchController } from '../src/t13ne/games/wormhole-racers/HarpoonLaunchController.js';
import { WormholeEnvironment } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';

test('13.1 HarpoonLaunchController deploys tether, shares comms coords/tunings, spins up with lensing, resists pull, and disengages with entry velocity & angle', () => {
    const commsEvents = [];
    const controller = new HarpoonLaunchController({
        apertureCenter: { x: 120, y: 0, z: -80 },
        apertureRadius: 45,
        eventHorizonRadius: 12,
        gravityStrength: 1.1,
        tuning: { frequency: 528, ratio: [3, 2], tonic: 'G', mode: 'Mixolydian' },
        onCommsBroadcast: (payload) => commsEvents.push(payload)
    });

    const deployRes = controller.deployTether({
        shipId: 'racer-01',
        shipPosition: { x: 165, y: 0, z: -80 },
        tetherType: 'electromagnetic_gravitic'
    });

    assert.equal(deployRes.deployed, true);
    assert.equal(deployRes.state, 'tethered');
    assert.equal(deployRes.tetherType, 'electromagnetic_gravitic');
    assert.ok(commsEvents.length >= 1, 'comms broadcast emitted on deploy');
    assert.deepEqual(commsEvents[0].coordinates, { x: 120, y: 0, z: -80 });
    assert.equal(commsEvents[0].tuning.frequency, 528);
    assert.deepEqual(commsEvents[0].tuning.ratio, [3, 2]);
    assert.equal(commsEvents[0].tuning.tonic, 'G');

    const initialAngle = controller.orbitAngle;
    let snap = null;
    for (let i = 0; i < 30; i++) {
        snap = controller.step(1 / 60, { thrust: 12, counterPull: 10, spinBoost: 1.5 });
    }

    assert.equal(snap.state, 'spinning_up');
    assert.ok(snap.orbitAngle !== initialAngle, 'circular spin-up advances orbit angle');
    assert.ok(snap.gravityLensingFactor > 1.0, 'real-time gravity lensing factor is active');
    assert.ok(snap.orbitRadius > controller.eventHorizonRadius, 'counter-pull and tether resist event-horizon pull');

    const releaseRes = controller.disengage({ targetEntryAngle: Math.PI / 2 });
    assert.equal(releaseRes.released, true);
    assert.equal(releaseRes.state, 'launched');
    assert.ok(releaseRes.entrySpeed > 0, 'entry speed set on disengage');
    assert.ok(Number.isFinite(releaseRes.entryAngle), 'entry angle set on disengage');
    assert.ok(
        Math.hypot(releaseRes.entryVelocity.x, releaseRes.entryVelocity.z) > 0,
        'entry velocity vector is non-zero'
    );
});

test('13.1 HarpoonLaunchController captures ship if event-horizon pull is unresisted', () => {
    const controller = new HarpoonLaunchController({
        apertureCenter: { x: 0, y: 0, z: 0 },
        apertureRadius: 20,
        eventHorizonRadius: 14,
        gravityStrength: 3.5
    });

    controller.deployTether({
        shipPosition: { x: 16, y: 0, z: 0 }
    });

    let snap = null;
    for (let i = 0; i < 120; i++) {
        snap = controller.step(1 / 30, { thrust: 0, counterPull: 0, spinBoost: 0 });
        if (snap.state === 'event_horizon_capture') break;
    }

    assert.equal(snap.state, 'event_horizon_capture');
    assert.equal(snap.tetherDeployed, false);

    const releaseRes = controller.disengage();
    assert.equal(releaseRes.released, false);
    assert.equal(releaseRes.reason, 'captured_by_event_horizon');
});

test('13.2 WormholeEnvironment.attemptOrbitalShortcutBreach cuts across curvature loops, collapses segment, and ejects below escape threshold', () => {
    const env = new WormholeEnvironment(
        { id: 'sol', name: 'Sol', x: 0, y: 0, z: 0 },
        { id: 'vega', name: 'Vega', x: 0, y: 0, z: 4000 },
        { raceType: 'Orbital', topology: 'orbital', orbitalShortcutEscapeThreshold: 60 }
    );

    // Below escape threshold -> realspace ejection, segment remains uncollapsed
    const slowAttempt = env.attemptOrbitalShortcutBreach(0.32, Math.PI / 4, 42);
    assert.equal(slowAttempt.success, false);
    assert.equal(slowAttempt.ejectedToRealspace, true);
    assert.equal(slowAttempt.collapsed, false);
    assert.equal(slowAttempt.reason, 'below_escape_threshold');

    // Above escape threshold -> shortcut breached, targetU advances, segment collapses behind racer
    const fastAttempt = env.attemptOrbitalShortcutBreach(0.32, Math.PI / 4, 75);
    assert.equal(fastAttempt.success, true);
    assert.equal(fastAttempt.ejectedToRealspace, false);
    assert.equal(fastAttempt.collapsed, true);
    assert.ok(fastAttempt.targetU > fastAttempt.fromU);

    // Re-attempting the same pinched segment fails because it collapsed
    const repeatAttempt = env.attemptOrbitalShortcutBreach(0.33, Math.PI / 4, 90);
    assert.equal(repeatAttempt.success, false);
    assert.equal(repeatAttempt.collapsed, true);
    assert.equal(repeatAttempt.reason, 'segment_already_collapsed');
});
