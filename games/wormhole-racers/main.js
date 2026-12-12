import { QuickPlayController } from '../../src/t13ne/games/wormhole-racers/QuickPlayController.js';
import { YarnTellerRegistry } from '../../src/t13ne/games/wormhole-racers/YarnTellerRegistry.js';
import { TheRookieSession } from '../../src/t13ne/games/wormhole-racers/TheRookieModule.js';
import { LeagueDirectory } from '../../src/t13ne/games/wormhole-racers/LeagueDirectory.js';
import { LeagueSimulatorController } from '../../src/t13ne/games/wormhole-racers/LeagueSimulatorController.js';
import { MultiplayerLobbyController } from '../../src/t13ne/games/wormhole-racers/MultiplayerLobbyController.js';
import { WormholePsychosocialAdapter } from '../../src/t13ne/games/wormhole-racers/WormholePsychosocialAdapter.js';
import { WormholeWarpMonsterController } from '../../src/t13ne/games/wormhole-racers/WormholeWarpMonsters.js';
import { WormholePilotIdentity } from '../../src/t13ne/games/wormhole-racers/WormholePilotIdentity.js';
import { PlayerCharacterGenerator } from '../../src/t13ne/games/wormhole-racers/PlayerCharacterGenerator.js';
import { PLAYER_DEFAULT_CREW_ROSTER } from '../../src/t13ne/games/wormhole-racers/aiRosterDefaults.js';
import { Controls } from '../../src/t13ne/core/Controls.js';
import { GameSettingsStore } from '../../src/t13ne/core/GameSettingsStore.js';
import { SaveGameManager } from '../../src/t13ne/core/SaveGameManager.js';
import { SettingsMenu } from '../../src/t13ne/core/ui/components/settingsMenu.js';
import { EventBus } from '../../src/t13ne/core/EventBus.js';
import { IntroSoundtrackEngine } from '../../src/t13ne/games/wormhole-racers/IntroSoundtrackEngine.js';

const BASE_TITLE_ITEMS = Object.freeze(['rookie', 'quickplay', 'simulator', 'multiplayer', 'settings']);
const CAREER_TITLE_ITEMS = Object.freeze(['leagues', 'stories', 'save_load']);

function formatOrdinal(n) {
    const num = Math.max(1, Math.trunc(Number(n) || 1));
    const mod100 = num % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
    const mod10 = num % 10;
    return mod10 === 1 ? `${num}st` : mod10 === 2 ? `${num}nd` : mod10 === 3 ? `${num}rd` : `${num}th`;
}

export class WormholeRacersTitleApp {
    constructor(options = {}) {
        this.settingsStore = new GameSettingsStore();
        this.saveGameManager = new SaveGameManager();
        this.yarnTellerRegistry = new YarnTellerRegistry();
        this.controlsManager = Controls;
        this.psychosocial = new WormholePsychosocialAdapter();
        this.warpThreats = new WormholeWarpMonsterController();

        this.viewManager = options.viewManager || null;
        this.introAudio = options.introAudio || new IntroSoundtrackEngine({ settingsStore: this.settingsStore });
        this.t13Booted = false;
        this._bootPromise = null;
        this.bootError = null;

        this.settingsStore.applyToSystems({
            controlsManager: this.controlsManager,
            yarnTellerRegistry: this.yarnTellerRegistry,
            viewManager: this.viewManager
        });

        const s = this.settingsStore.getSettings();
        this.pilotName = s.profile?.pilotName || 'Rookie Pilot';
        this.galaxySeed = s.galaxy?.seed || 'wormhole-galaxy';
        this.localRoleId = options.localRoleId || 'pilot';
        this.raceMode = options.raceMode || 'wormhole';
        this.difficulty = options.difficulty || 'pro';
        this.allowWeapons = options.allowWeapons !== undefined ? Boolean(options.allowWeapons) : true;
        this.lastQuickPlayOptions = null;
        this.shaderMode = s.graphics?.shaderMode || 'cel_cartoon';
        this.renderScale = s.graphics?.renderScale || 1.0;

        this.characterGenerator = new PlayerCharacterGenerator({ galaxySeed: this.galaxySeed });
        this.playerProfile = this.characterGenerator.createCharacterProfile({
            callsign: this.pilotName,
            speciesId: s.profile?.speciesId || 'SPECIES_HUMANS',
            skinToneId: s.profile?.skinToneId || 'terran_medium',
            homePlanetId: s.profile?.homePlanetId || null,
            startingRoleId: this.localRoleId,
            galaxySeed: this.galaxySeed,
            preferReducedDual: Boolean(s.profile?.preferReducedDual)
        });
        this.pilotIdentity = this.playerProfile.pilotIdentity;
        this.leagueDirectory = LeagueDirectory.fromGalaxySeed(this.galaxySeed, 4);
        this.quickPlay = new QuickPlayController({ defaultPerspective: s.camera.perspective });
        this.simulator = new LeagueSimulatorController();
        this.lobby = new MultiplayerLobbyController();
        this.rookieSession = null;
        this.introSkipped = false;
        this._menuActive = false;
        this._activeDrawerId = null;
        this._toastTimer = null;
        this.careerUnlocked = Boolean(options.careerUnlocked);

        this.settingsMenu = new SettingsMenu({
            viewManager: {
                settingsStore: this.settingsStore,
                controlsManager: this.controlsManager,
                yarnTellerRegistry: this.yarnTellerRegistry,
                renderStyleManager: this.viewManager?.renderStyleManager || null,
                viewportManager: this.viewManager?.viewportManager || null,
                renderer: this.viewManager?.renderer || null,
                applyGraphicsSettings: (gfx) => this.viewManager?.applyGraphicsSettings?.(gfx),
                resizeRenderer: (w, h) => this.viewManager?.resizeRenderer?.(w, h)
            },
            showMainMenu: () => {
                if (!this.getActiveRaceScene()) this._setShellVisible(true);
            },
            showPauseMenu: () => {
                this._setPauseOverlayVisible(true);
            }
        }, { diegetic: true, showEngineRules: false });

        EventBus.on('settings:updated', (nextSettings) => {
            if (nextSettings?.audio) {
                this.introAudio?.applyAudioSettings?.(nextSettings.audio);
            }
            const activeScene = this.getActiveRaceScene();
            if (activeScene && nextSettings) {
                activeScene.raceAudio?.applyAudioSettings?.(nextSettings.audio);
                this.settingsStore.applyToSystems({
                    cameraController: activeScene.cameraController,
                    performanceGovernor: activeScene.performanceGovernor,
                    controlsManager: this.controlsManager,
                    yarnTellerRegistry: this.yarnTellerRegistry,
                    viewManager: this.viewManager
                });
            }
        });
    }

    getActiveRaceScene() {
        const vmScene = this.viewManager?.currentScene;
        if (vmScene && vmScene.playerFlight) return vmScene;
        return this.quickPlay?.activeRaceScene || null;
    }

    _setShellVisible(visible) {
        if (typeof document === 'undefined') return;
        const shell = document.querySelector('.wr-shell');
        if (shell) shell.style.display = visible ? 'block' : 'none';
    }

    _setRaceHudVisible(visible) {
        if (typeof document === 'undefined') return;
        const hud = document.getElementById('race-hud-overlay');
        if (hud) hud.style.display = visible ? 'block' : 'none';
    }

    _setPauseOverlayVisible(visible) {
        if (typeof document === 'undefined') return;
        const modal = document.getElementById('race-pause-overlay');
        if (modal) modal.style.display = visible ? 'flex' : 'none';
    }

    _setFinishOverlayVisible(visible) {
        if (typeof document === 'undefined') return;
        const modal = document.getElementById('race-finish-overlay');
        if (modal) modal.style.display = visible ? 'flex' : 'none';
    }

    toggleRacePause(force = null) {
        const scene = this.getActiveRaceScene();
        if (!scene) return false;
        const paused = scene.togglePause ? scene.togglePause(force) : Boolean(force);
        this._setPauseOverlayVisible(paused);
        return paused;
    }

    _showFinishOverlay(snapshot) {
        if (!snapshot) return;
        this._setPauseOverlayVisible(false);
        if (typeof document === 'undefined') return;
        const standings = Array.isArray(snapshot.standings) ? snapshot.standings : [];
        const place = Math.max(1, standings.findIndex(s => s.isPlayer) + 1);
        const headline = document.getElementById('finish-headline');
        const timeEl = document.getElementById('finish-time');
        const listEl = document.getElementById('finish-standings');
        if (headline) headline.textContent = `Finish: ${formatOrdinal(place)} Place`;
        if (timeEl) timeEl.textContent = `Elapsed Time: ${Number(snapshot.elapsedRaceTime || 0).toFixed(2)}s | Mode: ${snapshot.raceMode}`;
        if (listEl) {
            listEl.textContent = standings
                .map((s, idx) => `${formatOrdinal(idx + 1)}  ${s.pilotName || s.name}  (${s.finished ? `${Number(s.finishTime || 0).toFixed(2)}s` : `${Math.round((s.u || 0) * 100)}%`})`)
                .join('\n');
        }
        this._setFinishOverlayVisible(true);
    }

    _renderHudSnapshot(snapshot) {
        if (typeof document === 'undefined' || !snapshot) return;
        const tel = snapshot.playerTelemetry || {};
        const standings = Array.isArray(snapshot.standings) ? snapshot.standings : [];
        const place = Math.max(1, standings.findIndex(s => s.isPlayer) + 1);
        const pct = Math.min(100, Math.max(0, Math.round((tel.u || 0) * 100)));
        const speed = Math.round(tel.forwardSpeed || 0);
        const tuning = Array.isArray(tel.engineTuning) ? tel.engineTuning.join('/') : '1/1';
        const slidePct = Math.round((tel.slideCharge || 0) * 100);
        const fuelPct = Math.round(tel.fuelLevel ?? 100);
        const inputTag = snapshot.gamepadConnected ? 'Gamepad' : 'KB+M';
        const countdownNote = snapshot.phase === 'countdown'
            ? `LAUNCH IN ${Math.ceil(snapshot.countdownRemaining || 0)} | `
            : '';

        const placeBigEl = document.getElementById('hud-place-big');
        if (placeBigEl) placeBigEl.textContent = `${formatOrdinal(place)} / ${Math.max(1, standings.length)}`;
        const speedBigEl = document.getElementById('hud-speed-big');
        if (speedBigEl) speedBigEl.textContent = `${speed} m/s`;
        const progFillEl = document.getElementById('hud-progress-fill');
        if (progFillEl) progFillEl.style.width = `${pct}%`;

        const countdownBanner = document.getElementById('hud-countdown-banner');
        if (countdownBanner) {
            if (snapshot.phase === 'countdown') {
                countdownBanner.style.display = 'block';
                countdownBanner.textContent = String(Math.max(1, Math.ceil(snapshot.countdownRemaining || 1)));
            } else {
                countdownBanner.style.display = 'none';
            }
        }

        const speedArc = document.getElementById('hud-arc-speed');
        if (speedArc) {
            const frac = Math.min(1, Math.max(0, speed / 420));
            speedArc.setAttribute('stroke-dashoffset', String((1 - frac) * 190));
        }
        const shieldArc = document.getElementById('hud-arc-shield');
        if (shieldArc) {
            const shieldFrac = tel.shieldCompressed ? Math.min(1, (tel.slideCharge || 0.25)) : Math.min(1, tel.harmonyScore ?? 1);
            shieldArc.setAttribute('stroke-dashoffset', String((1 - shieldFrac) * 190));
            shieldArc.setAttribute('stroke', tel.inHarmony === false ? '#ff595e' : (tel.shieldCompressed ? '#ffbe0b' : '#38e8ff'));
        }
        const fuelArc = document.getElementById('hud-arc-fuel');
        if (fuelArc) {
            fuelArc.setAttribute('stroke-dashoffset', String((1 - Math.min(1, Math.max(0, fuelPct / 100))) * 120));
        }
        const reticleEl = document.getElementById('hud-target-reticle');
        if (reticleEl) {
            reticleEl.classList.toggle('locked', Boolean(snapshot.targetLock));
        }

        const oscLabel = document.getElementById('hud-osc-label');
        if (oscLabel) {
            const wMode = snapshot.musicCue?.mode || tel.engineMode || 'Ionian';
            oscLabel.textContent = `Harmonic Scope • ${wMode} (${tuning})`;
        }
        const oscCanvas = document.getElementById('hud-oscilloscope');
        if (oscCanvas && typeof oscCanvas.getContext === 'function') {
            const ctx2d = oscCanvas.getContext('2d');
            if (ctx2d) {
                const w = oscCanvas.width;
                const h = oscCanvas.height;
                ctx2d.clearRect(0, 0, w, h);
                const phaseT = (snapshot.elapsedRaceTime || 0) * 6.0;
                const engRatio = Array.isArray(tel.engineTuning) && tel.engineTuning[1] > 0
                    ? tel.engineTuning[0] / tel.engineTuning[1]
                    : 1.0;

                // Wormhole wave (cyan)
                ctx2d.strokeStyle = '#38e8ff';
                ctx2d.lineWidth = 1.8;
                ctx2d.beginPath();
                for (let x = 0; x <= w; x += 3) {
                    const y = h * 0.5 + Math.sin((x / w) * Math.PI * 4 + phaseT) * (h * 0.32);
                    if (x === 0) ctx2d.moveTo(x, y); else ctx2d.lineTo(x, y);
                }
                ctx2d.stroke();

                // Ship Engine wave (gold when harmonious, red when discordant)
                ctx2d.strokeStyle = tel.inHarmony === false ? '#ff595e' : '#ffd166';
                ctx2d.lineWidth = 1.6;
                ctx2d.beginPath();
                for (let x = 0; x <= w; x += 3) {
                    const y = h * 0.5 + Math.sin((x / w) * Math.PI * 4 * engRatio + phaseT) * (h * 0.28);
                    if (x === 0) ctx2d.moveTo(x, y); else ctx2d.lineTo(x, y);
                }
                ctx2d.stroke();
            }
        }

        const telemetryEl = document.getElementById('race-hud-telemetry');
        if (telemetryEl) {
            telemetryEl.textContent =
                `${countdownNote}${formatOrdinal(place)}/${Math.max(1, standings.length)} | ${pct}% | ${speed} m/s | ` +
                `Mode: ${tel.engineMode || 'Ionian'} (${tuning}) | Slide: ${slidePct}% | ` +
                `Fuel: ${fuelPct}%${tel.scoopActive ? ' [SCOOP]' : ''} | Station: ${snapshot.localRoleId} | ${inputTag}`;
        }

        const subEl = document.getElementById('race-hud-subsystems');
        if (subEl && Array.isArray(snapshot.playerSubsystems)) {
            subEl.innerHTML = snapshot.playerSubsystems
                .filter(s => s.present)
                .map(s => `<span class="wr-pill ${String(s.status).toLowerCase()}">${s.label}: ${s.status}</span>`)
                .join('');
        }

        const sysBtn = document.getElementById('btn-hud-target-sys');
        if (sysBtn && snapshot.targetLock) {
            sysBtn.textContent = `Aim: ${snapshot.targetLock.targetSystem || 'auto'}`;
        }
        const camBtn = document.getElementById('btn-hud-perspective');
        if (camBtn) {
            camBtn.textContent = snapshot.perspective === 'first_person' ? 'Cam: 1st (V)' : 'Cam: 3rd (V)';
        }

        const lockEl = document.getElementById('race-hud-target-lock');
        if (lockEl) {
            const lk = snapshot.targetLock;
            lockEl.textContent = lk
                ? `Lock: ${lk.pilotName} (${lk.rangeMeters}m ${lk.ahead ? 'Ahead' : 'Aft'}) | Aim: ${lk.targetSystem} | Shield: ${lk.shieldStatus}`
                : (snapshot.allowWeapons ? 'Scanning Targets...' : 'Non-Combat Circuit (Disruptor Active)');
        }

        const combatEl = document.getElementById('race-hud-combat');
        if (combatEl) {
            combatEl.textContent = snapshot.lastCombatCue?.message || (snapshot.allowWeapons ? 'Weapons Armed' : 'Disruptor Standby');
        }

        const commsEl = document.getElementById('race-hud-comms');
        if (commsEl) {
            const cw = snapshot.commsWindow;
            const latest = Array.isArray(snapshot.recentComms) && snapshot.recentComms.length
                ? snapshot.recentComms[snapshot.recentComms.length - 1]
                : null;
            const msg = cw?.channel?.text || latest?.text;
            const speaker = cw?.channel?.speakerName || latest?.speakerName;
            commsEl.textContent = msg ? `${speaker ? `${speaker}: ` : ''}${msg}` : 'Channel Clear';
        }
    }

    rematchActiveRace() {
        this._setPauseOverlayVisible(false);
        this._setFinishOverlayVisible(false);
        return this.launchQuickPlay(this.lastQuickPlayOptions || {});
    }

    _openMenuDrawer(drawerId = null) {
        if (typeof document === 'undefined') return null;
        const drawers = document.querySelectorAll('.wr-drawer');
        const nextId = drawerId && this._activeDrawerId === drawerId ? null : drawerId;
        this._activeDrawerId = nextId || null;
        drawers.forEach((el) => {
            el.style.display = (nextId && el.id === nextId) ? 'block' : 'none';
        });
        document.getElementById('btn-race-setup')?.classList.toggle('active', nextId === 'race-setup-drawer');
        document.getElementById('btn-new-game')?.classList.toggle('active', nextId === 'character-generator-panel');
        document.getElementById('btn-settings')?.classList.toggle('active', nextId === 'display-settings-drawer');
        this.introAudio?.setMenuMode?.(true, nextId);
        if (nextId) this.introAudio?.playMenuCue?.('drawer');
        return this._activeDrawerId;
    }

    _syncPilotSummaryChip() {
        if (typeof document === 'undefined') return;
        const chip = document.getElementById('pilot-summary-chip');
        if (!chip) return;
        const roleLabels = {
            pilot: 'Pilot',
            engineer: 'Engineer',
            navigator: 'Navigator',
            gunner: 'Gunner',
            marine_security: 'Security'
        };
        const modeLabels = {
            wormhole: 'Wormhole Transit',
            ground: 'Planetary Sprint',
            hyperspace: 'Hyperspace League'
        };
        chip.textContent = `${this.pilotName} • ${roleLabels[this.localRoleId] || this.localRoleId} • ${modeLabels[this.raceMode] || this.raceMode}`;
    }

    _ensurePortalBackdrop() {
        if (typeof window === 'undefined' || !this.viewManager?.transitionToScene) return;
        const curName = this.viewManager.currentScene?.constructor?.name;
        if (curName === 'WormholePortalScene') {
            this.viewManager.showCanvas?.();
            return;
        }
        const ctx = this.viewManager.sceneManager?.introSequence?.context || {};
        const fallbackStar = this.viewManager.gameEngine?.galaxy?.stars?.[0] || null;
        this.viewManager.transitionToScene('WormholePortalScene', {
            startOpen: true,
            star: ctx.star || fallbackStar,
            systemDetails: ctx.systemDetails || null,
            planet: ctx.planet || null,
            galaxy: ctx.galaxy || this.viewManager.gameEngine?.galaxy || null
        }).then(() => {
            if (this._menuActive && !this.getActiveRaceScene()) {
                this.viewManager?.showCanvas?.();
                this._setShellVisible(true);
            }
        }).catch(() => {});
    }

    returnToDock() {
        const scene = this.getActiveRaceScene();
        if (scene?.isPaused) {
            scene.togglePause?.(false);
        }
        if (this.quickPlay) this.quickPlay.activeRaceScene = null;
        this._menuActive = true;
        this._openMenuDrawer(null);
        this.viewManager?.showMainMenu?.({ keepBackdropScene: true });
        this._ensurePortalBackdrop();
        this._setPauseOverlayVisible(false);
        this._setFinishOverlayVisible(false);
        this._setRaceHudVisible(false);
        this._setShellVisible(true);
        return true;
    }

    /**
     * Mounts the game onto the canonical T13 Engine ViewManager, SceneManager, and IntroSequence
     * in browser sessions so T13 controls both the intro scenes and the WebGL canvas.
     */
    async bootT13Runtime({ skipIntro = false } = {}) {
        if (typeof window === 'undefined' || typeof document === 'undefined') {
            return { ok: false, reason: 'HEADLESS_ENVIRONMENT' };
        }
        const statusEl = document.getElementById('loading-status');
        if (!skipIntro) {
            this._setShellVisible(false);
            this._setIntroCurtainVisible(true, { fade: false });
            this._setSkipBarVisible(true);
            this.introAudio?.start?.();
            this._syncIntroAudioButton();

            if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !this._audioUnlockHooked) {
                this._audioUnlockHooked = true;
                const unlockOnce = async () => {
                    await this.introAudio?.unlock?.();
                    this._syncIntroAudioButton();
                    if (!this.introAudio?.isAudioLocked?.()) {
                        window.removeEventListener('pointerdown', unlockOnce);
                        window.removeEventListener('keydown', unlockOnce);
                    }
                };
                window.addEventListener('pointerdown', unlockOnce);
                window.addEventListener('keydown', unlockOnce);
            }
        }
        try {
            const [{ default: T13NE }, { default: WormholeRacersAdapter }] = await Promise.all([
                import('../../src/t13ne/T13NE.js'),
                import('../../src/t13ne/games/wormhole-racers/WormholeRacersAdapter.js')
            ]);
            if (!T13NE.engineInitialized) {
                try {
                    await T13NE.initializeEngine({ mode: 'full', gameAdapter: WormholeRacersAdapter });
                } catch (initErr) {
                    console.error('WormholeRacers boot warning during initializeEngine:', initErr);
                    this.bootError = initErr?.message || String(initErr);
                    if (!T13NE.viewManager) throw initErr;
                }
            }
            this.viewManager = T13NE.viewManager || this.viewManager;
            if (this.viewManager) {
                this.settingsMenu.viewManager = this.viewManager;
                if (this.viewManager.uiManager) {
                    this.viewManager.uiManager.showMainMenu = () => {
                        this._menuActive = true;
                        this._setIntroVisible(false);
                        this._setIntroCurtainVisible(false, { fade: false });
                        this._setSkipBarVisible(false);
                        this._syncIntroAudioButton(false);
                        this.introAudio?.setTensionLevel?.(1);
                        this._setRaceHudVisible(false);
                        this._syncPilotSummaryChip();
                        this._setShellVisible(true);
                    };
                    this.viewManager.uiManager.onSceneLoaded = (sceneName) => {
                        if (sceneName === 'GalaxyMapScene') {
                            this._setIntroCurtainVisible(false, { fade: true });
                        }
                        if (sceneName && sceneName !== 'WormholeRaceScene' && !(sceneName === 'WormholePortalScene' && this._menuActive)) {
                            this._setShellVisible(false);
                        }
                    };
                }
                this.settingsStore.applyToSystems({
                    cameraController: this.viewManager.cameraController,
                    performanceGovernor: this.viewManager.performanceGovernor,
                    controlsManager: this.controlsManager,
                    yarnTellerRegistry: this.yarnTellerRegistry,
                    viewManager: this.viewManager
                });
                try {
                    if (!this.viewManager.gameEngine?.galaxy) {
                        await this.viewManager.gameEngine?.initializeBaseData?.();
                    }
                } catch (baseErr) {
                    console.warn('WormholeRacers base galaxy pre-seed warning:', baseErr);
                }
                if (skipIntro || this.introSkipped) {
                    this.skipIntro();
                } else {
                    if (statusEl) statusEl.textContent = 'Charting Sector & Launching Intro Flythrough...';
                    this.viewManager.sceneManager?.startIntro?.().catch((introErr) => {
                        console.error('WormholeRacers intro sequence error:', introErr);
                        this.skipIntro();
                    });
                }
            }
            this.t13Booted = true;
            return { ok: true, hasViewManager: Boolean(this.viewManager), introSkipped: Boolean(skipIntro) };
        } catch (err) {
            console.error('WormholeRacers runtime boot failed:', err);
            this.bootError = err?.message || String(err);
            if (statusEl) statusEl.textContent = `Startup notice: ${this.bootError}`;
            this._setShellVisible(true);
            return { ok: false, error: this.bootError };
        }
    }

    _setIntroVisible(visible) {
        if (typeof document === 'undefined') return;
        const intro = document.getElementById('intro-sequence') || document.getElementById('intro-overlay');
        if (intro) {
            intro.style.opacity = visible ? '1' : '0';
            intro.style.pointerEvents = visible ? 'auto' : 'none';
            intro.style.display = visible ? 'flex' : 'none';
        }
    }

    _setIntroCurtainVisible(visible, { fade = true } = {}) {
        if (typeof document === 'undefined') return;
        const curtain = document.getElementById('intro-curtain');
        if (!curtain) return;
        if (this._curtainTimer) {
            clearTimeout(this._curtainTimer);
            this._curtainTimer = null;
        }
        if (visible) {
            curtain.style.transition = 'opacity 1.4s ease-out';
            curtain.style.display = 'block';
            curtain.style.opacity = '1';
        } else if (fade) {
            curtain.style.transition = 'opacity 1.4s ease-out';
            curtain.style.opacity = '0';
            this._curtainTimer = setTimeout(() => {
                if (curtain.style.opacity === '0') {
                    curtain.style.display = 'none';
                }
            }, 1450);
        } else {
            curtain.style.opacity = '0';
            curtain.style.display = 'none';
        }
    }

    _syncIntroAudioButton(forceVisible = null) {
        if (typeof document === 'undefined') return;
        const btn = document.getElementById('intro-audio-btn');
        if (!btn) return;
        const show = forceVisible !== null
            ? Boolean(forceVisible)
            : Boolean(!this.introSkipped && this.introAudio?.isAudioLocked?.());
        btn.style.display = show ? 'inline-block' : 'none';
    }

    _setSkipBarVisible(visible) {
        if (typeof document === 'undefined') return;
        const skipBar = document.getElementById('intro-skip-bar');
        if (skipBar) {
            skipBar.style.display = visible ? 'flex' : 'none';
            skipBar.style.pointerEvents = visible ? 'auto' : 'none';
        }
    }

    skipIntro() {
        this.introSkipped = true;
        this._menuActive = true;
        this._openMenuDrawer(null);
        this._setIntroVisible(false);
        this._setIntroCurtainVisible(false, { fade: false });
        this._setSkipBarVisible(false);
        this._syncIntroAudioButton(false);
        this.introAudio?.setTensionLevel?.(1);
        if (this.viewManager) {
            if (Array.isArray(this.viewManager.sceneQueue)) {
                this.viewManager.sceneQueue.length = 0;
            }
            this.viewManager.isSequencing = false;
            if (this.viewManager.sceneManager?.introSequence) {
                this.viewManager.sceneManager.introSequence.active = false;
            }
            this.viewManager.showMainMenu?.({ keepBackdropScene: true });
            this._ensurePortalBackdrop();
        }
        this._syncPilotSummaryChip();
        this._setShellVisible(true);
        return true;
    }

    getProgressiveTitleItems() {
        return this.careerUnlocked
            ? [...BASE_TITLE_ITEMS, ...CAREER_TITLE_ITEMS]
            : [...BASE_TITLE_ITEMS];
    }

    unlockCareerModules() {
        this.careerUnlocked = true;
        return this.getProgressiveTitleItems();
    }

    setLocalRole(roleId = 'pilot') {
        const valid = ['pilot', 'engineer', 'navigator', 'gunner', 'marine_security'];
        this.localRoleId = valid.includes(roleId) ? roleId : 'pilot';
        if (this.quickPlay.activeRaceScene?.switchLocalRole) {
            this.quickPlay.activeRaceScene.switchLocalRole(this.localRoleId);
        }
        return {
            title: `Crew Station: ${this.localRoleId.replace('_', ' ')}`,
            text: `Active Local Station set to '${this.localRoleId}'.`
        };
    }

    setShaderMode(modeId = 'cel_cartoon') {
        const updated = this.settingsStore.updateSettings({ graphics: { shaderMode: modeId } });
        this.shaderMode = updated.graphics.shaderMode;
        this.viewManager?.setShaderMode?.(this.shaderMode);
        return {
            title: 'Visual Shader Updated',
            text: `Shader Preset: ${this.shaderMode} (audio-only harmonic cues active)`
        };
    }

    setRenderScale(scale = 1.0) {
        const updated = this.settingsStore.updateSettings({ graphics: { renderScale: Number(scale) || 1.0 } });
        this.renderScale = updated.graphics.renderScale;
        const size = this.viewManager?.setRenderScale?.(this.renderScale);
        return {
            title: 'Canvas Render Scale Updated',
            text: `Internal Scale: ${Math.round(this.renderScale * 100)}%${size ? ` (${size.width}x${size.height})` : ''}`
        };
    }

    setPilotName(pilotName) {
        const clean = String(pilotName || 'Rookie Pilot').trim() || 'Rookie Pilot';
        this.pilotName = clean;
        this.settingsStore.setPilotProfile({ pilotName: clean });
        this.pilotIdentity = new WormholePilotIdentity({
            pilotName: clean,
            preferReducedDual: Boolean(this.settingsStore.getSettings().profile?.preferReducedDual)
        });
        return this.getPilotBrief();
    }

    setGalaxySeed(seed = 'wormhole-galaxy', mode = null) {
        const updated = this.settingsStore.setGalaxySeed({ mode, seed });
        this.galaxySeed = updated.galaxy.seed;
        this.leagueDirectory = LeagueDirectory.fromGalaxySeed(this.galaxySeed, 4);
        return {
            title: 'Galaxy Sector Calibrated',
            text: `Mode: ${updated.galaxy.mode === 'canonical' ? 'Shared Canonical Galaxy' : 'Custom Seeded Galaxy'}\nSector Seed: ${this.galaxySeed}\nSystems Charted: ${this.leagueDirectory.systems.length} | Circuits: ${this.leagueDirectory.leagues.length}`
        };
    }

    randomizeGalaxy(rng = Math.random) {
        const updated = this.settingsStore.randomizeGalaxySeed(rng);
        this.galaxySeed = updated.galaxy.seed;
        this.leagueDirectory = LeagueDirectory.fromGalaxySeed(this.galaxySeed, 4);
        return {
            title: 'New Galaxy Charted',
            text: `Generated Custom Seed: ${this.galaxySeed}\nSystems Charted: ${this.leagueDirectory.systems.length} | Apex Circuits Ready`
        };
    }

    getPilotBrief() {
        const summary = this.pilotIdentity.getDiegeticSummary();
        const compat = this.pilotIdentity.evaluateCrewCompatibility(PLAYER_DEFAULT_CREW_ROSTER);
        return {
            title: `Pilot Registry: ${summary.callsign}`,
            text: `Drive Signature: ${summary.driveSignature} | Tuning: ${summary.resonantScaleName}\nChrono-Charges: ${summary.chronoCharges} | Cockpit Crew Rapport: ${compat.overallRapport}\nCockpit Instinct: ${summary.instinctCue}`
        };
    }

    getCharacterGeneratorOptions() {
        return this.characterGenerator.getOptions(this.galaxySeed);
    }

    openNewGameGenerator() {
        const opts = this.getCharacterGeneratorOptions();
        return {
            title: 'New Game: Pilot & Crew Registry',
            text: `Default Species: ${opts.speciesList[0]?.label}\nAvailable Complexions: ${opts.skinTones.length} | Home Planets (${this.galaxySeed}): ${opts.homePlanets.map(p => p.name).join(', ')}`,
            options: opts
        };
    }

    createPlayerCharacter(spec = {}) {
        const s = this.settingsStore.getSettings();
        const profile = this.characterGenerator.createCharacterProfile({
            callsign: spec.callsign ?? this.pilotName,
            speciesId: spec.speciesId ?? s.profile?.speciesId ?? 'SPECIES_HUMANS',
            skinToneId: spec.skinToneId ?? s.profile?.skinToneId ?? 'terran_medium',
            homePlanetId: spec.homePlanetId ?? s.profile?.homePlanetId ?? null,
            startingRoleId: spec.startingRoleId ?? this.localRoleId,
            galaxySeed: this.galaxySeed,
            preferReducedDual: Boolean(s.profile?.preferReducedDual)
        });
        this.playerProfile = profile;
        this.pilotName = profile.callsign;
        this.pilotIdentity = profile.pilotIdentity;
        this.localRoleId = profile.startingRoleId;
        this.settingsStore.updateSettings({
            profile: {
                pilotName: profile.callsign,
                speciesId: profile.speciesId,
                skinToneId: profile.skinToneId,
                homePlanetId: profile.homePlanetId
            },
            ...(Number.isFinite(Number(spec.fovPercent)) ? { camera: { fovPercent: Number(spec.fovPercent) } } : {})
        });
        this.viewManager?.cameraController?.setSpeciesFovProfile?.(profile.fovProfile);
        if (Number.isFinite(Number(spec.fovPercent))) {
            this.viewManager?.cameraController?.setFovPercent?.(Number(spec.fovPercent));
        }
        return {
            title: `Character Registered: ${profile.callsign}`,
            text: `${profile.diegeticSummary}\nStation: ${profile.startingRoleId} | Effective H-FOV: ${Math.round(profile.fovProfile.defaultHorizontalFov * ((spec.fovPercent ?? s.camera?.fovPercent ?? 100) / 100))} deg (${profile.fovProfile.requiresPanoramic ? '360/Multi-Eye Panoramic' : 'Standard Binocular'})`,
            profile
        };
    }

    launchRookieTutorial() {
        const s = this.settingsStore.getSettings();
        this.rookieSession = new TheRookieSession({
            pilotName: this.pilotName,
            preferReducedDual: Boolean(s.profile?.preferReducedDual),
            galaxySeed: this.galaxySeed,
            yarnTellerRegistry: this.yarnTellerRegistry,
            perspective: s.camera.perspective
        });
        const ch1 = this.rookieSession.completeShipBuild();
        const brief = this.rookieSession.getPilotInstincts();
        this.unlockCareerModules();
        if (typeof window !== 'undefined' && (this.viewManager?.showWormholeRace || this._bootPromise)) {
            this.launchQuickPlay({
                mode: 'ground',
                raceMode: 'ground',
                difficulty: 'rookie',
                allowWeapons: false,
                engineMode: ch1.engineMode || 'Ionian',
                countdownSeconds: 3.0
            });
        }
        return {
            title: `Story Mode: The Rookie (${brief.callsign})`,
            text: `Started Chapter 1 -> ${ch1.chapter.title} [Galaxy: ${this.galaxySeed}]\nWiring Subharmonic: ${ch1.subharmonicRatio} | Drive Mode: ${ch1.engineMode} | Chrono-Charges: ${brief.chronoCharges}\nInstinct: ${brief.instinctCue}\nHails: ${this.rookieSession.comms.getWindowState().channel?.rawText}`
        };
    }

    launchQuickPlay(options = {}) {
        const s = this.settingsStore.getSettings();
        const leagueSpec = options.leagueSpec || this.leagueDirectory.listByLevel(1)[0] || null;
        const localRoleId = options.localRoleId || this.localRoleId || 'pilot';
        const mode = options.mode || options.raceMode || this.raceMode || 'wormhole';
        const difficulty = options.difficulty || this.difficulty || 'pro';
        const allowWeapons = options.allowWeapons !== undefined ? Boolean(options.allowWeapons) : this.allowWeapons;
        const topology = options.topology || (mode === 'orbital' ? 'orbital' : (mode === 'wormhole' ? 'helix' : 'straight'));

        this.lastQuickPlayOptions = {
            ...options,
            mode,
            raceMode: mode === 'orbital' ? 'wormhole' : mode,
            topology,
            difficulty,
            allowWeapons,
            localRoleId,
            leagueSpec
        };

        const hudCallbacks = {
            onHudUpdate: (snap) => this._renderHudSnapshot(snap),
            onPauseToggle: (paused) => this._setPauseOverlayVisible(paused),
            onRaceFinished: (snap) => {
                this.quickPlay.recordResult?.(snap);
                this._showFinishOverlay(snap);
            }
        };

        // When running in browser, mount ONE canonical 3D WormholeRaceScene on T13 canvas (awaiting boot if needed)
        if (typeof window !== 'undefined' && (this.viewManager?.showWormholeRace || this._bootPromise)) {
            const raceMode = mode === 'orbital' ? 'wormhole' : mode;
            const speedMap = { rookie: 185, pro: 235, ace: 295 };
            this._setIntroVisible(false);
            this._setIntroCurtainVisible(false, { fade: false });
            this._setSkipBarVisible(false);
            this._syncIntroAudioButton(false);
            this._menuActive = false;
            this._openMenuDrawer(null);
            this.introAudio?.fadeOut?.(0.8);
            this.introAudio?.setMenuMode?.(false);
            this._setPauseOverlayVisible(false);
            this._setFinishOverlayVisible(false);
            this._setShellVisible(false);
            this._setRaceHudVisible(true);

            const mountRace = async () => {
                if (!this.viewManager && this._bootPromise) {
                    await this._bootPromise;
                }
                if (!this.viewManager?.showWormholeRace) {
                    throw new Error(this.bootError || '3D ViewManager unavailable');
                }
                if (Array.isArray(this.viewManager.sceneQueue)) {
                    this.viewManager.sceneQueue.length = 0;
                }
                this.viewManager.isSequencing = false;
                if (this.viewManager.sceneManager?.introSequence) {
                    this.viewManager.sceneManager.introSequence.active = false;
                }
                await this.viewManager.showWormholeRace({
                    raceMode,
                    topology,
                    engineMode: options.engineMode || 'Ionian',
                    difficulty,
                    startSpeed: options.startSpeed ?? speedMap[difficulty] ?? 235,
                    opponentCount: options.opponentCount ?? 3,
                    leagueSpec,
                    leagueTier: leagueSpec?.leagueType || 'orbital',
                    pilotName: this.pilotName,
                    playerCrewRoster: PLAYER_DEFAULT_CREW_ROSTER,
                    psychosocialAdapter: this.psychosocial,
                    localRoleId,
                    playerProfile: options.playerProfile || this.playerProfile,
                    playerSpeciesId: options.playerSpeciesId || this.playerProfile?.speciesId || 'SPECIES_HUMANS',
                    fovPercent: options.fovPercent ?? s.camera?.fovPercent ?? 100,
                    allowWeapons,
                    length: options.length ?? 18000,
                    countdownSeconds: options.countdownSeconds ?? 3.0,
                    ...hudCallbacks
                });
                const liveScene = this.viewManager?.currentScene;
                if (liveScene) {
                    this.quickPlay.activeRaceScene = liveScene;
                    liveScene.raceAudio?.applyAudioSettings?.(this.settingsStore.getSettings().audio);
                    this._renderHudSnapshot(liveScene.getRaceHudSnapshot?.());
                }
            };

            mountRace().catch((err) => {
                console.error('Failed to mount live WormholeRaceScene:', err);
                this._setRaceHudVisible(false);
                this._setShellVisible(true);
                const heading = typeof document !== 'undefined' ? document.getElementById('panel-title') : null;
                const out = typeof document !== 'undefined' ? document.getElementById('panel-output') : null;
                if (heading) heading.textContent = 'Launch Interrupted';
                if (out) out.textContent = `Could not mount 3D race canvas: ${err?.message || err}`;
            });

            return {
                title: 'Quick Play Grid Ready',
                text: `Pilot: ${this.pilotName} (${localRoleId}) | Galaxy: ${this.galaxySeed}\nMode: ${mode} | Topology: ${topology} | Difficulty: ${difficulty} | Weapons: ${allowWeapons ? 'Live' : 'Off'}`
            };
        }

        const res = this.quickPlay.startRace({
            countdownSeconds: options.countdownSeconds ?? 0,
            mode,
            topology,
            difficulty,
            allowWeapons,
            leagueSpec,
            pilotName: this.pilotName,
            playerCrewRoster: PLAYER_DEFAULT_CREW_ROSTER,
            psychosocialAdapter: this.psychosocial,
            localRoleId,
            playerProfile: options.playerProfile || this.playerProfile,
            playerSpeciesId: options.playerSpeciesId || this.playerProfile?.speciesId || 'SPECIES_HUMANS',
            fovPercent: options.fovPercent ?? s.camera?.fovPercent ?? 100,
            ...hudCallbacks,
            ...options
        });

        const crewCohesion = res.snapshot?.crewSynergy?.cohesionLabel || 'Ready';
        return {
            title: 'Quick Play Grid Ready',
            text: `Pilot: ${this.pilotName} (${localRoleId}) | Galaxy: ${this.galaxySeed} | Crew Chemistry: ${crewCohesion}\nMode: ${res.mode} | Topology: ${res.topology} | Perspective: ${res.snapshot.perspective}\nActive Ships: ${res.snapshot.activeShipsCount}`
        };
    }

    launchSimulator(leagueId = 'league-galactic-f1') {
        const league = this.leagueDirectory.getLeagueById(leagueId) || this.leagueDirectory.listByLevel(1)[0];
        const sim = this.simulator.buildCoarseTrainingCourse(league);
        return {
            title: `League Simulator: ${league.name}`,
            text: `Wireframe Course Loaded (${sim.vertexCount} vertices)\nTopology: ${sim.topology} | Primary Mode: ${sim.primaryMode}\nOmitted Race Hazards: ${sim.omittedRaceDetails.join(', ')}`
        };
    }

    listStoryModulesSummary() {
        const mods = this.yarnTellerRegistry.listModules();
        return {
            title: `Installed Story Modules (${mods.length})`,
            text: mods.map(m => `- ${m.playerDisplayName} [${m.category}]${m.requiresExplicitOptIn ? ' (Mature Opt-In)' : ''}`).join('\n')
        };
    }

    hostQuickLobby(matchMode = 'coop_crew') {
        const res = this.lobby.hostLobby({ hostName: 'Host Pilot', matchMode });
        return {
            title: `P2P Host Active (${res.roomCode})`,
            text: `Match Mode: ${matchMode} | Room Code: ${res.roomCode}\nShare this room code with crewmates or rival pilots to join.`
        };
    }

    getSettingsSummary() {
        const s = this.settingsStore.getSettings();
        const defs = this.controlsManager.getActionDefinitions({ diegetic: true });
        const sampleBindings = defs.slice(0, 6).map(d => `${d.label}: ${d.primaryDisplay}`).join(' | ');
        const modViews = this.yarnTellerRegistry.getDiegeticSettingsView();
        return {
            title: 'Controls, Camera, Shader & Scale Settings',
            text: `Perspective: ${s.camera.perspective} | Shader: ${s.graphics?.shaderMode || 'cel_cartoon'} | Scale: ${Math.round((s.graphics?.renderScale || 1) * 100)}% | Target FPS: ${s.performance.targetFps}\nKeybindings (${defs.length} mappable): ${sampleBindings}\nConfigurable Story Modules: ${modViews.length}`
        };
    }

    openSettingsModal() {
        this.settingsMenu?.show?.({ returnTo: 'main' });
        return this.getSettingsSummary();
    }

    bindDOM() {
        if (typeof document === 'undefined') return;
        const out = document.getElementById('panel-output');
        const heading = document.getElementById('panel-title');
        const toast = document.getElementById('menu-toast');
        const show = (res) => {
            if (!res) return;
            if (heading) heading.textContent = res.title || 'Status';
            if (out) out.textContent = res.text || '';
            if (toast && (res.title || res.text)) {
                toast.style.display = 'block';
                if (this._toastTimer) clearTimeout(this._toastTimer);
                this._toastTimer = setTimeout(() => {
                    toast.style.display = 'none';
                }, 7000);
            }
            this._syncPilotSummaryChip();
        };

        document.getElementById('btn-toast-close')?.addEventListener('click', () => {
            if (this._toastTimer) {
                clearTimeout(this._toastTimer);
                this._toastTimer = null;
            }
            if (toast) toast.style.display = 'none';
        });
        document.querySelectorAll('[data-close-drawer]').forEach((btn) => {
            btn.addEventListener('click', () => this._openMenuDrawer(null));
        });
        document.getElementById('pilot-summary-chip')?.addEventListener('click', () => {
            this._openMenuDrawer('race-setup-drawer');
        });
        document.getElementById('btn-race-setup')?.addEventListener('click', () => {
            this._openMenuDrawer('race-setup-drawer');
        });

        document.getElementById('intro-audio-btn')?.addEventListener('click', async () => {
            await this.introAudio?.unlock?.();
            this._syncIntroAudioButton(false);
        });
        document.getElementById('skip-intro-btn')?.addEventListener('click', () => this.skipIntro());
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    if (!this.introSkipped && !this.getActiveRaceScene()) {
                        this.skipIntro();
                    } else if (this._menuActive && this._activeDrawerId) {
                        this._openMenuDrawer(null);
                    } else if (toast && toast.style.display === 'block') {
                        toast.style.display = 'none';
                    }
                }
            });
        }
        const pilotInput = document.getElementById('pilot-name-input');
        const roleSelect = document.getElementById('crew-role-select');
        const shaderSelect = document.getElementById('shader-mode-select');
        const scaleSelect = document.getElementById('render-scale-select');
        const modeSelect = document.getElementById('galaxy-mode-select');
        const seedInput = document.getElementById('galaxy-seed-input');
        const randBtn = document.getElementById('btn-randomize-galaxy');
        const qpModeSelect = document.getElementById('quickplay-mode-select');
        const qpDiffSelect = document.getElementById('quickplay-difficulty-select');
        const qpWeaponsSelect = document.getElementById('quickplay-weapons-select');

        if (qpModeSelect) {
            qpModeSelect.value = this.raceMode;
            qpModeSelect.addEventListener('change', (e) => {
                this.raceMode = e.target.value || 'wormhole';
                this._syncPilotSummaryChip();
            });
        }
        if (qpDiffSelect) {
            qpDiffSelect.value = this.difficulty;
            qpDiffSelect.addEventListener('change', (e) => {
                this.difficulty = e.target.value || 'pro';
            });
        }
        if (qpWeaponsSelect) {
            qpWeaponsSelect.value = this.allowWeapons ? 'armed' : 'pacifist';
            qpWeaponsSelect.addEventListener('change', (e) => {
                this.allowWeapons = e.target.value === 'armed';
            });
        }

        if (pilotInput) {
            pilotInput.value = this.settingsStore.getSettings().profile?.pilotName || '';
            pilotInput.addEventListener('change', (e) => show(this.setPilotName(e.target.value)));
        }
        if (roleSelect) {
            roleSelect.value = this.localRoleId;
            roleSelect.addEventListener('change', (e) => show(this.setLocalRole(e.target.value)));
        }
        if (shaderSelect) {
            shaderSelect.value = this.shaderMode;
            shaderSelect.addEventListener('change', (e) => show(this.setShaderMode(e.target.value)));
        }
        if (scaleSelect) {
            scaleSelect.value = String(this.renderScale);
            scaleSelect.addEventListener('change', (e) => show(this.setRenderScale(e.target.value)));
        }
        if (modeSelect && seedInput) {
            const g = this.settingsStore.getSettings().galaxy || {};
            modeSelect.value = g.mode || 'canonical';
            seedInput.value = g.seed || 'wormhole-galaxy';
            seedInput.disabled = modeSelect.value === 'canonical';
            modeSelect.addEventListener('change', (e) => {
                const mode = e.target.value;
                seedInput.disabled = mode === 'canonical';
                const nextSeed = mode === 'canonical' ? 'wormhole-galaxy' : (seedInput.value === 'wormhole-galaxy' ? `sector-${Date.now().toString(36).slice(-5)}` : seedInput.value);
                seedInput.value = nextSeed;
                show(this.setGalaxySeed(nextSeed, mode));
            });
            seedInput.addEventListener('change', (e) => {
                modeSelect.value = e.target.value.trim() === 'wormhole-galaxy' ? 'canonical' : 'custom';
                show(this.setGalaxySeed(e.target.value, modeSelect.value));
            });
        }
        randBtn?.addEventListener('click', () => {
            const res = this.randomizeGalaxy();
            if (modeSelect) modeSelect.value = 'custom';
            if (seedInput) {
                seedInput.disabled = false;
                seedInput.value = this.galaxySeed;
            }
            show(res);
        });

        document.getElementById('btn-new-game')?.addEventListener('click', () => {
            const active = this._openMenuDrawer('character-generator-panel');
            if (!active) return;
            const opened = this.openNewGameGenerator();
            const opts = opened.options;
            const spSel = document.getElementById('chargen-species');
            const skSel = document.getElementById('chargen-skintone');
            const hwSel = document.getElementById('chargen-homeworld');
            const csInput = document.getElementById('chargen-callsign');
            const fovInput = document.getElementById('chargen-fov-percent');
            if (csInput) csInput.value = this.pilotName;
            if (fovInput) fovInput.value = String(this.settingsStore.getSettings().camera?.fovPercent ?? 100);
            if (spSel && spSel.options.length === 0) {
                for (const sp of opts.speciesList) {
                    const o = document.createElement('option');
                    o.value = sp.id;
                    o.textContent = `${sp.label} (${sp.fovProfile.defaultHorizontalFov} deg H-FOV)`;
                    spSel.appendChild(o);
                }
            }
            if (skSel && skSel.options.length === 0) {
                for (const sk of opts.skinTones) {
                    const o = document.createElement('option');
                    o.value = sk.id;
                    o.textContent = sk.label;
                    skSel.appendChild(o);
                }
            }
            if (hwSel) {
                hwSel.innerHTML = '';
                for (const hw of opts.homePlanets) {
                    const o = document.createElement('option');
                    o.value = hw.id;
                    o.textContent = `${hw.name} (${hw.primaryMode} | ${hw.gravityClass})`;
                    hwSel.appendChild(o);
                }
            }
            show(opened);
        });
        document.getElementById('btn-chargen-confirm')?.addEventListener('click', () => {
            const callsign = document.getElementById('chargen-callsign')?.value || this.pilotName;
            const speciesId = document.getElementById('chargen-species')?.value || 'SPECIES_HUMANS';
            const skinToneId = document.getElementById('chargen-skintone')?.value || 'terran_medium';
            const homePlanetId = document.getElementById('chargen-homeworld')?.value || null;
            const fovPercent = Number(document.getElementById('chargen-fov-percent')?.value || 100);
            const charRes = this.createPlayerCharacter({
                callsign,
                speciesId,
                skinToneId,
                homePlanetId,
                startingRoleId: this.localRoleId,
                fovPercent
            });
            if (pilotInput) pilotInput.value = this.pilotName;
            this._openMenuDrawer(null);
            show(charRes);
        });

        document.getElementById('btn-rookie')?.addEventListener('click', () => show(this.launchRookieTutorial()));
        document.getElementById('btn-quickplay')?.addEventListener('click', () => show(this.launchQuickPlay()));
        document.getElementById('btn-simulator')?.addEventListener('click', () => show(this.launchSimulator()));
        document.getElementById('btn-stories')?.addEventListener('click', () => show(this.listStoryModulesSummary()));
        document.getElementById('btn-multiplayer')?.addEventListener('click', () => show(this.hostQuickLobby('coop_crew')));
        document.getElementById('btn-save-load')?.addEventListener('click', () => {
            const slots = this.saveGameManager.listSlots();
            show({
                title: 'Chrono-Reserve Save Slots',
                text: slots.length ? slots.map(s => `${s.slotId}: ${s.label} (Chrono remaining: ${s.chiRemaining ?? 'n/a'})`).join('\n') : 'No saved campaigns yet. Saving & loading consumes 1 Chrono-Charge.'
            });
        });
        document.getElementById('btn-settings')?.addEventListener('click', () => {
            this._openMenuDrawer('display-settings-drawer');
        });
        document.getElementById('btn-open-full-settings')?.addEventListener('click', () => {
            this._openMenuDrawer(null);
            show(this.openSettingsModal());
        });
        this._syncPilotSummaryChip();

        // Live In-Race HUD Console, Combat Targeting, Pause & Finish Overlays
        document.getElementById('btn-hud-retune-down')?.addEventListener('click', () => {
            const sc = this.getActiveRaceScene();
            sc?.playerFlight?.retuneByStep?.(-1);
            sc?.raceAudio?.playRetuneStep?.(sc.playerFlight?.engineTuning, sc.playerFlight?.inHarmony);
        });
        document.getElementById('btn-hud-retune-up')?.addEventListener('click', () => {
            const sc = this.getActiveRaceScene();
            sc?.playerFlight?.retuneByStep?.(1);
            sc?.raceAudio?.playRetuneStep?.(sc.playerFlight?.engineTuning, sc.playerFlight?.inHarmony);
        });
        document.getElementById('btn-hud-target-ship')?.addEventListener('click', () => {
            this.getActiveRaceScene()?.cycleTargetOpponent?.();
        });
        document.getElementById('btn-hud-target-sys')?.addEventListener('click', () => {
            this.getActiveRaceScene()?.cycleTargetSystem?.();
        });
        document.getElementById('btn-hud-fire')?.addEventListener('click', () => {
            this.getActiveRaceScene()?.firePlayerWeapon?.();
        });
        document.getElementById('btn-hud-perspective')?.addEventListener('click', () => {
            this.getActiveRaceScene()?.togglePerspective?.();
        });
        document.getElementById('btn-hud-cycle-role')?.addEventListener('click', () => {
            this.getActiveRaceScene()?.cycleLocalRole?.(1);
        });
        document.getElementById('btn-hud-magboots')?.addEventListener('click', () => {
            this.getActiveRaceScene()?.handleInteriorInput?.({ toggleMagBoots: true });
        });
        document.getElementById('btn-hud-leaveseat')?.addEventListener('click', () => {
            this.getActiveRaceScene()?.handleInteriorInput?.({ leaveSeat: true });
        });
        document.getElementById('btn-hud-repair')?.addEventListener('click', () => {
            this.getActiveRaceScene()?.handleInteriorInput?.({ interact: true });
        });
        document.getElementById('btn-hud-pause')?.addEventListener('click', () => {
            this.toggleRacePause();
        });
        document.getElementById('btn-hud-return-dock')?.addEventListener('click', () => {
            this.returnToDock();
        });

        document.getElementById('btn-pause-resume')?.addEventListener('click', () => {
            this.toggleRacePause(false);
        });
        document.getElementById('btn-pause-perspective')?.addEventListener('click', () => {
            this.getActiveRaceScene()?.togglePerspective?.();
        });
        document.getElementById('btn-pause-settings')?.addEventListener('click', () => {
            this._setPauseOverlayVisible(false);
            this.settingsMenu?.show?.({ returnTo: 'pause' });
        });
        document.getElementById('btn-pause-rematch')?.addEventListener('click', () => {
            this.rematchActiveRace();
        });
        document.getElementById('btn-pause-dock')?.addEventListener('click', () => {
            this.returnToDock();
        });

        document.getElementById('btn-finish-rematch')?.addEventListener('click', () => {
            this.rematchActiveRace();
        });
        document.getElementById('btn-finish-dock')?.addEventListener('click', () => {
            this.returnToDock();
        });
    }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const app = new WormholeRacersTitleApp();
    app.bindDOM();
    app._bootPromise = app.bootT13Runtime({ skipIntro: false });
    window.__WORMHOLE_RACERS_APP__ = app;
}
