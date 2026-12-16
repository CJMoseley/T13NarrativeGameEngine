/**
 * @module Games/WormholeRacers/WormholeRacingAI
 * @description Driven-personality Racing AI for NPC opponents in Wormhole Racers.
 * Derives per-racer behavior modifiers (`aggression`, `reflexes`, `planning`, `precision`,
 * `defense`, `riskTaking`, `cooperation`) from Name Geometry, I-Ching Hexagrams/Trigrams,
 * Psychosocial State Machine state, and explicit overrides, then drives real throttle,
 * circumferential steering, obstacle squeeze/jump evasion, jump-cancel timing, proactive
 * harmonic retuning, and shield interference / weapons fire every race step.
 */

import { computeCanonicalGeometry } from '../../modules/mechanics/T13GeometryRuntime.js';
import { deriveIChingFromFacets } from '../../modules/mechanics/T13IChingRuntime.js';
import { deriveGeometryBehaviorWeights, deriveIChingBehaviorBiases } from './WormholeAIBehaviorWeights.js';
import { SHIPS_ROSTER_NAMES_DEFAULT } from './aiRosterDefaults.js';
import {
    COMPETENCY_TIERS,
    getCompetencyTierConfig,
    senseWormholeRays,
    NeuralRacerPolicy
} from './NeuralRacerPolicy.js';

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

export const RACING_LINES = Object.freeze({
    APEX_GROOVE: 'apex_groove',
    HIGH_BANK: 'high_bank',
    SLIPSTREAM: 'slipstream',
    DEFENSIVE_HOLD: 'defensive_hold',
    RECOVERY: 'recovery'
});

export class WormholeRacerAIController {
    constructor(options = {}) {
        this.profile = options.profile || deriveRacerAIProfile(options);
        this.modifiers = { ...this.profile.modifiers };
        this.styleLabel = this.profile.styleLabel;
        this.competencyTier = COMPETENCY_TIERS[options.competencyTier] ? options.competencyTier : 'pro';
        this.tierConfig = getCompetencyTierConfig(this.competencyTier);
        this.aiBrain = ['tactical', 'neural', 'hybrid'].includes(options.aiBrain) ? options.aiBrain : 'tactical';
        this.neuralPolicy = options.neuralPolicy || new NeuralRacerPolicy({
            seed: this.profile.internalSeeds?.geometryNumber || 1337
        });
        this._jumpHoldTimer = 0;
        this._jumpCooldown = 0;
        this._retuneCooldown = 0;
        this._fireCooldown = 0;
        this._reactionTimer = 0;
        this._cachedControls = null;
        this._vyingPhase = 0;
        this._preferredTheta = Number.isFinite(options.preferredTheta) ? options.preferredTheta : 0;
    }

    setCompetencyTier(tier) {
        if (COMPETENCY_TIERS[tier]) {
            this.competencyTier = tier;
            this.tierConfig = getCompetencyTierConfig(tier);
        }
        return this.tierConfig;
    }

    setAIBrain(brain) {
        if (['tactical', 'neural', 'hybrid'].includes(brain)) {
            this.aiBrain = brain;
        }
        return this.aiBrain;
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
        const tierCfg = this.tierConfig || getCompetencyTierConfig(this.competencyTier);
        this._jumpCooldown = Math.max(0, this._jumpCooldown - dt);
        this._retuneCooldown = Math.max(0, this._retuneCooldown - dt);
        this._fireCooldown = Math.max(0, this._fireCooldown - dt);
        this._vyingPhase += dt * 3.2;

        if (!flight || !env) {
            return {
                thrust: 0.78,
                rollInput: 0,
                compressShield: false,
                racingLine: RACING_LINES.APEX_GROOVE,
                tactic: 'cruise',
                distortionBurst: false,
                heatSinkActive: false,
                competencyTier: this.competencyTier,
                aiBrain: this.aiBrain
            };
        }

        // Reaction delay simulation for lower tiers
        if (tierCfg.reactionDelay > 0 && this._cachedControls) {
            this._reactionTimer += dt;
            if (this._reactionTimer < tierCfg.reactionDelay) {
                return { ...this._cachedControls };
            }
            this._reactionTimer = 0;
        }

        const navSync = crewDynamics?.interactionSummary?.stationSync?.pilotNavigatorSync ?? 1.0;
        const resolvedNav = navDirective || crewDynamics?.lastNavDirective || null;

        // 1. Planning lookahead along tunnel progression u (extended when Navigator sync is high)
        const lookahead = Math.max(tierCfg.retuneLookahead, (0.03 + m.planning * 0.09) * (0.85 + 0.15 * navSync));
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

        // 3. Evaluate nearby rival proximity: Holding vs Vying tactics & racing-line selection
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

        let racingLine = RACING_LINES.APEX_GROOVE;
        let tactic = 'cruise';
        let vyingAction = null;
        let shieldTuningMode = 'neutral';
        let fireTurret = false;

        if (flight.inHarmony === false && (flight.harmonyScore ?? 1) < 0.4) {
            racingLine = RACING_LINES.RECOVERY;
            tactic = 'recovery';
        } else if (rivalNear) {
            const rivalAhead = rivalNear.du > 0.004;
            const rivalBehind = rivalNear.du < -0.004;
            const sideBySide = Math.abs(rivalNear.du) <= 0.008;

            if (rivalBehind && (m.defense >= 0.55 || m.cooperation < 0.5)) {
                // Holding: inside-line defense + pace control
                racingLine = RACING_LINES.DEFENSIVE_HOLD;
                tactic = 'holding';
                targetTheta = Number.isFinite(curState?.apexTheta) ? curState.apexTheta : this._preferredTheta;
                shieldTuningMode = 'repulsive';
            } else if (sideBySide || (rivalAhead && m.aggression >= 0.55)) {
                // Vying: side-by-side overtake duel, fake-out switch, or shield-bump challenge
                tactic = 'vying';
                if (m.riskTaking >= 0.65 && Math.sin(this._vyingPhase) > 0.35) {
                    vyingAction = 'fake_out';
                    racingLine = RACING_LINES.HIGH_BANK;
                    targetTheta = rivalNear.flight.theta + Math.PI * 0.45;
                } else if (sideBySide && m.aggression >= 0.68) {
                    vyingAction = 'shield_bump';
                    racingLine = RACING_LINES.HIGH_BANK;
                    targetTheta = rivalNear.flight.theta;
                    shieldTuningMode = 'harmonic_interference';
                } else {
                    vyingAction = 'overtake_duel';
                    racingLine = RACING_LINES.HIGH_BANK;
                    targetTheta = rivalNear.flight.theta + 0.55;
                }
                if (allowWeapons && m.aggression >= 0.68 && this._fireCooldown <= 0) {
                    fireTurret = true;
                    this._fireCooldown = 1.6 - m.aggression * 0.7;
                }
            } else if (rivalAhead) {
                // Slipstream drafting behind leader
                racingLine = RACING_LINES.SLIPSTREAM;
                tactic = 'cruise';
                targetTheta = rivalNear.flight.theta;
                shieldTuningMode = 'attractive';
            }
        } else {
            if (m.riskTaking >= 0.68 && !obstacleAhead) {
                racingLine = RACING_LINES.HIGH_BANK;
            } else {
                racingLine = RACING_LINES.APEX_GROOVE;
                if (tierCfg.apexAssist > 0 && Number.isFinite(curState?.apexTheta)) {
                    const apexDiff = normalizeAngleDiff(curState.apexTheta, targetTheta);
                    targetTheta += apexDiff * tierCfg.apexAssist;
                }
            }
            if (allowWeapons && obstacleAhead && m.aggression >= 0.62 && this._fireCooldown <= 0) {
                fireTurret = true;
                this._fireCooldown = 1.2;
            }
        }

        // 4. Proactive vs reactive harmonic retuning strategy
        let retuneDelta = 0;
        const keyChangeSoon = aheadState && curState && aheadState.mode !== curState.mode;
        const canProactive = tierCfg.retuneLookahead >= 0.05 && m.planning >= 0.45;
        const harmonyThreshold = canProactive ? 0.72 : 0.52;
        if (this._retuneCooldown <= 0 && ((flight.harmonyScore ?? 1) < harmonyThreshold || (canProactive && keyChangeSoon))) {
            retuneDelta = 1;
            this._retuneCooldown = 0.85 - m.planning * 0.45;
        }

        // 5. Distortion burst / heat-sink management
        const heatRatio = Number.isFinite(flight.heatRatio)
            ? flight.heatRatio
            : (Number.isFinite(flight.distortionHeat) ? flight.distortionHeat : 0);
        const heatSinkActive = heatRatio >= tierCfg.heatDiscipline;
        const distortionBurst = !heatSinkActive && !obstacleAhead && (tactic === 'vying' || (m.aggression >= 0.65 && heatRatio < 0.45));

        // 6. Dynamic thrust, steering & neural/hybrid brain blending
        const baseThrust = (0.72 + m.aggression * 0.22 + m.riskTaking * 0.08 - m.defense * 0.06) * tierCfg.targetSpeedFactor;
        const harmonyAdjust = flight.inHarmony === false ? -0.14 * m.defense : 0.05;
        const heatAdjust = heatSinkActive ? -0.08 : (distortionBurst ? 0.06 : 0);
        let thrust = clampUnit(baseThrust + harmonyAdjust + heatAdjust, 0.78);

        const thetaDiff = normalizeAngleDiff(targetTheta, flight.theta);
        const steerGain = (0.65 + m.precision * 0.55) * (0.8 + 0.2 * navSync);
        let rollInput = Math.max(-1, Math.min(1, thetaDiff * steerGain));

        // Apply competency-tier steering noise & realistic mistakes for lower tiers
        if (tierCfg.steeringNoise > 0) {
            const noise = Math.sin(elapsedTime * 7.3 + (flight.u || 0) * 19.1) * tierCfg.steeringNoise;
            rollInput = Math.max(-1, Math.min(1, rollInput + noise));
        }
        if (tierCfg.mistakeRate > 0 && Math.sin(elapsedTime * 2.9 + (flight.u || 0) * 11.7) > (1 - tierCfg.mistakeRate * 2)) {
            rollInput = Math.max(-1, Math.min(1, -rollInput * 0.65));
            thrust = clampUnit(thrust - 0.15, 0.5);
        }

        let neuralOutput = null;
        if (this.aiBrain === 'neural' || this.aiBrain === 'hybrid') {
            const rays = senseWormholeRays(flight, env, candidates);
            neuralOutput = this.neuralPolicy.forward(rays);
            if (this.aiBrain === 'neural') {
                rollInput = neuralOutput.steer;
                thrust = neuralOutput.throttle;
                compressShield = neuralOutput.jumpCompress > 0.55;
                if (retuneDelta === 0 && neuralOutput.retuneStep !== 0) {
                    retuneDelta = neuralOutput.retuneStep;
                }
            } else {
                // hybrid: blend tactical & neural
                rollInput = Math.max(-1, Math.min(1, rollInput * 0.65 + neuralOutput.steer * 0.35));
                thrust = clampUnit(thrust * 0.7 + neuralOutput.throttle * 0.3, 0.78);
                compressShield = compressShield || neuralOutput.jumpCompress > 0.65;
            }
        }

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

        const result = {
            thrust,
            rollInput,
            compressShield,
            laneId: chosenLane.id,
            racingLine,
            tactic,
            vyingAction,
            distortionBurst,
            heatSinkActive,
            competencyTier: this.competencyTier,
            aiBrain: this.aiBrain,
            neuralOutput,
            retuneDelta: engHandledByStationAI ? 0 : retuneDelta,
            shieldTuningMode,
            fireTurret: gunHandledByStationAI ? false : fireTurret,
            powerAllocation,
            requestedPower: powerAllocation
        };
        this._cachedControls = result;
        return result;
    }
}

export { SHIPS_ROSTER_NAMES_DEFAULT };

export default {
    deriveRacerAIProfile,
    WormholeRacerAIController,
    RACING_LINES,
    SHIPS_ROSTER_NAMES_DEFAULT
};
