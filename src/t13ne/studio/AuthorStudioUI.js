/**
 * AuthorStudioUI.js
 * Lightweight browser UI wiring for Author Mode 2.0 Studio (`author-studio.html`).
 * Zero static node:* imports. Zero Math.random().
 */

import WasmManager from '../wasm/WasmManager.js';
import { T13BytecodeVM } from '../simulation/T13UniversalSolvers.js';
import {
  NewGameWizard,
  SceneStudioController,
  VisualGuiDesignerController,
  EntityTagInspectorController,
  VmNodeGraphEditor,
  InputActionMapEditor,
  NativeClientBridgeInspector,
} from './index.js';

export async function mountAuthorStudio() {
  const wizard = new NewGameWizard();
  const scene = new SceneStudioController();
  const guiDesigner = new VisualGuiDesignerController();
  const inspector = new EntityTagInspectorController();
  const vmGraph = new VmNodeGraphEditor();
  const inputMap = new InputActionMapEditor();
  const bridge = new NativeClientBridgeInspector(13130);

  let vm = null;
  const statusEl = document.getElementById('studio-status');
  try {
    const rust = await WasmManager.initializeRust();
    if (rust?.engine?.ecs) inspector.attachEcsWasm(rust.engine.ecs);
    if (rust?.engine?.gui2d) guiDesigner.attachWasm(rust.engine.gui2d);
    if (rust?.engine?.vm) vm = new T13BytecodeVM(rust.engine.vm);
    if (statusEl) statusEl.textContent = 'Rust WASM Ready (ECS / GUI2D / VM online)';
  } catch (err) {
    if (statusEl) statusEl.textContent = `WASM fallback: ${err?.message || err}`;
  }

  const outEl = document.getElementById('studio-output');
  const writeOut = (obj) => {
    if (outEl) outEl.textContent = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
  };

  // New Game Wizard button
  document.getElementById('btn-create-project')?.addEventListener('click', () => {
    const tpl = document.getElementById('wizard-template')?.value || '3d_tactical_vtt';
    const name = document.getElementById('wizard-name')?.value || 'New T13 Game';
    const pkg = wizard.createProjectPackage({ templateId: tpl, name });
    writeOut(pkg);
  });

  // PIE buttons
  document.getElementById('btn-pie-play')?.addEventListener('click', () => writeOut(scene.enterPlay()));
  document.getElementById('btn-pie-step')?.addEventListener('click', () => writeOut(scene.stepPlay(1 / 60)));
  document.getElementById('btn-pie-stop')?.addEventListener('click', () => writeOut(scene.stopAndRevert()));

  // GUI preview button
  document.getElementById('btn-gui-preview')?.addEventListener('click', () => {
    const preset = document.getElementById('gui-preset')?.value || 'cockpit_hud';
    guiDesigner.loadPreset(preset);
    writeOut(guiDesigner.evaluatePreview(1 / 60));
  });

  // Sample VM Node Graph run
  document.getElementById('btn-vm-run')?.addEventListener('click', () => {
    vmGraph.clear();
    vmGraph.addNode({ id: 'a', kind: 'const', value: 10 });
    vmGraph.addNode({ id: 'b', kind: 'const', value: 32 });
    vmGraph.addNode({ id: 'sum', kind: 'math', op: 'ADD' });
    vmGraph.addNode({ id: 'out', kind: 'term_write', slot: 0 });
    vmGraph.addNode({ id: 'end', kind: 'halt' });
    vmGraph.connect('a', 'sum', 0);
    vmGraph.connect('b', 'sum', 1);
    vmGraph.connect('sum', 'out', 0);
    vmGraph.connect('out', 'end', 0);
    if (vm) {
      writeOut(vmGraph.compileAndRun(vm));
    } else {
      writeOut({ instructions: vmGraph.compileToInstructions() });
    }
  });

  // Native bridge probe
  document.getElementById('btn-bridge-probe')?.addEventListener('click', async () => {
    const health = await bridge.probeHealth();
    writeOut({ ...health, launchCommand: bridge.buildBridgeCommand() });
  });

  // Show default input map
  document.getElementById('btn-input-export')?.addEventListener('click', () => {
    writeOut(inputMap.exportJson());
  });
}

if (typeof document !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    mountAuthorStudio();
  });
}
