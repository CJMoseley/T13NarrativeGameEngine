import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  traceGematria,
  buildChordVoicing,
  buildAgenticProfile,
  computeImpressionMatrix,
} from '../src/t13ne/modules/ai/T13AgenticGematriaBridge.js';
import { AdvancedAgentContext } from '../src/t13ne/modules/ai/ContextCompaction.js';
import { SkillTreeManager } from '../src/t13ne/modules/ai/SkillTreeManager.js';
import { T13OracleBreaker } from '../src/t13ne/modules/ai/T13OracleBreaker.js';
import { NarrativeDagEngine } from '../src/t13ne/modules/ai/NarrativeDagEngine.js';
import AIService, { AIService as AIServiceClass } from '../src/t13ne/modules/ai/AIService.js';
import { WorkspaceWindowManager } from '../src/t13ne/studio/editor/WorkspaceWindowManager.js';

test('T13AgenticGematriaBridge: greedy digraph tokenization fixes Phantasm triple-counting bug', () => {
  const ph = traceGematria('ph');
  assert.equal(ph.tokens.length, 1);
  assert.equal(ph.tokens[0].isDigraph, true);
  assert.equal(ph.rawTotal, 8);
  assert.equal(ph.reduced, 8);

  const th = traceGematria('th');
  assert.equal(th.tokens.length, 1);
  assert.equal(th.rawTotal, 9);

  const chord = buildChordVoicing({ rootNumber: 1, tonalmode: 'Dorian', modaltones: [0, 2, 3, 5, 7, 9, 10] });
  assert.equal(chord.triadHz.length, 3);
  assert.equal(chord.seventhHz.length, 4);

  const playerProfile = buildAgenticProfile(
    { name: 'Thane Kor', goals: { primary: 'Win', shadow: 'Betray fleet' }, shadowTraits: ['Double Agent'] },
    { viewerScope: 2 }
  );
  assert.equal(playerProfile.promptBlock.includes('Betray fleet'), false);
  assert.equal(playerProfile.promptBlock.includes('Double Agent'), false);

  const refProfile = buildAgenticProfile(
    { name: 'Thane Kor', goals: { primary: 'Win', shadow: 'Betray fleet' }, shadowTraits: ['Double Agent'] },
    { viewerScope: 3 }
  );
  assert.equal(refProfile.promptBlock.includes('Betray fleet'), true);

  const matrix = computeImpressionMatrix([
    { id: 'a', name: 'Praxos' },
    { id: 'b', name: 'Kathryn Vale' },
  ]);
  assert.equal(matrix.entities.length, 2);
  assert.equal(matrix.matrix[0][0].self, true);
  assert.equal(matrix.matrix[0][1].self, false);
});

test('ContextCompaction: 4-tier prompt assembly compacts history and redacts 3=ref secrets', () => {
  const ctx = new AdvancedAgentContext({ windowSize: 2 });
  ctx.updateStateMask({ activePlots: ['Wormhole Breach'], sway: '+2 Yang', chi: 3, npcs: ['Vale'] });
  ctx.pushTurn({ role: 'player', text: 'Inspect the damaged orbital beacon near Praxos', scope: 2 });
  ctx.pushTurn({ role: 'ref', text: 'SECRET hidden traitor controls the beacon relay', scope: 3 });
  ctx.pushTurn({ role: 'player', text: 'Chart a new course away from the beacon', scope: 2 });
  ctx.pushTurn({ role: 'npc', text: 'Engine room reports nominal Sway balance.', scope: 2 });

  const playerPrompt = ctx.assemblePrompt('orbital beacon', { viewerScope: 2, maxTokens: 800 });
  assert.equal(playerPrompt.prompt.includes('STATE MASK'), true);
  assert.equal(playerPrompt.prompt.includes('SECRET hidden traitor'), false);
  assert.equal(playerPrompt.prompt.includes('damaged orbital beacon'), true);

  const refPrompt = ctx.assemblePrompt('hidden traitor beacon', { viewerScope: 3, maxTokens: 800 });
  assert.equal(refPrompt.prompt.includes('SECRET hidden traitor'), true);
});

test('SkillTreeManager: YAML frontmatter inheritance & cycle guard', () => {
  const mgr = new SkillTreeManager();
  mgr.registerSkill('base', '---\ntitle: Base\n---\nAlways honor T13 rules.');
  mgr.registerSkill('pilot', '---\ntitle: Pilot\ninherits: [base]\n---\nFavor kinetic Warp beats.');
  const composed = mgr.composeArchetype(['pilot'], 500);
  assert.equal(composed.includedIds.includes('base'), true);
  assert.equal(composed.includedIds.includes('pilot'), true);
  assert.equal(composed.text.includes('Always honor T13 rules.'), true);

  mgr.registerSkill('a', '---\ninherits: [b]\n---\nA');
  mgr.registerSkill('b', '---\ninherits: [a]\n---\nB');
  assert.throws(() => mgr.resolveInheritance('a'), /Circular/);
});

test('T13OracleBreaker: deterministic stalemate detection & oracle draw', () => {
  const o1 = new T13OracleBreaker({ seed: 42 });
  const o2 = new T13OracleBreaker({ seed: 42 });
  assert.equal(o1.recordTurn({ deltaRatio: 0.01 }).stalemate, false);
  assert.equal(o1.recordTurn({ deltaRatio: 0.02 }).stalemate, true);
  assert.equal(o1.recordTurn({ deltaRatio: 0.8, defects: 3 }).stalemate, true);

  const d1 = o1.consultOracle('stalled scene');
  const d2 = o2.consultOracle('stalled scene');
  assert.equal(d1.card.id, d2.card.id);
  assert.equal(o1.recordOutcome(d1.drawId, true), true);
});

test('NarrativeDagEngine: topological sort, undo/redo, cycle check, and .ng round-trip', () => {
  const dag = new NarrativeDagEngine();
  dag.addNode({ id: 'a', label: 'Start' });
  dag.addNode({ id: 'b', label: 'Middle' });
  dag.addNode({ id: 'c', label: 'End' });
  dag.connect('a', 'b');
  dag.connect('b', 'c');
  assert.deepEqual(dag.topologicalSort(), ['a', 'b', 'c']);

  dag.undo();
  assert.equal(dag.edges.length, 1);
  dag.redo();
  assert.equal(dag.edges.length, 2);

  const blob = dag.serializeToNgBlob();
  assert.equal(blob.startsWith('T13_NG_V1::'), true);
  const restored = new NarrativeDagEngine();
  restored.deserializeFromNgBlob(blob);
  assert.deepEqual(restored.topologicalSort(), ['a', 'b', 'c']);

  dag.connect('c', 'a');
  assert.throws(() => dag.topologicalSort(), /Cycle/);
});

test('AIService: consent gate, <think> stripping, streaming, and usage metrics', async () => {
  const svc = new AIServiceClass();
  svc.resetUsageMetrics();
  assert.equal(svc.isInitialized, true);

  const stripped = svc.stripThinkTags('<think>internal reasoning</think>Final answer');
  assert.equal(stripped.visible, 'Final answer');
  assert.equal(stripped.thinking, 'internal reasoning');

  const chunks = [];
  const full = await svc.generateTextStream('Name a star system', {
    onToken: (c) => chunks.push(c),
  });
  assert.equal(chunks.length > 0, true);
  assert.equal(chunks.join(''), full);
  assert.equal(svc.getUsageMetrics().requests, 1);
  assert.equal(svc.getUsageMetrics().freeTokens > 0, true);

  const jsonRes = await svc.generateJson('Name a star system', (d) => Boolean(d.common && d.full));
  assert.equal(jsonRes.ok, true);
  assert.equal(jsonRes.data.common, 'Praxos');

  svc.configure({ provider: 'ollama', model: 'gemma4:e2b' });
  assert.equal(svc.hasConsent('ollama'), false);
  await assert.rejects(() => svc.generateTextStream('Hello'), /Consent required/);

  // Reset global singleton sanity
  AIService.configure({ provider: 'mock' });
});

test('WorkspaceWindowManager headless API and author-studio.html integrity', () => {
  const wm = new WorkspaceWindowManager();
  let focused = null;
  wm.on('window:focused', (e) => { focused = e.id; });
  wm.registerWindow({ id: 'w1', title: 'Gematria' });
  wm.focusWindow('w1');
  assert.equal(focused, 'w1');
  assert.equal(wm.toggleMinimize('w1'), true);
  assert.equal(wm.toggleMinimize('w1'), false);

  const html = fs.readFileSync(new URL('../author-studio.html', import.meta.url), 'utf8');
  for (const requiredId of [
    'studio-status',
    'studio-output',
    'wizard-name',
    'wizard-template',
    'btn-create-project',
    'btn-pie-play',
    'btn-pie-step',
    'btn-pie-stop',
    'gui-preset',
    'btn-gui-preview',
    'btn-vm-run',
    'btn-input-export',
    'btn-bridge-probe',
    'studio-tabs',
    'panel-statemachine',
    'panel-nodegraph',
    'panel-code',
    'panel-gematria',
    'panel-ai-budget',
    'btn-toggle-floating',
  ]) {
    assert.equal(html.includes(`id="${requiredId}"`), true, `Missing id="${requiredId}" in author-studio.html`);
  }
});
