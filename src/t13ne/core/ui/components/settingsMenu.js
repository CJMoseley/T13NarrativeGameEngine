// src/t13ne/core/ui/components/settingsMenu.js
import { UI } from '../UI.js';
import Logger from '../../Logger.js';
import T13NE from '../../../T13NE.js';
import { Controls, formatBindingDisplay } from '../../Controls.js';

export class SettingsMenu {
    constructor(uiManager, { diegetic = false, showEngineRules = false } = {}) {
        this.uiManager = uiManager;
        this.viewManager = uiManager?.viewManager || null;
        this.diegetic = Boolean(diegetic);
        this.showEngineRules = Boolean(showEngineRules);
        this.element = null;
        this.contentContainer = null;
        this.visible = false;
        this.returnTo = 'main';
        this._capturingTarget = null;
        if (typeof document !== 'undefined' && document?.createElement) {
            this.create();
        }
    }

    create() {
        this.element = UI.CE('div', {
            id: 'settings-menu',
            className: 't13ne-menu',
            style: {
                display: 'none',
                position: 'fixed',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                backgroundColor: 'rgba(8, 12, 24, 0.94)',
                padding: '20px',
                borderRadius: '10px',
                border: '1px solid #35507a',
                color: '#fff',
                minWidth: '520px',
                maxWidth: '92vw',
                maxHeight: '85vh',
                overflowY: 'auto',
                zIndex: '2000'
            }
        });

        const title = UI.CE('h2', { style: { textAlign: 'center', marginBottom: '16px' } }, 'Settings');
        this.element.appendChild(title);

        this.contentContainer = UI.CE('div', { className: 'settings-content' });
        this.element.appendChild(this.contentContainer);

        const actionsRow = UI.CE('div', { style: { display: 'flex', gap: '8px', marginTop: '16px' } });
        const resetControlsBtn = UI.CE('button', {
            className: 'menu-button',
            style: { flex: '1' },
            onclick: () => this.resetControlsOnly()
        }, 'Reset Controls');
        const resetBtn = UI.CE('button', {
            className: 'menu-button',
            style: { flex: '1' },
            onclick: () => this.resetDefaults()
        }, 'Reset All Defaults');
        const closeBtn = UI.CE('button', {
            className: 'menu-button',
            style: { flex: '1' },
            onclick: () => this.close()
        }, 'Back');
        actionsRow.appendChild(resetControlsBtn);
        actionsRow.appendChild(resetBtn);
        actionsRow.appendChild(closeBtn);
        this.element.appendChild(actionsRow);

        document.body?.appendChild?.(this.element);
    }

    getControlsManager() {
        return this.viewManager?.controlsManager || Controls;
    }

    getSettings() {
        if (this.viewManager?.settingsStore) {
            return this.viewManager.settingsStore.getSettings();
        }
        return T13NE.getConfig();
    }

    _applyStore() {
        if (!this.viewManager?.settingsStore) return;
        this.viewManager.settingsStore.applyToSystems({
            cameraController: this.viewManager?.currentScene?.cameraController || this.viewManager?.cameraController || null,
            performanceGovernor: this.viewManager?.currentScene?.performanceGovernor || this.viewManager?.performanceGovernor || null,
            voipManager: this.uiManager?.gameEngine?.voipManager || null,
            controlsManager: this.getControlsManager(),
            yarnTellerRegistry: this.viewManager?.yarnTellerRegistry || null,
            viewManager: this.viewManager,
            t13ne: T13NE
        });
    }

    updateSettings(partial) {
        if (this.viewManager?.settingsStore) {
            const updated = this.viewManager.settingsStore.updateSettings(partial);
            this._applyStore();
            return updated;
        }
        T13NE.setConfig(partial);
        return partial;
    }

    rebindControl(actionId, slot, rawBinding = null) {
        const ctrls = this.getControlsManager();
        const res = ctrls.rebindAction(actionId, slot, rawBinding, { resolveConflict: 'swap' });
        if (res.ok) {
            this.updateSettings({
                controls: {
                    bindings: ctrls.serializeBindings(),
                    replaceBindings: true
                }
            });
            if (this.element) this.renderContent();
        }
        return res;
    }

    resetControlsOnly() {
        const ctrls = this.getControlsManager();
        ctrls.cancelCapture();
        this._capturingTarget = null;
        ctrls.resetAllBindings();
        if (this.viewManager?.settingsStore) {
            this.viewManager.settingsStore.resetControlBindings();
            this._applyStore();
        }
        if (this.element) this.renderContent();
        Logger.message('SettingsMenu: Control bindings reset to defaults.');
    }

    resetDefaults() {
        const ctrls = this.getControlsManager();
        ctrls.cancelCapture();
        this._capturingTarget = null;
        ctrls.resetAllBindings();
        if (this.viewManager?.settingsStore) {
            this.viewManager.settingsStore.resetDefaults();
            this._applyStore();
        }
        if (this.element) this.renderContent();
        Logger.message('SettingsMenu: Reset all settings to defaults.');
    }

    show({ returnTo = 'main' } = {}) {
        this.returnTo = returnTo === 'pause' ? 'pause' : 'main';
        this.visible = true;
        if (this.element) {
            this.renderContent();
            this.element.style.display = 'block';
        }
    }

    hide() {
        this.getControlsManager().cancelCapture();
        this._capturingTarget = null;
        this.visible = false;
        if (this.element) {
            this.element.style.display = 'none';
        }
    }

    close() {
        this.hide();
        if (this.returnTo === 'pause') {
            this.uiManager?.showPauseMenu?.();
        } else {
            this.uiManager?.showMainMenu?.();
        }
    }

    _startCapture(actionId, slot) {
        const ctrls = this.getControlsManager();
        ctrls.cancelCapture();
        this._capturingTarget = `${actionId}:${slot}`;
        if (this.element) this.renderContent();
        ctrls.startCapture(actionId, slot, (result) => {
            this._capturingTarget = null;
            if (result?.ok) {
                this.updateSettings({
                    controls: {
                        bindings: ctrls.serializeBindings(),
                        replaceBindings: true
                    }
                });
            }
            if (this.element) this.renderContent();
        });
    }

    renderContent() {
        if (!this.contentContainer) return;
        this.contentContainer.innerHTML = '';
        const settings = this.getSettings();
        const cam = settings.camera || {};
        const perf = settings.performance || {};
        const audio = settings.audio || {};
        const controls = settings.controls || {};
        const profile = settings.profile || {};
        const galaxy = settings.galaxy || {};
        const graphics = settings.graphics || {};

        // --- Pilot Callsign & Galaxy Sector ---
        this.contentContainer.appendChild(UI.CE('h3', {}, 'Pilot Callsign & Galaxy Sector'));
        const pilotRow = UI.CE('div', { style: { marginBottom: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' } });
        pilotRow.appendChild(UI.CE('label', { style: { flex: '1' } }, 'Pilot Name / Callsign'));
        const pilotInput = UI.CE('input', {
            type: 'text',
            value: String(profile.pilotName || ''),
            placeholder: 'Enter Pilot Callsign...',
            style: { flex: '1.3', marginLeft: '10px', padding: '4px' },
            onchange: (e) => this.updateSettings({ profile: { pilotName: e.target.value } })
        });
        pilotRow.appendChild(pilotInput);
        this.contentContainer.appendChild(pilotRow);

        this.addSelect('Galaxy Sector Mode', galaxy.mode || 'canonical', [
            { value: 'canonical', label: 'Shared Canonical Galaxy (Default)' },
            { value: 'custom', label: 'Custom Seeded Galaxy' }
        ], (val) => {
            if (val === 'canonical') {
                this.updateSettings({ galaxy: { mode: 'canonical', seed: 'wormhole-galaxy' } });
            } else {
                const nextSeed = galaxy.seed && galaxy.seed !== 'wormhole-galaxy' ? galaxy.seed : `sector-${Date.now().toString(36).slice(-5)}`;
                this.updateSettings({ galaxy: { mode: 'custom', seed: nextSeed } });
            }
            if (this.element) this.renderContent();
        });

        const seedRow = UI.CE('div', { style: { marginBottom: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } });
        seedRow.appendChild(UI.CE('label', { style: { flex: '1' } }, 'Galaxy Sector Seed'));
        const seedInput = UI.CE('input', {
            type: 'text',
            value: String(galaxy.seed || 'wormhole-galaxy'),
            disabled: galaxy.mode === 'canonical',
            style: { flex: '1', padding: '4px' },
            onchange: (e) => this.updateSettings({ galaxy: { mode: 'custom', seed: e.target.value } })
        });
        const randSeedBtn = UI.CE('button', {
            className: 'menu-button',
            style: { padding: '4px 8px', fontSize: '11px' },
            onclick: () => {
                this.viewManager?.settingsStore?.randomizeGalaxySeed?.();
                this._applyStore();
                if (this.element) this.renderContent();
            }
        }, 'New Galaxy');
        seedRow.appendChild(seedInput);
        seedRow.appendChild(randSeedBtn);
        this.contentContainer.appendChild(seedRow);

        // --- Camera & Perspective ---
        this.contentContainer.appendChild(UI.CE('h3', {}, 'Camera & View'));
        this.addSelect('Default Perspective', cam.perspective || 'third_person', [
            { value: 'third_person', label: '3rd Person' },
            { value: 'first_person', label: '1st Person' }
        ], (val) => this.updateSettings({ camera: { perspective: val } }));

        this.addSlider('Horizontal FOV Base (deg)', cam.baseFov ?? 95, (val) => {
            this.updateSettings({ camera: { baseFov: val } });
        }, 70, 120, 1);

        this.addToggle('Species-Linked Optical FOV', cam.speciesLinkedFov !== false, (checked) => {
            this.updateSettings({ camera: { speciesLinkedFov: checked } });
        });

        this.addSlider('FOV Adjustment (%)', cam.fovPercent ?? 100, (val) => {
            this.updateSettings({ camera: { fovPercent: val } });
        }, 70, 150, 5);

        this.addSlider('Flight Acceleration FOV Scaling', cam.accelFovScale ?? 1.0, (val) => {
            this.updateSettings({ camera: { accelFovScale: val } });
        }, 0, 2.0, 0.1);

        this.addToggle('Invert Look Y', Boolean(cam.invertY), (checked) => {
            this.updateSettings({ camera: { invertY: checked }, controls: { invertY: checked } });
        });

        // --- Performance & FPS Governor ---
        this.contentContainer.appendChild(UI.CE('hr', { style: { margin: '12px 0', borderColor: '#444' } }));
        this.contentContainer.appendChild(UI.CE('h3', {}, 'Performance & FPS Governor'));

        this.addSelect('Target Frame Rate', String(perf.targetFps ?? 60), [
            { value: '60', label: '60 FPS (Nominal Full Systems)' },
            { value: '45', label: '45 FPS (Balanced)' },
            { value: '30', label: '30 FPS (Base Operations Limit)' },
            { value: '15', label: '15 FPS (Survival Floor)' }
        ], (val) => this.updateSettings({ performance: { targetFps: Number(val) } }));

        this.addToggle('Low-FPS Non-Critical Subsystem Shedding', perf.diegeticDegradation !== false, (checked) => {
            this.updateSettings({ performance: { diegeticDegradation: checked } });
        });

        this.addSlider('Max Pixel Ratio', perf.maxPixelRatio ?? 2.0, (val) => {
            this.updateSettings({ performance: { maxPixelRatio: val } });
        }, 0.5, 2.5, 0.25);

        // --- Display, Shaders & Resolution Scaling ---
        this.contentContainer.appendChild(UI.CE('hr', { style: { margin: '12px 0', borderColor: '#444' } }));
        this.contentContainer.appendChild(UI.CE('h3', {}, 'Display & Shader Mode'));

        this.addSelect('Visual Shader Mode', graphics.shaderMode || 'cel_cartoon', [
            { value: 'cel_cartoon', label: 'Saturday Morning Cel-Shaded Cartoon' },
            { value: 'synthwave_glow', label: 'Synthwave Neon Grid' },
            { value: 'reflective_scifi', label: 'Traditional Reflective Sci-Fi' },
            { value: 'flat_retro', label: 'PS1/PS2 Low-Poly Lambert' },
            { value: 'wireframe_sim', label: 'Vector Wireframe Simulator' }
        ], (val) => this.updateSettings({ graphics: { shaderMode: val } }));

        this.addSelect('360 deg Panoramic Vision Mode', graphics.panoramicMode || 'multi_eye', [
            { value: 'multi_eye', label: 'Multi-Eye Perceptual Matrix (Spider/Insectoid Default)' },
            { value: 'cylindrical_360', label: 'Seamless 360 deg Cylindrical Shader' }
        ], (val) => this.updateSettings({ graphics: { panoramicMode: val } }));

        this.addSelect('Internal Render Resolution Scale', String(graphics.renderScale ?? 1.0), [
            { value: '1', label: '100% Native Resolution' },
            { value: '0.75', label: '75% Scaled Canvas' },
            { value: '0.67', label: '67% Performance Scaled' },
            { value: '0.5', label: '50% Quarter-Pixel Retro Scale' },
            { value: '0.33', label: '33% Ultra-Fast Miniature Scale' }
        ], (val) => this.updateSettings({ graphics: { renderScale: Number(val) } }));

        this.addSelect('Canvas Upscale Filter', graphics.upscaleFilter || 'smooth', [
            { value: 'smooth', label: 'Smooth Bilinear Upscale' },
            { value: 'pixelated', label: 'Crisp Retro Pixel Scaling' }
        ], (val) => this.updateSettings({ graphics: { upscaleFilter: val } }));

        this.addToggle('Dynamic Resolution Scaling (FPS Governor)', graphics.dynamicResolution !== false, (checked) => {
            this.updateSettings({ graphics: { dynamicResolution: checked } });
        });

        this.addSlider('Sub-Viewport Monitor Scale', graphics.subViewportScale ?? 0.5, (val) => {
            this.updateSettings({ graphics: { subViewportScale: val } });
        }, 0.25, 1.0, 0.05);

        // --- Audio & VOIP Settings ---
        this.contentContainer.appendChild(UI.CE('hr', { style: { margin: '12px 0', borderColor: '#444' } }));
        this.contentContainer.appendChild(UI.CE('h3', {}, 'Audio & VOIP'));

        this.addSlider('Master Volume', audio.masterVolume ?? 0.75, (val) => this.updateSettings({ audio: { masterVolume: val } }));
        this.addSlider('Music Volume', audio.musicVolume ?? 0.8, (val) => this.updateSettings({ audio: { musicVolume: val } }));
        this.addSlider('SFX Volume', audio.sfxVolume ?? 1.0, (val) => this.updateSettings({ audio: { sfxVolume: val } }));
        this.addSlider('Dialogue Volume', audio.dialogueVolume ?? 1.0, (val) => this.updateSettings({ audio: { dialogueVolume: val } }));
        this.addSlider('VOIP Volume', audio.voipVolume ?? 1.0, (val) => this.updateSettings({ audio: { voipVolume: val } }));
        this.addToggle('VOIP Accessibility Dry Bypass', Boolean(audio.voipAccessibilityBypass), (checked) => {
            this.updateSettings({ audio: { voipAccessibilityBypass: checked } });
        });

        // --- Controls & Keybindings ---
        this.contentContainer.appendChild(UI.CE('hr', { style: { margin: '12px 0', borderColor: '#444' } }));
        this.contentContainer.appendChild(UI.CE('h3', {}, 'Controls & Sensitivity'));

        this.addSlider('Rotation Speed', controls.rotateSpeed ?? 2.0, (val) => this.updateSettings({ controls: { rotateSpeed: val } }), 0.1, 5.0, 0.1);
        this.addSlider('Zoom Speed', controls.zoomSpeed ?? 1.2, (val) => this.updateSettings({ controls: { zoomSpeed: val } }), 0.1, 5.0, 0.1);
        this.addSlider('Pan Speed', controls.panSpeed ?? 0.8, (val) => this.updateSettings({ controls: { panSpeed: val } }), 0.1, 5.0, 0.1);
        this.addSlider('Mouse Sensitivity', controls.mouseSensitivity ?? 1.0, (val) => this.updateSettings({ controls: { mouseSensitivity: val } }), 0.1, 4.0, 0.05);
        this.addSlider('Gamepad Deadzone', controls.gamepadDeadzone ?? 0.15, (val) => this.updateSettings({ controls: { gamepadDeadzone: val } }), 0.02, 0.5, 0.01);
        this.addToggle('Invert Look X', Boolean(controls.invertX), (checked) => this.updateSettings({ controls: { invertX: checked } }));

        const ctrls = this.getControlsManager();
        const defs = ctrls.getActionDefinitions({ diegetic: this.diegetic });
        const byCat = new Map();
        for (const def of defs) {
            if (!byCat.has(def.category)) byCat.set(def.category, []);
            byCat.get(def.category).push(def);
        }

        for (const [category, items] of byCat.entries()) {
            this.contentContainer.appendChild(UI.CE('h4', { style: { marginTop: '10px', marginBottom: '6px', color: '#8bd0ff' } }, category));
            for (const item of items) {
                this.addRebindRow(item);
            }
        }

        // --- Story Modules Settings ---
        const registry = this.viewManager?.yarnTellerRegistry;
        if (registry?.getDiegeticSettingsView) {
            this.contentContainer.appendChild(UI.CE('hr', { style: { margin: '12px 0', borderColor: '#444' } }));
            this.contentContainer.appendChild(UI.CE('h3', {}, 'Story Module Settings'));
            for (const mod of registry.getDiegeticSettingsView()) {
                this.contentContainer.appendChild(UI.CE('h4', { style: { marginTop: '8px', marginBottom: '4px', color: '#ffd280' } }, mod.playerDisplayName));
                for (const field of (mod.fields || [])) {
                    const currentVal = mod.values?.[field.key];
                    if (field.type === 'toggle') {
                        this.addToggle(field.label, Boolean(currentVal), (checked) => {
                            registry.updateModuleSettings(mod.id, { [field.key]: checked });
                            this.updateSettings({ modules: { [mod.id]: { [field.key]: checked } } });
                        });
                    } else if (field.type === 'select') {
                        this.addSelect(field.label, String(currentVal ?? field.default), field.options || [], (val) => {
                            registry.updateModuleSettings(mod.id, { [field.key]: val });
                            this.updateSettings({ modules: { [mod.id]: { [field.key]: val } } });
                        });
                    }
                }
            }
        }

        const voipManager = this.uiManager?.gameEngine?.voipManager;
        if (voipManager && voipManager.remoteStreams?.size > 0) {
            this.contentContainer.appendChild(UI.CE('hr', { style: { margin: '12px 0', borderColor: '#444' } }));
            this.contentContainer.appendChild(UI.CE('h3', {}, 'Peer VOIP Levels'));
            voipManager.remoteStreams.forEach((remote, peerId) => {
                const currentVol = remote.audio ? remote.audio.volume : 1.0;
                this.addSlider(`Player: ${peerId.substring(0, 8)}...`, currentVol, (val) => {
                    voipManager.setPeerVolume(peerId, val);
                });
            });
        }
    }

    addRebindRow(item) {
        const row = UI.CE('div', {
            'data-action-id': item.id,
            style: {
                display: 'grid',
                gridTemplateColumns: '1.6fr 1fr 1fr 1fr auto',
                gap: '6px',
                alignItems: 'center',
                marginBottom: '6px',
                fontSize: '12px'
            }
        });
        row.appendChild(UI.CE('span', {}, item.label));

        for (const [slot, disp] of [['primary', item.primaryDisplay], ['secondary', item.secondaryDisplay], ['gamepad', item.gamepadDisplay]]) {
            const isCapturing = this._capturingTarget === `${item.id}:${slot}`;
            const btn = UI.CE('button', {
                className: 'menu-button rebind-button',
                style: {
                    padding: '4px 6px',
                    fontSize: '11px',
                    border: isCapturing ? '1px solid #ffd447' : '1px solid #446'
                },
                onclick: () => this._startCapture(item.id, slot)
            }, isCapturing ? 'Press key...' : (disp || formatBindingDisplay(null)));
            row.appendChild(btn);
        }

        const resetBtn = UI.CE('button', {
            className: 'menu-button',
            style: { padding: '4px 6px', fontSize: '11px' },
            onclick: () => {
                const ctrls = this.getControlsManager();
                ctrls.resetAction(item.id);
                this.updateSettings({
                    controls: {
                        bindings: ctrls.serializeBindings(),
                        replaceBindings: true
                    }
                });
                if (this.element) this.renderContent();
            }
        }, 'Reset');
        row.appendChild(resetBtn);

        this.contentContainer.appendChild(row);
    }

    addSelect(label, value, options, onChange) {
        const container = UI.CE('div', { style: { marginBottom: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' } });
        const labelEl = UI.CE('label', { style: { flex: '1' } }, label);
        const select = UI.CE('select', {
            style: { flex: '1.3', marginLeft: '10px', padding: '4px' },
            onchange: (e) => onChange(e.target.value)
        });
        for (const opt of options) {
            const o = UI.CE('option', { value: String(opt.value) }, opt.label);
            if (String(opt.value) === String(value)) o.selected = true;
            select.appendChild(o);
        }
        container.appendChild(labelEl);
        container.appendChild(select);
        this.contentContainer.appendChild(container);
    }

    addToggle(label, checked, onChange) {
        const container = UI.CE('div', { style: { marginBottom: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' } });
        const labelEl = UI.CE('label', { style: { flex: '1' } }, label);
        const box = UI.CE('input', {
            type: 'checkbox',
            onchange: (e) => onChange(Boolean(e.target.checked))
        });
        box.checked = Boolean(checked);
        container.appendChild(labelEl);
        container.appendChild(box);
        this.contentContainer.appendChild(container);
    }

    addSlider(label, value, onChange, min = 0, max = 1, step = 0.01) {
        const container = UI.CE('div', { style: { marginBottom: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' } });
        const labelEl = UI.CE('label', { style: { flex: '1' } }, label);
        const slider = UI.CE('input', {
            type: 'range',
            min: min.toString(),
            max: max.toString(),
            step: step.toString(),
            value: value.toString(),
            style: { flex: '1.5', margin: '0 10px' },
            oninput: (e) => onChange(parseFloat(e.target.value))
        });
        container.appendChild(labelEl);
        container.appendChild(slider);
        this.contentContainer.appendChild(container);
    }
}
