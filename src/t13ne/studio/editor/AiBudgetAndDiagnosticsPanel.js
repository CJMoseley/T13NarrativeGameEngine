/**
 * AiBudgetAndDiagnosticsPanel.js
 *
 * Adapted from Phantasm's `budgetBarGraph.ts` and `diagnosticsPanelComponent.js`,
 * plus interactive controls for `T13OracleBreaker` and `SkillTreeManager`.
 */

import AIService from '../../modules/ai/AIService.js';
import { T13OracleBreaker } from '../../modules/ai/T13OracleBreaker.js';
import { SkillTreeManager } from '../../modules/ai/SkillTreeManager.js';

function barHtml(label, value, max, unit = '') {
  const pct = Math.min(100, Math.round((value / Math.max(1e-6, max)) * 100));
  const color = pct >= 85 ? '#ef4444' : pct >= 60 ? '#f59e0b' : '#22c55e';
  return `<div style="margin-bottom:8px;">
    <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;">
      <span>${label}</span><span>${value}${unit} / ${max}${unit} (${pct}%)</span>
    </div>
    <div style="height:8px;background:#1e293b;border-radius:4px;overflow:hidden;">
      <div style="height:100%;width:${pct}%;background:${color};"></div>
    </div>
  </div>`;
}

export function mountAiBudgetAndDiagnosticsPanel(container, ctx = {}) {
  const oracle = ctx.oracle || new T13OracleBreaker({ seed: 13 });
  const skills = ctx.skillTree || new SkillTreeManager();
  if (!skills.getSkill('base_spacer')) {
    skills.registerSkill('base_spacer', '---\ntitle: Base Spacer\n---\nRespect orbital physics and Sway.');
    skills.registerSkill('void_nav', '---\ntitle: Void Navigator\ninherits: [base_spacer]\n---\nFavor calm Weft beats.');
  }

  container.innerHTML = '';
  const budgetBox = document.createElement('div');
  const diagBox = document.createElement('div');
  diagBox.style.cssText = 'margin-top:10px;background:#0b1220;border:1px solid #334155;border-radius:6px;padding:8px;font-size:12px;';

  const controls = document.createElement('div');
  controls.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;';
  const out = document.createElement('pre');
  out.style.cssText = 'margin-top:8px;background:#0b1220;border:1px solid #334155;border-radius:6px;padding:8px;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap;max-height:160px;overflow:auto;';

  const diagnostics = [];
  const renderBudget = () => {
    const m = AIService.getUsageMetrics();
    budgetBox.innerHTML =
      barHtml('Free / Local Tokens', m.freeTokens, 100000) +
      barHtml('Paid Cloud Tokens', m.paidTokens, 50000) +
      barHtml('Estimated Spend', Number(m.estimatedSpendUsd.toFixed(4)), 5.0, ' USD');
  };
  const renderDiag = () => {
    diagBox.innerHTML = diagnostics.length === 0
      ? '<span style="color:#94a3b8;">Diagnostics: No issues reported.</span>'
      : diagnostics.slice(-6).map((d) => {
          const color = d.severity === 'error' ? '#f87171' : '#38bdf8';
          return `<div style="color:${color};">[${d.severity}] ${d.filePath}: ${d.message}</div>`;
        }).join('');
  };

  const mkBtn = (label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'padding:5px 10px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;cursor:pointer;font-size:12px;';
    b.addEventListener('click', fn);
    return b;
  };

  controls.append(
    mkBtn('Draw Oracle Breaker', () => {
      const draw = oracle.consultOracle('Author Studio test');
      out.textContent = JSON.stringify(draw, null, 2);
      renderBudget();
    }),
    mkBtn('Compose Archetype', () => {
      const comp = skills.composeArchetype(['void_nav'], 400);
      out.textContent = comp.text;
    }),
    mkBtn('Test Stream (Mock)', async () => {
      let streamed = '';
      await AIService.generateTextStream('Generate a T13 star system', {
        onToken: (chunk) => {
          streamed += chunk;
          out.textContent = streamed;
        },
      });
      renderBudget();
    })
  );

  container.append(budgetBox, controls, out, diagBox);
  renderBudget();
  renderDiag();

  return {
    addDiagnostic(item) {
      diagnostics.push(item);
      renderDiag();
    },
    refreshBudget: renderBudget,
  };
}

export default mountAiBudgetAndDiagnosticsPanel;
