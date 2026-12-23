struct EntityPoseHeader {
    entityIdLo : u32,
    entityIdHi : u32,
    boneCount : u32,
    flags : u32,
    boundingCenter : vec3<f32>,
    boundingRadius : f32,
};

struct PbdNode {
    pos : vec4<f32>,
    vel : vec4<f32>,
};

@group(0) @binding(0) var<storage, read> poseHeader : EntityPoseHeader;
@group(0) @binding(1) var<storage, read_write> pbdNodes : array<PbdNode>;

@compute @workgroup_size(64, 1, 1)
fn cs_kinematics_pbd(@builtin(global_invocation_id) gid : vec3<u32>) {
    let idx = gid.x;
    if (idx >= arrayLength(&pbdNodes)) { return; }
    let dt = 0.016;
    var node = pbdNodes[idx];
    let toCenter = poseHeader.boundingCenter - node.pos.xyz;
    let spring = toCenter * 2.5;
    node.vel = vec4<f32>((node.vel.xyz + spring * dt) * 0.96, node.vel.w);
    node.pos = vec4<f32>(node.pos.xyz + node.vel.xyz * dt, node.pos.w);
    pbdNodes[idx] = node;
}
