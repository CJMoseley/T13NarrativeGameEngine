/**
 * @module Avatar/ProceduralDimorphism
 * @description Part 2 (§4.A & §7.B): Procedural Dimorphism & Inverse Bind Synchronization.
 * Decomposes macro driver g ∈ [-1, 1] (-1 masculine, 0 neutral, +1 feminine) into 5 orthogonal
 * sub-channels with seeded jitter η(seed), midpoint corrective shapes c_mid(g) = max(0, 1 - |g|),
 * rest-pose joint updates j_rest(g, seed), and IBM recalculation (IBM = worldBindMatrix^-1).
 */

import * as THREE from 'three';
import { hashSeed, mulberry32 } from './avatarRandom.js';

export const DIMORPHISM_CHANNELS = Object.freeze([
    'skel_ratio',
    'torso_volume',
    'limb_mass',
    'craniofacial',
    'larynx_neck'
]);

export function clampDimorphism(g) {
    return Math.max(-1, Math.min(1, Number.isFinite(Number(g)) ? Number(g) : 0));
}

/**
 * Midpoint corrective shape weight c_mid(g) = max(0, 1 - |g|)
 * preserving ribcage, jaw, and pelvic volume at intermediate g.
 */
export function computeMidpointCorrective(g) {
    return Number(Math.max(0, 1 - Math.abs(clampDimorphism(g))).toFixed(6));
}

/**
 * Decomposes g ∈ [-1, 1] into 5 orthogonal sub-channels modulated by seeded per-character jitter η(seed).
 */
export function decomposeDimorphismChannels(g = 0, seed = 'dimorph', options = {}) {
    const clampedG = clampDimorphism(g);
    const rand = mulberry32(hashSeed(`dimorph:${String(seed)}`));
    const disableJitter = Boolean(options.disableJitter);

    const jitter = {};
    const channels = {};
    for (const ch of DIMORPHISM_CHANNELS) {
        const eta = disableJitter ? 0 : (rand() * 2 - 1) * 0.12;
        jitter[ch] = Number(eta.toFixed(5));
        channels[ch] = Number(clampDimorphism(clampedG + eta).toFixed(5));
    }

    return {
        g: clampedG,
        midpointCorrective: computeMidpointCorrective(clampedG),
        channels,
        jitter
    };
}

/**
 * Disjoint bone-offset deltas per orthogonal sub-channel.
 * Positive g shifts toward feminine proportions; negative g toward masculine proportions.
 */
export const CHANNEL_BONE_DELTAS = Object.freeze({
    skel_ratio: Object.freeze({
        arm_l: [-0.025, 0.0, 0.0],   // +g narrows shoulders (less negative X), -g widens
        arm_r: [0.025, 0.0, 0.0],
        leg_l: [0.015, 0.0, 0.0],    // +g slightly widens pelvis
        leg_r: [-0.015, 0.0, 0.0]
    }),
    torso_volume: Object.freeze({
        spine: [0.0, -0.01, 0.0],
        hips: [0.0, 0.008, 0.0]
    }),
    limb_mass: Object.freeze({}),
    craniofacial: Object.freeze({
        head: [0.0, -0.005, 0.0]
    }),
    larynx_neck: Object.freeze({
        neck: [0.0, 0.006, 0.0]
    })
});

/**
 * Evaluates j_rest(g, seed) = j_0 + sum_k w_k(g, seed) * Delta_j_k.
 */
export function computeDimorphicRestJoints(baseJoints, g = 0, seed = 'dimorph', options = {}) {
    const decomp = decomposeDimorphismChannels(g, seed, options);
    const out = {};

    for (const [boneId, j0] of Object.entries(baseJoints || {})) {
        let dx = 0, dy = 0, dz = 0;
        for (const ch of DIMORPHISM_CHANNELS) {
            const delta = CHANNEL_BONE_DELTAS[ch]?.[boneId];
            if (!delta) continue;
            const w = decomp.channels[ch];
            // Note: arm_l neutral X is negative, so -w * (-0.025) moves inward for +g (feminine) and outward for -g (masculine)
            const sign = (ch === 'skel_ratio' && (boneId === 'arm_l' || boneId === 'arm_r' || boneId === 'leg_l' || boneId === 'leg_r')) ? -1 : 1;
            dx += sign * w * delta[0];
            dy += w * delta[1];
            dz += w * delta[2];
        }
        out[boneId] = [
            Number((j0[0] + dx).toFixed(5)),
            Number((j0[1] + dy).toFixed(5)),
            Number((j0[2] + dz).toFixed(5))
        ];
    }
    return { joints: out, decomposition: decomp };
}

/**
 * Synchronizes rest-pose bone positions j_rest(g, seed) and recalculates Inverse Bind Matrices
 * (IBM = worldBindMatrix^-1) prior to skinning execution to eliminate joint pinching and foot sliding.
 */
export function synchronizeDimorphicSkeletonAndIBMs(target, g = 0, seed = 'dimorph', options = {}) {
    const mesh = target?.isSkinnedMesh ? target : target?.mesh || null;
    const skeleton = target?.skeleton || mesh?.skeleton || null;
    if (!skeleton || !Array.isArray(skeleton.bones) || skeleton.bones.length === 0) {
        return { g: clampDimorphism(g), updatedBones: 0, boneInversesSynchronized: false };
    }

    const decomp = decomposeDimorphismChannels(g, seed, options);
    const baseJoints = {};

    for (const bone of skeleton.bones) {
        if (!bone.userData.neutralRestPos) {
            bone.userData.neutralRestPos = [bone.position.x, bone.position.y, bone.position.z];
        }
        baseJoints[bone.name] = bone.userData.neutralRestPos;
    }

    const { joints } = computeDimorphicRestJoints(baseJoints, decomp.g, seed, options);
    let updatedBones = 0;

    for (const bone of skeleton.bones) {
        const nextPos = joints[bone.name];
        if (nextPos) {
            bone.position.set(nextPos[0], nextPos[1], nextPos[2]);
            updatedBones++;
        }
    }

    const rootBone = target?.rootBone || skeleton.bones[0];
    if (mesh) {
        mesh.updateMatrixWorld(true);
    } else if (rootBone) {
        rootBone.updateMatrixWorld(true);
    }

    // Recalculate Inverse Bind Matrices: IBM_i = (bone_i.matrixWorld)^-1
    if (typeof skeleton.calculateInverses === 'function') {
        skeleton.calculateInverses();
    } else {
        skeleton.boneInverses = skeleton.bones.map(b => new THREE.Matrix4().copy(b.matrixWorld).invert());
    }

    if (mesh && typeof mesh.bind === 'function') {
        mesh.bindMatrix.copy(mesh.matrixWorld);
        mesh.bindMatrixInverse.copy(mesh.bindMatrix).invert();
    }

    return {
        g: decomp.g,
        midpointCorrective: decomp.midpointCorrective,
        channels: decomp.channels,
        updatedBones,
        boneInversesSynchronized: true
    };
}

/**
 * Applies scalar uniform uDimorphism (g ∈ [-1, 1]) to surface material contracts.
 */
export function applyDimorphismMaterialUniforms(material, g = 0) {
    if (!material) return null;
    const clampedG = clampDimorphism(g);
    material.userData = material.userData || {};
    material.userData.uDimorphism = clampedG;
    if (material.uniforms) {
        material.uniforms.uDimorphism = { value: clampedG };
    }
    return clampedG;
}

export default {
    DIMORPHISM_CHANNELS,
    CHANNEL_BONE_DELTAS,
    clampDimorphism,
    computeMidpointCorrective,
    decomposeDimorphismChannels,
    computeDimorphicRestJoints,
    synchronizeDimorphicSkeletonAndIBMs,
    applyDimorphismMaterialUniforms
};
