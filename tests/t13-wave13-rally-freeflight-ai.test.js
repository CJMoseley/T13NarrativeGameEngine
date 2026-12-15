import test from 'node:test';
import assert from 'node:assert/strict';

import {
    COMPETENCY_TIERS,
    PlanetRallyAI,
    FreeFlightRacerAI
} from '../src/t13ne/games/wormhole-racers/AlternateFlightRacersAI.js';
import { buildPlanetCourse } from '../src/t13ne/modules/minigames/adapters/planetSurface/planetCourse.js';

test('COMPETENCY_TIERS exposes novice through apex with monotonic precision', () => {
    const order = ['novice', 'amateur', 'pro', 'veteran', 'apex'];
    for (let i = 0; i < order.length; i++) {
        assert.ok(COMPETENCY_TIERS[order[i]], `Missing tier ${order[i]}`);
        if (i > 0) {
            assert.ok(
                COMPETENCY_TIERS[order[i]].precisionScale > COMPETENCY_TIERS[order[i - 1]].precisionScale,
                `Expected ${order[i]} precisionScale > ${order[i - 1]}`
            );
        }
    }
});

test('PlanetRallyAI selects optimal traversable line from planetCourse.js sections', () => {
    const course = buildPlanetCourse({
        stageCardsByKey: {
            'open-ground': [{ pips: 2 }],
            'ridge': [{ pips: 6 }],
            'run-in': [{ pips: 3 }]
        }
    });
    const ridgeSection = course.sections.find(s => s.id === 'ridge');
    assert.ok(ridgeSection && ridgeSection.lanes.length >= 1);

    const ai = new PlanetRallyAI({ competencyTier: 'apex', name: 'Kaelen Voss' });
    const line = ai.selectRoughTerrainLine(ridgeSection);
    assert.equal(line.traversable, true);
    assert.equal(line.surface, 'firm');
    assert.equal(line.laneId, 'firm');
});

test('PlanetRallyAI handles crest jump timing, berm carving, drift counter-steer, and landing cushion', () => {
    const ai = new PlanetRallyAI({
        competencyTier: 'pro',
        customModifiers: { reflexes: 0.9, defense: 0.85, riskTaking: 0.7 }
    });

    // Crest jump timing
    const jumpCmd = ai.step({
        crestDistance: 2.0,
        crestSlope: 0.35,
        airborne: false,
        speed: 0.9
    });
    assert.equal(jumpCmd.jumpPreload, true);
    assert.equal(jumpCmd.triggerJump, true);

    // Loose-surface drift counter-steering & berm carving
    const driftCmd = ai.step({
        surface: 'loose',
        slipAngle: 0.4,
        bermAvailable: true,
        bermAngle: -0.3
    });
    assert.ok(driftCmd.counterSteer < 0, 'Expected negative counter-steer for positive slipAngle');
    assert.ok(driftCmd.bermCarve < 0, 'Expected berm carve matching negative bermAngle');

    // Landing shield-compression cushion
    const landCmd = ai.step({
        airborne: true,
        altitude: 1.2,
        verticalVelocity: -4.0
    });
    assert.equal(landCmd.shieldCompressionCushion, true);
    assert.ok(landCmd.cushionStrength > 0.5);
});

test('FreeFlightRacerAI atmospheric mode performs bank-to-turn pursuit and 3D obstacle avoidance', () => {
    const ai = new FreeFlightRacerAI({
        environment: 'atmospheric',
        competencyTier: 'veteran',
        name: 'Lyra Vance'
    });

    const cmd = ai.step({
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 40 },
        forward: { x: 0, y: 0, z: 1 },
        up: { x: 0, y: 1, z: 0 },
        waypoint: { x: 30, y: 10, z: 60 },
        waypointVelocity: { x: 5, y: 0, z: 0 },
        obstacles: [{ position: { x: 2, y: 0, z: 10 }, radius: 3 }]
    });

    assert.equal(cmd.mode, 'atmospheric-btt');
    assert.ok(cmd.leadPoint.x > 30, 'Expected lead pursuit ahead of moving waypoint');
    assert.equal(cmd.avoidanceActive, true);
    assert.ok(Math.abs(cmd.bankAngle) > 0, 'Expected non-zero bankAngle');
    assert.ok(cmd.throttle > 0 && cmd.throttle <= 1);
});

test('FreeFlightRacerAI space mode performs 6-DOF thruster vectoring and inertial braking', () => {
    const ai = new FreeFlightRacerAI({
        environment: 'space',
        competencyTier: 'apex',
        customModifiers: { aggression: 0.8, precision: 0.95 }
    });

    // Moving fast perpendicular to desired waypoint -> should trigger inertial braking
    const cmd = ai.step({
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 50, y: 0, z: 0 },
        forward: { x: 1, y: 0, z: 0 },
        up: { x: 0, y: 1, z: 0 },
        waypoint: { x: 0, y: 0, z: 100 },
        maxSpeed: 60
    });

    assert.equal(cmd.mode, 'space-6dof');
    assert.equal(cmd.inertialBraking, true);
    assert.ok(cmd.brakeStrength > 0.3);
    assert.ok(cmd.thrusterVector.z > 0, 'Expected forward thruster component toward waypoint');
    assert.ok(cmd.thrusterVector.x < 0, 'Expected counter-lateral thruster component to cancel +x drift');
});
