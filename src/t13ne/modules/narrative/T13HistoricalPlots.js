/**
 * @module Modules/Narrative/T13HistoricalPlots
 * @description Canonical T13 Plot hierarchy (`Cycle` -> `Epic` -> `Volume` -> `Arc`/`Story`)
 * for Galactic, Era, Local System, and Planetary history, with Yarn Card Plot Significators,
 * Conflict Side Boons (`Dominant > Pressed`), and Pact Descendant Embodiments.
 */

import cardsData from '../../data/cards/cards.json' with { type: 'json' };
import plotSwayData from '../../data/json/sway/sway_plots.json' with { type: 'json' };
import ProcGen from '../../procgen/ProcGen.js';
import { createT13Pact, drawSocialAge } from '../mechanics/T13PactSocialAges.js';

export const NARRATIVE_ARCHETYPES = Object.freeze([
    'Ally', 'Antagonist', 'Comic Relief', 'Confidante', 'Critic', 'Cynic',
    'Ensemble', 'Everyone', 'Foil', 'Herald', 'Innocent', 'Mentor',
    'Outsider', 'Patron', 'Rival', 'Rogue', 'Scoundrel', 'Side-kick',
    'Stock', 'Wit'
]);

export const LOCAL_GROUP_TEMPLATES = Object.freeze([
    'Civic Syndicate',
    'Dockworkers Union',
    'Harmonic Guild',
    'Salvage Collective',
    'Free Pilots Club',
    'Transit Brotherhood',
    'Archivist Circle',
    'Border Watch'
]);

const BACKGROUND_FIRST_NAMES = Object.freeze([
    'Alden', 'Bryn', 'Corin', 'Dahlia', 'Eris', 'Fenn', 'Garrick', 'Hesper',
    'Ivor', 'Juno', 'Kaelen', 'Liora', 'Maren', 'Nolan', 'Orla', 'Pax'
]);

const BACKGROUND_SURNAMES = Object.freeze([
    'Vance', 'Kestrel', 'Torrence', 'Morrow', 'Sable', 'Quill', 'Renn', 'Voss',
    'Thorne', 'Mercer', 'Hale', 'solis', 'Drifter', 'Wren', 'Corvus', 'vale'
]);

function fnv1aHex(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Derives a compact, deterministic local seed adjusted from a parent seed and local context
 * (system coordinates, Mode, planet biome/Social Age, station, plot, or character role).
 */
export function deriveLocalSeed(parentSeed = 'root-seed', localContext = {}) {
    const scopeTag = String(localContext.scope || localContext.role || 'local')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'local';
    const entries = Object.entries(localContext || {})
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${String(v)}`);
    const rawDerived = ProcGen.deriveSeed(String(parentSeed ?? 'root-seed'), ...entries);
    return `${scopeTag}:${fnv1aHex(`${String(parentSeed ?? '')}|${entries.join('|')}|${rawDerived}`)}`;
}

export const CONFLICT_SIDES = Object.freeze([
    'Dominant',
    'Pressed',
    'Above',
    'Below',
    'Internal',
    'External',
    'Shadows',
    'DeeperShadows'
]);

export const SCOPE_MAX_BOONS = Object.freeze({
    Hamlet: 14,
    Village: 15,
    Town: 16,
    Station: 16,
    City: 17,
    County: 18,
    Country: 19,
    Continent: 20,
    World: 21,
    History: 22,
    System: 23,
    All: 24,
    Galaxy: 25,
    Multiverses: 26
});

const HAND_LIMITS_BY_RANK = Object.freeze({
    Scene: { min: 5, max: 26, maxFacetsPerSide: 2, suggestedEmbodiments: 1 },
    Act: { min: 6, max: 26, maxFacetsPerSide: 4, suggestedEmbodiments: 1 },
    'Sub-Plot': { min: 6, max: 26, maxFacetsPerSide: 4, suggestedEmbodiments: 1 },
    Story: { min: 7, max: 26, maxFacetsPerSide: 8, suggestedEmbodiments: 1 },
    Chapter: { min: 8, max: 26, maxFacetsPerSide: 12, suggestedEmbodiments: 2 },
    Arc: { min: 9, max: 37, maxFacetsPerSide: 12, suggestedEmbodiments: 4 },
    Volume: { min: 10, max: 50, maxFacetsPerSide: 18, suggestedEmbodiments: 8 },
    Epic: { min: 17, max: 50, maxFacetsPerSide: 24, suggestedEmbodiments: 16 },
    Cycle: { min: 21, max: 52, maxFacetsPerSide: 24, suggestedEmbodiments: 32 }
});

export const PLOT_RANKS = Object.freeze(
    Object.fromEntries(
        Object.keys(HAND_LIMITS_BY_RANK).map(rankName => {
            const swayRow = (plotSwayData || []).find(r =>
                String(r.Type || '').trim().toLowerCase() === rankName.toLowerCase()
            );
            const limits = HAND_LIMITS_BY_RANK[rankName];
            return [rankName, Object.freeze({
                rank: rankName,
                chi: Number(swayRow?.Chi) || 259,
                description: String(swayRow?.Sway_Type_Description || '').trim(),
                minHand: limits.min,
                maxHand: limits.max,
                maxFacetsPerSide: limits.maxFacetsPerSide,
                suggestedEmbodiments: limits.suggestedEmbodiments
            })];
        })
    )
);

const YARN_CARDS = (cardsData || []).filter(c => c && c.Yarn);

function normalizeSignificator(rawCard) {
    const corner = String(rawCard?.Card_Corner || '').trim();
    const iconSuit = String(rawCard?.IconSuit || '').trim();
    const suitNum = Number(rawCard?.Suit) || 0;
    const suitNames = { 1: 'Diamonds', 2: 'Hearts', 3: 'Clubs', 4: 'Spades', 5: 'Wildcard' };
    const facetList = String(rawCard?.Facet || 'Awe').split(',').map(s => s.trim()).filter(Boolean);
    const primaryFacet = facetList[0] || 'Awe';

    return {
        cardKey: `${corner}${iconSuit}`,
        cardCorner: corner,
        cardName: String(rawCard?.Card || corner),
        suit: suitNames[suitNum] || 'Unknown',
        iconSuit,
        pips: Number(rawCard?.Pips) || 0,
        facet: primaryFacet,
        facets: facetList,
        yarnName: String(rawCard?.Yarn?.Yarn_Name || ''),
        plotText: String(rawCard?.Yarn?.Significator?.Plot || '').trim(),
        sideText: String(rawCard?.Yarn?.Significator?.Side || '').trim(),
        history: String(rawCard?.Yarn?.History || '').trim(),
        historyDescription: String(rawCard?.Yarn?.History_Description || '').trim(),
        situation: String(rawCard?.Yarn?.Situation || '').trim(),
        solution: String(rawCard?.Yarn?.Solution || '').trim(),
        socialAge: rawCard?.Age?.Type
            ? {
                cardKey: `${corner}${iconSuit}`,
                cardCorner: corner,
                cardName: String(rawCard?.Card || corner),
                suit: suitNames[suitNum] || 'Unknown',
                iconSuit,
                pips: Number(rawCard?.Pips) || 0,
                facet: String(rawCard?.Facet || ''),
                yarnName: String(rawCard?.Yarn?.Yarn_Name || ''),
                ageType: String(rawCard.Age.Type).trim(),
                title: `Age of ${String(rawCard.Age.Type).trim()}`,
                description: String(rawCard.Age.Description || '').trim(),
                rules: String(rawCard.Age.Rules || '').trim()
            }
            : null
    };
}

/**
 * Draws a Yarn Card Plot Significator from `cards.json` (or an initialized `CardsAPI`).
 */
export function drawPlotSignificator({ seed = null, prng = null, cardsApi = null } = {}) {
    if (seed === null && cardsApi?.isInitialized && typeof cardsApi.getCardSpread === 'function') {
        try {
            const spread = cardsApi.getCardSpread('gain');
            const rawData = spread?.cards?.[0]?.card?.data;
            if (rawData?.Yarn) {
                return normalizeSignificator(rawData);
            }
        } catch {
            // Fall through cleanly to deterministic deck selection
        }
    }

    const pool = YARN_CARDS.length > 0 ? YARN_CARDS : (cardsData || []);
    const rng = prng || ProcGen.create32PRNG(ProcGen.deriveSeed(String(seed ?? 'plot-significator'), 'yarn-plot'));
    const idx = Math.floor(rng.nextDouble() * pool.length) % pool.length;
    return normalizeSignificator(pool[idx]);
}

function summarizeEmbodiment(entity) {
    if (!entity) return null;
    if (typeof entity === 'string') return { id: entity, name: entity, type: 'Concept' };
    return {
        id: entity.id || entity.name || 'embodiment',
        name: entity.name || entity.commonName || entity.id || 'Unnamed Embodiment',
        type: entity.descendantType || entity.type || 'Entity',
        incarna: entity.incarna || null,
        pactType: entity.pactType || null
    };
}

/**
 * Instantiates a canonical T13 Historical Plot (`Cycle`, `Epic`, `Volume`, `Arc`, or `Story`)
 * complete with Yarn Card Plot Significator, Conflict Side Boons (`Dominant > Pressed`),
 * Social Age grounding, and Pact Descendant embodiments.
 */
export function createHistoricalPlot(spec = {}) {
    const rankName = Object.hasOwn(PLOT_RANKS, spec.rank)
        ? spec.rank
        : Object.hasOwn(PLOT_RANKS, spec.Rank)
            ? spec.Rank
            : 'Story';
    const rankMeta = PLOT_RANKS[rankName];
    const scope = Object.hasOwn(SCOPE_MAX_BOONS, spec.scope) ? spec.scope : 'System';
    const baseBoon = SCOPE_MAX_BOONS[scope] || 23;

    const plotSeed = String(spec.seed ?? spec.id ?? spec.name ?? `plot-${rankName}`);
    const significator = spec.significator || drawPlotSignificator({
        seed: plotSeed,
        prng: spec.prng,
        cardsApi: spec.cardsApi
    });

    const socialAge = (spec.socialAge && spec.socialAge.ageType)
        ? { ...spec.socialAge }
        : (significator.socialAge || drawSocialAge({ seed: `${plotSeed}:age`, prng: spec.prng, cardsApi: spec.cardsApi }));

    // Conflict side Boons per Plots-in-T13.md: Dominant = Pressed + 1, Above = Pressed + 2, Below = Pressed - 1
    const pressedBoon = baseBoon;
    const dominantBoon = pressedBoon + 1;
    const aboveBoon = pressedBoon + 2;
    const belowBoon = Math.max(13, pressedBoon - 1);

    const dominantFacet = spec.dominantFacet || significator.facet || 'Dominion';
    const pressedFacet = spec.pressedFacet || (significator.facets?.[1] || 'Liberty');

    const conflict = {
        masterAnnexType: 'Conflict',
        primaryFacet: dominantFacet,
        opposedFacet: pressedFacet,
        sides: {
            Dominant: { facet: dominantFacet, boon: dominantBoon },
            Pressed: { facet: pressedFacet, boon: pressedBoon },
            Above: { facet: 'Orthodox', boon: aboveBoon },
            Below: { facet: 'Burden', boon: belowBoon }
        },
        centralTotal: dominantBoon + pressedBoon + aboveBoon + belowBoon
    };

    const embodiments = {};
    for (const side of CONFLICT_SIDES) {
        embodiments[side] = [];
    }
    if (spec.embodiments && typeof spec.embodiments === 'object') {
        for (const side of CONFLICT_SIDES) {
            const list = Array.isArray(spec.embodiments[side])
                ? spec.embodiments[side]
                : (spec.embodiments[side] ? [spec.embodiments[side]] : []);
            for (const entry of list) {
                const summary = summarizeEmbodiment(entry);
                if (summary) embodiments[side].push(summary);
            }
        }
    }

    const plotDescendants = Array.isArray(spec.pacts)
        ? spec.pacts.filter(Boolean).map(p => ({
            id: p.id,
            name: p.name,
            descendantType: p.descendantType || 'Pact',
            pactCategory: p.pactCategory || null,
            pactType: p.pactType || null
        }))
        : [];

    const id = spec.id || `plot-${rankName.toLowerCase()}-${plotSeed.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
    const tags = Array.isArray(spec.tags) ? [...new Set(spec.tags)] : ['HISTORICAL'];
    const castSeed = deriveLocalSeed(plotSeed, { scope: 'cast', rank: rankMeta.rank, id });
    const localGroupCount = Number.isFinite(spec.localGroupCount)
        ? Math.max(0, Math.trunc(spec.localGroupCount))
        : (rankMeta.rank === 'Volume' ? 3 : 2);
    const backgroundCastCount = Number.isFinite(spec.backgroundCastCount)
        ? Math.max(0, Math.trunc(spec.backgroundCastCount))
        : (rankMeta.rank === 'Volume' ? 5 : 3);

    return {
        id,
        name: String(spec.name || `${scope} ${rankName}`),
        description: String(spec.description || significator.historyDescription || significator.plotText || '').trim(),
        Rank: rankMeta.rank,
        rankChi: rankMeta.chi,
        scope,
        seed: plotSeed,
        parentSeed: spec.parentSeed || null,
        castSeed,
        localGroupCount,
        backgroundCastCount,
        parentPlotId: spec.parentPlotId || null,
        cyclePlotId: rankMeta.rank === 'Cycle' ? id : (spec.cyclePlotId || null),
        tags,
        isActive: spec.isActive !== undefined ? Boolean(spec.isActive) : tags.includes('CURRENT_ACTIVE'),
        significator,
        socialAge,
        handLimits: { min: rankMeta.minHand, max: rankMeta.maxHand },
        yarnPoints: Number.isFinite(spec.yarnPoints) ? Number(spec.yarnPoints) : rankMeta.minHand,
        tensionLevel: Number.isFinite(spec.tensionLevel) ? Number(spec.tensionLevel) : 2,
        conflict,
        embodiments,
        plotDescendants,
        hookedRefs: [],
        subPlots: [],
        memory: { events: Array.isArray(spec.events) ? [...spec.events] : [] }
    };
}

/**
 * Attaches a child Plot (`Epic`, `Volume`, `Arc`, `Story`) under a parent Plot,
 * maintaining `parentPlotId`, `cyclePlotId`, and `subPlots`.
 */
export function attachSubPlot(parentPlot, childPlot) {
    if (!parentPlot || !childPlot) return childPlot || null;
    childPlot.parentPlotId = parentPlot.id;
    if (parentPlot.Rank === 'Cycle') {
        childPlot.cyclePlotId = parentPlot.id;
    } else if (parentPlot.cyclePlotId) {
        childPlot.cyclePlotId = parentPlot.cyclePlotId;
    }
    if (!Array.isArray(parentPlot.subPlots)) {
        parentPlot.subPlots = [];
    }
    if (!parentPlot.subPlots.some(s => s.id === childPlot.id)) {
        parentPlot.subPlots.push(childPlot);
    }
    return childPlot;
}

/**
 * Draws a Yarn Card Character Hook from `cards.json` (or an initialized `CardsAPI`).
 */
export function drawCharacterHook({ seed = null, prng = null, cardsApi = null } = {}) {
    if (seed === null && cardsApi?.isInitialized && typeof cardsApi.getCardSpread === 'function') {
        try {
            const spread = cardsApi.getCardSpread('gain');
            const rawData = spread?.cards?.[0]?.card?.data;
            if (rawData?.Yarn) {
                const sig = normalizeSignificator(rawData);
                return {
                    cardKey: sig.cardKey,
                    yarnName: sig.yarnName,
                    facet: sig.facet,
                    hook: String(rawData.Yarn.Hook || 'Opportunity').trim(),
                    hookDescription: String(rawData.Yarn.Hook_Description || '').trim(),
                    hookAspect: String(rawData.Yarn.Hook_Aspect || 'Geometry').trim(),
                    aspectDescription: String(rawData.Yarn.Aspect_Description || '').trim()
                };
            }
        } catch {
            // Fall through cleanly to deterministic deck selection
        }
    }

    const pool = YARN_CARDS.length > 0 ? YARN_CARDS : (cardsData || []);
    const rng = prng || ProcGen.create32PRNG(ProcGen.deriveSeed(String(seed ?? 'char-hook'), 'yarn-hook'));
    const rawCard = pool[Math.floor(rng.nextDouble() * pool.length) % pool.length];
    const sig = normalizeSignificator(rawCard);
    return {
        cardKey: sig.cardKey,
        yarnName: sig.yarnName,
        facet: sig.facet,
        hook: String(rawCard?.Yarn?.Hook || 'Opportunity').trim(),
        hookDescription: String(rawCard?.Yarn?.Hook_Description || '').trim(),
        hookAspect: String(rawCard?.Yarn?.Hook_Aspect || 'Geometry').trim(),
        aspectDescription: String(rawCard?.Yarn?.Aspect_Description || '').trim()
    };
}

/**
 * Regenerates deterministic local T13 Pact groups (Club/Guild Pacts) spawned by a local Plot,
 * without mutating or persisting the full group trees onto the Plot.
 */
export function regenerateLocalPlotGroups(plot, { count = null, seed = null } = {}) {
    if (!plot) return [];
    const baseSeed = seed || plot.castSeed || plot.seed || plot.id || 'local-plot';
    const groupSeed = deriveLocalSeed(baseSeed, { scope: 'local-groups', plotId: plot.id });
    const prng = ProcGen.create32PRNG(groupSeed);
    const total = Math.max(1, Math.trunc(Number(count ?? plot.localGroupCount ?? 2)));
    const sidesPool = ['Dominant', 'Pressed', 'Internal', 'Below', 'Shadows'];
    const usedNames = new Set();
    const groups = [];

    for (let i = 0; i < total; i++) {
        let tplIdx = Math.floor(prng.nextDouble() * LOCAL_GROUP_TEMPLATES.length) % LOCAL_GROUP_TEMPLATES.length;
        let baseName = LOCAL_GROUP_TEMPLATES[tplIdx];
        if (usedNames.has(baseName)) {
            baseName = `${baseName} #${i + 1}`;
        }
        usedNames.add(baseName);
        const pactType = (i % 2 === 0 || plot.Rank === 'Volume') ? 'Guild Pact' : 'Club Pact';
        const memberPop = pactType === 'Guild Pact'
            ? 120 + Math.floor(prng.nextDouble() * 480)
            : 12 + Math.floor(prng.nextDouble() * 45);
        const localGroupSeed = deriveLocalSeed(groupSeed, { scope: 'local-group', index: i, name: baseName });
        const locationPrefix = String(plot.name || 'Local').split(/\s+/)[0];
        const pact = createT13Pact({
            id: `pact-local-${fnv1aHex(localGroupSeed)}`,
            name: `${locationPrefix} ${baseName}`,
            pactCategory: pactType === 'Guild Pact' ? 'corporation' : 'society',
            pactType,
            populationCount: memberPop,
            seed: localGroupSeed
        });
        pact.assignedSide = sidesPool[i % sidesPool.length];
        pact.generatedByPlotId = plot.id;
        pact.localSeed = localGroupSeed;
        groups.push(pact);
    }

    return groups;
}

/**
 * Deterministically regenerates a Character's narrative History, Archetype, Composition type,
 * and 1–2 ongoing personal Plots directly from seed without storing materialized bloat.
 */
export function regenerateCharacterLife(characterSpec = {}, { seed = null, localPlot = null, localGroups = [] } = {}) {
    const charId = characterSpec.id || characterSpec.name || 'npc';
    const regenSeed = seed || characterSpec.lifeSeed || deriveLocalSeed(
        localPlot?.castSeed || localPlot?.seed || 'char-root',
        { scope: 'char-life', id: charId, name: characterSpec.name || '' }
    );
    const prng = ProcGen.create32PRNG(regenSeed);

    const tierRaw = characterSpec.characterTier || (prng.nextDouble() < 0.18 ? 'Grunt' : (prng.nextDouble() < 0.45 ? 'Cast' : 'Chorus'));
    const characterTier = ['Vex', 'Chorus', 'Cast', 'Grunt', 'Hero'].includes(tierRaw) ? tierRaw : 'Chorus';
    const compositionType = characterTier === 'Hero' ? 'Aria' : (characterTier === 'Grunt' ? 'March' : 'Chant');
    const narrativeArchetype = NARRATIVE_ARCHETYPES[Math.floor(prng.nextDouble() * NARRATIVE_ARCHETYPES.length) % NARRATIVE_ARCHETYPES.length];

    const historyCount = characterTier === 'Grunt' ? 3 : (characterTier === 'Cast' ? 2 : 1);
    const history = [];
    const pool = YARN_CARDS.length > 0 ? YARN_CARDS : (cardsData || []);
    for (let i = 0; i < historyCount; i++) {
        const card = pool[Math.floor(prng.nextDouble() * pool.length) % pool.length];
        const sig = normalizeSignificator(card);
        history.push({
            milestoneIndex: i + 1,
            cardKey: sig.cardKey,
            eventTitle: sig.history || sig.yarnName,
            description: sig.historyDescription || sig.plotText,
            situation: sig.situation,
            socialAgeTitle: sig.socialAge?.title || null,
            eraLabel: localPlot?.socialAge?.title || 'Current Era'
        });
    }

    const affiliatedGroup = Array.isArray(localGroups) && localGroups.length > 0
        ? localGroups[Math.floor(prng.nextDouble() * localGroups.length) % localGroups.length]
        : null;

    // Grunts (and ~50% of Cast) carry 2 simultaneous ongoing personal Plots; lower Extras carry 1
    const personalPlotCount = characterTier === 'Grunt'
        ? 2
        : (characterTier === 'Cast' && prng.nextDouble() < 0.5 ? 2 : 1);
    const personalPlots = [];
    for (let p = 0; p < personalPlotCount; p++) {
        const pSeed = deriveLocalSeed(regenSeed, { scope: 'personal-plot', index: p, charId });
        const pPlot = createHistoricalPlot({
            id: `plot-personal-${fnv1aHex(pSeed)}`,
            name: `${characterSpec.name || charId}: Personal Thread ${p + 1}`,
            rank: p === 0 ? 'Story' : 'Sub-Plot',
            scope: 'Town',
            seed: pSeed,
            parentSeed: regenSeed,
            tags: ['CURRENT_ACTIVE', 'PERSONAL_PLOT'],
            localGroupCount: 1,
            backgroundCastCount: 1
        });
        pPlot.status = 'Ongoing';
        pPlot.ownerCharacterId = charId;
        if (localPlot?.id) {
            pPlot.crossLinkedPlotId = localPlot.id;
        }
        personalPlots.push(pPlot);
    }

    return {
        characterId: charId,
        regenSeed,
        characterTier,
        compositionType,
        narrativeArchetype,
        affiliatedGroupId: affiliatedGroup?.id || null,
        affiliatedGroupName: affiliatedGroup?.name || null,
        history,
        personalPlots,
        stored: false,
        regenerationMode: 'seed-ephemeral'
    };
}

/**
 * Evaluates a non-coercive Yarn Card Hook inviting a Player Character (or their Crew Pact)
 * into a local Plot's Conflict.
 */
export function evaluatePlayerHook(plot, player = {}, { seed = null } = {}) {
    if (!plot) return null;
    const playerId = player.id || player.name || 'player-1';
    const hookSeed = seed || deriveLocalSeed(plot.castSeed || plot.seed || plot.id, {
        scope: 'player-hook',
        plotId: plot.id,
        playerId
    });
    const prng = ProcGen.create32PRNG(hookSeed);
    const hook = drawCharacterHook({ seed: hookSeed, prng });
    const targetSide = prng.nextDouble() < 0.8 ? 'Pressed' : 'External';

    return {
        plotId: plot.id,
        plotName: plot.name,
        plotRank: plot.Rank,
        kind: 'PlotHook',
        isQuest: false,
        tensionTrigger: hook.hookAspect,
        targetId: playerId,
        targetName: player.name || 'Pilot',
        targetSide,
        canHookPartyPact: Boolean(player.crewPact),
        partyPactId: player.crewPact?.id || null,
        hook,
        offered: true,
        accepted: Boolean((plot.hookedRefs || []).some(r => r.id === playerId && r.isPlayer)),
        forced: false
    };
}

/**
 * Deterministically regenerates a local Plot's transient ecosystem on demand:
 * local Pact groups, background Extra/Grunt characters with regenerated histories +
 * 1–2 ongoing personal Plots, existing NPC hooks, and optional Player Hook offers.
 */
export function regenerateLocalPlotCast(plot, {
    players = [],
    existingCharacters = [],
    backgroundCount = null,
    groupCount = null,
    seed = null
} = {}) {
    if (!plot) return null;
    const resolvedSeed = seed || plot.castSeed || deriveLocalSeed(plot.seed || plot.id, { scope: 'cast' });
    const prng = ProcGen.create32PRNG(resolvedSeed);
    const localGroups = regenerateLocalPlotGroups(plot, { count: groupCount, seed: resolvedSeed });

    const count = Math.max(1, Math.trunc(Number(backgroundCount ?? plot.backgroundCastCount ?? 3)));
    const sides = ['Dominant', 'Pressed', 'Below', 'Internal', 'Shadows'];
    const backgroundCharacters = [];

    for (let i = 0; i < count; i++) {
        const first = BACKGROUND_FIRST_NAMES[Math.floor(prng.nextDouble() * BACKGROUND_FIRST_NAMES.length) % BACKGROUND_FIRST_NAMES.length];
        const rawLast = BACKGROUND_SURNAMES[Math.floor(prng.nextDouble() * BACKGROUND_SURNAMES.length) % BACKGROUND_SURNAMES.length];
        const last = rawLast.charAt(0).toUpperCase() + rawLast.slice(1);
        const charSeed = deriveLocalSeed(resolvedSeed, { scope: 'bg-char', index: i, plotId: plot.id });
        const charId = `bg-${fnv1aHex(charSeed)}`;
        const name = `${first} ${last}`;

        // Enforce planetary/system rule: most background Pact members are Extras, at best Grunts
        const roll = prng.nextDouble();
        const characterTier = roll < 0.22 ? 'Grunt' : (roll < 0.58 ? 'Cast' : 'Chorus');
        const group = localGroups.length > 0 ? localGroups[i % localGroups.length] : null;
        const life = regenerateCharacterLife(
            { id: charId, name, characterTier, lifeSeed: charSeed },
            { seed: charSeed, localPlot: plot, localGroups }
        );
        const hook = drawCharacterHook({ seed: deriveLocalSeed(charSeed, { scope: 'hook' }) });

        backgroundCharacters.push({
            id: charId,
            name,
            lifeSeed: charSeed,
            characterTier: life.characterTier,
            compositionType: life.compositionType,
            narrativeArchetype: life.narrativeArchetype,
            hookedIntoPlotId: plot.id,
            assignedSide: group?.assignedSide || sides[i % sides.length],
            groupPactId: group?.id || null,
            groupPactName: group?.name || null,
            hook,
            life,
            stored: false
        });
    }

    const existingCharacterHooks = (existingCharacters || []).map((ch, idx) => {
        const lifeSeed = ch.lifeSeed || deriveLocalSeed(resolvedSeed, { scope: 'npc-life', id: ch.id || ch.name || idx });
        const life = regenerateCharacterLife({ ...ch, lifeSeed }, { seed: lifeSeed, localPlot: plot, localGroups });
        const hook = drawCharacterHook({ seed: deriveLocalSeed(lifeSeed, { scope: 'hook', plotId: plot.id }) });
        return {
            id: ch.id || `npc-${idx}`,
            name: ch.name || `Contact #${idx + 1}`,
            lifeSeed,
            assignedSide: ch.role === 'quartermaster' ? 'Dominant' : 'Pressed',
            hook,
            life
        };
    });

    const playerHooks = (players || []).map(player => evaluatePlayerHook(plot, player, {
        seed: deriveLocalSeed(resolvedSeed, { scope: 'player-hook', playerId: player?.id || player?.name || 'player-1' })
    })).filter(Boolean);

    return {
        plotId: plot.id,
        seed: resolvedSeed,
        regeneratedOnDemand: true,
        localGroups,
        backgroundCharacters,
        existingCharacterHooks,
        playerHooks
    };
}

/**
 * Records only a lightweight reference (`hookedRefs`) on the Plot instead of storing
 * regenerated character histories or multi-plot graphs.
 */
export function hookCharacterIntoPlot(plot, characterRef = {}, { side = 'Pressed', hook = null, isPlayer = false } = {}) {
    if (!plot || !characterRef) return null;
    if (!Array.isArray(plot.hookedRefs)) {
        plot.hookedRefs = [];
    }
    const id = String(characterRef.id || characterRef.name || 'char');
    const existing = plot.hookedRefs.find(r => r.id === id);
    const ref = {
        id,
        name: String(characterRef.name || id),
        lifeSeed: characterRef.lifeSeed || deriveLocalSeed(plot.castSeed || plot.seed || plot.id, { scope: 'ref-life', id }),
        side,
        hookCardKey: hook?.cardKey || null,
        hookName: hook?.hook || null,
        isPlayer: Boolean(isPlayer)
    };
    if (existing) {
        Object.assign(existing, ref);
        return existing;
    }
    plot.hookedRefs.push(ref);
    return ref;
}

/**
 * Selects System Plot Rank (`Epic` for major/war-scarred/relic/multi-corp nexus systems,
 * `Volume` for standard frontier or quiet systems).
 */
export function resolveSystemPlotRank({
    warCount = 0,
    relicCount = 0,
    corpCount = 0,
    leagueCount = 0,
    isCapital = false
} = {}) {
    if (isCapital || warCount > 0 || relicCount > 0 || corpCount >= 2 || leagueCount >= 2) {
        return 'Epic';
    }
    return 'Volume';
}

/**
 * Selects Planetary Plot Rank (`Volume`, `Arc`, or `Story`) by world significance.
 */
export function resolvePlanetPlotRank({
    isHomeworld = false,
    habitable = false,
    hasSpacePort = false,
    hasCorpOutpost = false,
    warCount = 0,
    relicCount = 0
} = {}) {
    if (isHomeworld && (warCount > 0 || relicCount > 0 || hasCorpOutpost)) {
        return 'Volume';
    }
    if (isHomeworld || habitable || hasSpacePort || relicCount > 0) {
        return 'Arc';
    }
    return 'Story';
}

const ORIGIN_BY_KIND = Object.freeze({
    system: 'Stellar ignition & early orbital accretion shaped this star cluster.',
    homeworld: 'An ancient biosphere matured into a sentient cradle world.',
    habitable: 'Tectonic cooling and early atmospheric seeding carved habitable continents.',
    gas_giant: 'Runaway protoplanetary gas capture bound deep resonant storm belts.',
    relic_world: 'Precursor builders anchored monumental harmonics into the bedrock before vanishing.',
    barren_world: 'Early tidal bombardment stripped volatile atmospheres, leaving scarred crater basins.',
    station: 'Chartered by guild and league engineers as a permanent orbital waystation.',
    location: 'Shaped by convergent cosmic forces and lingering Mythic traces.'
});

/**
 * Generates an origin story and 2–4 historical events for any Location
 * (system, inhabited or barren world, gas giant, relic site, or station).
 */
export function generateLocationStory(locationSpec = {}, {
    seed = null,
    mythicTraces = [],
    parentPlot = null
} = {}) {
    const locationId = String(locationSpec.id || locationSpec.name || 'location');
    const locationName = String(locationSpec.name || locationSpec.id || 'Unnamed Location');
    const locationKind = String(locationSpec.kind || locationSpec.type || 'location').toLowerCase();
    const localSeed = String(seed || locationSpec.localSeed || deriveLocalSeed(
        parentPlot?.seed || 'location-root',
        { scope: 'location-story', id: locationId, kind: locationKind }
    ));
    const prng = ProcGen.create32PRNG(localSeed);
    const pool = YARN_CARDS.length > 0 ? YARN_CARDS : (cardsData || []);

    const originCard = pool[Math.floor(prng.nextDouble() * pool.length) % pool.length];
    const originSig = normalizeSignificator(originCard);
    const baseOriginText = ORIGIN_BY_KIND[locationKind] || ORIGIN_BY_KIND.location;
    const mythicHook = Array.isArray(mythicTraces) && mythicTraces.length > 0
        ? ` Mythic remnant: ${mythicTraces[Math.floor(prng.nextDouble() * mythicTraces.length) % mythicTraces.length].title || 'Precursor Echo'}.`
        : '';

    const origin = {
        kind: locationKind,
        title: `Origin of ${locationName} (${originSig.history || originSig.yarnName})`,
        summary: `${locationSpec.originHint ? `${locationSpec.originHint} ` : ''}${baseOriginText}${mythicHook}`.trim(),
        cardKey: originSig.cardKey,
        eraLabel: originSig.socialAge?.title || parentPlot?.socialAge?.title || 'Mythic Dawn'
    };

    const eventCount = 2 + (Math.floor(prng.nextDouble() * 3) % 3); // 2-4 events
    const historicalEvents = [];
    for (let i = 0; i < eventCount; i++) {
        const evCard = pool[Math.floor(prng.nextDouble() * pool.length) % pool.length];
        const evSig = normalizeSignificator(evCard);
        const trace = Array.isArray(mythicTraces) && mythicTraces.length > 0 && i === 0
            ? mythicTraces[Math.floor(prng.nextDouble() * mythicTraces.length) % mythicTraces.length]
            : null;
        historicalEvents.push({
            order: i + 1,
            cardKey: evSig.cardKey,
            title: evSig.history || evSig.yarnName,
            ageTitle: evSig.socialAge?.title || null,
            summary: trace
                ? `In ${evSig.socialAge?.title || 'ancient times'}, ${locationName} felt the echo of ${trace.title}: ${evSig.historyDescription || evSig.plotText}`
                : `${locationName} experienced an era of ${evSig.socialAge?.ageType || 'change'}: ${evSig.historyDescription || evSig.plotText}`
        });
    }

    return {
        locationId,
        locationName,
        locationKind,
        localSeed,
        origin,
        historicalEvents
    };
}

/**
 * Summarizes the full historical stack (`Mythic Cycle` -> `Modern Cycle` -> System `Epic`/`Volume`
 * -> Planet/Station origin & events -> Pact demographics -> local Character Hooks) for Referee narration.
 */
export function buildRefereeHistoryBrief({
    galacticHistory = null,
    system = null,
    planet = null,
    station = null,
    localPlotCast = null
} = {}) {
    const mythicCyclePlot = galacticHistory?.getMythicCyclePlot?.() || galacticHistory?.mythicCyclePlot || null;
    const modernCyclePlot = galacticHistory?.getModernCyclePlot?.() || galacticHistory?.modernCyclePlot || galacticHistory?.getCyclePlot?.() || galacticHistory?.cyclePlot || null;
    const mythicTraces = galacticHistory?.getMythicTraces?.() || galacticHistory?.mythicTraces || system?.mythicTraces || [];

    const sysPlot = system?.historyPlot || null;
    const sysStory = system?.locationStory || null;
    const targetLocation = station || planet || system || null;
    const targetLocStory = station?.locationStory || planet?.locationStory || system?.locationStory || null;
    const targetPlot = (planet?.storyPlot) || sysPlot || modernCyclePlot || null;
    const targetPact = station?.stationPact || planet?.societyPact || system?.societyPact || null;

    const mythicTraceSummaries = (mythicTraces || []).slice(0, 4).map(t => ({
        id: t.id,
        title: t.title,
        kind: t.kind,
        facet: t.facet || null
    }));

    const hookTensions = (localPlotCast?.playerHooks || []).map(h => ({
        plotName: h.plotName,
        kind: h.kind || 'PlotHook',
        hookName: h.hook?.hook,
        aspect: h.hook?.hookAspect,
        targetSide: h.targetSide
    }));

    const localGroupNames = (localPlotCast?.localGroups || []).map(g => `${g.name} (${g.pactType})`);
    const locName = targetLocation?.name || 'Sector Frontier';
    const sysName = system?.name || 'Unknown System';
    const modeLabel = system?.musicalKey?.mode || station?.preferredMode || 'Ionian';
    const ageLabel = station?.socialAge?.title || planet?.socialAge?.title || system?.socialAge?.title || modernCyclePlot?.socialAge?.title || 'Age of Opportunity';

    const lines = [
        mythicCyclePlot
            ? `Mythic Cycle "${mythicCyclePlot.name}" (${mythicCyclePlot.significator?.yarnName || mythicCyclePlot.significator?.cardKey}) left ${mythicTraceSummaries.length} enduring trace(s): ${mythicTraceSummaries.map(t => t.title).join(', ') || 'faint precursor echoes'}.`
            : null,
        modernCyclePlot
            ? `Modern Cycle "${modernCyclePlot.name}" unfolds under ${modernCyclePlot.socialAge?.title || ageLabel}, driven by lingering Mythic shadows.`
            : null,
        system
            ? `System ${sysName} [${sysPlot?.Rank || 'Volume'} Plot: ${sysPlot?.name || sysName}, Mode ${modeLabel}] is shaped by ${ageLabel}.`
            : null,
        targetLocStory
            ? `${locName}: ${targetLocStory.origin?.summary} Key events: ${targetLocStory.historicalEvents.slice(0, 2).map(e => e.title).join('; ')}.`
            : null,
        targetPact
            ? `Local Pact "${targetPact.name}" (${targetPact.pactType}, ${targetPact.incarna} Incarna): ${targetPact.demographics?.summary || 'Most members are Extras and at best Grunts.'}`
            : null,
        localGroupNames.length > 0
            ? `Active local Pact groups: ${localGroupNames.join(', ')}.`
            : null,
        hookTensions.length > 0
            ? `Open Plot Hooks (non-Quest Conflict Tensions): ${hookTensions.map(h => `${h.hookName} [${h.targetSide}]`).join('; ')}.`
            : null
    ].filter(Boolean);

    const fallbackFlavorText = lines.join(' ');
    const promptText = [
        'Write concise, evocative diegetic flavor narration (2-4 sentences) for the active T13 Referee scene using these historical facts:',
        ...lines.map(l => `- ${l}`)
    ].join('\n');

    return {
        mythicCycle: mythicCyclePlot ? {
            id: mythicCyclePlot.id,
            name: mythicCyclePlot.name,
            significator: mythicCyclePlot.significator?.cardKey || null,
            traces: mythicTraceSummaries
        } : null,
        modernCycle: modernCyclePlot ? {
            id: modernCyclePlot.id,
            name: modernCyclePlot.name,
            significator: modernCyclePlot.significator?.cardKey || null,
            socialAge: modernCyclePlot.socialAge?.title || null,
            mythicCyclePlotId: modernCyclePlot.mythicCyclePlotId || null
        } : null,
        system: system ? {
            id: system.id,
            name: sysName,
            localSeed: system.localSeed || null,
            plotRank: sysPlot?.Rank || 'Volume',
            plotName: sysPlot?.name || null,
            musicalMode: modeLabel,
            socialAge: system.socialAge?.title || null,
            locationStory: sysStory
        } : null,
        location: {
            name: locName,
            kind: station ? 'station' : (planet ? 'planet' : 'system'),
            localSeed: targetLocation?.localSeed || null,
            plotRank: targetPlot?.Rank || null,
            origin: targetLocStory?.origin || null,
            historicalEvents: targetLocStory?.historicalEvents || [],
            socialAge: ageLabel,
            pactSummary: targetPact ? `${targetPact.name} (${targetPact.pactType})` : null,
            populationCeiling: targetPact?.demographics?.typicalCeiling || 'Grunt'
        },
        localActivity: {
            localGroupNames,
            hookedBackgroundCount: localPlotCast?.backgroundCharacters?.length || 0,
            plotHookTensions: hookTensions
        },
        promptText,
        fallbackFlavorText
    };
}
