/**
 * @module Games/WormholeRacers/NeuralRacerPolicy
 * @description Multi-tier competency definitions, 14-feature wormhole ray-cast & telemetry
 * sensor, 14 -> 16 -> 5 feedforward MLP policy, and lightweight evolutionary genome trainer
 * for Wormhole Racers AI.
 */

export const COMPETENCY_TIERS = Object.freeze({
    novice: Object.freeze({
        id: 'novice',
        reactionDelay: 0.34,
        steeringNoise: 0.30,
        mistakeRate: 0.24,
        retuneLookahead: 0.01,
        heatDiscipline: 0.25,
        apexAssist: 0.0,
        targetSpeedFactor: 0.78
    }),
    amateur: Object.freeze({
        id: 'amateur',
        reactionDelay: 0.20,
        steeringNoise: 0.16,
        mistakeRate: 0.12,
        retuneLookahead: 0.03,
        heatDiscipline: 0.48,
        apexAssist: 0.0,
        targetSpeedFactor: 0.88
    }),
    pro: Object.freeze({
        id: 'pro',
        reactionDelay: 0.08,
        steeringNoise: 0.06,
        mistakeRate: 0.03,
        retuneLookahead: 0.06,
        heatDiscipline: 0.74,
        apexAssist: 0.0,
        targetSpeedFactor: 0.96
    }),
    elite: Object.freeze({
        id: 'elite',
        reactionDelay: 0.03,
        steeringNoise: 0.02,
        mistakeRate: 0.01,
        retuneLookahead: 0.09,
        heatDiscipline: 0.88,
        apexAssist: 0.18,
        targetSpeedFactor: 1.0
    }),
    apex: Object.freeze({
        id: 'apex',
        reactionDelay: 0.0,
        steeringNoise: 0.004,
        mistakeRate: 0.0,
        retuneLookahead: 0.12,
        heatDiscipline: 0.96,
        apexAssist: 0.65,
        targetSpeedFactor: 1.03
    })
});

export function getCompetencyTierConfig(tier = 'pro') {
    return COMPETENCY_TIERS[tier] || COMPETENCY_TIERS.pro;
}

function clamp(v, min, max) {
    const n = Number(v);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
}

function normalizeAngleDiff(targetTheta, currentTheta) {
    let diff = (targetTheta - currentTheta) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
}

function mulberry32(seed) {
    let a = (Number(seed) >>> 0) || 1;
    return function () {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const RAY_ANGLES = [-0.8, -0.4, 0, 0.4, 0.8];

/**
 * Produces a normalized 14-feature ray-cast + telemetry vector for the neural policy.
 * Features:
 *   [0..4]  5 forward/radial clearance rays (1 = clear, 0 = blocked)
 *   [5]     grooveDelta (-1..1)
 *   [6]     curvatureLookahead (-1..1)
 *   [7]     speedRatio (0..1)
 *   [8]     consonance / harmony (0..1)
 *   [9]     heatRatio (0..1)
 *   [10]    groundedFlag (0 or 1)
 *   [11]    nearestRivalBearing (-1..1)
 *   [12]    nearestRivalDistance (0..1, 1 = far/none)
 *   [13]    obstacleProximity (0..1, 1 = imminent)
 */
export function senseWormholeRays(flight = {}, env = null, rivals = [], obstacles = null) {
    const u = Number.isFinite(flight?.u) ? flight.u : 0;
    const theta = Number.isFinite(flight?.theta) ? flight.theta : 0;
    const globalTime = Number.isFinite(env?.globalTime) ? env.globalTime : 0;

    const activeObs = Array.isArray(obstacles)
        ? obstacles
        : (typeof env?.getActiveObstacles === 'function' ? env.getActiveObstacles(globalTime) : []);

    const rayClearances = [1, 1, 1, 1, 1];
    let obstacleProximity = 0;

    for (const obs of activeObs) {
        if (!obs) continue;
        const ou = Number.isFinite(obs.currentU) ? obs.currentU : (Number.isFinite(obs.u) ? obs.u : null);
        if (ou === null) continue;
        const du = ou - u;
        if (du < -0.005 || du > 0.12) continue;

        const prox = clamp(1 - Math.max(0, du) / 0.12, 0, 1);
        if (prox > obstacleProximity) obstacleProximity = prox;

        const obsTheta = Number.isFinite(obs.theta) ? obs.theta : theta;
        const obsSpan = Number.isFinite(obs.angularWidth) ? obs.angularWidth : 0.45;
        for (let i = 0; i < RAY_ANGLES.length; i++) {
            const rayTheta = theta + RAY_ANGLES[i];
            const angDist = Math.abs(normalizeAngleDiff(obsTheta, rayTheta));
            if (angDist < obsSpan) {
                const clearance = clamp(Math.max(0, du) / 0.12, 0, 1);
                if (clearance < rayClearances[i]) {
                    rayClearances[i] = clearance;
                }
            }
        }
    }

    const curState = typeof env?.getStateAt === 'function' ? env.getStateAt(u) : null;
    const aheadState = typeof env?.getStateAt === 'function' ? env.getStateAt(Math.min(1, u + 0.06)) : null;

    const grooveTheta = Number.isFinite(curState?.apexTheta)
        ? curState.apexTheta
        : (Number.isFinite(flight?.preferredTheta) ? flight.preferredTheta : 0);
    const grooveDelta = clamp(normalizeAngleDiff(grooveTheta, theta) / Math.PI, -1, 1);

    let curvatureLookahead = 0;
    if (aheadState && curState) {
        const modeShift = aheadState.mode !== curState.mode ? 0.5 : 0;
        const curv = Number.isFinite(aheadState.curvature) ? aheadState.curvature : 0;
        curvatureLookahead = clamp(curv + modeShift, -1, 1);
    }

    const maxSpeed = Number.isFinite(flight?.maxSpeed) && flight.maxSpeed > 0 ? flight.maxSpeed : 120;
    const speedRatio = clamp((Number.isFinite(flight?.speed) ? flight.speed : 60) / maxSpeed, 0, 1);
    const consonance = clamp(Number.isFinite(flight?.harmonyScore) ? flight.harmonyScore : 0.75, 0, 1);
    const heatRatio = clamp(
        Number.isFinite(flight?.heatRatio)
            ? flight.heatRatio
            : (Number.isFinite(flight?.distortionHeat) ? flight.distortionHeat : 0),
        0,
        1
    );
    const groundedFlag = flight?.grounded ? 1 : 0;

    let nearestRivalBearing = 0;
    let nearestRivalDistance = 1;
    if (Array.isArray(rivals)) {
        for (const r of rivals) {
            const rf = r?.flight || r;
            if (!rf || rf === flight || !Number.isFinite(rf.u)) continue;
            const dist = Math.abs(rf.u - u);
            const normDist = clamp(dist / 0.15, 0, 1);
            if (normDist < nearestRivalDistance) {
                nearestRivalDistance = normDist;
                const rTheta = Number.isFinite(rf.theta) ? rf.theta : theta;
                nearestRivalBearing = clamp(normalizeAngleDiff(rTheta, theta) / Math.PI, -1, 1);
            }
        }
    }

    return [
        rayClearances[0],
        rayClearances[1],
        rayClearances[2],
        rayClearances[3],
        rayClearances[4],
        grooveDelta,
        curvatureLookahead,
        speedRatio,
        consonance,
        heatRatio,
        groundedFlag,
        nearestRivalBearing,
        nearestRivalDistance,
        obstacleProximity
    ];
}

/**
 * Feedforward MLP (14 -> 16 -> 5, tanh hidden) for Wormhole Racers AI.
 */
export class NeuralRacerPolicy {
    static INPUT_SIZE = 14;
    static HIDDEN_SIZE = 16;
    static OUTPUT_SIZE = 5;
    static GENOME_SIZE = 14 * 16 + 16 + 16 * 5 + 5; // 325

    constructor({ seed = 1337, weights = null, genome = null } = {}) {
        this.seed = seed;
        this.inputSize = NeuralRacerPolicy.INPUT_SIZE;
        this.hiddenSize = NeuralRacerPolicy.HIDDEN_SIZE;
        this.outputSize = NeuralRacerPolicy.OUTPUT_SIZE;

        if (Array.isArray(genome) && genome.length === NeuralRacerPolicy.GENOME_SIZE) {
            this.setGenome(genome);
        } else if (weights && weights.w1 && weights.b1 && weights.w2 && weights.b2) {
            this.w1 = weights.w1.slice();
            this.b1 = weights.b1.slice();
            this.w2 = weights.w2.slice();
            this.b2 = weights.b2.slice();
        } else {
            const rng = mulberry32(seed);
            const randWeight = (scale) => (rng() * 2 - 1) * scale;
            this.w1 = Array.from({ length: this.inputSize * this.hiddenSize }, () => randWeight(0.45));
            this.b1 = Array.from({ length: this.hiddenSize }, () => randWeight(0.1));
            this.w2 = Array.from({ length: this.hiddenSize * this.outputSize }, () => randWeight(0.45));
            this.b2 = Array.from({ length: this.outputSize }, () => randWeight(0.1));
        }
    }

    getGenome() {
        return [...this.w1, ...this.b1, ...this.w2, ...this.b2];
    }

    setGenome(genome) {
        if (!Array.isArray(genome) || genome.length !== NeuralRacerPolicy.GENOME_SIZE) {
            throw new Error(`Invalid genome length: expected ${NeuralRacerPolicy.GENOME_SIZE}`);
        }
        let idx = 0;
        const n1 = this.inputSize * this.hiddenSize;
        this.w1 = genome.slice(idx, idx + n1); idx += n1;
        this.b1 = genome.slice(idx, idx + this.hiddenSize); idx += this.hiddenSize;
        const n2 = this.hiddenSize * this.outputSize;
        this.w2 = genome.slice(idx, idx + n2); idx += n2;
        this.b2 = genome.slice(idx, idx + this.outputSize);
    }

    forward(features) {
        const x = Array.isArray(features) ? features : new Array(this.inputSize).fill(0);
        const hidden = new Array(this.hiddenSize);

        for (let h = 0; h < this.hiddenSize; h++) {
            let sum = this.b1[h];
            const offset = h * this.inputSize;
            for (let i = 0; i < this.inputSize; i++) {
                sum += (Number.isFinite(x[i]) ? x[i] : 0) * this.w1[offset + i];
            }
            hidden[h] = Math.tanh(sum);
        }

        const rawOut = new Array(this.outputSize);
        for (let o = 0; o < this.outputSize; o++) {
            let sum = this.b2[o];
            const offset = o * this.hiddenSize;
            for (let h = 0; h < this.hiddenSize; h++) {
                sum += hidden[h] * this.w2[offset + h];
            }
            rawOut[o] = Math.tanh(sum);
        }

        return {
            steer: clamp(rawOut[0], -1, 1),
            throttle: clamp((rawOut[1] + 1) * 0.5, 0, 1),
            jumpCompress: clamp((rawOut[2] + 1) * 0.5, 0, 1),
            retuneStep: rawOut[3] > 0.35 ? 1 : (rawOut[3] < -0.35 ? -1 : 0),
            distortion: clamp((rawOut[4] + 1) * 0.5, 0, 1)
        };
    }

    mutate(rate = 0.15, scale = 0.2, seed = null) {
        const rng = mulberry32(seed ?? (this.seed + 997));
        const genome = this.getGenome().map((w) => {
            if (rng() < rate) {
                return clamp(w + (rng() * 2 - 1) * scale, -3, 3);
            }
            return w;
        });
        return new NeuralRacerPolicy({ seed: this.seed, genome });
    }
}

/**
 * Lightweight evolutionary trainer/selector for NeuralRacerPolicy genomes.
 */
export function evolveRacerGenomes({
    populationSize = 12,
    generations = 5,
    eliteCount = 3,
    mutationRate = 0.18,
    mutationScale = 0.25,
    seed = 42,
    evaluateFn = null
} = {}) {
    const rng = mulberry32(seed);
    let population = Array.from({ length: populationSize }, (_, i) =>
        new NeuralRacerPolicy({ seed: seed + i * 31 })
    );

    const defaultEval = (policy) => {
        const clear = policy.forward([1, 1, 1, 1, 1, 0, 0, 0.8, 0.9, 0.1, 1, 0, 1, 0]);
        const blocked = policy.forward([0, 0.2, 0.1, 0.9, 1, 0.2, 0.3, 0.7, 0.8, 0.2, 1, 0, 1, 0.9]);
        return clear.throttle + Math.abs(blocked.steer) * 0.8 + (blocked.jumpCompress > 0.5 ? 0.4 : 0);
    };
    const scorer = typeof evaluateFn === 'function' ? evaluateFn : defaultEval;

    const history = [];
    let bestPolicy = population[0];
    let bestFitness = -Infinity;

    for (let gen = 0; gen < generations; gen++) {
        const scored = population.map((policy, idx) => ({
            policy,
            fitness: Number(scorer(policy, idx, gen)) || 0
        }));
        scored.sort((a, b) => b.fitness - a.fitness);

        if (scored[0].fitness > bestFitness) {
            bestFitness = scored[0].fitness;
            bestPolicy = scored[0].policy;
        }
        history.push({
            generation: gen,
            bestFitness: scored[0].fitness,
            meanFitness: scored.reduce((s, r) => s + r.fitness, 0) / scored.length
        });

        const elites = scored.slice(0, Math.max(1, Math.min(eliteCount, populationSize)));
        const nextPop = elites.map(e => e.policy);
        while (nextPop.length < populationSize) {
            const parent = elites[Math.floor(rng() * elites.length)].policy;
            nextPop.push(parent.mutate(mutationRate, mutationScale, Math.floor(rng() * 1e6)));
        }
        population = nextPop;
    }

    return { bestPolicy, bestFitness, history, population };
}

export default {
    COMPETENCY_TIERS,
    getCompetencyTierConfig,
    senseWormholeRays,
    NeuralRacerPolicy,
    evolveRacerGenomes
};
