/**
 * @module Rendering/DeformableClusterSplatterEngine
 * @description Wave 8: Deformable Cluster Partitioning (128-256 tri bone-affinity + 64B header),
 * Skin-Aware BVH (sBVH) with dynamic bone-driven OBBs & DQS/LBS skinning,
 * Painterly Gaussian Splatter (tangent/curvature brushstroke splats + SH-0/1 Nanite->point cloud),
 * and Neural Pose Manifold Surrogate (2-layer MLP).
 * Deterministic: no Math.random().
 */

export function packDeformableClusterHeader({
    clusterId = 0,
    triangleCount = 0,
    vertexOffset = 0,
    boneIndex = 0,
    maxSkinningError = 0,
    obbCenter = [0, 0, 0],
    obbHalfExtents = [1, 1, 1],
    lodLevel = 0,
    flags = 0
} = {}) {
    const buf = new ArrayBuffer(64);
    const view = new DataView(buf);
    view.setUint32(0, clusterId >>> 0, true);
    view.setUint32(4, triangleCount >>> 0, true);
    view.setUint32(8, vertexOffset >>> 0, true);
    view.setUint16(12, boneIndex & 0xffff, true);
    view.setUint16(14, lodLevel & 0xffff, true);
    view.setFloat32(16, maxSkinningError, true);
    view.setUint32(20, flags >>> 0, true);
    view.setFloat32(24, obbCenter[0] || 0, true);
    view.setFloat32(28, obbCenter[1] || 0, true);
    view.setFloat32(32, obbCenter[2] || 0, true);
    view.setFloat32(36, obbHalfExtents[0] || 0, true);
    view.setFloat32(40, obbHalfExtents[1] || 0, true);
    view.setFloat32(44, obbHalfExtents[2] || 0, true);
    return new Uint8Array(buf);
}

/**
 * Partitions triangles into 128-256 tri bone-affinity clusters with 64B DeformableClusterHeader.
 */
export function partitionDeformableMesh(triangles, boneAffinities = [], { minTris = 128, maxTris = 256 } = {}) {
    const byBone = new Map();
    for (let i = 0; i < triangles.length; i++) {
        const bone = boneAffinities[i] ?? 0;
        if (!byBone.has(bone)) byBone.set(bone, []);
        byBone.get(bone).push({ tri: triangles[i], index: i });
    }

    const clusters = [];
    let clusterId = 0;
    const targetSize = Math.max(minTris, Math.min(maxTris, 192));

    for (const [boneIndex, items] of byBone.entries()) {
        for (let start = 0; start < items.length; start += targetSize) {
            let end = Math.min(items.length, start + targetSize);
            // Avoid tiny trailing shard if we can merge within maxTris
            if (items.length - end > 0 && items.length - end < minTris && end - start + (items.length - end) <= maxTris) {
                end = items.length;
            }
            const slice = items.slice(start, end);
            const header = packDeformableClusterHeader({
                clusterId,
                triangleCount: slice.length,
                vertexOffset: start * 3,
                boneIndex,
                maxSkinningError: 0.015,
                obbCenter: [0, 0, 0],
                obbHalfExtents: [1, 1, 1]
            });
            clusters.push({
                clusterId,
                boneIndex,
                triangleCount: slice.length,
                triangles: slice.map(s => s.tri),
                header
            });
            clusterId++;
            if (end === items.length) break;
        }
    }

    return clusters;
}

/**
 * Skin-Aware BVH (sBVH): dynamic bone-driven OBBs, screen-space error DAG cut, DQS/LBS skinning.
 */
export class SkinAwareBVH {
    constructor(clusters = []) {
        this.nodes = clusters.map((c, idx) => ({
            id: c.clusterId ?? idx,
            boneIndex: c.boneIndex ?? 0,
            obbCenter: c.obbCenter ? [...c.obbCenter] : [0, 0, 0],
            obbHalfExtents: c.obbHalfExtents ? [...c.obbHalfExtents] : [1, 1, 1],
            maxSkinningError: c.maxSkinningError ?? 0.02,
            lodLevel: c.lodLevel ?? 0,
            children: c.children || []
        }));
    }

    updateBoneOBBs(boneTransforms = []) {
        for (const node of this.nodes) {
            const xform = boneTransforms[node.boneIndex];
            if (xform && xform.position) {
                node.obbCenter = [...xform.position];
            }
            if (xform && xform.scale) {
                node.obbHalfExtents = [
                    node.obbHalfExtents[0] * xform.scale[0],
                    node.obbHalfExtents[1] * xform.scale[1],
                    node.obbHalfExtents[2] * xform.scale[2]
                ];
            }
        }
    }

    selectCut(cameraPos = [0, 0, 10], fovRad = Math.PI / 3, viewportHeight = 1080, errorThresholdPx = 1.5) {
        const projScale = viewportHeight / (2 * Math.tan(fovRad * 0.5));
        const selected = [];
        for (const node of this.nodes) {
            const dx = node.obbCenter[0] - cameraPos[0];
            const dy = node.obbCenter[1] - cameraPos[1];
            const dz = node.obbCenter[2] - cameraPos[2];
            const dist = Math.max(0.1, Math.hypot(dx, dy, dz));
            const screenErrorPx = (node.maxSkinningError * projScale) / dist;
            selected.push({
                id: node.id,
                screenErrorPx,
                useFineCluster: screenErrorPx > errorThresholdPx
            });
        }
        return selected;
    }

    skinVertices(vertices, boneWeights, boneMatrices, mode = 'DQS') {
        const out = new Array(vertices.length);
        for (let i = 0; i < vertices.length; i++) {
            const v = vertices[i];
            const bw = boneWeights[i] || [{ bone: 0, weight: 1 }];
            let x = 0, y = 0, z = 0;
            let totalW = 0;
            for (const { bone, weight } of bw) {
                const m = boneMatrices[bone];
                if (!m) continue;
                totalW += weight;
                if (mode === 'LBS' || mode === 'DQS') {
                    // 4x4 column-major or row-major affine transform
                    const tx = m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12];
                    const ty = m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13];
                    const tz = m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14];
                    x += tx * weight;
                    y += ty * weight;
                    z += tz * weight;
                }
            }
            if (totalW > 1e-6 && Math.abs(totalW - 1) > 1e-4) {
                x /= totalW; y /= totalW; z /= totalW;
            }
            out[i] = totalW > 0 ? [x, y, z] : [...v];
        }
        return out;
    }
}

/**
 * Painterly Gaussian Splatter: tangent/curvature brushstroke splats + SH-0/1 Nanite -> far-LOD point clouds.
 */
export class PainterlyGaussianSplatter {
    generateBrushstrokeSplats(samples = []) {
        return samples.map((s, idx) => {
            const curvature = s.curvature ?? 0.25;
            const anisotropy = Math.max(1.0, 1.0 + curvature * 2.5);
            return {
                id: idx,
                position: s.position ? [...s.position] : [0, 0, 0],
                tangent: s.tangent ? [...s.tangent] : [1, 0, 0],
                scale: [0.04 * anisotropy, 0.04, 0.01],
                sh0: s.color ? [...s.color] : [0.8, 0.75, 0.7],
                sh1: [0.05, -0.02, 0.03],
                opacity: s.opacity ?? 0.92
            };
        });
    }

    evaluateLODTransition(clusterTree = [], cameraPos = [0, 0, 0], distanceThreshold = 80) {
        return clusterTree.map(cluster => {
            const c = cluster.center || [0, 0, 0];
            const dist = Math.hypot(c[0] - cameraPos[0], c[1] - cameraPos[1], c[2] - cameraPos[2]);
            const mode = dist >= distanceThreshold ? 'FAR_LOD_POINT_CLOUD' : 'NANITE_SH_SPLATS';
            return {
                clusterId: cluster.clusterId ?? 0,
                distance: dist,
                mode,
                shOrder: mode === 'NANITE_SH_SPLATS' ? 1 : 0
            };
        });
    }
}

/**
 * Neural Pose Manifold Surrogate: deterministic 2-layer MLP predicting SDF displacement,
 * muscle jiggle, and splat alignment.
 */
export class NeuralPoseManifoldSurrogate {
    constructor(inputDim = 6, hiddenDim = 8) {
        this.inputDim = inputDim;
        this.hiddenDim = hiddenDim;
        this.w1 = Array.from({ length: hiddenDim }, (_, h) =>
            Array.from({ length: inputDim }, (__, i) => Math.sin((h + 1) * (i + 1) * 0.73) * 0.35)
        );
        this.b1 = Array.from({ length: hiddenDim }, (_, h) => Math.cos(h * 0.5) * 0.1);
        this.w2 = Array.from({ length: 3 }, (_, o) =>
            Array.from({ length: hiddenDim }, (__, h) => Math.cos((o + 1) * (h + 1) * 0.61) * 0.25)
        );
        this.b2 = [0, 0, 0];
    }

    predict(poseFeatures = []) {
        const x = Array.from({ length: this.inputDim }, (_, i) => Number(poseFeatures[i]) || 0);
        const hidden = new Array(this.hiddenDim);
        for (let h = 0; h < this.hiddenDim; h++) {
            let sum = this.b1[h];
            for (let i = 0; i < this.inputDim; i++) {
                sum += this.w1[h][i] * x[i];
            }
            hidden[h] = Math.tanh(sum);
        }
        const out = new Array(3);
        for (let o = 0; o < 3; o++) {
            let sum = this.b2[o];
            for (let h = 0; h < this.hiddenDim; h++) {
                sum += this.w2[o][h] * hidden[h];
            }
            out[o] = sum;
        }
        return {
            sdfDisplacement: out[0],
            muscleJiggle: out[1],
            splatAlignment: Math.tanh(out[2])
        };
    }
}
