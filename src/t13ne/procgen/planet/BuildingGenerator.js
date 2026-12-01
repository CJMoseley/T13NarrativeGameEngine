import Logger from '../../core/Logger.js';
import ProcGen from '../ProcGen.js';

export class BuildingGenerator {
    constructor(planetData, procGen) {
        const funcName = 'BuildingGenerator.constructor';
        Logger.start(funcName);
        this.planetData = planetData;
        this.procGen = procGen || ProcGen;
        Logger.end(funcName);
    }

    _getSeededRandom(seedParts) {
        // This is a low-level utility, so logging start/end might be too verbose.
        // We'll skip detailed logging here to avoid clutter.
        const prng = this.procGen.createPRNG(seedParts.join(','));
        return prng.nextDouble();
    }

    generateBuildings(count, densityMap, terrainGenerator) {
        const funcName = 'BuildingGenerator.generateBuildings';
        Logger.start(funcName, { count });
        const buildings = [];
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        const settlementPoints = (terrainGenerator.pointsOfInterest || []).filter(point =>
            ['settlement', 'research_station', 'ruins'].includes(point.type)
        );
        const fallbackCenters = settlementPoints.length ? settlementPoints : [{ x: 0, z: 0, type: 'settlement' }];
        for (let i = 0; i < count; i++) {
            const center = fallbackCenters[i % fallbackCenters.length];
            const angle = this._getSeededRandom([...seeds, i, 0.8]) * Math.PI * 2;
            const distance = Math.pow(this._getSeededRandom([...seeds, i, 0.9]), 1.7) * (18 + (i % 4) * 18);
            const x = center.x + Math.cos(angle) * distance;
            const z = center.z + Math.sin(angle) * distance;
            if (terrainGenerator.getTerrainHeight(x, z) <= terrainGenerator.waterLevel - 1) continue;
            const density = densityMap.getDensity(x, z);
            const slope = Math.abs(terrainGenerator.getTerrainHeight(x + 2, z) - terrainGenerator.getTerrainHeight(x - 2, z));
            if (density > -0.65 && slope < 12) {
                buildings.push(this.generateBuilding(x, z, terrainGenerator, center.type, i));
            }
        }
        Logger.end(funcName, `Generated ${buildings.length} buildings.`);
        return buildings;
    }
    generateBuilding(x, z, terrainGenerator, district = 'settlement', index = 0) {
        const funcName = 'BuildingGenerator.generateBuilding';
        Logger.start(funcName, { x, z });

        const y = terrainGenerator.getTerrainHeight(x, z);
        const position = { x, y, z };
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        const size = {
            x: this._getSeededRandom([...seeds, x, 0.1]) * 10 + 5,
            y: this._getSeededRandom([...seeds, y, 0.2]) * 20 + 10,
            z: this._getSeededRandom([...seeds, z, 0.3]) * 10 + 5,
        };
        const roll = this._getSeededRandom([...seeds, x, y, z, 0.4]);
        const types = district === 'ruins'
            ? ['ruined_tower', 'arch', 'buried_dome']
            : district === 'research_station'
                ? ['observatory', 'dome', 'laboratory', 'communications']
                : ['habitat', 'warehouse', 'tower', 'market_hall', 'factory', 'power_station', 'dome', 'shrine', 'hangar'];
        const type = types[Math.floor(roll * types.length) % types.length];
        const style = ['industrial', 'vernacular', 'organic', 'brutalist', 'nomadic'][Math.floor(this._getSeededRandom([...seeds, index, 0.5]) * 5)];
        const building = {
            id: `building-${Math.round(x * 10)}-${Math.round(z * 10)}-${index}`,
            position,
            size,
            type,
            style,
            district,
            rotation: this._getSeededRandom([...seeds, x, z, 0.6]) * Math.PI * 2,
            attachments: this.generateAttachments(type, seeds, index),
            seed: this.procGen.deriveSeed(this.planetData?.seed ?? seeds.join(','), 'building', index, type)
        };
        Logger.end(funcName, building);
        return building;
    }

    generateAttachments(type, seeds, index) {
        const attachments = [];
        if (['tower', 'factory', 'communications'].includes(type)) {
            attachments.push({ type: 'antenna', height: 5 + this._getSeededRandom([...seeds, index, 1.1]) * 8 });
        }
        if (['factory', 'power_station', 'hangar'].includes(type)) {
            attachments.push({ type: 'exhausts', count: 1 + Math.floor(this._getSeededRandom([...seeds, index, 1.2]) * 3) });
        }
        if (['habitat', 'market_hall', 'shrine'].includes(type)) {
            attachments.push({ type: 'awning', colorSeed: this._getSeededRandom([...seeds, index, 1.3]) });
        }
        if (['warehouse', 'hangar', 'laboratory'].includes(type)) {
            attachments.push({ type: 'roof_equipment', count: 2 + Math.floor(this._getSeededRandom([...seeds, index, 1.4]) * 3) });
        }
        return attachments;
    }
}
