import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { T13VmWasmBridge } from '../src/t13ne/wasm/T13RustWasmBridge.js';
import {
  VM_OPCODES,
  T13BytecodeVM,
  T13SensoryAndNavSolver,
  T13CycleAndEphemerisSolver,
  T13ProceduralFieldAndWfcSolver,
  T13GraphMutatorAndSignatureEngine,
  CYCLE_PRESETS,
  SENSORY_CHANNEL_BITS,
} from '../src/t13ne/simulation/T13UniversalSolvers.js';

test('Wave 20.1: 81-opcode Turing-complete VM (loops, CALL/RET, RAM, terminal I/O, fuel limit)', async () => {
  const bridge = await T13VmWasmBridge.load();
  const vm = new T13BytecodeVM(bridge);
  assert.equal(vm.opcodeCount, 81);
  assert.equal(Object.keys(VM_OPCODES).length, 81);

  // Sum 1..5 using LOOP_DEC_JNZ on R0, accumulator in R1, write result to TERM_OUT[0]
  vm.reset(123n);
  const codeLen = vm.assemble([
    ['PUSH_IMM', 5],      // 0
    ['STORE_REG', 0],     // 1: R0 = 5
    ['PUSH_IMM', 0],      // 2
    ['STORE_REG', 1],     // 3: R1 = 0
    ['LOAD_REG', 1],      // 4: loop start
    ['LOAD_REG', 0],      // 5
    ['ADD', 0],           // 6
    ['STORE_REG', 1],     // 7
    ['LOOP_DEC_JNZ', 4],  // 8: R0--, jump to 4 if R0 > 0
    ['LOAD_REG', 1],      // 9
    ['TERM_WRITE', 0],    // 10
    ['HALT', 0],          // 11
  ]);
  const res = vm.run(codeLen, 1000);
  assert.equal(res.status, 0); // HALT
  assert.equal(bridge.getTermOutView()[0], 15);

  // Fuel limit guard
  vm.reset(1n);
  const infLen = vm.assemble([['JMP', 0]]);
  assert.equal(vm.run(infLen, 20).status, 2); // OUT_OF_FUEL
});

test('Wave 20.1B: Universal AI positional sensory probes, MLP forward pass, Grid A*, Graph A* & Flow-Field', async () => {
  const bridge = await T13VmWasmBridge.load();
  const aiNav = new T13SensoryAndNavSolver(bridge);

  // Positional ray probes toward entity directly ahead at (10, 0)
  const scan = aiNav.scanPositionalProbes(
    [{ x: 10, y: 0, z: 0, radius: 1.5, vx: 0, vy: 0, tagId: 7, signal: 0.9 }],
    [0, 0, 0],
    0,
    Math.PI * 0.5,
    20,
    5
  );
  assert.ok(scan.hits >= 1);
  assert.equal(scan.probes[2].hit, true);
  assert.equal(scan.probes[2].hitTag, 7);

  // MLP forward pass (relu)
  const mlpOut = aiNav.runMlpLayer([scan.probes[2].distNorm, 1.0], [1.0, 2.0, -5.0, 0.0], [0.0, 0.0], 'relu');
  assert.ok(mlpOut[0] > 2.0);
  assert.equal(mlpOut[1], 0.0);

  // Grid A* around an impassable wall at x=2, y=0..2
  const w = 5, h = 5;
  const costs = new Float32Array(w * h).fill(1.0);
  costs[0 * w + 2] = 0;
  costs[1 * w + 2] = 0;
  costs[2 * w + 2] = 0;
  const path2d = aiNav.solveGridAStar(w, h, costs, [0, 0], [4, 0], false);
  assert.ok(path2d.length > 5);
  assert.deepEqual(path2d[0], [0, 0]);
  assert.deepEqual(path2d[path2d.length - 1], [4, 0]);

  // Flow-field vectors toward (4, 0)
  const ff = aiNav.solveFlowField(w, h, costs, [4, 0]);
  assert.ok(ff.visited >= 20);
  assert.ok(ff.vectors.length === w * h * 2);

  // Weighted 3D Graph A*
  const gPath = aiNav.solveGraphAStar([
    { x: 0, y: 0, z: 0, edges: [{ to: 1, weight: 10 }, { to: 2, weight: 1 }] },
    { x: 2, y: 0, z: 0, edges: [{ to: 3, weight: 1 }] },
    { x: 1, y: 1, z: 0, edges: [{ to: 3, weight: 1 }] },
    { x: 3, y: 0, z: 0, edges: [] },
  ], 0, 3);
  assert.deepEqual(gPath, [0, 2, 3]);
});

test('Wave 20.2: Universal Multi-Cycle & Ephemeris Solver (presets + generic)', async () => {
  const bridge = await T13VmWasmBridge.load();
  const solver = new T13CycleAndEphemerisSolver(bridge);

  const evalRes = solver.evaluate(5.5, CYCLE_PRESETS.FIVE_ELEMENT_BIORHYTHM);
  assert.equal(evalRes.results.length, 5);
  assert.ok(evalRes.activeCount >= 1);
  assert.ok(evalRes.results[0].poolCap > 0);

  const alt = solver.diurnalAltitude(0.5, 0.2, 0.0);
  assert.ok(alt > 1.0);
  const hour = solver.planetaryHour(0, 0);
  assert.equal(hour, 0); // Sunday hour 0 = Sun (0)
});

test('Wave 20.3: Isomorphic field + Delta-Buffer, Slime-Mold, Irregular Graph WFC & chronological passes', async () => {
  const bridge = await T13VmWasmBridge.load();
  const proc = new T13ProceduralFieldAndWfcSolver(bridge);

  proc.clearDeltas();
  const base = proc.sampleField(77n, 5, 5, 0);
  proc.addDelta(5, 5, 0, 4.0, 2.5);
  const modified = proc.sampleField(77n, 5, 5, 0);
  assert.ok(modified > base + 2.0);

  const agents = bridge.getSlimeAgentsView(4);
  agents.set([8, 8, 0.0, 1.0, 8, 8, 1.5, 1.0, 8, 8, 3.1, 1.0, 8, 8, 4.7, 1.0]);
  const mass = proc.stepSlimeMold(16, 16, 4, 0.1, { deposit: 1.0, decay: 0.02, diffuse: 0.1 });
  assert.ok(mass > 0);
  assert.ok(proc.vegetationSuppressionAt(2.0) < 0.5);

  const wfc = proc.collapseIrregularWfc(
    4,
    [[1, 2], [0, 3], [0, 3], [1, 2]],
    [0b111n, 0b111n, 0b111n],
    1.0,
    99n
  );
  assert.equal(wfc.collapsed, 4);

  const eras = proc.runChronologicalPasses(42n);
  assert.equal(eras.length, 3);
  assert.equal(eras[0].name, 'Primordial');
});

test('Wave 20.4: Dynamic Graph Mutator, Multi-Spectrum Signatures & exported WGSL shaders', async () => {
  const bridge = await T13VmWasmBridge.load();
  const aiNav = new T13SensoryAndNavSolver(bridge);
  const gse = new T13GraphMutatorAndSignatureEngine(bridge);

  // Set up graph and seal edge from node 0
  aiNav.solveGraphAStar([
    { x: 0, y: 0, z: 0, edges: [{ to: 1, weight: 1 }] },
    { x: 1, y: 0, z: 0, edges: [] },
  ], 0, 1);
  const mutated = gse.mutateRegion(2, 0, 1, 1.0, 0x04, true);
  assert.equal(mutated, 2);
  assert.equal(bridge.getGraphNodeTagsView(2)[0], 0x04);
  assert.equal(bridge.astarGraph(2, 0, 1), 0); // sealed!

  // Signature / disguised mimic detection
  const sig = gse.evaluateSignatures([
    { mask: SENSORY_CHANNEL_BITS.THERMAL_IR, intensity: 1.5, disguise: 0.5, isMimic: true },
    { mask: SENSORY_CHANNEL_BITS.AURA_VISION, intensity: 1.0, disguise: 0.2, isMimic: false },
  ], SENSORY_CHANNEL_BITS.THERMAL_IR, 1.0);
  assert.equal(sig.detectedCount, 1);
  assert.ok(sig.signals[0] > 0.9);
  assert.equal(sig.signals[1], 0);

  // Verify exported WGSL manifest includes both new Wave 20 shaders
  const manifestPath = new URL('../shaders/wgsl/manifest.json', import.meta.url);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const ids = new Set(manifest.shaders.map((s) => s.id));
  assert.ok(ids.has('sensory_lens_composite'));
  assert.ok(ids.has('fog_of_war_visibility'));
});
