import test from 'node:test';
import assert from 'node:assert/strict';

import T13NE_Tests, { resolveHybridCardDiceTest } from '../src/t13ne/modules/mechanics/t13ne-tests.js';
import T13NE_Drama from '../src/t13ne/modules/narrative/t13ne-drama.js';
import { Ordeal } from '../src/t13ne/modules/systems/ordeals/t13ne-ordeals-core.js';
import {
    TERRAIN_TYPES,
    FIRING_TYPES,
    MOTION_TYPES,
    calculateTerrainMath,
    calculateMotionPips,
    resolveDisengagementStep,
    resolveThreatReaction,
    resolveEmbracedCollateralAttack
} from '../src/t13ne/modules/systems/ordeals/ActionSpaces/T13PhysicalActionSpaces.js';
import { ActionSpace } from '../src/t13ne/modules/systems/ordeals/ActionSpaces/ActionSpace.js';
import {
    ALL_24_FACETS,
    evaluateAnnexUmbral,
    evaluateAnnexNimbedEffects,
    evaluateFacetOutcomeFlavour
} from '../src/t13ne/modules/mechanics/T13AnnexRules.js';
import { evaluateCardGuideEffect } from '../src/t13ne/modules/mechanics/T13CardPlayRules.js';
import {
    LEA_PATH_COLOURS,
    evaluateLeaScaleShift,
    transformToBulmasForm,
    calculateBulmasHitchCompensation
} from '../src/t13ne/modules/mechanics/T13BulmasLea.js';
import { RuleDocExtractor } from '../src/t13ne/modules/codex/RuleDocExtractor.js';

test('t13ne-tests: valueTest strict > and isTie, resolveHybridCardDiceTest proficiencyDieSides & crisis', async () => {
    const tie = await T13NE_Tests.valueTest({}, { actorValue: 10, opponentValue: 10, method: 'direct' });
    assert.equal(tie.success, false);
    assert.equal(tie.isTie, true);

    const win = await T13NE_Tests.valueTest({}, { actorValue: 11, opponentValue: 10, method: 'direct' });
    assert.equal(win.success, true);
    assert.equal(win.isTie, false);

    const hybrid = resolveHybridCardDiceTest({
        drawnCards: [{ pips: 5 }],
        proficiencyDiceCount: 2,
        characterType: 'Immortal Beings',
        rngFn: () => 8
    });
    assert.equal(hybrid.proficiencyDieSides, 8);
    assert.equal(hybrid.proficiencyCrisis, 'Boxcars');
    assert.equal(hybrid.totalScore, 21);
});

test('t13ne-drama: resolveNarrativeHazard and applyBreak', () => {
    T13NE_Drama.setTensionLevel(4);
    const hazard = T13NE_Drama.resolveNarrativeHazard('Major', 10);
    assert.equal(hazard.avoided, false);
    assert.ok(hazard.severity >= 2);

    const brk = T13NE_Drama.applyBreak('Scene');
    assert.equal(brk.tensionLevel, 2);
});

test('t13ne-ordeals-core: setRoundStageMode and resolveInitiative', () => {
    const ordeal = new Ordeal({ id: 'ord-1', name: 'Test Ordeal', stages: [] });
    assert.equal(ordeal.setRoundStageMode('Sequential'), 'Sequential');
    const init = ordeal.resolveInitiative('Dynamic', { participants: ['A', 'B'] });
    assert.equal(init.poisMode, 'Dynamic');
    assert.deepEqual(init.order, ['A', 'B']);
});

test('T13PhysicalActionSpaces & ActionSpace: Terrain math, CRAWL_CREEP, Engagement', () => {
    const openBraced = calculateTerrainMath(TERRAIN_TYPES.OPEN, {
        distanceMetres: 105,
        pips: 11,
        isTrump: true,
        firingType: FIRING_TYPES.BRACED
    });
    assert.equal(openBraced.rangeDiff, 5);
    assert.equal(openBraced.movementMetres, 66);

    const openHip = calculateTerrainMath(TERRAIN_TYPES.OPEN, {
        distanceMetres: 105,
        firingType: FIRING_TYPES.HIP_FIRE
    });
    assert.equal(openHip.rangeDiff, 17);

    const confinedLong = calculateTerrainMath(TERRAIN_TYPES.CONFINED, {
        distanceMetres: 10,
        firingType: FIRING_TYPES.BRACED,
        weaponReach: 2,
        handsUsed: 1
    });
    assert.equal(confinedLong.firingType, FIRING_TYPES.HIP_FIRE);
    assert.equal(confinedLong.rangeDiff, 20);

    assert.equal(calculateMotionPips(MOTION_TYPES.CRAWL_CREEP, 15).movementPips, 4);
    assert.equal(calculateMotionPips(MOTION_TYPES.CRAWL_CREEP, 30).movementPips, 7);

    assert.equal(resolveDisengagementStep('DISENGAGED').freeAction, true);
    assert.equal(resolveThreatReaction({ actorReach: 2, targetReach: 1 }).freeAttack, true);
    assert.equal(resolveEmbracedCollateralAttack({ missedBy: 2, embracedCount: 2 }).collateralTriggered, true);

    const space = new ActionSpace({ terrain: TERRAIN_TYPES.OPEN });
    assert.equal(space.calculateDifficulty(105), 5);
});

test('T13AnnexRules, T13CardPlayRules, T13BulmasLea, RuleDocExtractor', () => {
    assert.equal(ALL_24_FACETS.length, 24);
    assert.equal(evaluateAnnexUmbral('Awe', { umbralTier: 2 }).concealmentBonus, 4);
    assert.equal(evaluateAnnexNimbedEffects('Lore', { tier: 4 }).stage, 'AutoSL');
    assert.equal(evaluateAnnexNimbedEffects('Lore', { tier: 4 }).autoSuccessLevels, 1);
    assert.equal(evaluateFacetOutcomeFlavour('Might', { success: true, levels: 2 }).tone, 'triumph');

    const joker = evaluateCardGuideEffect({ name: 'Red Joker' }, { mode: 'WyrdTarot', crossed: true });
    assert.equal(joker.penetrationBonus, 22);
    assert.equal(evaluateCardGuideEffect({ pips: 4, suit: 'Swords' }).prod, 4);
    assert.equal(evaluateCardGuideEffect({ pips: 5, suit: 'Cups' }, { crossed: true }).breakValue, 5);

    assert.equal(LEA_PATH_COLOURS.length, 7);
    assert.equal(evaluateLeaScaleShift('insect', 'animal').steps, 1);
    assert.equal(transformToBulmasForm({ id: 'c1' }, 'Vermis').swarmCapable, true);
    assert.equal(calculateBulmasHitchCompensation({ basePips: 3, swarmCount: 2, pathColour: 'Green' }).compensation, 7);

    const extractor = new RuleDocExtractor('D:/GIthubreps/t13nge/T13NarrativeGameEngine');
    const parsed = extractor.parseMarkdown('# Heading\nLine 1\n## Sub\nLine 2');
    assert.deepEqual(parsed.headings, ['intro', 'Heading', 'Sub']);
});
