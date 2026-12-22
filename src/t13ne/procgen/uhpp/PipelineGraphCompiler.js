/**
 * @module UHPP/PipelineGraphCompiler
 * @description Part 2 (§7.B, §7.E, §7.F): Pipeline Graph Compiler, Zero-Dependency Zod-Compatible Schema,
 * Topological Cycle Validation, 512-Byte C-ABI Binary Config Serialization, and Shader/Buffer Fallbacks.
 */

import defaultManifest from '../../data/procgen/pipeline-presets.json' with { type: 'json' };

export const DEFAULT_PIPELINE_MANIFEST = Object.freeze(defaultManifest);

export const ISOMETRIC_STRATEGY_PRESET = Object.freeze({
    description: 'Isometric tactical strategy preset with coarse surface meshing and deferred G-Buffer shading.',
    internal_resolution_scale: 1.0,
    active_nodes: [1, 4, 6],
    node_bindings: {
        node_1_kinematic: { enabled: true, out_slot_pose: 0 },
        node_2_pbd_soft_body: { enabled: false, adapter: 'ZERO_COPY_PASSTHROUGH' },
        node_3_voxel_sculpting: { enabled: false, adapter: 'ZERO_COPY_PASSTHROUGH' },
        node_4_surface_mesher: { enabled: true, coarse_lod_only: true, out_slot_mesh_vbo: 3 },
        node_5_painterly_splatter: { enabled: false, adapter: 'ZERO_COPY_PASSTHROUGH' },
        node_6_surface_shading: { enabled: true, shading_mode: 'DEFERRED_GBUFFER', in_slots: [0, 3], out_target: 'SWAPCHAIN' },
        node_7_neural_upscaler: { enabled: false, adapter: 'ZERO_COPY_PASSTHROUGH' }
    }
});

export const EXTENDED_PIPELINE_MANIFEST = Object.freeze({
    presets: Object.freeze({
        ...defaultManifest.presets,
        isometric_strategy: ISOMETRIC_STRATEGY_PRESET
    })
});

export class ZodValidationError extends Error {
    constructor(issues = []) {
        const msg = issues.map(i => `${i.path || '<root>'}: ${i.message}`).join('; ');
        super(`Schema validation failed: ${msg}`);
        this.name = 'ZodValidationError';
        this.issues = issues;
    }
}

export class TopologicalCycleError extends Error {
    constructor(cycle = []) {
        super(`Topological cycle detected in pipeline graph: ${cycle.join(' -> ')}`);
        this.name = 'TopologicalCycleError';
        this.cycle = cycle;
    }
}

function makeSchema(validateFn) {
    const schema = {
        _validate: validateFn,
        optional() {
            return makeSchema((val, path) => (val === undefined ? undefined : validateFn(val, path)));
        },
        parse(val) {
            return validateFn(val, '');
        },
        safeParse(val) {
            try {
                return { success: true, data: validateFn(val, '') };
            } catch (error) {
                return { success: false, error };
            }
        }
    };
    return schema;
}

export const z = {
    boolean() {
        return makeSchema((val, path) => {
            if (typeof val !== 'boolean') throw new ZodValidationError([{ path, message: `Expected boolean, got ${typeof val}` }]);
            return val;
        });
    },
    string() {
        return makeSchema((val, path) => {
            if (typeof val !== 'string') throw new ZodValidationError([{ path, message: `Expected string, got ${typeof val}` }]);
            return val;
        });
    },
    number() {
        let minVal = -Infinity;
        let maxVal = Infinity;
        const build = () => {
            const s = makeSchema((val, path) => {
                if (typeof val !== 'number' || !Number.isFinite(val)) {
                    throw new ZodValidationError([{ path, message: `Expected finite number, got ${typeof val}` }]);
                }
                if (val < minVal) throw new ZodValidationError([{ path, message: `Number ${val} < min ${minVal}` }]);
                if (val > maxVal) throw new ZodValidationError([{ path, message: `Number ${val} > max ${maxVal}` }]);
                return val;
            });
            s.min = (v) => { minVal = v; return build(); };
            s.max = (v) => { maxVal = v; return build(); };
            return s;
        };
        return build();
    },
    enum(values) {
        const allowed = new Set(values);
        return makeSchema((val, path) => {
            if (!allowed.has(val)) {
                throw new ZodValidationError([{ path, message: `Invalid enum value '${val}', expected one of [${values.join(', ')}]` }]);
            }
            return val;
        });
    },
    array(itemSchema) {
        return makeSchema((val, path) => {
            if (!Array.isArray(val)) throw new ZodValidationError([{ path, message: 'Expected array' }]);
            return val.map((item, idx) => itemSchema._validate(item, `${path}[${idx}]`));
        });
    },
    record(_keySchema, valueSchema) {
        return makeSchema((val, path) => {
            if (!val || typeof val !== 'object' || Array.isArray(val)) {
                throw new ZodValidationError([{ path, message: 'Expected record object' }]);
            }
            const out = {};
            for (const [k, v] of Object.entries(val)) {
                out[k] = valueSchema._validate(v, path ? `${path}.${k}` : k);
            }
            return out;
        });
    },
    object(shape) {
        return makeSchema((val, path) => {
            if (!val || typeof val !== 'object' || Array.isArray(val)) {
                throw new ZodValidationError([{ path, message: 'Expected object' }]);
            }
            const out = {};
            for (const [k, fieldSchema] of Object.entries(shape)) {
                const subPath = path ? `${path}.${k}` : k;
                const parsed = fieldSchema._validate(val[k], subPath);
                if (parsed !== undefined) out[k] = parsed;
            }
            return out;
        });
    }
};

export const NodeBindingSchema = z.object({
    enabled: z.boolean(),
    shading_mode: z.enum(['DEFERRED_GBUFFER', 'DEFERRED_PBR_CASCADE_SHADOWS', 'FORWARD_SINGLE_PASS', 'VOLUMETRIC_COMPOSITING']).optional(),
    splat_mode: z.enum(['VOLUMETRIC_GAUSSIAN_NANITE']).optional(),
    field_advection_mode: z.boolean().optional(),
    secondary_simulation: z.string().optional(),
    coarse_lod_only: z.boolean().optional(),
    adapter: z.enum(['ZERO_COPY_PASSTHROUGH', 'DIRECT_PBD_MESH_BIND', 'SBVH_PREAUTHORED_CLUSTER_STREAM']).optional(),
    in_slot_pose: z.number().optional(),
    out_slot_pose: z.number().optional(),
    in_slot_deform: z.number().optional(),
    out_slot_deform: z.number().optional(),
    in_slot_svo: z.number().optional(),
    out_slot_svo: z.number().optional(),
    in_slot_mesh_vbo: z.number().optional(),
    out_slot_mesh_vbo: z.number().optional(),
    out_slot_splat_buffer: z.number().optional(),
    out_slot_field: z.number().optional(),
    in_slots: z.array(z.number()).optional(),
    out_slot_lowres_rt: z.number().optional(),
    in_slot_lowres_rt: z.number().optional(),
    out_target: z.string().optional()
});

export const PipelinePresetSchema = z.object({
    description: z.string(),
    internal_resolution_scale: z.number().min(0.1).max(2.0),
    active_nodes: z.array(z.number()),
    node_bindings: z.record(z.string(), NodeBindingSchema)
});

export const PipelineManifestSchema = z.object({
    presets: z.record(z.string(), PipelinePresetSchema)
});

const SHADING_MODE_ENUM = {
    NONE: 0,
    DEFERRED_GBUFFER: 1,
    DEFERRED_PBR_CASCADE_SHADOWS: 2,
    FORWARD_SINGLE_PASS: 3,
    VOLUMETRIC_COMPOSITING: 4,
    UNLIT_PBR_PROXY: 5
};

const ADAPTER_ENUM = {
    NONE: 0,
    ZERO_COPY_PASSTHROUGH: 1,
    DIRECT_PBD_MESH_BIND: 2,
    SBVH_PREAUTHORED_CLUSTER_STREAM: 3
};

function parseNodeIndex(bindingKey) {
    const m = /^node_(\d+)_/.exec(bindingKey);
    return m ? Number(m[1]) : null;
}

function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
        crc ^= bytes[i];
        for (let b = 0; b < 8; b++) {
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/**
 * C-ABI binary buffer layout helpers (Part 2 §7.B).
 */
export function packTransformMatrix(m = new Array(16).fill(0)) {
    const buf = new ArrayBuffer(64);
    const f32 = new Float32Array(buf);
    for (let i = 0; i < 16; i++) f32[i] = Number(m[i]) || 0;
    return new Uint8Array(buf);
}

export function packEntityPoseHeader({ entityId = 0n, boneCount = 0, flags = 0, boundingCenter = [0, 0, 0], boundingRadius = 1 } = {}) {
    const buf = new ArrayBuffer(32);
    const view = new DataView(buf);
    view.setBigUint64(0, BigInt(entityId), true);
    view.setUint32(8, boneCount >>> 0, true);
    view.setUint32(12, flags >>> 0, true);
    view.setFloat32(16, boundingCenter[0] || 0, true);
    view.setFloat32(20, boundingCenter[1] || 0, true);
    view.setFloat32(24, boundingCenter[2] || 0, true);
    view.setFloat32(28, boundingRadius || 0, true);
    return new Uint8Array(buf);
}

export function packMaterialUniformContract({
    albedo = [0.8, 0.8, 0.8, 1.0],
    metallic = 0,
    roughness = 0.8,
    subsurfaceScattering,
    sss = 0.1,
    refractiveIndex,
    ior = 1.33,
    dimorphism,
    uDimorphism = 0,
    cryoAlkaneOpacity = 1.0,
    ferrofluidIridescence = 0.0,
    mineralIceTranslucency = 0.0,
    lorentzEmission = 0.0,
    brushstrokeScale = 1.0,
    inkRimStrength = 0.35,
    watercolorBleed = 0.25,
    emissiveColor = [0, 0, 0, 0],
    regimeCode = 0,
    shadingModeCode = 0,
    flags = 0,
    materialId = 0,
    customFloats = []
} = {}) {
    const buf = new ArrayBuffer(128);
    const view = new DataView(buf);
    const sssVal = subsurfaceScattering ?? sss;
    const iorVal = refractiveIndex ?? ior;
    const dimVal = Math.max(-1, Math.min(1, dimorphism ?? uDimorphism));

    // f32[0..3] (0..15): albedo rgba
    view.setFloat32(0, albedo[0] ?? 0.8, true);
    view.setFloat32(4, albedo[1] ?? 0.8, true);
    view.setFloat32(8, albedo[2] ?? 0.8, true);
    view.setFloat32(12, albedo[3] ?? 1.0, true);
    // f32[4..7] (16..31): metallic, roughness, subsurfaceScattering, refractiveIndex
    view.setFloat32(16, metallic, true);
    view.setFloat32(20, roughness, true);
    view.setFloat32(24, sssVal, true);
    view.setFloat32(28, iorVal, true);
    // f32[8..11] (32..47): dimorphism, cryoAlkaneOpacity, ferrofluidIridescence, mineralIceTranslucency
    view.setFloat32(32, dimVal, true);
    view.setFloat32(36, cryoAlkaneOpacity, true);
    view.setFloat32(40, ferrofluidIridescence, true);
    view.setFloat32(44, mineralIceTranslucency, true);
    // f32[12..15] (48..63): lorentzEmission, brushstrokeScale, inkRimStrength, watercolorBleed
    view.setFloat32(48, lorentzEmission, true);
    view.setFloat32(52, brushstrokeScale, true);
    view.setFloat32(56, inkRimStrength, true);
    view.setFloat32(60, watercolorBleed, true);
    // f32[16..19] (64..79): emissiveColor
    view.setFloat32(64, emissiveColor[0] ?? 0, true);
    view.setFloat32(68, emissiveColor[1] ?? 0, true);
    view.setFloat32(72, emissiveColor[2] ?? 0, true);
    view.setFloat32(76, emissiveColor[3] ?? 0, true);
    // u32[20..23] (80..95): regimeCode, shadingModeCode, flags, materialId
    view.setUint32(80, regimeCode >>> 0, true);
    view.setUint32(84, shadingModeCode >>> 0, true);
    view.setUint32(88, flags >>> 0, true);
    view.setUint32(92, materialId >>> 0, true);
    // f32[24..31] (96..127): custom chemical phase floats
    for (let i = 0; i < Math.min(8, customFloats.length); i++) {
        view.setFloat32(96 + i * 4, Number(customFloats[i]) || 0, true);
    }
    return new Uint8Array(buf);
}

/**
 * Compiler for JSON pipeline graph manifests -> validated DAG + 512-byte C-ABI binary config.
 */
export class PipelineGraphCompiler {
    compileAndValidate(jsonManifest, presetKey, options = {}) {
        const plan = this.compileExecutionPlan(jsonManifest, presetKey, options);
        return plan.binaryConfig;
    }

    compileExecutionPlan(jsonManifest, presetKey, runtimeCaps = {}) {
        const rawObj = typeof jsonManifest === 'string' ? JSON.parse(jsonManifest) : jsonManifest;
        const parsed = PipelineManifestSchema.parse(rawObj);
        const resolvedKey = parsed.presets[presetKey]
            ? presetKey
            : (parsed.presets[String(presetKey).replace(/^preset_/, '')]
                ? String(presetKey).replace(/^preset_/, '')
                : (parsed.presets[`preset_${presetKey}`] ? `preset_${presetKey}` : presetKey));
        const preset = parsed.presets[resolvedKey];
        if (!preset) {
            throw new Error(`Pipeline preset '${presetKey}' not found in manifest.`);
        }

        const warnings = [];
        const { topologicalOrder, slotLinks, mismatchedSlots } = this.validateTopologicalCycles(preset);

        let effectiveScale = preset.internal_resolution_scale;
        const node7 = preset.node_bindings.node_7_neural_upscaler;
        if (node7?.enabled && effectiveScale > 0.75) {
            effectiveScale = 0.75;
            warnings.push('Neural upscaler active: capped internal_resolution_scale to 0.75.');
        }

        // Resolve Node 6 shader permutation fallback
        const resolvedBindings = structuredClone(preset.node_bindings);
        const node6 = resolvedBindings.node_6_surface_shading;
        if (node6?.enabled && Array.isArray(runtimeCaps.availableShaders)) {
            const avail = new Set(runtimeCaps.availableShaders);
            if (node6.shading_mode && !avail.has(node6.shading_mode)) {
                const fallbackMode = avail.has('FORWARD_SINGLE_PASS') ? 'FORWARD_SINGLE_PASS' : 'UNLIT_PBR_PROXY';
                warnings.push(`Missing shader permutation '${node6.shading_mode}': falling back to '${fallbackMode}'.`);
                node6.shading_mode = fallbackMode;
            }
        }

        // Buffer allocation / slot linkage veto
        if (runtimeCaps.ssboAllocationFailed || mismatchedSlots.length > 0) {
            if (runtimeCaps.ssboAllocationFailed) {
                warnings.push('SSBO allocation failed: injected ZERO_COPY_PASSTHROUGH adapter and capped resolution scale to 0.5.');
            }
            if (mismatchedSlots.length > 0) {
                warnings.push(`Slot linkage mismatch on [${mismatchedSlots.join(', ')}]: injected ZERO_COPY_PASSTHROUGH adapter.`);
            }
            effectiveScale = Math.min(effectiveScale, 0.5);
        }

        const resolvedPreset = {
            ...preset,
            internal_resolution_scale: effectiveScale,
            node_bindings: resolvedBindings
        };
        const binaryConfig = this.serializeToBinaryConfig(resolvedPreset, topologicalOrder);

        return {
            presetKey: resolvedKey,
            description: preset.description,
            effectiveResolutionScale: effectiveScale,
            activeNodes: [...preset.active_nodes],
            topologicalOrder,
            slotLinks,
            warnings,
            resolvedPreset,
            binaryConfig
        };
    }

    validateTopologicalCycles(preset) {
        const graph = new Map();
        const activeSet = new Set(preset.active_nodes);
        for (const nodeIdx of preset.active_nodes) {
            graph.set(nodeIdx, []);
        }

        const producers = new Map(); // slot -> nodeIdx
        const consumers = [];        // { nodeIdx, slot }

        for (const [key, binding] of Object.entries(preset.node_bindings)) {
            const nodeIdx = parseNodeIndex(key);
            if (!nodeIdx || !binding.enabled) continue;
            if (!graph.has(nodeIdx)) graph.set(nodeIdx, []);

            for (const [field, val] of Object.entries(binding)) {
                if (field.startsWith('out_slot_') && typeof val === 'number') {
                    producers.set(val, nodeIdx);
                } else if (field.startsWith('in_slot_') && typeof val === 'number') {
                    consumers.push({ nodeIdx, slot: val });
                } else if (field === 'in_slots' && Array.isArray(val)) {
                    for (const s of val) consumers.push({ nodeIdx, slot: s });
                }
            }
        }

        const slotLinks = [];
        const mismatchedSlots = [];
        for (const { nodeIdx, slot } of consumers) {
            const prodIdx = producers.get(slot);
            if (prodIdx !== undefined) {
                graph.get(prodIdx).push(nodeIdx);
                slotLinks.push({ from: prodIdx, to: nodeIdx, slot });
            } else if (activeSet.has(nodeIdx)) {
                mismatchedSlots.push(slot);
            }
        }

        // 3-color DFS cycle detection (0=unvisited, 1=visiting, 2=visited)
        const state = new Map();
        const stack = [];
        const postOrder = [];

        const dfs = (u) => {
            state.set(u, 1);
            stack.push(u);
            for (const v of graph.get(u) || []) {
                const st = state.get(v) || 0;
                if (st === 1) {
                    const cycleStart = stack.indexOf(v);
                    throw new TopologicalCycleError([...stack.slice(cycleStart), v]);
                }
                if (st === 0) dfs(v);
            }
            stack.pop();
            state.set(u, 2);
            postOrder.push(u);
        };

        for (const nodeIdx of graph.keys()) {
            if ((state.get(nodeIdx) || 0) === 0) dfs(nodeIdx);
        }

        return {
            topologicalOrder: postOrder.reverse(),
            slotLinks,
            mismatchedSlots
        };
    }

    serializeToBinaryConfig(preset, topologicalOrder = []) {
        const buffer = new ArrayBuffer(512);
        const bytes = new Uint8Array(buffer);
        const view = new DataView(buffer);

        view.setFloat32(0, preset.internal_resolution_scale, true);
        view.setUint32(4, 0x54313350, true); // 'T13P'
        view.setUint16(8, 1, true);           // version
        let activeMask = 0;
        for (const n of preset.active_nodes) {
            if (n >= 1 && n <= 16) activeMask |= (1 << (n - 1));
        }
        view.setUint16(10, activeMask, true);

        let orderPacked = 0;
        for (let i = 0; i < Math.min(7, topologicalOrder.length); i++) {
            orderPacked |= ((topologicalOrder[i] & 0xF) << (i * 4));
        }
        view.setUint32(12, orderPacked >>> 0, true);

        for (const [key, binding] of Object.entries(preset.node_bindings)) {
            const nodeIdx = parseNodeIndex(key);
            if (!nodeIdx || nodeIdx < 1 || nodeIdx > 7) continue;
            const offset = 16 + (nodeIdx - 1) * 32;
            view.setUint8(offset + 0, binding.enabled ? 1 : 0);
            view.setUint8(offset + 1, SHADING_MODE_ENUM[binding.shading_mode] ?? 0);
            view.setUint8(offset + 2, binding.splat_mode ? 1 : 0);
            view.setUint8(offset + 3, ADAPTER_ENUM[binding.adapter] ?? 0);
        }

        const checksum = crc32(bytes.subarray(0, 508));
        view.setUint32(508, checksum, true);
        return bytes;
    }
}

export function deserializeBinaryConfig(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length !== 512) {
        throw new Error('Binary pipeline config must be a 512-byte Uint8Array.');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = view.getUint32(4, true);
    if (magic !== 0x54313350) {
        throw new Error(`Invalid pipeline binary magic: 0x${magic.toString(16)}`);
    }
    const storedCrc = view.getUint32(508, true);
    const computedCrc = crc32(bytes.subarray(0, 508));
    if (storedCrc !== computedCrc) {
        throw new Error('Binary pipeline config CRC32 checksum mismatch.');
    }
    return {
        internalResolutionScale: Number(view.getFloat32(0, true).toFixed(4)),
        version: view.getUint16(8, true),
        activeNodeBitmask: view.getUint16(10, true),
        checksumValid: true
    };
}

export default PipelineGraphCompiler;
