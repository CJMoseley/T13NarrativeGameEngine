//! T13 NGE Author 2.0 — Wave 22.1: Generic Steering AI & Macro-Game Director (`t13-ai-sim`)
//! Zero external crates.io dependencies. Zero game-specific hardcoding.

#![allow(static_mut_refs)]

const MAX_AGENTS: usize = 64;
const MAX_MARKETS: usize = 64;
const MAX_BRACKET: usize = 64;
const MAX_FACTIONS: usize = 32;

// [x, y, vx, vy, tx, ty, max_speed, radius]
static mut AI_AGENTS: [f32; MAX_AGENTS * 8] = [0.0; MAX_AGENTS * 8];
// [fx, fy, dist, utility]
static mut AI_STEER_OUT: [f32; MAX_AGENTS * 4] = [0.0; MAX_AGENTS * 4];

// [price, base_price, supply, demand]
static mut ECON_MARKETS: [f32; MAX_MARKETS * 4] = [0.0; MAX_MARKETS * 4];
static mut BRACKET_SEEDS: [f32; MAX_BRACKET] = [0.0; MAX_BRACKET];
static mut BRACKET_WINNERS: [u32; MAX_BRACKET / 2] = [0u32; MAX_BRACKET / 2];
// [strength, territory, aggression, stability]
static mut FACTIONS: [f32; MAX_FACTIONS * 4] = [0.0; MAX_FACTIONS * 4];

#[no_mangle]
pub extern "C" fn t13_aisim_agents_ptr() -> *mut f32 {
    unsafe { AI_AGENTS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_aisim_steer_out_ptr() -> *mut f32 {
    unsafe { AI_STEER_OUT.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_aisim_markets_ptr() -> *mut f32 {
    unsafe { ECON_MARKETS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_aisim_bracket_seeds_ptr() -> *mut f32 {
    unsafe { BRACKET_SEEDS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_aisim_bracket_winners_ptr() -> *mut u32 {
    unsafe { BRACKET_WINNERS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_aisim_factions_ptr() -> *mut f32 {
    unsafe { FACTIONS.as_mut_ptr() }
}

/// Generic arrive + separation steering batch. Returns count of active agents.
#[no_mangle]
pub extern "C" fn t13_aisim_steer_batch(
    agent_count: u32,
    dt: f32,
    sep_weight: f32,
    arrive_radius: f32,
) -> u32 {
    let n = (agent_count as usize).min(MAX_AGENTS);
    let ar = arrive_radius.max(0.1);
    unsafe {
        for i in 0..n {
            let b = i * 8;
            let x = AI_AGENTS[b];
            let y = AI_AGENTS[b + 1];
            let mut vx = AI_AGENTS[b + 2];
            let mut vy = AI_AGENTS[b + 3];
            let tx = AI_AGENTS[b + 4];
            let ty = AI_AGENTS[b + 5];
            let max_spd = AI_AGENTS[b + 6].max(0.1);
            let rad_i = AI_AGENTS[b + 7].max(0.1);

            let dx = tx - x;
            let dy = ty - y;
            let dist = (dx * dx + dy * dy).sqrt();
            let arrive_scale = (dist / ar).min(1.0);
            let mut fx = if dist > 1e-4 { (dx / dist) * max_spd * arrive_scale - vx } else { -vx };
            let mut fy = if dist > 1e-4 { (dy / dist) * max_spd * arrive_scale - vy } else { -vy };

            for j in 0..n {
                if i == j {
                    continue;
                }
                let jb = j * 8;
                let sx = x - AI_AGENTS[jb];
                let sy = y - AI_AGENTS[jb + 1];
                let min_d = rad_i + AI_AGENTS[jb + 7].max(0.1);
                let sd = (sx * sx + sy * sy).sqrt();
                if sd > 1e-4 && sd < min_d {
                    let push = ((min_d - sd) / min_d) * sep_weight;
                    fx += (sx / sd) * push;
                    fy += (sy / sd) * push;
                }
            }

            vx += fx * dt;
            vy += fy * dt;
            let spd = (vx * vx + vy * vy).sqrt();
            if spd > max_spd {
                vx = (vx / spd) * max_spd;
                vy = (vy / spd) * max_spd;
            }
            AI_AGENTS[b] = x + vx * dt;
            AI_AGENTS[b + 1] = y + vy * dt;
            AI_AGENTS[b + 2] = vx;
            AI_AGENTS[b + 3] = vy;

            let ob = i * 4;
            AI_STEER_OUT[ob] = fx;
            AI_STEER_OUT[ob + 1] = fy;
            AI_STEER_OUT[ob + 2] = dist;
            AI_STEER_OUT[ob + 3] = 1.0 / (1.0 + dist * 0.1);
        }
    }
    n as u32
}

/// Generic supply/demand market price update. Returns mean price index.
#[no_mangle]
pub extern "C" fn t13_aisim_economy_tick(count: u32, elasticity: f32, damping: f32) -> f32 {
    let n = (count as usize).min(MAX_MARKETS);
    if n == 0 {
        return 0.0;
    }
    let mut sum = 0.0;
    unsafe {
        for i in 0..n {
            let b = i * 4;
            let mut price = ECON_MARKETS[b];
            let base = ECON_MARKETS[b + 1].max(0.01);
            let supply = ECON_MARKETS[b + 2].max(0.01);
            let demand = ECON_MARKETS[b + 3].max(0.0);
            let ratio = demand / supply;
            let target = base * (1.0 + (ratio - 1.0) * elasticity).clamp(0.25, 4.0);
            price += (target - price) * damping.clamp(0.0, 1.0);
            ECON_MARKETS[b] = price;
            sum += price / base;
        }
    }
    sum / (n as f32)
}

/// Advances one round of a seeded knockout bracket. Returns winner count.
#[no_mangle]
pub extern "C" fn t13_aisim_bracket_advance(entrant_count: u32, seed: u64) -> u32 {
    let n = (entrant_count as usize).min(MAX_BRACKET);
    let pairs = n / 2;
    let mut state = if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed };
    unsafe {
        for i in 0..pairs {
            let a = i * 2;
            let b = i * 2 + 1;
            state ^= state >> 12;
            state ^= state << 25;
            state ^= state >> 27;
            let r = ((state.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 40) as u32) as f32
                / ((1u32 << 24) as f32);
            let ra = BRACKET_SEEDS[a].max(0.01);
            let rb = BRACKET_SEEDS[b].max(0.01);
            let p_a = ra / (ra + rb);
            BRACKET_WINNERS[i] = if r < p_a { a as u32 } else { b as u32 };
        }
    }
    pairs as u32
}

/// Background faction strength/stability step. Returns active faction count.
#[no_mangle]
pub extern "C" fn t13_aisim_faction_sim_step(count: u32, dt: f32) -> u32 {
    let n = (count as usize).min(MAX_FACTIONS);
    let mut active = 0u32;
    unsafe {
        for i in 0..n {
            let b = i * 4;
            let mut strength = FACTIONS[b];
            let territory = FACTIONS[b + 1];
            let aggression = FACTIONS[b + 2];
            let mut stability = FACTIONS[b + 3];

            let growth = (territory * 0.05 - aggression * 0.02) * dt;
            strength = (strength + growth).max(0.0);
            stability = (stability + (0.5 - aggression * 0.4) * dt).clamp(0.0, 1.0);
            FACTIONS[b] = strength;
            FACTIONS[b + 3] = stability;
            if strength > 0.0 {
                active += 1;
            }
        }
    }
    active
}
