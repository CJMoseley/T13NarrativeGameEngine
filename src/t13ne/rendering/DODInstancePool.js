import * as THREE from 'three';

const DEFAULT_CAPACITY = 32768;

/**
 * Data-Oriented Design (SoA) zero-copy WASM instance pool for Three.js InstancedMesh & BatchedMesh.
 * Allocates contiguous Structure-of-Arrays buffers and binds InstancedMesh.instanceMatrix directly
 * to a Float32Array view over WASM linear memory (with a synchronous JS SoA fallback on frame 0).
 */
export class DODInstancePool {
    constructor() {
        this.capacity = DEFAULT_CAPACITY;
        this.cursor = 0;
        this.batches = [];
        this.wasm = null;
        this._initPromise = null;

        // Pre-allocated SoA buffers (used synchronously on frame 0 and migrated to WASM linear memory once loaded)
        this.posX = new Float32Array(this.capacity);
        this.posY = new Float32Array(this.capacity);
        this.posZ = new Float32Array(this.capacity);
        this.rotY = new Float32Array(this.capacity);
        this.scale = new Float32Array(this.capacity);
        this.swayPhase = new Float32Array(this.capacity);
        this.matrices = new Float32Array(this.capacity * 16);
    }

    async initWasm() {
        if (this.wasm) return this.wasm;
        if (this._initPromise) return this._initPromise;
        this._initPromise = (async () => {
            try {
                const wasmUrl = new URL('../wasm/dod_instances.wasm', import.meta.url);
                let bytes;
                if (typeof fetch === 'function' && wasmUrl.protocol !== 'file:') {
                    const res = await fetch(wasmUrl);
                    bytes = await res.arrayBuffer();
                } else {
                    const fs = await import('node:fs');
                    bytes = fs.readFileSync(wasmUrl);
                }
                const { instance } = await WebAssembly.instantiate(bytes, {});
                const exp = instance.exports;
                const mem = exp.memory.buffer;
                const cap = exp.max_instances();

                const wPosX = new Float32Array(mem, exp.pos_x_ptr(), cap);
                const wPosY = new Float32Array(mem, exp.pos_y_ptr(), cap);
                const wPosZ = new Float32Array(mem, exp.pos_z_ptr(), cap);
                const wRotY = new Float32Array(mem, exp.rot_y_ptr(), cap);
                const wScale = new Float32Array(mem, exp.scale_ptr(), cap);
                const wPhase = new Float32Array(mem, exp.sway_phase_ptr(), cap);
                const wMatrices = new Float32Array(mem, exp.matrices_ptr(), cap * 16);

                // Migrate any batches already registered before WASM finished loading
                const used = Math.min(this.cursor, cap);
                if (used > 0) {
                    wPosX.set(this.posX.subarray(0, used));
                    wPosY.set(this.posY.subarray(0, used));
                    wPosZ.set(this.posZ.subarray(0, used));
                    wRotY.set(this.rotY.subarray(0, used));
                    wScale.set(this.scale.subarray(0, used));
                    wPhase.set(this.swayPhase.subarray(0, used));
                    wMatrices.set(this.matrices.subarray(0, used * 16));
                }

                this.capacity = cap;
                this.posX = wPosX;
                this.posY = wPosY;
                this.posZ = wPosZ;
                this.rotY = wRotY;
                this.scale = wScale;
                this.swayPhase = wPhase;
                this.matrices = wMatrices;
                this.wasm = exp;

                // Point every registered InstancedMesh.instanceMatrix directly at WASM linear memory (zero-copy)
                for (const b of this.batches) {
                    const view = this.matrices.subarray(b.start * 16, (b.start + b.count) * 16);
                    b.mesh.instanceMatrix = new THREE.InstancedBufferAttribute(view, 16);
                    b.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
                    b.mesh.instanceMatrix.needsUpdate = true;
                }
                return exp;
            } catch (err) {
                console.warn('DODInstancePool: WASM init failed, using JS SoA fallback:', err);
                return null;
            }
        })();
        return this._initPromise;
    }

    registerBatch(name, geometry, material, points, { maxDist = 260, swayAmp = 0.08, colors = null } = {}) {
        const count = Math.min(points.length, this.capacity - this.cursor);
        if (count <= 0) return null;

        const start = this.cursor;
        this.cursor += count;

        for (let i = 0; i < count; i++) {
            const p = points[i];
            const idx = start + i;
            this.posX[idx] = p.x;
            this.posY[idx] = p.y;
            this.posZ[idx] = p.z;
            this.rotY[idx] = p.rot || 0;
            this.scale[idx] = p.scale ?? 1.0;
            this.swayPhase[idx] = (p.x * 0.37 + p.z * 0.23) % (Math.PI * 2);
        }

        const matView = this.matrices.subarray(start * 16, (start + count) * 16);
        const mesh = new THREE.InstancedMesh(geometry, material, count);
        mesh.name = name;
        mesh.instanceMatrix = new THREE.InstancedBufferAttribute(matView, 16);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

        if (Array.isArray(colors) && colors.length > 0) {
            const tint = new THREE.Color();
            for (let i = 0; i < count; i++) {
                tint.setHex(colors[i % colors.length]);
                mesh.setColorAt(i, tint);
            }
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }

        const batch = { mesh, start, count, maxDistSq: maxDist > 0 ? maxDist * maxDist : 0, swayAmp };
        this.batches.push(batch);

        // Populate initial matrices with no distance culling so frame 0 renders all instances
        this._runBatchUpdate(batch, 0, 0, 0, 0);
        return mesh;
    }

    _runBatchUpdate(batch, camX, camZ, maxDistSq, time) {
        let visible = 0;
        if (this.wasm) {
            visible = this.wasm.update_batch(batch.start, batch.count, camX, camZ, maxDistSq, time, batch.swayAmp);
        } else {
            const cull = maxDistSq > 0;
            const end = batch.start + batch.count;
            for (let i = batch.start; i < end; i++) {
                const x = this.posX[i];
                const z = this.posZ[i];
                if (cull) {
                    const dx = x - camX;
                    const dz = z - camZ;
                    if (dx * dx + dz * dz > maxDistSq) continue;
                }
                const y = this.posY[i];
                const angle = this.rotY[i];
                const s = this.scale[i];
                const c = Math.cos(angle) * s;
                const sn = Math.sin(angle) * s;
                const sway = batch.swayAmp > 0 ? Math.sin(time * 2.1 + this.swayPhase[i]) * batch.swayAmp * s : 0;
                const o = (batch.start + visible) * 16;
                this.matrices[o] = c;
                this.matrices[o + 1] = 0;
                this.matrices[o + 2] = -sn;
                this.matrices[o + 3] = 0;
                this.matrices[o + 4] = sway;
                this.matrices[o + 5] = s;
                this.matrices[o + 6] = sway * 0.55;
                this.matrices[o + 7] = 0;
                this.matrices[o + 8] = sn;
                this.matrices[o + 9] = 0;
                this.matrices[o + 10] = c;
                this.matrices[o + 11] = 0;
                this.matrices[o + 12] = x;
                this.matrices[o + 13] = y;
                this.matrices[o + 14] = z;
                this.matrices[o + 15] = 1;
                visible++;
            }
        }
        batch.mesh.count = visible;
        batch.mesh.instanceMatrix.needsUpdate = true;
    }

    updateAll(cameraPos, time = 0) {
        if (!this.batches.length) return;
        const camX = cameraPos?.x ?? 0;
        const camZ = cameraPos?.z ?? 0;
        const useCull = Boolean(cameraPos);
        for (const batch of this.batches) {
            this._runBatchUpdate(batch, camX, camZ, useCull ? batch.maxDistSq : 0, time);
        }
    }

    clear() {
        this.cursor = 0;
        this.batches.length = 0;
    }
}

/**
 * Packs multiple distinct static prop geometries sharing one material into a single THREE.BatchedMesh multi-draw call.
 */
export function buildBatchedStaticProps(geometries, material, transforms) {
    if (!geometries.length || !transforms.length || typeof THREE.BatchedMesh !== 'function') return null;
    let maxVerts = 0;
    let maxIndices = 0;
    for (const g of geometries) {
        maxVerts += g.attributes.position.count;
        maxIndices += g.index ? g.index.count : g.attributes.position.count;
    }
    const batched = new THREE.BatchedMesh(transforms.length, maxVerts, maxIndices, material);
    const geoIds = geometries.map(g => batched.addGeometry(g));
    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();
    for (let i = 0; i < transforms.length; i++) {
        const t = transforms[i];
        const gid = geoIds[t.geoIndex % geoIds.length];
        const instId = batched.addInstance(gid);
        pos.set(t.x, t.y, t.z);
        euler.set(t.rx || 0, t.ry || 0, t.rz || 0);
        quat.setFromEuler(euler);
        scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
        mat4.compose(pos, quat, scale);
        batched.setMatrixAt(instId, mat4);
    }
    return batched;
}
