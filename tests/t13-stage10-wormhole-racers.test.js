import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
    WORMHOLE_WEAPONS_CATALOG,
    SHIELD_TUNING_MODES,
    VORTEX_HACK_PATTERNS,
    getWeaponById,
    getWeaponsForLeague,
    createWeaponDescendant,
    evaluateShieldInteraction,
    executeVortexManipulatorHack
} from '../src/t13ne/games/wormhole-racers/WormholeWeaponsCatalog.js';
import {
    LEAGUE_LEVELS,
    GALACTIC_QUADRANTS,
    LeagueDirectory,
    runScrutineeringInspection
} from '../src/t13ne/games/wormhole-racers/LeagueDirectory.js';
import {
    LeagueSimulatorController,
    SIMULATOR_OMITTED_RACE_DETAILS
} from '../src/t13ne/games/wormhole-racers/LeagueSimulatorController.js';
import {
    YARN_TELLER_MODULES,
    RIVAL_ARCHETYPES,
    YarnTellerRegistry
} from '../src/t13ne/games/wormhole-racers/YarnTellerRegistry.js';
import { TheRookieSession } from '../src/t13ne/games/wormhole-racers/TheRookieModule.js';
import { QuickPlayController } from '../src/t13ne/games/wormhole-racers/QuickPlayController.js';
import { MultiplayerLobbyController, MATCH_MODES } from '../src/t13ne/games/wormhole-racers/MultiplayerLobbyController.js';
import { WormholeEnvironment } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import { WormholeFlightController } from '../src/t13ne/games/wormhole-racers/WormholeFlightController.js';
import { CrewStationsController } from '../src/t13ne/games/wormhole-racers/CrewStationsController.js';
import { createBasicWormholeRacer } from '../src/t13ne/procgen/ships/T13ShipBlueprint.js';
import { StationEconomyController } from '../src/t13ne/games/wormhole-racers/StationEconomyController.js';
import { SaveGameManager } from '../src/t13ne/core/SaveGameManager.js';
import { CampaignLoopController } from '../src/t13ne/games/wormhole-racers/CampaignLoopController.js';
import { WormholeRacersTitleApp } from '../games/wormhole-racers/main.js';

const FORBIDDEN_PLAYER_T13_TERMS = /\b(Yin|Yang|Facet|Facets|Sway|Sways|Boon|Incarna|Gossamer|Miasma|Wyrd|Burden|Yarn-Teller|Yarn-Tellers|Chi)\b/i;

test('Player-facing Wormhole Racers manifests, Story Modules, Weapons, and Title App never expose raw T13 tabletop jargon', async () => {
    const manifestJson = await readFile(path.join(process.cwd(), 'games/wormhole-racers/game.manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestJson);
    assert.equal(manifest.id, 'wormhole-racers');
    assert.equal(FORBIDDEN_PLAYER_T13_TERMS.test(manifest.title + ' ' + manifest.description), false);

    for (const w of WORMHOLE_WEAPONS_CATALOG) {
        assert.equal(FORBIDDEN_PLAYER_T13_TERMS.test(w.displayName), false, `Weapon "${w.id}" leaks T13 term in displayName`);
        assert.equal(FORBIDDEN_PLAYER_T13_TERMS.test(w.shortDescription), false, `Weapon "${w.id}" leaks T13 term in shortDescription`);
    }

    for (const m of YARN_TELLER_MODULES) {
        assert.equal(FORBIDDEN_PLAYER_T13_TERMS.test(m.playerDisplayName), false, `Module "${m.id}" leaks T13 term in playerDisplayName`);
        assert.equal(FORBIDDEN_PLAYER_T13_TERMS.test(m.summary), false, `Module "${m.id}" leaks T13 term in summary`);
    }

    const app = new WormholeRacersTitleApp();
    app.skipIntro();
    assert.equal(app.introSkipped, true);
    const modsCard = app.listStoryModulesSummary();
    assert.equal(FORBIDDEN_PLAYER_T13_TERMS.test(modsCard.text), false);
});

test('Chi dual-currency purchases, internal Sway boost, and anti-save-scumming Chi-costed Save/Load work end to end', async () => {
    const economy = new StationEconomyController({ startingWealth: 10, startingChi: 3 });
    assert.equal(economy.getChiBalance(), 3);

    // Spend 1 Chi (covering 2 Wealth) + 8 Wealth to pay a 10 Wealth purchase cleanly
    const dual = economy.purchaseWithWealthAndChi(10, { chiToSpend: 1, wealthPerChi: 2 });
    assert.equal(dual.ok, true);
    assert.equal(dual.wealthSpent, 8);
    assert.equal(dual.chiSpent, 1);
    assert.equal(economy.getChiBalance(), 2);

    // Internal Facet Sway boost via 1 Chi -> +2 target Sway
    const boost = economy.boostInternalSwayWithChi('Support', 1);
    assert.equal(boost.ok, true);
    assert.equal(boost.gain, 2);
    assert.equal(economy.getChiBalance(), 1);

    // Anti-save-scumming: saving costs 1 Chi; second save fails with INSUFFICIENT_CHI
    const camp = new CampaignLoopController();
    await camp.initializeCampaign({ seed: 'chi-save-test', startingWealth: 50, systemCount: 2 });
    camp.economy.walletPurse.add('Chi', -3); // Leave exactly 2 Chi (enough for 1 save + 1 load)
    assert.equal(camp.economy.getChiBalance(), 2);

    const saveMgr = new SaveGameManager({ chiSaveCost: 1, chiLoadCost: 1 });
    const s1 = saveMgr.saveGame('quicksave', { campaign: camp });
    assert.equal(s1.ok, true);
    assert.equal(s1.remainingChi, 1);

    // Mutate Credits to verify restore works, then load (costs final 1 Chi; cannot restore pre-spend Chi!)
    camp.economy.walletPurse.add('Wealth', -30);
    const l1 = await saveMgr.loadGame('quicksave', { campaign: camp });
    assert.equal(l1.ok, true);
    assert.equal(camp.economy.getWealthBalance(), 50);
    assert.equal(camp.economy.getChiBalance(), 0, 'reload cannot restore spent Chi');

    const failSave = saveMgr.saveGame('quicksave', { campaign: camp });
    assert.equal(failSave.ok, false);
    assert.equal(failSave.error, 'INSUFFICIENT_CHI');
});

test('Full Weapons, Shield Melee, Mutual Shield Tunings, and Vortex Manipulator Hacks deform WormholeEnvironment', () => {
    const expectedIds = [
        'laser_beam', 'tractor_beam', 'repulsor_beam', 'shearing_beam', 'shield_destabiliser',
        'autocannon_bullets', 'rail_gun', 'kinetic_shells',
        'missile_frag', 'missile_explosive', 'missile_emp', 'missile_nuclear', 'missile_fusion',
        'missile_plasma', 'missile_gravity', 'missile_antimatter',
        'shield_spikes', 'shield_spurs', 'shield_blades', 'shield_pulse', 'pounding_shield',
        'shield_harmonic_interference', 'shield_attractive_tuner', 'shield_repulsive_tuner',
        'dark_matter_projector', 'chroniton_cannon', 'vortex_manipulator_hack', 'chrono_slip_anchor'
    ];
    for (const id of expectedIds) {
        assert.ok(getWeaponById(id), `Weapon ${id} exists in catalog`);
    }

    const railComp = createWeaponDescendant('rail_gun');
    assert.equal(railComp.weaponCatalogId, 'rail_gun');
    assert.equal(railComp.descendantType, 'ShipComponent');

    const env = new WormholeEnvironment(
        { id: 'w-a', x: 0, y: 0, z: 0 },
        { id: 'w-b', x: 0, y: 0, z: 1200 },
        'Straight Line',
        { topology: 'helix', length: 1200 }
    );
    const ship = createBasicWormholeRacer({ id: 'combat-sparrow', name: 'Combat Test' });
    const flight = new WormholeFlightController(ship, env, { startU: 0.45 });
    const crew = new CrewStationsController(flight);

    const beforeR = env.sampleWallDisplacement(0.5, 0, env.globalTime).totalRadius;
    env.update(0.5);

    // Multi-step Vortex Manipulator Hack rejects misaligned timing and applies 'pinch' when aligned
    const badHack = executeVortexManipulatorHack({ wormholeEnv: env, pattern: 'pinch', u: 0.5, timingAccuracy: 0.25 });
    assert.equal(badHack.ok, false);
    assert.equal(badHack.error, 'TIMING_MISALIGNED');

    for (const pattern of VORTEX_HACK_PATTERNS) {
        const res = crew.executeVortexHack(pattern, 0.9);
        assert.equal(res.ok, true);
    }
    env.update(0.2);
    const afterHackR = env.sampleWallDisplacement(0.49, 0, env.globalTime).totalRadius;
    assert.notEqual(afterHackR, beforeR, 'Vortex hacks deform tunnel walls');

    // Mutual shield tunings + Pounding Shield bounce + wall deformation
    assert.equal(crew.setShieldTuningMode('attractive').ok, true);
    const att = evaluateShieldInteraction({ sourceShip: ship, targetShip: {}, tuningMode: 'attractive' });
    assert.ok(att.relativeRadialForce < 0);

    const pound = crew.activatePoundingShield({}, { poundingImpact: true });
    assert.equal(pound.poundingImpact, true);
    assert.ok(pound.vortexDistortion, 'Pounding shield injects wall distortion where collision lands');

    // Micro-Chrono Teleport Anchor (Chi rewind)
    crew.step(1 / 30, { thrust: 1.0 });
    const purse = new StationEconomyController({ startingChi: 2 }).walletPurse;
    const chronoRes = crew.triggerChronoSlip(purse);
    assert.equal(chronoRes.ok, true);
    assert.equal(chronoRes.remainingReserve, 1);
    assert.deepEqual(SHIELD_TUNING_MODES, ['neutral', 'harmonic_interference', 'attractive', 'repulsive']);
});

test('4-Level Galactic League Directory (with Core/Arm/Rim at equal Level 3), Scrutineering, and Simulator Station work together', () => {
    const dir = new LeagueDirectory({
        galacticHistory: { activeSpecies: [{ name: 'Solari' }, { name: 'Vexar' }] },
        systems: [
            { system: { id: 'core-1', name: 'Aurelia', x: 80, y: 40, musicalKey: { mode: 'Lydian' } }, planets: [{ id: 'p1', name: 'Aurelia Prime' }] },
            { system: { id: 'rim-1', name: 'Kestrel Rim', x: -850, y: 750, musicalKey: { mode: 'Phrygian' } }, planets: [{ id: 'p2', name: 'Outpost IV' }] }
        ]
    });

    assert.equal(dir.listByLevel(LEAGUE_LEVELS.ORBITAL).length, 2);
    assert.equal(dir.listByLevel(LEAGUE_LEVELS.SYSTEM).length, 2);

    const level3Peers = dir.getLevel3Peers();
    const typesAtLevel3 = new Set(level3Peers.map(l => l.leagueType));
    assert.ok(typesAtLevel3.has('core') && typesAtLevel3.has('arm_spur') && typesAtLevel3.has('rim'));
    assert.equal(level3Peers.filter(l => l.leagueType === 'rim').length, GALACTIC_QUADRANTS.length);

    const coreLeague = dir.getLeagueById('league-core-circuit');
    assert.equal(coreLeague.level, LEAGUE_LEVELS.REGIONAL);
    assert.equal(coreLeague.rules.maxCrew, 1);
    assert.equal(coreLeague.rules.weaponsAllowed, false);

    const galLeague = dir.getLeagueById('league-galactic-f1');
    assert.equal(galLeague.level, LEAGUE_LEVELS.GALACTIC);
    assert.equal(galLeague.rules.harmonicShieldInterferenceAllowed, true);
    assert.ok(getWeaponsForLeague('galactic', 'shield_melee').some(w => w.id === 'shield_spikes'));

    // Scrutineering rejects illegal armaments unless masked by Transponder Spoofer
    const racer = createBasicWormholeRacer({ id: 'insp-ship', name: 'Contraband Mk-I' });
    racer.components.push(createWeaponDescendant('rail_gun'));
    const failInsp = runScrutineeringInspection(racer, galLeague);
    assert.equal(failInsp.passed, false);

    racer.components.push(createWeaponDescendant('transponder_spoofer'));
    const spoofInsp = runScrutineeringInspection(racer, galLeague, { auditRoll: 0.3 });
    assert.equal(spoofInsp.passed, true);
    assert.ok(spoofInsp.spoofedBypassCount >= 1);

    // Simplified wireframe Simulator omits finer race-day details
    const sim = new LeagueSimulatorController();
    const simRes = sim.buildCoarseTrainingCourse(galLeague);
    assert.equal(simRes.ok, true);
    assert.equal(simRes.simplifiedGraphics, true);
    assert.deepEqual(simRes.omittedRaceDetails, SIMULATOR_OMITTED_RACE_DETAILS);
    const drill = sim.runPracticeDrill({ targetU: 0.6, stepCount: 8 });
    assert.equal(drill.ok, true);
    assert.ok(drill.familiarityScore > 0);
    sim.disposeActiveSession();
});

test('All 13 installable Yarn-Teller modules, The Rookie tutorial, Quick Play, and P2P Host Lobby (Co-op / Vs / Fleet) operate end to end', () => {
    const reg = new YarnTellerRegistry();
    assert.equal(reg.listModules().length, 13);
    assert.deepEqual(RIVAL_ARCHETYPES, ['Recurring Rival', 'Frenemy', 'Evil Rival', 'Good Rival', 'Broken Team']);

    // Better the Devil mature module stays gated until explicit opt-in
    const beforeOptIn = reg.listModules({ onlyEnabled: true }).map(m => m.id);
    assert.equal(beforeOptIn.includes('better-the-devil'), false);
    reg.setMatureOptIn(true);
    assert.equal(reg.listModules({ onlyEnabled: true }).some(m => m.id === 'better-the-devil'), true);

    // Complete "The Rookie" 5-chapter Pilot + Engineer tutorial -> unlocks Galactic License & "leagues"
    const rookie = new TheRookieSession({ pilotName: 'Alex Mercer', yarnTellerRegistry: reg });
    assert.equal(rookie.completeShipBuild({ engineMode: 'Ionian', wiringLengthMeters: 6, wiringBends: 1 }).ok, true);
    assert.equal(rookie.runSurfaceProvingRace({ steps: 10 }).raceMode, 'ground');
    assert.equal(rookie.runOrbitalSimulatorDrill().drill.ok, true);
    assert.equal(rookie.runOrbitalLeagueRace({ steps: 10 }).topology, 'orbital');
    const grad = rookie.completeGraduation();
    assert.equal(grad.galacticRacingLicense, true);
    assert.ok(grad.unlockedNextModules.includes('leagues'));

    // Package export/import test
    const exp = reg.exportModulePackage('sports');
    assert.equal(exp.ok, true);
    reg.uninstallModule('sports');
    assert.equal(reg.importModulePackage(exp.json).ok, true);

    // Quick Play single-player vs NPCs
    const qp = new QuickPlayController({ defaultPerspective: 'first_person' });
    const qpRes = qp.startRace({ mode: 'hyperspace', opponentCount: 2, countdownSeconds: 0 });
    assert.equal(qpRes.ok, true);
    assert.equal(qpRes.snapshot.perspective, 'first_person');
    assert.equal(qp.rematch().ok, true);

    // P2P Host Lobby: Co-op Crew + Vs. Separate Racers + Multi-Crew Fleet
    for (const matchMode of MATCH_MODES) {
        const lobby = new MultiplayerLobbyController();
        const hosted = lobby.hostLobby({ hostPeerId: 'host-1', hostName: 'Host', matchMode });
        assert.equal(hosted.ok, true);
        const joined = lobby.joinLobby({
            roomCode: hosted.roomCode,
            peerId: 'peer-2',
            displayName: 'Wingmate',
            roleId: matchMode === 'coop_crew' ? 'engineer' : 'pilot'
        });
        assert.equal(joined.ok, true);
        const match = lobby.launchMatch({ countdownSeconds: 0 });
        assert.equal(match.ok, true);
        if (matchMode === 'coop_crew') {
            assert.equal(match.remoteRivalsCount, 0);
            assert.equal(match.sync.peers.size, 2);
        } else {
            assert.equal(match.remoteRivalsCount, 1);
        }
    }
});
