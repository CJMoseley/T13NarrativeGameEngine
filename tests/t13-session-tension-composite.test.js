import test from 'node:test';
import assert from 'node:assert/strict';

import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import { TENSION_LEVEL_NAMES } from '../src/t13ne/modules/systems/T13AtmosphericBridge.js';
import { getTensionBand } from '../src/t13ne/modules/systems/T13SessionRules.js';
import { createCompositeDescendant } from '../src/t13ne/modules/mechanics/T13CompositeDescendant.js';
import {
    buildCompositeTreeViewModel,
    inspectMountSlot,
    createCompositeInspectorActions
} from '../src/t13ne/modules/workbench/T13CompositeInspector.js';

test('Tension, Pressure, and Suspense: all 12 levels sync with T13AtmosphericBridge and clamp on Adjust', () => {
    const session = new T13Session({ sessionId: 'tension-test', seed: 'tension-seed' });

    assert.equal(session._state.drama.tensionLevel, 1);
    assert.equal(session._state.drama.tensionName, TENSION_LEVEL_NAMES[1]);
    assert.equal(session._state.drama.tensionBand, 'Tension');

    for (let level = 1; level <= 12; level++) {
        const res = session.setTensionLevel(level);
        assert.equal(res.ok, true, JSON.stringify(res));
        const payload = res.result;
        const expectedBand = level <= 4 ? 'Tension' : (level <= 8 ? 'Pressure' : 'Suspense');
        assert.equal(payload.level, level);
        assert.equal(payload.name, TENSION_LEVEL_NAMES[level]);
        assert.equal(payload.band, expectedBand);
        assert.equal(getTensionBand(level), expectedBand);
        assert.equal(session._state.drama.tensionLevel, level);
        assert.equal(session._state.drama.tensionName, TENSION_LEVEL_NAMES[level]);
        assert.equal(session._state.drama.tensionBand, expectedBand);
    }

    assert.equal(session.setTensionLevel(13).ok, false);
    assert.equal(session.setTensionLevel(0).ok, false);

    session.setTensionLevel(10);
    const up = session.adjustTension(5);
    assert.equal(up.ok, true, up.error?.message);
    const upPayload = up.result;
    assert.equal(upPayload.level, 12);
    assert.equal(upPayload.name, 'Climax');
    assert.equal(upPayload.band, 'Suspense');

    const down = session.adjustTension(-20);
    assert.equal(down.ok, true, down.error?.message);
    const downPayload = down.result;
    assert.equal(downPayload.level, 1);
    assert.equal(downPayload.name, 'Calm');
    assert.equal(downPayload.band, 'Tension');
});

test('T13Session composite actions: mountDescendant, unmountDescendant, repairComponentWound, and T13CompositeInspector', () => {
    const session = new T13Session({ sessionId: 'composite-test', seed: 'composite-seed' });

    const ship = createCompositeDescendant({
        id: 'ship-1',
        name: 'Aether Sloop',
        descendantType: 'Vehicle',
        size: 6,
        mountSlots: [
            { id: 'slot-engine', name: 'Main Engine', zone: 'Stern', maxSize: 4, allowedTypes: ['Engine', 'Item'] },
            { id: 'slot-cannon', name: 'Bow Cannon', zone: 'Bow', maxSize: 3, allowedTypes: ['Weapon', 'Item'] }
        ]
    });

    const engine = createCompositeDescendant({
        id: 'eng-1',
        name: 'Warp Core',
        descendantType: 'Engine',
        size: 3,
        wounds: [{ id: 'w-eng-1', level: 1, name: 'Distract', pips: 2, freshness: 'Fresh' }]
    });

    session.dispatch({
        id: 'reg-ship-1',
        sessionId: session.sessionId,
        type: 'Descendant:Register',
        actorId: 'referee',
        actorRole: 'referee',
        expectedRevision: session.revision,
        payload: { descendant: ship }
    });

    session.dispatch({
        id: 'reg-eng-1',
        sessionId: session.sessionId,
        type: 'Descendant:Register',
        actorId: 'referee',
        actorRole: 'referee',
        expectedRevision: session.revision,
        payload: { descendant: engine }
    });

    const mounted = session.mountDescendant({
        parentId: 'ship-1',
        childId: 'eng-1',
        slotId: 'slot-engine'
    });
    assert.equal(mounted.ok, true, JSON.stringify(mounted));
    assert.equal(mounted.result.slotId, 'slot-engine');

    const storedShip = session._state.descendants['ship-1'];
    const vm = buildCompositeTreeViewModel(storedShip);
    assert.equal(vm.summary.totalNodes, 2);
    assert.equal(vm.summary.totalWounds, 1);
    assert.equal(vm.summary.occupiedSlots, 1);
    assert.equal(vm.summary.emptySlots, 1);

    const slotInfo = inspectMountSlot(storedShip, 'slot-engine');
    assert.equal(slotInfo.occupied, true);
    assert.equal(slotInfo.mountedChild.id, 'eng-1');

    const repaired = session.repairComponentWound({
        descendantId: 'ship-1',
        targetChildId: 'eng-1',
        woundId: 'w-eng-1',
        mode: 'Repair',
        attemptOptions: {
            playedPips: 10,
            cardSuit: 'Hearts'
        }
    });
    assert.equal(repaired.ok, true, repaired.error?.message);
    assert.equal(repaired.result.result.success, true);

    const vmAfterRepair = buildCompositeTreeViewModel(session._state.descendants['ship-1']);
    assert.equal(vmAfterRepair.summary.totalWounds, 0);

    const inspector = createCompositeInspectorActions(session, 'ship-1');
    const unmounted = inspector.unmount('slot-engine');
    assert.equal(unmounted.ok, true, unmounted.error?.message);
    assert.equal(unmounted.result.unmounted.id, 'eng-1');

    const vmAfterUnmount = buildCompositeTreeViewModel(session._state.descendants['ship-1']);
    assert.equal(vmAfterUnmount.summary.occupiedSlots, 0);
    assert.equal(vmAfterUnmount.summary.emptySlots, 2);
});
