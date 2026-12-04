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

export class RenderStyleManager {
    constructor(options = {}) {
        const reqMode = String(options.mode || 'cel_cartoon');
        this.activeMode = RENDER_SHADER_MODES[reqMode] ? reqMode : 'cel_cartoon';
        this.audioOnlyHarmonics = options.audioOnlyHarmonics !== undefined ? Boolean(options.audioOnlyHarmonics) : true;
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
