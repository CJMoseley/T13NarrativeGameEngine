/**
 * @module Procgen/LOD/UnifiedLODManager
 * @description Centralized, zero-allocation runtime LOD coordinator protecting core gameplay
 * geometry (wormhole tunnel integrity & competing ship visibility) while aggressively scaling
 * down or shedding non-essential scenery/flora/prop detail below 60/30/15 FPS budgets.
 */

import * as THREE from 'three';

export const LOD_CATEGORIES = Object.freeze([
    'wormhole',
    'ship',
    'station',
    'planet_prop',
    'flora',
    'avatar'
]);

const _camPos = new THREE.Vector3();
const _objPos = new THREE.Vector3();

export class UnifiedLODManager {
    constructor() {
        this._entries = [];
        this._indexById = new Map();
        this._stats = {
            registeredCount: 0,
            visibleShips: 0,
            wormholeProtectedCount: 0,
            activeHighDetailCount: 0,
            activeLowDetailCount: 0,
            culledNonEssentialCount: 0,
            lastUpdateMs: 0
        };
    }

    register(object, {
        id = null,
        category = 'planet_prop',
        alwaysVisible = null,
        maxCullDistance = 600,
        beaconColor = 0x55e6ff
    } = {}) {
        if (!object) return null;
        const resolvedCategory = LOD_CATEGORIES.includes(category) ? category : 'planet_prop';
        const key = id || object.uuid || `lod-entry-${this._entries.length + 1}`;
        const protectedVisibility = resolvedCategory === 'wormhole' || resolvedCategory === 'ship'
            ? true
            : Boolean(alwaysVisible);

        const entry = {
            id: key,
            object,
            category: resolvedCategory,
            alwaysVisible: protectedVisibility,
            maxCullDistance: Math.max(20, Number(maxCullDistance) || 600),
            beacon: null,
            lastLevel: 0
        };

        if (resolvedCategory === 'ship' && typeof object.add === 'function') {
            let beacon = object.userData?.visibilityBeacon || null;
            if (!beacon) {
                const geom = new THREE.OctahedronGeometry(0.95, 0);
                const mat = new THREE.MeshBasicMaterial({ color: beaconColor, wireframe: false });
                beacon = new THREE.Mesh(geom, mat);
                beacon.name = `${key}-visibility-beacon`;
                beacon.visible = false;
                object.add(beacon);
                object.userData = object.userData || {};
                object.userData.visibilityBeacon = beacon;
            }
            entry.beacon = beacon;
        }

        if (this._indexById.has(key)) {
            const existingIdx = this._indexById.get(key);
            this._entries[existingIdx] = entry;
        } else {
            this._indexById.set(key, this._entries.length);
            this._entries.push(entry);
        }
        this._stats.registeredCount = this._entries.length;
        return entry;
    }

    unregister(idOrObject) {
        if (!idOrObject) return false;
        const key = typeof idOrObject === 'string' ? idOrObject : idOrObject.uuid;
        if (!this._indexById.has(key)) return false;
        const idx = this._indexById.get(key);
        this._entries.splice(idx, 1);
        this._indexById.clear();
        for (let i = 0; i < this._entries.length; i++) {
            this._indexById.set(this._entries[i].id, i);
        }
        this._stats.registeredCount = this._entries.length;
        return true;
    }

    /**
     * Zero-allocation per-frame LOD evaluation using squared distances and budget bias.
     */
    update(camera, budget = null) {
        const startMs = typeof performance !== 'undefined' ? performance.now() : 0;
        if (camera?.getWorldPosition) {
            camera.getWorldPosition(_camPos);
        } else if (camera?.position) {
            _camPos.copy(camera.position);
        } else {
            _camPos.set(0, 0, 0);
        }

        const sceneryBias = Math.max(0.2, Math.min(1.5, Number(budget?.sceneryLodBias ?? 1.0)));
        const shipBias = Math.max(0.45, Math.min(1.5, Number(budget?.shipLodBias ?? 1.0)));
        const lowOpsMode = budget?.tier === 'base_ops_only' || budget?.tier === 'emergency_survival';

        let visibleShips = 0;
        let wormholeProtectedCount = 0;
        let activeHighDetailCount = 0;
        let activeLowDetailCount = 0;
        let culledNonEssentialCount = 0;

        for (let i = 0; i < this._entries.length; i++) {
            const entry = this._entries[i];
            const obj = entry.object;
            if (!obj) continue;

            if (entry.category === 'wormhole') {
                // Never simplify or hide wormhole geometry
                obj.visible = true;
                entry.lastLevel = 0;
                wormholeProtectedCount++;
                activeHighDetailCount++;
                continue;
            }

            if (typeof obj.getWorldPosition === 'function') {
                obj.getWorldPosition(_objPos);
            } else if (obj.position) {
                _objPos.copy(obj.position);
            } else {
                _objPos.set(0, 0, 0);
            }
            const distSq = _camPos.distanceToSquared(_objPos);

            if (entry.category === 'ship') {
                // Competing ships are ALWAYS kept visible so racers never disappear
                obj.visible = true;
                visibleShips++;

                if (Array.isArray(obj.levels) && obj.levels.length > 0) {
                    const chosenIdx = this._applyLodWithBias(obj, distSq, shipBias);
                    entry.lastLevel = chosenIdx;
                    if (chosenIdx === 0) activeHighDetailCount++;
                    else activeLowDetailCount++;
                    if (entry.beacon) {
                        entry.beacon.visible = chosenIdx >= obj.levels.length - 1 || distSq > (160 * shipBias) ** 2;
                    }
                } else {
                    entry.lastLevel = 0;
                    activeHighDetailCount++;
                    if (entry.beacon) {
                        entry.beacon.visible = distSq > (160 * shipBias) ** 2;
                    }
                }
                continue;
            }

            // Stations, avatars, props, flora: scale LOD distances down smoothly when FPS drops
            const effectiveCullSq = (entry.maxCullDistance * sceneryBias) ** 2;
            const canCull = lowOpsMode && !entry.alwaysVisible && (entry.category === 'flora' || entry.category === 'planet_prop');
            if (canCull && distSq > effectiveCullSq) {
                obj.visible = false;
                culledNonEssentialCount++;
                continue;
            }

            obj.visible = true;
            if (Array.isArray(obj.levels) && obj.levels.length > 0) {
                const chosenIdx = this._applyLodWithBias(obj, distSq, sceneryBias);
                entry.lastLevel = chosenIdx;
                if (chosenIdx === 0) activeHighDetailCount++;
                else activeLowDetailCount++;
            } else {
                entry.lastLevel = lowOpsMode ? 2 : 0;
                if (entry.lastLevel === 0) activeHighDetailCount++;
                else activeLowDetailCount++;
            }
        }

        const endMs = typeof performance !== 'undefined' ? performance.now() : 0;
        this._stats.registeredCount = this._entries.length;
        this._stats.visibleShips = visibleShips;
        this._stats.wormholeProtectedCount = wormholeProtectedCount;
        this._stats.activeHighDetailCount = activeHighDetailCount;
        this._stats.activeLowDetailCount = activeLowDetailCount;
        this._stats.culledNonEssentialCount = culledNonEssentialCount;
        this._stats.lastUpdateMs = Math.max(0, endMs - startMs);
        return this._stats;
    }

    _applyLodWithBias(lodObject, distSq, bias) {
        const levels = lodObject.levels;
        let selected = 0;
        for (let i = 0; i < levels.length; i++) {
            const scaledDist = (levels[i].distance || 0) * bias;
            if (distSq >= scaledDist * scaledDist) {
                selected = i;
            }
        }
        for (let i = 0; i < levels.length; i++) {
            if (levels[i].object) {
                levels[i].object.visible = i === selected;
            }
        }
        return selected;
    }

    getStats() {
        return { ...this._stats };
    }
}
