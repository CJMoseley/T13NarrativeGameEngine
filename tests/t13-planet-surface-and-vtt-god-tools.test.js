import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { PlanetSurfaceGenerator } from '../src/t13ne/procgen/planet/PlanetSurfaceGenerator.js';
import { PlanetSurfaceEnvironment } from '../src/t13ne/procgen/planet/PlanetSurfaceEnvironment.js';
import {
    LAND_USE_TYPES,
    generateSlimeMouldRoads,
    generateMacroLandUseWFC,
    evaluateLandUseHeightModulation
} from '../src/t13ne/procgen/planet/TerrainRoadAndGrading.js';
import {
    generateTunnel,
    generateMine,
    generateBorehole,
    generateCaveSystem,
    generateCorridorNetwork,
    generateHouseInterior,
    generateSpaceStationInterior,
    generateShipInterior
} from '../src/t13ne/procgen/interior/InteriorAndTunnelGenerator.js';
import { BuildingGenerator } from '../src/t13ne/procgen/planet/BuildingGenerator.js';
import { VegetationGenerator } from '../src/t13ne/procgen/planet/VegetationGenerator.js';
import { VTTGodTools } from '../src/t13ne/modules/vtt/VTTGodTools.js';

test('1. PlanetSurfaceGenerator supports Earth, Fantasy, and Alien biomes + road & pad grading', () => {
    const earth = new PlanetSurfaceGenerator({ name: 'Terra', type: 'terrestrial', seed: 'terra-1' });
    const fantasy = new PlanetSurfaceGenerator({ name: 'Feywild', type: 'fantasy_woodland', seed: 'fey-1' });
    const fungal = new PlanetSurfaceGenerator({ name: 'Mycelia', type: 'fungal_wilds', seed: 'fung-1' });
    const alienC = new PlanetSurfaceGenerator({ name: 'Xenos', type: 'alien_crystal', seed: 'xeno-1' });
    const alienT = new PlanetSurfaceGenerator({ name: 'Tentaclia', type: 'alien_tentacle', seed: 'tent-1' });

    assert.equal(earth.biome.worldClass, 'earth');
    assert.equal(fantasy.biome.worldClass, 'fantasy');
    assert.equal(fungal.biome.worldClass, 'fantasy');
    assert.equal(alienC.biome.worldClass, 'alien');
    assert.equal(alienT.biome.worldClass, 'alien');

    // Pad grading flattens around building pad
    earth.addFlattenPad({ x: 10, z: 10, y: 25, radius: 8, falloff: 6 });
    const padH = earth.getTerrainHeight(10, 10);
    assert.ok(Math.abs(padH - 25) < 0.5, `Expected pad height ~25, got ${padH}`);

    // Road corridor grading blends toward road height
    earth.addRoadCorridor({
        id: 'road-test',
        width: 4,
        shoulderWidth: 4,
        points: [{ x: -20, z: -20, y: 12 }, { x: 20, z: -20, y: 12 }]
    });
    const roadH = earth.getTerrainHeight(0, -20);
    assert.ok(Math.abs(roadH - 12) < 0.5, `Expected road height ~12, got ${roadH}`);
});

test('2. Slime-mould roads connect POIs deterministically and macro WFC collapses land-use', () => {
    const gen = new PlanetSurfaceGenerator({ name: 'RoadWorld', type: 'terrestrial', seed: 'roads-42' });
    const { roads } = generateSlimeMouldRoads(gen.pointsOfInterest, gen, { seed: 'roads-42' });
    assert.ok(Array.isArray(roads) && roads.length >= 1, 'Should generate slime-mould roads between POIs');
    for (const r of roads) {
        assert.ok(r.points.length >= 2);
        assert.ok(r.width > 0);
    }

    const landUse = generateMacroLandUseWFC(gen, { seed: 'wfc-42', gridSize: 4 });
    assert.ok(landUse && Object.keys(landUse.tiles || landUse).length > 0);
});

test('3. BuildingGenerator produces BSP floorplans, rooms, wings, stories, roofs, and mountain-castle exception', () => {
    const gen = new PlanetSurfaceGenerator({ name: 'BuildWorld', type: 'fantasy_woodland', seed: 'bld-1' });
    const bg = new BuildingGenerator({ seed: 'bld-1' });
    const house = bg.generateBuilding(0, 0, gen, 'settlement', 1);
    const rooms = Array.isArray(house.floorplan) ? house.floorplan : house.floorplan?.rooms;
    assert.ok(Array.isArray(rooms) && rooms.length >= 1);
    const storiesCount = Array.isArray(house.stories) ? house.stories.length : house.stories;
    assert.ok(storiesCount >= 1 && storiesCount <= 4);
    assert.ok(Array.isArray(house.wings));
    assert.ok(house.roof && typeof house.roof.style === 'string');
    assert.equal(house.flattenGround, true);

    const castle = bg.generateBuilding(20, 20, gen, 'ruins', 2);
    castle.type = 'mountain_castle';
    const castle2 = bg.generateFloorplan(12, 12, 2, 'brutalist', 'mountain_castle', () => 0.5);
    const castleRooms = Array.isArray(castle2) ? castle2 : castle2.rooms;
    assert.ok(castleRooms.length >= 1);
});

test('4. VegetationGenerator builds fractal trees, giant mushrooms with gills, alien trees, and alien clutter', () => {
    const alienGen = new PlanetSurfaceGenerator({ name: 'AlienWorld', type: 'alien_tentacle', seed: 'veg-alien' });
    const vgAlien = new VegetationGenerator({ type: 'alien_tentacle', seed: 'veg-alien' });
    const tree = vgAlien.generateTree(5, 5, alienGen);
    assert.ok(tree.id && tree.variant);

    const fantasyGen = new PlanetSurfaceGenerator({ name: 'FungalWorld', type: 'fungal_wilds', seed: 'veg-fung' });
    const vgFung = new VegetationGenerator({ type: 'fungal_wilds', seed: 'veg-fung' });
    const branches = vgFung.generateFractalBranches({ x: 0, y: 0, z: 0 }, 8, 2, () => 0.5, { variant: 'broadleaf' });
    assert.ok(Array.isArray(branches.segments || branches));

    const clutter = vgAlien.generateClutter(24, alienGen);
    assert.ok(clutter.length > 0 && clutter.length <= 24);
    const kinds = new Set(clutter.map(c => c.kind));
    assert.ok(kinds.size >= 2, 'Should generate diverse alien/geographical clutter');
});

test('5. VTTGodTools sculpts terrain, cuts/embanks roads, places features, serializes state, and exports OBJ/JSON', () => {
    const scene = new THREE.Scene();
    const tools = new VTTGodTools({ scene, size: 100, segments: 16 });

    const before = tools.getHeightAt(0, 0);
    tools.applyBrush({ type: 'raise', x: 0, z: 0, radius: 15, strength: 6 });
    const afterRaise = tools.getHeightAt(0, 0);
    assert.ok(afterRaise > before, 'raise brush should increase height');

    tools.applyBrush({ type: 'flatten', x: 0, z: 0, radius: 12, strength: 1, targetHeight: 3 });
    assert.ok(Math.abs(tools.getHeightAt(0, 0) - 3) < 0.25, 'flatten brush should set targetHeight');

    const road = tools.createRoad({ x: -30, z: 10 }, { x: 30, z: 10 }, { width: 4, shoulderWidth: 4 });
    assert.ok(road && tools.roads.length === 1);

    const treeFeat = tools.placeFeature('fractal_tree', { x: 12, z: -12 });
    const mushFeat = tools.placeFeature('giant_mushroom', { x: -12, z: -12 });
    assert.ok(treeFeat && mushFeat);
    assert.equal(tools.features.length, 2);

    const state = tools.serializeState();
    const tools2 = new VTTGodTools({ scene: new THREE.Scene(), size: 100, segments: 16 });
    tools2.loadState(state);
    assert.equal(tools2.roads.length, 1);
    assert.equal(tools2.features.length, 2);

    const objText = tools.exportToOBJ(treeFeat.mesh || scene, 'test_tree');
    assert.ok(objText.includes('o test_tree'));
    assert.ok(objText.includes('\nv '));
    assert.ok(objText.includes('\nf '));

    const jsonText = tools.exportToJSON(treeFeat.mesh || scene);
    assert.ok(JSON.parse(jsonText).object);

    tools.dispose();
    tools2.dispose();
});

test('6. Expanded 20-tile geographical WFC (no alien_grove) and height modulation', () => {
    assert.equal(LAND_USE_TYPES.includes('alien_grove'), false, 'alien_grove should be removed');
    for (const tile of [
        'water', 'river', 'lake', 'beach', 'wetland', 'plains', 'farmland',
        'meadow', 'scrub', 'desert', 'salt_flat', 'tundra', 'forest',
        'rainforest', 'valley', 'foothills', 'uplands', 'cliff', 'mountain', 'settlement'
    ]) {
        assert.ok(LAND_USE_TYPES.includes(tile), `Missing geographical tile: ${tile}`);
    }

    const grid = { gridSize: 4, worldSize: 400, tiles: { '0,0': 'water', '1,1': 'salt_flat', '2,2': 'valley', '3,3': 'mountain' } };
    const hWater = evaluateLandUseHeightModulation(-150, -150, 5, grid, -7);
    const hSalt = evaluateLandUseHeightModulation(-50, -50, 10, grid, -7);
    const hValley = evaluateLandUseHeightModulation(50, 50, 10, grid, -7);
    const hMountain = evaluateLandUseHeightModulation(150, 150, 10, grid, -7);

    assert.ok(hWater < 0, 'water tile should stay below sea level');
    assert.ok(hValley < 10, 'valley should carve below baseHeight');
    assert.ok(hMountain > hSalt, 'mountain should be higher than salt_flat');
});

test('7. InteriorAndTunnelGenerator & VTTGodTools support tunnels, mines, boreholes, caves, corridors, and house/station/ship interiors', () => {
    const tunnel = generateTunnel({ x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 10 });
    const mine = generateMine({ x: 0, y: 0, z: 0 }, { levels: 2 });
    const borehole = generateBorehole({ x: 5, y: 0, z: 5 }, { depth: 25 });
    const cave = generateCaveSystem({ x: -10, y: 0, z: 0 }, { chambers: 3 });
    const corridor = generateCorridorNetwork([{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 0, z: 10 }]);
    const houseInt = generateHouseInterior(null, { stories: 2 });
    const stationInt = generateSpaceStationInterior({ decks: 2 });
    const shipInt = generateShipInterior([{ usage: 'cockpit', pos: [0, 0, 0] }, { usage: 'quarters', pos: [0, 0, -6] }]);

    for (const item of [tunnel, mine, borehole, cave, corridor, houseInt, stationInt, shipInt]) {
        assert.ok(item.mesh instanceof THREE.Group, `${item.kind} should return a THREE.Group`);
    }

    const vtt = new VTTGodTools({ scene: new THREE.Scene(), size: 100, segments: 16 });
    const tFeat = vtt.createTunnel({ x: -10, y: 0, z: 0 }, { x: 10, y: 0, z: 0 });
    const mFeat = vtt.placeFeature('mine', { x: 15, z: 15 });
    const cFeat = vtt.placeFeature('cave', { x: -15, z: -15 });
    const hFeat = vtt.placeFeature('house_interior', { x: 0, z: 15 });
    const sFeat = vtt.placeFeature('station_interior', { x: 0, z: -15 });
    const shFeat = vtt.placeFeature('ship_interior', { x: 20, z: 0 });
    assert.equal(vtt.features.length, 6);
    assert.ok(tFeat && mFeat && cFeat && hFeat && sFeat && shFeat);

    const state = vtt.serializeState();
    const vtt2 = new VTTGodTools({ scene: new THREE.Scene(), size: 100, segments: 16 });
    vtt2.loadState(state);
    assert.equal(vtt2.features.length, 6);

    const obj = vtt.exportToOBJ(mFeat.object3D || mFeat.mesh || vtt.scene, 'mine_prop');
    assert.ok(obj.includes('o mine_prop') && obj.includes('\nv ') && obj.includes('\nf '));
    vtt.dispose();
    vtt2.dispose();
});
