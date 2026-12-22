import test from 'node:test';
import assert from 'node:assert/strict';

import NightmareZoneEngine, {
    NIGHTMARE_ZONE_SPECS,
    getNightmareZoneDefinition,
    evaluateNightmareResleepLock,
    propagateParasomniaContagion
} from '../src/t13ne/modules/systems/ordeals/T13NightmareZones.js';

import PsychosocialSpaces, {
    CLIQUE_COLORS,
    CLIQUE_LINE_STYLES,
    calculateParasocialContactCaps,
    enforceParasocialCaps
} from '../src/t13ne/modules/systems/ordeals/t13ne-psychosocial-spaces.js';

import {
    PsychosocialStateMachine,
    evaluateSocialDispositionStress
} from '../src/t13ne/modules/systems/ordeals/T13PsychosocialStateMachine.js';

import {
    resolveSocialAction,
    evaluateSocialLevelResponse,
    resolveBystanderSocialAction,
    applyTopologicalPsychDefence
} from '../src/t13ne/modules/systems/ordeals/t13ne-social-ordeals.js';

import { T13Plot } from '../src/t13ne/modules/narrative/t13ne-plots.js';
import T13NE_Reasoning from '../src/t13ne/modules/ai/t13ne-reasoning.js';
import T13NarrativeGenerator from '../src/t13ne/modules/ai/T13NarrativeGenerator.js';
import AIService from '../src/t13ne/modules/ai/AIService.js';

test('Wave 6 - Nightmare Zones Levels 0..5, Level 4 re-sleep lock, and Level 5 Parasomnia contagion', () => {
    assert.equal(Object.keys(NIGHTMARE_ZONE_SPECS).length, 6);
    const l0 = getNightmareZoneDefinition(0);
    assert.equal(l0.type, 'Relieved');
    assert.equal(l0.totalStressGate, 0);

    const l4 = getNightmareZoneDefinition(4);
    assert.equal(l4.geometry, 'plane');
    assert.equal(l4.monsterFacetCap, 4);
    assert.equal(l4.psychEffectCards, 3);

    const lockedEarly = evaluateNightmareResleepLock(4, { minutesAwake: 10, emotionalEffectRecovered: true });
    assert.equal(lockedEarly.locked, true);
    assert.equal(lockedEarly.reentersNightmarePlane, true);

    const lockedUnrecovered = evaluateNightmareResleepLock(4, { minutesAwake: 25, emotionalEffectRecovered: false });
    assert.equal(lockedUnrecovered.locked, true);

    const unlocked = evaluateNightmareResleepLock(4, { minutesAwake: 20, emotionalEffectRecovered: true });
    assert.equal(unlocked.locked, false);

    const engine = new NightmareZoneEngine();
    const star = engine.createZone('star_1', 5);
    assert.equal(star.geometry, 'star');
    assert.equal(star.sleepwalking, true);
    assert.equal(star.psychEffectSeverity, 'Extreme');

    const monsterRes = engine.spawnMonster('star_1', { name: 'Stalker', facets: ['Fury', 'Shadow', 'Zeal', 'Trial', 'Extra'] });
    assert.equal(monsterRes.ok, true);
    assert.equal(monsterRes.monster.facets.length, 4);
    assert.equal(monsterRes.monster.canBeAltOrExterior, true);

    const sleeper = { id: 's1', stress: 3, nightmarePoints: 5 };
    const nearby = [{ id: 's2', nightmarePoints: 0 }, { id: 's3', nightmarePoints: 1 }];
    const contagion = propagateParasomniaContagion(sleeper, nearby, { permanentTransfer: true });
    assert.equal(contagion.disturbedCount, 2);
    assert.equal(contagion.stressRelieved, 2);
    assert.equal(sleeper.stress, 1);
    assert.equal(contagion.transferredPoints, 1);
    assert.equal(sleeper.nightmarePoints, 4);
});

test('Wave 6 - Social Disposition Stress wired into PsychosocialStateMachine', () => {
    const extSoc = evaluateSocialDispositionStress({ disposition: 'Extrovert' }, 'socializing', { ticksInNode: 2 });
    assert.equal(extSoc.stressDelta, -1);
    const extCon = evaluateSocialDispositionStress({ disposition: 'Extrovert' }, 'considering', { ticksInNode: 2 });
    assert.equal(extCon.stressDelta, 1);

    const intSoc = evaluateSocialDispositionStress({ disposition: 'Introvert' }, 'socializing', { ticksInNode: 2 });
    assert.equal(intSoc.stressDelta, 1);
    const intCon = evaluateSocialDispositionStress({ disposition: 'Introvert' }, 'considering', { ticksInNode: 2 });
    assert.equal(intCon.stressDelta, -1);

    const psm = new PsychosocialStateMachine();
    const space = PsychosocialSpaces.createHexagonalMap({ id: 'hex_test', name: 'Test' });
    psm.registerSpace(space);
    psm.characterBindings.set('c1', {
        homeSpaceId: space.id,
        currentSpaceId: space.id,
        currentNodeId: 'socializing',
        attachedBridges: [],
        history: [],
        momentum: 0,
        ticksInNode: 0
    });

    const tick1 = psm.applyStimulus('c1', { type: 'steady', disposition: 'Extrovert' });
    assert.equal(tick1.behavioralIntent.dispositionStressDelta, 0);
    const tick2 = psm.applyStimulus('c1', { type: 'steady', disposition: 'Extrovert' });
    assert.equal(tick2.behavioralIntent.dispositionStressDelta, -1);
});

test('Wave 6 - Private Geometry, Parasocial Caps, Clique Social Map, and Underworld Overlay', () => {
    const priv = PsychosocialSpaces.createPrivateGeometryMap(
        { id: 'hero', name: 'Hero', facets: ['Awe', 'Zeal', 'Virtue', 'Burden', 'Cunning'] },
        { compressedSubSpaces: ['vault'], hiddenSubSpaces: ['crypt'] }
    );
    assert.equal(priv.states.size, 5);
    assert.deepEqual(priv.compressedSubSpaces, ['vault']);
    assert.deepEqual(priv.hiddenSubSpaces, ['crypt']);

    const caps = calculateParasocialContactCaps(13);
    assert.equal(caps.Known, 13);

    const contacts = Array.from({ length: 15 }, (_, i) => ({ id: `k_${i}`, tier: 'Known' }));
    const enforced = enforceParasocialCaps({ dominionBoon: 13 }, contacts);
    assert.equal(enforced.excessDemotedCount, 2);
    assert.equal(enforced.demoted[0].newTier, 'Strangers');
    assert.equal(enforced.demoted[0].impressionRisk, -2);

    assert.equal(CLIQUE_COLORS.length, 4);
    assert.equal(CLIQUE_LINE_STYLES.length, 6);
    const clique = PsychosocialSpaces.createCliqueSocialMap(
        ['a', 'b'],
        { 'a->b': { level: 5, color: 'Blue', lineStyle: 'double' } },
        { overlaps: [{ members: ['a', 'b'], label: 'Shared Secret' }] }
    );
    assert.equal(clique.overlaps.length, 1);

    const underworld = PsychosocialSpaces.createUnderworldOverlay(
        [{ id: 't1', name: 'Dock', allies: ['t2'], glow: { color: 'Red' } }, { id: 't2', name: 'Pier' }],
        { masterAnnex: { id: 'annex_1', name: 'Master Annex' } }
    );
    assert.equal(underworld.masterAnnex.id, 'annex_1');
    assert.equal(underworld.edges.length, 1);
    assert.equal(underworld.glows.length, 1);
});

test('Wave 6 - Social Ordeal Levels, Bystander Actions, and Deterministic IDs', () => {
    const resp = evaluateSocialLevelResponse(-10);
    assert.equal(resp.type, 'Violent');

    const actor = { id: 'a1', reactions: {} };
    const target = { id: 't1', impressions: { a1: { current: 5, first: 5, history: [] } } };
    const res = resolveSocialAction(actor, target, { Impression_Gain: 2 }, { success: true });
    assert.equal(res.currentImpression, 7);
    assert.equal(res.levelResponse.type, 'Trusting');

    const bystanderRes = resolveBystanderSocialAction(actor, target, 'Cheer-on', { success: true });
    assert.equal(bystanderRes.bystanderAction, 'Cheer-on');

    const space = { nodes: [{ facet: 'Awe' }] };
    const def1 = applyTopologicalPsychDefence(actor, space, 'Displacement', { targetFacet: 'Awe' });
    const def2 = applyTopologicalPsychDefence(actor, space, 'Displacement', { targetFacet: 'Awe' });
    assert.notEqual(def1.portal.id, def2.portal.id);
    assert.ok(def1.portal.id.startsWith('portal_'));
});

test('Wave 6 - Plot Embodiments, Gain Distribution, and Live AI Coupling', async () => {
    const mockT13ne = { getModule: (name) => (name === 'Codex' ? { getData: async () => [] } : null) };
    T13Plot.prototype.save = async () => {};
    const plot = new T13Plot({
        Name: 'The Shattered Loom',
        Hooked_Characters: ['c1'],
        TensionLevel: 5,
        embodiments: [{ id: 'emb_1', name: 'Shadow' }]
    }, mockT13ne);
    assert.equal(plot.embodiments[0].isRevealedToCharacter, false);
    const rev = plot.revealEmbodiment('emb_1');
    assert.equal(rev.ok, true);
    assert.equal(plot.embodiments[0].isRevealedToCharacter, true);

    const dyn = plot.evaluateEmbodimentDynamics({ suspenseLevel: 1, tensionLevel: 5 });
    assert.equal(dyn.externalStandIn, true);
    assert.equal(dyn.projectedOnHiddenConfrontation, true);
    assert.equal(dyn.hiddenCollapsesToMonster, true);
    assert.deepEqual(dyn.collapseModes, ['Pushed', 'Pulled', 'External']);

    assert.equal(plot.distributePlotGain('c1', { yarn: 1 }).ok, true);
    assert.equal(plot.distributePlotGain('c2', { yarn: 1 }).ok, false);
    assert.equal(plot.distributePlotGain('c2', { yarn: 1 }, { sharedFromHookedId: 'c1' }).mode, 'shared');

    const psm = new PsychosocialStateMachine();
    const space = PsychosocialSpaces.createHexagonalMap({ id: 'hex_ai', name: 'AI' });
    psm.registerSpace(space);
    psm.characterBindings.set('c1', {
        homeSpaceId: space.id,
        currentSpaceId: space.id,
        currentNodeId: 'considering',
        attachedBridges: [],
        history: [],
        momentum: 0,
        ticksInNode: 0
    });

    const capturedPrompts = [];
    const origGenerate = AIService.generateText;
    AIService.generateText = async (prompt) => {
        capturedPrompts.push(prompt);
        return '{"score": 8, "ratchet": {"name": "R", "levels": []}}';
    };

    try {
        await T13NE_Reasoning.evaluateNarrative({ plotName: 'P', psychosocialStateMachine: psm, castIds: ['c1'] }, 'Test');
        await T13NE_Reasoning.suggestNextBeat({ plotName: 'P', psychosocialStateMachine: psm, castIds: ['c1'] });
        await T13NarrativeGenerator.generatePreparedDrama(plot, { psychosocialStateMachine: psm, castIds: ['c1'] });
        assert.equal(capturedPrompts.length, 3);
        for (const p of capturedPrompts) {
            assert.ok(p.includes('[LIVE CAST PSYCHOSOCIAL STATE]'));
            assert.ok(p.includes('c1:'));
        }
    } finally {
        AIService.generateText = origGenerate;
    }
});
