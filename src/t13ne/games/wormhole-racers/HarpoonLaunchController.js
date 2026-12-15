/**
 * HarpoonLaunchController.js
 *
 * In-engine pre-wormhole realspace entry sequence:
 * 1. Deploy electromagnetic/gravitic tether onto the wormhole aperture rim.
 * 2. Share exact coordinates & harmonic tunings on comms.
 * 3. Circular spin-up around the aperture with real-time gravity lensing factor.
 * 4. Resist event-horizon inward pull via tether tension and counter-thrust.
 * 5. Timed disengage release setting entry velocity & angle into the wormhole.
 */

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const normalizeAngle = (angle) => {
    let a = angle % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    return a;
};

export class HarpoonLaunchController {
    constructor(options = {}) {
        this.apertureCenter = {
            x: Number.isFinite(options.apertureCenter?.x) ? options.apertureCenter.x : 0,
            y: Number.isFinite(options.apertureCenter?.y) ? options.apertureCenter.y : 0,
            z: Number.isFinite(options.apertureCenter?.z) ? options.apertureCenter.z : 0
        };
        this.apertureRadius = Number.isFinite(options.apertureRadius) ? Math.max(5, options.apertureRadius) : 40;
        this.eventHorizonRadius = Number.isFinite(options.eventHorizonRadius)
            ? Math.max(1, Math.min(this.apertureRadius * 0.8, options.eventHorizonRadius))
            : 12;
        this.tetherMaxLength = Number.isFinite(options.tetherMaxLength) ? Math.max(this.apertureRadius, options.tetherMaxLength) : 120;
        this.gravityStrength = Number.isFinite(options.gravityStrength) ? Math.max(0.1, options.gravityStrength) : 1.0;
        this.wormholeEnvironment = options.wormholeEnvironment || null;
        this.onCommsBroadcast = typeof options.onCommsBroadcast === 'function' ? options.onCommsBroadcast : null;

        this.tuning = {
            frequency: Number.isFinite(options.tuning?.frequency) ? options.tuning.frequency : 440,
            ratio: Array.isArray(options.tuning?.ratio) ? [...options.tuning.ratio] : [1, 1],
            tonic: options.tuning?.tonic || 'C',
            mode: options.tuning?.mode || 'Ionian'
        };

        this.state = 'idle'; // 'idle' | 'tethered' | 'spinning_up' | 'launched' | 'event_horizon_capture'
        this.shipId = options.shipId || 'player-ship';
        this.tetherDeployed = false;
        this.tetherType = 'electromagnetic_gravitic';
        this.tetherLength = 0;
        this.tetherTension = 0;

        this.orbitRadius = this.apertureRadius;
        this.orbitAngle = 0;
        this.angularVelocity = 0;
        this.gravityLensingFactor = 1.0;
        this.eventHorizonPull = 0;
        this.spinElapsed = 0;
        this.shipPosition = { ...this.apertureCenter };
        this.commsLog = [];
    }

    /**
     * Step 1: Deploy electromagnetic/gravitic tether and share exact coordinates & tunings on comms.
     */
    deployTether({
        shipId,
        shipPosition,
        tetherType = 'electromagnetic_gravitic',
        tuning,
        targetCoords
    } = {}) {
        if (shipId) this.shipId = shipId;
        if (targetCoords) {
            this.apertureCenter = {
                x: Number.isFinite(targetCoords.x) ? targetCoords.x : this.apertureCenter.x,
                y: Number.isFinite(targetCoords.y) ? targetCoords.y : this.apertureCenter.y,
                z: Number.isFinite(targetCoords.z) ? targetCoords.z : this.apertureCenter.z
            };
        }
        if (tuning) {
            this.tuning = {
                frequency: Number.isFinite(tuning.frequency) ? tuning.frequency : this.tuning.frequency,
                ratio: Array.isArray(tuning.ratio) ? [...tuning.ratio] : this.tuning.ratio,
                tonic: tuning.tonic || this.tuning.tonic,
                mode: tuning.mode || this.tuning.mode
            };
        }

        const pos = shipPosition || {
            x: this.apertureCenter.x + this.apertureRadius,
            y: this.apertureCenter.y,
            z: this.apertureCenter.z
        };
        const dx = pos.x - this.apertureCenter.x;
        const dz = pos.z - this.apertureCenter.z;
        const rawDist = Math.hypot(dx, dz);

        this.orbitRadius = clamp(
            rawDist > 0 ? rawDist : this.apertureRadius,
            this.eventHorizonRadius + 2,
            this.tetherMaxLength
        );
        this.orbitAngle = rawDist > 0 ? Math.atan2(dz, dx) : 0;
        this.tetherType = tetherType;
        this.tetherDeployed = true;
        this.tetherLength = this.orbitRadius;
        this.tetherTension = 1.0;
        this.angularVelocity = 0.6;
        this.spinElapsed = 0;
        this.state = 'tethered';

        this._syncShipPosition();
        this.gravityLensingFactor = this.computeGravityLensingFactor(this.orbitRadius);

        const commsPayload = this.shareCommsData({ event: 'tether_deployed' });

        return {
            deployed: true,
            state: this.state,
            tetherType: this.tetherType,
            tetherLength: this.tetherLength,
            orbitRadius: this.orbitRadius,
            orbitAngle: this.orbitAngle,
            gravityLensingFactor: this.gravityLensingFactor,
            commsPayload
        };
    }

    /**
     * Step 2: Share exact aperture coordinates & harmonic tunings on comms.
     */
    shareCommsData(extra = {}) {
        const payload = {
            shipId: this.shipId,
            event: extra.event || 'comms_sync',
            coordinates: { ...this.apertureCenter },
            orbitRadius: this.orbitRadius,
            orbitAngle: this.orbitAngle,
            tuning: {
                frequency: this.tuning.frequency,
                ratio: [...this.tuning.ratio],
                tonic: this.tuning.tonic,
                mode: this.tuning.mode
            },
            gravityLensingFactor: this.gravityLensingFactor,
            state: this.state,
            ...extra
        };
        this.commsLog.push(payload);
        if (this.onCommsBroadcast) {
            this.onCommsBroadcast(payload);
        }
        return payload;
    }

    /**
     * Real-time gravity lensing factor based on proximity to the event horizon and WormholeEnvironment gravity well.
     */
    computeGravityLensingFactor(orbitRadius = this.orbitRadius) {
        const envWell = this.wormholeEnvironment?.getStateAt?.(0)?.gravityWellIntensity ?? 0;
        const effectiveDist = Math.max(1, orbitRadius - this.eventHorizonRadius * 0.5);
        const proximityTerm = (this.gravityStrength * this.apertureRadius) / effectiveDist;
        return Number((1 + proximityTerm * 0.5 + envWell * 0.25).toFixed(6));
    }

    /**
     * Step 3 & 4: Circular spin-up around aperture with real-time gravity lensing & event-horizon pull resistance.
     */
    step(dt = 1 / 60, { thrust = 0, counterPull = 0, spinBoost = 0 } = {}) {
        if (!this.tetherDeployed || this.state === 'launched' || this.state === 'event_horizon_capture') {
            return this.getState();
        }

        const safeDt = Math.max(0, Number(dt) || 0);
        this.state = 'spinning_up';
        this.spinElapsed += safeDt;

        // Real-time gravity lensing amplifies angular spin-up
        this.gravityLensingFactor = this.computeGravityLensingFactor(this.orbitRadius);
        const angularAccel = (0.45 + Math.max(0, spinBoost) * 1.2) * (1 + (this.gravityLensingFactor - 1) * 0.25);
        this.angularVelocity = clamp(this.angularVelocity + angularAccel * safeDt, 0.2, 8.0);
        this.orbitAngle = (this.orbitAngle + this.angularVelocity * safeDt) % (Math.PI * 2);

        // Event-horizon inward pull vs tether tension + pilot counter-pull/thrust
        const clearance = Math.max(0.5, this.orbitRadius - this.eventHorizonRadius);
        this.eventHorizonPull = (this.gravityStrength * 22) / (clearance * 0.15 + 1);
        const resistance = Math.max(0, counterPull) + Math.max(0, thrust) * 0.4 + this.tetherTension * 10;
        const netRadialRate = resistance - this.eventHorizonPull;

        this.orbitRadius = clamp(
            this.orbitRadius + netRadialRate * safeDt,
            this.eventHorizonRadius * 0.5,
            this.tetherMaxLength
        );
        this.tetherLength = this.orbitRadius;

        if (this.orbitRadius <= this.eventHorizonRadius) {
            this.state = 'event_horizon_capture';
            this.tetherDeployed = false;
            this._syncShipPosition();
            this.shareCommsData({ event: 'event_horizon_capture' });
            return this.getState();
        }

        this._syncShipPosition();
        return this.getState();
    }

    /**
     * Step 5: Timed disengage release setting entry velocity & angle into the wormhole.
     */
    disengage({ targetEntryAngle = 0 } = {}) {
        if (!this.tetherDeployed) {
            return {
                released: false,
                reason: this.state === 'event_horizon_capture' ? 'captured_by_event_horizon' : 'tether_not_deployed',
                state: this.state
            };
        }

        this.gravityLensingFactor = this.computeGravityLensingFactor(this.orbitRadius);

        // Tangential unit vector for counter-clockwise orbit around apertureCenter
        const tx = -Math.sin(this.orbitAngle);
        const tz = Math.cos(this.orbitAngle);
        const tangentialAngle = Math.atan2(tz, tx);

        const entrySpeed = this.angularVelocity * this.orbitRadius * (1 + (this.gravityLensingFactor - 1) * 0.35);
        const entryVelocity = {
            x: tx * entrySpeed,
            y: 0,
            z: tz * entrySpeed
        };

        const entryAngle = normalizeAngle(tangentialAngle - targetEntryAngle);
        const alignmentScore = Number(Math.max(0, Math.cos(entryAngle)).toFixed(6));

        this.tetherDeployed = false;
        this.state = 'launched';
        const commsPayload = this.shareCommsData({
            event: 'tether_disengaged',
            entrySpeed,
            entryAngle,
            alignmentScore
        });

        return {
            released: true,
            state: this.state,
            entryVelocity,
            entrySpeed,
            entryAngle,
            alignmentScore,
            gravityLensingFactor: this.gravityLensingFactor,
            orbitAngle: this.orbitAngle,
            commsPayload
        };
    }

    _syncShipPosition() {
        this.shipPosition = {
            x: this.apertureCenter.x + Math.cos(this.orbitAngle) * this.orbitRadius,
            y: this.apertureCenter.y,
            z: this.apertureCenter.z + Math.sin(this.orbitAngle) * this.orbitRadius
        };
    }

    getState() {
        return {
            state: this.state,
            shipId: this.shipId,
            tetherDeployed: this.tetherDeployed,
            tetherType: this.tetherType,
            tetherLength: this.tetherLength,
            orbitRadius: this.orbitRadius,
            orbitAngle: this.orbitAngle,
            angularVelocity: this.angularVelocity,
            tangentialSpeed: this.angularVelocity * this.orbitRadius,
            gravityLensingFactor: this.gravityLensingFactor,
            eventHorizonPull: this.eventHorizonPull,
            shipPosition: { ...this.shipPosition },
            apertureCenter: { ...this.apertureCenter },
            tuning: {
                frequency: this.tuning.frequency,
                ratio: [...this.tuning.ratio],
                tonic: this.tuning.tonic,
                mode: this.tuning.mode
            }
        };
    }
}
