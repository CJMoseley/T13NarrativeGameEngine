import Logger from '../../Logger.js';

/**
 * PauseMenu Component
 *
 * Pause overlay providing Resume, Quicksave / Save Slots / Quickload,
 * Settings access (returning back to Pause Menu), 1st/3rd Person Camera toggle,
 * Controls guide, and Quit to Main Menu. Safe in both browser DOM and headless Node tests.
 */
export class PauseMenu {
    constructor(uiManager) {
        this.uiManager = uiManager;
        this.viewManager = uiManager?.viewManager || null;
        this.visible = false;
        this.lastStatusMessage = '';
        this.element = null;

        if (typeof document !== 'undefined' && document?.createElement) {
            this.element = document.createElement('div');
            this.element.id = 'pauseMenu';
            this.element.className = 'menu-container';
            this.element.style.cssText = `
                display: none;
                position: fixed;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(8, 12, 24, 0.94);
                border: 1px solid #35507a;
                color: #eef4ff;
                padding: 24px;
                border-radius: 12px;
                min-width: 320px;
                z-index: 2000;
            `;
            this.init();
            const host = document.getElementById('ui-layer') || document.body;
            host?.appendChild?.(this.element);
        }
    }

    init() {
        if (!this.element) return;
        this.element.innerHTML = `
            <h2 style="margin-top:0;text-align:center;">Paused</h2>
            <p id="pauseStatusBanner" style="min-height:18px;font-size:12px;color:#7ee8fa;text-align:center;"></p>
            <button class="menu-button" id="resumeButton">Resume</button>
            <button class="menu-button" id="quickSaveButton">Quick Save</button>
            <button class="menu-button" id="quickLoadButton">Quick Load</button>
            <button class="menu-button" id="saveSlot1Button">Save Slot 1</button>
            <button class="menu-button" id="loadSlot1Button">Load Slot 1</button>
            <button class="menu-button" id="togglePerspectiveButton">Switch Camera (1st / 3rd Person)</button>
            <button class="menu-button" id="pauseSettingsButton">Settings</button>
            <button class="menu-button" id="pauseControlsButton">Controls</button>
            <button class="menu-button" id="quitButton">Quit to Main Menu</button>
        `;

        this.element.querySelector('#resumeButton')?.addEventListener('click', () => this.resume());
        this.element.querySelector('#quickSaveButton')?.addEventListener('click', () => this.quickSave());
        this.element.querySelector('#quickLoadButton')?.addEventListener('click', () => this.loadSlot('quicksave'));
        this.element.querySelector('#saveSlot1Button')?.addEventListener('click', () => this.saveSlot('slot-1'));
        this.element.querySelector('#loadSlot1Button')?.addEventListener('click', () => this.loadSlot('slot-1'));
        this.element.querySelector('#togglePerspectiveButton')?.addEventListener('click', () => this.togglePerspective());
        this.element.querySelector('#pauseSettingsButton')?.addEventListener('click', () => this.openSettings());
        this.element.querySelector('#pauseControlsButton')?.addEventListener('click', () => this.showControls());
        this.element.querySelector('#quitButton')?.addEventListener('click', () => this.quitToMainMenu());
    }

    _setStatus(msg) {
        this.lastStatusMessage = String(msg || '');
        const banner = this.element?.querySelector?.('#pauseStatusBanner');
        if (banner) banner.textContent = this.lastStatusMessage;
    }

    resume() {
        if (this.viewManager) {
            this.viewManager.isPaused = false;
        }
        this.uiManager?.hidePauseMenu?.();
    }

    saveSlot(slotId = 'slot-1', context = {}) {
        const mgr = this.viewManager?.saveGameManager;
        if (!mgr) {
            this._setStatus('Save manager unavailable.');
            return { ok: false, error: 'NO_SAVE_MANAGER' };
        }
        const res = mgr.saveGame(slotId, {
            campaign: context.campaign || this.viewManager?.activeCampaign || null,
            session: context.session || this.viewManager?.activeSession || null,
            settingsStore: this.viewManager?.settingsStore || null,
            cameraController: this.viewManager?.cameraController || null
        });
        this._setStatus(res.ok ? `Saved '${slotId}' (${res.bytes} B)` : `Save failed: ${res.error}`);
        return res;
    }

    quickSave(context = {}) {
        return this.saveSlot('quicksave', context);
    }

    async loadSlot(slotId = 'slot-1', context = {}) {
        const mgr = this.viewManager?.saveGameManager;
        if (!mgr) {
            this._setStatus('Save manager unavailable.');
            return { ok: false, error: 'NO_SAVE_MANAGER' };
        }
        const res = await mgr.loadGame(slotId, {
            campaign: context.campaign || this.viewManager?.activeCampaign || null,
            session: context.session || this.viewManager?.activeSession || null,
            settingsStore: this.viewManager?.settingsStore || null,
            cameraController: this.viewManager?.cameraController || null
        });
        this._setStatus(res.ok ? `Loaded '${slotId}'` : `Load failed: ${res.error}`);
        return res;
    }

    togglePerspective() {
        const cam = this.viewManager?.currentScene?.cameraController || this.viewManager?.cameraController;
        if (!cam) return { ok: false, error: 'NO_CAMERA_CONTROLLER' };
        const res = cam.togglePerspective();
        this.viewManager?.settingsStore?.updateSettings?.({
            camera: { perspective: res.perspective }
        });
        this._setStatus(`Camera: ${res.perspective === 'first_person' ? '1st Person' : '3rd Person'}`);
        return res;
    }

    openSettings() {
        this.hide();
        this.uiManager?.showSettingsMenu?.({ returnTo: 'pause' });
    }

    showControls() {
        this.uiManager?.showControls?.();
    }

    quitToMainMenu() {
        if (this.viewManager) {
            this.viewManager.isPaused = false;
            this.viewManager.sceneManager?.unloadScene?.();
        }
        this.hide();
        this.uiManager?.showMainMenu?.();
    }

    show() {
        this.visible = true;
        if (this.element) {
            this.element.style.display = 'block';
        }
        Logger.message("PauseMenu shown.");
    }

    hide() {
        this.visible = false;
        if (this.element) {
            this.element.style.display = 'none';
        }
        Logger.message("PauseMenu hidden.");
    }
}
