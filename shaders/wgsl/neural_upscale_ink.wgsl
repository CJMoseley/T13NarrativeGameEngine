struct UpscaleParams {
    srcSize : vec2<u32>,
    dstSize : vec2<u32>,
    sharpness : f32,
    inkStrength : f32,
    _pad0 : f32,
    _pad1 : f32,
};

@group(0) @binding(0) var<uniform> params : UpscaleParams;
@group(0) @binding(1) var<storage, read> srcPixels : array<u32>;
@group(0) @binding(2) var<storage, read_write> dstPixels : array<u32>;

@compute @workgroup_size(8, 8, 1)
fn cs_neural_upscale_ink(@builtin(global_invocation_id) gid : vec3<u32>) {
    if (gid.x >= params.dstSize.x || gid.y >= params.dstSize.y) { return; }
    let sx = min(params.srcSize.x - 1u, (gid.x * params.srcSize.x) / max(1u, params.dstSize.x));
    let sy = min(params.srcSize.y - 1u, (gid.y * params.srcSize.y) / max(1u, params.dstSize.y));
    let srcIdx = sy * params.srcSize.x + sx;
    let dstIdx = gid.y * params.dstSize.x + gid.x;
    dstPixels[dstIdx] = srcPixels[srcIdx];
}
