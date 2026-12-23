import prngModule from './prng.js';
import coreModule from './core.js';
import audioModule from './audio.js';
import { loadAllT13RustWasm } from './T13RustWasmBridge.js';

/**
 * WasmManager centralizes the initialization and access to WASM modules
 * (Wave 12 E1-E5, Wave 13 T1-T6, Wave 14 VFX/V-Tuber, plus legacy Emscripten fallbacks).
 */
class WasmManager {
    constructor() {
        this.initialized = false;
        this.rustReady = false;
        this.prng = null;
        this.core = null;
        this.audio = null;
        this.rustEngine = null;
        this.rustRules = null;
        this.rustVfx = null;
    }

    async initializeRust() {
        if (this.rustReady) {
            return { engine: this.rustEngine, rules: this.rustRules, vfx: this.rustVfx };
        }
        const { engine, rules, vfx } = await loadAllT13RustWasm();
        this.rustEngine = engine;
        this.rustRules = rules;
        this.rustVfx = vfx;
        this.rustReady = true;
        try {
            const { default: T13Boons } = await import('../modules/mechanics/t13ne-boon.js');
            T13Boons.attachRustWasm(rules);
        } catch (err) {
            console.warn("WasmManager: T13Boons Rust bridge attach skipped:", err);
        }
        try {
            const [ec, vfxSys, dmg] = await Promise.all([
                import('../rendering/ElementChainSystem.js'),
                import('../rendering/VFXFountainAndExplosionSystem.js'),
                import('../rendering/MeshDamageDeformer.js'),
            ]);
            ec.setElementChainWasm?.(vfx);
            vfxSys.setVfxWasm?.(vfx);
            dmg.setDamageWasm?.(vfx);
        } catch (err) {
            console.warn("WasmManager: VFX Rust bridge attach skipped:", err);
        }
        return { engine, rules, vfx };
    }

    getPipelineWasmBindings() {
        if (!this.rustReady) return null;
        return {
            ecs: this.rustEngine?.ecs?.exports || null,
            physics: this.rustEngine?.physics?.exports || null,
            audio: this.rustEngine?.audio?.exports || null,
            gui2d: this.rustEngine?.gui2d?.exports || null,
            vm: this.rustEngine?.vm?.exports || null,
            aiSim: this.rustEngine?.aiSim?.exports || null,
            net: this.rustEngine?.net?.exports || null,
            dod: this.rustEngine?.dod?.exports || null,
            avatar: this.rustEngine?.avatar?.exports || null,
            voxelSdf: this.rustEngine?.voxelSdf?.exports || null,
            planetWfc: this.rustEngine?.planetWfc?.exports || null,
            audioDsp: this.rustEngine?.audioDsp?.exports || null,
            rules: this.rustRules?.exports || null,
            vfx: this.rustVfx?.exports || null,
        };
    }

    async initialize() {
        if (this.initialized) return;

        try {
            await this.initializeRust();
        } catch (error) {
            console.warn("WasmManager: Rust WASM suite init warning:", error);
        }

        try {
            // Preserve legacy Emscripten modules safely during transition
            this.prng = await prngModule();
            this.core = await coreModule();
            this.audio = await audioModule();
            this.initialized = true;
            console.log("WasmManager: All WASM modules initialized.");
        } catch (error) {
            console.warn("WasmManager: Legacy WASM modules unavailable, continuing with Rust WASM:", error);
            this.initialized = this.rustReady;
        }
    }
}

export default new WasmManager();
