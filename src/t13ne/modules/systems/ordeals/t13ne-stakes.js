import CodexLoader from "../../codex/CodexLoader.js";
import Logger from "../../../core/Logger.js";
import { findStake, wildPoolSize } from "./t13ne-ordeal-rules.js";

/**
 * Module for handling T13NE Stakes.
 * Manages Stakes Levels and their effects on Ordeals.
 */
class T13NE_Stakes {
    constructor() {
        this.stakesData = [];
        this.initialized = false;
    }

    /**
     * Initializes the Stakes module by loading data from the codex.
     */
    async initialize() {
        if (this.initialized) return;
        try {
            this.stakesData = await CodexLoader.getData('stakes') || [];
            this.initialized = true;
            Logger.message('T13NE_Stakes: Initialized successfully.');
        } catch (error) {
            Logger.error(`T13NE_Stakes: Initialization failed: ${error}`);
        }
    }

    /**
     * Retrieves data for a specific stake level.
     * @param {string} name - The name of the stake (e.g., 'Low', 'High').
     * @returns {object|null} The stake data object.
     */
    getStake(name) {
        return findStake(this.stakesData, name);
    }

    /**
     * Gets the Round Wild Pool size for a given stake level (docs/rules/Stakes.md).
     * @param {string} name - The name of the stake.
     * @returns {number} The number of cards in the Round Wild Pool, or 0 if the stake is unknown.
     */
    getWildPoolSize(name) {
        return wildPoolSize(this.getStake(name));
    }

    applySoulStakeBonus(cards, options) {
        return applySoulStakeBonus(cards, options);
    }

    resolveParadoxicalWildcard(options) {
        return resolveParadoxicalWildcard(options);
    }

    checkPhaseLimit(options) {
        return checkPhaseLimit(options);
    }

    createBlendedStake(stakes, options) {
        return createBlendedStake(stakes, options);
    }

    createCustomStake(config) {
        return createCustomStake(config);
    }

    getMaxSoakLevels(name) {
        return getMaxSoakLevels(name);
    }
}

const STAKE_MAX_SOAK_LEVELS = Object.freeze({
    low: 3, medium: 2, high: 3, extreme: 4, soul: 1, paradoxical: 2, honour: 1, seelie: 2, unseelie: 3
});

export function getMaxSoakLevels(stakeName = 'High') {
    const key = String(stakeName || 'High').trim().toLowerCase();
    return STAKE_MAX_SOAK_LEVELS[key] ?? 3;
}

/**
 * Applies Soul Stakes per-card +1d6 bonus to each card.
 * Accepts an optional `rolls` array (1-6) or `rng` function for deterministic testing.
 */
export function applySoulStakeBonus(cards = [], {
    stakeName = 'Soul',
    rolls = null,
    rng = () => Math.floor(Math.random() * 6) + 1
} = {}) {
    const isSoul = String(stakeName || '').toLowerCase().includes('soul');
    const list = Array.isArray(cards) ? cards : [];
    const bonusRolls = [];

    const updatedCards = list.map((card, idx) => {
        if (!isSoul) {
            return { ...card, soulBonus: 0, totalPips: Number(card?.pips) || 0 };
        }
        const rawRoll = Array.isArray(rolls) && rolls[idx] !== undefined ? Number(rolls[idx]) : Number(rng());
        const d6 = Math.max(1, Math.min(6, Math.trunc(rawRoll) || 1));
        bonusRolls.push(d6);
        const basePips = Number(card?.pips) || 0;
        return {
            ...card,
            soulBonus: d6,
            totalPips: basePips + d6
        };
    });

    return {
        stakeName,
        applied: isSoul,
        bonusRolls,
        totalBonusPips: bonusRolls.reduce((s, r) => s + r, 0),
        cards: updatedCards
    };
}

/**
 * Resolves a Paradoxical Wildcard trigger, inflicting a bonus Distract (Level 1) Wound.
 */
export function resolveParadoxicalWildcard({
    triggered = false,
    wildcardCard = null,
    targetId = null
} = {}) {
    if (!triggered) {
        return { triggered: false, bonusWound: null };
    }

    return {
        triggered: true,
        wildcardCard,
        bonusWound: {
            id: `paradox-distract-${targetId || 'target'}`,
            level: 1,
            name: 'Distracting',
            pips: 2,
            freshness: 'Fresh',
            source: 'Paradoxical Wildcard',
            targetId
        }
    };
}

/**
 * Checks whether the current phase has reached or exceeded its Stake Phase limit.
 */
export function checkPhaseLimit({
    phase = 1,
    actionsTaken = 0,
    phaseLimit = 3
} = {}) {
    const limit = Math.max(1, Math.trunc(Number(phaseLimit) || 1));
    const taken = Math.max(0, Math.trunc(Number(actionsTaken) || 0));
    const remaining = Math.max(0, limit - taken);
    return {
        phase,
        actionsTaken: taken,
        phaseLimit: limit,
        remaining,
        exceeded: taken >= limit
    };
}

/**
 * Blends two or more stake definitions into a single composite Stake.
 */
export function createBlendedStake(stakes = [], { name = 'Blended' } = {}) {
    const valid = (Array.isArray(stakes) ? stakes : []).filter(Boolean);
    if (valid.length === 0) {
        return createCustomStake({ name });
    }
    const maxWildPool = Math.max(...valid.map(s => Number(s.wildPoolSize ?? s.Wild_Pool ?? 0) || 0));
    const maxPhaseLimit = Math.max(...valid.map(s => Number(s.phaseLimit ?? 3) || 3));
    const soulBonusPerCard = valid.some(s => Boolean(s.soulBonusPerCard) || String(s.name || s.Name || '').toLowerCase() === 'soul');

    return {
        name,
        isBlended: true,
        components: valid.map(s => s.name || s.Name || 'Custom'),
        wildPoolSize: maxWildPool,
        phaseLimit: maxPhaseLimit,
        soulBonusPerCard
    };
}

/**
 * Creates a Custom Stake configuration with explicit overrides.
 */
export function createCustomStake({
    name = 'Custom',
    wildPoolSize: pool = 1,
    phaseLimit = 3,
    soulBonusPerCard = false,
    paradoxicalWildcard = true
} = {}) {
    return {
        name: String(name || 'Custom'),
        isCustom: true,
        wildPoolSize: Math.max(0, Math.trunc(Number(pool) || 0)),
        phaseLimit: Math.max(1, Math.trunc(Number(phaseLimit) || 1)),
        soulBonusPerCard: Boolean(soulBonusPerCard),
        paradoxicalWildcard: Boolean(paradoxicalWildcard)
    };
}

export default new T13NE_Stakes();






