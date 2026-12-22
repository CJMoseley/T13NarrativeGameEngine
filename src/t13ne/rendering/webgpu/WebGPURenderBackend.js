/**
 * WebGPURenderBackend — four-tier capability negotiation (spec §2.1).
 *
 *   Tier 0 WEBGPU_ULTIMATE     navigator.gpu + 'subgroups' + 'shader-f16' + navigator.ml (MLTensor)
 *   Tier 1 WEBGPU_COMPUTE      baseline GPUDevice (STORAGE | VERTEX | INDIRECT buffers)
 *   Tier 2 WEBGL2_MRT_WASM     WebGL2 4-MRT pipeline backed by Rust WASM SIMD workers
 *   Tier 3 WEBGL2_FORWARD_LITE constrained/mobile WebGL2 → preset_mobile_forward_lite
 *
 * All probing is done through an injectable `env` (defaults to globalThis) so negotiation is
 * unit-testable in Node and usable inside a Dedicated Render Worker (WorkerGlobalScope).
 */

export const RenderTier = Object.freeze({
    WEBGPU_ULTIMATE: 0,
    WEBGPU_COMPUTE: 1,
    WEBGL2_MRT_WASM: 2,
    WEBGL2_FORWARD_LITE: 3,
    NONE: -1
});

export const TIER_IDS = Object.freeze({
    0: 'WEBGPU_ULTIMATE',
    1: 'WEBGPU_COMPUTE',
    2: 'WEBGL2_MRT_WASM',
    3: 'WEBGL2_FORWARD_LITE',
    [-1]: 'NONE'
});

export const TIER_EXECUTION_PATHS = Object.freeze({
    0: 'WGSL @compute + subgroup radix sort + f16 MRT + zero-copy WebNN Node 7',
    1: 'WGSL @compute + GPURenderBundle + drawIndexedIndirect + WGSL Node 7',
    2: 'UnifiedRenderPipeline 4-MRT + ShaderPass backed by Rust WASM SIMD workers',
    3: 'preset_mobile_forward_lite single-pass forward shading',
    [-1]: 'no accelerated rendering available'
});

/** Optional GPU features requested when the adapter exposes them. */
export const OPTIONAL_GPU_FEATURES = Object.freeze(['subgroups', 'shader-f16', 'timestamp-query', 'indirect-first-instance', 'float32-filterable']);

/** Limits raised to the adapter maximum when available (W4 sorts 500k splats in VRAM). */
const DESIRED_LIMITS = Object.freeze([
    'maxStorageBufferBindingSize',
    'maxBufferSize',
    'maxComputeWorkgroupStorageSize',
    'maxComputeInvocationsPerWorkgroup',
    'maxStorageBuffersPerShaderStage',
    'maxColorAttachmentBytesPerSample'
]);

function featureSet(features) {
    if (!features) return new Set();
    if (typeof features.has === 'function' && typeof features[Symbol.iterator] === 'function') return new Set(features);
    if (Array.isArray(features)) return new Set(features);
    return new Set();
}

function detectConstrained(env, glInfo) {
    const nav = env.navigator || {};
    if (nav.userAgentData?.mobile === true) return true;
    if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) return true;
    if (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0 && nav.hardwareConcurrency <= 4) return true;
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || '')) return true;
    if (glInfo && (glInfo.maxTextureSize < 4096 || glInfo.maxDrawBuffers < 4)) return true;
    return false;
}

function probeWebGL2(env) {
    try {
        let canvas = null;
        if (typeof env.OffscreenCanvas === 'function') canvas = new env.OffscreenCanvas(1, 1);
        else if (env.document?.createElement) canvas = env.document.createElement('canvas');
        const gl = canvas?.getContext?.('webgl2');
        if (!gl) return null;
        const info = {
            maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0,
            maxDrawBuffers: gl.getParameter(gl.MAX_DRAW_BUFFERS) || 0,
            colorBufferFloat: Boolean(gl.getExtension?.('EXT_color_buffer_float'))
        };
        gl.getExtension?.('WEBGL_lose_context')?.loseContext?.();
        return info;
    } catch {
        return null;
    }
}

async function probeWebNN(env, { gpuDevice = null } = {}) {
    const ml = env.navigator?.ml;
    const result = { available: false, mlTensor: false, gpuInterop: false };
    if (!ml || typeof ml.createContext !== 'function') return result;
    result.available = true;
    result.mlTensor = typeof env.MLTensor === 'function' || typeof env.MLGraphBuilder === 'function';
    if (gpuDevice) {
        try {
            const ctx = await ml.createContext(gpuDevice);
            result.mlTensor = result.mlTensor || typeof ctx?.createTensor === 'function';
            result.gpuInterop = typeof ctx?.exportToGPU === 'function' || typeof ctx?.createExportableTensor === 'function';
            ctx?.destroy?.();
        } catch {
            result.gpuInterop = false;
        }
    }
    return result;
}

/**
 * Probes navigator.gpu / navigator.ml / WebGL2 without creating a device.
 * @param {object} [env=globalThis]
 * @param {{powerPreference?: GPUPowerPreference}} [options]
 */
export async function probeCapabilities(env = globalThis, { powerPreference = 'high-performance' } = {}) {
    const caps = {
        webgpu: false,
        adapter: null,
        adapterInfo: null,
        features: { subgroups: false, shaderF16: false, timestampQuery: false },
        adapterFeatures: [],
        limits: {},
        webnn: { available: false, mlTensor: false, gpuInterop: false },
        webgl2: null,
        constrained: false,
        offscreenCanvas: typeof env.OffscreenCanvas === 'function',
        sharedArrayBuffer: typeof env.SharedArrayBuffer === 'function',
        crossOriginIsolated: env.crossOriginIsolated === true
    };

    const gpu = env.navigator?.gpu;
    if (gpu && typeof gpu.requestAdapter === 'function') {
        try {
            const adapter = await gpu.requestAdapter({ powerPreference });
            if (adapter) {
                const feats = featureSet(adapter.features);
                caps.webgpu = true;
                caps.adapter = adapter;
                caps.adapterInfo = adapter.info || null;
                caps.adapterFeatures = [...feats];
                caps.features.subgroups = feats.has('subgroups');
                caps.features.shaderF16 = feats.has('shader-f16');
                caps.features.timestampQuery = feats.has('timestamp-query');
                caps.limits = adapter.limits || {};
                caps.isFallbackAdapter = Boolean(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter);
            }
        } catch {
            caps.webgpu = false;
        }
    }

    caps.webnn = await probeWebNN(env);
    caps.webgl2 = probeWebGL2(env);
    caps.constrained = detectConstrained(env, caps.webgl2);
    return caps;
}

/**
 * Pure tier selection from probed capabilities.
 * @param {object} caps result of probeCapabilities()
 * @param {{forceTier?: number, maxTier?: number, preferLite?: boolean}} [options]
 *   forceTier: request a specific tier (clamped to what is supported, i.e. can only be downgraded)
 *   maxTier:   best tier allowed (e.g. 1 disables Tier 0 even if supported)
 */
export function selectTier(caps, { forceTier, maxTier = RenderTier.WEBGPU_ULTIMATE, preferLite = false } = {}) {
    let best = RenderTier.NONE;
    if (caps?.webgpu && !caps.isFallbackAdapter) {
        const ultimate = caps.features?.subgroups && caps.features?.shaderF16 && caps.webnn?.available && caps.webnn?.mlTensor;
        best = ultimate ? RenderTier.WEBGPU_ULTIMATE : RenderTier.WEBGPU_COMPUTE;
    } else if (caps?.webgl2) {
        best = (caps.constrained || preferLite) ? RenderTier.WEBGL2_FORWARD_LITE : RenderTier.WEBGL2_MRT_WASM;
    }
    if (best === RenderTier.NONE) return RenderTier.NONE;

    // Overrides can only downgrade. Asking for a WebGL2 tier without WebGL2 keeps the WebGPU tier.
    const clampTier = (t) => {
        let x = Math.max(best, Math.min(t, RenderTier.WEBGL2_FORWARD_LITE));
        if (x >= RenderTier.WEBGL2_MRT_WASM && best <= RenderTier.WEBGPU_COMPUTE && !caps.webgl2) x = best;
        return x;
    };
    let tier = best;
    if (Number.isInteger(maxTier)) tier = clampTier(Math.max(tier, maxTier));
    if (Number.isInteger(forceTier) && forceTier >= 0) tier = clampTier(Math.max(tier, forceTier));
    return tier;
}

/**
 * Owns the GPUAdapter/GPUDevice and exposes the negotiated tier to the rest of the engine.
 * Safe to construct on the main thread or in the Dedicated Render Worker.
 */
export class WebGPURenderBackend {
    constructor({ env = globalThis } = {}) {
        this.env = env;
        this.tier = RenderTier.NONE;
        this.caps = null;
        this.adapter = null;
        this.device = null;
        this.context = null;
        this.canvasFormat = null;
        this.enabledFeatures = new Set();
        this._listeners = new Set();
        this._disposed = false;
    }

    get tierId() { return TIER_IDS[this.tier]; }
    get executionPath() { return TIER_EXECUTION_PATHS[this.tier]; }
    get isWebGPU() { return this.tier === RenderTier.WEBGPU_ULTIMATE || this.tier === RenderTier.WEBGPU_COMPUTE; }

    /** Subscribe to tier changes (e.g. device loss → WebGL2 fallback). Returns an unsubscribe fn. */
    onTierChange(fn) {
        this._listeners.add(fn);
        return () => this._listeners.delete(fn);
    }

    _emit(previous, reason) {
        for (const fn of this._listeners) {
            try { fn({ tier: this.tier, tierId: this.tierId, previous, reason }); } catch (e) { console.error('[WebGPURenderBackend] listener failed', e); }
        }
    }

    /**
     * @param {object} [options]
     * @param {HTMLCanvasElement|OffscreenCanvas} [options.canvas]
     * @param {number} [options.forceTier]
     * @param {number} [options.maxTier]
     * @param {boolean} [options.preferLite]
     * @param {GPUPowerPreference} [options.powerPreference]
     */
    async initialize({ canvas = null, forceTier, maxTier, preferLite = false, powerPreference = 'high-performance' } = {}) {
        this.caps = await probeCapabilities(this.env, { powerPreference });
        let tier = selectTier(this.caps, { forceTier, maxTier, preferLite });

        if (tier === RenderTier.WEBGPU_ULTIMATE || tier === RenderTier.WEBGPU_COMPUTE) {
            try {
                await this._createDevice(tier);
                // Tier 0 additionally requires that WebNN can bind to this GPUDevice.
                if (tier === RenderTier.WEBGPU_ULTIMATE) {
                    this.caps.webnn = await probeWebNN(this.env, { gpuDevice: this.device });
                    if (!this.caps.webnn.mlTensor || !this.enabledFeatures.has('subgroups') || !this.enabledFeatures.has('shader-f16')) {
                        tier = RenderTier.WEBGPU_COMPUTE;
                    }
                }
                if (canvas) this._configureCanvas(canvas);
            } catch (err) {
                console.warn('[WebGPURenderBackend] WebGPU device creation failed, falling back to WebGL2:', err);
                this._releaseDevice();
                tier = this.caps.webgl2
                    ? ((this.caps.constrained || preferLite) ? RenderTier.WEBGL2_FORWARD_LITE : RenderTier.WEBGL2_MRT_WASM)
                    : RenderTier.NONE;
            }
        }

        this.tier = tier;
        return this.describe();
    }

    async _createDevice(tier) {
        const adapter = this.caps.adapter;
        if (!adapter) throw new Error('No GPUAdapter');
        const available = featureSet(adapter.features);
        const requiredFeatures = OPTIONAL_GPU_FEATURES.filter(f => available.has(f));
        if (tier === RenderTier.WEBGPU_ULTIMATE && !(available.has('subgroups') && available.has('shader-f16'))) {
            throw new Error('Tier 0 requires subgroups + shader-f16');
        }
        const requiredLimits = {};
        for (const name of DESIRED_LIMITS) {
            const v = adapter.limits?.[name];
            if (typeof v === 'number') requiredLimits[name] = v;
        }
        const device = await adapter.requestDevice({ label: 't13-render-device', requiredFeatures, requiredLimits });
        this.adapter = adapter;
        this.device = device;
        this.enabledFeatures = featureSet(device.features).size ? featureSet(device.features) : new Set(requiredFeatures);

        device.lost?.then?.((info) => {
            if (this._disposed || this.device !== device) return;
            const previous = this.tier;
            this._releaseDevice();
            this.tier = this.caps?.webgl2
                ? (this.caps.constrained ? RenderTier.WEBGL2_FORWARD_LITE : RenderTier.WEBGL2_MRT_WASM)
                : RenderTier.NONE;
            console.warn(`[WebGPURenderBackend] GPUDevice lost (${info?.reason || 'unknown'}): ${info?.message || ''} → ${this.tierId}`);
            this._emit(previous, `device-lost:${info?.reason || 'unknown'}`);
        });
        device.onuncapturederror = (e) => console.error('[WebGPURenderBackend] uncaptured GPU error:', e?.error?.message || e);
    }

    _configureCanvas(canvas) {
        const ctx = canvas.getContext?.('webgpu');
        if (!ctx) throw new Error('Canvas does not support a "webgpu" context');
        this.canvasFormat = this.env.navigator.gpu.getPreferredCanvasFormat?.() || 'bgra8unorm';
        ctx.configure({ device: this.device, format: this.canvasFormat, alphaMode: 'premultiplied' });
        this.context = ctx;
    }

    _releaseDevice() {
        try { this.device?.destroy?.(); } catch { /* ignore */ }
        this.device = null;
        this.adapter = null;
        this.context = null;
        this.enabledFeatures = new Set();
    }

    /** Defines for WgslShaderLibrary / WgslPreprocessor matching the negotiated device. */
    getShaderDefines() {
        return {
            SUBGROUPS: this.isWebGPU && this.enabledFeatures.has('subgroups'),
            F16: this.isWebGPU && this.enabledFeatures.has('shader-f16'),
            TIER0: this.tier === RenderTier.WEBGPU_ULTIMATE
        };
    }

    /** Node 7 (upscale/ink) implementation for this tier. */
    getNode7Path() {
        switch (this.tier) {
            case RenderTier.WEBGPU_ULTIMATE: return 'webnn-mltensor';
            case RenderTier.WEBGPU_COMPUTE: return 'wgsl-neural-upscale-ink';
            case RenderTier.WEBGL2_MRT_WASM: return 'webgl2-shaderpass';
            case RenderTier.WEBGL2_FORWARD_LITE: return 'none';
            default: return 'none';
        }
    }

    /** Recommended render preset for the existing node-based engine at this tier. */
    getRenderPreset() {
        return this.tier === RenderTier.WEBGL2_FORWARD_LITE ? 'preset_mobile_forward_lite' : null;
    }

    describe() {
        return {
            tier: this.tier,
            tierId: this.tierId,
            executionPath: this.executionPath,
            node7: this.getNode7Path(),
            preset: this.getRenderPreset(),
            features: [...this.enabledFeatures],
            defines: this.getShaderDefines(),
            webnn: this.caps?.webnn || null,
            constrained: Boolean(this.caps?.constrained),
            adapterInfo: this.caps?.adapterInfo ? {
                vendor: this.caps.adapterInfo.vendor,
                architecture: this.caps.adapterInfo.architecture,
                device: this.caps.adapterInfo.device,
                description: this.caps.adapterInfo.description
            } : null
        };
    }

    dispose() {
        this._disposed = true;
        this.context?.unconfigure?.();
        this._releaseDevice();
        this._listeners.clear();
        this.tier = RenderTier.NONE;
    }
}

export default WebGPURenderBackend;
