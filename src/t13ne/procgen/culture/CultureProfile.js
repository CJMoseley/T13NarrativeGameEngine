/**
 * @module Procgen/Culture/CultureProfile
 * @description A culture's generative identity. Everything that makes things for a people (props, buildings, ships'
 * skins) reads the same profile, which is what gives a culture's sword, helm and temple a shared design language.
 *
 *  Inputs : T13 Facet Boons, the species Formation (Incarna), the world's resource supply, and the setting's Era/Genre.
 *  Outputs: the techniques (technology and magic) the culture has, per-Facet potency, the materials the people can actually work,
 *           signature motifs and a palette.
 * Pure data and PRNG only (no three.js) so it runs in Node, workers and the VTT alike.
 */

import ProcGen from '../ProcGen.js';
import { FORMATION_PALETTES } from '../avatar/AvatarAtlas.js';
import { materialForFormation, NEUTRAL_BOON } from '../avatar/AvatarFacetBody.js';
import { techniqueChi } from '../sway/SwayCosting.js';
import { MATERIALS, availableMaterials, deriveWorldSupply } from './MaterialCatalog.js';
import { resolveCultureTechniqueAnnexes } from './TechniqueAnnexes.js';

export const DESIGN_AXES = Object.freeze([
    'angularity', 'ornamentation', 'symmetry', 'massiveness', 'verticality', 'austerity', 'martial', 'sacred', 'organic'
]);

// Per-Facet nudges to the design axes (applied at weight -1..+1) and the motifs the Facet inspires.
export const FACET_DESIGN = Object.freeze({
    Awe: { axes: { sacred: 0.6, verticality: 0.4, ornamentation: 0.2 }, motifs: ['halo', 'spire'] },
    Burden: { axes: { massiveness: 0.6, austerity: 0.2 }, motifs: ['block', 'buttress'] },
    Craft: { axes: { ornamentation: 0.5, symmetry: 0.3 }, motifs: ['knotwork', 'inlay'] },
    Dominion: { axes: { symmetry: 0.4, ornamentation: 0.3, massiveness: 0.2 }, motifs: ['crown', 'banner'] },
    Enigma: { axes: { symmetry: -0.4, ornamentation: 0.2, sacred: 0.1 }, motifs: ['eye', 'labyrinth'] },
    Fury: { axes: { angularity: 0.3, organic: 0.3, martial: 0.2 }, motifs: ['wave', 'lightning'] },
    Gossamer: { axes: { massiveness: -0.5, organic: 0.2, verticality: 0.2 }, motifs: ['feather', 'veil'] },
    Heresy: { axes: { symmetry: -0.5, angularity: 0.3 }, motifs: ['inversion', 'shard'] },
    Inertia: { axes: { massiveness: 0.3, austerity: 0.3 }, motifs: ['gear', 'spiral'] },
    Jeer: { axes: { ornamentation: 0.3, symmetry: -0.3 }, motifs: ['grin', 'zigzag'] },
    Key: { axes: { symmetry: 0.3, verticality: 0.2 }, motifs: ['key-fret', 'point'] },
    Liberty: { axes: { symmetry: -0.3, organic: 0.3, austerity: -0.2 }, motifs: ['wing', 'ribbon'] },
    Miasma: { axes: { organic: 0.3, angularity: 0.2, austerity: -0.2 }, motifs: ['thorn', 'blight'] },
    Nature: { axes: { organic: 0.6, angularity: -0.4 }, motifs: ['leaf', 'antler'] },
    Orthodox: { axes: { symmetry: 0.6, austerity: 0.2, sacred: 0.2 }, motifs: ['cross-bar', 'grid'] },
    Phoenix: { axes: { verticality: 0.3, ornamentation: 0.3, angularity: 0.2 }, motifs: ['flame', 'sunburst'] },
    Quiet: { axes: { austerity: 0.6, ornamentation: -0.4 }, motifs: ['plain-band', 'bamboo'] },
    Rook: { axes: { massiveness: 0.5, angularity: -0.2, martial: 0.2 }, motifs: ['plate', 'rampart'] },
    Sin: { axes: { ornamentation: 0.3, angularity: 0.3 }, motifs: ['fang', 'coil'] },
    Trial: { axes: { martial: 0.6, angularity: 0.5 }, motifs: ['spike', 'chevron'] },
    Virtue: { axes: { sacred: 0.4, symmetry: 0.3, austerity: 0.2 }, motifs: ['lily', 'sun-disc'] },
    Wyrd: { axes: { sacred: 0.3, ornamentation: 0.4, symmetry: -0.1 }, motifs: ['rune', 'star'] },
    Yonder: { axes: { verticality: 0.3, symmetry: 0.1 }, motifs: ['arch', 'waymark'] },
    Zeal: { axes: { sacred: 0.3, verticality: 0.3, martial: 0.2 }, motifs: ['torch', 'chalice'] }
});

export const FACET_NAMES = Object.freeze(Object.keys(FACET_DESIGN));
export const POTENCY_TIERS = Object.freeze(['Banal', 'Intrepid', 'Bold', 'Monstrous', 'Twisted']);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Normalises {Trial: 18} or [{facet:'Trial', boon:18}] into a plain facet -> boon object, ignoring unknown facets. */
export function normalizeFacetBoons(input) {
    const out = {};
    const entries = Array.isArray(input)
        ? input.map(e => [e?.facet ?? e?.FacetName ?? e?.name, e?.boon ?? e?.Boon ?? e?.value])
        : Object.entries(input || {});
    for (const [rawName, rawBoon] of entries) {
        const name = FACET_NAMES.find(f => f.toLowerCase() === String(rawName ?? '').trim().toLowerCase());
        const boon = Number(rawBoon);
        if (name && Number.isFinite(boon)) out[name] = boon;
    }
    return out;
}

/** Facet weight in -1..+1: how strongly a Boon departs from the neutral Archetype value (13). */
export const facetWeight = (boon) => clamp((Number(boon) - NEUTRAL_BOON) / NEUTRAL_BOON, -1, 1);

/**
 * @param {object} spec
 * @param {string} [spec.name]
 * @param {string|number} [spec.seed]
 * @param {object|Array} [spec.facets] Facet Boons for the culture (species + region + history)
 * @param {string} [spec.formation='Nature'] Species Formation Incarna
 * @param {object} [spec.world] See deriveWorldSupply()
 * @param {string[]} [spec.eras] Era slugs (give the culture default techniques; see data/procgen/era-genre-techniques.json)
 * @param {string[]} [spec.genres] Genre slugs (give the culture default techniques; see data/procgen/era-genre-techniques.json)
 * @param {string[]} [spec.techniques] Extra Sway Table techniques (technology or magic names) beyond the Era/Genre defaults
 * @param {string[]} [spec.without] Era/Genre default techniques this culture lacks
 * @param {object} [spec.techniqueChi] Technique -> Chi this culture pays where it is commonplace
 * @param {Array} [spec.techniqueAnnexes] Structured Annexes holding technique Proficiencies
 * @param {object} [spec.species] Optional T13SpeciesDescendant (and its socialDescendant / naturalAnnexes)
 * @param {object} [spec.socialDescendant] Optional Pact Descendant supplying techniques as Annexes
 * @param {Array} [spec.pacts] Optional Pacts supplying techniques as Annexes
 * @param {object} [spec.character] Optional Character supplying techniques as Annexes
 * @param {Array} [spec.descendants] Optional Descendants supplying techniques as Annexes
 * @param {object} [spec.potency] Facet -> 'Banal'|'Intrepid'|'Bold'|'Monstrous'|'Twisted' (default Intrepid)
 * @param {string[]} [spec.extraSupply] Trade goods that widen the supply beyond the home world
 */
export function createCultureProfile(spec = {}) {
    const name = String(spec.name ?? 'Unnamed Culture');
    const seed = String(spec.seed ?? name);
    const facets = normalizeFacetBoons(spec.culturalState?.T?.boons || spec.facets);
    const formation = spec.formation || 'Nature';
    const {
        techniques,
        techniqueChi: techniqueChiPaid,
        techniqueAnnexes
    } = resolveCultureTechniqueAnnexes(spec);

    const potency = {};
    for (const facet of FACET_NAMES) potency[facet] = POTENCY_TIERS.includes(spec.potency?.[facet])
        ? spec.potency[facet]
        : (POTENCY_TIERS.includes(spec.culturalState?.T?.potency?.[facet]) ? spec.culturalState.T.potency[facet] : 'Intrepid');
    const supply = deriveWorldSupply({ ...(spec.world || {}), extraSupply: [...(spec.world?.extraSupply || []), ...(spec.extraSupply || [])] });
    const materials = availableMaterials(supply, techniques);

    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'culture-design'));
    const axes = Object.fromEntries(DESIGN_AXES.map(axis => [axis, 0.5]));
    const weights = {};
    for (const [facet, boon] of Object.entries(facets)) {
        const weight = facetWeight(boon);
        weights[facet] = weight;
        for (const [axis, delta] of Object.entries(FACET_DESIGN[facet].axes)) axes[axis] += weight * delta * 0.6;
    }
    for (const axis of DESIGN_AXES) axes[axis] = Number(clamp(axes[axis] + (prng.nextDouble() - 0.5) * 0.12, 0, 1).toFixed(3));

    // Motifs come from the culture's strongest positive Facets; the seeded PRNG picks between a Facet's options.
    const motifs = [];
    const ranked = Object.entries(weights).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
    for (const [facet] of ranked) {
        const options = FACET_DESIGN[facet].motifs;
        const pick = options[Math.floor(prng.nextDouble() * options.length)];
        if (!motifs.includes(pick)) motifs.push(pick);
    }
    if (!motifs.length) motifs.push('plain-band');

    const family = materialForFormation(formation);
    const formationPalette = FORMATION_PALETTES[family] || { base: 0x8a8a8a, dark: 0x333333 };
    const everyday = materials.filter(id => MATERIALS[id].category !== 'alchemical');
    const primary = everyday.slice().sort((a, b) => MATERIALS[b].tech - MATERIALS[a].tech)[0];

    return {
        id: spec.id ?? `culture-${seed}`,
        name,
        seed,
        formation,
        materialFamily: family,
        facets,
        facetWeights: weights,
        eras: [...(spec.eras || [])],
        genres: [...(spec.genres || [])],
        techniques,
        techniqueChi: techniqueChiPaid,
        techniqueAnnexes,
        potency,
        supply: [...supply].sort(),
        materials,
        axes,
        motifs,
        palette: {
            primary: primary ? MATERIALS[primary].color : formationPalette.base,
            accent: formationPalette.base,
            trim: formationPalette.dark
        },
        ...(spec.culturalState ? {
            culturalState: spec.culturalState,
            tradeLingua: spec.culturalState.tradeLingua,
            technicalStandard: spec.culturalState.technicalStandard
        } : {})
    };
}

/**
 * Scores a material for a culture and a role. Hardness/edge needs come from the role, cultural taste from the axes
 * (martial peoples favour keen edges, austere peoples plain organics, ornate peoples gold, glass and crystal).
 */
export function scoreMaterialForCulture(culture, materialId, { wants = {} } = {}) {
    const m = MATERIALS[materialId];
    if (!m) return -Infinity;
    let score = 0;
    for (const key of ['hardness', 'edge', 'density']) {
        if (wants[key] != null) score -= Math.abs(m[key] - wants[key]) * 2;
    }
    if (wants.categories && !wants.categories.includes(m.category)) score -= 5;
    const a = culture.axes;
    if (m.category === 'metal' && materialId !== 'gold') score += a.martial * 0.5;
    if (['glass', 'crystal'].includes(m.category) || materialId === 'gold') score += a.ornamentation * 0.6;
    if (m.category === 'organic') score += a.organic * 0.6 + a.austerity * 0.3;
    const topChi = Math.max(1, ...culture.techniques.map(techniqueChi));
    score += (Math.max(...m.requires.map(techniqueChi)) / topChi) * 1.2;
    return score;
}

export function pickMaterial(culture, wants = {}, prng = null) {
    const pool = (wants.pool || culture.materials).filter(id => culture.materials.includes(id));
    if (!pool.length) return null;
    const scored = pool.map(id => ({ id, score: scoreMaterialForCulture(culture, id, { wants }) + (prng ? prng.nextDouble() * 0.2 : 0) }));
    scored.sort((a, b) => b.score - a.score);
    return scored[0].id;
}
