import test from 'node:test';
import assert from 'node:assert/strict';

import {
    COMPETENCY_TIERS,
    getCompetencyTierConfig,
    senseWormholeRays,
    NeuralRacerPolicy,
    evolveRacerGenomes
} from '../src/t13ne/games/wormhole-racers/NeuralRacerPolicy.js';
import {
    WormholeRacerAIController,
    RACING_LINES
} from '../src/t13ne/games/wormhole-racers/WormholeRacingAI.js';

function createMockEnv({ mode = 'dorian', nextMode = 'dorian', obstacles = [] } = {}) {
    return {
        globalTime: 1.0,
        getStateAt(u) {
            return {
                mode: u > 0.25 ? nextMode : mode,
                apexTheta: 0.2,
                curvature: 0.15,
                lanes: [
                    { id: 'firm', surface: 'firm', shieldHold: true },
                    { id: 'fast', surface: 'fast', shieldHold: true }
                ]
            };
        },
        getActiveObstacles() {
            return obstacles;
        }
    };
}

test('13.1 COMPETENCY_TIERS defines novice..apex with monotonic discipline and controlled apex assist', () => {
    const order = ['novice', 'amateur', 'pro', 'elite', 'apex'];
    for (let i = 0; i < order.length; i++) {
        const cfg = getCompetencyTierConfig(order[i]);
        assert.equal(cfg.id, order[i]);
        if (i > 0) {
            const prev = COMPETENCY_TIERS[order[i - 1]];
            assert.ok(cfg.reactionDelay <= prev.reactionDelay);
            assert.ok(cfg.steeringNoise <= prev.steeringNoise);
            assert.ok(cfg.mistakeRate <= prev.mistakeRate);
            assert.ok(cfg.retuneLookahead >= prev.retuneLookahead);
            assert.ok(cfg.heatDiscipline >= prev.heatDiscipline);
        }
    }
    assert.equal(COMPETENCY_TIERS.novice.apexAssist, 0);
    assert.equal(COMPETENCY_TIERS.pro.apexAssist, 0);
    assert.ok(COMPETENCY_TIERS.apex.apexAssist > 0);
});

test('13.2 senseWormholeRays produces a 14-feature normalized ray-cast + telemetry vector', () => {
    const env = createMockEnv({
        obstacles: [{ currentU: 0.12, theta: 0.0, angularWidth: 0.35 }]
    });
    const flight = {
        u: 0.1,
        theta: 0.0,
        speed: 90,
        maxSpeed: 120,
        harmonyScore: 0.85,
        heatRatio: 0.3,
        grounded: true
    };
    const rivals = [{ flight: { u: 0.14, theta: 0.5 } }];
    const rays = senseWormholeRays(flight, env, rivals);

    assert.equal(rays.length, 14);
    for (const v of rays) {
        assert.ok(Number.isFinite(v), `Expected finite feature, got ${v}`);
    }
    // Center ray (index 2) should see reduced clearance due to obstacle at theta=0
    assert.ok(rays[2] < 0.5, `Expected center ray blocked, got ${rays[2]}`);
    // Far left ray (index 0) should be clear
    assert.equal(rays[0], 1);
    // Grounded flag
    assert.equal(rays[10], 1);
    // Obstacle proximity > 0
    assert.ok(rays[13] > 0.5);
});

test('13.3 NeuralRacerPolicy MLP (14->16->5) is deterministic and evolveRacerGenomes improves fitness', () => {
    const p1 = new NeuralRacerPolicy({ seed: 777 });
    const p2 = new NeuralRacerPolicy({ seed: 777 });
    const features = [1, 1, 1, 1, 1, 0.1, 0, 0.75, 0.9, 0.1, 1, 0, 1, 0];

    const out1 = p1.forward(features);
    const out2 = p2.forward(features);
    assert.deepEqual(out1, out2);
    assert.ok(out1.steer >= -1 && out1.steer <= 1);
    assert.ok(out1.throttle >= 0 && out1.throttle <= 1);
    assert.ok(out1.jumpCompress >= 0 && out1.jumpCompress <= 1);
    assert.ok([-1, 0, 1].includes(out1.retuneStep));
    assert.ok(out1.distortion >= 0 && out1.distortion <= 1);

    const evo = evolveRacerGenomes({
        populationSize: 10,
        generations: 6,
        seed: 123
    });
    assert.ok(evo.bestPolicy instanceof NeuralRacerPolicy);
    assert.equal(evo.history.length, 6);
    assert.ok(evo.history[5].bestFitness >= evo.history[0].bestFitness);
});

test('13.4 WormholeRacerAIController supports competencyTier, aiBrain, racing lines, Holding/Vying, and heat-sink', () => {
    const env = createMockEnv({ mode: 'dorian', nextMode: 'lydian' });

    // Holding tactic when rival is behind and defense is high
    const holder = new WormholeRacerAIController({
        name: 'Hold Pilot',
        competencyTier: 'pro',
        aiBrain: 'hybrid',
        customModifiers: { defense: 0.85, cooperation: 0.2, aggression: 0.4, planning: 0.8 }
    });
    const holdCtrl = holder.computeControls({
        flight: { u: 0.22, theta: 0.2, speed: 95, harmonyScore: 0.8, heatRatio: 0.2 },
        env,
        opponents: [{ flight: { u: 0.20, theta: 0.25 } }],
        elapsedTime: 1.5
    });
    assert.equal(holdCtrl.tactic, 'holding');
    assert.equal(holdCtrl.racingLine, RACING_LINES.DEFENSIVE_HOLD);
    assert.equal(holdCtrl.aiBrain, 'hybrid');

    // Vying tactic when side-by-side with rival
    const vyer = new WormholeRacerAIController({
        name: 'Vying Pilot',
        competencyTier: 'elite',
        aiBrain: 'tactical',
        customModifiers: { aggression: 0.85, riskTaking: 0.8, defense: 0.3 }
    });
    const vyingCtrl = vyer.computeControls({
        flight: { u: 0.22, theta: 0.2, speed: 100, harmonyScore: 0.9, heatRatio: 0.2 },
        env,
        opponents: [{ flight: { u: 0.222, theta: 0.3 } }],
        elapsedTime: 2.0
    });
    assert.equal(vyingCtrl.tactic, 'vying');
    assert.ok(['overtake_duel', 'fake_out', 'shield_bump'].includes(vyingCtrl.vyingAction));
    assert.equal(vyingCtrl.distortionBurst, true);

    // Heat-sink active when heatRatio exceeds tier discipline
    const hotCtrl = vyer.computeControls({
        flight: { u: 0.24, theta: 0.2, speed: 100, harmonyScore: 0.9, heatRatio: 0.95 },
        env,
        dt: 0.05,
        elapsedTime: 2.1
    });
    assert.equal(hotCtrl.heatSinkActive, true);
    assert.equal(hotCtrl.distortionBurst, false);

    // Neural brain mode
    const neuralAI = new WormholeRacerAIController({
        name: 'Neural Pilot',
        competencyTier: 'apex',
        aiBrain: 'neural'
    });
    const neuralCtrl = neuralAI.computeControls({
        flight: { u: 0.3, theta: 0.1, speed: 105, harmonyScore: 0.9, heatRatio: 0.1 },
        env,
        elapsedTime: 3.0
    });
    assert.equal(neuralCtrl.aiBrain, 'neural');
    assert.ok(neuralCtrl.neuralOutput !== null);
});
