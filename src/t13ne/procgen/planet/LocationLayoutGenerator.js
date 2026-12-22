/**
 * @module Procgen/Planet/LocationLayoutGenerator
 * @description Combines UHPP N-Dimensional Wave Function Collapse (WFC) tiling with
 * multi-octave 3D fBm noise (`ProcGen.fbm3D`) on `PlanetSurfaceGenerator` terrain to lay out
 * settlement clusters, streets, paths, culture-styled buildings, and dense foliage clusters.
 */

import ProcGen from '../ProcGen.js';
import WFC from '../../utils/ndwfc.js';
import { pickMaterial } from '../culture/CultureProfile.js';
import { costDescendant } from '../sway/SwayCosting.js';

export const SETTLEMENT_TILES = Object.freeze({
    EMPTY: 0,
    PLAZA: 1,
    STREET_NS: 2,
    STREET_EW: 3,
    STREET_CROSS: 4,
    BUILDING: 5,
    LANDMARK: 6,
    PARK_FOLIAGE: 7,
    PATH: 8
});

export const TILE_NAMES = Object.freeze([
    'empty',
    'plaza',
    'street_ns',
    'street_ew',
    'street_cross',
    'building',
    'landmark',
    'park_foliage',
    'path'
]);

const DEFAULT_WEIGHTS = Object.freeze([
    1.8, // 0: empty
    0.8, // 1: plaza
    1.4, // 2: street_ns
    1.4, // 3: street_ew
    0.9, // 4: street_cross
    2.4, // 5: building
    0.4, // 6: landmark
    1.3, // 7: park_foliage
    1.2  // 8: path
]);

function buildSettlementWFCRules() {
    // Axis 0 = East (+x), Axis 1 = South (+z)
    const rules = [];
    const allowPair = (axis, a, b) => {
        rules.push([axis, a, b]);
        rules.push([axis, b, a]);
    };
    const allowSelf = (axis, t) => rules.push([axis, t, t]);

    const { EMPTY, PLAZA, STREET_NS, STREET_EW, STREET_CROSS, BUILDING, LANDMARK, PARK_FOLIAGE, PATH } = SETTLEMENT_TILES;

    // Self-adjacency
    for (const t of [EMPTY, PLAZA, STREET_NS, STREET_EW, BUILDING, PARK_FOLIAGE, PATH]) {
        allowSelf(0, t);
        allowSelf(1, t);
    }

    // North-South streets continue along Z (axis 1), flank buildings/plazas/paths/empty along X (axis 0)
    allowPair(1, STREET_NS, STREET_CROSS);
    allowPair(1, STREET_NS, PLAZA);
    allowPair(1, STREET_NS, PATH);
    allowPair(1, STREET_NS, EMPTY);
    for (const side of [BUILDING, PLAZA, PARK_FOLIAGE, PATH, EMPTY, STREET_CROSS]) {
        allowPair(0, STREET_NS, side);
    }

    // East-West streets continue along X (axis 0), flank buildings/plazas/paths/empty along Z (axis 1)
    allowPair(0, STREET_EW, STREET_CROSS);
    allowPair(0, STREET_EW, PLAZA);
    allowPair(0, STREET_EW, PATH);
    allowPair(0, STREET_EW, EMPTY);
    for (const side of [BUILDING, PLAZA, PARK_FOLIAGE, PATH, EMPTY, STREET_CROSS]) {
        allowPair(1, STREET_EW, side);
    }

    // Cross intersections link to streets, plazas, paths, buildings
    for (const axis of [0, 1]) {
        for (const t of [PLAZA, BUILDING, PATH, EMPTY]) {
            allowPair(axis, STREET_CROSS, t);
        }
        // Plazas border landmarks, buildings, paths, parks, empty
        for (const t of [LANDMARK, BUILDING, PARK_FOLIAGE, PATH, EMPTY]) {
            allowPair(axis, PLAZA, t);
        }
        // Buildings border paths, parks, empty, landmarks
        for (const t of [PATH, PARK_FOLIAGE, EMPTY, LANDMARK]) {
            allowPair(axis, BUILDING, t);
        }
        // Paths & parks & empty transition freely
        allowPair(axis, PATH, PARK_FOLIAGE);
        allowPair(axis, PATH, EMPTY);
        allowPair(axis, PARK_FOLIAGE, EMPTY);
        allowPair(axis, LANDMARK, PARK_FOLIAGE);
    }

    return rules;
}

const SETTLEMENT_WFC_RULES = buildSettlementWFCRules();

function solveGridWithWFC({ gridSize, pinnedTiles, weights, rng }) {
    const maxRetries = 4;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        const wfc = new WFC({
            nd: 2,
            weights: [...weights],
            rules: SETTLEMENT_WFC_RULES,
            wave: { ...pinnedTiles },
            rng
        });
        wfc.expand([0, 0], [gridSize, gridSize]);

        const cap = gridSize * gridSize * 3;
        let done = false;
        for (let step = 0; step < cap; step++) {
            done = wfc.step();
            if (done) break;
        }
        const state = wfc.readout();
        const filled = Object.values(state).filter(v => typeof v === 'number').length;
        if (done && filled >= gridSize * gridSize) {
            return state;
        }
    }

    // Deterministic fallback preserving pinned tiles if WFC hit a rare edge contradiction
    const fallback = { ...pinnedTiles };
    for (let z = 0; z < gridSize; z++) {
        for (let x = 0; x < gridSize; x++) {
            const key = `${x},${z}`;
            if (fallback[key] !== undefined) continue;
            const mid = Math.floor(gridSize / 2);
            if (x === mid && z === mid) fallback[key] = SETTLEMENT_TILES.PLAZA;
            else if (x === mid) fallback[key] = SETTLEMENT_TILES.STREET_NS;
            else if (z === mid) fallback[key] = SETTLEMENT_TILES.STREET_EW;
            else fallback[key] = rng() > 0.45 ? SETTLEMENT_TILES.BUILDING : SETTLEMENT_TILES.PATH;
        }
    }
    return fallback;
}

function selectBuildingStyleForCulture(culture, fallbackStyle = 'vernacular') {
    if (!culture?.axes) return fallbackStyle;
    const a = culture.axes;
    if (a.organic > 0.65) return 'organic';
    if (a.martial > 0.65 && a.austerity > 0.55) return 'brutalist';
    if (a.ornamentation > 0.62) return 'vernacular';
    if ((culture.techniques || []).some(t => /electronics|electrics|mechanics/i.test(t))) return 'industrial';
    if (a.austerity > 0.6) return 'nomadic';
    return fallbackStyle;
}

/**
 * Generates a deterministic WFC + fBm settlement layout anchored to a terrain point.
 */
export function generateSettlementLayout(center, terrainGenerator, {
    culture = null,
    gridSize = 9,
    cellSize = 10,
    seed = null,
    buildingGenerator = null,
    placedFootprints = []
} = {}) {
    const size = Math.max(5, Math.min(17, Math.trunc(gridSize) || 9));
    const cell = Math.max(4, Number(cellSize) || 10);
    const half = (size - 1) / 2;
    const cx = Number(center?.x) || 0;
    const cz = Number(center?.z) || 0;
    const layoutSeed = seed || `${terrainGenerator?.seed || 'planet'}:settlement:${Math.round(cx)}:${Math.round(cz)}`;
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(layoutSeed, 'wfc-settlement'));

    // Cultural weights adjust plaza/park/building prevalence
    const weights = [...DEFAULT_WEIGHTS];
    if (culture?.axes) {
        weights[SETTLEMENT_TILES.PARK_FOLIAGE] *= 0.7 + culture.axes.organic * 0.9;
        weights[SETTLEMENT_TILES.BUILDING] *= 0.75 + culture.axes.massiveness * 0.6;
        weights[SETTLEMENT_TILES.PLAZA] *= 0.75 + culture.axes.sacred * 0.7;
    }

    const pinnedTiles = {};
    const mid = Math.floor(size / 2);
    pinnedTiles[`${mid},${mid}`] = SETTLEMENT_TILES.PLAZA;
    if (mid > 0) pinnedTiles[`${mid},${mid - 1}`] = SETTLEMENT_TILES.STREET_NS;
    if (mid + 1 < size) pinnedTiles[`${mid + 1},${mid}`] = SETTLEMENT_TILES.STREET_EW;

    const waterLevel = Number(terrainGenerator?.waterLevel ?? -10);
    for (let z = 0; z < size; z++) {
        for (let x = 0; x < size; x++) {
            const key = `${x},${z}`;
            if (pinnedTiles[key] !== undefined) continue;
            const wx = cx + (x - half) * cell;
            const wz = cz + (z - half) * cell;
            const h = terrainGenerator?.getTerrainHeight ? terrainGenerator.getTerrainHeight(wx, wz) : 0;
            const slopeX = terrainGenerator?.getTerrainHeight
                ? Math.abs(terrainGenerator.getTerrainHeight(wx + 2, wz) - terrainGenerator.getTerrainHeight(wx - 2, wz))
                : 0;
            const slopeZ = terrainGenerator?.getTerrainHeight
                ? Math.abs(terrainGenerator.getTerrainHeight(wx, wz + 2) - terrainGenerator.getTerrainHeight(wx, wz - 2))
                : 0;
            if (h <= waterLevel - 0.5 || Math.max(slopeX, slopeZ) > 9) {
                pinnedTiles[key] = SETTLEMENT_TILES.EMPTY;
            }
        }
    }

    const collapsed = solveGridWithWFC({
        gridSize: size,
        pinnedTiles,
        weights,
        rng: () => prng.nextDouble()
    });

    const style = selectBuildingStyleForCulture(culture);
    const primaryMaterial = culture
        ? pickMaterial(culture, { hardness: 0.6, categories: ['stone', 'organic', 'metal', 'composite'] }, prng)
        : null;

    const tiles = [];
    const streets = [];
    const paths = [];
    const buildings = [];
    const foliage = [];

    for (let z = 0; z < size; z++) {
        for (let x = 0; x < size; x++) {
            const tileId = Number(collapsed[`${x},${z}`] ?? SETTLEMENT_TILES.EMPTY);
            const tileName = TILE_NAMES[tileId] || 'empty';
            const wx = cx + (x - half) * cell;
            const wz = cz + (z - half) * cell;
            const wy = terrainGenerator?.getTerrainHeight ? terrainGenerator.getTerrainHeight(wx, wz) : 0;
            const fbm = ProcGen.fbm3D(wx * 0.032, 0.5, wz * 0.032, 4);
            const fbmDetail = ProcGen.fbm3D(wx * 0.11, 1.7, wz * 0.11, 3);

            tiles.push({ gx: x, gz: z, tileId, tileName, x: wx, y: wy, z: wz, fbm });

            if ([SETTLEMENT_TILES.STREET_NS, SETTLEMENT_TILES.STREET_EW, SETTLEMENT_TILES.STREET_CROSS, SETTLEMENT_TILES.PLAZA].includes(tileId)) {
                const isEW = tileId === SETTLEMENT_TILES.STREET_EW;
                const isCross = tileId === SETTLEMENT_TILES.STREET_CROSS;
                const isPlaza = tileId === SETTLEMENT_TILES.PLAZA;
                streets.push({
                    id: `street-${x}-${z}`,
                    kind: tileName,
                    x: wx,
                    y: wy + 0.08,
                    z: wz,
                    width: isPlaza ? cell * 0.96 : (isEW || isCross ? cell : cell * 0.44),
                    length: isPlaza ? cell * 0.96 : (isEW ? cell * 0.44 : cell),
                    materialId: primaryMaterial
                });
            } else if (tileId === SETTLEMENT_TILES.PATH) {
                // Connected footpaths are generated as smooth door-to-road / door-to-door splines below
            } else if (tileId === SETTLEMENT_TILES.BUILDING || tileId === SETTLEMENT_TILES.LANDMARK) {
                if (wy <= waterLevel + 0.8) continue;
                const isLandmark = tileId === SETTLEMENT_TILES.LANDMARK;
                const bScale = 0.72 + ((fbm + 1) * 0.5) * 0.55;
                const heightScale = (0.8 + (culture?.axes?.verticality ?? 0.5) * 0.75) * (isLandmark ? 1.45 : 1);
                const baseB = buildingGenerator
                    ? buildingGenerator.generateBuilding(wx, wz, terrainGenerator, isLandmark ? 'research_station' : 'settlement', z * size + x)
                    : null;
                const finalSize = {
                    x: (baseB?.size?.x ?? cell * 0.62) * bScale,
                    y: (baseB?.size?.y ?? 6.4) * heightScale,
                    z: (baseB?.size?.z ?? cell * 0.62) * bScale
                };
                const radius = Math.hypot(finalSize.x, finalSize.z) * 0.5;
                const slope = terrainGenerator?.getSlope ? terrainGenerator.getSlope(wx, wz) : 0;
                if (slope > 0.30) continue;
                if (terrainGenerator?.isInLakeOrSea?.(wx, wz, 1.0)) continue;
                if (terrainGenerator?.isNearRiver?.(wx, wz, radius + 2.0)) continue;
                if (terrainGenerator?.isNearRoad?.(wx, wz, radius + 3.5)) continue;
                if (placedFootprints.some(b => Math.hypot(wx - b.x, wz - b.z) < radius + b.radius + 2.5)) continue;
                placedFootprints.push({ x: wx, z: wz, radius });

                const storyCount = baseB?.stories?.length || (isLandmark ? 3 : 2);
                const storyHeight = finalSize.y / storyCount;
                const scaledStories = Array.from({ length: storyCount }, (_, s) => {
                    const scale = Math.max(0.55, 1 - s * 0.04);
                    return {
                        level: s,
                        width: finalSize.x * scale,
                        depth: finalSize.z * scale,
                        height: storyHeight,
                        y: s * storyHeight,
                        offsetX: 0,
                        offsetZ: 0,
                        setback: s * 0.04
                    };
                });

                const baseSizeX = baseB?.size?.x || finalSize.x;
                const baseSizeY = baseB?.size?.y || finalSize.y;
                const baseSizeZ = baseB?.size?.z || finalSize.z;
                const scaleX = finalSize.x / baseSizeX;
                const scaleY = finalSize.y / baseSizeY;
                const scaleZ = finalSize.z / baseSizeZ;
                const scaledWings = (baseB?.wings || []).map(w => ({
                    ...w,
                    width: w.width * scaleX,
                    height: w.height * scaleY,
                    depth: w.depth * scaleZ,
                    offsetX: w.offsetX * scaleX,
                    offsetZ: w.offsetZ * scaleZ
                }));

                let rot = (Math.floor(prng.nextDouble() * 4) * Math.PI) / 2;
                if (streets.length > 0) {
                    let bestStreet = streets[0];
                    let bestDist = Infinity;
                    for (const st of streets) {
                        const d = Math.hypot(st.x - wx, st.z - wz);
                        if (d < bestDist) {
                            bestDist = d;
                            bestStreet = st;
                        }
                    }
                    rot = Math.atan2(bestStreet.x - wx, bestStreet.z - wz);
                }
                const doorPosition = {
                    x: wx + Math.sin(rot) * (finalSize.z * 0.52),
                    z: wz + Math.cos(rot) * (finalSize.z * 0.52)
                };

                const landmarkTypes = ['classical_townhall', 'cruciform_sanctuary', 'covered_market_arcade', 'courtyard_academy', 'tower'];
                const resolvedType = isLandmark
                    ? landmarkTypes[(x + z) % landmarkTypes.length]
                    : (baseB?.type || 'habitat');
                const scaledEntrance = baseB?.entrance
                    ? {
                        ...baseB.entrance,
                        width: Number((baseB.entrance.width * scaleX).toFixed(2)),
                        depth: Number((baseB.entrance.depth * scaleZ).toFixed(2)),
                        height: Number((baseB.entrance.height * scaleY).toFixed(2))
                    }
                    : null;

                buildings.push({
                    id: baseB?.id || `wfc-building-${x}-${z}-${Math.round(cx)}`,
                    position: { x: wx, y: wy, z: wz },
                    doorPosition,
                    size: finalSize,
                    type: resolvedType,
                    planShape: baseB?.planShape || 'L_plan',
                    style,
                    district: 'wfc-settlement',
                    rotation: rot,
                    attachments: baseB?.attachments || [],
                    entrance: scaledEntrance,
                    stories: scaledStories,
                    wings: scaledWings,
                    roof: baseB?.roof || { style: isLandmark ? 'gabled' : 'gabled', pitch: 0.42, overhang: 0.35 },
                    floorplan: baseB?.floorplan || null,
                    flattenGround: baseB?.flattenGround ?? true,
                    materialId: primaryMaterial,
                    cultureId: culture?.id || null,
                    seed: ProcGen.deriveSeed(layoutSeed, 'bldg', x, z)
                });
            } else if (tileId === SETTLEMENT_TILES.PARK_FOLIAGE) {
                const fx = wx + (prng.nextDouble() - 0.5) * cell * 0.5;
                const fz = wz + (prng.nextDouble() - 0.5) * cell * 0.5;
                const fy = terrainGenerator?.getTerrainHeight ? terrainGenerator.getTerrainHeight(fx, fz) : wy;
                if (fy > waterLevel + 0.8) {
                    const plantH = 2.2 + ((fbmDetail + 1) * 0.5) * 4.5;
                    foliage.push({
                        id: `wfc-flora-${x}-${z}-0`,
                        position: { x: fx, y: fy, z: fz },
                        height: plantH,
                        radius: plantH * 0.24,
                        variant: String(terrainGenerator?.biome?.name || '') === 'desert' ? 'thorn_bush'
                            : String(terrainGenerator?.biome?.name || '') === 'ice' ? 'crystal_spire'
                            : 'broadleaf',
                        branches: [],
                        seed: ProcGen.deriveSeed(layoutSeed, 'flora', x, z, 0)
                    });
                }
            }
        }
    }

    // Connect every building's front door to the nearest street/plaza and to nearby doors
    for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        const door = b.doorPosition || { x: b.position.x, z: b.position.z };
        if (streets.length > 0) {
            let nearest = streets[0];
            let bestDist = Infinity;
            for (const st of streets) {
                const d = Math.hypot(st.x - door.x, st.z - door.z);
                if (d < bestDist) {
                    bestDist = d;
                    nearest = st;
                }
            }
            const midX = (door.x + nearest.x) * 0.5 + (nearest.z - door.z) * 0.06;
            const midZ = (door.z + nearest.z) * 0.5 - (nearest.x - door.x) * 0.06;
            paths.push({
                id: `door-road-${i}`,
                kind: 'footpath',
                width: 1.6,
                points: [{ x: door.x, z: door.z }, { x: midX, z: midZ }, { x: nearest.x, z: nearest.z }]
            });
        }
        for (let j = i + 1; j < buildings.length; j++) {
            const otherDoor = buildings[j].doorPosition || { x: buildings[j].position.x, z: buildings[j].position.z };
            const d = Math.hypot(otherDoor.x - door.x, otherDoor.z - door.z);
            if (d <= 24) {
                const midX = (door.x + otherDoor.x) * 0.5 + (otherDoor.z - door.z) * 0.05;
                const midZ = (door.z + otherDoor.z) * 0.5 - (otherDoor.x - door.x) * 0.05;
                paths.push({
                    id: `door-door-${i}-${j}`,
                    kind: 'footpath',
                    width: 1.4,
                    points: [{ x: door.x, z: door.z }, { x: midX, z: midZ }, { x: otherDoor.x, z: otherDoor.z }]
                });
            }
        }
    }

    const locationCost = costDescendant({
        type: 'Location',
        incarna: 'Yonder',
        culture,
        annexChi: Math.max(2, Math.min(18, Math.round(buildings.length * 0.5))),
        commonality: buildings.length > 10 ? 'Uncommon' : 'Common'
    });

    return {
        id: `settlement-${Math.round(cx)}-${Math.round(cz)}`,
        seed: layoutSeed,
        center: { x: cx, y: terrainGenerator?.getTerrainHeight ? terrainGenerator.getTerrainHeight(cx, cz) : 0, z: cz },
        gridSize: size,
        cellSize: cell,
        cultureId: culture?.id || null,
        style,
        primaryMaterial,
        pricing: locationCost,
        tiles,
        streets,
        paths,
        buildings,
        foliage
    };
}

/**
 * Generates fBm-driven dense foliage clusters across woodland/grove zones on terrain.
 */
export function generateDenseFoliageClusters(terrainGenerator, { count = 120, seed = null } = {}) {
    const layoutSeed = seed || `${terrainGenerator?.seed || 'planet'}:dense-foliage`;
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(layoutSeed, 'foliage'));
    const worldSize = Number(terrainGenerator?.worldSize ?? 500);
    const waterLevel = Number(terrainGenerator?.waterLevel ?? -10);
    const biomeName = String(terrainGenerator?.biome?.name || 'terrestrial');
    const clusters = [];

    for (let i = 0; i < count; i++) {
        const x = (prng.nextDouble() - 0.5) * (worldSize * 0.85);
        const z = (prng.nextDouble() - 0.5) * (worldSize * 0.85);
        const y = terrainGenerator?.getTerrainHeight ? terrainGenerator.getTerrainHeight(x, z) : 0;
        if (y <= waterLevel + 0.8) continue;
        if (terrainGenerator?.isInLakeOrSea?.(x, z, 0.5)) continue;
        if (terrainGenerator?.isNearRoad?.(x, z, 3.0)) continue;
        const slope = terrainGenerator?.getSlope ? terrainGenerator.getSlope(x, z) : 0;
        if (slope > 0.48) continue;
        const landUse = terrainGenerator?.landUseGrid?.getLandUseAt?.(x, z) || null;
        if (['water', 'lake', 'river', 'beach', 'salt_flat', 'cliff', 'settlement'].includes(landUse)) continue;

        const fbm = ProcGen.fbm3D(x * 0.018, 0.25, z * 0.018, 4);
        const density = terrainGenerator?.getDensity ? terrainGenerator.getDensity(x, z) : 0;
        if (fbm + density * 0.5 <= 0.15) continue;

        const height = 2.0 + ((fbm + 1) * 0.5) * 6.5;
        const variant = biomeName === 'ice' ? 'crystal_spire'
            : biomeName === 'desert' ? 'cactus'
            : biomeName === 'volcanic' ? 'fungus'
            : (i % 3 === 0 ? 'conifer' : i % 3 === 1 ? 'broadleaf' : 'shrub');

        clusters.push({
            id: `dense-flora-${i}`,
            position: { x, y, z },
            height,
            radius: height * 0.25,
            variant,
            branches: [],
            seed: ProcGen.deriveSeed(layoutSeed, 'df', i)
        });
    }
    return clusters;
}
