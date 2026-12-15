import test from 'node:test';
import assert from 'node:assert/strict';

import {
    AFTERLIFE_TYPES,
    AFTERLIFE_COSMOLOGIES,
    DeathAndImmortalitySystem
} from '../src/t13ne/modules/mechanics/T13ExtendedRules.js';
import StressSystem, { DRAMATIC_STRESS_PROFILES } from '../src/t13ne/modules/mechanics/t13ne-stress.js';

test('P3 Death: all 15 Afterlife types execute canonical cosmology mechanics and getBoonReduced Yarn Burst', () => {
    assert.equal(AFTERLIFE_TYPES.length, 15);

    for (const afterlifeType of AFTERLIFE_TYPES) {
        const char = { name: 'Hero', chi: 10, taoSway: 4, facetSway: 2, incarna: 'Nature' };
        const res = DeathAndImmortalitySystem.resolveCharacterDeath(char, { afterlifeType, deathAction: true });
        assert.equal(res.ok, true);
        assert.equal(res.afterlifeType, afterlifeType);
        assert.ok(res.yarnBurst >= 1);
        assert.ok(Number.isFinite(res.yarnBurstBoon));
        assert.equal(res.cosmology, AFTERLIFE_COSMOLOGIES[afterlifeType]);
        assert.equal(char.afterlifeState.type, afterlifeType);

        if (afterlifeType === 'Quantum Immortality') {
            assert.equal(char.isDead, false);
            assert.equal(res.remainedAliveViaSideStep, true);
        } else {
            assert.equal(char.isDead, true);
            assert.equal(res.remainedAliveViaSideStep, false);
        }
    }
});

test('P3 Death Avoidance: Quantum Dodge and Chronolith Reload restore life cleanly', () => {
    const qChar = { name: 'QD', isDead: true, quantumCharges: 1 };
    const qRes = DeathAndImmortalitySystem.attemptAvoidDeath(qChar, 'quantum_dodge');
    assert.equal(qRes.ok, true);
    assert.equal(qRes.survived, true);
    assert.equal(qRes.branchShifted, true);
    assert.equal(qChar.isDead, false);
    assert.equal(qChar.quantumCharges, 0);

    const qFail = DeathAndImmortalitySystem.attemptAvoidDeath(qChar, 'quantum_dodge');
    assert.equal(qFail.ok, false);
    assert.equal(qFail.error, 'NO_QUANTUM_CHARGES');

    const cChar = {
        name: 'Chrono',
        isDead: true,
        hp: 0,
        chi: 0,
        chronolithCharges: 1,
        chronolithAnchor: { hp: 12, chi: 5, hitches: [] }
    };
    const cRes = DeathAndImmortalitySystem.attemptAvoidDeath(cChar, 'chronolith_reload');
    assert.equal(cRes.ok, true);
    assert.equal(cRes.survived, true);
    assert.equal(cRes.reloadedFromChronolith, true);
    assert.equal(cChar.isDead, false);
    assert.equal(cChar.hp, 12);
    assert.equal(cChar.chi, 5);
});

test('P3 Stress: all-or-nothing Chi cancellation, Stressed Die spend, Overstressed social bleed, Dramatic Stress Limit', () => {
    const char = {
        name: 'Tess',
        chi: 5,
        dramaticStyle: 'Emphatic',
        stressState: {
            'Facet:Awe': { stress: 4, strains: 0, shocks: 1, maxStress: 6, stressStrainLimit: 2 }
        }
    };

    // Partial cancellation rejected
    const partial = StressSystem.cancelStressWithChi(char, 'Facet:Awe', { amount: 2 });
    assert.equal(partial.ok, false);
    assert.equal(partial.error, 'PARTIAL_CANCELLATION_NOT_ALLOWED');
    assert.equal(char.stressState['Facet:Awe'].stress, 4);

    // Full cancellation succeeds
    const full = StressSystem.cancelStressWithChi(char, 'Facet:Awe');
    assert.equal(full.ok, true);
    assert.equal(full.chiSpent, 4);
    assert.equal(char.chi, 1);
    assert.equal(char.stressState['Facet:Awe'].stress, 0);

    // Stressed Die spend
    char.stressState['Facet:Awe'].stress = 6; // Overstressed
    const spendRes = StressSystem.spendStressedDie(char, 'Facet:Awe', 2);
    assert.equal(spendRes.ok, true);
    assert.equal(spendRes.remainingStress, 4);

    // Overstressed social bleed
    char.stressState['Facet:Awe'].stress = 6;
    const witness = { name: 'Ally' };
    const bleedRes = StressSystem.applyOverstressedSocialBleed(char, 'Facet:Awe', [witness]);
    assert.equal(bleedRes.ok, true);
    assert.equal(bleedRes.overstressed, true);
    assert.deepEqual(bleedRes.affectedWitnesses, ['Ally']);
    assert.equal(witness.stressState['Facet:Awe'].stress, 1);

    // Dramatic Stress Limits
    assert.ok(DRAMATIC_STRESS_PROFILES.Emphatic);
    assert.ok(DRAMATIC_STRESS_PROFILES.Reserved);
    assert.ok(DRAMATIC_STRESS_PROFILES.Histrionic);
    assert.equal(StressSystem.getDramaticStressLimit({ dramaticStyle: 'Emphatic' }, 6).effectiveLimit, 11);
    assert.equal(StressSystem.getDramaticStressLimit({ dramaticStyle: 'Reserved' }, 6).effectiveLimit, 4);
    assert.equal(StressSystem.getDramaticStressLimit({ dramaticStyle: 'Histrionic' }, 6).effectiveLimit, 16);
});

test('P3 Trauma: Distress/Trauma slot limits and 54-card effect dispatcher', () => {
    const char = { name: 'Vex', traumaSlotLimit: 2 };

    // Fill 2 slots with Distress
    const d1 = StressSystem.dispatchStressCardEffect(char, { name: '5♥', suit: 'Hearts', pips: 5 });
    assert.equal(d1.ok, true);
    assert.equal(d1.effectType, 'Distress:Social');

    const d2 = StressSystem.dispatchStressCardEffect(char, { name: '7♠', suit: 'Spades', pips: 7 });
    assert.equal(d2.ok, true);
    assert.equal(d2.effectType, 'Distress:Existential');
    assert.equal(char.traumas.length, 2);

    // 3rd Distress blocked by slot limit
    const d3 = StressSystem.applyDistress(char, { name: '2♥', suit: 'Hearts', pips: 2 });
    assert.equal(d3.slotFull, true);

    // Actual Trauma replaces oldest Distress
    const t1 = StressSystem.dispatchStressCardEffect(char, { name: 'K♠', suit: 'Spades', pips: 13 });
    assert.equal(t1.ok, true);
    assert.equal(t1.effectType, 'Trauma:Existential');
    assert.equal(char.traumas.length, 2);
    assert.equal(char.traumas.some(t => t.type === 'Trauma'), true);

    // Diamonds, Clubs, and Joker dispatch
    const dia = StressSystem.dispatchStressCardEffect(char, { name: '10♦', suit: 'Diamonds', pips: 10 }, { dieId: 'Facet:Key' });
    assert.equal(dia.effectType, 'Strain:Mental');
    const club = StressSystem.dispatchStressCardEffect(char, { name: '4♣', suit: 'Clubs', pips: 4 }, { dieId: 'Facet:Burden' });
    assert.equal(club.effectType, 'Exhaustion:Physical');
    const joker = StressSystem.dispatchStressCardEffect(char, { name: 'Red Joker', suit: 'Joker', pips: 14 }, { dieId: 'Facet:Wyrd' });
    assert.equal(joker.effectType, 'Catastrophic:Joker');
});
