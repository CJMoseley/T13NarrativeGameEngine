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

// ===========================================================================
// Wave 13 Canonical Spec Upgrades (Bit-Exact T13 Parity)
// ===========================================================================

// ---------------------------------------------------------------------------
// T1 (Canonical): Exact Boon Value, Super-Value, Reduced, Batch Co-op & 54-Card Shoe MC
// ---------------------------------------------------------------------------
const MAX_COOP_ENTRIES: usize = 1024;
static mut COOP_ENTRIES_BUF: [f64; MAX_COOP_ENTRIES * 3] = [0.0; MAX_COOP_ENTRIES * 3]; // [boon, scale, count]

#[no_mangle]
pub extern "C" fn t13_canonical_boon_value(boon: f64) -> f64 {
    if !boon.is_finite() || boon == 0.0 {
        return 0.0;
    }
    let mul = if boon < 0.0 { -1.0 } else { 1.0 };
    let b = boon.abs();
    mul * (b * 2.0_f64.powf(b.cbrt())).round()
}

#[no_mangle]
pub extern "C" fn t13_canonical_boon_super_value(boon: f64) -> f64 {
    if !boon.is_finite() || boon == 0.0 {
        return 0.0;
    }
    let inner = t13_canonical_boon_value(boon);
    t13_canonical_boon_value(inner)
}

#[no_mangle]
pub extern "C" fn t13_canonical_boon_reduced(val: f64, score_mode: u32) -> f64 {
    if !val.is_finite() {
        return 0.0;
    }
    let mul = if val < 0.0 { -1.0 } else { 1.0 };
    let v = val.abs();
    if v > 1.0 {
        let mut lo: u32 = 0;
        let mut hi: u32 = 200_000;
        while lo < hi {
            let mid = (lo + hi + 1) / 2;
            let cv = t13_canonical_boon_value(mid as f64 * 0.5);
            if cv <= v {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        let ret = if score_mode != 0 {
            lo as f64 * 0.5
        } else {
            (lo / 2) as f64
        };
        ret * mul
    } else {
        mul * v * 0.5
    }
}

#[no_mangle]
pub extern "C" fn t13_coop_entries_ptr() -> *mut f64 {
    core::ptr::addr_of_mut!(COOP_ENTRIES_BUF) as *mut f64
}

#[no_mangle]
pub extern "C" fn t13_combine_cooperative_batch(
    entry_count: u32,
    horde_mode: u32,
    legacy_cap: u32,
) -> f64 {
    let n = (entry_count as usize).min(MAX_COOP_ENTRIES);
    if n == 0 {
        return 0.0;
    }
    let mut total_value = 0.0_f64;
    let mut anchor_boon = 0.0_f64;
    let mut max_single_value = 0.0_f64;

    unsafe {
        for i in 0..n {
            let b = i * 3;
            let boon = COOP_ENTRIES_BUF[b];
            let scale = COOP_ENTRIES_BUF[b + 1];
            let count = COOP_ENTRIES_BUF[b + 2].max(0.0);
            let effective_boon = boon + scale;
            let val = t13_canonical_boon_value(effective_boon);
            if effective_boon > anchor_boon {
                anchor_boon = effective_boon;
            }
            if val > max_single_value {
                max_single_value = val;
            }
            total_value += val * count;
        }
    }

    let super_val = t13_canonical_boon_super_value(anchor_boon);
    let mut cap = if horde_mode != 0 {
        2.0 * super_val
    } else {
        super_val
    };
    if horde_mode != 0 && legacy_cap != 0 {
        cap = cap.min(max_single_value);
    }
    let final_value = total_value.min(cap);
    let mut nboon = t13_canonical_boon_reduced(final_value, 0);
    if final_value > t13_canonical_boon_value(nboon) {
        nboon += 1.0;
    }
    nboon
}

/// Deterministic Monte Carlo EV over a multi-deck 54-card T13 shoe
/// (ranks 1..=13 x 4 suits + 2 Twist Jokers per deck) with optional Shocked lock.
#[no_mangle]
pub extern "C" fn t13_mc_shoe_test_ev(
    seed: u64,
    trials: u32,
    decks: u32,
    draw_count: u32,
    target_score: u32,
    prof_die_sides: u32,
    shocked_lock: u32,
) -> f32 {
    let n_trials = trials.max(1).min(50_000);
    let n_decks = decks.max(1).min(4) as usize;
    let shoe_len = n_decks * 54;
    let n_draw = (draw_count as usize).max(1).min(shoe_len);
    let mut shoe = [0u8; 216];
    let mut idx = 0usize;
    for _ in 0..n_decks {
        for _suit in 0..4 {
            for rank in 1..=13u8 {
                shoe[idx] = rank;
                idx += 1;
            }
        }
        shoe[idx] = 13; // Twist Joker 1
        shoe[idx + 1] = 13; // Twist Joker 2
        idx += 2;
    }

    let mut rng = Xoshiro256ss::from_seed(seed);
    let mut wins = 0u32;
    for _ in 0..n_trials {
        // Partial Fisher-Yates shuffle for the top `n_draw` cards
        let mut best_card = 0u32;
        for i in 0..n_draw {
            let j = i + rng.next_die((shoe_len - i) as u32) as usize;
            shoe.swap(i, j);
            let card_val = shoe[i] as u32;
            if card_val > best_card {
                best_card = card_val;
            }
        }
        let die_bonus = if shocked_lock != 0 || prof_die_sides < 2 {
            0
        } else {
            rng.next_die(prof_die_sides) + 1
        };
        if best_card + die_bonus >= target_score {
            wins += 1;
        }
    }
    wins as f32 / n_trials as f32
}

// ---------------------------------------------------------------------------
// T2 (Canonical): 512-Actor x 24-Facet Psychosocial Contagion & Nightmare Zone
// ---------------------------------------------------------------------------
const MAX_PSYCHO24_ACTORS: usize = 512;
const PSYCHO24_FACETS: usize = 24;

static mut PSYCHO24_STATE: [f32; MAX_PSYCHO24_ACTORS * PSYCHO24_FACETS] =
    [0.0; MAX_PSYCHO24_ACTORS * PSYCHO24_FACETS];
static mut PSYCHO24_MOMENTUM: [f32; MAX_PSYCHO24_ACTORS * PSYCHO24_FACETS] =
    [0.0; MAX_PSYCHO24_ACTORS * PSYCHO24_FACETS];
static mut PSYCHO24_LOCKS: [u32; MAX_PSYCHO24_ACTORS] = [0; MAX_PSYCHO24_ACTORS];
static mut PSYCHO24_NIGHTMARE: [u8; MAX_PSYCHO24_ACTORS] = [0; MAX_PSYCHO24_ACTORS];

#[no_mangle]
pub extern "C" fn t13_psycho24_state_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(PSYCHO24_STATE) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_psycho24_momentum_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(PSYCHO24_MOMENTUM) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_psycho24_locks_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(PSYCHO24_LOCKS) as *mut u32
}

#[no_mangle]
pub extern "C" fn t13_psycho24_nightmare_ptr() -> *mut u8 {
    core::ptr::addr_of_mut!(PSYCHO24_NIGHTMARE) as *mut u8
}

#[no_mangle]
pub extern "C" fn t13_psycho24_step_contagion(
    agent_count: u32,
    dt: f32,
    damping: f32,
    contagion_rate: f32,
) -> u32 {
    let count = (agent_count as usize).min(MAX_PSYCHO24_ACTORS);
    if count == 0 {
        return 0;
    }
    let damp = (1.0 - damping.clamp(0.0, 1.0) * dt).max(0.0);
    let crate_ = contagion_rate.clamp(0.0, 1.0);
    unsafe {
        for a in 0..count {
            let base = a * PSYCHO24_FACETS;
            let locks = PSYCHO24_LOCKS[a];
            let prev_a = if a == 0 { count - 1 } else { a - 1 };
            let next_a = if a + 1 == count { 0 } else { a + 1 };
            let nightmare_lvl = PSYCHO24_NIGHTMARE[a].max(PSYCHO24_NIGHTMARE[prev_a]);
            let nightmare_drift = if nightmare_lvl >= 3 {
                (nightmare_lvl as f32 - 2.0) * 0.04 * dt
            } else {
                0.0
            };

            for f in 0..PSYCHO24_FACETS {
                if (locks & (1u32 << f)) != 0 {
                    continue;
                }
                let idx = base + f;
                let neighbor_avg = if count > 1 {
                    0.5 * (PSYCHO24_STATE[prev_a * PSYCHO24_FACETS + f]
                        + PSYCHO24_STATE[next_a * PSYCHO24_FACETS + f])
                } else {
                    PSYCHO24_STATE[idx]
                };
                let pull = (neighbor_avg - PSYCHO24_STATE[idx]) * crate_ + nightmare_drift;
                let m = (PSYCHO24_MOMENTUM[idx] + pull * dt) * damp;
                PSYCHO24_MOMENTUM[idx] = m;
                PSYCHO24_STATE[idx] = (PSYCHO24_STATE[idx] + m * dt).clamp(-1.0, 1.0);
            }
        }
    }
    count as u32
}

// ---------------------------------------------------------------------------
// T3 (Canonical): 3,899-Proficiency Bitset Table & Dual-Reduction Gematria
// ---------------------------------------------------------------------------
const MAX_PROFS: usize = 4096;
static mut PROF_FACET_MASKS: [u64; MAX_PROFS] = [0; MAX_PROFS];
static mut PROF_MATCH_OUT: [u32; MAX_PROFS] = [0; MAX_PROFS];

#[no_mangle]
pub extern "C" fn t13_prof_table_ptr() -> *mut u64 {
    core::ptr::addr_of_mut!(PROF_FACET_MASKS) as *mut u64
}

#[no_mangle]
pub extern "C" fn t13_prof_match_out_ptr() -> *mut u32 {
    core::ptr::addr_of_mut!(PROF_MATCH_OUT) as *mut u32
}

#[no_mangle]
pub extern "C" fn t13_prof_query_bitset(
    prof_count: u32,
    actor_facet_mask: u64,
    require_all: u32,
) -> u32 {
    let n = (prof_count as usize).min(MAX_PROFS);
    let mut hits = 0usize;
    unsafe {
        for i in 0..n {
            let mask = PROF_FACET_MASKS[i];
            let matched = if require_all != 0 {
                (mask & actor_facet_mask) == mask
            } else {
                (mask & actor_facet_mask) != 0
            };
            if matched {
                PROF_MATCH_OUT[hits] = i as u32;
                hits += 1;
            }
        }
    }
    hits as u32
}

/// Dual-reduction Gematria: primary (1..=13) in bits 8..15, secondary (10..=13) in bits 0..7.
#[no_mangle]
pub extern "C" fn t13_gematria_dual_reduce(len: u32) -> u32 {
    let n = (len as usize).min(SCRATCH_LEN);
    let mut sum: u32 = 0;
    unsafe {
        for i in 0..n {
            let b = SCRATCH_BUF[i];
            if b.is_ascii_alphabetic() {
                sum = sum.wrapping_add((b.to_ascii_uppercase() - b'A' + 1) as u32);
            } else if b.is_ascii_digit() {
                sum = sum.wrapping_add((b - b'0') as u32);
            }
        }
    }
    if sum == 0 {
        return 0;
    }
    let primary = 1 + (sum - 1) % 13;
    let secondary = 10 + (sum - 1) % 4;
    (primary << 8) | secondary
}

// ---------------------------------------------------------------------------
// T4 (Canonical): T13 Tactical Action Space Range Envelope
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn t13_tactical_space_boon(
    distance_m: f32,
    space_kind: u32,
    hip_fire: u32,
    crawling: u32,
) -> i32 {
    let d = distance_m.max(0.0);
    let base = if d <= 10.0 {
        0
    } else if d <= 30.0 {
        2
    } else if d <= 105.0 {
        5
    } else {
        5 + ((d - 105.0) / 30.0).floor() as i32
    };
    let space_mod = match space_kind {
        1 => 2, // Closed
        2 => 4, // Confined
        _ => 0, // Open
    };
    let hip_mod = if hip_fire != 0 { 12 } else { 0 };
    let crawl_mod = if crawling != 0 { 3 } else { 0 };
    base + space_mod + hip_mod + crawl_mod
}

// ---------------------------------------------------------------------------
// T5 (Canonical): Galactic Colonial Convergence Stepper
// ---------------------------------------------------------------------------
#[no_mangle]
pub extern "C" fn t13_galactic_convergence_step(
    system_count: u32,
    dt_years: f32,
    kappa: f32,
) -> u32 {
    let count = (system_count as usize).min(MAX_DRIFT_COLONIES);
    if count == 0 {
        return 0;
    }
    let k = (kappa * dt_years).clamp(0.0, 1.0);
    let mut total_pop = 0.0f32;
    let mut mean_c = 0.0f32;
    let mut mean_t = 0.0f32;
    let mut mean_d = 0.0f32;
    unsafe {
        for i in 0..count {
            let b = i * DRIFT_STRIDE;
            let pop = DRIFT_STATE_BUF[b + 5].max(1.0);
            total_pop += pop;
            mean_c += DRIFT_STATE_BUF[b] * pop;
            mean_t += DRIFT_STATE_BUF[b + 1] * pop;
            mean_d += DRIFT_STATE_BUF[b + 2] * pop;
        }
        mean_c /= total_pop;
        mean_t /= total_pop;
        mean_d /= total_pop;
        for i in 0..count {
            let b = i * DRIFT_STRIDE;
            DRIFT_STATE_BUF[b] += (mean_c - DRIFT_STATE_BUF[b]) * k;
            DRIFT_STATE_BUF[b + 1] += (mean_t - DRIFT_STATE_BUF[b + 1]) * k;
            DRIFT_STATE_BUF[b + 2] += (mean_d - DRIFT_STATE_BUF[b + 2]) * k;
        }
    }
    count as u32
}

// ---------------------------------------------------------------------------
// T6 (Canonical): Zero-Copy Role-Redacted Session Delta Compactor
// ---------------------------------------------------------------------------
const MAX_SESSION_RECORDS: usize = 512;
static mut SESSION_RECORDS_BUF: [u64; MAX_SESSION_RECORDS * 2] = [0; MAX_SESSION_RECORDS * 2];

#[no_mangle]
pub extern "C" fn t13_session_records_ptr() -> *mut u64 {
    core::ptr::addr_of_mut!(SESSION_RECORDS_BUF) as *mut u64
}

#[no_mangle]
pub extern "C" fn t13_session_redact_records(record_count: u32, viewer_role_mask: u64) -> u32 {
    let n = (record_count as usize).min(MAX_SESSION_RECORDS);
    let mut out = 0usize;
    unsafe {
        for i in 0..n {
            let b = i * 2;
            let vis = SESSION_RECORDS_BUF[b];
            if (vis & viewer_role_mask) != 0 {
                let ob = out * 2;
                SESSION_RECORDS_BUF[ob] = vis;
                SESSION_RECORDS_BUF[ob + 1] = SESSION_RECORDS_BUF[b + 1];
                out += 1;
            }
        }
    }
    out as u32
}
