import * as THREE from 'three';
import {
    generateTunnel,
    generateMine,
    generateBorehole,
    generateCaveSystem,
    generateCorridorNetwork,
    generateHouseInterior,
    generateSpaceStationInterior,
    generateShipInterior
} from '../../procgen/interior/InteriorAndTunnelGenerator.js';

const SUPPORTED_FEATURES = new Set([
    'building',
    'fractal_tree',
    'giant_mushroom',
    'alien_tree',
    'boulder',
    'crystal_cluster',
    'tentacle',
    'alien_blob',
    'weird_pool',
    'fractal_arch',
    'tunnel',
    'mine',
    'borehole',
    'cave',
    'corridor',
    'house_interior',
    'station_interior',
    'ship_interior'
]);

/**
 * VTTGodTools
 * Pure Three.js + Node-safe controller for VTT Author Mode:
 * - Heightfield terrain sculpting brushes
 * - Terrain-following road spline with automatic cuttings/embankments
 * - Procedural feature placement
 * - Compact JSON save/load
 * - Wavefront .obj and Three.js JSON exporters
 */
export class VTTGodTools {
    constructor({
        scene = null,
        size = 64,
        segments = 64,
        terrainMesh = null
    } = {}) {
        this.scene = scene;
        this.size = size;
        this.segments = segments;
        this.gridCount = segments + 1;
        this.heights = new Float32Array(this.gridCount * this.gridCount);
        this.terrainMesh = terrainMesh;
        this.features = [];
        this.roads = [];
        this._featureSeq = 0;
        this._roadSeq = 0;

        if (this.terrainMesh) {
            this.syncTerrainGeometry();
        }
    }

    attachTerrain(terrainMesh) {
        this.terrainMesh = terrainMesh;
        if (this.terrainMesh) {
            this.syncTerrainGeometry();
        }
        return this.terrainMesh;
    }

    createTerrainMesh({ color = 0x3b5249, wireframe = false } = {}) {
        const geometry = new THREE.PlaneGeometry(this.size, this.size, this.segments, this.segments);
        geometry.rotateX(-Math.PI / 2);
        const material = new THREE.MeshLambertMaterial({ color, wireframe });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = 'vtt_terrain';
        this.terrainMesh = mesh;
        this.syncTerrainGeometry();
        if (this.scene) {
            this.scene.add(mesh);
        }
        return mesh;
    }

    _worldToGrid(x, z) {
        const half = this.size / 2;
        const gx = ((x + half) / this.size) * this.segments;
        const gz = ((z + half) / this.size) * this.segments;
        return { gx, gz };
    }

    _gridToWorld(ix, iz) {
        const half = this.size / 2;
        const x = (ix / this.segments) * this.size - half;
        const z = (iz / this.segments) * this.size - half;
        return { x, z };
    }

    getHeightAt(x, z) {
        const { gx, gz } = this._worldToGrid(x, z);
        const ix0 = Math.max(0, Math.min(this.segments, Math.floor(gx)));
        const iz0 = Math.max(0, Math.min(this.segments, Math.floor(gz)));
        const ix1 = Math.max(0, Math.min(this.segments, ix0 + 1));
        const iz1 = Math.max(0, Math.min(this.segments, iz0 + 1));
        const tx = Math.max(0, Math.min(1, gx - ix0));
        const tz = Math.max(0, Math.min(1, gz - iz0));

        const h00 = this.heights[iz0 * this.gridCount + ix0];
        const h10 = this.heights[iz0 * this.gridCount + ix1];
        const h01 = this.heights[iz1 * this.gridCount + ix0];
        const h11 = this.heights[iz1 * this.gridCount + ix1];

        const h0 = h00 * (1 - tx) + h10 * tx;
        const h1 = h01 * (1 - tx) + h11 * tx;
        return h0 * (1 - tz) + h1 * tz;
    }

    syncTerrainGeometry() {
        if (!this.terrainMesh?.geometry) return;
        const pos = this.terrainMesh.geometry.attributes?.position;
        if (!pos) return;

        const expected = this.gridCount * this.gridCount;
        if (pos.count === expected) {
            for (let i = 0; i < expected; i++) {
                pos.setY(i, this.heights[i]);
            }
            pos.needsUpdate = true;
            this.terrainMesh.geometry.computeVertexNormals();
        }
    }

    applyBrush({
        type = 'raise',
        x = 0,
        z = 0,
        radius = 4,
        strength = 0.5,
        targetHeight = 0
    } = {}) {
        const r = Math.max(0.001, radius);
        const rSq = r * r;
        const prevHeights = type === 'smooth' ? new Float32Array(this.heights) : null;

        for (let iz = 0; iz < this.gridCount; iz++) {
            for (let ix = 0; ix < this.gridCount; ix++) {
                const { x: wx, z: wz } = this._gridToWorld(ix, iz);
                const dx = wx - x;
                const dz = wz - z;
                const dSq = dx * dx + dz * dz;
                if (dSq > rSq) continue;

                const dist = Math.sqrt(dSq);
                const falloff = 0.5 * (1 + Math.cos((Math.PI * dist) / r));
                const idx = iz * this.gridCount + ix;

                if (type === 'raise') {
                    this.heights[idx] += strength * falloff;
                } else if (type === 'lower') {
                    this.heights[idx] -= strength * falloff;
                } else if (type === 'flatten') {
                    const alpha = Math.min(1, Math.max(0, strength * falloff));
                    this.heights[idx] = this.heights[idx] * (1 - alpha) + targetHeight * alpha;
                } else if (type === 'smooth') {
                    let sum = 0;
                    let count = 0;
                    for (let oz = -1; oz <= 1; oz++) {
                        for (let ox = -1; ox <= 1; ox++) {
                            const nx = ix + ox;
                            const nz = iz + oz;
                            if (nx >= 0 && nx < this.gridCount && nz >= 0 && nz < this.gridCount) {
                                sum += prevHeights[nz * this.gridCount + nx];
                                count++;
                            }
                        }
                    }
                    const avg = sum / count;
                    const alpha = Math.min(1, Math.max(0, strength * falloff));
                    this.heights[idx] = prevHeights[idx] * (1 - alpha) + avg * alpha;
                } else if (type === 'crater') {
                    const norm = dist / r;
                    // Rim near norm ~0.75, bowl in center
                    const craterProfile = norm < 0.65
                        ? -Math.cos((norm / 0.65) * (Math.PI / 2))
                        : Math.sin(((norm - 0.65) / 0.35) * Math.PI) * 0.45;
                    this.heights[idx] += strength * craterProfile;
                }
            }
        }

        this.syncTerrainGeometry();
        return this.heights;
    }

    createRoad(start, end, {
        width = 4,
        shoulderWidth = 4,
        samples = 24,
        smooth = true,
        color = 0x57534e
    } = {}) {
        const s = new THREE.Vector3(start.x ?? 0, start.y ?? this.getHeightAt(start.x ?? 0, start.z ?? 0), start.z ?? 0);
        const e = new THREE.Vector3(end.x ?? 0, end.y ?? this.getHeightAt(end.x ?? 0, end.z ?? 0), end.z ?? 0);
        const mid = s.clone().lerp(e, 0.5);
        mid.y = this.getHeightAt(mid.x, mid.z);

        const curve = new THREE.CatmullRomCurve3(smooth ? [s, mid, e] : [s, e]);
        const sampleCount = Math.max(4, samples);
        const pts = curve.getPoints(sampleCount);

        // Carve cuttings and build embankments along road corridor
        const halfRoad = width * 0.5;
        const totalRadius = halfRoad + Math.max(0, shoulderWidth);

        for (let iz = 0; iz < this.gridCount; iz++) {
            for (let ix = 0; ix < this.gridCount; ix++) {
                const { x: wx, z: wz } = this._gridToWorld(ix, iz);
                let bestDistSq = Infinity;
                let bestY = 0;

                for (let i = 0; i < pts.length; i++) {
                    const p = pts[i];
                    const dx = wx - p.x;
                    const dz = wz - p.z;
                    const dSq = dx * dx + dz * dz;
                    if (dSq < bestDistSq) {
                        bestDistSq = dSq;
                        bestY = p.y;
                    }
                }

                const dist = Math.sqrt(bestDistSq);
                if (dist <= totalRadius) {
                    const idx = iz * this.gridCount + ix;
                    if (dist <= halfRoad) {
                        this.heights[idx] = bestY - 0.02;
                    } else if (shoulderWidth > 0) {
                        const t = (dist - halfRoad) / shoulderWidth;
                        const blend = 0.5 * (1 + Math.cos(Math.PI * t));
                        this.heights[idx] = this.heights[idx] * (1 - blend) + (bestY - 0.02) * blend;
                    }
                }
            }
        }

        this.syncTerrainGeometry();

        // Build low-poly road ribbon mesh
        const positions = [];
        const indices = [];
        const up = new THREE.Vector3(0, 1, 0);

        for (let i = 0; i < pts.length; i++) {
            const curr = pts[i];
            const next = pts[Math.min(pts.length - 1, i + 1)];
            const prev = pts[Math.max(0, i - 1)];
            const tangent = next.clone().sub(prev).setY(0).normalize();
            if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
            const side = new THREE.Vector3().crossVectors(up, tangent).normalize().multiplyScalar(halfRoad);

            const left = curr.clone().add(side);
            const right = curr.clone().sub(side);
            positions.push(left.x, left.y + 0.03, left.z);
            positions.push(right.x, right.y + 0.03, right.z);

            if (i < pts.length - 1) {
                const base = i * 2;
                indices.push(base, base + 1, base + 2);
                indices.push(base + 1, base + 3, base + 2);
            }
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();

        const material = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(geometry, material);
        const id = `road_${++this._roadSeq}`;
        mesh.name = id;

        if (this.scene) {
            this.scene.add(mesh);
        }

        const record = {
            id,
            start: { x: s.x, y: s.y, z: s.z },
            end: { x: e.x, y: e.y, z: e.z },
            options: { width, shoulderWidth, samples: sampleCount, smooth, color },
            mesh
        };
        this.roads.push(record);
        return record;
    }

    createTunnel(start = { x: 0, y: 0, z: 0 }, end = { x: 0, y: 0, z: 10 }, options = {}) {
        const result = generateTunnel(start, end, options);
        const id = options.id || `tunnel_${++this._featureSeq}`;
        result.mesh.name = id;

        if (this.scene) {
            this.scene.add(result.mesh);
        }

        const record = {
            id,
            kind: 'tunnel',
            position: result.start,
            options: { ...options, start: result.start, end: result.end },
            object: result.mesh,
            data: result
        };
        this.features.push(record);
        return record;
    }

    placeFeature(kind, position = { x: 0, y: 0, z: 0 }, options = {}) {
        if (!SUPPORTED_FEATURES.has(kind)) {
            throw new Error(`Unsupported feature kind: ${kind}`);
        }

        const scale = options.scale ?? 1;
        const pos = {
            x: position.x ?? 0,
            y: position.y ?? this.getHeightAt(position.x ?? 0, position.z ?? 0),
            z: position.z ?? 0
        };

        const group = this._buildFeatureGroup(kind, options);
        group.position.set(pos.x, pos.y, pos.z);
        group.scale.setScalar(scale);
        const id = options.id || `${kind}_${++this._featureSeq}`;
        group.name = id;

        if (this.scene) {
            this.scene.add(group);
        }

        const record = { id, kind, position: pos, options: { ...options, scale }, object: group };
        this.features.push(record);
        return record;
    }

    _buildFeatureGroup(kind, options = {}) {
        const group = new THREE.Group();
        const mat = (color) => new THREE.MeshLambertMaterial({ color });

        switch (kind) {
            case 'building': {
                const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 2.4), mat(options.color ?? 0x94a3b8));
                body.position.y = 1.1;
                const roof = new THREE.Mesh(new THREE.ConeGeometry(1.9, 1.1, 4), mat(0x7c2d12));
                roof.position.y = 2.75;
                roof.rotation.y = Math.PI / 4;
                group.add(body, roof);
                break;
            }
            case 'tunnel':
                return generateTunnel(options.start ?? { x: 0, y: 0, z: 0 }, options.end ?? { x: 0, y: 0, z: 10 }, options).mesh;
            case 'mine':
                return generateMine({ x: 0, y: 0, z: 0 }, options).mesh;
            case 'borehole':
                return generateBorehole({ x: 0, y: 0, z: 0 }, options).mesh;
            case 'cave':
                return generateCaveSystem({ x: 0, y: 0, z: 0 }, options).mesh;
            case 'corridor':
                return generateCorridorNetwork(options.nodes, options).mesh;
            case 'house_interior':
                return generateHouseInterior(options.building ?? null, options).mesh;
            case 'station_interior':
                return generateSpaceStationInterior(options).mesh;
            case 'ship_interior':
                return generateShipInterior(options.shipComponents ?? [], options).mesh;
            case 'fractal_tree': {
                const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 1.8, 6), mat(0x78350f));
                trunk.position.y = 0.9;
                const crown1 = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.6, 6), mat(0x166534));
                crown1.position.y = 2.2;
                const crown2 = new THREE.Mesh(new THREE.ConeGeometry(0.8, 1.2, 6), mat(0x15803d));
                crown2.position.y = 3.0;
                group.add(trunk, crown1, crown2);
                break;
            }
            case 'giant_mushroom': {
                const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 1.6, 8), mat(0xfef3c7));
                stem.position.y = 0.8;
                const cap = new THREE.Mesh(new THREE.ConeGeometry(1.3, 0.9, 8), mat(0xdc2626));
                cap.position.y = 1.9;
                group.add(stem, cap);
                break;
            }
            case 'alien_tree': {
                const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.25, 2.2, 6), mat(0x4c1d95));
                stalk.position.y = 1.1;
                const bulb = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 0), mat(0x06b6d4));
                bulb.position.y = 2.4;
                group.add(stalk, bulb);
                break;
            }
            case 'boulder': {
                const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.9, 0), mat(0x64748b));
                rock.position.y = 0.65;
                group.add(rock);
                break;
            }
            case 'crystal_cluster': {
                const c1 = new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 0), mat(0x38bdf8));
                c1.position.set(0, 0.7, 0);
                c1.scale.set(0.7, 1.6, 0.7);
                const c2 = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), mat(0x818cf8));
                c2.position.set(0.4, 0.45, 0.2);
                c2.rotation.z = -0.3;
                group.add(c1, c2);
                break;
            }
            case 'tentacle': {
                for (let i = 0; i < 4; i++) {
                    const seg = new THREE.Mesh(
                        new THREE.CylinderGeometry(0.26 - i * 0.05, 0.3 - i * 0.05, 0.7, 6),
                        mat(0x7e22ce)
                    );
                    seg.position.set(Math.sin(i * 0.5) * 0.2, 0.35 + i * 0.65, 0);
                    seg.rotation.z = -i * 0.12;
                    group.add(seg);
                }
                break;
            }
            case 'alien_blob': {
                const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 1), mat(0x84cc16));
                blob.position.y = 0.65;
                blob.scale.set(1.2, 0.75, 1.1);
                group.add(blob);
                break;
            }
            case 'weird_pool': {
                const pool = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.12, 12), mat(0x2dd4bf));
                pool.position.y = 0.06;
                group.add(pool);
                break;
            }
            case 'fractal_arch': {
                const left = new THREE.Mesh(new THREE.BoxGeometry(0.5, 2.2, 0.5), mat(0x475569));
                left.position.set(-1.0, 1.1, 0);
                const right = new THREE.Mesh(new THREE.BoxGeometry(0.5, 2.2, 0.5), mat(0x475569));
                right.position.set(1.0, 1.1, 0);
                const top = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.5, 0.6), mat(0x334155));
                top.position.set(0, 2.35, 0);
                group.add(left, right, top);
                break;
            }
        }
        return group;
    }

    serializeState() {
        return {
            version: 1,
            size: this.size,
            segments: this.segments,
            heights: Array.from(this.heights),
            roads: this.roads.map((r) => ({
                id: r.id,
                start: r.start,
                end: r.end,
                options: r.options
            })),
            features: this.features.map((f) => ({
                id: f.id,
                kind: f.kind,
                position: f.position,
                options: f.options
            }))
        };
    }

    loadState(state) {
        if (!state || typeof state !== 'object') {
            throw new Error('Invalid VTTGodTools state');
        }

        this._clearObjects();

        if (typeof state.size === 'number') this.size = state.size;
        if (typeof state.segments === 'number') {
            this.segments = state.segments;
            this.gridCount = this.segments + 1;
        }

        const expected = this.gridCount * this.gridCount;
        this.heights = new Float32Array(expected);
        if (Array.isArray(state.heights)) {
            const len = Math.min(expected, state.heights.length);
            for (let i = 0; i < len; i++) {
                this.heights[i] = Number(state.heights[i]) || 0;
            }
        }

        if (Array.isArray(state.roads)) {
            for (const r of state.roads) {
                this.createRoad(r.start, r.end, r.options || {});
            }
        }

        if (Array.isArray(state.features)) {
            for (const f of state.features) {
                this.placeFeature(f.kind, f.position, { ...(f.options || {}), id: f.id });
            }
        }

        this.syncTerrainGeometry();
        return this;
    }

    exportToOBJ(object3D, name = 't13_prop') {
        if (!object3D) {
            throw new Error('exportToOBJ requires a THREE.Object3D');
        }

        object3D.updateMatrixWorld(true);
        const lines = [`o ${name}`];
        let vertexOffset = 1;
        let normalOffset = 1;

        const v = new THREE.Vector3();
        const n = new THREE.Vector3();
        const normalMatrix = new THREE.Matrix3();

        object3D.traverse((child) => {
            if (!child.isMesh || !child.geometry) return;
            const geom = child.geometry;
            const pos = geom.attributes?.position;
            if (!pos) return;

            if (!geom.attributes?.normal) {
                geom.computeVertexNormals();
            }
            const norm = geom.attributes.normal;
            normalMatrix.getNormalMatrix(child.matrixWorld);

            for (let i = 0; i < pos.count; i++) {
                v.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
                lines.push(`v ${v.x.toFixed(6)} ${v.y.toFixed(6)} ${v.z.toFixed(6)}`);
            }

            if (norm) {
                for (let i = 0; i < norm.count; i++) {
                    n.fromBufferAttribute(norm, i).applyMatrix3(normalMatrix).normalize();
                    lines.push(`vn ${n.x.toFixed(6)} ${n.y.toFixed(6)} ${n.z.toFixed(6)}`);
                }
            }

            const index = geom.index;
            if (index) {
                for (let i = 0; i < index.count; i += 3) {
                    const a = index.getX(i);
                    const b = index.getX(i + 1);
                    const c = index.getX(i + 2);
                    if (norm) {
                        lines.push(
                            `f ${vertexOffset + a}//${normalOffset + a} ${vertexOffset + b}//${normalOffset + b} ${vertexOffset + c}//${normalOffset + c}`
                        );
                    } else {
                        lines.push(`f ${vertexOffset + a} ${vertexOffset + b} ${vertexOffset + c}`);
                    }
                }
            } else {
                for (let i = 0; i < pos.count; i += 3) {
                    if (norm) {
                        lines.push(
                            `f ${vertexOffset + i}//${normalOffset + i} ${vertexOffset + i + 1}//${normalOffset + i + 1} ${vertexOffset + i + 2}//${normalOffset + i + 2}`
                        );
                    } else {
                        lines.push(`f ${vertexOffset + i} ${vertexOffset + i + 1} ${vertexOffset + i + 2}`);
                    }
                }
            }

            vertexOffset += pos.count;
            if (norm) normalOffset += norm.count;
        });

        return lines.join('\n');
    }

    exportToJSON(object3D) {
        if (!object3D || typeof object3D.toJSON !== 'function') {
            throw new Error('exportToJSON requires a THREE.Object3D');
        }
        return JSON.stringify(object3D.toJSON(), null, 2);
    }

    _disposeObject(obj) {
        if (!obj) return;
        if (this.scene) {
            this.scene.remove(obj);
        }
        obj.traverse?.((child) => {
            child.geometry?.dispose?.();
            if (Array.isArray(child.material)) {
                child.material.forEach((m) => m?.dispose?.());
            } else {
                child.material?.dispose?.();
            }
        });
    }

    _clearObjects() {
        for (const r of this.roads) {
            this._disposeObject(r.mesh);
        }
        for (const f of this.features) {
            this._disposeObject(f.object);
        }
        this.roads = [];
        this.features = [];
    }

    dispose() {
        this._clearObjects();
        if (this.terrainMesh) {
            this._disposeObject(this.terrainMesh);
            this.terrainMesh = null;
        }
    }
}

export default VTTGodTools;
