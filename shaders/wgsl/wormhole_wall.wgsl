struct WormholeUniforms {
    tick : f32,
    cyclePeriodTicks : f32,
    baseRadius : f32,
    shipCount : u32,
    axialSegments : u32,
    radialSegments : u32,
    selfRepulsion : f32,
    timeSeconds : f32,
};

struct ShipWave {
    uPos : f32,
    theta : f32,
    pressure : f32,
    freqRatio : f32,
    amplitude : f32,
    _pad0 : f32,
    _pad1 : f32,
    _pad2 : f32,
    _pad3 : vec4<f32>,
    _pad4 : vec4<f32>,
};

struct VertexOut {
    position : vec4<f32>,
    normal : vec4<f32>,
};

@group(0) @binding(0) var<uniform> u : WormholeUniforms;
@group(0) @binding(1) var<storage, read> ships : array<ShipWave>;
@group(0) @binding(2) var<storage, read_write> outVerts : array<VertexOut>;

fn cyclicPerlin12D(p : vec3<f32>, tick : f32, period : f32) -> f32 {
    let stepIdx = floor(max(0.0, tick) / max(1.0, period));
    let ang = (stepIdx % 12.0) * 0.5235987756;
    let c = cos(ang);
    let s = sin(ang);
    let q = vec3<f32>(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
    return sin(q.x * 1.7 + q.y * 0.9) * cos(q.z * 1.3 - q.y * 0.6);
}

@compute @workgroup_size(64, 1, 1)
fn cs_wormhole_wall(@builtin(global_invocation_id) gid : vec3<u32>) {
    let total = (u.axialSegments + 1u) * (u.radialSegments + 1u);
    let idx = gid.x;
    if (idx >= total) { return; }

    let stride = u.radialSegments + 1u;
    let j = idx / stride;
    let i = idx % stride;
    let uCoord = f32(j) / max(1.0, f32(u.axialSegments));
    let theta = (f32(i) / max(1.0, f32(u.radialSegments))) * 6.2831853;

    var r = u.baseRadius + cyclicPerlin12D(vec3<f32>(uCoord * 12.0, cos(theta), sin(theta)), u.tick, u.cyclePeriodTicks) * 2.5;
    let sc = min(u.shipCount, 32u);
    for (var sIdx : u32 = 0u; sIdx < sc; sIdx = sIdx + 1u) {
        let sw = ships[sIdx];
        let du = uCoord - sw.uPos;
        let dTheta = theta - sw.theta;
        let env = exp(-(du * du) * 140.0);
        r = r + env * sw.amplitude * sw.pressure * cos(dTheta * sw.freqRatio - u.timeSeconds * 4.0);
    }
    let nx = -cos(theta);
    let ny = -sin(theta);
    outVerts[idx].position = vec4<f32>(cos(theta) * r, sin(theta) * r, uCoord * 1000.0, 1.0);
    outVerts[idx].normal = vec4<f32>(nx, ny, 0.0, 0.0);
}
