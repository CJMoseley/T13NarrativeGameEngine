/**
 * @module Modules/Characters/T13CharacterCreator
 * @description
 * Universal, zero-DOM, deterministic T13 Character Creator for digital games
 * (Chronicle Demo, Wormhole Racers, Workbench, and headless AI Yarn-Tellers).
 *
 * Supports all 5 canonical T13 Character Models:
 *   - Extra (Vex, Chorus, Cast, Force-of-Nature)
 *   - Lite (Multiplied Proficiencies via liteBoons)
 *   - Archetype (Grouped Stats: uniform, yin-yang, suits, six-stat)
 *   - Detailed (Full 24-Facet Tapestry, Age Categories, Experience Tiers, PC Types)
 *   - Full (Multi-Alternate pool with Integration & Similarity types, optional unjoined Facets)
 *
 * Supports 3 creation modes:
 *   - 'random': Zero-choice deterministic roll / card-draw generation
 *   - 'guided': Step-by-step Yarn-Teller builder with embedded T13 rules & AI prompt context
 *   - 'specified': Hydrates author-supplied character specs (partial or complete)
 *
 * Also exports T13CharacterSpinner (weighted author/random character spinner)
 * and buildGameCast (convenience cast builder for digital games).
 */

import { FACETS, CARDS_DATA, GEOMETRY_CODEX } from '../codex/CodexData.js';
import { HEXAGRAMS } from '../mechanics/iching-hexagrams.js';
import PRNG from '../systems/t13ne-prng.js';
import { T13Spinner } from '../mechanics/T13Spinners.js';
import T13Tapestry from '../world/T13Tapestry.js';
import T13Name from './t13ne-names.js';
import T13Geometry from '../world/t13ne-geometry.js';
import CodexLoader from '../codex/CodexLoader.js';
import { PersonalityAnnex, Hitch } from '../mechanics/t13ne-knots.js';
import { matchesT13TagFilter } from '../codex/T13TagTaxonomy.js';
import { classifyHitchTier } from '../mechanics/HitchRules.js';
import { calculateAnnexBoon } from '../mechanics/T13AnnexRules.js';
import {
    MONSTER_TIERS,
    MONSTER_FACET_PROFILES,
    computeMonsterFacetBoon
} from '../mechanics/T13MonsterSystem.js';

import CHAR_TYPES_DATA from '../../data/json/characters/charTypes.json' with { type: 'json' };
import EXTRA_TYPES_DATA from '../../data/json/characters/extraTypes.json' with { type: 'json' };
import AGE_CATEGORIES_DATA from '../../data/json/characters/ageCategories.json' with { type: 'json' };
import EXPERIENCE_TIERS_DATA from '../../data/json/characters/experienceTiers.json' with { type: 'json' };
import PC_TYPES_DATA from '../../data/json/characters/pcType.json' with { type: 'json' };
import ALT_TYPES_DATA from '../../data/json/characters/altTypes.json' with { type: 'json' };
import SIMILARITY_TYPES_DATA from '../../data/json/characters/similarityTypes.json' with { type: 'json' };
import INTEGRATION_TYPES_DATA from '../../data/json/characters/integrationTypes.json' with { type: 'json' };
import LITE_BOONS_DATA from '../../data/json/characters/liteBoons.json' with { type: 'json' };
import MONSTER_RULES_DATA from '../../data/json/characters/monsterRules.json' with { type: 'json' };
import CORE_HITCHES_DATA from '../../data/json/hitches/core_hitches.json' with { type: 'json' };
import CURATED_SKILLS_DATA from '../../data/json/annexes/curated_skills.json' with { type: 'json' };
import NARRATIVE_ARCHETYPES_DATA from '../../data/json/narrative/NarrativeArchetypes.json' with { type: 'json' };
import NAMES_LIST_DATA from '../../data/json/naming/names-list.json' with { type: 'json' };

// ---------------------------------------------------------------------------
// Exported Catalogues & Rule Definitions
// ---------------------------------------------------------------------------

export const CREATION_MODES = Object.freeze({
    RANDOM: 'random',
    PROCEDURAL: 'procedural',
    GUIDED: 'guided',
    SPECIFIED: 'specified'
});

export const MONSTER_GENRE_CHANCES = Object.freeze({
    horror: 0.90,
    weird: 0.85,
    cosmic: 0.85,
    'sci-fi': 0.70,
    scifi: 0.70,
    'dark fantasy': 0.70,
    fantasy: 0.55,
    superhero: 0.55,
    noir: 0.25,
    action: 0.25,
    thriller: 0.25,
    historical: 0.08,
    'slice-of-life': 0.08,
    default: 0.20
});

export const MONSTER_TRANSFORMATION_PATHWAYS = Object.freeze([
    'plot_embodiment',
    'woe_twist',
    'trauma_cascade',
    'increated_pact',
    'banal_obsession',
    'genre_escalation',
    'size_shift'
]);

export const CHARACTER_MODELS = Object.freeze(
    CHAR_TYPES_DATA.map(c => Object.freeze({
        type: c.Type,
        description: c.Description,
        rules: c.Rules,
        element: c.Element || []
    }))
);

export const EXTRA_SUBTYPES = Object.freeze(
    EXTRA_TYPES_DATA.map(e => Object.freeze({
        type: e.Type,
        masterAnnex: e.Master_Annex,
        description: e.Description,
        rules: e.Rules,
        minHitches: e['Min-Hitches'] ?? 0,
        maxHitches: e['Max-Hitches'] ?? 24
    }))
);

export const DETAILED_PC_TYPES = Object.freeze(
    PC_TYPES_DATA.map(p => Object.freeze({
        type: p.Type,
        description: p.Description,
        rules: p.Rules,
        minHitches: Number(p['Min-Hitches'] ?? 1),
        maxHitches: Number(p['Max-Hitches'] ?? 4)
    }))
);

export const AGE_CATEGORIES = Object.freeze(
    AGE_CATEGORIES_DATA.map(a => Object.freeze({
        type: a.Type,
        description: a.Description,
        rules: a.Rules,
        scaleModifier: parseInt(a.Scale_Modifier, 10) || 0,
        proficiencyDice: a.Proficiency_Dice || '1d6'
    }))
);

export const EXPERIENCE_TIERS = Object.freeze(
    EXPERIENCE_TIERS_DATA.map(t => Object.freeze({
        type: t.Type,
        description: t.Description,
        rules: t.Rules,
        minHitches: t.Min_Hitches,
        maxHitches: t.Max_Hitches
    }))
);

export const ARCHETYPE_STAT_SCHEMES = Object.freeze({
    uniform: {
        id: 'uniform',
        label: 'Uniform (All Boon 13)',
        description: 'All 24 Facets share a single baseline Boon (13 + Scale).'
    },
    'yin-yang': {
        id: 'yin-yang',
        label: 'Yin / Yang (2 Stats)',
        description: 'All Yin Facets share one Boon and all Yang Facets share one Boon.'
    },
    suits: {
        id: 'suits',
        label: 'Four Suits / Elements (4 Stats)',
        description: 'Facets grouped by Wyrd Tarot Suit: Hearts (Water), Diamonds (Earth), Clubs (Air), Spades (Fire).'
    },
    'six-stat': {
        id: 'six-stat',
        label: 'Six Classic RPG Stats',
        description: 'Strength [G,T,F,M], Dexterity [Z,C,R,Y], Stamina [P,B,I,N], Intelligence [K,D,O,Q], Wisdom [A,E,V,W], Charisma [L,S,J,H].'
    }
});

export const ALT_TYPES = Object.freeze(ALT_TYPES_DATA);
export const SIMILARITY_TYPES = Object.freeze(SIMILARITY_TYPES_DATA);
export const INTEGRATION_TYPES = Object.freeze(INTEGRATION_TYPES_DATA);

// ---------------------------------------------------------------------------
// Internal Helpers
// ---------------------------------------------------------------------------

const SIX_STAT_GROUPS = Object.freeze({
    Strength: ['G', 'T', 'F', 'M'],
    Dexterity: ['Z', 'C', 'R', 'Y'],
    Stamina: ['P', 'B', 'I', 'N'],
    Intelligence: ['K', 'D', 'O', 'Q'],
    Wisdom: ['A', 'E', 'V', 'W'],
    Charisma: ['L', 'S', 'J', 'H']
});

function pickFrom(arr, prng) {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    return arr[Math.floor(prng.nextDouble() * arr.length) % arr.length];
}

function randInt(prng, min, max) {
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    return lo + (Math.floor(prng.nextDouble() * (hi - lo + 1)) % (hi - lo + 1));
}

function stripHtml(str) {
    return String(str || '').replace(/<[^>]+>/g, '').replace(/&diams;/g, '♦').replace(/&hearts;/g, '♥').replace(/&clubs;/g, '♣').replace(/&spades;/g, '♠').trim();
}

function resolveFacet(ref, prng) {
    if (ref !== undefined && ref !== null && ref !== '') {
        if (typeof ref === 'object' && ref.FacetName) return ref;
        const str = String(ref).trim();
        if (/^\d+$/.test(str)) {
            const byIdx = FACETS.find(f => f.FacetIndex === Number(str));
            if (byIdx) return byIdx;
        }
        const lower = str.toLowerCase();
        const byName = FACETS.find(f =>
            String(f.FacetName).toLowerCase() === lower ||
            String(f.FacetInitial || '').toLowerCase() === lower
        );
        if (byName) return byName;
    }
    return pickFrom(FACETS, prng) || FACETS[0];
}

function drawCard(prng, purpose, cardDraws) {
    const card = pickFrom(CARDS_DATA, prng) || { Name: 'Ace of Hearts', Suit: 'Hearts', Rank: 1, Facet: 'Awe' };
    const entry = {
        purpose,
        cardName: card.Name || card.name || `${card.Rank || ''} of ${card.Suit || 'Wyrd'}`.trim(),
        suit: card.Suit || card.suit || 'Wyrd',
        rank: card.Rank ?? card.rank ?? null,
        facet: card.Facet || card.facet || null
    };
    if (Array.isArray(cardDraws)) cardDraws.push(entry);
    return entry;
}

function buildNameAndGeometry(specName, prng) {
    let full = specName ? String(specName).trim() : '';
    if (!full) {
        const entry1 = pickFrom(NAMES_LIST_DATA, prng);
        const entry2 = pickFrom(NAMES_LIST_DATA, prng);
        const first = (Array.isArray(entry1) && entry1[1]) ? String(entry1[1]).trim() : 'Aeliana';
        const last = (Array.isArray(entry2) && entry2[1]) ? String(entry2[1]).trim() : 'Vance';
        full = `${first} ${last}`;
    }
    let t13Name;
    try {
        t13Name = new T13Name(full);
    } catch {
        const parts = full.split(/\s+/);
        t13Name = { full, first: parts[0] || full, surname: parts.slice(1).join(' '), asArray: [full, full, ''], geometryData: null };
    }
    const geoNum = t13Name.geometryData?.geometryNumber ?? ((full.length % 9) + 1);
    const geoList = Array.isArray(GEOMETRY_CODEX) ? GEOMETRY_CODEX : (GEOMETRY_CODEX?.geometries || []);
    const rawGeo = geoList.find(g => g.Number === geoNum) || geoList[0] || {};
    const geometry = {
        number: rawGeo.Number || geoNum,
        name: rawGeo.Name || `Geometry ${geoNum}`,
        goal: rawGeo.Goal || 'Purpose',
        goalDescription: rawGeo.Goal_Description || '',
        gift: rawGeo.Gift || 'Talent',
        giftDescription: rawGeo.Gift_Description || '',
        chi: rawGeo.Chi || '',
        yang: rawGeo.Yang || '',
        yin: rawGeo.Yin || '',
        stress: rawGeo.Stress || '',
        suggestedPersonality: rawGeo.Suggested_Personality,
        harmonic: rawGeo.Harmonic || [],
        dissonant: rawGeo.Dissonant || []
    };
    return { full, t13Name, geometry };
}

function getFacetAdjective(facet, boon, kind = 'Adjective') {
    const adjs = facet?.FacetAdjectives;
    if (!Array.isArray(adjs) || adjs.length === 0) return null;
    const match = adjs.find(a => Number(a.Boon) <= boon) || adjs[0];
    return match?.[kind] || match?.Adjective || null;
}

function formatCuratedSkill(skill) {
    if (skill?.root?.name && skill?.channel?.name) {
        return `${skill.name} ("${skill.root.name}" (${skill.root.initial}), "${skill.channel.name}" (${skill.channel.initial}))`;
    }
    return skill?.name || 'Skill';
}

function pickSkills(prng, { genre = 'General', era = 'Contemporary', facetIndices = [], count = 3, authoredSkills = null }) {
    if (Array.isArray(authoredSkills) && authoredSkills.length > 0) {
        return authoredSkills.map(s => {
            if (typeof s === 'string') {
                const found = CURATED_SKILLS_DATA.find(cs => cs.name.toLowerCase() === s.toLowerCase());
                if (found) {
                    return {
                        id: found.id,
                        name: formatCuratedSkill(found),
                        rawName: found.name,
                        proficiencies: [found.root, found.channel],
                        description: found.description || ''
                    };
                }
                return { name: s, rawName: s, proficiencies: [], description: '' };
            }
            return {
                id: s.id || null,
                name: s.rawName ? formatCuratedSkill(s) : (s.name || 'Skill'),
                rawName: s.rawName || s.name || 'Skill',
                proficiencies: s.proficiencies || (s.root && s.channel ? [s.root, s.channel] : []),
                description: s.description || ''
            };
        });
    }

    const defined = CURATED_SKILLS_DATA.filter(s => s?.name && s?.root?.name && s?.channel?.name);
    const genreEra = defined.filter(s => matchesT13TagFilter(s.tags, { genres: [genre], eras: [era] }));
    const facetMatched = genreEra.filter(s => {
        const f = s.tags?.facets || [];
        return facetIndices.some(idx => f.includes(String(idx)));
    });
    const pool = facetMatched.length >= count ? facetMatched : (genreEra.length >= count ? genreEra : defined);
    const picked = [];
    const usedIds = new Set();
    for (let i = 0; i < count; i++) {
        const avail = pool.filter(s => !usedIds.has(s.id));
        const chosen = pickFrom(avail.length ? avail : pool, prng);
        if (chosen) {
            usedIds.add(chosen.id);
            picked.push({
                id: chosen.id,
                name: formatCuratedSkill(chosen),
                rawName: chosen.name,
                proficiencies: [chosen.root, chosen.channel],
                description: chosen.description || ''
            });
        }
    }
    return picked;
}

function buildHitches(prng, { count, resolvedCount = 0, facetNames = [], allowDeathHitches = false, authoredHitches = null, defaultFacetBoon = 13 }) {
    if (Array.isArray(authoredHitches) && authoredHitches.length > 0) {
        const hitches = [];
        const hitchInstances = [];
        for (const ah of authoredHitches) {
            const hName = typeof ah === 'string' ? ah : (ah.name || 'Authored Hitch');
            const hBane = Number(ah?.bane) || 13;
            const hDesc = typeof ah === 'object' ? (ah.description || '') : '';
            const hTier = ah?.tier || classifyHitchTier(hBane, defaultFacetBoon);
            const resolved = Boolean(ah?.resolved);
            hitches.push({ name: hName, tier: hTier, bane: hBane, description: hDesc, resolved });
            hitchInstances.push(new Hitch(CodexLoader, {
                name: hName,
                description: hDesc,
                bane: hBane,
                tags: { facets: facetNames.length ? facetNames : ['Awe'] }
            }));
        }
        return { hitches, hitchInstances };
    }

    const poolBase = allowDeathHitches ? CORE_HITCHES_DATA : CORE_HITCHES_DATA.filter(h => h.category !== 'death');
    const facetPool = poolBase.filter(h =>
        (h.data?.Proficiencies || []).some(p => facetNames.includes(p.Prof?.Facet))
    );
    const pool = facetPool.length >= count ? facetPool : poolBase;
    const hitches = [];
    const hitchInstances = [];
    const usedIds = new Set();

    for (let i = 0; i < count; i++) {
        const avail = pool.filter(x => !usedIds.has(x.id));
        const picked = pickFrom(avail.length ? avail : pool, prng);
        if (!picked) continue;
        usedIds.add(picked.id);
        const hName = String(picked.data?.Name?.[0] || 'Old Debt').replace(/([a-z])([A-Z])/g, '$1 $2');
        const hDesc = stripHtml(picked.data?.Description || '');
        const hBane = Number(picked.data?.Bane) || randInt(prng, 6, 18);
        const hTier = classifyHitchTier(hBane, defaultFacetBoon);
        const resolved = i < resolvedCount;
        hitches.push({ name: hName, tier: hTier, bane: hBane, description: hDesc, resolved });
        hitchInstances.push(new Hitch(CodexLoader, {
            name: hName,
            description: hDesc,
            bane: hBane,
            tags: { facets: facetNames.length ? facetNames : ['Awe'] }
        }));
    }
    return { hitches, hitchInstances };
}

function buildStatblock({ model, statScheme = 'uniform', scale = 0, personaFacet, coreFacet, secondarySet, prng, unjoinedFacets = false, specStats = null }) {
    const yangFacets = FACETS.filter(f => f.Yang);
    let boons12;

    if (Array.isArray(specStats) && specStats.length === 12) {
        boons12 = specStats.map(n => Number(n) || 13);
    } else if (model === 'Extra' || model === 'Lite' || (model === 'Archetype' && statScheme === 'uniform')) {
        boons12 = Array(12).fill(13 + scale);
    } else if (model === 'Archetype') {
        if (statScheme === 'yin-yang') {
            const yangBoon = randInt(prng, 10, 17) + scale;
            boons12 = Array(12).fill(yangBoon);
        } else if (statScheme === 'suits') {
            const suitBoons = {
                Hearts: randInt(prng, 9, 17) + scale,
                Diamonds: randInt(prng, 9, 17) + scale,
                Clubs: randInt(prng, 9, 17) + scale,
                Spades: randInt(prng, 9, 17) + scale
            };
            boons12 = yangFacets.map(f => suitBoons[f.Suit] ?? (13 + scale));
        } else if (statScheme === 'six-stat') {
            const groupBoons = {};
            for (const key of Object.keys(SIX_STAT_GROUPS)) {
                groupBoons[key] = randInt(prng, 9, 17) + scale;
            }
            boons12 = yangFacets.map(f => {
                const init = f.FacetInitial || f.FacetName.charAt(0);
                const grp = Object.keys(SIX_STAT_GROUPS).find(k => SIX_STAT_GROUPS[k].includes(init));
                return grp ? groupBoons[grp] : (13 + scale);
            });
        } else {
            boons12 = Array(12).fill(13 + scale);
        }
    } else {
        // Detailed / Full: full 24-facet paired tapestry
        boons12 = yangFacets.map(f => {
            let b = 12 + (Math.floor(prng.nextDouble() * 3) % 3);
            if (f.FacetIndex === personaFacet.FacetIndex) b = 18;
            else if (f.FacetIndex === coreFacet.FacetIndex) b = 16;
            else if (secondarySet.has(f.FacetIndex)) b = 15;
            else if (f.FacetIndex === personaFacet.AntiFacet || f.FacetIndex === coreFacet.AntiFacet) b = unjoinedFacets ? 15 : 9;
            return Math.max(1, b + scale);
        });
    }

    const statblock = FACETS.map((f, idx) => {
        const yIdx = yangFacets.findIndex(yf => yf.FacetIndex === f.FacetIndex);
        let boon;
        if (yIdx >= 0) {
            boon = boons12[yIdx];
        } else {
            const antiYIdx = yangFacets.findIndex(yf => yf.FacetIndex === f.AntiFacet);
            const pairedBoon = antiYIdx >= 0 ? boons12[antiYIdx] : (13 + scale);
            boon = unjoinedFacets ? Math.max(1, 13 + scale) : Math.max(1, 26 + (scale * 2) - pairedBoon);
        }
        return { facet: f, boon };
    });

    return { statblock, boons12 };
}

function buildTalentsAndPowers({ model, subtype, pcType, experienceTier, skills, personaFacet, coreFacet, prng }) {
    const talents = [];
    const powers = [];

    const wantTalent =
        (model === 'Extra' && ['Chorus', 'Cast', 'Force-of-Nature'].includes(subtype)) ||
        (model === 'Detailed' && (['Hero', 'Yarn-Teller', 'Demon', 'Demon-Lord'].includes(pcType) || ['Veteran', 'Maxed'].includes(experienceTier))) ||
        model === 'Full';

    const wantPower =
        (model === 'Extra' && ['Cast', 'Force-of-Nature'].includes(subtype)) ||
        (model === 'Detailed' && (['Yarn-Teller', 'Demon-Lord'].includes(pcType) || experienceTier === 'Maxed')) ||
        model === 'Full';

    if (wantTalent && skills.length > 0) {
        const base = skills[0];
        const umbral = pickFrom(FACETS.filter(f => f.FacetIndex !== personaFacet.FacetIndex), prng) || coreFacet;
        talents.push({
            name: `${base.rawName} Mastery`,
            annexType: 'Talent',
            rootFacet: personaFacet.FacetName,
            channelFacet: coreFacet.FacetName,
            umbralFacets: [umbral.FacetName],
            description: `Talent weaving ${base.rawName} through ${umbral.FacetName} Umbral focus.`
        });
    }

    if (wantPower && skills.length > 0) {
        const base = skills[1] || skills[0];
        const u1 = coreFacet;
        const u2 = pickFrom(FACETS.filter(f => f.FacetIndex !== coreFacet.FacetIndex), prng) || personaFacet;
        powers.push({
            name: `${personaFacet.FacetName} ${base.rawName}`,
            annexType: 'Power',
            rootFacet: personaFacet.FacetName,
            channelFacet: coreFacet.FacetName,
            umbralFacets: [u1.FacetName, u2.FacetName],
            description: `Power channeling ${base.rawName} with ${u1.FacetName} and ${u2.FacetName} Umbrals.`
        });
    }

    return { talents, powers };
}

// ---------------------------------------------------------------------------
// Core Character Creation
// ---------------------------------------------------------------------------

/**
 * Creates a canonical T13 Character in 'random', 'guided', or 'specified' mode.
 * @param {object} [options]
 * @returns {object}
 */
export function createCharacter(options = {}) {
    const mode = options.mode || CREATION_MODES.RANDOM;
    const spec = options.spec || options;
    const seed = options.seed ?? spec.seed ?? `t13-char-${Date.now()}`;
    const prng = PRNG.create(seed);

    const genre = options.genre || spec.genre || 'General';
    const era = options.era || spec.era || 'Contemporary';
    const world = options.world || spec.world || '';
    const allowDeathHitches = Boolean(options.allowDeathHitches ?? spec.allowDeathHitches ?? false);
    const cardDraws = [];

    // 1. Model & Subtype / PC Type
    const validModels = CHARACTER_MODELS.map(m => m.type);
    const rawModel = spec.model || options.model;
    const model = validModels.includes(rawModel) ? rawModel : (pickFrom(['Detailed', 'Archetype', 'Extra', 'Lite'], prng) || 'Detailed');

    let subtype = spec.subtype || options.subtype || null;
    if (model === 'Extra' && !EXTRA_SUBTYPES.some(e => e.type === subtype)) {
        subtype = pickFrom(EXTRA_SUBTYPES, prng)?.type || 'Cast';
    }

    let pcType = spec.pcType || options.pcType || 'Grunt';
    if ((model === 'Detailed' || model === 'Full') && !DETAILED_PC_TYPES.some(p => p.type === pcType)) {
        pcType = 'Grunt';
    }

    // 2. Age Category & Experience Tier
    const ageObj = AGE_CATEGORIES.find(a => a.type === (spec.ageCategory || options.ageCategory))
        || (model === 'Extra' ? AGE_CATEGORIES.find(a => a.type === 'Adult') : pickFrom(AGE_CATEGORIES.slice(2), prng))
        || AGE_CATEGORIES[4];

    const expObj = EXPERIENCE_TIERS.find(t => t.type === (spec.experienceTier || options.experienceTier))
        || pickFrom(EXPERIENCE_TIERS, prng)
        || EXPERIENCE_TIERS[0];

    let scale = Number.isFinite(Number(spec.scale)) ? Number(spec.scale) : ageObj.scaleModifier;
    if (!Number.isFinite(Number(spec.scale)) && (model === 'Detailed' || model === 'Full')) {
        if (expObj.type === 'Fresh') scale -= 1;
        else if (expObj.type === 'Veteran') scale += 1;
        else if (expObj.type === 'Maxed') scale += 2;
    }

    // 3. Name & Geometry
    const { full, t13Name, geometry } = buildNameAndGeometry(spec.name, prng);

    // 4. Persona & Core Facets (via Card Draw in random mode if unspecified)
    let personaFacet;
    if (spec.personaFacet !== undefined) {
        personaFacet = resolveFacet(spec.personaFacet, prng);
    } else if (mode === CREATION_MODES.RANDOM) {
        const card = drawCard(prng, 'Persona Facet', cardDraws);
        personaFacet = resolveFacet(card.facet, prng);
    } else {
        const sugIdx = Number(geometry.suggestedPersonality);
        personaFacet = Number.isInteger(sugIdx) ? resolveFacet(sugIdx, prng) : resolveFacet(null, prng);
    }

    let coreFacet;
    if (spec.coreFacet !== undefined) {
        coreFacet = resolveFacet(spec.coreFacet, prng);
    } else if (mode === CREATION_MODES.RANDOM) {
        const card = drawCard(prng, 'Core Facet', cardDraws);
        coreFacet = resolveFacet(card.facet, prng);
        if (coreFacet.FacetIndex === personaFacet.FacetIndex) {
            coreFacet = pickFrom(FACETS.filter(f => f.FacetIndex !== personaFacet.FacetIndex), prng) || coreFacet;
        }
    } else {
        coreFacet = pickFrom(FACETS.filter(f => f.FacetIndex !== personaFacet.FacetIndex), prng) || personaFacet;
    }

    const secondarySet = new Set();
    while (secondarySet.size < 3) {
        const f = pickFrom(FACETS, prng);
        if (f && f.FacetIndex !== personaFacet.FacetIndex && f.FacetIndex !== coreFacet.FacetIndex) {
            secondarySet.add(f.FacetIndex);
        }
    }

    // 5. Statblock & Facet Web
    const statScheme = spec.statScheme || options.statScheme || 'uniform';
    const unjoinedFacets = Boolean(spec.unjoinedFacets ?? options.unjoinedFacets ?? false);
    const { statblock, boons12 } = buildStatblock({
        model,
        statScheme,
        scale,
        personaFacet,
        coreFacet,
        secondarySet,
        prng,
        unjoinedFacets,
        specStats: spec.boons
    });

    // 6. I-Ching Hexagram
    const rawHex = spec.ichingNumber
        ? (HEXAGRAMS.find(h => h?.Hexagram?.Number === Number(spec.ichingNumber)) || pickFrom(HEXAGRAMS, prng))
        : pickFrom(HEXAGRAMS, prng);
    const rawHexUnchanging = stripHtml(rawHex?.Hexagram?.Unchanging || '');
    const hex = {
        number: rawHex?.Hexagram?.Number || 1,
        name: rawHex?.Hexagram?.Name || 'The Creative',
        text: rawHex?.Hexagram?.Hexagram_Text || '',
        unchanging: rawHexUnchanging,
        gains: [
            ...(rawHex?.Hexagram_Character?.Gains || []),
            ...(rawHex?.Hexagram_Character?.LineGains || []).slice(0, 2)
        ].map(g => ({ type: g.Type, condition: stripHtml(g.Condition) }))
    };

    let tapestryStats;
    try {
        tapestryStats = T13Tapestry.setStats(0, boons12, [hex.number - 1, hex.number - 1], scale, '%', full);
    } catch {
        tapestryStats = {
            Name: full,
            Hex: [hex.number - 1, hex.number - 1],
            Scale: scale,
            Stats: T13Tapestry.defaultStatblock.Stats
        };
    }
    const facetweb = new T13Tapestry(tapestryStats);

    // 7. Persona, Core & Significator
    const persona = {
        name: spec.persona?.name || personaFacet.Persona?.Name || personaFacet.FacetName,
        motivation: spec.persona?.motivation || stripHtml(personaFacet.Persona?.Motivation || ''),
        avoid: spec.persona?.avoid || stripHtml(personaFacet.Persona?.Avoid || ''),
        shadow: spec.persona?.shadow || stripHtml(personaFacet.Persona?.Shadow || ''),
        gainChi: spec.persona?.gainChi || stripHtml(personaFacet.Persona?.Gain_Chi || '')
    };

    const core = {
        name: spec.core?.name || coreFacet.Core || coreFacet.FacetName,
        text: spec.core?.text || stripHtml(coreFacet.Core_Text || '')
    };

    const grantsSignificator =
        String(coreFacet.Core || '').toLowerCase() === 'significator' ||
        /significator/i.test(coreFacet.Core_Text || '') ||
        /significator/i.test(rawHexUnchanging);
    const significator = spec.significator || (grantsSignificator
        ? (pickFrom(NARRATIVE_ARCHETYPES_DATA, prng)?.Type || null)
        : null);

    // 8. Hitches (model & experience-tier aware)
    const pcDef = DETAILED_PC_TYPES.find(p => p.type === pcType) || { minHitches: 1, maxHitches: 4 };
    let hitchCount = 2;
    let resolvedCount = 0;

    if (model === 'Extra') {
        hitchCount = subtype === 'Vex' ? 1 : (subtype === 'Chorus' ? 1 : 3);
    } else if (model === 'Lite') {
        hitchCount = randInt(prng, 1, 5);
    } else if (model === 'Archetype') {
        drawCard(prng, 'Archetype Hitch', cardDraws);
        hitchCount = 1;
    } else {
        const minH = pcDef.minHitches;
        const maxH = Math.max(minH, pcDef.maxHitches);
        if (expObj.type === 'Fresh') {
            hitchCount = randInt(prng, minH, Math.min(maxH, minH + 2));
        } else if (expObj.type === 'Experienced') {
            hitchCount = randInt(prng, Math.min(maxH, minH + 1), Math.max(minH + 1, Math.floor(maxH / 2)));
            resolvedCount = 1;
        } else if (expObj.type === 'Veteran') {
            hitchCount = randInt(prng, Math.floor(maxH / 2), Math.max(minH, maxH - 1));
            resolvedCount = Math.min(2, hitchCount);
        } else {
            hitchCount = maxH;
            resolvedCount = Math.floor(hitchCount / 2);
        }
    }

    const personaBoon = statblock.find(s => s.facet.FacetIndex === personaFacet.FacetIndex)?.boon || 13;
    const { hitches, hitchInstances } = buildHitches(prng, {
        count: hitchCount,
        resolvedCount,
        facetNames: [personaFacet.FacetName, coreFacet.FacetName],
        allowDeathHitches,
        authoredHitches: spec.hitches,
        defaultFacetBoon: personaBoon
    });

    const personalityAnnex = (model === 'Extra' && (subtype === 'Vex' || subtype === 'Chorus'))
        ? null
        : new PersonalityAnnex(CodexLoader, {
            name: `${full}'s Personality`,
            description: `Persona: ${persona.name}, Core: ${core.name}`,
            personas: [persona.name],
            cores: [core.name],
            hitches: hitches.map(h => h.name),
            statblock: tapestryStats,
            tags: { facets: [personaFacet.FacetName, coreFacet.FacetName] }
        });

    // 9. Skills, Talents, Powers, Master Annex, Lite Annexes
    const skillCount = model === 'Extra' ? (subtype === 'Vex' ? 1 : 2) : 3;
    const skills = pickSkills(prng, {
        genre,
        era,
        facetIndices: [personaFacet.FacetIndex, coreFacet.FacetIndex],
        count: skillCount,
        authoredSkills: spec.skills
    });

    const { talents, powers } = buildTalentsAndPowers({
        model,
        subtype,
        pcType,
        experienceTier: expObj.type,
        skills,
        personaFacet,
        coreFacet,
        prng
    });

    let masterAnnex = null;
    if (model === 'Extra') {
        const extraDef = EXTRA_SUBTYPES.find(e => e.type === subtype) || EXTRA_SUBTYPES[2];
        const mType = subtype === 'Vex' ? 'Skill' : (subtype === 'Chorus' ? 'Talent' : (subtype === 'Cast' ? 'Power' : 'Super-Annex'));
        const boonInfo = calculateAnnexBoon({ type: mType, rootFacet: personaFacet.FacetName, channelFacet: coreFacet.FacetName }, {}, { scale });
        masterAnnex = {
            name: `${personaFacet.FacetName}-${coreFacet.FacetName} ${mType}`,
            annexType: mType,
            boon: boonInfo.boon,
            description: extraDef.masterAnnex
        };
    }

    let liteAnnexes = [];
    if (model === 'Lite') {
        const totalPoints = hitches.reduce((sum, h) => sum + (h.bane || 10), 0);
        let remaining = Math.min(20, Math.max(2, totalPoints));
        while (remaining > 0) {
            const mult = Math.min(remaining, randInt(prng, 1, Math.min(6, remaining)));
            const row = LITE_BOONS_DATA.find(r => r.Profs === mult) || LITE_BOONS_DATA[0];
            const s = pickFrom(skills, prng) || { rawName: personaFacet.FacetName };
            liteAnnexes.push({
                name: `${s.rawName} (x${mult})`,
                type: row.Type,
                multiplier: mult,
                boon: row.Boon_Equivalent,
                cardDraw: row.Card_Draw,
                cardPlay: row.Card_Play
            });
            remaining -= mult;
        }
    }

    // 10. Full Character Alternates
    let alternates = [];
    if (model === 'Full') {
        if (Array.isArray(spec.alternates) && spec.alternates.length > 0) {
            alternates = spec.alternates;
        } else {
            const altCount = Math.max(2, Number(spec.alternateCount || options.alternateCount || 2));
            for (let a = 0; a < altCount; a++) {
                const altType = pickFrom(ALT_TYPES_DATA, prng)?.Type || 'Quantum Alternate';
                const simType = pickFrom(SIMILARITY_TYPES_DATA, prng)?.Type || 'Similar';
                const intType = pickFrom(INTEGRATION_TYPES_DATA, prng)?.Type || 'Integrated';
                const altFacet = pickFrom(FACETS, prng) || personaFacet;
                alternates.push({
                    name: `${full} (${altType.split(' ')[0]} #${a + 1})`,
                    alternateType: altType,
                    similarityType: simType,
                    integrationType: intType,
                    persona: altFacet.Persona?.Name || altFacet.FacetName,
                    core: altFacet.Core || altFacet.FacetName
                });
            }
        }
    }

    // 11. Adjectives & Drives
    const sortedByStrength = [...statblock].sort((a, b) => b.boon - a.boon);
    const sortedByWeakness = [...statblock].sort((a, b) => a.boon - b.boon);
    const traitSet = [];
    for (const s of [...sortedByStrength.slice(0, 6), ...sortedByWeakness.slice(0, 3)]) {
        const adj = getFacetAdjective(s.facet, s.boon, 'Adjective');
        if (adj && !traitSet.includes(adj)) traitSet.push(adj);
        if (traitSet.length >= 7) break;
    }

    const cleanDrive = (txt) => stripHtml(txt).replace(/^Gain\s+(Chi|Yang|Yin|Stress)\s*(when|by)?\s*/i, '').trim();
    const byType = (t) => hex.gains.filter(g => String(g.type).toLowerCase() === t).map(g => g.condition).filter(Boolean);
    const drives = {
        goal: `${geometry.goal}: ${geometry.goalDescription}`.trim(),
        gift: `${geometry.gift}: ${geometry.giftDescription}`.trim(),
        chi: [cleanDrive(persona.gainChi), cleanDrive(geometry.chi), ...byType('chi')].filter(Boolean),
        yang: [cleanDrive(geometry.yang), ...byType('yang')].filter(Boolean),
        yin: [cleanDrive(geometry.yin), ...byType('yin')].filter(Boolean),
        stress: [persona.avoid, cleanDrive(geometry.stress), ...byType('stress')].filter(Boolean)
    };

    const modelDef = CHARACTER_MODELS.find(m => m.type === model);

    const characterObj = {
        id: spec.id || `char_${model.toLowerCase()}_${Math.floor(prng.nextDouble() * 1e9)}`,
        mode,
        model,
        subtype,
        pcType: (model === 'Detailed' || model === 'Full') ? pcType : null,
        ageCategory: ageObj.type,
        experienceTier: (model === 'Detailed' || model === 'Full') ? expObj.type : null,
        scale,
        proficiencyDice: ageObj.proficiencyDice,
        statScheme: model === 'Archetype' ? statScheme : null,
        unjoinedFacets: model === 'Full' ? unjoinedFacets : false,
        name: full,
        t13Name,
        geometry,
        drives,
        chemistry: spec.chemistry || '',
        significator,
        statblock,
        facetweb,
        personalityAnnex,
        hitchInstances,
        adjectives: traitSet,
        persona,
        core,
        sway: personaFacet.Sway || 'Influence',
        style: personaFacet.Style || 'Balanced',
        iching: {
            number: hex.number,
            name: hex.name,
            text: stripHtml(hex.text),
            unchanging: hex.unchanging,
            gains: hex.gains || [],
            label: hex.name
        },
        hitches,
        hitch: hitches[0] || { name: 'Old Debt', description: '' },
        skills,
        talents,
        powers,
        masterAnnex,
        liteAnnexes,
        alternates,
        annexes: [...skills, ...talents, ...powers],
        motivation: spec.motivation || persona.motivation,
        cardDraws,
        isMonster: false,
        monster: null,
        ruleSummary: modelDef ? `${modelDef.type}: ${modelDef.description}` : model
    };

    // 12. Monster / Plot Embodiment Check
    const plotConflictFacets = Array.isArray(options.plotConflictFacets) ? options.plotConflictFacets
        : (Array.isArray(spec.plotConflictFacets) ? spec.plotConflictFacets : []);
    const wantsExplicitMonster = Boolean(options.monster || spec.isMonster || options.embodiment);
    const rollMonsterByGenre = Boolean(options.rollMonsterByGenre || spec.rollMonsterByGenre);
    let becomeMonster = wantsExplicitMonster || plotConflictFacets.length > 0;
    let monsterTrigger = wantsExplicitMonster ? (options.monsterTrigger || spec.monsterTrigger || 'genre_escalation') : 'plot_embodiment';

    if (!becomeMonster && rollMonsterByGenre) {
        const gKey = String(genre || '').toLowerCase();
        const chance = MONSTER_GENRE_CHANCES[gKey] ?? MONSTER_GENRE_CHANCES.default;
        if (prng.nextDouble() < chance) {
            becomeMonster = true;
            monsterTrigger = 'genre_escalation';
        }
    }

    if (becomeMonster) {
        const mTier = options.monsterTier || spec.monsterTier || null;
        const mFacets = options.monsterFacets || spec.monsterFacets || (plotConflictFacets.length ? plotConflictFacets : [personaFacet.FacetName]);
        const isHuman = options.isHuman ?? spec.isHuman ?? (mTier === 'Banal' || mTier === 'Intrepid');
        transformIntoMonster(characterObj, {
            trigger: monsterTrigger,
            tier: mTier,
            monsterFacets: mFacets,
            storedTwists: Number(spec.storedTwists || 0),
            isHuman,
            seed
        });
    }

    return characterObj;
}

/**
 * Transforms any Character (human or non-human) into a T13 Monster with Monster Facets
 * and a Monster Pool governed by monsterRules.json and T13MonsterSystem.js.
 * Banal/Intrepid Monsters represent extreme human bad guys; Bold/Monstrous/Twisted escalate further.
 */
export function transformIntoMonster(character, {
    trigger = 'plot_embodiment',
    tier = null,
    monsterFacets = null,
    storedTwists = 0,
    isHuman = true,
    seed = null
} = {}) {
    if (!character || typeof character !== 'object') return null;
    const prng = PRNG.create(seed ?? `${character.id || character.name}-monster`);
    const resolvedTier = MONSTER_TIERS.includes(tier)
        ? tier
        : (isHuman ? pickFrom(['Banal', 'Intrepid', 'Bold'], prng) : pickFrom(['Bold', 'Monstrous', 'Twisted'], prng)) || 'Intrepid';

    const rawFacets = Array.isArray(monsterFacets) && monsterFacets.length > 0
        ? monsterFacets
        : [character.persona?.name || 'Fury'];
    const facetsList = rawFacets.slice(0, 3).map(f => resolveFacet(f, prng).FacetName);
    const uniqueFacets = [...new Set(facetsList)];

    const profiles = uniqueFacets.map(fn => MONSTER_FACET_PROFILES[fn] || {
        facet: fn,
        monsterType: 'Adversary',
        spendRule: `Spend Monster Pool cards on ${fn} actions.`
    });

    const baseBoon = 13 + (Number(character.scale) || 0);
    const monsterFacetBoons = {};
    for (const fn of uniqueFacets) {
        monsterFacetBoons[fn] = computeMonsterFacetBoon(baseBoon, uniqueFacets.length, resolvedTier, storedTwists);
    }

    const ruleRow = MONSTER_RULES_DATA.find(r => r.Type === resolvedTier) || MONSTER_RULES_DATA[1];
    character.isMonster = true;
    character.monster = {
        tier: resolvedTier,
        isHuman: Boolean(isHuman),
        trigger,
        monsterFacets: uniqueFacets,
        profiles,
        monsterFacetBoons,
        pool: {
            initial: ruleRow.Monster_Pool_Initial,
            limit: ruleRow.Monster_Pool_Limit,
            draw: ruleRow.Monster_Pool_Draw,
            rules: ruleRow.Monster_Pool_Rules
        }
    };
    return character;
}

/**
 * Standard engine helper for generating role-based NPCs (e.g. a Wormhole Racers shopkeeper)
 * using Extra: Chorus by default with deterministic escalation chances to Cast or Archetype.
 */
export function generateRoleNPC({
    seed = `npc-${Date.now()}`,
    role = 'shopkeeper',
    baseModel = 'Extra',
    baseSubtype = 'Chorus',
    upgradeChances = { Cast: 0.12, Archetype: 0.03 },
    genre = 'General',
    era = 'Contemporary',
    world = '',
    plotConflictFacets = [],
    allowMonster = true
} = {}) {
    const prng = PRNG.create(`${seed}-role-${role}`);
    const roll = prng.nextDouble();
    let model = baseModel;
    let subtype = baseSubtype;
    let upgradedFrom = null;

    const archChance = Number(upgradeChances?.Archetype || 0);
    const castChance = Number(upgradeChances?.Cast || 0);
    if (roll < archChance) {
        upgradedFrom = `${baseModel}:${baseSubtype}`;
        model = 'Archetype';
        subtype = null;
    } else if (roll < archChance + castChance) {
        upgradedFrom = `${baseModel}:${baseSubtype}`;
        model = 'Extra';
        subtype = 'Cast';
    }

    const npc = createCharacter({
        mode: CREATION_MODES.PROCEDURAL,
        seed: `${seed}-${role}`,
        model,
        subtype,
        genre,
        era,
        world,
        plotConflictFacets: allowMonster ? plotConflictFacets : [],
        rollMonsterByGenre: allowMonster
    });
    npc.role = role;
    npc.upgradedFrom = upgradedFrom;
    npc.upgradeRoll = roll;
    return npc;
}

// ---------------------------------------------------------------------------
// Guided Yarn-Teller Session API
// ---------------------------------------------------------------------------

/**
 * Creates a stateful guided character creation session with embedded T13 rules
 * and AI prompt context export.
 */
export function createGuidedCharacterSession({
    seed = `guided-${Date.now()}`,
    genre = 'General',
    era = 'Contemporary',
    world = '',
    initialChoices = {}
} = {}) {
    const choices = {
        model: 'Detailed',
        subtype: 'Cast',
        pcType: 'Grunt',
        ageCategory: 'Adult',
        experienceTier: 'Fresh',
        statScheme: 'uniform',
        unjoinedFacets: false,
        name: '',
        personaFacet: 'Awe',
        coreFacet: 'Craft',
        monsterTier: '',
        skills: [],
        ...initialChoices
    };
    let stepIndex = 0;

    function getSteps() {
        const steps = [
            {
                id: 'model',
                title: '1. Character Model',
                question: 'Which T13 Character Model fits this character’s role in the story?',
                ruleExplanation: 'T13 uses a 5-tier level-of-detail ladder: Extra (quick NPCs/hazards), Lite (multiplied Proficiencies), Archetype (grouped Stats for fast important NPCs), Detailed (standard PCs/leads with 24 Facets), and Full (multi-Alternate trans-dimensional beings).',
                options: CHARACTER_MODELS.map(m => ({
                    value: m.type,
                    label: m.type,
                    summary: m.description,
                    mechanicalEffect: m.rules
                })),
                value: choices.model,
                required: true
            }
        ];

        if (choices.model === 'Extra') {
            steps.push({
                id: 'subtype',
                title: '2. Extra Subtype',
                question: 'Which Extra tier is this NPC or Hazard?',
                ruleExplanation: 'Extras are sentient Descendants built around a single Master Annex: Vex (Skill, walk-on), Chorus (Talent, mob/guard), Cast (Power, recurring NPC), or Force-of-Nature (Super-Annex, major villain/disaster).',
                options: EXTRA_SUBTYPES.map(e => ({
                    value: e.type,
                    label: `${e.type} (${e.masterAnnex})`,
                    summary: e.description,
                    mechanicalEffect: e.rules
                })),
                value: choices.subtype,
                required: true
            });
        } else if (choices.model === 'Detailed' || choices.model === 'Full') {
            steps.push({
                id: 'pcType',
                title: '2. Character Tier (PC Type)',
                question: 'What is the Character’s power/Hitch tier?',
                ruleExplanation: 'Detailed & Full Characters scale by Hitch capacity and Chi/Twist access: Grunt (1–4 Hitches), Hero (3–8 Hitches), Yarn-Teller (6–13 Hitches), or supernatural/twisted variants.',
                options: DETAILED_PC_TYPES.map(p => ({
                    value: p.type,
                    label: `${p.type} (${p.minHitches}–${p.maxHitches} Hitches)`,
                    summary: p.description,
                    mechanicalEffect: p.rules
                })),
                value: choices.pcType,
                required: true
            });
        }

        if (choices.model === 'Archetype') {
            steps.push({
                id: 'statScheme',
                title: '2. Archetype Stat Grouping',
                question: 'How should the 24 Facets be grouped into Archetype Stats?',
                ruleExplanation: 'Archetypes simplify 24 Facets into 1–6 grouped Stats (Uniform Boon 13, Yin/Yang, 4 Suits, or 6 classic RPG Stats) for rapid play.',
                options: Object.values(ARCHETYPE_STAT_SCHEMES).map(s => ({
                    value: s.id,
                    label: s.label,
                    summary: s.description,
                    mechanicalEffect: s.description
                })),
                value: choices.statScheme,
                required: true
            });
        }

        steps.push({
            id: 'ageCategory',
            title: '3. Age Category',
            question: 'What is the Character’s Age Category?',
            ruleExplanation: 'Age Category sets the base Scale Modifier (-4 to 0) and Proficiency Die (1d3-1 up to 1d8). Younger characters have smaller Proficiency Dice (more Crises, faster learning).',
            options: AGE_CATEGORIES.map(a => ({
                value: a.type,
                label: `${a.type} (Scale ${a.scaleModifier >= 0 ? '+' : ''}${a.scaleModifier}, Prof Die ${a.proficiencyDice})`,
                summary: a.description,
                mechanicalEffect: a.rules
            })),
            value: choices.ageCategory,
            required: true
        });

        if (choices.model === 'Detailed' || choices.model === 'Full') {
            steps.push({
                id: 'experienceTier',
                title: '4. Experience Tier',
                question: 'How experienced is this Character?',
                ruleExplanation: 'Experience Tier adjusts starting Scale, Hitch count within the PC Type range, and how many Hitches are already Resolved.',
                options: EXPERIENCE_TIERS.map(t => ({
                    value: t.type,
                    label: t.type,
                    summary: t.description,
                    mechanicalEffect: t.rules
                })),
                value: choices.experienceTier,
                required: true
            });
        }

        steps.push(
            {
                id: 'name',
                title: '5. Name & Geometry',
                question: 'Enter a Character Name (leave blank to roll from the T13 Name & Geometry tables).',
                ruleExplanation: 'In T13, a Character’s Name computes their Gematria Geometry (1–9), which determines their Goal, Gift, Chi/Sway drives, and Harmonic/Dissonant chemistry with other characters.',
                options: [],
                value: choices.name,
                required: false
            },
            {
                id: 'personaFacet',
                title: '6. Persona Facet',
                question: 'Which Facet defines the Character’s outward Persona?',
                ruleExplanation: 'The Persona Facet sets the Character’s outward mask, Motivation, Shadow, Avoid stressor, and Chi gain trigger.',
                options: FACETS.map(f => ({
                    value: f.FacetName,
                    label: `${f.FacetName} (${f.Persona?.Name || f.FacetName})`,
                    summary: stripHtml(f.Description || ''),
                    mechanicalEffect: `Motivation: ${stripHtml(f.Persona?.Motivation || '')}`
                })),
                value: choices.personaFacet,
                required: true
            },
            {
                id: 'coreFacet',
                title: '7. Core Facet',
                question: 'Which Facet defines the Character’s inner Core?',
                ruleExplanation: 'The Core Facet represents the Character’s inner truth and secondary high Boon.',
                options: FACETS.map(f => ({
                    value: f.FacetName,
                    label: `${f.FacetName} (${f.Core || f.FacetName})`,
                    summary: stripHtml(f.Core_Text || f.Description || ''),
                    mechanicalEffect: `Core: ${f.Core || f.FacetName}`
                })),
                value: choices.coreFacet,
                required: true
            },
            {
                id: 'monsterTier',
                title: '8. Monster / Embodiment (Optional)',
                question: 'Is this Character a T13 Monster or Conflict Embodiment?',
                ruleExplanation: 'Monsters are not necessarily non-human: Banal and Intrepid Monsters can be extreme human bad guys with Monster Facets & a Monster Pool; Bold, Monstrous, and Twisted escalate to supernatural/alien/Increated threats.',
                options: [
                    { value: '', label: 'None (Standard Character)', summary: 'Not a Monster.', mechanicalEffect: 'Standard character rules.' },
                    ...MONSTER_RULES_DATA.map(r => ({
                        value: r.Type,
                        label: `${r.Type} Monster`,
                        summary: r.Description,
                        mechanicalEffect: r.Monster_Facet_Rules
                    }))
                ],
                value: choices.monsterTier,
                required: false
            }
        );

        return steps;
    }

    const session = {
        getSteps,
        getChoices() {
            return { ...choices };
        },
        getCurrentStep() {
            const steps = getSteps();
            if (stepIndex >= steps.length) stepIndex = steps.length - 1;
            if (stepIndex < 0) stepIndex = 0;
            return steps[stepIndex];
        },
        setChoice(stepId, value) {
            choices[stepId] = value;
            return session.getCurrentStep();
        },
        randomizeStep(stepId) {
            const steps = getSteps();
            const step = steps.find(s => s.id === stepId) || session.getCurrentStep();
            const prng = PRNG.create(`${seed}-step-${step.id}-${Date.now()}`);
            if (step.id === 'name') {
                const { full } = buildNameAndGeometry('', prng);
                choices.name = full;
            } else if (step.options && step.options.length > 0) {
                const picked = pickFrom(step.options, prng);
                if (picked) choices[step.id] = picked.value;
            }
            return choices[step.id];
        },
        randomizeRemaining() {
            const steps = getSteps();
            for (let i = stepIndex; i < steps.length; i++) {
                session.randomizeStep(steps[i].id);
            }
            stepIndex = steps.length - 1;
            return session.getChoices();
        },
        nextStep() {
            const steps = getSteps();
            if (stepIndex < steps.length - 1) stepIndex++;
            return session.getCurrentStep();
        },
        prevStep() {
            if (stepIndex > 0) stepIndex--;
            return session.getCurrentStep();
        },
        isComplete() {
            const steps = getSteps();
            return stepIndex >= steps.length - 1;
        },
        exportPromptContext() {
            const step = session.getCurrentStep();
            const lines = [
                `# T13 Guided Character Creation — ${step.title}`,
                `Context: Genre=${genre}, Era=${era}${world ? `, World=${world}` : ''}`,
                `Current Choices: ${JSON.stringify(choices)}`,
                '',
                `## Rule Explanation`,
                step.ruleExplanation,
                '',
                `## Question`,
                step.question
            ];
            if (step.options.length > 0) {
                lines.push('', '## Valid Options');
                for (const opt of step.options) {
                    lines.push(`- **${opt.label}** (\`${opt.value}\`): ${opt.summary}`);
                }
            }
            return lines.join('\n');
        },
        build() {
            const spec = { ...choices };
            if (choices.monsterTier) {
                spec.isMonster = true;
                spec.monsterTier = choices.monsterTier;
            }
            return createCharacter({
                mode: CREATION_MODES.GUIDED,
                seed,
                genre,
                era,
                world,
                spec
            });
        }
    };

    return session;
}

// ---------------------------------------------------------------------------
// Author Character Spinner (T13CharacterSpinner)
// ---------------------------------------------------------------------------

/**
 * Weighted spinner for injecting authored or template characters into games.
 */
export class T13CharacterSpinner {
    constructor({ entries = [], seed = 't13-char-spinner', defaultContext = {} } = {}) {
        this.defaultContext = defaultContext;
        this.usedIds = new Set();
        this.entries = (Array.isArray(entries) ? entries : []).map((entry, idx) => ({
            id: entry.id || `entry_${idx}`,
            label: entry.label || entry.name || `Character ${idx + 1}`,
            weight: Number.isFinite(Number(entry.weight)) && Number(entry.weight) > 0 ? Number(entry.weight) : 1,
            spec: entry.spec || entry
        }));
        this.spinner = new T13Spinner({
            seed,
            segments: this.entries.map(e => ({
                id: e.id,
                label: e.label,
                weight: e.weight,
                value: e.spec
            }))
        });
    }

    spinCharacter({ unique = false, context = {} } = {}) {
        if (this.entries.length === 0) return null;
        let spinResult = this.spinner.spin();
        let chosen = this.entries.find(e => e.id === spinResult.segment.id) || this.entries[0];

        if (unique) {
            if (this.usedIds.size >= this.entries.length) {
                this.usedIds.clear();
            }
            let guard = 0;
            while (this.usedIds.has(chosen.id) && guard < 24) {
                spinResult = this.spinner.spin();
                chosen = this.entries.find(e => e.id === spinResult.segment.id) || this.entries[0];
                guard++;
            }
            if (this.usedIds.has(chosen.id)) {
                chosen = this.entries.find(e => !this.usedIds.has(e.id)) || chosen;
            }
            this.usedIds.add(chosen.id);
        }

        const mergedCtx = { ...this.defaultContext, ...context };
        const spec = chosen.spec || {};
        const mode = spec.mode || CREATION_MODES.SPECIFIED;
        const character = createCharacter({
            mode,
            seed: `${this.spinner.seed}-${chosen.id}-${this.spinner.cycleCount}`,
            genre: mergedCtx.genre,
            era: mergedCtx.era,
            world: mergedCtx.world,
            spec
        });

        return { character, segment: spinResult.segment, spinResult };
    }

    spinCast(count = 4, { unique = true, context = {} } = {}) {
        const cast = [];
        for (let i = 0; i < count; i++) {
            const res = this.spinCharacter({ unique, context });
            if (res?.character) cast.push(res.character);
        }
        return cast;
    }

    resetUsed() {
        this.usedIds.clear();
    }

    getState() {
        return {
            spinner: this.spinner.getState(),
            usedIds: [...this.usedIds]
        };
    }
}

// ---------------------------------------------------------------------------
// Cast Builder Helper
// ---------------------------------------------------------------------------

/**
 * Convenience helper for digital games to build a full cast using Random,
 * Guided, Specified, or Spinner injection, and compute chemistry vs Lead.
 */
export function buildGameCast({
    count = 4,
    mode = CREATION_MODES.RANDOM,
    defaultModel = 'Detailed',
    defaultSubtype = 'Cast',
    seed = 't13-cast',
    context = {},
    authoredSpecs = [],
    spinner = null
} = {}) {
    const characters = [];

    if (spinner instanceof T13CharacterSpinner) {
        characters.push(...spinner.spinCast(count, { unique: true, context }));
    } else if (Array.isArray(authoredSpecs) && authoredSpecs.length > 0 && mode === CREATION_MODES.SPECIFIED) {
        for (let i = 0; i < count; i++) {
            const spec = authoredSpecs[i];
            if (spec) {
                characters.push(createCharacter({
                    mode: CREATION_MODES.SPECIFIED,
                    seed: `${seed}-spec-${i}`,
                    genre: context.genre,
                    era: context.era,
                    world: context.world,
                    spec
                }));
            } else {
                characters.push(createCharacter({
                    mode: CREATION_MODES.RANDOM,
                    seed: `${seed}-fill-${i}`,
                    genre: context.genre,
                    era: context.era,
                    world: context.world,
                    model: defaultModel,
                    subtype: defaultSubtype
                }));
            }
        }
    } else {
        for (let i = 0; i < count; i++) {
            const isMixed = defaultModel === 'Mixed';
            const charModel = isMixed ? (i === 0 ? 'Detailed' : (i === 1 ? 'Archetype' : 'Extra')) : defaultModel;
            const charSubtype = isMixed ? 'Cast' : defaultSubtype;
            characters.push(createCharacter({
                mode,
                seed: `${seed}-${i}`,
                genre: context.genre,
                era: context.era,
                world: context.world,
                model: charModel,
                subtype: charSubtype
            }));
        }
    }

    const lead = characters[0];
    if (lead) {
        for (let i = 1; i < characters.length; i++) {
            const ch = characters[i];
            const gNum = ch.geometry?.number;
            if (!ch.chemistry) {
                if (lead.geometry?.harmonic?.includes(gNum)) {
                    ch.chemistry = `Harmonic with ${lead.name}`;
                } else if (lead.geometry?.dissonant?.includes(gNum)) {
                    ch.chemistry = `Dissonant with ${lead.name}`;
                }
            }
        }
    }

    return characters;
}

export default {
    CREATION_MODES,
    CHARACTER_MODELS,
    EXTRA_SUBTYPES,
    DETAILED_PC_TYPES,
    AGE_CATEGORIES,
    EXPERIENCE_TIERS,
    ARCHETYPE_STAT_SCHEMES,
    ALT_TYPES,
    SIMILARITY_TYPES,
    INTEGRATION_TYPES,
    createCharacter,
    createGuidedCharacterSession,
    transformIntoMonster,
    generateRoleNPC,
    T13CharacterSpinner,
    buildGameCast
};
