import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import T13Tapestry, { TAPESTRY_CHRONOLOGY_TIERS } from '../src/t13ne/modules/world/T13Tapestry.js';
import {
    interpretQuestSpread,
    QUEST_ELEMENTS,
    generateFullQuest,
    resolveQuestElement
} from '../src/t13ne/modules/mechanics/QuestSpread.js';

test('TAPESTRY_CHRONOLOGY_TIERS defines all 7 canonical Tapestry tiers', () => {
    assert.equal(TAPESTRY_CHRONOLOGY_TIERS.length, 7);
    assert.deepEqual(
        TAPESTRY_CHRONOLOGY_TIERS.map(t => t.id),
        ['boundless', 'sacrosanct', 'keep', 'cascade', 'causal_nexus', 'crux', 'chronolith']
    );
    assert.equal(TAPESTRY_CHRONOLOGY_TIERS[0].mutable, false);
    assert.equal(TAPESTRY_CHRONOLOGY_TIERS[6].mutable, true);
});

test('T13Tapestry Chronolith save-points, temporal anchoring, chronology, and rollback', () => {
    const tapestry = new T13Tapestry(0);
    assert.equal(tapestry.Name, 'Universal');
    assert.ok(tapestry.getFacetBoon(0).Boon >= 1);

    const evt1 = tapestry.addChronologyEvent({ title: 'Star Forge', tier: 'Boundless' });
    assert.equal(evt1.tier, 'boundless');
    assert.equal(evt1.mutable, false);

    const chron = tapestry.createChronolith('Dawn at the Crossroads', { chiInvested: 4 });
    assert.equal(chron.anchored, false);
    assert.equal(chron.chiInvested, 4);

    tapestry.anchorChronolith(chron.id, { anchorId: 'crossroads-anchor', tier: 'crux', era: 'Age of Ash', chiBoost: 2 });
    assert.equal(chron.anchored, true);
    assert.equal(chron.anchorTier, 'crux');
    assert.equal(chron.era, 'Age of Ash');
    assert.equal(chron.chiInvested, 6);

    // Mutate state and add more chronology events after the Chronolith
    tapestry.Name = 'Shattered Realm';
    tapestry.Scale = 9;
    tapestry.addChronologyEvent({ title: 'Comet Impact', tier: 'cascade' });
    tapestry.addChronologyEvent({ title: 'Heroic Last Stand', tier: 'crux' });
    assert.equal(tapestry.chronology.length, 3);

    // Insufficient Chi should throw
    assert.throws(() => tapestry.rollbackToChronolith(chron.id, { availableChi: 0, elapsedSteps: 5 }), /Insufficient Chi/);

    // Rollback restores state and chronology length
    const result = tapestry.rollbackToChronolith(chron.id, { availableChi: 10 });
    assert.equal(result.restoredChronologyLength, 1);
    assert.equal(tapestry.chronology.length, 1);
    assert.equal(tapestry.Name, 'Universal');
    assert.equal(tapestry.Scale, 0);
    assert.throws(() => tapestry.addChronologyEvent({ title: 'Bad', tier: 'nonexistent' }), /Invalid Tapestry chronology tier/);
});

test('QuestSpread exposes 19 QUEST_ELEMENTS, generateFullQuest, and resolveQuestElement', async () => {
    assert.equal(QUEST_ELEMENTS.length, 19);
    const hexagrams = await Promise.all(Array.from({ length: 64 }, async (_, index) =>
        JSON.parse(await readFile(`src/t13ne/data/json/iching/hexagrams/hex_${index + 1}.json`, 'utf8'))));

    const spread = {
        spreadDefinition: { id: 'quest-6-card' },
        cards: Array.from({ length: 6 }, () => ({ card: { data: { Tao: [1, 0] } } }))
    };

    const quest = generateFullQuest({
        title: 'The Shattered Crown',
        questFacet: 0,
        spread,
        hexagrams,
        overrides: { 'quest-giver': 'King Aldric', dragon: 'Ignis' }
    });

    assert.equal(quest.totalElements, 19);
    assert.equal(quest.elements.length, 19);
    assert.equal(quest.resolvedCount, 0);
    assert.equal(quest.status, 'active');
    assert.equal(quest.spreadInterpretation.situation.Hexagram.Number, 1);
    assert.equal(quest.elements.find(e => e.id === 'quest-giver').entity, 'King Aldric');
    assert.equal(quest.elements.find(e => e.id === 'dragon').entity, 'Ignis');

    // Resolve by id, type, and index
    resolveQuestElement(quest, 'quest-giver', { outcome: 'accepted', note: 'Swore oath' });
    resolveQuestElement(quest, 'Dragon', { outcome: 'slain' });
    assert.equal(quest.resolvedCount, 2);
    assert.equal(quest.status, 'active');

    for (let i = 0; i < 19; i++) {
        resolveQuestElement(quest, i, { outcome: 'done' });
    }
    assert.equal(quest.resolvedCount, 19);
    assert.equal(quest.status, 'completed');
    assert.throws(() => resolveQuestElement(quest, 'missing-element'), /not found/);
});
