import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
    COLOR_GRADING_PRESETS,
    ATMOSPHERIC_LIGHTNING_SPECTRA,
    FANTASY_MAGIC_PALETTES
} from '../src/t13ne/rendering/RenderEngineSettings.js';
import {
    ELEMENT_CHAIN_PROFILES,
    generateElementChainGeometry,
    createElementChainMesh
} from '../src/t13ne/rendering/ElementChainSystem.js';
import {
    FOUNTAIN_PRESETS,
    EXPLOSION_TIERS,
    createGlowHaloMaterial,
    createSpriteSheetFlipbookMaterial,
    VFXParticleFountain,
    VFXExplosionController
} from '../src/t13ne/rendering/VFXFountainAndExplosionSystem.js';
import {
    DAMAGE_MATERIAL_PROFILES,
    MeshDamageDeformer
} from '../src/t13ne/rendering/MeshDamageDeformer.js';

test('Wave 11C.1: Earth spectral grading presets & 8 T13 fantasy magic palettes', () => {
    assert.ok(COLOR_GRADING_PRESETS.earth);
    assert.ok(COLOR_GRADING_PRESETS.earth_daylight);
    assert.ok(COLOR_GRADING_PRESETS.earth_golden_hour.temperature > 0.2);
    assert.ok(COLOR_GRADING_PRESETS.earth_twilight.temperature < 0);
    assert.ok(ATMOSPHERIC_LIGHTNING_SPECTRA.earth.notes.includes('Earth'));

    const magicKeys = [
        'arcane_violet', 'wyrd_eldritch', 'phoenix_solar', 'fury_crimson',
        'miasma_necrotic', 'gossamer_frost', 'awe_celestial', 'key_runic_gold'
    ];
    for (const k of magicKeys) {
        assert.ok(FANTASY_MAGIC_PALETTES[k]?.coreHex, `Missing magic palette ${k}`);
    }
});

test('Wave 11C.2: ElementChainSystem produces deterministic branching lightning & flexible tubes', () => {
    assert.ok(Object.keys(ELEMENT_CHAIN_PROFILES).length >= 6);

    const a = generateElementChainGeometry({ profile: 'lightning_branch', start: [0, 0, 0], end: [0, 6, 0], seed: 99 });
    const b = generateElementChainGeometry({ profile: 'lightning_branch', start: [0, 0, 0], end: [0, 6, 0], seed: 99 });
    assert.equal(a.branchCount, 3);
    assert.deepEqual(Array.from(a.geometry.getAttribute('position').array), Array.from(b.geometry.getAttribute('position').array));

    const magicMesh = createElementChainMesh({ profile: 'magic_arc', magicPalette: 'wyrd_eldritch' });
    assert.equal(magicMesh.isMesh, true);
    assert.equal(magicMesh.userData.magicPalette, 'wyrd_eldritch');

    const earthBolt = createElementChainMesh({ profile: 'lightning_branch', atmosphere: 'earth' });
    assert.equal(earthBolt.userData.atmosphere, 'earth');
});

test('Wave 11C.3: VFXParticleFountain, Glow Halo & 3-Tier Explosion Controller', () => {
    assert.ok(Object.keys(FOUNTAIN_PRESETS).length >= 6);
    assert.deepEqual(EXPLOSION_TIERS, ['sprite_sheet_2d', 'hybrid_particles_glow', 'volumetric_splat_sim']);

    const glowMat = createGlowHaloMaterial({ color: 0xffd166 });
    assert.ok(glowMat.isShaderMaterial && glowMat.userData.wgslSource.includes('fs_glow_halo'));

    const flipMat = createSpriteSheetFlipbookMaterial({ cols: 4, rows: 4, fps: 24 });
    assert.equal(flipMat.uniforms.uTotalFrames.value, 16);

    const fountain = new VFXParticleFountain('spark_shower', { particleDensity: 0.5, seed: 123 });
    assert.equal(fountain.particles.length, Math.round(FOUNTAIN_PRESETS.spark_shower.count * 0.5));
    const frozen = fountain.step(0.016, { reducedMotion: true });
    assert.equal(frozen.frozen, true);
    const active = fountain.step(0.016, { reducedMotion: false });
    assert.equal(active.frozen, false);

    const exps = new VFXExplosionController();
    const e2d = exps.spawnExplosion({ tier: 'sprite_sheet_2d', duration: 1.0 });
    const eHyb = exps.spawnExplosion({ tier: 'hybrid_particles_glow', duration: 1.0 });
    const eVol = exps.spawnExplosion({ tier: 'volumetric_splat_sim', duration: 1.0 });
    assert.equal(e2d.splats, null);
    assert.ok(eHyb.fountain);
    assert.ok(Array.isArray(eVol.splats) && eVol.splats.length > 0);
    assert.equal(exps.step(0.5), 3);
    assert.ok(e2d.currentFrame >= 7);
    assert.equal(exps.step(0.6), 0);
});

test('Wave 11C.4: MeshDamageDeformer dents, scorches, tracks ratio & resets cleanly', () => {
    assert.ok(Object.keys(DAMAGE_MATERIAL_PROFILES).length >= 5);
    const geo = new THREE.BoxGeometry(2, 2, 2, 4, 4, 4);
    const deformer = new MeshDamageDeformer();
    deformer.captureRestPose(geo);
    const orig = new Float32Array(geo.getAttribute('position').array);

    const res = deformer.applyImpact(geo, {
        impactPoint: [1, 0, 0],
        impactNormal: [-1, 0, 0],
        radius: 1.2,
        depth: 0.4,
        materialClass: 'metal',
        scorch: 0.8
    });
    assert.ok(res.deformedVertices > 0);
    assert.ok(res.damageRatio > 0);
    assert.ok(geo.getAttribute('color'));

    deformer.reset(geo);
    assert.equal(deformer.getDamageRatio(), 0);
    assert.deepEqual(Array.from(geo.getAttribute('position').array), Array.from(orig));
});
