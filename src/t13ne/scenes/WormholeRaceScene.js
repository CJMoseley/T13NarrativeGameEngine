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
import { packWormholeWallUniforms } from '../rendering/WebGPUComputeKernels.js';
import { buildPlanetCourse } from '../modules/minigames/adapters/planetSurface/planetCourse.js';
import { createBasicWormholeRacer } from '../procgen/ships/T13ShipBlueprint.js';
import { WormholeFlightController } from '../games/wormhole-racers/WormholeFlightController.js';
import { CrewStationsController } from '../games/wormhole-racers/CrewStationsController.js';
import { RacingOrdealBridge } from '../games/wormhole-racers/RacingOrdealBridge.js';
import { ShipInteriorController } from '../games/wormhole-racers/ShipInteriorController.js';
import { WormholeRaceAudioEngine } from '../games/wormhole-racers/WormholeRaceAudioEngine.js';
import { EnginePerformanceGovernor } from '../core/PerformanceMonitor.js';
import { UnifiedCameraController } from '../core/UnifiedCameraController.js';
import { UnifiedLODManager } from '../procgen/lod/UnifiedLODManager.js';
import { CommsWindowController } from '../core/CommsWindowController.js';
import { WormholeRacerAIController } from '../games/wormhole-racers/WormholeRacingAI.js';
import { resolveSpeciesFovProfile } from '../games/wormhole-racers/WormholeSpeciesAdapter.js';
import { WormholeOpeningRig } from './scenecomponents/WormholeOpeningRig.js';
import {
    SHIPS_ROSTER_NAMES_DEFAULT,
    PLAYER_DEFAULT_CREW_ROSTER
} from '../games/wormhole-racers/aiRosterDefaults.js';

const DEFAULT_PLANET_CARDS = {
    'open-ground': [{ pips: '4' }],
    ridge: [{ pips: '9' }, { pips: '8' }],
    'run-in': [{ pips: '5' }]
};

const RIVAL_LIVERY_PALETTES = Object.freeze([
    { hullColor: 0xe63946, trimColor: 0x3c1642, canopyColor: 0xffd166, shieldColor: 0xff6b6b },
    { hullColor: 0x2ec4b6, trimColor: 0x102a43, canopyColor: 0xcbf3f0, shieldColor: 0x4cc9f0 },
    { hullColor: 0x9b5de5, trimColor: 0x1f1646, canopyColor: 0xf15bb5, shieldColor: 0xc77dff },
    { hullColor: 0xf77f00, trimColor: 0x2b2d42, canopyColor: 0xfcbf49, shieldColor: 0xff9f1c },
    { hullColor: 0x57cc99, trimColor: 0x22577a, canopyColor: 0xc7f9cc, shieldColor: 0x80ed99 }
]);

const TARGET_SYSTEM_CYCLE = Object.freeze(['auto', 'engine', 'shield', 'weapon', 'helm', 'hull']);
const CREW_ROLE_CYCLE = Object.freeze(['pilot', 'navigator', 'engineer', 'gunner', 'marine_security']);

const _markerMat = new THREE.Matrix4();
const _markerQuat = new THREE.Quaternion();

const clamp01 = (v) => Math.min(1, Math.max(0, v));

function resolveDiegeticComponentStatus(comp) {
    if (!comp) return 'Nominal';
    const wounds = Array.isArray(comp.wounds) ? comp.wounds : [];
    const activeWounds = wounds.filter(w => w && w.state !== 'Stabilized');
    const maxLevel = activeWounds.reduce((m, w) => Math.max(m, Number(w.level) || 0), 0);
    const maxHp = Number(comp.maxHp) || 100;
    const hp = Number.isFinite(Number(comp.hp)) ? Number(comp.hp) : maxHp;
    if (hp <= 0 || maxLevel >= 4) return 'Offline';
    if (maxLevel >= 2 || hp < maxHp * 0.5) return 'Damaged';
    if (activeWounds.length > 0 || hp < maxHp) return 'Strained';
    return 'Nominal';
}

function summarizeShipSubsystems(ship) {
    const comps = Array.isArray(ship?.components) ? ship.components : [];
    const slots = [
        { slot: 'engine', label: 'Drive', match: c => c.usage === 'vortex-drive' || c.usage === 'engine' || c.usage === 'thrusters' },
        { slot: 'shield', label: 'Shield', match: c => c.usage === 'shield' },
        { slot: 'weapon', label: 'Turret', match: c => c.usage === 'weapon' || (c.combatStats?.damage > 0) },
        { slot: 'helm', label: 'Helm', match: c => c.usage === 'cockpit' || c.usage === 'sensors' }
    ];
    return slots.map(s => {
        const comp = comps.find(s.match) || null;
        return {
            slot: s.slot,
            label: s.label,
            present: Boolean(comp),
            status: comp ? resolveDiegeticComponentStatus(comp) : 'Absent'
        };
    });
}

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
                length: Number.isFinite(options.length) ? options.length : 18000,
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
        this.raceAudio = options.raceAudio || new WormholeRaceAudioEngine({
            settingsStore: this.viewManager?.settingsStore || null
        });
        this.isPaused = false;
        this.onPauseToggle = typeof options.onPauseToggle === 'function' ? options.onPauseToggle : null;
        this.onRaceFinished = typeof options.onRaceFinished === 'function' ? options.onRaceFinished : null;
        this.selectedTargetShipId = null;
        this.selectedTargetSystem = 'auto';
        this._weaponFireCooldown = 0;
        this._activeBeams = [];
        this._obstacleMeshes = new Map();
        this._trackMarkers = [];
        this.lastCombatCue = null;
        this._prevBrowserActions = {};
        this._lastCountdownBucket = Math.ceil(this.countdownRemaining);
        this._initialCountdown = Math.max(0.001, this.countdownRemaining);
        this._portalAnimTime = 0;
        this.openingPortalRig = null;
        this._lastJumpCount = 0;
        this._lastJumpCancelCount = 0;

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
        this.competencyTier = options.competencyTier || null;
        this.aiBrain = options.aiBrain || null;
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
        const matchedStartMode = options.engineMode || this.wormholeEnv.song?.modeName || 'Ionian';
        this.playerShip.engineMode = matchedStartMode;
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
            engineMode: matchedStartMode,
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
            const startTheta = ((i + 1) * 0.9) - 1.35;
            const startU = 0.023 + i * 0.0025;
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
            aiShip.livery = RIVAL_LIVERY_PALETTES[i % RIVAL_LIVERY_PALETTES.length];
            const aiFlight = new WormholeFlightController(aiShip, this.wormholeEnv, {
                startU,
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
                preferredTheta: startTheta,
                competencyTier: rosterEntry.competencyTier || this.competencyTier || undefined,
                aiBrain: rosterEntry.aiBrain || this.aiBrain || undefined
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
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            this._unlockAudioHandler = () => {
                this.raceAudio?.unlock?.();
            };
            window.addEventListener('pointerdown', this._unlockAudioHandler);
            window.addEventListener('keydown', this._unlockAudioHandler);
        }
        const domEl = this.renderer?.domElement || this.viewManager?.renderer?.domElement;
        if (domEl && typeof domEl.addEventListener === 'function') {
            this._dragLookActive = false;
            this._dragLookLast = { x: 0, y: 0 };
            this._onPointerDownLook = (e) => {
                if (e.button === 0 || e.button === 2) {
                    this._dragLookActive = true;
                    this._dragLookLast = { x: e.clientX, y: e.clientY };
                }
            };
            this._onPointerUpLook = () => {
                this._dragLookActive = false;
            };
            this._onPointerMoveLook = (e) => {
                if (!this._dragLookActive) return;
                const dx = e.clientX - this._dragLookLast.x;
                const dy = e.clientY - this._dragLookLast.y;
                this._dragLookLast = { x: e.clientX, y: e.clientY };
                this.cameraController.lookYawOffset = Math.max(-1.4, Math.min(1.4, (this.cameraController.lookYawOffset || 0) - dx * 0.0045));
                this.cameraController.lookPitchOffset = Math.max(-0.8, Math.min(0.8, (this.cameraController.lookPitchOffset || 0) - dy * 0.0045));
            };
            domEl.addEventListener('pointerdown', this._onPointerDownLook);
            window.addEventListener('pointerup', this._onPointerUpLook);
            window.addEventListener('pointermove', this._onPointerMoveLook);
            this._onWheelZoom = (e) => {
                if (this.cameraController.perspective !== 'third_person' || this.cameraController.context !== 'flight') return;
                const offset = this.cameraController.offsets?.flight?.third_person;
                if (!offset) return;
                offset.z = Math.max(-26, Math.min(-9, offset.z - Math.sign(e.deltaY) * 1.25));
            };
            domEl.addEventListener('wheel', this._onWheelZoom, { passive: true });
        }
        Controls.setLockingEnabled?.(true);
        if (typeof requestAnimationFrame === 'function' && this.renderer) {
            this.animate();
        }
        this.isPlaying = true;
    }

    onUnload() {
        this.viewManager?.viewportManager?.removeRegion?.('wall-monitor');
        Controls.setLockingEnabled?.(false);
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function' && this._unlockAudioHandler) {
            window.removeEventListener('pointerdown', this._unlockAudioHandler);
            window.removeEventListener('keydown', this._unlockAudioHandler);
            this._unlockAudioHandler = null;
        }
        const domEl = this.renderer?.domElement || this.viewManager?.renderer?.domElement;
        if (domEl && this._onPointerDownLook) {
            domEl.removeEventListener('pointerdown', this._onPointerDownLook);
            this._onPointerDownLook = null;
        }
        if (domEl && this._onWheelZoom) {
            domEl.removeEventListener('wheel', this._onWheelZoom);
            this._onWheelZoom = null;
        }
        if (typeof window !== 'undefined' && this._onPointerUpLook) {
            window.removeEventListener('pointerup', this._onPointerUpLook);
            window.removeEventListener('pointermove', this._onPointerMoveLook);
            this._onPointerUpLook = null;
            this._onPointerMoveLook = null;
        }
        for (const beam of this._activeBeams) {
            beam.mesh?.parent?.remove?.(beam.mesh);
            beam.mesh?.geometry?.dispose?.();
            beam.mesh?.material?.dispose?.();
        }
        this._activeBeams = [];
        this.openingPortalRig?.dispose?.();
        this.openingPortalRig?.group?.parent?.remove?.(this.openingPortalRig.group);
        this.openingPortalRig = null;
        this.raceAudio?.dispose?.();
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

    cycleLocalRole(delta = 1) {
        const idx = CREW_ROLE_CYCLE.indexOf(this.localRoleId);
        const nextIdx = ((idx < 0 ? 0 : idx) + delta + CREW_ROLE_CYCLE.length) % CREW_ROLE_CYCLE.length;
        return this.switchLocalRole(CREW_ROLE_CYCLE[nextIdx]);
    }

    togglePause(force = null) {
        const next = force === null ? !this.isPaused : Boolean(force);
        this.isPaused = next;
        this.raceAudio?.setPaused?.(this.isPaused);
        if (this.viewManager) {
            this.viewManager.isPaused = this.isPaused;
        }
        if (this.isPaused) {
            Controls.setLockingEnabled?.(false);
        } else {
            Controls.setLockingEnabled?.(
                this.cameraController.perspective === 'first_person' || this.cameraController.context === 'interior'
            );
        }
        this.onPauseToggle?.(this.isPaused, this.getRaceHudSnapshot());
        return this.isPaused;
    }

    cycleTargetOpponent() {
        const activeOpps = this.opponents.filter(o => !o.finished);
        if (!activeOpps.length) {
            this.selectedTargetShipId = null;
            return null;
        }
        const curIdx = activeOpps.findIndex(o => o.ship.id === this.selectedTargetShipId);
        const nextOpp = activeOpps[(curIdx + 1) % activeOpps.length];
        this.selectedTargetShipId = nextOpp.ship.id;
        return this.getLockedTarget();
    }

    cycleTargetSystem(nextSystem = null) {
        if (nextSystem && TARGET_SYSTEM_CYCLE.includes(nextSystem)) {
            this.selectedTargetSystem = nextSystem;
        } else {
            const idx = TARGET_SYSTEM_CYCLE.indexOf(this.selectedTargetSystem);
            this.selectedTargetSystem = TARGET_SYSTEM_CYCLE[(idx + 1) % TARGET_SYSTEM_CYCLE.length];
        }
        return this.selectedTargetSystem;
    }

    getLockedTarget() {
        const activeOpps = this.opponents.filter(o => !o.finished);
        if (!activeOpps.length) return null;
        let opp = activeOpps.find(o => o.ship.id === this.selectedTargetShipId);
        if (!opp) {
            opp = [...activeOpps].sort(
                (a, b) => Math.abs(a.flight.u - this.playerFlight.u) - Math.abs(b.flight.u - this.playerFlight.u)
            )[0];
            this.selectedTargetShipId = opp?.ship?.id || null;
        }
        if (!opp) return null;
        const deltaU = opp.flight.u - this.playerFlight.u;
        const rangeMeters = Math.max(8, Math.round(Math.abs(deltaU) * (this.wormholeEnv.length || 1800)));
        return {
            opp,
            ship: opp.ship,
            flight: opp.flight,
            crew: opp.crew,
            pilotName: opp.pilotName || opp.ship.name,
            rangeMeters,
            ahead: deltaU >= 0
        };
    }

    _spawnBeamVfx(fromPos, toPos, colorHex = 0x52e5ff) {
        if (!fromPos || !toPos || !this.scene) return null;
        const start = new THREE.Vector3(fromPos.x || 0, fromPos.y || 0, fromPos.z || 0);
        const end = new THREE.Vector3(toPos.x || 0, toPos.y || 0, toPos.z || 0);
        const geom = new THREE.BufferGeometry().setFromPoints([start, end]);
        const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 });
        const line = new THREE.Line(geom, mat);
        this.scene.add(line);
        const entry = { mesh: line, ttl: 0.22 };
        this._activeBeams.push(entry);
        return entry;
    }

    _updateBeams(dt) {
        if (!this._activeBeams.length) return;
        const remaining = [];
        for (const beam of this._activeBeams) {
            beam.ttl -= dt;
            if (beam.ttl <= 0) {
                beam.mesh?.parent?.remove?.(beam.mesh);
                beam.mesh?.geometry?.dispose?.();
                beam.mesh?.material?.dispose?.();
            } else {
                if (beam.mesh?.material) {
                    beam.mesh.material.opacity = Math.max(0.1, beam.ttl / 0.22);
                }
                remaining.push(beam);
            }
        }
        this._activeBeams = remaining;
    }

    firePlayerWeapon({ targetSystem = null, weaponId = null } = {}) {
        if (this._weaponFireCooldown > 0) {
            return { fired: false, reason: 'WEAPON_COOLDOWN' };
        }
        const resolvedSystem = targetSystem || this.selectedTargetSystem;
        const locked = this.getLockedTarget();
        this._weaponFireCooldown = 0.35;

        if (this.allowWeapons && locked && locked.rangeMeters <= 450) {
            const res = this.playerCrew.fireWeaponAtShip({
                weaponId,
                targetShip: locked.ship,
                targetFlight: locked.flight,
                targetSystem: resolvedSystem === 'auto' ? null : resolvedSystem,
                rangeMeters: locked.rangeMeters,
                stakes: 'High',
                ordealBridge: this.ordealBridge
            });
            if (res.fired) {
                this._spawnBeamVfx(this.playerFlight.mesh.position, locked.flight.mesh.position, 0xff9f1c);
                const atk = res.shipAttack;
                const shieldMat = locked.flight.mesh?.userData?.shieldMaterial;
                if (shieldMat) {
                    shieldMat.opacity = atk?.outcome === 'shield-soaked' ? 0.78 : 0.45;
                }
                this.raceAudio?.playWeaponFire?.(atk?.weapon?.name || 'turret');
                this.raceAudio?.playImpact?.({
                    shieldSoaked: atk?.outcome === 'shield-soaked',
                    hullHit: atk?.outcome === 'subsystem-damaged',
                    systemDamaged: atk?.targetSlot || null
                });
                const targetSysLabel = atk?.targetSlot ? atk.targetSlot.toUpperCase() : 'HULL';
                const outcomeText = atk?.outcome === 'shield-soaked'
                    ? `${locked.pilotName}'s shields absorbed ${atk?.weapon?.name || 'salvo'}`
                    : atk?.outcome === 'subsystem-damaged'
                        ? `Direct ${targetSysLabel} hit on ${locked.pilotName}!`
                        : atk?.outcome === 'missed'
                            ? `Shot missed ${locked.pilotName}`
                            : `${locked.pilotName} weathered minimal impact`;
                this.lastCombatCue = {
                    time: Number(this.elapsedRaceTime.toFixed(2)),
                    targetId: locked.ship.id,
                    targetName: locked.pilotName,
                    targetSystem: atk?.targetSlot || resolvedSystem,
                    outcome: atk?.outcome || 'fired',
                    message: outcomeText
                };
            }
            return res;
        }

        // Non-combat / obstacle-clearing disruptor pulse
        const turretRes = this.playerCrew.fireTurret({ weaponId });
        if (turretRes.fired) {
            this.raceAudio?.playWeaponFire?.('disruptor');
            const forwardOffset = new THREE.Vector3(0, 0, 28).applyQuaternion(this.playerFlight.mesh.quaternion);
            const aimEnd = this.playerFlight.mesh.position.clone().add(forwardOffset);
            this._spawnBeamVfx(this.playerFlight.mesh.position, aimEnd, 0x52e5ff);
            this.lastCombatCue = {
                time: Number(this.elapsedRaceTime.toFixed(2)),
                targetId: turretRes.hitObstacle?.id || null,
                targetName: turretRes.hitObstacle ? 'Tunnel Debris' : 'Vortex Ripple',
                targetSystem: 'obstacle',
                outcome: turretRes.hitObstacle ? 'obstacle-hit' : 'ripple',
                message: turretRes.hitObstacle
                    ? (turretRes.hitObstacle.cleared ? 'Tunnel obstacle cleared!' : 'Disruptor chipped obstacle')
                    : (this.allowWeapons ? 'Target out of range (>450m)' : 'Disruptor pulse injected into vortex')
            };
        }
        return turretRes;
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

    _sampleBrowserControls(dt = 1 / 60) {
        if (typeof window === 'undefined' || !Controls?.sampleUnifiedInput) return {};
        const crew = this.shipInterior?.crewMembers?.get?.(this.localCrewId);
        const inInteriorWalk = this.cameraController.context === 'interior' || Boolean(crew && !crew.seatedConsoleId);
        const unified = Controls.sampleUnifiedInput(inInteriorWalk ? 'interior' : 'flight');

        const prev = this._prevBrowserActions || {};
        const edge = (name, val) => Boolean(val) && !Boolean(prev[name]);

        const retuneSign = Math.sign(unified.retuneDelta || 0);
        const retuneEdge = retuneSign !== 0 && retuneSign !== (prev.retuneSign || 0) ? retuneSign : 0;

        if (edge('pauseMenu', unified.pauseMenu)) {
            this.togglePause();
        }
        if (this.isPaused) {
            this._prevBrowserActions = {
                pauseMenu: unified.pauseMenu,
                retuneSign
            };
            return {};
        }

        if (edge('togglePerspective', unified.togglePerspective)) {
            this.togglePerspective();
            Controls.setLockingEnabled?.(
                this.cameraController.perspective === 'first_person' || inInteriorWalk
            );
        }
        if (edge('toggleComms', unified.toggleComms)) {
            if (this.commsWindow.open) this.commsWindow.closeChannel?.();
            else this.commsWindow.openChannel?.(this.playerCrew.commsLog[this.playerCrew.commsLog.length - 1] || {});
        }
        if (edge('crewStationNext', unified.crewStationNext)) {
            this.cycleLocalRole(1);
        }
        if (edge('shieldTuneCycle', unified.shieldTuneCycle)) {
            this.playerCrew.cycleShieldTuning?.();
        }
        if (edge('poundShield', unified.poundShield)) {
            this.playerCrew.poundShield?.();
        }
        if (edge('vortexHack', unified.vortexHack)) {
            this.playerCrew.triggerVortexHack?.();
        }
        if (edge('microChronoAnchor', unified.microChronoAnchor)) {
            this.playerCrew.deployMicroChronoAnchor?.();
        }
        if (unified.fireWeapon && !inInteriorWalk) {
            this.firePlayerWeapon();
        }
        if (retuneEdge !== 0) {
            this.playerFlight.retuneByStep(retuneEdge);
            this.raceAudio?.playRetuneStep?.(this.playerFlight.engineTuning, this.playerFlight.inHarmony);
        }

        const toggleMagBoots = edge('toggleMagBoots', unified.toggleMagBoots);
        const interact = edge('interact', unified.interact);
        const toggleScoop = edge('toggleScoop', unified.toggleScoop);

        if (inInteriorWalk) {
            this.handleInteriorInput({
                toggleMagBoots,
                interact,
                moveForward: unified.forward,
                moveRight: unified.strafe,
                sprint: unified.sprint,
                yawDelta: (unified.yaw || 0) * 0.04
            }, dt);
            this.shipInterior?.setCrewLook?.(this.localCrewId, {
                pitch: Math.max(-1.45, Math.min(1.45, (this.cameraController.lookPitchOffset || 0) + (unified.pitch || 0) * 0.04))
            });
            this.cameraController.lookYawOffset = Math.max(-Math.PI, Math.min(Math.PI, (this.cameraController.lookYawOffset || 0) + (unified.yaw || 0) * 0.04));
            this.cameraController.lookPitchOffset = Math.max(-1.45, Math.min(1.45, (this.cameraController.lookPitchOffset || 0) + (unified.pitch || 0) * 0.04));
        } else {
            if (toggleMagBoots || interact) {
                this.handleInteriorInput({ toggleMagBoots, interact }, dt);
            }
            if (this.cameraController.perspective === 'first_person') {
                this.cameraController.lookYawOffset = Math.max(-1.2, Math.min(1.2, (this.cameraController.lookYawOffset || 0) + (unified.yaw || 0) * 0.035));
                this.cameraController.lookPitchOffset = Math.max(-0.9, Math.min(0.9, (this.cameraController.lookPitchOffset || 0) + (unified.pitch || 0) * 0.035));
            } else {
                const yawDelta = (unified.yaw || 0) * 0.035;
                const pitchDelta = (unified.pitch || 0) * 0.035;
                if (Math.abs(yawDelta) > 0.0001 || Math.abs(pitchDelta) > 0.0001) {
                    this.cameraController.lookYawOffset = Math.max(-1.4, Math.min(1.4, (this.cameraController.lookYawOffset || 0) - yawDelta));
                    this.cameraController.lookPitchOffset = Math.max(-0.8, Math.min(0.8, (this.cameraController.lookPitchOffset || 0) - pitchDelta));
                } else if (!this._dragLookActive) {
                    this.cameraController.lookYawOffset *= Math.max(0, 1 - dt * 2.5);
                    this.cameraController.lookPitchOffset *= Math.max(0, 1 - dt * 2.5);
                }
            }
        }

        this._prevBrowserActions = {
            pauseMenu: unified.pauseMenu,
            togglePerspective: unified.togglePerspective,
            toggleComms: unified.toggleComms,
            crewStationNext: unified.crewStationNext,
            shieldTuneCycle: unified.shieldTuneCycle,
            poundShield: unified.poundShield,
            vortexHack: unified.vortexHack,
            microChronoAnchor: unified.microChronoAnchor,
            toggleMagBoots: unified.toggleMagBoots,
            interact: unified.interact,
            toggleScoop: unified.toggleScoop,
            retuneSign
        };

        if (inInteriorWalk) {
            return { thrust: 0.65, rollInput: 0 };
        }
        return {
            thrust: unified.thrust,
            rollInput: unified.strafe,
            compressShield: Boolean(unified.primaryAction),
            ...(toggleScoop ? { toggleScoop: true } : {})
        };
    }

    update(time, deltaMs = 16.67) {
        const dt = Math.min(0.05, Math.max(0.001, (Number(deltaMs) || 16.67) / 1000));
        const liveControls = this._sampleBrowserControls(dt);
        const hud = this.step(dt, liveControls);
        this._updateFadeIns?.(dt * 1000);
        if (this.onHudUpdate) {
            this.onHudUpdate(hud);
        }
        return hud;
    }

    renderFrame() {
        if (this.renderToScreen === false) return;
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
        if (this.camera && typeof this.camera.add === 'function') {
            const camKeyLight = new THREE.PointLight(0xffffff, 1.4, 260);
            this.camera.add(camKeyLight);
            this.scene.add(this.camera);
        }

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

        // Checkpoint torus rings & finish portal along wormhole centerline
        const gateSpecs = [
            { u: 0.25, color: 0x38e8ff, isFinish: false },
            { u: 0.50, color: 0x38e8ff, isFinish: false },
            { u: 0.75, color: 0x7ee8fa, isFinish: false },
            { u: 0.995, color: 0xffd166, isFinish: true }
        ];
        for (const gate of gateSpecs) {
            const frame = this.wormholeEnv.getFrameAt(gate.u, 48, 0);
            const radius = Math.max(8, this.wormholeEnv.getProfileRadiusAt(gate.u) * (gate.isFinish ? 0.95 : 0.88));
            const ringGeom = new THREE.TorusGeometry(radius, gate.isFinish ? 1.15 : 0.45, 8, 24);
            const ringMat = new THREE.MeshBasicMaterial({
                color: gate.color,
                transparent: true,
                opacity: gate.isFinish ? 0.88 : 0.42
            });
            const ringMesh = new THREE.Mesh(ringGeom, ringMat);
            ringMesh.name = gate.isFinish ? 'finish-portal-ring' : `checkpoint-ring-${Math.round(gate.u * 100)}`;
            ringMesh.position.copy(frame.position);
            _markerMat.makeBasis(frame.normal, frame.binormal, frame.tangent);
            _markerQuat.setFromRotationMatrix(_markerMat).normalize();
            ringMesh.quaternion.copy(_markerQuat);
            this.scene.add(ringMesh);
            this._trackMarkers.push(ringMesh);
        }

        if (this.raceMode !== 'ground' && this.wormholeEnv?.getFrameAt) {
            // Place the opening aperture gate directly ahead of the starting grid (startU = 0.02)
            // so the countdown camera looks straight into the throat opening before launch.
            const gateU = 0.045;
            const startFrame = this.wormholeEnv.getFrameAt(gateU, 48, 0);
            const startRadius = Math.max(10, (this.wormholeEnv.getProfileRadiusAt?.(gateU) || 14) * 1.05);
            const shaderIdx = this.viewManager?.renderStyleManager?.getPreset?.()?.shaderIndex ?? 0;
            this.openingPortalRig = new WormholeOpeningRig({
                includeShips: false,
                shaderModeIndex: shaderIdx,
                radius: startRadius
            });
            this.openingPortalRig.group.position.copy(startFrame.position);
            // Lathe throat extends down -Z; aligning local +Z to -tangent points the funnel down +tangent ahead
            const negTangent = startFrame.tangent.clone().negate();
            const negNormal = startFrame.normal.clone().negate();
            _markerMat.makeBasis(negNormal, startFrame.binormal, negTangent);
            _markerQuat.setFromRotationMatrix(_markerMat).normalize();
            this.openingPortalRig.group.quaternion.copy(_markerQuat);
            this.openingPortalRig.setOpenProgress(0.02);
            this.scene.add(this.openingPortalRig.group);
        }

        this._syncObstacleMeshes();
    }

    _syncObstacleMeshes() {
        if (!Array.isArray(this.wormholeEnv?.obstacles) || !this.scene) return;
        const activeIds = new Set();
        const activeList = typeof this.wormholeEnv.getActiveObstacles === 'function'
            ? this.wormholeEnv.getActiveObstacles(this.wormholeEnv.globalTime)
            : this.wormholeEnv.obstacles;

        for (const obs of activeList) {
            const id = obs.id;
            if (!id) continue;
            activeIds.add(id);
            let mesh = this._obstacleMeshes.get(id);
            const u = clamp01(obs.currentU ?? obs.u ?? 0.5);
            const theta = Number(obs.theta) || 0;
            const frame = this.wormholeEnv.getFrameAt(u, 48, this.wormholeEnv.globalTime);
            const wallR = this.wormholeEnv.getProfileRadiusAt(u);
            const depth = Math.max(2, Number(obs.penetrationDepth) || 8);
            const offset = obs.kind === 'mega-vessel' ? 0 : Math.max(2, wallR - depth * 0.5);

            if (!mesh) {
                const isMega = obs.kind === 'mega-vessel';
                const geom = isMega
                    ? new THREE.CylinderGeometry(Math.max(4, wallR * 0.42), Math.max(4, wallR * 0.42), 18, 10)
                    : new THREE.DodecahedronGeometry(Math.max(2.2, depth * 0.38), 0);
                if (isMega) geom.rotateX(Math.PI / 2);
                const mat = new THREE.MeshLambertMaterial({
                    color: isMega ? 0x6c757d : 0xd94848
                });
                mesh = new THREE.Mesh(geom, mat);
                mesh.name = `obstacle-${id}`;
                this.scene.add(mesh);
                this._obstacleMeshes.set(id, mesh);
                this.fadeInObject?.(mesh, 450);
            }
            mesh.position.copy(frame.position)
                .addScaledVector(frame.normal, Math.cos(theta) * offset)
                .addScaledVector(frame.binormal, Math.sin(theta) * offset);
            const scale = obs.kind === 'mega-vessel' ? 1 : Math.max(0.35, Math.min(1.4, depth / 10));
            mesh.scale.setScalar(scale);
        }

        for (const [id, mesh] of this._obstacleMeshes.entries()) {
            if (!activeIds.has(id)) {
                mesh.parent?.remove?.(mesh);
                mesh.geometry?.dispose?.();
                mesh.material?.dispose?.();
                this._obstacleMeshes.delete(id);
            }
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

        if (this.isPaused) {
            return this.getRaceHudSnapshot();
        }

        this._weaponFireCooldown = Math.max(0, this._weaponFireCooldown - stepDt);
        this._portalAnimTime = (this._portalAnimTime || 0) + stepDt;
        this._updateBeams(stepDt);

        if (this.phase === 'loading') {
            this.phase = this.countdownRemaining > 0 ? 'countdown' : 'racing';
        }

        if (this.phase === 'countdown') {
            this.countdownRemaining = Math.max(0, this.countdownRemaining - stepDt);
            if (this.openingPortalRig) {
                const openFrac = 1 - clamp01(this.countdownRemaining / this._initialCountdown);
                this.openingPortalRig.setOpenProgress(0.02 + 0.98 * openFrac);
                this.openingPortalRig.update(this._portalAnimTime, stepDt);
            }
            const nextBucket = Math.ceil(this.countdownRemaining);
            if (nextBucket < this._lastCountdownBucket && nextBucket >= 1) {
                this._lastCountdownBucket = nextBucket;
                this.raceAudio?.playCountdownTick?.(false);
            }
            if (this.countdownRemaining <= 0) {
                this.phase = 'racing';
                this.raceAudio?.playCountdownTick?.(true);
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
            this.raceAudio?.update?.({
                musicCue: this.wormholeEnv.getMusicCueAt(this.playerFlight.u, this.wormholeEnv.globalTime),
                telemetry: this.playerFlight.getTelemetry(),
                paused: false
            });
            return this.getRaceHudSnapshot();
        }

        if (this.phase === 'finished') {
            this.lodManager.update(this.camera, budget);
            this.raceAudio?.update?.({
                musicCue: this.wormholeEnv.getMusicCueAt(this.playerFlight.u, this.wormholeEnv.globalTime),
                telemetry: this.playerFlight.getTelemetry(),
                paused: true
            });
            return this.getRaceHudSnapshot();
        }

        this.elapsedRaceTime += stepDt;

        if (this.openingPortalRig) {
            if (this.playerFlight.u > 0.12) {
                this.openingPortalRig.group.visible = false;
            } else {
                this.openingPortalRig.group.visible = true;
                this.openingPortalRig.setOpenProgress(1.0);
                this.openingPortalRig.update(this._portalAnimTime, stepDt);
            }
        }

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

        // Trigger jump / jump-cancel audio feedback on count changes
        if (this.playerFlight.jumpCancelBoostCount > this._lastJumpCancelCount) {
            this._lastJumpCancelCount = this.playerFlight.jumpCancelBoostCount;
            this.raceAudio?.playShieldJump?.(true);
        } else if (this.playerFlight.shieldJumpCount > this._lastJumpCount) {
            this._lastJumpCount = this.playerFlight.shieldJumpCount;
            this.raceAudio?.playShieldJump?.(false);
        }

        // Decay any impact shield flare gently back to resting alpha
        for (const shipFlight of [this.playerFlight, ...this.opponents.map(o => o.flight)]) {
            const shieldMat = shipFlight?.mesh?.userData?.shieldMaterial;
            if (shieldMat) {
                const restAlpha = shipFlight.shieldCompressed ? 0.52 : 0.28;
                shieldMat.opacity = THREE.MathUtils.lerp(shieldMat.opacity, restAlpha, Math.min(1, stepDt * 8));
            }
        }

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

        // 2. Update Wormhole Visual Geometry & synced obstacles (zero-alloc path, full vertex integrity guaranteed)
        if (this.raceMode === 'wormhole' && this.trackMesh?.geometry) {
            this.wormholeEnv.updateTunnelGeometry(this.trackMesh.geometry, 0, {
                normalRecomputeStride: budget.normalRecomputeStride
            });
        }
        this._syncObstacleMeshes();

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
            const placement = Math.max(1, standings.findIndex(s => s.id === this.playerShip.id) + 1);
            this.ordealBridge.recordObservation({
                eventKey: `finish:${this.raceId}`,
                type: 'race-finished',
                placement
            });
            this.phase = 'finished';
            this.raceAudio?.playFinishFanfare?.(placement);
            this.onRaceFinished?.(this.getRaceHudSnapshot());
        }

        this._updateFollowCamera(stepDt, budget);
        this.lodManager.update(this.camera, budget);
        const curSeg = this.wormholeEnv.getSectionAt?.(this.playerFlight.u);
        this.commsWindow.step(stepDt, {
            wormholeInstability: curSeg?.instability || 0,
            budget
        });
        this.raceAudio?.update?.({
            musicCue: this.wormholeEnv.getMusicCueAt(this.playerFlight.u, this.wormholeEnv.globalTime),
            telemetry: this.playerFlight.getTelemetry(),
            paused: false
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
        const locked = this.getLockedTarget();
        const targetSubsystems = locked ? summarizeShipSubsystems(locked.ship) : [];
        return {
            raceId: this.raceId,
            raceMode: this.raceMode,
            phase: this.phase,
            isPaused: this.isPaused,
            allowWeapons: this.allowWeapons,
            gamepadConnected: Boolean(Controls?.getConnectedGamepadInfo?.()?.connected),
            countdownRemaining: Number(this.countdownRemaining.toFixed(2)),
            elapsedRaceTime: Number(this.elapsedRaceTime.toFixed(2)),
            tunnelRadius: Number(this.wormholeEnv.getStabilizedTubeRadius().toFixed(2)),
            activeShipsCount: this.wormholeEnv.ships.size,
            standings: this.getStandings(),
            playerTelemetry: this.playerFlight.getTelemetry(),
            playerSubsystems: summarizeShipSubsystems(this.playerShip),
            targetLock: locked ? {
                id: locked.ship.id,
                name: locked.ship.name,
                pilotName: locked.pilotName,
                rangeMeters: locked.rangeMeters,
                ahead: locked.ahead,
                targetSystem: this.selectedTargetSystem,
                shieldStatus: targetSubsystems.find(s => s.slot === 'shield')?.status || 'Nominal',
                engineStatus: targetSubsystems.find(s => s.slot === 'engine')?.status || 'Nominal'
            } : null,
            lastCombatCue: this.lastCombatCue,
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

    attachWebGPUBackend(backend) {
        this.webgpuBackend = backend || null;
        return this.webgpuBackend;
    }

    dispatchWebGPUWallCompute(tick = 0) {
        if (!this.webgpuBackend || !this.webgpuBackend.isWebGPUActive()) {
            return { executed: false, backend: 'cpu' };
        }
        const ships = [this.playerFlight, ...this.opponents.map(o => o.flight)].filter(Boolean);
        const packed = packWormholeWallUniforms(this.wormholeEnv, ships, tick);
        this.webgpuBackend.writeSlotBuffer('wormhole_wall_uniforms', packed);
        const axial = this.wormholeEnv?.axialSegments ?? 240;
        const radial = this.wormholeEnv?.radialSegments ?? 24;
        const totalVerts = (axial + 1) * (radial + 1);
        const workgroupsX = Math.max(1, Math.ceil(totalVerts / 64));
        return this.webgpuBackend.dispatchComputeKernel('wormhole_wall', [workgroupsX, 1, 1]);
    }
}
