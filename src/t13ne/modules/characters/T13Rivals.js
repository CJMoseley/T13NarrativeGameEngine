/**
 * @module Modules/Characters/T13Rivals
 * @description Canonical T13 Rival archetypes (all 14) and deterministic
 * relationship generation driven by rivals.json and facets.json.
 */

import RIVALS_DATA from '../../data/json/characters/rivals.json' with { type: 'json' };
import FACETS_DATA from '../../data/json/facets/facets.json' with { type: 'json' };
import PRNG from '../systems/t13ne-prng.js';

const FACET_BY_INDEX = new Map(FACETS_DATA.map((f) => [f.FacetIndex, f]));
const FACET_BY_NAME = new Map(FACETS_DATA.map((f) => [f.FacetName.toLowerCase(), f]));

/**
 * Returns all 14 canonical Rival archetypes from rivals.json.
 * @returns {Array<object>}
 */
export function getRivalArchetypes() {
    return RIVALS_DATA.map((entry) => ({ ...entry }));
}

/**
 * Finds a canonical Rival archetype by name (case-insensitive).
 * @param {string} typeName
 * @returns {object|null}
 */
export function getRivalArchetype(typeName) {
    if (typeof typeName !== 'string') return null;
    const needle = typeName.trim().toLowerCase();
    const found = RIVALS_DATA.find((entry) => entry.Type.toLowerCase() === needle);
    return found ? { ...found } : null;
}

function cloneFacetBoons(facetBoons = {}) {
    const out = {};
    for (const facet of FACETS_DATA) {
        const name = facet.FacetName;
        out[name] = typeof facetBoons[name] === 'number' ? facetBoons[name] : 0;
    }
    for (const [k, v] of Object.entries(facetBoons)) {
        if (!(k in out) && typeof v === 'number') {
            out[k] = v;
        }
    }
    return out;
}

function adjustFacet(boons, facetName, delta) {
    const facet = FACET_BY_NAME.get(facetName.toLowerCase());
    if (!facet) return;
    boons[facet.FacetName] = (boons[facet.FacetName] || 0) + delta;
}

function roll1d6Minus3(prng) {
    return Math.floor(prng.nextDouble() * 6) + 1 - 3;
}

/**
 * Generates deterministic relationship metadata between an original character and a Rival.
 * @param {object} original
 * @param {object} rival
 * @param {string} archetypeName
 * @param {object} [options]
 * @returns {object}
 */
export function generateRivalRelationship(original = {}, rival = {}, archetypeName, options = {}) {
    const prng = PRNG.create(options.seed ?? `rival-rel:${original.name || 'orig'}:${archetypeName}`);
    const tension = Math.floor(prng.nextDouble() * 5) + 1;

    const attitudeByArchetype = {
        Anima: 'contrasting',
        Animus: 'combative',
        Competitor: 'competitive',
        'Corrupted Clone': 'hostile',
        Dark: 'antagonistic',
        Frenemy: 'ambivalent',
        Lancer: 'allied-rival',
        'Love Rival': 'jealous',
        Mirror: 'diametric',
        Monstrous: 'nemesis',
        Outlander: 'foreign-foil',
        Pure: 'judgmental',
        Reversed: 'inverted',
        Twin: 'parallel'
    };

    return {
        archetype: archetypeName,
        attitude: attitudeByArchetype[archetypeName] || 'competitive',
        tension,
        sharedHook: options.sharedHook || original.core || original.persona || 'shared-destiny',
        scaleDifference: (rival.scale || 0) - (original.scale || 0)
    };
}

/**
 * Generates a Rival character from an original character and one of the 14 canonical archetypes.
 * Uses deterministic PRNG (never Math.random()).
 * @param {object} original
 * @param {string} archetypeName
 * @param {object} [options]
 * @returns {object}
 */
export function generateRival(original = {}, archetypeName, options = {}) {
    const archetype = getRivalArchetype(archetypeName);
    if (!archetype) {
        throw new Error(`Unknown Rival Archetype: ${archetypeName}`);
    }

    const prng = PRNG.create(options.seed ?? `rival:${original.name || 'orig'}:${archetype.Type}`);
    const facetBoons = cloneFacetBoons(original.facetBoons || {});
    let scale = Number(original.scale || 0);
    let persona = original.persona ?? null;
    let core = original.core ?? null;
    let root = original.root ?? null;
    let channel = original.channel ?? null;
    const hitches = Array.isArray(original.hitches) ? [...original.hitches] : [];
    const annexes = Array.isArray(original.annexes) ? [...original.annexes] : [];
    const proficiencies = Array.isArray(original.proficiencies) ? [...original.proficiencies] : [];
    const monsterFacets = [];

    switch (archetype.Type) {
        case 'Anima': {
            for (const f of FACETS_DATA) {
                facetBoons[f.FacetName] += f.Yang ? -1 : 1;
            }
            break;
        }
        case 'Animus': {
            for (const f of FACETS_DATA) {
                facetBoons[f.FacetName] += f.Yang ? 1 : -1;
            }
            break;
        }
        case 'Competitor': {
            const yangDelta = roll1d6Minus3(prng);
            const yinDelta = roll1d6Minus3(prng);
            for (const f of FACETS_DATA) {
                if (f.Yang) {
                    facetBoons[f.FacetName] += yangDelta - yinDelta;
                } else {
                    facetBoons[f.FacetName] += yinDelta - yangDelta;
                }
            }
            break;
        }
        case 'Corrupted Clone': {
            scale += 1;
            hitches.push({ name: options.corruptedHitch || 'Corrupted Mutation', tier: 'Woe' });
            break;
        }
        case 'Dark': {
            const darkChoice = options.darkFacet || (prng.nextDouble() < 0.5 ? 'Heresy' : 'Fury');
            const lightCounter = darkChoice === 'Heresy' ? 'Orthodox' : 'Quiet';
            adjustFacet(facetBoons, 'Sin', 2);
            adjustFacet(facetBoons, 'Virtue', -2);
            adjustFacet(facetBoons, darkChoice, 2);
            adjustFacet(facetBoons, lightCounter, -2);
            break;
        }
        case 'Frenemy': {
            for (const f of FACETS_DATA) {
                facetBoons[f.FacetName] = Math.floor(prng.nextDouble() * 11) - 5;
            }
            if (annexes.length === 0) {
                annexes.push({ name: 'Shared Bond' });
            }
            break;
        }
        case 'Lancer': {
            const indices = FACETS_DATA.map((f) => f.FacetIndex);
            for (let i = indices.length - 1; i > 0; i--) {
                const j = Math.floor(prng.nextDouble() * (i + 1));
                [indices[i], indices[j]] = [indices[j], indices[i]];
            }
            for (let i = 0; i < 6; i++) {
                const fUp = FACET_BY_INDEX.get(indices[i]);
                const fDown = FACET_BY_INDEX.get(indices[i + 6]);
                if (fUp) facetBoons[fUp.FacetName] += 1;
                if (fDown) facetBoons[fDown.FacetName] -= 1;
            }
            break;
        }
        case 'Love Rival': {
            scale += 1;
            hitches.push({ name: options.loveRivalHitch || 'Romantic Obsession', tier: 'Hitch' });
            break;
        }
        case 'Mirror': {
            const origBoons = cloneFacetBoons(original.facetBoons || {});
            for (const f of FACETS_DATA) {
                const anti = FACET_BY_INDEX.get(f.AntiFacet);
                if (anti) {
                    facetBoons[f.FacetName] = origBoons[anti.FacetName];
                }
            }
            break;
        }
        case 'Monstrous': {
            const chosen = options.monsterFacets && options.monsterFacets.length >= 2
                ? options.monsterFacets
                : ['Fury', 'Sin'];
            for (const name of chosen) {
                const f = FACET_BY_NAME.get(String(name).toLowerCase());
                if (f) {
                    monsterFacets.push(f.FacetName);
                    facetBoons[f.FacetName] += 3;
                    const anti = FACET_BY_INDEX.get(f.AntiFacet);
                    if (anti) {
                        facetBoons[anti.FacetName] -= 3;
                    }
                }
            }
            break;
        }
        case 'Outlander': {
            if (options.base === 'Mirror') {
                const origBoons = cloneFacetBoons(original.facetBoons || {});
                for (const f of FACETS_DATA) {
                    const anti = FACET_BY_INDEX.get(f.AntiFacet);
                    if (anti) facetBoons[f.FacetName] = origBoons[anti.FacetName];
                }
            }
            if (options.scalePlusOne) scale += 1;
            break;
        }
        case 'Pure': {
            const pureChoice = options.pureFacet || (prng.nextDouble() < 0.5 ? 'Orthodox' : 'Quiet');
            const darkCounter = pureChoice === 'Orthodox' ? 'Heresy' : 'Fury';
            adjustFacet(facetBoons, 'Virtue', 2);
            adjustFacet(facetBoons, 'Sin', -2);
            adjustFacet(facetBoons, pureChoice, 2);
            adjustFacet(facetBoons, darkCounter, -2);
            break;
        }
        case 'Reversed': {
            persona = original.core ?? null;
            core = original.persona ?? null;
            root = original.channel ?? null;
            channel = original.root ?? null;
            break;
        }
        case 'Twin':
        default:
            break;
    }

    const rival = {
        name: options.name || `${original.name || 'Character'} (${archetype.Type})`,
        archetype: archetype.Type,
        archetypeDescription: archetype.Description,
        facetBoons,
        scale,
        persona,
        core,
        root,
        channel,
        hitches,
        annexes,
        proficiencies,
        monsterFacets
    };

    rival.relationship = generateRivalRelationship(original, rival, archetype.Type, options);
    return rival;
}

export default {
    getRivalArchetypes,
    getRivalArchetype,
    generateRival,
    generateRivalRelationship
};
