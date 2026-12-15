import test from 'node:test';
import assert from 'node:assert/strict';

import {
    POIS_MODES,
    ROUND_STAGE_FLOW_MODES,
    isValidPOISMode,
    isValidRoundStageFlowMode,
    createAnnexRTTracker,
    advanceAnnexRT,
    getAnnexRT,
    resetAnnexRT
} from '../src/t13ne/modules/systems/ordeals/t13ne-ordeal-rules.js';

import {
    BID_CURRENCIES,
    canBidPOIS,
    resolveSnapFailure,
    SnapfireRound
} from '../src/t13ne/modules/systems/ordeals/t13ne-snapfire.js';

import { YarnTanglingRound } from '../src/t13ne/modules/systems/ordeals/t13ne-yarntangling.js';

test('t13ne-ordeal-rules: 6 POIS modes and 4 Round-Stage flow modes', () => {
    assert.equal(POIS_MODES.length, 6);
    assert.ok(isValidPOISMode('Ordeal Pool'));
    assert.ok(isValidPOISMode('Sweeping spotlight'));
    assert.equal(isValidPOISMode('Invalid Mode'), false);

    assert.equal(ROUND_STAGE_FLOW_MODES.length, 4);
    assert.ok(isValidRoundStageFlowMode('Sequential'));
    assert.ok(isValidRoundStageFlowMode('Freeform'));
    assert.equal(isValidRoundStageFlowMode('Bogus'), false);
});

test('t13ne-ordeal-rules: per-Annex RT tracking helpers', () => {
    const tracker = createAnnexRTTracker();
    assert.equal(getAnnexRT(tracker, 'annex-a'), 0);
    assert.equal(advanceAnnexRT(tracker, 'annex-a', 2), 2);
    assert.equal(advanceAnnexRT(tracker, 'annex-b', 1), 1);
    assert.equal(getAnnexRT(tracker, 'annex-a'), 2);
    resetAnnexRT(tracker, 'annex-a');
    assert.equal(getAnnexRT(tracker, 'annex-a'), 0);
    assert.equal(getAnnexRT(tracker, 'annex-b'), 1);
    resetAnnexRT(tracker);
    assert.equal(getAnnexRT(tracker, 'annex-b'), 0);
});

test('t13ne-snapfire: canonical T13Boons.getBoonReduced, 4 bid currencies, Suit tie-breaking, per-Phase flip, executable Snap-Failure', () => {
    assert.deepEqual(BID_CURRENCIES, ['Sway', 'Chi', 'Yarn', 'Twists']);

    const pois = canBidPOIS(
        { id: 'c1', name: 'Alice' },
        { poisMode: 'Pay Sway', isFlowing: true, snapfireCard: { pips: 8 }, availableSway: 10, ruleSettings: { alternateOrdeals: true } }
    );
    assert.equal(pois.eligible, true);
    assert.ok(pois.blindCost >= 1);

    const round = new SnapfireRound(1, 'Deadly');
    const card1 = round.flipPhaseCard({ name: '7 of Hearts', pips: 7, suit: 'Hearts' });
    assert.equal(card1.pips, 7);
    assert.equal(round.phaseIndex, 1);

    const alice = { id: 'a', name: 'Alice', suit: 'Hearts' };
    const bob = { id: 'b', name: 'Bob', suit: 'Spades' };

    const b1 = round.placeBid(alice, 5, 'Chi', { poisMode: 'Yarn-Teller Directed', ruleSettings: { alternateOrdeals: true } }, 'Hearts');
    const b2 = round.placeBid(bob, 5, 'Yarn', { poisMode: 'Yarn-Teller Directed', ruleSettings: { alternateOrdeals: true } }, 'Spades');
    assert.equal(b1.accepted, true);
    assert.equal(b2.accepted, true);

    const winner = round.resolveBidding();
    assert.equal(winner.character.id, 'b'); // Spades beats Hearts on tie

    const fail = resolveSnapFailure(alice, card1, 'Test Failure', { consequenceType: 'UnsoakableWound', ruleSettings: { alternateOrdeals: true } });
    assert.equal(typeof fail.execute, 'function');
    const execResult = fail.execute(round);
    assert.equal(execResult.applied, true);
    assert.ok(round.droppedOut.has('a'));
});

test('t13ne-yarntangling: Discard-pile draw, 1-Yarn blind bet, Bust full-Ordeal elimination, Knock-Out backlash', () => {
    const round = new YarnTanglingRound(1, 'Paradoxical');
    const alice = { id: 'a', name: 'Alice' };
    const bob = { id: 'b', name: 'Bob' };

    assert.equal(round.placeBlindBet(alice, 0).accepted, false);
    assert.equal(round.placeBlindBet(alice, 1).accepted, true);
    assert.equal(round.blindBets.get('a'), 1);

    const c1 = { name: '5 of Clubs', pips: 5, suit: 'Clubs' };
    round.pools.set('a', [c1]);
    round.discardCard(alice, c1);
    assert.equal(round.pools.get('a').length, 0);

    const drawn = round.drawCard(bob, true);
    assert.equal(drawn.name, '5 of Clubs');
    assert.equal(round.pools.get('b').length, 1);

    // Knock-Out backlash: challenger has weaker pool than defender
    round.pools.set('a', [{ pips: 2, suit: 'Diamonds' }]);
    round.pools.set('b', [{ pips: 9, suit: 'Spades' }, { pips: 8, suit: 'Spades' }]);
    const ko = round.attemptKnockOut(alice, bob);
    assert.equal(ko.success, false);
    assert.equal(ko.backlash, true);
    assert.ok(round.knockedOut.has('a'));

    // Bust full-Ordeal elimination (32+ pips)
    const carol = { id: 'c', name: 'Carol' };
    const dave = { id: 'd', name: 'Dave' };
    round.pools.set('c', [{ pips: 20, suit: 'Hearts' }, { pips: 15, suit: 'Clubs' }]);
    round.pools.set('d', [{ pips: 5, suit: 'Spades' }]);
    const bust = round.attemptKnockOut(carol, dave);
    assert.equal(bust.bust, true);
    assert.equal(bust.eliminatedFromOrdeal, true);
    assert.ok(round.eliminatedFromOrdeal.has('c'));
});
