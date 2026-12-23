//! E4: u64 Bitset WFC Solver & D8 Hydraulic/Thermal Chunk Erosion.
//! Zero external crates.io dependencies.

use t13_abi::Xoshiro256ss;

// ---------------------------------------------------------------------------
// Bitset WFC (max 32x32 grid, max 64 tiles)
// ---------------------------------------------------------------------------
const MAX_WFC_CELLS: usize = 1024;
const MAX_WFC_TILES: usize = 64;

static mut WFC_DOMAINS: [u64; MAX_WFC_CELLS] = [0; MAX_WFC_CELLS];
static mut WFC_TILES: [u32; MAX_WFC_CELLS] = [0; MAX_WFC_CELLS];
static mut WFC_ADJ: [u64; MAX_WFC_TILES] = [0; MAX_WFC_TILES];
static mut WFC_QUEUE: [u32; MAX_WFC_CELLS] = [0; MAX_WFC_CELLS];

#[no_mangle]
pub extern "C" fn t13_wfc_domains_ptr() -> *mut u64 {
    core::ptr::addr_of_mut!(WFC_DOMAINS) as *mut u64
}

#[no_mangle]
pub extern "C" fn t13_wfc_tiles_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(WFC_TILES) as *mut u32
}

#[no_mangle]
pub extern "C" fn t13_wfc_adj_ptr() -> *mut u64 {
    core::ptr::addr_of_mut!(WFC_ADJ) as *mut u64
}

#[no_mangle]
pub extern "C" fn t13_wfc_collapse(width: u32, height: u32, tile_count: u32, seed: u64) -> u32 {
    let w = width.clamp(1, 32) as usize;
    let h = height.clamp(1, 32) as usize;
    let cells = w * h;
    let tc = tile_count.clamp(1, 64) as usize;
    let full_mask: u64 = if tc >= 64 { u64::MAX } else { (1u64 << tc) - 1 };
    let mut rng = Xoshiro256ss::from_seed(seed);

    unsafe {
        for i in 0..cells {
            WFC_DOMAINS[i] = full_mask;
            WFC_TILES[i] = 0;
        }

        let mut collapsed = 0u32;
        loop {
            // Find uncollapsed cell with minimum entropy (>1 bits)
            let mut best_idx: Option<usize> = None;
            let mut best_bits = u32::MAX;
            for i in 0..cells {
                let d = WFC_DOMAINS[i];
                let ones = d.count_ones();
                if ones == 0 {
                    return 0; // Contradiction
                }
                if ones > 1 && ones < best_bits {
                    best_bits = ones;
                    best_idx = Some(i);
                }
            }

            let Some(cell) = best_idx else {
                break; // All cells collapsed
            };

            // Choose a valid tile deterministically from cell's domain
            let domain = WFC_DOMAINS[cell];
            let pick = rng.next_die(domain.count_ones());
            let mut seen = 0u32;
            let mut chosen = 0u32;
            for t in 0..tc {
                if (domain & (1u64 << t)) != 0 {
                    if seen == pick {
                        chosen = t as u32;
                        break;
                    }
                    seen += 1;
                }
            }
            WFC_DOMAINS[cell] = 1u64 << chosen;
            WFC_TILES[cell] = chosen;
            collapsed += 1;

            // BFS constraint propagation
            let mut head = 0usize;
            let mut tail = 0usize;
            WFC_QUEUE[tail] = cell as u32;
            tail = (tail + 1) % MAX_WFC_CELLS;

            while head != tail {
                let cur = WFC_QUEUE[head] as usize;
                head = (head + 1) % MAX_WFC_CELLS;
                let cur_dom = WFC_DOMAINS[cur];
                let mut allowed_neighbors = 0u64;
                for t in 0..tc {
                    if (cur_dom & (1u64 << t)) != 0 {
                        allowed_neighbors |= WFC_ADJ[t];
                    }
                }
                let cx = (cur % w) as i32;
                let cy = (cur / w) as i32;
                const OFFSETS: [(i32, i32); 4] = [(-1, 0), (1, 0), (0, -1), (0, 1)];
                for &(dx, dy) in &OFFSETS {
                    let nx = cx + dx;
                    let ny = cy + dy;
                    if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
                        continue;
                    }
                    let nidx = ny as usize * w + nx as usize;
                    let prev = WFC_DOMAINS[nidx];
                    let next = prev & allowed_neighbors;
                    if next == 0 {
                        return 0; // Contradiction
                    }
                    if next != prev {
                        WFC_DOMAINS[nidx] = next;
                        if next.count_ones() == 1 {
                            WFC_TILES[nidx] = next.trailing_zeros();
                        }
                        WFC_QUEUE[tail] = nidx as u32;
                        tail = (tail + 1) % MAX_WFC_CELLS;
                    }
                }
            }
        }

        // Ensure every single-bit cell writes its tile ID
        for i in 0..cells {
            if WFC_DOMAINS[i].count_ones() == 1 {
                WFC_TILES[i] = WFC_DOMAINS[i].trailing_zeros();
            }
        }
        cells as u32 + collapsed * 0
    }
}

// ---------------------------------------------------------------------------
// D8 Hydraulic + Thermal Chunk Erosion (max 64x64)
// ---------------------------------------------------------------------------
const MAX_HF_CELLS: usize = 4096;
static mut HEIGHTFIELD_BUF: [f32; MAX_HF_CELLS] = [0.0; MAX_HF_CELLS];
static mut EROSION_DELTA_BUF: [f32; MAX_HF_CELLS] = [0.0; MAX_HF_CELLS];

#[no_mangle]
pub extern "C" fn t13_heightfield_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(HEIGHTFIELD_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_erosion_delta_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(EROSION_DELTA_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_erode_chunk_d8(
    width: u32,
    height: u32,
    iterations: u32,
    rain_rate: f32,
    thermal_talus: f32,
    erosion_rate: f32,
) -> f32 {
    let w = width.clamp(2, 64) as usize;
    let h = height.clamp(2, 64) as usize;
    let cells = w * h;
    let iters = iterations.max(1).min(64);
    let mut total_eroded = 0.0f32;

    const D8: [(i32, i32); 8] = [
        (-1, -1), (0, -1), (1, -1),
        (-1,  0),          (1,  0),
        (-1,  1), (0,  1), (1,  1),
    ];

    unsafe {
        for i in 0..cells {
            EROSION_DELTA_BUF[i] = 0.0;
        }
        for _ in 0..iters {
            for y in 0..h {
                for x in 0..w {
                    let idx = y * w + x;
                    let cur = HEIGHTFIELD_BUF[idx];
                    let mut steepest_drop = 0.0f32;
                    let mut target_idx = idx;

                    for &(dx, dy) in &D8 {
                        let nx = x as i32 + dx;
                        let ny = y as i32 + dy;
                        if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
                            continue;
                        }
                        let nidx = ny as usize * w + nx as usize;
                        let drop = cur - HEIGHTFIELD_BUF[nidx];
                        if drop > steepest_drop {
                            steepest_drop = drop;
                            target_idx = nidx;
                        }
                    }

                    if target_idx != idx {
                        let hydraulic = steepest_drop * rain_rate * erosion_rate;
                        let thermal = if steepest_drop > thermal_talus {
                            (steepest_drop - thermal_talus) * 0.25
                        } else {
                            0.0
                        };
                        let transfer = (hydraulic + thermal).min(steepest_drop * 0.45).max(0.0);
                        HEIGHTFIELD_BUF[idx] -= transfer;
                        HEIGHTFIELD_BUF[target_idx] += transfer;
                        EROSION_DELTA_BUF[idx] -= transfer;
                        EROSION_DELTA_BUF[target_idx] += transfer;
                        total_eroded += transfer;
                    }
                }
            }
        }
    }
    total_eroded
}
