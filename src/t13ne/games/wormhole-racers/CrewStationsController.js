/**
 * @module Games/WormholeRacers/CrewStationsController
 * @description Stage 8.2 Playable Multi-Role Crew Stations & AI Crew Assist:
 * Pilot, Navigator, Engineer (EngineersConsole), Gunner (Weapons), and Marines / Security,
 * plus puppeted 3D Avatar + VoiceFXChain comms callout packet generation.
 */
import { modeOverlap, modeNotes } from '../../modules/minigames/adapters/wormhole/wormholeMode.js';
import { resolveVoiceFXConfig } from '../../modules/audio/VoiceFXChain.js';
import { T13_CREW_ROLES } from '../../procgen/ships/T13ShipBlueprint.js';

export class CrewStationsController {
    /**
     * @param {object} flightController Instance of WormholeFlightController
     * @param {object} [options]
     */
    constructor(flightController, options = {}) {
        this.flight = flightController;
        this.ship = flightController.ship;
        this.env = flightController.env;
        this.powerAllocation = {
            drive: 0.4,
            shield: 0.35,
            weapons: 0.15,
            sensors: 0.1
        };
        this.weaponPulseCount = 0;
        this.turretHeat = 0;
        this.activeCrises = [];
        this.resolvedCrises = [];
        this.commsLog = [];
        this._aiCooldown = 0;
        this.onComms = typeof options.onComms === 'function' ? options.onComms : null;
    }

    /**
     * Assigns a player or AI occupant to any of the 5 crew roles (allowing mid-race seat switching).
     */
    assignCrewRole(roleId, occupantId, isAI = false) {
        if (!T13_CREW_ROLES[roleId]) {
            throw new Error(`Unknown crew role "${roleId}".`);
        }
        this.ship.crew[roleId] = {
            role: T13_CREW_ROLES[roleId],
            occupantId: String(occupantId || `crew-${roleId}`),
            isAI: Boolean(isAI),
            active: true
        };
        return this.ship.crew[roleId];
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

    repairComponent(instanceID, repairAmount = 25) {
        const comp = instanceID
            ? this.ship.components.find(c => c.instanceID === instanceID || c.id === instanceID)
            : this.ship.components.find(c => c.hp < c.maxHp);
        if (!comp) return { repaired: false, reason: 'NO_DAMAGED_COMPONENT' };
        const before = comp.hp;
        comp.hp = Math.min(comp.maxHp, comp.hp + Math.max(1, Number(repairAmount) || 25));
        return { repaired: comp.hp > before, componentId: comp.instanceID, hp: comp.hp, maxHp: comp.maxHp };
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
     * Gunner / Weapons Station: fires ship disruptor/laser turret. Clears/weakens realspace-breach
     * and dragged-debris obstacles AND injects a high-frequency harmonic ripple into the wormhole!
     */
    fireTurret({ targetObstacleId = null, theta = this.flight.theta, power = 1.0 } = {}) {
        const hasWeapon = this.ship.components.some(c => c.usage === 'weapon');
        if (!hasWeapon) {
            return { fired: false, reason: 'NO_WEAPON_INSTALLED' };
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
        return { responded: true, crisis: { ...crisis } };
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
     */
    step(dt, playerControls = {}) {
        const stepDt = Math.min(Math.max(0.001, Number(dt) || (1 / 60)), 0.05);
        this.turretHeat = Math.max(0, this.turretHeat - stepDt * 8);
        this._aiCooldown = Math.max(0, this._aiCooldown - stepDt);

        const crew = this.ship.crew || {};
        const effectiveControls = { ...playerControls };

        // Pilot AI assist (for AI opponents or autopilot demos)
        if (crew.pilot?.isAI && playerControls.thrust === undefined) {
            effectiveControls.thrust = 0.8;
            effectiveControls.rollInput = playerControls.rollInput ?? Math.sin(this.env.globalTime * 0.8) * 0.65;
        }

        // Engineer AI assist: retune if harmony dips, or repair damaged component
        if (crew.engineer?.isAI && this._aiCooldown <= 0) {
            if (this.flight.harmonyScore < 0.6) {
                this.engineerRetune({ delta: 1 });
                this._aiCooldown = 0.5;
            } else if (this.ship.components.some(c => c.hp < c.maxHp)) {
                this.repairComponent(null, 10);
                this._aiCooldown = 1.0;
            }
        }

        // Security AI assist: resolve active internal crises automatically
        if (crew.marine_security?.isAI && this.activeCrises.length > 0) {
            this.deploySecurityResponse(null, stepDt * 2.5);
        }

        const flightTelemetry = this.flight.step(stepDt, effectiveControls);

        return {
            flight: flightTelemetry,
            navigation: this.getNavigationBrief(),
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
            }
        };
    }
}
