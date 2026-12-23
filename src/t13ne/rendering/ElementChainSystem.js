import * as THREE from 'three';
import { createEnergyBeamMaterial } from './ParticleAndBeamShaders.js';
import { ATMOSPHERIC_LIGHTNING_SPECTRA, FANTASY_MAGIC_PALETTES } from './RenderEngineSettings.js';

/**
 * @module Rendering/ElementChainSystem
 * @description Wave 11C: Universal superset for Wormhole-style flexible tubes,
 * Natural & Fantasy branching lightning, Energy Beams, Magic Arcs, Tethers, and Element Chains.
 * Deterministic (seeded LCG; zero Math.random()).
 */

export const ELEMENT_CHAIN_PROFILES = Object.freeze({
    lightning_branch: Object.freeze({ id: 'lightning_branch', segments: 24, jitter: 0.65, branches: 3, radius: 0.08, waveAmp: 0.0 }),
    magic_arc: Object.freeze({ id: 'magic_arc', segments: 32, jitter: 0.25, branches: 2, radius: 0.12, waveAmp: 0.35 }),
    energy_beam: Object.freeze({ id: 'energy_beam', segments: 16, jitter: 0.02, branches: 0, radius: 0.18, waveAmp: 0.05 }),
    ribbon: Object.freeze({ id: 'ribbon', segments: 24, jitter: 0.08, branches: 0, radius: 0.22, waveAmp: 0.2 }),
    flexible_tube: Object.freeze({ id: 'flexible_tube', segments: 32, jitter: 0.0, branches: 0, radius: 0.35, waveAmp: 0.25 }),
    chain_links: Object.freeze({ id: 'chain_links', segments: 20, jitter: 0.04, branches: 0, radius: 0.14, waveAmp: 0.08 })
});

let _elementChainWasm = null;

export function setElementChainWasm(vfxWasm) {
    _elementChainWasm = vfxWasm || null;
}

export function getElementChainWasm() {
    return _elementChainWasm;
}

function _makeRng(seed = 1337) {
    let s = (Number(seed) || 1337) >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

function _resolveColors(spec = {}) {
    if (spec.magicPalette && FANTASY_MAGIC_PALETTES[spec.magicPalette]) {
        const p = FANTASY_MAGIC_PALETTES[spec.magicPalette];
        return { coreColor: p.coreHex, edgeColor: p.glowHex, branchFactor: p.branchFactor };
    }
    if (spec.atmosphere && ATMOSPHERIC_LIGHTNING_SPECTRA[spec.atmosphere]) {
        const a = ATMOSPHERIC_LIGHTNING_SPECTRA[spec.atmosphere];
        return { coreColor: a.coreHex, edgeColor: a.scatteredHex, branchFactor: 0.45 };
    }
    return {
        coreColor: spec.coreColor || '#d6ebff',
        edgeColor: spec.edgeColor || '#38e8ff',
        branchFactor: spec.branchFactor ?? 0.4
    };
}

function _buildChainPolyline(start, end, segments, jitter, waveAmp, time, rng) {
    const pts = [];
    for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const env = Math.sin(t * Math.PI);
        const bx = start[0] + (end[0] - start[0]) * t;
        const by = start[1] + (end[1] - start[1]) * t;
        const bz = start[2] + (end[2] - start[2]) * t;
        const jx = (rng() - 0.5) * 2 * jitter * env;
        const jy = (rng() - 0.5) * 2 * jitter * env + Math.sin(t * Math.PI * 3 + time * 4) * waveAmp * env;
        const jz = (rng() - 0.5) * 2 * jitter * env;
        pts.push([bx + jx, by + jy, bz + jz]);
    }
    return pts;
}

export function generateElementChainGeometry(spec = {}) {
    const profile = ELEMENT_CHAIN_PROFILES[spec.profile] || ELEMENT_CHAIN_PROFILES.lightning_branch;
    const start = spec.start || [0, 0, 0];
    const end = spec.end || [0, 5, 0];
    const segments = spec.segments ?? profile.segments;
    const jitter = spec.jitter ?? profile.jitter;
    const waveAmp = spec.waveAmp ?? profile.waveAmp;
    const radius = spec.radius ?? profile.radius;
    const branches = spec.branches ?? profile.branches;
    const time = spec.time ?? 0;
    const rng = _makeRng(spec.seed ?? 42);

    const positions = [];
    const uvs = [];
    const indices = [];

    const emitRibbon = (pts, r) => {
        const base = positions.length / 3;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i];
            const t = i / Math.max(1, pts.length - 1);
            positions.push(p[0] - r, p[1], p[2]);
            positions.push(p[0] + r, p[1], p[2]);
            uvs.push(t, 0, t, 1);
            if (i < pts.length - 1) {
                const a = base + i * 2;
                indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
            }
        }
    };

    const mainPts = _buildChainPolyline(start, end, segments, jitter, waveAmp, time, rng);
    emitRibbon(mainPts, radius);

    let branchCount = 0;
    for (let b = 0; b < branches; b++) {
        const anchorIdx = Math.max(1, Math.min(mainPts.length - 2, Math.floor((b + 1) * mainPts.length / (branches + 1))));
        const anchor = mainPts[anchorIdx];
        const bEnd = [
            anchor[0] + (rng() - 0.5) * 3.0,
            anchor[1] + (rng() - 0.5) * 2.0,
            anchor[2] + (rng() - 0.5) * 3.0
        ];
        const bPts = _buildChainPolyline(anchor, bEnd, Math.max(4, Math.floor(segments / 3)), jitter * 0.6, waveAmp * 0.4, time, rng);
        emitRibbon(bPts, radius * 0.55);
        branchCount++;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    return {
        geometry,
        mainPath: mainPts,
        branchCount,
        profileId: profile.id,
        vertexCount: positions.length / 3
    };
}

export function createElementChainMesh(spec = {}) {
    const built = generateElementChainGeometry(spec);
    const colors = _resolveColors(spec);
    const material = createEnergyBeamMaterial({
        coreColor: colors.coreColor,
        edgeColor: colors.edgeColor,
        scrollSpeed: spec.scrollSpeed ?? 8.0,
        pulse: spec.pulse ?? 1.0
    });
    const mesh = new THREE.Mesh(built.geometry, material);
    mesh.name = `element-chain-${built.profileId}`;
    mesh.userData = {
        profileId: built.profileId,
        branchCount: built.branchCount,
        atmosphere: spec.atmosphere || null,
        magicPalette: spec.magicPalette || null
    };
    return mesh;
}
