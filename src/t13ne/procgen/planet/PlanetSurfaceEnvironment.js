import Logger from '../../core/Logger.js';
import { PlanetSurfaceGenerator } from './PlanetSurfaceGenerator.js';
import { VegetationGenerator } from './VegetationGenerator.js';
import { BuildingGenerator } from './BuildingGenerator.js';
import { createCultureProfile } from '../culture/CultureProfile.js';
import { generateSettlementLayout, generateDenseFoliageClusters } from './LocationLayoutGenerator.js';
import ProcGen from '../ProcGen.js';

export class PlanetSurfaceEnvironment {
    constructor(planetData) {
        const funcName = 'PlanetSurfaceEnvironment.constructor';
        Logger.start(funcName);
        this.planetData = planetData;
        this.procGen = ProcGen;
        this.generator = new PlanetSurfaceGenerator(planetData, this.procGen);
        this.vegetationGenerator = new VegetationGenerator(planetData, this.procGen);
        this.buildingGenerator = new BuildingGenerator(planetData, this.procGen);

        this.culture = planetData?.culture || createCultureProfile({
            name: `${planetData?.name || 'Planet'} Culture`,
            seed: `${this.generator.seed}:culture`,
            world: {
                type: planetData?.type || this.generator.biome.name,
                biosphere: planetData?.biosphere || 'Complex Life',
                treeDensity: this.generator.biome.treeDensity,
                resources: planetData?.resources || ['Iron', 'Stone']
            },
            eras: planetData?.eras || ['human-space'],
            genres: planetData?.genres || ['sci-fi'],
            facets: planetData?.facets || {}
        });

        const foliageCount = Math.round(220 * this.generator.biome.treeDensity);
        this.trees = this.vegetationGenerator.generateTrees(Math.max(24, foliageCount), this.generator, this.generator);
        this.vegetation = this.trees;
        this.buildings = this.buildingGenerator.generateBuildings(100, this.generator, this.generator);
        this.pointsOfInterest = this.generator.pointsOfInterest;

        // WFC + fBm settlement layouts & dense foliage clusters
        const settlementPois = (this.pointsOfInterest || [])
            .filter(p => ['settlement', 'research_station'].includes(p.type))
            .slice(0, 3);
        this.settlementLayouts = settlementPois.map((poi, idx) => generateSettlementLayout(poi, this.generator, {
            culture: this.culture,
            gridSize: 7,
            cellSize: 9,
            seed: `${this.generator.seed}:wfc:${idx}`,
            buildingGenerator: this.buildingGenerator
        }));
        this.paths = this.settlementLayouts.flatMap(s => [...s.streets, ...s.paths]);
        this.denseFoliage = [
            ...this.settlementLayouts.flatMap(s => s.foliage),
            ...generateDenseFoliageClusters(this.generator, {
                count: Math.round(90 * Math.max(0.15, this.generator.biome.treeDensity)),
                seed: `${this.generator.seed}:dense`
            })
        ];

        this.mass = this.planetData?.mass || 5.972e24; // Earth mass as default
        this.gravity = { x: 0, y: -9.8 * (this.mass / 5.972e24), z: 0 };
        this.groundLevel = 0;
        this.skyColor = { r: 0.5, g: 0.7, b: 1.0 };
        this.globalTime = 0;
        Logger.message(`PlanetSurfaceEnvironment created for planet with mass ${this.mass}.`);
        Logger.end(funcName);
    }

    update(deltaTime) {
        // Logging every frame in update is too noisy, so we'll skip it.
        this.globalTime += deltaTime;
    }

    getTerrainHeight(x, z) {
        // This can be called frequently, so we avoid logging here to prevent spam.
        return this.generator.getTerrainHeight(x, z);
    }
}
