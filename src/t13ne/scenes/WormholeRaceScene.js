/**
 * @module Scenes/WormholeRaceScene
 * @description Stage 8.3 Complete Playable Race Loop supporting Wormhole Tunnel racing,
 * Ground Shield-Rolling tutorial mode (planetCourse.js), and dual-floor Hyperspace leagues,
 * complete with multi-ship AI opponents, 5-role crew stations, scene camera handoffs,
 * pre-race avatar roster prewarm hook, and idempotent T13Session Ordeal bridging.
 */
import * as THREE from 'three';
import Logger from '../core/Logger.js';
import { Scene } from '../core/Scene.js';
import { Controls } from '../core/Controls.js';
import { WormholeEnvironment } from '../procgen/galaxy/WormholeEnvironment.js';
import { createWormholeShaderMaterial } from '../rendering/WormholeShader.js';
import { buildPlanetCourse } from '../modules/minigames/adapters/planetSurface/planetCourse.js';
import { createBasicWormholeRacer } from '../procgen/ships/T13ShipBlueprint.js';
import { WormholeFlightController } from '../games/wormhole-racers/WormholeFlightController.js';
import { CrewStationsController } from '../games/wormhole-racers/CrewStationsController.js';
import { RacingOrdealBridge } from '../games/wormhole-racers/RacingOrdealBridge.js';
import { ShipInteriorController } from '../games/wormhole-racers/ShipInteriorController.js';
import { EnginePerformanceGovernor } from '../core/PerformanceMonitor.js';
import { UnifiedCameraController } from '../core/UnifiedCameraController.js';
import { UnifiedLODManager } from '../procgen/lod/UnifiedLODManager.js';
import { CommsWindowController } from '../core/CommsWindowController.js';
import { WormholeRacerAIController } from '../games/wormhole-racers/WormholeRacingAI.js';
import { resolveSpeciesFovProfile } from '../games/wormhole-racers/WormholeSpeciesAdapter.js';
import {
    SHIPS_ROSTER_NAMES_DEFAULT,
    PLAYER_DEFAULT_CREW_ROSTER
} from '../games/wormhole-racers/aiRosterDefaults.js';

const DEFAULT_PLANET_CARDS = {
    'open-ground': [{ pips: '4' }],
    ridge: [{ pips: '9' }, { pips: '8' }],
    'run-in': [{ pips: '5' }]
};

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export class WormholeRaceScene extends Scene {
    /**
     * Supports both canonical T13 Scene signature `(viewManager, sceneData)` and
     * single-argument headless construction `(options)` for Node simulation tests.
     */
    constructor(viewManagerOrOptions = {}, sceneData = null) {
        const isVM = Boolean(viewManagerOrOptions && (
            viewManagerOrOptions.sceneManager ||
            viewManagerOrOptions.uiManager ||
            viewManagerOrOptions.viewportManager ||
            viewManagerOrOptions.gameEngine
        ));
        const options = isVM ? (sceneData || {}) : (viewManagerOrOptions || {});
        super(isVM ? viewManagerOrOptions : null, { ...options, renderMode: '3d' });

        const funcName = 'WormholeRaceScene.constructor';
        Logger.start(funcName);

        this.raceId = options.raceId || `race-${Date.now()}`;
        this.raceMode = options.raceMode || 'wormhole'; // 'wormhole' | 'ground' | 'hyperspace'
        this.phase = 'loading'; // 'loading' -> 'countdown' -> 'racing' -> 'finished'
        this.countdownRemaining = Number.isFinite(options.countdownSeconds) ? Math.max(0, options.countdownSeconds) : 3.0;
        this.elapsedRaceTime = 0;

        this.shouldUpdateControls = false;
        this.camera = this.activeCamera || new THREE.PerspectiveCamera(65, 16 / 9, 0.5, 25000);
        this.camera.fov = 65;
        this.camera.near = 0.5;
        this.camera.far = 25000;
        this.camera.updateProjectionMatrix?.();
        this.handoffSourceScene = null;
        this.prewarmStats = { warmedCount: 0, completed: false };

        this.startSystem = options.startSystem || { id: 'sys-alpha', name: 'Aurelia', x: 0, y: 0, z: 0 };
        this.endSystem = options.endSystem || { id: 'sys-beta', name: 'Cygnus', x: 0, y: 0, z: 3000 };
        this.topology = options.topology || (this.raceMode === 'wormhole' ? 'helix' : 'straight');

        // Build Environment / Course according to race mode
        this.wormholeEnv = new WormholeEnvironment(
            this.startSystem,
            this.endSystem,
            this.topology === 'orbital' ? 'Orbital' : 'Straight Line',
            {
                topology: this.raceMode === 'wormhole' ? this.topology : 'straight',
                length: Number.isFinite(options.length) ? options.length : 1800,
                engineMode: options.engineMode || 'Ionian',
                tuning: options.tuning || [1, 1],
                isOfficialRace: options.isOfficialRace !== undefined ? Boolean(options.isOfficialRace) : true,
                ordealStagesByKey: options.ordealStagesByKey || null,
                transitSystems: options.transitSystems || null
            }
        );

        this.planetCourse = this.raceMode === 'ground'
            ? buildPlanetCourse({ stageCardsByKey: options.planetStageCards || DEFAULT_PLANET_CARDS })
            : null;
        this.hyperspaceFloorSeparation = Number.isFinite(options.hyperspaceFloorSeparation) ? options.hyperspaceFloorSeparation : 36;

        // Engine Governor, Unified Camera (1st/3rd person), Unified LOD & Comms Window
        this.performanceGovernor = options.performanceGovernor || new EnginePerformanceGovernor();
        this.cameraController = options.cameraController || new UnifiedCameraController({
            perspective: options.perspective || 'third_person',
            context: options.cameraContext || 'flight'
        });
        this.lodManager = options.lodManager || new UnifiedLODManager();
        this.commsWindow = options.commsWindow || new CommsWindowController();

        // Build Visual Tunnel / Ground / Hyperspace Dual-Floor Geometry
        this.trackMesh = null;
        this._buildTrackVisuals();
        if (this.trackMesh) {
            this.lodManager.register(this.trackMesh, {
                id: 'wormhole-track-mesh',
                category: 'wormhole',
                alwaysVisible: true
            });
        }

        // Setup Player Ship + Full Multi-Station Crew AI Assist + AI Opponent Crews
        this.leagueTier = options.leagueTier || 'orbital';
        this.allowWeapons = Boolean(options.allowWeapons);
        this.psychosocialAdapter = options.psychosocialAdapter || null;
        this.pilotName = String(options.pilotName || options.playerCrewRoster?.pilot?.name || 'Rookie Pilot');

        const isCoreSolo = this.leagueTier === 'core';
        const resolvedPlayerRoster = isCoreSolo
            ? { pilot: { name: this.pilotName, species: 'SPECIES_HUMANS', role: 'pilot' } }
            : {
                pilot: { name: this.pilotName, species: 'SPECIES_HUMANS', role: 'pilot' },
                ...PLAYER_DEFAULT_CREW_ROSTER,
                ...(options.playerCrewRoster || {})
            };

        this.playerShip = options.playerShip || createBasicWormholeRacer({ id: 'player-sparrow', name: `${this.pilotName}'s Sparrow Mk-I` });
        if (this.playerShip.crew) {
            for (const [roleId, mate] of Object.entries(resolvedPlayerRoster)) {
                if (this.playerShip.crew[roleId]) {
                    this.playerShip.crew[roleId].name = mate.name;
                    this.playerShip.crew[roleId].species = mate.species || 'SPECIES_HUMANS';
                }
            }
        }
        this.playerFlight = new WormholeFlightController(this.playerShip, this.wormholeEnv, {
            startU: 0.02,
            startSpeed: options.startSpeed ?? 220
        });
        this.playerCrew = new CrewStationsController(this.playerFlight, {
            performanceGovernor: this.performanceGovernor,
            crewRoster: resolvedPlayerRoster,
            leagueTier: this.leagueTier,
            psychosocialAdapter: this.psychosocialAdapter,
            allowWeapons: this.allowWeapons
        });

        // Multi-role local player, Species FOV Link & Walkable 3D Ship Interior
        this.localRoleId = options.localRoleId || 'pilot';
        this.localCrewId = options.localCrewId || 'local-player';
        this.playerProfile = options.playerProfile || null;
        this.playerSpeciesId = options.playerSpeciesId
            || this.playerProfile?.speciesId
            || resolvedPlayerRoster?.[this.localRoleId]?.species
            || 'SPECIES_HUMANS';
        this.speciesFovProfile = this.playerProfile?.fovProfile || resolveSpeciesFovProfile(this.playerSpeciesId);
        this.cameraController.setSpeciesFovProfile?.(this.speciesFovProfile);
        if (Number.isFinite(Number(options.fovPercent))) {
            this.cameraController.setFovPercent?.(Number(options.fovPercent));
        }
        this.camera.fov = this.cameraController.getEffectiveVerticalFov?.(16 / 9) || 63;
        this.camera.updateProjectionMatrix?.();
        this._prevForwardSpeed = this.playerFlight?.forwardSpeed || 0;

        this.shipInterior = new ShipInteriorController(this.playerShip, {
            requiresPipedGravity: options.requiresPipedGravity
        });
        this.shipInterior.spawnCrewInRole(this.localCrewId, this.localRoleId, {
            playerProfile: this.playerProfile,
            speciesId: this.playerSpeciesId
        });
        this.onHudUpdate = typeof options.onHudUpdate === 'function' ? options.onHudUpdate : null;

        this.scene.add(this.playerFlight.mesh);
        this.lodManager.register(this.playerFlight.mesh, {
            id: this.playerShip.id || 'player-racer',
            category: 'ship',
            alwaysVisible: true
        });

        this.opponents = [];
        const oppCount = Math.max(0, Math.min(8, Number(options.opponentCount ?? 2)));
        const customProfiles = Array.isArray(options.opponentProfiles) ? options.opponentProfiles : [];
        for (let i = 0; i < oppCount; i++) {
            const rosterEntry = customProfiles[i] || SHIPS_ROSTER_NAMES_DEFAULT[i % SHIPS_ROSTER_NAMES_DEFAULT.length];
            const pilotName = rosterEntry.name || `Rival Racer ${i + 1}`;
            const startTheta = ((i + 1) * Math.PI * 2) / (oppCount + 1);
            const rawRoster = rosterEntry.crewRoster || {
                pilot: { name: pilotName, species: rosterEntry.species || 'SPECIES_HUMANS', role: 'pilot' }
            };
            const oppCrewRoster = isCoreSolo
                ? { pilot: rawRoster.pilot || { name: pilotName, species: rosterEntry.species || 'SPECIES_HUMANS', role: 'pilot' } }
                : rawRoster;

            const oppCrewSlots = isCoreSolo
                ? { pilot: { isAI: true, occupantId: `ai-pilot-${i + 1}`, name: pilotName, species: oppCrewRoster.pilot?.species } }
                : {
                    pilot: { isAI: true, occupantId: `ai-pilot-${i + 1}`, name: oppCrewRoster.pilot?.name || pilotName, species: oppCrewRoster.pilot?.species },
                    navigator: { isAI: true, occupantId: `ai-nav-${i + 1}`, name: oppCrewRoster.navigator?.name, species: oppCrewRoster.navigator?.species },
                    engineer: { isAI: true, occupantId: `ai-eng-${i + 1}`, name: oppCrewRoster.engineer?.name, species: oppCrewRoster.engineer?.species },
                    gunner: { isAI: true, occupantId: `ai-gun-${i + 1}`, name: oppCrewRoster.gunner?.name, species: oppCrewRoster.gunner?.species },
                    marine_security: { isAI: true, occupantId: `ai-sec-${i + 1}`, name: oppCrewRoster.marine_security?.name, species: oppCrewRoster.marine_security?.species }
                };

            const aiShip = createBasicWormholeRacer({
                id: rosterEntry.id || `rival-${i + 1}`,
                name: `${pilotName} — Rival Mk-${i + 1}`,
                crew: oppCrewSlots
            });
            const aiFlight = new WormholeFlightController(aiShip, this.wormholeEnv, {
                startU: 0.02,
                startTheta,
                startSpeed: 195 + i * 12
            });
            const aiCrew = new CrewStationsController(aiFlight, {
                performanceGovernor: this.performanceGovernor,
                crewRoster: oppCrewRoster,
                leagueTier: this.leagueTier,
                psychosocialAdapter: this.psychosocialAdapter,
                allowWeapons: this.allowWeapons
            });
            const aiController = new WormholeRacerAIController({
                name: pilotName,
                species: oppCrewRoster.pilot?.species || rosterEntry.species || 'SPECIES_HUMANS',
                role: rosterEntry.role || 'pilot',
                leagueTier: this.leagueTier,
                psychosocialAdapter: this.psychosocialAdapter,
                characterId: rosterEntry.id || `rival-${i + 1}`,
                customModifiers: rosterEntry.modifiers || null,
                preferredTheta: startTheta
            });
            this.scene.add(aiFlight.mesh);
            this.lodManager.register(aiFlight.mesh, {
                id: aiShip.id,
                category: 'ship',
                alwaysVisible: true
            });
            this.opponents.push({
                ship: aiShip,
                flight: aiFlight,
                crew: aiCrew,
                ai: aiController,
                pilotName,
                crewRoster: oppCrewRoster,
                finished: false,
                finishTime: null
            });
        }

        this.playerFinished = false;
        this.playerFinishTime = null;
        this._lastStageIndex = -1;
        this._checkpointCount = 3;

        // Ordeal ↔ T13Session Bridge
        this.ordealBridge = options.ordealBridge || new RacingOrdealBridge(options.session || null, {
            actorId: options.actorId,
            characterId: options.characterId,
            descendantId: options.descendantId,
            plotId: options.plotId,
            stakes: options.stakes || 'Medium'
        });
        this.isPrepared = true;

        Logger.end(funcName);
    }

    async _prepare(onProgress = () => {}) {
        if (typeof onProgress === 'function') onProgress(1);
    }

    onLoad() {
        this.isActive = true;
        this.isLoaded = true;
        if (this.viewManager?.renderStyleManager) {
            this.viewManager.renderStyleManager.applyToScene(this.scene);
            if (this.shipInterior?.interiorScene) {
                this.viewManager.renderStyleManager.applyToScene(this.shipInterior.interiorScene);
            }
        }
        if (typeof requestAnimationFrame === 'function' && this.renderer) {
            this.animate();
        }
        this.isPlaying = true;
    }

    onUnload() {
        this.viewManager?.viewportManager?.removeRegion?.('wall-monitor');
        super.onUnload();
    }

    updateSceneData(data = {}) {
        super.updateContext(data);
        if (data.localRoleId) {
            this.switchLocalRole(data.localRoleId);
        }
    }

    switchLocalRole(roleId = 'pilot') {
        const nextRole = String(roleId || 'pilot');
        this.localRoleId = nextRole;
        const crew = this.shipInterior.spawnCrewInRole(this.localCrewId, nextRole);
        this.setCameraContext(this.shipInterior.shouldRenderExteriorTunnel(this.localCrewId) ? 'flight' : 'interior');
        return crew;
    }

    handleInteriorInput(input = {}, dt = 1 / 60) {
        const res = {};
        if (input.toggleMagBoots) {
            res.magGear = this.shipInterior.toggleMagGear(this.localCrewId);
        }
        if (input.leaveSeat) {
            res.leaveSeat = this.shipInterior.leaveSeat(this.localCrewId);
        }
        if (input.interact) {
            res.interact = this.shipInterior.interactNearest(this.localCrewId);
        }
        if (input.moveForward || input.moveRight || input.yawDelta) {
            const curSeg = this.wormholeEnv.getSectionAt?.(this.playerFlight.u);
            res.move = this.shipInterior.moveCrew(this.localCrewId, {
                forward: input.moveForward || 0,
                right: input.moveRight || 0,
                sprint: Boolean(input.sprint),
                yawDelta: input.yawDelta || 0
            }, dt, {
                vortexActive: !this.playerFlight.ejected,
                vortexHarmony: this.playerFlight.harmonyScore,
                turbulence: curSeg?.instability || 0.3,
                time: this.elapsedRaceTime
            });
        }
        return res;
    }

    _sampleBrowserControls() {
        if (typeof window === 'undefined' || !Controls?.isActionActive) return {};
        const forward = (Controls.isActionActive('MOVE_FORWARD') ? 1 : 0) - (Controls.isActionActive('BRAKE_BACKWARD') ? 1 : 0);
        const steer = (Controls.isActionActive('STEER_RIGHT') ? 1 : 0) - (Controls.isActionActive('STEER_LEFT') ? 1 : 0);
        const compressShield = Controls.isActionActive('SLIDE_JUMP');
        const scoopActive = Controls.isActionActive('SCOOP_TOGGLE');
        return { forward, steer, compressShield, ...(scoopActive ? { toggleScoop: true } : {}) };
    }

    update(time, deltaMs = 16.67) {
        const dt = Math.min(0.05, Math.max(0.001, (Number(deltaMs) || 16.67) / 1000));
        const liveControls = this._sampleBrowserControls();
        const hud = this.step(dt, liveControls);
        if (this.onHudUpdate) {
            this.onHudUpdate(hud);
        }
        return hud;
    }

    renderFrame() {
        const renderer = this.renderer || this.viewManager?.renderer;
        if (!renderer) return;
        const vm = this.viewManager;
        const showTunnel = this.shipInterior.shouldRenderExteriorTunnel(this.localCrewId);
        const crew = this.shipInterior.crewMembers.get(this.localCrewId);

        let primaryScene = this.scene;
        let primaryCamera = this.camera;

        // Windowless rooms (e.g. Engine Room / Security) render the 3D Ship Interior as primary view
        // and only render an exterior tunnel wall-monitor PIP if equipped in that room!
        if (!showTunnel || (crew && !crew.seatedConsoleId)) {
            this.shipInterior.updateInteriorCamera(this.localCrewId, this.cameraController.perspective);
            primaryScene = this.shipInterior.interiorScene;
            primaryCamera = this.shipInterior.interiorCamera;
            if (vm?.viewportManager && this.shipInterior.shouldShowWallMonitor(this.localCrewId)) {
                vm.viewportManager.registerRegion('wall-monitor', {
                    label: 'External Wormhole Monitor',
                    x: 0.66,
                    y: 0.62,
                    width: 0.31,
                    height: 0.31,
                    scene: this.scene,
                    camera: this.camera,
                    active: true
                });
            } else {
                vm?.viewportManager?.removeRegion?.('wall-monitor');
            }
        } else {
            vm?.viewportManager?.removeRegion?.('wall-monitor');
        }

        if (vm?.renderStyleManager) {
            vm.renderStyleManager.applyToScene(primaryScene);
        }
        const hFov = this.cameraController.currentHorizontalFov || this.cameraController.getEffectiveBaseFov?.() || 95;
        if (hFov > 140 && vm?.panoramicRenderer && primaryScene === this.scene) {
            const size = vm.viewportManager?.getState?.() || {};
            vm.panoramicRenderer.render(renderer, primaryScene, primaryCamera, {
                horizontalFovDeg: hFov,
                speciesId: this.playerSpeciesId,
                eyeCount: this.speciesFovProfile?.eyeCount || 8,
                renderW: size.internalWidth || 1280,
                renderH: size.internalHeight || 720,
                renderScale: size.renderScale || 1.0,
                performanceGovernor: this.performanceGovernor
            });
        } else if (vm?.viewportManager?.renderComposite) {
            vm.viewportManager.renderComposite(renderer, primaryScene, primaryCamera);
        } else {
            renderer.render(primaryScene, primaryCamera);
        }
    }

    _buildTrackVisuals() {
        const lightA = new THREE.AmbientLight(0xffffff, 0.7);
        const lightB = new THREE.DirectionalLight(0xd8b236, 1.1);
        lightB.position.set(100, 180, 120);
        this.scene.add(lightA, lightB);

        if (this.raceMode === 'wormhole') {
            const geom = this.wormholeEnv.buildTunnelGeometry({ axialSegments: 64, radialSegments: 16 });
            const mat = createWormholeShaderMaterial({ speed: 1.2 });
            this.trackMesh = new THREE.Mesh(geom, mat);
            this.scene.add(this.trackMesh);
        } else if (this.raceMode === 'ground') {
            const groundGeom = new THREE.PlaneGeometry(160, this.wormholeEnv.length, 8, 24);
            groundGeom.rotateX(-Math.PI / 2);
            groundGeom.translate(0, 0, this.wormholeEnv.length / 2);
            this.trackMesh = new THREE.Mesh(groundGeom, new THREE.MeshLambertMaterial({ color: 0x3b2d5e, wireframe: false }));
            this.scene.add(this.trackMesh);
        } else {
            // Dual-floor Hyperspace league mode (lower floor + inverted upper ceiling)
            const group = new THREE.Group();
            const lower = new THREE.Mesh(
                new THREE.PlaneGeometry(140, this.wormholeEnv.length, 8, 24).rotateX(-Math.PI / 2).translate(0, -this.hyperspaceFloorSeparation * 0.5, this.wormholeEnv.length / 2),
                new THREE.MeshLambertMaterial({ color: 0x161642 })
            );
            const upper = new THREE.Mesh(
                new THREE.PlaneGeometry(140, this.wormholeEnv.length, 8, 24).rotateX(Math.PI / 2).translate(0, this.hyperspaceFloorSeparation * 0.5, this.wormholeEnv.length / 2),
                new THREE.MeshLambertMaterial({ color: 0x26206b })
            );
            group.add(lower, upper);
            this.trackMesh = group;
            this.scene.add(this.trackMesh);
        }
    }

    /**
     * Preserves continuous camera & player ship transform when handing off from intro scenes
     * (LocalSpaceScene / PlanetaryOrbitScene / ShipShowcaseScene).
     */
    enterFromScene(handoff = {}) {
        this.handoffSourceScene = handoff.fromScene || 'LocalSpaceScene';
        if (handoff.cameraPosition) {
            this.camera.position.set(
                handoff.cameraPosition.x || 0,
                handoff.cameraPosition.y || 0,
                handoff.cameraPosition.z || 0
            );
        }
        if (handoff.cameraQuaternion) {
            this.camera.quaternion.set(
                handoff.cameraQuaternion.x || 0,
                handoff.cameraQuaternion.y || 0,
                handoff.cameraQuaternion.z || 0,
                Number.isFinite(handoff.cameraQuaternion.w) ? handoff.cameraQuaternion.w : 1
            ).normalize();
        }
        if (handoff.startOrdeal !== false) {
            this.ordealBridge.startRaceOrdeal({
                raceId: this.raceId,
                numStages: this._checkpointCount
            });
        }
        this.phase = this.countdownRemaining > 0 ? 'countdown' : 'racing';
        return this.getHandoffState();
    }

    getHandoffState() {
        return {
            fromScene: this.handoffSourceScene,
            phase: this.phase,
            raceMode: this.raceMode,
            perspective: this.cameraController.perspective,
            cameraContext: this.cameraController.context,
            cameraPosition: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
            cameraQuaternion: {
                x: this.camera.quaternion.x,
                y: this.camera.quaternion.y,
                z: this.camera.quaternion.z,
                w: this.camera.quaternion.w
            }
        };
    }

    setPerspective(mode) {
        return this.cameraController.setPerspective(mode);
    }

    togglePerspective() {
        return this.cameraController.togglePerspective();
    }

    setCameraContext(context) {
        return this.cameraController.setContext(context);
    }

    applyUnifiedInput(rawInput = {}) {
        if (rawInput.togglePerspective) {
            this.togglePerspective();
        }
        return this.cameraController.normalizeControls(rawInput, this.cameraController.context);
    }

    setPerformanceMode(modeOrFps, explicitBudget = null) {
        if (explicitBudget?.fps) {
            return this.performanceGovernor.setTargetFpsOverride(explicitBudget.fps);
        }
        if (typeof modeOrFps === 'number') {
            return this.performanceGovernor.setTargetFpsOverride(modeOrFps);
        }
        const map = { high: 60, medium: 40, low: 22, survival: 15 };
        return this.performanceGovernor.setTargetFpsOverride(map[modeOrFps] ?? 60);
    }

    recordFrameTime(frameMs) {
        return this.performanceGovernor.recordFrame(frameMs);
    }

    /**
     * Runs pre-race loading screen ship/100-avatar roster prewarm hook.
     */
    async prewarmRoster(rosterCount = 100, prewarmCallback = null) {
        if (typeof prewarmCallback === 'function') {
            await prewarmCallback(rosterCount);
        }
        this.prewarmStats = { warmedCount: Math.max(0, Number(rosterCount) || 0), completed: true };
        if (this.phase === 'loading') {
            this.phase = this.countdownRemaining > 0 ? 'countdown' : 'racing';
        }
        return this.prewarmStats;
    }

    /**
     * Evaluates current active surface section for Ground Mode via planetCourse.js.
     */
    getGroundSectionAt(u) {
        if (!this.planetCourse) return null;
        const tickPos = clamp01(u) * this.planetCourse.totalTicks;
        let acc = 0;
        for (const sec of this.planetCourse.sections) {
            acc += sec.ticks;
            if (tickPos <= acc) return sec;
        }
        return this.planetCourse.sections[this.planetCourse.sections.length - 1] || null;
    }

    /**
     * Evaluates hyperspace floor polarity ('lower' | 'upper') for Hyperspace Mode.
     */
    getHyperspaceSurfaceAt(racerFlight) {
        const y = racerFlight.mesh.position.y;
        return y >= 0 ? 'upper-inverted-floor' : 'lower-floor';
    }

    step(dt = 1 / 60, playerControls = {}) {
        const budget = this.performanceGovernor.getBudget();
        const safeStep = this.performanceGovernor.computeSafeStep(dt, 1 / 60);
        const stepDt = safeStep.stepDt;

        if (this.phase === 'loading') {
            this.phase = this.countdownRemaining > 0 ? 'countdown' : 'racing';
        }

        if (this.phase === 'countdown') {
            this.countdownRemaining = Math.max(0, this.countdownRemaining - stepDt);
            if (this.countdownRemaining <= 0) {
                this.phase = 'racing';
                this.ordealBridge.startRaceOrdeal({ raceId: this.raceId, numStages: this._checkpointCount });
                const callout = this.playerCrew.emitCommsCallout({
                    speakerRole: 'navigator',
                    text: `Vortex stabilized in ${this.wormholeEnv.song.modeName} — launch!`,
                    species: 'human',
                    formation: 'Key'
                });
                this.commsWindow.openChannel({
                    id: callout.id,
                    title: 'Navigator Link',
                    speakerName: callout.speakerName,
                    speakerRole: 'navigator',
                    text: callout.text
                });
            }
            this._updateFollowCamera(stepDt, budget);
            this.lodManager.update(this.camera, budget);
            this.commsWindow.step(stepDt, { wormholeInstability: 0, budget });
            return this.getRaceHudSnapshot();
        }

        if (this.phase === 'finished') {
            this.lodManager.update(this.camera, budget);
            return this.getRaceHudSnapshot();
        }

        this.elapsedRaceTime += stepDt;

        // Accept unified control objects cleanly in both 1st and 3rd person perspectives
        const mappedControls = playerControls && (
            playerControls.forward !== undefined ||
            playerControls.strafe !== undefined ||
            playerControls.togglePerspective !== undefined
        )
            ? this.applyUnifiedInput(playerControls)
            : playerControls;

        // Ground Mode overrides: disable aerial vortex roll when strict ground mode runs
        const effectivePlayerControls = this.raceMode === 'ground'
            ? { ...mappedControls, laneId: 'firm' }
            : mappedControls;

        // 1. Step Player + AI Crew Stations & Flight (budget scales helpers; manual flight stays unconstrained)
        const playerCrewOut = this.playerCrew.step(stepDt, effectivePlayerControls, {
            budget,
            opponents: this.opponents,
            allowWeapons: this.allowWeapons
        });

        // Hyperspace inversion jump between lower floor and upper ceiling
        if (this.raceMode === 'hyperspace') {
            const halfSep = this.hyperspaceFloorSeparation * 0.5;
            const yTarget = this.playerFlight.theta % (Math.PI * 2) > Math.PI ? halfSep - 2 : -(halfSep - 2);
            this.playerFlight.mesh.position.y = THREE.MathUtils.lerp(this.playerFlight.mesh.position.y, yTarget, 0.2);
        }

        for (const opp of this.opponents) {
            if (!opp.finished) {
                const aiControls = opp.ai
                    ? opp.ai.computeControls({
                        flight: opp.flight,
                        crew: opp.crew,
                        env: this.wormholeEnv,
                        playerFlight: this.playerFlight,
                        opponents: this.opponents,
                        crewDynamics: opp.crew.crewDynamics,
                        navDirective: opp.crew.crewDynamics?.lastNavDirective || null,
                        dt: stepDt,
                        elapsedTime: this.elapsedRaceTime,
                        allowWeapons: this.allowWeapons
                    })
                    : { thrust: 0.78 };
                opp.crew.step(stepDt, aiControls, {
                    budget,
                    playerFlight: this.playerFlight,
                    opponents: this.opponents,
                    allowWeapons: this.allowWeapons
                });
                if (opp.flight.u >= 0.995) {
                    opp.finished = true;
                    opp.finishTime = this.elapsedRaceTime;
                }
            }
        }

        // 2. Update Wormhole Visual Geometry (zero-alloc path, full vertex integrity guaranteed)
        if (this.raceMode === 'wormhole' && this.trackMesh?.geometry) {
            this.wormholeEnv.updateTunnelGeometry(this.trackMesh.geometry, 0, {
                normalRecomputeStride: budget.normalRecomputeStride
            });
        }

        // 3. Emit Idempotent Race Observations into T13Session Bridge
        if (this.playerFlight.inHarmony === false) {
            const bucket = Math.floor(this.playerFlight.u * 10);
            this.ordealBridge.recordObservation({
                eventKey: `discord:${this.raceId}:seg-${bucket}`,
                type: 'out-of-mode-spike',
                detail: { u: this.playerFlight.u, harmonyScore: this.playerFlight.harmonyScore }
            });
        }

        if (this.playerFlight.ejected) {
            this.ordealBridge.recordObservation({
                eventKey: `eject:${this.raceId}:${Math.floor(this.elapsedRaceTime)}`,
                type: 'wall-breach-ejection',
                detail: { reason: this.playerFlight.ejectionReason }
            });
        }

        const curStageIdx = Math.floor(this.playerFlight.u * this._checkpointCount);
        if (curStageIdx > this._lastStageIndex && this._lastStageIndex >= 0 && curStageIdx < this._checkpointCount) {
            this.ordealBridge.recordObservation({
                eventKey: `stage:${this.raceId}:${curStageIdx}`,
                type: 'stage-completed',
                stageIndex: curStageIdx,
                stageWealthReward: 2
            });
        }
        this._lastStageIndex = curStageIdx;

        // Finish check
        if (this.playerFlight.u >= 0.995 && !this.playerFinished) {
            this.playerFinished = true;
            this.playerFinishTime = this.elapsedRaceTime;
            const standings = this.getStandings();
            const placement = standings.findIndex(s => s.id === this.playerShip.id) + 1;
            this.ordealBridge.recordObservation({
                eventKey: `finish:${this.raceId}`,
                type: 'race-finished',
                placement: Math.max(1, placement)
            });
            this.phase = 'finished';
        }

        this._updateFollowCamera(stepDt, budget);
        this.lodManager.update(this.camera, budget);
        const curSeg = this.wormholeEnv.getSectionAt?.(this.playerFlight.u);
        this.commsWindow.step(stepDt, {
            wormholeInstability: curSeg?.instability || 0,
            budget
        });
        return {
            ...this.getRaceHudSnapshot(),
            crewState: playerCrewOut
        };
    }

    _updateFollowCamera(dt = 1 / 60, budget = null) {
        const curSpeed = this.playerFlight.forwardSpeed || 0;
        const speedRatio = Math.min(1.2, Math.max(0, curSpeed / 450));
        const acceleration = (curSpeed - (this._prevForwardSpeed ?? curSpeed)) / (Math.max(0.001, dt) * 140);
        this._prevForwardSpeed = curSpeed;
        const curSeg = this.wormholeEnv.getSectionAt?.(this.playerFlight.u);
        this.cameraController.update(this.camera, this.playerFlight.mesh, dt, {
            speedRatio,
            acceleration,
            instability: curSeg?.instability || 0,
            budget: budget || this.performanceGovernor.getBudget()
        });
        if (this.localRoleId === 'gunner') {
            // Gunner dorsal/ventral turret gimbal view slightly elevated aft of cockpit
            this.camera.position.y += 2.2;
        }
        this.shipInterior?.updateInteriorCamera?.(this.localCrewId, this.cameraController.perspective, {
            pitch: this.cameraController.lookPitchOffset,
            fov: this.camera.fov
        });
    }

    getStandings() {
        const all = [
            {
                id: this.playerShip.id,
                name: this.playerShip.name,
                pilotName: this.pilotName,
                crewCohesionLabel: this.playerCrew.crewDynamics?.interactionSummary?.cohesionLabel || 'Solo Flight Discipline',
                isPlayer: true,
                u: this.playerFlight.u,
                finished: this.playerFinished,
                finishTime: this.playerFinishTime
            },
            ...this.opponents.map(o => ({
                id: o.ship.id,
                name: o.ship.name,
                pilotName: o.pilotName || o.ship.name,
                styleLabel: o.ai?.styleLabel || 'Contender',
                crewCohesionLabel: o.crew?.crewDynamics?.interactionSummary?.cohesionLabel || 'Contender Crew',
                isPlayer: false,
                u: o.flight.u,
                finished: o.finished,
                finishTime: o.finishTime
            }))
        ];
        all.sort((a, b) => {
            if (a.finished && b.finished) return (a.finishTime || 0) - (b.finishTime || 0);
            if (a.finished) return -1;
            if (b.finished) return 1;
            return b.u - a.u;
        });
        return all;
    }

    getRaceHudSnapshot() {
        const musicCue = this.wormholeEnv.getMusicCueAt(this.playerFlight.u, this.wormholeEnv.globalTime);
        return {
            raceId: this.raceId,
            raceMode: this.raceMode,
            phase: this.phase,
            countdownRemaining: Number(this.countdownRemaining.toFixed(2)),
            elapsedRaceTime: Number(this.elapsedRaceTime.toFixed(2)),
            tunnelRadius: Number(this.wormholeEnv.getStabilizedTubeRadius().toFixed(2)),
            activeShipsCount: this.wormholeEnv.ships.size,
            standings: this.getStandings(),
            playerTelemetry: this.playerFlight.getTelemetry(),
            groundSection: this.raceMode === 'ground' ? this.getGroundSectionAt(this.playerFlight.u) : null,
            hyperspaceSurface: this.raceMode === 'hyperspace' ? this.getHyperspaceSurfaceAt(this.playerFlight) : null,
            perspective: this.cameraController.perspective,
            cameraContext: this.cameraController.context,
            performanceTier: this.performanceGovernor.tier,
            fpsBudget: this.performanceGovernor.getBudget(),
            subsystemStatus: this.playerCrew.subsystemStatus,
            lodStats: this.lodManager.getStats(),
            commsWindow: this.commsWindow.getWindowState(),
            crewSynergy: this.playerCrew.crewDynamics?.getDiegeticCrewReport?.() || null,
            musicCue,
            recentComms: this.playerCrew.commsLog.slice(-5),
            localRoleId: this.localRoleId,
            playerSpeciesId: this.playerSpeciesId,
            speciesFovProfile: { ...this.speciesFovProfile },
            effectiveFov: this.cameraController.currentHorizontalFov || this.cameraController.getEffectiveBaseFov?.() || 95,
            effectiveVerticalFov: this.cameraController.currentVerticalFov || this.camera.fov,
            panoramicVisionActive: (this.cameraController.currentHorizontalFov || 95) > 140,
            firstPersonBody: this.shipInterior.getFirstPersonBodyState?.(this.localCrewId, this.cameraController.perspective) || null,
            renderExteriorTunnel: this.shipInterior.shouldRenderExteriorTunnel(this.localCrewId),
            wallMonitorActive: this.shipInterior.shouldShowWallMonitor(this.localCrewId),
            interiorState: this.shipInterior.getSnapshot(this.localCrewId, {
                vortexActive: !this.playerFlight.ejected,
                vortexHarmony: this.playerFlight.harmonyScore
            })
        };
    }
}
