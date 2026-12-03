import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { ViewportRegionManager } from '../src/t13ne/rendering/ViewportRegionManager.js';
import { RenderStyleManager, RENDER_SHADER_MODE_IDS } from '../src/t13ne/rendering/RenderStyleManager.js';
import { createWormholeShaderMaterial } from '../src/t13ne/rendering/WormholeShader.js';
import { GameSettingsStore } from '../src/t13ne/core/GameSettingsStore.js';
import { UnifiedCameraController } from '../src/t13ne/core/UnifiedCameraController.js';
import { ControlsManager, DEFAULT_CONTROL_ACTIONS } from '../src/t13ne/core/Controls.js';
import { Scene } from '../src/t13ne/core/Scene.js';
import { ShipInteriorController } from '../src/t13ne/games/wormhole-racers/ShipInteriorController.js';
import { MultiplayerCrewRaceSync, SYNC_PACKET_TYPES } from '../src/t13ne/games/wormhole-racers/MultiplayerCrewRaceSync.js';
import { WormholeRaceScene } from '../src/t13ne/scenes/WormholeRaceScene.js';
import { WormholeRaceAudioEngine } from '../src/t13ne/games/wormhole-racers/WormholeRaceAudioEngine.js';
import { WormholeEnvironment } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import { WormholeFlightController } from '../src/t13ne/games/wormhole-racers/WormholeFlightController.js';
import { createBasicWormholeRacer } from '../src/t13ne/procgen/ships/T13ShipBlueprint.js';
import { ALL_MODE_TONICS, ALL_MODE_NAMES } from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeSong.js';
import { modeNotes } from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeMode.js';
import { buildWormholeCourse } from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeCourse.js';
import {
    ARTHROPOD_SUBGROUPS,
    SPECIES_FOV_PROFILES,
    adaptWormholeSpeciesToT13Descendant,
    resolveSpeciesFovProfile,
    horizontalToVerticalFov
} from '../src/t13ne/games/wormhole-racers/WormholeSpeciesAdapter.js';
import {
    PanoramicVisionRenderer,
    PANORAMIC_RENDER_MODES,
    SPIDER_EYE_LAYOUT,
    computePerceptualBlendMatrix
} from '../src/t13ne/rendering/PanoramicVisionRenderer.js';
import {
    PlayerCharacterGenerator,
    HUMANOID_SKIN_TONES,
    PLAYABLE_SPECIES_SHORTLIST,
    getHomePlanetShortlist
} from '../src/t13ne/games/wormhole-racers/PlayerCharacterGenerator.js';
import { AvatarEngine } from '../src/t13ne/procgen/avatar/AvatarEngine.js';
import { BODY_PLANS, resolveBodyPlan } from '../src/t13ne/procgen/avatar/BodyPlanSchema.js';
import {
    FACET_INDEX,
    resolveFormationFacetBoonReduced,
    resolvePrimaryGeometryNodeCount,
    resolveHarmonicToneColors
} from '../src/t13ne/procgen/avatar/AvatarFacetBody.js';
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

        // Non-humanoid 1st-person body silhouettes match Decapod and Draco plans
        largeInterior.spawnCrewInRole('deca-1', 'pilot', { speciesId: 'SPECIES_CRUSTACEAN' });
        const decaBody = largeInterior.getFirstPersonBodyState('deca-1', 'first_person');
        assert.equal(decaBody.bodyPlan, 'decapod');
        assert.equal(decaBody.extraLimbCount, 10);

        largeInterior.spawnCrewInRole('draco-1', 'gunner', { speciesId: 'SPECIES_DRACO' });
        const dracoBody = largeInterior.getFirstPersonBodyState('draco-1', 'first_person');
        assert.equal(dracoBody.bodyPlan, 'draco');
        assert.equal(dracoBody.extraLimbCount, 1);

        // Crystalline shard count from Formation Facet Boon Reduced & Networked node count from Primary Geometry Number (not Soul)
        largeInterior.spawnCrewInRole('kathi-1', 'navigator', {
            speciesId: 'SPECIES_KATHORRI',
            playerProfile: {
                callsign: 'Cryo Kathorri',
                speciesId: 'SPECIES_KATHORRI',
                speciesDescendant: adaptWormholeSpeciesToT13Descendant({ id: 'SPECIES_KATHORRI', name: 'Kathorri' }),
                facetBoons: { [FACET_INDEX.BURDEN]: 26 },
                pilotIdentity: { geometry: { GeometryNumber: 5, Soul: 2, GeoHarmonics: { Harmonic: [0, 7], key: 0 } } }
            }
        });
        const kathiBody = largeInterior.getFirstPersonBodyState('kathi-1', 'first_person');
        assert.equal(kathiBody.bodyPlan, 'crystalline');
        assert.equal(kathiBody.extraLimbCount, 7);
        assert.deepEqual(kathiBody.harmonicColors, [0xff0000, 0xff6500]);

        largeInterior.spawnCrewInRole('drone-1', 'engineer', {
            speciesId: 'SPECIES_VEMLEK',
            playerProfile: {
                callsign: 'Vemlek Seven',
                speciesId: 'SPECIES_VEMLEK',
                speciesDescendant: adaptWormholeSpeciesToT13Descendant({ id: 'SPECIES_VEMLEK', name: 'Vemleki' }),
                pilotIdentity: { geometry: { GeometryNumber: 7, Soul: 2, GeoHarmonics: { Harmonic: [2, 9], key: 2 } } }
            }
        });
        const droneBody = largeInterior.getFirstPersonBodyState('drone-1', 'first_person');
        assert.equal(droneBody.bodyPlan, 'networked');
        assert.equal(droneBody.extraLimbCount, 7);
        assert.deepEqual(droneBody.harmonicColors, [0xf8f9fa, 0x2fcd30]);
    });

    it('species-linked horizontal FOV (70-120 Human -> 360 Arachnid), acceleration scaling, hybrid 360 multi-eye perceptual matrix & Character Generator work end-to-end', () => {
        const humanOptics = resolveSpeciesFovProfile('SPECIES_HUMANS');
        const insectOptics = resolveSpeciesFovProfile('SPECIES_INSECTOID');
        const arachnidOptics = resolveSpeciesFovProfile('SPECIES_ARACHNOID');
        assert.equal(humanOptics.minHorizontalFov, 70);
        assert.equal(humanOptics.defaultHorizontalFov, 95);
        assert.equal(humanOptics.maxHorizontalFov, 120);
        assert.equal(insectOptics.defaultHorizontalFov, 270);
        assert.equal(arachnidOptics.defaultHorizontalFov, 360);
        assert.equal(arachnidOptics.eyeCount, 8);
        assert.equal(SPECIES_FOV_PROFILES.SPECIES_FIRST_RELIC, undefined);
        assert.equal(resolveSpeciesFovProfile('SPECIES_FIRST_RELIC'), null);
        assert.equal(PLAYABLE_SPECIES_SHORTLIST.some(s => s.id === 'SPECIES_FIRST_RELIC'), false);
        const firstRelic = adaptWormholeSpeciesToT13Descendant({ id: 'SPECIES_FIRST_RELIC', name: 'The First' });
        assert.equal(firstRelic.sourceMetadata.extinct, true);
        assert.equal(firstRelic.sourceMetadata.symbolicAvatarOnly, true);
        assert.equal(firstRelic.bodyPlan, 'spider');
        const firstRelicStatueMesh = new AvatarEngine().generateProceduralAvatar(resolveBodyPlan(firstRelic));
        assert.ok(firstRelicStatueMesh.isSkinnedMesh, 'extinct First Relics retain a procedural statue avatar for symbolic relic appearances');

        // Dedicated 3D rigs & canon species bodyPlan mappings
        assert.equal(resolveBodyPlan('decapod').name, 'Decapod');
        assert.equal(resolveBodyPlan('crustacean').name, 'Decapod');
        assert.equal(resolveBodyPlan('draco').name, 'Draco');
        const avatarEngine = new AvatarEngine();
        assert.ok(avatarEngine.generateProceduralAvatar(resolveBodyPlan('decapod')).isSkinnedMesh);
        assert.ok(avatarEngine.generateProceduralAvatar(resolveBodyPlan('draco')).isSkinnedMesh);
        for (const [id, expectedPlan] of [
            ['SPECIES_KATHORRI', 'crystalline'],
            ['SPECIES_THFTHF', 'amorphous'],
            ['SPECIES_VEMLEK', 'networked'],
            ['SPECIES_DRACO', 'draco'],
            ['SPECIES_CRUSTACEAN', 'decapod']
        ]) {
            assert.equal(adaptWormholeSpeciesToT13Descendant({ id, name: id }).bodyPlan, expectedPlan);
        }

        // Dynamic Crystalline count from Formation Facet Boon Reduced & Networked count from Primary Geometry Number (not Soul Number)
        assert.equal(resolveFormationFacetBoonReduced({ facetBoons: { [FACET_INDEX.BURDEN]: 6 }, defaultFormation: 'Burden' }).reducedCount, 2);
        assert.equal(resolveFormationFacetBoonReduced({ facetBoons: { [FACET_INDEX.BURDEN]: 13 }, defaultFormation: 'Burden' }).reducedCount, 4);
        assert.equal(resolveFormationFacetBoonReduced({ facetBoons: { [FACET_INDEX.BURDEN]: 26 }, defaultFormation: 'Burden' }).reducedCount, 7);
        assert.equal(resolvePrimaryGeometryNodeCount({ geometry: { GeometryNumber: 7, Soul: 2 } }), 7);

        const customHarmonicGeo = { GeometryNumber: 7, Soul: 2, GeoHarmonics: { Harmonic: [0, 7, 11], key: 0 } };
        const harmonicColors = resolveHarmonicToneColors({ geometry: customHarmonicGeo });
        assert.deepEqual(harmonicColors.hexColors, [0xff0000, 0xff6500, 0x0000fe]);

        const crystalMesh = avatarEngine.generateProceduralAvatar(BODY_PLANS.CRYSTALLINE, {
            incarna: 'Burden',
            facetBoons: { [FACET_INDEX.BURDEN]: 26 },
            geometry: customHarmonicGeo
        });
        assert.equal(crystalMesh.skeleton.bones.filter(b => /^shard_\d+$/.test(b.name)).length, 7);
        assert.ok(crystalMesh.userData.avatarAtlas.regions['shard_0:harmonic_0']);
        assert.deepEqual(crystalMesh.userData.avatarGeometryTraits.harmonicColors, [0xff0000, 0xff6500, 0x0000fe]);

        const networkedMesh = avatarEngine.generateProceduralAvatar(BODY_PLANS.NETWORKED, {
            geometry: customHarmonicGeo
        });
        assert.equal(networkedMesh.skeleton.bones.filter(b => /^node_\d+$/.test(b.name)).length, 7);
        assert.ok(networkedMesh.userData.avatarAtlas.regions['node_6:harmonic_6']);

        // Arthropod clade covers Insectoid, Arachnoid, Crustacean/Decapod, and Myriapod subgroups
        assert.deepEqual(ARTHROPOD_SUBGROUPS, ['insectoid', 'arachnoid', 'crustacean', 'decapod', 'myriapod']);
        for (const [id, subgroup] of [
            ['SPECIES_INSECTOID', 'insectoid'],
            ['SPECIES_ARACHNOID', 'arachnoid'],
            ['SPECIES_CRUSTACEAN', 'crustacean'],
            ['SPECIES_MYRIAPOD', 'myriapod']
        ]) {
            const optics = resolveSpeciesFovProfile(id);
            const adapted = adaptWormholeSpeciesToT13Descendant({ id, name: id });
            assert.equal(optics.taxonomicClade, 'arthropod');
            assert.equal(optics.arthropodSubgroup, subgroup);
            assert.equal(adapted.sourceMetadata.taxonomicClade, 'arthropod');
            assert.equal(adapted.sourceMetadata.arthropodSubgroup, subgroup);
        }
        const decapodOptics = resolveSpeciesFovProfile('decapod');
        assert.equal(decapodOptics.arthropodSubgroup, 'crustacean');
        assert.equal(decapodOptics.defaultHorizontalFov, 300);
        const myriapodOptics = resolveSpeciesFovProfile('centipede');
        assert.equal(myriapodOptics.arthropodSubgroup, 'myriapod');
        assert.equal(myriapodOptics.defaultHorizontalFov, 240);

        // Accurate horizontal -> vertical FOV conversion on 16:9
        const v95 = horizontalToVerticalFov(95, 16 / 9);
        assert.ok(v95 > 60 && v95 < 66, `95 deg H-FOV on 16:9 should convert to ~63 deg V-FOV (got ${v95})`);

        const cam = new UnifiedCameraController({ perspective: 'first_person', context: 'flight', baseFov: 95 });
        const realCamA = new THREE.PerspectiveCamera(63, 16 / 9, 0.1, 1000);
        const realCamB = new THREE.PerspectiveCamera(63, 16 / 9, 0.1, 1000);
        const target = { position: new THREE.Vector3(0, 0, 0), quaternion: new THREE.Quaternion() };
        const steady = cam.update(realCamA, target, 0.016, { speedRatio: 0.3, acceleration: 0 }).fov;
        const accelCam = new UnifiedCameraController({ perspective: 'first_person', context: 'flight', baseFov: 95 });
        accelCam.update(realCamB, target, 0.05, { speedRatio: 0.6, acceleration: 1.4 });
        assert.ok(accelCam.currentHorizontalFov > 95, 'forward flight acceleration should dynamically widen horizontal FOV');
        assert.ok(steady > 0);

        // Hybrid 360 vision (multi_eye default with lower-res flanks/rear + perceptual overlap matrix, plus cylindrical_360 shader option)
        const pano = new PanoramicVisionRenderer();
        assert.equal(pano.mode, 'multi_eye');
        assert.deepEqual(PANORAMIC_RENDER_MODES, ['multi_eye', 'cylindrical_360']);
        const rig360 = pano.buildEyeRig(360, { speciesId: 'SPECIES_ARACHNOID', eyeCount: 8 });
        assert.equal(rig360.eyes.length, SPIDER_EYE_LAYOUT.length);
        assert.equal(rig360.eyes[0].resolutionScale, 1.0);
        assert.ok(rig360.eyes[1].resolutionScale < 1.0 && rig360.eyes[rig360.eyes.length - 1].resolutionScale < 0.5);
        const matrix = computePerceptualBlendMatrix(rig360.eyes);
        assert.equal(matrix.hasPeripheralOverlap, true);
        assert.equal(pano.setMode('cylindrical_360').ok, true);
        const cyl = pano.render(null, null, realCamB, { horizontalFovDeg: 360, renderScale: 0.5 });
        assert.equal(cyl.mode, 'cylindrical_360');
        assert.ok(cyl.cubeResolution <= 256);

        const insectCam = new UnifiedCameraController({ perspective: 'first_person', context: 'interior' });
        insectCam.setSpeciesFovProfile(arachnidOptics);
        assert.equal(insectCam.getEffectiveBaseFov(), 360);
        insectCam.setFovPercent(80);
        assert.equal(insectCam.getEffectiveBaseFov(), 288);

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
        assert.equal(profile.fovProfile.defaultHorizontalFov, 360);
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

        assert.equal(scene.cameraController.getEffectiveBaseFov(), 270);
        const snap = scene.step(1 / 60, { thrust: 0.7 });
        assert.equal(snap.localRoleId, 'engineer');
        assert.equal(snap.playerSpeciesId, 'SPECIES_INSECTOID');
        assert.ok(snap.effectiveFov >= 270);
        assert.equal(snap.panoramicVisionActive, true);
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

    it('12.7 Gamepad bindings are collision-free, Invert Look Y flips mouse + right-stick pitch, and Controls.isActionActive works', () => {
        const seenGamepad = new Map();
        for (const [id, def] of Object.entries(DEFAULT_CONTROL_ACTIONS)) {
            if (def.gamepad) {
                assert.equal(seenGamepad.has(def.gamepad), false, `Duplicate gamepad binding ${def.gamepad} on ${id} and ${seenGamepad.get(def.gamepad)}`);
                seenGamepad.set(def.gamepad, id);
            }
        }
        for (const actionId of ['SCOOP_TOGGLE', 'POUND_SHIELD', 'VORTEX_HACK', 'TOGGLE_MAG_BOOTS', 'MICRO_CHRONO_ANCHOR', 'TOGGLE_COMMS', 'PAUSE_MENU']) {
            assert.ok(DEFAULT_CONTROL_ACTIONS[actionId].gamepad, `${actionId} must have a default gamepad binding`);
        }

        const ctrls = new ControlsManager();
        assert.equal(ctrls.isActionActive('MOVE_FORWARD', { KeyW: { isDown: true } }), true);
        assert.deepEqual(ctrls.getConnectedGamepadInfo(), { connected: false, id: null, index: null });

        // Normal Y: pushing right stick up (axes[3] = -0.8) & moving mouse up (movementY = -20) pitches up (+Y)
        ctrls.setOptions({ invertY: false, mouseSensitivity: 1.0, gamepadDeadzone: 0.1 });
        ctrls.gamepadState.axes = [0, 0, 0, -0.8];
        ctrls.mouseState.movementY = -20;
        const normalStick = ctrls.sampleUnifiedInput('flight');
        assert.ok(normalStick.pitch > 0, `Uninverted look-up should yield positive pitch (got ${normalStick.pitch})`);

        // Inverted Y: identical stick/mouse up inputs invert pitch to negative
        ctrls.setOptions({ invertY: true });
        ctrls.gamepadState.axes = [0, 0, 0, -0.8];
        ctrls.mouseState.movementY = -20;
        const invertedStick = ctrls.sampleUnifiedInput('flight');
        assert.ok(invertedStick.pitch < 0, `Invert Look Y should yield negative pitch (got ${invertedStick.pitch})`);
        assert.equal(typeof invertedStick.pauseMenu, 'boolean');
        assert.equal(typeof invertedStick.toggleScoop, 'boolean');
    });

    it('12.8 Live vertical slice supports targeting, Hybrid weapon VFX, 3D track rings, Pause, diegetic subsystems, and Audio Engine', () => {
        const audio = new WormholeRaceAudioEngine();
        const scene = new WormholeRaceScene({
            raceMode: 'wormhole',
            allowWeapons: true,
            countdownSeconds: 0,
            opponentCount: 2,
            raceAudio: audio
        });

        // 3D track checkpoint & finish portal rings exist in scene
        const markerNames = scene._trackMarkers.map(m => m.name);
        assert.ok(markerNames.includes('checkpoint-ring-25'));
        assert.ok(markerNames.includes('finish-portal-ring'));

        // Cycle opponent lock & called-shot subsystem target, then fire live weapon
        const firstLock = scene.cycleTargetOpponent();
        assert.ok(firstLock?.ship?.id);
        assert.equal(scene.cycleTargetSystem('engine'), 'engine');

        const shot = scene.firePlayerWeapon();
        assert.equal(shot.fired, true);
        assert.equal(scene._activeBeams.length, 1);
        assert.equal(audio.lastEvent.type, 'impact');

        // Diegetic snapshot omits raw card/wound internals
        const snap = scene.getRaceHudSnapshot();
        assert.equal(snap.allowWeapons, true);
        assert.equal(snap.targetLock.targetSystem, 'engine');
        assert.ok(Array.isArray(snap.playerSubsystems) && snap.playerSubsystems.length >= 4);
        assert.ok(snap.lastCombatCue?.message);

        // Pause freezes elapsedRaceTime and lowers audio gain cleanly
        const tBeforePause = scene.elapsedRaceTime;
        assert.equal(scene.togglePause(true), true);
        scene.step(0.05, { thrust: 1 });
        assert.equal(scene.elapsedRaceTime, tBeforePause);
        assert.equal(audio.paused, true);
        assert.equal(scene.togglePause(false), false);

        // Audio SFX hooks update cleanly in headless mode
        const retuneEvt = audio.playRetuneStep([3, 2], true);
        assert.equal(retuneEvt.type, 'retune');
        assert.equal(audio.playShieldJump(true).type, 'jump-cancel-boost');
        assert.equal(audio.playCountdownTick(true).type, 'countdown-go');
        assert.equal(audio.playFinishFanfare(1).placement, 1);
        audio.dispose();

        // Title App supports armed Quick Play, active scene lookup, pause toggle & rematch cleanly
        const app = new WormholeRacersTitleApp({ allowWeapons: true });
        app.launchQuickPlay({ raceMode: 'wormhole', allowWeapons: true });
        const active = app.getActiveRaceScene();
        assert.ok(active);
        assert.equal(active.allowWeapons, true);
        assert.equal(app.toggleRacePause(true), true);
        assert.equal(active.isPaused, true);
        const rematchRes = app.rematchActiveRace();
        assert.ok(rematchRes.title.includes('Quick Play'));
        assert.equal(app.returnToDock(), true);
    });
});
