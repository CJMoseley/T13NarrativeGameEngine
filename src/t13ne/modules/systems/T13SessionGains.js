/**
 * @module Modules/Systems/T13SessionGains
 * @description Authoritative Gain Event Reactor & Narrative Gain Claim/Approval commands
 * for T13Session:
 * - In-session reactor (`core:gain-reactor`) evaluating Persona Ordeal Gains, deterministic
 *   I-Ching Gains, and semantic observation-tag Gains
 * - Commands: `Observation:Record`, `Gain:Claim`, `Gain:Approve`, `Gain:Reject`
 * - Extensible via `session.gainTriggers`, `session.registerRuleHook('gain:*', ...)`,
 *   `session.registerEventReactor(...)`, and `session.registerPlugin(...)`
 */

import {
    applyStoredChiCap,
    getMaxStoredChi,
    normalizeGainCurrency,
    resolveStandardGainAmount
} from '../mechanics/T13GainRules.js';
import { createCoreGainTriggerRegistry } from '../mechanics/T13GainTriggers.js';
import { createRuleSettings, isRuleEnabled } from '../mechanics/T13RuleSettings.js';

function clone(value) {
    if (value === null || value === undefined || typeof value !== 'object') return value;
    if (typeof structuredClone === 'function') return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
}

function makeErr(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
}

function ensureCharacterSway(character) {
    if (!character.sway || typeof character.sway !== 'object') {
        character.sway = { Chi: 0, Yarn: 0, Twists: 0, 'Tao:Yin': 0, 'Tao:Yang': 0 };
    }
    return character.sway;
}

export function awardGainToCharacter({ session, state, character, match, event = null, emit, revision = session.revision }) {
    const rules = state.ruleSettings || createRuleSettings('full');
    const rawCurrency = normalizeGainCurrency(match.currency || 'Chi');

    let resolved;
    if (match.amount === undefined || match.amount === null || String(match.amount).toLowerCase() === 'standard') {
        resolved = resolveStandardGainAmount(character, rawCurrency, {
            rngInt: (min, max) => session.nextInt(min, max),
            mode: match.mode || 'score',
            personalityBoon: match.personalityBoon
        });
    } else {
        const numericAmount = Number(match.amount);
        if (!Number.isFinite(numericAmount) || numericAmount < 0) {
            throw makeErr('INVALID_AMOUNT', `Gain amount '${match.amount}' must be a non-negative finite number or 'Standard'.`);
        }
        resolved = {
            currency: rawCurrency,
            amount: numericAmount,
            method: 'explicit'
        };
    }

    const hooked = session.applyRuleHooks(
        'gain:resolveAmount',
        { currency: resolved.currency, amount: resolved.amount, match: clone(match), method: resolved.method },
        { event, character, state, session }
    );

    const finalCurrency = normalizeGainCurrency(hooked?.currency ?? resolved.currency);
    const requestedAmount = Math.max(0, Number(hooked?.amount ?? resolved.amount) || 0);
    if (requestedAmount <= 0) {
        return null;
    }

    let awardedAmount = requestedAmount;
    let overflow = 0;
    let capped = false;
    let newBalance = null;

    if (finalCurrency === 'Stress') {
        if (!character.stressState || typeof character.stressState !== 'object') {
            character.stressState = {};
        }
        const key = 'Gain:Stress';
        if (!character.stressState[key]) character.stressState[key] = { stress: 0, strains: 0, shocks: 0 };
        character.stressState[key].stress += requestedAmount;
        newBalance = character.stressState[key].stress;
    } else {
        const sway = ensureCharacterSway(character);
        const cur = Number(sway[finalCurrency] ?? 0) || 0;
        if (finalCurrency === 'Chi' && isRuleEnabled(rules, 'enforceMaxStoredChi')) {
            const baseCap = getMaxStoredChi(character);
            const finalCap = session.applyRuleHooks('gain:maxStoredChi', baseCap, { character, state, session, match });
            const capRes = applyStoredChiCap(cur, requestedAmount, finalCap);
            awardedAmount = capRes.awarded;
            overflow = capRes.overflow;
            capped = capRes.capped;
            sway.Chi = capRes.nextBalance;
            newBalance = capRes.nextBalance;
        } else {
            sway[finalCurrency] = cur + requestedAmount;
            newBalance = sway[finalCurrency];
        }
    }

    if (!Array.isArray(character.gainHistory)) character.gainHistory = [];
    const entry = {
        id: `gain-${character.id}-${character.gainHistory.length + 1}`,
        characterId: character.id,
        source: match.source || 'System',
        triggerId: match.id || null,
        gainKey: match.gainKey ?? null,
        dedupeKey: match.dedupeKey ?? null,
        currency: finalCurrency,
        amount: awardedAmount,
        requestedAmount,
        overflow,
        capped,
        reason: match.reason || match.id || 'Gain',
        sourceEventSeq: event?.seq ?? null,
        sourceEventType: event?.type ?? null,
        revision
    };
    character.gainHistory.push(entry);

    const isPrivateEvent = match.visibility === 'private' || Array.isArray(event?.visibility);
    const visibility = isPrivateEvent
        ? ['referee', `player:${character.ownerActorId || character.id}`]
        : 'public';

    emit('Gain:Awarded', {
        characterId: character.id,
        source: entry.source,
        triggerId: entry.triggerId,
        currency: entry.currency,
        amount: entry.amount,
        requestedAmount: entry.requestedAmount,
        overflow: entry.overflow,
        capped: entry.capped,
        balance: newBalance,
        reason: entry.reason,
        sourceEventSeq: entry.sourceEventSeq
    }, visibility);

    return { ...entry, balance: newBalance };
}

export function registerGainSystem(session) {
    const registry = createCoreGainTriggerRegistry();
    const origRegister = registry.register.bind(registry);
    const origDisable = registry.disable.bind(registry);

    registry.register = (trigger, opts) => {
        const unreg = origRegister(trigger, opts);
        if (typeof session._trackPluginCleanup === 'function') {
            session._trackPluginCleanup(unreg);
        }
        return unreg;
    };

    registry.disable = (id) => {
        const wasEnabled = registry.isEnabled(id);
        origDisable(id);
        if (wasEnabled && typeof session._trackPluginCleanup === 'function') {
            session._trackPluginCleanup(() => registry.enable(id));
        }
    };

    session.gainTriggers = registry;

    session.registerEventReactor({
        id: 'core:gain-reactor',
        eventTypes: [
            'Ordeal:CardsPlayed',
            'Card:DrawnPrivate',
            'Card:Prepared',
            'Card:Discarded',
            'Test:Resolved',
            'Wound:Applied',
            'Observation:Recorded',
            'Gain:Awarded'
        ],
        priority: 100,
        handler: ({ event, session: s, state, emit, revision }) => {
            const rules = state.ruleSettings || createRuleSettings('full');
            if (!isRuleEnabled(rules, 'autoGains')) return;
            const allowPersona = isRuleEnabled(rules, 'autoPersonaOrdealGains');
            const allowIChing = isRuleEnabled(rules, 'autoMechanicalIChingGains');

            for (const character of Object.values(state.characters || {})) {
                if (!character) continue;
                let matches = s.gainTriggers.evaluate({ event, character, state }).filter(m => {
                    if (m.source === 'Persona' && !allowPersona) return false;
                    if (m.source === 'IChing' && !allowIChing) return false;
                    return true;
                });

                matches = s.applyRuleHooks('gain:collectMatches', matches, { event, character, state, session: s });
                if (!Array.isArray(matches) || matches.length === 0) continue;

                const history = Array.isArray(character.gainHistory) ? character.gainHistory : [];
                for (const match of matches) {
                    if (!match || !match.id) continue;
                    const dupEvent = history.some(h => h.sourceEventSeq === event.seq && h.triggerId === match.id);
                    if (dupEvent) continue;
                    if (match.dedupeKey && history.some(h => h.dedupeKey === match.dedupeKey)) continue;

                    awardGainToCharacter({
                        session: s,
                        state,
                        character,
                        match,
                        event,
                        emit,
                        revision
                    });
                }
            }
        }
    });

    session.registerCommand('Observation:Record', {
        roles: ['player', 'referee', 'system'],
        handler: ({ state, actorId, actorRole, payload, emit }) => {
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const characterId = payload.characterId ? String(payload.characterId) : null;
            if (characterId) {
                const character = state.characters?.[characterId];
                if (!character) throw makeErr('NOT_FOUND', `Character '${characterId}' not found.`);
                if (!isAuthority && character.ownerActorId && character.ownerActorId !== actorId) {
                    throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own character '${characterId}'.`);
                }
            }
            const tags = Array.isArray(payload.tags)
                ? payload.tags.map(String)
                : (payload.tag ? [String(payload.tag)] : []);
            const evtPayload = {
                characterId,
                actorId,
                tags,
                category: payload.category ? String(payload.category) : 'general',
                context: clone(payload.context ?? {})
            };
            emit('Observation:Recorded', evtPayload, 'public');
            return evtPayload;
        }
    });

    session.registerCommand('Gain:Claim', {
        roles: ['player', 'referee', 'system'],
        handler: ({ session: s, state, actorId, actorRole, payload, revision, emit }) => {
            const rules = state.ruleSettings || createRuleSettings('full');
            const isAuthority = actorRole === 'referee' || actorRole === 'system';
            const characterId = String(payload.characterId ?? '');
            const character = state.characters?.[characterId];
            if (!character) throw makeErr('NOT_FOUND', `Character '${characterId}' not found.`);
            if (!isAuthority && character.ownerActorId && character.ownerActorId !== actorId) {
                throw makeErr('FORBIDDEN', `Actor '${actorId}' does not own character '${characterId}'.`);
            }

            const gainKey = payload.gainKey ? String(payload.gainKey) : null;
            if (gainKey && !payload.allowRepeat && Array.isArray(character.gainHistory) &&
                character.gainHistory.some(g => g.gainKey === gainKey)) {
                throw makeErr('GAIN_ALREADY_GRANTED', `Gain '${gainKey}' already awarded to '${characterId}'.`);
            }

            const claimSpec = {
                id: String(payload.triggerId ?? payload.sourceId ?? `claim:${payload.source || 'Narrative'}`),
                source: String(payload.source || 'Narrative'),
                sourceId: payload.sourceId ?? null,
                currency: normalizeGainCurrency(payload.currency ?? 'Chi'),
                amount: payload.amount ?? 'Standard',
                mode: payload.mode ?? 'score',
                reason: String(payload.reason ?? payload.condition ?? 'Narrative Gain'),
                gainKey
            };

            if (isAuthority || !isRuleEnabled(rules, 'requireRefereeGainApproval')) {
                const awarded = awardGainToCharacter({
                    session: s,
                    state,
                    character,
                    match: claimSpec,
                    event: null,
                    emit,
                    revision
                });
                return { status: 'Approved', awarded };
            }

            if (!state.pendingGainClaims || typeof state.pendingGainClaims !== 'object') {
                state.pendingGainClaims = {};
            }
            const claimId = String(payload.claimId ?? `claim-${revision}-${Object.keys(state.pendingGainClaims).length + 1}`);
            const claim = {
                ...claimSpec,
                id: claimId,
                triggerId: claimSpec.id,
                characterId,
                ownerActorId: character.ownerActorId ?? actorId,
                claimedBy: actorId,
                status: 'Pending',
                revision
            };
            state.pendingGainClaims[claimId] = claim;
            emit('Gain:Claimed', { claim: clone(claim) }, 'public');
            return { status: 'Pending', claim: clone(claim) };
        }
    });

    session.registerCommand('Gain:Approve', {
        roles: ['referee', 'system'],
        handler: ({ session: s, state, actorId, payload, revision, emit }) => {
            const claimId = String(payload.claimId ?? '');
            const claim = state.pendingGainClaims?.[claimId];
            if (!claim) throw makeErr('NOT_FOUND', `Pending gain claim '${claimId}' not found.`);
            if (claim.status !== 'Pending') {
                throw makeErr('INVALID_CLAIM_STATE', `Gain claim '${claimId}' is already '${claim.status}'.`);
            }
            const character = state.characters?.[claim.characterId];
            if (!character) throw makeErr('NOT_FOUND', `Character '${claim.characterId}' not found.`);

            if (claim.gainKey && !payload.allowRepeat && Array.isArray(character.gainHistory) &&
                character.gainHistory.some(g => g.gainKey === claim.gainKey)) {
                throw makeErr('GAIN_ALREADY_GRANTED', `Gain '${claim.gainKey}' already awarded to '${claim.characterId}'.`);
            }

            const awarded = awardGainToCharacter({
                session: s,
                state,
                character,
                match: {
                    ...claim,
                    id: claim.triggerId || claim.id,
                    currency: payload.currency ?? claim.currency,
                    amount: payload.amount ?? claim.amount,
                    reason: payload.reason ?? claim.reason
                },
                event: null,
                emit,
                revision
            });

            claim.status = 'Approved';
            claim.adjudicatedBy = actorId;
            claim.adjudicatedAtRevision = revision;

            emit('Gain:Approved', { claimId, characterId: claim.characterId, adjudicatedBy: actorId, awarded: clone(awarded) }, 'public');
            return { status: 'Approved', claim: clone(claim), awarded };
        }
    });

    session.registerCommand('Gain:Reject', {
        roles: ['referee', 'system'],
        handler: ({ state, actorId, payload, revision, emit }) => {
            const claimId = String(payload.claimId ?? '');
            const claim = state.pendingGainClaims?.[claimId];
            if (!claim) throw makeErr('NOT_FOUND', `Pending gain claim '${claimId}' not found.`);
            if (claim.status !== 'Pending') {
                throw makeErr('INVALID_CLAIM_STATE', `Gain claim '${claimId}' is already '${claim.status}'.`);
            }
            claim.status = 'Rejected';
            claim.adjudicatedBy = actorId;
            claim.adjudicatedAtRevision = revision;
            claim.rejectionReason = payload.reason ? String(payload.reason) : '';

            emit('Gain:Rejected', { claimId, characterId: claim.characterId, adjudicatedBy: actorId, reason: claim.rejectionReason }, 'public');
            return { status: 'Rejected', claim: clone(claim) };
        }
    });
}

export default {
    awardGainToCharacter,
    registerGainSystem
};
