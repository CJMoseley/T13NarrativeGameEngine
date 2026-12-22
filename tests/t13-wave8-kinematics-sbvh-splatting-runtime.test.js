import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
    solveTwoBoneIK,
    solveFABRIK,
    computeBipedalCounterbalance,
    PBDSoftBodyCluster,
    LorentzVerletFieldSolver,
    ConcurrentAnimationScheduler
} from '../src/t13ne/procgen/animation/ConcurrentKinematicPhysicsEngine.js';
import { GaitSynthesizer } from '../src/t13ne/procgen/avatar/GaitSynthesizer.js';
import {
    partitionDeformableMesh,
    SkinAwareBVH,
    PainterlyGaussianSplatter,
    NeuralPoseManifoldSurrogate
} from '../src/t13ne/rendering/DeformableClusterSplatterEngine.js';
import {
    packTransformMatrix,
    packEntityPoseHeader,
    packSplatAttributeStructAligned,
    packSplatAttributeStructCompact,
    packDeformableClusterHeader,
    packMaterialUniformStruct,
    t13_node_initialize,
    t13_node_shutdown,
    t13_node_register_buffer,
    t13_node_dispatch_step,
    t13_compiler_create,
    t13_compiler_destroy,
    t13_compiler_instantiate_manifest
} from '../src/t13ne/procgen/uhpp/PipelineNodeRuntime.js';
import {
    DEFAULT_PIPELINE_MANIFEST,
    EXTENDED_PIPELINE_MANIFEST,
    ISOMETRIC_STRATEGY_PRESET
} from '../src/t13ne/procgen/uhpp/PipelineGraphCompiler.js';

test('Wave 8.1: ConcurrentKinematicPhysicsEngine & GaitSynthesizer', () => {
    const ik = solveTwoBoneIK([0, 2, 0], [0, 1, 0.2], [0, 0, 0], [0, 0.4, 0.6], [0, 1, 1]);
    assert.equal(ik.reached, true);
    assert.ok(Math.hypot(ik.endPos[0] - 0, ik.endPos[1] - 0.4, ik.endPos[2] - 0.6) < 1e-3);

    const fabrik = solveFABRIK(
        [[0, 2, 0], [0, 1.2, 0], [0, 0.5, 0], [0, 0, 0]],
        [0.4, -0.5, 0.3],
        { terrainHeightFn: (x, z) => 0.2 + 0.05 * x + 0.02 * z, footClearance: 0.03 }
    );
    assert.ok(fabrik.joints[3][1] >= 0.2);

    const balance = computeBipedalCounterbalance({
        comPos: [0.1, 1.1, 0.05],
        pelvisPos: [0, 0.9, 0],
        leftFootPos: [-0.15, 0, 0],
        rightFootPos: [0.15, 0, 0],
        tailPos: [0, 0.8, -0.9],
        tailMass: 12
    });
    assert.ok(balance.stabilityMargin > 0 && balance.stabilityMargin <= 1);
    assert.ok(balance.tailCounterbalanceTorque.some(v => Math.abs(v) > 0));

    const pbd = new PBDSoftBodyCluster(16);
    const pbdRes = pbd.step(0.016, {
        colliderFn: (pos) => pos[1] < -0.4 ? { collided: true, resolvedPos: [pos[0], -0.4, pos[2]] } : null
    });
    assert.equal(pbdRes.nodes.length, 16);
    assert.ok(pbdRes.volumeRatio > 0.5);

    const lorentz = new LorentzVerletFieldSolver(6, 0.2);
    const lRes = lorentz.step(0.016, 0.05, {
        charge: 1.5,
        bField: [0, 1, 0],
        thrusterConfig: { frequency: 4, dutyCycle: 0.5, thrust: 3.0 }
    });
    assert.equal(lRes.nodes.length, 6);
    assert.ok(lRes.pulseThrust > 0);

    const scheduler = new ConcurrentAnimationScheduler();
    assert.equal(scheduler.classifyTier(10), 'NEAR');
    assert.equal(scheduler.classifyTier(60), 'MID');
    assert.equal(scheduler.classifyTier(200), 'FAR');

    const bones = ['leg_0l', 'leg_0r', 'tail_0'].map(name => {
        const b = new THREE.Bone();
        b.name = name;
        return b;
    });
    const synth = new GaitSynthesizer({ skeleton: { bones } });
    for (const type of ['quadruped', 'theropod', 'hopper']) {
        synth.applyGait(type, new THREE.Vector3(1, 0, 0), 0.5);
    }
    const footIK = synth.applyFootIK([{ joints: [[0, 2, 0], [0, 1, 0], [0, 0, 0]], targetPos: [0, 0.2, 0.5] }]);
    assert.equal(footIK.length, 1);
});

test('Wave 8.2: DeformableClusterSplatterEngine (sBVH, Splatter, Neural Surrogate)', () => {
    const tris = Array.from({ length: 300 }, (_, i) => [i, i + 1, i + 2]);
    const affinities = tris.map((_, i) => (i < 150 ? 0 : 1));
    const clusters = partitionDeformableMesh(tris, affinities);
    assert.equal(clusters.length, 2);
    assert.equal(clusters[0].header.length, 64);

    const sbvh = new SkinAwareBVH(clusters);
    sbvh.updateBoneOBBs([{ position: [0, 1, 0], scale: [1, 1, 1] }, { position: [2, 1, 0], scale: [1, 1, 1] }]);
    const cut = sbvh.selectCut([0, 1, 5], Math.PI / 3, 1080, 1.5);
    assert.equal(cut.length, 2);

    const ident = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const skinned = sbvh.skinVertices([[1, 2, 3]], [[{ bone: 0, weight: 1 }]], [ident], 'DQS');
    assert.deepEqual(skinned[0], [1, 2, 3]);

    const splatter = new PainterlyGaussianSplatter();
    const splats = splatter.generateBrushstrokeSplats([{ position: [0, 0, 0], curvature: 0.5 }]);
    assert.equal(splats.length, 1);
    const lods = splatter.evaluateLODTransition([{ clusterId: 0, center: [0, 0, 100] }], [0, 0, 0], 80);
    assert.equal(lods[0].mode, 'FAR_LOD_POINT_CLOUD');

    const surrogate = new NeuralPoseManifoldSurrogate();
    const pred = surrogate.predict([0.1, -0.2, 0.3, 0.0, 0.5, -0.1]);
    assert.ok(Number.isFinite(pred.sdfDisplacement) && Number.isFinite(pred.muscleJiggle));
});

test('Wave 8.3: PipelineNodeRuntime C-ABI Codecs, 7-Node Kernels & Extended Manifest', () => {
    assert.equal(packTransformMatrix().length, 64);
    assert.equal(packEntityPoseHeader().length, 32);
    assert.equal(packSplatAttributeStructAligned().length, 64);
    assert.equal(packSplatAttributeStructCompact().length, 32);
    assert.equal(packDeformableClusterHeader().length, 64);
    assert.equal(packMaterialUniformStruct().length, 128);

    assert.equal(Object.keys(DEFAULT_PIPELINE_MANIFEST.presets).length, 6);
    assert.equal(Object.keys(EXTENDED_PIPELINE_MANIFEST.presets).length, 7);
    assert.ok(ISOMETRIC_STRATEGY_PRESET.active_nodes.includes(4));

    const handle = t13_compiler_create();
    const instance = t13_compiler_instantiate_manifest(handle, EXTENDED_PIPELINE_MANIFEST, 'isometric_strategy');
    const frameOut = instance.dispatchFrame(1);
    assert.equal(frameOut.length, 3);
    instance.destroy();

    const n5 = t13_node_initialize(5);
    t13_node_register_buffer(n5, 1, new Uint8Array(64));
    const step5 = t13_node_dispatch_step(n5, 2, { adapter: 'ZERO_COPY_PASSTHROUGH' });
    assert.equal(step5.node, 5);
    assert.equal(t13_node_shutdown(n5), true);
    assert.equal(t13_compiler_destroy(handle), true);
});
