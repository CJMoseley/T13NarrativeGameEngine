/**
 * @module Games/WormholeRacers/QuickPlayController
 * @description Instant Single-Player Quick Play controller against NPC racers across
 * Wormhole, Ground Surface, Orbital, Hyperspace, and Simulator Training modes without
 * requiring full campaign setup.
 */

import { createBasicWormholeRacer } from '../../procgen/ships/T13ShipBlueprint.js';
import { WormholeRaceScene } from '../../scenes/WormholeRaceScene.js';
import { LeagueSimulatorController } from './LeagueSimulatorController.js';
import { runScrutineeringInspection } from './LeagueDirectory.js';

export const QUICKPLAY_MODES = Object.freeze([
    'wormhole',
    'ground',
    'orbital',
    'hyperspace',
    'simulator'
]);

export const QUICKPLAY_DIFFICULTIES = Object.freeze({
    rookie: { label: 'Rookie', opponentBaseSpeed: 185 },
    pro: { label: 'Pro', opponentBaseSpeed: 235 },
    ace: { label: 'Star / Ace', opponentBaseSpeed: 295 }
});

export class QuickPlayController {
    constructor({ defaultPerspective = 'third_person' } = {}) {
        this.defaultPerspective = defaultPerspective;
        this.activeRaceScene = null;
        this.simulator = new LeagueSimulatorController();
        this.lastConfig = null;
        this.matchHistory = [];
    }

    startRace({
        mode = 'wormhole',
        topology = 'helix',
        engineMode = 'Ionian',
        opponentCount = 3,
        difficulty = 'pro',
        perspective = this.defaultPerspective,
        playerShip = null,
        pilotName = 'Quick Play Pilot',
        playerCrewRoster = null,
        psychosocialAdapter = null,
        leagueSpec = null,
        localRoleId = 'pilot',
        playerProfile = null,
        playerSpeciesId = null,
        fovPercent = undefined,
        requiresPipedGravity = undefined,
        allowWeapons = undefined,
        countdownSeconds = 3.0,
        length = 18000,
        onHudUpdate = null,
        onPauseToggle = null,
        onRaceFinished = null
    } = {}) {
        const cleanMode = QUICKPLAY_MODES.includes(mode) ? mode : 'wormhole';
        const diff = QUICKPLAY_DIFFICULTIES[difficulty] || QUICKPLAY_DIFFICULTIES.pro;
        const ship = playerShip || createBasicWormholeRacer({ id: 'qp-sparrow', name: `${pilotName}'s Sparrow Mk-I` });
        ship.engineMode = engineMode;

        if (cleanMode === 'simulator') {
            const simResult = this.simulator.buildCoarseTrainingCourse(
                leagueSpec || { id: `qp-sim-${topology}`, name: 'Quick Play Simulator', topology, preferredMode: engineMode }
            );
            return {
                ok: true,
                mode: 'simulator',
                simResult,
                simulator: this.simulator
            };
        }

        const inspection = leagueSpec ? runScrutineeringInspection(ship, leagueSpec) : { passed: true, violations: [] };
        const raceMode = cleanMode === 'orbital' ? 'wormhole' : cleanMode;
        const resolvedTopology = cleanMode === 'orbital' ? 'orbital' : topology;

        this.activeRaceScene = new WormholeRaceScene({
            raceId: `quickplay-${Date.now()}`,
            raceMode,
            topology: resolvedTopology,
            engineMode,
            length,
            countdownSeconds,
            startSpeed: diff.opponentBaseSpeed,
            opponentCount: Math.max(1, Math.min(8, Math.trunc(Number(opponentCount) || 3))),
            pilotName,
            playerCrewRoster,
            psychosocialAdapter,
            leagueTier: leagueSpec?.leagueType || 'orbital',
            allowWeapons: allowWeapons !== undefined ? Boolean(allowWeapons) : Boolean(leagueSpec?.rules?.weaponsAllowed),
            playerShip: ship,
            perspective,
            localRoleId,
            playerProfile,
            playerSpeciesId: playerSpeciesId || playerProfile?.speciesId || 'SPECIES_HUMANS',
            fovPercent,
            requiresPipedGravity,
            onHudUpdate,
            onPauseToggle,
            onRaceFinished
        });
        this.activeRaceScene.enterFromScene({ fromScene: 'QuickPlay' });

        this.lastConfig = {
            mode: cleanMode,
            topology: resolvedTopology,
            engineMode,
            opponentCount,
            difficulty,
            perspective,
            leagueSpec,
            localRoleId,
            pilotName,
            playerCrewRoster,
            psychosocialAdapter,
            playerProfile,
            playerSpeciesId,
            fovPercent,
            requiresPipedGravity,
            allowWeapons,
            countdownSeconds,
            length,
            onHudUpdate,
            onPauseToggle,
            onRaceFinished
        };

        return {
            ok: true,
            mode: cleanMode,
            topology: resolvedTopology,
            inspection,
            raceScene: this.activeRaceScene,
            snapshot: this.activeRaceScene.getRaceHudSnapshot()
        };
    }

    rematch() {
        if (!this.lastConfig) return { ok: false, error: 'NO_PREVIOUS_QUICKPLAY' };
        return this.startRace(this.lastConfig);
    }

    recordResult(snapshot = null) {
        const snap = snapshot || this.activeRaceScene?.getRaceHudSnapshot?.() || null;
        if (!snap) return null;
        const entry = {
            raceId: snap.raceId,
            raceMode: snap.raceMode,
            standings: snap.standings,
            elapsedRaceTime: snap.elapsedRaceTime
        };
        this.matchHistory.push(entry);
        return entry;
    }
}
