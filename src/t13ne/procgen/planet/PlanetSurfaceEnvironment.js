import Logger from '../../core/Logger.js';
import { PlanetSurfaceGenerator } from './PlanetSurfaceGenerator.js';
import { VegetationGenerator } from './VegetationGenerator.js';
import { BuildingGenerator } from './BuildingGenerator.js';
import { createCultureProfile } from '../culture/CultureProfile.js';
import { generateSettlementLayout, generateDenseFoliageClusters } from './LocationLayoutGenerator.js';
import { generateMacroLandUseWFC, generateSlimeMouldRoads } from './TerrainRoadAndGrading.js';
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

        // Step A: Macro land-use WFC (modulates heightmap before placing anything)
        this.landUseGrid = generateMacroLandUseWFC(this.generator, {
            seed: `${this.generator.seed}:macro-wfc`
        });
        this.generator.setLandUseGrid(this.landUseGrid);
        this.generator.recomputeRiverProfiles();
        this.pointsOfInterest = this.generator.pointsOfInterest;

        // Step B: Flatten pads for settlements & research stations BEFORE generating roads
        const settlementPois = (this.pointsOfInterest || [])
            .filter(p => ['settlement', 'research_station'].includes(p.type))
            .slice(0, 3);
        for (const poi of settlementPois) {
            const py = this.generator.getTerrainHeight(poi.x, poi.z);
            this.generator.addFlattenPad({
                x: poi.x,
                z: poi.z,
                y: py,
                radius: 34,
                falloff: 16,
                flattenGround: true
            });
        }

        // Step C: Slime-mould road network (carves cuttings & embankments after pads)
        const roadNetwork = generateSlimeMouldRoads(this.pointsOfInterest, this.generator, {
            seed: `${this.generator.seed}:roads`
        });
        this.roads = roadNetwork.roads;
        for (const road of this.roads) {
            this.generator.addRoadCorridor(road);
        }
        this.generator.rocks = (this.generator.rocks || []).filter(
            r => !this.generator.isNearRoad(r.x, r.z, (r.size || 2) + 4.0)
        );

        // Step D: Generate buildings, settlement layouts, flora & clutter on graded terrain
        const gridStep = (this.generator.worldSize || 1000) / 96;
        const computeBuildingExtent = (building) => {
            let maxHX = (building?.size?.x || 8) * 0.5;
            let maxHZ = (building?.size?.z || 8) * 0.5;
            for (const w of building?.wings || []) {
                maxHX = Math.max(maxHX, Math.abs(w.offsetX || 0) + (w.width || 4) * 0.5);
                maxHZ = Math.max(maxHZ, Math.abs(w.offsetZ || 0) + (w.depth || 4) * 0.5);
            }
            return { maxHX, maxHZ, footR: Math.hypot(maxHX, maxHZ) };
        };

        const addBuildingPad = (building) => {
            if (!building || building.flattenGround === false) return;
            const bx = building.x ?? building.position?.x ?? 0;
            const bz = building.z ?? building.position?.z ?? 0;
            const { maxHX, maxHZ, footR } = computeBuildingExtent(building);
            const rot = building.rotation || 0;
            const cosR = Math.cos(rot);
            const sinR = Math.sin(rot);
            let sumY = this.generator.getTerrainHeight(bx, bz);
            let maxCornerY = sumY;
            for (const [lx, lz] of [[-maxHX, -maxHZ], [maxHX, -maxHZ], [maxHX, maxHZ], [-maxHX, maxHZ]]) {
                const wx = bx + lx * cosR + lz * sinR;
                const wz = bz - lx * sinR + lz * cosR;
                const cy = this.generator.getTerrainHeight(wx, wz);
                sumY += cy;
                if (cy > maxCornerY) maxCornerY = cy;
            }
            const avgY = sumY / 5;
            // Level terrace slightly toward uphill grade so uphill has a clean shallow cutting and downhill rests on raised stone foundation
            const padY = avgY * 0.65 + maxCornerY * 0.35;
            this.generator.addFlattenPad({
                x: bx,
                z: bz,
                y: padY,
                radius: Math.max(footR + gridStep * 1.15, 16),
                falloff: Math.max(14, footR * 0.7),
                flattenGround: true
            });
        };

        const placedFootprints = [];
        this.buildings = this.buildingGenerator.generateBuildings(16, this.generator, this.generator, placedFootprints);
        for (const building of this.buildings || []) {
            addBuildingPad(building);
        }

        const foliageCount = Math.round(750 * this.generator.biome.treeDensity);
        this.trees = this.vegetationGenerator.generateTrees(Math.max(24, foliageCount), this.generator, this.generator);
        this.vegetation = this.trees;
        this.clutter = this.vegetationGenerator.generateClutter?.(60, this.generator) || [];

        this.settlementLayouts = settlementPois.map((poi, idx) => generateSettlementLayout(poi, this.generator, {
            culture: this.culture,
            gridSize: 7,
            cellSize: 9,
            seed: `${this.generator.seed}:wfc:${idx}`,
            buildingGenerator: this.buildingGenerator,
            placedFootprints
        }));
        for (const layout of this.settlementLayouts || []) {
            for (const b of layout.buildings || []) {
                addBuildingPad(b);
            }
        }

        // Collect complete footprint exclusion list (including full wing extents) for field generation
        const allBuildingExclusions = [
            ...(this.buildings || []),
            ...((this.settlementLayouts || []).flatMap(s => s.buildings || []))
        ].map(b => {
            const bx = b.x ?? b.position?.x ?? 0;
            const bz = b.z ?? b.position?.z ?? 0;
            const { footR } = computeBuildingExtent(b);
            return { x: bx, z: bz, radius: footR + 4.5 };
        });

        this.paths = this.settlementLayouts.flatMap(s => [...s.streets, ...s.paths]);
        const fieldData = this._generateFields(allBuildingExclusions, settlementPois);
        this.fields = fieldData.fields;
        this.fieldBoundaries = fieldData.boundaries;
        this.fieldGates = fieldData.gates;
        this.denseFoliage = [
            ...this.settlementLayouts.flatMap(s => s.foliage),
            ...generateDenseFoliageClusters(this.generator, {
                count: Math.round(90 * Math.max(0.15, this.generator.biome.treeDensity)),
                seed: `${this.generator.seed}:dense`
            })
        ].filter(p => (p?.position?.y ?? 0) > this.generator.waterLevel + 1.0);

        // Re-snap all placed objects to final graded terrain height
        for (const b of this.buildings || []) {
            if (b?.position) b.position.y = this.generator.getTerrainHeight(b.position.x, b.position.z);
        }
        for (const s of this.settlementLayouts || []) {
            for (const b of s.buildings || []) {
                if (b?.position) b.position.y = this.generator.getTerrainHeight(b.position.x, b.position.z);
            }
        }
        for (const t of [...(this.trees || []), ...(this.denseFoliage || [])]) {
            if (t?.position) t.position.y = this.generator.getTerrainHeight(t.position.x, t.position.z);
        }
        for (const c of this.clutter || []) {
            if (c?.position) c.position.y = this.generator.getTerrainHeight(c.position.x, c.position.z);
        }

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

    _generateFields(buildingExclusions = [], settlementPois = []) {
        const fields = [];
        const boundaries = [];
        const gates = [];
        const grid = this.landUseGrid;
        if (!grid?.cells || !grid.gridSize) return { fields, boundaries, gates };
        const { cells, gridSize, cellSize, worldSize } = grid;
        const half = worldSize * 0.5;
        const waterLevel = this.generator.waterLevel ?? -4;
        const worldClass = this.generator.biome?.worldClass || 'earth';

        const earthCrops = [
            { crop: 'wheat', color: 0xcfa84c, accent: 0xb38d32, boundaryKind: 'hedgerow' },
            { crop: 'barley', color: 0xbda052, accent: 0x9c823b, boundaryKind: 'hedgerow' },
            { crop: 'plowed_soil', color: 0x5c4330, accent: 0x3d2b1d, boundaryKind: 'stone_wall' },
            { crop: 'rapeseed', color: 0xd4b82c, accent: 0xb0961c, boundaryKind: 'fence' },
            { crop: 'orchard', color: 0x467038, accent: 0x355729, boundaryKind: 'stone_wall' },
            { crop: 'pasture', color: 0x5d8f3d, accent: 0x4b782f, boundaryKind: 'stone_wall' }
        ];
        const exoticCrops = [
            { crop: 'glow_grain', color: 0x4db6ac, accent: 0x268a80, boundaryKind: 'stone_wall' },
            { crop: 'crimson_moss', color: 0x9e3b5a, accent: 0x73233d, boundaryKind: 'hedgerow' },
            { crop: 'amber_spores', color: 0xd98a36, accent: 0xb0691e, boundaryKind: 'fence' }
        ];
        const cropPool = worldClass === 'earth' ? earthCrops : exoticCrops;

        const isAgri = (gx, gz) => {
            const t = cells[gz]?.[gx];
            return t === 'farmland' || t === 'meadow' || (t === 'plains' && ((gx * 7 + gz * 13) % 3 === 0));
        };

        // Shared lattice with subtle hand-surveyed corner drift (±10% of cellSize) so blocks meet flush
        // while keeping authentic 4-sided rectangular & strip fields (no Voronoi honeycombs)
        const lattice = Array.from({ length: gridSize + 1 }, (_, gz) =>
            Array.from({ length: gridSize + 1 }, (_, gx) => {
                const bx = -half + gx * cellSize;
                const bz = -half + gz * cellSize;
                if (gx === 0 || gz === 0 || gx === gridSize || gz === gridSize) {
                    return { x: bx, z: bz };
                }
                const vPrng = this.generator.procGen.createPRNG(
                    this.generator.procGen.deriveSeed(this.generator.seed, 'survey-vtx', gx, gz)
                );
                return {
                    x: bx + (vPrng.nextDouble() - 0.5) * cellSize * 0.20,
                    z: bz + (vPrng.nextDouble() - 0.5) * cellSize * 0.20
                };
            })
        );

        // Group agricultural cells into 2x2, 2x1, 1x2, or 1x1 enclosure super-blocks
        const visited = Array.from({ length: gridSize }, () => new Array(gridSize).fill(false));
        const blocks = [];
        for (let gz = 0; gz < gridSize; gz++) {
            for (let gx = 0; gx < gridSize; gx++) {
                if (visited[gz][gx] || !isAgri(gx, gz)) continue;
                const canW = gx + 1 < gridSize && !visited[gz][gx + 1] && isAgri(gx + 1, gz);
                const canH = gz + 1 < gridSize && !visited[gz + 1][gx] && isAgri(gx, gz + 1);
                const can2x2 = canW && canH && !visited[gz + 1][gx + 1] && isAgri(gx + 1, gz + 1);
                let bw = 1;
                let bh = 1;
                if (can2x2) {
                    bw = 2; bh = 2;
                } else if (canW) {
                    bw = 2; bh = 1;
                } else if (canH) {
                    bw = 1; bh = 2;
                }
                for (let dz = 0; dz < bh; dz++) {
                    for (let dx = 0; dx < bw; dx++) visited[gz + dz][gx + dx] = true;
                }
                blocks.push({
                    gx, gz, bw, bh,
                    tile: cells[gz][gx],
                    c00: lattice[gz][gx],
                    c10: lattice[gz][gx + bw],
                    c11: lattice[gz + bh][gx + bw],
                    c01: lattice[gz + bh][gx]
                });
            }
        }

        const bilerp = (blk, u, v) => {
            const topX = blk.c00.x + (blk.c10.x - blk.c00.x) * u;
            const topZ = blk.c00.z + (blk.c10.z - blk.c00.z) * u;
            const botX = blk.c01.x + (blk.c11.x - blk.c01.x) * u;
            const botZ = blk.c01.z + (blk.c11.z - blk.c01.z) * u;
            return {
                x: topX + (botX - topX) * v,
                z: topZ + (botZ - topZ) * v
            };
        };

        const isNearFootpath = (px, pz, margin = 2.0) => {
            for (const p of this.paths || []) {
                const pts = p?.points;
                if (!Array.isArray(pts) || pts.length < 2) continue;
                for (let i = 0; i < pts.length - 1; i++) {
                    const ax = pts[i].x, az = pts[i].z;
                    const bx = pts[i + 1].x, bz = pts[i + 1].z;
                    const dx = bx - ax, dz = bz - az;
                    const lenSq = dx * dx + dz * dz;
                    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq)) : 0;
                    if (Math.hypot(px - (ax + dx * t), pz - (az + dz * t)) < margin) return true;
                }
            }
            return false;
        };

        const isBlockedByBuildingOrWater = (px, pz) => {
            const py = this.generator.getTerrainHeight(px, pz);
            if (py <= waterLevel + 0.8) return true;
            if (this.generator.isInLakeOrSea?.(px, pz, 1.2)) return true;
            if (this.generator.isNearRiver?.(px, pz, 3.5)) return true;
            for (const poi of settlementPois) {
                if (Math.hypot(px - poi.x, pz - poi.z) < 22) return true;
            }
            for (const b of buildingExclusions) {
                if (Math.hypot(px - b.x, pz - b.z) < b.radius) return true;
            }
            return false;
        };

        // Collect rectangular/strip candidate parcels with explicit T-junction vertices along shared edges
        const rawParcels = [];
        for (const blk of blocks) {
            const prng = this.generator.procGen.createPRNG(
                this.generator.procGen.deriveSeed(this.generator.seed, 'enclosure-bsp', blk.gx, blk.gz)
            );
            const rng = () => prng.nextDouble();
            const pattern = Math.floor(rng() * 4);
            const flipAxes = rng() < 0.5;
            const uvRects = [];

            const pushRect = (u0, u1, v0, v1, extraRightV = [], extraBottomU = [], extraLeftV = [], extraTopU = []) => {
                uvRects.push({ u0, u1, v0, v1, extraRightV, extraBottomU, extraLeftV, extraTopU });
            };

            if (pattern === 0) {
                // Pattern A: 1 large field on one side sharing its boundary with 2 smaller fields on the other side
                const uSplit = 0.50 + rng() * 0.16;
                const vSplit = 0.36 + rng() * 0.28;
                pushRect(0, uSplit, 0, 1, [vSplit]);
                pushRect(uSplit, 1, 0, vSplit);
                pushRect(uSplit, 1, vSplit, 1);
            } else if (pattern === 1) {
                // Pattern B: 1 large field sharing its side with 3 smaller paddocks/orchards (or 2 unequal strips)
                const uSplit = 0.52 + rng() * 0.14;
                const v1 = 0.30 + rng() * 0.08;
                const v2 = 0.64 + rng() * 0.10;
                pushRect(0, uSplit, 0, 1, [v1, v2]);
                pushRect(uSplit, 1, 0, v1);
                pushRect(uSplit, 1, v1, v2);
                pushRect(uSplit, 1, v2, 1);
            } else if (pattern === 2) {
                // Pattern C: Long narrow strip fields (1:3 to 1:4 aspect ratio), with one strip subdivided crosswise
                const u1 = 0.28 + rng() * 0.08;
                const u2 = 0.62 + rng() * 0.10;
                const vSplit = 0.42 + rng() * 0.20;
                pushRect(0, u1, 0, 1);
                pushRect(u1, u2, 0, 1, [vSplit]);
                pushRect(u2, 1, 0, vSplit);
                pushRect(u2, 1, vSplit, 1);
            } else {
                // Pattern D: Staggered offset rectangular fields (zero 4-way X-intersections)
                const vMid = 0.44 + rng() * 0.14;
                const uTop = 0.34 + rng() * 0.12;
                const uBot = 0.60 + rng() * 0.14;
                pushRect(0, uTop, 0, vMid);
                pushRect(uTop, 1, 0, vMid, [], [uBot]);
                pushRect(0, uBot, vMid, 1, [], [], [], [uTop]);
                pushRect(uBot, 1, vMid, 1);
            }

            // Test each UV parcel; if a road cuts across it, try splitting it once along its longer axis so fields sit beside the road
            const queue = uvRects.map(r => ({ ...r, depth: 0 }));
            while (queue.length > 0) {
                const rect = queue.shift();
                const mapUV = (u, v) => flipAxes ? bilerp(blk, v, u) : bilerp(blk, u, v);

                let blocked = false;
                let roadInside = false;
                let slopeSum = 0;
                for (let iu = 0; iu <= 3 && !blocked; iu++) {
                    for (let iv = 0; iv <= 3; iv++) {
                        const su = rect.u0 + (rect.u1 - rect.u0) * (iu / 3);
                        const sv = rect.v0 + (rect.v1 - rect.v0) * (iv / 3);
                        const pt = mapUV(su, sv);
                        if (isBlockedByBuildingOrWater(pt.x, pt.z)) {
                            blocked = true;
                            break;
                        }
                        if (this.generator.getSlope) {
                            const sl = this.generator.getSlope(pt.x, pt.z);
                            slopeSum += sl;
                            if (sl > 0.68) {
                                blocked = true;
                                break;
                            }
                        }
                        // Check interior (away from roadside boundary hedge) for roads cutting through the middle of the field
                        const isInterior = iu > 0 && iu < 3 && iv > 0 && iv < 3;
                        if (isInterior && this.generator.isNearRoad?.(pt.x, pt.z, 3.8)) {
                            roadInside = true;
                        }
                    }
                }
                if (blocked || (slopeSum / 16) > 0.48) continue;
                if (roadInside) {
                    const du = rect.u1 - rect.u0;
                    const dv = rect.v1 - rect.v0;
                    if (rect.depth < 2 && Math.max(du, dv) > 0.28) {
                        if (du >= dv) {
                            const um = (rect.u0 + rect.u1) * 0.5;
                            queue.push({ u0: rect.u0, u1: um - 0.03, v0: rect.v0, v1: rect.v1, extraRightV: [], extraBottomU: [], extraLeftV: [], extraTopU: [], depth: rect.depth + 1 });
                            queue.push({ u0: um + 0.03, u1: rect.u1, v0: rect.v0, v1: rect.v1, extraRightV: [], extraBottomU: [], extraLeftV: [], extraTopU: [], depth: rect.depth + 1 });
                        } else {
                            const vm = (rect.v0 + rect.v1) * 0.5;
                            queue.push({ u0: rect.u0, u1: rect.u1, v0: rect.v0, v1: vm - 0.03, extraRightV: [], extraBottomU: [], extraLeftV: [], extraTopU: [], depth: rect.depth + 1 });
                            queue.push({ u0: rect.u0, u1: rect.u1, v0: vm + 0.03, v1: rect.v1, extraRightV: [], extraBottomU: [], extraLeftV: [], extraTopU: [], depth: rect.depth + 1 });
                        }
                    }
                    continue;
                }

                // Build perimeter vertex loop including any collinear T-junction split points so shared sub-edges match 1-to-1
                const loop = [];
                loop.push(mapUV(rect.u0, rect.v0));
                for (const tu of [...rect.extraTopU].sort((a, b) => a - b)) {
                    if (tu > rect.u0 + 0.01 && tu < rect.u1 - 0.01) loop.push(mapUV(tu, rect.v0));
                }
                loop.push(mapUV(rect.u1, rect.v0));
                for (const rv of [...rect.extraRightV].sort((a, b) => a - b)) {
                    if (rv > rect.v0 + 0.01 && rv < rect.v1 - 0.01) loop.push(mapUV(rect.u1, rv));
                }
                loop.push(mapUV(rect.u1, rect.v1));
                for (const bu of [...rect.extraBottomU].sort((a, b) => b - a)) {
                    if (bu > rect.u0 + 0.01 && bu < rect.u1 - 0.01) loop.push(mapUV(bu, rect.v1));
                }
                loop.push(mapUV(rect.u0, rect.v1));
                for (const lv of [...rect.extraLeftV].sort((a, b) => b - a)) {
                    if (lv > rect.v0 + 0.01 && lv < rect.v1 - 0.01) loop.push(mapUV(rect.u0, lv));
                }

                const corners = [
                    mapUV(rect.u0, rect.v0),
                    mapUV(rect.u1, rect.v0),
                    mapUV(rect.u1, rect.v1),
                    mapUV(rect.u0, rect.v1)
                ];

                rawParcels.push({ blk, loop, corners, rng });
            }
        }

        // Count edge usage across all parcels so we know which edges are shared between two fields
        const ptKey = (p) => `${Math.round(p.x * 10)},${Math.round(p.z * 10)}`;
        const canonicalEdgeKey = (a, b) => {
            const ka = ptKey(a);
            const kb = ptKey(b);
            return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        };
        const edgeCounts = new Map();
        for (const parcel of rawParcels) {
            const n = parcel.loop.length;
            for (let i = 0; i < n; i++) {
                const key = canonicalEdgeKey(parcel.loop[i], parcel.loop[(i + 1) % n]);
                edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
            }
        }

        const seenEdges = new Set();
        for (const parcel of rawParcels) {
            const { blk, loop, corners, rng } = parcel;
            const wLen = Math.hypot(corners[1].x - corners[0].x, corners[1].z - corners[0].z);
            const dLen = Math.hypot(corners[3].x - corners[0].x, corners[3].z - corners[0].z);
            const areaApprox = wLen * dLen;

            let profile;
            if (worldClass === 'earth' && areaApprox < 1400 && rng() < 0.55) {
                profile = earthCrops[4]; // small parcel -> orchard
            } else if (blk.tile === 'meadow' && worldClass === 'earth' && rng() < 0.40) {
                profile = cropPool[5]; // pasture
            } else {
                profile = cropPool[Math.floor(rng() * cropPool.length) % cropPool.length];
            }

            // Align crop furrows parallel to the parcel's longer axis
            const furrowAngle = wLen >= dLen
                ? Math.atan2(corners[1].z - corners[0].z, corners[1].x - corners[0].x)
                : Math.atan2(corners[3].z - corners[0].z, corners[3].x - corners[0].x);

            const cx = (corners[0].x + corners[1].x + corners[2].x + corners[3].x) * 0.25;
            const cz = (corners[0].z + corners[1].z + corners[2].z + corners[3].z) * 0.25;
            const geo = this.generator.getGeologyAt?.(cx, cz) || { color: 0x7d6552, accent: 0x5c4838 };
            const edges = [];

            for (let i = 0; i < loop.length; i++) {
                const a = loop[i];
                const b = loop[(i + 1) % loop.length];
                const edgeLen = Math.hypot(b.x - a.x, b.z - a.z);
                if (edgeLen < 2.0) continue;

                const key = canonicalEdgeKey(a, b);
                if (seenEdges.has(key)) continue;
                seenEdges.add(key);

                const isShared = (edgeCounts.get(key) || 1) >= 2;
                const dx = b.x - a.x;
                const dz = b.z - a.z;
                const edgeAngle = Math.atan2(dx, dz);

                // Check if any road or footpath crosses this boundary; if so, place a gate opening right at the crossing!
                let roadCrossingT = null;
                const samples = Math.max(3, Math.ceil(edgeLen / 2.5));
                for (let s = 1; s < samples; s++) {
                    const t = s / samples;
                    const sx = a.x + dx * t;
                    const sz = a.z + dz * t;
                    if (this.generator.isNearRoad?.(sx, sz, 3.8) || isNearFootpath(sx, sz, 2.2)) {
                        roadCrossingT = t;
                        break;
                    }
                }

                const hasGate = roadCrossingT !== null || (edgeLen >= 8.0 && (isShared ? rng() < 0.78 : rng() < 0.32));
                const wallMeta = { kind: profile.boundaryKind, color: geo.color, accent: geo.accent };

                if (!hasGate || edgeLen < 6.5) {
                    edges.push({ start: a, end: b, ...wallMeta });
                    boundaries.push({ start: a, end: b, ...wallMeta });
                } else {
                    const gt = roadCrossingT !== null ? roadCrossingT : (0.32 + rng() * 0.36);
                    const gapWidth = roadCrossingT !== null ? 4.8 : 3.6;
                    const halfGapT = Math.min(0.28, (gapWidth * 0.5) / edgeLen);
                    const t0 = Math.max(0, gt - halfGapT);
                    const t1 = Math.min(1, gt + halfGapT);
                    if (t0 > 0.03) {
                        const segAEnd = { x: a.x + dx * t0, z: a.z + dz * t0 };
                        edges.push({ start: a, end: segAEnd, ...wallMeta });
                        boundaries.push({ start: a, end: segAEnd, ...wallMeta });
                    }
                    if (t1 < 0.97) {
                        const segBStart = { x: a.x + dx * t1, z: a.z + dz * t1 };
                        edges.push({ start: segBStart, end: b, ...wallMeta });
                        boundaries.push({ start: segBStart, end: b, ...wallMeta });
                    }
                    gates.push({ x: a.x + dx * gt, z: a.z + dz * gt, angle: edgeAngle, width: gapWidth });
                }
            }

            fields.push({
                id: `field-${fields.length}`,
                center: { x: cx, z: cz },
                crop: profile.crop,
                color: profile.color,
                accent: profile.accent,
                furrowAngle,
                boundaryKind: profile.boundaryKind,
                wallColor: geo.color,
                wallAccent: geo.accent,
                corners,
                vertices: loop,
                edges
            });
        }
        return { fields, boundaries, gates };
    }

    getTerrainHeight(x, z) {
        // This can be called frequently, so we avoid logging here to prevent spam.
        return this.generator.getTerrainHeight(x, z);
    }
}
