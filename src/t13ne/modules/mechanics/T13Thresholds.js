/**
 * @module Modules/Mechanics/T13Thresholds
 * @description Canonical T13 Thresholds graph engine implementing all 34 Threshold
 * types from src/t13ne/data/json/other/thresholdTypes.json and
 * wordpress_legacy/includes/class-t13-ne-thresholds.php.
 */

export const THRESHOLD_TYPES = Object.freeze([
    'alternate',
    'annex',
    'cartesian',
    'chain',
    'choice',
    'contact',
    'creator',
    'difficulty',
    'encountered',
    'external',
    'hidden',
    'hitch',
    'hitchtier',
    'holds',
    'loop',
    'member',
    'metaphysical',
    'multiply',
    'opposed',
    'owns',
    'personality',
    'power',
    'prof',
    'pulled',
    'pushed',
    'random',
    'relative',
    'scroll',
    'skill',
    'structural',
    'super',
    'talent',
    'way',
    'window'
]);

const VALID_TYPE_SET = new Set(THRESHOLD_TYPES);

export const TWO_WAY_DEFAULT_TYPES = Object.freeze(new Set(['structural', 'way', 'window']));

export class T13ThresholdGraph {
    constructor(initial = {}) {
        this.edges = [];
        this._seq = 0;
        if (Array.isArray(initial.edges)) {
            for (const edge of initial.edges) {
                this.edges.push({
                    ...edge,
                    data: edge?.data ? { ...edge.data } : {}
                });
            }
            this._seq = this.edges.length;
        }
    }

    addThreshold({
        id = null,
        type,
        sourceId,
        targetId,
        targetGroupId = null,
        bidirectional = null,
        data = {},
        statblock = null
    } = {}) {
        const normType = String(type || '').trim().toLowerCase();
        if (!VALID_TYPE_SET.has(normType)) {
            throw new Error(`Invalid T13 Threshold type '${type}'.`);
        }
        if (sourceId === undefined || sourceId === null || targetId === undefined || targetId === null) {
            throw new Error('addThreshold: sourceId and targetId are required.');
        }

        const src = String(sourceId);
        const dst = String(targetId);
        const label = data?.label ? String(data.label) : '';

        const existing = this.edges.find(
            e => e.type === normType && e.sourceId === src && e.targetId === dst && (e.data?.label || '') === label
        );
        if (existing) return existing;

        const edgeId = id ? String(id) : `thr-${++this._seq}-${normType}`;
        const isTwoWay = bidirectional !== null && bidirectional !== undefined
            ? Boolean(bidirectional)
            : TWO_WAY_DEFAULT_TYPES.has(normType);

        const edge = {
            id: edgeId,
            type: normType,
            sourceId: src,
            targetId: dst,
            targetGroupId: targetGroupId !== null && targetGroupId !== undefined ? String(targetGroupId) : null,
            bidirectional: isTwoWay,
            reverseOf: null,
            data: data && typeof data === 'object' ? { ...data } : {},
            statblock: statblock ?? null
        };
        this.edges.push(edge);

        if (isTwoWay) {
            const mirrorExists = this.edges.some(
                e => e.type === normType && e.sourceId === dst && e.targetId === src && (e.data?.label || '') === label
            );
            if (!mirrorExists) {
                this.edges.push({
                    id: `${edgeId}-rev`,
                    type: normType,
                    sourceId: dst,
                    targetId: src,
                    targetGroupId: edge.targetGroupId,
                    bidirectional: true,
                    reverseOf: edgeId,
                    data: { ...edge.data },
                    statblock: edge.statblock
                });
            }
        }

        return edge;
    }

    removeThreshold(thresholdId, { removeMirror = true } = {}) {
        const key = String(thresholdId);
        const idx = this.edges.findIndex(e => e.id === key);
        if (idx === -1) return false;
        const [removed] = this.edges.splice(idx, 1);
        if (removeMirror) {
            this.edges = this.edges.filter(
                e => e.reverseOf !== removed.id && e.id !== removed.reverseOf
            );
        }
        return true;
    }

    getThresholds({ sourceId = null, targetId = null, type = null } = {}) {
        const src = sourceId !== null && sourceId !== undefined ? String(sourceId) : null;
        const dst = targetId !== null && targetId !== undefined ? String(targetId) : null;
        const t = type ? String(type).trim().toLowerCase() : null;

        return this.edges.filter(e => {
            if (src !== null && e.sourceId !== src) return false;
            if (dst !== null && e.targetId !== dst) return false;
            if (t !== null && e.type !== t) return false;
            return true;
        });
    }

    /**
     * Evaluates whether `sourceId` can access `targetId` across physical/sensory/difficulty Thresholds.
     */
    canAccess({ sourceId, targetId, score = null, hasKey = false, mode = 'physical' } = {}) {
        const src = String(sourceId);
        const dst = String(targetId);
        const direct = this.getThresholds({ sourceId: src, targetId: dst });

        const hasWayOrHolds = direct.some(e => e.type === 'way' || e.type === 'holds' || e.type === 'structural');
        const hasWindow = direct.some(e => e.type === 'window');

        if (mode === 'sensory' && (hasWindow || hasWayOrHolds)) {
            return { allowed: true, via: hasWindow ? 'window' : 'direct', blockedBy: [] };
        }

        if (mode === 'physical' && hasWindow && !hasWayOrHolds) {
            const windowEdges = direct.filter(e => e.type === 'window');
            return {
                allowed: false,
                reason: 'Blocked by window threshold (senses only unless opened into a way).',
                blockedBy: windowEdges
            };
        }

        const difficultyGates = this.edges.filter(
            e => e.type === 'difficulty' && e.targetId === dst && (e.sourceId === src || e.data?.appliesToAll)
        );

        const blockedBy = [];
        let maxRequired = 0;
        for (const gate of difficultyGates) {
            const req = Number(gate.data?.requiredScore ?? 0);
            if (req > maxRequired) maxRequired = req;
            const passed = Boolean(hasKey) || (score !== null && Number(score) >= req);
            if (!passed) blockedBy.push(gate);
        }

        if (blockedBy.length > 0) {
            return {
                allowed: false,
                requiredScore: maxRequired,
                reason: `Blocked by difficulty threshold (requires Score ${maxRequired} or key).`,
                blockedBy
            };
        }

        return { allowed: true, via: hasWayOrHolds ? 'direct' : 'unrestricted', blockedBy: [] };
    }

    /**
     * Converts/opens a `window` threshold into a `way` threshold for physical passage.
     */
    openWindowToWay(windowThresholdId) {
        const win = this.edges.find(e => e.id === String(windowThresholdId) && e.type === 'window');
        if (!win) {
            throw new Error(`openWindowToWay: window threshold '${windowThresholdId}' not found.`);
        }
        return this.addThreshold({
            type: 'way',
            sourceId: win.sourceId,
            targetId: win.targetId,
            bidirectional: win.bidirectional,
            data: { ...win.data, openedFromWindow: win.id }
        });
    }

    serialize() {
        return {
            edges: this.edges.map(e => ({ ...e, data: { ...(e.data || {}) } }))
        };
    }

    static deserialize(snapshot = {}) {
        return new T13ThresholdGraph(snapshot);
    }
}

export function createThresholdGraph(initial = {}) {
    return new T13ThresholdGraph(initial);
}

export default {
    THRESHOLD_TYPES,
    TWO_WAY_DEFAULT_TYPES,
    T13ThresholdGraph,
    createThresholdGraph
};
