/**
 * EntityTagInspectorController.js
 * Wave 21.4 — Immutable Origin, u128 Tag Bitmask & Typed Component Inspector synced to `t13-core-ecs`.
 * Zero static node:* imports. Zero Math.random().
 */

export const ORIGIN_CLASSES = Object.freeze([
  'Biological',
  'Reanimated',
  'Animated',
  'Transformed',
  'Spiritual',
  'Primordial',
  'Elemental',
  'Extra-Systemic',
  'Anomalous',
  'Memetic',
  'Hyperdimensional',
  'Umbral',
  'Abstract-Mathematical',
  'Parasitic',
]);

export const U128_TAG_CATALOG = Object.freeze([
  { id: 'thermal_ir', bit: 0, category: 'sensory', label: 'Thermal-IR Signature' },
  { id: 'scent_trail', bit: 1, category: 'sensory', label: 'Scent Trail' },
  { id: 'aura_vision', bit: 2, category: 'sensory', label: 'Aura Vision' },
  { id: 'double_shadow', bit: 3, category: 'sensory', label: 'Double-Shadow Tell' },
  { id: 'no_reflection', bit: 4, category: 'sensory', label: 'No-Reflection Tell' },
  { id: 'carnivorous', bit: 16, category: 'nutritional', label: 'Carnivorous' },
  { id: 'phototrophic', bit: 17, category: 'nutritional', label: 'Phototrophic' },
  { id: 'vuln_fire', bit: 32, category: 'vulnerability', label: 'Bypassed by Fire' },
  { id: 'vuln_silver', bit: 33, category: 'vulnerability', label: 'Bypassed by Silver' },
  { id: 'vuln_salt', bit: 34, category: 'vulnerability', label: 'Bypassed by Salt' },
  { id: 'segmented_body', bit: 48, category: 'anatomy', label: 'Segmented Body' },
  { id: 'ambush_mimic', bit: 64, category: 'trigger', label: 'Disguised Ambush Mimic' },
  { id: 'overwatch_ready', bit: 65, category: 'trigger', label: 'Overwatch Ready' },
  { id: 'boundary_bound', bit: 80, category: 'constraint', label: 'Threshold / Boundary Bound' },
  { id: 'banish_ritual', bit: 96, category: 'resolution', label: 'Banishable via Ritual' },
]);

export const COMPONENT_SCHEMAS = Object.freeze({
  Signature: ['channelsMask', 'intensity', 'disguiseStrength'],
  Transformation: ['alternateFormId', 'triggerCondition'],
  Presence: ['auraRadius', 'ambientEffect'],
  Counter: ['value', 'max', 'decayPerRound'],
  CombatStats: ['boonRank', 'scaleTier', 'woundLevel'],
  PhysicsBody: ['mass', 'radius', 'restitution'],
  Vehicle6Dof: ['maxSpeed', 'thrust', 'drag'],
  AudioEmitter: ['loudnessDb', 'sourceId', 'factionId'],
  PatternIdentity: ['t13ngeId', 'kind', 'tapestry', 'displayName', 'model', 'skin'],
  GraceBrain: ['geleId', 'gelePath', 'mode', 'profileId', 'hasPacket'],
});

const TAG_BY_ID = new Map(U128_TAG_CATALOG.map((t) => [t.id, t]));

export class EntityTagInspectorController {
  constructor(ecsBridge = null) {
    this.ecs = ecsBridge;
  }

  attachEcsWasm(ecsBridge) {
    this.ecs = ecsBridge;
  }

  computeBitmaskSplit(tagIds = []) {
    let lo = 0n;
    let hi = 0n;
    for (const id of tagIds) {
      const def = TAG_BY_ID.get(id);
      if (!def) continue;
      if (def.bit < 64) {
        lo |= 1n << BigInt(def.bit);
      } else if (def.bit < 128) {
        hi |= 1n << BigInt(def.bit - 64);
      }
    }
    return { lo, hi };
  }

  setOrigin(entityData, originName) {
    const idx = ORIGIN_CLASSES.indexOf(originName);
    if (idx < 0) throw new Error(`Invalid Origin class: ${originName}`);
    if (entityData.originLocked && entityData.origin !== originName) {
      throw new Error(`Origin is immutable once locked (current: ${entityData.origin})`);
    }
    entityData.origin = originName;
    entityData.originId = idx;
    entityData.originLocked = true;
    return entityData;
  }

  toggleTag(entityData, tagId) {
    if (!TAG_BY_ID.has(tagId)) throw new Error(`Unknown u128 tag: ${tagId}`);
    if (!Array.isArray(entityData.tags)) entityData.tags = [];
    const idx = entityData.tags.indexOf(tagId);
    if (idx >= 0) {
      entityData.tags.splice(idx, 1);
    } else {
      entityData.tags.push(tagId);
    }
    return this.computeBitmaskSplit(entityData.tags);
  }

  setComponent(entityData, compName, fields = {}) {
    if (!COMPONENT_SCHEMAS[compName]) throw new Error(`Unknown component schema: ${compName}`);
    if (!entityData.components) entityData.components = {};
    entityData.components[compName] = { ...(entityData.components[compName] || {}), ...fields };
    return entityData.components[compName];
  }

  inspectEntity(entityData) {
    const originId = ORIGIN_CLASSES.indexOf(entityData.origin);
    const scopeId = Math.max(0, Math.min(9, Number(entityData.scopeId ?? 5)));
    const { lo, hi } = this.computeBitmaskSplit(entityData.tags || []);
    return {
      valid: originId >= 0,
      originId,
      origin: entityData.origin || null,
      originLocked: Boolean(entityData.originLocked),
      scopeId,
      tagsLo: lo,
      tagsHi: hi,
      tagCount: (entityData.tags || []).length,
      components: Object.keys(entityData.components || {}),
    };
  }

  syncEntityToEcs(entityData) {
    if (!this.ecs) throw new Error('ECS WASM bridge not attached');
    const info = this.inspectEntity(entityData);
    if (!info.valid) throw new Error('Entity requires a valid Origin class before syncing');

    let handle = entityData.ecsHandle;
    if (handle === undefined || !this.ecs.isAlive(handle)) {
      handle = this.ecs.spawn(info.originId, info.tagsLo, info.tagsHi);
      entityData.ecsHandle = handle;
    } else {
      this.ecs.setTags(handle, info.tagsLo, info.tagsHi);
    }
    this.ecs.setScope(handle, info.scopeId);
    return {
      handle,
      alive: this.ecs.isAlive(handle),
      scopeId: this.ecs.getScope(handle),
      hasAllTags: this.ecs.hasAllTags(handle, info.tagsLo, info.tagsHi),
    };
  }
}

export default EntityTagInspectorController;
