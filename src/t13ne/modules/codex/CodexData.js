/**
 * @module Modules/Codex/CodexData
 * @description Single centralized synchronous registry for all canonical T13 Codex data
 * (`src/t13ne/data/`): the 24 Facets (including Attack, Attack_Text, Incarna, Adjectives),
 * Geometry tables, Tagging taxonomies, Sway tables, Material/Alchemy tables, and Ordeal Cards.
 *
 * Consumers (T13TestRules, AvatarFacetBody, T13GeometryRuntime, T13TagTaxonomy, SwayCosting,
 * MaterialCatalog, T13HistoricalPlots, WormholeWeaponsCatalog) import from here or via
 * `CodexLoader.data` rather than duplicating direct imports across the engine.
 */

import awe from '../../data/facets/awe.js';
import burden from '../../data/facets/burden.js';
import craft from '../../data/facets/craft.js';
import dominion from '../../data/facets/dominion.js';
import enigma from '../../data/facets/enigma.js';
import fury from '../../data/facets/fury.js';
import gossamer from '../../data/facets/gossamer.js';
import heresy from '../../data/facets/heresy.js';
import inertia from '../../data/facets/inertia.js';
import jeer from '../../data/facets/jeer.js';
import key from '../../data/facets/key.js';
import liberty from '../../data/facets/liberty.js';
import miasma from '../../data/facets/miasma.js';
import nature from '../../data/facets/nature.js';
import orthodox from '../../data/facets/orthodox.js';
import phoenix from '../../data/facets/phoenix.js';
import quiet from '../../data/facets/quiet.js';
import rook from '../../data/facets/rook.js';
import sin from '../../data/facets/sin.js';
import trial from '../../data/facets/trial.js';
import virtue from '../../data/facets/virtue.js';
import wyrd from '../../data/facets/wyrd.js';
import yonder from '../../data/facets/yonder.js';
import zeal from '../../data/facets/zeal.js';

import rawGeometries from '../../data/json/geometry/geometries.json' with { type: 'json' };
import rawTonalModes from '../../data/json/geometry/tonalModes.json' with { type: 'json' };
import rawIntervalRatios from '../../data/json/geometry/interval_ratios.json' with { type: 'json' };
import rawKeys from '../../data/json/geometry/keys.json' with { type: 'json' };
import rawNumberTypes from '../../data/json/geometry/numberTypes.json' with { type: 'json' };

import genresData from '../../data/tagging/genres.json' with { type: 'json' };
import erasData from '../../data/tagging/eras.json' with { type: 'json' };
import scopesData from '../../data/tagging/scopes.json' with { type: 'json' };
import typesData from '../../data/tagging/types.json' with { type: 'json' };

import swayData from '../../data/json/sway/sway.json' with { type: 'json' };
import technologyData from '../../data/json/sway/sway_technology.json' with { type: 'json' };
import magicData from '../../data/json/sway/sway_magic.json' with { type: 'json' };
import activityData from '../../data/json/sway/sway_activity.json' with { type: 'json' };
import plotSwayData from '../../data/json/sway/sway_plots.json' with { type: 'json' };
import eraGenreTechniquesData from '../../data/procgen/era-genre-techniques.json' with { type: 'json' };
import alchemyData from '../../data/json/other/alchemy.json' with { type: 'json' };
import cardsData from '../../data/cards/cards.json' with { type: 'json' };

export const FACETS = Object.freeze([
    awe, burden, craft, dominion, enigma, fury, gossamer, heresy,
    inertia, jeer, key, liberty, miasma, nature, orthodox, phoenix,
    quiet, rook, sin, trial, virtue, wyrd, yonder, zeal
]);

export const FACETS_BY_INDEX = Object.freeze(
    Object.fromEntries(FACETS.map(facet => [facet.FacetIndex, facet]))
);

export const FACETS_BY_NAME = Object.freeze(
    Object.fromEntries(FACETS.map(facet => [String(facet.FacetName).toLowerCase(), facet]))
);

/**
 * Looks up a canonical Facet record by numeric index, numeric string, or Facet name (case-insensitive).
 * @param {number|string|null|undefined} identifier
 * @returns {object|null}
 */
export function getFacetRecord(identifier) {
    if (identifier == null) return null;
    if (typeof identifier === 'number' && Number.isInteger(identifier)) {
        return FACETS_BY_INDEX[identifier] ?? null;
    }
    const raw = String(identifier).trim();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) {
        return FACETS_BY_INDEX[Number.parseInt(raw, 10)] ?? null;
    }
    return FACETS_BY_NAME[raw.toLowerCase()] ?? null;
}

/**
 * Returns the canonical Attack name and text for a Facet from its Codex record.
 * @param {number|string} facetIdentifier
 * @returns {{facet: string, attack: string, attackText: string}|null}
 */
export function getFacetAttack(facetIdentifier) {
    const rec = getFacetRecord(facetIdentifier);
    if (!rec) return null;
    return {
        facet: rec.FacetName,
        attack: rec.Attack || null,
        attackText: rec.Attack_Text || ''
    };
}

export const GEOMETRY_CODEX = Object.freeze({
    geometries: rawGeometries,
    tonalModes: rawTonalModes,
    intervalRatios: rawIntervalRatios,
    keys: rawKeys,
    numberTypes: rawNumberTypes
});

export const TAGGING_CODEX = Object.freeze({
    genres: genresData,
    eras: erasData,
    scopes: scopesData,
    types: typesData
});

export const SWAY_CODEX = Object.freeze({
    sway: swayData,
    technology: technologyData,
    magic: magicData,
    activity: activityData,
    plots: plotSwayData
});

export const ERA_GENRE_TECHNIQUES_DATA = eraGenreTechniquesData;
export const ALCHEMY_DATA = alchemyData;
export const CARDS_DATA = cardsData;

export const CodexData = Object.freeze({
    FACETS,
    FACETS_BY_INDEX,
    FACETS_BY_NAME,
    getFacetRecord,
    getFacetAttack,
    geometry: GEOMETRY_CODEX,
    tagging: TAGGING_CODEX,
    sway: SWAY_CODEX,
    eraGenreTechniques: ERA_GENRE_TECHNIQUES_DATA,
    alchemy: ALCHEMY_DATA,
    cards: CARDS_DATA
});

export default CodexData;
