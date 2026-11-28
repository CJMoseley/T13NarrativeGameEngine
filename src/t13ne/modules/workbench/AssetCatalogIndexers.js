/**
 * @module Modules/Workbench/AssetCatalogIndexers
 * @description Non-destructive offline indexers for 3D models (`public/data/models`) and audio assets
 * (`public/media/audio`), emitting versioned manifests with mesh/audio metrics, fast edge-chunk duplicate
 * fingerprints, and explicit license/provenance status.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { computeNominativeGeometry, normalizeT13Tags } from '../codex/T13TagTaxonomy.js';

export const MODEL_CATALOG_FORMAT = 't13-model-catalog';
export const AUDIO_CATALOG_FORMAT = 't13-audio-catalog';
export const ASSET_CATALOG_SCHEMA_VERSION = 1;

export const MODEL_EXTENSIONS = Object.freeze(['.obj', '.fbx', '.gltf', '.glb']);
export const AUDIO_EXTENSIONS = Object.freeze(['.wav', '.mp3', '.ogg', '.webm', '.flac']);

const VTT_TARGET_SIZE_BY_ROLE = Object.freeze({
    'set-piece': 2.4,
    prop: 1.2,
    vehicle: 2.6,
    item: 0.9,
    avatar: 1.4,
    celestial: 2.0
});

/**
 * Derives full canonical T13 taxonomy tags (`genres`, `eras`, `scopes`, `types`, `facets`, `geometry`, `data`)
 * for an indexed 3D model path + role.
 */
export function classifyModelT13Tags(relPath, metrics = {}, vttRole = 'prop') {
    const norm = toPosix(relPath);
    const lower = norm.toLowerCase();
    const baseName = path.parse(norm).name;
    const geometry = computeNominativeGeometry(baseName) || computeNominativeGeometry(norm.split('/')[0]) || null;

    const genres = new Set();
    const eras = new Set();
    const scopes = new Set();
    const types = new Set();
    const facets = new Set();
    const data = new Set();

    // Medieval / Fantasy / Castle / House / Swords
    if (/(medieval|fantasy|castle|banner|arch|sword|modular-fantasy)/.test(lower)) {
        genres.add('fantasy');
        genres.add('historical');
        if (/(castle|ruin|crypt|dungeon|gothic|vampire)/.test(lower)) {
            genres.add('dark-fantasy');
            genres.add('gothic-horror');
            data.add('fortress');
            data.add('stone');
        }
        eras.add('medieval');
        scopes.add('multi');
        facets.add('Burden');
        facets.add(/(sword|weapon|shield|armour|armor)/.test(lower) ? 'Trial' : 'Craft');
        data.add('medieval');
    }

    // Sci-Fi Station / Hallways / Fighting Stage / Optics / Materials / Engines
    if (/(station|sci[-_ ]?fi|futuristic|riser|cyclone|laser|ray|turret|corridor|hallway|fighting-stage|materials-pack|machine-parts|source\/|door)/.test(lower)) {
        genres.add('sci-fi');
        genres.add('science-fiction');
        eras.add('future');
        eras.add('human-space');
        scopes.add('multi');
        facets.add('Trial');
        facets.add('Craft');
        facets.add('Yonder');
        if (lower.startsWith('station/') || /station|corridor|hallway|balcony|floor|wall|door/.test(lower)) {
            data.add('station');
            data.add('structure');
        }
    }

    // Ships / Space / Spacecraft / Junkyard
    if (/(ship|spaceship|spacecraft|starfighter|junk-yard|cosmonaut|space-suit)/.test(lower) || lower.startsWith('space/')) {
        genres.add('space-opera');
        genres.add('sci-fi');
        eras.add('future');
        eras.add('egression');
        eras.add('human-space');
        scopes.add('multi');
        facets.add('Yonder');
        facets.add('Zeal');
        facets.add('Trial');
        if (/(ship|spaceship|spacecraft|starfighter)/.test(lower)) {
            data.add('ship');
            data.add('vehicle');
        }
    }

    // Alien Plants / Weird Flora
    if (/(alien-plants|alien|xeno)/.test(lower)) {
        genres.add('weird');
        genres.add('sci-fantasy');
        genres.add('science-fiction');
        eras.add('timeless');
        eras.add('future');
        scopes.add('multi');
        facets.add('Nature');
        facets.add('Wyrd');
        facets.add('Enigma');
        data.add('flora');
        data.add('alien');
    }

    // Terrestrial Trees / Forest / Foliage
    if (/(forest|tree-pack|polygonal-foliage|foliage|cypress|bush)/.test(lower)) {
        genres.add('core');
        eras.add('timeless');
        scopes.add('omni');
        facets.add('Nature');
        data.add('flora');
        data.add('wilderness');
    }

    // Contemporary Furniture / Accommodations Buildings
    if (/(furniture|accommodations|apartment|chair|table|bed|cabinet|sofa|desk)/.test(lower)) {
        genres.add('contemporary');
        genres.add('core');
        eras.add('modern');
        eras.add('timeless');
        scopes.add('omni');
        facets.add('Craft');
        facets.add('Burden');
        if (/accommodations|building|house/.test(lower)) {
            data.add('structure');
            data.add('urban');
        } else {
            data.add('furniture');
            data.add('interior');
        }
    }

    // Celestial Bodies
    if (/(moon|sun|solar|asteroid|planet)/.test(lower)) {
        genres.add('core');
        genres.add('space-opera');
        eras.add('timeless');
        scopes.add('omni');
        facets.add('Awe');
        facets.add('Yonder');
        data.add('celestial');
        data.add('space');
    }

    // Military / Weapons / Jet Engines / Tanks
    if (/(tank|gun|rifle|pistol|launcher|armored|turret|jet-engine|sword)/.test(lower)) {
        genres.add('war');
        if (!genres.has('fantasy')) genres.add('sci-fi');
        eras.add(genres.has('fantasy') ? 'medieval' : 'modern');
        if (!genres.has('fantasy')) eras.add('future');
        scopes.add('multi');
        facets.add('Trial');
        facets.add('Fury');
        data.add(/(tank|jet-engine|plane)/.test(lower) ? 'vehicle' : 'weapon');
    }

    // Character Rigs / Robots / Space Suits
    if (/(minecraft|robot|suit|avatar|cosmonaut)/.test(lower)) {
        types.add('characters');
        types.add('extras');
        genres.add(genres.size ? 'sci-fi' : 'genre-mashup');
        if (eras.size === 0) eras.add('timeless');
        scopes.add('multi');
        facets.add('Craft');
        facets.add('Trial');
        data.add('avatar');
    }

    // Development / Abstract Test Spheres & Discoballs
    if (/^(ball|symmetrical-abstract-ball|pretty-simple-discoball)/.test(lower)) {
        genres.add('xp');
        eras.add('unknown');
        scopes.add('dev');
        facets.add('Wyrd');
        facets.add('Enigma');
        data.add('abstract');
    }

    // Entity Types & Architectural Set-Piece Role
    if (vttRole === 'set-piece') {
        types.add('locations');
        types.add('desc');
        if (!scopes.has('dev')) scopes.add('location');
        data.add('structure');
    } else if (!types.has('characters')) {
        types.add('desc');
    }
    if (vttRole && vttRole !== 'prop') data.add(vttRole);

    // Universal Fallbacks
    if (genres.size === 0) genres.add('core');
    if (eras.size === 0) eras.add('timeless');
    if (scopes.size === 0) scopes.add('multi');
    if (facets.size === 0) facets.add('Craft');

    return normalizeT13Tags({
        genres: Array.from(genres),
        eras: Array.from(eras),
        scopes: Array.from(scopes),
        types: Array.from(types),
        facets: Array.from(facets),
        geometry,
        data: Array.from(data)
    });
}

/**
 * Classifies an indexed 3D model path + metrics into VTT set-dressing metadata
 * (role, canonical T13 tags, sibling .mtl URL, polygon budget, and normalized tabletop scale).
 */
export function classifyModelForVTT(relPath, metrics = {}, options = {}) {
    const norm = toPosix(relPath);
    const lower = norm.toLowerCase();
    const webPrefix = (options.webPrefix ?? '/data/models').replace(/\/$/, '');

    // Role inference
    let vttRole = 'prop';
    if (/(moon|sun|solar|asteroid|planet)/.test(lower)) {
        vttRole = 'celestial';
    } else if (/(minecraft|robot|suit|avatar|cosmonaut)/.test(lower)) {
        vttRole = 'avatar';
    } else if (/(ship|tank|plane|turret|hover|cyclone|vehicle)/.test(lower)) {
        vttRole = 'vehicle';
    } else if (/(sword|gun|rifle|pistol|launcher)/.test(lower)) {
        vttRole = 'item';
    } else if (
        /(wall|arch|tower|house|floor|corridor|hallway|door|balcony|pillar|stairs|roof|bridge|stage|environment|accommodations|building)/.test(lower)
        || lower.startsWith('medieval/')
        || lower.startsWith('station/')
    ) {
        if (/(banner|furniture|chair|table|bed|barrel|crate|chest|lamp|candle|tree|bush|plant|rock)/.test(lower)) {
            vttRole = 'prop';
        } else {
            vttRole = 'set-piece';
        }
    }

    const tags = classifyModelT13Tags(norm, metrics, vttRole);

    const targetSize = VTT_TARGET_SIZE_BY_ROLE[vttRole] ?? 1.4;
    const sizeArr = metrics?.bounds?.size;
    const maxDim = Array.isArray(sizeArr) ? Math.max(...sizeArr.filter(Number.isFinite), 0) : 0;
    const suggestedScale = maxDim > 0
        ? Number(Math.max(0.01, Math.min(50, targetSize / maxDim)).toFixed(4))
        : 1;

    let mtlPath = null;
    if (metrics?.mtllib && typeof metrics.mtllib === 'string') {
        const dir = toPosix(path.dirname(norm));
        const cleanMtl = metrics.mtllib.trim();
        mtlPath = `${webPrefix}/${dir && dir !== '.' ? `${dir}/` : ''}${cleanMtl}`;
    }

    const triCount = Number(metrics?.triangles || 0);
    const polyBudgetOk = !triCount || triCount <= 15000;
    const fmt = String(metrics?.format || path.extname(norm).slice(1)).toLowerCase();
    const vttReady = ['obj', 'glb', 'gltf', 'fbx'].includes(fmt) && polyBudgetOk;

    return {
        vttRole,
        targetSize,
        suggestedScale,
        mtlPath,
        polyBudgetOk,
        vttReady,
        tags
    };
}

/**
 * Derives full canonical T13 taxonomy tags for an audio sample/loop/track/stem.
 */
export function classifyAudioT13Tags(relPath, hints = {}) {
    const norm = toPosix(relPath);
    const lower = norm.toLowerCase();
    const baseName = path.parse(norm).name;
    const geometry = computeNominativeGeometry(baseName) || null;

    const genres = new Set();
    const eras = new Set();
    const scopes = new Set(['multi']);
    const types = new Set(['diegesis']);
    const facets = new Set();
    const data = new Set();

    if (hints.category) data.add(String(hints.category).toLowerCase());
    if (hints.isLoop) data.add('loop');

    if (/(synthwave|grid racer|future bass|cyber|serum|vaporwave|electronic|bass|trap|drum|lead|chord|synth)/.test(lower)) {
        genres.add(/(synthwave|grid racer|cyber)/.test(lower) ? 'cyberpunk' : 'sci-fi');
        genres.add('sci-fi');
        eras.add('future');
        facets.add('Zeal');
        facets.add('Inertia');
        data.add('synth');
    }
    if (/(suspense|dark|horror|creepy|eerie|doom|ominous|haunt|scream|monster)/.test(lower)) {
        genres.add('horror');
        genres.add('weird');
        eras.add('timeless');
        facets.add('Enigma');
        facets.add('Miasma');
        data.add('suspense');
    }
    if (/(ambient|dreamy|cassette|atmosphere|downtempo|lo-?fi|pad|drift|wind|water|swamp|rain|forest|bird|nature)/.test(lower)) {
        genres.add('core');
        if (/(dreamy|cassette|atmosphere)/.test(lower)) genres.add('weird');
        eras.add('timeless');
        facets.add(/(wind|water|swamp|rain|forest|bird|nature)/.test(lower) ? 'Nature' : 'Quiet');
        facets.add('Awe');
        data.add('ambient');
    }
    if (/(epic|metal|war|battle|impact|riser|downlifter|hybrid|explosion|laser|sword|gun)/.test(lower)) {
        genres.add('war');
        genres.add('fantasy');
        genres.add('sci-fi');
        eras.add('timeless');
        facets.add('Fury');
        facets.add('Trial');
        data.add('action');
    }
    if (/(funk|disco|pop|hip hop|rnb|guitar|vocal|melod|crazy)/.test(lower)) {
        genres.add('contemporary');
        eras.add('modern');
        facets.add('Liberty');
        facets.add('Jeer');
        data.add('contemporary');
    }

    if (genres.size === 0) {
        genres.add('core');
        scopes.clear();
        scopes.add('omni');
    }
    if (eras.size === 0) eras.add('timeless');
    if (facets.size === 0) facets.add('Awe');

    return normalizeT13Tags({
        genres: Array.from(genres),
        eras: Array.from(eras),
        scopes: Array.from(scopes),
        types: Array.from(types),
        facets: Array.from(facets),
        geometry,
        data: Array.from(data)
    });
}

function toPosix(p) {
    return String(p || '').split(path.sep).join('/');
}

function normalizeSlugTokens(str) {
    return String(str || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
}

/**
 * Parses Sketchfab / markdown attribution lines (`credits.md`) into matchable provenance entries.
 */
export function parseCreditsMarkdown(markdownText = '') {
    const entries = [];
    const lines = String(markdownText || '').split(/\r?\n/);
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        // Format: "Title" (https://...) by Author is licensed under LicenseName (http://...).
        const m = line.match(/^"(.+?)"\s*\((https?:\/\/[^)]+)\)\s+by\s+(.+?)\s+is\s+licensed\s+under\s+(.+?)\s*(?:\((https?:\/\/[^)]+)\))?\.?$/i);
        if (m) {
            const title = m[1].trim();
            const sourceUrl = m[2].trim();
            const author = m[3].trim();
            const rawLic = m[4].trim();
            const licenseUrl = m[5]?.trim() || null;
            const license = /creative commons attribution/i.test(rawLic) && licenseUrl?.includes('/by/4.0')
                ? 'CC-BY-4.0'
                : rawLic;
            entries.push({
                title,
                tokens: normalizeSlugTokens(title),
                author,
                license,
                licenseUrl,
                sourceUrl,
                creditLine: line
            });
        } else if (line.length > 8) {
            entries.push({
                title: line.slice(0, 80),
                tokens: normalizeSlugTokens(line),
                author: null,
                license: 'Declared (see credits.md)',
                licenseUrl: null,
                sourceUrl: null,
                creditLine: line
            });
        }
    }
    return entries;
}

function matchCreditEntry(relPath, credits = []) {
    if (!credits.length) return null;
    const parts = toPosix(relPath).split('/');
    const packFolder = parts.length > 1 ? parts[0] : parts[0];
    const folderClean = packFolder.replace(/\s*\(\d+\)$/, '');
    const folderTokens = normalizeSlugTokens(folderClean);
    const fileTokens = normalizeSlugTokens(path.parse(relPath).name);
    const searchTokens = new Set([...folderTokens, ...fileTokens]);

    let best = null;
    let bestScore = 0;
    for (const entry of credits) {
        if (!entry.tokens.length) continue;
        const folderCompact = folderTokens.join('');
        const titleCompact = entry.tokens.join('');
        let overlap = 0;
        for (const t of entry.tokens) {
            if (searchTokens.has(t)) overlap++;
        }
        const ratio = overlap / entry.tokens.length;
        const exactPackMatch = folderCompact.length >= 4 && (titleCompact.includes(folderCompact) || folderCompact.includes(titleCompact));
        const score = exactPackMatch ? 10 + ratio : (overlap >= 2 && ratio >= 0.5 ? overlap + ratio : 0);
        if (score > bestScore) {
            bestScore = score;
            best = entry;
        }
    }
    return best;
}

/**
 * Computes a deterministic content fingerprint without reading multi-GB media directories into RAM:
 * - Files <= 256 KB (or fullHash: true): full SHA-256
 * - Larger files: SHA-256 over (byteSize + first 64 KB + last 64 KB)
 */
export function computeFastFileFingerprint(filePath, { fullHash = false } = {}) {
    const stat = fs.statSync(filePath);
    const size = stat.size;
    if (fullHash || size <= 256 * 1024) {
        const hash = crypto.createHash('sha256');
        const fd = fs.openSync(filePath, 'r');
        try {
            const buf = Buffer.allocUnsafe(65536);
            let bytesRead;
            while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
                hash.update(buf.subarray(0, bytesRead));
            }
        } finally {
            fs.closeSync(fd);
        }
        return { algorithm: 'sha256', bytes: size, digest: hash.digest('hex') };
    }

    const chunk = 65536;
    const head = Buffer.allocUnsafe(chunk);
    const tail = Buffer.allocUnsafe(chunk);
    const fd = fs.openSync(filePath, 'r');
    try {
        const hRead = fs.readSync(fd, head, 0, chunk, 0);
        const tRead = fs.readSync(fd, tail, 0, chunk, Math.max(0, size - chunk));
        const hash = crypto.createHash('sha256');
        hash.update(`edge-v1:${size}:`);
        hash.update(head.subarray(0, hRead));
        hash.update(tail.subarray(0, tRead));
        return { algorithm: 'edge-sha256', bytes: size, digest: hash.digest('hex') };
    } finally {
        fs.closeSync(fd);
    }
}

export function parseObjMetrics(filePath) {
    const text = fs.readFileSync(filePath, 'utf8');
    const lines = text.split(/\r?\n/);
    let vertices = 0;
    let normals = 0;
    let uvs = 0;
    let faces = 0;
    let triangles = 0;
    const groups = new Set();
    const materials = new Set();
    let mtllib = null;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];

    for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        if (line.startsWith('v ')) {
            vertices++;
            const parts = line.split(/\s+/);
            const x = Number(parts[1]), y = Number(parts[2]), z = Number(parts[3]);
            if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
                if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
                if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
                if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
            }
        } else if (line.startsWith('vn ')) {
            normals++;
        } else if (line.startsWith('vt ')) {
            uvs++;
        } else if (line.startsWith('f ')) {
            faces++;
            const verts = line.slice(2).trim().split(/\s+/).filter(Boolean);
            if (verts.length >= 3) triangles += verts.length - 2;
        } else if (line.startsWith('g ') || line.startsWith('o ')) {
            const name = line.slice(2).trim();
            if (name) groups.add(name);
        } else if (line.startsWith('usemtl ')) {
            const mat = line.slice(7).trim();
            if (mat) materials.add(mat);
        } else if (line.startsWith('mtllib ')) {
            mtllib = line.slice(7).trim();
        }
    }

    const validBounds = Number.isFinite(min[0]);
    return {
        format: 'obj',
        vertices,
        normals,
        uvs,
        faces,
        triangles,
        groups: groups.size,
        materials: Array.from(materials),
        mtllib,
        bounds: validBounds ? {
            min: min.map(n => Number(n.toFixed(4))),
            max: max.map(n => Number(n.toFixed(4))),
            size: [0, 1, 2].map(i => Number((max[i] - min[i]).toFixed(4)))
        } : null
    };
}

export function parseGltfOrGlbMetrics(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    let json = null;
    if (ext === '.glb') {
        const buf = fs.readFileSync(filePath);
        if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) {
            return { format: 'glb', error: 'Invalid GLB magic header' };
        }
        const chunkLen = buf.readUInt32LE(12);
        const chunkType = buf.readUInt32LE(16);
        if (chunkType !== 0x4e4f534a || 20 + chunkLen > buf.length) {
            return { format: 'glb', error: 'Missing GLB JSON chunk' };
        }
        json = JSON.parse(buf.toString('utf8', 20, 20 + chunkLen));
    } else {
        json = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }

    const meshes = Array.isArray(json.meshes) ? json.meshes : [];
    const accessors = Array.isArray(json.accessors) ? json.accessors : [];
    let primitiveCount = 0;
    let triangleCount = 0;
    let vertexCount = 0;

    for (const mesh of meshes) {
        for (const prim of (mesh.primitives || [])) {
            primitiveCount++;
            const posIdx = prim.attributes?.POSITION;
            if (Number.isInteger(posIdx) && accessors[posIdx]) {
                vertexCount += Number(accessors[posIdx].count || 0);
            }
            if (Number.isInteger(prim.indices) && accessors[prim.indices]) {
                triangleCount += Math.floor(Number(accessors[prim.indices].count || 0) / 3);
            } else if (Number.isInteger(posIdx) && accessors[posIdx]) {
                triangleCount += Math.floor(Number(accessors[posIdx].count || 0) / 3);
            }
        }
    }

    return {
        format: ext.slice(1),
        meshCount: meshes.length,
        primitiveCount,
        vertices: vertexCount,
        triangles: triangleCount,
        materialCount: Array.isArray(json.materials) ? json.materials.length : 0,
        animationCount: Array.isArray(json.animations) ? json.animations.length : 0,
        nodeCount: Array.isArray(json.nodes) ? json.nodes.length : 0,
        generator: json.asset?.generator || null,
        copyright: json.asset?.copyright || null
    };
}

export function parseFbxHeaderMetrics(filePath) {
    const fd = fs.openSync(filePath, 'r');
    const head = Buffer.allocUnsafe(256);
    let bytesRead = 0;
    try {
        bytesRead = fs.readSync(fd, head, 0, 256, 0);
    } finally {
        fs.closeSync(fd);
    }
    const slice = head.subarray(0, bytesRead);
    const sig = slice.toString('ascii', 0, Math.min(21, bytesRead));
    if (sig.startsWith('Kaydara FBX Binary')) {
        const fbxVersion = bytesRead >= 27 ? slice.readUInt32LE(23) : null;
        return { format: 'fbx', encoding: 'binary', fbxVersion };
    }
    const text = slice.toString('utf8');
    return {
        format: 'fbx',
        encoding: text.includes('FBXHeaderExtension') || text.startsWith(';') ? 'ascii' : 'unknown',
        fbxVersion: null
    };
}

export function parseWavHeader(filePath) {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(16384);
    let len = 0;
    try {
        len = fs.readSync(fd, buf, 0, buf.length, 0);
    } finally {
        fs.closeSync(fd);
    }
    if (len < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
        return { format: 'wav', validHeader: false };
    }

    let offset = 12;
    let audioFormat = null;
    let channels = null;
    let sampleRate = null;
    let byteRate = null;
    let bitsPerSample = null;
    let dataBytes = null;

    while (offset + 8 <= len) {
        const chunkId = buf.toString('ascii', offset, offset + 4);
        const chunkSize = buf.readUInt32LE(offset + 4);
        const dataStart = offset + 8;
        if (chunkId === 'fmt ' && dataStart + 16 <= len) {
            audioFormat = buf.readUInt16LE(dataStart);
            channels = buf.readUInt16LE(dataStart + 2);
            sampleRate = buf.readUInt32LE(dataStart + 4);
            byteRate = buf.readUInt32LE(dataStart + 8);
            bitsPerSample = buf.readUInt16LE(dataStart + 14);
        } else if (chunkId === 'data') {
            dataBytes = chunkSize;
            break;
        }
        offset = dataStart + chunkSize + (chunkSize % 2);
    }

    const durationSec = byteRate && dataBytes ? Number((dataBytes / byteRate).toFixed(3)) : null;
    return {
        format: 'wav',
        validHeader: true,
        audioFormat,
        channels,
        sampleRate,
        byteRate,
        bitsPerSample,
        dataBytes,
        durationSec
    };
}

function findPackLicenseFile(startDir, rootDir) {
    let dir = startDir;
    while (dir && dir.length >= rootDir.length) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
            if (e.isFile() && /^(license|copying|attribution|credits)/i.test(e.name)) {
                return path.join(dir, e.name);
            }
        }
        if (dir === rootDir) break;
        dir = path.dirname(dir);
    }
    return null;
}

function collectFiles(rootDir, exts) {
    const out = [];
    const walk = (dir) => {
        if (!fs.existsSync(dir)) return;
        const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        for (const e of entries) {
            if (e.name.startsWith('.') || e.name === 'node_modules') continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) walk(full);
            else if (exts.includes(path.extname(e.name).toLowerCase())) out.push(full);
        }
    };
    walk(rootDir);
    return out;
}

function detectSiblingTextures(modelFilePath) {
    const dir = path.dirname(modelFilePath);
    const parent = path.dirname(dir);
    const dirsToCheck = new Set([dir, path.join(dir, 'textures'), path.join(parent, 'textures')]);
    const textures = [];
    for (const d of dirsToCheck) {
        if (!fs.existsSync(d)) continue;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            if (e.isFile() && /\.(png|jpe?g|webp|tga|bmp)$/i.test(e.name)) {
                textures.push(e.name);
            }
        }
    }
    return textures.length;
}

/**
 * Non-destructively indexes a directory tree of 3D models (.obj, .fbx, .gltf, .glb).
 */
export function indexModelsDirectory(rootDir, options = {}) {
    const absRoot = path.resolve(rootDir);
    if (!fs.existsSync(absRoot)) {
        throw new Error(`Models directory not found: ${absRoot}`);
    }
    const creditsPath = path.join(absRoot, 'credits.md');
    const credits = fs.existsSync(creditsPath)
        ? parseCreditsMarkdown(fs.readFileSync(creditsPath, 'utf8'))
        : [];

    const files = collectFiles(absRoot, MODEL_EXTENSIONS);
    const webPrefix = options.webPrefix ?? '/data/models';
    const items = {};
    const formatCounts = {};
    const vttRoleCounts = {};
    const genreCounts = {};
    const eraCounts = {};
    const scopeCounts = {};
    const typeCounts = {};
    const facetCounts = {};
    const byDigest = new Map();
    let totalBytes = 0;
    let attributedCount = 0;
    let unverifiedCount = 0;

    const bump = (map, arr) => {
        for (const k of arr || []) map[k] = (map[k] || 0) + 1;
    };

    for (const fullPath of files) {
        const rel = toPosix(path.relative(absRoot, fullPath));
        const ext = path.extname(fullPath).toLowerCase();
        const fp = computeFastFileFingerprint(fullPath, { fullHash: Boolean(options.fullHash) });
        totalBytes += fp.bytes;
        formatCounts[ext.slice(1)] = (formatCounts[ext.slice(1)] || 0) + 1;

        let metrics;
        try {
            if (ext === '.obj') metrics = parseObjMetrics(fullPath);
            else if (ext === '.gltf' || ext === '.glb') metrics = parseGltfOrGlbMetrics(fullPath);
            else metrics = parseFbxHeaderMetrics(fullPath);
        } catch (err) {
            metrics = { format: ext.slice(1), parseError: err.message };
        }

        const matchedCredit = matchCreditEntry(rel, credits);
        const siblingLicense = findPackLicenseFile(path.dirname(fullPath), absRoot);
        let provenance;
        if (matchedCredit) {
            attributedCount++;
            provenance = {
                status: 'attributed',
                license: matchedCredit.license,
                author: matchedCredit.author,
                sourceUrl: matchedCredit.sourceUrl,
                creditLine: matchedCredit.creditLine
            };
        } else if (metrics.copyright) {
            attributedCount++;
            provenance = {
                status: 'declared',
                license: metrics.copyright,
                author: null,
                sourceUrl: null
            };
        } else if (siblingLicense && path.resolve(siblingLicense) !== path.resolve(creditsPath)) {
            attributedCount++;
            provenance = {
                status: 'declared',
                license: `See ${toPosix(path.relative(absRoot, siblingLicense))}`,
                author: null,
                sourceUrl: null
            };
        } else {
            unverifiedCount++;
            provenance = {
                status: 'unverified-needs-review',
                license: null,
                author: null,
                sourceUrl: null
            };
        }

        const id = rel.toLowerCase().replace(/[^a-z0-9/]+/g, '_');
        const classified = classifyModelForVTT(rel, metrics, { webPrefix });
        const { tags, ...vttMeta } = classified;
        vttRoleCounts[vttMeta.vttRole] = (vttRoleCounts[vttMeta.vttRole] || 0) + 1;
        bump(genreCounts, tags.genres);
        bump(eraCounts, tags.eras);
        bump(scopeCounts, tags.scopes);
        bump(typeCounts, tags.types);
        bump(facetCounts, tags.facets);
        items[id] = {
            id,
            name: path.parse(fullPath).name,
            relativePath: rel,
            path: `${webPrefix.replace(/\/$/, '')}/${rel}`,
            bytes: fp.bytes,
            fingerprint: fp,
            metrics,
            textureCount: detectSiblingTextures(fullPath),
            tags,
            vtt: vttMeta,
            provenance
        };

        const list = byDigest.get(fp.digest) || [];
        list.push(rel);
        byDigest.set(fp.digest, list);
    }

    const duplicates = [];
    for (const [digest, paths] of byDigest.entries()) {
        if (paths.length > 1) {
            duplicates.push({ digest, count: paths.length, paths });
        }
    }

    return {
        format: MODEL_CATALOG_FORMAT,
        schemaVersion: ASSET_CATALOG_SCHEMA_VERSION,
        generatedAt: new Date().toISOString(),
        rootRelativePath: toPosix(options.rootRelativePath || 'public/data/models'),
        summary: {
            totalModels: files.length,
            totalBytes,
            formatCounts,
            vttRoleCounts,
            genreCounts,
            eraCounts,
            scopeCounts,
            typeCounts,
            facetCounts,
            duplicateGroups: duplicates.length,
            attributedCount,
            unverifiedCount
        },
        duplicates,
        items
    };
}

function inferAudioCategoryAndHints(relPath) {
    const norm = toPosix(relPath);
    const parts = norm.split('/');
    const top = parts.length > 1 ? parts[0].toLowerCase() : 'samples';
    let category = 'samples';
    if (top.includes('loop')) category = 'loops';
    else if (top.includes('track')) category = 'tracks';
    else if (top.includes('stem')) category = 'stems';
    else if (top.includes('sequence')) category = 'sequences';

    const bpmMatch = norm.match(/(?:^|[^0-9])(\d{2,3})\s*bpm|bpm[\s_-]*(\d{2,3})/i);
    const bpm = bpmMatch ? Number(bpmMatch[1] || bpmMatch[2]) : null;
    const isLoop = category === 'loops' || /loop/i.test(norm) || Boolean(bpm);
    return { category, bpm, isLoop };
}

/**
 * Non-destructively indexes an audio directory tree (.wav, .mp3, .ogg, .webm, .flac).
 */
export function indexAudioDirectory(rootDir, options = {}) {
    const absRoot = path.resolve(rootDir);
    if (!fs.existsSync(absRoot)) {
        throw new Error(`Audio directory not found: ${absRoot}`);
    }
    const existingSamples = options.existingManifest?.samples || {};
    const existingByPath = new Map();
    for (const s of Object.values(existingSamples)) {
        if (s?.path) existingByPath.set(s.path, s);
    }
    const files = collectFiles(absRoot, AUDIO_EXTENSIONS);
    const webPrefix = options.webPrefix ?? '/media/audio';

    const items = {};
    const formatCounts = {};
    const categoryCounts = {};
    const genreCounts = {};
    const eraCounts = {};
    const facetCounts = {};
    const byDigest = new Map();
    const licenseCache = new Map();
    let totalBytes = 0;
    let attributedCount = 0;
    let unverifiedCount = 0;

    for (const fullPath of files) {
        const rel = toPosix(path.relative(absRoot, fullPath));
        const ext = path.extname(fullPath).toLowerCase();
        const fp = computeFastFileFingerprint(fullPath, { fullHash: Boolean(options.fullHash) });
        totalBytes += fp.bytes;
        formatCounts[ext.slice(1)] = (formatCounts[ext.slice(1)] || 0) + 1;

        const { category, bpm, isLoop } = inferAudioCategoryAndHints(rel);
        categoryCounts[category] = (categoryCounts[category] || 0) + 1;

        let metrics = { format: ext.slice(1) };
        if (ext === '.wav') {
            try {
                metrics = parseWavHeader(fullPath);
            } catch (err) {
                metrics = { format: 'wav', parseError: err.message };
            }
        }

        const dir = path.dirname(fullPath);
        if (!licenseCache.has(dir)) {
            licenseCache.set(dir, findPackLicenseFile(dir, absRoot));
        }
        const licFile = licenseCache.get(dir);
        let provenance;
        if (licFile) {
            attributedCount++;
            provenance = {
                status: 'declared',
                license: `See ${toPosix(path.relative(absRoot, licFile))}`
            };
        } else {
            unverifiedCount++;
            provenance = {
                status: 'unverified-needs-review',
                license: null
            };
        }

        const webPath = `${webPrefix.replace(/\/$/, '')}/${rel}`;
        const existingEntry = existingByPath.get(webPath);
        const id = rel.toLowerCase().replace(/[^a-z0-9/]+/g, '_');
        const tags = classifyAudioT13Tags(rel, { category, bpm, isLoop });
        for (const g of tags.genres) genreCounts[g] = (genreCounts[g] || 0) + 1;
        for (const e of tags.eras) eraCounts[e] = (eraCounts[e] || 0) + 1;
        for (const f of tags.facets) facetCounts[f] = (facetCounts[f] || 0) + 1;

        items[id] = {
            id,
            name: path.parse(fullPath).name,
            relativePath: rel,
            path: webPath,
            category,
            bytes: fp.bytes,
            fingerprint: fp,
            tags,
            metrics: {
                ...metrics,
                ...(bpm ? { bpm } : {}),
                isLoop
            },
            ...(existingEntry?.analysis ? { analysis: existingEntry.analysis } : {}),
            provenance
        };

        const list = byDigest.get(fp.digest) || [];
        list.push(rel);
        byDigest.set(fp.digest, list);
    }

    const duplicates = [];
    for (const [digest, paths] of byDigest.entries()) {
        if (paths.length > 1) {
            duplicates.push({ digest, count: paths.length, paths });
        }
    }

    return {
        format: AUDIO_CATALOG_FORMAT,
        schemaVersion: ASSET_CATALOG_SCHEMA_VERSION,
        generatedAt: new Date().toISOString(),
        rootRelativePath: toPosix(options.rootRelativePath || 'public/media/audio'),
        summary: {
            totalFiles: files.length,
            totalBytes,
            formatCounts,
            categoryCounts,
            genreCounts,
            eraCounts,
            facetCounts,
            duplicateGroups: duplicates.length,
            attributedCount,
            unverifiedCount
        },
        duplicates,
        items
    };
}
