import { preprocessWgsl } from './WgslPreprocessor.js';

/**
 * Registry of the shared WGSL kernel library (shaders/wgsl, Kernels W1–W6).
 * The same sources are consumed by browser WebGPU and (later) wgpu-native desktop builds.
 *
 * Every URL is a static `new URL(literal, import.meta.url)` so Vite can fingerprint and emit the files.
 */
export const WGSL_KERNELS = Object.freeze({
    W1: {
        id: 'W1',
        file: 'wormhole_wall.wgsl',
        url: new URL('../../../../shaders/wgsl/wormhole_wall.wgsl', import.meta.url),
        stage: 'compute',
        entryPoints: { main: { stage: 'compute', workgroupSize: [64, 1, 1] } },
        budgetMs: 0.2,
        optionalDefines: []
    },
    W2: {
        id: 'W2',
        file: 'kinematics_pbd_field.wgsl',
        url: new URL('../../../../shaders/wgsl/kinematics_pbd_field.wgsl', import.meta.url),
        stage: 'compute',
        entryPoints: { main: { stage: 'compute', workgroupSize: [64, 1, 1] } },
        budgetMs: 0.15,
        optionalDefines: []
    },
    W3: {
        id: 'W3',
        file: 'sbvh_cull.wgsl',
        url: new URL('../../../../shaders/wgsl/sbvh_cull.wgsl', import.meta.url),
        stage: 'compute',
        entryPoints: {
            cull_clusters: { stage: 'compute', workgroupSize: [64, 1, 1] },
            skin_dqs: { stage: 'compute', workgroupSize: [64, 1, 1] }
        },
        budgetMs: 0.25,
        optionalDefines: ['SUBGROUPS']
    },
    W4_SORT: {
        id: 'W4_SORT',
        file: 'splat_radix_sort.wgsl',
        url: new URL('../../../../shaders/wgsl/splat_radix_sort.wgsl', import.meta.url),
        stage: 'compute',
        entryPoints: {
            compute_keys: { stage: 'compute', workgroupSize: [256, 1, 1] },
            histogram: { stage: 'compute', workgroupSize: [256, 1, 1] },
            scan: { stage: 'compute', workgroupSize: [256, 1, 1] },
            scatter: { stage: 'compute', workgroupSize: [256, 1, 1] }
        },
        budgetMs: 0.8,
        optionalDefines: ['SUBGROUPS']
    },
    W4_RASTER: {
        id: 'W4_RASTER',
        file: 'splat_raster.wgsl',
        url: new URL('../../../../shaders/wgsl/splat_raster.wgsl', import.meta.url),
        stage: 'render',
        entryPoints: { vs_main: { stage: 'vertex' }, fs_main: { stage: 'fragment' } },
        budgetMs: 0.8,
        optionalDefines: ['F16', 'PACKED32']
    },
    W5: {
        id: 'W5',
        file: 'surface_gbuffer.wgsl',
        url: new URL('../../../../shaders/wgsl/surface_gbuffer.wgsl', import.meta.url),
        stage: 'render',
        entryPoints: { vs_main: { stage: 'vertex' }, vs_shadow: { stage: 'vertex' }, fs_main: { stage: 'fragment' } },
        budgetMs: 0.5,
        optionalDefines: []
    },
    W6: {
        id: 'W6',
        file: 'neural_upscale_ink.wgsl',
        url: new URL('../../../../shaders/wgsl/neural_upscale_ink.wgsl', import.meta.url),
        stage: 'compute',
        entryPoints: {
            upscale_temporal: { stage: 'compute', workgroupSize: [8, 8, 1] },
            ink_outline_composite: { stage: 'compute', workgroupSize: [8, 8, 1] },
            vs_fullscreen: { stage: 'vertex' },
            fs_blit: { stage: 'fragment' }
        },
        budgetMs: 1.5,
        optionalDefines: ['F16']
    }
});

/** Total GPU frame budget at 1080p for the 7-node pipeline (spec §3). */
export const GPU_FRAME_BUDGET_MS = 2.0;

async function readSource(url) {
    if (typeof fetch === 'function' && url.protocol !== 'file:') {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
        return res.text();
    }
    const fs = await import('node:fs/promises');
    return fs.readFile(url, 'utf8');
}

/**
 * Loads, specialises and caches WGSL kernels and their GPUShaderModules.
 */
export class WgslShaderLibrary {
    /**
     * @param {object} [options]
     * @param {Record<string, boolean>} [options.defines] global defines (e.g. from WebGPURenderBackend.getShaderDefines())
     * @param {(url: URL) => Promise<string>} [options.loader] source loader override (tests / bundlers)
     */
    constructor({ defines = {}, loader = readSource } = {}) {
        this.defines = { ...defines };
        this.loader = loader;
        this._sources = new Map();
        this._modules = new Map();
    }

    async getRawSource(kernelId) {
        const kernel = WGSL_KERNELS[kernelId];
        if (!kernel) throw new Error(`Unknown WGSL kernel: ${kernelId}`);
        if (!this._sources.has(kernelId)) this._sources.set(kernelId, this.loader(kernel.url));
        return this._sources.get(kernelId);
    }

    async getSource(kernelId, extraDefines = {}) {
        const raw = await this.getRawSource(kernelId);
        return preprocessWgsl(raw, { ...this.defines, ...extraDefines });
    }

    /**
     * @param {GPUDevice} device
     * @param {string} kernelId
     * @param {Record<string, boolean>} [extraDefines]
     * @returns {Promise<GPUShaderModule>}
     */
    async getModule(device, kernelId, extraDefines = {}) {
        const defs = { ...this.defines, ...extraDefines };
        const key = `${kernelId}|${Object.keys(defs).filter(k => defs[k]).sort().join(',')}`;
        if (!this._modules.has(key)) {
            this._modules.set(key, (async () => {
                const code = await this.getSource(kernelId, extraDefines);
                const module = device.createShaderModule({ label: `t13:${kernelId}`, code });
                if (typeof module.getCompilationInfo === 'function') {
                    const info = await module.getCompilationInfo();
                    const errors = (info.messages || []).filter(m => m.type === 'error');
                    if (errors.length) {
                        throw new Error(`WGSL ${kernelId} failed to compile:\n${errors.map(e => `${e.lineNum}:${e.linePos} ${e.message}`).join('\n')}`);
                    }
                }
                return module;
            })());
        }
        return this._modules.get(key);
    }

    /** Creates a compute pipeline for a kernel entry point (layout: 'auto'). */
    async createComputePipeline(device, kernelId, entryPoint, extraDefines = {}) {
        const kernel = WGSL_KERNELS[kernelId];
        if (!kernel?.entryPoints[entryPoint] || kernel.entryPoints[entryPoint].stage !== 'compute') {
            throw new Error(`${kernelId} has no compute entry point "${entryPoint}"`);
        }
        const module = await this.getModule(device, kernelId, extraDefines);
        return device.createComputePipelineAsync({
            label: `t13:${kernelId}:${entryPoint}`,
            layout: 'auto',
            compute: { module, entryPoint }
        });
    }
}
