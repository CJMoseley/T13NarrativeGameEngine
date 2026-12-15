/**
 * @module Modules/Mechanics/T13GainRules
 * @description Pure, deterministic calculators for T13 Gains (Gain Chi, Gain Yin, Gain Yang,
 * Stress/Yarn/Twists), Chi_Class gain scaling, and Max_Stored_Chi caps
 * (src/t13ne/data/json/characters/chiClass.json, pcType.json, docs/rules/Chi.md).
 * Zero browser globals; runnable in Node, Workers, and T13Session.
 */

import T13Boons from './t13ne-boon.js';
import { defaultDiceForBoon, rollDiceSpec } from './T13TestRules.js';

export const CHI_CLASS_SPECS = Object.freeze({
    NPC: {
        chiClass: 'NPC',
        characterTypes: ['Extra', 'Descendant', 'Lite', 'Archetype', 'Vex', 'Chorus', 'Cast', 'Force-of-Nature'],
        maxStoredChiRule: 'Master Annex Maximum Roll',
        chiGainRule: '1'
    },
    'Low PC': {
        chiClass: 'Low PC',
        characterTypes: ['Grunt', 'Goblin'],
        maxStoredChiRule: 'Personality Boon',
        chiGainRule: 'Personality Draw'
    },
    'Mid PC': {
        chiClass: 'Mid PC',
        characterTypes: ['Hero', 'Demon', 'Monsters', 'Monster', 'Mercari', 'Changeling'],
        maxStoredChiRule: 'Personality Value',
        chiGainRule: 'Rolled Personality Die / Personality Score'
    },
    'High PC': {
        chiClass: 'High PC',
        characterTypes: ['Yarn-Teller', 'Demon-Lord', 'Kaiju', 'Immortals', 'Immortal', 'Solo', 'Brass'],
        maxStoredChiRule: 'Personality Super-Value',
        chiGainRule: 'Personality Die as Yarn / Personality Boon'
    }
});

/**
 * Normalizes a Gain currency label into canonical session sway keys.
 * @param {string} rawType
 * @returns {string}
 */
export function normalizeGainCurrency(rawType = 'Chi') {
    const key = String(rawType ?? 'Chi').trim();
    const low = key.toLowerCase();
    if (low === 'chi') return 'Chi';
    if (low === 'yin' || low === 'tao:yin') return 'Tao:Yin';
    if (low === 'yang' || low === 'tao:yang') return 'Tao:Yang';
    if (low === 'yarn') return 'Yarn';
    if (low === 'twist' || low === 'twists') return 'Twists';
    if (low === 'stress') return 'Stress';
    return key;
}

/**
 * Resolves a character's Chi Class ('NPC' | 'Low PC' | 'Mid PC' | 'High PC').
 * @param {object} character
 * @returns {'NPC'|'Low PC'|'Mid PC'|'High PC'}
 */
export function resolveChiClass(character = {}) {
    const explicit = character?.chiClass || character?.Chi_Class || null;
    if (explicit) {
        const norm = String(explicit).trim().toLowerCase();
        if (norm === 'npc') return 'NPC';
        if (norm === 'low pc' || norm === 'low') return 'Low PC';
        if (norm === 'mid pc' || norm === 'mid') return 'Mid PC';
        if (norm === 'high pc' || norm === 'high') return 'High PC';
    }

    const rawType = String(character?.charType || character?.pcType || character?.Type || '').trim().toLowerCase();
    if (!rawType) return 'Mid PC';

    if (
        rawType.includes('yarn-teller') || rawType.includes('yarnteller') ||
        rawType.includes('demon-lord') || rawType.includes('kaiju') ||
        rawType.includes('immortal') || rawType.includes('solo') || rawType.includes('brass')
    ) {
        return 'High PC';
    }
    if (rawType.includes('grunt') || rawType.includes('goblin')) {
        return 'Low PC';
    }
    if (
        rawType.includes('extra') || rawType.includes('vex') || rawType.includes('chorus') ||
        rawType.includes('cast') || rawType.includes('force-of-nature') ||
        rawType.includes('lite') || rawType.includes('archetype') || rawType.includes('descendant')
    ) {
        return 'NPC';
    }
    return 'Mid PC';
}

/**
 * Extracts a character's Personality Boon (defaults to 13 when unspecified).
 * @param {object} character
 * @returns {number}
 */
export function getPersonalityBoon(character = {}) {
    const candidates = [
        character?.personalityBoon,
        character?.personalityAnnex?.boon,
        ...(Array.isArray(character?.annexes)
            ? character.annexes.filter(a => String(a?.type || a?.annexType || '').toLowerCase() === 'personality').map(a => a?.boon)
            : [])
    ];
    for (const val of candidates) {
        const n = Number(val);
        if (Number.isFinite(n) && n > 0) return n;
    }
    return 13;
}

/**
 * Computes the maximum possible roll of a character/NPC's Master Annex (or primary Annex).
 * @param {object} character
 * @returns {number}
 */
export function getMasterAnnexMaxRoll(character = {}) {
    const masterBoon = Number(
        character?.masterAnnex?.boon ??
        character?.annexes?.[0]?.boon ??
        13
    );
    const dieStr = defaultDiceForBoon(Number.isFinite(masterBoon) && masterBoon > 0 ? masterBoon : 13);
    const match = String(dieStr).trim().match(/^(\d+)d(\d+)(?:([+-])(\d+))?$/i);
    if (!match) return 12;
    const count = parseInt(match[1], 10);
    const sides = parseInt(match[2], 10);
    const op = match[3] || '+';
    const mod = match[4] ? parseInt(match[4], 10) : 0;
    const maxRoll = count * sides + (op === '-' ? -mod : mod);
    return Math.max(1, maxRoll);
}

/**
 * Computes Max_Stored_Chi for a character per chiClass.json.
 * @param {object} character
 * @param {{ personalityBoon?: number }} [options]
 * @returns {number}
 */
export function getMaxStoredChi(character = {}, options = {}) {
    const chiClass = resolveChiClass(character);
    const pBoon = Number.isFinite(Number(options?.personalityBoon))
        ? Number(options.personalityBoon)
        : getPersonalityBoon(character);

    switch (chiClass) {
        case 'NPC':
            return getMasterAnnexMaxRoll(character);
        case 'Low PC':
            return Math.max(1, pBoon);
        case 'High PC': {
            const val = Number(T13Boons.getBoonValue(pBoon)) || pBoon;
            const superVal = Number(T13Boons.getBoonValue(val));
            return Number.isFinite(superVal) && superVal > 0 ? superVal : val * 10;
        }
        case 'Mid PC':
        default:
            return Math.max(1, Number(T13Boons.getBoonValue(pBoon)) || pBoon);
    }
}

/**
 * Resolves a "Standard" Gain amount for a character per chiClass.json and pcType.json.
 * @param {object} character
 * @param {string} [rawCurrency='Chi']
 * @param {{ rngInt?: Function|null, mode?: 'score'|'roll'|'yarn-roll', personalityBoon?: number|null }} [options]
 * @returns {{ currency: string, amount: number, chiClass: string, personalityBoon: number, method: string, diceRoll?: object }}
 */
export function resolveStandardGainAmount(character = {}, rawCurrency = 'Chi', options = {}) {
    const currency = normalizeGainCurrency(rawCurrency);
    const chiClass = resolveChiClass(character);
    const pBoon = Number.isFinite(Number(options?.personalityBoon)) && Number(options.personalityBoon) > 0
        ? Number(options.personalityBoon)
        : getPersonalityBoon(character);
    const mode = String(options?.mode || 'score').toLowerCase();
    const rngInt = typeof options?.rngInt === 'function' ? options.rngInt : null;

    if (currency === 'Tao:Yin' || currency === 'Tao:Yang') {
        return { currency, amount: 1, chiClass, personalityBoon: pBoon, method: 'standard-tao' };
    }
    if (currency === 'Stress' || currency === 'Yarn' || currency === 'Twists') {
        return { currency, amount: 1, chiClass, personalityBoon: pBoon, method: 'standard-flat' };
    }
    if (currency !== 'Chi') {
        return { currency, amount: 1, chiClass, personalityBoon: pBoon, method: 'standard-flat' };
    }

    if (chiClass === 'NPC') {
        return { currency: 'Chi', amount: 1, chiClass, personalityBoon: pBoon, method: 'npc-flat' };
    }
    if (chiClass === 'Low PC') {
        const draw = Math.max(1, Number(T13Boons.getBoonDraw(pBoon)) || 1);
        return { currency: 'Chi', amount: draw, chiClass, personalityBoon: pBoon, method: 'personality-draw' };
    }
    if (chiClass === 'High PC') {
        if (mode === 'yarn-roll' && rngInt) {
            const spec = defaultDiceForBoon(pBoon);
            const rolled = rollDiceSpec(spec, rngInt);
            return {
                currency: 'Yarn',
                amount: Math.max(1, rolled.score),
                chiClass,
                personalityBoon: pBoon,
                method: 'personality-die-yarn',
                diceRoll: rolled
            };
        }
        return { currency: 'Chi', amount: Math.max(1, pBoon), chiClass, personalityBoon: pBoon, method: 'personality-boon' };
    }

    // Mid PC: Rolled Personality Die / Personality Score
    if (mode === 'roll' && rngInt) {
        const spec = defaultDiceForBoon(pBoon);
        const rolled = rollDiceSpec(spec, rngInt);
        return {
            currency: 'Chi',
            amount: Math.max(1, rolled.score),
            chiClass,
            personalityBoon: pBoon,
            method: 'personality-die-roll',
            diceRoll: rolled
        };
    }
    const score = Math.max(1, Number(T13Boons.getBoonReduced(pBoon)) || 1);
    return { currency: 'Chi', amount: score, chiClass, personalityBoon: pBoon, method: 'personality-score' };
}

/**
 * Caps a Chi delta against Max_Stored_Chi without reducing existing balances already above cap.
 * @param {number} currentChi
 * @param {number} deltaChi
 * @param {number} maxStoredChi
 * @returns {{ awarded: number, nextBalance: number, overflow: number, capped: boolean, maxStoredChi: number }}
 */
export function applyStoredChiCap(currentChi = 0, deltaChi = 0, maxStoredChi = Infinity) {
    const cur = Math.max(0, Number(currentChi) || 0);
    const req = Math.max(0, Number(deltaChi) || 0);
    if (!Number.isFinite(maxStoredChi) || maxStoredChi <= 0) {
        return { awarded: req, nextBalance: cur + req, overflow: 0, capped: false, maxStoredChi };
    }
    if (cur >= maxStoredChi) {
        return { awarded: 0, nextBalance: cur, overflow: req, capped: req > 0, maxStoredChi };
    }
    const headroom = maxStoredChi - cur;
    const awarded = Math.min(req, headroom);
    const overflow = req - awarded;
    return {
        awarded,
        nextBalance: cur + awarded,
        overflow,
        capped: overflow > 0,
        maxStoredChi
    };
}

export const SWAY_SPEND_OPTIONS = Object.freeze([1, 2, 5, 10]);

export const DIRECT_FACET_SWAY_DIFFICULTY_TABLE = Object.freeze({
    1: 13,
    2: 26,
    5: 65,
    10: 130
});

/**
 * Resolves the Difficulty for a Direct Facet Sway action for a given Sway amount (1, 2, 5, or 10).
 * @param {number} swayAmount
 * @returns {number|null}
 */
export function getDirectFacetSwayDifficulty(swayAmount) {
    const abs = Math.abs(Math.trunc(Number(swayAmount) || 0));
    if (!SWAY_SPEND_OPTIONS.includes(abs)) return null;
    return DIRECT_FACET_SWAY_DIFFICULTY_TABLE[abs];
}

/**
 * Applies a Sway spend (±1, ±2, ±5, ±10) to a Dice Roll total.
 * @param {number} rollTotal
 * @param {number} swayDelta - Signed Sway delta (±1, ±2, ±5, ±10)
 * @param {{ availableSway?: number }} [options]
 * @returns {{ valid: boolean, reason?: string, originalRoll: number, swaySpent: number, delta: number, modifiedRoll: number, remainingSway: number }}
 */
export function resolveSwaySpendOnRoll(rollTotal = 0, swayDelta = 0, options = {}) {
    const originalRoll = Number(rollTotal) || 0;
    const delta = Math.trunc(Number(swayDelta) || 0);
    const cost = Math.abs(delta);
    const availableSway = options?.availableSway !== undefined ? Math.max(0, Number(options.availableSway) || 0) : Infinity;

    if (!SWAY_SPEND_OPTIONS.includes(cost)) {
        return {
            valid: false,
            reason: `Invalid Sway spend "${swayDelta}". Allowed magnitudes: ±1, ±2, ±5, ±10.`,
            originalRoll,
            swaySpent: 0,
            delta: 0,
            modifiedRoll: originalRoll,
            remainingSway: availableSway
        };
    }

    if (availableSway < cost) {
        return {
            valid: false,
            reason: `Insufficient Sway: need ${cost}, have ${availableSway}.`,
            originalRoll,
            swaySpent: 0,
            delta: 0,
            modifiedRoll: originalRoll,
            remainingSway: availableSway
        };
    }

    return {
        valid: true,
        originalRoll,
        swaySpent: cost,
        delta,
        modifiedRoll: originalRoll + delta,
        remainingSway: Number.isFinite(availableSway) ? availableSway - cost : Infinity
    };
}

/**
 * Computes Tao Sway storage cap: Facet Boon + Scale.
 * @param {object} character
 * @param {{ facetBoon?: number, scale?: number }} [options]
 * @returns {number}
 */
export function getTaoSwayStorageCap(character = {}, options = {}) {
    const facetBoon = Number.isFinite(Number(options?.facetBoon)) && Number(options.facetBoon) > 0
        ? Number(options.facetBoon)
        : (Number.isFinite(Number(character?.facetBoon)) && Number(character.facetBoon) > 0
            ? Number(character.facetBoon)
            : getPersonalityBoon(character));
    const scale = Number.isFinite(Number(options?.scale))
        ? Number(options.scale)
        : (Number(character?.scale ?? character?.Scale ?? 0) || 0);
    return Math.max(1, facetBoon + scale);
}

/**
 * Caps a Tao Sway delta against the Facet Boon + Scale storage cap.
 * @param {number} currentSway
 * @param {number} deltaSway
 * @param {number} maxStoredSway
 * @returns {{ awarded: number, nextBalance: number, overflow: number, capped: boolean, maxStoredSway: number }}
 */
export function applyTaoSwayCap(currentSway = 0, deltaSway = 0, maxStoredSway = Infinity) {
    const res = applyStoredChiCap(currentSway, deltaSway, maxStoredSway);
    return {
        awarded: res.awarded,
        nextBalance: res.nextBalance,
        overflow: res.overflow,
        capped: res.capped,
        maxStoredSway: res.maxStoredChi
    };
}

/**
 * Resolves Hero (Mid PC) / Yarn-Teller (High PC) Tao Gain scaling.
 * @param {object} character
 * @param {'Tao:Yin'|'Tao:Yang'|'Yin'|'Yang'} [rawCurrency='Tao:Yin']
 * @param {{ rngInt?: Function|null, mode?: 'score'|'roll'|'yarn-roll', personalityBoon?: number|null }} [options]
 * @returns {{ currency: string, amount: number, chiClass: string, personalityBoon: number, method: string, diceRoll?: object }}
 */
export function resolveTaoGainAmount(character = {}, rawCurrency = 'Tao:Yin', options = {}) {
    const currency = normalizeGainCurrency(rawCurrency);
    const chiClass = resolveChiClass(character);
    const pBoon = Number.isFinite(Number(options?.personalityBoon)) && Number(options.personalityBoon) > 0
        ? Number(options.personalityBoon)
        : getPersonalityBoon(character);
    const mode = String(options?.mode || 'score').toLowerCase();
    const rngInt = typeof options?.rngInt === 'function' ? options.rngInt : null;

    if (chiClass === 'High PC') {
        if (mode === 'yarn-roll' && rngInt) {
            const spec = defaultDiceForBoon(pBoon);
            const rolled = rollDiceSpec(spec, rngInt);
            return {
                currency,
                amount: Math.max(1, rolled.score),
                chiClass,
                personalityBoon: pBoon,
                method: 'yt-tao-die-roll',
                diceRoll: rolled
            };
        }
        return { currency, amount: Math.max(1, pBoon), chiClass, personalityBoon: pBoon, method: 'yt-tao-boon' };
    }
    if (chiClass === 'Mid PC') {
        if (mode === 'roll' && rngInt) {
            const spec = defaultDiceForBoon(pBoon);
            const rolled = rollDiceSpec(spec, rngInt);
            return {
                currency,
                amount: Math.max(1, rolled.score),
                chiClass,
                personalityBoon: pBoon,
                method: 'hero-tao-die-roll',
                diceRoll: rolled
            };
        }
        const score = Math.max(1, Number(T13Boons.getBoonReduced(pBoon)) || 1);
        return { currency, amount: score, chiClass, personalityBoon: pBoon, method: 'hero-tao-score' };
    }
    return { currency, amount: 1, chiClass, personalityBoon: pBoon, method: 'standard-tao' };
}

export default {
    CHI_CLASS_SPECS,
    SWAY_SPEND_OPTIONS,
    DIRECT_FACET_SWAY_DIFFICULTY_TABLE,
    normalizeGainCurrency,
    resolveChiClass,
    getPersonalityBoon,
    getMasterAnnexMaxRoll,
    getMaxStoredChi,
    getTaoSwayStorageCap,
    applyTaoSwayCap,
    getDirectFacetSwayDifficulty,
    resolveSwaySpendOnRoll,
    resolveStandardGainAmount,
    resolveTaoGainAmount,
    applyStoredChiCap
};
