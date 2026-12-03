/**
 * @module Procgen/Skin/MaterialSkins
 * @description Shared procedural material-skin generator driven by MaterialCatalog skin kinds,
 * CultureProfile palettes/axes/motifs, Formation Incarna fallbacks, and LODPolicy texSize.
 * Uses pure THREE.DataTexture + MeshLambertMaterial so it renders identically in Node and browser
 * while preserving dynamic lighting and PS1/PS2 low-poly aesthetic.
 */

import * as THREE from 'three';
import ProcGen from '../ProcGen.js';
import { MATERIALS } from '../culture/MaterialCatalog.js';
import { FORMATION_PALETTES } from '../avatar/AvatarAtlas.js';
import { materialForFormation } from '../avatar/AvatarFacetBody.js';

export const SKIN_KINDS = Object.freeze([
    'grain',
    'speckle',
    'leather',
    'glassy',
    'blocks',
    'weave',
    'plain',
    'hammered',
    'polished',
    'molded',
    'brushed'
]);

const SKIN_TEXTURE_CACHE = new Map();
const MAX_CACHE_ENTRIES = 256;

export function clearMaterialSkinCache() {
    for (const tex of SKIN_TEXTURE_CACHE.values()) {
        tex.dispose?.();
    }
    SKIN_TEXTURE_CACHE.clear();
}

function clampByte(n) {
    return Math.max(0, Math.min(255, Math.round(n)));
}

function hexToRgb(hex) {
    const c = new THREE.Color(hex ?? 0x808080);
    return [c.r * 255, c.g * 255, c.b * 255];
}

function mixRgb(a, b, t) {
    const k = Math.max(0, Math.min(1, t));
    return [
        a[0] + (b[0] - a[0]) * k,
        a[1] + (b[1] - a[1]) * k,
        a[2] + (b[2] - a[2]) * k
    ];
}

function resolveSkinParams({
    materialId = null,
    skinKind = null,
    formation = null,
    culture = null,
    color = null,
    accent = null,
    emissive = null
} = {}) {
    const matDef = materialId ? MATERIALS[materialId] : null;
    const matFamily = formation ? materialForFormation(formation) : (culture?.materialFamily || 'artifice');
    const formPalette = FORMATION_PALETTES[matFamily] || { base: 0x8a8a8a, dark: 0x333333 };

    const resolvedKind = SKIN_KINDS.includes(skinKind)
        ? skinKind
        : (matDef?.skin && SKIN_KINDS.includes(matDef.skin) ? matDef.skin : 'plain');

    const baseHex = color ?? matDef?.color ?? culture?.palette?.primary ?? formPalette.base;
    const accentHex = accent ?? matDef?.accent ?? culture?.palette?.trim ?? formPalette.dark;
    const trimHex = culture?.palette?.accent ?? formPalette.base;
    const emissiveHex = emissive ?? matDef?.emissive ?? 0x000000;

    return {
        materialId: matDef?.id || materialId || null,
        skinKind: resolvedKind,
        baseHex,
        accentHex,
        trimHex,
        emissiveHex
    };
}

function samplePatternFactor(skinKind, x, y, size, ox, oz, prngVal) {
    const u = x / size;
    const v = y / size;
    const n1 = (ProcGen.simplex2D(u * 6 + ox, v * 6 + oz) + 1) * 0.5;
    const n2 = (ProcGen.simplex2D(u * 16 + oz, v * 16 + ox) + 1) * 0.5;

    switch (skinKind) {
        case 'grain': {
            const rings = Math.sin((u * 14 + n1 * 3.5) * Math.PI) * 0.5 + 0.5;
            return rings * 0.7 + n2 * 0.3;
        }
        case 'speckle':
            return (n2 > 0.68 || prngVal > 0.86) ? 0.15 : (0.55 + n1 * 0.45);
        case 'leather': {
            const cell = Math.abs(ProcGen.simplex2D(u * 12 + ox, v * 12 + oz));
            return cell < 0.16 ? 0.2 : (0.58 + n2 * 0.35);
        }
        case 'glassy': {
            const diag = ((x + y) % Math.max(4, Math.floor(size / 3))) === 0 ? 0.95 : 0.45;
            return Math.min(1, diag * 0.7 + n1 * 0.3);
        }
        case 'blocks': {
            const rowH = Math.max(3, Math.floor(size / 4));
            const colW = Math.max(4, Math.floor(size / 2));
            const row = Math.floor(y / rowH);
            const sx = (x + (row % 2) * Math.floor(colW / 2)) % colW;
            const sy = y % rowH;
            if (sx === 0 || sy === 0) return 0.12;
            return 0.55 + n1 * 0.4;
        }
        case 'weave': {
            const warp = (x % 2 === 0);
            const weft = (y % 2 === 0);
            return (warp === weft) ? (0.68 + n2 * 0.22) : (0.34 + n1 * 0.2);
        }
        case 'hammered': {
            const cell = Math.max(3, Math.floor(size / 5));
            const dx = ((x % cell) / cell) - 0.5;
            const dy = ((y % cell) / cell) - 0.5;
            const d = Math.hypot(dx, dy) * 2;
            return Math.max(0.2, 0.9 - d * 0.55 + (n2 - 0.5) * 0.18);
        }
        case 'polished': {
            const sheen = Math.max(0, 1 - Math.abs(u - 0.35) * 3.2);
            return Math.min(1, 0.55 + sheen * 0.45);
        }
        case 'molded': {
            const border = (x === 0 || y === 0 || x === size - 1 || y === size - 1 || x === Math.floor(size / 2));
            if (border) return 0.22;
            const rivet = (x === 2 || x === size - 3) && (y === 2 || y === size - 3);
            return rivet ? 0.92 : (0.58 + n1 * 0.18);
        }
        case 'brushed': {
            const streak = (ProcGen.simplex2D(u * 3 + ox, v * 28 + oz) + 1) * 0.5;
            return 0.42 + streak * 0.48;
        }
        case 'plain':
        default:
            return 0.65 + n1 * 0.2;
    }
}

/**
 * Generates a deterministic RGBA THREE.DataTexture for a MaterialCatalog skin kind & culture palette.
 */
export function createMaterialSkinTexture({
    materialId = null,
    skinKind = null,
    formation = null,
    culture = null,
    color = null,
    accent = null,
    texSize = 32,
    seed = 'skin',
    corrosion = 0
} = {}) {
    const size = Math.max(4, Math.min(128, Math.round(Number(texSize) || 32)));
    const params = resolveSkinParams({ materialId, skinKind, formation, culture, color, accent });
    const corr = Math.max(0, Math.min(1, Number(corrosion) || 0));
    const orn = Number(culture?.axes?.ornamentation ?? 0.5);
    const cacheKey = [
        params.skinKind,
        params.baseHex,
        params.accentHex,
        params.trimHex,
        size,
        String(seed),
        corr.toFixed(2),
        orn.toFixed(2)
    ].join(':');

    if (SKIN_TEXTURE_CACHE.has(cacheKey)) {
        return SKIN_TEXTURE_CACHE.get(cacheKey);
    }

    const baseRgb = hexToRgb(params.baseHex);
    const accentRgb = hexToRgb(params.accentHex);
    const trimRgb = hexToRgb(params.trimHex);
    const rustRgb = [138, 62, 42];
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, params.skinKind, size));
    const ox = prng.nextDouble() * 500;
    const oz = prng.nextDouble() * 500;

    const data = new Uint8Array(size * size * 4);
    const showOrnamentBand = orn > 0.58 && size >= 8;

    for (let y = 0; y < size; y++) {
        const isTrimBand = showOrnamentBand && (y === 1 || y === size - 2);
        for (let x = 0; x < size; x++) {
            const pRand = prng.nextDouble();
            const factor = samplePatternFactor(params.skinKind, x, y, size, ox, oz, pRand);
            let rgb = mixRgb(accentRgb, baseRgb, factor);

            if (isTrimBand) {
                rgb = mixRgb(rgb, trimRgb, 0.72);
            }
            if (corr > 0.02) {
                const wearNoise = (ProcGen.simplex2D(x * 0.25 + ox, y * 0.25 + oz) + 1) * 0.5;
                if (wearNoise < corr * 0.82) {
                    rgb = mixRgb(rgb, rustRgb, Math.min(0.85, corr * 0.95));
                }
            }

            const idx = (y * size + x) * 4;
            data[idx] = clampByte(rgb[0]);
            data[idx + 1] = clampByte(rgb[1]);
            data[idx + 2] = clampByte(rgb[2]);
            data[idx + 3] = 255;
        }
    }

    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.needsUpdate = true;

    if (SKIN_TEXTURE_CACHE.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = SKIN_TEXTURE_CACHE.keys().next().value;
        SKIN_TEXTURE_CACHE.delete(oldestKey);
    }
    SKIN_TEXTURE_CACHE.set(cacheKey, texture);
    return texture;
}

/**
 * Builds a dynamic-lighting MeshLambertMaterial using MaterialCatalog skin kinds and CultureProfile palettes.
 */
export function createMaterialSkin({
    materialId = null,
    skinKind = null,
    formation = null,
    culture = null,
    color = null,
    accent = null,
    emissive = null,
    texSize = 32,
    seed = 'skin',
    corrosion = 0,
    flatShading = true,
    transparent = false,
    opacity = 1
} = {}) {
    const params = resolveSkinParams({ materialId, skinKind, formation, culture, color, accent, emissive });
    const map = createMaterialSkinTexture({
        materialId: params.materialId,
        skinKind: params.skinKind,
        formation,
        culture,
        color: params.baseHex,
        accent: params.accentHex,
        texSize,
        seed,
        corrosion
    });

    const mat = new THREE.MeshLambertMaterial({
        color: params.baseHex,
        map,
        flatShading,
        ...(transparent ? { transparent: true, opacity } : {})
    });

    if (params.emissiveHex && params.emissiveHex !== 0) {
        mat.emissive = new THREE.Color(params.emissiveHex);
        mat.emissiveIntensity = 0.45;
    }

    mat.userData.materialSkin = {
        materialId: params.materialId,
        skinKind: params.skinKind,
        texSize: Math.max(4, Math.min(128, Math.round(Number(texSize) || 32))),
        corrosion: Number(corrosion) || 0
    };
    return mat;
}

const STYLE_SKIN_FALLBACK = Object.freeze({
    industrial: { skinKind: 'brushed', color: 0x5c646d, accent: 0xb37c3f },
    vernacular: { skinKind: 'blocks', color: 0x8f6b4e, accent: 0x5c4028 },
    organic: { skinKind: 'grain', color: 0x5a7653, accent: 0x3b4d36 },
    brutalist: { skinKind: 'speckle', color: 0x62656a, accent: 0x35383c },
    nomadic: { skinKind: 'weave', color: 0x9b6b4f, accent: 0xd09b63 }
});

/**
 * Generates shared wall/trim/accent MeshLambertMaterials for settlement buildings from a CultureProfile.
 */
export function createCultureBuildingSkin(culture = null, { style = 'vernacular', seed = 'building', texSize = 32 } = {}) {
    const fallback = STYLE_SKIN_FALLBACK[style] || STYLE_SKIN_FALLBACK.vernacular;
    const preferredMatId = culture?.materials?.find(id =>
        ['stone', 'wood', 'clay', 'steel', 'ceramicComposite', 'titanium', 'polymer', 'cloth'].includes(id)
    ) || null;
    const matDef = preferredMatId ? MATERIALS[preferredMatId] : null;

    const wallMaterial = createMaterialSkin({
        materialId: preferredMatId,
        skinKind: matDef?.skin || fallback.skinKind,
        culture,
        color: matDef?.color ?? culture?.palette?.primary ?? fallback.color,
        accent: matDef?.accent ?? culture?.palette?.trim ?? fallback.accent,
        texSize,
        seed: `${seed}:wall`
    });
    const trimMaterial = createMaterialSkin({
        skinKind: (culture?.axes?.martial ?? 0.5) > 0.58 ? 'hammered' : 'polished',
        culture,
        color: culture?.palette?.trim ?? fallback.accent,
        accent: culture?.palette?.primary ?? fallback.color,
        texSize: Math.max(8, Math.floor(texSize / 2)),
        seed: `${seed}:trim`
    });
    const accentMaterial = createMaterialSkin({
        skinKind: (culture?.axes?.ornamentation ?? 0.5) > 0.55 ? 'glassy' : 'weave',
        culture,
        color: culture?.palette?.accent ?? fallback.accent,
        accent: culture?.palette?.trim ?? fallback.color,
        texSize: Math.max(8, Math.floor(texSize / 2)),
        seed: `${seed}:accent`
    });

    return { wallMaterial, trimMaterial, accentMaterial };
}
