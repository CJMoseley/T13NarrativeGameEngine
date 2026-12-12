/**
 * @module Modules/Mechanics/T13CompositeDescendant
 * @description Pure, deterministic T13 Composite / Nested Descendant engine.
 * Models Vehicles, Ships, Buildings, and Modular Items as Descendants (or mobile
 * Location Descendants with SizeAnnex) that contain replaceable, removable, and
 * independently damageable child Descendants.
 */

import T13Boons from './t13ne-boon.js';
import {
    calculateDescendantCost,
    calculateSizeShift,
    evaluateAnnexUnderWounds,
    lookupLocationSizeLabel,
    normalizeDescendantData,
    normalizeLocationData
} from './T13AnnexRules.js';
import { WOUND_LEVELS } from '../systems/T13SessionRules.js';
import { createThresholdGraph } from './T13Thresholds.js';

export const COMPOSITE_WOUND_LEVELS = Object.freeze({ ...WOUND_LEVELS });

export const CANONICAL_LOCATION_TYPES_BY_FACET = Object.freeze({
    Awe: 'Spiritual',
    Burden: 'Material',
    Craft: 'Working',
    Dominion: 'Urban',
    Enigma: 'Secret',
    Fury: 'Wet',
    Gossamer: 'Airy',
    Heresy: 'Bohemian',
    Inertia: 'Historical',
    Jeer: 'Entertainments',
    Key: 'Sign',
    Liberty: 'Free',
    Miasma: 'Fouled',
    Nature: 'Rustic',
    Orthodox: 'Study',
    Phoenix: 'Warm',
    Quiet: 'Placid',
    Rook: 'Secure',
    Sin: 'Pleasure-dome',
    Trial: 'Contested',
    Virtue: 'Sacred',
    Wyrd: 'Court',
    Yonder: 'Connection',
    Zeal: 'Vehicle'
});

const FACET_BY_LOCATION_TYPE = Object.freeze(
    Object.fromEntries(Object.entries(CANONICAL_LOCATION_TYPES_BY_FACET).map(([f, t]) => [t.toLowerCase(), f]))
);

/**
 * Resolves canonical { locationFacet, locationType } from either a Facet name or a Location Type name.
 */
export function resolveCanonicalLocationType({ locationFacet = null, locationType = null } = {}) {
    if (locationFacet && CANONICAL_LOCATION_TYPES_BY_FACET[locationFacet]) {
        return {
            locationFacet,
            locationType: locationType || CANONICAL_LOCATION_TYPES_BY_FACET[locationFacet]
        };
    }
    if (locationType) {
        const matchedFacet = FACET_BY_LOCATION_TYPE[String(locationType).trim().toLowerCase()];
        if (matchedFacet) {
            return {
                locationFacet: matchedFacet,
                locationType: CANONICAL_LOCATION_TYPES_BY_FACET[matchedFacet]
            };
        }
    }
    return {
        locationFacet: locationFacet || 'Dominion',
        locationType: locationType || CANONICAL_LOCATION_TYPES_BY_FACET[locationFacet] || 'Urban'
    };
}

const WOUND_LEVEL_NAMES = Object.freeze({
    1: 'Distracting',
    2: 'Flesh',
    3: 'Maiming',
    4: 'Crippling',
    5: 'Mortal',
    6: 'Carnage'
});

const VALID_FRESHNESS = new Set([
    'Fresh',
    'Treated',
    'Stabilized',
    'Untreated',
    'Re-opened',
    'Festering'
]);

function clonePlain(value) {
    if (value === null || value === undefined) return value;
    if (Array.isArray(value)) return value.map(clonePlain);
    if (typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (typeof v !== 'function') out[k] = clonePlain(v);
        }
        return out;
    }
    return value;
}

function getVolumeForSize(size) {
    const n = Number(size) || 0;
    if (n <= 0) return 0.5;
    return Number(T13Boons.getBoonValue(n)) || 1;
}

/**
 * Normalizes a mount slot / hardpoint definition on a container Descendant.
 */
export function defineMountSlot(spec = {}) {
    const id = String(spec.id ?? `slot-${Date.now().toString(36)}`).trim();
    return {
        id,
        name: String(spec.name || id),
        zone: spec.zone ? String(spec.zone) : null,
        acceptedTypes: Array.isArray(spec.acceptedTypes) ? spec.acceptedTypes.map(String) : [],
        acceptedUsages: Array.isArray(spec.acceptedUsages) ? spec.acceptedUsages.map(u => String(u).toLowerCase()) : [],
        acceptedIncarnas: Array.isArray(spec.acceptedIncarnas) ? spec.acceptedIncarnas.map(String) : [],
        maxSize: spec.maxSize !== undefined && spec.maxSize !== null ? Number(spec.maxSize) : null,
        required: Boolean(spec.required),
        critical: Boolean(spec.critical)
    };
}

/**
 * Normalizes a Composite Descendant (either a Location container or a Child Descendant).
 */
export function createCompositeDescendant(raw = {}) {
    const isLocation = raw.descendantType === 'Location'
        || Boolean(raw.locationType)
        || Boolean(raw.locationFacet);

    const base = isLocation
        ? normalizeLocationData(raw)
        : normalizeDescendantData(raw);

    const locMeta = isLocation
        ? resolveCanonicalLocationType({
            locationFacet: raw.locationFacet || base.locationFacet,
            locationType: raw.locationType || base.locationType
        })
        : null;

    const composite = {
        ...base,
        ...(isLocation ? { locationFacet: locMeta.locationFacet, locationType: locMeta.locationType } : {}),
        usage: raw.usage ? String(raw.usage).toLowerCase() : null,
        locationId: raw.locationId ?? null,
        parentDescendantId: raw.parentDescendantId ?? null,
        mountedSlotId: raw.mountedSlotId ?? null,
        mountedZone: raw.mountedZone ?? null,
        allowPocketSpace: Boolean(raw.allowPocketSpace),
        mountSlots: Array.isArray(raw.mountSlots) ? raw.mountSlots.map(defineMountSlot) : [],
        mountedDescendants: [],
        contents: [],
        thresholds: Array.isArray(raw.thresholds) ? raw.thresholds.map(t => ({ ...t, data: { ...(t.data || {}) } })) : []
    };

    if (Array.isArray(raw.mountedDescendants)) {
        for (const childRaw of raw.mountedDescendants) {
            const normalizedChild = createCompositeDescendant(childRaw);
            normalizedChild.parentDescendantId = composite.id;
            composite.mountedDescendants.push(normalizedChild);
        }
    }

    if (Array.isArray(raw.contents)) {
        for (const itemRaw of raw.contents) {
            const normalizedItem = createCompositeDescendant(itemRaw);
            normalizedItem.locationId = composite.id;
            normalizedItem.parentDescendantId = composite.id;
            normalizedItem.mountedSlotId = null;
            composite.contents.push(normalizedItem);
        }
    }

    return composite;
}

/**
 * Convenience factory for a Vehicle modeled as a canonical Zeal ('Vehicle') Location Descendant.
 */
export function createVehicleLocationDescendant(spec = {}) {
    return createCompositeDescendant({
        ...spec,
        descendantType: 'Location',
        incarna: spec.incarna || 'Yonder',
        formationIncarna: spec.formationIncarna || 'Trial',
        locationFacet: spec.locationFacet || 'Zeal',
        locationType: spec.locationType || 'Vehicle'
    });
}

/**
 * Recursively locates a Descendant node in a composite tree (searching both mountedDescendants and loose contents).
 */
export function findDescendantNode(root, targetId, parent = null, path = [], containment = 'root') {
    if (!root || !targetId) return null;
    const target = String(targetId);
    const currentPath = [...path, root.id];
    if (String(root.id) === target) {
        return { node: root, parent, path: currentPath, containment };
    }
    for (const child of Array.isArray(root.mountedDescendants) ? root.mountedDescendants : []) {
        const found = findDescendantNode(child, target, root, currentPath, 'mounted');
        if (found) return found;
    }
    for (const item of Array.isArray(root.contents) ? root.contents : []) {
        const found = findDescendantNode(item, target, root, currentPath, 'loose');
        if (found) return found;
    }
    return null;
}

/**
 * Validates whether `child` can be mounted inside `parent`.
 */
export function validateMountCompatibility(parent, child, options = {}) {
    const errors = [];
    if (!parent || typeof parent !== 'object') {
        return { valid: false, errors: ['Parent Descendant is required.'], slot: null, volumeCheck: null };
    }
    if (!child || typeof child !== 'object') {
        return { valid: false, errors: ['Child Descendant is required.'], slot: null, volumeCheck: null };
    }

    const { slotId = null, replaceSlotId = null, allowEqualSize = false } = options;

    if (String(parent.id) === String(child.id)) {
        errors.push(`Cannot mount Descendant '${child.id}' into itself.`);
    }
    if (findDescendantNode(child, parent.id)) {
        errors.push(`Cycle detected: '${parent.id}' is already a descendant of '${child.id}'.`);
    }

    // Check duplicate ID in parent's mounted tree (ignoring the slot being replaced)
    const existingWithId = findDescendantNode(parent, child.id);
    if (existingWithId && (!replaceSlotId || existingWithId.node.mountedSlotId !== replaceSlotId)) {
        errors.push(`Descendant '${child.id}' is already mounted inside '${parent.id}'.`);
    }

    let slot = null;
    if (slotId !== null && slotId !== undefined) {
        slot = (parent.mountSlots || []).find(s => s.id === String(slotId)) || null;
        if (!slot) {
            errors.push(`Mount slot '${slotId}' does not exist on '${parent.id}'.`);
        } else {
            const occupant = (parent.mountedDescendants || []).find(
                c => c.mountedSlotId === slot.id && slot.id !== replaceSlotId
            );
            if (occupant) {
                errors.push(`Mount slot '${slot.id}' is already occupied by '${occupant.id}'.`);
            }
            if (slot.acceptedTypes.length > 0 && !slot.acceptedTypes.includes(child.descendantType)) {
                errors.push(`Slot '${slot.id}' does not accept descendantType '${child.descendantType}'.`);
            }
            const childUsage = child.usage ? String(child.usage).toLowerCase() : null;
            if (slot.acceptedUsages.length > 0 && (!childUsage || !slot.acceptedUsages.includes(childUsage))) {
                errors.push(`Slot '${slot.id}' does not accept usage '${childUsage || 'none'}'.`);
            }
            if (slot.acceptedIncarnas.length > 0 && !slot.acceptedIncarnas.includes(child.incarna)) {
                errors.push(`Slot '${slot.id}' does not accept Incarna '${child.incarna}'.`);
            }
            if (slot.maxSize !== null && Number(child.size) > slot.maxSize) {
                errors.push(`Child size ${child.size} exceeds slot '${slot.id}' maxSize ${slot.maxSize}.`);
            }
        }
    }

    const parentVol = getVolumeForSize(parent.size);
    const childVol = getVolumeForSize(child.size);
    const usedVol = (parent.mountedDescendants || [])
        .filter(c => !replaceSlotId || c.mountedSlotId !== replaceSlotId)
        .reduce((sum, c) => sum + getVolumeForSize(c.size), 0);

    const volumeCheck = {
        parentSize: Number(parent.size) || 0,
        childSize: Number(child.size) || 0,
        parentVolume: parentVol,
        usedVolume: usedVol,
        childVolume: childVol,
        projectedVolume: usedVol + childVol
    };

    if (!parent.allowPocketSpace) {
        if (!allowEqualSize && Number(child.size) >= Number(parent.size)) {
            errors.push(`Child size (${child.size}) must be smaller than container size (${parent.size}).`);
        }
        if (volumeCheck.projectedVolume > parentVol) {
            errors.push(`Mounted volume (${volumeCheck.projectedVolume}) exceeds container capacity (${parentVol}).`);
        }
    }

    return {
        valid: errors.length === 0,
        errors,
        slot,
        volumeCheck
    };
}

/**
 * Mounts a child Descendant into a container Descendant.
 */
export function mountChildDescendant(parent, child, { slotId = null, zone = null, allowEqualSize = false } = {}) {
    const normalizedChild = createCompositeDescendant(child);
    const check = validateMountCompatibility(parent, normalizedChild, { slotId, allowEqualSize });
    if (!check.valid) {
        throw new Error(`mountChildDescendant failed: ${check.errors.join(' ')}`);
    }

    normalizedChild.parentDescendantId = parent.id;
    normalizedChild.mountedSlotId = check.slot ? check.slot.id : (slotId ? String(slotId) : null);
    normalizedChild.mountedZone = zone ?? check.slot?.zone ?? null;

    if (!Array.isArray(parent.mountedDescendants)) parent.mountedDescendants = [];
    parent.mountedDescendants.push(normalizedChild);

    addCompositeThreshold(parent, {
        type: 'structural',
        targetId: normalizedChild.id,
        data: { slotId: normalizedChild.mountedSlotId, zone: normalizedChild.mountedZone }
    });

    return { parent, mountedChild: normalizedChild, slot: check.slot };
}

/**
 * Removes a mounted child Descendant by child ID or slot ID, preserving all of
 * the child's Wounds, Hitches, Edges, and nested children.
 */
export function unmountChildDescendant(parent, childIdOrSlotId) {
    if (!parent || !Array.isArray(parent.mountedDescendants)) {
        return { parent, detachedChild: null, removedFromSlot: null };
    }
    const key = String(childIdOrSlotId);
    const idx = parent.mountedDescendants.findIndex(
        c => String(c.id) === key || String(c.mountedSlotId) === key
    );
    if (idx === -1) {
        return { parent, detachedChild: null, removedFromSlot: null };
    }

    const [detachedChild] = parent.mountedDescendants.splice(idx, 1);
    const removedFromSlot = detachedChild.mountedSlotId || null;
    detachedChild.parentDescendantId = null;
    detachedChild.mountedSlotId = null;
    detachedChild.mountedZone = null;
    removeThresholdsForTarget(parent, detachedChild.id);

    return { parent, detachedChild, removedFromSlot };
}

/**
 * Atomically replaces the child in `slotId` with `newChild`.
 * If `newChild` fails validation, the existing child and parent remain untouched.
 */
export function replaceChildDescendant(parent, slotId, newChild, options = {}) {
    const normalizedNew = createCompositeDescendant(newChild);
    const check = validateMountCompatibility(parent, normalizedNew, {
        ...options,
        slotId,
        replaceSlotId: slotId
    });
    if (!check.valid) {
        throw new Error(`replaceChildDescendant failed: ${check.errors.join(' ')}`);
    }

    const { detachedChild: previousChild } = unmountChildDescendant(parent, slotId);
    const { mountedChild, slot } = mountChildDescendant(parent, normalizedNew, { ...options, slotId });
    return { parent, previousChild, mountedChild, slot };
}

function normalizeWoundEntry(woundInput = {}, appliedToId = null) {
    const level = Math.max(1, Math.min(6, Math.trunc(Number(woundInput.level) || 1)));
    const freshness = VALID_FRESHNESS.has(woundInput.freshness) ? woundInput.freshness : 'Fresh';
    return {
        id: String(woundInput.id || `wound-${Date.now().toString(36)}-${level}`),
        name: String(woundInput.name || `${WOUND_LEVEL_NAMES[level]} Wound`),
        level,
        levelName: WOUND_LEVEL_NAMES[level],
        freshness,
        source: woundInput.source ? String(woundInput.source) : 'Ordeal',
        appliedToId
    };
}

/**
 * Routes a canonical T13 Wound to either a specific mounted child Descendant
 * (preserving hull integrity) or the container itself, with optional structural cascade.
 */
export function applyCompositeWound(
    root,
    woundInput = {},
    { targetChildId = null, slotId = null, zone = null, attackerSize = null, propagateStructural = true } = {}
) {
    if (!root) throw new Error('applyCompositeWound: root Descendant is required.');

    let target = root;
    let targetParent = null;
    if (targetChildId || slotId) {
        if (targetChildId) {
            const found = findDescendantNode(root, targetChildId);
            if (!found) throw new Error(`applyCompositeWound: targetChildId '${targetChildId}' not found.`);
            target = found.node;
            targetParent = found.parent;
        } else {
            const foundChild = (root.mountedDescendants || []).find(c => c.mountedSlotId === String(slotId));
            if (!foundChild) throw new Error(`applyCompositeWound: no child mounted in slot '${slotId}'.`);
            target = foundChild;
            targetParent = root;
        }
    }

    const wound = normalizeWoundEntry(woundInput, target.id);
    if (!Array.isArray(target.wounds)) target.wounds = [];
    target.wounds.push(wound);

    const sizeShift = attackerSize !== null && attackerSize !== undefined
        ? calculateSizeShift(attackerSize, target.size)
        : null;

    const targetEvaluation = target.masterAnnex
        ? evaluateAnnexUnderWounds(target.masterAnnex, target.wounds)
        : { disabled: wound.level >= 4, hitchTriggered: wound.level >= 5 };

    const cascadedWounds = [];

    if (propagateStructural) {
        if (target !== root && targetParent) {
            const slotMeta = (targetParent.mountSlots || []).find(s => s.id === target.mountedSlotId);
            if (wound.level >= 6 || (slotMeta?.critical && wound.level >= 5)) {
                const cascadeLevel = Math.max(1, wound.level - 2);
                const cascade = normalizeWoundEntry({
                    name: `Structural Cascade from ${target.name}`,
                    level: cascadeLevel,
                    freshness: 'Fresh',
                    source: `Cascade:${wound.id}`
                }, targetParent.id);
                if (!Array.isArray(targetParent.wounds)) targetParent.wounds = [];
                targetParent.wounds.push(cascade);
                cascadedWounds.push({ targetId: targetParent.id, wound: cascade });
            }
        } else if (target === root && wound.level >= 5) {
            const shockLevel = Math.max(1, wound.level - 3);
            const affectedChildren = (root.mountedDescendants || []).filter(c => {
                if (zone && c.mountedZone === zone) return true;
                const slotMeta = (root.mountSlots || []).find(s => s.id === c.mountedSlotId);
                return Boolean(slotMeta?.critical);
            });
            for (const child of affectedChildren) {
                const shockWound = normalizeWoundEntry({
                    name: `Hull Shock to ${child.name}`,
                    level: shockLevel,
                    freshness: 'Fresh',
                    source: `HullShock:${wound.id}`
                }, child.id);
                if (!Array.isArray(child.wounds)) child.wounds = [];
                child.wounds.push(shockWound);
                cascadedWounds.push({ targetId: child.id, wound: shockWound });
            }
        }
    }

    return { target, wound, targetEvaluation, cascadedWounds, sizeShift };
}

/**
 * Recursively computes Pattern Chi, Edge Tier, and Glow Tier costs for a container
 * and all mounted child Descendants.
 */
export function calculateCompositeDescendantCost(root, charBoons = {}, options = {}) {
    const chassisCost = calculateDescendantCost(root, charBoons, options);
    const childrenCosts = [];
    let totalMountedChildrenChi = 0;
    let totalEdgeTierCost = chassisCost.edgeTierCost;
    let totalGlowTierCost = chassisCost.glowTierCost;

    for (const child of Array.isArray(root.mountedDescendants) ? root.mountedDescendants : []) {
        const childSummary = calculateCompositeDescendantCost(child, charBoons, options);
        childrenCosts.push({ id: child.id, name: child.name, ...childSummary });
        totalMountedChildrenChi += childSummary.combinedChi;
        totalEdgeTierCost += childSummary.totalEdgeTierCost;
        totalGlowTierCost += childSummary.totalGlowTierCost;
    }

    return {
        chassisCost,
        childrenCosts,
        totalMountedChildrenChi,
        combinedChi: chassisCost.totalCost + totalMountedChildrenChi,
        totalEdgeTierCost,
        totalGlowTierCost,
        looseContentsCount: Array.isArray(root.contents) ? root.contents.length : 0
    };
}

/**
 * Evaluates aggregate operational status, active/disabled children, volume usage,
 * and active Annexes/Hitches across a composite Descendant tree.
 */
export function evaluateCompositeCapabilities(root, charBoons = {}, options = {}) {
    const parentEvaluation = root.masterAnnex
        ? evaluateAnnexUnderWounds(root.masterAnnex, root.wounds || [], charBoons, options)
        : {
            disabled: (root.wounds || []).some(w => w.freshness !== 'Stabilized' && Number(w.level) >= 4),
            hitchTriggered: (root.wounds || []).some(w => w.freshness !== 'Stabilized' && Number(w.level) >= 5)
        };

    const activeChildren = [];
    const disabledChildren = [];
    const activeHitches = [...(root.hitches || [])];
    const activeAnnexes = root.masterAnnex ? [root.masterAnnex] : [];
    let volumeUsed = 0;

    for (const child of Array.isArray(root.mountedDescendants) ? root.mountedDescendants : []) {
        volumeUsed += getVolumeForSize(child.size);
        const childEval = evaluateCompositeCapabilities(child, charBoons, options);
        if (childEval.parentEvaluation.disabled || childEval.operationalStatus === 'destroyed') {
            disabledChildren.push(childEval);
        } else {
            activeChildren.push(childEval);
        }
        activeHitches.push(...childEval.activeHitches);
        activeAnnexes.push(...childEval.activeAnnexes);
    }

    const missingRequiredSlots = [];
    for (const slot of root.mountSlots || []) {
        if (!slot.required) continue;
        const occupant = (root.mountedDescendants || []).find(c => c.mountedSlotId === slot.id);
        if (!occupant || disabledChildren.some(d => d.id === occupant.id)) {
            missingRequiredSlots.push(slot.id);
        }
    }

    const parentDestroyed = (root.wounds || []).some(
        w => w.freshness !== 'Stabilized' && Number(w.level) >= 5
    );
    const anyDegradedWounds = (root.wounds || []).some(w => w.freshness !== 'Stabilized')
        || disabledChildren.length > 0
        || activeChildren.some(c => c.operationalStatus !== 'operational');

    let operationalStatus = 'operational';
    if (parentDestroyed || parentEvaluation.disabled) {
        operationalStatus = 'destroyed';
    } else if (missingRequiredSlots.length > 0) {
        operationalStatus = 'immobilized';
    } else if (anyDegradedWounds) {
        operationalStatus = 'degraded';
    }

    return {
        id: root.id,
        name: root.name,
        size: root.size,
        sizeLabel: lookupLocationSizeLabel(root.size),
        operationalStatus,
        parentEvaluation,
        volumeUsed,
        volumeCapacity: getVolumeForSize(root.size),
        mountedCount: (root.mountedDescendants || []).length,
        activeChildren,
        disabledChildren,
        missingRequiredSlots,
        activeHitches,
        activeAnnexes,
        costSummary: calculateCompositeDescendantCost(root, charBoons, options)
    };
}

/**
 * Lossless JSON-safe serialization of a composite Descendant tree.
 */
export function serializeCompositeDescendant(root) {
    return clonePlain(root);
}

/**
 * Reconstructs a composite Descendant tree from a serialized snapshot.
 */
export function deserializeCompositeDescendant(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
        throw new Error('deserializeCompositeDescendant: valid snapshot object is required.');
    }
    return createCompositeDescendant(clonePlain(snapshot));
}

/**
 * Creates a room/compartment Location Descendant (e.g., Kitchen, Engine Room, Bridge, Quarters)
 * using canonical Facet Location Types.
 */
export function createRoomLocationDescendant(spec = {}) {
    const locMeta = resolveCanonicalLocationType({
        locationFacet: spec.locationFacet || 'Craft',
        locationType: spec.locationType || null
    });
    const room = createCompositeDescendant({
        ...spec,
        descendantType: 'Location',
        incarna: spec.incarna || 'Yonder',
        locationFacet: locMeta.locationFacet,
        locationType: locMeta.locationType,
        terrainType: spec.terrainType || 'Confined'
    });
    if (spec.roomType) room.roomType = String(spec.roomType);
    return room;
}

/**
 * Mounts a sub-Location (room/compartment) inside a parent Location Descendant.
 */
export function addSubLocation(parentLocation, subLocation, options = {}) {
    const normalizedRoom = createRoomLocationDescendant(subLocation);
    const { mountedChild } = mountChildDescendant(parentLocation, normalizedRoom, options);
    return { parent: parentLocation, subLocation: mountedChild };
}

/**
 * Connects two sub-Locations (e.g., Doorway, Hatch, Corridor) with deduplication.
 */
export function connectSubLocations(
    roomA,
    roomB,
    { connectionType = 'Doorway', bidirectional = true, locked = false, notes = '' } = {}
) {
    if (!roomA || !roomB) throw new Error('connectSubLocations: both roomA and roomB are required.');
    if (!Array.isArray(roomA.connections)) roomA.connections = [];
    if (!Array.isArray(roomB.connections)) roomB.connections = [];

    const addUnique = (fromRoom, toRoom) => {
        const exists = fromRoom.connections.some(
            c => String(c.targetId) === String(toRoom.id) && c.connectionType === connectionType
        );
        if (!exists) {
            fromRoom.connections.push({
                targetId: toRoom.id,
                targetName: toRoom.name,
                connectionType,
                locked: Boolean(locked),
                notes: String(notes || '')
            });
        }
    };

    addUnique(roomA, roomB);
    if (bidirectional) addUnique(roomB, roomA);

    return { from: roomA.id, to: roomB.id, connectionType, bidirectional };
}

/**
 * Adds a canonical T13 Threshold edge onto a composite Descendant/Location.
 */
export function addCompositeThreshold(container, thresholdSpec = {}) {
    if (!container || typeof container !== 'object') {
        throw new Error('addCompositeThreshold: container is required.');
    }
    const graph = createThresholdGraph({ edges: container.thresholds || [] });
    const edge = graph.addThreshold({
        sourceId: container.id,
        ...thresholdSpec
    });
    container.thresholds = graph.serialize().edges;
    return edge;
}

/**
 * Checks whether `targetId` inside `container` is accessible across canonical Thresholds
 * (e.g., locked gun safe `difficulty` vs. open table `holds` + `relative`, or `window` vs. `way`).
 */
export function checkCompositeAccess(container, targetId, options = {}) {
    const graph = createThresholdGraph({ edges: container?.thresholds || [] });
    return graph.canAccess({
        sourceId: options.sourceId ?? container?.id,
        targetId,
        ...options
    });
}

function removeThresholdsForTarget(container, targetId) {
    if (!container || !Array.isArray(container.thresholds)) return;
    const key = String(targetId);
    container.thresholds = container.thresholds.filter(
        e => e.targetId !== key && e.sourceId !== key
    );
}
function validateLoosePlacement(location, item, { allowEqualSize = false } = {}) {
    const errors = [];
    if (!location || typeof location !== 'object') {
        errors.push('Location Descendant is required.');
        return { valid: false, errors };
    }
    if (!item || typeof item !== 'object') {
        errors.push('Item Descendant is required.');
        return { valid: false, errors };
    }
    if (String(location.id) === String(item.id)) {
        errors.push(`Cannot place Descendant '${item.id}' inside itself.`);
    }
    if (findDescendantNode(item, location.id)) {
        errors.push(`Cycle detected: '${location.id}' is already inside '${item.id}'.`);
    }
    if (findDescendantNode(location, item.id)) {
        errors.push(`Descendant '${item.id}' is already in '${location.id}'.`);
    }
    if (!location.allowPocketSpace && !allowEqualSize && Number(item.size) >= Number(location.size)) {
        errors.push(`Item size (${item.size}) must be smaller than location size (${location.size}).`);
    }
    return { valid: errors.length === 0, errors };
}

/**
 * Places or drops a loose Descendant (e.g., empty mag clip, food wrapper, pots, pans, knife)
 * into `location.contents` without mounting it into a structural slot.
 */
export function placeDescendant(location, item, { zone = null, allowEqualSize = false, relativePosition = null, coordinates = null, difficultyScore = null } = {}) {
    const placed = createCompositeDescendant(item);
    const check = validateLoosePlacement(location, placed, { allowEqualSize });
    if (!check.valid) {
        throw new Error(`placeDescendant failed: ${check.errors.join(' ')}`);
    }

    placed.locationId = location.id;
    placed.parentDescendantId = location.id;
    placed.mountedSlotId = null;
    placed.mountedZone = zone ?? null;

    if (!Array.isArray(location.contents)) location.contents = [];
    location.contents.push(placed);

    addCompositeThreshold(location, {
        type: 'holds',
        targetId: placed.id,
        data: { zone: placed.mountedZone }
    });
    if (relativePosition) {
        addCompositeThreshold(location, {
            type: 'relative',
            targetId: placed.id,
            data: { relation: String(relativePosition) }
        });
    }
    if (coordinates) {
        addCompositeThreshold(location, {
            type: 'cartesian',
            targetId: placed.id,
            data: { coordinates }
        });
    }
    if (difficultyScore !== null && difficultyScore !== undefined) {
        addCompositeThreshold(location, {
            type: 'difficulty',
            targetId: placed.id,
            data: { requiredScore: Number(difficultyScore), appliesToAll: true }
        });
    }

    return { location, placedItem: placed };
}

export const dropDescendant = placeDescendant;

/**
 * Picks up / removes a loose Descendant from `location.contents` (does not unmount bolted-in parts).
 */
export function takeDescendant(location, itemId) {
    if (!location || !Array.isArray(location.contents)) {
        return { location, takenItem: null };
    }
    const key = String(itemId);
    const idx = location.contents.findIndex(c => String(c.id) === key);
    if (idx === -1) {
        return { location, takenItem: null };
    }
    const [takenItem] = location.contents.splice(idx, 1);
    takenItem.locationId = null;
    takenItem.parentDescendantId = null;
    takenItem.mountedZone = null;
    removeThresholdsForTarget(location, takenItem.id);
    return { location, takenItem };
}

/**
 * Atomically transfers a Descendant (loose or mounted) to `targetLocationId` within `root`.
 * Validates destination compatibility BEFORE removing from source.
 */
export function transferDescendant(root, itemId, targetLocationId, { slotId = null, zone = null, allowEqualSize = false } = {}) {
    const source = findDescendantNode(root, itemId);
    if (!source) throw new Error(`transferDescendant: item '${itemId}' not found.`);
    if (!source.parent) throw new Error(`transferDescendant: cannot transfer root Descendant '${itemId}'.`);

    const dest = findDescendantNode(root, targetLocationId);
    if (!dest) throw new Error(`transferDescendant: targetLocationId '${targetLocationId}' not found.`);

    if (slotId) {
        const check = validateMountCompatibility(dest.node, source.node, { slotId, allowEqualSize });
        if (!check.valid) {
            throw new Error(`transferDescendant failed: ${check.errors.join(' ')}`);
        }
        const removed = source.containment === 'loose'
            ? takeDescendant(source.parent, source.node.id).takenItem
            : unmountChildDescendant(source.parent, source.node.id).detachedChild;
        const { mountedChild } = mountChildDescendant(dest.node, removed, { slotId, zone, allowEqualSize });
        return { item: mountedChild, fromLocationId: source.parent.id, toLocationId: dest.node.id, containment: 'mounted' };
    }

    const looseCheck = validateLoosePlacement(dest.node, source.node, { allowEqualSize });
    if (!looseCheck.valid) {
        throw new Error(`transferDescendant failed: ${looseCheck.errors.join(' ')}`);
    }
    const removed = source.containment === 'loose'
        ? takeDescendant(source.parent, source.node.id).takenItem
        : unmountChildDescendant(source.parent, source.node.id).detachedChild;
    const { placedItem } = placeDescendant(dest.node, removed, { zone, allowEqualSize });
    return { item: placedItem, fromLocationId: source.parent.id, toLocationId: dest.node.id, containment: 'loose' };
}

/**
 * Returns direct or recursively nested sub-Locations inside `location`.
 */
export function getSubLocations(location, { recursive = false } = {}) {
    const out = [];
    for (const child of Array.isArray(location?.mountedDescendants) ? location.mountedDescendants : []) {
        if (child.descendantType === 'Location') {
            out.push(child);
        }
        if (recursive) {
            out.push(...getSubLocations(child, { recursive: true }));
        }
    }
    return out;
}

/**
 * Recursively lists all contained Descendants inside `location` (both mounted and loose contents).
 */
export function listAllContents(location, { includeLocations = false, includeMounted = true } = {}, path = []) {
    const out = [];
    if (!location) return out;
    const currentPath = [...path, location.id];

    if (includeMounted) {
        for (const child of Array.isArray(location.mountedDescendants) ? location.mountedDescendants : []) {
            if (includeLocations || child.descendantType !== 'Location') {
                out.push({
                    item: child,
                    locationId: location.id,
                    locationName: location.name,
                    containment: 'mounted',
                    path: [...currentPath, child.id]
                });
            }
            out.push(...listAllContents(child, { includeLocations, includeMounted }, currentPath));
        }
    }

    for (const item of Array.isArray(location.contents) ? location.contents : []) {
        if (includeLocations || item.descendantType !== 'Location') {
            out.push({
                item,
                locationId: location.id,
                locationName: location.name,
                containment: 'loose',
                path: [...currentPath, item.id]
            });
        }
        out.push(...listAllContents(item, { includeLocations, includeMounted }, currentPath));
    }

    return out;
}

export default {
    COMPOSITE_WOUND_LEVELS,
    CANONICAL_LOCATION_TYPES_BY_FACET,
    resolveCanonicalLocationType,
    defineMountSlot,
    createCompositeDescendant,
    createVehicleLocationDescendant,
    createRoomLocationDescendant,
    addSubLocation,
    connectSubLocations,
    placeDescendant,
    dropDescendant,
    takeDescendant,
    transferDescendant,
    addCompositeThreshold,
    checkCompositeAccess,
    getSubLocations,
    listAllContents,
    findDescendantNode,
    validateMountCompatibility,
    mountChildDescendant,
    unmountChildDescendant,
    replaceChildDescendant,
    applyCompositeWound,
    calculateCompositeDescendantCost,
    evaluateCompositeCapabilities,
    serializeCompositeDescendant,
    deserializeCompositeDescendant
};
