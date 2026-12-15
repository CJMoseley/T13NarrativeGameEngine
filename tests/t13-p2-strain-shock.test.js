import test from 'node:test';
import assert from 'node:assert/strict';

import T13Session from '../src/t13ne/modules/systems/T13Session.js';
import { registerStage2Commands } from '../src/t13ne/modules/systems/T13SessionRules.js';

let _seq = 0;
function cmd(session, actorId, actorRole, type, payload) {
    return session.dispatch({ id: `cmd-${++_seq}`, sessionId: session.sessionId, actorId, actorRole, type, payload });
}

function createTestSession() {
    const session = new T13Session({ seed: 1337 });
    registerStage2Commands(session);
    cmd(session, 'system', 'system', 'Session:Join', { actorId: 'player-1', role: 'player', name: 'Player 1' });
    cmd(session, 'system', 'system', 'Character:Register', {
        character: {
            id: 'char-hero',
            name: 'Hero',
            ownerActorId: 'player-1',
            sway: { Chi: 5, Yarn: 2, Twists: 1, 'Tao:Yin': 0, 'Tao:Yang': 0 },
            facetweb: { Stats: [{ Facet: 'Awe', Facet_Boon: 13, Antifacet: 'Woe', Antifacet_Boon: 13 }] }
        }
    });
    return session;
}

test('P2 Stress:Add binds to Boon Die limits and overflows to Shock', () => {
    const session = createTestSession();
    // Boon 13 -> 1d6 -> maxStress 6, stressStrainLimit 2
    const res1 = cmd(session,'player-1', 'player', 'Stress:Add', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        amount: 4,
        boon: 13
    });
    assert.ok(res1.ok, JSON.stringify(res1.error));
    assert.equal(res1.result.state.stress, 4);
    assert.equal(res1.result.state.maxStress, 6);
    assert.equal(res1.result.state.stressStrainLimit, 3);
    assert.equal(res1.result.state.shocks, 0);

    // Adding 4 more overflows 2 into Shocks
    const res2 = cmd(session,'player-1', 'player', 'Stress:Add', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        amount: 4,
        boon: 13
    });
    assert.equal(res2.result.state.stress, 6);
    assert.equal(res2.result.state.shocks, 2);
});

test('P2 Stress:Strain wires resolveStrain and Strained Die applies -strains & -1 auto-FL', () => {
    const session = createTestSession();
    cmd(session,'player-1', 'player', 'Stress:Add', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        amount: 5,
        boon: 13
    });

    // Roll 2 < stressSpent 4 -> gains 1 Strain, relieves 4 Stress
    const strainRes = cmd(session,'player-1', 'player', 'Stress:Strain', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        stressSpent: 4,
        rollResult: 2,
        boon: 13
    });
    assert.equal(strainRes.result.state.strains, 1);
    assert.equal(strainRes.result.state.stress, 1);

    // Performing a Dice Test on Strained Die applies -strains (-1) and -1 auto-FL
    const testRes = cmd(session,'player-1', 'player', 'Test:Perform', {
        characterId: 'char-hero',
        testType: 'Dice',
        facet: 'Awe',
        boon: 13,
        difficulty: 2
    });
    assert.equal(testRes.result.strainScorePenalty, -1);
    assert.equal(testRes.result.strainFlPenalty, -1);
});

test('P2 Sway-boost +1 Strain optional rule and Strain relief (Chi, Hearts, Rest)', () => {
    const session = createTestSession();
    // Sway-boost adds +1 Strain
    const testRes = cmd(session,'player-1', 'player', 'Test:Perform', {
        characterId: 'char-hero',
        testType: 'Dice',
        facet: 'Awe',
        boon: 13,
        swayBoost: true
    });
    assert.equal(testRes.result.swayBoostStrainApplied, true);
    assert.equal(session._state.characters['char-hero'].stressState['Facet:Awe'].strains, 1);

    // Relieve via Chi
    const chiRel = cmd(session,'player-1', 'player', 'Stress:RelieveStrain', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        method: 'chi',
        amount: 1
    });
    assert.equal(chiRel.result.state.strains, 0);
    assert.equal(session._state.characters['char-hero'].sway.Chi, 4);

    // Add 2 strains via swayBoost, relieve 1 via Hearts, 1 via Rest
    cmd(session,'player-1', 'player', 'Test:Perform', { characterId: 'char-hero', testType: 'Dice', facet: 'Awe', swayBoost: true });
    cmd(session,'player-1', 'player', 'Test:Perform', { characterId: 'char-hero', testType: 'Dice', facet: 'Awe', swayBoost: true });
    session._state.privateHands['char-hero'] = [{ id: 'h-1', suit: 'Hearts', pips: 5 }];

    const heartsRel = cmd(session,'player-1', 'player', 'Stress:RelieveStrain', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        method: 'hearts',
        amount: 1
    });
    assert.equal(heartsRel.result.state.strains, 1);

    const restRel = cmd(session,'player-1', 'player', 'Stress:RelieveStrain', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        method: 'rest'
    });
    assert.equal(restRel.result.state.strains, 0);
});

test('P2 Shocked Die/Character lockout, Shock:Roll, and Shock:Relieve (Chi, Unconsciousness, StyleReserve)', () => {
    const session = createTestSession();
    cmd(session,'player-1', 'player', 'Stress:Add', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        amount: 7,
        boon: 13
    });
    // 6 stress, 1 shock
    const lockedDieRes = cmd(session,'player-1', 'player', 'Test:Perform', {
        characterId: 'char-hero',
        testType: 'Dice',
        facet: 'Awe'
    });
    assert.equal(lockedDieRes.ok, false);
    assert.match(String(lockedDieRes.error?.message || lockedDieRes.error || ''), /Shocked/i);

    // Shock:Roll with Maximum (6) does NOT clear shocks
    const rollMax = cmd(session,'player-1', 'player', 'Shock:Roll', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        rolls: [6]
    });
    assert.equal(rollMax.result.cleared, false);
    assert.equal(rollMax.result.state.shocks, 1);

    // Shock:Roll with non-Maximum (3) clears shocks
    const rollClear = cmd(session,'player-1', 'player', 'Shock:Roll', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        rolls: [3]
    });
    assert.equal(rollClear.result.cleared, true);
    assert.equal(rollClear.result.state.shocks, 0);

    // Add 2 more shocks, relieve 1 via Chi, 1 via StyleReserve
    cmd(session,'player-1', 'player', 'Stress:Add', { characterId: 'char-hero', dieId: 'Facet:Awe', amount: 2, boon: 13 });
    const relChi = cmd(session,'player-1', 'player', 'Shock:Relieve', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        method: 'chi',
        amount: 1
    });
    assert.equal(relChi.result.state.shocks, 1);

    session._state.styleReserves = { 'char-hero': [{ id: 'sr-1', suit: 'Spades', pips: 7 }] };
    const relStyle = cmd(session,'player-1', 'player', 'Shock:Relieve', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        method: 'styleReserve',
        amount: 1
    });
    assert.equal(relStyle.result.state.shocks, 0);

    // Character lockout & Unconsciousness relief
    session._state.characters['char-hero'].shocked = true;
    const lockedCharRes = cmd(session,'player-1', 'player', 'Test:Perform', {
        characterId: 'char-hero',
        testType: 'Dice',
        facet: 'Woe'
    });
    assert.equal(lockedCharRes.ok, false);
    assert.match(String(lockedCharRes.error?.message || lockedCharRes.error || ''), /Shocked/i);

    cmd(session,'player-1', 'player', 'Shock:Relieve', {
        characterId: 'char-hero',
        dieId: 'Facet:Awe',
        method: 'unconsciousness'
    });
    assert.equal(session._state.characters['char-hero'].shocked, false);
    assert.equal(session._state.characters['char-hero'].unconscious, true);
});
