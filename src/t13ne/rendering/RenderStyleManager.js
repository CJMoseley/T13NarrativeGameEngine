/**
 * @module Rendering/RenderStyleManager
 * @description Manages player-selectable visual shader presets across Wormhole Racers and
 * T13 3D scenes while enforcing audio-only harmonic cues by default.
 */

export const RENDER_SHADER_MODES = Object.freeze({
    cel_cartoon: Object.freeze({
        id: 'cel_cartoon',
        label: 'Cel-Shaded Cartoon',
        shaderIndex: 0,
        wireframe: false,
        flatShading: false,
        toonTones: 3,
        outlineEnabled: true
    }),
    synthwave_glow: Object.freeze({
        id: 'synthwave_glow',
        label: 'Synthwave Neon Grid',
        shaderIndex: 1,
        wireframe: false,
        flatShading: true,
        emissiveEdgeGlow: true,
        neonColor: 0x38e8ff
    }),
    reflective_scifi: Object.freeze({
        id: 'reflective_scifi',
        label: 'Reflective Sci-Fi',
        shaderIndex: 2,
        wireframe: false,
        flatShading: false,
        metalness: 0.55,
        roughness: 0.28
    }),
    flat_retro: Object.freeze({
        id: 'flat_retro',
        label: 'PS1/PS2 Low-Poly Lambert',
        shaderIndex: 3,
        wireframe: false,
        flatShading: true
    }),
    wireframe_sim: Object.freeze({
        id: 'wireframe_sim',
        label: 'Vector Wireframe Simulator',
        shaderIndex: 4,
        wireframe: true,
        flatShading: false
    })
});

export const RENDER_SHADER_MODE_IDS = Object.freeze(Object.keys(RENDER_SHADER_MODES));

export const RENDER_PIPELINE_PRESETS = Object.freeze({
    PAINTERLY_540P: Object.freeze({
        id: 'PAINTERLY_540P',
        shadingMode: 'FORWARD_SINGLE_PASS',
        internalHeight: 540,
        neuralUpscaler: true,
        inkOutline: true
    }),
    PBR_DEFERRED_720P: Object.freeze({
        id: 'PBR_DEFERRED_720P',
        shadingMode: 'DEFERRED_PBR_CASCADE_SHADOWS',
        internalHeight: 720,
        neuralUpscaler: true,
        inkOutline: false
    }),
    VOLUMETRIC_NANITE_720P: Object.freeze({
        id: 'VOLUMETRIC_NANITE_720P',
        shadingMode: 'VOLUMETRIC_COMPOSITING',
        internalHeight: 720,
        neuralUpscaler: true,
        inkOutline: false
    }),
    preset_hybrid_brushstroke: Object.freeze({
        id: 'preset_hybrid_brushstroke',
        shadingMode: 'DEFERRED_GBUFFER',
        internalHeight: 540,
        neuralUpscaler: true,
        inkOutline: true
    }),
    preset_crisp_voxel: Object.freeze({
        id: 'preset_crisp_voxel',
        shadingMode: 'DEFERRED_GBUFFER',
        internalHeight: 1080,
        neuralUpscaler: false,
        inkOutline: false
    }),
    preset_soft_body_physics: Object.freeze({
        id: 'preset_soft_body_physics',
        shadingMode: 'DEFERRED_GBUFFER',
        internalHeight: 1080,
        neuralUpscaler: false,
        inkOutline: false
    }),
    preset_standard_pbr_skeletal: Object.freeze({
        id: 'preset_standard_pbr_skeletal',
        shadingMode: 'DEFERRED_PBR_CASCADE_SHADOWS',
        internalHeight: 1080,
        neuralUpscaler: false,
        inkOutline: false
    }),
    preset_mobile_forward_lite: Object.freeze({
        id: 'preset_mobile_forward_lite',
        shadingMode: 'FORWARD_SINGLE_PASS',
        internalHeight: 1080,
        neuralUpscaler: false,
        inkOutline: false
    }),
    preset_volumetric_point_cloud: Object.freeze({
        id: 'preset_volumetric_point_cloud',
        shadingMode: 'VOLUMETRIC_COMPOSITING',
        internalHeight: 720,
        neuralUpscaler: true,
        inkOutline: false
    }),
    preset_isometric_strategy: Object.freeze({
        id: 'preset_isometric_strategy',
        shadingMode: 'DEFERRED_GBUFFER',
        internalHeight: 1080,
        neuralUpscaler: false,
        inkOutline: false
    })
});

export const RENDER_PIPELINE_PRESET_IDS = Object.freeze(Object.keys(RENDER_PIPELINE_PRESETS));

export class RenderStyleManager {
    constructor(options = {}) {
        const reqMode = String(options.mode || 'cel_cartoon');
        this.activeMode = RENDER_SHADER_MODES[reqMode] ? reqMode : 'cel_cartoon';
        this.activePipelinePreset = RENDER_PIPELINE_PRESETS[options.pipelinePreset]
            ? options.pipelinePreset
            : 'PAINTERLY_540P';
        this.audioOnlyHarmonics = options.audioOnlyHarmonics !== undefined ? Boolean(options.audioOnlyHarmonics) : true;
    }

    setPipelinePreset(presetId) {
        const clean = String(presetId || '').trim();
        if (!RENDER_PIPELINE_PRESETS[clean]) {
            return { ok: false, error: 'UNKNOWN_PIPELINE_PRESET', activePipelinePreset: this.activePipelinePreset };
        }
        this.activePipelinePreset = clean;
        return { ok: true, activePipelinePreset: clean, preset: RENDER_PIPELINE_PRESETS[clean] };
    }

    applyMaterialUniformStruct(material, structOrBuffer) {
        if (!material || !material.uniforms) return false;
        if (structOrBuffer instanceof ArrayBuffer || ArrayBuffer.isView(structOrBuffer)) {
            const buffer = ArrayBuffer.isView(structOrBuffer) ? structOrBuffer.buffer : structOrBuffer;
            const offset = ArrayBuffer.isView(structOrBuffer) ? structOrBuffer.byteOffset : 0;
            const f32 = new Float32Array(buffer, offset, Math.min(32, Math.floor((buffer.byteLength - offset) / 4)));
            if (material.uniforms.uAlbedo) material.uniforms.uAlbedo.value.setRGB(f32[0] ?? 0.8, f32[1] ?? 0.8, f32[2] ?? 0.8);
            if (material.uniforms.uMetallic) material.uniforms.uMetallic.value = f32[4] ?? 0.0;
            if (material.uniforms.uRoughness) material.uniforms.uRoughness.value = f32[5] ?? 0.5;
            if (material.uniforms.uDimorphism) material.uniforms.uDimorphism.value = f32[8] ?? 0.0;
            return true;
        }
        const s = structOrBuffer || {};
        if (s.albedo && material.uniforms.uAlbedo) {
            material.uniforms.uAlbedo.value.setRGB(s.albedo[0] ?? 0.8, s.albedo[1] ?? 0.8, s.albedo[2] ?? 0.8);
        }
        if (s.metallic !== undefined && material.uniforms.uMetallic) material.uniforms.uMetallic.value = s.metallic;
        if (s.roughness !== undefined && material.uniforms.uRoughness) material.uniforms.uRoughness.value = s.roughness;
        if (s.dimorphism !== undefined && material.uniforms.uDimorphism) material.uniforms.uDimorphism.value = s.dimorphism;
        return true;
    }

    getPreset(modeId = this.activeMode) {
        return RENDER_SHADER_MODES[modeId] || RENDER_SHADER_MODES.cel_cartoon;
    }

    listPresets() {
        return RENDER_SHADER_MODE_IDS.map(id => RENDER_SHADER_MODES[id]);
    }

    setMode(modeId) {
        const clean = String(modeId || '').trim();
        if (!RENDER_SHADER_MODES[clean]) {
            return { ok: false, error: 'UNKNOWN_SHADER_MODE', activeMode: this.activeMode };
        }
        this.activeMode = clean;
        return { ok: true, activeMode: this.activeMode, preset: this.getPreset(clean) };
    }

    setAudioOnlyHarmonics(enabled) {
        this.audioOnlyHarmonics = Boolean(enabled);
        return this.audioOnlyHarmonics;
    }

    applyToWormholeMaterial(material, modeId = this.activeMode) {
        if (!material) return false;
        const preset = this.getPreset(modeId);
        if (material.uniforms) {
            if (material.uniforms.u_shaderMode) {
                material.uniforms.u_shaderMode.value = preset.shaderIndex;
            }
            if (material.uniforms.u_audioOnlyHarmonics) {
                material.uniforms.u_audioOnlyHarmonics.value = this.audioOnlyHarmonics ? 1.0 : 0.0;
            }
        }
        if ('wireframe' in material && typeof material.isPointsMaterial !== 'boolean') {
            const nextWire = Boolean(preset.wireframe);
            if (material.wireframe !== nextWire) {
                material.wireframe = nextWire;
                material.needsUpdate = true;
            }
        }
        return true;
    }

    _applyToSingleMaterial(mat, mesh, preset) {
        if (!mat) return;
        if (mat.uniforms && (mat.uniforms.u_shaderMode || mat.uniforms.u_consonance)) {
            this.applyToWormholeMaterial(mat, preset.id);
            return;
        }

        mesh.userData = mesh.userData || {};
        if (!mesh.userData.__origStyle) {
            mesh.userData.__origStyle = {
                wireframe: Boolean(mat.wireframe),
                flatShading: Boolean(mat.flatShading),
                emissiveHex: mat.emissive?.getHex ? mat.emissive.getHex() : null,
                emissiveIntensity: Number.isFinite(mat.emissiveIntensity) ? mat.emissiveIntensity : null
            };
        }
        const orig = mesh.userData.__origStyle;

        if ('wireframe' in mat) {
            mat.wireframe = preset.id === 'wireframe_sim' ? true : orig.wireframe;
        }
        if ('flatShading' in mat) {
            mat.flatShading = preset.flatShading !== undefined ? Boolean(preset.flatShading) : orig.flatShading;
        }
        if (mat.emissive && typeof mat.emissive.setHex === 'function') {
            if (preset.id === 'synthwave_glow') {
                mat.emissive.setHex(preset.neonColor || 0x38e8ff);
                if ('emissiveIntensity' in mat) mat.emissiveIntensity = 0.45;
            } else if (orig.emissiveHex !== null) {
                mat.emissive.setHex(orig.emissiveHex);
                if (orig.emissiveIntensity !== null && 'emissiveIntensity' in mat) {
                    mat.emissiveIntensity = orig.emissiveIntensity;
                }
            }
        }
        mat.needsUpdate = true;
    }

    applyToScene(threeScene, modeId = this.activeMode) {
        if (!threeScene || typeof threeScene.traverse !== 'function') return 0;
        const preset = this.getPreset(modeId);
        let updatedCount = 0;
        threeScene.traverse(obj => {
            if (!obj || !obj.material) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
                this._applyToSingleMaterial(mat, obj, preset);
                updatedCount++;
            }
        });
        return updatedCount;
    }

    getState() {
        return {
            activeMode: this.activeMode,
            preset: this.getPreset(),
            audioOnlyHarmonics: this.audioOnlyHarmonics
        };
    }
}

export default RenderStyleManager;
