/**
 * @module Modules/Systems/T13AtmosphericDrivers
 * @description Workstream D1: Three.js lighting/shader driver, WebAudio stem mixer
 * adapter, animation trigger adapter, and headless-safe Workbench Atmospheric Pack
 * editor state/controller.
 */

import {
    createAtmosphericPack,
    validateAtmosphericPack
} from './T13AtmosphericBridge.js';

export const LIGHTING_PRESETS = Object.freeze({
    daylight: { ambientIntensity: 0.85, directionalIntensity: 1.0, color: '#fff8eb', fogColor: '#dce6f2' },
    dusk: { ambientIntensity: 0.45, directionalIntensity: 0.65, color: '#ff9e6d', fogColor: '#5c4968' },
    night: { ambientIntensity: 0.2, directionalIntensity: 0.3, color: '#7b9acc', fogColor: '#0e1626' },
    overcast: { ambientIntensity: 0.6, directionalIntensity: 0.4, color: '#cfd8dc', fogColor: '#90a4ae' },
    ember: { ambientIntensity: 0.35, directionalIntensity: 0.75, color: '#ff6e40', fogColor: '#2e1612' },
    lea: { ambientIntensity: 0.55, directionalIntensity: 0.7, color: '#a5f3c8', fogColor: '#1b3b2b' }
});

/**
 * Headless-safe Three.js lighting and shader driver.
 */
export class ThreeAtmosphericDriver {
    constructor({ scene = null, ambientLight = null, directionalLight = null, shaderUniforms = null } = {}) {
        this.scene = scene;
        this.ambientLight = ambientLight;
        this.directionalLight = directionalLight;
        this.shaderUniforms = shaderUniforms || {};
        this.lastApplied = null;
    }

    apply(resolvedAtmosphere) {
        const visuals = resolvedAtmosphere?.cue?.visuals || {};
        const presetKey = visuals.lightingPreset || 'daylight';
        const preset = LIGHTING_PRESETS[presetKey] || LIGHTING_PRESETS.daylight;
        const fogDensity = Number.isFinite(visuals.fogDensity) ? visuals.fogDensity : 0.01;
        const shaderMood = visuals.shaderMood || 'neutral';
        const palette = Array.isArray(visuals.palette) ? [...visuals.palette] : [];

        if (this.ambientLight && typeof this.ambientLight === 'object') {
            this.ambientLight.intensity = preset.ambientIntensity;
        }
        if (this.directionalLight && typeof this.directionalLight === 'object') {
            this.directionalLight.intensity = preset.directionalIntensity;
        }
        if (this.scene?.fog && typeof this.scene.fog === 'object') {
            this.scene.fog.density = fogDensity;
        }

        if (this.shaderUniforms && typeof this.shaderUniforms === 'object') {
            this.shaderUniforms.uFogDensity = { value: fogDensity };
            this.shaderUniforms.uShaderMood = { value: shaderMood };
            this.shaderUniforms.uTensionLevel = { value: resolvedAtmosphere?.tensionLevel ?? 1 };
        }

        this.lastApplied = {
            lightingPreset: presetKey,
            preset,
            fogDensity,
            shaderMood,
            palette
        };
        return this.lastApplied;
    }
}

/**
 * Headless-safe WebAudio stem mixer adapter.
 */
export class WebAudioStemMixer {
    constructor({ audioContext = null, onTriggerSfx = null } = {}) {
        this.audioContext = audioContext;
        this.onTriggerSfx = typeof onTriggerSfx === 'function' ? onTriggerSfx : null;
        this.activeMusicStem = null;
        this.activeAmbientLoop = null;
        this.stemGains = new Map();
        this.triggeredSfx = [];
    }

    setStemGain(stemId, gain = 1.0) {
        const clamped = Math.max(0, Math.min(1, Number(gain) || 0));
        this.stemGains.set(stemId, clamped);
        return clamped;
    }

    apply(resolvedAtmosphere) {
        const audio = resolvedAtmosphere?.cue?.audio || {};
        this.activeMusicStem = audio.musicStem ?? null;
        this.activeAmbientLoop = audio.ambientLoop ?? null;

        if (this.activeMusicStem && !this.stemGains.has(this.activeMusicStem)) {
            this.stemGains.set(this.activeMusicStem, 1.0);
        }
        if (this.activeAmbientLoop && !this.stemGains.has(this.activeAmbientLoop)) {
            this.stemGains.set(this.activeAmbientLoop, 0.8);
        }

        const triggers = Array.isArray(audio.sfxTriggers) ? audio.sfxTriggers : [];
        for (const sfx of triggers) {
            this.triggeredSfx.push(sfx);
            if (this.onTriggerSfx) {
                this.onTriggerSfx(sfx, this.audioContext);
            }
        }

        return {
            musicStem: this.activeMusicStem,
            ambientLoop: this.activeAmbientLoop,
            sfxTriggered: [...triggers],
            stemGains: Object.fromEntries(this.stemGains.entries())
        };
    }
}

/**
 * Headless-safe animation trigger adapter.
 */
export class AnimationTriggerAdapter {
    constructor({ onPlayAnimation = null } = {}) {
        this.onPlayAnimation = typeof onPlayAnimation === 'function' ? onPlayAnimation : null;
        this.history = [];
    }

    apply(resolvedAtmosphere) {
        const animations = Array.isArray(resolvedAtmosphere?.cue?.animations)
            ? resolvedAtmosphere.cue.animations
            : [];
        for (const anim of animations) {
            this.history.push(anim);
            if (this.onPlayAnimation) {
                this.onPlayAnimation(anim, resolvedAtmosphere);
            }
        }
        return [...animations];
    }
}

/**
 * Headless-safe Workbench Atmospheric Pack editor state/controller.
 */
export class AtmosphericPackEditorController {
    constructor(initialPack = null) {
        this.pack = createAtmosphericPack(initialPack || {
            id: 'workbench-pack',
            gameId: 'core',
            name: 'Workbench Atmospheric Pack'
        });
        this.dirty = false;
        this.lastValidation = validateAtmosphericPack(this.pack);
    }

    loadPack(rawPack) {
        this.pack = createAtmosphericPack(rawPack);
        this.dirty = false;
        this.lastValidation = validateAtmosphericPack(this.pack);
        return this.lastValidation;
    }

    setCue(section, key, cueData) {
        const validSections = [
            'facetCues',
            'tensionCues',
            'weatherCues',
            'hitchCues',
            'ordealPhaseCues'
        ];
        if (section === 'defaultCue') {
            this.pack = createAtmosphericPack({
                ...this.pack,
                defaultCue: cueData
            });
        } else if (validSections.includes(section)) {
            this.pack = createAtmosphericPack({
                ...this.pack,
                [section]: {
                    ...this.pack[section],
                    [key]: cueData
                }
            });
        } else {
            throw new Error(`Unknown Atmospheric Pack section '${section}'.`);
        }

        this.dirty = true;
        this.lastValidation = validateAtmosphericPack(this.pack);
        return this.lastValidation;
    }

    removeCue(section, key) {
        if (!this.pack[section] || typeof this.pack[section] !== 'object') {
            return false;
        }
        if (!(key in this.pack[section])) {
            return false;
        }
        const nextSection = { ...this.pack[section] };
        delete nextSection[key];
        this.pack = createAtmosphericPack({
            ...this.pack,
            [section]: nextSection
        });
        this.dirty = true;
        this.lastValidation = validateAtmosphericPack(this.pack);
        return true;
    }

    validate() {
        this.lastValidation = validateAtmosphericPack(this.pack);
        return this.lastValidation;
    }

    exportJSON() {
        return JSON.stringify(this.pack, null, 2);
    }
}

export default {
    LIGHTING_PRESETS,
    ThreeAtmosphericDriver,
    WebAudioStemMixer,
    AnimationTriggerAdapter,
    AtmosphericPackEditorController
};
