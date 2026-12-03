/**
 * @module Procgen/Culture/TechniqueAnnexes
 * @description Bridges T13 Proficiencies and Annexes with CultureProfile techniques.
 * Cultures, Species (including a species' social Descendant and Pacts), Characters,
 * and Descendants can store techniques as structured Proficiencies inside Annexes rather
 * than only as plain string arrays.
 */

import {
    canonicalTechniqueName,
    getTechnique,
    resolveSettingTechniques,
    techniqueChi
} from '../sway/SwayCosting.js';

export const DEFAULT_FACET_FOR_TECHNIQUE_KIND = Object.freeze({
    technology: 'Craft',
    magic: 'Wyrd'
});

const slug = (text) => String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * Builds a canonical Proficiency record representing a Sway Table technique.
 */
export function createTechniqueProficiency(techniqueName, { facet = null, chiOverride = null, source = 'culture' } = {}) {
    const tech = getTechnique(techniqueName);
    if (!tech) {
        throw new Error(`CultureProfile: unknown technique '${techniqueName}'`);
    }
    const resolvedFacet = facet || DEFAULT_FACET_FOR_TECHNIQUE_KIND[tech.kind] || 'Craft';
    const chi = Number.isFinite(Number(chiOverride)) ? Number(chiOverride) : tech.chi;
    return {
        id: `tech-prof-${slug(tech.name)}`,
        name: tech.name,
        techniqueName: tech.name,
        description: tech.description || `${tech.kind} technique: ${tech.name}.`,
        kind: tech.kind,
        chi,
        baseChi: tech.chi,
        facet: resolvedFacet,
        tags: {
            facets: [resolvedFacet],
            types: ['technique', tech.kind]
        },
        source
    };
}

/**
 * Builds a structured Annex holding technique Proficiencies.
 */
export function createTechniqueAnnex(name, techniqueNames = [], {
    facet = 'Craft',
    annexType = 'Skill',
    chiOverrides = {},
    source = 'culture'
} = {}) {
    const proficiencies = [];
    const canonicalNames = [];
    const seen = new Set();

    for (const raw of techniqueNames || []) {
        const canon = canonicalTechniqueName(raw);
        if (!canon) {
            throw new Error(`CultureProfile: unknown technique '${raw}'`);
        }
        if (seen.has(canon)) continue;
        seen.add(canon);
        canonicalNames.push(canon);
        const chiOverride = chiOverrides[canon] ?? chiOverrides[raw] ?? null;
        proficiencies.push(createTechniqueProficiency(canon, { facet, chiOverride, source }));
    }

    return {
        id: `tech-annex-${slug(name)}`,
        name: String(name || 'Techniques'),
        annexType,
        facet,
        source,
        boon: Math.max(13, 12 + proficiencies.length),
        techniques: canonicalNames,
        chiOverrides: { ...chiOverrides },
        proficiencies
    };
}

/**
 * Extracts canonical Sway Table techniques and Chi overrides from any T13 entity
 * (Species, Pact, Social Descendant, Character, Descendant, or Annex list).
 */
export function extractTechniquesFromEntity(entity, { seen = new WeakSet() } = {}) {
    const techniques = [];
    const chiOverrides = {};
    const annexes = [];
    const techSet = new Set();

    const addTechnique = (rawName, rawChi = null) => {
        const canon = canonicalTechniqueName(rawName);
        if (!canon) return;
        if (!techSet.has(canon)) {
            techSet.add(canon);
            techniques.push(canon);
        }
        if (rawChi !== null && rawChi !== undefined && Number.isFinite(Number(rawChi))) {
            const val = Number(rawChi);
            chiOverrides[canon] = chiOverrides[canon] !== undefined
                ? Math.min(chiOverrides[canon], val)
                : val;
        }
    };

    const inspectProficiency = (prof) => {
        if (!prof) return;
        if (typeof prof === 'string') {
            addTechnique(prof);
            return;
        }
        if (typeof prof !== 'object') return;
        const candidate = prof.techniqueName ?? prof.name ?? prof.title ?? prof.id ?? null;
        if (candidate) addTechnique(candidate, prof.chi ?? prof.chiOverride ?? null);
    };

    const inspectAnnex = (annex) => {
        if (!annex || typeof annex !== 'object') return;
        if (seen.has(annex)) return;
        seen.add(annex);

        let foundInAnnex = false;
        const beforeCount = techniques.length;
        const profs = Array.isArray(annex.proficiencies) ? annex.proficiencies
            : (Array.isArray(annex.Profs) ? annex.Profs : []);
        for (const p of profs) inspectProficiency(p);
        for (const t of (Array.isArray(annex.techniques) ? annex.techniques : [])) {
            if (typeof t === 'string') addTechnique(t, annex.chiOverrides?.[t] ?? null);
            else inspectProficiency(t);
        }
        if (annex.chiOverrides && typeof annex.chiOverrides === 'object') {
            for (const [k, v] of Object.entries(annex.chiOverrides)) {
                addTechnique(k, v);
            }
        }
        if (techniques.length > beforeCount || profs.length > 0 && Array.isArray(annex.techniques)) {
            foundInAnnex = true;
        }
        if (foundInAnnex) annexes.push(annex);
    };

    const visit = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            for (const item of node) {
                if (typeof item === 'string') addTechnique(item);
                else visit(item);
            }
            return;
        }
        if (seen.has(node)) return;
        seen.add(node);

        if (Array.isArray(node.techniques)) {
            for (const t of node.techniques) {
                if (typeof t === 'string') addTechnique(t, node.techniqueChi?.[t] ?? null);
                else inspectProficiency(t);
            }
        }
        if (node.techniqueChi && typeof node.techniqueChi === 'object') {
            for (const [k, v] of Object.entries(node.techniqueChi)) addTechnique(k, v);
        }

        if (Array.isArray(node.proficiencies)) node.proficiencies.forEach(inspectProficiency);
        if (Array.isArray(node.Profs)) node.Profs.forEach(inspectProficiency);

        if (node.masterAnnex) inspectAnnex(node.masterAnnex);
        for (const key of ['techniqueAnnexes', 'naturalAnnexes', 'annexes', 'subAnnexes']) {
            if (Array.isArray(node[key])) node[key].forEach(inspectAnnex);
        }

        for (const childKey of ['socialDescendant', 'speciesDescendant', 'species', 'pacts', 'descendants']) {
            if (node[childKey]) visit(node[childKey]);
        }
    };

    visit(entity);
    return { techniques, chiOverrides, annexes };
}

/**
 * Resolves a culture's combined technique list, Chi costs, and structured Annex representation
 * from Era/Genre defaults, explicit technique lists, and Species/Pact/Character/Descendant Annexes.
 */
export function resolveCultureTechniqueAnnexes(spec = {}) {
    const validateList = (list, label) => (list || []).map((name) => {
        const canon = canonicalTechniqueName(name);
        if (!canon) throw new Error(`CultureProfile: unknown ${label} '${name}'`);
        return canon;
    });

    const without = new Set(validateList(spec.without, 'technique'));
    const settingDefaults = resolveSettingTechniques({ eras: spec.eras, genres: spec.genres });
    const explicit = validateList(spec.techniques, 'technique');

    const extracted = { techniques: [], chiOverrides: {}, annexes: [] };
    const seen = new WeakSet();
    for (const src of [spec.species, spec.socialDescendant, spec.pacts, spec.character, spec.descendants, spec.techniqueAnnexes]) {
        if (!src) continue;
        const part = extractTechniquesFromEntity(src, { seen });
        extracted.techniques.push(...part.techniques);
        Object.assign(extracted.chiOverrides, part.chiOverrides);
        extracted.annexes.push(...part.annexes);
    }

    const combined = [...new Set([...settingDefaults, ...explicit, ...extracted.techniques])]
        .filter(name => !without.has(name));

    const techniqueChiPaid = {};
    for (const name of combined) {
        techniqueChiPaid[name] = spec.techniqueChi?.[name]
            ?? extracted.chiOverrides[name]
            ?? techniqueChi(name);
    }

    const techNames = combined.filter(name => getTechnique(name)?.kind === 'technology');
    const magicNames = combined.filter(name => getTechnique(name)?.kind === 'magic');

    const techniqueAnnexes = [];
    if (techNames.length > 0) {
        techniqueAnnexes.push(createTechniqueAnnex('Culture Technology', techNames, {
            facet: 'Craft',
            annexType: 'Skill',
            chiOverrides: techniqueChiPaid,
            source: 'culture'
        }));
    }
    if (magicNames.length > 0) {
        techniqueAnnexes.push(createTechniqueAnnex('Culture Magic', magicNames, {
            facet: 'Wyrd',
            annexType: 'Talent',
            chiOverrides: techniqueChiPaid,
            source: 'culture'
        }));
    }

    return {
        techniques: combined,
        techniqueChi: techniqueChiPaid,
        techniqueAnnexes,
        inheritedAnnexes: extracted.annexes
    };
}
