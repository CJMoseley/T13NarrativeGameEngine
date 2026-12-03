/**
 * @module Games/WormholeRacers/TheRookieModule
 * @description Interactive playable implementation of the first Story Module ("The Rookie"),
 * training the player simultaneously as Pilot + Engineer: building their custom starter racer,
 * completing a Planet Surface shield-rolling qualifier, docking for Orbital Simulator Training,
 * and winning the Planet Orbital League to unlock the broader League circuit ("Leagues").
 */

import { createBasicWormholeRacer } from '../../procgen/ships/T13ShipBlueprint.js';
import { ShipDesignerController } from './ShipDesignerController.js';
import { LeagueDirectory } from './LeagueDirectory.js';
import { LeagueSimulatorController } from './LeagueSimulatorController.js';
import { WormholeRaceScene } from '../../scenes/WormholeRaceScene.js';
import { CommsWindowController } from '../../core/CommsWindowController.js';
import T13SwayPurse from '../../modules/mechanics/T13SwayPurse.js';
import { WormholePilotIdentity } from './WormholePilotIdentity.js';

export const ROOKIE_CHAPTERS = Object.freeze([
    { id: 'build_ship', title: '1. Garage & Engineering Tuning' },
    { id: 'planet_surface', title: '2. Surface Proving Grounds' },
    { id: 'simulator_training', title: '3. Orbital Dock & Simulator Training' },
    { id: 'orbital_league', title: '4. Planet Orbital Qualifier' },
    { id: 'graduation', title: '5. Galactic Racing License Awarded' }
]);

export class TheRookieSession {
    constructor({
        pilotName = 'Rookie Pilot',
        preferReducedDual = false,
        galaxySeed = 'wormhole-galaxy',
        yarnTellerRegistry = null,
        perspective = 'third_person'
    } = {}) {
        this.pilotName = String(pilotName || 'Rookie Pilot').trim() || 'Rookie Pilot';
        this.galaxySeed = String(galaxySeed || 'wormhole-galaxy');
        this.yarnTellerRegistry = yarnTellerRegistry;
        this.perspective = perspective;
        this.chapterIndex = 0;
        this.completedChapters = [];
        this.graduated = false;
        this.galacticRacingLicense = false;

        this.walletPurse = new T13SwayPurse({ Wealth: 45, Chi: 4 });
        this.pilotIdentity = new WormholePilotIdentity({
            pilotName: this.pilotName,
            preferReducedDual,
            initialChronoCharges: this.walletPurse.get('Chi')
        });
        this.ship = createBasicWormholeRacer({ id: 'rookie-sparrow', name: `${this.pilotName}'s Sparrow Mk-I` });
        this.shipDesigner = new ShipDesignerController(this.ship, this.walletPurse);
        this.simulator = new LeagueSimulatorController();
        this.comms = new CommsWindowController();
        this.leagueDirectory = LeagueDirectory.fromGalaxySeed
            ? LeagueDirectory.fromGalaxySeed(this.galaxySeed, 4)
            : new LeagueDirectory({
                systems: [{
                    system: { id: 'rookie-home', name: 'Helios Dawn', x: 180, y: 90, z: 0, musicalKey: { mode: 'Ionian' } },
                    planets: [{ id: 'rookie-planet', name: 'New Dawn' }]
                }]
            });

        this.surfaceRaceScene = null;
        this.orbitalRaceScene = null;

        const hint = this.pilotIdentity.getDiegeticSummary().mentorTip;
        this.comms.openChannel({
            id: 'rookie-intro-hail',
            title: 'Engineering Bay — Chief Kess Halcyon',
            speakerName: 'Chief Engineer Kess Halcyon',
            speakerRole: 'mentor',
            text: `Welcome to the paddock (${this.galaxySeed}), ${this.pilotName}. ${hint} Tune your drive conduits cleanly first, then prove yourself on the surface track.`
        });
    }

    getPilotInstincts() {
        return this.pilotIdentity.getDiegeticSummary();
    }

    getCurrentChapter() {
        return ROOKIE_CHAPTERS[this.chapterIndex] || ROOKIE_CHAPTERS[ROOKIE_CHAPTERS.length - 1];
    }

    /**
     * Chapter 1: Build & wire starter ship as Engineer + set Pilot/Engineer dual roles.
     */
    completeShipBuild({ engineMode = 'Ionian', wiringLengthMeters = 6, wiringBends = 1 } = {}) {
        this.shipDesigner.routeWiringConduit(null, { lengthMeters: wiringLengthMeters, bends: wiringBends });
        this.ship.engineMode = engineMode;
        if (!this.completedChapters.includes('build_ship')) {
            this.completedChapters.push('build_ship');
        }
        this.chapterIndex = Math.max(this.chapterIndex, 1);
        this.comms.openChannel({
            id: 'rookie-surface-brief',
            title: 'Surface Track — Captain Orin Vale',
            speakerName: 'Captain Orin Vale',
            speakerRole: 'mentor',
            text: 'Clean wiring loom! Drop onto the surface lane and practice your Shield Compression Slide and Jump-Cancel boost.'
        });
        return {
            ok: true,
            chapter: this.getCurrentChapter(),
            subharmonicRatio: this.ship.wiringSubharmonicFactor,
            engineMode: this.ship.engineMode
        };
    }

    /**
     * Chapter 2: Planet Surface shield-rolling tutorial race against rookie NPCs.
     */
    runSurfaceProvingRace({ steps = 15, dt = 1 / 30 } = {}) {
        this.surfaceRaceScene = new WormholeRaceScene({
            raceId: 'rookie-ch2-surface',
            raceMode: 'ground',
            length: 800,
            countdownSeconds: 0,
            startSpeed: 240,
            opponentCount: 2,
            pilotName: this.pilotName,
            playerShip: this.ship,
            perspective: this.perspective
        });
        this.surfaceRaceScene.enterFromScene({ fromScene: 'TheRookieCh1' });

        let snap = null;
        for (let i = 0; i < Math.max(5, steps); i++) {
            const compress = i % 6 < 3;
            snap = this.surfaceRaceScene.step(dt, {
                forward: 1.0,
                strafe: Math.sin(i * 0.2) * 0.2,
                primaryAction: compress
            });
        }
        if (!this.completedChapters.includes('planet_surface')) {
            this.completedChapters.push('planet_surface');
        }
        this.chapterIndex = Math.max(this.chapterIndex, 2);
        return {
            ok: true,
            chapter: this.getCurrentChapter(),
            raceMode: 'ground',
            surfaceTelemetry: snap?.playerTelemetry,
            standings: snap?.standings
        };
    }

    /**
     * Chapter 3: Dock at orbital ring and run simplified wireframe Simulator Training.
     */
    runOrbitalSimulatorDrill() {
        const orbitalLeague = this.leagueDirectory.listByLevel(1).find(l => l.leagueType === 'orbital') || {
            id: 'league-orbital-rookie',
            name: 'New Dawn Orbital Circuit',
            topology: 'orbital',
            preferredMode: this.ship.engineMode || 'Ionian'
        };
        const simSetup = this.simulator.buildCoarseTrainingCourse(orbitalLeague);
        const drill = this.simulator.runPracticeDrill({ targetU: 0.75, stepCount: 12 });
        if (!this.completedChapters.includes('simulator_training')) {
            this.completedChapters.push('simulator_training');
        }
        this.chapterIndex = Math.max(this.chapterIndex, 3);
        return {
            ok: true,
            chapter: this.getCurrentChapter(),
            simSetup,
            drill
        };
    }

    /**
     * Chapter 4: Planet Orbital League qualifier combining Piloting + live Engineer Mode retuning.
     */
    runOrbitalLeagueRace({ steps = 18, dt = 1 / 30 } = {}) {
        this.orbitalRaceScene = new WormholeRaceScene({
            raceId: 'rookie-ch4-orbital',
            raceMode: 'wormhole',
            topology: 'orbital',
            engineMode: this.ship.engineMode || 'Ionian',
            length: 900,
            countdownSeconds: 0,
            startSpeed: 280,
            opponentCount: 2,
            pilotName: this.pilotName,
            playerShip: this.ship,
            perspective: this.perspective
        });
        this.orbitalRaceScene.enterFromScene({ fromScene: 'TheRookieCh3' });
        this.orbitalRaceScene.playerCrew.engineerRetune({ delta: 1 });

        let snap = null;
        for (let i = 0; i < Math.max(5, steps); i++) {
            snap = this.orbitalRaceScene.step(dt, {
                forward: 1.0,
                strafe: 0.35,
                primaryAction: i % 5 === 0
            });
        }
        if (!this.completedChapters.includes('orbital_league')) {
            this.completedChapters.push('orbital_league');
        }
        this.chapterIndex = Math.max(this.chapterIndex, 4);
        return {
            ok: true,
            chapter: this.getCurrentChapter(),
            topology: 'orbital',
            harmonyScore: snap?.playerTelemetry?.harmonyScore,
            standings: snap?.standings
        };
    }

    /**
     * Chapter 5: Graduation — grants Galactic Racing License & completes 'the-rookie' in YarnTellerRegistry.
     */
    completeGraduation() {
        if (!this.completedChapters.includes('graduation')) {
            this.completedChapters.push('graduation');
        }
        this.graduated = true;
        this.galacticRacingLicense = true;
        this.walletPurse.add('Wealth', 40);
        this.walletPurse.add('Chi', 2);
        this.yarnTellerRegistry?.markCompleted?.('the-rookie');

        const unlockedModules = this.yarnTellerRegistry
            ? this.yarnTellerRegistry.evaluateTriggers({ leagueLevel: 2, mythicTraces: 1 }).map(m => m.id)
            : ['leagues'];

        return {
            ok: true,
            graduated: true,
            galacticRacingLicense: true,
            completedChapters: [...this.completedChapters],
            unlockedNextModules: unlockedModules,
            walletCredits: this.walletPurse.get('Wealth'),
            chronoReserve: this.walletPurse.get('Chi')
        };
    }
}
