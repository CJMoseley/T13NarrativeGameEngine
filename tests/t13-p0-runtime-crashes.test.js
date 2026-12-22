import test from 'node:test';
import assert from 'node:assert/strict';

import T13NE from '../src/t13ne/T13NE.js';
import { Ordeal } from '../src/t13ne/modules/systems/ordeals/t13ne-ordeals-core.js';
import T13NE_GameState from '../src/t13ne/modules/systems/t13ne-gamestate.js';
import T13NE_SocialOrdeals from '../src/t13ne/modules/systems/ordeals/t13ne-social-ordeals.js';
import { Annex, Hitch } from '../src/t13ne/modules/mechanics/t13ne-knots.js';
import { Descendant } from '../src/t13ne/modules/characters/t13ne-descendants.js';

test('Ordeal restores resolveAction, resolveObstacle, and completeOrdeal', () => {
    const mockTests = {
        performTest: ({ difficulty }) => ({ success: difficulty <= 10, total: 10 })
    };
    const mockEngine = {
        getModule: (name) => (name === 'Tests' ? mockTests : null)
    };

    const ordeal = new Ordeal({ id: 'ord-1', type: 'Physical', stakes: 'High', gameEngine: mockEngine });
    ordeal.nextRound();

    const actor = { id: 'char-1', name: 'Hero' };
    const actionRes = ordeal.resolveAction(actor, { Type: 'Strike', Suggested_Facets: ['Force'] }, null, { difficulty: 8 });
    assert.equal(actionRes.success, true);
    assert.equal(actionRes.action, 'Strike');
    assert.equal(ordeal.getCurrentRound().actions.length, 1);

    const obstacle = { id: 'obs-1', name: 'Locked Gate', difficulty: 6, isResolved: false };
    const obsRes = ordeal.resolveObstacle(actor, obstacle);
    assert.equal(obsRes.success, true);
    assert.equal(obsRes.obstacleResolved, true);
    assert.equal(obstacle.isResolved, true);

    const summary = ordeal.completeOrdeal();
    assert.equal(summary.isActive, false);
    assert.equal(ordeal.isActive, false);
    assert.equal(ordeal.getCurrentStage().isComplete, true);
});

test('GameState save/load avoids Tension.getSceneSuspense, TDZ GameModule, and hydrates Knot/Annex/Hitch/Descendant', async () => {
    const registeredEntities = new Map();
    const addedCharacters = [];

    const mockGameModule = {
        getActiveGame: () => null,
        getAllGames: () => [],
        getEntity: (id) => registeredEntities.get(id) || null,
        registerEntity: (ent) => { if (ent?.id) registeredEntities.set(ent.id, ent); },
        serialize: () => ({ id: 'g1' }),
        deserialize: () => {}
    };

    const mockTension = {
        currentSceneSuspense: 3,
        currentActSuspense: 5,
        currentPlotSuspense: 7,
        setSceneSuspense: (v) => { mockTension.currentSceneSuspense = v; },
        setActSuspense: (v) => { mockTension.currentActSuspense = v; },
        setPlotSuspense: (v) => { mockTension.currentPlotSuspense = v; }
    };

    const mockReferee = {
        characters: [],
        getCharacters: () => mockReferee.characters,
        addCharacter: (c) => {
            mockReferee.characters.push(c);
            addedCharacters.push(c);
        }
    };

    const mockT13NE = {
        getModule: (name) => {
            switch (name) {
                case 'Plots': return { plots: [] };
                case 'CardsAPI': return { deck: { currentDeck: [], discardPile: [], sourceDecks: new Map() } };
                case 'Tension': return mockTension;
                case 'Drama': return { dramaPool: 4 };
                case 'Referee': return mockReferee;
                case 'Codex': return { getUnsavedChanges: () => [], getData: () => null };
                case 'Game': return mockGameModule;
                case 'StateMachine': return null;
                default: return null;
            }
        }
    };

    const gs = T13NE_GameState;
    gs.t13ne = mockT13NE;
    gs.initialized = true;

    const fakeChar = {
        id: 'char-save-1',
        name: 'Lyra',
        knot: { serialize: () => null },
        sway: { getAllBalances: () => ({ Hope: 2 }) },
        facetweb: {},
        psychosocialSpace: {},
        masterAnnex: { name: 'Blade Mastery', proficiencyId: 'annex-blade' },
        subAnnexes: [{ name: 'Parry', proficiencyId: 'annex-parry' }],
        hitches: [{ name: 'Old Wound', proficiencyId: 'hitch-wound' }],
        descendants: [{ name: 'House Crest', proficiencyId: 'desc-crest' }],
        arcs: [{ id: 'arc-1' }]
    };
    mockReferee.characters.push(fakeChar);

    const savedJson = await gs.save();
    const parsed = JSON.parse(savedJson);
    assert.equal(parsed.tensionState.scene, 3);
    assert.deepEqual(parsed.characters[0].sway, { Hope: 2 });
    assert.deepEqual(parsed.characters[0].arcs, ['arc-1']);

    const loaded = await gs.load(savedJson);
    assert.equal(loaded, true);
    assert.equal(addedCharacters.length, 1);

    const hydrated = addedCharacters[0];
    assert.ok(hydrated.masterAnnex instanceof Annex);
    assert.ok(hydrated.subAnnexes[0] instanceof Annex);
    assert.ok(hydrated.hitches[0] instanceof Hitch);
    assert.ok(hydrated.descendants[0] instanceof Descendant);
});

test('SocialOrdeals looks up Type/Suggested_Facets and caps Histrionic stress relief loop', async () => {
    const so = T13NE_SocialOrdeals;
    so.actions = [
        { Type: 'Coax', Suggested_Facets: ['Charm', 'Empathy'] }
    ];

    let capturedFacet = null;
    const relievedCalls = [];
    const addedStressCalls = [];

    const origGetModule = T13NE.getModule.bind(T13NE);
    T13NE.getModule = (name) => {
        if (name === 'Tests') {
            return {
                performTest: async (_type, _actor, opts) => {
                    capturedFacet = opts.facet;
                    return { success: true, details: [] };
                }
            };
        }
        if (name === 'Stress') {
            return {
                relieveStress: async (_actor, dieId, amount) => {
                    relievedCalls.push({ dieId, amount });
                },
                addStress: async (_target, type, amount) => {
                    addedStressCalls.push({ type, amount });
                }
            };
        }
        return origGetModule(name);
    };

    const actor = {
        id: 'a1',
        name: 'Actor',
        stressState: {
            d1: { stress: 2, maxStress: 2, strains: 0, stressStrainLimit: 3 },
            d2: { stress: 1, maxStress: 3, strains: 0, stressStrainLimit: 3 }
        }
    };
    const target = { id: 't1', name: 'Target', impressions: { a1: 0 } };

    const res = await so.performSocialAction(actor, target, 'Coax');
    assert.equal(res.success, true);
    assert.equal(capturedFacet, 'Charm');

    await so.transferStress(actor, target);
    const totalRelieved = relievedCalls.reduce((sum, c) => sum + c.amount, 0);
    // 1 overstressed die => reliefAmount = 1 + 1 = 2 total across dice
    assert.equal(totalRelieved, 2);
    assert.deepEqual(addedStressCalls, [{ type: 'Facet:Awe', amount: 3 }]);
});
