struct SplatOut {
    @location(0) color : vec4<f32>,
};

@fragment
fn fs_splat_raster(@location(0) uv : vec2<f32>, @location(1) tint : vec3<f32>) -> @location(0) vec4<f32> {
    let centered = uv * 2.0 - vec2<f32>(1.0, 1.0);
    let r2 = dot(centered, centered);
    if (r2 > 1.0) { discard; }
    return vec4<f32>(tint, exp(-2.5 * r2));
}
