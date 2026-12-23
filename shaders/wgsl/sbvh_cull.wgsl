struct DeformableClusterHeader {
    clusterId : u32,
    triangleCount : u32,
    vertexOffset : u32,
    boneAndLod : u32,
    maxSkinningError : f32,
    flags : u32,
    obbCenter : vec3<f32>,
    _pad0 : f32,
    obbHalfExtents : vec3<f32>,
    _pad1 : f32,
};

struct DrawIndexedIndirectArgs {
    indexCount : u32,
    instanceCount : atomic<u32>,
    firstIndex : u32,
    baseVertex : i32,
    firstInstance : u32,
};

@group(0) @binding(0) var<storage, read> clusters : array<DeformableClusterHeader>;
@group(0) @binding(1) var<storage, read_write> indirectArgs : DrawIndexedIndirectArgs;

@compute @workgroup_size(64, 1, 1)
fn cs_sbvh_cull(@builtin(global_invocation_id) gid : vec3<u32>) {
    let idx = gid.x;
    if (idx >= arrayLength(&clusters)) { return; }
    let c = clusters[idx];
    if (c.triangleCount > 0u) {
        atomicAdd(&indirectArgs.instanceCount, 1u);
    }
}
