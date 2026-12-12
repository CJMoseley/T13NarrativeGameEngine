/**
 * @module Modules/Systems/T13AtmosphericBridge
 * @description Declarative game-author bridge for T13 Atmospherics.
 * Maps canonical T13 Facets, 12-level Tension/Pressure/Suspense, Weather, Ordeal
 * phases, and active Hitches to author-prepared per-game audio stems, SFX/foley,
 * 3D models, lighting/shader presets, and animations.
 */

import { getFacetMeta } from '../mechanics/T13TestRules.js';

export const TENSION_LEVEL_NAMES = Object.freeze({
    1: 'Calm',
    2: 'Unease',
    3: 'Alert',
    4: 'Strain',
    5: 'Pressure',
    6: 'Friction',
    7: 'Escalation',
    8: 'Crisis',
    9: 'Suspense',
    10: 'Dread',
    11: 'Threshold',
    12: 'Climax'
});

function normalizeCue(cue = {}) {
    return {
        audio: {
            musicStem: cue.audio?.musicStem ?? null,
            ambientLoop: cue.audio?.ambientLoop ?? null,
            sfxTriggers: Array.isArray(cue.audio?.sfxTriggers) ? [...cue.audio.sfxTriggers] : []
        },
        visuals: {
            lightingPreset: cue.visuals?.lightingPreset ?? null,
            fogDensity: Number.isFinite(cue.visuals?.fogDensity) ? cue.visuals.fogDensity : null,
            shaderMood: cue.visuals?.shaderMood ?? null,
            palette: Array.isArray(cue.visuals?.palette) ? [...cue.visuals.palette] : []
        },
        models: Array.isArray(cue.models) ? [...cue.models] : [],
        animations: Array.isArray(cue.animations) ? [...cue.animations] : [],
        narrativeTags: Array.isArray(cue.narrativeTags) ? [...cue.narrativeTags] : []
    };
}

/**
 * Normalizes an author-prepared per-game Atmospheric Pack.
 */
export function createAtmosphericPack({
    id,
    gameId,
    name,
    version = '1.0.0',
    defaultCue = {},
    facetCues = {},
    tensionCues = {},
    weatherCues = {},
    hitchCues = {},
    ordealPhaseCues = {}
} = {}) {
    const normalizeMap = (obj = {}) => {
        const out = {};
        for (const [k, v] of Object.entries(obj || {})) {
            out[k] = normalizeCue(v);
        }
        return out;
    };

    return {
        id: String(id || `atmos-${gameId || 'core'}`),
        gameId: String(gameId || 'core'),
        name: String(name || 'Atmospheric Pack'),
        version: String(version),
        defaultCue: normalizeCue(defaultCue),
        facetCues: normalizeMap(facetCues),
        tensionCues: normalizeMap(tensionCues),
        weatherCues: normalizeMap(weatherCues),
        hitchCues: normalizeMap(hitchCues),
        ordealPhaseCues: normalizeMap(ordealPhaseCues)
    };
}

/**
 * Validates an Atmospheric Pack against canonical T13 Facet and Tension rules.
 */
export function validateAtmosphericPack(pack) {
    const errors = [];
    const warnings = [];

    if (!pack || typeof pack !== 'object') {
        return { valid: false, errors: ['Atmospheric pack must be an object.'], warnings };
    }
    if (!pack.id) errors.push('Atmospheric pack requires an id.');
    if (!pack.gameId) errors.push('Atmospheric pack requires a gameId.');

    for (const facetName of Object.keys(pack.facetCues || {})) {
        const meta = getFacetMeta(facetName);
        if (!meta) {
            errors.push(`Unknown T13 Facet '${facetName}' in facetCues.`);
        }
    }

    for (const key of Object.keys(pack.tensionCues || {})) {
        const num = Number(key);
        if (Number.isFinite(num) && (num < 1 || num > 12)) {
            errors.push(`Tension level '${key}' must be between 1 and 12.`);
        }
    }

    if (Object.keys(pack.facetCues || {}).length === 0) {
        warnings.push('No facetCues defined; scenes will rely on defaultCue.');
    }

    return { valid: errors.length === 0, errors, warnings };
}

function mergeCueLayer(target, layer) {
    if (!layer) return;
    if (layer.audio?.musicStem) target.audio.musicStem = layer.audio.musicStem;
    if (layer.audio?.ambientLoop) target.audio.ambientLoop = layer.audio.ambientLoop;
    if (Array.isArray(layer.audio?.sfxTriggers)) {
        target.audio.sfxTriggers.push(...layer.audio.sfxTriggers);
    }
    if (layer.visuals?.lightingPreset) target.visuals.lightingPreset = layer.visuals.lightingPreset;
    if (layer.visuals?.fogDensity !== null && layer.visuals?.fogDensity !== undefined) {
        target.visuals.fogDensity = layer.visuals.fogDensity;
    }
    if (layer.visuals?.shaderMood) target.visuals.shaderMood = layer.visuals.shaderMood;
    if (Array.isArray(layer.visuals?.palette) && layer.visuals.palette.length > 0) {
        target.visuals.palette = [...layer.visuals.palette];
    }
    if (Array.isArray(layer.models)) target.models.push(...layer.models);
    if (Array.isArray(layer.animations)) target.animations.push(...layer.animations);
    if (Array.isArray(layer.narrativeTags)) target.narrativeTags.push(...layer.narrativeTags);
}

/**
 * Deterministically resolves the active atmospheric cue payload for a scene/ordeal
 * and reports any missing author-prepared asset slots.
 */
export function resolveAtmosphericState({
    pack,
    facet = null,
    secondaryFacet = null,
    tensionLevel = 1,
    weather = null,
    activeHitches = [],
    ordealPhase = null
} = {}) {
    const clampedTension = Math.max(1, Math.min(12, Math.trunc(Number(tensionLevel) || 1)));
    const resolved = normalizeCue(pack?.defaultCue || {});
    const appliedLayers = ['default'];

    if (facet && pack?.facetCues?.[facet]) {
        mergeCueLayer(resolved, pack.facetCues[facet]);
        appliedLayers.push(`facet:${facet}`);
    }
    if (secondaryFacet && pack?.facetCues?.[secondaryFacet]) {
        mergeCueLayer(resolved, pack.facetCues[secondaryFacet]);
        appliedLayers.push(`secondaryFacet:${secondaryFacet}`);
    }
    if (weather && pack?.weatherCues?.[weather]) {
        mergeCueLayer(resolved, pack.weatherCues[weather]);
        appliedLayers.push(`weather:${weather}`);
    }
    if (ordealPhase && pack?.ordealPhaseCues?.[ordealPhase]) {
        mergeCueLayer(resolved, pack.ordealPhaseCues[ordealPhase]);
        appliedLayers.push(`ordealPhase:${ordealPhase}`);
    }
    const tensionTier = clampedTension >= 9 ? 'Suspense' : (clampedTension >= 5 ? 'Pressure' : 'Tension');
    if (pack?.tensionCues?.[tensionTier]) {
        mergeCueLayer(resolved, pack.tensionCues[tensionTier]);
        appliedLayers.push(`tensionTier:${tensionTier}`);
    }
    if (pack?.tensionCues?.[String(clampedTension)]) {
        mergeCueLayer(resolved, pack.tensionCues[String(clampedTension)]);
        appliedLayers.push(`tensionLevel:${clampedTension}`);
    }
    for (const h of Array.isArray(activeHitches) ? activeHitches : []) {
        const hKey = typeof h === 'string' ? h : h?.name;
        if (hKey && pack?.hitchCues?.[hKey]) {
            mergeCueLayer(resolved, pack.hitchCues[hKey]);
            appliedLayers.push(`hitch:${hKey}`);
        }
    }

    const missingAssets = [];
    if (!resolved.audio.musicStem) missingAssets.push('audio.musicStem');
    if (!resolved.audio.ambientLoop) missingAssets.push('audio.ambientLoop');
    if (!resolved.visuals.lightingPreset) missingAssets.push('visuals.lightingPreset');

    return {
        tensionLevel: clampedTension,
        tensionName: TENSION_LEVEL_NAMES[clampedTension],
        tensionTier,
        appliedLayers,
        missingAssets,
        cue: resolved
    };
}

export default {
    TENSION_LEVEL_NAMES,
    createAtmosphericPack,
    validateAtmosphericPack,
    resolveAtmosphericState
};
