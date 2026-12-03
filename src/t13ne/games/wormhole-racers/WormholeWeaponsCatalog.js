/**
 * @module Games/WormholeRacers/WormholeWeaponsCatalog
 * @description Canonical Wormhole Racers Arsenal: Directed Energy / Particle Beams,
 * Hyperkinetic Ballistics, Warhead Missiles, Shield Spikes/Spurs/Blades, Radial Shield Pulses,
 * Pounding Shields, Mutual Shield-to-Shield Tunings (Interference / Attractive / Repulsive),
 * Complex Vortex Manipulation Systems (Dark Matter, Chroniton, Vortex Manipulator Hacks),
 * and Diegetic Temporal/Resonance Hardware (internally T13 Sway/Chi backed without exposing T13 jargon).
 */

import { createShipComponentDescendant } from '../../procgen/ships/T13ShipBlueprint.js';
import { getFacetAttack, getFacetRecord } from '../../modules/codex/CodexData.js';
import {
    calculateAnnexBoon,
    calculateAnnexChiCost,
    evaluateNimbedProgression,
    calculateAnnexRTandGRT
} from '../../modules/mechanics/T13AnnexRules.js';
import { classifyDescendantHitchTier } from '../../modules/mechanics/HitchRules.js';

export const WEAPON_CATEGORIES = Object.freeze([
    'directed_energy',
    'hyperkinetic',
    'missiles',
    'shield_melee',
    'shield_tuning',
    'exotic_vortex',
    'tactical_countermeasure'
]);

export const SHIELD_TUNING_MODES = Object.freeze([
    'neutral',
    'harmonic_interference',
    'attractive',
    'repulsive'
]);

export const VORTEX_HACK_PATTERNS = Object.freeze(['pinch', 'ripple', 'whip']);

const RAW_CATALOG = [
    // --- Directed Energy / Particle Beams ---
    {
        id: 'laser_beam',
        displayName: 'Pulse Laser Emitter',
        category: 'directed_energy',
        usage: 'weapon',
        techLevel: 3,
        power: 2,
        mass: 0.25,
        damage: 14,
        frequencyHz: 680,
        shieldDrain: 8,
        legalIn: ['rim', 'war_zone', 'unofficial'],
        shortDescription: 'A pulsed laser beam.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Talent', root: 'Phoenix', channel: 'Yonder', tangle: 'Phoenix', attackFacet: 'Phoenix', umbrals: ['Phoenix'], nimbeds: ['Yonder'] },
            hitches: [
                { name: 'Capacitor Heat', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Sustained beams overheat emitter coils' },
                { name: 'Power Draw', facet: 'Burden', gnarl: 'Expense', bane: 10, trigger: 'Drains ship reserve power on firing' }
            ],
            swayCostMultiplier: 1.0
        }
    },
    {
        id: 'tractor_beam',
        displayName: 'Gravimetric Tractor Beam',
        category: 'directed_energy',
        usage: 'weapon',
        techLevel: 4,
        power: 3,
        mass: 0.35,
        damage: 2,
        pullStrength: 18,
        frequencyHz: 210,
        legalIn: ['rim', 'arm_spur', 'unofficial'],
        shortDescription: 'A beam that pulls objects and ships closer.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Gossamer', channel: 'Yonder', tangle: 'Gossamer', attackFacet: 'Yonder', umbrals: ['Burden', 'Phoenix'], nimbeds: ['Yonder', 'Gossamer'] },
            hitches: [
                { name: 'Mass Drag', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Heavy targets pull back on the towing ship' },
                { name: 'Emitter Power Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Sustained lock taxes reactor output' },
                { name: 'Focus Drift', facet: 'Craft', gnarl: 'Difficulties', bane: 8, trigger: 'Sharp turns break beam lock' }
            ],
            swayCostMultiplier: 1.1
        }
    },
    {
        id: 'repulsor_beam',
        displayName: 'Gravimetric Repulsor Beam',
        category: 'directed_energy',
        usage: 'weapon',
        techLevel: 4,
        power: 3,
        mass: 0.35,
        damage: 4,
        pushStrength: 22,
        frequencyHz: 390,
        legalIn: ['rim', 'arm_spur', 'unofficial'],
        shortDescription: 'A beam that pushes objects and ships away.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Yonder', channel: 'Zeal', tangle: 'Yonder', attackFacet: 'Zeal', umbrals: ['Burden', 'Phoenix'], nimbeds: ['Yonder', 'Zeal'] },
            hitches: [
                { name: 'Recoil Kickback', facet: 'Burden', gnarl: 'Displacement', bane: 13, trigger: 'Pushing heavy hulls shoves the firing ship back' },
                { name: 'Emitter Power Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'High discharge pulses heat the array' },
                { name: 'Short Window', facet: 'Craft', gnarl: 'Difficulties', bane: 8, trigger: 'Beam diverges rapidly at long distance' }
            ],
            swayCostMultiplier: 1.1
        }
    },
    {
        id: 'shearing_beam',
        displayName: 'Harmonic Shearing Beam',
        category: 'directed_energy',
        usage: 'weapon',
        techLevel: 5,
        power: 4,
        mass: 0.4,
        damage: 20,
        vortexRipple: 4.5,
        frequencyHz: 790,
        legalIn: ['rim', 'war_zone'],
        shortDescription: 'A beam that slices open shields.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Virtue', channel: 'Inertia', tangle: 'Fury', attackFacet: 'Inertia', umbrals: ['Phoenix', 'Craft'], nimbeds: ['Yonder', 'Key'] },
            hitches: [
                { name: 'Heavy Power Drain', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Continuous cutting drains capacitors' },
                { name: 'Emitter Calibration', facet: 'Craft', gnarl: 'Difficulties', bane: 13, trigger: 'Requires retuning after heavy impacts' },
                { name: 'Loud Signature', facet: 'Trial', gnarl: 'Testing', bane: 8, trigger: 'Harmonic whine warns nearby ships' }
            ],
            swayCostMultiplier: 1.3
        }
    },
    {
        id: 'shield_destabiliser',
        displayName: 'Phase Shield Destabiliser',
        category: 'directed_energy',
        usage: 'weapon',
        techLevel: 5,
        power: 3,
        mass: 0.3,
        damage: 6,
        shieldDrain: 28,
        frequencyHz: 512,
        legalIn: ['rim', 'arm_spur', 'war_zone'],
        shortDescription: 'A beam that destabilises shields.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Fury', channel: 'Rook', tangle: 'Fury', attackFacet: 'Rook', umbrals: ['Phoenix', 'Craft'], nimbeds: ['Yonder', 'Rook'] },
            hitches: [
                { name: 'Harmonic Feedback', facet: 'Fury', gnarl: 'Berserk', bane: 13, trigger: 'Mismatched tuning rattles the firing ship shield' },
                { name: 'Power Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Sustained disruption strains power conduits' },
                { name: 'Narrow Band', facet: 'Craft', gnarl: 'Difficulties', bane: 8, trigger: 'Needs frequency lock on the target shield' }
            ],
            swayCostMultiplier: 1.2
        }
    },

    // --- Hyperkinetic Ballistics ---
    {
        id: 'autocannon_bullets',
        displayName: 'Rotary Hyperkinetic Autocannon',
        category: 'hyperkinetic',
        usage: 'weapon',
        techLevel: 2,
        power: 1,
        mass: 0.35,
        damage: 11,
        projectileSpeed: 950,
        frequencyHz: 420,
        legalIn: ['rim', 'war_zone', 'unofficial'],
        shortDescription: 'A rapid-fire rotary cannon that fires metal rounds.',
        internalBacking: {
            incarna: 'Trial',
            annex: { type: 'Skill', root: 'Trial', channel: 'Key', tangle: 'Trial', attackFacet: 'Key', umbrals: [], nimbeds: [] },
            hitches: [
                { name: 'Ammunition Feed', facet: 'Burden', gnarl: 'Expense', bane: 10, trigger: 'Limited magazine requires reloads between runs' },
                { name: 'Barrel Wear', facet: 'Craft', gnarl: 'Difficulties', bane: 6, trigger: 'Long bursts jam or wear the rotary barrels' }
            ],
            swayCostMultiplier: 0.9
        }
    },
    {
        id: 'rail_gun',
        displayName: 'Electromagnetic Rail Gun',
        category: 'hyperkinetic',
        usage: 'weapon',
        techLevel: 5,
        power: 4,
        mass: 0.55,
        damage: 30,
        projectileSpeed: 2200,
        recoilImpulse: 6,
        frequencyHz: 880,
        legalIn: ['rim', 'war_zone'],
        shortDescription: 'An electromagnetic gun that fires dense metal darts with pinpoint accuracy.',
        internalBacking: {
            incarna: 'Trial',
            annex: { type: 'Power', root: 'Key', channel: 'Zeal', tangle: 'Fury', attackFacet: 'Key', umbrals: ['Phoenix', 'Burden'], nimbeds: ['Yonder', 'Yonder', 'Key'] },
            hitches: [
                { name: 'Rail Erosion', facet: 'Craft', gnarl: 'Difficulties', bane: 16, trigger: 'High-velocity launches scar the magnetic rails' },
                { name: 'Capacitor Spike', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Each shot pulls a surge from the power plant' },
                { name: 'Heavy Recoil', facet: 'Burden', gnarl: 'Displacement', bane: 13, trigger: 'Firing kicks the ship off its line' },
                { name: 'Slug Magazine', facet: 'Burden', gnarl: 'Expense', bane: 10, trigger: 'Dense tungsten darts must be restocked' }
            ],
            swayCostMultiplier: 1.35
        }
    },
    {
        id: 'kinetic_shells',
        displayName: 'Sabot Heavy Shell Launcher',
        category: 'hyperkinetic',
        usage: 'weapon',
        techLevel: 3,
        power: 2,
        mass: 0.5,
        damage: 22,
        projectileSpeed: 1200,
        frequencyHz: 340,
        legalIn: ['rim', 'war_zone', 'unofficial'],
        shortDescription: 'A launcher that fires heavy solid shells.',
        internalBacking: {
            incarna: 'Trial',
            annex: { type: 'Talent', root: 'Burden', channel: 'Yonder', tangle: 'Burden', attackFacet: 'Burden', umbrals: ['Burden'], nimbeds: ['Yonder'] },
            hitches: [
                { name: 'Heavy Ammo', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Solid shells are heavy and limited per rack' },
                { name: 'Launcher Recoil', facet: 'Trial', gnarl: 'Displacement', bane: 10, trigger: 'Firing jolts light racing frames' }
            ],
            swayCostMultiplier: 1.0
        }
    },

    // --- Warhead Missiles ---
    {
        id: 'missile_frag',
        displayName: 'Fragmentation Swarm Missiles',
        category: 'missiles',
        usage: 'weapon',
        techLevel: 3,
        power: 1,
        mass: 0.3,
        damage: 18,
        aoeRadius: 14,
        legalIn: ['rim', 'war_zone', 'unofficial'],
        shortDescription: 'A missile that bursts into metal fragments.',
        internalBacking: {
            incarna: 'Trial',
            annex: { type: 'Talent', root: 'Trial', channel: 'Dominion', tangle: 'Trial', attackFacet: 'Dominion', umbrals: ['Burden'], nimbeds: ['Yonder'] },
            hitches: [
                { name: 'Expendable Rack', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Missiles are consumed on launch' },
                { name: 'Shrapnel Scatter', facet: 'Trial', gnarl: 'Harm', bane: 10, trigger: 'Close-range bursts can pepper the firing ship' }
            ],
            swayCostMultiplier: 1.0
        }
    },
    {
        id: 'missile_explosive',
        displayName: 'High-Explosive Concussion Torpedo',
        category: 'missiles',
        usage: 'weapon',
        techLevel: 3,
        power: 1,
        mass: 0.35,
        damage: 26,
        aoeRadius: 10,
        vortexRipple: 5,
        legalIn: ['rim', 'war_zone', 'unofficial'],
        shortDescription: 'A high-explosive torpedo.',
        internalBacking: {
            incarna: 'Trial',
            annex: { type: 'Talent', root: 'Burden', channel: 'Dominion', tangle: 'Burden', attackFacet: 'Dominion', umbrals: ['Phoenix'], nimbeds: ['Yonder'] },
            hitches: [
                { name: 'Expendable Torpedoes', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Warheads must be repurchased after firing' },
                { name: 'Volatile Magazine', facet: 'Phoenix', gnarl: 'Burning', bane: 10, trigger: 'Direct hull hits risk cooking off the rack' }
            ],
            swayCostMultiplier: 1.05
        }
    },
    {
        id: 'missile_emp',
        displayName: 'EMP Disruption Warhead',
        category: 'missiles',
        usage: 'weapon',
        techLevel: 4,
        power: 2,
        mass: 0.3,
        damage: 4,
        empDisruptionSec: 5,
        legalIn: ['rim', 'arm_spur', 'war_zone'],
        shortDescription: 'A missile that delivers an electromagnetic pulse.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Virtue', channel: 'Liberty', tangle: 'Liberty', attackFacet: 'Liberty', umbrals: ['Craft', 'Phoenix'], nimbeds: ['Yonder', 'Dominion'] },
            hitches: [
                { name: 'Expendable Warheads', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Warheads are single-use and costly to replace' },
                { name: 'Friendly Pulse Bleed', facet: 'Liberty', gnarl: 'Chance', bane: 13, trigger: 'Close detonations disrupt nearby allied electronics' },
                { name: 'Sensitive Fuses', facet: 'Craft', gnarl: 'Difficulties', bane: 8, trigger: 'EMP coils require careful arming' }
            ],
            swayCostMultiplier: 1.2
        }
    },
    {
        id: 'missile_nuclear',
        displayName: 'Fission Tactical Warhead',
        category: 'missiles',
        usage: 'weapon',
        techLevel: 6,
        power: 2,
        mass: 0.6,
        damage: 55,
        aoeRadius: 28,
        vortexRipple: 12,
        legalIn: ['war_zone'],
        shortDescription: 'A tactical nuclear missile.',
        internalBacking: {
            incarna: 'Trial',
            annex: { type: 'Power', root: 'Miasma', channel: 'Dominion', tangle: 'Miasma', attackFacet: 'Dominion', umbrals: ['Miasma', 'Wyrd'], nimbeds: ['Yonder', 'Dominion', 'Dominion'] },
            hitches: [
                { name: 'War-Zone Contraband', facet: 'Liberty', gnarl: 'Ruling', bane: 16, trigger: 'Strictly illegal outside war zones' },
                { name: 'Radiation Fallout', facet: 'Miasma', gnarl: 'Noxious', bane: 16, trigger: 'Detonation leaves hazardous fallout along the track' },
                { name: 'Single-Use Fission Core', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Expensive warhead expended on launch' }
            ],
            swayCostMultiplier: 1.6
        }
    },
    {
        id: 'missile_fusion',
        displayName: 'Thermonuclear Fusion Lance Missile',
        category: 'missiles',
        usage: 'weapon',
        techLevel: 7,
        power: 3,
        mass: 0.65,
        damage: 68,
        aoeRadius: 32,
        vortexRipple: 15,
        legalIn: ['war_zone'],
        shortDescription: 'A thermonuclear fusion missile.',
        internalBacking: {
            incarna: 'Trial',
            annex: { type: 'Power', root: 'Dominion', channel: 'Phoenix', tangle: 'Phoenix', attackFacet: 'Phoenix', umbrals: ['Phoenix', 'Miasma'], nimbeds: ['Yonder', 'Phoenix', 'Phoenix'] },
            hitches: [
                { name: 'War-Zone Contraband', facet: 'Liberty', gnarl: 'Ruling', bane: 16, trigger: 'Banned in all civilian and rim leagues' },
                { name: 'Thermal Backwash', facet: 'Phoenix', gnarl: 'Burning', bane: 16, trigger: 'Close detonations sear the launching ship' },
                { name: 'Single-Use Fusion Bottle', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Expensive warhead consumed per shot' }
            ],
            swayCostMultiplier: 1.8
        }
    },
    {
        id: 'missile_plasma',
        displayName: 'Magneto-Plasma Seeker',
        category: 'missiles',
        usage: 'weapon',
        techLevel: 5,
        power: 2,
        mass: 0.38,
        damage: 34,
        shieldDrain: 24,
        legalIn: ['rim', 'war_zone'],
        shortDescription: 'A missile with a superheated plasma warhead.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Virtue', channel: 'Phoenix', tangle: 'Phoenix', attackFacet: 'Phoenix', umbrals: ['Phoenix', 'Craft'], nimbeds: ['Yonder', 'Phoenix'] },
            hitches: [
                { name: 'Magnetic Bottle Decay', facet: 'Fury', gnarl: 'Burning', bane: 13, trigger: 'Armed plasma missiles destabilise if held too long' },
                { name: 'Expendable Seekers', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Consumed on launch' },
                { name: 'Hot Exhaust', facet: 'Phoenix', gnarl: 'Burning', bane: 8, trigger: 'Launch flare exposes the ship thermal profile' }
            ],
            swayCostMultiplier: 1.4
        }
    },
    {
        id: 'missile_gravity',
        displayName: 'Grav-Well Singularity Pod',
        category: 'missiles',
        usage: 'weapon',
        techLevel: 6,
        power: 3,
        mass: 0.5,
        damage: 22,
        vortexPinch: 11,
        legalIn: ['war_zone', 'unofficial'],
        shortDescription: 'A warhead that creates a brief gravity well.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Burden', channel: 'Wyrd', tangle: 'Burden', attackFacet: 'Wyrd', umbrals: ['Burden', 'Craft'], nimbeds: ['Yonder', 'Gossamer'] },
            hitches: [
                { name: 'Indiscriminate Pull', facet: 'Burden', gnarl: 'Displacement', bane: 13, trigger: 'Gravity well pulls any ship passing through it' },
                { name: 'Single-Use Pod', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Singularity core collapses after detonation' },
                { name: 'League Scrutiny', facet: 'Liberty', gnarl: 'Ruling', bane: 10, trigger: 'Flagged as illegal in sanctioned leagues' }
            ],
            swayCostMultiplier: 1.7
        }
    },
    {
        id: 'missile_antimatter',
        displayName: 'Magnetic-Bottle Antimatter Torpedo',
        category: 'missiles',
        usage: 'weapon',
        techLevel: 8,
        power: 4,
        mass: 0.7,
        damage: 92,
        aoeRadius: 38,
        vortexRipple: 20,
        legalIn: ['war_zone'],
        shortDescription: 'A torpedo with an antimatter warhead.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Virtue', channel: 'Dominion', tangle: 'Phoenix', attackFacet: 'Dominion', umbrals: ['Phoenix', 'Wyrd'], nimbeds: ['Yonder', 'Dominion', 'Zeal'] },
            hitches: [
                { name: 'Magnetic Containment Failure', facet: 'Wyrd', gnarl: 'Harm', bane: 16, trigger: 'Power loss to the warhead rack risks catastrophic annihilation' },
                { name: 'War-Zone Contraband', facet: 'Liberty', gnarl: 'Ruling', bane: 16, trigger: 'Capital offence in any league outside active war zones' },
                { name: 'Exotic Fuel Cost', facet: 'Burden', gnarl: 'Expense', bane: 16, trigger: 'Antimatter charge is extraordinarily expensive to replace' }
            ],
            swayCostMultiplier: 2.2
        }
    },

    // --- Shield Melee & Contact Systems ---
    {
        id: 'shield_spikes',
        displayName: 'Harmonic Shield Spikes',
        category: 'shield_melee',
        usage: 'shield',
        shieldModType: 'spikes',
        techLevel: 4,
        power: 2,
        mass: 0.2,
        contactDamage: 18,
        frequencyHz: 460,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'galactic', 'war_zone'],
        shortDescription: 'Spikes projected from a ship shield.',
        internalBacking: {
            incarna: 'Rook',
            annex: { type: 'Power', root: 'Rook', channel: 'Key', tangle: 'Rook', attackFacet: 'Key', umbrals: ['Phoenix', 'Rook'], nimbeds: ['Key', 'Trial'] },
            hitches: [
                { name: 'Contact Only', facet: 'Key', gnarl: 'Limit', bane: 13, trigger: 'Requires direct shield-to-shield contact' },
                { name: 'Shield Power Drain', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Projected spikes thin out the base shield field' },
                { name: 'Visible Projection', facet: 'Rook', gnarl: 'Exposed', bane: 8, trigger: 'Spikes telegraph aggressive ramming intent' }
            ],
            swayCostMultiplier: 1.15
        }
    },
    {
        id: 'shield_spurs',
        displayName: 'Aft Interceptor Shield Spurs',
        category: 'shield_melee',
        usage: 'shield',
        shieldModType: 'spurs',
        techLevel: 4,
        power: 2,
        mass: 0.22,
        contactDamage: 16,
        frequencyHz: 480,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'galactic', 'war_zone'],
        shortDescription: 'Rearward fins projected from a ship shield.',
        internalBacking: {
            incarna: 'Rook',
            annex: { type: 'Power', root: 'Rook', channel: 'Gossamer', tangle: 'Gossamer', attackFacet: 'Gossamer', umbrals: ['Phoenix', 'Rook'], nimbeds: ['Gossamer', 'Trial'] },
            hitches: [
                { name: 'Rear Arc Only', facet: 'Key', gnarl: 'Limit', bane: 13, trigger: 'Only strikes pursuers in the aft arc' },
                { name: 'Snag Risk', facet: 'Gossamer', gnarl: 'Tangling', bane: 13, trigger: 'Can catch on rival shields and drag both ships' },
                { name: 'Shield Power Drain', facet: 'Phoenix', gnarl: 'Burning', bane: 8, trigger: 'Draws continuous shield power while active' }
            ],
            swayCostMultiplier: 1.15
        }
    },
    {
        id: 'shield_blades',
        displayName: 'Monomolecular Shield Blades',
        category: 'shield_melee',
        usage: 'shield',
        shieldModType: 'blades',
        techLevel: 5,
        power: 3,
        mass: 0.25,
        contactDamage: 24,
        frequencyHz: 540,
        legalIn: ['system', 'arm_spur', 'rim', 'galactic', 'war_zone'],
        shortDescription: 'Sharp blades projected from a ship shield.',
        internalBacking: {
            incarna: 'Rook',
            annex: { type: 'Power', root: 'Rook', channel: 'Inertia', tangle: 'Trial', attackFacet: 'Inertia', umbrals: ['Phoenix', 'Craft'], nimbeds: ['Key', 'Inertia'] },
            hitches: [
                { name: 'Contact Only', facet: 'Key', gnarl: 'Limit', bane: 13, trigger: 'Requires close side-swipe contact' },
                { name: 'Edge Tuning', facet: 'Craft', gnarl: 'Difficulties', bane: 13, trigger: 'Blades lose coherence if shield harmonics drift' },
                { name: 'High Shield Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 10, trigger: 'Maintaining monomolecular edges strains the shield generator' }
            ],
            swayCostMultiplier: 1.3
        }
    },
    {
        id: 'shield_pulse',
        displayName: 'Radial Shield Pulse Discharge',
        category: 'shield_melee',
        usage: 'shield',
        shieldModType: 'pulse',
        techLevel: 5,
        power: 3,
        mass: 0.28,
        damage: 20,
        shockwaveRadius: 18,
        frequencyHz: 600,
        legalIn: ['arm_spur', 'rim', 'galactic', 'war_zone'],
        shortDescription: 'A shield discharge that releases an outward pulse.',
        internalBacking: {
            incarna: 'Rook',
            annex: { type: 'Power', root: 'Rook', channel: 'Zeal', tangle: 'Fury', attackFacet: 'Zeal', umbrals: ['Phoenix', 'Rook'], nimbeds: ['Dominion', 'Zeal'] },
            hitches: [
                { name: 'Momentary Shield Drop', facet: 'Rook', gnarl: 'Blockage', bane: 13, trigger: 'Discharging the pulse briefly weakens shield cover' },
                { name: 'Capacitor Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Requires power recovery between pulses' },
                { name: 'Indiscriminate Shockwave', facet: 'Fury', gnarl: 'Displacement', bane: 10, trigger: 'Pushes nearby obstacles and allies alike' }
            ],
            swayCostMultiplier: 1.35
        }
    },
    {
        id: 'pounding_shield',
        displayName: 'Pounding Kinetic Resonance Shield',
        category: 'shield_melee',
        usage: 'shield',
        shieldModType: 'pounding',
        techLevel: 5,
        power: 3,
        mass: 0.35,
        contactDamage: 22,
        vortexImpactStrength: 11,
        frequencyHz: 320,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'galactic', 'war_zone'],
        shortDescription: 'A reinforced elastic shield built for ramming.',
        internalBacking: {
            incarna: 'Rook',
            annex: { type: 'Power', root: 'Rook', channel: 'Burden', tangle: 'Burden', attackFacet: 'Burden', umbrals: ['Burden', 'Phoenix'], nimbeds: ['Rook', 'Burden'] },
            hitches: [
                { name: 'Heavy Reinforcement', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Adds noticeable mass to the hull' },
                { name: 'Contact Only', facet: 'Key', gnarl: 'Limit', bane: 13, trigger: 'Must physically ram the target or wall' },
                { name: 'High Power Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 10, trigger: 'Elastic resonance coils demand steady power' }
            ],
            swayCostMultiplier: 1.4
        }
    },

    // --- Mutual Shield-to-Shield Tunings (Always Legal in Galactic League) ---
    {
        id: 'shield_harmonic_interference',
        displayName: 'Adaptive Shield Interference Tuner',
        category: 'shield_tuning',
        usage: 'shield',
        shieldTuningMode: 'harmonic_interference',
        techLevel: 4,
        power: 2,
        mass: 0.15,
        frequencyHz: 520,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'core', 'galactic', 'war_zone'],
        shortDescription: 'A shield tuner that interferes with neighbouring shields.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Fury', channel: 'Rook', tangle: 'Fury', attackFacet: 'Rook', umbrals: ['Craft', 'Phoenix'], nimbeds: ['Rook', 'Yonder'] },
            hitches: [
                { name: 'Tuning Match Required', facet: 'Craft', gnarl: 'Difficulties', bane: 13, trigger: 'Effectiveness drops if rival retunes frequency' },
                { name: 'Mutual Static', facet: 'Fury', gnarl: 'Berserk', bane: 13, trigger: 'Creates minor feedback on the user shield' },
                { name: 'Close Range', facet: 'Key', gnarl: 'Limit', bane: 8, trigger: 'Only affects neighbouring ships' }
            ],
            swayCostMultiplier: 1.1
        }
    },
    {
        id: 'shield_attractive_tuner',
        displayName: 'Attractive Mutual Shield Coupler',
        category: 'shield_tuning',
        usage: 'shield',
        shieldTuningMode: 'attractive',
        techLevel: 4,
        power: 2,
        mass: 0.18,
        pullStrength: 14,
        frequencyHz: 410,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'core', 'galactic', 'war_zone'],
        shortDescription: 'A shield tuner that draws neighbouring shields together.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Gossamer', channel: 'Yonder', tangle: 'Gossamer', attackFacet: 'Yonder', umbrals: ['Craft', 'Phoenix'], nimbeds: ['Yonder', 'Gossamer'] },
            hitches: [
                { name: 'Mutual Pull', facet: 'Gossamer', gnarl: 'Tangling', bane: 13, trigger: 'Draws both ships toward each other equally' },
                { name: 'Close Range', facet: 'Key', gnarl: 'Limit', bane: 13, trigger: 'Requires proximity to lock shields' },
                { name: 'Shield Power Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 8, trigger: 'Adds load to the shield array' }
            ],
            swayCostMultiplier: 1.15
        }
    },
    {
        id: 'shield_repulsive_tuner',
        displayName: 'Repulsive Mutual Shield Polariser',
        category: 'shield_tuning',
        usage: 'shield',
        shieldTuningMode: 'repulsive',
        techLevel: 4,
        power: 2,
        mass: 0.18,
        pushStrength: 16,
        frequencyHz: 475,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'core', 'galactic', 'war_zone'],
        shortDescription: 'A shield tuner that pushes neighbouring shields apart.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Rook', channel: 'Zeal', tangle: 'Yonder', attackFacet: 'Zeal', umbrals: ['Craft', 'Phoenix'], nimbeds: ['Yonder', 'Zeal'] },
            hitches: [
                { name: 'Mutual Push', facet: 'Burden', gnarl: 'Displacement', bane: 13, trigger: 'Shoves the user away at the same time as the rival' },
                { name: 'Close Range', facet: 'Key', gnarl: 'Limit', bane: 13, trigger: 'Only works against adjacent ships' },
                { name: 'Shield Power Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 8, trigger: 'Adds load to the shield array' }
            ],
            swayCostMultiplier: 1.15
        }
    },

    // --- Exotic & Multi-Step Vortex Manipulation ---
    {
        id: 'dark_matter_projector',
        displayName: 'Dark Matter Mass Projector',
        category: 'exotic_vortex',
        usage: 'weapon',
        techLevel: 7,
        power: 5,
        mass: 0.55,
        damage: 28,
        requiresTimingLock: true,
        minHarmonicTimingAccuracy: 0.6,
        vortexPinch: 14,
        frequencyHz: 180,
        legalIn: ['rim', 'war_zone', 'unofficial'],
        shortDescription: 'A launcher that fires dark-matter packets.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Burden', channel: 'Wyrd', tangle: 'Burden', attackFacet: 'Wyrd', umbrals: ['Craft', 'Burden'], nimbeds: ['Yonder', 'Wyrd', 'Burden'] },
            hitches: [
                { name: 'Timing Lock Required', facet: 'Craft', gnarl: 'Difficulties', bane: 16, trigger: 'Fails to form a stable packet without harmonic alignment' },
                { name: 'Exotic Containment', facet: 'Burden', gnarl: 'Expense', bane: 16, trigger: 'Dark-matter charges are heavy and costly to replenish' },
                { name: 'Reactor Spike', facet: 'Phoenix', gnarl: 'Burning', bane: 16, trigger: 'Firing pulls heavy load from the power plant' }
            ],
            swayCostMultiplier: 1.9
        }
    },
    {
        id: 'chroniton_cannon',
        displayName: 'Chroniton Cadence Cannon',
        category: 'exotic_vortex',
        usage: 'weapon',
        techLevel: 8,
        power: 5,
        mass: 0.5,
        damage: 24,
        temporalSlipSec: 1.5,
        requiresTimingLock: true,
        minHarmonicTimingAccuracy: 0.72,
        frequencyHz: 960,
        legalIn: ['war_zone', 'unofficial'],
        shortDescription: 'A cannon that fires timed chroniton pulses.',
        internalBacking: {
            incarna: 'Inertia',
            annex: { type: 'Power', root: 'Inertia', channel: 'Quiet', tangle: 'Inertia', attackFacet: 'Quiet', umbrals: ['Inertia', 'Craft'], nimbeds: ['Yonder', 'Inertia', 'Quiet'] },
            hitches: [
                { name: 'Strict Cadence Lock', facet: 'Craft', gnarl: 'Difficulties', bane: 16, trigger: 'Requires precise harmonic cadence before firing' },
                { name: 'Temporal Drift', facet: 'Inertia', gnarl: 'Time', bane: 16, trigger: 'Misfires skew shipboard clocks and reaction timing' },
                { name: 'War-Zone Contraband', facet: 'Liberty', gnarl: 'Ruling', bane: 16, trigger: 'Prohibited in all sanctioned racing leagues' }
            ],
            swayCostMultiplier: 2.1
        }
    },
    {
        id: 'vortex_manipulator_hack',
        displayName: 'Vortex Manipulator Conduit Hack',
        category: 'exotic_vortex',
        usage: 'wiring',
        techLevel: 6,
        power: 4,
        mass: 0.25,
        requiresTimingLock: true,
        minHarmonicTimingAccuracy: 0.55,
        frequencyHz: 620,
        legalIn: ['rim', 'arm_spur', 'war_zone', 'unofficial'],
        shortDescription: 'A conduit rig that lets the engine disturb the wormhole wall.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Yonder', channel: 'Wyrd', tangle: 'Craft', attackFacet: 'Wyrd', umbrals: ['Craft', 'Phoenix'], nimbeds: ['Yonder', 'Wyrd'] },
            hitches: [
                { name: 'Harmonic Backlash', facet: 'Fury', gnarl: 'Displacement', bane: 13, trigger: 'Misaligned hacks kick back and slow the user ship' },
                { name: 'Engineer Attention', facet: 'Craft', gnarl: 'Difficulties', bane: 13, trigger: 'Requires deliberate multi-step conduit alignment' },
                { name: 'Drive Strain', facet: 'Phoenix', gnarl: 'Burning', bane: 10, trigger: 'Taxes the vortex drive while active' }
            ],
            swayCostMultiplier: 1.75
        }
    },

    // --- Diegetic Tech Upgrades (T13 Sway/Chi backed internally, zero exposed jargon) ---
    {
        id: 'phase_slip_dampener',
        displayName: 'Phase-Slip Dampener Matrix',
        category: 'tactical_countermeasure',
        usage: 'shield',
        techLevel: 4,
        power: 1,
        mass: 0.12,
        pinchResistance: 0.65,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'core', 'galactic', 'war_zone'],
        shortDescription: 'A dampener that steadies a ship against wake turbulence.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Talent', root: 'Quiet', channel: 'Rook', tangle: 'Quiet', attackFacet: null, umbrals: ['Craft'], nimbeds: ['Rook'] },
            hitches: [
                { name: 'Harmonic Tuning', facet: 'Craft', gnarl: 'Difficulties', bane: 13, trigger: 'Must be matched to the ship shield frequency' },
                { name: 'Passive Only', facet: 'Rook', gnarl: 'Blockage', bane: 10, trigger: 'Dampens wake turbulence but offers no active thrust' }
            ],
            internalParadigm: 'yin_dampener',
            internalSway: 'Serenity'
        }
    },
    {
        id: 'thermal_surge_capacitor',
        displayName: 'Thermal Surge Overdrive Capacitor',
        category: 'tactical_countermeasure',
        usage: 'power-plant',
        techLevel: 4,
        power: 3,
        mass: 0.22,
        surgeBoostMultiplier: 1.35,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'core', 'galactic', 'war_zone'],
        shortDescription: 'A capacitor that dumps reserve power into the drives.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Talent', root: 'Virtue', channel: 'Zeal', tangle: 'Phoenix', attackFacet: null, umbrals: ['Phoenix'], nimbeds: ['Zeal'] },
            hitches: [
                { name: 'Thermal Spike', facet: 'Phoenix', gnarl: 'Burning', bane: 13, trigger: 'Dumping reserve charge heats drive conduits' },
                { name: 'Recharge Window', facet: 'Burden', gnarl: 'Expense', bane: 10, trigger: 'Capacitor bank must refill before another surge' }
            ],
            internalParadigm: 'yang_overdrive',
            internalSway: 'Fevers'
        }
    },
    {
        id: 'conduit_fouling_spores',
        displayName: 'Resonance-Fouling Micro-Chaff',
        category: 'tactical_countermeasure',
        usage: 'weapon',
        techLevel: 5,
        power: 2,
        mass: 0.2,
        detunePenalty: 0.18,
        legalIn: ['rim', 'war_zone', 'unofficial'],
        shortDescription: 'A dispenser that drops conductive chaff behind the ship.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Miasma', channel: 'Craft', tangle: 'Miasma', attackFacet: 'Craft', umbrals: ['Miasma', 'Burden'], nimbeds: ['Yonder', 'Wyrd'] },
            hitches: [
                { name: 'Expendable Canisters', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Chaff canisters must be restocked between races' },
                { name: 'Aft Release Only', facet: 'Key', gnarl: 'Limit', bane: 13, trigger: 'Only threatens trailing ships' },
                { name: 'Fouling Residue', facet: 'Miasma', gnarl: 'Noxious', bane: 10, trigger: 'Leaves conductive dust around aft vents' }
            ],
            internalSway: 'Taint'
        }
    },
    {
        id: 'transponder_spoofer',
        displayName: 'Scrutineering Transponder Spoofer',
        category: 'tactical_countermeasure',
        usage: 'wiring',
        techLevel: 5,
        power: 1,
        mass: 0.1,
        inspectionMaskStrength: 0.72,
        legalIn: ['rim', 'unofficial', 'arm_spur'],
        shortDescription: 'A device that fakes transponder and power readings.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Heresy', channel: 'Enigma', tangle: 'Heresy', attackFacet: null, umbrals: ['Wyrd', 'Craft'], nimbeds: ['Enigma', 'Heresy'] },
            hitches: [
                { name: 'Scrutineer Risk', facet: 'Liberty', gnarl: 'Ruling', bane: 13, trigger: 'Discovery brings immediate disqualification or fines' },
                { name: 'Fragile Mask', facet: 'Heresy', gnarl: 'Distorted', bane: 13, trigger: 'Deep physical inspection exposes the spoofed readings' },
                { name: 'Calibration Drift', facet: 'Craft', gnarl: 'Difficulties', bane: 10, trigger: 'Must be updated after installing new parts' }
            ],
            internalSway: 'Covers'
        }
    },
    {
        id: 'inertial_anchor_lock',
        displayName: 'Gyrostabilized Inertial Anchor',
        category: 'tactical_countermeasure',
        usage: 'thrusters',
        techLevel: 4,
        power: 2,
        mass: 0.3,
        knockbackResistance: 0.7,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'core', 'galactic', 'war_zone'],
        shortDescription: 'A gyrostabilised mount that resists external pushes and pulls.',
        internalBacking: {
            incarna: 'Trial',
            annex: { type: 'Talent', root: 'Burden', channel: 'Rook', tangle: 'Burden', attackFacet: null, umbrals: ['Burden'], nimbeds: ['Rook'] },
            hitches: [
                { name: 'Dead Weight', facet: 'Burden', gnarl: 'Expense', bane: 13, trigger: 'Heavy gyroscopic mount lowers acceleration slightly' },
                { name: 'Power Draw', facet: 'Phoenix', gnarl: 'Burning', bane: 10, trigger: 'Spooling the gyros draws steady ship power' }
            ],
            internalSway: 'Endurance'
        }
    },
    {
        id: 'harmonic_lookahead_array',
        displayName: 'Harmonic Look-Ahead Sensor Array',
        category: 'tactical_countermeasure',
        usage: 'sensors',
        techLevel: 4,
        power: 1,
        mass: 0.12,
        lookaheadBonusU: 0.12,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'core', 'galactic', 'war_zone'],
        shortDescription: 'A long-range sensor array for reading conditions ahead.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Talent', root: 'Key', channel: 'Yonder', tangle: 'Key', attackFacet: null, umbrals: ['Craft'], nimbeds: ['Yonder'] },
            hitches: [
                { name: 'Signal Noise', facet: 'Yonder', gnarl: 'Distorted', bane: 13, trigger: 'Severe turbulence degrades long-range readings' },
                { name: 'Sensor Alignment', facet: 'Craft', gnarl: 'Difficulties', bane: 10, trigger: 'Array needs calibration after hard impacts' }
            ],
            internalSway: 'Insight'
        }
    },
    {
        id: 'sponsor_overdrive_rig',
        displayName: 'Telemetry Broadcast Sponsor Rig',
        category: 'tactical_countermeasure',
        usage: 'cockpit',
        techLevel: 3,
        power: 1,
        mass: 0.14,
        prizeBonusRatio: 0.2,
        legalIn: ['orbital', 'system', 'arm_spur', 'rim', 'core', 'galactic'],
        shortDescription: 'A broadcast rig that sends live race telemetry to sponsors.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Skill', root: 'Awe', channel: 'Yonder', tangle: 'Dominion', attackFacet: null, umbrals: [], nimbeds: [] },
            hitches: [
                { name: 'Open Broadcast', facet: 'Key', gnarl: 'Exposed', bane: 10, trigger: 'Broadcasts ship telemetry publicly during the race' },
                { name: 'Sponsor Demands', facet: 'Dominion', gnarl: 'Limit', bane: 6, trigger: 'Requires clean league-legal finishes to pay out' }
            ],
            internalSway: 'Splendour'
        }
    },
    {
        id: 'chrono_slip_anchor',
        displayName: 'Micro-Chrono Teleport Anchor',
        category: 'tactical_countermeasure',
        usage: 'vortex-drive',
        techLevel: 7,
        power: 4,
        mass: 0.3,
        chiActivationCost: 1,
        rewindSeconds: 2.5,
        legalIn: ['arm_spur', 'rim', 'unofficial'],
        shortDescription: 'A temporal buffer that pulls a ship back a few seconds.',
        internalBacking: {
            incarna: 'Inertia',
            annex: { type: 'Power', root: 'Inertia', channel: 'Liberty', tangle: 'Inertia', attackFacet: null, umbrals: ['Inertia', 'Phoenix'], nimbeds: ['Inertia', 'Liberty'] },
            hitches: [
                { name: 'Temporal Strain', facet: 'Inertia', gnarl: 'Time', bane: 16, trigger: 'Rewinding stresses hull seals and crew orientation' },
                { name: 'Heavy Power Surge', facet: 'Phoenix', gnarl: 'Burning', bane: 16, trigger: 'Consumes a major reserve surge on activation' },
                { name: 'Single Buffer Window', facet: 'Craft', gnarl: 'Limit', bane: 13, trigger: 'Cannot chain rewinds back to back' }
            ],
            internalParadigm: 'chi_rewind',
            internalCost: 'Chi'
        }
    },
    {
        id: 'rift_echo_projector',
        displayName: 'Anomalous Rift-Echo Stabilizer',
        category: 'exotic_vortex',
        usage: 'wiring',
        techLevel: 8,
        power: 4,
        mass: 0.25,
        requiresTimingLock: true,
        minHarmonicTimingAccuracy: 0.65,
        legalIn: ['unofficial', 'rim'],
        shortDescription: 'An experimental resonator that briefly reverses local polarity.',
        internalBacking: {
            incarna: 'Craft',
            annex: { type: 'Power', root: 'Enigma', channel: 'Wyrd', tangle: 'Liberty', attackFacet: 'Wyrd', umbrals: ['Enigma', 'Phoenix'], nimbeds: ['Yonder', 'Wyrd'] },
            hitches: [
                { name: 'Unpredictable Polarity', facet: 'Liberty', gnarl: 'Chance', bane: 16, trigger: 'Local polarity inversions can rattle the user ship' },
                { name: 'Experimental Prototype', facet: 'Craft', gnarl: 'Difficulties', bane: 16, trigger: 'Requires skilled tuning between races' },
                { name: 'Unsanctioned Tech', facet: 'Liberty', gnarl: 'Ruling', bane: 13, trigger: 'Only tolerated in rim and unofficial circuits' }
            ],
            internalParadigm: 'twist_echo'
        }
    }
];

export const WORMHOLE_WEAPONS_CATALOG = Object.freeze(
    RAW_CATALOG.map(entry => Object.freeze({ ...entry }))
);

export function getWeaponById(id) {
    return WORMHOLE_WEAPONS_CATALOG.find(w => w.id === id) || null;
}

export function getWeaponsForLeague(leagueType = 'rim', category = null) {
    const typeKey = String(leagueType || 'rim').toLowerCase();
    return WORMHOLE_WEAPONS_CATALOG.filter(w => {
        if (category && w.category !== category) return false;
        return Array.isArray(w.legalIn) && w.legalIn.includes(typeKey);
    });
}

function buildMasterAnnex(spec) {
    const annexSpec = spec?.internalBacking?.annex;
    if (!annexSpec) return null;
    const umbrals = Array.isArray(annexSpec.umbrals) ? [...annexSpec.umbrals] : [];
    const nimbeds = Array.isArray(annexSpec.nimbeds) ? [...annexSpec.nimbeds] : [];
    const tangle = annexSpec.tangle || annexSpec.root;
    const proficiencies = [
        { role: 'root', facet: annexSpec.root },
        { role: 'channel', facet: annexSpec.channel },
        ...umbrals.map(facet => ({ role: 'umbral', facet })),
        ...nimbeds.map(facet => ({ role: 'nimbed', facet }))
    ];
    return {
        name: spec.displayName,
        type: annexSpec.type || 'Skill',
        rootFacet: annexSpec.root,
        channelFacet: annexSpec.channel,
        tangleFacet: tangle,
        umbralFacets: umbrals,
        nimbedFacets: nimbeds,
        proficiencies
    };
}

export function createWeaponDescendant(weaponId, overrides = {}) {
    const spec = getWeaponById(weaponId);
    if (!spec) return null;

    const masterAnnex = buildMasterAnnex(spec);
    const rawHitches = Array.isArray(overrides.hitches)
        ? overrides.hitches
        : (spec.internalBacking?.hitches || []);
    const hitches = rawHitches.map(h => {
        const bane = Number(h.bane ?? h.boon ?? 0);
        return {
            ...h,
            hitchType: h.hitchType || getFacetRecord(h.facet)?.Hitch || h.facet,
            gnarlName: h.gnarlName || h.gnarl,
            tier: h.tier || (bane > 0 ? classifyDescendantHitchTier(bane, 13) : 'Quirk')
        };
    });
    const descPatternType = spec.usage === 'weapon'
        ? 'Weapon'
        : (spec.usage === 'shield' ? 'Armour' : 'Tool');

    const comp = createShipComponentDescendant({
        id: spec.id,
        name: spec.displayName,
        usage: spec.usage,
        descendantPatternType: descPatternType,
        incarna: spec.internalBacking?.incarna || 'Craft',
        techLevel: spec.techLevel,
        power: spec.power,
        mass: spec.mass,
        frequencyHz: spec.frequencyHz || 440,
        harmonicOrder: 3,
        masterAnnex,
        hitches,
        ...overrides
    });
    comp.weaponCatalogId = spec.id;
    comp.weaponCategory = spec.category;
    comp.shortDescription = spec.shortDescription;
    comp.legalIn = [...spec.legalIn];
    const annexSpec = spec.internalBacking?.annex;
    if (annexSpec && masterAnnex) {
        const boonInfo = calculateAnnexBoon(masterAnnex);
        const chiInfo = calculateAnnexChiCost(masterAnnex, { boon: boonInfo.boon });
        const timing = calculateAnnexRTandGRT(masterAnnex, { boon: boonInfo.boon, size: comp.size || 1 });
        const umbrals = masterAnnex.umbralFacets;
        const nimbeds = masterAnnex.nimbedFacets;
        // Rook Incarna on armour/shields/defences grants the Passive Rook Nimbed automatically (no Chi cost or cap slot).
        const automaticNimbeds = comp.incarna === 'Rook' ? ['Rook'] : [];
        const purchasedProg = evaluateNimbedProgression(nimbeds, umbrals.length, 'Intrepid');
        const effectiveProg = evaluateNimbedProgression([...nimbeds, ...automaticNimbeds], umbrals.length, 'Intrepid');
        comp.annex = {
            type: masterAnnex.type,
            root: annexSpec.root,
            channel: annexSpec.channel,
            tangle: masterAnnex.tangleFacet,
            attack: annexSpec.attackFacet ? (getFacetAttack(annexSpec.attackFacet)?.attack ?? null) : null,
            umbrals: [...umbrals],
            nimbeds: [...nimbeds],
            automaticNimbeds,
            hasPassiveRookNimbed: comp.incarna === 'Rook',
            boon: boonInfo.boon,
            score: boonInfo.score,
            draw: boonInfo.draw,
            chiCost: chiInfo.totalChiCost,
            rt: timing.rt,
            grt: timing.grt,
            reach: timing.reach,
            nimbedProgression: { ...purchasedProg, grants: effectiveProg.grants }
        };
    } else {
        comp.annex = null;
    }
    comp.combatStats = {
        damage: spec.damage || 0,
        shieldDrain: spec.shieldDrain || 0,
        shieldModType: spec.shieldModType || null,
        shieldTuningMode: spec.shieldTuningMode || null,
        vortexImpactStrength: spec.vortexImpactStrength || 0,
        requiresTimingLock: Boolean(spec.requiresTimingLock)
    };
    return comp;
}

/**
 * Resolves mutual shield-to-shield interaction between two racing ships:
 * harmonic interference, attractive lock, repulsive push-off, or pounding shield impact (with vortex deformation).
 */
export function evaluateShieldInteraction({
    sourceShip = {},
    targetShip = {},
    tuningMode = 'harmonic_interference',
    poundingImpact = false,
    wormholeEnv = null,
    u = 0.5,
    theta = 0
} = {}) {
    const mode = SHIELD_TUNING_MODES.includes(tuningMode) ? tuningMode : 'neutral';
    const srcFreq = Number(sourceShip?.currentTuning?.ratio?.[0] || 1) / Number(sourceShip?.currentTuning?.ratio?.[1] || 1);
    const dstFreq = Number(targetShip?.currentTuning?.ratio?.[0] || 1) / Number(targetShip?.currentTuning?.ratio?.[1] || 1);
    const freqDelta = Math.abs(srcFreq - dstFreq);

    let targetHarmonyDelta = 0;
    let relativeRadialForce = 0;
    let relativeSpeedDelta = 0;
    let vortexDistortion = null;

    if (mode === 'harmonic_interference') {
        // Close harmonic lock interferes strongly with rival shield stability
        const lockQuality = Math.max(0.25, 1 - freqDelta * 0.8);
        targetHarmonyDelta = Number((-0.24 * lockQuality).toFixed(3));
    } else if (mode === 'attractive') {
        relativeRadialForce = -14; // pulls ships together / enables boarding or slipstream tow
        relativeSpeedDelta = 12;
    } else if (mode === 'repulsive') {
        relativeRadialForce = 18; // mutual bounce separation
        relativeSpeedDelta = -8;
    }

    if (poundingImpact) {
        relativeRadialForce += 22;
        targetHarmonyDelta = Number((targetHarmonyDelta - 0.12).toFixed(3));
        if (wormholeEnv?.applyPoundingShieldImpact) {
            vortexDistortion = wormholeEnv.applyPoundingShieldImpact({ u, theta, impulse: 11, duration: 4.5 });
        }
    }

    return {
        ok: true,
        tuningMode: mode,
        poundingImpact: Boolean(poundingImpact),
        targetHarmonyDelta,
        relativeRadialForce,
        relativeSpeedDelta,
        vortexDistortion
    };
}

/**
 * Multi-step Vortex Manipulator Hack (not point-and-shoot): requires harmonic timing alignment >= threshold
 * to inject a 'pinch', 'ripple', or 'whip' wave directly into WormholeEnvironment.
 */
export function executeVortexManipulatorHack({
    wormholeEnv = null,
    pattern = 'ripple',
    u = 0.5,
    theta = 0,
    timingAccuracy = 0.8,
    engineerSkillFactor = 1.0
} = {}) {
    const cleanPattern = VORTEX_HACK_PATTERNS.includes(pattern) ? pattern : 'ripple';
    const acc = Math.max(0, Math.min(1, Number(timingAccuracy) || 0));
    const minReq = cleanPattern === 'pinch' ? 0.62 : (cleanPattern === 'whip' ? 0.58 : 0.5);

    if (acc < minReq) {
        return {
            ok: false,
            error: 'TIMING_MISALIGNED',
            pattern: cleanPattern,
            timingAccuracy: acc,
            requiredAccuracy: minReq,
            backlashSpeedPenalty: -24
        };
    }

    const strength = (cleanPattern === 'pinch' ? 13 : (cleanPattern === 'whip' ? 11 : 8.5)) * Math.max(0.6, Number(engineerSkillFactor) || 1);
    const distortion = wormholeEnv?.applyVortexHack
        ? wormholeEnv.applyVortexHack({ kind: cleanPattern, u, theta, strength, duration: 5.5 })
        : { kind: cleanPattern, u, theta, strength };

    return {
        ok: true,
        pattern: cleanPattern,
        timingAccuracy: acc,
        distortion
    };
}
