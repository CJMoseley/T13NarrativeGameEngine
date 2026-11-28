/**
 * @module Modules/VTT/VTTModelAssetLoader
 * @description Cached 3D external model asset loader (.obj/.mtl, .gltf/.glb, .fbx) and
 * deterministic Location theme-to-model perimeter set-dressing planner for the 3D VTT.
 */

import * as THREE from 'three';
import { computeNominativeGeometry, normalizeT13Tags, scoreT13TagAffinity } from '../codex/T13TagTaxonomy.js';

export const PRESET_T13_TAGS = Object.freeze({
    'bayou-nest': {
        genres: ['weird', 'horror', 'contemporary'],
        eras: ['modern'],
        scopes: ['location'],
        types: ['locations'],
        facets: ['Nature', 'Yonder', 'Enigma', 'Miasma'],
        data: ['flora', 'wilderness', 'alien'],
        preferredRoles: ['prop', 'set-piece']
    },
    'vampire-castle': {
        genres: ['gothic-horror', 'dark-fantasy', 'fantasy'],
        eras: ['medieval', 'victorian'],
        scopes: ['location'],
        types: ['locations'],
        facets: ['Burden', 'Yonder', 'Rook', 'Miasma'],
        data: ['fortress', 'structure', 'medieval', 'stone'],
        preferredRoles: ['set-piece', 'prop']
    },
    'orichalcum-bridge': {
        genres: ['sci-fantasy', 'fantasy', 'weird'],
        eras: ['timeless'],
        scopes: ['location'],
        types: ['locations'],
        facets: ['Trial', 'Inertia', 'Yonder'],
        data: ['structure', 'medieval', 'station'],
        preferredRoles: ['set-piece', 'prop']
    },
    'rented-apartment': {
        genres: ['contemporary', 'urban-fantasy'],
        eras: ['modern'],
        scopes: ['location'],
        types: ['locations'],
        facets: ['Craft', 'Yonder', 'Burden'],
        data: ['furniture', 'interior', 'urban'],
        preferredRoles: ['prop', 'set-piece']
    },
    'outpost-courtyard': {
        genres: ['sci-fantasy', 'fantasy', 'sci-fi'],
        eras: ['timeless'],
        scopes: ['location'],
        types: ['locations'],
        facets: ['Burden', 'Trial', 'Yonder'],
        data: ['structure', 'station', 'medieval'],
        preferredRoles: ['set-piece', 'prop']
    },
    'starship-deck': {
        genres: ['space-opera', 'sci-fi', 'science-fiction'],
        eras: ['future', 'human-space'],
        scopes: ['location'],
        types: ['locations'],
        facets: ['Trial', 'Craft', 'Yonder'],
        data: ['station', 'structure', 'ship'],
        preferredRoles: ['set-piece', 'prop']
    },
    'cavern-floor': {
        genres: ['weird', 'dark-fantasy', 'sci-fantasy'],
        eras: ['timeless'],
        scopes: ['location'],
        types: ['locations'],
        facets: ['Nature', 'Wyrd', 'Enigma'],
        data: ['flora', 'alien', 'stone'],
        preferredRoles: ['prop', 'set-piece']
    },
    'flat-grid': {
        genres: [],
        eras: [],
        scopes: [],
        types: [],
        facets: [],
        data: [],
        preferredRoles: []
    }
});

const TEMPLATE_CACHE = new Map();

function hashStr(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
}

function seededRand(seedStr) {
    let state = hashStr(String(seedStr || 'vtt'));
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function buildTargetTagsForLocation(locationOrPreset, presetId) {
    const presetConf = PRESET_T13_TAGS[presetId] || PRESET_T13_TAGS['outpost-courtyard'];
    if (!locationOrPreset || typeof locationOrPreset === 'string') {
        return normalizeT13Tags(presetConf);
    }
    const rawTags = locationOrPreset.tags || {};
    const extraFacets = [];
    if (locationOrPreset.formationIncarna) extraFacets.push(locationOrPreset.formationIncarna);
    if (locationOrPreset.incarna) extraFacets.push(locationOrPreset.incarna);
    const geometry = rawTags.geometry
        ?? locationOrPreset.geometry?.GeometryNumber
        ?? (locationOrPreset.name ? computeNominativeGeometry(locationOrPreset.name) : null);

    return normalizeT13Tags({
        genres: rawTags.genres?.length ? rawTags.genres : presetConf.genres,
        eras: rawTags.eras?.length ? rawTags.eras : presetConf.eras,
        scopes: rawTags.scopes?.length ? rawTags.scopes : presetConf.scopes,
        types: rawTags.types?.length ? rawTags.types : presetConf.types,
        facets: [...(rawTags.facets || []), ...extraFacets].length
            ? [...(rawTags.facets || []), ...extraFacets]
            : presetConf.facets,
        data: rawTags.data?.length ? rawTags.data : presetConf.data,
        geometry
    });
}

/**
 * Pure deterministic planner choosing non-duplicate, poly-budgeted catalog models
 * matched to a Location's canonical T13 Genre/Era/Scope/Type/Facet/Geometry/Data tags
 * and placing them around the arena perimeter (leaving |x| <= 34%W and |z| <= 34%H clear).
 */
export function selectCatalogSetPiecesForLocation(locationOrPreset, modelCatalog, {
    width = 20,
    height = 20,
    maxProps = 8,
    seed = 'vtt-dress'
} = {}) {
    if (!modelCatalog?.items || typeof modelCatalog.items !== 'object') return [];

    const presetId = typeof locationOrPreset === 'string'
        ? locationOrPreset
        : (locationOrPreset?.environmentPreset || locationOrPreset?.presetId || 'outpost-courtyard');

    const hasExplicitLocTags = Boolean(locationOrPreset && typeof locationOrPreset === 'object' && locationOrPreset.tags);
    if (presetId === 'flat-grid' && !hasExplicitLocTags) return [];

    const presetConf = PRESET_T13_TAGS[presetId] || PRESET_T13_TAGS['outpost-courtyard'];
    const targetTags = buildTargetTagsForLocation(locationOrPreset, presetId);
    const preferredRoles = presetConf.preferredRoles.length ? presetConf.preferredRoles : ['set-piece', 'prop'];

    const allItems = Object.values(modelCatalog.items);
    const seenDigests = new Set();
    const candidates = [];

    for (const item of allItems) {
        const vtt = item?.vtt;
        if (!vtt?.vttReady || !vtt?.polyBudgetOk) continue;
        if (!['set-piece', 'prop'].includes(vtt.vttRole)) continue;
        if (item.metrics?.format === 'fbx') {
            // Prefer lightweight OBJ/GLB/GLTF first when auto-dressing
            continue;
        }
        const itemTags = item.tags || vtt.tags;
        if (!itemTags) continue;

        const affinity = scoreT13TagAffinity(itemTags, targetTags, { includeDevelopment: false });
        if (!affinity.eligible || affinity.score <= 0) continue;

        const digest = item.fingerprint?.digest || item.path;
        if (seenDigests.has(digest)) continue;
        seenDigests.add(digest);

        const roleBonus = vtt.vttRole === preferredRoles[0] ? 1.5 : 0.5;
        candidates.push({ item, itemTags, score: Number((affinity.score + roleBonus).toFixed(2)) });
    }

    if (!candidates.length) return [];

    candidates.sort((a, b) => (b.score - a.score) || a.item.relativePath.localeCompare(b.item.relativePath));

    const rand = seededRand(`${seed}:${presetId}`);
    const hw = Math.max(4, width * 0.5);
    const hh = Math.max(4, height * 0.5);
    const rx = hw * 0.85;
    const rz = hh * 0.85;

    // Fixed perimeter anchor slots guaranteed outside central arena (|x| > 34%W or |z| > 34%H)
    const anchors = [
        [-rx, -rz],
        [rx, -rz],
        [-rx, rz],
        [rx, rz],
        [0, -rz * 0.94],
        [0, rz * 0.94],
        [-rx * 0.94, 0],
        [rx * 0.94, 0],
        [-rx * 0.52, -rz * 0.92],
        [rx * 0.52, -rz * 0.92],
        [-rx * 0.52, rz * 0.92],
        [rx * 0.52, rz * 0.92]
    ];

    const count = Math.min(maxProps, anchors.length);
    const pool = candidates.slice(0, Math.max(count * 2, 12));
    const placements = [];

    for (let i = 0; i < count; i++) {
        const chosen = pool[Math.floor(rand() * pool.length) % pool.length];
        const picked = chosen.item;
        const pickedTags = chosen.itemTags;
        const [ax, az] = anchors[i];
        const rotationY = Math.atan2(-ax, -az);
        placements.push({
            assetId: picked.id,
            name: picked.name,
            modelUrl: picked.path,
            mtlUrl: picked.vtt?.mtlPath || null,
            format: picked.metrics?.format || 'obj',
            targetSize: picked.vtt?.targetSize ?? 1.8,
            vttRole: picked.vtt?.vttRole || 'set-piece',
            incarna: pickedTags?.facets?.[0] || 'Burden',
            tags: pickedTags,
            position: { x: Number(ax.toFixed(2)), y: 0, z: Number(az.toFixed(2)) },
            rotationY: Number(rotationY.toFixed(3))
        });
    }
    return placements;
}

function normalizeLoadedModelToGroup(loadedObj, assetSpec = {}) {
    const wrapper = new THREE.Group();
    wrapper.name = `vtt-model-${assetSpec.assetId || assetSpec.name || 'asset'}`;

    loadedObj.traverse?.((node) => {
        if (!node.isMesh) return;
        const srcMats = Array.isArray(node.material) ? node.material : [node.material];
        const lambertMats = srcMats.map((m) => {
            if (!m) return new THREE.MeshLambertMaterial({ color: 0x9ca3af });
            if (m.type === 'MeshLambertMaterial') return m;
            return new THREE.MeshLambertMaterial({
                color: m.color ? m.color.clone() : 0xbcb8c8,
                map: m.map || null,
                transparent: Boolean(m.transparent),
                opacity: Number.isFinite(m.opacity) ? m.opacity : 1,
                side: m.side ?? THREE.FrontSide
            });
        });
        node.material = Array.isArray(node.material) ? lambertMats : lambertMats[0];
    });

    const targetSize = Number(assetSpec.targetSize) > 0 ? Number(assetSpec.targetSize) : 1.6;
    const box = new THREE.Box3().setFromObject(loadedObj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = targetSize / maxDim;

    loadedObj.scale.multiplyScalar(scale);
    loadedObj.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    wrapper.add(loadedObj);
    wrapper.userData.modelUrl = assetSpec.modelUrl || null;
    wrapper.userData.assetId = assetSpec.assetId || null;
    return wrapper;
}

function buildHeadlessFallbackGroup(assetSpec = {}) {
    const group = new THREE.Group();
    group.name = `vtt-model-fallback-${assetSpec.assetId || 'asset'}`;
    const s = Math.max(0.4, Math.min(3.2, Number(assetSpec.targetSize) || 1.4));
    const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(s * 0.7, s * 0.9, s * 0.7),
        new THREE.MeshLambertMaterial({ color: 0x8c734b })
    );
    mesh.position.y = (s * 0.9) * 0.5;
    group.add(mesh);
    group.userData.modelAssetFallback = true;
    group.userData.modelUrl = assetSpec.modelUrl || null;
    group.userData.assetId = assetSpec.assetId || null;
    return group;
}

/**
 * Loads an external 3D model (.obj+.mtl, .gltf/.glb, .fbx) with in-memory template cloning,
 * MeshLambertMaterial normalization, and headless/offline Node-safe fallback.
 */
export async function loadVTTModelAsset(assetSpec = {}) {
    const modelUrl = assetSpec?.modelUrl || assetSpec?.path;
    if (!modelUrl || typeof window === 'undefined' || typeof fetch === 'undefined') {
        return buildHeadlessFallbackGroup(assetSpec);
    }

    const cacheKey = `${modelUrl}|${assetSpec.mtlUrl || ''}|${assetSpec.targetSize || ''}`;
    if (TEMPLATE_CACHE.has(cacheKey)) {
        return TEMPLATE_CACHE.get(cacheKey).clone(true);
    }

    const ext = String(assetSpec.format || modelUrl.split('.').pop() || '').toLowerCase().replace(/^\./, '');
    try {
        let rootObj = null;
        if (ext === 'obj') {
            const [{ OBJLoader }, { MTLLoader }] = await Promise.all([
                import('three/examples/jsm/loaders/OBJLoader.js'),
                import('three/examples/jsm/loaders/MTLLoader.js')
            ]);
            const objLoader = new OBJLoader();
            if (assetSpec.mtlUrl) {
                try {
                    const mtlLoader = new MTLLoader();
                    const resPath = assetSpec.mtlUrl.slice(0, assetSpec.mtlUrl.lastIndexOf('/') + 1);
                    mtlLoader.setResourcePath(resPath);
                    const materials = await mtlLoader.loadAsync(assetSpec.mtlUrl);
                    materials.preload();
                    objLoader.setMaterials(materials);
                } catch {
                    // Continue with default Lambert material if .mtl fails
                }
            }
            rootObj = await objLoader.loadAsync(modelUrl);
        } else if (ext === 'glb' || ext === 'gltf') {
            const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
            const gltf = await new GLTFLoader().loadAsync(modelUrl);
            rootObj = gltf.scene || gltf.scenes?.[0] || null;
        } else if (ext === 'fbx') {
            const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
            rootObj = await new FBXLoader().loadAsync(modelUrl);
        }

        if (!rootObj) return buildHeadlessFallbackGroup(assetSpec);
        const normalized = normalizeLoadedModelToGroup(rootObj, assetSpec);
        TEMPLATE_CACHE.set(cacheKey, normalized);
        return normalized.clone(true);
    } catch {
        return buildHeadlessFallbackGroup(assetSpec);
    }
}

export function clearModelAssetCache() {
    TEMPLATE_CACHE.clear();
}
