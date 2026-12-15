/**
 * @module Games/WormholeRacers/CrewStationsController
 * @description Stage 8.2 Playable Multi-Role Crew Stations & AI Crew Assist:
 * Pilot, Navigator, Engineer (EngineersConsole), Gunner (Weapons), and Marines / Security,
 * plus puppeted 3D Avatar + VoiceFXChain comms callout packet generation.
 */
import { modeOverlap, modeNotes } from '../../modules/minigames/adapters/wormhole/wormholeMode.js';
import { resolveVoiceFXConfig } from '../../modules/audio/VoiceFXChain.js';
import { T13_CREW_ROLES } from '../../procgen/ships/T13ShipBlueprint.js';
import {
    createT13Pact,
    advancePactSocialAge,
    buildPactDemographics
} from '../../modules/mechanics/T13PactSocialAges.js';
import {
    SHIELD_TUNING_MODES,
    evaluateShieldInteraction,
    executeVortexManipulatorHack
} from './WormholeWeaponsCatalog.js';
import { WormholeCrewDynamics } from './WormholeCrewAI.js';
import { SilentOrdealPool, resolveShipWeaponAttack } from './WormholeCombatAndMotionEngine.js';

export class CrewStationsController {
    /**
     * @param {object} flightController Instance of WormholeFlightController
     * @param {object} [options]
     */
    constructor(flightController, options = {}) {
        this.flight = flightController;
        this.ship = flightController.ship;
        this.env = flightController.env;
        this._combatPool = flightController._ordealPool || new SilentOrdealPool({ seed: `${this.ship?.id || 'crew'}-combat` });
        this.powerAllocation = {
            drive: 0.4,
            shield: 0.35,
            weapons: 0.15,
            sensors: 0.1
        };
        this.weaponPulseCount = 0;
        this.turretHeat = 0;
        this.shieldTuningMode = 'neutral';
        this.chronoHistory = [];
        this.activeCrises = [];
        this.resolvedCrises = [];
        this.commsLog = [];
        this._aiCooldown = 0;
        this._sensorCooldown = 0;
        this._cachedNavBrief = null;
        this.performanceGovernor = options.performanceGovernor || null;
        this.allowWeapons = Boolean(options.allowWeapons);
        this.crewDynamics = options.crewDynamics || new WormholeCrewDynamics({
            shipId: this.ship.id || 'ship',
            crewSlots: this.ship.crew || {},
            crewRoster: options.crewRoster || this.ship.crewRoster || {},
            leagueTier: options.leagueTier || 'orbital',
            psychosocialAdapter: options.psychosocialAdapter || null,
            allowWeapons: this.allowWeapons
        });
        this.lastStationOutcome = null;
        this.subsystemStatus = {
            sensors: { capacity: 1, degraded: false, noise: 0 },
            comms: { capacity: 1, degraded: false, staticIntensity: 0 },
            autoRepair: { capacity: 1, enabled: true, degraded: false },
            autoTuner: { capacity: 1, enabled: true, degraded: false },
            baseFlight: { active: true }
        };
        this.onComms = typeof options.onComms === 'function' ? options.onComms : null;
    }

    /**
     * Assigns a player or AI occupant to any of the 5 crew roles (allowing mid-race seat switching)
     * and synchronizes the ship's canonical T13 Crew Pact (`crewPact`).
     */
    assignCrewRole(roleId, occupantId, isAI = false, { characterTier = null, membershipType = null, name = null, species = null, modifiers = null } = {}) {
        if (!T13_CREW_ROLES[roleId]) {
            throw new Error(`Unknown crew role "${roleId}".`);
        }
        const resolvedTier = characterTier || (isAI ? 'Chorus' : 'Grunt');
        this.ship.crew[roleId] = {
            role: T13_CREW_ROLES[roleId],
            occupantId: String(occupantId || `crew-${roleId}`),
            name: name || occupantId || T13_CREW_ROLES[roleId].title,
            species: species || 'SPECIES_HUMANS',
            isAI: Boolean(isAI),
            characterTier: resolvedTier,
            active: true
        };
        if (this.crewDynamics) {
            this.crewDynamics.setMemberProfile(roleId, {
                id: this.ship.crew[roleId].occupantId,
                name: this.ship.crew[roleId].name,
                species: this.ship.crew[roleId].species,
                isAI: this.ship.crew[roleId].isAI,
                modifiers
            });
        }
        if (this.ship.crewPact) {
            const members = Object.values(this.ship.crew).map(slot => ({
                id: slot.occupantId,
                name: `${slot.role.title} (${slot.occupantId})`,
                role: slot.role.id,
                characterTier: slot.characterTier || (slot.isAI ? 'Chorus' : 'Grunt'),
                membershipType: slot.role.id === 'pilot'
                    ? (membershipType || 'Sovereign Membership')
                    : (membershipType || 'Paid Membership'),
                isAI: slot.isAI
            }));
            this.ship.crewPact.members = members;
            this.ship.crewPact.demographics = buildPactDemographics({
                populationCount: members.length,
                pactCategory: 'crew',
                members
            });
        }
        return this.ship.crew[roleId];
    }

    getCrewPact() {
        if (!this.ship.crewPact) {
            const members = Object.values(this.ship.crew || {}).map(slot => ({
                id: slot.occupantId,
                name: `${slot.role.title} (${slot.occupantId})`,
                role: slot.role.id,
                characterTier: slot.characterTier || (slot.isAI ? 'Chorus' : 'Grunt'),
                membershipType: slot.role.id === 'pilot' ? 'Sovereign Membership' : 'Paid Membership',
                isAI: slot.isAI
            }));
            this.ship.crewPact = createT13Pact({
                id: `pact-crew-${this.ship.id || 'ship'}`,
                name: `${this.ship.name || 'Ship'} Crew`,
                pactCategory: 'crew',
                pactType: 'Group Pact',
                populationCount: members.length,
                members
            });
        }
        return this.ship.crewPact;
    }

    advanceCrewSocialAge(options = {}) {
        const pact = this.getCrewPact();
        return advancePactSocialAge(pact, options);
    }

    /**
     * Engineer Station (`EngineersConsole`): live engine Mode & ratio retuning, power routing, and repairs.
     */
    engineerRetune({ delta = 0, mode = null, tuning = null } = {}) {
        if (mode && this.flight.engineMode !== mode) {
            this.flight.engineMode = mode;
        }
        if (Array.isArray(tuning) && tuning.length === 2) {
            this.flight.engineTuning = [...tuning];
            if (typeof this.env.retuneEngine === 'function') {
                this.env.retuneEngine(this.flight.engineTuning, this.flight.engineMode);
            }
            return this.flight.engineTuning;
        }
        return this.flight.retuneByStep(delta || 1);
    }

    setPowerAllocation(allocation = {}) {
        const next = {
            drive: Math.max(0.05, Number(allocation.drive ?? this.powerAllocation.drive)),
            shield: Math.max(0.05, Number(allocation.shield ?? this.powerAllocation.shield)),
            weapons: Math.max(0.05, Number(allocation.weapons ?? this.powerAllocation.weapons)),
            sensors: Math.max(0.05, Number(allocation.sensors ?? this.powerAllocation.sensors))
        };
        const sum = next.drive + next.shield + next.weapons + next.sensors;
        for (const k of Object.keys(next)) {
            next[k] = Number((next[k] / sum).toFixed(3));
        }
        this.powerAllocation = next;
        return this.powerAllocation;
    }

    getComponentDescendantState(comp) {
        if (!comp) return { descendantState: 'Junk', activeWoundLevel: 'Mortal' };
        const max = Math.max(1, Number(comp.maxHp) || 100);
        const cur = Math.max(0, Number(comp.hp ?? max));
        const ratio = cur / max;
        if (ratio >= 0.99) return { descendantState: 'Pristine', activeWoundLevel: 'None' };
        if (ratio >= 0.75) return { descendantState: 'Like New', activeWoundLevel: 'Flesh' };
        if (ratio >= 0.5) return { descendantState: 'Dirty', activeWoundLevel: 'Maim' };
        if (ratio >= 0.2) return { descendantState: 'Battered', activeWoundLevel: 'Crippling' };
        return { descendantState: 'Junk', activeWoundLevel: 'Mortal' };
    }

    repairComponent(instanceID, repairAmount = 25) {
        const comp = instanceID
            ? this.ship.components.find(c => c.instanceID === instanceID || c.id === instanceID)
            : this.ship.components.find(c => (c.hp ?? c.maxHp ?? 100) < (c.maxHp ?? 100));
        if (!comp) return { repaired: false, reason: 'NO_DAMAGED_COMPONENT' };
        const maxHp = Math.max(1, Number(comp.maxHp) || 100);
        comp.maxHp = maxHp;
        const before = Number.isFinite(comp.hp) ? comp.hp : maxHp;
        comp.hp = Math.min(maxHp, before + Math.max(1, Number(repairAmount) || 25));
        if (Array.isArray(comp.wounds)) {
            for (const w of comp.wounds) {
                if (!w || w.freshness === 'Stabilized') continue;
                w.freshness = comp.hp >= comp.maxHp ? 'Stabilized' : 'Treated';
            }
        }
        const t13Desc = this.getComponentDescendantState(comp);
        comp.descendantState = t13Desc.descendantState;
        comp.activeWoundLevel = t13Desc.activeWoundLevel;
        return {
            repaired: comp.hp > before,
            componentId: comp.instanceID,
            hp: comp.hp,
            maxHp: comp.maxHp,
            descendantState: t13Desc.descendantState,
            activeWoundLevel: t13Desc.activeWoundLevel
        };
    }

    /**
     * Navigator Station: reads current & upcoming song segment Mode, overlap, Ordeal splits, and obstacle alerts.
     */
    getNavigationBrief() {
        const u = this.flight.u;
        const curState = this.env.getStateAt(u);
        const lookAheadU = Math.min(1.0, u + 0.08);
        const nextState = this.env.getStateAt(lookAheadU);
        const engNotes = modeNotes(this.flight.engineMode);
        const nextSec = typeof this.env.getSectionAt === 'function' ? this.env.getSectionAt(lookAheadU) : null;
        const nextOverlap = nextSec?.notes ? modeOverlap(engNotes, nextSec.notes) : 1.0;

        const activeObstacles = typeof this.env.getActiveObstacles === 'function'
            ? this.env.getActiveObstacles(this.env.globalTime)
                .filter(o => (o.currentU ?? o.u) >= u - 0.02 && (o.currentU ?? o.u) <= u + 0.25)
                .map(o => {
                    const corridor = o.kind === 'mega-vessel'
                        ? this.env.findSqueezeCorridor(o, this.env.globalTime, this.ship.radius * 2)
                        : null;
                    return {
                        id: o.id,
                        kind: o.kind,
                        u: o.currentU ?? o.u,
                        theta: o.theta,
                        squeezeTheta: corridor?.bestTheta ?? null,
                        canSqueeze: corridor?.canSqueeze ?? true
                    };
                })
            : [];

        return {
            currentMode: curState.mode,
            currentTonic: curState.tonic,
            currentSystem: curState.systemName || curState.systemId,
            currentTuningHz: curState.tuningHz,
            upcomingMode: nextState.mode,
            upcomingTonic: nextState.tonic,
            keyChangeAhead: nextState.mode !== curState.mode || nextState.tuningHz !== curState.tuningHz,
            modeOverlap: Number(nextOverlap.toFixed(3)),
            ordealSplitType: curState.ordealSplitType || 'none',
            wallPathsCount: curState.wallPaths?.length || 1,
            upcomingObstacles: activeObstacles
        };
    }

    /**
     * Gunner / Weapons Station: fires ship weapon/disruptor turret.
     * Clears/weakens realspace obstacles, excites the vortex standing wave, and if `targetShip`
     * is supplied, resolves a silent T13 Hybrid ship-to-ship attack (Shield Passive Soak ->
     * Hull Soak -> Targeted Subsystem Wound).
     */
    fireWeaponAtShip({
        weaponId = null,
        targetShip = null,
        targetFlight = null,
        targetInterior = null,
        targetSystem = null,
        hitRegion = null,
        hitPosition = null,
        rangeMeters = 60,
        stakes = 'High',
        ordealBridge = null,
        theta = this.flight.theta,
        power = 1.0
    } = {}) {
        const weapons = (this.ship?.components || []).filter(c => c.usage === 'weapon' || c.combatStats?.damage > 0);
        const weaponComp = weaponId
            ? weapons.find(c => c.weaponCatalogId === weaponId || c.id === weaponId || c.instanceID === weaponId)
            : weapons[0];
        if (!weaponComp) {
            return { fired: false, reason: 'NO_WEAPON_INSTALLED' };
        }
        if (!targetShip) {
            return { fired: false, reason: 'NO_TARGET_SHIP' };
        }

        this.weaponPulseCount++;
        this.turretHeat = Math.min(100, this.turretHeat + 15);
        const existingFreqs = Array.isArray(this.ship.componentFrequencies) ? this.ship.componentFrequencies : [];
        this.env.updateShipState(this.flight.shipId, {
            u: this.flight.u,
            theta,
            wallContactPressure: 0.35 * power,
            componentFrequencies: [
                ...existingFreqs,
                { id: `weapon-pulse-${this.weaponPulseCount}`, frequency: weaponComp.frequency_characteristics?.base_frequency_hz || 740, amplitude: 1.4 * power, harmonicOrder: 4 }
            ]
        });

        const defenderPool = targetFlight?._ordealPool
            || (targetShip._silentOrdealPool ??= new SilentOrdealPool({ seed: `${targetShip.id || 'target'}-combat` }));
        const shipAttack = resolveShipWeaponAttack({
            attackerShip: this.ship,
            attackerPool: this._combatPool,
            weaponComponent: weaponComp,
            targetShip,
            targetPool: defenderPool,
            targetFlight,
            targetInterior,
            wormholeEnv: this.env,
            targetSystem,
            hitRegion,
            hitPosition,
            rangeMeters,
            stakes,
            ordealBridge
        });

        return {
            fired: true,
            pulseCount: this.weaponPulseCount,
            turretHeat: this.turretHeat,
            shipAttack
        };
    }

    /**
     * Gunner / Weapons Station: fires ship disruptor/laser turret. Clears/weakens realspace-breach
     * and dragged-debris obstacles AND injects a high-frequency harmonic ripple into the wormhole!
     * Optionally resolves a ship-to-ship attack when `targetShip` is supplied.
     */
    fireTurret({ targetObstacleId = null, targetShip = null, targetFlight = null, targetInterior = null, targetSystem = null, hitRegion = null, hitPosition = null, rangeMeters = 60, weaponId = null, stakes = 'High', ordealBridge = null, theta = this.flight.theta, power = 1.0 } = {}) {
        const hasWeapon = this.ship.components.some(c => c.usage === 'weapon');
        if (!hasWeapon) {
            return { fired: false, reason: 'NO_WEAPON_INSTALLED' };
        }
        if (targetShip) {
            return this.fireWeaponAtShip({
                weaponId,
                targetShip,
                targetFlight,
                targetInterior,
                targetSystem,
                hitRegion,
                hitPosition,
                rangeMeters,
                stakes,
                ordealBridge,
                theta,
                power
            });
        }
        this.weaponPulseCount++;
        this.turretHeat = Math.min(100, this.turretHeat + 15);

        // Weapons fire interacts with the vortex standing-wave field
        const existingFreqs = Array.isArray(this.ship.componentFrequencies) ? this.ship.componentFrequencies : [];
        this.env.updateShipState(this.flight.shipId, {
            u: this.flight.u,
            theta,
            wallContactPressure: 0.35 * power,
            componentFrequencies: [
                ...existingFreqs,
                { id: `weapon-pulse-${this.weaponPulseCount}`, frequency: 740, amplitude: 1.4 * power, harmonicOrder: 4 }
            ]
        });

        let hitObstacle = null;
        if (Array.isArray(this.env.obstacles)) {
            const target = targetObstacleId
                ? this.env.obstacles.find(o => o.id === targetObstacleId)
                : this.env.obstacles.find(o => o.kind !== 'mega-vessel' && Math.abs((o.u ?? 0.5) - this.flight.u) < 0.25);

            if (target && target.kind !== 'mega-vessel') {
                target.penetrationDepth = Math.max(0, (target.penetrationDepth || 12) - 8 * power);
                hitObstacle = {
                    id: target.id,
                    kind: target.kind,
                    remainingDepth: target.penetrationDepth,
                    cleared: target.penetrationDepth <= 1
                };
                if (hitObstacle.cleared) {
                    this.env.obstacles = this.env.obstacles.filter(o => o.id !== target.id);
                }
            }
        }

        return {
            fired: true,
            pulseCount: this.weaponPulseCount,
            turretHeat: this.turretHeat,
            hitObstacle
        };
    }

    /**
     * Marines / Security Station: internal hull breach / boarding defense crises & security response.
     */
    triggerSecurityCrisis({ id = null, type = 'boarding-attempt', deck = 'security_cargo_bay', severity = 1 } = {}) {
        const crisis = {
            id: id || `crisis-${Date.now()}-${this.activeCrises.length}`,
            type,
            deck,
            severity: Math.max(1, Number(severity) || 1),
            progress: 0,
            resolved: false
        };
        this.activeCrises.push(crisis);
        return crisis;
    }

    deploySecurityResponse(crisisId = null, responseStrength = 1.0) {
        const crisis = crisisId
            ? this.activeCrises.find(c => c.id === crisisId)
            : this.activeCrises[0];
        if (!crisis) return { responded: false, reason: 'NO_ACTIVE_CRISIS' };

        crisis.progress += responseStrength / Math.max(1, crisis.severity);
        if (crisis.progress >= 1.0) {
            crisis.resolved = true;
            this.activeCrises = this.activeCrises.filter(c => c.id !== crisis.id);
            this.resolvedCrises.push(crisis);
        }
        return {
            responded: true,
            crisis: { ...crisis }
        };
    }

    /**
     * Switches mutual ship-to-shield polarity ('neutral' | 'harmonic_interference' | 'attractive' | 'repulsive').
     */
    setShieldTuningMode(mode = 'neutral') {
        if (!SHIELD_TUNING_MODES.includes(mode)) {
            return { ok: false, error: 'UNKNOWN_SHIELD_TUNING', mode };
        }
        this.shieldTuningMode = mode;
        this.ship.shieldTuningMode = mode;
        return { ok: true, mode };
    }

    /**
     * Executes a Pounding Shield ship-to-ship bounce / mutual shield interaction that also deforms
     * the wormhole vortex wall at impact point.
     */
    activatePoundingShield(targetShip = {}, { poundingImpact = true } = {}) {
        return evaluateShieldInteraction({
            sourceShip: this.ship,
            targetShip,
            tuningMode: this.shieldTuningMode,
            poundingImpact,
            wormholeEnv: this.env,
            u: this.flight.u,
            theta: this.flight.theta
        });
    }

    /**
     * Multi-step Engineer+Pilot Vortex Manipulator Hack inducing a 'pinch', 'ripple', or 'whip' in tunnel walls.
     */
    executeVortexHack(pattern = 'ripple', timingAccuracy = 0.8) {
        return executeVortexManipulatorHack({
            wormholeEnv: this.env,
            pattern,
            u: Math.min(0.98, this.flight.u + 0.04),
            theta: this.flight.theta,
            timingAccuracy,
            engineerSkillFactor: 1.0 + (this.powerAllocation.drive - 0.4) * 0.5
        });
    }

    /**
     * Diegetic Micro-Chrono Teleport Anchor (internally backed by a 1-point Chi buffer rewind).
     */
    triggerChronoSlip(walletPurse = null) {
        if (!this.chronoHistory.length) {
            return { ok: false, error: 'NO_CHRONO_BUFFER' };
        }
        if (walletPurse && typeof walletPurse.get === 'function') {
            const avail = walletPurse.get('Chi');
            if (avail < 1) {
                return { ok: false, error: 'INSUFFICIENT_RESERVE', required: 1, available: avail };
            }
            walletPurse.add('Chi', -1);
        }
        const snap = this.chronoHistory[0];
        this.flight.u = snap.u;
        this.flight.theta = snap.theta;
        this.flight.radialOffset = snap.radialOffset;
        this.flight.forwardSpeed = snap.forwardSpeed;
        this.flight.ejected = false;
        this.flight.ejectionReason = null;
        return {
            ok: true,
            restoredState: { ...snap },
            remainingReserve: walletPurse ? walletPurse.get('Chi') : null
        };
    }

    /**
     * Emits a puppeted 3D Avatar + VoiceFXChain comms callout for crew coordination or rival taunts.
     */
    emitCommsCallout({ speakerRole = 'navigator', text = '', species = 'human', formation = 'Key', speakerName = null } = {}) {
        const voiceProfile = resolveVoiceFXConfig({ species, incarna: formation });
        const packet = {
            id: `comms-${this.commsLog.length + 1}`,
            speakerRole,
            speakerName: speakerName || T13_CREW_ROLES[speakerRole]?.title || speakerRole,
            text,
            species,
            formation,
            voiceProfile,
            timestamp: Date.now()
        };
        this.commsLog.push(packet);
        if (this.commsLog.length > 40) this.commsLog.shift();
        if (this.onComms) this.onComms(packet);
        return packet;
    }

    /**
     * Ticks crew station AI assistance (if enabled on unoccupied crew slots) + flight step.
     * Automatically sheds/degrades non-essential helpers (auto-tuner, auto-repair, detailed sensors, comms)
     * under low FPS budgets (<60 / <30 / <15 FPS) while ALWAYS keeping manual player flight controls active.
     */
    step(dt, playerControls = {}, options = {}) {
        const stepDt = Math.min(Math.max(0.001, Number(dt) || (1 / 60)), 0.05);
        this.turretHeat = Math.max(0, this.turretHeat - stepDt * 8);
        this._aiCooldown = Math.max(0, this._aiCooldown - stepDt);
        this._sensorCooldown = Math.max(0, this._sensorCooldown - stepDt);

        const budget = options.budget || this.performanceGovernor?.getBudget?.() || null;
        const autoRepairEnabled = budget ? budget.autoRepairEnabled !== false : true;
        const autoRepairScale = budget && Number.isFinite(budget.autoRepairScale) ? budget.autoRepairScale : 1;
        const autoTunerEnabled = budget ? budget.autoTunerEnabled !== false : true;
        const autoTunerScale = budget && Number.isFinite(budget.autoTunerScale) ? budget.autoTunerScale : 1;
        const sensorsScale = budget && Number.isFinite(budget.sensorsScale) ? budget.sensorsScale : 1;
        const sensorUpdateHz = budget && Number.isFinite(budget.sensorUpdateHz) ? Math.max(1, budget.sensorUpdateHz) : 20;
        const sensorNoise = budget && Number.isFinite(budget.sensorNoise) ? budget.sensorNoise : 0;
        const commsAnimFps = budget && Number.isFinite(budget.commsAnimFps) ? budget.commsAnimFps : 30;
        const commsStatic = budget && Number.isFinite(budget.commsGlitchLevel) ? budget.commsGlitchLevel : 0;

        this.subsystemStatus = {
            sensors: {
                capacity: sensorsScale,
                degraded: sensorsScale < 1,
                degradedToBase: Boolean(budget?.sensorsDegradedToBase),
                noise: sensorNoise
            },
            comms: {
                capacity: commsAnimFps > 0 ? Math.min(1, commsAnimFps / 30) : 0,
                degraded: commsAnimFps < 30 || commsStatic > 0,
                staticIntensity: commsStatic
            },
            autoRepair: {
                capacity: autoRepairEnabled ? autoRepairScale : 0,
                enabled: autoRepairEnabled,
                degraded: !autoRepairEnabled || autoRepairScale < 1
            },
            autoTuner: {
                capacity: autoTunerEnabled ? autoTunerScale : 0,
                enabled: autoTunerEnabled,
                degraded: !autoTunerEnabled || autoTunerScale < 1
            },
            baseFlight: { active: true }
        };

        const crew = this.ship.crew || {};
        const effectiveControls = { ...playerControls };

        // Pilot AI assist (for AI opponents or autopilot demos)
        if (crew.pilot?.isAI && playerControls.thrust === undefined) {
            effectiveControls.thrust = 0.8;
            effectiveControls.rollInput = playerControls.rollInput ?? Math.sin(this.env.globalTime * 0.8) * 0.65;
        }

        // Full 5-Station AI Synergy (Navigator, Engineer, Gunner, Security) — respects FPS budget & non-AI human seats
        let stationOutcome = null;
        if (this.crewDynamics && this.crewDynamics.members.size > 0) {
            stationOutcome = this.crewDynamics.stepStationAIs({
                flight: this.flight,
                crew: this,
                env: this.env,
                playerFlight: options.playerFlight || null,
                opponents: options.opponents || [],
                pilotIntent: effectiveControls,
                dt: stepDt,
                elapsedTime: this.env?.globalTime || 0,
                allowWeapons: options.allowWeapons ?? this.allowWeapons,
                budget: {
                    autoRepairEnabled,
                    autoRepairScale,
                    autoTunerEnabled,
                    autoTunerScale
                }
            });
            this.lastStationOutcome = stationOutcome;
        } else {
            // Legacy minimal Engineer/Security fallback if crewDynamics cleared
            if (crew.engineer?.isAI && this._aiCooldown <= 0) {
                if (autoTunerEnabled && autoTunerScale > 0 && this.flight.harmonyScore < 0.6) {
                    this.engineerRetune({ delta: 1 });
                    this._aiCooldown = 0.5 / Math.max(0.15, autoTunerScale);
                } else if (autoRepairEnabled && autoRepairScale > 0 && this.ship.components.some(c => c.hp < c.maxHp)) {
                    this.repairComponent(null, Math.max(1, Math.round(10 * autoRepairScale)));
                    this._aiCooldown = 1.0 / Math.max(0.15, autoRepairScale);
                }
            }
            if (crew.marine_security?.isAI && this.activeCrises.length > 0) {
                this.deploySecurityResponse(null, stepDt * 2.5);
            }
        }

        // Manual player flight controls ALWAYS execute with zero artificial throttling
        const flightTelemetry = this.flight.step(stepDt, effectiveControls);
        this.chronoHistory.push({
            u: this.flight.u,
            theta: this.flight.theta,
            radialOffset: this.flight.radialOffset,
            forwardSpeed: this.flight.forwardSpeed
        });
        if (this.chronoHistory.length > 90) this.chronoHistory.shift();

        // Throttle detailed navigation sensor scans according to FPS budget
        let navigation = this._cachedNavBrief;
        if (!navigation || this._sensorCooldown <= 0) {
            navigation = this.getNavigationBrief();
            if (sensorNoise > 0) {
                navigation = {
                    ...navigation,
                    degraded: true,
                    sensorNoise,
                    sensorsScale
                };
            }
            this._cachedNavBrief = navigation;
            this._sensorCooldown = 1 / sensorUpdateHz;
        }

        return {
            flight: flightTelemetry,
            navigation,
            subsystemStatus: this.subsystemStatus,
            engineering: {
                mode: this.flight.engineMode,
                tuning: this.flight.engineTuning,
                wiringSubharmonicFactor: this.ship.wiringSubharmonicFactor,
                powerAllocation: this.powerAllocation
            },
            weapons: {
                turretHeat: Number(this.turretHeat.toFixed(1)),
                weaponPulseCount: this.weaponPulseCount
            },
            security: {
                activeCrises: this.activeCrises.length,
                resolvedCrises: this.resolvedCrises.length
            },
            crewSynergy: this.crewDynamics ? this.crewDynamics.getDiegeticCrewReport() : null,
            stationAI: stationOutcome
        };
    }
}
