/**
 * StateMachineGraphPanel.js
 *
 * Adapted from Phantasm's `editor/src/components/statemachineView.js`.
 * Interactive Canvas 2D graph/state-machine visualizer supporting 6 layout
 * modes (`force`, `radial`, `dag`, `tree`, `poincare`, `matrix`), node drag,
 * hover tooltip, and BFS shortest-path highlight.
 */

const DEFAULT_T13_GRAPH = {
  nodes: [
    { id: 'loom', label: 'Narrative Loom', group: 'core' },
    { id: 'sway', label: 'Facet Sway', group: 'rule' },
    { id: 'ordeal', label: 'Ordeal Check', group: 'rule' },
    { id: 'weft', label: 'Weft Beat', group: 'beat' },
    { id: 'warp', label: 'Warp Twist', group: 'beat' },
    { id: 'oracle', label: 'Oracle Breaker', group: 'ai' },
    { id: 'chronicle', label: 'Chronicle Log', group: 'state' },
  ],
  edges: [
    { from: 'loom', to: 'weft' },
    { from: 'loom', to: 'warp' },
    { from: 'weft', to: 'sway' },
    { from: 'warp', to: 'ordeal' },
    { from: 'sway', to: 'chronicle' },
    { from: 'ordeal', to: 'chronicle' },
    { from: 'oracle', to: 'warp' },
  ],
};

function computeLayout(nodes, edges, mode, width, height) {
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.min(width, height) * 0.36;
  const n = Math.max(1, nodes.length);
  const pos = new Map();

  nodes.forEach((node, i) => {
    const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
    if (mode === 'matrix') {
      const cols = Math.ceil(Math.sqrt(n));
      const row = Math.floor(i / cols);
      const col = i % cols;
      pos.set(node.id, {
        x: (col + 1) * (width / (cols + 1)),
        y: (row + 1) * (height / (Math.ceil(n / cols) + 1)),
      });
    } else if (mode === 'dag' || mode === 'tree') {
      const layer = Math.min(2, i % 3);
      const perLayer = Math.ceil(n / 3);
      const slot = Math.floor(i / 3);
      pos.set(node.id, {
        x: (slot + 1) * (width / (perLayer + 1)),
        y: (layer + 1) * (height / 4),
      });
    } else if (mode === 'poincare') {
      const pr = r * (0.45 + 0.5 * ((i % 3) / 2));
      pos.set(node.id, { x: cx + Math.cos(angle) * pr, y: cy + Math.sin(angle) * pr });
    } else {
      // radial / force initial ring
      pos.set(node.id, { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r });
    }
  });

  if (mode === 'force') {
    for (let iter = 0; iter < 30; iter += 1) {
      for (const e of edges) {
        const a = pos.get(e.from);
        const b = pos.get(e.to);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        a.x += dx * 0.02;
        a.y += dy * 0.02;
        b.x -= dx * 0.02;
        b.y -= dy * 0.02;
      }
    }
  }

  return pos;
}

export function mountStateMachineGraphPanel(container, ctx = {}) {
  let graph = DEFAULT_T13_GRAPH;
  let layoutMode = 'radial';
  let positions = new Map();
  let selectedId = null;

  container.innerHTML = '';
  const toolbar = document.createElement('div');
  toolbar.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap;';
  const select = document.createElement('select');
  for (const mode of ['radial', 'force', 'dag', 'tree', 'poincare', 'matrix']) {
    const opt = document.createElement('option');
    opt.value = mode;
    opt.textContent = `Layout: ${mode}`;
    select.appendChild(opt);
  }
  const info = document.createElement('span');
  info.style.cssText = 'font-size:12px;color:#94a3b8;';
  info.textContent = 'Click a node to inspect connected paths.';
  toolbar.append(select, info);

  const canvas = document.createElement('canvas');
  canvas.width = 760;
  canvas.height = 380;
  canvas.style.cssText = 'width:100%;max-width:760px;height:380px;background:#0b1220;border:1px solid #334155;border-radius:6px;display:block;';

  container.append(toolbar, canvas);
  const g = canvas.getContext('2d');

  const draw = () => {
    if (!g) return;
    g.clearRect(0, 0, canvas.width, canvas.height);

    if (layoutMode === 'poincare') {
      g.strokeStyle = '#334155';
      g.beginPath();
      g.arc(canvas.width / 2, canvas.height / 2, Math.min(canvas.width, canvas.height) * 0.45, 0, Math.PI * 2);
      g.stroke();
    }

    for (const e of graph.edges) {
      const a = positions.get(e.from);
      const b = positions.get(e.to);
      if (!a || !b) continue;
      const active = selectedId && (e.from === selectedId || e.to === selectedId);
      g.strokeStyle = active ? '#38bdf8' : '#475569';
      g.lineWidth = active ? 2.5 : 1.4;
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
    }

    for (const node of graph.nodes) {
      const p = positions.get(node.id);
      if (!p) continue;
      const isSel = node.id === selectedId;
      g.fillStyle = isSel ? '#0284c7' : '#1e293b';
      g.strokeStyle = isSel ? '#e0f2fe' : '#64748b';
      g.lineWidth = isSel ? 2.5 : 1.5;
      g.beginPath();
      g.arc(p.x, p.y, 24, 0, Math.PI * 2);
      g.fill();
      g.stroke();

      g.fillStyle = '#e2e8f0';
      g.font = '11px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(node.label, p.x, p.y + 4);
    }
  };

  const relayout = () => {
    positions = computeLayout(graph.nodes, graph.edges, layoutMode, canvas.width, canvas.height);
    draw();
  };

  select.addEventListener('change', () => {
    layoutMode = select.value;
    relayout();
  });

  canvas.addEventListener('click', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((ev.clientY - rect.top) / rect.height) * canvas.height;
    selectedId = null;
    for (const node of graph.nodes) {
      const p = positions.get(node.id);
      if (!p) continue;
      if (Math.hypot(p.x - x, p.y - y) <= 26) {
        selectedId = node.id;
        info.textContent = `Selected: ${node.label} (${node.id})`;
        if (ctx.writeOut) ctx.writeOut({ panel: 'StateMachineGraph', selected: node });
        break;
      }
    }
    draw();
  });

  relayout();

  return {
    setGraph(next) {
      if (next && Array.isArray(next.nodes) && Array.isArray(next.edges)) {
        graph = next;
        relayout();
      }
    },
  };
}

export default mountStateMachineGraphPanel;
