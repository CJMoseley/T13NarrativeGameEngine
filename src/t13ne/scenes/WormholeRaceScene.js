/**
 * @module Scenes/WormholeRaceScene
 * @description Stage 8.3 Complete Playable Race Loop supporting Wormhole Tunnel racing,
 * Ground Shield-Rolling tutorial mode (planetCourse.js), and dual-floor Hyperspace leagues,
 * complete with multi-ship AI opponents, 5-role crew stations, scene camera handoffs,
 * pre-race avatar roster prewarm hook, and idempotent T13Session Ordeal bridging.
 */
import * as THREE from 'three';
import Logger from '../core/Logger.js';
import { WormholeEnvironment } from '../procgen/galaxy/WormholeEnvironment.js';
import { createWormholeShaderMaterial } from '../rendering/WormholeShader.js';
import { buildPlanetCourse } from '../modules/minigames/adapters/planetSurface/planetCourse.js';
import { createBasicWormholeRacer } from '../procgen/ships/T13ShipBlueprint.js';
import { WormholeFlightController } from '../games/wormhole-racers/WormholeFlightController.js';
import { CrewStationsController } from '../games/wormhole-racers/CrewStationsController.js';
import { RacingOrdealBridge } from '../games/wormhole-racers/RacingOrdealBridge.js';

const DEFAULT_PLANET_CARDS = {
    'open-ground': [{ pips: '4' }],
    ridge: [{ pips: '9' }, { pips: '8' }],
    'run-in': [{ pips: '5' }]
};

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export class WormholeRaceScene {
    /**
     * @param {object} [options]
     * @param {string} [options.raceMode='wormhole'] 'wormhole' | 'ground' | 'hyperspace'
     * @param {object} [options.playerShip]
     * @param {number} [options.opponentCount=2]
     * @param {number} [options.countdownSeconds=3]
     * @param {object} [options.session=null] Optional T13Session for Ordeal bridging
     */
    constructor(options = {}) {
        const funcName = 'WormholeRaceScene.constructor';
        Logger.start(funcName);

        this.raceId = options.raceId || `race-${Date.now()}`;
        this.raceMode = options.raceMode || 'wormhole'; // 'wormhole' | 'ground' | 'hyperspace'
        this.phase = 'loading'; // 'loading' -> 'countdown' -> 'racing' -> 'finished'
        this.countdownRemaining = Number.isFinite(options.countdownSeconds) ? Math.max(0, options.countdownSeconds) : 3.0;
        this.elapsedRaceTime = 0;

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.5, 25000);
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

        // Build Visual Tunnel / Ground / Hyperspace Dual-Floor Geometry
        this.trackMesh = null;
        this._buildTrackVisuals();

        // Setup Player Ship + AI Opponent Racers
        this.playerShip = options.playerShip || createBasicWormholeRacer({ id: 'player-sparrow', name: 'Player Sparrow Mk-I' });
        this.playerFlight = new WormholeFlightController(this.playerShip, this.wormholeEnv, {
            startU: 0.02,
            startSpeed: options.startSpeed ?? 220
        });
        this.playerCrew = new CrewStationsController(this.playerFlight);
        this.scene.add(this.playerFlight.mesh);

        this.opponents = [];
        const oppCount = Math.max(0, Math.min(8, Number(options.opponentCount ?? 2)));
        for (let i = 0; i < oppCount; i++) {
            const aiShip = createBasicWormholeRacer({
                id: `rival-${i + 1}`,
                name: `Rival Racer ${i + 1}`,
                crew: {
                    pilot: { isAI: true, occupantId: `ai-pilot-${i + 1}` },
                    navigator: { isAI: true, occupantId: `ai-nav-${i + 1}` },
                    engineer: { isAI: true, occupantId: `ai-eng-${i + 1}` },
                    gunner: { isAI: true, occupantId: `ai-gun-${i + 1}` },
                    marine_security: { isAI: true, occupantId: `ai-sec-${i + 1}` }
                }
            });
            const aiFlight = new WormholeFlightController(aiShip, this.wormholeEnv, {
                startU: 0.02,
                startTheta: ((i + 1) * Math.PI * 2) / (oppCount + 1),
                startSpeed: 195 + i * 12
            });
            const aiCrew = new CrewStationsController(aiFlight);
            this.scene.add(aiFlight.mesh);
            this.opponents.push({ ship: aiShip, flight: aiFlight, crew: aiCrew, finished: false, finishTime: null });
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

        Logger.end(funcName);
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
            cameraPosition: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
            cameraQuaternion: {
                x: this.camera.quaternion.x,
                y: this.camera.quaternion.y,
                z: this.camera.quaternion.z,
                w: this.camera.quaternion.w
            }
        };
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
        const stepDt = Math.min(Math.max(0.001, Number(dt) || (1 / 60)), 0.05);

        if (this.phase === 'loading') {
            this.phase = this.countdownRemaining > 0 ? 'countdown' : 'racing';
        }

        if (this.phase === 'countdown') {
            this.countdownRemaining = Math.max(0, this.countdownRemaining - stepDt);
            if (this.countdownRemaining <= 0) {
                this.phase = 'racing';
                this.ordealBridge.startRaceOrdeal({ raceId: this.raceId, numStages: this._checkpointCount });
                this.playerCrew.emitCommsCallout({
                    speakerRole: 'navigator',
                    text: `Vortex stabilized in ${this.wormholeEnv.song.modeName} — launch!`,
                    species: 'human',
                    formation: 'Key'
                });
            }
            this._updateFollowCamera();
            return this.getRaceHudSnapshot();
        }

        if (this.phase === 'finished') {
            return this.getRaceHudSnapshot();
        }

        this.elapsedRaceTime += stepDt;

        // Ground Mode overrides: disable aerial vortex roll when strict ground mode runs
        const effectivePlayerControls = this.raceMode === 'ground'
            ? { ...playerControls, laneId: 'firm' }
            : playerControls;

        // 1. Step Player + AI Crew Stations & Flight
        const playerCrewOut = this.playerCrew.step(stepDt, effectivePlayerControls);

        // Hyperspace inversion jump between lower floor and upper ceiling
        if (this.raceMode === 'hyperspace') {
            const halfSep = this.hyperspaceFloorSeparation * 0.5;
            const yTarget = this.playerFlight.theta % (Math.PI * 2) > Math.PI ? halfSep - 2 : -(halfSep - 2);
            this.playerFlight.mesh.position.y = THREE.MathUtils.lerp(this.playerFlight.mesh.position.y, yTarget, 0.2);
        }

        for (const opp of this.opponents) {
            if (!opp.finished) {
                opp.crew.step(stepDt, { thrust: 0.78 });
                if (opp.flight.u >= 0.995) {
                    opp.finished = true;
                    opp.finishTime = this.elapsedRaceTime;
                }
            }
        }

        // 2. Update Wormhole Visual Geometry
        if (this.raceMode === 'wormhole' && this.trackMesh?.geometry) {
            this.wormholeEnv.updateTunnelGeometry(this.trackMesh.geometry, 0);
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

        this._updateFollowCamera();
        return {
            ...this.getRaceHudSnapshot(),
            crewState: playerCrewOut
        };
    }

    _updateFollowCamera() {
        const targetPos = this.playerFlight.mesh.position;
        const targetQuat = this.playerFlight.mesh.quaternion;
        const backOffset = new THREE.Vector3(0, 3.2, -16).applyQuaternion(targetQuat);
        const desiredPos = targetPos.clone().add(backOffset);
        this.camera.position.lerp(desiredPos, 0.25);
        this.camera.quaternion.slerp(targetQuat, 0.2);
    }

    getStandings() {
        const all = [
            {
                id: this.playerShip.id,
                name: this.playerShip.name,
                isPlayer: true,
                u: this.playerFlight.u,
                finished: this.playerFinished,
                finishTime: this.playerFinishTime
            },
            ...this.opponents.map(o => ({
                id: o.ship.id,
                name: o.ship.name,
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
            musicCue,
            recentComms: this.playerCrew.commsLog.slice(-5)
        };
    }
}
