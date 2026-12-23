struct ChainVertex {
    posU : vec4<f32>,
};
@group(0) @binding(0) var<storage, read_write> chainVerts : array<ChainVertex>;
@compute @workgroup_size(64, 1, 1)
fn cs_element_chain_eval(@builtin(global_invocation_id) gid : vec3<u32>) {
    let idx = gid.x;
    if (idx >= arrayLength(&chainVerts)) { return; }
    chainVerts[idx].posU.w = f32(idx) / max(1.0, f32(arrayLength(&chainVerts) - 1u));
}
