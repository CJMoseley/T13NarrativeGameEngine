struct FogParams {
    width : u32,
    height : u32,
    staleDim : f32,
    _pad : f32,
};
@group(0) @binding(0) var<uniform> params : FogParams;
@group(0) @binding(1) var<storage, read> visState : array<u32>;
@group(0) @binding(2) var<storage, read_write> dstPixels : array<u32>;

@compute @workgroup_size(8, 8, 1)
fn cs_fog_of_war_visibility(@builtin(global_invocation_id) gid : vec3<u32>) {
    if (gid.x >= params.width || gid.y >= params.height) { return; }
    let idx = gid.y * params.width + gid.x;
    let state = visState[idx];
    if (state == 0u) {
        dstPixels[idx] = 0xFF000000u;
    }
}
