import Logger from '../../core/Logger.js';
import ProcGen from '../ProcGen.js';

export class PlanetSurfaceGenerator {
    constructor(planetData, procGen) {
        const funcName = 'PlanetSurfaceGenerator.constructor';
        Logger.start(funcName);
        this.planetData = planetData;
        this.procGen = procGen || ProcGen;
        this.seed = planetData?.seed ?? planetData?.name ?? 'unnamed-planet';
        this.worldSize = 500;
        this.biome = this.resolveBiome();
        this.waterLevel = this.biome.waterLevel;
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
            ocean: { name: 'ocean', amplitude: 31, waterLevel: 4, treeDensity: 0.25, craters: 7, rockCount: 85, liquid: 0x1c5680 },
            ice: { name: 'ice', amplitude: 37, waterLevel: -12, treeDensity: 0.1, craters: 12, rockCount: 160, liquid: 0x91cbe8 },
            volcanic: { name: 'volcanic', amplitude: 58, waterLevel: -24, treeDensity: 0.02, craters: 34, rockCount: 230, liquid: 0xd53a12 },
            desert: { name: 'desert', amplitude: 34, waterLevel: -31, treeDensity: 0.06, craters: 15, rockCount: 175, liquid: 0x295e83 },
            barren: { name: 'barren', amplitude: 45, waterLevel: -40, treeDensity: 0.01, craters: 28, rockCount: 220, liquid: 0x3a4c5a },
            terrestrial: { name: 'terrestrial', amplitude: 44, waterLevel: -7, treeDensity: 0.72, craters: 10, rockCount: 135, liquid: 0x285f91 }
        };
        if (type.includes('ocean')) return profiles.ocean;
        if (type.includes('ice')) return profiles.ice;
        if (type.includes('volcanic') || type.includes('lava')) return profiles.volcanic;
        if (type.includes('desert') || type.includes('arid')) return profiles.desert;
        if (type.includes('barren') || type.includes('rock')) return profiles.barren;
        return profiles.terrestrial;
    }

    getTerrainHeight(x, z) {
        const broad = this.procGen.simplex2D(x * 0.006 + this.noiseOffset, z * 0.006 - this.noiseOffset);
        const detail = this.procGen.simplex2D(x * 0.024 - this.noiseOffset, z * 0.024 + this.noiseOffset);
        const fine = this.procGen.simplex2D(x * 0.09 + this.noiseOffset, z * 0.09 + 7.3);
        let height = broad * this.biome.amplitude + detail * this.biome.amplitude * 0.34 + fine * 1.4;
        for (const mountain of this.features.filter(feature => feature.type === 'mountain_range')) {
            const distance = Math.hypot(x - mountain.x, z - mountain.z);
            if (distance < mountain.radius) {
                const ridge = Math.pow(1 - distance / mountain.radius, 1.8);
                const roughness = (this.procGen.simplex2D(x * 0.035, z * 0.035) + 1) * 0.5;
                height += mountain.height * ridge * (0.45 + roughness * 0.55);
            }
        }
        for (const valley of this.features.filter(feature => feature.type === 'valley')) {
            const dx = (x - valley.x) / valley.radiusX;
            const dz = (z - valley.z) / valley.radiusZ;
            const distance = Math.sqrt(dx * dx + dz * dz);
            if (distance < 1) height -= valley.depth * Math.pow(1 - distance, 1.4);
        }
        for (const plain of this.features.filter(feature => feature.type === 'plain')) {
            const distance = Math.hypot(x - plain.x, z - plain.z);
            if (distance < plain.radius) {
                const blend = Math.pow(1 - distance / plain.radius, 0.8) * 0.62;
                height = height * (1 - blend) + (this.waterLevel + 8) * blend;
            }
        }
        for (const lake of this.features.filter(feature => feature.type === 'lake')) {
            const dx = (x - lake.x) / lake.radiusX;
            const dz = (z - lake.z) / lake.radiusZ;
            if (dx * dx + dz * dz < 1) height = Math.min(height, lake.level - 0.7);
        }
        for (const river of this.features.filter(feature => feature.type === 'river')) {
            for (let i = 0; i < river.points.length - 1; i++) {
                const a = river.points[i];
                const b = river.points[i + 1];
                const distance = distanceToSegment(x, z, a.x, a.z, b.x, b.z);
                if (distance < river.width) height = Math.min(height, river.level - distance * 0.08);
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

        return height;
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
        for (let i = 0; i < count; i++) {
            const kindRoll = this.procGen.createPRNG(this.procGen.deriveSeed(this.seed, 'rock', i, 'kind')).nextDouble();
            const kinds = this.biome.name === 'volcanic'
                ? ['basalt', 'obsidian', 'scoria']
                : this.biome.name === 'ice'
                    ? ['ice', 'stone', 'crystal']
                    : ['boulder', 'stone', 'ore', 'crystal'];
            rocks.push({
                x: (this.procGen.createPRNG([...seeds, i, 0.5].join(',')).nextDouble() - 0.5) * 500,
                z: (this.procGen.createPRNG([...seeds, i, 0.6].join(',')).nextDouble() - 0.5) * 500,
                size: this.procGen.createPRNG([...seeds, i, 0.7].join(',')).nextDouble() * 2 + 1,
                kind: kinds[Math.floor(kindRoll * kinds.length)],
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
            features.push({
                id: `lake-${i}`,
                type: 'lake',
                name: ['Mirror Basin', 'Blue Hollow', 'Still Reach', 'Glasswater'][i % 4],
                x: (prng.nextDouble() - 0.5) * 360,
                z: (prng.nextDouble() - 0.5) * 360,
                radiusX: 12 + prng.nextDouble() * 28,
                radiusZ: 8 + prng.nextDouble() * 22,
                level: this.waterLevel + prng.nextDouble() * 2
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
        const riverCount = ['terrestrial', 'ocean'].includes(this.biome.name) ? 3 : 0;
        for (let i = 0; i < riverCount; i++) {
            const points = [];
            let x = (prng.nextDouble() - 0.5) * 420;
            let z = -210;
            for (let step = 0; step < 9; step++) {
                points.push({ x, z });
                x += (prng.nextDouble() - 0.5) * 38;
                z += 45 + prng.nextDouble() * 8;
            }
            features.push({
                id: `river-${i}`,
                type: 'river',
                name: ['Long Current', 'Silver Run', 'Delta Thread'][i],
                points,
                width: 2.5 + prng.nextDouble() * 3,
                level: this.waterLevel
            });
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
            const x = (prng.nextDouble() - 0.5) * 430;
            const z = (prng.nextDouble() - 0.5) * 430;
            const y = this.getTerrainHeight(x, z);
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
