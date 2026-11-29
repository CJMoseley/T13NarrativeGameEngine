import test from 'node:test';
import assert from 'node:assert/strict';

import {
    T13EngineTestbenchRegistry,
    registerDefaultEngineTestbenches,
    EngineTestbench,
    TESTBENCH_STORAGE_KEY
} from '../src/t13ne/modules/workbench/T13EngineTestbench.js';
import { EngineTestbenchUI } from '../src/t13ne/modules/workbench/t13ne-testbench-ui.js';

function createMemoryStorage() {
    const store = new Map();
    return {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); }
    };
}

test('EngineTestbench ships with all 10 built-in suites and all pass under runAll()', async () => {
    const list = EngineTestbench.list();
    assert.equal(list.length, 10);

    const summary = await EngineTestbench.runAll();
    assert.equal(summary.total, 10);
    assert.equal(summary.failed, 0, `unexpected failures: ${JSON.stringify(summary.results.filter(r => !r.passed).map(r => ({ id: r.id, checks: r.checks, error: r.error })), null, 2)}`);
    assert.equal(summary.passed, 10);
});

test('Adjustable testbench settings directly change simulation outcomes across wormhole & song suites', async () => {
    const reg = registerDefaultEngineTestbenches(new T13EngineTestbenchRegistry());

    // Tweaking tunnel shipCount & topology alters stabilized radius and geometry
    const smallRes = await reg.runTest('wormhole-tunnel', { topology: 'knot', baseRadius: 30, shipCount: 1, vortexPower: 1 });
    const bigRes = await reg.runTest('wormhole-tunnel', { topology: 'loop', baseRadius: 50, shipCount: 6, vortexPower: 5 });
    assert.equal(smallRes.passed, true);
    assert.equal(bigRes.passed, true);
    assert.ok(bigRes.metrics.stabilizedRadius > smallRes.metrics.stabilizedRadius);
    assert.equal(smallRes.metrics.topology, 'knot');
    assert.equal(bigRes.metrics.topology, 'loop');

    // Tweaking song/course Ordeal split & BPM reflects immediately
    const songRes = await reg.runTest('wormhole-song-course', {
        systemCount: 4,
        bpm: 180,
        verseOrdealType: 'cross',
        bridgeOrdealType: 'fork',
        melodicRoutes: 3
    });
    assert.equal(songRes.passed, true);
    assert.equal(songRes.metrics.bpm, 180);
    assert.equal(songRes.metrics.verseMelodicPaths, 3);

    // Switching obstacle race to official hides mega-vessels cleanly
    const offRes = await reg.runTest('wormhole-obstacles', { isOfficialRace: true });
    assert.equal(offRes.passed, true);
    assert.equal(offRes.metrics.hasMegaVessel, false);
});

test('Testbench persists calibrated settings across storage, JSON export/import, reset & new dynamic registrations', async () => {
    const storage = createMemoryStorage();
    const regA = registerDefaultEngineTestbenches(new T13EngineTestbenchRegistry());
    regA.setSettings('wormhole-tunnel', { baseRadius: 58, topology: 'helix', helixTurns: 4 });
    regA.setSetting('wormhole-physics', 'gravityStrength', 22);
    regA.saveSettings(storage);

    const exportedJson = regA.exportCalibrationJSON();

    // Fresh registry restores saved calibration from storage and JSON
    const regB = registerDefaultEngineTestbenches(new T13EngineTestbenchRegistry());
    assert.equal(regB.loadSettings(storage, TESTBENCH_STORAGE_KEY), true);
    assert.equal(regB.getSettings('wormhole-tunnel').baseRadius, 58);
    assert.equal(regB.getSettings('wormhole-tunnel').topology, 'helix');
    assert.equal(regB.getSettings('wormhole-physics').gravityStrength, 22);

    regB.resetSettings('wormhole-tunnel');
    assert.equal(regB.getSettings('wormhole-tunnel').baseRadius, 40);

    regB.importCalibrationJSON(exportedJson);
    assert.equal(regB.getSettings('wormhole-tunnel').baseRadius, 58);

    // Extensibility: new components register seamlessly with custom schema & run checks
    regB.register({
        id: 'stage8-ai-pilot',
        name: 'AI Pilot Steering',
        category: 'Stage 8 Upcoming',
        description: 'Sample future component registration.',
        schema: [{ key: 'aggression', label: 'Aggression', type: 'range', min: 0, max: 1, step: 0.1, default: 0.7 }],
        async run(settings) {
            return {
                checks: [{ label: 'Aggression within bounds', passed: settings.aggression >= 0 && settings.aggression <= 1 }],
                metrics: { aggression: settings.aggression }
            };
        }
    });
    assert.equal(regB.list().length, 11);
    const customRun = await regB.runTest('stage8-ai-pilot', { aggression: 0.9 });
    assert.equal(customRun.passed, true);
    assert.equal(customRun.metrics.aggression, 0.9);

    // Headless UI instantiation guard (safe in Node without DOM)
    const ui = new EngineTestbenchUI('nonexistent-dom', { registry: regB });
    ui.initialize();
    ui.destroy();
});
