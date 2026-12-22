import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
    EXTENDED_PIPELINE_MANIFEST,
    TopologicalCycleError,
    packMaterialUniformContract
} from '../src/t13ne/procgen/uhpp/PipelineGraphCompiler.js';
import {
    packSplatAttributeStructAligned,
    packSplatAttributeStructCompact
} from '../src/t13ne/procgen/uhpp/PipelineNodeRuntime.js';
import { parseSplatBuffer } from '../src/t13ne/rendering/GaussianSplatRenderer.js';
import { parseMaterialUniformStruct } from '../src/t13ne/rendering/UnifiedRenderPipeline.js';
import { createCelMaterial, applyMaterialUniformBuffer } from '../src/t13ne/rendering/CelShader.js';
import { RenderStyleManager } from '../src/t13ne/rendering/RenderStyleManager.js';
import { NodeBasedRenderEngine } from '../src/t13ne/rendering/NodeBasedRenderEngine.js';
import { RenderBridge } from '../src/t13ne/procgen/uhpp/RenderBridge.js';
import { PlanetaryRenderer } from '../src/t13ne/rendering/PlanetaryRenderer.js';
import { RenderGraphEditorUI } from '../src/t13ne/procgen/uhpp/RenderGraphEditorUI.js';

test('Wave 10.1: Bit-exact 128B MaterialUniformStruct & 32B/64B SplatAttributeStruct C-ABI round-trip', () => {
    const matBuf = packMaterialUniformContract({
        albedo: [0.25, 0.5, 0.75, 0.9],
        metallic: 0.65,
        roughness: 0.3,
        subsurfaceScattering: 0.4,
        refractiveIndex: 1.52,
        dimorphism: -0.45,
        cryoAlkaneOpacity: 0.8,
        ferrofluidIridescence: 0.55,
        mineralIceTranslucency: 0.2,
        lorentzEmission: 0.9,
        inkRimStrength: 0.7,
        watercolorBleed: 0.4
    });
    assert.equal(matBuf.byteLength, 128);

    const parsed = parseMaterialUniformStruct(matBuf);
    assert.ok(Math.abs(parsed.albedo[0] - 0.25) < 1e-5);
    assert.ok(Math.abs(parsed.metallic - 0.65) < 1e-5);
    assert.ok(Math.abs(parsed.roughness - 0.3) < 1e-5);
    assert.ok(Math.abs(parsed.dimorphism - (-0.45)) < 1e-5);
    assert.ok(Math.abs(parsed.cryoAlkaneOpacity - 0.8) < 1e-5);
    assert.ok(Math.abs(parsed.lorentzEmission - 0.9) < 1e-5);

    const celMat = createCelMaterial();
    assert.equal(applyMaterialUniformBuffer(celMat, matBuf), true);
    assert.ok(Math.abs(celMat.uniforms.uDimorphism.value - (-0.45)) < 1e-5);
    assert.ok(Math.abs(celMat.uniforms.uInkRimStrength.value - 0.7) < 1e-5);

    const splat64 = packSplatAttributeStructAligned({
        position: [1, 2, 3],
        scale: [0.4, 0.5, 0.6],
        sh0: [0.2, 0.4, 0.8],
        brushAngle: 0.75,
        opacity: 0.85
    });
    const p64 = parseSplatBuffer(splat64, 64);
    assert.equal(p64.count, 1);
    assert.ok(Math.abs(p64.opacities[0] - 0.85) < 1e-5);
    assert.ok(Math.abs(p64.brushAngles[0] - 0.75) < 1e-5);

    const splat32 = packSplatAttributeStructCompact({
        position: [4, 5, 6],
        scale: 1.75,
        sh0: [0.9, 0.1, 0.2],
        opacity: 0.6
    });
    const p32 = parseSplatBuffer(splat32, 32);
    assert.equal(p32.count, 1);
    assert.ok(Math.abs(p32.scales[0] - 1.75) < 1e-5);
    assert.ok(Math.abs(p32.opacities[0] - 0.6) < 1e-5);
});

test('Wave 10.2: NodeBasedRenderEngine executes all 7 canonical presets end-to-end', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
    camera.position.set(0, 1, 5);

    const engine = new NodeBasedRenderEngine({ scene, camera, displayWidth: 1920, displayHeight: 1080 });
    const presetKeys = Object.keys(EXTENDED_PIPELINE_MANIFEST.presets);
    assert.equal(presetKeys.length, 7);

    for (const key of presetKeys) {
        engine.loadPreset(key);
        const frameOut = engine.executeFrame({ materialParams: { albedo: [0.4, 0.7, 0.9] } });
        assert.equal(frameOut.presetKey, key);
        assert.ok(frameOut.topologicalOrder.length >= 3);
        assert.ok(frameOut.swapchainFrame, `Expected SWAPCHAIN output for ${key}`);
        assert.ok(frameOut.rootGroup.isGroup);
    }

    // Verify preset_hybrid_brushstroke upscales low-res RT to 1920x1080
    engine.loadPreset('preset_hybrid_brushstroke');
    const hybridOut = engine.executeFrame();
    assert.equal(hybridOut.swapchainFrame.kind, 'swapchain_upscaled');
    assert.equal(hybridOut.swapchainFrame.width, 1920);
    assert.equal(hybridOut.swapchainFrame.height, 1080);
    assert.ok(hybridOut.slotSummary[3]); // mesh VBO
    assert.ok(hybridOut.slotSummary[4]); // splat buffer

    // Verify preset_soft_body_physics uses DIRECT_PBD_MESH_BIND without SVO
    engine.loadPreset('preset_soft_body_physics');
    const pbdOut = engine.executeFrame();
    assert.equal(pbdOut.slotSummary[2], undefined);
    assert.ok(pbdOut.slotSummary[3]);

    engine.dispose();
});

test('Wave 10.3: Dynamic node toggling, rewiring cycle rollback, RenderBridge, PlanetaryRenderer & RenderGraphEditorUI', () => {
    const scene = new THREE.Scene();
    const engine = new NodeBasedRenderEngine({ scene, presetKey: 'preset_hybrid_brushstroke' });

    // Disable Node 7 -> Node 6 automatically rebinds to SWAPCHAIN at 1.0x resolution
    const diagNo7 = engine.setNodeEnabled(7, false);
    assert.equal(diagNo7.activeNodes.includes(7), false);
    assert.equal(diagNo7.effectiveResolutionScale, 1.0);

    // Cycle introduction throws TopologicalCycleError and rolls back cleanly
    assert.throws(() => engine.rewireNode(3, { in_slot_mesh_vbo: 3 }), TopologicalCycleError);
    assert.equal(engine.getDiagnostics().activeNodes.includes(3), true);

    const bridge = new RenderBridge(scene);
    const bridgeOut = bridge.renderNodeGraph({ presetKey: 'preset_crisp_voxel' });
    assert.equal(bridgeOut.presetKey, 'preset_crisp_voxel');

    const planetary = new PlanetaryRenderer(scene);
    const pRes = planetary.applyRenderPipelinePreset('preset_volumetric_point_cloud', { width: 1920, height: 1080 });
    assert.equal(pRes.ok, true);
    assert.ok(pRes.diagnostics.activeNodes.includes(5));

    const editor = new RenderGraphEditorUI({ presetKey: 'preset_mobile_forward_lite' });
    editor.setSurfaceMethod('DUAL_CONTOURING');
    editor.setMaterialParams({ uDimorphism: 0.6 });
    const preview = editor.compileAndPreview();
    assert.equal(preview.presetKey, 'preset_mobile_forward_lite');
    assert.equal(editor.getState().materialParams.uDimorphism, 0.6);

    const styleMgr = new RenderStyleManager();
    assert.equal(styleMgr.setPipelinePreset('preset_isometric_strategy').ok, true);

    engine.dispose();
});
