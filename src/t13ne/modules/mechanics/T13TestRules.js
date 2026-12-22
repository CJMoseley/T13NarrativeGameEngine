/**
 * @module Modules/Mechanics/T13TestRules
 * @description Pure, deterministic rulebook implementations for T13 Dice Tests, Card Draw Tests,
 * Value Tests, Potency Chi/Difficulty conversions, Proficiency Crises, Numerology Crits/Fumbles,
 * and Trump/Misfit Facet alignment (docs/rules/Test-Dice.md, Test-Card-Draw.md, Test-Value.md,
 * Success-and-Failure-Levels.md). Zero browser globals; runnable in Node, Workers, and T13Session.
 */

import T13Boons from './t13ne-boon.js';
import { getDifficultyModifiers } from './FacetRuleEffects.js';
import { isRuleEnabled } from './T13RuleSettings.js';
import { FACETS } from '../codex/CodexData.js';

export const SUIT_NAME_BY_ID = Object.freeze({
    0: 'Wildcard',
    1: 'Diamonds',
    2: 'Hearts',
    3: 'Clubs',
    4: 'Spades'
});

export const SUIT_ID_BY_NAME = Object.freeze({
    Wildcard: 0,
    wildcard: 0,
    '0': 0,
    Diamonds: 1,
    diamonds: 1,
    '♦': 1,
    '1': 1,
    Hearts: 2,
    hearts: 2,
    '♥': 2,
    '2': 2,
    Clubs: 3,
    clubs: 3,
    '♣': 3,
    '3': 3,
    Spades: 4,
    spades: 4,
    '♠': 4,
    '4': 4
});

// Canonical 24 Facets loaded centrally via CodexData
export const FACET_CATALOG = FACETS;

// Main Boon -> Die progression from src/t13ne/data/json/tests/dice.json
const MAIN_BOON_DICE = Object.freeze([
    { boon: 1, die: '1d2-1' },
    { boon: 3, die: '1d2' },
    { boon: 5, die: '1d3' },
    { boon: 7, die: '1d4' },
    { boon: 8, die: '1d5' },
    { boon: 10, die: '1d6' },
    { boon: 13, die: '1d5+1' },
    { boon: 14, die: '1d4+2' },
    { boon: 15, die: '1d8' },
    { boon: 16, die: '1d3+3' },
    { boon: 20, die: '1d10' },
    { boon: 24, die: '1d12' },
    { boon: 50, die: '1d20' },
    { boon: 655, die: '1d100' },
    { boon: 2526, die: '1d200' }
]);

export function getFacetMeta(identifier) {
    if (identifier == null) return null;
    if (typeof identifier === 'object') {
        if (identifier.FacetName) return getFacetMeta(identifier.FacetName);
        if (identifier.FacetIndex !== undefined) return getFacetMeta(identifier.FacetIndex);
    }
    if (typeof identifier === 'number' || /^\d+$/.test(String(identifier))) {
        const idx = Number(identifier);
        return FACET_CATALOG.find(f => f.FacetIndex === idx) || null;
    }
    const norm = String(identifier).trim().toLowerCase();
    return FACET_CATALOG.find(f => f.FacetName.toLowerCase() === norm) || null;
}

function normalizeFacetConfig(facetConfig) {
    if (!facetConfig || typeof facetConfig !== 'object') return null;
    const antiByIdx = new Map();
    const yangByIdx = new Map();

    if (Array.isArray(facetConfig.pairs)) {
        for (const pair of facetConfig.pairs) {
            const yangMeta = getFacetMeta(pair?.Yang ?? pair?.yang);
            const yinMeta = getFacetMeta(pair?.Yin ?? pair?.yin);
            if (!yangMeta || !yinMeta) continue;
            yangByIdx.set(yangMeta.FacetIndex, true);
            yangByIdx.set(yinMeta.FacetIndex, false);
            antiByIdx.set(yangMeta.FacetIndex, yinMeta.FacetIndex);
            antiByIdx.set(yinMeta.FacetIndex, yangMeta.FacetIndex);
        }
    }

    if (facetConfig.antiFacets && typeof facetConfig.antiFacets === 'object') {
        const entries = Object.entries(facetConfig.antiFacets);
        for (const [key, val] of entries) {
            const srcMeta = getFacetMeta(key);
            const dstMeta = getFacetMeta(val);
            if (!srcMeta || !dstMeta) continue;
            antiByIdx.set(srcMeta.FacetIndex, dstMeta.FacetIndex);
            const hasExplicitReciprocal = entries.some(([k2]) => {
                const m2 = getFacetMeta(k2);
                return m2 && m2.FacetIndex === dstMeta.FacetIndex;
            });
            if (!hasExplicitReciprocal) {
                antiByIdx.set(dstMeta.FacetIndex, srcMeta.FacetIndex);
            }
        }
    }

    if (facetConfig.polarities && typeof facetConfig.polarities === 'object') {
        for (const [key, val] of Object.entries(facetConfig.polarities)) {
            const meta = getFacetMeta(key);
            if (!meta) continue;
            if (typeof val === 'boolean') {
                yangByIdx.set(meta.FacetIndex, val);
            } else if (typeof val === 'string') {
                const norm = val.trim().toLowerCase();
                if (norm === 'yang') yangByIdx.set(meta.FacetIndex, true);
                else if (norm === 'yin') yangByIdx.set(meta.FacetIndex, false);
            }
        }
    }

    return { antiByIdx, yangByIdx };
}

export function resolveFacetRelations(identifier, facetConfig = null) {
    const meta = getFacetMeta(identifier);
    if (!meta) return null;
    const overrides = normalizeFacetConfig(facetConfig);
    if (!overrides) return meta;
    const idx = meta.FacetIndex;
    const AntiFacet = overrides.antiByIdx.has(idx) ? overrides.antiByIdx.get(idx) : meta.AntiFacet;
    const Yang = overrides.yangByIdx.has(idx) ? overrides.yangByIdx.get(idx) : meta.Yang;
    if (AntiFacet === meta.AntiFacet && Yang === meta.Yang) return meta;
    return { ...meta, AntiFacet, Yang };
}

export function suitColor(suitIdOrName) {
    const id = typeof suitIdOrName === 'number'
        ? suitIdOrName
        : (SUIT_ID_BY_NAME[String(suitIdOrName)] ?? 0);
    if (id === 1 || id === 2) return 'red';
    if (id === 3 || id === 4) return 'black';
    return 'wild';
}

export function defaultDiceForBoon(boon = 13) {
    const n = Number(boon);
    if (!Number.isFinite(n) || n <= 1) return '1d2-1';
    let best = MAIN_BOON_DICE[0].die;
    for (const entry of MAIN_BOON_DICE) {
        if (entry.boon === n) return entry.die;
        if (entry.boon < n) best = entry.die;
    }
    return best;
}

const CARD_SUIT_GLYPH_MAP = Object.freeze({
    '♠': { suit: 'Spades', suitId: 4 },
    '♥': { suit: 'Hearts', suitId: 2 },
    '♦': { suit: 'Diamonds', suitId: 1 },
    '♣': { suit: 'Clubs', suitId: 3 }
});

const CARD_RANK_VALUE_MAP = Object.freeze({
    A: 14, J: 11, Q: 12, K: 13
});

export function parseFacetCardSpec(rawSpec) {
    if (!rawSpec) return null;
    const cleaned = String(rawSpec)
        .replace(/<[^>]+>/g, '')
        .replace(/&spades;|♠/gi, '♠')
        .replace(/&hearts;|♥/gi, '♥')
        .replace(/&diams;|♦/gi, '♦')
        .replace(/&clubs;|♣/gi, '♣')
        .trim();
    const match = cleaned.match(/^(.*?)\s*\b(10|[2-9]|[JQKA])\s*([♠♥♦♣])$/i);
    if (!match) {
        return { name: cleaned, rank: null, value: null, suit: null, suitId: null, cardLabel: cleaned };
    }
    const name = match[1].trim();
    const rank = match[2].toUpperCase();
    const glyph = match[3];
    const suitInfo = CARD_SUIT_GLYPH_MAP[glyph] || { suit: null, suitId: null };
    const value = CARD_RANK_VALUE_MAP[rank] ?? Number(rank);
    return {
        name,
        rank,
        value,
        suit: suitInfo.suit,
        suitId: suitInfo.suitId,
        cardLabel: `${rank}${glyph}`
    };
}

export function getFacetCriticalFumble(identifier) {
    const meta = getFacetMeta(identifier);
    if (!meta) return null;
    const critSpec = parseFacetCardSpec(meta.Critical);
    const fumbleSpec = parseFacetCardSpec(meta.Fumble);
    return {
        facet: meta.FacetName,
        facetIndex: meta.FacetIndex,
        critical: {
            ...(critSpec || {}),
            raw: meta.Critical || '',
            text: meta.Critical_Text || ''
        },
        fumble: {
            ...(fumbleSpec || {}),
            raw: meta.Fumble || '',
            text: meta.Fumble_Text || ''
        }
    };
}

export function doesCardMatchFacetSpec(card, spec) {
    if (!card || !spec || !spec.suit || spec.value == null) return false;
    const cardSuitId = card.suitId !== undefined
        ? Number(card.suitId)
        : (SUIT_ID_BY_NAME[String(card.suit ?? card.Suit ?? '')] ?? null);
    if (!cardSuitId || cardSuitId !== spec.suitId) return false;

    const rawPips = card.pips ?? card.Pips ?? card.value ?? card.Value;
    const rawRank = card.rank ?? card.Rank ?? card.Card ?? null;
    let cardValue = Number(rawPips);
    if (!Number.isFinite(cardValue) && rawRank) {
        const up = String(rawRank).trim().toUpperCase();
        cardValue = CARD_RANK_VALUE_MAP[up] ?? Number(up);
    }
    if (spec.rank === 'A' && (cardValue === 1 || cardValue === 14)) return true;
    return Number.isFinite(cardValue) && cardValue === spec.value;
}

export function resolveActiveFacetForTest({ facet = 'Awe', annex = null } = {}) {
    if (annex && typeof annex === 'object') {
        if (annex.channelFacet) return getFacetMeta(annex.channelFacet)?.FacetName || annex.channelFacet;
        if (annex.ChannelFacet) return getFacetMeta(annex.ChannelFacet)?.FacetName || annex.ChannelFacet;
        const profs = Array.isArray(annex.proficiencies) ? annex.proficiencies
            : (Array.isArray(annex.Profs) ? annex.Profs : []);
        const channelProf = profs.find(p =>
            p?.role === 'channel' ||
            p?.knot === 32 ||
            (typeof p?.knot === 'number' && (p.knot & 32) !== 0) ||
            p?.ProfInAnnex === 1
        );
        const channelFacetCandidate = channelProf?.facet || channelProf?.Facet || channelProf?.tags?.facets?.[0] || channelProf?.Tags?.Facets?.[0];
        if (channelFacetCandidate) {
            return getFacetMeta(channelFacetCandidate)?.FacetName || channelFacetCandidate;
        }
        const rootFacetCandidate = annex.rootFacet || annex.RootFacet || annex.facet || annex.tags?.facets?.[0];
        if (rootFacetCandidate) {
            return getFacetMeta(rootFacetCandidate)?.FacetName || rootFacetCandidate;
        }
    }
    return getFacetMeta(facet)?.FacetName || facet;
}

function getAnnexTangleAndNimbedInfo(annex) {
    if (!annex || typeof annex !== 'object') {
        return { tangleFacet: null, nimbedFacets: [] };
    }
    const tangleFacet = annex.tangleFacet || annex.tangle || null;
    const nimbedFacets = Array.isArray(annex.nimbedFacets) ? [...annex.nimbedFacets] : [];
    const profs = Array.isArray(annex.proficiencies) ? annex.proficiencies
        : (Array.isArray(annex.Profs) ? annex.Profs : []);
    let resolvedTangle = tangleFacet;
    for (const p of profs) {
        const pf = p?.facet || p?.Facet || p?.tags?.facets?.[0] || p?.Tags?.Facets?.[0] || null;
        if (!pf) continue;
        const fName = getFacetMeta(pf)?.FacetName || pf;
        const role = typeof p?.role === 'string' ? p.role.toLowerCase() : '';
        const knot = typeof p?.knot === 'number' ? p.knot : 0;
        if (role === 'tangle' || (knot & 1024) !== 0 || p?.Tangle === 1 || p?.Tangle === true || p?.ProfInAnnex === 2) {
            if (!resolvedTangle) resolvedTangle = fName;
        }
        if (role === 'nimbed' || (!role && ((knot & 4096) !== 0 || p?.ProfInAnnex === 4))) {
            nimbedFacets.push(fName);
        }
    }
    return {
        tangleFacet: resolvedTangle ? (getFacetMeta(resolvedTangle)?.FacetName || resolvedTangle) : null,
        nimbedFacets
    };
}

export function hasEndingDoubles(score) {
    const abs = Math.abs(Math.trunc(Number(score) || 0));
    if (abs < 11) return false;
    return Math.floor(abs / 10) % 10 === abs % 10;
}

export function rollDiceSpec(diceStr, rngInt) {
    if (!diceStr || typeof rngInt !== 'function') {
        return { score: 0, rolls: [], sides: 0, mod: 0, str: String(diceStr || '0') };
    }
    const match = String(diceStr).trim().match(/^(\d+)d(\d+)(?:([+-])(\d+))?$/i);
    if (!match) return { score: 0, rolls: [], sides: 0, mod: 0, str: String(diceStr) };

    const count = parseInt(match[1], 10);
    const sides = parseInt(match[2], 10);
    const op = match[3] || '+';
    const mod = match[4] ? parseInt(match[4], 10) : 0;

    const rolls = [];
    let sum = 0;
    for (let i = 0; i < count; i++) {
        const rolled = rngInt(1, sides);
        rolls.push(rolled);
        sum += rolled;
    }
    const score = op === '-' ? sum - mod : sum + mod;
    return { score, rolls, sides, mod: op === '-' ? -mod : mod, str: String(diceStr) };
}

export function numerologyCrunch(value) {
    let n = Math.abs(Math.trunc(Number(value) || 0));
    if (n === 0) return 0;
    while (n > 13) {
        let s = 0;
        for (const ch of String(n)) s += Number(ch);
        n = s;
    }
    return n;
}

export function getBoonFromValue(value) {
    if (!Number.isFinite(value) || value <= 0) return 0;
    let boon = 0;
    while (T13Boons.getBoonValue(boon + 1) <= value) {
        boon++;
        if (boon > 200) break;
    }
    return boon;
}

/**
 * Resolves a T13 Value Test per Test-Value.md, supporting cooperative helpers,
 * probabilistic d100 (strict '<' against floor(aval / (aval + bval) * 100)),
 * and cross-suit/Yin-Yang/doubles/multiples/Gematria Failure Levels.
 */
export function resolveCooperativeValueTest(params = {}) {
    const {
        actorBoon = 0,
        targetBoon = 0,
        targetDifficulty = null,
        helpers = [],
        mode = 'adhoc',
        rollD100 = null,
        actorSuit = null,
        targetSuit = null,
        opposedFacet = null,
        geometry = null
    } = params;

    const effectiveTargetBoon = targetDifficulty !== null && targetDifficulty !== undefined
        ? getBoonFromValue(Number(targetDifficulty))
        : targetBoon;

    const pooledActorEntries = [actorBoon, ...(Array.isArray(helpers) ? helpers : [])];
    const finalActorBoon = T13Boons.combineCooperativeValues(pooledActorEntries, { mode });

    const aval = T13Boons.getBoonValue(finalActorBoon);
    const bval = T13Boons.getBoonValue(effectiveTargetBoon);
    const total = aval + bval;
    const winProb = total > 0 ? (aval / total) : 0.5;
    const requiredPercent = total > 0 ? Math.max(1, Math.min(99, Math.round(winProb * 100))) : 50;

    let success = false;
    let isTie = false;
    let roll = null;
    let successLevels = 0;
    let failureLevels = 0;

    if (typeof rollD100 === 'number') {
        roll = rollD100;
        success = roll < requiredPercent;

        if (hasEndingDoubles(roll)) {
            if (success) successLevels += 1;
            else failureLevels += 1;
        }
        if (success && requiredPercent > 0) {
            for (const mult of [2, 3, 4]) {
                if (Math.floor(requiredPercent / mult) >= 1 && roll <= Math.floor(requiredPercent / mult)) {
                    successLevels += 1;
                }
            }
        } else if (!success && requiredPercent > 0) {
            let mult = 2;
            while (roll >= requiredPercent * mult && requiredPercent * mult <= 100) {
                failureLevels += 1;
                mult++;
            }
        }
        if (geometry) {
            const crunch = numerologyCrunch(roll);
            const charGeo = geometry?.Geo?.Number ?? geometry?.Geo?.Geometry ?? geometry?.geometryNumber ?? null;
            if (charGeo && charGeo === crunch) {
                successLevels += 1;
            }
        }
    } else if (aval === bval) {
        isTie = true;
        success = false;
    } else {
        success = aval > bval;
    }

    if (actorSuit && targetSuit && !opposedFacet) {
        const c1 = suitColor(actorSuit);
        const c2 = suitColor(targetSuit);
        if (c1 !== c2) failureLevels += 1;
        const isYinYang = (s) => (s === 'Hearts' || s === 'Spades' || s === 2 || s === 4);
        if (isYinYang(actorSuit) === isYinYang(targetSuit)) failureLevels += 1;
    }

    return {
        success,
        isTie,
        finalActorBoon,
        aval,
        bval,
        winProb,
        requiredPercent,
        roll,
        successLevel: successLevels,
        successLevels,
        failureLevel: failureLevels,
        failureLevels
    };
}

export function calculateChi(score, potency = 'Intrepid') {
    const s = Number(score) || 0;
    switch (String(potency || 'Intrepid').toLowerCase()) {
        case 'banal':
            return getBoonFromValue(s);
        case 'bold':
            return s;
        case 'monstrous':
            return Number(T13Boons.getBoonValue(s));
        case 'twisted':
            return Number(T13Boons.getBoonValue(T13Boons.getBoonValue(s)));
        case 'intrepid':
        default:
            return Math.floor(s / 2);
    }
}

export const PROFICIENCY_DIE_LADDER = Object.freeze([4, 6, 8, 10, 12]);

export function getProficiencyDieSides({
    characterType = 'Mortal Adult',
    age = null,
    craftGlow = 0,
    proficiencyDieSides = null
} = {}) {
    if (proficiencyDieSides != null && Number.isFinite(Number(proficiencyDieSides))) {
        return Math.max(4, Math.trunc(Number(proficiencyDieSides)));
    }
    let baseIdx = 1; // Mortal Adult -> d6
    const typeStr = String(characterType || '').toLowerCase();
    if (typeStr.includes('child') || (age !== null && age !== undefined && Number(age) < 18)) {
        baseIdx = 0; // Child -> d4
    } else if (typeStr.includes('immortal')) {
        baseIdx = 2; // Immortal Beings -> d8
    }
    const glowSteps = Math.max(0, Math.trunc(Number(craftGlow) || 0));
    const finalIdx = Math.min(PROFICIENCY_DIE_LADDER.length - 1, baseIdx + glowSteps);
    return PROFICIENCY_DIE_LADDER[finalIdx];
}

export const EXTRA_DICE_COST_TABLE = Object.freeze({
    facet: { sway: 2, chi: 1, yarn: 1 },
    skill: { sway: 4, chi: 2, yarn: 1 },
    talent: { sway: 10, chi: 5, yarn: 2 },
    power: { sway: 14, chi: 7, yarn: 2 },
    trophy: { sway: 16, chi: 8, yarn: 3 },
    'super-annex': { sway: 24, chi: 12, yarn: 4 },
    monolith: { sway: 24, chi: 12, yarn: 4 },
    location: { sway: 24, chi: 12, yarn: 4 },
    'real estate': { sway: 32, chi: 16, yarn: 5 },
    pact: { sway: 32, chi: 16, yarn: 5 },
    artefact: { sway: 42, chi: 21, yarn: 6 },
    province: { sway: 42, chi: 21, yarn: 6 }
});

export function getExtraDiceCost(sourceType = 'Facet') {
    const key = String(sourceType || 'Facet').trim().toLowerCase();
    return EXTRA_DICE_COST_TABLE[key] || EXTRA_DICE_COST_TABLE.facet;
}

export function scaleDifficultyForPotency(baseDifficulty = 0, potency = 'Intrepid') {
    const d = Number(baseDifficulty) || 0;
    switch (String(potency || 'Intrepid').toLowerCase()) {
        case 'banal':
            return T13Boons.getBoonValue(d);
        case 'intrepid':
            return d * 2;
        case 'bold':
            return d;
        case 'monstrous':
            return Math.max(1, Number(T13Boons.getBoonReduced(d)) || 0);
        case 'twisted': {
            const once = Number(T13Boons.getBoonReduced(d)) || 0;
            return Math.max(1, Number(T13Boons.getBoonReduced(once)) || 0);
        }
        default:
            return d * 2;
    }
}

/**
 * Evaluates Trump vs Misfit Facet alignment per docs/rules/Success-and-Failure-Levels.md.
 * - Exact Trump match: +5 Score (Dice Test), +2 Pips (Card Test), +1 Success Level.
 * - Anti-Facet: +3 Failure Levels.
 * - Other Facets: +1 Failure Level if Suit color differs (Red vs Black);
 *   +1 Failure Level if Tao polarity differs (Yin vs Yang), unless same suit and ignoreYinYangOnSameSuit.
 */
export function evaluateFacetAlignment(chosenFacet, trumpFacet, { ignoreYinYangOnSameSuit = false, facetConfig = null } = {}) {
    const chosen = resolveFacetRelations(chosenFacet, facetConfig);
    const trump = resolveFacetRelations(trumpFacet, facetConfig);

    if (!chosen || !trump) {
        return {
            isTrump: false,
            isAntiFacet: false,
            scoreBonus: 0,
            cardPipBonus: 0,
            successLevels: 0,
            failureLevels: 0,
            reasons: []
        };
    }

    if (chosen.FacetIndex === trump.FacetIndex) {
        return {
            isTrump: true,
            isAntiFacet: false,
            scoreBonus: 5,
            cardPipBonus: 2,
            successLevels: 1,
            failureLevels: 0,
            reasons: [`Trump Facet ${trump.FacetName} (+5 Score, +1 SL)`]
        };
    }

    if (chosen.FacetIndex === trump.AntiFacet) {
        return {
            isTrump: false,
            isAntiFacet: true,
            scoreBonus: 0,
            cardPipBonus: 0,
            successLevels: 0,
            failureLevels: 3,
            reasons: [`Anti-Facet ${chosen.FacetName} vs ${trump.FacetName} (+3 Failure Levels)`]
        };
    }

    let failureLevels = 0;
    const reasons = [];
    const sameSuit = chosen.Suit === trump.Suit;

    if (suitColor(chosen.Suit) !== suitColor(trump.Suit)) {
        failureLevels += 1;
        reasons.push(`Misfit Suit Colour (${chosen.FacetName} vs ${trump.FacetName}, +1 FL)`);
    }
    if (chosen.Yang !== trump.Yang && !(sameSuit && ignoreYinYangOnSameSuit)) {
        failureLevels += 1;
        reasons.push(`Misfit Tao Yin/Yang (${chosen.FacetName} vs ${trump.FacetName}, +1 FL)`);
    }

    return {
        isTrump: false,
        isAntiFacet: false,
        scoreBonus: 0,
        cardPipBonus: 0,
        successLevels: 0,
        failureLevels,
        reasons
    };
}

/**
 * Resolves a rulebook-backed Dice Test (Single Roll or Pools).
 */
export function resolveDiceTest(params = {}) {
    const {
        facet = 'Awe',
        trumpFacet = null,
        boon = 13,
        mainDieStr = null,
        proficiencies = 1,
        characterType = 'Mortal Adult',
        age = null,
        craftGlow = 0,
        proficiencyDieSides = null,
        freeAnnexSlots = 1,
        crisisCardCount = 0,
        descendantBoon = null,
        descendantDieStr = null,
        strainDice = [],
        extraDice = [],
        difficulty = 0,
        potency = 'Intrepid',
        pool = false,
        difficultyEffects = undefined,
        geometry = null,
        scoreBonus = 0,
        annex = null,
        ruleSettings = null,
        facetConfig = undefined,
        rngInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1))
    } = params;

    const effectiveFacetConfig = facetConfig ?? ruleSettings?.facetConfig ?? null;
    const activeFacet = resolveActiveFacetForTest({ facet, annex });
    const usePool = Boolean(pool) && isRuleEnabled(ruleSettings, 'dicePoolMode');
    let targetDifficulty = usePool ? difficulty : scaleDifficultyForPotency(difficulty, potency);
    const difficultyModifiers = difficultyEffects === undefined ? null : getDifficultyModifiers(difficultyEffects);
    if (difficultyModifiers) targetDifficulty += difficultyModifiers.score;

    const alignment = isRuleEnabled(ruleSettings, 'cardSuitAlignment')
        ? evaluateFacetAlignment(activeFacet, trumpFacet, { facetConfig: effectiveFacetConfig })
        : evaluateFacetAlignment(activeFacet, null, { facetConfig: effectiveFacetConfig });
    const resolvedMainStr = mainDieStr || defaultDiceForBoon(boon);
    const mainRoll = rollDiceSpec(resolvedMainStr, rngInt);
    let mainDieScore = mainRoll.score;

    const diceResults = [{ type: 'Main', str: resolvedMainStr, rolls: mainRoll.rolls, sides: mainRoll.sides, score: mainDieScore }];
    const details = [...alignment.reasons, `Main Die (${resolvedMainStr}): ${mainDieScore}`];

    const profCount = Array.isArray(proficiencies)
        ? proficiencies.reduce((sum, p) => {
            if (p && typeof p === 'object') {
                if (p.applicable === false) return sum;
                return sum + (p.doubleApplicable || p.double ? 2 : (Number(p.weight) || 1));
            }
            return sum + 1;
        }, 0)
        : Math.max(0, Math.trunc(Number(proficiencies) || 0));
    const profSides = getProficiencyDieSides({ characterType, age, craftGlow, proficiencyDieSides });
    let profScore = 0;
    let profDiceCount = 0;
    let crisis = false;

    if (profCount === 0) {
        mainDieScore = Math.floor(mainDieScore / 2);
        diceResults[0].score = mainDieScore;
        details.push('No Proficiencies (0): Main Score Halved');
    } else if (profCount >= 2) {
        profDiceCount = profCount === 2 ? 1 : profCount === 3 ? 2 : 3;
        const profRolls = [];
        let ones = 0;
        let maxes = 0;
        for (let i = 0; i < profDiceCount; i++) {
            const r = rngInt(1, profSides);
            profRolls.push(r);
            profScore += r;
            if (r === 1) ones++;
            if (r === profSides) maxes++;
        }
        if (isRuleEnabled(ruleSettings, 'diceProficiencyCrisis')) {
            if (ones === profDiceCount) crisis = 'Snake Eyes';
            else if (maxes === profDiceCount) crisis = 'Boxcars';
        }
        diceResults.push({ type: 'Proficiency', str: `${profDiceCount}d${profSides}`, rolls: profRolls, sides: profSides, score: profScore });
        details.push(`Proficiency Dice (${profDiceCount}d${profSides}): ${profScore} [${profRolls.join(', ')}]`);
    }

    let descScore = 0;
    if (descendantDieStr || descendantBoon != null) {
        const dStr = descendantDieStr || defaultDiceForBoon(descendantBoon);
        const dRoll = rollDiceSpec(dStr, rngInt);
        descScore = dRoll.score;
        diceResults.push({ type: 'Descendant', str: dStr, rolls: dRoll.rolls, sides: dRoll.sides, score: descScore });
        details.push(`Descendant Die (${dStr}): ${descScore}`);
    }

    let strainTotal = 0;
    for (const s of strainDice) {
        const sStr = s.dieStr || defaultDiceForBoon(s.boon ?? boon);
        const sRoll = rollDiceSpec(sStr, rngInt);
        strainTotal += sRoll.score;
        diceResults.push({ type: 'Strain', str: sStr, rolls: sRoll.rolls, sides: sRoll.sides, score: sRoll.score });
        details.push(`Strain Die (${sStr}): ${sRoll.score}`);
    }

    let extraTotal = 0;
    for (const e of extraDice) {
        const eStr = e.dieStr || defaultDiceForBoon(e.boon ?? boon);
        const eRoll = rollDiceSpec(eStr, rngInt);
        extraTotal += eRoll.score;
        diceResults.push({ type: 'Extra', str: eStr, rolls: eRoll.rolls, sides: eRoll.sides, score: eRoll.score });
        details.push(`Extra Die (${eStr}): ${eRoll.score}`);
    }

    let success = false;
    let successLevels = alignment.successLevels;
    let failureLevels = alignment.failureLevels;
    let resultType = '';
    let baseLevel = 1;
    let totalScore = mainDieScore + profScore + descScore + strainTotal + extraTotal + alignment.scoreBonus + scoreBonus;

    if (usePool) {
        let passes = 0;
        let fails = 0;
        const mainPoolScore = mainDieScore + alignment.scoreBonus + scoreBonus;
        if (mainPoolScore >= targetDifficulty) passes++; else fails++;
        if (profCount >= 2) {
            if (profScore >= targetDifficulty) passes++; else fails++;
        }
        if (descendantDieStr || descendantBoon != null) {
            if (descScore >= targetDifficulty) passes++; else fails++;
        }
        for (const r of diceResults) {
            if (r.type === 'Strain' || r.type === 'Extra') {
                if (r.score >= targetDifficulty) passes++; else fails++;
            }
        }
        if (passes > 0) {
            success = true;
            baseLevel = Math.max(1, passes);
            successLevels += passes;
            if (fails > 0) {
                failureLevels += fails;
            }
            if (fails > 0 && passes === fails) {
                resultType = 'Borderline/Stalemate';
            } else {
                resultType = passes >= 3 ? 'Superior Success' : passes === 2 ? 'Complete Success' : 'Moderate Success';
            }
        } else {
            success = false;
            baseLevel = Math.max(1, fails);
            failureLevels += fails;
            resultType = fails >= 3 ? 'Serious Failure' : fails === 2 ? 'Complete Failure' : 'Moderate Failure';
        }
        totalScore = Math.max(mainPoolScore, ...diceResults.map(r => r.score));
    } else {
        if (totalScore >= targetDifficulty) {
            success = true;
            if (targetDifficulty > 0 && totalScore >= targetDifficulty * 3) {
                baseLevel = 3;
                resultType = 'Superior Success';
            } else if (targetDifficulty > 0 && totalScore >= targetDifficulty * 2) {
                baseLevel = 2;
                resultType = 'Complete Success';
            } else if (totalScore === targetDifficulty && isRuleEnabled(ruleSettings, 'diceBorderline')) {
                baseLevel = 1;
                resultType = 'Borderline/Stalemate';
                failureLevels += 1;
            } else {
                baseLevel = 1;
                resultType = 'Moderate Success';
            }
            successLevels += baseLevel;
        } else {
            success = false;
            if (totalScore < 0) {
                baseLevel = 3;
                resultType = 'Serious Failure';
            } else if (targetDifficulty > 0 && totalScore < targetDifficulty / 2) {
                baseLevel = 2;
                resultType = 'Complete Failure';
            } else {
                baseLevel = 1;
                resultType = 'Moderate Failure';
            }
            failureLevels += baseLevel;
        }
    }

    // Ending Doubles (11, 22, 33, ..., 133): +1 SL on Pass or +1 FL on Fail (both Single & Pool)
    if (isRuleEnabled(ruleSettings, 'diceDoubles') && hasEndingDoubles(totalScore)) {
        if (success) successLevels++;
        else failureLevels++;
        details.push(`Doubles (${totalScore}): +1 ${success ? 'Success' : 'Failure'} Level`);
    }

    const facetSpec = getFacetCriticalFumble(activeFacet);
    let critical = null;
    let fumble = null;
    const numerology = { sum: null, geometryMatch: false, perfectMatch: false, nemesisMatch: false };

    // Numerology checks against Character Geometry (bonus SL), Perfect (Critical), and Nemesis (Fumble + FL)
    if (geometry) {
        const sum = numerologyCrunch(totalScore);
        numerology.sum = sum;
        const charGeo = geometry?.Geo?.Number ?? geometry?.Geo?.Geometry ?? geometry?.geometryNumber ?? null;
        if (charGeo != null && charGeo === sum && isRuleEnabled(ruleSettings, 'numerologyGeometry')) {
            numerology.geometryMatch = true;
            successLevels++;
            details.push(`Numerology Geometry Match (${sum}): +1 Success Level`);
        }
        if (geometry.GeoHarmonics?.Perfect === sum && isRuleEnabled(ruleSettings, 'numerologyCriticals')) {
            numerology.perfectMatch = true;
            successLevels++;
            critical = {
                triggered: true,
                source: 'numerology-perfect',
                facet: facetSpec?.facet || activeFacet,
                name: facetSpec?.critical?.name || 'Critical',
                rank: facetSpec?.critical?.rank || null,
                suit: facetSpec?.critical?.suit || null,
                cardLabel: facetSpec?.critical?.cardLabel || null,
                text: facetSpec?.critical?.text || ''
            };
            details.push(`Numerology Perfect Harmony Critical (${sum}): ${critical.facet} — ${critical.name} (+1 Success Level)`);
        } else if (geometry.GeoHarmonics?.Nemesis === sum && isRuleEnabled(ruleSettings, 'numerologyFumbles')) {
            numerology.nemesisMatch = true;
            failureLevels++;
            fumble = {
                triggered: true,
                source: 'numerology-nemesis',
                facet: facetSpec?.facet || activeFacet,
                name: facetSpec?.fumble?.name || 'Fumble',
                rank: facetSpec?.fumble?.rank || null,
                suit: facetSpec?.fumble?.suit || null,
                cardLabel: facetSpec?.fumble?.cardLabel || null,
                text: facetSpec?.fumble?.text || ''
            };
            details.push(`Numerology Nemesis Fumble (${sum}): ${fumble.facet} — ${fumble.name} (+1 Failure Level)`);
        }
    }

    // Proficiency Crisis rules (docs/rules/Test-Dice.md) - shared across Single Roll and Pool
    let crisisEffects = null;
    if (crisis && isRuleEnabled(ruleSettings, 'diceProficiencyCrisis')) {
        details.push(`Proficiency Crisis: ${crisis}`);
        if (success) {
            if (crisis === 'Snake Eyes') {
                resultType = 'Borderline/Stalemate';
            } else if (crisis === 'Boxcars') {
                failureLevels += baseLevel || 1;
                details.push(`Reversal of Success (+${baseLevel || 1} Failure Level)`);
            }
        } else {
            if (crisis === 'Snake Eyes') {
                successLevels += baseLevel || 1;
                details.push(`Reversal of Success (+${baseLevel || 1} Success Level)`);
            } else if (crisis === 'Boxcars') {
                resultType = 'Borderline/Stalemate';
            }
        }
        const totalCrisisUnits = profDiceCount + Math.max(0, Math.trunc(Number(crisisCardCount) || 0));
        const slots = Math.max(0, Math.trunc(Number(freeAnnexSlots) || 0));
        crisisEffects = {
            redeal: {
                triggered: true,
                keepCards: 1,
                ordealPoolsAffected: false
            },
            autosaveChronolith: {
                triggered: true,
                type: 'Save',
                chiPerUnit: 4,
                units: totalCrisisUnits,
                chiStored: totalCrisisUnits * 4
            },
            annexing: {
                triggered: true,
                canCombineProficiencies: true,
                freeAnnexSlots: slots,
                fallbackDescendant: slots === 0
                    ? { allowed: true, nonPhysicalOnly: true, halfPrice: true }
                    : null
            }
        };
        details.push(`Crisis Redeal (keep 1 card), 4-Chi Autosave Chronolith (${crisisEffects.autosaveChronolith.chiStored} Chi), and Crisis Annexing`);
    }

    // Annex Critical/Fumble hooks (Annexes.md: Key Nimbed Sharp -> max roll crit; Gossamer Tangle -> 1 fumble)
    if (annex && isRuleEnabled(ruleSettings, 'annexCritFumbleHooks')) {
        const { tangleFacet, nimbedFacets } = getAnnexTangleAndNimbedInfo(annex);
        if (nimbedFacets.includes('Key') && diceResults.some(d => d.sides > 0 && d.rolls?.some(r => r === d.sides))) {
            if (!critical) {
                critical = {
                    triggered: true,
                    source: 'annex-key-nimbed',
                    facet: facetSpec?.facet || activeFacet,
                    name: facetSpec?.critical?.name || 'Critical',
                    rank: facetSpec?.critical?.rank || null,
                    suit: facetSpec?.critical?.suit || null,
                    cardLabel: facetSpec?.critical?.cardLabel || null,
                    text: facetSpec?.critical?.text || ''
                };
            }
            details.push(`Key Nimbed (Sharp) Max Roll Critical: ${critical.facet} — ${critical.name}`);
        }
        if (tangleFacet === 'Gossamer' && diceResults.some(d => d.rolls?.some(r => r === 1))) {
            if (!fumble) {
                fumble = {
                    triggered: true,
                    source: 'annex-gossamer-tangle',
                    facet: facetSpec?.facet || activeFacet,
                    name: facetSpec?.fumble?.name || 'Fumble',
                    rank: facetSpec?.fumble?.rank || null,
                    suit: facetSpec?.fumble?.suit || null,
                    cardLabel: facetSpec?.fumble?.cardLabel || null,
                    text: facetSpec?.fumble?.text || ''
                };
            }
            details.push(`Gossamer Tangle Natural-1 Fumble: ${fumble.facet} — ${fumble.name}`);
        }
        if (tangleFacet === 'Phoenix' && (critical?.triggered || fumble?.triggered)) {
            details.push('Phoenix Tangle: Critical/Fumble imbalance risk (loss of control unless balanced).');
        }
    }

    return {
        type: 'Dice',
        facet: getFacetMeta(facet)?.FacetName || facet,
        activeFacet,
        isPool: usePool,
        potency,
        score: totalScore,
        targetDifficulty,
        chi: isRuleEnabled(ruleSettings, 'swayEconomy') ? calculateChi(totalScore, potency) : 0,
        success,
        successLevels,
        failureLevels,
        resultType,
        crisis,
        crisisEffects,
        critical,
        fumble,
        numerology,
        alignment,
        details,
        diceResults,
        ...(difficultyModifiers ? { difficultyModifiers } : {})
    };
}

/**
 * Resolves a Card Draw Test per docs/rules/Test-Card-Draw.md.
 */
export function resolveCardDrawTest(params = {}) {
    const {
        facet = 'Awe',
        trumpFacet = null,
        boon = 13,
        card,
        difficulty = 10,
        proficiencies = [],
        chiSpend = 0,
        stressGain = 0,
        strainGain = 0,
        shockGain = 0,
        maxStress = Infinity,
        maxStrain = Infinity,
        annex = null,
        ruleSettings = null,
        facetConfig = undefined
    } = params;

    if (!card) {
        return { error: 'No card provided for Card Draw Test.' };
    }

    const effectiveFacetConfig = facetConfig ?? ruleSettings?.facetConfig ?? null;
    const baseFacetName = resolveActiveFacetForTest({ facet, annex });
    const baseFacetMeta = resolveFacetRelations(baseFacetName, effectiveFacetConfig);
    const activeFacet = resolveFacetRelations(trumpFacet, effectiveFacetConfig) || baseFacetMeta;
    const cardSuitId = SUIT_ID_BY_NAME[String(card.suit ?? card.Suit ?? '')] ?? 0;
    const pips = parseInt(card.pips ?? card.Pips ?? 0, 10) || 0;
    const facetDraw = T13Boons.getBoonDraw(boon);

    let total = pips + facetDraw;
    let successLevels = 0;
    let failureLevels = 0;
    const details = [`Drawn ${card.name || card.Card || 'Card'} (${pips} Pips)`, `Facet Draw (+${facetDraw})`];

    if (activeFacet && isRuleEnabled(ruleSettings, 'cardSuitAlignment')) {
        const antiMeta = resolveFacetRelations(activeFacet.AntiFacet, effectiveFacetConfig);
        if (cardSuitId === 0 || cardSuitId === activeFacet.Suit) {
            total += 2;
            details.push(`Trump Suit ${SUIT_NAME_BY_ID[activeFacet.Suit]} (+2 Pips)`);
        }
        if (antiMeta && cardSuitId === antiMeta.Suit && cardSuitId !== 0) {
            failureLevels += 1;
            details.push(`Opposed Suit (${antiMeta.FacetName}, +1 Failure Level)`);
        } else if (cardSuitId !== 0 && suitColor(cardSuitId) !== suitColor(activeFacet.Suit)) {
            failureLevels += 1;
            details.push('Opposite Colour Suit (+1 Failure Level)');
        }
    }

    // Applicable Proficiencies by Suit (+5 Suited, +2 same-colour Unsuited, +1 other)
    if (Array.isArray(proficiencies)) {
        for (const prof of proficiencies) {
            const pFacet = getFacetMeta(prof?.facet ?? prof?.tags?.facets?.[0] ?? null);
            const pSuit = prof?.suit !== undefined ? (SUIT_ID_BY_NAME[String(prof.suit)] ?? 0) : (pFacet?.Suit ?? 0);
            if (pSuit && cardSuitId && pSuit === cardSuitId) {
                total += 5;
                details.push(`Suited Proficiency (+5)`);
            } else if (pSuit && cardSuitId && suitColor(pSuit) === suitColor(cardSuitId)) {
                total += 2;
                details.push(`Same-Colour Unsuited Proficiency (+2)`);
            } else {
                total += 1;
                details.push(`Unsuited Proficiency (+1)`);
            }
        }
    }

    const effectiveChi = Math.max(0, Number(chiSpend) || 0);
    const effectiveStress = Math.min(Math.max(0, Number(stressGain) || 0), Math.max(0, Number(maxStress)));
    const effectiveStrain = Math.min(Math.max(0, Number(strainGain) || 0), Math.max(0, Number(maxStrain)));
    const effectiveShock = Math.min(1, Math.max(0, Number(shockGain) || 0));

    if (effectiveChi > 0) {
        total += effectiveChi;
        details.push(`Chi Spend (+${effectiveChi})`);
    }
    if (effectiveStress > 0) {
        total += effectiveStress;
        details.push(`Stress Gained (+${effectiveStress})`);
    }
    if (effectiveStrain > 0) {
        total += effectiveStrain * 2;
        details.push(`Strain Gained (+${effectiveStrain * 2})`);
    }
    if (effectiveShock > 0) {
        total += effectiveShock * 5;
        details.push(`Shock Gained (+${effectiveShock * 5})`);
    }

    // Card Draw Tests do NOT produce Borderline/Stalemate: total >= difficulty is a clean Pass.
    const passed = total >= difficulty;
    if (passed) {
        successLevels += 1;
        if (difficulty > 0 && total >= difficulty * 2) successLevels += 1;
    } else {
        failureLevels += 1;
        if (difficulty > 0 && total < difficulty / 2) failureLevels += 1;
    }

    const critFacetName = baseFacetMeta?.FacetName || baseFacetName;
    const facetSpec = getFacetCriticalFumble(critFacetName);
    let critical = null;
    let fumble = null;

    if (facetSpec && isRuleEnabled(ruleSettings, 'cardCriticals') && doesCardMatchFacetSpec(card, facetSpec.critical)) {
        critical = {
            triggered: true,
            source: 'card-critical',
            facet: facetSpec.facet,
            name: facetSpec.critical.name,
            rank: facetSpec.critical.rank,
            suit: facetSpec.critical.suit,
            cardLabel: facetSpec.critical.cardLabel,
            text: facetSpec.critical.text
        };
        details.push(`Card Critical (${facetSpec.critical.cardLabel}): ${facetSpec.facet} — ${facetSpec.critical.name}`);
    }
    if (facetSpec && isRuleEnabled(ruleSettings, 'cardFumbles') && doesCardMatchFacetSpec(card, facetSpec.fumble)) {
        fumble = {
            triggered: true,
            source: 'card-fumble',
            facet: facetSpec.facet,
            name: facetSpec.fumble.name,
            rank: facetSpec.fumble.rank,
            suit: facetSpec.fumble.suit,
            cardLabel: facetSpec.fumble.cardLabel,
            text: facetSpec.fumble.text
        };
        details.push(`Card Fumble (${facetSpec.fumble.cardLabel}): ${facetSpec.facet} — ${facetSpec.fumble.name}`);
    }

    return {
        type: 'Card',
        facet: getFacetMeta(facet)?.FacetName || facet,
        activeFacet: critFacetName,
        card,
        pips,
        facetDraw,
        total,
        difficulty,
        success: passed,
        resultType: passed ? (successLevels >= 2 ? 'Complete Success' : 'Moderate Success') : (failureLevels >= 2 ? 'Complete Failure' : 'Moderate Failure'),
        successLevels,
        failureLevels,
        critical,
        fumble,
        details
    };
}

/**
 * Resolves a rulebook-backed Value Test per docs/rules/Test-Value.md.
 */
export function resolveValueTest(params = {}) {
    const {
        facet = 'Zeal',
        opposedFacet = null,
        boon = 13,
        scaleModifier = 0,
        actorValues = null,
        actorValue = null,
        opponentValue = null,
        difficulty = 0,
        difficultyAsBoon = false,
        difficultyAsScore = null,
        rawDifficultyValue = false,
        method = 'direct',
        geometry = null,
        annex = null,
        ruleSettings = null,
        facetConfig = undefined,
        rngInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1))
    } = params;

    const effectiveFacetConfig = facetConfig ?? ruleSettings?.facetConfig ?? null;
    const activeFacet = resolveActiveFacetForTest({ facet, annex });
    let resolvedActorValue;
    if (Array.isArray(actorValues) && actorValues.length > 0) {
        resolvedActorValue = actorValues.reduce((sum, v) => sum + (Number(v) || 0), 0);
    } else if (actorValue !== null && actorValue !== undefined) {
        resolvedActorValue = Number(actorValue) || 0;
    } else {
        resolvedActorValue = T13Boons.getBoonValue((Number(boon) || 0) + (Number(scaleModifier) || 0));
    }

    let targetValue = 0;
    if (opponentValue !== null && opponentValue !== undefined && Number(opponentValue) > 0) {
        targetValue = Number(opponentValue) || 0;
    } else if (Number(difficulty) > 0) {
        if (difficultyAsBoon === true) {
            targetValue = T13Boons.getBoonValue(Number(difficulty));
        } else if (rawDifficultyValue === true || difficultyAsScore === false) {
            targetValue = Number(difficulty);
        } else {
            // Canonical Test-Value.md:5: treat Difficulty as Score -> Super-Value (e.g. 13 -> 1087)
            targetValue = T13Boons.getBoonSuperValue(Number(difficulty));
        }
    }
    const details = [];
    let successLevels = 0;
    let failureLevels = 0;

    // Non-opposed Facet comparison penalties (docs/rules/Test-Value.md)
    const chosenMeta = resolveFacetRelations(activeFacet, effectiveFacetConfig);
    const targetMeta = resolveFacetRelations(opposedFacet, effectiveFacetConfig);
    if (chosenMeta && targetMeta && chosenMeta.AntiFacet !== targetMeta.FacetIndex && isRuleEnabled(ruleSettings, 'cardSuitAlignment')) {
        if (suitColor(chosenMeta.Suit) !== suitColor(targetMeta.Suit)) {
            failureLevels += 1;
            details.push(`Different Suit Colour (${chosenMeta.FacetName} vs ${targetMeta.FacetName}, +1 FL)`);
        }
        if (chosenMeta.Yang === targetMeta.Yang) {
            failureLevels += 1;
            details.push(`Same Tao (${chosenMeta.Yang ? 'Yang vs Yang' : 'Yin vs Yin'}, +1 FL)`);
        }
    }

    const result = {
        type: 'Value',
        method,
        facet: chosenMeta?.FacetName || activeFacet,
        activeFacet,
        actorValue: resolvedActorValue,
        difficulty: targetValue,
        success: false,
        successLevels,
        failureLevels,
        critical: null,
        fumble: null,
        numerology: { sum: null, geometryMatch: false, perfectMatch: false, nemesisMatch: false },
        details
    };

    if (method === 'percentage') {
        const total = resolvedActorValue + targetValue;
        const chance = total <= 0 ? 0 : Math.round((resolvedActorValue / total) * 100);
        const roll = rngInt(1, 100);

        result.roll = roll;
        result.chance = chance;
        result.success = roll < chance;

        if (isRuleEnabled(ruleSettings, 'diceDoubles') && hasEndingDoubles(roll)) {
            if (result.success) result.successLevels++;
            else result.failureLevels++;
            result.details.push(`Rolled Doubles (${roll}, +1 ${result.success ? 'Success' : 'Failure'} Level)`);
        }

        if (result.success && chance > 0) {
            let mult = 2;
            while (roll <= chance / mult && mult <= 8) {
                result.successLevels++;
                result.details.push(`Under 1/${mult} of ${chance}% (+1 Success Level)`);
                mult++;
            }
        } else if (!result.success && chance > 0) {
            let mult = 2;
            while (roll >= chance * mult && chance * mult <= 100) {
                result.failureLevels++;
                result.details.push(`Multiple ${mult}x of ${chance}% (+1 Failure Level)`);
                mult++;
            }
        }

        if (geometry) {
            const crunch = numerologyCrunch(roll);
            result.numerology.sum = crunch;
            const charGeo = geometry?.Geo?.Number ?? geometry?.Geo?.Geometry ?? geometry?.geometryNumber ?? null;
            const facetSpec = getFacetCriticalFumble(activeFacet);
            if (charGeo && charGeo === crunch && isRuleEnabled(ruleSettings, 'numerologyGeometry')) {
                result.numerology.geometryMatch = true;
                result.successLevels++;
                result.details.push(`Numerology Geometry Match (${crunch}, +1 Success Level)`);
            }
            if (geometry.GeoHarmonics?.Perfect === crunch && isRuleEnabled(ruleSettings, 'numerologyCriticals')) {
                result.numerology.perfectMatch = true;
                result.successLevels++;
                result.critical = {
                    triggered: true,
                    source: 'numerology-perfect',
                    facet: facetSpec?.facet || activeFacet,
                    name: facetSpec?.critical?.name || 'Critical',
                    rank: facetSpec?.critical?.rank || null,
                    suit: facetSpec?.critical?.suit || null,
                    cardLabel: facetSpec?.critical?.cardLabel || null,
                    text: facetSpec?.critical?.text || ''
                };
                result.details.push(`Numerology Perfect Harmony Critical (${crunch}): ${result.critical.facet} — ${result.critical.name}`);
            } else if (geometry.GeoHarmonics?.Nemesis === crunch && isRuleEnabled(ruleSettings, 'numerologyFumbles')) {
                result.numerology.nemesisMatch = true;
                result.failureLevels++;
                result.fumble = {
                    triggered: true,
                    source: 'numerology-nemesis',
                    facet: facetSpec?.facet || activeFacet,
                    name: facetSpec?.fumble?.name || 'Fumble',
                    rank: facetSpec?.fumble?.rank || null,
                    suit: facetSpec?.fumble?.suit || null,
                    cardLabel: facetSpec?.fumble?.cardLabel || null,
                    text: facetSpec?.fumble?.text || ''
                };
                result.details.push(`Numerology Nemesis Fumble (${crunch}): ${result.fumble.facet} — ${result.fumble.name} (+1 Failure Level)`);
            }
        }
    } else {
        result.isTie = resolvedActorValue === targetValue;
        result.success = resolvedActorValue > targetValue;
        result.resultType = result.success ? 'Pass' : (result.isTie ? 'Tie (Fail)' : 'Fail');
    }

    return result;
}
