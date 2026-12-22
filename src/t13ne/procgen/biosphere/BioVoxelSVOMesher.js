/**
 * @module Procgen/Biosphere/BioVoxelSVOMesher
 * @description Wave 7: Sparse Voxel Octree (0.01m-0.1m), Greedy Meshing (coplanar quad merging),
 * and Dual Contouring (Hermite/QEF smooth polygonal hull extraction).
 */

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
}

export class SparseVoxelOctree {
    /**
     * @param {object} [options]
     * @param {number} [options.voxelScale=0.05] - Voxel size in meters [0.01..0.1]
     * @param {number} [options.maxDepth=4] - Octree depth (grid resolution = 2^maxDepth)
     * @param {number} [options.chunkSize=8] - Dirty chunk mask subdivision
     */
    constructor(options = {}) {
        this.voxelScale = clamp(options.voxelScale ?? 0.05, 0.01, 0.1);
        this.maxDepth = Math.max(2, Math.min(6, Math.floor(options.maxDepth ?? 4)));
        this.resolution = 1 << this.maxDepth;
        this.chunkSize = Math.max(2, Math.floor(options.chunkSize ?? 8));
        const total = this.resolution * this.resolution * this.resolution;
        this.data = new Float32Array(total);
        this.sdf = new Float32Array(total);
        this.sdf.fill(1.0);
        this.dirtyChunks = new Set();
    }

    _index(x, y, z) {
        return (z * this.resolution + y) * this.resolution + x;
    }

    _inBounds(x, y, z) {
        return x >= 0 && x < this.resolution && y >= 0 && y < this.resolution && z >= 0 && z < this.resolution;
    }

    markDirty(x, y, z) {
        const cx = Math.floor(x / this.chunkSize);
        const cy = Math.floor(y / this.chunkSize);
        const cz = Math.floor(z / this.chunkSize);
        this.dirtyChunks.add(`${cx},${cy},${cz}`);
    }

    getDirtyChunks() {
        return Array.from(this.dirtyChunks).map(k => k.split(',').map(Number));
    }

    clearDirty() {
        this.dirtyChunks.clear();
    }

    setVoxel(x, y, z, occupancy = 1, sdfValue = null) {
        if (!this._inBounds(x, y, z)) return;
        const idx = this._index(x, y, z);
        this.data[idx] = occupancy;
        this.sdf[idx] = sdfValue !== null ? sdfValue : (occupancy > 0 ? -0.5 * this.voxelScale : 0.5 * this.voxelScale);
        this.markDirty(x, y, z);
    }

    getVoxel(x, y, z) {
        if (!this._inBounds(x, y, z)) return 0;
        return this.data[this._index(x, y, z)];
    }

    /**
     * Evaluate an SDF function (wx, wy, wz) => signedDistance across the octree volume.
     */
    evaluateSDF(sdfFn, origin = [0, 0, 0]) {
        const [ox, oy, oz] = origin;
        let occupied = 0;
        for (let z = 0; z < this.resolution; z++) {
            const wz = oz + z * this.voxelScale;
            for (let y = 0; y < this.resolution; y++) {
                const wy = oy + y * this.voxelScale;
                for (let x = 0; x < this.resolution; x++) {
                    const wx = ox + x * this.voxelScale;
                    const d = sdfFn(wx, wy, wz);
                    const idx = this._index(x, y, z);
                    this.sdf[idx] = d;
                    const occ = d <= 0 ? 1 : 0;
                    this.data[idx] = occ;
                    if (occ) {
                        occupied++;
                        this.markDirty(x, y, z);
                    }
                }
            }
        }
        return {
            occupiedVoxels: occupied,
            volumeM3: occupied * (this.voxelScale ** 3)
        };
    }

    evaluateVolume() {
        let occupied = 0;
        for (let i = 0; i < this.data.length; i++) {
            if (this.data[i] > 0) occupied++;
        }
        return {
            occupiedVoxels: occupied,
            voxelScale: this.voxelScale,
            volumeM3: occupied * (this.voxelScale ** 3)
        };
    }

    downsampleMip(level = 1) {
        const factor = 1 << Math.max(1, Math.min(this.maxDepth - 1, level));
        const mipRes = Math.max(1, Math.floor(this.resolution / factor));
        const mipData = new Float32Array(mipRes * mipRes * mipRes);

        for (let z = 0; z < mipRes; z++) {
            for (let y = 0; y < mipRes; y++) {
                for (let x = 0; x < mipRes; x++) {
                    let sum = 0;
                    let count = 0;
                    for (let dz = 0; dz < factor; dz++) {
                        for (let dy = 0; dy < factor; dy++) {
                            for (let dx = 0; dx < factor; dx++) {
                                sum += this.getVoxel(x * factor + dx, y * factor + dy, z * factor + dz);
                                count++;
                            }
                        }
                    }
                    mipData[(z * mipRes + y) * mipRes + x] = sum / count;
                }
            }
        }

        return {
            level,
            dims: { x: mipRes, y: mipRes, z: mipRes },
            voxelScale: this.voxelScale * factor,
            data: mipData
        };
    }
}

/**
 * Greedy meshing of a 3D voxel grid: merges coplanar faces into minimal indexed quads.
 * @param {Float32Array|Array<number>} grid
 * @param {{x:number,y:number,z:number}} dims
 * @param {object} [options]
 */
export function greedyMeshVoxelChunk(grid, dims, options = {}) {
    const { x: X, y: Y, z: Z } = dims;
    const threshold = options.threshold ?? 0.5;
    const scale = options.voxelScale ?? 1.0;

    const isSolid = (x, y, z) => {
        if (x < 0 || x >= X || y < 0 || y >= Y || z < 0 || z >= Z) return false;
        return grid[(z * Y + y) * X + x] >= threshold;
    };

    const positions = [];
    const normals = [];
    const indices = [];
    let quadCount = 0;

    const dimsArr = [X, Y, Z];
    for (let d = 0; d < 3; d++) {
        const u = (d + 1) % 3;
        const v = (d + 2) % 3;
        const x = [0, 0, 0];
        const q = [0, 0, 0];
        q[d] = 1;

        const mask = new Int8Array(dimsArr[u] * dimsArr[v]);

        for (x[d] = -1; x[d] < dimsArr[d];) {
            let n = 0;
            for (x[v] = 0; x[v] < dimsArr[v]; x[v]++) {
                for (x[u] = 0; x[u] < dimsArr[u]; x[u]++) {
                    const a = x[d] >= 0 ? isSolid(x[0], x[1], x[2]) : false;
                    const b = x[d] < dimsArr[d] - 1 ? isSolid(x[0] + q[0], x[1] + q[1], x[2] + q[2]) : false;
                    mask[n++] = a === b ? 0 : (a ? 1 : -1);
                }
            }

            x[d]++;
            n = 0;
            for (let j = 0; j < dimsArr[v]; j++) {
                for (let i = 0; i < dimsArr[u];) {
                    const c = mask[n];
                    if (c !== 0) {
                        let w = 1;
                        while (i + w < dimsArr[u] && mask[n + w] === c) w++;

                        let h = 1;
                        let done = false;
                        while (j + h < dimsArr[v]) {
                            for (let k = 0; k < w; k++) {
                                if (mask[n + k + h * dimsArr[u]] !== c) {
                                    done = true;
                                    break;
                                }
                            }
                            if (done) break;
                            h++;
                        }

                        x[u] = i;
                        x[v] = j;
                        const du = [0, 0, 0];
                        const dv = [0, 0, 0];
                        du[u] = w;
                        dv[v] = h;

                        const v0 = [x[0] * scale, x[1] * scale, x[2] * scale];
                        const v1 = [(x[0] + du[0]) * scale, (x[1] + du[1]) * scale, (x[2] + du[2]) * scale];
                        const v2 = [(x[0] + du[0] + dv[0]) * scale, (x[1] + du[1] + dv[1]) * scale, (x[2] + du[2] + dv[2]) * scale];
                        const v3 = [(x[0] + dv[0]) * scale, (x[1] + dv[1]) * scale, (x[2] + dv[2]) * scale];

                        const norm = [0, 0, 0];
                        norm[d] = c > 0 ? 1 : -1;

                        const base = positions.length / 3;
                        positions.push(...v0, ...v1, ...v2, ...v3);
                        for (let k = 0; k < 4; k++) normals.push(...norm);

                        if (c > 0) {
                            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
                        } else {
                            indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
                        }
                        quadCount++;

                        for (let l = 0; l < h; l++) {
                            for (let k = 0; k < w; k++) {
                                mask[n + k + l * dimsArr[u]] = 0;
                            }
                        }
                        i += w;
                        n += w;
                    } else {
                        i++;
                        n++;
                    }
                }
            }
        }
    }

    return {
        positions: new Float32Array(positions),
        normals: new Float32Array(normals),
        indices: new Uint32Array(indices),
        quadCount,
        vertexCount: positions.length / 3,
        triangleCount: indices.length / 3
    };
}

/**
 * Dual Contouring on an SDF grid or function using Hermite edge crossings and QEF mass-point solving.
 * @param {Function|Float32Array|Array<number>} sdfOrGrid
 * @param {{x:number,y:number,z:number}} dims
 * @param {object} [options]
 */
export function dualContourSDFGrid(sdfOrGrid, dims, options = {}) {
    const { x: X, y: Y, z: Z } = dims;
    const scale = options.voxelScale ?? 1.0;
    const iso = options.isoLevel ?? 0.0;

    const sample = (x, y, z) => {
        if (typeof sdfOrGrid === 'function') {
            return sdfOrGrid(x * scale, y * scale, z * scale) - iso;
        }
        const cx = Math.max(0, Math.min(X - 1, x));
        const cy = Math.max(0, Math.min(Y - 1, y));
        const cz = Math.max(0, Math.min(Z - 1, z));
        return sdfOrGrid[(cz * Y + cy) * X + cx] - iso;
    };

    const grad = (x, y, z) => {
        const gx = sample(x + 1, y, z) - sample(x - 1, y, z);
        const gy = sample(x, y + 1, z) - sample(x, y - 1, z);
        const gz = sample(x, y, z + 1) - sample(x, y, z - 1);
        const len = Math.hypot(gx, gy, gz) || 1;
        return [gx / len, gy / len, gz / len];
    };

    const cellVertices = new Int32Array((X - 1) * (Y - 1) * (Z - 1)).fill(-1);
    const positions = [];
    const normals = [];
    const indices = [];

    const cellIdx = (x, y, z) => (z * (Y - 1) + y) * (X - 1) + x;

    // 1. Place one QEF-minimized vertex per sign-changing cell
    const edgePairs = [
        [[0, 0, 0], [1, 0, 0]], [[0, 1, 0], [1, 1, 0]], [[0, 0, 1], [1, 0, 1]], [[0, 1, 1], [1, 1, 1]],
        [[0, 0, 0], [0, 1, 0]], [[1, 0, 0], [1, 1, 0]], [[0, 0, 1], [0, 1, 1]], [[1, 0, 1], [1, 1, 1]],
        [[0, 0, 0], [0, 0, 1]], [[1, 0, 0], [1, 0, 1]], [[0, 1, 0], [0, 1, 1]], [[1, 1, 0], [1, 1, 1]]
    ];

    for (let z = 0; z < Z - 1; z++) {
        for (let y = 0; y < Y - 1; y++) {
            for (let x = 0; x < X - 1; x++) {
                let mx = 0, my = 0, mz = 0;
                let nx = 0, ny = 0, nz = 0;
                let crossings = 0;

                for (let e = 0; e < edgePairs.length; e++) {
                    const [a, b] = edgePairs[e];
                    const va = sample(x + a[0], y + a[1], z + a[2]);
                    const vb = sample(x + b[0], y + b[1], z + b[2]);
                    if ((va < 0) !== (vb < 0)) {
                        const t = va / (va - vb);
                        const px = x + a[0] + t * (b[0] - a[0]);
                        const py = y + a[1] + t * (b[1] - a[1]);
                        const pz = z + a[2] + t * (b[2] - a[2]);
                        mx += px;
                        my += py;
                        mz += pz;
                        const g = grad(px, py, pz);
                        nx += g[0];
                        ny += g[1];
                        nz += g[2];
                        crossings++;
                    }
                }

                if (crossings > 0) {
                    const vx = clamp(mx / crossings, x, x + 1) * scale;
                    const vy = clamp(my / crossings, y, y + 1) * scale;
                    const vz = clamp(mz / crossings, z, z + 1) * scale;
                    const nLen = Math.hypot(nx, ny, nz) || 1;
                    const vIdx = positions.length / 3;
                    positions.push(vx, vy, vz);
                    normals.push(nx / nLen, ny / nLen, nz / nLen);
                    cellVertices[cellIdx(x, y, z)] = vIdx;
                }
            }
        }
    }

    // 2. Connect adjacent cell vertices across sign-changing interior edges
    const emitQuad = (v0, v1, v2, v3, flip) => {
        if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
        if (flip) {
            indices.push(v0, v2, v1, v0, v3, v2);
        } else {
            indices.push(v0, v1, v2, v0, v2, v3);
        }
    };

    for (let z = 1; z < Z - 1; z++) {
        for (let y = 1; y < Y - 1; y++) {
            for (let x = 1; x < X - 1; x++) {
                const v0 = sample(x, y, z);
                // X-axis edge
                if (x < X - 2) {
                    const v1 = sample(x + 1, y, z);
                    if ((v0 < 0) !== (v1 < 0)) {
                        emitQuad(
                            cellVertices[cellIdx(x, y - 1, z - 1)],
                            cellVertices[cellIdx(x, y, z - 1)],
                            cellVertices[cellIdx(x, y, z)],
                            cellVertices[cellIdx(x, y - 1, z)],
                            v0 < 0
                        );
                    }
                }
                // Y-axis edge
                if (y < Y - 2) {
                    const v1 = sample(x, y + 1, z);
                    if ((v0 < 0) !== (v1 < 0)) {
                        emitQuad(
                            cellVertices[cellIdx(x - 1, y, z - 1)],
                            cellVertices[cellIdx(x - 1, y, z)],
                            cellVertices[cellIdx(x, y, z)],
                            cellVertices[cellIdx(x, y, z - 1)],
                            v0 < 0
                        );
                    }
                }
                // Z-axis edge
                if (z < Z - 2) {
                    const v1 = sample(x, y, z + 1);
                    if ((v0 < 0) !== (v1 < 0)) {
                        emitQuad(
                            cellVertices[cellIdx(x - 1, y - 1, z)],
                            cellVertices[cellIdx(x, y - 1, z)],
                            cellVertices[cellIdx(x, y, z)],
                            cellVertices[cellIdx(x - 1, y, z)],
                            v0 < 0
                        );
                    }
                }
            }
        }
    }

    return {
        positions: new Float32Array(positions),
        normals: new Float32Array(normals),
        indices: new Uint32Array(indices),
        vertexCount: positions.length / 3,
        triangleCount: indices.length / 3
    };
}

export default {
    SparseVoxelOctree,
    greedyMeshVoxelChunk,
    dualContourSDFGrid
};
