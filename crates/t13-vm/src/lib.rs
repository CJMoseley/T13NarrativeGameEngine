//! T13 NGE Author 2.0 — Wave 20: Universal Turing-Complete 81-Opcode VM & Generic Solvers
//! Zero external crates.io dependencies. Zero game-specific overfitting.
//! Strictly deterministic (Xoshiro256** PRNG, no Math.random()).

#![allow(static_mut_refs)]

const VM_MAX_CODE: usize = 2048;
const VM_REGS_LEN: usize = 32;
const VM_STACK_LEN: usize = 256;
const VM_CALL_STACK_LEN: usize = 64;
const VM_RAM_LEN: usize = 1024;
const VM_FIFO_LEN: usize = 64;
const VM_WORLD_LEN: usize = 64;
const VM_TERM_LEN: usize = 64;
const VM_CMD_MAX: usize = 64;

const AI_MAX_ENTITIES: usize = 256;
const AI_MAX_PROBES: usize = 64;
const AI_NN_MAX_IN: usize = 256;
const AI_NN_MAX_W: usize = 4096;
const AI_NN_MAX_OUT: usize = 128;

const NAV_MAX_GRID: usize = 64;
const NAV_MAX_CELLS: usize = NAV_MAX_GRID * NAV_MAX_GRID;
const NAV_MAX_PATH: usize = 512;
const NAV_MAX_GRAPH_NODES: usize = 256;
const NAV_GRAPH_MAX_DEG: usize = 8;

const MAX_CYCLES: usize = 16;
const MAX_DELTAS: usize = 256;
const MAX_SLIME_AGENTS: usize = 256;
const WFC_MAX_NODES: usize = 128;
const WFC_MAX_DEG: usize = 8;
const WFC_MAX_STATES: usize = 64;
const SIG_MAX_ENTITIES: usize = 128;

const TAU: f32 = core::f32::consts::TAU;

// --- VM State ---
static mut VM_OPCODES: [u8; VM_MAX_CODE] = [0u8; VM_MAX_CODE];
static mut VM_ARGS: [f32; VM_MAX_CODE] = [0.0; VM_MAX_CODE];
static mut VM_REGS: [f32; VM_REGS_LEN] = [0.0; VM_REGS_LEN];
static mut VM_STACK: [f32; VM_STACK_LEN] = [0.0; VM_STACK_LEN];
static mut VM_CALL_STACK: [usize; VM_CALL_STACK_LEN] = [0usize; VM_CALL_STACK_LEN];
static mut VM_RAM: [f32; VM_RAM_LEN] = [0.0; VM_RAM_LEN];
static mut VM_FIFO: [f32; VM_FIFO_LEN] = [0.0; VM_FIFO_LEN];
static mut VM_WORLD: [f32; VM_WORLD_LEN] = [0.0; VM_WORLD_LEN];
static mut VM_TERM_IN: [f32; VM_TERM_LEN] = [0.0; VM_TERM_LEN];
static mut VM_TERM_OUT: [f32; VM_TERM_LEN] = [0.0; VM_TERM_LEN];
static mut VM_CMD_OUT: [f32; VM_CMD_MAX * 4] = [0.0; VM_CMD_MAX * 4];
static mut VM_SIGNAL_BUS: [f32; 32] = [0.0; 32];

static mut VM_SP: usize = 0;
static mut VM_CSP: usize = 0;
static mut VM_FIFO_HEAD: usize = 0;
static mut VM_FIFO_TAIL: usize = 0;
static mut VM_CMD_COUNT: u32 = 0;
static mut VM_PRNG_STATE: u64 = 0x9E37_79B9_7F4A_7C15;

// --- AI & Navigation State ---
static mut AI_ENTITIES: [f32; AI_MAX_ENTITIES * 8] = [0.0; AI_MAX_ENTITIES * 8];
static mut AI_PROBE_OUT: [f32; AI_MAX_PROBES * 8] = [0.0; AI_MAX_PROBES * 8];
static mut AI_NN_IN: [f32; AI_NN_MAX_IN] = [0.0; AI_NN_MAX_IN];
static mut AI_NN_WEIGHTS: [f32; AI_NN_MAX_W] = [0.0; AI_NN_MAX_W];
static mut AI_NN_BIAS: [f32; AI_NN_MAX_OUT] = [0.0; AI_NN_MAX_OUT];
static mut AI_NN_OUT: [f32; AI_NN_MAX_OUT] = [0.0; AI_NN_MAX_OUT];

static mut NAV_GRID_COST: [f32; NAV_MAX_CELLS] = [1.0; NAV_MAX_CELLS];
static mut NAV_PATH_OUT: [u32; NAV_MAX_PATH * 2] = [0u32; NAV_MAX_PATH * 2];
static mut FLOW_VEC_OUT: [f32; NAV_MAX_CELLS * 2] = [0.0; NAV_MAX_CELLS * 2];
static mut NAV_GSCORE: [f32; NAV_MAX_CELLS] = [0.0; NAV_MAX_CELLS];
static mut NAV_FSCORE: [f32; NAV_MAX_CELLS] = [0.0; NAV_MAX_CELLS];
static mut NAV_CLOSED: [u8; NAV_MAX_CELLS] = [0u8; NAV_MAX_CELLS];
static mut NAV_OPEN: [u8; NAV_MAX_CELLS] = [0u8; NAV_MAX_CELLS];
static mut NAV_PARENT: [i32; NAV_MAX_CELLS] = [-1; NAV_MAX_CELLS];

static mut NAV_GRAPH_COORDS: [f32; NAV_MAX_GRAPH_NODES * 3] = [0.0; NAV_MAX_GRAPH_NODES * 3];
static mut NAV_GRAPH_EDGES: [f32; NAV_MAX_GRAPH_NODES * NAV_GRAPH_MAX_DEG * 2] =
    [-1.0; NAV_MAX_GRAPH_NODES * NAV_GRAPH_MAX_DEG * 2];
static mut NAV_GRAPH_PATH_OUT: [u32; NAV_MAX_GRAPH_NODES] = [0u32; NAV_MAX_GRAPH_NODES];
static mut GRAPH_NODE_TAGS: [u32; NAV_MAX_GRAPH_NODES] = [0u32; NAV_MAX_GRAPH_NODES];

// --- Multi-Cycle & Ephemeris State ---
static mut CYCLES_CFG: [f32; MAX_CYCLES * 6] = [0.0; MAX_CYCLES * 6];
static mut CYCLES_OUT: [f32; MAX_CYCLES * 4] = [0.0; MAX_CYCLES * 4];

// --- Field, Delta, Slime-Mold & Irregular WFC State ---
static mut DELTA_BUF: [f32; MAX_DELTAS * 5] = [0.0; MAX_DELTAS * 5];
static mut DELTA_COUNT: usize = 0;
static mut PHEROMONE_GRID: [f32; NAV_MAX_CELLS] = [0.0; NAV_MAX_CELLS];
static mut PHEROMONE_TMP: [f32; NAV_MAX_CELLS] = [0.0; NAV_MAX_CELLS];
static mut COMPACTION_GRID: [f32; NAV_MAX_CELLS] = [0.0; NAV_MAX_CELLS];
static mut SLIME_AGENTS: [f32; MAX_SLIME_AGENTS * 4] = [0.0; MAX_SLIME_AGENTS * 4];

static mut WFC_GRAPH_ADJ: [i32; WFC_MAX_NODES * WFC_MAX_DEG] = [-1; WFC_MAX_NODES * WFC_MAX_DEG];
static mut WFC_STATE_RULES: [u64; WFC_MAX_STATES] = [0u64; WFC_MAX_STATES];
static mut WFC_COLLAPSE_OUT: [i32; WFC_MAX_NODES] = [-1; WFC_MAX_NODES];
static mut WFC_DOMAIN: [u64; WFC_MAX_NODES] = [0u64; WFC_MAX_NODES];

// --- Multi-Spectrum Signature State ---
static mut SIG_MASKS: [u32; SIG_MAX_ENTITIES] = [0u32; SIG_MAX_ENTITIES];
static mut SIG_PARAMS: [f32; SIG_MAX_ENTITIES * 3] = [0.0; SIG_MAX_ENTITIES * 3];
static mut SIG_DETECT_OUT: [f32; SIG_MAX_ENTITIES] = [0.0; SIG_MAX_ENTITIES];

// =========================================================================
// Deterministic PRNG & Noise Helpers
// =========================================================================
#[inline]
fn next_rand_u64() -> u64 {
    unsafe {
        let mut x = VM_PRNG_STATE;
        if x == 0 {
            x = 0x9E37_79B9_7F4A_7C15;
        }
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        VM_PRNG_STATE = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
}

#[inline]
fn next_rand_f32() -> f32 {
    let r = (next_rand_u64() >> 40) as u32;
    (r as f32) / ((1u32 << 24) as f32)
}

#[inline]
fn hash3(x: i32, y: i32, z: i32, seed: u64) -> f32 {
    let mut h = seed
        ^ (x as u64).wrapping_mul(0x517c_c1b7_2722_0a95)
        ^ (y as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15)
        ^ (z as u64).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    h = (h ^ (h >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    h = (h ^ (h >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    h ^= h >> 31;
    (((h >> 40) as u32) as f32) / ((1u32 << 24) as f32)
}

#[inline]
fn smooth_f(t: f32) -> f32 {
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn value_noise_3d(seed: u64, x: f32, y: f32, z: f32) -> f32 {
    let xi = x.floor() as i32;
    let yi = y.floor() as i32;
    let zi = z.floor() as i32;
    let fx = smooth_f(x - xi as f32);
    let fy = smooth_f(y - yi as f32);
    let fz = smooth_f(z - zi as f32);

    let c000 = hash3(xi, yi, zi, seed);
    let c100 = hash3(xi + 1, yi, zi, seed);
    let c010 = hash3(xi, yi + 1, zi, seed);
    let c110 = hash3(xi + 1, yi + 1, zi, seed);
    let c001 = hash3(xi, yi, zi + 1, seed);
    let c101 = hash3(xi + 1, yi, zi + 1, seed);
    let c011 = hash3(xi, yi + 1, zi + 1, seed);
    let c111 = hash3(xi + 1, yi + 1, zi + 1, seed);

    let x00 = c000 + (c100 - c000) * fx;
    let x10 = c010 + (c110 - c010) * fx;
    let x01 = c001 + (c101 - c001) * fx;
    let x11 = c011 + (c111 - c011) * fx;

    let y0 = x00 + (x10 - x00) * fy;
    let y1 = x01 + (x11 - x01) * fy;
    y0 + (y1 - y0) * fz
}

#[inline]
fn push_stack(v: f32) -> bool {
    unsafe {
        if VM_SP >= VM_STACK_LEN {
            return false;
        }
        VM_STACK[VM_SP] = v;
        VM_SP += 1;
        true
    }
}

#[inline]
fn pop_stack() -> f32 {
    unsafe {
        if VM_SP == 0 {
            return 0.0;
        }
        VM_SP -= 1;
        VM_STACK[VM_SP]
    }
}

#[inline]
fn push_cmd(kind: f32, a: f32, b: f32, c: f32) {
    unsafe {
        let idx = VM_CMD_COUNT as usize;
        if idx < VM_CMD_MAX {
            let base = idx * 4;
            VM_CMD_OUT[base] = kind;
            VM_CMD_OUT[base + 1] = a;
            VM_CMD_OUT[base + 2] = b;
            VM_CMD_OUT[base + 3] = c;
            VM_CMD_COUNT += 1;
        }
    }
}

#[inline]
fn eval_activation(x: f32, act: u32) -> f32 {
    match act {
        1 => x.max(0.0),                         // ReLU
        2 => x.tanh(),                           // tanh
        3 => 1.0 / (1.0 + (-x.clamp(-20.0, 20.0)).exp()), // sigmoid
        _ => x,                                  // linear
    }
}

// =========================================================================
// Exported Buffer Pointers
// =========================================================================
#[no_mangle]
pub extern "C" fn t13_vm_opcodes_ptr() -> *mut u8 {
    unsafe { VM_OPCODES.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_vm_args_ptr() -> *mut f32 {
    unsafe { VM_ARGS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_vm_regs_ptr() -> *mut f32 {
    unsafe { VM_REGS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_vm_ram_ptr() -> *mut f32 {
    unsafe { VM_RAM.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_vm_world_ptr() -> *mut f32 {
    unsafe { VM_WORLD.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_vm_term_in_ptr() -> *mut f32 {
    unsafe { VM_TERM_IN.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_vm_term_out_ptr() -> *mut f32 {
    unsafe { VM_TERM_OUT.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_vm_cmd_out_ptr() -> *mut f32 {
    unsafe { VM_CMD_OUT.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_ai_entities_ptr() -> *mut f32 {
    unsafe { AI_ENTITIES.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_ai_probe_out_ptr() -> *mut f32 {
    unsafe { AI_PROBE_OUT.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_ai_nn_in_ptr() -> *mut f32 {
    unsafe { AI_NN_IN.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_ai_nn_weights_ptr() -> *mut f32 {
    unsafe { AI_NN_WEIGHTS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_ai_nn_bias_ptr() -> *mut f32 {
    unsafe { AI_NN_BIAS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_ai_nn_out_ptr() -> *mut f32 {
    unsafe { AI_NN_OUT.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_nav_grid_cost_ptr() -> *mut f32 {
    unsafe { NAV_GRID_COST.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_nav_path_out_ptr() -> *mut u32 {
    unsafe { NAV_PATH_OUT.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_flow_vec_out_ptr() -> *mut f32 {
    unsafe { FLOW_VEC_OUT.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_nav_graph_coords_ptr() -> *mut f32 {
    unsafe { NAV_GRAPH_COORDS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_nav_graph_edges_ptr() -> *mut f32 {
    unsafe { NAV_GRAPH_EDGES.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_nav_graph_path_out_ptr() -> *mut u32 {
    unsafe { NAV_GRAPH_PATH_OUT.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_graph_node_tags_ptr() -> *mut u32 {
    unsafe { GRAPH_NODE_TAGS.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_cycles_cfg_ptr() -> *mut f32 {
    unsafe { CYCLES_CFG.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_cycles_out_ptr() -> *mut f32 {
    unsafe { CYCLES_OUT.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_pheromone_grid_ptr() -> *mut f32 {
    unsafe { PHEROMONE_GRID.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_compaction_grid_ptr() -> *mut f32 {
    unsafe { COMPACTION_GRID.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_slime_agents_ptr() -> *mut f32 {
    unsafe { SLIME_AGENTS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_wfc_graph_adj_ptr() -> *mut i32 {
    unsafe { WFC_GRAPH_ADJ.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_wfc_state_rules_ptr() -> *mut u64 {
    unsafe { WFC_STATE_RULES.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_wfc_collapse_out_ptr() -> *mut i32 {
    unsafe { WFC_COLLAPSE_OUT.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn t13_sig_masks_ptr() -> *mut u32 {
    unsafe { SIG_MASKS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_sig_params_ptr() -> *mut f32 {
    unsafe { SIG_PARAMS.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn t13_sig_detect_out_ptr() -> *mut f32 {
    unsafe { SIG_DETECT_OUT.as_mut_ptr() }
}

// =========================================================================
// 20.1 Turing-Complete 81-Opcode Deterministic Bytecode VM (0..=80)
// =========================================================================
#[no_mangle]
pub extern "C" fn t13_vm_opcode_count() -> u32 {
    81
}

#[no_mangle]
pub extern "C" fn t13_vm_reset(seed: u64) {
    unsafe {
        VM_REGS = [0.0; VM_REGS_LEN];
        VM_STACK = [0.0; VM_STACK_LEN];
        VM_CALL_STACK = [0usize; VM_CALL_STACK_LEN];
        VM_RAM = [0.0; VM_RAM_LEN];
        VM_FIFO = [0.0; VM_FIFO_LEN];
        VM_SIGNAL_BUS = [0.0; 32];
        VM_CMD_OUT = [0.0; VM_CMD_MAX * 4];
        VM_SP = 0;
        VM_CSP = 0;
        VM_FIFO_HEAD = 0;
        VM_FIFO_TAIL = 0;
        VM_CMD_COUNT = 0;
        VM_PRNG_STATE = if seed == 0 {
            0x9E37_79B9_7F4A_7C15
        } else {
            seed
        };
    }
}

#[no_mangle]
pub extern "C" fn t13_vm_stack_top() -> f32 {
    unsafe {
        if VM_SP == 0 {
            0.0
        } else {
            VM_STACK[VM_SP - 1]
        }
    }
}

#[no_mangle]
pub extern "C" fn t13_vm_cmd_count() -> u32 {
    unsafe { VM_CMD_COUNT }
}

/// Executes loaded VM bytecode.
/// Returns: 0 = HALT, 1 = YIELD, 2 = OUT_OF_FUEL, 3 = TRAP_ERR
#[no_mangle]
pub extern "C" fn t13_vm_exec(code_len: u32, max_steps: u32) -> u32 {
    let clen = (code_len as usize).min(VM_MAX_CODE);
    let mut pc: usize = 0;
    let mut steps: u32 = 0;

    unsafe {
        while pc < clen {
            if steps >= max_steps {
                return 2; // OUT_OF_FUEL
            }
            steps += 1;
            let op = VM_OPCODES[pc];
            let arg = VM_ARGS[pc];
            pc += 1;

            match op {
                // --- Family 0..=11: Stack, Registers, RAM ---
                0 => {} // NOP
                1 => return 0, // HALT
                2 => {
                    if !push_stack(arg) {
                        return 3;
                    }
                } // PUSH_IMM
                3 => {
                    let _ = pop_stack();
                } // POP
                4 => {
                    let v = t13_vm_stack_top();
                    if !push_stack(v) {
                        return 3;
                    }
                } // DUP
                5 => {
                    let a = pop_stack();
                    let b = pop_stack();
                    push_stack(a);
                    push_stack(b);
                } // SWAP
                6 => {
                    let r = (arg as usize) & (VM_REGS_LEN - 1);
                    push_stack(VM_REGS[r]);
                } // LOAD_REG
                7 => {
                    let r = (arg as usize) & (VM_REGS_LEN - 1);
                    VM_REGS[r] = pop_stack();
                } // STORE_REG
                8 => {
                    let addr = (arg as usize) & (VM_RAM_LEN - 1);
                    push_stack(VM_RAM[addr]);
                } // LOAD_MEM
                9 => {
                    let addr = (arg as usize) & (VM_RAM_LEN - 1);
                    VM_RAM[addr] = pop_stack();
                } // STORE_MEM
                10 => {
                    let addr = (pop_stack() as usize) & (VM_RAM_LEN - 1);
                    push_stack(VM_RAM[addr]);
                } // LOAD_MEM_IND
                11 => {
                    let addr = (pop_stack() as usize) & (VM_RAM_LEN - 1);
                    let val = pop_stack();
                    VM_RAM[addr] = val;
                } // STORE_MEM_IND

                // --- Family 12..=25: Math ---
                12 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(a + b);
                } // ADD
                13 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(a - b);
                } // SUB
                14 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(a * b);
                } // MUL
                15 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(if b.abs() > 1e-12 { a / b } else { 0.0 });
                } // DIV
                16 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(if b.abs() > 1e-12 { a % b } else { 0.0 });
                } // MOD
                17 => {
                    let a = pop_stack();
                    push_stack(-a);
                } // NEG
                18 => {
                    let a = pop_stack();
                    push_stack(a.abs());
                } // ABS
                19 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(a.min(b));
                } // MIN
                20 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(a.max(b));
                } // MAX
                21 => {
                    let hi = pop_stack();
                    let lo = pop_stack();
                    let v = pop_stack();
                    push_stack(v.clamp(lo, hi));
                } // CLAMP
                22 => {
                    let a = pop_stack();
                    push_stack(a.sin());
                } // SIN
                23 => {
                    let a = pop_stack();
                    push_stack(a.cos());
                } // COS
                24 => {
                    let a = pop_stack();
                    push_stack(a.max(0.0).sqrt());
                } // SQRT
                25 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(a.powf(b));
                } // POW

                // --- Family 26..=37: Comparisons, Logic, PRNG, Signals ---
                26 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(if (a - b).abs() < 1e-6 { 1.0 } else { 0.0 });
                } // CMP_EQ
                27 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(if a < b { 1.0 } else { 0.0 });
                } // CMP_LT
                28 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(if a <= b { 1.0 } else { 0.0 });
                } // CMP_LE
                29 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(if a > b { 1.0 } else { 0.0 });
                } // CMP_GT
                30 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(if a >= b { 1.0 } else { 0.0 });
                } // CMP_GE
                31 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(if a != 0.0 && b != 0.0 { 1.0 } else { 0.0 });
                } // AND
                32 => {
                    let b = pop_stack();
                    let a = pop_stack();
                    push_stack(if a != 0.0 || b != 0.0 { 1.0 } else { 0.0 });
                } // OR
                33 => {
                    let a = pop_stack();
                    push_stack(if a == 0.0 { 1.0 } else { 0.0 });
                } // NOT
                34 => {
                    let b = pop_stack() != 0.0;
                    let a = pop_stack() != 0.0;
                    push_stack(if a ^ b { 1.0 } else { 0.0 });
                } // XOR
                35 => {
                    push_stack(next_rand_f32());
                } // PRNG_NEXT
                36 => {
                    let ch = (arg as usize) & 31;
                    VM_SIGNAL_BUS[ch] = pop_stack();
                } // SIGNAL_EMIT
                37 => {
                    let ch = (arg as usize) & 31;
                    push_stack(VM_SIGNAL_BUS[ch]);
                } // SIGNAL_RECV

                // --- Family 38..=47: Control Flow, FIFO, Yield, Assert ---
                38 => {
                    let target = arg as usize;
                    if target < clen {
                        pc = target;
                    } else {
                        return 3;
                    }
                } // JMP
                39 => {
                    let cond = pop_stack();
                    if cond == 0.0 {
                        let target = arg as usize;
                        if target < clen {
                            pc = target;
                        } else {
                            return 3;
                        }
                    }
                } // JZ
                40 => {
                    let cond = pop_stack();
                    if cond != 0.0 {
                        let target = arg as usize;
                        if target < clen {
                            pc = target;
                        } else {
                            return 3;
                        }
                    }
                } // JNZ
                41 => {
                    if VM_CSP >= VM_CALL_STACK_LEN {
                        return 3;
                    }
                    VM_CALL_STACK[VM_CSP] = pc;
                    VM_CSP += 1;
                    let target = arg as usize;
                    if target < clen {
                        pc = target;
                    } else {
                        return 3;
                    }
                } // CALL
                42 => {
                    if VM_CSP == 0 {
                        return 0;
                    }
                    VM_CSP -= 1;
                    pc = VM_CALL_STACK[VM_CSP];
                } // RET
                43 => {
                    // LOOP_DEC_JNZ: decrements R0, jumps to arg if R0 > 0
                    VM_REGS[0] -= 1.0;
                    if VM_REGS[0] > 0.0 {
                        let target = arg as usize;
                        if target < clen {
                            pc = target;
                        } else {
                            return 3;
                        }
                    }
                }
                44 => {
                    let v = pop_stack();
                    VM_FIFO[VM_FIFO_TAIL & (VM_FIFO_LEN - 1)] = v;
                    VM_FIFO_TAIL = VM_FIFO_TAIL.wrapping_add(1);
                } // FIFO_PUSH
                45 => {
                    let v = VM_FIFO[VM_FIFO_HEAD & (VM_FIFO_LEN - 1)];
                    VM_FIFO_HEAD = VM_FIFO_HEAD.wrapping_add(1);
                    push_stack(v);
                } // FIFO_POP
                46 => return 1, // YIELD
                47 => {
                    if pop_stack() == 0.0 {
                        return 3;
                    }
                } // ASSERT

                // --- Family 48..=59: Spatial Sensing, AI Probes, Nav, Neural Ops ---
                48 => {
                    let y2 = pop_stack();
                    let x2 = pop_stack();
                    let y1 = pop_stack();
                    let x1 = pop_stack();
                    let dx = x2 - x1;
                    let dy = y2 - y1;
                    push_stack((dx * dx + dy * dy).sqrt());
                } // SENSE_PROXIMITY
                49 => {
                    let y2 = pop_stack();
                    let x2 = pop_stack();
                    let y1 = pop_stack();
                    let x1 = pop_stack();
                    push_stack((y2 - y1).atan2(x2 - x1));
                } // SENSE_ANGLE
                50 => {
                    let y = pop_stack();
                    let x = pop_stack();
                    let occ = if t13_field_eval_isomorphic(VM_PRNG_STATE, x, y, 0.0) > 0.5 {
                        1.0
                    } else {
                        0.0
                    };
                    push_stack(occ);
                } // SENSE_OCCLUSION
                51 => {
                    let r = pop_stack();
                    let y = pop_stack();
                    let x = pop_stack();
                    let hit = if t13_ai_probe_scan(arg.max(0.0) as u32, x, y, 0.0, 0.0, TAU, r, 4) > 0
                    {
                        1.0
                    } else {
                        0.0
                    };
                    push_stack(hit);
                } // SENSE_SHAPECAST
                52 => {
                    let idx = (arg as usize) % (AI_MAX_PROBES * 8);
                    push_stack(AI_PROBE_OUT[idx]);
                } // SENSE_PROBE_ARRAY
                53 => {
                    let idx = (arg as usize) % (NAV_MAX_PATH * 2);
                    push_stack(NAV_PATH_OUT[idx] as f32);
                } // NAV_ASTAR_STEP
                54 => {
                    let y = (pop_stack() as usize).min(NAV_MAX_GRID - 1);
                    let x = (pop_stack() as usize).min(NAV_MAX_GRID - 1);
                    let c = (y * NAV_MAX_GRID + x) * 2;
                    push_stack(FLOW_VEC_OUT[c]);
                    push_stack(FLOW_VEC_OUT[c + 1]);
                } // NAV_FLOW_SAMPLE
                55 => {
                    let n = (arg as usize).min(VM_RAM_LEN / 2);
                    let mut acc = 0.0;
                    for i in 0..n {
                        acc += VM_RAM[i] * VM_RAM[n + i];
                    }
                    push_stack(acc);
                } // NN_DOT
                56 => {
                    let a = pop_stack();
                    push_stack(eval_activation(a, 1));
                } // NN_RELU
                57 => {
                    let a = pop_stack();
                    push_stack(eval_activation(a, 2));
                } // NN_TANH
                58 => {
                    let a = pop_stack();
                    push_stack(eval_activation(a, 3));
                } // NN_SIGMOID
                59 => {
                    let idx = (arg as usize).min(SIG_MAX_ENTITIES - 1);
                    push_stack(SIG_DETECT_OUT[idx]);
                } // SENSE_SIGNATURE

                // --- Family 60..=69: Fields, Pheromone, Splats, Cycles ---
                60 => {
                    let z = pop_stack();
                    let y = pop_stack();
                    let x = pop_stack();
                    push_stack(t13_field_eval_isomorphic(VM_PRNG_STATE, x, y, z));
                } // FIELD_SAMPLE
                61 => {
                    let y = pop_stack();
                    let x = pop_stack();
                    let eps = 0.05;
                    let gx = t13_field_eval_isomorphic(VM_PRNG_STATE, x + eps, y, 0.0)
                        - t13_field_eval_isomorphic(VM_PRNG_STATE, x - eps, y, 0.0);
                    push_stack(gx / (2.0 * eps));
                } // FIELD_GRAD_X
                62 => {
                    let y = pop_stack();
                    let x = pop_stack();
                    let eps = 0.05;
                    let gy = t13_field_eval_isomorphic(VM_PRNG_STATE, x, y + eps, 0.0)
                        - t13_field_eval_isomorphic(VM_PRNG_STATE, x, y - eps, 0.0);
                    push_stack(gy / (2.0 * eps));
                } // FIELD_GRAD_Y
                63 => {
                    let d = pop_stack();
                    let r = pop_stack();
                    let y = pop_stack();
                    let x = pop_stack();
                    t13_field_delta_add(x, y, 0.0, r, d);
                } // FIELD_DELTA_ADD
                64 => {
                    let d = pop_stack();
                    let r = pop_stack();
                    let y = pop_stack();
                    let x = pop_stack();
                    t13_field_delta_clear();
                    t13_field_delta_add(x, y, 0.0, r, d);
                } // FIELD_DELTA_SET
                65 => {
                    let amt = pop_stack();
                    let y = (pop_stack() as usize).min(NAV_MAX_GRID - 1);
                    let x = (pop_stack() as usize).min(NAV_MAX_GRID - 1);
                    PHEROMONE_GRID[y * NAV_MAX_GRID + x] += amt;
                } // PHEROMONE_DEPOSIT
                66 => {
                    let y = (pop_stack() as usize).min(NAV_MAX_GRID - 1);
                    let x = (pop_stack() as usize).min(NAV_MAX_GRID - 1);
                    push_stack(PHEROMONE_GRID[y * NAV_MAX_GRID + x]);
                } // PHEROMONE_SAMPLE
                67 => {
                    let y = (pop_stack() as usize).min(NAV_MAX_GRID - 1);
                    let x = (pop_stack() as usize).min(NAV_MAX_GRID - 1);
                    push_stack(COMPACTION_GRID[y * NAV_MAX_GRID + x]);
                } // VECTOR_FLOW_SAMPLE
                68 => {
                    let c = pop_stack();
                    let b = pop_stack();
                    let a = pop_stack();
                    push_cmd(68.0, a, b, c);
                } // SPLAT_EMIT
                69 => {
                    let idx = (arg as usize).min(MAX_CYCLES - 1);
                    push_stack(CYCLES_OUT[idx * 4 + 1]);
                } // CYCLE_SAMPLE

                // --- Family 70..=80: Physics, Graph, World-State, Terminal I/O ---
                70..=75 => {
                    let c = pop_stack();
                    let b = pop_stack();
                    let a = pop_stack();
                    push_cmd(op as f32, a, b, c);
                } // PHYS_IMPULSE, PHYS_LOCK, PHYS_BAKE, JOINT_TETHER, PORTAL_LINK, POCKET_SCALE
                76 => {
                    let idx = (arg as usize) & (VM_WORLD_LEN - 1);
                    push_stack(VM_WORLD[idx]);
                } // WORLD_GET
                77 => {
                    let idx = (arg as usize) & (VM_WORLD_LEN - 1);
                    VM_WORLD[idx] = pop_stack();
                } // WORLD_SET
                78 => {
                    let scale = pop_stack();
                    let hops = pop_stack() as u32;
                    let src = pop_stack() as u32;
                    let res = t13_graph_mutate_region(
                        NAV_MAX_GRAPH_NODES as u32,
                        src,
                        hops,
                        scale,
                        arg as u32,
                        0,
                    );
                    push_stack(res as f32);
                } // GRAPH_MUTATE
                79 => {
                    let idx = (arg as usize) & (VM_TERM_LEN - 1);
                    push_stack(VM_TERM_IN[idx]);
                } // TERM_READ
                80 => {
                    let idx = (arg as usize) & (VM_TERM_LEN - 1);
                    VM_TERM_OUT[idx] = pop_stack();
                } // TERM_WRITE
                _ => return 3,
            }
        }
    }
    0
}

// =========================================================================
// 20.1B Universal AI Positional Sensory Probes, MLP & Pathfinding (A* / Flow)
// =========================================================================
#[no_mangle]
pub extern "C" fn t13_ai_probe_scan(
    entity_count: u32,
    origin_x: f32,
    origin_y: f32,
    origin_z: f32,
    heading_rad: f32,
    fov_rad: f32,
    max_range: f32,
    num_rays: u32,
) -> u32 {
    let e_count = (entity_count as usize).min(AI_MAX_ENTITIES);
    let r_count = (num_rays as usize).clamp(1, AI_MAX_PROBES);
    let range = max_range.max(1e-3);
    let mut hits = 0u32;

    unsafe {
        for r in 0..r_count {
            let frac = if r_count == 1 {
                0.0
            } else {
                (r as f32) / ((r_count - 1) as f32) - 0.5
            };
            let angle = heading_rad + frac * fov_rad;
            let dx = angle.cos();
            let dy = angle.sin();

            let mut best_t = range;
            let mut hit_idx: i32 = -1;

            for e in 0..e_count {
                let eb = e * 8;
                let ex = AI_ENTITIES[eb] - origin_x;
                let ey = AI_ENTITIES[eb + 1] - origin_y;
                let ez = AI_ENTITIES[eb + 2] - origin_z;
                let rad = AI_ENTITIES[eb + 3].max(0.05);

                // Ray-sphere/circle intersection in XY (with Z distance included)
                let proj = ex * dx + ey * dy;
                if proj < 0.0 || proj > best_t + rad {
                    continue;
                }
                let perp_sq = (ex * ex + ey * ey + ez * ez) - proj * proj;
                let r_sq = rad * rad;
                if perp_sq <= r_sq {
                    let thc = (r_sq - perp_sq).max(0.0).sqrt();
                    let t = (proj - thc).max(0.0);
                    if t < best_t {
                        best_t = t;
                        hit_idx = e as i32;
                    }
                }
            }

            let ob = r * 8;
            if hit_idx >= 0 {
                let eb = (hit_idx as usize) * 8;
                AI_PROBE_OUT[ob] = best_t / range;
                AI_PROBE_OUT[ob + 1] = dx;
                AI_PROBE_OUT[ob + 2] = dy;
                AI_PROBE_OUT[ob + 3] = AI_ENTITIES[eb + 4];
                AI_PROBE_OUT[ob + 4] = AI_ENTITIES[eb + 5];
                AI_PROBE_OUT[ob + 5] = AI_ENTITIES[eb + 6];
                AI_PROBE_OUT[ob + 6] = AI_ENTITIES[eb + 7];
                AI_PROBE_OUT[ob + 7] = 1.0;
                hits += 1;
            } else {
                AI_PROBE_OUT[ob] = 1.0;
                AI_PROBE_OUT[ob + 1] = dx;
                AI_PROBE_OUT[ob + 2] = dy;
                AI_PROBE_OUT[ob + 3] = 0.0;
                AI_PROBE_OUT[ob + 4] = 0.0;
                AI_PROBE_OUT[ob + 5] = 0.0;
                AI_PROBE_OUT[ob + 6] = 0.0;
                AI_PROBE_OUT[ob + 7] = 0.0;
            }
        }
    }
    hits
}

#[no_mangle]
pub extern "C" fn t13_ai_mlp_forward(in_dim: u32, out_dim: u32, activation_id: u32) -> u32 {
    let id = (in_dim as usize).min(AI_NN_MAX_IN);
    let od = (out_dim as usize).min(AI_NN_MAX_OUT);
    if id == 0 || od == 0 || id * od > AI_NN_MAX_W {
        return 0;
    }
    unsafe {
        for o in 0..od {
            let mut sum = AI_NN_BIAS[o];
            let wbase = o * id;
            for i in 0..id {
                sum += AI_NN_WEIGHTS[wbase + i] * AI_NN_IN[i];
            }
            AI_NN_OUT[o] = eval_activation(sum, activation_id);
        }
    }
    od as u32
}

/// Universal weighted 2D grid A*. Cost <= 0 or >= 1e6 is impassable.
/// Returns waypoint count written to `NAV_PATH_OUT` as `[x, y]` pairs.
#[no_mangle]
pub extern "C" fn t13_nav_astar_grid(
    w: u32,
    h: u32,
    sx: u32,
    sy: u32,
    gx: u32,
    gy: u32,
    allow_diag: u32,
) -> u32 {
    let gw = (w as usize).min(NAV_MAX_GRID);
    let gh = (h as usize).min(NAV_MAX_GRID);
    if sx as usize >= gw || sy as usize >= gh || gx as usize >= gw || gy as usize >= gh {
        return 0;
    }
    let total = gw * gh;
    let start = sy as usize * gw + sx as usize;
    let goal = gy as usize * gw + gx as usize;

    unsafe {
        for i in 0..total {
            NAV_GSCORE[i] = f32::INFINITY;
            NAV_FSCORE[i] = f32::INFINITY;
            NAV_CLOSED[i] = 0;
            NAV_OPEN[i] = 0;
            NAV_PARENT[i] = -1;
        }
        NAV_GSCORE[start] = 0.0;
        let h0 = ((gx as f32 - sx as f32).powi(2) + (gy as f32 - sy as f32).powi(2)).sqrt();
        NAV_FSCORE[start] = h0;
        NAV_OPEN[start] = 1;

        let dirs: &[(i32, i32, f32)] = if allow_diag != 0 {
            &[
                (1, 0, 1.0),
                (-1, 0, 1.0),
                (0, 1, 1.0),
                (0, -1, 1.0),
                (1, 1, 1.4142135),
                (-1, 1, 1.4142135),
                (1, -1, 1.4142135),
                (-1, -1, 1.4142135),
            ]
        } else {
            &[(1, 0, 1.0), (-1, 0, 1.0), (0, 1, 1.0), (0, -1, 1.0)]
        };

        let mut found = false;
        for _ in 0..total {
            let mut cur: i32 = -1;
            let mut best_f = f32::INFINITY;
            for i in 0..total {
                if NAV_OPEN[i] != 0 && NAV_CLOSED[i] == 0 && NAV_FSCORE[i] < best_f {
                    best_f = NAV_FSCORE[i];
                    cur = i as i32;
                }
            }
            if cur < 0 {
                break;
            }
            let ci = cur as usize;
            if ci == goal {
                found = true;
                break;
            }
            NAV_OPEN[ci] = 0;
            NAV_CLOSED[ci] = 1;

            let cx = (ci % gw) as i32;
            let cy = (ci / gw) as i32;

            for &(dx, dy, step_mul) in dirs {
                let nx = cx + dx;
                let ny = cy + dy;
                if nx < 0 || ny < 0 || nx >= gw as i32 || ny >= gh as i32 {
                    continue;
                }
                let ni = ny as usize * gw + nx as usize;
                if NAV_CLOSED[ni] != 0 {
                    continue;
                }
                let cell_cost = NAV_GRID_COST[ni];
                if cell_cost <= 0.0 || cell_cost >= 1e6 {
                    continue;
                }
                let tentative_g = NAV_GSCORE[ci] + cell_cost * step_mul;
                if tentative_g < NAV_GSCORE[ni] {
                    NAV_PARENT[ni] = ci as i32;
                    NAV_GSCORE[ni] = tentative_g;
                    let hx = gx as f32 - nx as f32;
                    let hy = gy as f32 - ny as f32;
                    NAV_FSCORE[ni] = tentative_g + (hx * hx + hy * hy).sqrt();
                    NAV_OPEN[ni] = 1;
                }
            }
        }

        if !found {
            return 0;
        }

        let mut tmp_len = 0usize;
        let mut p = goal as i32;
        while p >= 0 && tmp_len < NAV_MAX_PATH {
            let pu = p as usize;
            NAV_PATH_OUT[tmp_len * 2] = (pu % gw) as u32;
            NAV_PATH_OUT[tmp_len * 2 + 1] = (pu / gw) as u32;
            tmp_len += 1;
            if pu == start {
                break;
            }
            p = NAV_PARENT[pu];
        }
        // Reverse into start -> goal order
        for i in 0..(tmp_len / 2) {
            let j = tmp_len - 1 - i;
            let tx = NAV_PATH_OUT[i * 2];
            let ty = NAV_PATH_OUT[i * 2 + 1];
            NAV_PATH_OUT[i * 2] = NAV_PATH_OUT[j * 2];
            NAV_PATH_OUT[i * 2 + 1] = NAV_PATH_OUT[j * 2 + 1];
            NAV_PATH_OUT[j * 2] = tx;
            NAV_PATH_OUT[j * 2 + 1] = ty;
        }
        tmp_len as u32
    }
}

/// Universal weighted 3D graph A* (up to 8 outgoing edges per node).
#[no_mangle]
pub extern "C" fn t13_nav_astar_graph(node_count: u32, start_node: u32, goal_node: u32) -> u32 {
    let n = (node_count as usize).min(NAV_MAX_GRAPH_NODES);
    let s = start_node as usize;
    let g = goal_node as usize;
    if s >= n || g >= n {
        return 0;
    }

    unsafe {
        for i in 0..n {
            NAV_GSCORE[i] = f32::INFINITY;
            NAV_FSCORE[i] = f32::INFINITY;
            NAV_CLOSED[i] = 0;
            NAV_OPEN[i] = 0;
            NAV_PARENT[i] = -1;
        }
        let heur = |a: usize, b: usize| -> f32 {
            let dx = NAV_GRAPH_COORDS[a * 3] - NAV_GRAPH_COORDS[b * 3];
            let dy = NAV_GRAPH_COORDS[a * 3 + 1] - NAV_GRAPH_COORDS[b * 3 + 1];
            let dz = NAV_GRAPH_COORDS[a * 3 + 2] - NAV_GRAPH_COORDS[b * 3 + 2];
            (dx * dx + dy * dy + dz * dz).sqrt()
        };

        NAV_GSCORE[s] = 0.0;
        NAV_FSCORE[s] = heur(s, g);
        NAV_OPEN[s] = 1;

        let mut found = false;
        for _ in 0..n {
            let mut cur: i32 = -1;
            let mut best_f = f32::INFINITY;
            for i in 0..n {
                if NAV_OPEN[i] != 0 && NAV_CLOSED[i] == 0 && NAV_FSCORE[i] < best_f {
                    best_f = NAV_FSCORE[i];
                    cur = i as i32;
                }
            }
            if cur < 0 {
                break;
            }
            let ci = cur as usize;
            if ci == g {
                found = true;
                break;
            }
            NAV_OPEN[ci] = 0;
            NAV_CLOSED[ci] = 1;

            let ebase = ci * NAV_GRAPH_MAX_DEG * 2;
            for k in 0..NAV_GRAPH_MAX_DEG {
                let target = NAV_GRAPH_EDGES[ebase + k * 2] as i32;
                let weight = NAV_GRAPH_EDGES[ebase + k * 2 + 1];
                if target < 0 || target as usize >= n || weight <= 0.0 {
                    continue;
                }
                let ni = target as usize;
                if NAV_CLOSED[ni] != 0 {
                    continue;
                }
                let tentative = NAV_GSCORE[ci] + weight;
                if tentative < NAV_GSCORE[ni] {
                    NAV_PARENT[ni] = ci as i32;
                    NAV_GSCORE[ni] = tentative;
                    NAV_FSCORE[ni] = tentative + heur(ni, g);
                    NAV_OPEN[ni] = 1;
                }
            }
        }

        if !found {
            return 0;
        }
        let mut len = 0usize;
        let mut p = g as i32;
        while p >= 0 && len < n {
            NAV_GRAPH_PATH_OUT[len] = p as u32;
            len += 1;
            if p as usize == s {
                break;
            }
            p = NAV_PARENT[p as usize];
        }
        for i in 0..(len / 2) {
            let j = len - 1 - i;
            let t = NAV_GRAPH_PATH_OUT[i];
            NAV_GRAPH_PATH_OUT[i] = NAV_GRAPH_PATH_OUT[j];
            NAV_GRAPH_PATH_OUT[j] = t;
        }
        len as u32
    }
}

/// Dijkstra integration + normalized downhill vector flow-field to `(gx, gy)`.
#[no_mangle]
pub extern "C" fn t13_nav_flow_field(w: u32, h: u32, gx: u32, gy: u32) -> u32 {
    let gw = (w as usize).min(NAV_MAX_GRID);
    let gh = (h as usize).min(NAV_MAX_GRID);
    if gx as usize >= gw || gy as usize >= gh {
        return 0;
    }
    let total = gw * gh;
    let goal = gy as usize * gw + gx as usize;
    let mut visited_count = 0u32;

    unsafe {
        for i in 0..total {
            NAV_GSCORE[i] = f32::INFINITY;
            NAV_CLOSED[i] = 0;
            FLOW_VEC_OUT[i * 2] = 0.0;
            FLOW_VEC_OUT[i * 2 + 1] = 0.0;
        }
        NAV_GSCORE[goal] = 0.0;

        for _ in 0..total {
            let mut cur: i32 = -1;
            let mut best = f32::INFINITY;
            for i in 0..total {
                if NAV_CLOSED[i] == 0 && NAV_GSCORE[i] < best {
                    best = NAV_GSCORE[i];
                    cur = i as i32;
                }
            }
            if cur < 0 {
                break;
            }
            let ci = cur as usize;
            NAV_CLOSED[ci] = 1;
            visited_count += 1;
            let cx = (ci % gw) as i32;
            let cy = (ci / gw) as i32;

            for &(dx, dy) in &[(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let nx = cx + dx;
                let ny = cy + dy;
                if nx < 0 || ny < 0 || nx >= gw as i32 || ny >= gh as i32 {
                    continue;
                }
                let ni = ny as usize * gw + nx as usize;
                let c = NAV_GRID_COST[ni];
                if c <= 0.0 || c >= 1e6 {
                    continue;
                }
                let nd = best + c;
                if nd < NAV_GSCORE[ni] {
                    NAV_GSCORE[ni] = nd;
                }
            }
        }

        // Compute normalized downhill gradient vector per cell
        for y in 0..gh {
            for x in 0..gw {
                let i = y * gw + x;
                if !NAV_GSCORE[i].is_finite() || i == goal {
                    continue;
                }
                let mut best_dx = 0.0f32;
                let mut best_dy = 0.0f32;
                let mut best_d = NAV_GSCORE[i];
                for &(dx, dy) in &[
                    (1i32, 0i32),
                    (-1, 0),
                    (0, 1),
                    (0, -1),
                    (1, 1),
                    (-1, 1),
                    (1, -1),
                    (-1, -1),
                ] {
                    let nx = x as i32 + dx;
                    let ny = y as i32 + dy;
                    if nx < 0 || ny < 0 || nx >= gw as i32 || ny >= gh as i32 {
                        continue;
                    }
                    let ni = ny as usize * gw + nx as usize;
                    if NAV_GSCORE[ni] < best_d {
                        best_d = NAV_GSCORE[ni];
                        best_dx = dx as f32;
                        best_dy = dy as f32;
                    }
                }
                let len = (best_dx * best_dx + best_dy * best_dy).sqrt();
                if len > 1e-6 {
                    FLOW_VEC_OUT[i * 2] = best_dx / len;
                    FLOW_VEC_OUT[i * 2 + 1] = best_dy / len;
                }
            }
        }
    }
    visited_count
}

// =========================================================================
// 20.2 Universal Multi-Cycle Ephemeris & Coupled-Oscillator Pool Solver
// =========================================================================
#[no_mangle]
pub extern "C" fn t13_cycle_eval_system(
    time_days: f32,
    cycle_count: u32,
    pool_coeff: f32,
    pool_exp: f32,
    interference_trigger_count: u32,
    active_threshold: f32,
) -> u32 {
    let n = (cycle_count as usize).min(MAX_CYCLES);
    let mut active_count = 0u32;

    unsafe {
        // First pass: base oscillator values
        for i in 0..n {
            let cb = i * 6;
            let period = CYCLES_CFG[cb].max(1e-4);
            let phase = CYCLES_CFG[cb + 1];
            let amp = CYCLES_CFG[cb + 2];
            let base = amp * (TAU * time_days / period + phase).sin();
            CYCLES_OUT[i * 4] = base;
            if base > active_threshold {
                active_count += 1;
            }
        }

        let k_interf =
            if interference_trigger_count > 0 && active_count == interference_trigger_count {
                1.0
            } else {
                0.0
            };

        let x = active_count.max(1) as f32;
        let pool_cap = pool_coeff * x.powf(pool_exp);

        // Second pass: parental support/shielding & grandchild interference/predation
        for i in 0..n {
            let cb = i * 6;
            let parent_idx = CYCLES_CFG[cb + 3] as i32;
            let grandchild_idx = CYCLES_CFG[cb + 4] as i32;
            let weight = CYCLES_CFG[cb + 5];
            let base = CYCLES_OUT[i * 4];

            let mut support = 0.0;
            let mut shielded = 0.0;
            if parent_idx >= 0 && (parent_idx as usize) < n {
                let pb = CYCLES_OUT[(parent_idx as usize) * 4];
                if pb > active_threshold {
                    support = pb * weight;
                    shielded = 1.0;
                }
            }

            let grandchild_base = if grandchild_idx >= 0 && (grandchild_idx as usize) < n {
                CYCLES_OUT[(grandchild_idx as usize) * 4].max(0.0)
            } else {
                0.0
            };

            let result = (base + support) - (k_interf * (1.0 - shielded) * grandchild_base);
            let overcharge = (result - pool_cap).max(0.0);

            CYCLES_OUT[i * 4 + 1] = result;
            CYCLES_OUT[i * 4 + 2] = pool_cap;
            CYCLES_OUT[i * 4 + 3] = overcharge;
        }
    }
    active_count
}

#[no_mangle]
pub extern "C" fn t13_ephemeris_diurnal_altitude(
    lat_rad: f32,
    decl_rad: f32,
    hour_angle_rad: f32,
) -> f32 {
    let s = lat_rad.sin() * decl_rad.sin()
        + lat_rad.cos() * decl_rad.cos() * hour_angle_rad.cos();
    s.clamp(-1.0, 1.0).asin()
}

/// Chaldean planetary hour index (0..=6) for any weekday (0..=6) and hour (0..=23).
#[no_mangle]
pub extern "C" fn t13_ephemeris_planetary_hour(weekday: u32, hour_idx: u32) -> u32 {
    // Sun=0, Moon=1, Mars=2, Mercury=3, Jupiter=4, Venus=5, Saturn=6
    const CHALDEAN_ORDER: [u32; 7] = [6, 4, 2, 0, 5, 3, 1];
    const DAY_START_POS: [usize; 7] = [3, 6, 2, 5, 1, 4, 0];
    let start = DAY_START_POS[(weekday as usize) % 7];
    CHALDEAN_ORDER[(start + (hour_idx as usize)) % 7]
}

// =========================================================================
// 20.3 Isomorphic Scalar Field, Delta-Buffer, Slime-Mold & Irregular WFC
// =========================================================================
#[no_mangle]
pub extern "C" fn t13_field_delta_clear() {
    unsafe {
        DELTA_COUNT = 0;
    }
}

#[no_mangle]
pub extern "C" fn t13_field_delta_add(
    x: f32,
    y: f32,
    z: f32,
    radius: f32,
    delta_val: f32,
) -> i32 {
    unsafe {
        if DELTA_COUNT >= MAX_DELTAS {
            return -1;
        }
        let idx = DELTA_COUNT;
        let b = idx * 5;
        DELTA_BUF[b] = x;
        DELTA_BUF[b + 1] = y;
        DELTA_BUF[b + 2] = z;
        DELTA_BUF[b + 3] = radius.max(1e-3);
        DELTA_BUF[b + 4] = delta_val;
        DELTA_COUNT += 1;
        idx as i32
    }
}

#[no_mangle]
pub extern "C" fn t13_field_eval_isomorphic(seed: u64, x: f32, y: f32, z: f32) -> f32 {
    let mut val = value_noise_3d(seed, x * 0.1, y * 0.1, z * 0.1);
    unsafe {
        for i in 0..DELTA_COUNT {
            let b = i * 5;
            let dx = x - DELTA_BUF[b];
            let dy = y - DELTA_BUF[b + 1];
            let dz = z - DELTA_BUF[b + 2];
            let r = DELTA_BUF[b + 3];
            let d2 = dx * dx + dy * dy + dz * dz;
            if d2 < r * r {
                let falloff = 1.0 - (d2.sqrt() / r);
                val += DELTA_BUF[b + 4] * falloff;
            }
        }
    }
    val
}

#[no_mangle]
pub extern "C" fn t13_field_slime_mold_step(
    w: u32,
    h: u32,
    agent_count: u32,
    dt: f32,
    deposit: f32,
    decay: f32,
    diffuse: f32,
) -> f32 {
    let gw = (w as usize).clamp(4, NAV_MAX_GRID);
    let gh = (h as usize).clamp(4, NAV_MAX_GRID);
    let ac = (agent_count as usize).min(MAX_SLIME_AGENTS);
    let sensor_dist = 2.5f32;
    let sensor_angle = 0.55f32;
    let speed = 6.0f32;

    unsafe {
        let sample_p = |x: f32, y: f32| -> f32 {
            let xi = (x.round() as i32).clamp(0, gw as i32 - 1) as usize;
            let yi = (y.round() as i32).clamp(0, gh as i32 - 1) as usize;
            PHEROMONE_GRID[yi * gw + xi]
        };

        for i in 0..ac {
            let b = i * 4;
            if SLIME_AGENTS[b + 3] <= 0.0 {
                continue;
            }
            let mut x = SLIME_AGENTS[b];
            let mut y = SLIME_AGENTS[b + 1];
            let mut ang = SLIME_AGENTS[b + 2];

            let pf = sample_p(x + ang.cos() * sensor_dist, y + ang.sin() * sensor_dist);
            let pl = sample_p(
                x + (ang + sensor_angle).cos() * sensor_dist,
                y + (ang + sensor_angle).sin() * sensor_dist,
            );
            let pr = sample_p(
                x + (ang - sensor_angle).cos() * sensor_dist,
                y + (ang - sensor_angle).sin() * sensor_dist,
            );

            if pf >= pl && pf >= pr {
                // keep straight
            } else if pl > pr {
                ang += 0.35;
            } else if pr > pl {
                ang -= 0.35;
            } else {
                ang += (next_rand_f32() - 0.5) * 0.4;
            }

            x = (x + ang.cos() * speed * dt).clamp(0.0, (gw - 1) as f32);
            y = (y + ang.sin() * speed * dt).clamp(0.0, (gh - 1) as f32);

            SLIME_AGENTS[b] = x;
            SLIME_AGENTS[b + 1] = y;
            SLIME_AGENTS[b + 2] = ang;

            let xi = (x.round() as usize).min(gw - 1);
            let yi = (y.round() as usize).min(gh - 1);
            let idx = yi * gw + xi;
            PHEROMONE_GRID[idx] += deposit;
            COMPACTION_GRID[idx] += deposit * 0.25;
        }

        // Diffuse + decay
        let mut total_mass = 0.0f32;
        let k_dec = (1.0 - decay).clamp(0.0, 1.0);
        let k_dif = diffuse.clamp(0.0, 1.0);
        for y in 0..gh {
            for x in 0..gw {
                let i = y * gw + x;
                let mut sum = PHEROMONE_GRID[i];
                let mut cnt = 1.0;
                if x > 0 {
                    sum += PHEROMONE_GRID[i - 1];
                    cnt += 1.0;
                }
                if x + 1 < gw {
                    sum += PHEROMONE_GRID[i + 1];
                    cnt += 1.0;
                }
                if y > 0 {
                    sum += PHEROMONE_GRID[i - gw];
                    cnt += 1.0;
                }
                if y + 1 < gh {
                    sum += PHEROMONE_GRID[i + gw];
                    cnt += 1.0;
                }
                let avg = sum / cnt;
                let v = (PHEROMONE_GRID[i] * (1.0 - k_dif) + avg * k_dif) * k_dec;
                PHEROMONE_TMP[i] = v;
                total_mass += v;
            }
        }
        for i in 0..(gw * gh) {
            PHEROMONE_GRID[i] = PHEROMONE_TMP[i];
        }
        total_mass
    }
}

/// Irregular graph WFC with `grid_weight ∈ [0, 1]` bias.
#[no_mangle]
pub extern "C" fn t13_wfc_irregular_graph_collapse(
    node_count: u32,
    state_count: u32,
    grid_weight: f32,
    seed: u64,
) -> u32 {
    let n = (node_count as usize).min(WFC_MAX_NODES);
    let sc = (state_count as usize).clamp(1, WFC_MAX_STATES);
    let full_mask: u64 = if sc == 64 {
        u64::MAX
    } else {
        (1u64 << sc) - 1
    };
    let gw = grid_weight.clamp(0.0, 1.0);

    unsafe {
        VM_PRNG_STATE = if seed == 0 { 0x1337_BEEF } else { seed };
        for i in 0..n {
            WFC_DOMAIN[i] = full_mask;
            WFC_COLLAPSE_OUT[i] = -1;
        }

        let mut collapsed = 0u32;
        for _ in 0..n {
            let mut pick: i32 = -1;
            let mut min_ent = 999u32;
            for i in 0..n {
                if WFC_COLLAPSE_OUT[i] >= 0 {
                    continue;
                }
                let dom = WFC_DOMAIN[i];
                let ent = dom.count_ones();
                if ent == 0 {
                    continue;
                }
                if ent < min_ent {
                    min_ent = ent;
                    pick = i as i32;
                }
            }
            if pick < 0 {
                break;
            }
            let pi = pick as usize;
            let dom = WFC_DOMAIN[pi];

            // Pick a valid state biased by grid_weight (high grid_weight favors lower/orthogonal state indices)
            let mut chosen: usize = 0;
            if next_rand_f32() < gw {
                chosen = dom.trailing_zeros() as usize;
            } else {
                let count = dom.count_ones();
                let mut target = (next_rand_u64() as u32) % count;
                for s in 0..sc {
                    if (dom & (1u64 << s)) != 0 {
                        if target == 0 {
                            chosen = s;
                            break;
                        }
                        target -= 1;
                    }
                }
            }

            WFC_COLLAPSE_OUT[pi] = chosen as i32;
            WFC_DOMAIN[pi] = 1u64 << chosen;
            collapsed += 1;

            // Propagate constraints to graph neighbors
            let allowed = WFC_STATE_RULES[chosen];
            if allowed != 0 {
                let adj_base = pi * WFC_MAX_DEG;
                for k in 0..WFC_MAX_DEG {
                    let nb = WFC_GRAPH_ADJ[adj_base + k];
                    if nb < 0 || nb as usize >= n {
                        continue;
                    }
                    let ni = nb as usize;
                    if WFC_COLLAPSE_OUT[ni] < 0 {
                        let nd = WFC_DOMAIN[ni] & allowed;
                        if nd != 0 {
                            WFC_DOMAIN[ni] = nd;
                        }
                    }
                }
            }
        }
        collapsed
    }
}

// =========================================================================
// 20.4 Universal Graph Mutator & Multi-Spectrum Signature Evaluator
// =========================================================================
#[no_mangle]
pub extern "C" fn t13_graph_mutate_region(
    node_count: u32,
    source_node: u32,
    max_hops: u32,
    cost_scale: f32,
    tag_or_mask: u32,
    seal_edges: u32,
) -> u32 {
    let n = (node_count as usize).min(NAV_MAX_GRAPH_NODES);
    let src = source_node as usize;
    if src >= n {
        return 0;
    }
    let mut dist = [u32::MAX; NAV_MAX_GRAPH_NODES];
    let mut queue = [0usize; NAV_MAX_GRAPH_NODES];
    let mut qhead = 0usize;
    let mut qtail = 0usize;
    let mut mutated = 0u32;

    dist[src] = 0;
    queue[qtail] = src;
    qtail += 1;

    unsafe {
        while qhead < qtail {
            let cur = queue[qhead];
            qhead += 1;
            let d = dist[cur];
            GRAPH_NODE_TAGS[cur] |= tag_or_mask;
            mutated += 1;

            if d >= max_hops {
                continue;
            }
            let ebase = cur * NAV_GRAPH_MAX_DEG * 2;
            for k in 0..NAV_GRAPH_MAX_DEG {
                let target = NAV_GRAPH_EDGES[ebase + k * 2] as i32;
                let w = NAV_GRAPH_EDGES[ebase + k * 2 + 1];
                if target < 0 || target as usize >= n {
                    continue;
                }
                if seal_edges != 0 {
                    NAV_GRAPH_EDGES[ebase + k * 2 + 1] = -1.0;
                } else if w > 0.0 {
                    NAV_GRAPH_EDGES[ebase + k * 2 + 1] = w * cost_scale;
                }
                let ni = target as usize;
                if dist[ni] == u32::MAX && qtail < NAV_MAX_GRAPH_NODES {
                    dist[ni] = d + 1;
                    queue[qtail] = ni;
                    qtail += 1;
                }
            }
        }
    }
    mutated
}

#[no_mangle]
pub extern "C" fn t13_signature_evaluate(
    entity_count: u32,
    observer_mask: u32,
    observer_sensitivity: f32,
) -> u32 {
    let n = (entity_count as usize).min(SIG_MAX_ENTITIES);
    let mut detected = 0u32;
    unsafe {
        for i in 0..n {
            let mask = SIG_MASKS[i];
            let pb = i * 3;
            let intensity = SIG_PARAMS[pb];
            let disguise = SIG_PARAMS[pb + 1];
            let signal = if (mask & observer_mask) != 0 {
                intensity * observer_sensitivity - disguise
            } else {
                0.0
            };
            if signal > 0.0 {
                SIG_DETECT_OUT[i] = signal;
                detected += 1;
            } else {
                SIG_DETECT_OUT[i] = 0.0;
            }
        }
    }
    detected
}
