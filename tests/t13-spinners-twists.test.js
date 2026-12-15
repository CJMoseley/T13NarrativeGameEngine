import test from 'node:test';
import assert from 'node:assert/strict';

import {
    T13Spinner,
    T13TableWeaver,
    createSpinnerState,
    applySpinnerCommand,
    getSpinnerSummary
} from '../src/t13ne/modules/mechanics/T13Spinners.js';

import {
    MAX_TWISTS_PER_ACTION,
    validateTwistSpend,
    storeTwistOnHitch,
    applySwayMultiplication,
    applyTwistedAssault,
    applyIgnoreFacet,
    applySwayVampirism,
    applyTwistFate,
    applyNegation,
    convertFaeryYarnToTwists,
    calculateNightmareFuel,
    createNightmareForm,
    refuelNightmare
} from '../src/t13ne/modules/mechanics/T13Twists.js';

test('T13Spinner: deterministic seeding produces identical spin sequences', () => {
    const a = new T13Spinner({ seed: 'alpha-seed' });
    const b = new T13Spinner({ seed: 'alpha-seed' });

    const r1a = a.spin();
    const r2a = a.spin();
    const r1b = b.spin();
    const r2b = b.spin();

    assert.equal(r1a.angle, r1b.angle);
    assert.equal(r1a.segment.id, r1b.segment.id);
    assert.equal(r2a.angle, r2b.angle);
    assert.equal(r2a.cycleCount, r2b.cycleCount);
    assert.ok(r2a.cycleCount >= 2);
});

test('T13Spinner: weighted segments and T13Session command helpers', () => {
    let state = createSpinnerState({
        seed: 'session-seed',
        segments: [
            { id: 'rare', label: 'Rare', weight: 1, tensionDelta: 3 },
            { id: 'common', label: 'Common', weight: 3, tensionDelta: 0 }
        ]
    });

    const res1 = applySpinnerCommand(state, { type: 'SET_TENSION', payload: { tension: 5 } });
    assert.equal(res1.state.tension, 5);

    const res2 = applySpinnerCommand(res1.state, { type: 'SPIN', payload: {} });
    assert.ok(res2.outcome.angle >= 0 && res2.outcome.angle < 360);

    const summary = getSpinnerSummary(res2.state);
    assert.equal(summary.historyLength, 1);
    assert.equal(summary.cycleCount, res2.state.cycleCount);
});

test('T13TableWeaver: weaves deterministic table entries', () => {
    const weaver = new T13TableWeaver(['Omen', 'Boon', 'Snag'], { seed: 'weave-1' });
    const picks = weaver.weave(3);
    assert.equal(picks.length, 3);
    for (const pick of picks) {
        assert.ok(['Omen', 'Boon', 'Snag'].includes(pick.entry.label));
    }
});

test('T13Twists: 28-Twist cap and whole-Twist spend validation', () => {
    assert.equal(MAX_TWISTS_PER_ACTION, 28);
    assert.equal(validateTwistSpend(28), 28);
    assert.throws(() => validateTwistSpend(29), /28/);
    assert.throws(() => validateTwistSpend(0.5), /fractional/);
    assert.throws(() => validateTwistSpend(0), /positive/);
});

test('T13Twists: Twist storage on Hitches increases effective Bane without changing Boon', () => {
    const stored = storeTwistOnHitch({ bane: 10, boon: 15, ruins: 2 }, { twists: 2, perRuin: true, effect: 'tone_affinity' });
    assert.equal(stored.storedTwists, 2);
    assert.equal(stored.effectiveBane, 12);
    assert.equal(stored.boonUnchanged, 15);
    assert.equal(stored.twistedFacetAdded, true);
    assert.equal(stored.storageEffect, 'tone_affinity');
});

test('T13Twists: all 6 canonical Twist effects', () => {
    // 1. Sway Multiplication
    const mult = applySwayMultiplication(10, 3);
    assert.equal(mult.multiplier, 4);
    assert.equal(mult.result, 40);

    // 2. Twisted Assault
    const assault1 = applyTwistedAssault(1);
    assert.equal(assault1.addOrdealPoolCards, 1);
    const assault2 = applyTwistedAssault(2);
    assert.equal(assault2.pullAndPlay, true);
    assert.equal(assault2.unsoakableCards, 1);

    // 3. Ignore Facet
    const ignore = applyIgnoreFacet('Burden', 6);
    assert.equal(ignore.durationLabel, '1 Week');
    assert.equal(ignore.canStillGenerateScoreInFacet, true);

    // 4. Sway Vampirism
    const vamp = applySwayVampirism(3, 'vamp-seed');
    assert.equal(vamp.dice, '1d6');
    assert.ok(vamp.drainedYarn >= 1 && vamp.drainedYarn <= 6);

    // 5. Twist Fate
    const fate = applyTwistFate({ twistsSpent: 2, description: 'Summon flame', extendCurrency: 'Chi' });
    assert.equal(fate.creationPermanent, false);
    assert.equal(fate.isEffectPermanent, true);
    assert.throws(() => applyTwistFate({ twistsSpent: 1, extendCurrency: 'Twists' }), /never in Twists/);

    // 6. Negation
    const neg = applyNegation(2.5);
    assert.equal(neg.twistsSpent, 5);
    assert.throws(() => applyNegation(15), /28-Twist limit/);
});

test('T13Twists: Færy Yarn conversion, Nightmare Fuel, Form, and Refuelling', () => {
    const conv = convertFaeryYarnToTwists(10);
    assert.equal(conv.twistsGained, 5);
    assert.equal(conv.reversible, false);

    const fuel = calculateNightmareFuel('hitch', { hitchBoon: 34 });
    assert.equal(fuel.twistsGained, 28);
    assert.equal(fuel.overflowConvertedToSway, 6);

    const form = createNightmareForm({ name: 'Vampyre', fuelSourceId: 'local-1', monsterFacets: ['Temperamental', 'Villain'] });
    assert.equal(form.active, true);

    const retap = refuelNightmare({ method: 'retap', twistsToGain: 5, sourceBoon: 1, chiAvailable: 10 });
    assert.equal(retap.chiSpent, 5);
    assert.equal(retap.sourceBoonRemaining, 0);
    assert.equal(retap.sourceLost, true);

    const steal = refuelNightmare({ method: 'steal_source', twistsToGain: 4 });
    assert.equal(steal.zone, 'Shades');
    assert.equal(steal.chiAlternative, 8);
});

import {
    T13WeaverSpinner,
    createAuthorableSpinner,
    validateSpinnerDefinition,
    compileSpinnerTemplate
} from '../src/t13ne/modules/mechanics/T13Spinners.js';
import {
    createContentPackage,
    validateContentPackage,
    exportContentPackageJSON,
    importContentPackageJSON
} from '../src/t13ne/modules/workbench/T13PackageManager.js';
import { buildStationPOIs } from '../src/t13ne/games/wormhole-racers/StationEconomyController.js';
import { SpeciesGenerator } from '../src/t13ne/procgen/lore/factories/SpeciesGenerator.js';
import { LoreData } from '../src/t13ne/procgen/lore/LoreData.js';

test('T13WeaverSpinner: nested interpolation, chaining, tag/facet filtering, and output schemas', () => {
    const def = {
        id: 'test-weaver',
        name: 'Test Weaver',
        entryTable: 'root',
        outputSchema: {
            type: 'descendant',
            fields: {
                name: '{{adj}} {{noun}}',
                description: '{{result}}'
            }
        },
        tables: {
            root: {
                rows: [
                    { id: 'r1', label: 'Void', text: '{{adj}} {{noun}}', weight: 2, tags: ['void'], facets: { tier: 'high' }, nextTable: 'twist' },
                    { id: 'r2', label: 'Solar', text: 'Solar {{noun}}', weight: 1, tags: ['solar'], facets: { tier: 'low' } }
                ]
            },
            adj: ['Whispering', 'Chrono'],
            noun: ['Beacon', 'Gate'],
            twist: [{ id: 'tw1', label: 'Echo', text: 'echoes softly', weight: 1, tags: ['echo'] }]
        }
    };

    const check = validateSpinnerDefinition(def);
    assert.equal(check.valid, true);

    const spinnerA = createAuthorableSpinner(def, { seed: 'weaver-seed-1' });
    const spinnerB = new T13WeaverSpinner(def, { seed: 'weaver-seed-1' });

    const resA = spinnerA.spin({ includeTags: ['void'], facets: { tier: 'high' } });
    const resB = spinnerB.spin({ includeTags: ['void'], facets: { tier: 'high' } });

    assert.equal(resA.text, resB.text);
    assert.ok(resA.tags.includes('void'));
    assert.equal(resA.chained.length, 1);
    assert.equal(resA.output.schemaType, 'descendant');
    assert.ok(resA.output.description.length > 0);

    const compiled = compileSpinnerTemplate('Hello {{who}}!', (k) => (k === 'who' ? 'Pilot' : null));
    assert.equal(compiled, 'Hello Pilot!');
});

test('T13PackageManager: spinners validation, normalization, and export/import round-trip', () => {
    const spinnerDef = {
        id: 'pkg-spinner-1',
        name: 'Package Spinner',
        entryTable: 'events',
        tables: {
            events: [{ id: 'ev1', label: 'Docking', text: 'Clearance granted', weight: 1, tags: ['port'] }]
        }
    };
    const pkg = createContentPackage(
        {
            packageId: 'pkg-spinners-test',
            name: 'Spinners Pack',
            kind: 'mixed'
        },
        {
            spinners: [spinnerDef]
        }
    );

    const validation = validateContentPackage(pkg);
    assert.equal(validation.valid, true, `Errors: ${validation.errors.join('; ')}`);
    assert.equal(validation.stats.spinners, 1);

    const exportedJson = exportContentPackageJSON(pkg);
    const reimported = importContentPackageJSON(exportedJson);
    assert.equal(reimported.ok, true);
    assert.equal(reimported.package.contents.spinners.length, 1);
    assert.equal(reimported.package.contents.spinners[0].id, 'pkg-spinner-1');
});

test('Wormhole Racers: SpeciesGenerator and StationEconomyController POI weaving are deterministic', () => {
    LoreData.isLoaded = () => true;
    LoreData.speciesFoundations = [];
    LoreData.naming = {};
    const spGen = new SpeciesGenerator(null, { generateSpeciesName: async () => 'Test', generateProceduralLatinName: () => 'Testus' });
    const traitsA = spGen.weaveSpeciesTraits('species-seed-42');
    const traitsB = spGen.weaveSpeciesTraits('species-seed-42');
    assert.deepEqual(traitsA, traitsB);
    assert.ok(traitsA.morphology.length > 0);
    assert.ok(traitsA.culturalTendency.length > 0);
    assert.ok(traitsA.ecologicalNiche.length > 0);

    const station = { id: 'st-1', localSeed: 'station-seed-99' };
    const poisA = buildStationPOIs(station, { seed: 'sys-1' });
    const poisB = buildStationPOIs(station, { seed: 'sys-1' });
    assert.deepEqual(poisA, poisB);
    assert.equal(poisA.length, 5);
    assert.deepEqual(poisA.map((p) => p.kind), ['restaurant', 'club', 'bar', 'factory', 'scrapyard']);
});
