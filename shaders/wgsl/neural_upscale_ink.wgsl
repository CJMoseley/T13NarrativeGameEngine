// W6 — neural_upscale_ink.wgsl
// Slot 5 (540p/720p colour + depth + motion) -> output resolution.
// Fallback path for WebNN Node 7: tiled (8x8) spatial-temporal upscaler with a small learned 3x3
// residual convolution (weights buffer, zeros = pure Catmull-Rom + TAA), followed by
// INK_OUTLINE_COMPOSITE (depth/normal Sobel ink lines) and a swapchain blit.
//
// Variants: F16 -> accumulate the CNN residual in f16 (requires 'shader-f16').

//#if F16
enable f16;
//#endif

struct UpscaleUniforms {
    inputSize: vec2<f32>,
    outputSize: vec2<f32>,
    historyBlend: f32,       // e.g. 0.9
    residualScale: f32,      // CNN residual gain
    resetHistory: u32,
    _pad: u32,
};

struct InkUniforms {
    inkColor: vec4<f32>,     // rgb, w = opacity
    depthThreshold: f32,
    normalThreshold: f32,
    inkWidth: f32,
    enabled: u32,
};

@group(0) @binding(0) var<uniform> uu: UpscaleUniforms;
@group(0) @binding(1) var lowColor: texture_2d<f32>;
@group(0) @binding(2) var lowDepth: texture_2d<f32>;      // linear view depth (r32float / rgba16float.z)
@group(0) @binding(3) var lowMotion: texture_2d<f32>;     // NDC delta (xy)
@group(0) @binding(4) var history: texture_2d<f32>;       // previous full-res output
@group(0) @binding(5) var linearSampler: sampler;
@group(0) @binding(6) var<storage, read> weights: array<vec4<f32>>; // 9 taps x 4 out-channels x vec4(in rgba) + 1 bias
@group(0) @binding(7) var upscaled: texture_storage_2d<rgba16float, write>;

fn loadLow(p: vec2<i32>) -> vec4<f32> {
    let maxP = vec2<i32>(uu.inputSize) - 1;
    return textureLoad(lowColor, clamp(p, vec2<i32>(0), maxP), 0);
}

// 4x4 Catmull-Rom reconstruction (separable weights)
fn catmullRomWeights(t: f32) -> vec4<f32> {
    let t2 = t * t; let t3 = t2 * t;
    return vec4<f32>(
        -0.5 * t3 + t2 - 0.5 * t,
        1.5 * t3 - 2.5 * t2 + 1.0,
        -1.5 * t3 + 2.0 * t2 + 0.5 * t,
        0.5 * t3 - 0.5 * t2);
}

fn sampleCatmullRom(srcPos: vec2<f32>) -> vec4<f32> {
    let base = floor(srcPos - 0.5);
    let f = srcPos - 0.5 - base;
    let wx = catmullRomWeights(f.x);
    let wy = catmullRomWeights(f.y);
    var acc = vec4<f32>(0.0);
    for (var j = 0; j < 4; j++) {
        for (var i = 0; i < 4; i++) {
            acc += loadLow(vec2<i32>(base) + vec2<i32>(i - 1, j - 1)) * wx[i] * wy[j];
        }
    }
    return max(acc, vec4<f32>(0.0));
}

// Learned 3x3 residual (4 -> 4 channels). weights[(tap*4 + oc)] dotted with input rgba; weights[36] = bias.
fn cnnResidual(center: vec2<i32>) -> vec4<f32> {
//#if F16
    var acc = vec4<f16>(weights[36]);
    for (var tap = 0; tap < 9; tap++) {
        let x = vec4<f16>(loadLow(center + vec2<i32>(tap % 3 - 1, tap / 3 - 1)));
        for (var oc = 0; oc < 4; oc++) {
            acc[oc] += dot(vec4<f16>(weights[tap * 4 + oc]), x);
        }
    }
    return vec4<f32>(acc);
//#else
    var acc = weights[36];
    for (var tap = 0; tap < 9; tap++) {
        let x = loadLow(center + vec2<i32>(tap % 3 - 1, tap / 3 - 1));
        for (var oc = 0; oc < 4; oc++) {
            acc[oc] += dot(weights[tap * 4 + oc], x);
        }
    }
    return acc;
//#endif
}

@compute @workgroup_size(8, 8, 1)
fn upscale_temporal(@builtin(global_invocation_id) gid: vec3<u32>) {
    let outP = vec2<f32>(gid.xy);
    if (outP.x >= uu.outputSize.x || outP.y >= uu.outputSize.y) { return; }
    let scale = uu.inputSize / uu.outputSize;
    let srcPos = (outP + 0.5) * scale;
    let srcI = vec2<i32>(srcPos);

    var current = sampleCatmullRom(srcPos) + cnnResidual(srcI) * uu.residualScale;

    // Neighbourhood clamp box from low-res 3x3
    var mn = vec4<f32>(1e9);
    var mx = vec4<f32>(-1e9);
    for (var j = -1; j <= 1; j++) {
        for (var i = -1; i <= 1; i++) {
            let c = loadLow(srcI + vec2<i32>(i, j));
            mn = min(mn, c); mx = max(mx, c);
        }
    }

    // Temporal reprojection: motion is NDC delta (curr - prev) => uv delta = (dx*0.5, -dy*0.5)
    let maxM = vec2<i32>(uu.inputSize) - 1;
    let motion = textureLoad(lowMotion, clamp(srcI, vec2<i32>(0), maxM), 0).xy;
    let uv = (outP + 0.5) / uu.outputSize;
    let prevUv = uv - vec2<f32>(motion.x * 0.5, -motion.y * 0.5);
    var result = current;
    if (uu.resetHistory == 0u && all(prevUv >= vec2<f32>(0.0)) && all(prevUv <= vec2<f32>(1.0))) {
        let hist = clamp(textureSampleLevel(history, linearSampler, prevUv, 0.0), mn, mx);
        result = mix(current, hist, uu.historyBlend);
    }
    textureStore(upscaled, vec2<i32>(gid.xy), result);
}

// ---- INK_OUTLINE_COMPOSITE --------------------------------------------------------------------
@group(1) @binding(0) var<uniform> ink: InkUniforms;
@group(1) @binding(1) var inkSrc: texture_2d<f32>;        // upscaled colour (full res)
@group(1) @binding(2) var inkDepth: texture_2d<f32>;      // low-res linear depth (sampled with scale)
@group(1) @binding(3) var inkNormal: texture_2d<f32>;     // low-res view normal (G-buffer RT1)
@group(1) @binding(4) var inkOut: texture_storage_2d<rgba16float, write>;

fn lowLoad(t: texture_2d<f32>, p: vec2<i32>) -> vec4<f32> {
    let d = vec2<i32>(textureDimensions(t)) - 1;
    return textureLoad(t, clamp(p, vec2<i32>(0), d), 0);
}

@compute @workgroup_size(8, 8, 1)
fn ink_outline_composite(@builtin(global_invocation_id) gid: vec3<u32>) {
    let outDims = vec2<u32>(textureDimensions(inkSrc));
    if (gid.x >= outDims.x || gid.y >= outDims.y) { return; }
    let src = textureLoad(inkSrc, vec2<i32>(gid.xy), 0);
    if (ink.enabled == 0u) { textureStore(inkOut, vec2<i32>(gid.xy), src); return; }

    let lowDims = vec2<f32>(textureDimensions(inkDepth));
    let lp = vec2<i32>((vec2<f32>(gid.xy) + 0.5) * lowDims / vec2<f32>(outDims));
    let w = max(i32(round(ink.inkWidth)), 1);
    var kx = array<f32, 9>(-1.0, 0.0, 1.0, -2.0, 0.0, 2.0, -1.0, 0.0, 1.0);
    var ky = array<f32, 9>(-1.0, -2.0, -1.0, 0.0, 0.0, 0.0, 1.0, 2.0, 1.0);
    var gd = vec2<f32>(0.0);
    var nMin = 1.0;
    let nC = lowLoad(inkNormal, lp).xyz;
    let dC = max(lowLoad(inkDepth, lp).r, 1e-3);
    for (var t = 0; t < 9; t++) {
        let o = vec2<i32>(t % 3 - 1, t / 3 - 1) * w;
        let d = lowLoad(inkDepth, lp + o).r / dC; // scale-invariant depth edges
        gd += vec2<f32>(kx[t], ky[t]) * d;
        nMin = min(nMin, dot(nC, lowLoad(inkNormal, lp + o).xyz));
    }
    let depthEdge = smoothstep(ink.depthThreshold, ink.depthThreshold * 2.0, length(gd));
    let normalEdge = smoothstep(ink.normalThreshold, ink.normalThreshold * 0.5, nMin);
    let edge = max(depthEdge, normalEdge) * ink.inkColor.a;
    textureStore(inkOut, vec2<i32>(gid.xy), vec4<f32>(mix(src.rgb, ink.inkColor.rgb, edge), src.a));
}

// ---- Swapchain blit (render pass, fullscreen triangle) ----------------------------------------
@group(2) @binding(0) var blitSrc: texture_2d<f32>;
@group(2) @binding(1) var blitSampler: sampler;

struct BlitOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };

@vertex
fn vs_fullscreen(@builtin(vertex_index) vid: u32) -> BlitOut {
    let p = vec2<f32>(f32((vid << 1u) & 2u), f32(vid & 2u));
    var o: BlitOut;
    o.pos = vec4<f32>(p * 2.0 - 1.0, 0.0, 1.0);
    o.uv = vec2<f32>(p.x, 1.0 - p.y);
    return o;
}

@fragment
fn fs_blit(in: BlitOut) -> @location(0) vec4<f32> {
    let c = textureSampleLevel(blitSrc, blitSampler, in.uv, 0.0);
    // Simple Reinhard tonemap + gamma for an sRGB-unaware canvas format
    let mapped = c.rgb / (1.0 + c.rgb);
    return vec4<f32>(pow(mapped, vec3<f32>(1.0 / 2.2)), 1.0);
}
