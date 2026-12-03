/**
 * @module Procgen/Props/PropCatalog
 * @description Canonical, T13TagTaxonomy-tagged Descendant catalog of core objects (weapons, armour,
 * lights, gear, containers, and weirdfiction props). Each prop resolves materials, design axes,
 * motifs, potency gating, Wealth/Sway cost, and Creation Ordeal blueprint from a CultureProfile.
 */

import ProcGen from '../ProcGen.js';
import { normalizeT13Tags, matchesT13TagFilter } from '../../modules/codex/T13TagTaxonomy.js';
import {
    costDescendant,
    canCultureMakeWithPotency,
    getTechnique,
    techniqueChi
} from '../sway/SwayCosting.js';
import { pickMaterial } from '../culture/CultureProfile.js';
import { buildCreationOrdeal } from '../sway/CreationOrdeal.js';

function defineProp(entry) {
    const tags = normalizeT13Tags({
        genres: entry.genres || ['core'],
        eras: entry.eras || ['timeless'],
        types: entry.types || [entry.descendantType],
        facets: [entry.incarna, ...(entry.extraFacets || [])],
        data: entry.data || [entry.id]
    });
    return Object.freeze({
        ...entry,
        dimensions: Object.freeze({ ...entry.dimensions }),
        requiredTechniques: Object.freeze([...(entry.requiredTechniques || [])]),
        materialRoles: Object.freeze({ ...entry.materialRoles }),
        tags
    });
}

export const PROP_CATALOG = Object.freeze({
    sword: defineProp({
        id: 'sword',
        name: 'Sword',
        descendantType: 'Weapon',
        incarna: 'Trial',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.8, edge: 0.9, categories: ['metal', 'stone', 'alchemical'] },
            secondary: { hardness: 0.35, edge: 0.1, categories: ['organic', 'textile', 'metal'] },
            trim: { hardness: 0.5, categories: ['metal', 'crystal', 'organic'] }
        },
        dimensions: { width: 0.18, height: 1.05, depth: 0.08 },
        annexChi: 4,
        commonality: 'Uncommon',
        genres: ['core', 'high-fantasy', 'swords-sorcery'],
        eras: ['timeless', 'bronze-age', 'medieval'],
        data: ['blade', 'melee', 'weapon']
    }),
    spear: defineProp({
        id: 'spear',
        name: 'Spear',
        descendantType: 'Weapon',
        incarna: 'Trial',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.75, edge: 0.88, categories: ['stone', 'metal', 'organic', 'alchemical'] },
            secondary: { hardness: 0.35, edge: 0.1, categories: ['organic', 'composite', 'metal'] },
            trim: { hardness: 0.2, categories: ['textile', 'organic', 'metal'] }
        },
        dimensions: { width: 0.14, height: 1.85, depth: 0.14 },
        annexChi: 3,
        commonality: 'Common',
        genres: ['core'],
        eras: ['timeless'],
        data: ['polearm', 'melee', 'weapon']
    }),
    dagger: defineProp({
        id: 'dagger',
        name: 'Dagger',
        descendantType: 'Weapon',
        incarna: 'Trial',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.72, edge: 0.92, categories: ['stone', 'metal', 'alchemical'] },
            secondary: { hardness: 0.35, edge: 0.1, categories: ['organic', 'textile', 'polymer'] },
            trim: { hardness: 0.45, categories: ['metal', 'organic'] }
        },
        dimensions: { width: 0.12, height: 0.42, depth: 0.05 },
        annexChi: 2,
        commonality: 'Common',
        genres: ['core'],
        eras: ['timeless'],
        data: ['blade', 'concealed', 'weapon']
    }),
    shield: defineProp({
        id: 'shield',
        name: 'Shield',
        descendantType: 'Armour',
        incarna: 'Rook',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.7, density: 0.45, categories: ['organic', 'metal', 'composite', 'energy'] },
            secondary: { hardness: 0.3, categories: ['textile', 'organic'] },
            trim: { hardness: 0.75, categories: ['metal', 'stone', 'organic'] }
        },
        dimensions: { width: 0.72, height: 0.92, depth: 0.14 },
        annexChi: 3,
        commonality: 'Common',
        genres: ['core'],
        eras: ['timeless'],
        data: ['defence', 'armour']
    }),
    mail_shirt: defineProp({
        id: 'mail_shirt',
        name: 'Mail Shirt',
        descendantType: 'Armour',
        incarna: 'Rook',
        requiredTechniques: ['Primitive Chemistry'],
        materialRoles: {
            primary: { hardness: 0.8, density: 0.7, categories: ['metal', 'alchemical'] },
            secondary: { hardness: 0.15, categories: ['textile', 'organic'] },
            trim: { hardness: 0.4, categories: ['textile', 'metal'] }
        },
        dimensions: { width: 0.62, height: 0.78, depth: 0.32 },
        annexChi: 5,
        commonality: 'Uncommon',
        genres: ['core', 'high-fantasy', 'low-fantasy'],
        eras: ['bronze-age', 'iron-age', 'medieval'],
        data: ['mail', 'torso', 'armour']
    }),
    helmet: defineProp({
        id: 'helmet',
        name: 'Helmet',
        descendantType: 'Armour',
        incarna: 'Rook',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.78, density: 0.55, categories: ['metal', 'composite', 'textile', 'stone'] },
            secondary: { hardness: 0.15, categories: ['textile', 'organic'] },
            trim: { hardness: 0.6, categories: ['metal', 'crystal', 'organic'] }
        },
        dimensions: { width: 0.32, height: 0.34, depth: 0.34 },
        annexChi: 3,
        commonality: 'Common',
        genres: ['core'],
        eras: ['timeless'],
        data: ['headgear', 'armour']
    }),
    space_suit: defineProp({
        id: 'space_suit',
        name: 'Space Suit',
        descendantType: 'Armour',
        incarna: 'Rook',
        requiredTechniques: ['Microelectronics', 'Chemistry'],
        materialRoles: {
            primary: { hardness: 0.65, density: 0.3, categories: ['composite', 'polymer', 'textile'] },
            secondary: { hardness: 0.5, categories: ['glass', 'crystal', 'energy'] },
            trim: { hardness: 0.8, categories: ['metal', 'composite'] }
        },
        dimensions: { width: 0.78, height: 1.75, depth: 0.45 },
        annexChi: 9,
        commonality: 'Uncommon',
        genres: ['sci-fi', 'space-opera', 'science-fantasy'],
        eras: ['human-space', 'modern'],
        data: ['eva', 'sealed', 'armour']
    }),
    laser_gun: defineProp({
        id: 'laser_gun',
        name: 'Laser Gun',
        descendantType: 'Weapon',
        incarna: 'Trial',
        requiredTechniques: ['Coherence', 'Microelectronics'],
        materialRoles: {
            primary: { hardness: 0.82, density: 0.4, categories: ['metal', 'composite', 'polymer'] },
            secondary: { hardness: 0.75, categories: ['crystal', 'energy', 'glass'] },
            trim: { hardness: 0.4, categories: ['polymer', 'metal'] }
        },
        dimensions: { width: 0.12, height: 0.28, depth: 0.58 },
        annexChi: 8,
        commonality: 'Uncommon',
        genres: ['sci-fi', 'space-opera', 'cyberpunk'],
        eras: ['human-space', '20-mins'],
        data: ['energy-weapon', 'ranged', 'weapon']
    }),
    pistol_9mm: defineProp({
        id: 'pistol_9mm',
        name: '9mm Pistol',
        descendantType: 'Weapon',
        incarna: 'Trial',
        requiredTechniques: ['Chemistry', 'Mechanics'],
        materialRoles: {
            primary: { hardness: 0.85, categories: ['metal', 'polymer'] },
            secondary: { hardness: 0.4, categories: ['polymer', 'organic'] },
            trim: { hardness: 0.8, categories: ['metal'] }
        },
        dimensions: { width: 0.06, height: 0.18, depth: 0.26 },
        annexChi: 4,
        commonality: 'Common',
        genres: ['core', 'neon-noir'],
        eras: ['modern', 'ww2', 'cold-war'],
        data: ['firearm', 'sidearm', 'weapon']
    }),
    shotgun: defineProp({
        id: 'shotgun',
        name: 'Shotgun',
        descendantType: 'Weapon',
        incarna: 'Trial',
        requiredTechniques: ['Chemistry', 'Mechanics'],
        materialRoles: {
            primary: { hardness: 0.85, categories: ['metal'] },
            secondary: { hardness: 0.38, categories: ['organic', 'polymer'] },
            trim: { hardness: 0.7, categories: ['metal', 'polymer'] }
        },
        dimensions: { width: 0.09, height: 0.22, depth: 0.96 },
        annexChi: 5,
        commonality: 'Common',
        genres: ['core', 'space-western'],
        eras: ['modern', 'industrial-revolution', 'ww1'],
        data: ['firearm', 'long-gun', 'weapon']
    }),
    assault_rifle: defineProp({
        id: 'assault_rifle',
        name: 'Assault Rifle',
        descendantType: 'Weapon',
        incarna: 'Trial',
        requiredTechniques: ['Chemistry', 'Powered Automation'],
        materialRoles: {
            primary: { hardness: 0.86, categories: ['metal', 'composite'] },
            secondary: { hardness: 0.42, categories: ['polymer', 'organic', 'composite'] },
            trim: { hardness: 0.7, categories: ['metal', 'glass'] }
        },
        dimensions: { width: 0.09, height: 0.28, depth: 0.92 },
        annexChi: 6,
        commonality: 'Uncommon',
        genres: ['core', 'cyberpunk'],
        eras: ['modern', 'cold-war'],
        data: ['firearm', 'automatic', 'weapon']
    }),
    flashlight: defineProp({
        id: 'flashlight',
        name: 'Flashlight',
        descendantType: 'Tool',
        incarna: 'Phoenix',
        requiredTechniques: ['Electrics'],
        materialRoles: {
            primary: { hardness: 0.5, categories: ['metal', 'polymer'] },
            secondary: { hardness: 0.5, categories: ['glass', 'crystal'] },
            trim: { hardness: 0.4, categories: ['polymer', 'metal'] }
        },
        dimensions: { width: 0.09, height: 0.09, depth: 0.28 },
        annexChi: 2,
        commonality: 'Everyday',
        genres: ['core'],
        eras: ['modern', 'industrial-revolution'],
        data: ['light', 'tool']
    }),
    torch: defineProp({
        id: 'torch',
        name: 'Torch',
        descendantType: 'Tool',
        incarna: 'Phoenix',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.35, categories: ['organic', 'stone'] },
            secondary: { hardness: 0.08, categories: ['organic', 'textile'] },
            trim: { hardness: 0.4, categories: ['metal', 'textile', 'organic'] }
        },
        dimensions: { width: 0.14, height: 0.68, depth: 0.14 },
        annexChi: 1,
        commonality: 'Ubiquitous',
        genres: ['core'],
        eras: ['timeless'],
        data: ['light', 'fire', 'tool']
    }),
    candle: defineProp({
        id: 'candle',
        name: 'Candle',
        descendantType: 'Item',
        incarna: 'Phoenix',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.06, categories: ['organic'] },
            secondary: { hardness: 0.05, categories: ['textile', 'organic'] },
            trim: { hardness: 0.4, categories: ['metal', 'ceramic', 'stone'] }
        },
        dimensions: { width: 0.08, height: 0.26, depth: 0.08 },
        annexChi: 1,
        commonality: 'Ubiquitous',
        genres: ['core'],
        eras: ['timeless'],
        data: ['light', 'wax', 'ritual']
    }),
    lantern: defineProp({
        id: 'lantern',
        name: 'Lantern',
        descendantType: 'Tool',
        incarna: 'Phoenix',
        requiredTechniques: ['Primitive Chemistry'],
        materialRoles: {
            primary: { hardness: 0.55, categories: ['metal', 'ceramic', 'organic'] },
            secondary: { hardness: 0.5, categories: ['glass', 'crystal', 'organic'] },
            trim: { hardness: 0.5, categories: ['metal'] }
        },
        dimensions: { width: 0.22, height: 0.38, depth: 0.22 },
        annexChi: 2,
        commonality: 'Everyday',
        genres: ['core'],
        eras: ['timeless'],
        data: ['light', 'tool']
    }),
    crate: defineProp({
        id: 'crate',
        name: 'Crate',
        descendantType: 'Item',
        incarna: 'Burden',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.4, categories: ['organic', 'metal', 'polymer', 'composite'] },
            secondary: { hardness: 0.6, categories: ['metal', 'organic'] },
            trim: { hardness: 0.5, categories: ['metal', 'stone', 'organic'] }
        },
        dimensions: { width: 0.85, height: 0.78, depth: 0.85 },
        annexChi: 1,
        commonality: 'Everyday',
        genres: ['core'],
        eras: ['timeless'],
        data: ['container', 'cargo']
    }),
    console: defineProp({
        id: 'console',
        name: 'Control Console',
        descendantType: 'Tool',
        incarna: 'Key',
        requiredTechniques: ['Electronics'],
        materialRoles: {
            primary: { hardness: 0.7, categories: ['metal', 'polymer', 'composite'] },
            secondary: { hardness: 0.55, categories: ['glass', 'crystal', 'energy'] },
            trim: { hardness: 0.6, categories: ['metal', 'polymer'] }
        },
        dimensions: { width: 1.1, height: 1.05, depth: 0.65 },
        annexChi: 5,
        commonality: 'Uncommon',
        genres: ['sci-fi', 'cyberpunk', 'core'],
        eras: ['modern', 'cold-war', 'human-space'],
        data: ['terminal', 'station', 'tool']
    }),
    monolith: defineProp({
        id: 'monolith',
        name: 'Monolith',
        descendantType: 'Item',
        incarna: 'Wyrd',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.8, density: 0.75, categories: ['stone', 'crystal', 'alchemical', 'metal'] },
            secondary: { hardness: 0.6, categories: ['crystal', 'metal', 'stone'] },
            trim: { hardness: 0.6, categories: ['metal', 'crystal'] }
        },
        dimensions: { width: 0.72, height: 1.65, depth: 0.55 },
        annexChi: 6,
        commonality: 'Rare',
        genres: ['weird', 'cosmic-horror', 'core'],
        eras: ['timeless'],
        data: ['monolith', 'arcane', 'weird']
    }),
    relic: defineProp({
        id: 'relic',
        name: 'Relic',
        descendantType: 'Item',
        incarna: 'Awe',
        requiredTechniques: ['Primitive'],
        materialRoles: {
            primary: { hardness: 0.6, categories: ['metal', 'crystal', 'alchemical', 'stone'] },
            secondary: { hardness: 0.7, categories: ['crystal', 'glass', 'metal'] },
            trim: { hardness: 0.3, categories: ['metal', 'organic'] }
        },
        dimensions: { width: 0.42, height: 0.56, depth: 0.42 },
        annexChi: 5,
        commonality: 'Rare',
        genres: ['core', 'high-fantasy', 'weird'],
        eras: ['timeless'],
        data: ['relic', 'sacred', 'artefact']
    })
});

export const PROP_IDS = Object.freeze(Object.keys(PROP_CATALOG));

/**
 * Lists catalog props optionally filtered by `T13TagTaxonomy.matchesT13TagFilter`.
 */
export function listPropCatalog(filter = null) {
    const entries = Object.values(PROP_CATALOG);
    if (!filter || typeof filter !== 'object') return entries;
    return entries.filter(entry => matchesT13TagFilter(entry, filter));
}

/**
 * Resolves a catalog prop for a CultureProfile: checks potency & technique gates, selects
 * cultural materials, computes Descendant cost + Difficulty, and generates its Creation Ordeal.
 */
export function resolveCulturalPropSpec(propId, culture, options = {}) {
    const def = PROP_CATALOG[propId];
    if (!def) {
        throw new Error(`PropCatalog: unknown prop '${propId}'`);
    }

    const activeCulture = culture || {
        id: 'culture-default',
        name: 'Default Culture',
        seed: 'default',
        formation: 'Nature',
        materials: ['wood', 'stone', 'iron'],
        techniques: ['Primitive', 'Primitive Chemistry'],
        techniqueChi: {},
        potency: {},
        axes: {
            angularity: 0.5, ornamentation: 0.5, symmetry: 0.5,
            massiveness: 0.5, verticality: 0.5, austerity: 0.5,
            martial: 0.5, sacred: 0.5, organic: 0.5
        },
        motifs: ['plain-band'],
        palette: { primary: 0x8a8a8a, accent: 0x555555, trim: 0x333333 }
    };

    const gate = canCultureMakeWithPotency(activeCulture, {
        incarna: options.incarna || def.incarna,
        type: def.descendantType,
        requiredTechniques: def.requiredTechniques
    });

    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(activeCulture.seed || 'default', 'prop', def.id, options.seed || '0'));
    const fallbackMaterial = activeCulture.materials?.[0] || 'wood';

    const materials = {};
    for (const [role, wants] of Object.entries(def.materialRoles)) {
        materials[role] = pickMaterial(activeCulture, wants, prng) || fallbackMaterial;
    }

    let maxTechChi = 0;
    let maxMagicChi = 0;
    for (const tName of def.requiredTechniques) {
        const tech = getTechnique(tName);
        const effChi = activeCulture.techniqueChi?.[tName] ?? techniqueChi(tName);
        if (tech?.kind === 'magic') maxMagicChi = Math.max(maxMagicChi, effChi);
        else maxTechChi = Math.max(maxTechChi, effChi);
    }

    const pricing = costDescendant({
        type: def.descendantType,
        incarna: options.incarna || def.incarna,
        culture: activeCulture,
        annexChi: options.annexChi ?? def.annexChi,
        hitchBoons: options.hitchBoons ?? 0,
        techChi: maxTechChi,
        magicChi: maxMagicChi,
        commonality: options.commonality ?? def.commonality,
        state: options.state,
        age: options.age,
        prototype: Boolean(options.prototype),
        prototypeMinChi: options.prototypeMinChi
    });

    const creationOrdeal = buildCreationOrdeal({
        id: options.ordealId ?? `create-${def.id}-${activeCulture.id || 'culture'}`,
        name: `${activeCulture.name} ${def.name}`,
        descendant: {
            id: def.id,
            name: def.name,
            type: def.descendantType,
            incarna: def.incarna,
            annexChi: def.annexChi,
            techChi: maxTechChi,
            magicChi: maxMagicChi,
            commonality: options.commonality ?? def.commonality,
            prototype: Boolean(options.prototype)
        },
        culture: activeCulture,
        cost: pricing,
        participants: options.participants,
        shape: options.shape,
        layout: options.layout,
        knacksSpent: options.knacksSpent ?? 0,
        stakes: options.stakes
    });

    return {
        id: def.id,
        name: def.name,
        descendantType: def.descendantType,
        incarna: def.incarna,
        definition: def,
        allowed: gate.allowed,
        gate,
        materials,
        cultureId: activeCulture.id,
        axes: { ...activeCulture.axes },
        motifs: [...(activeCulture.motifs || [])],
        pricing,
        creationOrdeal,
        tags: def.tags
    };
}
