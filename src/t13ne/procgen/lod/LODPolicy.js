/**
 * @module Procgen/LOD/LODPolicy
 * @description Shared Level-of-Detail policy for every procedural generator (props, buildings, flora, ships).
 *
 * A builder is `(spec) => THREE.Object3D` where `spec = { level, seg, texSize, keep }`:
 *   - `seg(base)`  scales a segment count down per level (never below 3),
 *   - `texSize`    is the skin texture edge length for the level,
 *   - `keep(maxLevel)` is true when a detail part that survives up to `maxLevel` belongs in this level.
 * buildLOD() runs the builder once per level and wraps the results in a THREE.LOD, so generation and rendering
 * share one definition of what each level contains.
 */

import * as THREE from 'three';

export const LOD_LEVELS = Object.freeze([
    Object.freeze({ level: 0, name: 'hero', distanceScale: 0, segDivisor: 1, texSize: 64 }),
    Object.freeze({ level: 1, name: 'near', distanceScale: 12, segDivisor: 2, texSize: 32 }),
    Object.freeze({ level: 2, name: 'mid', distanceScale: 40, segDivisor: 4, texSize: 16 }),
    Object.freeze({ level: 3, name: 'far', distanceScale: 120, segDivisor: 8, texSize: 8 })
]);

export const MAX_LOD = LOD_LEVELS.length - 1;

export function createLevelSpec(level) {
    const info = LOD_LEVELS[Math.min(MAX_LOD, Math.max(0, level | 0))];
    return {
        level: info.level,
        name: info.name,
        texSize: info.texSize,
        seg: (base, min = 3) => Math.max(min, Math.round(base / info.segDivisor)),
        keep: (maxLevel) => info.level <= maxLevel
    };
}

/** Counts triangles in an Object3D tree (indexed or non-indexed geometry). */
export function countTriangles(object) {
    let total = 0;
    object.traverse(child => {
        const geometry = child.geometry;
        if (!geometry) return;
        const count = geometry.index ? geometry.index.count : geometry.attributes.position?.count || 0;
        total += Math.floor(count / 3);
    });
    return total;
}

/**
 * Builds a THREE.LOD from a per-level builder.
 * @param {(spec: object) => THREE.Object3D} builder
 * @param {object} [options]
 * @param {number} [options.size=1] Object size in metres; switch distances scale with it
 * @param {number} [options.levels=4] How many levels to build (1..4)
 * @param {string} [options.name]
 */
export function buildLOD(builder, { size = 1, levels = LOD_LEVELS.length, name = 'lod' } = {}) {
    const lod = new THREE.LOD();
    lod.name = name;
    const count = Math.min(LOD_LEVELS.length, Math.max(1, levels));
    const triangles = [];
    for (let level = 0; level < count; level++) {
        const object = builder(createLevelSpec(level));
        object.name = `${name}-lod${level}`;
        triangles.push(countTriangles(object));
        lod.addLevel(object, LOD_LEVELS[level].distanceScale * Math.max(0.25, size));
    }
    lod.userData.lod = { levels: count, triangles, size };
    return lod;
}

/** Returns the level object at index (0 = most detailed) from a THREE.LOD or a plain object. */
export function getLevelObject(lod, level = 0) {
    return lod.levels ? lod.levels[Math.min(level, lod.levels.length - 1)].object : lod;
}

export function disposeObject(object) {
    object.traverse(child => {
        child.geometry?.dispose?.();
        const materials = child.material ? [].concat(child.material) : [];
        for (const material of materials) material.dispose?.();
    });
}
