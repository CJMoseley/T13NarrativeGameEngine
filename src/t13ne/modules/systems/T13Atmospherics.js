/**
 * @module Modules/Systems/T13Atmospherics
 * @description Environmental mood, sensory layering, mechanical tone shifts,
 * and author-prepared media pack management layered onto T13AtmosphericBridge.
 */

import {
    TENSION_LEVEL_NAMES,
    createAtmosphericPack,
    validateAtmosphericPack,
    resolveAtmosphericState
} from './T13AtmosphericBridge.js';

export const SENSORY_CHANNELS = Object.freeze([
    'audio',
    'visuals',
    'tactile',
    'olfactory',
    'models',
    'animations',
    'narrativeTags'
]);

export const MECHANICAL_TONE_SHIFTS = Object.freeze({
    Tension: {
        tier: 'Tension',
        pacing: 'measured',
        stressMultiplier: 1.0,
        initiativeBias: 0,
        description: 'Baseline alertness and rising narrative stakes.'
    },
    Pressure: {
        tier: 'Pressure',
        pacing: 'urgent',
        stressMultiplier: 1.25,
        initiativeBias: 1,
        description: 'Active friction and escalating resource or time constraints.'
    },
    Suspense: {
        tier: 'Suspense',
        pacing: 'climactic',
        stressMultiplier: 1.5,
        initiativeBias: 2,
        description: 'High dread, threshold tension, and imminent climax.'
    }
});

/**
 * Returns the mechanical tone shift metadata for a given 1-12 tension level.
 */
export function getToneShiftForTension(tensionLevel = 1) {
    const clamped = Math.max(1, Math.min(12, Math.trunc(Number(tensionLevel) || 1)));
    const tier = clamped >= 9 ? 'Suspense' : (clamped >= 5 ? 'Pressure' : 'Tension');
    return {
        tensionLevel: clamped,
        tensionName: TENSION_LEVEL_NAMES[clamped],
        ...MECHANICAL_TONE_SHIFTS[tier]
    };
}

/**
 * Normalizes a sensory/mood overlay layer.
 */
export function createMoodLayer({
    id,
    name = 'Mood Layer',
    priority = 0,
    audio = {},
    visuals = {},
    sensory = {},
    models = [],
    animations = [],
    narrativeTags = [],
    toneOverride = null
} = {}) {
    if (!id) {
        throw new Error('Mood layer requires an id.');
    }
    return {
        id: String(id),
        name: String(name),
        priority: Number.isFinite(priority) ? priority : 0,
        audio: {
            musicStem: audio?.musicStem ?? null,
            ambientLoop: audio?.ambientLoop ?? null,
            sfxTriggers: Array.isArray(audio?.sfxTriggers) ? [...audio.sfxTriggers] : []
        },
        visuals: {
            lightingPreset: visuals?.lightingPreset ?? null,
            fogDensity: Number.isFinite(visuals?.fogDensity) ? visuals.fogDensity : null,
            shaderMood: visuals?.shaderMood ?? null,
            palette: Array.isArray(visuals?.palette) ? [...visuals.palette] : []
        },
        sensory: {
            tactile: Array.isArray(sensory?.tactile) ? [...sensory.tactile] : [],
            olfactory: Array.isArray(sensory?.olfactory) ? [...sensory.olfactory] : []
        },
        models: Array.isArray(models) ? [...models] : [],
        animations: Array.isArray(animations) ? [...animations] : [],
        narrativeTags: Array.isArray(narrativeTags) ? [...narrativeTags] : [],
        toneOverride: toneOverride ?? null
    };
}

/**
 * Manages author-prepared Atmospheric Packs, environmental mood layers,
 * sensory channels, and mechanical tone shifts.
 */
export class T13Atmospherics {
    constructor({ packs = [], activePackId = null } = {}) {
        this.packs = new Map();
        this.activePackId = null;
        this.moodLayers = [];

        for (const pack of packs) {
            this.registerPack(pack);
        }
        if (activePackId && this.packs.has(activePackId)) {
            this.activePackId = activePackId;
        }
    }

    registerPack(rawPack) {
        const pack = createAtmosphericPack(rawPack);
        const validation = validateAtmosphericPack(pack);
        if (!validation.valid) {
            throw new Error(`Invalid Atmospheric Pack '${pack.id}': ${validation.errors.join('; ')}`);
        }
        this.packs.set(pack.id, pack);
        if (!this.activePackId) {
            this.activePackId = pack.id;
        }
        return { pack, validation };
    }

    getPack(id) {
        return this.packs.get(id) ?? null;
    }

    listPacks() {
        return Array.from(this.packs.values());
    }

    setActivePack(id) {
        if (!this.packs.has(id)) {
            throw new Error(`Atmospheric Pack '${id}' is not registered.`);
        }
        this.activePackId = id;
        return this.packs.get(id);
    }

    pushMoodLayer(layerInput) {
        const layer = createMoodLayer(layerInput);
        this.moodLayers = this.moodLayers.filter((l) => l.id !== layer.id);
        this.moodLayers.push(layer);
        this.moodLayers.sort((a, b) => a.priority - b.priority);
        return layer;
    }

    popMoodLayer(id) {
        const before = this.moodLayers.length;
        this.moodLayers = this.moodLayers.filter((l) => l.id !== id);
        return this.moodLayers.length < before;
    }

    clearMoodLayers() {
        this.moodLayers = [];
    }

    resolveSceneAtmosphere({
        packId = null,
        facet = null,
        secondaryFacet = null,
        tensionLevel = 1,
        weather = null,
        activeHitches = [],
        ordealPhase = null
    } = {}) {
        const targetPack = packId ? this.getPack(packId) : this.getPack(this.activePackId);
        const base = resolveAtmosphericState({
            pack: targetPack || undefined,
            facet,
            secondaryFacet,
            tensionLevel,
            weather,
            activeHitches,
            ordealPhase
        });

        const sensory = {
            tactile: [],
            olfactory: []
        };

        const appliedLayers = [...base.appliedLayers];
        let toneShift = getToneShiftForTension(base.tensionLevel);

        for (const layer of this.moodLayers) {
            if (layer.audio.musicStem) base.cue.audio.musicStem = layer.audio.musicStem;
            if (layer.audio.ambientLoop) base.cue.audio.ambientLoop = layer.audio.ambientLoop;
            if (layer.audio.sfxTriggers.length > 0) {
                base.cue.audio.sfxTriggers.push(...layer.audio.sfxTriggers);
            }
            if (layer.visuals.lightingPreset) base.cue.visuals.lightingPreset = layer.visuals.lightingPreset;
            if (layer.visuals.fogDensity !== null) base.cue.visuals.fogDensity = layer.visuals.fogDensity;
            if (layer.visuals.shaderMood) base.cue.visuals.shaderMood = layer.visuals.shaderMood;
            if (layer.visuals.palette.length > 0) {
                base.cue.visuals.palette = [...layer.visuals.palette];
            }
            if (layer.models.length > 0) base.cue.models.push(...layer.models);
            if (layer.animations.length > 0) base.cue.animations.push(...layer.animations);
            if (layer.narrativeTags.length > 0) base.cue.narrativeTags.push(...layer.narrativeTags);
            if (layer.sensory.tactile.length > 0) sensory.tactile.push(...layer.sensory.tactile);
            if (layer.sensory.olfactory.length > 0) sensory.olfactory.push(...layer.sensory.olfactory);
            if (layer.toneOverride) {
                toneShift = { ...toneShift, ...layer.toneOverride };
            }
            appliedLayers.push(`mood:${layer.id}`);
        }

        return {
            packId: targetPack?.id ?? null,
            ...base,
            appliedLayers,
            sensory,
            toneShift
        };
    }
}

export default {
    SENSORY_CHANNELS,
    MECHANICAL_TONE_SHIFTS,
    getToneShiftForTension,
    createMoodLayer,
    T13Atmospherics
};
