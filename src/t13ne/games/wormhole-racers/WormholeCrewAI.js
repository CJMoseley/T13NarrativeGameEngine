/**
 * @module Games/WormholeRacers/WormholeCrewAI
 * @description Full 5-Station Crew AI & Complex Inter-Crew Dynamics for Wormhole Racers.
 * Every crew member (Pilot, Engineer, Navigator, Gunner/Weapons Officer, Marines/Security)
 * has their own Name Geometry, I-Ching Hexagram/Trigram profile, Psychosocial State, and
 * operational behavior modifiers. Computes pairwise Zeroth Impressions, whole-crew Group
 * Chord cohesion, inter-station synergy/friction channels (pilot<->engineer, pilot<->navigator,
 * pilot<->gunner, engineer<->gunner, crew<->security), and runs station autonomy ONLY for
 * AI-occupied seats.
 */

import {
    computeCanonicalGeometry,
    calculateCanonicalImpression,
    getCanonicalInterval
} from '../../modules/mechanics/T13GeometryRuntime.js';
import {
    deriveIChingFromFacets
} from '../../modules/mechanics/T13IChingRuntime.js';
import {
    deriveGeometryBehaviorWeights,
    deriveIChingBehaviorBiases
} from './WormholeAIBehaviorWeights.js';

function clampUnit(v, fallback = 0.5) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(1, Math.max(0, Number(n.toFixed(3))));
}

function clampRange(v, min, max, fallback = 1.0) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Number(n.toFixed(3))));
}

const CREW_ROLE_ORDER = Object.freeze(['pilot', 'engineer', 'navigator', 'gunner', 'marine_security']);

const PSYCHOSOCIAL_ROLE_MAP = Object.freeze({
    pilot: 'pilot',
    engineer: 'engineer',
    navigator: 'navigator',
    gunner: 'weapons_officer',
    marine_security: 'pilot'
});

function classifyCohesionLabel(cohesion) {
    if (cohesion >= 1.12) return 'Locked-In Symphony';
    if (cohesion >= 0.98) return 'Tightly Coordinated';
    if (cohesion >= 0.84) return 'Functional Rhythm';
    if (cohesion >= 0.7) return 'Tense Cockpit';
    return 'Fractious Crew';
}

function classifyRoleStyleLabel(role, mods) {
    if (role === 'engineer') {
        if (mods.aggression >= 0.68 || mods.riskTaking >= 0.68) return 'Overclocking Hotshot';
        if (mods.planning >= 0.72 && mods.precision >= 0.68) return 'Harmonic Perfectionist';
        if (mods.defense >= 0.7) return 'Reactor Guardian';
        return 'Steady Conduit Tech';
    }
    if (role === 'navigator') {
        if (mods.planning >= 0.72 && mods.precision >= 0.68) return 'Deep-Line Cartographer';
        if (mods.reflexes >= 0.7) return 'Snap-Vector Spotter';
        return 'Course Telemetry Lead';
    }
    if (role === 'gunner') {
        if (mods.aggression >= 0.72 && mods.cooperation < 0.5) return 'Hair-Trigger Ordnance';
        if (mods.precision >= 0.7 && mods.defense >= 0.65) return 'Interceptor Marksman';
        if (mods.cooperation >= 0.68) return 'Disciplined Shield-Ops';
        return 'Ordnance Specialist';
    }
    if (role === 'marine_security') {
        if (mods.defense >= 0.72) return 'Ironclad Sentinel';
        if (mods.aggression >= 0.7) return 'Shock Breacher';
        return 'Deck Security Lead';
    }
    if (mods.aggression >= 0.72 && mods.riskTaking >= 0.68) return 'Relentless Charger';
    if (mods.planning >= 0.72 && mods.precision >= 0.7) return 'Precision Strategist';
    if (mods.defense >= 0.72) return 'Defensive Specialist';
    if (mods.reflexes >= 0.74) return 'Acrobatic Skimmer';
    return 'Balanced Helmsman';
}

/**
 * Derives an individual crew member's full behavioral profile from Name Geometry + I-Ching + Psychosocial state.
 */
export function deriveCrewMemberAIProfile({
    id = null,
    name = 'Crew Specialist',
    role = 'pilot',
    species = 'SPECIES_HUMANS',
    leagueTier = 'orbital',
    psychosocialAdapter = null,
    psychosocialState = null,
    customModifiers = null
} = {}) {
    const cleanName = String(name || `Crew ${role}`).trim() || `Crew ${role}`;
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

    const charKey = id || `${role}:${cleanName}`;
    if (psychosocialAdapter?.bindCharacterToSpaces && !psychosocialAdapter.machine?.getCharacterState?.(charKey)) {
        psychosocialAdapter.bindCharacterToSpaces({
            characterId: charKey,
            speciesId: species,
            roleId: PSYCHOSOCIAL_ROLE_MAP[role] || 'pilot'
        });
    }
    const psIntent = psychosocialState?.behavioralIntent
        || psychosocialAdapter?.machine?.getCharacterState?.(charKey)?.behavioralIntent
        || null;

    if (psIntent) {
        const aggr = psIntent.aggression ?? psIntent.racingAggression;
        if (Number.isFinite(aggr)) mods.aggression = clampUnit(mods.aggression * 0.65 + aggr * 0.35);
        if (Number.isFinite(psIntent.cooperationBias)) mods.cooperation = clampUnit(mods.cooperation * 0.65 + psIntent.cooperationBias * 0.35);
        if (Number.isFinite(psIntent.defensiveBias)) mods.defense = clampUnit(mods.defense * 0.65 + psIntent.defensiveBias * 0.35);
    }

    if (leagueTier === 'core' || leagueTier === 'galactic') {
        mods.precision = clampUnit(mods.precision + 0.08);
        mods.reflexes = clampUnit(mods.reflexes + 0.06);
    } else if (leagueTier === 'rim') {
        mods.aggression = clampUnit(mods.aggression + 0.07);
        mods.riskTaking = clampUnit(mods.riskTaking + 0.06);
    }

    if (customModifiers && typeof customModifiers === 'object') {
        for (const k of Object.keys(mods)) {
            if (customModifiers[k] !== undefined && Number.isFinite(Number(customModifiers[k]))) {
                mods[k] = clampUnit(customModifiers[k]);
            }
        }
    }

    // Role-specific operational sub-metrics
    const roleTraits = role === 'engineer' ? {
        overclockBias: clampUnit(mods.aggression * 0.55 + mods.riskTaking * 0.45),
        retuneCadence: clampUnit(mods.planning * 0.6 + mods.reflexes * 0.4),
        repairPriority: clampUnit(mods.defense * 0.65 + mods.precision * 0.35)
    } : role === 'navigator' ? {
        lookaheadRange: clampUnit(mods.planning * 0.7 + mods.precision * 0.3),
        hazardSensitivity: clampUnit(mods.reflexes * 0.55 + mods.defense * 0.45),
        commsClarity: clampUnit(mods.cooperation * 0.6 + mods.precision * 0.4)
    } : role === 'gunner' ? {
        fireDiscipline: clampUnit(mods.cooperation * 0.55 + mods.precision * 0.45),
        shieldInterferenceBias: clampUnit(mods.aggression * 0.5 + mods.defense * 0.5),
        heatTolerance: clampUnit(mods.defense * 0.5 + mods.planning * 0.5)
    } : role === 'marine_security' ? {
        triageSpeed: clampUnit(mods.reflexes * 0.5 + mods.defense * 0.5),
        boardingReadiness: clampUnit(mods.aggression * 0.55 + mods.defense * 0.45)
    } : {
        lineDiscipline: clampUnit(mods.precision * 0.65 + mods.planning * 0.35),
        jumpCancelBias: clampUnit(mods.reflexes * 0.65 + mods.riskTaking * 0.35)
    };

    return {
        id: charKey,
        name: cleanName,
        role,
        species,
        styleLabel: classifyRoleStyleLabel(role, mods),
        modifiers: mods,
        roleTraits,
        internalSeeds: {
            geometryNumber: geometry.GeometryNumber,
            hexagramNumber: iching.hexagramNumber
        },
        // Retained internally for interaction calculation; never surfaced directly in diegetic summaries
        _geometryProfile: geometry,
        _ichingProfile: iching
    };
}

/**
 * Manages inter-crew impression chemistry, Group Chord cohesion, and autonomous multi-station
 * AI execution for all AI-occupied roles on a racing vessel.
 */
export class WormholeCrewDynamics {
    constructor({
        shipId = 'ship',
        crewSlots = {},
        crewRoster = {},
        leagueTier = 'orbital',
        psychosocialAdapter = null,
        allowWeapons = false
    } = {}) {
        this.shipId = shipId;
        this.leagueTier = leagueTier;
        this.psychosocialAdapter = psychosocialAdapter;
        this.allowWeapons = Boolean(allowWeapons);
        this.members = new Map();
        this._stationCooldown = {
            engineerRetune: 0,
            engineerRepair: 0,
            gunnerFire: 0,
            intercom: 0
        };
        this.lastNavDirective = null;
        this.interactionSummary = null;

        this.syncFromShipCrew(crewSlots, crewRoster);
    }

    syncFromShipCrew(crewSlots = {}, crewRoster = {}) {
        const activeRoles = new Set([
            ...Object.keys(crewSlots || {}),
            ...Object.keys(crewRoster || {})
        ]);

        for (const role of CREW_ROLE_ORDER) {
            const slot = crewSlots?.[role] || null;
            const roster = crewRoster?.[role] || null;
            if (!slot && !roster) {
                this.members.delete(role);
                continue;
            }
            if (slot && slot.active === false) {
                this.members.delete(role);
                continue;
            }
            const resolvedName = roster?.name || slot?.name || slot?.occupantName || (role === 'pilot' ? slot?.occupantId : null) || `Station ${role}`;
            const profile = deriveCrewMemberAIProfile({
                id: `${this.shipId}:${role}:${resolvedName}`,
                name: resolvedName,
                role,
                species: roster?.species || slot?.species || 'SPECIES_HUMANS',
                leagueTier: this.leagueTier,
                psychosocialAdapter: this.psychosocialAdapter,
                customModifiers: roster?.modifiers || null
            });
            profile.isAI = slot ? Boolean(slot.isAI) : (role !== 'pilot');
            this.members.set(role, profile);
        }

        // Preserve any extra non-standard crew entries if supplied directly in crewRoster
        for (const role of activeRoles) {
            if (!CREW_ROLE_ORDER.includes(role) && crewRoster?.[role]) {
                const r = crewRoster[role];
                const profile = deriveCrewMemberAIProfile({
                    id: `${this.shipId}:${role}:${r.name}`,
                    name: r.name,
                    role,
                    species: r.species || 'SPECIES_HUMANS',
                    leagueTier: this.leagueTier,
                    psychosocialAdapter: this.psychosocialAdapter,
                    customModifiers: r.modifiers || null
                });
                profile.isAI = crewSlots?.[role] ? Boolean(crewSlots[role].isAI) : true;
                this.members.set(role, profile);
            }
        }

        return this.computeInteractionMatrix();
    }

    setMemberProfile(role, memberOptions = {}) {
        const existing = this.members.get(role);
        const profile = deriveCrewMemberAIProfile({
            id: memberOptions.id || `${this.shipId}:${role}:${memberOptions.name || existing?.name}`,
            name: memberOptions.name || existing?.name || `Station ${role}`,
            role,
            species: memberOptions.species || existing?.species || 'SPECIES_HUMANS',
            leagueTier: this.leagueTier,
            psychosocialAdapter: this.psychosocialAdapter,
            customModifiers: memberOptions.modifiers || null
        });
        profile.isAI = memberOptions.isAI !== undefined ? Boolean(memberOptions.isAI) : (existing?.isAI ?? true);
        this.members.set(role, profile);
        return this.computeInteractionMatrix();
    }

    getMember(role) {
        return this.members.get(role) || null;
    }

    /**
     * Computes full directed pairwise Zeroth Impressions, Group Chord consonance, and
     * station-to-station synergy/friction multipliers.
     */
    computeInteractionMatrix() {
        const list = Array.from(this.members.values());
        if (list.length <= 1) {
            this.interactionSummary = {
                isSoloCrew: true,
                memberCount: list.length,
                crewCohesion: 1.0,
                cohesionLabel: list.length === 1 ? 'Solo Flight Discipline' : 'Uncrewed',
                pairwise: {},
                stationSync: {
                    pilotEngineerSync: 1.0,
                    pilotNavigatorSync: 1.0,
                    pilotGunnerSync: 1.0,
                    engineerGunnerSync: 1.0,
                    crewSecuritySync: 1.0
                }
            };
            return this.interactionSummary;
        }

        const pairwise = {};
        let totalDirected = 0;
        let directedPairs = 0;
        let totalInterval = 0;
        let intervalPairs = 0;

        for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
                const a = list[i];
                const b = list[j];
                const imp = calculateCanonicalImpression(a._geometryProfile, b._geometryProfile);
                const keyInt = getCanonicalInterval(b._geometryProfile.GeoHarmonics.key, a._geometryProfile.GeoHarmonics.key);
                const intervalEff = Number(keyInt?.Interval?.Effect) || 0;

                pairwise[`${a.role}->${b.role}`] = imp.aToB;
                pairwise[`${b.role}->${a.role}`] = imp.bToA;
                totalDirected += imp.aToB + imp.bToA;
                directedPairs += 2;
                totalInterval += intervalEff;
                intervalPairs += 1;
            }
        }

        const avgImpression = directedPairs > 0 ? totalDirected / directedPairs : 0;
        const avgInterval = intervalPairs > 0 ? totalInterval / intervalPairs : 0;
        const avgCoop = list.reduce((s, m) => s + m.modifiers.cooperation, 0) / list.length;
        const crewCohesion = clampRange(1.0 + avgImpression * 0.028 + avgInterval * 0.015 + (avgCoop - 0.5) * 0.25, 0.55, 1.25);

        const pairSync = (roleA, roleB) => {
            const mA = this.members.get(roleA);
            const mB = this.members.get(roleB);
            if (!mA || !mB) return 1.0;
            const ab = pairwise[`${roleA}->${roleB}`] ?? 0;
            const ba = pairwise[`${roleB}->${roleA}`] ?? 0;
            const coopAvg = (mA.modifiers.cooperation + mB.modifiers.cooperation) / 2;
            const aggFriction = Math.max(0, (mA.modifiers.aggression + mB.modifiers.aggression) - 1.35) * 0.28;
            return clampRange(1.0 + ((ab + ba) * 0.03) + ((coopAvg - 0.5) * 0.35) - aggFriction, 0.45, 1.35);
        };

        const stationSync = {
            pilotEngineerSync: pairSync('pilot', 'engineer'),
            pilotNavigatorSync: pairSync('pilot', 'navigator'),
            pilotGunnerSync: pairSync('pilot', 'gunner'),
            engineerGunnerSync: pairSync('engineer', 'gunner'),
            crewSecuritySync: clampRange((pairSync('pilot', 'marine_security') + pairSync('engineer', 'marine_security')) / 2, 0.5, 1.35)
        };

        this.interactionSummary = {
            isSoloCrew: false,
            memberCount: list.length,
            crewCohesion,
            cohesionLabel: classifyCohesionLabel(crewCohesion),
            pairwise,
            stationSync
        };
        return this.interactionSummary;
    }

    /**
     * Evaluates all AI-occupied non-pilot stations for one simulation step, coordinating
     * Navigator -> Pilot, Pilot <-> Engineer, Engineer <-> Gunner, Pilot <-> Gunner, and Security.
     */
    stepStationAIs({
        flight,
        crew,
        env,
        playerFlight = null,
        opponents = [],
        pilotIntent = {},
        dt = 1 / 60,
        elapsedTime = 0,
        allowWeapons = this.allowWeapons,
        budget = null
    } = {}) {
        const stepDt = Math.min(Math.max(0.001, Number(dt) || (1 / 60)), 0.05);
        for (const k of Object.keys(this._stationCooldown)) {
            this._stationCooldown[k] = Math.max(0, this._stationCooldown[k] - stepDt);
        }

        const matrix = this.interactionSummary || this.computeInteractionMatrix();
        const sync = matrix.stationSync;
        const shipCrewSlots = crew?.ship?.crew || {};

        const isSeatAI = (role) => {
            if (shipCrewSlots[role]) return Boolean(shipCrewSlots[role].isAI);
            return this.members.get(role)?.isAI ?? false;
        };

        const autoRepairEnabled = budget ? budget.autoRepairEnabled !== false : true;
        const autoRepairScale = budget && Number.isFinite(budget.autoRepairScale) ? budget.autoRepairScale : 1;
        const autoTunerEnabled = budget ? budget.autoTunerEnabled !== false : true;
        const autoTunerScale = budget && Number.isFinite(budget.autoTunerScale) ? budget.autoTunerScale : 1;

        const pilotMember = this.members.get('pilot');
        const navMember = this.members.get('navigator');
        const engMember = this.members.get('engineer');
        const gunMember = this.members.get('gunner');
        const secMember = this.members.get('marine_security');

        // 1. NAVIGATOR AI -> looks ahead & computes squeeze/avoidance directive for Pilot
        let navDirective = null;
        if (navMember && isSeatAI('navigator') && env && flight) {
            const m = navMember.modifiers;
            const clarity = clampRange(navMember.roleTraits.commsClarity * sync.pilotNavigatorSync, 0.35, 1.3);
            const lookahead = (0.04 + navMember.roleTraits.lookaheadRange * 0.1) * (0.75 + 0.25 * sync.pilotNavigatorSync);
            const curState = env.getStateAt(flight.u);
            const aheadState = env.getStateAt(Math.min(1, flight.u + lookahead));
            const lanes = Array.isArray(curState?.lanes) ? curState.lanes : [];
            const safeLane = lanes.find(l => l.shieldHold !== false) || lanes[0] || { id: 'firm' };
            const fastLane = lanes.find(l => l.surface === 'fast' && l.shieldHold !== false);

            let avoidTheta = null;
            let obstacleUrgency = 0;
            if (typeof env.getActiveObstacles === 'function') {
                const obs = env.getActiveObstacles(env.globalTime || 0)
                    .filter(o => {
                        const ou = o.currentU ?? o.u ?? 0;
                        return ou > flight.u && ou < flight.u + lookahead;
                    });
                if (obs.length > 0) {
                    const first = obs[0];
                    obstacleUrgency = navMember.roleTraits.hazardSensitivity;
                    if (first.kind === 'mega-vessel' && typeof env.findSqueezeCorridor === 'function') {
                        const corr = env.findSqueezeCorridor(first, env.globalTime || 0, 5);
                        if (corr?.bestTheta !== undefined) avoidTheta = corr.bestTheta;
                    } else if (Number.isFinite(first.theta)) {
                        avoidTheta = first.theta + Math.PI * (0.55 + m.precision * 0.3);
                    }
                }
            }

            navDirective = {
                lookaheadU: lookahead,
                clarity,
                keyChangeWarning: Boolean(aheadState && curState && aheadState.mode !== curState.mode),
                upcomingMode: aheadState?.mode || curState?.mode,
                recommendedLaneId: (m.riskTaking >= 0.65 && fastLane) ? fastLane.id : safeLane.id,
                avoidTheta,
                obstacleUrgency
            };
            this.lastNavDirective = navDirective;
        }

        // 2. ENGINEER AI -> power routing (with Gunner/Pilot negotiation), anticipatory retunes & repairs
        let engineerActions = { retuned: false, repaired: false, powerOverrideApplied: false, coolingBonus: 1.0 };
        if (engMember && isSeatAI('engineer') && crew && flight) {
            const m = engMember.modifiers;
            const baseReq = pilotIntent.requestedPower || crew.powerAllocation || { drive: 0.4, shield: 0.35, weapons: 0.15, sensors: 0.1 };
            const weaponHeatRatio = clampUnit((crew.turretHeat || 0) / 100, 0);

            // Low pilotEngineerSync means Engineer asserts their own priority over Pilot's request!
            const stubbornWeight = clampUnit(1 - Math.min(1, sync.pilotEngineerSync * 0.85), 0.1);
            const engDrive = 0.35 + engMember.roleTraits.overclockBias * 0.22 - m.defense * 0.12;
            const engShield = 0.28 + m.defense * 0.22;
            // High engineerGunnerSync supplies clean weapon power; low sync throttles weapons under strain!
            const gunDemand = gunMember
                ? (gunMember.modifiers.aggression * 0.18 + (allowWeapons ? 0.08 : 0)) * sync.engineerGunnerSync - (1 - sync.engineerGunnerSync) * weaponHeatRatio * 0.1
                : baseReq.weapons;

            const nextPower = {
                drive: baseReq.drive * (1 - stubbornWeight) + engDrive * stubbornWeight,
                shield: baseReq.shield * (1 - stubbornWeight) + engShield * stubbornWeight,
                weapons: Math.max(0.05, baseReq.weapons * 0.4 + gunDemand * 0.6),
                sensors: Math.max(0.06, baseReq.sensors + (navMember ? 0.04 * sync.pilotNavigatorSync : 0))
            };
            if (typeof crew.setPowerAllocation === 'function') {
                crew.setPowerAllocation(nextPower);
                engineerActions.powerOverrideApplied = stubbornWeight > 0.25;
            }
            engineerActions.coolingBonus = clampRange(0.7 + sync.engineerGunnerSync * 0.45, 0.55, 1.35);
            if (crew.turretHeat > 0 && stepDt > 0) {
                crew.turretHeat = Math.max(0, crew.turretHeat - (stepDt * 6 * (engineerActions.coolingBonus - 1.0)));
            }

            const keySoon = navDirective?.keyChangeWarning && engMember.roleTraits.retuneCadence > 0.55;
            if (this._stationCooldown.engineerRetune <= 0 && autoTunerEnabled && autoTunerScale > 0 && (flight.harmonyScore < 0.64 || keySoon)) {
                if (typeof crew.engineerRetune === 'function') {
                    crew.engineerRetune({ delta: 1 });
                    engineerActions.retuned = true;
                    const syncFactor = clampRange(sync.pilotEngineerSync, 0.5, 1.3);
                    this._stationCooldown.engineerRetune = (0.55 / Math.max(0.2, engMember.roleTraits.retuneCadence * syncFactor * autoTunerScale));
                }
            } else if (this._stationCooldown.engineerRepair <= 0 && autoRepairEnabled && autoRepairScale > 0 && crew.ship?.components?.some(c => c.hp < c.maxHp)) {
                if (typeof crew.repairComponent === 'function') {
                    crew.repairComponent(null, Math.max(2, Math.round(12 * engMember.roleTraits.repairPriority * autoRepairScale)));
                    engineerActions.repaired = true;
                    this._stationCooldown.engineerRepair = 0.9 / Math.max(0.2, autoRepairScale);
                }
            }
        }

        // 3. GUNNER / WEAPONS OFFICER AI -> shield frequency tuning + disciplined vs rogue weapons fire
        let gunnerActions = { shieldTuningMode: crew?.shieldTuningMode || 'neutral', fired: false, rogueShot: false };
        if (gunMember && isSeatAI('gunner') && crew && flight) {
            const gm = gunMember.modifiers;
            let nearbyRival = false;
            const others = [
                ...(playerFlight && playerFlight !== flight ? [playerFlight] : []),
                ...(Array.isArray(opponents) ? opponents.map(o => o?.flight).filter(f => f && f !== flight) : [])
            ];
            for (const f of others) {
                if (Math.abs((f.u || 0) - (flight.u || 0)) < 0.07) {
                    nearbyRival = true;
                    break;
                }
            }

            let desiredShield = 'neutral';
            if (nearbyRival) {
                if ((pilotMember?.modifiers.cooperation ?? 0.5) >= 0.7 && gm.cooperation >= 0.55) {
                    desiredShield = 'attractive';
                } else if (gm.aggression >= 0.65 || gunMember.roleTraits.shieldInterferenceBias >= 0.65) {
                    desiredShield = 'harmonic_interference';
                } else if (gm.defense >= 0.62) {
                    desiredShield = 'repulsive';
                }
            }
            if (typeof crew.setShieldTuningMode === 'function' && crew.shieldTuningMode !== desiredShield) {
                crew.setShieldTuningMode(desiredShield);
            }
            gunnerActions.shieldTuningMode = desiredShield;

            const weaponsPower = crew.powerAllocation?.weapons ?? 0.15;
            const overheatRisk = (crew.turretHeat || 0) > (85 - gunMember.roleTraits.heatTolerance * 15);
            const rogueImpulse = allowWeapons && sync.pilotGunnerSync < 0.72 && gm.aggression >= 0.68;
            const coordinatedImpulse = allowWeapons && sync.pilotGunnerSync >= 0.72 && (nearbyRival || navDirective?.obstacleUrgency > 0.5);

            if ((rogueImpulse || coordinatedImpulse) && !overheatRisk && weaponsPower >= 0.08 && this._stationCooldown.gunnerFire <= 0) {
                if (typeof crew.fireTurret === 'function') {
                    const fireRes = crew.fireTurret({
                        theta: flight.theta,
                        power: clampRange(0.55 + gm.aggression * 0.45 * sync.engineerGunnerSync, 0.4, 1.2)
                    });
                    if (fireRes?.fired) {
                        gunnerActions.fired = true;
                        gunnerActions.rogueShot = Boolean(rogueImpulse && !coordinatedImpulse);
                        // Uncoordinated rogue shots wobble ship harmony via uncontrolled pulse recoil!
                        if (gunnerActions.rogueShot) {
                            flight.radialVelocity += 2.2;
                        }
                        this._stationCooldown.gunnerFire = 1.5 - gm.aggression * 0.55;
                    }
                }
            }
        }

        // 4. MARINES / SECURITY AI -> internal hull/boarding defense scaled by Security & Crew Sync
        let securityResolved = false;
        if (secMember && isSeatAI('marine_security') && crew && Array.isArray(crew.activeCrises) && crew.activeCrises.length > 0) {
            const responseRate = stepDt * (1.8 + secMember.roleTraits.triageSpeed * 2.0) * sync.crewSecuritySync;
            const res = crew.deploySecurityResponse?.(null, responseRate);
            securityResolved = Boolean(res?.responded);
        }

        // Emit occasional strictly diegetic Ship Intercom banter when stations interact
        if (this._stationCooldown.intercom <= 0 && crew && typeof crew.emitCommsCallout === 'function' && !matrix.isSoloCrew) {
            if (gunnerActions.rogueShot) {
                crew.emitCommsCallout({
                    speakerRole: 'gunner',
                    speakerName: gunMember?.name || 'Gunner',
                    species: gunMember?.species || 'SPECIES_DRACO',
                    text: 'Clean target angle — taking the shot now, hold your helm steady!'
                });
                this._stationCooldown.intercom = 4.5;
            } else if (engineerActions.powerOverrideApplied && sync.pilotEngineerSync < 0.78) {
                crew.emitCommsCallout({
                    speakerRole: 'engineer',
                    speakerName: engMember?.name || 'Engineer',
                    species: engMember?.species || 'SPECIES_HUMANS',
                    text: 'Rerouting shield headroom myself — stop riding the drive limiter!'
                });
                this._stationCooldown.intercom = 4.5;
            } else if (navDirective?.keyChangeWarning && sync.pilotNavigatorSync >= 1.02) {
                crew.emitCommsCallout({
                    speakerRole: 'navigator',
                    speakerName: navMember?.name || 'Navigator',
                    species: navMember?.species || 'SPECIES_HUMANS',
                    text: `Harmonic key shifting to ${navDirective.upcomingMode} ahead — line up with engineering.`
                });
                this._stationCooldown.intercom = 5.0;
            }
        }

        return {
            cohesion: matrix.crewCohesion,
            cohesionLabel: matrix.cohesionLabel,
            stationSync: matrix.stationSync,
            navDirective,
            engineerActions,
            gunnerActions,
            securityResolved,
            elapsedTime
        };
    }

    /**
     * Strictly diegetic player-facing summary with zero leaked T13 terms.
     */
    getDiegeticCrewReport() {
        const matrix = this.interactionSummary || this.computeInteractionMatrix();
        return {
            isSoloCrew: matrix.isSoloCrew,
            memberCount: matrix.memberCount,
            cohesionLabel: matrix.cohesionLabel,
            crewCohesion: matrix.crewCohesion,
            stationSync: { ...matrix.stationSync },
            members: Array.from(this.members.values()).map(m => ({
                role: m.role,
                callsign: m.name,
                species: m.species,
                isAI: m.isAI,
                styleLabel: m.styleLabel
            }))
        };
    }
}

export default {
    deriveCrewMemberAIProfile,
    WormholeCrewDynamics
};
