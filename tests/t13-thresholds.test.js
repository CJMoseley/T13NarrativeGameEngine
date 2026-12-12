import test from 'node:test';
import assert from 'node:assert/strict';

import {
    THRESHOLD_TYPES,
    createThresholdGraph,
    T13ThresholdGraph
} from '../src/t13ne/modules/mechanics/T13Thresholds.js';
import {
    createCompositeDescendant,
    placeDescendant,
    checkCompositeAccess
} from '../src/t13ne/modules/mechanics/T13CompositeDescendant.js';

test('All 34 canonical Threshold types are supported and unknown types throw', () => {
    assert.equal(THRESHOLD_TYPES.length, 34);
    const graph = createThresholdGraph();
    assert.throws(() => graph.addThreshold({ type: 'invented_type', sourceId: 'a', targetId: 'b' }), /Invalid T13 Threshold type/i);
});

test('Gun locked in Gun Safe Location vs. Gun left on a Table via Thresholds', () => {
    const graph = createThresholdGraph();

    // Gun left on a table: holds + relative, no difficulty gate
    graph.addThreshold({ type: 'holds', sourceId: 'table-1', targetId: 'gun-table' });
    graph.addThreshold({ type: 'relative', sourceId: 'table-1', targetId: 'gun-table', data: { relation: 'on top of' } });
    assert.equal(graph.canAccess({ sourceId: 'table-1', targetId: 'gun-table' }).allowed, true);

    // Gun locked in a gun safe: holds + difficulty
    graph.addThreshold({ type: 'holds', sourceId: 'safe-1', targetId: 'gun-safe' });
    graph.addThreshold({ type: 'difficulty', sourceId: 'safe-1', targetId: 'gun-safe', data: { requiredScore: 10 } });

    const locked = graph.canAccess({ sourceId: 'safe-1', targetId: 'gun-safe' });
    assert.equal(locked.allowed, false);
    assert.equal(locked.requiredScore, 10);

    assert.equal(graph.canAccess({ sourceId: 'safe-1', targetId: 'gun-safe', score: 12 }).allowed, true);
    assert.equal(graph.canAccess({ sourceId: 'safe-1', targetId: 'gun-safe', hasKey: true }).allowed, true);
});

test('Window thresholds allow sensory access, block physical passage, and openWindowToWay opens them', () => {
    const graph = createThresholdGraph();
    const win = graph.addThreshold({ type: 'window', sourceId: 'room-a', targetId: 'room-b' });

    assert.equal(graph.canAccess({ sourceId: 'room-a', targetId: 'room-b', mode: 'sensory' }).allowed, true);
    assert.equal(graph.canAccess({ sourceId: 'room-a', targetId: 'room-b', mode: 'physical' }).allowed, false);

    graph.openWindowToWay(win.id);
    assert.equal(graph.canAccess({ sourceId: 'room-a', targetId: 'room-b', mode: 'physical' }).allowed, true);
});

test('Two-way structural/way thresholds and lossless serialize/deserialize', () => {
    const graph = createThresholdGraph();
    graph.addThreshold({ type: 'way', sourceId: 'hall', targetId: 'kitchen' });
    graph.addThreshold({ type: 'cartesian', sourceId: 'map', targetId: 'kitchen', data: { x: 4, y: 2, z: 0 } });

    assert.equal(graph.getThresholds({ sourceId: 'kitchen', targetId: 'hall', type: 'way' }).length, 1);

    const restored = T13ThresholdGraph.deserialize(graph.serialize());
    assert.equal(restored.getThresholds({ sourceId: 'kitchen', targetId: 'hall', type: 'way' }).length, 1);
    assert.equal(restored.getThresholds({ type: 'cartesian' })[0].data.x, 4);
});

test('T13CompositeDescendant placeDescendant records Thresholds and checkCompositeAccess enforces them', () => {
    const safe = createCompositeDescendant({
        id: 'gun-safe',
        name: 'Armory Gun Safe',
        descendantType: 'Location',
        locationFacet: 'Rook',
        locationType: 'Secure',
        size: 3
    });

    placeDescendant(safe, { id: 'pistol-1', name: 'Service Pistol', size: 1 }, {
        relativePosition: 'racked inside',
        difficultyScore: 9
    });

    assert.equal(checkCompositeAccess(safe, 'pistol-1').allowed, false);
    assert.equal(checkCompositeAccess(safe, 'pistol-1', { score: 9 }).allowed, true);
    assert.equal(checkCompositeAccess(safe, 'pistol-1', { hasKey: true }).allowed, true);
});
