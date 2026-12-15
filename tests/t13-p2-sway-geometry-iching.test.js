import test from 'node:test';
import assert from 'node:assert/strict';

import {
    SWAY_SPEND_OPTIONS,
    DIRECT_FACET_SWAY_DIFFICULTY_TABLE,
    getDirectFacetSwayDifficulty,
    resolveSwaySpendOnRoll,
    getTaoSwayStorageCap,
    applyTaoSwayCap,
    resolveTaoGainAmount
} from '../src/t13ne/modules/mechanics/T13GainRules.js';
import {
    computeCanonicalGeometry,
    evaluateGeometryChiGain,
    evaluateCrewModeResonance
} from '../src/t13ne/modules/mechanics/T13GeometryRuntime.js';
import {
    buildIChingProfileFromIndices,
    activateUnchangingPower,
    getUnchangingPower,
    listAllUnchangingPowers
} from '../src/t13ne/modules/mechanics/T13IChingRuntime.js';
import { createCoreGainTriggerRegistry } from '../src/t13ne/modules/mechanics/T13GainTriggers.js';

test('T13GainRules: Sway spend (±1/±2/±5/±10) on Dice Rolls', () => {
    assert.deepEqual(SWAY_SPEND_OPTIONS, [1, 2, 5, 10]);

    const plus5 = resolveSwaySpendOnRoll(14, 5, { availableSway: 12 });
    assert.equal(plus5.valid, true);
    assert.equal(plus5.swaySpent, 5);
    assert.equal(plus5.delta, 5);
    assert.equal(plus5.modifiedRoll, 19);
    assert.equal(plus5.remainingSway, 7);

    const minus10 = resolveSwaySpendOnRoll(14, -10, { availableSway: 10 });
    assert.equal(minus10.valid, true);
    assert.equal(minus10.swaySpent, 10);
    assert.equal(minus10.delta, -10);
    assert.equal(minus10.modifiedRoll, 4);
    assert.equal(minus10.remainingSway, 0);

    const invalidMag = resolveSwaySpendOnRoll(14, 3, { availableSway: 10 });
    assert.equal(invalidMag.valid, false);
    assert.equal(invalidMag.modifiedRoll, 14);

    const insufficient = resolveSwaySpendOnRoll(14, 10, { availableSway: 5 });
    assert.equal(insufficient.valid, false);
    assert.equal(insufficient.modifiedRoll, 14);
});

test('T13GainRules: Tao Sway storage caps (Facet Boon + Scale) and Direct Facet Sway Difficulty table', () => {
    const cap = getTaoSwayStorageCap({ personalityBoon: 13, scale: 4 });
    assert.equal(cap, 17);

    const capped = applyTaoSwayCap(15, 5, cap);
    assert.equal(capped.awarded, 2);
    assert.equal(capped.nextBalance, 17);
    assert.equal(capped.overflow, 3);
    assert.equal(capped.capped, true);

    assert.deepEqual(DIRECT_FACET_SWAY_DIFFICULTY_TABLE, { 1: 13, 2: 26, 5: 65, 10: 130 });
    assert.equal(getDirectFacetSwayDifficulty(1), 13);
    assert.equal(getDirectFacetSwayDifficulty(-5), 65);
    assert.equal(getDirectFacetSwayDifficulty(3), null);
});

test('T13GainRules: Hero (Mid PC) and Yarn-Teller (High PC) Tao Gain scaling', () => {
    const hero = { charType: 'Hero', personalityBoon: 13 };
    const yt = { charType: 'Yarn-Teller', personalityBoon: 13 };
    const npc = { charType: 'Extra', personalityBoon: 13 };

    const heroTao = resolveTaoGainAmount(hero, 'Tao:Yin');
    assert.equal(heroTao.currency, 'Tao:Yin');
    assert.equal(heroTao.method, 'hero-tao-score');
    assert.ok(heroTao.amount >= 1);

    const ytTao = resolveTaoGainAmount(yt, 'Tao:Yang');
    assert.equal(ytTao.currency, 'Tao:Yang');
    assert.equal(ytTao.method, 'yt-tao-boon');
    assert.equal(ytTao.amount, 13);

    const npcTao = resolveTaoGainAmount(npc, 'Tao:Yin');
    assert.equal(npcTao.amount, 1);
    assert.equal(npcTao.method, 'standard-tao');
});

test('T13GeometryRuntime: tidyName before Facade/Soul, initial digraphs Th/Ch/Sh, and Nascent/Facade Stressor rule', () => {
    const thProfile = computeCanonicalGeometry('Thomas');
    const cProfile = computeCanonicalGeometry('T');
    // 'Th' digraph has a different gematria value than 'T' alone
    assert.notEqual(thProfile.Nascent, cProfile.Nascent);

    const chProfile = computeCanonicalGeometry('Charles');
    const shProfile = computeCanonicalGeometry('Sharon');
    assert.ok(chProfile.Nascent >= 1 && chProfile.Nascent <= 13);
    assert.ok(shProfile.Nascent >= 1 && shProfile.Nascent <= 13);

    // tidyName strips punctuation/spaces before Facade/Soul calculation
    const clean = computeCanonicalGeometry('Alice-Bob');
    const spaced = computeCanonicalGeometry('Alice Bob');
    assert.equal(clean.Facade, spaced.Facade);
    assert.equal(clean.Soul, spaced.Soul);

    // Nascent/Facade Stressor rule:
    // When !stressed: Facade gains active, Nascent stressor active (Facade never stresses)
    // When stressed: Nascent gains active, Nascent stressor inactive
    const profile = computeCanonicalGeometry('Thomas');
    const nascentStressTag = profile.Aspects.Nascent.stressCondition;
    if (nascentStressTag) {
        const unstressedEval = evaluateGeometryChiGain(profile, [nascentStressTag], { stressed: false });
        const stressedEval = evaluateGeometryChiGain(profile, [nascentStressTag], { stressed: true });
        const unstressedNascentStress = unstressedEval.matched.some(m => m.role === 'Nascent' && m.currency === 'Stress');
        const stressedNascentStress = stressedEval.matched.some(m => m.role === 'Nascent' && m.currency === 'Stress');
        assert.equal(unstressedNascentStress, true);
        assert.equal(stressedNascentStress, false);
    }
});

test('T13IChingRuntime & T13GainTriggers: 64 Unchanging powers and multi-award gains', () => {
    const all64 = listAllUnchangingPowers();
    assert.equal(all64.length, 64);
    for (let i = 1; i <= 64; i++) {
        const power = getUnchangingPower(i);
        assert.ok(power);
        assert.equal(power.hexagramNumber, i);
        assert.ok(typeof power.hexagramName === 'string' && power.hexagramName.length > 0);
    }

    const unchangingProfile = buildIChingProfileFromIndices(0, 0);
    assert.equal(unchangingProfile.isUnchanging, true);
    const activated = activateUnchangingPower(unchangingProfile);
    assert.equal(activated.activated, true);

    // Multi-award gains in GainTriggerRegistry
    const registry = createCoreGainTriggerRegistry();
    const character = {
        id: 'char-1',
        ichingProfile: buildIChingProfileFromIndices(0, 1)
    };
    const event = {
        seq: 42,
        type: 'Observation:Recorded',
        payload: {
            characterId: 'char-1',
            tags: ['create', 'action', 'stageComplete', 'wounded', 'change', 'lead', 'persevere']
        }
    };
    const matches = registry.evaluate({ event, character });
    const dynamicMatches = matches.filter(m => m.id === 'iching:dynamic-character-gains');
    assert.ok(dynamicMatches.length >= 1);
});

test('T13GeometryRuntime: evaluateCrewModeResonance computes consonant bonuses and dissonant penalties', () => {
    const profile = computeCanonicalGeometry('Lyra');
    const crewSemitone = ((Math.trunc(Number(profile.GeoHarmonics?.key ?? 0)) % 12) + 12) % 12;

    // Unison with Ionian mode -> positive bonus
    const unison = evaluateCrewModeResonance(profile, { rootSemitone: crewSemitone, mode: 'Ionian' });
    assert.equal(unison.inMode, true);
    assert.equal(unison.intervalName, 'Unison');
    assert.equal(unison.isBonus, true);
    assert.ok(unison.resonanceScore > 0);

    // Perfect Fifth (+7 semitones) in Ionian mode -> strong positive bonus
    const fifthRoot = (crewSemitone - 7 + 12) % 12;
    const fifth = evaluateCrewModeResonance('Lyra', { rootSemitone: fifthRoot, mode: 'Ionian' });
    assert.equal(fifth.inMode, true);
    assert.equal(fifth.isBonus, true);
    assert.ok(fifth.resonanceScore >= 4);

    // Tritone (+6 semitones) out of Ionian mode -> penalty
    const tritoneRoot = (crewSemitone - 6 + 12) % 12;
    const tritone = evaluateCrewModeResonance(profile, { rootSemitone: tritoneRoot, mode: 'Ionian' });
    assert.equal(tritone.inMode, false);
    assert.equal(tritone.isPenalty, true);
    assert.ok(tritone.resonanceScore < 0);

    // Named key lookup (e.g. 'C' or 'F#')
    const namedKey = evaluateCrewModeResonance('Lyra', { key: 'C', mode: 'Dorian' });
    assert.equal(namedKey.targetRootSemitone, 0);
    assert.equal(namedKey.targetMode, 'Dorian');
});
