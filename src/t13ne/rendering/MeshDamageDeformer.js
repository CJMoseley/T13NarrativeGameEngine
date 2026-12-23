import * as THREE from 'three';

/**
 * @module Rendering/MeshDamageDeformer
 * @description Wave 11C: Deterministic vertex-level impact denting, hull crumpling,
 * and heat-scorch vertex tinting for Wormhole Racers hulls, VTT buildings, and obstacles.
 */

export const DAMAGE_MATERIAL_PROFILES = Object.freeze({
    metal: Object.freeze({ malleability: 0.9, crinkle: 0.35, scorchSpread: 1.2 }),
    chitin: Object.freeze({ malleability: 0.55, crinkle: 0.85, scorchSpread: 0.8 }),
    stone: Object.freeze({ malleability: 0.4, crinkle: 1.0, scorchSpread: 0.9 }),
    crystal: Object.freeze({ malleability: 0.25, crinkle: 1.2, scorchSpread: 0.6 }),
    flesh: Object.freeze({ malleability: 1.1, crinkle: 0.2, scorchSpread: 1.0 })
});

let _damageWasm = null;

export function setDamageWasm(vfxWasm) {
    _damageWasm = vfxWasm || null;
}

export function getDamageWasm() {
    return _damageWasm;
}

export class MeshDamageDeformer {
    constructor() {
        this.restPositions = null;
        this.impactCount = 0;
        this.totalDisplacement = 0;
    }

    spawnFractureShards(impactPoint = [0, 0, 0], force = 4.0, materialClass = 'stone', shardCount = 16, seed = 1337) {
        const prof = DAMAGE_MATERIAL_PROFILES[materialClass] || DAMAGE_MATERIAL_PROFILES.stone;
        const brittleness = prof.crinkle || 0.8;
        if (_damageWasm && typeof _damageWasm.spawnVoronoiFracture === 'function') {
            const count = _damageWasm.spawnVoronoiFracture(seed, shardCount, impactPoint, force, brittleness);
            return { backend: 'wasm', count, view: _damageWasm.getFractureShardsView(count) };
        }
        return { backend: 'js', count: shardCount, view: null };
    }

    captureRestPose(geometry) {
        const pos = geometry?.getAttribute?.('position');
        if (!pos) return false;
        this.restPositions = new Float32Array(pos.array);
        this.impactCount = 0;
        this.totalDisplacement = 0;
        return true;
    }

    applyImpact(geometry, {
        impactPoint = [0, 0, 0],
        impactNormal = [0, 0, -1],
        radius = 1.5,
        depth = 0.35,
        materialClass = 'metal',
        scorch = 0.6
    } = {}) {
        const pos = geometry?.getAttribute?.('position');
        if (!pos) return { deformedVertices: 0, damageRatio: 0 };
        if (!this.restPositions) this.captureRestPose(geometry);

        const prof = DAMAGE_MATERIAL_PROFILES[materialClass] || DAMAGE_MATERIAL_PROFILES.metal;
        const rMax = Math.max(0.01, radius);
        const [ix, iy, iz] = impactPoint;
        const [nx, ny, nz] = impactNormal;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        const dxN = nx / nLen, dyN = ny / nLen, dzN = nz / nLen;

        let colorAttr = geometry.getAttribute('color');
        if (!colorAttr && scorch > 0) {
            const colors = new Float32Array(pos.count * 3);
            colors.fill(1.0);
            colorAttr = new THREE.BufferAttribute(colors, 3);
            geometry.setAttribute('color', colorAttr);
        }

        let deformedVertices = 0;
        for (let i = 0; i < pos.count; i++) {
            const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
            const dist = Math.hypot(vx - ix, vy - iy, vz - iz);
            if (dist <= rMax) {
                const falloff = 1.0 - dist / rMax;
                const weight = falloff * falloff * prof.malleability;
                const crinkle = Math.sin(i * 12.9898) * 0.1 * prof.crinkle * falloff;
                const disp = (depth * weight) + crinkle;
                pos.setXYZ(i, vx + dxN * disp, vy + dyN * disp, vz + dzN * disp);
                this.totalDisplacement += Math.abs(disp);
                deformedVertices++;

                if (colorAttr && scorch > 0) {
                    const s = Math.min(1, falloff * scorch * prof.scorchSpread);
                    colorAttr.setXYZ(
                        i,
                        Math.max(0.08, colorAttr.getX(i) * (1 - s * 0.7)),
                        Math.max(0.06, colorAttr.getY(i) * (1 - s * 0.85)),
                        Math.max(0.05, colorAttr.getZ(i) * (1 - s * 0.9))
                    );
                }
            }
        }
        pos.needsUpdate = true;
        if (colorAttr) colorAttr.needsUpdate = true;
        geometry.computeVertexNormals?.();
        this.impactCount++;
        return { deformedVertices, damageRatio: this.getDamageRatio() };
    }

    getDamageRatio() {
        if (!this.restPositions || this.restPositions.length === 0) return 0;
        return Math.min(1.0, this.totalDisplacement / (this.restPositions.length / 3));
    }

    reset(geometry) {
        if (!this.restPositions || !geometry) return false;
        const pos = geometry.getAttribute('position');
        if (!pos || pos.array.length !== this.restPositions.length) return false;
        pos.array.set(this.restPositions);
        pos.needsUpdate = true;
        const colorAttr = geometry.getAttribute('color');
        if (colorAttr) {
            colorAttr.array.fill(1.0);
            colorAttr.needsUpdate = true;
        }
        geometry.computeVertexNormals?.();
        this.impactCount = 0;
        this.totalDisplacement = 0;
        return true;
    }
}

export default MeshDamageDeformer;
