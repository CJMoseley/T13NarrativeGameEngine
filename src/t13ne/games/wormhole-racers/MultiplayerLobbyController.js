/**
 * @module Games/WormholeRacers/MultiplayerLobbyController
 * @description Host-Authoritative Peer-to-Peer Lobby & Match Coordinator supporting:
 *   - 'coop_crew': Multiple players aboard one shared ship (5 stations, AI backfill/takeover)
 *   - 'vs_racers': Each player pilots their own ship vs. other human peers & AI rivals
 *   - 'multi_crew_fleet': Multi-ship teams with crew intercoms + open race VOIP channel
 */

import { createBasicWormholeRacer } from '../../procgen/ships/T13ShipBlueprint.js';
import { WormholeRaceScene } from '../../scenes/WormholeRaceScene.js';
import { MultiplayerCrewRaceSync } from './MultiplayerCrewRaceSync.js';

export const MATCH_MODES = Object.freeze([
    'coop_crew',
    'vs_racers',
    'multi_crew_fleet'
]);

function generateRoomCode(seedStr = '') {
    const base = String(seedStr || Date.now()).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `WR-${(base.slice(0, 3) || 'HST')}${suffix}`.slice(0, 8);
}

export class MultiplayerLobbyController {
    constructor({ maxPlayers = 8, p2pManager = null, webRTCManager = null, voipManager = null } = {}) {
        this.maxPlayers = Math.max(2, Math.min(16, Math.trunc(Number(maxPlayers) || 8)));
        this.p2pManager = p2pManager;
        this.webRTCManager = webRTCManager;
        this.voipManager = voipManager;

        this.lobbyState = null;
        this.activeRaceScene = null;
        this.activeSync = null;
    }

    /**
     * Starts an authoritative P2P host lobby returning a shareable roomCode.
     */
    hostLobby({
        hostPeerId = 'host-1',
        hostName = 'Host Pilot',
        matchMode = 'coop_crew',
        raceMode = 'wormhole',
        topology = 'helix',
        engineMode = 'Ionian',
        leagueId = null,
        maxPlayers = this.maxPlayers,
        roomCode = null
    } = {}) {
        const cleanMatchMode = MATCH_MODES.includes(matchMode) ? matchMode : 'coop_crew';
        const code = String(roomCode || generateRoomCode(hostPeerId));

        this.lobbyState = {
            roomCode: code,
            hostPeerId: String(hostPeerId),
            isHost: true,
            status: 'lobby', // 'lobby' | 'racing' | 'finished'
            matchMode: cleanMatchMode,
            raceConfig: {
                raceMode: raceMode || 'wormhole',
                topology: topology || 'helix',
                engineMode: engineMode || 'Ionian',
                leagueId: leagueId || null,
                opponentNpcCount: cleanMatchMode === 'coop_crew' ? 2 : 1
            },
            maxPlayers: Math.max(2, Math.trunc(Number(maxPlayers) || this.maxPlayers)),
            peers: new Map(),
            ships: new Map()
        };

        this.lobbyState.ships.set('ship-host', {
            shipId: 'ship-host',
            name: `${hostName}'s Sparrow Mk-I`,
            ownerPeerId: String(hostPeerId)
        });

        this.joinLobby({
            roomCode: code,
            peerId: hostPeerId,
            displayName: hostName,
            shipId: 'ship-host',
            roleId: 'pilot',
            species: 'Human'
        });

        return { ok: true, roomCode: code, lobby: this.getLobbySnapshot() };
    }

    joinLobby({
        roomCode,
        peerId,
        displayName = null,
        shipId = null,
        roleId = null,
        species = 'Human',
        formation = 'Key'
    } = {}) {
        if (!this.lobbyState) return { ok: false, error: 'NO_ACTIVE_LOBBY' };
        if (roomCode && String(roomCode).trim() !== this.lobbyState.roomCode) {
            return { ok: false, error: 'ROOM_CODE_MISMATCH' };
        }
        const pid = String(peerId || '').trim();
        if (!pid) return { ok: false, error: 'INVALID_PEER_ID' };
        if (this.lobbyState.peers.size >= this.lobbyState.maxPlayers && !this.lobbyState.peers.has(pid)) {
            return { ok: false, error: 'LOBBY_FULL' };
        }

        const mode = this.lobbyState.matchMode;
        let assignedShipId = shipId;
        let assignedRoleId = roleId;

        if (mode === 'coop_crew') {
            assignedShipId = 'ship-host';
            assignedRoleId = assignedRoleId || 'engineer';
        } else if (mode === 'vs_racers') {
            assignedShipId = assignedShipId || `ship-${pid}`;
            assignedRoleId = 'pilot';
            if (!this.lobbyState.ships.has(assignedShipId)) {
                this.lobbyState.ships.set(assignedShipId, {
                    shipId: assignedShipId,
                    name: `${displayName || pid}'s Racer`,
                    ownerPeerId: pid
                });
            }
        } else {
            // multi_crew_fleet: join specified ship or spawn own ship
            assignedShipId = assignedShipId || `ship-${pid}`;
            assignedRoleId = assignedRoleId || 'pilot';
            if (!this.lobbyState.ships.has(assignedShipId)) {
                this.lobbyState.ships.set(assignedShipId, {
                    shipId: assignedShipId,
                    name: `${displayName || pid}'s Fleet Vessel`,
                    ownerPeerId: pid
                });
            }
        }

        const peerEntry = {
            peerId: pid,
            displayName: String(displayName || pid),
            shipId: assignedShipId,
            roleId: assignedRoleId,
            species,
            formation,
            ready: pid === this.lobbyState.hostPeerId
        };
        this.lobbyState.peers.set(pid, peerEntry);

        return { ok: true, peer: { ...peerEntry }, lobby: this.getLobbySnapshot() };
    }

    setReady(peerId, ready = true) {
        if (!this.lobbyState) return { ok: false, error: 'NO_ACTIVE_LOBBY' };
        const peer = this.lobbyState.peers.get(String(peerId || ''));
        if (!peer) return { ok: false, error: 'UNKNOWN_PEER' };
        peer.ready = Boolean(ready);
        return { ok: true, peerId: peer.peerId, ready: peer.ready };
    }

    /**
     * Launches the host-authoritative synchronized race with MultiplayerCrewRaceSync wired
     * for shared crew intercoms, separate rival ships, or multi-crew fleet play.
     */
    launchMatch({ countdownSeconds = 0 } = {}) {
        if (!this.lobbyState) return { ok: false, error: 'NO_ACTIVE_LOBBY' };
        const cfg = this.lobbyState.raceConfig;
        const hostShipSpec = this.lobbyState.ships.get('ship-host');
        const hostShip = createBasicWormholeRacer({
            id: hostShipSpec?.shipId || 'ship-host',
            name: hostShipSpec?.name || 'Host Sparrow Mk-I'
        });

        this.activeRaceScene = new WormholeRaceScene({
            raceId: `mp-${this.lobbyState.roomCode}`,
            raceMode: cfg.raceMode,
            topology: cfg.topology,
            engineMode: cfg.engineMode,
            countdownSeconds,
            opponentCount: cfg.opponentNpcCount,
            playerShip: hostShip
        });
        this.activeRaceScene.enterFromScene({ fromScene: 'MultiplayerLobby' });

        this.activeSync = new MultiplayerCrewRaceSync({
            raceScene: this.activeRaceScene,
            crewController: this.activeRaceScene.playerCrew,
            ship: this.activeRaceScene.playerShip,
            webRTCManager: this.webRTCManager,
            voipManager: this.voipManager,
            localPeerId: this.lobbyState.hostPeerId,
            isHost: true
        });

        for (const peer of this.lobbyState.peers.values()) {
            if (peer.shipId === 'ship-host') {
                this.activeSync.joinCrew({
                    peerId: peer.peerId,
                    displayName: peer.displayName,
                    roleId: peer.roleId,
                    species: peer.species,
                    formation: peer.formation
                });
            } else {
                const shipMeta = this.lobbyState.ships.get(peer.shipId);
                this.activeSync.registerRemoteRival({
                    rivalId: peer.shipId,
                    peerId: peer.peerId,
                    name: shipMeta?.name || `${peer.displayName}'s Racer`,
                    engineMode: cfg.engineMode,
                    u: 0.02,
                    speed: 220
                });
            }
        }

        this.lobbyState.status = 'racing';
        return {
            ok: true,
            roomCode: this.lobbyState.roomCode,
            matchMode: this.lobbyState.matchMode,
            raceScene: this.activeRaceScene,
            sync: this.activeSync,
            roster: this.activeSync.getCrewRoster(),
            remoteRivalsCount: this.activeSync.remoteRivals.size
        };
    }

    getLobbySnapshot() {
        if (!this.lobbyState) return null;
        return {
            roomCode: this.lobbyState.roomCode,
            hostPeerId: this.lobbyState.hostPeerId,
            matchMode: this.lobbyState.matchMode,
            status: this.lobbyState.status,
            raceConfig: { ...this.lobbyState.raceConfig },
            peers: Array.from(this.lobbyState.peers.values()),
            ships: Array.from(this.lobbyState.ships.values())
        };
    }
}
