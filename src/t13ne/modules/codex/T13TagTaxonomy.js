/**
 * @module Modules/Codex/T13TagTaxonomy
 * @description Canonical loader, normalizer, hierarchy-aware filter matcher, and
 * affinity scorer for all 7 T13 taxonomies:
 *   1. Genres (`genres.json`, 72 hierarchical terms)
 *   2. Eras (`eras.json`, 45 hierarchical terms)
 *   3. Scopes (`scopes.json`, 10 hierarchical terms)
 *   4. Element Types (`types.json`, 47 hierarchical terms)
 *   5. Facets / Formation Incarna (24 canonical Facets)
 *   6. Nominative Geometry (1–13 via T13 Gematria)
 *   7. Element Data (domain / motif / asset descriptor tokens)
 */

import genresData from '../../data/tagging/genres.json' with { type: 'json' };
import erasData from '../../data/tagging/eras.json' with { type: 'json' };
import scopesData from '../../data/tagging/scopes.json' with { type: 'json' };
import typesData from '../../data/tagging/types.json' with { type: 'json' };
import { calculateValue } from '../world/t13ne-gematria.js';

export const CANONICAL_FACETS = Object.freeze([
    'Awe', 'Burden', 'Craft', 'Dominion',
    'Enigma', 'Fury', 'Gossamer', 'Heresy',
    'Inertia', 'Jeer', 'Key', 'Liberty',
    'Miasma', 'Nature', 'Orthodox', 'Phoenix',
    'Quiet', 'Rook', 'Sin', 'Trial',
    'Virtue', 'Wyrd', 'Yonder', 'Zeal'
]);

const FACET_LOOKUP = new Map();
CANONICAL_FACETS.forEach((f, idx) => {
    FACET_LOOKUP.set(f.toLowerCase(), f);
    FACET_LOOKUP.set(String(idx), f);
});

function cleanDisplayName(raw) {
    return String(raw ?? '').replace(/^'+/, '').trim();
}

function buildTaxonomy(rawMap, kind) {
    const byId = new Map();
    const bySlug = new Map();
    const byName = new Map();
    const entries = [];

    for (const [rawId, raw] of Object.entries(rawMap || {})) {
        if (!raw || typeof raw !== 'object') continue;
        const id = String(rawId).trim();
        const name = cleanDisplayName(raw.Name ?? raw.name ?? '');
        const slug = String(raw.Slug ?? raw.slug ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-')).trim().toLowerCase();
        const rawParent = raw.Parent ?? raw.parent;
        let parentId = null;
        if (rawParent !== undefined && rawParent !== null) {
            const pStr = String(rawParent).trim();
            const isRootToken = /^t13root$/i.test(pStr) || pStr === '' || pStr === id || (kind === 'genres' && pStr === '0');
            if (!isRootToken) parentId = pStr;
        }
        const entry = {
            id,
            name,
            slug,
            parentId,
            description: String(raw.Description ?? raw.description ?? '').trim(),
            depth: 0,
            ancestors: [],
            descendants: new Set([id])
        };
        byId.set(id, entry);
        if (slug && !bySlug.has(slug)) bySlug.set(slug, entry);
        if (name) {
            const lowerName = name.toLowerCase();
            if (!byName.has(lowerName)) byName.set(lowerName, entry);
        }
        entries.push(entry);
    }

    // Compute ancestors, depths, and downward descendant sets
    for (const entry of entries) {
        const ancestors = [];
        const visited = new Set([entry.id]);
        let curParentId = entry.parentId;
        while (curParentId && byId.has(curParentId) && !visited.has(curParentId)) {
            visited.add(curParentId);
            const parent = byId.get(curParentId);
            ancestors.push(parent.id);
            parent.descendants.add(entry.id);
            curParentId = parent.parentId;
        }
        entry.ancestors = ancestors;
        entry.depth = ancestors.length;
    }

    // Alias 'Omniversal' string on genres/eras/scopes for backward compatibility with CodexLibrarian
    if (kind === 'genres' || kind === 'eras' || kind === 'scopes') {
        const rootEntry = byId.get('1');
        if (rootEntry && !byName.has('omniversal')) {
            byName.set('omniversal', rootEntry);
        }
    }

    return Object.freeze({
        kind,
        entries: Object.freeze(entries.map(e => Object.freeze({
            ...e,
            ancestors: Object.freeze([...e.ancestors]),
            descendants: e.descendants
        }))),
        byId,
        bySlug,
        byName
    });
}

export const GENRE_TAXONOMY = buildTaxonomy(genresData, 'genres');
export const ERA_TAXONOMY = buildTaxonomy(erasData, 'eras');
export const SCOPE_TAXONOMY = buildTaxonomy(scopesData, 'scopes');
export const TYPE_TAXONOMY = buildTaxonomy(typesData, 'types');

const TAXONOMIES = Object.freeze({
    genres: GENRE_TAXONOMY,
    genre: GENRE_TAXONOMY,
    eras: ERA_TAXONOMY,
    era: ERA_TAXONOMY,
    scopes: SCOPE_TAXONOMY,
    scope: SCOPE_TAXONOMY,
    types: TYPE_TAXONOMY,
    type: TYPE_TAXONOMY
});

const UNIVERSAL_ROOT_SLUGS = Object.freeze({
    genres: new Set(['core']),
    eras: new Set(['timeless']),
    scopes: new Set(['omni']),
    types: new Set()
});

/**
 * Resolves a taxonomy term by numeric/string ID, slug, or display name.
 */
export function resolveTaxonomyTerm(kind, ref) {
    if (ref === null || ref === undefined || ref === '') return null;
    const tax = TAXONOMIES[String(kind || '').toLowerCase()];
    if (!tax) return null;
    if (typeof ref === 'object' && ref.id !== undefined) {
        return tax.byId.get(String(ref.id)) || null;
    }
    const raw = String(ref).trim();
    if (!raw) return null;
    const lower = cleanDisplayName(raw).toLowerCase();
    return tax.byId.get(raw) || tax.bySlug.get(lower) || tax.byName.get(lower) || null;
}

/**
 * Lists canonical taxonomy entries (`{ id, slug, name, parentId, depth }`).
 */
export function listTaxonomyTerms(kind) {
    const tax = TAXONOMIES[String(kind || '').toLowerCase()];
    if (!tax) return [];
    return tax.entries.map(({ id, slug, name, parentId, depth }) => ({
        id,
        slug,
        name,
        parentId,
        depth
    }));
}

/**
 * Computes canonical T13 Nominative Geometry (1–13, or 0 if empty).
 */
export function computeNominativeGeometry(name) {
    const clean = String(name ?? '').trim();
    if (!clean) return 0;
    const val = calculateValue(clean);
    return Number.isInteger(val) && val >= 1 && val <= 13 ? val : 0;
}

function normalizeTermArray(kind, values) {
    const arr = Array.isArray(values) ? values : (values ? [values] : []);
    const out = [];
    const seen = new Set();
    for (const v of arr) {
        const term = resolveTaxonomyTerm(kind, v);
        const token = term ? term.slug : cleanDisplayName(v).toLowerCase();
        if (!token || seen.has(token)) continue;
        seen.add(token);
        out.push(token);
    }
    return out;
}

export function normalizeFacetName(facet) {
    if (facet === null || facet === undefined) return null;
    const key = String(facet).trim().toLowerCase();
    if (!key) return null;
    return FACET_LOOKUP.get(key) || null;
}

function normalizeFacetArray(values) {
    const arr = Array.isArray(values) ? values : (values ? [values] : []);
    const out = [];
    const seen = new Set();
    for (const v of arr) {
        const canonical = normalizeFacetName(v) || String(v ?? '').trim();
        if (!canonical || seen.has(canonical)) continue;
        seen.add(canonical);
        out.push(canonical);
    }
    return out;
}

/**
 * Normalizes any partial/legacy T13 tag bag into canonical lowercase taxonomy slugs,
 * canonical Title-Case Facets, optional Nominative Geometry (1–13), and Element Data tokens.
 */
export function normalizeT13Tags(rawTags = {}) {
    const src = rawTags && typeof rawTags === 'object' ? rawTags : {};
    const genres = normalizeTermArray('genres', src.genres ?? src.Genres ?? src.genre ?? src.Genre);
    const eras = normalizeTermArray('eras', src.eras ?? src.Eras ?? src.era ?? src.Era);
    const scopes = normalizeTermArray('scopes', src.scopes ?? src.Scopes ?? src.scope ?? src.Scope);
    const types = normalizeTermArray('types', src.types ?? src.Types ?? src.type ?? src.Type);
    const facets = normalizeFacetArray(src.facets ?? src.Facets ?? src.facet ?? src.Facet);

    const rawGeo = src.geometry ?? src.Geometry ?? src.geo ?? null;
    let geometry = null;
    if (rawGeo !== null && rawGeo !== undefined && rawGeo !== '') {
        const n = Number(rawGeo);
        if (Number.isInteger(n) && n >= 1 && n <= 13) geometry = n;
    }

    const rawData = src.data ?? src.Data ?? src.elementData ?? [];
    const dataArr = Array.isArray(rawData) ? rawData : (rawData ? [rawData] : []);
    const data = Array.from(new Set(
        dataArr.map(d => String(d ?? '').trim().toLowerCase()).filter(Boolean)
    ));

    return { genres, eras, scopes, types, facets, geometry, data };
}

function extractRawTags(entityOrTags) {
    if (!entityOrTags || typeof entityOrTags !== 'object') return {};
    const rec = entityOrTags.prof || entityOrTags;
    return rec.tags || rec.Tags || rec;
}

function toArray(val) {
    if (val === null || val === undefined) return [];
    return Array.isArray(val) ? val : [val];
}

function isUnconstrained(list) {
    if (!list.length) return true;
    return list.some(v => {
        const s = String(v ?? '').trim().toLowerCase();
        return !s || s === 'all' || s === '*';
    });
}

function matchHierarchicalDimension(kind, selectedRaw, itemRaw, { includeAncestors = false } = {}) {
    const selected = toArray(selectedRaw);
    if (isUnconstrained(selected)) return true;

    const itemVals = toArray(itemRaw);
    if (!itemVals.length) return false;

    const tax = TAXONOMIES[kind];
    const universalSlugs = UNIVERSAL_ROOT_SLUGS[kind] || new Set();

    // Direct raw equality first (covers arbitrary legacy IDs / strings)
    const selectedStrings = selected.map(v => cleanDisplayName(v).toLowerCase());
    const itemStrings = itemVals.map(v => cleanDisplayName(v).toLowerCase());
    for (const s of selectedStrings) {
        if (itemStrings.includes(s)) return true;
    }

    // Resolve item terms and check universal wildcards
    const itemTerms = itemVals.map(v => resolveTaxonomyTerm(kind, v)).filter(Boolean);
    for (const it of itemTerms) {
        if (universalSlugs.has(it.slug)) return true;
    }
    if (itemStrings.some(s => universalSlugs.has(s) || (kind !== 'types' && s === 'omniversal'))) {
        return true;
    }

    // Check hierarchical match: selected term matches item term or any of item's descendants
    // (or ancestors if includeAncestors is true, excluding top universal roots handled above)
    for (const selVal of selected) {
        const selTerm = resolveTaxonomyTerm(kind, selVal);
        if (!selTerm) continue;
        for (const it of itemTerms) {
            if (it.id === selTerm.id || selTerm.descendants.has(it.id)) {
                return true;
            }
            if (includeAncestors && it.descendants.has(selTerm.id) && !universalSlugs.has(it.slug)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Hierarchy-aware T13 tag filter compatible with CodexLibrarian.matchesFilter() and asset catalogs.
 */
export function matchesT13TagFilter(entityOrTags, filters = {}, options = {}) {
    const f = filters && typeof filters === 'object' ? filters : {};
    const raw = extractRawTags(entityOrTags);

    const genreOk = matchHierarchicalDimension('genres', f.genre ?? f.genres, raw.genres ?? raw.Genres, options);
    if (!genreOk) return false;

    const eraOk = matchHierarchicalDimension('eras', f.era ?? f.eras, raw.eras ?? raw.Eras, options);
    if (!eraOk) return false;

    const scopeOk = matchHierarchicalDimension('scopes', f.scope ?? f.scopes, raw.scopes ?? raw.Scopes, options);
    if (!scopeOk) return false;

    const typeOk = matchHierarchicalDimension('types', f.type ?? f.types, raw.types ?? raw.Types, options);
    if (!typeOk) return false;

    const selFacets = toArray(f.facet ?? f.facets);
    if (!isUnconstrained(selFacets)) {
        const itemFacets = toArray(raw.facets ?? raw.Facets);
        if (!itemFacets.length) return false;
        const normItemFacets = new Set();
        for (const fv of itemFacets) {
            normItemFacets.add(String(fv).trim().toLowerCase());
            const canon = normalizeFacetName(fv);
            if (canon) normItemFacets.add(canon.toLowerCase());
        }
        const matchedFacet = selFacets.some(sf => {
            const rawKey = String(sf).trim().toLowerCase();
            const canon = normalizeFacetName(sf)?.toLowerCase();
            return normItemFacets.has(rawKey) || (canon && normItemFacets.has(canon));
        });
        if (!matchedFacet) return false;
    }

    const selGeo = toArray(f.geometry);
    if (!isUnconstrained(selGeo)) {
        const itemGeo = raw.geometry ?? raw.Geometry;
        if (itemGeo === null || itemGeo === undefined) return false;
        if (!selGeo.some(g => Number(g) === Number(itemGeo))) return false;
    }

    const selData = toArray(f.data);
    if (!isUnconstrained(selData)) {
        const itemData = new Set(toArray(raw.data ?? raw.Data).map(d => String(d).trim().toLowerCase()));
        if (!selData.some(d => itemData.has(String(d).trim().toLowerCase()))) return false;
    }

    return true;
}

function scoreHierarchicalPair(kind, itemSlugs, targetSlugs) {
    if (!itemSlugs.length || !targetSlugs.length) return { score: 0, exact: false, hierarchical: false, universal: false };
    const targetSet = new Set(targetSlugs);
    const universal = UNIVERSAL_ROOT_SLUGS[kind] || new Set();

    // 1. Exact overlap (excluding pure universal unless target also specifies it)
    let nonUniversalExact = false;
    let universalOverlap = false;
    for (const s of itemSlugs) {
        if (targetSet.has(s)) {
            if (universal.has(s)) universalOverlap = true;
            else nonUniversalExact = true;
        }
    }
    if (nonUniversalExact) return { score: 1, exact: true, hierarchical: false, universal: false };

    // 2. Hierarchical ancestor/descendant overlap (excluding pure root wildcards like 'core' or 'timeless')
    for (const iSlug of itemSlugs) {
        if (universal.has(iSlug)) continue;
        const iTerm = resolveTaxonomyTerm(kind, iSlug);
        if (!iTerm) continue;
        for (const tSlug of targetSlugs) {
            if (universal.has(tSlug)) continue;
            const tTerm = resolveTaxonomyTerm(kind, tSlug);
            if (!tTerm) continue;
            if (tTerm.descendants.has(iTerm.id) || iTerm.descendants.has(tTerm.id)) {
                return { score: 0.55, exact: false, hierarchical: true, universal: false };
            }
        }
    }

    // 3. Universal root wildcard ('core' / 'timeless')
    if (universalOverlap || itemSlugs.some(s => universal.has(s)) || targetSlugs.some(s => universal.has(s))) {
        return { score: 0.25, exact: false, hierarchical: false, universal: true };
    }
    return { score: 0, exact: false, hierarchical: false, universal: false };
}

/**
 * Deterministic multi-taxonomy affinity scorer for matching indexed 3D models & audio assets
 * to a T13 Location, Scene, or Plot across Genre, Era, Scope, Facet, Type, Geometry, and Data.
 */
export function scoreT13TagAffinity(itemTagsRaw, targetTagsRaw, options = {}) {
    const item = normalizeT13Tags(itemTagsRaw);
    const target = normalizeT13Tags(targetTagsRaw);

    const scopes = item.scopes;
    if (!options.includeDevelopment && scopes.includes('dev')) {
        return { eligible: false, score: 0, reason: 'scope:dev', breakdown: {} };
    }
    if (!options.includePrivate && scopes.includes('private')) {
        return { eligible: false, score: 0, reason: 'scope:private', breakdown: {} };
    }
    if (!options.includeReferee && scopes.length > 0 && scopes.every(s => s === 'ref')) {
        return { eligible: false, score: 0, reason: 'scope:ref', breakdown: {} };
    }

    const genreRes = scoreHierarchicalPair('genres', item.genres, target.genres);
    const eraRes = scoreHierarchicalPair('eras', item.eras, target.eras);

    // Reject active Genre or Era conflicts when both item and target constrain that taxonomy
    if (item.genres.length > 0 && target.genres.length > 0 && genreRes.score === 0) {
        return { eligible: false, score: 0, reason: 'genre-mismatch', breakdown: {} };
    }
    if (item.eras.length > 0 && target.eras.length > 0 && eraRes.score === 0) {
        return { eligible: false, score: 0, reason: 'era-mismatch', breakdown: {} };
    }

    const genrePts = genreRes.exact ? 4.0 : (genreRes.hierarchical ? 2.2 : (genreRes.universal ? 1.0 : 0));
    const eraPts = eraRes.exact ? 3.0 : (eraRes.hierarchical ? 1.6 : (eraRes.universal ? 0.8 : 0));

    const targetFacetSet = new Set(target.facets.map(f => f.toLowerCase()));
    let facetHits = 0;
    for (const f of item.facets) {
        if (targetFacetSet.has(f.toLowerCase())) facetHits++;
    }
    const facetPts = Number((Math.min(3, facetHits) * 1.8).toFixed(2));

    const targetTypeSet = new Set(target.types);
    const typePts = item.types.some(t => targetTypeSet.has(t)) ? 1.0 : 0;

    const targetDataSet = new Set(target.data);
    let dataHits = 0;
    for (const d of item.data) {
        if (targetDataSet.has(d)) dataHits++;
    }
    const dataPts = Number((Math.min(3, dataHits) * 1.2).toFixed(2));

    const geoPts = (item.geometry && target.geometry && item.geometry === target.geometry) ? 1.5 : 0;

    // Require either non-universal Genre/Era match, Facet/Data match, or universal + another signal
    const hasSpecificMatch = genreRes.exact || genreRes.hierarchical || eraRes.exact || eraRes.hierarchical || facetPts > 0 || dataPts > 0;
    const total = hasSpecificMatch
        ? Number((genrePts + eraPts + facetPts + typePts + dataPts + geoPts).toFixed(2))
        : 0;

    return {
        eligible: total > 0,
        score: total,
        breakdown: {
            genre: genrePts,
            era: eraPts,
            facet: facetPts,
            type: typePts,
            data: dataPts,
            geometry: geoPts
        }
    };
}

export default {
    CANONICAL_FACETS,
    GENRE_TAXONOMY,
    ERA_TAXONOMY,
    SCOPE_TAXONOMY,
    TYPE_TAXONOMY,
    resolveTaxonomyTerm,
    listTaxonomyTerms,
    computeNominativeGeometry,
    normalizeFacetName,
    normalizeT13Tags,
    matchesT13TagFilter,
    scoreT13TagAffinity
};
