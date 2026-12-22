import * as THREE from 'three';
import { ProcGen } from '../ProcGen.js';
import { generateInteriors } from '../../core/ship/InteriorGenerator.js';

function toVec3(v, fallback = { x: 0, y: 0, z: 0 }) {
    if (!v) return new THREE.Vector3(fallback.x, fallback.y, fallback.z);
    if (Array.isArray(v)) {
        return new THREE.Vector3(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
    }
    return new THREE.Vector3(v.x ?? 0, v.y ?? 0, v.z ?? 0);
}

function makeRng(seed = 'interior-default') {
    return ProcGen.create32PRNG(String(seed));
}

function nextFloat(rng) {
    if (typeof rng === 'function') return rng();
    if (rng && typeof rng.next === 'function') return rng.next();
    return 0.5;
}

function addSegmentMesh(group, p1, p2, radius, material, radialSegments = 10) {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const length = dir.length();
    if (length <= 1e-4) return;
    const geom = new THREE.CylinderGeometry(radius, radius, length, radialSegments);
    const mesh = new THREE.Mesh(geom, material);
    mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    group.add(mesh);
}

export function generateTunnel(start = { x: 0, y: 0, z: 0 }, end = { x: 0, y: 0, z: 10 }, options = {}) {
    const pStart = toVec3(start);
    const pEnd = toVec3(end, { x: 0, y: 0, z: 10 });
    const radius = options.radius ?? 1.8;
    const segmentCount = Math.max(2, Math.floor(options.segments ?? 8));
    const rng = makeRng(options.seed ?? `tunnel_${pStart.x}_${pEnd.z}`);

    const mesh = new THREE.Group();
    mesh.name = options.name || 'tunnel';

    const wallMat = new THREE.MeshLambertMaterial({ color: options.color ?? 0x475569 });
    const braceMat = new THREE.MeshLambertMaterial({ color: options.braceColor ?? 0x78350f });

    const points = [];
    const jitter = options.jitter ?? 0.35;
    for (let i = 0; i <= segmentCount; i++) {
        const t = i / segmentCount;
        const p = new THREE.Vector3().lerpVectors(pStart, pEnd, t);
        if (i > 0 && i < segmentCount) {
            p.x += (nextFloat(rng) - 0.5) * jitter * 2;
            p.y += (nextFloat(rng) - 0.5) * jitter * 0.5;
        }
        points.push(p);
    }

    const segments = [];
    for (let i = 0; i < points.length - 1; i++) {
        const a = points[i];
        const b = points[i + 1];
        addSegmentMesh(mesh, a, b, radius, wallMat, 12);

        const ring = new THREE.Mesh(
            new THREE.TorusGeometry(radius * 0.96, radius * 0.08, 6, 12),
            braceMat
        );
        ring.position.copy(a);
        const dir = new THREE.Vector3().subVectors(b, a).normalize();
        ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
        mesh.add(ring);

        segments.push({
            start: { x: a.x, y: a.y, z: a.z },
            end: { x: b.x, y: b.y, z: b.z },
            length: a.distanceTo(b)
        });
    }

    return {
        kind: 'tunnel',
        start: { x: pStart.x, y: pStart.y, z: pStart.z },
        end: { x: pEnd.x, y: pEnd.y, z: pEnd.z },
        length: pStart.distanceTo(pEnd),
        radius,
        segments,
        mesh
    };
}

export function generateMine(origin = { x: 0, y: 0, z: 0 }, options = {}) {
    const o = toVec3(origin);
    const levels = Math.max(1, Math.floor(options.levels ?? 2));
    const levelHeight = options.levelHeight ?? 4.5;
    const driftLength = options.driftLength ?? 12;
    const rng = makeRng(options.seed ?? `mine_${o.x}_${o.z}`);

    const mesh = new THREE.Group();
    mesh.name = options.name || 'mine';

    const rockMat = new THREE.MeshLambertMaterial({ color: options.color ?? 0x57534e });
    const timberMat = new THREE.MeshLambertMaterial({ color: 0x78350f });

    const drifts = [];
    const galleries = [];

    // Vertical main shaft
    const shaftTop = o.clone();
    const shaftBottom = new THREE.Vector3(o.x, o.y - levels * levelHeight, o.z);
    addSegmentMesh(mesh, shaftTop, shaftBottom, 1.5, timberMat, 8);

    for (let lvl = 0; lvl < levels; lvl++) {
        const y = o.y - (lvl + 1) * levelHeight;
        const driftCount = options.driftsPerLevel ?? 3;
        for (let d = 0; d < driftCount; d++) {
            const angle = (d / driftCount) * Math.PI * 2 + (nextFloat(rng) - 0.5) * 0.4;
            const len = driftLength * (0.7 + nextFloat(rng) * 0.6);
            const p1 = new THREE.Vector3(o.x, y, o.z);
            const p2 = new THREE.Vector3(
                o.x + Math.cos(angle) * len,
                y,
                o.z + Math.sin(angle) * len
            );
            addSegmentMesh(mesh, p1, p2, 1.3, rockMat, 8);
            drifts.push({
                level: lvl + 1,
                start: { x: p1.x, y: p1.y, z: p1.z },
                end: { x: p2.x, y: p2.y, z: p2.z },
                length: len
            });

            const gallery = new THREE.Mesh(
                new THREE.BoxGeometry(3.5, 2.8, 3.5),
                rockMat
            );
            gallery.position.copy(p2);
            mesh.add(gallery);
            galleries.push({
                level: lvl + 1,
                position: { x: p2.x, y: p2.y, z: p2.z },
                size: { width: 3.5, height: 2.8, depth: 3.5 }
            });
        }
    }

    return {
        kind: 'mine',
        origin: { x: o.x, y: o.y, z: o.z },
        levels,
        drifts,
        galleries,
        mesh
    };
}

export function generateBorehole(origin = { x: 0, y: 0, z: 0 }, options = {}) {
    const o = toVec3(origin);
    const depth = Math.max(2, options.depth ?? 20);
    const radius = options.radius ?? 1.6;
    const landingCount = Math.max(1, Math.floor(options.landings ?? 3));

    const mesh = new THREE.Group();
    mesh.name = options.name || 'borehole';

    const casingMat = new THREE.MeshLambertMaterial({ color: options.color ?? 0x334155 });
    const landingMat = new THREE.MeshLambertMaterial({ color: 0x64748b });

    const top = o.clone();
    const bottom = new THREE.Vector3(o.x, o.y - depth, o.z);
    addSegmentMesh(mesh, top, bottom, radius, casingMat, 16);

    const landings = [];
    for (let i = 1; i <= landingCount; i++) {
        const y = o.y - (depth * i) / (landingCount + 1);
        const platform = new THREE.Mesh(
            new THREE.CylinderGeometry(radius * 1.4, radius * 1.4, 0.35, 12),
            landingMat
        );
        platform.position.set(o.x, y, o.z);
        mesh.add(platform);
        landings.push({ index: i, y, radius: radius * 1.4 });
    }

    return {
        kind: 'borehole',
        origin: { x: o.x, y: o.y, z: o.z },
        depth,
        radius,
        landings,
        mesh
    };
}

export function generateCaveSystem(origin = { x: 0, y: 0, z: 0 }, options = {}) {
    const o = toVec3(origin);
    const chamberCount = Math.max(2, Math.floor(options.chambers ?? 4));
    const spread = options.spread ?? 14;
    const rng = makeRng(options.seed ?? `cave_${o.x}_${o.z}`);

    const mesh = new THREE.Group();
    mesh.name = options.name || 'cave';

    const stoneMat = new THREE.MeshLambertMaterial({ color: options.color ?? 0x44403c });

    const chambers = [];
    const passages = [];

    for (let i = 0; i < chamberCount; i++) {
        const angle = (i / chamberCount) * Math.PI * 2 + nextFloat(rng) * 0.5;
        const dist = i === 0 ? 0 : spread * (0.4 + nextFloat(rng) * 0.6);
        const r = 2.2 + nextFloat(rng) * 2.2;
        const pos = new THREE.Vector3(
            o.x + Math.cos(angle) * dist,
            o.y - nextFloat(rng) * 3,
            o.z + Math.sin(angle) * dist
        );

        const chamberMesh = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), stoneMat);
        chamberMesh.position.copy(pos);
        chamberMesh.scale.set(1.2, 0.75, 1.1);
        mesh.add(chamberMesh);

        chambers.push({
            id: `chamber_${i}`,
            position: { x: pos.x, y: pos.y, z: pos.z },
            radius: r
        });
    }

    for (let i = 0; i < chambers.length - 1; i++) {
        const a = toVec3(chambers[i].position);
        const b = toVec3(chambers[i + 1].position);
        addSegmentMesh(mesh, a, b, 1.1, stoneMat, 8);
        passages.push({
            from: chambers[i].id,
            to: chambers[i + 1].id,
            length: a.distanceTo(b)
        });
    }

    return {
        kind: 'cave',
        origin: { x: o.x, y: o.y, z: o.z },
        chambers,
        passages,
        mesh
    };
}

export function generateCorridorNetwork(nodes = [], options = {}) {
    const pts = (nodes && nodes.length >= 2)
        ? nodes.map((n) => toVec3(n))
        : [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(6, 0, 0),
            new THREE.Vector3(6, 0, 6),
            new THREE.Vector3(0, 0, 6)
        ];

    const width = options.width ?? 2.2;
    const height = options.height ?? 2.6;
    const mesh = new THREE.Group();
    mesh.name = options.name || 'corridor';

    const wallMat = new THREE.MeshLambertMaterial({ color: options.color ?? 0x64748b });
    const floorMat = new THREE.MeshLambertMaterial({ color: 0x334155 });

    const segments = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const dir = new THREE.Vector3().subVectors(b, a);
        const len = dir.length();
        if (len <= 1e-4) continue;

        const segMesh = new THREE.Mesh(
            new THREE.BoxGeometry(width, height, len),
            wallMat
        );
        segMesh.position.copy(a).add(b).multiplyScalar(0.5);
        segMesh.position.y += height * 0.5;
        segMesh.lookAt(b.x, b.y + height * 0.5, b.z);
        mesh.add(segMesh);

        const nodePad = new THREE.Mesh(
            new THREE.BoxGeometry(width * 1.15, 0.2, width * 1.15),
            floorMat
        );
        nodePad.position.copy(a);
        mesh.add(nodePad);

        segments.push({
            start: { x: a.x, y: a.y, z: a.z },
            end: { x: b.x, y: b.y, z: b.z },
            length: len
        });
    }

    return {
        kind: 'corridor',
        nodes: pts.map((p) => ({ x: p.x, y: p.y, z: p.z })),
        segments,
        mesh
    };
}

export function generateHouseInterior(building = null, options = {}) {
    const stories = Math.max(1, Math.floor(building?.stories ?? options.stories ?? 2));
    const width = building?.width ?? options.width ?? 8;
    const depth = building?.depth ?? options.depth ?? 6;
    const storyHeight = options.storyHeight ?? 3.0;

    const mesh = new THREE.Group();
    mesh.name = options.name || 'house_interior';

    const floorMat = new THREE.MeshLambertMaterial({ color: 0x92400e });
    const wallMat = new THREE.MeshLambertMaterial({ color: options.color ?? 0xe2e8f0 });

    const rooms = [];
    const roomNames = ['Living Room', 'Kitchen', 'Bedroom', 'Study', 'Bath', 'Hall'];

    for (let s = 0; s < stories; s++) {
        const y = s * storyHeight;
        const floor = new THREE.Mesh(new THREE.BoxGeometry(width, 0.2, depth), floorMat);
        floor.position.set(0, y, 0);
        mesh.add(floor);

        // Two rooms per story divided along X
        for (let r = 0; r < 2; r++) {
            const rw = width * 0.48;
            const rd = depth * 0.9;
            const rx = (r === 0 ? -1 : 1) * (width * 0.25);
            const roomBox = new THREE.Mesh(
                new THREE.BoxGeometry(rw, storyHeight * 0.85, rd),
                wallMat
            );
            roomBox.position.set(rx, y + storyHeight * 0.45, 0);
            mesh.add(roomBox);

            rooms.push({
                id: `story_${s}_room_${r}`,
                name: roomNames[(s * 2 + r) % roomNames.length],
                story: s,
                position: { x: rx, y, z: 0 },
                size: { width: rw, height: storyHeight, depth: rd }
            });
        }
    }

    return {
        kind: 'house_interior',
        stories,
        rooms,
        mesh
    };
}

export function generateSpaceStationInterior(options = {}) {
    const decks = Math.max(1, Math.floor(options.decks ?? 2));
    const moduleCount = Math.max(2, Math.floor(options.modules ?? 4));
    const radius = options.radius ?? 8;

    const mesh = new THREE.Group();
    mesh.name = options.name || 'station_interior';

    const hullMat = new THREE.MeshLambertMaterial({ color: options.color ?? 0x94a3b8 });
    const corridorMat = new THREE.MeshLambertMaterial({ color: 0x475569 });

    const modules = [];
    const corridors = [];

    for (let d = 0; d < decks; d++) {
        const y = d * 3.5;
        for (let m = 0; m < moduleCount; m++) {
            const angle = (m / moduleCount) * Math.PI * 2;
            const x = Math.cos(angle) * radius;
            const z = Math.sin(angle) * radius;

            const modMesh = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.6, 3.2), hullMat);
            modMesh.position.set(x, y, z);
            mesh.add(modMesh);

            modules.push({
                id: `deck_${d}_mod_${m}`,
                deck: d,
                position: { x, y, z }
            });
        }

        // Ring corridor per deck
        for (let m = 0; m < moduleCount; m++) {
            const a = toVec3(modules[d * moduleCount + m].position);
            const b = toVec3(modules[d * moduleCount + ((m + 1) % moduleCount)].position);
            addSegmentMesh(mesh, a, b, 0.75, corridorMat, 8);
            corridors.push({ deck: d, from: m, to: (m + 1) % moduleCount });
        }
    }

    return {
        kind: 'station_interior',
        decks,
        modules,
        corridors,
        mesh
    };
}

export function generateShipInterior(shipComponents = [], options = {}) {
    const components = Array.isArray(shipComponents) && shipComponents.length > 0
        ? shipComponents
        : [
            { usage: 'cockpit', pos: [0, 0, 4], dims: { width: 2.5, height: 2.0, depth: 2.5 } },
            { usage: 'fuselage', pos: [0, 0, 0], dims: { width: 3.0, height: 2.2, depth: 3.5 } },
            { usage: 'engine', pos: [0, 0, -4], dims: { width: 2.6, height: 2.0, depth: 2.5 } }
        ];

    const items = generateInteriors(components);
    const mesh = new THREE.Group();
    mesh.name = options.name || 'ship_interior';

    const roomMat = new THREE.MeshLambertMaterial({ color: options.color ?? 0x64748b });
    const corridorMat = new THREE.MeshLambertMaterial({ color: 0x334155 });

    const rooms = [];
    const corridors = [];

    for (const item of items) {
        if (item.usage === 'interior_corridor') {
            const geom = new THREE.CylinderGeometry(
                item.dims?.radiusTop ?? 0.8,
                item.dims?.radiusBottom ?? 0.8,
                item.dims?.height ?? 2.0,
                8
            );
            const m = new THREE.Mesh(geom, corridorMat);
            if (Array.isArray(item.pos)) m.position.set(item.pos[0], item.pos[1], item.pos[2]);
            if (Array.isArray(item.rot)) m.rotation.set(item.rot[0], item.rot[1], item.rot[2]);
            mesh.add(m);
            corridors.push(item);
        } else {
            const w = item.dims?.width ?? 2.2;
            const h = item.dims?.height ?? 2.0;
            const d = item.dims?.depth ?? 2.2;
            const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), roomMat);
            if (Array.isArray(item.pos)) m.position.set(item.pos[0], item.pos[1], item.pos[2]);
            mesh.add(m);
            rooms.push(item);
        }
    }

    return {
        kind: 'ship_interior',
        rooms,
        corridors,
        mesh
    };
}
