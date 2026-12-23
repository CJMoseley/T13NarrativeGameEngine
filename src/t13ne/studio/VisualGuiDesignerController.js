/**
 * VisualGuiDesignerController.js
 * Wave 21.3 — Visual 2D GUI/HUD Designer over `T13GuiAnd2DEngine`.
 * Zero static node:* imports. Zero Math.random().
 */

import { T13GuiAnd2DEngine, GUI_SHELL_PRESETS } from '../rendering/T13GuiAnd2DEngine.js';

export const WIDGET_PALETTE = Object.freeze([
  'box',
  'bar',
  'dial',
  'radial_wheel',
  'card_hand',
  'inventory_grid',
  'minimap',
  'dialogue_box',
  'portrait_vtuber',
  'button',
  'banner',
]);

export const ASPECT_PRESETS = Object.freeze({
  '16:9': Object.freeze([1920, 1080]),
  '21:9': Object.freeze([2560, 1080]),
  '4:3': Object.freeze([1024, 768]),
  '9:16': Object.freeze([430, 932]),
});

export class VisualGuiDesignerController {
  constructor(wasmBridge = null) {
    this.gui = new T13GuiAnd2DEngine(wasmBridge);
    this.document = null;
    this.aspectKey = '16:9';
    this.bindPreviewData = {};
  }

  attachWasm(wasmBridge) {
    this.gui.attachWasm(wasmBridge);
  }

  loadPreset(presetName) {
    const preset = GUI_SHELL_PRESETS[presetName];
    if (!preset) throw new Error(`Unknown GUI preset: ${presetName}`);
    return this.loadDocument(JSON.parse(JSON.stringify(preset)));
  }

  loadDocument(guiJson) {
    this.document = JSON.parse(JSON.stringify(guiJson));
    return this.gui.loadBoxModel(this.document);
  }

  _findDocNode(name, cur = this.document?.root) {
    if (!cur) return null;
    if (cur.name === name) return cur;
    if (Array.isArray(cur.children)) {
      for (const ch of cur.children) {
        const hit = this._findDocNode(name, ch);
        if (hit) return hit;
      }
    }
    return null;
  }

  addWidget(parentName, widgetSpec) {
    if (!this.document?.root) throw new Error('No GUI document loaded');
    const parent = this._findDocNode(parentName);
    if (!parent) throw new Error(`Parent widget not found: ${parentName}`);
    if (!Array.isArray(parent.children)) parent.children = [];
    parent.children.push(JSON.parse(JSON.stringify(widgetSpec)));
    this.gui.loadBoxModel(this.document);
    return widgetSpec.name;
  }

  updateWidget(name, patch = {}) {
    const target = this._findDocNode(name);
    if (!target) return false;
    Object.assign(target, patch);
    this.gui.loadBoxModel(this.document);
    return true;
  }

  removeWidget(name) {
    if (!this.document?.root || this.document.root.name === name) return false;
    const walk = (node) => {
      if (!Array.isArray(node.children)) return false;
      const idx = node.children.findIndex((c) => c.name === name);
      if (idx >= 0) {
        node.children.splice(idx, 1);
        return true;
      }
      return node.children.some(walk);
    };
    const removed = walk(this.document.root);
    if (removed) this.gui.loadBoxModel(this.document);
    return removed;
  }

  attachNodeModifier(name, kind, opts = {}) {
    if (kind === 'reveal') return this.gui.reveal(name);
    if (kind === 'hide') return this.gui.hide(name);
    if (kind === 'shaderFilter') return this.gui.attachShaderFilter(name, opts);
    return this.gui.attachAnimation(name, kind, opts);
  }

  setAspectRatio(key) {
    if (!ASPECT_PRESETS[key]) throw new Error(`Unsupported aspect ratio: ${key}`);
    this.aspectKey = key;
    return ASPECT_PRESETS[key];
  }

  setBindPreviewData(ctx) {
    this.bindPreviewData = ctx || {};
    this.gui.updateBindings(this.bindPreviewData);
  }

  evaluatePreview(dt = 1 / 60) {
    const [w, h] = ASPECT_PRESETS[this.aspectKey];
    this.gui.updateBindings(this.bindPreviewData);
    return {
      aspect: this.aspectKey,
      viewport: [w, h],
      rects: this.gui.step(w, h, dt),
    };
  }

  exportGuiJson() {
    return JSON.parse(JSON.stringify(this.document));
  }
}

export default VisualGuiDesignerController;
