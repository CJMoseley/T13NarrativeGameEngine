/**
 * @module Modules/Mechanics/T13IChingRuntime
 * @description Synchronous canonical T13 I-Ching runtime for BOTH Players and NPCs
 * across Node and browser builds. Derives 2 Character Hexagrams from 12 Facet pairs
 * (or deterministic Lite/NPC Archetype/Geometry bias), resolves Changing Lines,
 * Unchanging Edges, Twisted overrides, Hexagram/Line Yin/Yang/Chi Gains, Quest
 * guidance, and Trigram/Hexagram behavioral biases.
 */

import rawTrigrams from '../../data/json/iching/trigrams.json' with { type: 'json' };
import h01 from '../../data/json/iching/hexagrams/hex_1.json' with { type: 'json' };
import h02 from '../../data/json/iching/hexagrams/hex_2.json' with { type: 'json' };
import h03 from '../../data/json/iching/hexagrams/hex_3.json' with { type: 'json' };
import h04 from '../../data/json/iching/hexagrams/hex_4.json' with { type: 'json' };
import h05 from '../../data/json/iching/hexagrams/hex_5.json' with { type: 'json' };
import h06 from '../../data/json/iching/hexagrams/hex_6.json' with { type: 'json' };
import h07 from '../../data/json/iching/hexagrams/hex_7.json' with { type: 'json' };
import h08 from '../../data/json/iching/hexagrams/hex_8.json' with { type: 'json' };
import h09 from '../../data/json/iching/hexagrams/hex_9.json' with { type: 'json' };
import h10 from '../../data/json/iching/hexagrams/hex_10.json' with { type: 'json' };
import h11 from '../../data/json/iching/hexagrams/hex_11.json' with { type: 'json' };
import h12 from '../../data/json/iching/hexagrams/hex_12.json' with { type: 'json' };
import h13 from '../../data/json/iching/hexagrams/hex_13.json' with { type: 'json' };
import h14 from '../../data/json/iching/hexagrams/hex_14.json' with { type: 'json' };
import h15 from '../../data/json/iching/hexagrams/hex_15.json' with { type: 'json' };
import h16 from '../../data/json/iching/hexagrams/hex_16.json' with { type: 'json' };
import h17 from '../../data/json/iching/hexagrams/hex_17.json' with { type: 'json' };
import h18 from '../../data/json/iching/hexagrams/hex_18.json' with { type: 'json' };
import h19 from '../../data/json/iching/hexagrams/hex_19.json' with { type: 'json' };
import h20 from '../../data/json/iching/hexagrams/hex_20.json' with { type: 'json' };
import h21 from '../../data/json/iching/hexagrams/hex_21.json' with { type: 'json' };
import h22 from '../../data/json/iching/hexagrams/hex_22.json' with { type: 'json' };
import h23 from '../../data/json/iching/hexagrams/hex_23.json' with { type: 'json' };
import h24 from '../../data/json/iching/hexagrams/hex_24.json' with { type: 'json' };
import h25 from '../../data/json/iching/hexagrams/hex_25.json' with { type: 'json' };
import h26 from '../../data/json/iching/hexagrams/hex_26.json' with { type: 'json' };
import h27 from '../../data/json/iching/hexagrams/hex_27.json' with { type: 'json' };
import h28 from '../../data/json/iching/hexagrams/hex_28.json' with { type: 'json' };
import h29 from '../../data/json/iching/hexagrams/hex_29.json' with { type: 'json' };
import h30 from '../../data/json/iching/hexagrams/hex_30.json' with { type: 'json' };
import h31 from '../../data/json/iching/hexagrams/hex_31.json' with { type: 'json' };
import h32 from '../../data/json/iching/hexagrams/hex_32.json' with { type: 'json' };
import h33 from '../../data/json/iching/hexagrams/hex_33.json' with { type: 'json' };
import h34 from '../../data/json/iching/hexagrams/hex_34.json' with { type: 'json' };
import h35 from '../../data/json/iching/hexagrams/hex_35.json' with { type: 'json' };
import h36 from '../../data/json/iching/hexagrams/hex_36.json' with { type: 'json' };
import h37 from '../../data/json/iching/hexagrams/hex_37.json' with { type: 'json' };
import h38 from '../../data/json/iching/hexagrams/hex_38.json' with { type: 'json' };
import h39 from '../../data/json/iching/hexagrams/hex_39.json' with { type: 'json' };
import h40 from '../../data/json/iching/hexagrams/hex_40.json' with { type: 'json' };
import h41 from '../../data/json/iching/hexagrams/hex_41.json' with { type: 'json' };
import h42 from '../../data/json/iching/hexagrams/hex_42.json' with { type: 'json' };
import h43 from '../../data/json/iching/hexagrams/hex_43.json' with { type: 'json' };
import h44 from '../../data/json/iching/hexagrams/hex_44.json' with { type: 'json' };
import h45 from '../../data/json/iching/hexagrams/hex_45.json' with { type: 'json' };
import h46 from '../../data/json/iching/hexagrams/hex_46.json' with { type: 'json' };
import h47 from '../../data/json/iching/hexagrams/hex_47.json' with { type: 'json' };
import h48 from '../../data/json/iching/hexagrams/hex_48.json' with { type: 'json' };
import h49 from '../../data/json/iching/hexagrams/hex_49.json' with { type: 'json' };
import h50 from '../../data/json/iching/hexagrams/hex_50.json' with { type: 'json' };
import h51 from '../../data/json/iching/hexagrams/hex_51.json' with { type: 'json' };
import h52 from '../../data/json/iching/hexagrams/hex_52.json' with { type: 'json' };
import h53 from '../../data/json/iching/hexagrams/hex_53.json' with { type: 'json' };
import h54 from '../../data/json/iching/hexagrams/hex_54.json' with { type: 'json' };
import h55 from '../../data/json/iching/hexagrams/hex_55.json' with { type: 'json' };
import h56 from '../../data/json/iching/hexagrams/hex_56.json' with { type: 'json' };
import h57 from '../../data/json/iching/hexagrams/hex_57.json' with { type: 'json' };
import h58 from '../../data/json/iching/hexagrams/hex_58.json' with { type: 'json' };
import h59 from '../../data/json/iching/hexagrams/hex_59.json' with { type: 'json' };
import h60 from '../../data/json/iching/hexagrams/hex_60.json' with { type: 'json' };
import h61 from '../../data/json/iching/hexagrams/hex_61.json' with { type: 'json' };
import h62 from '../../data/json/iching/hexagrams/hex_62.json' with { type: 'json' };
import h63 from '../../data/json/iching/hexagrams/hex_63.json' with { type: 'json' };
import h64 from '../../data/json/iching/hexagrams/hex_64.json' with { type: 'json' };

export const HEXAGRAMS = [
    h01, h02, h03, h04, h05, h06, h07, h08,
    h09, h10, h11, h12, h13, h14, h15, h16,
    h17, h18, h19, h20, h21, h22, h23, h24,
    h25, h26, h27, h28, h29, h30, h31, h32,
    h33, h34, h35, h36, h37, h38, h39, h40,
    h41, h42, h43, h44, h45, h46, h47, h48,
    h49, h50, h51, h52, h53, h54, h55, h56,
    h57, h58, h59, h60, h61, h62, h63, h64
].sort((a, b) => a.Hexagram.Number - b.Hexagram.Number);

export const TRIGRAMS = (Array.isArray(rawTrigrams) ? rawTrigrams : []).map(t => t?.data || t);

const INDEX_BY_LOGICAL = new Map(HEXAGRAMS.map((h, idx) => [h.Hexagram.Logical, idx]));

export const TWISTED_HEXAGRAM = Object.freeze({
    Number: -1,
    Logical: -1,
    Name: 'Twisted',
    Hexagram_Text: 'The Character has become Twisted; their I-Ching is fixed until they untwist themselves.',
    Gain: 'The Character gains Twists instead of Chi.'
});

function hashString32(str) {
    let h = 2166136261 >>> 0;
    const s = String(str ?? 't13-iching');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h;
}

export function hexagramIndexForLogical(logical) {
    const clean = ((Math.trunc(Number(logical) || 0) % 64) + 64) % 64;
    return INDEX_BY_LOGICAL.get(clean) ?? 0;
}

export function buildIChingProfileFromIndices(hex1Idx, hex2Idx = hex1Idx, { twisted = false } = {}) {
    if (twisted || hex1Idx === -1) {
        return {
            pair: [-1, -1],
            hexagramNumber: -1,
            relatingHexagramNumber: -1,
            logical1: -1,
            logical2: -1,
            changingMask: 0,
            isUnchanging: false,
            isTwisted: true,
            unchangingPower: null,
            hexagramName: TWISTED_HEXAGRAM.Name,
            relatingHexagramName: TWISTED_HEXAGRAM.Name,
            lowerTrigram: null,
            upperTrigram: null,
            gains: [{ Type: 'Twist', Condition: 'normally would gain Chi', Amount: 'Standard' }],
            changingLines: [],
            quest: {
                Quest_Text: 'The Character must untwist themselves.',
                Quest_Complete: 'The Character is no longer Twisted.',
                Line_Quests: []
            },
            aiGuidance: null
        };
    }

    const idx1 = ((Math.trunc(Number(hex1Idx) || 0) % 64) + 64) % 64;
    const idx2 = ((Math.trunc(Number(hex2Idx) || 0) % 64) + 64) % 64;
    const rec1 = HEXAGRAMS[idx1];
    const rec2 = HEXAGRAMS[idx2];
    const logical1 = rec1.Hexagram.Logical;
    const logical2 = rec2.Hexagram.Logical;
    const mask = logical1 ^ logical2;
    const trigramIds = Array.isArray(rec1.Hexagram.Trigrams) ? rec1.Hexagram.Trigrams : [0, 0];
    const lowerTri = TRIGRAMS[trigramIds[0]] || null;
    const upperTri = TRIGRAMS[trigramIds[1]] || null;

    const lineGains = Array.isArray(rec1.Hexagram_Character?.LineGains) ? rec1.Hexagram_Character.LineGains : [];
    const changingLines = lineGains
        .filter(lg => (mask & (1 << (Number(lg.Line) - 1))) !== 0)
        .map(lg => ({
            ...lg,
            lineName: rec1.Hexagram[`Line${lg.Line}`] || `Line ${lg.Line}`,
            aiAdvice: rec1.Hexagram_AI?.Line_Advice?.[lg.Line] || null,
            questLine: rec1.Hexagram_Quest?.Line_Quests?.find(lq => lq.Line === lg.Line)?.Quest || ''
        }));

    return {
        pair: [idx1, idx2],
        hexagramNumber: rec1.Hexagram.Number,
        relatingHexagramNumber: rec2.Hexagram.Number,
        logical1,
        logical2,
        changingMask: mask,
        isUnchanging: mask === 0,
        isTwisted: false,
        unchangingPower: mask === 0 ? rec1.Hexagram.Unchanging : null,
        hexagramName: rec1.Hexagram.Name,
        relatingHexagramName: rec2.Hexagram.Name,
        hexagramText: rec1.Hexagram.Hexagram_Text,
        lowerTrigram: lowerTri ? { index: trigramIds[0], name: lowerTri.Trigram_Name, logical: lowerTri.Logical } : null,
        upperTrigram: upperTri ? { index: trigramIds[1], name: upperTri.Trigram_Name, logical: upperTri.Logical } : null,
        gains: Array.isArray(rec1.Hexagram_Character?.Gains) ? [...rec1.Hexagram_Character.Gains] : [],
        changingLines,
        quest: rec1.Hexagram_Quest || null,
        aiGuidance: rec1.Hexagram_AI || null
    };
}

/**
 * Derives canonical Character I-Ching for ANY character:
 *  - Accepts 12-pair `Stats` array (`Tapestry` / Detailed / Archetype / Full)
 *  - OR `{ name, species, role, geometryNumber, seed, twisted }` deterministic derivation for Lite/Chorus/Wormhole NPCs.
 */
export function deriveIChingFromFacets(statsOrMeta, options = {}) {
    const statPairs = Array.isArray(statsOrMeta)
        ? statsOrMeta
        : (Array.isArray(statsOrMeta?.Stats) ? statsOrMeta.Stats : null);

    if (options.twisted || statsOrMeta?.twisted) {
        return buildIChingProfileFromIndices(-1, -1, { twisted: true });
    }

    if (statPairs && statPairs.length === 12) {
        const logical = [0, 0];
        const fallbackSeed = Number.isFinite(options.seed) ? options.seed : 1;
        for (let i = 0; i < 12; i++) {
            const pair = statPairs[i];
            const fb = (Number(pair?.Facet_Boon) || 0) + (Number(pair?.Facet_Mutation_Matrix) || 0);
            const ab = (Number(pair?.Antifacet_Boon) || 0) + (Number(pair?.Antifacet_Mutation_Matrix) || 0);
            const target = i < 6 ? 0 : 1;
            const bit = i % 6;
            if (fb > ab) {
                logical[target] |= (1 << bit);
            } else if (fb === ab) {
                const bitPick = typeof options.chooseTie === 'function'
                    ? options.chooseTie({ index: i, pair })
                    : (((hashString32(`${fallbackSeed}:${i}`) >> i) & 1));
                logical[target] |= ((bitPick ? 1 : 0) << bit);
            }
        }
        return buildIChingProfileFromIndices(
            hexagramIndexForLogical(logical[0]),
            hexagramIndexForLogical(logical[1])
        );
    }

    // Deterministic synthesis for Lite, Chorus NPCs, Monster Pools, and Wormhole Racers
    const meta = (statsOrMeta && typeof statsOrMeta === 'object' && !Array.isArray(statsOrMeta)) ? statsOrMeta : {};
    const seedStr = `${meta.name || ''}|${meta.species || 'human'}|${meta.role || 'pilot'}|${meta.geometryNumber ?? 0}|${options.seed ?? 0}`;
    const h = hashString32(seedStr);
    const geoOffset = Number(meta.geometryNumber) || 0;
    const logical1 = ((h ^ (geoOffset * 17)) & 63);
    // Modulate changing line density (usually 1-3 lines change unless seed hits unchanging)
    const changeBits = ((h >>> 8) & 63);
    const mask = (h % 13 === 0) ? 0 : (changeBits & ((1 << ((h % 3) + 1)) | (1 << (((h >>> 3) % 6))) | (1 << (((h >>> 6) % 6)))));
    const logical2 = (logical1 ^ mask) & 63;

    return buildIChingProfileFromIndices(
        hexagramIndexForLogical(logical1),
        hexagramIndexForLogical(logical2)
    );
}

/**
 * Normalizes any `character.iching` field (`[idx1, idx2]`, hex number, or existing profile)
 * into a full `ichingProfile`.
 */
export function normalizeCharacterIChing(ichingValue, fallbackMeta = {}) {
    if (!ichingValue) {
        return deriveIChingFromFacets(fallbackMeta);
    }
    if (Array.isArray(ichingValue) && ichingValue.length >= 2) {
        if (ichingValue[0] === -1) return buildIChingProfileFromIndices(-1, -1, { twisted: true });
        return buildIChingProfileFromIndices(Number(ichingValue[0]), Number(ichingValue[1]));
    }
    if (typeof ichingValue === 'object') {
        if (ichingValue.pair && Array.isArray(ichingValue.pair)) {
            return ichingValue.gains ? ichingValue : buildIChingProfileFromIndices(ichingValue.pair[0], ichingValue.pair[1], { twisted: Boolean(ichingValue.isTwisted) });
        }
        const num = Number(ichingValue.hexagramNumber ?? ichingValue.number ?? ichingValue.Hexagram?.Number);
        if (Number.isInteger(num) && num >= 1 && num <= 64) {
            const idx1 = num - 1;
            const relNum = Number(ichingValue.relatingHexagramNumber);
            const idx2 = (Number.isInteger(relNum) && relNum >= 1 && relNum <= 64) ? (relNum - 1) : idx1;
            return buildIChingProfileFromIndices(idx1, idx2, { twisted: Boolean(ichingValue.twisted) });
        }
        if (ichingValue.twisted) return buildIChingProfileFromIndices(-1, -1, { twisted: true });
    }
    if (typeof ichingValue === 'number' && Number.isInteger(ichingValue) && ichingValue >= 1 && ichingValue <= 64) {
        return buildIChingProfileFromIndices(ichingValue - 1, ichingValue - 1);
    }
    return deriveIChingFromFacets(fallbackMeta);
}

const ICHING_TAG_LEXICON = Object.freeze({
    wait: ['wait', 'hold', 'patient', 'delay', 'half-wait'],
    cooperate: ['cooperate', 'group', 'friend', 'ally', 'negotiate', 'social', 'draft', 'crew', 'team'],
    cautious: ['cautious', 'responsible', 'careful', 'defend', 'shield', 'detail', 'small step'],
    bold: ['bold', 'confident', 'immediate', 'begin', 'complete', 'creative', 'overtake'],
    distracted: ['distract', 'abandon'],
    wounded: ['wound', 'damage', 'attacked', 'hit', 'harm'],
    stageComplete: ['stage', 'complete', 'finish', 'goal', 'checkpoint'],
    retune: ['tune', 'retune', 'harmony', 'adapt', 'change', 'transform'],
    risk: ['risk', 'danger', 'leap', 'jump', 'abyss', 'trap'],
    relyOthers: ['rely', 'help', 'assist', 'aid', 'self-mock']
});

function conditionMatchesTags(conditionText, tagSet) {
    const low = String(conditionText || '').toLowerCase();
    for (const tag of tagSet) {
        if (!tag) continue;
        if (low.includes(tag)) return true;
        const list = ICHING_TAG_LEXICON[tag];
        if (list && list.some(k => low.includes(k))) return true;
    }
    return false;
}

/**
 * Evaluates I-Ching Hexagram + Changing Line gains for an action/observation tag list.
 */
export function evaluateIChingGains(ichingInput, eventTags = []) {
    const profile = normalizeCharacterIChing(ichingInput);
    const tagSet = new Set((Array.isArray(eventTags) ? eventTags : [eventTags]).map(t => String(t || '').toLowerCase().trim()).filter(Boolean));
    const awards = [];

    if (profile.isTwisted) {
        if (tagSet.has('chi') || tagSet.has('bold') || tagSet.has('complete')) {
            awards.push({ source: 'TwistedHexagram', currency: 'Twists', amount: 1, reason: 'Twisted I-Ching replaces Chi gains with Twists' });
        }
        return { profile, awards };
    }

    for (const gain of profile.gains) {
        if (conditionMatchesTags(gain.Condition, tagSet)) {
            const normType = /^yin$/i.test(gain.Type) ? 'Tao:Yin'
                : /^yang$/i.test(gain.Type) ? 'Tao:Yang'
                : gain.Type;
            awards.push({
                source: `Hexagram:${profile.hexagramNumber}`,
                currency: normType,
                amount: gain.Amount || 'Standard',
                reason: `I-Ching Hex ${profile.hexagramNumber} (${profile.hexagramName}): ${gain.Condition}`
            });
        }
    }

    for (const lg of profile.changingLines) {
        if (conditionMatchesTags(lg.Condition, tagSet)) {
            const normType = /^yin$/i.test(lg.Type) ? 'Tao:Yin'
                : /^yang$/i.test(lg.Type) ? 'Tao:Yang'
                : lg.Type;
            awards.push({
                source: `Hexagram:${profile.hexagramNumber}:Line${lg.Line}`,
                currency: normType,
                amount: lg.Amount || 'Standard',
                reason: `I-Ching Hex ${profile.hexagramNumber} Line ${lg.Line} (${lg.lineName}): ${lg.Condition}`
            });
        }
    }

    return { profile, awards };
}

/**
 * Activates Unchanging Edge Power when `hex1 === hex2` (`mask === 0`).
 */
export function activateUnchangingPower(ichingInput, context = {}) {
    const profile = normalizeCharacterIChing(ichingInput);
    if (profile.isTwisted || !profile.isUnchanging || !profile.unchangingPower) {
        return { activated: false, reason: profile.isTwisted ? 'TWISTED' : 'HAS_CHANGING_LINES' };
    }
    return {
        activated: true,
        hexagramNumber: profile.hexagramNumber,
        hexagramName: profile.hexagramName,
        unchangingRule: profile.unchangingPower,
        context
    };
}

/**
 * Returns the Unchanging Edge Power for a given Hexagram number (1..64).
 * @param {number} hexNumber
 * @returns {{ hexagramNumber: number, hexagramName: string, unchangingRule: string }|null}
 */
export function getUnchangingPower(hexNumber) {
    const num = Math.trunc(Number(hexNumber) || 0);
    if (num < 1 || num > 64) return null;
    const rec = HEXAGRAMS[num - 1];
    if (!rec?.Hexagram) return null;
    return {
        hexagramNumber: rec.Hexagram.Number,
        hexagramName: rec.Hexagram.Name,
        unchangingRule: rec.Hexagram.Unchanging || null
    };
}

/**
 * Lists all 64 Unchanging Edge Powers across the canonical I-Ching Hexagrams.
 * @returns {Array<{ hexagramNumber: number, hexagramName: string, unchangingRule: string }>}
 */
export function listAllUnchangingPowers() {
    return HEXAGRAMS.map(rec => ({
        hexagramNumber: rec.Hexagram.Number,
        hexagramName: rec.Hexagram.Name,
        unchangingRule: rec.Hexagram.Unchanging || null
    }));
}

/**
 * Maps Upper/Lower Trigrams + Changing-Line count into normalized NPC/AI behavior modifiers.
 */
export function deriveIChingBehaviorBiases(ichingInput) {
    const profile = normalizeCharacterIChing(ichingInput);
    const biases = {
        aggression: 0,
        reflexes: 0,
        planning: 0,
        precision: 0,
        defense: 0,
        riskTaking: 0,
        cooperation: 0
    };

    const applyTrigram = (triName = '', weight = 0.08) => {
        const t = String(triName).toLowerCase();
        if (t.includes('heaven')) { biases.aggression += weight; biases.riskTaking += weight * 0.6; }
        else if (t.includes('earth')) { biases.defense += weight; biases.cooperation += weight * 0.8; biases.aggression -= weight * 0.4; }
        else if (t.includes('thunder')) { biases.reflexes += weight * 1.1; biases.aggression += weight * 0.7; biases.riskTaking += weight * 0.8; }
        else if (t.includes('water')) { biases.planning += weight; biases.riskTaking += weight * 0.7; }
        else if (t.includes('mountain')) { biases.precision += weight; biases.defense += weight; biases.riskTaking -= weight * 0.5; }
        else if (t.includes('wind') || t.includes('wood')) { biases.planning += weight * 0.9; biases.precision += weight * 0.8; biases.cooperation += weight * 0.5; }
        else if (t.includes('fire')) { biases.precision += weight * 0.7; biases.aggression += weight * 0.8; biases.reflexes += weight * 0.6; }
        else if (t.includes('lake')) { biases.cooperation += weight; biases.reflexes += weight * 0.6; }
    };

    if (profile.upperTrigram) applyTrigram(profile.upperTrigram.name, 0.09);
    if (profile.lowerTrigram) applyTrigram(profile.lowerTrigram.name, 0.07);

    const lineCount = profile.changingLines.length;
    if (lineCount === 0) {
        // Unchanging hexagram: steady, principled, high precision & defense
        biases.precision += 0.08;
        biases.defense += 0.06;
        biases.riskTaking -= 0.05;
    } else if (lineCount >= 4) {
        // Many changing lines: volatile, adaptive, opportunistic
        biases.riskTaking += 0.09;
        biases.reflexes += 0.07;
    } else {
        biases.planning += 0.04;
    }

    return {
        hexagramNumber: profile.hexagramNumber,
        hexagramName: profile.hexagramName,
        relatingHexagramNumber: profile.relatingHexagramNumber,
        changingLineCount: lineCount,
        isUnchanging: profile.isUnchanging,
        isTwisted: profile.isTwisted,
        biases
    };
}

export default {
    HEXAGRAMS,
    TRIGRAMS,
    TWISTED_HEXAGRAM,
    deriveIChingFromFacets,
    normalizeCharacterIChing,
    evaluateIChingGains,
    activateUnchangingPower,
    getUnchangingPower,
    listAllUnchangingPowers,
    deriveIChingBehaviorBiases,
    buildIChingProfileFromIndices,
    hexagramIndexForLogical
};
