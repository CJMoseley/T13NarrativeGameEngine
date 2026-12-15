import test from 'node:test';
import assert from 'node:assert/strict';

import {
    getAlternateTypes,
    getAlternateType,
    getSimilarityTypes,
    getIntegrationTypes,
    formatAlternateName,
    scoreSimilarity,
    getDefaultIntegrationForSimilarity,
    calculateAlternateChiRefund,
    calculateSplitControlCost,
    createAlternate,
    applyIntegration
} from '../src/t13ne/modules/characters/T13Alternates.js';

import {
    getRivalArchetypes,
    getRivalArchetype,
    generateRival
} from '../src/t13ne/modules/characters/T13Rivals.js';

const BASE_CHARACTER = {
    id: 'hero-1',
    name: 'James Welsh',
    persona: 'Detective',
    core: 'Truth',
    root: 'Investigator',
    channel: 'Deduction',
    personalityBoon: 8,
    scale: 1,
    facetBoons: {
        Awe: 4,
        Jeer: 2,
        Sin: 1,
        Virtue: 5,
        Heresy: 0,
        Orthodox: 3,
        Fury: 2,
        Quiet: 4
    },
    hitches: [{ name: 'Fear of Spiders', tier: 'Hitch' }],
    annexes: [{ name: 'Forensics' }],
    proficiencies: ['Observation'],
    iching: 'Hexagram 1'
};

test('T13Alternates loads canonical JSON tables', () => {
    assert.equal(getAlternateTypes().length, 10);
    assert.equal(getSimilarityTypes().length, 5);
    assert.equal(getIntegrationTypes().length, 7);
    assert.equal(getAlternateType('quantum alternate')?.Type, 'Quantum Alternate');
});

test('T13Alternates formats names per Name_Rule', () => {
    assert.equal(formatAlternateName('Core Identity', 'James', 'Jim'), 'James (Jim)');
    assert.equal(formatAlternateName('Nominative Alternate', 'James', 'Dr. Welsh'), 'James AKA Dr. Welsh');
    assert.equal(formatAlternateName('Possessing Entity', 'James', 'Azazel'), 'Azazel possessing James');
    assert.equal(formatAlternateName('Quantum Alternate', 'James', 'Dark'), 'Dark-(James Alternate)');
    assert.equal(formatAlternateName('Temporal Alternate', 'James', 'Grey', 'Older'), 'Grey-(Older James)');
    assert.equal(formatAlternateName('Consumed Soul', 'James', 'Shade'), 'Shade (Eaten by James)');
    assert.equal(formatAlternateName('Unknown Alternate', 'James', 'X'), 'James Unknown Alt: X');
    assert.equal(formatAlternateName('Alternate Form', 'James', 'Wolf'), 'Wolf Alternate Form of James');
});

test('T13Alternates scores similarity and computes Chi refunds', () => {
    assert.equal(scoreSimilarity(BASE_CHARACTER, { ...BASE_CHARACTER }).similarityType, 'Original');

    const sameAlt = { ...BASE_CHARACTER, id: 'alt-same' };
    assert.equal(scoreSimilarity(BASE_CHARACTER, sameAlt).similarityType, 'Same');

    const similarAlt = { ...BASE_CHARACTER, id: 'alt-sim', annexes: [{ name: 'Occult' }] };
    assert.equal(scoreSimilarity(BASE_CHARACTER, similarAlt).similarityType, 'Similar');

    const relatedAlt = {
        id: 'alt-rel',
        facetBoons: { Awe: 1 },
        hitches: [{ name: 'Fear of Spiders' }]
    };
    assert.equal(scoreSimilarity(BASE_CHARACTER, relatedAlt).similarityType, 'Related');

    const unrelatedAlt = { id: 'alt-unrel', facetBoons: { Awe: 9 }, hitches: [{ name: 'Greed' }] };
    assert.equal(scoreSimilarity(BASE_CHARACTER, unrelatedAlt).similarityType, 'Unrelated');

    assert.equal(getDefaultIntegrationForSimilarity('Same'), 'Coalesced');
    assert.equal(calculateAlternateChiRefund('Same', 'Integrated', 20), 10);
    assert.equal(calculateAlternateChiRefund('Same', 'Coalesced', 20), 0);
    assert.equal(calculateAlternateChiRefund('Unrelated', 'Unstable', 14), 7);
});

test('T13Alternates creates alternates and applies integration rules', () => {
    const alt = createAlternate(BASE_CHARACTER, {
        type: 'Quantum Alternate',
        nickname: 'Echo',
        chiSpent: 20,
        integrationType: 'Integrated'
    });
    assert.equal(alt.formattedName, 'Echo-(James Welsh Alternate)');
    assert.equal(alt.similarityType, 'Same');
    assert.equal(alt.chiRefund, 10);
    assert.equal(alt.netChiCost, 10);

    const coalesced = applyIntegration(BASE_CHARACTER, alt, 'Coalesced');
    assert.equal(coalesced.combinedPersonalityBoon, 16);

    const splitCost = calculateSplitControlCost(10, {
        isOwnBody: true,
        triggeredHitchBoon: 2
    });
    assert.deepEqual(splitCost, { sway: 6, chi: 3, yarn: 3 });
});

test('T13Rivals loads all 14 canonical Rival archetypes', () => {
    const archetypes = getRivalArchetypes();
    assert.equal(archetypes.length, 14);
    assert.equal(getRivalArchetype('monstrous')?.Type, 'Monstrous');
});

test('T13Rivals generates all 14 archetypes deterministically', () => {
    const archetypes = getRivalArchetypes();
    for (const arch of archetypes) {
        const r1 = generateRival(BASE_CHARACTER, arch.Type, { seed: 'test-seed-1' });
        const r2 = generateRival(BASE_CHARACTER, arch.Type, { seed: 'test-seed-1' });
        assert.deepEqual(r1, r2, `Archetype ${arch.Type} must be deterministic`);
        assert.equal(r1.archetype, arch.Type);
        assert.ok(r1.relationship);
    }

    const anima = generateRival(BASE_CHARACTER, 'Anima', { seed: 's1' });
    assert.equal(anima.facetBoons.Awe, BASE_CHARACTER.facetBoons.Awe - 1);
    assert.equal(anima.facetBoons.Jeer, BASE_CHARACTER.facetBoons.Jeer + 1);

    const animus = generateRival(BASE_CHARACTER, 'Animus', { seed: 's1' });
    assert.equal(animus.facetBoons.Awe, BASE_CHARACTER.facetBoons.Awe + 1);
    assert.equal(animus.facetBoons.Jeer, BASE_CHARACTER.facetBoons.Jeer - 1);

    const mirror = generateRival(BASE_CHARACTER, 'Mirror', { seed: 's1' });
    assert.equal(mirror.facetBoons.Awe, BASE_CHARACTER.facetBoons.Jeer);
    assert.equal(mirror.facetBoons.Jeer, BASE_CHARACTER.facetBoons.Awe);

    const reversed = generateRival(BASE_CHARACTER, 'Reversed', { seed: 's1' });
    assert.equal(reversed.persona, BASE_CHARACTER.core);
    assert.equal(reversed.core, BASE_CHARACTER.persona);
    assert.equal(reversed.root, BASE_CHARACTER.channel);
    assert.equal(reversed.channel, BASE_CHARACTER.root);

    const dark = generateRival(BASE_CHARACTER, 'Dark', { seed: 's1', darkFacet: 'Heresy' });
    assert.equal(dark.facetBoons.Sin, BASE_CHARACTER.facetBoons.Sin + 2);
    assert.equal(dark.facetBoons.Virtue, BASE_CHARACTER.facetBoons.Virtue - 2);
    assert.equal(dark.facetBoons.Heresy, BASE_CHARACTER.facetBoons.Heresy + 2);
    assert.equal(dark.facetBoons.Orthodox, BASE_CHARACTER.facetBoons.Orthodox - 2);

    const monstrous = generateRival(BASE_CHARACTER, 'Monstrous', {
        seed: 's1',
        monsterFacets: ['Fury', 'Sin']
    });
    assert.equal(monstrous.facetBoons.Fury, BASE_CHARACTER.facetBoons.Fury + 3);
    assert.equal(monstrous.facetBoons.Quiet, BASE_CHARACTER.facetBoons.Quiet - 3);
});
