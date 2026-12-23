import * as THREE from 'three';
import { UIManager } from '/src/t13ne/core/ui/UIManager.js';
import { SceneManager } from '/src/t13ne/core/SceneManager.js';
import Logger from '/src/t13ne/core/Logger.js';
import { EventBus } from '/src/t13ne/core/EventBus.js';
// The Scene base class is now the authority on what a scene is.
import { Scene } from '/src/t13ne/core/Scene.js';
import { PluginManager } from '/src/t13ne/core/PluginManager.js'; // Import PluginManager
import IntroSequenceUI from '/src/t13ne/core/ui/IntroSequence.js';
import { UIMessage } from '/src/t13ne/core/ui/UIMessage.js';
import { PerformanceMonitor } from '/src/t13ne/core/PerformanceMonitor.js';
import { UnifiedCameraController } from '/src/t13ne/core/UnifiedCameraController.js';
import { UnifiedLODManager } from '/src/t13ne/procgen/lod/UnifiedLODManager.js';
import { CommsWindowController } from '/src/t13ne/core/CommsWindowController.js';
import { GameSettingsStore } from '/src/t13ne/core/GameSettingsStore.js';
import { SaveGameManager } from '/src/t13ne/core/SaveGameManager.js';
import { Controls } from '/src/t13ne/core/Controls.js';
import Localization from '/src/t13ne/core/ui/Localization.js';
import { sharedAvatarCache } from '/src/t13ne/procgen/avatar/AvatarCache.js';
import { ViewportRegionManager } from '../rendering/ViewportRegionManager.js';
import { RenderStyleManager, RENDER_PIPELINE_PRESETS } from '../rendering/RenderStyleManager.js';
import { computeInternalResolution } from '../rendering/UnifiedRenderPipeline.js';
import { NodeBasedRenderEngine } from '../rendering/NodeBasedRenderEngine.js';
import { WebGPURenderBackend } from '../rendering/WebGPURenderBackend.js';
import { PanoramicVisionRenderer } from '../rendering/PanoramicVisionRenderer.js';

/**
 * ViewManager
 *
 * This class is the "Front of House" manager. It orchestrates the preparation
 * and transitioning of scenes. It holds the application's core state and coordinates
 * between the SceneManager (Backstage) and UIManager (UI overlays).
 *
 * It manages a cache of prepared scenes to allow for quick transitions and is aware
 * of scenes currently in preparation, including their progress.
 * transitions between different views (e.g., from a planet surface, to a solar system map,
 * to a wormhole race) without the player needing to use menus. The SceneManager handles
 * the 3D aspects of these transitions, while the UIManager handles the 2D UI overlays.
 */
export class ViewManager {
    constructor(engine, options = {}) {
        this.engine = engine; // T13NE Engine Core
        this.gameAdapter = options.gameAdapter || null;
        this.gameEngine = this.gameAdapter?.createGameEngine
            ? this.gameAdapter.createGameEngine(this.engine)
            : (options.gameEngine || null);
        this.uiManager = new UIManager(this);
        this.uiMessage = new UIMessage(this);
        this.sceneManager = new SceneManager(this);
        this.pluginManager = this.engine.pluginManager || this.gameEngine?.pluginManager || null;
        this.loreDataManager = this.gameAdapter?.getLoreData ? this.gameAdapter.getLoreData() : null;
        this.galacticHistoryManager = this.gameAdapter?.getGalacticHistory ? this.gameAdapter.getGalacticHistory() : null;

        // Z-Index Layer Definitions - Centralized control
        this.Z_LAYERS = {
            CANVAS: 0,
            HUD: 10,
            UI_BASE: 100,
            DIALOGUE: 500,
            COMMUNICATIONS: 600,
            MENUS: 1000,
            TRANSITION: 9000,
            LOADING: 9500,
            DEBUG: 9999,
            OVERLAY: 10000
        };

        this.viewportManager = new ViewportRegionManager();
        this.renderStyleManager = new RenderStyleManager();
        this.renderBackend = new WebGPURenderBackend();
        this.panoramicRenderer = new PanoramicVisionRenderer({ mode: 'multi_eye' });
        this.activeRenderPipelinePreset = this.renderStyleManager.activePipelinePreset;

        // Initialize renderer with preserveDrawingBuffer to allow screen capture for transitions
        this.renderer = null;
        if (typeof window !== 'undefined' && typeof document !== 'undefined') {
            try {
                this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
                this.renderer.setPixelRatio(window.devicePixelRatio || 1);
            } catch (e) {
                Logger.warn('ViewManager: WebGLRenderer unavailable, falling back to null renderer.', e?.message || e);
            }
        }

        this.canvasContainer = (typeof document !== 'undefined')
            ? (document.getElementById('game-canvas-container') || (() => {
                const el = document.createElement('div');
                el.id = 'game-canvas-container';
                Object.assign(el.style, { position: 'fixed', inset: '0', display: 'none' });
                document.body?.appendChild?.(el);
                return el;
            })())
            : null;
        if (this.renderer && this.canvasContainer) {
            this.canvasContainer.appendChild(this.renderer.domElement);
        }
        if (this.canvasContainer) {
            this.canvasContainer.style.zIndex = this.Z_LAYERS.CANVAS;
        }
        this.resizeRenderer();

        // Game State
        this.currentScene = null;

        // Scene Caching and Preparation Tracking
        this.preparedScenes = new Map(); // Cache for ready-to-display scenes
        this.scenesInProgress = new Map(); // Tracks scenes currently being prepared
        this.MAX_CACHE_SIZE = 5; // Increased cache for smoother transitions

        // Sequencing and Timing
        this.sceneQueue = [];
        this.isSequencing = false;
        this._transitionToken = 0;
        this._crossfade = null;
        this.systemLatency = 100; // Default fallback latency in ms
        this.safetyMarginFactor = 1.4; // 40% safety margin

        this.activeComponentForPlacement = null;
        this.isPaused = false;

        this.performanceMonitor = new PerformanceMonitor(this);
        this.performanceGovernor = this.performanceMonitor.governor;
        this.cameraController = new UnifiedCameraController({ perspective: 'third_person', context: 'interior' });
        this.lodManager = new UnifiedLODManager();
        this.commsWindow = new CommsWindowController();
        this.settingsStore = new GameSettingsStore();
        this.saveGameManager = new SaveGameManager();
        this.activeCampaign = null;
        this.activeSession = null;
        this.settingsStore.applyToSystems({
            cameraController: this.cameraController,
            performanceGovernor: this.performanceGovernor,
            voipManager: this.gameEngine?.voipManager || null,
            controlsManager: Controls,
            viewManager: this
        });
        this.performanceMonitor.start();

        this.initGlobalListeners();
        this.transitionOverlay = this.createTransitionOverlay();
        this.hudOverlay = this.createHUDOverlay();
        this.debugView = this.createDebugView();

        // The UIManager will listen for 'scene:loading' to show a loading screen.

        Logger.message("ViewManager initialized.");
    }

    initGlobalListeners() {
        window.addEventListener('keydown', (e) => {
            if (Controls._captureSession) return;
            if (Controls.matchesEvent('PAUSE_MENU', e)) {
                this.togglePause();
            } else if (Controls.matchesEvent('TOGGLE_PERSPECTIVE', e)) {
                this.cameraController?.togglePerspective?.();
                const nextPerspective = this.cameraController?.perspective;
                if (nextPerspective) {
                    this.settingsStore.updateSettings({ camera: { perspective: nextPerspective } });
                }
            } else if (Controls.matchesEvent('TOGGLE_COMMS', e)) {
                this.commsWindow?.toggle?.();
            }
        });
    }

    createTransitionOverlay() {
        let overlay = document.getElementById('view-transition-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'view-transition-overlay';
            Object.assign(overlay.style, {
                position: 'fixed',
                top: '0',
                left: '0',
                width: '100vw',
                height: '100vh',
                pointerEvents: 'none',
                zIndex: this.Z_LAYERS.TRANSITION,
                opacity: '0',
                display: 'none',
                willChange: 'opacity, transform, clip-path',
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                backgroundColor: 'black'
            });
            document.body.appendChild(overlay);
        }
        return overlay;
    }

    createHUDOverlay() {
        let hudOverlay = document.getElementById('view-hud-overlay');
        if (!hudOverlay) {
            hudOverlay = document.createElement('div');
            hudOverlay.id = 'view-hud-overlay';
            Object.assign(hudOverlay.style, {
                position: 'fixed',
                top: '0',
                left: '0',
                width: '100vw',
                height: '100vh',
                pointerEvents: 'none',
                zIndex: this.Z_LAYERS.HUD,
                display: 'none'
            });
            document.body.appendChild(hudOverlay);
        }
        return hudOverlay;
    }

    setHUD(element) {
        if (this.hudOverlay) {
            this.hudOverlay.innerHTML = '';
            if (element) {
                this.hudOverlay.appendChild(element);
                this.hudOverlay.style.display = 'block';
            } else {
                this.hudOverlay.style.display = 'none';
            }
        }
    }

    createDebugView() {
        let debugContainer = document.getElementById('view-debug-container');
        if (!debugContainer) {
            debugContainer = document.createElement('div');
            debugContainer.id = 'view-debug-container';
            Object.assign(debugContainer.style, {
                position: 'fixed',
                top: '10px',
                right: '10px',
                pointerEvents: 'none',
                zIndex: this.Z_LAYERS.DEBUG,
                color: '#00ff00',
                fontFamily: 'monospace',
                fontSize: '12px',
                whiteSpace: 'pre',
                backgroundColor: 'rgba(0, 0, 0, 0.5)',
                padding: '5px',
                display: 'none'
            });
            document.body.appendChild(debugContainer);
        }
        return debugContainer;
    }

    setDebugInfo(info) {
        if (this.debugView) {
            this.debugView.textContent = typeof info === 'string' ? info : JSON.stringify(info, null, 2);
            this.debugView.style.display = 'block';
        }
    }

    hideDebugInfo() {
        if (this.debugView) {
            this.debugView.style.display = 'none';
        }
    }

    /**
     * Assigns a Z-Index to a DOM element based on the defined layers.
     * @param {HTMLElement} element - The element to position.
     * @param {string} layerName - The name of the layer (e.g., 'DIALOGUE', 'MENUS').
     */
    assignLayer(element, layerName) {
        if (this.Z_LAYERS[layerName] !== undefined) {
            element.style.zIndex = this.Z_LAYERS[layerName];
        } else {
            Logger.warn(`ViewManager: Unknown layer '${layerName}'. Defaulting to UI_BASE.`);
            element.style.zIndex = this.Z_LAYERS.UI_BASE;
        }
    }

    /**
     * Queues a ship crew and/or race participant roster (~100 characters) to be prewarmed
     * during the next loading screen.
     * @param {Array|object} roster - Array of character/seed specs, or { ships, crew, racers }.
     */
    queueRaceRosterPrewarm(roster) {
        this.pendingRaceRoster = roster;
    }

    /**
     * Prewarms procedural avatar templates in the shared cache for a crew or race roster.
     * @param {Array|object} [roster=this.pendingRaceRoster]
     * @returns {Promise<{total: number, warmed: number, cacheHits: number, durationMs: number}>}
     */
    async prewarmAvatars(roster = this.pendingRaceRoster) {
        if (!roster) return { total: 0, warmed: 0, cacheHits: 0, durationMs: 0 };
        if (roster === this.pendingRaceRoster) this.pendingRaceRoster = null;
        const stats = await sharedAvatarCache.prewarmRoster(roster);
        Logger.message(`ViewManager: Prewarmed ${stats.warmed}/${stats.total} avatars (${stats.cacheHits} cached) in ${stats.durationMs.toFixed(1)} ms.`);
        return stats;
    }

    /**
     * Manages the visibility and layering of a loading screen, optionally prewarming queued or supplied avatars.
     * @param {boolean} visible - Whether to show or hide the loading screen.
     * @param {HTMLElement} [customElement] - Optional custom loading element.
     * @param {object} [options]
     * @param {Array|object} [options.prewarmRoster] - Optional crew/racer roster to prewarm while loading.
     */
    toggleLoadingScreen(visible, customElement = null, options = {}) {
        const loader = customElement || document.getElementById('intro-sequence') || document.getElementById('loading-status');
        if (loader) {
            loader.style.zIndex = this.Z_LAYERS.LOADING;
            loader.style.display = visible ? 'flex' : 'none';
        }
        const roster = options.prewarmRoster ?? (visible ? this.pendingRaceRoster : null);
        if (visible && roster) {
            return this.prewarmAvatars(roster);
        }
        return null;
    }

    showDialogue(element) {
        if (element) {
            this.assignLayer(element, 'DIALOGUE');
            element.style.display = 'block';
        }
    }

    showCommunications(element) {
        if (element) {
            this.assignLayer(element, 'COMMUNICATIONS');
            element.style.display = 'block';
        }
    }

    togglePause() {
        if (!this.sceneManager.currentScene) return; // Can't pause if no scene is active

        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.uiManager.showPauseMenu();
        } else {
            this.uiManager.hidePauseMenu();
        }
        EventBus.emit('game:pause_change', { paused: this.isPaused });
    }

    quickSave(campaign = this.activeCampaign, session = this.activeSession, slotId = 'quicksave') {
        return this.saveGameManager.saveGame(slotId, {
            campaign,
            session,
            settingsStore: this.settingsStore,
            cameraController: this.cameraController
        });
    }

    async quickLoad(campaign = this.activeCampaign, session = this.activeSession, slotId = 'quicksave') {
        return await this.saveGameManager.loadGame(slotId, {
            campaign,
            session,
            settingsStore: this.settingsStore,
            cameraController: this.cameraController
        });
    }

    /**
     * Orchestrates the entire application startup sequence.
     */
    async initialize() {
        // Initialize Localization first
        await Localization.initialize();

        // All loading orchestration is now handled by the LoaderManager,
        // which is initiated from main.js. This method is kept for any
        // future synchronous initialization needs of the ViewManager itself.
        if (this.uiManager) {
            this.uiManager.initialize();
        }

        // Run a benchmark to determine system performance for transitions
        await this.benchmarkSystem();

        Logger.message("ViewManager: Initialization entry point.");
    }

    /**
     * Benchmarks the system by loading a blank scene to establish a baseline latency.
     * This helps in timing transitions seamlessly.
     */
    async benchmarkSystem() {
        const startTime = performance.now();
        // We use the base Scene class as a lightweight benchmark
        const dummyScene = new Scene(this);
        await dummyScene.prepare(() => { });
        const endTime = performance.now();

        this.systemLatency = endTime - startTime;
        dummyScene.dispose();

        Logger.message(`ViewManager: System benchmark complete. Base latency: ${this.systemLatency.toFixed(2)}ms`);
    }

    showCanvas() {
        this.canvasContainer.style.display = 'block';
    }

    hideCanvas() {
        this.canvasContainer.style.display = 'none';
    }

    /**
     * Resets the view state, ensuring menus are closed and state is clean for the new view.
     */
    resetView() {
        this.isPaused = false;
        if (this.uiManager) {
            try {
                this.uiManager.hidePauseMenu();
                if (typeof this.uiManager.closeSubMenus === 'function') {
                    this.uiManager.closeSubMenus();
                }
                // Ensure UIManager is aware of the reset
                if (typeof this.uiManager.onViewReset === 'function') {
                    this.uiManager.onViewReset();
                }
            } catch (e) {
                Logger.warn("ViewManager: Error in UIManager.resetView operations", e);
            }
        }
        this.setHUD(null);
        this.setActiveComponent(null);
    }

    /**
     * Cues a scene to be played as part of a sequence.
     * @param {string} sceneName - Name of the scene class.
     * @param {object} sceneData - Data for the scene.
     * @param {object} options - Sequencing options (duration, onActive callback).
     */
    cueScene(sceneName, sceneData = {}, options = {}) {
        this.sceneQueue.push({
            name: sceneName,
            data: sceneData,
            options: {
                duration: options.duration || 0, // Minimum time to show scene
                onActive: options.onActive || null, // Async function to run when active
                transition: options.transition || null, // Transition options
                ...options
            }
        });
        Logger.message(`ViewManager: Cued scene ''. Queue length: ${this.sceneQueue.length}`);
    }

    /**
     * Updates data for a scene, regardless of its state (queued, preparing, or prepared).
     * @param {string} sceneName 
     * @param {object} data 
     */
    updateSceneData(sceneName, data) {
        // 1. Check Prepared Cache
        const prepared = this.preparedScenes.get(sceneName);
        if (prepared && typeof prepared.updateSceneData === 'function') {
            prepared.updateSceneData(data);
            return;
        }

        // 2. Check Queue
        const queuedItem = this.sceneQueue.find(item => item.name === sceneName);
        if (queuedItem) {
            Object.assign(queuedItem.data, data);
            return;
        }
    }

    /**
     * Lazily creates or resizes the dual-RenderTarget GPU cross-dissolve compositor.
     */
    _ensureCrossfadePipeline() {
        if (!this.renderer || typeof THREE.WebGLRenderTarget !== 'function') return null;
        const sizeVec = new THREE.Vector2(1280, 720);
        if (typeof this.renderer.getDrawingBufferSize === 'function') {
            this.renderer.getDrawingBufferSize(sizeVec);
        }
        const w = Math.max(2, Math.floor(sizeVec.x || 1280));
        const h = Math.max(2, Math.floor(sizeVec.y || 720));

        if (!this._crossfade) {
            const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
            const rtA = new THREE.WebGLRenderTarget(w, h, rtOpts);
            const rtB = new THREE.WebGLRenderTarget(w, h, rtOpts);
            if (this.renderer.outputColorSpace) {
                rtA.texture.colorSpace = this.renderer.outputColorSpace;
                rtB.texture.colorSpace = this.renderer.outputColorSpace;
            }
            const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
            const quadScene = new THREE.Scene();
            const material = new THREE.ShaderMaterial({
                uniforms: {
                    uTexA: { value: rtA.texture },
                    uTexB: { value: rtB.texture },
                    uMix: { value: 0.0 }
                },
                vertexShader: `
                    varying vec2 vUv;
                    void main() {
                        vUv = uv;
                        gl_Position = vec4(position.xy, 0.0, 1.0);
                    }
                `,
                fragmentShader: `
                    uniform sampler2D uTexA;
                    uniform sampler2D uTexB;
                    uniform float uMix;
                    varying vec2 vUv;
                    void main() {
                        vec4 a = texture2D(uTexA, vUv);
                        vec4 b = texture2D(uTexB, vUv);
                        gl_FragColor = mix(a, b, clamp(uMix, 0.0, 1.0));
                    }
                `,
                depthTest: false,
                depthWrite: false
            });
            const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
            quadScene.add(mesh);
            this._crossfade = { rtA, rtB, cam, quadScene, material, mesh, width: w, height: h };
        } else if (this._crossfade.width !== w || this._crossfade.height !== h) {
            this._crossfade.rtA.setSize(w, h);
            this._crossfade.rtB.setSize(w, h);
            this._crossfade.width = w;
            this._crossfade.height = h;
        }
        return this._crossfade;
    }

    /**
     * Composites both live scenes simultaneously via offscreen render targets while fading
     * smoothly from `oldScene` to `newScene` without dropping frames or flashing.
     */
    async _runLiveCrossfade(oldScene, newScene, durationMs = 1000, token = this._transitionToken) {
        if (typeof requestAnimationFrame !== 'function' || !this.renderer?.setRenderTarget) {
            return true;
        }
        const pipe = this._ensureCrossfadePipeline();
        if (!pipe) return true;

        const oldCam = oldScene?.activeCamera || oldScene?.camera;
        const newCam = newScene?.activeCamera || newScene?.camera;
        if (!oldScene?.scene || !newScene?.scene || !oldCam || !newCam) return true;

        const dur = Math.max(250, Number(durationMs) || 1000);
        const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const prevRt = typeof this.renderer.getRenderTarget === 'function' ? this.renderer.getRenderTarget() : null;

        return new Promise((resolve) => {
            const stepBlend = () => {
                if (token !== this._transitionToken) {
                    this.renderer.setRenderTarget(prevRt || null);
                    resolve(false);
                    return;
                }
                const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
                const rawT = Math.min(1, Math.max(0, (now - start) / dur));
                const smooth = rawT * rawT * (3 - 2 * rawT);

                const curPipe = this._ensureCrossfadePipeline();
                if (!curPipe) {
                    this.renderer.setRenderTarget(prevRt || null);
                    resolve(true);
                    return;
                }

                this.renderer.setScissorTest(false);
                this.renderer.setRenderTarget(curPipe.rtA);
                this.renderer.clear?.();
                this.renderer.render(oldScene.scene, oldCam);

                this.renderer.setRenderTarget(curPipe.rtB);
                this.renderer.clear?.();
                this.renderer.render(newScene.scene, newCam);

                curPipe.material.uniforms.uMix.value = smooth;
                this.renderer.setRenderTarget(null);
                this.renderer.setViewport(0, 0, curPipe.width, curPipe.height);
                this.renderer.clear?.();
                this.renderer.render(curPipe.quadScene, curPipe.cam);

                if (rawT < 1) {
                    requestAnimationFrame(stepBlend);
                } else {
                    resolve(true);
                }
            };
            stepBlend();
        });
    }

    /**
     * Starts playing the cued scene sequence.
     */
    async playSequence() {
        if (this.isSequencing) return;
        this.isSequencing = true;
        Logger.message("ViewManager: Starting scene sequence...");

        while (this.sceneQueue.length > 0 && this.isSequencing) {
            const item = this.sceneQueue.shift();
            const startTime = performance.now();
            if (typeof item.options?.getSceneData === 'function') {
                item.data = item.options.getSceneData();
            }

            if (this.uiManager && typeof this.uiManager.onSceneTransitionStart === 'function') {
                this.uiManager.onSceneTransitionStart(item.name);
            }

            // Verify preparation before starting live transition
            if (!this.preparedScenes.has(item.name)) {
                Logger.message(`ViewManager: Sequence item '${item.name}' not cached. Preparing before live switch.`);
                const scene = await this.sceneManager.prepareScene(item.name, item.data, () => {});
                if (!scene || !this.isSequencing) {
                    if (scene?.isActive) scene.onUnload();
                    if (!this.isSequencing) break;
                    Logger.error(`ViewManager: Failed to prepare '${item.name}'. Skipping to next sequence item.`);
                    continue;
                }
                this.addSceneToCache(item.name, scene);
                if (scene.isActive) scene.onUnload();
            }

            // 1. Start the new scene live BEFORE switching, cross-dissolving seamlessly from old -> new
            const success = await this.transitionToScene(item.name, item.data, item.options.transition);
            if (!this.isSequencing) break;

            if (success) {
                // 2. Run any data-generation / scene logic while active BEFORE preparing the next scene
                if (item.options.onActive) {
                    try {
                        await item.options.onActive(this.currentScene);
                    } catch (e) {
                        Logger.error(`ViewManager: Error in scene onActive callback for ${item.name}`, e);
                    }
                }
                if (!this.isSequencing) break;

                // 3. Pre-load next scene AFTER this step's data generation completed so it builds fully populated
                const nextItem = this.sceneQueue.length > 0 ? this.sceneQueue[0] : null;
                let nextScenePromise = null;
                if (nextItem) {
                    if (typeof nextItem.options?.getSceneData === 'function') {
                        nextItem.data = nextItem.options.getSceneData();
                    }
                    if (!this.preparedScenes.has(nextItem.name)) {
                        Logger.message(`ViewManager: Preparing next scene '${nextItem.name}' with complete data...`);
                        nextScenePromise = this.sceneManager.prepareScene(nextItem.name, nextItem.data, () => {}).then(scene => {
                            if (scene) {
                                this.addSceneToCache(nextItem.name, scene);
                                if (scene.isActive) scene.onUnload();
                            }
                            return scene;
                        });
                    }
                }

                // 4. Wait for minimum scene duration
                const elapsed = performance.now() - startTime;
                const safetyBuffer = this.systemLatency * this.safetyMarginFactor;
                const remainingTime = Math.max(0, (item.options.minDuration ?? item.options.duration) - elapsed);
                if (remainingTime > 0) {
                    await new Promise(resolve => setTimeout(resolve, remainingTime));
                }
                if (!this.isSequencing) break;

                // 5. Wait for scene completion if not auto-completing (cancellable via sequence:cancelled)
                if (item.options.autoComplete === false) {
                    if (this.currentScene && this.currentScene.isComplete) {
                        Logger.message(`ViewManager: Scene '${item.name}' already complete.`);
                    } else {
                        Logger.message(`ViewManager: Waiting for scene '${item.name}' to complete...`);
                        await new Promise(resolve => {
                            const cleanup = () => {
                                EventBus.off('scene:complete', onComplete);
                                EventBus.off('sequence:cancelled', onCancel);
                            };
                            const onComplete = (scene) => {
                                if (scene.constructor.name === item.name) {
                                    cleanup();
                                    resolve();
                                }
                            };
                            const onCancel = () => {
                                cleanup();
                                resolve();
                            };
                            EventBus.on('scene:complete', onComplete);
                            EventBus.on('sequence:cancelled', onCancel);
                        });
                    }
                }
                if (!this.isSequencing) break;

                const totalTime = performance.now() - startTime;
                if (totalTime < safetyBuffer) {
                    await new Promise(resolve => setTimeout(resolve, safetyBuffer - totalTime));
                }

                if (nextScenePromise) {
                    await nextScenePromise;
                }
            }

            if (this.uiManager && typeof this.uiManager.onSceneTransitionEnd === 'function') {
                this.uiManager.onSceneTransitionEnd(item.name);
            }
        }

        this.isSequencing = false;
        Logger.message("ViewManager: Scene sequence complete.");
    }

    /**
     * Switches cleanly by starting the new scene live BEFORE switching off the previous scene,
     * keeping the canvas visible at all times and cross-dissolving live on the GPU when supported.
     */
    async transitionToScene(sceneName, sceneData = {}, transitionOptions = null) {
        const funcName = 'ViewManager.transitionToScene';
        Logger.start(funcName, { sceneName });
        const token = ++this._transitionToken;

        // 1. Prepare the new scene (or retrieve from cache) while currentScene stays live
        let newScene = this.preparedScenes.get(sceneName);
        if (!newScene) {
            Logger.message(`Scene '${sceneName}' not in cache. Preparing...`);
            EventBus.emit('scene:loading', sceneName);

            const onProgress = (progress) => {
                EventBus.emit('scene:loading_progress', { sceneName, ...progress });
                if (!this.isSequencing) {
                    this.uiMessage.showMessage({
                        key: 'scene_loader',
                        title: 'Loading Scene',
                        template: 'loading_scene',
                        data: { message: progress.status || `Loading ...` },
                        showProgress: true,
                        progress: progress.percent
                    });
                }
            };

            newScene = await this.sceneManager.prepareScene(sceneName, sceneData, onProgress);

            if (!this.isSequencing) {
                this.uiMessage.closeMessage('scene_loader');
            }

            if (!newScene) {
                this.handleSceneLoadFailure(sceneName, "Preparation failed in SceneManager.");
                return false;
            }
            this.addSceneToCache(sceneName, newScene);
        } else {
            Logger.message(`Scene '${sceneName}' found in cache.`);
            if (sceneData && typeof newScene.updateSceneData === 'function') {
                newScene.updateSceneData(sceneData);
            }
        }

        if (token !== this._transitionToken) return false;

        const oldScene = this.currentScene;
        if (this.renderer && this.canvasContainer && this.renderer.domElement.parentNode !== this.canvasContainer) {
            this.canvasContainer.appendChild(this.renderer.domElement);
        }
        this.showCanvas();

        const useLiveCrossfade = Boolean(
            oldScene &&
            oldScene !== newScene &&
            transitionOptions &&
            this.renderer &&
            typeof this.renderer.setRenderTarget === 'function' &&
            typeof requestAnimationFrame === 'function'
        );

        // If entering the very first visual scene with a transition, hold a clean black curtain until frame 1 is warm
        if (!oldScene && transitionOptions && this.transitionOverlay) {
            this.transitionOverlay.style.backgroundImage = 'none';
            this.transitionOverlay.style.backgroundColor = transitionOptions.color || '#000000';
            this.transitionOverlay.style.transition = 'none';
            this.transitionOverlay.style.opacity = '1';
            this.transitionOverlay.style.display = 'block';
        }

        // 2. Start the new scene LIVE before switching / tearing down oldScene
        newScene.renderToScreen = false;
        await newScene.onLoad();

        if (token !== this._transitionToken) {
            if (newScene !== this.currentScene && newScene.isActive) {
                newScene.onUnload();
            }
            return false;
        }

        if (useLiveCrossfade) {
            oldScene.renderToScreen = false;
            const completed = await this._runLiveCrossfade(
                oldScene,
                newScene,
                transitionOptions.duration || 1000,
                token
            );

            if (!completed || token !== this._transitionToken) {
                if (newScene !== this.currentScene && newScene.isActive) {
                    newScene.onUnload();
                }
                return false;
            }

            // 3. Hand over primary display cleanly to the live newScene, then retire oldScene
            this.resetView();
            newScene.renderToScreen = true;
            this.currentScene = newScene;
            oldScene.onUnload();
            EventBus.emit('scene:unload', oldScene.constructor.name);
            if (this.transitionOverlay) {
                this.transitionOverlay.style.display = 'none';
            }
        } else {
            if (oldScene && oldScene !== newScene) {
                if (transitionOptions) {
                    await this.performTransitionStart(transitionOptions);
                }
                Logger.message(`Unloading previous scene: ${oldScene.constructor.name}`);
                oldScene.onUnload();
                EventBus.emit('scene:unload', oldScene.constructor.name);
            }
            this.resetView();
            newScene.renderToScreen = true;
            this.currentScene = newScene;

            if (typeof requestAnimationFrame === 'function') {
                newScene.renderFrame?.();
                await new Promise(r => requestAnimationFrame(r));
            }
            if (transitionOptions) {
                await this.performTransitionEnd({
                    type: 'fade',
                    duration: transitionOptions.duration || 900
                });
            } else if (this.transitionOverlay) {
                this.transitionOverlay.style.display = 'none';
            }
        }

        EventBus.emit('scene:load', sceneName, this.currentScene);
        if (this.uiManager && typeof this.uiManager.onSceneLoaded === 'function') {
            this.uiManager.onSceneLoaded(sceneName);
        }

        Logger.message(`Successfully transitioned to scene: ${sceneName}`);
        return true;
    }

    async performTransitionStart(options) {
        const type = options.type || 'fade';
        const duration = options.duration || 1000;
        const color = options.color || '#000000';
        const overlay = this.transitionOverlay;

        overlay.style.display = 'block';
        overlay.style.transition = 'none';
        overlay.style.opacity = '0';
        overlay.style.transform = 'none';
        overlay.style.clipPath = 'none';
        overlay.style.filter = 'none';

        // Check if we need to capture the screen
        const needsCapture = ['crossDissolve', 'wipe', 'circleWipe', 'iris', 'slide', 'zoom', 'push', 'pageTurn', 'glitch', 'whipPan'].includes(type);

        if (needsCapture && this.renderer && this.renderer.domElement) {
            try {
                const dataUrl = this.renderer.domElement.toDataURL();
                overlay.style.backgroundImage = `url("${dataUrl}")`;
                overlay.style.backgroundColor = 'transparent';
                overlay.style.opacity = '1'; // Show immediately to freeze frame
            } catch (e) {
                Logger.warn("ViewManager: Failed to capture screen for transition.", e);
                overlay.style.backgroundImage = 'none';
                overlay.style.backgroundColor = color; // Fallback
                overlay.style.opacity = '1';
            }
        } else {
            overlay.style.backgroundImage = 'none';
            overlay.style.backgroundColor = color;
            if (needsCapture) overlay.style.opacity = '1';
        }

        if (type === 'fade' || type === 'fadeToBlack') {
            // Fade to color
            void overlay.offsetWidth; // Force reflow
            overlay.style.transition = `opacity ${duration / 2}ms ease-in`;
            overlay.style.opacity = '1';
            await new Promise(r => setTimeout(r, duration / 2));
        } else {
            // For visual transitions, we already set opacity 1 (freeze frame).
            // Wait a frame to ensure it's rendered.
            await new Promise(r => requestAnimationFrame(r));
        }
    }

    async performTransitionEnd(options) {
        const type = options.type || 'fade';
        const duration = options.duration || 1000;
        const overlay = this.transitionOverlay;

        void overlay.offsetWidth; // Force reflow

        if (type === 'fade' || type === 'fadeToBlack') {
            overlay.style.transition = `opacity ${duration / 2}ms ease-out`;
            overlay.style.opacity = '0';
            await new Promise(r => setTimeout(r, duration / 2));
        }
        else if (type === 'crossDissolve') {
            overlay.style.transition = `opacity ${duration}ms ease`;
            overlay.style.opacity = '0';
            await new Promise(r => setTimeout(r, duration));
        }
        else if (type === 'wipe') {
            const direction = options.direction || 'right';
            overlay.style.transition = `clip-path ${duration}ms ease-in-out`;
            if (direction === 'right') overlay.style.clipPath = 'inset(0 0 0 100%)';
            else if (direction === 'left') overlay.style.clipPath = 'inset(0 100% 0 0)';
            else if (direction === 'up') overlay.style.clipPath = 'inset(0 0 100% 0)';
            else if (direction === 'down') overlay.style.clipPath = 'inset(100% 0 0 0)';
            await new Promise(r => setTimeout(r, duration));
        }
        else if (type === 'circleWipe' || type === 'iris') {
            overlay.style.transition = `clip-path ${duration}ms ease-in-out`;
            overlay.style.clipPath = 'circle(0% at 50% 50%)';
            await new Promise(r => setTimeout(r, duration));
        }
        else if (type === 'slide' || type === 'push') {
            const direction = options.direction || 'left';
            overlay.style.transition = `transform ${duration}ms ease-in-out`;
            if (direction === 'left') overlay.style.transform = 'translateX(-100%)';
            else if (direction === 'right') overlay.style.transform = 'translateX(100%)';
            else if (direction === 'up') overlay.style.transform = 'translateY(-100%)';
            else if (direction === 'down') overlay.style.transform = 'translateY(100%)';
            await new Promise(r => setTimeout(r, duration));
        }
        else if (type === 'zoom') {
            overlay.style.transition = `transform ${duration}ms ease-in, opacity ${duration}ms ease-out`;
            overlay.style.transform = 'scale(2)';
            overlay.style.opacity = '0';
            await new Promise(r => setTimeout(r, duration));
        }
        else {
            // Default fade out
            overlay.style.transition = `opacity ${duration}ms ease`;
            overlay.style.opacity = '0';
            await new Promise(r => setTimeout(r, duration));
        }

        overlay.style.display = 'none';
        overlay.style.backgroundImage = 'none';
        overlay.style.clipPath = 'none';
        overlay.style.transform = 'none';
    }

    addSceneToCache(sceneName, sceneInstance) {
        if (this.preparedScenes.size >= this.MAX_CACHE_SIZE) {
            // Evict the least recently used scene (first item in map)
            const lruSceneName = this.preparedScenes.keys().next().value;
            const lruScene = this.preparedScenes.get(lruSceneName);
            lruScene.dispose();
            this.preparedScenes.delete(lruSceneName);
            Logger.message(`Evicted scene '' from cache.`);
        }
        this.preparedScenes.set(sceneName, sceneInstance);
    }

    /**
     * Sets the currently selected component for placement.
     * @param {string} componentId - The ID of the component to be placed.
     */
    setActiveComponent(componentId) {
        this.activeComponentForPlacement = componentId;
        Logger.message(`ViewManager: Active component for placement set to `);
        // We can also emit an event here if other parts of the UI need to know
        EventBus.emit('component:select', componentId);
    }

    /**
     * Loads the planet surface scene for a given planet.
     * @param {object} planetData - The data for the planet to be displayed.
     */
    async showPlanetSurface(planetData) {
        Logger.message(`ViewManager: Showing planet surface for ${planetData.name}`);
        try {
            const success = await this.transitionToScene('PlanetSurfaceScene', planetData);
            if (!success) {
                this.handleSceneLoadFailure('PlanetSurfaceScene');
            }
        } catch (error) {
            Logger.error(`ViewManager: Error loading PlanetSurfaceScene:`, error);
            this.handleSceneLoadFailure('PlanetSurfaceScene');
        }
    }

    async showGalaxyMap(startLocation = null) {
        Logger.message(`ViewManager: showGalaxyMap called.`);
        if (!this.gameEngine.galaxy) {
            Logger.error(`ViewManager: galaxy object is missing from gameEngine.`);
            this.handleSceneLoadFailure('GalaxyMapScene', 'Galaxy data missing');
            return;
        }
        Logger.message(`ViewManager: galaxy object exists. Calling loadScene.`);
        try {
            const success = await this.transitionToScene('GalaxyMapScene', { galaxy: this.gameEngine.galaxy, startLocation: startLocation });
            if (!success) {
                this.handleSceneLoadFailure('GalaxyMapScene');
            } else {
                Logger.message(`ViewManager: loadScene for GalaxyMapScene completed.`);
            }
        } catch (error) {
            Logger.error(`ViewManager: Error loading GalaxyMapScene:`, error);
            this.handleSceneLoadFailure('GalaxyMapScene');
        }
    }

    async showSolarSystem(starData) {
        Logger.message(`ViewManager: Showing Solar System for ${starData.systemDetails.name}`);
        try {
            const success = await this.transitionToScene('LocalSpaceScene', { ...starData, galaxy: this.gameEngine.galaxy });
            if (!success) {
                this.handleSceneLoadFailure('LocalSpaceScene');
            }
        } catch (error) {
            Logger.error(`ViewManager: Error loading LocalSpaceScene:`, error);
            this.handleSceneLoadFailure('LocalSpaceScene');
        }
    }

    async showStationDialogue(dialogueData = {}) {
        Logger.message(`ViewManager: Opening DialogueScene for ${dialogueData.npc?.name || 'Station NPC'}`);
        try {
            const success = await this.transitionToScene('DialogueScene', dialogueData);
            if (!success) this.handleSceneLoadFailure('DialogueScene');
        } catch (error) {
            Logger.error(`ViewManager: Error loading DialogueScene:`, error);
            this.handleSceneLoadFailure('DialogueScene');
        }
    }

    async showShipyard(shipyardData = {}) {
        Logger.message(`ViewManager: Opening ShipyardScene at ${shipyardData.station?.name || 'Orbital Shipyard'}`);
        try {
            const success = await this.transitionToScene('ShipyardScene', shipyardData);
            if (!success) this.handleSceneLoadFailure('ShipyardScene');
        } catch (error) {
            Logger.error(`ViewManager: Error loading ShipyardScene:`, error);
            this.handleSceneLoadFailure('ShipyardScene');
        }
    }

    async showWormholeRace(raceData = {}) {
        Logger.message(`ViewManager: Launching WormholeRaceScene (${raceData.raceSpec?.name || 'League Race'})`);
        try {
            // Evict any prior finished/disposed race scene so Quick Play & Rematch always start fresh
            this.preparedScenes.delete('WormholeRaceScene');
            const success = await this.transitionToScene('WormholeRaceScene', raceData);
            this.preparedScenes.delete('WormholeRaceScene');
            if (!success) this.handleSceneLoadFailure('WormholeRaceScene');
        } catch (error) {
            Logger.error(`ViewManager: Error loading WormholeRaceScene:`, error);
            this.handleSceneLoadFailure('WormholeRaceScene');
        }
    }

    applyPerformanceBudget(budget = null) {
        const b = budget || this.performanceGovernor?.getBudget?.();
        if (!b || !this.renderer?.setPixelRatio) return;
        const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
        this.renderer.setPixelRatio(Math.min(dpr, b.pixelRatioCap || 2));
        this.resizeRenderer();
    }

    resizeRenderer(displayW = null, displayH = null) {
        const w = displayW || (typeof window !== 'undefined' ? window.innerWidth : 1280);
        const h = displayH || (typeof window !== 'undefined' ? window.innerHeight : 720);
        return this.viewportManager.applyToRenderer(this.renderer, w, h, {
            performanceGovernor: this.performanceGovernor
        });
    }

    applyGraphicsSettings(graphics = {}) {
        if (!graphics || typeof graphics !== 'object') return;
        if (graphics.shaderMode) {
            this.renderStyleManager.setMode(graphics.shaderMode);
        }
        if (graphics.panoramicMode) {
            this.panoramicRenderer.setMode(graphics.panoramicMode);
        }
        if (graphics.audioOnlyHarmonics !== undefined) {
            this.renderStyleManager.setAudioOnlyHarmonics(Boolean(graphics.audioOnlyHarmonics));
        }
        this.viewportManager.configure({
            renderScale: graphics.renderScale,
            upscaleFilter: graphics.upscaleFilter,
            dynamicResolution: graphics.dynamicResolution,
            subViewportScale: graphics.subViewportScale
        });
        this.resizeRenderer();
        if (this.currentScene?.scene) {
            this.renderStyleManager.applyToScene(this.currentScene.scene);
        }
    }

    setShaderMode(modeId) {
        const res = this.renderStyleManager.setMode(modeId);
        if (res.ok && this.currentScene?.scene) {
            this.renderStyleManager.applyToScene(this.currentScene.scene, modeId);
        }
        this.settingsStore?.updateSettings?.({ graphics: { shaderMode: modeId } });
        return res;
    }

    setRenderScale(scale, upscaleFilter = null) {
        this.viewportManager.configure({
            renderScale: scale,
            ...(upscaleFilter ? { upscaleFilter } : {})
        });
        const size = this.resizeRenderer();
        this.settingsStore?.updateSettings?.({
            graphics: {
                renderScale: this.viewportManager.renderScale,
                ...(upscaleFilter ? { upscaleFilter } : {})
            }
        });
        return size;
    }

    handleSceneLoadFailure(sceneName, reason = 'Unknown') {
        Logger.error(`ViewManager: CRITICAL FAILURE loading scene . Reason: `);

        // Fallback to main menu if not already there
        if (sceneName !== 'MainMenuScene') {
            Logger.message("ViewManager: Attempting fallback to Main Menu.");
            this.showMainMenu();
        } else {
            // If Main Menu fails, we are in trouble.
            console.error("Critical Error: Unable to load Main Menu. Game is in an unrecoverable state.");
            alert("Critical Error: Unable to load game views. Please refresh the page.");
        }
    }

    /**
     * Transitions the view to the Main Menu.
     * Called by LoaderManager when loading is complete.
     */
    showMainMenu(options = {}) {
        Logger.message("ViewManager: Showing Main Menu.");
        this._transitionToken++;
        this.isSequencing = false;
        this.sceneQueue.length = 0;
        EventBus.emit('sequence:cancelled');
        if (this.transitionOverlay) {
            this.transitionOverlay.style.display = 'none';
            this.transitionOverlay.style.opacity = '0';
        }
        const keepBackdrop = Boolean(
            options?.keepBackdropScene &&
            this.currentScene &&
            this.currentScene.constructor?.name === 'WormholePortalScene'
        );
        if (keepBackdrop) {
            this.showCanvas();
        } else {
            if (this.currentScene) {
                this.currentScene.onUnload();
                this.currentScene = null;
            }
            this.hideCanvas();
        }
        IntroSequenceUI.hide();
        try {
            if (this.uiManager && typeof this.uiManager.showMainMenu === 'function') {
                this.uiManager.showMainMenu();
            } else {
                throw new Error("UIManager missing or invalid");
            }
        } catch (e) {
            Logger.warn("ViewManager: UIManager.showMainMenu failed, using fallback.", e);
            // Try multiple common IDs for the main menu
            const menu = document.getElementById('main-menu') ||
                document.getElementById('mainMenu') ||
                document.querySelector('.main-menu');

            if (menu) {
                Logger.message("ViewManager: Found Main Menu element, forcing display.");
                menu.style.display = 'flex';
                menu.style.flexDirection = 'column';
                menu.style.justifyContent = 'center';
                menu.style.alignItems = 'center';
                menu.classList.add('menu-reveal');
            }
        }
    }

    async initWebGPUBackend(options = {}) {
        return await this.renderBackend.initialize(options);
    }

    getRenderBackendDiagnostics() {
        return this.renderBackend.getDiagnostics();
    }

    getVFXManager() {
        if (!this._vfxManager) {
            // Lazy dynamic creation to avoid heavy startup cost when headless
            this._vfxManager = null;
        }
        return this._vfxManager;
    }

    async ensureVFXManager() {
        if (!this._vfxManager) {
            const { SceneVFXManager } = await import('../rendering/SceneVFXManager.js');
            this._vfxManager = new SceneVFXManager();
        }
        return this._vfxManager;
    }

    applyRenderEngineSettings(patch = {}) {
        const engine = this.getNodeRenderEngine();
        const next = engine.applyRenderSettings(patch);
        this.settingsStore?.updateSettings?.({ renderEngine: next });
        return next;
    }

    getNodeRenderEngine() {
        if (!this.nodeRenderEngine) {
            this.nodeRenderEngine = new NodeBasedRenderEngine({
                scene: this.currentScene?.scene || null,
                renderer: this.renderer || null,
                presetKey: this.activeRenderPipelinePreset || 'PAINTERLY_540P'
            });
        }
        return this.nodeRenderEngine;
    }

    rewireRenderPipelineNode(nodeIdOrKey, bindingPatch = {}) {
        return this.getNodeRenderEngine().rewireNode(nodeIdOrKey, bindingPatch);
    }

    setRenderPipelinePreset(presetId, options = {}) {
        const res = this.renderStyleManager.setPipelinePreset(presetId);
        if (res.ok) {
            this.activeRenderPipelinePreset = res.activePipelinePreset;
            this.getNodeRenderEngine().loadPreset(res.activePipelinePreset);
            const width = options.width || (typeof window !== 'undefined' ? window.innerWidth : 1920);
            const height = options.height || (typeof window !== 'undefined' ? window.innerHeight : 1080);
            const internalRes = computeInternalResolution(width, height, res.activePipelinePreset);
            return {
                ok: true,
                activePipelinePreset: res.activePipelinePreset,
                preset: res.preset || RENDER_PIPELINE_PRESETS[res.activePipelinePreset],
                internalResolution: internalRes,
                diagnostics: this.nodeRenderEngine.getDiagnostics()
            };
        }
        return res;
    }
}
