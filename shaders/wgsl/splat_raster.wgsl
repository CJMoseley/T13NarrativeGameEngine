// W4b — splat_raster.wgsl
// Anisotropic Gaussian-splat "brushstroke" rasterizer. Draw: 4 vertices (triangle-strip) x N instances,
// instance i reads sortedIndices[i] (output of splat_radix_sort.wgsl, back-to-front).
// Premultiplied-alpha blending: src = ONE, dst = ONE_MINUS_SRC_ALPHA.
//
// Variants: PACKED32 -> 32 B SplatPacked (f16-packed attributes), otherwise 64 B SplatAttributeStruct.
//           F16      -> SH evaluation in f16 (requires 'shader-f16').

//#if F16
enable f16;
//#endif

struct RasterUniforms {
    view: mat4x4<f32>,
    proj: mat4x4<f32>,
    cameraPos: vec4<f32>,      // xyz, w = point-cloud LOD distance (e.g. 150 m)
    viewport: vec4<f32>,       // width, height, focalX, focalY
    brush: vec4<f32>,          // stroke elongation, bristle frequency, bristle strength, LOD point size (px)
    flags: vec4<u32>,          // x = has SH1, y = splat count
};

//#if PACKED32
// 32 B, mirrors t13_abi::SplatPacked32
struct Splat {
    position: vec3<f32>,
    scaleXY: u32,        // pack2x16float
    scaleZOpacity: u32,  // pack2x16float(scale.z, opacity)
    rotXY: u32,          // pack2x16snorm quaternion xy
    rotZW: u32,          // pack2x16snorm quaternion zw
    color: u32,          // pack4x8unorm rgb + unused
};
//#else
// 64 B, mirrors t13_abi::SplatAttribute
struct Splat {
    positionOpacity: vec4<f32>,
    scale: vec4<f32>,
    rotation: vec4<f32>,  // quaternion xyzw
    color: vec4<f32>,     // SH-0 rgb (linear), w = brush id
};
//#endif

@group(0) @binding(0) var<uniform> ru: RasterUniforms;
@group(0) @binding(1) var<storage, read> splats: array<Splat>;
@group(0) @binding(2) var<storage, read> sortedIndices: array<u32>;
@group(0) @binding(3) var<storage, read> sh1: array<vec4<f32>>; // 3 x vec4 per splat (rgb per band coefficient)

struct Decoded { pos: vec3<f32>, scale: vec3<f32>, rot: vec4<f32>, color: vec3<f32>, opacity: f32 };

fn decode(i: u32) -> Decoded {
    let s = splats[i];
    var d: Decoded;
//#if PACKED32
    let sxy = unpack2x16float(s.scaleXY);
    let szo = unpack2x16float(s.scaleZOpacity);
    d.pos = s.position;
    d.scale = vec3<f32>(sxy, szo.x);
    d.opacity = szo.y;
    d.rot = normalize(vec4<f32>(unpack2x16snorm(s.rotXY), unpack2x16snorm(s.rotZW)));
    d.color = unpack4x8unorm(s.color).rgb;
//#else
    d.pos = s.positionOpacity.xyz;
    d.opacity = s.positionOpacity.w;
    d.scale = s.scale.xyz;
    d.rot = normalize(s.rotation);
    d.color = s.color.rgb;
//#endif
    return d;
}

fn quatToMat(q: vec4<f32>) -> mat3x3<f32> {
    let x = q.x; let y = q.y; let z = q.z; let w = q.w;
    return mat3x3<f32>(
        vec3<f32>(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y)),
        vec3<f32>(2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x)),
        vec3<f32>(2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y)));
}

fn evalSH1(i: u32, base: vec3<f32>, dir: vec3<f32>) -> vec3<f32> {
    if (ru.flags.x == 0u) { return base; }
    const C1: f32 = 0.4886025;
//#if F16
    let d = vec3<f16>(dir);
    let c = vec3<f16>(sh1[i * 3u].rgb) * (-d.y) + vec3<f16>(sh1[i * 3u + 1u].rgb) * d.z + vec3<f16>(sh1[i * 3u + 2u].rgb) * (-d.x);
    return max(base + vec3<f32>(c) * C1, vec3<f32>(0.0));
//#else
    let c = sh1[i * 3u].rgb * (-dir.y) + sh1[i * 3u + 1u].rgb * dir.z + sh1[i * 3u + 2u].rgb * (-dir.x);
    return max(base + c * C1, vec3<f32>(0.0));
//#endif
}

struct VSOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) local: vec2<f32>,     // quad coords in units of std-devs along (major, minor)
    @location(1) color: vec4<f32>,     // premultiplied later
    @location(2) @interpolate(flat) params: vec4<f32>, // x = isLodPoint, y = brush seed
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VSOut {
    var out: VSOut;
    let corner = vec2<f32>(f32(vid & 1u) * 2.0 - 1.0, f32((vid >> 1u) & 1u) * 2.0 - 1.0);
    let si = sortedIndices[iid];
    let s = decode(si);

    let viewPos = (ru.view * vec4<f32>(s.pos, 1.0)).xyz;
    let clipC = ru.proj * vec4<f32>(viewPos, 1.0);
    let dist = length(s.pos - ru.cameraPos.xyz);
    let dir = normalize(s.pos - ru.cameraPos.xyz);
    out.color = vec4<f32>(evalSH1(si, s.color, dir), s.opacity);
    out.params = vec4<f32>(0.0, fract(f32(si) * 0.618034), 0.0, 0.0);

    if (viewPos.z > -0.01 || clipC.w <= 0.0) {
        out.clip = vec4<f32>(0.0, 0.0, 2.0, 1.0); // culled (outside clip volume)
        return out;
    }

    // Far-field point-cloud LOD (150 m+): constant screen-size round points
    if (dist > ru.cameraPos.w) {
        let px = ru.brush.w;
        out.clip = clipC + vec4<f32>(corner * px / ru.viewport.xy * 2.0 * clipC.w, 0.0, 0.0);
        out.local = corner * 2.0;
        out.params.x = 1.0;
        return out;
    }

    // 3D covariance Σ = R S Sᵀ Rᵀ, projected with EWA Jacobian
    let R = quatToMat(s.rot);
    let M = mat3x3<f32>(R[0] * s.scale.x, R[1] * s.scale.y, R[2] * s.scale.z);
    let sigma = M * transpose(M);
    let W = mat3x3<f32>(ru.view[0].xyz, ru.view[1].xyz, ru.view[2].xyz);
    let fx = ru.viewport.z; let fy = ru.viewport.w;
    let tz = viewPos.z;
    let J = mat3x3<f32>(
        vec3<f32>(fx / -tz, 0.0, 0.0),
        vec3<f32>(0.0, fy / -tz, 0.0),
        vec3<f32>(fx * viewPos.x / (tz * tz), fy * viewPos.y / (tz * tz), 0.0));
    let T = J * W;
    let cov = T * sigma * transpose(T);
    let a = cov[0][0] + 0.3; let b = cov[0][1]; let c = cov[1][1] + 0.3;

    // Eigen-decomposition of the 2D covariance -> major/minor axes in pixels
    let mid = 0.5 * (a + c);
    let disc = sqrt(max(0.25 * (a - c) * (a - c) + b * b, 0.0));
    let l1 = mid + disc; let l2 = max(mid - disc, 0.1);
    var major = normalize(select(vec2<f32>(1.0, 0.0), vec2<f32>(b, l1 - a), abs(b) > 1e-6));
    let minor = vec2<f32>(-major.y, major.x);
    let stroke = max(ru.brush.x, 1.0); // brushstroke elongation along major axis
    let axisMajor = major * sqrt(l1) * 3.0 * stroke;
    let axisMinor = minor * sqrt(l2) * 3.0;
    let offsetPx = corner.x * axisMajor + corner.y * axisMinor;
    out.clip = clipC + vec4<f32>(offsetPx / ru.viewport.xy * 2.0 * clipC.w * vec2<f32>(1.0, -1.0), 0.0, 0.0);
    out.local = corner * 3.0;
    return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
    var alpha: f32;
    if (in.params.x > 0.5) {
        let r2 = dot(in.local, in.local);
        if (r2 > 4.0) { discard; }
        alpha = in.color.a;
    } else {
        let r2 = dot(in.local, in.local);
        if (r2 > 9.0) { discard; }
        let g = exp(-0.5 * r2);
        // Bristle streaks run along the stroke (major) axis
        let bristle = 1.0 - ru.brush.z * (0.5 + 0.5 * sin(in.local.y * ru.brush.y + in.params.y * 37.0));
        alpha = in.color.a * g * clamp(bristle, 0.0, 1.0);
    }
    alpha = min(alpha, 0.99);
    if (alpha < 1.0 / 255.0) { discard; }
    return vec4<f32>(in.color.rgb * alpha, alpha);
}
