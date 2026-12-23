//! T13NE Rules WASM Kernel (Wave 13: T1-T6).
//! Zero external crates.io dependencies.

use t13_abi::{fnv1a64, Xoshiro256ss};

// ---------------------------------------------------------------------------
// Static arena buffers (zero JS-side heap allocation per frame)
// ---------------------------------------------------------------------------
const MAX_PSYCHO_AGENTS: usize = 256;
const PSYCHO_FACETS: usize = 8;
const SCRATCH_LEN: usize = 4096;
const MAX_DRIFT_COLONIES: usize = 128;
const DRIFT_STRIDE: usize = 6; // [culture, tech, dial, cohesion, stress, pop]

static mut PSYCHO_FACETS_BUF: [f32; MAX_PSYCHO_AGENTS * PSYCHO_FACETS] =
    [0.0; MAX_PSYCHO_AGENTS * PSYCHO_FACETS];
static mut PSYCHO_MOMENTUM_BUF: [f32; MAX_PSYCHO_AGENTS * PSYCHO_FACETS] =
    [0.0; MAX_PSYCHO_AGENTS * PSYCHO_FACETS];
static mut SCRATCH_BUF: [u8; SCRATCH_LEN] = [0; SCRATCH_LEN];
static mut DRIFT_STATE_BUF: [f32; MAX_DRIFT_COLONIES * DRIFT_STRIDE] =
    [0.0; MAX_DRIFT_COLONIES * DRIFT_STRIDE];

// ---------------------------------------------------------------------------
// T1: Boon Super-Value, Co-op Cap & Monte Carlo Test EV
// ---------------------------------------------------------------------------

/// Compute a T13 Boon super-value from integer die rank (e.g. 4, 6, 8, 10, 12)
/// and mastery tier (0..=4), with diminishing super-linear scaling.
#[no_mangle]
pub extern "C" fn t13_boon_super_value(die_sides: u32, mastery: u32) -> f32 {
    if die_sides == 0 {
        return 0.0;
    }
    let avg = (die_sides as f32 + 1.0) * 0.5;
    let max_val = die_sides as f32;
    let bonus = mastery.min(6) as f32 * 0.15;
    avg + (max_val - avg) * (0.25 + bonus).min(1.0)
}

/// Combine a primary boon value with a co-op assist value, enforcing the T13 cap.
#[no_mangle]
pub extern "C" fn t13_combine_coop_cap(primary: f32, assist: f32, cap: f32) -> f32 {
    let raw = primary.max(0.0) + assist.max(0.0) * 0.5;
    if cap > 0.0 {
        raw.min(cap)
    } else {
        raw
    }
}

/// Deterministic Monte Carlo Expected Value for a T13 Test.
/// Returns success rate in [0.0, 1.0].
#[no_mangle]
pub extern "C" fn t13_mc_test_ev(
    seed: u64,
    trials: u32,
    die_sides: u32,
    boon_count: u32,
    difficulty: u32,
) -> f32 {
    let n = trials.max(1).min(100_000);
    let sides = die_sides.max(2);
    let boons = boon_count.max(1).min(16);
    let mut rng = Xoshiro256ss::from_seed(seed);
    let mut wins: u32 = 0;
    for _ in 0..n {
        let mut best: u32 = 0;
        for _ in 0..boons {
            let r = rng.next_die(sides) + 1;
            if r > best {
                best = r;
            }
        }
        if best >= difficulty {
            wins += 1;
        }
    }
    wins as f32 / n as f32
}

// ---------------------------------------------------------------------------
// T2: Psychosocial Facet Momentum Batch Stepper
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn t13_psycho_facets_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(PSYCHO_FACETS_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_psycho_momentum_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(PSYCHO_MOMENTUM_BUF) as *mut f32
}

/// Advance `agent_count` agents (up to 256) by `dt` seconds with damping and coupling.
#[no_mangle]
pub extern "C" fn t13_psychosocial_step_batch(agent_count: u32, dt: f32, damping: f32) -> u32 {
    let count = (agent_count as usize).min(MAX_PSYCHO_AGENTS);
    let damp = (1.0 - damping.clamp(0.0, 1.0) * dt).max(0.0);
    unsafe {
        for a in 0..count {
            let base = a * PSYCHO_FACETS;
            let mut mean = 0.0f32;
            for f in 0..PSYCHO_FACETS {
                mean += PSYCHO_FACETS_BUF[base + f];
            }
            mean /= PSYCHO_FACETS as f32;
            for f in 0..PSYCHO_FACETS {
                let idx = base + f;
                let pull = (mean - PSYCHO_FACETS_BUF[idx]) * 0.05;
                let m = (PSYCHO_MOMENTUM_BUF[idx] + pull * dt) * damp;
                let v = (PSYCHO_FACETS_BUF[idx] + m * dt).clamp(-1.0, 1.0);
                PSYCHO_MOMENTUM_BUF[idx] = m;
                PSYCHO_FACETS_BUF[idx] = v;
            }
        }
    }
    count as u32
}

// ---------------------------------------------------------------------------
// T3: Gematria Crunch & Proficiency Bitset Matching
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn t13_scratch_ptr() -> *mut u8 {
    core::ptr::addr_of_mut!(SCRATCH_BUF) as *mut u8
}

/// Compute a deterministic T13 gematria reduction (digital root + weighted ASCII sum)
/// over `len` bytes in `SCRATCH_BUF`.
#[no_mangle]
pub extern "C" fn t13_gematria_crunch(len: u32) -> u32 {
    let n = (len as usize).min(SCRATCH_LEN);
    let mut sum: u32 = 0;
    unsafe {
        for i in 0..n {
            let b = SCRATCH_BUF[i];
            if b.is_ascii_alphabetic() {
                let val = (b.to_ascii_uppercase() - b'A' + 1) as u32;
                sum = sum.wrapping_add(val);
            } else if b.is_ascii_digit() {
                sum = sum.wrapping_add((b - b'0') as u32);
            }
        }
    }
    if sum == 0 {
        return 0;
    }
    let reduced = 1 + (sum - 1) % 13;
    reduced
}

/// Count matching proficiency bits between `actor_mask` and `req_mask` (popcount of AND).
#[no_mangle]
pub extern "C" fn t13_proficiency_bitset_match(actor_mask: u64, req_mask: u64) -> u32 {
    (actor_mask & req_mask).count_ones()
}

// ---------------------------------------------------------------------------
// T4: Action Range Boon & Heightfield Line-of-Sight Check
// ---------------------------------------------------------------------------

/// Compute range modifier boon delta from Euclidean distance and optimal range.
#[no_mangle]
pub extern "C" fn t13_action_range_boon(distance: f32, optimal_range: f32, max_range: f32) -> i32 {
    if distance < 0.0 || max_range <= 0.0 || distance > max_range {
        return -13;
    }
    if distance <= optimal_range {
        return 1;
    }
    let t = ((distance - optimal_range) / (max_range - optimal_range).max(0.001)).clamp(0.0, 1.0);
    if t < 0.35 {
        0
    } else if t < 0.7 {
        -1
    } else {
        -2
    }
}

/// Check line-of-sight between two points above a deterministic procedural terrain heightfield.
/// Returns 1 if clear, 0 if occluded.
#[no_mangle]
pub extern "C" fn t13_los_heightfield_check(
    x0: f32,
    y0: f32,
    z0: f32,
    x1: f32,
    y1: f32,
    z1: f32,
    steps: u32,
    ridge_amp: f32,
) -> u32 {
    let n = steps.max(4).min(256);
    for i in 1..n {
        let t = i as f32 / n as f32;
        let x = x0 + (x1 - x0) * t;
        let y = y0 + (y1 - y0) * t;
        let z = z0 + (z1 - z0) * t;
        let terrain_h = ridge_amp * (libm_sin_approx(x * 0.1) * libm_cos_approx(y * 0.1));
        if terrain_h > z {
            return 0;
        }
    }
    1
}

#[inline]
fn libm_sin_approx(x: f32) -> f32 {
    const TWO_PI: f32 = core::f32::consts::TAU;
    let mut r = x % TWO_PI;
    if r > core::f32::consts::PI {
        r -= TWO_PI;
    } else if r < -core::f32::consts::PI {
        r += TWO_PI;
    }
    let y = 1.273_239_5 * r - 0.405_284_73 * r * r.abs();
    0.225 * (y * y.abs() - y) + y
}

#[inline]
fn libm_cos_approx(x: f32) -> f32 {
    libm_sin_approx(x + core::f32::consts::FRAC_PI_2)
}

// ---------------------------------------------------------------------------
// T5: Colonial Drift & Plot Pull Steppers
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn t13_drift_state_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(DRIFT_STATE_BUF) as *mut f32
}

/// Step colonial divergence / cultural drift for `colony_count` colonies.
#[no_mangle]
pub extern "C" fn t13_colonial_drift_step(
    colony_count: u32,
    dt_years: f32,
    isolation_factor: f32,
) -> u32 {
    let count = (colony_count as usize).min(MAX_DRIFT_COLONIES);
    let iso = isolation_factor.clamp(0.0, 2.0);
    unsafe {
        for c in 0..count {
            let b = c * DRIFT_STRIDE;
            let culture = DRIFT_STATE_BUF[b];
            let tech = DRIFT_STATE_BUF[b + 1];
            let dial = DRIFT_STATE_BUF[b + 2];
            let cohesion = DRIFT_STATE_BUF[b + 3];
            let stress = DRIFT_STATE_BUF[b + 4];
            let pop = DRIFT_STATE_BUF[b + 5].max(1.0);

            let drift_rate = (0.01 * iso) * dt_years;
            DRIFT_STATE_BUF[b] = (culture + drift_rate * (1.0 + stress * 0.25)).clamp(0.0, 100.0);
            DRIFT_STATE_BUF[b + 1] = (tech + dt_years * 0.02 * (pop / (pop + 100.0))).clamp(0.0, 100.0);
            DRIFT_STATE_BUF[b + 2] = (dial + drift_rate * 0.8).clamp(0.0, 100.0);
            DRIFT_STATE_BUF[b + 3] = (cohesion - drift_rate * 0.15 + 0.002 * dt_years).clamp(0.0, 1.0);
            DRIFT_STATE_BUF[b + 4] = (stress + drift_rate * 0.05).clamp(0.0, 1.0);
        }
    }
    count as u32
}

/// Pull a plot tension value smoothly toward a target equilibrium.
#[no_mangle]
pub extern "C" fn t13_plot_pull_step(tension: f32, target: f32, pull_strength: f32, dt: f32) -> f32 {
    let k = (pull_strength * dt).clamp(0.0, 1.0);
    (tension + (target - tension) * k).clamp(0.0, 1.0)
}

// ---------------------------------------------------------------------------
// T6: State Hash64 & Visibility Redaction Mask
// ---------------------------------------------------------------------------

/// Compute a 64-bit FNV-1a hash over `len` bytes in `SCRATCH_BUF`.
#[no_mangle]
pub extern "C" fn t13_state_hash64(len: u32) -> u64 {
    let n = (len as usize).min(SCRATCH_LEN);
    unsafe { fnv1a64(&SCRATCH_BUF[..n]) }
}

/// Redact visibility bits: returns bits visible to `viewer_clearance` given `required_mask`.
#[no_mangle]
pub extern "C" fn t13_redact_visibility_mask(data_mask: u64, viewer_clearance_mask: u64) -> u64 {
    data_mask & viewer_clearance_mask
}
