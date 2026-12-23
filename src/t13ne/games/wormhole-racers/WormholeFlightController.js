/**
 * @module Games/WormholeRacers/WormholeFlightController
 * @description Quaternion-native 6-DOF Vortex flight, 360-degree circumferential wall
 * rolling, spherical Shield Compression Slide / Jump / Jump-Cancel boost, and live Engine
 * Mode retuning inside WormholeEnvironment. Guarantees harmonious ships stay inside the
 * vortex without getting kicked out while discordant/unsolid wall collapses can eject.
 */
import * as THREE from 'three';
import { modeNotes, sharedNotes } from '../../modules/minigames/adapters/wormhole/wormholeMode.js';
import { buildBasicRacerMesh } from '../../procgen/ships/T13ShipBlueprint.js';
import { computeCanonicalGeometry } from '../../modules/mechanics/T13GeometryRuntime.js';
import { SilentOrdealPool, resolveSilentMovementDraw } from './WormholeCombatAndMotionEngine.js';
import {
    SELECTABLE_SHIELD_WAVEFORMS,
    computeShieldProfile,
    computeSympatheticResonance,
    deformShieldGeometry,
    normalizeShieldWaveform
} from './ShieldWaveformPhysics.js';

const _fwdZ = new THREE.Vector3(0, 0, 1);
const _rollQuat = new THREE.Quaternion();
const _pitchQuat = new THREE.Quaternion();
const _frameMat = new THREE.Matrix4();
const _frameQuat = new THREE.Quaternion();
const _radialDir = new THREE.Vector3();
const _unitScale = new THREE.Vector3(1, 1, 1);
const SLIDE_CHORD_NODES = [1.125, 1.25, 1.3333, 1.5, 1.6667, 2.0];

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
        this.forwardSpeed = Number.isFinite(options.startSpeed) ? options.startSpeed : 180;
        this.radialVelocity = 0;
        this.rollAngularVelocity = 0;
        this.physicsMode = options.physicsMode || 'spline';
        this.arcLength = Number.isFinite(options.arcLength) ? options.arcLength : Math.max(100, wormholeEnv.length || 5000);
        this.position = new THREE.Vector3();
        this.velocity = new THREE.Vector3();
        this.headingForward = new THREE.Vector3(0, 0, 1);
        this._pendingJumpImpulse = 0;

        this.shipId = shipBlueprint.id || 'player-racer';
        this.env.registerShip(this.shipId, {
            u: this.u,
            theta: this.theta,
            wallContactPressure: 0,
            vortexPower: shipBlueprint.vortexPower || 2.5,
            componentFrequencies: shipBlueprint.componentFrequencies || []
        });

        const initBaseShieldR = Math.max(2.35, shipBlueprint.radius || 2.35);
        const initSample = wormholeEnv.sampleWallDisplacement(this.u, this.theta, wormholeEnv.globalTime || 0);
        const initFrame = wormholeEnv.getFrameAt(this.u, wormholeEnv.frameResolution || 192, wormholeEnv.globalTime || 0);
        const initTidal = (initFrame?.gravity?.tidalAmplitude || 0) * Math.cos(2 * (this.theta - (initFrame?.gravity?.tidalAngle || 0)));
        const initWallR = Math.max(4, (initSample?.totalRadius || wormholeEnv.getProfileRadiusAt(this.u)) + initTidal);
        this.radialOffset = Number.isFinite(options.startRadialOffset)
            ? options.startRadialOffset
            : Math.max(2, initWallR - (initBaseShieldR + 0.15));
        this._visualRadialOffset = this.radialOffset;

        const tunnelOpeningMode = wormholeEnv?.song?.modeName || wormholeEnv?.engineMode || 'Ionian';
        this.engineMode = options.engineMode || tunnelOpeningMode || shipBlueprint.engineMode || 'Ionian';
        if (shipBlueprint && !options.engineMode) {
            shipBlueprint.engineMode = this.engineMode;
        }
        const openingNotes = modeNotes(this.engineMode);
        this.engineTuning = Array.isArray(options.tuning)
            ? [...options.tuning]
            : [...(shipBlueprint.currentTuning?.ratio || openingNotes[0] || [1, 1])];
        this.harmonyThreshold = Number.isFinite(options.harmonyThreshold) ? options.harmonyThreshold : 0.42;
        this.wormholeDangerClass = options.wormholeDangerClass || wormholeEnv?.dangerClass || 'standard';
        this.harmonicMismatchWarning = false;

        // Shield slide / jump / jump-cancel state & unified waveform profile
        this.tuningOverrides = options.tuningOverrides || {};
        this.shieldWaveform = normalizeShieldWaveform(options.shieldWaveform || shipBlueprint.shieldWaveform || 'sine');
        this.overdriveActive = Boolean(options.overdriveActive);
        this.shieldProfile = computeShieldProfile(this.shieldWaveform, {
            overdrive: this.overdriveActive,
            wiringSubharmonicFactor: shipBlueprint.wiringSubharmonicFactor || 1.0
        });
        this.speedMultiplier = 1.0;
        this.sympatheticResonance = 1.0;
        this.dissonanceLevel = 0;
        this.magneticPullForce = 0;
        this.resonantTheta = 0;
        this.slidePitchRatio = 1.0;
        this.slideHarmonicBoost = 0;
        this.slideNodesCrossed = 0;
        this.airborne = false;
        this._detachedTimer = 0;
        this._landingCushionTimer = 0;
        this._landingCushionConsumed = false;
        this._shieldImpactFlare = 0;
        this.bellyAlignment = 1;
        this.contactPressure = 0;
        this._airRollOffset = 0;
        this.centrifugalLoad = 0;
        this.insideLineBonus = 1.0;
        this.grooveAlignment = 1.0;
        this.thrusterBoostActive = false;
        this.wallNoteRatio = 1.0;
        this.wallSolidity = 0.5;
        this.shieldCompressed = false;
        this._wasCompressed = false;
        this.slideCharge = 0;
        this.jumpCancelTimer = 0;
        this.jumpCancelBoostCount = 0;
        this.shieldJumpCount = 0;
        this.surfaceType = 'grip';
        this.inSlipstreamWake = false;
        this.powersliding = false;
        this.engineerAutoTune = Boolean(options.engineerAutoTune);
        const songBpm = Number(wormholeEnv?.song?.bpm) || 140;
        const wireSub = Number(shipBlueprint?.wiringSubharmonicFactor) || 1.0;
        this.relayBpm = Number(options.relayBpm) || Math.max(80, Math.min(220, Math.round(songBpm * wireSub)));
        this.rhythmBeatPhase = 0;
        this.rhythmBoostTimer = 0;
        this.rhythmBoostCount = 0;
        this._lastActionKeyState = { fwd: false, slide: false, ovr: false };
        this.heat = 0;
        this.thermalCapacity = Number.isFinite(Number(options.thermalCapacity))
            ? Number(options.thermalCapacity)
            : (Number(shipBlueprint?.thermalCapacity) || 100);
        this.coolingRate = Number.isFinite(Number(options.coolingRate))
            ? Number(options.coolingRate)
            : (Number(shipBlueprint?.coolingRate) || 18);
        this.overheated = false;
        this.damagedParts = [];

        // Vortex containment, Scoop (Q), Dark Energy Core shear & Wake Coupling state
        this.harmonyScore = 1.0;
        this.inHarmony = true;
        this.ejected = false;
        this.ejectionReason = null;
        this.cumulativeRollRadians = 0;
        this.maxStepWallContacts = 0;
        this._smoothWallPressure = 0.25;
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
        this._ordealPool = options.ordealPool || new SilentOrdealPool({ seed: options.cardSeed ?? this.shipId });
        this._cardCadenceTimer = 0;
        this._cardCadenceSec = Number(options.cardCadenceSec) || 0.5;
        this.driveCadenceFactor = 1.0;
        this._targetDriveCadenceFactor = 1.0;
        this._lastMovementOrdeal = null;

        this._syncTransform(0);
    }

    snapToWall() {
        const baseShieldR = Math.max(2.35, this.ship?.radius || 2.35);
        const spikeMargin = this.overdriveActive ? 0.65 : (this.shieldWaveform === 'sawtooth' ? 0.45 : (this.shieldWaveform === 'square' ? 0.30 : 0.15));
        const effectiveShieldRadius = baseShieldR + spikeMargin;
        const localSample = this.env.sampleWallDisplacement(this.u, this.theta, this.env.globalTime || 0);
        const frameRes = this.env.frameResolution || 192;
        const curFrame = this.env.getFrameAt(this.u, frameRes, this.env.globalTime || 0);
        const tidalMod = (curFrame?.gravity?.tidalAmplitude || 0) * Math.cos(2 * (this.theta - (curFrame?.gravity?.tidalAngle || 0)));
        const actualWallRadius = Math.max(4, localSample.totalRadius + tidalMod);
        const chordMargin = 1.8 + Math.min(6.0, (Number(curFrame?.curvature) || 0) * 4500);
        const wallLimit = Math.max(effectiveShieldRadius + 1, actualWallRadius - effectiveShieldRadius - chordMargin);
        this.radialOffset = wallLimit;
        this._visualRadialOffset = wallLimit;
        this.radialVelocity = 0;
        this.airborne = false;
        this._detachedTimer = 0;
        this._landingCushionTimer = 0;
        this._landingCushionConsumed = false;
        this._shieldImpactFlare = 0;
        this.bellyAlignment = 1;
        this.contactPressure = 0;
        this._airRollOffset = 0;
        this._syncTransform(0);
        this.position.copy(this.mesh.position);
        this.headingForward.set(0, 0, 1).applyQuaternion(this.mesh.quaternion).normalize();
        this.velocity.copy(this.headingForward).multiplyScalar(this.forwardSpeed);
        return this.radialOffset;
    }

    _projectPositionToU(pos, startU, frameRes, gTime) {
        let u = startU;
        const eps = 0.002;
        for (let k = 0; k < 3; k++) {
            const f = this.env.getFrameAt(u, frameRes, gTime);
            const fMinus = this.env.getFrameAt(Math.max(0, u - eps), frameRes, gTime);
            const fPlus = this.env.getFrameAt(Math.min(1, u + eps), frameRes, gTime);
            const duSpan = Math.max(1e-4, Math.min(1, u + eps) - Math.max(0, u - eps));
            const localDsDu = Math.max(100, fPlus.position.distanceTo(fMinus.position) / duSpan);
            const rel = pos.clone().sub(f.position);
            const axialErr = rel.dot(f.tangent);
            const stepU = Math.max(-0.02, Math.min(0.02, axialErr / localDsDu));
            u = this.env.topology === 'orbital'
                ? (((u + stepU) % 1) + 1) % 1
                : clamp01(u + stepU);
            if (Math.abs(axialErr) < 0.25) break;
        }
        return u;
    }

    reclampToLiveWall(rollInput = 0) {
        if (this.ejected) return this.radialOffset;
        const baseShieldR = Math.max(2.35, this.ship?.radius || 2.35);
        const spikeMargin = this.overdriveActive ? 0.65 : (this.shieldWaveform === 'sawtooth' ? 0.45 : (this.shieldWaveform === 'square' ? 0.30 : 0.15));
        const effectiveShieldRadius = baseShieldR + spikeMargin;
        const frameRes = this.env.frameResolution || 192;
        if (this.physicsMode === '3d-inertial') {
            this.u = this._projectPositionToU(this.position, this.u, frameRes, this.env.globalTime || 0);
            const f = this.env.getFrameAt(this.u, frameRes, this.env.globalTime || 0);
            const rel = this.position.clone().sub(f.position);
            const axial = rel.dot(f.tangent);
            const radVec = rel.clone().addScaledVector(f.tangent, -axial);
            const r = radVec.length();
            const nOut = r > 1e-4 ? radVec.clone().divideScalar(r) : f.normal.clone();
            this.theta = Math.atan2(nOut.dot(f.binormal), nOut.dot(f.normal));
            const localSample = this.env.sampleWallDisplacement(this.u, this.theta, this.env.globalTime || 0);
            const tidalMod = (f?.gravity?.tidalAmplitude || 0) * Math.cos(2 * (this.theta - (f?.gravity?.tidalAngle || 0)));
            const actualWallRadius = Math.max(4, localSample.totalRadius + tidalMod);
            const chordMargin = 1.8 + Math.min(6.0, (Number(f?.curvature) || 0) * 4500);
            const wallLimit = Math.max(effectiveShieldRadius + 1, actualWallRadius - effectiveShieldRadius - chordMargin);
            if (r > wallLimit && r > 1e-4) {
                this.position.copy(f.position).addScaledVector(f.tangent, axial).addScaledVector(nOut, wallLimit);
                this.radialOffset = wallLimit;
                this._visualRadialOffset = wallLimit;
                this.mesh.position.copy(this.position);
            }
            return wallLimit;
        }
        const localSample = this.env.sampleWallDisplacement(this.u, this.theta, this.env.globalTime || 0);
        const curFrame = this.env.getFrameAt(this.u, frameRes, this.env.globalTime || 0);
        const tidalMod = (curFrame?.gravity?.tidalAmplitude || 0) * Math.cos(2 * (this.theta - (curFrame?.gravity?.tidalAngle || 0)));
        const actualWallRadius = Math.max(4, localSample.totalRadius + tidalMod);
        const chordMargin = 0.85 + Math.min(2.2, (Number(curFrame?.curvature) || 0) * 1600);
        const wallLimit = Math.max(effectiveShieldRadius + 1, actualWallRadius - effectiveShieldRadius - chordMargin);
        if (this.radialOffset > wallLimit) this.radialOffset = wallLimit;
        if (this._visualRadialOffset > wallLimit) this._visualRadialOffset = wallLimit;
        this._syncTransform(rollInput);
        return wallLimit;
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

    retuneByFifth(direction = 1) {
        const curRatio = (this.engineTuning?.[0] || 1) / (this.engineTuning?.[1] || 1);
        const factor = direction >= 0 ? 1.5 : (4 / 3);
        let nextRatio = curRatio * factor;
        while (nextRatio >= 2.0) nextRatio *= 0.5;
        while (nextRatio < 1.0) nextRatio *= 2.0;
        const p = Math.round(nextRatio * 12);
        const q = 12;
        this.engineTuning = [p, q];
        if (this.ship.currentTuning) this.ship.currentTuning.ratio = [...this.engineTuning];
        if (typeof this.env.retuneEngine === 'function') {
            this.env.retuneEngine(this.engineTuning, this.engineMode);
        }
        return this.engineTuning;
    }

    getSharedNotesWithTunnel() {
        const tunnelMode = this.env?.getStateAt?.(this.u)?.mode
            || this.env?.song?.modeName
            || this.env?.engineMode
            || this.engineMode;
        try {
            const shipNotes = modeNotes(this.engineMode);
            if (this.engineMode === tunnelMode) return shipNotes;
            const tunnelNotes = modeNotes(tunnelMode);
            return sharedNotes(shipNotes, tunnelNotes);
        } catch {
            return [];
        }
    }

    setShieldWaveform(waveform = 'sine') {
        this.shieldWaveform = normalizeShieldWaveform(waveform);
        if (this.ship) this.ship.shieldWaveform = this.shieldWaveform;
        const tuningRatio = this.engineTuning?.[1] ? (this.engineTuning[0] / this.engineTuning[1]) : 1.0;
        const ov = this.tuningOverrides || {};
        if (Number.isFinite(Number(ov.thermalCapacity))) {
            this.thermalCapacity = Math.max(20, Number(ov.thermalCapacity));
        }
        if (Number.isFinite(Number(ov.coolingRate))) {
            this.coolingRate = Math.max(2, Number(ov.coolingRate));
        }
        if (this.overheated) {
            this.overdriveActive = false;
            if (this.heat <= this.thermalCapacity * 0.45) {
                this.overheated = false;
            }
        }
        this.shieldProfile = computeShieldProfile(this.shieldWaveform, {
            overdrive: this.overdriveActive,
            tuningRatio,
            wiringSubharmonicFactor: ov.wiringSubharmonicFactor ?? (this.ship?.wiringSubharmonicFactor || 1.0)
        });
        if (ov.overrideShieldStats) {
            for (const statKey of ['traction', 'bounciness', 'hardness', 'rotationSpeed', 'attackSpikes', 'slideSpeed']) {
                if (Number.isFinite(Number(ov[statKey]))) {
                    this.shieldProfile[statKey] = Number(ov[statKey]);
                }
            }
        }
        return this.shieldWaveform;
    }

    cycleShieldWaveform(delta = 1) {
        const idx = SELECTABLE_SHIELD_WAVEFORMS.indexOf(this.shieldWaveform);
        const nextIdx = ((idx < 0 ? 0 : idx) + delta + SELECTABLE_SHIELD_WAVEFORMS.length) % SELECTABLE_SHIELD_WAVEFORMS.length;
        return this.setShieldWaveform(SELECTABLE_SHIELD_WAVEFORMS[nextIdx]);
    }

    setOverdrive(active) {
        this.overdriveActive = Boolean(active);
        const tuningRatio = this.engineTuning?.[1] ? (this.engineTuning[0] / this.engineTuning[1]) : 1.0;
        const ov = this.tuningOverrides || {};
        if (Number.isFinite(Number(ov.thermalCapacity))) {
            this.thermalCapacity = Math.max(20, Number(ov.thermalCapacity));
        }
        if (Number.isFinite(Number(ov.coolingRate))) {
            this.coolingRate = Math.max(2, Number(ov.coolingRate));
        }
        if (this.overheated) {
            this.overdriveActive = false;
            if (this.heat <= this.thermalCapacity * 0.45) {
                this.overheated = false;
            }
        }
        this.shieldProfile = computeShieldProfile(this.shieldWaveform, {
            overdrive: this.overdriveActive,
            tuningRatio,
            wiringSubharmonicFactor: ov.wiringSubharmonicFactor ?? (this.ship?.wiringSubharmonicFactor || 1.0)
        });
        if (ov.overrideShieldStats) {
            for (const statKey of ['traction', 'bounciness', 'hardness', 'rotationSpeed', 'attackSpikes', 'slideSpeed']) {
                if (Number.isFinite(Number(ov[statKey]))) {
                    this.shieldProfile[statKey] = Number(ov[statKey]);
                }
            }
        }
        return this.overdriveActive;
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
        if (controls.shieldWaveform) {
            this.setShieldWaveform(controls.shieldWaveform);
        } else if (controls.cycleWaveform) {
            this.cycleShieldWaveform(Math.sign(controls.cycleWaveform) || 1);
        }
        if (controls.toggleOverdrive) {
            this.setOverdrive(!this.overdriveActive);
        } else if (controls.overdriveActive !== undefined || controls.overdrive !== undefined) {
            this.setOverdrive(Boolean(controls.overdriveActive ?? controls.overdrive));
        }
        if (controls.toggleScoop) {
            this.scoopActive = !this.scoopActive;
        } else if (controls.scoopActive !== undefined) {
            this.scoopActive = Boolean(controls.scoopActive);
        }

        const tuningRatio = this.engineTuning?.[1] ? (this.engineTuning[0] / this.engineTuning[1]) : 1.0;
        const ov = this.tuningOverrides || {};
        if (Number.isFinite(Number(ov.thermalCapacity))) {
            this.thermalCapacity = Math.max(20, Number(ov.thermalCapacity));
        }
        if (Number.isFinite(Number(ov.coolingRate))) {
            this.coolingRate = Math.max(2, Number(ov.coolingRate));
        }
        if (this.overheated) {
            this.overdriveActive = false;
            if (this.heat <= this.thermalCapacity * 0.45) {
                this.overheated = false;
            }
        }
        this.shieldProfile = computeShieldProfile(this.shieldWaveform, {
            overdrive: this.overdriveActive,
            tuningRatio,
            wiringSubharmonicFactor: ov.wiringSubharmonicFactor ?? (this.ship?.wiringSubharmonicFactor || 1.0)
        });
        if (ov.overrideShieldStats) {
            for (const statKey of ['traction', 'bounciness', 'hardness', 'rotationSpeed', 'attackSpikes', 'slideSpeed']) {
                if (Number.isFinite(Number(ov[statKey]))) {
                    this.shieldProfile[statKey] = Number(ov[statKey]);
                }
            }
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

        this.resonantTheta = ((this.u * Math.PI * 10) % (Math.PI * 2));
        const grooveDist = Math.abs(Math.atan2(Math.sin(this.theta - this.resonantTheta), Math.cos(this.theta - this.resonantTheta)));
        this.wallSolidity = clamp01(
            0.5 + 0.5 * (Math.sin(this.u * 320.0 + Math.sin(this.theta * 3.0) * 1.8) * Math.cos(this.theta * 4.0 + Math.cos(this.u * 140.0) * 1.4))
        );
        const soliditySpeedMod = this.overdriveActive
            ? (1.12 - this.wallSolidity * 0.22)
            : (0.88 + this.wallSolidity * 0.27);
        this.grooveAlignment = clamp01(1 - (grooveDist / Math.PI));

        const modeNoteList = modeNotes(this.engineMode);
        if (modeNoteList.length > 0) {
            const normTheta = (((this.theta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
            const notePair = modeNoteList[Math.floor(normTheta * modeNoteList.length) % modeNoteList.length];
            this.wallNoteRatio = Number((notePair[0] / notePair[1]).toFixed(4));
        }

        const baseConsonance = clamp01(
            (segState.consonance * 0.72) +
            (lane.shieldHold ? 0.28 : -0.45) -
            (effectiveInstability * 0.25) -
            wiringDetune
        );
        this.harmonyScore = clamp01(baseConsonance * 0.35 + this.grooveAlignment * 0.65);
        this.inHarmony = this.harmonyScore >= this.harmonyThreshold && lane.shieldHold !== false;

        // 2. Shield compression slide / guitar-style pitch-bend / release jump / jump-cancel boost
        const wantCompress = Boolean(controls.compressShield);
        if (!wantCompress) {
            this._landingCushionConsumed = false;
        }
        if (this.airborne && ((wantCompress && !this._wasCompressed) || (!wantCompress && this._wasCompressed))) {
            this._landingCushionTimer = 0.38;
        }
        this._landingCushionTimer = Math.max(0, this._landingCushionTimer - stepDt);
        this._shieldImpactFlare = Math.max(0, this._shieldImpactFlare - stepDt * 2.2);
        const rollInput = Math.max(-1, Math.min(1, Number(controls.rollInput ?? controls.steer ?? 0)));
        if (wantCompress && !this._wasCompressed) {
            if (this.jumpCancelTimer > 0 && this.radialVelocity < -1) {
                // Jump-cancel re-tap: convert upward bounce into forward speed burst!
                this.forwardSpeed += 65 + this.slideHarmonicBoost * 55;
                this.radialVelocity *= 0.25;
                this.jumpCancelBoostCount++;
                this.jumpCancelTimer = 0;
            }
        }
        if (wantCompress) {
            this.shieldCompressed = true;
            this.slideCharge = Math.min(1.0, this.slideCharge + stepDt * 1.4);
            const prevPitch = this.slidePitchRatio;
            const glideRate = this.shieldProfile.slideSpeed * (0.55 + 0.55 * Math.abs(rollInput));
            this.slidePitchRatio = Math.min(2.0, this.slidePitchRatio + stepDt * glideRate);
            for (const node of SLIDE_CHORD_NODES) {
                if (prevPitch < node && this.slidePitchRatio >= node) {
                    this.slideHarmonicBoost = Math.min(1.5, this.slideHarmonicBoost + 0.32 * this.shieldProfile.slideSpeed);
                    this.slideNodesCrossed++;
                }
            }
            this.effectiveFriction = Math.max(0.03, 0.08 / Math.max(0.5, this.shieldProfile.slideSpeed));
        } else {
            if (this._wasCompressed && this.slideCharge > 0.08) {
                // Release spring jump inward toward vortex center (scaled by hardness & bounciness)
                const launchPower = 62 + this.slideCharge * 45 * (0.75 + 0.35 * this.shieldProfile.hardness);
                this.radialVelocity = -launchPower;
                this._pendingJumpImpulse = launchPower;
                this.forwardSpeed += this.slideHarmonicBoost * (42 + 28 * this.shieldProfile.slideSpeed);
                this.jumpCancelTimer = 0.45;
                this.shieldJumpCount++;
            }
            this.shieldCompressed = false;
            this.slideCharge = Math.max(0, this.slideCharge - stepDt * 2.5);
            this.slidePitchRatio = Math.max(1.0, this.slidePitchRatio - stepDt * 1.6);
            this.slideHarmonicBoost = Math.max(0, this.slideHarmonicBoost - stepDt * 0.9);
            this.effectiveFriction = lane.surface === 'slow' ? 0.55 : (lane.surface === 'fast' ? 0.12 : 0.25);
        }
        this._wasCompressed = wantCompress;
        if (this.jumpCancelTimer > 0) {
            this.jumpCancelTimer = Math.max(0, this.jumpCancelTimer - stepDt);
        }

        // 2b. Unified sympathetic resonance & Overdrive distortion speed spread (0.4x - 2.6x)
        const resonanceRes = computeSympatheticResonance({
            segConsonance: Number.isFinite(Number(ov.consonanceOverride)) ? Number(ov.consonanceOverride) : this.harmonyScore,
            engineTuning: this.engineTuning,
            componentFrequencies: this.ship?.componentFrequencies || [],
            wiringSubharmonicFactor: ov.wiringSubharmonicFactor ?? wiringRatio,
            shieldProfile: this.shieldProfile,
            overdriveActive: this.overdriveActive,
            slidePitchRatio: this.slidePitchRatio,
            laneSpeedFactor: lane.speedFactor || 1.0,
            minSpeedMultiplier: ov.minSpeedMultiplier,
            maxCleanMultiplier: ov.maxCleanMultiplier,
            maxOverdriveMultiplier: ov.maxOverdriveMultiplier,
            magneticPullGain: ov.magneticPullGain
        });
        this.sympatheticResonance = resonanceRes.sympatheticResonance;
        this.dissonanceLevel = resonanceRes.dissonance;
        this.speedMultiplier = resonanceRes.speedMultiplier;
        this.magneticPullForce = resonanceRes.magneticPullStrength;

        // 2c. Thermal buildup from Overdrive distortion & Heat Sink cooldown
        if (this.overdriveActive) {
            const heatGain = (20 + this.dissonanceLevel * 28) * stepDt;
            this.heat = Math.min(this.thermalCapacity, this.heat + heatGain);
            if (this.heat >= this.thermalCapacity) {
                this.overheated = true;
                this.overdriveActive = false;
                if (!this.damagedParts.includes('shield-emitter')) {
                    this.damagedParts.push('shield-emitter');
                }
            }
        } else {
            const coolMult = this.airborne ? 1.15 : 1.0;
            this.heat = Math.max(0, this.heat - this.coolingRate * coolMult * stepDt);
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
        this.thrusterBoostActive = Boolean(controls.thrusterBoost);
        const thrusterAccel = this.thrusterBoostActive ? 220 : 0;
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
        const harmonyAccelBonus = this.overdriveActive
            ? (this.dissonanceLevel >= 0.42 ? 85 * this.dissonanceLevel : -28 * this.sympatheticResonance)
            : (this.inHarmony ? 55 * this.sympatheticResonance : -32);
        const isGrounded = !this.airborne;
        const baseCruise = Number.isFinite(Number(ov.baseCruiseSpeed)) ? Number(ov.baseCruiseSpeed) : 360;
        const maxCruise = (baseCruise + (this.thrusterBoostActive ? 140 : 0)) * (lane.speedFactor || 1.0) * scoopDragFactor * coreState.speedBoostMultiplier * this.driveCadenceFactor * this.speedMultiplier * this.insideLineBonus * (isGrounded ? soliditySpeedMod : 1.0);

        if (this.physicsMode === '3d-inertial') {
            return this._step3DInertial(stepDt, controls, {
                lane,
                coreState,
                ov,
                soliditySpeedMod,
                thrust,
                rollInput,
                wantCompress,
                fuelThrottle,
                maxCruise,
                harmonyAccelBonus,
                thrusterAccel
            });
        }
        if (isGrounded) {
            const accelRate = thrust >= 0 ? (thrust * 320 * fuelThrottle * this.driveCadenceFactor * Math.max(0.65, this.speedMultiplier * 0.72)) : (thrust * 420);
            this.forwardSpeed += (accelRate + thrusterAccel + harmonyAccelBonus) * stepDt;
            this.forwardSpeed *= Math.max(0.7, 1 - (this.effectiveFriction * 0.25 + (this.scoopActive ? 0.14 : 0)) * stepDt);
            if (this.forwardSpeed > maxCruise) {
                this.forwardSpeed = THREE.MathUtils.lerp(this.forwardSpeed, maxCruise, Math.min(1, stepDt * 3.5));
            }
            this.forwardSpeed = Math.max(30, this.forwardSpeed);
        } else {
            // Airborne / Flying: Overdrive & shield rolling cannot accelerate without wall contact,
            // and turning Overdrive off in mid-air NEVER brakes ballistic momentum.
            const airThrusterCap = (baseCruise + 140) * coreState.speedBoostMultiplier;
            if (this.thrusterBoostActive && this.forwardSpeed < airThrusterCap) {
                this.forwardSpeed = Math.min(airThrusterCap, this.forwardSpeed + thrusterAccel * stepDt);
            }
            this.forwardSpeed *= Math.max(0.9, 1 - (0.025 + (this.scoopActive ? 0.10 : 0)) * stepDt);
            this.forwardSpeed = Math.max(30, Math.min(baseCruise * 3.0, this.forwardSpeed));
        }

        // 4. Circumferential wall rolling (grounded) vs inertial reaction-thruster air-control (airborne)
        const targetRollRate = isGrounded
            ? rollInput * (this.shieldCompressed ? 4.2 : 3.4) * this.shieldProfile.rotationSpeed
            : rollInput * 1.15;
        let magneticTorque = 0;
        if (isGrounded && this.magneticPullForce > 0.01 && grooveDist < 1.35) {
            const deltaTheta = Math.atan2(Math.sin(this.resonantTheta - this.theta), Math.cos(this.resonantTheta - this.theta));
            magneticTorque = deltaTheta * this.magneticPullForce * 2.2 * (1 - grooveDist / 1.35);
        }
        const rollDamp = isGrounded ? 12 : 2.5;
        this.rollAngularVelocity = THREE.MathUtils.lerp(this.rollAngularVelocity, targetRollRate + magneticTorque, Math.min(1, stepDt * rollDamp));
        const dTheta = this.rollAngularVelocity * stepDt;
        this.theta += dTheta;
        this.cumulativeRollRadians += Math.abs(dTheta);

        // 5. Radial outward Dark Energy Core repulsion + curvature centrifugal launch vs force-based wall contact
        const baseShieldR = Math.max(2.35, this.ship.radius || 2.35);
        const spikeMargin = this.overdriveActive ? 0.65 : (this.shieldWaveform === 'sawtooth' ? 0.45 : (this.shieldWaveform === 'square' ? 0.30 : 0.15));
        const effectiveShieldRadius = baseShieldR + spikeMargin;
        const localSample = this.env.sampleWallDisplacement(this.u, this.theta, this.env.globalTime);
        const frameRes = this.env.frameResolution || 192;
        const curFrame = this.env.getFrameAt(this.u, frameRes, this.env.globalTime);
        const tidalMod = (curFrame?.gravity?.tidalAmplitude || 0) * Math.cos(2 * (this.theta - (curFrame?.gravity?.tidalAngle || 0)));
        const actualWallRadius = Math.max(4, localSample.totalRadius + tidalMod);
        const curvature = Number(curFrame?.curvature) || 0;
        const chordMargin = 0.45 + Math.min(2.2, curvature * 1400);
        const wallLimit = Math.max(effectiveShieldRadius + 1, actualWallRadius - effectiveShieldRadius - chordMargin);
        let centrifugalPull = 0;
        this.insideLineBonus = 1.0;
        if (curvature > 1e-5 && curFrame?.curvatureNormal) {
            _radialDir.copy(curFrame.normal).multiplyScalar(Math.cos(this.theta))
                .addScaledVector(curFrame.binormal, Math.sin(this.theta));
            const align = _radialDir.dot(curFrame.curvatureNormal);
            if (align > 0) {
                const maxBonus = Number.isFinite(Number(ov.insideLineBonusMax)) ? Number(ov.insideLineBonusMax) : 0.35;
                this.insideLineBonus = 1 + Math.min(maxBonus, align * curvature * this.radialOffset * 0.65);
            }
            const centScale = Number.isFinite(Number(ov.centrifugalScale)) ? Number(ov.centrifugalScale) : 0.48;
            const rawCentrifugal = (this.forwardSpeed * this.forwardSpeed * curvature) * centScale * align;
            const outGrav = Number.isFinite(Number(ov.outwardGravity)) ? Number(ov.outwardGravity) : 42.0;
            const adhesion = outGrav + this.shieldProfile.traction * 48 * (this.shieldCompressed ? 0.55 : 1.0);
            if (rawCentrifugal > adhesion) {
                centrifugalPull = -(rawCentrifugal - adhesion);
            }
            // Lateral curve-throw torque pushes ship toward the outside wall on sharp high-speed bends
            const tangentDir = curFrame.normal.clone().multiplyScalar(-Math.sin(this.theta))
                .addScaledVector(curFrame.binormal, Math.cos(this.theta));
            const sideAlign = tangentDir.dot(curFrame.curvatureNormal);
            this.rollAngularVelocity += -(this.forwardSpeed * this.forwardSpeed * curvature) * 0.0025 * sideAlign * stepDt;
            // Positive G = pressed into the wall (outside of curve / upward valley, align < 0)
            // Negative G = unloaded / lifted off the wall (inside of curve / downward crest, align > 0)
            this.centrifugalLoad = Number((-rawCentrifugal).toFixed(2));
        } else {
            this.centrifugalLoad = 0;
        }

        const outwardVortexGravity = Number.isFinite(Number(ov.outwardGravity)) ? Number(ov.outwardGravity) : 42.0;
        const normR = clamp01(this.radialOffset / Math.max(1, actualWallRadius));
        const safeNormR = Math.max(0.20, normR);
        const coreRepulsion = Math.min(outwardVortexGravity * 25, outwardVortexGravity / (safeNormR * safeNormR));
        const slideWallRepel = this.shieldCompressed ? (-outwardVortexGravity * 0.22) : 0;
        const thrusterLift = this.thrusterBoostActive && this.airborne ? -18.0 : 0;
        this.radialVelocity += (coreRepulsion + slideWallRepel + centrifugalPull + thrusterLift) * stepDt;
        this.radialOffset += this.radialVelocity * stepDt;
        if (this.radialOffset < 0) {
            this.radialOffset = 0;
            this.radialVelocity = Math.max(0, this.radialVelocity);
        }

        let wallContactPressure = 0;
        if (this.radialOffset >= wallLimit) {
            const impactSpeed = Math.max(0, this.radialVelocity);
            const sharedCount = this.getSharedNotesWithTunnel().length;
            const envInstability = Number(this.env?.getStateAt?.(this.u)?.instability ?? lane.instability ?? 0);
            const isExtremeWormhole = this.wormholeDangerClass === 'extreme' || envInstability >= 0.82;
            this.harmonicMismatchWarning = sharedCount === 0;
            if ((sharedCount === 0 && !this.overdriveActive && isExtremeWormhole && (lane.surface === 'unsolid' || impactSpeed > 18)) || Boolean(controls.forceBreach)) {
                // Only eject on zero shared notes inside extreme/unstable wormholes (or explicit forceBreach)
                this.ejected = true;
                this.ejectionReason = lane.surface === 'unsolid' ? 'unsolid-fork-collapse' : 'harmonic-discord-breach';
                this.radialOffset = wallLimit + 4;
            } else {
                if (sharedCount === 0 && !isExtremeWormhole) {
                    // Standard raceway: keep ship contained with harmonic drag & shield heat instead of instant ejection
                    this.forwardSpeed *= Math.max(0.88, 1 - 0.35 * stepDt);
                    this.heat += 14 * stepDt;
                }
                // Force-based non-penetrating shield-on-wall contact
                this.radialOffset = wallLimit;
                if (this.radialVelocity > 0) {
                    if (impactSpeed > 12.0) {
                        const restitution = 0.08 + this.shieldProfile.bounciness * 0.36;
                        this.radialVelocity = Math.min(0, -impactSpeed * restitution);
                    } else {
                        this.radialVelocity = 0;
                    }
                }
                wallContactPressure = Math.min(1.5, 0.25 + impactSpeed * 0.03);
                this.maxStepWallContacts++;
            }
        }
        const gapToWall = wallLimit - this.radialOffset;
        if (gapToWall <= 0.5 && this.radialVelocity >= -2.0) {
            this._detachedTimer = 0;
            this.airborne = false;
        } else if (this.radialVelocity < -10.0) {
            // Active jump or strong centrifugal launch enters FLYING immediately
            this._detachedTimer = 0.2;
            this.airborne = true;
        } else if (gapToWall > 2.2) {
            this._detachedTimer += stepDt;
            if (this._detachedTimer >= 0.12) {
                this.airborne = true;
            }
        } else {
            // Minor standing-wave surface ripple (< 2.2u) — stay grounded without flickering
            this._detachedTimer = Math.max(0, this._detachedTimer - stepDt * 2);
        }
        this._visualRadialOffset = Math.min(
            wallLimit,
            THREE.MathUtils.lerp(
                Number.isFinite(this._visualRadialOffset) ? this._visualRadialOffset : this.radialOffset,
                this.radialOffset,
                Math.min(1, stepDt * 12)
            )
        );

        // Advance along wormhole & loop orbital runs seamlessly
        const du = (this.forwardSpeed * stepDt) / Math.max(100, this.arcLength || this.env.length || 5000);
        this.u = this.env.topology === 'orbital' ? ((this.u + du) % 1.0) : clamp01(this.u + du);

        // Update wormhole ship registration & geometry clock
        const targetPressure = this.airborne ? 0 : Math.max(0.25, wallContactPressure);
        this._smoothWallPressure = THREE.MathUtils.lerp(
            Number.isFinite(this._smoothWallPressure) ? this._smoothWallPressure : targetPressure,
            targetPressure,
            Math.min(1, stepDt * 6)
        );
        this.contactPressure = this._smoothWallPressure;
        this.env.updateShipState(this.shipId, {
            u: this.u,
            theta: this.theta,
            wallContactPressure: this._smoothWallPressure,
            vortexPower: this.ship.vortexPower,
            componentFrequencies: this.ship.componentFrequencies,
            shieldWaveform: this.shieldWaveform,
            overdriveActive: this.overdriveActive,
            attackSpikes: this.shieldProfile.attackSpikes
        });
        if (!controls.skipEnvUpdate) {
            this.env.update(stepDt);
        }

        this._updateShieldVisuals(stepDt, baseShieldR, dTheta);
        this._syncTransform(rollInput);
        return this.getTelemetry();
    }

    _step3DInertial(stepDt, controls, ctx) {
        const {
            lane,
            coreState,
            ov,
            soliditySpeedMod,
            thrust,
            rollInput,
            fuelThrottle,
            maxCruise,
            harmonyAccelBonus,
            thrusterAccel
        } = ctx;
        const frameRes = this.env.frameResolution || 192;
        const gTime = this.env.globalTime || 0;

        // A. Project current 3D position onto nearest tunnel spline frame
        this.u = this._projectPositionToU(this.position, this.u, frameRes, gTime);
        let frame = this.env.getFrameAt(this.u, frameRes, gTime);

        const relPos = this.position.clone().sub(frame.position);
        const axial = relPos.dot(frame.tangent);
        const radVec = relPos.clone().addScaledVector(frame.tangent, -axial);
        const r = radVec.length();
        const nOut = r > 1e-4 ? radVec.clone().divideScalar(r) : frame.normal.clone();
        const localUp = nOut.clone().negate();
        this.theta = Math.atan2(nOut.dot(frame.binormal), nOut.dot(frame.normal));
        this.radialOffset = r;

        const baseShieldR = Math.max(2.35, this.ship.radius || 2.35);
        const spikeMargin = this.overdriveActive ? 0.65 : (this.shieldWaveform === 'sawtooth' ? 0.45 : (this.shieldWaveform === 'square' ? 0.30 : 0.15));
        const effectiveShieldRadius = baseShieldR + spikeMargin;
        const localSample = this.env.sampleWallDisplacement(this.u, this.theta, gTime);
        const tidalMod = (frame?.gravity?.tidalAmplitude || 0) * Math.cos(2 * (this.theta - (frame?.gravity?.tidalAngle || 0)));
        const actualWallRadius = Math.max(4, localSample.totalRadius + tidalMod);
        const curvature = Number(frame?.curvature) || 0;
        const chordMargin = 0.45 + Math.min(2.2, curvature * 1400);
        const wallLimit = Math.max(effectiveShieldRadius + 1, actualWallRadius - effectiveShieldRadius - chordMargin);

        // B. Free ship heading on the local wall tangent plane (no tunnel-axis lock unless autoPilot is ON)
        if (!this.airborne) {
            this.headingForward.addScaledVector(nOut, -this.headingForward.dot(nOut));
            if (this.headingForward.lengthSq() < 1e-6) {
                this.headingForward.copy(frame.tangent);
            } else {
                this.headingForward.normalize();
            }
            this._airRollOffset = THREE.MathUtils.lerp(this._airRollOffset || 0, 0, Math.min(1, stepDt * 8));
        } else {
            const airYaw = Number(controls.airYaw) || 0;
            const airPitch = Number(controls.airPitch) || 0;
            if (Math.abs(airYaw) > 1e-5) {
                _rollQuat.setFromAxisAngle(localUp, airYaw * stepDt * 2.2);
                this.headingForward.applyQuaternion(_rollQuat).normalize();
            }
            if (Math.abs(airPitch) > 1e-5) {
                const pitchAxis = new THREE.Vector3().crossVectors(this.headingForward, localUp).normalize();
                if (pitchAxis.lengthSq() > 1e-6) {
                    _pitchQuat.setFromAxisAngle(pitchAxis, airPitch * stepDt * 2.2);
                    this.headingForward.applyQuaternion(_pitchQuat).normalize();
                }
            }
            this._airRollOffset = Math.max(-Math.PI, Math.min(Math.PI, (this._airRollOffset || 0) + rollInput * stepDt * 3.0));
        }
        const lookYawDelta = Number(controls.lookYawDelta) || 0;
        if (Math.abs(lookYawDelta) > 1e-6) {
            _rollQuat.setFromAxisAngle(localUp, lookYawDelta);
            this.headingForward.applyQuaternion(_rollQuat).normalize();
        }
        if (controls.autoPilot) {
            this.headingForward.lerp(frame.tangent, Math.min(1, stepDt * 3.5)).normalize();
        }
        const shipRight = new THREE.Vector3().crossVectors(this.headingForward, localUp).normalize();

        // B2. Generator Relay Rhythm Clock & Surface Traction Zones
        const beatPeriod = 60 / Math.max(60, this.relayBpm || 140);
        this.rhythmBeatPhase = ((gTime % beatPeriod) + beatPeriod) % beatPeriod / beatPeriod;
        const beatDist = Math.min(this.rhythmBeatPhase, 1 - this.rhythmBeatPhase) * beatPeriod;
        const onBeat = beatDist <= 0.11;
        const fwdHeld = Number(controls.moveForward ?? thrust) > 0.5;
        const slideHeld = Boolean(controls.compressShield);
        const ovrHeld = Boolean(this.overdriveActive);
        const risingAction = (fwdHeld && !this._lastActionKeyState.fwd)
            || (slideHeld && !this._lastActionKeyState.slide)
            || (ovrHeld && !this._lastActionKeyState.ovr)
            || Boolean(controls.rhythmAction);
        this._lastActionKeyState = { fwd: fwdHeld, slide: slideHeld, ovr: ovrHeld };
        if (risingAction && onBeat && this.rhythmBoostTimer <= 0 && !this.airborne) {
            this.rhythmBoostTimer = 0.45;
            this.rhythmBoostCount++;
            this.velocity.addScaledVector(this.headingForward, 45);
        }
        this.rhythmBoostTimer = Math.max(0, this.rhythmBoostTimer - stepDt);

        if (this.wallSolidity < 0.30) {
            this.surfaceType = 'sticky';
        } else if (curvature > 0.00055 || this.wallSolidity < 0.48) {
            this.surfaceType = 'slippery';
        } else {
            this.surfaceType = 'grip';
        }
        if (this.engineerAutoTune && !this.airborne) {
            this.harmonyScore = Math.min(1.0, this.harmonyScore + stepDt * 0.18);
            this.sympatheticResonance = Math.min(1.0, this.sympatheticResonance + stepDt * 0.14);
        }

        // C. Inverse-square Dark Energy Core outward gravity + Slide wall repulsion
        const outwardVortexGravity = Number.isFinite(Number(ov.outwardGravity)) ? Number(ov.outwardGravity) : 42.0;
        const normR = clamp01(r / Math.max(1, actualWallRadius));
        const safeNormR = Math.max(0.20, normR);
        const coreRepulsion = Math.min(outwardVortexGravity * 25, outwardVortexGravity / (safeNormR * safeNormR));
        const slideWallRepel = this.shieldCompressed ? (-outwardVortexGravity * 0.22) : 0;
        this.velocity.addScaledVector(nOut, (coreRepulsion + slideWallRepel) * stepDt);

        // D. Shield rolling (grounded only, relative to ship heading) vs Slide / Powerslide / Wake Surf / Airborne
        const isGrounded = !this.airborne;
        const moveFwd = Number(controls.moveForward ?? thrust) || 0;
        const moveRight = Number(controls.moveRight ?? (-rollInput)) || 0;
        const wakeBoost = Math.max(0, Number(controls.wakeBoost) || 0);
        this.inSlipstreamWake = wakeBoost > 0.05;
        this.powersliding = false;
        if (isGrounded) {
            if (this.shieldCompressed) {
                // Sliding: cannot accelerate from W/S rolling, reduced steering, immune to sticky drag, can surf wakes!
                const steerVec = new THREE.Vector3().addScaledVector(shipRight, moveRight * 0.35);
                if (steerVec.lengthSq() > 1e-4) {
                    this.velocity.addScaledVector(steerVec, 110 * stepDt);
                }
                if (wakeBoost > 0) {
                    this.velocity.addScaledVector(this.headingForward, 180 * wakeBoost * stepDt);
                }
                this.velocity.multiplyScalar(Math.max(0.7, 1 - (0.10 + (this.scoopActive ? 0.14 : 0)) * stepDt));
            } else {
                const driveDir = new THREE.Vector3()
                    .addScaledVector(this.headingForward, moveFwd)
                    .addScaledVector(shipRight, moveRight);
                if (moveFwd < -0.1 && Math.abs(moveRight) > 0.25) {
                    this.powersliding = true;
                }
                if (driveDir.lengthSq() > 1e-4) {
                    driveDir.normalize();
                    const stickyDrag = this.surfaceType === 'sticky' ? 0.55 : (this.surfaceType === 'slippery' ? 0.82 : 1.0);
                    const driveAccel = 340 * fuelThrottle * this.driveCadenceFactor * Math.max(0.65, this.speedMultiplier * 0.78) * soliditySpeedMod * stickyDrag;
                    this.velocity.addScaledVector(driveDir, driveAccel * stepDt);
                }
                if (moveFwd > 0) {
                    this.velocity.addScaledVector(this.headingForward, harmonyAccelBonus * stepDt);
                }
                const tangentFriction = this.surfaceType === 'sticky' ? 1.35 : (this.surfaceType === 'slippery' ? 0.22 : 0.45);
                this.velocity.multiplyScalar(Math.max(0.7, 1 - (tangentFriction * 0.25 + (this.scoopActive ? 0.14 : 0)) * stepDt));
            }
            const curSpd = this.velocity.length();
            if (curSpd > maxCruise) {
                const targetSpd = THREE.MathUtils.lerp(curSpd, maxCruise, Math.min(1, stepDt * 3.5));
                this.velocity.multiplyScalar(targetSpd / Math.max(1e-4, curSpd));
            }
        } else {
            const airThrusterCap = (Number(ov.baseCruiseSpeed) || 360) + 140;
            if (this.thrusterBoostActive && this.velocity.length() < airThrusterCap * coreState.speedBoostMultiplier) {
                this.velocity.addScaledVector(this.headingForward, thrusterAccel * stepDt);
            }
            if (this.thrusterBoostActive) {
                this.velocity.addScaledVector(nOut, -18.0 * stepDt);
            }
            this.velocity.multiplyScalar(Math.max(0.9, 1 - (0.025 + (this.scoopActive ? 0.10 : 0)) * stepDt));
        }
        if (this._pendingJumpImpulse > 0) {
            if ((wallLimit - r) < 3.5) {
                this.velocity.addScaledVector(nOut, -this._pendingJumpImpulse);
                this.airborne = true;
                this._detachedTimer = 0.2;
            }
            this._pendingJumpImpulse = 0;
        }
        if (isGrounded && this.thrusterBoostActive) {
            this.velocity.addScaledVector(this.headingForward, thrusterAccel * stepDt);
        }

        // E. Integrate 3D position & resolve wall collision at the NEW u/frame
        this.position.addScaledVector(this.velocity, stepDt);
        this.u = this._projectPositionToU(this.position, this.u, frameRes, gTime);
        frame = this.env.getFrameAt(this.u, frameRes, gTime);
        const postRel = this.position.clone().sub(frame.position);
        const postAxial = postRel.dot(frame.tangent);
        const postRadVec = postRel.clone().addScaledVector(frame.tangent, -postAxial);
        const postR = postRadVec.length();
        const postNOut = postR > 1e-4 ? postRadVec.clone().divideScalar(postR) : nOut;
        this.theta = Math.atan2(postNOut.dot(frame.binormal), postNOut.dot(frame.normal));
        const postLocalSample = this.env.sampleWallDisplacement(this.u, this.theta, gTime);
        const postTidalMod = (frame?.gravity?.tidalAmplitude || 0) * Math.cos(2 * (this.theta - (frame?.gravity?.tidalAngle || 0)));
        const postActualWallRadius = Math.max(4, postLocalSample.totalRadius + postTidalMod);
        const postCurvature = Number(frame?.curvature) || 0;
        const postChordMargin = 0.85 + Math.min(2.2, postCurvature * 1600);
        const postWallLimit = Math.max(effectiveShieldRadius + 1, postActualWallRadius - effectiveShieldRadius - postChordMargin);
        const vOut = this.velocity.dot(postNOut);

        this.insideLineBonus = 1.0;
        if (postCurvature > 1e-5 && frame?.curvatureNormal) {
            const align = postNOut.dot(frame.curvatureNormal);
            if (align > 0) {
                const maxBonus = Number.isFinite(Number(ov.insideLineBonusMax)) ? Number(ov.insideLineBonusMax) : 0.35;
                this.insideLineBonus = 1 + Math.min(maxBonus, align * postCurvature * postR * 0.65);
            }
            const centScale = Number.isFinite(Number(ov.centrifugalScale)) ? Number(ov.centrifugalScale) : 0.48;
            const rawCentrifugal = (this.velocity.lengthSq() * postCurvature) * centScale * align;
            this.centrifugalLoad = Number((-rawCentrifugal).toFixed(2));
        } else {
            this.centrifugalLoad = 0;
        }

        let wallContactPressure = 0;
        if (postR >= postWallLimit) {
            const sharedCount = this.getSharedNotesWithTunnel().length;
            const shipUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.mesh.quaternion);
            const bellyAlignment = Math.max(0, -shipUp.dot(postNOut));
            this.bellyAlignment = bellyAlignment;
            const cushioned = Boolean(controls.compressShield) || this._landingCushionTimer > 0;
            const effectiveImpact = vOut * (1.25 - 0.65 * bellyAlignment) * (1.15 - 0.55 * (this.harmonyScore ?? 0.8)) * (cushioned ? 0.35 : 1.0);
            const isExtreme3d = this.wormholeDangerClass === 'extreme' || Number(this.env?.getStateAt?.(this.u)?.instability ?? 0) >= 0.82;
            this.harmonicMismatchWarning = sharedCount === 0;
            if ((this.airborne && bellyAlignment < 0.4 && effectiveImpact > 52) || (sharedCount === 0 && !this.overdriveActive && isExtreme3d && vOut > 24) || postR > postActualWallRadius + 14.0 || Boolean(controls.forceBreach)) {
                this.ejected = true;
                this.ejectionReason = (this.airborne && bellyAlignment < 0.4 && effectiveImpact > 52) ? 'high-speed-wall-impact' : 'wormhole-wall-breach';
                this.radialOffset = postR;
            } else {
                this.position.copy(frame.position).addScaledVector(frame.tangent, postAxial).addScaledVector(postNOut, postWallLimit);
                if (vOut > 0) {
                    this.velocity.addScaledVector(postNOut, -vOut);
                }
                this.velocity.lerp(frame.tangent.clone().multiplyScalar(this.velocity.length()), cushioned ? 0.55 : 0.22);
                this._shieldImpactFlare = Math.min(1, 0.45 + vOut * 0.015);
                this._landingCushionConsumed = true;
                wallContactPressure = Math.min(1.5, 0.25 + Math.max(0, vOut) * 0.03);
                this.maxStepWallContacts++;
            }
        }

        const gapToWall = postWallLimit - Math.min(postWallLimit, postR);
        if (gapToWall <= 0.5 && vOut >= -2.0) {
            this._detachedTimer = 0;
            this.airborne = false;
        } else if (vOut < -10.0) {
            this._detachedTimer = 0.2;
            this.airborne = true;
        } else if (gapToWall > 2.2) {
            this._detachedTimer += stepDt;
            if (this._detachedTimer >= 0.12) {
                this.airborne = true;
            }
        } else {
            this._detachedTimer = Math.max(0, this._detachedTimer - stepDt * 2);
        }

        this.radialOffset = Math.min(postWallLimit, postR);
        this._visualRadialOffset = this.radialOffset;
        this.radialVelocity = vOut;
        this.forwardSpeed = Math.max(0, this.velocity.length());

        const targetPressure = this.airborne ? 0 : Math.max(0.25, wallContactPressure);
        this._smoothWallPressure = THREE.MathUtils.lerp(
            Number.isFinite(this._smoothWallPressure) ? this._smoothWallPressure : targetPressure,
            targetPressure,
            Math.min(1, stepDt * 6)
        );
        this.contactPressure = this._smoothWallPressure;
        this.env.updateShipState(this.shipId, {
            u: this.u,
            theta: this.theta,
            wallContactPressure: this._smoothWallPressure,
            vortexPower: this.ship.vortexPower,
            componentFrequencies: this.ship.componentFrequencies,
            shieldWaveform: this.shieldWaveform,
            overdriveActive: this.overdriveActive,
            attackSpikes: this.shieldProfile.attackSpikes
        });

        // Update 3D mesh position & orientation from actual ship heading
        this.mesh.position.copy(this.position);
        const visUp = postNOut.clone().negate();
        const visFwd = this.airborne
            ? this.headingForward.clone().normalize()
            : this.headingForward.clone().addScaledVector(postNOut, -this.headingForward.dot(postNOut));
        if (visFwd.lengthSq() < 1e-6) visFwd.copy(frame.tangent);
        visFwd.normalize();
        const visX = new THREE.Vector3().crossVectors(visUp, visFwd).normalize();
        _frameMat.makeBasis(visX, visUp, visFwd);
        this.mesh.quaternion.setFromRotationMatrix(_frameMat).normalize();
        if (this.airborne && Math.abs(this._airRollOffset) > 1e-4) {
            _rollQuat.setFromAxisAngle(_fwdZ, this._airRollOffset);
            this.mesh.quaternion.multiply(_rollQuat).normalize();
        }
        this._updateShieldVisuals(stepDt, baseShieldR, 0);

        return this.getTelemetry();
    }

    triggerShieldFlare(strength = 0.85, { weaponName = null, weaponHz = null, wiringFactor = null } = {}) {
        this._shieldImpactFlare = Math.min(1, Math.max(this._shieldImpactFlare || 0, Number(strength) || 0));
        if (weaponName || weaponHz != null || wiringFactor != null) {
            this._lastFlareMeta = { weaponName, weaponHz, wiringFactor };
        }
    }

    _updateShieldVisuals(stepDt, baseShieldR, dTheta = 0) {
        if (!this.mesh?.userData?.shieldMesh) return;
        const sMesh = this.mesh.userData.shieldMesh;
        if (this.shieldCompressed) {
            sMesh.rotation.x = 0;
            sMesh.rotation.z = 0;
            sMesh.scale.set(1.16, 0.72, 1.14);
        } else {
            sMesh.rotation.x += (this.forwardSpeed * stepDt) / Math.max(1, baseShieldR);
            sMesh.rotation.z -= dTheta * 3.5;
            if (sMesh.scale?.lerp) {
                sMesh.scale.lerp(_unitScale, Math.min(1, stepDt * 12));
            }
        }
        deformShieldGeometry(
            sMesh,
            this.shieldWaveform,
            this.overdriveActive,
            this.env.globalTime || 0,
            {
                baseRadius: baseShieldR,
                slideCompress: this.shieldCompressed ? this.slideCharge : 0
            }
        );
        const flare = this._shieldImpactFlare || 0;
        const pressure = this.airborne ? 0 : (this.contactPressure || 0);
        const shieldMat = this.mesh.userData.shieldMaterial;
        if (shieldMat) {
            const tunnelTonic = Number(this.env?.tuningHz) || 440;
            const shipHz = Number(this.ship?.shieldTonic || this.ship?.shipHz || tunnelTonic);
            const shipHueNorm = (((Math.log2(Math.max(20, shipHz) / 440) * 360) % 360) + 360) % 360 / 360;
            const shieldCol = new THREE.Color().setHSL(shipHueNorm, 0.85, 0.56);
            const hex = shieldCol.getHex();
            const rimHex = this.overdriveActive ? 0xffd6e0 : 0xfff8d6;
            const op = (this.airborne && flare <= 0.02)
                ? 0.03
                : Math.min(1, Math.max(0.03, 0.08 + pressure * 0.48 + flare * 0.42));
            if (shieldMat.uniforms?.u_color?.value?.setHex) {
                shieldMat.uniforms.u_color.value.setHex(hex);
                shieldMat.uniforms.u_rimColor?.value?.setHex?.(rimHex);
                if (shieldMat.uniforms.u_opacity) shieldMat.uniforms.u_opacity.value = op;
                if (shieldMat.uniforms.u_time) shieldMat.uniforms.u_time.value = this.env.globalTime || 0;
            }
            shieldMat.color?.setHex?.(hex);
            shieldMat.emissive?.setHex?.(hex);
            if (typeof shieldMat.emissiveIntensity === 'number') {
                shieldMat.emissiveIntensity = 0.2 + pressure * 0.6 + flare * 1.2;
            }
            shieldMat.opacity = op;
        }

        const contactIntensity = (this.airborne && flare <= 0.02)
            ? 0
            : clamp01((this.airborne ? 0 : pressure) * 0.65 + flare * 0.85);
        if (flare <= 0.02) {
            this._lastFlareMeta = null;
        }
        let hueDeg = 180;
        if (flare > 0.02 && this._lastFlareMeta && (this._lastFlareMeta.weaponName || this._lastFlareMeta.weaponHz != null)) {
            const { weaponName, weaponHz, wiringFactor } = this._lastFlareMeta;
            const geo = weaponName ? computeCanonicalGeometry(weaponName) : null;
            const baseHue = geo ? (geo.hueDeg ?? ((geo.gematriaTotal || 0) * 137.508)) : 0;
            hueDeg = (baseHue + (Number(weaponHz) || 0) * 0.35 + (Number(wiringFactor) || 0) * 60) % 360;
        } else {
            const tunnelTonic = Number(this.env?.tuningHz) || 440;
            const shipHz = Number(this.ship?.shieldTonic || this.ship?.shipHz || tunnelTonic);
            const wallHz = tunnelTonic * (Number(this.lastWallNoteRatio) || 1.0);
            const shipHue = (Math.log2(Math.max(20, shipHz) / 440) * 360);
            const wallHue = (Math.log2(Math.max(20, wallHz) / 440) * 360);
            hueDeg = ((shipHue + wallHue) * 0.5 + 180) % 360;
        }
        const normHue = (((hueDeg % 360) + 360) % 360) / 360;
        if (shieldMat.uniforms?.u_contactColor?.value?.setHSL) {
            shieldMat.uniforms.u_contactColor.value.setHSL(normHue, 0.95, 0.62);
        }
        if (shieldMat.uniforms?.u_contactIntensity) {
            shieldMat.uniforms.u_contactIntensity.value = contactIntensity;
        }
        if (shieldMat.uniforms?.u_contactDir?.value) {
            const invQ = sMesh.quaternion.clone().invert();
            shieldMat.uniforms.u_contactDir.value.set(0, -1, 0).applyQuaternion(invQ).normalize();
        }
        if (this.mesh.userData?.shieldContactMesh) {
            this.mesh.userData.shieldContactMesh.visible = false;
        }
    }

    _syncTransform(rollInput = 0) {
        const frame = this.env.getFrameAt(this.u, this.env.frameResolution || 192, this.env.globalTime);
        _frameMat.makeBasis(frame.normal, frame.binormal, frame.tangent);
        _frameQuat.setFromRotationMatrix(_frameMat).normalize();

        const cosT = Math.cos(this.theta);
        const sinT = Math.sin(this.theta);
        const visR = Number.isFinite(this._visualRadialOffset) ? this._visualRadialOffset : this.radialOffset;
        this.mesh.position.copy(frame.position)
            .addScaledVector(frame.normal, cosT * visR)
            .addScaledVector(frame.binormal, sinT * visR);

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
            harmonicMismatchWarning: this.harmonicMismatchWarning,
            wormholeDangerClass: this.wormholeDangerClass,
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
            wakeCoupling: { ...this.wakeCoupling },
            shieldWaveform: this.shieldWaveform,
            overdriveActive: this.overdriveActive,
            shieldProfile: {
                defence: this.shieldProfile.defence,
                traction: this.shieldProfile.traction,
                bounciness: this.shieldProfile.bounciness,
                hardness: this.shieldProfile.hardness,
                rotationSpeed: this.shieldProfile.rotationSpeed,
                attackSpikes: this.shieldProfile.attackSpikes,
                slideSpeed: this.shieldProfile.slideSpeed
            },
            speedMultiplier: Number(this.speedMultiplier.toFixed(3)),
            sympatheticResonance: Number(this.sympatheticResonance.toFixed(3)),
            dissonanceLevel: Number(this.dissonanceLevel.toFixed(3)),
            magneticPullForce: Number(this.magneticPullForce.toFixed(3)),
            slidePitchRatio: Number(this.slidePitchRatio.toFixed(3)),
            slideHarmonicBoost: Number(this.slideHarmonicBoost.toFixed(3)),
            slideNodesCrossed: this.slideNodesCrossed,
            airborne: this.airborne,
            centrifugalLoad: this.centrifugalLoad,
            insideLineBonus: Number(this.insideLineBonus.toFixed(3)),
            engineMode: this.engineMode,
            tunnelMode: this.env?.getStateAt?.(this.u)?.mode || this.env?.song?.modeName || this.engineMode,
            sharedNoteCount: this.getSharedNotesWithTunnel().length,
            grooveAlignment: Number(this.grooveAlignment.toFixed(3)),
            resonantTheta: Number(this.resonantTheta.toFixed(3)),
            thrusterBoostActive: this.thrusterBoostActive,
            wallNoteRatio: this.wallNoteRatio,
            wallSolidity: Number(this.wallSolidity.toFixed(3)),
            handlingMode: this.airborne ? 'FLYING' : (this.shieldCompressed ? 'SLIDING' : 'ROLLING'),
            heat: Number(this.heat.toFixed(1)),
            heatRatio: Number(clamp01(this.heat / Math.max(1, this.thermalCapacity)).toFixed(3)),
            thermalCapacity: this.thermalCapacity,
            coolingRate: this.coolingRate,
            overheated: this.overheated,
            damagedParts: [...this.damagedParts],
            surfaceType: this.surfaceType,
            inSlipstreamWake: this.inSlipstreamWake,
            powersliding: this.powersliding,
            rhythmBeatPhase: Number(this.rhythmBeatPhase.toFixed(3)),
            rhythmBoostActive: this.rhythmBoostTimer > 0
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

/**
 * Resolves elastic shield-to-shield & ship-to-ship collisions between active WormholeFlightControllers.
 */
export function resolveShipShieldCollisions(controllers, options = {}) {
    if (!Array.isArray(controllers) || controllers.length < 2) return 0;
    const arcLength = Math.max(100, Number(options.arcLength) || 24000);
    const nowMs = Number(options.nowMs) || 0;
    const cooldownMap = options.cooldownMap instanceof Map ? options.cooldownMap : null;
    const onImpact = typeof options.onImpact === 'function' ? options.onImpact : null;
    let hits = 0;

    for (let i = 0; i < controllers.length; i++) {
        const a = controllers[i];
        if (!a || a.ejected || !a.mesh?.position) continue;
        for (let j = i + 1; j < controllers.length; j++) {
            const b = controllers[j];
            if (!b || b.ejected || !b.mesh?.position) continue;

            const dist = a.mesh.position.distanceTo(b.mesh.position);
            const rA = Math.max(2.35, a.ship?.radius || 2.35) + (a.overdriveActive ? 0.65 : 0.35);
            const rB = Math.max(2.35, b.ship?.radius || 2.35) + (b.overdriveActive ? 0.65 : 0.35);
            const minDist = rA + rB;
            if (dist >= minDist) continue;

            const overlap = minDist - dist;
            const du = b.u - a.u;
            const dTheta = Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta));
            const dR = b.radialOffset - a.radialOffset;
            const e = 0.35 + 0.35 * (((a.shieldProfile?.bounciness || 0.7) + (b.shieldProfile?.bounciness || 0.7)) * 0.5);

            // 1. Circumferential side-to-side shove
            const dirTheta = dTheta >= 0 ? 1 : -1;
            const avgR = Math.max(10, (a.radialOffset + b.radialOffset) * 0.5);
            const thetaPush = (overlap / avgR) * 0.6;
            a.theta -= dirTheta * thetaPush;
            b.theta += dirTheta * thetaPush;
            a.rollAngularVelocity -= dirTheta * (1.6 + e * 2.0);
            b.rollAngularVelocity += dirTheta * (1.6 + e * 2.0);

            // 2. Front-to-back bump-drafting / rear-ending
            const dirU = du >= 0 ? 1 : -1;
            const uPush = (overlap * 0.35) / arcLength;
            a.u = clamp01(a.u - dirU * uPush);
            b.u = clamp01(b.u + dirU * uPush);
            const transferRatio = 0.45 + 0.25 * e;
            if (du >= 0 && a.forwardSpeed > b.forwardSpeed) {
                const deltaV = (a.forwardSpeed - b.forwardSpeed) * transferRatio;
                a.forwardSpeed = Math.max(30, a.forwardSpeed - deltaV * 0.65);
                b.forwardSpeed += deltaV * 0.85;
            } else if (du < 0 && b.forwardSpeed > a.forwardSpeed) {
                const deltaV = (b.forwardSpeed - a.forwardSpeed) * transferRatio;
                b.forwardSpeed = Math.max(30, b.forwardSpeed - deltaV * 0.65);
                a.forwardSpeed += deltaV * 0.85;
            }

            // 3. Radial bounce when one ship is airborne over another
            if (Math.abs(dR) > 0.6) {
                const dirR = dR >= 0 ? 1 : -1;
                a.radialOffset = Math.max(0, a.radialOffset - dirR * overlap * 0.35);
                b.radialOffset = Math.max(0, b.radialOffset + dirR * overlap * 0.35);
                a.radialVelocity -= dirR * (12 + 10 * e);
                b.radialVelocity += dirR * (12 + 10 * e);
            }

            // 4. Spike / Overdrive thermal jolt
            if (a.overdriveActive || (a.shieldProfile?.attackSpikes || 0) > 0.6) {
                b.heat = Math.min(b.thermalCapacity || 100, (b.heat || 0) + 5);
            }
            if (b.overdriveActive || (b.shieldProfile?.attackSpikes || 0) > 0.6) {
                a.heat = Math.min(a.thermalCapacity || 100, (a.heat || 0) + 5);
            }

            a._syncTransform(0);
            b._syncTransform(0);
            if (a.physicsMode === '3d-inertial') a.position.copy(a.mesh.position);
            if (b.physicsMode === '3d-inertial') b.position.copy(b.mesh.position);
            hits++;

            if (onImpact) {
                const key = `${a.shipId || i}|${b.shipId || j}`;
                const lastHit = cooldownMap ? (cooldownMap.get(key) || 0) : 0;
                if (!cooldownMap || (nowMs - lastHit) >= 180) {
                    cooldownMap?.set(key, nowMs);
                    onImpact(a, b, overlap);
                }
            }
        }
    }
    return hits;
}
