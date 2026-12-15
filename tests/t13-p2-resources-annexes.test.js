import test from 'node:test';
import assert from 'node:assert/strict';

import Resources from '../src/t13ne/modules/mechanics/t13ne-resources.js';
import {
    validatePatternSubAnnexes,
    evaluateRookIncarnaAutoRules
} from '../src/t13ne/modules/mechanics/T13AnnexRules.js';
import {
    executeFacetRuleEffect,
    FACET_RULE_EFFECT_HANDLERS
} from '../src/t13ne/modules/mechanics/FacetRuleEffects.js';

function createMockAccount(initial = {}) {
    const balances = { ...initial };
    return {
        getBalance(key) {
            return balances[key] || 0;
        },
        add(key, amt) {
            balances[key] = (balances[key] || 0) + amt;
        },
        spend(key, amt) {
            if ((balances[key] || 0) < amt) return false;
            balances[key] -= amt;
            return true;
        }
    };
}

test('Sway Cache enforces -2 access fee and Prof-OR-Score exclusivity', () => {
    const cache = Resources.createSwayCache('Wallet of Cash', 'Burden', 7);
    const profUse = Resources.useSwayCache(cache, 'proficiency');
    assert.equal(profUse.proficiency, 'Wallet of Cash');
    assert.equal(profUse.scoreBonus, 0);

    const scoreUse = Resources.useSwayCache(cache, 'score');
    assert.equal(scoreUse.proficiency, null);
    assert.equal(scoreUse.scoreBonus, 7);

    const spendOk = Resources.spendFromSwayCache(cache, 2);
    assert.equal(spendOk.success, true);
    assert.equal(spendOk.fee, 2);
    assert.equal(spendOk.remaining, 3);

    const spendFail = Resources.spendFromSwayCache(cache, 2);
    assert.equal(spendFail.success, false);
    assert.equal(spendFail.remaining, 3);
});

test('Resource Attacks deal 2x pips when suited and 1x pips when unsuited', () => {
    const attacker = { swayAccount: createMockAccount({ 'Sway:Burden': 10 }) };
    const target = { swayAccount: createMockAccount({ 'Sway:Burden': 20 }) };

    const res = Resources.resolveResourceAttack(attacker, target, {
        attackResource: 'Sway:Burden',
        targetResource: 'Sway:Burden',
        cost: 4,
        attackSuit: 'Clubs',
        cards: [
            { pips: 5, suit: 'Clubs' },
            { pips: 3, suit: 'Hearts' }
        ]
    });

    assert.equal(res.success, true);
    assert.equal(res.damage, 13);
    assert.equal(res.actualLoss, 13);
    assert.equal(res.remaining, 7);
    assert.equal(attacker.swayAccount.getBalance('Sway:Burden'), 6);
});

test('Incarna damage triggers unconscious + extra Mortal Wound at 0 and heals wounds', () => {
    const char = { swayAccount: createMockAccount({ 'Sway:Nature': 5 }) };
    const dmgRes = Resources.applyIncarnaDamage(char, 10);
    assert.equal(dmgRes.lost, 5);
    assert.equal(dmgRes.remaining, 0);
    assert.equal(dmgRes.unconscious, true);
    assert.equal(dmgRes.extraMortalWoundTriggered, true);

    char.swayAccount.add('Sway:Nature', 24);
    const wound = { severity: 'Mortal', healCost: 24 };
    const healRes = Resources.healWoundWithIncarna(char, wound, 24);
    assert.equal(healRes.success, true);
    assert.equal(healRes.completed, true);
    assert.equal(char.swayAccount.getBalance('Sway:Nature'), 0);
});

test('Replenishment converts Chi to Resource Sway on success and 1-for-1 fallback on failure', () => {
    const char = { swayAccount: createMockAccount({ Chi: 10, 'Sway:Nature': 6 }) };
    const ok = Resources.replenishResource(char, 'Sway:Nature', 3, { maxAmount: 13, rollTotal: 7 });
    assert.equal(ok.succeeded, true);
    assert.equal(ok.gained, 6);
    assert.equal(ok.currentAfter, 12);

    const fail = Resources.replenishResource(char, 'Sway:Nature', 1, { maxAmount: 13, rollTotal: 0 });
    assert.equal(fail.succeeded, false);
    assert.equal(fail.gained, 1);
    assert.equal(fail.currentAfter, 13);
});

test('Payment scheduler supports random gematria, regular, sequence, and early-payment skip', () => {
    assert.equal(Resources.shouldTriggerPayment({ type: 'random' }, { rollResult: 19 }).trigger, true);
    assert.equal(Resources.shouldTriggerPayment({ type: 'random' }, { rollResult: 12 }).trigger, false);
    assert.equal(Resources.shouldTriggerPayment({ type: 'regular', interval: 3 }, { step: 6 }).trigger, true);
    assert.equal(Resources.shouldTriggerPayment({ type: 'sequence', phases: [1, 5, 8] }, { phase: 5 }).trigger, true);
    const skipped = Resources.shouldTriggerPayment({ type: 'regular', interval: 1 }, { step: 1, earlyPaymentMade: true });
    assert.equal(skipped.trigger, false);
    assert.equal(skipped.skippedByEarlyPayment, true);
});

test('Optional resource rules: Survival Drain, Damage Spread, and Stagger', () => {
    const char = { swayAccount: createMockAccount({ 'Sway:Gossamer': 3 }) };
    const drain = Resources.applySurvivalDrain(char, 'Sway:Gossamer', 1);
    assert.equal(drain.drained, 1);
    assert.equal(drain.remaining, 2);

    const spreadSway = Resources.resolveDamageSpread(13, 8, { payInChi: false });
    assert.equal(spreadSway.spread, true);
    assert.equal(spreadSway.primaryLoss, 6);
    assert.equal(spreadSway.overflow, 2);
    assert.equal(spreadSway.secondaryCost, 4);

    const stagger = Resources.checkResourceStagger(5, 4);
    assert.equal(stagger.staggered, true);
    assert.equal(stagger.grtPenalty, 1);
});

test('T13AnnexRules: Pattern sub-annex counts/ratios and Rook Incarna auto-rules', () => {
    const pattern = validatePatternSubAnnexes(
        { type: 'Talent', minSubAnnexes: 2, maxSubAnnexes: 4 },
        [{ type: 'Skill', name: 'Sword' }, { type: 'Proficiency', name: 'Grip' }]
    );
    assert.equal(pattern.valid, true);
    assert.equal(pattern.counts.total, 2);
    assert.equal(pattern.ratios.lowerRankRatio, 1);

    const rook = evaluateRookIncarnaAutoRules({ incarna: 'Rook', boons: { Rook: { Boon: 13 } } });
    assert.equal(rook.active, true);
    assert.equal(rook.autoArmourBonus, 4);
    assert.equal(rook.autoStabilityBonus, 2);
    assert.equal(rook.immuneToDisplacement, true);
});

test('FacetRuleEffects: executable handlers for Facet and Descendant effects', () => {
    assert.equal(Object.keys(FACET_RULE_EFFECT_HANDLERS).length, 9);
    let state = {};
    state = executeFacetRuleEffect(state, { kind: 'facet:tangle', facet: 'Wyrd', value: 1 });
    state = executeFacetRuleEffect(state, { kind: 'facet:umbral', facet: 'Sin', value: 1 });
    state = executeFacetRuleEffect(state, { kind: 'facet:nimbed', facet: 'Awe', value: 1 });
    state = executeFacetRuleEffect(state, { kind: 'facet:edge', value: 2 });
    state = executeFacetRuleEffect(state, { kind: 'facet:glow', value: 1 });
    state = executeFacetRuleEffect(state, { kind: 'facet:sl', value: 1 });
    state = executeFacetRuleEffect(state, { kind: 'facet:fl', value: 1 });
    state = executeFacetRuleEffect(state, { kind: 'descendant:edge', value: 2 });
    state = executeFacetRuleEffect(state, { kind: 'descendant:glow', value: 3 });

    assert.equal(state.tangleCount, 1);
    assert.equal(state.umbralCount, 1);
    assert.equal(state.nimbedCount, 1);
    assert.equal(state.facetEdges, 2);
    assert.equal(state.facetGlows, 1);
    assert.equal(state.successLevel, 1);
    assert.equal(state.failureLevel, 1);
    assert.equal(state.descendantEdges, 2);
    assert.equal(state.descendantGlows, 3);
});
