/**
 * SceneVFXManager.js
 * Unified Wave 11C + Wave 14 scene-level VFX & damage orchestrator.
 * Automatically leverages WasmManager.rustVfx when initialized, with JS fallbacks.
 */

import { generateElementChainGeometry, getElementChainWasm } from './ElementChainSystem.js';
import { VFXParticleFountain, VFXExplosionController, getVfxWasm } from './VFXFountainAndExplosionSystem.js';
import { MeshDamageDeformer, getDamageWasm } from './MeshDamageDeformer.js';

export class SceneVFXManager {
    constructor() {
        this.chains = [];
        this.fountains = [];
        this.explosions = new VFXExplosionController();
        this.deformer = new MeshDamageDeformer();
        this.elapsed = 0;
    }

    spawnChain(spec = {}) {
        const result = generateElementChainGeometry(spec);
        this.chains.push({ spec, geometry: result.geometry || null, spawnedAt: this.elapsed });
        return result;
    }

    spawnFountain(presetOrSpec = 'particle_fountain', options = {}) {
        const fountain = new VFXParticleFountain(presetOrSpec, options);
        this.fountains.push(fountain);
        return fountain;
    }

    spawnExplosion(spec = {}) {
        const entry = this.explosions.spawnExplosion(spec);
        const wasm = getVfxWasm();
        if (entry.tier === 'volumetric_splat_sim' && wasm && typeof wasm.injectPyroSphere === 'function') {
            wasm.injectPyroSphere([8, 4, 8], Math.min(4, entry.radius), 1.5, 2.0);
            entry.pyroBackend = 'wasm';
        }
        return entry;
    }

    applyMeshImpact(geometry, opts = {}) {
        const res = this.deformer.applyImpact(geometry, opts);
        const shards = opts.spawnShards
            ? this.deformer.spawnFractureShards(opts.impactPoint, opts.depth || 3.0, opts.materialClass || 'metal', opts.shardCount || 12)
            : null;
        return { ...res, shards };
    }

    step(dt = 0.016, clientSettings = {}) {
        this.elapsed += dt;
        for (const f of this.fountains) {
            f.step(dt, clientSettings);
        }
        const activeExplosions = this.explosions.step(dt);
        const wasm = getVfxWasm();
        const pyroMass = (wasm && typeof wasm.stepPyroBuoyancy === 'function')
            ? wasm.stepPyroBuoyancy(dt, 1.5, 0.08)
            : 0;
        return {
            chains: this.chains.length,
            fountains: this.fountains.length,
            activeExplosions,
            pyroMass,
            elapsed: this.elapsed,
        };
    }

    getDiagnostics() {
        return {
            chains: this.chains.length,
            fountains: this.fountains.length,
            activeExplosions: this.explosions.active.length,
            wasmAttached: {
                elementChain: Boolean(getElementChainWasm()),
                vfx: Boolean(getVfxWasm()),
                damage: Boolean(getDamageWasm()),
            },
        };
    }
}

export default SceneVFXManager;
