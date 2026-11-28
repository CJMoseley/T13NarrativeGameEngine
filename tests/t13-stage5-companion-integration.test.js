import test from 'node:test';
import assert from 'node:assert/strict';

import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import { InMemoryTransportHub, VTTSessionClient, VTTSessionHost } from '../src/t13ne/modules/vtt/VTTTransportService.js';
import { createSpeciesDescendant } from '../src/t13ne/modules/characters/T13SpeciesDescendant.js';
import { buildCharacterSheetAvatar, buildDescendantSheetAvatar, frameAvatarPortraitCamera } from '../ttrpg-companion/src/components/T13CharacterSheet.js';
import * as THREE from 'three';
import { formatSessionLogEntry } from '../ttrpg-companion/src/components/T13CardOrdealHud.js';
import { resolveCardSvgUrl } from '../ttrpg-companion/src/components/T13YarnCardWidget.js';
import { buildMinimalHexagramTable } from '../ttrpg-companion/src/components/T13RefereeConsole.js';
import { SessionCompanionBridge } from '../ttrpg-companion/src/services/SessionCompanionBridge.js';
import { buildVttToken, OWNERSHIP_COLOURS } from '../src/t13ne/modules/vtt/VTTTokenBuilder.js';

test('Stage 5 integration: SessionCompanionBridge offline host/client & role-filtered secret non-disclosure', async () => {
    const bridge = new SessionCompanionBridge({
        sessionId: 'stage5-test',
        actorId: 'referee-1',
        mode: 'referee'
    });
    const conn = bridge.connectOfflineFallback();
    assert.equal(conn.transportMode, 'offline');
    assert.equal(conn.role, 'referee');

    // Join a restricted player into the same InMemoryTransportHub
    const hub = bridge.host.transport;
    bridge.host.session.dispatch({
        id: 'join-p1',
        sessionId: 'stage5-test',
        actorId: bridge.host.session.refereeId,
        type: 'Session:Join',
        payload: { actorId: 'player-1', role: 'player', name: 'Player One' }
    });
    bridge.host.peers.set('player-1', { actorId: 'player-1', role: 'player', lastSeq: 0 });
    const playerClient = new VTTSessionClient({ peerId: 'player-1', actorId: 'player-1', sessionId: 'stage5-test', transport: hub });
    playerClient.requestSync();

    // Referee registers Insectoid species, sets private secret note, spawns a hidden NPC & public PC
    const species = createSpeciesDescendant({
        id: 't13-species-insectoid',
        name: 'Insectoid',
        incarna: 'Trial',
        bodyPlan: 'insectoid',
        voiceProfile: { preset: 'chitin-click' }
    });
    bridge.client.sendCommand('Species:Register', { species });
    bridge.client.sendCommand('Referee:SetSecretNote', { key: 'vault', note: 'Secret code 77' });
    bridge.client.sendCommand('VTT:SpawnToken', {
        id: 'tok-hidden',
        name: 'Stalker',
        tokenType: 'creature',
        hidden: true,
        position: { x: 4, y: 0, z: 4 }
    });

    // Player registers character, executes T13 Test, Adjusts Sway
    const pc = {
        id: 'char-krix',
        ownerActorId: 'player-1',
        name: 'Krix',
        charType: 'Hero',
        creationModel: 'Detailed',
        speciesDescendantId: species.id,
        species,
        incarna: 'Trial',
        boons: { Awe: 12, Trial: 14 },
        sway: { Chi: 4, 'Tao:Yin': 2, 'Tao:Yang': 1 },
        stressState: { 'Facet:Trial': { stress: 2, strains: 0, shocks: 0 } },
        wounds: []
    };
    playerClient.sendCommand('Character:Register', { character: pc });
    playerClient.sendCommand('Test:Perform', {
        characterId: 'char-krix',
        testType: 'dice',
        options: { facet: 'Trial', difficulty: 2 }
    });
    playerClient.sendCommand('Sway:Adjust', { characterId: 'char-krix', currency: 'Chi', delta: -1 });
    playerClient.sendCommand('Drama:RelieveStress', { characterId: 'char-krix', facet: 'Trial', amount: 1 });

    // Referee deals private card, starts ordeal, draws stage, applies wound, grants reward, interprets quest spread
    bridge.client.sendCommand('Deck:Initialize', { deckCount: 1 });
    bridge.client.sendCommand('Card:Draw', { targetActorId: 'player-1', count: 1, cardContext: 'Ordeal' });
    bridge.client.sendCommand('Ordeal:Start', { stakes: 'Medium', participants: ['player-1'] });
    bridge.client.sendCommand('Ordeal:DrawStage', { cardCount: 2 });
    bridge.client.sendCommand('Wound:Apply', { characterId: 'char-krix', stakes: 'Low', totalPips: 3 });
    bridge.client.sendCommand('IChing:GrantReward', { characterId: 'char-krix', gainKey: 'g1', rewardType: 'Karma', amount: 2 });
    bridge.client.sendCommand('Spread:InterpretQuest', {
        title: 'Gate of Brass',
        spread: {
            spreadDefinition: { id: 'quest-6-card' },
            cards: [
                { position: 'L1', card: { data: { Tao: [1, 0] } } },
                { position: 'L2', card: { data: { Tao: [0, 0] } } },
                { position: 'L3', card: { data: { Tao: [1, 1] } } },
                { position: 'L4', card: { data: { Tao: [1, 0] } } },
                { position: 'L5', card: { data: { Tao: [0, 1] } } },
                { position: 'L6', card: { data: { Tao: [1, 1] } } }
            ]
        },
        hexagrams: buildMinimalHexagramTable()
    });

    assert.equal(playerClient.projection.characters['char-krix'].sway.Chi, 3);
    assert.equal(playerClient.projection.characters['char-krix'].sway.Karma, 2);
    assert.equal(playerClient.projection.characters['char-krix'].stressState['Facet:Trial'].stress, 1);
    assert.equal(playerClient.projection.characters['char-krix'].wounds.length, 1);
    assert.equal(playerClient.projection.privateHand.length, 1);
    assert.equal(playerClient.projection.table.activeOrdeal.status, 'Active');
    assert.equal(Object.keys(playerClient.projection.plots).length, 1);

    // Security non-disclosure assertions
    assert.equal(playerClient.projection.refereeSecrets, undefined);
    assert.equal(playerClient.projection.table.tokens['tok-hidden'], undefined);
    assert.ok(bridge.client.projection.table.tokens['tok-hidden']);
    assert.equal(bridge.client.projection.refereeSecrets.notes.vault, 'Secret code 77');

    // Snapshot & restore parity
    const snap = await bridge.fetchSnapshot();
    bridge.client.sendCommand('Referee:SetSecretNote', { key: 'temp', note: 'mutated' });
    assert.equal(bridge.client.projection.refereeSecrets.notes.temp, 'mutated');
    await bridge.restoreSnapshot(snap);
    assert.equal(bridge.client.projection.refereeSecrets.notes.temp, undefined);
    assert.equal(bridge.client.projection.refereeSecrets.notes.vault, 'Secret code 77');
    bridge.dispose();
});

test('Stage 5 integration: buildCharacterSheetAvatar, buildDescendantSheetAvatar & formatSessionLogEntry', async () => {
    const builtChar = await buildCharacterSheetAvatar({
        id: 'pc-1',
        name: 'Vesper',
        incarna: 'Wyrd',
        species: 'Human'
    });
    assert.ok(builtChar.avatar);
    assert.ok(builtChar.measurements.heightDisplay);

    const builtBug = await buildCharacterSheetAvatar({
        id: 'pc-2',
        name: 'Krix',
        incarna: 'Trial',
        species: { name: 'Insectoid', bodyPlan: 'insectoid', incarna: 'Trial' }
    });
    assert.ok(builtBug.avatar);
    assert.equal(builtBug.measurements.formation, 'Trial');

    const builtDesc = await buildDescendantSheetAvatar({
        id: 'desc-1',
        name: 'Shard Halberd',
        descendantType: 'Item',
        incarna: 'Phoenix'
    });
    assert.ok(builtDesc.avatar);

    const logLine = formatSessionLogEntry({
        type: 'Test:Resolved',
        payload: { result: { facet: 'Trial', outcome: 'Success', total: 17, diceRolls: [5, 6] } }
    });
    assert.match(logLine, /Trial/);
    assert.match(logLine, /17/);
});

test('Stage 5 polish: canonical SVG card URLs, Drama pool commands, and VTT token ownership halo', async () => {
    assert.match(resolveCardSvgUrl({ rank: 'Ace', suit: 'Diamonds' }), /\/ad\.svg$/);
    assert.match(resolveCardSvgUrl({ rank: '8', suit: 'Clubs' }), /\/8C\.svg$/);
    assert.match(resolveCardSvgUrl({ isJoker: true, rank: 'Light' }), /\/Joker0\.svg$/);
    assert.match(resolveCardSvgUrl({ rank: 'Ace', suit: 'Spades' }, { faceDown: true }), /\/cardback\.svg$/);

    const bridge = new SessionCompanionBridge({
        sessionId: 'stage5-drama-test',
        actorId: 'referee-1',
        mode: 'referee'
    });
    bridge.connectOfflineFallback();
    bridge.client.sendCommand('Drama:AddDie', { type: 'Dramatic', source: 'referee-1', fixedRoll: 4 });
    bridge.client.sendCommand('Drama:AddDie', { type: 'Dramatic', source: 'referee-1', fixedRoll: 4 });
    assert.equal(bridge.client.projection.drama.pool.length, 2);
    bridge.client.sendCommand('Drama:RollPool', {});
    assert.equal(bridge.client.projection.drama.pool.length, 0);
    assert.equal(bridge.client.projection.drama.activeDramas.length, 1);
    bridge.dispose();

    const mineTok = await buildVttToken({ id: 'pc-mine', name: 'Krix', tokenType: 'character' }, { isMine: true });
    assert.equal(mineTok.getObjectByName('vtt-owner-halo').visible, true);
    assert.equal(mineTok.getObjectByName('vtt-allegiance-ring').material.color.getHex(), OWNERSHIP_COLOURS.mine);

    const npcTok = await buildVttToken({ id: 'npc-1', name: 'Clockwork Sentinel', tokenType: 'character', allegiance: 'neutral' }, { isMine: false });
    assert.equal(npcTok.getObjectByName('vtt-owner-halo').visible, false);
    assert.equal(npcTok.getObjectByName('vtt-allegiance-ring').material.color.getHex(), OWNERSHIP_COLOURS.neutral);

    const enemyTok = await buildVttToken({ id: 'enemy-1', name: 'Void Stalker', tokenType: 'creature', allegiance: 'enemy' }, { isMine: false });
    assert.equal(enemyTok.getObjectByName('vtt-owner-halo').visible, false);
    assert.equal(enemyTok.getObjectByName('vtt-allegiance-ring').material.color.getHex(), OWNERSHIP_COLOURS.enemy);

    // Verify eye-height portrait camera keeps eyes at eye level & crown unclipped [-0.95, 0.95]
    for (const char of [
        { id: 'pc-hum', name: 'Vesper', species: 'Human', incarna: 'Wyrd' },
        { id: 'pc-ins', name: 'Krix Chitin', species: { id: 't13-species-insectoid', name: 'Insectoid', bodyPlan: 'insectoid', incarna: 'Trial' }, incarna: 'Trial' }
    ]) {
        const built = await buildCharacterSheetAvatar(char);
        const cam = new THREE.PerspectiveCamera(34, 240 / 220, 0.05, 30);
        const framed = frameAvatarPortraitCamera(built.avatar, cam);
        assert.ok(Math.abs(cam.position.y - framed.eyePos.y) <= 0.15, `${char.name} camera Y not at eye height`);
        const eyeNdc = framed.eyePos.clone().project(cam);
        assert.ok(Math.abs(eyeNdc.x) <= 0.95, `${char.name} eye X out of frame: ${eyeNdc.x}`);
        assert.ok(Math.abs(eyeNdc.y) <= 0.95, `${char.name} eye Y out of frame: ${eyeNdc.y}`);
        const topHeadNdc = new THREE.Vector3(framed.eyePos.x, framed.box.max.y, framed.eyePos.z).project(cam);
        assert.ok(Math.abs(topHeadNdc.y) <= 0.95, `${char.name} crown Y clipped: ${topHeadNdc.y}`);
    }
});
