/**
 * T13UniversalSolvers.js
 * Wave 20 — Universal, data-parameterized solver facade over `t13_vm.wasm`.
 * Zero static node:* imports. Zero Math.random(). Zero game-specific overfitting.
 */

export const VM_OPCODES = Object.freeze({
  // 0..=11 Stack, Registers, RAM
  NOP: 0, HALT: 1, PUSH_IMM: 2, POP: 3, DUP: 4, SWAP: 5,
  LOAD_REG: 6, STORE_REG: 7, LOAD_MEM: 8, STORE_MEM: 9,
  LOAD_MEM_IND: 10, STORE_MEM_IND: 11,
  // 12..=25 Math
  ADD: 12, SUB: 13, MUL: 14, DIV: 15, MOD: 16, NEG: 17, ABS: 18,
  MIN: 19, MAX: 20, CLAMP: 21, SIN: 22, COS: 23, SQRT: 24, POW: 25,
  // 26..=37 Comparisons, Logic, PRNG, Signals
  CMP_EQ: 26, CMP_LT: 27, CMP_LE: 28, CMP_GT: 29, CMP_GE: 30,
  AND: 31, OR: 32, NOT: 33, XOR: 34, PRNG_NEXT: 35,
  SIGNAL_EMIT: 36, SIGNAL_RECV: 37,
  // 38..=47 Control Flow, FIFO, Yield, Assert
  JMP: 38, JZ: 39, JNZ: 40, CALL: 41, RET: 42, LOOP_DEC_JNZ: 43,
  FIFO_PUSH: 44, FIFO_POP: 45, YIELD: 46, ASSERT: 47,
  // 48..=59 Spatial Sensing, AI Probes, Nav, Neural Ops
  SENSE_PROXIMITY: 48, SENSE_ANGLE: 49, SENSE_OCCLUSION: 50,
  SENSE_SHAPECAST: 51, SENSE_PROBE_ARRAY: 52, NAV_ASTAR_STEP: 53,
  NAV_FLOW_SAMPLE: 54, NN_DOT: 55, NN_RELU: 56, NN_TANH: 57,
  NN_SIGMOID: 58, SENSE_SIGNATURE: 59,
  // 60..=69 Fields, Pheromone, Splats, Cycles
  FIELD_SAMPLE: 60, FIELD_GRAD_X: 61, FIELD_GRAD_Y: 62,
  FIELD_DELTA_ADD: 63, FIELD_DELTA_SET: 64, PHEROMONE_DEPOSIT: 65,
  PHEROMONE_SAMPLE: 66, VECTOR_FLOW_SAMPLE: 67, SPLAT_EMIT: 68,
  CYCLE_SAMPLE: 69,
  // 70..=80 Physics, Graph, World-State, Terminal I/O
  PHYS_IMPULSE: 70, PHYS_LOCK: 71, PHYS_BAKE: 72, JOINT_TETHER: 73,
  PORTAL_LINK: 74, POCKET_SCALE: 75, WORLD_GET: 76, WORLD_SET: 77,
  GRAPH_MUTATE: 78, TERM_READ: 79, TERM_WRITE: 80,
});

export const SENSORY_CHANNEL_BITS = Object.freeze({
  THERMAL_IR: 1 << 0,
  SCENT_TRAIL: 1 << 1,
  AURA_VISION: 1 << 2,
  DOUBLE_SHADOW: 1 << 3,
  NO_REFLECTION: 1 << 4,
  customBit: (slot) => 1 << (slot & 31),
});

export const CYCLE_PRESETS = Object.freeze({
  FIVE_ELEMENT_BIORHYTHM: Object.freeze({
    poolCoeff: 7.0,
    poolExp: 2.0,
    interferenceTriggerCount: 3,
    activeThreshold: 0.0,
    cycles: Object.freeze([
      // Fire -> Earth -> Water -> Air -> Fire (parent support), grandchild predation
      { id: 'fire', period: 23, phase: 0.0, amplitude: 10.0, parentIdx: 3, grandchildIdx: 2, weight: 0.5 },
      { id: 'earth', period: 28, phase: 0.0, amplitude: 10.0, parentIdx: 0, grandchildIdx: 3, weight: 0.5 },
      { id: 'water', period: 33, phase: 0.0, amplitude: 10.0, parentIdx: 1, grandchildIdx: 4, weight: 0.5 },
      { id: 'air', period: 38, phase: 0.0, amplitude: 10.0, parentIdx: 2, grandchildIdx: 0, weight: 0.5 },
      { id: 'aether', period: 53, phase: 0.0, amplitude: 10.0, parentIdx: -1, grandchildIdx: 1, weight: 0.5 },
    ]),
  }),
  TIDAL_LUNAR: Object.freeze({
    poolCoeff: 12.0,
    poolExp: 1.5,
    interferenceTriggerCount: 2,
    activeThreshold: 0.0,
    cycles: Object.freeze([
      { id: 'lunar_synodic', period: 29.53, phase: 0.0, amplitude: 1.0, parentIdx: -1, grandchildIdx: 1, weight: 0.3 },
      { id: 'solar_tidal', period: 182.62, phase: 0.5, amplitude: 0.6, parentIdx: 0, grandchildIdx: -1, weight: 0.2 },
    ]),
  }),
});

export const CHRONOLOGICAL_PRESETS = Object.freeze({
  THREE_ERA_SETTLEMENT: Object.freeze([
    { name: 'Primordial', deltaRadius: 6.0, deltaVal: 0.4, seedOffset: 101n },
    { name: 'Medieval', deltaRadius: 3.5, deltaVal: 0.25, seedOffset: 202n },
    { name: 'Victorian', deltaRadius: 2.0, deltaVal: -0.15, seedOffset: 303n },
  ]),
});

export class T13BytecodeVM {
  constructor(wasmBridge) {
    this.wasm = wasmBridge;
  }

  get opcodeCount() {
    return this.wasm.opcodeCount();
  }

  reset(seed = 0x9e3779b97f4a7c15n) {
    this.wasm.reset(seed);
  }

  assemble(instructions = []) {
    const ops = this.wasm.getOpcodesView(instructions.length);
    const args = this.wasm.getArgsView(instructions.length);
    for (let i = 0; i < instructions.length; i++) {
      const ins = instructions[i];
      if (typeof ins === 'string') {
        ops[i] = VM_OPCODES[ins] ?? 0;
        args[i] = 0;
      } else if (Array.isArray(ins)) {
        ops[i] = typeof ins[0] === 'string' ? (VM_OPCODES[ins[0]] ?? 0) : (ins[0] & 0xff);
        args[i] = Number(ins[1] ?? 0);
      } else {
        ops[i] = typeof ins.op === 'string' ? (VM_OPCODES[ins.op] ?? 0) : (ins.op & 0xff);
        args[i] = Number(ins.arg ?? 0);
      }
    }
    return instructions.length;
  }

  run(codeLen, maxSteps = 10000) {
    const status = this.wasm.exec(codeLen, maxSteps);
    return { status, top: this.wasm.stackTop(), cmdCount: this.wasm.cmdCount() };
  }
}

export class T13SensoryAndNavSolver {
  constructor(wasmBridge) {
    this.wasm = wasmBridge;
  }

  scanPositionalProbes(entities, origin, headingRad, fovRad, maxRange, numRays) {
    const ev = this.wasm.getAiEntitiesView(entities.length);
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      const b = i * 8;
      ev[b] = e.x ?? 0;
      ev[b + 1] = e.y ?? 0;
      ev[b + 2] = e.z ?? 0;
      ev[b + 3] = e.radius ?? 0.5;
      ev[b + 4] = e.vx ?? 0;
      ev[b + 5] = e.vy ?? 0;
      ev[b + 6] = e.tagId ?? 0;
      ev[b + 7] = e.signal ?? 0;
    }
    const hits = this.wasm.probeScan(
      entities.length,
      origin[0] ?? 0, origin[1] ?? 0, origin[2] ?? 0,
      headingRad, fovRad, maxRange, numRays
    );
    const out = this.wasm.getAiProbeOutView(numRays);
    const probes = [];
    for (let r = 0; r < numRays; r++) {
      const ob = r * 8;
      probes.push({
        distNorm: out[ob],
        dirX: out[ob + 1],
        dirY: out[ob + 2],
        relVx: out[ob + 3],
        relVy: out[ob + 4],
        hitTag: out[ob + 5],
        hitSignal: out[ob + 6],
        hit: out[ob + 7] > 0.5,
      });
    }
    return { hits, probes };
  }

  runMlpLayer(inputVec, weightsFlat, biasVec, activation = 'linear') {
    const actMap = { linear: 0, relu: 1, tanh: 2, sigmoid: 3 };
    const inDim = inputVec.length;
    const outDim = biasVec.length;
    this.wasm.getAiNnInView(inDim).set(inputVec);
    this.wasm.getAiNnWeightsView(inDim * outDim).set(weightsFlat);
    this.wasm.getAiNnBiasView(outDim).set(biasVec);
    this.wasm.mlpForward(inDim, outDim, actMap[activation] ?? 0);
    return Array.from(this.wasm.getAiNnOutView(outDim));
  }

  solveGridAStar(w, h, costs, start, goal, allowDiag = false) {
    this.wasm.getNavGridCostView(w * h).set(costs);
    const len = this.wasm.astarGrid(w, h, start[0], start[1], goal[0], goal[1], allowDiag);
    const raw = this.wasm.getNavPathOutView(len);
    const path = [];
    for (let i = 0; i < len; i++) {
      path.push([raw[i * 2], raw[i * 2 + 1]]);
    }
    return path;
  }

  solveGraphAStar(nodes, startNode, goalNode) {
    const n = nodes.length;
    const coords = this.wasm.getNavGraphCoordsView(n);
    const edges = this.wasm.getNavGraphEdgesView(n);
    edges.fill(-1.0);
    for (let i = 0; i < n; i++) {
      const nd = nodes[i];
      coords[i * 3] = nd.x ?? 0;
      coords[i * 3 + 1] = nd.y ?? 0;
      coords[i * 3 + 2] = nd.z ?? 0;
      const list = nd.edges ?? [];
      for (let k = 0; k < Math.min(list.length, 8); k++) {
        edges[i * 16 + k * 2] = list[k].to;
        edges[i * 16 + k * 2 + 1] = list[k].weight ?? 1.0;
      }
    }
    const len = this.wasm.astarGraph(n, startNode, goalNode);
    return Array.from(this.wasm.getNavGraphPathOutView(len));
  }

  solveFlowField(w, h, costs, goal) {
    this.wasm.getNavGridCostView(w * h).set(costs);
    const visited = this.wasm.flowField(w, h, goal[0], goal[1]);
    const vecs = this.wasm.getFlowVecOutView(w * h);
    return { visited, vectors: new Float32Array(vecs) };
  }
}

export class T13CycleAndEphemerisSolver {
  constructor(wasmBridge) {
    this.wasm = wasmBridge;
  }

  evaluate(timeDays, config) {
    const cycles = config.cycles ?? [];
    const cfg = this.wasm.getCyclesCfgView(cycles.length);
    for (let i = 0; i < cycles.length; i++) {
      const c = cycles[i];
      const b = i * 6;
      cfg[b] = c.period;
      cfg[b + 1] = c.phase ?? 0;
      cfg[b + 2] = c.amplitude ?? 1;
      cfg[b + 3] = c.parentIdx ?? -1;
      cfg[b + 4] = c.grandchildIdx ?? -1;
      cfg[b + 5] = c.weight ?? 0.5;
    }
    const activeCount = this.wasm.evalCycleSystem(
      timeDays,
      cycles.length,
      config.poolCoeff ?? 7.0,
      config.poolExp ?? 2.0,
      config.interferenceTriggerCount ?? 0,
      config.activeThreshold ?? 0.0
    );
    const out = this.wasm.getCyclesOutView(cycles.length);
    const results = cycles.map((c, i) => ({
      id: c.id,
      base: out[i * 4],
      result: out[i * 4 + 1],
      poolCap: out[i * 4 + 2],
      overchargeBreach: out[i * 4 + 3],
    }));
    return { activeCount, results };
  }

  diurnalAltitude(latRad, declRad, hourAngleRad) {
    return this.wasm.diurnalAltitude(latRad, declRad, hourAngleRad);
  }

  planetaryHour(weekday, hourIdx) {
    return this.wasm.planetaryHour(weekday, hourIdx);
  }
}

export class T13ProceduralFieldAndWfcSolver {
  constructor(wasmBridge) {
    this.wasm = wasmBridge;
  }

  clearDeltas() { this.wasm.deltaClear(); }
  addDelta(x, y, z, radius, deltaVal) { return this.wasm.deltaAdd(x, y, z, radius, deltaVal); }
  sampleField(seed, x, y, z) { return this.wasm.evalIsomorphicField(seed, x, y, z); }

  vegetationSuppressionAt(compactionDensity) {
    return 1.0 / Math.max(1.0, 1.0 + compactionDensity);
  }

  stepSlimeMold(w, h, agentCount, dt, opts = {}) {
    return this.wasm.slimeMoldStep(
      w, h, agentCount, dt,
      opts.deposit ?? 0.5, opts.decay ?? 0.05, opts.diffuse ?? 0.15
    );
  }

  collapseIrregularWfc(nodeCount, adjLists, stateRules, gridWeight = 0.5, seed = 42n) {
    const adj = this.wasm.getWfcGraphAdjView(nodeCount);
    adj.fill(-1);
    for (let i = 0; i < nodeCount; i++) {
      const list = adjLists[i] ?? [];
      for (let k = 0; k < Math.min(list.length, 8); k++) {
        adj[i * 8 + k] = list[k];
      }
    }
    const rules = this.wasm.getWfcStateRulesView(stateRules.length);
    for (let s = 0; s < stateRules.length; s++) {
      rules[s] = BigInt(stateRules[s]);
    }
    const collapsed = this.wasm.collapseIrregularGraphWfc(nodeCount, stateRules.length, gridWeight, seed);
    return {
      collapsed,
      states: Array.from(this.wasm.getWfcCollapseOutView(nodeCount)),
    };
  }

  runChronologicalPasses(baseSeed, passes = CHRONOLOGICAL_PRESETS.THREE_ERA_SETTLEMENT, anchor = [4, 4, 0]) {
    this.clearDeltas();
    const snapshots = [];
    for (let i = 0; i < passes.length; i++) {
      const p = passes[i];
      this.addDelta(anchor[0] + i, anchor[1], anchor[2], p.deltaRadius, p.deltaVal);
      snapshots.push({
        name: p.name,
        sampleAtAnchor: this.sampleField(BigInt(baseSeed) + BigInt(p.seedOffset ?? 0n), anchor[0], anchor[1], anchor[2]),
      });
    }
    return snapshots;
  }
}

export class T13GraphMutatorAndSignatureEngine {
  constructor(wasmBridge) {
    this.wasm = wasmBridge;
  }

  mutateRegion(nodeCount, sourceNode, maxHops, costScale, tagOrMask, sealEdges = false) {
    return this.wasm.mutateGraphRegion(nodeCount, sourceNode, maxHops, costScale, tagOrMask, sealEdges);
  }

  evaluateSignatures(entities, observerMask, observerSensitivity = 1.0) {
    const masks = this.wasm.getSigMasksView(entities.length);
    const params = this.wasm.getSigParamsView(entities.length);
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      masks[i] = e.mask >>> 0;
      params[i * 3] = e.intensity ?? 1.0;
      params[i * 3 + 1] = e.disguise ?? 0.0;
      params[i * 3 + 2] = e.isMimic ? 1.0 : 0.0;
    }
    const detectedCount = this.wasm.evaluateSignatures(entities.length, observerMask, observerSensitivity);
    const out = this.wasm.getSigDetectOutView(entities.length);
    return {
      detectedCount,
      signals: Array.from(out),
    };
  }
}
