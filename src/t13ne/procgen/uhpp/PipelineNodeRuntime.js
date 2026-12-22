/**
 * @module UHPP/PipelineNodeRuntime
 * @description Wave 8 & 10: C-ABI Binary Codecs, 7-Node Executable Kernels,
 * Double-Buffered Ring Fences, Triple-Buffered Octree Slot, Shared DAG Slot Pool,
 * WASM Export Binding Hooks, and Zero-Copy Adapters.
 */

import {
    PipelineGraphCompiler,
    packTransformMatrix,
    packEntityPoseHeader,
    packMaterialUniformContract
} from './PipelineGraphCompiler.js';
import {
    solveTwoBoneIK,
    solveFABRIK,
    computeBipedalCounterbalance,
    PBDSoftBodyCluster,
    LorentzVerletFieldSolver,
    ConcurrentAnimationScheduler
} from '../animation/ConcurrentKinematicPhysicsEngine.js';
import {
    SparseVoxelOctree,
    greedyMeshVoxelChunk,
    dualContourSDFGrid
} from '../biosphere/BioVoxelSVOMesher.js';
import { assembleCSGSDFBody } from '../biosphere/CSGSDFBodyAssembler.js';
import {
    packDeformableClusterHeader,
    partitionDeformableMesh,
    SkinAwareBVH,
    PainterlyGaussianSplatter,
    NeuralPoseManifoldSurrogate
} from '../../rendering/DeformableClusterSplatterEngine.js';
import {
    SHADING_MODES,
    createSurfaceShadingMaterial,
    createGBufferRenderTargets,
    computeCascadedShadowSplits,
    computeInternalResolution,
    upscaleFrameBufferCPU
} from '../../rendering/UnifiedRenderPipeline.js';

export {
    packTransformMatrix,
    packEntityPoseHeader,
    packDeformableClusterHeader,
    packMaterialUniformContract as packMaterialUniformStruct
};

export function packSplatAttributeStructAligned({
    position = [0, 0, 0],
    scale = [0.05, 0.05, 0.01],
    rotation = [0, 0, 0, 1],
    sh0 = [1, 1, 1],
    sh1 = 0.0,
    brushAngle = 0.0,
    opacity = 1.0
} = {}) {
    const buf = new ArrayBuffer(64);
    const f32 = new Float32Array(buf);
    f32[0] = position[0] || 0; f32[1] = position[1] || 0; f32[2] = position[2] || 0; f32[3] = opacity;
    f32[4] = scale[0] || 1;    f32[5] = scale[1] || 1;    f32[6] = scale[2] || 1;    f32[7] = brushAngle || 0;
    f32[8] = rotation[0] || 0; f32[9] = rotation[1] || 0; f32[10] = rotation[2] || 0; f32[11] = rotation[3] ?? 1;
    f32[12] = sh0[0] ?? 1;    f32[13] = sh0[1] ?? 1;    f32[14] = sh0[2] ?? 1;     f32[15] = Array.isArray(sh1) ? (sh1[0] ?? 0) : (sh1 || 0);
    return new Uint8Array(buf);
}

export function packSplatAttributeStructCompact({
    position = [0, 0, 0],
    scale = [0.05, 0.05, 0.01],
    sh0 = [1, 1, 1],
    opacity = 1.0
} = {}) {
    const buf = new ArrayBuffer(32);
    const f32 = new Float32Array(buf);
    const scaleScalar = Array.isArray(scale) ? (scale[0] ?? 1.0) : (Number(scale) || 1.0);
    f32[0] = position[0] || 0;
    f32[1] = position[1] || 0;
    f32[2] = position[2] || 0;
    f32[3] = opacity ?? 1.0;
    f32[4] = sh0[0] ?? 1.0;
    f32[5] = sh0[1] ?? 1.0;
    f32[6] = sh0[2] ?? 1.0;
    f32[7] = scaleScalar;
    return new Uint8Array(buf);
}

export class DoubleBufferedRingFence {
    constructor() {
        this.frontIndex = 0;
        this.fences = [0, 0];
    }

    acquireWriteSlot(frameId) {
        const writeIdx = 1 - this.frontIndex;
        this.fences[writeIdx] = frameId;
        return writeIdx;
    }

    swap(frameId) {
        this.frontIndex = 1 - this.frontIndex;
        this.fences[this.frontIndex] = frameId;
        return this.frontIndex;
    }
}

export class TripleBufferedOctreeSlot {
    constructor() {
        this.frontIndex = 0;
        this.slots = [null, null, null];
        this.generations = [0, 0, 0];
    }

    write(frameId, payload) {
        const writeIdx = (this.frontIndex + 1) % 3;
        this.slots[writeIdx] = payload;
        this.generations[writeIdx] = frameId;
        this.frontIndex = writeIdx;
        return payload;
    }

    read() {
        return this.slots[this.frontIndex];
    }
}

export class PipelineSlotPool {
    constructor() {
        this.slots = new Map();
        this.fences = new Map();
        this.octreeSlot = new TripleBufferedOctreeSlot();
        this.swapchain = null;
    }

    set(slotId, payload, frameId = 0) {
        if (slotId === 'SWAPCHAIN') {
            this.swapchain = payload;
            return payload;
        }
        if (slotId === 2) {
            this.octreeSlot.write(frameId, payload);
        }
        if (!this.fences.has(slotId)) {
            this.fences.set(slotId, new DoubleBufferedRingFence());
        }
        const fence = this.fences.get(slotId);
        fence.acquireWriteSlot(frameId);
        this.slots.set(slotId, payload);
        fence.swap(frameId);
        return payload;
    }

    get(slotId) {
        if (slotId === 'SWAPCHAIN') return this.swapchain;
        if (slotId === 2) return this.octreeSlot.read() ?? this.slots.get(2);
        return this.slots.get(slotId);
    }

    has(slotId) {
        return slotId === 'SWAPCHAIN' ? this.swapchain !== null : this.slots.has(slotId);
    }

    summarize() {
        const summary = {};
        for (const [k, v] of this.slots.entries()) {
            summary[k] = {
                type: v?.kind || typeof v,
                byteLength: v?.byteLength ?? v?.splatBuffer64?.byteLength ?? v?.positions?.byteLength ?? 0
            };
        }
        if (this.swapchain) {
            summary.SWAPCHAIN = {
                type: this.swapchain.kind || 'swapchain',
                width: this.swapchain.width,
                height: this.swapchain.height
            };
        }
        return summary;
    }

    clear() {
        this.slots.clear();
        this.fences.clear();
        this.swapchain = null;
    }
}

export const ZERO_COPY_ADAPTERS = Object.freeze({
    ZERO_COPY_PASSTHROUGH: (slotData) => slotData,
    DIRECT_PBD_MESH_BIND: (slotData) => ({ ...slotData, boundMode: 'DIRECT_PBD_MESH_BIND' }),
    SBVH_PREAUTHORED_CLUSTER_STREAM: (slotData) => ({ ...slotData, boundMode: 'SBVH_PREAUTHORED_CLUSTER_STREAM' })
});

function _buildMeshFromPBDNodes(pbdData) {
    const nodes = pbdData?.nodes || [];
    const n = nodes.length;
    if (n === 0) {
        return { kind: 'mesh_vbo', positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0), vertexCount: 0, triangleCount: 0 };
    }
    const positions = new Float32Array(n * 3);
    const normals = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
        const p = nodes[i];
        positions[i * 3] = p[0] || 0;
        positions[i * 3 + 1] = p[1] || 0;
        positions[i * 3 + 2] = p[2] || 0;
        const len = Math.hypot(p[0] || 0, p[1] || 0, p[2] || 0) || 1;
        normals[i * 3] = (p[0] || 0) / len;
        normals[i * 3 + 1] = (p[1] || 1) / len;
        normals[i * 3 + 2] = (p[2] || 0) / len;
    }
    const indices = [];
    for (let i = 1; i < n - 1; i++) {
        indices.push(0, i, i + 1);
    }
    return {
        kind: 'mesh_vbo',
        boundMode: 'DIRECT_PBD_MESH_BIND',
        positions,
        normals,
        indices: new Uint32Array(indices),
        vertexCount: n,
        triangleCount: Math.floor(indices.length / 3)
    };
}

function _synthesizeSampleMesh() {
    const positions = new Float32Array([
        0, 0.5, 0,
        -0.5, -0.5, 0.5,
        0.5, -0.5, 0.5,
        0, -0.5, -0.5
    ]);
    const normals = new Float32Array([
        0, 1, 0,
        -0.5, -0.5, 0.5,
        0.5, -0.5, 0.5,
        0, -0.5, -0.5
    ]);
    const indices = new Uint32Array([0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2]);
    return { positions, normals, indices, vertexCount: 4, triangleCount: 4 };
}

function _rasterizeSyntheticFrame(width, height, albedo = [0.6, 0.7, 0.85], splatCount = 0) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const pixels = new Uint8ClampedArray(w * h * 4);
    const r = Math.max(0, Math.min(255, Math.round((albedo[0] ?? 0.6) * 255)));
    const g = Math.max(0, Math.min(255, Math.round((albedo[1] ?? 0.7) * 255)));
    const b = Math.max(0, Math.min(255, Math.round((albedo[2] ?? 0.85) * 255)));
    for (let i = 0; i < w * h; i++) {
        const idx = i * 4;
        pixels[idx] = r;
        pixels[idx + 1] = g;
        pixels[idx + 2] = b;
        pixels[idx + 3] = 255;
    }
    return { kind: 'render_target', width: w, height: h, pixels, splatCount };
}

export function createNodeKernels() {
    const scheduler = new ConcurrentAnimationScheduler();
    const pbdCache = new Map();
    const lorentzCache = new Map();
    const surrogate = new NeuralPoseManifoldSurrogate();
    const splatter = new PainterlyGaussianSplatter();

    return {
        1: (ctx) => {
            const inputs = ctx.inputs || {};
            const distance = inputs.cameraDistance ?? 10;
            const tier = scheduler.classifyTier(distance);
            const ik = solveTwoBoneIK(
                inputs.ikRoot || [0, 2, 0],
                inputs.ikMid || [0, 1, 0.2],
                inputs.ikEnd || [0, 0, 0],
                inputs.ikTarget || [0, 0.3, 0.5]
            );
            const fabrik = solveFABRIK(
                inputs.chain || [[0, 2, 0], [0, 1.2, 0], [0, 0.5, 0], [0, 0, 0]],
                inputs.ikTarget || [0.3, 0.1, 0.2],
                { terrainHeightFn: inputs.terrainHeightFn || null }
            );
            const balance = computeBipedalCounterbalance({
                comPos: inputs.comPos || [0, 1, 0],
                velocity: inputs.velocity || [0, 0, 0]
            });
            const poseHeader = packEntityPoseHeader({
                entityId: BigInt(inputs.entityId || 1),
                boneCount: 2,
                flags: 1,
                boundingCenter: [0, 1, 0],
                boundingRadius: 1.5
            });
            const boneMatrices = [
                [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ik.midPos[0], ik.midPos[1], ik.midPos[2], 1],
                [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ik.endPos[0], ik.endPos[1], ik.endPos[2], 1]
            ];
            const packedPose = packTransformMatrix(boneMatrices[0]);
            const outSlot = ctx.binding?.out_slot_pose ?? 0;
            const payload = {
                kind: 'pose_ssbo',
                tier,
                ik,
                fabrik,
                balance,
                poseHeader,
                boneMatrices,
                byteLength: poseHeader.byteLength + boneMatrices.length * 64
            };
            ctx.slotPool?.set(outSlot, payload, ctx.frame);
            return { node: 1, name: 'kinematic_pose_solver', status: 'ok', tier, poseCount: boneMatrices.length, outSlot, byteLength: packedPose.byteLength };
        },

        2: (ctx) => {
            const binding = ctx.binding || {};
            const inputs = ctx.inputs || {};
            const dt = ctx.deltaTime ?? 0.016;
            const key = binding.secondary_simulation || (binding.field_advection_mode ? 'lorentz' : 'pbd');
            let payload;
            if (binding.field_advection_mode) {
                if (!lorentzCache.has(key)) lorentzCache.set(key, new LorentzVerletFieldSolver(8, 0.2));
                const solver = lorentzCache.get(key);
                const stepRes = solver.step(dt, (ctx.frame || 0) * dt, {
                    charge: inputs.charge ?? 1.5,
                    bField: inputs.bField || [0, 1, 0],
                    thrusterConfig: { frequency: 4, dutyCycle: 0.5, thrust: 2.5 }
                });
                payload = { kind: 'field_advection', nodes: stepRes.nodes, pulseThrust: stepRes.pulseThrust };
            } else {
                const count = binding.secondary_simulation === 'CLOTH_FOLIAGE_ONLY' ? 8 : 12;
                if (!pbdCache.has(key)) pbdCache.set(key, new PBDSoftBodyCluster(count));
                const pbd = pbdCache.get(key);
                const stepRes = pbd.step(dt);
                const posePred = surrogate.predict([0.1, -0.1, 0.2, 0.0, 0.3, 0.1]);
                payload = { kind: 'pbd_deform', nodes: stepRes.nodes, volumeRatio: stepRes.volumeRatio, posePred };
            }
            const outSlot = binding.out_slot_field ?? binding.out_slot_deform ?? 1;
            ctx.slotPool?.set(outSlot, payload, ctx.frame);
            return { node: 2, name: 'pbd_soft_body_deform', status: 'ok', adapted: ctx.adapter || 'NONE', outSlot, nodeCount: payload.nodes.length };
        },

        3: (ctx) => {
            const binding = ctx.binding || {};
            const inputs = ctx.inputs || {};
            const svo = new SparseVoxelOctree({ voxelScale: inputs.voxelScale ?? 0.08, maxDepth: inputs.svoDepth ?? 3 });
            const body = assembleCSGSDFBody(inputs.csgSpec || { clade: inputs.clade || 'mollusc' });
            const sdfFn = inputs.sdfFn || body.evaluateSDF;
            const evalRes = svo.evaluateSDF(sdfFn, [-0.3, -0.3, -0.3]);
            const dirtyChunks = svo.getDirtyChunks();
            const outSlot = binding.out_slot_svo ?? 2;
            const payload = {
                kind: 'svo_sdf',
                svo,
                dirtyChunks,
                occupiedVoxels: evalRes.occupiedVoxels,
                dims: { x: svo.resolution, y: svo.resolution, z: svo.resolution },
                voxelScale: svo.voxelScale
            };
            ctx.slotPool?.set(outSlot, payload, ctx.frame);
            return { node: 3, name: 'svo_sdf_field_advection', status: 'ok', frame: ctx.frame, occupiedVoxels: evalRes.occupiedVoxels, outSlot };
        },

        4: (ctx) => {
            const binding = ctx.binding || {};
            const inputs = ctx.inputs || {};
            const inSlot = binding.in_slot_svo ?? 2;
            let svoPayload = ctx.slotPool?.get(inSlot);
            if (!svoPayload) {
                const svo = new SparseVoxelOctree({ voxelScale: 0.1, maxDepth: 3 });
                svo.evaluateSDF((x, y, z) => Math.hypot(x, y, z) - 0.35, [-0.4, -0.4, -0.4]);
                svoPayload = { svo, dims: { x: svo.resolution, y: svo.resolution, z: svo.resolution }, voxelScale: svo.voxelScale };
            }
            const svo = svoPayload.svo;
            let meshData;
            if (binding.coarse_lod_only) {
                const mip = svo.downsampleMip(1);
                meshData = greedyMeshVoxelChunk(mip.data, mip.dims, { voxelScale: mip.voxelScale });
            } else if (inputs.surfaceMethod === 'DUAL_CONTOURING') {
                meshData = dualContourSDFGrid(svo.sdf, svoPayload.dims, { voxelScale: svoPayload.voxelScale, isoLevel: 0 });
            } else {
                meshData = greedyMeshVoxelChunk(svo.data, svoPayload.dims, { voxelScale: svoPayload.voxelScale });
            }
            svo.clearDirty?.();
            const outSlot = binding.out_slot_mesh_vbo ?? 3;
            const payload = {
                kind: 'mesh_vbo',
                positions: meshData.positions,
                normals: meshData.normals,
                indices: meshData.indices,
                vertexCount: meshData.vertexCount,
                triangleCount: Math.floor((meshData.indices?.length || 0) / 3)
            };
            ctx.slotPool?.set(outSlot, payload, ctx.frame);
            return { node: 4, name: 'sbvh_cluster_cull_skin', status: 'ok', clusters: ctx.buffers.size, vertexCount: payload.vertexCount, outSlot };
        },

        5: (ctx) => {
            const binding = ctx.binding || {};
            const inSlot = binding.in_slot_mesh_vbo ?? (Array.isArray(binding.in_slots) ? binding.in_slots[binding.in_slots.length - 1] : 3);
            const upstream = ctx.slotPool?.get(inSlot);
            let samples = [];
            if (upstream?.nodes) {
                samples = upstream.nodes.map(p => ({ position: p, curvature: 0.4, color: [0.35, 0.75, 0.95] }));
            } else if (upstream?.positions && upstream.positions.length >= 3) {
                const step = Math.max(1, Math.floor((upstream.positions.length / 3) / 32));
                for (let i = 0; i < upstream.positions.length / 3; i += step) {
                    samples.push({
                        position: [upstream.positions[i * 3], upstream.positions[i * 3 + 1], upstream.positions[i * 3 + 2]],
                        curvature: 0.3,
                        color: [0.85, 0.72, 0.55]
                    });
                }
            } else {
                samples = [{ position: [0, 0, 0], curvature: 0.25, color: [0.8, 0.75, 0.7] }];
            }
            const splats = splatter.generateBrushstrokeSplats(samples);
            const buf64 = new Uint8Array(splats.length * 64);
            const buf32 = new Uint8Array(splats.length * 32);
            for (let i = 0; i < splats.length; i++) {
                buf64.set(packSplatAttributeStructAligned(splats[i]), i * 64);
                buf32.set(packSplatAttributeStructCompact(splats[i]), i * 32);
            }
            const outSlot = binding.out_slot_splat_buffer ?? 4;
            ctx.slotPool?.set(outSlot, {
                kind: 'splat_buffer',
                mode: binding.splat_mode || 'PAINTERLY_BRUSHSTROKE',
                splats,
                splatBuffer64: buf64,
                splatBuffer32: buf32,
                count: splats.length
            }, ctx.frame);
            return { node: 5, name: 'painterly_gaussian_splat', status: 'ok', splatsReady: true, splatCount: splats.length, outSlot };
        },

        6: (ctx) => {
            const binding = ctx.binding || {};
            const inputs = ctx.inputs || {};
            const shadingMode = binding.shading_mode || ctx.shadingMode || SHADING_MODES.DEFERRED_GBUFFER;
            const materialBuffer = inputs.materialBuffer || packMaterialUniformContract(inputs.materialParams || {});
            const material = createSurfaceShadingMaterial(shadingMode, materialBuffer);
            const displayW = inputs.displayWidth || 1280;
            const displayH = inputs.displayHeight || 720;
            const scale = ctx.resolutionScale ?? 1.0;
            const internalW = Math.max(1, Math.round(displayW * scale));
            const internalH = Math.max(1, Math.round(displayH * scale));
            const isDeferred = shadingMode === SHADING_MODES.DEFERRED_GBUFFER || shadingMode === SHADING_MODES.DEFERRED_PBR_CASCADE_SHADOWS;
            const gbuffer = isDeferred ? createGBufferRenderTargets(internalW, internalH) : null;
            const cascades = shadingMode === SHADING_MODES.DEFERRED_PBR_CASCADE_SHADOWS ? computeCascadedShadowSplits(0.1, 1000, 3, 0.65) : null;
            const splatData = ctx.slotPool?.get(4);
            const rt = _rasterizeSyntheticFrame(internalW, internalH, inputs.materialParams?.albedo || [0.6, 0.7, 0.85], splatData?.count || 0);
            rt.material = material;
            rt.gbuffer = gbuffer;
            rt.cascades = cascades;
            rt.shadingMode = material.userData.shadingMode;

            const outSlot = binding.out_slot_lowres_rt ?? binding.out_target ?? 'SWAPCHAIN';
            ctx.slotPool?.set(outSlot, rt, ctx.frame);
            return { node: 6, name: 'surface_shading_gbuffer', status: 'ok', mode: rt.shadingMode, width: internalW, height: internalH, outSlot };
        },

        7: (ctx) => {
            const binding = ctx.binding || {};
            const inputs = ctx.inputs || {};
            const inSlot = binding.in_slot_lowres_rt ?? 5;
            const lowres = ctx.slotPool?.get(inSlot) || _rasterizeSyntheticFrame(64, 36);
            const dstW = inputs.displayWidth || 1280;
            const dstH = inputs.displayHeight || 720;
            const upscaled = upscaleFrameBufferCPU(lowres.pixels, lowres.width, lowres.height, dstW, dstH);
            const outTarget = binding.out_target || 'SWAPCHAIN';
            ctx.slotPool?.set(outTarget, {
                kind: 'swapchain_upscaled',
                width: dstW,
                height: dstH,
                srcWidth: lowres.width,
                srcHeight: lowres.height,
                pixels: upscaled
            }, ctx.frame);
            return { node: 7, name: 'neural_upscaler_composite', status: 'ok', scale: ctx.resolutionScale ?? 1.0, dstWidth: dstW, dstHeight: dstH };
        }
    };
}

export function t13_node_initialize(nodeId, config = {}) {
    return {
        nodeId,
        initialized: true,
        config,
        buffers: new Map(),
        ringFence: new DoubleBufferedRingFence(),
        wasmExports: null
    };
}

export function t13_node_shutdown(nodeState) {
    if (!nodeState) return false;
    nodeState.initialized = false;
    nodeState.buffers.clear();
    return true;
}

export function t13_node_register_buffer(nodeState, slotId, buffer) {
    if (!nodeState || !nodeState.initialized) {
        throw new Error('Cannot register buffer on uninitialized node.');
    }
    nodeState.buffers.set(slotId, buffer);
    return slotId;
}

export function bindWasmExports(nodeState, wasmExports) {
    nodeState.wasmExports = wasmExports;
    return nodeState;
}

export function t13_node_dispatch_step(nodeState, frame = 0, options = {}) {
    if (!nodeState || !nodeState.initialized) {
        throw new Error('Cannot dispatch uninitialized node.');
    }
    const kernels = options.kernels || createNodeKernels();
    const kernel = kernels[nodeState.nodeId];
    if (!kernel) {
        throw new Error(`No kernel registered for node ${nodeState.nodeId}`);
    }
    const writeSlot = nodeState.ringFence.acquireWriteSlot(frame);
    const adapterFn = options.adapter ? ZERO_COPY_ADAPTERS[options.adapter] : null;
    const result = kernel({
        frame,
        buffers: nodeState.buffers,
        slotPool: options.slotPool || null,
        binding: options.binding || null,
        inputs: options.inputs || null,
        deltaTime: options.deltaTime ?? 0.016,
        adapter: options.adapter,
        shadingMode: options.shadingMode,
        resolutionScale: options.resolutionScale
    });
    if (adapterFn) adapterFn(result);
    const frontSlot = nodeState.ringFence.swap(frame);
    return { ...result, writeSlot, frontSlot };
}

export function t13_compiler_create() {
    return {
        compiler: new PipelineGraphCompiler(),
        destroyed: false
    };
}

export function t13_compiler_destroy(handle) {
    if (!handle) return false;
    handle.destroyed = true;
    return true;
}

function _findBindingForNode(nodeBindings = {}, nodeId) {
    const prefix = `node_${nodeId}_`;
    for (const [k, v] of Object.entries(nodeBindings)) {
        if (k.startsWith(prefix)) return v;
    }
    return null;
}

export function t13_compiler_instantiate_manifest(handle, manifest, presetKey, runtimeCaps = {}) {
    if (!handle || handle.destroyed) {
        throw new Error('Compiler handle is destroyed or invalid.');
    }
    const plan = handle.compiler.compileExecutionPlan(manifest, presetKey, runtimeCaps);
    const nodes = new Map();
    const slotPool = new PipelineSlotPool();
    const kernels = createNodeKernels();
    for (const nodeId of plan.topologicalOrder) {
        nodes.set(nodeId, t13_node_initialize(nodeId, { presetKey }));
    }
    return {
        plan,
        nodes,
        slotPool,
        dispatchFrame(frame = 0, frameInputs = {}) {
            const outputs = [];
            const bindings = plan.resolvedPreset?.node_bindings || {};

            // Materialize disabled-node zero-copy adapters (e.g. DIRECT_PBD_MESH_BIND, SBVH_PREAUTHORED_CLUSTER_STREAM)
            const runAdaptersBeforeNode = (targetNodeId) => {
                if (targetNodeId === 6) {
                    const b4 = _findBindingForNode(bindings, 4);
                    if (b4 && !b4.enabled) {
                        if (b4.adapter === 'DIRECT_PBD_MESH_BIND' && slotPool.has(1)) {
                            slotPool.set(3, _buildMeshFromPBDNodes(slotPool.get(1)), frame);
                        } else if (b4.adapter === 'SBVH_PREAUTHORED_CLUSTER_STREAM') {
                            const sample = _synthesizeSampleMesh();
                            const tris = [[0, 1, 2], [0, 2, 3], [0, 3, 1], [1, 3, 2]];
                            const clusters = partitionDeformableMesh(tris, [0, 0, 1, 1], { minTris: 1, maxTris: 256 });
                            const sbvh = new SkinAwareBVH(clusters);
                            sbvh.updateBoneOBBs([{ position: [0, 0, 0], scale: [1, 1, 1] }, { position: [0, 1, 0], scale: [1, 1, 1] }]);
                            const cut = sbvh.selectCut([0, 0, 5], Math.PI / 3, frameInputs.displayHeight || 1080, 1.5);
                            slotPool.set(3, { kind: 'mesh_vbo', boundMode: 'SBVH_PREAUTHORED_CLUSTER_STREAM', ...sample, clusters, cut }, frame);
                        }
                    }
                }
            };

            for (const nodeId of plan.topologicalOrder) {
                runAdaptersBeforeNode(nodeId);
                const binding = _findBindingForNode(bindings, nodeId);
                outputs.push(t13_node_dispatch_step(nodes.get(nodeId), frame, {
                    kernels,
                    slotPool,
                    binding,
                    inputs: frameInputs,
                    deltaTime: frameInputs.deltaTime ?? 0.016,
                    resolutionScale: plan.effectiveResolutionScale
                }));
            }
            return outputs;
        },
        destroy() {
            for (const n of nodes.values()) t13_node_shutdown(n);
            nodes.clear();
            slotPool.clear();
        }
    };
}
