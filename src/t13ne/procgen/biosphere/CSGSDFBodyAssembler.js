/**
 * @module Procgen/Biosphere/CSGSDFBodyAssembler
 * @description Wave 7: Maps TYPED_MORPHOLOGY_SOCKETS to parametric SDF primitives
 * with smooth polynomial smin (molluscs/amorphous) and crisp chamfer booleans
 * (arthropods/diamondoid), preserving joint frames, hinge axes, muscle tags,
 * skinning weights, and offline FEM stiffness scalars.
 */

import { TYPED_MORPHOLOGY_SOCKETS, snapSocketToSubGrid } from './AdaptiveRadiationCompiler.js';

/**
 * Polynomial smooth minimum for organic/mollusc/amorphous blending.
 */
export function smin(a, b, k = 0.15) {
    if (k <= 0) return Math.min(a, b);
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
}

/**
 * Crisp chamfer boolean union for arthropod/diamondoid joints.
 */
export function chamferUnion(a, b, r = 0.04) {
    return Math.min(Math.min(a, b), (a - r + b) * Math.SQRT1_2);
}

export const SOCKET_SDF_PRIMITIVES = Object.freeze({
    LOCOMOTION_FOOT: { primitive: 'capsule', radii: [0.12, 0.28], defaultStiffness: 0.72, muscleTag: 'pedal_flexor' },
    LOCOMOTION_HYDROSTATIC_FOOT: { primitive: 'ellipsoid', radii: [0.22, 0.10, 0.26], defaultStiffness: 0.25, muscleTag: 'hydrostatic_ring' },
    LOCOMOTION_FIN: { primitive: 'ellipsoid', radii: [0.04, 0.24, 0.34], defaultStiffness: 0.45, muscleTag: 'pectoral_abductor' },
    LOCOMOTION_WING: { primitive: 'ellipsoid', radii: [0.55, 0.03, 0.22], defaultStiffness: 0.60, muscleTag: 'alar_depressor' },
    LOCOMOTION_ELECTROSTATIC_PAD: { primitive: 'roundedBox', radii: [0.16, 0.05, 0.16], defaultStiffness: 0.50, muscleTag: 'adhesion_pad' },
    LOCOMOTION_PIEZO_FIN: { primitive: 'ellipsoid', radii: [0.05, 0.20, 0.30], defaultStiffness: 0.68, muscleTag: 'piezo_oscillator' },
    MANIPULATOR_HAND: { primitive: 'capsule', radii: [0.08, 0.22], defaultStiffness: 0.70, muscleTag: 'digital_flexor' },
    MANIPULATOR_TONGUE: { primitive: 'capsule', radii: [0.05, 0.38], defaultStiffness: 0.22, muscleTag: 'lingual_retractor' },
    MANIPULATOR_TENTACLE: { primitive: 'capsule', radii: [0.07, 0.48], defaultStiffness: 0.18, muscleTag: 'hydrostatic_longitudinal' },
    ORIFICE_BEAK: { primitive: 'cone', radii: [0.11, 0.24], defaultStiffness: 0.92, muscleTag: 'mandibular_adductor' },
    ORIFICE_MANDIBLE: { primitive: 'roundedBox', radii: [0.12, 0.07, 0.18], defaultStiffness: 0.95, muscleTag: 'cheliceral_closer' },
    LEVER_TUSK: { primitive: 'cone', radii: [0.09, 0.42], defaultStiffness: 0.96, muscleTag: 'cervical_elevator' },
    SENSORY_BRAIN: { primitive: 'ellipsoid', radii: [0.22, 0.18, 0.24], defaultStiffness: 0.35, muscleTag: 'cranial_stabilizer' },
    SENSORY_EM_ANTENNA: { primitive: 'capsule', radii: [0.02, 0.36], defaultStiffness: 0.65, muscleTag: 'scapal_rotator' },
    RESPIRATORY_GILL_EXT: { primitive: 'ellipsoid', radii: [0.14, 0.18, 0.08], defaultStiffness: 0.20, muscleTag: 'branchial_flutter' },
    RESPIRATORY_LUNG_INT: { primitive: 'ellipsoid', radii: [0.24, 0.20, 0.22], defaultStiffness: 0.28, muscleTag: 'diaphragm_pump' },
    RESPIRATORY_TRACHEAL: { primitive: 'capsule', radii: [0.04, 0.26], defaultStiffness: 0.58, muscleTag: 'spiracular_valve' },
    CONTAINMENT_PRESSURE_DOME: { primitive: 'dome', radii: [0.32, 0.24, 0.32], defaultStiffness: 0.90, muscleTag: 'carapace_seal' },
    COUNTERBALANCE_TAIL: { primitive: 'capsule', radii: [0.09, 0.56], defaultStiffness: 0.52, muscleTag: 'caudal_extensor' }
});

function evalPrimitiveSDF(prim, p, center) {
    const dx = p[0] - center[0];
    const dy = p[1] - center[1];
    const dz = p[2] - center[2];
    const [rx, ry = rx, rz = rx] = prim.radii;

    if (prim.primitive === 'capsule') {
        const halfH = Math.max(0.01, (ry - rx) * 0.5);
        const py = Math.max(-halfH, Math.min(halfH, dy));
        return Math.hypot(dx, dy - py, dz) - rx;
    }
    if (prim.primitive === 'roundedBox') {
        const qx = Math.abs(dx) - rx;
        const qy = Math.abs(dy) - ry;
        const qz = Math.abs(dz) - rz;
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - 0.02;
    }
    if (prim.primitive === 'dome') {
        const sphere = Math.hypot(dx / rx, dy / ry, dz / rz) - 1.0;
        return Math.max(sphere * Math.min(rx, ry, rz), -dy);
    }
    // ellipsoid / cone fallback
    return (Math.hypot(dx / rx, dy / ry, dz / rz) - 1.0) * Math.min(rx, ry, rz);
}

/**
 * Assemble a CSG/SDF body from typed morphology sockets.
 * @param {object} [spec]
 */
export function assembleCSGSDFBody(spec = {}) {
    const clade = String(spec.clade ?? 'vertebrate').toLowerCase();
    const isSmooth = clade.includes('mollusc') || clade.includes('amorphous') || clade.includes('cephalopod');
    const isCrisp = clade.includes('arthropod') || clade.includes('diamondoid') || clade.includes('insect');
    const blendMode = isSmooth ? 'smin' : (isCrisp ? 'chamfer' : 'smin');
    const blendParam = isSmooth ? (spec.smoothK ?? 0.14) : (isCrisp ? (spec.chamferR ?? 0.04) : 0.08);
    const voxelScale = spec.voxelScale ?? 0.05;

    const requestedSockets = Array.isArray(spec.sockets) && spec.sockets.length > 0
        ? spec.sockets
        : [{ type: 'SENSORY_BRAIN', position: [0, 0.5, 0] }, { type: 'LOCOMOTION_FOOT', position: [0.2, 0, 0] }];

    const parts = requestedSockets.map((entry, idx) => {
        const socketType = TYPED_MORPHOLOGY_SOCKETS.includes(entry.type) ? entry.type : 'SENSORY_BRAIN';
        const prim = SOCKET_SDF_PRIMITIVES[socketType];
        const position = snapSocketToSubGrid(entry.position ?? [0, 0, 0], voxelScale);

        return {
            index: idx,
            socketType,
            primitive: prim.primitive,
            radii: prim.radii,
            position,
            frame: entry.frame ?? { origin: position, up: [0, 1, 0], forward: [0, 0, 1] },
            hingeAxis: entry.hingeAxis ?? [1, 0, 0],
            muscleTag: entry.muscleTag ?? prim.muscleTag,
            skinningWeights: entry.skinningWeights ?? { [socketType]: 1.0 },
            femStiffness: entry.femStiffness ?? prim.defaultStiffness
        };
    });

    const evaluateSDF = (x, y, z) => {
        if (parts.length === 0) return 1.0;
        let d = evalPrimitiveSDF(parts[0], [x, y, z], parts[0].position);
        for (let i = 1; i < parts.length; i++) {
            const next = evalPrimitiveSDF(parts[i], [x, y, z], parts[i].position);
            d = blendMode === 'chamfer' ? chamferUnion(d, next, blendParam) : smin(d, next, blendParam);
        }
        return d;
    };

    return {
        clade,
        blendMode,
        blendParam,
        voxelScale,
        parts,
        evaluateSDF
    };
}

export default {
    smin,
    chamferUnion,
    SOCKET_SDF_PRIMITIVES,
    assembleCSGSDFBody
};
