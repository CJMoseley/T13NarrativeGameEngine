//! E1: High-capacity SoA zero-copy transform, distance & frustum culling engine (65,536 instances).
//! Zero external crates.io dependencies.

const MAX_INSTANCES: usize = 65536;

static mut POS_X: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
static mut POS_Y: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
static mut POS_Z: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
static mut ROT_Y: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
static mut SCALE: [f32; MAX_INSTANCES] = [1.0; MAX_INSTANCES];
static mut SWAY_PHASE: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
static mut BOUNDING_RADIUS: [f32; MAX_INSTANCES] = [1.0; MAX_INSTANCES];
static mut MATRICES: [f32; MAX_INSTANCES * 16] = [0.0; MAX_INSTANCES * 16];

#[no_mangle]
pub extern "C" fn max_instances() -> u32 {
    MAX_INSTANCES as u32
}

#[no_mangle]
pub extern "C" fn pos_x_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(POS_X) as *mut f32
}

#[no_mangle]
pub extern "C" fn pos_y_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(POS_Y) as *mut f32
}

#[no_mangle]
pub extern "C" fn pos_z_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(POS_Z) as *mut f32
}

#[no_mangle]
pub extern "C" fn rot_y_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(ROT_Y) as *mut f32
}

#[no_mangle]
pub extern "C" fn scale_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(SCALE) as *mut f32
}

#[no_mangle]
pub extern "C" fn sway_phase_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(SWAY_PHASE) as *mut f32
}

#[no_mangle]
pub extern "C" fn bounding_radius_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BOUNDING_RADIUS) as *mut f32
}

#[no_mangle]
pub extern "C" fn matrices_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(MATRICES) as *mut f32
}

#[inline]
unsafe fn write_matrix(out: *mut f32, x: f32, y: f32, z: f32, angle: f32, s: f32, phase: f32, time: f32, sway_amp: f32) {
    let c = angle.cos() * s;
    let sn = angle.sin() * s;
    let sway = if sway_amp > 0.0 {
        (time * 2.1 + phase).sin() * sway_amp * s
    } else {
        0.0
    };
    // Column 0
    *out.add(0) = c;
    *out.add(1) = 0.0;
    *out.add(2) = -sn;
    *out.add(3) = 0.0;
    // Column 1 (with subtle wind-sway X/Z shear along +Y)
    *out.add(4) = sway;
    *out.add(5) = s;
    *out.add(6) = sway * 0.55;
    *out.add(7) = 0.0;
    // Column 2
    *out.add(8) = sn;
    *out.add(9) = 0.0;
    *out.add(10) = c;
    *out.add(11) = 0.0;
    // Column 3 (translation)
    *out.add(12) = x;
    *out.add(13) = y;
    *out.add(14) = z;
    *out.add(15) = 1.0;
}

/// Backwards-compatible single-pass SoA distance culling, wind-sway shear, and matrix compaction.
#[no_mangle]
pub extern "C" fn update_batch(
    start_idx: u32,
    count: u32,
    cam_x: f32,
    cam_z: f32,
    max_dist_sq: f32,
    time: f32,
    sway_amp: f32,
) -> u32 {
    let start = start_idx as usize;
    let end = (start + count as usize).min(MAX_INSTANCES);
    if start >= end {
        return 0;
    }

    let mut visible: usize = 0;
    let cull = max_dist_sq > 0.0;

    unsafe {
        let px = core::ptr::addr_of!(POS_X) as *const f32;
        let py = core::ptr::addr_of!(POS_Y) as *const f32;
        let pz = core::ptr::addr_of!(POS_Z) as *const f32;
        let ry = core::ptr::addr_of!(ROT_Y) as *const f32;
        let sc = core::ptr::addr_of!(SCALE) as *const f32;
        let ph = core::ptr::addr_of!(SWAY_PHASE) as *const f32;
        let mat = core::ptr::addr_of_mut!(MATRICES) as *mut f32;

        for i in start..end {
            let x = *px.add(i);
            let z = *pz.add(i);
            if cull {
                let dx = x - cam_x;
                let dz = z - cam_z;
                if dx * dx + dz * dz > max_dist_sq {
                    continue;
                }
            }
            let out = mat.add((start + visible) * 16);
            write_matrix(out, x, *py.add(i), z, *ry.add(i), *sc.add(i), *ph.add(i), time, sway_amp);
            visible += 1;
        }
    }
    visible as u32
}

/// Frustum cone + distance + bounding-sphere culling pass.
#[no_mangle]
pub extern "C" fn t13_dod_update_batch_frustum(
    start_idx: u32,
    count: u32,
    cam_x: f32,
    cam_y: f32,
    cam_z: f32,
    fwd_x: f32,
    fwd_y: f32,
    fwd_z: f32,
    cos_half_fov: f32,
    max_dist_sq: f32,
    time: f32,
    sway_amp: f32,
) -> u32 {
    let start = start_idx as usize;
    let end = (start + count as usize).min(MAX_INSTANCES);
    if start >= end {
        return 0;
    }

    let fwd_len = (fwd_x * fwd_x + fwd_y * fwd_y + fwd_z * fwd_z).sqrt().max(1e-6);
    let fx = fwd_x / fwd_len;
    let fy = fwd_y / fwd_len;
    let fz = fwd_z / fwd_len;
    let dist_cull = max_dist_sq > 0.0;

    let mut visible: usize = 0;

    unsafe {
        let px = core::ptr::addr_of!(POS_X) as *const f32;
        let py = core::ptr::addr_of!(POS_Y) as *const f32;
        let pz = core::ptr::addr_of!(POS_Z) as *const f32;
        let ry = core::ptr::addr_of!(ROT_Y) as *const f32;
        let sc = core::ptr::addr_of!(SCALE) as *const f32;
        let ph = core::ptr::addr_of!(SWAY_PHASE) as *const f32;
        let br = core::ptr::addr_of!(BOUNDING_RADIUS) as *const f32;
        let mat = core::ptr::addr_of_mut!(MATRICES) as *mut f32;

        for i in start..end {
            let x = *px.add(i);
            let y = *py.add(i);
            let z = *pz.add(i);
            let s = *sc.add(i);
            let r = (*br.add(i)).max(0.0) * s;

            let dx = x - cam_x;
            let dy = y - cam_y;
            let dz = z - cam_z;
            let d2 = dx * dx + dy * dy + dz * dz;

            if dist_cull && d2 > max_dist_sq {
                continue;
            }

            let d = d2.sqrt();
            if d > r {
                let dot = (dx * fx + dy * fy + dz * fz) / d;
                // Expand cone cosine allowance by bounding sphere angle approximation (r / d)
                if dot + (r / d) < cos_half_fov {
                    continue;
                }
            }

            let out = mat.add((start + visible) * 16);
            write_matrix(out, x, y, z, *ry.add(i), s, *ph.add(i), time, sway_amp);
            visible += 1;
        }
    }
    visible as u32
}
