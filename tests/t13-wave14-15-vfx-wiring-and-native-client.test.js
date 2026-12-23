import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import WasmManager from '../src/t13ne/wasm/WasmManager.js';
import { getElementChainWasm } from '../src/t13ne/rendering/ElementChainSystem.js';
import { getVfxWasm } from '../src/t13ne/rendering/VFXFountainAndExplosionSystem.js';
import { getDamageWasm, MeshDamageDeformer } from '../src/t13ne/rendering/MeshDamageDeformer.js';
import { VTuberPortraitRig } from '../src/t13ne/rendering/VTuberPortraitRig.js';
import { SceneVFXManager } from '../src/t13ne/rendering/SceneVFXManager.js';
import { WGSL_COMPUTE_KERNELS } from '../src/t13ne/rendering/WebGPUComputeKernels.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('Wave 14: Production VFX, volumetric pyro, Voronoi shards & audio-driven V-Tuber rig', async () => {
  await WasmManager.initializeRust();
  const vfx = WasmManager.rustVfx;
  const audioDsp = WasmManager.rustEngine.audioDsp;
  assert.ok(vfx && audioDsp);

  // 14.1: Multi-chain batch evaluator
  const batch = vfx.evaluateElementChainBatch([
    { start: [0, 0, 0], end: [5, 0, 0], jitter: 0.3, segments: 8 },
    { start: [0, 2, 0], end: [0, 10, 0], jitter: 0.5, segments: 12 },
  ], 99n, 0.25);
  assert.equal(batch.chainCount, 2);
  assert.equal(batch.totalVerts, 20);

  // 14.2: 3D Eulerian pyro grid injection & buoyancy
  const injected = vfx.injectPyroSphere([8, 4, 8], 2.5, 1.5, 2.0);
  assert.ok(injected > 0);
  const mass0 = vfx.stepPyroBuoyancy(0.05, 1.5, 0.1);
  const mass1 = vfx.stepPyroBuoyancy(0.05, 1.5, 0.1);
  assert.ok(mass0 > 0 && mass1 > 0 && mass1 < mass0, 'Pyro density should dissipate over time');

  // 14.3: Voronoi fracture shards & ground bounce
  const spawned = vfx.spawnVoronoiFracture(123n, 16, [0, 0.2, 0], 4.0, 0.9);
  assert.equal(spawned, 16);
  const active = vfx.stepVoronoiShards(16, 0.2, -9.81);
  assert.equal(active, 16);
  const shards = vfx.getFractureShardsView(16);
  for (let i = 0; i < 16; i++) {
    assert.ok(shards[i * 8 + 1] >= 0, 'Shard y must bounce at ground plane y=0');
  }

  // 14.4: Audio-driven viseme lip-sync coupled with t13_engine_audio_dsp.wasm
  audioDsp.synthModeBlock(256, 48000, 300, 1, 1, 0, 0.6);
  const samples = audioDsp.getAudioOutView(256);
  const rig = new VTuberPortraitRig(vfx, { materialMode: 'etching_engraving' });
  const res = rig.stepFromAudio(samples, 'joy', 0.1);
  assert.ok(res.visemeId >= 1 && res.visemeId <= 5, `Expected voiced viseme, got ${res.visemeId}`);
  assert.ok(rig.getWeight('jawOpen') > 0, 'Voiced audio should open jaw');

  // Live Wave 11C wiring verified
  assert.equal(getElementChainWasm(), vfx);
  assert.equal(getVfxWasm(), vfx);
  assert.equal(getDamageWasm(), vfx);

  const dmg = new MeshDamageDeformer();
  const shardRes = dmg.spawnFractureShards([0, 1, 0], 3.0, 'crystal', 8);
  assert.equal(shardRes.backend, 'wasm');
  assert.equal(shardRes.count, 8);

  const mgr = new SceneVFXManager();
  mgr.spawnFountain('spark_shower', { seed: 5 });
  const exp = mgr.spawnExplosion({ tier: 'volumetric_splat_sim', radius: 2.0 });
  assert.equal(exp.pyroBackend, 'wasm');
  const stepRes = mgr.step(0.016);
  assert.ok(stepRes.activeExplosions >= 1);
  const diag = mgr.getDiagnostics();
  assert.equal(diag.wasmAttached.vfx, true);
});

test('Wave 15: Shared WGSL shader export, native client crate & CI packaging workflow', () => {
  const wgslDir = path.join(ROOT, 'shaders', 'wgsl');
  const manifestPath = path.join(wgslDir, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'shaders/wgsl/manifest.json must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const expectedIds = Object.keys(WGSL_COMPUTE_KERNELS);
  assert.equal(manifest.shaders.length, expectedIds.length);
  for (const s of manifest.shaders) {
    assert.ok(fs.existsSync(path.join(wgslDir, s.file)), `Missing exported WGSL: ${s.file}`);
  }

  assert.ok(fs.existsSync(path.join(ROOT, 'crates', 't13-client-native', 'Cargo.toml')));
  assert.ok(fs.existsSync(path.join(ROOT, 'crates', 't13-client-native', 'src', 'main.rs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'package_native_client.mjs')));
  assert.ok(fs.existsSync(path.join(ROOT, '.github', 'workflows', 'build-native-client.yml')));
});
