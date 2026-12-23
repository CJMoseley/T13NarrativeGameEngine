struct MaterialUniformStruct {
    albedoRgba : vec4<f32>,
    pbrParams : vec4<f32>,
    exoticParams : vec4<f32>,
    styleParams : vec4<f32>,
    emissiveRgba : vec4<f32>,
    metaU32 : vec4<u32>,
    custom0 : vec4<f32>,
    custom1 : vec4<f32>,
};

struct GBufferOut {
    @location(0) albedo : vec4<f32>,
    @location(1) normal : vec4<f32>,
    @location(2) materialParams : vec4<f32>,
    @location(3) emissiveVelocity : vec4<f32>,
};

@group(0) @binding(0) var<uniform> mat : MaterialUniformStruct;

@fragment
fn fs_surface_gbuffer(@location(0) normal : vec3<f32>) -> GBufferOut {
    var out : GBufferOut;
    let n = normalize(normal);
    let dim = mat.exoticParams.x;
    let base = mix(mat.albedoRgba.rgb, mat.albedoRgba.rgb * vec3<f32>(0.88, 0.96, 1.12), dim * 0.5);
    out.albedo = vec4<f32>(base, clamp(mat.exoticParams.y, 0.0, 1.0));
    out.normal = vec4<f32>(n * 0.5 + 0.5, 1.0);
    out.materialParams = mat.pbrParams;
    out.emissiveVelocity = vec4<f32>(base * mat.styleParams.x + mat.emissiveRgba.rgb, 1.0);
    return out;
}
