/**
 * T13RustWasmBridge.js
 * Zero-dependency loader & typed-array wrapper for:
 *   - t13_rules_wasm.wasm (Wave 13: T1-T6)
 *   - t13_vfx_portrait_wasm.wasm (Wave 14: 14.1-14.4)
 *
 * Uses fetch() in browsers and dynamic process.getBuiltinModule('node:fs')
 * in Node.js so src/t13ne/** contains zero static node:* imports.
 */

const textEncoder = new TextEncoder();

async function loadWasmBytes(fileName) {
  const relUrl = new URL(`./${fileName}`, import.meta.url);
  if (typeof globalThis.process !== 'undefined' && typeof globalThis.process.getBuiltinModule === 'function') {
    const fs = globalThis.process.getBuiltinModule('node:fs');
    const path = globalThis.process.getBuiltinModule('node:path');
    const url = globalThis.process.getBuiltinModule('node:url');
    const filePath = path.resolve(url.fileURLToPath(relUrl));
    return fs.readFileSync(filePath);
  }
  const resp = await fetch(relUrl);
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${fileName}: ${resp.status}`);
  }
  return new Uint8Array(await resp.arrayBuffer());
}

export class T13RulesWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_rules_wasm.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13RulesWasmBridge(instance);
  }

  get memory() {
    return this.exports.memory;
  }

  boonSuperValue(dieSides, mastery = 0) {
    return this.exports.t13_boon_super_value(dieSides >>> 0, mastery >>> 0);
  }

  combineCoopCap(primary, assist, cap) {
    return this.exports.t13_combine_coop_cap(primary, assist, cap);
  }

  monteCarloTestEV(seed, trials, dieSides, boonCount, difficulty) {
    return this.exports.t13_mc_test_ev(BigInt(seed), trials >>> 0, dieSides >>> 0, boonCount >>> 0, difficulty >>> 0);
  }

  getPsychoFacetsView(agentCount = 256) {
    const ptr = this.exports.t13_psycho_facets_ptr();
    return new Float32Array(this.memory.buffer, ptr, agentCount * 8);
  }

  getPsychoMomentumView(agentCount = 256) {
    const ptr = this.exports.t13_psycho_momentum_ptr();
    return new Float32Array(this.memory.buffer, ptr, agentCount * 8);
  }

  psychosocialStepBatch(agentCount, dt, damping = 0.25) {
    return this.exports.t13_psychosocial_step_batch(agentCount >>> 0, dt, damping);
  }

  gematriaCrunch(text) {
    const encoded = textEncoder.encode(String(text));
    const ptr = this.exports.t13_scratch_ptr();
    const view = new Uint8Array(this.memory.buffer, ptr, Math.min(encoded.length, 4096));
    view.set(encoded.subarray(0, view.length));
    return this.exports.t13_gematria_crunch(view.length);
  }

  proficiencyBitsetMatch(actorMask, reqMask) {
    return this.exports.t13_proficiency_bitset_match(BigInt(actorMask), BigInt(reqMask));
  }

  actionRangeBoon(distance, optimalRange, maxRange) {
    return this.exports.t13_action_range_boon(distance, optimalRange, maxRange);
  }

  losHeightfieldCheck(x0, y0, z0, x1, y1, z1, steps = 32, ridgeAmp = 2.0) {
    return this.exports.t13_los_heightfield_check(x0, y0, z0, x1, y1, z1, steps >>> 0, ridgeAmp) === 1;
  }

  getDriftStateView(colonyCount = 128) {
    const ptr = this.exports.t13_drift_state_ptr();
    return new Float32Array(this.memory.buffer, ptr, colonyCount * 6);
  }

  colonialDriftStep(colonyCount, dtYears, isolationFactor = 1.0) {
    return this.exports.t13_colonial_drift_step(colonyCount >>> 0, dtYears, isolationFactor);
  }

  plotPullStep(tension, target, pullStrength, dt) {
    return this.exports.t13_plot_pull_step(tension, target, pullStrength, dt);
  }

  stateHash64(textOrBytes) {
    const bytes = typeof textOrBytes === 'string' ? textEncoder.encode(textOrBytes) : textOrBytes;
    const ptr = this.exports.t13_scratch_ptr();
    const view = new Uint8Array(this.memory.buffer, ptr, Math.min(bytes.length, 4096));
    view.set(bytes.subarray(0, view.length));
    return this.exports.t13_state_hash64(view.length);
  }

  redactVisibilityMask(dataMask, viewerClearanceMask) {
    return this.exports.t13_redact_visibility_mask(BigInt(dataMask), BigInt(viewerClearanceMask));
  }

  // --- Wave 13 Canonical Spec Upgrades ---
  canonicalBoonValue(boon) {
    return this.exports.t13_canonical_boon_value(Number(boon));
  }

  canonicalBoonSuperValue(boon) {
    return this.exports.t13_canonical_boon_super_value(Number(boon));
  }

  canonicalBoonReduced(val, scoreMode = false) {
    return this.exports.t13_canonical_boon_reduced(Number(val), scoreMode ? 1 : 0);
  }

  combineCooperativeBatch(entries = [], { mode = 'adhoc', legacyCap = false } = {}) {
    const n = Math.min(entries.length, 1024);
    if (n === 0) return 0;
    const ptr = this.exports.t13_coop_entries_ptr();
    const buf = new Float64Array(this.memory.buffer, ptr, n * 3);
    for (let i = 0; i < n; i++) {
      const e = entries[i];
      if (typeof e === 'number') {
        buf[i * 3] = e;
        buf[i * 3 + 1] = 0;
        buf[i * 3 + 2] = 1;
      } else if (e && typeof e === 'object') {
        buf[i * 3] = Number(e.boon ?? 0);
        buf[i * 3 + 1] = Number(e.scale ?? 0);
        buf[i * 3 + 2] = Number(e.count ?? 1);
      } else {
        buf[i * 3] = 0;
        buf[i * 3 + 1] = 0;
        buf[i * 3 + 2] = 0;
      }
    }
    return this.exports.t13_combine_cooperative_batch(n >>> 0, mode === 'horde' ? 1 : 0, legacyCap ? 1 : 0);
  }

  monteCarloShoeEV(seed, trials, decks, drawCount, targetScore, profDieSides = 6, shockedLock = false) {
    return this.exports.t13_mc_shoe_test_ev(
      BigInt(seed), trials >>> 0, decks >>> 0, drawCount >>> 0, targetScore >>> 0, profDieSides >>> 0, shockedLock ? 1 : 0
    );
  }

  getPsycho24Views(agentCount = 512) {
    const n = Math.min(agentCount, 512);
    const mem = this.memory.buffer;
    return {
      state: new Float32Array(mem, this.exports.t13_psycho24_state_ptr(), n * 24),
      momentum: new Float32Array(mem, this.exports.t13_psycho24_momentum_ptr(), n * 24),
      locks: new Uint32Array(mem, this.exports.t13_psycho24_locks_ptr(), n),
      nightmare: new Uint8Array(mem, this.exports.t13_psycho24_nightmare_ptr(), n),
    };
  }

  psycho24StepContagion(agentCount, dt, damping = 0.2, contagionRate = 0.15) {
    return this.exports.t13_psycho24_step_contagion(agentCount >>> 0, dt, damping, contagionRate);
  }

  getProfTableView(count = 4096) {
    return new BigUint64Array(this.memory.buffer, this.exports.t13_prof_table_ptr(), Math.min(count, 4096));
  }

  getProfMatchOutView(count = 4096) {
    return new Uint32Array(this.memory.buffer, this.exports.t13_prof_match_out_ptr(), Math.min(count, 4096));
  }

  queryProficiencyTable(profCount, actorFacetMask, requireAll = true) {
    const hits = this.exports.t13_prof_query_bitset(profCount >>> 0, BigInt(actorFacetMask), requireAll ? 1 : 0);
    return new Uint32Array(this.memory.buffer, this.exports.t13_prof_match_out_ptr(), hits);
  }

  gematriaDualReduce(text) {
    const encoded = textEncoder.encode(String(text));
    const ptr = this.exports.t13_scratch_ptr();
    const view = new Uint8Array(this.memory.buffer, ptr, Math.min(encoded.length, 4096));
    view.set(encoded.subarray(0, view.length));
    const packed = this.exports.t13_gematria_dual_reduce(view.length);
    return { primary: (packed >>> 8) & 0xff, secondary: packed & 0xff };
  }

  tacticalSpaceBoon(distanceM, spaceKind = 0, hipFire = false, crawling = false) {
    return this.exports.t13_tactical_space_boon(distanceM, spaceKind >>> 0, hipFire ? 1 : 0, crawling ? 1 : 0);
  }

  galacticConvergenceStep(systemCount, dtYears, kappa = 0.05) {
    return this.exports.t13_galactic_convergence_step(systemCount >>> 0, dtYears, kappa);
  }

  getSessionRecordsView(recordCount = 512) {
    return new BigUint64Array(this.memory.buffer, this.exports.t13_session_records_ptr(), Math.min(recordCount, 512) * 2);
  }

  sessionRedactRecords(recordCount, viewerRoleMask) {
    return this.exports.t13_session_redact_records(recordCount >>> 0, BigInt(viewerRoleMask));
  }
}

export class T13VfxPortraitWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_vfx_portrait_wasm.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13VfxPortraitWasmBridge(instance);
  }

  get memory() {
    return this.exports.memory;
  }

  evaluateElementChain(seed, segments, p0, p1, jitter = 0.5, time = 0.0) {
    const count = this.exports.t13_element_chain_eval(
      BigInt(seed),
      segments >>> 0,
      p0[0], p0[1], p0[2],
      p1[0], p1[1], p1[2],
      jitter,
      time
    );
    const ptr = this.exports.t13_chain_verts_ptr();
    return new Float32Array(this.memory.buffer, ptr, count * 4);
  }

  getParticlesView(count = 1024) {
    const ptr = this.exports.t13_particles_ptr();
    return new Float32Array(this.memory.buffer, ptr, count * 8);
  }

  stepParticleFountain(count, dt, gravity = -9.81, drag = 0.1) {
    return this.exports.t13_particle_fountain_step(count >>> 0, dt, gravity, drag);
  }

  getFractureVertsView(vertCount = 512) {
    const ptr = this.exports.t13_fracture_verts_ptr();
    return new Float32Array(this.memory.buffer, ptr, vertCount * 3);
  }

  applyFractureImpact(vertCount, impactPoint, radius, force) {
    return this.exports.t13_mesh_fracture_impact(
      vertCount >>> 0,
      impactPoint[0], impactPoint[1], impactPoint[2],
      radius,
      force
    );
  }

  getBlendshapesView() {
    const ptr = this.exports.t13_blendshapes_ptr();
    return new Float32Array(this.memory.buffer, ptr, 52);
  }

  stepVtuberViseme(visemeId, emotionId, energy, timeSec, dt) {
    this.exports.t13_vtuber_viseme_step(visemeId >>> 0, emotionId >>> 0, energy, timeSec, dt);
    return this.getBlendshapesView();
  }

  // --- Wave 14 Production Depth Upgrades ---
  evaluateElementChainBatch(descs, seed = 42n, time = 0.0) {
    const count = Math.min(descs.length, 128);
    if (count === 0) return { chainCount: 0, totalVerts: 0, verts: new Float32Array(0) };
    const descPtr = this.exports.t13_batch_chain_descs_ptr();
    const descView = new Float32Array(this.memory.buffer, descPtr, count * 8);
    for (let i = 0; i < count; i++) {
      const d = descs[i];
      const b = i * 8;
      descView[b] = d.start[0];
      descView[b + 1] = d.start[1];
      descView[b + 2] = d.start[2];
      descView[b + 3] = d.end[0];
      descView[b + 4] = d.end[1];
      descView[b + 5] = d.end[2];
      descView[b + 6] = d.jitter ?? 0.4;
      descView[b + 7] = d.segments ?? 12;
    }
    const totalVerts = this.exports.t13_element_chain_eval_batch(count >>> 0, BigInt(seed), time);
    const vertsPtr = this.exports.t13_batch_chain_verts_ptr();
    const verts = new Float32Array(this.memory.buffer, vertsPtr, count * 16 * 4);
    return { chainCount: count, totalVerts, verts };
  }

  getPyroDensityView() {
    return new Float32Array(this.memory.buffer, this.exports.t13_pyro_density_ptr(), 4096);
  }

  getPyroTempView() {
    return new Float32Array(this.memory.buffer, this.exports.t13_pyro_temp_ptr(), 4096);
  }

  injectPyroSphere(center, radius, density = 1.0, temp = 1.5) {
    return this.exports.t13_pyro_inject_sphere(center[0], center[1], center[2], radius, density, temp);
  }

  stepPyroBuoyancy(dt, buoyancy = 1.5, dissipation = 0.08) {
    return this.exports.t13_pyro_step_buoyancy(dt, buoyancy, dissipation);
  }

  getFractureShardsView(count = 64) {
    return new Float32Array(this.memory.buffer, this.exports.t13_fracture_shards_ptr(), Math.min(count, 64) * 8);
  }

  spawnVoronoiFracture(seed, shardCount, impactPoint, force, brittleness = 0.8) {
    return this.exports.t13_voronoi_fracture_spawn(
      BigInt(seed), shardCount >>> 0, impactPoint[0], impactPoint[1], impactPoint[2], force, brittleness
    );
  }

  stepVoronoiShards(shardCount, dt, gravity = -9.81) {
    return this.exports.t13_voronoi_shards_step(shardCount >>> 0, dt, gravity);
  }

  stepVtuberFromAudio(samples, emotionId = 0, timeSec = 0.0, dt = 1 / 60) {
    const n = Math.min(samples.length, 512);
    const audioPtr = this.exports.t13_vtuber_audio_ptr();
    const audioView = new Float32Array(this.memory.buffer, audioPtr, n);
    audioView.set(samples.subarray ? samples.subarray(0, n) : samples.slice(0, n));
    const visemeId = this.exports.t13_vtuber_step_from_audio(n >>> 0, emotionId >>> 0, timeSec, dt);
    return { visemeId, weights: this.getBlendshapesView() };
  }
}

export class T13EngineDodWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_engine_dod.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13EngineDodWasmBridge(instance);
  }

  get memory() {
    return this.exports.memory;
  }

  get maxInstances() {
    return this.exports.max_instances();
  }

  getViews(capacity = this.maxInstances) {
    const mem = this.memory.buffer;
    const cap = Math.min(capacity, this.maxInstances);
    return {
      posX: new Float32Array(mem, this.exports.pos_x_ptr(), cap),
      posY: new Float32Array(mem, this.exports.pos_y_ptr(), cap),
      posZ: new Float32Array(mem, this.exports.pos_z_ptr(), cap),
      rotY: new Float32Array(mem, this.exports.rot_y_ptr(), cap),
      scale: new Float32Array(mem, this.exports.scale_ptr(), cap),
      swayPhase: new Float32Array(mem, this.exports.sway_phase_ptr(), cap),
      boundingRadius: new Float32Array(mem, this.exports.bounding_radius_ptr(), cap),
      matrices: new Float32Array(mem, this.exports.matrices_ptr(), cap * 16),
    };
  }

  updateBatch(startIdx, count, camX, camZ, maxDistSq, time, swayAmp) {
    return this.exports.update_batch(startIdx >>> 0, count >>> 0, camX, camZ, maxDistSq, time, swayAmp);
  }

  updateBatchFrustum(startIdx, count, cam, forward, cosHalfFov, maxDistSq, time, swayAmp) {
    return this.exports.t13_dod_update_batch_frustum(
      startIdx >>> 0, count >>> 0,
      cam[0], cam[1], cam[2],
      forward[0], forward[1], forward[2],
      cosHalfFov, maxDistSq, time, swayAmp
    );
  }
}

export class T13EngineAvatarWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_engine_avatar.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13EngineAvatarWasmBridge(instance);
  }

  get memory() {
    return this.exports.memory;
  }

  tessellateTube(radialSegs, rings, radiusBottom, radiusTop, height, gTorso = 0, gLimb = 0) {
    const vertCount = this.exports.t13_avatar_tessellate_tube(
      radialSegs >>> 0, rings >>> 0, radiusBottom, radiusTop, height, gTorso, gLimb
    );
    const indexCount = Math.max(0, (rings - 1) * radialSegs * 6);
    const verts = new Float32Array(this.memory.buffer, this.exports.t13_avatar_tube_verts_ptr(), vertCount * 8);
    const indices = new Uint32Array(this.memory.buffer, this.exports.t13_avatar_tube_indices_ptr(), indexCount);
    return { vertCount, indexCount, verts, indices };
  }

  getBonesView(boneCount = 128) {
    return new Float32Array(this.memory.buffer, this.exports.t13_avatar_bones_ptr(), boneCount * 16);
  }

  getIbmView(boneCount = 128) {
    return new Float32Array(this.memory.buffer, this.exports.t13_avatar_ibm_ptr(), boneCount * 16);
  }

  applyDimorphismAndIBM(boneCount, gSkel = 0, gTorso = 0, gLimb = 0, gCranio = 0, gLarynx = 0) {
    return this.exports.t13_avatar_apply_dimorphism_and_ibm(
      boneCount >>> 0, gSkel, gTorso, gLimb, gCranio, gLarynx
    );
  }

  getAtlasRectsView(rectCount = 256) {
    return new Uint32Array(this.memory.buffer, this.exports.t13_atlas_rects_ptr(), rectCount * 4);
  }

  packShelfAtlas(rectCount, atlasW, atlasH, padding = 1) {
    return this.exports.t13_atlas_pack_shelf(rectCount >>> 0, atlasW >>> 0, atlasH >>> 0, padding >>> 0);
  }

  getAtlasRgbaView(atlasW = 256, atlasH = 256) {
    return new Uint8Array(this.memory.buffer, this.exports.t13_atlas_rgba_ptr(), atlasW * atlasH * 4);
  }

  paintClamped(atlasW, atlasH, clip, cx, cy, radius, rgba) {
    return this.exports.t13_atlas_paint_clamped(
      atlasW >>> 0, atlasH >>> 0,
      clip[0] >>> 0, clip[1] >>> 0, clip[2] >>> 0, clip[3] >>> 0,
      cx, cy, radius,
      rgba[0] & 255, rgba[1] & 255, rgba[2] & 255, rgba[3] & 255
    );
  }
}

export class T13EngineVoxelSdfWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_engine_voxel_sdf.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13EngineVoxelSdfWasmBridge(instance);
  }

  get memory() {
    return this.exports.memory;
  }

  morton3Encode(x, y, z) {
    return this.exports.t13_morton3_encode(x >>> 0, y >>> 0, z >>> 0);
  }

  setVoxel(x, y, z, solid = 1) {
    return this.exports.t13_svo_set_voxel(x >>> 0, y >>> 0, z >>> 0, solid ? 1 : 0);
  }

  occupancyCount() {
    return this.exports.t13_svo_occupancy_count();
  }

  smin(a, b, k) {
    return this.exports.t13_sdf_smin(a, b, k);
  }

  chamferUnion(a, b, r) {
    return this.exports.t13_sdf_chamfer_union(a, b, r);
  }

  voxelizeCapsule(p0, p1, radius, clearFirst = true) {
    return this.exports.t13_sdf_voxelize_capsule(
      p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], radius, clearFirst ? 1 : 0
    );
  }

  greedyMesh() {
    const quadCount = this.exports.t13_voxel_greedy_mesh();
    const verts = new Float32Array(this.memory.buffer, this.exports.t13_mesh_verts_ptr(), quadCount * 4 * 6);
    return { quadCount, verts };
  }

  dualContourExtract(center, radius) {
    const vertCount = this.exports.t13_sdf_dual_contour_extract(center[0], center[1], center[2], radius);
    const verts = new Float32Array(this.memory.buffer, this.exports.t13_mesh_verts_ptr(), vertCount * 6);
    return { vertCount, verts };
  }
}

export class T13EnginePlanetWfcWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_engine_planet_wfc.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13EnginePlanetWfcWasmBridge(instance);
  }

  get memory() {
    return this.exports.memory;
  }

  getWfcAdjView(tileCount = 64) {
    return new BigUint64Array(this.memory.buffer, this.exports.t13_wfc_adj_ptr(), tileCount);
  }

  getWfcTilesView(cellCount = 1024) {
    return new Uint32Array(this.memory.buffer, this.exports.t13_wfc_tiles_ptr(), cellCount);
  }

  collapseWfc(width, height, tileCount, seed) {
    return this.exports.t13_wfc_collapse(width >>> 0, height >>> 0, tileCount >>> 0, BigInt(seed));
  }

  getHeightfieldView(cellCount = 4096) {
    return new Float32Array(this.memory.buffer, this.exports.t13_heightfield_ptr(), cellCount);
  }

  getErosionDeltaView(cellCount = 4096) {
    return new Float32Array(this.memory.buffer, this.exports.t13_erosion_delta_ptr(), cellCount);
  }

  erodeChunkD8(width, height, iterations, rainRate = 0.2, thermalTalus = 0.1, erosionRate = 0.3) {
    return this.exports.t13_erode_chunk_d8(
      width >>> 0, height >>> 0, iterations >>> 0, rainRate, thermalTalus, erosionRate
    );
  }
}

export class T13EngineAudioDspWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_engine_audio_dsp.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13EngineAudioDspWasmBridge(instance);
  }

  get memory() {
    return this.exports.memory;
  }

  getAudioOutView(sampleCount = 1024) {
    return new Float32Array(this.memory.buffer, this.exports.t13_audio_out_ptr(), sampleCount);
  }

  synthModeBlock(sampleCount, sampleRate, rootHz, ratioNum, ratioDen, phaseIn = 0, gain = 0.5) {
    return this.exports.t13_audio_synth_mode_block(
      sampleCount >>> 0, sampleRate, rootHz, ratioNum >>> 0, ratioDen >>> 0, phaseIn, gain
    );
  }

  euclideanPattern(pulses, steps, rotation = 0) {
    return this.exports.t13_audio_euclidean_pattern(pulses >>> 0, steps >>> 0, rotation >>> 0);
  }

  voiceFxRadioBlock(sampleCount, sampleRate, drive = 2.0, bandHz = 2800.0) {
    return this.exports.t13_audio_voicefx_radio_block(sampleCount >>> 0, sampleRate, drive, bandHz);
  }
}

export async function loadT13RustWasmSuite() {
  const [rules, vfx] = await Promise.all([
    T13RulesWasmBridge.load(),
    T13VfxPortraitWasmBridge.load(),
  ]);
  return { rules, vfx };
}

export class T13CoreEcsWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_core_ecs.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13CoreEcsWasmBridge(instance);
  }

  get memory() {
    return this.exports.memory;
  }

  reset() {
    this.exports.t13_ecs_reset();
  }

  spawn(origin = 0, tagsLo = 0n, tagsHi = 0n) {
    return this.exports.t13_ecs_spawn(origin >>> 0, BigInt(tagsLo), BigInt(tagsHi));
  }

  despawn(handle) {
    return this.exports.t13_ecs_despawn(handle >>> 0) === 1;
  }

  isAlive(handle) {
    return this.exports.t13_ecs_is_alive(handle >>> 0) === 1;
  }

  aliveCount() {
    return this.exports.t13_ecs_alive_count();
  }

  setScope(handle, scopeId) {
    return this.exports.t13_ecs_set_scope(handle >>> 0, scopeId >>> 0) === 1;
  }

  getScope(handle) {
    return this.exports.t13_ecs_get_scope(handle >>> 0);
  }

  setTags(handle, tagsLo, tagsHi = 0n) {
    return this.exports.t13_ecs_set_tags(handle >>> 0, BigInt(tagsLo), BigInt(tagsHi)) === 1;
  }

  hasAllTags(handle, reqLo, reqHi = 0n) {
    return this.exports.t13_ecs_has_all_tags(handle >>> 0, BigInt(reqLo), BigInt(reqHi)) === 1;
  }

  queryTags(reqLo, reqHi = 0n, originFilter = -1) {
    const hits = this.exports.t13_ecs_query_tags(BigInt(reqLo), BigInt(reqHi), originFilter | 0);
    return new Uint32Array(this.memory.buffer, this.exports.t13_ecs_query_out_ptr(), hits);
  }

  queryScoped(reqLo, reqHi = 0n, allowedScopeMask = 0x3ff) {
    const hits = this.exports.t13_ecs_query_scoped(BigInt(reqLo), BigInt(reqHi), allowedScopeMask >>> 0);
    return new Uint32Array(this.memory.buffer, this.exports.t13_ecs_query_out_ptr(), hits);
  }

  getTransformsView(count = 4096) {
    return new Float32Array(this.memory.buffer, this.exports.t13_ecs_transforms_ptr(), Math.min(count, 4096) * 8);
  }

  swayChiToTicks(chiTier, tickHz = 60, roundSec = 6.0) {
    return this.exports.t13_sway_chi_to_ticks(chiTier >>> 0, tickHz >>> 0, roundSec);
  }

  distanceToGait(distanceM, sliceSec = 3.0) {
    return this.exports.t13_distance_to_gait(distanceM, sliceSec);
  }

  rhythmWindowCheck(timeSec, bpm = 140, windowSec = 0.11, enabled = true) {
    return this.exports.t13_rhythm_window_check(timeSec, bpm, windowSec, enabled ? 1 : 0) === 1;
  }

  getActorsView(actorCount = 256) {
    return new Uint32Array(this.memory.buffer, this.exports.t13_temporal_actors_ptr(), Math.min(actorCount, 256) * 8);
  }

  beginFreeformAction(actorIdx, chargeTicks, activeTicks, recoveryTicks, cooldownTicks) {
    return this.exports.t13_temporal_begin_freeform_action(
      actorIdx >>> 0, chargeTicks >>> 0, activeTicks >>> 0, recoveryTicks >>> 0, cooldownTicks >>> 0
    ) === 1;
  }

  stepActors(actorCount, ticks = 1) {
    return this.exports.t13_temporal_step_actors(actorCount >>> 0, ticks >>> 0);
  }

  resolveStunDeadlock(partyCount, seed = 1337n) {
    return this.exports.t13_temporal_resolve_stun_deadlock(partyCount >>> 0, BigInt(seed));
  }
}

export class T13PhysicsWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_physics.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13PhysicsWasmBridge(instance);
  }

  get memory() {
    return this.exports.memory;
  }

  reset() { this.exports.t13_phys_reset(); }
  getPosView(count = 1024) { return new Float32Array(this.memory.buffer, this.exports.t13_phys_pos_ptr(), Math.min(count, 1024) * 3); }
  getVelView(count = 1024) { return new Float32Array(this.memory.buffer, this.exports.t13_phys_vel_ptr(), Math.min(count, 1024) * 3); }
  getFlagsView(count = 1024) { return new Uint32Array(this.memory.buffer, this.exports.t13_phys_flags_ptr(), Math.min(count, 1024)); }
  getRayHitView() { return new Float32Array(this.memory.buffer, this.exports.t13_phys_ray_hit_ptr(), 7); }

  addBody(x, y, z, radius = 0.5, mass = 1.0, restitution = 0.4, flags = 0) {
    return this.exports.t13_phys_add_body(x, y, z, radius, mass, restitution, flags >>> 0);
  }
  removeBody(id) { return this.exports.t13_phys_remove_body(id >>> 0) === 1; }
  bodyCount() { return this.exports.t13_phys_body_count(); }
  applyImpulse(id, ix, iy, iz) { return this.exports.t13_phys_apply_impulse(id >>> 0, ix, iy, iz) === 1; }
  setVelocity(id, vx, vy, vz) { return this.exports.t13_phys_set_velocity(id >>> 0, vx, vy, vz) === 1; }
  step3D(dt, gx = 0, gy = -9.81, gz = 0, groundY = 0) { return this.exports.t13_phys_step_3d(dt, gx, gy, gz, groundY); }
  step2D(dt, gx = 0, gy = 0, boundsW = 100, boundsH = 100) { return this.exports.t13_phys_step_2d(dt, gx, gy, boundsW, boundsH); }

  raycast(origin, dir, maxDist = 1000) {
    const id = this.exports.t13_phys_raycast(origin[0], origin[1], origin[2], dir[0], dir[1], dir[2], maxDist);
    if (id < 0) return null;
    const h = this.getRayHitView();
    return { bodyId: id, t: h[0], point: [h[1], h[2], h[3]], normal: [h[4], h[5], h[6]] };
  }

  shapecastSphere(center, radius) {
    const count = this.exports.t13_phys_shapecast_sphere(center[0], center[1], center[2], radius);
    return new Uint32Array(this.memory.buffer, this.exports.t13_phys_overlap_out_ptr(), count);
  }

  kinematicMove(id, dx, dy, dz) { return this.exports.t13_phys_kinematic_move(id >>> 0, dx, dy, dz); }
  step6DofVehicle(id, dt, tx, ty, tz, drag = 0.1, maxSpeed = 500) {
    return this.exports.t13_phys_step_6dof_vehicle(id >>> 0, dt, tx, ty, tz, drag, maxSpeed);
  }
  constrainSplineTube(id, cx, cy, cz, tubeRadius, wallStiffness = 20, dt = 0.016) {
    return this.exports.t13_phys_constrain_spline_tube(id >>> 0, cx, cy, cz, tubeRadius, wallStiffness, dt);
  }
  harmonicShieldResponse(waveformId, impactSpeed, harmonyScore = 1.0, overdrive = false) {
    return this.exports.t13_phys_harmonic_shield_response(waveformId >>> 0, impactSpeed, harmonyScore, overdrive ? 1 : 0);
  }
  addTether(bodyA, bodyB, restLen, stiffness = 20, damping = 1.0) {
    return this.exports.t13_phys_add_tether(bodyA >>> 0, bodyB >>> 0, restLen, stiffness, damping);
  }
  stepTethers(dt) { return this.exports.t13_phys_step_tethers(dt); }
  lockBody(id, locked = true) { return this.exports.t13_phys_lock_body(id >>> 0, locked ? 1 : 0) === 1; }
  bakeBody(id) { return this.exports.t13_phys_bake_body(id >>> 0) === 1; }
  registerPortal(a, radius, b) {
    return this.exports.t13_phys_register_portal(a[0], a[1], a[2], radius, b[0], b[1], b[2]);
  }
  stepPortals() { return this.exports.t13_phys_step_portals(); }
  registerPocket(extCenter, extRadius, scaleRatio) {
    return this.exports.t13_phys_register_pocket(extCenter[0], extCenter[1], extCenter[2], extRadius, scaleRatio);
  }
  pocketScaleAt(x, y, z) { return this.exports.t13_phys_pocket_scale_at(x, y, z); }

  // --- Wave 17B Multi-Physics Expansion (17.5-17.10) ---
  getSoftNodesView(count = 512) { return new Float32Array(this.memory.buffer, this.exports.t13_soft_nodes_ptr(), Math.min(count, 512) * 8); }
  addSoftConstraint(idx, a, b, restLen, compliance = 0.001) { return this.exports.t13_soft_add_constraint(idx >>> 0, a >>> 0, b >>> 0, restLen, compliance) === 1; }
  getSoftRestLen(idx) { return this.exports.t13_soft_get_rest_len(idx >>> 0); }
  stepSoftXpbd(nodeCount, constraintCount, dt, substeps = 4, gravity = [0, -9.81, 0], groundY = 0, yieldStrain = 0.25, plasticCreep = 0.0) {
    return this.exports.t13_soft_step_xpbd(
      nodeCount >>> 0, constraintCount >>> 0, dt, substeps >>> 0,
      gravity[0], gravity[1], gravity[2], groundY, yieldStrain, plasticCreep
    );
  }

  addRagdollJoint(idx, parentId, childId, boneLen, cosMaxAngle = 0.5, damping = 0.2, refAxis = [0, -1, 0]) {
    return this.exports.t13_ragdoll_add_joint(
      idx >>> 0, parentId >>> 0, childId >>> 0, boneLen, cosMaxAngle, damping,
      refAxis[0], refAxis[1], refAxis[2]
    ) === 1;
  }
  stepRagdoll(jointCount, dt = 0.016, iterations = 4) { return this.exports.t13_ragdoll_step(jointCount >>> 0, dt, iterations >>> 0); }

  getIkChainView(jointCount = 32) { return new Float32Array(this.memory.buffer, this.exports.t13_ik_chain_ptr(), Math.min(jointCount, 32) * 3); }
  solveTwoBoneIk(root, len1, len2, target, pole = [0, 0, 1]) {
    return this.exports.t13_ik_solve_two_bone(
      root[0], root[1], root[2], len1, len2,
      target[0], target[1], target[2],
      pole[0], pole[1], pole[2]
    );
  }
  solveFabrikIk(jointCount, target, iterations = 12, tolerance = 0.001) {
    return this.exports.t13_ik_solve_fabrik(jointCount >>> 0, target[0], target[1], target[2], iterations >>> 0, tolerance);
  }

  getMuscleJointsView(count = 128) { return new Float32Array(this.memory.buffer, this.exports.t13_muscle_joints_ptr(), Math.min(count, 128) * 8); }
  stepMuscleBatch(jointCount, dt, inertia = 1.0, neuralExcitation = 1.0) {
    return this.exports.t13_muscle_step_batch(jointCount >>> 0, dt, inertia, neuralExcitation);
  }

  applyFluidBuoyancy(bodyId, waterLevelY, fluidDensity = 1.0, bodyVolume = 1.0, dragCoeff = 0.5, current = [0, 0], dt = 0.016) {
    return this.exports.t13_fluid_apply_buoyancy(bodyId >>> 0, waterLevelY, fluidDensity, bodyVolume, dragCoeff, current[0], current[1], dt);
  }
  getWaterHeightView() { return new Float32Array(this.memory.buffer, this.exports.t13_water_height_ptr(), 1024); }
  resetWater() { this.exports.t13_water_reset(); }
  disturbWater(gx, gy, radius, impulse) { return this.exports.t13_water_disturb(gx, gy, radius, impulse); }
  stepWaterWaves(dt = 0.016, waveSpeed = 4.0, damping = 0.2) { return this.exports.t13_water_step_waves(dt, waveSpeed, damping); }

  getOpticsOutView() { return new Float32Array(this.memory.buffer, this.exports.t13_optics_out_ptr(), 8); }
  getOpticsLightsView(count = 64) { return new Float32Array(this.memory.buffer, this.exports.t13_optics_lights_ptr(), Math.min(count, 64) * 8); }
  fresnelSchlick(cosTheta, n1 = 1.0, n2 = 1.333) { return this.exports.t13_optics_fresnel_schlick(cosTheta, n1, n2); }
  snellRefract(incident, normal, n1 = 1.0, n2 = 1.333) {
    const ok = this.exports.t13_optics_snell_refract(incident[0], incident[1], incident[2], normal[0], normal[1], normal[2], n1, n2);
    if (!ok) return null;
    const out = this.getOpticsOutView();
    return [out[0], out[1], out[2]];
  }
  beerLambert(intensity, absorptionCoeff, distance) { return this.exports.t13_optics_beer_lambert(intensity, absorptionCoeff, distance); }
  sampleIrradiance(point, lightCount, checkOcclusion = true) {
    const lum = this.exports.t13_optics_sample_irradiance(point[0], point[1], point[2], lightCount >>> 0, checkOcclusion ? 1 : 0);
    const out = this.getOpticsOutView();
    return { lum, r: out[1], g: out[2], b: out[3] };
  }
}

export class T13AudioWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_audio.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13AudioWasmBridge(instance);
  }

  get memory() { return this.exports.memory; }

  getPartialsView(count = 64) { return new Float32Array(this.memory.buffer, this.exports.t13_audio_partials_ptr(), Math.min(count, 64) * 3); }
  getTableView(len = 2048) { return new Float32Array(this.memory.buffer, this.exports.t13_audio_table_ptr(), Math.min(len, 2048)); }
  getMonoInView(count = 1024) { return new Float32Array(this.memory.buffer, this.exports.t13_audio_mono_in_ptr(), Math.min(count, 1024)); }
  getStereoOutView(frames = 1024) { return new Float32Array(this.memory.buffer, this.exports.t13_audio_stereo_out_ptr(), Math.min(frames, 1024) * 2); }
  getSpatialTelemetry() { return new Float32Array(this.memory.buffer, this.exports.t13_audio_spatial_telemetry_ptr(), 8); }
  getEarsPositions() { return new Float32Array(this.memory.buffer, this.exports.t13_audio_ears_ptr(), 6); }
  getBusBufView(busId, frames = 1024) { return new Float32Array(this.memory.buffer, this.exports.t13_audio_bus_buf_ptr(busId >>> 0), Math.min(frames, 1024) * 2); }
  getBusGainsView() { return new Float32Array(this.memory.buffer, this.exports.t13_audio_bus_gains_ptr(), 6); }

  bakeFourier(partialCount, tableLen = 2048) { return this.exports.t13_audio_fourier_bake(partialCount >>> 0, tableLen >>> 0); }
  analyzeFourierDft(sampleCount, maxPartials = 32) { return this.exports.t13_audio_fourier_analyze_dft(sampleCount >>> 0, maxPartials >>> 0); }
  sampleFourierBlock(sampleCount, sampleRate, freqHz, tableLen = 2048, phaseIn = 0, gain = 1.0) {
    return this.exports.t13_audio_fourier_sample_block(sampleCount >>> 0, sampleRate, freqHz, tableLen >>> 0, phaseIn, gain);
  }

  setListenerHead(headPos, fwd, up, earSpacing = 0.18, vel = [0, 0, 0]) {
    this.exports.t13_audio_set_listener_head(
      headPos[0], headPos[1], headPos[2],
      fwd[0], fwd[1], fwd[2],
      up[0], up[1], up[2],
      earSpacing,
      vel[0], vel[1], vel[2]
    );
  }

  spatializeStereoBlock(sampleCount, sampleRate, sourcePos, sourceVel = [0, 0, 0], speedOfSound = 343.0) {
    return this.exports.t13_audio_spatialize_stereo_block(
      sampleCount >>> 0, sampleRate,
      sourcePos[0], sourcePos[1], sourcePos[2],
      sourceVel[0], sourceVel[1], sourceVel[2],
      speedOfSound
    );
  }

  mixBusesStereo(sampleCount, sampleRate = 48000, reverbWet = 0.15, eqTilt = 0.0) {
    return this.exports.t13_audio_mix_buses_stereo(sampleCount >>> 0, sampleRate, reverbWet, eqTilt);
  }

  noiseClear() { this.exports.t13_audio_noise_clear(); }
  noiseEmit(pos, loudnessDb, sourceId, factionId = 0) {
    return this.exports.t13_audio_noise_emit(pos[0], pos[1], pos[2], loudnessDb, sourceId >>> 0, factionId >>> 0);
  }
  noiseQueryLoudest(listenerPos, minAudibleDb = 20, ignoreFaction = -1) {
    return this.exports.t13_audio_noise_query_loudest(listenerPos[0], listenerPos[1], listenerPos[2], minAudibleDb, ignoreFaction | 0);
  }

  adaptiveModeStep(sampleCount, sampleRate, rootHz, tension = 0.5, instability = 0.0, phaseIn = 0.0) {
    return this.exports.t13_audio_adaptive_mode_step(sampleCount >>> 0, sampleRate, rootHz, tension, instability, phaseIn);
  }

  voiceFxFormantBlock(sampleCount, sampleRate = 48000, drive = 2.0, bandHz = 2800.0) {
    return this.exports.t13_audio_voicefx_formant_block(sampleCount >>> 0, sampleRate, drive, bandHz);
  }
}

export class T13Gui2dWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_2d_gui.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13Gui2dWasmBridge(instance);
  }

  get memory() { return this.exports.memory; }

  reset() { this.exports.t13_gui_reset(); }

  getLayoutInView(count = 512) {
    return new Float32Array(this.memory.buffer, this.exports.t13_gui_layout_in_ptr(), Math.min(count, 512) * 12);
  }

  getAnimInView(count = 512) {
    return new Float32Array(this.memory.buffer, this.exports.t13_gui_anim_in_ptr(), Math.min(count, 512) * 8);
  }

  getRectOutView(count = 512) {
    return new Float32Array(this.memory.buffer, this.exports.t13_gui_rect_out_ptr(), Math.min(count, 512) * 10);
  }

  layoutAndAnimate(nodeCount, viewportW, viewportH, timeSec, dt = 1 / 60) {
    return this.exports.t13_gui_layout_and_animate(nodeCount >>> 0, viewportW, viewportH, timeSec, dt);
  }

  hitTest(nodeCount, px, py) {
    return this.exports.t13_gui_hit_test(nodeCount >>> 0, px, py);
  }

  getSprites2dView(count = 1024) {
    return new Float32Array(this.memory.buffer, this.exports.t13_2d_sprites_ptr(), Math.min(count, 1024) * 8);
  }

  stepSpritesAndCull(spriteCount, dt, camX, camY, viewW, viewH) {
    const visibleCount = this.exports.t13_2d_step_sprites_and_cull(
      spriteCount >>> 0, dt, camX, camY, viewW, viewH
    );
    return new Uint32Array(this.memory.buffer, this.exports.t13_2d_visible_sprites_ptr(), visibleCount);
  }

  tilemapVisibleBounds(camX, camY, viewW, viewH, tileSize, mapW, mapH) {
    const ptr = this.exports.t13_2d_tilemap_visible_bounds(
      camX, camY, viewW, viewH, tileSize, mapW >>> 0, mapH >>> 0
    );
    const v = new Int32Array(this.memory.buffer, ptr, 4);
    return { minX: v[0], minY: v[1], maxX: v[2], maxY: v[3] };
  }
}

export class T13VmWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_vm.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13VmWasmBridge(instance);
  }

  get memory() { return this.exports.memory; }

  // --- VM Buffers & Execution ---
  getOpcodesView(len = 2048) { return new Uint8Array(this.memory.buffer, this.exports.t13_vm_opcodes_ptr(), Math.min(len, 2048)); }
  getArgsView(len = 2048) { return new Float32Array(this.memory.buffer, this.exports.t13_vm_args_ptr(), Math.min(len, 2048)); }
  getRegsView() { return new Float32Array(this.memory.buffer, this.exports.t13_vm_regs_ptr(), 32); }
  getRamView(len = 1024) { return new Float32Array(this.memory.buffer, this.exports.t13_vm_ram_ptr(), Math.min(len, 1024)); }
  getWorldView() { return new Float32Array(this.memory.buffer, this.exports.t13_vm_world_ptr(), 64); }
  getTermInView() { return new Float32Array(this.memory.buffer, this.exports.t13_vm_term_in_ptr(), 64); }
  getTermOutView() { return new Float32Array(this.memory.buffer, this.exports.t13_vm_term_out_ptr(), 64); }
  getCmdOutView(count = 64) { return new Float32Array(this.memory.buffer, this.exports.t13_vm_cmd_out_ptr(), Math.min(count, 64) * 4); }

  opcodeCount() { return this.exports.t13_vm_opcode_count(); }
  reset(seed = 0x9e3779b97f4a7c15n) { this.exports.t13_vm_reset(BigInt(seed)); }
  exec(codeLen, maxSteps = 10000) { return this.exports.t13_vm_exec(codeLen >>> 0, maxSteps >>> 0); }
  stackTop() { return this.exports.t13_vm_stack_top(); }
  cmdCount() { return this.exports.t13_vm_cmd_count(); }

  // --- AI Sensory Probes & MLP ---
  getAiEntitiesView(count = 256) { return new Float32Array(this.memory.buffer, this.exports.t13_ai_entities_ptr(), Math.min(count, 256) * 8); }
  getAiProbeOutView(rays = 64) { return new Float32Array(this.memory.buffer, this.exports.t13_ai_probe_out_ptr(), Math.min(rays, 64) * 8); }
  getAiNnInView(len = 256) { return new Float32Array(this.memory.buffer, this.exports.t13_ai_nn_in_ptr(), Math.min(len, 256)); }
  getAiNnWeightsView(len = 4096) { return new Float32Array(this.memory.buffer, this.exports.t13_ai_nn_weights_ptr(), Math.min(len, 4096)); }
  getAiNnBiasView(len = 128) { return new Float32Array(this.memory.buffer, this.exports.t13_ai_nn_bias_ptr(), Math.min(len, 128)); }
  getAiNnOutView(len = 128) { return new Float32Array(this.memory.buffer, this.exports.t13_ai_nn_out_ptr(), Math.min(len, 128)); }

  probeScan(entityCount, ox, oy, oz, headingRad, fovRad, maxRange, numRays) {
    return this.exports.t13_ai_probe_scan(entityCount >>> 0, ox, oy, oz, headingRad, fovRad, maxRange, numRays >>> 0);
  }
  mlpForward(inDim, outDim, activationId = 0) {
    return this.exports.t13_ai_mlp_forward(inDim >>> 0, outDim >>> 0, activationId >>> 0);
  }

  // --- Navigation: Grid A*, Graph A*, Flow Field ---
  getNavGridCostView(cells = 4096) { return new Float32Array(this.memory.buffer, this.exports.t13_nav_grid_cost_ptr(), Math.min(cells, 4096)); }
  getNavPathOutView(len = 512) { return new Uint32Array(this.memory.buffer, this.exports.t13_nav_path_out_ptr(), Math.min(len, 512) * 2); }
  getFlowVecOutView(cells = 4096) { return new Float32Array(this.memory.buffer, this.exports.t13_flow_vec_out_ptr(), Math.min(cells, 4096) * 2); }
  getNavGraphCoordsView(nodes = 256) { return new Float32Array(this.memory.buffer, this.exports.t13_nav_graph_coords_ptr(), Math.min(nodes, 256) * 3); }
  getNavGraphEdgesView(nodes = 256) { return new Float32Array(this.memory.buffer, this.exports.t13_nav_graph_edges_ptr(), Math.min(nodes, 256) * 16); }
  getNavGraphPathOutView(nodes = 256) { return new Uint32Array(this.memory.buffer, this.exports.t13_nav_graph_path_out_ptr(), Math.min(nodes, 256)); }
  getGraphNodeTagsView(nodes = 256) { return new Uint32Array(this.memory.buffer, this.exports.t13_graph_node_tags_ptr(), Math.min(nodes, 256)); }

  astarGrid(w, h, sx, sy, gx, gy, allowDiag = false) {
    return this.exports.t13_nav_astar_grid(w >>> 0, h >>> 0, sx >>> 0, sy >>> 0, gx >>> 0, gy >>> 0, allowDiag ? 1 : 0);
  }
  astarGraph(nodeCount, startNode, goalNode) {
    return this.exports.t13_nav_astar_graph(nodeCount >>> 0, startNode >>> 0, goalNode >>> 0);
  }
  flowField(w, h, gx, gy) {
    return this.exports.t13_nav_flow_field(w >>> 0, h >>> 0, gx >>> 0, gy >>> 0);
  }

  // --- Multi-Cycle & Ephemeris ---
  getCyclesCfgView(count = 16) { return new Float32Array(this.memory.buffer, this.exports.t13_cycles_cfg_ptr(), Math.min(count, 16) * 6); }
  getCyclesOutView(count = 16) { return new Float32Array(this.memory.buffer, this.exports.t13_cycles_out_ptr(), Math.min(count, 16) * 4); }
  evalCycleSystem(timeDays, cycleCount, poolCoeff, poolExp, interferenceTriggerCount = 0, activeThreshold = 0.0) {
    return this.exports.t13_cycle_eval_system(timeDays, cycleCount >>> 0, poolCoeff, poolExp, interferenceTriggerCount >>> 0, activeThreshold);
  }
  diurnalAltitude(latRad, declRad, hourAngleRad) { return this.exports.t13_ephemeris_diurnal_altitude(latRad, declRad, hourAngleRad); }
  planetaryHour(weekday, hourIdx) { return this.exports.t13_ephemeris_planetary_hour(weekday >>> 0, hourIdx >>> 0); }

  // --- Isomorphic Field, Delta-Buffer, Slime-Mold & Irregular WFC ---
  deltaClear() { this.exports.t13_field_delta_clear(); }
  deltaAdd(x, y, z, radius, deltaVal) { return this.exports.t13_field_delta_add(x, y, z, radius, deltaVal); }
  evalIsomorphicField(seed, x, y, z) { return this.exports.t13_field_eval_isomorphic(BigInt(seed), x, y, z); }
  getPheromoneGridView(cells = 4096) { return new Float32Array(this.memory.buffer, this.exports.t13_pheromone_grid_ptr(), Math.min(cells, 4096)); }
  getCompactionGridView(cells = 4096) { return new Float32Array(this.memory.buffer, this.exports.t13_compaction_grid_ptr(), Math.min(cells, 4096)); }
  getSlimeAgentsView(count = 256) { return new Float32Array(this.memory.buffer, this.exports.t13_slime_agents_ptr(), Math.min(count, 256) * 4); }
  slimeMoldStep(w, h, agentCount, dt, deposit = 0.5, decay = 0.05, diffuse = 0.15) {
    return this.exports.t13_field_slime_mold_step(w >>> 0, h >>> 0, agentCount >>> 0, dt, deposit, decay, diffuse);
  }
  getWfcGraphAdjView(nodes = 128) { return new Int32Array(this.memory.buffer, this.exports.t13_wfc_graph_adj_ptr(), Math.min(nodes, 128) * 8); }
  getWfcStateRulesView(states = 64) { return new BigUint64Array(this.memory.buffer, this.exports.t13_wfc_state_rules_ptr(), Math.min(states, 64)); }
  getWfcCollapseOutView(nodes = 128) { return new Int32Array(this.memory.buffer, this.exports.t13_wfc_collapse_out_ptr(), Math.min(nodes, 128)); }
  collapseIrregularGraphWfc(nodeCount, stateCount, gridWeight = 0.5, seed = 42n) {
    return this.exports.t13_wfc_irregular_graph_collapse(nodeCount >>> 0, stateCount >>> 0, gridWeight, BigInt(seed));
  }

  // --- Graph Mutator & Multi-Spectrum Signatures ---
  mutateGraphRegion(nodeCount, sourceNode, maxHops, costScale, tagOrMask, sealEdges = false) {
    return this.exports.t13_graph_mutate_region(nodeCount >>> 0, sourceNode >>> 0, maxHops >>> 0, costScale, tagOrMask >>> 0, sealEdges ? 1 : 0);
  }
  getSigMasksView(count = 128) { return new Uint32Array(this.memory.buffer, this.exports.t13_sig_masks_ptr(), Math.min(count, 128)); }
  getSigParamsView(count = 128) { return new Float32Array(this.memory.buffer, this.exports.t13_sig_params_ptr(), Math.min(count, 128) * 3); }
  getSigDetectOutView(count = 128) { return new Float32Array(this.memory.buffer, this.exports.t13_sig_detect_out_ptr(), Math.min(count, 128)); }
  evaluateSignatures(entityCount, observerMask, observerSensitivity = 1.0) {
    return this.exports.t13_signature_evaluate(entityCount >>> 0, observerMask >>> 0, observerSensitivity);
  }
}

export class T13AiSimWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_ai_sim.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13AiSimWasmBridge(instance);
  }

  get memory() { return this.exports.memory; }
  getAgentsView(count = 64) { return new Float32Array(this.memory.buffer, this.exports.t13_aisim_agents_ptr(), Math.min(count, 64) * 8); }
  getSteerOutView(count = 64) { return new Float32Array(this.memory.buffer, this.exports.t13_aisim_steer_out_ptr(), Math.min(count, 64) * 4); }
  getMarketsView(count = 64) { return new Float32Array(this.memory.buffer, this.exports.t13_aisim_markets_ptr(), Math.min(count, 64) * 4); }
  getBracketSeedsView(count = 64) { return new Float32Array(this.memory.buffer, this.exports.t13_aisim_bracket_seeds_ptr(), Math.min(count, 64)); }
  getBracketWinnersView(count = 32) { return new Uint32Array(this.memory.buffer, this.exports.t13_aisim_bracket_winners_ptr(), Math.min(count, 32)); }
  getFactionsView(count = 32) { return new Float32Array(this.memory.buffer, this.exports.t13_aisim_factions_ptr(), Math.min(count, 32) * 4); }

  steerBatch(agentCount, dt, sepWeight = 2.0, arriveRadius = 2.0) {
    return this.exports.t13_aisim_steer_batch(agentCount >>> 0, dt, sepWeight, arriveRadius);
  }
  economyTick(count, elasticity = 0.5, damping = 0.3) {
    return this.exports.t13_aisim_economy_tick(count >>> 0, elasticity, damping);
  }
  bracketAdvance(entrantCount, seed = 42n) {
    return this.exports.t13_aisim_bracket_advance(entrantCount >>> 0, BigInt(seed));
  }
  factionSimStep(count, dt = 1.0) {
    return this.exports.t13_aisim_faction_sim_step(count >>> 0, dt);
  }
}

export class T13NetWasmBridge {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
  }

  static async load() {
    const bytes = await loadWasmBytes('t13_net.wasm');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new T13NetWasmBridge(instance);
  }

  get memory() { return this.exports.memory; }
  getPrevStateView(count = 256) { return new Float32Array(this.memory.buffer, this.exports.t13_net_prev_state_ptr(), Math.min(count, 256) * 8); }
  getCurrStateView(count = 256) { return new Float32Array(this.memory.buffer, this.exports.t13_net_curr_state_ptr(), Math.min(count, 256) * 8); }
  getDeltaIdsView(count = 256) { return new Uint32Array(this.memory.buffer, this.exports.t13_net_delta_ids_ptr(), Math.min(count, 256)); }
  getEntityMasksView(count = 256) { return new Uint32Array(this.memory.buffer, this.exports.t13_net_entity_masks_ptr(), Math.min(count, 256)); }
  getVisibleIdsView(count = 256) { return new Uint32Array(this.memory.buffer, this.exports.t13_net_visible_ids_ptr(), Math.min(count, 256)); }

  deltaEncode(entityCount, epsilon = 1e-4) {
    const n = this.exports.t13_net_delta_encode(entityCount >>> 0, epsilon);
    return Array.from(this.getDeltaIdsView(n));
  }
  snapshotChecksum(entityCount) { return this.exports.t13_net_snapshot_checksum(entityCount >>> 0); }
  redactForRole(entityCount, viewerRoleMask) {
    const n = this.exports.t13_net_redact_for_role(entityCount >>> 0, viewerRoleMask >>> 0);
    return Array.from(this.getVisibleIdsView(n));
  }
  lobbyReset() { this.exports.t13_net_lobby_reset(); }
  lobbyAssignSeat(seatIdx, peerId) { return this.exports.t13_net_lobby_assign_seat(seatIdx >>> 0, peerId | 0); }
  lobbySetReady(seatIdx, ready) { return this.exports.t13_net_lobby_set_ready(seatIdx >>> 0, ready ? 1 : 0); }
  lobbyReadyCount(seatCount = 32) { return this.exports.t13_net_lobby_ready_count(seatCount >>> 0); }
}

export async function loadT13EngineWasmSuite() {
  const [ecs, physics, audio, gui2d, vm, aiSim, net, dod, avatar, voxelSdf, planetWfc, audioDsp] = await Promise.all([
    T13CoreEcsWasmBridge.load(),
    T13PhysicsWasmBridge.load(),
    T13AudioWasmBridge.load(),
    T13Gui2dWasmBridge.load(),
    T13VmWasmBridge.load(),
    T13AiSimWasmBridge.load(),
    T13NetWasmBridge.load(),
    T13EngineDodWasmBridge.load(),
    T13EngineAvatarWasmBridge.load(),
    T13EngineVoxelSdfWasmBridge.load(),
    T13EnginePlanetWfcWasmBridge.load(),
    T13EngineAudioDspWasmBridge.load(),
  ]);
  return { ecs, physics, audio, gui2d, vm, aiSim, net, dod, avatar, voxelSdf, planetWfc, audioDsp };
}

export async function loadAllT13RustWasm() {
  const [engine, rules, vfx] = await Promise.all([
    loadT13EngineWasmSuite(),
    T13RulesWasmBridge.load(),
    T13VfxPortraitWasmBridge.load(),
  ]);
  return { engine, rules, vfx };
}
