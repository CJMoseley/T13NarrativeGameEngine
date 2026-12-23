import test from 'node:test';
import assert from 'node:assert/strict';

import WasmManager from '../src/t13ne/wasm/WasmManager.js';
import { PHYSICS_BODY_FLAGS } from '../src/t13ne/core/UnifiedRustPhysicsEngine.js';

test('Wave 17B (17.5-17.6): Soft-body XPBD plastic deformation & articulated ragdoll limits', async () => {
  await WasmManager.initializeRust();
  const phys = WasmManager.rustEngine.physics;
  phys.reset();

  // 17.5: Soft-body XPBD with plastic creep past yield strain
  const nodes = phys.getSoftNodesView(2);
  nodes.fill(0);
  // Node 0 pinned at origin, Node 1 stretched to x=3.0 (rest=1.0 -> strain=2.0 > yield=0.2)
  nodes[3] = 0.0; // inv_mass = 0 (pinned)
  nodes[8] = 3.0;
  nodes[11] = 1.0; // inv_mass = 1
  assert.equal(phys.addSoftConstraint(0, 0, 1, 1.0, 0.001), true);
  const peak = phys.stepSoftXpbd(2, 1, 0.016, 4, [0, -9.81, 0], -10, 0.2, 0.25);
  assert.ok(peak > 0.2, 'Peak strain should exceed yield');
  assert.ok(phys.getSoftRestLen(0) > 1.0, 'Rest length should permanently creep under plastic strain');

  // 17.6: Ragdoll bone length + cone-angle limit
  const parent = phys.addBody(0, 5, 0, 0.2, 0, 0, PHYSICS_BODY_FLAGS.STATIC);
  const child = phys.addBody(10, 5, 0, 0.2, 1.0, 0, 0); // sideways & far away
  assert.equal(phys.addRagdollJoint(0, parent, child, 2.0, 0.7, 0.2, [0, -1, 0]), true);
  assert.equal(phys.stepRagdoll(1, 0.016, 4), 1);
  const pos = phys.getPosView(4);
  const dx = pos[child * 3] - pos[parent * 3];
  const dy = pos[child * 3 + 1] - pos[parent * 3 + 1];
  const dz = pos[child * 3 + 2] - pos[parent * 3 + 2];
  const dist = Math.hypot(dx, dy, dz);
  assert.ok(Math.abs(dist - 2.0) < 0.01, `Bone length should be 2.0, got ${dist}`);
  assert.ok(dy / dist < -0.69, 'Child should be clamped within cone around -Y');
});

test('Wave 17B (17.7-17.8): 2-Bone IK, FABRIK & Neuro-Muscle Force-Based Kinematics', async () => {
  await WasmManager.initializeRust();
  const phys = WasmManager.rustEngine.physics;

  // 17.7a: Analytical 2-Bone IK
  const err2 = phys.solveTwoBoneIk([0, 0, 0], 1.0, 1.0, [1.2, 0.4, 0.0], [0, 1, 0]);
  assert.ok(err2 < 0.01, `2-Bone IK error should be tiny, got ${err2}`);
  const chain = phys.getIkChainView(4);
  assert.ok(chain[4] > 0.0, 'Mid joint should bend toward +Y pole vector');

  // 17.7b: 4-Joint FABRIK
  chain.set([
    0, 0, 0,
    1, 0, 0,
    2, 0, 0,
    3, 0, 0,
  ]);
  const errF = phys.solveFabrikIk(4, [1.5, 1.5, 0.0], 16, 0.005);
  assert.ok(errF < 0.05, `FABRIK should converge near target, got ${errF}`);

  // 17.8: Neuro-muscle force-based kinematics
  const mj = phys.getMuscleJointsView(1);
  mj.set([0.0, 0.0, 1.0, 0.0, 20.0, 15.0, 2.0, 0.0]);
  const zeroTau = phys.stepMuscleBatch(1, 0.05, 1.0, 0.0);
  assert.equal(zeroTau, 0, 'Zero neural excitation should yield zero torque');
  const tau = phys.stepMuscleBatch(1, 0.05, 1.0, 1.0);
  assert.ok(tau > 0, 'Positive excitation should produce Hill muscle torque');
  assert.ok(mj[0] > 0, 'Joint angle should move toward target 1.0');
  assert.ok(mj[7] > 0, 'Metabolic fatigue should increase under activation');
});

test('Wave 17B (17.9-17.10): Water buoyancy/waves & Light Transport optics', async () => {
  await WasmManager.initializeRust();
  const phys = WasmManager.rustEngine.physics;
  phys.reset();

  // 17.9: Buoyancy + shallow-water waves
  const floater = phys.addBody(0, -1.0, 0, 0.5, 1.0, 0.2, 0);
  const sub = phys.applyFluidBuoyancy(floater, 0.0, 1.0, 1.5, 0.3, [2.0, 0.0], 0.05);
  assert.equal(sub, 1.0, 'Fully submerged body should have sub=1.0');
  const vel = phys.getVelView(2);
  assert.ok(vel[1] > 0, 'Buoyancy should accelerate body upward (+Y)');
  assert.ok(vel[0] > 0, 'Water current should push body in +X');

  phys.resetWater();
  assert.ok(phys.disturbWater(16, 16, 3.0, 1.0) > 0);
  const e0 = phys.stepWaterWaves(0.05, 4.0, 0.1);
  const e1 = phys.stepWaterWaves(0.05, 4.0, 0.1);
  assert.ok(e0 > 0 && e1 > 0, 'Shallow-water wave PDE should carry non-zero energy');

  // 17.10: Fresnel-Schlick, Snell refraction, Beer-Lambert & shadowed irradiance
  const fNormal = phys.fresnelSchlick(1.0, 1.0, 1.333);
  const fGraze = phys.fresnelSchlick(0.1, 1.0, 1.333);
  assert.ok(fGraze > fNormal, 'Grazing Fresnel reflection must exceed normal incidence');
  assert.equal(phys.fresnelSchlick(0.1, 1.5, 1.0), 1.0, 'Total internal reflection must return 1.0');

  const refr = phys.snellRefract([0.707, -0.707, 0], [0, 1, 0], 1.0, 1.333);
  assert.ok(refr && Math.abs(refr[0]) < 0.707, 'Air->water refraction should bend toward normal');

  const bl1 = phys.beerLambert(1.0, 0.5, 2.0);
  assert.ok(bl1 < 1.0 && bl1 > 0.3);

  const lights = phys.getOpticsLightsView(1);
  lights.set([0, 10, 0, 100.0, 1.0, 1.0, 1.0, 50.0]);
  const clearIrr = phys.sampleIrradiance([0, 0, 0], 1, true);
  assert.ok(clearIrr.lum > 0.5, 'Unoccluded light should illuminate probe');
  phys.addBody(0, 5, 0, 1.0, 0, 0, PHYSICS_BODY_FLAGS.STATIC); // blocker between light and probe
  const shadowIrr = phys.sampleIrradiance([0, 0, 0], 1, true);
  assert.equal(shadowIrr.lum, 0, 'Occluded light should cast shadow onto probe');
});
