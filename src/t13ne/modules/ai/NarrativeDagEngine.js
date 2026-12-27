/**
 * NarrativeDagEngine.js
 *
 * Pure browser + Node ESM port of Phantasm's `NodeGraphEngine` with:
 *   - Nodes & directed edges
 *   - Topological sort with cycle detection
 *   - 50-step Undo/Redo history
 *   - Browser-safe `.ng` serialization using TextEncoder/TextDecoder + base64
 *     (`T13_NG_V1::` prefix; also reads `PHANTASM_NG_V1::`)
 */

const MAX_HISTORY = 50;
const NG_PREFIX = 'T13_NG_V1::';
const LEGACY_NG_PREFIX = 'PHANTASM_NG_V1::';

function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return typeof btoa === 'function'
    ? btoa(binary)
    : Buffer.from(bytes).toString('base64');
}

function base64ToUtf8(b64) {
  if (typeof atob === 'function') {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return new TextDecoder().decode(Buffer.from(b64, 'base64'));
}

export class NarrativeDagEngine {
  constructor() {
    this.nodes = new Map();
    this.edges = [];
    this.undoStack = [];
    this.redoStack = [];
  }

  _snapshot() {
    return JSON.stringify({
      nodes: [...this.nodes.values()],
      edges: this.edges,
    });
  }

  _restore(snap) {
    const parsed = JSON.parse(snap);
    this.nodes = new Map((parsed.nodes || []).map((n) => [n.id, n]));
    this.edges = Array.isArray(parsed.edges) ? parsed.edges : [];
  }

  _pushUndo() {
    this.undoStack.push(this._snapshot());
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  addNode({ id, label, type = 'beat', x = 80, y = 80, data = {} }) {
    if (!id) throw new Error('Node id is required');
    this._pushUndo();
    const node = { id: String(id), label: String(label || id), type, x, y, data: { ...data } };
    this.nodes.set(node.id, node);
    return node;
  }

  removeNode(id) {
    if (!this.nodes.has(id)) return false;
    this._pushUndo();
    this.nodes.delete(id);
    this.edges = this.edges.filter((e) => e.from !== id && e.to !== id);
    return true;
  }

  connect(from, to, label = '') {
    if (!this.nodes.has(from) || !this.nodes.has(to)) {
      throw new Error(`Cannot connect missing node(s): ${from} -> ${to}`);
    }
    if (this.edges.some((e) => e.from === from && e.to === to)) return false;
    this._pushUndo();
    this.edges.push({ from, to, label });
    return true;
  }

  disconnect(from, to) {
    const prev = this.edges.length;
    const next = this.edges.filter((e) => !(e.from === from && e.to === to));
    if (next.length === prev) return false;
    this._pushUndo();
    this.edges = next;
    return true;
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(this._snapshot());
    this._restore(this.undoStack.pop());
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(this._snapshot());
    this._restore(this.redoStack.pop());
    return true;
  }

  /**
   * Kahn's algorithm topological sort. Throws on cycles.
   */
  topologicalSort() {
    const inDeg = new Map();
    const adj = new Map();
    for (const id of this.nodes.keys()) {
      inDeg.set(id, 0);
      adj.set(id, []);
    }
    for (const e of this.edges) {
      if (!adj.has(e.from) || !inDeg.has(e.to)) continue;
      adj.get(e.from).push(e.to);
      inDeg.set(e.to, inDeg.get(e.to) + 1);
    }
    const queue = [];
    for (const [id, deg] of inDeg) {
      if (deg === 0) queue.push(id);
    }
    const order = [];
    while (queue.length > 0) {
      const cur = queue.shift();
      order.push(cur);
      for (const nxt of adj.get(cur)) {
        const d = inDeg.get(nxt) - 1;
        inDeg.set(nxt, d);
        if (d === 0) queue.push(nxt);
      }
    }
    if (order.length !== this.nodes.size) {
      throw new Error('Cycle detected in NarrativeDagEngine');
    }
    return order;
  }

  toJSON() {
    return {
      nodes: [...this.nodes.values()],
      edges: [...this.edges],
    };
  }

  serializeToNgBlob() {
    return `${NG_PREFIX}${utf8ToBase64(JSON.stringify(this.toJSON()))}`;
  }

  deserializeFromNgBlob(blob) {
    const raw = String(blob || '');
    let payload = null;
    if (raw.startsWith(NG_PREFIX)) payload = raw.slice(NG_PREFIX.length);
    else if (raw.startsWith(LEGACY_NG_PREFIX)) payload = raw.slice(LEGACY_NG_PREFIX.length);
    else throw new Error('Invalid .ng blob prefix');
    this._pushUndo();
    this._restore(base64ToUtf8(payload));
    return this.toJSON();
  }
}

export default NarrativeDagEngine;
