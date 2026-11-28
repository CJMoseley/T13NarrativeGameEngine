import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
    VTTBoardController,
    measureBoardDistance,
    snapBoardPosition
} from '../src/t13ne/modules/vtt/VTTBoardController.js';
import {
    VTT_ENVIRONMENT_PRESETS,
    buildEnvironmentPresetGroup,
    createProceduralGroundTexture
} from '../src/t13ne/procgen/uhpp/UHPPPropBuilder.js';
import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import { VTuberBridge } from '../src/t13ne/procgen/avatar/VTuberBridge.js';
import { LiveAvatarController } from '../src/t13ne/procgen/avatar/LiveAvatarController.js';
import { AvatarEngine } from '../src/t13ne/procgen/avatar/AvatarEngine.js';
import { BODY_PLANS } from '../src/t13ne/procgen/avatar/BodyPlanSchema.js';

test('VTTBoardController builds true pointy-top hex grid matching snapBoardPosition and keeps square grid horizontal', () => {
    const board = new VTTBoardController();
    assert.equal(board.gridHelper.rotation.x, 0);

    board.configureBoard({ gridType: 'hex', gridSize: 1, width: 16, height: 16 });
    assert.ok(board.hexGridLines, 'Hex grid lines must be created when gridType === "hex"');
    assert.equal(board.hexGridLines.isLineSegments, true);
    assert.equal(board.gridHelper, board.hexGridLines);
    assert.equal(board.gridHelper.rotation.x, 0);

    // Every hex segment endpoint must sit at radius = 0.6 around a valid snapBoardPosition center
    const posAttr = board.hexGridLines.geometry.attributes.position;
    assert.ok(posAttr.count > 24);
    const firstCenter = snapBoardPosition({ x: posAttr.getX(0), z: posAttr.getZ(0) }, { gridType: 'hex', gridSize: 1 });
    const radialDist = Math.hypot(posAttr.getX(0) - firstCenter.x, posAttr.getZ(0) - firstCenter.z);
    assert.ok(Math.abs(radialDist - 0.6) < 0.01, `Hex vertex radius ${radialDist} should match hex size 0.6`);

    board.dispose();
});

test('VTTBoardController preserves backdropPlane across configureBoard and environment preset changes', () => {
    const board = new VTTBoardController();
    const fakeTex = new THREE.Texture();
    const fakeLoader = { load: () => fakeTex };
    const backdrop = board.setBackdropImage('/media/images/Testmap.jpg', fakeLoader);

    assert.ok(backdrop);
    assert.equal(board.backdropGroup.children.length, 1);
    assert.equal(board.backdropPlane.userData.backdropUrl, '/media/images/Testmap.jpg');

    // Reconfiguring grid and environment preset must not wipe backdropGroup
    board.configureBoard({ gridType: 'hex', width: 24, height: 24, environmentPreset: 'orichalcum-bridge' });
    assert.equal(board.backdropGroup.children.length, 1);
    assert.equal(board.backdropPlane.userData.backdropUrl, '/media/images/Testmap.jpg');

    board.setBackdropImage(null);
    assert.equal(board.backdropGroup.children.length, 0);
    assert.equal(board.backdropPlane, null);
    board.dispose();
});

test('UHPPPropBuilder generates low-poly MeshLambertMaterial environment presets with open central combat arena', () => {
    assert.equal(createProceduralGroundTexture('bayou-nest'), null, 'Canvas texture helper is safe in headless Node');

    for (const presetId of Object.keys(VTT_ENVIRONMENT_PRESETS)) {
        const grp = buildEnvironmentPresetGroup(presetId, { width: 20, height: 20 });
        assert.equal(grp.userData.presetId, presetId);
        if (presetId === 'flat-grid') {
            assert.equal(grp.children.length, 0);
            continue;
        }
        assert.ok(grp.children.length >= 2, `Preset ${presetId} should include 3D perimeter props`);
        for (const prop of grp.children) {
            const distFromOrigin = Math.hypot(prop.position.x, prop.position.z);
            assert.ok(distFromOrigin > 5.0, `Prop in ${presetId} (${prop.position.x}, ${prop.position.z}) should sit on perimeter`);
            prop.traverse((node) => {
                if (node.isMesh) {
                    assert.equal(node.material.type, 'MeshLambertMaterial');
                }
            });
        }
    }
});

test('VTTBoardController supports visible Referee fog veil, drag-to-paint deduplication, and ruler cleanup on tool switch', () => {
    const fogCalls = [];
    const board = new VTTBoardController({
        onFogToggle: (cell, meta) => fogCalls.push({ cell, meta })
    });

    // Referee fog veil vs Player opaque shroud (square and hex)
    board.syncFogOfWar({ enabled: true, hiddenCells: [{ x: 1, z: 2 }] }, 'referee');
    assert.equal(board.fogGroup.children[0].material.transparent, true);
    assert.ok(board.fogGroup.children[0].material.opacity >= 0.4 && board.fogGroup.children[0].material.opacity <= 0.55);

    board.syncFogOfWar({ enabled: true, hiddenCells: [{ x: 1, z: 2 }] }, 'player');
    assert.equal(board.fogGroup.children[0].material.transparent, false);
    assert.equal(board.fogGroup.children[0].material.opacity, 1);

    // Drag painting deduplicates repeat samples on the same cell and switches cleanly between cells
    board.setViewMode('2d-topdown');
    board.orthoCamera.updateMatrixWorld(true);
    board.setTool('fog');
    const down = board.handlePointerDown({ x: 0, y: 0 });
    assert.equal(down.action, 'fog-cell');
    board.handlePointerMove({ x: 0.005, y: 0 }); // Same cell -> ignored
    assert.equal(fogCalls.length, 1);
    board.handlePointerMove({ x: 0.45, y: 0 });  // Adjacent cell -> painted
    assert.equal(fogCalls.length, 2);
    assert.equal(fogCalls[1].meta.mode, down.mode);
    const up = board.handlePointerUp({ x: 0.45, y: 0 });
    assert.equal(up.action, 'fog-end');

    // Ruler creates geometry and clears automatically when leaving ruler mode; includes metres
    board.setTool('ruler');
    board.handlePointerDown({ x: 0, y: 0 });
    board.handlePointerMove({ x: 0.25, y: 0 });
    assert.ok(board.rulerGroup.children.length > 0);
    const m = measureBoardDistance({ x: 0, z: 0 }, { x: 2, z: 0 }, { gridSize: 1 });
    assert.equal(m.metres, 3);
    board.setTool('move');
    assert.equal(board.rulerGroup.children.length, 0);

    board.dispose();
});

test('T13SessionVTT accepts environmentPreset and data:image backdrops while rejecting unsafe URLs', () => {
    const session = new T13Session({ sessionId: 'vtt-s55', refereeId: 'ref-1' });

    const cfg = session.dispatch({
        id: 'cmd-board-1',
        sessionId: 'vtt-s55',
        actorId: 'ref-1',
        type: 'VTT:SetBoardConfig',
        payload: {
            gridType: 'hex',
            environmentPreset: 'bayou-nest',
            backdropUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
        }
    });
    assert.equal(cfg.ok, true);
    assert.equal(cfg.result.board.gridType, 'hex');
    assert.equal(cfg.result.board.environmentPreset, 'bayou-nest');
    assert.ok(cfg.result.board.backdropUrl.startsWith('data:image/png;base64,'));

    const rejected = session.dispatch({
        id: 'cmd-board-2',
        sessionId: 'vtt-s55',
        actorId: 'ref-1',
        type: 'VTT:SetBoardConfig',
        payload: { backdropUrl: 'data:text/html;base64,PHNjcmlwdD4=' }
    });
    assert.equal(rejected.ok, false);
    assert.match(rejected.message, /image data URLs/i);
});

test('VTuberBridge derives head rotation and blendshapes from raw 468-point faceLandmarks and LiveAvatarController.setMesh rebinds', () => {
    const bridge = new VTuberBridge();
    const landmarks = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    landmarks[10] = { x: 0.50, y: 0.20, z: 0 };   // forehead
    landmarks[152] = { x: 0.50, y: 0.80, z: 0 };  // chin (faceH = 0.60)
    landmarks[234] = { x: 0.30, y: 0.48, z: 0 };  // left cheek
    landmarks[454] = { x: 0.70, y: 0.52, z: 0 };  // right cheek (tilted slightly)
    landmarks[1] = { x: 0.56, y: 0.46, z: -0.05 }; // nose turned slightly right & up
    landmarks[13] = { x: 0.50, y: 0.64, z: 0 };   // upper lip
    landmarks[14] = { x: 0.50, y: 0.70, z: 0 };   // lower lip (open mouth gap 0.06 / 0.60 = 0.10)
    landmarks[61] = { x: 0.42, y: 0.66, z: 0 };   // mouth left
    landmarks[291] = { x: 0.58, y: 0.66, z: 0 };  // mouth right
    landmarks[159] = { x: 0.40, y: 0.40, z: 0 };  // left eye open
    landmarks[145] = { x: 0.40, y: 0.43, z: 0 };
    landmarks[386] = { x: 0.60, y: 0.415, z: 0 }; // right eye nearly closed
    landmarks[374] = { x: 0.60, y: 0.417, z: 0 };

    const out = bridge.processLandmarkFixture({ faceLandmarks: landmarks });
    assert.ok(out?.rotations?.head, 'Must produce head quaternion from raw faceLandmarks');
    assert.ok(out.blendShapes.jawOpen > 0.3, `Expected jawOpen > 0.3, got ${out.blendShapes.jawOpen}`);
    assert.ok(out.blendShapes.eyeBlinkRight > 0.7, `Expected right eye blink > 0.7, got ${out.blendShapes.eyeBlinkRight}`);

    // LiveAvatarController.setMesh rebinds both AnimationBlender and MorphManager cleanly
    const engine = new AvatarEngine();
    const meshA = engine.generateProceduralAvatar(BODY_PLANS.HUMANOID);
    const meshB = engine.generateProceduralAvatar(BODY_PLANS.INSECTOID);
    const ctrl = new LiveAvatarController(meshA, 'humanoid');
    ctrl.setMesh(meshB, 'insectoid');
    assert.equal(ctrl.mesh, meshB);
    assert.equal(ctrl.bodyPlanType, 'insectoid');
    assert.equal(ctrl.blender.mesh, meshB);
    assert.equal(ctrl.morph.mesh, meshB);

    const bins = new Uint8Array(64).fill(180);
    const applied = ctrl.applyAudioBins(bins, 0.2);
    assert.ok(applied.jawOpen > 0.2);
});
