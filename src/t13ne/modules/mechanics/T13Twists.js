/**
 * @module Plugins/T13Ne/Twists
 * @description
 * Canonical Twists economy, storage on Hitches, all 6 Twist effects,
 * Færy Yarn -> Twists conversion, and Nightmare Fuel / Form / Refuelling.
 * Authoritative reference: docs/rules/Twists.md
 */

import PRNG from '../systems/t13ne-prng.js';

export const MAX_TWISTS_PER_ACTION = 28;
export const MAX_TWISTS_PER_FUEL_SOURCE = 28;

export const TWIST_STORAGE_EFFECTS = Object.freeze([
    'sense_hitch',
    'tone_affinity',
    'attack_bonus',
    'incarna_shift'
]);

export const VAMPIRISM_DICE_TABLE = Object.freeze({
    1: { count: 1, sides: 2, notation: '1d2' },
    2: { count: 1, sides: 4, notation: '1d4' },
    3: { count: 1, sides: 6, notation: '1d6' },
    4: { count: 1, sides: 8, notation: '1d8' },
    5: { count: 1, sides: 10, notation: '1d10' },
    6: { count: 1, sides: 12, notation: '1d12' },
    7: { count: 2, sides: 6, notation: '2d6' },
    8: { count: 4, sides: 3, notation: '4d3' },
    9: { count: 3, sides: 5, notation: '3d5' },
    10: { count: 3, sides: 6, notation: '3d6' },
    11: { count: 4, sides: 5, notation: '4d5' },
    12: { count: 4, sides: 6, notation: '4d6' },
    13: { count: 4, sides: 6, notation: '4d6' },
    14: { count: 4, sides: 6, notation: '4d6' }
});

export function validateTwistSpend(twistsSpent) {
    if (!Number.isFinite(twistsSpent) || twistsSpent <= 0) {
        throw new Error('Twist spend must be a positive number.');
    }
    if (!Number.isInteger(twistsSpent)) {
        throw new Error('Cannot spend a fractional Twist alone; combine fractional costs into a whole Twist.');
    }
    if (twistsSpent > MAX_TWISTS_PER_ACTION) {
        throw new Error(`Cannot spend more than ${MAX_TWISTS_PER_ACTION} Twists in one go.`);
    }
    return twistsSpent;
}

export function clampTwists(amount, { storageCapacity = null } = {}) {
    if (!Number.isFinite(amount) || amount <= 0) return { twists: 0, overflow: 0 };
    const cap = storageCapacity !== null && storageCapacity !== undefined
        ? Math.min(MAX_TWISTS_PER_ACTION, Math.max(0, Math.floor(storageCapacity)))
        : MAX_TWISTS_PER_ACTION;
    const capped = Math.min(cap, Math.floor(amount));
    const overflow = Math.max(0, Math.floor(amount) - cap);
    return { twists: capped, overflow };
}

/**
 * Converts overflow Twists (beyond storage capacity or 28) into Chi, Tao/Facet Sway, or Yarn per Twists.md.
 */
export function convertTwistOverflowToSway(overflowTwists, targetCurrency = 'Chi') {
    const amt = Math.max(0, Math.floor(Number(overflowTwists) || 0));
    if (amt === 0) return { currency: targetCurrency, amount: 0, overflowTwists: 0 };
    const cur = String(targetCurrency || 'Chi').toLowerCase();
    if (cur === 'yarn') {
        const yarn = amt <= 3 ? 1 : amt <= 8 ? 2 : amt <= 12 ? 3 : amt <= 15 ? 4 : amt <= 20 ? 5 : 6;
        return { currency: 'Yarn', amount: yarn, overflowTwists: amt };
    }
    if (cur === 'tao' || cur === 'facet' || cur === 'sway') {
        return { currency: targetCurrency, amount: amt * 2, overflowTwists: amt };
    }
    return { currency: 'Chi', amount: amt, overflowTwists: amt };
}

/**
 * Taps multiple Nightmare Fuel Sources (e.g. a crowd), capping each individual source at 28
 * and converting any excess beyond character storage capacity into Sway/Chi/Yarn.
 */
export function tapNightmareFuelSources(sources = [], { storageCapacity = MAX_TWISTS_PER_ACTION, overflowCurrency = 'Chi' } = {}) {
    const list = Array.isArray(sources) ? sources : [];
    const perSource = list.map((src, idx) => {
        const raw = Number(typeof src === 'object' ? (src.twists ?? src.rawTwists ?? 0) : src) || 0;
        const fromSource = Math.min(MAX_TWISTS_PER_FUEL_SOURCE, Math.max(0, Math.floor(raw)));
        return { index: idx, raw, tapped: fromSource };
    });
    const totalTapped = perSource.reduce((s, x) => s + x.tapped, 0);
    const { twists, overflow } = clampTwists(totalTapped, { storageCapacity });
    const converted = convertTwistOverflowToSway(overflow, overflowCurrency);
    return {
        perSource,
        totalTapped,
        twistsStored: twists,
        overflowTwists: overflow,
        overflowConverted: converted
    };
}

/**
 * Stores Twists on a Hitch (1 per Hitch normally, or 1 per Ruin in extreme cases).
 */
export function storeTwistOnHitch(hitch = {}, { twists = 1, perRuin = false, effect = 'sense_hitch' } = {}) {
    if (!TWIST_STORAGE_EFFECTS.includes(effect)) {
        throw new Error(`Invalid Twist storage effect '${effect}'.`);
    }
    const maxCapacity = perRuin ? Math.max(1, hitch.ruins ?? 1) : 1;
    const stored = Math.min(maxCapacity, Math.max(0, Math.floor(twists)));
    const overflow = Math.max(0, Math.floor(twists) - stored);

    return {
        storedTwists: stored,
        overflowTwists: overflow,
        effectiveBane: (hitch.bane ?? 1) + stored,
        boonUnchanged: hitch.boon ?? 0,
        twistedFacetAdded: stored > 0,
        storageEffect: effect
    };
}

/**
 * Effect 1: Sway Multiplication — Multiply any singular Score or Sway by (1 + Twists spent).
 */
export function applySwayMultiplication(baseValue, twistsSpent) {
    const spent = validateTwistSpend(twistsSpent);
    if (!Number.isFinite(baseValue)) {
        throw new Error('Base score or Sway must be a finite number.');
    }
    return {
        effect: 'sway_multiplication',
        twistsSpent: spent,
        multiplier: 1 + spent,
        result: baseValue * (1 + spent)
    };
}

/**
 * Effect 2: Twisted Assault — 1 Twist adds an Ordeal Pool card; 2+ Twists pulls, plays, and makes 1 Card Unsoakable.
 */
export function applyTwistedAssault(twistsSpent) {
    const spent = validateTwistSpend(twistsSpent);
    if (spent === 1) {
        return {
            effect: 'twisted_assault',
            twistsSpent: spent,
            addOrdealPoolCards: 1,
            unsoakableCards: 0,
            pullAndPlay: false
        };
    }
    return {
        effect: 'twisted_assault',
        twistsSpent: spent,
        addOrdealPoolCards: 0,
        unsoakableCards: Math.floor(spent / 2),
        pullAndPlay: true
    };
}

/**
 * Effect 3: Ignore Facet — Ignore all aspects of a specified Facet for a Twist-based Duration.
 */
export function applyIgnoreFacet(facetName, twistsSpent) {
    const spent = validateTwistSpend(twistsSpent);
    const durationLabel = spent >= 6 ? '1 Week' : `${spent} Action${spent > 1 ? 's' : ''}`;
    return {
        effect: 'ignore_facet',
        facet: facetName,
        twistsSpent: spent,
        durationLabel,
        canStillGenerateScoreInFacet: true
    };
}

/**
 * Effect 4: Sway Vampirism — Drain 1d2..4d6 Yarn from a victim (up to 14 Twists).
 */
export function applySwayVampirism(twistsSpent, seed = 'vampirism') {
    const spent = validateTwistSpend(twistsSpent);
    const clamped = Math.min(14, spent);
    const spec = VAMPIRISM_DICE_TABLE[clamped];
    const rng = PRNG.create(seed);
    let drainedYarn = 0;
    const rolls = [];
    for (let i = 0; i < spec.count; i++) {
        const roll = rng.nextInt(1, spec.sides);
        rolls.push(roll);
        drainedYarn += roll;
    }
    return {
        effect: 'sway_vampirism',
        twistsSpent: spent,
        effectiveTwists: clamped,
        dice: spec.notation,
        rolls,
        drainedYarn
    };
}

/**
 * Effect 5: Twist Fate — Non-permanent reality-breaking creations; Extend Durations must use Sway/Chi/Yarn, never Twists.
 */
export function applyTwistFate({ twistsSpent = 1, description = '', extendCurrency = 'Yarn', isEffectPermanent = true } = {}) {
    const spent = validateTwistSpend(twistsSpent);
    const normCurrency = String(extendCurrency || 'Yarn').toLowerCase();
    if (normCurrency === 'twist' || normCurrency === 'twists') {
        throw new Error('Twist Fate Extend Durations must be paid in Sway, Chi, or Yarn—never in Twists.');
    }
    return {
        effect: 'twist_fate',
        twistsSpent: spent,
        description,
        creationPermanent: false,
        extendCurrency,
        isEffectPermanent
    };
}

/**
 * Effect 6: Negation — Costs 2x the normal Twist cost of what is being negated (hard cap 28).
 */
export function applyNegation(baseTwistCost) {
    if (!Number.isFinite(baseTwistCost) || baseTwistCost <= 0) {
        throw new Error('Negation requires a positive base Twist cost.');
    }
    const totalCost = Math.ceil(baseTwistCost * 2);
    if (totalCost > MAX_TWISTS_PER_ACTION) {
        throw new Error(`Negation cost (${totalCost}) exceeds the ${MAX_TWISTS_PER_ACTION}-Twist limit.`);
    }
    return {
        effect: 'negation',
        baseTwistCost,
        twistsSpent: totalCost
    };
}

/**
 * Færy Yarn -> Twists conversion (by Reducing the Yarn). Twists can never be converted back to Sway.
 */
export function convertFaeryYarnToTwists(faeryYarnAmount, reduceFn = (y) => Math.floor(y / 2)) {
    if (!Number.isFinite(faeryYarnAmount) || faeryYarnAmount <= 0) {
        return { faeryYarnSpent: 0, twistsGained: 0, overflow: 0, reversible: false };
    }
    const rawTwists = Math.max(0, Math.floor(reduceFn(faeryYarnAmount)));
    const { twists, overflow } = clampTwists(rawTwists);
    return {
        faeryYarnSpent: faeryYarnAmount,
        twistsGained: twists,
        overflow,
        reversible: false
    };
}

/**
 * Nightmare Fuel calculation per docs/rules/Twists.md table.
 */
export function calculateNightmareFuel(sourceType, metrics = {}) {
    const type = String(sourceType || '').toLowerCase();
    let raw = 0;
    switch (type) {
        case 'proficiency':
            raw = 1;
            break;
        case 'skill_annex':
            raw = metrics.annexDraw ?? 0;
            break;
        case 'talent_annex':
            raw = metrics.annexScore ?? 0;
            break;
        case 'power_annex':
            raw = metrics.annexBoon ?? 0;
            break;
        case 'descendant':
            raw = metrics.descendantMasterAnnexBoon ?? 0;
            break;
        case 'hitch':
            raw = metrics.hitchBoon ?? 0;
            break;
        case 'personality_annex':
            raw = metrics.personalityAnnexBoon ?? 0;
            break;
        default:
            throw new Error(`Unknown Nightmare Fuel sourceType '${sourceType}'.`);
    }
    const { twists, overflow } = clampTwists(raw);
    return {
        sourceType: type,
        rawTwists: raw,
        twistsGained: twists,
        overflowConvertedToSway: overflow
    };
}

export function createNightmareForm({ name, annex, hitches = [], monsterFacets = [], fuelSourceId = null } = {}) {
    if (!name) throw new Error('Nightmare Form requires a name.');
    return {
        name,
        annex: annex || null,
        hitches: Array.isArray(hitches) ? [...hitches] : [],
        monsterFacets: Array.isArray(monsterFacets) ? [...monsterFacets] : [],
        fuelSourceId,
        active: Boolean(fuelSourceId)
    };
}

export function refuelNightmare({ method, twistsToGain = 0, sourceBoon = 1, chiAvailable = 0 } = {}) {
    const m = String(method || '').toLowerCase();
    switch (m) {
        case 'new_source':
            return { method: m, twistsGained: clampTwists(twistsToGain).twists, chiSpent: 0, sourceBoonRemaining: sourceBoon };
        case 'retap': {
            const costChi = Math.max(0, Math.floor(twistsToGain));
            if (chiAvailable < costChi) {
                throw new Error(`Retap requires ${costChi} Chi, but only ${chiAvailable} Chi available.`);
            }
            const nextBoon = Math.max(0, sourceBoon - 1);
            return {
                method: m,
                twistsGained: clampTwists(twistsToGain).twists,
                chiSpent: costChi,
                sourceBoonRemaining: nextBoon,
                sourceLost: nextBoon === 0
            };
        }
        case 'create_source':
            return { method: m, twistsGained: clampTwists(twistsToGain).twists, newHitchCreated: true };
        case 'steal_source':
            return {
                method: m,
                zone: 'Shades',
                twistsGained: clampTwists(twistsToGain).twists,
                chiAlternative: clampTwists(twistsToGain).twists * 2,
                formsPactInShades: true
            };
        default:
            throw new Error(`Unknown Nightmare Refuelling method '${method}'.`);
    }
}
