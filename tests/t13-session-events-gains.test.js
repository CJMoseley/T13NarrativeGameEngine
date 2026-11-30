import test from 'node:test';
import assert from 'node:assert/strict';

import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import {
    applyStoredChiCap,
    getMaxStoredChi,
    resolveChiClass,
    resolveStandardGainAmount
} from '../src/t13ne/modules/mechanics/T13GainRules.js';
import { FACET_CATALOG } from '../src/t13ne/modules/mechanics/T13TestRules.js';

function createSessionWithPlayers(sessionId = 'gains-1', seed = 'gains-seed') {
    const session = new T13Session({ sessionId, seed });
    session.dispatch({
        id: `${sessionId}-join-p1`,
        sessionId,
        actorId: 'player1',
        type: 'Session:Join',
        payload: { name: 'Player 1', role: 'player' }
    });
    session.dispatch({
        id: `${sessionId}-join-p2`,
        sessionId,
        actorId: 'player2',
        type: 'Session:Join',
        payload: { name: 'Player 2', role: 'player' }
    });
    return session;
}

function registerChar(session, id, overrides = {}) {
    const res = session.dispatch({
        id: `reg-${id}-${Math.random().toString(36).slice(2, 7)}`,
        sessionId: session.sessionId,
        actorId: 'referee',
        type: 'Character:Register',
        payload: {
            id,
            name: overrides.name || id,
            charType: overrides.charType || 'Hero',
            ownerActorId: overrides.ownerActorId || 'player1',
            personalityBoon: overrides.personalityBoon ?? 13,
            sway: { Chi: 0, Yarn: 0, Twists: 0, 'Tao:Yin': 0, 'Tao:Yang': 0, ...(overrides.sway || {}) },
            ...overrides
        }
    });
    assert.equal(res.ok, true, res.message);
    return res.result.character;
}

function seedDeckAndStartOrdeal(session, participantIds = ['player1'], cards = null) {
    if (Array.isArray(cards) && cards.length) {
        const initRes = session.dispatch({
            id: `deck-${Math.random().toString(36).slice(2, 7)}`,
            sessionId: session.sessionId,
            actorId: 'referee',
            type: 'Deck:Initialize',
            payload: { cards }
        });
        assert.equal(initRes.ok, true, initRes.message);
    }
    const startRes = session.dispatch({
        id: `ordeal-${Math.random().toString(36).slice(2, 7)}`,
        sessionId: session.sessionId,
        actorId: 'referee',
        type: 'Ordeal:Start',
        payload: { stakes: 'Medium', numStages: 1, participants: participantIds }
    });
    assert.equal(startRes.ok, true, startRes.message);
    return session.getProjection({ role: 'referee' }).table.activeOrdeal;
}

test('T13GainRules resolves Chi_Class amounts, Tao gains, and Max_Stored_Chi caps', () => {
    assert.equal(resolveChiClass({ charType: 'Extra (Chorus)' }), 'NPC');
    assert.equal(resolveChiClass({ charType: 'Grunt' }), 'Low PC');
    assert.equal(resolveChiClass({ charType: 'Hero' }), 'Mid PC');
    assert.equal(resolveChiClass({ charType: 'Yarn-Teller' }), 'High PC');

    const npcGain = resolveStandardGainAmount({ charType: 'Extra', masterAnnex: { boon: 10 } }, 'Chi');
    assert.equal(npcGain.amount, 1);
    assert.equal(getMaxStoredChi({ charType: 'Extra', masterAnnex: { boon: 10 } }), 6);

    const lowGain = resolveStandardGainAmount({ charType: 'Grunt', personalityBoon: 13 }, 'Chi');
    assert.equal(lowGain.amount, 1);
    assert.equal(getMaxStoredChi({ charType: 'Grunt', personalityBoon: 13 }), 13);

    const midScore = resolveStandardGainAmount({ charType: 'Hero', personalityBoon: 13 }, 'Chi');
    assert.equal(midScore.amount, 4);
    assert.equal(getMaxStoredChi({ charType: 'Hero', personalityBoon: 13 }), 66);

    const midRoll = resolveStandardGainAmount({ charType: 'Hero', personalityBoon: 13 }, 'Chi', {
        mode: 'roll',
        rngInt: () => 5
    });
    assert.equal(midRoll.amount, 6); // 1d5+1 -> 5+1=6

    const highBoon = resolveStandardGainAmount({ charType: 'Yarn-Teller', personalityBoon: 16 }, 'Chi');
    assert.equal(highBoon.amount, 16);
    const highYarn = resolveStandardGainAmount({ charType: 'Yarn-Teller', personalityBoon: 13 }, 'Chi', {
        mode: 'yarn-roll',
        rngInt: () => 3
    });
    assert.equal(highYarn.currency, 'Yarn');
    assert.equal(highYarn.amount, 4);

    assert.equal(resolveStandardGainAmount({ charType: 'Hero' }, 'Yin').currency, 'Tao:Yin');
    assert.equal(resolveStandardGainAmount({ charType: 'Hero' }, 'Yang').amount, 1);

    const cap = applyStoredChiCap(10, 6, 13);
    assert.deepEqual(cap, { awarded: 3, nextBalance: 13, overflow: 3, capped: true, maxStoredChi: 13 });
});

test('T13Session event reactors run in priority order, support bounded 2nd-pass reactions, and roll back atomically on error', () => {
    const session = createSessionWithPlayers('reactor-1', 'r-seed');
    registerChar(session, 'char_hero', { charType: 'Hero', ownerActorId: 'player1', personalityBoon: 13, personas: ['Trial'] });
    registerChar(session, 'char_peace', {
        charType: 'Grunt',
        ownerActorId: 'player2',
        personalityBoon: 13,
        iching: { hexagramNumber: 11, changingMask: 0, changingLines: [] }
    });

    const order = [];
    session.registerEventReactor({
        id: 'test:early',
        eventTypes: ['Observation:Recorded'],
        priority: 1,
        handler: () => order.push('early')
    });
    session.registerEventReactor({
        id: 'test:late',
        eventTypes: ['Observation:Recorded'],
        priority: 200,
        handler: () => order.push('late')
    });

    // Trigger Trial Ordeal Gain on char_hero -> secondary pass fires Hex 11 ("Peace") on char_peace!
    const customDeck = [
        { id: 'c-spade', name: '9 of Spades', suit: 'Spades', suitId: 4, pips: 9 },
        { id: 'c-wild1', name: 'Joker 1', suit: 'Wildcard', suitId: 0, pips: 15 },
        { id: 'c-wild2', name: 'Joker 2', suit: 'Wildcard', suitId: 0, pips: 15 },
        { id: 'c-wild3', name: 'Joker 3', suit: 'Wildcard', suitId: 0, pips: 15 },
        { id: 'c-club', name: '8 of Clubs', suit: 'Clubs', suitId: 3, pips: 8 }
    ];
    seedDeckAndStartOrdeal(session, ['player1'], customDeck);
    const playRes = session.dispatch({
        id: 'play-trial',
        sessionId: 'reactor-1',
        actorId: 'player1',
        type: 'Ordeal:PlayCards',
        payload: { playCardIds: ['c-spade'], intent: 'attack' }
    });
    assert.equal(playRes.ok, true, playRes.message);
    const proj = session.getProjection({ role: 'referee' });
    assert.equal(proj.characters.char_hero.sway.Chi, 4); // Hero Score for Boon 13
    assert.equal(proj.characters.char_peace.sway.Chi, 1); // Low PC Draw for Boon 13 (from Hex 11 secondary reaction!)

    // Priority order check
    const obsRes = session.dispatch({
        id: 'obs-order',
        sessionId: 'reactor-1',
        actorId: 'player1',
        type: 'Observation:Record',
        payload: { characterId: 'char_hero', tags: ['check'] }
    });
    assert.equal(obsRes.ok, true);
    assert.deepEqual(order, ['early', 'late']);

    // Atomic rollback if a reactor throws
    const revBeforeFail = session.revision;
    const unregBoom = session.registerEventReactor({
        id: 'test:boom',
        eventTypes: ['Observation:Recorded'],
        priority: 5,
        handler: ({ state }) => {
            state.characters.char_hero.sway.Chi = 999;
            throw new Error('Reactor failed');
        }
    });
    const failRes = session.dispatch({
        id: 'obs-fail',
        sessionId: 'reactor-1',
        actorId: 'player1',
        type: 'Observation:Record',
        payload: { characterId: 'char_hero', tags: ['fail'] }
    });
    assert.equal(failRes.ok, false);
    assert.equal(session.revision, revBeforeFail);
    assert.equal(session.getProjection({ role: 'referee' }).characters.char_hero.sway.Chi, 4);
    unregBoom();
});

test('All 24 Persona Ordeal Gain Chi triggers fire on canonical events and preserve private draw visibility', () => {
    for (const facet of FACET_CATALOG) {
        const fName = facet.FacetName;
        const session = createSessionWithPlayers(`p-${fName.toLowerCase()}`, `seed-${fName}`);
        registerChar(session, 'char_actor', {
            ownerActorId: 'player1',
            personas: [fName],
            personalityBoon: 13
        });
        registerChar(session, 'char_other', {
            ownerActorId: 'player2',
            personas: [],
            personalityBoon: 13
        });

        // Register a crafted Descendant for Craft & Burden
        session.dispatch({
            id: `desc-${fName}`,
            sessionId: session.sessionId,
            actorId: 'referee',
            type: 'Descendant:Register',
            payload: { id: 'desc_blade', name: 'Forged Blade', descendantType: 'Weapon', creatorId: 'char_actor', ownerId: 'char_actor' }
        });

        const makeDeck = (suit, suitId, pips, count = 16, prefix = 'c') =>
            Array.from({ length: count }, (_, idx) => ({
                id: `${prefix}_${idx + 1}`,
                name: `${pips} of ${suit} #${idx + 1}`,
                suit,
                suitId,
                pips
            }));

        const suitDeckMap = {
            Awe: makeDeck('Diamonds', 1, 7),
            Burden: makeDeck('Diamonds', 1, 7),
            Craft: makeDeck('Diamonds', 1, 7),
            Dominion: makeDeck('Diamonds', 1, 7),
            Enigma: makeDeck('Spades', 4, 3),
            Fury: makeDeck('Clubs', 3, 9),
            Heresy: makeDeck('Hearts', 2, 8),
            Inertia: makeDeck('Diamonds', 1, 7),
            Jeer: makeDeck('Diamonds', 1, 7),
            Key: makeDeck('Spades', 4, 10),
            Liberty: makeDeck('Hearts', 2, 8),
            Miasma: makeDeck('Diamonds', 1, 7),
            Nature: [...makeDeck('Diamonds', 1, 7, 8, 'd'), ...makeDeck('Hearts', 2, 8, 8, 'h')],
            Orthodox: makeDeck('Diamonds', 1, 7),
            Phoenix: makeDeck('Hearts', 2, 8),
            Quiet: makeDeck('Diamonds', 1, 7),
            Rook: makeDeck('Clubs', 3, 9),
            Sin: [...makeDeck('Spades', 4, 2, 8, 's2'), ...makeDeck('Spades', 4, 10, 8, 's10')],
            Trial: makeDeck('Spades', 4, 10),
            Virtue: makeDeck('Diamonds', 1, 7),
            Wyrd: makeDeck('Clubs', 3, 9),
            Yonder: makeDeck('Diamonds', 1, 7),
            Zeal: makeDeck('Diamonds', 1, 7),
            Gossamer: makeDeck('Diamonds', 1, 7)
        };
        const cards = suitDeckMap[fName];
        seedDeckAndStartOrdeal(session, ['player1'], cards);
        const getPoolCardId = () =>
            session.getProjection({ role: 'player', actorId: 'player1' })
                .table.activeOrdeal.participants.player1.ordealPool[0].id;

        let res;
        if (fName === 'Nature') {
            session.dispatch({
                id: 'draw-h',
                sessionId: session.sessionId,
                actorId: 'referee',
                type: 'Card:Draw',
                payload: { targetActorId: 'player1', count: 10 } // guarantees at least one Heart
            });
            // Check private visibility: player2 must NOT see Gain:Awarded from private draw
            const p2Log = session.getEventsSince(0, { role: 'player', actorId: 'player2' });
            assert.equal(p2Log.some(e => e.type === 'Gain:Awarded'), false, 'Nature private draw gain must stay private');
            const p1Log = session.getEventsSince(0, { role: 'player', actorId: 'player1' });
            assert.ok(p1Log.some(e => e.type === 'Gain:Awarded' && e.payload.triggerId === 'persona:nature:ordeal'));
        } else if (fName === 'Quiet') {
            session.dispatch({
                id: 'draw-d',
                sessionId: session.sessionId,
                actorId: 'referee',
                type: 'Card:Draw',
                payload: { targetActorId: 'player1', count: 2 } // Diamonds
            });
            const p2Log = session.getEventsSince(0, { role: 'player', actorId: 'player2' });
            assert.equal(p2Log.some(e => e.type === 'Gain:Awarded'), false, 'Quiet private draw gain must stay private');
        } else if (fName === 'Key' || fName === 'Liberty' || fName === 'Orthodox' || fName === 'Wyrd') {
            session.dispatch({
                id: `draw-prep-${fName}`,
                sessionId: session.sessionId,
                actorId: 'referee',
                type: 'Card:Draw',
                payload: { targetActorId: 'player1', count: 1 }
            });
            const handCardId = session.getProjection({ role: 'player', actorId: 'player1' }).privateHand[0].id;
            res = session.dispatch({
                id: `prep-${fName}`,
                sessionId: session.sessionId,
                actorId: 'player1',
                type: 'Card:Prepare',
                payload: { cardId: handCardId }
            });
            assert.equal(res.ok, true, res.message);
        } else if (fName === 'Sin') {
            session.dispatch({
                id: 'draw-sin',
                sessionId: session.sessionId,
                actorId: 'referee',
                type: 'Card:Draw',
                payload: { targetActorId: 'player1', count: 12 }
            });
            const hand = session.getProjection({ role: 'player', actorId: 'player1' }).privateHand;
            const lowCard = hand.find(c => c.pips === 2);
            const highCard = hand.find(c => c.pips === 10);
            res = session.dispatch({
                id: 'disc-sin',
                sessionId: session.sessionId,
                actorId: 'player1',
                type: 'Card:Discard',
                payload: { cardId: lowCard.id, keptCard: { id: highCard.id, suit: highCard.suit, pips: highCard.pips } }
            });
            assert.equal(res.ok, true, res.message);
        } else if (fName === 'Miasma') {
            res = session.dispatch({
                id: 'wound-other',
                sessionId: session.sessionId,
                actorId: 'referee',
                type: 'Wound:Apply',
                payload: { targetType: 'character', targetId: 'char_other', stakes: 'High', totalPips: 5 }
            });
            assert.equal(res.ok, true, res.message);
        } else if (fName === 'Gossamer') {
            res = session.dispatch({
                id: 'wound-self',
                sessionId: session.sessionId,
                actorId: 'referee',
                type: 'Wound:Apply',
                payload: { targetType: 'character', targetId: 'char_actor', stakes: 'High', totalPips: 5 }
            });
            assert.equal(res.ok, true, res.message);
        } else if (fName === 'Jeer') {
            res = session.dispatch({
                id: 'jeer-1',
                sessionId: session.sessionId,
                actorId: 'player1',
                type: 'Ordeal:PlayCards',
                payload: { playCardIds: [getPoolCardId()], drawCount: 1, intent: 'action' }
            });
            assert.equal(res.ok, true, res.message);
            res = session.dispatch({
                id: 'jeer-2',
                sessionId: session.sessionId,
                actorId: 'player1',
                type: 'Ordeal:PlayCards',
                payload: { playCardIds: [getPoolCardId()], drawCount: 1, intent: 'action' }
            });
            assert.equal(res.ok, true, res.message);
        } else {
            const cardId = getPoolCardId();
            const payloadByFacet = {
                Awe: { playCardIds: [cardId], intent: 'psych-attack' },
                Burden: { playCardIds: [cardId], usedDescendantId: 'desc_blade', intent: 'attack' },
                Craft: { playCardIds: [cardId], usedDescendantId: 'desc_blade', intent: 'action' },
                Dominion: { playCardIds: [cardId], targetIsAlly: true, intent: 'support' },
                Enigma: { playCardIds: [cardId], intent: 'action' },
                Fury: { playCardIds: [cardId], intent: 'attack' },
                Heresy: { playCardIds: [cardId], intent: 'attack' },
                Inertia: { playCardIds: [], actionType: 'half-wait', drawCount: 1 },
                Phoenix: { playCardIds: [cardId], intent: 'heal' },
                Rook: { playCardIds: [cardId], intent: 'defend' },
                Trial: { playCardIds: [cardId], intent: 'attack' },
                Virtue: { playCardIds: [cardId], intent: 'support' },
                Yonder: { playCardIds: [cardId], paidRangeCost: true, intent: 'attack' },
                Zeal: { playCardIds: [cardId], intent: 'move' }
            };
            res = session.dispatch({
                id: `play-${fName}`,
                sessionId: session.sessionId,
                actorId: 'player1',
                type: 'Ordeal:PlayCards',
                payload: payloadByFacet[fName]
            });
            assert.equal(res.ok, true, `${fName}: ${res.message}`);
        }

        const charAfter = session.getProjection({ role: 'referee' }).characters.char_actor;
        assert.ok(
            charAfter.gainHistory?.some(g => g.triggerId === `persona:${fName.toLowerCase()}:ordeal`),
            `Expected Persona Ordeal Gain trigger for ${fName} to fire`
        );
        assert.ok(charAfter.sway.Chi >= 4, `Expected Chi >= 4 for ${fName}, got ${charAfter.sway.Chi}`);
    }
});

test('Narrative Gain:Claim -> Gain:Approve / Gain:Reject workflow works with deduplication', () => {
    const session = createSessionWithPlayers('claims-1', 'c-seed');
    registerChar(session, 'char_p1', { ownerActorId: 'player1', charType: 'Hero', personalityBoon: 13 });

    // Player submits a Geometry narrative claim -> Pending
    const claimRes = session.dispatch({
        id: 'gc-1',
        sessionId: 'claims-1',
        actorId: 'player1',
        type: 'Gain:Claim',
        payload: {
            characterId: 'char_p1',
            source: 'Geometry',
            sourceId: 'Triangle',
            currency: 'Yang',
            reason: 'Acted optimistically and exaggerated the story',
            gainKey: 'geo-triangle-yang-scene1'
        }
    });
    assert.equal(claimRes.ok, true);
    assert.equal(claimRes.result.status, 'Pending');
    const claimId = claimRes.result.claim.id;
    assert.equal(session.getProjection({ role: 'player', actorId: 'player1' }).pendingGainClaims[claimId].status, 'Pending');
    assert.equal(session.getProjection({ role: 'player', actorId: 'player2' }).pendingGainClaims[claimId], undefined);

    // Referee approves it
    const appRes = session.dispatch({
        id: 'ga-1',
        sessionId: 'claims-1',
        actorId: 'referee',
        type: 'Gain:Approve',
        payload: { claimId }
    });
    assert.equal(appRes.ok, true);
    assert.equal(appRes.result.status, 'Approved');
    assert.equal(session.getProjection({ role: 'referee' }).characters.char_p1.sway['Tao:Yang'], 1);

    // Duplicate claim with same gainKey is rejected
    const dupClaim = session.dispatch({
        id: 'gc-dup',
        sessionId: 'claims-1',
        actorId: 'player1',
        type: 'Gain:Claim',
        payload: { characterId: 'char_p1', source: 'Geometry', currency: 'Yang', gainKey: 'geo-triangle-yang-scene1' }
    });
    assert.equal(dupClaim.ok, false);
    assert.equal(dupClaim.error, 'GAIN_ALREADY_GRANTED');

    // Second claim rejected by Referee
    const claim2 = session.dispatch({
        id: 'gc-2',
        sessionId: 'claims-1',
        actorId: 'player1',
        type: 'Gain:Claim',
        payload: { characterId: 'char_p1', source: 'Geometry', currency: 'Chi', reason: 'Asked a question' }
    });
    const rejRes = session.dispatch({
        id: 'gr-1',
        sessionId: 'claims-1',
        actorId: 'referee',
        type: 'Gain:Reject',
        payload: { claimId: claim2.result.claim.id, reason: 'Not applicable in this scene' }
    });
    assert.equal(rejRes.ok, true);
    assert.equal(rejRes.result.status, 'Rejected');
    assert.equal(session.getProjection({ role: 'referee' }).characters.char_p1.sway.Chi, 0);
});

test('Game-specific plugin hooks replace/extend TTRPG rules (Wormhole Racers win/loss Chi) and restore on unregister & snapshot', () => {
    const wormholeRacersGainPlugin = {
        id: 'wormhole-racers:gain-rules',
        setup(session) {
            // Replace default Trial Ordeal trigger in racing mode
            session.gainTriggers.disable('persona:trial:ordeal');

            // Add game-specific race win/loss observation triggers
            session.gainTriggers.register({
                id: 'wr:race-outcome',
                source: 'WormholeRacers',
                currency: 'Chi',
                eventTypes: ['Observation:Recorded'],
                match: ({ event, character }) => {
                    const p = event.payload || {};
                    if (p.characterId !== character.id) return null;
                    const tags = p.tags || [];
                    if (tags.includes('race:won')) {
                        return { reason: 'Wormhole Race Won', meta: { outcome: 'won' } };
                    }
                    if (tags.includes('race:lost')) {
                        return { reason: 'Wormhole Race Lost', meta: { outcome: 'lost' } };
                    }
                    return null;
                }
            });

            // Character-archetype rule hook altering Chi gained from wins/losses
            session.registerRuleHook('gain:resolveAmount', 'wr:win-loss-multiplier', (val, { character, event }) => {
                const tags = event?.payload?.tags || [];
                const trait = character.racingGainTrait;
                if (trait === 'glory-hound' && tags.includes('race:won')) {
                    return { ...val, amount: val.amount * 3 };
                }
                if (trait === 'underdog' && tags.includes('race:lost')) {
                    return { ...val, amount: val.amount * 2 };
                }
                if (trait === 'glory-hound' && tags.includes('race:lost')) {
                    return { ...val, amount: 0 };
                }
                return val;
            });

            // Wrap Test:Perform to tag test results with game-mode metadata
            session.wrapCommand('Test:Perform', (ctx, next) => {
                const res = next(ctx);
                if (res && typeof res === 'object') res.gamePluginApplied = 'wormhole-racers';
                return res;
            });
        }
    };

    const session = createSessionWithPlayers('wr-1', 'wr-seed');
    session.registerPlugin(wormholeRacersGainPlugin);
    assert.deepEqual(session.getProjection({ role: 'referee' }).activePlugins, ['wormhole-racers:gain-rules']);

    registerChar(session, 'racer_winner', {
        ownerActorId: 'player1',
        charType: 'Hero',
        personalityBoon: 13, // Score = 4
        personas: ['Trial'],
        racingGainTrait: 'glory-hound'
    });
    registerChar(session, 'racer_underdog', {
        ownerActorId: 'player2',
        charType: 'Hero',
        personalityBoon: 13, // Score = 4
        racingGainTrait: 'underdog'
    });

    // Disabled Trial Ordeal Gain no longer fires
    seedDeckAndStartOrdeal(session, ['player1'], [
        { id: 'c-s', name: '9 of Spades', suit: 'Spades', suitId: 4, pips: 9 }
    ]);
    session.dispatch({
        id: 'wr-ordeal-play',
        sessionId: 'wr-1',
        actorId: 'player1',
        type: 'Ordeal:PlayCards',
        payload: { playCardIds: ['c-s'], intent: 'attack' }
    });
    assert.equal(session.getProjection({ role: 'referee' }).characters.racer_winner.sway.Chi, 0);

    // Race won -> Glory Hound gets 3x (12 Chi)
    session.dispatch({
        id: 'wr-win',
        sessionId: 'wr-1',
        actorId: 'referee',
        type: 'Observation:Record',
        payload: { characterId: 'racer_winner', tags: ['race:won'] }
    });
    assert.equal(session.getProjection({ role: 'referee' }).characters.racer_winner.sway.Chi, 12);

    // Race lost -> Underdog gets 2x (8 Chi), Glory Hound gets 0
    session.dispatch({
        id: 'wr-loss-u',
        sessionId: 'wr-1',
        actorId: 'referee',
        type: 'Observation:Record',
        payload: { characterId: 'racer_underdog', tags: ['race:lost'] }
    });
    session.dispatch({
        id: 'wr-loss-w',
        sessionId: 'wr-1',
        actorId: 'referee',
        type: 'Observation:Record',
        payload: { characterId: 'racer_winner', tags: ['race:lost'] }
    });
    assert.equal(session.getProjection({ role: 'referee' }).characters.racer_underdog.sway.Chi, 8);
    assert.equal(session.getProjection({ role: 'referee' }).characters.racer_winner.sway.Chi, 12);

    // Wrapped Test:Perform carries plugin marker
    const tRes = session.dispatch({
        id: 'wr-test',
        sessionId: 'wr-1',
        actorId: 'player1',
        type: 'Test:Perform',
        payload: { testType: 'Dice', characterId: 'racer_winner', facet: 'Zeal', difficulty: 2 }
    });
    assert.equal(tRes.result.gamePluginApplied, 'wormhole-racers');

    // Snapshot & restore with plugin re-attached
    const snap = session.snapshot();
    const restored = T13Session.fromSnapshot(snap, { plugins: [wormholeRacersGainPlugin] });
    assert.deepEqual(restored.listPlugins(), ['wormhole-racers:gain-rules']);

    // Unregistering plugin restores default TTRPG rules cleanly
    assert.equal(restored.unregisterPlugin('wormhole-racers:gain-rules'), true);
    assert.equal(restored.gainTriggers.isEnabled('persona:trial:ordeal'), true);
    const postUnregTest = restored.dispatch({
        id: 'wr-test-after',
        sessionId: 'wr-1',
        actorId: 'player1',
        type: 'Test:Perform',
        payload: { testType: 'Dice', characterId: 'racer_winner', facet: 'Zeal', difficulty: 2 }
    });
    assert.equal(postUnregTest.result.gamePluginApplied, undefined);
});
