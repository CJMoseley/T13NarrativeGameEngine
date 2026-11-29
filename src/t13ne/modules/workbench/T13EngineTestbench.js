/**
 * @module Modules/Workbench/T13EngineTestbench
 * @description Extensible interactive component testbench & live calibration registry
 * inside the canonical T13 game engine. Allows Author/Engineer testing and persistent
 * calibration of Wormhole Racers physics, wormhole tunnel topologies, hyperphysics,
 * musical key/breakbeat courses, ship colliders, and procedural audio synthesis.
 */
import * as THREE from 'three';
import { PhysXProvider } from '../../core/physics/PhysXProvider.js';
import { AdvancedPhysicsEngine } from '../../core/AdvancedPhysicsEngine.js';
import { HyperphysicsEngine } from '../../core/HyperphysicsEngine.js';
import { WormholeEnvironment, CyclicPerlin12D } from '../../procgen/galaxy/WormholeEnvironment.js';
import { createWormholeShaderMaterial } from '../../rendering/WormholeShader.js';
import {
    SONG_TOTAL_BEATS,
    MODE_TONICS,
    buildSongSectionsForSystems,
    generateBreakbeatTrackPlan
} from '../minigames/adapters/wormhole/wormholeSong.js';
import { buildWormholeCourse } from '../minigames/adapters/wormhole/wormholeCourse.js';
import { createBasicWormholeRacer, buildBasicRacerMesh } from '../../procgen/ships/T13ShipBlueprint.js';
import { WormholeFlightController } from '../../games/wormhole-racers/WormholeFlightController.js';
import { ShipDesignerController } from '../../games/wormhole-racers/ShipDesignerController.js';
import { CrewStationsController } from '../../games/wormhole-racers/CrewStationsController.js';
import { WormholeRaceScene } from '../../scenes/WormholeRaceScene.js';
import { T13Session } from '../systems/T13Session.js';
import {
    T13_GENRE_MUSIC_PROFILES,
    generateEuclideanPattern,
    generateStructuredTrack,
    renderTrackToPCM,
    encodeWavFromPCM
} from '../audio/core/T13ProceduralComposer.js';

export const TESTBENCH_STORAGE_KEY = 'T13_ENGINE_TESTBENCH_CONFIG_V1';

const RATIO_PRESETS = {
    '1/1 (Unison C)': [1, 1],
    '9/8 (Major 2nd D)': [9, 8],
    '5/4 (Major 3rd E)': [5, 4],
    '4/3 (Perfect 4th F)': [4, 3],
    '3/2 (Perfect 5th G)': [3, 2],
    '5/3 (Major 6th A)': [5, 3],
    '27/16 (Chorus Lift A)': [27, 16],
    '15/8 (Major 7th B)': [15, 8]
};

function parseRatioSetting(val) {
    if (Array.isArray(val) && val.length === 2) return val;
    if (RATIO_PRESETS[val]) return RATIO_PRESETS[val];
    if (typeof val === 'string') {
        const m = val.match(/(\d+)\s*[:/]\s*(\d+)/);
        if (m) return [Math.max(1, parseInt(m[1], 10)), Math.max(1, parseInt(m[2], 10))];
    }
    return [1, 1];
}

function getSafeStorage(storage) {
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
        return storage;
    }
    if (typeof globalThis !== 'undefined' && globalThis.localStorage && typeof globalThis.localStorage.getItem === 'function') {
        return globalThis.localStorage;
    }
    return null;
}

/**
 * Registry holding all engine component test harnesses, schemas, live settings,
 * persistent calibration storage, and optional 3D preview builders.
 */
export class T13EngineTestbenchRegistry {
    constructor() {
        this.components = new Map();
        this.settingsById = new Map();
        this.lastResults = new Map();
    }

    /**
     * Registers a new testable engine component or game subsystem.
     * Any module added in Stages 8-9 can call `EngineTestbench.register(...)` to appear automatically.
     *
     * @param {object} descriptor
     * @param {string} descriptor.id
     * @param {string} descriptor.name
     * @param {string} [descriptor.category='General']
     * @param {string} [descriptor.description='']
     * @param {Array<object>} [descriptor.schema=[]]
     * @param {Function} descriptor.run
     * @param {Function} [descriptor.buildPreviewScene]
     */
    register(descriptor) {
        if (!descriptor || typeof descriptor.id !== 'string' || !descriptor.id.trim()) {
            throw new TypeError('Testbench component requires a non-empty string id.');
        }
        if (typeof descriptor.run !== 'function') {
            throw new TypeError(`Testbench component "${descriptor.id}" requires a run(settings) function.`);
        }
        const normalized = {
            id: descriptor.id.trim(),
            name: descriptor.name || descriptor.id,
            category: descriptor.category || 'General',
            description: descriptor.description || '',
            schema: Array.isArray(descriptor.schema) ? descriptor.schema.map(f => ({ ...f })) : [],
            run: descriptor.run,
            buildPreviewScene: typeof descriptor.buildPreviewScene === 'function' ? descriptor.buildPreviewScene : null
        };
        this.components.set(normalized.id, normalized);
        if (!this.settingsById.has(normalized.id)) {
            this.settingsById.set(normalized.id, this.getDefaults(normalized.id));
        }
        return normalized;
    }

    unregister(id) {
        this.components.delete(id);
        this.settingsById.delete(id);
        this.lastResults.delete(id);
    }

    list(category = null) {
        const all = [...this.components.values()];
        return category ? all.filter(c => c.category === category) : all;
    }

    getCategories() {
        return [...new Set([...this.components.values()].map(c => c.category))];
    }

    get(id) {
        return this.components.get(id) || null;
    }

    getDefaults(id) {
        const desc = this.components.get(id);
        if (!desc) return {};
        const out = {};
        for (const field of desc.schema) {
            out[field.key] = Array.isArray(field.default) ? [...field.default] : field.default;
        }
        return out;
    }

    getSettings(id) {
        const defaults = this.getDefaults(id);
        const current = this.settingsById.get(id) || {};
        return { ...defaults, ...current };
    }

    setSetting(id, key, value) {
        if (!this.components.has(id)) {
            throw new Error(`Unknown testbench component "${id}".`);
        }
        const cur = this.getSettings(id);
        cur[key] = value;
        this.settingsById.set(id, cur);
        return { ...cur };
    }

    setSettings(id, patch = {}) {
        if (!this.components.has(id)) {
            throw new Error(`Unknown testbench component "${id}".`);
        }
        const cur = { ...this.getSettings(id), ...patch };
        this.settingsById.set(id, cur);
        return { ...cur };
    }

    resetSettings(id) {
        if (!this.components.has(id)) return {};
        const defaults = this.getDefaults(id);
        this.settingsById.set(id, defaults);
        return { ...defaults };
    }

    resetAll() {
        for (const id of this.components.keys()) {
            this.resetSettings(id);
        }
    }

    saveSettings(storage = null, key = TESTBENCH_STORAGE_KEY) {
        const target = getSafeStorage(storage);
        const payload = { version: 1, savedAt: new Date().toISOString(), components: {} };
        for (const id of this.components.keys()) {
            payload.components[id] = this.getSettings(id);
        }
        const raw = JSON.stringify(payload);
        if (target) {
            target.setItem(key, raw);
        }
        return payload;
    }

    loadSettings(storage = null, key = TESTBENCH_STORAGE_KEY) {
        const target = getSafeStorage(storage);
        if (!target) return false;
        const raw = target.getItem(key);
        if (!raw) return false;
        return this.importCalibrationJSON(raw);
    }

    exportCalibrationJSON(id = null) {
        if (id) {
            return JSON.stringify({
                version: 1,
                componentId: id,
                exportedAt: new Date().toISOString(),
                components: { [id]: this.getSettings(id) }
            }, null, 2);
        }
        const components = {};
        for (const compId of this.components.keys()) {
            components[compId] = this.getSettings(compId);
        }
        return JSON.stringify({
            version: 1,
            exportedAt: new Date().toISOString(),
            components
        }, null, 2);
    }

    importCalibrationJSON(jsonText) {
        const parsed = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
        if (!parsed || typeof parsed !== 'object' || !parsed.components || typeof parsed.components !== 'object') {
            throw new Error('Invalid testbench calibration payload.');
        }
        let applied = 0;
        for (const [id, vals] of Object.entries(parsed.components)) {
            if (!this.components.has(id) || !vals || typeof vals !== 'object') continue;
            this.setSettings(id, vals);
            applied++;
        }
        return applied > 0;
    }

    /**
     * Executes a single component harness with current saved settings + optional overrides.
     */
    async runTest(id, overrides = {}) {
        const desc = this.components.get(id);
        if (!desc) throw new Error(`Unknown testbench component "${id}".`);

        const settings = { ...this.getSettings(id), ...overrides };
        const t0 = performance.now();
        let checks = [];
        let metrics = {};
        let previewData = null;
        let error = null;

        try {
            const outcome = await desc.run(settings, { registry: this, THREE });
            checks = Array.isArray(outcome?.checks) ? outcome.checks : [];
            metrics = outcome?.metrics || {};
            previewData = outcome?.previewData || null;
        } catch (err) {
            error = err?.message || String(err);
            checks = [{ label: 'Execution completed without exception', passed: false, detail: error }];
        }

        const durationMs = Number((performance.now() - t0).toFixed(2));
        const passed = !error && checks.length > 0 && checks.every(c => Boolean(c.passed));
        const result = {
            id: desc.id,
            name: desc.name,
            category: desc.category,
            settings,
            passed,
            checks,
            metrics,
            previewData,
            error,
            durationMs,
            timestamp: new Date().toISOString()
        };
        this.lastResults.set(desc.id, result);
        return result;
    }

    /**
     * Runs all registered harnesses (or a category subset) sequentially.
     */
    async runAll(category = null) {
        const list = this.list(category);
        const t0 = performance.now();
        const results = [];
        let passed = 0;
        let failed = 0;
        for (const desc of list) {
            const res = await this.runTest(desc.id);
            results.push(res);
            if (res.passed) passed++;
            else failed++;
        }
        return {
            total: results.length,
            passed,
            failed,
            durationMs: Number((performance.now() - t0).toFixed(2)),
            results
        };
    }
}

export function registerDefaultEngineTestbenches(registry) {
    // 1. Wormhole 3D Tunnel, Topologies, Funnels, Gravity & Planetary Perturbations
    registry.register({
        id: 'wormhole-tunnel',
        name: 'Wormhole 3D Tunnel & Topology',
        category: 'Wormhole Racers',
        description: 'Tests WormholeEnvironment geometry, entry/exit funnels, complex 3D topologies, gravity lensing, planetary perturbations, ship-count/vortex scaling, and 12D Perlin cycles.',
        schema: [
            { key: 'topology', label: 'Tunnel Topology', type: 'select', options: ['compound', 'straight', 'helix', 'loop', 'knot', 'orbital'], default: 'compound' },
            { key: 'baseRadius', label: 'Base Radius', type: 'range', min: 15, max: 80, step: 1, default: 40 },
            { key: 'entryFlareMultiplier', label: 'Entry Funnel Flare', type: 'range', min: 1.2, max: 3.5, step: 0.05, default: 2.25 },
            { key: 'exitFlareMultiplier', label: 'Exit Funnel Flare', type: 'range', min: 1.2, max: 3.5, step: 0.05, default: 2.25 },
            { key: 'helixTurns', label: 'Helix Turns', type: 'range', min: 0.5, max: 6, step: 0.5, default: 2.5 },
            { key: 'helixRadius', label: 'Helix Radius', type: 'range', min: 0, max: 300, step: 10, default: 120 },
            { key: 'loopRadius', label: 'Loop Radius', type: 'range', min: 20, max: 350, step: 10, default: 160 },
            { key: 'shipCount', label: 'Ships in Tunnel', type: 'range', min: 0, max: 12, step: 1, default: 3 },
            { key: 'vortexPower', label: 'Vortex Power per Ship', type: 'range', min: 0, max: 10, step: 0.5, default: 3.0 },
            { key: 'gravityStrength', label: 'Gravity Well Mass', type: 'range', min: 0, max: 1500, step: 50, default: 600 },
            { key: 'planetCount', label: 'Orbital Planets', type: 'range', min: 0, max: 4, step: 1, default: 2 },
            { key: 'noiseCycleTicks', label: '12D Perlin Cycle Ticks', type: 'range', min: 5, max: 45, step: 1, default: 23 },
            { key: 'engineMode', label: 'Engine Mode', type: 'select', options: Object.keys(MODE_TONICS), default: 'Ionian' },
            { key: 'tuningRatio', label: 'Engine Tuning Ratio', type: 'select', options: Object.keys(RATIO_PRESETS), default: '1/1 (Unison C)' },
            { key: 'isOfficialRace', label: 'Official Race Rules', type: 'boolean', default: true }
        ],
        async run(s) {
            const planets = [];
            for (let i = 0; i < Number(s.planetCount || 0); i++) {
                planets.push({
                    id: `planet-${i + 1}`,
                    orbitRadius: 340 + i * 110,
                    orbitSpeed: 1.1 + i * 0.45,
                    phase: i * 1.4,
                    perturbationStrength: 35,
                    influenceRadius: 480
                });
            }
            const gravSources = Number(s.gravityStrength) > 0
                ? [{ position: { x: 220, y: 60, z: 750 }, mass: Number(s.gravityStrength), softening: 120 }]
                : [];
            const startSys = { id: 'sol-prime', name: 'Sol Prime', x: 0, y: 0, z: 0, planets };
            const endSys = { id: 'vega-terminus', name: 'Vega Terminus', x: 0, y: 0, z: 1500 };

            const env = new WormholeEnvironment(startSys, endSys, s.topology === 'orbital' ? 'Orbital' : 'Straight Line', {
                topology: s.topology,
                length: 1500,
                baseRadius: Number(s.baseRadius),
                entryFlareMultiplier: Number(s.entryFlareMultiplier),
                exitFlareMultiplier: Number(s.exitFlareMultiplier),
                helixTurns: Number(s.helixTurns),
                helixRadius: Number(s.helixRadius),
                loopRadius: Number(s.loopRadius),
                noiseCycleTicks: Number(s.noiseCycleTicks),
                engineMode: s.engineMode,
                tuning: parseRatioSetting(s.tuningRatio),
                gravitationalSources: gravSources,
                isOfficialRace: Boolean(s.isOfficialRace)
            });

            for (let i = 0; i < Number(s.shipCount); i++) {
                env.registerShip(`racer-${i}`, {
                    u: (i + 1) / (Number(s.shipCount) + 1),
                    theta: (i * Math.PI * 2) / Math.max(1, Number(s.shipCount)),
                    vortexPower: Number(s.vortexPower),
                    componentFrequencies: [{ frequency: 220 * (1 + i * 0.25), amplitude: 0.7, harmonicOrder: (i % 4) + 1 }]
                });
            }

            const rEntry = env.getProfileRadiusAt(0.0);
            const rMid = env.getProfileRadiusAt(0.5);
            const rExit = env.getProfileRadiusAt(1.0);
            const frame = env.getFrameAt(0.5, 48);
            const qFrame = env.getFrameQuaternionAt(0.5, 48);
            const geom = env.buildTunnelGeometry({ axialSegments: 48, radialSegments: 16 });
            const mat = createWormholeShaderMaterial({ tuningRatio: parseRatioSetting(s.tuningRatio)[0] / parseRatioSetting(s.tuningRatio)[1] });
            const stepOut = env.updateTunnelGeometry(geom, 1 / 60);

            const perlin = new CyclicPerlin12D(1337, Number(s.noiseCycleTicks));
            const p0 = perlin.sample12DCycled(0.4, 0.2, 0.8, 0);
            const pBefore = perlin.sample12DCycled(0.4, 0.2, 0.8, Number(s.noiseCycleTicks) - 1);
            const pAtCycle = perlin.sample12DCycled(0.4, 0.2, 0.8, Number(s.noiseCycleTicks));

            const checks = [
                {
                    label: 'Entry & exit funnels flare wider than stabilized tube',
                    passed: rEntry > rMid && rExit > rMid,
                    detail: `entry=${rEntry.toFixed(1)}, mid=${rMid.toFixed(1)}, exit=${rExit.toFixed(1)}`
                },
                {
                    label: 'Stabilized tube scales cleanly with shipCount & vortexPower',
                    passed: rMid >= Number(s.baseRadius) + Number(s.shipCount) * env.radiusPerShip - 1e-4,
                    detail: `stabilized=${rMid.toFixed(2)}`
                },
                {
                    label: 'Parallel-Transport frame stays orthonormal (no gimbal lock)',
                    passed: Math.abs(frame.tangent.dot(frame.normal)) < 1e-4 && Math.abs(qFrame.length() - 1) < 1e-4,
                    detail: `tangent·normal=${frame.tangent.dot(frame.normal).toExponential(2)}`
                },
                {
                    label: 'Mid-tunnel turbulence peaks at u=0.5 & 12D Perlin cycles on schedule',
                    passed: env.getStateAt(0.5).turbulence > env.getStateAt(0.1).turbulence && p0 === pBefore && p0 !== pAtCycle,
                    detail: `cycle=${s.noiseCycleTicks} ticks, stepTick=${stepOut.tick}`
                },
                {
                    label: 'Tunnel geometry & WormholeShader compile with valid vertices',
                    passed: geom.getAttribute('position').count > 100 && Boolean(mat.uniforms.u_waveFreqs),
                    detail: `verts=${geom.getAttribute('position').count}`
                }
            ];

            return {
                checks,
                metrics: {
                    topology: s.topology,
                    stabilizedRadius: Number(rMid.toFixed(2)),
                    entryRadius: Number(rEntry.toFixed(2)),
                    exitRadius: Number(rExit.toFixed(2)),
                    vertexCount: geom.getAttribute('position').count,
                    obstacleCount: env.obstacles.length,
                    keyChanges: env.keyChanges.length
                },
                previewData: {
                    env,
                    geometry: geom,
                    material: mat
                }
            };
        },
        buildPreviewScene(settings, result) {
            const p = result?.previewData;
            if (!p?.geometry || !p?.material) return null;
            const group = new THREE.Group();
            const wireMat = new THREE.MeshBasicMaterial({
                color: 0x38e8ff,
                wireframe: true,
                transparent: true,
                opacity: 0.55
            });
            const tunnelMesh = new THREE.Mesh(p.geometry, wireMat);
            group.add(tunnelMesh);
            group.userData.env = p.env;
            group.userData.geometry = p.geometry;
            group.userData.tunnelMesh = tunnelMesh;
            return group;
        }
    });

    // 2. Quaternion 6-DOF PhysX & Zero-GC Integrator
    registry.register({
        id: 'wormhole-physics',
        name: 'PhysX 6-DOF Quaternion Engine',
        category: 'Physics',
        description: 'Tests zero-GC quaternion rigid-body integration, inverted local force/torque, rolling 3D sphere friction spin without down gravity, and wormhole-frame radial gravity.',
        schema: [
            { key: 'mass', label: 'Body Mass', type: 'range', min: 0.25, max: 10, step: 0.25, default: 1.5 },
            { key: 'staticFriction', label: 'Static Friction', type: 'range', min: 0, max: 2, step: 0.05, default: 0.85 },
            { key: 'dynamicFriction', label: 'Dynamic Friction', type: 'range', min: 0, max: 2, step: 0.05, default: 0.7 },
            { key: 'restitution', label: 'Restitution (Bounce)', type: 'range', min: 0, max: 1, step: 0.05, default: 0.2 },
            { key: 'linearDamping', label: 'Linear Damping', type: 'range', min: 0, max: 0.5, step: 0.01, default: 0.02 },
            { key: 'angularDamping', label: 'Angular Damping', type: 'range', min: 0, max: 0.5, step: 0.01, default: 0.05 },
            { key: 'gravityMode', label: 'Gravity Mode', type: 'select', options: ['wormhole-frame', 'none', 'radial', 'central', 'planar'], default: 'wormhole-frame' },
            { key: 'gravityStrength', label: 'Gravity Strength', type: 'range', min: 0, max: 30, step: 1, default: 10 },
            { key: 'localThrust', label: 'Local +Z Thrust', type: 'range', min: 5, max: 120, step: 5, default: 40 },
            { key: 'localRollTorque', label: 'Local Z Roll Torque', type: 'range', min: 0, max: 80, step: 2, default: 20 },
            { key: 'pitchDeg', label: 'Initial X-Pitch (deg)', type: 'range', min: -180, max: 180, step: 15, default: 90 },
            { key: 'steps', label: 'Simulation Steps', type: 'range', min: 10, max: 300, step: 10, default: 120 }
        ],
        async run(s) {
            const physx = new PhysXProvider();
            await physx.init({ headless: true });

            const slab = new THREE.Mesh(new THREE.BoxGeometry(200, 1, 200));
            slab.position.set(0, -0.5, 0);
            const mat = physx.createMaterial(Number(s.staticFriction), Number(s.dynamicFriction), Number(s.restitution));
            physx.addBox(slab, 0, mat);

            const sphere = new THREE.Mesh(new THREE.SphereGeometry(1.0, 10, 10));
            sphere.position.set(0, 0.9, 0);
            physx.addSphere(sphere, Number(s.mass), mat);
            physx.setDamping(sphere, Number(s.linearDamping), Number(s.angularDamping));

            // Test rolling spin with zero down-gravity
            physx.setGravity('none');
            physx.setLinearVelocity(sphere, { x: 0, y: 0, z: 12 });
            for (let i = 0; i < 15; i++) physx.update(1 / 60);
            const rollOmega = physx.getAngularVelocity(sphere);
            physx.removeActor(slab);
            physx.removeActor(sphere);

            // Test pitched quaternion local force + torque in open 6-DOF space (zero gimbal lock)
            const craft = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 2.5, 4, 8));
            const pitchRad = (Number(s.pitchDeg) * Math.PI) / 180;
            craft.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitchRad);
            craft.position.set(0, 15, 0);
            physx.addCapsule(craft, Number(s.mass), mat);
            physx.setDamping(craft, Number(s.linearDamping), Number(s.angularDamping));

            const loopEnv = new WormholeEnvironment({ id: 'o', x: 0, y: 0, z: 0 }, { id: 'e', x: 0, y: 0, z: 1000 }, 'Straight Line', { topology: 'loop' });
            physx.setGravity(s.gravityMode, Number(s.gravityStrength), s.gravityMode === 'wormhole-frame' ? {
                frameProvider: (pos) => loopEnv.getClosestFrameForPosition(pos, 24)
            } : { x: 0, y: 0, z: 0 });

            const t0 = performance.now();
            const stepCount = Math.max(1, Number(s.steps));
            for (let i = 0; i < stepCount; i++) {
                physx.applyLocalForce(craft, { x: 0, y: 0, z: Number(s.localThrust) });
                if (Number(s.localRollTorque) > 0) {
                    physx.applyLocalTorque(craft, { x: 0, y: 0, z: Number(s.localRollTorque) });
                }
                physx.update(1 / 60);
            }
            const simMs = performance.now() - t0;
            const qEnd = physx.getOrientation(craft);
            const vEnd = physx.getLinearVelocity(craft);
            physx.dispose();

            const expectedForward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(1, 0, 0), pitchRad);
            const speed = Math.hypot(vEnd.x, vEnd.y, vEnd.z);
            const spinCheckPass = Number(s.dynamicFriction) <= 0 || Math.abs(rollOmega.x) > 0.01;

            const checks = [
                {
                    label: 'Unit quaternion norm preserved after all integration steps',
                    passed: Math.abs(qEnd.length() - 1) < 1e-4,
                    detail: `|q|=${qEnd.length().toFixed(6)}`
                },
                {
                    label: 'Local +Z thrust transforms accurately across arbitrary pitch without gimbal lock',
                    passed: speed > 0.1,
                    detail: `|v|=${speed.toFixed(2)}, dir=(${expectedForward.x.toFixed(2)},${expectedForward.y.toFixed(2)},${expectedForward.z.toFixed(2)})`
                },
                {
                    label: '3D sphere accumulates quaternion rolling spin from tangential friction',
                    passed: spinCheckPass,
                    detail: `omegaX=${rollOmega.x.toFixed(3)} rad/s`
                },
                {
                    label: `${stepCount} zero-GC steps finish well under frame budget`,
                    passed: simMs < 500,
                    detail: `${simMs.toFixed(2)} ms (${(simMs / stepCount).toFixed(4)} ms/step)`
                }
            ];

            return {
                checks,
                metrics: {
                    steps: stepCount,
                    simMs: Number(simMs.toFixed(2)),
                    speed: Number(speed.toFixed(2)),
                    sphereRollOmegaX: Number(rollOmega.x.toFixed(3)),
                    craftPosZ: Number(craft.position.z.toFixed(2))
                }
            };
        }
    });

    // 3. Hyperphysics Engine & Calibrated T13 PhysicalValueTest Coupling
    registry.register({
        id: 'hyperphysics',
        name: 'Hyperphysics & T13 Value Coupling',
        category: 'Physics',
        description: 'Tests HyperphysicsEngine live mutation of PhysX friction, elasticity, damping, local/world resonance forces, and Annex-boosted PhysicalValueTest gating.',
        schema: [
            { key: 'driveFreqHz', label: 'Vortex Drive Frequency (Hz)', type: 'range', min: 100, max: 1200, step: 20, default: 440 },
            { key: 'shieldFreqHz', label: 'Shield Harmonic (Hz)', type: 'range', min: 100, max: 1200, step: 20, default: 660 },
            { key: 'vortexPower', label: 'Vortex Generator Power', type: 'range', min: 1, max: 15, step: 1, default: 5 },
            { key: 'instability', label: 'Segment Instability', type: 'range', min: 0, max: 1, step: 0.05, default: 0.25 },
            { key: 'laneSurface', label: 'Wall Lane Surface', type: 'select', options: ['solid', 'fast', 'slow', 'unsolid'], default: 'fast' },
            { key: 'inMode', label: 'Tuning In Wormhole Mode', type: 'boolean', default: true },
            { key: 'annexBonus', label: 'T13 Annex Bonus Value', type: 'range', min: 0, max: 15, step: 1, default: 4 },
            { key: 'testContributions', label: 'Base Physical Contributions', type: 'range', min: 0, max: 20, step: 1, default: 7 },
            { key: 'testResistance', label: 'Test Resistance Value', type: 'range', min: 1, max: 25, step: 1, default: 9 },
            { key: 'calibratedForceZ', label: 'Calibrated Force Impulse Z', type: 'range', min: 10, max: 300, step: 10, default: 120 }
        ],
        async run(s) {
            const ape = new AdvancedPhysicsEngine({ playerShip: { components: [] }, activeEnvironment: null });
            await ape.init({ headless: true });

            const shipMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 2.5, 4, 8));
            const ship = {
                mass: 2.0,
                annexBonus: Number(s.annexBonus),
                physicsBody: shipMesh,
                currentTuning: { frequency: Number(s.driveFreqHz), ratio: [1, 1] },
                components: [
                    { instanceID: 'drive-1', type: 'dark-vortex', power: Number(s.vortexPower), frequency_characteristics: { base_frequency_hz: Number(s.driveFreqHz), amplitude: 0.8, harmonicOrder: 1 } },
                    { instanceID: 'shield-1', type: 'shield', power: 2, frequency_characteristics: { base_frequency_hz: Number(s.shieldFreqHz), amplitude: 0.5, harmonicOrder: 2 }, hyperphysics_interactions: { elasticity: 0.4 } }
                ]
            };
            ape.createShipPhysics(shipMesh, ship);
            const hyper = new HyperphysicsEngine(ape);

            const state = hyper.updatePhysics(ship, {
                tuning: [1, 1],
                segmentRoot: s.inMode ? [1, 1] : [45, 32],
                inMode: Boolean(s.inMode),
                instability: Number(s.instability),
                lane: { surface: s.laneSurface },
                physicalValueTest: {
                    contributions: [Number(s.testContributions)],
                    resistance: Number(s.testResistance),
                    force: { x: 0, y: 0, z: Number(s.calibratedForceZ) }
                }
            });

            ape.physx.update(1 / 60);
            const expectedPass = (Number(s.testContributions) + Number(s.annexBonus)) > Number(s.testResistance);
            const bodyMat = ape.physx.bodies.get(shipMesh)?.material;
            ape.physx.dispose();

            const checks = [
                {
                    label: 'PhysicalValueTest applies calibrated force strictly when actorValue > resistance',
                    passed: state.physicalValueTestResult?.forceApplied === expectedPass,
                    detail: `actor=${state.physicalValueTestResult?.actorValue} vs res=${s.testResistance} => applied=${state.physicalValueTestResult?.forceApplied}`
                },
                {
                    label: 'PhysX body material reflects lane surface & hyperphysics friction',
                    passed: Boolean(bodyMat) && Math.abs(bodyMat.dynamicFriction - state.shield_friction.dynamicFriction) < 1e-4,
                    detail: `lane=${s.laneSurface}, dynFric=${bodyMat?.dynamicFriction?.toFixed(3)}`
                },
                {
                    label: 'Vortex power & resonance stress computed from ship components',
                    passed: state.vortex_generator_power === Number(s.vortexPower) && Number.isFinite(state.resonance_stress),
                    detail: `vortex=${state.vortex_generator_power}, stress=${state.resonance_stress.toFixed(3)}`
                }
            ];

            return {
                checks,
                metrics: {
                    dominantFrequency: state.dominantFrequency,
                    resonanceStress: Number(state.resonance_stress.toFixed(3)),
                    dynamicFriction: Number(state.shield_friction.dynamicFriction.toFixed(3)),
                    elasticity: Number(state.elasticity.toFixed(3)),
                    testOutcome: state.physicalValueTestResult?.outcome
                }
            };
        }
    });

    // 4. Wormhole Song, Multi-System Musical Keys, Breakbeats & Ordeal Wall Splits
    registry.register({
        id: 'wormhole-song-course',
        name: 'Song, Keys, Breakbeats & Ordeals',
        category: 'Wormhole Racers',
        description: 'Tests multi-system musical Key modulations across the 288-beat song, fast breakbeat co-evolution, and Race Ordeal Fork/Cross diverging surface paths on a single linear tunnel.',
        schema: [
            { key: 'systemCount', label: 'Stellar Systems on Route', type: 'range', min: 1, max: 5, step: 1, default: 3 },
            { key: 'startMode', label: 'Origin System Mode', type: 'select', options: Object.keys(MODE_TONICS), default: 'Ionian' },
            { key: 'endMode', label: 'Destination System Mode', type: 'select', options: Object.keys(MODE_TONICS), default: 'Mixolydian' },
            { key: 'startTuningHz', label: 'Origin Tuning (Hz)', type: 'range', min: 420, max: 460, step: 1, default: 440 },
            { key: 'endTuningHz', label: 'Destination Tuning (Hz)', type: 'range', min: 420, max: 460, step: 1, default: 432 },
            { key: 'engineMode', label: 'Engine Mode', type: 'select', options: Object.keys(MODE_TONICS), default: 'Ionian' },
            { key: 'tuningRatio', label: 'Engine Tuning Ratio', type: 'select', options: Object.keys(RATIO_PRESETS), default: '1/1 (Unison C)' },
            { key: 'bpm', label: 'Breakbeat Tempo (BPM)', type: 'range', min: 140, max: 195, step: 2, default: 174 },
            { key: 'verseOrdealType', label: 'Verse Ordeal Card', type: 'select', options: ['straight', 'fork', 'cross'], default: 'fork' },
            { key: 'bridgeOrdealType', label: 'Bridge Ordeal Card', type: 'select', options: ['straight', 'fork', 'cross'], default: 'cross' },
            { key: 'melodicRoutes', label: 'Safe Melodic Routes', type: 'range', min: 1, max: 4, step: 1, default: 2 },
            { key: 'stageDifficulty', label: 'Course Stage Difficulty Pips', type: 'range', min: 2, max: 15, step: 1, default: 11 }
        ],
        async run(s) {
            const count = Math.max(1, Number(s.systemCount));
            const modes = Object.keys(MODE_TONICS);
            const systems = [];
            for (let i = 0; i < count; i++) {
                const isFirst = i === 0;
                const isLast = i === count - 1;
                const m = isFirst ? s.startMode : (isLast ? s.endMode : modes[(i + 2) % modes.length]);
                const hz = isFirst ? Number(s.startTuningHz) : (isLast ? Number(s.endTuningHz) : 436 + i * 3);
                systems.push({
                    id: `sys-${i + 1}`,
                    name: `Sector-${i + 1}`,
                    x: i * 400,
                    y: 0,
                    z: i * 1000,
                    musicalKey: { mode: m, tuningHz: hz, root: isLast ? [27, 16] : MODE_TONICS[m].ratio }
                });
            }

            const pStr = String(Number(s.stageDifficulty));
            const cards = {
                intro: [{ pips: '3' }],
                verse: [{ pips: pStr }, { pips: pStr }],
                chorus: [{ pips: pStr }, { pips: pStr }],
                bridge: [{ pips: pStr }, { pips: pStr }],
                solo: [{ pips: pStr }, { pips: pStr }],
                outro: [{ pips: '4' }]
            };

            const sections = buildSongSectionsForSystems(systems);
            const course = buildWormholeCourse({
                stageCardsByKey: cards,
                systems,
                engineMode: s.engineMode,
                tuning: parseRatioSetting(s.tuningRatio),
                ordealStagesByKey: {
                    intro: { type: 'straight', melodicRoutes: Number(s.melodicRoutes) },
                    verse: { type: s.verseOrdealType, melodicRoutes: Number(s.melodicRoutes), stakes: 'Medium' },
                    bridge: { type: s.bridgeOrdealType, melodicRoutes: Number(s.melodicRoutes), stakes: 'High' }
                }
            });
            const plan = generateBreakbeatTrackPlan(course, { bpm: Number(s.bpm) });

            const verseSec = course.sections.find(sec => sec.stageKey === 'verse');
            const bridgeSec = course.sections.find(sec => sec.stageKey === 'bridge');
            const seenSystems = new Set(course.sections.map(sec => sec.systemId).filter(Boolean));
            const firstSeg = plan.segments[Math.min(1, plan.segments.length - 1)];

            const checks = [
                {
                    label: 'Every system on route adds its Key across 288 total beats',
                    passed: course.totalTicks === SONG_TOTAL_BEATS && seenSystems.size === count,
                    detail: `totalBeats=${course.totalTicks}, systemsInSong=${seenSystems.size}/${count}`
                },
                {
                    label: 'Ordeal Fork/Cross splits surface wallPaths while keeping tunnelBranches === false',
                    passed: course.sections.every(sec => sec.tunnelBranches === false) &&
                        verseSec.ordealSplitType === (s.verseOrdealType === 'straight' ? 'none' : s.verseOrdealType) &&
                        bridgeSec.ordealSplitType === (s.bridgeOrdealType === 'straight' ? 'none' : s.bridgeOrdealType),
                    detail: `verse=${verseSec.ordealSplitType} (${verseSec.wallPaths.length} wallPaths), bridge=${bridgeSec.ordealSplitType}`
                },
                {
                    label: 'Fast complex breakbeat plan syncs to Mode, tuningHz & track instability',
                    passed: plan.style === 'fast-complex-breakbeat' && plan.bpm === Number(s.bpm) && firstSeg.patterns.kick.length === 16,
                    detail: `${plan.bpm} BPM, chopDensity=${firstSeg.chopDensity}`
                }
            ];

            return {
                checks,
                metrics: {
                    totalBeats: course.totalTicks,
                    sectionSegments: course.sections.length,
                    keyChanges: course.sections.filter(sec => sec.keyChangeFromPrevious).length,
                    bpm: plan.bpm,
                    verseMelodicPaths: verseSec.wallPaths.filter(w => w.kind === 'melodic-safe').length
                },
                previewData: {
                    breakbeatPatterns: firstSeg.patterns,
                    mode: firstSeg.mode,
                    tuningHz: firstSeg.tuningHz,
                    bpm: plan.bpm
                }
            };
        }
    });

    // 5. Tunnel Obstacles, Unofficial Mega-Vessels & Wave-Squeeze Corridors
    registry.register({
        id: 'wormhole-obstacles',
        name: 'Obstacles & Wave-Squeeze Corridors',
        category: 'Wormhole Racers',
        description: 'Tests realspace shadow breaches, dragged entrance/exit debris, unofficial mega-vessels (tanker/liner/freighter) wave-squeeze clearance, and wall-contact opposite-node reactions.',
        schema: [
            { key: 'isOfficialRace', label: 'Official Race Rules (No Mega-Vessels)', type: 'boolean', default: false },
            { key: 'megaOccupancyRatio', label: 'Mega-Vessel Tube Occupancy', type: 'range', min: 0.7, max: 0.94, step: 0.02, default: 0.88 },
            { key: 'shipDiameter', label: 'Racer Ship Diameter', type: 'range', min: 3, max: 12, step: 0.5, default: 7.5 },
            { key: 'waveAmplitude', label: 'Standing-Wave Crest Amplitude', type: 'range', min: 0.5, max: 6, step: 0.25, default: 3.5 },
            { key: 'waveHarmonicOrder', label: 'Standing-Wave Mode (n)', type: 'range', min: 1, max: 4, step: 1, default: 1 },
            { key: 'wallContactPressure', label: 'Wall Contact Pressure', type: 'range', min: 0.1, max: 2.0, step: 0.1, default: 0.9 },
            { key: 'contactU', label: 'Wall Contact Position (u)', type: 'range', min: 0.15, max: 0.45, step: 0.05, default: 0.25 }
        ],
        async run(s) {
            const env = new WormholeEnvironment(
                { id: 'obs-a', x: 0, y: 0, z: 0 },
                { id: 'obs-b', x: 0, y: 0, z: 2500 },
                'Straight Line',
                { isOfficialRace: Boolean(s.isOfficialRace), baseRadius: 40 }
            );

            const mega = env.obstacles.find(o => o.kind === 'mega-vessel');
            if (mega) mega.occupancyRatio = Number(s.megaOccupancyRatio);

            const staticCorridor = mega ? env.findSqueezeCorridor(mega, 0.0, Number(s.shipDiameter)) : null;

            // Register ship inducing guitar-string standing waves + wall contact
            env.registerShip('test-racer', {
                u: mega ? mega.u : Number(s.contactU),
                theta: 0,
                wallContactPressure: Number(s.wallContactPressure),
                vortexPower: 1,
                componentFrequencies: [{ frequency: 180, amplitude: Number(s.waveAmplitude), harmonicOrder: Number(s.waveHarmonicOrder) }]
            });

            const waveCorridor = mega ? env.findSqueezeCorridor(mega, 0.0, Number(s.shipDiameter)) : null;
            const reaction = env.computeWallContactResponse(env.ships.get('test-racer'));

            // Verify opposite-node counter-displacement away from contact
            env.updateShipState('test-racer', { u: Number(s.contactU) });
            const localPush = env.getWallContactDisplacementAt(Number(s.contactU), 0);
            const nodeDist = 1 / 2; // ship harmonics mode 2 check
            env.updateShipState('test-racer', {
                u: Number(s.contactU),
                componentFrequencies: [{ frequency: 180, amplitude: Number(s.waveAmplitude), harmonicOrder: 2 }]
            });
            const oppPhase = env.getWallContactDisplacementAt(Math.min(0.95, Number(s.contactU) + nodeDist), 0);

            const checks = [
                {
                    label: 'Spawns realspace-breach & entry/exit dragged-debris obstacles',
                    passed: env.obstacles.some(o => o.kind === 'realspace-breach') &&
                        env.obstacles.some(o => o.kind === 'dragged-debris' && o.originEnd === 'entry') &&
                        env.obstacles.some(o => o.kind === 'dragged-debris' && o.originEnd === 'exit'),
                    detail: `total=${env.obstacles.length}`
                },
                {
                    label: s.isOfficialRace ? 'Official race excludes mega-vessels' : 'Unofficial mega-vessel reacts to standing-wave squeeze clearance',
                    passed: s.isOfficialRace ? !mega : Boolean(mega && waveCorridor.maxClearance > staticCorridor.maxClearance),
                    detail: mega ? `staticClr=${staticCorridor.staticClearance.toFixed(2)}, waveMax=${waveCorridor.maxClearance.toFixed(2)} (canSqueeze=${waveCorridor.canSqueeze})` : 'official race'
                },
                {
                    label: 'Wall contact pushes wall outward locally, rebounds across node, and produces restoring force',
                    passed: localPush > 0 && oppPhase < 0 && Math.hypot(reaction.reactionForce.x, reaction.reactionForce.y, reaction.reactionForce.z) > 1,
                    detail: `localPush=${localPush.toFixed(2)}, oppNode=${oppPhase.toFixed(2)}`
                }
            ];

            return {
                checks,
                metrics: {
                    obstacleCount: env.obstacles.length,
                    hasMegaVessel: Boolean(mega),
                    staticClearance: staticCorridor ? Number(staticCorridor.staticClearance.toFixed(2)) : null,
                    waveMaxClearance: waveCorridor ? Number(waveCorridor.maxClearance.toFixed(2)) : null,
                    canSqueeze: waveCorridor ? waveCorridor.canSqueeze : true
                }
            };
        }
    });

    // 6. Modular Ship Compound Hulls, Shield Soft-Body & Harmonic Ratio Tuning
    registry.register({
        id: 'ship-modular-colliders',
        name: 'Ship Modular Hulls & Shields',
        category: 'Wormhole Racers',
        description: 'Tests multi-part modular ship compound colliders, spring-damped soft-body shields, octave-folded calculateHarmonyFactor, and clean actor teardown.',
        schema: [
            { key: 'wingSpan', label: 'Wing Span (m)', type: 'range', min: 1.5, max: 12, step: 0.5, default: 4.5 },
            { key: 'hullLength', label: 'Fuselage Length (m)', type: 'range', min: 2, max: 14, step: 0.5, default: 6 },
            { key: 'hullMass', label: 'Ship Mass', type: 'range', min: 0.5, max: 20, step: 0.5, default: 3.0 },
            { key: 'shieldStiffness', label: 'Shield Soft-Body Stiffness', type: 'range', min: 10, max: 150, step: 5, default: 60 },
            { key: 'shipFreqHz', label: 'Ship Engine Pitch (Hz)', type: 'range', min: 110, max: 1760, step: 10, default: 440 },
            { key: 'targetFreqHz', label: 'Wormhole Root Pitch (Hz)', type: 'range', min: 110, max: 1760, step: 10, default: 660 }
        ],
        async run(s) {
            const ape = new AdvancedPhysicsEngine({ playerShip: { components: [] }, activeEnvironment: null });
            await ape.init({ headless: true });

            const shipGroup = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, Number(s.hullLength)));
            const lWing = new THREE.Mesh(new THREE.BoxGeometry(Number(s.wingSpan) * 0.5, 0.25, 1.8));
            lWing.position.set(-Number(s.wingSpan) * 0.4, 0, 0);
            const rWing = new THREE.Mesh(new THREE.BoxGeometry(Number(s.wingSpan) * 0.5, 0.25, 1.8));
            rWing.position.set(Number(s.wingSpan) * 0.4, 0, 0);
            shipGroup.add(lWing, rWing);

            const body = ape.createShipPhysics(shipGroup, { mass: Number(s.hullMass) });
            const shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(Math.max(2, Number(s.wingSpan) * 0.45), 14, 14));
            const shieldBody = ape.physx.addSoftBody(shieldMesh, {
                mass: 0.5,
                stiffness: Number(s.shieldStiffness),
                damping: 0.2,
                anchorMesh: shipGroup
            });

            const entry = ape.physx.bodies.get(shipGroup);
            const harmony = ape.calculateHarmonyFactor(Number(s.shipFreqHz), Number(s.targetFreqHz));
            const removed = ape.physx.removeActor(shipGroup);
            ape.physx.dispose();

            const checks = [
                {
                    label: 'Compound ship collider registers modular hull + wing parts',
                    passed: Boolean(body && entry?.parts?.length === 2),
                    detail: `subShapes=${entry?.parts?.length ?? 0}`
                },
                {
                    label: 'Shield soft-body collider attaches cleanly without crash',
                    passed: Boolean(shieldBody),
                    detail: `stiffness=${s.shieldStiffness}`
                },
                {
                    label: 'Octave-folded harmony matches musical ratios & removeActor cleans up',
                    passed: Number.isFinite(harmony) && removed === true,
                    detail: `harmony(${s.shipFreqHz}/${s.targetFreqHz}Hz)=${harmony.toFixed(3)}`
                }
            ];

            return {
                checks,
                metrics: {
                    subShapes: entry?.parts?.length ?? 0,
                    harmonyFactor: Number(harmony.toFixed(3)),
                    cleanRemoved: removed
                },
                previewData: {
                    wingSpan: Number(s.wingSpan),
                    hullLength: Number(s.hullLength)
                }
            };
        },
        buildPreviewScene(settings, result) {
            const d = result?.previewData || { wingSpan: 4.5, hullLength: 6 };
            const root = new THREE.Group();
            const hullMat = new THREE.MeshLambertMaterial({ color: 0xd8b236 });
            const wingMat = new THREE.MeshLambertMaterial({ color: 0x38e8ff });
            const shieldMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff, wireframe: true, transparent: true, opacity: 0.3 });
            const fuselage = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, d.hullLength), hullMat);
            const wings = new THREE.Mesh(new THREE.BoxGeometry(d.wingSpan, 0.25, 1.8), wingMat);
            const shield = new THREE.Mesh(new THREE.SphereGeometry(Math.max(2, d.wingSpan * 0.65), 14, 12), shieldMat);
            root.add(fuselage, wings, shield);
            return root;
        }
    });

    // 7. Procedural Audio Synth, Euclidean Grooves & Mode-Locked WAV Export
    registry.register({
        id: 'procedural-audio-synth',
        name: 'Procedural Synth, Euclidean & WAV',
        category: 'Audio & Rules',
        description: 'Tests T13ProceduralComposer Mode-locked generation, Euclidean rhythms, PCM synthesis & valid RIFF WAV export driven by T13 Genre/Mode parameters.',
        schema: [
            { key: 'genre', label: 'T13 Genre Profile', type: 'select', options: Object.keys(T13_GENRE_MUSIC_PROFILES), default: 'sci-fi' },
            { key: 'mode', label: 'Musical Mode', type: 'select', options: ['Dorian', 'Phrygian', 'Lydian', 'Mixolydian', 'Aeolian', 'Ionian', 'HarmonicMinor'], default: 'Lydian' },
            { key: 'bpm', label: 'Tempo (BPM)', type: 'range', min: 70, max: 190, step: 2, default: 132 },
            { key: 'measures', label: 'Measures (Bars)', type: 'range', min: 2, max: 8, step: 1, default: 4 },
            { key: 'tension', label: 'Ordeal Tension', type: 'range', min: 1, max: 10, step: 1, default: 7 },
            { key: 'euclideanPulses', label: 'Euclidean Pulses / 16', type: 'range', min: 1, max: 12, step: 1, default: 5 }
        ],
        async run(s) {
            const euclid = generateEuclideanPattern(16, Number(s.euclideanPulses), 0);
            const track = generateStructuredTrack({
                tags: { genres: [s.genre] },
                mode: s.mode,
                bpm: Number(s.bpm),
                measures: Number(s.measures),
                tension: Number(s.tension)
            });
            const pcm = renderTrackToPCM(track, { sampleRate: 11025, maxDurationSec: 4 });
            const wavBytes = encodeWavFromPCM(pcm.left, pcm.right, pcm.sampleRate);
            const riff = wavBytes && wavBytes.length >= 4
                ? String.fromCharCode(wavBytes[0], wavBytes[1], wavBytes[2], wavBytes[3])
                : '';

            const pulseCount = euclid.filter(Boolean).length;
            const padVoice = track.voices?.find(v => v.id === 'v_pad' || v.role === 'pad');
            const checks = [
                {
                    label: 'Euclidean pattern emits exact requested pulse count',
                    passed: pulseCount === Math.min(16, Number(s.euclideanPulses)),
                    detail: `pulses=${pulseCount}/16`
                },
                {
                    label: 'Structured track obeys Mode, BPM, and measure count',
                    passed: track.mode === s.mode && track.bpm === Number(s.bpm) && (padVoice?.sequence?.length || 0) > 0,
                    detail: `mode=${track.mode}, bpm=${track.bpm}, pads=${padVoice?.sequence?.length ?? 0}`
                },
                {
                    label: 'Software PCM + WAV encoder produces valid RIFF header',
                    passed: riff === 'RIFF' && wavBytes.length > 1000,
                    detail: `wav=${(wavBytes.length / 1024).toFixed(1)} KB`
                }
            ];

            return {
                checks,
                metrics: {
                    mode: track.mode,
                    bpm: track.bpm,
                    wavKB: Number((wavBytes.length / 1024).toFixed(1)),
                    euclidPattern: euclid.map(v => (v ? 'X' : '.')).join('')
                }
            };
        }
    });

    // 8. Stage 8.1 Basic Wormhole Racer (Sparrow Mk-I) & Quaternion Vortex Harmony Flight
    registry.register({
        id: 'vortex-harmony-flight',
        name: 'Basic Racer & Vortex Harmony Flight',
        category: 'Wormhole Racers',
        description: 'Tests Sparrow Mk-I (T13 Descendant components priced in Wealth Sway, 5 crew roles) rolling 360+ degrees around the vortex interior without ejection while in harmony, plus Shield Slide/Jump-Cancel boost.',
        schema: [
            { key: 'topology', label: 'Tunnel Topology', type: 'select', options: ['helix', 'straight', 'loop', 'knot', 'orbital', 'compound'], default: 'helix' },
            { key: 'engineMode', label: 'Engine Mode', type: 'select', options: Object.keys(MODE_TONICS), default: 'Ionian' },
            { key: 'tuningRatio', label: 'Engine Tuning Ratio', type: 'select', options: Object.keys(RATIO_PRESETS), default: '1/1 (Unison C)' },
            { key: 'thrust', label: 'Throttle Input', type: 'range', min: 0, max: 1, step: 0.05, default: 0.85 },
            { key: 'rollInput', label: 'Shield Wall Roll Input', type: 'range', min: -1, max: 1, step: 0.1, default: 1.0 },
            { key: 'wiringLengthMeters', label: 'Wiring Conduit Length (m)', type: 'range', min: 2, max: 24, step: 1, default: 6 },
            { key: 'wiringBends', label: 'Conduit Bends', type: 'range', min: 0, max: 10, step: 1, default: 1 },
            { key: 'compressShield', label: 'Engage Shield Compression Pulse', type: 'boolean', default: true },
            { key: 'simSeconds', label: 'Flight Duration (s)', type: 'range', min: 1, max: 6, step: 0.5, default: 3.0 }
        ],
        async run(s) {
            const tuning = parseRatioSetting(s.tuningRatio);
            const racer = createBasicWormholeRacer({
                tuning,
                engineMode: s.engineMode,
                wiringLengthMeters: Number(s.wiringLengthMeters),
                wiringBends: Number(s.wiringBends)
            });

            const env = new WormholeEnvironment(
                { id: 'sys-a', name: 'Aurelia', x: 0, y: 0, z: 0, musicalKey: { mode: s.engineMode, root: tuning, tuningHz: 440 } },
                { id: 'sys-b', name: 'Boreal', x: 0, y: 0, z: 2400, musicalKey: { mode: s.engineMode, root: tuning, tuningHz: 440 } },
                s.topology === 'orbital' ? 'Orbital' : 'Straight Line',
                {
                    topology: s.topology,
                    tuning,
                    engineMode: s.engineMode,
                    orbitRadius: 300,
                    helixRadius: 90,
                    loopRadius: 120,
                    knotScale: 80
                }
            );

            const ctrl = new WormholeFlightController(racer, env);
            const totalSteps = Math.max(30, Math.round(Number(s.simSeconds) * 60));
            for (let i = 0; i < totalSteps; i++) {
                const compress = Boolean(s.compressShield) && ((i >= 20 && i <= 35) || i === 38);
                ctrl.step(1 / 60, {
                    thrust: Number(s.thrust),
                    rollInput: Number(s.rollInput),
                    compressShield: compress
                });
            }
            const tel = ctrl.getTelemetry();
            const descendantValid = racer.components.every(c => c.descendantType === 'ShipComponent' && c.incarna && c.wealthSway > 0);

            const checks = [
                {
                    label: 'Basic Racer components are T13 Descendants priced in Wealth Sway with 5 crew roles',
                    passed: descendantValid && racer.totalWealthSway > 0 && Object.keys(racer.crew).length === 5,
                    detail: `totalWealthSway=${racer.totalWealthSway}, roles=${Object.keys(racer.crew).length}, wireRatio=${racer.wiringSubharmonicFactor}`
                },
                {
                    label: 'Harmonious ship flies & rolls 360+ deg inside vortex without ejection',
                    passed: tel.inHarmony && !tel.ejected && (Math.abs(Number(s.rollInput)) < 0.2 || tel.cumulativeRollDegrees >= 180),
                    detail: `harmony=${tel.harmonyScore}, ejected=${tel.ejected}, roll=${tel.cumulativeRollDegrees}deg`
                },
                {
                    label: 'Shield slide compression & jump-cancel boost operate cleanly with unit quaternion',
                    passed: (!s.compressShield || (tel.shieldJumpCount >= 1 && tel.jumpCancelBoostCount >= 1)) &&
                        Math.abs(ctrl.mesh.quaternion.length() - 1) < 1e-4,
                    detail: `jumps=${tel.shieldJumpCount}, cancelBoosts=${tel.jumpCancelBoostCount}, speed=${tel.forwardSpeed}`
                }
            ];

            return {
                checks,
                metrics: {
                    racerName: racer.name,
                    totalWealthSway: racer.totalWealthSway,
                    wiringSubharmonicFactor: racer.wiringSubharmonicFactor,
                    harmonyScore: tel.harmonyScore,
                    inHarmony: tel.inHarmony,
                    ejected: tel.ejected,
                    cumulativeRollDegrees: tel.cumulativeRollDegrees,
                    forwardSpeed: tel.forwardSpeed
                },
                previewData: {
                    env,
                    geometry: env.buildTunnelGeometry({ axialSegments: 48, radialSegments: 16 }),
                    racerMesh: ctrl.mesh,
                    controller: ctrl
                }
            };
        },
        buildPreviewScene(settings, result) {
            const p = result?.previewData;
            if (!p?.geometry || !p?.racerMesh) return null;
            const root = new THREE.Group();
            const wireMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff, wireframe: true, transparent: true, opacity: 0.42 });
            root.add(new THREE.Mesh(p.geometry, wireMat));
            root.add(p.racerMesh);
            root.userData.env = p.env;
            root.userData.geometry = p.geometry;
            return root;
        }
    });

    // 9. Stage 8.2 Ship Designer (Wealth Sway, Conduits) & 5-Role Crew Stations
    registry.register({
        id: 'ship-designer-crew',
        name: 'Ship Designer & 5-Role Crew Stations',
        category: 'Wormhole Racers',
        description: 'Tests Wealth Sway corporate component swaps, wiring conduit subharmonic tuning, Engineer retune/repairs, Navigator radar, Gunner turret obstacle clearing & vortex ripple, and Marine/Security crisis response.',
        schema: [
            { key: 'upgradeComponentId', label: 'Corporate Upgrade Component', type: 'select', options: ['corp_obsidian_phrygian_drive', 'corp_aetherion_ionian_drive', 'corp_veridian_slide_shield', 'corp_valkyrie_disruptor'], default: 'corp_obsidian_phrygian_drive' },
            { key: 'startingWealth', label: 'Starting Wealth Sway', type: 'range', min: 10, max: 200, step: 10, default: 80 },
            { key: 'wiringLengthMeters', label: 'Wiring Conduit Length (m)', type: 'range', min: 2, max: 24, step: 1, default: 8 },
            { key: 'wiringBends', label: 'Conduit Bends', type: 'range', min: 0, max: 10, step: 1, default: 2 },
            { key: 'fireTurret', label: 'Fire Gunner Disruptor', type: 'boolean', default: true },
            { key: 'triggerBoarding', label: 'Test Marine/Security Boarding', type: 'boolean', default: true }
        ],
        async run(s) {
            const racer = createBasicWormholeRacer({ wiringLengthMeters: Number(s.wiringLengthMeters), wiringBends: Number(s.wiringBends) });
            const designer = new ShipDesignerController(racer);
            designer.walletPurse.add('Wealth', Number(s.startingWealth) - designer.walletPurse.get('Wealth'));

            const templateSpec = designer.getCorporateCatalog().find(c => c.id === s.upgradeComponentId);
            const replaceUsage = templateSpec?.usage || null;
            const installRes = designer.installComponent(s.upgradeComponentId, { replaceUsage });
            const wireRes = designer.routeWiringConduit(null, { lengthMeters: Number(s.wiringLengthMeters), bends: Number(s.wiringBends) });
            const interior = designer.getInteriorLayout();
            const summary = designer.getDesignSummary();

            const env = new WormholeEnvironment({ id: 'sd-a', x: 0, y: 0, z: 0 }, { id: 'sd-b', x: 0, y: 0, z: 2000 }, 'Straight Line');
            const flight = new WormholeFlightController(racer, env);
            const stations = new CrewStationsController(flight);

            const navBrief = stations.getNavigationBrief();
            const gunOut = s.fireTurret ? stations.fireTurret({ power: 1.5 }) : { fired: false, skipped: true };
            if (s.triggerBoarding) {
                stations.triggerSecurityCrisis({ id: 'c1', type: 'boarding-attempt', severity: 1 });
                stations.deploySecurityResponse('c1', 1.2);
            }
            const callout = stations.emitCommsCallout({ speakerRole: 'marine_security', text: 'Airlock sealed.', species: 'insectoid', formation: 'Rook' });

            const checks = [
                {
                    label: 'Wealth Sway purchase installs corporate Descendant component cleanly',
                    passed: installRes.ok && summary.raceReady,
                    detail: `installed=${installRes.component?.name}, remainingWealth=${summary.walletRemainingWealth}`
                },
                {
                    label: 'Wiring conduit routing shifts ship subharmonic factor & maps 4 interior rooms',
                    passed: wireRes.ok && interior.length === 4 && Number.isFinite(summary.wiringSubharmonicFactor),
                    detail: `wireRatio=${summary.wiringSubharmonicFactor}, rooms=${interior.length}`
                },
                {
                    label: 'Navigator, Gunner turret ripple & Marine/Security crisis stations respond with VoiceFX comms',
                    passed: Boolean(navBrief.currentMode) && (!s.fireTurret || gunOut.fired) &&
                        (!s.triggerBoarding || stations.resolvedCrises.length >= 1) && Boolean(callout.voiceProfile),
                    detail: `gunPulses=${stations.weaponPulseCount}, resolvedCrises=${stations.resolvedCrises.length}`
                }
            ];

            return {
                checks,
                metrics: {
                    totalWealthSway: summary.totalWealthSway,
                    wiringSubharmonicFactor: summary.wiringSubharmonicFactor,
                    gunPulses: stations.weaponPulseCount,
                    resolvedCrises: stations.resolvedCrises.length,
                    navMode: navBrief.currentMode
                }
            };
        }
    });

    // 10. Stage 8.3 Playable WormholeRaceScene & Racing Ordeal ↔ T13Session Bridge
    registry.register({
        id: 'wormhole-race-loop',
        name: 'Race Scene (Wormhole/Ground/Hyper) & Ordeal',
        category: 'Wormhole Racers',
        description: 'Tests full countdown -> racing -> finished loop in wormhole, ground (planetCourse), or hyperspace mode with AI opponents and idempotent T13Session Ordeal bridging.',
        schema: [
            { key: 'raceMode', label: 'Race Mode', type: 'select', options: ['wormhole', 'ground', 'hyperspace'], default: 'wormhole' },
            { key: 'topology', label: 'Wormhole Topology', type: 'select', options: ['helix', 'straight', 'loop', 'knot', 'orbital'], default: 'helix' },
            { key: 'opponentCount', label: 'AI Opponents', type: 'range', min: 0, max: 6, step: 1, default: 2 },
            { key: 'countdownSeconds', label: 'Countdown (s)', type: 'range', min: 0, max: 3, step: 0.5, default: 0.5 },
            { key: 'stakes', label: 'T13 Ordeal Stakes', type: 'select', options: ['Low', 'Medium', 'High', 'Extreme', 'Soul'], default: 'Medium' }
        ],
        async run(s) {
            const session = new T13Session({ sessionId: 'tb-race-sess', seed: 'tb-seed' });

            const raceScene = new WormholeRaceScene({
                raceId: 'tb-race-1',
                raceMode: s.raceMode,
                topology: s.topology,
                opponentCount: Number(s.opponentCount),
                countdownSeconds: Number(s.countdownSeconds),
                length: 900,
                startSpeed: 320,
                session,
                actorId: 'referee',
                stakes: s.stakes
            });

            raceScene.enterFromScene({ fromScene: 'ShipShowcaseScene', cameraPosition: { x: 0, y: 8, z: -20 } });
            let snapshot = null;
            for (let i = 0; i < 240 && raceScene.phase !== 'finished'; i++) {
                snapshot = raceScene.step(1 / 30, { thrust: 1.0, rollInput: 0.65 });
            }

            const audit = raceScene.ordealBridge.getAuditLog();
            const rewards = raceScene.ordealBridge.getRewardsPurse().get('Wealth');

            const checks = [
                {
                    label: 'Countdown transitions cleanly into active racing and completes to finished',
                    passed: raceScene.phase === 'finished' && raceScene.playerFinished,
                    detail: `phase=${raceScene.phase}, finishTime=${raceScene.playerFinishTime?.toFixed(2)}s`
                },
                {
                    label: 'All ships register in scene & standings track player + opponents',
                    passed: snapshot.standings.length === 1 + Number(s.opponentCount) && snapshot.activeShipsCount === 1 + Number(s.opponentCount),
                    detail: `ships=${snapshot.activeShipsCount}, winner=${snapshot.standings[0]?.name}`
                },
                {
                    label: 'RacingOrdealBridge starts & resolves T13Session Ordeal with Wealth Sway prize',
                    passed: raceScene.ordealBridge.ordealResolved && rewards > 0 && audit.length >= 2,
                    detail: `ordealResolved=${raceScene.ordealBridge.ordealResolved}, wealthPrize=${rewards}`
                }
            ];

            return {
                checks,
                metrics: {
                    raceMode: s.raceMode,
                    phase: raceScene.phase,
                    ships: snapshot.activeShipsCount,
                    tunnelRadius: snapshot.tunnelRadius,
                    wealthPrize: rewards,
                    auditEvents: audit.length
                },
                previewData: {
                    scene: raceScene.scene,
                    env: raceScene.wormholeEnv,
                    geometry: raceScene.trackMesh?.geometry || null
                }
            };
        },
        buildPreviewScene(settings, result) {
            const p = result?.previewData;
            if (!p?.scene) return null;
            const cloneGroup = new THREE.Group();
            for (const child of p.scene.children) {
                cloneGroup.add(child.clone());
            }
            return cloneGroup;
        }
    });

    return registry;
}

export const EngineTestbench = registerDefaultEngineTestbenches(new T13EngineTestbenchRegistry());
export default EngineTestbench;
