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

// ===========================================================================
// Wave 14 Production Depth Upgrades (14.1-14.4)
// ===========================================================================

// ---------------------------------------------------------------------------
// 14.1 (Prod): Multi-Chain Batch Evaluator (up to 128 simultaneous chains)
// ---------------------------------------------------------------------------
const MAX_BATCH_CHAINS: usize = 128;
const MAX_BATCH_SEGS: usize = 16;
// Descriptor stride 8: [x0, y0, z0, x1, y1, z1, jitter, segments]
static mut BATCH_CHAIN_DESCS: [f32; MAX_BATCH_CHAINS * 8] = [0.0; MAX_BATCH_CHAINS * 8];
static mut BATCH_CHAIN_VERTS: [f32; MAX_BATCH_CHAINS * MAX_BATCH_SEGS * 4] =
    [0.0; MAX_BATCH_CHAINS * MAX_BATCH_SEGS * 4];

#[no_mangle]
pub extern "C" fn t13_batch_chain_descs_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BATCH_CHAIN_DESCS) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_batch_chain_verts_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BATCH_CHAIN_VERTS) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_element_chain_eval_batch(chain_count: u32, seed: u64, time: f32) -> u32 {
    let count = (chain_count as usize).min(MAX_BATCH_CHAINS);
    let mut total_verts: u32 = 0;
    let time_bits = (time * 30.0) as u64;

    unsafe {
        for c in 0..count {
            let db = c * 8;
            let x0 = BATCH_CHAIN_DESCS[db];
            let y0 = BATCH_CHAIN_DESCS[db + 1];
            let z0 = BATCH_CHAIN_DESCS[db + 2];
            let x1 = BATCH_CHAIN_DESCS[db + 3];
            let y1 = BATCH_CHAIN_DESCS[db + 4];
            let z1 = BATCH_CHAIN_DESCS[db + 5];
            let jitter = BATCH_CHAIN_DESCS[db + 6];
            let segs = (BATCH_CHAIN_DESCS[db + 7] as usize).clamp(2, MAX_BATCH_SEGS);

            let mut rng = Xoshiro256ss::from_seed(seed ^ ((c as u64).wrapping_mul(0x9e3779b9)) ^ time_bits);
            let vb_base = c * MAX_BATCH_SEGS * 4;
            for i in 0..segs {
                let t = i as f32 / (segs - 1) as f32;
                let env = 4.0 * t * (1.0 - t);
                let jx = (rng.next_f32() * 2.0 - 1.0) * jitter * env;
                let jy = (rng.next_f32() * 2.0 - 1.0) * jitter * env;
                let jz = (rng.next_f32() * 2.0 - 1.0) * jitter * env;
                let vb = vb_base + i * 4;
                BATCH_CHAIN_VERTS[vb] = x0 + (x1 - x0) * t + jx;
                BATCH_CHAIN_VERTS[vb + 1] = y0 + (y1 - y0) * t + jy;
                BATCH_CHAIN_VERTS[vb + 2] = z0 + (z1 - z0) * t + jz;
                BATCH_CHAIN_VERTS[vb + 3] = t;
                total_verts += 1;
            }
        }
    }
    total_verts
}

// ---------------------------------------------------------------------------
// 14.2 (Prod): 3D Eulerian Volumetric Pyro/Smoke Grid (16x16x16)
// ---------------------------------------------------------------------------
const PYRO_DIM: usize = 16;
const PYRO_CELLS: usize = PYRO_DIM * PYRO_DIM * PYRO_DIM;

static mut PYRO_DENSITY: [f32; PYRO_CELLS] = [0.0; PYRO_CELLS];
static mut PYRO_TEMP: [f32; PYRO_CELLS] = [0.0; PYRO_CELLS];
static mut PYRO_TMP: [f32; PYRO_CELLS] = [0.0; PYRO_CELLS];

#[no_mangle]
pub extern "C" fn t13_pyro_density_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(PYRO_DENSITY) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_pyro_temp_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(PYRO_TEMP) as *mut f32
}

#[inline]
fn pyro_idx(x: usize, y: usize, z: usize) -> usize {
    z * (PYRO_DIM * PYRO_DIM) + y * PYRO_DIM + x
}

#[no_mangle]
pub extern "C" fn t13_pyro_inject_sphere(
    cx: f32,
    cy: f32,
    cz: f32,
    radius: f32,
    density: f32,
    temp: f32,
) -> u32 {
    if radius <= 0.0 {
        return 0;
    }
    let r2 = radius * radius;
    let mut injected: u32 = 0;
    unsafe {
        for z in 0..PYRO_DIM {
            for y in 0..PYRO_DIM {
                for x in 0..PYRO_DIM {
                    let dx = x as f32 + 0.5 - cx;
                    let dy = y as f32 + 0.5 - cy;
                    let dz = z as f32 + 0.5 - cz;
                    let d2 = dx * dx + dy * dy + dz * dz;
                    if d2 <= r2 {
                        let falloff = 1.0 - (d2.sqrt() / radius);
                        let idx = pyro_idx(x, y, z);
                        PYRO_DENSITY[idx] = (PYRO_DENSITY[idx] + density * falloff).clamp(0.0, 10.0);
                        PYRO_TEMP[idx] = (PYRO_TEMP[idx] + temp * falloff).clamp(0.0, 10.0);
                        injected += 1;
                    }
                }
            }
        }
    }
    injected
}

#[no_mangle]
pub extern "C" fn t13_pyro_step_buoyancy(dt: f32, buoyancy: f32, dissipation: f32) -> f32 {
    let keep = (1.0 - dissipation.clamp(0.0, 1.0) * dt).max(0.0);
    let lift = (buoyancy * dt).clamp(0.0, 1.0);
    let mut total_mass: f32 = 0.0;

    unsafe {
        for z in 0..PYRO_DIM {
            for y in 0..PYRO_DIM {
                for x in 0..PYRO_DIM {
                    let idx = pyro_idx(x, y, z);
                    let src_d = if y > 0 {
                        let below = pyro_idx(x, y - 1, z);
                        let w = (lift * (0.35 + PYRO_TEMP[below] * 0.2)).clamp(0.0, 0.85);
                        PYRO_DENSITY[idx] * (1.0 - w) + PYRO_DENSITY[below] * w
                    } else {
                        PYRO_DENSITY[idx] * (1.0 - lift * 0.35)
                    };
                    PYRO_TMP[idx] = (src_d * keep).max(0.0);
                }
            }
        }
        for i in 0..PYRO_CELLS {
            PYRO_DENSITY[i] = PYRO_TMP[i];
            PYRO_TEMP[i] = (PYRO_TEMP[i] * keep).max(0.0);
            total_mass += PYRO_DENSITY[i];
        }
    }
    total_mass
}

// ---------------------------------------------------------------------------
// 14.3 (Prod): Voronoi Brittle Fracture Shard Generator & Debris Ballistics
// ---------------------------------------------------------------------------
const MAX_SHARDS: usize = 64;
const SHARD_STRIDE: usize = 8; // [px, py, pz, mass, vx, vy, vz, spin]
static mut FRACTURE_SHARDS_BUF: [f32; MAX_SHARDS * SHARD_STRIDE] = [0.0; MAX_SHARDS * SHARD_STRIDE];

#[no_mangle]
pub extern "C" fn t13_fracture_shards_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(FRACTURE_SHARDS_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_voronoi_fracture_spawn(
    seed: u64,
    shard_count: u32,
    ix: f32,
    iy: f32,
    iz: f32,
    force: f32,
    brittleness: f32,
) -> u32 {
    let n = (shard_count as usize).min(MAX_SHARDS);
    let mut rng = Xoshiro256ss::from_seed(seed);
    let brit = brittleness.clamp(0.1, 2.0);
    unsafe {
        for i in 0..n {
            let theta = rng.next_f32() * core::f32::consts::TAU;
            let phi = rng.next_f32() * core::f32::consts::FRAC_PI_2;
            let spd = force * brit * (0.4 + rng.next_f32() * 0.8);
            let b = i * SHARD_STRIDE;
            FRACTURE_SHARDS_BUF[b] = ix + (rng.next_f32() - 0.5) * 0.3;
            FRACTURE_SHARDS_BUF[b + 1] = iy + 0.1 + rng.next_f32() * 0.2;
            FRACTURE_SHARDS_BUF[b + 2] = iz + (rng.next_f32() - 0.5) * 0.3;
            FRACTURE_SHARDS_BUF[b + 3] = (0.2 + rng.next_f32() * 0.8) / brit; // mass
            FRACTURE_SHARDS_BUF[b + 4] = theta.cos() * phi.cos() * spd;
            FRACTURE_SHARDS_BUF[b + 5] = phi.sin() * spd + 1.5;
            FRACTURE_SHARDS_BUF[b + 6] = theta.sin() * phi.cos() * spd;
            FRACTURE_SHARDS_BUF[b + 7] = (rng.next_f32() * 2.0 - 1.0) * 6.0 * brit;
        }
    }
    n as u32
}

#[no_mangle]
pub extern "C" fn t13_voronoi_shards_step(shard_count: u32, dt: f32, gravity: f32) -> u32 {
    let n = (shard_count as usize).min(MAX_SHARDS);
    let mut active: u32 = 0;
    unsafe {
        for i in 0..n {
            let b = i * SHARD_STRIDE;
            FRACTURE_SHARDS_BUF[b + 5] += gravity * dt;
            FRACTURE_SHARDS_BUF[b] += FRACTURE_SHARDS_BUF[b + 4] * dt;
            FRACTURE_SHARDS_BUF[b + 1] += FRACTURE_SHARDS_BUF[b + 5] * dt;
            FRACTURE_SHARDS_BUF[b + 2] += FRACTURE_SHARDS_BUF[b + 6] * dt;

            // Ground plane bounce at y = 0
            if FRACTURE_SHARDS_BUF[b + 1] < 0.0 {
                FRACTURE_SHARDS_BUF[b + 1] = 0.0;
                FRACTURE_SHARDS_BUF[b + 5] = -FRACTURE_SHARDS_BUF[b + 5] * 0.35;
                FRACTURE_SHARDS_BUF[b + 4] *= 0.72;
                FRACTURE_SHARDS_BUF[b + 6] *= 0.72;
                FRACTURE_SHARDS_BUF[b + 7] *= 0.75;
            }
            if FRACTURE_SHARDS_BUF[b + 3] > 0.0 {
                active += 1;
            }
        }
    }
    active
}

// ---------------------------------------------------------------------------
// 14.4 (Prod): Audio-Driven Viseme Classifier & Eye Saccade Driver
// ---------------------------------------------------------------------------
const MAX_VTUBER_AUDIO: usize = 512;
static mut AUDIO_FRAME_BUF: [f32; MAX_VTUBER_AUDIO] = [0.0; MAX_VTUBER_AUDIO];

#[no_mangle]
pub extern "C" fn t13_vtuber_audio_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(AUDIO_FRAME_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_vtuber_audio_to_viseme(sample_count: u32) -> u32 {
    let n = (sample_count as usize).min(MAX_VTUBER_AUDIO);
    if n == 0 {
        return 0;
    }
    let mut sum_sq = 0.0f32;
    let mut zc = 0u32;
    unsafe {
        let mut prev = AUDIO_FRAME_BUF[0];
        for i in 0..n {
            let s = AUDIO_FRAME_BUF[i];
            sum_sq += s * s;
            if (prev < 0.0 && s >= 0.0) || (prev >= 0.0 && s < 0.0) {
                zc += 1;
            }
            prev = s;
        }
    }
    let rms = (sum_sq / n as f32).sqrt();
    if rms < 0.02 {
        return 0; // neutral / silence
    }
    let zcr = zc as f32 / n as f32;
    if zcr < 0.05 {
        4 // O
    } else if zcr < 0.10 {
        5 // U
    } else if zcr < 0.16 {
        1 // A
    } else if zcr < 0.24 {
        2 // E
    } else {
        3 // I
    }
}

#[no_mangle]
pub extern "C" fn t13_vtuber_step_from_audio(
    sample_count: u32,
    emotion_id: u32,
    time_sec: f32,
    dt: f32,
) -> u32 {
    let n = (sample_count as usize).min(MAX_VTUBER_AUDIO);
    let viseme = t13_vtuber_audio_to_viseme(n as u32);
    let mut sum_sq = 0.0f32;
    unsafe {
        for i in 0..n {
            let s = AUDIO_FRAME_BUF[i];
            sum_sq += s * s;
        }
    }
    let rms = if n > 0 { (sum_sq / n as f32).sqrt() } else { 0.0 };
    let energy = (rms * 3.0).clamp(0.0, 1.0);
    t13_vtuber_viseme_step(viseme, emotion_id, energy, time_sec, dt);

    // Deterministic subtle eye saccades on ARKit eyeLook* indices [10..17]
    let sx = (time_sec * 0.7).sin() * 0.2;
    let sy = (time_sec * 1.13).cos() * 0.15;
    unsafe {
        BLENDSHAPES_BUF[10] = (-sy).max(0.0); // eyeLookDownLeft
        BLENDSHAPES_BUF[11] = (-sy).max(0.0); // eyeLookDownRight
        BLENDSHAPES_BUF[12] = sx.max(0.0);    // eyeLookInLeft
        BLENDSHAPES_BUF[13] = (-sx).max(0.0); // eyeLookInRight
        BLENDSHAPES_BUF[14] = (-sx).max(0.0); // eyeLookOutLeft
        BLENDSHAPES_BUF[15] = sx.max(0.0);    // eyeLookOutRight
        BLENDSHAPES_BUF[16] = sy.max(0.0);    // eyeLookUpLeft
        BLENDSHAPES_BUF[17] = sy.max(0.0);    // eyeLookUpRight
    }
    viseme
}
