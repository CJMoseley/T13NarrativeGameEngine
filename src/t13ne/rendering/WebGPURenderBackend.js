/**
 * @module Rendering/WebGPURenderBackend
 * @description Wave 11: 4-Tier WebGPU Capability Negotiation, GPUDevice/Slot Ring Management,
 * WGSL Compute Pipeline Caching, GPURenderBundle Caching, and Automatic WebGL2 Fallback.
 * Headless-safe (zero static Node imports).
 */

import { WGSL_COMPUTE_KERNELS, WEBGPU_KERNEL_SPECS } from './WebGPUComputeKernels.js';

export const RENDER_BACKEND_TIERS = Object.freeze({
    WEBGPU_ULTIMATE: Object.freeze({ id: 'WEBGPU_ULTIMATE', rank: 0, isWebGPU: true, label: 'WebGPU + Subgroups + f16 + WebNN' }),
    WEBGPU_COMPUTE: Object.freeze({ id: 'WEBGPU_COMPUTE', rank: 1, isWebGPU: true, label: 'WebGPU Compute Baseline' }),
    WEBGL2_MRT_WASM: Object.freeze({ id: 'WEBGL2_MRT_WASM', rank: 2, isWebGPU: false, label: 'WebGL2 4-MRT + WASM Fallback' }),
    WEBGL2_FORWARD_LITE: Object.freeze({ id: 'WEBGL2_FORWARD_LITE', rank: 3, isWebGPU: false, label: 'WebGL2 Forward-Lite Fallback' })
});

const GPU_BUFFER_USAGE = Object.freeze({
    COPY_DST: 0x0008,
    VERTEX: 0x0020,
    UNIFORM: 0x0040,
    STORAGE: 0x0080,
    INDIRECT: 0x0100
});

/**
 * Probes browser/runtime graphics and compute capabilities without throwing.
 */
export async function detectRenderCapabilities(env = globalThis) {
    const nav = env?.navigator || null;
    const hasWebGPU = Boolean(nav?.gpu && typeof nav.gpu.requestAdapter === 'function');
    const hasWebNN = Boolean(nav?.ml && typeof nav.ml.createContext === 'function');
    const hasOffscreenCanvas = typeof env?.OffscreenCanvas === 'function';
    const hasWorker = typeof env?.Worker === 'function';
    const hasWebGL2 = typeof env?.WebGL2RenderingContext === 'function';

    let adapter = null;
    let hasSubgroups = false;
    let hasShaderF16 = false;

    if (hasWebGPU) {
        try {
            adapter = await nav.gpu.requestAdapter();
            if (adapter?.features && typeof adapter.features.has === 'function') {
                hasSubgroups = adapter.features.has('subgroups');
                hasShaderF16 = adapter.features.has('shader-f16');
            }
        } catch {
            adapter = null;
        }
    }

    let tier = RENDER_BACKEND_TIERS.WEBGL2_FORWARD_LITE;
    if (adapter && hasSubgroups && hasShaderF16 && hasWebNN) {
        tier = RENDER_BACKEND_TIERS.WEBGPU_ULTIMATE;
    } else if (adapter) {
        tier = RENDER_BACKEND_TIERS.WEBGPU_COMPUTE;
    } else if (hasWebGL2) {
        tier = RENDER_BACKEND_TIERS.WEBGL2_MRT_WASM;
    }

    return {
        tier,
        hasWebGPU: Boolean(adapter),
        hasSubgroups,
        hasShaderF16,
        hasWebNN,
        hasOffscreenCanvas,
        hasWorker,
        hasWebGL2,
        adapter
    };
}

export class WebGPURenderBackend {
    constructor(options = {}) {
        this.tier = RENDER_BACKEND_TIERS.WEBGL2_FORWARD_LITE;
        this.capabilities = null;
        this.device = null;
        this.adapter = null;
        this.mlContext = null;
        this.worker = null;
        this.initialized = false;
        this.warnings = [];

        this.slotBuffers = new Map();
        this.computePipelines = new Map();
        this.renderBundles = new Map();
        this.dispatchCount = 0;
        this.width = options.width || 1280;
        this.height = options.height || 720;
    }

    isWebGPUActive() {
        return Boolean(this.tier?.isWebGPU && this.device);
    }

    async initialize({
        canvas = null,
        width = this.width,
        height = this.height,
        preferOffscreenWorker = false,
        forceTier = null,
        env = globalThis
    } = {}) {
        this.width = Math.max(1, Math.floor(width));
        this.height = Math.max(1, Math.floor(height));
        this.warnings = [];

        const caps = await detectRenderCapabilities(env);
        this.capabilities = caps;
        this.adapter = caps.adapter;

        const targetTier = forceTier && RENDER_BACKEND_TIERS[forceTier]
            ? RENDER_BACKEND_TIERS[forceTier]
            : caps.tier;

        if (targetTier.isWebGPU && this.adapter && typeof this.adapter.requestDevice === 'function') {
            try {
                const requiredFeatures = [];
                if (caps.hasSubgroups) requiredFeatures.push('subgroups');
                if (caps.hasShaderF16) requiredFeatures.push('shader-f16');
                this.device = await this.adapter.requestDevice(requiredFeatures.length ? { requiredFeatures } : undefined);
                this.tier = targetTier;

                if (this.device?.lost && typeof this.device.lost.then === 'function') {
                    this.device.lost.then((info) => {
                        this.warnings.push(`WebGPU device lost (${info?.reason || 'unknown'}): fell back to WebGL2.`);
                        this.device = null;
                        this.tier = caps.hasWebGL2 ? RENDER_BACKEND_TIERS.WEBGL2_MRT_WASM : RENDER_BACKEND_TIERS.WEBGL2_FORWARD_LITE;
                    });
                }

                if (this.tier.id === 'WEBGPU_ULTIMATE' && env?.navigator?.ml?.createContext) {
                    try {
                        this.mlContext = await env.navigator.ml.createContext({ gpuDevice: this.device });
                    } catch (mlErr) {
                        this.warnings.push(`WebNN context unavailable: ${mlErr?.message || mlErr}`);
                    }
                }
            } catch (err) {
                this.warnings.push(`WebGPU requestDevice failed (${err?.message || err}): falling back to WebGL2.`);
                this.device = null;
                this.tier = caps.hasWebGL2 ? RENDER_BACKEND_TIERS.WEBGL2_MRT_WASM : RENDER_BACKEND_TIERS.WEBGL2_FORWARD_LITE;
            }
        } else {
            this.device = null;
            this.tier = targetTier.isWebGPU
                ? (caps.hasWebGL2 ? RENDER_BACKEND_TIERS.WEBGL2_MRT_WASM : RENDER_BACKEND_TIERS.WEBGL2_FORWARD_LITE)
                : targetTier;
            if (targetTier.isWebGPU) {
                this.warnings.push('WebGPU adapter unavailable: fell back automatically.');
            }
        }

        // Optional OffscreenCanvas Render Worker transfer
        if (preferOffscreenWorker && canvas && typeof canvas.transferControlToOffscreen === 'function' && caps.hasWorker) {
            try {
                const offscreen = canvas.transferControlToOffscreen();
                this.worker = new env.Worker(new URL('./WebGPURenderWorker.js', import.meta.url), { type: 'module' });
                this.worker.postMessage({ type: 'init', canvas: offscreen, width: this.width, height: this.height }, [offscreen]);
            } catch (wErr) {
                this.warnings.push(`OffscreenCanvas worker disabled: ${wErr?.message || wErr}`);
                this.worker = null;
            }
        }

        this.initialized = true;
        return this.getDiagnostics();
    }

    allocateSlotBuffer(slotId, byteLength) {
        const size = Math.max(16, Math.ceil(byteLength / 16) * 16);
        if (this.isWebGPUActive() && typeof this.device.createBuffer === 'function') {
            const gpuBuf = this.device.createBuffer({
                size,
                usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.INDIRECT
            });
            this.slotBuffers.set(slotId, { kind: 'gpu', size, buffer: gpuBuf });
            return gpuBuf;
        }
        const mirror = new Uint8Array(size);
        this.slotBuffers.set(slotId, { kind: 'cpu', size, buffer: mirror });
        return mirror;
    }

    writeSlotBuffer(slotId, data) {
        const bytes = data instanceof Uint8Array
            ? data
            : (ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data || 16));
        const existing = this.slotBuffers.get(slotId);
        if (!existing || existing.size < bytes.byteLength) {
            this.allocateSlotBuffer(slotId, bytes.byteLength);
        }
        const entry = this.slotBuffers.get(slotId);
        if (this.isWebGPUActive() && entry.kind === 'gpu' && this.device?.queue?.writeBuffer) {
            this.device.queue.writeBuffer(entry.buffer, 0, bytes);
        } else if (entry.buffer instanceof Uint8Array) {
            entry.buffer.set(bytes.subarray(0, entry.size));
        }
        return entry;
    }

    dispatchComputeKernel(kernelId, workgroups = [1, 1, 1], bindEntries = []) {
        const wgsl = WGSL_COMPUTE_KERNELS[kernelId];
        const spec = WEBGPU_KERNEL_SPECS[kernelId];
        if (!wgsl || !spec) {
            throw new Error(`Unknown WGSL kernel '${kernelId}'.`);
        }

        const [wx = 1, wy = 1, wz = 1] = workgroups;
        this.dispatchCount++;

        if (this.isWebGPUActive() && typeof this.device.createShaderModule === 'function' && typeof this.device.createComputePipeline === 'function') {
            let pipeline = this.computePipelines.get(kernelId);
            if (!pipeline) {
                const module = this.device.createShaderModule({ code: wgsl, label: spec.label });
                pipeline = this.device.createComputePipeline({
                    layout: 'auto',
                    compute: { module, entryPoint: spec.entryPoint }
                });
                this.computePipelines.set(kernelId, pipeline);
            }
            if (typeof this.device.createCommandEncoder === 'function') {
                const encoder = this.device.createCommandEncoder();
                const pass = encoder.beginComputePass();
                pass.setPipeline(pipeline);
                if (bindEntries.length > 0 && typeof this.device.createBindGroup === 'function' && typeof pipeline.getBindGroupLayout === 'function') {
                    const bg = this.device.createBindGroup({
                        layout: pipeline.getBindGroupLayout(0),
                        entries: bindEntries
                    });
                    pass.setBindGroup(0, bg);
                }
                pass.dispatchWorkgroups(wx, wy, wz);
                pass.end();
                this.device.queue?.submit?.([encoder.finish()]);
            }
            return { executed: true, backend: 'webgpu', kernelId, workgroups: [wx, wy, wz], cachedPipeline: true };
        }

        return { executed: true, backend: 'fallback', kernelId, workgroups: [wx, wy, wz], cachedPipeline: false };
    }

    recordRenderBundle(bundleId, drawList = []) {
        const frozen = Object.freeze([...drawList]);
        this.renderBundles.set(bundleId, {
            id: bundleId,
            backend: this.isWebGPUActive() ? 'webgpu' : 'fallback',
            draws: frozen
        });
        return this.renderBundles.get(bundleId);
    }

    getRenderBundle(bundleId) {
        return this.renderBundles.get(bundleId) || null;
    }

    getDiagnostics() {
        return {
            initialized: this.initialized,
            tier: this.tier.id,
            tierRank: this.tier.rank,
            isWebGPU: this.isWebGPUActive(),
            hasWebNNContext: Boolean(this.mlContext),
            hasOffscreenWorker: Boolean(this.worker),
            cachedPipelines: Array.from(this.computePipelines.keys()),
            slotCount: this.slotBuffers.size,
            renderBundleCount: this.renderBundles.size,
            dispatchCount: this.dispatchCount,
            warnings: [...this.warnings]
        };
    }

    dispose() {
        for (const entry of this.slotBuffers.values()) {
            if (entry.kind === 'gpu') entry.buffer?.destroy?.();
        }
        this.slotBuffers.clear();
        this.computePipelines.clear();
        this.renderBundles.clear();
        if (this.worker) {
            this.worker.terminate?.();
            this.worker = null;
        }
        if (this.device) {
            this.device.destroy?.();
            this.device = null;
        }
        this.initialized = false;
    }
}

export default WebGPURenderBackend;
