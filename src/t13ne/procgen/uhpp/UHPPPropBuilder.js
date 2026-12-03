/**
 * @module UHPP/UHPPPropBuilder
 * @description Procedural PS1/PS2 low-poly Location terrain blocks, Item Descendants,
 * and VTT Tabletop Environment Presets styled by T13 Formation Incarna.
 */

import * as THREE from 'three';
import { FORMATION_PALETTES } from '../avatar/AvatarAtlas.js';
import { materialForFormation, resolveFormation } from '../avatar/AvatarFacetBody.js';
import { hashSeed, mulberry32 } from '../avatar/avatarRandom.js';
import { createMaterialSkin } from '../skin/MaterialSkins.js';
import { buildLOD, getLevelObject } from '../lod/LODPolicy.js';
import { PROP_CATALOG } from '../props/PropCatalog.js';
import { buildCulturalPropLOD } from '../props/PropMeshBuilder.js';

export const UHPP_PROP_TYPES = Object.freeze([
    'pillar',
    'wall',
    'dais',
    'crate',
    'ruin',
    'crystal',
    'monolith',
    'console',
    'relic'
]);

export const VTT_ENVIRONMENT_PRESETS = Object.freeze({
    'bayou-nest': {
        id: 'bayou-nest',
        label: "Skunkape's Bayou Nest",
        groundColor: 0x203224,
        secondaryColor: 0x152218,
        accentColor: 0x3f6b3c,
        trimColor: 0x6b4f32,
        gridPrimary: 0x739c5f,
        gridSecondary: 0x334d37
    },
    'vampire-castle': {
        id: 'vampire-castle',
        label: "Vampire Lord's Castle",
        groundColor: 0x1d172a,
        secondaryColor: 0x120d1d,
        accentColor: 0x8b1e2f,
        trimColor: 0xd8b236,
        gridPrimary: 0x7d5ba6,
        gridSecondary: 0x34284f
    },
    'orichalcum-bridge': {
        id: 'orichalcum-bridge',
        label: 'Orichalcum Bridge',
        groundColor: 0x382b18,
        secondaryColor: 0x261c0f,
        accentColor: 0x38e8ff,
        trimColor: 0xd8b236,
        gridPrimary: 0xd8b236,
        gridSecondary: 0x6b5324
    },
    'rented-apartment': {
        id: 'rented-apartment',
        label: 'Rented Apartment',
        groundColor: 0x3c2c20,
        secondaryColor: 0x2b1e15,
        accentColor: 0x8c6d46,
        trimColor: 0xc2a878,
        gridPrimary: 0xa68963,
        gridSecondary: 0x4f3b2c
    },
    'outpost-courtyard': {
        id: 'outpost-courtyard',
        label: 'Outpost Courtyard',
        groundColor: 0x2a2438,
        secondaryColor: 0x1c1726,
        accentColor: 0x38bdf8,
        trimColor: 0xbca580,
        gridPrimary: 0x706599,
        gridSecondary: 0x352e52
    },
    'starship-deck': {
        id: 'starship-deck',
        label: 'Starship Deck',
        groundColor: 0x151e2e,
        secondaryColor: 0x0c1320,
        accentColor: 0x38e8ff,
        trimColor: 0x64748b,
        gridPrimary: 0x38e8ff,
        gridSecondary: 0x1f3652
    },
    'cavern-floor': {
        id: 'cavern-floor',
        label: 'Cavern Floor',
        groundColor: 0x1d1b24,
        secondaryColor: 0x111018,
        accentColor: 0xa855f7,
        trimColor: 0x4b5563,
        gridPrimary: 0x7c5ca6,
        gridSecondary: 0x302940
    },
    'flat-grid': {
        id: 'flat-grid',
        label: 'Flat Grid Only',
        groundColor: 0x100c24,
        secondaryColor: 0x0b081a,
        accentColor: 0xd8b236,
        trimColor: 0x64748b,
        gridPrimary: 0x8c734b,
        gridSecondary: 0x2f2854
    }
});

/**
 * Resolves preset metadata safely with fallback to 'outpost-courtyard'.
 */
export function resolveEnvironmentPreset(presetId) {
    if (presetId && VTT_ENVIRONMENT_PRESETS[presetId]) {
        return VTT_ENVIRONMENT_PRESETS[presetId];
    }
    return VTT_ENVIRONMENT_PRESETS['outpost-courtyard'];
}

/**
 * Generates a Node-safe tiled procedural CanvasTexture ground surface for a preset.
 * Returns null cleanly in headless Node/SSR environments where canvas 2D is unavailable.
 */
export function createProceduralGroundTexture(presetId = 'outpost-courtyard') {
    if (typeof document === 'undefined') return null;
    let canvas;
    let ctx;
    try {
        canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        ctx = canvas.getContext?.('2d');
        if (!ctx) return null;
    } catch {
        return null;
    }

    const preset = resolveEnvironmentPreset(presetId);
    const toCss = (hex) => `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;
    const baseCss = toCss(preset.groundColor);
    const altCss = toCss(preset.secondaryColor);
    const accentCss = toCss(preset.accentColor);
    const rand = mulberry32(hashSeed(`ground:${preset.id}`));

    ctx.fillStyle = baseCss;
    ctx.fillRect(0, 0, 256, 256);

    if (preset.id === 'starship-deck' || preset.id === 'orichalcum-bridge') {
        // Segmented metallic hull / gilded deck plates + rivets
        ctx.strokeStyle = altCss;
        ctx.lineWidth = 3;
        for (let y = 0; y < 256; y += 64) {
            for (let x = 0; x < 256; x += 64) {
                if (rand() > 0.45) {
                    ctx.fillStyle = altCss;
                    ctx.globalAlpha = 0.25;
                    ctx.fillRect(x + 2, y + 2, 60, 60);
                    ctx.globalAlpha = 1;
                }
                ctx.strokeRect(x, y, 64, 64);
                ctx.fillStyle = accentCss;
                ctx.globalAlpha = 0.35;
                ctx.fillRect(x + 6, y + 6, 4, 4);
                ctx.fillRect(x + 54, y + 54, 4, 4);
                ctx.globalAlpha = 1;
            }
        }
    } else if (preset.id === 'rented-apartment') {
        // Timber plank pattern
        for (let y = 0; y < 256; y += 32) {
            ctx.fillStyle = altCss;
            ctx.globalAlpha = (y / 32) % 2 === 0 ? 0.22 : 0.08;
            ctx.fillRect(0, y, 256, 30);
            ctx.globalAlpha = 1;
            ctx.fillRect(0, y + 30, 256, 2);
            const seam = Math.floor(rand() * 190) + 20;
            ctx.fillRect(seam, y, 2, 32);
        }
    } else if (preset.id === 'bayou-nest' || preset.id === 'cavern-floor') {
        // Organic stone/moss mottling
        for (let i = 0; i < 180; i++) {
            const x = rand() * 256;
            const y = rand() * 256;
            const r = 4 + rand() * 18;
            ctx.fillStyle = rand() > 0.72 ? accentCss : altCss;
            ctx.globalAlpha = rand() > 0.72 ? 0.12 : 0.28;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
    } else if (preset.id !== 'flat-grid') {
        // Courtyard / castle flagstones
        ctx.strokeStyle = altCss;
        ctx.lineWidth = 2;
        for (let row = 0; row < 4; row++) {
            const y = row * 64;
            const offset = (row % 2) * 32;
            for (let x = -32; x < 256; x += 64) {
                ctx.fillStyle = rand() > 0.5 ? altCss : baseCss;
                ctx.globalAlpha = 0.26;
                ctx.fillRect(x + offset + 2, y + 2, 60, 60);
                ctx.globalAlpha = 1;
                ctx.strokeRect(x + offset, y, 64, 64);
            }
        }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(8, 8);
    texture.needsUpdate = true;
    return texture;
}

function createPerimeterProp(kind, { width = 1, height = 1.5, depth = 1, color, accentColor, trimColor, culture = null }) {
    const group = new THREE.Group();
    const matMain = createMaterialSkin({
        skinKind: kind === 'wall-segment' ? 'blocks' : kind === 'console' ? 'molded' : 'speckle',
        culture,
        color,
        accent: trimColor,
        texSize: 16,
        seed: `perim-main:${kind}:${color}`
    });
    const matTrim = createMaterialSkin({
        skinKind: kind === 'tree' ? 'grain' : 'polished',
        culture,
        color: trimColor,
        accent: color,
        texSize: 16,
        seed: `perim-trim:${kind}:${trimColor}`
    });
    const matAccent = createMaterialSkin({
        skinKind: kind === 'tree' ? 'weave' : 'glassy',
        culture,
        color: accentColor,
        accent: trimColor,
        texSize: 16,
        seed: `perim-acc:${kind}:${accentColor}`
    });

    if (kind === 'tower' || kind === 'spire') {
        const base = new THREE.Mesh(
            new THREE.CylinderGeometry(width * 0.45, width * 0.55, height, kind === 'spire' ? 6 : 8),
            matMain
        );
        base.position.y = height * 0.5;
        group.add(base);
        const cap = new THREE.Mesh(
            new THREE.ConeGeometry(width * 0.58, height * 0.45, kind === 'spire' ? 6 : 8),
            matTrim
        );
        cap.position.y = height + height * 0.22;
        group.add(cap);
    } else if (kind === 'tree') {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.28, height * 0.75, 6), matTrim);
        trunk.position.y = height * 0.375;
        group.add(trunk);
        const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(width * 0.65, 0), matAccent);
        crown.position.y = height * 0.9;
        group.add(crown);
    } else if (kind === 'wall-segment') {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), matMain);
        wall.position.y = height * 0.5;
        group.add(wall);
        const crest = new THREE.Mesh(new THREE.BoxGeometry(width * 0.95, height * 0.14, depth * 1.08), matTrim);
        crest.position.y = height * 0.96;
        group.add(crest);
    } else if (kind === 'pylon' || kind === 'rib') {
        const col = new THREE.Mesh(new THREE.BoxGeometry(width * 0.6, height, depth * 0.6), matMain);
        col.position.y = height * 0.5;
        group.add(col);
        const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(width * 0.26, 0), matAccent);
        beacon.position.y = height + width * 0.22;
        group.add(beacon);
    } else if (kind === 'console') {
        const desk = new THREE.Mesh(new THREE.BoxGeometry(width, height * 0.7, depth * 0.7), matMain);
        desk.position.y = height * 0.35;
        group.add(desk);
        const screen = new THREE.Mesh(new THREE.BoxGeometry(width * 0.72, height * 0.34, depth * 0.16), matAccent);
        screen.position.set(0, height * 0.85, 0);
        group.add(screen);
    } else {
        // Low-poly rock / stalagmite / crate cluster
        const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(Math.max(width, depth) * 0.45, 0), matAccent);
        mesh.scale.set(1, height / Math.max(0.5, width), 1);
        mesh.position.y = height * 0.48;
        group.add(mesh);
    }
    return group;
}

/**
 * Builds a complete low-poly 3D tabletop perimeter environment for a VTT preset.
 * Keeps the central combat arena clear (|x| <= 34% width and |z| <= 34% depth untouched)
 * so tokens and ruler/fog interactions have an unobstructed arena.
 */
export function buildEnvironmentPresetGroup(presetId = 'outpost-courtyard', { width = 20, height = 20 } = {}) {
    const preset = resolveEnvironmentPreset(presetId);
    const group = new THREE.Group();
    group.name = `vtt-env-${preset.id}`;
    group.userData.presetId = preset.id;

    if (preset.id === 'flat-grid') {
        return group;
    }

    const hw = Math.max(4, width * 0.5);
    const hh = Math.max(4, height * 0.5);
    const rx = hw * 0.86;
    const rz = hh * 0.86;
    const baseOpts = {
        color: preset.groundColor === 0x100c24 ? 0x475569 : preset.trimColor,
        accentColor: preset.accentColor,
        trimColor: preset.trimColor
    };

    const place = (child, x, z, rotY = 0) => {
        child.position.set(x, 0, z);
        child.rotation.y = rotY;
        group.add(child);
    };

    switch (preset.id) {
        case 'bayou-nest': {
            const trees = [
                [-rx, -rz, 2.8], [rx, -rz, 2.5], [-rx, rz, 2.7], [rx, rz * 0.85, 2.4],
                [-rx * 0.92, -1.5, 2.2], [rx * 0.92, 1.5, 2.3]
            ];
            for (const [x, z, h] of trees) {
                place(createPerimeterProp('tree', { width: 1.4, height: h, depth: 1.4, ...baseOpts, color: 0x3b2f22 }), x, z);
            }
            // Bayou timber stilt shack along North perimeter
            place(createPerimeterProp('wall-segment', { width: 4.2, height: 1.7, depth: 0.7, color: 0x5c4028, trimColor: 0x3d2a1a, accentColor: 0x4c7c44 }), -2.5, -rz * 0.98);
            place(createPerimeterProp('pylon', { width: 0.7, height: 1.2, depth: 0.7, color: 0x4a3b2c, trimColor: 0x6b4f32, accentColor: 0x22c55e }), 2.8, -rz * 0.96);
            break;
        }
        case 'vampire-castle': {
            // Corner gothic spires + crimson braziers
            for (const sx of [-1, 1]) {
                for (const sz of [-1, 1]) {
                    place(createPerimeterProp('spire', { width: 1.6, height: 3.1, depth: 1.6, color: 0x241d35, trimColor: 0x8b1e2f, accentColor: 0xd8b236 }), sx * rx, sz * rz);
                }
            }
            place(createPerimeterProp('wall-segment', { width: 5.5, height: 1.9, depth: 0.65, color: 0x29213c, trimColor: 0x6d5622, accentColor: 0xef4444 }), 0, -rz);
            place(createPerimeterProp('wall-segment', { width: 0.65, height: 1.8, depth: 4.5, color: 0x29213c, trimColor: 0x6d5622, accentColor: 0xef4444 }), -rx, 0);
            place(createPerimeterProp('wall-segment', { width: 0.65, height: 1.8, depth: 4.5, color: 0x29213c, trimColor: 0x6d5622, accentColor: 0xef4444 }), rx, 0);
            break;
        }
        case 'orichalcum-bridge': {
            // Giant gilded bridge pylons flanking north & south edges
            for (const x of [-rx * 0.68, 0, rx * 0.68]) {
                place(createPerimeterProp('pylon', { width: 1.1, height: 2.6, depth: 1.1, color: 0x8c6d23, trimColor: 0xd8b236, accentColor: 0x38e8ff }), x, -rz);
                place(createPerimeterProp('pylon', { width: 1.1, height: 2.6, depth: 1.1, color: 0x8c6d23, trimColor: 0xd8b236, accentColor: 0x38e8ff }), x, rz);
            }
            place(createPerimeterProp('wall-segment', { width: width * 0.72, height: 0.75, depth: 0.35, color: 0x5c4618, trimColor: 0xf2cf66, accentColor: 0x38e8ff }), 0, -rz * 0.94);
            place(createPerimeterProp('wall-segment', { width: width * 0.72, height: 0.75, depth: 0.35, color: 0x5c4618, trimColor: 0xf2cf66, accentColor: 0x38e8ff }), 0, rz * 0.94);
            break;
        }
        case 'rented-apartment': {
            place(createPerimeterProp('wall-segment', { width: width * 0.85, height: 1.5, depth: 0.35, color: 0x4b3b2f, trimColor: 0x8c6d46, accentColor: 0xf5f5dc }), 0, -rz);
            place(createPerimeterProp('wall-segment', { width: 0.35, height: 1.5, depth: height * 0.85, color: 0x4b3b2f, trimColor: 0x8c6d46, accentColor: 0xf5f5dc }), -rx, 0);
            place(createPerimeterProp('console', { width: 1.8, height: 1.1, depth: 0.8, color: 0x6b4f32, trimColor: 0xa68963, accentColor: 0xfbbf24 }), -rx * 0.6, -rz * 0.88);
            place(createPerimeterProp('console', { width: 1.6, height: 1.3, depth: 0.7, color: 0x5c4028, trimColor: 0x927248, accentColor: 0x93c5fd }), rx * 0.55, -rz * 0.88);
            break;
        }
        case 'starship-deck': {
            for (const x of [-rx * 0.72, rx * 0.72]) {
                place(createPerimeterProp('rib', { width: 1.1, height: 2.3, depth: 0.9, color: 0x334155, trimColor: 0x64748b, accentColor: 0x38e8ff }), x, -rz);
                place(createPerimeterProp('rib', { width: 1.1, height: 2.3, depth: 0.9, color: 0x334155, trimColor: 0x64748b, accentColor: 0x38e8ff }), x, rz);
            }
            place(createPerimeterProp('console', { width: 2.2, height: 1.25, depth: 0.85, color: 0x1e293b, trimColor: 0x475569, accentColor: 0x38e8ff }), 0, -rz * 0.9);
            place(createPerimeterProp('wall-segment', { width: 0.45, height: 1.6, depth: height * 0.68, color: 0x1e293b, trimColor: 0x38e8ff, accentColor: 0x38e8ff }), -rx, 0);
            place(createPerimeterProp('wall-segment', { width: 0.45, height: 1.6, depth: height * 0.68, color: 0x1e293b, trimColor: 0x38e8ff, accentColor: 0x38e8ff }), rx, 0);
            break;
        }
        case 'cavern-floor': {
            const rocks = [
                [-rx, -rz, 2.2], [rx, -rz, 2.4], [-rx, rz, 2.1], [rx, rz, 2.5],
                [0, -rz * 0.92, 1.9], [-rx * 0.92, 0.5, 1.8], [rx * 0.92, -0.5, 2.0]
            ];
            for (const [x, z, h] of rocks) {
                place(createPerimeterProp('crystal', { width: 1.1, height: h, depth: 1.1, color: 0x2d293a, trimColor: 0x4b5563, accentColor: 0xa855f7 }), x, z);
            }
            break;
        }
        case 'outpost-courtyard':
        default: {
            // Bastion watchtowers & weathered perimeter walls + arcane beacon
            for (const sx of [-1, 1]) {
                for (const sz of [-1, 1]) {
                    place(createPerimeterProp('tower', { width: 1.35, height: 2.3, depth: 1.35, color: 0x3f3759, trimColor: 0xd8b236, accentColor: 0x38e8ff }), sx * rx, sz * rz);
                }
            }
            place(createPerimeterProp('wall-segment', { width: 4.8, height: 1.25, depth: 0.55, color: 0x362f4f, trimColor: 0xbca580, accentColor: 0x38e8ff }), -3.4, -rz);
            place(createPerimeterProp('wall-segment', { width: 4.8, height: 1.25, depth: 0.55, color: 0x362f4f, trimColor: 0xbca580, accentColor: 0x38e8ff }), 3.4, -rz);
            place(createPerimeterProp('pylon', { width: 0.9, height: 1.8, depth: 0.9, color: 0x2c2444, trimColor: 0xd8b236, accentColor: 0x38e8ff }), -rx, 0);
            place(createPerimeterProp('pylon', { width: 0.9, height: 1.8, depth: 0.9, color: 0x2c2444, trimColor: 0xd8b236, accentColor: 0x38e8ff }), rx, 0);
            break;
        }
    }

    return group;
}

function createPropGeometry(propType, { width, height, depth, seed }) {
    const rand = mulberry32(hashSeed(`${propType}:${seed}`));
    let propMeshGeo;
    switch (propType) {
        case 'pillar':
            propMeshGeo = new THREE.CylinderGeometry(width * 0.36, width * 0.44, height, 6, 2);
            propMeshGeo.translate(0, height / 2, 0);
            break;
        case 'wall':
            propMeshGeo = new THREE.BoxGeometry(width, height, Math.max(0.25, depth * 0.35), 2, 2, 1);
            propMeshGeo.translate(0, height / 2, 0);
            break;
        case 'dais':
            propMeshGeo = new THREE.CylinderGeometry(width * 0.48, width * 0.58, Math.max(0.25, height * 0.45), 8, 1);
            propMeshGeo.translate(0, Math.max(0.25, height * 0.45) / 2, 0);
            break;
        case 'crystal':
            propMeshGeo = new THREE.OctahedronGeometry(Math.max(width, depth) * 0.42, 0);
            propMeshGeo.scale(1, Math.max(1.2, height / Math.max(0.4, width)), 1);
            propMeshGeo.translate(0, height * 0.5, 0);
            break;
        case 'monolith':
            propMeshGeo = new THREE.CylinderGeometry(width * 0.25, width * 0.45, height * 1.35, 4, 2);
            propMeshGeo.rotateY(Math.PI / 4);
            propMeshGeo.translate(0, (height * 1.35) / 2, 0);
            break;
        case 'console':
            propMeshGeo = new THREE.BoxGeometry(width * 0.85, height * 0.72, depth * 0.65, 2, 2, 2);
            propMeshGeo.translate(0, height * 0.36, 0);
            break;
        case 'relic':
            propMeshGeo = new THREE.DodecahedronGeometry(Math.min(width, depth) * 0.35, 0);
            propMeshGeo.translate(0, height * 0.45, 0);
            break;
        case 'ruin':
            propMeshGeo = new THREE.BoxGeometry(width, height * 0.85, depth, 2, 3, 2);
            propMeshGeo.translate(0, height * 0.425, 0);
            break;
        case 'crate':
        default:
            propMeshGeo = new THREE.BoxGeometry(width * 0.8, height * 0.75, depth * 0.8, 1, 1, 1);
            propMeshGeo.translate(0, height * 0.375, 0);
            break;
    }

    // Subtle deterministic weirdfiction vertex jitter for organic/ruined silhouettes
    if (propType === 'ruin' || propType === 'crystal' || propType === 'monolith') {
        const pos = propMeshGeo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            const y = pos.getY(i);
            if (y <= 0.02) continue;
            pos.setX(i, pos.getX(i) + (rand() - 0.5) * 0.08 * width);
            pos.setZ(i, pos.getZ(i) + (rand() - 0.5) * 0.08 * depth);
        }
        propMeshGeo.computeVertexNormals();
    }
    return propMeshGeo;
}

/**
 * Builds a 4-level low-poly MeshLambertMaterial LOD for a UHPP prop/terrain or catalog Descendant.
 */
export function buildUHPPPropLOD(spec = {}) {
    const rawType = String(spec.propType || 'crate');
    const width = Math.max(0.1, Math.min(8, Number(spec.width ?? 0.9)));
    const height = Math.max(0.1, Math.min(8, Number(spec.height ?? 1.0)));
    const depth = Math.max(0.1, Math.min(8, Number(spec.depth ?? 0.9)));
    const seed = String(spec.seed ?? spec.name ?? rawType);

    const { formation, material: materialFamily } = resolveFormation(
        { incarna: spec.incarna ?? spec.formation ?? 'Burden' },
        null
    );
    const palette = FORMATION_PALETTES[materialFamily] ?? { base: 0x7e7b75, dark: 0x3a3835 };

    if (Object.hasOwn(PROP_CATALOG, rawType) && !['crate', 'console', 'monolith', 'relic'].includes(rawType)) {
        const { lod, spec: propSpec } = buildCulturalPropLOD(rawType, spec.culture || null, {
            width: spec.width,
            height: spec.height,
            depth: spec.depth,
            seed,
            incarna: spec.incarna ?? spec.formation
        });
        lod.userData.uhppProp = {
            propType: rawType,
            formation,
            material: materialFamily,
            width: propSpec.definition.dimensions.width,
            height: propSpec.definition.dimensions.height,
            depth: propSpec.definition.dimensions.depth,
            seed
        };
        return lod;
    }

    const propType = UHPP_PROP_TYPES.includes(rawType) ? rawType : 'crate';
    const color = Number.isInteger(spec.color) ? spec.color : (spec.culture ? null : palette.base);
    const hasCustomDims = spec.width !== undefined || spec.height !== undefined || spec.depth !== undefined;

    if (Object.hasOwn(PROP_CATALOG, propType) && spec.culture && !hasCustomDims) {
        const { lod } = buildCulturalPropLOD(propType, spec.culture, { seed, incarna: formation });
        lod.userData.uhppProp = { propType, formation, material: materialFamily, width, height, depth, seed };
        return lod;
    }

    const lod = buildLOD((levelSpec) => {
        const group = new THREE.Group();
        group.name = `uhpp-prop-${propType}`;

        const propMeshGeo = createPropGeometry(propType, { width, height, depth, seed });
        const mat = createMaterialSkin({
            materialId: spec.materialId || null,
            skinKind: propType === 'crystal' ? 'glassy' : propType === 'crate' ? 'grain' : propType === 'console' ? 'molded' : 'blocks',
            formation,
            culture: spec.culture || null,
            color,
            accent: palette.dark,
            texSize: levelSpec.texSize,
            seed
        });
        const body = new THREE.Mesh(propMeshGeo, mat);
        group.add(body);

        if (levelSpec.keep(1) && (propType === 'console' || propType === 'monolith' || propType === 'relic')) {
            const trimGeo = new THREE.BoxGeometry(width * 0.45, height * 0.14, depth * 0.45);
            const trimMat = createMaterialSkin({
                skinKind: 'polished',
                formation,
                culture: spec.culture || null,
                color: palette.dark,
                texSize: Math.max(8, Math.floor(levelSpec.texSize / 2)),
                seed: `${seed}:trim`
            });
            const trim = new THREE.Mesh(trimGeo, trimMat);
            trim.position.y = height * 0.78;
            group.add(trim);
        }
        return group;
    }, { size: Math.max(width, height, depth), name: `uhpp-prop-${propType}` });

    lod.userData.uhppProp = {
        propType,
        formation,
        material: materialFamily,
        width,
        height,
        depth,
        seed
    };
    return lod;
}

/**
 * Builds a low-poly MeshLambertMaterial prop/terrain THREE.Group tinted by Formation Incarna or CultureProfile.
 */
export function buildUHPPPropMesh(spec = {}) {
    const lod = buildUHPPPropLOD(spec);
    const group = getLevelObject(lod, Number.isInteger(spec.lodLevel) ? spec.lodLevel : 0);
    group.name = `uhpp-prop-${lod.userData.uhppProp?.propType || spec.propType || 'crate'}`;
    group.userData.uhppProp = lod.userData.uhppProp;
    group.userData.lod = lod.userData.lod;
    return group;
}

/**
 * Converts a UHPP prop/terrain configuration into an authoritative VTT:SpawnToken payload.
 */
export function toVttPropTokenSpec(spec = {}, position = { x: 0, y: 0, z: 0 }) {
    const propType = UHPP_PROP_TYPES.includes(spec.propType) ? spec.propType : 'crate';
    const { formation, material } = resolveFormation({ incarna: spec.incarna ?? 'Burden' }, null);
    return {
        id: spec.id ?? `prop-${propType}-${Date.now()}`,
        name: spec.name ?? `${formation} ${propType}`,
        tokenType: ['wall', 'pillar', 'dais', 'ruin'].includes(propType) ? 'terrain' : 'prop',
        allegiance: 'prop',
        incarna: formation,
        color: spec.color ?? (FORMATION_PALETTES[material]?.base ?? 0x94a3b8),
        scale: Number(spec.scale ?? 1),
        position,
        propSpec: {
            propType,
            width: Number(spec.width ?? 0.9),
            height: Number(spec.height ?? 1.0),
            depth: Number(spec.depth ?? 0.9),
            seed: String(spec.seed ?? propType),
            incarna: formation
        }
    };
}
