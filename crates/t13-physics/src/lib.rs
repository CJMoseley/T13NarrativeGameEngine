//! T13 NGE Author 2.0 Unified 3D + 2D Deterministic Rust Physics Engine (Wave 17).
//! Zero external crates.io dependencies.
//!
//! Includes:
//!   - 17.1: 3D & 2D rigid bodies, pairwise sphere/circle collisions, raycasts, shapecasts, kinematic move
//!   - 17.2: 6-DOF vehicle/flight, spline-tube wall constraint, harmonic shield wave response, tethers/harpoons
//!   - 17.3: Lock, Bake, Portal, and Pocket (non-Euclidean interior) primitives
//!   - 17.11-17.12: Universal Lorentzian Cl(1,3) Predictive Field Engine & 24-Facet Bridge
//!   - 17.13: Sovereign Pure-Rust Rigid-Body Core (Quat, BVH, Sphere/Box/Capsule, Sleep)

pub mod cl13;
pub mod rigid_body;

pub use cl13::*;
pub use rigid_body::*;

const MAX_BODIES: usize = 1024;
const MAX_TETHERS: usize = 256;
const MAX_PORTALS: usize = 32;
const MAX_POCKETS: usize = 16;

// Body flag bits
const FLAG_ALIVE: u32 = 1 << 0;
const FLAG_2D: u32 = 1 << 1;
#[allow(dead_code)]
const FLAG_KINEMATIC: u32 = 1 << 2;
const FLAG_STATIC: u32 = 1 << 3;
const FLAG_BAKED: u32 = 1 << 4;

static mut BODY_POS: [f32; MAX_BODIES * 3] = [0.0; MAX_BODIES * 3];
static mut BODY_VEL: [f32; MAX_BODIES * 3] = [0.0; MAX_BODIES * 3];
static mut BODY_RADIUS: [f32; MAX_BODIES] = [0.5; MAX_BODIES];
static mut BODY_INV_MASS: [f32; MAX_BODIES] = [1.0; MAX_BODIES];
static mut BODY_RESTITUTION: [f32; MAX_BODIES] = [0.4; MAX_BODIES];
static mut BODY_FLAGS: [u32; MAX_BODIES] = [0; MAX_BODIES];

static mut RAY_HIT_OUT: [f32; 7] = [0.0; 7]; // [t, hx, hy, hz, nx, ny, nz]
static mut OVERLAP_OUT: [u32; MAX_BODIES] = [0; MAX_BODIES];

// Tether: [body_a, body_b, rest_len, stiffness, damping, active]
static mut TETHER_BODIES: [u32; MAX_TETHERS * 2] = [0; MAX_TETHERS * 2];
static mut TETHER_PARAMS: [f32; MAX_TETHERS * 3] = [0.0; MAX_TETHERS * 3];
static mut TETHER_ACTIVE: [u8; MAX_TETHERS] = [0; MAX_TETHERS];

// Portal: [ax, ay, az, radius, bx, by, bz]
static mut PORTAL_DATA: [f32; MAX_PORTALS * 7] = [0.0; MAX_PORTALS * 7];
static mut PORTAL_ACTIVE: [u8; MAX_PORTALS] = [0; MAX_PORTALS];

// Pocket: [ext_x, ext_y, ext_z, ext_r, scale_ratio]
static mut POCKET_DATA: [f32; MAX_POCKETS * 5] = [0.0; MAX_POCKETS * 5];
static mut POCKET_ACTIVE: [u8; MAX_POCKETS] = [0; MAX_POCKETS];

#[no_mangle]
pub extern "C" fn t13_phys_reset() {
    unsafe {
        BODY_POS = [0.0; MAX_BODIES * 3];
        BODY_VEL = [0.0; MAX_BODIES * 3];
        BODY_RADIUS = [0.5; MAX_BODIES];
        BODY_INV_MASS = [1.0; MAX_BODIES];
        BODY_RESTITUTION = [0.4; MAX_BODIES];
        BODY_FLAGS = [0; MAX_BODIES];
        TETHER_ACTIVE = [0; MAX_TETHERS];
        PORTAL_ACTIVE = [0; MAX_PORTALS];
        POCKET_ACTIVE = [0; MAX_POCKETS];
    }
}

#[no_mangle]
pub extern "C" fn t13_phys_pos_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BODY_POS) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_phys_vel_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BODY_VEL) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_phys_flags_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(BODY_FLAGS) as *mut u32
}

#[no_mangle]
pub extern "C" fn t13_phys_ray_hit_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(RAY_HIT_OUT) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_phys_overlap_out_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(OVERLAP_OUT) as *mut u32
}

#[no_mangle]
pub extern "C" fn t13_phys_add_body(
    x: f32,
    y: f32,
    z: f32,
    radius: f32,
    mass: f32,
    restitution: f32,
    flags: u32,
) -> u32 {
    unsafe {
        for i in 0..MAX_BODIES {
            if (BODY_FLAGS[i] & FLAG_ALIVE) == 0 {
                let b = i * 3;
                BODY_POS[b] = x;
                BODY_POS[b + 1] = y;
                BODY_POS[b + 2] = z;
                BODY_VEL[b] = 0.0;
                BODY_VEL[b + 1] = 0.0;
                BODY_VEL[b + 2] = 0.0;
                BODY_RADIUS[i] = radius.max(0.01);
                BODY_RESTITUTION[i] = restitution.clamp(0.0, 1.0);
                let mut f = flags | FLAG_ALIVE;
                if mass <= 0.0 || (f & FLAG_STATIC) != 0 {
                    BODY_INV_MASS[i] = 0.0;
                    f |= FLAG_STATIC;
                } else {
                    BODY_INV_MASS[i] = 1.0 / mass;
                }
                BODY_FLAGS[i] = f;
                return i as u32;
            }
        }
    }
    u32::MAX
}

#[no_mangle]
pub extern "C" fn t13_phys_remove_body(id: u32) -> u32 {
    let i = id as usize;
    unsafe {
        if i < MAX_BODIES && (BODY_FLAGS[i] & FLAG_ALIVE) != 0 {
            BODY_FLAGS[i] = 0;
            return 1;
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn t13_phys_body_count() -> u32 {
    let mut c = 0u32;
    unsafe {
        for i in 0..MAX_BODIES {
            if (BODY_FLAGS[i] & FLAG_ALIVE) != 0 {
                c += 1;
            }
        }
    }
    c
}

#[no_mangle]
pub extern "C" fn t13_phys_apply_impulse(id: u32, ix: f32, iy: f32, iz: f32) -> u32 {
    let i = id as usize;
    unsafe {
        if i < MAX_BODIES && (BODY_FLAGS[i] & FLAG_ALIVE) != 0 && (BODY_FLAGS[i] & FLAG_STATIC) == 0 {
            let im = BODY_INV_MASS[i];
            let b = i * 3;
            BODY_VEL[b] += ix * im;
            BODY_VEL[b + 1] += iy * im;
            BODY_VEL[b + 2] += iz * im;
            return 1;
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn t13_phys_set_velocity(id: u32, vx: f32, vy: f32, vz: f32) -> u32 {
    let i = id as usize;
    unsafe {
        if i < MAX_BODIES && (BODY_FLAGS[i] & FLAG_ALIVE) != 0 && (BODY_FLAGS[i] & FLAG_STATIC) == 0 {
            let b = i * 3;
            BODY_VEL[b] = vx;
            BODY_VEL[b + 1] = vy;
            BODY_VEL[b + 2] = vz;
            return 1;
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn t13_phys_step_3d(dt: f32, gx: f32, gy: f32, gz: f32, ground_y: f32) -> u32 {
    let mut collisions = 0u32;
    unsafe {
        for i in 0..MAX_BODIES {
            let f = BODY_FLAGS[i];
            if (f & FLAG_ALIVE) == 0 || (f & FLAG_STATIC) != 0 || (f & FLAG_2D) != 0 {
                continue;
            }
            let b = i * 3;
            BODY_VEL[b] += gx * dt;
            BODY_VEL[b + 1] += gy * dt;
            BODY_VEL[b + 2] += gz * dt;
            BODY_POS[b] += BODY_VEL[b] * dt;
            BODY_POS[b + 1] += BODY_VEL[b + 1] * dt;
            BODY_POS[b + 2] += BODY_VEL[b + 2] * dt;

            let min_y = ground_y + BODY_RADIUS[i];
            if BODY_POS[b + 1] < min_y {
                BODY_POS[b + 1] = min_y;
                if BODY_VEL[b + 1] < 0.0 {
                    BODY_VEL[b + 1] = -BODY_VEL[b + 1] * BODY_RESTITUTION[i];
                }
                collisions += 1;
            }
        }

        for i in 0..MAX_BODIES {
            let fi = BODY_FLAGS[i];
            if (fi & FLAG_ALIVE) == 0 || (fi & FLAG_2D) != 0 {
                continue;
            }
            let bi = i * 3;
            for j in (i + 1)..MAX_BODIES {
                let fj = BODY_FLAGS[j];
                if (fj & FLAG_ALIVE) == 0 || (fj & FLAG_2D) != 0 {
                    continue;
                }
                let im_sum = BODY_INV_MASS[i] + BODY_INV_MASS[j];
                if im_sum == 0.0 {
                    continue;
                }
                let bj = j * 3;
                let dx = BODY_POS[bj] - BODY_POS[bi];
                let dy = BODY_POS[bj + 1] - BODY_POS[bi + 1];
                let dz = BODY_POS[bj + 2] - BODY_POS[bi + 2];
                let min_d = BODY_RADIUS[i] + BODY_RADIUS[j];
                let d2 = dx * dx + dy * dy + dz * dz;
                if d2 < min_d * min_d {
                    let d = d2.sqrt().max(1e-5);
                    let nx = dx / d;
                    let ny = dy / d;
                    let nz = dz / d;
                    let pen = min_d - d;
                    let corr = pen / im_sum;
                    BODY_POS[bi] -= nx * corr * BODY_INV_MASS[i];
                    BODY_POS[bi + 1] -= ny * corr * BODY_INV_MASS[i];
                    BODY_POS[bi + 2] -= nz * corr * BODY_INV_MASS[i];
                    BODY_POS[bj] += nx * corr * BODY_INV_MASS[j];
                    BODY_POS[bj + 1] += ny * corr * BODY_INV_MASS[j];
                    BODY_POS[bj + 2] += nz * corr * BODY_INV_MASS[j];

                    let rvx = BODY_VEL[bj] - BODY_VEL[bi];
                    let rvy = BODY_VEL[bj + 1] - BODY_VEL[bi + 1];
                    let rvz = BODY_VEL[bj + 2] - BODY_VEL[bi + 2];
                    let vn = rvx * nx + rvy * ny + rvz * nz;
                    if vn < 0.0 {
                        let e = BODY_RESTITUTION[i].min(BODY_RESTITUTION[j]);
                        let jimp = -(1.0 + e) * vn / im_sum;
                        BODY_VEL[bi] -= nx * jimp * BODY_INV_MASS[i];
                        BODY_VEL[bi + 1] -= ny * jimp * BODY_INV_MASS[i];
                        BODY_VEL[bi + 2] -= nz * jimp * BODY_INV_MASS[i];
                        BODY_VEL[bj] += nx * jimp * BODY_INV_MASS[j];
                        BODY_VEL[bj + 1] += ny * jimp * BODY_INV_MASS[j];
                        BODY_VEL[bj + 2] += nz * jimp * BODY_INV_MASS[j];
                    }
                    collisions += 1;
                }
            }
        }
    }
    collisions
}

#[no_mangle]
pub extern "C" fn t13_phys_step_2d(dt: f32, gx: f32, gy: f32, bounds_w: f32, bounds_h: f32) -> u32 {
    let mut collisions = 0u32;
    let hw = bounds_w.max(1.0) * 0.5;
    let hh = bounds_h.max(1.0) * 0.5;
    unsafe {
        for i in 0..MAX_BODIES {
            let f = BODY_FLAGS[i];
            if (f & FLAG_ALIVE) == 0 || (f & FLAG_2D) == 0 || (f & FLAG_STATIC) != 0 {
                continue;
            }
            let b = i * 3;
            let r = BODY_RADIUS[i];
            BODY_VEL[b] += gx * dt;
            BODY_VEL[b + 1] += gy * dt;
            BODY_POS[b] += BODY_VEL[b] * dt;
            BODY_POS[b + 1] += BODY_VEL[b + 1] * dt;
            BODY_POS[b + 2] = 0.0;

            let e = BODY_RESTITUTION[i];
            if BODY_POS[b] < -hw + r { BODY_POS[b] = -hw + r; BODY_VEL[b] = BODY_VEL[b].abs() * e; collisions += 1; }
            if BODY_POS[b] > hw - r { BODY_POS[b] = hw - r; BODY_VEL[b] = -BODY_VEL[b].abs() * e; collisions += 1; }
            if BODY_POS[b + 1] < -hh + r { BODY_POS[b + 1] = -hh + r; BODY_VEL[b + 1] = BODY_VEL[b + 1].abs() * e; collisions += 1; }
            if BODY_POS[b + 1] > hh - r { BODY_POS[b + 1] = hh - r; BODY_VEL[b + 1] = -BODY_VEL[b + 1].abs() * e; collisions += 1; }
        }
    }
    collisions
}

#[no_mangle]
pub extern "C" fn t13_phys_raycast(
    ox: f32,
    oy: f32,
    oz: f32,
    dx: f32,
    dy: f32,
    dz: f32,
    max_dist: f32,
) -> i32 {
    let dl = (dx * dx + dy * dy + dz * dz).sqrt();
    if dl < 1e-6 {
        return -1;
    }
    let rx = dx / dl;
    let ry = dy / dl;
    let rz = dz / dl;
    let mut best_t = max_dist;
    let mut best_id: i32 = -1;

    unsafe {
        for i in 0..MAX_BODIES {
            if (BODY_FLAGS[i] & FLAG_ALIVE) == 0 {
                continue;
            }
            let b = i * 3;
            let ocx = ox - BODY_POS[b];
            let ocy = oy - BODY_POS[b + 1];
            let ocz = oz - BODY_POS[b + 2];
            let r = BODY_RADIUS[i];
            let half_b = ocx * rx + ocy * ry + ocz * rz;
            let c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
            let disc = half_b * half_b - c;
            if disc >= 0.0 {
                let t = -half_b - disc.sqrt();
                if t >= 0.0 && t < best_t {
                    best_t = t;
                    best_id = i as i32;
                    let hx = ox + rx * t;
                    let hy = oy + ry * t;
                    let hz = oz + rz * t;
                    RAY_HIT_OUT[0] = t;
                    RAY_HIT_OUT[1] = hx;
                    RAY_HIT_OUT[2] = hy;
                    RAY_HIT_OUT[3] = hz;
                    RAY_HIT_OUT[4] = (hx - BODY_POS[b]) / r;
                    RAY_HIT_OUT[5] = (hy - BODY_POS[b + 1]) / r;
                    RAY_HIT_OUT[6] = (hz - BODY_POS[b + 2]) / r;
                }
            }
        }
    }
    best_id
}

#[no_mangle]
pub extern "C" fn t13_phys_shapecast_sphere(cx: f32, cy: f32, cz: f32, radius: f32) -> u32 {
    let mut hits = 0usize;
    unsafe {
        for i in 0..MAX_BODIES {
            if (BODY_FLAGS[i] & FLAG_ALIVE) == 0 {
                continue;
            }
            let b = i * 3;
            let dx = BODY_POS[b] - cx;
            let dy = BODY_POS[b + 1] - cy;
            let dz = BODY_POS[b + 2] - cz;
            let rr = BODY_RADIUS[i] + radius;
            if dx * dx + dy * dy + dz * dz <= rr * rr {
                OVERLAP_OUT[hits] = i as u32;
                hits += 1;
            }
        }
    }
    hits as u32
}

#[no_mangle]
pub extern "C" fn t13_phys_kinematic_move(id: u32, dx: f32, dy: f32, dz: f32) -> u32 {
    let i = id as usize;
    let mut contacts = 0u32;
    unsafe {
        if i >= MAX_BODIES || (BODY_FLAGS[i] & FLAG_ALIVE) == 0 {
            return 0;
        }
        let bi = i * 3;
        BODY_POS[bi] += dx;
        BODY_POS[bi + 1] += dy;
        BODY_POS[bi + 2] += dz;

        for j in 0..MAX_BODIES {
            if j == i || (BODY_FLAGS[j] & FLAG_ALIVE) == 0 || (BODY_FLAGS[j] & FLAG_STATIC) == 0 {
                continue;
            }
            let bj = j * 3;
            let ox = BODY_POS[bi] - BODY_POS[bj];
            let oy = BODY_POS[bi + 1] - BODY_POS[bj + 1];
            let oz = BODY_POS[bi + 2] - BODY_POS[bj + 2];
            let min_d = BODY_RADIUS[i] + BODY_RADIUS[j];
            let d2 = ox * ox + oy * oy + oz * oz;
            if d2 < min_d * min_d {
                let d = d2.sqrt().max(1e-5);
                let push = min_d - d;
                BODY_POS[bi] += (ox / d) * push;
                BODY_POS[bi + 1] += (oy / d) * push;
                BODY_POS[bi + 2] += (oz / d) * push;
                contacts += 1;
            }
        }
    }
    contacts
}

// ---------------------------------------------------------------------------
// 17.2: 6-DOF Vehicle, Spline-Tube Wall Constraint, Harmonic Shield & Tethers
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn t13_phys_step_6dof_vehicle(
    id: u32,
    dt: f32,
    thrust_x: f32,
    thrust_y: f32,
    thrust_z: f32,
    drag: f32,
    max_speed: f32,
) -> f32 {
    let i = id as usize;
    unsafe {
        if i >= MAX_BODIES || (BODY_FLAGS[i] & FLAG_ALIVE) == 0 || (BODY_FLAGS[i] & FLAG_STATIC) != 0 {
            return 0.0;
        }
        let b = i * 3;
        let damp = (1.0 - drag.clamp(0.0, 1.0) * dt).max(0.0);
        BODY_VEL[b] = (BODY_VEL[b] + thrust_x * dt) * damp;
        BODY_VEL[b + 1] = (BODY_VEL[b + 1] + thrust_y * dt) * damp;
        BODY_VEL[b + 2] = (BODY_VEL[b + 2] + thrust_z * dt) * damp;

        let mut spd = (BODY_VEL[b] * BODY_VEL[b] + BODY_VEL[b + 1] * BODY_VEL[b + 1] + BODY_VEL[b + 2] * BODY_VEL[b + 2]).sqrt();
        if max_speed > 0.0 && spd > max_speed {
            let s = max_speed / spd;
            BODY_VEL[b] *= s;
            BODY_VEL[b + 1] *= s;
            BODY_VEL[b + 2] *= s;
            spd = max_speed;
        }
        BODY_POS[b] += BODY_VEL[b] * dt;
        BODY_POS[b + 1] += BODY_VEL[b + 1] * dt;
        BODY_POS[b + 2] += BODY_VEL[b + 2] * dt;
        spd
    }
}

#[no_mangle]
pub extern "C" fn t13_phys_constrain_spline_tube(
    id: u32,
    cx: f32,
    cy: f32,
    _cz: f32,
    tube_radius: f32,
    wall_stiffness: f32,
    dt: f32,
) -> f32 {
    let i = id as usize;
    unsafe {
        if i >= MAX_BODIES || (BODY_FLAGS[i] & FLAG_ALIVE) == 0 {
            return 0.0;
        }
        let b = i * 3;
        let rx = BODY_POS[b] - cx;
        let ry = BODY_POS[b + 1] - cy;
        let dist = (rx * rx + ry * ry).sqrt();
        let max_r = (tube_radius - BODY_RADIUS[i]).max(0.1);
        if dist > max_r {
            let nx = rx / dist.max(1e-5);
            let ny = ry / dist.max(1e-5);
            let pen = dist - max_r;
            BODY_POS[b] -= nx * pen;
            BODY_POS[b + 1] -= ny * pen;
            BODY_VEL[b] -= nx * pen * wall_stiffness * dt;
            BODY_VEL[b + 1] -= ny * pen * wall_stiffness * dt;
            return pen / max_r;
        }
    }
    0.0
}

#[no_mangle]
pub extern "C" fn t13_phys_harmonic_shield_response(
    waveform_id: u32,
    impact_speed: f32,
    harmony_score: f32,
    overdrive: u32,
) -> f32 {
    let base_def = match waveform_id {
        0 => 0.72, // sine
        1 => 0.78, // triangle
        2 => 0.58, // sawtooth
        3 => 0.96, // square
        _ => 0.52, // overdrive
    };
    let eff_def = if overdrive != 0 { base_def * 0.65 } else { base_def };
    let h = harmony_score.clamp(0.0, 1.0);
    let mitigation = (eff_def * (0.5 + 0.5 * h)).clamp(0.0, 0.95);
    (impact_speed.max(0.0)) * (1.0 - mitigation)
}

#[no_mangle]
pub extern "C" fn t13_phys_add_tether(
    body_a: u32,
    body_b: u32,
    rest_len: f32,
    stiffness: f32,
    damping: f32,
) -> u32 {
    unsafe {
        for i in 0..MAX_TETHERS {
            if TETHER_ACTIVE[i] == 0 {
                TETHER_ACTIVE[i] = 1;
                TETHER_BODIES[i * 2] = body_a;
                TETHER_BODIES[i * 2 + 1] = body_b;
                TETHER_PARAMS[i * 3] = rest_len.max(0.0);
                TETHER_PARAMS[i * 3 + 1] = stiffness.max(0.0);
                TETHER_PARAMS[i * 3 + 2] = damping.max(0.0);
                return i as u32;
            }
        }
    }
    u32::MAX
}

#[no_mangle]
pub extern "C" fn t13_phys_step_tethers(dt: f32) -> u32 {
    let mut stretched = 0u32;
    unsafe {
        for i in 0..MAX_TETHERS {
            if TETHER_ACTIVE[i] == 0 {
                continue;
            }
            let a = TETHER_BODIES[i * 2] as usize;
            let b = TETHER_BODIES[i * 2 + 1] as usize;
            if a >= MAX_BODIES || b >= MAX_BODIES {
                continue;
            }
            let rest = TETHER_PARAMS[i * 3];
            let k = TETHER_PARAMS[i * 3 + 1];
            let damp = TETHER_PARAMS[i * 3 + 2];
            let ba = a * 3;
            let bb = b * 3;
            let dx = BODY_POS[bb] - BODY_POS[ba];
            let dy = BODY_POS[bb + 1] - BODY_POS[ba + 1];
            let dz = BODY_POS[bb + 2] - BODY_POS[ba + 2];
            let d = (dx * dx + dy * dy + dz * dz).sqrt();
            if d > rest && d > 1e-5 {
                let nx = dx / d;
                let ny = dy / d;
                let nz = dz / d;
                let force = (d - rest) * k;
                let rvn = (BODY_VEL[bb] - BODY_VEL[ba]) * nx
                    + (BODY_VEL[bb + 1] - BODY_VEL[ba + 1]) * ny
                    + (BODY_VEL[bb + 2] - BODY_VEL[ba + 2]) * nz;
                let mag = (force + rvn * damp) * dt;
                let ima = BODY_INV_MASS[a];
                let imb = BODY_INV_MASS[b];
                BODY_VEL[ba] += nx * mag * ima;
                BODY_VEL[ba + 1] += ny * mag * ima;
                BODY_VEL[ba + 2] += nz * mag * ima;
                BODY_VEL[bb] -= nx * mag * imb;
                BODY_VEL[bb + 1] -= ny * mag * imb;
                BODY_VEL[bb + 2] -= nz * mag * imb;
                stretched += 1;
            }
        }
    }
    stretched
}

// ---------------------------------------------------------------------------
// 17.3: Lock, Bake, Portal & Pocket (Non-Euclidean Interior) Primitives
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn t13_phys_lock_body(id: u32, locked: u32) -> u32 {
    let i = id as usize;
    unsafe {
        if i >= MAX_BODIES || (BODY_FLAGS[i] & FLAG_ALIVE) == 0 {
            return 0;
        }
        if locked != 0 {
            BODY_FLAGS[i] |= FLAG_STATIC;
            let b = i * 3;
            BODY_VEL[b] = 0.0;
            BODY_VEL[b + 1] = 0.0;
            BODY_VEL[b + 2] = 0.0;
        } else if (BODY_FLAGS[i] & FLAG_BAKED) == 0 {
            BODY_FLAGS[i] &= !FLAG_STATIC;
        }
        return 1;
    }
}

#[no_mangle]
pub extern "C" fn t13_phys_bake_body(id: u32) -> u32 {
    let i = id as usize;
    unsafe {
        if i >= MAX_BODIES || (BODY_FLAGS[i] & FLAG_ALIVE) == 0 {
            return 0;
        }
        BODY_FLAGS[i] |= FLAG_STATIC | FLAG_BAKED;
        BODY_INV_MASS[i] = 0.0;
        let b = i * 3;
        BODY_VEL[b] = 0.0;
        BODY_VEL[b + 1] = 0.0;
        BODY_VEL[b + 2] = 0.0;
        return 1;
    }
}

#[no_mangle]
pub extern "C" fn t13_phys_register_portal(
    ax: f32,
    ay: f32,
    az: f32,
    radius: f32,
    bx: f32,
    by: f32,
    bz: f32,
) -> u32 {
    unsafe {
        for i in 0..MAX_PORTALS {
            if PORTAL_ACTIVE[i] == 0 {
                PORTAL_ACTIVE[i] = 1;
                let p = i * 7;
                PORTAL_DATA[p] = ax;
                PORTAL_DATA[p + 1] = ay;
                PORTAL_DATA[p + 2] = az;
                PORTAL_DATA[p + 3] = radius.max(0.1);
                PORTAL_DATA[p + 4] = bx;
                PORTAL_DATA[p + 5] = by;
                PORTAL_DATA[p + 6] = bz;
                return i as u32;
            }
        }
    }
    u32::MAX
}

#[no_mangle]
pub extern "C" fn t13_phys_step_portals() -> u32 {
    let mut teleported = 0u32;
    unsafe {
        for p in 0..MAX_PORTALS {
            if PORTAL_ACTIVE[p] == 0 {
                continue;
            }
            let pd = p * 7;
            let ax = PORTAL_DATA[pd];
            let ay = PORTAL_DATA[pd + 1];
            let az = PORTAL_DATA[pd + 2];
            let r2 = PORTAL_DATA[pd + 3] * PORTAL_DATA[pd + 3];
            let bx = PORTAL_DATA[pd + 4];
            let by = PORTAL_DATA[pd + 5];
            let bz = PORTAL_DATA[pd + 6];

            for i in 0..MAX_BODIES {
                let f = BODY_FLAGS[i];
                if (f & FLAG_ALIVE) == 0 || (f & FLAG_STATIC) != 0 {
                    continue;
                }
                let b = i * 3;
                let dx = BODY_POS[b] - ax;
                let dy = BODY_POS[b + 1] - ay;
                let dz = BODY_POS[b + 2] - az;
                if dx * dx + dy * dy + dz * dz <= r2 {
                    BODY_POS[b] = bx;
                    BODY_POS[b + 1] = by;
                    BODY_POS[b + 2] = bz;
                    teleported += 1;
                }
            }
        }
    }
    teleported
}

#[no_mangle]
pub extern "C" fn t13_phys_register_pocket(
    ext_x: f32,
    ext_y: f32,
    ext_z: f32,
    ext_r: f32,
    scale_ratio: f32,
) -> u32 {
    unsafe {
        for i in 0..MAX_POCKETS {
            if POCKET_ACTIVE[i] == 0 {
                POCKET_ACTIVE[i] = 1;
                let p = i * 5;
                POCKET_DATA[p] = ext_x;
                POCKET_DATA[p + 1] = ext_y;
                POCKET_DATA[p + 2] = ext_z;
                POCKET_DATA[p + 3] = ext_r.max(0.1);
                POCKET_DATA[p + 4] = scale_ratio.max(0.01);
                return i as u32;
            }
        }
    }
    u32::MAX
}

#[no_mangle]
pub extern "C" fn t13_phys_pocket_scale_at(x: f32, y: f32, z: f32) -> f32 {
    unsafe {
        for i in 0..MAX_POCKETS {
            if POCKET_ACTIVE[i] == 0 {
                continue;
            }
            let p = i * 5;
            let dx = x - POCKET_DATA[p];
            let dy = y - POCKET_DATA[p + 1];
            let dz = z - POCKET_DATA[p + 2];
            let r = POCKET_DATA[p + 3];
            if dx * dx + dy * dy + dz * dz <= r * r {
                return POCKET_DATA[p + 4];
            }
        }
    }
    1.0
}

// ===========================================================================
// Wave 17B Multi-Physics Expansion (17.5–17.10)
// ===========================================================================

// ---------------------------------------------------------------------------
// 17.5: Soft-Body XPBD & Plastic/Elastic Deformation
// ---------------------------------------------------------------------------
const MAX_SOFT_NODES: usize = 512;
const MAX_SOFT_CONSTRAINTS: usize = 1024;
// Stride 8: [px, py, pz, inv_mass, vx, vy, vz, strain]
static mut SOFT_NODES: [f32; MAX_SOFT_NODES * 8] = [0.0; MAX_SOFT_NODES * 8];
static mut SOFT_CON_NODES: [u32; MAX_SOFT_CONSTRAINTS * 2] = [0; MAX_SOFT_CONSTRAINTS * 2];
// Stride 2: [rest_len, compliance]
static mut SOFT_CON_PARAMS: [f32; MAX_SOFT_CONSTRAINTS * 2] = [0.0; MAX_SOFT_CONSTRAINTS * 2];

#[no_mangle]
pub extern "C" fn t13_soft_nodes_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(SOFT_NODES) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_soft_add_constraint(
    idx: u32,
    a: u32,
    b: u32,
    rest_len: f32,
    compliance: f32,
) -> u32 {
    let i = idx as usize;
    if i >= MAX_SOFT_CONSTRAINTS || a as usize >= MAX_SOFT_NODES || b as usize >= MAX_SOFT_NODES {
        return 0;
    }
    unsafe {
        SOFT_CON_NODES[i * 2] = a;
        SOFT_CON_NODES[i * 2 + 1] = b;
        SOFT_CON_PARAMS[i * 2] = rest_len.max(0.001);
        SOFT_CON_PARAMS[i * 2 + 1] = compliance.max(0.0);
    }
    1
}

#[no_mangle]
pub extern "C" fn t13_soft_get_rest_len(idx: u32) -> f32 {
    let i = idx as usize;
    if i >= MAX_SOFT_CONSTRAINTS {
        return 0.0;
    }
    unsafe { SOFT_CON_PARAMS[i * 2] }
}

#[no_mangle]
pub extern "C" fn t13_soft_step_xpbd(
    node_count: u32,
    constraint_count: u32,
    dt: f32,
    substeps: u32,
    gx: f32,
    gy: f32,
    gz: f32,
    ground_y: f32,
    yield_strain: f32,
    plastic_creep: f32,
) -> f32 {
    let nc = (node_count as usize).min(MAX_SOFT_NODES);
    let cc = (constraint_count as usize).min(MAX_SOFT_CONSTRAINTS);
    let subs = substeps.max(1).min(16);
    let h = dt / subs as f32;
    let h2 = (h * h).max(1e-8);
    let mut peak_strain: f32 = 0.0;

    unsafe {
        for _ in 0..subs {
            for i in 0..nc {
                let b = i * 8;
                let im = SOFT_NODES[b + 3];
                if im <= 0.0 {
                    continue;
                }
                SOFT_NODES[b + 4] += gx * h;
                SOFT_NODES[b + 5] += gy * h;
                SOFT_NODES[b + 6] += gz * h;
                SOFT_NODES[b] += SOFT_NODES[b + 4] * h;
                SOFT_NODES[b + 1] += SOFT_NODES[b + 5] * h;
                SOFT_NODES[b + 2] += SOFT_NODES[b + 6] * h;
            }

            for c in 0..cc {
                let a = SOFT_CON_NODES[c * 2] as usize;
                let b = SOFT_CON_NODES[c * 2 + 1] as usize;
                if a >= nc || b >= nc {
                    continue;
                }
                let ba = a * 8;
                let bb = b * 8;
                let ima = SOFT_NODES[ba + 3];
                let imb = SOFT_NODES[bb + 3];
                let w_sum = ima + imb;
                if w_sum <= 0.0 {
                    continue;
                }
                let dx = SOFT_NODES[bb] - SOFT_NODES[ba];
                let dy = SOFT_NODES[bb + 1] - SOFT_NODES[ba + 1];
                let dz = SOFT_NODES[bb + 2] - SOFT_NODES[ba + 2];
                let d = (dx * dx + dy * dy + dz * dz).sqrt().max(1e-6);
                let mut rest = SOFT_CON_PARAMS[c * 2];
                let alpha = SOFT_CON_PARAMS[c * 2 + 1] / h2;
                let err = d - rest;
                let strain = (err / rest.max(1e-4)).abs();
                if strain > peak_strain {
                    peak_strain = strain;
                }
                SOFT_NODES[ba + 7] = SOFT_NODES[ba + 7].max(strain);
                SOFT_NODES[bb + 7] = SOFT_NODES[bb + 7].max(strain);

                if yield_strain > 0.0 && strain > yield_strain && plastic_creep > 0.0 {
                    rest += err * plastic_creep.clamp(0.0, 1.0);
                    SOFT_CON_PARAMS[c * 2] = rest.max(0.001);
                }

                let lambda = -err / (w_sum + alpha);
                let nx = dx / d;
                let ny = dy / d;
                let nz = dz / d;
                let ca = -lambda * ima;
                let cb = lambda * imb;
                SOFT_NODES[ba] += nx * ca;
                SOFT_NODES[ba + 1] += ny * ca;
                SOFT_NODES[ba + 2] += nz * ca;
                SOFT_NODES[bb] += nx * cb;
                SOFT_NODES[bb + 1] += ny * cb;
                SOFT_NODES[bb + 2] += nz * cb;
                SOFT_NODES[ba + 4] += (nx * ca) / h * 0.25;
                SOFT_NODES[ba + 5] += (ny * ca) / h * 0.25;
                SOFT_NODES[ba + 6] += (nz * ca) / h * 0.25;
                SOFT_NODES[bb + 4] += (nx * cb) / h * 0.25;
                SOFT_NODES[bb + 5] += (ny * cb) / h * 0.25;
                SOFT_NODES[bb + 6] += (nz * cb) / h * 0.25;
            }

            for i in 0..nc {
                let b = i * 8;
                if SOFT_NODES[b + 1] < ground_y {
                    SOFT_NODES[b + 1] = ground_y;
                    if SOFT_NODES[b + 5] < 0.0 {
                        SOFT_NODES[b + 5] = -SOFT_NODES[b + 5] * 0.2;
                    }
                }
            }
        }
    }
    peak_strain
}

// ---------------------------------------------------------------------------
// 17.6: Articulated Ragdoll Solver with Bone-Length & Cone-Angle Limits
// ---------------------------------------------------------------------------
const MAX_RAGDOLL_JOINTS: usize = 128;
static mut RAGDOLL_BODIES: [u32; MAX_RAGDOLL_JOINTS * 2] = [0; MAX_RAGDOLL_JOINTS * 2];
// [bone_len, cos_max_angle, damping, ref_x, ref_y, ref_z]
static mut RAGDOLL_PARAMS: [f32; MAX_RAGDOLL_JOINTS * 6] = [0.0; MAX_RAGDOLL_JOINTS * 6];

#[no_mangle]
pub extern "C" fn t13_ragdoll_add_joint(
    idx: u32,
    parent_id: u32,
    child_id: u32,
    bone_len: f32,
    cos_max_angle: f32,
    damping: f32,
    ref_x: f32,
    ref_y: f32,
    ref_z: f32,
) -> u32 {
    let i = idx as usize;
    if i >= MAX_RAGDOLL_JOINTS || parent_id as usize >= MAX_BODIES || child_id as usize >= MAX_BODIES {
        return 0;
    }
    let rl = (ref_x * ref_x + ref_y * ref_y + ref_z * ref_z).sqrt().max(1e-5);
    unsafe {
        RAGDOLL_BODIES[i * 2] = parent_id;
        RAGDOLL_BODIES[i * 2 + 1] = child_id;
        let p = i * 6;
        RAGDOLL_PARAMS[p] = bone_len.max(0.01);
        RAGDOLL_PARAMS[p + 1] = cos_max_angle.clamp(-1.0, 1.0);
        RAGDOLL_PARAMS[p + 2] = damping.clamp(0.0, 1.0);
        RAGDOLL_PARAMS[p + 3] = ref_x / rl;
        RAGDOLL_PARAMS[p + 4] = ref_y / rl;
        RAGDOLL_PARAMS[p + 5] = ref_z / rl;
    }
    1
}

#[no_mangle]
pub extern "C" fn t13_ragdoll_step(joint_count: u32, _dt: f32, iterations: u32) -> u32 {
    let jc = (joint_count as usize).min(MAX_RAGDOLL_JOINTS);
    let iters = iterations.max(1).min(16);
    let mut solved = 0u32;
    unsafe {
        for _ in 0..iters {
            solved = 0;
            for j in 0..jc {
                let pa = RAGDOLL_BODIES[j * 2] as usize;
                let ch = RAGDOLL_BODIES[j * 2 + 1] as usize;
                let p = j * 6;
                let bone_len = RAGDOLL_PARAMS[p];
                let cos_lim = RAGDOLL_PARAMS[p + 1];
                let damp = 1.0 - RAGDOLL_PARAMS[p + 2];
                let rx = RAGDOLL_PARAMS[p + 3];
                let ry = RAGDOLL_PARAMS[p + 4];
                let rz = RAGDOLL_PARAMS[p + 5];

                let ba = pa * 3;
                let bc = ch * 3;
                let dx = BODY_POS[bc] - BODY_POS[ba];
                let dy = BODY_POS[bc + 1] - BODY_POS[ba + 1];
                let dz = BODY_POS[bc + 2] - BODY_POS[ba + 2];
                let d = (dx * dx + dy * dy + dz * dz).sqrt().max(1e-5);
                let mut nx = dx / d;
                let mut ny = dy / d;
                let mut nz = dz / d;

                // Enforce cone-angle limit around reference axis
                let dot = nx * rx + ny * ry + nz * rz;
                if dot < cos_lim {
                    let sin_lim = (1.0 - cos_lim * cos_lim).max(0.0).sqrt();
                    let tx = nx - rx * dot;
                    let ty = ny - ry * dot;
                    let tz = nz - rz * dot;
                    let tl = (tx * tx + ty * ty + tz * tz).sqrt().max(1e-5);
                    nx = rx * cos_lim + (tx / tl) * sin_lim;
                    ny = ry * cos_lim + (ty / tl) * sin_lim;
                    nz = rz * cos_lim + (tz / tl) * sin_lim;
                }

                if (BODY_FLAGS[ch] & FLAG_STATIC) == 0 {
                    BODY_POS[bc] = BODY_POS[ba] + nx * bone_len;
                    BODY_POS[bc + 1] = BODY_POS[ba + 1] + ny * bone_len;
                    BODY_POS[bc + 2] = BODY_POS[ba + 2] + nz * bone_len;
                    BODY_VEL[bc] *= damp;
                    BODY_VEL[bc + 1] *= damp;
                    BODY_VEL[bc + 2] *= damp;
                }
                solved += 1;
            }
        }
    }
    solved
}

// ---------------------------------------------------------------------------
// 17.7: Inverse Kinematics (Analytical 2-Bone IK + Multi-Joint FABRIK)
// ---------------------------------------------------------------------------
const MAX_IK_JOINTS: usize = 32;
static mut IK_CHAIN_BUF: [f32; MAX_IK_JOINTS * 3] = [0.0; MAX_IK_JOINTS * 3];

#[no_mangle]
pub extern "C" fn t13_ik_chain_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(IK_CHAIN_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_ik_solve_two_bone(
    ax: f32, ay: f32, az: f32,
    len1: f32, len2: f32,
    tx: f32, ty: f32, tz: f32,
    pole_x: f32, pole_y: f32, pole_z: f32,
) -> f32 {
    let l1 = len1.max(0.001);
    let l2 = len2.max(0.001);
    let vx = tx - ax;
    let vy = ty - ay;
    let vz = tz - az;
    let raw_d = (vx * vx + vy * vy + vz * vz).sqrt().max(1e-5);
    let max_reach = l1 + l2 - 1e-4;
    let min_reach = (l1 - l2).abs() + 1e-4;
    let d = raw_d.clamp(min_reach, max_reach);

    let dx = vx / raw_d;
    let dy = vy / raw_d;
    let dz = vz / raw_d;

    let cos_a = ((l1 * l1 + d * d - l2 * l2) / (2.0 * l1 * d)).clamp(-1.0, 1.0);
    let sin_a = (1.0 - cos_a * cos_a).max(0.0).sqrt();

    // Orthogonalize pole vector against target axis
    let px_dot = pole_x * dx + pole_y * dy + pole_z * dz;
    let mut ox = pole_x - dx * px_dot;
    let mut oy = pole_y - dy * px_dot;
    let mut oz = pole_z - dz * px_dot;
    let ol = (ox * ox + oy * oy + oz * oz).sqrt();
    if ol < 1e-5 {
        ox = 0.0; oy = 1.0; oz = 0.0;
    } else {
        ox /= ol; oy /= ol; oz /= ol;
    }

    let mx = ax + dx * (l1 * cos_a) + ox * (l1 * sin_a);
    let my = ay + dy * (l1 * cos_a) + oy * (l1 * sin_a);
    let mz = az + dz * (l1 * cos_a) + oz * (l1 * sin_a);

    let ex = ax + dx * d;
    let ey = ay + dy * d;
    let ez = az + dz * d;

    unsafe {
        IK_CHAIN_BUF[0] = ax; IK_CHAIN_BUF[1] = ay; IK_CHAIN_BUF[2] = az;
        IK_CHAIN_BUF[3] = mx; IK_CHAIN_BUF[4] = my; IK_CHAIN_BUF[5] = mz;
        IK_CHAIN_BUF[6] = ex; IK_CHAIN_BUF[7] = ey; IK_CHAIN_BUF[8] = ez;
    }
    ((ex - tx) * (ex - tx) + (ey - ty) * (ey - ty) + (ez - tz) * (ez - tz)).sqrt()
}

#[no_mangle]
pub extern "C" fn t13_ik_solve_fabrik(
    joint_count: u32,
    tx: f32,
    ty: f32,
    tz: f32,
    iterations: u32,
    tolerance: f32,
) -> f32 {
    let n = (joint_count as usize).clamp(2, MAX_IK_JOINTS);
    let mut lengths = [0.0f32; MAX_IK_JOINTS];
    let (rx, ry, rz);
    unsafe {
        rx = IK_CHAIN_BUF[0];
        ry = IK_CHAIN_BUF[1];
        rz = IK_CHAIN_BUF[2];
        for i in 0..(n - 1) {
            let b0 = i * 3;
            let b1 = (i + 1) * 3;
            let dx = IK_CHAIN_BUF[b1] - IK_CHAIN_BUF[b0];
            let dy = IK_CHAIN_BUF[b1 + 1] - IK_CHAIN_BUF[b0 + 1];
            let dz = IK_CHAIN_BUF[b1 + 2] - IK_CHAIN_BUF[b0 + 2];
            lengths[i] = (dx * dx + dy * dy + dz * dz).sqrt().max(0.001);
        }

        for _ in 0..iterations.max(1).min(32) {
            // Backward pass: pin end effector to target
            let last = (n - 1) * 3;
            IK_CHAIN_BUF[last] = tx;
            IK_CHAIN_BUF[last + 1] = ty;
            IK_CHAIN_BUF[last + 2] = tz;
            for i in (0..(n - 1)).rev() {
                let b0 = i * 3;
                let b1 = (i + 1) * 3;
                let dx = IK_CHAIN_BUF[b0] - IK_CHAIN_BUF[b1];
                let dy = IK_CHAIN_BUF[b0 + 1] - IK_CHAIN_BUF[b1 + 1];
                let dz = IK_CHAIN_BUF[b0 + 2] - IK_CHAIN_BUF[b1 + 2];
                let d = (dx * dx + dy * dy + dz * dz).sqrt().max(1e-5);
                let s = lengths[i] / d;
                IK_CHAIN_BUF[b0] = IK_CHAIN_BUF[b1] + dx * s;
                IK_CHAIN_BUF[b0 + 1] = IK_CHAIN_BUF[b1 + 1] + dy * s;
                IK_CHAIN_BUF[b0 + 2] = IK_CHAIN_BUF[b1 + 2] + dz * s;
            }
            // Forward pass: re-pin root
            IK_CHAIN_BUF[0] = rx;
            IK_CHAIN_BUF[1] = ry;
            IK_CHAIN_BUF[2] = rz;
            for i in 0..(n - 1) {
                let b0 = i * 3;
                let b1 = (i + 1) * 3;
                let dx = IK_CHAIN_BUF[b1] - IK_CHAIN_BUF[b0];
                let dy = IK_CHAIN_BUF[b1 + 1] - IK_CHAIN_BUF[b0 + 1];
                let dz = IK_CHAIN_BUF[b1 + 2] - IK_CHAIN_BUF[b0 + 2];
                let d = (dx * dx + dy * dy + dz * dz).sqrt().max(1e-5);
                let s = lengths[i] / d;
                IK_CHAIN_BUF[b1] = IK_CHAIN_BUF[b0] + dx * s;
                IK_CHAIN_BUF[b1 + 1] = IK_CHAIN_BUF[b0 + 1] + dy * s;
                IK_CHAIN_BUF[b1 + 2] = IK_CHAIN_BUF[b0 + 2] + dz * s;
            }
            let ex = IK_CHAIN_BUF[last] - tx;
            let ey = IK_CHAIN_BUF[last + 1] - ty;
            let ez = IK_CHAIN_BUF[last + 2] - tz;
            let err = (ex * ex + ey * ey + ez * ez).sqrt();
            if err <= tolerance {
                return err;
            }
        }
        let last = (n - 1) * 3;
        let ex = IK_CHAIN_BUF[last] - tx;
        let ey = IK_CHAIN_BUF[last + 1] - ty;
        let ez = IK_CHAIN_BUF[last + 2] - tz;
        (ex * ex + ey * ey + ez * ez).sqrt()
    }
}

// ---------------------------------------------------------------------------
// 17.8: Neuro-Muscle Force-Based Kinematics (Hill-Type Muscle + PD Reflex)
// ---------------------------------------------------------------------------
const MAX_MUSCLES: usize = 128;
// Stride 8: [angle, angular_vel, target_angle, activation, max_force, kp, kd, fatigue]
static mut MUSCLE_JOINTS: [f32; MAX_MUSCLES * 8] = [0.0; MAX_MUSCLES * 8];

#[no_mangle]
pub extern "C" fn t13_muscle_joints_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(MUSCLE_JOINTS) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_muscle_step_batch(
    joint_count: u32,
    dt: f32,
    inertia: f32,
    neural_excitation: f32,
) -> f32 {
    let n = (joint_count as usize).min(MAX_MUSCLES);
    let inv_i = 1.0 / inertia.max(0.01);
    let exc = neural_excitation.clamp(0.0, 1.0);
    let mut sum_abs_tau: f32 = 0.0;

    unsafe {
        for i in 0..n {
            let b = i * 8;
            let angle = MUSCLE_JOINTS[b];
            let vel = MUSCLE_JOINTS[b + 1];
            let target = MUSCLE_JOINTS[b + 2];
            let act_prev = MUSCLE_JOINTS[b + 3];
            let max_f = MUSCLE_JOINTS[b + 4].max(0.0);
            let kp = MUSCLE_JOINTS[b + 5];
            let kd = MUSCLE_JOINTS[b + 6];
            let fatigue_prev = MUSCLE_JOINTS[b + 7].clamp(0.0, 0.95);

            // Calcium activation dynamics
            let act = (act_prev + (exc - act_prev) * (dt * 10.0).min(1.0)).clamp(0.0, 1.0);
            // Hill force-length * force-velocity factor (bounded positive)
            let err = target - angle;
            let f_len = (1.0 - 0.15 * err * err).clamp(0.2, 1.0);
            let f_vel = (1.0 - 0.12 * vel.abs()).clamp(0.2, 1.0);
            let muscle_cap = max_f * act * (1.0 - fatigue_prev) * f_len * f_vel;
            let raw_tau = kp * err - kd * vel;
            let tau = raw_tau.clamp(-muscle_cap, muscle_cap);

            let new_vel = vel + tau * inv_i * dt;
            let new_angle = angle + new_vel * dt;
            let new_fatigue = (fatigue_prev + act * dt * 0.05 - (1.0 - act) * dt * 0.02).clamp(0.0, 0.95);

            MUSCLE_JOINTS[b] = new_angle;
            MUSCLE_JOINTS[b + 1] = new_vel;
            MUSCLE_JOINTS[b + 3] = act;
            MUSCLE_JOINTS[b + 7] = new_fatigue;
            sum_abs_tau += tau.abs();
        }
    }
    sum_abs_tau
}

// ---------------------------------------------------------------------------
// 17.9: Water & Fluid Physics (Buoyancy + Drag + 32x32 Shallow-Water Waves)
// ---------------------------------------------------------------------------
const WATER_DIM: usize = 32;
const WATER_CELLS: usize = WATER_DIM * WATER_DIM;
static mut WATER_H: [f32; WATER_CELLS] = [0.0; WATER_CELLS];
static mut WATER_V: [f32; WATER_CELLS] = [0.0; WATER_CELLS];

#[no_mangle]
pub extern "C" fn t13_fluid_apply_buoyancy(
    body_id: u32,
    water_level_y: f32,
    fluid_density: f32,
    body_volume: f32,
    drag_coeff: f32,
    cur_x: f32,
    cur_z: f32,
    dt: f32,
) -> f32 {
    let i = body_id as usize;
    unsafe {
        if i >= MAX_BODIES || (BODY_FLAGS[i] & FLAG_ALIVE) == 0 || (BODY_FLAGS[i] & FLAG_STATIC) != 0 {
            return 0.0;
        }
        let b = i * 3;
        let r = BODY_RADIUS[i];
        let depth = water_level_y - (BODY_POS[b + 1] - r);
        let sub = (depth / (2.0 * r)).clamp(0.0, 1.0);
        if sub > 0.0 {
            let buoy_force = fluid_density * body_volume * sub * 9.81;
            let im = BODY_INV_MASS[i];
            BODY_VEL[b + 1] += buoy_force * im * dt;
            let damp = (1.0 - drag_coeff * sub * dt).max(0.0);
            BODY_VEL[b] = (BODY_VEL[b] + cur_x * sub * dt) * damp;
            BODY_VEL[b + 1] *= damp;
            BODY_VEL[b + 2] = (BODY_VEL[b + 2] + cur_z * sub * dt) * damp;
        }
        sub
    }
}

#[no_mangle]
pub extern "C" fn t13_water_height_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(WATER_H) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_water_reset() {
    unsafe {
        WATER_H = [0.0; WATER_CELLS];
        WATER_V = [0.0; WATER_CELLS];
    }
}

#[no_mangle]
pub extern "C" fn t13_water_disturb(gx: f32, gy: f32, radius: f32, impulse: f32) -> u32 {
    let r2 = (radius * radius).max(0.01);
    let mut hits = 0u32;
    unsafe {
        for y in 0..WATER_DIM {
            for x in 0..WATER_DIM {
                let dx = x as f32 - gx;
                let dy = y as f32 - gy;
                let d2 = dx * dx + dy * dy;
                if d2 <= r2 {
                    let f = 1.0 - (d2.sqrt() / radius.max(0.1));
                    WATER_V[y * WATER_DIM + x] += impulse * f;
                    hits += 1;
                }
            }
        }
    }
    hits
}

#[no_mangle]
pub extern "C" fn t13_water_step_waves(dt: f32, wave_speed: f32, damping: f32) -> f32 {
    let c2 = wave_speed * wave_speed;
    let damp = (1.0 - damping.clamp(0.0, 1.0) * dt).max(0.0);
    let mut energy = 0.0f32;
    unsafe {
        for y in 1..(WATER_DIM - 1) {
            for x in 1..(WATER_DIM - 1) {
                let idx = y * WATER_DIM + x;
                let lap = WATER_H[idx - 1] + WATER_H[idx + 1] + WATER_H[idx - WATER_DIM] + WATER_H[idx + WATER_DIM] - 4.0 * WATER_H[idx];
                WATER_V[idx] = (WATER_V[idx] + lap * c2 * dt) * damp;
            }
        }
        for i in 0..WATER_CELLS {
            WATER_H[i] += WATER_V[i] * dt;
            energy += WATER_H[i].abs() + WATER_V[i].abs();
        }
    }
    energy
}

// ---------------------------------------------------------------------------
// 17.10: Light Transport & Optical Physics (Fresnel, Snell, Beer-Lambert, Irradiance)
// ---------------------------------------------------------------------------
static mut OPTICS_OUT: [f32; 8] = [0.0; 8];
const MAX_LIGHTS: usize = 64;
// Stride 8: [lx, ly, lz, intensity, r, g, b, range]
static mut OPTICS_LIGHTS: [f32; MAX_LIGHTS * 8] = [0.0; MAX_LIGHTS * 8];

#[no_mangle]
pub extern "C" fn t13_optics_out_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(OPTICS_OUT) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_optics_lights_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(OPTICS_LIGHTS) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_optics_fresnel_schlick(cos_theta: f32, n1: f32, n2: f32) -> f32 {
    let ct = cos_theta.clamp(0.0, 1.0);
    let eta = n1 / n2.max(1e-4);
    let sin2_t = eta * eta * (1.0 - ct * ct);
    if sin2_t > 1.0 {
        return 1.0; // Total internal reflection
    }
    let f0 = ((n1 - n2) / (n1 + n2).max(1e-4)).powi(2);
    f0 + (1.0 - f0) * (1.0 - ct).powi(5)
}

#[no_mangle]
pub extern "C" fn t13_optics_snell_refract(
    ix: f32, iy: f32, iz: f32,
    nx: f32, ny: f32, nz: f32,
    n1: f32, n2: f32,
) -> u32 {
    let il = (ix * ix + iy * iy + iz * iz).sqrt().max(1e-5);
    let nl = (nx * nx + ny * ny + nz * nz).sqrt().max(1e-5);
    let (ux, uy, uz) = (ix / il, iy / il, iz / il);
    let (vx, vy, vz) = (nx / nl, ny / nl, nz / nl);
    let eta = n1 / n2.max(1e-4);
    let cos_i = -(ux * vx + uy * vy + uz * vz);
    let k = 1.0 - eta * eta * (1.0 - cos_i * cos_i);
    if k < 0.0 {
        return 0; // Total internal reflection
    }
    let s = eta * cos_i - k.sqrt();
    unsafe {
        OPTICS_OUT[0] = eta * ux + s * vx;
        OPTICS_OUT[1] = eta * uy + s * vy;
        OPTICS_OUT[2] = eta * uz + s * vz;
    }
    1
}

#[no_mangle]
pub extern "C" fn t13_optics_beer_lambert(intensity: f32, absorption_coeff: f32, distance: f32) -> f32 {
    intensity.max(0.0) * (-absorption_coeff.max(0.0) * distance.max(0.0)).exp()
}

#[no_mangle]
pub extern "C" fn t13_optics_sample_irradiance(
    px: f32,
    py: f32,
    pz: f32,
    light_count: u32,
    check_occlusion: u32,
) -> f32 {
    let lc = (light_count as usize).min(MAX_LIGHTS);
    let mut sum_r = 0.0f32;
    let mut sum_g = 0.0f32;
    let mut sum_b = 0.0f32;
    unsafe {
        for i in 0..lc {
            let b = i * 8;
            let dx = OPTICS_LIGHTS[b] - px;
            let dy = OPTICS_LIGHTS[b + 1] - py;
            let dz = OPTICS_LIGHTS[b + 2] - pz;
            let d2 = (dx * dx + dy * dy + dz * dz).max(0.01);
            let d = d2.sqrt();
            let range = OPTICS_LIGHTS[b + 7];
            if range > 0.0 && d > range {
                continue;
            }
            if check_occlusion != 0 {
                let hit = t13_phys_raycast(px, py, pz, dx, dy, dz, d - 0.05);
                if hit >= 0 {
                    continue;
                }
            }
            let att = OPTICS_LIGHTS[b + 3] / d2;
            sum_r += OPTICS_LIGHTS[b + 4] * att;
            sum_g += OPTICS_LIGHTS[b + 5] * att;
            sum_b += OPTICS_LIGHTS[b + 6] * att;
        }
        let lum = 0.2126 * sum_r + 0.7152 * sum_g + 0.0722 * sum_b;
        OPTICS_OUT[0] = lum;
        OPTICS_OUT[1] = sum_r;
        OPTICS_OUT[2] = sum_g;
        OPTICS_OUT[3] = sum_b;
        lum
    }
}
