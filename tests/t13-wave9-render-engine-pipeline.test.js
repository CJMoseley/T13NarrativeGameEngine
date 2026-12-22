import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
    GaussianSplatRenderer,
    SPLAT_RENDER_MODES,
    SPLAT_STRUCT_64B_BYTES,
    SPLAT_STRUCT_32B_BYTES,
    PAINTERLY_SPLAT_GLSL,
    VOLUMETRIC_SPLAT_GLSL,
    PAINTERLY_SPLAT_WGSL,
    VOLUMETRIC_SPLAT_WGSL,
    parseSplatBuffer
} from '../src/t13ne/rendering/GaussianSplatRenderer.js';

import {
    SHADING_MODES,
    SURFACE_SHADING_GLSL,
    SURFACE_SHADING_WGSL,
    createSurfaceShadingMaterial,
    createGBufferRenderTargets,
    computeCascadedShadowSplits,
    computeInternalResolution,
    createNeuralUpscalerPass,
    upscaleFrameBufferCPU
} from '../src/t13ne/rendering/UnifiedRenderPipeline.js';

import { createCelMaterial, applyMaterialUniformBuffer } from '../src/t13ne/rendering/CelShader.js';
import {
    RenderStyleManager,
    RENDER_SHADER_MODE_IDS,
    RENDER_PIPELINE_PRESET_IDS
} from '../src/t13ne/rendering/RenderStyleManager.js';
import { PostProcessingManager } from '../src/t13ne/rendering/PostProcessingManager.js';
import { RenderBridge } from '../src/t13ne/procgen/uhpp/RenderBridge.js';
import { PlanetaryRenderer } from '../src/t13ne/rendering/PlanetaryRenderer.js';

test('Wave 9: GaussianSplatRenderer supports JS splat arrays, 64B/32B C-ABI buffers, sorting, and 0-150m/150m+ LOD', () => {
    assert.ok(PAINTERLY_SPLAT_GLSL.fragmentShader.includes('uWatercolorBleed'));
    assert.ok(VOLUMETRIC_SPLAT_GLSL.fragmentShader.includes('gaussian'));
    assert.ok(PAINTERLY_SPLAT_WGSL.includes('@fragment'));
    assert.ok(VOLUMETRIC_SPLAT_WGSL.includes('@vertex'));

    // 64B C-ABI SplatAttributeStruct buffer (2 splats)
    const buf64 = new ArrayBuffer(SPLAT_STRUCT_64B_BYTES * 2);
    const f64 = new Float32Array(buf64);
    f64.set([0, 0, 0, 0.9, 1.5, 1.0, 1.0, 0.4, 0, 0, 0, 1, 0.8, 0.2, 0.1, 0.5], 0);
    f64.set([0, 0, -20, 0.8, 1.0, 1.0, 1.0, 0.1, 0, 0, 0, 1, 0.1, 0.6, 0.9, 0.2], 16);

    const parsed64 = parseSplatBuffer(buf64, SPLAT_STRUCT_64B_BYTES);
    assert.equal(parsed64.count, 2);
    assert.ok(Math.abs(parsed64.opacities[0] - 0.9) < 1e-6);

    // 32B C-ABI SplatAttributeStruct buffer (1 splat)
    const buf32 = new ArrayBuffer(SPLAT_STRUCT_32B_BYTES);
    const f32 = new Float32Array(buf32);
    f32.set([1, 2, 3, 0.75, 0.2, 0.4, 0.6, 2.0], 0);
    const parsed32 = parseSplatBuffer(buf32, SPLAT_STRUCT_32B_BYTES);
    assert.equal(parsed32.count, 1);
    assert.equal(parsed32.scales[0], 2.0);

    const renderer = new GaussianSplatRenderer({ mode: SPLAT_RENDER_MODES.PAINTERLY_BRUSHSTROKE });
    const cluster = renderer.loadSplats(buf64, { strideBytes: SPLAT_STRUCT_64B_BYTES });
    assert.equal(cluster.count, 2);
    assert.ok(cluster.instancedMesh.isInstancedMesh);
    assert.ok(cluster.points.isPoints);

    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
    cam.position.set(0, 0, 10);
    const order = renderer.sortSplatsForCamera(cam);
    assert.deepEqual(order, [1, 0]); // splat 1 at z=-20 is farther than splat 0 at z=0

    const nearLod = renderer.updateClusterLOD(cam);
    assert.equal(nearLod.activeLOD, 'SPLATS');
    assert.equal(cluster.instancedMesh.visible, true);
    assert.equal(cluster.points.visible, false);

    cam.position.set(0, 0, 200);
    const farLod = renderer.updateClusterLOD(cam);
    assert.equal(farLod.activeLOD, 'POINTS');
    assert.equal(cluster.instancedMesh.visible, false);
    assert.equal(cluster.points.visible, true);
});

test('Wave 9: UnifiedRenderPipeline 4 shading modes, 128B MaterialUniformStruct, MRTs, CSM, 540p/720p, Neural Upscaler', () => {
    for (const mode of Object.values(SHADING_MODES)) {
        assert.ok(SURFACE_SHADING_GLSL[mode].fragmentShader.length > 0);
        assert.ok(SURFACE_SHADING_WGSL[mode].includes('@fragment'));
        const mat = createSurfaceShadingMaterial(mode, { albedo: [0.3, 0.6, 0.9], metallic: 0.7, lorentzEmission: 0.2 });
        assert.equal(mat.userData.shadingMode, mode);
        assert.equal(mat.userData.fallbackApplied, false);
        assert.equal(mat.uniforms.uMetallic.value, 0.7);
        assert.equal(mat.uniforms.uLorentzEmission.value, 0.2);
    }

    // Fallback on missing variant
    const fallbackMat = createSurfaceShadingMaterial('NON_EXISTENT_VARIANT', new ArrayBuffer(128));
    assert.equal(fallbackMat.userData.shadingMode, SHADING_MODES.FORWARD_SINGLE_PASS);
    assert.equal(fallbackMat.userData.fallbackApplied, true);

    // 4-attachment G-Buffer MRT
    const gbuffer = createGBufferRenderTargets(960, 540);
    assert.equal(gbuffer.count, 4);
    assert.equal(gbuffer.attachments.length, 4);

    // Cascaded shadow splits
    const splits = computeCascadedShadowSplits(0.1, 1000, 3, 0.65);
    assert.equal(splits.length, 3);
    assert.ok(splits[0].far < splits[1].far && splits[1].far < splits[2].far);

    // 540p/720p resolution controller
    const res540 = computeInternalResolution(1920, 1080, 'PAINTERLY_540P');
    assert.equal(res540.height, 540);
    assert.equal(res540.width, 960);

    // Node 7 Neural Upscaler (GPU pass + CPU deterministic verifier)
    const upscalerPass = createNeuralUpscalerPass({ srcWidth: 960, srcHeight: 540, dstWidth: 1920, dstHeight: 1080 });
    assert.ok(upscalerPass.uniforms.uSrcResolution);

    const src = new Uint8Array([
        255, 0, 0, 255, 0, 255, 0, 255,
        0, 0, 255, 255, 255, 255, 255, 255
    ]);
    const dst = upscaleFrameBufferCPU(src, 2, 2, 4, 4);
    assert.equal(dst.length, 4 * 4 * 4);
});

test('Wave 9: Integrations across CelShader, RenderStyleManager, PostProcessingManager, RenderBridge, PlanetaryRenderer', () => {
    assert.deepEqual(RENDER_SHADER_MODE_IDS, ['cel_cartoon', 'synthwave_glow', 'reflective_scifi', 'flat_retro', 'wireframe_sim']);
    assert.ok(RENDER_PIPELINE_PRESET_IDS.includes('PAINTERLY_540P'));

    const celMat = createCelMaterial({ dimorphism: 0.4, inkRimStrength: 0.7, watercolorBleed: 0.3 });
    assert.equal(celMat.uniforms.uDimorphism.value, 0.4);
    assert.equal(applyMaterialUniformBuffer(celMat, { albedo: [0.2, 0.4, 0.8], dimorphism: 0.9 }), true);
    assert.equal(celMat.uniforms.uDimorphism.value, 0.9);

    const styleMgr = new RenderStyleManager();
    const presetRes = styleMgr.setPipelinePreset('PBR_DEFERRED_720P');
    assert.equal(presetRes.ok, true);

    const scene = new THREE.Scene();
    const bridge = new RenderBridge(scene);
    const bridgeRes = bridge.renderUnifiedPipeline({
        shadingMode: SHADING_MODES.DEFERRED_PBR_CASCADE_SHADOWS,
        materialStruct: { albedo: [0.5, 0.5, 0.5] }
    });
    assert.equal(bridgeRes.shadingMode, SHADING_MODES.DEFERRED_PBR_CASCADE_SHADOWS);

    const planetary = new PlanetaryRenderer(scene);
    const pRes = planetary.applyRenderPipelinePreset('PAINTERLY_540P', { width: 1920, height: 1080 });
    assert.equal(pRes.ok, true);
    assert.equal(pRes.resolution.height, 540);
});
