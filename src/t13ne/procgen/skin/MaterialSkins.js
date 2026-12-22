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
    'brushed',
    'flemish_brick',
    'ashlar_stone',
    'shingles',
    'corrugated',
    'half_timber',
    'concrete_panel'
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
            const rows = 8;
            const cols = 4;
            const rowH = Math.max(4, Math.floor(size / rows));
            const colW = Math.max(6, Math.floor(size / cols));
            const row = Math.floor(y / rowH);
            const sx = (x + (row % 2) * Math.floor(colW / 2)) % colW;
            const sy = y % rowH;
            if (sx === 0 || sy === 0) return 0.42;
            return 0.62 + n1 * 0.25 + n2 * 0.13;
        }
        case 'weave': {
            return 0.45 + n1 * 0.35 + n2 * 0.20;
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
        case 'flemish_brick': {
            const rowH = Math.max(3, Math.floor(size / 14));
            const row = Math.floor(y / rowH);
            const sy = y % rowH;
            const headerW = Math.max(4, Math.floor(size / 10));
            const stretcherW = headerW * 2;
            const period = headerW + stretcherW;
            const shiftedX = (x + (row % 2) * Math.floor(period * 0.5)) % period;
            const isMortar = sy === 0 || shiftedX === 0 || shiftedX === stretcherW;
            if (isMortar) return 0.92; // light mortar joint mixed toward base/accent
            const brickId = row * 17 + (shiftedX < stretcherW ? 1 : 2) + Math.floor(x / Math.max(1, period)) * 7;
            const jitter = ((Math.sin(brickId * 12.9898 + ox) * 43758.5453) % 1 + 1) % 1;
            return 0.35 + jitter * 0.42 + n2 * 0.15;
        }
        case 'ashlar_stone': {
            const courses = 9;
            const rowH = Math.max(4, Math.floor(size / courses));
            const row = Math.floor(y / rowH);
            const colW = Math.max(6, Math.floor(size / (row % 3 === 0 ? 3 : 5)));
            const sx = (x + (row * 7)) % colW;
            const sy = y % rowH;
            if (sx === 0 || sy === 0) return 0.25;
            const blockSeed = row * 31 + Math.floor((x + row * 7) / colW);
            const tone = ((Math.sin(blockSeed * 78.233 + oz) * 19341.123) % 1 + 1) % 1;
            return 0.48 + tone * 0.30 + n1 * 0.14 + n2 * 0.08;
        }
        case 'shingles': {
            const rowH = Math.max(4, Math.floor(size / 11));
            const colW = Math.max(4, Math.floor(size / 9));
            const row = Math.floor(y / rowH);
            const sx = (x + (row % 2) * Math.floor(colW * 0.5)) % colW;
            const sy = y % rowH;
            if (sy === 0) return 0.18; // deep overlap shadow under each course of slates/tiles
            if (sx === 0) return 0.32;
            const grad = sy / rowH;
            return 0.46 + grad * 0.34 + (n2 - 0.5) * 0.14;
        }
        case 'corrugated': {
            const ribFreq = Math.max(10, Math.floor(size / 3));
            const rib = Math.sin(u * Math.PI * 2 * ribFreq) * 0.5 + 0.5;
            const panelSeam = (y % Math.max(8, Math.floor(size / 3))) === 0 ? 0.22 : 1.0;
            return (0.34 + rib * 0.52 + (n1 - 0.5) * 0.12) * panelSeam;
        }
        case 'half_timber': {
            const frameT = Math.max(2, Math.floor(size / 16));
            const bayW = Math.max(8, Math.floor(size / 4));
            const bayH = Math.max(8, Math.floor(size / 3));
            const bx = x % bayW;
            const by = y % bayH;
            const onPostOrBeam = bx < frameT || by < frameT || y >= size - frameT;
            const onBrace = Math.abs((bx / bayW) - (by / bayH)) < (frameT / bayW) * 0.85 && Math.floor(x / bayW) % 2 === 0;
            if (onPostOrBeam || onBrace) return 0.08; // dark oak framing
            return 0.78 + n1 * 0.14 + n2 * 0.08; // warm lime plaster infill
        }
        case 'concrete_panel': {
            const pw = Math.max(8, Math.floor(size / 3));
            const ph = Math.max(6, Math.floor(size / 4));
            const lx = x % pw;
            const ly = y % ph;
            if (lx === 0 || ly === 0) return 0.28;
            const tieHole = (lx === 3 || lx === pw - 3) && (ly === 3 || ly === ph - 3);
            if (tieHole) return 0.22;
            return 0.58 + n1 * 0.20 + n2 * 0.12;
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
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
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
    flatShading = false,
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
        color: map ? 0xffffff : params.baseHex,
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

const VILLAGE_BUILDING_PALETTES = [
    // Warm Flemish red brick & Welsh slate shingles
    { wallColor: 0xa85242, wallSkin: 'flemish_brick', wallAccent: 0xd6cbb8, roofColor: 0x3b424c, roofSkin: 'shingles', roofAccent: 0x262b33, foundationColor: 0x6e3a2d, foundationAccent: 0x4d251b, trimColor: 0xcabca6, doorColor: 0x3b281e },
    // Old Red Sandstone ashlar & dark slate shingles
    { wallColor: 0x9c5a40, wallSkin: 'ashlar_stone', wallAccent: 0x733c27, roofColor: 0x373e47, roofSkin: 'shingles', roofAccent: 0x23282e, foundationColor: 0x78432e, foundationAccent: 0x542c1d, trimColor: 0x4a3526, doorColor: 0x2f231c },
    // Golden Cotswold / Yorkshire gritstone ashlar & weathered stone tiles
    { wallColor: 0xc29b68, wallSkin: 'ashlar_stone', wallAccent: 0x967244, roofColor: 0x595449, roofSkin: 'shingles', roofAccent: 0x3d3931, foundationColor: 0x8c6b41, foundationAccent: 0x634a2a, trimColor: 0x59432d, doorColor: 0x453020 },
    // Warm ochre stucco & terracotta clay pantiles
    { wallColor: 0xd4aa63, wallSkin: 'speckle', wallAccent: 0xb58b46, roofColor: 0xa84e35, roofSkin: 'shingles', roofAccent: 0x78321f, foundationColor: 0x755d46, foundationAccent: 0x544130, trimColor: 0x4f3a28, doorColor: 0x4a3220 },
    // Half-timbered Tudor oak frame & cream plaster + golden thatch/shingle
    { wallColor: 0xe6dbc4, wallSkin: 'half_timber', wallAccent: 0x362417, roofColor: 0xb8944c, roofSkin: 'weave', roofAccent: 0x8c6d30, foundationColor: 0x6b5846, foundationAccent: 0x4d3e30, trimColor: 0x362417, doorColor: 0x4f331d },
    // Brown fieldstone / shale ashlar & mossy slate shingles
    { wallColor: 0x786652, wallSkin: 'ashlar_stone', wallAccent: 0x544636, roofColor: 0x465449, roofSkin: 'shingles', roofAccent: 0x2e3830, foundationColor: 0x594a3b, foundationAccent: 0x3d3227, trimColor: 0x3d3024, doorColor: 0x3b291c },
    // Warm pink-brown granite ashlar & charcoal slate
    { wallColor: 0x947063, wallSkin: 'ashlar_stone', wallAccent: 0x6e5045, roofColor: 0x343a42, roofSkin: 'shingles', roofAccent: 0x22262c, foundationColor: 0x6e5147, foundationAccent: 0x4f3931, trimColor: 0x42332d, doorColor: 0x33241d },
    // Industrial red-brown brick & ribbed corrugated dark steel
    { wallColor: 0x8c4436, wallSkin: 'flemish_brick', wallAccent: 0xb8ada0, roofColor: 0x3b424a, roofSkin: 'corrugated', roofAccent: 0x252a30, foundationColor: 0x4a3d36, foundationAccent: 0x332924, trimColor: 0x4f565e, doorColor: 0x2c3238 },
    // Modern / Logistics corrugated olive-steel cladding & standing-seam roof
    { wallColor: 0x6e7d75, wallSkin: 'corrugated', wallAccent: 0x4e5953, roofColor: 0x384047, roofSkin: 'corrugated', roofAccent: 0x252b30, foundationColor: 0x5c5852, foundationAccent: 0x423f3a, trimColor: 0x363d42, doorColor: 0x283036 },
    // Architectural cast concrete panels & bronze/slate trim
    { wallColor: 0xbab2a4, wallSkin: 'concrete_panel', wallAccent: 0x8f8779, roofColor: 0x424a52, roofSkin: 'concrete_panel', roofAccent: 0x2e343a, foundationColor: 0x6e675c, foundationAccent: 0x4f4a42, trimColor: 0x4a5259, doorColor: 0x2c353d },
    // Dark basalt / blue-slate masonry & terracotta shingle roof
    { wallColor: 0x4c5159, wallSkin: 'ashlar_stone', wallAccent: 0x34383e, roofColor: 0x9e4a35, roofSkin: 'shingles', roofAccent: 0x733120, foundationColor: 0x383c42, foundationAccent: 0x26292e, trimColor: 0x8c7b68, doorColor: 0x523624 },
    // Warm limewashed plaster & slate/terracotta masonry
    { wallColor: 0xd9cdb8, wallSkin: 'speckle', wallAccent: 0xbdb098, roofColor: 0x5c4335, roofSkin: 'shingles', roofAccent: 0x3d2c22, foundationColor: 0x5e5042, foundationAccent: 0x42382d, trimColor: 0x3b2a1d, doorColor: 0x332216 }
];

function _hashSeedIndex(seed, modulo) {
    let h = 2166136261;
    const str = String(seed || 'building');
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0) % modulo;
}

/**
 * Generates shared wall/roof/foundation/trim/accent/window/door materials for settlement buildings.
 */
export function createCultureBuildingSkin(culture = null, { style = 'vernacular', seed = 'building', texSize = 64 } = {}) {
    const resolvedTex = Math.max(64, texSize || 64);
    const palette = VILLAGE_BUILDING_PALETTES[_hashSeedIndex(seed, VILLAGE_BUILDING_PALETTES.length)];
    const isTimberFrame = palette.wallSkin === 'half_timber';
    const wallMaterial = createMaterialSkin({
        skinKind: isTimberFrame ? 'speckle' : palette.wallSkin,
        color: isTimberFrame ? 0xe8dec8 : palette.wallColor,
        accent: isTimberFrame ? 0xd4c7ad : palette.wallAccent,
        texSize: resolvedTex,
        seed: `${seed}:wall`
    });
    const groundStoneMaterial = createMaterialSkin({
        skinKind: 'ashlar_stone',
        color: palette.foundationColor || 0x736352,
        accent: palette.foundationAccent || 0x524538,
        texSize: resolvedTex,
        seed: `${seed}:ground-stone`
    });
    const timberMaterial = createMaterialSkin({
        skinKind: 'grain',
        color: 0x362417,
        texSize: resolvedTex,
        seed: `${seed}:timber`
    });
    const roofMaterial = createMaterialSkin({
        skinKind: palette.roofSkin,
        color: palette.roofColor,
        accent: palette.roofAccent,
        texSize: resolvedTex,
        seed: `${seed}:roof`
    });
    const foundationMaterial = createMaterialSkin({
        skinKind: 'ashlar_stone',
        color: palette.foundationColor || 0x6b5a48,
        accent: palette.foundationAccent || 0x4d4032,
        texSize: resolvedTex,
        seed: `${seed}:foundation`
    });
    const trimMaterial = createMaterialSkin({
        skinKind: 'grain',
        color: palette.trimColor,
        texSize,
        seed: `${seed}:trim`
    });
    const accentMaterial = createMaterialSkin({
        skinKind: palette.roofSkin,
        color: palette.roofColor,
        accent: palette.roofAccent,
        texSize,
        seed: `${seed}:accent`
    });
    const windowMaterial = new THREE.MeshPhongMaterial({
        color: 0x2c4257,
        emissive: 0x1b2430,
        specular: 0xaaccff,
        shininess: 85
    });
    const doorMaterial = createMaterialSkin({
        skinKind: 'grain',
        color: palette.doorColor || 0x5c3a21,
        texSize,
        seed: `${seed}:door`
    });

    return {
        isTimberFrame,
        wallMaterial,
        groundStoneMaterial,
        timberMaterial,
        roofMaterial,
        foundationMaterial,
        trimMaterial,
        accentMaterial,
        windowMaterial,
        doorMaterial
    };
}
