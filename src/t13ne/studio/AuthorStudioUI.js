/**
 * AuthorStudioUI.js
 * Lightweight browser UI wiring for Author Mode 2.0 Studio (`author-studio.html`).
 * Zero static node:* imports. Zero Math.random().
 */

import WasmManager from '../wasm/WasmManager.js';
import { T13BytecodeVM } from '../simulation/T13UniversalSolvers.js';
import AIService from '../modules/ai/AIService.js';
import {
  NewGameWizard,
  SceneStudioController,
  VisualGuiDesignerController,
  EntityTagInspectorController,
  VmNodeGraphEditor,
  InputActionMapEditor,
  NativeClientBridgeInspector,
  WorkspaceWindowManager,
  NarrativeDagEngine,
  SkillTreeManager,
  T13OracleBreaker,
} from './index.js';
import { mountStateMachineGraphPanel } from './editor/StateMachineGraphPanel.js';
import { mountNarrativeNodeGraphPanel } from './editor/NarrativeNodeGraphPanel.js';
import { mountCodeJsonEditorPanel } from './editor/CodeJsonEditorPanel.js';
import { mountT13GematriaInspectorPanel } from './editor/T13GematriaInspectorPanel.js';
import { mountAiBudgetAndDiagnosticsPanel } from './editor/AiBudgetAndDiagnosticsPanel.js';

const panelRegistry = [];

export function registerStudioPanel({ id, label, mount }) {
  if (!id || typeof mount !== 'function') return;
  const idx = panelRegistry.findIndex((p) => p.id === id);
  const entry = { id: String(id), label: String(label || id), mount };
  if (idx >= 0) panelRegistry[idx] = entry;
  else panelRegistry.push(entry);
}

export async function mountAuthorStudio() {
  const wizard = new NewGameWizard();
  const scene = new SceneStudioController();
  const guiDesigner = new VisualGuiDesignerController();
  const inspector = new EntityTagInspectorController();
  const vmGraph = new VmNodeGraphEditor();
  const inputMap = new InputActionMapEditor();
  const bridge = new NativeClientBridgeInspector(13130);
  const windowManager = new WorkspaceWindowManager();
  const narrativeDag = new NarrativeDagEngine();
  const skillTree = new SkillTreeManager();
  const oracle = new T13OracleBreaker({ seed: 13 });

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

  // Mount Phantasm editor panels into the tab registry
  let aiPanelHandle = null;
  const studioContext = {
    wizard,
    scene,
    guiDesigner,
    inspector,
    vmGraph,
    inputMap,
    bridge,
    vm,
    aiService: AIService,
    windowManager,
    narrativeDag,
    skillTree,
    oracle,
    writeOut,
    onDiagnostic: (item) => aiPanelHandle?.addDiagnostic(item),
  };

  registerStudioPanel({ id: 'panel-statemachine', label: 'State Machine & Loom', mount: mountStateMachineGraphPanel });
  registerStudioPanel({ id: 'panel-nodegraph', label: 'Narrative Node Graph', mount: mountNarrativeNodeGraphPanel });
  registerStudioPanel({ id: 'panel-code', label: 'Code & JSON Editor', mount: mountCodeJsonEditorPanel });
  registerStudioPanel({ id: 'panel-gematria', label: 'T13 Gematria & Impressions', mount: mountT13GematriaInspectorPanel });
  registerStudioPanel({
    id: 'panel-ai-budget',
    label: 'AI Workbench & Budget',
    mount: (el, ctx) => {
      aiPanelHandle = mountAiBudgetAndDiagnosticsPanel(el, ctx);
      return aiPanelHandle;
    },
  });

  const tabsEl = document.getElementById('studio-tabs');
  const panels = Array.from(document.querySelectorAll('.studio-panel'));
  const showTab = (tabId) => {
    panels.forEach((p) => {
      p.style.display = p.id === tabId ? '' : 'none';
    });
    if (tabsEl) {
      tabsEl.querySelectorAll('button[data-tab]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-tab') === tabId);
      });
    }
  };

  if (tabsEl) {
    tabsEl.addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-tab]');
      if (!btn) return;
      showTab(btn.getAttribute('data-tab'));
    });
  }

  for (const def of panelRegistry) {
    const mountEl = document.getElementById(def.id);
    if (mountEl) def.mount(mountEl, studioContext);
  }

  // Optional Floating Windows Mode powered by Phantasm's WorkspaceWindowManager
  const floatBtn = document.getElementById('btn-toggle-floating');
  const floatHost = document.getElementById('studio-floating-host');
  let floatingMounted = false;
  floatBtn?.addEventListener('click', () => {
    if (!floatHost) return;
    if (!floatingMounted) {
      floatingMounted = true;
      let offset = 0;
      for (const def of panelRegistry) {
        const el = document.getElementById(def.id);
        if (!el) continue;
        el.style.display = '';
        windowManager.registerWindow({
          id: def.id,
          title: def.label,
          x: 20 + offset * 28,
          y: 12 + offset * 24,
          width: 560,
          height: 360,
          contentEl: el,
        });
        offset += 1;
      }
      windowManager.mountFloatingLayer(floatHost);
      floatHost.style.display = '';
      floatBtn.textContent = 'Docked Tabs Mode';
    } else {
      const isHidden = floatHost.style.display === 'none';
      floatHost.style.display = isHidden ? '' : 'none';
      floatBtn.textContent = isHidden ? 'Docked Tabs Mode' : 'Floating Windows Mode';
    }
  });
}

if (typeof document !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    mountAuthorStudio();
  });
}
