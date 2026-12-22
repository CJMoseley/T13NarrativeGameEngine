import Logger from '../../core/Logger.js';
import ProcGen from '../ProcGen.js';
import { evaluateRoadGrading, evaluatePadGrading, evaluateLandUseHeightModulation } from './TerrainRoadAndGrading.js';
import { ChunkErosionStreamer } from './ChunkErosionStreamer.js';
import {
    simulateUniversalPlanet,
    evaluateCrustalReliefAt,
    evaluateChunkHydrologyDelta
} from './UniversalPlanetaryModel.js';

export class PlanetSurfaceGenerator {
    constructor(planetData, procGen) {
        const funcName = 'PlanetSurfaceGenerator.constructor';
        Logger.start(funcName);
        this.planetData = planetData;
        this.procGen = procGen || ProcGen;
        this.seed = planetData?.seed ?? planetData?.name ?? 'unnamed-planet';
        this.worldSize = 1000;
        this.biome = this.resolveBiome();
        this.waterLevel = this.biome.waterLevel;
        this.roadCorridors = [];
        this.flattenPads = [];
        this.landUseGrid = null;
        this.planetaryModel = planetData?.planetaryModel || (
            (planetData?.enableRegimeRelief || Array.isArray(planetData?.regimeTags))
                ? simulateUniversalPlanet({
                    name: planetData?.name,
                    seed: this.seed,
                    typeHint: planetData?.type,
                    regimeTags: planetData?.regimeTags
                }, { gridWidth: 24, gridHeight: 12, plateCount: 24 })
                : null
        );
        this.requirementVector = planetData?.requirementVector || this.planetaryModel?.requirementVector || null;
        this.regimeTags = planetData?.regimeTags || this.planetaryModel?.requirementVector?.regime_tags || [];
        this.crustalRelief = this.planetaryModel?.relief || null;
        this.hydrologyModel = this.planetaryModel?.hydrology || null;
        this.noiseOffset = (1 + Math.floor(this.procGen.create32PRNG(
            this.procGen.deriveSeed(this.seed, 'terrain-offset')
        ).nextDouble() * 99999)) * 0.01;
        this.craters = this.generateCraters(this.biome.craters);
        this.rocks = this.generateRocks(this.biome.rockCount);
        this.features = this.generateFeatures();
        this.pointsOfInterest = this.generatePointsOfInterest();
        Logger.message(`PlanetSurfaceGenerator initialized with ${this.craters.length} craters, ${this.rocks.length} rocks, and ${this.pointsOfInterest.length} points of interest.`);
        Logger.end(funcName);
    }

    resolveBiome() {
        const type = String(this.planetData?.type || '').toLowerCase();
        const profiles = {
            terrestrial: { name: 'terrestrial', worldClass: 'earth', hasOcean: false, amplitude: 18, waterLevel: -4, treeDensity: 0.72, craters: 0, rockCount: 65, liquid: 0x2a7fb8 },
            fantasy_woodland: { name: 'fantasy_woodland', worldClass: 'fantasy', hasOcean: false, amplitude: 20, waterLevel: -4, treeDensity: 0.85, craters: 0, rockCount: 70, liquid: 0x2d8b8b },
            fungal_wilds: { name: 'fungal_wilds', worldClass: 'fantasy', hasOcean: false, amplitude: 36, waterLevel: -5, treeDensity: 0.85, craters: 8, rockCount: 120, liquid: 0x4b4e8c },
            alien_crystal: { name: 'alien_crystal', worldClass: 'alien', hasOcean: false, amplitude: 48, waterLevel: -10, treeDensity: 0.38, craters: 16, rockCount: 190, liquid: 0x3b8ea5 },
            alien_mycelial: { name: 'alien_mycelial', worldClass: 'alien', hasOcean: false, amplitude: 39, waterLevel: -4, treeDensity: 0.78, craters: 12, rockCount: 140, liquid: 0x5d3d7a },
            alien_tentacle: { name: 'alien_tentacle', worldClass: 'alien', hasOcean: false, amplitude: 46, waterLevel: -8, treeDensity: 0.55, craters: 14, rockCount: 165, liquid: 0x396b5c },
            ocean: { name: 'ocean', worldClass: 'earth', hasOcean: true, amplitude: 31, waterLevel: 4, treeDensity: 0.25, craters: 7, rockCount: 85, liquid: 0x1c5680 },
            ice: { name: 'ice', worldClass: 'earth', hasOcean: false, amplitude: 37, waterLevel: -12, treeDensity: 0.1, craters: 12, rockCount: 160, liquid: 0x91cbe8 },
            volcanic: { name: 'volcanic', worldClass: 'alien', hasOcean: false, amplitude: 58, waterLevel: -24, treeDensity: 0.02, craters: 34, rockCount: 230, liquid: 0xd53a12 },
            desert: { name: 'desert', worldClass: 'earth', hasOcean: false, amplitude: 34, waterLevel: -31, treeDensity: 0.06, craters: 15, rockCount: 175, liquid: 0x295e83 },
            barren: { name: 'barren', worldClass: 'alien', hasOcean: false, amplitude: 45, waterLevel: -40, treeDensity: 0.01, craters: 28, rockCount: 220, liquid: 0x3a4c5a }
        };
        if (type.includes('fantasy_woodland') || type.includes('woodland') || type.includes('fantasy')) return profiles.fantasy_woodland;
        if (type.includes('fungal')) return profiles.fungal_wilds;
        if (type.includes('alien_crystal') || type.includes('crystal')) return profiles.alien_crystal;
        if (type.includes('alien_mycelial') || type.includes('mycelial')) return profiles.alien_mycelial;
        if (type.includes('alien_tentacle') || type.includes('tentacle')) return profiles.alien_tentacle;
        if (type.includes('ocean')) return profiles.ocean;
        if (type.includes('ice')) return profiles.ice;
        if (type.includes('volcanic') || type.includes('lava')) return profiles.volcanic;
        if (type.includes('desert') || type.includes('arid')) return profiles.desert;
        if (type.includes('barren') || type.includes('rock')) return profiles.barren;
        return profiles.terrestrial;
    }

    setLandUseGrid(grid) {
        this.landUseGrid = grid || null;
    }

    addRoadCorridor(road) {
        if (road) this.roadCorridors.push(road);
    }

    addFlattenPad(pad) {
        if (pad) this.flattenPads.push(pad);
    }

    getRequirementVector() {
        return this.requirementVector;
    }

    getCrustalMode() {
        return this.crustalRelief?.crustalMode || null;
    }

    getTerrainHeight(x, z) {
        const baseOffset = (this.biome.hasOcean || this.planetData?.hasOcean === true) ? 0 : 12;
        const ridgeMask = Math.max(0, this.procGen.simplex2D(x * 0.0018 + this.noiseOffset, z * 0.0018 - this.noiseOffset));
        const ridge = Math.pow(1 - Math.abs(this.procGen.simplex2D(x * 0.0042 - this.noiseOffset, z * 0.0042 + this.noiseOffset)), 2);
        const broad = this.procGen.simplex2D(x * 0.0055 + this.noiseOffset, z * 0.0055 - this.noiseOffset);
        const mid = this.procGen.simplex2D(x * 0.014 - this.noiseOffset, z * 0.014 + this.noiseOffset);
        const detail = this.procGen.simplex2D(x * 0.036 + this.noiseOffset, z * 0.036 - 3.1);
        const fine = this.procGen.simplex2D(x * 0.09 + this.noiseOffset, z * 0.09 + 7.3);
        let height = baseOffset + broad * (this.biome.amplitude * 0.60) + mid * (this.biome.amplitude * 0.25) + detail * (this.biome.amplitude * 0.10) + fine * (this.biome.amplitude * 0.05) + ridgeMask * ridge * this.biome.amplitude * 1.35;
        if (this.crustalRelief && (this.planetData?.enableRegimeRelief || this.planetData?.planetaryModel)) {
            const half = (this.worldSize || 1000) * 0.5;
            const u = Math.max(0, Math.min(1, (x + half) / (this.worldSize || 1000)));
            const v = Math.max(0, Math.min(1, (z + half) / (this.worldSize || 1000)));
            height += evaluateCrustalReliefAt(this.crustalRelief, u, v) * (this.biome.amplitude * 0.35);
            height += evaluateChunkHydrologyDelta(this.hydrologyModel, u, v) * 4.0;
        }
        for (const mountain of (this.features || []).filter(feature => feature.type === 'mountain_range')) {
            const distance = Math.hypot(x - mountain.x, z - mountain.z);
            if (distance < mountain.radius) {
                const ridge = Math.pow(1 - distance / mountain.radius, 1.8);
                const roughness = (this.procGen.simplex2D(x * 0.035, z * 0.035) + 1) * 0.5;
                height += mountain.height * ridge * (0.45 + roughness * 0.55);
            }
        }
        for (const valley of (this.features || []).filter(feature => feature.type === 'valley')) {
            const dx = (x - valley.x) / valley.radiusX;
            const dz = (z - valley.z) / valley.radiusZ;
            const distance = Math.sqrt(dx * dx + dz * dz);
            if (distance < 1) height -= valley.depth * Math.pow(1 - distance, 1.4);
        }
        for (const plain of (this.features || []).filter(feature => feature.type === 'plain')) {
            const distance = Math.hypot(x - plain.x, z - plain.z);
            if (distance < plain.radius) {
                const blend = Math.pow(1 - distance / plain.radius, 0.8) * 0.62;
                height = height * (1 - blend) + (this.waterLevel + 8) * blend;
            }
        }
        // Add craters
        for (const crater of this.craters) {
            const dx = x - crater.x;
            const dz = z - crater.z;
            const distance = Math.sqrt(dx * dx + dz * dz);
            if (distance < crater.radius) {
                height -= crater.depth * (1 - distance / crater.radius);
            }
        }

        if (this.landUseGrid) {
            height = evaluateLandUseHeightModulation(x, z, height, this.landUseGrid, this.waterLevel, this.procGen);
        }

        for (const lake of (this.features || []).filter(feature => feature.type === 'lake')) {
            const dx = (x - lake.x) / (lake.radiusX || 1);
            const dz = (z - lake.z) / (lake.radiusZ || 1);
            const rim = Math.hypot(dx, dz);
            if (rim < 1.25) {
                const t = Math.max(0, Math.min(1, (1.25 - rim) / 0.35));
                const smooth = t * t * (3 - 2 * t);
                const basinY = (lake.level ?? this.waterLevel) - 2.4;
                height = height * (1 - smooth) + Math.min(height, basinY) * smooth;
            }
        }

        const insideFlattenPad = (this.flattenPads || []).some(
            p => p && p.flattenGround !== false && Math.hypot(x - p.x, z - p.z) <= (p.radius ?? 6)
        );
        if (!this._skipRiverCarve && !insideFlattenPad) {
            for (const river of (this.features || []).filter(feature => feature.type === 'river')) {
                const bedR = Math.max((river.width ?? 3) * 0.65, 2.8);
                const bankR = bedR + Math.max((river.width ?? 3) * 1.1, 5.5);
                let bestDist = Infinity;
                let bestWaterY = this.waterLevel;
                for (let i = 0; i < river.points.length - 1; i++) {
                    const a = river.points[i];
                    const b = river.points[i + 1];
                    const segDx = b.x - a.x;
                    const segDz = b.z - a.z;
                    const lenSq = segDx * segDx + segDz * segDz;
                    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * segDx + (z - a.z) * segDz) / lenSq)) : 0;
                    const projX = a.x + t * segDx;
                    const projZ = a.z + t * segDz;
                    const distance = Math.hypot(x - projX, z - projZ);
                    if (distance < bestDist) {
                        bestDist = distance;
                        bestWaterY = (a.y ?? this.waterLevel) + ((b.y ?? this.waterLevel) - (a.y ?? this.waterLevel)) * t - 0.35;
                    }
                }
                if (bestDist < bankR) {
                    const u = Math.max(0, Math.min(1, (bestDist - bedR) / Math.max(0.01, bankR - bedR)));
                    const s = u * u * (3 - 2 * u);
                    const bedY = bestWaterY - 1.35;
                    height = Math.min(height, bedY * (1 - s) + height * s);
                }
            }
        }

        height = evaluatePadGrading(x, z, height, this.flattenPads);
        height = evaluateRoadGrading(x, z, height, this.roadCorridors);

        return height;
    }

    /**
     * Wave 7: Stream a deterministically eroded chunk heightfield with LRU caching.
     * @param {number} chunkX
     * @param {number} chunkZ
     * @param {object} [options]
     */
    streamChunkHeightfield(chunkX, chunkZ, options = {}) {
        if (!this.chunkErosionStreamer) {
            this.chunkErosionStreamer = new ChunkErosionStreamer({
                maxChunks: options.maxChunks ?? 64
            });
        }
        return this.chunkErosionStreamer.streamChunk(this, chunkX, chunkZ, options);
    }

    recomputeRiverProfiles() {
        this._skipRiverCarve = true;
        try {
            for (const river of (this.features || []).filter(f => f.type === 'river')) {
                const pts = river.points || [];
                const updated = [];
                for (let i = 0; i < pts.length; i++) {
                    const p = pts[i];
                    const rawY = this.getTerrainHeight(p.x, p.z);
                    const prevY = updated.length > 0 ? updated[updated.length - 1].y : rawY;
                    const inLake = this.isInLakeOrSea(p.x, p.z, 0);
                    if (i > 0 && (inLake || rawY <= this.waterLevel + 0.25)) {
                        updated.push({ x: p.x, z: p.z, y: Math.min(prevY, Math.max(this.waterLevel, rawY)) });
                        break;
                    }
                    updated.push({ x: p.x, z: p.z, y: i === 0 ? rawY : Math.min(prevY, rawY) });
                }
                if (updated.length >= 2) {
                    river.points = updated;
                }
            }
        } finally {
            this._skipRiverCarve = false;
        }
    }

    getGeologyAt(x, z) {
        // Regional bedrock geology province (0..5): red sandstone, golden gritstone, dark slate/basalt,
        // warm pink-brown granite, brown fieldstone/shale, occasional warm buff limestone
        const n = this.procGen.simplex2D(x * 0.0024 + this.noiseOffset * 1.7, z * 0.0024 - this.noiseOffset * 1.3);
        const n2 = this.procGen.simplex2D(x * 0.0061 - 11.3, z * 0.0061 + 7.9) * 0.25;
        const val = Math.max(0, Math.min(0.999, (n + n2 + 1) * 0.5));
        const provinces = [
            { id: 'sandstone', color: 0x9c583e, accent: 0x753e29 },
            { id: 'gritstone', color: 0xa67e4e, accent: 0x805e35 },
            { id: 'slate', color: 0x3e434c, accent: 0x2a2e35 },
            { id: 'granite', color: 0x8a675a, accent: 0x66493f },
            { id: 'fieldstone', color: 0x695947, accent: 0x4a3e31 },
            { id: 'limestone', color: 0x9c9280, accent: 0x7a7162 }
        ];
        const lerpHex = (c0, c1, t) => {
            const r0 = (c0 >> 16) & 255, g0 = (c0 >> 8) & 255, b0 = c0 & 255;
            const r1 = (c1 >> 16) & 255, g1 = (c1 >> 8) & 255, b1 = c1 & 255;
            const r = Math.round(r0 + (r1 - r0) * t);
            const g = Math.round(g0 + (g1 - g0) * t);
            const b = Math.round(b0 + (b1 - b0) * t);
            return (r << 16) | (g << 8) | b;
        };
        const scaled = val * (provinces.length - 1);
        const i0 = Math.floor(scaled);
        const i1 = Math.min(provinces.length - 1, i0 + 1);
        const f = scaled - i0;
        const s = f * f * (3 - 2 * f);
        return {
            id: provinces[Math.round(scaled)].id,
            color: lerpHex(provinces[i0].color, provinces[i1].color, s),
            accent: lerpHex(provinces[i0].accent, provinces[i1].accent, s)
        };
    }

    getSlope(x, z) {
        return Math.hypot(
            this.getTerrainHeight(x + 2, z) - this.getTerrainHeight(x - 2, z),
            this.getTerrainHeight(x, z + 2) - this.getTerrainHeight(x, z - 2)
        ) / 4;
    }

    isNearRiver(x, z, margin = 3) {
        for (const river of (this.features || []).filter(f => f.type === 'river')) {
            const pts = river.points || [];
            const threshold = (river.width ?? 3) + margin;
            for (let i = 0; i < pts.length - 1; i++) {
                if (distanceToSegment(x, z, pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z) < threshold) {
                    return true;
                }
            }
        }
        return false;
    }

    isNearRoad(x, z, margin = 3) {
        for (const road of (this.roadCorridors || [])) {
            const pts = road?.points || [];
            const threshold = (road.width ?? 4.2) * 0.5 + margin;
            for (let i = 0; i < pts.length - 1; i++) {
                if (distanceToSegment(x, z, pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z) < threshold) {
                    return true;
                }
            }
        }
        return false;
    }

    isInLakeOrSea(x, z, margin = 1.0) {
        for (const lake of (this.features || []).filter(f => f.type === 'lake')) {
            const rx = (lake.radiusX || 1) + margin;
            const rz = (lake.radiusZ || 1) + margin;
            const dx = (x - lake.x) / rx;
            const dz = (z - lake.z) / rz;
            if (dx * dx + dz * dz < 1) return true;
        }
        return this.getTerrainHeight(x, z) <= this.waterLevel + margin;
    }

    getDensity(x, z) {
        let density = this.procGen.simplex2D(x * 0.004 + this.noiseOffset + 100, z * 0.004 - this.noiseOffset + 100);
        for (const woodland of (this.features || []).filter(feature =>
            feature.type === 'grove' || feature.type === 'forest'
        )) {
            if (Math.hypot(x - woodland.x, z - woodland.z) < woodland.radius) {
                density = Math.max(density, woodland.type === 'forest' ? 0.88 : 0.68);
            }
        }
        return density;
    }

    generateCraters(count) {
        const funcName = 'PlanetSurfaceGenerator.generateCraters';
        Logger.start(funcName, { count });
        const craters = [];
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        for (let i = 0; i < count; i++) {
            craters.push({
                x: (this.procGen.createPRNG([...seeds, i, 0.1].join(',')).nextDouble() - 0.5) * 500,
                z: (this.procGen.createPRNG([...seeds, i, 0.2].join(',')).nextDouble() - 0.5) * 500,
                radius: this.procGen.createPRNG([...seeds, i, 0.3].join(',')).nextDouble() * 20 + 10,
                depth: this.procGen.createPRNG([...seeds, i, 0.4].join(',')).nextDouble() * 10 + 5,
            });
        }
        Logger.end(funcName, `Generated ${craters.length} craters.`);
        return craters;
    }
    generateRocks(count) {
        const funcName = 'PlanetSurfaceGenerator.generateRocks';
        Logger.start(funcName, { count });
        const rocks = [];
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        const span = (this.worldSize || 1000) * 0.86;
        for (let i = 0; i < count; i++) {
            const kindRoll = this.procGen.createPRNG(this.procGen.deriveSeed(this.seed, 'rock', i, 'kind')).nextDouble();
            const rx = (this.procGen.createPRNG([...seeds, i, 0.5].join(',')).nextDouble() - 0.5) * span;
            const rz = (this.procGen.createPRNG([...seeds, i, 0.6].join(',')).nextDouble() - 0.5) * span;
            const kinds = this.biome.name === 'volcanic'
                ? ['basalt', 'obsidian', 'scoria']
                : this.biome.name === 'ice'
                    ? ['ice', 'slate', 'granite']
                    : this.biome.worldClass === 'earth'
                        ? ['sandstone', 'gritstone', 'slate', 'granite', 'fieldstone', 'basalt', 'ore']
                        : ['boulder', 'stone', 'ore', 'crystal'];
            const geo = this.getGeologyAt(rx, rz);
            rocks.push({
                x: rx,
                z: rz,
                size: this.procGen.createPRNG([...seeds, i, 0.7].join(',')).nextDouble() * 2 + 1,
                kind: this.biome.worldClass === 'earth' && kindRoll < 0.72 ? geo.id : kinds[Math.floor(kindRoll * kinds.length)],
                color: geo.color,
                accent: geo.accent,
                rotation: this.procGen.createPRNG([...seeds, i, 0.8].join(',')).nextDouble() * Math.PI * 2,
                seed: this.procGen.deriveSeed(this.seed, 'rock', i)
            });
        }
        Logger.end(funcName, `Generated ${rocks.length} rocks.`);
        return rocks;
    }

    generateFeatures() {
        const prng = this.procGen.create32PRNG(this.procGen.deriveSeed(this.seed, 'features'));
        const features = [];
        const mountainCount = this.biome.name === 'ocean' ? 2 : 5;
        for (let i = 0; i < mountainCount; i++) {
            features.push({
                id: `mountains-${i}`,
                type: 'mountain_range',
                name: i % 2 ? 'Rift Spine' : 'Highlands',
                x: (prng.nextDouble() - 0.5) * 390,
                z: (prng.nextDouble() - 0.5) * 390,
                radius: 35 + prng.nextDouble() * 55,
                height: 18 + prng.nextDouble() * 40
            });
        }
        const lakeCount = ['terrestrial', 'ice'].includes(this.biome.name) ? 4 : this.biome.name === 'ocean' ? 7 : 1;
        for (let i = 0; i < lakeCount; i++) {
            const lx = (prng.nextDouble() - 0.5) * (this.worldSize * 0.72);
            const lz = (prng.nextDouble() - 0.5) * (this.worldSize * 0.72);
            const baseLevel = (this.biome.hasOcean || this.planetData?.hasOcean === true)
                ? this.waterLevel + prng.nextDouble() * 2
                : Math.max(this.waterLevel + 1.5, this.getTerrainHeight(lx, lz) - 1.0);
            features.push({
                id: `lake-${i}`,
                type: 'lake',
                name: ['Mirror Basin', 'Blue Hollow', 'Still Reach', 'Glasswater'][i % 4],
                x: lx,
                z: lz,
                radiusX: 12 + prng.nextDouble() * 28,
                radiusZ: 8 + prng.nextDouble() * 22,
                level: baseLevel
            });
        }
        for (let i = 0; i < 3; i++) {
            features.push({
                id: `plain-${i}`,
                type: 'plain',
                name: ['Open Reach', 'Lowland Plain', 'Windflat'][i],
                x: (prng.nextDouble() - 0.5) * 350,
                z: (prng.nextDouble() - 0.5) * 350,
                radius: 24 + prng.nextDouble() * 52
            });
            features.push({
                id: `valley-${i}`,
                type: 'valley',
                name: ['Rift Valley', 'Long Hollow', 'Folded Vale'][i],
                x: (prng.nextDouble() - 0.5) * 360,
                z: (prng.nextDouble() - 0.5) * 360,
                radiusX: 18 + prng.nextDouble() * 45,
                radiusZ: 8 + prng.nextDouble() * 25,
                depth: 4 + prng.nextDouble() * 11
            });
        }
        const woodlandCount = this.biome.treeDensity > 0.4 ? 5 : 1;
        for (let i = 0; i < woodlandCount; i++) {
            features.push({
                id: `woodland-${i}`,
                type: i % 2 ? 'grove' : 'forest',
                name: i % 2 ? 'Ancient Grove' : 'Wildwood',
                x: (prng.nextDouble() - 0.5) * 380,
                z: (prng.nextDouble() - 0.5) * 380,
                radius: 18 + prng.nextDouble() * (i % 2 ? 18 : 38)
            });
        }
        this.features = features;
        const mountains = features.filter(f => f.type === 'mountain_range');
        const lakes = features.filter(f => f.type === 'lake');
        const isInsideLake = (px, pz) => lakes.some(lake => {
            const dx = (px - lake.x) / (lake.radiusX || 1);
            const dz = (pz - lake.z) / (lake.radiusZ || 1);
            return dx * dx + dz * dz < 1;
        });

        const riverCount = ['terrestrial', 'ocean'].includes(this.biome.name) ? 3 : 0;
        const stepLen = 12;
        const maxSteps = 95;
        const halfWorld = this.worldSize * 0.48;
        const dirs = [];
        for (let d = 0; d < 8; d++) {
            const ang = (d / 8) * Math.PI * 2;
            dirs.push([Math.cos(ang), Math.sin(ang)]);
        }

        if (riverCount > 0) {
            // Single coherent regional watershed direction from highest upland/mountain toward opposite edge
            let highX = 0, highZ = 0, highY = -Infinity;
            for (const m of mountains) {
                const my = this.getTerrainHeight(m.x, m.z);
                if (my > highY) {
                    highY = my;
                    highX = m.x;
                    highZ = m.z;
                }
            }
            const drainAngle = Math.atan2(-highZ, -highX) + (prng.nextDouble() - 0.5) * 0.5;
            const drainX = Math.cos(drainAngle);
            const drainZ = Math.sin(drainAngle);
            const perpDrainX = -drainZ;
            const perpDrainZ = drainX;

            let mainRiverPts = [];

            for (let i = 0; i < riverCount; i++) {
                const isTrunk = i === 0;
                let startX, startZ;
                if (isTrunk) {
                    startX = -drainX * (halfWorld * 0.78) + perpDrainX * ((prng.nextDouble() - 0.5) * 90);
                    startZ = -drainZ * (halfWorld * 0.78) + perpDrainZ * ((prng.nextDouble() - 0.5) * 90);
                } else {
                    const side = i % 2 === 1 ? 1 : -1;
                    const lateral = side * (120 + prng.nextDouble() * 140);
                    const along = -halfWorld * (0.2 + prng.nextDouble() * 0.45);
                    startX = drainX * along + perpDrainX * lateral;
                    startZ = drainZ * along + perpDrainZ * lateral;
                }

                // Target: main trunk drains to opposite edge; tributaries steer toward a downstream confluence on River 0
                let targetX = drainX * halfWorld;
                let targetZ = drainZ * halfWorld;
                if (!isTrunk && mainRiverPts.length >= 6) {
                    const confIdx = Math.min(mainRiverPts.length - 2, Math.floor(mainRiverPts.length * (0.45 + 0.2 * (i - 1))));
                    targetX = mainRiverPts[confIdx].x;
                    targetZ = mainRiverPts[confIdx].z;
                }

                const points = [];
                const visited = new Set();
                let x = startX;
                let z = startZ;
                let momX = drainX;
                let momZ = drainZ;

                for (let step = 0; step < maxSteps; step++) {
                    const rawY = this.getTerrainHeight(x, z);
                    const prevY = points.length > 0 ? points[points.length - 1].y : rawY;
                    const y = points.length > 0 ? Math.min(prevY, rawY) : rawY;
                    if (step > 0 && (y <= this.waterLevel + 0.25 || isInsideLake(x, z))) {
                        points.push({ x, z, y: Math.min(prevY, Math.max(this.waterLevel, rawY)) });
                        break;
                    }
                    if (!isTrunk && mainRiverPts.length >= 2) {
                        let merged = false;
                        for (const mp of mainRiverPts) {
                            if (Math.hypot(x - mp.x, z - mp.z) < 14) {
                                points.push({ x: mp.x, z: mp.z, y: Math.min(prevY, mp.y) });
                                merged = true;
                                break;
                            }
                        }
                        if (merged) break;
                    }
                    points.push({ x, z, y });
                    visited.add(`${Math.round(x / stepLen)},${Math.round(z / stepLen)}`);
                    if (Math.abs(x) >= halfWorld - stepLen || Math.abs(z) >= halfWorld - stepLen) {
                        break;
                    }

                    const toTargetX = targetX - x;
                    const toTargetZ = targetZ - z;
                    const toTargetLen = Math.hypot(toTargetX, toTargetZ) || 1;
                    const tDirX = toTargetX / toTargetLen;
                    const tDirZ = toTargetZ / toTargetLen;

                    let bestDirX = tDirX;
                    let bestDirZ = tDirZ;
                    let bestScore = Infinity;
                    for (const [dx, dz] of dirs) {
                        const nx = x + dx * stepLen;
                        const nz = z + dz * stepLen;
                        if (Math.abs(nx) > halfWorld || Math.abs(nz) > halfWorld) continue;
                        const key = `${Math.round(nx / stepLen)},${Math.round(nz / stepLen)}`;
                        if (visited.has(key)) continue;
                        const nh = this.getTerrainHeight(nx, nz);
                        const progress = dx * tDirX + dz * tDirZ;
                        const score = (nh - rawY) * 0.45 - progress * 3.6;
                        if (score < bestScore) {
                            bestScore = score;
                            bestDirX = dx;
                            bestDirZ = dz;
                        }
                    }

                    // Smooth S-curve meander perpendicular to drainage direction
                    const meander = Math.sin(step * 0.22 + i * 2.1) * 0.32;
                    const perpX = -bestDirZ;
                    const perpZ = bestDirX;
                    let nextDirX = bestDirX * 0.72 + momX * 0.28 + perpX * meander;
                    let nextDirZ = bestDirZ * 0.72 + momZ * 0.28 + perpZ * meander;
                    const len = Math.hypot(nextDirX, nextDirZ) || 1;
                    nextDirX /= len;
                    nextDirZ /= len;

                    momX = nextDirX;
                    momZ = nextDirZ;
                    x += nextDirX * stepLen;
                    z += nextDirZ * stepLen;
                }

                // 2 passes of Laplacian smoothing on (x, z) + monotonic downhill y
                for (let pass = 0; pass < 2 && points.length >= 3; pass++) {
                    for (let k = 1; k < points.length - 1; k++) {
                        points[k].x = points[k - 1].x * 0.25 + points[k].x * 0.5 + points[k + 1].x * 0.25;
                        points[k].z = points[k - 1].z * 0.25 + points[k].z * 0.5 + points[k + 1].z * 0.25;
                    }
                }
                for (let k = 1; k < points.length; k++) {
                    points[k].y = Math.min(points[k - 1].y, points[k].y);
                }

                if (points.length >= 2) {
                    if (isTrunk) mainRiverPts = points;
                    features.push({
                        id: `river-${i}`,
                        type: 'river',
                        name: ['Long Current', 'Silver Run', 'Delta Thread'][i],
                        points,
                        width: isTrunk ? (3.8 + prng.nextDouble() * 2.0) : (2.4 + prng.nextDouble() * 1.4),
                        level: this.waterLevel
                    });
                }
            }
        }
        return features;
    }

    generatePointsOfInterest() {
        const prng = this.procGen.create32PRNG(this.procGen.deriveSeed(this.seed, 'points-of-interest'));
        const population = Math.max(0, Number(this.planetData?.population) || 0);
        const habitable = this.biome.treeDensity >= 0.2;
        const count = Math.min(24, 7 + Math.floor(Math.log10(population + 1) * 3) + (habitable ? 4 : 0));
        const types = [
            'settlement', 'ruins', 'lookout', 'cavern', 'mineral_field',
            'crash_site', 'ancient_marker', 'research_station', 'grove', 'oasis'
        ].filter(type => type !== 'oasis' || this.biome.name === 'desert');
        const points = [];
        for (let i = 0; i < count; i++) {
            let x = 0;
            let z = 0;
            let y = this.waterLevel + 3;
            for (let attempt = 0; attempt < 16; attempt++) {
                const cx = (prng.nextDouble() - 0.5) * (this.worldSize * 0.82);
                const cz = (prng.nextDouble() - 0.5) * (this.worldSize * 0.82);
                const cy = this.getTerrainHeight(cx, cz);
                x = cx;
                z = cz;
                y = cy;
                if (cy > this.waterLevel + 2.0 && !this.isInLakeOrSea(cx, cz, 1.5)) {
                    break;
                }
            }
            points.push({
                id: `poi-${i}`,
                type: types[i % types.length],
                name: types[i % types.length].replaceAll('_', ' '),
                x, y, z,
                importance: 1 + Math.floor(prng.nextDouble() * 3),
                discovered: false
            });
        }
        return points;
    }
}

function distanceToSegment(px, pz, ax, az, bx, bz) {
    const dx = bx - ax;
    const dz = bz - az;
    const lengthSquared = dx * dx + dz * dz;
    if (!lengthSquared) return Math.hypot(px - ax, pz - az);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lengthSquared));
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}
