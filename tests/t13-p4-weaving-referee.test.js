import test from 'node:test';
import assert from 'node:assert/strict';

import NarrativeWeaving, { LOOM_RULES, HOOK_POOL, REVELATION_POOL } from '../src/t13ne/modules/narrative/t13ne-narrative-weaving.js';
import T13YarnTeller, { FACET_NARRATION_TECHNIQUES } from '../src/t13ne/modules/narrative/t13ne-yarntelling.js';
import Referee from '../src/t13ne/modules/systems/t13ne-referee.js';
import {
    GAME_AXES,
    PLAYER_PLAY_TYPES,
    tagPlayerPlayTypes,
    createSessionZeroWizard,
    resolveEmbeddedFacetConflicts,
    normalizeGameAxes,
    enforceGameAxis
} from '../src/t13ne/modules/systems/T13PlayerPlayTypes.js';

test('NarrativeWeaving: 13 Rules of the Loom and 52-card Hook/Revelation pools', () => {
    assert.equal(LOOM_RULES.length, 13);
    assert.equal(NarrativeWeaving.getLoomRules().length, 13);
    assert.equal(NarrativeWeaving.getLoomRule(1).number, 1);

    assert.equal(HOOK_POOL.length, 52);
    assert.equal(REVELATION_POOL.length, 52);

    const hook = NarrativeWeaving.drawHookFromPool(0);
    assert.equal(hook.card, 'Ace of Spades');
    const rev = NarrativeWeaving.drawRevelationFromPool({ suit: 'Hearts', rank: 'Queen' });
    assert.equal(rev.card, 'Queen of Hearts');
});

test('NarrativeWeaving: multi-side braiding and Weft Recoiling/Picking', () => {
    const braided = NarrativeWeaving.braidSides([
        { id: 'heroes', name: 'Heroes', scenes: [{ Type: 'Warp', Index: 1 }, { Type: 'Weft', Index: 1 }] },
        { id: 'rivals', name: 'Rivals', scenes: [{ Type: 'Warp', Index: 1 }, { Type: 'Weft', Index: 1 }] }
    ]);
    assert.equal(braided.braidedScenes.length, 4);
    assert.ok(braided.crossovers.length >= 1);

    const loom = {
        Type: 'Loom',
        Scenes: [
            { Type: 'Warp', Index: 1 },
            { Type: 'Weft', Index: 1 },
            { Type: 'Weft', Index: 2 }
        ]
    };
    const recoiled = NarrativeWeaving.recoilWeft(loom, 1, 'Fix Warp 1');
    assert.equal(recoiled.recoiled, true);
    assert.equal(recoiled.recoilCount, 1);

    const picked = NarrativeWeaving.pickWeft(loom, 2);
    assert.equal(picked.picked, true);
    assert.equal(loom.Scenes[1].picked, false);
});

test('YarnTeller: 24 Facet Narration Techniques and real Yarn deduction', async () => {
    assert.equal(FACET_NARRATION_TECHNIQUES.length, 24);
    const char = { name: 'Lyra', yarn: 5 };
    const yt = new T13YarnTeller(char, 'The Pantser');
    yt.narrate = async (ctx) => `Narrated: ${ctx.action || ctx.type}`;

    const tech = yt.applyFacetTechnique('Foreshadowing', 'A cracked compass.');
    assert.equal(tech.technique, 'Foreshadowing');

    await yt.seizeSpotlight('Leap across the chasm');
    assert.equal(char.yarn, 4);

    const bet = yt.makeBet('The bridge holds', 2);
    assert.equal(char.yarn, 2);
    bet.resolve(true);
    assert.equal(char.yarn, 4);

    const scene = { Type: 'Warp', Spread: { cards: [] } };
    await yt.sceneBend(scene, { name: 'The Tower' }, 'Significator', 1);
    assert.equal(char.yarn, 3);
    assert.equal(scene.bent, true);

    await yt.collaborate('YesAnd', 'the rope catches');
    assert.equal(char.yarn, 4);

    const targetChar = { name: 'Kael', yarn: 1 };
    const targetYt = new T13YarnTeller(targetChar);
    await yt.collaborate('NoBut', 'the ledge crumbles', targetYt);
    assert.equal(char.yarn, 3);
    assert.equal(targetChar.yarn, 2);

    await assert.rejects(() => yt.seizeSpotlight('Too expensive', 10), /Insufficient Yarn/);
});

test('Referee: mid-Ordeal rule-change guard and Multi-Plot Adjudicator', () => {
    Referee.beginOrdeal('ordeal-1');
    assert.equal(Referee.isOrdealActive(), true);
    const blocked = Referee.proposeRuleChange('maxYarn', 10);
    assert.equal(blocked.allowed, false);

    Referee.endOrdeal('ordeal-1');
    assert.equal(Referee.isOrdealActive(), false);
    const allowed = Referee.proposeRuleChange('maxYarn', 10);
    assert.equal(allowed.allowed, true);

    const adj = Referee.adjudicatePlots([
        { Name: 'Side Quest', Rank: 'Scene', urgency: 1, Location: 'Tavern' },
        { Name: 'Main Arc', Rank: 'Arc', urgency: 5, Location: 'Tavern' }
    ]);
    assert.equal(adj.activePlot.Name, 'Main Arc');
    assert.equal(adj.conflicts.length, 1);
    assert.equal(adj.conflicts[0].type, 'LocationContention');
});

test('PlayerPlayTypes: 29 Play Types, Session Zero wizard, Facet Conflicts, and 4 gameAxes', () => {
    assert.equal(PLAYER_PLAY_TYPES.length, 29);
    const player = { name: 'Alex' };
    tagPlayerPlayTypes(player, ['Actor', 'Tactician']);
    assert.deepEqual(player.playTypes, ['Actor', 'Tactician']);
    assert.ok(player.playTypeTags.includes('roleplay'));

    const wizard = createSessionZeroWizard('Lyra');
    assert.equal(wizard.getCurrentStage(), 'childhood');
    wizard.advanceStage('Orphaned in the docks');
    wizard.advanceStage('Apprenticed to a cartographer');
    wizard.advanceStage('Survived the Great Gale');
    wizard.advanceStage('Became a free navigator');
    assert.equal(wizard.isComplete(), true);
    const profile = wizard.finalize();
    assert.equal(profile.lifepath.childhood, 'Orphaned in the docks');

    const conflictRes = resolveEmbeddedFacetConflicts([
        { name: 'Merciful', axis: 'narrative', polarity: 1 },
        { name: 'Ruthless', axis: 'narrative', polarity: -1 },
        { name: 'Inventive', axis: 'creative', polarity: 1 }
    ]);
    assert.equal(conflictRes.conflicts.length, 1);
    assert.equal(conflictRes.resolution, 'RequiresSynthesis');

    assert.deepEqual(GAME_AXES, ['narrative', 'simulationist', 'tactical', 'creative']);
    const norm = normalizeGameAxes({ narrative: 2, tactical: 2 });
    assert.equal(norm.narrative, 0.5);
    assert.equal(norm.tactical, 0.5);

    assert.equal(enforceGameAxis('narrative', { yarnSpent: 1 }).valid, true);
    assert.equal(enforceGameAxis('simulationist', { plausible: false }).valid, false);
    assert.equal(enforceGameAxis('tactical', { positioning: true }).modifier, 1);
    assert.equal(enforceGameAxis('creative', { novelApproach: true }).modifier, 2);
});
