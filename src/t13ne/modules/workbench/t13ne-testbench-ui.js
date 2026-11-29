/**
 * @module Modules/Workbench/EngineTestbenchUI
 * @description Interactive T13-aesthetic Testbench & Calibration Lab UI mounted inside
 * the internal Engine Workbench, Companion Author Mode, or standalone /testbench.html.
 */
import * as THREE from 'three';
import EngineTestbench from './T13EngineTestbench.js';

function escapeHtml(val) {
    return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export class EngineTestbenchUI {
    constructor(containerId, options = {}) {
        this.containerId = containerId;
        this.registry = options.registry || EngineTestbench;
        this.onSaveToPackage = typeof options.onSaveToPackage === 'function' ? options.onSaveToPackage : null;
        this.selectedId = options.initialId || (this.registry.list()[0]?.id ?? null);
        this.activeCategory = 'All';
        this.statusMessage = 'Ready. Adjust component parameters and run live engine checks.';
        this.animating = true;

        this._renderer = null;
        this._scene = null;
        this._camera = null;
        this._previewRoot = null;
        this._rafId = null;
        this._previewCanvas = null;

        this.registry.loadSettings();
    }

    initialize() {
        this.render();
    }

    destroy() {
        if (this._rafId !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        if (this._renderer && typeof this._renderer.dispose === 'function') {
            this._renderer.dispose();
            this._renderer = null;
        }
    }

    render() {
        if (typeof document === 'undefined') return;
        const container = document.getElementById(this.containerId);
        if (!container) return;

        const categories = ['All', ...this.registry.getCategories()];
        const components = this.activeCategory === 'All'
            ? this.registry.list()
            : this.registry.list(this.activeCategory);

        if (!components.some(c => c.id === this.selectedId) && components.length > 0) {
            this.selectedId = components[0].id;
        }
        const selected = this.registry.get(this.selectedId);
        const settings = selected ? this.registry.getSettings(selected.id) : {};
        const lastResult = selected ? this.registry.lastResults.get(selected.id) : null;

        container.innerHTML = `
            <div class="t13-tb-shell" style="background: linear-gradient(160deg, rgba(10,8,30,0.96), rgba(19,17,56,0.92)); border: 3px double #d8b236; padding: 14px; color: #ece6ff; font-family: var(--font-body, Jura, sans-serif);">
                <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; border-bottom:1px ridge rgba(216,178,54,0.5); padding-bottom:10px; margin-bottom:12px;">
                    <div>
                        <h3 style="margin:0; font-family:var(--font-header, Cinzel, serif); font-variant:small-caps; letter-spacing:1.5px; color:#d8b236;">
                            T13 Engine Component Testbench &amp; Calibration Lab
                        </h3>
                        <div style="font-size:0.82rem; color:#9ec8ff; margin-top:2px;">${escapeHtml(this.statusMessage)}</div>
                    </div>
                    <div style="display:flex; flex-wrap:wrap; gap:8px;">
                        <button type="button" data-tb-action="run-all" style="background:#161642; color:#38e8ff; border:2px ridge #38e8ff; padding:6px 12px; cursor:pointer; font-variant:small-caps;">Run All Suites</button>
                        <button type="button" data-tb-action="save-storage" style="background:#161642; color:#d8b236; border:2px ridge #d8b236; padding:6px 12px; cursor:pointer; font-variant:small-caps;">Save Calibration</button>
                        <button type="button" data-tb-action="export-json" style="background:#101032; color:#e5dcf8; border:1px solid #6e63a8; padding:6px 10px; cursor:pointer;">Export JSON</button>
                        <button type="button" data-tb-action="import-json" style="background:#101032; color:#e5dcf8; border:1px solid #6e63a8; padding:6px 10px; cursor:pointer;">Import JSON</button>
                    </div>
                </div>

                <div style="display:grid; grid-template-columns: minmax(210px, 250px) minmax(280px, 1.1fr) minmax(300px, 1.2fr); gap:14px; align-items:start;">
                    <!-- Left: Registered Component Harnesses -->
                    <div style="background:rgba(6,4,16,0.72); border:1px solid rgba(216,178,54,0.4); padding:10px;">
                        <div style="display:flex; flex-wrap:wrap; gap:4px; margin-bottom:8px;">
                            ${categories.map(cat => `
                                <button type="button" data-tb-category="${escapeHtml(cat)}" style="font-size:0.74rem; padding:3px 7px; cursor:pointer; border:1px solid ${cat === this.activeCategory ? '#38e8ff' : '#4a4377'}; background:${cat === this.activeCategory ? 'rgba(56,232,255,0.16)' : '#0f0d2a'}; color:${cat === this.activeCategory ? '#38e8ff' : '#c6bee6'};">
                                    ${escapeHtml(cat)}
                                </button>
                            `).join('')}
                        </div>
                        <div style="display:flex; flex-direction:column; gap:6px; max-height:540px; overflow-y:auto;">
                            ${components.map(c => {
                                const res = this.registry.lastResults.get(c.id);
                                const badge = !res
                                    ? '<span style="color:#9e94c8;">IDLE</span>'
                                    : (res.passed
                                        ? `<span style="color:#4df59b;">PASS (${res.durationMs}ms)</span>`
                                        : `<span style="color:#ff6b81;">FAIL (${res.durationMs}ms)</span>`);
                                const isSel = c.id === this.selectedId;
                                return `
                                    <button type="button" data-tb-select="${escapeHtml(c.id)}" style="text-align:left; padding:8px; cursor:pointer; background:${isSel ? 'rgba(216,178,54,0.18)' : 'rgba(20,18,52,0.65)'}; border:1px solid ${isSel ? '#d8b236' : 'rgba(130,115,200,0.35)'}; color:#ece6ff;">
                                        <div style="font-weight:bold; font-size:0.86rem; color:${isSel ? '#f4d97c' : '#ece6ff'};">${escapeHtml(c.name)}</div>
                                        <div style="display:flex; justify-content:space-between; font-size:0.72rem; margin-top:3px; color:#9ec8ff;">
                                            <span>${escapeHtml(c.category)}</span>
                                            <span>${badge}</span>
                                        </div>
                                    </button>
                                `;
                            }).join('')}
                        </div>
                    </div>

                    <!-- Center: Adjustable Settings Form -->
                    <div style="background:rgba(6,4,16,0.72); border:1px solid rgba(216,178,54,0.4); padding:12px;">
                        ${selected ? `
                            <div style="font-family:var(--font-header, Cinzel, serif); color:#f4d97c; font-size:1.05rem;">${escapeHtml(selected.name)}</div>
                            <p style="font-size:0.8rem; color:#bfb6e0; margin:4px 0 10px 0;">${escapeHtml(selected.description)}</p>
                            <div style="display:flex; flex-direction:column; gap:8px; max-height:430px; overflow-y:auto; padding-right:4px;">
                                ${selected.schema.map(field => this._renderFieldControl(field, settings[field.key])).join('')}
                            </div>
                            <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; padding-top:10px; border-top:1px solid rgba(216,178,54,0.28);">
                                <button type="button" data-tb-action="run-selected" style="background:#1c305e; color:#38e8ff; border:2px ridge #38e8ff; padding:6px 14px; cursor:pointer; font-weight:bold;">Run Test &amp; Preview</button>
                                <button type="button" data-tb-action="reset-selected" style="background:#1c163a; color:#e5dcf8; border:1px solid #7d70b8; padding:6px 10px; cursor:pointer;">Reset Defaults</button>
                                ${this.onSaveToPackage ? '<button type="button" data-tb-action="attach-package" style="background:#261e0c; color:#f4d97c; border:1px solid #d8b236; padding:6px 10px; cursor:pointer;">Attach to Package</button>' : ''}
                            </div>
                        ` : '<div>No components registered.</div>'}
                    </div>

                    <!-- Right: Telemetry Results + Live 3D Viewport + Breakbeat Grid -->
                    <div style="background:rgba(6,4,16,0.72); border:1px solid rgba(216,178,54,0.4); padding:12px; display:flex; flex-direction:column; gap:10px;">
                        ${selected?.buildPreviewScene ? `
                            <div>
                                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                                    <span style="font-size:0.8rem; color:#38e8ff; text-transform:uppercase; letter-spacing:1px;">Live 3D Component Preview</span>
                                    <button type="button" data-tb-action="toggle-anim" style="font-size:0.72rem; padding:2px 8px; background:#121036; color:#38e8ff; border:1px solid #38e8ff; cursor:pointer;">${this.animating ? 'Pause Motion' : 'Resume Motion'}</button>
                                </div>
                                <canvas data-tb-canvas="preview" width="420" height="220" style="width:100%; height:220px; background:#040310; border:1px solid rgba(56,232,255,0.45); display:block;"></canvas>
                            </div>
                        ` : ''}

                        ${lastResult?.previewData?.breakbeatPatterns ? this._renderBreakbeatGrid(lastResult.previewData) : ''}

                        <div>
                            <div style="font-size:0.8rem; color:#d8b236; text-transform:uppercase; letter-spacing:1px; margin-bottom:6px;">Checks &amp; Calibration Metrics</div>
                            ${lastResult ? `
                                <div style="display:flex; flex-direction:column; gap:5px;">
                                    ${lastResult.checks.map(chk => `
                                        <div style="padding:5px 8px; border-left:3px solid ${chk.passed ? '#4df59b' : '#ff6b81'}; background:rgba(255,255,255,0.03); font-size:0.78rem;">
                                            <div style="color:${chk.passed ? '#a5ffd0' : '#ffb0bd'};">${chk.passed ? '✔' : '✖'} ${escapeHtml(chk.label)}</div>
                                            ${chk.detail ? `<div style="color:#9db0da; font-family:monospace; font-size:0.72rem; margin-top:2px;">${escapeHtml(chk.detail)}</div>` : ''}
                                        </div>
                                    `).join('')}
                                </div>
                                <pre style="margin-top:8px; padding:8px; background:#050412; border:1px solid rgba(130,115,200,0.3); color:#38e8ff; font-size:0.74rem; overflow-x:auto;">${escapeHtml(JSON.stringify(lastResult.metrics, null, 2))}</pre>
                            ` : '<div style="font-size:0.8rem; color:#9e94c8;">Click "Run Test &amp; Preview" or "Run All Suites" to inspect metrics.</div>'}
                        </div>
                    </div>
                </div>
            </div>
        `;

        this._bindEvents(container);
        this._mountOrUpdatePreview(container, selected, settings, lastResult);
    }

    _renderFieldControl(field, value) {
        const key = escapeHtml(field.key);
        const label = escapeHtml(field.label || field.key);
        if (field.type === 'boolean') {
            return `
                <label style="display:flex; justify-content:space-between; align-items:center; font-size:0.8rem; padding:4px 0;">
                    <span>${label}</span>
                    <input type="checkbox" data-tb-field="${key}" ${value ? 'checked' : ''} style="width:16px; height:16px; accent-color:#38e8ff;">
                </label>
            `;
        }
        if (field.type === 'select') {
            return `
                <label style="display:flex; flex-direction:column; gap:3px; font-size:0.78rem;">
                    <span>${label}</span>
                    <select data-tb-field="${key}" style="background:#0a0820; color:#ece6ff; border:1px solid #594f92; padding:4px 6px;">
                        ${(field.options || []).map(opt => `<option value="${escapeHtml(opt)}" ${String(opt) === String(value) ? 'selected' : ''}>${escapeHtml(opt)}</option>`).join('')}
                    </select>
                </label>
            `;
        }
        const min = Number.isFinite(field.min) ? field.min : 0;
        const max = Number.isFinite(field.max) ? field.max : 100;
        const step = Number.isFinite(field.step) ? field.step : 1;
        return `
            <label style="display:flex; flex-direction:column; gap:2px; font-size:0.78rem;">
                <div style="display:flex; justify-content:space-between;">
                    <span>${label}</span>
                    <span data-tb-val="${key}" style="color:#38e8ff; font-family:monospace;">${escapeHtml(value)}</span>
                </div>
                <input type="range" data-tb-field="${key}" min="${min}" max="${max}" step="${step}" value="${escapeHtml(value)}" style="width:100%; accent-color:#d8b236;">
            </label>
        `;
    }

    _renderBreakbeatGrid(previewData) {
        const rows = [
            { name: 'KICK', steps: previewData.breakbeatPatterns.kick, col: '#ff6b81' },
            { name: 'SNARE', steps: previewData.breakbeatPatterns.snare, col: '#d8b236' },
            { name: 'HAT', steps: previewData.breakbeatPatterns.hat, col: '#38e8ff' },
            { name: 'TOM', steps: previewData.breakbeatPatterns.tom, col: '#a47dff' }
        ];
        return `
            <div style="background:#050412; border:1px solid rgba(216,178,54,0.35); padding:8px;">
                <div style="font-size:0.76rem; color:#f4d97c; margin-bottom:6px;">
                    Breakbeat Step Matrix (${escapeHtml(previewData.mode)} @ ${escapeHtml(previewData.tuningHz)}Hz · ${escapeHtml(previewData.bpm)} BPM)
                </div>
                ${rows.map(r => `
                    <div style="display:grid; grid-template-columns:46px repeat(16, 1fr); gap:2px; align-items:center; margin-bottom:3px;">
                        <span style="font-size:0.66rem; color:#b8b0d8;">${r.name}</span>
                        ${r.steps.map(v => `<div style="height:10px; background:${v ? r.col : 'rgba(255,255,255,0.06)'}; border:1px solid rgba(255,255,255,0.08);"></div>`).join('')}
                    </div>
                `).join('')}
            </div>
        `;
    }

    _bindEvents(container) {
        container.querySelectorAll('[data-tb-category]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.activeCategory = btn.getAttribute('data-tb-category') || 'All';
                this.render();
            });
        });

        container.querySelectorAll('[data-tb-select]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.selectedId = btn.getAttribute('data-tb-select');
                this.render();
            });
        });

        container.querySelectorAll('[data-tb-field]').forEach(input => {
            const key = input.getAttribute('data-tb-field');
            const handler = () => {
                if (!this.selectedId) return;
                let nextVal;
                if (input.type === 'checkbox') nextVal = input.checked;
                else if (input.type === 'range' || input.type === 'number') nextVal = Number(input.value);
                else nextVal = input.value;
                this.registry.setSetting(this.selectedId, key, nextVal);
                const valSpan = container.querySelector(`[data-tb-val="${key}"]`);
                if (valSpan) valSpan.textContent = String(nextVal);
            };
            input.addEventListener('input', handler);
            input.addEventListener('change', handler);
        });

        container.querySelectorAll('[data-tb-action]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const action = btn.getAttribute('data-tb-action');
                if (action === 'run-selected' && this.selectedId) {
                    const res = await this.registry.runTest(this.selectedId);
                    this.statusMessage = `${res.name}: ${res.passed ? 'PASSED' : 'FAILED'} in ${res.durationMs}ms`;
                    this.render();
                } else if (action === 'run-all') {
                    const summary = await this.registry.runAll();
                    this.statusMessage = `Ran ${summary.total} component suites: ${summary.passed} passed, ${summary.failed} failed (${summary.durationMs}ms).`;
                    this.render();
                } else if (action === 'reset-selected' && this.selectedId) {
                    this.registry.resetSettings(this.selectedId);
                    this.statusMessage = `Reset "${this.selectedId}" settings to defaults.`;
                    this.render();
                } else if (action === 'save-storage') {
                    this.registry.saveSettings();
                    this.statusMessage = 'Saved all component calibration settings to localStorage.';
                    this.render();
                } else if (action === 'attach-package' && this.onSaveToPackage && this.selectedId) {
                    this.onSaveToPackage({
                        componentId: this.selectedId,
                        settings: this.registry.getSettings(this.selectedId),
                        lastResult: this.registry.lastResults.get(this.selectedId) || null
                    });
                    this.statusMessage = `Attached "${this.selectedId}" calibration preset to active Content Package.`;
                    this.render();
                } else if (action === 'toggle-anim') {
                    this.animating = !this.animating;
                    this.render();
                } else if (action === 'export-json') {
                    const json = this.registry.exportCalibrationJSON();
                    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                        navigator.clipboard.writeText(json).catch(() => {});
                    }
                    this.statusMessage = `Exported calibration JSON (${json.length} chars).`;
                    this.render();
                } else if (action === 'import-json' && typeof window !== 'undefined' && typeof window.prompt === 'function') {
                    const raw = window.prompt('Paste Testbench Calibration JSON:');
                    if (raw) {
                        try {
                            this.registry.importCalibrationJSON(raw);
                            this.statusMessage = 'Imported calibration JSON.';
                            this.render();
                        } catch (e) {
                            this.statusMessage = `Import error: ${e.message}`;
                            this.render();
                        }
                    }
                }
            });
        });
    }

    _mountOrUpdatePreview(container, selected, settings, lastResult) {
        const canvas = container.querySelector('[data-tb-canvas="preview"]');
        if (!canvas || !selected?.buildPreviewScene) return;

        try {
            if (!this._renderer || this._previewCanvas !== canvas) {
                if (this._renderer?.dispose) this._renderer.dispose();
                this._renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true });
                this._renderer.setSize(canvas.width, canvas.height, false);
                this._previewCanvas = canvas;
            }
            if (!this._scene) {
                this._scene = new THREE.Scene();
                this._scene.add(new THREE.AmbientLight(0xffffff, 0.7));
                const dir = new THREE.DirectionalLight(0xd8b236, 1.2);
                dir.position.set(120, 200, 140);
                this._scene.add(dir);
            }
            if (!this._camera) {
                this._camera = new THREE.PerspectiveCamera(55, canvas.width / canvas.height, 0.5, 25000);
            }

            if (this._previewRoot) {
                this._scene.remove(this._previewRoot);
                this._previewRoot = null;
            }

            if (lastResult) {
                this._previewRoot = selected.buildPreviewScene(settings, lastResult);
                if (this._previewRoot) {
                    this._scene.add(this._previewRoot);
                    const box = new THREE.Box3().setFromObject(this._previewRoot);
                    const center = box.getCenter(new THREE.Vector3());
                    const size = box.getSize(new THREE.Vector3()).length() || 100;
                    this._camera.position.set(center.x + size * 0.55, center.y + size * 0.28, center.z + size * 0.55);
                    this._camera.lookAt(center);
                }
            }

            if (this._rafId === null && typeof requestAnimationFrame === 'function') {
                const tick = () => {
                    this._rafId = requestAnimationFrame(tick);
                    if (!this._renderer || !this._scene || !this._camera) return;
                    if (this.animating && this._previewRoot) {
                        const env = this._previewRoot.userData?.env;
                        const geom = this._previewRoot.userData?.geometry;
                        if (env && geom) {
                            env.updateTunnelGeometry(geom, 1 / 60);
                        } else {
                            this._previewRoot.rotation.y += 0.015;
                        }
                    }
                    this._renderer.render(this._scene, this._camera);
                };
                tick();
            } else if (this._renderer && this._scene && this._camera) {
                this._renderer.render(this._scene, this._camera);
            }
        } catch {
            // Headless / WebGL-less contexts ignore GPU setup gracefully
        }
    }
}

export default EngineTestbenchUI;
