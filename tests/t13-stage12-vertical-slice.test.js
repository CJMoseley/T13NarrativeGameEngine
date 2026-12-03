import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ViewportRegionManager } from '../src/t13ne/rendering/ViewportRegionManager.js';
import { RenderStyleManager, RENDER_SHADER_MODE_IDS } from '../src/t13ne/rendering/RenderStyleManager.js';
import { createWormholeShaderMaterial } from '../src/t13ne/rendering/WormholeShader.js';
import { GameSettingsStore } from '../src/t13ne/core/GameSettingsStore.js';
import { UnifiedCameraController } from '../src/t13ne/core/UnifiedCameraController.js';
import { DEFAULT_CONTROL_ACTIONS } from '../src/t13ne/core/Controls.js';
import { Scene } from '../src/t13ne/core/Scene.js';
import { ShipInteriorController } from '../src/t13ne/games/wormhole-racers/ShipInteriorController.js';
import { MultiplayerCrewRaceSync, SYNC_PACKET_TYPES } from '../src/t13ne/games/wormhole-racers/MultiplayerCrewRaceSync.js';
import { WormholeRaceScene } from '../src/t13ne/scenes/WormholeRaceScene.js';
import { WormholeEnvironment } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import { WormholeFlightController } from '../src/t13ne/games/wormhole-racers/WormholeFlightController.js';
import { createBasicWormholeRacer } from '../src/t13ne/procgen/ships/T13ShipBlueprint.js';
import { ALL_MODE_TONICS, ALL_MODE_NAMES } from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeSong.js';
import { modeNotes } from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeMode.js';
import { buildWormholeCourse } from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeCourse.js';
import { resolveSpeciesFovProfile } from '../src/t13ne/games/wormhole-racers/WormholeSpeciesAdapter.js';
import {
    PlayerCharacterGenerator,
    HUMANOID_SKIN_TONES,
    getHomePlanetShortlist
} from '../src/t13ne/games/wormhole-racers/PlayerCharacterGenerator.js';
import { WormholeRacersTitleApp } from '../games/wormhole-racers/main.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const engineRoot = path.resolve(__dirname, '..');

describe('Stage 12: Playable Multi-Role 3D Vertical Slice', () => {
    it('12.2 scales internal WebGL canvas resolution, steps DRS cleanly, and computes sub-region viewports', () => {
        const vpm = new ViewportRegionManager({ renderScale: 0.5, upscaleFilter: 'pixelated', dynamicResolution: true });
        const mockDom = { style: {} };
        let recordedSize = null;
        const mockRenderer = {
            domElement: mockDom,
            setSize(w, h, updateStyle) {
                recordedSize = { w, h, updateStyle };
            }
        };

        const nominal = vpm.applyToRenderer(mockRenderer, 1280, 720, { performanceGovernor: { tier: 'nominal' } });
        assert.equal(nominal.width, 640);
        assert.equal(nominal.height, 360);
        assert.equal(recordedSize.updateStyle, false);
        assert.equal(mockDom.style.imageRendering, 'pixelated');
        assert.equal(mockDom.style.width, '100%');

        const drsSize = vpm.computeInternalSize(1280, 720, { performanceGovernor: { tier: 'survival' } });
        assert.ok(drsSize.width < nominal.width, 'DRS should shrink internal buffer when survival FPS tier triggers');

        vpm.registerRegion('wall-monitor', { x: 0.66, y: 0.62, width: 0.31, height: 0.31, scale: 0.5 });
        const rect = vpm.getRegionPixelRect('wall-monitor', 640, 360);
        assert.ok(rect.width > 0 && rect.height > 0);
        assert.ok(rect.virtualSampleWidth < rect.width);

        // Composite rendering calls setScissorTest and setViewport without throwing
        const calls = [];
        const compositeRenderer = {
            setScissorTest(v) { calls.push(['scissorTest', v]); },
            setViewport(x, y, w, h) { calls.push(['viewport', x, y, w, h]); },
            setScissor(x, y, w, h) { calls.push(['scissor', x, y, w, h]); },
            clearDepth() { calls.push(['clearDepth']); },
            render(sc, cam) { calls.push(['render', sc.id, cam.aspect]); }
        };
        vpm.registerRegion('wall-monitor', {
            x: 0.66,
            y: 0.62,
            width: 0.31,
            height: 0.31,
            scene: { id: 'tunnel' },
            camera: { aspect: 1, updateProjectionMatrix() {} }
        });
        vpm.renderComposite(compositeRenderer, { id: 'interior' }, { aspect: 1, updateProjectionMatrix() {} }, { renderW: 640, renderH: 360 });
        assert.equal(calls.filter(c => c[0] === 'render').length, 2);
        assert.deepEqual(calls[calls.length - 1], ['viewport', 0, 0, 640, 360]);
    });

    it('12.3 supports all 5 selectable shader modes while preserving audio-only harmonic cues', () => {
        const rsm = new RenderStyleManager();
        assert.deepEqual(RENDER_SHADER_MODE_IDS, ['cel_cartoon', 'synthwave_glow', 'reflective_scifi', 'flat_retro', 'wireframe_sim']);

        const mat = createWormholeShaderMaterial();
        rsm.applyToWormholeMaterial(mat);
        assert.equal(mat.uniforms.u_audioOnlyHarmonics.value, 1.0);

        const sw = rsm.setMode('synthwave_glow');
        assert.equal(sw.ok, true);
        rsm.applyToWormholeMaterial(mat);
        assert.equal(mat.uniforms.u_shaderMode.value, 1);

        rsm.setMode('wireframe_sim');
        rsm.applyToWormholeMaterial(mat);
        assert.equal(mat.uniforms.u_shaderMode.value, 4);
        assert.equal(mat.wireframe, true);

        const store = new GameSettingsStore();
        const saved = store.updateSettings({
            graphics: { shaderMode: 'flat_retro', renderScale: 0.67, upscaleFilter: 'pixelated' }
        }, { persist: false });
        assert.equal(saved.graphics.shaderMode, 'flat_retro');
        assert.equal(saved.graphics.renderScale, 0.67);
    });

    it('12.4 walkable 3D ship interior provides Engine Room console, Vortex dampening, piped gravity plating, Mag gear, repairs & 1st-person body visibility', () => {
        assert.equal(DEFAULT_CONTROL_ACTIONS.SCOOP_TOGGLE.primary, 'KeyQ');
        assert.equal(DEFAULT_CONTROL_ACTIONS.TOGGLE_MAG_BOOTS.primary, 'KeyM');

        const compactShip = createBasicWormholeRacer({ id: 'sparrow-compact' });
        const compactInterior = new ShipInteriorController(compactShip, { requiresPipedGravity: false });
        const engCompact = compactInterior.spawnCrewInRole('eng-1', 'engineer');
        assert.equal(engCompact.currentRoomId, 'interior_engineering');
        assert.equal(engCompact.seatedConsoleId, 'engine_tuning_console');
        assert.equal(compactInterior.shouldRenderExteriorTunnel('eng-1'), false);
        assert.equal(compactInterior.shouldShowWallMonitor('eng-1'), true);

        // Compact ship: inertial dampening is an ambient byproduct of the active Vortex Generator
        const activeDamp = compactInterior.evaluateRoomDampening('interior_helm', { vortexActive: true, vortexHarmony: 1.0 });
        assert.equal(activeDamp.lowGravityHazard, false);
        const offlineDamp = compactInterior.evaluateRoomDampening('interior_helm', { vortexActive: false, vortexHarmony: 0 });
        assert.equal(offlineDamp.lowGravityHazard, true);

        // Larger ship: artificial gravity plating outside engineering must be piped/wired by the Engineer
        const largeInterior = new ShipInteriorController(compactShip, { requiresPipedGravity: true });
        largeInterior.spawnCrewInRole('eng-big', 'engineer');
        const unpipedHelm = largeInterior.evaluateRoomDampening('interior_helm', { vortexActive: true, vortexHarmony: 1.0 });
        assert.equal(unpipedHelm.piped, false);
        assert.equal(unpipedHelm.lowGravityHazard, true);

        const piped = largeInterior.pipeGravityConduit('eng-big', 'interior_helm');
        assert.equal(piped.ok, true);
        assert.equal(largeInterior.evaluateRoomDampening('interior_helm', { vortexActive: true, vortexHarmony: 1.0 }).lowGravityHazard, false);

        // Damage Helm console mid-race -> Pilot efficiency drops -> Engineer leaves Engine Room console, engages Mag gear, walks to Helm, repairs it
        largeInterior.damageConsoleOrComponent('pilot_console', 0.65, 'harmonic_overload');
        assert.ok(largeInterior.getStationEfficiency('pilot') < 0.75);
        largeInterior.leaveSeat('eng-big');
        largeInterior.moveCrewToRoom('eng-big', 'interior_cargo'); // unpiped low-G bay
        const driftStep = largeInterior.moveCrew('eng-big', { forward: 1 }, 0.05, { vortexActive: true, vortexHarmony: 1.0, time: 1.2 });
        assert.equal(driftStep.hasFooting, false);
        assert.ok(driftStep.driftMagnitude > 0);

        largeInterior.toggleMagGear('eng-big', true);
        const magStep = largeInterior.moveCrew('eng-big', { forward: 1 }, 0.05, { vortexActive: true, vortexHarmony: 1.0, time: 1.2 });
        assert.equal(magStep.hasFooting, true);
        assert.equal(magStep.driftMagnitude, 0);

        largeInterior.moveCrewToRoom('eng-big', 'interior_helm');
        const rep = largeInterior.interactNearest('eng-big', { repairAmount: 0.6 });
        assert.equal(rep.ok, true);
        assert.equal(rep.action, 'repair');
        assert.equal(rep.repaired, true);
        assert.ok(largeInterior.getStationEfficiency('pilot') > 0.9);

        // First-person full body visibility (head hidden in 1st-person; torso, hands, feet visible when looking down)
        largeInterior.setCrewLook('eng-big', { pitch: -1.1 });
        const body1p = largeInterior.getFirstPersonBodyState('eng-big', 'first_person');
        assert.equal(body1p.headHiddenInFirstPerson, true);
        assert.equal(body1p.torsoVisible, true);
        assert.equal(body1p.handsVisible, true);
        assert.equal(body1p.feetVisible, true);
        assert.equal(body1p.lookingDownAtFeet, true);
        assert.equal(body1p.magBootsGlow, true);
        assert.equal(body1p.magGlovesGlow, true);

        const body3p = largeInterior.getFirstPersonBodyState('eng-big', 'third_person');
        assert.equal(body3p.headHiddenInFirstPerson, false);
    });

    it('species-linked FOV + % adjustment and post-New-Game PlayerCharacterGenerator work end-to-end', () => {
        const humanOptics = resolveSpeciesFovProfile('SPECIES_HUMANS');
        const insectOptics = resolveSpeciesFovProfile('SPECIES_INSECTOID');
        const arachnidOptics = resolveSpeciesFovProfile('SPECIES_ARACHNOID');
        assert.ok(arachnidOptics.defaultFov > insectOptics.defaultFov && insectOptics.defaultFov > humanOptics.defaultFov);

        const cam = new UnifiedCameraController({ perspective: 'first_person', context: 'interior' });
        cam.setSpeciesFovProfile(arachnidOptics);
        assert.equal(cam.getEffectiveBaseFov(), arachnidOptics.defaultFov);
        cam.setFovPercent(110);
        assert.ok(cam.getEffectiveBaseFov() > arachnidOptics.defaultFov);

        const gen = new PlayerCharacterGenerator({ galaxySeed: 'wormhole-galaxy' });
        const opts = gen.getOptions();
        assert.equal(opts.defaultSpeciesId, 'SPECIES_HUMANS');
        assert.ok(HUMANOID_SKIN_TONES.some(t => t.id === 'verdant_green'));
        assert.ok(HUMANOID_SKIN_TONES.some(t => t.id === 'cerulean_blue'));
        assert.ok(HUMANOID_SKIN_TONES.some(t => t.id === 'solar_orange'));
        assert.equal(getHomePlanetShortlist('wormhole-galaxy').length, 6);

        const profile = gen.createCharacterProfile({
            callsign: 'Zara Kestrel',
            speciesId: 'SPECIES_ARACHNOID',
            skinToneId: 'cerulean_blue',
            startingRoleId: 'engineer'
        });
        assert.equal(profile.fovProfile.defaultFov, 124);
        assert.equal(profile.bodyPlan, 'spider');
    });

    it('12.1 & 12.5 WormholeRaceScene extends T13 Scene, supports non-Pilot roles, and emits slim P2P telemetry for windowless rooms', async () => {
        const scene = new WormholeRaceScene({
            localRoleId: 'engineer',
            playerSpeciesId: 'SPECIES_INSECTOID',
            countdownSeconds: 0,
            opponentCount: 1
        });
        assert.ok(scene instanceof Scene);
        await scene.prepare();
        assert.equal(scene.isPrepared, true);

        const snap = scene.step(1 / 60, { thrust: 0.7 });
        assert.equal(snap.localRoleId, 'engineer');
        assert.equal(snap.playerSpeciesId, 'SPECIES_INSECTOID');
        assert.equal(snap.effectiveFov, 112);
        assert.equal(snap.renderExteriorTunnel, false);
        assert.equal(snap.wallMonitorActive, true);
        assert.equal(snap.firstPersonBody.bodyPlan, 'insectoid');
        assert.ok(snap.firstPersonBody.extraLimbCount >= 4);

        const sync = new MultiplayerCrewRaceSync({ raceScene: scene, crewController: scene.playerCrew, ship: scene.playerShip });
        sync.joinCrew({ peerId: 'peer-eng', displayName: 'Vex', roleId: 'engineer' });
        sync.joinCrew({ peerId: 'peer-gun', displayName: 'Kael', roleId: 'gunner' });
        const pkt = sync.broadcastInteriorState('peer-eng', { roomId: 'interior_engineering', magBootsEnabled: true });
        assert.equal(pkt.type, SYNC_PACKET_TYPES.CREW_INTERIOR_STATE);
        assert.equal(pkt.payload.roomId, 'interior_engineering');

        const engTel = sync.buildPeerTelemetrySnapshot('peer-eng');
        const gunTel = sync.buildPeerTelemetrySnapshot('peer-gun');
        assert.equal(engTel.telemetryTier, 'interior_slim');
        assert.equal(engTel.omittedExteriorTunnel, true);
        assert.equal(gunTel.telemetryTier, 'exterior_full');
        assert.equal(gunTel.omittedExteriorTunnel, false);
    });

    it('12.6 provides 20 Musical Modes, Lead-Ship Wake Smoothing, Dark Energy Core hazard, and Molecular Scoop (Q)', () => {
        assert.equal(ALL_MODE_NAMES.length, 20);
        assert.equal(Object.keys(ALL_MODE_TONICS).length, 20);
        for (const m of ALL_MODE_NAMES) {
            const notes = modeNotes(m);
            assert.ok(notes.length >= 5, `Mode "${m}" should resolve valid interval notes`);
        }
        const hirajoshiCourse = buildWormholeCourse({
            stageCardsByKey: {
                intro: [{ pips: 3 }],
                verse: [{ pips: 5 }],
                chorus: [{ pips: 4 }],
                bridge: [{ pips: 6 }],
                solo: [{ pips: 7 }],
                outro: [{ pips: 2 }]
            },
            engineMode: 'Hirajoshi',
            tuning: [1, 1]
        });
        assert.equal(hirajoshiCourse.sections[0].engineMode, 'Hirajoshi');

        // Wake smoothing + back-to-front ripple coupling
        const env = new WormholeEnvironment({ id: 's1', x: 0, y: 0, z: 0 }, { id: 's2', x: 0, y: 0, z: 3000 }, 'Straight Line', { length: 1800 });
        env.registerShip('lead', { u: 0.40, vortexPower: 2.0 });
        env.registerShip('trailer', { u: 0.35, vortexPower: 3.0 });
        const leadWake = env.computeWakeCouplingForShip('lead');
        const trailerWake = env.computeWakeCouplingForShip('trailer');
        assert.equal(leadWake.isLeadShip, true);
        assert.ok(leadWake.backToFrontRipple > 0);
        assert.ok(leadWake.wakeTurbulenceMultiplier > 1.1);
        assert.equal(trailerWake.isLeadShip, false);
        assert.ok(trailerWake.wakeSmoothingBonus > 0);
        assert.ok(trailerWake.wakeTurbulenceMultiplier < 1.0);

        // Dark Energy Core & Molecular Scoop (Q)
        const ship = createBasicWormholeRacer({ id: 'core-runner' });
        const flight = new WormholeFlightController(ship, env, { startU: 0.3, startSpeed: 200, startRadialOffset: 2.0 });
        flight.fuelLevel = 55;
        const scoopOut = flight.step(0.05, { thrust: 0.8, toggleScoop: true });
        assert.equal(scoopOut.scoopActive, true);
        assert.ok(scoopOut.fuelLevel > 55);
        assert.equal(scoopOut.inDarkEnergyCore, true);
        assert.ok(scoopOut.coreShearExposure > 0);

        // Sustained center-core exposure eventually triggers vaporization ejection
        for (let i = 0; i < 80; i++) {
            flight.radialOffset = 0.5;
            flight.radialVelocity = 0;
            flight.step(0.05, { thrust: 0.9, scoopActive: false });
            if (flight.ejected) break;
        }
        assert.equal(flight.ejected, true);
        assert.equal(flight.ejectionReason, 'dark-energy-core-vaporization');
    });

    it('WormholeRacersTitleApp progressive Title menu, post-New-Game Character Generator, and strict diegetic UI check', () => {
        const app = new WormholeRacersTitleApp();
        assert.deepEqual(app.getProgressiveTitleItems(), ['rookie', 'quickplay', 'simulator', 'multiplayer', 'settings']);

        const newGame = app.openNewGameGenerator();
        assert.equal(newGame.options.defaultSpeciesId, 'SPECIES_HUMANS');
        const created = app.createPlayerCharacter({
            callsign: 'Lyra Vance',
            speciesId: 'SPECIES_HUMANS',
            skinToneId: 'solar_orange',
            startingRoleId: 'engineer',
            fovPercent: 105
        });
        assert.equal(created.profile.speciesId, 'SPECIES_HUMANS');
        assert.equal(created.profile.skinToneId, 'solar_orange');

        const qp = app.launchQuickPlay({ raceMode: 'wormhole' });
        assert.ok(qp.text.includes('engineer'));

        app.launchRookieTutorial();
        assert.ok(app.getProgressiveTitleItems().includes('leagues'));

        const htmlText = fs.readFileSync(path.join(engineRoot, 'games/wormhole-racers/index.html'), 'utf8');
        const mainText = fs.readFileSync(path.join(engineRoot, 'games/wormhole-racers/main.js'), 'utf8');
        const mainPlayerStrings = mainText
            .split('\n')
            .filter(line => !line.trimStart().startsWith('import ') && !line.includes('WormholePsychosocialAdapter') && !line.includes('psychosocialAdapter'))
            .join('\n');
        for (const banned of ['\\bYin\\b', '\\bYang\\b', '\\bFacet\\b', '\\bSway\\b', '\\bBoon\\b', '\\bGematria\\b', '\\bI-Ching\\b', '\\bHexagram\\b', '\\bYarn-Teller\\b', '\\bPsychosocial\\b']) {
            const rx = new RegExp(banned, 'i');
            assert.equal(rx.test(htmlText), false, `games/wormhole-racers/index.html must stay strictly diegetic (found ${banned})`);
            assert.equal(rx.test(mainPlayerStrings), false, `games/wormhole-racers/main.js UI text must stay strictly diegetic (found ${banned})`);
        }
    });
});
