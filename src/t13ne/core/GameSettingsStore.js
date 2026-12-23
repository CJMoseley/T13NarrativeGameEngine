/**
 * @module Core/GameSettingsStore
 * @description Persistent settings store synchronizing Camera (1st/3rd person, FOV, invert Y),
 * Performance Governor (60/30/15 FPS budgets, diegetic degradation, pixel ratio cap), Audio/VOIP
 * levels & accessibility bypass, full remappable Control bindings, per-Story Module toggles, and
 * T13 Engine rule overrides across ViewManager, Controls, YarnTellerRegistry, and scenes.
 */

import { EventBus } from './EventBus.js';
import { Controls, normalizeBindingCode } from './Controls.js';
import { DEFAULT_RENDER_ENGINE_SETTINGS } from '../rendering/RenderEngineSettings.js';

export const DEFAULT_GAME_SETTINGS = Object.freeze({
    camera: Object.freeze({
        perspective: 'third_person',
        baseFov: 95,
        fovPercent: 100,
        speciesLinkedFov: true,
        accelFovScale: 1.0,
        invertY: false,
        headBob: true
    }),
    performance: Object.freeze({
        targetFps: 60,
        baseOpsLimitFps: 30,
        survivalFloorFps: 15,
        diegeticDegradation: true,
        maxPixelRatio: 2.0
    }),
    audio: Object.freeze({
        masterVolume: 0.75,
        musicVolume: 0.8,
        sfxVolume: 1.0,
        dialogueVolume: 1.0,
        voipVolume: 1.0,
        voipAccessibilityBypass: false
    }),
    controls: Object.freeze({
        rotateSpeed: 2.0,
        zoomSpeed: 1.2,
        panSpeed: 0.8,
        mouseSensitivity: 1.0,
        gamepadDeadzone: 0.15,
        invertX: false,
        invertY: false,
        togglePerspectiveKey: 'KeyV',
        pauseKey: 'Escape',
        commsKey: 'KeyC',
        bindings: Object.freeze({})
    }),
    modules: Object.freeze({}),
    t13Rules: Object.freeze({}),
    profile: Object.freeze({
        pilotName: '',
        preferReducedDual: false,
        speciesId: 'SPECIES_HUMANS',
        skinToneId: 'terran_medium',
        homePlanetId: null
    }),
    galaxy: Object.freeze({
        mode: 'canonical',
        seed: 'wormhole-galaxy'
    }),
    graphics: Object.freeze({
        shaderMode: 'cel_cartoon',
        panoramicMode: 'multi_eye',
        renderScale: 1.0,
        upscaleFilter: 'smooth',
        dynamicResolution: true,
        subViewportScale: 0.5,
        audioOnlyHarmonics: true
    }),
    renderEngine: DEFAULT_RENDER_ENGINE_SETTINGS
});

function cloneDefaults() {
    return {
        camera: { ...DEFAULT_GAME_SETTINGS.camera },
        performance: { ...DEFAULT_GAME_SETTINGS.performance },
        audio: { ...DEFAULT_GAME_SETTINGS.audio },
        controls: {
            ...DEFAULT_GAME_SETTINGS.controls,
            bindings: {}
        },
        modules: {},
        t13Rules: {},
        profile: { ...DEFAULT_GAME_SETTINGS.profile },
        galaxy: { ...DEFAULT_GAME_SETTINGS.galaxy },
        graphics: { ...DEFAULT_GAME_SETTINGS.graphics },
        renderEngine: structuredClone(DEFAULT_RENDER_ENGINE_SETTINGS)
    };
}

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

function cloneBindingsMap(bindings = {}) {
    const out = {};
    if (!bindings || typeof bindings !== 'object') return out;
    for (const [actionId, slotMap] of Object.entries(bindings)) {
        if (!slotMap || typeof slotMap !== 'object') continue;
        out[actionId] = {};
        if (slotMap.primary !== undefined) out[actionId].primary = slotMap.primary === null ? null : normalizeBindingCode(slotMap.primary);
        if (slotMap.secondary !== undefined) out[actionId].secondary = slotMap.secondary === null ? null : normalizeBindingCode(slotMap.secondary);
        if (slotMap.gamepad !== undefined) out[actionId].gamepad = slotMap.gamepad === null ? null : normalizeBindingCode(slotMap.gamepad);
    }
    return out;
}

function cloneNestedPlainObject(obj = {}) {
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            out[k] = { ...v };
        } else {
            out[k] = v;
        }
    }
    return out;
}

export class GameSettingsStore {
    constructor({
        storage = null,
        storageKey = 'T13NE_GAME_SETTINGS_V1',
        initialSettings = null
    } = {}) {
        this.storageKey = storageKey;
        this._memoryStorage = new Map();
        this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
        this.settings = cloneDefaults();
        this.load(this.storage);
        if (initialSettings) {
            this.updateSettings(initialSettings, { persist: false, emit: false });
        }
    }

    _readRaw(storage = this.storage) {
        if (storage && typeof storage.getItem === 'function') {
            return storage.getItem(this.storageKey);
        }
        return this._memoryStorage.get(this.storageKey) || null;
    }

    _writeRaw(json, storage = this.storage) {
        if (storage && typeof storage.setItem === 'function') {
            storage.setItem(this.storageKey, json);
            return;
        }
        this._memoryStorage.set(this.storageKey, json);
    }

    getSettings() {
        return {
            camera: { ...this.settings.camera },
            performance: { ...this.settings.performance },
            audio: { ...this.settings.audio },
            controls: {
                ...this.settings.controls,
                bindings: cloneBindingsMap(this.settings.controls.bindings)
            },
            modules: cloneNestedPlainObject(this.settings.modules),
            t13Rules: { ...this.settings.t13Rules },
            profile: { ...this.settings.profile },
            galaxy: { ...this.settings.galaxy },
            graphics: { ...this.settings.graphics },
            renderEngine: structuredClone(this.settings.renderEngine || DEFAULT_RENDER_ENGINE_SETTINGS)
        };
    }

    _syncSpecialBindingKeys() {
        const b = this.settings.controls.bindings || {};
        if (b.TOGGLE_PERSPECTIVE?.primary) {
            this.settings.controls.togglePerspectiveKey = b.TOGGLE_PERSPECTIVE.primary;
        } else {
            this.settings.controls.togglePerspectiveKey = DEFAULT_GAME_SETTINGS.controls.togglePerspectiveKey;
        }
        if (b.PAUSE_MENU?.primary) {
            this.settings.controls.pauseKey = b.PAUSE_MENU.primary;
        } else {
            this.settings.controls.pauseKey = DEFAULT_GAME_SETTINGS.controls.pauseKey;
        }
        if (b.TOGGLE_COMMS?.primary) {
            this.settings.controls.commsKey = b.TOGGLE_COMMS.primary;
        } else {
            this.settings.controls.commsKey = DEFAULT_GAME_SETTINGS.controls.commsKey;
        }
    }

    updateSettings(partial = {}, { persist = true, emit = true } = {}) {
        if (!partial || typeof partial !== 'object') return this.getSettings();

        if (partial.renderEngine && typeof partial.renderEngine === 'object') {
            this.settings.renderEngine = {
                author: { ...(this.settings.renderEngine?.author || {}), ...(partial.renderEngine.author || {}) },
                client: { ...(this.settings.renderEngine?.client || {}), ...(partial.renderEngine.client || {}) }
            };
        }

        if (partial.camera && typeof partial.camera === 'object') {
            const c = partial.camera;
            if (c.perspective === 'first_person' || c.perspective === 'third_person') {
                this.settings.camera.perspective = c.perspective;
            }
            if (Number.isFinite(Number(c.baseFov))) {
                this.settings.camera.baseFov = clamp(Number(c.baseFov), 70, 120);
            }
            if (Number.isFinite(Number(c.fovPercent))) {
                this.settings.camera.fovPercent = clamp(Math.round(Number(c.fovPercent)), 70, 150);
            }
            if (c.speciesLinkedFov !== undefined) {
                this.settings.camera.speciesLinkedFov = Boolean(c.speciesLinkedFov);
            }
            if (Number.isFinite(Number(c.accelFovScale))) {
                this.settings.camera.accelFovScale = clamp(Number(c.accelFovScale), -1.0, 2.0);
            }
            if (c.invertY !== undefined) {
                this.settings.camera.invertY = Boolean(c.invertY);
                this.settings.controls.invertY = Boolean(c.invertY);
            }
            if (c.headBob !== undefined) this.settings.camera.headBob = Boolean(c.headBob);
        }

        if (partial.performance && typeof partial.performance === 'object') {
            const p = partial.performance;
            if (Number.isFinite(Number(p.targetFps))) {
                this.settings.performance.targetFps = clamp(Math.round(Number(p.targetFps)), 15, 240);
            }
            if (Number.isFinite(Number(p.baseOpsLimitFps))) {
                this.settings.performance.baseOpsLimitFps = clamp(Math.round(Number(p.baseOpsLimitFps)), 15, 60);
            }
            if (Number.isFinite(Number(p.survivalFloorFps))) {
                this.settings.performance.survivalFloorFps = clamp(Math.round(Number(p.survivalFloorFps)), 5, 30);
            }
            if (p.diegeticDegradation !== undefined) {
                this.settings.performance.diegeticDegradation = Boolean(p.diegeticDegradation);
            }
            if (Number.isFinite(Number(p.maxPixelRatio))) {
                this.settings.performance.maxPixelRatio = clamp(Number(p.maxPixelRatio), 0.5, 3.0);
            }
        }

        if (partial.audio && typeof partial.audio === 'object') {
            const a = partial.audio;
            for (const k of ['masterVolume', 'musicVolume', 'sfxVolume', 'dialogueVolume', 'voipVolume']) {
                if (Number.isFinite(Number(a[k]))) {
                    this.settings.audio[k] = clamp(Number(a[k]), 0, 1);
                }
            }
            if (a.voipAccessibilityBypass !== undefined) {
                this.settings.audio.voipAccessibilityBypass = Boolean(a.voipAccessibilityBypass);
            }
        }

        if (partial.controls && typeof partial.controls === 'object') {
            const ctrl = partial.controls;
            for (const k of ['rotateSpeed', 'zoomSpeed', 'panSpeed']) {
                if (Number.isFinite(Number(ctrl[k]))) {
                    this.settings.controls[k] = clamp(Number(ctrl[k]), 0.1, 10);
                }
            }
            if (Number.isFinite(Number(ctrl.mouseSensitivity))) {
                this.settings.controls.mouseSensitivity = clamp(Number(ctrl.mouseSensitivity), 0.1, 5.0);
            }
            if (Number.isFinite(Number(ctrl.gamepadDeadzone))) {
                this.settings.controls.gamepadDeadzone = clamp(Number(ctrl.gamepadDeadzone), 0.02, 0.6);
            }
            if (ctrl.invertX !== undefined) this.settings.controls.invertX = Boolean(ctrl.invertX);
            if (ctrl.invertY !== undefined) {
                this.settings.controls.invertY = Boolean(ctrl.invertY);
                this.settings.camera.invertY = Boolean(ctrl.invertY);
            }

            if (ctrl.bindings && typeof ctrl.bindings === 'object') {
                if (ctrl.replaceBindings) {
                    this.settings.controls.bindings = cloneBindingsMap(ctrl.bindings);
                } else {
                    const merged = cloneBindingsMap(this.settings.controls.bindings);
                    const patch = cloneBindingsMap(ctrl.bindings);
                    for (const [id, slotPatch] of Object.entries(patch)) {
                        merged[id] = { ...(merged[id] || {}), ...slotPatch };
                    }
                    this.settings.controls.bindings = merged;
                }
            }

            const keyToAction = {
                togglePerspectiveKey: 'TOGGLE_PERSPECTIVE',
                pauseKey: 'PAUSE_MENU',
                commsKey: 'TOGGLE_COMMS'
            };
            for (const [k, actionId] of Object.entries(keyToAction)) {
                if (typeof ctrl[k] === 'string' && ctrl[k].trim()) {
                    const norm = normalizeBindingCode(ctrl[k].trim());
                    this.settings.controls[k] = norm;
                    this.settings.controls.bindings[actionId] = {
                        ...(this.settings.controls.bindings[actionId] || {}),
                        primary: norm
                    };
                }
            }
            this._syncSpecialBindingKeys();
        }

        if (partial.modules && typeof partial.modules === 'object') {
            for (const [modId, modPatch] of Object.entries(partial.modules)) {
                if (!modPatch || typeof modPatch !== 'object') continue;
                this.settings.modules[modId] = {
                    ...(this.settings.modules[modId] || {}),
                    ...modPatch
                };
            }
        }

        if (partial.t13Rules && typeof partial.t13Rules === 'object') {
            for (const [ruleKey, val] of Object.entries(partial.t13Rules)) {
                if (typeof val === 'boolean' || ruleKey === 'preset' || ruleKey === 'afterlifeType') {
                    this.settings.t13Rules[ruleKey] = val;
                }
            }
        }

        if (partial.profile && typeof partial.profile === 'object') {
            if (typeof partial.profile.pilotName === 'string') {
                this.settings.profile.pilotName = partial.profile.pilotName.trim().slice(0, 64);
            }
            if (partial.profile.preferReducedDual !== undefined) {
                this.settings.profile.preferReducedDual = Boolean(partial.profile.preferReducedDual);
            }
            if (typeof partial.profile.speciesId === 'string' && partial.profile.speciesId.trim()) {
                this.settings.profile.speciesId = partial.profile.speciesId.trim().slice(0, 64);
            }
            if (typeof partial.profile.skinToneId === 'string' && partial.profile.skinToneId.trim()) {
                this.settings.profile.skinToneId = partial.profile.skinToneId.trim().slice(0, 64);
            }
            if (partial.profile.homePlanetId !== undefined) {
                this.settings.profile.homePlanetId = partial.profile.homePlanetId ? String(partial.profile.homePlanetId).trim().slice(0, 64) : null;
            }
        }

        if (partial.galaxy && typeof partial.galaxy === 'object') {
            const g = partial.galaxy;
            if (g.mode === 'canonical' || g.mode === 'custom') {
                this.settings.galaxy.mode = g.mode;
            }
            if (typeof g.seed === 'string') {
                const trimmed = g.seed.trim().slice(0, 64);
                if (trimmed) {
                    this.settings.galaxy.seed = trimmed;
                    if (!g.mode) {
                        this.settings.galaxy.mode = trimmed === 'wormhole-galaxy' ? 'canonical' : 'custom';
                    }
                }
            }
            if (this.settings.galaxy.mode === 'canonical') {
                this.settings.galaxy.seed = 'wormhole-galaxy';
            }
        }

        if (partial.graphics && typeof partial.graphics === 'object') {
            const gfx = partial.graphics;
            const validShaders = new Set(['cel_cartoon', 'synthwave_glow', 'reflective_scifi', 'flat_retro', 'wireframe_sim']);
            if (typeof gfx.shaderMode === 'string' && validShaders.has(gfx.shaderMode)) {
                this.settings.graphics.shaderMode = gfx.shaderMode;
            }
            if (gfx.panoramicMode === 'multi_eye' || gfx.panoramicMode === 'cylindrical_360') {
                this.settings.graphics.panoramicMode = gfx.panoramicMode;
            }
            if (Number.isFinite(Number(gfx.renderScale))) {
                this.settings.graphics.renderScale = clamp(Number(gfx.renderScale), 0.25, 1.0);
            }
            if (gfx.upscaleFilter === 'smooth' || gfx.upscaleFilter === 'pixelated') {
                this.settings.graphics.upscaleFilter = gfx.upscaleFilter;
            }
            if (gfx.dynamicResolution !== undefined) {
                this.settings.graphics.dynamicResolution = Boolean(gfx.dynamicResolution);
            }
            if (Number.isFinite(Number(gfx.subViewportScale))) {
                this.settings.graphics.subViewportScale = clamp(Number(gfx.subViewportScale), 0.2, 1.0);
            }
            if (gfx.audioOnlyHarmonics !== undefined) {
                this.settings.graphics.audioOnlyHarmonics = Boolean(gfx.audioOnlyHarmonics);
            }
        }

        if (persist) this.save(this.storage);
        const snap = this.getSettings();
        if (emit) EventBus.emit('settings:updated', snap);
        return snap;
    }

    setPilotProfile({ pilotName, preferReducedDual } = {}) {
        return this.updateSettings({
            profile: {
                ...(pilotName !== undefined ? { pilotName } : {}),
                ...(preferReducedDual !== undefined ? { preferReducedDual } : {})
            }
        });
    }

    setGalaxySeed({ mode = null, seed = 'wormhole-galaxy' } = {}) {
        const cleanSeed = String(seed || 'wormhole-galaxy').trim() || 'wormhole-galaxy';
        const resolvedMode = mode || (cleanSeed === 'wormhole-galaxy' ? 'canonical' : 'custom');
        return this.updateSettings({
            galaxy: {
                mode: resolvedMode,
                seed: resolvedMode === 'canonical' ? 'wormhole-galaxy' : cleanSeed
            }
        });
    }

    randomizeGalaxySeed(rng = Math.random) {
        const num = Math.floor((rng() * 0xFFFFFF)) >>> 0;
        const seed = `sector-${num.toString(36).padStart(5, '0')}`;
        return this.setGalaxySeed({ mode: 'custom', seed });
    }

    resetControlBindings({ persist = true, emit = true } = {}) {
        this.settings.controls.bindings = {};
        this._syncSpecialBindingKeys();
        if (persist) this.save(this.storage);
        const snap = this.getSettings();
        if (emit) EventBus.emit('settings:updated', snap);
        return snap;
    }

    resetDefaults({ persist = true, emit = true } = {}) {
        this.settings = cloneDefaults();
        if (persist) this.save(this.storage);
        const snap = this.getSettings();
        if (emit) EventBus.emit('settings:updated', snap);
        return snap;
    }

    save(storage = this.storage) {
        try {
            const json = JSON.stringify(this.settings);
            this._writeRaw(json, storage);
            return true;
        } catch {
            return false;
        }
    }

    load(storage = this.storage) {
        try {
            const raw = this._readRaw(storage);
            if (!raw) return false;
            const parsed = JSON.parse(raw);
            this.updateSettings(parsed, { persist: false, emit: false });
            return true;
        } catch {
            return false;
        }
    }

    applyToSystems({
        cameraController = null,
        performanceGovernor = null,
        voipManager = null,
        controlsManager = Controls,
        yarnTellerRegistry = null,
        t13RuleSettingsTarget = null,
        viewManager = null,
        t13ne = null
    } = {}) {
        const s = this.settings;

        if (cameraController) {
            cameraController.setPerspective?.(s.camera.perspective);
            cameraController.baseFov = s.camera.baseFov;
            cameraController.setFovPercent?.(s.camera.fovPercent ?? 100);
            cameraController.setSpeciesLinkedFov?.(s.camera.speciesLinkedFov !== false);
            cameraController.setAccelFovScale?.(s.camera.accelFovScale ?? 1.0);
        }

        if (performanceGovernor) {
            performanceGovernor.targetFps = s.performance.targetFps;
            performanceGovernor.baseOpsLimitFps = s.performance.baseOpsLimitFps;
            performanceGovernor.survivalFloorFps = s.performance.survivalFloorFps;
            performanceGovernor.setTargetFpsOverride?.(s.performance.targetFps);
        }

        if (voipManager?.setAccessibilityBypass) {
            voipManager.setAccessibilityBypass(Boolean(s.audio.voipAccessibilityBypass));
        }

        if (controlsManager) {
            controlsManager.applyBindingOverrides?.(s.controls.bindings);
            controlsManager.setOptions?.({
                gamepadDeadzone: s.controls.gamepadDeadzone,
                mouseSensitivity: s.controls.mouseSensitivity,
                invertX: s.controls.invertX,
                invertY: s.controls.invertY
            });
        }

        if (yarnTellerRegistry?.updateModuleSettings) {
            for (const [modId, modSettings] of Object.entries(s.modules || {})) {
                yarnTellerRegistry.updateModuleSettings(modId, modSettings);
            }
        }

        if (t13RuleSettingsTarget && typeof t13RuleSettingsTarget === 'object') {
            Object.assign(t13RuleSettingsTarget, s.t13Rules);
        }

        if (viewManager?.renderer?.setPixelRatio) {
            const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
            viewManager.renderer.setPixelRatio(Math.min(dpr, s.performance.maxPixelRatio));
        }
        if (viewManager?.applyGraphicsSettings) {
            viewManager.applyGraphicsSettings(s.graphics);
        }

        if (t13ne?.setConfig) {
            t13ne.setConfig({
                audio: { ...s.audio },
                controls: { ...s.controls }
            });
        }

        return this.getSettings();
    }
}
