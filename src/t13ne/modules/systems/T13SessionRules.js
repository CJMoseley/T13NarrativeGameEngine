/**
 * @module Modules/Systems/T13SessionRules
 * @description Authoritative Stage 2 rulebook commands wired into headless T13Session:
 * - T13 Tests (`Test:Perform` for Dice, Card, Value)
 * - Multi-deck, Reserves & Context-Preserving Card Triggers (`Deck:Initialize`, `Card:Draw`, `Card:Play`, `Card:Prepare`, `Card:Discard`)
 * - Ordeal State Machine (`Ordeal:Start`, `Ordeal:DrawStage`, `Ordeal:PlayCards`, `Ordeal:AdvancePhase`, `Ordeal:AdvanceRound`, `Ordeal:Resolve`)
 * - Quest Spreads & Plots (`Spread:InterpretQuest`, `Plot:Confirm`, `Plot:Update`)
 * - I-Ching Hexagrams & Adjudicated Gains (`IChing:Calculate`, `IChing:GrantReward`)
 * - Hitches, Wounds & Sway Persistence (`Hitch:Evaluate`, `Wound:Apply`, `Wound:UpdateState`, `Sway:Adjust`)
 */

import standardCardsData from '../../data/cards/cards.json' with { type: 'json' };
import T13Boons from '../mechanics/t13ne-boon.js';
import T13Stress from '../mechanics/t13ne-stress.js';
import {
    SUIT_ID_BY_NAME,
    SUIT_NAME_BY_ID,
    defaultDiceForBoon,
    doesCardMatchFacetSpec,
    getFacetCriticalFumble,
    getFacetMeta,
    resolveActiveFacetForTest,
    resolveCardDrawTest,
    resolveCooperativeValueTest,
    resolveDiceTest,
    resolveValueTest
} from '../mechanics/T13TestRules.js';
import { PsychosocialStateMachine } from './ordeals/T13PsychosocialStateMachine.js';
import {
    calculateSizeShift,
    normalizeDescendantData,
    normalizeLocationData
} from '../mechanics/T13AnnexRules.js';
import { createRuleSettings, isRuleEnabled, mergeRuleSettings } from '../mechanics/T13RuleSettings.js';
import { interpretQuestSpread } from '../mechanics/QuestSpread.js';
import {
    calculateHitchCompensation,
    classifyDescendantHitchTier,
    classifyHitchTier,
    validateHitchTierGnarls
} from '../mechanics/HitchRules.js';
import { resolveFacetGnarlSync } from '../mechanics/FacetRuleRegistry.js';
import {
    detectOrdealTricks,
    extractCardComplications,
    resolveCompetitiveCardDrawTest
} from '../mechanics/T13CardPlayRules.js';
import {
    applyWyrdTarotPlay,
    pushCharacterDramaDie,
    registerStage26Commands,
    triggerFaceDownWyrdTarotOnAction
} from './T13SessionDramaCards.js';
import { registerGainSystem } from './T13SessionGains.js';
import { TENSION_LEVEL_NAMES } from './T13AtmosphericBridge.js';
import { suitTheme, sumPips } from './ordeals/t13ne-ordeal-rules.js';
import { stageDifficultyRatio } from './ordeals/t13ne-stage-difficulty.js';

function resolveGnarlSync(facet, context, { extended = true } = {}) {
    return resolveFacetGnarlSync(facet, context, { extended });
}

function resolveEntityTarget(state, payload = {}) {
    const requestedType = payload.targetType ? String(payload.targetType).toLowerCase() : null;
    if (requestedType === 'location' || (!payload.characterId && !payload.descendantId && payload.locationId)) {
        const id = String(payload.targetId ?? payload.locationId ?? '');
        const entity = state.locations?.[id];
        if (!entity) throw makeErr('NOT_FOUND', `Location '${id}' not found.`);
        return { entityType: 'location', id, entity };
    }
    if (requestedType === 'descendant' || (!payload.characterId && payload.descendantId)) {
        const id = String(payload.targetId ?? payload.descendantId ?? '');
        const entity = state.descendants?.[id];
        if (!entity) throw makeErr('NOT_FOUND', `Descendant '${id}' not found.`);
        return { entityType: 'descendant', id, entity };
    }
    const id = String(payload.targetId ?? payload.characterId ?? '');
    const entity = state.characters?.[id];
    if (!entity) throw makeErr('NOT_FOUND', `Character '${id}' not found.`);
    return { entityType: 'character', id, entity };
}

function resolveAnnexForTest(character, opts = {}) {
    if (opts.annex && typeof opts.annex === 'object') return opts.annex;
    const annexes = Array.isArray(character?.annexes) ? character.annexes : [];
    if (opts.annexId) {
        return annexes.find(a => a.id === opts.annexId || a.name === opts.annexId) || null;
    }
    if (opts.annexName) {
        const norm = String(opts.annexName).trim().toLowerCase();
        return annexes.find(a => String(a.name || '').trim().toLowerCase() === norm) || null;
    }
    return null;
}

function resolveEntitySize(state, entityId) {
    if (!entityId) return null;
    const loc = state.locations?.[entityId];
    if (loc) return Number(loc.size ?? loc.masterAnnex?.size ?? loc.masterAnnex?.boon ?? 10);
    const desc = state.descendants?.[entityId];
    if (desc) return Number(desc.size ?? desc.masterAnnex?.size ?? desc.masterAnnex?.boon ?? 1);
    const ch = state.characters?.[entityId];
    if (ch) return Number(ch.size ?? 1);
    return null;
}

export const WOUND_LEVELS = Object.freeze([
    { level: 0, name: 'Unwounded', basePips: 0, minPips: 0, chiReduceCost: 0 },
    { level: 1, name: 'Distract', basePips: 2, minPips: 2, chiReduceCost: 2 },
    { level: 2, name: 'Flesh', basePips: 5, minPips: 5, chiReduceCost: 5 },
    { level: 3, name: 'Maiming', basePips: 8, minPips: 8, chiReduceCost: 8 },
    { level: 4, name: 'Crippling', basePips: 12, minPips: 10, chiReduceCost: 12 },
    { level: 5, name: 'Mortal', basePips: 16, minPips: 12, chiReduceCost: 16 },
    { level: 6, name: 'Carnage', basePips: 21, minPips: 14, chiReduceCost: 21 },
    { level: 7, name: 'Carnage+', basePips: 26, minPips: 15, chiReduceCost: 26 }
]);

export const WOUND_FRESHNESS_STATES = Object.freeze([
    'Fresh',
    'Untreated',
    'Treated',
    'Stabilized',
    'Re-opened',
    'Festering'
]);

export const STAKES_RULES = Object.freeze({
    Low: { type: 'Low', wildPool: 2, woundMultiplier: 3, mode: 'multiplied', maxSoakLevels: 3 },
    Medium: { type: 'Medium', wildPool: 3, woundMultiplier: 2, mode: 'multiplied', maxSoakLevels: 2 },
    High: { type: 'High', wildPool: 4, woundMultiplier: 1, mode: 'basePlusLimit', maxSoakLevels: 3 },
    Extreme: { type: 'Extreme', wildPool: 5, woundMultiplier: 1, mode: 'limitOnly', maxSoakLevels: 4 },
    Soul: { type: 'Soul', wildPool: 6, woundMultiplier: 1, mode: 'limitOnlyPlusD6', maxSoakLevels: 1 },
    Paradoxical: { type: 'Paradoxical', wildPool: 3, woundMultiplier: 1, mode: 'limitOnlyShift1', maxSoakLevels: 2 },
    Honour: { type: 'Honour', wildPool: 3, woundMultiplier: 2, mode: 'honour', limitShift: 1, cardPipBonus: 2, maxSoakLevels: 1 },
    Seelie: { type: 'Seelie', wildPool: 4, woundMultiplier: 3, mode: 'seelie', limitShift: -1, cardPipDie: 6, maxSoakLevels: 2 },
    Unseelie: { type: 'Unseelie', wildPool: 3, woundMultiplier: 2, mode: 'unseelie', limitShift: 1, cardPipDie: 6, maxSoakLevels: 3 }
});

function clone(value) {
    if (value === null || value === undefined || typeof value !== 'object') return value;
    if (typeof structuredClone === 'function') return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
}

export function getStakesRule(stakesName = 'Low') {
    const key = Object.keys(STAKES_RULES).find(k => k.toLowerCase() === String(stakesName).trim().toLowerCase());
    return STAKES_RULES[key] || null;
}

export function getTensionBand(level) {
    const n = Math.trunc(Number(level));
    if (!Number.isFinite(n) || n < 1 || n > 12) return null;
    if (n <= 4) return 'Tension';
    if (n <= 8) return 'Pressure';
    return 'Suspense';
}

export function getTensionInfo(level) {
    const n = Math.trunc(Number(level));
    if (!Number.isFinite(n) || n < 1 || n > 12) return null;
    return {
        level: n,
        name: TENSION_LEVEL_NAMES[n],
        band: getTensionBand(n)
    };
}

let _cachedCardsData = null;
function getStandardCardsData() {
    if (_cachedCardsData) return _cachedCardsData;
    _cachedCardsData = Array.isArray(standardCardsData) ? standardCardsData : [];
    return _cachedCardsData;
}

/**
 * Builds `deckCount` standard 54-card Yarn/Ordeal decks (52 suited + 2 Wildcards).
 */
export function buildStandardSessionDeck(deckCount = 1) {
    const count = Math.max(1, Math.trunc(deckCount));
    const suits = ['Diamonds', 'Hearts', 'Clubs', 'Spades'];
    const faceNames = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };
    const cardsData = getStandardCardsData();
    const bySuitAndPips = new Map();
    for (const entry of cardsData) {
        const sId = Number(entry.Suit);
        const p = Number(entry.Pips);
        if (Number.isFinite(sId) && Number.isFinite(p)) {
            bySuitAndPips.set(`${sId}:${p}`, entry);
        }
    }
    const redJokerData = cardsData.find(e => e.Card === 'Red Joker' || (Number(e.Suit) === 0 && String(e.Card).toLowerCase().includes('red'))) || null;
    const blackJokerData = cardsData.find(e => e.Card === 'Black Joker' || (Number(e.Suit) === 0 && String(e.Card).toLowerCase().includes('black'))) || null;
    const cards = [];

    for (let d = 0; d < count; d++) {
        const deckId = `base-${d}`;
        for (const suit of suits) {
            const suitId = SUIT_ID_BY_NAME[suit];
            for (let pips = 2; pips <= 14; pips++) {
                const label = faceNames[pips] || String(pips);
                cards.push({
                    id: `${deckId}-${suit.toLowerCase()}-${pips}`,
                    name: `${label} of ${suit}`,
                    suit,
                    suitId,
                    pips,
                    sourceDeckId: deckId,
                    data: bySuitAndPips.get(`${suitId}:${pips}`) || null
                });
            }
        }
        cards.push(
            { id: `${deckId}-wildcard-1`, name: 'Red Joker', suit: 'Wildcard', suitId: 0, pips: 15, sourceDeckId: deckId, data: redJokerData },
            { id: `${deckId}-wildcard-2`, name: 'Black Joker', suit: 'Wildcard', suitId: 0, pips: 15, sourceDeckId: deckId, data: blackJokerData }
        );
    }
    return cards;
}

function shuffleWithSession(session, arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = session.nextInt(0, i);
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function ensureSessionDeck(session, state, requestedDecks = null) {
    if (!state.deck) {
        state.deck = { drawPile: [], discardPile: [], deckCount: 0 };
    }
    if (state.deck.drawPile.length === 0 && state.deck.discardPile.length === 0) {
        const playerCount = Math.max(1, Object.values(state.actors || {}).filter(a => a.role === 'player').length);
        const decksNeeded = requestedDecks || (1 + Math.max(1, Math.ceil(playerCount / 4)));
        state.deck.drawPile = shuffleWithSession(session, buildStandardSessionDeck(decksNeeded));
        state.deck.deckCount = decksNeeded;
    }
    return state.deck;
}

function drawFromSessionDeck(session, state, count = 1) {
    const deck = ensureSessionDeck(session, state);
    const drawn = [];
    for (let i = 0; i < count; i++) {
        if (deck.drawPile.length === 0 && deck.discardPile.length > 0) {
            deck.drawPile = shuffleWithSession(session, deck.discardPile.splice(0, deck.discardPile.length));
        }
        if (deck.drawPile.length === 0) break;
        drawn.push(deck.drawPile.shift());
    }
    return drawn;
}

/**
 * Computes the summoned Wound level from Stakes + Cards/Pips per docs/rules/Stakes.md & Wounds.md.
 */
export function summonWoundForStakes({ stakes = 'High', cards = [], totalPips = null, limitPips = null, bonusDieRoll = 0 } = {}) {
    const rule = getStakesRule(stakes);
    if (!rule) throw new Error(`Unknown Stakes '${stakes}'.`);

    const cardPips = Array.isArray(cards) ? cards.map(c => parseInt(c.pips ?? c.Pips ?? 0, 10) || 0) : [];
    const perCardBonus = rule.cardPipBonus ? rule.cardPipBonus : (rule.cardPipDie ? (Number(bonusDieRoll) || 0) : 0);
    const totalBonus = perCardBonus * Math.max(1, cardPips.length);
    const computedTotal = (totalPips !== null ? Number(totalPips) : cardPips.reduce((a, b) => a + b, 0))
        + (rule.mode === 'limitOnlyPlusD6' ? (Number(bonusDieRoll) || 0) : totalBonus);
    const computedLimit = (limitPips !== null ? Number(limitPips) : (cardPips.length ? Math.max(...cardPips) : computedTotal))
        + (rule.mode === 'limitOnlyPlusD6' ? (Number(bonusDieRoll) || 0) : perCardBonus);

    let chosen = WOUND_LEVELS[0];
    if (rule.mode === 'multiplied') {
        for (const w of WOUND_LEVELS) {
            if (w.level === 0) continue;
            if (computedTotal >= w.basePips * rule.woundMultiplier) chosen = w;
        }
    } else if (rule.mode === 'honour' || rule.mode === 'seelie' || rule.mode === 'unseelie') {
        for (const w of WOUND_LEVELS) {
            if (w.level === 0) continue;
            if (computedTotal >= w.basePips * rule.woundMultiplier) chosen = w;
        }
        if (chosen.level > 0 && rule.limitShift) {
            const shifted = Math.max(1, Math.min(WOUND_LEVELS.length - 1, chosen.level + rule.limitShift));
            chosen = WOUND_LEVELS[shifted];
        }
    } else if (rule.mode === 'basePlusLimit') {
        for (const w of WOUND_LEVELS) {
            if (w.level === 0) continue;
            if (computedLimit >= w.minPips && computedTotal >= w.basePips) chosen = w;
        }
    } else {
        // Extreme / Soul / Paradoxical: summoned by Limit card Pips alone
        for (const w of WOUND_LEVELS) {
            if (w.level === 0) continue;
            if (computedLimit >= w.minPips) chosen = w;
        }
        if (rule.mode === 'limitOnlyShift1' && chosen.level > 0 && chosen.level < WOUND_LEVELS.length - 1) {
            chosen = WOUND_LEVELS[chosen.level + 1];
        }
    }

    const limitCard = Array.isArray(cards) && cards.length
        ? cards.reduce((best, cur) => ((parseInt(cur.pips ?? 0, 10) || 0) >= (parseInt(best.pips ?? 0, 10) || 0) ? cur : best), cards[0])
        : null;

    return {
        stakes: rule.type,
        level: chosen.level,
        name: chosen.name,
        pips: computedTotal,
        limitPips: computedLimit,
        suit: limitCard?.suit ?? 'Spades',
        freshness: 'Fresh'
    };
}

function getFacetBoonOnCharacter(character, facetName) {
    const meta = getFacetMeta(facetName);
    const key = meta?.FacetName || facetName;
    const stats = character?.facetweb?.Stats;
    if (Array.isArray(stats)) {
        for (const pair of stats) {
            if (!pair || typeof pair !== 'object') continue;
            if ((pair.Facet_Name === key || pair.Facet === key) && pair.Facet_Boon !== undefined) {
                return Number(pair.Facet_Boon);
            }
            if ((pair.Antifacet_Name === key || pair.Antifacet === key) && pair.Antifacet_Boon !== undefined) {
                return Number(pair.Antifacet_Boon);
            }
        }
    } else if (stats && typeof stats === 'object') {
        if (stats[key]?.Boon !== undefined) return Number(stats[key].Boon);
        if (typeof stats[key] === 'number') return stats[key];
    }
    if (character?.boons && character.boons[key] !== undefined) return Number(character.boons[key]);
    if (character?.boons && meta && character.boons[meta.FacetIndex] !== undefined) return Number(character.boons[meta.FacetIndex]);
    return 13;
}

function ensureCharacterSway(character) {
    if (!character.sway || typeof character.sway !== 'object') {
        character.sway = { Chi: 0, Yarn: 0, Twists: 0, 'Tao:Yin': 0, 'Tao:Yang': 0 };
    }
    return character.sway;
}

export function ensureCharacterStressBucket(character, dieId, boon = 13) {
    if (!character.stressState || typeof character.stressState !== 'object') {
        character.stressState = {};
    }
    const limits = character.stressLimits?.dice?.[dieId]
        || T13Stress.parseDiceLimits(defaultDiceForBoon(boon));
    if (!character.stressState[dieId]) {
        character.stressState[dieId] = {
            stress: 0,
            strains: 0,
            shocks: 0,
            maxStress: limits.maxStress,
            stressStrainLimit: limits.stressStrainLimit
        };
    } else {
        if (character.stressState[dieId].maxStress === undefined) {
            character.stressState[dieId].maxStress = limits.maxStress;
        }
        if (character.stressState[dieId].stressStrainLimit === undefined) {
            character.stressState[dieId].stressStrainLimit = limits.stressStrainLimit;
        }
    }
    return character.stressState[dieId];
}

export function mutateCharacterStressState(character, dieId, { boon = 13, stressDelta = 0, strainDelta = 0, shockDelta = 0 } = {}) {
    const bucket = ensureCharacterStressBucket(character, dieId, boon);
    let pendingShocks = shockDelta;

    if (stressDelta > 0) {
        if (bucket.stress >= bucket.maxStress) {
            pendingShocks += stressDelta;
        } else {
            bucket.stress += stressDelta;
            if (bucket.stress > bucket.maxStress) {
                const overflow = bucket.stress - bucket.maxStress;
                bucket.stress = bucket.maxStress;
                pendingShocks += overflow;
            }
        }
    } else if (stressDelta < 0) {
        bucket.stress = Math.max(0, bucket.stress + stressDelta);
    }

    if (strainDelta > 0) {
        for (let i = 0; i < strainDelta; i++) {
            if (bucket.strains >= bucket.stressStrainLimit) {
                pendingShocks += 1;
            } else {
                bucket.strains += 1;
            }
        }
    } else if (strainDelta < 0) {
        bucket.strains = Math.max(0, bucket.strains + strainDelta);
    }

    if (pendingShocks !== 0) {
        bucket.shocks = Math.max(0, (bucket.shocks || 0) + pendingShocks);
    }

    return bucket;
}

function makeErr(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
}

export function registerStage2Commands(session, deps = {}) {
    const {
        mountChildDescendant,
        unmountChildDescendant,
        applyHealingToCompositeTarget
    } = deps;
    registerStage26Commands(session, { drawFromSessionDeck, ensureSessionDeck });
    registerGainSystem(session);

    session.registerCommand('Session:ConfigureRules', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            state.ruleSettings = mergeRuleSettings(state.ruleSettings || createRuleSettings('full'), payload);
            emit('Session:RulesConfigured', { ruleSettings: clone(state.ruleSettings) }, 'public');
            return { ruleSettings: clone(state.ruleSettings) };
        }
    });

    // -------------------------------------------------------------------------
    // 2.1 Executable T13 Tests
    // -------------------------------------------------------------------------
    session.registerCommand('Test:Perform', {
        roles: ['player', 'referee', 'system'],
        handler: ({ session: s, state, actorId, actorRole, payload, emit }) => {
            const testType = String(payload.testType ?? payload.type ?? 'Dice').toLowerCase();
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const rules = state.ruleSettings || createRuleSettings('full');

            const character = payload.characterId ? state.characters[payload.characterId] : payload.character;
            if (payload.characterId && !character) {
                throw makeErr('NOT_FOUND', `Character '${payload.characterId}' not found.`);
            }
            if (character && !isAuthority && character.ownerActorId && character.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own character '${character.id}'.`);
            }

            const opts = payload.options || payload;
            const annex = resolveAnnexForTest(character, opts);
            const facetName = resolveActiveFacetForTest({ facet: opts.facet || 'Awe', annex });
            const boon = opts.boon ?? annex?.boon ?? getFacetBoonOnCharacter(character, facetName);
            const activeDieId = opts.dieId || (annex?.name ? `Annex:${annex.name}` : `Facet:${facetName}`);
            const rngInt = (min, max) => s.nextInt(min, max);
            let dramaTrigger = null;

            if (character) {
                if (character.shocked === true || character.unconscious === true) {
                    throw makeErr('CHARACTER_SHOCKED', `Character '${character.id}' is Shocked or Unconscious and cannot perform Tests.`);
                }
                const activeStressBucket = character.stressState?.[activeDieId] || character.stressState?.[`Facet:${facetName}`];
                if (activeStressBucket && (activeStressBucket.shocks || 0) > 0) {
                    throw makeErr('DIE_SHOCKED', `Die '${activeDieId}' is Shocked (${activeStressBucket.shocks} Shocks) and cannot be used until relieved or rolled.`);
                }
            }

            let result;
            if (testType === 'dice') {
                if (!isRuleEnabled(rules, 'diceTests')) {
                    throw makeErr('RULE_DISABLED', 'Dice Tests are disabled in the current Session rule settings.');
                }
                const strainBucket = character?.stressState?.[activeDieId] || character?.stressState?.[`Facet:${facetName}`];
                const activeStrains = strainBucket?.strains || 0;
                const strainScorePenalty = activeStrains > 0 ? -activeStrains : 0;
                const strainFlPenalty = activeStrains > 0 ? -1 : 0;

                result = resolveDiceTest({
                    facet: opts.facet || facetName,
                    trumpFacet: opts.trumpFacet ?? null,
                    boon,
                    mainDieStr: opts.mainDieStr ?? null,
                    proficiencies: opts.proficiencies ?? (annex?.proficiencies?.length || 1),
                    descendantBoon: opts.descendant?.masterAnnex?.boon ?? opts.descendantBoon ?? null,
                    descendantDieStr: opts.descendantDieStr ?? null,
                    strainDice: opts.strainDice ?? opts.strain ?? [],
                    extraDice: opts.extraDice ?? [],
                    difficulty: opts.difficulty ?? 0,
                    potency: opts.potency ?? 'Intrepid',
                    pool: opts.pool ?? false,
                    difficultyEffects: opts.difficultyEffects,
                    geometry: opts.geometry ?? character?.geometry ?? null,
                    scoreBonus: (opts.scoreBonus ?? 0) + strainScorePenalty,
                    annex,
                    ruleSettings: rules,
                    facetConfig: opts.facetConfig ?? rules.facetConfig ?? null,
                    rngInt
                });
                if (strainFlPenalty !== 0) {
                    result.finalLevel = (result.finalLevel ?? 0) + strainFlPenalty;
                    result.strainScorePenalty = strainScorePenalty;
                    result.strainFlPenalty = strainFlPenalty;
                }
                if (character && opts.swayBoost && rules.swayBoostStrain !== false) {
                    mutateCharacterStressState(character, activeDieId, { boon, strainDelta: 1 });
                    result.swayBoostStrainApplied = true;
                }
            } else if (testType === 'card') {
                if (!isRuleEnabled(rules, 'cardTests')) {
                    throw makeErr('RULE_DISABLED', 'Card Draw Tests are disabled in the current Session rule settings.');
                }
                let card = opts.card || null;
                if (!card) {
                    const drawn = drawFromSessionDeck(s, state, 1);
                    card = drawn[0];
                    if (card) state.deck.discardPile.push(card);
                }
                result = resolveCardDrawTest({
                    facet: opts.facet || facetName,
                    trumpFacet: opts.trumpFacet ?? null,
                    boon,
                    card,
                    difficulty: opts.difficulty ?? 10,
                    proficiencies: opts.proficiencies ?? annex?.proficiencies ?? [],
                    chiSpend: opts.chiSpend ?? 0,
                    stressGain: opts.stressGain ?? 0,
                    strainGain: opts.strainGain ?? 0,
                    shockGain: opts.shockGain ?? 0,
                    annex,
                    ruleSettings: rules,
                    facetConfig: opts.facetConfig ?? rules.facetConfig ?? null
                });
                result.complications = extractCardComplications(card);
                if (character && (opts.chiSpend || opts.stressGain || opts.strainGain || opts.shockGain)) {
                    const sway = ensureCharacterSway(character);
                    if (opts.chiSpend > 0) {
                        if ((sway.Chi || 0) < opts.chiSpend) {
                            throw makeErr('INSUFFICIENT_SWAY', 'Insufficient Chi for Card Test.');
                        }
                        sway.Chi -= opts.chiSpend;
                    }
                    const key = `Facet:${facetName}`;
                    mutateCharacterStressState(character, key, {
                        boon,
                        stressDelta: opts.stressGain || 0,
                        strainDelta: opts.strainGain || 0,
                        shockDelta: opts.shockGain || 0
                    });
                    if (payload.autoAddDramaDie !== false && isRuleEnabled(rules, 'dramaCards') && (opts.stressGain || opts.strainGain || opts.shockGain)) {
                        dramaTrigger = pushCharacterDramaDie(s, state, {
                            type: 'Character',
                            source: character.name || character.id,
                            characterId: character.id,
                            plotId: payload.plotId ?? null
                        }, emit);
                    }
                }
            } else if (testType === 'card-competitive') {
                if (!isRuleEnabled(rules, 'cardTests')) {
                    throw makeErr('RULE_DISABLED', 'Card Draw Tests are disabled in the current Session rule settings.');
                }
                const rawEntries = Array.isArray(opts.participants) ? opts.participants : [];
                if (rawEntries.length === 0) {
                    throw makeErr('INVALID_PARTICIPANTS', 'card-competitive requires options.participants.');
                }
                const preparedEntries = rawEntries.map(entry => {
                    const eChar = entry.characterId ? state.characters[entry.characterId] : null;
                    const eAnnex = resolveAnnexForTest(eChar, entry);
                    const eFacet = resolveActiveFacetForTest({ facet: entry.facet || facetName, annex: eAnnex });
                    const eBoon = entry.boon ?? eAnnex?.boon ?? (eChar ? getFacetBoonOnCharacter(eChar, eFacet) : boon);
                    let eCard = entry.card || null;
                    if (!eCard) {
                        const drawn = drawFromSessionDeck(s, state, 1);
                        eCard = drawn[0];
                        if (eCard) state.deck.discardPile.push(eCard);
                    }
                    if (eChar && payload.autoTriggerWyrdTarot !== false) {
                        triggerFaceDownWyrdTarotOnAction(state, eChar.id, emit);
                    }
                    return {
                        ...entry,
                        facet: eFacet,
                        trumpFacet: entry.trumpFacet ?? opts.trumpFacet ?? null,
                        boon: eBoon,
                        card: eCard,
                        difficulty: entry.difficulty ?? opts.difficulty ?? 10,
                        annex: eAnnex,
                        ruleSettings: rules,
                        facetConfig: entry.facetConfig ?? opts.facetConfig ?? rules.facetConfig ?? null
                    };
                });
                const ranked = resolveCompetitiveCardDrawTest(preparedEntries, {
                    placeBonuses: opts.placeBonuses ?? [1],
                    failureCutoffRank: opts.failureCutoffRank ?? null
                });
                result = {
                    type: 'CardCompetitive',
                    facet: facetName,
                    ranked
                };
            } else if (testType === 'value') {
                if (!isRuleEnabled(rules, 'valueTests')) {
                    throw makeErr('RULE_DISABLED', 'Value Tests are disabled in the current Session rule settings.');
                }
                result = resolveValueTest({
                    facet: opts.facet || facetName,
                    opposedFacet: opts.opposedFacet ?? null,
                    boon,
                    scaleModifier: character?.scaleModifier ?? opts.scaleModifier ?? 0,
                    actorValues: opts.actorValues ?? null,
                    actorValue: opts.actorValue ?? null,
                    opponentValue: opts.opponentValue ?? null,
                    difficulty: opts.difficulty ?? 0,
                    difficultyAsBoon: Boolean(opts.difficultyAsBoon),
                    difficultyAsScore: opts.difficultyAsScore ?? null,
                    rawDifficultyValue: Boolean(opts.rawDifficultyValue),
                    method: opts.method ?? 'direct',
                    geometry: opts.geometry ?? character?.geometry ?? null,
                    annex,
                    ruleSettings: rules,
                    facetConfig: opts.facetConfig ?? rules.facetConfig ?? null,
                    rngInt
                });
            } else {
                throw makeErr('INVALID_TEST_TYPE', `Unsupported Test type '${testType}'.`);
            }

            if (character && payload.autoTriggerWyrdTarot !== false) {
                const flipped = triggerFaceDownWyrdTarotOnAction(state, character.id, emit);
                if (flipped) result.wyrdTarotTriggered = flipped;
            }
            if (dramaTrigger) result.dramaDieAdded = dramaTrigger;

            emit('Test:Resolved', {
                characterId: character?.id ?? null,
                actorId,
                testType,
                usedDescendantId: opts.usedDescendantId ?? opts.descendant?.id ?? null,
                paidRangeCost: Boolean(opts.paidRangeCost),
                usedRangeNimbed: Boolean(opts.usedRangeNimbed),
                result
            }, 'public');
            return result;
        }
    });

    // -------------------------------------------------------------------------
    // 2.2 Deck, Hands, Reserves & Context-Preserving Card Triggers
    // -------------------------------------------------------------------------
    session.registerCommand('Deck:Initialize', {
        roles: ['referee', 'system'],
        handler: ({ session: s, state, payload, emit }) => {
            const playerCount = payload.playerCount
                ?? Math.max(1, Object.values(state.actors).filter(a => a.role === 'player').length);
            const deckCount = payload.deckCount ?? (1 + Math.max(1, Math.ceil(playerCount / 4)));
            const cards = Array.isArray(payload.cards) && payload.cards.length
                ? clone(payload.cards)
                : buildStandardSessionDeck(deckCount);
            state.deck = {
                deckCount,
                drawPile: shuffleWithSession(s, cards),
                discardPile: []
            };
            emit('Deck:Initialized', { deckCount, cardCount: state.deck.drawPile.length }, 'public');
            return { deckCount, cardCount: state.deck.drawPile.length };
        }
    });

    session.registerCommand('Card:Draw', {
        roles: ['referee', 'system'],
        handler: ({ session: s, state, payload, emit }) => {
            const targetActorId = String(payload.targetActorId ?? '');
            if (!targetActorId || !state.actors[targetActorId]) {
                throw makeErr('INVALID_TARGET', `Target actor '${targetActorId}' is not registered.`);
            }
            const count = Math.max(1, Math.trunc(payload.count ?? 1));
            const cardContext = payload.cardContext || 'Ordeal';
            const cards = drawFromSessionDeck(s, state, count);
            if (!Array.isArray(state.privateHands[targetActorId])) state.privateHands[targetActorId] = [];
            state.privateHands[targetActorId].push(...cards);
            state.publicHandCounts[targetActorId] = state.privateHands[targetActorId].length;

            emit('Card:DrawnPrivate', { targetActorId, cards, cardContext }, ['referee', `player:${targetActorId}`]);
            emit('Card:HandCountChanged', { targetActorId, added: cards.length, totalHandCount: state.publicHandCounts[targetActorId], cardContext }, 'public');
            return { targetActorId, drawnCount: cards.length, totalHandCount: state.publicHandCounts[targetActorId], cardContext };
        }
    });

    session.registerCommand('Card:Prepare', {
        roles: ['player', 'referee', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const ownerId = isAuthority && payload.ownerId ? String(payload.ownerId) : actorId;
            const cardId = String(payload.cardId ?? '');
            const cardContext = payload.cardContext || 'Ordeal';
            const reserveType = payload.reserveType === 'style' ? 'style' : 'prepared';
            const styleName = String(payload.styleName || 'Default');

            const hand = state.privateHands[ownerId] || [];
            const ordealPool = state.table?.activeOrdeal?.participants?.[ownerId]?.ordealPool || [];
            let card = null;
            let idx = hand.findIndex(c => c.id === cardId);
            if (idx !== -1) {
                card = hand.splice(idx, 1)[0];
                state.publicHandCounts[ownerId] = hand.length;
            } else {
                idx = ordealPool.findIndex(c => c.id === cardId);
                if (idx !== -1) card = ordealPool.splice(idx, 1)[0];
            }
            if (!card) {
                throw makeErr('CARD_NOT_FOUND', `Card '${cardId}' not found in hand or pool for '${ownerId}'.`);
            }

            if (reserveType === 'style') {
                if (!state.styleReserves[ownerId]) state.styleReserves[ownerId] = {};
                if (!state.styleReserves[ownerId][styleName]) state.styleReserves[ownerId][styleName] = [];
                state.styleReserves[ownerId][styleName].push(card);
            } else {
                if (!state.preparedReserves[ownerId]) state.preparedReserves[ownerId] = [];
                state.preparedReserves[ownerId].push(card);
            }

            emit('Card:Prepared', {
                ownerId,
                characterId: payload.characterId ?? null,
                card,
                reserveType,
                styleName,
                cardContext,
                targetIsAlly: Boolean(payload.targetIsAlly)
            }, 'public');
            return { ownerId, cardId: card.id, reserveType, styleName, cardContext };
        }
    });

    session.registerCommand('Card:Play', {
        roles: ['player', 'referee', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const ownerId = isAuthority && payload.ownerId ? String(payload.ownerId) : actorId;
            const cardId = String(payload.cardId ?? '');
            const cardContext = payload.cardContext || 'Ordeal';
            ensureSessionDeck({ nextInt: () => 0 }, state);

            let card = null;
            const hand = state.privateHands[ownerId] || [];
            const handIdx = hand.findIndex(c => c.id === cardId);
            if (handIdx !== -1) {
                card = hand.splice(handIdx, 1)[0];
                state.publicHandCounts[ownerId] = hand.length;
            }
            if (!card && state.preparedReserves?.[ownerId]) {
                const idx = state.preparedReserves[ownerId].findIndex(c => c.id === cardId);
                if (idx !== -1) card = state.preparedReserves[ownerId].splice(idx, 1)[0];
            }
            if (!card && state.styleReserves?.[ownerId]) {
                for (const cards of Object.values(state.styleReserves[ownerId])) {
                    const idx = cards.findIndex(c => c.id === cardId);
                    if (idx !== -1) { card = cards.splice(idx, 1)[0]; break; }
                }
            }
            if (!card) {
                throw makeErr('CARD_NOT_FOUND', `Card '${cardId}' not owned by '${ownerId}'.`);
            }

            if (!payload.retainInPlay) {
                state.deck.discardPile.push(card);
            }
            emit('Card:Played', { ownerId, card, cardContext, effect: payload.effect ?? null }, 'public');
            return { ownerId, card, cardContext };
        }
    });

    session.registerCommand('Card:Discard', {
        roles: ['player', 'referee', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const ownerId = isAuthority && payload.ownerId ? String(payload.ownerId) : actorId;
            const cardIds = Array.isArray(payload.cardIds) ? payload.cardIds : [payload.cardId];
            const cardContext = payload.cardContext || 'Ordeal';
            if (!state.deck) state.deck = { drawPile: [], discardPile: [], deckCount: 0 };

            const discarded = [];
            for (const cid of cardIds) {
                const hand = state.privateHands[ownerId] || [];
                const idx = hand.findIndex(c => c.id === cid);
                if (idx === -1) throw makeErr('CARD_NOT_FOUND', `Card '${cid}' not in hand for '${ownerId}'.`);
                const card = hand.splice(idx, 1)[0];
                state.publicHandCounts[ownerId] = hand.length;
                state.deck.discardPile.push(card);
                discarded.push(card);
            }
            emit('Card:Discarded', {
                ownerId,
                characterId: payload.characterId ?? null,
                discarded,
                cardContext,
                keptCard: payload.keptCard ? clone(payload.keptCard) : null,
                discardedLowerCard: Boolean(payload.discardedLowerCard)
            }, 'public');
            return { ownerId, discardedCount: discarded.length, cardContext };
        }
    });

    // -------------------------------------------------------------------------
    // 2.3 Authoritative Ordeal State Machine
    // -------------------------------------------------------------------------
    session.registerCommand('Ordeal:Start', {
        roles: ['referee', 'system'],
        handler: ({ session: s, state, payload, emit }) => {
            if (state.table?.activeOrdeal && state.table.activeOrdeal.status === 'Active') {
                throw makeErr('ORDEAL_ALREADY_ACTIVE', 'An Ordeal is already active.');
            }
            const stakesRule = getStakesRule(payload.stakes || 'Low');
            if (!stakesRule) throw makeErr('INVALID_STAKES', `Unknown Stakes '${payload.stakes}'.`);

            const numStages = Math.max(1, Math.trunc(payload.numStages ?? 3));
            const terrain = payload.terrain || 'Closed';
            const participantIds = Array.isArray(payload.participants) && payload.participants.length
                ? payload.participants.map(String)
                : Object.values(state.actors).filter(a => a.role === 'player').map(a => a.id);

            ensureSessionDeck(s, state);
            const participants = {};
            const profCounts = payload.proficiencies || {};

            const rules = state.ruleSettings || createRuleSettings('full');
            const zeroProfRule = isRuleEnabled(rules, 'ordealZeroProficiencyRule');
            const sidesMap = payload.sides && typeof payload.sides === 'object' ? payload.sides : {};

            for (const pid of participantIds) {
                const pCount = Math.max(0, Math.trunc(profCounts[pid] ?? 1));
                let drawCount = 1;
                if (pCount === 0) {
                    const baseDraw = Number(payload.baseZeroProfDraw ?? 1);
                    drawCount = zeroProfRule ? Math.max(1, Math.floor(baseDraw / 2)) : baseDraw;
                } else if (pCount === 1) {
                    drawCount = 1;
                } else {
                    const dieCount = Math.min(3, pCount - 1);
                    let profScore = 0;
                    for (let i = 0; i < dieCount; i++) profScore += s.rollDie(6);
                    drawCount = profScore <= 1 ? 1 : Math.max(1, Number(T13Boons.getBoonReduced(profScore)) || 1);
                }
                const initialPool = drawFromSessionDeck(s, state, drawCount);
                participants[pid] = {
                    actorId: pid,
                    side: String(sidesMap[pid] || 'players'),
                    proficiencyCount: pCount,
                    drawCount,
                    ordealPool: initialPool,
                    rt: 0,
                    grt: 0,
                    stageIndex: 0,
                    hasHalfCard: pCount === 0,
                    phaseRestriction: (zeroProfRule && pCount === 0) ? 1 : null
                };
            }

            const wildPool = drawFromSessionDeck(s, state, stakesRule.wildPool);
            const stages = Array.from({ length: numStages }, (_, idx) => ({
                index: idx,
                type: payload.stageTypes?.[idx] || 'Standard',
                difficulty: null,
                difficultyRatio: null,
                progress: 0,
                cards: [],
                obstacles: [],
                isComplete: false
            }));

            const ordeal = {
                id: String(payload.id ?? `ordeal-${s.revision + 1}`),
                type: payload.type || 'Generic',
                stakes: stakesRule.type,
                wildPoolSize: stakesRule.wildPool,
                terrain,
                strictWildTricks: Boolean(payload.strictWildTricks),
                status: 'Active',
                currentStageIndex: 0,
                roundNumber: 1,
                phaseNumber: 1,
                roundComplete: false,
                stages,
                wildPool,
                participants,
                tideOfBattle: isRuleEnabled(rules, 'ordealTideOfBattle')
                    ? { tally: 0, winnerSide: null, roundScores: {}, roundWinners: [] }
                    : null
            };

            state.table.activeOrdeal = ordeal;
            emit('Ordeal:Started', { ordeal: clone(ordeal) }, 'public');
            return { ordealId: ordeal.id, stakes: ordeal.stakes, wildPoolCount: wildPool.length };
        }
    });

    session.registerCommand('Ordeal:DrawStage', {
        roles: ['referee', 'system'],
        handler: ({ session: s, state, payload, emit }) => {
            const ordeal = state.table?.activeOrdeal;
            if (!ordeal || ordeal.status !== 'Active') {
                throw makeErr('NO_ACTIVE_ORDEAL', 'No active Ordeal.');
            }
            const stageIndex = Math.trunc(payload.stageIndex ?? ordeal.currentStageIndex);
            const stage = ordeal.stages[stageIndex];
            if (!stage) throw makeErr('INVALID_STAGE', `Stage index ${stageIndex} out of range.`);

            let cards = Array.isArray(payload.cards) ? clone(payload.cards) : null;
            if (!cards) {
                const count = Math.max(1, Math.min(3, Math.trunc(payload.cardCount ?? 2)));
                cards = drawFromSessionDeck(s, state, count);
            }
            if (cards.length < 1 || cards.length > 3) {
                throw makeErr('INVALID_STAGE_CARDS', 'Stage Difficulty requires 1 to 3 cards.');
            }

            stage.cards = cards;
            stage.difficulty = sumPips(cards);
            stage.difficultyRatio = stageDifficultyRatio(cards);
            ordeal.currentStageIndex = stageIndex;

            if (Array.isArray(payload.obstacles)) {
                for (const obs of payload.obstacles) {
                    const typeCard = obs.typeCard || drawFromSessionDeck(s, state, 1)[0];
                    const diffCards = Array.isArray(obs.difficultyCards) && obs.difficultyCards.length
                        ? clone(obs.difficultyCards)
                        : drawFromSessionDeck(s, state, 1);
                    if (diffCards.length < 1 || diffCards.length > 3) {
                        throw makeErr('INVALID_OBSTACLE_CARDS', 'Obstacle difficulty requires 1 to 3 cards.');
                    }
                    const built = {
                        id: obs.id || `obs-${stageIndex}-${stage.obstacles.length + 1}`,
                        name: obs.name || typeCard.name,
                        suit: typeCard.suit,
                        type: suitTheme(typeCard.suit),
                        difficulty: sumPips(diffCards),
                        resolved: false
                    };
                    if (obs.hidden) {
                        if (!state.refereeSecrets.hiddenObstacles) state.refereeSecrets.hiddenObstacles = {};
                        if (!state.refereeSecrets.hiddenObstacles[stageIndex]) state.refereeSecrets.hiddenObstacles[stageIndex] = [];
                        state.refereeSecrets.hiddenObstacles[stageIndex].push(built);
                        emit('Ordeal:HiddenObstacleAdded', { stageIndex, obstacle: built }, 'referee');
                    } else {
                        stage.obstacles.push(built);
                    }
                }
            }

            emit('Ordeal:StageDrawn', { stageIndex, stage: clone(stage) }, 'public');
            return { stageIndex, difficulty: stage.difficulty, difficultyRatio: stage.difficultyRatio };
        }
    });

    session.registerCommand('Ordeal:PlayCards', {
        roles: ['player', 'referee', 'system'],
        handler: ({ session: s, state, actorId, actorRole, payload, emit }) => {
            const ordeal = state.table?.activeOrdeal;
            if (!ordeal || ordeal.status !== 'Active') {
                throw makeErr('NO_ACTIVE_ORDEAL', 'No active Ordeal.');
            }
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const participantId = isAuthority && payload.actorId ? String(payload.actorId) : actorId;
            const participant = ordeal.participants[participantId];
            if (!participant) {
                throw makeErr('NOT_PARTICIPANT', `'${participantId}' is not a participant in the active Ordeal.`);
            }

            const rules = state.ruleSettings || createRuleSettings('full');
            const actionType = payload.actionType || 'full';
            if (isRuleEnabled(rules, 'ordealZeroProficiencyRule') && participant.phaseRestriction === 1 && ordeal.phaseNumber === 1) {
                throw makeErr('ZERO_PROFICIENCY_PHASE_RESTRICTED', `Participant '${participantId}' has 0 Proficiencies and is blocked in Phase 1 (may play in Phase 2+).`);
            }
            if (participant.grt > 0 && !payload.spendStrain) {
                throw makeErr('IN_GRT', `Participant '${participantId}' has ${participant.grt} GRT remaining.`);
            }

            ensureSessionDeck(s, state);
            let drawn = [];
            if (actionType === 'full' || actionType === 'half-wait') {
                const rawDraw = actionType === 'half-wait' ? Math.max(1, Math.trunc(payload.drawCount ?? 1)) : Math.max(0, Math.trunc(payload.drawCount ?? 1));
                const drawCount = (isRuleEnabled(rules, 'ordealZeroProficiencyRule') && participant.hasHalfCard && rawDraw > 1)
                    ? Math.max(1, Math.floor(rawDraw / 2))
                    : rawDraw;
                if (drawCount > 0) {
                    drawn = drawFromSessionDeck(s, state, drawCount);
                    participant.ordealPool.push(...drawn);
                }
            }

            const played = [];
            const playCardIds = Array.isArray(payload.playCardIds) ? payload.playCardIds : [];
            for (const cid of playCardIds) {
                const idx = participant.ordealPool.findIndex(c => c.id === cid);
                if (idx === -1) throw makeErr('CARD_NOT_IN_POOL', `Card '${cid}' not in Ordeal Pool.`);
                const card = participant.ordealPool.splice(idx, 1)[0];
                played.push(card);
                state.deck.discardPile.push(card);
            }

            const wildClaimed = [];
            const wildCardIds = Array.isArray(payload.wildCardIds) ? payload.wildCardIds : [];
            for (const wid of wildCardIds) {
                const idx = ordeal.wildPool.findIndex(c => c.id === wid);
                if (idx === -1) throw makeErr('WILD_CARD_MISSING', `Wild Pool card '${wid}' not available.`);
                const card = ordeal.wildPool.splice(idx, 1)[0];
                wildClaimed.push(card);
                state.deck.discardPile.push(card);
            }

            const allPlayed = [...played, ...wildClaimed];
            const trickInfo = detectOrdealTricks(played, wildClaimed, {
                trumpSuit: payload.trumpSuit ?? null,
                allowTrumpShift: Boolean(payload.allowTrumpShift)
            });
            if ((payload.validateWildTrick === true || ordeal.strictWildTricks === true) && !trickInfo.wildPoolTrickValid) {
                throw makeErr('INVALID_WILD_TRICK', 'Claimed Wild Pool cards must form a valid Ordeal Trick with played cards.');
            }

            let narrativeTrickResult = null;
            if (payload.applyNarrativeTrick) {
                const chosenTrick = String(payload.applyNarrativeTrick);
                if (!trickInfo.unlockedNarrativeTricks.includes(chosenTrick)) {
                    throw makeErr('INVALID_NARRATIVE_TRICK', `Narrative Trick '${chosenTrick}' is not unlocked by played cards.`);
                }
                const trickTargetId = String(payload.trickTargetId ?? payload.characterId ?? participantId);
                const trickSelfId = String(payload.characterId ?? Object.values(state.characters || {}).find(c => c.ownerActorId === participantId)?.id ?? participantId);

                if (chosenTrick === 'Promise') {
                    const wtCard = allPlayed[0];
                    const wtRes = applyWyrdTarotPlay({
                        session: s,
                        state,
                        card: wtCard,
                        ownerId: participantId,
                        targetEntityId: trickTargetId,
                        orientation: payload.trickOrientation || 'normal',
                        faceDown: Boolean(payload.trickFaceDown),
                        promised: Boolean(payload.promised),
                        emit
                    });
                    narrativeTrickResult = { type: 'Promise', targetEntityId: trickTargetId, wyrdTarot: wtRes };
                } else if (chosenTrick === 'Karmic Shift') {
                    const cardTarget = allPlayed[0];
                    const cardSelf = allPlayed[1] || allPlayed[0];
                    const resTarget = applyWyrdTarotPlay({
                        session: s,
                        state,
                        card: cardTarget,
                        ownerId: participantId,
                        targetEntityId: trickTargetId,
                        orientation: payload.targetOrientation || 'crossed',
                        emit
                    });
                    const resSelf = applyWyrdTarotPlay({
                        session: s,
                        state,
                        card: cardSelf,
                        ownerId: participantId,
                        targetEntityId: trickSelfId,
                        orientation: payload.selfOrientation || 'normal',
                        emit
                    });
                    narrativeTrickResult = { type: 'Karmic Shift', target: resTarget, self: resSelf };
                } else if (chosenTrick === 'Plight') {
                    if (!Array.isArray(state.yarnWeaves)) state.yarnWeaves = [];
                    const plightWeave = {
                        id: `yarn-plight-${s.revision + 1}`,
                        kind: 'Plight',
                        actorId: participantId,
                        targetEntityId: trickTargetId,
                        cards: [
                            { card: clone(allPlayed[0]), role: 'History' },
                            { card: clone(allPlayed[1]), role: 'Situation' },
                            { card: clone(allPlayed[2]), role: 'Solution' }
                        ]
                    };
                    state.yarnWeaves.push(plightWeave);
                    emit('Yarn:PlightCreated', { weave: clone(plightWeave) }, 'public');
                    narrativeTrickResult = { type: 'Plight', weave: plightWeave };
                } else if (chosenTrick === 'Discord' || chosenTrick === 'Geas' || chosenTrick === 'Schism') {
                    const plotId = `plot-${chosenTrick.toLowerCase()}-${s.revision + 1}`;
                    const plot = {
                        id: plotId,
                        title: `${chosenTrick} (${trickTargetId})`,
                        kind: chosenTrick,
                        status: 'Active',
                        dominantSide: participantId,
                        pressedSide: trickTargetId,
                        internalized: chosenTrick === 'Schism',
                        hasSignificator: allPlayed.length === 5 || allPlayed.length >= 10,
                        cards: clone(allPlayed)
                    };
                    state.plots[plotId] = plot;
                    if (chosenTrick === 'Geas' && payload.addDoomedHitch && state.characters[trickTargetId]) {
                        const tChar = state.characters[trickTargetId];
                        if (!Array.isArray(tChar.hitches)) tChar.hitches = [];
                        tChar.hitches.push({
                            id: `hitch-geas-${s.revision + 1}`,
                            facet: 'Wyrd',
                            bane: 6,
                            tier: 'Flaw',
                            name: 'Doomed (Geas)',
                            triggered: true
                        });
                    }
                    emit('Plot:CreatedFromTrick', { trick: chosenTrick, plot: clone(plot) }, 'public');
                    narrativeTrickResult = { type: chosenTrick, plot: clone(plot) };
                } else if (chosenTrick === 'Advantage') {
                    narrativeTrickResult = { type: 'Advantage', bonusSuccessLevels: 1 };
                }
            }

            let totalPips = sumPips(allPlayed);
            if (payload.trumpSuit && isRuleEnabled(rules, 'cardSuitAlignment')) {
                const tId = SUIT_ID_BY_NAME[String(payload.trumpSuit)] ?? 0;
                for (const c of allPlayed) {
                    const cId = c.suitId ?? SUIT_ID_BY_NAME[String(c.suit)] ?? 0;
                    if (cId === tId || cId === 0) totalPips += 2;
                }
            }
            if (isRuleEnabled(rules, 'ordealZeroProficiencyRule') && participant.hasHalfCard) {
                totalPips = Math.floor(totalPips / 2);
            }

            // Facet / Annex Critical & Fumble card detection on played cards
            const targetCharForCrit = payload.characterId
                ? state.characters[payload.characterId]
                : Object.values(state.characters || {}).find(c => c.ownerActorId === participantId);
            const activeAnnex = resolveAnnexForTest(targetCharForCrit, payload);
            const critFacet = resolveActiveFacetForTest({ facet: payload.facet || payload.trumpFacet || 'Trial', annex: activeAnnex });
            const facetSpec = getFacetCriticalFumble(critFacet);
            const criticals = [];
            const fumbles = [];
            if (facetSpec) {
                for (const c of allPlayed) {
                    if (isRuleEnabled(rules, 'cardCriticals') && doesCardMatchFacetSpec(c, facetSpec.critical)) {
                        criticals.push({
                            cardId: c.id ?? null,
                            facet: facetSpec.facet,
                            name: facetSpec.critical.name,
                            cardLabel: facetSpec.critical.cardLabel,
                            text: facetSpec.critical.text
                        });
                    }
                    if (isRuleEnabled(rules, 'cardFumbles') && doesCardMatchFacetSpec(c, facetSpec.fumble)) {
                        fumbles.push({
                            cardId: c.id ?? null,
                            facet: facetSpec.facet,
                            name: facetSpec.fumble.name,
                            cardLabel: facetSpec.fumble.cardLabel,
                            text: facetSpec.fumble.text
                        });
                    }
                }
            }

            // Size Shift between differing entity sizes (docs/rules/Wounds.md:224-256)
            let sizeShift = null;
            if (isRuleEnabled(rules, 'descendantSizeShift')) {
                const aSize = payload.attackerSize ?? resolveEntitySize(state, payload.attackerId ?? payload.characterId) ?? null;
                const tSize = payload.targetSize ?? resolveEntitySize(state, payload.targetId ?? payload.targetLocationId ?? payload.targetDescendantId) ?? null;
                if (aSize !== null && tSize !== null) {
                    sizeShift = calculateSizeShift(aSize, tSize);
                    if (sizeShift.pipShift !== 0) {
                        totalPips = Math.max(0, totalPips + sizeShift.pipShift);
                    }
                }
            }

            const rtPaidPips = Math.max(0, Math.trunc(payload.payRtPips ?? 0));
            const grtPaidPips = Math.max(0, Math.trunc(payload.payGrtPips ?? 0));
            const costUsed = rtPaidPips + grtPaidPips;
            if (costUsed > totalPips) {
                throw makeErr('INSUFFICIENT_PIPS', 'RT/GRT paydown pips exceed played card pips.');
            }
            if (rtPaidPips > 0) participant.rt = Math.max(0, participant.rt - rtPaidPips);
            if (grtPaidPips > 0) participant.grt = Math.max(0, participant.grt - Math.floor(grtPaidPips / 5));

            const actionPips = totalPips - costUsed;
            const stage = ordeal.stages[ordeal.currentStageIndex];
            if (stage && payload.applyToStage !== false) {
                stage.progress += actionPips;
                if (stage.difficulty !== null && stage.progress >= stage.difficulty) {
                    stage.isComplete = true;
                }
            }
            if (stage && payload.obstacleIndex !== undefined) {
                const obs = stage.obstacles[payload.obstacleIndex];
                if (obs && actionPips >= obs.difficulty) obs.resolved = true;
            }

            if (ordeal.tideOfBattle && isRuleEnabled(rules, 'ordealTideOfBattle')) {
                const side = String(payload.side || participant.side || 'players');
                ordeal.tideOfBattle.roundScores[side] = (ordeal.tideOfBattle.roundScores[side] || 0) + actionPips;
            }

            if (actionType === 'full') {
                participant.rt += Math.max(0, Math.trunc(payload.actionRt ?? 0));
                const extraCards = Math.max(0, played.length - 1);
                participant.grt += Math.max(0, Math.trunc(payload.actionGrt ?? extraCards));
            }

            const targetChar = targetCharForCrit;

            let wyrdTarotTriggered = null;
            if (payload.autoTriggerWyrdTarot !== false) {
                wyrdTarotTriggered = triggerFaceDownWyrdTarotOnAction(state, targetChar?.id || participantId, emit);
            }

            let trimmedCount = 0;
            let poolLimit = null;
            if (targetChar) {
                const activeHitches = (targetChar.hitches || []).filter(h => !h.resolved).length;
                const rawScale = targetChar.scale ?? targetChar.scaleModifier;
                const scaleVal = (rawScale !== undefined && rawScale !== null && Number.isFinite(Number(rawScale)))
                    ? Number(rawScale)
                    : 0;
                poolLimit = Math.max(0, scaleVal + activeHitches);
                if (payload.enforcePoolLimit && participant.ordealPool.length > poolLimit) {
                    const excess = participant.ordealPool.splice(poolLimit);
                    trimmedCount = excess.length;
                    state.deck.discardPile.push(...excess);
                }
            }

            if (ordeal.wildPool.length === 0 || state.deck.drawPile.length === 0) {
                ordeal.roundComplete = true;
            }

            const previousPlayedCard = ordeal.lastPlayedCard ?? null;
            if (allPlayed.length > 0) {
                ordeal.lastPlayedCard = clone(allPlayed[allPlayed.length - 1]);
            }

            emit('Ordeal:CardsPlayed', {
                actorId: participantId,
                characterId: targetChar?.id ?? payload.characterId ?? null,
                actionType,
                intent: payload.intent ?? null,
                targetActorId: payload.targetActorId ?? null,
                targetCharacterId: payload.targetCharacterId ?? null,
                targetIsAlly: Boolean(payload.targetIsAlly),
                usedDescendantId: payload.usedDescendantId ?? null,
                paidRangeCost: Boolean(payload.paidRangeCost),
                usedRangeNimbed: Boolean(payload.usedRangeNimbed),
                tags: Array.isArray(payload.tags) ? [...payload.tags] : [],
                previousPlayedCard,
                drawnCount: drawn.length,
                played: allPlayed,
                totalPips,
                actionPips,
                rt: participant.rt,
                grt: participant.grt,
                tricks: trickInfo.tricks,
                unlockedNarrativeTricks: trickInfo.unlockedNarrativeTricks,
                wildPoolTrickValid: trickInfo.wildPoolTrickValid,
                narrativeTrickResult,
                wyrdTarotTriggered,
                criticals,
                fumbles,
                sizeShift,
                poolLimit,
                trimmedCount,
                roundComplete: ordeal.roundComplete,
                stageComplete: stage?.isComplete ?? false
            }, 'public');

            return {
                totalPips,
                actionPips,
                rt: participant.rt,
                grt: participant.grt,
                tricks: trickInfo.tricks,
                unlockedNarrativeTricks: trickInfo.unlockedNarrativeTricks,
                wildPoolTrickValid: trickInfo.wildPoolTrickValid,
                narrativeTrickResult,
                wyrdTarotTriggered,
                criticals,
                fumbles,
                sizeShift,
                poolLimit,
                trimmedCount,
                roundComplete: ordeal.roundComplete,
                stageComplete: stage?.isComplete ?? false
            };
        }
    });

    session.registerCommand('Ordeal:AdvancePhase', {
        roles: ['referee', 'system'],
        handler: ({ state, emit }) => {
            const ordeal = state.table?.activeOrdeal;
            if (!ordeal || ordeal.status !== 'Active') throw makeErr('NO_ACTIVE_ORDEAL', 'No active Ordeal.');
            ordeal.phaseNumber += 1;
            for (const p of Object.values(ordeal.participants)) {
                if (p.rt > 0) p.rt -= 1;
                if (p.grt > 0) p.grt -= 1;
            }
            emit('Ordeal:PhaseAdvanced', { phaseNumber: ordeal.phaseNumber }, 'public');
            return { phaseNumber: ordeal.phaseNumber };
        }
    });

    session.registerCommand('Ordeal:AdvanceRound', {
        roles: ['referee', 'system'],
        handler: ({ session: s, state, payload, emit }) => {
            const ordeal = state.table?.activeOrdeal;
            if (!ordeal || ordeal.status !== 'Active') throw makeErr('NO_ACTIVE_ORDEAL', 'No active Ordeal.');
            const rules = state.ruleSettings || createRuleSettings('full');

            ensureSessionDeck(s, state);
            if (ordeal.wildPool.length > 0) {
                state.deck.discardPile.push(...ordeal.wildPool.splice(0, ordeal.wildPool.length));
            }

            // Record Tide of Battle for the completed round (docs/rules/Ordeals.md:135-168)
            let roundWinner = null;
            if (ordeal.tideOfBattle && isRuleEnabled(rules, 'ordealTideOfBattle')) {
                const scores = ordeal.tideOfBattle.roundScores || {};
                const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
                if (entries.length > 0 && entries[0][1] > (entries[1]?.[1] ?? -1)) {
                    roundWinner = entries[0][0];
                    ordeal.tideOfBattle.roundWinners.push({ round: ordeal.roundNumber, winner: roundWinner, scores: { ...scores } });
                    ordeal.tideOfBattle.tally += roundWinner === 'players' ? 1 : -1;
                    ordeal.tideOfBattle.winnerSide = ordeal.tideOfBattle.tally > 0 ? 'players' : (ordeal.tideOfBattle.tally < 0 ? 'opposition' : 'tied');
                }
                ordeal.tideOfBattle.roundScores = {};
            }

            // Reduce each Ordeal Pool (Score/Reduced Boon of pool size), clear RT/GRT, and optionally draw next-round cards
            const roundDraws = {};
            for (const [pid, p] of Object.entries(ordeal.participants)) {
                p.rt = 0;
                p.grt = 0;
                const poolLen = p.ordealPool.length;
                if (poolLen > 1) {
                    const keepCount = Math.max(1, Math.min(poolLen, Number(T13Boons.getBoonReduced(poolLen)) || 1));
                    const discarded = p.ordealPool.splice(keepCount);
                    if (discarded.length) state.deck.discardPile.push(...discarded);
                }
                if (isRuleEnabled(rules, 'ordealRoundDraw') && payload.drawNextRoundCards !== false) {
                    const pCount = Math.max(0, Math.trunc(p.proficiencyCount ?? 1));
                    let drawCount = 1;
                    if (pCount >= 2) {
                        const dieCount = Math.min(3, pCount - 1);
                        let profScore = 0;
                        for (let i = 0; i < dieCount; i++) profScore += s.rollDie(6);
                        drawCount = profScore <= 1 ? 1 : Math.max(1, Number(T13Boons.getBoonReduced(profScore)) || 1);
                    }
                    const nextCards = drawFromSessionDeck(s, state, drawCount);
                    p.ordealPool.push(...nextCards);
                    roundDraws[pid] = nextCards.length;
                }
                // Apply Fresh -> Untreated transition to participant's characters at end of Round (docs/rules/Wounds.md)
                for (const char of Object.values(state.characters)) {
                    if (char.ownerActorId === pid && Array.isArray(char.wounds)) {
                        for (const w of char.wounds) {
                            if (w.freshness === 'Fresh') w.freshness = 'Untreated';
                        }
                    }
                }
            }
            for (const col of [state.descendants, state.locations]) {
                for (const entity of Object.values(col || {})) {
                    if (Array.isArray(entity.wounds)) {
                        for (const w of entity.wounds) {
                            if (w.freshness === 'Fresh') w.freshness = 'Untreated';
                        }
                    }
                }
            }

            if (payload.advanceStage && ordeal.currentStageIndex < ordeal.stages.length - 1) {
                ordeal.currentStageIndex += 1;
            }
            ordeal.roundNumber += 1;
            ordeal.phaseNumber = 1;
            ordeal.roundComplete = false;
            ordeal.wildPool = drawFromSessionDeck(s, state, ordeal.wildPoolSize);

            emit('Ordeal:RoundAdvanced', {
                roundNumber: ordeal.roundNumber,
                wildPool: clone(ordeal.wildPool),
                currentStageIndex: ordeal.currentStageIndex,
                roundDraws,
                roundWinner,
                tideOfBattle: clone(ordeal.tideOfBattle)
            }, 'public');
            return {
                roundNumber: ordeal.roundNumber,
                wildPoolCount: ordeal.wildPool.length,
                roundDraws,
                roundWinner,
                tideOfBattle: clone(ordeal.tideOfBattle)
            };
        }
    });

    session.registerCommand('Ordeal:Resolve', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const ordeal = state.table?.activeOrdeal;
            if (!ordeal) throw makeErr('NO_ACTIVE_ORDEAL', 'No active Ordeal.');
            ordeal.status = 'Resolved';
            ordeal.outcome = payload.outcome || 'Completed';
            if (!Array.isArray(state.table.ordealHistory)) state.table.ordealHistory = [];
            const summary = {
                id: ordeal.id,
                type: ordeal.type,
                stakes: ordeal.stakes,
                outcome: ordeal.outcome,
                roundsCompleted: ordeal.roundNumber
            };
            state.table.ordealHistory.push(summary);
            state.table.activeOrdeal = null;
            emit('Ordeal:Resolved', summary, 'public');
            return summary;
        }
    });

    // -------------------------------------------------------------------------
    // 2.4 Quest Spreads, Plots, I-Ching Gains, Hitches, Wounds & Sway
    // -------------------------------------------------------------------------
    session.registerCommand('Spread:InterpretQuest', {
        roles: ['referee', 'system'],
        handler: ({ session: s, state, payload, emit }) => {
            const interpreted = interpretQuestSpread(payload.spread, payload.hexagrams);
            const plotId = String(payload.plotId ?? `plot-${s.revision + 1}`);
            const plot = {
                id: plotId,
                title: payload.title || interpreted.situation?.Hexagram?.Name || 'Untitled Quest',
                status: 'PendingConfirmation',
                tensionLevel: Number(payload.tensionLevel ?? 0),
                situationHexagram: interpreted.situation.Hexagram.Number,
                solutionHexagram: interpreted.solution.Hexagram.Number,
                changingMask: interpreted.changingMask,
                quests: interpreted.lines.filter(l => l.changing && l.quest).map(l => ({
                    line: l.number,
                    quest: l.quest,
                    completed: false
                }))
            };
            state.plots[plotId] = plot;
            emit('Plot:CreatedFromQuestSpread', { plot: clone(plot) }, 'public');
            return { plot: clone(plot), interpreted };
        }
    });

    session.registerCommand('Plot:Confirm', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const plot = state.plots[String(payload.plotId ?? '')];
            if (!plot) throw makeErr('NOT_FOUND', `Plot '${payload.plotId}' not found.`);
            plot.status = 'Active';
            if (payload.title) plot.title = String(payload.title);
            emit('Plot:Confirmed', { plot: clone(plot) }, 'public');
            return { plot: clone(plot) };
        }
    });

    session.registerCommand('Plot:Update', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const plot = state.plots[String(payload.plotId ?? '')];
            if (!plot) throw makeErr('NOT_FOUND', `Plot '${payload.plotId}' not found.`);
            if (payload.tensionLevel !== undefined) plot.tensionLevel = Number(payload.tensionLevel);
            if (payload.status) plot.status = String(payload.status);
            if (payload.completeQuestLine !== undefined) {
                const q = plot.quests?.find(item => item.line === payload.completeQuestLine);
                if (q) q.completed = true;
            }
            emit('Plot:Updated', { plot: clone(plot) }, 'public');
            return { plot: clone(plot) };
        }
    });

    session.registerCommand('IChing:Calculate', {
        roles: ['player', 'referee', 'system'],
        handler: ({ session: s, state, actorId, actorRole, payload, emit }) => {
            const character = state.characters[String(payload.characterId ?? '')];
            if (!character) throw makeErr('NOT_FOUND', `Character '${payload.characterId}' not found.`);
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            if (!isAuthority && character.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' cannot edit character '${character.id}'.`);
            }
            if (character.iching && !payload.forceRecalculate) {
                throw makeErr('ICHING_EXISTS', 'Existing saved Character I-Ching is preserved unless forceRecalculate is true.');
            }

            const pairs = payload.statPairs ?? character.facetweb?.StatPairs ?? character.facetweb?.Stats;
            const hexagrams = payload.hexagrams;
            if (!Array.isArray(pairs) || pairs.length !== 12) {
                throw makeErr('INVALID_STAT_PAIRS', 'IChing:Calculate requires 12 Facet pairs.');
            }
            if (!Array.isArray(hexagrams) || hexagrams.length !== 64) {
                throw makeErr('INVALID_HEXAGRAMS', 'IChing:Calculate requires all 64 hexagrams.');
            }

            const tieChoices = payload.tieChoices || {};
            const logical = [0, 0];
            for (let i = 0; i < 12; i++) {
                const pair = pairs[i];
                const f = (pair.Facet_Boon || 0) + (pair.Facet_Mutation_Matrix || 0);
                const a = (pair.Antifacet_Boon || 0) + (pair.Antifacet_Mutation_Matrix || 0);
                const targetIdx = i < 6 ? 0 : 1;
                const bit = i % 6;
                if (f > a) {
                    logical[targetIdx] |= (1 << bit);
                } else if (f === a) {
                    const choice = tieChoices[i] !== undefined ? Number(tieChoices[i]) : s.nextInt(0, 1);
                    if (choice !== 0 && choice !== 1) throw makeErr('INVALID_TIE_CHOICE', 'Tie choice must be 0 or 1.');
                    logical[targetIdx] |= (choice << bit);
                }
            }

            const lookupIdx = (val) => {
                const idx = hexagrams.findIndex(h => h?.Hexagram?.Logical === val);
                if (idx < 0) throw makeErr('HEXAGRAM_NOT_FOUND', `No hexagram found with Logical ${val}.`);
                return idx;
            };
            const hexIndexes = [lookupIdx(logical[0]), lookupIdx(logical[1])];
            const changingMask = logical[0] ^ logical[1];
            const primary = hexagrams[hexIndexes[0]];
            const ichingRecord = {
                hexIndexes,
                logical,
                changingMask,
                hexagramNumber: primary.Hexagram.Number,
                name: primary.Hexagram.Name,
                gains: clone(primary.Hexagram_Character?.Gains || []),
                changingLines: (primary.Hexagram_Character?.LineGains || []).filter(lg => changingMask & (1 << (lg.Line - 1))),
                unchangingPower: changingMask === 0 ? primary.Hexagram.Unchanging : null
            };
            character.iching = ichingRecord;
            if (!Array.isArray(character.ichingGrants)) character.ichingGrants = [];

            emit('IChing:Calculated', { characterId: character.id, iching: ichingRecord }, 'public');
            return { characterId: character.id, iching: ichingRecord };
        }
    });

    session.registerCommand('IChing:GrantReward', {
        roles: ['referee', 'system'],
        handler: ({ state, actorId, payload, revision, emit }) => {
            const character = state.characters[String(payload.characterId ?? '')];
            if (!character) throw makeErr('NOT_FOUND', `Character '${payload.characterId}' not found.`);
            if (!Array.isArray(character.ichingGrants)) character.ichingGrants = [];

            const gainKey = String(payload.gainKey ?? `${payload.rewardType}:${payload.condition || payload.line || 'default'}`);
            if (character.ichingGrants.some(g => g.gainKey === gainKey && !payload.allowRepeat)) {
                throw makeErr('GAIN_ALREADY_GRANTED', `I-Ching Gain '${gainKey}' already adjudicated for '${character.id}'.`);
            }

            const rewardType = String(payload.rewardType ?? 'Chi');
            const amount = Number(payload.amount ?? 1);
            if (!Number.isFinite(amount) || amount <= 0) {
                throw makeErr('INVALID_AMOUNT', 'Gain amount must be positive.');
            }

            const sway = ensureCharacterSway(character);
            if (rewardType === 'Yin' || rewardType === 'Tao:Yin') sway['Tao:Yin'] = (sway['Tao:Yin'] || 0) + amount;
            else if (rewardType === 'Yang' || rewardType === 'Tao:Yang') sway['Tao:Yang'] = (sway['Tao:Yang'] || 0) + amount;
            else sway[rewardType] = (sway[rewardType] || 0) + amount;

            const grantRecord = {
                gainKey,
                rewardType,
                amount,
                adjudicatedBy: actorId,
                revision
            };
            character.ichingGrants.push(grantRecord);

            emit('IChing:RewardGranted', { characterId: character.id, grant: grantRecord, sway: clone(sway) }, 'public');
            return { characterId: character.id, grant: grantRecord, sway: clone(sway) };
        }
    });

    // -------------------------------------------------------------------------
    // 2.5 Authoritative Descendants & Locations
    // -------------------------------------------------------------------------
    session.registerCommand('Descendant:Register', {
        roles: ['referee', 'player', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const raw = clone(payload.descendant ?? payload);
            if (!raw || typeof raw !== 'object' || !raw.id) {
                throw makeErr('INVALID_DESCENDANT', 'Descendant:Register requires a descendant with an id.');
            }
            const desc = normalizeDescendantData(raw);
            if (Array.isArray(raw.mountSlots)) desc.mountSlots = clone(raw.mountSlots);
            if (Array.isArray(raw.mountedDescendants)) desc.mountedDescendants = clone(raw.mountedDescendants);
            if (Array.isArray(raw.contents)) desc.contents = clone(raw.contents);
            if (Array.isArray(raw.subLocations)) desc.subLocations = clone(raw.subLocations);
            if (Array.isArray(raw.wounds)) desc.wounds = clone(raw.wounds);
            if (raw.creatorId ?? raw.creator) {
                desc.creatorId = String(raw.creatorId ?? raw.creator);
            }
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            desc.ownerActorId = isAuthority && (raw.ownerActorId || raw.ownerId)
                ? String(raw.ownerActorId || raw.ownerId)
                : actorId;
            if (!state.descendants) state.descendants = {};
            state.descendants[desc.id] = desc;
            emit('Descendant:Registered', { descendant: clone(desc) }, 'public');
            return { descendant: clone(desc) };
        }
    });

    session.registerCommand('Descendant:Update', {
        roles: ['referee', 'player', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const descId = String(payload.descendantId ?? payload.id ?? '');
            const existing = state.descendants?.[descId];
            if (!existing) throw makeErr('NOT_FOUND', `Descendant '${descId}' not found.`);
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            if (!isAuthority && existing.ownerActorId && existing.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own descendant '${descId}'.`);
            }
            const patch = clone(payload.patch ?? payload.updates ?? {});
            const updated = { ...existing, ...patch, id: existing.id };
            state.descendants[descId] = updated;
            emit('Descendant:Updated', { descendantId: descId, descendant: clone(updated) }, 'public');
            return { descendant: clone(updated) };
        }
    });

    session.registerCommand('Descendant:Attach', {
        roles: ['referee', 'player', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const descId = String(payload.descendantId ?? '');
            const desc = state.descendants?.[descId];
            if (!desc) throw makeErr('NOT_FOUND', `Descendant '${descId}' not found.`);
            const targetType = String(payload.targetType || 'character').toLowerCase();
            const targetId = String(payload.targetId ?? payload.characterId ?? payload.locationId ?? '');
            const target = targetType === 'location'
                ? state.locations?.[targetId]
                : (targetType === 'descendant' ? state.descendants?.[targetId] : state.characters?.[targetId]);
            if (!target) throw makeErr('NOT_FOUND', `Target ${targetType} '${targetId}' not found.`);
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            if (!isAuthority && desc.ownerActorId && desc.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own descendant '${descId}'.`);
            }
            desc.ownerId = targetId;
            if (!Array.isArray(target.descendants)) target.descendants = [];
            if (!target.descendants.some(d => (typeof d === 'string' ? d === descId : d?.id === descId))) {
                target.descendants.push({ id: desc.id, name: desc.name, descendantType: desc.descendantType, incarna: desc.incarna, size: desc.size });
            }
            emit('Descendant:Attached', { descendantId: descId, targetType, targetId }, 'public');
            return { descendantId: descId, targetType, targetId };
        }
    });

    session.registerCommand('Location:Register', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const raw = clone(payload.location ?? payload);
            if (!raw || typeof raw !== 'object' || !raw.id) {
                throw makeErr('INVALID_LOCATION', 'Location:Register requires a location with an id.');
            }
            const loc = normalizeLocationData(raw);
            if (!state.locations) state.locations = {};
            state.locations[loc.id] = loc;
            emit('Location:Registered', { location: clone(loc) }, 'public');
            return { location: clone(loc) };
        }
    });

    session.registerCommand('Location:Update', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const locId = String(payload.locationId ?? payload.id ?? '');
            const existing = state.locations?.[locId];
            if (!existing) throw makeErr('NOT_FOUND', `Location '${locId}' not found.`);
            const patch = clone(payload.patch ?? payload.updates ?? {});
            const updated = normalizeLocationData({ ...existing, ...patch, id: existing.id });
            state.locations[locId] = updated;
            emit('Location:Updated', { locationId: locId, location: clone(updated) }, 'public');
            return { location: clone(updated) };
        }
    });

    session.registerCommand('Location:SetActive', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const locId = String(payload.locationId ?? payload.id ?? '');
            const loc = state.locations?.[locId];
            if (!loc) throw makeErr('NOT_FOUND', `Location '${locId}' not found.`);
            if (!state.table || typeof state.table !== 'object') state.table = {};
            state.table.activeLocationId = locId;
            if (!state.table.board) state.table.board = {};
            if (payload.applyScene !== false) {
                state.table.board.terrainType = loc.terrainType;
                if (loc.sceneDefinition?.boardConfig) {
                    Object.assign(state.table.board, clone(loc.sceneDefinition.boardConfig));
                }
                if (Array.isArray(loc.sceneDefinition?.zones) && payload.syncZones !== false) {
                    if (!state.table.zones) state.table.zones = {};
                    for (const z of loc.sceneDefinition.zones) {
                        if (z?.id) state.table.zones[z.id] = clone(z);
                    }
                }
            }
            emit('Location:Activated', { locationId: locId, location: clone(loc), board: clone(state.table.board) }, 'public');
            return { activeLocationId: locId, location: clone(loc), board: clone(state.table.board) };
        }
    });

    session.registerCommand('Hitch:Evaluate', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const rules = state.ruleSettings || createRuleSettings('full');
            if (!isRuleEnabled(rules, 'hitches')) {
                throw makeErr('RULE_DISABLED', 'Hitches are disabled in the current Session rule settings.');
            }
            const { entityType, id: targetId, entity } = resolveEntityTarget(state, payload);

            const bane = Number(payload.bane);
            const facetName = String(payload.facet ?? 'Trial');
            const facetMeta = getFacetMeta(facetName);
            const ownerChar = entityType === 'character'
                ? entity
                : (entity.ownerId && state.characters?.[entity.ownerId] ? state.characters[entity.ownerId] : null);
            const facetBoon = payload.facetBoon !== undefined
                ? Number(payload.facetBoon)
                : (ownerChar ? getFacetBoonOnCharacter(ownerChar, facetName) : 13);

            const tier = entityType === 'character'
                ? classifyHitchTier(bane, facetBoon)
                : classifyDescendantHitchTier(bane, facetBoon);
            const marks = Number(T13Boons.getBoonReduced(bane));
            const ruins = Number(T13Boons.getBoonDraw(bane));

            const gnarlFacets = Array.isArray(payload.gnarlFacets) ? payload.gnarlFacets : [];
            if (isRuleEnabled(rules, 'hitchTierLimits')) {
                const gnarlCheck = validateHitchTierGnarls(tier, gnarlFacets);
                if (!gnarlCheck.valid) {
                    throw makeErr('HITCH_GNARL_LIMIT_EXCEEDED', `Hitch tier '${tier}' permits at most ${gnarlCheck.cap} Gnarl(s) (received ${gnarlCheck.count}).`);
                }
            }

            const triggers = Array.isArray(payload.triggers) ? payload.triggers : [];
            const observed = Array.isArray(payload.observedTriggers) ? payload.observedTriggers : [];
            const triggered = payload.triggered !== undefined
                ? Boolean(payload.triggered)
                : triggers.some(t => observed.includes(t));

            const effects = [];
            if (triggered && gnarlFacets.length) {
                const countsByFacet = new Map();
                const metasByKey = new Map();
                for (const gf of gnarlFacets) {
                    const gMeta = getFacetMeta(gf);
                    if (!gMeta) continue;
                    const key = gMeta.FacetName;
                    countsByFacet.set(key, (countsByFacet.get(key) || 0) + 1);
                    metasByKey.set(key, gMeta);
                }
                for (const [key, gMeta] of metasByKey.entries()) {
                    effects.push(resolveGnarlSync(
                        gMeta,
                        { bane, marks, ruins, gnarlCount: countsByFacet.get(key), proficiencyId: payload.proficiencyId ?? null },
                        { extended: true }
                    ));
                }
            }

            let compensation = null;
            if (triggered && isRuleEnabled(rules, 'hitchCompensation')) {
                const compCharType = payload.charType || ownerChar?.charType || 'Hero';
                compensation = calculateHitchCompensation({ charType: compCharType, tier, bane, marks, ruins });
                if (ownerChar) {
                    const sway = ensureCharacterSway(ownerChar);
                    if (compensation.chi > 0) sway.Chi = (sway.Chi || 0) + compensation.chi;
                    if (compensation.twists > 0) sway.Twists = (sway.Twists || 0) + compensation.twists;
                    if (compensation.yarn > 0) sway.Yarn = (sway.Yarn || 0) + compensation.yarn;
                }
            }

            const record = {
                id: String(payload.hitchId ?? `hitch-${facetName.toLowerCase()}-${bane}`),
                targetType: entityType,
                targetId,
                facet: facetMeta?.FacetName || facetName,
                bane,
                marks,
                ruins,
                tier,
                triggered,
                gnarls: gnarlFacets.map(gf => getFacetMeta(gf)?.FacetName || String(gf)),
                effects,
                compensation,
                costReduction: entityType !== 'character' ? bane : 0
            };

            if (!Array.isArray(entity.hitches)) entity.hitches = [];
            const existingIdx = entity.hitches.findIndex(h => h.id === record.id);
            if (existingIdx !== -1) entity.hitches[existingIdx] = record;
            else entity.hitches.push(record);

            emit('Hitch:Evaluated', {
                characterId: entityType === 'character' ? targetId : null,
                targetType: entityType,
                targetId,
                hitch: record,
                compensation
            }, 'public');
            return record;
        }
    });

    session.registerCommand('Hitch:Revolve', {
        roles: ['referee', 'player', 'system'],
        handler: ({ state, payload, emit }) => {
            const { entityType, id: targetId, entity } = resolveEntityTarget(state, payload);
            const hitchId = String(payload.hitchId ?? '');
            const hitch = (entity.hitches || []).find(h => h.id === hitchId);
            if (!hitch) throw makeErr('NOT_FOUND', `Hitch '${hitchId}' not found on ${entityType} '${targetId}'.`);
            if (hitch.resolved || hitch.tier === 'Resolved') {
                throw makeErr('HITCH_ALREADY_RESOLVED', `Hitch '${hitchId}' is already Resolved.`);
            }
            const delta = Math.max(1, Math.trunc(payload.baneDelta ?? 1));
            hitch.bane = (Number(hitch.bane) || 0) + delta;
            hitch.marks = Number(T13Boons.getBoonReduced(hitch.bane));
            hitch.ruins = Number(T13Boons.getBoonDraw(hitch.bane));
            const ownerChar = entityType === 'character' ? entity : (entity.ownerId ? state.characters?.[entity.ownerId] : null);
            const facetBoon = ownerChar ? getFacetBoonOnCharacter(ownerChar, hitch.facet) : 13;
            hitch.tier = entityType === 'character'
                ? classifyHitchTier(hitch.bane, facetBoon)
                : classifyDescendantHitchTier(hitch.bane, facetBoon);
            hitch.revolutions = (hitch.revolutions || 0) + 1;

            emit('Hitch:Revolved', { targetType: entityType, targetId, hitch: clone(hitch) }, 'public');
            return clone(hitch);
        }
    });

    session.registerCommand('Hitch:Resolve', {
        roles: ['referee', 'player', 'system'],
        handler: ({ state, payload, emit }) => {
            const { entityType, id: targetId, entity } = resolveEntityTarget(state, payload);
            const hitchId = String(payload.hitchId ?? '');
            const hitch = (entity.hitches || []).find(h => h.id === hitchId);
            if (!hitch) throw makeErr('NOT_FOUND', `Hitch '${hitchId}' not found on ${entityType} '${targetId}'.`);

            const prevTier = hitch.tier;
            const prevBane = Number(hitch.bane) || 1;
            const resolvedAs = String(payload.resolvedAs || 'Edge'); // Persona | Core | Edge | Monster
            const facetMeta = getFacetMeta(hitch.facet);
            const canonicalFacet = facetMeta?.FacetName || hitch.facet;
            hitch.tier = 'Resolved';
            hitch.resolved = true;
            hitch.resolvedAs = resolvedAs;
            hitch.triggered = false;

            if (!Array.isArray(entity.resolvedHitches)) entity.resolvedHitches = [];
            const alreadyLogged = entity.resolvedHitches.some(r => r?.sourceHitchId === hitch.id);
            let granted = null;
            if (!alreadyLogged) {
                const normKind = resolvedAs.toLowerCase();
                if (normKind === 'edge') {
                    if (!Array.isArray(entity.edges)) entity.edges = [];
                    const edgeName = facetMeta?.Resolved_Hitch || `${canonicalFacet} Edge`;
                    granted = { kind: 'Edge', name: edgeName, facet: canonicalFacet, sourceHitchId: hitch.id, rules: facetMeta?.Resolved_Text || '' };
                    if (!entity.edges.some(e => e?.sourceHitchId === hitch.id)) {
                        entity.edges.push({ name: edgeName, facet: canonicalFacet, sourceHitchId: hitch.id, rules: facetMeta?.Resolved_Text || '' });
                    }
                } else if (normKind === 'persona') {
                    if (!Array.isArray(entity.personas)) entity.personas = [];
                    const personaName = facetMeta?.Persona?.Name || `${canonicalFacet} Persona`;
                    granted = { kind: 'Persona', name: personaName, facet: canonicalFacet, sourceHitchId: hitch.id };
                    if (!entity.personas.some(p => p?.sourceHitchId === hitch.id)) {
                        entity.personas.push({ name: personaName, facet: canonicalFacet, sourceHitchId: hitch.id });
                    }
                } else if (normKind === 'core') {
                    if (!Array.isArray(entity.cores)) entity.cores = [];
                    const coreName = facetMeta?.Core || `${canonicalFacet} Core`;
                    granted = { kind: 'Core', name: coreName, facet: canonicalFacet, sourceHitchId: hitch.id, rules: facetMeta?.Core_Text || '' };
                    if (!entity.cores.some(c => c?.sourceHitchId === hitch.id)) {
                        entity.cores.push({ name: coreName, facet: canonicalFacet, sourceHitchId: hitch.id, rules: facetMeta?.Core_Text || '' });
                    }
                } else if (normKind === 'monster') {
                    if (!Array.isArray(entity.monsterFacets)) entity.monsterFacets = [];
                    granted = { kind: 'Monster', name: facetMeta?.Monster || canonicalFacet, facet: canonicalFacet, sourceHitchId: hitch.id };
                    if (!entity.monsterFacets.includes(canonicalFacet)) {
                        entity.monsterFacets.push(canonicalFacet);
                    }
                }
                if (granted) entity.resolvedHitches.push(granted);
            }

            // Woes that are Resolved with excess Bane can leave behind a smaller Quirk
            let lingeringQuirk = null;
            if (prevTier === 'Woe' && prevBane > 1 && payload.carryExcess !== false) {
                const leftoverBane = Math.max(1, Math.trunc(payload.leftoverBane ?? Math.floor(prevBane / 2)));
                lingeringQuirk = {
                    id: `${hitch.id}-aftermath`,
                    targetType: entityType,
                    targetId,
                    facet: hitch.facet,
                    bane: leftoverBane,
                    marks: Number(T13Boons.getBoonReduced(leftoverBane)),
                    ruins: Number(T13Boons.getBoonDraw(leftoverBane)),
                    tier: 'Quirk',
                    triggered: false,
                    gnarls: [],
                    effects: []
                };
                entity.hitches.push(lingeringQuirk);
            }

            emit('Hitch:Resolved', {
                targetType: entityType,
                targetId,
                hitch: clone(hitch),
                resolvedAs,
                granted: clone(granted),
                lingeringQuirk: clone(lingeringQuirk)
            }, 'public');
            return { hitch: clone(hitch), resolvedAs, granted: clone(granted), lingeringQuirk: clone(lingeringQuirk) };
        }
    });

    session.registerCommand('Wound:Apply', {
        roles: ['referee', 'system'],
        handler: ({ session: s, state, payload, emit }) => {
            const rules = state.ruleSettings || createRuleSettings('full');
            const { entityType, id: targetId, entity } = resolveEntityTarget(state, payload);

            const stakes = payload.stakes || state.table?.activeOrdeal?.stakes || 'High';
            const bonusRoll = stakes === 'Soul' ? s.rollDie(6) : 0;

            let sizeShift = null;
            let adjustedCards = Array.isArray(payload.cards) ? clone(payload.cards) : [];
            let adjustedTotalPips = payload.totalPips ?? null;
            if (isRuleEnabled(rules, 'descendantSizeShift')) {
                const aSize = payload.attackerSize ?? resolveEntitySize(state, payload.attackerId) ?? null;
                const tSize = payload.targetSize ?? resolveEntitySize(state, targetId) ?? null;
                if (aSize !== null && tSize !== null && aSize !== tSize) {
                    sizeShift = calculateSizeShift(aSize, tSize);
                    if (adjustedTotalPips !== null) {
                        adjustedTotalPips = Math.max(0, Number(adjustedTotalPips) + sizeShift.pipShift);
                    } else if (adjustedCards.length > 0) {
                        const baseSum = adjustedCards.reduce((sum, c) => sum + (parseInt(c.pips ?? c.Pips ?? 0, 10) || 0), 0);
                        adjustedTotalPips = Math.max(0, baseSum + sizeShift.pipShift);
                    }
                }
            }

            const summary = summonWoundForStakes({
                stakes,
                cards: adjustedCards,
                totalPips: adjustedTotalPips,
                limitPips: payload.limitPips ?? null,
                bonusDieRoll: bonusRoll
            });

            const wound = {
                id: String(payload.woundId ?? `wound-${s.revision + 1}`),
                targetType: entityType,
                targetId,
                level: payload.overrideLevel ?? summary.level,
                name: WOUND_LEVELS[payload.overrideLevel ?? summary.level]?.name || summary.name,
                pips: summary.pips,
                suit: summary.suit,
                stakes: summary.stakes,
                freshness: 'Fresh',
                damageType: payload.damageType || 'Physical',
                targetSlot: payload.targetSlot || null,
                ...(sizeShift ? { sizeShift } : {})
            };
            if (!Array.isArray(entity.wounds)) entity.wounds = [];
            entity.wounds.push(wound);

            emit('Wound:Applied', {
                characterId: entityType === 'character' ? targetId : null,
                targetType: entityType,
                targetId,
                wound
            }, 'public');
            return wound;
        }
    });

    session.registerCommand('Wound:UpdateState', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const { entityType, id: targetId, entity } = resolveEntityTarget(state, payload);
            if (!Array.isArray(entity.wounds)) throw makeErr('NOT_FOUND', `${entityType} '${targetId}' has no wounds.`);

            const idx = entity.wounds.findIndex(w => w.id === payload.woundId);
            if (idx === -1) throw makeErr('NOT_FOUND', `Wound '${payload.woundId}' not found.`);

            const wound = entity.wounds[idx];
            const payerChar = entityType === 'character'
                ? entity
                : (payload.payerCharacterId ? state.characters?.[payload.payerCharacterId] : (entity.ownerId ? state.characters?.[entity.ownerId] : null));
            if (payload.spendChiToReduce) {
                const cost = WOUND_LEVELS[wound.level]?.chiReduceCost || 0;
                const swayTarget = payerChar || entity;
                const sway = ensureCharacterSway(swayTarget);
                if ((sway.Chi || 0) < cost) throw makeErr('INSUFFICIENT_SWAY', `Need ${cost} Chi to reduce ${wound.name} Wound.`);
                sway.Chi -= cost;
                if (wound.level <= 1) {
                    entity.wounds.splice(idx, 1);
                    emit('Wound:Removed', { characterId: entityType === 'character' ? targetId : null, targetType: entityType, targetId, woundId: wound.id, chiSpent: cost }, 'public');
                    return { removed: true, woundId: wound.id, chiSpent: cost };
                }
                wound.level -= 1;
                wound.name = WOUND_LEVELS[wound.level].name;
            }

            if (payload.action === 'remove') {
                entity.wounds.splice(idx, 1);
                emit('Wound:Removed', { characterId: entityType === 'character' ? targetId : null, targetType: entityType, targetId, woundId: wound.id }, 'public');
                return { removed: true, woundId: wound.id };
            }

            if (payload.freshness) {
                if (!WOUND_FRESHNESS_STATES.includes(payload.freshness)) {
                    throw makeErr('INVALID_FRESHNESS', `Invalid wound freshness '${payload.freshness}'.`);
                }
                wound.freshness = payload.freshness;
            }
            if (payload.levelDelta) {
                wound.level = Math.max(1, Math.min(WOUND_LEVELS.length - 1, wound.level + Math.trunc(payload.levelDelta)));
                wound.name = WOUND_LEVELS[wound.level].name;
            }

            emit('Wound:Updated', { characterId: entityType === 'character' ? targetId : null, targetType: entityType, targetId, wound: clone(wound) }, 'public');
            return clone(wound);
        }
    });

    session.registerCommand('Sway:Adjust', {
        roles: ['player', 'referee', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const character = state.characters[String(payload.characterId ?? '')];
            if (!character) throw makeErr('NOT_FOUND', `Character '${payload.characterId}' not found.`);

            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const currency = String(payload.currency ?? 'Chi');
            const delta = Number(payload.delta ?? 0);
            if (!Number.isFinite(delta) || delta === 0) throw makeErr('INVALID_AMOUNT', 'Sway delta must be non-zero finite.');
            if (!isAuthority && (delta > 0 || character.ownerActorId !== actorId)) {
                throw makeErr('FORBIDDEN', 'Players may only spend Sway from their own character.');
            }

            const sway = ensureCharacterSway(character);
            const current = Number(sway[currency] ?? 0);
            const next = current + delta;
            if (next < 0) {
                throw makeErr('INSUFFICIENT_SWAY', `Insufficient ${currency} (have ${current}, tried ${delta}).`);
            }
            sway[currency] = next;

            emit('Sway:Adjusted', { characterId: character.id, currency, delta, balance: next }, 'public');
            return { characterId: character.id, currency, balance: next };
        }
    });

    // -------------------------------------------------------------------------
    // 2.7 Tension, Pressure and Suspense (Levels 1-12)
    // -------------------------------------------------------------------------
    session.registerCommand('Tension:SetLevel', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const level = Math.trunc(Number(payload.level));
            if (!Number.isFinite(level) || level < 1 || level > 12) {
                throw makeErr('INVALID_TENSION_LEVEL', `Tension level must be an integer between 1 and 12 (got '${payload.level}').`);
            }
            if (!state.drama) state.drama = { tensionLevel: 1 };
            const previousLevel = Number(state.drama.tensionLevel ?? 1);
            const info = getTensionInfo(level);
            state.drama.tensionLevel = info.level;
            state.drama.tensionName = info.name;
            state.drama.tensionBand = info.band;

            emit('Tension:Changed', {
                previousLevel,
                level: info.level,
                name: info.name,
                band: info.band,
                reason: payload.reason ?? null
            }, 'public');

            return { previousLevel, ...info };
        }
    });

    session.registerCommand('Tension:Adjust', {
        roles: ['referee', 'system'],
        handler: ({ state, payload, emit }) => {
            const delta = Math.trunc(Number(payload.delta ?? 0));
            if (!Number.isFinite(delta) || delta === 0) {
                throw makeErr('INVALID_TENSION_DELTA', 'Tension:Adjust requires a non-zero finite integer delta.');
            }
            if (!state.drama) state.drama = { tensionLevel: 1 };
            const previousLevel = Number(state.drama.tensionLevel ?? 1);
            const nextLevel = Math.max(1, Math.min(12, previousLevel + delta));
            const info = getTensionInfo(nextLevel);
            state.drama.tensionLevel = info.level;
            state.drama.tensionName = info.name;
            state.drama.tensionBand = info.band;

            emit('Tension:Changed', {
                previousLevel,
                level: info.level,
                delta,
                name: info.name,
                band: info.band,
                reason: payload.reason ?? null
            }, 'public');

            return { previousLevel, delta, ...info };
        }
    });

    // -------------------------------------------------------------------------
    // 2.8 Composite Descendant Mount / Unmount / Repair
    // -------------------------------------------------------------------------
    session.registerCommand('Descendant:Mount', {
        roles: ['referee', 'player', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const parentId = String(payload.parentId ?? '');
            const parent = state.descendants?.[parentId] ?? state.locations?.[parentId];
            if (!parent) throw makeErr('NOT_FOUND', `Parent '${parentId}' not found.`);

            const childId = payload.childId ? String(payload.childId) : String(payload.child?.id ?? '');
            const child = state.descendants?.[childId] ?? (payload.child ? clone(payload.child) : null);
            if (!child) throw makeErr('NOT_FOUND', `Child descendant '${childId}' not found.`);

            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            if (!isAuthority && parent.ownerActorId && parent.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own parent '${parentId}'.`);
            }

            const { child: mounted, slot } = mountChildDescendant(parent, child, {
                slotId: payload.slotId ?? null,
                zone: payload.zone ?? null,
                allowEqualSize: Boolean(payload.allowEqualSize)
            });

            if (state.descendants && child.id) {
                state.descendants[child.id] = child;
            }

            const resolvedSlotId = mounted?.mountedSlotId ?? slot?.id ?? payload.slotId ?? null;

            emit('Descendant:Mounted', {
                parentId,
                childId: mounted?.id ?? child.id,
                slotId: resolvedSlotId,
                zone: mounted?.zone ?? payload.zone ?? null
            }, 'public');

            return { parent: clone(parent), child: clone(mounted), slotId: resolvedSlotId };
        }
    });

    session.registerCommand('Descendant:Unmount', {
        roles: ['referee', 'player', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const parentId = String(payload.parentId ?? '');
            const parent = state.descendants?.[parentId] ?? state.locations?.[parentId];
            if (!parent) throw makeErr('NOT_FOUND', `Parent '${parentId}' not found.`);

            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            if (!isAuthority && parent.ownerActorId && parent.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own parent '${parentId}'.`);
            }

            const targetKey = String(payload.childIdOrSlotId ?? payload.childId ?? payload.slotId ?? '');
            const unmountRes = unmountChildDescendant(parent, targetKey);
            const unmounted = unmountRes?.detachedChild ?? unmountRes?.unmounted ?? unmountRes?.child ?? null;

            emit('Descendant:Unmounted', {
                parentId,
                childId: unmounted?.id ?? null,
                slotId: payload.slotId ?? null
            }, 'public');

            return { parent: clone(parent), unmounted: clone(unmounted) };
        }
    });

    session.registerCommand('Descendant:RepairWound', {
        roles: ['referee', 'player', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const descendantId = String(payload.descendantId ?? payload.parentId ?? '');
            const root = state.descendants?.[descendantId] ?? state.locations?.[descendantId];
            if (!root) throw makeErr('NOT_FOUND', `Descendant '${descendantId}' not found.`);

            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            if (!isAuthority && root.ownerActorId && root.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own descendant '${descendantId}'.`);
            }

            const attemptOptions = payload.attemptOptions && typeof payload.attemptOptions === 'object'
                ? payload.attemptOptions
                : {};

            const { target, result } = applyHealingToCompositeTarget(root, {
                targetChildId: payload.targetChildId ?? null,
                slotId: payload.slotId ?? null,
                woundId: payload.woundId ?? null,
                mode: payload.mode ?? 'Repair',
                ...attemptOptions
            });

            emit('Descendant:WoundRepaired', {
                descendantId,
                targetId: target.id,
                woundId: payload.woundId ?? null,
                mode: payload.mode ?? 'Repair',
                success: Boolean(result?.success)
            }, 'public');

            return { target: clone(target), result: clone(result) };
        }
    });

    // ------------------------------------------------------------------------
    // 2.5 Stress, Strain & Shock Commands
    // ------------------------------------------------------------------------

    session.registerCommand('Stress:Add', {
        roles: ['player', 'referee', 'system'],
        handler: ({ session: s, state, actorId, actorRole, payload, emit }) => {
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const character = state.characters?.[payload.characterId];
            if (!character) throw makeErr('NOT_FOUND', `Character '${payload.characterId}' not found.`);
            if (!isAuthority && character.ownerActorId && character.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own character '${character.id}'.`);
            }
            const dieId = String(payload.dieId || 'Facet:Awe');
            const amount = Number(payload.amount ?? 1);
            if (!Number.isFinite(amount) || amount <= 0) {
                throw makeErr('INVALID_AMOUNT', 'Stress amount must be positive.');
            }
            const boon = payload.boon ?? getFacetBoonOnCharacter(character, dieId.replace(/^Facet:/, ''));
            const bucket = mutateCharacterStressState(character, dieId, { boon, stressDelta: amount });
            const rules = state.ruleSettings || createRuleSettings('full');
            if (payload.autoAddDramaDie !== false && isRuleEnabled(rules, 'dramaCards')) {
                pushCharacterDramaDie(s, state, {
                    type: 'Character',
                    source: character.name || character.id,
                    characterId: character.id,
                    plotId: payload.plotId ?? null
                }, emit);
            }
            emit('Stress:Added', { characterId: character.id, dieId, amount, state: clone(bucket) }, 'public');
            return { characterId: character.id, dieId, state: clone(bucket) };
        }
    });

    session.registerCommand('Stress:Strain', {
        roles: ['player', 'referee', 'system'],
        handler: ({ session: s, state, actorId, actorRole, payload, emit }) => {
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const character = state.characters?.[payload.characterId];
            if (!character) throw makeErr('NOT_FOUND', `Character '${payload.characterId}' not found.`);
            if (!isAuthority && character.ownerActorId && character.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own character '${character.id}'.`);
            }
            const dieId = String(payload.dieId || 'Facet:Awe');
            const boon = payload.boon ?? getFacetBoonOnCharacter(character, dieId.replace(/^Facet:/, ''));
            const bucket = ensureCharacterStressBucket(character, dieId, boon);
            const stressSpent = Number(payload.stressSpent ?? bucket.stress ?? 0);
            if (stressSpent <= 0 || bucket.stress < stressSpent) {
                throw makeErr('INSUFFICIENT_STRESS', `Insufficient stress on '${dieId}' (have ${bucket.stress}, need ${stressSpent}).`);
            }
            const rollResult = payload.rollResult !== undefined ? Number(payload.rollResult) : s.nextInt(1, 6);
            T13Stress.resolveStrain(character, dieId, stressSpent, rollResult);
            emit('Stress:Strained', { characterId: character.id, dieId, stressSpent, rollResult, state: clone(bucket) }, 'public');
            return { characterId: character.id, dieId, stressSpent, rollResult, state: clone(bucket) };
        }
    });

    session.registerCommand('Stress:RelieveStrain', {
        roles: ['player', 'referee', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const character = state.characters?.[payload.characterId];
            if (!character) throw makeErr('NOT_FOUND', `Character '${payload.characterId}' not found.`);
            if (!isAuthority && character.ownerActorId && character.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own character '${character.id}'.`);
            }
            const dieId = String(payload.dieId || 'Facet:Awe');
            const method = String(payload.method || 'chi').toLowerCase();
            const boon = payload.boon ?? getFacetBoonOnCharacter(character, dieId.replace(/^Facet:/, ''));
            const bucket = ensureCharacterStressBucket(character, dieId, boon);
            const amount = Number(payload.amount ?? (method === 'rest' ? bucket.strains : 1));
            if (amount <= 0) {
                return { characterId: character.id, dieId, method, relieved: 0, state: clone(bucket) };
            }

            if (method === 'chi') {
                const sway = ensureCharacterSway(character);
                if ((sway.Chi || 0) < amount) {
                    throw makeErr('INSUFFICIENT_SWAY', `Need ${amount} Chi to relieve ${amount} Strain.`);
                }
                sway.Chi -= amount;
            } else if (method === 'hearts') {
                const hand = state.privateHands?.[character.id] || [];
                let cardIdx = -1;
                if (payload.cardId) {
                    cardIdx = hand.findIndex(c => c.id === payload.cardId && /heart/i.test(c.suit || ''));
                } else {
                    cardIdx = hand.findIndex(c => /heart/i.test(c.suit || ''));
                }
                if (cardIdx === -1 && !payload.heartsSpent) {
                    throw makeErr('INSUFFICIENT_HEARTS', 'Need a Hearts card to relieve Strain via Hearts.');
                }
                if (cardIdx !== -1) {
                    const [discarded] = hand.splice(cardIdx, 1);
                    if (state.deck?.discardPile) state.deck.discardPile.push(discarded);
                    if (state.publicHandCounts) state.publicHandCounts[character.id] = hand.length;
                }
            } else if (method !== 'rest') {
                throw makeErr('INVALID_METHOD', `Unsupported Strain relief method '${method}'.`);
            }

            const before = bucket.strains;
            mutateCharacterStressState(character, dieId, { boon, strainDelta: -amount });
            const relieved = before - bucket.strains;
            emit('Stress:StrainRelieved', { characterId: character.id, dieId, method, relieved, state: clone(bucket) }, 'public');
            return { characterId: character.id, dieId, method, relieved, state: clone(bucket) };
        }
    });

    session.registerCommand('Shock:Roll', {
        roles: ['player', 'referee', 'system'],
        handler: ({ session: s, state, actorId, actorRole, payload, emit }) => {
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const character = state.characters?.[payload.characterId];
            if (!character) throw makeErr('NOT_FOUND', `Character '${payload.characterId}' not found.`);
            if (!isAuthority && character.ownerActorId && character.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own character '${character.id}'.`);
            }
            const dieId = String(payload.dieId || 'Facet:Awe');
            const bucket = character.stressState?.[dieId];
            if (!bucket || (bucket.shocks || 0) <= 0) {
                throw makeErr('NO_SHOCKS', `Die '${dieId}' has no Shocks to roll.`);
            }
            const providedRolls = Array.isArray(payload.rolls) ? payload.rolls : null;
            const results = [];
            let clearShocks = true;
            for (let i = 0; i < bucket.shocks; i++) {
                const roll = providedRolls && providedRolls[i] !== undefined ? Number(providedRolls[i]) : s.nextInt(1, 6);
                let rollCategory = (roll % 2 === 1) ? 'Odd' : 'Even';
                if (roll > (bucket.stress || 0)) rollCategory = 'Over Stress';
                else if (roll === 1) rollCategory = 'Minimum';
                else if (roll === 6) rollCategory = 'Maximum';

                if (rollCategory === 'Maximum') clearShocks = false;
                results.push({ roll, rollCategory });
            }
            if (clearShocks) bucket.shocks = 0;
            emit('Shock:Rolled', { characterId: character.id, dieId, results, cleared: clearShocks, state: clone(bucket) }, 'public');
            return { characterId: character.id, dieId, results, cleared: clearShocks, state: clone(bucket) };
        }
    });

    session.registerCommand('Shock:Relieve', {
        roles: ['player', 'referee', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const character = state.characters?.[payload.characterId];
            if (!character) throw makeErr('NOT_FOUND', `Character '${payload.characterId}' not found.`);
            if (!isAuthority && character.ownerActorId && character.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own character '${character.id}'.`);
            }
            const dieId = String(payload.dieId || 'Facet:Awe');
            const method = String(payload.method || 'chi').toLowerCase();
            const boon = payload.boon ?? getFacetBoonOnCharacter(character, dieId.replace(/^Facet:/, ''));
            const bucket = ensureCharacterStressBucket(character, dieId, boon);
            const amount = Number(payload.amount ?? (method === 'unconsciousness' ? bucket.shocks : 1));

            if (method === 'chi') {
                const sway = ensureCharacterSway(character);
                if ((sway.Chi || 0) < amount) {
                    throw makeErr('INSUFFICIENT_SWAY', `Need ${amount} Chi to relieve ${amount} Shock.`);
                }
                sway.Chi -= amount;
                mutateCharacterStressState(character, dieId, { boon, shockDelta: -amount });
            } else if (method === 'unconsciousness') {
                character.unconscious = true;
                character.shocked = false;
                mutateCharacterStressState(character, dieId, { boon, shockDelta: -(bucket.shocks || 0) });
            } else if (method === 'stylereserve' || method === 'style_reserve') {
                const reserve = state.styleReserves?.[character.id] || character.styleReserve || [];
                if (reserve.length < amount) {
                    throw makeErr('INSUFFICIENT_STYLE_RESERVE', `Need ${amount} Style Reserve card(s) to relieve Shock.`);
                }
                const removed = reserve.splice(0, amount);
                if (state.deck?.discardPile) state.deck.discardPile.push(...removed);
                mutateCharacterStressState(character, dieId, { boon, shockDelta: -amount });
            } else {
                throw makeErr('INVALID_METHOD', `Unsupported Shock relief method '${method}'.`);
            }

            emit('Shock:Relieved', { characterId: character.id, dieId, method, state: clone(bucket) }, 'public');
            return { characterId: character.id, dieId, method, state: clone(bucket) };
        }
    });

    session.registerCommand('Test:Value', {
        allowedRoles: ['referee', 'player', 'system'],
        handler: ({ payload, emit }) => {
            const res = resolveCooperativeValueTest(payload || {});
            emit('Test:ValueResolved', res, 'public');
            return res;
        }
    });

    session.registerCommand('Test:Assist', {
        allowedRoles: ['referee', 'player', 'system'],
        handler: ({ payload, emit }) => {
            const entries = [
                payload?.actorBoon ?? 13,
                ...(Array.isArray(payload?.cooperatingActors) ? payload.cooperatingActors : [])
            ];
            const combinedBoon = T13Boons.combineCooperativeValues(entries, { mode: payload?.mode || 'adhoc' });
            const res = { combinedBoon, mode: payload?.mode || 'adhoc', participantCount: entries.length };
            emit('Test:AssistResolved', res, 'public');
            return res;
        }
    });

    session.registerCommand('Social:Action', {
        allowedRoles: ['referee', 'player', 'system'],
        handler: async ({ state, payload, emit }) => {
            const { resolveSocialAction } = await import('./ordeals/t13ne-social-ordeals.js');
            const actor = state.characters?.[payload?.actorId] || payload?.actor || { id: payload?.actorId || 'actor' };
            const target = state.characters?.[payload?.targetId] || payload?.target || { id: payload?.targetId || 'target' };
            const res = resolveSocialAction(actor, target, payload?.actionDef || {}, payload?.testResult || { success: true });
            emit('Social:ActionResolved', { actorId: actor.id, targetId: target.id, ...res }, 'public');
            return res;
        }
    });

    session.registerCommand('Psychosocial:Stimulus', {
        allowedRoles: ['referee', 'player', 'system'],
        handler: ({ state, payload, emit }) => {
            if (!state._psychosocialMachine) {
                state._psychosocialMachine = new PsychosocialStateMachine();
            }
            const machine = payload?.stateMachine || state._psychosocialMachine;
            const res = machine.applyStimulus(payload?.characterId, payload?.stimulus || {});
            emit('Psychosocial:StimulusApplied', { characterId: payload?.characterId, ...res }, 'public');
            return res;
        }
    });
}
