/**
 * @module Games/WormholeRacers/LeagueSimulatorController
 * @description Simplified wireframe holographic "Simulator Training" station attached to Leagues.
 * Shows pilots the coarse course shape and primary Mode/Key tuning checkpoints using lightweight
 * graphics while intentionally omitting finer race-day details (12D turbulence, multi-ship waves,
 * dragged debris, unofficial mega-vessels, and rival shield interference).
 */

import * as THREE from 'three';
import { WormholeEnvironment } from '../../procgen/galaxy/WormholeEnvironment.js';
import { CommsWindowController } from '../../core/CommsWindowController.js';

export const SIMULATOR_OMITTED_RACE_DETAILS = Object.freeze([
    'realspace_turbulence',
    'multi_ship_standing_waves',
    'dragged_debris',
    'unofficial_mega_vessels',
    'rival_shield_interference'
]);

export class LeagueSimulatorController {
    constructor() {
        this.activeSession = null;
        this.familiarityByLeague = new Map();
        this.commsWindow = new CommsWindowController();
    }

    /**
     * Builds a simplified holographic wireframe training environment from a League spec.
     */
    buildCoarseTrainingCourse(leagueSpec = {}, options = {}) {
        const topology = leagueSpec.topology || options.topology || 'helix';
        const mode = leagueSpec.preferredMode || options.engineMode || 'Ionian';

        const simEnv = new WormholeEnvironment(
            options.startSystem || { id: 'sim-start', name: 'Sim Origin', x: 0, y: 0, z: 0 },
            options.endSystem || { id: 'sim-end', name: 'Sim Terminus', x: 0, y: 0, z: 1200 },
            topology === 'orbital' ? 'Orbital' : 'Straight Line',
            {
                topology,
                length: Number(options.length) || 1200,
                engineMode: mode,
                tuning: options.tuning || [1, 1],
                isOfficialRace: true,
                noiseCycleTicks: 999999
            }
        );

        // Intentionally strip obstacles & suppress multi-ship wave distortions / turbulence
        simEnv.obstacles = [];
        simEnv.getRealspaceNoiseRadialOffset = () => 0;
        simEnv.getStandingWaveDisplacement = () => 0;

        // Coarse simplified wireframe tunnel mesh (few axial/radial segments, zero textures)
        const wireGeometry = simEnv.buildTunnelGeometry({ axialSegments: 24, radialSegments: 10 });
        const wireMaterial = new THREE.MeshBasicMaterial({
            color: 0x35d6ff,
            wireframe: true,
            transparent: true,
            opacity: 0.55
        });
        const wireMesh = new THREE.Mesh(wireGeometry, wireMaterial);
        wireMesh.name = `sim-wireframe-${leagueSpec.id || 'league'}`;

        const coarseCheckpoints = (simEnv.course?.sections || []).slice(0, 6).map((sec, idx) => ({
            index: idx,
            progressU: Number(((idx + 1) / Math.max(1, Math.min(6, simEnv.course?.sections?.length || 1))).toFixed(2)),
            mode: sec.mode || mode,
            tonic: sec.tonic || 'C',
            ordealSplitType: sec.ordealSplitType || 'none'
        }));

        const leagueId = leagueSpec.id || options.leagueId || 'league-default';
        this.activeSession = {
            leagueId,
            leagueName: leagueSpec.name || 'League Simulator',
            topology,
            primaryMode: mode,
            simEnv,
            wireMesh,
            wireGeometry,
            wireMaterial,
            coarseCheckpoints,
            omittedRaceDetails: [...SIMULATOR_OMITTED_RACE_DETAILS],
            simplifiedGraphics: true,
            u: 0,
            completedDrills: 0
        };

        this.commsWindow.openChannel({
            id: `sim-coach-${leagueId}`,
            title: 'League Simulator Telemetry',
            speakerName: 'Track Telemetry Coach',
            speakerRole: 'coach',
            text: `Simulating coarse ${topology} geometry in ${mode} resonance. Race-day turbulence, hazards, and rival interference are omitted here.`
        });

        return {
            ok: true,
            leagueId,
            topology,
            primaryMode: mode,
            simplifiedGraphics: true,
            vertexCount: wireGeometry.getAttribute('position').count,
            coarseCheckpoints,
            omittedRaceDetails: [...SIMULATOR_OMITTED_RACE_DETAILS],
            commsState: this.commsWindow.getWindowState()
        };
    }

    /**
     * Advances a pilot practice drill inside the active simulator session and raises familiarity.
     */
    runPracticeDrill({ targetU = 0.5, pilotTuning = [1, 1], stepCount = 10 } = {}) {
        if (!this.activeSession) {
            return { ok: false, error: 'NO_SIMULATOR_SESSION' };
        }
        const env = this.activeSession.simEnv;
        if (Array.isArray(pilotTuning) && env.retuneEngine) {
            env.retuneEngine(pilotTuning, this.activeSession.primaryMode);
        }
        for (let i = 0; i < Math.max(1, stepCount); i++) {
            this.activeSession.u = Math.min(1.0, this.activeSession.u + (targetU / Math.max(1, stepCount)));
            env.update(1 / 30);
        }
        this.activeSession.completedDrills++;
        const state = env.getStateAt(Math.min(1.0, this.activeSession.u));
        const prevFam = this.familiarityByLeague.get(this.activeSession.leagueId) || 0;
        const nextFam = Number(Math.min(1, prevFam + 0.35 * Math.max(0.4, state.consonance)).toFixed(3));
        this.familiarityByLeague.set(this.activeSession.leagueId, nextFam);

        return {
            ok: true,
            leagueId: this.activeSession.leagueId,
            consonance: Number(state.consonance.toFixed(3)),
            familiarityScore: nextFam,
            completedDrills: this.activeSession.completedDrills,
            omittedRaceDetails: [...SIMULATOR_OMITTED_RACE_DETAILS]
        };
    }

    getFamiliarity(leagueId) {
        return this.familiarityByLeague.get(leagueId) || 0;
    }

    disposeActiveSession() {
        if (this.activeSession) {
            this.activeSession.wireGeometry?.dispose?.();
            this.activeSession.wireMaterial?.dispose?.();
            this.activeSession = null;
        }
    }
}
