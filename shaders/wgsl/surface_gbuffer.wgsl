// W5 — surface_gbuffer.wgsl
// Unified 4-mode surface shading into a 4 x rgba16float MRT G-buffer, 3-cascade shadow maps,
// designed for GPURenderBundle replay (all per-object data via instance_index -> storage buffer).
//
// MRT layout:
//   RT0 rgba16float : lit colour (rgb), alpha
//   RT1 rgba16float : view-space normal (xyz), roughness
//   RT2 rgba16float : albedo (rgb), metallic
//   RT3 rgba16float : motion vector (xy, NDC delta), linear view depth, material mode

const MODE_PBR: u32 = 0u;
const MODE_CEL: u32 = 1u;
const MODE_PAINTERLY: u32 = 2u;
const MODE_UNLIT_EMISSIVE: u32 = 3u;
const PI: f32 = 3.141592653589793;

struct FrameUniforms {
    viewProj: mat4x4<f32>,
    prevViewProj: mat4x4<f32>,
    view: mat4x4<f32>,
    cascadeViewProj: array<mat4x4<f32>, 3>,
    cameraPos: vec4<f32>,
    lightDir: vec4<f32>,        // xyz towards light, w = intensity
    lightColor: vec4<f32>,      // rgb, w = ambient
    cascadeSplits: vec4<f32>,   // view-depth far edge of cascades 0..2, w = shadow bias
};

// 128 B, mirrors t13_abi::MaterialUniform
struct MaterialUniform {
    baseColor: vec4<f32>,
    emissive: vec4<f32>,        // rgb, w = intensity
    params0: vec4<f32>,         // roughness, metallic, mode (as f32), ink width
    params1: vec4<f32>,         // cel bands, rim power, rim strength, alpha cutoff
    shadeColor: vec4<f32>,      // cel shadow tint
    rimColor: vec4<f32>,
    uvTransform: vec4<f32>,     // scale xy, offset zw
    flags: vec4<u32>,           // x = has albedo texture, y = receives shadows, z = double sided
};

struct ObjectData {
    model: mat4x4<f32>,
    prevModel: mat4x4<f32>,
    normalMatrix: mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var shadowMap: texture_depth_2d_array;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
@group(1) @binding(0) var<uniform> material: MaterialUniform;
@group(1) @binding(1) var albedoTex: texture_2d<f32>;
@group(1) @binding(2) var albedoSampler: sampler;
@group(2) @binding(0) var<storage, read> objects: array<ObjectData>;

struct VSIn {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
};

struct VSOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) worldPos: vec3<f32>,
    @location(1) worldNormal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(3) currClip: vec4<f32>,
    @location(4) prevClip: vec4<f32>,
};

@vertex
fn vs_main(in: VSIn, @builtin(instance_index) iid: u32) -> VSOut {
    let obj = objects[iid];
    let world = obj.model * vec4<f32>(in.position, 1.0);
    let prevWorld = obj.prevModel * vec4<f32>(in.position, 1.0);
    var out: VSOut;
    out.clip = frame.viewProj * world;
    out.currClip = out.clip;
    out.prevClip = frame.prevViewProj * prevWorld;
    out.worldPos = world.xyz;
    out.worldNormal = normalize((obj.normalMatrix * vec4<f32>(in.normal, 0.0)).xyz);
    out.uv = in.uv * material.uvTransform.xy + material.uvTransform.zw;
    return out;
}

// Depth-only pass for each shadow cascade (bundle-replayable; cascade index via push of uniform offset)
struct ShadowUniform { cascade: u32, _p0: u32, _p1: u32, _p2: u32 };
@group(3) @binding(0) var<uniform> shadowPass: ShadowUniform;

@vertex
fn vs_shadow(in: VSIn, @builtin(instance_index) iid: u32) -> @builtin(position) vec4<f32> {
    let world = objects[iid].model * vec4<f32>(in.position, 1.0);
    return frame.cascadeViewProj[min(shadowPass.cascade, 2u)] * world;
}

fn shadowFactor(worldPos: vec3<f32>, viewDepth: f32, nDotL: f32) -> f32 {
    var cascade = 2u;
    if (viewDepth < frame.cascadeSplits.x) { cascade = 0u; } else if (viewDepth < frame.cascadeSplits.y) { cascade = 1u; }
    let lp = frame.cascadeViewProj[cascade] * vec4<f32>(worldPos, 1.0);
    let ndc = lp.xyz / lp.w;
    let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let bias = frame.cascadeSplits.w * (1.0 + (1.0 - nDotL) * 2.0);
    let texel = 1.0 / vec2<f32>(textureDimensions(shadowMap));
    var sum = 0.0;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            sum += textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2<f32>(f32(x), f32(y)) * texel, i32(cascade), ndc.z - bias);
        }
    }
    let inside = all(uv >= vec2<f32>(0.0)) && all(uv <= vec2<f32>(1.0)) && ndc.z <= 1.0;
    return select(1.0, sum / 9.0, inside);
}

fn ggxSpecular(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, rough: f32, f0: vec3<f32>) -> vec3<f32> {
    let h = normalize(v + l);
    let a = max(rough * rough, 0.002);
    let nh = max(dot(n, h), 0.0);
    let nv = max(dot(n, v), 1e-4);
    let nl = max(dot(n, l), 1e-4);
    let d = a * a / (PI * pow(nh * nh * (a * a - 1.0) + 1.0, 2.0));
    let k = (rough + 1.0) * (rough + 1.0) / 8.0;
    let g = (nv / (nv * (1.0 - k) + k)) * (nl / (nl * (1.0 - k) + k));
    let f = f0 + (1.0 - f0) * pow(1.0 - max(dot(h, v), 0.0), 5.0);
    return d * g * f / (4.0 * nv * nl);
}

fn hash12(p: vec2<f32>) -> f32 {
    return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453);
}

struct GBufferOut {
    @location(0) lit: vec4<f32>,
    @location(1) normalRough: vec4<f32>,
    @location(2) albedoMetal: vec4<f32>,
    @location(3) motionDepth: vec4<f32>,
};

@fragment
fn fs_main(in: VSOut, @builtin(front_facing) frontFacing: bool) -> GBufferOut {
    var albedo = material.baseColor;
    if (material.flags.x != 0u) { albedo *= textureSample(albedoTex, albedoSampler, in.uv); }
    if (albedo.a < material.params1.w) { discard; }

    var n = normalize(in.worldNormal);
    if (!frontFacing && material.flags.z != 0u) { n = -n; }
    let v = normalize(frame.cameraPos.xyz - in.worldPos);
    let l = normalize(frame.lightDir.xyz);
    let rough = clamp(material.params0.x, 0.04, 1.0);
    let metal = clamp(material.params0.y, 0.0, 1.0);
    let mode = u32(material.params0.z);
    let viewPos = (frame.view * vec4<f32>(in.worldPos, 1.0)).xyz;
    let viewDepth = -viewPos.z;
    let nl = max(dot(n, l), 0.0);
    let shadow = select(1.0, shadowFactor(in.worldPos, viewDepth, nl), material.flags.y != 0u);
    let lightC = frame.lightColor.rgb * frame.lightDir.w;
    let ambient = frame.lightColor.w * albedo.rgb;

    var color: vec3<f32>;
    switch (mode) {
        case MODE_CEL: {
            let bands = max(material.params1.x, 1.0);
            let q = floor(nl * shadow * bands + 0.5) / bands;
            let rim = pow(1.0 - max(dot(n, v), 0.0), max(material.params1.y, 0.1)) * material.params1.z;
            color = mix(albedo.rgb * material.shadeColor.rgb, albedo.rgb, q) * lightC + ambient + material.rimColor.rgb * rim;
        }
        case MODE_PAINTERLY: {
            // Wrapped diffuse with screen-space stroke jitter and hue-shifted shadows
            let jitter = (hash12(floor(in.clip.xy / 6.0)) - 0.5) * 0.25;
            let wrap = clamp((dot(n, l) + 0.5 + jitter) / 1.5, 0.0, 1.0) * shadow;
            let shadowTint = mix(material.shadeColor.rgb, vec3<f32>(0.25, 0.3, 0.5), 0.5);
            color = albedo.rgb * mix(shadowTint, vec3<f32>(1.0), wrap) * lightC + ambient;
        }
        case MODE_UNLIT_EMISSIVE: {
            color = albedo.rgb;
        }
        default: { // MODE_PBR
            let f0 = mix(vec3<f32>(0.04), albedo.rgb, metal);
            let diffuse = (1.0 - metal) * albedo.rgb / PI;
            color = (diffuse + ggxSpecular(n, v, l, rough, f0)) * lightC * nl * shadow + ambient;
        }
    }
    color += material.emissive.rgb * material.emissive.w;

    let currNdc = in.currClip.xy / in.currClip.w;
    let prevNdc = in.prevClip.xy / in.prevClip.w;
    let viewN = normalize((frame.view * vec4<f32>(n, 0.0)).xyz);

    var out: GBufferOut;
    out.lit = vec4<f32>(color, albedo.a);
    out.normalRough = vec4<f32>(viewN, rough);
    out.albedoMetal = vec4<f32>(albedo.rgb, metal);
    out.motionDepth = vec4<f32>(currNdc - prevNdc, viewDepth, f32(mode));
    return out;
}
