//! Data-Oriented Design (SoA) zero-copy transform & culling engine for Three.js InstancedMesh.
//! Pre-allocates contiguous linear memory so JS Float32Array views never detach.

const MAX_INSTANCES: usize = 32768;

static mut POS_X: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
static mut POS_Y: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
static mut POS_Z: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
static mut ROT_Y: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
static mut SCALE: [f32; MAX_INSTANCES] = [1.0; MAX_INSTANCES];
static mut SWAY_PHASE: [f32; MAX_INSTANCES] = [0.0; MAX_INSTANCES];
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
pub extern "C" fn matrices_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(MATRICES) as *mut f32
}

/// Single-pass SoA distance culling, wind-sway shear, and column-major 4x4 matrix compaction.
/// Writes active matrices contiguously starting at `start_idx * 16` in `MATRICES` and returns `visible_count`.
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
            let y = *py.add(i);
            let angle = *ry.add(i);
            let s = *sc.add(i);
            let c = angle.cos() * s;
            let sn = angle.sin() * s;

            let sway = if sway_amp > 0.0 {
                (time * 2.1 + *ph.add(i)).sin() * sway_amp * s
            } else {
                0.0
            };

            let out = mat.add((start + visible) * 16);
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

            visible += 1;
        }
    }

    visible as u32
}
