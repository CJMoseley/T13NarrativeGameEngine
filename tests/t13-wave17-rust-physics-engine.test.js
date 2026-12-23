import test from 'node:test';
import assert from 'node:assert/strict';

import WasmManager from '../src/t13ne/wasm/WasmManager.js';
import { UnifiedRustPhysicsEngine, PHYSICS_BODY_FLAGS } from '../src/t13ne/core/UnifiedRustPhysicsEngine.js';

test('Wave 17.1: t13_physics.wasm 3D & 2D rigid bodies, raycast, shapecast & kinematic move', async () => {
  await WasmManager.initializeRust();
  const phys = WasmManager.rustEngine.physics;
  assert.ok(phys, 'WasmManager.rustEngine.physics must be loaded');
  phys.reset();

  // 3D gravity + ground bounce
  const b0 = phys.addBody(0, 1.0, 0, 0.5, 1.0, 0.6, 0);
  assert.equal(phys.bodyCount(), 1);
  let totalCols = 0;
  for (let i = 0; i < 60; i++) totalCols += phys.step3D(0.016, 0, -9.81, 0, 0);
  assert.ok(totalCols > 0, 'Falling body should bounce on ground plane');

  // Raycast hit/miss
  const hit = phys.raycast([0, 10, 0], [0, -1, 0], 50);
  assert.ok(hit && hit.bodyId === b0, 'Downward ray should hit body b0');
  assert.ok(hit.normal[1] > 0.9, 'Top hit normal should point +Y');
  assert.equal(phys.raycast([10, 10, 0], [0, -1, 0], 50), null);

  // Shapecast overlap
  const pos = phys.getPosView(2);
  const overlaps = phys.shapecastSphere([pos[0], pos[1], pos[2]], 1.0);
  assert.equal(overlaps.length, 1);
  assert.equal(overlaps[0], b0);

  // Kinematic move blocked by static body
  phys.addBody(3, 0.5, 0, 0.5, 0, 0.0, PHYSICS_BODY_FLAGS.STATIC);
  const kin = phys.addBody(1.8, 0.5, 0, 0.5, 1.0, 0.0, PHYSICS_BODY_FLAGS.KINEMATIC);
  const contacts = phys.kinematicMove(kin, 0.5, 0, 0);
  assert.ok(contacts >= 1, 'Kinematic move into static body should report contact');

  // 2D wall clamping
  const b2d = phys.addBody(9.5, 0, 0, 0.5, 1.0, 0.8, PHYSICS_BODY_FLAGS.IS_2D);
  phys.setVelocity(b2d, 20, 0, 0);
  const cols2d = phys.step2D(0.1, 0, 0, 20, 20);
  assert.ok(cols2d >= 1, '2D body should bounce off arena wall');
});

test('Wave 17.2-17.3: 6-DOF vehicle, spline-tube, harmonic shield, tethers, lock, bake, portal & pocket', async () => {
  await WasmManager.initializeRust();
  const phys = WasmManager.rustEngine.physics;
  phys.reset();

  // 6-DOF vehicle & max-speed clamp
  const ship = phys.addBody(0, 0, 0, 1.0, 1.0, 0.3, 0);
  const spd = phys.step6DofVehicle(ship, 0.5, 100, 0, 0, 0.05, 30);
  assert.equal(spd, 30, '6-DOF speed should clamp to maxSpeed');

  // Spline-tube wall constraint
  const pos = phys.getPosView(4);
  pos[ship * 3] = 12; // outside tube radius 10
  pos[ship * 3 + 1] = 0;
  const pressure = phys.constrainSplineTube(ship, 0, 0, 0, 10, 20, 0.016);
  assert.ok(pressure > 0, 'Body outside tube should experience positive wall pressure');
  assert.ok(pos[ship * 3] <= 9.01, 'Body should be pushed back inside tube_radius - body_radius');

  // Harmonic shield waveform response (square=3 defends better than overdrive=4)
  const dmgSquare = phys.harmonicShieldResponse(3, 100, 1.0, false);
  const dmgOverdrive = phys.harmonicShieldResponse(4, 100, 1.0, true);
  assert.ok(dmgSquare < dmgOverdrive, 'Square shield should mitigate more damage than overdrive');

  // Tether/harpoon spring pull
  const a = phys.addBody(0, 0, 0, 0.5, 1.0, 0.2, 0);
  const b = phys.addBody(10, 0, 0, 0.5, 1.0, 0.2, 0);
  phys.addTether(a, b, 2.0, 50.0, 1.0);
  assert.equal(phys.stepTethers(0.05), 1);
  const vel = phys.getVelView(4);
  assert.ok(vel[a * 3] > 0 && vel[b * 3] < 0, 'Tether should pull bodies toward each other');

  // Lock & Bake
  assert.equal(phys.lockBody(a, true), true);
  assert.equal(phys.bakeBody(b), true);
  const flags = phys.getFlagsView(4);
  assert.ok((flags[b] & PHYSICS_BODY_FLAGS.BAKED) !== 0);
  assert.equal(phys.lockBody(b, false), true);
  assert.ok((flags[b] & PHYSICS_BODY_FLAGS.STATIC) !== 0, 'Baked body must remain static even after unlock');

  // Portal teleport
  const runner = phys.addBody(0, 5, 0, 0.5, 1.0, 0.2, 0);
  phys.registerPortal([0, 5, 0], 1.5, [50, 5, 50]);
  assert.equal(phys.stepPortals(), 1);
  assert.equal(pos[runner * 3], 50);
  assert.equal(pos[runner * 3 + 2], 50);

  // Non-Euclidean Pocket scale
  phys.registerPocket([20, 0, 0], 5.0, 0.25);
  assert.equal(phys.pocketScaleAt(20, 0, 0), 0.25);
  assert.equal(phys.pocketScaleAt(0, 0, 0), 1.0);
});

test('Wave 17.4: UnifiedRustPhysicsEngine adapter & WasmManager binding', async () => {
  const engine = new UnifiedRustPhysicsEngine({ mode: '3d' });
  await engine.init();
  const obj = engine.addPhysicsObject({ position: [0, 3, 0], radius: 0.5, mass: 1.0 });
  assert.ok(obj && typeof obj.bodyId === 'number');
  assert.equal(engine.applyImpulse(obj, [2, 0, 0]), true);
  engine.update(0.016);
  assert.equal(engine.removePhysicsObject(obj), true);
  engine.dispose();

  const bindings = WasmManager.getPipelineWasmBindings();
  assert.ok(bindings.physics, 'WasmManager must expose physics exports');
});
