//! T13NE VFX, Fracture & 52-Blendshape V-Tuber Portrait WASM Kernel (Wave 14: 14.1-14.4).
//! Zero external crates.io dependencies.

use t13_abi::Xoshiro256ss;

// ---------------------------------------------------------------------------
// 14.1: Element Chain Evaluator (Wormholes, Lightning Arcs, Rivers, Beams)
// ---------------------------------------------------------------------------
const MAX_CHAIN_SEGMENTS: usize = 256;
// Each vertex = (x, y, z, width_or_u)
static mut CHAIN_VERTS_BUF: [f32; MAX_CHAIN_SEGMENTS * 4] = [0.0; MAX_CHAIN_SEGMENTS * 4];

#[no_mangle]
pub extern "C" fn t13_chain_verts_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(CHAIN_VERTS_BUF) as *mut f32
}

/// Evaluate a deterministic jagged/curved element chain between `(x0,y0,z0)` and `(x1,y1,z1)`.
/// Returns the number of generated vertices.
#[no_mangle]
pub extern "C" fn t13_element_chain_eval(
    seed: u64,
    segments: u32,
    x0: f32,
    y0: f32,
    z0: f32,
    x1: f32,
    y1: f32,
    z1: f32,
    jitter: f32,
    time: f32,
) -> u32 {
    let n = (segments as usize).max(2).min(MAX_CHAIN_SEGMENTS);
    let mut rng = Xoshiro256ss::from_seed(seed ^ ((time * 30.0) as u64));
    unsafe {
        for i in 0..n {
            let t = i as f32 / (n - 1) as f32;
            let env = 4.0 * t * (1.0 - t); // zero displacement at endpoints
            let jx = (rng.next_f32() * 2.0 - 1.0) * jitter * env;
            let jy = (rng.next_f32() * 2.0 - 1.0) * jitter * env;
            let jz = (rng.next_f32() * 2.0 - 1.0) * jitter * env;
            let b = i * 4;
            CHAIN_VERTS_BUF[b] = x0 + (x1 - x0) * t + jx;
            CHAIN_VERTS_BUF[b + 1] = y0 + (y1 - y0) * t + jy;
            CHAIN_VERTS_BUF[b + 2] = z0 + (z1 - z0) * t + jz;
            CHAIN_VERTS_BUF[b + 3] = t;
        }
    }
    n as u32
}

// ---------------------------------------------------------------------------
// 14.2: Particle Fountain & Pyro Stepper (Structure-of-Arrays packed stride 8)
// ---------------------------------------------------------------------------
const MAX_PARTICLES: usize = 1024;
const PARTICLE_STRIDE: usize = 8; // [px, py, pz, life, vx, vy, vz, max_life]
static mut PARTICLES_BUF: [f32; MAX_PARTICLES * PARTICLE_STRIDE] =
    [0.0; MAX_PARTICLES * PARTICLE_STRIDE];

#[no_mangle]
pub extern "C" fn t13_particles_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(PARTICLES_BUF) as *mut f32
}

/// Step `count` particles forward by `dt` with gravity and radial drag.
/// Returns the number of alive particles after the step.
#[no_mangle]
pub extern "C" fn t13_particle_fountain_step(
    count: u32,
    dt: f32,
    gravity: f32,
    drag: f32,
) -> u32 {
    let n = (count as usize).min(MAX_PARTICLES);
    let damp = (1.0 - drag.clamp(0.0, 1.0) * dt).max(0.0);
    let mut alive: u32 = 0;
    unsafe {
        for i in 0..n {
            let b = i * PARTICLE_STRIDE;
            let life = PARTICLES_BUF[b + 3] - dt;
            if life <= 0.0 {
                PARTICLES_BUF[b + 3] = 0.0;
                continue;
            }
            PARTICLES_BUF[b + 3] = life;
            let vx = PARTICLES_BUF[b + 4] * damp;
            let vy = (PARTICLES_BUF[b + 5] + gravity * dt) * damp;
            let vz = PARTICLES_BUF[b + 6] * damp;
            PARTICLES_BUF[b + 4] = vx;
            PARTICLES_BUF[b + 5] = vy;
            PARTICLES_BUF[b + 6] = vz;
            PARTICLES_BUF[b] += vx * dt;
            PARTICLES_BUF[b + 1] += vy * dt;
            PARTICLES_BUF[b + 2] += vz * dt;
            alive += 1;
        }
    }
    alive
}

// ---------------------------------------------------------------------------
// 14.3: Mesh Fracture / Dent Impact Deformer
// ---------------------------------------------------------------------------
const MAX_FRACTURE_VERTS: usize = 512;
// Each vertex = (x, y, z)
static mut FRACTURE_VERTS_BUF: [f32; MAX_FRACTURE_VERTS * 3] = [0.0; MAX_FRACTURE_VERTS * 3];

#[no_mangle]
pub extern "C" fn t13_fracture_verts_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(FRACTURE_VERTS_BUF) as *mut f32
}

/// Apply a radial dent/impact deformation to `vert_count` vertices inside `FRACTURE_VERTS_BUF`.
/// Returns the number of vertices displaced.
#[no_mangle]
pub extern "C" fn t13_mesh_fracture_impact(
    vert_count: u32,
    ix: f32,
    iy: f32,
    iz: f32,
    radius: f32,
    force: f32,
) -> u32 {
    let n = (vert_count as usize).min(MAX_FRACTURE_VERTS);
    if radius <= 0.0 {
        return 0;
    }
    let r2 = radius * radius;
    let mut displaced: u32 = 0;
    unsafe {
        for i in 0..n {
            let b = i * 3;
            let dx = FRACTURE_VERTS_BUF[b] - ix;
            let dy = FRACTURE_VERTS_BUF[b + 1] - iy;
            let dz = FRACTURE_VERTS_BUF[b + 2] - iz;
            let d2 = dx * dx + dy * dy + dz * dz;
            if d2 < r2 {
                let d = d2.sqrt().max(1e-5);
                let falloff = 1.0 - (d / radius);
                let push = -force * falloff * falloff;
                FRACTURE_VERTS_BUF[b] += (dx / d) * push;
                FRACTURE_VERTS_BUF[b + 1] += (dy / d) * push;
                FRACTURE_VERTS_BUF[b + 2] += (dz / d) * push;
                displaced += 1;
            }
        }
    }
    displaced
}

// ---------------------------------------------------------------------------
// 14.4: 52-Blendshape ARKit V-Tuber Portrait Viseme & Emotion Stepper
// ---------------------------------------------------------------------------
const BLENDSHAPE_COUNT: usize = 52;
static mut BLENDSHAPES_BUF: [f32; BLENDSHAPE_COUNT] = [0.0; BLENDSHAPE_COUNT];

#[no_mangle]
pub extern "C" fn t13_blendshapes_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BLENDSHAPES_BUF) as *mut f32
}

/// Update 52 ARKit blendshape weights for lip-sync viseme, emotion, blink, and eye saccade.
/// `viseme_id`: 0=neutral, 1=A, 2=E, 3=I, 4=O, 5=U.
/// `emotion_id`: 0=neutral, 1=joy, 2=anger, 3=sorrow, 4=surprise.
#[no_mangle]
pub extern "C" fn t13_vtuber_viseme_step(
    viseme_id: u32,
    emotion_id: u32,
    energy: f32,
    time_sec: f32,
    dt: f32,
) -> u32 {
    let e = energy.clamp(0.0, 1.0);
    let lerp_k = (dt * 14.0).clamp(0.0, 1.0);
    let mut target = [0.0f32; BLENDSHAPE_COUNT];

    // Viseme -> jawOpen (25), mouthFunnel (26), mouthPucker (27), mouthSmileL/R (36,37)
    match viseme_id {
        1 => { target[25] = 0.85 * e; }                                  // A
        2 => { target[25] = 0.45 * e; target[36] = 0.35 * e; target[37] = 0.35 * e; } // E
        3 => { target[25] = 0.20 * e; target[36] = 0.55 * e; target[37] = 0.55 * e; } // I
        4 => { target[25] = 0.70 * e; target[26] = 0.75 * e; }           // O
        5 => { target[25] = 0.25 * e; target[27] = 0.85 * e; }           // U
        _ => {}
    }

    // Emotion overlays
    match emotion_id {
        1 => { target[36] = target[36].max(0.8); target[37] = target[37].max(0.8); target[12] = 0.4; target[13] = 0.4; } // joy
        2 => { target[0] = 0.8; target[1] = 0.8; target[38] = 0.5; target[39] = 0.5; }                                   // anger
        3 => { target[2] = 0.7; target[38] = 0.65; target[39] = 0.65; }                                                  // sorrow
        4 => { target[2] = 0.85; target[3] = 0.85; target[4] = 0.85; target[25] = target[25].max(0.6); }                 // surprise
        _ => {}
    }

    // Periodic deterministic blink (eyeBlinkLeft=9, eyeBlinkRight=10)
    let blink_phase = time_sec % 3.7;
    if blink_phase > 3.55 {
        let b = ((blink_phase - 3.55) / 0.15).clamp(0.0, 1.0);
        let w = if b < 0.5 { b * 2.0 } else { (1.0 - b) * 2.0 };
        target[9] = target[9].max(w);
        target[10] = target[10].max(w);
    }

    // Smoothly interpolate toward target
    unsafe {
        for i in 0..BLENDSHAPE_COUNT {
            BLENDSHAPES_BUF[i] += (target[i] - BLENDSHAPES_BUF[i]) * lerp_k;
        }
    }
    BLENDSHAPE_COUNT as u32
}
