import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
    WEBGPU_KERNEL_SPECS,
    WGSL_COMPUTE_KERNELS,
    packWormholeWallUniforms,
    createWebNNUpscalerGraph
} from '../src/t13ne/rendering/WebGPUComputeKernels.js';
import {
    RENDER_BACKEND_TIERS,
    detectRenderCapabilities,
    WebGPURenderBackend
} from '../src/t13ne/rendering/WebGPURenderBackend.js';
import { NodeBasedRenderEngine } from '../src/t13ne/rendering/NodeBasedRenderEngine.js';
import { WormholeRaceScene } from '../src/t13ne/scenes/WormholeRaceScene.js';

function createMockWebGPUEnv({ subgroups = true, f16 = true, webnn = true, webgl2 = true, failDevice = false } = {}) {
    let triggerLost = null;
    const dispatched = [];
    const writtenBuffers = [];
    const createdPipelines = [];

    const mockDevice = {
        lost: new Promise((resolve) => { triggerLost = resolve; }),
        queue: {
            writeBuffer: (buf, offset, data) => writtenBuffers.push({ buf, offset, byteLength: data.byteLength }),
            submit: (cmds) => dispatched.push(...cmds)
        },
        createBuffer: ({ size, usage }) => ({ size, usage, destroy() {} }),
        createShaderModule: ({ code, label }) => ({ code, label }),
        createComputePipeline: ({ compute }) => {
            createdPipelines.push(compute.entryPoint);
            return { getBindGroupLayout: () => ({}) };
        },
        createBindGroup: () => ({}),
        createCommandEncoder: () => ({
            beginComputePass: () => ({
                setPipeline() {},
                setBindGroup() {},
                dispatchWorkgroups(x, y, z) { dispatched.push({ workgroups: [x, y, z] }); },
                end() {}
            }),
            finish: () => ({ finished: true })
        }),
        destroy() {}
    };

    const features = new Set();
    if (subgroups) features.add('subgroups');
    if (f16) features.add('shader-f16');

    const env = {
        navigator: {
            gpu: {
                requestAdapter: async () => ({
                    features,
                    requestDevice: async () => {
                        if (failDevice) throw new Error('Simulated GPU OOM');
                        return mockDevice;
                    }
                })
            },
            ...(webnn ? { ml: { createContext: async () => ({ mockMl: true }) } } : {})
        },
        ...(webgl2 ? { WebGL2RenderingContext: function MockGL2() {} } : {})
    };

    return { env, mockDevice, triggerLost, dispatched, writtenBuffers, createdPipelines };
}

test('Wave 11.1: 4-Tier Capability Negotiation & Graceful Fallback', async () => {
    // Tier 0: WEBGPU_ULTIMATE
    const env0 = createMockWebGPUEnv({ subgroups: true, f16: true, webnn: true });
    const caps0 = await detectRenderCapabilities(env0.env);
    assert.equal(caps0.tier.id, RENDER_BACKEND_TIERS.WEBGPU_ULTIMATE.id);

    const b0 = new WebGPURenderBackend();
    const diag0 = await b0.initialize({ env: env0.env });
    assert.equal(diag0.tier, 'WEBGPU_ULTIMATE');
    assert.equal(diag0.isWebGPU, true);
    assert.equal(diag0.hasWebNNContext, true);
    b0.dispose();

    // Tier 1: WEBGPU_COMPUTE
    const env1 = createMockWebGPUEnv({ subgroups: false, f16: false, webnn: false });
    const caps1 = await detectRenderCapabilities(env1.env);
    assert.equal(caps1.tier.id, RENDER_BACKEND_TIERS.WEBGPU_COMPUTE.id);

    // Fallback when requestDevice fails
    const envFail = createMockWebGPUEnv({ failDevice: true, webgl2: true });
    const bFail = new WebGPURenderBackend();
    const diagFail = await bFail.initialize({ env: envFail.env });
    assert.equal(diagFail.tier, 'WEBGL2_MRT_WASM');
    assert.equal(diagFail.isWebGPU, false);
    assert.ok(diagFail.warnings.length > 0);
    bFail.dispose();

    // Headless Node fallback: Tier 3 WEBGPU -> WEBGL2_FORWARD_LITE
    const capsNode = await detectRenderCapabilities({});
    assert.equal(capsNode.tier.id, 'WEBGL2_FORWARD_LITE');
});

test('Wave 11.2: WGSL Kernels W1–W6, Pipeline Caching, RenderBundle & WebNN Graph', async () => {
    const expectedIds = [
        'wormhole_wall', 'kinematics_pbd_field', 'sbvh_cull',
        'splat_radix_sort', 'splat_raster', 'surface_gbuffer', 'neural_upscale_ink'
    ];
    for (const id of expectedIds) {
        assert.ok(WEBGPU_KERNEL_SPECS[id], `Missing spec for ${id}`);
        assert.ok(WGSL_COMPUTE_KERNELS[id].length > 20, `Missing WGSL source for ${id}`);
    }
    assert.ok(WGSL_COMPUTE_KERNELS.wormhole_wall.includes('@workgroup_size(64, 1, 1)'));
    assert.ok(WGSL_COMPUTE_KERNELS.surface_gbuffer.includes('MaterialUniformStruct'));

    const packed = packWormholeWallUniforms({ baseRadius: 42, axialSegments: 120, radialSegments: 16 }, [{ u: 0.25, theta: 1.0 }], 23);
    assert.equal(packed.byteLength, 32 + 32 * 64);

    const env = createMockWebGPUEnv();
    const backend = new WebGPURenderBackend();
    await backend.initialize({ env: env.env });

    backend.writeSlotBuffer(0, new Uint8Array(64));
    const r1 = backend.dispatchComputeKernel('wormhole_wall', [16, 1, 1]);
    const r2 = backend.dispatchComputeKernel('wormhole_wall', [16, 1, 1]);
    assert.equal(r1.backend, 'webgpu');
    assert.equal(r2.cachedPipeline, true);
    assert.equal(env.createdPipelines.length, 1);

    backend.recordRenderBundle('static_vtt', [{ mesh: 'board' }]);
    assert.equal(backend.getRenderBundle('static_vtt').draws.length, 1);

    // WebNN absent in Node returns graceful unsupported object
    const wnRes = await createWebNNUpscalerGraph(null, { srcWidth: 960, srcHeight: 540, dstWidth: 1920, dstHeight: 1080 });
    assert.equal(wnRes.supported, false);

    backend.dispose();
});

test('Wave 11.3: NodeBasedRenderEngine & WormholeRaceScene WebGPU Compute Integration', async () => {
    const env = createMockWebGPUEnv();
    const backend = new WebGPURenderBackend();
    await backend.initialize({ env: env.env });

    const scene = new THREE.Scene();
    const engine = new NodeBasedRenderEngine({ scene, backend, presetKey: 'preset_hybrid_brushstroke', displayWidth: 1280, displayHeight: 720 });
    const frameOut = engine.executeFrame();
    assert.equal(frameOut.backendTier, 'WEBGPU_ULTIMATE');
    assert.ok(frameOut.gpuDispatches.length >= 4);

    const race = new WormholeRaceScene({ countdownSeconds: 0, opponentCount: 2 });
    race.attachWebGPUBackend(backend);
    const wallRes = race.dispatchWebGPUWallCompute(10);
    assert.equal(wallRes.executed, true);
    assert.equal(wallRes.backend, 'webgpu');

    engine.dispose();
});
