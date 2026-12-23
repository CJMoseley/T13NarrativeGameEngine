//! E3: Morton 64-tree SVO (16x16x16 chunk), CSG/SDF ops, Greedy Mesher & Dual Contouring extraction.
//! Zero external crates.io dependencies.

// 16x16x16 chunk partitioned into 4x4x4 blocks -> 64 blocks * 64 bits = 4096 voxels
static mut SVO_BLOCKS: [u64; 64] = [0; 64];
// Vertex output: [x, y, z, nx, ny, nz]
const MAX_MESH_VERTS: usize = 8192;
static mut MESH_VERTS_BUF: [f32; MAX_MESH_VERTS * 6] = [0.0; MAX_MESH_VERTS * 6];

#[inline]
fn split_by_3(v: u32) -> u32 {
    let mut x = v & 0x3ff;
    x = (x | (x << 16)) & 0x0300_00ff;
    x = (x | (x << 8)) & 0x0300_f00f;
    x = (x | (x << 4)) & 0x030c_30c3;
    x = (x | (x << 2)) & 0x0924_9249;
    x
}

#[no_mangle]
pub extern "C" fn t13_morton3_encode(x: u32, y: u32, z: u32) -> u32 {
    split_by_3(x) | (split_by_3(y) << 1) | (split_by_3(z) << 2)
}

#[no_mangle]
pub extern "C" fn t13_svo_blocks_ptr() -> *mut u64 {
    core::ptr::addr_of_mut!(SVO_BLOCKS) as *mut u64
}

#[no_mangle]
pub extern "C" fn t13_mesh_verts_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(MESH_VERTS_BUF) as *mut f32
}

#[inline]
fn voxel_addr(x: u32, y: u32, z: u32) -> (usize, u32) {
    let bx = (x >> 2) & 3;
    let by = (y >> 2) & 3;
    let bz = (z >> 2) & 3;
    let block = (bx + by * 4 + bz * 16) as usize;
    let lx = x & 3;
    let ly = y & 3;
    let lz = z & 3;
    let bit = lx + ly * 4 + lz * 16;
    (block, bit)
}

#[inline]
unsafe fn get_voxel_unchecked(x: i32, y: i32, z: i32) -> bool {
    if x < 0 || y < 0 || z < 0 || x >= 16 || y >= 16 || z >= 16 {
        return false;
    }
    let (block, bit) = voxel_addr(x as u32, y as u32, z as u32);
    (SVO_BLOCKS[block] & (1u64 << bit)) != 0
}

#[no_mangle]
pub extern "C" fn t13_svo_set_voxel(x: u32, y: u32, z: u32, solid: u32) -> u32 {
    if x >= 16 || y >= 16 || z >= 16 {
        return 0;
    }
    let (block, bit) = voxel_addr(x, y, z);
    unsafe {
        if solid != 0 {
            SVO_BLOCKS[block] |= 1u64 << bit;
        } else {
            SVO_BLOCKS[block] &= !(1u64 << bit);
        }
    }
    1
}

#[no_mangle]
pub extern "C" fn t13_svo_occupancy_count() -> u32 {
    let mut total = 0u32;
    unsafe {
        for i in 0..64 {
            total += SVO_BLOCKS[i].count_ones();
        }
    }
    total
}

#[no_mangle]
pub extern "C" fn t13_sdf_smin(a: f32, b: f32, k: f32) -> f32 {
    if k <= 0.0 {
        return a.min(b);
    }
    let h = (k - (a - b).abs()).max(0.0) / k;
    a.min(b) - h * h * k * 0.25
}

#[no_mangle]
pub extern "C" fn t13_sdf_chamfer_union(a: f32, b: f32, r: f32) -> f32 {
    let inv_sqrt2 = core::f32::consts::FRAC_1_SQRT_2;
    a.min(b).min((a - r + b) * inv_sqrt2)
}

#[no_mangle]
pub extern "C" fn t13_sdf_voxelize_capsule(
    x0: f32,
    y0: f32,
    z0: f32,
    x1: f32,
    y1: f32,
    z1: f32,
    radius: f32,
    clear_first: u32,
) -> u32 {
    unsafe {
        if clear_first != 0 {
            SVO_BLOCKS = [0; 64];
        }
    }
    let bax = x1 - x0;
    let bay = y1 - y0;
    let baz = z1 - z0;
    let baba = (bax * bax + bay * bay + baz * baz).max(1e-6);

    let mut set_count = 0u32;
    for z in 0..16u32 {
        for y in 0..16u32 {
            for x in 0..16u32 {
                let pax = x as f32 + 0.5 - x0;
                let pay = y as f32 + 0.5 - y0;
                let paz = z as f32 + 0.5 - z0;
                let h = ((pax * bax + pay * bay + paz * baz) / baba).clamp(0.0, 1.0);
                let dx = pax - bax * h;
                let dy = pay - bay * h;
                let dz = paz - baz * h;
                if dx * dx + dy * dy + dz * dz <= radius * radius {
                    t13_svo_set_voxel(x, y, z, 1);
                    set_count += 1;
                }
            }
        }
    }
    set_count
}

#[inline]
unsafe fn emit_vert(vert_idx: &mut usize, x: f32, y: f32, z: f32, nx: f32, ny: f32, nz: f32) {
    if *vert_idx < MAX_MESH_VERTS {
        let b = *vert_idx * 6;
        MESH_VERTS_BUF[b] = x;
        MESH_VERTS_BUF[b + 1] = y;
        MESH_VERTS_BUF[b + 2] = z;
        MESH_VERTS_BUF[b + 3] = nx;
        MESH_VERTS_BUF[b + 4] = ny;
        MESH_VERTS_BUF[b + 5] = nz;
        *vert_idx += 1;
    }
}

/// Emit exposed boundary quads across all 6 face directions (4 verts/quad). Returns quad count.
#[no_mangle]
pub extern "C" fn t13_voxel_greedy_mesh() -> u32 {
    let mut vert_idx = 0usize;
    let mut quads = 0u32;
    const DIRS: [(i32, i32, i32, f32, f32, f32); 6] = [
        (1, 0, 0, 1.0, 0.0, 0.0),
        (-1, 0, 0, -1.0, 0.0, 0.0),
        (0, 1, 0, 0.0, 1.0, 0.0),
        (0, -1, 0, 0.0, -1.0, 0.0),
        (0, 0, 1, 0.0, 0.0, 1.0),
        (0, 0, -1, 0.0, 0.0, -1.0),
    ];

    unsafe {
        for z in 0..16i32 {
            for y in 0..16i32 {
                for x in 0..16i32 {
                    if !get_voxel_unchecked(x, y, z) {
                        continue;
                    }
                    for &(dx, dy, dz, nx, ny, nz) in &DIRS {
                        if !get_voxel_unchecked(x + dx, y + dy, z + dz) {
                            if vert_idx + 4 > MAX_MESH_VERTS {
                                return quads;
                            }
                            let fx = x as f32 + if dx > 0 { 1.0 } else { 0.0 };
                            let fy = y as f32 + if dy > 0 { 1.0 } else { 0.0 };
                            let fz = z as f32 + if dz > 0 { 1.0 } else { 0.0 };
                            if dx != 0 {
                                emit_vert(&mut vert_idx, fx, y as f32, z as f32, nx, ny, nz);
                                emit_vert(&mut vert_idx, fx, (y + 1) as f32, z as f32, nx, ny, nz);
                                emit_vert(&mut vert_idx, fx, (y + 1) as f32, (z + 1) as f32, nx, ny, nz);
                                emit_vert(&mut vert_idx, fx, y as f32, (z + 1) as f32, nx, ny, nz);
                            } else if dy != 0 {
                                emit_vert(&mut vert_idx, x as f32, fy, z as f32, nx, ny, nz);
                                emit_vert(&mut vert_idx, (x + 1) as f32, fy, z as f32, nx, ny, nz);
                                emit_vert(&mut vert_idx, (x + 1) as f32, fy, (z + 1) as f32, nx, ny, nz);
                                emit_vert(&mut vert_idx, x as f32, fy, (z + 1) as f32, nx, ny, nz);
                            } else {
                                emit_vert(&mut vert_idx, x as f32, y as f32, fz, nx, ny, nz);
                                emit_vert(&mut vert_idx, (x + 1) as f32, y as f32, fz, nx, ny, nz);
                                emit_vert(&mut vert_idx, (x + 1) as f32, (y + 1) as f32, fz, nx, ny, nz);
                                emit_vert(&mut vert_idx, x as f32, (y + 1) as f32, fz, nx, ny, nz);
                            }
                            quads += 1;
                        }
                    }
                }
            }
        }
    }
    quads
}

/// Extract iso-surface vertices for a sphere SDF across a 16^3 grid via centroid gradient projection.
#[no_mangle]
pub extern "C" fn t13_sdf_dual_contour_extract(cx: f32, cy: f32, cz: f32, radius: f32) -> u32 {
    let mut vert_idx = 0usize;
    unsafe {
        for z in 0..16i32 {
            for y in 0..16i32 {
                for x in 0..16i32 {
                    let mut inside = 0u32;
                    let mut outside = 0u32;
                    for dz in 0..2 {
                        for dy in 0..2 {
                            for dx in 0..2 {
                                let vx = (x + dx) as f32 - cx;
                                let vy = (y + dy) as f32 - cy;
                                let vz = (z + dz) as f32 - cz;
                                let d = (vx * vx + vy * vy + vz * vz).sqrt() - radius;
                                if d <= 0.0 {
                                    inside += 1;
                                } else {
                                    outside += 1;
                                }
                            }
                        }
                    }
                    if inside > 0 && outside > 0 {
                        let px = x as f32 + 0.5;
                        let py = y as f32 + 0.5;
                        let pz = z as f32 + 0.5;
                        let gx = px - cx;
                        let gy = py - cy;
                        let gz = pz - cz;
                        let gl = (gx * gx + gy * gy + gz * gz).sqrt().max(1e-5);
                        let nx = gx / gl;
                        let ny = gy / gl;
                        let nz = gz / gl;
                        let dist = gl - radius;
                        emit_vert(&mut vert_idx, px - nx * dist, py - ny * dist, pz - nz * dist, nx, ny, nz);
                    }
                }
            }
        }
    }
    vert_idx as u32
}
