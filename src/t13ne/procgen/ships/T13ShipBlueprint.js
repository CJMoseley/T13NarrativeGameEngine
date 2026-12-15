/**
 * @module ProcGen/Ships/T13ShipBlueprint
 * @description Canonical T13 Descendant-backed ship blueprint, Wealth Sway pricing,
 * multi-crew station roster (Pilot, Navigator, Engineer, Gunner, Marine/Security),
 * wiring subharmonics, and the starter Small Basic Wormhole Racer ("Sparrow Mk-I").
 */
import * as THREE from 'three';
import Logger from '../../core/Logger.js';
import { ComponentDefs } from './components/ComponentDefs.js';
import { getComponentIncarnaCandidates } from './components/ComponentFacetHints.js';
import T13SwayPurse from '../../modules/mechanics/T13SwayPurse.js';
import { costDescendant, techChi, techChiForShipTechLevel } from '../sway/SwayCosting.js';
import { createT13Pact } from '../../modules/mechanics/T13PactSocialAges.js';
import { calculateAnnexChiCost, calculateDescendantCost } from '../../modules/mechanics/T13AnnexRules.js';
import { classifyDescendantHitchTier } from '../../modules/mechanics/HitchRules.js';
import { WOUND_LEVELS, WOUND_FRESHNESS_STATES } from '../../modules/systems/T13SessionRules.js';
import {
    createVehicleLocationDescendant,
    defineMountSlot,
    mountChildDescendant
} from '../../modules/mechanics/T13CompositeDescendant.js';

export const T13_CREW_ROLES = Object.freeze({
    pilot: {
        id: 'pilot',
        title: 'Pilot',
        facet: 'Zeal',
        station: 'Cockpit / Helm',
        duties: '6-DOF vortex flight, wall rolling, shield slide compression & jump-cancels, fork line selection'
    },
    navigator: {
        id: 'navigator',
        title: 'Navigator',
        facet: 'Key',
        station: 'Astrogation / Sensors',
        duties: 'Realspace obstacles, incoming key modulations, mode overlap, galactic route & cargo selection'
    },
    engineer: {
        id: 'engineer',
        title: 'Engineer',
        facet: 'Craft',
        station: 'Engineering / Conduits',
        duties: 'Live Mode/root retuning, conduit wiring subharmonics, in-ship damage repair & power distribution'
    },
    gunner: {
        id: 'gunner',
        title: 'Gunner (Weapons)',
        facet: 'Fury',
        station: 'Turret / Tactical',
        duties: 'Turret tracking, obstacle clearing, disruptor fire (weapons fire induces tunnel ripples)'
    },
    marine_security: {
        id: 'marine_security',
        title: 'Marine / Security',
        facet: 'Rook',
        station: 'Deck Security & Boarding',
        duties: 'Anti-boarding defense, emergency hull breach containment, internal crew & asset protection'
    }
});

const USAGE_INCARNA_DEFAULTS = Object.freeze({
    engine: 'Zeal',
    'vortex-drive': 'Zeal',
    shield: 'Rook',
    fuselage: 'Trial',
    cockpit: 'Craft',
    'power-plant': 'Virtue',
    thrusters: 'Craft',
    wiring: 'Craft',
    sensors: 'Craft',
    weapon: 'Trial',
    life_support: 'Nature'
});

function countBigIntBits(mask) {
    let v = typeof mask === 'bigint' ? mask : BigInt(mask || 0);
    let count = 0;
    while (v > 0n) {
        if ((v & 1n) === 1n) count++;
        v >>= 1n;
    }
    return count;
}

/**
 * Computes Engineer wiring subharmonic multiplier from wire length and conduit bends.
 * Shorter clean runs stay close to 1.0 (pure tuning); long bent looms shift resonance.
 * @param {number} [lengthMeters=6]
 * @param {number} [bends=2]
 * @returns {number}
 */
export function computeWiringSubharmonicRatio(lengthMeters = 6, bends = 2) {
    const len = Math.max(0.5, Number(lengthMeters) || 6);
    const b = Math.max(0, Number(bends) || 0);
    const shift = ((len - 6) * 0.012) - (b * 0.018);
    return Number(Math.min(1.45, Math.max(0.65, 1.0 + shift)).toFixed(4));
}

/**
 * Prices a ship component from the T13 Sway Table. The Descendant Pattern cost (Item base Chi + one Chi per
 * Task/Material Proficiency + the Boon-Reduced Technology Chi the part needs) is paid in Wealth (Burden Facet) Sway;
 * a Common part costs its Chi 1:1 as Bold Facet Sway. Optional `commonality`, `state` and `age` apply the Pattern
 * cost modifiers (only the strongest one applies).
 * @param {object} spec
 * @returns {{wealthSway: number, wealthTier: string, swayPurse: T13SwayPurse, descendantChi: number, swayCost: object}}
 */
export function priceComponentInWealthSway(spec = {}) {
    const techLevel = Math.max(1, Number(spec.techLevel) || 3);
    const tasks = BigInt(spec.tasksBits || 0);
    const materials = BigInt(spec.materialsBits || 0);
    const taskCount = Math.max(1, countBigIntBits(tasks));
    const matCount = Math.max(1, countBigIntBits(materials));

    let requiredTechChi = techChiForShipTechLevel(techLevel);
    if ((tasks & ComponentDefs.TASKS.WORMHOLE) > 0n) requiredTechChi = Math.max(requiredTechChi, techChi('Wormhole Technology'));
    if ((materials & ComponentDefs.MATERIALS.DARK_MATTER) > 0n) requiredTechChi = Math.max(requiredTechChi, techChi('Baryonite technology'));

    const usage = String(spec.usage || 'item').toLowerCase();
    const descType = spec.descendantPatternType
        || (usage === 'weapon' ? 'Weapon' : usage === 'shield' ? 'Armour' : 'Item');
    const annexChi = spec.masterAnnex
        ? calculateAnnexChiCost(spec.masterAnnex).totalChiCost
        : (taskCount + matCount);
    const hitchBoons = Array.isArray(spec.hitches)
        ? spec.hitches.reduce((sum, h) => sum + (Number(h?.bane ?? h?.boon ?? 0) || 0), 0)
        : 0;

    const swayCost = costDescendant({
        type: spec.masterAnnex ? descType : 'Item',
        incarna: spec.incarna,
        annexChi,
        hitchBoons,
        techChi: requiredTechChi,
        commonality: spec.commonality,
        state: spec.state,
        age: spec.age
    });
    const wealthSway = Math.max(1, swayCost.chi);
    const wealthTier = wealthSway >= 24 ? 'Twisted'
        : wealthSway >= 16 ? 'Monstrous'
        : wealthSway >= 10 ? 'Bold'
        : wealthSway >= 5 ? 'Intrepid'
        : 'Banal';

    const swayPurse = new T13SwayPurse({ Wealth: wealthSway });
    return { wealthSway, wealthTier, swayPurse, descendantChi: swayCost.chi, swayCost };
}

/**
 * Creates a ship component structured as a canonical T13 Descendant (`Vehicle` / `ShipComponent`)
 * carrying Facet Incarna, Wealth Sway cost, frequency/harmonic profile, and Hitch slots.
 */
export function createShipComponentDescendant(spec = {}) {
    const usage = String(spec.usage || 'component').toLowerCase();
    const candidates = (() => {
        try { return getComponentIncarnaCandidates(usage); } catch { return []; }
    })();
    const incarna = spec.incarna || candidates[0] || USAGE_INCARNA_DEFAULTS[usage] || 'Craft';
    const pricing = priceComponentInWealthSway({ ...spec, incarna });
    const freqHz = Math.max(20, Number(spec.frequencyHz) || 440);
    const wiringLengthMeters = Number.isFinite(spec.wiringLengthMeters) ? spec.wiringLengthMeters : 6;
    const wiringBends = Number.isFinite(spec.wiringBends) ? spec.wiringBends : 1;
    const descType = spec.descendantPatternType
        || (usage === 'weapon' ? 'Weapon' : usage === 'shield' ? 'Armour' : 'Item');
    const normalizedHitches = Array.isArray(spec.hitches)
        ? spec.hitches.map(h => {
            if (!h || typeof h !== 'object') return h;
            const bane = Number(h.bane ?? h.boon ?? 0);
            const tier = h.tier || (bane > 0 ? classifyDescendantHitchTier(bane, 13) : 'Quirk');
            return { ...h, tier };
        })
        : [];
    const descendantCost = spec.masterAnnex
        ? calculateDescendantCost({
            descendantType: descType,
            masterAnnex: spec.masterAnnex,
            hitches: normalizedHitches
        })
        : null;

    return {
        instanceID: spec.instanceID || `${usage}_${spec.id || 'std'}`,
        id: spec.id || `${usage}_std`,
        name: spec.name || `Standard ${usage}`,
        descendantType: 'ShipComponent',
        parentDescendantCategory: 'Vehicle',
        incarna,
        passiveDefence: incarna === 'Rook',
        usage,
        techLevel: Number(spec.techLevel) || 3,
        mass: Math.max(0.05, Number(spec.mass) || 0.25),
        power: Math.max(0, Number(spec.power) || 1),
        woundLevel: Number.isInteger(spec.woundLevel) ? Math.max(0, Math.min(6, spec.woundLevel)) : 0,
        woundState: WOUND_LEVELS[Number.isInteger(spec.woundLevel) ? Math.max(0, Math.min(6, spec.woundLevel)) : 0]?.name || 'Unwounded',
        freshness: WOUND_FRESHNESS_STATES.includes(spec.freshness) ? spec.freshness : 'Fresh',
        tasksBits: BigInt(spec.tasksBits || 0),
        materialsBits: BigInt(spec.materialsBits || ComponentDefs.MATERIALS.METAL),
        wealthSway: pricing.wealthSway,
        wealthTier: pricing.wealthTier,
        swayPurse: pricing.swayPurse,
        descendantChi: pricing.descendantChi,
        masterAnnex: spec.masterAnnex ? { ...spec.masterAnnex } : null,
        descendantCost,
        frequency_characteristics: {
            base_frequency_hz: freqHz,
            amplitude: Number.isFinite(spec.amplitude) ? spec.amplitude : 0.45,
            harmonicOrder: Number.isInteger(spec.harmonicOrder) ? spec.harmonicOrder : 1
        },
        hyperphysics_interactions: {
            elasticity: Number.isFinite(spec.elasticity) ? spec.elasticity : 0.25,
            shield_friction: Number.isFinite(spec.shieldFriction) ? spec.shieldFriction : 0.35,
            linear_damping: Number.isFinite(spec.linearDamping) ? spec.linearDamping : 0.02,
            vortexPower: usage === 'vortex-drive' ? Math.max(1, Number(spec.power) || 2) : 0,
            ...(spec.hyperphysics || {})
        },
        wiring: {
            lengthMeters: wiringLengthMeters,
            bends: wiringBends,
            subharmonicRatio: computeWiringSubharmonicRatio(wiringLengthMeters, wiringBends)
        },
        hitches: normalizedHitches,
        wounds: Array.isArray(spec.wounds) ? [...spec.wounds] : [],
        position: spec.position || { x: 0, y: 0, z: 0 },
        rotation: spec.rotation || { x: 0, y: 0, z: 0, w: 1 }
    };
}

/**
 * Instantiates the starter Small Basic Wormhole Racer ("Sparrow Mk-I") with canonical
 * T13 Descendant components priced in Wealth Sway and full 5-role crew support
 * (playable solo via AI crew fill-in or multi-crew in Stages 8-9).
 *
 * @param {object} [options]
 * @returns {object}
 */
export function createBasicWormholeRacer(options = {}) {
    const funcName = 'createBasicWormholeRacer';
    Logger.start(funcName);

    const wiringLen = Number.isFinite(options.wiringLengthMeters) ? options.wiringLengthMeters : 6;
    const wiringBends = Number.isFinite(options.wiringBends) ? options.wiringBends : 1;
    const driveFreq = Number.isFinite(options.driveFreqHz) ? options.driveFreqHz : 440;
    const engineMode = options.engineMode || 'Ionian';
    const tuning = Array.isArray(options.tuning) ? [...options.tuning] : [1, 1];

    const components = [
        createShipComponentDescendant({
            id: 'sparrow_hull',
            name: 'Sparrow Light Composite Hull',
            usage: 'fuselage',
            mass: 0.9,
            power: 0.5,
            techLevel: 2,
            frequencyHz: 220,
            amplitude: 0.25,
            harmonicOrder: 1,
            materialsBits: ComponentDefs.MATERIALS.METAL | ComponentDefs.MATERIALS.POLYMER,
            tasksBits: ComponentDefs.TASKS.PHYSICAL_STABILIZATION,
            position: { x: 0, y: 0, z: 0 }
        }),
        createShipComponentDescendant({
            id: 'comp-heatsink',
            name: 'Cryo-Radiator Heat Sink',
            usage: 'heat-sink',
            incarna: 'Phoenix',
            coolingRate: 18,
            thermalCapacity: 100,
            position: { x: 0, y: -0.2, z: -0.9 }
        }),
        createShipComponentDescendant({
            id: 'sparrow_cockpit',
            name: 'Single-Pod Canopy Cockpit',
            usage: 'cockpit',
            mass: 0.25,
            power: 0.5,
            techLevel: 2,
            frequencyHz: 440,
            amplitude: 0.15,
            harmonicOrder: 1,
            materialsBits: ComponentDefs.MATERIALS.CRYSTALLINE | ComponentDefs.MATERIALS.POLYMER,
            tasksBits: ComponentDefs.TASKS.LIFE_SUPPORT | ComponentDefs.TASKS.COMPUTATION,
            position: { x: 0, y: 0.35, z: 0.8 }
        }),
        createShipComponentDescendant({
            id: 'sparrow_vortex_drive',
            name: 'Rookie Resonant Vortex Drive',
            usage: 'vortex-drive',
            incarna: 'Zeal',
            mass: 0.45,
            power: 2.5,
            techLevel: 4,
            frequencyHz: driveFreq,
            amplitude: 0.75,
            harmonicOrder: 1,
            materialsBits: ComponentDefs.MATERIALS.PLASMA_WAVEGUIDE | ComponentDefs.MATERIALS.DARK_MATTER,
            tasksBits: ComponentDefs.TASKS.WORMHOLE | ComponentDefs.TASKS.DARK_ENERGY | ComponentDefs.TASKS.FREQUENCY_CHANGING,
            wiringLengthMeters: wiringLen,
            wiringBends: wiringBends,
            masterAnnex: {
                name: 'Vortex Propulsion',
                type: 'Talent',
                rootFacet: 'Zeal',
                channelFacet: 'Yonder',
                tangleFacet: 'Zeal',
                umbralFacets: ['Phoenix'],
                nimbedFacets: ['Zeal'],
                proficiencies: [
                    { role: 'root', facet: 'Zeal' },
                    { role: 'channel', facet: 'Yonder' },
                    { role: 'umbral', facet: 'Phoenix' },
                    { role: 'nimbed', facet: 'Zeal' }
                ]
            },
            hitches: [
                { name: 'Reaction Mass Consumption', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Sustained drive runs burn reaction mass and heat waveguides' },
                { name: 'Harmonic Resonance Lock', facet: 'Craft', gnarl: 'Difficulties', bane: 10, trigger: 'Requires retuning across key modulations' }
            ],
            position: { x: 0, y: 0, z: -1.6 }
        }),
        createShipComponentDescendant({
            id: 'sparrow_shield',
            name: 'Spherical Kinetic-Slide Shield',
            usage: 'shield',
            incarna: 'Rook',
            mass: 0.3,
            power: 2.0,
            techLevel: 3,
            frequencyHz: 660,
            amplitude: 0.45,
            harmonicOrder: 2,
            elasticity: 0.35,
            shieldFriction: 0.22,
            materialsBits: ComponentDefs.MATERIALS.SEMI_CONDUCTOR | ComponentDefs.MATERIALS.PLASMA_WAVEGUIDE,
            tasksBits: ComponentDefs.TASKS.SHIELD | ComponentDefs.TASKS.SHIELD_SLIDE | ComponentDefs.TASKS.SHIELD_RELEASE | ComponentDefs.TASKS.TRACTION_CONTROL,
            masterAnnex: {
                name: 'Harmonic Shielding',
                type: 'Talent',
                rootFacet: 'Rook',
                channelFacet: 'Rook',
                tangleFacet: 'Rook',
                umbralFacets: ['Phoenix'],
                nimbedFacets: ['Rook'],
                proficiencies: [
                    { role: 'root', facet: 'Rook' },
                    { role: 'channel', facet: 'Rook' },
                    { role: 'umbral', facet: 'Phoenix' },
                    { role: 'nimbed', facet: 'Rook' }
                ]
            },
            hitches: [
                { name: 'Field Power Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Sustained wall compression draws continuous power' },
                { name: 'Harmonic Lock', facet: 'Craft', gnarl: 'Difficulties', bane: 10, trigger: 'Collapse risk in discordant tunnel segments' }
            ],
            position: { x: 0, y: 0, z: 0 }
        }),
        createShipComponentDescendant({
            id: 'comp-heatsink',
            name: 'Cryo-Radiator Heat Sink',
            usage: 'heat-sink',
            incarna: 'Phoenix',
            coolingRate: 18,
            thermalCapacity: 100,
            position: { x: 0, y: -0.2, z: -0.9 }
        }),
        createShipComponentDescendant({
            id: 'sparrow_fusion_cell',
            name: 'Micro Fusion Core',
            usage: 'power-plant',
            mass: 0.35,
            power: 8.5,
            techLevel: 3,
            frequencyHz: 330,
            amplitude: 0.3,
            harmonicOrder: 2,
            materialsBits: ComponentDefs.MATERIALS.FUEL | ComponentDefs.MATERIALS.ELECTRICAL_CONDUCTOR,
            tasksBits: ComponentDefs.TASKS.GENERATION | ComponentDefs.TASKS.ELECTRICAL | ComponentDefs.TASKS.PLASMA,
            position: { x: 0, y: -0.1, z: -0.7 }
        }),
        createShipComponentDescendant({
            id: 'sparrow_thrusters',
            name: 'Gimbal Vector Thrusters',
            usage: 'thrusters',
            mass: 0.25,
            power: 1.5,
            techLevel: 2,
            frequencyHz: 293.33,
            amplitude: 0.3,
            harmonicOrder: 3,
            materialsBits: ComponentDefs.MATERIALS.METAL,
            tasksBits: ComponentDefs.TASKS.THRUSTERS | ComponentDefs.TASKS.ACCELERATOR | ComponentDefs.TASKS.GIMBAL | ComponentDefs.TASKS.BRAKE,
            position: { x: 0, y: 0, z: -1.9 }
        }),
        createShipComponentDescendant({
            id: 'sparrow_conduit',
            name: 'Tuned Plasma Wiring Loom',
            usage: 'wiring',
            mass: 0.12,
            power: 0.5,
            techLevel: 3,
            frequencyHz: 550,
            amplitude: 0.2,
            harmonicOrder: 4,
            wiringLengthMeters: wiringLen,
            wiringBends: wiringBends,
            materialsBits: ComponentDefs.MATERIALS.ELECTRICAL_CONDUCTOR | ComponentDefs.MATERIALS.PLASMA_WAVEGUIDE,
            tasksBits: ComponentDefs.TASKS.FREQUENCY_CHANGING | ComponentDefs.TASKS.ELECTRICAL,
            position: { x: 0, y: -0.15, z: 0.2 }
        }),
        createShipComponentDescendant({
            id: 'sparrow_sensors',
            name: 'Modal Resonance Scanner',
            usage: 'sensors',
            mass: 0.1,
            power: 0.4,
            techLevel: 3,
            frequencyHz: 880,
            amplitude: 0.1,
            harmonicOrder: 3,
            materialsBits: ComponentDefs.MATERIALS.SEMI_CONDUCTOR,
            tasksBits: ComponentDefs.TASKS.SENSORS | ComponentDefs.TASKS.COMPUTATION,
            position: { x: 0, y: 0.25, z: 1.4 }
        })
    ];

    if (options.includeTurret !== false) {
        components.push(createShipComponentDescendant({
            id: 'sparrow_turret',
            name: 'Dorsal Disruptor Pod',
            usage: 'weapon',
            mass: 0.2,
            power: 1.2,
            techLevel: 3,
            frequencyHz: 528,
            amplitude: 0.25,
            harmonicOrder: 2,
            materialsBits: ComponentDefs.MATERIALS.SEMI_CONDUCTOR | ComponentDefs.MATERIALS.METAL,
            tasksBits: ComponentDefs.TASKS.WEAPON | ComponentDefs.TASKS.DISRUPTER | ComponentDefs.TASKS.TARGETING,
            position: { x: 0, y: 0.55, z: -0.4 }
        }));
    }

    const customCrew = options.crew || {};
    const crew = {
        pilot: { role: T13_CREW_ROLES.pilot, occupantId: customCrew.pilot?.occupantId || 'player-1', isAI: Boolean(customCrew.pilot?.isAI ?? false), characterTier: customCrew.pilot?.characterTier || 'Grunt', active: true },
        navigator: { role: T13_CREW_ROLES.navigator, occupantId: customCrew.navigator?.occupantId || 'ai-nav', isAI: Boolean(customCrew.navigator?.isAI ?? true), characterTier: customCrew.navigator?.characterTier || ((customCrew.navigator?.isAI ?? true) ? 'Chorus' : 'Grunt'), active: true },
        engineer: { role: T13_CREW_ROLES.engineer, occupantId: customCrew.engineer?.occupantId || 'ai-eng', isAI: Boolean(customCrew.engineer?.isAI ?? true), characterTier: customCrew.engineer?.characterTier || ((customCrew.engineer?.isAI ?? true) ? 'Chorus' : 'Grunt'), active: true },
        gunner: { role: T13_CREW_ROLES.gunner, occupantId: customCrew.gunner?.occupantId || 'ai-gun', isAI: Boolean(customCrew.gunner?.isAI ?? true), characterTier: customCrew.gunner?.characterTier || ((customCrew.gunner?.isAI ?? true) ? 'Chorus' : 'Grunt'), active: options.includeTurret !== false },
        marine_security: { role: T13_CREW_ROLES.marine_security, occupantId: customCrew.marine_security?.occupantId || 'ai-sec', isAI: Boolean(customCrew.marine_security?.isAI ?? true), characterTier: customCrew.marine_security?.characterTier || ((customCrew.marine_security?.isAI ?? true) ? 'Cast' : 'Grunt'), active: Boolean(customCrew.marine_security?.active ?? false) }
    };

    const shipId = options.id || 'racer-sparrow-mk1';
    const shipName = options.name || 'Sparrow Mk-I';
    const crewPactMembers = Object.values(crew).map(slot => ({
        id: slot.occupantId,
        name: `${slot.role.title} (${slot.occupantId})`,
        role: slot.role.id,
        characterTier: slot.characterTier,
        membershipType: slot.role.id === 'pilot' ? 'Sovereign Membership' : 'Paid Membership',
        isAI: slot.isAI
    }));
    const crewPact = createT13Pact({
        id: `pact-crew-${shipId}`,
        name: `${shipName} Crew`,
        pactCategory: 'crew',
        pactType: 'Group Pact',
        populationCount: crewPactMembers.length,
        members: crewPactMembers,
        seed: options.crewPactSeed || `${shipId}:crew-pact`
    });

    const ship = {
        id: shipId,
        name: shipName,
        descendantType: 'Vehicle',
        shipClass: 'light-wormhole-racer',
        radius: Number.isFinite(options.radius) ? options.radius : 2.2,
        thermalCapacity: Number.isFinite(options.thermalCapacity) ? options.thermalCapacity : 100,
        coolingRate: Number.isFinite(options.coolingRate) ? options.coolingRate : 18,
        engineMode,
        currentTuning: { frequency: driveFreq, ratio: tuning },
        components,
        interior: options.interior || (components.length ? (() => {
            const positions = components.map((component, index) => ({
                usage: component.usage,
                pos: [component.position.x, component.position.y, component.position.z],
                id: component.instanceID,
                index
            }));
            const rooms = [
                ['helm', 0, 'Helm & Astrogation', ['pilot', 'navigator']],
                ['life_deck', 0, 'Life & Quarters Deck', []],
                ['engineering', -1, 'Vortex Engineering', ['engineer']],
                ['tactical', 1, 'Shield & Tactical Deck', ['gunner']],
                ['security', -1, 'Security & Cargo', ['marine_security']]
            ];
            return rooms.map(([id, deck, name, roles], index) => ({
                id,
                name,
                deck,
                roles,
                position: positions[index % positions.length]?.pos || [0, deck, 0],
                components: positions.filter(position => position.usage && (
                    (id === 'helm' && ['cockpit', 'sensors'].includes(position.usage)) ||
                    (id === 'engineering' && ['vortex-drive', 'power-plant', 'wiring', 'thrusters'].includes(position.usage)) ||
                    (id === 'tactical' && ['weapon', 'shield'].includes(position.usage))
                )).map(position => position.id),
                transitions: true,
                externalHullFitRequired: false
            }));
        })() : []),
        crew,
        crewPact,
        cargo: [],
        physics: {
            position: { x: 0, y: 0, z: 0 },
            rotation: { x: 0, y: 0, z: 0, w: 1 }
        },
        recalculateStats() {
            let mass = 0;
            let totalWealthSway = 0;
            let vortexPower = 0;
            let subharmonicAcc = 1.0;
            let wiringCount = 0;
            const freqs = [];
            let capabilityMask = 0n;

            for (const comp of this.components) {
                mass += Number(comp.mass) || 0;
                totalWealthSway += Number(comp.wealthSway) || 0;
                vortexPower += Number(comp.hyperphysics_interactions?.vortexPower) || 0;
                capabilityMask |= BigInt(comp.tasksBits || 0);
                if (comp.frequency_characteristics?.base_frequency_hz) {
                    freqs.push({
                        id: comp.instanceID,
                        frequency: comp.frequency_characteristics.base_frequency_hz,
                        amplitude: comp.frequency_characteristics.amplitude ?? 0.4,
                        harmonicOrder: comp.frequency_characteristics.harmonicOrder ?? 1,
                        power: comp.power ?? 1
                    });
                }
                if (comp.usage === 'wiring' || comp.usage === 'vortex-drive') {
                    subharmonicAcc *= comp.wiring?.subharmonicRatio || 1.0;
                    wiringCount++;
                }
            }
            this.mass = Number(mass.toFixed(3));
            this.totalWealthSway = totalWealthSway;
            this.vortexPower = Number(vortexPower.toFixed(2));
            this.componentFrequencies = freqs;
            this.capabilityMask = capabilityMask;
            this.wiringSubharmonicFactor = wiringCount > 0 ? Number(Math.pow(subharmonicAcc, 1 / wiringCount).toFixed(4)) : 1.0;
            return this;
        }
    };

    ship.composite = createVehicleLocationDescendant({
        id: ship.id,
        name: ship.name,
        size: 6,
        mountSlots: components.map((comp, idx) => defineMountSlot({
            id: `slot_${comp.instanceID || comp.id || idx}`,
            name: comp.name || comp.id,
            acceptedTypes: ['ShipComponent', 'Item', 'Weapon', 'Armour'],
            acceptedUsages: comp.usage ? [comp.usage] : []
        }))
    });
    for (const comp of components) {
        const slotId = `slot_${comp.instanceID || comp.id}`;
        try {
            mountChildDescendant(ship.composite, {
                ...comp,
                id: comp.instanceID || comp.id,
                size: 1
            }, { slotId });
        } catch {
            // Non-fatal if a custom component slot is already occupied
        }
    }

    ship.recalculateStats();
    Logger.end(funcName);
    return ship;
}

/**
 * Builds a dynamic-lit PS1/PS2 low-poly Three.js visual Group for a Wormhole Racer blueprint,
 * including its swept wings, canopy, thruster glow, and spherical rolling shield.
 */
export function buildBasicRacerMesh(ship) {
    const group = new THREE.Group();
    group.name = ship?.name || 'WormholeRacer';

    const livery = ship?.livery || {};
    const hullMat = new THREE.MeshLambertMaterial({ color: livery.hullColor ?? 0xd8b236 });
    const trimMat = new THREE.MeshLambertMaterial({ color: livery.trimColor ?? 0x26296b });
    const canopyMat = new THREE.MeshLambertMaterial({ color: livery.canopyColor ?? 0x38e8ff });
    const shieldColor = new THREE.Color(livery.shieldColor ?? 0xffd166);
    const shieldMat = new THREE.ShaderMaterial({
        uniforms: {
            u_color: { value: shieldColor },
            u_rimColor: { value: new THREE.Color(0xfff8d6) },
            u_contactColor: { value: new THREE.Color(0x38e8ff) },
            u_contactIntensity: { value: 0.0 },
            u_contactDir: { value: new THREE.Vector3(0, -1, 0) },
            u_opacity: { value: 0.72 },
            u_time: { value: 0.0 }
        },
        vertexShader: `
            varying vec3 v_viewNormal;
            varying vec3 v_viewPos;
            varying vec3 v_localPos;
            void main() {
                v_localPos = position;
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                v_viewPos = mvPos.xyz;
                v_viewNormal = normalize(normalMatrix * normal);
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: `
            uniform vec3 u_color;
            uniform vec3 u_rimColor;
            uniform vec3 u_contactColor;
            uniform float u_contactIntensity;
            uniform vec3 u_contactDir;
            uniform float u_opacity;
            uniform float u_time;
            varying vec3 v_viewNormal;
            varying vec3 v_viewPos;
            varying vec3 v_localPos;
            void main() {
                vec3 N = normalize(v_viewNormal);
                vec3 V = normalize(-v_viewPos);
                float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.3);
                float shimmer = 0.85 + 0.15 * sin(v_localPos.x * 4.0 + v_localPos.y * 4.0 + u_time * 3.0);
                vec3 localDir = normalize(v_localPos);
                float contactSpot = smoothstep(0.25, 0.92, dot(localDir, normalize(u_contactDir))) * clamp(u_contactIntensity, 0.0, 1.0);
                float meshLines = max(
                    smoothstep(0.84, 0.96, abs(sin(v_localPos.x * 5.2 + v_localPos.z * 5.2))),
                    smoothstep(0.84, 0.96, abs(sin(v_localPos.y * 5.2 - v_localPos.z * 4.6)))
                );
                float contactGlow = contactSpot * (0.55 + 0.75 * meshLines);
                vec3 baseCol = mix(u_color, u_rimColor, fresnel * 0.75) * shimmer;
                vec3 col = mix(baseCol, u_contactColor * (1.1 + 0.4 * meshLines), clamp(contactGlow, 0.0, 1.0));
                float alpha = clamp((0.08 + fresnel * 0.88) * u_opacity + contactGlow * 0.55, 0.0, 0.96);
                gl_FragColor = vec4(col, alpha);
            }
        `,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide
    });
    shieldMat.color = shieldColor;

    const archetype = ship?.archetype || 'needle';
    if (archetype === 'delta') {
        const fuselage = new THREE.Mesh(new THREE.ConeGeometry(0.75, 3.8, 6), hullMat);
        fuselage.rotation.x = Math.PI / 2;
        const deltaWing = new THREE.Mesh(new THREE.ConeGeometry(2.3, 3.2, 3), trimMat);
        deltaWing.rotation.x = Math.PI / 2;
        deltaWing.scale.set(1.2, 1.0, 0.12);
        deltaWing.position.set(0, -0.05, -0.35);
        const canopy = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), canopyMat);
        canopy.scale.set(0.85, 0.5, 1.4);
        canopy.position.set(0, 0.36, 0.55);
        const finL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.75, 1.0), trimMat);
        finL.position.set(-1.1, 0.32, -1.2);
        finL.rotation.z = 0.25;
        const finR = finL.clone();
        finR.position.x = 1.1;
        finR.rotation.z = -0.25;
        group.add(fuselage, deltaWing, canopy, finL, finR);
    } else if (archetype === 'twin-boom') {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.48, 2.6, 8), hullMat);
        pod.rotation.x = Math.PI / 2;
        const boomL = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 4.0, 8), trimMat);
        boomL.rotation.x = Math.PI / 2;
        boomL.position.set(-1.15, -0.05, -0.1);
        const boomR = boomL.clone();
        boomR.position.x = 1.15;
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 0.7), hullMat);
        bridge.position.set(0, 0.45, -1.4);
        const canopy = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), canopyMat);
        canopy.scale.set(0.8, 0.55, 1.3);
        canopy.position.set(0, 0.35, 0.35);
        group.add(pod, boomL, boomR, bridge, canopy);
    } else if (archetype === 'catamaran') {
        const core = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.55, 2.8), hullMat);
        const prongL = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.36, 3.8), trimMat);
        prongL.position.set(-0.95, 0, 0.2);
        const prongR = prongL.clone();
        prongR.position.x = 0.95;
        const canopy = new THREE.Mesh(new THREE.OctahedronGeometry(0.48, 0), canopyMat);
        canopy.scale.set(0.95, 0.5, 1.35);
        canopy.position.set(0, 0.42, 0.3);
        group.add(core, prongL, prongR, canopy);
    } else {
        const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 3.8, 8), hullMat);
        fuselage.rotation.x = Math.PI / 2;
        const wings = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.18, 1.3), trimMat);
        wings.position.set(0, -0.05, -0.35);
        const canopy = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), canopyMat);
        canopy.scale.set(0.85, 0.55, 1.4);
        canopy.position.set(0, 0.42, 0.55);
        const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.75, 0.9), trimMat);
        tailFin.position.set(0, 0.48, -1.2);
        group.add(fuselage, wings, canopy, tailFin);
    }
    const shieldSphere = new THREE.Mesh(new THREE.SphereGeometry(ship?.radius || 2.35, 28, 22), shieldMat);
    shieldSphere.renderOrder = 10;
    shieldSphere.frustumCulled = false;

    group.add(shieldSphere);
    group.userData.ship = ship;
    group.userData.shieldMesh = shieldSphere;
    group.userData.shieldMaterial = shieldMat;
    if (ship) ship.mesh = group;
    return group;
}
