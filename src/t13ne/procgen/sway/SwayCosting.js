/**
 * @module Procgen/Sway/SwayCosting
 * @description Pure (no three.js) costing and tech-gating built on the T13 Sway Table.
 *
 *  - Chi <-> Yarn / Twists / Intrepid / Banal conversion from sway.json.
 *  - Technology and Magic tiers (sway_technology.json / sway_magic.json) used to gate what a culture can make.
 *  - Descendant Pattern cost: Type Chi + Annex Chi - Hitch Boons, then exactly ONE of the Commonality, State or
 *    Age modifiers (Patterns-Extras-Descendants rules; tables in descendants/descendantTypes.json).
 */

import swayData from '../../data/json/sway/sway.json' with { type: 'json' };
import technologyData from '../../data/json/sway/sway_technology.json' with { type: 'json' };
import magicData from '../../data/json/sway/sway_magic.json' with { type: 'json' };
import activityData from '../../data/json/sway/sway_activity.json' with { type: 'json' };
import settingData from '../../data/procgen/era-genre-techniques.json' with { type: 'json' };
import { DESCENDANT_BASE_CHI } from '../../modules/mechanics/T13AnnexRules.js';
import T13Boons from '../../modules/mechanics/t13ne-boon.js';

export const SWAY_TABLE = Object.freeze(swayData.map(row => Object.freeze({ ...row })));
const MAX_TABLE_CHI = SWAY_TABLE[SWAY_TABLE.length - 1].chi;

/**
 * Returns the Sway Table row for a Chi value: the exact row, otherwise the nearest row at or below it.
 * Values above the end of the table clamp to the final row and report `beyondTable`.
 */
export function chiToSway(chi) {
    const value = Math.max(0, Math.floor(Number(chi) || 0));
    let row = SWAY_TABLE[0];
    for (const candidate of SWAY_TABLE) {
        if (candidate.chi > value) break;
        row = candidate;
    }
    return { ...row, requestedChi: value, beyondTable: value > MAX_TABLE_CHI };
}

const tier = (row, kind) => Object.freeze({ chi: row.Chi, name: row.Type, kind, description: row.Sway_Type_Description || '' });
const byChi = (a, b) => a.chi - b.chi;

export const TECH_TIERS = Object.freeze(technologyData.map(row => tier(row, 'technology')).sort(byChi));
export const MAGIC_TIERS = Object.freeze(magicData.map(row => tier(row, 'magic')).sort(byChi));

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function findTier(tiers, name) {
    const key = norm(name);
    return tiers.find(t => norm(t.name) === key) || tiers.find(t => norm(t.name).includes(key)) || null;
}

export const getTechTier = (name) => findTier(TECH_TIERS, name);
export const getMagicTier = (name) => findTier(MAGIC_TIERS, name);

/** Chi cost of a named technology (e.g. 'Primitive Chemistry' -> 5). Throws on unknown names to catch typos. */
export function techChi(name) {
    const found = getTechTier(name);
    if (!found) throw new Error(`SwayCosting: unknown technology '${name}'`);
    return found.chi;
}

export function magicChi(name) {
    const found = getMagicTier(name);
    if (!found) throw new Error(`SwayCosting: unknown magic '${name}'`);
    return found.chi;
}

/** Canonical Sway Table name for a technology / magic, or null. Used to validate culture inputs. */
export const canonicalTechName = (name) => getTechTier(name)?.name ?? null;
export const canonicalMagicName = (name) => getMagicTier(name)?.name ?? null;

// --- Techniques: technologies and magics are one kind of thing ----------------------------------------------------
// A culture has "techniques". Transmutation is the same technique whether the setting reaches it by alchemy or
// by nuclear physics, so the two Sway Table lists are merged here and looked up by exact name.

export const TECHNIQUES = Object.freeze([...TECH_TIERS, ...MAGIC_TIERS]);
const TECHNIQUE_BY_KEY = new Map(TECHNIQUES.map(t => [norm(t.name), t]));

export const getTechnique = (name) => TECHNIQUE_BY_KEY.get(norm(name)) ?? null;
export const canonicalTechniqueName = (name) => getTechnique(name)?.name ?? null;

export function techniqueChi(name) {
    const found = getTechnique(name);
    if (!found) throw new Error(`SwayCosting: unknown technique '${name}'`);
    return found.chi;
}

/**
 * Techniques a setting gives a culture by default, from its Era and Genre tags (data/procgen/era-genre-techniques.json).
 * Each Era/Genre names the highest technology and/or magic it reaches; every technique of that kind at or below that
 * Chi is included. Authors then add or remove techniques per culture.
 */
export function resolveSettingTechniques({ eras = [], genres = [] } = {}) {
    const slug = (s) => norm(s).replace(/ /g, '-');
    const limits = { technology: -1, magic: -1 };
    const apply = (entry) => {
        if (!entry) return;
        if (entry.technologyUpTo) limits.technology = Math.max(limits.technology, techChi(entry.technologyUpTo));
        if (entry.magicUpTo) limits.magic = Math.max(limits.magic, magicChi(entry.magicUpTo));
    };
    for (const era of [].concat(eras)) apply(settingData.eras[slug(era)]);
    for (const genre of [].concat(genres)) apply(settingData.genres[slug(genre)]);
    return TECHNIQUES.filter(t => t.chi <= limits[t.kind]).map(t => t.name);
}

// --- Descendant costing ---------------------------------------------------------------------------------------

export const COMMONALITY = Object.freeze({
    Ubiquitous: { multiplier: 1, currency: 'Banal Tao Sway', column: 'banal' },
    Everyday: { multiplier: 1, currency: 'Intrepid Facet Sway', column: 'intrepid' },
    Common: { multiplier: 1, currency: 'Chi', column: 'chi' },
    Uncommon: { multiplier: 2, currency: 'Chi', column: 'chi' },
    Rare: { multiplier: 3, currency: 'Chi', column: 'chi' },
    Unique: { multiplier: 1, currency: 'Yarn', column: 'yarn' }
});

const reduced = (chi) => Math.max(0, Math.floor(T13Boons.getBoonReduced(chi)));
const atLeast = (value, floor) => Math.max(floor, value);

// Each rule receives (baseChi, typeChi) and returns the modified Chi.
export const STATE = Object.freeze({
    Junk: (base, typeChi) => atLeast(reduced(base), typeChi),
    Battered: (base) => Math.ceil(base / 2),
    Dirty: (base, typeChi) => atLeast(base - 8, typeChi),
    'Like New': (base, typeChi) => atLeast(base - 5, typeChi),
    Pristine: (base) => base,
    "Collector's-Piece": (base) => base * 4
});

export const AGE = Object.freeze({
    Ancient: (base) => Math.ceil(base / 2),
    Old: (base) => Math.ceil(base * 2 / 3),
    'Not new': (base) => base,
    'Last Season': (base) => base * 2,
    'Brand New': (base) => base * 3,
    Anachronistic: (base) => base * 5
});

function resolveKey(table, key, label) {
    if (key == null) return null;
    const clean = (s) => norm(String(s).replace(/’/g, "'"));
    const found = Object.keys(table).find(k => clean(k) === clean(key));
    if (!found) throw new Error(`SwayCosting: unknown ${label} '${key}'`);
    return found;
}

/**
 * Tech Chi is a threshold, not a price: it is folded into cost through its Boon Reduced value, the same
 * way T13 costs Annexes by Boon, so that Wormhole Technology (120 Chi) adds 18 rather than 120.
 */
export function techPremiumChi(requiredChi) {
    return reduced(requiredChi);
}

/** Chi of the Sway Table's Invention / Discovery Activity: the default floor for a Prototype Descendant. */
export const PROTOTYPE_MIN_CHI = activityData.find(a => /^invention/i.test(a.Type)).Chi;

/**
 * Costs a Descendant Pattern.
 * @param {object} spec
 * @param {string} [spec.type='Item'] Key of DESCENDANT_BASE_CHI (Item, Weapon, Armour, Tool, Vehicle, Location...)
 * @param {number} [spec.annexChi=0] Master Annex Chi plus Sub-Annex costs
 * @param {number} [spec.hitchBoons=0] Boons of Hitches (reduce the cost)
 * @param {number} [spec.techChi=0] Technology Chi required to build it
 * @param {number} [spec.magicChi=0] Magic Chi required to build it
 * @param {string} [spec.commonality] Ubiquitous | Everyday | Common | Uncommon | Rare | Unique
 * @param {string} [spec.state] Junk | Battered | Dirty | Like New | Pristine | Collector's-Piece
 * @param {string} [spec.age] Ancient | Old | Not new | Last Season | Brand New | Anachronistic (ignored for Locations)
 * @param {boolean} [spec.prototype] A new invention: Unique commonality by default, and never cheaper than
 *        PROTOTYPE_MIN_CHI unless the Referee sets spec.prototypeMinChi (the rules allow a higher or lower difficulty).
 * @param {'commonality'|'state'|'age'} [spec.priority] Forces which modifier applies; by default the Referee
 *        rule is followed: the one that raises the price most.
 */
export function costDescendant(spec = {}) {
    const type = spec.type && Object.hasOwn(DESCENDANT_BASE_CHI, spec.type) ? spec.type : 'Item';
    const typeChi = DESCENDANT_BASE_CHI[type];
    const premium = techPremiumChi(spec.techChi || 0) + techPremiumChi(spec.magicChi || 0);
    const baseChi = Math.max(typeChi, typeChi + (Number(spec.annexChi) || 0) + premium - (Number(spec.hitchBoons) || 0));

    const candidates = [];
    const commonality = resolveKey(COMMONALITY, spec.commonality ?? (spec.prototype ? 'Unique' : null), 'commonality');
    if (commonality) candidates.push({ kind: 'commonality', id: commonality, chi: baseChi * COMMONALITY[commonality].multiplier });
    const state = resolveKey(STATE, spec.state, 'state');
    if (state) candidates.push({ kind: 'state', id: state, chi: STATE[state](baseChi, typeChi) });
    const age = type === 'Location' ? null : resolveKey(AGE, spec.age, 'age');
    if (age) candidates.push({ kind: 'age', id: age, chi: Math.max(1, AGE[age](baseChi)) });

    let applied = null;
    if (candidates.length) {
        applied = candidates.find(c => c.kind === spec.priority)
            || candidates.reduce((best, c) => (c.chi > best.chi ? c : best));
    }
    const floor = spec.prototype ? (spec.prototypeMinChi ?? PROTOTYPE_MIN_CHI) : 0;
    const chi = Math.max(floor, applied ? applied.chi : baseChi);

    // Commonality sets the currency a price is quoted in, even when State or Age sets the amount.
    const quoting = commonality ? COMMONALITY[commonality] : COMMONALITY.Common;
    const row = chiToSway(chi);
    return {
        type,
        typeChi,
        baseChi,
        modifier: applied ? { kind: applied.kind, id: applied.id } : null,
        prototype: !!spec.prototype,
        chi,
        currency: quoting.currency,
        amount: quoting.column === 'chi' ? chi : row[quoting.column],
        sway: row
    };
}

/** Maps the ship-component `techLevel` (1-10) onto Technology Chi tiers for a space-faring setting. */
const SHIP_TECH_LADDER = Object.freeze([6, 10, 12, 14, 17, 32, 51, 74, 83, 131]);

export function techChiForShipTechLevel(techLevel) {
    const index = Math.min(SHIP_TECH_LADDER.length, Math.max(1, Math.round(Number(techLevel) || 1))) - 1;
    return SHIP_TECH_LADDER[index];
}

export { DESCENDANT_BASE_CHI };
