import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  T13CoreEcsWasmBridge,
  T13Gui2dWasmBridge,
  T13VmWasmBridge,
} from '../src/t13ne/wasm/T13RustWasmBridge.js';
import { T13BytecodeVM } from '../src/t13ne/simulation/T13UniversalSolvers.js';
import {
  NewGameWizard,
  SceneStudioController,
  VisualGuiDesignerController,
  EntityTagInspectorController,
  ORIGIN_CLASSES,
  VmNodeGraphEditor,
  InputActionMapEditor,
  NativeClientBridgeInspector,
} from '../src/t13ne/studio/index.js';

test('Wave 21.1: NewGameWizard builds all 4 templates into v2 .t13project.json manifests', () => {
  const wizard = new NewGameWizard();
  const templates = wizard.listTemplates();
  assert.equal(templates.length, 4);

  for (const tpl of templates) {
    const pkg = wizard.createProjectPackage({ templateId: tpl.id, name: `Test ${tpl.id}` });
    assert.equal(pkg.manifestVersion, 2);
    assert.equal(pkg.templateId, tpl.id);
    assert.ok(pkg.scenes.length >= 1);
    assert.ok(pkg.guiLayouts.length >= 1);
    assert.ok(pkg.axes.temporalMode);
  }

  // Register via mock/duck-typed gameRegistry
  const registered = [];
  const registry = {
    createGame(data) {
      registered.push(data);
      return data;
    },
  };
  const { game } = wizard.createAndRegisterGame(registry, { templateId: '2d_game_rpg', name: 'Dungeon Proto' });
  assert.equal(registered.length, 1);
  assert.equal(game.name, 'Dungeon Proto');
});

test('Wave 21.2: SceneStudioController hierarchy, prefabs, gizmos, undo/redo, overlays & PIE revert', () => {
  const studio = new SceneStudioController();
  const npc = studio.instantiatePrefab('npc_agent', { name: 'Scout', transform: { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] } });
  assert.equal(studio.getNode(npc.id).name, 'Scout');

  studio.saveNodeAsPrefab(npc.id, 'custom_scout');
  const dup = studio.duplicateNode(npc.id);
  assert.ok(dup.id !== npc.id);

  studio.setGizmoMode('translate');
  studio.gridSnap = 1;
  studio.applyGizmoDelta(npc.id, [2.3, 0, -1.7]);
  assert.deepEqual(studio.getNode(npc.id).transform.pos, [2, 0, -2]);

  assert.equal(studio.undo(), true);
  assert.deepEqual(studio.getNode(npc.id).transform.pos, [0, 0, 0]);
  assert.equal(studio.redo(), true);
  assert.deepEqual(studio.getNode(npc.id).transform.pos, [2, 0, -2]);

  const ov = studio.setViewportOverlay({ fogOfWar: true, sensoryLensMask: 0x05 });
  assert.deepEqual(ov, { fogOfWar: true, sensoryLensMask: 0x05 });

  // PIE mutates position via velocity, then stopAndRevert restores exact pre-PIE snapshot
  studio.getNode(npc.id).velocity = [10, 0, 0];
  studio.enterPlay();
  studio.stepPlay(1.0);
  assert.equal(studio.getNode(npc.id).transform.pos[0], 12);
  studio.stopAndRevert();
  assert.equal(studio.getNode(npc.id).transform.pos[0], 2);
});

test('Wave 21.3: VisualGuiDesignerController loads preset, modifies widgets, switches aspect & evaluates WASM', async () => {
  const guiWasm = await T13Gui2dWasmBridge.load();
  const designer = new VisualGuiDesignerController(guiWasm);
  designer.loadPreset('cockpit_hud');
  designer.addWidget('cockpit_root', { name: 'alert_banner', widget: 'banner', anchor: [0.5, 0.1], width: 320, height: 48 });
  designer.attachNodeModifier('alert_banner', 'wobble', { amp: 0.05, freq: 2.0 });
  designer.attachNodeModifier('alert_banner', 'shaderFilter', { type: 'scanline' });
  designer.setBindPreviewData({ player: { shield: 0.85, speed: 410 } });

  designer.setAspectRatio('9:16');
  const preview = designer.evaluatePreview(1 / 60);
  assert.deepEqual(preview.viewport, [430, 932]);
  const shield = preview.rects.find((r) => r.name === 'shield_bar');
  assert.equal(shield.boundValue, 0.85);
  assert.equal(designer.exportGuiJson().root.children.length, 5);
});

test('Wave 21.4: EntityTagInspectorController Origin immutability, u128 lo/hi tags & live ECS sync', async () => {
  const ecs = await T13CoreEcsWasmBridge.load();
  ecs.reset();
  const inspector = new EntityTagInspectorController(ecs);
  assert.equal(ORIGIN_CLASSES.length, 14);

  const entity = { scopeId: 5, tags: [], components: {} };
  inspector.setOrigin(entity, 'Anomalous');
  assert.throws(() => inspector.setOrigin(entity, 'Biological'));

  inspector.toggleTag(entity, 'thermal_ir');      // bit 0 (lo)
  inspector.toggleTag(entity, 'ambush_mimic');    // bit 64 (hi)
  inspector.setComponent(entity, 'Signature', { intensity: 1.5, disguiseStrength: 0.4 });

  const sync = inspector.syncEntityToEcs(entity);
  assert.equal(sync.alive, true);
  assert.equal(sync.scopeId, 5);
  assert.equal(sync.hasAllTags, true);
});

test('Wave 21.5: VmNodeGraphEditor executes on t13_vm.wasm, InputActionMapEditor & NativeClientBridgeInspector', async () => {
  const vmBridge = await T13VmWasmBridge.load();
  const vm = new T13BytecodeVM(vmBridge);
  const graph = new VmNodeGraphEditor();
  graph.addNode({ id: 'a', kind: 'const', value: 10 });
  graph.addNode({ id: 'b', kind: 'const', value: 32 });
  graph.addNode({ id: 'sum', kind: 'math', op: 'ADD' });
  graph.addNode({ id: 'out', kind: 'term_write', slot: 0 });
  graph.addNode({ id: 'end', kind: 'halt' });
  graph.connect('a', 'sum', 0);
  graph.connect('b', 'sum', 1);
  graph.connect('sum', 'out', 0);
  graph.connect('out', 'end', 0);

  const res = graph.compileAndRun(vm, 100);
  assert.equal(res.status, 0);
  assert.equal(res.termOut[0], 42);

  const input = new InputActionMapEditor();
  input.rebind('jump', 'keyboard', 'KeyW');
  assert.deepEqual(input.findConflicts('keyboard', 'KeyW').sort(), ['jump', 'move_forward']);
  input.setAxisDeadzone('move_forward', 0.12);
  const copy = new InputActionMapEditor();
  copy.importJson(input.exportJson());
  assert.equal(copy.deadzones.move_forward, 0.12);

  const bridge = new NativeClientBridgeInspector(13130);
  assert.ok(bridge.buildBridgeCommand().includes('--serve-bridge 13130'));
  const offline = await bridge.probeHealth(async () => { throw new Error('ECONNREFUSED'); });
  assert.equal(offline.reachable, false);
  const online = await bridge.probeHealth(async () => ({ ok: true, json: async () => ({ wgpu: true }) }));
  assert.equal(online.reachable, true);
  assert.equal(online.capabilities.wgpu, true);

  assert.equal(fs.existsSync(new URL('../author-studio.html', import.meta.url)), true);
});
