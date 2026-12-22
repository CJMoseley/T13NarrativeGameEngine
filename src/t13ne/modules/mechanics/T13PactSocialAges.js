/**
 * @module Modules/Mechanics/T13PactSocialAges
 * @description Canonical T13 Pacts and Yarn Card Social Ages (cards.json + Sway Pact & Size tables).
 *
 *  - Every social group (societies, peoples/species, inhabitants, corporations, racing leagues,
 *    station communities, and ship crews) is modeled as a canonical T13 Pact Descendant
 *    (`descendantType: 'Pact'`, `incarna: 'Dominion'`, `masterAnnex.annexType: 'Pact'`).
 *  - Each Pact tracks its active Yarn Card Social Age (`card.Age`) and `socialAgeHistory`.
 *  - Planetary and system-wide Pacts explicitly encode T13 demographic rules: most Pact members
 *    are Extras (`Vex`, `Chorus`, `Cast`) and at best `Grunt`s (`typicalCeiling: 'Grunt'`).
 */

import cardsData from '../../data/cards/cards.json' with { type: 'json' };
import pactTypesData from '../../data/json/sway/sway_descendants_pacts.json' with { type: 'json' };
import pactMembershipData from '../../data/json/sway/sway_descendants_pacts_membership.json' with { type: 'json' };
import sizesData from '../../data/json/sway/sway_sizes.json' with { type: 'json' };
import charactersData from '../../data/json/sway/sway_characters.json' with { type: 'json' };
import ProcGen from '../../procgen/ProcGen.js';
import { costDescendant } from '../../procgen/sway/SwayCosting.js';

export const EXTRA_CHARACTER_TIERS = Object.freeze(['Vex', 'Chorus', 'Cast']);
export const TYPICAL_PACT_CEILING = 'Grunt';

function buildSocialAgeRecord(rawCard) {
    const corner = String(rawCard?.Card_Corner || '').trim();
    const iconSuit = String(rawCard?.IconSuit || '').trim();
    const suitNum = Number(rawCard?.Suit) || 0;
    const suitNames = { 1: 'Diamonds', 2: 'Hearts', 3: 'Clubs', 4: 'Spades', 5: 'Wildcard' };
    const ageType = String(rawCard?.Age?.Type || 'Opportunity').trim();
    return Object.freeze({
        cardKey: `${corner}${iconSuit}`,
        cardCorner: corner,
        cardName: String(rawCard?.Card || corner),
        suit: suitNames[suitNum] || 'Unknown',
        iconSuit,
        pips: Number(rawCard?.Pips) || 0,
        facet: String(rawCard?.Facet || ''),
        yarnName: String(rawCard?.Yarn?.Yarn_Name || ''),
        ageType,
        title: `Age of ${ageType}`,
        description: String(rawCard?.Age?.Description || '').trim(),
        rules: String(rawCard?.Age?.Rules || '').trim()
    });
}

export const YARN_SOCIAL_AGES = Object.freeze(
    (cardsData || [])
        .filter(c => c && c.Age && c.Age.Type)
        .map(buildSocialAgeRecord)
);

export const PACT_TYPES = Object.freeze(
    (pactTypesData || []).map(row => Object.freeze({ ...row }))
);

export const PACT_MEMBERSHIP_TIERS = Object.freeze(
    (pactMembershipData || []).map(row => Object.freeze({ ...row }))
);

export const PACT_CHARACTER_TIERS = Object.freeze(
    (charactersData || [])
        .filter(row => ['Vex', 'Chorus', 'Cast', 'Grunt', 'Hero', 'Force-of-Nature'].includes(row.Type))
        .map(row => Object.freeze({ ...row }))
);

const CATEGORY_DEFAULT_PACT_TYPE = Object.freeze({
    crew: 'Group Pact',
    station: 'Guild Pact',
    corporation: 'Guild Pact',
    league: 'League Pact',
    society: 'Society Pact',
    inhabitants: 'Society Pact',
    species: 'Nation Pact',
    people: 'Nation Pact'
});

const CATEGORY_DEFAULT_POPULATION = Object.freeze({
    crew: 5,
    station: 450,
    corporation: 12000,
    league: 2500,
    society: 2500000,
    inhabitants: 5000000,
    species: 1000000000,
    people: 1000000000
});

function resolvePactTypeRecord(pactType, pactCategory = 'society') {
    const requested = pactType || CATEGORY_DEFAULT_PACT_TYPE[pactCategory] || 'Society Pact';
    const norm = String(requested).trim().toLowerCase();
    return PACT_TYPES.find(p =>
        p.Type.toLowerCase() === norm ||
        p.Type.toLowerCase().replace(/\s+pact$/, '') === norm.replace(/\s+pact$/, '')
    ) || PACT_TYPES.find(p => p.Type === 'Society Pact') || PACT_TYPES[0];
}

function parseGroupSizeThreshold(label) {
    if (!label) return null;
    const text = String(label).trim();
    if (/^\s*An Individual\s*\(1\)/i.test(text)) return 1;
    const ltMatch = text.match(/<\s*([\d,]+)/);
    if (ltMatch) {
        const parsed = Number(ltMatch[1].replace(/,/g, ''));
        return Number.isFinite(parsed) ? Math.max(1, parsed - 1) : null;
    }
    const plusMatch = text.match(/([\d,]+)\+/);
    if (plusMatch) {
        const parsed = Number(plusMatch[1].replace(/,/g, ''));
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

const PARSED_GROUP_SIZES = (sizesData || [])
    .filter(row => String(row.Group_Size || '').trim().length > 0)
    .map(row => ({
        chi: Number(row.Chi) || 0,
        label: String(row.Group_Size).trim(),
        maxMembers: parseGroupSizeThreshold(row.Group_Size)
    }));

/**
 * Looks up a Yarn Card Social Age record by `ageType` (e.g. `"Reason"`, `"War"`, `"Industry"`).
 */
export function getSocialAgeByType(typeName) {
    const query = String(typeName ?? '').replace(/^Age of\s+/i, '').trim().toLowerCase();
    if (!query) return null;
    return YARN_SOCIAL_AGES.find(a => a.ageType.toLowerCase() === query) || null;
}

/**
 * Looks up a Yarn Card Social Age record by card key (e.g. `"A♦"`, `"7♠"`).
 */
export function getSocialAgeByCard(cardKey) {
    const query = String(cardKey ?? '').trim().toLowerCase();
    if (!query) return null;
    return YARN_SOCIAL_AGES.find(a => a.cardKey.toLowerCase() === query) || null;
}

/**
 * Draws a Yarn Card Social Age from `cards.json` (or an initialized `CardsAPI` spread).
 */
export function drawSocialAge({ seed = null, prng = null, cardsApi = null, preferSuits = null } = {}) {
    if (seed === null && cardsApi?.isInitialized && typeof cardsApi.getCardSpread === 'function') {
        try {
            const spread = cardsApi.getCardSpread('gain');
            const cardData = spread?.cards?.[0]?.card?.data;
            const ageType = cardData?.Age?.Type;
            if (ageType) {
                const matched = getSocialAgeByType(ageType);
                if (matched) return { ...matched };
                return {
                    cardKey: `${cardData.Card_Corner || ''}${cardData.IconSuit || ''}`,
                    cardCorner: String(cardData.Card_Corner || ''),
                    cardName: String(cardData.Card || ''),
                    suit: 'Unknown',
                    iconSuit: String(cardData.IconSuit || ''),
                    pips: Number(cardData.Pips) || 0,
                    facet: String(cardData.Facet || ''),
                    yarnName: String(cardData.Yarn?.Yarn_Name || ''),
                    ageType: String(ageType),
                    title: `Age of ${ageType}`,
                    description: String(cardData.Age.Description || ''),
                    rules: String(cardData.Age.Rules || '')
                };
            }
        } catch {
            // Fall back cleanly to deterministic Yarn deck draw
        }
    }

    let pool = YARN_SOCIAL_AGES;
    if (Array.isArray(preferSuits) && preferSuits.length > 0) {
        const suitSet = new Set(preferSuits.map(s => String(s).toLowerCase()));
        const filtered = YARN_SOCIAL_AGES.filter(a => suitSet.has(a.suit.toLowerCase()));
        if (filtered.length > 0) pool = filtered;
    }

    const rng = prng || ProcGen.create32PRNG(ProcGen.deriveSeed(String(seed ?? 'social-age'), 'yarn-social-age'));
    const idx = Math.floor(rng.nextDouble() * pool.length) % pool.length;
    return { ...pool[idx] };
}

/**
 * Matches a group population count to `sway_sizes.json` `Group_Size` Chi & label.
 */
export function resolveGroupSizeTier(memberCount = 1) {
    const count = Math.max(1, Math.floor(Number(memberCount) || 1));
    let matched = PARSED_GROUP_SIZES[0] || { chi: 0, label: 'An Individual (1)', maxMembers: 1 };

    for (const row of PARSED_GROUP_SIZES) {
        matched = row;
        if (row.maxMembers !== null && count <= row.maxMembers) {
            break;
        }
        if (row.maxMembers === null && row.chi >= 203 && count >= 1e18) {
            break;
        }
        if (row.maxMembers === null && row.chi >= 203) {
            // Cap astronomical qualitative tiers unless count reaches quintillions
            matched = PARSED_GROUP_SIZES.find(r => r.chi === 203) || row;
            break;
        }
    }

    return {
        chi: matched.chi,
        label: matched.label,
        memberCount: count
    };
}

/**
 * Computes T13 demographic composition for a Pact.
 * Planetary and societal Pacts explicitly enforce that most members are Extras (Vex, Chorus, Cast)
 * and at best Grunts (`typicalCeiling: 'Grunt'`), with zero unsolicited Heroes or Yarn-Tellers.
 */
export function buildPactDemographics({
    populationCount = 100000,
    pactCategory = 'society',
    members = null,
    allowHeroExceptions = false
} = {}) {
    const cat = String(pactCategory || 'society').toLowerCase();

    if (cat === 'crew' && Array.isArray(members) && members.length > 0) {
        const counts = { Vex: 0, Chorus: 0, Cast: 0, Grunt: 0, Hero: 0 };
        for (const m of members) {
            const tier = String(m?.characterTier || (m?.isAI ? 'Chorus' : 'Grunt'));
            if (Object.hasOwn(counts, tier)) counts[tier] += 1;
            else counts.Chorus += 1;
        }
        const total = Math.max(1, members.length);
        const extrasTotal = counts.Vex + counts.Chorus + counts.Cast;
        const ceiling = counts.Hero > 0
            ? 'Hero'
            : counts.Grunt > 0
                ? 'Grunt'
                : counts.Cast > 0
                    ? 'Cast'
                    : 'Chorus';
        return {
            populationCount: total,
            mostMembersAreExtras: extrasTotal >= counts.Grunt && extrasTotal > 0,
            typicalCeiling: ceiling,
            summary: `Crew Pact (${total} members): ${extrasTotal} Extra(s) and ${counts.Grunt} Grunt(s); typical ceiling ${ceiling}.`,
            extrasShare: Number((extrasTotal / total).toFixed(4)),
            gruntShare: Number((counts.Grunt / total).toFixed(4)),
            heroOrAboveShare: Number((counts.Hero / total).toFixed(4)),
            extraBreakdown: {
                Vex: Number((counts.Vex / total).toFixed(4)),
                Chorus: Number((counts.Chorus / total).toFixed(4)),
                Cast: Number((counts.Cast / total).toFixed(4))
            },
            tierCounts: counts
        };
    }

    const total = Math.max(1, Math.floor(Number(populationCount) || 1));
    const extrasShare = cat === 'station' ? 0.94 : 0.96;
    const gruntShare = Number((1 - extrasShare).toFixed(4));
    const heroOrAboveShare = allowHeroExceptions ? 0.0001 : 0;

    const vexRatio = 0.25;
    const chorusRatio = 0.57;
    const castRatio = 0.14;

    const extrasTotal = Math.max(1, Math.round(total * extrasShare));
    const gruntCount = Math.max(0, total - extrasTotal);
    const vexCount = Math.round(total * vexRatio);
    const chorusCount = Math.round(total * chorusRatio);
    const castCount = Math.max(0, extrasTotal - vexCount - chorusCount);

    return {
        populationCount: total,
        mostMembersAreExtras: true,
        typicalCeiling: TYPICAL_PACT_CEILING,
        summary: 'Most Pact members are Extras (Vex, Chorus, Cast); at best Grunts.',
        extrasShare,
        gruntShare,
        heroOrAboveShare,
        extraBreakdown: {
            Vex: vexRatio,
            Chorus: chorusRatio,
            Cast: castRatio
        },
        tierCounts: {
            Vex: vexCount,
            Chorus: chorusCount,
            Cast: castCount,
            Grunt: gruntCount,
            Hero: 0
        }
    };
}

/**
 * Instantiates a canonical T13 Pact Descendant (`descendantType: 'Pact'`, `incarna: 'Dominion'`,
 * `masterAnnex.annexType: 'Pact'`) with an active Yarn Card Social Age and demographic distribution.
 */
export const CHARACTER_TYPE_CHI_COSTS = Object.freeze({
    Vex: 1,
    Extra: 1,
    Chorus: 2,
    Cast: 3,
    Grunt: 5,
    Hero: 13,
    Mercari: 13,
    Solo: 16,
    'Yarn-Teller': 21,
    'Force-of-Nature': 34
});

export function resolveMostPowerfulMemberChi(members = [], explicitMaxCharacterType = null, fallbackChi = 2) {
    if (explicitMaxCharacterType && CHARACTER_TYPE_CHI_COSTS[explicitMaxCharacterType] !== undefined) {
        return CHARACTER_TYPE_CHI_COSTS[explicitMaxCharacterType];
    }
    if (Array.isArray(members) && members.length > 0) {
        let best = 0;
        for (const m of members) {
            const tier = m?.characterTier || m?.characterType || m?.type || 'Grunt';
            const chi = Number(m?.characterTypeChi ?? CHARACTER_TYPE_CHI_COSTS[tier] ?? 0);
            if (chi > best) best = chi;
        }
        if (best > 0) return best;
    }
    return Math.max(1, Number(fallbackChi) || 2);
}

export function createT13Pact(spec = {}) {
    const pactCategory = String(spec.pactCategory || 'society').toLowerCase();
    const pactRecord = resolvePactTypeRecord(spec.pactType, pactCategory);
    const name = String(spec.name || `Unnamed ${pactRecord.Type}`).trim();
    const populationCount = Math.max(
        1,
        Math.floor(Number(spec.populationCount) || (Array.isArray(spec.members) && spec.members.length) || CATEGORY_DEFAULT_POPULATION[pactCategory] || 1000)
    );

    const socialAge = spec.socialAge && spec.socialAge.ageType
        ? { ...spec.socialAge }
        : drawSocialAge({ seed: spec.seed ?? name, prng: spec.prng, cardsApi: spec.cardsApi, preferSuits: spec.preferSuits });

    const groupSize = resolveGroupSizeTier(populationCount);
    const members = Array.isArray(spec.members)
        ? spec.members.map(m => ({
            id: m.id || m.occupantId || m.charId || 'member',
            name: m.name || m.occupantId || m.role?.title || 'Member',
            role: m.role?.id || m.role || 'member',
            characterTier: m.characterTier || (m.isAI ? 'Chorus' : 'Grunt'),
            membershipType: m.membershipType || (m.isAI ? 'Paid Membership' : 'Belonging Membership'),
            isAI: Boolean(m.isAI)
        }))
        : [];

    const demographics = buildPactDemographics({
        populationCount,
        pactCategory,
        members,
        allowHeroExceptions: Boolean(spec.allowHeroExceptions)
    });

    const commonality = spec.commonality || (
        pactCategory === 'species' || pactCategory === 'people'
            ? 'Ubiquitous'
            : pactCategory === 'league'
                ? 'Uncommon'
                : 'Common'
    );
    const state = spec.state || 'Pristine';
    const mostPowerfulMemberChi = resolveMostPowerfulMemberChi(
        members,
        spec.mostPowerfulCharacterType || spec.maxCharacterType || null,
        Number(pactRecord.Chi) || 2
    );
    const pactAnnexBoon = mostPowerfulMemberChi + groupSize.chi;
    const pricing = costDescendant({
        type: 'Pact',
        incarna: 'Dominion',
        annexChi: pactAnnexBoon,
        commonality,
        state
    });

    const pactId = spec.id || `pact-${pactCategory}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

    return {
        id: pactId,
        name,
        descendantType: 'Pact',
        incarna: 'Dominion',
        pactCategory,
        pactType: pactRecord.Type,
        pactTierChi: Number(pactRecord.Chi) || 2,
        description: pactRecord.Sway_Type_Description || '',
        groupSize,
        masterAnnex: {
            id: `${pactId}-annex`,
            name: `${name} Pact`,
            annexType: 'Pact',
            pactType: pactRecord.Type,
            mostPowerfulMemberChi,
            groupSizeChi: groupSize.chi,
            groupSizeLabel: groupSize.label,
            boon: pactAnnexBoon,
            annexChi: pactAnnexBoon,
            facet: 'Dominion'
        },
        socialAge,
        socialAgeHistory: [socialAge],
        demographics,
        members,
        commonality,
        state,
        pricing,
        techniques: Array.isArray(spec.techniques) ? [...spec.techniques] : [],
        annexes: Array.isArray(spec.annexes) ? [...spec.annexes] : []
    };
}

/**
 * Transitions a Pact onto a new Yarn Card Social Age while appending to `socialAgeHistory`.
 */
export function advancePactSocialAge(pact, { seed = null, prng = null, cardsApi = null, reason = '' } = {}) {
    if (!pact) return null;
    const prevKey = pact.socialAge?.cardKey || null;
    const baseSeed = String(seed ?? `${pact.id || pact.name}:age-${(pact.socialAgeHistory?.length || 1) + 1}`);

    let nextAge = drawSocialAge({ seed: seed ?? baseSeed, prng, cardsApi });
    if (prevKey && nextAge.cardKey === prevKey && YARN_SOCIAL_AGES.length > 1) {
        const curIdx = YARN_SOCIAL_AGES.findIndex(a => a.cardKey === prevKey);
        nextAge = { ...YARN_SOCIAL_AGES[(curIdx + 1) % YARN_SOCIAL_AGES.length] };
    }

    const recorded = reason ? { ...nextAge, reason } : nextAge;
    pact.socialAge = recorded;
    if (!Array.isArray(pact.socialAgeHistory)) {
        pact.socialAgeHistory = [];
    }
    pact.socialAgeHistory.push(recorded);
    return recorded;
}
