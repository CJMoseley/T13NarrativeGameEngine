/**
 * @module Games/WormholeRacers/AlternateFlightRacersAI
 * @description Wave 13 Alternate Flight & Surface Racers AI:
 *  - PlanetRallyAI: Rally/motocross AI with terrain crest jump timing, berm/bank carving,
 *    loose-surface drift counter-steering, landing shield-compression cushion, and
 *    rough-terrain line selection compatible with `planetCourse.js`.
 *  - FreeFlightRacerAI: 3D free-flight AI supporting `'atmospheric'` (lift/drag bank-to-turn
 *    pursuit) and `'space'` (6-DOF Newtonian thruster vectoring & inertial braking),
 *    waypoint lead pursuit, and 3D obstacle avoidance.
 *
 * Both classes support `COMPETENCY_TIERS` (`novice`..`apex`) and T13 personality modifiers
 * via `deriveRacerAIProfile`.
 */

import { deriveRacerAIProfile } from './WormholeRacingAI.js';

export const COMPETENCY_TIERS = Object.freeze({
    novice: Object.freeze({
        id: 'novice',
        reactionScale: 0.45,
        precisionScale: 0.45,
        lookaheadTicks: 6,
        errorMargin: 0.28,
        throttleCap: 0.78,
        cushionWindow: 0.35
    }),
    amateur: Object.freeze({
        id: 'amateur',
        reactionScale: 0.62,
        precisionScale: 0.60,
        lookaheadTicks: 10,
        errorMargin: 0.18,
        throttleCap: 0.86,
        cushionWindow: 0.50
    }),
    pro: Object.freeze({
        id: 'pro',
        reactionScale: 0.78,
        precisionScale: 0.76,
        lookaheadTicks: 15,
        errorMargin: 0.10,
        throttleCap: 0.93,
        cushionWindow: 0.70
    }),
    veteran: Object.freeze({
        id: 'veteran',
        reactionScale: 0.90,
        precisionScale: 0.88,
        lookaheadTicks: 20,
        errorMargin: 0.05,
        throttleCap: 0.97,
        cushionWindow: 0.85
    }),
    apex: Object.freeze({
        id: 'apex',
        reactionScale: 1.0,
        precisionScale: 0.98,
        lookaheadTicks: 26,
        errorMargin: 0.015,
        throttleCap: 1.0,
        cushionWindow: 1.0
    })
});

function clamp(v, min, max) {
    const n = Number(v);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
}

function clampUnit(v, fallback = 0.5) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return clamp(n, 0, 1);
}

function resolveCompetency(tier) {
    if (tier && typeof tier === 'object' && tier.id && COMPETENCY_TIERS[tier.id]) {
        return COMPETENCY_TIERS[tier.id];
    }
    const key = String(tier || 'pro').toLowerCase();
    return COMPETENCY_TIERS[key] || COMPETENCY_TIERS.pro;
}

function resolveProfile(options = {}) {
    if (options.profile && options.profile.modifiers) {
        return options.profile;
    }
    return deriveRacerAIProfile({
        name: options.name || 'Alternate Pilot',
        species: options.species || 'human',
        role: options.role || 'pilot',
        leagueTier: options.leagueTier || 'orbital',
        psychosocialState: options.psychosocialState || null,
        psychosocialAdapter: options.psychosocialAdapter || null,
        characterId: options.characterId || null,
        customModifiers: options.customModifiers || options.modifiers || null
    });
}

function vec3Sub(a, b) {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function vec3Add(a, b) {
    return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function vec3Scale(v, s) {
    return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function vec3Dot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
}

function vec3Cross(a, b) {
    return {
        x: a.y * b.z - a.z * b.y,
        y: a.z * b.x - a.x * b.z,
        z: a.x * b.y - a.y * b.x
    };
}

function vec3Len(v) {
    return Math.hypot(v.x, v.y, v.z);
}

function vec3Norm(v) {
    const len = vec3Len(v);
    if (len < 1e-8) return { x: 0, y: 0, z: 0 };
    return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/**
 * Planetary Rally / Motocross AI.
 * Compatible with `planetCourse.js` sections & lanes (`firm`, `loose`, `rubble`).
 */
export class PlanetRallyAI {
    constructor(options = {}) {
        this.competency = resolveCompetency(options.competencyTier || options.tier);
        this.profile = resolveProfile(options);
        this.mods = this.profile.modifiers;
    }

    /**
     * Select best lane from a `planetCourse.js` section's `lanes` array.
     * @param {object} section - Course section `{ id, kind, difficulty, lanes }`
     * @param {object} [state] - Current craft state `{ laneId, speed, riskTolerance }`
     * @returns {object} Selected lane and rationale
     */
    selectRoughTerrainLine(section, state = {}) {
        const lanes = Array.isArray(section?.lanes) ? section.lanes : [];
        if (lanes.length === 0) {
            return { laneId: state.laneId || 'firm', surface: 'firm', speedFactor: 1.0, traversable: true, score: 1 };
        }

        const traversableLanes = lanes.filter(l => l.traversable !== false);
        const candidates = traversableLanes.length > 0 ? traversableLanes : lanes;

        const planningWeight = 0.4 + this.mods.planning * 0.4 + this.competency.precisionScale * 0.2;
        const riskBias = this.mods.riskTaking * (1 - this.competency.precisionScale * 0.5);

        let best = candidates[0];
        let bestScore = -Infinity;

        for (const lane of candidates) {
            const speedScore = Number(lane.speedFactor ?? 0.5) * planningWeight;
            const firmBonus = lane.surface === 'firm' ? 0.35 * this.competency.precisionScale : 0;
            const loosePenalty = lane.surface === 'loose' ? 0.15 * (1 - riskBias) : 0;
            const rubblePenalty = lane.traversable === false ? 2.0 : 0;
            const continuityBonus = lane.id === state.laneId ? 0.05 : 0;
            const score = speedScore + firmBonus - loosePenalty - rubblePenalty + continuityBonus;
            if (score > bestScore) {
                bestScore = score;
                best = lane;
            }
        }

        return {
            laneId: best.id,
            surface: best.surface || 'firm',
            speedFactor: Number(best.speedFactor ?? 1.0),
            traversable: best.traversable !== false,
            score: Number(bestScore.toFixed(4))
        };
    }

    /**
     * Compute rally/motocross control outputs for a single tick.
     * @param {object} state
     * @returns {object} Control command
     */
    step(state = {}) {
        const {
            surface = 'firm',
            slipAngle = 0,          // radians, positive = tail sliding right
            bermAngle = 0,          // radians, positive = banked right
            bermAvailable = false,
            crestDistance = Infinity, // distance/ticks to upcoming terrain crest
            crestSlope = 0,         // upward slope angle (rad)
            airborne = false,
            altitude = 0,
            verticalVelocity = 0,   // negative = descending
            speed = 0,
            targetHeadingDiff = 0,  // radians to next waypoint
            section = null
        } = state;

        const comp = this.competency;
        const mods = this.mods;

        // 1. Rough-terrain line selection (planetCourse.js compatible)
        const selectedLine = section ? this.selectRoughTerrainLine(section, state) : null;
        const effectiveSurface = selectedLine ? selectedLine.surface : surface;

        // 2. Loose-surface drift counter-steering
        const isLoose = effectiveSurface === 'loose' || effectiveSurface === 'rubble';
        const driftGain = isLoose ? (0.85 + mods.reflexes * 0.35) * comp.reactionScale : 0.4 * comp.reactionScale;
        const counterSteer = Math.abs(slipAngle) > 0.04 ? -slipAngle * driftGain : 0;

        // 3. Berm / bank carving
        let bermCarve = 0;
        let bermSpeedBonus = 0;
        if (bermAvailable && Math.abs(bermAngle) > 0.02) {
            const carveSkill = comp.precisionScale * (0.6 + mods.aggression * 0.4);
            bermCarve = clamp(bermAngle * carveSkill, -0.6, 0.6);
            bermSpeedBonus = Math.min(0.18, Math.abs(bermAngle) * 0.25 * carveSkill);
        }

        const steering = clamp(
            targetHeadingDiff * (0.7 + comp.precisionScale * 0.3) + counterSteer + bermCarve,
            -1,
            1
        );

        // 4. Terrain crest jump timing
        const jumpLeadWindow = comp.lookaheadTicks * (0.6 + mods.planning * 0.4);
        const approachingCrest = !airborne && crestDistance <= jumpLeadWindow && crestSlope > 0.1;
        const optimalLaunchZone = crestDistance <= Math.max(1.5, 4 * (1 - comp.errorMargin));
        const jumpPreload = approachingCrest;
        const triggerJump = approachingCrest && optimalLaunchZone && (mods.riskTaking > 0.25 || speed > 0.5);

        // 5. Landing shield-compression cushion
        const descending = airborne && verticalVelocity < -0.2;
        const timeToImpact = descending && verticalVelocity < -0.05 ? altitude / Math.abs(verticalVelocity) : Infinity;
        const cushionTriggerWindow = 0.6 * comp.cushionWindow + 0.15 * mods.defense;
        const shieldCompressionCushion = descending && timeToImpact <= cushionTriggerWindow;
        const cushionStrength = shieldCompressionCushion
            ? clampUnit(0.5 + comp.precisionScale * 0.35 + mods.defense * 0.15)
            : 0;

        // 6. Throttle modulation
        let throttle = comp.throttleCap * (0.75 + mods.aggression * 0.25);
        if (isLoose && Math.abs(slipAngle) > 0.25) {
            throttle *= clamp(1 - Math.abs(slipAngle) * (0.45 - mods.riskTaking * 0.2), 0.35, 1);
        }
        if (shieldCompressionCushion) {
            // Slight throttle stabilization on landing
            throttle = Math.min(throttle, 0.85);
        }
        throttle = clampUnit(throttle + bermSpeedBonus);

        return {
            mode: 'planet-rally',
            throttle,
            steering,
            counterSteer: Number(counterSteer.toFixed(4)),
            bermCarve: Number(bermCarve.toFixed(4)),
            jumpPreload,
            triggerJump,
            shieldCompressionCushion,
            cushionStrength,
            selectedLine,
            competencyTier: comp.id
        };
    }
}

/**
 * 3D Free-Flight Racer AI supporting `'atmospheric'` (lift/drag bank-to-turn)
 * and `'space'` (6-DOF Newtonian thruster vectoring & inertial braking).
 */
export class FreeFlightRacerAI {
    constructor(options = {}) {
        this.environment = options.environment === 'space' ? 'space' : 'atmospheric';
        this.competency = resolveCompetency(options.competencyTier || options.tier);
        this.profile = resolveProfile(options);
        this.mods = this.profile.modifiers;
    }

    /**
     * Compute 3D lead pursuit point for a moving or static waypoint.
     */
    computeLeadPursuit(position, velocity, waypoint, waypointVelocity = { x: 0, y: 0, z: 0 }) {
        const toTarget = vec3Sub(waypoint, position);
        const dist = vec3Len(toTarget);
        const speed = Math.max(1, vec3Len(velocity));
        const leadTime = (dist / speed) * (0.4 + this.competency.precisionScale * 0.6);
        return vec3Add(waypoint, vec3Scale(waypointVelocity, leadTime));
    }

    /**
     * Compute 3D obstacle avoidance vector from nearby spherical obstacles.
     */
    computeObstacleAvoidance(position, obstacles = []) {
        let avoid = { x: 0, y: 0, z: 0 };
        const sensorRange = 18 + this.competency.lookaheadTicks * 1.2 + this.mods.planning * 8;

        for (const obs of obstacles) {
            const obsPos = obs.position || obs;
            const radius = Number(obs.radius ?? 2);
            const delta = vec3Sub(position, obsPos);
            const dist = vec3Len(delta);
            const clearance = dist - radius;
            if (clearance < sensorRange) {
                const dir = dist > 1e-5 ? vec3Scale(delta, 1 / dist) : { x: 0, y: 1, z: 0 };
                const urgency = clamp((sensorRange - clearance) / sensorRange, 0, 1);
                const weight = urgency * urgency * (1.2 + this.mods.reflexes * 0.6) * this.competency.reactionScale;
                avoid = vec3Add(avoid, vec3Scale(dir, weight));
            }
        }
        return avoid;
    }

    /**
     * Step the 3D free-flight AI.
     * @param {object} state
     * @returns {object} Control command
     */
    step(state = {}) {
        const env = state.environment || this.environment;
        const position = state.position || { x: 0, y: 0, z: 0 };
        const velocity = state.velocity || { x: 0, y: 0, z: 0 };
        const forward = vec3Norm(state.forward || { x: 0, y: 0, z: 1 });
        const up = vec3Norm(state.up || { x: 0, y: 1, z: 0 });
        const waypoint = state.waypoint || { x: 0, y: 0, z: 50 };
        const waypointVelocity = state.waypointVelocity || { x: 0, y: 0, z: 0 };
        const obstacles = Array.isArray(state.obstacles) ? state.obstacles : [];
        const maxSpeed = Number(state.maxSpeed ?? 60);

        const leadPoint = this.computeLeadPursuit(position, velocity, waypoint, waypointVelocity);
        const avoidVec = this.computeObstacleAvoidance(position, obstacles);
        const desiredDir = vec3Norm(vec3Add(vec3Norm(vec3Sub(leadPoint, position)), vec3Scale(avoidVec, 1.5)));

        const comp = this.competency;
        const mods = this.mods;

        if (env === 'space') {
            // 6-DOF Newtonian thruster vectoring & inertial braking
            const currentSpeed = vec3Len(velocity);
            const velDir = currentSpeed > 1e-4 ? vec3Scale(velocity, 1 / currentSpeed) : forward;
            const alignment = vec3Dot(velDir, desiredDir);

            // Lateral/drift velocity perpendicular to desiredDir
            const parallelVel = vec3Scale(desiredDir, vec3Dot(velocity, desiredDir));
            const lateralVel = vec3Sub(velocity, parallelVel);
            const lateralSpeed = vec3Len(lateralVel);

            // Inertial braking when misaligned or overspeeding
            const inertialBraking = (alignment < 0.35 && currentSpeed > maxSpeed * 0.25) || lateralSpeed > maxSpeed * 0.3;
            const brakeStrength = inertialBraking
                ? clampUnit((0.5 + comp.precisionScale * 0.5) * (1 - alignment * 0.4))
                : 0;

            // 6-DOF thruster vector: cancel lateral drift + accelerate along desiredDir
            const counterLateral = vec3Scale(lateralVel, -(0.6 + comp.precisionScale * 0.4) / Math.max(1, maxSpeed * 0.2));
            const mainThrust = vec3Scale(desiredDir, comp.throttleCap * (0.75 + mods.aggression * 0.25));
            const thrusterVector = vec3Norm(vec3Add(mainThrust, counterLateral));

            return {
                mode: 'space-6dof',
                thrusterVector,
                throttle: clampUnit(comp.throttleCap * (0.7 + mods.aggression * 0.3)),
                inertialBraking,
                brakeStrength,
                leadPoint,
                avoidanceActive: vec3Len(avoidVec) > 0.05,
                competencyTier: comp.id
            };
        }

        // 'atmospheric': lift/drag bank-to-turn pursuit
        const right = vec3Norm(vec3Cross(forward, up));
        const lateralError = vec3Dot(desiredDir, right);
        const verticalError = vec3Dot(desiredDir, up);

        const bankGain = 0.9 + mods.reflexes * 0.4;
        const bankAngle = clamp(lateralError * bankGain * comp.reactionScale, -1.2, 1.2);
        const pitchInput = clamp(verticalError * (0.8 + comp.precisionScale * 0.4), -1, 1);
        const yawInput = clamp(lateralError * 0.25 * comp.precisionScale, -0.5, 0.5);

        // Energy/drag management: reduce throttle slightly in steep climbs or hard banks
        const bankDragFactor = 1 - Math.abs(bankAngle) * 0.12 * (1 - mods.riskTaking * 0.3);
        const throttle = clampUnit(comp.throttleCap * (0.75 + mods.aggression * 0.25) * bankDragFactor);

        return {
            mode: 'atmospheric-btt',
            throttle,
            bankAngle: Number(bankAngle.toFixed(4)),
            pitchInput: Number(pitchInput.toFixed(4)),
            yawInput: Number(yawInput.toFixed(4)),
            leadPoint,
            avoidanceActive: vec3Len(avoidVec) > 0.05,
            competencyTier: comp.id
        };
    }
}
