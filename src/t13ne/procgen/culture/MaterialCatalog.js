/**
 * @module Procgen/Culture/MaterialCatalog
 * @description What things can be made of. Every material names the world resources ("supply tags") it needs and the
 * Technology Chi (sway_technology.json) required to work it, so a people with no iron never forge a steel sword.
 *
 * Supply tags come from a planet's biosphere, type and Resource list (ResourceFactory names, lower-cased) via
 * deriveWorldSupply(). `needs` lists tag groups: every group must be satisfied by at least one of its tags.
 */

import { canonicalTechName, canonicalTechniqueName, techChi, techniqueChi } from '../sway/SwayCosting.js';
import alchemyData from '../../data/json/other/alchemy.json' with { type: 'json' };

// A material names the Sway Table technology it needs; unknown names throw so typos surface immediately.
const t = (name) => {
    const found = canonicalTechName(name);
    if (!found) throw new Error(`MaterialCatalog: unknown technology '${name}'`);
    return found;
};

// `skin` feeds MaterialSkins: pattern kind + palette. hardness/edge/density are 0..1 design values.
const BASE_MATERIALS = {
    wood: { label: 'Wood', category: 'organic', tech: t('Primitive'), needs: [['timber']], color: 0x8b5a2b, accent: 0x5b3a1a, skin: 'grain', hardness: 0.35, edge: 0.1, density: 0.35 },
    bone: { label: 'Bone & Horn', category: 'organic', tech: t('Primitive'), needs: [['bone']], color: 0xd9ceb0, accent: 0xa89a78, skin: 'speckle', hardness: 0.4, edge: 0.3, density: 0.4 },
    hide: { label: 'Raw Hide', category: 'textile', tech: t('Primitive'), needs: [['hide']], color: 0x8a6a4a, accent: 0x5e4630, skin: 'leather', hardness: 0.1, edge: 0, density: 0.3 },
    leather: { label: 'Tanned Leather', category: 'textile', tech: t('Animal Husbandry'), needs: [['hide']], color: 0x7a4a2a, accent: 0x4a2c16, skin: 'leather', hardness: 0.2, edge: 0, density: 0.3 },
    flint: { label: 'Chipped Stone', category: 'stone', tech: t('Primitive'), needs: [['stone', 'flint']], color: 0x77736b, accent: 0x4a4742, skin: 'speckle', hardness: 0.6, edge: 0.55, density: 0.7 },
    obsidian: { label: 'Obsidian', category: 'stone', tech: t('Primitive'), needs: [['obsidian']], color: 0x1c1822, accent: 0x3b3346, skin: 'glassy', hardness: 0.55, edge: 0.95, density: 0.65 },
    stone: { label: 'Dressed Stone', category: 'stone', tech: t('Farming'), needs: [['stone']], color: 0x8a867d, accent: 0x55524b, skin: 'blocks', hardness: 0.6, edge: 0, density: 0.8 },
    clay: { label: 'Fired Clay', category: 'ceramic', tech: t('Energy Storage'), needs: [['clay']], color: 0xb8704a, accent: 0x7d4a30, skin: 'speckle', hardness: 0.45, edge: 0, density: 0.55 },
    cloth: { label: 'Woven Cloth', category: 'textile', tech: t('Energy Storage'), needs: [['fibre']], color: 0xb9a37b, accent: 0x7e6a48, skin: 'weave', hardness: 0.05, edge: 0, density: 0.2 },
    wax: { label: 'Wax & Tallow', category: 'organic', tech: t('Primitive'), needs: [['fauna', 'flora']], color: 0xeadfbf, accent: 0xc9b98a, skin: 'plain', hardness: 0.05, edge: 0, density: 0.2 },
    copper: { label: 'Copper', category: 'metal', tech: t('Energy Storage'), needs: [['copper']], color: 0xb4693a, accent: 0x6e3f22, skin: 'hammered', hardness: 0.4, edge: 0.45, density: 0.7 },
    gold: { label: 'Gold', category: 'metal', tech: t('Energy Storage'), needs: [['gold']], color: 0xd8b236, accent: 0x8c7120, skin: 'hammered', hardness: 0.2, edge: 0.1, density: 0.9 },
    bronze: { label: 'Bronze', category: 'metal', tech: t('Primitive Chemistry'), needs: [['copper'], ['tin']], color: 0x9b7a3c, accent: 0x5b4620, skin: 'hammered', hardness: 0.55, edge: 0.6, density: 0.72 },
    iron: { label: 'Iron', category: 'metal', tech: t('Primitive Chemistry'), needs: [['iron']], color: 0x5f6368, accent: 0x34373a, skin: 'hammered', hardness: 0.65, edge: 0.7, density: 0.75 },
    meteoricIron: { label: 'Meteoric Iron', category: 'metal', tech: t('Primitive'), needs: [['meteorite']], color: 0x56524f, accent: 0x2e2c2b, skin: 'hammered', hardness: 0.6, edge: 0.6, density: 0.75 },
    steel: { label: 'Steel', category: 'metal', tech: t('Mechanics'), needs: [['iron'], ['carbon', 'graphite', 'hydrocarbons', 'flora']], color: 0x9aa3ad, accent: 0x4f565e, skin: 'polished', hardness: 0.85, edge: 0.9, density: 0.76 },
    glass: { label: 'Glass', category: 'glass', tech: t('Primitive Chemistry'), needs: [['sand', 'quartz', 'silicates']], color: 0x9ad5d0, accent: 0x5a9490, skin: 'glassy', hardness: 0.5, edge: 0.4, density: 0.5 },
    polymer: { label: 'Polymer', category: 'polymer', tech: t('Chemistry'), needs: [['hydrocarbons', 'flora', 'fauna']], color: 0x2f3a46, accent: 0x161c23, skin: 'molded', hardness: 0.4, edge: 0.1, density: 0.25 },
    aluminium: { label: 'Aluminium', category: 'metal', tech: t('Electrics'), needs: [['aluminum', 'aluminium']], color: 0xc4cad0, accent: 0x7b838b, skin: 'brushed', hardness: 0.45, edge: 0.4, density: 0.35 },
    titanium: { label: 'Titanium Alloy', category: 'metal', tech: t('Microelectronics'), needs: [['titanium']], color: 0x8f98a2, accent: 0x474d55, skin: 'brushed', hardness: 0.85, edge: 0.85, density: 0.45 },
    ceramicComposite: { label: 'Ceramic Composite', category: 'composite', tech: t('Miniaturization'), needs: [['silicates', 'quartz', 'stone'], ['hydrocarbons', 'flora', 'fauna']], color: 0xd2d4d6, accent: 0x8c8f92, skin: 'molded', hardness: 0.9, edge: 0.3, density: 0.35 },
    aramid: { label: 'Ballistic Fibre', category: 'textile', tech: t('Coherence'), needs: [['hydrocarbons', 'flora', 'fauna']], color: 0x6a6f4f, accent: 0x3b3e2a, skin: 'weave', hardness: 0.35, edge: 0, density: 0.2 },
    focusCrystal: { label: 'Focus Crystal', category: 'crystal', tech: t('Coherence'), needs: [['quartz', 'diamond', 'ruby', 'sapphire', 'emerald', 'crystal']], color: 0x7fd8ff, accent: 0x2b86a8, skin: 'glassy', hardness: 0.8, edge: 0.2, density: 0.4, emissive: 0x1d6f93 },
    nanoAlloy: { label: 'Nano-alloy', category: 'metal', tech: t('Nano-electronics'), needs: [['titanium', 'nickel', 'cobalt', 'tungsten']], color: 0x6b7a8f, accent: 0x2e3744, skin: 'brushed', hardness: 0.95, edge: 0.9, density: 0.4 },
    smartMatter: { label: 'Claytronic Matter', category: 'composite', tech: t('Claytronics'), needs: [['hydrocarbons', 'silicates', 'flora', 'fauna']], color: 0x6f6fa8, accent: 0x34345c, skin: 'molded', hardness: 0.6, edge: 0.5, density: 0.3, emissive: 0x20204a },
    forceField: { label: 'Force-field Lattice', category: 'energy', tech: t('Force-fields'), needs: [['crystal', 'quartz', 'diamond', 'titanium']], color: 0x68c8e8, accent: 0x1a485c, skin: 'glassy', hardness: 0.7, edge: 0.7, density: 0.05, emissive: 0x2a8fb8 }
    };

    // Look of each alchemical metal, taken from the descriptions in alchemy.json. Keyed by the metal's own name.
const ALCHEMICAL_LOOKS = {
    artemesium: { color: 0xcfe3ff, hardness: 0.4, edge: 0.3, density: 0.4, emissive: 0x6f8fc0 },
    menium: { color: 0x15151a, hardness: 0.1, edge: 0, density: 0.3 },
    hecatium: { color: 0x3d3a8f, hardness: 0.5, edge: 0.4, density: 0.5, emissive: 0x1c1a55 },
    primium: { color: 0xe8e8ee, hardness: 0.05, edge: 0, density: 0.6 },
    hermetium: { color: 0x7fc4ee, hardness: 0.6, edge: 0.5, density: 0.5 },
    bombium: { color: 0xa83a2a, hardness: 0.1, edge: 0, density: 0.6, emissive: 0x3a0e08 },
    electronium: { color: 0xc98a3a, hardness: 0.45, edge: 0.4, density: 0.7, emissive: 0x2a5a2a },
    orichalcum: { color: 0xb98a3e, hardness: 0.98, edge: 0.8, density: 0.3 },
    cuprium: { color: 0x7a9a3a, hardness: 0.05, edge: 0, density: 0.6 },
    aurorium: { color: 0xfff3c2, hardness: 0.2, edge: 0.1, density: 0.9, emissive: 0xc8b060 },
    aurichalcum: { color: 0xe0b840, hardness: 0.95, edge: 0.7, density: 0.9, emissive: 0x6a5418 },
    quickgold: { color: 0xe6c050, hardness: 0.02, edge: 0, density: 0.8 },
    agnium: { color: 0xb84a1e, hardness: 0.7, edge: 0.8, density: 0.75, emissive: 0x6a2008 },
    aresium: { color: 0x4a1f1a, hardness: 0.8, edge: 0.95, density: 0.75 },
    praelium: { color: 0x7a828c, hardness: 0.9, edge: 0.85, density: 0.7 },
    zeusium: { color: 0xdde8f0, hardness: 0.15, edge: 0.1, density: 0.05 },
    jovium: { color: 0xe4e8ec, hardness: 0.3, edge: 0.2, density: 0.45 },
    veritium: { color: 0x8a8d90, hardness: 0.4, edge: 0.3, density: 0.45 },
    kronosium: { color: 0xa8c4e8, hardness: 0.3, edge: 0.2, density: 0.85 },
    necronium: { color: 0x0d0d10, hardness: 0.5, edge: 0.3, density: 1 },
    tenebrium: { color: 0x4a3a3e, hardness: 0.45, edge: 0.3, density: 0.9 }
};

const BASE_METAL_SUPPLY = { silver: 'silver', mercury: 'quicksilver', copper: 'copper', gold: 'gold', iron: 'iron', tin: 'tin', lead: 'lead' };
const baseMetalKey = (name) => String(name).toLowerCase().match(/[a-z]+/)[0];

/**
 * Every alchemical metal needs a transmutation step. Cardinal and Mutable forms use the 'Alchemical Tones' tier
 * (30 Chi, reducible where alchemy is commonplace); the Fixed form is the full Transmutation (30 Chi) that
 * "fixing" a metal demands.
 */
function buildAlchemicalMaterials() {
    const out = {};
    for (const row of alchemyData) {
        const base = baseMetalKey(row.Base_Metal);
        const supplyTag = BASE_METAL_SUPPLY[base];
        for (const [form, nameKey, descKey] of [
            ['cardinal', 'Cardinal_Metal', 'Cardinal_Description'],
            ['fixed', 'Fixed_Metal', 'Fixed_Description'],
            ['mutable', 'Mutable_Metal', 'Mutable_Description']
        ]) {
            const label = row[nameKey];
            const id = label.toLowerCase();
            const look = ALCHEMICAL_LOOKS[id] || { color: 0x999999, hardness: 0.5, edge: 0.5, density: 0.5 };
            out[id] = {
                label, category: 'alchemical', alchemicalForm: form, baseMetal: base,
                tech: t('Primitive Chemistry'), magic: 'Transmutation', needs: [[supplyTag]],
                accent: 0x222222, skin: 'polished', description: row[descKey], ...look
            };
        }
    }
    return out;
}

const withRequirements = (table) => Object.fromEntries(Object.entries(table).map(([id, m]) => [id, Object.freeze({ id, ...m, requires: Object.freeze([m.tech, m.magic].filter(Boolean)) })]));
export const MATERIALS = Object.freeze(withRequirements({ ...BASE_MATERIALS, ...buildAlchemicalMaterials() }));

export const MATERIAL_IDS = Object.freeze(Object.keys(MATERIALS));

// Planet types map to the supply tags they naturally provide.
const TYPE_SUPPLY = [
    [/ice/i, ['ice', 'water', 'stone', 'meteorite']],
    [/volcanic|lava/i, ['stone', 'obsidian', 'basalt', 'sulfur']],
    [/desert|arid/i, ['stone', 'sand', 'clay', 'meteorite']],
    [/barren|rock/i, ['stone', 'flint', 'silicates', 'meteorite']],
    [/ocean/i, ['water', 'sand', 'shell']],
    [/terrestrial|earth|garden|habitable/i, ['stone', 'flint', 'clay', 'sand', 'silicates', 'water']],
    [/asteroid|trojan/i, ['stone', 'silicates']]
];

const toTag = (name) => String(name ?? '').toLowerCase().replace(/\s*\(.*?\)\s*/g, '').trim();

/**
 * Derives the supply tags a world offers its people.
 * @param {object} world
 * @param {string} [world.type] Planet type, e.g. 'Terrestrial'
 * @param {string} [world.biosphere] e.g. 'Complex Life' / 'None'
 * @param {number} [world.treeDensity] 0..1 woodland density (timber needs > 0.2)
 * @param {Array<string|{name:string}>} [world.resources] ResourceFactory deposits
 * @param {string[]} [world.extraSupply] Explicit tags (region specialities, trade imports)
 */
export function deriveWorldSupply(world = {}) {
    const supply = new Set();
    for (const [pattern, tags] of TYPE_SUPPLY) {
        if (pattern.test(String(world.type || ''))) tags.forEach(tag => supply.add(tag));
    }
    const life = String(world.biosphere || '').toLowerCase();
    if (life && !/none|barren|sterile/.test(life)) {
        ['flora', 'fauna', 'bone', 'hide', 'fibre'].forEach(tag => supply.add(tag));
        if (Number(world.treeDensity ?? 0.5) > 0.2) supply.add('timber');
    }
    for (const resource of world.resources || []) {
        const tag = toTag(typeof resource === 'string' ? resource : resource?.name);
        if (!tag) continue;
        supply.add(tag);
        if (/ice/.test(tag)) supply.add('ice');
        if (/coal|graphite|carbon/.test(tag)) supply.add('carbon');
        if (/hydrocarbon|oil|petrol/.test(tag)) { supply.add('hydrocarbons'); supply.add('carbon'); }
    }
    for (const tag of world.extraSupply || []) supply.add(toTag(tag));
    if (supply.has('flora') || supply.has('fauna')) supply.add('carbon');
    return supply;
}

/** True when `supply` satisfies every `needs` group of the material. */
export function isMaterialSupplied(materialId, supply) {
    const material = MATERIALS[materialId];
    if (!material) return false;
    return material.needs.every(group => group.some(tag => supply.has(tag)));
}

/**
 * Why a material can or cannot be made: the world must supply its resources and the culture must have every
 * technique (technology or magic, no distinction) the material requires.
 * @param {Set<string>} supply World supply tags
 * @param {string[]} techniques Sway Table technique names the culture has
 */
export function explainMaterial(materialId, supply, techniques = []) {
    const material = MATERIALS[materialId];
    if (!material) return { available: false, reasons: ['unknown material'] };
    const have = new Set([...techniques].map(n => canonicalTechniqueName(n) ?? n));
    const reasons = material.requires.filter(name => !have.has(name)).map(name => `needs the ${name} technique`);
    for (const group of material.needs) {
        if (!group.some(tag => supply.has(tag))) reasons.push(`no ${group.join(' / ')} on this world`);
    }
    return { available: reasons.length === 0, reasons };
}

/** Materials a culture can actually work. @returns {string[]} material ids */
export function availableMaterials(supply, techniques = []) {
    return MATERIAL_IDS.filter(id => explainMaterial(id, supply, techniques).available);
}

