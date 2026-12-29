/**
 * T13PatternRegistry — Canonical T13 unified `t13ngeId` Pattern registry.
 *
 * In T13's domain model: Tapestries -> Patterns -> Knots -> Threads.
 * Each Pattern binds together:
 *  - Character sheet / narrative data, Knots, and Threads
 *  - 3D model / skin asset references
 *  - Live `t13-core-ecs` entity handles, Origins, Scopes, and u128 Tags
 *  - SceneStudio node IDs
 *  - Shareable `.gele` Grace brain state (via AIService)
 *
 * Zero static `node:*` imports, zero `Math.random()`.
 */

import AIService from '../modules/ai/AIService.js';

export const PATTERN_KINDS = Object.freeze([
    'character',
    'pc',
    'npc',
    'extra',
    'prop',
    'descendant',
    'location',
    'vehicle',
    'creature',
    'system'
]);

/**
 * Sanitize an arbitrary string into a lowercase slug suitable for `t13ngeId`.
 * @param {string} value
 * @returns {string}
 */
export function sanitizeSlug(value) {
    return String(value ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'unnamed';
}

/**
 * Build a canonical `t13:<kind>:<tapestry>:<slug>` identifier.
 * @param {string} kind
 * @param {string} tapestry
 * @param {string} slug
 * @returns {string}
 */
export function buildT13NgeId(kind, tapestry, slug) {
    const k = sanitizeSlug(kind);
    const t = sanitizeSlug(tapestry || 'universal');
    const s = sanitizeSlug(slug);
    return `t13:${k}:${t}:${s}`;
}

/**
 * Parse a canonical `t13:<kind>:<tapestry>:<slug>` identifier.
 * Returns `null` if the string does not match the format.
 * @param {string} id
 * @returns {{ scheme: 't13', kind: string, tapestry: string, namespace: string, slug: string, raw: string } | null}
 */
export function parseT13NgeId(id) {
    if (typeof id !== 'string') return null;
    const parts = id.trim().split(':');
    if (parts.length !== 4 || parts[0] !== 't13') return null;
    const [, kind, tapestry, slug] = parts;
    if (!kind || !tapestry || !slug) return null;
    return { scheme: 't13', kind, tapestry, namespace: tapestry, slug, raw: id.trim() };
}

export class T13PatternRegistry {
    /**
     * @param {object} [options]
     * @param {string} [options.defaultTapestry='universal']
     * @param {string} [options.defaultNamespace]
     * @param {object} [options.aiService]
     */
    constructor(options = {}) {
        this.defaultTapestry = options.defaultTapestry || options.defaultNamespace || 'universal';
        this.aiService = options.aiService || AIService;

        /** @type {Map<string, object>} */
        this._patterns = new Map();
        /** @type {Map<number, string>} */
        this._byEcsHandle = new Map();
        /** @type {Map<string, string>} */
        this._bySceneNodeId = new Map();
    }

    /**
     * Register (or update) a Pattern record under a canonical `t13ngeId`.
     * @param {object} spec
     * @returns {object}
     */
    registerPattern(spec = {}) {
        const displayName = spec.displayName || spec.name || 'Unnamed Pattern';
        const kind = spec.kind || 'npc';
        const tapestry = spec.tapestry || spec.namespace || this.defaultTapestry;
        const slug = spec.slug || sanitizeSlug(displayName);
        const t13ngeId = spec.t13ngeId || buildT13NgeId(kind, tapestry, slug);

        if (!parseT13NgeId(t13ngeId)) {
            throw new Error(`Invalid t13ngeId: ${t13ngeId}`);
        }

        const existing = this._patterns.get(t13ngeId);
        const record = {
            t13ngeId,
            kind,
            tapestry,
            slug,
            displayName,
            summary: spec.summary ?? existing?.summary ?? '',
            charType: spec.charType ?? existing?.charType ?? null,
            sheet: spec.sheet ?? existing?.sheet ?? null,
            knots: Array.isArray(spec.knots)
                ? [...spec.knots]
                : (existing?.knots ? [...existing.knots] : []),
            threads: Array.isArray(spec.threads)
                ? [...spec.threads]
                : (existing?.threads ? [...existing.threads] : []),
            model: spec.model ?? existing?.model ?? null,
            skin: spec.skin ?? existing?.skin ?? null,
            origin: spec.origin ?? existing?.origin ?? null,
            scopeId: spec.scopeId ?? existing?.scopeId ?? 2,
            tags: Array.isArray(spec.tags)
                ? [...new Set(spec.tags)]
                : (existing?.tags ? [...existing.tags] : []),
            ecsHandle: spec.ecsHandle ?? existing?.ecsHandle ?? null,
            sceneNodeId: spec.sceneNodeId ?? existing?.sceneNodeId ?? null,
            graceBrain: spec.graceBrain
                ? { ...(existing?.graceBrain || {}), ...spec.graceBrain }
                : (existing?.graceBrain || null),
            metadata: spec.metadata
                ? { ...(existing?.metadata || {}), ...spec.metadata }
                : (existing?.metadata || {}),
            _ecsEntityData: existing?._ecsEntityData || null
        };

        if (existing?.ecsHandle !== null && existing?.ecsHandle !== undefined && existing.ecsHandle !== record.ecsHandle) {
            this._byEcsHandle.delete(existing.ecsHandle);
        }
        if (existing?.sceneNodeId && existing.sceneNodeId !== record.sceneNodeId) {
            this._bySceneNodeId.delete(existing.sceneNodeId);
        }

        this._patterns.set(t13ngeId, record);

        if (record.ecsHandle !== null && record.ecsHandle !== undefined) {
            this._byEcsHandle.set(record.ecsHandle, t13ngeId);
        }
        if (record.sceneNodeId) {
            this._bySceneNodeId.set(record.sceneNodeId, t13ngeId);
        }

        return record;
    }

    /** @param {string} t13ngeId */
    get(t13ngeId) {
        return this._patterns.get(t13ngeId) || null;
    }

    /** @param {number} handle */
    getByEcsHandle(handle) {
        const id = this._byEcsHandle.get(handle);
        return id ? (this._patterns.get(id) || null) : null;
    }

    /** @param {string} sceneNodeId */
    getBySceneNodeId(sceneNodeId) {
        const id = this._bySceneNodeId.get(sceneNodeId);
        return id ? (this._patterns.get(id) || null) : null;
    }

    /**
     * List patterns, optionally filtered by `kind`, `tapestry`, or `tag`.
     * @param {{ kind?: string, tapestry?: string, tag?: string }} [filter]
     */
    list(filter = {}) {
        const out = [];
        for (const pattern of this._patterns.values()) {
            if (filter.kind && pattern.kind !== filter.kind) continue;
            if (filter.tapestry && pattern.tapestry !== filter.tapestry) continue;
            if (filter.tag && !pattern.tags.includes(filter.tag)) continue;
            out.push(pattern);
        }
        return out;
    }

    /** @param {string} t13ngeId */
    unregister(t13ngeId) {
        const existing = this._patterns.get(t13ngeId);
        if (!existing) return false;
        if (existing.ecsHandle !== null && existing.ecsHandle !== undefined) {
            this._byEcsHandle.delete(existing.ecsHandle);
        }
        if (existing.sceneNodeId) {
            this._bySceneNodeId.delete(existing.sceneNodeId);
        }
        return this._patterns.delete(t13ngeId);
    }

    /**
     * Attach a SceneStudio node ID to an existing Pattern, optionally writing
     * `PatternIdentity` (and `GraceBrain`) onto the node's components.
     * @param {string} t13ngeId
     * @param {string} sceneNodeId
     * @param {object|null} [studioController]
     */
    attachSceneNode(t13ngeId, sceneNodeId, studioController = null) {
        const pattern = this._patterns.get(t13ngeId);
        if (!pattern) {
            throw new Error(`Unknown pattern: ${t13ngeId}`);
        }
        if (pattern.sceneNodeId && pattern.sceneNodeId !== sceneNodeId) {
            this._bySceneNodeId.delete(pattern.sceneNodeId);
        }
        pattern.sceneNodeId = sceneNodeId;
        if (sceneNodeId) {
            this._bySceneNodeId.set(sceneNodeId, t13ngeId);
        }

        if (studioController && typeof studioController.getNode === 'function') {
            const node = studioController.getNode(sceneNodeId);
            if (node) {
                if (!node.components) node.components = {};
                node.components.PatternIdentity = {
                    t13ngeId: pattern.t13ngeId,
                    kind: pattern.kind,
                    tapestry: pattern.tapestry,
                    displayName: pattern.displayName,
                    model: pattern.model || '',
                    skin: pattern.skin || ''
                };
                if (pattern.graceBrain) {
                    node.components.GraceBrain = {
                        geleId: pattern.graceBrain.geleId || '',
                        gelePath: pattern.graceBrain.gelePath || '',
                        mode: pattern.graceBrain.mode || 'npc_actor',
                        profileId: pattern.graceBrain.profileId || '',
                        hasPacket: Boolean(pattern.graceBrain.geleHex)
                    };
                }
            }
        }
        return pattern;
    }

    /**
     * Sync a Pattern's identity, tags, scope, origin, and Grace brain components
     * into `EntityTagInspectorController` (which operates on an `entityData` object).
     * @param {string} t13ngeId
     * @param {object} inspector `EntityTagInspectorController` instance
     */
    syncToEcs(t13ngeId, inspector) {
        const pattern = this._patterns.get(t13ngeId);
        if (!pattern) {
            throw new Error(`Unknown pattern: ${t13ngeId}`);
        }

        if (!pattern._ecsEntityData) {
            pattern._ecsEntityData = {
                origin: null,
                originId: -1,
                originLocked: false,
                scopeId: pattern.scopeId ?? 2,
                tags: [...pattern.tags],
                components: {},
                ecsHandle: pattern.ecsHandle ?? undefined
            };
        }
        const entityData = pattern._ecsEntityData;
        if (!entityData.originLocked) {
            inspector.setOrigin(entityData, pattern.origin || 'Biological');
        }
        entityData.scopeId = pattern.scopeId ?? 2;
        entityData.tags = [...pattern.tags];

        inspector.setComponent(entityData, 'PatternIdentity', {
            t13ngeId: pattern.t13ngeId,
            kind: pattern.kind,
            tapestry: pattern.tapestry,
            displayName: pattern.displayName,
            model: pattern.model || '',
            skin: pattern.skin || ''
        });
        if (pattern.graceBrain) {
            inspector.setComponent(entityData, 'GraceBrain', {
                geleId: pattern.graceBrain.geleId || '',
                gelePath: pattern.graceBrain.gelePath || '',
                mode: pattern.graceBrain.mode || 'npc_actor',
                profileId: pattern.graceBrain.profileId || '',
                hasPacket: Boolean(pattern.graceBrain.geleHex)
            });
        }

        if (inspector.ecs) {
            const sync = inspector.syncEntityToEcs(entityData);
            if (pattern.ecsHandle !== null && pattern.ecsHandle !== undefined && pattern.ecsHandle !== sync.handle) {
                this._byEcsHandle.delete(pattern.ecsHandle);
            }
            pattern.ecsHandle = sync.handle;
            this._byEcsHandle.set(sync.handle, t13ngeId);
            return { pattern, sync, entityData };
        }
        return { pattern, sync: null, entityData };
    }

    /**
     * Hydrate a Pattern's `graceBrain` packet/metadata via `AIService`.
     * @param {string} t13ngeId
     * @param {object} [options]
     */
    async hydrateGraceBrain(t13ngeId, options = {}) {
        const pattern = this._patterns.get(t13ngeId);
        if (!pattern) {
            throw new Error(`Unknown pattern: ${t13ngeId}`);
        }
        if (options.geleHex || options.geleData) {
            pattern.graceBrain = {
                ...(pattern.graceBrain || {}),
                ...(options.geleData || {}),
                geleHex: options.geleHex ?? options.geleData?.geleHex ?? pattern.graceBrain?.geleHex ?? null,
                hydrated: true
            };
            return pattern.graceBrain;
        }
        const geleId = options.geleId || pattern.graceBrain?.geleId;
        if (geleId || options.fileHex) {
            const data = await this.aiService.loadGeleFile(
                { id: geleId, fileHex: options.fileHex },
                options
            );
            pattern.graceBrain = {
                ...(pattern.graceBrain || {}),
                geleId: data.id,
                geleHex: data.geleHex,
                mode: data.mode,
                ckptMatch: data.ckptMatch,
                rehydrated: data.rehydrated,
                fileBytes: data.fileBytes,
                packetBytes: data.packetBytes,
                hydrated: true
            };
            return pattern.graceBrain;
        }
        if (options.packIfMissing !== false) {
            const data = await this.aiService.packNpcGele(
                {
                    npcId: pattern.slug,
                    name: pattern.displayName,
                    genre: options.genre || '',
                    era: options.era || '',
                    tags: pattern.tags,
                    persona: options.persona || pattern.summary || pattern.displayName,
                    emotionalState: options.emotionalState,
                    tauBalance: options.tauBalance,
                    halfLife: options.halfLife
                },
                options
            );
            pattern.graceBrain = {
                ...(pattern.graceBrain || {}),
                geleId: data.npcId,
                geleHex: data.geleHex,
                mode: 'npc_actor',
                packetBytes: data.byteSize || 256,
                hydrated: true
            };
            return pattern.graceBrain;
        }
        return pattern.graceBrain;
    }

    /**
     * Save a Pattern's Grace brain to a shareable `.gele` file via `AIService`.
     * @param {string} t13ngeId
     * @param {object} [options]
     */
    async saveGraceBrain(t13ngeId, options = {}) {
        const pattern = this._patterns.get(t13ngeId);
        if (!pattern) {
            throw new Error(`Unknown pattern: ${t13ngeId}`);
        }
        const data = await this.aiService.saveGeleFile(
            {
                id: options.id || pattern.graceBrain?.geleId || pattern.slug,
                displayName: pattern.displayName,
                t13ngeId: pattern.t13ngeId,
                summary: pattern.summary,
                mode: options.mode || pattern.graceBrain?.mode || 'npc_actor',
                name: pattern.displayName,
                genre: options.genre || '',
                era: options.era || '',
                tags: pattern.tags,
                extraContext: options.extraContext || pattern.summary,
                geleHex: pattern.graceBrain?.geleHex,
                author: options.author || 'T13NGE'
            },
            options
        );
        pattern.graceBrain = {
            ...(pattern.graceBrain || {}),
            geleId: data.id,
            gelePath: data.path,
            geleHex: data.geleHex,
            packetBytes: data.packetBytes || 256,
            hydrated: true
        };
        return data;
    }

    /**
     * Hotswap into a Pattern's Grace brain and generate spoken dialogue / narration.
     * @param {string} t13ngeId
     * @param {string} prompt
     * @param {object} [options]
     */
    async hotswapSpeak(t13ngeId, prompt, options = {}) {
        const pattern = this._patterns.get(t13ngeId);
        if (!pattern) {
            throw new Error(`Unknown pattern: ${t13ngeId}`);
        }
        const out = await this.aiService.generateGraceFull(prompt, {
            maxTokens: options.maxTokens ?? 56,
            temperature: options.temperature ?? 0.45,
            topK: options.topK ?? 40,
            scope: options.scope ?? 'player',
            seed: options.seed,
            profileId: options.profileId,
            persistTurn: options.persistTurn,
            npcGeleHex: pattern.graceBrain?.geleHex,
            npcBlend: options.npcBlend,
            timeout: options.timeout ?? 30000
        });
        if (out && out.updatedNpcGeleHex) {
            pattern.graceBrain = {
                ...(pattern.graceBrain || {}),
                geleHex: out.updatedNpcGeleHex,
                hydrated: true
            };
        }
        return out;
    }

    /**
     * Hotswap into a Pattern's Grace brain and rank candidate decisions via JEPA.
     * @param {string} t13ngeId
     * @param {string} context
     * @param {object[]} [candidates]
     * @param {object} [options]
     */
    async hotswapDecide(t13ngeId, context, candidates = [], options = {}) {
        const pattern = this._patterns.get(t13ngeId);
        if (!pattern) {
            throw new Error(`Unknown pattern: ${t13ngeId}`);
        }
        return this.aiService.rankNpcActions(
            {
                context,
                candidates,
                scope: options.scope ?? 'player',
                ...(options.requestExtra || {})
            },
            options
        );
    }

    /**
     * Export the registry state as a JSON-serializable manifest.
     */
    exportManifest() {
        return {
            version: 1,
            defaultTapestry: this.defaultTapestry,
            patterns: Array.from(this._patterns.values()).map((p) => {
                const { _ecsEntityData, ...rest } = p;
                return { ...rest };
            })
        };
    }

    /**
     * Import a manifest produced by `exportManifest()`.
     * @param {object} manifest
     */
    importManifest(manifest) {
        if (!manifest || !Array.isArray(manifest.patterns)) {
            throw new Error('Invalid T13PatternRegistry manifest');
        }
        if (manifest.defaultTapestry) {
            this.defaultTapestry = manifest.defaultTapestry;
        }
        for (const pattern of manifest.patterns) {
            this.registerPattern(pattern);
        }
        return this.list();
    }
}

export default T13PatternRegistry;
