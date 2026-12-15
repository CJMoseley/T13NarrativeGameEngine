/**
 * @module Games/WormholeRacers/MultiplayerCrewRaceSync
 * @description Stage 9.2 Multiplayer Crew Stations, Ship-Intercom Species VoiceFX VOIP,
 * Graceful AI-Crew Takeover on Disconnect, and Competing Ship Race Synchronization
 * over WebRTC / P2P transports and authoritative T13Session state.
 */

import Logger from '../../core/Logger.js';
import { T13_CREW_ROLES } from '../../procgen/ships/T13ShipBlueprint.js';
import { resolveVoiceFXConfig } from '../../modules/audio/VoiceFXChain.js';

export const SYNC_PACKET_TYPES = Object.freeze({
    CREW_JOIN: 'CREW_JOIN',
    CREW_SWITCH_ROLE: 'CREW_SWITCH_ROLE',
    CREW_ACTION: 'CREW_ACTION',
    CREW_ROSTER_SYNC: 'CREW_ROSTER_SYNC',
    CREW_INTERIOR_STATE: 'CREW_INTERIOR_STATE',
    NODE_REPAIR_EVENT: 'NODE_REPAIR_EVENT',
    RIVAL_TELEMETRY: 'RIVAL_TELEMETRY',
    RACE_STATE_SNAPSHOT: 'RACE_STATE_SNAPSHOT',
    INTERCOM_VOICE: 'INTERCOM_VOICE',
    PEER_DISCONNECT: 'PEER_DISCONNECT',
    PEER_RECONNECT: 'PEER_RECONNECT',
    CONSENSUS_PROPOSAL: 'CONSENSUS_PROPOSAL',
    CONSENSUS_VOTE: 'CONSENSUS_VOTE'
});

export const INTERCOM_CHANNELS = Object.freeze(['ship_intercom', 'race_open']);

const ACTION_REQUIRED_ROLE = Object.freeze({
    pilot_input: 'pilot',
    engineer_retune: 'engineer',
    engineer_power: 'engineer',
    engineer_repair: 'engineer',
    gunner_fire: 'gunner',
    security_deploy: 'marine_security',
    navigator_scan: 'navigator'
});

const ALLOWED_PACKET_SET = new Set(Object.values(SYNC_PACKET_TYPES));

function clampFinite(value, min, max, fallback = min) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
}

function canonicalStringify(value) {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map(v => canonicalStringify(v)).join(',')}]`;
    }
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
}

export function computeStateHash(state) {
    const str = canonicalStringify(state ?? {});
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
}

/**
 * Authoritative coordinator for multi-player 5-role crew stations, ship-intercom VOIP
 * with T13 Species/Formation Voice FX, graceful AI-crew takeover, and competing-ship race telemetry.
 */
export class MultiplayerCrewRaceSync {
    constructor({
        raceScene = null,
        crewController = null,
        ship = null,
        webRTCManager = null,
        voipManager = null,
        session = null,
        localPeerId = 'host-pilot',
        isHost = true,
        maxPacketBytes = 16384,
        onBroadcast = null
    } = {}) {
        this.raceScene = raceScene;
        this.crewController = crewController || raceScene?.playerCrew || null;
        this.ship = ship || raceScene?.playerShip || this.crewController?.ship || null;
        this.webRTCManager = webRTCManager;
        this.voipManager = voipManager;
        this.session = session;
        this.localPeerId = String(localPeerId || 'host-pilot');
        this.isHost = Boolean(isHost);
        this.maxPacketBytes = Math.max(512, Math.trunc(Number(maxPacketBytes) || 16384));
        this.onBroadcast = typeof onBroadcast === 'function' ? onBroadcast : null;

        this.peers = new Map(); // peerId -> { peerId, displayName, roleId, species, formation, voiceProfile, channel, accessibilityBypass, muted, connected }
        this.disconnectedSeats = new Map(); // peerId -> { roleId, displayName, species, formation, voiceProfile, channel, characterTier, disconnectedAt }
        this.remoteRivals = new Map(); // peerId -> { rivalId, peerId, name, engineMode, u, theta, speed, harmonyScore, finished, finishTime, lastUpdated }
        this.interiorStates = new Map(); // peerId -> { roomId, pos, yaw, seatedConsoleId, magBootsEnabled, magGlovesEnabled }

        this.latestPilotControls = { thrust: 1.0, rollInput: 0 };
        this.tickCounter = 0;
        this.outboundLog = [];
        this.droppedPackets = 0;
        this.snapshots = [];
        this.consensusRounds = new Map(); // tick -> { votesByPeer: Map<peerId, hash>, statesByHash: Map<hash, state>, resolvedHash, desyncDetected }
        this.consensusQuorum = 2; // 2-of-3 P2P quorum
    }

    _emitPacket(type, payload = {}, { targetScope = 'all', channel = 'ship_intercom' } = {}) {
        const packet = {
            type,
            senderPeerId: this.localPeerId,
            tick: this.tickCounter,
            timestamp: Date.now(),
            channel,
            targetScope,
            payload
        };
        this.outboundLog.push(packet);
        if (this.outboundLog.length > 100) this.outboundLog.shift();

        if (this.onBroadcast) {
            this.onBroadcast(packet);
        }
        if (this.webRTCManager?.signaling?.send) {
            try {
                this.webRTCManager.signaling.send({ type: 'wormhole-sync', packet });
            } catch {
                // Ignore transport send errors in headless tests
            }
        }
        return packet;
    }

    _applyVoiceConfigToVoip(peerRecord) {
        if (!this.voipManager || !peerRecord) return;
        if (typeof this.voipManager.setAccessibilityBypass === 'function') {
            this.voipManager.setAccessibilityBypass(Boolean(peerRecord.accessibilityBypass));
        }
        if (typeof this.voipManager.setVoiceFXProfile === 'function') {
            this.voipManager.setVoiceFXProfile(peerRecord.voiceProfile);
        }
        if (peerRecord.peerId !== this.localPeerId && typeof this.voipManager.setPeerMuted === 'function') {
            this.voipManager.setPeerMuted(peerRecord.peerId, Boolean(peerRecord.muted));
        }
    }

    /**
     * Joins a player into a ship crew station (`pilot`, `navigator`, `engineer`, `gunner`, `marine_security`)
     * with resolved T13 Species/Formation `VoiceFXChain` configuration and WebRTC peer attachment.
     */
    joinCrew({
        peerId,
        displayName = null,
        roleId = 'engineer',
        species = 'human',
        speciesDescendant = null,
        formation = null,
        characterTier = 'Grunt',
        channel = 'ship_intercom',
        accessibilityBypass = false
    } = {}) {
        const id = String(peerId || '').trim();
        if (!id) return { ok: false, error: 'INVALID_PEER_ID' };
        if (!T13_CREW_ROLES[roleId]) return { ok: false, error: 'UNKNOWN_CREW_ROLE', roleId };

        // Evict any existing player previously sitting at that role back to disconnected standby or AI backfill
        for (const [otherId, rec] of this.peers.entries()) {
            if (otherId !== id && rec.roleId === roleId && rec.connected) {
                return { ok: false, error: 'ROLE_OCCUPIED', occupiedBy: otherId, roleId };
            }
        }

        const resolvedFormation = formation || T13_CREW_ROLES[roleId]?.facet || 'Key';
        const voiceProfile = resolveVoiceFXConfig({
            species,
            speciesDescendant,
            incarna: resolvedFormation
        });

        let seat = null;
        if (this.crewController?.assignCrewRole) {
            seat = this.crewController.assignCrewRole(roleId, id, false, { characterTier });
        } else if (this.ship?.crew) {
            this.ship.crew[roleId] = {
                role: T13_CREW_ROLES[roleId],
                occupantId: id,
                isAI: false,
                characterTier,
                active: true
            };
            seat = this.ship.crew[roleId];
        }

        const safeChannel = INTERCOM_CHANNELS.includes(channel) ? channel : 'ship_intercom';
        const peerRecord = {
            peerId: id,
            displayName: String(displayName || id),
            roleId,
            species: speciesDescendant?.commonName || species || 'human',
            formation: resolvedFormation,
            characterTier,
            voiceProfile,
            channel: safeChannel,
            accessibilityBypass: Boolean(accessibilityBypass),
            muted: false,
            connected: true
        };
        this.peers.set(id, peerRecord);
        this.disconnectedSeats.delete(id);

        if (id !== this.localPeerId && this.webRTCManager?.createPeerConnection && typeof RTCPeerConnection !== 'undefined') {
            try {
                this.webRTCManager.createPeerConnection(id);
            } catch {
                // Non-fatal in headless environments without full WebRTC globals
            }
        }
        this._applyVoiceConfigToVoip(peerRecord);

        const packet = this._emitPacket(SYNC_PACKET_TYPES.CREW_JOIN, {
            peerId: id,
            displayName: peerRecord.displayName,
            roleId,
            voiceProfile,
            crewPactId: this.ship?.crewPact?.id || null
        }, { channel: safeChannel });

        return {
            ok: true,
            seat,
            peer: peerRecord,
            voiceProfile,
            crewPact: this.ship?.crewPact || null,
            packet
        };
    }

    /**
     * Moves a connected crew member to another open station, backfilling the vacated seat with AI.
     */
    switchCrewRole(peerId, nextRoleId) {
        const id = String(peerId || '');
        const peer = this.peers.get(id);
        if (!peer || !peer.connected) return { ok: false, error: 'PEER_NOT_CONNECTED' };
        if (!T13_CREW_ROLES[nextRoleId]) return { ok: false, error: 'UNKNOWN_CREW_ROLE', roleId: nextRoleId };

        for (const [otherId, other] of this.peers.entries()) {
            if (otherId !== id && other.roleId === nextRoleId && other.connected) {
                return { ok: false, error: 'ROLE_OCCUPIED', occupiedBy: otherId };
            }
        }

        const oldRoleId = peer.roleId;
        if (oldRoleId === nextRoleId) return { ok: true, roleId: nextRoleId, seat: this.ship?.crew?.[nextRoleId] || null };

        if (this.crewController?.assignCrewRole) {
            this.crewController.assignCrewRole(oldRoleId, `ai-${oldRoleId}`, true, { characterTier: 'Chorus' });
            this.crewController.assignCrewRole(nextRoleId, id, false, { characterTier: peer.characterTier });
        }
        peer.roleId = nextRoleId;

        const packet = this._emitPacket(SYNC_PACKET_TYPES.CREW_SWITCH_ROLE, {
            peerId: id,
            fromRoleId: oldRoleId,
            toRoleId: nextRoleId
        });

        return {
            ok: true,
            fromRoleId: oldRoleId,
            toRoleId: nextRoleId,
            backfilledAISeat: this.ship?.crew?.[oldRoleId] || null,
            packet
        };
    }

    /**
     * Gracefully hands control of a disconnected peer's station to an AI Chorus fill-in
     * while holding a reconnect ticket so the player can resume seamlessly.
     */
    handlePeerDisconnect(peerId, { reason = 'connection_lost' } = {}) {
        const id = String(peerId || '');
        const peer = this.peers.get(id);
        if (!peer) return { ok: false, error: 'UNKNOWN_PEER' };

        const roleId = peer.roleId;
        peer.connected = false;
        this.disconnectedSeats.set(id, {
            peerId: id,
            displayName: peer.displayName,
            roleId,
            species: peer.species,
            formation: peer.formation,
            voiceProfile: peer.voiceProfile,
            channel: peer.channel,
            characterTier: peer.characterTier,
            reason,
            disconnectedAt: Date.now()
        });

        let aiSeat = null;
        if (this.crewController?.assignCrewRole) {
            aiSeat = this.crewController.assignCrewRole(roleId, `ai-${roleId}-standby`, true, { characterTier: 'Chorus' });
        }
        if (this.crewController?.emitCommsCallout) {
            this.crewController.emitCommsCallout({
                speakerRole: roleId,
                speakerName: `AI ${T13_CREW_ROLES[roleId]?.title || roleId}`,
                text: `${peer.displayName} disconnected (${reason}) — AI Chorus assuming ${roleId} controls.`,
                species: peer.species,
                formation: peer.formation
            });
        }

        if (this.webRTCManager?.close) {
            try {
                this.webRTCManager.close(id);
            } catch {
                // Ignore cleanup errors
            }
        }

        const roster = this.getCrewRoster();
        const packet = this._emitPacket(SYNC_PACKET_TYPES.CREW_ROSTER_SYNC, {
            event: SYNC_PACKET_TYPES.PEER_DISCONNECT,
            disconnectedPeerId: id,
            aiTakeoverRoleId: roleId,
            reason,
            roster
        });

        return {
            ok: true,
            disconnectedPeerId: id,
            aiTakeoverRoleId: roleId,
            aiSeat,
            roster,
            packet
        };
    }

    /**
     * Restores a returning peer into their reserved station (or assigns a fallback open station)
     * and cancels AI takeover.
     */
    reconnectPeer(peerId) {
        const id = String(peerId || '');
        const ticket = this.disconnectedSeats.get(id);
        if (!ticket) return { ok: false, error: 'NO_DISCONNECT_TICKET' };

        let targetRole = ticket.roleId;
        const occupant = this.ship?.crew?.[targetRole];
        if (occupant && !occupant.isAI && occupant.occupantId !== id) {
            targetRole = Object.keys(T13_CREW_ROLES).find(r => this.ship?.crew?.[r]?.isAI) || targetRole;
        }

        const rejoined = this.joinCrew({
            peerId: id,
            displayName: ticket.displayName,
            roleId: targetRole,
            species: ticket.species,
            formation: ticket.formation,
            characterTier: ticket.characterTier,
            channel: ticket.channel
        });
        if (!rejoined.ok) return rejoined;

        if (this.crewController?.emitCommsCallout) {
            this.crewController.emitCommsCallout({
                speakerRole: targetRole,
                speakerName: ticket.displayName,
                text: `${ticket.displayName} reconnected to ${targetRole} station.`,
                species: ticket.species,
                formation: ticket.formation
            });
        }

        this._emitPacket(SYNC_PACKET_TYPES.PEER_RECONNECT, {
            peerId: id,
            restoredRoleId: targetRole,
            roster: this.getCrewRoster()
        });

        return { ok: true, restoredRoleId: targetRole, seat: rejoined.seat };
    }

    /**
     * Validates role authority and executes a crew station command, emitting an authoritative `CREW_ACTION`.
     */
    submitCrewAction(peerId, action = {}) {
        const id = String(peerId || '');
        const peer = this.peers.get(id);
        if (!peer || !peer.connected) {
            return { ok: false, error: 'PEER_NOT_CONNECTED' };
        }
        const actionType = String(action.type || '');
        const requiredRole = ACTION_REQUIRED_ROLE[actionType];
        if (!requiredRole) {
            return { ok: false, error: 'UNKNOWN_CREW_ACTION', actionType };
        }
        if (peer.roleId !== requiredRole) {
            return {
                ok: false,
                error: 'ROLE_UNAUTHORIZED',
                expectedRole: requiredRole,
                actualRole: peer.roleId
            };
        }

        let result = null;
        if (actionType === 'pilot_input') {
            this.latestPilotControls = {
                thrust: clampFinite(action.thrust ?? 1.0, 0, 1.5, 1.0),
                rollInput: clampFinite(action.rollInput ?? 0, -2, 2, 0),
                compressShield: Boolean(action.compressShield),
                releaseJump: Boolean(action.releaseJump)
            };
            result = { ...this.latestPilotControls };
        } else if (actionType === 'engineer_retune') {
            result = this.crewController?.engineerRetune?.({
                delta: clampFinite(action.delta ?? 0, -6, 6, 0),
                mode: action.mode || null,
                tuning: Array.isArray(action.tuning) ? action.tuning : null
            });
        } else if (actionType === 'engineer_power') {
            result = this.crewController?.setPowerAllocation?.(action.allocation || {});
        } else if (actionType === 'engineer_repair') {
            result = this.crewController?.repairComponent?.(action.instanceID || null, clampFinite(action.amount ?? 25, 1, 100, 25));
        } else if (actionType === 'gunner_fire') {
            result = this.crewController?.fireTurret?.({
                targetObstacleId: action.targetObstacleId || null,
                power: clampFinite(action.power ?? 1.0, 0.25, 3.0, 1.0)
            });
        } else if (actionType === 'security_deploy') {
            result = this.crewController?.deploySecurityResponse?.(
                action.crisisId || null,
                clampFinite(action.strength ?? 1.0, 0.1, 5.0, 1.0)
            );
        } else if (actionType === 'navigator_scan') {
            result = this.crewController?.getNavigationBrief?.() || {};
        }

        const packet = this._emitPacket(SYNC_PACKET_TYPES.CREW_ACTION, {
            peerId: id,
            roleId: peer.roleId,
            actionType,
            result
        });

        return { ok: true, actionType, roleId: peer.roleId, result, packet };
    }

    configureIntercomVoice(peerId, { channel = null, accessibilityBypass = null, muted = null } = {}) {
        const peer = this.peers.get(String(peerId || ''));
        if (!peer) return { ok: false, error: 'UNKNOWN_PEER' };
        if (channel && INTERCOM_CHANNELS.includes(channel)) {
            peer.channel = channel;
        }
        if (accessibilityBypass !== null && accessibilityBypass !== undefined) {
            peer.accessibilityBypass = Boolean(accessibilityBypass);
        }
        if (muted !== null && muted !== undefined) {
            peer.muted = Boolean(muted);
        }
        this._applyVoiceConfigToVoip(peer);
        return { ok: true, peer: { ...peer } };
    }

    sendIntercomCallout(peerId, text = '', { channel = null } = {}) {
        const id = String(peerId || '');
        const peer = this.peers.get(id);
        if (!peer) return { ok: false, error: 'UNKNOWN_PEER' };
        const resolvedChannel = INTERCOM_CHANNELS.includes(channel) ? channel : peer.channel;
        const cleanText = String(text || '').slice(0, 500);

        const callout = this.crewController?.emitCommsCallout
            ? this.crewController.emitCommsCallout({
                speakerRole: peer.roleId,
                speakerName: peer.displayName,
                text: cleanText,
                species: peer.species,
                formation: peer.formation
            })
            : {
                speakerRole: peer.roleId,
                speakerName: peer.displayName,
                text: cleanText,
                voiceProfile: peer.voiceProfile
            };
        callout.channel = resolvedChannel;
        callout.accessibilityBypass = peer.accessibilityBypass;

        const targetScope = resolvedChannel === 'ship_intercom' ? 'crew' : 'all';
        const packet = this._emitPacket(SYNC_PACKET_TYPES.INTERCOM_VOICE, {
            peerId: id,
            callout
        }, { targetScope, channel: resolvedChannel });

        return { ok: true, channel: resolvedChannel, callout, packet };
    }

    registerRemoteRival({ rivalId, peerId, name = null, engineMode = 'Ionian', u = 0, speed = 280 } = {}) {
        const pid = String(peerId || rivalId || '').trim();
        if (!pid) return { ok: false, error: 'INVALID_RIVAL_ID' };
        const rec = {
            rivalId: String(rivalId || pid),
            peerId: pid,
            name: String(name || `Rival ${pid}`),
            engineMode: String(engineMode || 'Ionian'),
            u: clampFinite(u, 0, 1, 0),
            theta: 0,
            speed: clampFinite(speed, 0, 1500, 280),
            harmonyScore: 1.0,
            finished: false,
            finishTime: null,
            lastUpdated: Date.now()
        };
        this.remoteRivals.set(pid, rec);
        return { ok: true, rival: rec };
    }

    ingestRivalTelemetry(peerId, telemetry = {}) {
        const pid = String(peerId || '').trim();
        if (!pid) return { ok: false, error: 'INVALID_PEER_ID' };
        const existing = this.remoteRivals.get(pid) || this.registerRemoteRival({ peerId: pid }).rival;
        existing.u = clampFinite(telemetry.u ?? existing.u, 0, 1, existing.u);
        existing.theta = clampFinite(telemetry.theta ?? existing.theta, -Math.PI * 100, Math.PI * 100, existing.theta);
        existing.speed = clampFinite(telemetry.forwardSpeed ?? telemetry.speed ?? existing.speed, 0, 1500, existing.speed);
        existing.harmonyScore = clampFinite(telemetry.harmonyScore ?? existing.harmonyScore, 0, 1, existing.harmonyScore);
        if (telemetry.finished || existing.u >= 0.995) {
            existing.finished = true;
            if (existing.finishTime === null) {
                existing.finishTime = clampFinite(telemetry.finishTime ?? this.raceScene?.elapsedRaceTime ?? 0, 0, 86400, 0);
            }
        }
        existing.lastUpdated = Date.now();
        return { ok: true, rival: existing };
    }

    /**
     * Enforces transport trust-boundary checks on inbound network packets (JSON parsing, byte cap,
     * allow-listed `SYNC_PACKET_TYPES`, and sender identity binding).
     */
    receivePacket(fromPeerId, rawPacket) {
        const pid = String(fromPeerId || '').trim();
        if (!pid) {
            this.droppedPackets++;
            return { ok: false, error: 'MISSING_SENDER' };
        }

        let parsed = rawPacket;
        if (typeof rawPacket === 'string') {
            if (rawPacket.length > this.maxPacketBytes) {
                this.droppedPackets++;
                Logger.warn(`MultiplayerCrewRaceSync: Dropped oversized packet from ${pid}.`);
                return { ok: false, error: 'PACKET_OVERSIZED' };
            }
            try {
                parsed = JSON.parse(rawPacket);
            } catch {
                this.droppedPackets++;
                Logger.warn(`MultiplayerCrewRaceSync: Dropped malformed JSON packet from ${pid}.`);
                return { ok: false, error: 'MALFORMED_JSON' };
            }
        }

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            this.droppedPackets++;
            return { ok: false, error: 'INVALID_PACKET_SHAPE' };
        }
        const serializedLen = JSON.stringify(parsed).length;
        if (serializedLen > this.maxPacketBytes) {
            this.droppedPackets++;
            return { ok: false, error: 'PACKET_OVERSIZED' };
        }
        if (!ALLOWED_PACKET_SET.has(parsed.type)) {
            this.droppedPackets++;
            Logger.warn(`MultiplayerCrewRaceSync: Dropped disallowed packet type '${parsed.type}' from ${pid}.`);
            return { ok: false, error: 'DISALLOWED_PACKET_TYPE' };
        }

        const payload = parsed.payload || {};
        if (parsed.type === SYNC_PACKET_TYPES.CREW_ACTION) {
            return this.submitCrewAction(pid, payload);
        }
        if (parsed.type === SYNC_PACKET_TYPES.RIVAL_TELEMETRY) {
            return this.ingestRivalTelemetry(pid, payload);
        }
        if (parsed.type === SYNC_PACKET_TYPES.INTERCOM_VOICE) {
            return this.sendIntercomCallout(pid, payload.text || '', { channel: payload.channel || null });
        }
        if (parsed.type === SYNC_PACKET_TYPES.PEER_DISCONNECT) {
            return this.handlePeerDisconnect(pid, { reason: payload.reason || 'remote_disconnect' });
        }
        if (parsed.type === SYNC_PACKET_TYPES.PEER_RECONNECT) {
            return this.reconnectPeer(pid);
        }
        return { ok: true, type: parsed.type, receivedFrom: pid };
    }

    getCrewRoster() {
        const crew = this.ship?.crew || {};
        return Object.entries(crew).map(([roleId, slot]) => ({
            roleId,
            title: slot.role?.title || roleId,
            occupantId: slot.occupantId,
            isAI: Boolean(slot.isAI),
            characterTier: slot.characterTier || (slot.isAI ? 'Chorus' : 'Grunt'),
            active: Boolean(slot.active)
        }));
    }

    stepSynchronizedRace(dt = 1 / 30, localPilotOverride = null) {
        this.tickCounter++;
        const pilotControls = localPilotOverride ? { ...this.latestPilotControls, ...localPilotOverride } : this.latestPilotControls;

        let hudSnapshot = null;
        if (this.raceScene?.step) {
            hudSnapshot = this.raceScene.step(dt, pilotControls);
        } else if (this.crewController?.step) {
            hudSnapshot = this.crewController.step(dt, pilotControls);
        }

        // Advance registered remote rivals smoothly between network frames using their synced speed
        const trackLen = this.raceScene?.wormholeEnv?.length || 1200;
        for (const rival of this.remoteRivals.values()) {
            if (!rival.finished && (!this.raceScene || this.raceScene.phase === 'racing')) {
                rival.u = Math.min(1.0, rival.u + (rival.speed * dt) / Math.max(100, trackLen));
                if (rival.u >= 0.995) {
                    rival.finished = true;
                    rival.finishTime = this.raceScene?.elapsedRaceTime ?? this.tickCounter * dt;
                }
            }
        }

        const standings = [
            ...(hudSnapshot?.standings || []),
            ...Array.from(this.remoteRivals.values()).map(r => ({
                id: r.rivalId,
                name: r.name,
                isPlayer: false,
                isRemotePeer: true,
                u: r.u,
                finished: r.finished,
                finishTime: r.finishTime
            }))
        ].sort((a, b) => {
            if (a.finished && b.finished) return (a.finishTime || 0) - (b.finishTime || 0);
            if (a.finished) return -1;
            if (b.finished) return 1;
            return b.u - a.u;
        });

        const snapshot = {
            tick: this.tickCounter,
            phase: this.raceScene?.phase || 'racing',
            elapsedRaceTime: this.raceScene?.elapsedRaceTime || 0,
            crewRoster: this.getCrewRoster(),
            crewPactId: this.ship?.crewPact?.id || null,
            playerTelemetry: hudSnapshot?.playerTelemetry || this.raceScene?.playerFlight?.getTelemetry?.() || null,
            rivals: Array.from(this.remoteRivals.values()),
            standings
        };

        this.snapshots.push(snapshot);
        if (this.snapshots.length > 30) this.snapshots.shift();
        this._emitPacket(SYNC_PACKET_TYPES.RACE_STATE_SNAPSHOT, snapshot, { channel: 'race_open' });

        return snapshot;
    }

    broadcastInteriorState(peerId, interiorState = {}) {
        const id = String(peerId || '');
        const clean = {
            peerId: id,
            roomId: String(interiorState.roomId || 'interior_helm'),
            pos: Array.isArray(interiorState.pos) ? interiorState.pos.slice(0, 3).map(v => Number(v) || 0) : [0, 0, 0],
            yaw: Number(interiorState.yaw) || 0,
            seatedConsoleId: interiorState.seatedConsoleId || null,
            magBootsEnabled: Boolean(interiorState.magBootsEnabled),
            magGlovesEnabled: Boolean(interiorState.magGlovesEnabled)
        };
        this.interiorStates.set(id, clean);
        return this._emitPacket(SYNC_PACKET_TYPES.CREW_INTERIOR_STATE, clean);
    }

    broadcastNodeRepair(peerId, { nodeId, integrity = 1.0, repaired = true } = {}) {
        const id = String(peerId || '');
        const payload = {
            peerId: id,
            nodeId: String(nodeId || ''),
            integrity: clampFinite(integrity, 0, 1, 1),
            repaired: Boolean(repaired)
        };
        return this._emitPacket(SYNC_PACKET_TYPES.NODE_REPAIR_EVENT, payload);
    }

    /**
     * Filters telemetry per peer so crew in windowless rooms (Engine Room, Security, Corridors)
     * receive slim interior-focused telemetry instead of heavy external tunnel wave data.
     */
    buildPeerTelemetrySnapshot(peerId) {
        const id = String(peerId || '');
        const peer = this.peers.get(id);
        const interior = this.interiorStates.get(id);
        const roomId = interior?.roomId
            || this.raceScene?.shipInterior?.crewMembers?.get?.(id)?.currentRoomId
            || (peer?.roleId === 'engineer' ? 'interior_engineering' : peer?.roleId === 'marine_security' ? 'interior_security' : 'interior_helm');
        const windowed = roomId === 'interior_helm' || roomId === 'interior_tactical';

        const flightTel = this.raceScene?.playerFlight?.getTelemetry?.() || {};
        const shipInteriorSnap = this.raceScene?.shipInterior?.getSnapshot?.(id) || null;

        if (!windowed) {
            return {
                peerId: id,
                telemetryTier: 'interior_slim',
                omittedExteriorTunnel: true,
                roomId,
                engineMode: this.raceScene?.playerFlight?.engineMode || this.ship?.engineMode || 'Ionian',
                harmonyScore: flightTel.harmonyScore ?? 1,
                forwardSpeed: flightTel.forwardSpeed ?? 0,
                fuelLevel: flightTel.fuelLevel ?? 100,
                dampening: this.raceScene?.shipInterior?.evaluateRoomDampening?.(roomId, {
                    vortexActive: !flightTel.ejected,
                    vortexHarmony: flightTel.harmonyScore ?? 1
                }) || null,
                damagedOrUnpiped: shipInteriorSnap?.damagedOrUnpiped || [],
                crewInteriorPositions: Array.from(this.interiorStates.values())
            };
        }

        return {
            peerId: id,
            telemetryTier: 'exterior_full',
            omittedExteriorTunnel: false,
            roomId,
            playerTelemetry: flightTel,
            rivals: Array.from(this.remoteRivals.values()),
            crewInteriorPositions: Array.from(this.interiorStates.values())
        };
    }

    /**
     * Stage 16.2: Proposes a deterministic state hash for 3-peer P2P consensus on a given tick.
     */
    proposeConsensusState(tick, stateObj = {}) {
        const t = Math.trunc(Number(tick) || 0);
        const stateHash = computeStateHash(stateObj);
        const voteResult = this.submitConsensusVote({
            peerId: this.localPeerId,
            tick: t,
            stateHash,
            state: stateObj
        });
        this._emitPacket(SYNC_PACKET_TYPES.CONSENSUS_PROPOSAL, {
            tick: t,
            stateHash,
            peerId: this.localPeerId
        }, { channel: 'race_open' });
        return { ...voteResult, stateHash };
    }

    /**
     * Stage 16.2: Submits a peer's state hash vote for a tick, evaluates 2-of-3 quorum,
     * detects desyncs, and resolves conflicts by majority hash.
     */
    submitConsensusVote({ peerId, tick, stateHash, state = null } = {}) {
        const id = String(peerId || '').trim();
        if (!id) return { ok: false, error: 'INVALID_PEER_ID' };
        const t = Math.trunc(Number(tick) || 0);
        const hash = String(stateHash || '').trim();
        if (!hash) return { ok: false, error: 'INVALID_STATE_HASH' };

        let round = this.consensusRounds.get(t);
        if (!round) {
            round = {
                tick: t,
                votesByPeer: new Map(),
                statesByHash: new Map(),
                resolvedHash: null,
                desyncDetected: false
            };
            this.consensusRounds.set(t, round);
        }

        round.votesByPeer.set(id, hash);
        if (state !== null && !round.statesByHash.has(hash)) {
            round.statesByHash.set(hash, state);
        }

        const counts = new Map();
        for (const h of round.votesByPeer.values()) {
            counts.set(h, (counts.get(h) || 0) + 1);
        }

        round.desyncDetected = counts.size > 1;

        let bestHash = null;
        let bestCount = 0;
        for (const [h, c] of counts.entries()) {
            if (c > bestCount) {
                bestCount = c;
                bestHash = h;
            }
        }

        const quorumReached = bestCount >= this.consensusQuorum;
        if (quorumReached) {
            round.resolvedHash = bestHash;
        }

        return {
            ok: true,
            tick: t,
            quorumReached,
            consensusHash: round.resolvedHash,
            desyncDetected: round.desyncDetected,
            voteCount: round.votesByPeer.size
        };
    }

    /**
     * Stage 16.2: Returns the 3-peer consensus status and any conflicting peers for a tick.
     */
    getConsensusStatus(tick) {
        const t = Math.trunc(Number(tick) || 0);
        const round = this.consensusRounds.get(t);
        if (!round) {
            return {
                tick: t,
                quorumReached: false,
                consensusHash: null,
                desyncDetected: false,
                voteCounts: {},
                conflictingPeers: [],
                resolvedState: null
            };
        }

        const voteCounts = {};
        for (const h of round.votesByPeer.values()) {
            voteCounts[h] = (voteCounts[h] || 0) + 1;
        }

        const conflictingPeers = [];
        if (round.resolvedHash) {
            for (const [peerId, h] of round.votesByPeer.entries()) {
                if (h !== round.resolvedHash) conflictingPeers.push(peerId);
            }
        }

        return {
            tick: t,
            quorumReached: Boolean(round.resolvedHash),
            consensusHash: round.resolvedHash,
            desyncDetected: round.desyncDetected,
            voteCounts,
            conflictingPeers,
            resolvedState: round.resolvedHash ? (round.statesByHash.get(round.resolvedHash) ?? null) : null
        };
    }
}
