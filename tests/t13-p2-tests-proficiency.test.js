import test from 'node:test';
import assert from 'node:assert/strict';

import {
    getProficiencyDieSides,
    getExtraDiceCost,
    EXTRA_DICE_COST_TABLE,
    scaleDifficultyForPotency,
    resolveDiceTest,
    resolveCardDrawTest,
    resolveValueTest
} from '../src/t13ne/modules/mechanics/T13TestRules.js';

test('Proficiency Die type scales by Character Type, Age, and Craft Glow (d4/d6/d8/d10/d12)', () => {
    assert.equal(getProficiencyDieSides({ characterType: 'Child' }), 4);
    assert.equal(getProficiencyDieSides({ age: 12 }), 4);
    assert.equal(getProficiencyDieSides({ characterType: 'Mortal Adult' }), 6);
    assert.equal(getProficiencyDieSides({ characterType: 'Immortal Beings' }), 8);
    assert.equal(getProficiencyDieSides({ characterType: 'Immortal Beings', craftGlow: 1 }), 10);
    assert.equal(getProficiencyDieSides({ characterType: 'Immortal Beings', craftGlow: 2 }), 12);
    assert.equal(getProficiencyDieSides({ characterType: 'Immortal Beings', craftGlow: 5 }), 12);
});

test('Double-applicable Proficiencies count as 2 and trigger Crisis Redeal, 4-Chi Autosave Chronolith, and Crisis Annexing', () => {
    // 1 double-applicable proficiency -> profCount = 2 -> 1 Proficiency Die
    // Roll 1 on main (d4) and 8 on prof (d8 for Immortal) -> Boxcars Crisis
    const seq = [4, 8];
    let idx = 0;
    const res = resolveDiceTest({
        facet: 'Awe',
        trumpFacet: 'Awe',
        mainDieStr: '1d4',
        proficiencies: [{ name: 'Repairing Swords', doubleApplicable: true }],
        characterType: 'Immortal Beings',
        difficulty: 2,
        potency: 'Bold',
        freeAnnexSlots: 0,
        crisisCardCount: 1,
        rngInt: () => seq[idx++] ?? 1
    });

    const profEntry = res.diceResults.find(d => d.type === 'Proficiency');
    assert.equal(profEntry.str, '1d8');
    assert.equal(profEntry.sides, 8);
    assert.equal(res.crisis, 'Boxcars');
    assert.equal(res.crisisEffects.redeal.triggered, true);
    assert.equal(res.crisisEffects.redeal.keepCards, 1);
    assert.equal(res.crisisEffects.redeal.ordealPoolsAffected, false);
    assert.equal(res.crisisEffects.autosaveChronolith.chiStored, 8); // (1 die + 1 card) * 4 Chi
    assert.equal(res.crisisEffects.annexing.canCombineProficiencies, true);
    assert.equal(res.crisisEffects.annexing.fallbackDescendant.halfPrice, true);
});

test('Dice Pool SL/FL math: passes === 1 -> +1 SL, mixed-pool FLs and Stalemate', () => {
    // 2 pools: Main passes (6 >= 5), Prof fails (2 < 5) -> 1 pass, 1 fail -> +1 SL, +1 FL, Borderline/Stalemate
    const seq = [6, 2];
    let idx = 0;
    const mixed = resolveDiceTest({
        facet: 'Awe',
        mainDieStr: '1d6',
        proficiencies: 2,
        difficulty: 5,
        pool: true,
        rngInt: () => seq[idx++] ?? 1
    });
    assert.equal(mixed.success, true);
    assert.equal(mixed.successLevels, 1);
    assert.equal(mixed.failureLevels, 1);
    assert.equal(mixed.resultType, 'Borderline/Stalemate');
});

test('Single Roll boundary: 2x is Complete Success, 3x is Superior Success', () => {
    const at2x = resolveDiceTest({
        facet: 'Awe',
        mainDieStr: '1d10',
        proficiencies: 1,
        difficulty: 5,
        potency: 'Bold',
        rngInt: () => 10
    });
    assert.equal(at2x.resultType, 'Complete Success');
    assert.equal(at2x.successLevels, 2);

    const at3x = resolveDiceTest({
        facet: 'Awe',
        mainDieStr: '1d15',
        proficiencies: 1,
        difficulty: 5,
        potency: 'Bold',
        rngInt: () => 15
    });
    assert.equal(at3x.resultType, 'Superior Success');
    assert.equal(at3x.successLevels, 3);
});

test('Twisted Potency scaling and Extra Dice cost table', () => {
    const twistedDiff = scaleDifficultyForPotency(1087, 'Twisted');
    assert.ok(twistedDiff >= 1 && twistedDiff < scaleDifficultyForPotency(1087, 'Monstrous'));

    assert.deepEqual(getExtraDiceCost('Facet'), { sway: 2, chi: 1, yarn: 1 });
    assert.deepEqual(getExtraDiceCost('Talent'), { sway: 10, chi: 5, yarn: 2 });
    assert.deepEqual(EXTRA_DICE_COST_TABLE.artefact, { sway: 42, chi: 21, yarn: 6 });
});

test('Card Draw boost caps prevent Overstress, Full Strain, and >1 Shock', () => {
    const res = resolveCardDrawTest({
        facet: 'Awe',
        boon: 1,
        card: { suit: 'Diamonds', pips: 2, name: '2♦' },
        difficulty: 10,
        stressGain: 5,
        maxStress: 2,
        strainGain: 3,
        maxStrain: 1,
        shockGain: 3 // capped at 1 -> +5
    });
    // 2 (pips) + 0.25 (boon 1 draw) + 2 (Trump suit) + 2 (stress) + 2 (1 strain * 2) + 5 (1 shock * 5) = 13.25
    assert.equal(res.total, 13.25);
    assert.equal(res.success, true);
});

test('Value Test Difficulty->Value lookup and percentage multi-FLs', () => {
    const directRes = resolveValueTest({
        facet: 'Zeal',
        actorValue: 1100,
        difficulty: 13,
        difficultyAsBoon: true
    });
    // Boon 13 -> Value 66
    assert.equal(directRes.difficulty, 66);
    assert.equal(directRes.success, true);

    const pctRes = resolveValueTest({
        facet: 'Zeal',
        actorValue: 30,
        opponentValue: 70, // 30% chance
        method: 'percentage',
        rngInt: () => 90 // >= 60 (2x) and >= 90 (3x) -> +2 FLs
    });
    assert.equal(pctRes.success, false);
    assert.equal(pctRes.failureLevels, 2);
});
