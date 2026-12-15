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
import { ShipInteriorController } from '../src/t13ne/games/wormhole-racers/ShipInteriorController.js';
import { SilentOrdealPool, selectTargetComponent, resolveShipWeaponAttack } from '../src/t13ne/games/wormhole-racers/WormholeCombatAndMotionEngine.js';
import { evaluateAnnexUnderWounds } from '../src/t13ne/modules/mechanics/T13AnnexRules.js';
import { StationEconomyController } from '../src/t13ne/games/wormhole-racers/StationEconomyController.js';
import { SaveGameManager } from '../src/t13ne/core/SaveGameManager.js';
import { CampaignLoopController } from '../src/t13ne/games/wormhole-racers/CampaignLoopController.js';
import { CodexData } from '../src/t13ne/modules/codex/CodexData.js';
import { WormholeRacersTitleApp } from '../games/wormhole-racers/main.js';

const FORBIDDEN_PLAYER_T13_TERMS = /\b(Yin|Yang|Facet|Facets|Sway|Sways|Boon|Incarna|Gossamer|Miasma|Wyrd|Burden|Yarn-Teller|Yarn-Tellers|Chi)\b/i;

test('Player-facing Wormhole Racers manifests, Story Modules, Weapons, and Title App never expose raw T13 tabletop jargon', async () => {
    const manifestJson = await readFile(path.join(process.cwd(), 'games/wormhole-racers/game.manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestJson);
    assert.equal(manifest.id, 'wormhole-racers');
    assert.equal(FORBIDDEN_PLAYER_T13_TERMS.test(manifest.title + ' ' + manifest.description), false);

    assert.equal(CodexData.FACETS.length, 24);
    assert.equal(CodexData.getFacetAttack('Key').attack, 'Jab');

    const allowedHardwareIncarna = new Set(['Craft', 'Trial', 'Rook', 'Inertia']);
    const allowedAnnexTypes = new Set(['Skill', 'Talent', 'Power']);
    for (const w of WORMHOLE_WEAPONS_CATALOG) {
        assert.equal(FORBIDDEN_PLAYER_T13_TERMS.test(w.displayName), false, `Weapon "${w.id}" leaks T13 term in displayName`);
        assert.equal(FORBIDDEN_PLAYER_T13_TERMS.test(w.shortDescription), false, `Weapon "${w.id}" leaks T13 term in shortDescription`);
        assert.equal(/\b(wall node|vortex bend|tunnel slag)\b/i.test(w.shortDescription), false, `Weapon "${w.id}" uses invented jargon`);
        assert.ok(allowedHardwareIncarna.has(w.internalBacking?.incarna), `Weapon "${w.id}" Incarna reflects physical material`);
        const annex = w.internalBacking?.annex;
        assert.ok(annex?.root && annex?.channel && annex?.tangle, `Weapon "${w.id}" carries Annex Root, Channel, and Tangle`);
        assert.ok(allowedAnnexTypes.has(annex.type), `Weapon "${w.id}" Annex type is Skill, Talent, or Power`);
        assert.ok(Array.isArray(w.internalBacking?.hitches) && w.internalBacking.hitches.length >= 2, `Weapon "${w.id}" carries Descendant Hitches`);
        if (annex.type === 'Skill') {
            assert.equal(annex.umbrals.length, 0, `Skill "${w.id}" has 0 Umbrals`);
            assert.equal(annex.nimbeds.length, 0, `Skill "${w.id}" has 0 Nimbeds`);
        } else if (annex.type === 'Talent') {
            assert.ok(annex.umbrals.length >= 1, `Talent "${w.id}" has >= 1 Umbral`);
        } else {
            assert.ok(annex.umbrals.length >= 2, `Power "${w.id}" has >= 2 Umbrals`);
        }
        if (w.id !== 'chroniton_cannon' && w.id !== 'chrono_slip_anchor') {
            assert.notEqual(annex.tangle, 'Inertia', `Non-chroniton "${w.id}" avoids Delay (Inertia) Tangle`);
            assert.equal(annex.umbrals.includes('Inertia'), false, `Non-chroniton "${w.id}" avoids Delay (Inertia) Umbral`);
        }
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

    for (const w of WORMHOLE_WEAPONS_CATALOG) {
        const comp = createWeaponDescendant(w.id);
        assert.ok(comp.annex.nimbedProgression.withinLimit, `Weapon "${w.id}" stays within Intrepid Nimbed cap`);
        assert.ok(comp.wealthSway >= 6 && comp.wealthSway <= 80, `Weapon "${w.id}" Wealth Sway (${comp.wealthSway}) stays affordable`);
        if (comp.incarna === 'Rook') {
            assert.equal(comp.passiveDefence, true, `Rook shield "${w.id}" enables passiveDefence`);
            assert.equal(comp.annex.hasPassiveRookNimbed, true, `Rook shield "${w.id}" grants automatic Passive Rook Nimbed`);
            assert.deepEqual(comp.annex.automaticNimbeds, ['Rook']);
        }
    }

    const railComp = createWeaponDescendant('rail_gun');
    assert.equal(railComp.weaponCatalogId, 'rail_gun');
    assert.equal(railComp.descendantType, 'ShipComponent');
    assert.equal(railComp.incarna, 'Trial');
    assert.equal(railComp.annex.type, 'Power');
    assert.equal(railComp.annex.root, 'Key');
    assert.equal(railComp.annex.channel, 'Zeal');
    assert.equal(railComp.annex.tangle, 'Fury');
    assert.equal(railComp.annex.attack, 'Jab');
    const railYonderGrant = railComp.annex.nimbedProgression.grants.find(g => g.facet === 'Yonder');
    assert.equal(railYonderGrant?.hasEdge, true, 'Rail gun unlocks Ranged Edge via 2x Yonder Nimbeds');
    assert.ok(createWeaponDescendant('rail_gun', { hitches: [] }).wealthSway > railComp.wealthSway, 'Hitches reduce Descendant cost');

    assert.equal(createWeaponDescendant('autocannon_bullets').annex.type, 'Skill');
    assert.equal(createWeaponDescendant('autocannon_bullets').annex.attack, 'Jab');
    assert.equal(createWeaponDescendant('laser_beam').annex.type, 'Talent');
    assert.equal(createWeaponDescendant('laser_beam').annex.root, 'Phoenix');
    assert.equal(createWeaponDescendant('laser_beam').annex.channel, 'Yonder');
    assert.equal(createWeaponDescendant('laser_beam').annex.attack, 'Fry');
    assert.equal(createWeaponDescendant('tractor_beam').annex.attack, 'Yank');
    assert.equal(createWeaponDescendant('repulsor_beam').annex.channel, 'Zeal');
    assert.equal(createWeaponDescendant('repulsor_beam').annex.attack, 'Kick');
    assert.equal(createWeaponDescendant('shearing_beam').annex.attack, 'Slash');
    assert.equal(createWeaponDescendant('shield_destabiliser').annex.attack, 'Quash');
    const poundingComp = createWeaponDescendant('pounding_shield');
    const poundingRookGrant = poundingComp.annex.nimbedProgression.grants.find(g => g.facet === 'Rook');
    assert.equal(poundingRookGrant?.hasEdge, true, 'Automatic Passive Rook Nimbed stacks with 1 Rook Nimbed to Defence Edge');
    const chronoComp = createWeaponDescendant('chroniton_cannon');
    assert.equal(chronoComp.incarna, 'Inertia');
    assert.equal(chronoComp.annex.root, 'Inertia');
    assert.equal(chronoComp.annex.channel, 'Quiet');
    assert.equal(chronoComp.annex.attack, 'Erode');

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

test('Silent Ordeal movement draws modulate wormhole speed with zero exposed cards and honor engine wounds', () => {
    const env = new WormholeEnvironment(
        { id: 'mov-a', x: 0, y: 0, z: 0 },
        { id: 'mov-b', x: 0, y: 0, z: 1600 },
        'Straight Line',
        { topology: 'helix', length: 1600 }
    );
    const ship = createBasicWormholeRacer({ id: 'silent-motion-ship', name: 'Motion Runner' });
    const flight = new WormholeFlightController(ship, env, { cardSeed: 42, cardCadenceSec: 0.1 });

    const seenCadence = [];
    for (let i = 0; i < 25; i++) {
        const tel = flight.step(0.05, { thrust: 0.9 });
        seenCadence.push(tel.driveCadenceFactor);
        assert.equal(/\b(card|cards|spades|diamonds|clubs|hearts|wildcard|pips|ordeal)\b/i.test(JSON.stringify(tel)), false, 'Telemetry exposes zero card jargon');
    }

    const minC = Math.min(...seenCadence);
    const maxC = Math.max(...seenCadence);
    assert.ok(minC >= 0.85 && maxC <= 1.25, `Cadence stays bounded (${minC}..${maxC})`);
    assert.ok(maxC > minC, `Silent movement cards vary cadence over time (${minC} < ${maxC})`);

    const internal = flight.getInternalOrdealState();
    assert.ok(internal.totalDraws >= 4, 'Draws occur silently under the hood');
    assert.ok(internal.totalPlays >= 3, 'Best movement cards are auto-played');

    // Canonical T13 Wounds degrade/disable the Drive Annex directly (Maim removes Proficiency slots; Crippling disables the Annex)
    const drive = ship.components.find(c => c.usage === 'vortex-drive');
    const healthyState = evaluateAnnexUnderWounds(drive.masterAnnex, []);
    const maimedState = evaluateAnnexUnderWounds(drive.masterAnnex, [{ level: 3, name: 'Maiming', freshness: 'Fresh', pips: 8 }]);
    assert.equal(maimedState.effectiveAnnex.nimbedFacets.length, 0, 'First Maiming Wound removes Nimbed slot');
    const doubleMaimedState = evaluateAnnexUnderWounds(drive.masterAnnex, [
        { level: 3, name: 'Maiming', freshness: 'Fresh', pips: 8 },
        { level: 3, name: 'Maiming', freshness: 'Fresh', pips: 9 }
    ]);
    assert.ok(doubleMaimedState.boon < healthyState.boon, 'Second Maiming Wound removes Umbral slot and lowers Drive Boon');

    drive.wounds.push({ level: 4, name: 'Crippling', freshness: 'Fresh', pips: 12 });
    const crippledState = evaluateAnnexUnderWounds(drive.masterAnnex, drive.wounds);
    assert.equal(crippledState.disabled, true, 'Crippling Wound disables the Drive Annex');
    assert.equal(crippledState.draw, 0);

    let damagedTel = null;
    for (let i = 0; i < 12; i++) {
        damagedTel = flight.step(0.05, { thrust: 0.9 });
    }
    const postInternal = flight.getInternalOrdealState();
    assert.equal(postInternal.lastMovementOrdeal.annexDisabled, true);
    assert.ok(damagedTel.driveCadenceFactor < 0.95, `Crippled Drive Annex naturally plays fewer Pips (${damagedTel.driveCadenceFactor})`);

    // Repairing / Stabilizing the Wound restores full Drive Annex Draw/Play automatically
    drive.wounds[0].freshness = 'Stabilized';
    const recoveredState = evaluateAnnexUnderWounds(drive.masterAnnex, drive.wounds);
    assert.equal(recoveredState.disabled, false);
    assert.equal(recoveredState.draw, healthyState.draw);
});

test('Hybrid Gunner Combat runs Shield Passive Soak then routes penetrating Wounds to targeted engines and interior panels without UI cards', () => {
    const env = new WormholeEnvironment(
        { id: 'cbt-a', x: 0, y: 0, z: 0 },
        { id: 'cbt-b', x: 0, y: 0, z: 1600 },
        'Straight Line',
        { topology: 'helix', length: 1600 }
    );
    const attacker = createBasicWormholeRacer({ id: 'atk-ship', name: 'Attacker' });
    attacker.components.push(createWeaponDescendant('rail_gun'));
    attacker.components.push(createWeaponDescendant('repulsor_beam'));
    const atkFlight = new WormholeFlightController(attacker, env, { startU: 0.25, cardSeed: 101 });
    const atkCrew = new CrewStationsController(atkFlight, { allowWeapons: true });

    const defender = createBasicWormholeRacer({ id: 'def-ship', name: 'Defender' });
    const defFlight = new WormholeFlightController(defender, env, { startU: 0.28, cardSeed: 202 });
    const defInterior = new ShipInteriorController(defender, { layoutVariant: 'large' });

    const defShield = defender.components.find(c => c.usage === 'shield');
    const defDrive = defender.components.find(c => c.usage === 'vortex-drive');
    const initialShieldHp = defShield.hp ?? defShield.maxHp ?? 100;
    const initialDriveHp = defDrive.hp ?? defDrive.maxHp ?? 100;

    // Gunner targets opponent engines with Rail Gun
    const fireRes = atkCrew.fireWeaponAtShip({
        weaponId: 'rail_gun',
        targetShip: defender,
        targetFlight: defFlight,
        targetInterior: defInterior,
        targetSystem: 'engine',
        rangeMeters: 90,
        stakes: 'High'
    });
    assert.equal(fireRes.fired, true);
    const atk = fireRes.shipAttack;
    assert.equal(atk.hit, true);
    assert.equal(atk.targetComponentUsage, 'vortex-drive');
    assert.ok(atk.shieldAbsorbedRatio > 0, 'Shields soak bulk of the incoming attack first');
    assert.ok(defShield.hp < initialShieldHp, 'Shield component takes Soak Wound HP loss');
    assert.ok((defShield.wounds?.length || 0) >= 1, 'Shield records canonical T13 Wound');
    assert.equal(atk.penetrated, true, 'Penetrating damage leaks past shields to targeted engines');
    assert.ok(defDrive.hp < initialDriveHp, 'Vortex drive takes leak-through Wound HP loss');
    assert.ok((defDrive.wounds?.length || 0) >= 1, 'Vortex drive records canonical T13 Wound');

    const drivePanel = defInterior.repairNodes.get(defDrive.instanceID || defDrive.id);
    assert.equal(Boolean(drivePanel?.damaged || drivePanel?.integrity < 1), true, 'Engineer interior panel reflects engine damage');

    // Public diegetic fields must never leak T13 or card-game terminology
    const publicCopy = { ...atk };
    delete publicCopy._internalOrdealTrace;
    assert.equal(/\b(card|cards|spades|diamonds|clubs|hearts|wildcard|pips|ordeal|facet|boon|incarna|sway|chi)\b/i.test(JSON.stringify(publicCopy)), false);

    // Hybrid routing also handles 3D hit regions ('fore' -> cockpit/sensors) and Push ('Kick') impulse
    const foreComp = selectTargetComponent(defender, { hitRegion: 'fore' });
    assert.ok(['cockpit', 'sensors'].includes(foreComp.usage));

    const speedBeforePush = defFlight.forwardSpeed;
    const pushRes = atkCrew.fireTurret({
        weaponId: 'repulsor_beam',
        targetShip: defender,
        targetFlight: defFlight,
        hitRegion: 'aft',
        rangeMeters: 50
    });
    assert.equal(pushRes.fired, true);
    assert.equal(pushRes.shipAttack.attackType, 'Kick');
    assert.ok(pushRes.shipAttack.displacementImpulse > 0);
    assert.ok(defFlight.forwardSpeed < speedBeforePush);

    // Unshielded follow-up guarantees SilentOrdealPool auto-maximizes high cards cleanly
    const bareTarget = createBasicWormholeRacer({ id: 'bare-ship', name: 'Bare' });
    bareTarget.components = bareTarget.components.filter(c => c.usage !== 'shield');
    const pool = new SilentOrdealPool({ seed: 77 });
    pool.hand = [
        { id: 'c2', name: '2 of Clubs', suit: 'Clubs', pips: 2 },
        { id: 'ca', name: 'Ace of Spades', suit: 'Spades', pips: 14 }
    ];
    const directRes = resolveShipWeaponAttack({
        attackerShip: attacker,
        attackerPool: pool,
        weaponComponent: attacker.components.find(c => c.weaponCatalogId === 'rail_gun'),
        targetShip: bareTarget,
        targetSystem: 'engine',
        rangeMeters: 30
    });
    assert.equal(directRes.hit, true);
    assert.equal(directRes.shieldAbsorbedRatio, 0);
    assert.ok(directRes._internalOrdealTrace.attackCards[0].pips >= 10, 'Auto-maximizer picks highest-pip Spades card first');
});
