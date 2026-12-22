import WFC from '../../utils/ndwfc.js';
import ProcGen from '../ProcGen.js';

export const LAND_USE_TYPES = Object.freeze([
    'water',
    'river',
    'lake',
    'beach',
    'wetland',
    'plains',
    'farmland',
    'meadow',
    'scrub',
    'desert',
    'salt_flat',
    'tundra',
    'forest',
    'rainforest',
    'valley',
    'foothills',
    'uplands',
    'cliff',
    'mountain',
    'settlement'
]);

function smoothstep(edge0, edge1, x) {
    if (edge1 <= edge0) return x < edge0 ? 0 : 1;
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

function closestPointOnSegment(px, pz, ax, az, bx, bz) {
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq === 0) return { x: ax, z: az, t: 0, dist: Math.hypot(px - ax, pz - az) };
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
    const cx = ax + t * dx;
    const cz = az + t * dz;
    return { x: cx, z: cz, t, dist: Math.hypot(px - cx, pz - cz) };
}

/**
 * Deterministic Physarum (slime-mould) shortest-path solver on a coarse 2D grid
 * reinforcing low-slope, above-water paths between POIs.
 */
export function generateSlimeMouldRoads(pois = [], terrainGenerator, options = {}) {
    const targetTypes = options.poiTypes || ['settlement', 'research_station', 'ruins', 'landmark'];
    const validPois = (pois || []).filter(p => p && targetTypes.includes(p.type));
    if (validPois.length < 2 || !terrainGenerator) {
        return { roads: [] };
    }

    const gridRes = options.gridRes || 40;
    const worldSize = options.worldSize || terrainGenerator.worldSize || 500;
    const halfWorld = worldSize * 0.5;
    const cellSize = worldSize / gridRes;
    const waterLevel = terrainGenerator.waterLevel ?? -7;
    const roadWidth = options.width || 4.2;
    const shoulderWidth = options.shoulderWidth || 5.0;

    const toGrid = (wx, wz) => ({
        gx: Math.max(0, Math.min(gridRes - 1, Math.floor((wx + halfWorld) / cellSize))),
        gz: Math.max(0, Math.min(gridRes - 1, Math.floor((wz + halfWorld) / cellSize)))
    });
    const toWorld = (gx, gz) => ({
        x: -halfWorld + (gx + 0.5) * cellSize,
        z: -halfWorld + (gz + 0.5) * cellSize
    });

    // Precompute grid heights and base traversal costs
    const heights = new Float32Array(gridRes * gridRes);
    const baseCost = new Float32Array(gridRes * gridRes);
    for (let gz = 0; gz < gridRes; gz++) {
        for (let gx = 0; gx < gridRes; gx++) {
            const { x, z } = toWorld(gx, gz);
            const h = terrainGenerator.getTerrainHeight(x, z);
            heights[gz * gridRes + gx] = h;
        }
    }

    for (let gz = 0; gz < gridRes; gz++) {
        for (let gx = 0; gx < gridRes; gx++) {
            const idx = gz * gridRes + gx;
            const h = heights[idx];
            const { x, z } = toWorld(gx, gz);
            let maxSlope = 0;
            let minN = h;
            let maxN = h;
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const nx = gx + dx;
                const nz = gz + dz;
                if (nx >= 0 && nx < gridRes && nz >= 0 && nz < gridRes) {
                    const nh = heights[nz * gridRes + nx];
                    const dh = Math.abs(nh - h) / cellSize;
                    if (dh > maxSlope) maxSlope = dh;
                    if (nh < minN) minN = nh;
                    if (nh > maxN) maxN = nh;
                }
            }
            const roughness = (maxN - minN) / cellSize;
            const inLake = typeof terrainGenerator.isInLakeOrSea === 'function'
                ? terrainGenerator.isInLakeOrSea(x, z, 0)
                : false;
            const nearRiver = typeof terrainGenerator.isNearRiver === 'function'
                ? terrainGenerator.isNearRiver(x, z, 2)
                : false;
            const waterPenalty = (h < waterLevel + 0.6 || inLake) ? 280 : 0;
            const riverPenalty = nearRiver ? 85 : 0;
            baseCost[idx] = 1 + maxSlope * 18 + roughness * 10 + waterPenalty + riverPenalty;
        }
    }

    // Build minimum spanning tree over valid POIs so all are connected deterministically
    const connected = new Set([0]);
    const edges = [];
    while (connected.size < validPois.length) {
        let bestA = -1;
        let bestB = -1;
        let bestDist = Infinity;
        for (const a of connected) {
            for (let b = 0; b < validPois.length; b++) {
                if (connected.has(b)) continue;
                const d = Math.hypot(validPois[a].x - validPois[b].x, validPois[a].z - validPois[b].z);
                if (d < bestDist) {
                    bestDist = d;
                    bestA = a;
                    bestB = b;
                }
            }
        }
        if (bestB === -1) break;
        connected.add(bestB);
        edges.push([validPois[bestA], validPois[bestB]]);
    }

    // Physarum conductance field: reinforced along traversed cells
    const conductance = new Float32Array(gridRes * gridRes).fill(1.0);
    const neighbors = [
        [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
        [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414]
    ];

    const findPath = (startPoi, endPoi) => {
        const s = toGrid(startPoi.x, startPoi.z);
        const e = toGrid(endPoi.x, endPoi.z);
        const startIdx = s.gz * gridRes + s.gx;
        const endIdx = e.gz * gridRes + e.gx;

        const dist = new Float32Array(gridRes * gridRes).fill(Infinity);
        const prev = new Int32Array(gridRes * gridRes).fill(-1);
        const visited = new Uint8Array(gridRes * gridRes);
        dist[startIdx] = 0;

        // Simple deterministic priority queue
        const queue = [startIdx];
        while (queue.length > 0) {
            let bestPos = 0;
            for (let i = 1; i < queue.length; i++) {
                if (dist[queue[i]] < dist[queue[bestPos]]) bestPos = i;
            }
            const curr = queue.splice(bestPos, 1)[0];
            if (visited[curr]) continue;
            visited[curr] = 1;
            if (curr === endIdx) break;

            const cx = curr % gridRes;
            const cz = Math.floor(curr / gridRes);
            for (const [dx, dz, stepLen] of neighbors) {
                const nx = cx + dx;
                const nz = cz + dz;
                if (nx < 0 || nx >= gridRes || nz < 0 || nz >= gridRes) continue;
                const nIdx = nz * gridRes + nx;
                if (visited[nIdx]) continue;
                const stepCost = stepLen * (baseCost[nIdx] / conductance[nIdx]);
                const alt = dist[curr] + stepCost;
                if (alt < dist[nIdx]) {
                    dist[nIdx] = alt;
                    prev[nIdx] = curr;
                    queue.push(nIdx);
                }
            }
        }

        const path = [];
        let cur = endIdx;
        while (cur !== -1) {
            path.push(cur);
            if (cur === startIdx) break;
            cur = prev[cur];
        }
        path.reverse();
        return path;
    };

    const roads = [];
    edges.forEach(([fromPoi, toPoi], edgeIdx) => {
        // 2-pass Physarum reinforcement
        let gridPath = findPath(fromPoi, toPoi);
        for (const idx of gridPath) {
            conductance[idx] = Math.min(4.0, conductance[idx] + 0.85);
        }
        gridPath = findPath(fromPoi, toPoi);

        const rawPoints = gridPath.map(idx => {
            const gx = idx % gridRes;
            const gz = Math.floor(idx / gridRes);
            return toWorld(gx, gz);
        });
        if (rawPoints.length > 0) {
            rawPoints[0] = { x: fromPoi.x, z: fromPoi.z };
            rawPoints[rawPoints.length - 1] = { x: toPoi.x, z: toPoi.z };
        }

        // Smooth polyline (5 iterative Laplacian passes, keeping endpoints fixed) for curved splines
        let smoothed = rawPoints.map(pt => ({ ...pt }));
        for (let pass = 0; pass < 5; pass++) {
            smoothed = smoothed.map((pt, i) => {
                if (i === 0 || i === smoothed.length - 1) return { ...pt };
                const prev = smoothed[i - 1];
                const next = smoothed[i + 1];
                return {
                    x: prev.x * 0.25 + pt.x * 0.5 + next.x * 0.25,
                    z: prev.z * 0.25 + pt.z * 0.5 + next.z * 0.25
                };
            });
        }

        // Resample smoothed polyline at ~4m intervals so road curves & cuttings follow hills smoothly
        const densePts = [];
        for (let i = 0; i < smoothed.length - 1; i++) {
            const a = smoothed[i];
            const b = smoothed[i + 1];
            const segLen = Math.hypot(b.x - a.x, b.z - a.z);
            const divs = Math.max(1, Math.ceil(segLen / 4.0));
            for (let s = 0; s < divs; s++) {
                const t = s / divs;
                densePts.push({
                    x: a.x + (b.x - a.x) * t,
                    z: a.z + (b.z - a.z) * t
                });
            }
        }
        densePts.push({ x: smoothed[smoothed.length - 1].x, z: smoothed[smoothed.length - 1].z });

        // Compute raw profile and smooth road longitudinal grade (6 iterative passes for true cuttings & embankments)
        const rawElevs = densePts.map(pt => terrainGenerator.getTerrainHeight(pt.x, pt.z));
        let gradedElevs = rawElevs.slice();
        for (let pass = 0; pass < 6; pass++) {
            const next = gradedElevs.slice();
            for (let idx = 1; idx < gradedElevs.length - 1; idx++) {
                next[idx] = gradedElevs[idx - 1] * 0.2 + gradedElevs[idx] * 0.6 + gradedElevs[idx + 1] * 0.2;
            }
            gradedElevs = next;
        }

        const points = densePts.map((pt, idx) => {
            const rawY = rawElevs[idx];
            const gradeY = gradedElevs[idx];
            const nearRiver = typeof terrainGenerator.isNearRiver === 'function'
                ? terrainGenerator.isNearRiver(pt.x, pt.z, 1.5)
                : false;
            const isBridge = nearRiver || rawY < waterLevel + 0.5;
            return {
                x: pt.x,
                z: pt.z,
                y: isBridge ? Math.max(waterLevel + 2.2, rawY + 0.8) : gradeY,
                ...(isBridge ? { isBridge: true } : {})
            };
        });

        roads.push({
            id: `road_${edgeIdx}`,
            fromId: fromPoi.id || fromPoi.name || `poi_${edgeIdx}_a`,
            toId: toPoi.id || toPoi.name || `poi_${edgeIdx}_b`,
            width: roadWidth,
            shoulderWidth,
            points
        });
    });

    return { roads };
}

/**
 * Collapses a macro land-use grid using WFC pinned by terrain height, water level, and POIs.
 */
export function generateMacroLandUseWFC(terrainGenerator, options = {}) {
    const gridSize = options.gridSize || 16;
    const worldSize = options.worldSize || terrainGenerator?.worldSize || 500;
    const cellSize = worldSize / gridSize;
    const halfWorld = worldSize * 0.5;
    const waterLevel = terrainGenerator?.waterLevel ?? -7;
    const worldClass = terrainGenerator?.biome?.worldClass || 'earth';

    const procGen = terrainGenerator?.procGen || ProcGen;
    const prng = procGen.create32PRNG(
        procGen.deriveSeed(options.seed || terrainGenerator?.seed || 'macro-wfc', 'land-use')
    );

    // 0: water, 1: river, 2: lake, 3: beach, 4: wetland,
    // 5: plains, 6: farmland, 7: meadow, 8: scrub, 9: desert,
    // 10: salt_flat, 11: tundra, 12: forest, 13: rainforest, 14: valley,
    // 15: foothills, 16: uplands, 17: cliff, 18: mountain, 19: settlement
    const weights = worldClass === 'alien'
        ? [1.0, 0.7, 0.6, 0.7, 1.1, 0.9, 0.4, 0.7, 1.2, 1.0, 0.8, 0.9, 1.1, 1.4, 0.9, 1.0, 1.1, 0.8, 1.0, 0.5]
        : worldClass === 'fantasy'
            ? [1.0, 0.8, 0.7, 0.7, 0.9, 1.2, 1.1, 1.5, 0.7, 0.5, 0.3, 0.6, 1.7, 1.1, 1.0, 1.1, 0.9, 0.7, 1.0, 0.7]
            : [1.0, 0.8, 0.7, 0.8, 0.9, 1.5, 1.4, 1.5, 0.9, 0.7, 0.4, 0.6, 1.5, 0.9, 1.0, 1.1, 0.9, 0.6, 1.0, 0.6];

    // Adjacency rules: allow smooth transitions between compatible coastal, hydrological, and elevation/climate land uses
    const compatible = [
        // Hydrology & coast
        [0, 3], [0, 4], [0, 1], [0, 17],
        [1, 2], [1, 4], [1, 5], [1, 6], [1, 7], [1, 12], [1, 13], [1, 14], [1, 15], [1, 19],
        [2, 3], [2, 4], [2, 5], [2, 6], [2, 7], [2, 12], [2, 14], [2, 15],
        [3, 4], [3, 5], [3, 8], [3, 9], [3, 10], [3, 17], [3, 19],
        [4, 5], [4, 6], [4, 7], [4, 12], [4, 13], [4, 14],
        // Lowlands & open biomes
        [5, 6], [5, 7], [5, 8], [5, 12], [5, 14], [5, 15], [5, 19],
        [6, 7], [6, 12], [6, 14], [6, 15], [6, 19],
        [7, 12], [7, 14], [7, 15], [7, 16], [7, 19],
        [8, 9], [8, 10], [8, 11], [8, 15], [8, 16], [8, 19],
        [9, 10], [9, 15], [9, 16], [9, 17], [9, 18], [9, 19],
        [11, 12], [11, 15], [11, 16], [11, 17], [11, 18], [11, 19],
        // Forests & valleys
        [12, 13], [12, 14], [12, 15], [12, 16], [12, 19],
        [13, 14], [13, 15], [13, 19],
        [14, 15], [14, 16], [14, 19],
        // Elevation & highlands
        [15, 16], [15, 17], [15, 18], [15, 19],
        [16, 17], [16, 18], [16, 19],
        [17, 18]
    ];
    const rules = [];
    for (let i = 0; i < LAND_USE_TYPES.length; i++) {
        rules.push([0, i, i], [1, i, i]);
    }
    for (const [a, b] of compatible) {
        rules.push([0, a, b], [0, b, a], [1, a, b], [1, b, a]);
    }

    const wave = {};
    const heightGrid = [];
    const pois = terrainGenerator?.pointsOfInterest || [];
    for (let gz = 0; gz < gridSize; gz++) {
        const hRow = [];
        for (let gx = 0; gx < gridSize; gx++) {
            const wx = -halfWorld + (gx + 0.5) * cellSize;
            const wz = -halfWorld + (gz + 0.5) * cellSize;
            const h = terrainGenerator ? terrainGenerator.getTerrainHeight(wx, wz) : 0;
            hRow.push(h);

            const nearSettlement = pois.some(p =>
                ['settlement', 'research_station'].includes(p.type) &&
                Math.hypot(p.x - wx, p.z - wz) < cellSize * 0.9
            );
            const nearAnySettlementMargin = pois.some(p =>
                ['settlement', 'research_station'].includes(p.type) &&
                Math.hypot(p.x - wx, p.z - wz) < cellSize * 2.1
            );

            if (nearSettlement) {
                wave[`${gx},${gz}`] = 19; // settlement
            } else if (h < waterLevel - 1.5) {
                wave[`${gx},${gz}`] = 0; // water
            } else if (h < waterLevel + 0.6) {
                wave[`${gx},${gz}`] = prng.nextDouble() < 0.55 ? 3 : 4; // beach or wetland
            } else if (h > waterLevel + 34 && !nearAnySettlementMargin) {
                wave[`${gx},${gz}`] = 18; // mountain
            } else if (h > waterLevel + 24) {
                wave[`${gx},${gz}`] = 15; // foothills
            }
        }
        heightGrid.push(hRow);
    }

    const wfc = new WFC({
        nd: 2,
        weights,
        rules,
        wave,
        rng: () => prng.nextDouble()
    });
    wfc.expand([0, 0], [gridSize, gridSize]);

    let steps = 0;
    const maxSteps = gridSize * gridSize * 6;
    while (!wfc.step() && steps < maxSteps) {
        steps++;
    }
    const readout = wfc.readout();
    const cells = [];
    for (let gz = 0; gz < gridSize; gz++) {
        const row = [];
        for (let gx = 0; gx < gridSize; gx++) {
            const val = readout[`${gx},${gz}`];
            if (typeof val === 'number' && LAND_USE_TYPES[val]) {
                row.push(LAND_USE_TYPES[val]);
            } else {
                // Deterministic height-based fallback if WFC hits a contradiction
                const h = heightGrid[gz][gx];
                if (h < waterLevel - 1.5) row.push('water');
                else if (h < waterLevel + 0.6) row.push('beach');
                else if (h > 22) row.push('mountain');
                else if (h > 15) row.push('foothills');
                else row.push('meadow');
            }
        }
        cells.push(row);
    }

    return {
        gridSize,
        cellSize,
        worldSize,
        cells,
        getLandUseAt(x, z) {
            const gx = Math.max(0, Math.min(gridSize - 1, Math.floor((x + halfWorld) / cellSize)));
            const gz = Math.max(0, Math.min(gridSize - 1, Math.floor((z + halfWorld) / cellSize)));
            return cells[gz][gx];
        }
    };
}

/**
 * Computes smooth cuttings & embankments along each road polyline using Hermite smoothstep
 * across [width/2, width/2 + shoulderWidth].
 */
export function evaluateRoadGrading(x, z, baseHeight, roadCorridors) {
    if (!roadCorridors || roadCorridors.length === 0) return baseHeight;

    let height = baseHeight;
    for (const road of roadCorridors) {
        const pts = road?.points;
        if (!pts || pts.length < 2) continue;

        const halfWidth = Math.max((road.width ?? 4.2) * 0.75, 4.5);
        const shoulder = Math.max(road.shoulderWidth ?? 6.0, 10.0);
        const outerRadius = halfWidth + shoulder;

        let bestDist = Infinity;
        let targetY = height;
        for (let i = 0; i < pts.length - 1; i++) {
            const a = pts[i];
            const b = pts[i + 1];
            if (a.isBridge || b.isBridge) continue;
            const hit = closestPointOnSegment(x, z, a.x, a.z, b.x, b.z);
            if (hit.dist < bestDist) {
                bestDist = hit.dist;
                targetY = a.y + (b.y - a.y) * hit.t;
            }
        }

        if (bestDist < outerRadius) {
            const t = smoothstep(halfWidth, outerRadius, bestDist);
            height = targetY * (1 - t) + height * t;
        }
    }
    return height;
}

/**
 * Smoothly blends terrain around buildings/plazas to the pad elevation (radius + falloff),
 * skipped for mountain-top castles (flattenGround: false).
 */
export function evaluatePadGrading(x, z, baseHeight, flattenPads) {
    if (!flattenPads || flattenPads.length === 0) return baseHeight;

    // 1. If (x, z) lies inside one or more core flat building/plaza pads, lock it to the core pad height
    //    (prioritizing specific building pads over broad settlement pads, and NEVER allowing
    //    another pad's sloped falloff skirt to tilt a building's flat foundation pad!)
    let coreWeightSum = 0;
    let coreHeightSum = 0;
    let minCoreRadius = Infinity;
    let tightestCoreY = baseHeight;
    for (const pad of flattenPads) {
        if (!pad || pad.flattenGround === false) continue;
        const radius = pad.radius ?? 6;
        const dist = Math.hypot(x - pad.x, z - pad.z);
        if (dist <= radius) {
            if (radius < minCoreRadius) {
                minCoreRadius = radius;
                tightestCoreY = pad.y;
            }
            const w = 1 / Math.max(1, radius * radius);
            coreWeightSum += w;
            coreHeightSum += pad.y * w;
        }
    }
    if (coreWeightSum > 0) {
        return minCoreRadius <= 30 ? tightestCoreY : (coreHeightSum / coreWeightSum);
    }

    // 2. Outside all core pads, smoothly blend surrounding falloff embankments/cuttings
    let height = baseHeight;
    for (const pad of flattenPads) {
        if (!pad || pad.flattenGround === false) continue;
        const radius = pad.radius ?? 6;
        const falloff = pad.falloff ?? 6;
        const outerRadius = radius + falloff;
        const dist = Math.hypot(x - pad.x, z - pad.z);
        if (dist < outerRadius) {
            const t = smoothstep(radius, outerRadius, dist);
            height = pad.y * (1 - t) + height * t;
        }
    }
    return height;
}

function _modulateTileHeight(tile, x, z, baseHeight, waterLevel, ridge, detail, fine, procGen) {
    switch (tile) {
        case 'water':
            return Math.min(baseHeight, waterLevel - 2.5 - 1.5 * ridge);
        case 'lake':
            return Math.min(baseHeight, waterLevel - 1.8 - 0.8 * Math.abs(detail));
        case 'river':
            return Math.min(baseHeight, waterLevel - 1.2 + 0.4 * detail);
        case 'beach': {
            const shoreTarget = waterLevel + 0.8 + 0.5 * detail;
            return baseHeight * 0.35 + shoreTarget * 0.65;
        }
        case 'wetland':
            return Math.min(baseHeight, waterLevel + 1.2) + 0.35 * detail;
        case 'salt_flat': {
            const flatTarget = waterLevel + 1.8 + 0.15 * fine;
            return baseHeight * 0.2 + flatTarget * 0.8;
        }
        case 'plains': {
            const plainsTarget = Math.max(waterLevel + 3.0, baseHeight * 0.6) + 0.8 * detail;
            return baseHeight * 0.5 + plainsTarget * 0.5;
        }
        case 'farmland':
        case 'settlement': {
            const target = Math.max(waterLevel + 5.0, baseHeight * 0.45);
            return baseHeight * 0.65 + target * 0.35 + 0.25 * fine;
        }
        case 'meadow':
            return baseHeight + 1.2 * detail + 0.4 * fine;
        case 'scrub':
            return baseHeight + 1.6 * detail + 0.8 * fine;
        case 'tundra':
            return baseHeight + 1.4 * ridge + 0.7 * fine;
        case 'desert':
            return baseHeight + 3.2 * Math.abs(procGen.simplex2D(x * 0.025, z * 0.012)) + 0.6 * fine;
        case 'forest':
            return baseHeight + 2.5 * detail + 0.7 * fine;
        case 'rainforest':
            return baseHeight + 3.0 * detail + 1.1 * fine;
        case 'valley':
            return baseHeight - 3.5 + 1.5 * detail + 0.4 * fine;
        case 'foothills':
            return baseHeight + 4.5 * ridge + 1.8 * detail;
        case 'uplands':
            return baseHeight + 5.5 + 2.5 * detail + 0.8 * fine;
        case 'cliff': {
            const stepped = Math.round((baseHeight + 6.0 * ridge) * 0.5) * 2.0;
            return stepped + 1.5 * detail;
        }
        case 'mountain':
            return baseHeight + 12.0 * ridge + 3.0 * Math.abs(detail) + 6.0;
        default:
            return baseHeight;
    }
}

export function evaluateLandUseHeightModulation(x, z, baseHeight, landUseGrid, waterLevel = -7, procGen = ProcGen) {
    if (!landUseGrid || !landUseGrid.gridSize || (!landUseGrid.cells && !landUseGrid.tiles)) return baseHeight;
    const { cells, tiles, gridSize, worldSize = 500 } = landUseGrid;
    const half = worldSize * 0.5;
    const cellSize = worldSize / gridSize;
    const fx = Math.max(0, Math.min(gridSize - 1.0001, (x + half) / cellSize - 0.5));
    const fz = Math.max(0, Math.min(gridSize - 1.0001, (z + half) / cellSize - 0.5));
    const gx0 = Math.floor(fx);
    const gz0 = Math.floor(fz);
    const gx1 = Math.min(gridSize - 1, gx0 + 1);
    const gz1 = Math.min(gridSize - 1, gz0 + 1);
    const tx = smoothstep(0, 1, fx - gx0);
    const tz = smoothstep(0, 1, fz - gz0);

    const getTile = (gx, gz) => (cells ? cells[gz]?.[gx] : tiles?.[`${gx},${gz}`]) || null;
    const ridge = Math.abs(procGen.simplex2D(x * 0.02, z * 0.02));
    const detail = procGen.simplex2D(x * 0.04, z * 0.04);
    const fine = procGen.simplex2D(x * 0.09, z * 0.09);

    const h00 = _modulateTileHeight(getTile(gx0, gz0), x, z, baseHeight, waterLevel, ridge, detail, fine, procGen);
    const h10 = _modulateTileHeight(getTile(gx1, gz0), x, z, baseHeight, waterLevel, ridge, detail, fine, procGen);
    const h01 = _modulateTileHeight(getTile(gx0, gz1), x, z, baseHeight, waterLevel, ridge, detail, fine, procGen);
    const h11 = _modulateTileHeight(getTile(gx1, gz1), x, z, baseHeight, waterLevel, ridge, detail, fine, procGen);

    const hx0 = h00 * (1 - tx) + h10 * tx;
    const hx1 = h01 * (1 - tx) + h11 * tx;
    return hx0 * (1 - tz) + hx1 * tz;
}
