import test from 'node:test';
import assert from 'node:assert/strict';

import {
    T13_CREW_ROLES,
    computeWiringSubharmonicRatio,
    priceComponentInWealthSway,
    createShipComponentDescendant,
    createBasicWormholeRacer,
    buildBasicRacerMesh
} from '../src/t13ne/procgen/ships/T13ShipBlueprint.js';
import { WormholeFlightController } from '../src/t13ne/games/wormhole-racers/WormholeFlightController.js';
import { WormholeEnvironment } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import { ComponentDefs } from '../src/t13ne/procgen/ships/components/ComponentDefs.js';
import T13SwayPurse from '../src/t13ne/modules/mechanics/T13SwayPurse.js';

test('8.1 T13ShipBlueprint creates canonical T13 Descendant components priced in Wealth Sway with all 5 crew roles', () => {
    assert.deepEqual(
        Object.keys(T13_CREW_ROLES).sort(),
        ['engineer', 'gunner', 'marine_security', 'navigator', 'pilot']
    );

    const lowWiring = computeWiringSubharmonicRatio(6, 1);
    const bentWiring = computeWiringSubharmonicRatio(18, 6);
    assert.notEqual(lowWiring, bentWiring);

    const drive = createShipComponentDescendant({
        id: 'test_drive',
        name: 'Dark Vortex Core',
        usage: 'vortex-drive',
        techLevel: 5,
        power: 4,
        materialsBits: ComponentDefs.MATERIALS.DARK_MATTER,
        tasksBits: ComponentDefs.TASKS.WORMHOLE | ComponentDefs.TASKS.DARK_ENERGY
    });
    assert.equal(drive.descendantType, 'ShipComponent');
    assert.equal(drive.parentDescendantCategory, 'Vehicle');
    assert.equal(drive.incarna, 'Zeal');
    assert.ok(drive.swayPurse instanceof T13SwayPurse);
    assert.ok(drive.swayPurse.get('Wealth') > 0);

    const cheap = priceComponentInWealthSway({ techLevel: 1, power: 1, materialsBits: ComponentDefs.MATERIALS.METAL, tasksBits: ComponentDefs.TASKS.THRUSTERS });
    const exotic = priceComponentInWealthSway({ techLevel: 8, power: 8, materialsBits: ComponentDefs.MATERIALS.DARK_MATTER, tasksBits: ComponentDefs.TASKS.WORMHOLE });
    assert.ok(exotic.wealthSway > cheap.wealthSway);

    const racer = createBasicWormholeRacer({ wiringLengthMeters: 6, wiringBends: 1 });
    assert.equal(racer.name, 'Sparrow Mk-I');
    assert.equal(racer.descendantType, 'Vehicle');
    assert.ok(racer.components.length >= 8);
    assert.ok(racer.components.every(c => c.descendantType === 'ShipComponent' && c.incarna && c.wealthSway > 0));
    assert.ok(racer.totalWealthSway > 10);
    assert.equal(Object.keys(racer.crew).length, 5);
    assert.equal(racer.crew.engineer.isAI, true);

    const mesh = buildBasicRacerMesh(racer);
    assert.ok(mesh.children.length >= 5);
});

test('8.1 Small basic Wormhole Racer flies and rolls 360+ degrees around interior vortex topologies without ejection while in harmony', () => {
    for (const topology of ['straight', 'helix', 'loop', 'knot', 'orbital']) {
        const racer = createBasicWormholeRacer({ tuning: [1, 1], engineMode: 'Ionian' });
        const env = new WormholeEnvironment(
            { id: 'sys-origin', name: 'Origin', x: 0, y: 0, z: 0, musicalKey: { mode: 'Ionian', tonic: 'C', root: [1, 1], tuningHz: 440 } },
            { id: 'sys-dest', name: 'Dest', x: 0, y: 0, z: 2400, musicalKey: { mode: 'Ionian', tonic: 'C', root: [1, 1], tuningHz: 440 } },
            topology === 'orbital' ? 'Orbital' : 'Straight Line',
            { topology, orbitRadius: 300, helixRadius: 90, loopRadius: 120, knotScale: 80 }
        );

        const controller = new WormholeFlightController(racer, env);
        const steps = topology === 'helix' ? 200 : 180;
        for (let i = 0; i < steps; i++) {
            controller.step(1 / 60, { thrust: 0.85, rollInput: 1.0 });
        }
        const tel = controller.getTelemetry();
        assert.equal(tel.inHarmony, true, `${topology} keeps ship in harmony`);
        assert.equal(tel.ejected, false, `${topology} never kicks harmonious rolling ship out of vortex`);
        assert.ok(tel.cumulativeRollDegrees >= 360, `${topology} completed full 360-deg+ interior wall roll (${tel.cumulativeRollDegrees} deg)`);
        const q = controller.mesh.quaternion;
        assert.ok(Math.abs(q.length() - 1) < 1e-4, `${topology} maintains strictly unit quaternion`);
    }
});

test('8.1 Shield compression slide, release jump, jump-cancel boost & discordant unsolid ejection work cleanly', () => {
    const racer = createBasicWormholeRacer({ tuning: [1, 1], engineMode: 'Ionian' });
    const env = new WormholeEnvironment(
        { id: 'o', name: 'Origin', x: 0, y: 0, z: 0, musicalKey: { mode: 'Ionian', tonic: 'C', root: [1, 1], tuningHz: 440 } },
        { id: 'd', name: 'Dest', x: 0, y: 0, z: 3000, musicalKey: { mode: 'Ionian', tonic: 'C', root: [1, 1], tuningHz: 440 } },
        'Straight Line',
        { topology: 'straight' }
    );
    const controller = new WormholeFlightController(racer, env, { startSpeed: 150 });

    // Hold shield compression -> lowers friction to slide mode
    for (let i = 0; i < 15; i++) controller.step(1 / 60, { thrust: 0.5, compressShield: true });
    assert.equal(controller.shieldCompressed, true);
    assert.ok(controller.effectiveFriction < 0.1);

    // Release -> triggers inward jump off vortex wall
    const afterRelease = controller.step(1 / 60, { thrust: 0.5, compressShield: false });
    assert.equal(afterRelease.shieldJumpCount, 1);
    const speedBeforeCancel = afterRelease.forwardSpeed;

    // Quick re-tap during jump-cancel window -> forward speed boost!
    const afterCancel = controller.step(1 / 60, { thrust: 0.5, compressShield: true });
    assert.equal(afterCancel.jumpCancelBoostCount, 1);
    assert.ok(afterCancel.forwardSpeed > speedBeforeCancel + 40);

    // Extreme discordant unsolid fork impact can kick a poorly tuned ship out
    const hardCards = {
        intro: [{ pips: '15' }, { pips: '15' }],
        verse: [{ pips: '15' }, { pips: '15' }],
        chorus: [{ pips: '15' }, { pips: '15' }],
        bridge: [{ pips: '15' }, { pips: '15' }],
        solo: [{ pips: '15' }, { pips: '15' }],
        outro: [{ pips: '15' }]
    };
    const unstableEnv = new WormholeEnvironment(
        { id: 'u1', x: 0, y: 0, z: 0, musicalKey: { mode: 'Phrygian', root: [5, 4] } },
        { id: 'u2', x: 0, y: 0, z: 2000, musicalKey: { mode: 'Lydian', root: [45, 32] } },
        'Straight Line',
        {
            stageCardsByKey: hardCards,
            tuning: [9, 8],
            engineMode: 'Ionian',
            ordealStagesByKey: { intro: { type: 'cross' }, verse: { type: 'cross' } }
        }
    );
    const badRacer = createBasicWormholeRacer({ tuning: [9, 8], wiringLengthMeters: 22, wiringBends: 9 });
    const discCtrl = new WormholeFlightController(badRacer, unstableEnv, { startU: 0.02, startRadialOffset: 500 });
    for (let i = 0; i < 30 && !discCtrl.ejected; i++) {
        discCtrl.step(1 / 60, { thrust: 1, laneId: 'fork1', forceBreach: true });
    }
    assert.equal(discCtrl.ejected, true, 'out-of-harmony ship on unsolid fork gets kicked out');
});
