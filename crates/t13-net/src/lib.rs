//! T13 NGE Author 2.0 — Wave 22.1: Delta Snapshot Codec, Role Redaction & Multi-Seat Lobby (`t13-net`)
//! Zero external crates.io dependencies.

#![allow(static_mut_refs)]

const MAX_NET_ENTITIES: usize = 256;
const STATE_STRIDE: usize = 8;
const MAX_LOBBY_SEATS: usize = 32;

static mut NET_PREV_STATE: [f32; MAX_NET_ENTITIES * STATE_STRIDE] =
    [0.0; MAX_NET_ENTITIES * STATE_STRIDE];
static mut NET_CURR_STATE: [f32; MAX_NET_ENTITIES * STATE_STRIDE] =
    [0.0; MAX_NET_ENTITIES * STATE_STRIDE];
static mut NET_DELTA_IDS: [u32; MAX_NET_ENTITIES] = [0u32; MAX_NET_ENTITIES];

static mut NET_ENTITY_MASKS: [u32; MAX_NET_ENTITIES] = [0u32; MAX_NET_ENTITIES];
static mut NET_VISIBLE_IDS: [u32; MAX_NET_ENTITIES] = [0u32; MAX_NET_ENTITIES];

static mut LOBBY_SEATS: [i32; MAX_LOBBY_SEATS] = [-1; MAX_LOBBY_SEATS];
static mut LOBBY_READY: [u8; MAX_LOBBY_SEATS] = [0u8; MAX_LOBBY_SEATS];

#[no_mangle]
pub extern "C" fn t13_net_prev_state_ptr() -> *mut f32 {
    unsafe { NET_PREV_STATE.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_net_curr_state_ptr() -> *mut f32 {
    unsafe { NET_CURR_STATE.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_net_delta_ids_ptr() -> *mut u32 {
    unsafe { NET_DELTA_IDS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_net_entity_masks_ptr() -> *mut u32 {
    unsafe { NET_ENTITY_MASKS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_net_visible_ids_ptr() -> *mut u32 {
    unsafe { NET_VISIBLE_IDS.as_mut_ptr() }
}

/// Identifies entities whose state changed by more than `epsilon` vs previous snapshot.
#[no_mangle]
pub extern "C" fn t13_net_delta_encode(entity_count: u32, epsilon: f32) -> u32 {
    let n = (entity_count as usize).min(MAX_NET_ENTITIES);
    let mut dirty = 0usize;
    unsafe {
        for i in 0..n {
            let b = i * STATE_STRIDE;
            let mut changed = false;
            for k in 0..STATE_STRIDE {
                if (NET_CURR_STATE[b + k] - NET_PREV_STATE[b + k]).abs() > epsilon {
                    changed = true;
                    break;
                }
            }
            if changed {
                NET_DELTA_IDS[dirty] = i as u32;
                dirty += 1;
                for k in 0..STATE_STRIDE {
                    NET_PREV_STATE[b + k] = NET_CURR_STATE[b + k];
                }
            }
        }
    }
    dirty as u32
}

/// Deterministic FNV-1a 64-bit checksum over `NET_CURR_STATE`.
#[no_mangle]
pub extern "C" fn t13_net_snapshot_checksum(entity_count: u32) -> u64 {
    let n = (entity_count as usize).min(MAX_NET_ENTITIES);
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    unsafe {
        for i in 0..(n * STATE_STRIDE) {
            let bits = NET_CURR_STATE[i].to_bits();
            h ^= bits as u64;
            h = h.wrapping_mul(0x0100_0000_01b3);
        }
    }
    h
}

/// Role-redacted information-asymmetry visibility filter.
#[no_mangle]
pub extern "C" fn t13_net_redact_for_role(entity_count: u32, viewer_role_mask: u32) -> u32 {
    let n = (entity_count as usize).min(MAX_NET_ENTITIES);
    let mut vis = 0usize;
    unsafe {
        for i in 0..n {
            if (NET_ENTITY_MASKS[i] & viewer_role_mask) != 0 {
                NET_VISIBLE_IDS[vis] = i as u32;
                vis += 1;
            }
        }
    }
    vis as u32
}

#[no_mangle]
pub extern "C" fn t13_net_lobby_reset() {
    unsafe {
        LOBBY_SEATS = [-1; MAX_LOBBY_SEATS];
        LOBBY_READY = [0u8; MAX_LOBBY_SEATS];
    }
}

/// Assigns `peer_id` to `seat_idx`. Returns `-1` if seat is invalid or already occupied.
#[no_mangle]
pub extern "C" fn t13_net_lobby_assign_seat(seat_idx: u32, peer_id: i32) -> i32 {
    let s = seat_idx as usize;
    if s >= MAX_LOBBY_SEATS || peer_id < 0 {
        return -1;
    }
    unsafe {
        if LOBBY_SEATS[s] != -1 {
            return -1;
        }
        LOBBY_SEATS[s] = peer_id;
        peer_id
    }
}

#[no_mangle]
pub extern "C" fn t13_net_lobby_set_ready(seat_idx: u32, ready: u32) -> u32 {
    let s = seat_idx as usize;
    if s >= MAX_LOBBY_SEATS {
        return 0;
    }
    unsafe {
        LOBBY_READY[s] = if ready != 0 { 1 } else { 0 };
        LOBBY_READY[s] as u32
    }
}

#[no_mangle]
pub extern "C" fn t13_net_lobby_ready_count(seat_count: u32) -> u32 {
    let n = (seat_count as usize).min(MAX_LOBBY_SEATS);
    let mut cnt = 0u32;
    unsafe {
        for i in 0..n {
            if LOBBY_SEATS[i] >= 0 && LOBBY_READY[i] != 0 {
                cnt += 1;
            }
        }
    }
    cnt
}
