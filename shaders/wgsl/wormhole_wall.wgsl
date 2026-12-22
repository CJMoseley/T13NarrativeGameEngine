// W1 — wormhole_wall.wgsl
// GPU port of the WormholeRaceScene wall deformation (replaces the JS CPU vertex loop and the
// `wallUpdateFrames: 6` throttle). One invocation per tube vertex, every frame.
//
// Noise is a bit-exact structural port of CyclicPerlin12D (src/t13ne/procgen/galaxy/WormholeEnvironment.js):
// same permutation table (uploaded as `perm`), same fade/grad3/lerp, same 12D cyclic rotation stepping
// every `cyclePeriodTicks` (default 23) ticks.

struct Uniforms {
    tick: u32,
    shipCount: u32,
    ringCount: u32,
    radialSegments: u32,
    time: f32,
    baseRadius: f32,
    noiseAmplitude: f32,
    noiseScale: f32,
    cyclePeriodTicks: u32,
    waveDamping: f32,
    tubeLength: f32,
    repulsionSoftness: f32,
};

// 64 bytes, mirrors t13_abi::ShipState
struct ShipState {
    position: vec4<f32>, // xyz world, w = progress along tube [0,1]
    velocity: vec4<f32>, // xyz world, w = mass
    wave: vec4<f32>,     // amplitude, spatial frequency, temporal phase, harmonic count
    contact: vec4<f32>,  // contact angle (rad), contact depth, bulge radius, reserved
};

// 48 bytes per ring: parallel-transport frame of the centreline
struct RingFrame {
    center: vec4<f32>,   // xyz, w = s (normalised arc length)
    normal: vec4<f32>,   // xyz, w = radius scale (funnel flare)
    binormal: vec4<f32>, // xyz, w = max radius allowed by non-adjacent self-repulsion clearance
};

// 32 bytes, mirrors t13_abi::WallVertex. Buffer usage: STORAGE | VERTEX
struct VertexOut {
    position: vec4<f32>,
    normal: vec4<f32>,   // xyz normal, w = displacement (for shading)
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<storage, read> ships: array<ShipState, 32>;
@group(0) @binding(2) var<storage, read> perm: array<u32, 512>;
@group(0) @binding(3) var<storage, read> frames: array<RingFrame>;
@group(0) @binding(4) var<storage, read_write> vertices: array<VertexOut>;

const TAU: f32 = 6.283185307179586;
const PI: f32 = 3.141592653589793;

fn fade(t: f32) -> f32 { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

fn grad3(hash: u32, x: f32, y: f32, z: f32) -> f32 {
    let h = hash & 15u;
    let uu = select(y, x, h < 8u);
    let vv = select(select(z, x, h == 12u || h == 14u), y, h < 4u);
    return select(-uu, uu, (h & 1u) == 0u) + select(-vv, vv, (h & 2u) == 0u);
}

fn noise3(x: f32, y: f32, z: f32) -> f32 {
    let fx = floor(x); let fy = floor(y); let fz = floor(z);
    let X = u32(i32(fx) & 255); let Y = u32(i32(fy) & 255); let Z = u32(i32(fz) & 255);
    let xf = x - fx; let yf = y - fy; let zf = z - fz;
    let uu = fade(xf); let vv = fade(yf); let ww = fade(zf);
    let A = perm[X] + Y; let AA = perm[A] + Z; let AB = perm[A + 1u] + Z;
    let B = perm[X + 1u] + Y; let BA = perm[B] + Z; let BB = perm[B + 1u] + Z;
    return mix(
        mix(mix(grad3(perm[AA], xf, yf, zf), grad3(perm[BA], xf - 1.0, yf, zf), uu),
            mix(grad3(perm[AB], xf, yf - 1.0, zf), grad3(perm[BB], xf - 1.0, yf - 1.0, zf), uu), vv),
        mix(mix(grad3(perm[AA + 1u], xf, yf, zf - 1.0), grad3(perm[BA + 1u], xf - 1.0, yf, zf - 1.0), uu),
            mix(grad3(perm[AB + 1u], xf, yf - 1.0, zf - 1.0), grad3(perm[BB + 1u], xf - 1.0, yf - 1.0, zf - 1.0), uu), vv),
        ww);
}

fn sample12DCycled(p: vec3<f32>, tick: u32) -> f32 {
    let cycleStep = tick / max(1u, u.cyclePeriodTicks);
    let dimA = f32(cycleStep % 12u);
    let dimB = f32((cycleStep + 4u) % 12u);
    let dimC = f32((cycleStep + 7u) % 12u);
    let angleA = (dimA / 12.0) * TAU;
    let angleB = (dimB / 12.0) * TAU;
    let phaseOffset = (dimC / 12.0) * 19.37;
    let cA = cos(angleA); let sA = sin(angleA);
    let cB = cos(angleB); let sB = sin(angleB);
    let xz = p.x * sA + p.z * cA;
    let rx = p.x * cA - p.z * sA + phaseOffset;
    let ry = p.y * cB + xz * sB;
    let rz = -p.y * sB + xz * cB + f32(cycleStep) * 0.13;
    return noise3(rx, ry, rz);
}

fn wrapAngle(a: f32) -> f32 { return a - TAU * floor((a + PI) / TAU); }

// Polynomial smooth-min used for self-repulsion clamping (keeps normals continuous).
fn smin(a: f32, b: f32, k: f32) -> f32 {
    let h = clamp(0.5 + 0.5 * (b - a) / max(k, 1e-4), 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}

// Radial displacement field r(ring, theta). Pure function of (frame, theta, time) => analytic normals by differentiation.
fn radiusAt(ring: u32, theta: f32, dir: vec3<f32>) -> f32 {
    let f = frames[ring];
    let s = f.center.w;
    var r = u.baseRadius * f.normal.w;

    // 23-tick 12D-cycled Perlin realspace shear
    let np = (f.center.xyz + dir * r) * u.noiseScale;
    r += sample12DCycled(np, u.tick) * u.noiseAmplitude;

    // Multi-ship "guitar string" standing waves + contact bulge / opposite-node reaction
    let n = min(u.shipCount, 32u);
    for (var k = 0u; k < n; k++) {
        let sh = ships[k];
        let ds = (s - sh.position.w) * u.tubeLength;
        let envelope = exp(-abs(ds) * u.waveDamping);
        let harmonics = u32(clamp(sh.wave.w, 1.0, 8.0));
        var wave = 0.0;
        for (var h = 1u; h <= harmonics; h++) {
            let hf = f32(h);
            wave += sin(hf * sh.wave.y * ds) * cos(hf * sh.wave.y * u.time + sh.wave.z) / hf;
        }
        r += sh.wave.x * envelope * wave;

        let bulgeR = max(sh.contact.z, 1e-3);
        let axial = exp(-(ds * ds) / (bulgeR * bulgeR));
        let dA = wrapAngle(theta - sh.contact.x);
        let dO = wrapAngle(theta - sh.contact.x - PI);
        r += sh.contact.y * axial * (exp(-dA * dA * 8.0) - 0.5 * exp(-dO * dO * 8.0));
    }

    // Self-repulsion: never exceed the clearance to non-adjacent tube sections
    return smin(r, f.binormal.w, u.repulsionSoftness);
}

fn surfacePoint(ring: u32, theta: f32) -> vec3<f32> {
    let f = frames[ring];
    let dir = cos(theta) * f.normal.xyz + sin(theta) * f.binormal.xyz;
    return f.center.xyz + dir * radiusAt(ring, theta, dir);
}

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let segs = u.radialSegments;
    let total = u.ringCount * segs;
    let idx = gid.x;
    if (idx >= total) { return; }

    let ring = idx / segs;
    let seg = idx % segs;
    let theta = (f32(seg) / f32(segs)) * TAU;
    let dTheta = TAU / f32(segs) * 0.25;

    let f = frames[ring];
    let dir = cos(theta) * f.normal.xyz + sin(theta) * f.binormal.xyz;
    let r = radiusAt(ring, theta, dir);
    let p = f.center.xyz + dir * r;

    // Tangents of the analytic displacement field
    let tTheta = surfacePoint(ring, theta + dTheta) - surfacePoint(ring, theta - dTheta);
    let r0 = select(ring - 1u, ring, ring == 0u);
    let r1 = min(ring + 1u, u.ringCount - 1u);
    let tAxial = surfacePoint(r1, theta) - surfacePoint(r0, theta);
    var nrm = cross(tAxial, tTheta);
    let len = length(nrm);
    nrm = select(-dir, nrm / len, len > 1e-6);
    // Wall faces inward (ships fly inside the tube)
    if (dot(nrm, dir) > 0.0) { nrm = -nrm; }

    vertices[idx].position = vec4<f32>(p, 1.0);
    vertices[idx].normal = vec4<f32>(nrm, r - u.baseRadius * f.normal.w);
}
