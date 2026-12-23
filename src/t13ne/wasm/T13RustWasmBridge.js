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
}

export async function loadT13RustWasmSuite() {
  const [rules, vfx] = await Promise.all([
    T13RulesWasmBridge.load(),
    T13VfxPortraitWasmBridge.load(),
  ]);
  return { rules, vfx };
}
