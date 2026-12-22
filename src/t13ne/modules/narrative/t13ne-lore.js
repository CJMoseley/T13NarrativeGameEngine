/**
 * @module Plugins/T13Ne/Narrative/Lore
 * @description
 * Manages "Lore" within the T13NE system.
 * Lore represents specific pieces of narrative information, secrets, or history
 * that characters can learn (Gain) and use.
 */

import Logger from "../../core/Logger.js";
import CodexLoader from "../codex/CodexLoader.js";
import dice from "../mechanics/t13ne-dice.js";
import T13NE_PRNG from "../systems/t13ne-prng.js";

export const LORE_TIER_RULES = Object.freeze({
    Distinction: Object.freeze({ minCards: 2, maxCards: 3, allowedAnnexes: ['Skill', 'Talent'], allowedHitches: ['Quirk'] }),
    Reputation: Object.freeze({ minCards: 2, maxCards: 8, allowedAnnexes: ['Skill', 'Talent', 'Power'], allowedHitches: ['Quirk', 'Flaw'] }),
    Legend: Object.freeze({ minCards: 4, maxCards: Infinity, allowedAnnexes: ['Skill', 'Talent', 'Power', 'Super-Annex'], allowedHitches: ['Quirk', 'Flaw', 'Woe'], superAnnexRequiresTwoFacetPairs: true })
});

export function calculateLoreHitchBoon(scale = 0, pips = 0) {
    return Math.max(0, (Number(scale) || 0) + (Number(pips) || 0) - 1);
}

export function validateLoreTier({ category = 'Distinction', cards = [], annexTypes = [], hitchTiers = [] } = {}) {
    const rule = LORE_TIER_RULES[category] || LORE_TIER_RULES.Distinction;
    const errors = [];
    const list = Array.isArray(cards) ? cards : [];
    if (list.length < rule.minCards || list.length > rule.maxCards) {
        errors.push(`${category} Lore requires ${rule.minCards}-${rule.maxCards === Infinity ? '∞' : rule.maxCards} Revelation cards (got ${list.length}).`);
    }
    for (const aType of (Array.isArray(annexTypes) ? annexTypes : [])) {
        if (!rule.allowedAnnexes.includes(aType)) {
            errors.push(`${category} Lore does not allow '${aType}' Annexes.`);
        }
    }
    for (const hTier of (Array.isArray(hitchTiers) ? hitchTiers : [])) {
        if (!rule.allowedHitches.includes(hTier)) {
            errors.push(`${category} Lore does not allow '${hTier}' Hitches.`);
        }
    }
    if (category === 'Legend' && Array.isArray(annexTypes) && annexTypes.includes('Super-Annex')) {
        const counts = new Map();
        for (const c of list) {
            const f = c?.facet || c?.Facet || 'Unknown';
            counts.set(f, (counts.get(f) || 0) + 1);
        }
        const pairCount = Array.from(counts.values()).reduce((sum, n) => sum + Math.floor(n / 2), 0);
        if (pairCount < 2) {
            errors.push('Legend Super-Annex requires at least two pairs of the same Facet in Revelation cards.');
        }
    }
    return { valid: errors.length === 0, errors, rule };
}

export function buildLoreFromRevelationCards({ topic = 'Lore', category = 'Distinction', scale = 0, cards = [], annexTypes = [], hitchTiers = [] } = {}) {
    const validation = validateLoreTier({ category, cards, annexTypes, hitchTiers });
    const stackedPips = new Map();
    for (const c of (Array.isArray(cards) ? cards : [])) {
        const facet = c?.facet || c?.Facet || 'General';
        const pips = Number(c?.pips ?? c?.Pips ?? 0) || 0;
        stackedPips.set(facet, (stackedPips.get(facet) || 0) + pips);
    }
    const facetBoons = {};
    const hitchBoons = {};
    for (const [facet, pips] of stackedPips.entries()) {
        facetBoons[facet] = 11 + Number(scale || 0) + pips;
        hitchBoons[facet] = calculateLoreHitchBoon(scale, pips);
    }
    const lore = new T13Lore({ topic, category, scale, pips: Array.from(stackedPips.values()).reduce((a, b) => a + b, 0) });
    lore.cards = Array.isArray(cards) ? [...cards] : [];
    lore.facetBoons = facetBoons;
    lore.hitchBoons = hitchBoons;
    lore.validation = validation;
    return lore;
}

export function calculateDistinctionLore(scale = 0, pips = 0) {
    return 11 + Number(scale || 0) + Number(pips || 0);
}

export function calculateReputationLore(scale = 0, pips = 0) {
    return 11 + Number(scale || 0) + Number(pips || 0);
}

export function calculateLegendLore(scale = 0, pips = 0) {
    return 11 + Number(scale || 0) + Number(pips || 0);
}

export function calculateLoreScore(type = 'Distinction', scale = 0, pips = 0) {
    const s = Number(scale || 0);
    const p = Number(pips || 0);
    return {
        type,
        base: 11,
        scale: s,
        pips: p,
        total: 11 + s + p
    };
}

/**
 * Represents a single piece of Lore.
 */
export class T13Lore {
    constructor(data = {}) {
        this.topic = data.topic || "Unknown Topic"; // What is this about? (e.g., "The Baron's Secret")
        this.content = data.content || "Details missing."; // The actual info
        this.source = data.source || "Unknown"; // Where did this come from? (e.g., "Old Diary")
        this.value = data.value || 1; // Narrative value/Boon equivalent
        this.tags = data.tags || []; // e.g., ['Secret', 'History', 'Tech']
        this.id = data.id || `lore-${T13NE_PRNG.nextInt(100000, 999999)}`;
        this.acquiredAt = data.acquiredAt || Date.now();
        this.category = data.category || data.loreType || 'General';
        this.scale = Number(data.scale || 0);
        this.pips = Number(data.pips || 0);
        this.loreScore = data.loreScore !== undefined
            ? Number(data.loreScore)
            : calculateLoreScore(this.category, this.scale, this.pips).total;
    }
}

/**
 * Represents a narrative MacGuffin object that drives plot stakes.
 */
export class T13MacGuffin {
    constructor(data = {}) {
        this.id = data.id || `macguffin-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        this.name = data.name || "Unnamed MacGuffin";
        this.description = data.description || "";
        this.plotId = data.plotId || null;
        this.scale = Number(data.scale || 0);
        this.pips = Number(data.pips || 0);
        this.holderId = data.holderId || null;
        this.isClaimed = Boolean(this.holderId || data.isClaimed);
        this.tags = Array.isArray(data.tags) ? [...data.tags] : ['MacGuffin'];
    }

    claim(holderId) {
        this.holderId = holderId;
        this.isClaimed = Boolean(holderId);
        return this;
    }

    release() {
        this.holderId = null;
        this.isClaimed = false;
        return this;
    }
}

/**
 * Represents a redeemable narrative Coupon (favour, boon voucher, or dramatic entitlement).
 */
export class T13Coupon {
    constructor(data = {}) {
        this.id = data.id || `coupon-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        this.name = data.name || "Unnamed Coupon";
        this.description = data.description || "";
        this.boonValue = Number(data.boonValue ?? data.value ?? 1);
        this.usesRemaining = Number(data.usesRemaining ?? 1);
        this.redeemedBy = Array.isArray(data.redeemedBy) ? [...data.redeemedBy] : [];
        this.tags = Array.isArray(data.tags) ? [...data.tags] : ['Coupon'];
    }

    redeem(characterOrId) {
        if (this.usesRemaining <= 0) {
            return { redeemed: false, usesRemaining: 0, boonValue: 0 };
        }
        const id = typeof characterOrId === 'string' ? characterOrId : (characterOrId?.id || characterOrId?.name || 'unknown');
        this.usesRemaining -= 1;
        this.redeemedBy.push({ id, at: Date.now() });
        return { redeemed: true, usesRemaining: this.usesRemaining, boonValue: this.boonValue };
    }
}

/**
 * Represents a narrative Device with charges and activation state.
 */
export class T13Device {
    constructor(data = {}) {
        this.id = data.id || `device-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        this.name = data.name || "Unnamed Device";
        this.description = data.description || "";
        this.scale = Number(data.scale || 0);
        this.pips = Number(data.pips || 0);
        this.maxCharges = Number(data.maxCharges ?? data.charges ?? 1);
        this.charges = Number(data.charges ?? this.maxCharges);
        this.active = Boolean(data.active);
        this.tags = Array.isArray(data.tags) ? [...data.tags] : ['Device'];
    }

    activate() {
        if (this.charges <= 0) {
            this.active = false;
            return { activated: false, charges: 0 };
        }
        this.charges -= 1;
        this.active = true;
        return { activated: true, charges: this.charges };
    }

    recharge(amount = 1) {
        this.charges = Math.min(this.maxCharges, this.charges + Math.max(0, Number(amount || 0)));
        return this.charges;
    }
}

/**
 * Manages Lore generation and assignment.
 */
class T13LoreManager {
    constructor() {
        this.initialized = false;
        this.t13ne = null;
        this.loreTypes = []; // Loaded from JSON if available
    }

    async initialize(t13ne) {
        if (this.initialized) return;
        this.t13ne = t13ne;

        // Load any specific lore data if it exists, otherwise we generate procedurally
        // this.loreTypes = await CodexLoader.getData('loreTypes') || [];

        this.initialized = true;
        Logger.message('T13LoreManager: Initialized.');
    }

    /**
     * Generates a piece of Lore based on parameters.
     * @param {string} type - The type of lore (e.g., 'Secret', 'History', 'Technique').
     * @param {object} context - Contextual data (Related character, Location, Plot).
     * @returns {T13Lore} The generated lore object.
     */
    generateLore(type, context = {}) {
        let topic = context.topic || "A Mystery";
        let content = "You have learned something interesting.";
        let tags = [type];
        let value = 1;

        // Basic procedural generation logic
        if (type === 'Secret') {
            const subjects = ["The Baron", "The Guild", "The Past", "The Weapon"];
            const subject = context.subject || subjects[Math.floor(Math.random() * subjects.length)];
            topic = `Secret of ${subject}`;
            content = `${subject} is hiding something dangerous.`;
            value = 3;
        } else if (type === 'History') {
            const eras = ["The Golden Age", "The War", "The Collapse"];
            const era = context.era || eras[Math.floor(Math.random() * eras.length)];
            topic = `History of ${era}`;
            content = `Details about what really happened during ${era}.`;
            value = 2;
        } else if (type === 'Technique') {
            topic = "Forgotten Technique";
            content = "A method to improve efficiency or power.";
            value = 5; // Techniques might be valuable boons
        }

        if (context.relatedTo) {
            tags.push(`Related:${context.relatedTo}`);
        }

        const lore = new T13Lore({
            topic,
            content,
            source: context.source || "Discovery",
            value,
            tags
        });

        Logger.message(`T13LoreManager: Generated Lore '${lore.topic}'.`);
        return lore;
    }

    /**
     * Grants a piece of Lore to a character (Lore Gain).
     * @param {object} character - The character receiving the lore.
     * @param {T13Lore|string} loreOrType - The Lore object or type string to generate.
     * @param {object} context - Context if generating.
     */
    gainLore(character, loreOrType, context = {}) {
        if (!character) return;

        let lore;
        if (loreOrType instanceof T13Lore) {
            lore = loreOrType;
        } else {
            lore = this.generateLore(loreOrType, context);
        }

        if (!character.lores) character.lores = [];
        character.lores.push(lore);

        Logger.message(`${character.name} gained Lore: ${lore.topic}`);

        // Potential side effects: XP, Facet adjustments, etc.
        // For now, just logging.

        return lore;
    }

    calculateDistinctionLore(scale = 0, pips = 0) {
        return calculateDistinctionLore(scale, pips);
    }

    calculateReputationLore(scale = 0, pips = 0) {
        return calculateReputationLore(scale, pips);
    }

    calculateLegendLore(scale = 0, pips = 0) {
        return calculateLegendLore(scale, pips);
    }

    calculateLoreScore(type = 'Distinction', scale = 0, pips = 0) {
        return calculateLoreScore(type, scale, pips);
    }

    createMacGuffin(data = {}) {
        return new T13MacGuffin(data);
    }

    createCoupon(data = {}) {
        return new T13Coupon(data);
    }

    createDevice(data = {}) {
        return new T13Device(data);
    }
}

export default new T13LoreManager();
