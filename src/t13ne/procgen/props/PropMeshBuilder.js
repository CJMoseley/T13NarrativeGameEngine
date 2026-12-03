/**
 * @module Procgen/Props/PropMeshBuilder
 * @description Builds recognizable PS1/PS2 low-poly THREE.LOD meshes for every Descendant in PropCatalog,
 * styled by CultureProfile axes/motifs/materials, rendered via MaterialSkins (MeshLambertMaterial),
 * and level-scaled via LODPolicy (LOD0..LOD3).
 */

import * as THREE from 'three';
import { buildLOD } from '../lod/LODPolicy.js';
import { createMaterialSkin } from '../skin/MaterialSkins.js';
import { resolveCulturalPropSpec } from './PropCatalog.js';

function makeMaterials(propSpec, culture, texSize) {
    const seed = `${culture?.seed || 'default'}:${propSpec.id}`;
    const primary = createMaterialSkin({
        materialId: propSpec.materials.primary,
        formation: propSpec.incarna,
        culture,
        texSize,
        seed: `${seed}:p`
    });
    const secondary = createMaterialSkin({
        materialId: propSpec.materials.secondary,
        formation: propSpec.incarna,
        culture,
        texSize,
        seed: `${seed}:s`
    });
    const trim = createMaterialSkin({
        materialId: propSpec.materials.trim,
        formation: propSpec.incarna,
        culture,
        texSize: Math.max(8, Math.floor(texSize / 2)),
        seed: `${seed}:t`
    });
    return { primary, secondary, trim };
}

function addPart(group, geo, mat, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 } = {}) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    group.add(mesh);
    return mesh;
}

function buildPropAtLevel(spec, propSpec, culture, dims) {
    const group = new THREE.Group();
    const mats = makeMaterials(propSpec, culture, spec.texSize);
    const axes = propSpec.axes || {};
    const mass = 0.8 + (axes.massiveness ?? 0.5) * 0.45;
    const orn = axes.ornamentation ?? 0.5;
    const ang = axes.angularity ?? 0.5;
    const vert = 0.85 + (axes.verticality ?? 0.5) * 0.3;

    const w = dims.width * mass;
    const h = dims.height * vert;
    const d = dims.depth * mass;
    const id = propSpec.id;

    if (id === 'sword' || id === 'dagger') {
        const bladeSeg = ang > 0.6 ? 4 : spec.seg(6, 4);
        const bladeLen = h * 0.72;
        const gripLen = h * 0.22;
        addPart(group, new THREE.CylinderGeometry(w * 0.12, w * 0.28, bladeLen, bladeSeg), mats.primary, { y: gripLen + bladeLen * 0.5 });
        addPart(group, new THREE.BoxGeometry(w * (id === 'sword' ? 1.6 : 1.15), h * 0.04, d * 1.1), mats.trim, { y: gripLen });
        addPart(group, new THREE.CylinderGeometry(w * 0.16, w * 0.18, gripLen, spec.seg(6, 4)), mats.secondary, { y: gripLen * 0.5 });
        if (spec.keep(1) && orn > 0.3) {
            addPart(group, new THREE.OctahedronGeometry(w * 0.24, 0), mats.trim, { y: 0.03 });
        }
    } else if (id === 'spear') {
        const shaftH = h * 0.78;
        addPart(group, new THREE.CylinderGeometry(w * 0.16, w * 0.2, shaftH, spec.seg(6, 4)), mats.secondary, { y: shaftH * 0.5 });
        addPart(group, new THREE.ConeGeometry(w * 0.42, h * 0.24, 4), mats.primary, { y: shaftH + h * 0.12 });
        if (spec.keep(1)) {
            addPart(group, new THREE.CylinderGeometry(w * 0.26, w * 0.26, h * 0.04, spec.seg(6, 4)), mats.trim, { y: shaftH });
        }
    } else if (id === 'shield') {
        const seg = spec.seg(8, 4);
        addPart(group, new THREE.CylinderGeometry(w * 0.5, w * 0.46, d * 0.6, seg), mats.primary, { y: h * 0.5, rx: Math.PI / 2 });
        if (spec.keep(1)) {
            addPart(group, new THREE.SphereGeometry(w * 0.16, spec.seg(6, 4), 4), mats.trim, { y: h * 0.5, z: d * 0.35 });
        }
        if (spec.keep(0)) {
            addPart(group, new THREE.BoxGeometry(w * 0.12, h * 0.45, d * 0.4), mats.secondary, { y: h * 0.5, z: -d * 0.35 });
        }
    } else if (id === 'mail_shirt' || id === 'space_suit') {
        const torsoH = h * 0.55;
        addPart(group, new THREE.CylinderGeometry(w * 0.36, w * 0.32, torsoH, spec.seg(8, 4)), mats.primary, { y: h * 0.55 });
        addPart(group, new THREE.BoxGeometry(w * 0.95, h * 0.18, d * 0.65), mats.secondary, { y: h * 0.72 });
        if (id === 'space_suit') {
            addPart(group, new THREE.SphereGeometry(w * 0.24, spec.seg(8, 4), spec.seg(6, 3)), mats.secondary, { y: h * 0.92 });
            if (spec.keep(1)) {
                addPart(group, new THREE.BoxGeometry(w * 0.48, h * 0.28, d * 0.45), mats.trim, { y: h * 0.62, z: -d * 0.42 });
                addPart(group, new THREE.CylinderGeometry(w * 0.12, w * 0.12, h * 0.4, spec.seg(5, 3)), mats.primary, { x: -w * 0.16, y: h * 0.2 });
                addPart(group, new THREE.CylinderGeometry(w * 0.12, w * 0.12, h * 0.4, spec.seg(5, 3)), mats.primary, { x: w * 0.16, y: h * 0.2 });
            }
        } else if (spec.keep(1)) {
            addPart(group, new THREE.BoxGeometry(w * 0.72, h * 0.08, d * 0.72), mats.trim, { y: h * 0.32 });
        }
    } else if (id === 'helmet') {
        addPart(group, new THREE.SphereGeometry(w * 0.5, spec.seg(8, 4), spec.seg(6, 3)), mats.primary, { y: h * 0.55 });
        if (spec.keep(1)) {
            addPart(group, new THREE.BoxGeometry(w * 0.85, h * 0.28, d * 0.4), mats.secondary, { y: h * 0.42, z: d * 0.3 });
        }
        if (spec.keep(0) && orn > 0.45) {
            addPart(group, new THREE.BoxGeometry(w * 0.14, h * 0.32, d * 0.82), mats.trim, { y: h * 0.92 });
        }
    } else if (id === 'laser_gun' || id === 'pistol_9mm' || id === 'shotgun' || id === 'assault_rifle') {
        const bodyLen = d;
        addPart(group, new THREE.BoxGeometry(w, h * 0.42, bodyLen * 0.62), mats.primary, { y: h * 0.62, z: bodyLen * 0.06 });
        addPart(group, new THREE.CylinderGeometry(w * 0.26, w * 0.3, bodyLen * 0.55, spec.seg(6, 4)), mats.trim, { y: h * 0.68, z: bodyLen * 0.46, rx: Math.PI / 2 });
        addPart(group, new THREE.BoxGeometry(w * 0.75, h * 0.52, bodyLen * 0.16), mats.secondary, { y: h * 0.26, z: -bodyLen * 0.14, rx: 0.2 });
        if (spec.keep(1) && id !== 'pistol_9mm') {
            addPart(group, new THREE.BoxGeometry(w * 0.7, h * 0.32, bodyLen * 0.34), mats.secondary, { y: h * 0.56, z: -bodyLen * 0.36 });
        }
        if (spec.keep(0) && (id === 'laser_gun' || id === 'assault_rifle')) {
            addPart(group, new THREE.CylinderGeometry(w * 0.2, w * 0.2, bodyLen * 0.25, spec.seg(5, 3)), mats.secondary, { y: h * 0.92, z: 0.02, rx: Math.PI / 2 });
        }
    } else if (id === 'flashlight') {
        addPart(group, new THREE.CylinderGeometry(w * 0.45, w * 0.4, d * 0.75, spec.seg(8, 4)), mats.primary, { y: w * 0.5, rx: Math.PI / 2 });
        addPart(group, new THREE.CylinderGeometry(w * 0.62, w * 0.45, d * 0.28, spec.seg(8, 4)), mats.trim, { y: w * 0.5, z: d * 0.45, rx: Math.PI / 2 });
        if (spec.keep(1)) {
            addPart(group, new THREE.CylinderGeometry(w * 0.52, w * 0.52, 0.03, spec.seg(6, 4)), mats.secondary, { y: w * 0.5, z: d * 0.59, rx: Math.PI / 2 });
        }
    } else if (id === 'torch' || id === 'candle') {
        const stemH = h * (id === 'torch' ? 0.78 : 0.72);
        addPart(group, new THREE.CylinderGeometry(w * 0.34, w * 0.26, stemH, spec.seg(6, 4)), mats.primary, { y: stemH * 0.5 });
        if (spec.keep(1)) {
            addPart(group, new THREE.ConeGeometry(w * 0.45, h * 0.26, spec.seg(5, 3)), mats.secondary, { y: stemH + h * 0.13 });
        }
        if (spec.keep(0) && id === 'candle') {
            addPart(group, new THREE.CylinderGeometry(w * 0.75, w * 0.8, h * 0.08, spec.seg(6, 4)), mats.trim, { y: h * 0.04 });
        }
    } else if (id === 'lantern') {
        addPart(group, new THREE.CylinderGeometry(w * 0.42, w * 0.48, h * 0.14, spec.seg(6, 4)), mats.primary, { y: h * 0.07 });
        addPart(group, new THREE.CylinderGeometry(w * 0.36, w * 0.36, h * 0.56, spec.seg(6, 4)), mats.secondary, { y: h * 0.42 });
        addPart(group, new THREE.ConeGeometry(w * 0.5, h * 0.24, spec.seg(6, 4)), mats.trim, { y: h * 0.82 });
        if (spec.keep(1)) {
            addPart(group, new THREE.BoxGeometry(w * 0.08, h * 0.56, w * 0.08), mats.primary, { x: w * 0.36, y: h * 0.42 });
            addPart(group, new THREE.BoxGeometry(w * 0.08, h * 0.56, w * 0.08), mats.primary, { x: -w * 0.36, y: h * 0.42 });
        }
    } else if (id === 'console') {
        addPart(group, new THREE.BoxGeometry(w * 0.9, h * 0.68, d * 0.7), mats.primary, { y: h * 0.34 });
        addPart(group, new THREE.BoxGeometry(w * 0.78, h * 0.36, d * 0.16), mats.secondary, { y: h * 0.82, z: -d * 0.1, rx: -0.25 });
        if (spec.keep(1)) {
            addPart(group, new THREE.BoxGeometry(w * 0.72, h * 0.08, d * 0.28), mats.trim, { y: h * 0.69, z: d * 0.18 });
        }
    } else if (id === 'monolith') {
        addPart(group, new THREE.CylinderGeometry(w * 0.28, w * 0.48, h, 4), mats.primary, { y: h * 0.5, ry: Math.PI / 4 });
        if (spec.keep(1)) {
            addPart(group, new THREE.BoxGeometry(w * 0.52, h * 0.12, d * 0.52), mats.trim, { y: h * 0.78 });
        }
    } else if (id === 'relic') {
        addPart(group, new THREE.DodecahedronGeometry(Math.min(w, d) * 0.42, 0), mats.secondary, { y: h * 0.62 });
        addPart(group, new THREE.CylinderGeometry(w * 0.35, w * 0.48, h * 0.32, spec.seg(6, 4)), mats.primary, { y: h * 0.16 });
        if (spec.keep(1)) {
            addPart(group, new THREE.BoxGeometry(w * 0.58, h * 0.08, d * 0.58), mats.trim, { y: h * 0.36 });
        }
    } else {
        // crate & fallback container
        addPart(group, new THREE.BoxGeometry(w, h, d), mats.primary, { y: h * 0.5 });
        if (spec.keep(1)) {
            addPart(group, new THREE.BoxGeometry(w * 1.04, h * 0.12, d * 1.04), mats.trim, { y: h * 0.86 });
            addPart(group, new THREE.BoxGeometry(w * 1.04, h * 0.12, d * 1.04), mats.trim, { y: h * 0.14 });
        }
    }

    return group;
}

/**
 * Builds a 4-level THREE.LOD mesh for a catalog prop Descendant styled by a CultureProfile.
 * @returns {{ lod: THREE.LOD, spec: object }}
 */
export function buildCulturalPropLOD(propId, culture = null, options = {}) {
    const propSpec = resolveCulturalPropSpec(propId, culture, options);
    const dims = {
        width: Number(options.width ?? propSpec.definition.dimensions.width),
        height: Number(options.height ?? propSpec.definition.dimensions.height),
        depth: Number(options.depth ?? propSpec.definition.dimensions.depth)
    };
    const maxDim = Math.max(0.25, dims.width, dims.height, dims.depth);

    const lod = buildLOD(
        (levelSpec) => buildPropAtLevel(levelSpec, propSpec, culture, dims),
        {
            size: maxDim,
            levels: options.levels ?? 4,
            name: `prop-${propSpec.id}`
        }
    );

    lod.userData.propDescendant = {
        id: propSpec.id,
        name: propSpec.name,
        descendantType: propSpec.descendantType,
        incarna: propSpec.incarna,
        cultureId: propSpec.cultureId,
        materials: propSpec.materials,
        chi: propSpec.pricing.chi,
        currency: propSpec.pricing.currency,
        allowed: propSpec.allowed
    };

    return { lod, spec: propSpec };
}
