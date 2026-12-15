import * as THREE from 'three';
import Logger from '../../core/Logger.js';
import {
    SONG_TOTAL_BEATS,
    MODE_TONICS,
    resolveSystemMusicalKey,
    generateBreakbeatTrackPlan
} from '../../modules/minigames/adapters/wormhole/wormholeSong.js';
import {
    buildWormholeCourse,
    WORMHOLE_CALIBRATION
} from '../../modules/minigames/adapters/wormhole/wormholeCourse.js';

const DEFAULT_STAGE_CARDS = {
    intro: [{ pips: '3' }],
    verse: [{ pips: '10' }, { pips: '9' }],
    chorus: [{ pips: '11' }, { pips: '10' }],
    bridge: [{ pips: '12' }, { pips: '8' }],
    solo: [{ pips: '14' }, { pips: '13' }],
    outro: [{ pips: '4' }]
};

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smoothstep01 = (t) => {
    const x = clamp01(t);
    return x * x * (3 - 2 * x);
};

function parseCoordsObject(coords) {
    if (!coords) return { x: 0, y: 0, z: 0 };
    if (typeof coords === 'string') {
        const parts = coords.split(',').map(s => parseFloat(s.trim()));
        return {
            x: Number.isFinite(parts[0]) ? parts[0] : 0,
            y: Number.isFinite(parts[1]) ? parts[1] : 0,
            z: Number.isFinite(parts[2]) ? parts[2] : 0
        };
    }
    return {
        x: Number.isFinite(coords.x) ? coords.x : 0,
        y: Number.isFinite(coords.y) ? coords.y : 0,
        z: Number.isFinite(coords.z) ? coords.z : 0
    };
}

/**
 * Deterministic 3D gradient Perlin noise rotated cyclically through a 12-dimensional basis.
 * The 12D rotation steps every `cyclePeriodTicks` (default 23 ticks) as required by the Wormhole spec.
 */
export class CyclicPerlin12D {
    constructor(seed = 1337, cyclePeriodTicks = 23) {
        this.seed = seed >>> 0;
        this.cyclePeriodTicks = Math.max(1, cyclePeriodTicks);
        this.perm = new Uint8Array(512);
        let s = this.seed || 1;
        const base = new Uint8Array(256);
        for (let i = 0; i < 256; i++) base[i] = i;
        for (let i = 255; i > 0; i--) {
            s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
            const j = s % (i + 1);
            const tmp = base[i];
            base[i] = base[j];
            base[j] = tmp;
        }
        for (let i = 0; i < 512; i++) this.perm[i] = base[i & 255];
    }

    static _fade(t) {
        return t * t * t * (t * (t * 6 - 15) + 10);
    }

    static _lerp(a, b, t) {
        return a + t * (b - a);
    }

    static _grad3(hash, x, y, z) {
        const h = hash & 15;
        const u = h < 8 ? x : y;
        const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
        return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
    }

    /**
     * Pure 3D Perlin noise sampled in [-1, 1].
     */
    noise3D(x, y, z) {
        const p = this.perm;
        const X = Math.floor(x) & 255;
        const Y = Math.floor(y) & 255;
        const Z = Math.floor(z) & 255;

        const xf = x - Math.floor(x);
        const yf = y - Math.floor(y);
        const zf = z - Math.floor(z);

        const u = CyclicPerlin12D._fade(xf);
        const v = CyclicPerlin12D._fade(yf);
        const w = CyclicPerlin12D._fade(zf);

        const A = p[X] + Y;
        const AA = p[A] + Z;
        const AB = p[A + 1] + Z;
        const B = p[X + 1] + Y;
        const BA = p[B] + Z;
        const BB = p[B + 1] + Z;

        return CyclicPerlin12D._lerp(
            CyclicPerlin12D._lerp(
                CyclicPerlin12D._lerp(CyclicPerlin12D._grad3(p[AA], xf, yf, zf), CyclicPerlin12D._grad3(p[BA], xf - 1, yf, zf), u),
                CyclicPerlin12D._lerp(CyclicPerlin12D._grad3(p[AB], xf, yf - 1, zf), CyclicPerlin12D._grad3(p[BB], xf - 1, yf - 1, zf), u),
                v
            ),
            CyclicPerlin12D._lerp(
                CyclicPerlin12D._lerp(CyclicPerlin12D._grad3(p[AA + 1], xf, yf, zf - 1), CyclicPerlin12D._grad3(p[BA + 1], xf - 1, yf, zf - 1), u),
                CyclicPerlin12D._lerp(CyclicPerlin12D._grad3(p[AB + 1], xf, yf - 1, zf - 1), CyclicPerlin12D._grad3(p[BB + 1], xf - 1, yf - 1, zf - 1), u),
                v
            ),
            w
        );
    }

    /**
     * Rotates 3D Perlin coordinates through a 12-dimensional cyclic basis, stepping once per 23 ticks.
     * @param {number} x
     * @param {number} y
     * @param {number} z
     * @param {number} tick
     * @returns {number} Deterministic sample in [-1, 1]
     */
    sample12DCycled(x, y, z, tick = 0) {
        const cycleStep = Math.floor(Math.max(0, tick) / this.cyclePeriodTicks);
        const dimA = cycleStep % 12;
        const dimB = (cycleStep + 4) % 12;
        const dimC = (cycleStep + 7) % 12;

        const angleA = (dimA / 12) * Math.PI * 2;
        const angleB = (dimB / 12) * Math.PI * 2;
        const phaseOffset = (dimC / 12) * 19.37;

        const cosA = Math.cos(angleA);
        const sinA = Math.sin(angleA);
        const cosB = Math.cos(angleB);
        const sinB = Math.sin(angleB);

        const rx = x * cosA - z * sinA + phaseOffset;
        const ry = y * cosB + (x * sinA + z * cosA) * sinB;
        const rz = -y * sinB + (x * sinA + z * cosA) * cosB + cycleStep * 0.13;

        return this.noise3D(rx, ry, rz);
    }
}

/**
 * Dynamic, musical, physics-reactive 3D Wormhole Tunnel Environment.
 *
 * Implements the full Wormhole specification:
 *  - Opening entry funnel -> stabilized racing tube -> closing exit funnel.
 *  - Tube radius determined by ship count + dark-energy vortex generator power.
 *  - Complex 3D centerline topologies (straight, helix, 360-deg loop, trefoil/torus knot, orbital, compound)
 *    with smooth Rotation-Minimizing Parallel-Transport frames (no gimbal flip).
 *  - Gravitational lensing bends around nearby massive stars/wells and orbital planetary tidal perturbations.
 *  - Per-stellar-system musical Keys (Modes + just-intonation roots + tuningHz) synced with fast,
 *    complex breakbeat soundtrack patterns and track instability/forks.
 *  - Multi-ship "guitar string" standing-wave wall vibrations, wall-contact local bulge + opposite-node
 *    reaction forces, mid-tunnel sine turbulence, and 23-tick 12D-cycled Perlin realspace shear.
 */
export class WormholeEnvironment {
    /**
     * @param {object} [startSystem]
     * @param {object} [endSystem]
     * @param {string} [raceType='Straight Line']
     * @param {object} [options]
     */
    constructor(startSystem = { id: 'origin', x: 0, y: 0, z: 0 }, endSystem = { id: 'terminus', x: 0, y: 0, z: 5000 }, raceType = 'Straight Line', options = {}) {
        const funcName = 'WormholeEnvironment.constructor';
        Logger.start(funcName);

        this.startSystem = startSystem || { id: 'origin', x: 0, y: 0, z: 0 };
        this.endSystem = endSystem || startSystem || { id: 'terminus', x: 0, y: 0, z: 5000 };
        this.startPoint = parseCoordsObject(this.startSystem.coords || this.startSystem);
        this.destinationPoint = parseCoordsObject(this.endSystem.coords || this.endSystem);
        this.raceType = raceType || 'Straight Line';

        // Route systems: every stellar system in the route contributes a musical Key
        if (Array.isArray(options.systems) && options.systems.length > 0) {
            this.systems = options.systems;
        } else if (Array.isArray(options.transitSystems) && options.transitSystems.length > 0) {
            this.systems = options.transitSystems;
        } else if (this.raceType === 'Orbital') {
            this.destinationPoint = { ...this.startPoint };
            this.systems = [this.startSystem];
        } else {
            this.systems = [this.startSystem, this.endSystem];
        }

        // Physical dimensions & funnel calibration
        this.length = Number.isFinite(options.length)
            ? options.length
            : (this.raceType === 'Orbital' ? this.calculateOrbitalLength() : Math.max(200, this.calculateStraightLineLength() || 5000));
        this.baseRadius = Number.isFinite(options.baseRadius) ? options.baseRadius : 40;
        this.radiusPerShip = Number.isFinite(options.radiusPerShip) ? options.radiusPerShip : 3.5;
        this.radiusPerVortexPower = Number.isFinite(options.radiusPerVortexPower) ? options.radiusPerVortexPower : 1.5;
        this.entryFunnelEnd = clamp01(options.entryFunnelEnd ?? 0.12);
        this.exitFunnelStart = clamp01(options.exitFunnelStart ?? 0.88);
        this.entryFlareMultiplier = Number.isFinite(options.entryFlareMultiplier) ? options.entryFlareMultiplier : 2.25;
        this.exitFlareMultiplier = Number.isFinite(options.exitFlareMultiplier) ? options.exitFlareMultiplier : 2.25;

        // Complex 3D topology configuration
        this.topology = options.topology || (this.raceType === 'Orbital' ? 'orbital' : 'compound');
        this.frameResolution = Number.isInteger(options.frameResolution) && options.frameResolution >= 24
            ? options.frameResolution
            : 192;
        this.selfRepulsionClearanceFactor = Number.isFinite(options.selfRepulsionClearanceFactor)
            ? options.selfRepulsionClearanceFactor
            : 2.25;
        this.lastMinNonAdjacentClearance = Infinity;
        this.shipKnotTwist = 0;
        this.helixTurns = Number.isFinite(options.helixTurns) ? options.helixTurns : 2.5;
        this.helixRadius = Number.isFinite(options.helixRadius) ? options.helixRadius : this.length * 0.04;
        this.loopCount = Number.isFinite(options.loopCount) ? options.loopCount : 1;
        this.loopRadius = Number.isFinite(options.loopRadius) ? options.loopRadius : this.length * 0.08;
        this.knotP = Number.isFinite(options.knotP) ? options.knotP : 2;
        this.knotQ = Number.isFinite(options.knotQ) ? options.knotQ : 3;
        this.knotScale = Number.isFinite(options.knotScale) ? options.knotScale : this.length * 0.045;
        this.orbitRadius = Number.isFinite(options.orbitRadius) ? options.orbitRadius : Math.max(200, this.length / (2 * Math.PI));
        this.collapsedShortcutSegments = new Set();
        this.orbitalShortcutEscapeThreshold = Number.isFinite(options.orbitalShortcutEscapeThreshold)
            ? options.orbitalShortcutEscapeThreshold
            : 50;

        // Gravitational sources & planetary orbital perturbators
        this.gravitationalSources = Array.isArray(options.gravitationalSources)
            ? options.gravitationalSources.map(src => ({
                position: parseCoordsObject(src.position || src),
                strength: Number.isFinite(src.strength) ? src.strength : (Number.isFinite(src.mass) ? src.mass * 200 : 80000),
                softening: Number.isFinite(src.softening) ? src.softening : 150
            }))
            : [];

        const systemPlanets = Array.isArray(options.planets)
            ? options.planets
            : (Array.isArray(this.startSystem.planets) ? this.startSystem.planets : []);
        this.planets = systemPlanets.map((p, idx) => ({
            id: p.id || p.name || `planet-${idx}`,
            orbitRadius: Number.isFinite(p.orbitRadius) ? p.orbitRadius : (this.orbitRadius * (0.7 + idx * 0.2)),
            orbitSpeed: Number.isFinite(p.orbitSpeed) ? p.orbitSpeed : (0.6 + idx * 0.25),
            phase: Number.isFinite(p.phase) ? p.phase : idx * 1.3,
            perturbationStrength: Number.isFinite(p.perturbationStrength) ? p.perturbationStrength : (Number.isFinite(p.mass) ? p.mass * 12 : 24),
            influenceRadius: Number.isFinite(p.influenceRadius) ? p.influenceRadius : 400
        }));

        // Simulation clock & 12D Perlin stepped every 23 ticks
        this.globalTime = 0;
        this.tick = 0;
        this.noiseCycleTicks = Number.isInteger(options.noiseCycleTicks) && options.noiseCycleTicks > 0
            ? options.noiseCycleTicks
            : 23;
        this.perlin12D = new CyclicPerlin12D(options.seed || 1337, this.noiseCycleTicks);
        this.ships = new Map();
        this._radialTrigCache = new Map();
        this.activeVortexDistortions = [];

        // Course + Multi-System Key + Coupled Breakbeat Music + Ordeal Surface Split Pipeline
        this.stageCardsByKey = options.stageCardsByKey || DEFAULT_STAGE_CARDS;
        this.ordealStagesByKey = options.ordealStagesByKey || null;
        this.isOfficialRace = options.isOfficialRace !== undefined ? Boolean(options.isOfficialRace) : true;
        this.engineMode = options.engineMode || 'Ionian';
        this.engineTuning = options.tuning || [1, 1];
        this.bpm = Number.isFinite(options.bpm) ? options.bpm : 172;
        this.calibration = options.calibration || WORMHOLE_CALIBRATION;
        this.course = options.course || buildWormholeCourse({
            stageCardsByKey: this.stageCardsByKey,
            tuning: this.engineTuning,
            engineMode: this.engineMode,
            systems: this.systems,
            ordealStagesByKey: this.ordealStagesByKey,
            calibration: this.calibration
        });
        this.systemKeys = this.course.systemKeys || this.systems.map((s, idx) => resolveSystemMusicalKey(s, idx));
        this.keyChanges = this.course.sections.filter(s => s.keyChangeFromPrevious);
        this.soundtrackPlan = generateBreakbeatTrackPlan(this.course, { bpm: this.bpm });

        // Tunnel Obstacles (realspace shadow breaches, entry/exit dragged objects, & unofficial mega-vessels)
        this.obstacles = Array.isArray(options.obstacles)
            ? options.obstacles.map((obs, idx) => ({ id: obs.id || `obstacle-${idx}`, ...obs }))
            : this.generateTunnelObstacles({ isOfficialRace: this.isOfficialRace, seed: options.seed || 1337 });

        // Backward-compatible `song` summary (strictly using "Mode", never "Scale")
        const primaryKey = this.systemKeys[0] || resolveSystemMusicalKey(this.startSystem, 0);
        this.song = {
            key: primaryKey.tonic,
            modeName: primaryKey.mode,
            tuningHz: primaryKey.tuningHz,
            totalBeats: this.course.totalTicks,
            bpm: this.soundtrackPlan.bpm,
            style: this.soundtrackPlan.style
        };

        this._cachedFrameMap = new Map();
        this._cachedFrameKey = '';
        Logger.end(funcName);
    }

    /**
     * Procedurally populates tunnel obstacles grounded in wormhole shadow & entrance physics:
     *  - `realspace-breach`: asteroids/debris along the wormhole shadow protruding through the wall.
     *  - `dragged-debris`: objects pulled into the tunnel from either the entry or exit funnel.
     *  - `mega-vessel` (non-official races only): space tanker/liner/freighter nearly filling the cross-section.
     */
    generateTunnelObstacles({ isOfficialRace = this.isOfficialRace, seed = 1337 } = {}) {
        const obstacles = [];
        let s = (seed >>> 0) || 1;
        const rand = () => {
            s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
            return s / 4294967296;
        };

        // 1. Realspace shadow breaches (asteroids/planetoids clipping the tunnel wall)
        for (let i = 0; i < 4; i++) {
            obstacles.push({
                id: `breach-${i + 1}`,
                kind: 'realspace-breach',
                label: 'Realspace Shadow Asteroid',
                u: 0.18 + i * 0.2 + rand() * 0.05,
                theta: rand() * Math.PI * 2,
                penetrationDepth: 12 + rand() * 14,
                angularHalfWidth: 0.55 + rand() * 0.35,
                axialDriftSpeed: 0
            });
        }

        // 2. Objects dragged in from entrance or exit
        obstacles.push({
            id: 'dragged-entry-1',
            kind: 'dragged-debris',
            label: 'Entry-Dragged Wreckage',
            originEnd: 'entry',
            u: 0.08 + rand() * 0.1,
            theta: rand() * Math.PI * 2,
            penetrationDepth: 10 + rand() * 10,
            angularHalfWidth: 0.45,
            axialDriftSpeed: 0.008
        });
        obstacles.push({
            id: 'dragged-exit-1',
            kind: 'dragged-debris',
            label: 'Exit-Dragged Container',
            originEnd: 'exit',
            u: 0.82 + rand() * 0.08,
            theta: rand() * Math.PI * 2,
            penetrationDepth: 10 + rand() * 10,
            angularHalfWidth: 0.45,
            axialDriftSpeed: -0.008
        });

        // 3. Unofficial races: massive tanker, liner, or freighter nearly filling the passage
        if (!isOfficialRace) {
            const vesselClasses = ['space-tanker', 'star-liner', 'bulk-freighter'];
            const vesselClass = vesselClasses[Math.floor(rand() * vesselClasses.length)];
            obstacles.push({
                id: 'unofficial-mega-1',
                kind: 'mega-vessel',
                vesselClass,
                label: `Stranded ${vesselClass.replace('-', ' ')}`,
                u: 0.45 + rand() * 0.12,
                theta: rand() * Math.PI * 2,
                occupancyRatio: 0.88 + rand() * 0.04,
                radialOffset: 1.5,
                axialDriftSpeed: 0.002
            });
        }

        return obstacles;
    }

    /**
     * Returns active obstacles updated with current axial drift and world 3D coordinates.
     */
    getActiveObstacles(time = this.globalTime) {
        return this.obstacles.map(obs => {
            const uDrifted = clamp01((obs.u ?? 0.5) + (obs.axialDriftSpeed || 0) * time);
            const pos = this.getCurvePointAt(uDrifted, time);
            return {
                ...obs,
                currentU: uDrifted,
                worldPosition: { x: pos.x, y: pos.y, z: pos.z }
            };
        });
    }

    /**
     * Computes static vs wave-modulated clearance around an obstacle at angular coordinate `theta`.
     * When a massive freighter/tanker/liner nearly fills the tube, racers rely on ship-induced
     * standing-wave wall expansion to squeeze through.
     */
    getObstacleClearanceAt(obstacle, theta, time = this.globalTime, shipDiameter = 6) {
        const u = clamp01(obstacle?.currentU ?? obstacle?.u ?? 0.5);
        const staticWallRadius = this.getProfileRadiusAt(u);
        const sample = this.sampleWallDisplacement(u, theta, time);
        const dynamicWallRadius = sample.totalRadius;

        let obstacleExtent = 0;
        if (obstacle.kind === 'mega-vessel') {
            const ratio = Math.max(0.5, Math.min(0.96, Number(obstacle.occupancyRatio) || 0.88));
            const offset = (Number(obstacle.radialOffset) || 0) * Math.cos(theta - (obstacle.theta || 0));
            obstacleExtent = staticWallRadius * ratio + offset;
        } else {
            const halfW = Math.max(0.15, Number(obstacle.angularHalfWidth) || 0.45);
            const dTheta = Math.abs(Math.atan2(Math.sin(theta - (obstacle.theta || 0)), Math.cos(theta - (obstacle.theta || 0))));
            const angularFactor = dTheta <= halfW ? Math.cos((dTheta / halfW) * (Math.PI / 2)) : 0;
            const depth = Math.max(0, Number(obstacle.penetrationDepth) || 12);
            obstacleExtent = Math.max(0, (staticWallRadius - depth * angularFactor) < staticWallRadius
                ? (staticWallRadius - (staticWallRadius - depth * angularFactor))
                : 0);
            // For wall-protruding obstacles, occupied outer shell narrows available radius from staticWallRadius
            const clearWithoutWaves = staticWallRadius - depth * angularFactor;
            const clearWithWaves = dynamicWallRadius - depth * angularFactor;
            return {
                u,
                theta,
                staticWallRadius,
                dynamicWallRadius,
                staticClearance: clearWithoutWaves,
                dynamicClearance: clearWithWaves,
                waveBonus: clearWithWaves - clearWithoutWaves,
                canSqueeze: clearWithWaves >= shipDiameter,
                blockedWithoutWaves: clearWithoutWaves < shipDiameter
            };
        }

        const staticClearance = staticWallRadius - obstacleExtent;
        const dynamicClearance = dynamicWallRadius - obstacleExtent;
        return {
            u,
            theta,
            staticWallRadius,
            dynamicWallRadius,
            staticClearance,
            dynamicClearance,
            waveBonus: sample.standingWave,
            canSqueeze: dynamicClearance >= shipDiameter,
            blockedWithoutWaves: staticClearance < shipDiameter
        };
    }

    /**
     * Sweeps angular coordinates around `obstacle` to locate the widest standing-wave squeeze corridor.
     */
    findSqueezeCorridor(obstacle, time = this.globalTime, shipDiameter = 6, angularSamples = 48) {
        let best = null;
        const steps = Math.max(12, Math.round(angularSamples));
        for (let i = 0; i < steps; i++) {
            const theta = (i / steps) * Math.PI * 2;
            const c = this.getObstacleClearanceAt(obstacle, theta, time, shipDiameter);
            if (!best || c.dynamicClearance > best.maxClearance) {
                best = {
                    bestTheta: theta,
                    maxClearance: c.dynamicClearance,
                    staticClearance: c.staticClearance,
                    canSqueeze: c.canSqueeze,
                    blockedWithoutWaves: c.blockedWithoutWaves,
                    requiresWaveSqueeze: c.canSqueeze && c.blockedWithoutWaves
                };
            }
        }
        return best;
    }

    parseCoords(coordString) {
        return parseCoordsObject(coordString);
    }

    calculateStraightLineLength() {
        const dx = this.destinationPoint.x - this.startPoint.x;
        const dy = this.destinationPoint.y - this.startPoint.y;
        const dz = this.destinationPoint.z - this.startPoint.z;
        return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    calculateOrbitalLength() {
        const assumedRadius = Number.isFinite(this.orbitRadius) ? this.orbitRadius : 500;
        return 2 * Math.PI * assumedRadius;
    }

    /**
     * Retunes the engine Mode & ratio dynamically, updating course instability, forks,
     * and the coupled fast breakbeat soundtrack plan in lockstep.
     *
     * @param {[number, number]} tuning
     * @param {string} [engineMode=this.engineMode]
     */
    retuneEngine(tuning, engineMode = this.engineMode) {
        this.engineTuning = [...tuning];
        this.engineMode = engineMode;
        this.course = buildWormholeCourse({
            stageCardsByKey: this.stageCardsByKey,
            tuning: this.engineTuning,
            engineMode: this.engineMode,
            systems: this.systems,
            ordealStagesByKey: this.ordealStagesByKey,
            calibration: this.calibration
        });
        this.keyChanges = this.course.sections.filter(s => s.keyChangeFromPrevious);
        this.soundtrackPlan = generateBreakbeatTrackPlan(this.course, { bpm: this.bpm });
        this._cachedFrameMap?.clear();
        return {
            course: this.course,
            soundtrackPlan: this.soundtrackPlan
        };
    }

    registerShip(shipId, shipState = {}) {
        const id = String(shipId);
        const freqs = Array.isArray(shipState.componentFrequencies)
            ? shipState.componentFrequencies
            : [{ frequency: shipState.frequency || 440, amplitude: 0.6, harmonicOrder: 1, power: shipState.vortexPower || 1 }];
        this.ships.set(id, {
            id,
            u: clamp01(shipState.u ?? 0.5),
            theta: Number.isFinite(shipState.theta) ? shipState.theta : 0,
            wallContactPressure: Math.max(0, Number(shipState.wallContactPressure) || 0),
            vortexPower: Math.max(0, Number(shipState.vortexPower ?? shipState.vortexGeneratorPower ?? 1.0)),
            componentFrequencies: freqs
        });
        return this.ships.get(id);
    }

    updateShipState(shipId, patch = {}) {
        const id = String(shipId);
        const existing = this.ships.get(id) || this.registerShip(id, patch);
        const updated = {
            ...existing,
            ...patch,
            u: patch.u !== undefined ? clamp01(patch.u) : existing.u,
            theta: Number.isFinite(patch.theta) ? patch.theta : existing.theta,
            wallContactPressure: patch.wallContactPressure !== undefined ? Math.max(0, patch.wallContactPressure) : existing.wallContactPressure,
            vortexPower: patch.vortexPower !== undefined ? Math.max(0, patch.vortexPower) : existing.vortexPower,
            componentFrequencies: Array.isArray(patch.componentFrequencies) ? patch.componentFrequencies : existing.componentFrequencies,
            smoothOverdrive: (existing.smoothOverdrive ?? 0) + (((patch.overdriveActive ?? existing.overdriveActive) ? 1 : 0) - (existing.smoothOverdrive ?? 0)) * 0.08
        };
        this.ships.set(id, updated);
        return updated;
    }

    removeShip(shipId) {
        return this.ships.delete(String(shipId));
    }

    setShips(shipList = []) {
        this.ships.clear();
        for (const s of shipList) {
            if (!s) continue;
            this.registerShip(s.id || s.instanceID || `ship-${this.ships.size}`, s);
        }
    }

    /**
     * Lead-ship wake smoothing & back-to-front standing-wave ripple coupling:
     * - Lead ship (frontmost `u`) cuts rougher front turbulence while smoothing a draft wake behind it.
     * - Trailing ships drafting behind a leader enjoy smoothed turbulence while radiating ripples forward.
     */
    computeWakeCouplingForShip(shipId) {
        const id = String(shipId || '');
        const self = this.ships.get(id);
        if (!self) {
            return {
                rank: 0,
                isLeadShip: true,
                wakeTurbulenceMultiplier: 1.0,
                wakeSmoothingBonus: 0,
                backToFrontRipple: 0
            };
        }

        const ordered = Array.from(this.ships.values()).sort((a, b) => b.u - a.u);
        const rank = ordered.findIndex(s => s.id === id);
        const isLeadShip = rank === 0;

        let smoothingBonus = 0;
        if (!isLeadShip) {
            for (let i = 0; i < rank; i++) {
                const leader = ordered[i];
                const gap = leader.u - self.u;
                if (gap >= 0 && gap <= 0.14) {
                    const draftWeight = (1 - gap / 0.14) * 0.38;
                    if (draftWeight > smoothingBonus) smoothingBonus = draftWeight;
                }
            }
        }

        let backToFrontRipple = 0;
        for (let i = rank + 1; i < ordered.length; i++) {
            const trailer = ordered[i];
            const gap = self.u - trailer.u;
            if (gap > 0 && gap <= 0.18) {
                backToFrontRipple += (1 - gap / 0.18) * Math.min(1.5, Number(trailer.vortexPower) || 1) * 0.18;
            }
        }

        const wakeTurbulenceMultiplier = isLeadShip
            ? Number((1.18 + Math.min(0.35, backToFrontRipple)).toFixed(3))
            : Number(Math.max(0.62, 1.0 - smoothingBonus).toFixed(3));

        return {
            rank,
            isLeadShip,
            wakeTurbulenceMultiplier,
            wakeSmoothingBonus: Number(smoothingBonus.toFixed(3)),
            backToFrontRipple: Number(backToFrontRipple.toFixed(3))
        };
    }

    /**
     * Central Dark Energy Core hazard near radial center of the stabilized tube.
     * Grants high-risk speed surge at the cost of escalating hull/shield shear & vaporization risk.
     */
    getDarkEnergyCoreState(u, radialOffset) {
        const tubeRadius = this.getProfileRadiusAt(u);
        const coreRadius = Math.max(2.5, tubeRadius * 0.24);
        const offset = Math.max(0, Number(radialOffset) || 0);
        const inCore = offset < coreRadius;
        const corePenetration = inCore ? clamp01((coreRadius - offset) / Math.max(0.01, coreRadius)) : 0;
        return {
            inCore,
            coreRadius: Number(coreRadius.toFixed(2)),
            corePenetration: Number(corePenetration.toFixed(3)),
            speedBoostMultiplier: inCore ? Number((1 + 0.35 * corePenetration).toFixed(3)) : 1.0,
            shearRate: inCore ? Number((0.42 * corePenetration).toFixed(3)) : 0
        };
    }

    /**
     * Stabilized racing tube radius before funnel flaring: strictly driven by the
     * number of ships in the tunnel and the power supplied to dark-energy vortex generators.
     */
    getStabilizedTubeRadius() {
        const shipCount = this.ships.size;
        let totalVortexPower = 0;
        for (const ship of this.ships.values()) {
            totalVortexPower += Math.max(0, Number(ship.vortexPower) || 0);
        }
        return this.baseRadius + shipCount * this.radiusPerShip + totalVortexPower * this.radiusPerVortexPower;
    }

    /**
     * Tunnel cross-sectional radius profile along normalized progress `u` in [0, 1]:
     * Opening entry funnel -> stabilized racing tube -> closing exit funnel.
     * @param {number} u
     * @returns {number}
     */
    getProfileRadiusAt(u) {
        const t = clamp01(u);
        const tubeRadius = this.getStabilizedTubeRadius();
        if (t < this.entryFunnelEnd && this.entryFunnelEnd > 0) {
            const k = smoothstep01(t / this.entryFunnelEnd);
            return tubeRadius * (this.entryFlareMultiplier - (this.entryFlareMultiplier - 1) * k);
        }
        if (t > this.exitFunnelStart && this.exitFunnelStart < 1) {
            const k = smoothstep01((t - this.exitFunnelStart) / (1 - this.exitFunnelStart));
            return tubeRadius * (1 + (this.exitFlareMultiplier - 1) * k);
        }
        return tubeRadius;
    }

    /**
     * Active wormhole course section & key at normalized progress `u` in [0, 1].
     */
    getSectionAt(u) {
        const t = clamp01(u);
        const total = Math.max(1, this.course?.totalTicks || SONG_TOTAL_BEATS);
        const tickPos = t * total;
        const sections = this.course?.sections || [];
        for (let i = 0; i < sections.length; i++) {
            const sec = sections[i];
            if (tickPos <= sec.startTick + sec.ticks || i === sections.length - 1) {
                return sec;
            }
        }
        return null;
    }

    /**
     * Returns synchronized fast-breakbeat music cues for normalized progress `u` and time.
     */
    getMusicCueAt(u, time = this.globalTime) {
        const t = clamp01(u);
        const segs = this.soundtrackPlan?.segments || [];
        let seg = segs[0] || null;
        for (const candidate of segs) {
            if (t >= candidate.startProgress && t <= candidate.endProgress) {
                seg = candidate;
                break;
            }
        }
        if (!seg) return null;

        const beatsPerSec = this.bpm / 60;
        const totalSixteenths = Math.floor(time * beatsPerSec * 4);
        const step = ((totalSixteenths % 16) + 16) % 16;
        const kickHit = seg.patterns.kick[step] === 1;
        const snareHit = seg.patterns.snare[step] === 1;
        const hatHit = seg.patterns.hat[step] === 1;
        const tomHit = seg.patterns.tom[step] === 1;

        return {
            style: this.soundtrackPlan.style,
            bpm: this.bpm,
            step,
            mode: seg.mode,
            tonic: seg.tonic,
            root: seg.root,
            tuningHz: seg.tuningHz,
            systemId: seg.systemId,
            systemName: seg.systemName,
            keyChangeFromPrevious: seg.keyChangeFromPrevious,
            chopDensity: seg.chopDensity,
            energy: seg.energy,
            beatPulse: kickHit ? 1.0 : (snareHit ? 0.75 : (hatHit ? 0.3 : 0.0)),
            activeHits: {
                kick: kickHit,
                snare: snareHit,
                hat: hatHit,
                tom: tomHit,
                bassHz: seg.patterns.bassNotesHz[step] || 0,
                leadHz: seg.patterns.leadNotesHz[step] || 0
            }
        };
    }

    /**
     * Current 3D orbital positions of configured planets in the system.
     */
    getPlanetPositions(time = this.globalTime) {
        const origin = this.startPoint;
        return this.planets.map(p => {
            const angle = p.phase + p.orbitSpeed * time;
            return {
                ...p,
                angle,
                position: new THREE.Vector3(
                    origin.x + Math.cos(angle) * p.orbitRadius,
                    origin.y + Math.sin(angle * 0.5) * (p.orbitRadius * 0.08),
                    origin.z + Math.sin(angle) * p.orbitRadius
                )
            };
        });
    }

    /**
     * Evaluates gravitational deflection from stars/black holes and orbital planetary
     * perturbations at world point `basePos`.
     */
    getGravitationalInfluenceAt(u, basePos, time = this.globalTime) {
        const deflection = new THREE.Vector3();
        let gravityWellIntensity = 0;

        for (const src of this.gravitationalSources) {
            const srcPos = new THREE.Vector3(src.position.x, src.position.y, src.position.z);
            const toSrc = srcPos.sub(basePos);
            const distSq = toSrc.lengthSq() + src.softening * src.softening;
            const mag = src.strength / distSq;
            if (toSrc.lengthSq() > 1e-6) {
                deflection.addScaledVector(toSrc.normalize(), Math.min(this.length * 0.12, mag));
            }
            gravityWellIntensity += Math.min(1, mag / 20);
        }

        // Orbital planetary perturbations (especially strong in orbital wormholes & near planets)
        let tidalAmplitude = 0;
        let tidalAngle = 0;
        const planetPositions = this.getPlanetPositions(time);
        for (const p of planetPositions) {
            const toPlanet = p.position.clone().sub(basePos);
            const d = toPlanet.length();
            const effRange = Math.max(50, p.influenceRadius);
            const falloff = effRange * effRange / (d * d + effRange * effRange);
            const pull = p.perturbationStrength * falloff;
            if (d > 1e-4) {
                deflection.addScaledVector(toPlanet.multiplyScalar(1 / d), pull);
            }
            if (pull > tidalAmplitude) {
                tidalAmplitude = Math.min(this.baseRadius * 0.25, pull * 0.45);
                tidalAngle = Math.atan2(toPlanet.z, toPlanet.x);
            }
        }

        // Taper gravitational centerline deflection smoothly to 0 at endpoints for straight-line entry/exit continuity
        const endpointTaper = this.topology === 'orbital' ? 1.0 : Math.sin(Math.PI * clamp01(u));
        deflection.multiplyScalar(endpointTaper);

        return {
            deflection,
            gravityWellIntensity: clamp01(gravityWellIntensity),
            tidalAmplitude,
            tidalAngle
        };
    }

    /**
     * Base 3D curve point (topology + gravitational bending + planetary orbital perturbation)
     * BEFORE ship standing-wave centerline flex.
     */
    getBaseCenterlinePointAt(u, time = this.globalTime) {
        const t = clamp01(u);
        const start = new THREE.Vector3(this.startPoint.x, this.startPoint.y, this.startPoint.z);
        const end = new THREE.Vector3(this.destinationPoint.x, this.destinationPoint.y, this.destinationPoint.z);
        const chord = end.clone().sub(start);
        const chordLen = chord.length();
        const forward = chordLen > 1e-4 ? chord.clone().normalize() : new THREE.Vector3(0, 0, 1);
        const upHint = Math.abs(forward.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
        const right = new THREE.Vector3().crossVectors(forward, upHint).normalize();
        const up = new THREE.Vector3().crossVectors(right, forward).normalize();

        const pos = new THREE.Vector3();
        const envelope = Math.sin(Math.PI * t); // smooth 0 at entry & exit

        if (this.topology === 'orbital') {
            const theta = t * Math.PI * 2;
            const sec = this.getSectionAt(t);
            const warp = (sec?.instability || 0) * (this.orbitRadius * 0.08) * Math.sin(theta * 3);
            pos.set(
                start.x + Math.cos(theta) * (this.orbitRadius + warp),
                start.y + Math.sin(theta * 2) * (this.orbitRadius * 0.06),
                start.z + Math.sin(theta) * (this.orbitRadius + warp)
            );
        } else if (this.topology === 'straight') {
            pos.copy(start).addScaledVector(forward, (chordLen || this.length) * t);
        } else if (this.topology === 'helix') {
            pos.copy(start).addScaledVector(forward, (chordLen || this.length) * t);
            const phi = t * Math.PI * 2 * this.helixTurns;
            const r = this.helixRadius * envelope;
            pos.addScaledVector(right, Math.cos(phi) * r);
            pos.addScaledVector(up, Math.sin(phi) * r);
        } else if (this.topology === 'loop') {
            const linearLen = chordLen || this.length;
            pos.copy(start).addScaledVector(forward, linearLen * t);
            // Smooth 360-degree vertical rollercoaster loop between u=0.3 and u=0.7
            if (t > 0.25 && t < 0.75) {
                const lt = (t - 0.25) / 0.5;
                const theta = lt * Math.PI * 2 * Math.max(1, Math.round(this.loopCount));
                const blend = smoothstep01(lt < 0.5 ? lt * 4 : (1 - lt) * 4);
                const forwardLoopback = -Math.sin(theta) * this.loopRadius * 0.9 * blend;
                const verticalRise = (1 - Math.cos(theta)) * this.loopRadius * blend;
                pos.addScaledVector(forward, forwardLoopback);
                pos.addScaledVector(up, verticalRise);
                pos.addScaledVector(right, Math.sin(theta * 0.5) * this.loopRadius * 0.25 * blend);
            }
        } else if (this.topology === 'knot') {
            const linearLen = chordLen || this.length;
            pos.copy(start).addScaledVector(forward, linearLen * t);
            const phi = t * Math.PI * 2;
            const R = this.knotScale;
            const r = this.knotScale * 0.45;
            const radial = R + r * Math.cos(this.knotQ * phi);
            const kx = radial * Math.cos(this.knotP * phi);
            const ky = radial * Math.sin(this.knotP * phi);
            const kz = r * Math.sin(this.knotQ * phi);
            pos.addScaledVector(right, (kx - R) * envelope);
            pos.addScaledVector(up, ky * envelope);
            pos.addScaledVector(forward, kz * 0.35 * envelope);
        } else {
            // 'compound': dramatic multi-turn helix + 360-deg vertical loop + torus-knot coil
            const linearLen = chordLen || this.length;
            pos.copy(start).addScaledVector(forward, linearLen * t);
            const sec = this.getSectionAt(t);
            const twistWeight = 1 + (sec?.twistsPerSection || 1) * 0.55;
            const instabilityAmp = 0.85 + (sec?.instability || 0.25) * 1.15 + Math.min(0.45, Math.abs(this.shipKnotTwist) * 0.15);
            const phi = t * Math.PI * 2 * (3.2 + twistWeight * 0.65) + this.shipKnotTwist * 0.25;
            const r = Math.max(this.baseRadius * 2.4, this.helixRadius * 1.15) * envelope * instabilityAmp;
            pos.addScaledVector(right, Math.cos(phi) * r);
            pos.addScaledVector(up, (Math.sin(phi) + 0.45 * Math.sin(phi * 2)) * r);

            // 360-degree vertical rollercoaster loop in the first half
            if (t > 0.20 && t < 0.44) {
                const lt = (t - 0.20) / 0.24;
                const theta = lt * Math.PI * 2;
                const blend = smoothstep01(lt < 0.5 ? lt * 3.5 : (1 - lt) * 3.5);
                const loopR = Math.max(this.baseRadius * 3.2, this.loopRadius * 0.72);
                pos.addScaledVector(forward, -Math.sin(theta) * loopR * 0.85 * blend);
                pos.addScaledVector(up, (1 - Math.cos(theta)) * loopR * blend);
            }

            // Torus-knot coil in the second half
            if (t > 0.54 && t < 0.84) {
                const kt = (t - 0.54) / 0.30;
                const kPhi = kt * Math.PI * 2;
                const kBlend = Math.sin(Math.PI * kt);
                const kScale = Math.max(this.baseRadius * 2.8, this.knotScale * 0.85) * kBlend;
                pos.addScaledVector(right, Math.cos(2 * kPhi) * kScale * 0.65);
                pos.addScaledVector(up, Math.sin(3 * kPhi) * kScale * 0.65);
                pos.addScaledVector(forward, Math.sin(2 * kPhi) * kScale * 0.25);
            }
        }

        if (time > 0 && this.ships.size > 0 && this.topology !== 'straight') {
            let lissX = 0;
            let lissY = 0;
            let sIdx = 0;
            for (const ship of this.ships.values()) {
                const fHz = Number(ship.componentFrequencies?.[0]?.frequency) || 220;
                const freqNorm = Math.max(0.5, Math.min(2.5, fHz / 220));
                const ovWeight = Number.isFinite(ship.smoothOverdrive) ? ship.smoothOverdrive : (ship.overdriveActive ? 1 : 0);
                const powerScale = Math.min(1.8, (Number(ship.vortexPower) || 2.0) * 0.45) * (1.0 + 0.45 * ovWeight);
                const modeA = 3 + (sIdx % 3) * 2;
                const modeB = 4 + (sIdx % 3) * 2;
                lissX += Math.sin(t * Math.PI * modeA - time * (0.85 * freqNorm) + sIdx * 1.3) * 7.5 * powerScale;
                lissY += Math.cos(t * Math.PI * modeB - time * (1.05 * freqNorm) + sIdx * 0.9) * 7.5 * powerScale;
                sIdx++;
            }
            const clampLiss = (v) => Math.max(-28, Math.min(28, v));
            pos.addScaledVector(right, clampLiss(lissX) * envelope);
            pos.addScaledVector(up, clampLiss(lissY) * envelope);
        }

        const grav = this.getGravitationalInfluenceAt(t, pos, time);
        pos.add(grav.deflection);
        return { position: pos, gravity: grav };
    }

    _enforceNonSelfIntersection(points, minClearance) {
        const n = points.length;
        if (n < 12 || minClearance <= 0) return;

        let totalSegLen = 0;
        for (let i = 1; i < n; i++) {
            totalSegLen += points[i].distanceTo(points[i - 1]);
        }
        const avgSegLen = totalSegLen / Math.max(1, n - 1);
        const minIndexGap = Math.max(4, Math.ceil((minClearance * 1.35) / Math.max(1, avgSegLen)));
        const minDistSq = minClearance * minClearance;
        const delta = new THREE.Vector3();

        for (let pass = 0; pass < 3; pass++) {
            for (let i = 1; i < n - 1; i++) {
                const pi = points[i];
                for (let j = i + minIndexGap; j < n - 1; j++) {
                    const pj = points[j];
                    delta.subVectors(pj, pi);
                    const dSq = delta.lengthSq();
                    if (dSq < minDistSq) {
                        const dist = Math.sqrt(dSq);
                        if (dist > 1e-4) {
                            delta.divideScalar(dist);
                        } else {
                            delta.set(0, 1, 0);
                        }
                        const push = 0.5 * (minClearance - dist) * 1.05;
                        pi.addScaledVector(delta, -push);
                        pj.addScaledVector(delta, push);
                    }
                }
            }
        }
    }

    /**
     * Builds or queries Parallel-Transport (Bishop) orthonormal frames { position, tangent, normal, binormal, curvature, curvatureNormal }
     * along `samples` points so loops, knots, and vertical bends never suffer gimbal flips.
     */
    _computeFrames(segments = 64, time = this.globalTime) {
        const cacheKey = `${segments}:${this.tick}:${time.toFixed(5)}:${this.topology}`;
        if (this._cachedFrameMap && this._cachedFrameKey === cacheKey && this._cachedFrameMap.has(segments)) {
            return this._cachedFrameMap.get(segments);
        }
        if (this._cachedFrameMap && this._cachedFrameKey !== cacheKey) {
            this._cachedFrameMap.clear();
            this._cachedFrameKey = cacheKey;
        }

        const rawPoints = new Array(segments + 1);
        const gravities = new Array(segments + 1);
        for (let i = 0; i <= segments; i++) {
            const u = i / segments;
            const { position, gravity } = this.getBaseCenterlinePointAt(u, time);
            rawPoints[i] = position;
            gravities[i] = gravity;
        }

        if (this.topology !== 'straight' && segments >= 24 && this.selfRepulsionClearanceFactor > 0) {
            const minClearance = Math.max(this.baseRadius * this.selfRepulsionClearanceFactor, 60);
            this._enforceNonSelfIntersection(rawPoints, minClearance);
            // Smooth any sharp kinks introduced by self-repulsion while keeping endpoints pinned
            for (let pass = 0; pass < 4; pass++) {
                const smoothed = rawPoints.map(p => p.clone());
                for (let i = 1; i < segments; i++) {
                    smoothed[i].set(0, 0, 0)
                        .addScaledVector(rawPoints[i - 1], 0.2)
                        .addScaledVector(rawPoints[i], 0.6)
                        .addScaledVector(rawPoints[i + 1], 0.2);
                }
                for (let i = 1; i < segments; i++) {
                    rawPoints[i].copy(smoothed[i]);
                }
            }
        }

        const frames = new Array(segments + 1);
        const qRot = new THREE.Quaternion();
        const refVec = new THREE.Vector3();

        for (let i = 0; i <= segments; i++) {
            const u = i / segments;
            const position = rawPoints[i];
            const pPrev = rawPoints[Math.max(0, i - 1)];
            const pNext = rawPoints[Math.min(segments, i + 1)];
            const tangent = new THREE.Vector3().subVectors(pNext, pPrev);
            if (tangent.lengthSq() < 1e-8) tangent.set(0, 0, 1);
            tangent.normalize();

            let normal;
            let binormal;
            if (i === 0) {
                refVec.set(Math.abs(tangent.y) > 0.9 ? 1 : 0, Math.abs(tangent.y) > 0.9 ? 0 : 1, 0);
                binormal = new THREE.Vector3().crossVectors(tangent, refVec).normalize();
                normal = new THREE.Vector3().crossVectors(binormal, tangent).normalize();
            } else {
                const prev = frames[i - 1];
                qRot.setFromUnitVectors(prev.tangent, tangent);
                normal = prev.normal.clone().applyQuaternion(qRot).normalize();
                normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
                binormal = new THREE.Vector3().crossVectors(tangent, normal).normalize();
            }

            frames[i] = {
                u,
                position,
                tangent,
                normal,
                binormal,
                gravity: gravities[i],
                curvature: 0,
                curvatureNormal: normal.clone()
            };
        }

        for (let i = 0; i <= segments; i++) {
            const fPrev = frames[Math.max(0, i - 1)];
            const fNext = frames[Math.min(segments, i + 1)];
            const ds = Math.max(1e-3, fNext.position.distanceTo(fPrev.position));
            const dT = new THREE.Vector3().subVectors(fNext.tangent, fPrev.tangent);
            const dTLen = dT.length();
            frames[i].curvature = dTLen / ds;
            if (dTLen > 1e-5) {
                frames[i].curvatureNormal = dT.divideScalar(dTLen);
            }
        }

        if (this._cachedFrameMap) {
            this._cachedFrameMap.set(segments, frames);
        }
        return frames;
    }

    getFrameAt(u, segments = 64, time = this.globalTime) {
        const frames = this._computeFrames(segments, time);
        const t = clamp01(u) * segments;
        const idx0 = Math.min(segments, Math.floor(t));
        const idx1 = Math.min(segments, idx0 + 1);
        const alpha = t - idx0;
        if (idx0 === idx1 || alpha <= 1e-5) {
            return frames[idx0];
        }
        const f0 = frames[idx0];
        const f1 = frames[idx1];
        const fPrev = frames[Math.max(0, idx0 - 1)];
        const fNext = frames[Math.min(segments, idx1 + 1)];
        const t2 = alpha * alpha;
        const t3 = t2 * alpha;
        const pos = new THREE.Vector3(
            0.5 * ((2 * f0.position.x) + (-fPrev.position.x + f1.position.x) * alpha + (2 * fPrev.position.x - 5 * f0.position.x + 4 * f1.position.x - fNext.position.x) * t2 + (-fPrev.position.x + 3 * f0.position.x - 3 * f1.position.x + fNext.position.x) * t3),
            0.5 * ((2 * f0.position.y) + (-fPrev.position.y + f1.position.y) * alpha + (2 * fPrev.position.y - 5 * f0.position.y + 4 * f1.position.y - fNext.position.y) * t2 + (-fPrev.position.y + 3 * f0.position.y - 3 * f1.position.y + fNext.position.y) * t3),
            0.5 * ((2 * f0.position.z) + (-fPrev.position.z + f1.position.z) * alpha + (2 * fPrev.position.z - 5 * f0.position.z + 4 * f1.position.z - fNext.position.z) * t2 + (-fPrev.position.z + 3 * f0.position.z - 3 * f1.position.z + fNext.position.z) * t3)
        );
        const ease = alpha * alpha * (3 - 2 * alpha);
        const tangent = f0.tangent.clone().lerp(f1.tangent, ease).normalize();
        const normal = f0.normal.clone().lerp(f1.normal, ease).normalize();
        const binormal = new THREE.Vector3().crossVectors(tangent, normal).normalize();
        const curvatureNormal = f0.curvatureNormal.clone().lerp(f1.curvatureNormal, ease);
        if (curvatureNormal.lengthSq() > 1e-6) curvatureNormal.normalize();
        return {
            u: clamp01(u),
            position: pos,
            tangent,
            normal,
            binormal,
            gravity: f0.gravity,
            curvature: f0.curvature * (1 - ease) + f1.curvature * ease,
            curvatureNormal
        };
    }

    /**
     * Constructs a pure unit Quaternion from the Parallel-Transport frame at normalized `u`
     * (normal = local X, binormal = local Y, tangent = local +Z forward). Zero gimbal lock.
     */
    getFrameQuaternionAt(u, segments = 64, time = this.globalTime) {
        const frame = this.getFrameAt(u, segments, time);
        const m = new THREE.Matrix4().makeBasis(frame.normal, frame.binormal, frame.tangent);
        return new THREE.Quaternion().setFromRotationMatrix(m).normalize();
    }

    /**
     * Fast nearest-frame lookup for an arbitrary 3D world position (used for wormhole-frame
     * radial gravity, camera tracking, and swing-twist roll decomposition).
     */
    getClosestFrameForPosition(pos, segments = 32, time = this.globalTime) {
        const frames = this._computeFrames(segments, time);
        let best = frames[0];
        let bestDistSq = Infinity;
        const px = pos.x || 0;
        const py = pos.y || 0;
        const pz = pos.z || 0;
        for (let i = 0; i < frames.length; i++) {
            const f = frames[i];
            const dx = f.position.x - px;
            const dy = f.position.y - py;
            const dz = f.position.z - pz;
            const dSq = dx * dx + dy * dy + dz * dz;
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                best = f;
            }
        }
        return best;
    }

    getCurvePointAt(u, time = this.globalTime) {
        return this.getBaseCenterlinePointAt(u, time).position;
    }

    /**
     * Mid-tunnel sine turbulence combined with 3D-sampled Perlin noise rotated
     * through 12D stepped cyclically every `noiseCycleTicks` (23 ticks) near
     * entrance, mid-realspace, and exit. Never alters tunnel color or drag.
     */
    getRealspaceNoiseRadialOffset(u, theta, tick = this.tick, cosTheta = null, sinTheta = null) {
        const t = clamp01(u);
        const midSineEnvelope = Math.sin(Math.PI * t); // peaks strictly in mid-tunnel (u=0.5)
        const portalShear = Math.exp(-t * 14) + Math.exp(-(1 - t) * 14);
        const weight = midSineEnvelope * 0.75 + portalShear * 0.45;

        const c = cosTheta !== null ? cosTheta : Math.cos(theta);
        const s = sinTheta !== null ? sinTheta : Math.sin(theta);
        const nx = c * 1.4;
        const ny = s * 1.4;
        const nz = t * 6.0;
        const perlinVal = this.perlin12D.sample12DCycled(nx, ny, nz, tick);
        return perlinVal * weight * 4.5;
    }

    getRealspaceNoiseDisplacement(u, theta, tick = this.tick) {
        const t = clamp01(u);
        const midSineEnvelope = Math.sin(Math.PI * t); // peaks strictly in mid-tunnel (u=0.5)
        const portalShear = Math.exp(-t * 14) + Math.exp(-(1 - t) * 14);
        const weight = midSineEnvelope * 0.75 + portalShear * 0.45;

        const nx = Math.cos(theta) * 1.4;
        const ny = Math.sin(theta) * 1.4;
        const nz = t * 6.0;
        const perlinVal = this.perlin12D.sample12DCycled(nx, ny, nz, tick);
        return {
            turbulenceEnvelope: midSineEnvelope,
            noiseValue: perlinVal,
            radialOffset: perlinVal * weight * 4.5
        };
    }

    /**
     * Superposes standing-wave ("guitar string") wall vibrations induced by all ships
     * currently inside the tunnel.
     */
    getStandingWaveDisplacement(u, theta, time = this.globalTime) {
        const t = clamp01(u);
        let sum = 0;
        for (const ship of this.ships.values()) {
            const freqs = ship.componentFrequencies || [];
            for (let k = 0; k < freqs.length; k++) {
                const c = freqs[k];
                const freqHz = Number(c.frequency) || 220;
                const amp = Number.isFinite(c.amplitude) ? c.amplitude : 0.5;
                const modeN = Number.isInteger(c.harmonicOrder) && c.harmonicOrder > 0 ? c.harmonicOrder : ((k % 4) + 1);
                const omega = (freqHz / 440) * 1.35;
                const axialEnvelope = Math.sin(modeN * Math.PI * t);
                const spatialHarmonic = Math.cos(omega * time + modeN * theta);
                sum += amp * axialEnvelope * spatialHarmonic;
            }
        }
        return sum * 2.8;
    }

    /**
     * Computes wall-contact deformation and guitar-string opposite-node reaction force
     * when a ship presses against the tunnel wall at `(ship.u, ship.theta)`.
     */
    computeWallContactResponse(shipState, time = this.globalTime) {
        if (!shipState || !(shipState.wallContactPressure > 0)) {
            return {
                localBulge: 0,
                oppositeNodeDeflection: 0,
                reactionForce: { x: 0, y: 0, z: 0 }
            };
        }

        const uContact = clamp01(shipState.u ?? 0.5);
        const thetaContact = Number.isFinite(shipState.theta) ? shipState.theta : 0;
        const pressure = Math.max(0, shipState.wallContactPressure);
        const primaryMode = Math.max(1, shipState.componentFrequencies?.[0]?.harmonicOrder || 2);
        const nodeSpacing = 1 / primaryMode;

        const frame = this.getFrameAt(uContact, 48, time);
        const outwardDir = frame.normal.clone().multiplyScalar(Math.cos(thetaContact))
            .addScaledVector(frame.binormal, Math.sin(thetaContact))
            .normalize();

        // Restoring reaction force pushes ship back inward from wall AND includes standing-wave bounce
        const forceMag = pressure * 35.0;
        const reactionForce = {
            x: -outwardDir.x * forceMag,
            y: -outwardDir.y * forceMag,
            z: -outwardDir.z * forceMag
        };

        return {
            uContact,
            thetaContact,
            nodeSpacing,
            outwardDirection: { x: outwardDir.x, y: outwardDir.y, z: outwardDir.z },
            localBulge: pressure * 4.5,
            oppositeNodeDeflection: -pressure * 2.75,
            reactionForce
        };
    }

    /**
     * Evaluates wall-contact displacement contribution at arbitrary `(u, theta)` from all ships pressing walls.
     */
    getWallContactDisplacementAt(u, theta) {
        const t = clamp01(u);
        let total = 0;
        for (const ship of this.ships.values()) {
            const p = ship.wallContactPressure;
            if (!(p > 0)) continue;
            const uc = clamp01(ship.u);
            const tc = Number.isFinite(ship.theta) ? ship.theta : 0;
            const modeN = Math.max(1, ship.componentFrequencies?.[0]?.harmonicOrder || 2);
            const nodeSpacing = 1 / modeN;
            const dist = Math.abs(t - uc);
            const cosAng = Math.cos(theta - tc);

            if (dist < 0.045) {
                const ovWeight = Number.isFinite(ship.smoothOverdrive) ? ship.smoothOverdrive : (ship.overdriveActive ? 1 : 0);
                const overdriveBoost = 1.0 + 0.6 * ovWeight;
                const tightBulge = Math.exp(-(dist * dist) / (2 * 0.006 * 0.006)) * 5.2 * overdriveBoost;
                const wakeRipple = Math.sin(dist * 340 - (this.globalTime || 0) * 9.0) * Math.exp(-dist * 55) * 2.8 * overdriveBoost;
                total += p * (tightBulge + wakeRipple) * (0.35 + 0.65 * Math.max(0, cosAng));
            }
            if (dist < nodeSpacing * 0.45) {
                // Local push outward in the direction of the ship on the wall
                const localBell = Math.exp(-(dist * dist) / (2 * Math.pow(nodeSpacing * 0.22, 2)));
                total += p * 4.5 * localBell * cosAng;
            } else if (dist >= nodeSpacing * 0.45 && dist <= nodeSpacing * 1.4) {
                // Corresponding opposite-node counter-displacement beyond nearest string node
                const oppPhase = -Math.sin(((dist - nodeSpacing * 0.45) / (nodeSpacing * 0.95)) * Math.PI);
                total += p * 3.0 * oppPhase * cosAng;
            }
        }
        return total;
    }

    /**
     * Precomputes typed-array cos/sin lookup tables per radial ring segment count for zero-alloc vertex loops.
     */
    _getRadialTrigTables(rad) {
        if (this._radialTrigCache.has(rad)) {
            return this._radialTrigCache.get(rad);
        }
        const len = rad + 1;
        const cosTable = new Float64Array(len);
        const sinTable = new Float64Array(len);
        const thetaTable = new Float64Array(len);
        const vTable = new Float32Array(len);
        for (let i = 0; i <= rad; i++) {
            const v = i / rad;
            const theta = v * Math.PI * 2;
            vTable[i] = v;
            thetaTable[i] = theta;
            cosTable[i] = Math.cos(theta);
            sinTable[i] = Math.sin(theta);
        }
        const entry = { cosTable, sinTable, thetaTable, vTable };
        this._radialTrigCache.set(rad, entry);
        return entry;
    }

    /**
     * Injects a timed Vortex Manipulator Hack ('pinch' | 'ripple' | 'whip') or Pounding Shield wall impact wave.
     */
    applyVortexHack({
        id = null,
        kind = 'ripple',
        u = 0.5,
        theta = 0,
        strength = 8,
        duration = 6,
        harmonicFrequency = 440
    } = {}) {
        const cleanKind = ['pinch', 'ripple', 'whip'].includes(kind) ? kind : 'ripple';
        const dist = {
            id: id || `vortex-${cleanKind}-${this.activeVortexDistortions.length + 1}`,
            kind: cleanKind,
            u: clamp01(u),
            theta: Number.isFinite(theta) ? theta : 0,
            strength: Math.max(0.5, Math.min(28, Number(strength) || 8)),
            duration: Math.max(0.25, Number(duration) || 6),
            createdAt: this.globalTime,
            harmonicFrequency: Math.max(40, Number(harmonicFrequency) || 440)
        };
        this.activeVortexDistortions.push(dist);
        if (this.activeVortexDistortions.length > 32) {
            this.activeVortexDistortions.shift();
        }
        return dist;
    }

    /**
     * Records a Pounding Shield ship-on-ship collision that simultaneously deforms the adjacent vortex wall.
     */
    applyPoundingShieldImpact({ u = 0.5, theta = 0, impulse = 10, duration = 4 } = {}) {
        return this.applyVortexHack({
            kind: 'whip',
            u,
            theta,
            strength: Math.max(2, Math.min(24, Number(impulse) || 10)),
            duration
        });
    }

    getVortexHackDisplacementAt(u, theta, time = this.globalTime) {
        if (!this.activeVortexDistortions || this.activeVortexDistortions.length === 0) return 0;
        let offset = 0;
        for (let k = 0; k < this.activeVortexDistortions.length; k++) {
            const d = this.activeVortexDistortions[k];
            const age = time - d.createdAt;
            if (age < 0 || age > d.duration) continue;
            const envelope = Math.sin(Math.PI * (age / d.duration));
            const du = u - d.u;
            const dTheta = theta - d.theta;

            if (d.kind === 'pinch') {
                // Radial squeeze constricting the passage at target u
                const axial = Math.exp(-(du * du) / (2 * 0.035 * 0.035));
                offset -= d.strength * axial * envelope * (0.75 + 0.25 * Math.cos(2 * dTheta));
            } else if (d.kind === 'whip') {
                // Asymmetric whiplash surge pushing one wall sharply while rebounding opposite
                const axial = Math.exp(-(du * du) / (2 * 0.05 * 0.05));
                offset += d.strength * axial * envelope * Math.cos(dTheta + age * 4.5);
            } else {
                // Standing multi-crest ripple train propagating from source u
                const axial = Math.exp(-(du * du) / (2 * 0.09 * 0.09));
                offset += (d.strength * 0.65) * axial * envelope * Math.sin(du * 48 - age * 8 + dTheta * 2);
            }
        }
        return offset;
    }

    getRunningWaveAt(u, time = this.globalTime) {
        if (!(time > 0)) return 0;
        const waveCenter = 0.5 + 0.42 * Math.sin(time * 0.22);
        const du = clamp01(u) - waveCenter;
        const env = Math.exp(-(du * du) / (2 * 0.028 * 0.028));
        return Math.sin(du * 220 - time * 5.0) * 6.5 * env;
    }

    getPinchThroatModAt(u, time = this.globalTime) {
        if (!(time > 0)) return 0;
        if (!this.pinchThroats) {
            const sections = Array.isArray(this.course?.sections) ? this.course.sections : [];
            this.pinchThroats = [];
            for (let i = 0; i < sections.length; i++) {
                const sec = sections[i];
                const isDramatic = sec?.name === 'Bridge'
                    || sec?.name === 'Solo'
                    || sec?.ordealStage === 'Fork'
                    || sec?.ordealStage === 'Cross'
                    || (Number(sec?.instability) || 0) >= 0.45;
                if (isDramatic && Number.isFinite(sec.startU) && Number.isFinite(sec.endU)) {
                    this.pinchThroats.push({
                        u: (sec.startU + sec.endU) * 0.5,
                        freq: 0.95 + (Number(sec.instability) || 0.4) * 0.9,
                        phase: i * 1.4
                    });
                }
            }
        }
        const throats = this.pinchThroats;
        if (!throats.length) return 0;
        const t = clamp01(u);
        let mod = 0;
        for (let i = 0; i < throats.length; i++) {
            const th = throats[i];
            const du = t - th.u;
            if (Math.abs(du) < 0.035) {
                const bell = Math.exp(-(du * du) / (2 * 0.012 * 0.012));
                const cycle = 0.5 + 0.5 * Math.sin(time * th.freq + th.phase);
                mod -= 14 * cycle * bell;
            }
        }
        return mod;
    }

    /**
     * Zero-allocation scalar radius sample matching `sampleWallDisplacement(...).totalRadius`.
     */
    sampleWallDisplacementRadius(u, theta, time = this.globalTime, cosTheta = null, sinTheta = null) {
        const profile = this.getProfileRadiusAt(u);
        const wave = this.getStandingWaveDisplacement(u, theta, time);
        const contact = this.getWallContactDisplacementAt(u, theta);
        const noise = this.getRealspaceNoiseRadialOffset(u, theta, this.tick, cosTheta, sinTheta);
        const hack = this.getVortexHackDisplacementAt(u, theta, time);
        const soliton = this.getRunningWaveAt(u, time) + this.getPinchThroatModAt(u, time);
        return Math.max(4, profile + wave + contact + noise + hack + soliton);
    }

    /**
     * Combined radial surface displacement at `(u, theta)` relative to the frame centerline.
     */
    sampleWallDisplacement(u, theta, time = this.globalTime) {
        const profile = this.getProfileRadiusAt(u);
        const wave = this.getStandingWaveDisplacement(u, theta, time);
        const contact = this.getWallContactDisplacementAt(u, theta);
        const noise = this.getRealspaceNoiseDisplacement(u, theta, this.tick).radialOffset;
        const hack = this.getVortexHackDisplacementAt(u, theta, time);
        return {
            baseProfileRadius: profile,
            standingWave: wave,
            contactDisplacement: contact,
            noiseDisplacement: noise,
            vortexHackDisplacement: hack,
            totalRadius: Math.max(4, profile + wave + contact + noise + hack)
        };
    }

    /**
     * Builds the indexed 3D BufferGeometry for the wormhole tunnel with Parallel-Transport frames,
     * opening/closing funnels, complex topology, gravitational bends, planetary perturbations,
     * standing waves, wall contact bulges, and 12D-cycled Perlin surface detail.
     */
    buildTunnelGeometry({ axialSegments = 96, radialSegments = 24 } = {}) {
        const ax = Math.max(16, Math.round(axialSegments));
        const rad = Math.max(8, Math.round(radialSegments));
        const vertCount = (ax + 1) * (rad + 1);

        const positions = new Float32Array(vertCount * 3);
        const uvs = new Float32Array(vertCount * 2);
        const indices = [];

        for (let j = 0; j < ax; j++) {
            for (let i = 0; i < rad; i++) {
                const a = j * (rad + 1) + i;
                const b = a + 1;
                const c = (j + 1) * (rad + 1) + i;
                const d = c + 1;
                indices.push(a, c, b);
                indices.push(b, c, d);
            }
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        geometry.setIndex(indices);
        geometry.userData.axialSegments = ax;
        geometry.userData.radialSegments = rad;

        this.updateTunnelGeometry(geometry, 0);
        return geometry;
    }

    /**
     * Advances simulation time/ticks (stepping the 12D noise basis every 23 ticks), updates
     * vertices in place (preserving full wormhole integrity at every FPS tier), and returns
     * live uniform values for WormholeShader.
     */
    updateTunnelGeometry(geometry, deltaSeconds = 0, options = {}) {
        if (deltaSeconds > 0) {
            this.update(deltaSeconds);
        }

        const ax = geometry?.userData?.axialSegments || 96;
        const rad = geometry?.userData?.radialSegments || 24;
        const posAttr = geometry?.getAttribute?.('position');
        const uvAttr = geometry?.getAttribute?.('uv');

        if (posAttr && uvAttr) {
            const baseSplineRes = Math.min(ax, this.frameResolution || 192);
            this._computeFrames(baseSplineRes, this.globalTime);
            const { cosTable, sinTable, thetaTable, vTable } = this._getRadialTrigTables(rad);
            const writeTarget = Boolean(options.interpolateTarget);
            let targetArr = posAttr.array;
            if (writeTarget) {
                if (!geometry.userData.targetPositions || geometry.userData.targetPositions.length !== posAttr.array.length) {
                    geometry.userData.targetPositions = new Float32Array(posAttr.array);
                }
                targetArr = geometry.userData.targetPositions;
            }
            const posArr = targetArr;
            const uvArr = uvAttr.array;
            const writeUVs = !geometry.userData.uvInitialized;

            let idx = 0;
            let uvIdx = 0;
            for (let j = 0; j <= ax; j++) {
                const u = j / ax;
                const frame = this.getFrameAt(u, baseSplineRes, this.globalTime);
                const { tidalAmplitude, tidalAngle } = frame.gravity;
                const fnx = frame.normal.x;
                const fny = frame.normal.y;
                const fnz = frame.normal.z;
                const fbx = frame.binormal.x;
                const fby = frame.binormal.y;
                const fbz = frame.binormal.z;
                const fpx = frame.position.x;
                const fpy = frame.position.y;
                const fpz = frame.position.z;

                for (let i = 0; i <= rad; i++) {
                    const cosT = cosTable[i];
                    const sinT = sinTable[i];
                    const theta = thetaTable[i];
                    const baseR = this.sampleWallDisplacementRadius(u, theta, this.globalTime, cosT, sinT);
                    const tidalMod = tidalAmplitude * Math.cos(2 * (theta - tidalAngle));
                    const r = Math.max(4, baseR + tidalMod);

                    const dirX = fnx * cosT + fbx * sinT;
                    const dirY = fny * cosT + fby * sinT;
                    const dirZ = fnz * cosT + fbz * sinT;

                    posArr[idx++] = fpx + dirX * r;
                    posArr[idx++] = fpy + dirY * r;
                    posArr[idx++] = fpz + dirZ * r;
                    if (writeUVs) {
                        uvArr[uvIdx++] = vTable[i];
                        uvArr[uvIdx++] = u;
                    }
                }
            }
            if (!writeTarget) {
                posAttr.needsUpdate = true;
            }
            if (writeUVs) {
                uvAttr.needsUpdate = true;
                geometry.userData.uvInitialized = true;
            }
            const normalStride = Math.max(1, Math.trunc(Number(options.normalRecomputeStride) || 1));
            if (normalStride === 1 || (this.tick % normalStride) === 0 || !geometry.userData.normalsInitialized) {
                geometry.computeVertexNormals();
                // Weld radial seam normals at i = 0 and i = rad so no black seam line appears
                const normAttr = geometry.getAttribute?.('normal');
                if (normAttr && normAttr.array) {
                    const nArr = normAttr.array;
                    for (let j = 0; j <= ax; j++) {
                        const i0 = (j * (rad + 1)) * 3;
                        const iLast = (j * (rad + 1) + rad) * 3;
                        const nx = nArr[i0] + nArr[iLast];
                        const ny = nArr[i0 + 1] + nArr[iLast + 1];
                        const nz = nArr[i0 + 2] + nArr[iLast + 2];
                        const len = Math.hypot(nx, ny, nz) || 1;
                        nArr[i0] = nArr[iLast] = nx / len;
                        nArr[i0 + 1] = nArr[iLast + 1] = ny / len;
                        nArr[i0 + 2] = nArr[iLast + 2] = nz / len;
                    }
                    normAttr.needsUpdate = true;
                }
                geometry.userData.normalsInitialized = true;
            }
            if (!geometry.userData.boundingSphereInitialized || (this.tick % 12) === 0) {
                geometry.computeBoundingSphere();
                geometry.userData.boundingSphereInitialized = true;
            }
        }

        const midState = this.getStateAt(0.5);
        return {
            tick: this.tick,
            noiseCycleStep: Math.floor(this.tick / this.noiseCycleTicks),
            instability: midState.instability,
            consonance: midState.consonance,
            turbulence: midState.turbulence,
            beatPulse: midState.musicCue?.beatPulse || 0
        };
    }

    interpolateTunnelGeometry(geometry, alpha = 0.25) {
        const posAttr = geometry?.getAttribute?.('position');
        const targetArr = geometry?.userData?.targetPositions;
        if (!posAttr || !targetArr || targetArr.length !== posAttr.array.length) return false;
        const posArr = posAttr.array;
        const a = Math.max(0, Math.min(1, Number(alpha) || 0.25));
        for (let i = 0; i < posArr.length; i++) {
            posArr[i] += (targetArr[i] - posArr[i]) * a;
        }
        posAttr.needsUpdate = true;
        return true;
    }

    update(deltaTime = 0) {
        const dt = Number.isFinite(deltaTime) ? Math.max(0, deltaTime) : 0;
        this.globalTime += dt;
        if (dt > 0) {
            this.tick += 1;
        }
    }

    /**
     * Backward-compatible + enriched state query along normalized tunnel progress `u` in [0, 1].
     */
    getStateAt(progress) {
        const u = clamp01(progress);
        const section = this.getSectionAt(u);
        const musicCue = this.getMusicCueAt(u, this.globalTime);
        const radius = this.getProfileRadiusAt(u);
        const turbulence = Math.sin(Math.PI * u);
        const { position, gravity } = this.getBaseCenterlinePointAt(u, this.globalTime);

        const nearbyObstacles = this.getActiveObstacles(this.globalTime)
            .filter(obs => Math.abs((obs.currentU ?? obs.u) - u) <= 0.08);

        return {
            progress: u,
            radius,
            stabilizedRadius: this.getStabilizedTubeRadius(),
            turbulence,
            noiseCycleStep: Math.floor(this.tick / this.noiseCycleTicks),
            centerlinePosition: { x: position.x, y: position.y, z: position.z },
            gravityWellIntensity: gravity.gravityWellIntensity,
            mode: section?.mode || 'Ionian',
            tonic: section?.tonic || 'C',
            root: section?.root || [1, 1],
            tuningHz: section?.tuningHz || 440,
            systemId: section?.systemId || null,
            systemName: section?.systemName || null,
            keyChangeFromPrevious: Boolean(section?.keyChangeFromPrevious),
            consonance: section?.consonance ?? 1,
            instability: section?.instability ?? 0,
            lanes: section?.lanes || [],
            tunnelBranches: false,
            ordealSplitType: section?.ordealSplitType || 'none',
            wallPaths: section?.wallPaths || [],
            nearbyObstacles,
            musicCue
        };
    }

    getCurrentChord(progress) {
        const sec = this.getSectionAt(progress);
        if (!sec) return 'I';
        if (sec.instability >= 0.6) return 'V';
        if (sec.mode === 'Phrygian' || sec.mode === 'Aeolian') return 'iv';
        return 'I';
    }

    getNoteFromChord(chord) {
        const c = String(chord || 'I').trim();
        if (c === 'V') return this.song.key === 'C' ? 'G' : 'D';
        if (c === 'IV' || c === 'iv') return 'F';
        return this.song.key || 'C';
    }

    /**
     * Attempts an orbital loop shortcut breach at normalized progress `u` and angle `theta`.
     * Racers moving at or above the escape threshold cut across the curvature loop and collapse
     * the pinched shortcut segment behind them; racers below threshold risk realspace ejection.
     */
    attemptOrbitalShortcutBreach(u, theta = 0, shipSpeed = 0) {
        const clampedU = clamp01(u);
        const speed = Number.isFinite(shipSpeed) ? shipSpeed : 0;
        const segmentKey = Math.floor(clampedU * 20);

        if (this.collapsedShortcutSegments.has(segmentKey)) {
            return {
                success: false,
                reason: 'segment_already_collapsed',
                ejectedToRealspace: false,
                fromU: clampedU,
                theta,
                shipSpeed: speed,
                segmentKey,
                collapsed: true
            };
        }

        const state = this.getStateAt(clampedU);
        const escapeThreshold = this.orbitalShortcutEscapeThreshold + (state.gravityWellIntensity || 0) * 15;

        if (speed < escapeThreshold) {
            return {
                success: false,
                reason: 'below_escape_threshold',
                ejectedToRealspace: true,
                fromU: clampedU,
                theta,
                shipSpeed: speed,
                escapeThreshold,
                segmentKey,
                collapsed: false
            };
        }

        const targetU = clamp01(clampedU + 0.12);
        this.collapsedShortcutSegments.add(segmentKey);

        return {
            success: true,
            reason: 'shortcut_breached',
            ejectedToRealspace: false,
            fromU: clampedU,
            targetU,
            theta,
            shipSpeed: speed,
            escapeThreshold,
            segmentKey,
            collapsed: true
        };
    }
}
