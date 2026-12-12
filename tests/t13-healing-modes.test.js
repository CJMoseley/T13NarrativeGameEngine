import test from 'node:test';
import assert from 'node:assert/strict';

import {
    HEALING_MODE_NAMES,
    HEALING_MODES,
    calculateHealingDifficulty,
    calculateNaturalRegenDurationPips,
    resolveHealingAttempt
} from '../src/t13ne/modules/mechanics/T13HealingRules.js';
import * as WoundsModule from '../src/t13ne/modules/mechanics/t13ne-wounds.js';

test('All 11 canonical Healing Modes are registered and re-exported by t13ne-wounds.js', () => {
    assert.equal(HEALING_MODE_NAMES.length, 11);
    for (const name of HEALING_MODE_NAMES) {
        assert.ok(HEALING_MODES[name], `Missing metadata for ${name}`);
    }
    assert.equal(typeof WoundsModule.resolveHealingAttempt, 'function');
    assert.equal(typeof WoundsModule.applyHealingToCompositeTarget, 'function');
});

test('Chirurgery reduces wound levels on success and aggravates on failure', () => {
    const wounds = [{ id: 'w1', level: 3, pips: 6, freshness: 'Fresh' }];
    const ok = resolveHealingAttempt({ mode: 'Chirurgery', wounds, playedPips: 7, cardSuit: 'Hearts' });
    assert.equal(ok.success, true);
    assert.equal(ok.updatedWounds[0].level, 2);
    assert.equal(ok.updatedWounds[0].freshness, 'Treated');

    const fail = resolveHealingAttempt({ mode: 'Chirurgery', wounds, playedPips: 3, cardSuit: 'Hearts' });
    assert.equal(fail.success, false);
    assert.equal(fail.updatedWounds[0].level, 4);
});

test('First-Aid and Medicine apply Freshness multipliers and update to Treated', () => {
    const reopened = { id: 'w1', level: 2, pips: 4, freshness: 'Re-opened' };
    assert.equal(calculateHealingDifficulty({ mode: 'First-Aid', wound: reopened }).difficulty, 8);
    const faOk = resolveHealingAttempt({ mode: 'First-Aid', wound: reopened, playedPips: 6, cardSuit: 'Hearts' });
    assert.equal(faOk.success, true);
    assert.equal(faOk.updatedWounds[0].freshness, 'Treated');

    const fresh = { id: 'w2', level: 2, pips: 4, freshness: 'Fresh' };
    assert.equal(calculateHealingDifficulty({ mode: 'Medicine', wound: fresh }).difficulty, 8);
    const medFail = resolveHealingAttempt({ mode: 'Medicine', wound: fresh, playedPips: 4, cardSuit: 'Clubs' });
    assert.equal(medFail.success, false);
    assert.equal(medFail.updatedWounds[0].level, 3);
});

test('Healing (3-stage Soul Ordeal) removes all wounds on success and applies failure choice', () => {
    const wounds = [
        { id: 'w1', level: 2, pips: 4, freshness: 'Fresh' },
        { id: 'w2', level: 3, pips: 6, freshness: 'Fresh' }
    ];
    const ok = resolveHealingAttempt({
        mode: 'Healing',
        wounds,
        oldestWoundAgeChi: 3,
        playedPips: 12,
        cardSuit: 'Hearts',
        stageResults: [true, true, true]
    });
    assert.equal(ok.success, true);
    assert.equal(ok.updatedWounds.length, 0);
    assert.deepEqual(ok.removedWoundIds, ['w1', 'w2']);

    const fail = resolveHealingAttempt({
        mode: 'Healing',
        wounds,
        playedPips: 20,
        cardSuit: 'Hearts',
        stageResults: [true, false, true],
        healingFailureChoice: 'Re-open'
    });
    assert.equal(fail.success, false);
    assert.equal(fail.updatedWounds[0].freshness, 'Re-opened');
});

test('Jury-rigging and Repair handle temporary/full fixes and fail-fester + Fresh copy', () => {
    const w = { id: 'w1', level: 3, pips: 6, freshness: 'Fresh' };
    const jrOk = resolveHealingAttempt({ mode: 'Jury-rigging', wound: w, playedPips: 9, cardSuit: 'Hearts' });
    assert.equal(jrOk.success, true);
    assert.equal(jrOk.updatedWounds[0].freshness, 'Stabilized');
    assert.equal(jrOk.updatedWounds[0].extendDurationPips, 5);

    const jrFail = resolveHealingAttempt({ mode: 'Jury-rigging', wound: w, playedPips: 2, cardSuit: 'Hearts' });
    assert.equal(jrFail.success, false);
    assert.equal(jrFail.updatedWounds.length, 2);
    assert.equal(jrFail.updatedWounds[0].freshness, 'Festering');
    assert.equal(jrFail.updatedWounds[1].freshness, 'Fresh');

    const repOk = resolveHealingAttempt({ mode: 'Repair', wound: w, playedPips: 6, cardSuit: 'Hearts' });
    assert.equal(repOk.success, true);
    assert.equal(repOk.updatedWounds.length, 0);
});

test('Narrative Healing only affects Fresh wounds and supports downgrade or Stabilize', () => {
    const treated = { id: 'w1', level: 3, pips: 6, freshness: 'Treated' };
    const rejected = resolveHealingAttempt({ mode: 'Narrative Healing', wound: treated, playedPips: 8, cardSuit: 'Hearts' });
    assert.equal(rejected.success, false);

    const fresh = { id: 'w2', level: 5, pips: 12, freshness: 'Fresh' };
    const downgraded = resolveHealingAttempt({
        mode: 'Narrative Healing',
        wound: fresh,
        playedPips: 5,
        cardSuit: 'Hearts',
        genreMaxNarrativePips: 8
    });
    assert.equal(downgraded.success, true);
    assert.equal(downgraded.updatedWounds[0].pips, 7);
    assert.equal(downgraded.updatedWounds[0].freshness, 'Fresh');

    const stabilized = resolveHealingAttempt({
        mode: 'Narrative Healing',
        wound: fresh,
        playedPips: 13,
        cardSuit: 'Hearts'
    });
    assert.equal(stabilized.success, true);
    assert.equal(stabilized.updatedWounds[0].freshness, 'Stabilized');
});

test('Natural Regeneration, Physical Therapy, Psychotherapy, and Surgery work per rules', () => {
    const w = { id: 'w1', level: 3, pips: 8, freshness: 'Fresh' };
    const regen = resolveHealingAttempt({ mode: 'Natural Regeneration', wound: w, rolledScore: 16, phoenixDraw: 1 });
    assert.equal(regen.success, true);
    assert.equal(regen.updatedWounds[0].freshness, 'Stabilized');
    assert.equal(calculateNaturalRegenDurationPips(regen.updatedWounds[0], { phoenixDraw: 1 }), 4);

    const pt = resolveHealingAttempt({
        mode: 'Physical Therapy',
        wound: regen.updatedWounds[0],
        playedPips: 8,
        cardSuit: 'Hearts'
    });
    assert.equal(pt.success, true);
    assert.equal(pt.updatedWounds[0].regenDurationPips, 2);

    const psych = resolveHealingAttempt({
        mode: 'Psychotherapy',
        wound: { id: 'p1', level: 2, pips: 4, freshness: 'Fresh' },
        playedPips: 6,
        cardSuit: 'Hearts'
    });
    assert.equal(psych.success, true);
    assert.equal(psych.updatedWounds[0].freshness, 'Stabilized');

    const surg = resolveHealingAttempt({
        mode: 'Surgery',
        wounds: [{ id: 's1', level: 5, pips: 10, freshness: 'Fresh' }],
        hitchAndCrippledBoons: 5,
        playedPips: 14,
        cardSuit: 'Hearts',
        stageResults: [true, true, true]
    });
    assert.equal(surg.success, true);
    assert.equal(surg.updatedWounds[0].level, 2);
    assert.equal(surg.updatedWounds[0].surgicalScar, true);
});
