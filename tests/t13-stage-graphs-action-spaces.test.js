import test from 'node:test';
import assert from 'node:assert/strict';

import {
    ORDEAL_TOPOLOGIES,
    MIN_STAGE_DIFFICULTY,
    MAX_STAGE_DIFFICULTY,
    BLOCK_D8_OFFSETS,
    validateStageDifficulty,
    factorOrdealDifficulty,
    TideOfBattleTracker,
    T13OrdealStageGraph
} from '../src/t13ne/modules/systems/ordeals/T13OrdealStageGraph.js';

import {
    PHYSICAL_ACTION_SPACES,
    TERRAIN_TYPES,
    FIRING_TYPES,
    SHOT_ZONES,
    REACH_ACTIONS,
    MOTION_TYPES,
    ENGAGEMENT_STATES,
    calculateTerrainMath,
    calculateMotionPips,
    battleBoardDistanceMetres,
    shotZoneTransitionCost
} from '../src/t13ne/modules/systems/ordeals/ActionSpaces/T13PhysicalActionSpaces.js';

test('T13StageGraph: Stage Phase limits and Multi-Stage Factoring', () => {
    assert.equal(MIN_STAGE_DIFFICULTY, 2);
    assert.equal(MAX_STAGE_DIFFICULTY, 45);
    assert.equal(validateStageDifficulty(22), 22);
    assert.throws(() => validateStageDifficulty(1), RangeError);
    assert.throws(() => validateStageDifficulty(46), RangeError);

    // 242 Chi -> 11 stages of 22
    const factored = factorOrdealDifficulty(242);
    assert.equal(factored.exactFactor, true);
    assert.equal(factored.stageCount, 11);
    assert.equal(factored.stageDifficulties.length, 11);
    assert.ok(factored.stageDifficulties.every(d => d === 22));

    // Prime / non-exact fallback still stays within [2, 45] and sums to total
    const primeFactored = factorOrdealDifficulty(97);
    assert.equal(primeFactored.exactFactor, false);
    assert.equal(primeFactored.stageDifficulties.reduce((a, b) => a + b, 0), 97);
    assert.ok(primeFactored.stageDifficulties.every(d => d >= 2 && d <= 45));
});

test('T13StageGraph: All 6 Ordeal Stage topologies', () => {
    // 1. Railroad
    const railroad = T13OrdealStageGraph.createRailroad([10, 15, 20]);
    assert.equal(railroad.topology, ORDEAL_TOPOLOGIES.RAILROAD);
    assert.equal(railroad.advance('failure').halted, true);
    assert.equal(railroad.advance('success').currentStageId, 'stage-2');

    // 2. Forking
    const forking = new T13OrdealStageGraph(ORDEAL_TOPOLOGIES.FORKING);
    forking.addStage('start', { difficulty: 10 });
    forking.addStage('ore', { difficulty: 18 });
    forking.addStage('ingot', { difficulty: 12 });
    forking.connect('start', 'ore', { condition: 'success' });
    forking.connect('start', 'ingot', { condition: 'success' });
    assert.deepEqual(forking.getAvailableNextStages('success'), ['ore', 'ingot']);
    assert.equal(forking.advance('success', { targetStageId: 'ingot' }).currentStageId, 'ingot');

    // 3. Pyramid
    const pyramid = T13OrdealStageGraph.createPyramid(3, 10);
    assert.equal(pyramid.advance('success').currentStageId, 'p-1-1');
    assert.equal(pyramid.advance('failure').currentStageId, 'p-2-1');

    // 4. Block with 1d8 failure movement
    const block = T13OrdealStageGraph.createBlockGrid(3, 3, 10);
    block.currentStageId = 'b-1-1';
    assert.equal(Object.keys(BLOCK_D8_OFFSETS).length, 8);
    // Roll 7 = Preferred Direction of Travel (0, +1) -> b-1-2
    assert.equal(block.advance('failure', { d8Roll: 7 }).currentStageId, 'b-1-2');

    // 5. Tree-of-Life
    const tol = T13OrdealStageGraph.createTreeOfLife(3, 12);
    assert.equal(tol.currentStageId, 'tol-0-good');
    assert.equal(tol.advance('success', { targetStageId: 'tol-0-indifferent' }).currentStageId, 'tol-0-indifferent');

    // 6. Geo-Map
    const geo = new T13OrdealStageGraph(ORDEAL_TOPOLOGIES.GEO_MAP);
    geo.addStage('gate', { difficulty: 8, obstacles: ['Locked Door'] });
    geo.addStage('hall', { difficulty: 14 });
    geo.connect('gate', 'hall', { obstacle: 'Locked Door', difficulty: 10 });
    assert.equal(geo.advance('success').currentStageId, 'hall');
});

test('T13StageGraph: Tide of Battle tracking', () => {
    const tide = new TideOfBattleTracker('players', 'opposition');
    assert.equal(tide.round, 1);
    assert.equal(tide.flowingSide, 'players');

    tide.applyTideCard({ name: 'Sudden Reversal', reversesTide: true });
    assert.equal(tide.flowingSide, 'opposition');
    assert.equal(tide.ebbingSide, 'players');

    tide.advanceRound('players');
    assert.equal(tide.round, 2);
    assert.equal(tide.flowingSide, 'players');
});

test('T13PhysicalActionSpaces: 7 models, Terrain math, Reach, Motion, Engagement', () => {
    assert.equal(Object.keys(PHYSICAL_ACTION_SPACES).length, 7);
    assert.equal(Object.keys(REACH_ACTIONS).length, 7);
    assert.equal(Object.keys(MOTION_TYPES).length, 5);
    assert.equal(Object.keys(ENGAGEMENT_STATES).length, 8);

    // Open terrain: Jack of Diamonds (11 pips + 2 trump = 13) -> 66m movement
    const open = calculateTerrainMath(TERRAIN_TYPES.OPEN, { distanceMetres: 105, pips: 11, isTrump: true });
    assert.equal(open.movementMetres, 66);
    assert.ok(open.rangeDiff >= 1);

    // Hip-fire increases rangeDiff
    const hipFire = calculateTerrainMath(TERRAIN_TYPES.CLOSED, { distanceMetres: 50, firingType: FIRING_TYPES.HIP_FIRE });
    const braced = calculateTerrainMath(TERRAIN_TYPES.CLOSED, { distanceMetres: 50, firingType: FIRING_TYPES.BRACED });
    assert.ok(hipFire.rangeDiff > braced.rangeDiff);

    // Motion types
    const flight = calculateMotionPips(MOTION_TYPES.FLIGHT, 10, { turnDegrees: 0 });
    assert.equal(flight.movementPips, 20);
    const march = calculateMotionPips(MOTION_TYPES.MARCH_SNEAK, 13);
    assert.equal(march.movementPips + march.concurrentPips, 13);

    // Battle-board & Shot-Zones
    assert.equal(battleBoardDistanceMetres(2, 1), 5);
    assert.equal(shotZoneTransitionCost(SHOT_ZONES.CLOSE_UP, SHOT_ZONES.NORMAL_MEDIUM), 5);
    assert.equal(shotZoneTransitionCost(SHOT_ZONES.NORMAL_MEDIUM, SHOT_ZONES.NORMAL_LEFT_LONG), 10);

    // Engagement States
    assert.equal(ENGAGEMENT_STATES.EMBRACED.autoFailureLevels, 5);
    assert.equal(ENGAGEMENT_STATES.DISENGAGED.requiresDisengageAction, false);
});
