import test from 'node:test';
import assert from 'node:assert/strict';

import { T13CueBus, CANONICAL_CUE_TYPES } from '../src/t13ne/modules/systems/T13CueBus.js';
import {
    T13DiegeticMaskRegistry,
    WORMHOLE_RACERS_SKIN
} from '../src/t13ne/modules/systems/T13DiegeticMaskRegistry.js';
import { T13RuntimeMinter } from '../src/t13ne/modules/systems/T13RuntimeMinter.js';
import { T13ChronolithReplay } from '../src/t13ne/modules/systems/T13ChronolithReplay.js';
import { runAuthorCli, scaffoldContentPackage } from '../scripts/t13_author_cli.mjs';
import { validateHitchPack } from '../scripts/validate_hitch_pack.mjs';

test('1. T13CueBus emits all 7 required canonical cue types', () => {
    const required7 = [
        'WOUND_INFLICTED',
        'HITCH_TRIGGERED',
        'DRAMA_PLAYED',
        'SHOCK_ROLLED',
        'ATMOSPHERE_SHIFT',
        'COMPONENT_DETACHED',
        'COMPONENT_DISABLED'
    ];

    for (const type of required7) {
        assert.ok(CANONICAL_CUE_TYPES.includes(type), `Missing canonical cue type: ${type}`);
    }

    const bus = new T13CueBus();
    const received = [];
    bus.onAny((cue) => received.push(cue.type));

    for (const type of required7) {
        const { cue, errors } = bus.emit(type, { source: 'test' });
        assert.equal(errors.length, 0);
        assert.equal(cue.type, type);
    }

    assert.deepEqual(received, required7);
});

test('2. T13DiegeticMaskRegistry (D4) skins canonical terms with Wormhole Racers preset', () => {
    const registry = new T13DiegeticMaskRegistry();
    assert.equal(registry.term('wound'), 'Wound');

    registry.setActiveSkin(WORMHOLE_RACERS_SKIN.id);
    assert.equal(registry.term('wound'), 'Hull Breach');
    assert.equal(registry.term('hitch'), 'Slipstream Glitch');
    assert.equal(registry.term('atmosphere'), 'Sector Resonance');

    const formatted = registry.format('{{descendant}} suffered a {{wound}}!');
    assert.equal(formatted, 'Pilot suffered a Hull Breach!');

    registry.registerSkin({
        id: 'noir-detective',
        name: 'Noir Detective',
        terms: { wound: 'Scandal', hitch: 'Alibi Crack' }
    });
    assert.equal(registry.term('wound', { skinId: 'noir-detective' }), 'Scandal');
    assert.equal(registry.term('shock', { skinId: 'noir-detective' }), 'Shock');
});

test('3. T13RuntimeMinter (D5) mints deterministically without mutating Core Codex', () => {
    const frozenCodex = Object.freeze({
        id: 'core-codex-v1',
        proficiencies: Object.freeze(['Pilot']),
        hitches: Object.freeze([])
    });

    const minterA = new T13RuntimeMinter({ saveId: 'save-42', seed: 9001 });
    const minterB = new T13RuntimeMinter({ saveId: 'save-42', seed: 9001 });

    const profA = minterA.mintProficiency({ sourceCodex: frozenCodex, tags: ['race'] });
    const profB = minterB.mintProficiency({ sourceCodex: frozenCodex, tags: ['race'] });
    assert.deepEqual(profA, profB);
    assert.equal(profA.codexReadOnlyRef, 'core-codex-v1');

    const hitchA = minterA.mintHitch({ sourceCodex: frozenCodex });
    const hitchB = minterB.mintHitch({ sourceCodex: frozenCodex });
    assert.deepEqual(hitchA, hitchB);

    const locA = minterA.mintLocation({ sourceCodex: frozenCodex });
    const locB = minterB.mintLocation({ sourceCodex: frozenCodex });
    assert.deepEqual(locA, locB);

    const delta = minterA.exportDeltaPackage();
    assert.equal(delta.schema, 't13-content-package');
    assert.equal(delta.scope, 'save-delta');
    assert.equal(delta.proficiencies.length, 1);
    assert.equal(delta.hitches.length, 1);
    assert.equal(delta.locations.length, 1);

    const restored = T13RuntimeMinter.deserialize(minterA.serialize());
    assert.deepEqual(restored.exportDeltaPackage(), delta);
});

test('4. T13ChronolithReplay (D6) serializes, replays deterministically, and diffs state', () => {
    const initial = {
        session: { turn: 1, atmosphere: 'Calm', wounds: 0 },
        descendants: [{ id: 'd1', name: 'Kael', strain: 0 }],
        deltaPackage: { proficiencies: [], hitches: [], locations: [] },
        prngState: { seed: 42, counter: 0 }
    };

    const reducer = (state, action) => {
        if (action.type === 'ADVANCE_TURN') {
            state.session.turn += 1;
            state.prngState.counter += 1;
        } else if (action.type === 'INFLICT_WOUND') {
            state.session.wounds += action.amount || 1;
            state.descendants[0].strain += 1;
        }
        return state;
    };

    const actions = [
        { type: 'ADVANCE_TURN' },
        { type: 'INFLICT_WOUND', amount: 2 }
    ];

    const run1 = T13ChronolithReplay.replayLog({ initialSnapshot: initial, actions, reducer });
    const run2 = T13ChronolithReplay.replayLog({ initialSnapshot: initial, actions, reducer });

    assert.equal(run1.checksum, run2.checksum);
    assert.equal(run1.finalSnapshot.session.turn, 2);
    assert.equal(run1.finalSnapshot.session.wounds, 2);

    const json = T13ChronolithReplay.serializeSnapshot(run1.finalSnapshot);
    const parsed = T13ChronolithReplay.deserializeSnapshot(json);
    assert.equal(parsed.checksum, run1.checksum);

    const diff = T13ChronolithReplay.diffSnapshots(initial, run1.finalSnapshot);
    assert.equal(diff.equal, false);
    assert.ok(diff.sections.session.changed.length >= 2);
    assert.ok(diff.sections.descendants.changed.length >= 1);
    assert.ok(diff.sections.prngState.changed.length >= 1);
});

test('5. D7 Author CLI & Workstream C Hitch Pack Validator', () => {
    const cliRes = runAuthorCli(['init-pack', '--id', 'wormhole-hitches']);
    assert.equal(cliRes.exitCode, 0);
    assert.equal(cliRes.data.schema, 't13-content-package');

    const validResult = validateHitchPack(cliRes.data);
    assert.equal(validResult.valid, true);
    assert.equal(validResult.errors.length, 0);

    const invalidPack = scaffoldContentPackage({ includeSampleHitch: false });
    invalidPack.hitches = [
        {
            id: 'h1',
            name: 'Duplicate Name',
            facet: 'InvalidFacet',
            gnarl: 'Echo',
            trigger: 'OnRoll',
            knot: { id: 'k1', type: 'atomic', effect: 'strain:1' }
        },
        {
            id: 'h2',
            name: 'Duplicate Name',
            facet: 'Mind',
            gnarl: 'InvalidGnarl',
            trigger: 'InvalidTrigger',
            knot: {}
        }
    ];

    const invalidResult = validateHitchPack(invalidPack);
    assert.equal(invalidResult.valid, false);
    assert.ok(invalidResult.errors.some(e => e.includes('duplicate hitch name')));
    assert.ok(invalidResult.errors.some(e => e.includes('invalid or missing facet')));
    assert.ok(invalidResult.errors.some(e => e.includes('invalid or missing gnarl')));
    assert.ok(invalidResult.errors.some(e => e.includes('invalid or missing trigger')));
    assert.ok(invalidResult.errors.some(e => e.includes('invalid or missing "knot" schema')));
});
