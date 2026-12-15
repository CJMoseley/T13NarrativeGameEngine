/**
 * @module Modules/Workbench/T13CompositeInspector
 * @description Headless-safe Workbench view model for inspecting nested Composite
 * Descendant trees, mountSlots, wounds, and dispatching mount/unmount/repair actions.
 */

import { findDescendantNode } from '../mechanics/T13CompositeDescendant.js';

function summarizeWounds(wounds = []) {
    const list = Array.isArray(wounds) ? wounds : [];
    return list.map(w => ({
        id: w.id ?? null,
        name: w.name ?? w.levelName ?? 'Wound',
        level: Number(w.level ?? 1),
        freshness: w.freshness ?? 'Fresh',
        pips: Number(w.pips ?? 0)
    }));
}

function buildNodeTree(node, containment = 'root', depth = 0, stats = null) {
    if (!node || typeof node !== 'object') return null;

    if (stats) {
        stats.totalNodes += 1;
        stats.totalWounds += Array.isArray(node.wounds) ? node.wounds.length : 0;
    }

    const mountSlots = Array.isArray(node.mountSlots) ? node.mountSlots : [];
    const mounted = Array.isArray(node.mountedDescendants) ? node.mountedDescendants : [];
    const contents = Array.isArray(node.contents) ? node.contents : [];
    const subLocations = Array.isArray(node.subLocations) ? node.subLocations : [];

    const slotSummaries = mountSlots.map(slot => {
        const occupant = mounted.find(c => String(c.mountedSlotId ?? '') === String(slot.id)) || null;
        if (stats) {
            if (occupant) stats.occupiedSlots += 1;
            else stats.emptySlots += 1;
        }
        return {
            id: slot.id,
            name: slot.name ?? slot.id,
            zone: slot.zone ?? null,
            maxSize: slot.maxSize ?? null,
            allowedTypes: Array.isArray(slot.allowedTypes) ? [...slot.allowedTypes] : [],
            occupied: Boolean(occupant),
            mountedChildId: occupant?.id ?? null,
            mountedChildName: occupant?.name ?? null
        };
    });

    const children = [
        ...mounted.map(c => buildNodeTree(c, 'mounted', depth + 1, stats)),
        ...contents.map(c => buildNodeTree(c, 'contained', depth + 1, stats)),
        ...subLocations.map(c => buildNodeTree(c, 'subLocation', depth + 1, stats))
    ].filter(Boolean);

    return {
        id: node.id,
        name: node.name ?? node.id,
        descendantType: node.descendantType ?? 'Item',
        size: Number(node.size ?? 1),
        incarna: node.incarna ?? null,
        containment,
        depth,
        mountedSlotId: node.mountedSlotId ?? null,
        zone: node.zone ?? null,
        wounds: summarizeWounds(node.wounds),
        mountSlots: slotSummaries,
        children
    };
}

/**
 * Builds a complete Workbench tree + summary view model for a Composite Descendant.
 * @param {object} root
 * @returns {object|null}
 */
export function buildCompositeTreeViewModel(root) {
    if (!root || typeof root !== 'object') return null;
    const stats = {
        totalNodes: 0,
        totalWounds: 0,
        occupiedSlots: 0,
        emptySlots: 0
    };
    const tree = buildNodeTree(root, 'root', 0, stats);
    return {
        rootId: root.id,
        rootName: root.name ?? root.id,
        tree,
        summary: stats
    };
}

/**
 * Inspects a single mountSlot on a composite Descendant (or nested child).
 * @param {object} root
 * @param {string} slotId
 * @returns {object|null}
 */
export function inspectMountSlot(root, slotId) {
    if (!root || !slotId) return null;
    const targetSlotId = String(slotId);
    const slots = Array.isArray(root.mountSlots) ? root.mountSlots : [];
    const slot = slots.find(s => String(s.id) === targetSlotId);
    if (!slot) return null;

    const mounted = Array.isArray(root.mountedDescendants) ? root.mountedDescendants : [];
    const occupant = mounted.find(c => String(c.mountedSlotId ?? '') === targetSlotId) || null;

    return {
        slotId: slot.id,
        name: slot.name ?? slot.id,
        zone: slot.zone ?? null,
        maxSize: slot.maxSize ?? null,
        allowedTypes: Array.isArray(slot.allowedTypes) ? [...slot.allowedTypes] : [],
        occupied: Boolean(occupant),
        mountedChild: occupant ? { id: occupant.id, name: occupant.name, size: occupant.size } : null
    };
}

/**
 * Creates bound Workbench action helpers for mounting, unmounting, and repairing
 * components on a Composite Descendant inside a T13Session.
 * @param {object} session
 * @param {string} rootId
 * @param {object} [actorOpts]
 * @returns {object}
 */
export function createCompositeInspectorActions(session, rootId, actorOpts = {}) {
    const actorId = actorOpts.actorId ?? session.refereeId;
    const actorRole = actorOpts.actorRole ?? 'referee';

    return {
        mount(childIdOrSpec, { slotId = null, zone = null, allowEqualSize = false } = {}) {
            const isObj = childIdOrSpec && typeof childIdOrSpec === 'object';
            return session.dispatch({
                id: `insp-mount-${session.revision + 1}`,
                sessionId: session.sessionId,
                type: 'Descendant:Mount',
                actorId,
                actorRole,
                expectedRevision: session.revision,
                payload: {
                    parentId: rootId,
                    childId: isObj ? childIdOrSpec.id : String(childIdOrSpec),
                    child: isObj ? childIdOrSpec : undefined,
                    slotId,
                    zone,
                    allowEqualSize
                }
            });
        },

        unmount(childIdOrSlotId) {
            return session.dispatch({
                id: `insp-unmount-${session.revision + 1}`,
                sessionId: session.sessionId,
                type: 'Descendant:Unmount',
                actorId,
                actorRole,
                expectedRevision: session.revision,
                payload: {
                    parentId: rootId,
                    childIdOrSlotId: String(childIdOrSlotId)
                }
            });
        },

        repair(targetChildId, { slotId = null, woundId = null, mode = 'Repair', attemptOptions = {} } = {}) {
            return session.dispatch({
                id: `insp-repair-${session.revision + 1}`,
                sessionId: session.sessionId,
                type: 'Descendant:RepairWound',
                actorId,
                actorRole,
                expectedRevision: session.revision,
                payload: {
                    descendantId: rootId,
                    targetChildId,
                    slotId,
                    woundId,
                    mode,
                    attemptOptions
                }
            });
        },

        findNode(targetId) {
            const root = session._state?.descendants?.[rootId] ?? session._state?.locations?.[rootId];
            if (!root) return null;
            return findDescendantNode(root, targetId);
        }
    };
}

export default {
    buildCompositeTreeViewModel,
    inspectMountSlot,
    createCompositeInspectorActions
};
