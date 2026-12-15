import test from 'node:test';
import assert from 'node:assert/strict';

import {
    detectOrdealTricks,
    getUnlockedNarrativeTricks,
    resolveBuryTrick,
    resolveGeasLore
} from '../src/t13ne/modules/mechanics/T13CardPlayRules.js';
import narrativeTricks from '../src/t13ne/modules/systems/ordeals/t13ne-narrative-tricks.js';
import {
    HITCH_BANE_CAPS,
    clampHitchBane,
    calculateWoeExcess,
    reduceHitchBaneWithChi,
    mutateHitchGnarlState,
    calculateHitchCompensation
} from '../src/t13ne/modules/mechanics/HitchRules.js';

test('P3 Narrative Tricks: Two Pair -> Karmic Shift, Trump J-K shift, Run wildcard fix, Bury, Geas Lore', () => {
    // 1. Two Pair -> Karmic Shift
    const twoPairResult = detectOrdealTricks([
        { id: 'c1', suit: 'Hearts', pips: 4, name: '4' },
        { id: 'c2', suit: 'Spades', pips: 4, name: '4' },
        { id: 'c3', suit: 'Clubs', pips: 9, name: '9' },
        { id: 'c4', suit: 'Diamonds', pips: 9, name: '9' }
    ]);
    assert.equal(twoPairResult.hasTwoPair, true);
    assert.ok(twoPairResult.unlockedNarrativeTricks.includes('Karmic Shift'));

    const ntTwoPair = narrativeTricks.checkAvailableTricks([
        { id: 'c1', suit: 'Hearts', name: '4' },
        { id: 'c2', suit: 'Spades', name: '4' },
        { id: 'c3', suit: 'Clubs', name: '9' },
        { id: 'c4', suit: 'Diamonds', name: '9' }
    ], []);
    assert.ok(ntTwoPair.some(t => t.type === 'Two Pair' && t.narrativeTrickType === 'Karmic Shift'));

    // 2. Trump J-K shift (Jack 11 -> King 13, Queen 12 -> Ace 14)
    const trumpJK = detectOrdealTricks([
        { id: 'j1', suit: 'Hearts', pips: 11, name: 'Jack' },
        { id: 'k1', suit: 'Spades', pips: 13, name: 'King' }
    ], [], { trumpSuit: 'Hearts', allowTrumpShift: true });
    assert.ok(trumpJK.tricks.some(t => t.kind === 'RankSet' && t.rank === 13 && t.count === 2));

    // 3. Run wildcard fix (1 non-wild + 2 wildcards)
    const runWild = detectOrdealTricks([
        { id: 'r1', suit: 'Clubs', pips: 5, name: '5' }
    ], [
        { id: 'w1', suit: 'Wildcard', pips: 0, name: 'Joker' },
        { id: 'w2', suit: 'Wildcard', pips: 0, name: 'Joker' }
    ]);
    assert.ok(runWild.tricks.some(t => t.kind === 'Run' && t.count === 3));
    assert.equal(runWild.wildPoolTrickValid, true);

    // 4. Bury
    assert.deepEqual(getUnlockedNarrativeTricks(1, { cardCount: 1 }), ['Bury']);
    const bury = resolveBuryTrick([{ id: 'b1' }, { id: 'b2' }]);
    assert.equal(bury.trickType, 'Bury');
    assert.equal(bury.buriedCount, 2);

    // 5. Geas Lore
    const geas = resolveGeasLore(
        Array.from({ length: 6 }, (_, i) => ({ id: `g-${i}` })),
        { quest: 'Find the Crown', lore: 'Ancient Oath', doomedHitch: 'Oathbreaker' }
    );
    assert.equal(geas.trickType, 'Geas');
    assert.equal(geas.valid, true);
    assert.equal(geas.lore, 'Ancient Oath');
});

test('P3 Hitch Rules: Gnarl state mutation, Woe excess, Bane caps (40/82), Chi reduction, and compensations', () => {
    // Bane caps 40 / 82
    assert.equal(HITCH_BANE_CAPS.Standard, 40);
    assert.equal(HITCH_BANE_CAPS.Epic, 82);
    assert.equal(clampHitchBane(55), 40);
    assert.equal(clampHitchBane(99, { epic: true }), 82);

    // Woe excess prevBane - facetBoon
    assert.equal(calculateWoeExcess(18, 12), 6);
    assert.equal(calculateWoeExcess(10, 12), 0);

    // Chi Bane reduction
    const reduced = reduceHitchBaneWithChi(15, 7);
    assert.equal(reduced.remainingBane, 8);
    assert.equal(reduced.resolved, false);
    assert.equal(reduceHitchBaneWithChi(5, 10).resolved, true);

    // Gnarl state mutation helper
    let state = { tier: 'Quirk', gnarls: [] };
    state = mutateHitchGnarlState(state, { action: 'add', gnarl: 'Gnarl-A' });
    assert.equal(state.valid, true);
    state = mutateHitchGnarlState(state, { action: 'add', gnarl: 'Gnarl-B' });
    assert.equal(state.valid, false);
    state = mutateHitchGnarlState(state, { action: 'remove', gnarl: 'Gnarl-B' });
    assert.equal(state.valid, true);
    state = mutateHitchGnarlState(state, { action: 'clear' });
    assert.equal(state.gnarls.length, 0);

    // Bulmäs / Demon Twist / Færy Yarn / Force-of-Nature compensation
    assert.equal(calculateHitchCompensation({ charType: 'Bulmäs', tier: 'Flaw', marks: 3 }).chi, 3);
    assert.equal(calculateHitchCompensation({ charType: 'Demon Twist', tier: 'Flaw', marks: 2 }).twists, 2);
    assert.equal(calculateHitchCompensation({ charType: 'Færy Yarn', tier: 'Flaw', bane: 4 }).yarn, 4);
    assert.equal(calculateHitchCompensation({ charType: 'Force-of-Nature', tier: 'Woe', bane: 5 }).twists, 5);
});
