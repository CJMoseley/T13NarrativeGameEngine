/**
 * @module Games/WormholeRacers/WormholeFlightController
 * @description Quaternion-native 6-DOF Vortex flight, 360-degree circumferential wall
 * rolling, spherical Shield Compression Slide / Jump / Jump-Cancel boost, and live Engine
 * Mode retuning inside WormholeEnvironment. Guarantees harmonious ships stay inside the
 * vortex without getting kicked out while discordant/unsolid wall collapses can eject.
 */
import * as THREE from 'three';
import { modeNotes } from '../../modules/minigames/adapters/wormhole/wormholeMode.js';
import { buildBasicRacerMesh } from '../../procgen/ships/T13ShipBlueprint.js';
import { SilentOrdealPool, resolveSilentMovementDraw } from './WormholeCombatAndMotionEngine.js';

const _fwdZ = new THREE.Vector3(0, 0, 1);
const _rollQuat = new THREE.Quaternion();
const _pitchQuat = new THREE.Quaternion();
const _frameMat = new THREE.Matrix4();
const _frameQuat = new THREE.Quaternion();

function clamp01(v) {
    return Math.min(1, Math.max(0, v));
}

export class WormholeFlightController {
    /**
     * @param {object} shipBlueprint From createBasicWormholeRacer()
     * @param {object} wormholeEnv Instance of WormholeEnvironment
     * @param {object} [options]
     */
    constructor(shipBlueprint, wormholeEnv, options = {}) {
        this.ship = shipBlueprint;
        this.env = wormholeEnv;
        this.mesh = options.mesh || shipBlueprint.mesh || buildBasicRacerMesh(shipBlueprint);

        this.u = clamp01(options.startU ?? 0.04);
        this.theta = Number.isFinite(options.startTheta) ? options.startTheta : 0;
        this.radialOffset = Number.isFinite(options.startRadialOffset)
            ? options.startRadialOffset
            : Math.max(2, wormholeEnv.getProfileRadiusAt(this.u) - (shipBlueprint.radius || 2.2) - 1.5);
        this.forwardSpeed = Number.isFinite(options.startSpeed) ? options.startSpeed : 180;
        this.radialVelocity = 0;
        this.rollAngularVelocity = 0;

        this.engineMode = options.engineMode || shipBlueprint.engineMode || 'Ionian';
        this.engineTuning = Array.isArray(options.tuning)
            ? [...options.tuning]
            : [...(shipBlueprint.currentTuning?.ratio || [1, 1])];
        this.harmonyThreshold = Number.isFinite(options.harmonyThreshold) ? options.harmonyThreshold : 0.42;

        // Shield slide / jump / jump-cancel state
        this.shieldCompressed = false;
        this._wasCompressed = false;
        this.slideCharge = 0;
        this.jumpCancelTimer = 0;
        this.jumpCancelBoostCount = 0;
        this.shieldJumpCount = 0;

        // Vortex containment, Scoop (Q), Dark Energy Core shear & Wake Coupling state
        this.harmonyScore = 1.0;
        this.inHarmony = true;
        this.ejected = false;
        this.ejectionReason = null;
        this.cumulativeRollRadians = 0;
        this.maxStepWallContacts = 0;
        this.effectiveFriction = 0.25;
        this.scoopActive = Boolean(options.scoopActive);
        this.fuelLevel = Number.isFinite(options.fuelLevel) ? options.fuelLevel : 100;
        this.reactionMass = Number.isFinite(options.reactionMass) ? options.reactionMass : 100;
        this.scoopHarvestTotal = 0;
        this.coreShearExposure = 0;
        this.inDarkEnergyCore = false;
        this.wakeCoupling = {
            rank: 0,
            isLeadShip: true,
            wakeTurbulenceMultiplier: 1.0,
            wakeSmoothingBonus: 0,
            backToFrontRipple: 0
        };

        // Register ship inside wormhole so standing waves & radius respond
        this.shipId = shipBlueprint.id || 'player-racer';
        this._ordealPool = options.ordealPool || new SilentOrdealPool({ seed: options.cardSeed ?? this.shipId });
        this._cardCadenceTimer = 0;
        this._cardCadenceSec = Number(options.cardCadenceSec) || 0.5;
        this.driveCadenceFactor = 1.0;
        this._targetDriveCadenceFactor = 1.0;
        this._lastMovementOrdeal = null;
        this.env.registerShip(this.shipId, {
            u: this.u,
            theta: this.theta,
            wallContactPressure: 0,
            vortexPower: shipBlueprint.vortexPower || 2.5,
            componentFrequencies: shipBlueprint.componentFrequencies || []
        });

        this._syncTransform(0);
    }

    /**
     * Steps through active Mode notes forward (+1) or backward (-1), updating ship & wormhole.
     */
    retuneByStep(delta = 1) {
        const notes = modeNotes(this.engineMode);
        if (!notes.length) return this.engineTuning;
        const curKey = `${this.engineTuning[0]}/${this.engineTuning[1]}`;
        let idx = notes.findIndex(([p, q]) => `${p}/${q}` === curKey);
        if (idx < 0) idx = 0;
        const nextIdx = (idx + delta + notes.length) % notes.length;
        this.engineTuning = [...notes[nextIdx]];
        if (this.ship.currentTuning) this.ship.currentTuning.ratio = [...this.engineTuning];
        if (typeof this.env.retuneEngine === 'function') {
            this.env.retuneEngine(this.engineTuning, this.engineMode);
        }
        return this.engineTuning;
    }

    /**
     * Advances 6-DOF quaternion flight, wall rolling, shield compression mechanics, and
     * harmony-based vortex containment by `dt` seconds.
     */
    step(dt, controls = {}) {
        const stepDt = Math.min(Math.max(0.001, Number(dt) || (1 / 60)), 0.05);
        if (this.ejected) {
            return this.getTelemetry();
        }

        if (controls.retuneDelta) {
            this.retuneByStep(Math.sign(controls.retuneDelta));
        }
        if (controls.toggleScoop) {
            this.scoopActive = !this.scoopActive;
        } else if (controls.scoopActive !== undefined) {
            this.scoopActive = Boolean(controls.scoopActive);
        }

        // 1. Evaluate segment harmony, wake coupling & wiring subharmonics at current position
        const segState = this.env.getStateAt(this.u);
        this.wakeCoupling = typeof this.env.computeWakeCouplingForShip === 'function'
            ? this.env.computeWakeCouplingForShip(this.shipId)
            : this.wakeCoupling;
        const effectiveInstability = (segState.instability || 0) * (this.wakeCoupling?.wakeTurbulenceMultiplier ?? 1.0);
        const wiringRatio = this.ship.wiringSubharmonicFactor || 1.0;
        const wiringDetune = Math.abs(wiringRatio - 1.0) * 0.45;
        const lane = segState.lanes?.find(l => l.id === controls.laneId) || segState.lanes?.[0] || { surface: 'solid', speedFactor: 1.0, shieldHold: true };

        this.harmonyScore = clamp01(
            (segState.consonance * 0.72) +
            (lane.shieldHold ? 0.28 : -0.45) -
            (effectiveInstability * 0.25) -
            wiringDetune
        );
        this.inHarmony = this.harmonyScore >= this.harmonyThreshold && lane.shieldHold !== false;

        // 2. Shield compression slide / release jump / jump-cancel boost (from WormholeRacers.html)
        const wantCompress = Boolean(controls.compressShield);
        if (wantCompress && !this._wasCompressed) {
            if (this.jumpCancelTimer > 0 && this.radialVelocity < -1) {
                // Jump-cancel re-tap: convert upward bounce into forward speed burst!
                this.forwardSpeed += 65;
                this.radialVelocity *= 0.25;
                this.jumpCancelBoostCount++;
                this.jumpCancelTimer = 0;
            }
        }
        if (wantCompress) {
            this.shieldCompressed = true;
            this.slideCharge = Math.min(1.0, this.slideCharge + stepDt * 1.4);
            this.effectiveFriction = 0.06; // slide mode lowers friction
        } else {
            if (this._wasCompressed && this.slideCharge > 0.15) {
                // Release spring jump inward toward vortex center
                this.radialVelocity = -(22 + this.slideCharge * 30);
                this.jumpCancelTimer = 0.45;
                this.shieldJumpCount++;
            }
            this.shieldCompressed = false;
            this.slideCharge = Math.max(0, this.slideCharge - stepDt * 2.5);
            this.effectiveFriction = lane.surface === 'slow' ? 0.55 : (lane.surface === 'fast' ? 0.12 : 0.25);
        }
        this._wasCompressed = wantCompress;
        if (this.jumpCancelTimer > 0) {
            this.jumpCancelTimer = Math.max(0, this.jumpCancelTimer - stepDt);
        }

        // 3. Forward thrust, Molecular Scoop (Q), Dark Energy Core surge & Mode-lane speed multiplier
        const coreState = typeof this.env.getDarkEnergyCoreState === 'function'
            ? this.env.getDarkEnergyCoreState(this.u, this.radialOffset)
            : { inCore: false, corePenetration: 0, speedBoostMultiplier: 1.0, shearRate: 0 };
        this.inDarkEnergyCore = Boolean(coreState.inCore);
        if (this.inDarkEnergyCore) {
            this.coreShearExposure = clamp01(this.coreShearExposure + coreState.shearRate * stepDt);
            if (this.coreShearExposure >= 1.0) {
                this.ejected = true;
                this.ejectionReason = 'dark-energy-core-vaporization';
            }
        } else {
            this.coreShearExposure = clamp01(this.coreShearExposure - 0.25 * stepDt);
        }

        const thrust = Math.max(-1, Math.min(1, Number(controls.thrust ?? 0.6)));
        if (this.scoopActive) {
            const harvestRate = (14 + (this.inDarkEnergyCore ? 12 : 0)) * (0.5 + 0.5 * this.harmonyScore);
            const harvested = harvestRate * stepDt;
            this.fuelLevel = Math.min(100, this.fuelLevel + harvested);
            this.reactionMass = Math.min(100, this.reactionMass + harvested * 0.9);
            this.scoopHarvestTotal = Number((this.scoopHarvestTotal + harvested).toFixed(3));
        } else {
            const burnRate = (0.5 + Math.max(0, thrust) * 0.7) * stepDt;
            this.reactionMass = Math.max(0, this.reactionMass - burnRate);
            this.fuelLevel = Math.max(0, this.fuelLevel - burnRate * 0.6);
        }

        const driveComp = Array.isArray(this.ship?.components)
            ? (this.ship.components.find(c => c.usage === 'vortex-drive' || c.usage === 'engine')
                || this.ship.components.find(c => c.usage === 'thrusters'))
            : null;

        this._cardCadenceTimer -= stepDt;
        if (this._cardCadenceTimer <= 0) {
            this._cardCadenceTimer = this._cardCadenceSec;
            const moveRes = resolveSilentMovementDraw(this._ordealPool, {
                driveComponent: driveComp
            });
            this._targetDriveCadenceFactor = moveRes.driveCadenceFactor;
            this._lastMovementOrdeal = moveRes;
        }
        this.driveCadenceFactor = THREE.MathUtils.lerp(this.driveCadenceFactor, this._targetDriveCadenceFactor, Math.min(1, stepDt * 6));

        const scoopDragFactor = this.scoopActive ? 0.86 : 1.0;
        const fuelThrottle = this.reactionMass > 1 ? 1.0 : 0.45;
        const harmonyAccelBonus = this.inHarmony ? 45 * this.harmonyScore : -30;
        const maxCruise = 420 * (lane.speedFactor || 1.0) * scoopDragFactor * coreState.speedBoostMultiplier * this.driveCadenceFactor * (this.inHarmony ? (0.85 + 0.35 * this.harmonyScore) : 0.7);
        this.forwardSpeed += (thrust * 180 * fuelThrottle * this.driveCadenceFactor + harmonyAccelBonus) * stepDt;
        this.forwardSpeed *= Math.max(0.7, 1 - (this.effectiveFriction * 0.25 + (this.scoopActive ? 0.14 : 0)) * stepDt);
        this.forwardSpeed = Math.max(30, Math.min(maxCruise, this.forwardSpeed));

        // 4. Circumferential wall rolling (unbounded 360-deg+ around vortex interior)
        const rollInput = Math.max(-1, Math.min(1, Number(controls.rollInput ?? controls.steer ?? 0)));
        const targetRollRate = rollInput * (this.shieldCompressed ? 3.2 : 2.4);
        this.rollAngularVelocity = THREE.MathUtils.lerp(this.rollAngularVelocity, targetRollRate, Math.min(1, stepDt * 10));
        const dTheta = this.rollAngularVelocity * stepDt;
        this.theta += dTheta;
        this.cumulativeRollRadians += Math.abs(dTheta);

        // 5. Radial outward vortex gravity vs wall containment
        const shipRadius = this.ship.radius || 2.2;
        const localSample = this.env.sampleWallDisplacement(this.u, this.theta, this.env.globalTime);
        const wallLimit = Math.max(shipRadius + 1, localSample.totalRadius - shipRadius);

        const outwardVortexGravity = 26.0;
        this.radialVelocity += outwardVortexGravity * stepDt;
        this.radialOffset += this.radialVelocity * stepDt;
        if (this.radialOffset < 0) {
            this.radialOffset = 0;
            this.radialVelocity = Math.max(0, this.radialVelocity);
        }

        let wallContactPressure = 0;
        if (this.radialOffset >= wallLimit) {
            const impactSpeed = Math.max(0, this.radialVelocity);
            if (!this.inHarmony && (lane.surface === 'unsolid' || impactSpeed > 18 || Boolean(controls.forceBreach))) {
                // Severe discordant collision or unsolid lane kicks racer out of vortex
                this.ejected = true;
                this.ejectionReason = lane.surface === 'unsolid' ? 'unsolid-fork-collapse' : 'harmonic-discord-breach';
                this.radialOffset = wallLimit + 4;
            } else {
                // In Harmony: magnetic/harmonic shield rides & rolls smoothly along the interior wall!
                this.radialOffset = wallLimit;
                if (this.radialVelocity > 0) {
                    this.radialVelocity = Math.min(0, -impactSpeed * 0.15);
                }
                wallContactPressure = Math.min(1.5, 0.25 + impactSpeed * 0.03);
                this.maxStepWallContacts++;
            }
        }

        // Advance along wormhole & loop orbital runs seamlessly
        const du = (this.forwardSpeed * stepDt) / Math.max(100, this.env.length || 5000);
        this.u = this.env.topology === 'orbital' ? ((this.u + du) % 1.0) : clamp01(this.u + du);

        // Update wormhole ship registration & geometry clock
        this.env.updateShipState(this.shipId, {
            u: this.u,
            theta: this.theta,
            wallContactPressure,
            vortexPower: this.ship.vortexPower,
            componentFrequencies: this.ship.componentFrequencies
        });
        this.env.update(stepDt);

        this._syncTransform(rollInput);
        return this.getTelemetry();
    }

    _syncTransform(rollInput = 0) {
        const frame = this.env.getFrameAt(this.u, 48, this.env.globalTime);
        _frameMat.makeBasis(frame.normal, frame.binormal, frame.tangent);
        _frameQuat.setFromRotationMatrix(_frameMat).normalize();

        const cosT = Math.cos(this.theta);
        const sinT = Math.sin(this.theta);
        this.mesh.position.copy(frame.position)
            .addScaledVector(frame.normal, cosT * this.radialOffset)
            .addScaledVector(frame.binormal, sinT * this.radialOffset);

        // Quaternion orientation aligned cleanly with tunnel frame, rolled to wall normal + banking twist
        _rollQuat.setFromAxisAngle(_fwdZ, this.theta + Math.PI * 0.5);
        _pitchQuat.setFromAxisAngle(_fwdZ, rollInput * 0.18);
        this.mesh.quaternion.copy(_frameQuat).multiply(_rollQuat).multiply(_pitchQuat).normalize();

        if (this.ship?.physics) {
            this.ship.physics.position = { x: this.mesh.position.x, y: this.mesh.position.y, z: this.mesh.position.z };
            this.ship.physics.rotation = { x: this.mesh.quaternion.x, y: this.mesh.quaternion.y, z: this.mesh.quaternion.z, w: this.mesh.quaternion.w };
        }
    }

    getTelemetry() {
        return {
            u: Number(this.u.toFixed(4)),
            theta: Number(this.theta.toFixed(4)),
            radialOffset: Number(this.radialOffset.toFixed(2)),
            forwardSpeed: Number(this.forwardSpeed.toFixed(2)),
            harmonyScore: Number(this.harmonyScore.toFixed(3)),
            inHarmony: this.inHarmony,
            ejected: this.ejected,
            ejectionReason: this.ejectionReason,
            shieldCompressed: this.shieldCompressed,
            shieldJumpCount: this.shieldJumpCount,
            jumpCancelBoostCount: this.jumpCancelBoostCount,
            cumulativeRollDegrees: Number(((this.cumulativeRollRadians * 180) / Math.PI).toFixed(1)),
            effectiveFriction: this.effectiveFriction,
            scoopActive: this.scoopActive,
            fuelLevel: Number(this.fuelLevel.toFixed(2)),
            reactionMass: Number(this.reactionMass.toFixed(2)),
            scoopHarvestTotal: this.scoopHarvestTotal,
            inDarkEnergyCore: this.inDarkEnergyCore,
            coreShearExposure: Number(this.coreShearExposure.toFixed(3)),
            driveCadenceFactor: Number(this.driveCadenceFactor.toFixed(4)),
            wakeCoupling: { ...this.wakeCoupling }
        };
    }

    getInternalOrdealState() {
        return {
            totalDraws: this._ordealPool?.totalDraws || 0,
            totalPlays: this._ordealPool?.totalPlays || 0,
            handSize: this._ordealPool?.hand?.length || 0,
            driveCadenceFactor: Number(this.driveCadenceFactor.toFixed(4)),
            lastMovementOrdeal: this._lastMovementOrdeal
        };
    }
}
