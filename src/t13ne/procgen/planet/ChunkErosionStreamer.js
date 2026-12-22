/**
 * @module Procgen/Planet/ChunkErosionStreamer
 * @description Wave 7: Deterministic streaming chunk hydrology, talus slumping,
 * D8 micro-gully carving & alluvial deposition, and closed-basin evaporite/tholin tagging.
 */

import ProcGen from '../ProcGen.js';

const FLUID_PROFILES = Object.freeze({
    water: { talusSlope: 0.72, slumpRate: 0.24, gullyRate: 0.08, depositRate: 0.14, basinTag: 'evaporite' },
    brine: { talusSlope: 0.68, slumpRate: 0.22, gullyRate: 0.07, depositRate: 0.16, basinTag: 'evaporite' },
    methane: { talusSlope: 0.54, slumpRate: 0.18, gullyRate: 0.06, depositRate: 0.12, basinTag: 'tholin' },
    ammonia: { talusSlope: 0.60, slumpRate: 0.20, gullyRate: 0.065, depositRate: 0.13, basinTag: 'tholin' },
    lava: { talusSlope: 0.95, slumpRate: 0.12, gullyRate: 0.04, depositRate: 0.22, basinTag: 'basalt_crust' },
    none: { talusSlope: 1.05, slumpRate: 0.10, gullyRate: 0.0, depositRate: 0.05, basinTag: 'mineral_crust' }
});

const D8_OFFSETS = [
    [-1, -1, Math.SQRT2], [0, -1, 1], [1, -1, Math.SQRT2],
    [-1, 0, 1],                     [1, 0, 1],
    [-1, 1, Math.SQRT2],  [0, 1, 1],  [1, 1, Math.SQRT2]
];

export class ChunkErosionStreamer {
    /**
     * @param {object} [options]
     * @param {number} [options.maxChunks=64]
     * @param {number} [options.chunkSize=32]
     * @param {number} [options.resolution=17]
     */
    constructor(options = {}) {
        this.maxChunks = Math.max(1, Number(options.maxChunks) || 64);
        this.defaultChunkSize = Math.max(4, Number(options.chunkSize) || 32);
        this.defaultResolution = Math.max(4, Number(options.resolution) || 17);
        this.cache = new Map();
    }

    _cacheKey(worldSeed, chunkX, chunkZ, resolution, chunkSize, fluidType) {
        return `${worldSeed}:${chunkX}:${chunkZ}:${resolution}:${chunkSize}:${fluidType}`;
    }

    _touchLRU(key, value) {
        if (this.cache.has(key)) {
            this.cache.delete(key);
        } else if (this.cache.size >= this.maxChunks) {
            const oldestKey = this.cache.keys().next().value;
            this.cache.delete(oldestKey);
        }
        this.cache.set(key, value);
    }

    clearCache() {
        this.cache.clear();
    }

    /**
     * Stream and deterministically erode a terrain chunk.
     * @param {object} surfaceGenerator - PlanetSurfaceGenerator instance
     * @param {number} chunkX
     * @param {number} chunkZ
     * @param {object} [options]
     */
    streamChunk(surfaceGenerator, chunkX, chunkZ, options = {}) {
        const chunkSize = Math.max(4, Number(options.chunkSize) || this.defaultChunkSize);
        const resolution = Math.max(4, Number(options.resolution) || this.defaultResolution);
        const worldSeed = options.worldSeed
            ?? surfaceGenerator?.planetData?.seed
            ?? (surfaceGenerator?.planetData?.seeds ? surfaceGenerator.planetData.seeds.join(',') : 't13-world');
        const fluidType = String(
            options.fluidType
            ?? surfaceGenerator?.planetData?.hydrosphere?.fluidType
            ?? 'water'
        ).toLowerCase();

        const key = this._cacheKey(worldSeed, chunkX, chunkZ, resolution, chunkSize, fluidType);
        if (this.cache.has(key)) {
            const cached = this.cache.get(key);
            this._touchLRU(key, cached);
            return cached;
        }

        const seed = ProcGen.deriveSeed(worldSeed, 'chunk-hydrology', chunkX, chunkZ);
        const prng = ProcGen.createPRNG(seed);
        const profile = FLUID_PROFILES[fluidType] || FLUID_PROFILES.water;

        const count = resolution * resolution;
        const heights = new Float32Array(count);
        const sediment = new Float32Array(count);
        const flowAccum = new Float32Array(count);
        const surfaceTags = new Array(count).fill(null);

        const originX = chunkX * chunkSize;
        const originZ = chunkZ * chunkSize;
        const cellSize = chunkSize / (resolution - 1);

        // 1. Sample base heightfield
        for (let gz = 0; gz < resolution; gz++) {
            const wz = originZ + gz * cellSize;
            for (let gx = 0; gx < resolution; gx++) {
                const wx = originX + gx * cellSize;
                const idx = gz * resolution + gx;
                heights[idx] = surfaceGenerator.getTerrainHeight(wx, wz);
                flowAccum[idx] = 1.0;
            }
        }

        // 2. Fluid-specific talus slumping (2 deterministic passes)
        const maxDiff = profile.talusSlope * cellSize;
        const slumpIterations = Math.max(1, Number(options.slumpIterations) || 2);
        for (let iter = 0; iter < slumpIterations; iter++) {
            for (let gz = 1; gz < resolution - 1; gz++) {
                for (let gx = 1; gx < resolution - 1; gx++) {
                    const idx = gz * resolution + gx;
                    const h = heights[idx];
                    let steepestIdx = -1;
                    let steepestDrop = 0;

                    for (let d = 0; d < D8_OFFSETS.length; d++) {
                        const [dx, dz, distMul] = D8_OFFSETS[d];
                        const nIdx = (gz + dz) * resolution + (gx + dx);
                        const drop = (h - heights[nIdx]) / distMul;
                        if (drop > steepestDrop) {
                            steepestDrop = drop;
                            steepestIdx = nIdx;
                        }
                    }

                    if (steepestIdx >= 0 && steepestDrop > maxDiff) {
                        const excess = (steepestDrop - maxDiff) * profile.slumpRate;
                        heights[idx] -= excess;
                        heights[steepestIdx] += excess * 0.85;
                        sediment[steepestIdx] += excess * 0.85;
                    }
                }
            }
        }

        // 3. D8 flow routing, micro-gully carving & alluvial deposition
        const order = new Array(count);
        for (let i = 0; i < count; i++) order[i] = i;
        order.sort((a, b) => heights[b] - heights[a]);

        const closedBasins = [];
        for (let k = 0; k < order.length; k++) {
            const idx = order[k];
            const gx = idx % resolution;
            const gz = (idx - gx) / resolution;
            const h = heights[idx];

            let bestIdx = -1;
            let bestSlope = 0;
            for (let d = 0; d < D8_OFFSETS.length; d++) {
                const [dx, dz, distMul] = D8_OFFSETS[d];
                const nx = gx + dx;
                const nz = gz + dz;
                if (nx < 0 || nx >= resolution || nz < 0 || nz >= resolution) continue;
                const nIdx = nz * resolution + nx;
                const slope = (h - heights[nIdx]) / (cellSize * distMul);
                if (slope > bestSlope) {
                    bestSlope = slope;
                    bestIdx = nIdx;
                }
            }

            if (bestIdx >= 0) {
                flowAccum[bestIdx] += flowAccum[idx];
                if (profile.gullyRate > 0 && flowAccum[idx] > 2.5 && bestSlope > 0.08) {
                    const jitter = 0.85 + prng.nextDouble() * 0.3;
                    const carve = Math.min(0.45, Math.sqrt(flowAccum[idx]) * profile.gullyRate * jitter);
                    heights[idx] -= carve;
                    sediment[bestIdx] += carve * profile.depositRate;
                    surfaceTags[idx] = 'micro_gully';
                } else if (sediment[idx] > 0.02 && bestSlope < 0.05) {
                    const dep = Math.min(sediment[idx], 0.35);
                    heights[idx] += dep;
                    sediment[idx] -= dep;
                    if (!surfaceTags[idx]) surfaceTags[idx] = 'alluvial_fan';
                }
            } else if (gx > 0 && gx < resolution - 1 && gz > 0 && gz < resolution - 1) {
                // Interior closed basin (local minimum)
                surfaceTags[idx] = profile.basinTag;
                closedBasins.push({
                    gx,
                    gz,
                    x: originX + gx * cellSize,
                    z: originZ + gz * cellSize,
                    elevation: h,
                    tag: profile.basinTag
                });
            }
        }

        const chunk = {
            chunkX,
            chunkZ,
            chunkSize,
            resolution,
            cellSize,
            originX,
            originZ,
            fluidType,
            seed,
            heights,
            sediment,
            flowAccum,
            surfaceTags,
            closedBasins
        };

        this._touchLRU(key, chunk);
        return chunk;
    }
}

export default ChunkErosionStreamer;
