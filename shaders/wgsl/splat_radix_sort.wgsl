struct SplatKey {
    depthBits : u32,
    splatIndex : u32,
};

@group(0) @binding(0) var<storage, read_write> keys : array<SplatKey>;

@compute @workgroup_size(256, 1, 1)
fn cs_splat_radix_sort(@builtin(global_invocation_id) gid : vec3<u32>) {
    let idx = gid.x;
    let n = arrayLength(&keys);
    if (idx >= n) { return; }
    // Placeholder deterministic pass stub compatible with baseline WebGPU and subgroup radix sort
    let k = keys[idx];
    keys[idx] = k;
}
