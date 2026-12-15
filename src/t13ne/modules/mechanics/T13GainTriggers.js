/**
 * @module Modules/Mechanics/T13GainTriggers
 * @description Extensible Gain trigger registry for automatic and game-plugin-driven
 * T13 Gains (24 Persona Ordeal Gain Chi triggers, deterministic I-Ching triggers,
 * and semantic observation-tag triggers). Zero browser globals.
 */

import { FACET_CATALOG, SUIT_ID_BY_NAME, getFacetMeta } from './T13TestRules.js';
import {
    normalizeCharacterIChing,
    evaluateIChingGains
} from './T13IChingRuntime.js';

function normStr(val) {
    return String(val ?? '').trim().toLowerCase();
}

function getCharacterPersonaEntries(character = {}) {
    const entries = [];
    if (character?.persona) entries.push(character.persona);
    if (character?.personaDetails?.Name) entries.push(character.personaDetails.Name);
    if (character?.personaDetails?.Facet) entries.push(character.personaDetails.Facet);
    if (Array.isArray(character?.personas)) entries.push(...character.personas);
    if (Array.isArray(character?.personalityAnnex?.personas)) entries.push(...character.personalityAnnex.personas);
    return entries;
}

function getCharacterCoreEntries(character = {}) {
    const entries = [];
    if (character?.core) entries.push(character.core);
    if (Array.isArray(character?.cores)) entries.push(...character.cores);
    if (Array.isArray(character?.personalityAnnex?.cores)) entries.push(...character.personalityAnnex.cores);
    return entries;
}

/**
 * Checks whether a character owns a given Persona (by Facet name or Persona name).
 * @param {object} character
 * @param {string} facetOrPersonaName
 * @returns {boolean}
 */
export function characterHasPersona(character, facetOrPersonaName) {
    if (!character || !facetOrPersonaName) return false;
    const meta = getFacetMeta(facetOrPersonaName);
    const targets = new Set([normStr(facetOrPersonaName)]);
    if (meta?.FacetName) targets.add(normStr(meta.FacetName));
    if (meta?.Persona?.Name) targets.add(normStr(meta.Persona.Name));
    if (meta?.FacetIndex !== undefined) targets.add(String(meta.FacetIndex));

    for (const entry of getCharacterPersonaEntries(character)) {
        if (!entry) continue;
        if (typeof entry === 'string' || typeof entry === 'number') {
            if (targets.has(normStr(entry))) return true;
        } else if (typeof entry === 'object') {
            for (const candidate of [entry.facet, entry.Facet, entry.name, entry.Name, entry.persona, entry.Persona]) {
                if (candidate !== undefined && targets.has(normStr(candidate))) return true;
            }
        }
    }
    return false;
}

/**
 * Checks whether a character owns a given Core (by Facet name or Core name).
 * @param {object} character
 * @param {string} facetOrCoreName
 * @returns {boolean}
 */
export function characterHasCore(character, facetOrCoreName) {
    if (!character || !facetOrCoreName) return false;
    const meta = getFacetMeta(facetOrCoreName);
    const targets = new Set([normStr(facetOrCoreName)]);
    if (meta?.FacetName) targets.add(normStr(meta.FacetName));
    if (meta?.Core) targets.add(normStr(meta.Core));

    for (const entry of getCharacterCoreEntries(character)) {
        if (!entry) continue;
        if (typeof entry === 'string' || typeof entry === 'number') {
            if (targets.has(normStr(entry))) return true;
        } else if (typeof entry === 'object') {
            for (const candidate of [entry.facet, entry.Facet, entry.name, entry.Name, entry.core, entry.Core]) {
                if (candidate !== undefined && targets.has(normStr(candidate))) return true;
            }
        }
    }
    return false;
}

/**
 * Checks whether a character has the given I-Ching Hexagram (and optional active changing Line).
 * Handles both `[hex1Index, hex2Index]` pairs (from Tapestry/Character) and rich I-Ching objects.
 * @param {object} character
 * @param {number} hexNumber
 * @param {number|null} [lineNumber=null]
 * @returns {boolean}
 */
export function characterHasIChingGain(character, hexNumber, lineNumber = null) {
    const raw = character?.ichingProfile || character?.iching;
    if (!raw || typeof raw !== 'object') return false;
    const profile = normalizeCharacterIChing(raw);
    if (!profile || profile.isTwisted) return false;
    if (profile.hexagramNumber !== Number(hexNumber)) return false;
    if (lineNumber === null || lineNumber === undefined) return true;
    const line = Number(lineNumber);
    if ((Number(profile.changingMask) & (1 << (line - 1))) !== 0) {
        return true;
    }
    if (Array.isArray(profile.changingLines)) {
        return profile.changingLines.some(l => Number(l?.Line ?? l?.line ?? l) === line);
    }
    return false;
}

function isActingCharacter(event, character) {
    const p = event?.payload || {};
    if (p.characterId) return p.characterId === character.id;
    const actingActor = p.actorId ?? p.ownerId ?? (event?.type === 'Card:DrawnPrivate' ? p.targetActorId : null) ?? event?.actorId ?? null;
    if (!actingActor) return false;
    if (character.ownerActorId) return character.ownerActorId === actingActor;
    return character.id === actingActor;
}

function getCardSuitId(card) {
    if (!card || typeof card !== 'object') return null;
    if (card.suitId !== undefined && card.suitId !== null) return Number(card.suitId);
    const raw = card.suit ?? card.Suit ?? '';
    return SUIT_ID_BY_NAME[String(raw)] ?? null;
}

function getCardPips(card) {
    if (!card || typeof card !== 'object') return 0;
    return Number(card.pips ?? card.Pips ?? card.value ?? 0) || 0;
}

function hasCardOfSuit(cards, suitId) {
    return Array.isArray(cards) && cards.some(c => getCardSuitId(c) === suitId);
}

/**
 * Extensible registry of Gain trigger predicates.
 */
export class GainTriggerRegistry {
    #triggers = new Map();
    #disabled = new Set();
    #seq = 0;

    register(trigger, { replace = false } = {}) {
        if (!trigger || typeof trigger !== 'object') {
            throw new TypeError('GainTriggerRegistry.register requires a trigger object.');
        }
        const id = String(trigger.id ?? '').trim();
        if (!id) throw new Error('Gain trigger requires a non-empty string id.');
        if (typeof trigger.match !== 'function') {
            throw new TypeError(`Gain trigger '${id}' requires a match(ctx) function.`);
        }
        if (this.#triggers.has(id) && !replace) {
            throw new Error(`Gain trigger '${id}' is already registered.`);
        }
        const eventTypes = trigger.eventTypes === '*' || trigger.eventTypes == null
            ? '*'
            : (Array.isArray(trigger.eventTypes) ? trigger.eventTypes.map(String) : [String(trigger.eventTypes)]);
        const entry = {
            id,
            source: String(trigger.source || 'Custom'),
            currency: String(trigger.currency || 'Chi'),
            eventTypes,
            priority: Number(trigger.priority ?? 0) || 0,
            dedupeScope: String(trigger.dedupeScope || 'event'),
            visibility: trigger.visibility || 'inherit',
            order: ++this.#seq,
            match: trigger.match
        };
        this.#triggers.set(id, entry);
        return () => {
            if (this.#triggers.get(id) === entry) {
                this.#triggers.delete(id);
                this.#disabled.delete(id);
            }
        };
    }

    unregister(id) {
        const key = String(id ?? '');
        this.#disabled.delete(key);
        return this.#triggers.delete(key);
    }

    disable(id) {
        this.#disabled.add(String(id ?? ''));
    }

    enable(id) {
        this.#disabled.delete(String(id ?? ''));
    }

    isEnabled(id) {
        const key = String(id ?? '');
        return this.#triggers.has(key) && !this.#disabled.has(key);
    }

    list() {
        return Array.from(this.#triggers.values())
            .sort((a, b) => (a.priority - b.priority) || (a.order - b.order))
            .map(t => ({
                id: t.id,
                source: t.source,
                currency: t.currency,
                eventTypes: t.eventTypes === '*' ? '*' : [...t.eventTypes],
                priority: t.priority,
                enabled: !this.#disabled.has(t.id)
            }));
    }

    evaluate({ event, character, state } = {}) {
        if (!event || !character) return [];
        const active = Array.from(this.#triggers.values())
            .filter(t => !this.#disabled.has(t.id) && (t.eventTypes === '*' || t.eventTypes.includes(event.type)))
            .sort((a, b) => (a.priority - b.priority) || (a.order - b.order));

        const matches = [];
        for (const trigger of active) {
            const out = trigger.match({ event, character, state });
            if (!out) continue;
            const items = Array.isArray(out) ? out : [out];
            for (const item of items) {
                if (!item) continue;
                const detail = item === true ? {} : item;
                matches.push({
                    id: trigger.id,
                    source: detail.source || trigger.source,
                    currency: detail.currency || trigger.currency,
                    amount: detail.amount ?? 'Standard',
                    reason: detail.reason || trigger.id,
                    dedupeKey: detail.dedupeKey ?? null,
                    visibility: detail.visibility || trigger.visibility,
                    meta: detail.meta ?? null
                });
            }
        }
        return matches;
    }
}

const PERSONA_ORDEAL_SPECS = [
    {
        facet: 'Awe',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            const tags = Array.isArray(p.tags) ? p.tags.map(normStr) : [];
            if (normStr(p.intent) === 'psych-attack' || tags.includes('psych-attack') || tags.includes('emotional-impact')) {
                return 'Idol Ordeal Gain: Psych Attack / emotional impact';
            }
            return null;
        }
    },
    {
        facet: 'Burden',
        eventTypes: ['Ordeal:CardsPlayed', 'Test:Resolved'],
        check: ({ event, state }) => {
            const p = event.payload || {};
            if (!p.usedDescendantId) return null;
            const desc = state?.descendants?.[p.usedDescendantId];
            if (desc && ['Phenomenon', 'Connection'].includes(desc.descendantType)) return null;
            return 'Reaper Ordeal Gain: Physical Descendant Annex used';
        }
    },
    {
        facet: 'Craft',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event, character, state }) => {
            const p = event.payload || {};
            const tags = Array.isArray(p.tags) ? p.tags.map(normStr) : [];
            if (tags.includes('created-descendant')) {
                return 'Smith Ordeal Gain: Created Descendant used in Ordeal';
            }
            if (p.usedDescendantId) {
                const desc = state?.descendants?.[p.usedDescendantId];
                if (desc && (desc.creatorId === character.id || desc.creator === character.id)) {
                    return 'Smith Ordeal Gain: Created Descendant used in Ordeal';
                }
            }
            return null;
        }
    },
    {
        facet: 'Dominion',
        eventTypes: ['Ordeal:CardsPlayed', 'Card:Prepared'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (p.targetIsAlly === true) {
                return 'Leader Ordeal Gain: Card played/prepared on an ally';
            }
            return null;
        }
    },
    {
        facet: 'Enigma',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (normStr(p.intent) === 'distract') {
                return 'Sphinx Ordeal Gain: Distract card played';
            }
            if (Array.isArray(p.played) && p.played.some(c => {
                const pips = getCardPips(c);
                return pips >= 2 && pips <= 4;
            })) {
                return 'Sphinx Ordeal Gain: Distract-level card played';
            }
            return null;
        }
    },
    {
        facet: 'Fury',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (normStr(p.intent) === 'attack' && hasCardOfSuit(p.played, 3)) {
                return 'Beast Ordeal Gain: Played Clubs to attack';
            }
            return null;
        }
    },
    {
        facet: 'Gossamer',
        eventTypes: ['Ordeal:CardsPlayed', 'Wound:Applied'],
        customMatch: ({ event, character }) => {
            const p = event.payload || {};
            if (event.type === 'Ordeal:CardsPlayed') {
                const targeted = (p.targetCharacterId && p.targetCharacterId === character.id) ||
                    (p.targetActorId && (p.targetActorId === character.ownerActorId || p.targetActorId === character.id));
                if (normStr(p.intent) === 'attack' && targeted) {
                    return { reason: 'Adventurer Ordeal Gain: Character attacked' };
                }
                return null;
            }
            if (event.type === 'Wound:Applied' && p.targetType === 'character' && p.targetId === character.id) {
                return { reason: 'Adventurer Ordeal Gain: Wound attack applied' };
            }
            return null;
        }
    },
    {
        facet: 'Heresy',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (normStr(p.intent) === 'attack' && hasCardOfSuit(p.played, 2)) {
                return 'Misfit Ordeal Gain: Played Hearts to attack';
            }
            return null;
        }
    },
    {
        facet: 'Inertia',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (normStr(p.actionType).startsWith('half')) {
                return 'Sloth Ordeal Gain: Half-Action taken';
            }
            return null;
        }
    },
    {
        facet: 'Jeer',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            const prev = p.previousPlayedCard;
            if (!prev || !Array.isArray(p.played)) return null;
            const prevSuit = getCardSuitId(prev);
            const prevPips = getCardPips(prev);
            const matched = p.played.some(c => {
                const s = getCardSuitId(c);
                const pips = getCardPips(c);
                return (prevSuit && s === prevSuit) || (prevPips > 0 && pips === prevPips);
            });
            return matched ? 'Mocker Ordeal Gain: Matched last played card Suit or Pips' : null;
        }
    },
    {
        facet: 'Key',
        eventTypes: ['Card:Prepared', 'Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (event.type === 'Card:Prepared' && getCardSuitId(p.card) === 4) {
                return 'Sleuth Ordeal Gain: Prepared Spades';
            }
            if (event.type === 'Ordeal:CardsPlayed' && normStr(p.intent) === 'prepare' && hasCardOfSuit(p.played, 4)) {
                return 'Sleuth Ordeal Gain: Played Spades to prepare';
            }
            return null;
        }
    },
    {
        facet: 'Liberty',
        eventTypes: ['Card:Prepared', 'Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (event.type === 'Card:Prepared' && getCardSuitId(p.card) === 2) {
                return 'Rake Ordeal Gain: Prepared Hearts';
            }
            if (event.type === 'Ordeal:CardsPlayed' && normStr(p.intent) === 'prepare' && hasCardOfSuit(p.played, 2)) {
                return 'Rake Ordeal Gain: Played Hearts to prepare';
            }
            return null;
        }
    },
    {
        facet: 'Miasma',
        eventTypes: ['Wound:Applied'],
        customMatch: ({ event, character, state }) => {
            const p = event.payload || {};
            if (p.targetType === 'character' && p.targetId === character.id) return null;
            if (p.targetType === 'descendant' || p.targetType === 'location') {
                const targetEnt = state?.descendants?.[p.targetId] || state?.locations?.[p.targetId];
                if (targetEnt && targetEnt.ownerId === character.id) return null;
            }
            return { reason: 'Catalyst Ordeal Gain: Another entity was Wounded' };
        }
    },
    {
        facet: 'Nature',
        eventTypes: ['Card:DrawnPrivate'],
        visibility: 'private',
        check: ({ event }) => {
            const p = event.payload || {};
            if (hasCardOfSuit(p.cards, 2)) {
                return 'Familiar Ordeal Gain: Drew Hearts';
            }
            return null;
        }
    },
    {
        facet: 'Orthodox',
        eventTypes: ['Ordeal:CardsPlayed', 'Card:Prepared'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (event.type === 'Card:Prepared' && getCardSuitId(p.card) === 1) {
                return 'Authority Ordeal Gain: Prepared Diamonds';
            }
            if (event.type === 'Ordeal:CardsPlayed' && normStr(p.intent) === 'lecture') {
                return 'Authority Ordeal Gain: Made Lecture attack';
            }
            return null;
        }
    },
    {
        facet: 'Phoenix',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (normStr(p.intent) === 'heal' && hasCardOfSuit(p.played, 2)) {
                return 'Healer Ordeal Gain: Played Hearts to heal';
            }
            return null;
        }
    },
    {
        facet: 'Quiet',
        eventTypes: ['Card:DrawnPrivate'],
        visibility: 'private',
        check: ({ event }) => {
            const p = event.payload || {};
            if (hasCardOfSuit(p.cards, 1)) {
                return 'Hermit Ordeal Gain: Drew Diamonds';
            }
            return null;
        }
    },
    {
        facet: 'Rook',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (normStr(p.intent) === 'defend' && hasCardOfSuit(p.played, 3)) {
                return 'Guardian Ordeal Gain: Played Clubs in defence';
            }
            return null;
        }
    },
    {
        facet: 'Sin',
        eventTypes: ['Card:Discarded'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (p.discardedLowerCard === true) {
                return 'Fiend Ordeal Gain: Discarded lower card to keep higher';
            }
            if (p.keptCard && Array.isArray(p.discarded)) {
                const keptPips = getCardPips(p.keptCard);
                if (p.discarded.some(c => getCardPips(c) < keptPips)) {
                    return 'Fiend Ordeal Gain: Discarded lower card to keep higher';
                }
            }
            return null;
        }
    },
    {
        facet: 'Trial',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (hasCardOfSuit(p.played, 4)) {
                return 'Athlete Ordeal Gain: Played Spades';
            }
            return null;
        }
    },
    {
        facet: 'Virtue',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (Array.isArray(p.played) && p.played.length > 0 && normStr(p.intent) !== 'attack') {
                return 'Hallow Ordeal Gain: Played card not to attack';
            }
            return null;
        }
    },
    {
        facet: 'Wyrd',
        eventTypes: ['Card:Prepared', 'Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (event.type === 'Card:Prepared' && getCardSuitId(p.card) === 3) {
                return 'Judge Ordeal Gain: Prepared Clubs';
            }
            if (event.type === 'Ordeal:CardsPlayed' && ['trap', 'snare'].includes(normStr(p.intent))) {
                return 'Judge Ordeal Gain: Set a Trap or Snare';
            }
            return null;
        }
    },
    {
        facet: 'Yonder',
        eventTypes: ['Ordeal:CardsPlayed', 'Test:Resolved'],
        check: ({ event }) => {
            const p = event.payload || {};
            if (p.paidRangeCost === true || p.usedRangeNimbed === true) {
                return 'Trailblazer Ordeal Gain: Acted at Range';
            }
            return null;
        }
    },
    {
        facet: 'Zeal',
        eventTypes: ['Ordeal:CardsPlayed'],
        check: ({ event }) => {
            const p = event.payload || {};
            const intent = normStr(p.intent);
            if (hasCardOfSuit(p.played, 1) && intent !== 'attack' && intent !== 'prepare') {
                return 'Fanatic Ordeal Gain: Played Diamonds as action';
            }
            return null;
        }
    }
];

/**
 * Creates the default T13 GainTriggerRegistry pre-loaded with all 24 Persona Ordeal
 * Gain Chi triggers, deterministic I-Ching triggers, and observation-tag triggers.
 * @returns {GainTriggerRegistry}
 */
export function createCoreGainTriggerRegistry() {
    const registry = new GainTriggerRegistry();

    for (const spec of PERSONA_ORDEAL_SPECS) {
        const meta = getFacetMeta(spec.facet) || FACET_CATALOG.find(f => f.FacetName === spec.facet);
        const id = `persona:${spec.facet.toLowerCase()}:ordeal`;
        registry.register({
            id,
            source: 'Persona',
            currency: 'Chi',
            eventTypes: spec.eventTypes,
            visibility: spec.visibility || 'inherit',
            priority: 10,
            match: ({ event, character, state }) => {
                if (!characterHasPersona(character, spec.facet)) return null;
                if (typeof spec.customMatch === 'function') {
                    return spec.customMatch({ event, character, state });
                }
                if (!isActingCharacter(event, character)) return null;
                const reason = spec.check({ event, character, state });
                if (!reason) return null;
                return {
                    reason,
                    meta: { facet: meta?.FacetName || spec.facet, persona: meta?.Persona?.Name || spec.facet }
                };
            }
        });
    }

    // Mechanical / deterministic I-Ching Gain subset
    registry.register({
        id: 'iching:1:line1',
        source: 'IChing',
        currency: 'Tao:Yin',
        eventTypes: ['Ordeal:CardsPlayed'],
        priority: 20,
        match: ({ event, character }) => {
            if (!characterHasIChingGain(character, 1, 1)) return null;
            if (!isActingCharacter(event, character)) return null;
            if (normStr(event.payload?.actionType) !== 'half-wait') return null;
            return { reason: 'I-Ching Hex 1 Line 1: Held action and waited' };
        }
    });

    registry.register({
        id: 'iching:10:line3',
        source: 'IChing',
        currency: 'Tao:Yang',
        eventTypes: ['Wound:Applied'],
        priority: 20,
        match: ({ event, character, state }) => {
            if (!characterHasIChingGain(character, 10, 3)) return null;
            const p = event.payload || {};
            const ownChar = p.targetType === 'character' && p.targetId === character.id;
            const ownDesc = p.targetType === 'descendant' && state?.descendants?.[p.targetId]?.ownerId === character.id;
            if (!ownChar && !ownDesc) return null;
            return { reason: 'I-Ching Hex 10 Line 3: Attacked/wounded or Descendant damaged' };
        }
    });

    registry.register({
        id: 'iching:10:line6',
        source: 'IChing',
        currency: 'Tao:Yin',
        eventTypes: ['Ordeal:CardsPlayed'],
        priority: 20,
        match: ({ event, character }) => {
            if (!characterHasIChingGain(character, 10, 6)) return null;
            if (!isActingCharacter(event, character)) return null;
            if (event.payload?.stageComplete !== true) return null;
            return { reason: 'I-Ching Hex 10 Line 6: Achieved Ordeal Stage completion' };
        }
    });

    registry.register({
        id: 'iching:11:main',
        source: 'IChing',
        currency: 'Chi',
        eventTypes: ['Gain:Awarded'],
        priority: 30,
        match: ({ event, character }) => {
            if (!characterHasIChingGain(character, 11, null)) return null;
            const p = event.payload || {};
            if (p.currency !== 'Chi') return null;
            if (!p.characterId || p.characterId === character.id) return null;
            return {
                reason: 'I-Ching Hex 11 (Peace): Another Character gained Chi nearby',
                dedupeKey: `iching11:${event.seq}`
            };
        }
    });

    // Universal dynamic I-Ching Hexagram & Changing Line gain evaluator (covers all 64 Hexagrams + 384 Lines for Players & NPCs)
    registry.register({
        id: 'iching:dynamic-character-gains',
        source: 'IChing',
        currency: 'Chi',
        eventTypes: ['Observation:Recorded', 'Ordeal:CardsPlayed', 'Wound:Applied'],
        priority: 25,
        match: ({ event, character }) => {
            const raw = character?.ichingProfile || character?.iching;
            if (!raw || typeof raw !== 'object') return null;
            if (!isActingCharacter(event, character)) return null;
            const p = event.payload || {};
            const tags = [
                ...(Array.isArray(p.tags) ? p.tags : []),
                p.actionType,
                p.intent,
                p.stageComplete ? 'stageComplete' : null,
                event.type === 'Wound:Applied' ? 'wounded' : null
            ].filter(Boolean);
            if (!tags.length) return null;
            const evalRes = evaluateIChingGains(raw, tags);
            if (!evalRes.awards.length) return null;
            return evalRes.awards.map((award, idx) => ({
                currency: award.currency || 'Chi',
                amount: award.amount || 'Standard',
                reason: award.reason,
                dedupeKey: `ichingdyn:${award.source}:${idx}:${event.seq}`,
                meta: { awards: evalRes.awards, awardIndex: idx }
            }));
        }
    });

    // Character-authored semantic observation-tag triggers
    registry.register({
        id: 'observation:character-tags',
        source: 'Observation',
        currency: 'Chi',
        eventTypes: ['Observation:Recorded'],
        priority: 40,
        match: ({ event, character }) => {
            const p = event.payload || {};
            if (p.characterId && p.characterId !== character.id) return null;
            if (!p.characterId && !isActingCharacter(event, character)) return null;
            const custom = Array.isArray(character.customGainTriggers) ? character.customGainTriggers : [];
            const tags = new Set((Array.isArray(p.tags) ? p.tags : []).map(normStr));
            for (const entry of custom) {
                if (!entry || !entry.tag) continue;
                if (tags.has(normStr(entry.tag))) {
                    return {
                        currency: entry.currency || 'Chi',
                        amount: entry.amount ?? 'Standard',
                        reason: entry.reason || `Observation tag '${entry.tag}'`,
                        dedupeKey: `obs:${entry.id || entry.tag}:${event.seq}`
                    };
                }
            }
            return null;
        }
    });

    return registry;
}

export default {
    GainTriggerRegistry,
    createCoreGainTriggerRegistry,
    characterHasPersona,
    characterHasCore,
    characterHasIChingGain
};
