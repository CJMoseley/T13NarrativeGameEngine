/**
 * NarrativeNodeGraphPanel.js
 *
 * Adapted from Phantasm's `nodeGraphEditorComponent.js` and upgraded with live
 * SVG Bezier edge connectors, backed by `NarrativeDagEngine` (50-step Undo/Redo,
 * cycle detection, and `.ng` export/import).
 */

import { NarrativeDagEngine } from '../../modules/ai/NarrativeDagEngine.js';

export function mountNarrativeNodeGraphPanel(container, ctx = {}) {
  const dag = ctx.narrativeDag || new NarrativeDagEngine();
  if (dag.nodes.size === 0) {
    dag.addNode({ id: 'intro', label: 'Opening Hook', type: 'beat', x: 40, y: 60 });
    dag.addNode({ id: 'ordeal', label: 'First Ordeal', type: 'ordeal', x: 260, y: 120 });
    dag.addNode({ id: 'twist', label: 'Oracle Twist', type: 'twist', x: 480, y: 60 });
    dag.connect('intro', 'ordeal', 'escalate');
    dag.connect('ordeal', 'twist', 'stall');
  }

  container.innerHTML = '';
  const controls = document.createElement('div');
  controls.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;';
  const mkBtn = (text, onClick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.style.cssText = 'padding:5px 10px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;cursor:pointer;font-size:12px;';
    b.addEventListener('click', onClick);
    return b;
  };

  let counter = dag.nodes.size + 1;
  const stage = document.createElement('div');
  stage.style.cssText = 'position:relative;width:100%;height:320px;background:#0b1220;border:1px solid #334155;border-radius:6px;overflow:auto;';

  const render = () => {
    stage.innerHTML = '';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '900');
    svg.setAttribute('height', '320');
    svg.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;';

    for (const e of dag.edges) {
      const a = dag.nodes.get(e.from);
      const b = dag.nodes.get(e.to);
      if (!a || !b) continue;
      const x1 = a.x + 150;
      const y1 = a.y + 28;
      const x2 = b.x;
      const y2 = b.y + 28;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const cx = (x1 + x2) / 2;
      path.setAttribute('d', `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', '#38bdf8');
      path.setAttribute('stroke-width', '2');
      svg.appendChild(path);
    }
    stage.appendChild(svg);

    for (const node of dag.nodes.values()) {
      const card = document.createElement('div');
      card.style.cssText = `position:absolute;left:${node.x}px;top:${node.y}px;width:150px;padding:8px 10px;background:#1e293b;border:1px solid #475569;border-radius:6px;color:#e2e8f0;font-size:12px;`;
      card.innerHTML = `<div style="font-weight:600">${node.label}</div><div style="font-size:10px;color:#94a3b8">${node.type} (${node.id})</div>`;
      stage.appendChild(card);
    }
  };

  controls.append(
    mkBtn('+ Add Beat', () => {
      const id = `beat_${counter++}`;
      const x = 40 + ((counter * 90) % 580);
      const y = 40 + ((counter * 55) % 210);
      dag.addNode({ id, label: `Beat ${counter - 1}`, type: 'beat', x, y });
      render();
    }),
    mkBtn('Undo', () => { dag.undo(); render(); }),
    mkBtn('Redo', () => { dag.redo(); render(); }),
    mkBtn('Topo Sort', () => {
      try {
        const order = dag.topologicalSort();
        if (ctx.writeOut) ctx.writeOut({ panel: 'NarrativeDag', topologicalOrder: order });
      } catch (err) {
        if (ctx.writeOut) ctx.writeOut({ panel: 'NarrativeDag', error: err.message });
      }
    }),
    mkBtn('Export .ng Blob', () => {
      const blob = dag.serializeToNgBlob();
      if (ctx.writeOut) ctx.writeOut({ panel: 'NarrativeDag', format: 'T13_NG_V1', blob });
    })
  );

  container.append(controls, stage);
  render();
  return { dag, render };
}

export default mountNarrativeNodeGraphPanel;
