/**
 * SceneStudioController.js
 * Wave 21.2 — Scene Hierarchy, Prefabs, Gizmos, Undo/Redo, Viewport Overlays & Play-in-Editor (PIE).
 * Zero static node:* imports. Zero Math.random().
 */

export const GIZMO_MODES = Object.freeze([
  'translate',
  'rotate',
  'scale',
  'spline_point',
  'collider_bounds',
]);

export const PREFAB_LIBRARY = Object.freeze([
  { id: 'camera_rig', label: 'Camera Rig', type: 'camera_rig', components: { Camera: { fov: 60 } } },
  { id: 'player_actor', label: 'Player Actor', type: 'player_actor', components: { PhysicsBody: { mass: 1, radius: 0.5 }, PatternIdentity: { t13ngeId: '', kind: 'pc', tapestry: 'universal', displayName: 'Player Actor', model: '', skin: '' } } },
  { id: 'npc_agent', label: 'NPC Agent', type: 'npc_agent', components: { PhysicsBody: { mass: 1, radius: 0.5 }, AiProbe: { rays: 5 }, PatternIdentity: { t13ngeId: '', kind: 'npc', tapestry: 'universal', displayName: 'NPC Agent', model: '', skin: '' }, GraceBrain: { geleId: '', gelePath: '', mode: 'npc_actor', profileId: '', hasPacket: false } } },
  { id: 'light_probe', label: 'Light Probe', type: 'light_probe', components: { Light: { intensity: 1.0, color: '#ffffff' } } },
  { id: 'physics_prop', label: 'Physics Prop', type: 'physics_prop', components: { PhysicsBody: { mass: 2, radius: 0.6 }, PatternIdentity: { t13ngeId: '', kind: 'prop', tapestry: 'universal', displayName: 'Physics Prop', model: '', skin: '' } } },
  { id: 'spline_track', label: 'Spline Track', type: 'spline_track', components: { Spline: { closed: false, radius: 12 } } },
  { id: 'trigger_volume', label: 'Trigger Volume', type: 'trigger_volume', components: { Trigger: { radius: 3.0 } } },
  { id: 'portal_gate', label: 'Portal Gate', type: 'portal_gate', components: { Portal: { targetScene: null } } },
  { id: 'tilemap_layer', label: 'Tilemap Layer', type: 'tilemap_layer', components: { Tilemap: { width: 32, height: 32, tileSize: 32 } } },
]);

function cloneDeep(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function defaultTransform() {
  return { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] };
}

export class SceneStudioController {
  constructor(initialScene = null) {
    this._idSeq = 1;
    this.nodes = [];
    this.selectedId = null;
    this.gizmoMode = 'translate';
    this.gridSnap = 0;
    this.viewportOverlay = { fogOfWar: false, sensoryLensMask: 0 };
    this.prefabs = new Map(PREFAB_LIBRARY.map((p) => [p.id, cloneDeep(p)]));
    this._undoStack = [];
    this._redoStack = [];

    // PIE state
    this.pieState = 'stopped'; // 'stopped' | 'playing' | 'paused'
    this.pieTick = 0;
    this.pieTimeSec = 0;
    this._pieSnapshot = null;

    if (initialScene?.nodes) {
      this.nodes = cloneDeep(initialScene.nodes);
    } else {
      this.addNode({ id: 'root', name: 'SceneRoot', type: 'group' }, null, false);
    }
  }

  _pushUndo() {
    this._undoStack.push(cloneDeep(this.nodes));
    if (this._undoStack.length > 64) this._undoStack.shift();
    this._redoStack.length = 0;
  }

  _snap(val) {
    if (this.gridSnap > 0) {
      return Math.round(val / this.gridSnap) * this.gridSnap;
    }
    return val;
  }

  getNode(id) {
    return this.nodes.find((n) => n.id === id) || null;
  }

  addNode(spec = {}, parentId = 'root', recordUndo = true) {
    if (recordUndo) this._pushUndo();
    const id = spec.id || `node_${this._idSeq++}`;
    const node = {
      id,
      name: spec.name || id,
      type: spec.type || 'entity',
      parentId: parentId ?? null,
      transform: spec.transform ? cloneDeep(spec.transform) : defaultTransform(),
      velocity: spec.velocity ? [...spec.velocity] : [0, 0, 0],
      components: spec.components ? cloneDeep(spec.components) : {},
      tags: Array.isArray(spec.tags) ? [...spec.tags] : [],
    };
    this.nodes.push(node);
    return node;
  }

  removeNode(id) {
    if (id === 'root') return false;
    const exists = this.getNode(id);
    if (!exists) return false;
    this._pushUndo();
    const toRemove = new Set([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of this.nodes) {
        if (toRemove.has(n.parentId) && !toRemove.has(n.id)) {
          toRemove.add(n.id);
          changed = true;
        }
      }
    }
    this.nodes = this.nodes.filter((n) => !toRemove.has(n.id));
    if (toRemove.has(this.selectedId)) this.selectedId = null;
    return true;
  }

  reparentNode(id, newParentId) {
    const node = this.getNode(id);
    if (!node || id === newParentId) return false;
    if (newParentId !== null && !this.getNode(newParentId)) return false;
    this._pushUndo();
    node.parentId = newParentId;
    return true;
  }

  duplicateNode(id) {
    const src = this.getNode(id);
    if (!src) return null;
    const copy = cloneDeep(src);
    copy.id = `node_${this._idSeq++}`;
    copy.name = `${src.name}_copy`;
    copy.transform.pos[0] += 1;
    return this.addNode(copy, src.parentId, true);
  }

  selectNode(id) {
    this.selectedId = id && this.getNode(id) ? id : null;
    return this.selectedId;
  }

  getTree() {
    const build = (parentId) =>
      this.nodes
        .filter((n) => n.parentId === parentId)
        .map((n) => ({ ...n, children: build(n.id) }));
    return build(null);
  }

  // --- Prefabs ---
  registerPrefab(prefab) {
    if (!prefab?.id) throw new Error('Prefab requires an id');
    this.prefabs.set(prefab.id, cloneDeep(prefab));
    return this.prefabs.get(prefab.id);
  }

  instantiatePrefab(prefabId, overrides = {}, parentId = 'root') {
    const pf = this.prefabs.get(prefabId);
    if (!pf) throw new Error(`Unknown prefab: ${prefabId}`);
    return this.addNode({
      name: overrides.name || pf.label || pf.id,
      type: pf.type || 'entity',
      transform: overrides.transform || defaultTransform(),
      components: { ...(pf.components || {}), ...(overrides.components || {}) },
      tags: overrides.tags || pf.tags || [],
    }, parentId, true);
  }

  saveNodeAsPrefab(nodeId, prefabId) {
    const node = this.getNode(nodeId);
    if (!node) return null;
    return this.registerPrefab({
      id: prefabId || `prefab_${node.id}`,
      label: node.name,
      type: node.type,
      components: cloneDeep(node.components),
      tags: [...node.tags],
    });
  }

  // --- Gizmos & Undo/Redo ---
  setGizmoMode(mode) {
    if (!GIZMO_MODES.includes(mode)) {
      throw new Error(`Unsupported gizmo mode: ${mode}`);
    }
    this.gizmoMode = mode;
    return mode;
  }

  applyGizmoDelta(nodeId, delta = [0, 0, 0]) {
    const node = this.getNode(nodeId);
    if (!node) return false;
    this._pushUndo();
    const dx = Number(delta[0] ?? 0);
    const dy = Number(delta[1] ?? 0);
    const dz = Number(delta[2] ?? 0);
    if (this.gizmoMode === 'translate' || this.gizmoMode === 'spline_point') {
      node.transform.pos = [
        this._snap(node.transform.pos[0] + dx),
        this._snap(node.transform.pos[1] + dy),
        this._snap(node.transform.pos[2] + dz),
      ];
    } else if (this.gizmoMode === 'rotate') {
      node.transform.rot = [
        node.transform.rot[0] + dx,
        node.transform.rot[1] + dy,
        node.transform.rot[2] + dz,
      ];
    } else if (this.gizmoMode === 'scale' || this.gizmoMode === 'collider_bounds') {
      node.transform.scale = [
        Math.max(0.01, node.transform.scale[0] + dx),
        Math.max(0.01, node.transform.scale[1] + dy),
        Math.max(0.01, node.transform.scale[2] + dz),
      ];
    }
    return true;
  }

  undo() {
    if (this._undoStack.length === 0) return false;
    this._redoStack.push(cloneDeep(this.nodes));
    this.nodes = this._undoStack.pop();
    return true;
  }

  redo() {
    if (this._redoStack.length === 0) return false;
    this._undoStack.push(cloneDeep(this.nodes));
    this.nodes = this._redoStack.pop();
    return true;
  }

  // --- Viewport Overlays ---
  setViewportOverlay(patch = {}) {
    if (patch.fogOfWar !== undefined) this.viewportOverlay.fogOfWar = Boolean(patch.fogOfWar);
    if (patch.sensoryLensMask !== undefined) this.viewportOverlay.sensoryLensMask = patch.sensoryLensMask >>> 0;
    return { ...this.viewportOverlay };
  }

  // --- Play-in-Editor (PIE) ---
  enterPlay() {
    if (this.pieState === 'stopped') {
      this._pieSnapshot = cloneDeep(this.nodes);
      this.pieTick = 0;
      this.pieTimeSec = 0;
    }
    this.pieState = 'playing';
    return { state: this.pieState, tick: this.pieTick };
  }

  pausePlay() {
    if (this.pieState === 'playing') {
      this.pieState = 'paused';
    }
    return { state: this.pieState, tick: this.pieTick };
  }

  stepPlay(dt = 1 / 60) {
    if (this.pieState === 'stopped') return null;
    this.pieTick += 1;
    this.pieTimeSec += dt;
    for (const n of this.nodes) {
      if (n.velocity && (n.velocity[0] !== 0 || n.velocity[1] !== 0 || n.velocity[2] !== 0)) {
        n.transform.pos[0] += n.velocity[0] * dt;
        n.transform.pos[1] += n.velocity[1] * dt;
        n.transform.pos[2] += n.velocity[2] * dt;
      }
    }
    return { state: this.pieState, tick: this.pieTick, timeSec: this.pieTimeSec };
  }

  stopAndRevert() {
    if (this._pieSnapshot) {
      this.nodes = cloneDeep(this._pieSnapshot);
      this._pieSnapshot = null;
    }
    this.pieState = 'stopped';
    this.pieTick = 0;
    this.pieTimeSec = 0;
    return { state: this.pieState, restoredNodes: this.nodes.length };
  }
}

export default SceneStudioController;
