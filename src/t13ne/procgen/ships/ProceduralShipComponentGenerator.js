import ProcGen from '../ProcGen.js';
import { ComponentDefs } from './components/ComponentDefs.js';
import { createShipComponentDescendant } from './T13ShipBlueprint.js';
import { createComponentBrochure } from './ComponentBrochureGenerator.js';

const COMPONENT_PROFILES = {
    engine: { tasks: ['THRUSTERS', 'ACCELERATOR', 'FREQUENCY_CHANGING'], materials: ['METAL', 'PLASMA_WAVEGUIDE'], incarna: 'Zeal', base: 220 },
    'vortex-drive': { tasks: ['WORMHOLE', 'DARK_ENERGY', 'FREQUENCY_CHANGING'], materials: ['DARK_MATTER', 'PLASMA_WAVEGUIDE'], incarna: 'Zeal', base: 440 },
    thruster: { tasks: ['THRUSTERS', 'GIMBAL', 'BRAKE'], materials: ['METAL', 'CRYSTALLINE'], incarna: 'Inertia', base: 293.66 },
    thrusters: { tasks: ['THRUSTERS', 'GIMBAL', 'BRAKE'], materials: ['METAL', 'CRYSTALLINE'], incarna: 'Inertia', base: 293.66 },
    shield: { tasks: ['SHIELD', 'SHIELD_SLIDE', 'SHIELD_RELEASE', 'TRACTION_CONTROL'], materials: ['PLASMA_WAVEGUIDE', 'SEMI_CONDUCTOR'], incarna: 'Rook', base: 660 },
    generator: { tasks: ['GENERATION', 'ELECTRICAL', 'PLASMA'], materials: ['RADIOACTIVE', 'CATALYST'], incarna: 'Phoenix', base: 330 },
    'power-plant': { tasks: ['GENERATION', 'ELECTRICAL', 'PLASMA'], materials: ['RADIOACTIVE', 'CATALYST'], incarna: 'Phoenix', base: 330 },
    cockpit: { tasks: ['LIFE_SUPPORT', 'COMPUTATION', 'SENSORS'], materials: ['CRYSTALLINE', 'POLYMER'], incarna: 'Key', base: 440 },
    sensors: { tasks: ['SENSORS', 'COMPUTATION', 'TARGETING'], materials: ['SEMI_CONDUCTOR', 'CRYSTALLINE'], incarna: 'Key', base: 880 },
    weapon: { tasks: ['WEAPON', 'DISRUPTER', 'TARGETING'], materials: ['METAL', 'PLASMA_WAVEGUIDE'], incarna: 'Fury', base: 523.25 },
    wiring: { tasks: ['ELECTRICAL', 'FREQUENCY_CHANGING'], materials: ['ELECTRICAL_CONDUCTOR', 'PLASMA_WAVEGUIDE'], incarna: 'Craft', base: 550 },
    life_support: { tasks: ['LIFE_SUPPORT', 'BIOCHEMICAL'], materials: ['ORGANIC', 'POLYMER'], incarna: 'Nature', base: 174.61 },
    fuselage: { tasks: ['PHYSICAL_STABILIZATION'], materials: ['METAL', 'POLYMER'], incarna: 'Burden', base: 164.81 },
    hull: { tasks: ['PHYSICAL_STABILIZATION', 'DEFENCE'], materials: ['METAL', 'NANO_ALLOYS'], incarna: 'Burden', base: 146.83 }
};

const QUALITY_NAMES = ['Salvaged', 'Standard', 'Tuned', 'Resonant', 'Prototype'];
const MECHANISM_NAMES = ['Harmonic Coupler', 'Phase Regulator', 'Tuning Comb', 'Resonance Lattice', 'Subharmonic Governor'];

function maskFrom(names, table) {
    return names.reduce((mask, name) => mask | (table[name] || 0n), 0n);
}

export function getProceduralComponentProfile(usage) {
    const normalized = String(usage || 'component').toLowerCase();
    return COMPONENT_PROFILES[normalized] || COMPONENT_PROFILES.hull;
}

export function enrichShipComponentAsDescendant(component, seed, index = 0) {
    if (!component || component.descendantType === 'ShipComponent') return component;
    const usage = String(component.usage || 'component');
    const profile = getProceduralComponentProfile(usage);
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'component', usage, index));
    const quality = 1 + Math.floor(prng.nextDouble() * QUALITY_NAMES.length);
    const harmonicOrder = 1 + Math.floor(prng.nextDouble() * 5);
    const mechanism = MECHANISM_NAMES[Math.floor(prng.nextDouble() * MECHANISM_NAMES.length)];
    const frequencyHz = Number((profile.base * (0.92 + prng.nextDouble() * 0.16)).toFixed(2));
    const spec = createShipComponentDescendant({
        ...component.stats,
        id: component.id || `${usage}_${index}`,
        instanceID: component.id || component.instanceID || `${usage}_${index}`,
        name: component.name || `${QUALITY_NAMES[quality - 1]} ${usage} ${mechanism}`,
        usage,
        incarna: profile.incarna,
        techLevel: component.stats?.techLevel || quality + 1,
        mass: component.stats?.mass || Math.max(0.08, (component.dims?.width || 1) * 0.2),
        power: component.stats?.power || quality * 0.75,
        hp: component.stats?.integrity || 100,
        frequencyHz,
        amplitude: 0.18 + quality * 0.08,
        harmonicOrder,
        materialsBits: maskFrom(profile.materials, ComponentDefs.MATERIALS),
        tasksBits: maskFrom(profile.tasks, ComponentDefs.TASKS),
        wiringLengthMeters: 2 + prng.nextDouble() * 11,
        wiringBends: Math.floor(prng.nextDouble() * 5),
        position: Array.isArray(component.pos)
            ? { x: component.pos[0], y: component.pos[1], z: component.pos[2] }
            : component.position
    });

    Object.assign(component, spec);
    component.mechanism = {
        kind: mechanism,
        quality,
        resonanceHz: frequencyHz,
        harmonicOrder,
        tunable: profile.tasks.includes('FREQUENCY_CHANGING') || usage === 'wiring',
        faultModes: mechanism.includes('Lattice') ? ['microfracture', 'phase-drift'] : ['detuning', 'overheat']
    };
    component.visual = {
        detailLevel: 'ps2-low-poly',
        greebleBudget: 2 + quality,
        emissiveAccent: harmonicOrder % 3
    };
    component.brochure = createComponentBrochure(component, { seed });
    return component;
}

export function enrichShipComponentsAsDescendants(components, seed) {
    components.forEach((component, index) => enrichShipComponentAsDescendant(component, seed, index));
    components.componentFrequencies = components
        .filter(component => component.frequency_characteristics)
        .map(component => ({
            id: component.instanceID,
            frequency: component.frequency_characteristics.base_frequency_hz,
            amplitude: component.frequency_characteristics.amplitude,
            harmonicOrder: component.frequency_characteristics.harmonicOrder
        }));
    return components;
}
