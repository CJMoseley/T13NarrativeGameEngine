import * as THREE from 'three';
import {
    PipelineGraphCompiler,
    EXTENDED_PIPELINE_MANIFEST,
    packMaterialUniformContract
} from '../procgen/uhpp/PipelineGraphCompiler.js';
import {
    t13_compiler_create,
    t13_compiler_destroy,
    t13_compiler_instantiate_manifest
} from '../procgen/uhpp/PipelineNodeRuntime.js';
import { GaussianSplatRenderer, SPLAT_RENDER_MODES } from './GaussianSplatRenderer.js';
import {
    SHADING_MODES,
    computeInternalResolution
} from './UnifiedRenderPipeline.js';
import { WebGPURenderBackend } from './WebGPURenderBackend.js';
import { RenderEngineSettingsManager } from './RenderEngineSettings.js';

const SHORTHAND_PRESET_MAP = Object.freeze({
    PAINTERLY_540P: 'preset_hybrid_brushstroke',
    PBR_DEFERRED_720P: 'preset_standard_pbr_skeletal',
    VOLUMETRIC_NANITE_720P: 'preset_volumetric_point_cloud'
});

function _findBindingKey(nodeBindings, nodeId) {
    const prefix = `node_${nodeId}_`;
    return Object.keys(nodeBindings).find(k => k.startsWith(prefix)) || `node_${nodeId}`;
}

/**
 * @module Rendering/NodeBasedRenderEngine
 * @description Wave 10: End-to-end 7-Node Modular Render Engine orchestrating
 * PipelineGraphCompiler, ring-buffered DAG slot execution, Three.js mesh/splat
 * scene synchronization, and dynamic runtime node toggling/rewiring.
 */
export class NodeBasedRenderEngine {
    constructor(options = {}) {
        this.scene = options.scene || null;
        this.camera = options.camera || null;
        this.renderer = options.renderer || null;
        this.manifest = options.manifest || EXTENDED_PIPELINE_MANIFEST;
        this.displayWidth = options.displayWidth || 1920;
        this.displayHeight = options.displayHeight || 1080;
        this.runtimeCaps = options.runtimeCaps || {};

        this.compilerHandle = t13_compiler_create();
        this.compiler = new PipelineGraphCompiler();
        this.rootGroup = new THREE.Group();
        this.rootGroup.name = 'node-based-render-engine-root';
        if (this.scene && typeof this.scene.add === 'function') {
            this.scene.add(this.rootGroup);
        }

        this.splatRenderer = new GaussianSplatRenderer();
        this.surfaceMesh = null;
        this.materialBuffer = packMaterialUniformContract(options.materialParams || {});
        this.backend = options.backend || new WebGPURenderBackend({ width: this.displayWidth, height: this.displayHeight });
        this.settingsManager = new RenderEngineSettingsManager(options.renderSettings || {});
        this.frameIndex = 0;
        this.instance = null;
        this.activePresetKey = null;
        this.activePresetDef = null;

        this.loadPreset(options.presetKey || 'preset_hybrid_brushstroke', this.runtimeCaps);
    }

    _resolvePresetKey(presetKey) {
        const mapped = SHORTHAND_PRESET_MAP[presetKey] || presetKey;
        if (mapped === 'preset_isometric_strategy' && !this.manifest.presets[mapped]) {
            return 'isometric_strategy';
        }
        return mapped;
    }

    loadPreset(presetKey, runtimeCaps = this.runtimeCaps) {
        const resolvedKey = this._resolvePresetKey(presetKey);
        const presetDef = this.manifest.presets[resolvedKey];
        if (!presetDef) {
            throw new Error(`Unknown render pipeline preset '${presetKey}'.`);
        }
        this.runtimeCaps = runtimeCaps;
        this.activePresetKey = resolvedKey;
        this.activePresetDef = structuredClone(presetDef);
        this._instantiateActivePreset();
        return this.getDiagnostics();
    }

    compileCustomGraph(customPreset, runtimeCaps = this.runtimeCaps) {
        this.runtimeCaps = runtimeCaps;
        const customManifest = { presets: { custom_graph: structuredClone(customPreset) } };
        if (this.instance) this.instance.destroy();
        this.instance = t13_compiler_instantiate_manifest(this.compilerHandle, customManifest, 'custom_graph', runtimeCaps);
        this.activePresetKey = 'custom_graph';
        this.activePresetDef = structuredClone(customPreset);
        return this.getDiagnostics();
    }

    _instantiateActivePreset() {
        if (this.instance) this.instance.destroy();
        const customManifest = { presets: { [this.activePresetKey]: this.activePresetDef } };
        this.instance = t13_compiler_instantiate_manifest(this.compilerHandle, customManifest, this.activePresetKey, this.runtimeCaps);
    }

    setNodeEnabled(nodeId, enabled, adapterOverride = null) {
        const id = Number(nodeId);
        const bindings = this.activePresetDef.node_bindings;
        const key = _findBindingKey(bindings, id);
        if (!bindings[key]) {
            bindings[key] = { enabled: Boolean(enabled) };
        } else {
            bindings[key].enabled = Boolean(enabled);
        }

        const activeSet = new Set(this.activePresetDef.active_nodes);
        if (enabled) activeSet.add(id);
        else activeSet.delete(id);
        this.activePresetDef.active_nodes = Array.from(activeSet).sort((a, b) => a - b);

        // Automatic zero-copy adapter & Node 6/7 resolution rebinding
        if (!enabled) {
            if (id === 4 && activeSet.has(2) && !activeSet.has(3)) {
                bindings[key].adapter = adapterOverride || 'DIRECT_PBD_MESH_BIND';
            } else {
                bindings[key].adapter = adapterOverride || 'ZERO_COPY_PASSTHROUGH';
            }
        } else {
            delete bindings[key].adapter;
        }

        const node6Key = _findBindingKey(bindings, 6);
        if (id === 7 && bindings[node6Key]) {
            if (!enabled) {
                delete bindings[node6Key].out_slot_lowres_rt;
                bindings[node6Key].out_target = 'SWAPCHAIN';
                this.activePresetDef.internal_resolution_scale = 1.0;
            } else {
                bindings[node6Key].out_slot_lowres_rt = 5;
                delete bindings[node6Key].out_target;
                this.activePresetDef.internal_resolution_scale = 0.6;
            }
        }

        this._instantiateActivePreset();
        return this.getDiagnostics();
    }

    rewireNode(nodeKeyOrId, bindingPatch = {}) {
        const snapshot = structuredClone(this.activePresetDef);
        try {
            const bindings = this.activePresetDef.node_bindings;
            const key = typeof nodeKeyOrId === 'number'
                ? _findBindingKey(bindings, nodeKeyOrId)
                : nodeKeyOrId;
            bindings[key] = { ...(bindings[key] || { enabled: true }), ...bindingPatch };
            this._instantiateActivePreset();
            return this.getDiagnostics();
        } catch (err) {
            this.activePresetDef = snapshot;
            this._instantiateActivePreset();
            throw err;
        }
    }

    applyRenderSettings(patch = {}) {
        if (patch.author) this.settingsManager.updateAuthorSettings(patch.author);
        if (patch.client) this.settingsManager.updateClientSettings(patch.client);
        return this.settingsManager.getSettings();
    }

    resolveActiveUpscaler() {
        return this.settingsManager.resolveEffectiveUpscaler(this.backend?.getDiagnostics?.() || {});
    }

    async initBackend(options = {}) {
        return await this.backend.initialize({
            width: this.displayWidth,
            height: this.displayHeight,
            ...options
        });
    }

    setMaterialUniforms(structOr128BBuffer) {
        if (structOr128BBuffer instanceof ArrayBuffer || ArrayBuffer.isView(structOr128BBuffer)) {
            this.materialBuffer = structOr128BBuffer;
        } else {
            this.materialBuffer = packMaterialUniformContract(structOr128BBuffer);
        }
    }

    executeFrame(inputs = {}, deltaTime = 0.016) {
        const frame = this.frameIndex++;
        const displayW = inputs.displayWidth || this.displayWidth;
        const displayH = inputs.displayHeight || this.displayHeight;

        const nodeOutputs = this.instance.dispatchFrame(frame, {
            ...inputs,
            deltaTime,
            displayWidth: displayW,
            displayHeight: displayH,
            materialBuffer: inputs.materialBuffer || this.materialBuffer
        });

        const slotPool = this.instance.slotPool;
        const meshSlot = slotPool.get(3);
        const splatSlot = slotPool.get(4);
        const swapchainFrame = slotPool.get('SWAPCHAIN');

        // Sync Three.js rootGroup
        this.rootGroup.clear();
        if (meshSlot && meshSlot.positions && meshSlot.positions.length > 0) {
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(meshSlot.positions, 3));
            if (meshSlot.normals && meshSlot.normals.length === meshSlot.positions.length) {
                geo.setAttribute('normal', new THREE.BufferAttribute(meshSlot.normals, 3));
            }
            if (meshSlot.indices && meshSlot.indices.length > 0) {
                geo.setIndex(new THREE.BufferAttribute(meshSlot.indices, 1));
            }
            const rt6 = slotPool.get(5) || swapchainFrame;
            const mat = rt6?.material || new THREE.MeshStandardMaterial({ color: 0x88aacc });
            if (this.surfaceMesh) this.surfaceMesh.geometry.dispose();
            this.surfaceMesh = new THREE.Mesh(geo, mat);
            this.surfaceMesh.name = 'node-graph-surface-mesh';
            this.rootGroup.add(this.surfaceMesh);
        }

        if (splatSlot && splatSlot.splatBuffer64 && splatSlot.count > 0) {
            const mode = SPLAT_RENDER_MODES[splatSlot.mode] || SPLAT_RENDER_MODES.PAINTERLY_BRUSHSTROKE;
            this.splatRenderer.loadSplats(splatSlot.splatBuffer64, { mode, strideBytes: 64 });
            if (this.camera) {
                this.splatRenderer.sortSplatsForCamera(this.camera);
                this.splatRenderer.updateClusterLOD(this.camera);
            }
            this.rootGroup.add(this.splatRenderer.group);
        }

        const plan = this.instance.plan;
        const gpuDispatches = [];
        if (this.backend?.isWebGPUActive()) {
            if (slotPool.get(0)?.poseHeader) this.backend.writeSlotBuffer(0, slotPool.get(0).poseHeader);
            if (splatSlot?.splatBuffer64) this.backend.writeSlotBuffer(4, splatSlot.splatBuffer64);
            this.backend.writeSlotBuffer(5, this.materialBuffer);
            const active = new Set(plan.activeNodes);
            if (active.has(2)) gpuDispatches.push(this.backend.dispatchComputeKernel('kinematics_pbd_field', [1, 1, 1]));
            if (active.has(4)) gpuDispatches.push(this.backend.dispatchComputeKernel('sbvh_cull', [1, 1, 1]));
            if (active.has(5)) gpuDispatches.push(this.backend.dispatchComputeKernel('splat_radix_sort', [1, 1, 1]));
            if (active.has(7)) gpuDispatches.push(this.backend.dispatchComputeKernel(this.resolveActiveUpscaler().wgslKernel || 'neural_upscale_ink', [Math.ceil(displayW / 8), Math.ceil(displayH / 8), 1]));
            gpuDispatches.push(this.backend.dispatchComputeKernel('post_voxel_blur_vignette_grade', [Math.ceil(displayW / 8), Math.ceil(displayH / 8), 1]));
        }

        const effectiveUpscaler = this.resolveActiveUpscaler();

        const internalRes = computeInternalResolution(
            displayW,
            displayH,
            plan.effectiveResolutionScale <= 0.6 ? 'PAINTERLY_540P' : 'PBR_DEFERRED_720P'
        );

        return {
            frameIndex: frame,
            presetKey: this.activePresetKey,
            topologicalOrder: plan.topologicalOrder,
            effectiveResolutionScale: plan.effectiveResolutionScale,
            internalResolution: {
                width: Math.round(displayW * plan.effectiveResolutionScale),
                height: Math.round(displayH * plan.effectiveResolutionScale),
                presetMatch: internalRes
            },
            displayResolution: { width: displayW, height: displayH },
            nodeOutputs,
            slotSummary: slotPool.summarize(),
            swapchainFrame,
            rootGroup: this.rootGroup,
            backendTier: this.backend?.tier?.id || 'WEBGL2_FORWARD_LITE',
            upscalerProfile: effectiveUpscaler.profileId,
            effectiveUpscaler,
            gpuDispatches,
            warnings: plan.warnings
        };
    }

    getDiagnostics() {
        const plan = this.instance?.plan;
        return {
            presetKey: this.activePresetKey,
            activeNodes: plan ? [...plan.activeNodes] : [],
            topologicalOrder: plan ? [...plan.topologicalOrder] : [],
            effectiveResolutionScale: plan?.effectiveResolutionScale ?? 1.0,
            warnings: plan?.warnings ? [...plan.warnings] : [],
            binaryConfigBytes: plan?.binaryConfig?.byteLength ?? 512,
            slotLinks: plan?.slotLinks ? [...plan.slotLinks] : [],
            backendTier: this.backend?.tier?.id || 'WEBGL2_FORWARD_LITE',
            backendDiagnostics: this.backend?.getDiagnostics?.() || null
        };
    }

    dispose() {
        if (this.instance) this.instance.destroy();
        if (this.compilerHandle) t13_compiler_destroy(this.compilerHandle);
        if (this.surfaceMesh) this.surfaceMesh.geometry.dispose();
        this.splatRenderer.dispose();
        this.rootGroup.clear();
    }
}

export default NodeBasedRenderEngine;
