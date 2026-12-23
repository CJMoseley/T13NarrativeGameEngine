/**
 * T13GuiAnd2DEngine.js
 * Wave 19 — Unified 2D Secondary Engine & Adaptive Box-Model / Node-Based GUI/HUD Engine.
 *
 * Dual representation over the same underlying `t13_2d_gui.wasm` buffers:
 *   1. Declarative Named Box-Model (`.gui.json` style definitions with anchors, %, margin, padding, `bind:`)
 *   2. Node-Based Modifier API (`attachAnimation`, `attachShaderFilter`, `reveal`, `hide`, `triggerShake`)
 *
 * Zero static node:* imports. Zero Math.random().
 */

export const ANIM_STATE = Object.freeze({
  HIDDEN: 0,
  REVEALING: 1,
  VISIBLE: 2,
  HIDING: 3,
});

export const GUI_SHELL_PRESETS = Object.freeze({
  title: {
    id: 'shell_title',
    root: {
      name: 'title_screen',
      widget: 'box',
      anchor: [0.5, 0.5],
      widthPct: 1.0,
      heightPct: 1.0,
      on_reveal: { type: 'fade_scale' },
      children: [
        { name: 'logo', widget: 'banner', anchor: [0.5, 0.25], width: 480, height: 120, on_reveal: { type: 'pulse', amp: 0.03, freq: 1.2 } },
        { name: 'btn_play', widget: 'button', anchor: [0.5, 0.55], width: 240, height: 48, interactive: true, label: 'Play' },
        { name: 'btn_settings', widget: 'button', anchor: [0.5, 0.65], width: 240, height: 48, interactive: true, label: 'Settings' },
      ],
    },
  },
  pause: {
    id: 'shell_pause',
    root: {
      name: 'pause_overlay',
      widget: 'box',
      anchor: [0.5, 0.5],
      width: 380,
      height: 420,
      on_reveal: { type: 'fade_scale' },
      on_hide: { type: 'fade_scale' },
      children: [
        { name: 'btn_resume', widget: 'button', anchor: [0.5, 0.3], width: 240, height: 46, interactive: true, label: 'Resume' },
        { name: 'btn_save', widget: 'button', anchor: [0.5, 0.45], width: 240, height: 46, interactive: true, label: 'Save Game' },
        { name: 'btn_settings', widget: 'button', anchor: [0.5, 0.6], width: 240, height: 46, interactive: true, label: 'Settings' },
        { name: 'btn_quit', widget: 'button', anchor: [0.5, 0.75], width: 240, height: 46, interactive: true, label: 'Quit to Title' },
      ],
    },
  },
  settings: {
    id: 'shell_settings',
    root: {
      name: 'settings_panel',
      widget: 'box',
      anchor: [0.5, 0.5],
      widthPct: 0.7,
      heightPct: 0.75,
      children: [
        { name: 'tab_video', widget: 'button', anchor: [0.2, 0.1], width: 140, height: 36, interactive: true, label: 'Video' },
        { name: 'tab_audio', widget: 'button', anchor: [0.5, 0.1], width: 140, height: 36, interactive: true, label: 'Audio' },
        { name: 'tab_controls', widget: 'button', anchor: [0.8, 0.1], width: 140, height: 36, interactive: true, label: 'Controls' },
      ],
    },
  },
  save_load: {
    id: 'shell_save_load',
    root: {
      name: 'save_load_panel',
      widget: 'box',
      anchor: [0.5, 0.5],
      widthPct: 0.65,
      heightPct: 0.7,
      children: [
        { name: 'slot_list', widget: 'inventory_grid', anchor: [0.5, 0.5], widthPct: 0.9, heightPct: 0.75 },
      ],
    },
  },
  quick_play: {
    id: 'shell_quick_play',
    root: {
      name: 'quick_play_bar',
      widget: 'box',
      anchor: [0.5, 0.9],
      width: 520,
      height: 64,
      children: [
        { name: 'btn_launch', widget: 'button', anchor: [0.5, 0.5], width: 200, height: 44, interactive: true, label: 'Quick Play' },
      ],
    },
  },
  overwatch_emote_wheel: {
    id: 'shell_overwatch_emote_wheel',
    root: {
      name: 'emote_wheel',
      widget: 'radial_wheel',
      anchor: [0.5, 0.5],
      width: 360,
      height: 360,
      on_reveal: { type: 'fade_scale' },
      children: [
        { name: 'stance_overwatch', widget: 'dial', anchor: [0.5, 0.1], width: 88, height: 44, interactive: true, label: 'Overwatch' },
        { name: 'stance_guard', widget: 'dial', anchor: [0.9, 0.5], width: 88, height: 44, interactive: true, label: 'Guard' },
        { name: 'emote_signal', widget: 'dial', anchor: [0.5, 0.9], width: 88, height: 44, interactive: true, label: 'Signal' },
        { name: 'emote_taunt', widget: 'dial', anchor: [0.1, 0.5], width: 88, height: 44, interactive: true, label: 'Taunt' },
      ],
    },
  },
  cockpit_hud: {
    id: 'shell_cockpit_hud',
    root: {
      name: 'cockpit_root',
      widget: 'box',
      anchor: [0.5, 0.5],
      widthPct: 1.0,
      heightPct: 1.0,
      children: [
        { name: 'shield_bar', widget: 'bar', anchor: [0.05, 0.05], width: 240, height: 24, bind: 'player.shield' },
        { name: 'speed_dial', widget: 'dial', anchor: [0.95, 0.92], width: 120, height: 120, bind: 'player.speed' },
        { name: 'minimap', widget: 'minimap', anchor: [0.95, 0.06], width: 160, height: 160, bind: 'world.minimap' },
        { name: 'portrait', widget: 'portrait_vtuber', anchor: [0.05, 0.92], width: 128, height: 128, bind: 'player.avatar' },
      ],
    },
  },
});

function resolveBindPath(data, path) {
  if (!data || !path) return undefined;
  const parts = String(path).split('.');
  let cur = data;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

export class T13GuiAnd2DEngine {
  constructor(wasmBridge = null) {
    this.wasm = wasmBridge;
    this.nodes = [];
    this.nameToIndex = new Map();
    this.focusIndex = -1;
    this.timeSec = 0;
  }

  attachWasm(wasmBridge) {
    this.wasm = wasmBridge;
  }

  clear() {
    this.nodes = [];
    this.nameToIndex.clear();
    this.focusIndex = -1;
    this.wasm?.reset();
  }

  /**
   * Loads a declarative named box-model `.gui.json` definition (or preset object).
   */
  loadBoxModel(def) {
    this.clear();
    const root = def?.root ?? def;
    if (!root) return 0;

    const addRecursive = (nodeDef, parentIdx) => {
      const idx = this.nodes.length;
      if (idx >= 512) return -1;
      const anchor = nodeDef.anchor ?? [0.5, 0.5];
      const offset = nodeDef.offset ?? [0, 0];
      const node = {
        idx,
        name: nodeDef.name || `node_${idx}`,
        widget: nodeDef.widget || 'box',
        parentIdx,
        anchorX: anchor[0],
        anchorY: anchor[1],
        offsetX: offset[0],
        offsetY: offset[1],
        width: nodeDef.width ?? 0,
        height: nodeDef.height ?? 0,
        widthPct: nodeDef.widthPct ?? (nodeDef.width ? 0 : 1),
        heightPct: nodeDef.heightPct ?? (nodeDef.height ? 0 : 1),
        margin: nodeDef.margin ?? 0,
        padding: nodeDef.padding ?? 0,
        visible: nodeDef.visible !== false,
        interactive: Boolean(nodeDef.interactive),
        label: nodeDef.label ?? '',
        bind: nodeDef.bind ?? null,
        boundValue: undefined,
        shaderFilters: Array.isArray(nodeDef.shaderFilters) ? [...nodeDef.shaderFilters] : [],
        animState: nodeDef.visible === false ? ANIM_STATE.HIDDEN : ANIM_STATE.VISIBLE,
        revealT: nodeDef.visible === false ? 0 : 1,
        wobbleAmp: nodeDef.on_reveal?.wobbleAmp ?? 0,
        wobbleFreq: nodeDef.on_reveal?.wobbleFreq ?? 0,
        shakeAmp: 0,
        glitchAmt: nodeDef.on_reveal?.glitchAmt ?? 0,
        pulseAmp: nodeDef.on_reveal?.type === 'pulse' ? (nodeDef.on_reveal.amp ?? 0.04) : (nodeDef.on_reveal?.pulseAmp ?? 0),
        pulseFreq: nodeDef.on_reveal?.type === 'pulse' ? (nodeDef.on_reveal.freq ?? 1.5) : (nodeDef.on_reveal?.pulseFreq ?? 1.5),
      };
      this.nodes.push(node);
      this.nameToIndex.set(node.name, idx);
      if (node.interactive && this.focusIndex < 0) {
        this.focusIndex = idx;
      }
      if (Array.isArray(nodeDef.children)) {
        for (const child of nodeDef.children) {
          addRecursive(child, idx);
        }
      }
      return idx;
    };

    addRecursive(root, -1);
    this._syncAllToWasm();
    return this.nodes.length;
  }

  loadPreset(presetName) {
    const preset = GUI_SHELL_PRESETS[presetName];
    if (!preset) {
      throw new Error(`Unknown GUI shell preset: ${presetName}`);
    }
    return this.loadBoxModel(preset);
  }

  getNode(nameOrIdx) {
    if (typeof nameOrIdx === 'number') return this.nodes[nameOrIdx] || null;
    const idx = this.nameToIndex.get(nameOrIdx);
    return idx === undefined ? null : (this.nodes[idx] || null);
  }

  // --- Node-Based Modifier API ---
  attachAnimation(nameOrIdx, animType, opts = {}) {
    const n = this.getNode(nameOrIdx);
    if (!n) return false;
    if (animType === 'wobble') {
      n.wobbleAmp = opts.amp ?? 0.08;
      n.wobbleFreq = opts.freq ?? 2.5;
    } else if (animType === 'pulse') {
      n.pulseAmp = opts.amp ?? 0.05;
      n.pulseFreq = opts.freq ?? 2.0;
    } else if (animType === 'glitch') {
      n.glitchAmt = opts.amt ?? 0.6;
    } else if (animType === 'shake') {
      n.shakeAmp = opts.amp ?? 8.0;
    }
    this._syncNodeAnimToWasm(n);
    return true;
  }

  attachShaderFilter(nameOrIdx, filterSpec) {
    const n = this.getNode(nameOrIdx);
    if (!n) return false;
    n.shaderFilters.push(filterSpec);
    return true;
  }

  reveal(nameOrIdx) {
    const n = this.getNode(nameOrIdx);
    if (!n) return false;
    n.visible = true;
    n.animState = ANIM_STATE.REVEALING;
    this._syncNodeLayoutToWasm(n);
    this._syncNodeAnimToWasm(n);
    return true;
  }

  hide(nameOrIdx) {
    const n = this.getNode(nameOrIdx);
    if (!n) return false;
    n.animState = ANIM_STATE.HIDING;
    this._syncNodeAnimToWasm(n);
    return true;
  }

  triggerShake(nameOrIdx, amp = 10.0) {
    const n = this.getNode(nameOrIdx);
    if (!n) return false;
    n.shakeAmp = Math.max(n.shakeAmp, amp);
    this._syncNodeAnimToWasm(n);
    return true;
  }

  // --- Reactive `bind:` evaluation ---
  updateBindings(dataContext) {
    for (const n of this.nodes) {
      if (n.bind) {
        n.boundValue = resolveBindPath(dataContext, n.bind);
      }
    }
  }

  // --- Keyboard / Gamepad focus navigation ---
  moveFocus(direction = 1) {
    const interactive = this.nodes.filter((n) => n.interactive && n.visible);
    if (interactive.length === 0) {
      this.focusIndex = -1;
      return null;
    }
    const curPos = interactive.findIndex((n) => n.idx === this.focusIndex);
    const nextPos = curPos < 0
      ? 0
      : (curPos + (direction >= 0 ? 1 : -1) + interactive.length) % interactive.length;
    this.focusIndex = interactive[nextPos].idx;
    return interactive[nextPos];
  }

  // --- Step & Compute ---
  _syncNodeLayoutToWasm(n) {
    if (!this.wasm) return;
    const lv = this.wasm.getLayoutInView(this.nodes.length);
    const lb = n.idx * 12;
    lv[lb] = n.parentIdx;
    lv[lb + 1] = n.anchorX;
    lv[lb + 2] = n.anchorY;
    lv[lb + 3] = n.offsetX;
    lv[lb + 4] = n.offsetY;
    lv[lb + 5] = n.width;
    lv[lb + 6] = n.height;
    lv[lb + 7] = n.widthPct;
    lv[lb + 8] = n.heightPct;
    lv[lb + 9] = n.margin;
    lv[lb + 10] = n.padding;
    lv[lb + 11] = (n.visible ? 1 : 0) | (n.interactive ? 2 : 0);
  }

  _syncNodeAnimToWasm(n) {
    if (!this.wasm) return;
    const av = this.wasm.getAnimInView(this.nodes.length);
    const ab = n.idx * 8;
    av[ab] = n.animState;
    av[ab + 1] = n.revealT;
    av[ab + 2] = n.wobbleAmp;
    av[ab + 3] = n.wobbleFreq;
    av[ab + 4] = n.shakeAmp;
    av[ab + 5] = n.glitchAmt;
    av[ab + 6] = n.pulseAmp;
    av[ab + 7] = n.pulseFreq;
  }

  _syncAllToWasm() {
    for (const n of this.nodes) {
      this._syncNodeLayoutToWasm(n);
      this._syncNodeAnimToWasm(n);
    }
  }

  step(viewportW, viewportH, dt = 1 / 60) {
    this.timeSec += dt;
    if (!this.wasm || this.nodes.length === 0) return [];
    this.wasm.layoutAndAnimate(this.nodes.length, viewportW, viewportH, this.timeSec, dt);
    const av = this.wasm.getAnimInView(this.nodes.length);
    const rv = this.wasm.getRectOutView(this.nodes.length);
    const rects = new Array(this.nodes.length);
    for (let i = 0; i < this.nodes.length; i++) {
      const ab = i * 8;
      const ob = i * 10;
      const n = this.nodes[i];
      n.animState = av[ab];
      n.revealT = av[ab + 1];
      n.shakeAmp = av[ab + 4];
      if (n.animState === ANIM_STATE.HIDDEN) {
        n.visible = false;
      }
      rects[i] = {
        name: n.name,
        widget: n.widget,
        x: rv[ob],
        y: rv[ob + 1],
        w: rv[ob + 2],
        h: rv[ob + 3],
        opacity: rv[ob + 4],
        scaleX: rv[ob + 5],
        scaleY: rv[ob + 6],
        rotRad: rv[ob + 7],
        glitchX: rv[ob + 8],
        visible: rv[ob + 9] > 0.5,
        shaderFilters: n.shaderFilters,
        boundValue: n.boundValue,
      };
    }
    return rects;
  }

  hitTest(px, py) {
    if (!this.wasm || this.nodes.length === 0) return null;
    const idx = this.wasm.hitTest(this.nodes.length, px, py);
    return idx >= 0 ? (this.nodes[idx] || null) : null;
  }

  // --- 2D Secondary Engine helpers ---
  stepSprites2D(spriteCount, dt, camX, camY, viewW, viewH) {
    if (!this.wasm) return new Uint32Array(0);
    return this.wasm.stepSpritesAndCull(spriteCount, dt, camX, camY, viewW, viewH);
  }

  getTilemapBounds(camX, camY, viewW, viewH, tileSize, mapW, mapH) {
    if (!this.wasm) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    return this.wasm.tilemapVisibleBounds(camX, camY, viewW, viewH, tileSize, mapW, mapH);
  }
}

export default T13GuiAnd2DEngine;
