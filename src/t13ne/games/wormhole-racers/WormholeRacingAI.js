/**
 * @module Games/WormholeRacers/WormholeRacingAI
 * @description Driven-personality Racing AI for NPC opponents in Wormhole Racers.
 * Derives per-racer behavior modifiers (`aggression`, `reflexes`, `planning`, `precision`,
 * `defense`, `riskTaking`, `cooperation`) from Name Geometry, I-Ching Hexagrams/Trigrams,
 * Psychosocial State Machine state, and explicit overrides, then drives real throttle,
 * circumferential steering, obstacle squeeze/jump evasion, jump-cancel timing, proactive
 * harmonic retuning, and shield interference / weapons fire every race step.
 */

import { computeCanonicalGeometry, deriveGeometryBehaviorWeights } from '../../modules/mechanics/T13GeometryRuntime.js';
import { deriveIChingFromFacets, deriveIChingBehaviorBiases } from '../../modules/mechanics/T13IChingRuntime.js';
import { SHIPS_ROSTER_NAMES_DEFAULT } from './aiRosterDefaults.js';

function clampUnit(v, fallback = 0.5) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(1, Math.max(0, Number(n.toFixed(3))));
}

function normalizeAngleDiff(targetTheta, currentTheta) {
    let diff = (targetTheta - currentTheta) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
}

function classifyStyleLabel(mods) {
    if (mods.aggression >= 0.72 && mods.riskTaking >= 0.68) return 'Relentless Charger';
    if (mods.planning >= 0.72 && mods.precision >= 0.7) return 'Precision Strategist';
    if (mods.defense >= 0.72 && mods.cooperation >= 0.65) return 'Defensive Drafter';
    if (mods.reflexes >= 0.74 && mods.riskTaking >= 0.64) return 'Acrobatic Skimmer';
    if (mods.cooperation >= 0.74) return 'Team-Line Tactician';
    if (mods.aggression >= 0.7) return 'Hard Blocker';
    return 'All-Rounder Contender';
}

/**
 * Derives normalized AI racing behavior modifiers (0..1) from Geometry + I-Ching + Psychosocial State.
 */
export function deriveRacerAIProfile({
    name = 'Rival Pilot',
    species = 'human',
    role = 'pilot',
    leagueTier = 'orbital',
    psychosocialState = null,
    psychosocialAdapter = null,
    characterId = null,
    customModifiers = null
} = {}) {
    const cleanName = String(name || 'Rival Pilot');
    const geometry = computeCanonicalGeometry(cleanName);
    const geoWeights = deriveGeometryBehaviorWeights(geometry);
    const iching = deriveIChingFromFacets({
        name: cleanName,
        species,
        role,
        geometryNumber: geometry.GeometryNumber,
        seed: geometry.GeoHarmonics?.key || 1
    });
    const icBiases = deriveIChingBehaviorBiases(iching).biases;

    const mods = {
        aggression: clampUnit(geoWeights.aggression + icBiases.aggression),
        reflexes: clampUnit(geoWeights.reflexes + icBiases.reflexes),
        planning: clampUnit(geoWeights.planning + icBiases.planning),
        precision: clampUnit(geoWeights.precision + icBiases.precision),
        defense: clampUnit(geoWeights.defense + icBiases.defense),
        riskTaking: clampUnit(geoWeights.riskTaking + icBiases.riskTaking),
        cooperation: clampUnit(geoWeights.cooperation + icBiases.cooperation)
    };

    // Fold live Psychosocial State Machine behavioral biases if provided
    let psIntent = psychosocialState?.behavioralIntent || null;
    if (!psIntent && psychosocialAdapter && characterId) {
        psIntent = psychosocialAdapter.machine?.getCharacterState?.(characterId)?.behavioralIntent || null;
    }
    if (psIntent) {
        if (Number.isFinite(psIntent.racingAggression)) {
            mods.aggression = clampUnit(mods.aggression * 0.65 + psIntent.racingAggression * 0.35);
        }
        if (Number.isFinite(psIntent.cooperationBias)) {
            mods.cooperation = clampUnit(mods.cooperation * 0.65 + psIntent.cooperationBias * 0.35);
        }
        if (Number.isFinite(psIntent.defensiveBias)) {
            mods.defense = clampUnit(mods.defense * 0.65 + psIntent.defensiveBias * 0.35);
        }
    }

    // Apply League tier pacing multiplier subtly without flattening personality
    if (leagueTier === 'core' || leagueTier === 'galactic') {
        mods.precision = clampUnit(mods.precision + 0.08);
        mods.reflexes = clampUnit(mods.reflexes + 0.06);
    } else if (leagueTier === 'rim') {
        mods.aggression = clampUnit(mods.aggression + 0.08);
        mods.riskTaking = clampUnit(mods.riskTaking + 0.06);
    }

    // Explicit caller overrides (from story module / settings / tests)
    if (customModifiers && typeof customModifiers === 'object') {
        for (const key of ['aggression', 'reflexes', 'planning', 'precision', 'defense', 'riskTaking', 'cooperation']) {
            if (customModifiers[key] !== undefined && Number.isFinite(Number(customModifiers[key]))) {
                mods[key] = clampUnit(customModifiers[key]);
            }
        }
    }

    const styleLabel = classifyStyleLabel(mods);

    return {
        pilotName: cleanName,
        species,
        role,
        leagueTier,
        styleLabel,
        modifiers: mods,
        internalSeeds: {
            geometryNumber: geometry.GeometryNumber,
            hexagramNumber: iching.hexagramNumber
        }
    };
}

export class WormholeRacerAIController {
    constructor(options = {}) {
        this.profile = options.profile || deriveRacerAIProfile(options);
        this.modifiers = { ...this.profile.modifiers };
        this.styleLabel = this.profile.styleLabel;
        this._jumpHoldTimer = 0;
        this._jumpCooldown = 0;
        this._retuneCooldown = 0;
        this._fireCooldown = 0;
        this._preferredTheta = Number.isFinite(options.preferredTheta) ? options.preferredTheta : 0;
    }

    applyModifierOverrides(partial = {}) {
        for (const key of Object.keys(this.modifiers)) {
            if (partial[key] !== undefined && Number.isFinite(Number(partial[key]))) {
                this.modifiers[key] = clampUnit(partial[key]);
            }
        }
        this.styleLabel = classifyStyleLabel(this.modifiers);
        this.profile.modifiers = { ...this.modifiers };
        this.profile.styleLabel = this.styleLabel;
        return this.profile;
    }

    /**
     * Computes live flight + crew station control inputs for this NPC racer step.
     */
    computeControls({
        flight,
        crew = null,
        env,
        playerFlight = null,
        opponents = [],
        navDirective = null,
        crewDynamics = null,
        dt = 1 / 60,
        elapsedTime = 0,
        allowWeapons = false
    } = {}) {
        const m = this.modifiers;
        this._jumpCooldown = Math.max(0, this._jumpCooldown - dt);
        this._retuneCooldown = Math.max(0, this._retuneCooldown - dt);
        this._fireCooldown = Math.max(0, this._fireCooldown - dt);

        if (!flight || !env) {
            return { thrust: 0.78, rollInput: 0, compressShield: false };
        }

        const navSync = crewDynamics?.interactionSummary?.stationSync?.pilotNavigatorSync ?? 1.0;
        const resolvedNav = navDirective || crewDynamics?.lastNavDirective || null;

        // 1. Planning lookahead along tunnel progression u (extended when Navigator sync is high)
        const lookahead = (0.03 + m.planning * 0.09) * (0.85 + 0.15 * navSync);
        const curState = env.getStateAt(flight.u);
        const aheadState = env.getStateAt(Math.min(1, flight.u + lookahead));

        // Choose lane: honor Navigator recommendation if aligned, else Pilot risk/precision preference
        const lanes = Array.isArray(curState?.lanes) ? curState.lanes : [];
        let chosenLane = (resolvedNav?.recommendedLaneId && lanes.find(l => l.id === resolvedNav.recommendedLaneId))
            || lanes.find(l => l.shieldHold !== false)
            || lanes[0]
            || { id: 'firm' };
        if (!resolvedNav && m.riskTaking >= 0.65) {
            const fastLane = lanes.find(l => l.surface === 'fast' && l.shieldHold !== false);
            if (fastLane) chosenLane = fastLane;
        }

        // 2. Check upcoming obstacles & compute reflex dodge / shield jump
        let targetTheta = this._preferredTheta + Math.sin(elapsedTime * (0.4 + m.riskTaking * 0.5)) * (1 - m.precision) * 0.9;
        let compressShield = false;
        let obstacleAhead = null;

        if (resolvedNav?.avoidTheta !== null && resolvedNav?.avoidTheta !== undefined) {
            targetTheta = resolvedNav.avoidTheta;
            obstacleAhead = { urgency: resolvedNav.obstacleUrgency || 0.7 };
        } else if (typeof env.getActiveObstacles === 'function') {
            const obs = env.getActiveObstacles(env.globalTime || 0)
                .filter(o => {
                    const ou = o.currentU ?? o.u ?? 0;
                    return ou > flight.u && ou < flight.u + (0.04 + m.reflexes * 0.1);
                });
            if (obs.length > 0) {
                obstacleAhead = obs[0];
                if (obstacleAhead.kind === 'mega-vessel' && typeof env.findSqueezeCorridor === 'function') {
                    const corridor = env.findSqueezeCorridor(obstacleAhead, env.globalTime || 0, 5);
                    if (corridor?.bestTheta !== undefined) targetTheta = corridor.bestTheta;
                } else if (Number.isFinite(obstacleAhead.theta)) {
                    // Steer away from obstacle angle proportionally to precision & reflexes
                    const awayTheta = obstacleAhead.theta + Math.PI * (0.5 + m.precision * 0.35);
                    targetTheta = awayTheta;
                }
            }
        }

        // Shield slide -> jump-cancel cadence governed by reflexes & riskTaking
        if (this._jumpHoldTimer > 0) {
            this._jumpHoldTimer = Math.max(0, this._jumpHoldTimer - dt);
            compressShield = this._jumpHoldTimer > 0;
        } else if (
            this._jumpCooldown <= 0 &&
            (obstacleAhead || (m.riskTaking > 0.72 && Math.sin(elapsedTime * 1.7 + flight.u * 12) > 0.85))
        ) {
            this._jumpHoldTimer = 0.16 + (1 - m.reflexes) * 0.18;
            this._jumpCooldown = 1.4 - m.reflexes * 0.6;
            compressShield = true;
        } else if (flight.jumpCancelTimer > 0 && flight.radialVelocity < -2 && m.reflexes >= 0.68) {
            // Experienced high-reflex racers trigger jump-cancel burst!
            compressShield = true;
        }

        // 3. Evaluate nearby rival proximity (aggression vs cooperation vs defense)
        let rivalNear = null;
        const candidates = [
            ...(playerFlight && playerFlight !== flight ? [playerFlight] : []),
            ...(Array.isArray(opponents) ? opponents.map(o => o?.flight).filter(f => f && f !== flight) : [])
        ];
        for (const other of candidates) {
            const du = other.u - flight.u;
            if (Math.abs(du) < 0.06) {
                rivalNear = { flight: other, du };
                break;
            }
        }

        let shieldTuningMode = 'neutral';
        let fireTurret = false;
        if (rivalNear) {
            if (m.cooperation >= 0.7 && rivalNear.du > 0.005) {
                // Cooperative drafter aligns theta behind leader + attractive tuning
                targetTheta = rivalNear.flight.theta;
                shieldTuningMode = 'attractive';
            } else if (m.aggression >= 0.68) {
                shieldTuningMode = 'harmonic_interference';
                if (allowWeapons && this._fireCooldown <= 0) {
                    fireTurret = true;
                    this._fireCooldown = 1.6 - m.aggression * 0.7;
                }
            } else if (m.defense >= 0.68) {
                shieldTuningMode = 'repulsive';
            }
        } else if (allowWeapons && obstacleAhead && m.aggression >= 0.62 && this._fireCooldown <= 0) {
            fireTurret = true;
            this._fireCooldown = 1.2;
        }

        // 4. Proactive engine retuning when harmony drops or key change approaches (planning)
        let retuneDelta = 0;
        const keyChangeSoon = aheadState && curState && aheadState.mode !== curState.mode;
        if (this._retuneCooldown <= 0 && (flight.harmonyScore < 0.65 || (m.planning >= 0.65 && keyChangeSoon))) {
            retuneDelta = 1;
            this._retuneCooldown = 0.85 - m.planning * 0.45;
        }

        // 5. Dynamic thrust & power allocation from aggression + defense + harmony state
        const baseThrust = 0.72 + m.aggression * 0.22 + m.riskTaking * 0.08 - m.defense * 0.06;
        const harmonyAdjust = flight.inHarmony === false ? -0.14 * m.defense : 0.05;
        const thrust = clampUnit(baseThrust + harmonyAdjust, 0.78);

        const thetaDiff = normalizeAngleDiff(targetTheta, flight.theta);
        const steerGain = (0.65 + m.precision * 0.55) * (0.8 + 0.2 * navSync);
        const rollInput = Math.max(-1, Math.min(1, thetaDiff * steerGain));

        const powerAllocation = {
            drive: Number((0.36 + m.aggression * 0.16).toFixed(2)),
            shield: Number((0.28 + m.defense * 0.18).toFixed(2)),
            weapons: Number((0.1 + (allowWeapons ? m.aggression * 0.16 : 0)).toFixed(2)),
            sensors: Number((0.08 + m.planning * 0.12).toFixed(2))
        };

        // When multi-crew dynamics runs Engineer/Gunner AI seats, let them own power/shield/gunner actions
        const engHandledByStationAI = Boolean(crewDynamics?.getMember?.('engineer')?.isAI);
        const gunHandledByStationAI = Boolean(crewDynamics?.getMember?.('gunner')?.isAI);

        if (!gunHandledByStationAI && crew && typeof crew.setShieldTuningMode === 'function' && crew.shieldTuningMode !== shieldTuningMode) {
            crew.setShieldTuningMode(shieldTuningMode);
        }
        if (!engHandledByStationAI && crew && typeof crew.setPowerAllocation === 'function') {
            crew.setPowerAllocation(powerAllocation);
        }
        if (!gunHandledByStationAI && fireTurret && crew && typeof crew.fireTurret === 'function') {
            crew.fireTurret({ theta: flight.theta, power: 0.6 + m.aggression * 0.4 });
        }

        return {
            thrust,
            rollInput,
            compressShield,
            laneId: chosenLane.id,
            retuneDelta: engHandledByStationAI ? 0 : retuneDelta,
            shieldTuningMode,
            fireTurret: gunHandledByStationAI ? false : fireTurret,
            powerAllocation,
            requestedPower: powerAllocation
        };
    }
}

export { SHIPS_ROSTER_NAMES_DEFAULT };

export default {
    deriveRacerAIProfile,
    WormholeRacerAIController,
    SHIPS_ROSTER_NAMES_DEFAULT
};
