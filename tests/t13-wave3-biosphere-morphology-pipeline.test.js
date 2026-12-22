import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
    EXOTIC_BIOSPHERE_REGIMES,
    evaluateBiosphereCompatibility,
    enforceFourTierSystemBiosphereGuarantee,
    assignPaleoRelicBiosphere
} from '../src/t13ne/procgen/biosphere/BiosphereSimulation.js';
import {
    TYPED_MORPHOLOGY_SOCKETS,
    snapSocketToSubGrid,
    extractLeaNicheDeck,
    evaluateOfflineFEM,
    runAdaptiveRadiation
} from '../src/t13ne/procgen/biosphere/AdaptiveRadiationCompiler.js';
import {
    DIMORPHISM_CHANNELS,
    computeMidpointCorrective,
    decomposeDimorphismChannels,
    synchronizeDimorphicSkeletonAndIBMs
} from '../src/t13ne/procgen/avatar/ProceduralDimorphism.js';
import { AvatarEngine } from '../src/t13ne/procgen/avatar/AvatarEngine.js';
import { BODY_PLANS } from '../src/t13ne/procgen/avatar/BodyPlanSchema.js';
import {
    PipelineGraphCompiler,
    DEFAULT_PIPELINE_MANIFEST,
    TopologicalCycleError,
    ZodValidationError,
    deserializeBinaryConfig
} from '../src/t13ne/procgen/uhpp/PipelineGraphCompiler.js';
import { simulateUniversalPlanet } from '../src/t13ne/procgen/planet/UniversalPlanetaryModel.js';

test('Wave 3.1: All 8 exotic biosphere regimes & 4-tier system biosphere guarantee', () => {
    assert.equal(Object.keys(EXOTIC_BIOSPHERE_REGIMES).length, 8);
    assert.ok(EXOTIC_BIOSPHERE_REGIMES.mineralized_ice_pressure_shells);
    assert.ok(EXOTIC_BIOSPHERE_REGIMES.diamond_shell_electrostatic);
    assert.ok(EXOTIC_BIOSPHERE_REGIMES.piezoelectric_superconducting_ring);

    const ringPlanet = simulateUniversalPlanet({ seed: 'ring-life', isRing: true, meanTempK: 90, surfacePressureAtm: 0 });
    const compat = evaluateBiosphereCompatibility(ringPlanet.requirementVector);
    assert.ok(compat.compatibleRegimes.some(r => r.id === 'piezoelectric_superconducting_ring'));

    const sterileBodies = [
        { name: 'RingA', biosphere: 'None', requirementVector: ringPlanet.requirementVector }
    ];
    const guarantee = enforceFourTierSystemBiosphereGuarantee(sterileBodies, 'sys-ring');
    assert.equal(guarantee.guaranteed, true);
    assert.equal(guarantee.tierUsed, 2);
    assert.equal(sterileBodies[0].biosphereRegime, 'piezoelectric_superconducting_ring');

    const relicBody = assignPaleoRelicBiosphere({ name: 'DeadRock' });
    assert.equal(relicBody.biosphereTier, 4);
});

test('Wave 3.2: T13 Lea/Bulmas Adaptive Radiation, sub-grid sockets & Offline FEM Veto', () => {
    const deck = extractLeaNicheDeck('lea-seed-1');
    assert.ok(deck.length > 0);
    assert.ok(TYPED_MORPHOLOGY_SOCKETS.includes('LOCOMOTION_HYDROSTATIC_FOOT'));
    assert.deepEqual(snapSocketToSubGrid([0.13, 0.24, -0.07], 0.05), [0.15, 0.25, -0.05]);

    const highG = simulateUniversalPlanet({ seed: 'high-g', typeHint: 'Terrestrial', surfaceGravityG: 3.2, surfacePressureAtm: 1.5 });
    const rad = runAdaptiveRadiation({ requirementVector: highG.requirementVector, seed: 'rad-high-g', initialCladeCount: 6 });
    assert.ok(rad.clades.length >= 2);
    assert.ok(rad.clades.every(c => c.femResult.passed));
    assert.ok(rad.femVetoesTriggered >= 0);

    const weakCandidate = { lineage: 'bipedal_theropod_humanoid', scaleMultiplier: 2.0, limbThicknessMultiplier: 0.5, sockets: [] };
    const femFail = evaluateOfflineFEM(weakCandidate, highG.requirementVector);
    assert.equal(femFail.passed, false);
    assert.ok(femFail.vetoReasons.length >= 1);
});

test('Wave 3.3: Procedural Dimorphism g in [-1, 1], midpoint corrective & IBM recalculation', () => {
    assert.equal(DIMORPHISM_CHANNELS.length, 5);
    assert.equal(computeMidpointCorrective(0), 1);
    assert.equal(computeMidpointCorrective(1), 0);
    assert.equal(computeMidpointCorrective(-1), 0);

    const decomp = decomposeDimorphismChannels(0.6, 'char-1');
    assert.equal(decomp.g, 0.6);
    assert.ok(Object.keys(decomp.channels).length === 5);

    const engine = new AvatarEngine();
    const mesh = engine.generateProceduralAvatar(BODY_PLANS.HUMANOID, { dimorphism: 0.8, dimorphismSeed: 'ava-1' });
    assert.equal(mesh.material.userData.uDimorphism, 0.8);
    assert.equal(mesh.userData.dimorphismState.boneInversesSynchronized, true);

    // Verify IBM_i * bone_i.matrixWorld ≈ Identity
    const syncRes = synchronizeDimorphicSkeletonAndIBMs(mesh, -0.75, 'ava-1');
    assert.equal(syncRes.g, -0.75);
    const prod = new THREE.Matrix4().multiplyMatrices(mesh.skeleton.bones[0].matrixWorld, mesh.skeleton.boneInverses[0]);
    const id = new THREE.Matrix4().identity();
    for (let i = 0; i < 16; i++) {
        assert.ok(Math.abs(prod.elements[i] - id.elements[i]) < 1e-4);
    }
});

test('Wave 3.4: PipelineGraphCompiler validates all 6 presets, rejects cycles & handles fallbacks', () => {
    const compiler = new PipelineGraphCompiler();
    const presetKeys = Object.keys(DEFAULT_PIPELINE_MANIFEST.presets);
    assert.equal(presetKeys.length, 6);

    for (const key of presetKeys) {
        const bin = compiler.compileAndValidate(DEFAULT_PIPELINE_MANIFEST, key);
        assert.equal(bin.length, 512);
        const decoded = deserializeBinaryConfig(bin);
        assert.equal(decoded.checksumValid, true);
    }

    assert.throws(() => compiler.compileAndValidate({ presets: { bad: { description: 123 } } }, 'bad'), ZodValidationError);

    const cyclicManifest = structuredClone(DEFAULT_PIPELINE_MANIFEST);
    cyclicManifest.presets.preset_crisp_voxel.node_bindings.node_3_voxel_sculpting.in_slot_mesh_vbo = 3;
    assert.throws(() => compiler.compileAndValidate(cyclicManifest, 'preset_crisp_voxel'), TopologicalCycleError);

    const fallbackPlan = compiler.compileExecutionPlan(DEFAULT_PIPELINE_MANIFEST, 'preset_volumetric_point_cloud', {
        availableShaders: ['FORWARD_SINGLE_PASS'],
        ssboAllocationFailed: true
    });
    assert.ok(fallbackPlan.warnings.length >= 2);
    assert.ok(fallbackPlan.effectiveResolutionScale <= 0.5);
});
