//! E2: Avatar Tube Tessellation, 5-Channel Dimorphism + 4x4 Affine IBM Inversion,
//! Shelf UV Atlas Packer & Seam-Safe Clamped RGBA Brush Rasterizer.
//! Zero external crates.io dependencies.

// ---------------------------------------------------------------------------
// Tube Tessellator (8 floats/vert: px, py, pz, nx, ny, nz, u, v)
// ---------------------------------------------------------------------------
const MAX_TUBE_VERTS: usize = 2048;
const MAX_TUBE_INDICES: usize = 12288;

static mut TUBE_VERTS_BUF: [f32; MAX_TUBE_VERTS * 8] = [0.0; MAX_TUBE_VERTS * 8];
static mut TUBE_INDICES_BUF: [u32; MAX_TUBE_INDICES] = [0; MAX_TUBE_INDICES];

#[no_mangle]
pub extern "C" fn t13_avatar_tube_verts_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(TUBE_VERTS_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_avatar_tube_indices_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(TUBE_INDICES_BUF) as *mut u32
}

#[no_mangle]
pub extern "C" fn t13_avatar_tessellate_tube(
    radial_segs: u32,
    rings: u32,
    radius_bottom: f32,
    radius_top: f32,
    height: f32,
    g_torso: f32,
    g_limb: f32,
) -> u32 {
    let rs = radial_segs.clamp(3, 64) as usize;
    let rg = rings.clamp(2, 32) as usize;
    let max_verts = (rs + 1) * rg;
    if max_verts > MAX_TUBE_VERTS {
        return 0;
    }

    let gt = g_torso.clamp(-1.0, 1.0);
    let gl = g_limb.clamp(-1.0, 1.0);

    unsafe {
        let mut vi = 0usize;
        for r in 0..rg {
            let v = r as f32 / (rg - 1) as f32;
            let y = v * height;
            let base_rad = radius_bottom + (radius_top - radius_bottom) * v;
            let belly = 1.0 + 0.25 * gt * (core::f32::consts::PI * v).sin();
            let rad = (base_rad * belly * (1.0 + 0.1 * gl)).max(0.001);

            for s in 0..=rs {
                let u = s as f32 / rs as f32;
                let theta = u * core::f32::consts::TAU;
                let ct = theta.cos();
                let st = theta.sin();
                let b = vi * 8;
                TUBE_VERTS_BUF[b] = ct * rad;
                TUBE_VERTS_BUF[b + 1] = y;
                TUBE_VERTS_BUF[b + 2] = st * rad;
                TUBE_VERTS_BUF[b + 3] = ct;
                TUBE_VERTS_BUF[b + 4] = 0.0;
                TUBE_VERTS_BUF[b + 5] = st;
                TUBE_VERTS_BUF[b + 6] = u;
                TUBE_VERTS_BUF[b + 7] = v;
                vi += 1;
            }
        }

        let stride = rs + 1;
        let mut ii = 0usize;
        for r in 0..(rg - 1) {
            for s in 0..rs {
                if ii + 6 > MAX_TUBE_INDICES {
                    break;
                }
                let a = (r * stride + s) as u32;
                let b = a + 1;
                let c = ((r + 1) * stride + s) as u32;
                let d = c + 1;
                TUBE_INDICES_BUF[ii] = a;
                TUBE_INDICES_BUF[ii + 1] = c;
                TUBE_INDICES_BUF[ii + 2] = b;
                TUBE_INDICES_BUF[ii + 3] = b;
                TUBE_INDICES_BUF[ii + 4] = c;
                TUBE_INDICES_BUF[ii + 5] = d;
                ii += 6;
            }
        }
        vi as u32
    }
}

// ---------------------------------------------------------------------------
// 5-Channel Dimorphism & Column-Major 4x4 Inverse Bind Matrix (IBM) Inverter
// ---------------------------------------------------------------------------
const MAX_BONES: usize = 128;
static mut BONES_REST_BUF: [f32; MAX_BONES * 16] = [0.0; MAX_BONES * 16];
static mut BONES_IBM_BUF: [f32; MAX_BONES * 16] = [0.0; MAX_BONES * 16];

#[no_mangle]
pub extern "C" fn t13_avatar_bones_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BONES_REST_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_avatar_ibm_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BONES_IBM_BUF) as *mut f32
}

/// Invert a column-major 4x4 matrix using Gauss-Jordan elimination with partial pivoting.
fn invert_mat4_col_major(src: &[f32; 16], dst: &mut [f32; 16]) -> bool {
    let mut a = [[0.0f32; 8]; 4];
    for r in 0..4 {
        for c in 0..4 {
            a[r][c] = src[c * 4 + r];
            a[r][c + 4] = if r == c { 1.0 } else { 0.0 };
        }
    }

    for col in 0..4 {
        let mut pivot_row = col;
        let mut max_abs = a[col][col].abs();
        for r in (col + 1)..4 {
            let v = a[r][col].abs();
            if v > max_abs {
                max_abs = v;
                pivot_row = r;
            }
        }
        if max_abs < 1e-8 {
            return false;
        }
        if pivot_row != col {
            a.swap(pivot_row, col);
        }
        let inv_p = 1.0 / a[col][col];
        for c in 0..8 {
            a[col][c] *= inv_p;
        }
        for r in 0..4 {
            if r == col {
                continue;
            }
            let factor = a[r][col];
            for c in 0..8 {
                a[r][c] -= factor * a[col][c];
            }
        }
    }

    for r in 0..4 {
        for c in 0..4 {
            dst[c * 4 + r] = a[r][c + 4];
        }
    }
    true
}

#[no_mangle]
pub extern "C" fn t13_avatar_apply_dimorphism_and_ibm(
    bone_count: u32,
    g_skel: f32,
    g_torso: f32,
    g_limb: f32,
    g_cranio: f32,
    g_larynx: f32,
) -> u32 {
    let n = (bone_count as usize).min(MAX_BONES);
    let s_skel = 1.0 + 0.12 * g_skel.clamp(-1.0, 1.0);
    let s_torso = 1.0 + 0.10 * g_torso.clamp(-1.0, 1.0);
    let s_limb = 1.0 + 0.08 * g_limb.clamp(-1.0, 1.0);
    let s_cranio = 1.0 + 0.06 * g_cranio.clamp(-1.0, 1.0);
    let s_larynx = 1.0 + 0.05 * g_larynx.clamp(-1.0, 1.0);

    let mut inverted: u32 = 0;
    unsafe {
        for i in 0..n {
            let b = i * 16;
            let channel_scale = match i % 5 {
                0 => s_skel,
                1 => s_torso,
                2 => s_limb,
                3 => s_cranio,
                _ => s_larynx,
            };
            // Modulate translation vector slightly with orthogonal dimorphism channel
            BONES_REST_BUF[b + 12] *= channel_scale;
            BONES_REST_BUF[b + 13] *= s_skel;
            BONES_REST_BUF[b + 14] *= channel_scale;

            let mut src = [0.0f32; 16];
            src.copy_from_slice(&BONES_REST_BUF[b..(b + 16)]);
            let mut dst = [0.0f32; 16];
            if invert_mat4_col_major(&src, &mut dst) {
                BONES_IBM_BUF[b..(b + 16)].copy_from_slice(&dst);
                inverted += 1;
            }
        }
    }
    inverted
}

// ---------------------------------------------------------------------------
// Shelf UV Atlas Packer (stride 4: [w, h, out_x, out_y])
// ---------------------------------------------------------------------------
const MAX_ATLAS_RECTS: usize = 256;
static mut ATLAS_RECTS_BUF: [u32; MAX_ATLAS_RECTS * 4] = [0; MAX_ATLAS_RECTS * 4];

#[no_mangle]
pub extern "C" fn t13_atlas_rects_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(ATLAS_RECTS_BUF) as *mut u32
}

#[no_mangle]
pub extern "C" fn t13_atlas_pack_shelf(
    rect_count: u32,
    atlas_w: u32,
    atlas_h: u32,
    padding: u32,
) -> u32 {
    let n = (rect_count as usize).min(MAX_ATLAS_RECTS);
    let mut cx = padding;
    let mut cy = padding;
    let mut shelf_h = 0u32;
    let mut packed = 0u32;

    unsafe {
        for i in 0..n {
            let b = i * 4;
            let rw = ATLAS_RECTS_BUF[b];
            let rh = ATLAS_RECTS_BUF[b + 1];
            if rw == 0 || rh == 0 {
                continue;
            }
            if cx + rw + padding > atlas_w {
                cx = padding;
                cy += shelf_h + padding;
                shelf_h = 0;
            }
            if cy + rh + padding > atlas_h || cx + rw + padding > atlas_w {
                break;
            }
            ATLAS_RECTS_BUF[b + 2] = cx;
            ATLAS_RECTS_BUF[b + 3] = cy;
            cx += rw + padding;
            if rh > shelf_h {
                shelf_h = rh;
            }
            packed += 1;
        }
    }
    packed
}

// ---------------------------------------------------------------------------
// Seam-Safe Clamped RGBA Brush Rasterizer (up to 256x256)
// ---------------------------------------------------------------------------
const MAX_ATLAS_PIXELS: usize = 256 * 256;
static mut ATLAS_RGBA_BUF: [u8; MAX_ATLAS_PIXELS * 4] = [0; MAX_ATLAS_PIXELS * 4];

#[no_mangle]
pub extern "C" fn t13_atlas_rgba_ptr() -> *mut u8 {
    core::ptr::addr_of_mut!(ATLAS_RGBA_BUF) as *mut u8
}

#[no_mangle]
pub extern "C" fn t13_atlas_paint_clamped(
    atlas_w: u32,
    atlas_h: u32,
    clip_x: u32,
    clip_y: u32,
    clip_w: u32,
    clip_h: u32,
    cx: f32,
    cy: f32,
    radius: f32,
    r: u8,
    g: u8,
    b: u8,
    a: u8,
) -> u32 {
    if atlas_w == 0 || atlas_h == 0 || radius <= 0.0 {
        return 0;
    }
    let aw = atlas_w.min(256);
    let ah = atlas_h.min(256);
    let x0 = clip_x.min(aw);
    let y0 = clip_y.min(ah);
    let x1 = (clip_x.saturating_add(clip_w)).min(aw);
    let y1 = (clip_y.saturating_add(clip_h)).min(ah);

    let bx0 = (cx - radius).floor().max(x0 as f32) as u32;
    let by0 = (cy - radius).floor().max(y0 as f32) as u32;
    let bx1 = (cx + radius).ceil().min(x1 as f32) as u32;
    let by1 = (cy + radius).ceil().min(y1 as f32) as u32;

    let r2 = radius * radius;
    let src_a = a as f32 / 255.0;
    let mut modified = 0u32;

    unsafe {
        for py in by0..by1 {
            let dy = (py as f32 + 0.5) - cy;
            for px in bx0..bx1 {
                let dx = (px as f32 + 0.5) - cx;
                let d2 = dx * dx + dy * dy;
                if d2 <= r2 {
                    let idx = ((py * aw + px) * 4) as usize;
                    if idx + 3 < MAX_ATLAS_PIXELS * 4 {
                        let inv_a = 1.0 - src_a;
                        ATLAS_RGBA_BUF[idx] = (r as f32 * src_a + ATLAS_RGBA_BUF[idx] as f32 * inv_a) as u8;
                        ATLAS_RGBA_BUF[idx + 1] = (g as f32 * src_a + ATLAS_RGBA_BUF[idx + 1] as f32 * inv_a) as u8;
                        ATLAS_RGBA_BUF[idx + 2] = (b as f32 * src_a + ATLAS_RGBA_BUF[idx + 2] as f32 * inv_a) as u8;
                        ATLAS_RGBA_BUF[idx + 3] = (255.0 * (src_a + (ATLAS_RGBA_BUF[idx + 3] as f32 / 255.0) * inv_a)) as u8;
                        modified += 1;
                    }
                }
            }
        }
    }
    modified
}
