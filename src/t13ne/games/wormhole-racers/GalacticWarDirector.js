/**
 * @module Games/WormholeRacers/GalacticWarDirector
 * @description Stage 16.3 Galactic War Arcs Director.
 * Manages faction frontlines, war escalation/de-escalation, sector control shifts,
 * and race/campaign hooks for Wormhole Racers.
 */

export const WAR_PHASES = Object.freeze([
    { id: 'cold_war', minEscalation: 0 },
    { id: 'skirmish', minEscalation: 25 },
    { id: 'open_war', minEscalation: 60 },
    { id: 'total_war', minEscalation: 85 }
]);

function clamp(v, min, max) {
    const n = Number(v);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
}

export class GalacticWarDirector {
    constructor({ initialEscalation = 15, factions = [], sectors = [] } = {}) {
        this.escalation = clamp(initialEscalation, 0, 100);
        this.factions = new Map();
        this.sectors = new Map();
        this.history = [];

        for (const f of factions) this.registerFaction(f);
        for (const s of sectors) this.registerSector(s);
    }

    registerFaction({ id, name = id, strength = 50, aggression = 0.5 } = {}) {
        const fid = String(id || '').trim();
        if (!fid) return null;
        const record = {
            id: fid,
            name: String(name || fid),
            strength: clamp(strength, 0, 100),
            aggression: clamp(aggression, 0, 1)
        };
        this.factions.set(fid, record);
        return record;
    }

    registerSector({ id, name = id, controllerId = null, contestedBy = [], controlScore = 60, neighbors = [] } = {}) {
        const sid = String(id || '').trim();
        if (!sid) return null;
        const record = {
            id: sid,
            name: String(name || sid),
            controllerId: controllerId ? String(controllerId) : null,
            contestedBy: Array.isArray(contestedBy) ? contestedBy.map(String) : [],
            controlScore: clamp(controlScore, 0, 100),
            neighbors: Array.isArray(neighbors) ? neighbors.map(String) : []
        };
        this.sectors.set(sid, record);
        return record;
    }

    getWarPhase() {
        let phase = WAR_PHASES[0].id;
        for (const p of WAR_PHASES) {
            if (this.escalation >= p.minEscalation) phase = p.id;
        }
        return phase;
    }

    escalateWar(amount = 10, reason = 'conflict') {
        const prev = this.escalation;
        this.escalation = clamp(this.escalation + Math.abs(Number(amount) || 0), 0, 100);
        const event = { type: 'escalate', from: prev, to: this.escalation, phase: this.getWarPhase(), reason };
        this.history.push(event);
        return event;
    }

    deescalateWar(amount = 10, reason = 'truce') {
        const prev = this.escalation;
        this.escalation = clamp(this.escalation - Math.abs(Number(amount) || 0), 0, 100);
        const event = { type: 'deescalate', from: prev, to: this.escalation, phase: this.getWarPhase(), reason };
        this.history.push(event);
        return event;
    }

    /**
     * Shifts control of a sector toward/away from a faction.
     * If controlScore drops to 0, ownership flips to the attacking faction.
     */
    shiftSectorControl(sectorId, attackingFactionId, pressureDelta = 25) {
        const sector = this.sectors.get(String(sectorId || ''));
        if (!sector) return { ok: false, error: 'UNKNOWN_SECTOR' };
        const attacker = String(attackingFactionId || '').trim();
        if (!attacker) return { ok: false, error: 'UNKNOWN_FACTION' };

        const delta = Math.abs(Number(pressureDelta) || 0);
        let flipped = false;

        if (sector.controllerId === attacker) {
            sector.controlScore = clamp(sector.controlScore + delta, 0, 100);
        } else {
            sector.controlScore = sector.controlScore - delta;
            if (!sector.contestedBy.includes(attacker)) {
                sector.contestedBy.push(attacker);
            }
            if (sector.controlScore <= 0) {
                const previousController = sector.controllerId;
                sector.controllerId = attacker;
                sector.controlScore = clamp(Math.abs(sector.controlScore) || 35, 15, 100);
                sector.contestedBy = previousController ? [previousController] : [];
                flipped = true;
            }
        }

        return {
            ok: true,
            sectorId: sector.id,
            controllerId: sector.controllerId,
            controlScore: sector.controlScore,
            flipped
        };
    }

    /**
     * Returns all frontline sectors (contested or bordering a rival-controlled sector).
     */
    getFrontlines() {
        const frontlines = [];
        for (const sector of this.sectors.values()) {
            const hasRivalNeighbor = sector.neighbors.some(nid => {
                const n = this.sectors.get(nid);
                return n && n.controllerId && sector.controllerId && n.controllerId !== sector.controllerId;
            });
            if (sector.contestedBy.length > 0 || hasRivalNeighbor) {
                frontlines.push({
                    sectorId: sector.id,
                    controllerId: sector.controllerId,
                    contestedBy: [...sector.contestedBy],
                    controlScore: sector.controlScore,
                    isBorderFrontline: hasRivalNeighbor
                });
            }
        }
        return frontlines;
    }

    /**
     * Campaign/Race hook: applies a race outcome to the galactic war state.
     */
    applyRaceOutcome({ sectorId, winnerFactionId, loserFactionId = null, margin = 1 } = {}) {
        const shift = this.shiftSectorControl(sectorId, winnerFactionId, 15 + clamp(margin, 0, 5) * 5);
        if (!shift.ok) return shift;

        if (shift.flipped) {
            this.escalateWar(12, `sector_flip:${sectorId}`);
        } else if (loserFactionId && winnerFactionId !== loserFactionId) {
            this.escalateWar(4, `skirmish:${sectorId}`);
        }

        return {
            ...shift,
            warPhase: this.getWarPhase(),
            escalation: this.escalation
        };
    }

    /**
     * Returns race gameplay modifiers for a given sector based on war phase and frontline status.
     */
    getRaceModifiers(sectorId) {
        const sector = this.sectors.get(String(sectorId || ''));
        const phase = this.getWarPhase();
        const isContested = Boolean(sector && sector.contestedBy.length > 0);
        const hazardMultiplier = phase === 'total_war' ? 1.5 : phase === 'open_war' ? 1.3 : phase === 'skirmish' ? 1.15 : 1.0;

        return {
            sectorId: sector?.id || null,
            warPhase: phase,
            isContested,
            hazardMultiplier,
            bountyMultiplier: isContested ? hazardMultiplier * 1.25 : hazardMultiplier
        };
    }
}
