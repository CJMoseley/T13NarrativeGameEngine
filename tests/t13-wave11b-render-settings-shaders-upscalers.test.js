import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
    UPSCALER_PROFILES,
    VIGNETTE_MODES,
    COLOR_GRADING_PRESETS,
    ATMOSPHERIC_LIGHTNING_SPECTRA,
    WATER_SHADER_TIERS,
    RenderEngineSettingsManager
} from '../src/t13ne/rendering/RenderEngineSettings.js';
import {
    createSimpleWaterMaterial,
    createComplexWaterMaterial,
    createWormholeShieldMaterial,
    createPlanetarySurfaceMaterial,
    createEtchingPortraitMaterial
} from '../src/t13ne/rendering/SpecializedObjectShaders.js';
import {
    createEnergyBeamMaterial,
    createSoftParticleMaterial,
    createSelectionOutlineMaterial
} from '../src/t13ne/rendering/ParticleAndBeamShaders.js';
import { InteractableVisualSystem } from '../src/t13ne/rendering/InteractableVisualSystem.js';
import {
    ETCHING_ENGRAVING_SHADER,
    VOXEL_BLUR_SHADER,
    VIGNETTE_COLOR_GRADING_GAMMA_SHADER,
    PIXEL_ART_UPSCALER_SHADER
} from '../src/t13ne/rendering/PostProcessingManager.js';
import { NodeBasedRenderEngine } from '../src/t13ne/rendering/NodeBasedRenderEngine.js';
import { RenderGraphEditorUI } from '../src/t13ne/procgen/uhpp/RenderGraphEditorUI.js';
import { GameSettingsStore } from '../src/t13ne/core/GameSettingsStore.js';

test('Wave 11B.1: Multi-mode upscaler profiles & automatic fallback chains', () => {
    const mgr = new RenderEngineSettingsManager();
    assert.ok(UPSCALER_PROFILES.cel_shaded_sr);
    assert.ok(UPSCALER_PROFILES.photoreal_taa_fsr);
    assert.ok(UPSCALER_PROFILES.pixel_art_sharp);
    assert.deepEqual(VIGNETTE_MODES, ['none', 'shaded', 'blurred', 'hybrid']);
    assert.ok(Object.keys(COLOR_GRADING_PRESETS).length >= 8);
    assert.ok(WATER_SHADER_TIERS.simple_water && WATER_SHADER_TIERS.complex_water);

    // WebNN Tier 0 picks neural method
    assert.equal(mgr.resolveEffectiveUpscaler({ hasWebNN: true, tierRank: 0, isWebGPU: true }).activeMethod, 'webnn_f16_cnn');
    // WebGPU baseline picks WGSL compute
    assert.equal(mgr.resolveEffectiveUpscaler({ hasWebNN: false, tierRank: 1, isWebGPU: true }).activeMethod, 'wgsl_f16_cnn');
    // WebGL2 fallback picks analytic
    assert.equal(mgr.resolveEffectiveUpscaler({ hasWebNN: false, tierRank: 2, isWebGPU: false }).activeMethod, 'webgl2_cas_ink');

    // Pixel-art upscaler + client override
    mgr.updateAuthorSettings({ upscalerProfile: 'pixel_art_sharp', colorGrading: { preset: 'alien_bioluminescent' } });
    assert.equal(mgr.getSettings().author.colorGrading.preset, 'alien_bioluminescent');
    mgr.updateClientSettings({ upscalerFallbackPolicy: 'force_nearest', gamma: 1.4 });
    assert.equal(mgr.resolveEffectiveUpscaler({ isWebGPU: true }).activeMethod, 'nearest');
    assert.equal(mgr.getSettings().client.gamma, 1.4);

    // Complex water auto-downgrades on Tier 3
    mgr.updateAuthorSettings({ waterTier: 'complex_water' });
    assert.equal(mgr.resolveEffectiveWaterTier({ tierRank: 3 }), 'simple_water');
    assert.equal(mgr.resolveEffectiveWaterTier({ tierRank: 1 }), 'complex_water');
});

test('Wave 11B.2: Specialized shaders (Water, Shield, Planet, Beams, Particles, Outline) & Post-FX', () => {
    const materials = [
        createSimpleWaterMaterial(),
        createComplexWaterMaterial(),
        createWormholeShieldMaterial({ overdrive: 0.5 }),
        createPlanetarySurfaceMaterial({ cryoSheen: 0.6 }),
        createEnergyBeamMaterial({ pulse: 1.2 }),
        createSoftParticleMaterial({ kind: 'sparks' }),
        createSelectionOutlineMaterial({ thickness: 1.05 })
    ];
    for (const m of materials) {
        assert.ok(m.isShaderMaterial);
        assert.ok(typeof m.userData.wgslSource === 'string' && m.userData.wgslSource.length > 20);
    }

    assert.ok(VOXEL_BLUR_SHADER.fragmentShader.includes('uEdgeThreshold'));
    assert.ok(VIGNETTE_COLOR_GRADING_GAMMA_SHADER.fragmentShader.includes('uGamma'));
    assert.ok(PIXEL_ART_UPSCALER_SHADER.fragmentShader.includes('sharpUv'));
    assert.ok(ETCHING_ENGRAVING_SHADER.fragmentShader.includes('uCrossHatchThreshold'));

    const etchingMat = createEtchingPortraitMaterial({ lineDensity: 60 });
    assert.ok(etchingMat.isShaderMaterial);
    assert.ok(etchingMat.userData.wgslSource.includes('fs_etching_engraving'));

    // Spectrally accurate cryo-alkane tholin haze (warm amber-ochre) & lightning spectra
    assert.ok(COLOR_GRADING_PRESETS.cryo_alkane_tholin.temperature > 0.2);
    assert.ok(COLOR_GRADING_PRESETS.methane_clear_cyan.temperature < -0.2);
    assert.ok(ATMOSPHERIC_LIGHTNING_SPECTRA.cryo_alkane_tholin.notes.includes('tholin'));
    for (const key of ['arcade_90s', 'sepia_archival', 'matrix_green', 'nightvision_p43', 'gaslight_horror']) {
        assert.ok(COLOR_GRADING_PRESETS[key], `Missing genre preset ${key}`);
    }
});

test('Wave 11B.3: InteractableVisualSystem, NodeBasedRenderEngine, GameSettingsStore & RenderGraphEditorUI', () => {
    const interactables = new InteractableVisualSystem();
    interactables.registerInteractable('console_1', {
        label: 'Nav Console',
        actionPrompt: 'Tune Mode',
        keybind: 'E',
        triggerRadius: 5,
        position: [1, 0, 0]
    });
    interactables.setHovered('console_1');
    const near = interactables.updateProximity([0, 0, 0], { client: { interactiveHudEnabled: true, tutorialPopupsEnabled: true, selectionOutlinesEnabled: true } }, 0.5);
    assert.equal(near.activePopups.length, 1);
    assert.equal(near.hoveredId, 'console_1');

    const disabled = interactables.updateProximity([0, 0, 0], { client: { interactiveHudEnabled: false, selectionOutlinesEnabled: false } }, 1.0);
    assert.equal(disabled.activePopups.length, 0);
    assert.equal(disabled.hoveredId, null);

    const store = new GameSettingsStore();
    assert.equal(store.getSettings().renderEngine.author.upscalerProfile, 'cel_shaded_sr');

    const engine = new NodeBasedRenderEngine({ scene: new THREE.Scene(), presetKey: 'preset_hybrid_brushstroke' });
    const editor = new RenderGraphEditorUI({ engine });
    editor.setUpscalerProfile('photoreal_taa_fsr');
    editor.setColorGradingPreset('high_fantasy_golden');
    editor.setVignetteMode('hybrid', { blurStrength: 0.6 });
    editor.setVoxelBlur(true, { radius: 2.0 });
    editor.setClientVideoSettings({ gamma: 1.15, interactiveHudEnabled: true });

    const out = editor.compileAndPreview();
    assert.equal(out.upscalerProfile, 'photoreal_taa_fsr');
    engine.dispose();
    interactables.dispose();
});
