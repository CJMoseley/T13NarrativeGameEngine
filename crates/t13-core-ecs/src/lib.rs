//! T13 NGE Author 2.0 Core ECS, Canonical Scope Tags (`scopes.json`),
//! `u128` Boolean Tag Bitmask & Universal 5-Mode `TemporalOrchestrator` (Wave 16).
//! Zero external crates.io dependencies.

use t13_abi::Xoshiro256ss;

// ---------------------------------------------------------------------------
// 16.1: Generational ECS (4,096 entities, 14 Origins, 10 Canonical Scopes, u128 Tags)
// ---------------------------------------------------------------------------
const MAX_ENTITIES: usize = 4096;
const DEFAULT_SCOPE_GAME: u8 = 5; // scopes.json: 5 = "game"

static mut ALIVE: [u8; MAX_ENTITIES] = [0; MAX_ENTITIES];
static mut GENERATION: [u32; MAX_ENTITIES] = [1; MAX_ENTITIES];
static mut ORIGIN: [u8; MAX_ENTITIES] = [0; MAX_ENTITIES];
static mut SCOPE: [u8; MAX_ENTITIES] = [DEFAULT_SCOPE_GAME; MAX_ENTITIES];
static mut TAGS_LO: [u64; MAX_ENTITIES] = [0; MAX_ENTITIES];
static mut TAGS_HI: [u64; MAX_ENTITIES] = [0; MAX_ENTITIES];
// [px, py, pz, yaw, pitch, scale, speed, flags]
static mut TRANSFORMS: [f32; MAX_ENTITIES * 8] = [0.0; MAX_ENTITIES * 8];
static mut QUERY_OUT: [u32; MAX_ENTITIES] = [0; MAX_ENTITIES];

#[inline]
fn pack_handle(generation: u32, slot: usize) -> u32 {
    (generation << 16) | (slot as u32 & 0xFFFF)
}

#[inline]
fn unpack_handle(handle: u32) -> (u32, usize) {
    (handle >> 16, (handle & 0xFFFF) as usize)
}

#[inline]
unsafe fn valid_slot(handle: u32) -> Option<usize> {
    let (gen, slot) = unpack_handle(handle);
    if slot < MAX_ENTITIES && ALIVE[slot] != 0 && GENERATION[slot] == gen {
        Some(slot)
    } else {
        None
    }
}

#[no_mangle]
pub extern "C" fn t13_ecs_reset() {
    unsafe {
        ALIVE = [0; MAX_ENTITIES];
        GENERATION = [1; MAX_ENTITIES];
        ORIGIN = [0; MAX_ENTITIES];
        SCOPE = [DEFAULT_SCOPE_GAME; MAX_ENTITIES];
        TAGS_LO = [0; MAX_ENTITIES];
        TAGS_HI = [0; MAX_ENTITIES];
        TRANSFORMS = [0.0; MAX_ENTITIES * 8];
    }
}

#[no_mangle]
pub extern "C" fn t13_ecs_spawn(origin: u32, tags_lo: u64, tags_hi: u64) -> u32 {
    unsafe {
        for slot in 0..MAX_ENTITIES {
            if ALIVE[slot] == 0 {
                ALIVE[slot] = 1;
                ORIGIN[slot] = (origin.min(13)) as u8;
                SCOPE[slot] = DEFAULT_SCOPE_GAME;
                TAGS_LO[slot] = tags_lo;
                TAGS_HI[slot] = tags_hi;
                let tb = slot * 8;
                TRANSFORMS[tb] = 0.0;
                TRANSFORMS[tb + 1] = 0.0;
                TRANSFORMS[tb + 2] = 0.0;
                TRANSFORMS[tb + 3] = 0.0;
                TRANSFORMS[tb + 4] = 0.0;
                TRANSFORMS[tb + 5] = 1.0;
                TRANSFORMS[tb + 6] = 0.0;
                TRANSFORMS[tb + 7] = 0.0;
                return pack_handle(GENERATION[slot], slot);
            }
        }
    }
    u32::MAX
}

#[no_mangle]
pub extern "C" fn t13_ecs_despawn(handle: u32) -> u32 {
    unsafe {
        if let Some(slot) = valid_slot(handle) {
            ALIVE[slot] = 0;
            GENERATION[slot] = GENERATION[slot].wrapping_add(1).max(1);
            TAGS_LO[slot] = 0;
            TAGS_HI[slot] = 0;
            return 1;
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn t13_ecs_is_alive(handle: u32) -> u32 {
    unsafe {
        if valid_slot(handle).is_some() { 1 } else { 0 }
    }
}

#[no_mangle]
pub extern "C" fn t13_ecs_alive_count() -> u32 {
    let mut c = 0u32;
    unsafe {
        for i in 0..MAX_ENTITIES {
            if ALIVE[i] != 0 {
                c += 1;
            }
        }
    }
    c
}

#[no_mangle]
pub extern "C" fn t13_ecs_set_scope(handle: u32, scope: u32) -> u32 {
    unsafe {
        if let Some(slot) = valid_slot(handle) {
            SCOPE[slot] = scope.min(9) as u8;
            return 1;
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn t13_ecs_get_scope(handle: u32) -> i32 {
    unsafe {
        if let Some(slot) = valid_slot(handle) {
            return SCOPE[slot] as i32;
        }
    }
    -1
}

#[no_mangle]
pub extern "C" fn t13_ecs_set_tags(handle: u32, tags_lo: u64, tags_hi: u64) -> u32 {
    unsafe {
        if let Some(slot) = valid_slot(handle) {
            TAGS_LO[slot] = tags_lo;
            TAGS_HI[slot] = tags_hi;
            return 1;
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn t13_ecs_has_all_tags(handle: u32, req_lo: u64, req_hi: u64) -> u32 {
    unsafe {
        if let Some(slot) = valid_slot(handle) {
            if (TAGS_LO[slot] & req_lo) == req_lo && (TAGS_HI[slot] & req_hi) == req_hi {
                return 1;
            }
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn t13_ecs_query_tags(req_lo: u64, req_hi: u64, origin_filter: i32) -> u32 {
    let mut hits = 0usize;
    unsafe {
        for slot in 0..MAX_ENTITIES {
            if ALIVE[slot] == 0 {
                continue;
            }
            if origin_filter >= 0 && ORIGIN[slot] as i32 != origin_filter {
                continue;
            }
            if (TAGS_LO[slot] & req_lo) == req_lo && (TAGS_HI[slot] & req_hi) == req_hi {
                QUERY_OUT[hits] = pack_handle(GENERATION[slot], slot);
                hits += 1;
            }
        }
    }
    hits as u32
}

/// Filter live entities by required `u128` tags AND allowed canonical `scopes.json` bitmask (`0..=9`).
#[no_mangle]
pub extern "C" fn t13_ecs_query_scoped(req_lo: u64, req_hi: u64, allowed_scope_mask: u32) -> u32 {
    let mut hits = 0usize;
    unsafe {
        for slot in 0..MAX_ENTITIES {
            if ALIVE[slot] == 0 {
                continue;
            }
            let scope_bit = 1u32 << (SCOPE[slot] as u32);
            if (allowed_scope_mask & scope_bit) == 0 {
                continue;
            }
            if (TAGS_LO[slot] & req_lo) == req_lo && (TAGS_HI[slot] & req_hi) == req_hi {
                QUERY_OUT[hits] = pack_handle(GENERATION[slot], slot);
                hits += 1;
            }
        }
    }
    hits as u32
}

#[no_mangle]
pub extern "C" fn t13_ecs_query_out_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(QUERY_OUT) as *mut u32
}

#[no_mangle]
pub extern "C" fn t13_ecs_transforms_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(TRANSFORMS) as *mut f32
}

// ---------------------------------------------------------------------------
// 16.2: Universal 5-Mode TemporalOrchestrator & Sway Duration Quantizer
// ---------------------------------------------------------------------------
// Modes: 0=STRICT_TURN, 1=HYBRID_TIME_SLICED, 2=CONTINUOUS_INITIATIVE_PACED,
//        3=RHYTHM_QUANTIZED_TURN, 4=FREE_FORM

#[no_mangle]
pub extern "C" fn t13_sway_chi_to_ticks(chi_tier: u32, tick_hz: u32, round_sec: f32) -> u32 {
    let hz = tick_hz.max(1) as f64;
    let rsec = (round_sec.max(0.1)) as f64;
    let secs = match chi_tier {
        0 => return 1,           // Instant = 1 fixed tick
        1 => rsec * 0.25,        // Action / Ordeal Phase
        2 => rsec * 0.5,         // Seconds / Ordeal Stage
        3 => rsec,               // Ordeal Round
        4 => rsec * 3.0,         // A Moment (3 Rounds)
        5 => 300.0,              // <5 Minutes / Short Scene
        6 => 3600.0,             // <60 Minutes
        7 => 7200.0,             // <120 Minutes
        8 => 28800.0,            // <8 Hours
        9 => 36000.0,            // <10 Hours
        10 => 43200.0,           // <12 Hours
        11 => 57600.0,           // <16 Hours
        12..=15 => 21600.0,      // Until Dawn/Dusk/Noon/Midnight (~6h anchor)
        _ => 86400.0 * ((chi_tier - 15).min(365) as f64), // Lunar/Day tiers
    };
    let ticks = (secs * hz).round();
    if ticks >= u32::MAX as f64 {
        u32::MAX
    } else {
        (ticks as u32).max(1)
    }
}

/// Maps required speed (`distance_m / slice_sec`) to gait: 0=sneak, 1=walk, 2=jog, 3=run, 4=sprint.
#[no_mangle]
pub extern "C" fn t13_distance_to_gait(distance_m: f32, slice_sec: f32) -> u32 {
    let speed = distance_m.max(0.0) / slice_sec.max(0.1);
    if speed < 1.2 {
        0 // sneak
    } else if speed < 2.2 {
        1 // walk
    } else if speed < 4.0 {
        2 // jog
    } else if speed < 6.0 {
        3 // run
    } else {
        4 // sprint
    }
}

/// Opt-in rhythm-quantized turn window check.
#[no_mangle]
pub extern "C" fn t13_rhythm_window_check(
    time_sec: f32,
    bpm: f32,
    window_sec: f32,
    enabled: u32,
) -> u32 {
    if enabled == 0 || bpm <= 0.0 || window_sec <= 0.0 {
        return 0;
    }
    let period = 60.0 / bpm;
    let phase = ((time_sec % period) + period) % period;
    let dist = phase.min(period - phase);
    if dist <= window_sec { 1 } else { 0 }
}

const MAX_ACTORS: usize = 256;
// Stride 8 u32: [state, charge_rem, active_rem, recovery_rem, cooldown_rem, initiative, stunned, faction]
// state: 0=idle, 1=charging, 2=active, 3=recovery, 4=cooldown
static mut TEMPORAL_ACTORS: [u32; MAX_ACTORS * 8] = [0; MAX_ACTORS * 8];

#[no_mangle]
pub extern "C" fn t13_temporal_actors_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(TEMPORAL_ACTORS) as *mut u32
}

#[no_mangle]
pub extern "C" fn t13_temporal_begin_freeform_action(
    actor_idx: u32,
    charge_ticks: u32,
    active_ticks: u32,
    recovery_ticks: u32,
    cooldown_ticks: u32,
) -> u32 {
    let i = actor_idx as usize;
    if i >= MAX_ACTORS {
        return 0;
    }
    let b = i * 8;
    unsafe {
        // Must be idle (0) and not stunned (b+6 == 0)
        if TEMPORAL_ACTORS[b] != 0 || TEMPORAL_ACTORS[b + 6] != 0 {
            return 0;
        }
        TEMPORAL_ACTORS[b + 1] = charge_ticks;
        TEMPORAL_ACTORS[b + 2] = active_ticks;
        TEMPORAL_ACTORS[b + 3] = recovery_ticks;
        TEMPORAL_ACTORS[b + 4] = cooldown_ticks;
        TEMPORAL_ACTORS[b] = if charge_ticks > 0 {
            1
        } else if active_ticks > 0 {
            2
        } else if recovery_ticks > 0 {
            3
        } else if cooldown_ticks > 0 {
            4
        } else {
            0
        };
    }
    1
}

#[no_mangle]
pub extern "C" fn t13_temporal_step_actors(actor_count: u32, ticks: u32) -> u32 {
    let n = (actor_count as usize).min(MAX_ACTORS);
    let mut active_count = 0u32;
    unsafe {
        for i in 0..n {
            let b = i * 8;
            let mut rem = ticks;
            while rem > 0 {
                let st = TEMPORAL_ACTORS[b];
                if st == 0 {
                    break;
                }
                let slot_idx = match st {
                    1 => b + 1,
                    2 => b + 2,
                    3 => b + 3,
                    4 => b + 4,
                    _ => {
                        TEMPORAL_ACTORS[b] = 0;
                        break;
                    }
                };
                let cur = TEMPORAL_ACTORS[slot_idx];
                if cur > rem {
                    TEMPORAL_ACTORS[slot_idx] = cur - rem;
                    rem = 0;
                } else {
                    rem -= cur;
                    TEMPORAL_ACTORS[slot_idx] = 0;
                    // Advance to next non-zero phase
                    let mut next = st + 1;
                    while next <= 4 && TEMPORAL_ACTORS[b + next as usize] == 0 {
                        next += 1;
                    }
                    TEMPORAL_ACTORS[b] = if next <= 4 { next } else { 0 };
                }
            }
            if TEMPORAL_ACTORS[b] == 2 {
                active_count += 1;
            }
        }
    }
    active_count
}

/// If all `0..party_count` actors are stunned simultaneously, deterministically clear one stun.
#[no_mangle]
pub extern "C" fn t13_temporal_resolve_stun_deadlock(party_count: u32, seed: u64) -> i32 {
    let n = (party_count as usize).min(MAX_ACTORS);
    if n == 0 {
        return -1;
    }
    unsafe {
        for i in 0..n {
            if TEMPORAL_ACTORS[i * 8 + 6] == 0 {
                return -1; // At least one party actor is free
            }
        }
        let mut rng = Xoshiro256ss::from_seed(seed);
        let chosen = rng.next_die(n as u32) as usize;
        TEMPORAL_ACTORS[chosen * 8 + 6] = 0;
        chosen as i32
    }
}
