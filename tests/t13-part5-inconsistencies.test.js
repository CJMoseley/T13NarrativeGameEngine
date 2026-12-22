import test from 'node:test';
import assert from 'node:assert/strict';

import T13Reasoning, { TAPESTRY_PROFILES } from '../src/t13ne/modules/ai/t13ne-reasoning.js';
import AIService from '../src/t13ne/modules/ai/AIService.js';
import { NPCController, CharacterTraitProjector } from '../src/t13ne/modules/characters/t13ne-npc.js';
import {
    parseSuggestedFacets,
    resolveSocialAction,
    applyTopologicalPsychDefence
} from '../src/t13ne/modules/systems/ordeals/t13ne-social-ordeals.js';
import {
    PsychosocialStateMachine,
    calculatePsychosocialMoveDifficulty
} from '../src/t13ne/modules/systems/ordeals/T13PsychosocialStateMachine.js';
import T13Stress from '../src/t13ne/modules/mechanics/t13ne-stress.js';
import T13Boons from '../src/t13ne/modules/mechanics/t13ne-boon.js';
import { resolveCooperativeValueTest } from '../src/t13ne/modules/mechanics/T13TestRules.js';
import { CrowdHordeEntity } from '../src/t13ne/modules/narrative/t13ne-pacts.js';
import T13Tension from '../src/t13ne/modules/mechanics/t13ne-tension.js';
import { T13Plot } from '../src/t13ne/modules/narrative/t13ne-plots.js';
import { TaoSwayManager } from '../src/t13ne/modules/mechanics/t13ne-sway.js';
import { MutableTapestryGraph } from '../src/t13ne/modules/world/T13Tapestry.js';
import {
    calculateOrdealDrawAllowance,
    resolveHybridCardDiceTest
} from '../src/t13ne/modules/mechanics/t13ne-tests.js';
import T13Session from '../src/t13ne/modules/systems/T13Session.js';
import { registerStage2Commands } from '../src/t13ne/modules/systems/T13SessionRules.js';

test('Part 5 §7: T13NE_Reasoning interpolates proposedEvent, resolves 4-tier Tapestry weights, and paces Weft vs Warp', async () => {
    assert.ok(TAPESTRY_PROFILES.Comedy);
    const comedyWeights = T13Reasoning.resolveRuleWeights('Comedy', ['Glorious']);
    const comedic = comedyWeights.find(r => r.key === 'Comedic');
    const glorious = comedyWeights.find(r => r.key === 'Glorious');
    assert.equal(comedic.weight, 5.0);
    assert.equal(glorious.weight, 5.0);

    let capturedPrompt = '';
    const origGenerate = AIService.generateText;
    AIService.generateText = async (p) => {
        capturedPrompt = p;
        return '{"primaryRule":"The Glorious Loom","conflicts":[],"score":9,"feedback":"ok"}';
    };
    try {
        const res = await T13Reasoning.evaluateNarrative({ plotName: 'Test', tensionLevel: 4, genre: 'Action' }, 'Hero leaps across the chasm');
        assert.equal(res.score, 9);
        assert.ok(capturedPrompt.includes('Hero leaps across the chasm'));
        assert.ok(capturedPrompt.includes('The Glorious Loom (Tier 1'));

        await T13Reasoning.suggestNextBeat({ plotName: 'Test', tensionLevel: 9, previousBeat: 'Warp' });
        assert.ok(capturedPrompt.includes('Weft'));
    } finally {
        AIService.generateText = origGenerate;
    }
});

test('Part 5 §11 & §13: NPCController._getIChingAdvice does not crash and CharacterTraitProjector memoizes 3 tiers', async () => {
    const char = {
        id: 'npc-1',
        name: 'Vael',
        persona: 'Scholar',
        archetype: 'Sage',
        iching: [1, 2],
        behaviorBiases: { biases: { caution: 0.8 } },
        impressions: { hero: { current: 3, first: 3 } }
    };
    const projector = new CharacterTraitProjector(char);
    const minPrompt = projector.projectPrompt('minimal');
    const stdPrompt = projector.projectPrompt('standard');
    const refPrompt = projector.projectPrompt('referee');
    assert.ok(minPrompt.includes('Voice/Mask:'));
    assert.ok(stdPrompt.includes('Lockdown Posture:'));
    assert.ok(refPrompt.includes('FULL ENGINE PROJECTION:'));
    assert.equal(projector.projectPrompt('standard'), stdPrompt);

    const npc = new NPCController(char);
    const advice = await npc._getIChingAdvice();
    assert.ok(advice);
    assert.equal(advice.behaviorBiases.caution, 0.8);

    const profile = await npc.getAIProfile({ interlocutor: { id: 'hero', name: 'Hero' } });
    assert.equal(profile.interlocutorImpression.current, 3);
    assert.ok(profile.promptProjection.includes('Vael'));
});

test('Part 5 §12 & §13: Social Ordeals facet parsing, dual Impression/Reaction, topological defences & Psychosocial difficulty/momentum', () => {
    assert.deepEqual(parseSuggestedFacets('Awe, Dominion, Enigma'), ['Awe', 'Dominion', 'Enigma']);

    const actor = { id: 'a1', name: 'Actor' };
    const target = { id: 't1', name: 'Target' };
    const actionDef = { Suggested_Facets: 'Craft, Dominion', Impression: '+2', Reaction: '+1' };

    for (let i = 0; i < 3; i++) {
        resolveSocialAction(actor, target, actionDef, { success: true });
    }
    assert.equal(target.impressions.a1.current, 6);
    assert.equal(target.impressions.a1.first, 6);
    assert.equal(actor.reactions.t1, 3);

    const space = { nodes: [{ facet: 'Awe' }] };
    const defRes = applyTopologicalPsychDefence(target, space, 'Denial', { targetFacet: 'Awe' });
    assert.equal(defRes.mutated, true);
    assert.equal(space.nodes[0].hasDenialVeil, true);

    assert.equal(calculatePsychosocialMoveDifficulty('Border Crossing', 'Assisted', { draw: 4 }, { zealDraw: 1 }), 3);
    assert.equal(calculatePsychosocialMoveDifficulty('Space Traversal', 'Opposed', { boon: 13 }, { incarnaBoon: 13 }), 79);

    const sm = new PsychosocialStateMachine();
    const mockSpace = {
        id: 'sp-1',
        name: 'Mindscape',
        defaultNodeId: 'n1',
        states: new Map([
            ['n1', { name: 'Calm', behavioralBias: { dialogueTone: 'steady' } }],
            ['n2', { name: 'Alert', behavioralBias: { dialogueTone: 'tense' } }]
        ]),
        getAdjacentNodes: (id) => (id === 'n1' ? ['n2'] : ['n1']),
        moveToState: () => {}
    };
    sm.registerSpace(mockSpace);
    sm.placeCharacter('c1', 'sp-1', 'n1');
    sm.placeCharacter('c2', 'sp-1', 'n1');

    const res = sm.applyStimulus('c1', { type: 'pull', targetNodeId: 'n2', intensity: 1 });
    assert.equal(res.moved, true);
    assert.equal(res.momentum, 1);
    const resist = sm.applyStimulus('c1', { type: 'push', direction: 'push', intensity: 0.5 });
    assert.equal(resist.resistedByMomentum, true);
});

test('Part 5 §11: T13Stress.rollShock uses actual Boon Die & supports Twist-Chi / Unconsciousness relief', async () => {
    const char = {
        id: 's1',
        name: 'Stressed',
        sway: { Chi: 3 },
        stressState: {
            'Facet:Awe': { stress: 5, strains: 0, shocks: 2, boon: 20, diceStr: '1d10', maxStress: 10, stressStrainLimit: 2 }
        }
    };
    assert.equal(T13Stress.isShockLocked(char), true);
    const chiRel = T13Stress.relieveShockWithTwistChi(char, 'Facet:Awe', 1, 1);
    assert.equal(chiRel.ok, true);
    assert.equal(char.sway.Chi, 2);
    assert.equal(char.stressState['Facet:Awe'].shocks, 1);

    const uncRel = T13Stress.relieveShockViaUnconsciousness(char, 'Facet:Awe', { styleReserveCardsDiscarded: 1 });
    assert.equal(uncRel.ok, true);
    assert.equal(uncRel.mitigatedByStyleReserve, true);
    assert.equal(T13Stress.isShockLocked(char), false);
});

test('Part 5 §9 & §10: Cooperative Values, resolveValueTest & CrowdHordeEntity', () => {
    assert.equal(T13Boons.combineCooperativeValues([13, 13], { mode: 'adhoc' }), 21);
    const adhocCapped = T13Boons.combineCooperativeValues([{ boon: 13, count: 100 }], { mode: 'adhoc' });
    const hordeCapped = T13Boons.combineCooperativeValues([{ boon: 13, count: 100 }], { mode: 'horde' });
    assert.ok(hordeCapped > adhocCapped);

    const vt = resolveCooperativeValueTest({ actorBoon: 13, helpers: [13], targetBoon: 18, rollD100: 10 });
    assert.equal(vt.finalActorBoon, 21);
    assert.equal(vt.success, true);

    const vtFail = resolveCooperativeValueTest({ actorBoon: 10, targetBoon: 20, rollD100: 99, actorSuit: 'Hearts', targetSuit: 'Spades' });
    assert.equal(vtFail.success, false);
    assert.ok(vtFail.failureLevel >= 2);

    const horde = new CrowdHordeEntity('h1', 'Mob', [{ facetBoons: { Dominion: 13 }, count: 20 }]);
    assert.ok(horde.getPooledFacetBoon('Dominion') >= 21);
    horde.grow(['c1', 'c2']);
    assert.equal(horde.getMultiTargetBonus(), 2);
    assert.equal(horde.getPerceptionBonus(), 1);
    horde.sufferSplitOrAttack(2);
    assert.equal(horde.isScattered, true);
});

test('Part 5 §8: Hierarchical 2-delta Tension pull, multi-slot Embodiments & reducedBoonTotal', async () => {
    const plot = { tensionLevel: 2 };
    const act = { tensionLevel: 2, parentPlot: plot };
    const scene = { tensionLevel: 6, parentPlot: act };
    T13Tension.propagatePlotPull(scene);
    assert.equal(act.tensionLevel, 3);
    assert.equal(plot.tensionLevel, 2);

    T13Plot.prototype.save = async () => {};
    const p = new T13Plot({ Name: 'Dual', TensionLevel: 5 }, { getModule: (n) => (n === 'Codex' ? {} : null) });
    p.attachEmbodiment({ entityId: 'npc-1', side: 'Dominant', mode: 'Pulled', anchorType: 'Persona' });
    p.attachEmbodiment({ entityId: 'npc-1', side: 'Internal', mode: 'Hidden', anchorType: 'Hitch' });
    assert.equal(p.getEmbodiments().length, 2);

    p.conflictBoons = { Dominant: 13, Pressed: 13 };
    const tot = p.getConflictTotal();
    assert.equal(tot.reducedBoonTotal, 20);

    const yarnRes = p.decayYarn(5);
    assert.equal(yarnRes.wentRogue, true);
});

test('Part 5 §10 & §12: TaoSwayManager, MutableTapestryGraph, 0-Proficiency Ordeal & Session commands', () => {
    const sway = new TaoSwayManager(4, 1);
    assert.equal(sway.payBlind(3, 'yang'), true);
    assert.equal(sway.yangSway, 0);
    assert.equal(sway.yinSway, 0);

    const graph = new MutableTapestryGraph({ Awe: 'Woe' });
    graph.reconfigureAntiFacet('Awe', 'Sin');
    assert.equal(graph.facetGraph.Awe, 'Sin');
    const char = { hexagram: { lines: [0, 0, 0, 0, 0, 0], primary: 0 } };
    assert.equal(graph.triggerChangingLine(char, 0), 1);

    const drawInfo = calculateOrdealDrawAllowance({}, { proficiencies: [], score: 25, currentPool: [1, 2] });
    assert.equal(drawInfo.isZeroProficiencyGated, true);
    assert.equal(drawInfo.allowedDraws, 2);

    const hybrid = resolveHybridCardDiceTest({
        drawnCards: [{ pips: 5 }],
        proficiencyDiceCount: 1,
        strainDiceCount: 1,
        extraChiSpent: 1,
        rngFn: () => 1
    });
    assert.equal(hybrid.strainHazards, 1);
    assert.equal(hybrid.totalScore, 8);

    const session = new T13Session({ seed: 42 });
    registerStage2Commands(session);
    session.dispatch({
        id: 'c0',
        sessionId: session.sessionId,
        actorId: 'system',
        actorRole: 'system',
        type: 'Session:Join',
        payload: { actorId: 'ref-1', role: 'referee', name: 'Referee' }
    });
    const tv = session.dispatch({
        id: 'c1',
        sessionId: session.sessionId,
        actorId: 'ref-1',
        actorRole: 'referee',
        type: 'Test:Value',
        payload: { actorBoon: 13, helpers: [13], targetBoon: 18 }
    });
    assert.equal(tv.ok, true);
    assert.equal(tv.result.finalActorBoon, 21);
});
