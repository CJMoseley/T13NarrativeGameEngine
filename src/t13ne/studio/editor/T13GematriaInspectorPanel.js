/**
 * T13GematriaInspectorPanel.js
 *
 * Replaces Phantasm's hardcoded `t13GeometryInspectorComponent.js` stub with a
 * live UI backed by `T13AgenticGematriaBridge` and canonical `T13GeometryRuntime`.
 */

import {
  traceGematria,
  buildAgenticProfile,
  computeImpressionMatrix,
} from '../../modules/ai/T13AgenticGematriaBridge.js';

export function mountT13GematriaInspectorPanel(container) {
  container.innerHTML = '';
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px;';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.value = 'Praxos Star System';
  nameInput.placeholder = 'Entity or character name...';
  nameInput.style.cssText = 'padding:6px 8px;border-radius:4px;border:1px solid #475569;background:#0f172a;color:#e2e8f0;min-width:220px;';

  const scopeSel = document.createElement('select');
  scopeSel.innerHTML = '<option value="2">Scope: Player (2)</option><option value="3">Scope: Referee (3=ref)</option>';
  scopeSel.style.cssText = 'padding:6px 8px;border-radius:4px;border:1px solid #475569;background:#0f172a;color:#e2e8f0;';

  const out = document.createElement('pre');
  out.style.cssText = 'background:#0b1220;border:1px solid #334155;border-radius:6px;padding:10px;color:#e2e8f0;font:12px/1.45 ui-monospace,monospace;white-space:pre-wrap;overflow:auto;max-height:220px;';

  const matrixWrap = document.createElement('div');
  matrixWrap.style.cssText = 'margin-top:8px;overflow:auto;';

  const render = () => {
    const name = nameInput.value.trim() || 'Praxos';
    const scope = Number(scopeSel.value);
    const trace = traceGematria(name);
    const profile = buildAgenticProfile(
      {
        name,
        goals: { primary: 'Chart the Wormhole', shadow: 'Conceal the Void debt' },
        traits: ['Curious', 'Resolute'],
        shadowTraits: ['Secretive'],
      },
      { viewerScope: scope }
    );

    const tokenTrace = trace.tokens
      .map((t) => `${t.token}:${t.value}${t.isDigraph ? '*' : ''}`)
      .join(' ');
    out.textContent = `${profile.promptBlock}\n\n[DIGRAPH TRACE]\n${tokenTrace}\nRaw=${trace.rawTotal} -> Reduced=${trace.reduced}`;

    const cast = computeImpressionMatrix([
      { id: 'subject', name },
      { id: 'pilot', name: 'Kathryn Vale' },
      { id: 'rival', name: 'Thane Kor' },
    ]);

    const table = document.createElement('table');
    table.style.cssText = 'border-collapse:collapse;font-size:12px;width:100%;max-width:600px;';
    const headRow = document.createElement('tr');
    headRow.innerHTML = `<th style="border:1px solid #334155;padding:4px 8px;background:#1e293b;">Cast</th>` +
      cast.entities.map((e) => `<th style="border:1px solid #334155;padding:4px 8px;background:#1e293b;">${e.name} (${e.primary})</th>`).join('');
    table.appendChild(headRow);

    cast.matrix.forEach((cells, r) => {
      const tr = document.createElement('tr');
      const label = document.createElement('td');
      label.style.cssText = 'border:1px solid #334155;padding:4px 8px;font-weight:600;background:#0f172a;';
      label.textContent = cast.entities[r].name;
      tr.appendChild(label);
      cells.forEach((cell) => {
        const td = document.createElement('td');
        const bg = cell.self ? '#1e293b' : cell.score >= 3 ? '#064e3b' : cell.score <= -3 ? '#7f1d1d' : '#0f172a';
        td.style.cssText = `border:1px solid #334155;padding:4px 8px;text-align:center;background:${bg};`;
        td.textContent = cell.self ? '—' : `${cell.score} (${cell.tier})`;
        tr.appendChild(td);
      });
      table.appendChild(tr);
    });

    matrixWrap.innerHTML = '';
    matrixWrap.appendChild(table);
  };

  nameInput.addEventListener('input', render);
  scopeSel.addEventListener('change', render);
  row.append(nameInput, scopeSel);
  container.append(row, out, matrixWrap);
  render();
}

export default mountT13GematriaInspectorPanel;
