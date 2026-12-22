// W2 — kinematics_pbd_field.wgsl
// Batched Jacobi Position-Based Dynamics for soft creatures (8–32 nodes each).
// One workgroup per creature (dispatch(entityCount, 1, 1)); one invocation per node.
// Jacobi (gather) formulation: no atomics, deterministic regardless of scheduling.

const MAX_NODES: u32 = 32u;
const MAX_CONSTRAINTS_PER_ENTITY: u32 = 96u;

struct SimUniforms {
    dt: f32,
    time: f32,
    iterations: u32,
    entityCount: u32,
    gravity: vec4<f32>,     // xyz, w = linear damping
    splineA: vec4<f32>,     // magnetic Verlet spline control points (Catmull-Rom), w = strength
    splineB: vec4<f32>,
    splineC: vec4<f32>,
    splineD: vec4<f32>,
    fin: vec4<f32>,         // piezo-fin: pulse frequency, phase per node, thrust, duty threshold
};

// Slot 0 (32 B), mirrors t13_abi::EntityPoseHeader
struct EntityPoseHeader {
    entityId: u32,
    nodeOffset: u32,
    nodeCount: u32,
    constraintOffset: u32,
    constraintCount: u32,
    flags: u32,           // bit0 = volume constraint, bit1 = spline follow, bit2 = fins
    restVolume: f32,
    stiffness: f32,       // Jacobi relaxation factor (0..1]
};

// Slot 1 (32 B), mirrors t13_abi::PbdNode
struct PbdNode {
    pos: vec4<f32>,       // xyz, w = inverse mass (0 = pinned)
    prev: vec4<f32>,      // xyz, w = collision radius
};

// 16 B, mirrors t13_abi::DistanceConstraint
struct DistanceConstraint {
    a: u32,               // local node indices within the entity
    b: u32,
    rest: f32,
    compliance: f32,
};

@group(0) @binding(0) var<uniform> sim: SimUniforms;
@group(0) @binding(1) var<storage, read> headers: array<EntityPoseHeader>;
@group(0) @binding(2) var<storage, read_write> nodes: array<PbdNode>;
@group(0) @binding(3) var<storage, read> constraints: array<DistanceConstraint>;
@group(0) @binding(4) var<storage, read_write> transforms: array<mat4x4<f32>>; // Slot 0 TransformMatrix (64 B)

var<workgroup> wPos: array<vec3<f32>, MAX_NODES>;
var<workgroup> wInvMass: array<f32, MAX_NODES>;
var<workgroup> wCentroid: vec3<f32>;
var<workgroup> wVolScale: f32;

fn catmullRom(p0: vec3<f32>, p1: vec3<f32>, p2: vec3<f32>, p3: vec3<f32>, t: f32) -> vec3<f32> {
    let t2 = t * t; let t3 = t2 * t;
    return 0.5 * ((2.0 * p1) + (-p0 + p2) * t + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3);
}

// Thread 0 computes centroid + volume ratio (mean radius^3 proxy). Sequential => deterministic.
fn computeShape(count: u32, restVolume: f32) {
    var c = vec3<f32>(0.0);
    for (var i = 0u; i < count; i++) { c += wPos[i]; }
    c /= f32(max(count, 1u));
    var meanR = 0.0;
    for (var i = 0u; i < count; i++) { meanR += length(wPos[i] - c); }
    meanR /= f32(max(count, 1u));
    let vol = (4.0 / 3.0) * 3.14159265 * meanR * meanR * meanR;
    wCentroid = c;
    wVolScale = select(1.0, pow(restVolume / max(vol, 1e-6), 1.0 / 3.0), restVolume > 0.0 && vol > 1e-6);
}

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
    // NOTE: no early return before barriers (workgroup-uniform control flow).
    let entityIndex = min(wg.x, max(sim.entityCount, 1u) - 1u);
    let hdr = headers[entityIndex];
    let count = min(hdr.nodeCount, MAX_NODES);
    let active = lid < count && wg.x < sim.entityCount;
    let gi = hdr.nodeOffset + lid;

    // 1) Verlet integration with external fields
    if (active) {
        let n = nodes[gi];
        let invM = n.pos.w;
        var x = n.pos.xyz;
        let v = (x - n.prev.xyz) * (1.0 - sim.gravity.w);
        var accel = sim.gravity.xyz;

        if ((hdr.flags & 2u) != 0u) {
            let t = f32(lid) / f32(max(count - 1u, 1u));
            let goal = catmullRom(sim.splineA.xyz, sim.splineB.xyz, sim.splineC.xyz, sim.splineD.xyz, t);
            accel += (goal - x) * sim.splineA.w;
        }
        if ((hdr.flags & 4u) != 0u) {
            let pulse = sin(sim.time * sim.fin.x + f32(lid) * sim.fin.y);
            if (pulse > sim.fin.w) {
                let fwd = select(vec3<f32>(0.0, 0.0, 1.0), normalize(transforms[entityIndex][2].xyz), length(transforms[entityIndex][2].xyz) > 1e-5);
                accel += fwd * sim.fin.z * pulse;
            }
        }
        if (invM > 0.0) { x = x + v + accel * sim.dt * sim.dt; }
        nodes[gi].prev = vec4<f32>(n.pos.xyz, n.prev.w);
        wPos[lid] = x;
        wInvMass[lid] = invM;
    }
    workgroupBarrier();

    // 2) Jacobi constraint iterations (gather per node)
    let cCount = min(hdr.constraintCount, MAX_CONSTRAINTS_PER_ENTITY);
    for (var it = 0u; it < sim.iterations; it++) {
        if (lid == 0u && (hdr.flags & 1u) != 0u) { computeShape(count, hdr.restVolume); }
        workgroupBarrier();

        var corr = vec3<f32>(0.0);
        var nCorr = 0.0;
        if (active && wInvMass[lid] > 0.0) {
            for (var c = 0u; c < cCount; c++) {
                let k = constraints[hdr.constraintOffset + c];
                if (k.a != lid && k.b != lid) { continue; }
                let other = select(k.a, k.b, k.a == lid);
                let d = wPos[lid] - wPos[other];
                let len = length(d);
                if (len < 1e-6) { continue; }
                let wSum = wInvMass[lid] + wInvMass[other];
                let alpha = k.compliance / (sim.dt * sim.dt);
                let lambda = (len - k.rest) / (wSum + alpha);
                corr -= (d / len) * lambda * wInvMass[lid];
                nCorr += 1.0;
            }
            if ((hdr.flags & 1u) != 0u) {
                let goal = wCentroid + (wPos[lid] - wCentroid) * wVolScale;
                corr += (goal - wPos[lid]);
                nCorr += 1.0;
            }
        }
        workgroupBarrier();
        if (active && nCorr > 0.0) {
            wPos[lid] += corr * (hdr.stiffness / nCorr) * 1.5; // over-relaxed Jacobi averaging
        }
        workgroupBarrier();
    }

    // 3) Write back + derive entity transform (centroid, forward = node0 -> node1)
    if (active) {
        nodes[gi].pos = vec4<f32>(wPos[lid], wInvMass[lid]);
    }
    if (lid == 0u && wg.x < sim.entityCount) {
        computeShape(count, 0.0);
        var fwd = vec3<f32>(0.0, 0.0, 1.0);
        if (count > 1u) {
            let d = wPos[0] - wPos[1];
            if (length(d) > 1e-6) { fwd = normalize(d); }
        }
        var up = vec3<f32>(0.0, 1.0, 0.0);
        if (abs(dot(up, fwd)) > 0.99) { up = vec3<f32>(1.0, 0.0, 0.0); }
        let right = normalize(cross(up, fwd));
        let realUp = cross(fwd, right);
        transforms[entityIndex] = mat4x4<f32>(
            vec4<f32>(right, 0.0), vec4<f32>(realUp, 0.0), vec4<f32>(fwd, 0.0), vec4<f32>(wCentroid, 1.0));
    }
}
