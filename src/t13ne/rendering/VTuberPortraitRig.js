/**
 * VTuberPortraitRig.js
 * Wave 14.4: 52-blendshape ARKit-compatible speaking/emoting portrait rig
 * backed by `t13_vfx_portrait_wasm.wasm`, with switchable portrait material modes:
 *   - 'etching_engraving'
 *   - 'cel_cartoon'
 *   - 'painterly'
 */

export const ARKIT_52_BLENDSHAPES = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight',
  'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight',
  'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight',
  'eyeWideLeft', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawRight', 'jawOpen',
  'mouthClose', 'mouthFunnel', 'mouthPucker', 'mouthLeft', 'mouthRight',
  'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight',
  'mouthDimpleLeft', 'mouthDimpleRight', 'mouthStretchLeft', 'mouthStretchRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
  'mouthPressLeft', 'mouthPressRight', 'mouthLowerDownLeft', 'mouthLowerDownRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight',
  'noseSneerLeft', 'noseSneerRight', 'tongueOut',
];

export const VISEME_IDS = {
  neutral: 0,
  A: 1,
  E: 2,
  I: 3,
  O: 4,
  U: 5,
};

export const EMOTION_IDS = {
  neutral: 0,
  joy: 1,
  anger: 2,
  sorrow: 3,
  surprise: 4,
};

export const PORTRAIT_MATERIAL_MODES = ['etching_engraving', 'cel_cartoon', 'painterly'];

export class VTuberPortraitRig {
  /**
   * @param {import('../wasm/T13RustWasmBridge.js').T13VfxPortraitWasmBridge} vfxWasm
   * @param {{ materialMode?: string }} [options]
   */
  constructor(vfxWasm = null, options = {}) {
    this.vfxWasm = vfxWasm;
    this.materialMode = PORTRAIT_MATERIAL_MODES.includes(options.materialMode)
      ? options.materialMode
      : 'etching_engraving';
    this.weights = new Float32Array(ARKIT_52_BLENDSHAPES.length);
    this.timeSec = 0;
  }

  setMaterialMode(mode) {
    if (!PORTRAIT_MATERIAL_MODES.includes(mode)) {
      throw new Error(`Unsupported portrait material mode: ${mode}`);
    }
    this.materialMode = mode;
    return this.materialMode;
  }

  /**
   * Advance the 52 blendshape weights by `dt` seconds.
   * @param {string|number} viseme
   * @param {string|number} emotion
   * @param {number} energy 0..1 speaking energy
   * @param {number} dt timestep in seconds
   */
  step(viseme = 'neutral', emotion = 'neutral', energy = 0.0, dt = 1 / 60) {
    this.timeSec += dt;
    const vId = typeof viseme === 'number' ? viseme : (VISEME_IDS[viseme] ?? 0);
    const eId = typeof emotion === 'number' ? emotion : (EMOTION_IDS[emotion] ?? 0);
    if (this.vfxWasm) {
      const wasmWeights = this.vfxWasm.stepVtuberViseme(vId, eId, energy, this.timeSec, dt);
      this.weights.set(wasmWeights);
    } else {
      // Deterministic JS fallback when WASM is not attached
      const k = Math.min(1, Math.max(0, dt * 14));
      const jawTarget = vId > 0 ? 0.65 * Math.min(1, Math.max(0, energy)) : 0;
      this.weights[25] += (jawTarget - this.weights[25]) * k;
    }
    return this.weights;
  }

  getWeight(name) {
    const idx = ARKIT_52_BLENDSHAPES.indexOf(name);
    return idx >= 0 ? this.weights[idx] : 0;
  }

  getSnapshot() {
    const named = {};
    for (let i = 0; i < ARKIT_52_BLENDSHAPES.length; i++) {
      named[ARKIT_52_BLENDSHAPES[i]] = this.weights[i];
    }
    return {
      materialMode: this.materialMode,
      timeSec: this.timeSec,
      blendshapeCount: this.weights.length,
      weights: named,
    };
  }
}
