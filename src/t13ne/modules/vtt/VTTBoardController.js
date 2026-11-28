/**
 * @module Modules/VTT/VTTBoardController
 * @description Unified 2D Top-Down / 3D Orbit / Psychosocial ActionSpace tabletop controller
 * shared by <t13-vtt-canvas> and VTTScene, with square/hex snapping & true hex grid lines,
 * procedural/architectural UHPP environments, persistent map backdrops, Reach ruler,
 * raycast token drag-and-drop, zone overlays, and role-aware click/drag fog-of-war.
 */

import * as THREE from 'three';
import {
    buildEnvironmentPresetGroup,
    createProceduralGroundTexture,
    resolveEnvironmentPreset
} from '../../procgen/uhpp/UHPPPropBuilder.js';
import {
    loadVTTModelAsset,
    selectCatalogSetPiecesForLocation
} from './VTTModelAssetLoader.js';

export const VIEW_MODES = Object.freeze(['2d-topdown', '3d-orbit', 'psychosocial']);
export const GRID_TYPES = Object.freeze(['square', 'hex', 'none']);

const ZONE_COLOURS = Object.freeze({
    Open: 0x10b981,
    Closed: 0xef4444,
    Difficult: 0xa855f7,
    Hazard: 0xf59e0b,
    Custom: 0x38bdf8
});

/**
 * Maps tabletop world distance (in grid units) to T13 Reach bands.
 */
export function classifyReachBand(gridUnits) {
    if (gridUnits <= 1.5) return 'Close';
    if (gridUnits <= 5) return 'Near';
    if (gridUnits <= 12) return 'Far';
    return 'Distant';
}

function axialRound(x, z, gridSize = 1) {
    const size = (gridSize > 0 ? gridSize : 1) * 0.6;
    const q = (Math.sqrt(3) / 3 * x - 1 / 3 * z) / size;
    const r = (2 / 3 * z) / size;
    const s = -q - r;
    let rq = Math.round(q);
    let rr = Math.round(r);
    const rs = Math.round(s);
    const dq = Math.abs(rq - q);
    const dr = Math.abs(rr - r);
    const ds = Math.abs(rs - s);
    if (dq > dr && dq > ds) rq = -rr - rs;
    else if (dr > ds) rr = -rq - rs;
    return { q: rq, r: rr, size };
}

function axialToWorld(q, r, gridSize = 1) {
    const size = (gridSize > 0 ? gridSize : 1) * 0.6;
    const wx = size * (Math.sqrt(3) * q + Math.sqrt(3) / 2 * r);
    const wz = size * (1.5 * r);
    return { x: Number(wx.toFixed(4)), z: Number(wz.toFixed(4)) };
}

/**
 * Snaps a world XZ coordinate onto square or pointy-top hex centers.
 */
export function snapBoardPosition(pos, { gridType = 'square', gridSize = 1, snapEnabled = true } = {}) {
    const x = Number(pos?.x ?? 0);
    const y = Number(pos?.y ?? 0);
    const z = Number(pos?.z ?? 0);
    if (!snapEnabled || gridType === 'none' || !Number.isFinite(gridSize) || gridSize <= 0) {
        return { x, y, z };
    }
    if (gridType === 'hex') {
        const { q, r } = axialRound(x, z, gridSize);
        const world = axialToWorld(q, r, gridSize);
        return { x: world.x, y, z: world.z };
    }
    return {
        x: Math.round(x / gridSize) * gridSize,
        y,
        z: Math.round(z / gridSize) * gridSize
    };
}

/**
 * Measures Euclidean world distance, grid steps, metres (1.5m/u), and T13 Reach band.
 */
export function measureBoardDistance(start, end, { gridSize = 1 } = {}) {
    const dx = Number(end?.x ?? 0) - Number(start?.x ?? 0);
    const dz = Number(end?.z ?? 0) - Number(start?.z ?? 0);
    const worldUnits = Math.hypot(dx, dz);
    const safeGrid = gridSize > 0 ? gridSize : 1;
    const gridUnits = worldUnits / safeGrid;
    return {
        worldUnits: Number(worldUnits.toFixed(3)),
        gridUnits: Number(gridUnits.toFixed(2)),
        metres: Number((gridUnits * 1.5).toFixed(1)),
        reachBand: classifyReachBand(gridUnits)
    };
}

function disposeGroupChildren(group) {
    while (group.children.length) {
        const child = group.children.pop();
        child.traverse?.((node) => {
            node.geometry?.dispose?.();
            if (Array.isArray(node.material)) {
                node.material.forEach(m => { m.map?.dispose?.(); m.dispose?.(); });
            } else {
                node.material?.map?.dispose?.();
                node.material?.dispose?.();
            }
        });
    }
}

export class VTTBoardController {
    /**
     * @param {object} [options]
     * @param {THREE.Scene} [options.scene]
     * @param {number} [options.aspect=1.6]
     * @param {number} [options.orthoSize=12]
     * @param {Function} [options.onTokenMoveCommit]
     * @param {Function} [options.onFogToggle]
     * @param {Function} [options.onMeasure]
     * @param {Function} [options.onViewModeChange]
     */
    constructor(options = {}) {
        this.scene = options.scene ?? new THREE.Scene();
        this.aspect = options.aspect ?? 1.6;
        this.orthoSize = options.orthoSize ?? 12;

        this.perspectiveCamera = new THREE.PerspectiveCamera(55, this.aspect, 0.1, 500);
        this.perspectiveCamera.position.set(0, 14, 14);
        this.perspectiveCamera.lookAt(0, 0, 0);

        const halfH = this.orthoSize;
        const halfW = halfH * this.aspect;
        this.orthoCamera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 500);
        this.orthoCamera.position.set(0, 30, 0.001);
        this.orthoCamera.lookAt(0, 0, 0);

        this.viewMode = '3d-orbit';
        this.activeCamera = this.perspectiveCamera;
        this.activeTool = 'move'; // 'move' | 'ruler' | 'fog'
        this.boardConfig = {
            width: 20,
            height: 20,
            gridType: 'square',
            gridSize: 1,
            snapEnabled: true,
            backdropUrl: null,
            environmentPreset: 'outpost-courtyard'
        };

        this.tokenObjects = new Map(); // tokenId -> THREE.Object3D
        this.boardGroup = new THREE.Group();
        this.boardGroup.name = 'vtt-board';
        this.backdropGroup = new THREE.Group();
        this.backdropGroup.name = 'vtt-backdrop';
        this.environmentGroup = new THREE.Group();
        this.environmentGroup.name = 'vtt-environment';
        this.zoneGroup = new THREE.Group();
        this.zoneGroup.name = 'vtt-zones';
        this.fogGroup = new THREE.Group();
        this.fogGroup.name = 'vtt-fog';
        this.rulerGroup = new THREE.Group();
        this.rulerGroup.name = 'vtt-ruler';

        this.scene.add(this.boardGroup);
        this.scene.add(this.backdropGroup);
        this.scene.add(this.environmentGroup);
        this.scene.add(this.zoneGroup);
        this.scene.add(this.fogGroup);
        this.scene.add(this.rulerGroup);

        this.gridHelper = null;
        this.hexGridLines = null;
        this.tableMesh = null;
        this.backdropPlane = null;
        this.rulerLine = null;
        this._appliedBackdropUrl = null;
        this._appliedEnvironmentPreset = null;
        this._lastFogCells = [];
        this.modelCatalog = null;
        this.autoDressEnabled = false;

        this.raycaster = new THREE.Raycaster();
        this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
        this.draggingTokenId = null;
        this.dragStartPos = null;
        this.rulerStart = null;
        this.lastMeasurement = null;
        this.isPaintingFog = false;
        this._fogPaintAction = null;
        this._paintedFogKeys = new Set();

        this.onTokenMoveCommit = options.onTokenMoveCommit ?? null;
        this.onFogToggle = options.onFogToggle ?? null;
        this.onMeasure = options.onMeasure ?? null;
        this.onViewModeChange = options.onViewModeChange ?? null;
        this.spaceVisualizer = options.spaceVisualizer ?? null;

        this._rebuildBoardVisuals();
        this.setEnvironmentPreset(this.boardConfig.environmentPreset);
    }

    setAspect(aspect) {
        if (!Number.isFinite(aspect) || aspect <= 0) return;
        this.aspect = aspect;
        this.perspectiveCamera.aspect = aspect;
        this.perspectiveCamera.updateProjectionMatrix();
        const halfH = this.orthoSize;
        const halfW = halfH * aspect;
        this.orthoCamera.left = -halfW;
        this.orthoCamera.right = halfW;
        this.orthoCamera.top = halfH;
        this.orthoCamera.bottom = -halfH;
        this.orthoCamera.updateProjectionMatrix();
    }

    setViewMode(mode) {
        if (!VIEW_MODES.includes(mode)) {
            throw new Error(`Unsupported VTT viewMode '${mode}'.`);
        }
        this.viewMode = mode;
        this.activeCamera = mode === '2d-topdown' ? this.orthoCamera : this.perspectiveCamera;
        if (this.spaceVisualizer) {
            if (mode === 'psychosocial') this.spaceVisualizer.show?.();
            else this.spaceVisualizer.hide?.();
        }
        this.onViewModeChange?.(mode, this.activeCamera);
        return this.activeCamera;
    }

    setTool(tool) {
        if (['move', 'ruler', 'fog'].includes(tool)) {
            this.activeTool = tool;
            if (tool !== 'ruler') {
                this.clearRuler();
            }
            if (tool !== 'fog') {
                this.isPaintingFog = false;
                this._fogPaintAction = null;
                this._paintedFogKeys.clear();
            }
        }
    }

    clearRuler() {
        disposeGroupChildren(this.rulerGroup);
        this.rulerLine = null;
        this.rulerStart = null;
        this.lastMeasurement = null;
    }

    configureBoard(config = {}) {
        const prevW = this.boardConfig.width;
        const prevD = this.boardConfig.height;
        const prevGridType = this.boardConfig.gridType;
        const prevGridSize = this.boardConfig.gridSize;
        const prevPreset = this._appliedEnvironmentPreset;

        this.boardConfig = { ...this.boardConfig, ...config };

        const needsGridRebuild =
            config.width !== undefined && config.width !== prevW
            || config.height !== undefined && config.height !== prevD
            || config.gridType !== undefined && config.gridType !== prevGridType
            || config.gridSize !== undefined && config.gridSize !== prevGridSize
            || !this.tableMesh;

        if (needsGridRebuild) {
            this._rebuildBoardVisuals();
        }

        if (config.environmentPreset !== undefined && config.environmentPreset !== prevPreset) {
            this.setEnvironmentPreset(config.environmentPreset);
        } else if (needsGridRebuild && this.boardConfig.environmentPreset) {
            this.setEnvironmentPreset(this.boardConfig.environmentPreset);
        }

        if (config.backdropUrl !== undefined && config.backdropUrl !== this._appliedBackdropUrl) {
            this.setBackdropImage(config.backdropUrl);
        }
    }

    setEnvironmentPreset(presetId = 'outpost-courtyard') {
        const resolved = resolveEnvironmentPreset(presetId);
        this.boardConfig.environmentPreset = resolved.id;
        this._appliedEnvironmentPreset = resolved.id;

        disposeGroupChildren(this.environmentGroup);
        const envGroup = buildEnvironmentPresetGroup(resolved.id, {
            width: this.boardConfig.width || 20,
            height: this.boardConfig.height || 20
        });
        this.environmentGroup.add(envGroup);

        if (this.tableMesh?.material) {
            const groundTex = createProceduralGroundTexture(resolved.id);
            this.tableMesh.material.map?.dispose?.();
            this.tableMesh.material.map = groundTex;
            this.tableMesh.material.color.setHex(groundTex ? 0xffffff : resolved.groundColor);
            this.tableMesh.material.needsUpdate = true;
        }
        return envGroup;
    }

    setModelCatalog(catalog) {
        this.modelCatalog = catalog || null;
    }

    /**
     * Auto-dresses the tabletop perimeter using matching indexed catalog models,
     * falling back cleanly to procedural UHPPPropBuilder scenery when unavailable or disabled.
     */
    async autoDressEnvironmentFromCatalog(locationOrPreset = null, { enabled = true, maxProps = 8, seed = 'vtt-dress' } = {}) {
        this.autoDressEnabled = Boolean(enabled);
        const presetTarget = locationOrPreset ?? this.boardConfig.environmentPreset ?? 'outpost-courtyard';
        if (!enabled || !this.modelCatalog?.items) {
            this.setEnvironmentPreset(typeof presetTarget === 'string' ? presetTarget : (presetTarget?.environmentPreset || this.boardConfig.environmentPreset));
            return { appliedCount: 0, placements: [], fallback: true };
        }

        const placements = selectCatalogSetPiecesForLocation(presetTarget, this.modelCatalog, {
            width: this.boardConfig.width || 20,
            height: this.boardConfig.height || 20,
            maxProps,
            seed
        });
        if (!placements.length) {
            this.setEnvironmentPreset(typeof presetTarget === 'string' ? presetTarget : (presetTarget?.environmentPreset || this.boardConfig.environmentPreset));
            return { appliedCount: 0, placements: [], fallback: true };
        }

        disposeGroupChildren(this.environmentGroup);
        const dressedGroup = new THREE.Group();
        dressedGroup.name = 'vtt-env-catalog-dressed';
        const loaded = await Promise.all(placements.map(p => loadVTTModelAsset(p)));
        loaded.forEach((obj, i) => {
            const p = placements[i];
            obj.position.set(p.position.x, p.position.y, p.position.z);
            obj.rotation.y = p.rotationY || 0;
            obj.userData.catalogPlacement = p;
            dressedGroup.add(obj);
        });
        this.environmentGroup.add(dressedGroup);
        return { appliedCount: placements.length, placements, fallback: false };
    }

    _buildHexGrid(width, depth, gridSize) {
        const size = (gridSize > 0 ? gridSize : 1) * 0.6;
        const halfW = width * 0.5;
        const halfD = depth * 0.5;
        const hexH = size * 1.5;
        const maxR = Math.ceil(halfD / hexH) + 1;
        const maxQ = Math.ceil(halfW / (size * Math.sqrt(3))) + 2;

        const corners = [];
        for (let k = 0; k < 6; k++) {
            const rad = (Math.PI / 180) * (60 * k - 30);
            corners.push([size * Math.cos(rad), size * Math.sin(rad)]);
        }

        const positions = [];
        for (let r = -maxR; r <= maxR; r++) {
            const qOffset = -Math.floor(r / 2);
            for (let q = -maxQ + qOffset; q <= maxQ + qOffset; q++) {
                const { x: cx, z: cz } = axialToWorld(q, r, gridSize);
                if (Math.abs(cx) > halfW + size || Math.abs(cz) > halfD + size) continue;
                for (let k = 0; k < 6; k++) {
                    const [x1, z1] = corners[k];
                    const [x2, z2] = corners[(k + 1) % 6];
                    positions.push(cx + x1, 0, cz + z1, cx + x2, 0, cz + z2);
                }
            }
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        const preset = resolveEnvironmentPreset(this.boardConfig.environmentPreset);
        const mat = new THREE.LineBasicMaterial({ color: preset.gridPrimary, transparent: true, opacity: 0.72 });
        const lines = new THREE.LineSegments(geo, mat);
        lines.name = 'vtt-hex-grid';
        lines.position.y = 0.015;
        return lines;
    }

    _rebuildBoardVisuals() {
        disposeGroupChildren(this.boardGroup);
        const width = this.boardConfig.width || 20;
        const depth = this.boardConfig.height || 20;
        const preset = resolveEnvironmentPreset(this.boardConfig.environmentPreset);
        const groundTex = createProceduralGroundTexture(preset.id);
        const tableGeo = new THREE.PlaneGeometry(width, depth);
        const tableMat = new THREE.MeshLambertMaterial({
            color: groundTex ? 0xffffff : preset.groundColor,
            map: groundTex,
            side: THREE.DoubleSide
        });
        this.tableMesh = new THREE.Mesh(tableGeo, tableMat);
        this.tableMesh.rotation.x = -Math.PI / 2;
        this.tableMesh.position.y = -0.02;
        this.tableMesh.name = 'vtt-table-plane';
        this.boardGroup.add(this.tableMesh);

        this.hexGridLines = null;
        if (this.boardConfig.gridType === 'hex') {
            this.hexGridLines = this._buildHexGrid(width, depth, this.boardConfig.gridSize || 1);
            this.gridHelper = this.hexGridLines;
            this.boardGroup.add(this.hexGridLines);
        } else if (this.boardConfig.gridType !== 'none') {
            const divisions = Math.max(2, Math.round(Math.max(width, depth) / (this.boardConfig.gridSize || 1)));
            // Keep GridHelper horizontal on XZ plane (rotation.x === 0)
            this.gridHelper = new THREE.GridHelper(
                Math.max(width, depth),
                divisions,
                preset.gridPrimary,
                preset.gridSecondary
            );
            this.gridHelper.position.y = 0.002;
            this.boardGroup.add(this.gridHelper);
        } else {
            this.gridHelper = null;
        }
    }

    setBackdropImage(url, loaderOrOptions = null) {
        const cleanUrl = url || null;
        this.boardConfig.backdropUrl = cleanUrl;
        this._appliedBackdropUrl = cleanUrl;

        disposeGroupChildren(this.backdropGroup);
        this.backdropPlane = null;
        if (!cleanUrl) return null;

        const opts = loaderOrOptions && typeof loaderOrOptions.load === 'function'
            ? { loader: loaderOrOptions }
            : (loaderOrOptions || {});

        let texture = null;
        try {
            if (typeof THREE.TextureLoader !== 'undefined') {
                const texLoader = opts.loader ?? new THREE.TextureLoader();
                texture = texLoader.load(
                    cleanUrl,
                    (tex) => {
                        if (this.backdropPlane?.material) {
                            this.backdropPlane.material.needsUpdate = true;
                        }
                        opts.onLoad?.(tex);
                    },
                    undefined,
                    (err) => {
                        opts.onError?.(err);
                    }
                );
            }
        } catch (err) {
            opts.onError?.(err);
        }

        const mapGeo = new THREE.PlaneGeometry(this.boardConfig.width || 20, this.boardConfig.height || 20);
        const mapMat = new THREE.MeshLambertMaterial({
            map: texture,
            color: 0xffffff,
            side: THREE.DoubleSide
        });
        this.backdropPlane = new THREE.Mesh(mapGeo, mapMat);
        this.backdropPlane.name = 'vtt-backdrop-plane';
        this.backdropPlane.userData.backdropUrl = cleanUrl;
        this.backdropPlane.rotation.x = -Math.PI / 2;
        this.backdropPlane.position.y = -0.005;
        this.backdropGroup.add(this.backdropPlane);
        return this.backdropPlane;
    }

    registerTokenObject(tokenId, object3D) {
        object3D.userData.tokenId = tokenId;
        object3D.traverse?.(node => {
            node.userData.tokenId = tokenId;
        });
        this.tokenObjects.set(tokenId, object3D);
    }

    unregisterTokenObject(tokenId) {
        this.tokenObjects.delete(tokenId);
    }

    syncZones(zones = {}) {
        disposeGroupChildren(this.zoneGroup);
        for (const zone of Object.values(zones || {})) {
            if (!zone?.bounds) continue;
            const zoneGeo = new THREE.PlaneGeometry(zone.bounds.width || 4, zone.bounds.depth || 4);
            const zoneMat = new THREE.MeshLambertMaterial({
                color: zone.color ?? ZONE_COLOURS[zone.kind] ?? 0x38bdf8,
                transparent: true,
                opacity: 0.28,
                side: THREE.DoubleSide
            });
            const mesh = new THREE.Mesh(zoneGeo, zoneMat);
            mesh.rotation.x = -Math.PI / 2;
            mesh.position.set(zone.bounds.x || 0, 0.006, zone.bounds.z || 0);
            mesh.userData.zoneId = zone.id;
            mesh.userData.zoneKind = zone.kind;
            this.zoneGroup.add(mesh);
        }
    }

    syncFogOfWar(fogState = { enabled: false, hiddenCells: [] }, viewerRole = 'player') {
        disposeGroupChildren(this.fogGroup);
        this._lastFogCells = Array.isArray(fogState?.hiddenCells) ? fogState.hiddenCells : [];
        if (!fogState?.enabled || !Array.isArray(fogState.hiddenCells)) return;

        const cellSize = this.boardConfig.gridSize || 1;
        const isReferee = viewerRole === 'referee';
        const isHex = this.boardConfig.gridType === 'hex';
        const hexRadius = cellSize * 0.58;

        for (const cell of fogState.hiddenCells) {
            const fogGeo = isHex
                ? new THREE.CylinderGeometry(hexRadius, hexRadius, 0.14, 6)
                : new THREE.BoxGeometry(cellSize * 0.98, 0.14, cellSize * 0.98);
            const fogMat = new THREE.MeshLambertMaterial({
                color: isReferee ? 0x3b2d86 : 0x05030d,
                emissive: isReferee ? 0x261a5c : 0x000000,
                transparent: isReferee,
                opacity: isReferee ? 0.45 : 1.0,
                depthWrite: !isReferee
            });
            const tile = new THREE.Mesh(fogGeo, fogMat);
            if (isHex) {
                const pos = axialToWorld(cell.x, cell.z, cellSize);
                tile.position.set(pos.x, 0.07, pos.z);
            } else {
                tile.position.set(cell.x * cellSize, 0.07, cell.z * cellSize);
            }
            tile.userData.fogCell = { x: cell.x, z: cell.z };
            this.fogGroup.add(tile);
        }
    }

    _groundPointToCell(ground) {
        const gridSize = this.boardConfig.gridSize || 1;
        if (this.boardConfig.gridType === 'hex') {
            const { q, r } = axialRound(ground.x, ground.z, gridSize);
            return { x: q, z: r };
        }
        const snapped = snapBoardPosition(ground, { ...this.boardConfig, snapEnabled: true });
        return {
            x: Math.round(snapped.x / gridSize),
            z: Math.round(snapped.z / gridSize)
        };
    }

    raycastGround(ndc) {
        this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.activeCamera);
        const point = new THREE.Vector3();
        const hit = this.raycaster.ray.intersectPlane(this.groundPlane, point);
        return hit ? { x: point.x, y: 0, z: point.z } : null;
    }

    raycastToken(ndc) {
        this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.activeCamera);
        const targets = Array.from(this.tokenObjects.values());
        if (!targets.length) return null;
        const hits = this.raycaster.intersectObjects(targets, true);
        if (!hits.length) return null;
        let obj = hits[0].object;
        while (obj && !obj.userData?.tokenId) obj = obj.parent;
        return obj?.userData?.tokenId ?? null;
    }

    handlePointerDown(ndc) {
        const ground = this.raycastGround(ndc);
        if (this.activeTool === 'ruler') {
            if (!ground) return null;
            this.rulerStart = ground;
            this._updateRulerVisual(ground, ground);
            return { action: 'ruler-start', point: ground };
        }
        if (this.activeTool === 'fog') {
            if (!ground) return null;
            const cell = this._groundPointToCell(ground);
            const key = `${cell.x}:${cell.z}`;
            const alreadyFogged = this._lastFogCells.some(c => c.x === cell.x && c.z === cell.z)
                || this.fogGroup.children.some(m => m.userData?.fogCell?.x === cell.x && m.userData?.fogCell?.z === cell.z);
            this.isPaintingFog = true;
            this._fogPaintAction = alreadyFogged ? 'remove' : 'add';
            this._paintedFogKeys.clear();
            this._paintedFogKeys.add(key);
            this.onFogToggle?.(cell, { mode: this._fogPaintAction });
            return { action: 'fog-cell', cell, mode: this._fogPaintAction };
        }
        const tokenId = this.raycastToken(ndc);
        if (!tokenId) return null;
        const obj = this.tokenObjects.get(tokenId);
        this.draggingTokenId = tokenId;
        this.dragStartPos = obj ? { x: obj.position.x, y: obj.position.y, z: obj.position.z } : ground;
        return { action: 'drag-start', tokenId, position: this.dragStartPos };
    }

    handlePointerMove(ndc) {
        const ground = this.raycastGround(ndc);
        if (!ground) return null;

        if (this.activeTool === 'ruler' && this.rulerStart) {
            this._updateRulerVisual(this.rulerStart, ground);
            this.lastMeasurement = measureBoardDistance(this.rulerStart, ground, this.boardConfig);
            this.onMeasure?.(this.lastMeasurement);
            return { action: 'ruler-move', measurement: this.lastMeasurement };
        }

        if (this.activeTool === 'fog' && this.isPaintingFog) {
            const cell = this._groundPointToCell(ground);
            const key = `${cell.x}:${cell.z}`;
            if (!this._paintedFogKeys.has(key)) {
                this._paintedFogKeys.add(key);
                this.onFogToggle?.(cell, { mode: this._fogPaintAction || 'add' });
                return { action: 'fog-paint', cell, mode: this._fogPaintAction || 'add' };
            }
            return null;
        }

        if (this.draggingTokenId) {
            const snapped = snapBoardPosition(ground, this.boardConfig);
            const obj = this.tokenObjects.get(this.draggingTokenId);
            if (obj) obj.position.set(snapped.x, 0, snapped.z);
            return { action: 'drag-move', tokenId: this.draggingTokenId, position: snapped };
        }
        return null;
    }

    handlePointerUp(ndc) {
        if (this.activeTool === 'fog' && this.isPaintingFog) {
            this.isPaintingFog = false;
            const mode = this._fogPaintAction;
            this._fogPaintAction = null;
            this._paintedFogKeys.clear();
            return { action: 'fog-end', mode };
        }

        if (this.activeTool === 'ruler' && this.rulerStart) {
            const ground = this.raycastGround(ndc) ?? this.rulerStart;
            const measurement = measureBoardDistance(this.rulerStart, ground, this.boardConfig);
            this.lastMeasurement = measurement;
            this.onMeasure?.(measurement);
            this.rulerStart = null;
            return { action: 'ruler-end', measurement };
        }

        if (this.draggingTokenId) {
            const tokenId = this.draggingTokenId;
            const ground = this.raycastGround(ndc);
            const obj = this.tokenObjects.get(tokenId);
            const rawPos = ground ?? (obj ? { x: obj.position.x, y: 0, z: obj.position.z } : this.dragStartPos);
            const snapped = snapBoardPosition(rawPos, this.boardConfig);
            if (obj) obj.position.set(snapped.x, 0, snapped.z);
            this.draggingTokenId = null;
            this.dragStartPos = null;
            this.onTokenMoveCommit?.(tokenId, snapped);
            return { action: 'drag-end', tokenId, position: snapped };
        }
        return null;
    }

    _updateRulerVisual(start, end) {
        disposeGroupChildren(this.rulerGroup);
        const lineGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(start.x, 0.06, start.z),
            new THREE.Vector3(end.x, 0.06, end.z)
        ]);
        const lineMat = new THREE.LineBasicMaterial({ color: 0xf2cf66 });
        this.rulerLine = new THREE.Line(lineGeo, lineMat);
        this.rulerGroup.add(this.rulerLine);
    }

    dispose() {
        for (const grp of [
            this.boardGroup,
            this.backdropGroup,
            this.environmentGroup,
            this.zoneGroup,
            this.fogGroup,
            this.rulerGroup
        ]) {
            disposeGroupChildren(grp);
        }
        this.tokenObjects.clear();
    }
}
