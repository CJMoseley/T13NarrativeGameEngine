import test from 'node:test';
import assert from 'node:assert/strict';

import { WormholeRaceScene } from '../src/t13ne/scenes/WormholeRaceScene.js';
import {
    SYNC_PACKET_TYPES,
    INTERCOM_CHANNELS,
    MultiplayerCrewRaceSync
} from '../src/t13ne/games/wormhole-racers/MultiplayerCrewRaceSync.js';

function createRaceRig() {
    const raceScene = new WormholeRaceScene({
        raceId: 'test-mp-race-1',
        raceMode: 'wormhole',
        countdownSeconds: 0,
        opponentCount: 1,
        length: 1200
    });
    raceScene.enterFromScene({});
    return raceScene;
}

test('MultiplayerCrewRaceSync joins 5 crew roles, switches roles cleanly, and enforces role authorization', () => {
    const raceScene = createRaceRig();
    const sentPackets = [];
    const sync = new MultiplayerCrewRaceSync({
        raceScene,
        localPeerId: 'peer-pilot',
        isHost: true,
        onBroadcast: (packet) => sentPackets.push(packet)
    });

    assert.deepEqual(INTERCOM_CHANNELS, ['ship_intercom', 'race_open']);

    const badPeer = sync.joinCrew({ peerId: '   ', roleId: 'pilot' });
    assert.equal(badPeer.ok, false);
    assert.equal(badPeer.error, 'INVALID_PEER_ID');

    const badRole = sync.joinCrew({ peerId: 'peer-x', roleId: 'stowaway' });
    assert.equal(badRole.ok, false);
    assert.equal(badRole.error, 'UNKNOWN_CREW_ROLE');

    const joinPilot = sync.joinCrew({
        peerId: 'peer-pilot',
        displayName: 'Commander Vale',
        roleId: 'pilot',
        species: 'Human',
        formation: 'Solo',
        characterTier: 'Hero'
    });
    assert.equal(joinPilot.ok, true);
    assert.equal(joinPilot.seat.isAI, false);
    assert.equal(joinPilot.seat.occupantId, 'peer-pilot');
    assert.equal(joinPilot.crewPact?.descendantType, 'Pact');

    const joinEng = sync.joinCrew({
        peerId: 'peer-eng',
        displayName: 'Kora-7',
        roleId: 'engineer',
        species: 'Synthetic',
        formation: 'Duo'
    });
    const joinNav = sync.joinCrew({
        peerId: 'peer-nav',
        displayName: 'Sable',
        roleId: 'navigator',
        species: 'Avian',
        formation: 'Troupe'
    });
    const joinGun = sync.joinCrew({
        peerId: 'peer-gun',
        displayName: 'Dax',
        roleId: 'gunner',
        species: 'Reptilian',
        formation: 'Squadron'
    });
    const joinSec = sync.joinCrew({
        peerId: 'peer-sec',
        displayName: 'Rook',
        roleId: 'marine_security',
        species: 'Insectoid',
        formation: 'Swarm'
    });
    assert.ok(joinEng.ok && joinNav.ok && joinGun.ok && joinSec.ok);

    // Duplicate seat rejected
    const dupRole = sync.joinCrew({ peerId: 'peer-late', roleId: 'engineer' });
    assert.equal(dupRole.ok, false);
    assert.equal(dupRole.error, 'ROLE_OCCUPIED');

    // Authorized vs unauthorized actions
    const unauth = sync.submitCrewAction('peer-gun', { type: 'engineer_retune', mode: 'Dorian' });
    assert.equal(unauth.ok, false);
    assert.equal(unauth.error, 'ROLE_UNAUTHORIZED');

    const authEng = sync.submitCrewAction('peer-eng', { type: 'engineer_retune', mode: 'Dorian' });
    assert.equal(authEng.ok, true);
    assert.equal(authEng.roleId, 'engineer');

    const authNav = sync.submitCrewAction('peer-nav', { type: 'navigator_scan' });
    assert.equal(authNav.ok, true);
    assert.equal(authNav.roleId, 'navigator');

    // Role switch backfills previous seat with AI (when switching to a free role after removing one)
    sync.handlePeerDisconnect('peer-sec', { reason: 'temp-free' });
    const switchRes = sync.switchCrewRole('peer-gun', 'marine_security');
    assert.equal(switchRes.ok, true);
    assert.equal(switchRes.fromRoleId, 'gunner');
    assert.equal(switchRes.toRoleId, 'marine_security');
    assert.equal(switchRes.backfilledAISeat?.isAI, true);
    assert.equal(switchRes.backfilledAISeat?.occupantId, 'ai-gunner');
    assert.equal(raceScene.playerShip.crew.gunner.isAI, true);
    assert.ok(sentPackets.some(p => p.type === SYNC_PACKET_TYPES.CREW_SWITCH_ROLE));
});

test('MultiplayerCrewRaceSync handles VOIP intercom channels, accessibility bypass, and AI disconnect takeover', () => {
    const raceScene = createRaceRig();
    const voipCalls = [];
    const mockVoip = {
        setAccessibilityBypass(flag) {
            voipCalls.push({ kind: 'bypass', flag });
        },
        setVoiceFXProfile(profile) {
            voipCalls.push({ kind: 'profile', profile });
        },
        setPeerMuted(peerId, muted) {
            voipCalls.push({ kind: 'mute', peerId, muted });
        }
    };

    const sync = new MultiplayerCrewRaceSync({
        raceScene,
        voipManager: mockVoip,
        localPeerId: 'host-1',
        isHost: true
    });

    const joined = sync.joinCrew({
        peerId: 'host-1',
        displayName: 'Host',
        roleId: 'pilot',
        species: 'Synthetic',
        formation: 'Duo'
    });
    assert.equal(joined.ok, true);
    assert.ok(joined.voiceProfile?.preset);
    assert.equal(joined.peer.accessibilityBypass, false);

    const updatedVoice = sync.configureIntercomVoice('host-1', {
        channel: 'race_open',
        accessibilityBypass: true,
        muted: false
    });
    assert.equal(updatedVoice.ok, true);
    assert.equal(updatedVoice.peer.channel, 'race_open');
    assert.equal(updatedVoice.peer.accessibilityBypass, true);

    const callout = sync.sendIntercomCallout('host-1', 'Shift power to shields!', { channel: 'ship_intercom' });
    assert.equal(callout.ok, true);
    assert.equal(callout.channel, 'ship_intercom');
    assert.equal(callout.packet.type, SYNC_PACKET_TYPES.INTERCOM_VOICE);
    assert.ok(voipCalls.length >= 2);

    // Graceful AI takeover on disconnect + reconnect restore
    const disc = sync.handlePeerDisconnect('host-1', { reason: 'network_drop' });
    assert.equal(disc.ok, true);
    assert.equal(disc.aiTakeoverRoleId, 'pilot');
    assert.equal(raceScene.playerShip.crew.pilot.isAI, true);
    assert.equal(disc.packet.type, SYNC_PACKET_TYPES.CREW_ROSTER_SYNC);
    assert.equal(disc.packet.payload.event, SYNC_PACKET_TYPES.PEER_DISCONNECT);

    const reconn = sync.reconnectPeer('host-1');
    assert.equal(reconn.ok, true);
    assert.equal(reconn.restoredRoleId, 'pilot');
    assert.equal(raceScene.playerShip.crew.pilot.isAI, false);
    assert.equal(raceScene.playerShip.crew.pilot.occupantId, 'host-1');
});

test('MultiplayerCrewRaceSync validates packet boundaries and synchronizes rival telemetry into standings', () => {
    const raceScene = createRaceRig();
    const sync = new MultiplayerCrewRaceSync({
        raceScene,
        localPeerId: 'host-pilot',
        isHost: true,
        maxPacketBytes: 512
    });
    sync.joinCrew({ peerId: 'host-pilot', displayName: 'Host', roleId: 'pilot' });

    // Trust-boundary checks
    const badJson = sync.receivePacket('peer-r1', '{not-valid-json');
    assert.equal(badJson.ok, false);
    assert.equal(badJson.error, 'MALFORMED_JSON');

    const badType = sync.receivePacket('peer-r1', { type: 'ARBITRARY_EXEC', payload: {} });
    assert.equal(badType.ok, false);
    assert.equal(badType.error, 'DISALLOWED_PACKET_TYPE');

    const oversized = sync.receivePacket('peer-r1', 'x'.repeat(600));
    assert.equal(oversized.ok, false);
    assert.equal(oversized.error, 'PACKET_OVERSIZED');
    assert.equal(sync.droppedPackets, 3);

    // Rival registration + clamped telemetry packet ingestion
    const reg = sync.registerRemoteRival({
        rivalId: 'remote-phoenix',
        peerId: 'peer-rival-1',
        name: 'Phoenix Mk-II',
        engineMode: 'Lydian'
    });
    assert.equal(reg.ok, true);

    const telemRes = sync.receivePacket('peer-rival-1', {
        type: SYNC_PACKET_TYPES.RIVAL_TELEMETRY,
        fromPeerId: 'peer-rival-1',
        payload: {
            u: 1.4,
            speed: 9999,
            harmonyScore: -2,
            finished: false
        }
    });
    assert.equal(telemRes.ok, true);
    assert.equal(telemRes.rival.u, 1);
    assert.equal(telemRes.rival.speed, 1500);
    assert.equal(telemRes.rival.harmonyScore, 0);

    const snap = sync.stepSynchronizedRace(0.05, { thrust: 1.0, rollInput: 0.1 });
    assert.ok(snap.tick >= 1);
    assert.ok(snap.rivals.some(r => r.rivalId === 'remote-phoenix'));
    assert.ok(snap.standings.some(s => s.id === 'remote-phoenix' && s.isRemotePeer === true));
});
