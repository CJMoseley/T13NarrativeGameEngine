import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  T13AiSimWasmBridge,
  T13NetWasmBridge,
  T13CoreEcsWasmBridge,
  T13PhysicsWasmBridge,
  T13Gui2dWasmBridge,
  T13VmWasmBridge,
} from '../src/t13ne/wasm/T13RustWasmBridge.js';
import {
  canEjectOnModeMismatch,
  computeHarmonicBoost,
  computeLeaguePoints,
  createEngineerRepairStub,
  createGunnerTargetingStub,
} from '../games/wormhole-racers/rules/wormhole_rules.js';
import { Vigil2DGameRuntime } from '../games/t13-2d-vigil-proto/rules/vigil_2d_runtime.js';

test('Wave 22.1: t13_ai_sim.wasm steering, economy, bracket & faction sim', async () => {
  const ai = await T13AiSimWasmBridge.load();
  const agents = ai.getAgentsView(2);
  agents.set([0, 0, 0, 0, 10, 0, 5, 1, 1, 0, 0, 0, 10, 0, 5, 1]);
  assert.equal(ai.steerBatch(2, 0.1, 2.0, 2.0), 2);
  assert.ok(agents[0] > 0);

  const markets = ai.getMarketsView(1);
  markets.set([100, 100, 50, 100]); // high demand -> price rises
  const idx = ai.economyTick(1, 0.5, 0.5);
  assert.ok(idx > 1.0);

  const seeds = ai.getBracketSeedsView(4);
  seeds.set([100, 10, 50, 50]);
  assert.equal(ai.bracketAdvance(4, 42n), 2);
  assert.equal(ai.getBracketWinnersView(2).length, 2);

  const factions = ai.getFactionsView(1);
  factions.set([10, 5, 0.2, 0.5]);
  assert.equal(ai.factionSimStep(1, 1.0), 1);
  assert.ok(factions[0] > 10);
});

test('Wave 22.1: t13_net.wasm delta snapshots, checksum, role redaction & multi-seat lobby', async () => {
  const net = await T13NetWasmBridge.load();
  const prev = net.getPrevStateView(3);
  const curr = net.getCurrStateView(3);
  prev.fill(0);
  curr.fill(0);
  curr[8] = 5.0; // entity 1 moved
  assert.deepEqual(net.deltaEncode(3, 0.01), [1]);
  assert.deepEqual(net.deltaEncode(3, 0.01), []); // clean after commit

  const c1 = net.snapshotChecksum(3);
  const c2 = net.snapshotChecksum(3);
  assert.equal(c1, c2);

  const masks = net.getEntityMasksView(3);
  masks.set([0b01, 0b10, 0b11]);
  assert.deepEqual(net.redactForRole(3, 0b01), [0, 2]);

  net.lobbyReset();
  assert.equal(net.lobbyAssignSeat(0, 101), 101);
  assert.equal(net.lobbyAssignSeat(0, 202), -1); // duplicate rejected
  net.lobbySetReady(0, true);
  assert.equal(net.lobbyReadyCount(4), 1);
});

test('Wave 22.2: Wormhole Racers key-shift ejection guard & declarative v2 package', () => {
  assert.equal(canEjectOnModeMismatch({ dangerClass: 'standard', instability: 0.2, sharedNotes: 0 }), false);
  assert.equal(canEjectOnModeMismatch({ dangerClass: 'extreme', instability: 0.2, sharedNotes: 0 }), true);
  assert.equal(canEjectOnModeMismatch({ dangerClass: 'standard', instability: 0.9, sharedNotes: 0 }), true);
  assert.equal(canEjectOnModeMismatch({ dangerClass: 'standard', instability: 0.2, sharedNotes: 0, forceBreach: true }), true);
  assert.ok(computeHarmonicBoost(1.0, true) > computeHarmonicBoost(1.0, false));
  assert.equal(computeLeaguePoints(1, 8), 24);
  assert.equal(createEngineerRepairStub().implemented, false);
  assert.equal(createGunnerTargetingStub().implemented, false);

  const manifest = JSON.parse(fs.readFileSync(new URL('../games/wormhole-racers/game.manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.manifestVersion, 2);
  assert.equal(manifest.status, 'pre-playtest-wip');
  const rulesText = fs.readFileSync(new URL('../games/wormhole-racers/rules/wormhole_rules.js', import.meta.url), 'utf8');
  assert.ok(rulesText.split('\n').length < 500);
});

test('Wave 22.3: Minimal 2D top-down T13 mini-game proof runs end-to-end on Rust WASM', async () => {
  const [ecs, physics, gui2d, vm] = await Promise.all([
    T13CoreEcsWasmBridge.load(),
    T13PhysicsWasmBridge.load(),
    T13Gui2dWasmBridge.load(),
    T13VmWasmBridge.load(),
  ]);
  const game = new Vigil2DGameRuntime({ ecs, physics, gui2d, vm });

  // Lens OFF: disguised mimic hidden
  const s1 = game.step(1 / 60, { moveX: 1, moveY: 0 });
  assert.equal(s1.mimicsRevealed, 0);
  assert.ok(s1.patrolSteps > 0);
  assert.equal(s1.hudCount, 4);

  // Lens ON: Thermal-IR reveals mimic
  game.toggleLens();
  const s2 = game.step(1 / 60, { moveX: 1, moveY: 0 });
  assert.equal(s2.mimicsRevealed, 1);
  assert.ok(s2.playerPos[0] > s1.playerPos[0]);
});
