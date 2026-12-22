import Logger from '../../core/Logger.js';
import ProcGen  from '../ProcGen.js';

export class VegetationGenerator {
    constructor(planetData, procGen) {
        const funcName = 'VegetationGenerator.constructor';
        Logger.start(funcName);
        this.planetData = planetData;
        this.procGen = procGen || ProcGen;
        Logger.end(funcName);
    }

    _getSeededRandom(seedParts) {
        // Low-level utility, skipping logging to avoid noise.
        const prng = this.procGen.createPRNG(seedParts.join(','));
        return prng.nextDouble();
    }

    generateTrees(count, densityMap, terrainGenerator) {
        const funcName = 'VegetationGenerator.generateTrees';
        Logger.start(funcName, { count });
        const trees = [];
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        const span = (terrainGenerator.worldSize || 1000) * 0.85;
        const waterLevel = terrainGenerator.waterLevel ?? -7;
        const maxAttempts = count * 4;
        for (let i = 0; i < maxAttempts && trees.length < count; i++) {
            const x = (this._getSeededRandom([...seeds, i, 0.1]) - 0.5) * span;
            const z = (this._getSeededRandom([...seeds, i, 0.2]) - 0.5) * span;
            const y = terrainGenerator.getTerrainHeight(x, z);
            if (y <= waterLevel + 0.8) continue;
            if (terrainGenerator.isInLakeOrSea?.(x, z, 0.5)) continue;
            if (terrainGenerator.isNearRoad?.(x, z, 3.0)) continue;

            const slope = terrainGenerator.getSlope ? terrainGenerator.getSlope(x, z) : 0;
            const elev = y - waterLevel;
            if (slope > 0.50 || elev > 26) continue;

            const landUse = terrainGenerator.landUseGrid?.getLandUseAt?.(x, z) || null;
            if (['water', 'lake', 'river', 'beach', 'salt_flat', 'cliff', 'settlement'].includes(landUse)) continue;

            const nearRiver = terrainGenerator.isNearRiver?.(x, z, 14) || false;
            const roll = this._getSeededRandom([...seeds, i, 0.3]);
            let keep = false;
            if (['forest', 'rainforest', 'valley'].includes(landUse)) {
                keep = roll < 0.92;
            } else if (landUse === 'wetland' || nearRiver) {
                keep = roll < 0.88;
            } else if (['farmland', 'meadow', 'plains'].includes(landUse)) {
                keep = roll < 0.42;
            } else if (['foothills', 'uplands', 'tundra', 'scrub'].includes(landUse)) {
                keep = slope < 0.42 && roll < 0.38;
            } else {
                keep = densityMap.getDensity(x, z) > 0.35;
            }
            if (keep) {
                trees.push(this.generateTree(x, z, terrainGenerator));
                if (['forest', 'rainforest', 'valley', 'wetland'].includes(landUse) || nearRiver) {
                    const clumpSize = 2 + Math.floor(this._getSeededRandom([...seeds, i, 0.4]) * 4);
                    for (let c = 0; c < clumpSize && trees.length < count; c++) {
                        const ang = this._getSeededRandom([...seeds, i, c, 0.5]) * Math.PI * 2;
                        const dist = 5 + this._getSeededRandom([...seeds, i, c, 0.6]) * 6;
                        const nx = x + Math.cos(ang) * dist;
                        const nz = z + Math.sin(ang) * dist;
                        const ny = terrainGenerator.getTerrainHeight(nx, nz);
                        if (ny <= waterLevel + 0.8) continue;
                        if (terrainGenerator.isInLakeOrSea?.(nx, nz, 0.5)) continue;
                        if (terrainGenerator.isNearRoad?.(nx, nz, 3.0)) continue;
                        const nSlope = terrainGenerator.getSlope ? terrainGenerator.getSlope(nx, nz) : 0;
                        if (nSlope > 0.50 || ny - waterLevel > 26) continue;
                        trees.push(this.generateTree(nx, nz, terrainGenerator));
                    }
                }
            }
        }
        Logger.end(funcName, `Generated ${trees.length} trees.`);
        return trees;
    }

    generateTree(x, z, terrainGenerator) {
        const funcName = 'VegetationGenerator.generateTree';
        Logger.start(funcName, { x, z });
        const y = terrainGenerator.getTerrainHeight(x, z);
        const position = { x, y, z };
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        const seed = this.procGen.deriveSeed(this.planetData?.seed ?? seeds.join(','), 'flora', x, z);
        const prng = this.procGen.createPRNG(seed);
        const rng = () => prng.nextDouble();

        const worldClass = terrainGenerator?.biome?.worldClass || 'earth';
        const type = String(this.planetData?.type || '').toLowerCase();
        const landUse = terrainGenerator?.landUseGrid?.getLandUseAt?.(x, z) || null;
        const nearRiver = terrainGenerator?.isNearRiver?.(x, z, 10) || false;

        let variants;
        if (worldClass === 'fantasy') {
            variants = ['giant_mushroom', 'broadleaf', 'conifer', 'fungus', 'crystal_spire'];
        } else if (worldClass === 'alien') {
            variants = ['alien_tree', 'giant_mushroom', 'crystal_spire', 'ash_stalk', 'fungus'];
        } else {
            if (type.includes('ice')) {
                variants = ['crystal_spire', 'frost_fan', 'lichen_mat'];
            } else if (type.includes('desert')) {
                variants = ['thorn_bush', 'cactus', 'succulent'];
            } else if (type.includes('volcanic')) {
                variants = ['ash_stalk', 'ember_moss', 'fungus'];
            } else if (nearRiver || landUse === 'wetland') {
                variants = ['willow', 'willow', 'bush', 'shrub', 'broadleaf'];
            } else if (landUse === 'farmland' || landUse === 'meadow' || landUse === 'settlement') {
                variants = ['hedgerow', 'hedgerow', 'bush', 'broadleaf', 'shrub'];
            } else if (landUse === 'forest' || landUse === 'rainforest') {
                variants = ['broadleaf', 'conifer', 'broadleaf', 'bush', 'shrub'];
            } else if (landUse === 'foothills' || landUse === 'uplands' || landUse === 'tundra') {
                variants = ['conifer', 'conifer', 'shrub', 'bush'];
            } else {
                variants = ['broadleaf', 'conifer', 'bush', 'hedgerow', 'shrub', 'grass_clump'];
            }
        }

        const variant = variants[Math.floor(rng() * variants.length) % variants.length];
        const height = variant === 'giant_mushroom'
            ? rng() * 10 + 4
            : variant === 'alien_tree'
                ? rng() * 11 + 3
                : variant === 'hedgerow'
                    ? 1.4 + rng() * 1.1
                    : variant === 'bush'
                        ? 1.1 + rng() * 1.1
                        : rng() * 8 + 1.5;

        const isFractalTree = ['broadleaf', 'conifer', 'pine', 'palm', 'willow', 'alien_tree'].includes(variant);
        const leafShapes = ['cube', 'pyramid', 'crystal', 'gasket'];
        const fractal = isFractalTree
            ? this.generateFractalBranches(position, height, variant === 'alien_tree' ? 3 : 2, rng, {
                worldClass,
                variant,
                spreadAngle: variant === 'alien_tree' ? 1.15 : variant === 'willow' ? 0.9 : 0.6,
                leafShape: variant === 'alien_tree' ? leafShapes[Math.floor(rng() * leafShapes.length)] : 'sphere'
            })
            : { segments: [], leafClusters: [] };

        const fantasyColors = [0xd94e7a, 0x8a4fff, 0x3ecfb2, 0xf2a65a, 0x56b4e9, 0xe85d75];
        const alienColors = [0x00f5d4, 0xff007f, 0x9b5de5, 0xfee440, 0x00bbf9, 0xff5400];

        const tree = {
            id: `flora-${Math.round(x * 10)}-${Math.round(z * 10)}`,
            position,
            height,
            radius: height * (0.18 + rng() * 0.2),
            variant,
            worldClass,
            branches: fractal.segments,
            leafClusters: fractal.leafClusters,
            seed
        };

        if (variant === 'hedgerow') {
            tree.length = 3.5 + rng() * 3.5;
        } else if (variant === 'willow') {
            tree.color = 0x6b9e4b;
        }

        if (variant === 'giant_mushroom') {
            tree.stipe = { radiusBottom: tree.radius * 0.42, radiusTop: tree.radius * 0.28, height: height * 0.72 };
            tree.cap = { radius: height * (0.35 + rng() * 0.25), height: height * 0.28 };
            tree.color = fantasyColors[Math.floor(rng() * fantasyColors.length)];
            tree.gillCount = 12 + Math.floor(rng() * 13);
        } else if (variant === 'alien_tree') {
            tree.color = alienColors[Math.floor(rng() * alienColors.length)];
            tree.leafShape = fractal.leafClusters[0]?.shape || 'crystal';
        }

        Logger.end(funcName, `Tree generated at y=${y.toFixed(2)}`);
        return tree;
    }

    generateFractalBranches(origin, height, depth = 2, rng = Math.random, config = {}) {
        const segments = [];
        const leafClusters = [];
        const spreadAngle = config.spreadAngle ?? 0.6;
        const leafShape = config.leafShape ?? 'sphere';

        if (config.variant === 'conifer' || config.variant === 'pine') {
            const trunkTop = { x: origin.x, y: origin.y + height * 0.92, z: origin.z };
            segments.push({
                start: { x: origin.x, y: origin.y, z: origin.z },
                end: trunkTop,
                radiusBottom: height * 0.055,
                radiusTop: height * 0.012
            });

            const tiers = 4 + Math.floor(rng() * 3); // 4-6 vertical tiers
            for (let t = 0; t < tiers; t++) {
                const tierFrac = t / Math.max(1, tiers - 1);
                const tierY = origin.y + height * (0.28 + tierFrac * 0.60);
                const branchLen = height * (0.34 - tierFrac * 0.22) * (0.85 + rng() * 0.3);
                const branchCount = 4 + Math.floor(rng() * 3);
                const tierAngleOffset = rng() * Math.PI * 2;
                const rBranch = height * (0.025 - tierFrac * 0.012);

                for (let b = 0; b < branchCount; b++) {
                    const yaw = tierAngleOffset + (b / branchCount) * Math.PI * 2 + (rng() - 0.5) * 0.3;
                    const slopeY = -0.22 - rng() * 0.18;
                    const dx = Math.cos(yaw);
                    const dz = Math.sin(yaw);
                    const norm = Math.hypot(dx, slopeY, dz) || 1;
                    const start = { x: origin.x, y: tierY, z: origin.z };
                    const end = {
                        x: start.x + (dx / norm) * branchLen,
                        y: start.y + (slopeY / norm) * branchLen,
                        z: start.z + (dz / norm) * branchLen
                    };
                    segments.push({ start, end, radiusBottom: rBranch, radiusTop: rBranch * 0.45 });

                    // Needle-bough leaf clusters attached along the branch
                    const mid = {
                        x: start.x + (end.x - start.x) * 0.55,
                        y: start.y + (end.y - start.y) * 0.55,
                        z: start.z + (end.z - start.z) * 0.55
                    };
                    leafClusters.push({
                        x: mid.x,
                        y: mid.y,
                        z: mid.z,
                        radius: Math.max(0.35, branchLen * 0.42),
                        shape: 'sphere'
                    });
                    leafClusters.push({
                        x: end.x,
                        y: end.y,
                        z: end.z,
                        radius: Math.max(0.3, branchLen * 0.36),
                        shape: 'sphere'
                    });
                }
            }

            leafClusters.push({
                x: trunkTop.x,
                y: trunkTop.y,
                z: trunkTop.z,
                radius: Math.max(0.35, height * 0.12),
                shape: 'sphere'
            });
            return { segments, leafClusters };
        }

        const grow = (start, len, dirX, dirY, dirZ, rBottom, d) => {
            const norm = Math.hypot(dirX, dirY, dirZ) || 1;
            const nx = dirX / norm;
            const ny = dirY / norm;
            const nz = dirZ / norm;
            const end = {
                x: start.x + nx * len,
                y: start.y + ny * len,
                z: start.z + nz * len
            };
            const rTop = rBottom * 0.65;
            segments.push({ start, end, radiusBottom: rBottom, radiusTop: rTop });

            if (d <= 0) {
                leafClusters.push({
                    x: end.x,
                    y: end.y,
                    z: end.z,
                    radius: Math.max(0.4, len * 0.55),
                    shape: leafShape
                });
                if (config.variant === 'willow') {
                    leafClusters.push({
                        x: end.x,
                        y: end.y - Math.max(0.45, len * 0.5),
                        z: end.z,
                        radius: Math.max(0.32, len * 0.42),
                        shape: leafShape
                    });
                }
                return;
            }

            const childCount = 2 + Math.floor(rng() * 2);
            for (let i = 0; i < childCount; i++) {
                const yaw = rng() * Math.PI * 2;
                const tilt = spreadAngle * (0.5 + rng() * 0.7);
                const cx = nx + Math.cos(yaw) * Math.sin(tilt);
                const cy = Math.max(0.2, ny * Math.cos(tilt) + (rng() - 0.3) * 0.4);
                const cz = nz + Math.sin(yaw) * Math.sin(tilt);
                grow(end, len * (0.62 + rng() * 0.18), cx, cy, cz, rTop, d - 1);
            }
        };

        grow({ x: origin.x, y: origin.y, z: origin.z }, height * 0.42, 0, 1, 0, height * 0.08, depth);
        return { segments, leafClusters };
    }

    generateClutter(count, terrainGenerator) {
        const clutter = [];
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        const worldClass = terrainGenerator?.biome?.worldClass || 'earth';
        const kinds = worldClass === 'alien'
            ? ['crystal_cluster', 'tentacle', 'alien_blob', 'weird_pool', 'fractal_arch', 'boulder']
            : worldClass === 'fantasy'
                ? ['crystal_cluster', 'weird_pool', 'boulder', 'fractal_arch']
                : ['boulder'];
        const alienPalette = [0x8b5cf6, 0x06b6d4, 0xec4899, 0x10b981, 0xf59e0b, 0x64748b];
        const earthStonePalette = [0x9c583e, 0xa67e4e, 0x3e434c, 0x8a675a, 0x695947, 0x52483e];
        const span = (terrainGenerator?.worldSize || 1000) * 0.85;

        for (let i = 0; i < count; i++) {
            const seed = this.procGen.deriveSeed(this.planetData?.seed ?? seeds.join(','), 'clutter', i);
            const prng = this.procGen.createPRNG(seed);
            const rng = () => prng.nextDouble();
            const x = (rng() - 0.5) * span;
            const z = (rng() - 0.5) * span;
            const y = terrainGenerator.getTerrainHeight(x, z);
            if (y <= terrainGenerator.waterLevel + 0.5) continue;
            if (terrainGenerator.isNearRoad?.(x, z, 4.0) || terrainGenerator.isInLakeOrSea?.(x, z, 1.0)) continue;

            const kind = kinds[Math.floor(rng() * kinds.length) % kinds.length];
            const geoColor = worldClass === 'earth'
                ? (terrainGenerator.getGeologyAt?.(x, z)?.color ?? earthStonePalette[Math.floor(rng() * earthStonePalette.length)])
                : alienPalette[Math.floor(rng() * alienPalette.length)];
            clutter.push({
                id: `clutter-${i}`,
                kind,
                position: { x, y, z },
                scale: 0.6 + rng() * 1.6,
                rotation: rng() * Math.PI * 2,
                color: geoColor,
                seed,
                params: {
                    segments: 3 + Math.floor(rng() * 5),
                    twist: (rng() - 0.5) * 1.6,
                    archSpan: 2 + rng() * 4
                }
            });
        }
        return clutter;
    }

    generateBranches(position, height, depth) {
        // Recursive and potentially noisy, so we'll skip logging here for now.
        if (depth === 0) {
            return [];
        }

        const branches = [];
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        const numBranches = Math.floor(this._getSeededRandom([...seeds, position.x, position.y, position.z, 0.4]) * 3) + 2;

        for (let i = 0; i < numBranches; i++) {
            const newHeight = height * (this._getSeededRandom([...seeds, position.x, i, 0.5]) * 0.4 + 0.4);
            const newPosition = {
                x: position.x + (this._getSeededRandom([...seeds, i, 0.6]) - 0.5) * height,
                y: position.y + height * 0.5,
                z: position.z + (this._getSeededRandom([...seeds, i, 0.7]) - 0.5) * height,
            };
            branches.push({
                position: newPosition,
                height: newHeight,
                branches: this.generateBranches(newPosition, newHeight, depth - 1),
            });
        }
        return branches;
    }
}
