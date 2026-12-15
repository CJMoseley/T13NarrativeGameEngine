import test from 'node:test';
import assert from 'node:assert/strict';

import {
    resolveSoakLayers,
    triggerFreshnessOnAction,
    applySizeShiftToCards,
    createPsychWound
} from '../src/t13ne/modules/mechanics/t13ne-wounds.js';

import {
    applySoulStakeBonus,
    resolveParadoxicalWildcard,
    checkPhaseLimit,
    createBlendedStake,
    createCustomStake
} from '../src/t13ne/modules/systems/ordeals/t13ne-stakes.js';

test('Soak-layer engine absorbs pips in canonical layer order and tracks durability', () => {
    const res = resolveSoakLayers({
        incomingPips: 12,
        armorPiercing: 1,
        layers: [
            { id: 'plate', type: 'armor', soakPips: 5, durability: 2 },
            { id: 'wall', type: 'cover', soakPips: 4, durability: 1 },
            { id: 'ward-1', type: 'ward', soakPips: 3, durability: 2 }
        ]
    });

    // cover (4-1=3), ward (3-1=2), armor (5-1=4) => total absorbed = 9, remaining = 3
    assert.equal(res.totalAbsorbed, 9);
    assert.equal(res.remainingPips, 3);
    assert.equal(res.resultingWoundLevel, 1);
    assert.equal(res.layers[0].type, 'cover');
    assert.equal(res.layers[0].broken, true);
    assert.equal(res.layers[0].remainingDurability, 0);
    assert.equal(res.layers[1].type, 'ward');
    assert.equal(res.layers[2].type, 'armor');
});

test('Freshness action triggers escalate Fresh/Treated/Re-opened wounds on strenuous actions', () => {
    const wounds = [
        { id: 'w1', level: 2, freshness: 'Fresh', age: 0 },
        { id: 'w2', level: 1, freshness: 'Stabilized', age: 2 },
        { id: 'w3', level: 3, freshness: 'Re-opened', age: 1 }
    ];

    const res = triggerFreshnessOnAction(wounds, { strenuous: true, ageIncrement: 1 });
    assert.equal(res.updatedWounds[0].freshness, 'Re-opened');
    assert.equal(res.updatedWounds[1].freshness, 'Stabilized');
    assert.equal(res.updatedWounds[2].freshness, 'Festering');
    assert.equal(res.updatedWounds[0].age, 1);
    assert.equal(res.triggers.length, 2);
    assert.ok(res.totalPenaltyPips >= 6);

    const extremeRes = triggerFreshnessOnAction(res.updatedWounds, { extreme: true });
    assert.equal(extremeRes.updatedWounds[1].freshness, 'Re-opened');
});

test('Per-card Size Shift scales pips and generates collateral cards on overflow', () => {
    const cards = [
        { suit: 'Spades', pips: 10 },
        { suit: 'Hearts', pips: 5 }
    ];

    const res = applySizeShiftToCards(cards, 3, { pipsPerShift: 2, collateralThreshold: 13 });
    // Card 1: 10 + 6 = 16 -> primary 13, collateral 3
    // Card 2: 5 + 6 = 11 -> primary 11, no collateral
    assert.equal(res.shiftedCards[0].pips, 13);
    assert.equal(res.shiftedCards[1].pips, 11);
    assert.equal(res.totalCollateralCards, 1);
    assert.equal(res.collateralCards[0].pips, 3);
    assert.equal(res.collateralCards[0].isCollateral, true);
});

test('createPsychWound builds canonical Psych Wound with polarity and intensity', () => {
    const pw = createPsychWound({ level: 3, polarity: 'Positive', intensity: 'Extreme' });
    assert.equal(pw.kind, 'Psych');
    assert.equal(pw.level, 3);
    assert.equal(pw.polarity, 'Positive');
    assert.equal(pw.intensity, 'Extreme');
    assert.equal(pw.freshness, 'Fresh');
    assert.ok(pw.pips > 0);
});

test('Soul Stakes apply per-card +1d6 bonus while non-Soul stakes do not', () => {
    const cards = [{ suit: 'Hearts', pips: 4 }, { suit: 'Clubs', pips: 7 }];
    const soulRes = applySoulStakeBonus(cards, { stakeName: 'Soul', rolls: [5, 2] });
    assert.equal(soulRes.applied, true);
    assert.equal(soulRes.totalBonusPips, 7);
    assert.equal(soulRes.cards[0].totalPips, 9);
    assert.equal(soulRes.cards[1].totalPips, 9);

    const lowRes = applySoulStakeBonus(cards, { stakeName: 'Low', rolls: [5, 2] });
    assert.equal(lowRes.applied, false);
    assert.equal(lowRes.totalBonusPips, 0);
    assert.equal(lowRes.cards[0].totalPips, 4);
});

test('Paradoxical Wildcard inflicts a bonus Distract Wound when triggered', () => {
    const off = resolveParadoxicalWildcard({ triggered: false });
    assert.equal(off.triggered, false);
    assert.equal(off.bonusWound, null);

    const on = resolveParadoxicalWildcard({ triggered: true, targetId: 'hero-1' });
    assert.equal(on.triggered, true);
    assert.equal(on.bonusWound.level, 1);
    assert.equal(on.bonusWound.name, 'Distracting');
    assert.equal(on.bonusWound.source, 'Paradoxical Wildcard');
});

test('Phase limits track remaining actions and exceeded state', () => {
    const ok = checkPhaseLimit({ phase: 1, actionsTaken: 2, phaseLimit: 3 });
    assert.equal(ok.remaining, 1);
    assert.equal(ok.exceeded, false);

    const cap = checkPhaseLimit({ phase: 1, actionsTaken: 3, phaseLimit: 3 });
    assert.equal(cap.remaining, 0);
    assert.equal(cap.exceeded, true);
});

test('Blended and Custom Stakes combine properties cleanly', () => {
    const custom = createCustomStake({ name: 'Abyssal', wildPoolSize: 4, phaseLimit: 5, soulBonusPerCard: false });
    assert.equal(custom.isCustom, true);
    assert.equal(custom.wildPoolSize, 4);
    assert.equal(custom.phaseLimit, 5);

    const blended = createBlendedStake([
        custom,
        { name: 'Soul', wildPoolSize: 2, phaseLimit: 3, soulBonusPerCard: true }
    ], { name: 'Abyssal Soul' });

    assert.equal(blended.isBlended, true);
    assert.equal(blended.name, 'Abyssal Soul');
    assert.equal(blended.wildPoolSize, 4);
    assert.equal(blended.phaseLimit, 5);
    assert.equal(blended.soulBonusPerCard, true);
});
