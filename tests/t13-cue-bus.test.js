import test from 'node:test';
import assert from 'node:assert/strict';

import {
    CANONICAL_CUE_TYPES,
    createCueBus
} from '../src/t13ne/modules/systems/T13CueBus.js';

test('T13CueBus supports typed on, once, onAny, error isolation, and bounded history', () => {
    assert.ok(CANONICAL_CUE_TYPES.includes('WOUND_INFLICTED'));
    assert.ok(CANONICAL_CUE_TYPES.includes('THRESHOLD_BLOCKED'));

    const bus = createCueBus({ maxHistory: 3 });
    const seen = [];
    let onceCount = 0;

    bus.on('WOUND_INFLICTED', (cue) => seen.push(cue.payload.targetId));
    bus.once('WOUND_INFLICTED', () => { onceCount += 1; });
    bus.onAny(() => { throw new Error('Faulty audio listener'); });

    const r1 = bus.emit('WOUND_INFLICTED', { targetId: 'drive-1', level: 4 });
    assert.equal(r1.cue.seq, 1);
    assert.equal(r1.errors.length, 1);

    bus.emit('WOUND_INFLICTED', { targetId: 'drive-2', level: 2 });
    bus.emit('ATMOSPHERE_SHIFT', { tensionLevel: 9 });
    bus.emit('THRESHOLD_BLOCKED', { targetId: 'gun-safe' });

    assert.deepEqual(seen, ['drive-1', 'drive-2']);
    assert.equal(onceCount, 1);

    const hist = bus.getHistory();
    assert.equal(hist.length, 3);
    assert.equal(hist[0].seq, 2);
    assert.equal(bus.getHistory({ sinceSeq: 3 }).length, 1);
});
