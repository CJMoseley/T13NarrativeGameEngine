/**
 * @module Games/WormholeRacers/WormholeWeaponsCatalog
 * @description Canonical Wormhole Racers Arsenal: Directed Energy / Particle Beams,
 * Hyperkinetic Ballistics, Warhead Missiles, Shield Spikes/Spurs/Blades, Radial Shield Pulses,
 * Pounding Shields, Mutual Shield-to-Shield Tunings (Interference / Attractive / Repulsive),
 * Complex Vortex Manipulation Systems (Dark Matter, Chroniton, Vortex Manipulator Hacks),
 * and Diegetic Temporal/Resonance Hardware (internally T13 Sway/Chi backed without exposing T13 jargon).
 */

import { createShipComponentDescendant } from '../../procgen/ships/T13ShipBlueprint.js';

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
        shortDescription: 'Focused coherent optical beam for clearing tunnel debris and chipping rival shields.',
        internalBacking: { incarna: 'Fury', swayCostMultiplier: 1.0 }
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
        shortDescription: 'Locks onto nearby hulls or dragged debris to pull targets into slipstream range.',
        internalBacking: { incarna: 'Inertia', swayCostMultiplier: 1.1 }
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
        shortDescription: 'Projects an inverse kinetic impulse shoving rival ships toward unstable wall nodes.',
        internalBacking: { incarna: 'Fury', swayCostMultiplier: 1.1 }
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
        shortDescription: 'High-shear particle stream slicing armor plating and exciting tunnel wall ripples.',
        internalBacking: { incarna: 'Fury', swayCostMultiplier: 1.3 }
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
        shortDescription: 'Sweeps dissonant carrier frequencies across rival shields to collapse resonance lock.',
        internalBacking: { incarna: 'Heresy', swayCostMultiplier: 1.2 }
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
        shortDescription: 'Rapid-fire tungsten bursts effective at close range inside tight vortex bends.',
        internalBacking: { incarna: 'Trial', swayCostMultiplier: 0.9 }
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
        shortDescription: 'Accelerates hyper-dense darts along magnetic rails with pinpoint armor penetration.',
        internalBacking: { incarna: 'Phoenix', swayCostMultiplier: 1.35 }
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
        shortDescription: 'Heavy kinetic canisters that fracture asteroid breaches and rattle target conduits.',
        internalBacking: { incarna: 'Inertia', swayCostMultiplier: 1.0 }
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
        shortDescription: 'Detonates into a cloud of hypervelocity flechettes across a broad tunnel arc.',
        internalBacking: { incarna: 'Fury', swayCostMultiplier: 1.0 }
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
        shortDescription: 'High-yield conventional warhead that clears stubborn obstacles and shakes rival frames.',
        internalBacking: { incarna: 'Fury', swayCostMultiplier: 1.05 }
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
        shortDescription: 'Blasts rival telemetry, glitching sensors, comms windows, and automatic drive tuners.',
        internalBacking: { incarna: 'Key', swayCostMultiplier: 1.2 }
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
        shortDescription: 'Military-grade nuclear munition banned in sanctioned racing circuits.',
        internalBacking: { incarna: 'Phoenix', swayCostMultiplier: 1.6 }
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
        shortDescription: 'Sustained magnetic-pinch fusion detonation built for fleet combat.',
        internalBacking: { incarna: 'Phoenix', swayCostMultiplier: 1.8 }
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
        shortDescription: 'Superheated plasma envelope clings to opposing shields and bleeds drive heat.',
        internalBacking: { incarna: 'Phoenix', swayCostMultiplier: 1.4 }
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
        shortDescription: 'Collapses local mass tensors briefly, pinching the wormhole passage behind targets.',
        internalBacking: { incarna: 'Inertia', swayCostMultiplier: 1.7 }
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
        shortDescription: 'Extreme annihilative warhead triggering violent standing-wave backlash across the tube.',
        internalBacking: { incarna: 'Sin', swayCostMultiplier: 2.2 }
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
        shortDescription: 'Crystalline phase projections studded into your defensive shell for aggressive close passes.',
        internalBacking: { incarna: 'Rook', swayCostMultiplier: 1.15 }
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
        shortDescription: 'Swept lateral fins extending shield contact geometry to block overtaking dives.',
        internalBacking: { incarna: 'Rook', swayCostMultiplier: 1.15 }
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
        shortDescription: 'Razor-thin tuned edge projectors capable of severing rival shield harmonics on brush-by.',
        internalBacking: { incarna: 'Fury', swayCostMultiplier: 1.3 }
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
        shortDescription: 'Explodes stored shield compression energy omnidirectionally outward from your perimeter.',
        internalBacking: { incarna: 'Phoenix', swayCostMultiplier: 1.35 }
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
        shortDescription: 'High-elasticity hull shell built to slam-bounce off rival racers and deform the vortex wall beneath the collision.',
        internalBacking: { incarna: 'Inertia', swayCostMultiplier: 1.4 }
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
        shortDescription: 'Matches and destabilizes an adjacent ship shield phase without firing physical ordnance.',
        internalBacking: { incarna: 'Key', swayCostMultiplier: 1.1 }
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
        shortDescription: 'Locks opposing shield polarity into mutual attraction for slingshot drafting or close boarding proximity.',
        internalBacking: { incarna: 'Dominion', swayCostMultiplier: 1.15 }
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
        shortDescription: 'Inverts mutual shield boundary polarity to bounce cleanly off neighboring ships at speed.',
        internalBacking: { incarna: 'Liberty', swayCostMultiplier: 1.15 }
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
        shortDescription: 'Projects non-baryonic mass packets requiring calibrated gravitational lead compensation before discharge.',
        internalBacking: { incarna: 'Enigma', swayCostMultiplier: 1.9 }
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
        shortDescription: 'Temporal phase weapon demanding beat-locked capacitor alignment to desynchronize target propulsion.',
        internalBacking: { incarna: 'Wyrd', swayCostMultiplier: 2.1 }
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
        shortDescription: 'Multi-stage Engineer+Pilot harmonic override that injects controlled pinches, ripples, or whips directly into tunnel walls.',
        internalBacking: { incarna: 'Craft', swayCostMultiplier: 1.75 }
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
        shortDescription: 'Suppresses wake turbulence and stabilizes wall contact when squeezing past compressed vortex bends.',
        internalBacking: { incarna: 'Quiet', internalParadigm: 'yin_dampener', internalSway: 'Serenity' }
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
        shortDescription: 'Dumps stored plasma reserve into propulsion or shield pulses at the cost of elevated thermal stress.',
        internalBacking: { incarna: 'Phoenix', internalParadigm: 'yang_overdrive', internalSway: 'Fevers' }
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
        shortDescription: 'Releases conductive particulates that adhere to chasing intakes and detune their wiring harmonics.',
        internalBacking: { incarna: 'Miasma', internalSway: 'Taint' }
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
        shortDescription: 'Falsifies telemetry signatures and power-draw logs during League dockside inspections.',
        internalBacking: { incarna: 'Enigma', internalSway: 'Covers' }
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
        shortDescription: 'Counteracts Tractor/Repulsor tugs, Pounding Shield impacts, and vortex whip shear.',
        internalBacking: { incarna: 'Inertia', internalSway: 'Endurance' }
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
        shortDescription: 'Forecasts upcoming key transitions, vortex pinches, and clear squeeze corridors around freighters.',
        internalBacking: { incarna: 'Key', internalSway: 'Insight' }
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
        shortDescription: 'Live race-feed transponder awarding bonus purse payouts for clean stunt boosts and narrow overtakes.',
        internalBacking: { incarna: 'Awe', internalSway: 'Splendour' }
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
        shortDescription: 'Captures a short-horizon quantum buffer allowing an emergency 2.5-second micro-teleport rewind out of wall breaches (consumes 1 Chrono-Charge).',
        internalBacking: { internalParadigm: 'chi_rewind', internalCost: 'Chi' }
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
        shortDescription: 'Experimental precursor resonator unlocked inside deep anomaly circuits; briefly flips local corridor polarity.',
        internalBacking: { incarna: 'Wyrd', internalParadigm: 'twist_echo' }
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

export function createWeaponDescendant(weaponId, overrides = {}) {
    const spec = getWeaponById(weaponId);
    if (!spec) return null;
    const comp = createShipComponentDescendant({
        id: spec.id,
        name: spec.displayName,
        usage: spec.usage,
        incarna: spec.internalBacking?.incarna || 'Fury',
        techLevel: spec.techLevel,
        power: spec.power,
        mass: spec.mass,
        frequencyHz: spec.frequencyHz || 440,
        harmonicOrder: 3,
        ...overrides
    });
    comp.weaponCatalogId = spec.id;
    comp.weaponCategory = spec.category;
    comp.shortDescription = spec.shortDescription;
    comp.legalIn = [...spec.legalIn];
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
