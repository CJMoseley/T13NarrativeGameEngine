/**
 * @module Rendering/RenderEngineSettings
 * @description Wave 11B: Unified Author & Client Render Engine Settings,
 * Multi-Mode Upscaler Profiles with Fallback Chains, Alien/Fantasy Color Grading Presets,
 * Vignette Modes, Voxel Blur, and Water Shader Tiers.
 */

export const UPSCALER_PROFILES = Object.freeze({
    cel_shaded_sr: Object.freeze({
        id: 'cel_shaded_sr',
        label: 'Cel-Shaded / Painterly SR (Anime4K/ESPCN-style)',
        wgslKernel: 'upscale_cel_shaded',
        fallbackChain: Object.freeze(['webnn_f16_cnn', 'wgsl_f16_cnn', 'wgsl_easu_ink', 'webgl2_cas_ink'])
    }),
    photoreal_taa_fsr: Object.freeze({
        id: 'photoreal_taa_fsr',
        label: 'Photo-Real Temporal (TAA + EASU/RCAS)',
        wgslKernel: 'upscale_photoreal_taa',
        fallbackChain: Object.freeze(['webnn_temporal_sr', 'wgsl_taa_easu', 'webgl2_cas', 'bilinear'])
    }),
    pixel_art_sharp: Object.freeze({
        id: 'pixel_art_sharp',
        label: 'Pixel-Art Crisp (Sharp-Bilinear / xBRZ-style)',
        wgslKernel: 'upscale_pixel_art',
        fallbackChain: Object.freeze(['wgsl_pixel_art_xbr', 'webgl2_sharp_bilinear', 'nearest'])
    })
});

export const VIGNETTE_MODES = Object.freeze(['none', 'shaded', 'blurred', 'hybrid']);

export const WATER_SHADER_TIERS = Object.freeze({
    simple_water: Object.freeze({ id: 'simple_water', label: 'Simple Water (Multi-Sine Normals & Sparkles)' }),
    complex_water: Object.freeze({ id: 'complex_water', label: 'Complex Water (Depth Fog, Reflection, Refraction & Caustics)' })
});

export const FANTASY_MAGIC_PALETTES = Object.freeze({
    arcane_violet: Object.freeze({ coreHex: '#f0d6ff', glowHex: '#8b4dff', sparkHex: '#d5a8ff', pulseHz: 3.2, branchFactor: 0.45, description: 'Classic arcane runic discharge.' }),
    wyrd_eldritch: Object.freeze({ coreHex: '#b8ffda', glowHex: '#18c78a', sparkHex: '#7dffcf', pulseHz: 2.1, branchFactor: 0.65, description: 'Unnatural Wyrd geometric lightning.' }),
    phoenix_solar: Object.freeze({ coreHex: '#fff5cc', glowHex: '#ff6e1a', sparkHex: '#ffbe33', pulseHz: 4.5, branchFactor: 0.35, description: 'Incandescent Phoenix rebirth arc.' }),
    fury_crimson: Object.freeze({ coreHex: '#ffd1d1', glowHex: '#e6193c', sparkHex: '#ff526f', pulseHz: 6.0, branchFactor: 0.72, description: 'Jagged Fury plasma-crimson arcs.' }),
    miasma_necrotic: Object.freeze({ coreHex: '#e3ffc4', glowHex: '#5fa318', sparkHex: '#92cf38', pulseHz: 1.4, branchFactor: 0.55, description: 'Sickly Miasma corrosive tendrils.' }),
    gossamer_frost: Object.freeze({ coreHex: '#e8fbff', glowHex: '#63d8ff', sparkHex: '#b8f2ff', pulseHz: 1.8, branchFactor: 0.30, description: 'Crystalline Gossamer frost arcs.' }),
    awe_celestial: Object.freeze({ coreHex: '#ffffff', glowHex: '#7cb5ff', sparkHex: '#ffe899', pulseHz: 2.6, branchFactor: 0.25, description: 'Radiant Awe halo filaments.' }),
    key_runic_gold: Object.freeze({ coreHex: '#fff8d6', glowHex: '#e8b923', sparkHex: '#ffd966', pulseHz: 3.0, branchFactor: 0.40, description: 'Sovereign Key golden harmonic chain.' })
});

export const ATMOSPHERIC_LIGHTNING_SPECTRA = Object.freeze({
    earth: Object.freeze({
        composition: 'N2 / O2 / H2O Rayleigh scattering (Earth reference)',
        skyCast: 'azure Rayleigh sky',
        dominantBands: Object.freeze(['N2 (337–400 nm)', 'O II', 'H-alpha (656 nm)']),
        coreHex: '#d6ebff',
        scatteredHex: '#f5c2ff',
        notes: 'Classic blue-white Earth lightning core with occasional pink H-alpha fringe.'
    }),
    cryo_alkane_tholin: Object.freeze({
        composition: 'N2 + CH4/C2H6 photochemical tholin haze (Titan-type)',
        skyCast: 'warm amber-ochre / butterscotch',
        dominantBands: Object.freeze(['N2 2nd positive (337–405 nm)', 'CN violet (388 nm)', 'C2 Swan (473–516 nm)']),
        coreHex: '#c9a6ff',
        scatteredHex: '#ff9a44',
        notes: 'Violet-lavender N2/CN/C2 lightning core reddened to amber-orange through dense organic tholin aerosols.'
    }),
    methane_clear_cyan: Object.freeze({
        composition: 'H2/He + haze-free CH4 upper atmosphere (ice-giant type)',
        skyCast: 'pale cyan-aquamarine (CH4 red-band absorption at 619/727/890 nm)',
        dominantBands: Object.freeze(['H-alpha (656 nm)', 'H-beta (486 nm)', 'H2 Lyman/Fulcher']),
        coreHex: '#9ad8ff',
        scatteredHex: '#ff66cc',
        notes: 'Electric blue-white / magenta Balmer flashes in clear methane-rich hydrogen envelopes.'
    }),
    venusian_sulfuric_co2: Object.freeze({
        composition: 'Dense CO2 + H2SO4 cloud deck',
        skyCast: 'sulfurous yellow-ochre',
        dominantBands: Object.freeze(['O I (777 nm)', 'CO Cameron/Angstrom', 'S I/II']),
        coreHex: '#ffcf8a',
        scatteredHex: '#ff6b2b',
        notes: 'Amber-orange / blood-orange flashes heavily attenuated and reddened by sulfuric acid droplets.'
    }),
    martian_ferric_dust: Object.freeze({
        composition: 'Thin CO2 + suspended Fe2O3 hematite dust',
        skyCast: 'butterscotch-rust',
        dominantBands: Object.freeze(['CO2+ Fox-Duffendack-Barker (350–450 nm)', 'O I']),
        coreHex: '#b77bff',
        scatteredHex: '#e08a58',
        notes: 'Dim mauve-violet triboelectric discharges during ferric dust storms.'
    }),
    ammonia_cloud_giant: Object.freeze({
        composition: 'H2/He + NH3/NH4SH cloud decks',
        skyCast: 'warm cream-ochre',
        dominantBands: Object.freeze(['H2', 'NH (336 nm)', 'H-alpha (656 nm)']),
        coreHex: '#bfe6ff',
        scatteredHex: '#f5e1a8',
        notes: 'High-energy cyan-white superbolts peering through cream-ochre ammonia clouds.'
    }),
    volcanic_so2_silicate: Object.freeze({
        composition: 'SO2/H2S + silicate ash plume',
        skyCast: 'charcoal-amber ash veil',
        dominantBands: Object.freeze(['SO2', 'N2', 'Na D-line (589 nm)']),
        coreHex: '#a882ff',
        scatteredHex: '#ffcf40',
        notes: 'Violet-blue volcanic lightning tinted with bright sodium-yellow flashes in silicate ash.'
    }),
    terrestrial_n2_o2: Object.freeze({
        composition: 'N2 / O2 / H2O Rayleigh scattering',
        skyCast: 'azure Rayleigh sky',
        dominantBands: Object.freeze(['N2 (337–400 nm)', 'O II', 'H-alpha (656 nm)']),
        coreHex: '#d6ebff',
        scatteredHex: '#f5c2ff',
        notes: 'Classic blue-white N2/O II core with occasional pink H-alpha fringe.'
    }),
    magnetospheric_plasma: Object.freeze({
        composition: 'Ionized H+ / O+ / S+ auroral torus',
        skyCast: 'deep indigo with cyan-violet curtains',
        dominantBands: Object.freeze(['S II (672 nm)', 'O II (372 nm)', 'O I (557.7 nm)']),
        coreHex: '#66f0ff',
        scatteredHex: '#ff4df0',
        notes: 'Magnetospheric reconnection arcs glowing electric cyan and magenta.'
    })
});

export const COLOR_GRADING_PRESETS = Object.freeze({
    neutral: Object.freeze({ exposure: 1.0, contrast: 1.0, saturation: 1.0, temperature: 0.0, tint: 0.0, lift: 0.0, gamma: 1.0, gain: 1.0 }),
    earth: Object.freeze({ exposure: 1.0, contrast: 1.02, saturation: 1.04, temperature: -0.02, tint: 0.0, lift: 0.0, gamma: 1.0, gain: 1.0 }),
    earth_daylight: Object.freeze({ exposure: 1.0, contrast: 1.02, saturation: 1.04, temperature: -0.02, tint: 0.0, lift: 0.0, gamma: 1.0, gain: 1.0 }),
    earth_golden_hour: Object.freeze({ exposure: 1.04, contrast: 1.08, saturation: 1.16, temperature: 0.26, tint: 0.02, lift: 0.01, gamma: 1.02, gain: 1.06 }),
    earth_twilight: Object.freeze({ exposure: 0.94, contrast: 1.14, saturation: 1.12, temperature: -0.18, tint: 0.08, lift: -0.02, gamma: 0.98, gain: 1.02 }),
    terrestrial_n2_o2: Object.freeze({ exposure: 1.0, contrast: 1.0, saturation: 1.0, temperature: 0.0, tint: 0.0, lift: 0.0, gamma: 1.0, gain: 1.0 }),
    cryo_alkane_tholin: Object.freeze({ exposure: 0.98, contrast: 1.12, saturation: 1.16, temperature: 0.30, tint: 0.06, lift: -0.01, gamma: 1.02, gain: 1.04 }),
    methane_clear_cyan: Object.freeze({ exposure: 1.04, contrast: 1.12, saturation: 1.15, temperature: -0.26, tint: -0.06, lift: 0.01, gamma: 0.98, gain: 1.02 }),
    cryo_alkane_cyan: Object.freeze({ exposure: 1.04, contrast: 1.12, saturation: 1.15, temperature: -0.26, tint: -0.06, lift: 0.01, gamma: 0.98, gain: 1.02 }), // alias: haze-free methane only
    venusian_sulfuric_co2: Object.freeze({ exposure: 0.96, contrast: 1.14, saturation: 1.22, temperature: 0.24, tint: 0.12, lift: -0.02, gamma: 1.0, gain: 1.06 }),
    martian_ferric_dust: Object.freeze({ exposure: 1.0, contrast: 1.16, saturation: 1.14, temperature: 0.20, tint: 0.04, lift: -0.01, gamma: 0.99, gain: 1.03 }),
    ammonia_cloud_giant: Object.freeze({ exposure: 1.03, contrast: 1.08, saturation: 1.06, temperature: 0.12, tint: 0.02, lift: 0.01, gamma: 1.02, gain: 1.04 }),
    volcanic_so2_silicate: Object.freeze({ exposure: 0.96, contrast: 1.24, saturation: 1.22, temperature: 0.34, tint: 0.04, lift: -0.04, gamma: 0.96, gain: 1.10 }),
    magnetospheric_plasma: Object.freeze({ exposure: 1.02, contrast: 1.20, saturation: 1.32, temperature: -0.15, tint: 0.20, lift: -0.02, gamma: 1.03, gain: 1.08 }),
    alien_bioluminescent: Object.freeze({ exposure: 1.08, contrast: 1.15, saturation: 1.28, temperature: -0.18, tint: 0.14, lift: -0.02, gamma: 1.04, gain: 1.08 }),
    volcanic_obsidian: Object.freeze({ exposure: 0.98, contrast: 1.24, saturation: 1.22, temperature: 0.34, tint: 0.06, lift: -0.04, gamma: 0.96, gain: 1.10 }),
    high_fantasy_golden: Object.freeze({ exposure: 1.06, contrast: 1.08, saturation: 1.18, temperature: 0.22, tint: -0.02, lift: 0.02, gamma: 1.05, gain: 1.06 }),
    eldritch_violet: Object.freeze({ exposure: 0.94, contrast: 1.22, saturation: 1.20, temperature: -0.12, tint: 0.28, lift: -0.03, gamma: 1.0, gain: 1.04 }),
    cyber_synthwave: Object.freeze({ exposure: 1.02, contrast: 1.20, saturation: 1.38, temperature: -0.08, tint: 0.22, lift: -0.02, gamma: 1.02, gain: 1.08 }),
    noir_ink: Object.freeze({ exposure: 1.0, contrast: 1.35, saturation: 0.12, temperature: 0.0, tint: 0.0, lift: -0.05, gamma: 0.95, gain: 1.12 }),
    arcade_90s: Object.freeze({ exposure: 1.08, contrast: 1.26, saturation: 1.45, temperature: -0.05, tint: 0.04, lift: 0.0, gamma: 1.02, gain: 1.10 }),
    sepia_archival: Object.freeze({ exposure: 1.0, contrast: 1.12, saturation: 0.28, temperature: 0.36, tint: 0.04, lift: 0.02, gamma: 1.02, gain: 1.02 }),
    matrix_green: Object.freeze({ exposure: 0.96, contrast: 1.32, saturation: 0.45, temperature: -0.18, tint: 0.42, lift: -0.06, gamma: 0.94, gain: 1.10 }),
    nightvision_p43: Object.freeze({ exposure: 1.28, contrast: 1.28, saturation: 0.38, temperature: -0.12, tint: 0.48, lift: 0.02, gamma: 1.15, gain: 1.18 }),
    gaslight_horror: Object.freeze({ exposure: 0.92, contrast: 1.26, saturation: 0.62, temperature: 0.18, tint: 0.16, lift: -0.05, gamma: 0.92, gain: 0.98 })
});

export const DEFAULT_RENDER_ENGINE_SETTINGS = Object.freeze({
    author: Object.freeze({
        pipelinePreset: 'preset_hybrid_brushstroke',
        upscalerProfile: 'cel_shaded_sr',
        waterTier: 'simple_water',
        voxelBlur: Object.freeze({ enabled: false, radius: 1.5, edgeThreshold: 0.18 }),
        vignette: Object.freeze({ mode: 'shaded', intensity: 0.35, radius: 0.72, softness: 0.35, blurStrength: 0.4, color: '#05060b' }),
        colorGrading: Object.freeze({ preset: 'neutral', exposure: 1.0, contrast: 1.0, saturation: 1.0, temperature: 0.0, tint: 0.0 }),
        etching: Object.freeze({ enabled: false, lineDensity: 48.0, crossHatchThreshold: 0.45, inkColor: '#181410', paperColor: '#f2e9d8', paperGrain: 0.18, contourStrength: 0.85 }),
        selectionOutline: Object.freeze({ color: '#38e8ff', thickness: 1.03, pulseSpeed: 2.8 }),
        specializedShaders: Object.freeze({ wormholeShield: true, wormholeTunnel: true, planetarySurface: true })
    }),
    client: Object.freeze({
        backendPreference: 'auto',
        upscalerFallbackPolicy: 'auto',
        gamma: 1.0,
        brightness: 1.0,
        resolutionScale: 1.0,
        shadowQuality: 'high',
        particleDensity: 1.0,
        waterQualityOverride: 'auto',
        interactiveHudEnabled: true,
        tutorialPopupsEnabled: true,
        selectionOutlinesEnabled: true,
        hudScale: 1.0,
        reducedMotion: false
    })
});

function clamp(v, lo, hi) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo;
}

export class RenderEngineSettingsManager {
    constructor(initial = {}) {
        this.settings = structuredClone(DEFAULT_RENDER_ENGINE_SETTINGS);
        if (initial.author) this.updateAuthorSettings(initial.author);
        if (initial.client) this.updateClientSettings(initial.client);
    }

    getSettings() {
        return structuredClone(this.settings);
    }

    updateAuthorSettings(patch = {}) {
        const a = this.settings.author;
        if (typeof patch.pipelinePreset === 'string') a.pipelinePreset = patch.pipelinePreset;
        if (patch.upscalerProfile && UPSCALER_PROFILES[patch.upscalerProfile]) a.upscalerProfile = patch.upscalerProfile;
        if (patch.waterTier && WATER_SHADER_TIERS[patch.waterTier]) a.waterTier = patch.waterTier;
        if (patch.voxelBlur && typeof patch.voxelBlur === 'object') {
            a.voxelBlur = {
                ...a.voxelBlur,
                ...patch.voxelBlur,
                radius: clamp(patch.voxelBlur.radius ?? a.voxelBlur.radius, 0.25, 6.0),
                edgeThreshold: clamp(patch.voxelBlur.edgeThreshold ?? a.voxelBlur.edgeThreshold, 0.01, 1.0)
            };
        }
        if (patch.vignette && typeof patch.vignette === 'object') {
            const mode = VIGNETTE_MODES.includes(patch.vignette.mode) ? patch.vignette.mode : a.vignette.mode;
            a.vignette = {
                ...a.vignette,
                ...patch.vignette,
                mode,
                intensity: clamp(patch.vignette.intensity ?? a.vignette.intensity, 0.0, 1.0),
                radius: clamp(patch.vignette.radius ?? a.vignette.radius, 0.1, 1.2),
                softness: clamp(patch.vignette.softness ?? a.vignette.softness, 0.01, 1.0),
                blurStrength: clamp(patch.vignette.blurStrength ?? a.vignette.blurStrength, 0.0, 1.0)
            };
        }
        if (patch.colorGrading && typeof patch.colorGrading === 'object') {
            if (patch.colorGrading.preset && COLOR_GRADING_PRESETS[patch.colorGrading.preset]) {
                this.applyColorGradingPreset(patch.colorGrading.preset);
            }
            a.colorGrading = { ...a.colorGrading, ...patch.colorGrading };
        }
        if (patch.etching && typeof patch.etching === 'object') {
            a.etching = {
                ...a.etching,
                ...patch.etching,
                lineDensity: clamp(patch.etching.lineDensity ?? a.etching.lineDensity, 8.0, 160.0),
                crossHatchThreshold: clamp(patch.etching.crossHatchThreshold ?? a.etching.crossHatchThreshold, 0.05, 0.95),
                paperGrain: clamp(patch.etching.paperGrain ?? a.etching.paperGrain, 0.0, 1.0),
                contourStrength: clamp(patch.etching.contourStrength ?? a.etching.contourStrength, 0.0, 1.0)
            };
        }
        if (patch.selectionOutline && typeof patch.selectionOutline === 'object') {
            a.selectionOutline = { ...a.selectionOutline, ...patch.selectionOutline };
        }
        if (patch.specializedShaders && typeof patch.specializedShaders === 'object') {
            a.specializedShaders = { ...a.specializedShaders, ...patch.specializedShaders };
        }
        return this.getSettings();
    }

    updateClientSettings(patch = {}) {
        const c = this.settings.client;
        if (typeof patch.backendPreference === 'string') c.backendPreference = patch.backendPreference;
        if (typeof patch.upscalerFallbackPolicy === 'string') c.upscalerFallbackPolicy = patch.upscalerFallbackPolicy;
        if (patch.gamma !== undefined) c.gamma = clamp(patch.gamma, 0.5, 2.5);
        if (patch.brightness !== undefined) c.brightness = clamp(patch.brightness, 0.5, 1.5);
        if (patch.resolutionScale !== undefined) c.resolutionScale = clamp(patch.resolutionScale, 0.5, 2.0);
        if (typeof patch.shadowQuality === 'string') c.shadowQuality = patch.shadowQuality;
        if (patch.particleDensity !== undefined) c.particleDensity = clamp(patch.particleDensity, 0.0, 1.0);
        if (typeof patch.waterQualityOverride === 'string') c.waterQualityOverride = patch.waterQualityOverride;
        if (patch.interactiveHudEnabled !== undefined) c.interactiveHudEnabled = Boolean(patch.interactiveHudEnabled);
        if (patch.tutorialPopupsEnabled !== undefined) c.tutorialPopupsEnabled = Boolean(patch.tutorialPopupsEnabled);
        if (patch.selectionOutlinesEnabled !== undefined) c.selectionOutlinesEnabled = Boolean(patch.selectionOutlinesEnabled);
        if (patch.hudScale !== undefined) c.hudScale = clamp(patch.hudScale, 0.75, 1.5);
        if (patch.reducedMotion !== undefined) c.reducedMotion = Boolean(patch.reducedMotion);
        return this.getSettings();
    }

    applyColorGradingPreset(presetId) {
        const p = COLOR_GRADING_PRESETS[presetId];
        if (!p) return false;
        this.settings.author.colorGrading = {
            preset: presetId,
            exposure: p.exposure,
            contrast: p.contrast,
            saturation: p.saturation,
            temperature: p.temperature,
            tint: p.tint
        };
        return true;
    }

    resolveEffectiveUpscaler(capabilities = {}) {
        const profileId = this.settings.author.upscalerProfile;
        const profile = UPSCALER_PROFILES[profileId] || UPSCALER_PROFILES.cel_shaded_sr;
        const policy = this.settings.client.upscalerFallbackPolicy;
        if (policy === 'force_nearest') {
            return { profileId: profile.id, activeMethod: 'nearest', wgslKernel: profile.wgslKernel };
        }
        if (policy === 'force_analytic') {
            const fallback = profile.id === 'pixel_art_sharp' ? 'webgl2_sharp_bilinear' : 'webgl2_cas_ink';
            return { profileId: profile.id, activeMethod: fallback, wgslKernel: profile.wgslKernel };
        }
        if (capabilities.hasWebNN && capabilities.tierRank === 0) {
            return { profileId: profile.id, activeMethod: profile.fallbackChain[0], wgslKernel: profile.wgslKernel };
        }
        if (capabilities.isWebGPU) {
            return { profileId: profile.id, activeMethod: profile.fallbackChain[Math.min(1, profile.fallbackChain.length - 1)], wgslKernel: profile.wgslKernel };
        }
        return { profileId: profile.id, activeMethod: profile.fallbackChain[profile.fallbackChain.length - 1], wgslKernel: profile.wgslKernel };
    }

    resolveEffectiveWaterTier(capabilities = {}) {
        const override = this.settings.client.waterQualityOverride;
        if (override && WATER_SHADER_TIERS[override]) return override;
        if (this.settings.author.waterTier === 'complex_water' && capabilities.tierRank === 3) {
            return 'simple_water';
        }
        return this.settings.author.waterTier;
    }

    toJSON() {
        return JSON.stringify(this.settings);
    }

    fromJSON(jsonStr) {
        const parsed = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
        if (parsed?.author) this.updateAuthorSettings(parsed.author);
        if (parsed?.client) this.updateClientSettings(parsed.client);
        return this.getSettings();
    }
}
