//! T13 NGE Author 2.0 — Wave 19: Unified 2D Secondary Engine & Adaptive Box-Model / Node-Based GUI/HUD Engine
//! Zero external crates.io dependencies. Deterministic (no Math.random()).
//!
//! 19.1 Adaptive Named Box-Model Layout + Node Animation Evaluator:
//!   - `NODE_LAYOUT_IN`: [f32; 512 * 12]
//!       [0] parent_idx (-1.0 for root)
//!       [1] anchor_x (0..1)
//!       [2] anchor_y (0..1)
//!       [3] offset_x (px)
//!       [4] offset_y (px)
//!       [5] width (px, <=0 uses pct of parent)
//!       [6] height (px, <=0 uses pct of parent)
//!       [7] width_pct (0..1, used if width <= 0)
//!       [8] height_pct (0..1, used if height <= 0)
//!       [9] margin (uniform px)
//!       [10] padding (uniform px)
//!       [11] flags (bit 0: visible, bit 1: interactive)
//!   - `NODE_ANIM_IN`: [f32; 512 * 8]
//!       [0] state (0=hidden, 1=revealing, 2=visible, 3=hiding)
//!       [1] reveal_t (0..1)
//!       [2] wobble_amp (rad)
//!       [3] wobble_freq (Hz)
//!       [4] shake_amp (px, decays)
//!       [5] glitch_amt (0..1)
//!       [6] pulse_amp (0..1)
//!       [7] pulse_freq (Hz)
//!   - `NODE_RECT_OUT`: [f32; 512 * 10]
//!       [0] x
//!       [1] y
//!       [2] w
//!       [3] h
//!       [4] opacity
//!       [5] scale_x
//!       [6] scale_y
//!       [7] rot_rad
//!       [8] glitch_x
//!       [9] visible_flag (0.0 or 1.0)
//!
//! 19.2 2D Secondary Engine:
//!   - `SPRITES_2D`: [f32; 1024 * 8]
//!       [0] x, [1] y, [2] w, [3] h, [4] vx, [5] vy, [6] parallax (1.0=world), [7] layer_id
//!   - `VISIBLE_SPRITES_OUT`: [u32; 1024]

const MAX_GUI_NODES: usize = 512;
const NODE_LAYOUT_STRIDE: usize = 12;
const NODE_ANIM_STRIDE: usize = 8;
const NODE_RECT_STRIDE: usize = 10;

const MAX_SPRITES_2D: usize = 1024;
const SPRITE_STRIDE: usize = 8;

static mut NODE_LAYOUT_IN: [f32; MAX_GUI_NODES * NODE_LAYOUT_STRIDE] =
    [0.0; MAX_GUI_NODES * NODE_LAYOUT_STRIDE];
static mut NODE_ANIM_IN: [f32; MAX_GUI_NODES * NODE_ANIM_STRIDE] =
    [0.0; MAX_GUI_NODES * NODE_ANIM_STRIDE];
static mut NODE_RECT_OUT: [f32; MAX_GUI_NODES * NODE_RECT_STRIDE] =
    [0.0; MAX_GUI_NODES * NODE_RECT_STRIDE];

static mut SPRITES_2D: [f32; MAX_SPRITES_2D * SPRITE_STRIDE] =
    [0.0; MAX_SPRITES_2D * SPRITE_STRIDE];
static mut VISIBLE_SPRITES_OUT: [u32; MAX_SPRITES_2D] = [0u32; MAX_SPRITES_2D];
static mut TILEMAP_BOUNDS_OUT: [i32; 4] = [0i32; 4];

#[inline]
fn hash_u32(mut x: u32) -> u32 {
    x ^= x >> 16;
    x = x.wrapping_mul(0x7feb_352d);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846c_a68b);
    x ^= x >> 16;
    x
}

#[inline]
fn hash_f32_signed(seed: u32) -> f32 {
    let h = hash_u32(seed);
    ((h as f32) / (u32::MAX as f32)) * 2.0 - 1.0
}

#[inline]
fn smoothstep(t: f32) -> f32 {
    let c = t.clamp(0.0, 1.0);
    c * c * (3.0 - 2.0 * c)
}

#[no_mangle]
pub extern "C" fn t13_gui_layout_in_ptr() -> *mut f32 {
    unsafe { NODE_LAYOUT_IN.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_gui_anim_in_ptr() -> *mut f32 {
    unsafe { NODE_ANIM_IN.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_gui_rect_out_ptr() -> *mut f32 {
    unsafe { NODE_RECT_OUT.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_2d_sprites_ptr() -> *mut f32 {
    unsafe { SPRITES_2D.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_2d_visible_sprites_ptr() -> *mut u32 {
    unsafe { VISIBLE_SPRITES_OUT.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_2d_tilemap_bounds_ptr() -> *mut i32 {
    unsafe { TILEMAP_BOUNDS_OUT.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_gui_reset() {
    unsafe {
        NODE_LAYOUT_IN = [0.0; MAX_GUI_NODES * NODE_LAYOUT_STRIDE];
        NODE_ANIM_IN = [0.0; MAX_GUI_NODES * NODE_ANIM_STRIDE];
        NODE_RECT_OUT = [0.0; MAX_GUI_NODES * NODE_RECT_STRIDE];
    }
}

/// Evaluates adaptive named box-model layout + animations for `node_count` nodes.
/// Nodes should be ordered parent-before-child. Returns number of visible nodes.
#[no_mangle]
pub extern "C" fn t13_gui_layout_and_animate(
    node_count: u32,
    viewport_w: f32,
    viewport_h: f32,
    time_sec: f32,
    dt: f32,
) -> u32 {
    let n = (node_count as usize).min(MAX_GUI_NODES);
    let mut visible_count = 0u32;
    let tau = core::f32::consts::TAU;
    let anim_speed = if dt > 0.0 { dt * 5.0 } else { 0.0 };

    unsafe {
        for i in 0..n {
            let lb = i * NODE_LAYOUT_STRIDE;
            let ab = i * NODE_ANIM_STRIDE;
            let ob = i * NODE_RECT_STRIDE;

            let parent_idx = NODE_LAYOUT_IN[lb] as i32;
            let anchor_x = NODE_LAYOUT_IN[lb + 1];
            let anchor_y = NODE_LAYOUT_IN[lb + 2];
            let offset_x = NODE_LAYOUT_IN[lb + 3];
            let offset_y = NODE_LAYOUT_IN[lb + 4];
            let raw_w = NODE_LAYOUT_IN[lb + 5];
            let raw_h = NODE_LAYOUT_IN[lb + 6];
            let w_pct = NODE_LAYOUT_IN[lb + 7];
            let h_pct = NODE_LAYOUT_IN[lb + 8];
            let margin = NODE_LAYOUT_IN[lb + 9];
            let _padding = NODE_LAYOUT_IN[lb + 10];
            let flags = NODE_LAYOUT_IN[lb + 11] as u32;

            // Resolve parent box
            let (px, py, pw, ph) = if parent_idx >= 0 && (parent_idx as usize) < i {
                let pb = (parent_idx as usize) * NODE_RECT_STRIDE;
                (
                    NODE_RECT_OUT[pb],
                    NODE_RECT_OUT[pb + 1],
                    NODE_RECT_OUT[pb + 2],
                    NODE_RECT_OUT[pb + 3],
                )
            } else {
                (0.0, 0.0, viewport_w, viewport_h)
            };

            let w = if raw_w > 0.0 {
                raw_w
            } else {
                (pw * w_pct - margin * 2.0).max(0.0)
            };
            let h = if raw_h > 0.0 {
                raw_h
            } else {
                (ph * h_pct - margin * 2.0).max(0.0)
            };

            let mut x = px + (pw - w) * anchor_x + offset_x + margin;
            let mut y = py + (ph - h) * anchor_y + offset_y + margin;

            // Advance reveal/hide animation state
            let mut state = NODE_ANIM_IN[ab] as i32;
            let mut reveal_t = NODE_ANIM_IN[ab + 1];
            let wobble_amp = NODE_ANIM_IN[ab + 2];
            let wobble_freq = NODE_ANIM_IN[ab + 3];
            let mut shake_amp = NODE_ANIM_IN[ab + 4];
            let glitch_amt = NODE_ANIM_IN[ab + 5];
            let pulse_amp = NODE_ANIM_IN[ab + 6];
            let pulse_freq = NODE_ANIM_IN[ab + 7];

            if state == 1 {
                // revealing
                reveal_t = (reveal_t + anim_speed).min(1.0);
                if reveal_t >= 1.0 {
                    state = 2; // visible
                }
            } else if state == 3 {
                // hiding
                reveal_t = (reveal_t - anim_speed).max(0.0);
                if reveal_t <= 0.0 {
                    state = 0; // hidden
                }
            } else if state == 2 {
                reveal_t = 1.0;
            } else {
                reveal_t = 0.0;
            }

            // Decay shake smoothly
            if shake_amp > 0.0 && dt > 0.0 {
                let decay = (-dt * 8.0).exp();
                shake_amp *= decay;
                if shake_amp < 0.05 {
                    shake_amp = 0.0;
                }
            }

            NODE_ANIM_IN[ab] = state as f32;
            NODE_ANIM_IN[ab + 1] = reveal_t;
            NODE_ANIM_IN[ab + 4] = shake_amp;

            let eased = smoothstep(reveal_t);
            let opacity = eased;
            let pulse = if pulse_amp > 0.0 {
                1.0 + pulse_amp * (time_sec * pulse_freq * tau).sin()
            } else {
                1.0
            };
            let scale = (0.85 + 0.15 * eased) * pulse;
            let rot_rad = if wobble_amp > 0.0 {
                wobble_amp * (time_sec * wobble_freq * tau).sin()
            } else {
                0.0
            };

            let tick_seed = (time_sec * 60.0) as u32 ^ ((i as u32).wrapping_mul(7919));
            if shake_amp > 0.0 {
                x += hash_f32_signed(tick_seed.wrapping_add(17)) * shake_amp;
                y += hash_f32_signed(tick_seed.wrapping_add(31)) * shake_amp;
            }
            let glitch_x = if glitch_amt > 0.0 {
                let gate = hash_u32(tick_seed.wrapping_add(101)) & 0xFF;
                if gate > 180 {
                    hash_f32_signed(tick_seed.wrapping_add(211)) * glitch_amt * 18.0
                } else {
                    0.0
                }
            } else {
                0.0
            };

            let is_visible = (flags & 1) != 0 && opacity > 0.001;
            if is_visible {
                visible_count += 1;
            }

            NODE_RECT_OUT[ob] = x;
            NODE_RECT_OUT[ob + 1] = y;
            NODE_RECT_OUT[ob + 2] = w;
            NODE_RECT_OUT[ob + 3] = h;
            NODE_RECT_OUT[ob + 4] = opacity;
            NODE_RECT_OUT[ob + 5] = scale;
            NODE_RECT_OUT[ob + 6] = scale;
            NODE_RECT_OUT[ob + 7] = rot_rad;
            NODE_RECT_OUT[ob + 8] = glitch_x;
            NODE_RECT_OUT[ob + 9] = if is_visible { 1.0 } else { 0.0 };
        }
    }

    visible_count
}

/// Top-most hit test over interactive & visible GUI nodes. Returns node index or -1.
#[no_mangle]
pub extern "C" fn t13_gui_hit_test(node_count: u32, px: f32, py: f32) -> i32 {
    let n = (node_count as usize).min(MAX_GUI_NODES);
    unsafe {
        for i in (0..n).rev() {
            let lb = i * NODE_LAYOUT_STRIDE;
            let ob = i * NODE_RECT_STRIDE;
            let flags = NODE_LAYOUT_IN[lb + 11] as u32;
            if (flags & 3) != 3 {
                continue;
            }
            if NODE_RECT_OUT[ob + 9] < 0.5 {
                continue;
            }
            let x = NODE_RECT_OUT[ob];
            let y = NODE_RECT_OUT[ob + 1];
            let w = NODE_RECT_OUT[ob + 2];
            let h = NODE_RECT_OUT[ob + 3];
            if px >= x && px <= x + w && py >= y && py <= y + h {
                return i as i32;
            }
        }
    }
    -1
}

/// Advances 2D sprites by `dt` and culls against camera rect with per-sprite parallax.
/// Writes visible sprite indices to `VISIBLE_SPRITES_OUT` and returns the count.
#[no_mangle]
pub extern "C" fn t13_2d_step_sprites_and_cull(
    sprite_count: u32,
    dt: f32,
    cam_x: f32,
    cam_y: f32,
    view_w: f32,
    view_h: f32,
) -> u32 {
    let n = (sprite_count as usize).min(MAX_SPRITES_2D);
    let mut visible = 0usize;
    unsafe {
        for i in 0..n {
            let b = i * SPRITE_STRIDE;
            SPRITES_2D[b] += SPRITES_2D[b + 4] * dt;
            SPRITES_2D[b + 1] += SPRITES_2D[b + 5] * dt;

            let sx = SPRITES_2D[b];
            let sy = SPRITES_2D[b + 1];
            let sw = SPRITES_2D[b + 2];
            let sh = SPRITES_2D[b + 3];
            let parallax = SPRITES_2D[b + 6];

            let screen_x = sx - cam_x * parallax;
            let screen_y = sy - cam_y * parallax;

            if screen_x + sw >= 0.0
                && screen_x <= view_w
                && screen_y + sh >= 0.0
                && screen_y <= view_h
            {
                VISIBLE_SPRITES_OUT[visible] = i as u32;
                visible += 1;
            }
        }
    }
    visible as u32
}

/// Computes visible tilemap bounds `[min_tx, min_ty, max_tx, max_ty]` for culling.
#[no_mangle]
pub extern "C" fn t13_2d_tilemap_visible_bounds(
    cam_x: f32,
    cam_y: f32,
    view_w: f32,
    view_h: f32,
    tile_size: f32,
    map_w: u32,
    map_h: u32,
) -> *const i32 {
    let ts = if tile_size > 0.0 { tile_size } else { 16.0 };
    let max_x_bound = (map_w as i32 - 1).max(0);
    let max_y_bound = (map_h as i32 - 1).max(0);
    let min_tx = (cam_x / ts).floor() as i32;
    let min_ty = (cam_y / ts).floor() as i32;
    let max_tx = ((cam_x + view_w) / ts).floor() as i32;
    let max_ty = ((cam_y + view_h) / ts).floor() as i32;

    unsafe {
        TILEMAP_BOUNDS_OUT[0] = min_tx.clamp(0, max_x_bound);
        TILEMAP_BOUNDS_OUT[1] = min_ty.clamp(0, max_y_bound);
        TILEMAP_BOUNDS_OUT[2] = max_tx.clamp(0, max_x_bound);
        TILEMAP_BOUNDS_OUT[3] = max_ty.clamp(0, max_y_bound);
        TILEMAP_BOUNDS_OUT.as_ptr()
    }
}
