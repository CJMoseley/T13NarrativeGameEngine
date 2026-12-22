// W3 — sbvh_cull.wgsl
// Deformable cluster culling: dynamic bone OBB transform -> frustum test -> Hi-Z occlusion ->
// stream compaction into DrawIndexedIndirect arguments. Plus a Dual-Quaternion Skinning (DQS) kernel.
//
// Variants (selected by WgslShaderLibrary preprocessor):
//   SUBGROUPS  -> subgroupBallot / subgroupExclusiveAdd compaction (one atomic per subgroup)
//   otherwise  -> one atomicAdd per visible cluster

//#if SUBGROUPS
enable subgroups;
//#endif

struct CullUniforms {
    viewProj: mat4x4<f32>,
    frustum: array<vec4<f32>, 6>,  // plane xyz normal (pointing inside), w = distance
    viewport: vec4<f32>,           // width, height, 1/width, 1/height
    clusterCount: u32,
    hiZMipCount: u32,
    hiZEnabled: u32,
    _pad: u32,
};

// 64 B, mirrors t13_abi::DeformableClusterHeader
struct DeformableClusterHeader {
    boundsCenter: vec4<f32>,   // bind-pose OBB centre (xyz), w = bounding sphere radius
    halfExtents: vec4<f32>,    // OBB half extents (xyz), w = max bone stretch factor
    indexCount: u32,
    firstIndex: u32,
    baseVertex: i32,
    instanceId: u32,
    boneIndex: u32,
    lodLevel: u32,
    _pad0: u32,
    _pad1: u32,
};

// 20 B: exact GPUDrawIndexedIndirect layout, mirrors t13_abi::DrawIndexedIndirectArgs
struct DrawIndexedIndirectArgs {
    indexCount: u32,
    instanceCount: u32,
    firstIndex: u32,
    baseVertex: i32,
    firstInstance: u32,
};

@group(0) @binding(0) var<uniform> cu: CullUniforms;
@group(0) @binding(1) var<storage, read> clusters: array<DeformableClusterHeader>;
@group(0) @binding(2) var<storage, read> bones: array<mat4x4<f32>>;
@group(0) @binding(3) var<storage, read_write> drawArgs: array<DrawIndexedIndirectArgs>;
@group(0) @binding(4) var<storage, read_write> drawCount: atomic<u32>;
@group(0) @binding(5) var hiZ: texture_2d<f32>; // max-depth pyramid (reverse-Z not assumed: larger = farther)

fn sphereInFrustum(c: vec3<f32>, r: f32) -> bool {
    for (var i = 0u; i < 6u; i++) {
        if (dot(cu.frustum[i].xyz, c) + cu.frustum[i].w < -r) { return false; }
    }
    return true;
}

fn occludedByHiZ(c: vec3<f32>, r: f32) -> bool {
    if (cu.hiZEnabled == 0u || cu.hiZMipCount == 0u) { return false; }
    // Conservative screen rect from 8 sphere-AABB corners
    var mn = vec2<f32>(1e9);
    var mx = vec2<f32>(-1e9);
    var nearestZ = 1e9;
    for (var i = 0u; i < 8u; i++) {
        let o = vec3<f32>(select(-r, r, (i & 1u) != 0u), select(-r, r, (i & 2u) != 0u), select(-r, r, (i & 4u) != 0u));
        let clip = cu.viewProj * vec4<f32>(c + o, 1.0);
        if (clip.w <= 1e-4) { return false; } // crosses near plane -> treat as visible
        let ndc = clip.xyz / clip.w;
        let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
        mn = min(mn, uv); mx = max(mx, uv);
        nearestZ = min(nearestZ, ndc.z);
    }
    mn = clamp(mn, vec2<f32>(0.0), vec2<f32>(1.0));
    mx = clamp(mx, vec2<f32>(0.0), vec2<f32>(1.0));
    let sizePx = (mx - mn) * cu.viewport.xy;
    let level = min(u32(ceil(log2(max(max(sizePx.x, sizePx.y), 1.0)))), cu.hiZMipCount - 1u);
    let dims = vec2<f32>(textureDimensions(hiZ, level));
    let p0 = vec2<i32>(mn * dims);
    let p1 = vec2<i32>(mx * dims);
    let maxC = vec2<i32>(dims) - 1;
    var farthest = 0.0;
    farthest = max(farthest, textureLoad(hiZ, clamp(p0, vec2<i32>(0), maxC), i32(level)).r);
    farthest = max(farthest, textureLoad(hiZ, clamp(vec2<i32>(p1.x, p0.y), vec2<i32>(0), maxC), i32(level)).r);
    farthest = max(farthest, textureLoad(hiZ, clamp(vec2<i32>(p0.x, p1.y), vec2<i32>(0), maxC), i32(level)).r);
    farthest = max(farthest, textureLoad(hiZ, clamp(p1, vec2<i32>(0), maxC), i32(level)).r);
    return nearestZ > farthest;
}

@compute @workgroup_size(64, 1, 1)
fn cull_clusters(@builtin(global_invocation_id) gid: vec3<u32>) {
    // No early return: subgroup ops below require subgroup-uniform control flow.
    let idx = gid.x;
    let inRange = idx < cu.clusterCount;
    let safeIdx = min(idx, max(cu.clusterCount, 1u) - 1u);
    let cl = clusters[safeIdx];

    // Dynamic bone OBB -> world bounding sphere
    let m = bones[cl.boneIndex];
    let worldC = (m * vec4<f32>(cl.boundsCenter.xyz, 1.0)).xyz;
    let sx = length(m[0].xyz); let sy = length(m[1].xyz); let sz = length(m[2].xyz);
    let obbR = length(cl.halfExtents.xyz * vec3<f32>(sx, sy, sz));
    let worldR = max(cl.boundsCenter.w * max(sx, max(sy, sz)), obbR) * max(cl.halfExtents.w, 1.0);

    var visible = inRange && cl.indexCount > 0u && sphereInFrustum(worldC, worldR);
    if (visible) { visible = !occludedByHiZ(worldC, worldR); }

    var slot = 0u;
//#if SUBGROUPS
    let flag = select(0u, 1u, visible);
    let ballot = subgroupBallot(visible);
    let total = countOneBits(ballot.x) + countOneBits(ballot.y) + countOneBits(ballot.z) + countOneBits(ballot.w);
    let prefix = subgroupExclusiveAdd(flag);
    var base = 0u;
    if (subgroupElect() && total > 0u) { base = atomicAdd(&drawCount, total); }
    base = subgroupBroadcastFirst(base);
    slot = base + prefix;
//#else
    if (visible) { slot = atomicAdd(&drawCount, 1u); }
//#endif

    if (visible) {
        drawArgs[slot] = DrawIndexedIndirectArgs(cl.indexCount, 1u, cl.firstIndex, cl.baseVertex, cl.instanceId);
    }
}

// ---------------------------------------------------------------------------------------------
// Dual-Quaternion Skinning (compute pre-skin into a STORAGE | VERTEX buffer)
// ---------------------------------------------------------------------------------------------

struct DualQuat { real: vec4<f32>, dual: vec4<f32> };

struct SkinVertexIn {
    position: vec4<f32>,   // xyz, w unused
    normal: vec4<f32>,
    joints: vec4<u32>,
    weights: vec4<f32>,
};

struct SkinVertexOut {
    position: vec4<f32>,
    normal: vec4<f32>,
};

struct SkinUniforms { vertexCount: u32, _p0: u32, _p1: u32, _p2: u32 };

@group(1) @binding(0) var<uniform> su: SkinUniforms;
@group(1) @binding(1) var<storage, read> boneDQ: array<DualQuat>;
@group(1) @binding(2) var<storage, read> skinIn: array<SkinVertexIn>;
@group(1) @binding(3) var<storage, read_write> skinOut: array<SkinVertexOut>;

fn quatRotate(q: vec4<f32>, v: vec3<f32>) -> vec3<f32> {
    return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

@compute @workgroup_size(64, 1, 1)
fn skin_dqs(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= su.vertexCount) { return; }
    let v = skinIn[i];
    let pivot = boneDQ[v.joints.x].real;
    var real = vec4<f32>(0.0);
    var dual = vec4<f32>(0.0);
    for (var k = 0u; k < 4u; k++) {
        let dq = boneDQ[v.joints[k]];
        // Antipodality fix: keep all quaternions in the same hemisphere as the first influence
        let w = select(-v.weights[k], v.weights[k], dot(dq.real, pivot) >= 0.0);
        real += dq.real * w;
        dual += dq.dual * w;
    }
    let len = max(length(real), 1e-8);
    real /= len; dual /= len;
    let t = 2.0 * (real.w * dual.xyz - dual.w * real.xyz + cross(real.xyz, dual.xyz));
    skinOut[i].position = vec4<f32>(quatRotate(real, v.position.xyz) + t, 1.0);
    skinOut[i].normal = vec4<f32>(normalize(quatRotate(real, v.normal.xyz)), 0.0);
}
