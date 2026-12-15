import test from 'node:test';
import assert from 'node:assert/strict';

import { T13Plot, PLOT_EMBODIMENTS } from '../src/t13ne/modules/narrative/t13ne-plots.js';
import T13LoreManager, {
    T13Lore,
    T13MacGuffin,
    T13Coupon,
    T13Device,
    calculateDistinctionLore,
    calculateReputationLore,
    calculateLegendLore
} from '../src/t13ne/modules/narrative/t13ne-lore.js';
import T13Tension from '../src/t13ne/modules/mechanics/t13ne-tension.js';
import {
    NARRATIVE_HAZARD_TIERS,
    getNarrativeHazardSpec,
    resolveNarrativeHazard,
    resolveDramaticChallenge,
    applyBreakTensionDrop,
    ensureDramaState
} from '../src/t13ne/modules/systems/T13SessionDramaCards.js';

test('P4 Lore: Distinction/Reputation/Legend formulas (11 + Scale + Pips) & MacGuffins/Coupons/Devices', () => {
    assert.equal(calculateDistinctionLore(3, 2), 16);
    assert.equal(calculateReputationLore(4, 1), 16);
    assert.equal(calculateLegendLore(5, 3), 19);
    assert.equal(T13LoreManager.calculateDistinctionLore(2, 0), 13);

    const lore = new T13Lore({ topic: 'Ancient Crown', category: 'Legend', scale: 4, pips: 2 });
    assert.equal(lore.loreScore, 17);

    const macguffin = T13LoreManager.createMacGuffin({ name: 'Heart of Glass', scale: 3, pips: 1 });
    assert.equal(macguffin.isClaimed, false);
    macguffin.claim('char-1');
    assert.equal(macguffin.isClaimed, true);
    assert.equal(macguffin.holderId, 'char-1');
    macguffin.release();
    assert.equal(macguffin.isClaimed, false);

    const coupon = T13LoreManager.createCoupon({ name: 'Royal Favor', boonValue: 3, usesRemaining: 2 });
    const r1 = coupon.redeem('char-1');
    assert.equal(r1.redeemed, true);
    assert.equal(r1.usesRemaining, 1);
    assert.equal(r1.boonValue, 3);
    coupon.redeem('char-2');
    const r3 = coupon.redeem('char-3');
    assert.equal(r3.redeemed, false);

    const device = T13LoreManager.createDevice({ name: 'Aether Compass', maxCharges: 2, charges: 1 });
    const act1 = device.activate();
    assert.equal(act1.activated, true);
    assert.equal(act1.charges, 0);
    const act2 = device.activate();
    assert.equal(act2.activated, false);
    assert.equal(device.recharge(2), 2);
});

test('P4 Tension: 3-tier Scene/Act/Plot hierarchy, Pull propagation, 1..6 normalization & Conflict FLs/Stress/Monster projection', () => {
    T13Tension.setPlotSuspense(0);
    T13Tension.setActSuspense(0);
    T13Tension.setSceneSuspense(0);

    const state = T13Tension.propagatePull('scene', 4);
    assert.equal(state.scene, 4);
    assert.equal(state.act, 2);
    assert.equal(state.plot, 1);
    assert.equal(state.effective, 4);
    assert.equal(state.normalized, 2);

    assert.equal(T13Tension.normalizeTensionLevel(0), 1);
    assert.equal(T13Tension.normalizeTensionLevel(6), 3);
    assert.equal(T13Tension.normalizeTensionLevel(11), 6);

    const proj = T13Tension.projectConflictMetrics(8, { baseFL: 2, baseStress: 1, baseMonster: 4 });
    assert.equal(proj.normalizedLevel, 4);
    assert.equal(proj.conflictFL, 6);
    assert.equal(proj.stressCap, 9);
    assert.equal(proj.monsterRating, 16);
    assert.equal(proj.hazardTier, 6);
});

test('P4 Plots: Conflict Total + 3 Annexes, 21 Embodiments, Descendant Yarn, Rogue Poll, Auto-Decay & Logues', () => {
    assert.equal(PLOT_EMBODIMENTS.length, 21);

    const mockT13ne = { getModule: (name) => (name === 'Codex' ? {} : null) };
    T13Plot.prototype.save = async () => {};
    const plot = new T13Plot({ Name: 'The Iron Pact', yarnPoints: 10, TensionLevel: 4 }, mockT13ne);
    plot.conflictBoons = { Wardens: 6, Syndicate: 4 };
    plot.setConflictAnnex('escalation', 2);
    plot.setConflictAnnex('stakes', 3);
    plot.setConflictAnnex('fallout', 1);

    const conflictTotal = plot.getConflictTotal();
    assert.equal(conflictTotal.sideSum, 10);
    assert.equal(conflictTotal.annexSum, 6);
    assert.equal(conflictTotal.total, 16);

    const emb = plot.attachEmbodiment('Catalyst', 'npc-1');
    assert.equal(emb.type, 'Catalyst');
    assert.equal(plot.getEmbodiments().length, 1);

    const ledger = plot.accountDescendantYarn('sub-1', 4);
    assert.equal(ledger.plotYarn, 6);
    assert.equal(ledger.descendants['sub-1'], 4);
    assert.equal(ledger.totalAllocated, 4);

    const poll = plot.runRoguePoll([
        { bidderId: 'p1', amount: 2, option: 'Betray' },
        { bidderId: 'p2', amount: 5, option: 'Bargain' }
    ]);
    assert.equal(poll.winner, 'p2');
    assert.equal(poll.winningBid, 5);
    assert.equal(poll.option, 'Bargain');

    const decay = plot.applyAutoDecay(2, 2);
    assert.equal(decay.tensionLevel, 0);
    assert.equal(decay.decayedBy, 4);
    assert.equal(decay.isDormant, true);

    plot.recordLogue('Prologue', 'The pact was sealed in ash.');
    plot.recordLogue('Epilogue', 'The ash cooled.');
    assert.equal(plot.getLogues().length, 2);
    assert.equal(plot.getLogues('Prologue').length, 1);
});

test('P4 SessionDramaCards: Dramatic Challenges, 9-tier Narrative Hazards & Break Tension drop', () => {
    assert.equal(NARRATIVE_HAZARD_TIERS.length, 9);
    assert.equal(getNarrativeHazardSpec(9).tier, 9);
    assert.equal(getNarrativeHazardSpec(99).tier, 9);

    const state = {};
    const drama = ensureDramaState(state);
    drama.tensionLevel = 6;

    const hazardFail = resolveNarrativeHazard(state, { tier: 5, rollTotal: 10, characterId: 'c1' });
    assert.equal(hazardFail.success, false);
    assert.equal(hazardFail.stressApplied, 3);

    const challengeWin = resolveDramaticChallenge(state, { challengeType: 'Infiltration', hazardTier: 3, rollTotal: 9, boonBonus: 3 });
    assert.equal(challengeWin.success, true);
    assert.equal(challengeWin.total, 12);
    assert.equal(challengeWin.margin, 1);

    const drop = applyBreakTensionDrop(state, { breakType: 'Major' });
    assert.equal(drop.previousTension, 6);
    assert.equal(drop.tensionLevel, 3);
    assert.equal(drop.droppedBy, 3);
});
