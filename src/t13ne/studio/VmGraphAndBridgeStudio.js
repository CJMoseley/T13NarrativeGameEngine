/**
 * VmGraphAndBridgeStudio.js
 * Wave 21.5 — Visual `t13-vm` Node Graph Compiler, Input Action Map Editor & Local Native Client Bridge Inspector.
 * Zero static node:* imports. Zero Math.random().
 */

export class VmNodeGraphEditor {
  constructor() {
    this.nodes = [];
    this.edges = [];
  }

  clear() {
    this.nodes = [];
    this.edges = [];
  }

  addNode(node) {
    if (!node?.id || !node?.kind) throw new Error('VM graph node requires id and kind');
    this.nodes.push({ ...node });
    return node.id;
  }

  connect(fromNodeId, toNodeId, toPort = 0) {
    this.edges.push({ from: fromNodeId, to: toNodeId, port: toPort });
  }

  compileToInstructions() {
    const byId = new Map(this.nodes.map((n) => [n.id, n]));
    const inDeg = new Map(this.nodes.map((n) => [n.id, 0]));
    const incoming = new Map(this.nodes.map((n) => [n.id, []]));
    for (const e of this.edges) {
      if (byId.has(e.from) && byId.has(e.to)) {
        inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
        incoming.get(e.to).push(e);
      }
    }

    // Kahn topological sort
    const queue = [];
    for (const [id, deg] of inDeg.entries()) {
      if (deg === 0) queue.push(id);
    }
    const order = [];
    while (queue.length > 0) {
      const id = queue.shift();
      order.push(byId.get(id));
      for (const e of this.edges) {
        if (e.from === id && inDeg.has(e.to)) {
          const nd = inDeg.get(e.to) - 1;
          inDeg.set(e.to, nd);
          if (nd === 0) queue.push(e.to);
        }
      }
    }

    const instructions = [];
    let hasHalt = false;
    for (const node of order) {
      switch (node.kind) {
        case 'const':
          instructions.push(['PUSH_IMM', Number(node.value ?? 0)]);
          break;
        case 'load_reg':
          instructions.push(['LOAD_REG', Number(node.reg ?? 0)]);
          break;
        case 'store_reg':
          instructions.push(['STORE_REG', Number(node.reg ?? 0)]);
          break;
        case 'world_get':
          instructions.push(['WORLD_GET', Number(node.slot ?? 0)]);
          break;
        case 'world_set':
          instructions.push(['WORLD_SET', Number(node.slot ?? 0)]);
          break;
        case 'term_read':
          instructions.push(['TERM_READ', Number(node.slot ?? 0)]);
          break;
        case 'term_write':
          instructions.push(['TERM_WRITE', Number(node.slot ?? 0)]);
          break;
        case 'math':
          instructions.push([String(node.op || 'ADD').toUpperCase(), 0]);
          break;
        case 'compare':
          instructions.push([String(node.op || 'CMP_EQ').toUpperCase(), 0]);
          break;
        case 'sense_proximity':
          instructions.push(['SENSE_PROXIMITY', 0]);
          break;
        case 'field_sample':
          instructions.push(['FIELD_SAMPLE', 0]);
          break;
        case 'cycle_sample':
          instructions.push(['CYCLE_SAMPLE', Number(node.cycleIdx ?? 0)]);
          break;
        case 'phys_impulse':
          instructions.push(['PHYS_IMPULSE', 0]);
          break;
        case 'halt':
          instructions.push(['HALT', 0]);
          hasHalt = true;
          break;
        default:
          throw new Error(`Unsupported VM graph node kind: ${node.kind}`);
      }
    }
    if (!hasHalt) instructions.push(['HALT', 0]);
    return instructions;
  }

  compileAndRun(vm, maxSteps = 1000) {
    const instructions = this.compileToInstructions();
    vm.reset();
    const len = vm.assemble(instructions);
    const res = vm.run(len, maxSteps);
    return {
      ...res,
      termOut: Array.from(vm.wasm.getTermOutView().subarray(0, 8)),
      instructions,
    };
  }
}

export class InputActionMapEditor {
  constructor(initialMap = null) {
    this.actions = initialMap?.actions
      ? JSON.parse(JSON.stringify(initialMap.actions))
      : {
          move_forward: { keyboard: 'KeyW', gamepad: 'LeftStickY+', hotas: 'Pitch-' },
          move_back: { keyboard: 'KeyS', gamepad: 'LeftStickY-', hotas: 'Pitch+' },
          primary_action: { keyboard: 'Space', mouse: 'LeftButton', gamepad: 'South', hotas: 'Trigger1' },
          pause_menu: { keyboard: 'Escape', gamepad: 'Start' },
        };
    this.deadzones = {};
  }

  rebind(action, device, binding) {
    if (!this.actions[action]) this.actions[action] = {};
    this.actions[action][device] = binding;
    return this.actions[action];
  }

  findConflicts(device, binding) {
    const hits = [];
    for (const [action, map] of Object.entries(this.actions)) {
      if (map[device] === binding) hits.push(action);
    }
    return hits;
  }

  setAxisDeadzone(action, dz) {
    this.deadzones[action] = Math.max(0, Math.min(0.95, Number(dz)));
    return this.deadzones[action];
  }

  exportJson() {
    return JSON.stringify({ actions: this.actions, deadzones: this.deadzones }, null, 2);
  }

  importJson(jsonStr) {
    const parsed = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
    if (parsed.actions) this.actions = JSON.parse(JSON.stringify(parsed.actions));
    if (parsed.deadzones) this.deadzones = { ...parsed.deadzones };
    return true;
  }
}

export class NativeClientBridgeInspector {
  constructor(port = 13130) {
    this.port = port;
    this.endpoint = `http://127.0.0.1:${port}`;
  }

  buildBridgeCommand() {
    return `cargo run --manifest-path crates/Cargo.toml --bin t13-client-native -- --serve-bridge ${this.port}`;
  }

  async probeHealth(fetchImpl = globalThis.fetch) {
    if (typeof fetchImpl !== 'function') {
      return { reachable: false, endpoint: this.endpoint, status: 'no_fetch', capabilities: null };
    }
    try {
      const resp = await fetchImpl(`${this.endpoint}/health`);
      if (!resp.ok) {
        return { reachable: false, endpoint: this.endpoint, status: `http_${resp.status}`, capabilities: null };
      }
      const data = await resp.json().catch(() => ({}));
      return { reachable: true, endpoint: this.endpoint, status: 'online', capabilities: data };
    } catch {
      return { reachable: false, endpoint: this.endpoint, status: 'offline', capabilities: null };
    }
  }
}
