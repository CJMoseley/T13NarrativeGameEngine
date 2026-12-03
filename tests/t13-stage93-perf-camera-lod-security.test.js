import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';

import {
    FPS_THRESHOLDS,
    PERFORMANCE_TIERS,
    EnginePerformanceGovernor
} from '../src/t13ne/core/PerformanceMonitor.js';
import { UnifiedLODManager } from '../src/t13ne/procgen/lod/UnifiedLODManager.js';
import { buildLOD } from '../src/t13ne/procgen/lod/LODPolicy.js';
import { UnifiedCameraController } from '../src/t13ne/core/UnifiedCameraController.js';
import { CommsWindowController } from '../src/t13ne/core/CommsWindowController.js';
import { GameSettingsStore } from '../src/t13ne/core/GameSettingsStore.js';
import { SaveGameManager } from '../src/t13ne/core/SaveGameManager.js';
import { PauseMenu } from '../src/t13ne/core/ui/components/PauseMenu.js';
import { SettingsMenu } from '../src/t13ne/core/ui/components/settingsMenu.js';
import { runSecurityPrivacyAudit } from '../src/t13ne/core/SecurityPrivacyAuditor.js';
import { PlanetaryRenderer } from '../src/t13ne/rendering/PlanetaryRenderer.js';
import { WormholeEnvironment } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import { WormholeRaceScene } from '../src/t13ne/scenes/WormholeRaceScene.js';
import { DialogueScene } from '../src/t13ne/scenes/DialogueScene.js';
import { CampaignLoopController } from '../src/t13ne/games/wormhole-racers/CampaignLoopController.js';
import { MultiplayerCrewRaceSync } from '../src/t13ne/games/wormhole-racers/MultiplayerCrewRaceSync.js';
import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import { PhysXProvider } from '../src/t13ne/core/physics/PhysXProvider.js';
import { sharedAvatarCache } from '../src/t13ne/procgen/avatar/AvatarCache.js';
import { processSamplesOffline, resolveVoiceFXConfig } from '../src/t13ne/modules/audio/VoiceFXChain.js';

const require = createRequire(import.meta.url);

test('EnginePerformanceGovernor enforces 60/30/15 FPS tiers while always protecting wormhole, rival ships, and base flight', () => {
    assert.deepEqual(FPS_THRESHOLDS, {
        TARGET_FPS: 60,
        BASE_OPS_LIMIT_FPS: 30,
        SURVIVAL_FLOOR_FPS: 15
    });

    const gov = new EnginePerformanceGovernor();

    const nom = gov.evaluateForFps(60);
    assert.equal(nom.tier, PERFORMANCE_TIERS.NOMINAL);
    assert.equal(nom.autoRepairEnabled, true);
    assert.equal(nom.autoTunerEnabled, true);
    assert.equal(nom.sensorsScale, 1.0);
    assert.equal(nom.commsRenderMode, 'live_3d');

    const deg = gov.evaluateForFps(42);
    assert.equal(deg.tier, PERFORMANCE_TIERS.DEGRADED);
    assert.ok(deg.sensorsScale > 0 && deg.sensorsScale < 1);
    assert.ok(deg.autoRepairScale > 0 && deg.autoRepairScale < 1);
    assert.equal(deg.commsRenderMode, 'throttled_portrait');
    assert.ok(deg.commsGlitchLevel > 0);

    // Hard 30 FPS limit: below 30 FPS non-base systems shut down cleanly
    const baseOnly = gov.evaluateForFps(24);
    assert.equal(baseOnly.tier, PERFORMANCE_TIERS.BASE_OPS_ONLY);
    assert.equal(baseOnly.autoRepairEnabled, false);
    assert.equal(baseOnly.autoTunerEnabled, false);
    assert.equal(baseOnly.sensorsScale, 0);
    assert.equal(baseOnly.sensorsDegradedToBase, true);
    assert.equal(baseOnly.commsAnimFps, 0);
    assert.equal(baseOnly.commsRenderMode, 'waveform_static');

    // < 15 FPS emergency survival keeps core invariants alive
    const surv = gov.evaluateForFps(12);
    assert.equal(surv.tier, PERFORMANCE_TIERS.EMERGENCY_SURVIVAL);
    assert.equal(surv.autoRepairEnabled, false);
    assert.equal(surv.autoTunerEnabled, false);
    assert.equal(surv.normalRecomputeStride, 2);
    assert.equal(surv.wormholeIntegrityProtected, true);
    assert.equal(surv.rivalShipsAlwaysVisible, true);
    assert.equal(surv.baseFlightControlsActive, true);

    // Ring buffer frame recording shifts down cleanly under slow frames
    for (let i = 0; i < 30; i++) gov.recordFrame(42, i * 42); // ~23.8 FPS
    const tel = gov.getTelemetry();
    assert.equal(tel.tier, PERFORMANCE_TIERS.BASE_OPS_ONLY);
    const safeStep = gov.computeSafeStep(0.25, 1 / 60);
    assert.ok(safeStep.stepDt <= 1 / 15 + 1e-6);
    assert.ok(safeStep.subSteps <= baseOnly.maxPhysicsSubSteps);
});

test('WormholeEnvironment zero-alloc radius & geometry optimization preserves wall integrity', () => {
    const env = new WormholeEnvironment(
        { id: 'opt-a', name: 'OptA', x: 0, y: 0, z: 0 },
        { id: 'opt-b', name: 'OptB', x: 0, y: 0, z: 1800 },
        'Straight Line',
        { topology: 'helix', length: 1200, seed: 4242 }
    );
    env.registerShip('ship-opt-1', {
        u: 0.35,
        theta: 0.7,
        wallContactPressure: 0.4,
        componentFrequencies: [{ frequency: 330, amplitude: 0.8, harmonicOrder: 2 }]
    });

    const rad = 16;
    const { cosTable, sinTable, thetaTable } = env._getRadialTrigTables(rad);
    assert.equal(cosTable.length, rad + 1);

    for (let j = 0; j <= 8; j++) {
        const u = j / 8;
        for (let i = 0; i <= rad; i++) {
            const expected = env.sampleWallDisplacement(u, thetaTable[i], env.globalTime).totalRadius;
            const fastVal = env.sampleWallDisplacementRadius(u, thetaTable[i], env.globalTime, cosTable[i], sinTable[i]);
            assert.ok(Math.abs(expected - fastVal) < 1e-6, `radius mismatch at u=${u}, i=${i}`);
        }
    }

    const geom = env.buildTunnelGeometry({ axialSegments: 32, radialSegments: 16 });
    assert.equal(geom.userData.uvInitialized, true);

    const posAttr = geom.getAttribute('position');
    const beforeSnapshot = new Float32Array(posAttr.array);
    env.updateShipState('ship-opt-1', { u: 0.5, theta: 0.2, wallContactPressure: 0.9, componentFrequencies: [{ frequency: 330, amplitude: 1.2, harmonicOrder: 2 }] });
    env.updateTunnelGeometry(geom, 0.25, { normalRecomputeStride: 2 });
    const changedVertices = beforeSnapshot.some((v, idx) => Math.abs(v - posAttr.array[idx]) > 1e-5);
    assert.equal(changedVertices, true, 'vertex positions still update every tick even at stride 2');
});

test('UnifiedLODManager protects wormhole & ships and PlanetaryRenderer skips ambient loops under <30 FPS', () => {
    const gov = new EnginePerformanceGovernor();
    const lodMgr = new UnifiedLODManager();
    const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 5000);
    camera.position.set(0, 0, 0);

    const wormhole = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
    wormhole.position.set(0, 0, 1200);

    const rivalLod = buildLOD(
        (spec) => new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial()),
        { size: 4, name: 'rival-lod' }
    );
    rivalLod.position.set(0, 0, 500);

    const flora = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    flora.position.set(0, 0, 450);

    lodMgr.register(wormhole, { id: 'wh-1', category: 'wormhole' });
    lodMgr.register(rivalLod, { id: 'rival-1', category: 'ship' });
    lodMgr.register(flora, { id: 'flora-1', category: 'flora', maxCullDistance: 300 });

    const statsLow = lodMgr.update(camera, gov.evaluateForFps(20));
    assert.equal(wormhole.visible, true, 'wormhole never hidden');
    assert.equal(rivalLod.visible, true, 'competing ship never hidden');
    assert.equal(rivalLod.userData.visibilityBeacon.visible, true, 'far beacon activates for ship visibility');
    assert.equal(flora.visible, false, 'non-essential distant flora culled under <30 FPS');
    assert.equal(statsLow.wormholeProtectedCount, 1);
    assert.equal(statsLow.visibleShips, 1);

    // PlanetaryRenderer ambient loop skip when ambientSceneryAnimations === false
    const renderer = new PlanetaryRenderer(new THREE.Scene());
    const mapTex = { offset: { x: 0, y: 0 } };
    renderer.animatedLiquids.push({ map: mapTex, speed: 0.5 });
    renderer.update(0.5, { budget: gov.evaluateForFps(22) });
    assert.equal(mapTex.offset.x, 0, 'ambient liquid scroll skipped under 30 FPS');
    renderer.update(0.5, { budget: gov.evaluateForFps(60) });
    assert.ok(mapTex.offset.x > 0, 'ambient liquid scroll runs at 60 FPS');
});

test('UnifiedCameraController keeps 1st/3rd person choice & identical controls across interior/flight, and CommsWindowController glitches under slow wormhole frames', async () => {
    const camCtrl = new UnifiedCameraController({ perspective: 'first_person', context: 'interior' });
    const raw = { forward: 1, strafe: 0.6, vertical: 0.2, primaryAction: true, secondaryAction: true, retuneDelta: 1 };

    const interior1st = camCtrl.normalizeControls(raw);
    assert.equal(interior1st.perspective, 'first_person');
    assert.equal(interior1st.context, 'interior');
    assert.equal(interior1st.moveForward, 1);
    assert.equal(interior1st.interact, true);

    // Switching context to flight keeps first_person active!
    camCtrl.setContext('flight');
    assert.equal(camCtrl.perspective, 'first_person');
    const flight1st = camCtrl.normalizeControls(raw);
    assert.equal(flight1st.thrust, 1);
    assert.equal(flight1st.rollInput, 0.6);
    assert.equal(flight1st.compressShield, true);

    camCtrl.setPerspective('third_person');
    const flight3rd = camCtrl.normalizeControls(raw);
    assert.equal(flight3rd.thrust, flight1st.thrust);
    assert.equal(flight3rd.rollInput, flight1st.rollInput);
    assert.equal(flight3rd.compressShield, flight1st.compressShield);

    // WormholeRaceScene integration with low-FPS CrewStationsController shedding + CommsWindow
    const raceScene = new WormholeRaceScene({
        raceId: 'stage93-race-test',
        raceMode: 'wormhole',
        countdownSeconds: 0,
        opponentCount: 1,
        perspective: 'first_person'
    });
    raceScene.enterFromScene({ fromScene: 'Stage93Test' });
    raceScene.setPerformanceMode(22);
    const snap = raceScene.step(1 / 30, { forward: 1.0, strafe: 0.4, primaryAction: true });
    assert.equal(snap.perspective, 'first_person');
    assert.equal(snap.performanceTier, PERFORMANCE_TIERS.BASE_OPS_ONLY);
    assert.equal(snap.subsystemStatus.autoRepair.enabled, false);
    assert.equal(snap.subsystemStatus.autoTuner.enabled, false);
    assert.equal(snap.subsystemStatus.baseFlight.active, true);
    assert.equal(snap.commsWindow.renderMode, 'waveform_static');

    // Station DialogueScene + CampaignLoopController diegetic comms windows
    const dlg = new DialogueScene(null, {
        station: { name: 'Vela Anchor', locationStory: { origin: { summary: 'Built near a shear node.' } } },
        npc: { id: 'npc-1', name: 'Harbor Master', role: 'dockmaster', greeting: 'Docking clamps ready.' }
    });
    const dlgWin = dlg.createCommsWindowState(new EnginePerformanceGovernor().evaluateForFps(20), 0.85);
    assert.equal(dlgWin.isOpen, true);
    assert.equal(dlgWin.glitchActive, true);
    assert.equal(dlgWin.effectiveAnimFps, 0);

    const camp = new CampaignLoopController();
    await camp.initializeCampaign({ seed: 'stage93-comms-seed', systemCount: 2 });
    camp.dockAtStation();
    const campComms = camp.openCommsWindow(0, { governor: new EnginePerformanceGovernor().evaluateForFps(12), wormholeInstability: 0.9 });
    assert.equal(campComms.ok, true);
    assert.equal(campComms.windowState.renderMode, 'text_burst_only');
});

test('GameSettingsStore, SaveGameManager, Campaign restore, and headless Pause/Settings menus round-trip cleanly', async () => {
    const settingsStore = new GameSettingsStore();
    settingsStore.updateSettings({
        camera: { perspective: 'first_person', baseFov: 80, invertY: true },
        performance: { targetFps: 30, maxPixelRatio: 1.25 },
        audio: { voipAccessibilityBypass: true }
    });

    const camp = new CampaignLoopController();
    await camp.initializeCampaign({ seed: 'save-roundtrip-seed', startingWealth: 95, systemCount: 3 });
    await camp.selectSystem(1);
    camp.dockAtStation();
    const savedSystemName = camp.currentSystem.name;
    const savedStationId = camp.dockedStation.id;

    const saveMgr = new SaveGameManager();
    const saveOut = saveMgr.saveGame('slot-1', {
        campaign: camp,
        settingsStore,
        cameraController: new UnifiedCameraController({ perspective: 'first_person', context: 'flight' })
    });
    assert.equal(saveOut.ok, true);
    assert.equal(saveMgr.listSlots().length, 1);

    // Mutate state, then reload from SaveGameManager
    await camp.initializeCampaign({ seed: 'other-seed', startingWealth: 12, systemCount: 2 });
    settingsStore.resetDefaults();
    const restoreCam = new UnifiedCameraController({ perspective: 'third_person', context: 'interior' });
    const loadOut = await saveMgr.loadGame('slot-1', {
        campaign: camp,
        settingsStore,
        cameraController: restoreCam
    });
    assert.equal(loadOut.ok, true);
    assert.equal(camp.seed, 'save-roundtrip-seed');
    assert.equal(camp.currentSystem.name, savedSystemName);
    assert.equal(camp.dockedStation.id, savedStationId);
    assert.equal(settingsStore.getSettings().camera.perspective, 'first_person');
    assert.equal(settingsStore.getSettings().camera.baseFov, 80);
    assert.equal(restoreCam.perspective, 'first_person');

    // Headless PauseMenu -> SettingsMenu return-to-pause workflow + save/perspective toggle
    let shownMenu = null;
    const fakeUiManager = {
        viewManager: {
            isPaused: true,
            activeCampaign: camp,
            settingsStore,
            saveGameManager: saveMgr,
            cameraController: restoreCam,
            sceneManager: { unloadScene() {} }
        },
        showPauseMenu() { shownMenu = 'pause'; },
        hidePauseMenu() { shownMenu = 'none'; },
        showMainMenu() { shownMenu = 'main'; },
        showSettingsMenu(opts) {
            shownMenu = `settings:${opts?.returnTo}`;
            settingsMenu.show(opts);
        },
        showControls() {}
    };
    const pauseMenu = new PauseMenu(fakeUiManager);
    const settingsMenu = new SettingsMenu(fakeUiManager);
    const quickSaveRes = pauseMenu.quickSave();
    assert.equal(quickSaveRes.ok, true);
    pauseMenu.togglePerspective();
    assert.equal(restoreCam.perspective, 'third_person');
    pauseMenu.openSettings();
    assert.equal(shownMenu, 'settings:pause');
    settingsMenu.close();
    assert.equal(shownMenu, 'pause');
});

test('SecurityPrivacyAuditor and 60-frame PhysX + Wormhole + 100-avatar + VoiceFX profiling pass Stage 9.3 release gates', async () => {
    const permissionService = require('../server/PermissionService.js');
    const p2pSource = await readFile(path.join(process.cwd(), 'src/t13ne/core/P2PNetworkManager.js'), 'utf8');
    const moduleSource = p2pSource
        .replace(/import \{ EventBus \} from [^;]+;/, 'const EventBus = { emit() {} };')
        .replace(/import \{ Peer \} from [^;]+;/, 'const Peer = class {};');
    const { P2PNetworkManager } = await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString('base64')}`);

    const p2pManager = new P2PNetworkManager();
    const session = new T13Session({ sessionId: 'audit-sess', seed: 'audit-seed' });
    const raceScene = new WormholeRaceScene({
        raceId: 'stage93-profile-race',
        countdownSeconds: 0,
        opponentCount: 2,
        length: 1200
    });
    raceScene.enterFromScene({ fromScene: 'Audit' });
    const sync = new MultiplayerCrewRaceSync({ raceScene, localPeerId: 'host', isHost: true });

    const audit = runSecurityPrivacyAudit({
        session,
        p2pManager,
        multiplayerSync: sync,
        permissionService,
        clientMode: 'player'
    });
    assert.equal(audit.passed, true, `Security findings: ${JSON.stringify(audit.findings)}`);
    assert.equal(audit.criticalCount, 0);
    assert.equal(audit.checksCount, 5);

    // Real 60-frame profiling benchmark
    const physx = new PhysXProvider();
    await physx.init({ headless: true });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 2));
    body.position.set(0, 2, 0);
    physx.addBox(body, 1.0);
    const t0 = performance.now();
    for (let i = 0; i < 60; i++) {
        const ft0 = performance.now();
        physx.update(1 / 60);
        raceScene.step(1 / 60, { forward: 1.0, strafe: Math.sin(i * 0.1) * 0.3 });
        raceScene.recordFrameTime(Math.max(0.2, performance.now() - ft0));
    }
    const simTotalMs = performance.now() - t0;
    physx.removeActor(body);
    physx.dispose();
    assert.ok(simTotalMs < 5000, `60 frames took unexpectedly long: ${simTotalMs.toFixed(1)} ms`);

    const roster = Array.from({ length: 100 }, (_, i) => ({
        name: `prof-avatar-${i}`,
        species: i % 2 === 0 ? { name: 'Human', bodyPlan: 'Humanoid' } : { name: 'Avian', bodyPlan: 'Avian' }
    }));
    const prewarm = await sharedAvatarCache.prewarmRoster(roster);
    assert.equal(prewarm.total, 100);

    const audioIn = new Float32Array(1024).fill(0.2);
    const audioOut = processSamplesOffline(audioIn, 44100, resolveVoiceFXConfig({ species: 'draco', incarna: 'Phoenix' }));
    assert.equal(audioOut.length, audioIn.length);
});
