/**
 * @module Games/WormholeRacers/RacingOrdealBridge
 * @description Stage 8.3 Idempotent Bridge connecting real-time Wormhole Racers
 * simulation observations (out-of-mode instability spikes, wall ejections, obstacle
 * impacts, stage completions, finish placement) into authoritative T13Session
 * Ordeal, Hitch, Wound, Plot, and Wealth Sway commands.
 */
import T13SwayPurse from '../../modules/mechanics/T13SwayPurse.js';

export class RacingOrdealBridge {
    /**
     * @param {object|null} [session=null] Optional T13Session instance.
     * @param {object} [options]
     */
    constructor(session = null, options = {}) {
        this.session = session;
        this.actorId = options.actorId || this._resolveAuthorityActorId(session);
        this.targetCharacterId = options.characterId || null;
        this.targetDescendantId = options.descendantId || null;
        this.plotId = options.plotId || null;
        this.stakes = options.stakes || 'Medium';

        this.appliedEventKeys = new Set();
        this.auditLog = [];
        this.rewardsPurse = new T13SwayPurse({ Wealth: 0 });
        this.completedStages = 0;
        this.ordealActive = false;
        this.ordealResolved = false;
    }

    _resolveAuthorityActorId(session) {
        if (!session) return 'system';
        const proj = typeof session.getProjection === 'function' ? session.getProjection({ role: 'referee' }) : null;
        const actors = proj?.actors || {};
        for (const [id, info] of Object.entries(actors)) {
            if (info?.role === 'referee' || info?.role === 'system') return id;
        }
        return 'system';
    }

    _canDispatchAuthority() {
        if (!this.session || typeof this.session.dispatch !== 'function') return false;
        const role = typeof this.session.getActorRole === 'function' ? this.session.getActorRole(this.actorId) : null;
        return role === 'referee' || role === 'system';
    }

    _dispatch(eventKey, type, payload = {}) {
        if (!this._canDispatchAuthority()) {
            return { ok: false, skipped: true, reason: 'NO_AUTHORITY_SESSION' };
        }
        const res = this.session.dispatch({
            id: eventKey,
            sessionId: this.session.sessionId,
            actorId: this.actorId,
            expectedRevision: this.session.revision,
            type,
            payload
        });
        return res;
    }

    startRaceOrdeal({ raceId = 'wormhole-race-1', stakes = this.stakes, numStages = 3, terrain = 'Confined', participants = null } = {}) {
        this.stakes = stakes;
        const key = `race-ordeal-start:${raceId}`;
        if (this.appliedEventKeys.has(key)) {
            return { duplicate: true, eventKey: key };
        }
        this.appliedEventKeys.add(key);

        let sessionResult = null;
        const state = this.session?.getProjection?.({ role: 'referee' });
        if (this._canDispatchAuthority() && !state?.table?.activeOrdeal) {
            sessionResult = this._dispatch(key, 'Ordeal:Start', {
                stakes,
                numStages,
                terrain,
                ...(Array.isArray(participants) ? { participants } : {})
            });
            if (sessionResult?.ok) this.ordealActive = true;
        }

        const entry = { eventKey: key, type: 'ordeal-started', raceId, stakes, numStages, sessionResult };
        this.auditLog.push(entry);
        return entry;
    }

    /**
     * Coalesces and applies one idempotent simulation observation into T13Session + local ledger.
     */
    recordObservation(obs = {}) {
        const eventKey = String(obs.eventKey || `${obs.type}:${obs.stageIndex ?? obs.tick ?? this.auditLog.length}`);
        if (this.appliedEventKeys.has(eventKey)) {
            return { ok: true, duplicate: true, eventKey };
        }
        this.appliedEventKeys.add(eventKey);

        const type = String(obs.type || 'observation');
        let sessionResult = null;
        const state = this.session?.getProjection?.({ role: 'referee' });
        const targetId = obs.targetId || this.targetDescendantId || this.targetCharacterId;
        const hasCharTarget = Boolean(targetId && state?.characters?.[targetId]);
        const hasDescTarget = Boolean(targetId && state?.descendants?.[targetId]);

        if (type === 'out-of-mode-spike' || type === 'wall-breach-ejection' || type === 'obstacle-collision' || type === 'weapon-hit') {
            if (this._canDispatchAuthority() && (hasCharTarget || hasDescTarget)) {
                if (type === 'wall-breach-ejection' || type === 'obstacle-collision' || type === 'weapon-hit') {
                    sessionResult = this._dispatch(eventKey, 'Wound:Apply', {
                        targetType: hasDescTarget ? 'descendant' : 'character',
                        targetId,
                        ...(hasCharTarget ? { characterId: targetId } : {}),
                        stakes: this.stakes,
                        totalPips: Number(obs.totalPips) || (type === 'wall-breach-ejection' ? 14 : 8),
                        damageType: obs.damageType || 'HarmonicShear',
                        ...(obs.componentId ? { targetSlot: obs.componentId } : {})
                    });
                } else {
                    sessionResult = this._dispatch(eventKey, 'Hitch:Evaluate', {
                        targetType: hasDescTarget ? 'descendant' : 'character',
                        targetId,
                        ...(hasCharTarget ? { characterId: targetId } : {}),
                        bane: 2,
                        facet: 'Craft',
                        triggered: true,
                        triggers: ['out-of-mode-instability'],
                        observedTriggers: ['out-of-mode-instability']
                    });
                }
            }
        } else if (type === 'stage-completed') {
            this.completedStages++;
            this.rewardsPurse.add('Wealth', Number(obs.stageWealthReward) || 2);
            if (this._canDispatchAuthority() && state?.table?.activeOrdeal) {
                sessionResult = this._dispatch(eventKey, 'Ordeal:AdvanceRound', {});
            }
        } else if (type === 'race-finished') {
            const placement = Math.max(1, Number(obs.placement) || 1);
            const prizeWealth = Number.isFinite(obs.wealthReward)
                ? Number(obs.wealthReward)
                : Math.max(2, (5 - placement) * 5);
            this.rewardsPurse.add('Wealth', prizeWealth);

            if (this._canDispatchAuthority()) {
                if (state?.table?.activeOrdeal) {
                    sessionResult = this._dispatch(eventKey, 'Ordeal:Resolve', {
                        outcome: placement === 1 ? 'Victory' : 'Completed'
                    });
                    if (sessionResult?.ok) {
                        this.ordealActive = false;
                        this.ordealResolved = true;
                    }
                }
                if (this.plotId && state?.plots?.[this.plotId]) {
                    this._dispatch(`${eventKey}:plot`, 'Plot:Update', {
                        plotId: this.plotId,
                        status: placement === 1 ? 'Resolved' : 'Active'
                    });
                }
            }
        }

        const record = {
            eventKey,
            type,
            detail: obs.detail || {},
            sessionResult
        };
        this.auditLog.push(record);
        return { ok: true, duplicate: false, record };
    }

    getAuditLog() {
        return [...this.auditLog];
    }

    getAppliedEventKeys() {
        return [...this.appliedEventKeys];
    }

    getRewardsPurse() {
        return this.rewardsPurse;
    }
}
