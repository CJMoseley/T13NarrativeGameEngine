import test from 'node:test';
import assert from 'node:assert/strict';
import { T13Gui2dWasmBridge } from '../src/t13ne/wasm/T13RustWasmBridge.js';
import { T13GuiAnd2DEngine, ANIM_STATE, GUI_SHELL_PRESETS } from '../src/t13ne/rendering/T13GuiAnd2DEngine.js';

test('Wave 19.1: adaptive named box-model layout, reveal/hide lifecycle, wobble/shake/glitch/pulse & hitTest', async () => {
  const wasm = await T13Gui2dWasmBridge.load();
  const gui = new T13GuiAnd2DEngine(wasm);

  const count = gui.loadPreset('title');
  assert.equal(count, 4);
  assert.ok(GUI_SHELL_PRESETS.cockpit_hud);
  assert.ok(GUI_SHELL_PRESETS.overwatch_emote_wheel);

  // Initially visible; verify anchored layout at 1280x720
  let rects = gui.step(1280, 720, 1 / 60);
  const playBtn = rects.find((r) => r.name === 'btn_play');
  assert.ok(playBtn.visible);
  assert.equal(playBtn.w, 240);
  assert.equal(playBtn.h, 48);
  assert.ok(Math.abs(playBtn.x - (1280 - 240) * 0.5) < 1e-2);

  // Hit test inside btn_play vs outside
  const hit = gui.hitTest(playBtn.x + 10, playBtn.y + 10);
  assert.equal(hit?.name, 'btn_play');
  assert.equal(gui.hitTest(5, 5), null);

  // Node-based modifier API: wobble, glitch, shake, shaderFilter
  gui.attachAnimation('logo', 'wobble', { amp: 0.1, freq: 3.0 });
  gui.attachAnimation('logo', 'glitch', { amt: 0.8 });
  gui.attachShaderFilter('logo', { type: 'crt_scanline', intensity: 0.4 });
  gui.triggerShake('btn_play', 12.0);
  rects = gui.step(1280, 720, 0.1);
  const logo = rects.find((r) => r.name === 'logo');
  assert.equal(logo.shaderFilters.length, 1);
  assert.ok(Math.abs(logo.rotRad) <= 0.1001);
  assert.ok(gui.getNode('btn_play').shakeAmp < 12.0);

  // on_hide -> HIDING -> HIDDEN, then on_reveal -> REVEALING -> VISIBLE
  gui.hide('btn_play');
  assert.equal(gui.getNode('btn_play').animState, ANIM_STATE.HIDING);
  for (let i = 0; i < 15; i++) gui.step(1280, 720, 0.02);
  assert.equal(gui.getNode('btn_play').animState, ANIM_STATE.HIDDEN);
  assert.equal(gui.getNode('btn_play').visible, false);

  gui.reveal('btn_play');
  assert.equal(gui.getNode('btn_play').animState, ANIM_STATE.REVEALING);
  for (let i = 0; i < 15; i++) gui.step(1280, 720, 0.02);
  assert.equal(gui.getNode('btn_play').animState, ANIM_STATE.VISIBLE);
  assert.equal(gui.getNode('btn_play').visible, true);

  // Reactive bind: + focus navigation
  gui.loadPreset('cockpit_hud');
  gui.updateBindings({ player: { shield: 0.75, speed: 320 } });
  assert.equal(gui.getNode('shield_bar').boundValue, 0.75);
  assert.equal(gui.getNode('speed_dial').boundValue, 320);

  gui.loadPreset('pause');
  const first = gui.moveFocus(1);
  assert.equal(first?.name, 'btn_save');
});

test('Wave 19.2: 2D secondary engine sprite stepping, parallax culling & tilemap bounds', async () => {
  const wasm = await T13Gui2dWasmBridge.load();
  const gui = new T13GuiAnd2DEngine(wasm);

  const sprites = wasm.getSprites2dView(3);
  // Sprite 0: world space inside view
  sprites.set([100, 100, 32, 32, 10, 0, 1.0, 0], 0);
  // Sprite 1: far off-screen
  sprites.set([5000, 5000, 32, 32, 0, 0, 1.0, 0], 8);
  // Sprite 2: background parallax 0.5
  sprites.set([50, 50, 64, 64, 0, 0, 0.5, 1], 16);

  const visible = gui.stepSprites2D(3, 1.0, 0, 0, 800, 600);
  assert.deepEqual(Array.from(visible), [0, 2]);
  assert.equal(sprites[0], 110); // moved by vx * dt = 10

  const bounds = gui.getTilemapBounds(64, 32, 320, 160, 32, 50, 50);
  assert.deepEqual(bounds, { minX: 2, minY: 1, maxX: 12, maxY: 6 });
});
