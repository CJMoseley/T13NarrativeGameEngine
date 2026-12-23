struct Particle {
    posLife : vec4<f32>,
    velMax : vec4<f32>,
};
@group(0) @binding(0) var<storage, read_write> particles : array<Particle>;
@compute @workgroup_size(64, 1, 1)
fn cs_particle_pyro_sim(@builtin(global_invocation_id) gid : vec3<u32>) {
    let idx = gid.x;
    if (idx >= arrayLength(&particles)) { return; }
    var p = particles[idx];
    let dt = 0.016;
    if (p.posLife.w > 0.0) {
        p.posLife.w = max(0.0, p.posLife.w - dt);
        p.velMax.y = p.velMax.y - 9.81 * dt;
        p.posLife = vec4<f32>(p.posLife.xyz + p.velMax.xyz * dt, p.posLife.w);
        particles[idx] = p;
    }
}
