import { EXTENDED_PIPELINE_MANIFEST } from './PipelineGraphCompiler.js';
import { NodeBasedRenderEngine } from '../../rendering/NodeBasedRenderEngine.js';
import { SHADING_MODES } from '../../rendering/UnifiedRenderPipeline.js';
import { SPLAT_RENDER_MODES } from '../../rendering/GaussianSplatRenderer.js';

const NODE_LABELS = Object.freeze({
    1: '1. Kinematic & Gait Solver',
    2: '2. PBD Soft-Body & Field',
    3: '3. Voxel Sculpting & SDF',
    4: '4. Automatic Surface Mesher',
    5: '5. Painterly / Nanite Splatter',
    6: '6. Surface Shading & G-Buffer',
    7: '7. Low-Res Neural Upscaler'
});

/**
 * @module UHPP/RenderGraphEditorUI
 * @description Wave 10: Interactive 7-Node Render Graph Editor & Controller for Workbench.
 * Headless-safe for Node.js testing and DOM-capable for browser Workbench Inspector.
 */
export class RenderGraphEditorUI {
    constructor(options = {}) {
        this.engine = options.engine || new NodeBasedRenderEngine({
            presetKey: options.presetKey || 'preset_hybrid_brushstroke'
        });
        this.surfaceMethod = options.surfaceMethod || 'GREEDY_MESH';
        this.splatMode = options.splatMode || SPLAT_RENDER_MODES.PAINTERLY_BRUSHSTROKE;
        this.shadingMode = options.shadingMode || SHADING_MODES.DEFERRED_GBUFFER;
        this.materialParams = {
            uDimorphism: 0.0,
            cryoAlkaneOpacity: 1.0,
            ferrofluidIridescence: 0.0,
            mineralIceTranslucency: 0.0,
            lorentzEmission: 0.0,
            watercolorBleed: 0.35,
            inkRimStrength: 0.55,
            ...(options.materialParams || {})
        };
        this.lastExecution = null;
    }

    getState() {
        return {
            diagnostics: this.engine.getDiagnostics(),
            surfaceMethod: this.surfaceMethod,
            splatMode: this.splatMode,
            shadingMode: this.shadingMode,
            materialParams: { ...this.materialParams },
            lastExecution: this.lastExecution
        };
    }

    selectPreset(presetKey) {
        const diag = this.engine.loadPreset(presetKey);
        return diag;
    }

    toggleNode(nodeId, enabled) {
        return this.engine.setNodeEnabled(nodeId, enabled);
    }

    setShadingMode(mode) {
        if (!SHADING_MODES[mode]) {
            throw new Error(`Unknown shading mode '${mode}'`);
        }
        this.shadingMode = mode;
        return this.engine.rewireNode(6, { shading_mode: mode });
    }

    setSplatMode(mode) {
        if (!SPLAT_RENDER_MODES[mode]) {
            throw new Error(`Unknown splat mode '${mode}'`);
        }
        this.splatMode = mode;
        if (mode === SPLAT_RENDER_MODES.VOLUMETRIC_GAUSSIAN_NANITE) {
            return this.engine.rewireNode(5, { splat_mode: mode });
        }
        return this.engine.getDiagnostics();
    }

    setSurfaceMethod(method) {
        this.surfaceMethod = method;
        return this.surfaceMethod;
    }

    setMaterialParams(params = {}) {
        Object.assign(this.materialParams, params);
        this.engine.setMaterialUniforms(this.materialParams);
        return { ...this.materialParams };
    }

    setUpscalerProfile(profileId) {
        return this.engine.applyRenderSettings({ author: { upscalerProfile: profileId } });
    }

    setWaterTier(waterTier) {
        return this.engine.applyRenderSettings({ author: { waterTier } });
    }

    setVignetteMode(mode, extra = {}) {
        return this.engine.applyRenderSettings({ author: { vignette: { mode, ...extra } } });
    }

    setColorGradingPreset(preset) {
        return this.engine.applyRenderSettings({ author: { colorGrading: { preset } } });
    }

    setVoxelBlur(enabled, extra = {}) {
        return this.engine.applyRenderSettings({ author: { voxelBlur: { enabled, ...extra } } });
    }

    setClientVideoSettings(clientPatch = {}) {
        return this.engine.applyRenderSettings({ client: clientPatch });
    }

    compileAndPreview(inputs = {}) {
        this.engine.setMaterialUniforms(this.materialParams);
        this.lastExecution = this.engine.executeFrame({
            surfaceMethod: this.surfaceMethod,
            materialParams: this.materialParams,
            ...inputs
        });
        return this.lastExecution;
    }

    render(container) {
        if (typeof document === 'undefined' || !container) return null;
        const panel = document.createElement('div');
        panel.className = 'render-graph-editor-panel card';
        panel.style.marginTop = '0.75rem';
        panel.style.padding = '0.75rem';

        const presetOpts = Object.keys(EXTENDED_PIPELINE_MANIFEST.presets)
            .map(k => `<option value="${k}" ${k === this.engine.activePresetKey ? 'selected' : ''}>${k}</option>`)
            .join('');
        const shadingOpts = Object.keys(SHADING_MODES)
            .map(m => `<option value="${m}" ${m === this.shadingMode ? 'selected' : ''}>${m}</option>`)
            .join('');

        const diag = this.engine.getDiagnostics();
        const activeSet = new Set(diag.activeNodes);
        const nodeCheckboxes = [1, 2, 3, 4, 5, 6, 7].map(id => `
            <label style="display:flex;align-items:center;gap:6px;font-size:0.8rem;">
                <input type="checkbox" class="rge-node-toggle" data-node="${id}" ${activeSet.has(id) ? 'checked' : ''}>
                <span>${NODE_LABELS[id]}</span>
            </label>
        `).join('');

        panel.innerHTML = `
            <h4 style="margin-bottom:0.5rem;">Node-Based Render Graph Studio</h4>
            <div class="form-group">
                <label>Pipeline Preset (7 Canonical)</label>
                <select id="rge-preset">${presetOpts}</select>
            </div>
            <div class="form-group">
                <label>Active Pipeline Nodes (1–7)</label>
                <div style="display:grid;grid-template-columns:1fr;gap:4px;">${nodeCheckboxes}</div>
            </div>
            <div class="form-group">
                <label>Node 6 Shading Mode</label>
                <select id="rge-shading-mode">${shadingOpts}</select>
            </div>
            <div class="form-group">
                <label>uDimorphism (-1..1)</label>
                <input type="range" id="rge-dimorphism" min="-1" max="1" step="0.05" value="${this.materialParams.uDimorphism}">
            </div>
            <div style="display:flex;gap:8px;margin-top:0.5rem;">
                <button class="btn btn-primary" id="rge-execute" style="flex:1;">Execute Render Graph</button>
            </div>
            <pre id="rge-diagnostics" style="font-size:0.75rem;margin-top:0.5rem;opacity:0.85;">${JSON.stringify(diag, null, 2)}</pre>
        `;

        const updateDiag = () => {
            const el = panel.querySelector('#rge-diagnostics');
            if (el) el.textContent = JSON.stringify(this.engine.getDiagnostics(), null, 2);
        };

        panel.querySelector('#rge-preset').onchange = (e) => {
            this.selectPreset(e.target.value);
            updateDiag();
        };
        panel.querySelectorAll('.rge-node-toggle').forEach(cb => {
            cb.onchange = (e) => {
                this.toggleNode(Number(e.target.dataset.node), e.target.checked);
                updateDiag();
            };
        });
        panel.querySelector('#rge-shading-mode').onchange = (e) => {
            this.setShadingMode(e.target.value);
            updateDiag();
        };
        panel.querySelector('#rge-dimorphism').oninput = (e) => {
            this.setMaterialParams({ uDimorphism: parseFloat(e.target.value) });
        };
        panel.querySelector('#rge-execute').onclick = () => {
            const res = this.compileAndPreview();
            const el = panel.querySelector('#rge-diagnostics');
            if (el) {
                el.textContent = JSON.stringify({
                    frameIndex: res.frameIndex,
                    presetKey: res.presetKey,
                    topologicalOrder: res.topologicalOrder,
                    internalResolution: res.internalResolution,
                    slotSummary: res.slotSummary
                }, null, 2);
            }
        };

        container.appendChild(panel);
        return panel;
    }
}

export default RenderGraphEditorUI;
