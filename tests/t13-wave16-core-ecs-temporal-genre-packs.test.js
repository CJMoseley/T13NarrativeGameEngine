import test from 'node:test';
import assert from 'node:assert/strict';

import WasmManager from '../src/t13ne/wasm/WasmManager.js';
import {
  T13_SCOPE_TAGS,
  T13_GAME_AXES,
  buildScopeBitmask,
  isScopeAccessible,
  composeGenrePacks,
} from '../src/t13ne/packs/GenrePackRegistry.js';
import T13GameModule from '../src/t13ne/modules/systems/t13ne-game.js';

test('Wave 16.1: t13_core_ecs.wasm generational handles, u128 tags & canonical scopes.json queries', async () => {
  await WasmManager.initializeRust();
  const ecs = WasmManager.rustEngine.ecs;
  assert.ok(ecs, 'WasmManager.rustEngine.ecs must be loaded');

  ecs.reset();
  const eOmni = ecs.spawn(0, 0b101n, 0b10n);
  const eRef = ecs.spawn(3, 0b101n, 0b10n);
  const eDev = ecs.spawn(3, 0b101n, 0b10n);
  ecs.setScope(eOmni, T13_SCOPE_TAGS.omni.id);
  ecs.setScope(eRef, T13_SCOPE_TAGS.ref.id);
  ecs.setScope(eDev, T13_SCOPE_TAGS.dev.id);
  assert.equal(ecs.aliveCount(), 3);
  assert.equal(ecs.getScope(eOmni), T13_SCOPE_TAGS.omni.id);
  assert.equal(ecs.getScope(eRef), T13_SCOPE_TAGS.ref.id);

  // Public query excludes dev (0) and ref (3)
  const publicMask = buildScopeBitmask(['omni', 'multi', 'game']);
  const pubHits = ecs.queryScoped(0b101n, 0b10n, publicMask);
  assert.equal(pubHits.length, 1);
  assert.equal(pubHits[0], eOmni);

  // Generational despawn invalidates stale handle
  assert.equal(ecs.despawn(eRef), true);
  assert.equal(ecs.isAlive(eRef), false);
  assert.equal(ecs.despawn(eRef), false);
  assert.equal(ecs.aliveCount(), 2);
});

test('Wave 16.2: Universal 5-Mode TemporalOrchestrator, Sway Duration quantizer & stun deadlock-breaker', async () => {
  await WasmManager.initializeRust();
  const ecs = WasmManager.rustEngine.ecs;

  // Sway Duration Chi tiers -> ticks
  assert.equal(ecs.swayChiToTicks(0, 60, 6.0), 1);     // Instant = 1 tick
  assert.equal(ecs.swayChiToTicks(3, 60, 6.0), 360);   // Ordeal Round = 6s * 60Hz
  assert.equal(ecs.swayChiToTicks(4, 60, 6.0), 1080);  // Moment = 3 Rounds

  // Distance-to-gait scaling
  assert.equal(ecs.distanceToGait(2, 3.0), 0);  // sneak
  assert.equal(ecs.distanceToGait(5, 3.0), 1);  // walk
  assert.equal(ecs.distanceToGait(10, 3.0), 2); // jog
  assert.equal(ecs.distanceToGait(15, 3.0), 3); // run
  assert.equal(ecs.distanceToGait(25, 3.0), 4); // sprint

  // Opt-in rhythm window
  assert.equal(ecs.rhythmWindowCheck(0.0, 120, 0.11, false), false);
  assert.equal(ecs.rhythmWindowCheck(0.0, 120, 0.11, true), true);
  assert.equal(ecs.rhythmWindowCheck(0.25, 120, 0.11, true), false);

  // FREE_FORM on-demand action turn lifecycle: charge(2) -> active(2) -> recovery(1) -> cooldown(1) -> idle(0)
  const actors = ecs.getActorsView(4);
  actors.fill(0);
  assert.equal(ecs.beginFreeformAction(0, 2, 2, 1, 1), true);
  assert.equal(actors[0], 1); // charging
  assert.equal(ecs.stepActors(1, 2), 1); // enters active
  assert.equal(actors[0], 2);
  ecs.stepActors(1, 2); // enters recovery
  assert.equal(actors[0], 3);
  ecs.stepActors(1, 2); // clears recovery + cooldown -> idle
  assert.equal(actors[0], 0);

  // Stun deadlock-breaker lifts exactly one stun when all party actors are stunned
  actors[0 * 8 + 6] = 1;
  actors[1 * 8 + 6] = 1;
  actors[2 * 8 + 6] = 1;
  const freed = ecs.resolveStunDeadlock(3, 42n);
  assert.ok(freed >= 0 && freed < 3);
  assert.equal(actors[freed * 8 + 6], 0);
  assert.equal(ecs.resolveStunDeadlock(3, 42n), -1); // no longer deadlocked
});

test('Wave 16.3-16.4: Genre/Era/Scope registry, isScopeAccessible & T13NE_Game CRUD', () => {
  assert.equal(T13_GAME_AXES.temporalMode.includes('FREE_FORM'), true);

  // Scope visibility rules
  assert.equal(isScopeAccessible({ scope: 'omni' }, { role: 'player' }), true);
  assert.equal(isScopeAccessible({ scope: 'dev' }, { role: 'player' }), false);
  assert.equal(isScopeAccessible({ scope: 'dev' }, { role: 'author', includeDev: true }), true);
  assert.equal(isScopeAccessible({ scope: 'ref' }, { role: 'player' }), false);
  assert.equal(isScopeAccessible({ scope: 'ref' }, { role: 'referee' }), true);
  assert.equal(isScopeAccessible({ scope: 'location', locationId: 'mansion' }, { locationChain: ['mansion', 'attic'] }), true);
  assert.equal(isScopeAccessible({ scope: 'location', locationId: 'crypt' }, { locationChain: ['mansion', 'attic'] }), false);
  assert.equal(isScopeAccessible({ scope: 'private', ownerId: 'p1' }, { role: 'player', actorId: 'p1' }), true);
  assert.equal(isScopeAccessible({ scope: 'private', ownerId: 'p1' }, { role: 'player', actorId: 'p2' }), false);

  // Omniversal genre + era composition
  const wrProfile = composeGenrePacks(['science-fiction', 'sports'], ['future']);
  assert.equal(wrProfile.requiresSpacePack, true);
  assert.equal(wrProfile.defaultTemporalMode, 'RHYTHM_QUANTIZED_TURN');

  const pmbProfile = composeGenrePacks(['horror', 'weird', 'crime'], ['interbellum']);
  assert.equal(pmbProfile.requiresSpacePack, false);
  assert.equal(pmbProfile.swayPotencyDefault, 'Banal');

  // Game Directory CRUD with Core immutability guard
  const coreGame = T13GameModule.createGame({ name: 'Test Core', type: 'Core', scope: 'omni' });
  assert.equal(T13GameModule.updateGame(coreGame.id, { name: 'Hacked' }).ok, false);
  assert.equal(T13GameModule.deleteGame(coreGame.id).ok, false);

  const dg = T13GameModule.createGame({
    name: 'The Dusk Guard',
    type: 'Campaign',
    genres: ['horror', 'fantasy', 'historical'],
    eras: ['victorian', 'edwardian'],
    scope: 'game',
    axes: { temporalMode: 'CONTINUOUS_INITIATIVE_PACED', presentation: '3D_FIRST_PERSON' },
  });
  assert.equal(T13GameModule.updateGame(dg.id, { playType: 'Realistic' }).ok, true);
  assert.ok(T13GameModule.listGamesByGenre('horror').some((g) => g.id === dg.id));
  assert.ok(T13GameModule.listGamesByEra('victorian').some((g) => g.id === dg.id));
  assert.ok(T13GameModule.listGamesByScope('game').some((g) => g.id === dg.id));

  const manifest = T13GameModule.exportProjectManifest(dg.id);
  assert.equal(manifest.format, 't13project');
  assert.equal(manifest.manifestVersion, 2);
  assert.equal(manifest.genreProfile.requiresSpacePack, false);

  const dup = T13GameModule.duplicateGame(dg.id, 'The Dusk Guard Alt');
  assert.ok(dup && dup.id !== dg.id);
  assert.equal(T13GameModule.deleteGame(dup.id).ok, true);
  assert.equal(T13GameModule.deleteGame(dg.id).ok, true);
  // Cleanup core test entry
  T13GameModule.deleteGame(coreGame.id, { allowCoreDelete: true });
});
