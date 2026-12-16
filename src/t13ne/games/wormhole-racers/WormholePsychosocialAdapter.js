/**
 * @module Games/WormholeRacers/WormholePsychosocialAdapter
 * @description Builds and manages shared Species Psychosocial Spaces in Wormhole Racers so
 * NPCs and pilots of the same species share a common species Empathic Map / State Machine,
 * while Role and Mentor Psychosocial Spaces attach dynamically via Role/Mentor Bridge Nodes.
 * Exposes strictly diegetic demeanor summaries to player UI.
 */

import psychosocialFactory from '../../modules/systems/ordeals/t13ne-psychosocial-spaces.js';
import { PsychosocialStateMachine } from '../../modules/systems/ordeals/T13PsychosocialStateMachine.js';
import { isRuleEnabled } from '../../modules/mechanics/T13RuleSettings.js';

const SPECIES_SPACE_TEMPLATES = Object.freeze({
    SPECIES_HUMANS: { complexity: 'hexagonal', label: 'Terran Psychological Profile', entryNode: 'focused' },
    SPECIES_THERIOS: { complexity: 'elemental_temperaments', label: 'Therios Instinct-Temperament Map', entryNode: 'sanguine' },
    SPECIES_DRACO: { complexity: 'elemental_temperaments', label: 'Draco Pride-Temperament Map', entryNode: 'choleric' },
    SPECIES_GRENK: { complexity: 'elemental_temperaments', label: 'Grenk Endurance Map', entryNode: 'melancholic' },
    SPECIES_KATHORRI: { complexity: 'elemental_temperaments', label: 'Kathorri Hive Temperament Map', entryNode: 'phlegmatic' },
    SPECIES_DRONES: { complexity: 'triangular_basic', label: 'Synthetic Drone Triad', entryNode: 'intentions_reactions' },
    SPECIES_CONVERGENT: { complexity: 'triangular_basic', label: 'Convergent Node Triad', entryNode: 'beliefs_education' },
    SPECIES_VEMLEK: { complexity: 'triangular_basic', label: 'Vemlek Protocol Triad', entryNode: 'intentions_reactions' },
    SPECIES_VEMLEKO: { complexity: 'triangular_basic', label: 'Vemleko Relay Triad', entryNode: 'thoughts_feelings' },
    SPECIES_FIRST_RELIC: { complexity: 'hexagonal', label: 'First Relic Continuum Map', entryNode: 'aware' },
    SPECIES_THFTHF: { complexity: 'hexagonal', label: 'Thfthf Resonance Map', entryNode: 'aware' },
    VORTEX_FAUNA: { complexity: 'triangular_animal', label: 'Vortex Fauna Instinct Loop', entryNode: 'seeking' }
});

const ROLE_SPACE_DEFINITIONS = Object.freeze({
    pilot: {
        id: 'wr_role_pilot',
        name: 'Cockpit & Racing Pilot Demeanor',
        nodes: [
            { id: 'race_focus', name: 'Apex Line Focus', description: 'Dialed into tunnel curvature and shield roll.', behavioralBias: { dialogueTone: 'tersely_focused', racingAggression: 0.72, cooperationBias: 0.6, defensiveBias: 0.5 } },
            { id: 'aggressive_overtake', name: 'Aggressive Overtake', description: 'Pressing tight slipstreams and shield interference.', behavioralBias: { dialogueTone: 'fierce', racingAggression: 0.92, cooperationBias: 0.3, defensiveBias: 0.35 } },
            { id: 'defensive_recovery', name: 'Defensive Recovery', description: 'Stabilizing hull wobble and recovering clean chord.', behavioralBias: { dialogueTone: 'urgent', racingAggression: 0.3, cooperationBias: 0.75, defensiveBias: 0.9 } }
        ]
    },
    engineer: {
        id: 'wr_role_engineer',
        name: 'Reactor & Conduit Engineer Demeanor',
        nodes: [
            { id: 'diagnostic_calm', name: 'Diagnostic Calm', description: 'Monitoring conduit ratios and thermal curves.', behavioralBias: { dialogueTone: 'methodical', racingAggression: 0.25, cooperationBias: 0.85, defensiveBias: 0.6 } },
            { id: 'crisis_triage', name: 'Damage Triage', description: 'Rerouting blown relays under peak tunnel strain.', behavioralBias: { dialogueTone: 'urgent', racingAggression: 0.35, cooperationBias: 0.9, defensiveBias: 0.85 } },
            { id: 'overclock_push', name: 'Overclock Push', description: 'Coaxing redline resonance out of tuned coils.', behavioralBias: { dialogueTone: 'excited', racingAggression: 0.8, cooperationBias: 0.65, defensiveBias: 0.25 } }
        ]
    },
    navigator: {
        id: 'wr_role_navigator',
        name: 'Tactical Navigator Demeanor',
        nodes: [
            { id: 'route_prediction', name: 'Trajectory Prediction', description: 'Calling apexes and upcoming breakbeat drops.', behavioralBias: { dialogueTone: 'clear', racingAggression: 0.45, cooperationBias: 0.92, defensiveBias: 0.55 } },
            { id: 'anomaly_alert', name: 'Anomaly Alert', description: 'Spotting pinches, mines, and vortex wakes.', behavioralBias: { dialogueTone: 'sharp', racingAggression: 0.35, cooperationBias: 0.88, defensiveBias: 0.85 } }
        ]
    },
    weapons_officer: {
        id: 'wr_role_weapons',
        name: 'Ordnance & Disruptor Officer Demeanor',
        nodes: [
            { id: 'target_tracking', name: 'Lead Tracking', description: 'Lining up kinetic/beam firing windows.', behavioralBias: { dialogueTone: 'cold', racingAggression: 0.85, cooperationBias: 0.55, defensiveBias: 0.4 } },
            { id: 'shield_spoof', name: 'Shield Disruption Ops', description: 'Harmonic interference and vortex pinch timing.', behavioralBias: { dialogueTone: 'calculated', racingAggression: 0.78, cooperationBias: 0.65, defensiveBias: 0.55 } }
        ]
    },
    smuggler: {
        id: 'wr_role_smuggler',
        name: 'Underground Courier Demeanor',
        nodes: [
            { id: 'cool_bluff', name: 'Transponder Bluff', description: 'Bluffing customs sweeps with casual poise.', behavioralBias: { dialogueTone: 'casual', racingAggression: 0.4, cooperationBias: 0.5, defensiveBias: 0.75 } },
            { id: 'breakaway_run', name: 'Breakaway Burn', description: 'Breaking lock cleanly into off-chart lanes.', behavioralBias: { dialogueTone: 'wry', racingAggression: 0.85, cooperationBias: 0.45, defensiveBias: 0.7 } }
        ]
    },
    sponsor_exec: {
        id: 'wr_role_sponsor',
        name: 'Corporate Principal Demeanor',
        nodes: [
            { id: 'pr_poise', name: 'Brand Poise', description: 'Protecting telemetry optics and constructor points.', behavioralBias: { dialogueTone: 'polished', racingAggression: 0.4, cooperationBias: 0.65, defensiveBias: 0.65 } },
            { id: 'contract_pressure', name: 'Quota Pressure', description: 'Demanding podium results immediately.', behavioralBias: { dialogueTone: 'demanding', racingAggression: 0.8, cooperationBias: 0.25, defensiveBias: 0.5 } }
        ]
    }
});

const MENTOR_SPACE_DEFINITIONS = Object.freeze({
    engineering_mentor: {
        id: 'wr_mentor_engineering',
        name: 'Chief Engineer Mentorship Stance',
        nodes: [
            { id: 'patient_instruction', name: 'Patient Instruction', description: 'Walking the rookie through harmonic wire routing.', behavioralBias: { dialogueTone: 'encouraging', racingAggression: 0.2, cooperationBias: 0.95, defensiveBias: 0.5 } },
            { id: 'strict_critique', name: 'Dockside Critique', description: 'Pointing out sloppy weld tolerances immediately.', behavioralBias: { dialogueTone: 'blunt', racingAggression: 0.35, cooperationBias: 0.7, defensiveBias: 0.7 } }
        ]
    },
    flight_coach: {
        id: 'wr_mentor_flight',
        name: 'Veteran Flight Coach Stance',
        nodes: [
            { id: 'calm_coaching', name: 'Cadence Coaching', description: 'Cueing slide-release timing via calm comms.', behavioralBias: { dialogueTone: 'steady', racingAggression: 0.45, cooperationBias: 0.92, defensiveBias: 0.55 } },
            { id: 'tough_love_drill', name: 'Sim Drill Push', description: 'Forcing higher speed curves in wireframes.', behavioralBias: { dialogueTone: 'stern', racingAggression: 0.75, cooperationBias: 0.75, defensiveBias: 0.4 } }
        ]
    },
    antagonistic_patron: {
        id: 'wr_mentor_antagonistic',
        name: 'Syndicate Taskmaster Stance',
        nodes: [
            { id: 'cold_leverage', name: 'Debt Leverage', description: 'Reminding the pilot who owns the hull title.', behavioralBias: { dialogueTone: 'menacing', racingAggression: 0.75, cooperationBias: 0.25, defensiveBias: 0.6 } },
            { id: 'ruthless_payout', name: 'Conditional Favor', description: 'Releasing parts only after ruthless podium hits.', behavioralBias: { dialogueTone: 'cynical', racingAggression: 0.9, cooperationBias: 0.35, defensiveBias: 0.5 } }
        ]
    },
    anomaly_archivist: {
        id: 'wr_mentor_anomaly',
        name: 'Deep-Corridor Archivist Stance',
        nodes: [
            { id: 'cryptic_guidance', name: 'Pattern Reading', description: 'Translating anomalous tunnel acoustics.', behavioralBias: { dialogueTone: 'cryptic', racingAggression: 0.3, cooperationBias: 0.78, defensiveBias: 0.7 } }
        ]
    }
});

const DIEGETIC_TONE_LABELS = Object.freeze({
    tersely_focused: 'Locked-In / Cockpit Focus',
    fierce: 'Aggressive / Attack Line',
    urgent: 'Alert / Stabilization Mode',
    methodical: 'Methodical / Diagnostic Focus',
    excited: 'High-Output / Overdrive',
    clear: 'Clear / Tactical Callouts',
    sharp: 'High-Alert / Hazard Watch',
    cold: 'Locked / Target Tracking',
    calculated: 'Measured / Electronic Warfare',
    casual: 'Cool / Under-the-Radar',
    wry: 'Evasive / Breakaway',
    polished: 'Composed / Media-Ready',
    demanding: 'Pressured / Results-Driven',
    encouraging: 'Constructive / Coaching',
    blunt: 'No-Nonsense / Precision Critique',
    steady: 'Steady / Mentor Cadence',
    stern: 'Demanding / High Standards',
    menacing: 'Coercive / High Tension',
    cynical: 'Ruthless / Transactional',
    cryptic: 'Analytical / Deep-Anomaly',
    focused: 'Focused / On Track',
    analytical: 'Evaluating / Tactical',
    gregarious: 'Social / Crew Banter',
    emotional: 'Reactive / Adrenaline High',
    alert: 'Vigilant / Threat Ready',
    driven: 'Driven / Podium Hungry',
    measured: 'Calm / Balanced'
});

export class WormholePsychosocialAdapter {
    constructor({ stateMachine = null } = {}) {
        this.machine = stateMachine || new PsychosocialStateMachine();
        this.sharedSpeciesSpaces = new Map(); // speciesId -> PsychosocialSpace
        this.roleSpaces = new Map();
        this.mentorSpaces = new Map();
        this._initRoleAndMentorSpaces();
    }

    _initRoleAndMentorSpaces() {
        for (const [roleId, def] of Object.entries(ROLE_SPACE_DEFINITIONS)) {
            const sp = psychosocialFactory.createSpace({
                id: def.id,
                name: def.name,
                subType: 'Private',
                spaceClass: 'Private',
                complexity: 'role'
            });
            def.nodes.forEach((n, idx) => {
                sp.addState({ ...n, position: { x: idx * 6, y: 0, z: 0 } });
                if (idx > 0) sp.connectStates(def.nodes[idx - 1].id, n.id);
            });
            if (def.nodes.length > 2) {
                sp.connectStates(def.nodes[def.nodes.length - 1].id, def.nodes[0].id);
            }
            this.machine.registerSpace(sp);
            this.roleSpaces.set(roleId, sp);
        }

        for (const [mentorId, def] of Object.entries(MENTOR_SPACE_DEFINITIONS)) {
            const sp = psychosocialFactory.createSpace({
                id: def.id,
                name: def.name,
                subType: 'Private',
                spaceClass: 'Private',
                complexity: 'mentor'
            });
            def.nodes.forEach((n, idx) => {
                sp.addState({ ...n, position: { x: idx * 6, y: 5, z: 0 } });
                if (idx > 0) sp.connectStates(def.nodes[idx - 1].id, n.id);
            });
            this.machine.registerSpace(sp);
            this.mentorSpaces.set(mentorId, sp);
        }
    }

    /**
     * Returns the SINGLE shared PsychosocialSpace instance for a species so all members
     * of that species operate within the same psychological topology without duplicating graphs.
     */
    getSharedSpeciesSpace(speciesId = 'SPECIES_HUMANS') {
        const key = SPECIES_SPACE_TEMPLATES[speciesId] ? speciesId : 'SPECIES_HUMANS';
        if (this.sharedSpeciesSpaces.has(key)) {
            return this.sharedSpeciesSpaces.get(key);
        }
        const tpl = SPECIES_SPACE_TEMPLATES[key];
        const cfg = {
            id: `species_${key.toLowerCase()}`,
            spaceId: `species_${key.toLowerCase()}`,
            name: tpl.label,
            spaceName: tpl.label,
            sharedSpeciesId: key
        };

        let space;
        if (tpl.complexity === 'hexagonal') {
            space = psychosocialFactory.createHexagonalMap(cfg);
        } else if (tpl.complexity === 'elemental_temperaments') {
            space = psychosocialFactory.createElementalTemperamentsMap(cfg);
        } else if (tpl.complexity === 'triangular_animal') {
            space = psychosocialFactory.createAnimalTriangularMap(cfg);
        } else {
            space = psychosocialFactory.createTriangularMap(cfg);
        }
        space.sharedSpeciesId = key;
        this.machine.registerSpace(space);
        this.sharedSpeciesSpaces.set(key, space);
        return space;
    }

    /**
     * Places a character into their shared Species Space and attaches dedicated Role and/or Mentor
     * Bridge Nodes connecting their baseline Species Space to Role / Mentor spaces.
     */
    bindCharacterToSpaces({
        characterId,
        speciesId = 'SPECIES_HUMANS',
        roleId = null,
        mentorArchetypeId = null,
        ruleSettings = null
    } = {}) {
        const speciesSpace = this.getSharedSpeciesSpace(speciesId);
        const tpl = SPECIES_SPACE_TEMPLATES[speciesSpace.sharedSpeciesId] || SPECIES_SPACE_TEMPLATES.SPECIES_HUMANS;
        const attachedBridges = [];

        if (isRuleEnabled(ruleSettings, 'psychosocialBridges')) {
            if (roleId && this.roleSpaces.has(roleId)) {
                const roleSpace = this.roleSpaces.get(roleId);
                const roleBridgeId = `bridge_role_${speciesSpace.id}_${roleSpace.id}`;
                if (!this.machine.bridges.has(roleBridgeId)) {
                    this.machine.connectSpacesViaBridge({
                        id: roleBridgeId,
                        name: `Role Duty -> ${roleId}`,
                        bridgeKind: 'role',
                        fromSpaceId: speciesSpace.id,
                        fromNodeId: tpl.entryNode,
                        toSpaceId: roleSpace.id,
                        toNodeId: roleSpace.defaultNodeId,
                        bidirectional: true,
                        traversalCost: 1,
                        triggerTags: ['enter_role', `role:${roleId}`, 'race_start', 'station_duty']
                    });
                }
                attachedBridges.push(roleBridgeId);
            }

            if (mentorArchetypeId && this.mentorSpaces.has(mentorArchetypeId)) {
                const mentorSpace = this.mentorSpaces.get(mentorArchetypeId);
                const mentorBridgeId = `bridge_mentor_${speciesSpace.id}_${mentorSpace.id}`;
                if (!this.machine.bridges.has(mentorBridgeId)) {
                    this.machine.connectSpacesViaBridge({
                        id: mentorBridgeId,
                        name: `Mentorship -> ${mentorArchetypeId}`,
                        bridgeKind: 'mentor',
                        fromSpaceId: speciesSpace.id,
                        fromNodeId: tpl.entryNode,
                        toSpaceId: mentorSpace.id,
                        toNodeId: mentorSpace.defaultNodeId,
                        bidirectional: true,
                        traversalCost: 1,
                        triggerTags: ['enter_mentor', `mentor:${mentorArchetypeId}`, 'mentorship_session']
                    });
                }
                attachedBridges.push(mentorBridgeId);
            }
        }

        const placement = this.machine.placeCharacter(characterId, speciesSpace.id, tpl.entryNode, { attachedBridges });
        return {
            ok: placement.ok,
            speciesSpaceId: speciesSpace.id,
            attachedBridges,
            state: placement.state
        };
    }

    processCharacterEvent(characterId, {
        eventType = 'race_event', // 'enter_role' | 'enter_mentor' | 'return_baseline' | 'race_event' | 'dock_banter' | 'hazard_shock'
        targetNodeId = null,
        targetSpaceId = null,
        intensity = 1,
        tags = [],
        ruleSettings = null
    } = {}) {
        const mergedTags = Array.isArray(tags) ? [...tags] : [];
        if (eventType && !mergedTags.includes(eventType)) mergedTags.push(eventType);

        const res = this.machine.applyStimulus(characterId, {
            type: eventType === 'hazard_shock' ? 'stress' : 'pull',
            targetNodeId,
            targetSpaceId,
            intensity,
            tags: mergedTags,
            ruleSettings
        });

        return {
            ...res,
            demeanorSummary: this.getDiegeticMindsetSummary(characterId)
        };
    }

    /**
     * Strictly diegetic player-facing summary with zero exposed T13 mechanics.
     */
    getDiegeticMindsetSummary(characterId) {
        const st = this.machine.getCharacterState(characterId);
        if (!st) return { statusLabel: 'Neutral / Standby', demeanor: 'Calm', aggression: 0.5, teamwork: 0.5 };
        const tone = st.behavioralIntent?.dialogueTone || 'steady';
        return {
            characterId,
            currentFocus: st.currentNodeName || 'Standby',
            statusLabel: DIEGETIC_TONE_LABELS[tone] || 'Steady / Ready',
            demeanor: st.currentSpaceName || 'Crew Quarter',
            aggression: st.behavioralIntent?.aggression ?? st.behavioralIntent?.racingAggression ?? 0.5,
            teamwork: st.behavioralIntent?.cooperationBias ?? 0.5
        };
    }
}
