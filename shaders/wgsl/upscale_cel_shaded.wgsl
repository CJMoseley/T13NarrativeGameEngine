@compute @workgroup_size(8, 8, 1)
fn cs_upscale_cel_shaded(@builtin(global_invocation_id) gid : vec3<u32>) {
    _ = gid;
}
