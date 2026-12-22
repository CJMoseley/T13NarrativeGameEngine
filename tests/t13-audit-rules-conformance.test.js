import test from 'node:test';
import assert from 'node:assert/strict';

import T13Boons from '../src/t13ne/modules/mechanics/t13ne-boon.js';
import {
    resolveValueTest,
    resolveCooperativeValueTest,
    numerologyCrunch
} from '../src/t13ne/modules/mechanics/T13TestRules.js';
import { TaoSwayManager } from '../src/t13ne/modules/mechanics/t13ne-sway.js';
import {
    MAX_OBSTACLE_DIFFICULTY_CARDS,
    ROUND_STAGE_RELATIONSHIP_MODES,
    POIS_MODES,
    resolveRoundStageProgression,
    resolvePOISInitiative,
    resolveObstacleAction
} from '../src/t13ne/modules/systems/ordeals/t13ne-ordeal-rules.js';
import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import { summonWoundForStakes } from '../src/t13ne/modules/systems/T13SessionRules.js';
import { getMaxSoakLevels } from '../src/t13ne/modules/systems/ordeals/t13ne-stakes.js';
import { resolveSoakLayers } from '../src/t13ne/modules/mechanics/t13ne-wounds.js';
import {
    MAX_TWISTS_PER_FUEL_SOURCE,
    convertTwistOverflowToSway,
    tapNightmareFuelSources
} from '../src/t13ne/modules/mechanics/T13Twists.js';
import T13YarnTeller from '../src/t13ne/modules/narrative/t13ne-yarntelling.js';
import { createT13Pact } from '../src/t13ne/modules/mechanics/T13PactSocialAges.js';
import {
    T13Plot,
    calculatePlotLocationYarn,
    calculatePlotDescendantYarn,
    calculatePlotPactYarn
} from '../src/t13ne/modules/narrative/t13ne-plots.js';
import {
    calculateLoreHitchBoon,
    validateLoreTier,
    buildLoreFromRevelationCards
} from '../src/t13ne/modules/narrative/t13ne-lore.js';
import {
    ANNEX_BASE_CHI,
    evaluateAnnexTangle
} from '../src/t13ne/modules/mechanics/T13AnnexRules.js';
import { FACET_CATALOG } from '../src/t13ne/modules/mechanics/T13TestRules.js';
import T13NE from '../src/t13ne/T13NE.js';
import { CodexLibrary } from '../src/t13ne/modules/codex/CodexLibrary.js';

test('Part A: Boons Super-Value, Difficulty->Super-Value (13->1087), strict Value Tests & Tao->Chi', () => {
    assert.equal(T13Boons.getBoonSuperValue(1), 5);
    assert.equal(T13Boons.getBoonSuperValue(13), 1087);
    assert.equal(T13Boons.getBoonSuperValue(40), 79441);

    // Difficulty 13 -> Super-Value 1087 (Test-Value.md:5)
    assert.equal(resolveValueTest({ actorValue: 1088, difficulty: 13 }).success, true);
    assert.equal(resolveValueTest({ actorValue: 1000, difficulty: 13 }).success, false);

    // Direct Value Test: tie fails, no invented distance-ratio SL/FLs
    const tie = resolveValueTest({ actorValue: 66, opponentValue: 66 });
    assert.equal(tie.isTie, true);
    assert.equal(tie.success, false);
    assert.equal(tie.successLevels, 0);
    assert.equal(tie.failureLevels, 0);

    // Percentage Value Test worked example: 66 vs 111 -> 37%, strict '<'
    assert.equal(resolveValueTest({ actorValue: 66, opponentValue: 111, method: 'percentage', rngInt: () => 36 }).success, true);
    assert.equal(resolveValueTest({ actorValue: 66, opponentValue: 111, method: 'percentage', rngInt: () => 37 }).success, false);

    // Numerology crunch 24 -> 6 grants +1 SL
    assert.equal(numerologyCrunch(24), 6);
    const coop = resolveCooperativeValueTest({
        actorBoon: 13,
        targetBoon: 18,
        rollD100: 24,
        geometry: { Geo: { Number: 6 } }
    });
    assert.equal(coop.requiredPercent, 37);
    assert.equal(coop.success, true);
    assert.equal(coop.successLevels, 1);

    // Tao -> Chi: 1 Yin + 1 Yang = 1 Chi, or 2 same-Tao = 1 Chi
    const tao = new TaoSwayManager(3, 1);
    const r1 = tao.convertToChi(1);
    assert.equal(r1.ok, true);
    assert.equal(r1.yinSpent, 1);
    assert.equal(r1.yangSpent, 1);
    const r2 = tao.convertToChi(1);
    assert.equal(r2.ok, true);
    assert.equal(r2.yinSpent, 2);
    assert.equal(tao.convertToChi(1).ok, false);
});

test('Part B: Obstacle 1-3 cards, 4 Round-Stage modes, 6 POIS modes, Stakes, Twists & Yarn-Telling', () => {
    assert.equal(MAX_OBSTACLE_DIFFICULTY_CARDS, 3);
    const session = new T13Session({ sessionId: 'obs-3', seed: 'obs-seed' });
    session.dispatch({ id: 'j1', sessionId: 'obs-3', actorId: 'p1', type: 'Session:Join', payload: { name: 'P1' } });
    session.dispatch({ id: 'o1', sessionId: 'obs-3', actorId: 'referee', type: 'Ordeal:Start', payload: { stakes: 'High', participants: ['p1'] } });
    const draw3 = session.dispatch({
        id: 'o2',
        sessionId: 'obs-3',
        actorId: 'referee',
        type: 'Ordeal:DrawStage',
        payload: {
            stageIndex: 0,
            cards: [{ suit: 'Spades', pips: 10 }],
            obstacles: [{
                typeCard: { suit: 'Spades', name: 'Iron Gate' },
                difficultyCards: [{ suit: 'Spades', pips: 3 }, { suit: 'Clubs', pips: 4 }, { suit: 'Hearts', pips: 5 }]
            }]
        }
    });
    assert.equal(draw3.ok, true);

    assert.equal(resolveObstacleAction({ obstacle: { difficulty: 10, suit: 'Spades' }, action: 'pass', cards: [{ suit: 'Spades', pips: 10 }] }).success, true);
    assert.equal(resolveObstacleAction({ obstacle: { difficulty: 10, suit: 'Spades' }, action: 'disable', cards: [{ suit: 'Spades', pips: 20 }] }).disabled, true);

    assert.deepEqual(ROUND_STAGE_RELATIONSHIP_MODES, ['Racetrack', 'Gradual', 'In-Step', 'In-Flux']);
    assert.equal(resolveRoundStageProgression('In-Step', { currentStageIndex: 0, numStages: 3, wildPoolSize: 5 }).effectiveWildPoolSize, 2);
    assert.equal(resolveRoundStageProgression('Racetrack', { currentStageIndex: 0, numStages: 3, stageProgress: 25, stageDifficulty: 10 }).stagesCleared, 2);

    assert.equal(POIS_MODES.length, 6);
    const poisCard = resolvePOISInitiative('Card', [
        { id: 'a', side: 'players', initiativeCard: { pips: 7, suit: 'Hearts' } },
        { id: 'b', side: 'enemies', initiativeCard: { pips: 7, suit: 'Spades' } }
    ], { phaseNumber: 1, surpriseSide: 'enemies' });
    assert.equal(poisCard[0].id, 'b');
    assert.equal(poisCard[0].canActInPhase, true);
    assert.equal(poisCard[1].canActInPhase, false);

    assert.equal(getMaxSoakLevels('Honour'), 1);
    assert.equal(summonWoundForStakes({ stakes: 'Honour', cards: [{ pips: 4, suit: 'Spades' }] }).level >= 1, true);
    assert.equal(resolveSoakLayers({
        incomingPips: 16,
        stakes: 'Soul',
        layers: [{ type: 'armor', soakPips: 16 }]
    }).resultingWoundLevel, 4); // Mortal (5) - maxSoakLevels(1) = 4

    assert.equal(MAX_TWISTS_PER_FUEL_SOURCE, 28);
    const crowd = tapNightmareFuelSources([{ twists: 25 }, { twists: 20 }], { storageCapacity: 28, overflowCurrency: 'Chi' });
    assert.equal(crowd.totalTapped, 45);
    assert.equal(crowd.twistsStored, 28);
    assert.equal(crowd.overflowTwists, 17);
    assert.equal(convertTwistOverflowToSway(17, 'Chi').amount, 17);

    const yt = new T13YarnTeller({ name: 'Narrator', yarn: 5 });
    const bet = yt.proposeEditBet({ detail: 'Secret Door', detailTier: 'Talent', yarnWager: 2 });
    assert.equal(bet.resolveVotes([true, true]).accepted, true);
    assert.equal(yt.character.yarn, 5);
});

test('Part C: Pact additive Boon, Plot Descendant Yarn, Lore tiers, Annex Base Chi & 24 Tangles, Scale-0 Pool', () => {
    const pact = createT13Pact({
        name: 'Yarn-Teller Cabal',
        populationCount: 5, // small group -> Chi 3
        mostPowerfulCharacterType: 'Yarn-Teller' // Chi 21
    });
    assert.equal(pact.masterAnnex.boon, 24);

    assert.equal(calculatePlotLocationYarn({ locationSize: 2, conflictAnnexSize: 5, existingFreeLocationUsed: false }), 0);
    assert.equal(calculatePlotLocationYarn({ locationSize: 2, conflictAnnexSize: 5, existingFreeLocationUsed: true }), 6);
    assert.equal(calculatePlotLocationYarn({ locationSize: 17, conflictAnnexSize: 5, existingFreeLocationUsed: false }), 21);
    assert.equal(calculatePlotDescendantYarn({ type: 'Artefact' }), 6);
    assert.equal(calculatePlotPactYarn({ basePactYarn: 5, groupSizeYarn: 3, maxCharacterTypeYarn: 4 }), 9);

    T13Plot.prototype.save = async () => {};
    const plot = new T13Plot({ Name: 'Test Plot', yarnPoints: 0 }, { getModule: (n) => (n === 'Codex' ? {} : null) });
    const beforeYarn = plot.yarnPoints;
    const reg = plot.registerPlotDescendant({ kind: 'Location', size: 2 }, { conflictAnnexSize: 5, existingFreeLocationUsed: true });
    assert.equal(reg.yarnAdded, 6);
    assert.equal(plot.yarnPoints, beforeYarn + 6);

    assert.equal(calculateLoreHitchBoon(0, 8), 7);
    assert.equal(calculateLoreHitchBoon(0, 13), 12);
    const badDist = validateLoreTier({ category: 'Distinction', cards: [{ facet: 'Awe', pips: 5 }], annexTypes: ['Power'] });
    assert.equal(badDist.valid, false);
    const lore = buildLoreFromRevelationCards({
        topic: 'Forest Secret',
        category: 'Distinction',
        scale: 0,
        cards: [{ facet: 'Nature', pips: 8 }, { facet: 'Awe', pips: 13 }]
    });
    assert.equal(lore.facetBoons.Nature, 19);
    assert.equal(lore.facetBoons.Awe, 24);
    assert.equal(lore.hitchBoons.Nature, 7);
    assert.equal(lore.hitchBoons.Awe, 12);

    assert.equal(ANNEX_BASE_CHI['Super-Annex'], 8);
    assert.equal(ANNEX_BASE_CHI['Super-Skill'], 8);
    assert.equal(ANNEX_BASE_CHI['Super-Talent'], 8);
    assert.equal(ANNEX_BASE_CHI['Super-Power'], 8);
    for (const f of FACET_CATALOG) {
        const res = evaluateAnnexTangle(f.FacetName, { annexBoon: 13, roll: 1, availableTaoSway: 10 });
        assert.equal(res.recognized, true, `Tangle evaluator missing for ${f.FacetName}`);
    }
    assert.equal(evaluateAnnexTangle('Sin', { annexBoon: 13 }).maxUsesBeforeConsume, 14);
});

test('Part D: Pre-registered T13NE modules and headless CodexLibrary relative path handling', async () => {
    T13NE.registerModule('Stress', { initialized: true });
    assert.ok(T13NE.getModule('Stress'));
    const origIdb = globalThis.indexedDB;
    globalThis.indexedDB = undefined;
    const lib = new CodexLibrary();
    lib.cache['test/key'] = { ok: true };
    assert.deepEqual(await lib._fetchFile('./test.json', 'test/key'), { ok: true });
    globalThis.indexedDB = origIdb;
});
