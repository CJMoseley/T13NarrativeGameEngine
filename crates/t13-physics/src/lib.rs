//! T13 NGE Author 2.0 Unified 3D + 2D Deterministic Rust Physics Engine (Wave 17).
//! Zero external crates.io dependencies.
//!
//! Includes:
//!   - 17.1: 3D & 2D rigid bodies, pairwise sphere/circle collisions, raycasts, shapecasts, kinematic move
//!   - 17.2: 6-DOF vehicle/flight, spline-tube wall constraint, harmonic shield wave response, tethers/harpoons
//!   - 17.3: Lock, Bake, Portal, and Pocket (non-Euclidean interior) primitives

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
