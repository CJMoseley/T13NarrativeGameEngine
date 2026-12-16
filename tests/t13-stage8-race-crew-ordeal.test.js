import test from 'node:test';
import assert from 'node:assert/strict';
import { applyComponentWound } from '../src/t13ne/games/wormhole-racers/ShipComponentWounds.js';

import { ShipDesignerController } from '../src/t13ne/games/wormhole-racers/ShipDesignerController.js';
import { CrewStationsController } from '../src/t13ne/games/wormhole-racers/CrewStationsController.js';
import { RacingOrdealBridge } from '../src/t13ne/games/wormhole-racers/RacingOrdealBridge.js';
import { WormholeRaceScene } from '../src/t13ne/scenes/WormholeRaceScene.js';
import { WormholeFlightController } from '../src/t13ne/games/wormhole-racers/WormholeFlightController.js';
import { WormholeEnvironment } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import { createBasicWormholeRacer } from '../src/t13ne/procgen/ships/T13ShipBlueprint.js';
import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import T13SwayPurse from '../src/t13ne/modules/mechanics/T13SwayPurse.js';

test('8.2 ShipDesignerController manages Wealth Sway budget, corporate swaps, wiring conduits, and interior layout', () => {
    const tightWallet = new T13SwayPurse({ Wealth: 3 });
    const racer = createBasicWormholeRacer();
    const designer = new ShipDesignerController(racer, tightWallet);

    const catalog = designer.getCorporateCatalog();
    assert.ok(catalog.length >= 6);
    assert.ok(catalog.some(c => c.preferredMode === 'Phrygian'));

    // Cannot purchase expensive component without sufficient Wealth Sway
    const brokeAttempt = designer.installComponent('corp_obsidian_phrygian_drive');
    assert.equal(brokeAttempt.ok, false);
    assert.equal(brokeAttempt.error, 'INSUFFICIENT_WEALTH_SWAY');

    // Fund purse and swap vortex-drive cleanly (receiving 50% salvage credit on replaced component)
    tightWallet.add('Wealth', 100);
    const installed = designer.installComponent('corp_obsidian_phrygian_drive', { replaceUsage: 'vortex-drive' });
    assert.equal(installed.ok, true);
    assert.ok(installed.transaction.salvageCredit > 0);
    assert.ok(installed.component.wealthSway > 0);

    // Engineer reroutes conduit wiring -> shifts ship subharmonic factor
    const beforeWire = racer.wiringSubharmonicFactor;
    const wireRes = designer.routeWiringConduit(null, { lengthMeters: 16, bends: 5 });
    assert.equal(wireRes.ok, true);
    assert.notEqual(racer.wiringSubharmonicFactor, beforeWire);

    const interior = designer.getInteriorLayout();
    assert.equal(interior.length, 4);
    assert.ok(interior.some(r => r.roles.includes('gunner')));
    assert.ok(interior.some(r => r.roles.includes('marine_security')));

    const summary = designer.getDesignSummary();
    assert.equal(summary.raceReady, true);
    assert.equal(summary.crewRolesCount, 5);
});

test('8.2 CrewStationsController supports Pilot, Engineer, Navigator, Gunner (with vortex ripple), Marine/Security, AI assist & comms', () => {
    const racer = createBasicWormholeRacer();
    const env = new WormholeEnvironment(
        { id: 'c1', x: 0, y: 0, z: 0, musicalKey: { mode: 'Ionian', tuningHz: 440 } },
        { id: 'c2', x: 0, y: 0, z: 2000, musicalKey: { mode: 'Mixolydian', tuningHz: 432 } },
        'Straight Line'
    );
    const flight = new WormholeFlightController(racer, env);
    const crewCtrl = new CrewStationsController(flight);

    // Engineer live Mode & tuning adjustment + power allocation + component repair
    const newTuning = crewCtrl.engineerRetune({ delta: 1 });
    assert.ok(Array.isArray(newTuning) && newTuning.length === 2);
    const pwr = crewCtrl.setPowerAllocation({ drive: 0.6, shield: 0.3, weapons: 0.2, sensors: 0.1 });
    assert.ok(Math.abs((pwr.drive + pwr.shield + pwr.weapons + pwr.sensors) - 1) < 1e-2);

    applyComponentWound(racer.components[0], { level: 'Crippling', pips: 12, suit: 'Spades', freshness: 'Fresh' });
    const rep = crewCtrl.repairComponent(racer.components[0].instanceID);
    assert.equal(rep.repaired, true);
    assert.equal(rep.wounds[0].freshness, 'Stabilized');
    assert.ok(rep.operationalRatio > 0.45);

    // Navigator brief
    const nav = crewCtrl.getNavigationBrief();
    assert.ok(nav.currentMode && nav.upcomingMode && Number.isFinite(nav.modeOverlap));

    // Gunner turret fire damages realspace obstacle AND excites wormhole standing waves
    const gun = crewCtrl.fireTurret({ power: 1.5 });
    assert.equal(gun.fired, true);
    assert.equal(crewCtrl.weaponPulseCount, 1);

    // Marines / Security manual & AI boarding defense
    crewCtrl.triggerSecurityCrisis({ id: 'board-1', type: 'boarding-attempt', severity: 1 });
    assert.equal(crewCtrl.activeCrises.length, 1);
    crewCtrl.deploySecurityResponse('board-1', 1.2);
    assert.equal(crewCtrl.activeCrises.length, 0);
    assert.equal(crewCtrl.resolvedCrises.length, 1);

    // Puppeted avatar + VoiceFX comms callout
    const comms = crewCtrl.emitCommsCallout({ speakerRole: 'gunner', text: 'Debris cleared ahead!', species: 'insectoid', formation: 'Fury' });
    assert.ok(comms.voiceProfile && Number.isFinite(comms.voiceProfile.chorusDepth));
});

test('8.3 WormholeRaceScene runs Wormhole, Ground (planetCourse) & Hyperspace modes with AI opponents and T13Session Ordeal bridge', async () => {
    const session = new T13Session({ sessionId: 'stage8-race', seed: 'race-seed' });
    session.dispatch({
        id: 'reg-char',
        sessionId: 'stage8-race',
        actorId: 'referee',
        expectedRevision: 0,
        type: 'Character:Register',
        payload: { character: { id: 'pilot-1', name: 'Kael', facetweb: { Stats: {} } } }
    });

    const race = new WormholeRaceScene({
        raceId: 'league-final-1',
        raceMode: 'wormhole',
        topology: 'helix',
        opponentCount: 3,
        countdownSeconds: 0.4,
        length: 800,
        startSpeed: 300,
        session,
        actorId: 'referee',
        characterId: 'pilot-1',
        stakes: 'Medium'
    });

    let warmedCount = 0;
    await race.prewarmRoster(100, (n) => { warmedCount = n; });
    assert.equal(warmedCount, 100);

    const handoff = race.enterFromScene({
        fromScene: 'ShipShowcaseScene',
        cameraPosition: { x: 2, y: 6, z: -18 },
        cameraQuaternion: { x: 0, y: 0, z: 0, w: 1 }
    });
    assert.equal(handoff.fromScene, 'ShipShowcaseScene');
    assert.equal(race.phase, 'countdown');

    // Run through countdown & complete race
    let hud = null;
    for (let i = 0; i < 240 && race.phase !== 'finished'; i++) {
        hud = race.step(1 / 30, { thrust: 1.0, rollInput: 0.7 });
    }
    assert.equal(race.phase, 'finished');
    assert.equal(hud.activeShipsCount, 4); // player + 3 AI opponents inside tunnel
    assert.equal(hud.standings.length, 4);
    assert.ok(hud.tunnelRadius > race.wormholeEnv.baseRadius, 'multi-ship race expands tunnel width');

    // Bridge idempotency: repeating an already-recorded observation key never double-applies
    const bridge = race.ordealBridge;
    const beforeAuditLen = bridge.getAuditLog().length;
    const dup = bridge.recordObservation({ eventKey: 'stage:league-final-1:1', type: 'stage-completed', stageWealthReward: 999 });
    assert.equal(dup.duplicate, true);
    assert.equal(bridge.getAuditLog().length, beforeAuditLen);
    assert.equal(bridge.ordealResolved, true);
    assert.ok(bridge.getRewardsPurse().get('Wealth') > 0);

    // Bridge also applies Wound to session Character on severe wall-breach ejection once per key
    bridge.recordObservation({ eventKey: 'breach-once', type: 'wall-breach-ejection' });
    bridge.recordObservation({ eventKey: 'breach-once', type: 'wall-breach-ejection' });
    const proj = session.getProjection({ role: 'referee' });
    assert.equal(proj.characters['pilot-1'].wounds.length, 1);

    // Ground Mode (planetCourse.js) & Hyperspace Mode both construct & step cleanly
    const groundRace = new WormholeRaceScene({ raceMode: 'ground', countdownSeconds: 0, opponentCount: 1, length: 600 });
    groundRace.enterFromScene({ fromScene: 'PlanetaryOrbitScene' });
    const gHud = groundRace.step(1 / 60, { thrust: 0.8 });
    assert.equal(gHud.raceMode, 'ground');
    assert.ok(gHud.groundSection && gHud.groundSection.lanes.length >= 1);

    const hyperRace = new WormholeRaceScene({ raceMode: 'hyperspace', countdownSeconds: 0, opponentCount: 1, length: 600 });
    hyperRace.enterFromScene({ fromScene: 'LocalSpaceScene' });
    const hHud = hyperRace.step(1 / 60, { thrust: 0.8, rollInput: 0.5 });
    assert.equal(hHud.raceMode, 'hyperspace');
    assert.ok(hHud.hyperspaceSurface === 'lower-floor' || hHud.hyperspaceSurface === 'upper-inverted-floor');
});
