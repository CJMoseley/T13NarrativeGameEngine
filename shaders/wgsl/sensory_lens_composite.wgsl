struct SensoryLensParams {
    lensMask : u32,
    sensitivity : f32,
    width : u32,
    height : u32,
};
@group(0) @binding(0) var<uniform> params : SensoryLensParams;
@group(0) @binding(1) var<storage, read> channelSignals : array<u32>;
@group(0) @binding(2) var<storage, read_write> dstPixels : array<u32>;

@compute @workgroup_size(8, 8, 1)
fn cs_sensory_lens_composite(@builtin(global_invocation_id) gid : vec3<u32>) {
    if (gid.x >= params.width || gid.y >= params.height) { return; }
    let idx = gid.y * params.width + gid.x;
    let sig = channelSignals[idx];
    if ((sig & params.lensMask) != 0u) {
        dstPixels[idx] = sig;
    }
}
