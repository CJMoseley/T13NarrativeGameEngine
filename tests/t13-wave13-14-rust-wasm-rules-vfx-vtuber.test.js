import test from 'node:test';
import assert from 'node:assert/strict';

import { loadT13RustWasmSuite } from '../src/t13ne/wasm/T13RustWasmBridge.js';
import {
  VTuberPortraitRig,
  ARKIT_52_BLENDSHAPES,
  PORTRAIT_MATERIAL_MODES,
} from '../src/t13ne/rendering/VTuberPortraitRig.js';
import { WEBGPU_KERNEL_SPECS, WGSL_COMPUTE_KERNELS } from '../src/t13ne/rendering/WebGPUComputeKernels.js';

test('Wave 13: t13_rules_wasm.wasm executes T1-T6 exports deterministically', async () => {
  const { rules } = await loadT13RustWasmSuite();

  // T1: Boon super value, co-op cap, Monte Carlo EV
  const sv = rules.boonSuperValue(12, 2);
  assert.ok(sv > 6.5 && sv <= 12.0, `Expected bounded super value, got ${sv}`);
  assert.equal(rules.combineCoopCap(8, 6, 10), 10);
  const ev1 = rules.monteCarloTestEV(1337n, 2000, 12, 2, 8);
  const ev2 = rules.monteCarloTestEV(1337n, 2000, 12, 2, 8);
  assert.equal(ev1, ev2, 'Monte Carlo EV must be deterministic for same seed');
  assert.ok(ev1 > 0.4 && ev1 < 0.9, `Expected reasonable EV, got ${ev1}`);

  // T2: Psychosocial facet momentum batch stepper
  const facets = rules.getPsychoFacetsView(4);
  const momentum = rules.getPsychoMomentumView(4);
  facets.fill(0);
  momentum.fill(0);
  facets[0] = 0.9;
  facets[1] = -0.5;
  assert.equal(rules.psychosocialStepBatch(4, 0.1, 0.2), 4);
  assert.ok(facets[0] < 0.9, 'Facet should drift toward mean');

  // T3: Gematria crunch & proficiency bitset match
  const g1 = rules.gematriaCrunch('T13 Narrative');
  const g2 = rules.gematriaCrunch('T13 Narrative');
  assert.equal(g1, g2);
  assert.ok(g1 >= 1 && g1 <= 13);
  assert.equal(rules.proficiencyBitsetMatch(0b110110n, 0b101100n), 2);

  // T4: Action range boon & heightfield LOS
  assert.equal(rules.actionRangeBoon(5, 10, 30), 1);
  assert.equal(rules.actionRangeBoon(50, 10, 30), -13);
  assert.equal(rules.losHeightfieldCheck(0, 0, 20, 10, 10, 20, 32, 2.0), true);
  assert.equal(rules.losHeightfieldCheck(0, 0, -5, 10, 10, -5, 32, 2.0), false);

  // T5: Colonial drift & plot pull
  const drift = rules.getDriftStateView(2);
  drift[0] = 10; drift[1] = 20; drift[2] = 5; drift[3] = 0.8; drift[4] = 0.1; drift[5] = 500;
  assert.equal(rules.colonialDriftStep(2, 10, 1.0), 2);
  assert.ok(drift[0] > 10, 'Culture should drift forward');
  assert.ok(drift[1] > 20, 'Tech should advance');
  const pulled = rules.plotPullStep(0.2, 0.8, 2.0, 0.25);
  assert.ok(pulled > 0.2 && pulled < 0.8);

  // T6: State hash64 & visibility redaction mask
  const h1 = rules.stateHash64('epoch-13');
  const h2 = rules.stateHash64('epoch-13');
  const h3 = rules.stateHash64('epoch-14');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(rules.redactVisibilityMask(0b111100n, 0b101010n), 0b101000n);
});

test('Wave 14: t13_vfx_portrait_wasm.wasm executes element chains, particles, fracture & V-Tuber rig', async () => {
  const { vfx } = await loadT13RustWasmSuite();

  // 14.1: Element chain evaluator
  const chain = vfx.evaluateElementChain(42n, 16, [0, 0, 0], [10, 0, 0], 1.5, 0.5);
  assert.equal(chain.length, 16 * 4);
  assert.equal(chain[0], 0);
  assert.equal(chain[3], 0);
  assert.equal(chain[15 * 4], 10);
  assert.equal(chain[15 * 4 + 3], 1);

  // 14.2: Particle fountain stepper
  const particles = vfx.getParticlesView(2);
  particles.set([
    0, 1, 0, 1.0,  1, 5, 0, 1.0,
    0, 0, 0, 0.01, 0, 0, 0, 1.0,
  ]);
  const alive = vfx.stepParticleFountain(2, 0.1, -9.81, 0.1);
  assert.equal(alive, 1);
  assert.ok(particles[0] > 0, 'Alive particle should move in +X');
  assert.ok(particles[1] > 1, 'Alive particle should move in +Y');

  // 14.3: Mesh fracture / dent impact deformer
  const verts = vfx.getFractureVertsView(2);
  verts.set([
    0.5, 0.0, 0.0,
    5.0, 5.0, 5.0,
  ]);
  const displaced = vfx.applyFractureImpact(2, [0, 0, 0], 2.0, 1.0);
  assert.equal(displaced, 1);
  assert.ok(verts[0] < 0.5, 'Vertex inside impact radius should displace inward');
  assert.equal(verts[3], 5.0, 'Vertex outside impact radius should remain untouched');

  // 14.4: 52-blendshape V-Tuber portrait rig
  const rig = new VTuberPortraitRig(vfx, { materialMode: 'etching_engraving' });
  assert.equal(ARKIT_52_BLENDSHAPES.length, 52);
  assert.deepEqual(PORTRAIT_MATERIAL_MODES, ['etching_engraving', 'cel_cartoon', 'painterly']);
  rig.step('A', 'joy', 1.0, 0.1);
  assert.ok(rig.getWeight('jawOpen') > 0.3, 'Viseme A should open jaw');
  assert.ok(rig.getWeight('mouthDimpleLeft') > 0.0 || rig.getWeight('mouthStretchLeft') >= 0, 'Weights valid');
  assert.equal(rig.setMaterialMode('cel_cartoon'), 'cel_cartoon');
  const snap = rig.getSnapshot();
  assert.equal(snap.blendshapeCount, 52);
  assert.equal(snap.materialMode, 'cel_cartoon');

  // WGSL compute kernel entries registered
  assert.ok(WEBGPU_KERNEL_SPECS.element_chain_compute);
  assert.ok(WEBGPU_KERNEL_SPECS.particle_pyro_sim);
  assert.ok(WGSL_COMPUTE_KERNELS.element_chain_compute.includes('cs_element_chain_eval'));
  assert.ok(WGSL_COMPUTE_KERNELS.particle_pyro_sim.includes('cs_particle_pyro_sim'));
});
