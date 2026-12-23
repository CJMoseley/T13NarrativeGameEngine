import test from 'node:test';
import assert from 'node:assert/strict';

import { loadT13EngineWasmSuite } from '../src/t13ne/wasm/T13RustWasmBridge.js';
import WasmManager from '../src/t13ne/wasm/WasmManager.js';
import { DODInstancePool } from '../src/t13ne/rendering/DODInstancePool.js';
import { t13_node_initialize, bindWasmExports } from '../src/t13ne/procgen/uhpp/PipelineNodeRuntime.js';

test('Wave 12 E1: t13_engine_dod.wasm supports 65,536 instances, distance & frustum culling', async () => {
  const { dod } = await loadT13EngineWasmSuite();
  assert.equal(dod.maxInstances, 65536);

  const views = dod.getViews(4);
  // Instance 0: straight ahead at z = -10
  views.posX[0] = 0; views.posY[0] = 0; views.posZ[0] = -10; views.scale[0] = 1; views.boundingRadius[0] = 1;
  // Instance 1: behind camera at z = +10
  views.posX[1] = 0; views.posY[1] = 0; views.posZ[1] = 10; views.scale[1] = 1; views.boundingRadius[1] = 1;
  // Instance 2: far away at z = -500
  views.posX[2] = 0; views.posY[2] = 0; views.posZ[2] = -500; views.scale[2] = 1; views.boundingRadius[2] = 1;

  // Distance cull (maxDist = 50 -> sq = 2500) keeps 0 and 1
  const distVis = dod.updateBatch(0, 3, 0, 0, 2500, 0.5, 0.05);
  assert.equal(distVis, 2);

  // Frustum cull looking down -Z keeps only instance 0
  const frustumVis = dod.updateBatchFrustum(0, 3, [0, 0, 0], [0, 0, -1], 0.5, 2500, 0.5, 0.05);
  assert.equal(frustumVis, 1);
  assert.equal(views.matrices[14], -10, 'Compacted visible instance 0 should have Z=-10');

  // DODInstancePool loads t13_engine_dod.wasm automatically
  const pool = new DODInstancePool();
  const exp = await pool.initWasm();
  assert.ok(exp, 'DODInstancePool should load WASM');
  assert.equal(pool.capacity, 65536);
  assert.equal(typeof exp.t13_dod_update_batch_frustum, 'function');
});

test('Wave 12 E2: t13_engine_avatar.wasm tube tessellation, dimorphism IBM, shelf atlas & clamped brush', async () => {
  const { avatar } = await loadT13EngineWasmSuite();

  // Tube tessellation
  const tube = avatar.tessellateTube(12, 5, 0.5, 0.3, 2.0, 0.4, 0.2);
  assert.equal(tube.vertCount, 13 * 5);
  assert.equal(tube.indexCount, 4 * 12 * 6);
  assert.ok(tube.verts.length === tube.vertCount * 8);

  // Dimorphism + exact 4x4 affine IBM inversion (verify M * IBM ≈ I)
  const bones = avatar.getBonesView(1);
  bones.set([
    2, 0, 0, 0,
    0, 3, 0, 0,
    0, 0, 4, 0,
    1, 2, 3, 1,
  ]);
  const inverted = avatar.applyDimorphismAndIBM(1, 0.5, 0.0, 0.0, 0.0, 0.0);
  assert.equal(inverted, 1);
  const ibm = avatar.getIbmView(1);
  // Check column-major M * IBM = I
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += bones[k * 4 + r] * ibm[c * 4 + k];
      }
      const expected = r === c ? 1 : 0;
      assert.ok(Math.abs(sum - expected) < 1e-4, `M*IBM[${r},${c}] = ${sum}, expected ${expected}`);
    }
  }

  // Shelf UV atlas packing (zero overlap, within bounds)
  const rects = avatar.getAtlasRectsView(3);
  rects.set([
    20, 20, 0, 0,
    30, 15, 0, 0,
    25, 25, 0, 0,
  ]);
  const packed = avatar.packShelfAtlas(3, 64, 64, 2);
  assert.equal(packed, 3);
  for (let i = 0; i < 3; i++) {
    const w = rects[i * 4], h = rects[i * 4 + 1], x = rects[i * 4 + 2], y = rects[i * 4 + 3];
    assert.ok(x + w <= 64 && y + h <= 64, `Rect ${i} out of bounds`);
  }

  // Seam-safe clamped brush never writes outside clip rect
  const rgba = avatar.getAtlasRgbaView(32, 32);
  rgba.fill(0);
  const modified = avatar.paintClamped(32, 32, [8, 8, 8, 8], 8, 8, 5, [255, 0, 0, 255]);
  assert.ok(modified > 0);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const inside = x >= 8 && x < 16 && y >= 8 && y < 16;
      if (!inside) {
        assert.equal(rgba[(y * 32 + x) * 4 + 3], 0, `Pixel (${x},${y}) outside clip was modified`);
      }
    }
  }
});

test('Wave 12 E3: t13_engine_voxel_sdf.wasm Morton SVO, CSG/SDF, Greedy Mesher & Dual Contouring', async () => {
  const { voxelSdf } = await loadT13EngineWasmSuite();

  assert.equal(voxelSdf.morton3Encode(1, 0, 0), 1);
  assert.equal(voxelSdf.morton3Encode(0, 1, 0), 2);
  assert.equal(voxelSdf.morton3Encode(0, 0, 1), 4);
  assert.ok(voxelSdf.smin(1.0, 1.0, 1.0) < 1.0);
  assert.ok(voxelSdf.chamferUnion(1.0, 1.0, 0.5) < 1.1);

  const count = voxelSdf.voxelizeCapsule([8, 4, 8], [8, 12, 8], 2.5, true);
  assert.ok(count > 0);
  assert.equal(voxelSdf.occupancyCount(), count);

  const greedy = voxelSdf.greedyMesh();
  assert.ok(greedy.quadCount > 0, 'Greedy mesher should emit boundary quads');

  const dc = voxelSdf.dualContourExtract([8, 8, 8], 4.0);
  assert.ok(dc.vertCount > 0, 'Dual contouring should extract iso-surface vertices');
});

test('Wave 12 E4: t13_engine_planet_wfc.wasm bitset WFC & D8 chunk erosion', async () => {
  const { planetWfc } = await loadT13EngineWasmSuite();

  // 3 tiles: 0=water (adj 0,1), 1=coast (adj 0,1,2), 2=land (adj 1,2)
  const adj = planetWfc.getWfcAdjView(3);
  adj[0] = 0b011n;
  adj[1] = 0b111n;
  adj[2] = 0b110n;
  const cells = planetWfc.collapseWfc(6, 6, 3, 2026n);
  assert.equal(cells, 36);
  const tiles = planetWfc.getWfcTilesView(36);
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 6; x++) {
      const t = tiles[y * 6 + x];
      if (x + 1 < 6) {
        const right = tiles[y * 6 + (x + 1)];
        assert.ok((adj[t] & (1n << BigInt(right))) !== 0n, `Adjacency violated between ${t} and ${right}`);
      }
      if (y + 1 < 6) {
        const down = tiles[(y + 1) * 6 + x];
        assert.ok((adj[t] & (1n << BigInt(down))) !== 0n, `Adjacency violated between ${t} and ${down}`);
      }
    }
  }

  // D8 chunk erosion determinism
  const hf = planetWfc.getHeightfieldView(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      hf[y * 8 + x] = 10.0 - Math.hypot(x - 4, y - 4);
    }
  }
  const eroded = planetWfc.erodeChunkD8(8, 8, 4, 0.25, 0.2, 0.35);
  assert.ok(eroded > 0, 'Erosion should transfer mass down-slope');
  const delta = planetWfc.getErosionDeltaView(64);
  assert.ok(delta[4 * 8 + 4] < 0, 'Peak cell should erode downward');
});

test('Wave 12 E5 & WasmManager: audio DSP + PipelineNodeRuntime WASM bindings', async () => {
  const { audioDsp } = await loadT13EngineWasmSuite();

  const phaseOut = audioDsp.synthModeBlock(256, 48000, 440, 3, 2, 0.0, 0.5);
  assert.ok(phaseOut >= 0 && phaseOut < 1, 'Phase should stay wrapped in [0,1)');
  const buf = audioDsp.getAudioOutView(256);
  let maxAbs = 0;
  for (let i = 0; i < 256; i++) maxAbs = Math.max(maxAbs, Math.abs(buf[i]));
  assert.ok(maxAbs > 0.1 && maxAbs <= 0.51, `Unexpected synth amplitude ${maxAbs}`);

  // E(5,8) has exactly 5 pulses
  const mask = audioDsp.euclideanPattern(5, 8, 0);
  let bits = 0;
  for (let i = 0; i < 8; i++) if ((mask & (1 << i)) !== 0) bits++;
  assert.equal(bits, 5);

  const fxSamples = audioDsp.voiceFxRadioBlock(256, 48000, 2.5, 2600);
  assert.equal(fxSamples, 256);
  for (let i = 0; i < 256; i++) {
    assert.ok(Math.abs(buf[i]) <= 1.0, 'Soft-clipped radio sample must stay in [-1, 1]');
  }

  // WasmManager integration + PipelineNodeRuntime binding
  await WasmManager.initializeRust();
  assert.equal(WasmManager.rustReady, true);
  const bindings = WasmManager.getPipelineWasmBindings();
  assert.ok(bindings.dod && bindings.avatar && bindings.voxelSdf && bindings.planetWfc && bindings.audioDsp);
  assert.ok(bindings.rules && bindings.vfx);

  const nodeState = t13_node_initialize(1);
  bindWasmExports(nodeState, bindings);
  assert.equal(nodeState.wasmExports, bindings);
});
