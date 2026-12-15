/**
 * @module Games/WormholeRacers/HyperspacePlaneEnvironment
 * @description Closed parallel-plane hyperspace corridor with rollable floor and ceiling
 * surfaces, shield-roll mid-air flip transitions, dynamic floor-to-ceiling tracking
 * connecting vortices, and competency-tiered HyperspaceRacerAI.
 */

export const COMPETENCY_TIERS = Object.freeze({
    novice: Object.freeze({
        id: 'novice',
        lookAhead: 45,
        jukePrecision: 0.35,
        flipTacticWeight: 0.2,
        riskTolerance: 0.25,
        maxSteer: 14
    }),
    adept: Object.freeze({
        id: 'adept',
        lookAhead: 65,
        jukePrecision: 0.55,
        flipTacticWeight: 0.4,
        riskTolerance: 0.45,
        maxSteer: 18
    }),
    veteran: Object.freeze({
        id: 'veteran',
        lookAhead: 85,
        jukePrecision: 0.72,
        flipTacticWeight: 0.6,
        riskTolerance: 0.6,
        maxSteer: 22
    }),
    elite: Object.freeze({
        id: 'elite',
        lookAhead: 110,
        jukePrecision: 0.88,
        flipTacticWeight: 0.78,
        riskTolerance: 0.75,
        maxSteer: 26
    }),
    apex: Object.freeze({
        id: 'apex',
        lookAhead: 140,
        jukePrecision: 0.98,
        flipTacticWeight: 0.92,
        riskTolerance: 0.9,
        maxSteer: 32
    })
});

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function smoothstep(t) {
    const x = clamp(t, 0, 1);
    return x * x * (3 - 2 * x);
}

/**
 * Closed parallel-plane hyperspace corridor with rollable floor/ceiling surfaces
 * and dynamic floor-to-ceiling tracking connecting vortices.
 */
export class HyperspacePlaneEnvironment {
    constructor({
        halfWidth = 24,
        halfHeight = 8,
        length = 1200,
        flipDuration = 0.45,
        swirlDecay = 0.9,
        lateralFriction = 0.94
    } = {}) {
        this.halfWidth = Number(halfWidth) > 0 ? Number(halfWidth) : 24;
        this.halfHeight = Number(halfHeight) > 0 ? Number(halfHeight) : 8;
        this.length = Number(length) > 0 ? Number(length) : 1200;
        this.flipDuration = Number(flipDuration) > 0 ? Number(flipDuration) : 0.45;
        this.swirlDecay = clamp(Number(swirlDecay) || 0.9, 0.1, 0.999);
        this.lateralFriction = clamp(Number(lateralFriction) || 0.94, 0.1, 0.999);

        this.ships = new Map();
        this.vortices = [];
        this.time = 0;
        this.lastContacts = [];
        this._nextVortexId = 1;
    }

    getSurfaceY(surface = 'floor') {
        return surface === 'ceiling' ? this.halfHeight : -this.halfHeight;
    }

    registerShip(shipId, initialState = {}) {
        const id = String(shipId || `ship-${this.ships.size + 1}`);
        const surface = initialState.surface === 'ceiling' ? 'ceiling' : 'floor';
        const ship = {
            id,
            x: clamp(Number(initialState.x) || 0, -this.halfWidth, this.halfWidth),
            y: Number.isFinite(initialState.y) ? Number(initialState.y) : this.getSurfaceY(surface),
            z: Number(initialState.z) || 0,
            vx: Number(initialState.vx) || 0,
            vy: Number(initialState.vy) || 0,
            vz: Number.isFinite(initialState.vz) ? Number(initialState.vz) : 60,
            radius: Number(initialState.radius) > 0 ? Number(initialState.radius) : 1.2,
            surface,
            flipping: false,
            flipProgress: 0,
            flipFrom: surface,
            flipTo: surface,
            shieldRoll: surface === 'ceiling' ? Math.PI : 0,
            swirlVelocity: 0,
            disruptionTimer: 0
        };
        this.ships.set(id, ship);
        return ship;
    }

    getShip(shipId) {
        return this.ships.get(String(shipId)) || null;
    }

    /**
     * Initiates a shield-roll / mid-air flip transition between floor and ceiling.
     */
    triggerFlip(shipId, { shieldRoll = true } = {}) {
        const ship = this.getShip(shipId);
        if (!ship) {
            return { ok: false, reason: 'ship_not_found' };
        }
        if (ship.flipping) {
            return { ok: false, reason: 'already_flipping', from: ship.flipFrom, to: ship.flipTo };
        }
        const targetSurface = ship.surface === 'floor' ? 'ceiling' : 'floor';
        ship.flipping = true;
        ship.flipProgress = 0;
        ship.flipFrom = ship.surface;
        ship.flipTo = targetSurface;
        ship.shieldRollActive = Boolean(shieldRoll);
        return { ok: true, from: ship.flipFrom, to: ship.flipTo, flipping: true };
    }

    /**
     * Spawns a dynamic connecting vortex spanning floor-to-ceiling (-halfHeight..+halfHeight).
     */
    spawnConnectingVortex({
        id = null,
        x = 0,
        z = 100,
        vx = 0,
        vz = 0,
        radius = 3.2,
        trackingRange = 90,
        trackingSpeed = 12,
        swirlForce = 24
    } = {}) {
        const vortex = {
            id: id ? String(id) : `vortex-${this._nextVortexId++}`,
            x: clamp(Number(x) || 0, -this.halfWidth, this.halfWidth),
            z: Number(z) || 0,
            yMin: -this.halfHeight,
            yMax: this.halfHeight,
            vx: Number(vx) || 0,
            vz: Number(vz) || 0,
            radius: Number(radius) > 0 ? Number(radius) : 3.2,
            trackingRange: Number(trackingRange) > 0 ? Number(trackingRange) : 90,
            trackingSpeed: Number(trackingSpeed) >= 0 ? Number(trackingSpeed) : 12,
            swirlForce: Number(swirlForce) >= 0 ? Number(swirlForce) : 24,
            active: true,
            targetShipId: null
        };
        this.vortices.push(vortex);
        return vortex;
    }

    getVortices() {
        return this.vortices.slice();
    }

    step(dt = 0.016) {
        const safeDt = clamp(Number(dt) || 0.016, 0.001, 0.25);
        this.time += safeDt;
        this.lastContacts = [];

        // 1. Update ships (motion, surface flip, lateral bounds, swirl decay)
        for (const ship of this.ships.values()) {
            ship.x += (ship.vx + ship.swirlVelocity) * safeDt;
            ship.z += ship.vz * safeDt;
            ship.vx *= this.lateralFriction;
            ship.swirlVelocity *= this.swirlDecay;

            if (ship.disruptionTimer > 0) {
                ship.disruptionTimer = Math.max(0, ship.disruptionTimer - safeDt);
            }

            // Clamp lateral bounds
            if (ship.x > this.halfWidth) {
                ship.x = this.halfWidth;
                ship.vx = Math.min(0, ship.vx);
            } else if (ship.x < -this.halfWidth) {
                ship.x = -this.halfWidth;
                ship.vx = Math.max(0, ship.vx);
            }

            // Handle floor <-> ceiling shield-roll flip
            if (ship.flipping) {
                ship.flipProgress = Math.min(1, ship.flipProgress + safeDt / this.flipDuration);
                const eased = smoothstep(ship.flipProgress);
                const fromY = this.getSurfaceY(ship.flipFrom);
                const toY = this.getSurfaceY(ship.flipTo);
                ship.y = fromY + (toY - fromY) * eased;

                const fromRoll = ship.flipFrom === 'ceiling' ? Math.PI : 0;
                const toRoll = ship.flipTo === 'ceiling' ? Math.PI : 0;
                ship.shieldRoll = fromRoll + (toRoll - fromRoll) * eased;

                if (ship.flipProgress >= 1) {
                    ship.flipping = false;
                    ship.surface = ship.flipTo;
                    ship.y = toY;
                    ship.shieldRoll = toRoll;
                }
            } else {
                ship.y = this.getSurfaceY(ship.surface);
            }
        }

        // 2. Update tracking connecting vortices and apply contact disruption
        for (const vortex of this.vortices) {
            if (!vortex.active) continue;

            let nearestShip = null;
            let nearestDist = Infinity;

            for (const ship of this.ships.values()) {
                const dx = ship.x - vortex.x;
                const dz = ship.z - vortex.z;
                const dist = Math.hypot(dx, dz);
                if (dist <= vortex.trackingRange && dist < nearestDist) {
                    nearestDist = dist;
                    nearestShip = ship;
                }
            }

            if (nearestShip) {
                vortex.targetShipId = nearestShip.id;
                const dx = nearestShip.x - vortex.x;
                const dirX = Math.abs(dx) > 0.05 ? Math.sign(dx) : 0;
                vortex.vx = dirX * vortex.trackingSpeed;
            } else {
                vortex.targetShipId = null;
                vortex.vx *= 0.9;
            }

            vortex.x = clamp(
                vortex.x + vortex.vx * safeDt,
                -this.halfWidth + vortex.radius * 0.5,
                this.halfWidth - vortex.radius * 0.5
            );
            vortex.z += vortex.vz * safeDt;

            // Check floor-to-ceiling contact against all ships
            for (const ship of this.ships.values()) {
                const dx = ship.x - vortex.x;
                const dz = ship.z - vortex.z;
                const horizDist = Math.hypot(dx, dz);
                if (horizDist <= vortex.radius + ship.radius) {
                    const pushDir = dx >= 0 ? 1 : -1;
                    ship.vx += pushDir * vortex.swirlForce * 0.65;
                    ship.swirlVelocity += pushDir * vortex.swirlForce;
                    ship.vz = Math.max(15, ship.vz * 0.92);
                    ship.disruptionTimer = Math.max(ship.disruptionTimer, 0.35);

                    this.lastContacts.push({
                        vortexId: vortex.id,
                        shipId: ship.id,
                        surface: ship.surface,
                        swirlApplied: pushDir * vortex.swirlForce
                    });
                }
            }
        }

        return this.getState();
    }

    getState() {
        return {
            time: this.time,
            halfWidth: this.halfWidth,
            halfHeight: this.halfHeight,
            length: this.length,
            ships: Array.from(this.ships.values()).map((s) => ({ ...s })),
            vortices: this.vortices.map((v) => ({ ...v })),
            lastContacts: this.lastContacts.slice()
        };
    }
}

/**
 * Competency-tiered AI for navigating the HyperspacePlaneEnvironment,
 * evaluating high-speed juke lines around tracking vortices and tactical surface flips.
 */
export class HyperspaceRacerAI {
    constructor({ tier = 'veteran', shipId = 'ai-1', preferredSurface = 'floor' } = {}) {
        this.tier = COMPETENCY_TIERS[tier] ? tier : 'veteran';
        this.profile = COMPETENCY_TIERS[this.tier];
        this.shipId = String(shipId);
        this.preferredSurface = preferredSurface === 'ceiling' ? 'ceiling' : 'floor';
    }

    evaluateStep(shipState, environmentState) {
        const halfWidth = Number(environmentState?.halfWidth) || 24;
        const vortices = Array.isArray(environmentState?.vortices) ? environmentState.vortices : [];

        let threat = null;
        let minDz = Infinity;

        for (const v of vortices) {
            if (!v.active) continue;
            const dz = v.z - shipState.z;
            if (dz >= -v.radius && dz <= this.profile.lookAhead && dz < minDz) {
                minDz = dz;
                threat = v;
            }
        }

        if (!threat) {
            // Drift gently toward center or preferred line
            const targetX = 0;
            const steerX = clamp((targetX - shipState.x) * this.profile.jukePrecision, -this.profile.maxSteer, this.profile.maxSteer);
            return {
                tier: this.tier,
                steerX,
                targetX,
                shouldFlip: false,
                threatVortexId: null,
                jukeSide: 'center'
            };
        }

        // Predict vortex lateral position slightly ahead using its tracking velocity
        const timeToImpact = Math.max(0.05, minDz / Math.max(10, shipState.vz || 60));
        const predictedVortexX = clamp(
            threat.x + (threat.vx || 0) * timeToImpact * this.profile.jukePrecision,
            -halfWidth,
            halfWidth
        );

        const clearanceLeft = predictedVortexX - (-halfWidth);
        const clearanceRight = halfWidth - predictedVortexX;
        const jukeSide = clearanceRight >= clearanceLeft ? 'right' : 'left';

        const safeOffset = (threat.radius + (shipState.radius || 1.2) + 2.5) * (0.75 + 0.25 * this.profile.jukePrecision);
        const rawTargetX = jukeSide === 'right'
            ? predictedVortexX + safeOffset
            : predictedVortexX - safeOffset;
        const targetX = clamp(rawTargetX, -halfWidth + 1.5, halfWidth - 1.5);

        const steerX = clamp(
            (targetX - shipState.x) * (1.2 + this.profile.jukePrecision),
            -this.profile.maxSteer,
            this.profile.maxSteer
        );

        // Tactical floor/ceiling flip when vortex is close and lateral margin is tight
        const lateralGap = Math.abs(shipState.x - predictedVortexX);
        const tightMargin = lateralGap < threat.radius + 2.0;
        const closeThreat = minDz < this.profile.lookAhead * 0.45;
        const shouldFlip = Boolean(
            !shipState.flipping &&
            tightMargin &&
            closeThreat &&
            this.profile.flipTacticWeight >= 0.4
        );

        return {
            tier: this.tier,
            steerX,
            targetX,
            shouldFlip,
            threatVortexId: threat.id,
            jukeSide
        };
    }
}
