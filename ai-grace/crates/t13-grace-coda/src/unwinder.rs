//! Clean sequential, race-free Stage 2a inference pipeline (`GraceInferenceEngine`):
//!
//! `token_id` -> `embed_proj` -> `CliffordBankSoA` (`[16][C]`)
//! -> Clifford RoPE (`SPEC_06 §4.2`)
//! -> `PortolanSplatAtlas` Metric Splat Lie-algebra rotor blend + Void repulsion (`scopes.json` enforced)
//! -> `num_layers` × (Reversible `Cl(4,0)` Rotors + Grade-Norm SiLU Gate)
//! -> Stage 2a Thoth / Mamba-3 $O(1)$ SSM Unwinder (`h_t = A*h_{t-1} + B*x_t`, `y_t = C*h_t + D*x_t`)
//! -> Dimension-matched `lm_head` logits (`SPEC_12 §12` fix)
//! -> Fail-closed `Nodens` standing-wave detector -> Deterministic seeded sampler.

use t13_grace_algebra::{Bivector4D, LieAlgebraRotorMap, Multivector4D, Rotor4D};
use t13_grace_core::ScopeLevel;
use t13_grace_kernels::{
    CliffordBankSoA, DirectorDecision, KanSplineStripe, KraitDirector, NodensStandingWaveDetector,
};
use t13_grace_memory::PortolanSplatAtlas;
use t13_grace_shadow::Xoshiro256StarStar;

use crate::checkpoint::GraceCheckpoint;

#[derive(Clone, Debug)]
pub struct StepOutput {
    pub logits: Vec<f32>,
    pub standing_wave_halted: bool,
    pub void_penalty: f32,
    pub director_decision: DirectorDecision,
}

#[derive(Clone, Debug)]
pub struct GenerationResult {
    pub tokens: Vec<u32>,
    pub halted_by_nodens: bool,
    pub max_void_penalty: f32,
}

/// Optional per-generation guardrails applied during sampling & readout.
#[derive(Clone, Copy, Debug, Default)]
pub struct GenerationConstraints<'a> {
    /// Vocabulary-sized mask where `true` forces `logits[tok] = -inf` before sampling.
    pub forbidden_token_mask: Option<&'a [bool]>,
    /// Optional unit Context Region steering vector (`len == d_ssm`).
    pub context_steering_vec: Option<&'a [f32]>,
    /// Steering blend gain applied to `y_t` before `lm_head` (e.g. `0.05..=0.25`).
    pub steering_gain: f32,
    /// Mild repetition penalty applied over the last 32 emitted tokens (`1.0` = off).
    pub repeat_penalty: f32,
    /// Diffusion-inspired prior-contrast guidance scale (`0.0` = off; typical `0.15..=0.5`).
    pub cfg_guidance_scale: f32,
    /// Optional recurrent looped-inference depth multiplier (`1` = standard single pass).
    pub inference_loops: u32,
    /// Nucleus sampling cutoff in `(0.0, 1.0)` (`0.0` or `>= 1.0` = disabled).
    pub top_p: f32,
    /// Relative probability floor vs top-1 token (`0.0` = disabled, e.g. `0.05..=0.15`).
    pub min_p: f32,
}

/// Strategy for combining multi-threaded parallel Upthink `GelePacket` branches.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum BranchCombineMode {
    /// Selects the single highest-energy branch passing Context Region & Void checks.
    SelectBest,
    /// Boltzmann-weights all valid branches by manifold energy into a consensus `GelePacket`
    /// and unwinds from the aggregated Downthink plan.
    AggregateConsensus,
}

/// Stopping policy for the adaptive multi-loop parallel inference harness.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum AdaptiveLoopPolicy {
    /// Stop as soon as any branch passes all verification checks.
    FirstValid,
    /// Once a valid branch is found, keep honing while best energy improves beyond `energy_tolerance`.
    HoneUntilConverged,
    /// Always run all `max_loops` iterations.
    Fixed,
}

/// Geometric reasoning-effort preset controlling Grace's silent Upthink depth,
/// recurrent layer passes, parallel branch count, adaptive loop budget, and
/// latent exploration variance.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ThinkingEffort {
    Minimal,
    Low,
    Medium,
    High,
    XHigh,
}

impl ThinkingEffort {
    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "minimal" | "none" | "off" | "0" => Self::Minimal,
            "low" | "fast" | "1" => Self::Low,
            "medium" | "med" | "balanced" | "2" => Self::Medium,
            "high" | "deep" | "3" => Self::High,
            "xhigh" | "extra_high" | "extra-high" | "max" | "4" => Self::XHigh,
            _ => Self::Medium,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Minimal => "minimal",
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::XHigh => "xhigh",
        }
    }

    /// Returns `(upthink_steps, inference_loops, branch_count, max_loops, loop_policy, branch_mode, upthink_temp_var)`.
    pub fn preset_params(
        &self,
    ) -> (
        Option<u32>,
        u32,
        usize,
        u32,
        AdaptiveLoopPolicy,
        BranchCombineMode,
        f32,
    ) {
        match self {
            Self::Minimal => (
                Some(0),
                1,
                1,
                1,
                AdaptiveLoopPolicy::FirstValid,
                BranchCombineMode::SelectBest,
                0.0,
            ),
            Self::Low => (
                Some(2),
                1,
                1,
                1,
                AdaptiveLoopPolicy::FirstValid,
                BranchCombineMode::SelectBest,
                0.04,
            ),
            Self::Medium => (
                Some(4),
                1,
                2,
                2,
                AdaptiveLoopPolicy::HoneUntilConverged,
                BranchCombineMode::SelectBest,
                0.08,
            ),
            Self::High => (
                Some(6),
                2,
                4,
                4,
                AdaptiveLoopPolicy::HoneUntilConverged,
                BranchCombineMode::AggregateConsensus,
                0.12,
            ),
            Self::XHigh => (
                Some(8),
                3,
                6,
                6,
                AdaptiveLoopPolicy::HoneUntilConverged,
                BranchCombineMode::AggregateConsensus,
                0.16,
            ),
        }
    }
}

/// Five geometric traversal & reasoning topologies modeled on classical "patterns of thought".
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ThoughtPattern {
    /// Step-by-step directed chain (`— — — — —`); best for methodical deduction & code.
    Linear,
    /// Stacked multi-Portolan evidence consensus (`|||||`); reliable & conservative.
    Parallel,
    /// Radial fan-out with high latent variance + optional synaptic misfire.
    Divergent,
    /// Closed silent internal Upthink orbit converging to a fixed point before speaking.
    Cyclical,
    /// Contrastive/JEPA leap across 4D Portolan space followed by a short verification bridge.
    Intuitive,
}

impl ThoughtPattern {
    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "linear" | "chain" => Self::Linear,
            "parallel" | "consensus" => Self::Parallel,
            "divergent" | "creative" | "fanout" => Self::Divergent,
            "cyclical" | "schizoid" | "orbit" => Self::Cyclical,
            "intuitive" | "leap" => Self::Intuitive,
            _ => Self::Linear,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Linear => "linear",
            Self::Parallel => "parallel",
            Self::Divergent => "divergent",
            Self::Cyclical => "cyclical",
            Self::Intuitive => "intuitive",
        }
    }

    /// Escalates to the next geometric thought pattern when verification fails.
    pub fn escalate(self) -> Self {
        match self {
            Self::Linear => Self::Parallel,
            Self::Parallel => Self::Divergent,
            Self::Divergent => Self::Intuitive,
            Self::Cyclical => Self::Parallel,
            Self::Intuitive => Self::Intuitive,
        }
    }
}

/// Memory-bounded Upthink SSM Bank bracket starting at `4x4` (16 banks — 4D `Cl(4,0)` base)
/// and growing by powers of 2 (`8x8`, `16x16`, `32x32`, `64x64`, `128x128`, `256x256`, ...)
/// strictly up to the host platform's memory budget.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct UpthinkBracket {
    pub side: usize,
}

impl UpthinkBracket {
    pub const GRID_4X4: Self = Self { side: 4 };
    pub const GRID_8X8: Self = Self { side: 8 };
    pub const GRID_16X16: Self = Self { side: 16 };
    pub const GRID_32X32: Self = Self { side: 32 };
    pub const GRID_64X64: Self = Self { side: 64 };
    pub const GRID_128X128: Self = Self { side: 128 };
    pub const GRID_256X256: Self = Self { side: 256 };

    #[inline]
    pub fn from_side(side: usize) -> Self {
        Self { side: side.max(4) }
    }

    #[inline]
    pub fn num_banks(self) -> usize {
        self.side.saturating_mul(self.side)
    }

    /// Doubles grid side length (`4x4 -> 8x8 -> ... -> 256x256 -> 512x512 -> ...`)
    /// without checking a memory budget. Prefer `grow_next_within_budget` at runtime.
    #[inline]
    pub fn grow_next(self) -> Self {
        Self {
            side: self.side.saturating_mul(2).max(4),
        }
    }

    /// Computes the largest power-of-2 grid side `>= 4` whose factored routing tables
    /// (`2 * side * d_ssm * 4` bytes) plus bank state (`side * side * 4` bytes) fit inside `budget_bytes`.
    pub fn max_side_for_memory_budget(budget_bytes: usize, d_ssm: usize) -> usize {
        let mut side = 4usize;
        loop {
            let next = side.saturating_mul(2);
            let routing_bytes = 2usize
                .saturating_mul(next)
                .saturating_mul(d_ssm)
                .saturating_mul(4);
            let state_bytes = next.saturating_mul(next).saturating_mul(4);
            if routing_bytes.saturating_add(state_bytes) <= budget_bytes {
                side = next;
                if side >= 4096 {
                    break;
                }
            } else {
                break;
            }
        }
        side
    }

    /// Doubles grid side length only if the resulting bracket fits inside `budget_bytes`.
    #[inline]
    pub fn grow_next_within_budget(self, budget_bytes: usize, d_ssm: usize) -> Self {
        let cap = Self::max_side_for_memory_budget(budget_bytes, d_ssm);
        let next = self.side.saturating_mul(2).max(4);
        Self {
            side: next.min(cap).max(self.side),
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        let lower = s.trim().to_ascii_lowercase();
        if let Some((a, _)) = lower.split_once('x') {
            if let Ok(n) = a.trim().parse::<usize>() {
                return Self::from_side(n);
            }
        }
        if let Ok(banks) = lower.parse::<usize>() {
            let root = (banks as f64).sqrt().round() as usize;
            return Self::from_side(root);
        }
        Self::GRID_16X16
    }

    pub fn label(self) -> String {
        format!("{}x{}", self.side, self.side)
    }
}

/// Per-expert / per-pass density dial for the Upthink SSM Bank.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum UpthinkDensity {
    /// Top-K active-dimension pruning (drops inactive banks via factored Row x Col routing).
    Sparse,
    /// Full accumulation across active bracket banks.
    Dense,
    /// Hourglass expansion up to 4096 channels with recurrent `ssm_bank` state update, then narrow back to `d_ssm`.
    Hyperdense,
}

impl UpthinkDensity {
    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "sparse" => Self::Sparse,
            "dense" => Self::Dense,
            "hyperdense" | "hourglass" => Self::Hyperdense,
            _ => Self::Sparse,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sparse => "sparse",
            Self::Dense => "dense",
            Self::Hyperdense => "hyperdense",
        }
    }
}

/// Executes one Upthink SSM Bank step using **`O(2 * side)` factored Row x Col Product-Key routing**
/// so `4x4` through `256x256` (`65,536` banks) and `512x512` (`262,144` banks) run without `O(N^2)` blowup.
/// Returns `(output_vec, active_dims, total_virtual_dims)` and updates `ssm_bank` in place.
pub fn upthink_ssm_bank_step(
    u: &[f32],
    ssm_bank: &mut [f32],
    bracket: UpthinkBracket,
    density: UpthinkDensity,
    active_banks: usize,
    seed: u64,
) -> (Vec<f32>, usize, usize) {
    let d = u.len();
    if d == 0 {
        return (Vec::new(), 0, 0);
    }
    let side = bracket.side.max(4);
    let num_banks = bracket.num_banks();
    let total_virtual_dims = num_banks.saturating_mul(d);

    if density == UpthinkDensity::Hyperdense {
        // Strictly bracket-proportional (bounded only by allocated `ssm_bank` / platform memory budget)
        let bank_len = bracket.num_banks().min(ssm_bank.len()).max(1);
        let mut h = seed ^ (side as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut out = vec![0.0_f32; d];
        let inv = 1.0 / (bank_len as f32).sqrt();
        for b in 0..bank_len {
            h = h
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407 + b as u64);
            let idx = (h as usize) % d;
            let sign = if (h & 1) == 0 { 1.0_f32 } else { -1.0_f32 };
            let x = sign * u[idx];
            let s = 0.85 * ssm_bank[b] + 0.15 * x.tanh();
            ssm_bank[b] = s;
            out[idx] += sign * s * inv;
        }
        let n = out.iter().map(|&v| v * v).sum::<f32>().sqrt();
        if n > 1e-6 {
            for v in &mut out {
                *v /= n;
            }
        }
        return (out, bank_len, total_virtual_dims);
    }

    // Factored O(2 * side) row/col scoring
    let mut row_scores: Vec<(usize, f32)> = Vec::with_capacity(side);
    let mut col_scores: Vec<(usize, f32)> = Vec::with_capacity(side);
    for r in 0..side {
        let mut h = seed ^ ((r as u64).wrapping_mul(0xBF58_476D_1CE4_E5B9));
        let mut acc = 0.0_f32;
        for (i, &val) in u.iter().enumerate() {
            h = h
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1 + i as u64);
            acc += if (h & 1) == 0 { val } else { -val };
        }
        row_scores.push((r, acc.abs()));
    }
    for c in 0..side {
        let mut h = seed ^ ((c as u64).wrapping_mul(0x94D0_49BB_1331_11EB));
        let mut acc = 0.0_f32;
        for (i, &val) in u.iter().enumerate() {
            h = h
                .wrapping_mul(6364136223846793005)
                .wrapping_add(7 + i as u64);
            acc += if (h & 1) == 0 { val } else { -val };
        }
        col_scores.push((c, acc.abs()));
    }
    row_scores.sort_by(|a, b| b.1.total_cmp(&a.1));
    col_scores.sort_by(|a, b| b.1.total_cmp(&a.1));

    let keep = match density {
        UpthinkDensity::Sparse => active_banks.clamp(1, num_banks).min(64),
        UpthinkDensity::Dense => num_banks.min(256),
        UpthinkDensity::Hyperdense => unreachable!(),
    };
    let k_axis = ((keep as f64).sqrt().ceil() as usize).clamp(1, side);
    let top_rows = &row_scores[..k_axis];
    let top_cols = &col_scores[..k_axis];

    let mut out = vec![0.0_f32; d];
    let mut used = 0usize;
    let inv = 1.0 / (keep as f32).sqrt();
    'outer: for &(r, rs) in top_rows {
        for &(c, cs) in top_cols {
            if used >= keep {
                break 'outer;
            }
            let bank_id = r * side + c;
            let weight = (rs + cs) * 0.5;
            let slot_idx = bank_id % ssm_bank.len().max(1);
            if !ssm_bank.is_empty() {
                ssm_bank[slot_idx] = 0.8 * ssm_bank[slot_idx] + 0.2 * weight.tanh();
            }
            let mut h = seed ^ (bank_id as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15);
            for i in 0..d {
                h = h
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1442695040888963407 + i as u64);
                let sign = if (h & 1) == 0 { 1.0_f32 } else { -1.0_f32 };
                out[i] += sign * u[i] * inv;
            }
            used += 1;
        }
    }
    let n = out.iter().map(|&v| v * v).sum::<f32>().sqrt();
    if n > 1e-6 {
        for v in &mut out {
            *v /= n;
        }
    }
    (out, used * d, total_virtual_dims)
}

/// Lifecycle state of a Micro-Expert inside `NeverDeleteExpertPool` (experts are NEVER deleted).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ExpertPoolState {
    Active,
    Dormant,
    Archived,
}

/// Evolutionary genome metadata for a single `T13EXP01` Micro-Expert.
#[derive(Clone, Debug)]
pub struct MicroExpertGenome {
    pub expert_id: usize,
    pub state: ExpertPoolState,
    pub bracket: UpthinkBracket,
    pub density: UpthinkDensity,
    pub bottleneck_dim: usize,
    pub fitness_score: f32,
    pub activations: u64,
    pub parents: Vec<usize>,
    pub routing_key: Vec<f32>,
}

impl MicroExpertGenome {
    /// Metabolic energy cost of keeping this expert active in VRAM/RAM, scaled by
    /// density (`Sparse=1.0x`, `Dense=1.75x`, `Hyperdense=3.0x`), bottleneck width, and bracket.
    pub fn metabolic_cost(&self) -> f32 {
        let dens_mult = match self.density {
            UpthinkDensity::Sparse => 1.0_f32,
            UpthinkDensity::Dense => 1.75_f32,
            UpthinkDensity::Hyperdense => 3.0_f32,
        };
        let dim_mult = (self.bottleneck_dim.max(16) as f32) / 32.0;
        let br_mult = (self.bracket.side.max(4) as f32).log2().max(2.0);
        dens_mult * dim_mult * br_mult
    }
}

/// Archive-never-delete evolutionary Micro-Expert pool supporting survival-of-the-fittest
/// tournament crossover merges, metabolic energy-pool scaling, and instant recall/reactivation.
#[derive(Clone, Debug)]
pub struct NeverDeleteExpertPool {
    pub experts: Vec<MicroExpertGenome>,
    pub max_active: usize,
    pub energy_budget: f32,
}

impl NeverDeleteExpertPool {
    pub fn new(max_active: usize) -> Self {
        let m = max_active.max(2);
        Self {
            experts: Vec::new(),
            max_active: m,
            energy_budget: (m as f32) * 16.0,
        }
    }

    /// Scales the active expert energy pool directly from host VRAM + pinned system RAM
    /// (e.g., 8 GB RTX 4060 -> ~16 active experts; 8xH100 655,360 MiB -> thousands of active experts).
    pub fn from_hardware_budget(vram_mib: u64, system_ram_mib: u64) -> Self {
        let effective_mib = (vram_mib as f32) + 0.25 * (system_ram_mib as f32);
        let energy_budget = (effective_mib / 32.0).max(32.0);
        let max_active = (energy_budget / 16.0).floor() as usize;
        Self {
            experts: Vec::new(),
            max_active: max_active.max(4),
            energy_budget,
        }
    }

    pub fn active_energy_used(&self) -> f32 {
        self.experts
            .iter()
            .filter(|e| e.state == ExpertPoolState::Active)
            .map(MicroExpertGenome::metabolic_cost)
            .sum()
    }

    pub fn remaining_energy(&self) -> f32 {
        (self.energy_budget - self.active_energy_used()).max(0.0)
    }

    /// While `active_energy_used() > energy_budget`, puts the active expert with the lowest
    /// `niche_adjusted_fitness / metabolic_cost` to sleep (`Dormant`, NEVER deleted).
    pub fn rebalance_energy_pool(&mut self, niche_threshold: f32, divergence_beta: f32) -> usize {
        let mut slept = 0usize;
        while self.active_energy_used() > self.energy_budget {
            let active_idxs: Vec<usize> = self
                .experts
                .iter()
                .enumerate()
                .filter(|(_, e)| e.state == ExpertPoolState::Active)
                .map(|(i, _)| i)
                .collect();
            if active_idxs.len() <= 1 {
                break;
            }
            let mut worst_idx = active_idxs[0];
            let mut worst_eff = f32::INFINITY;
            for &idx in &active_idxs {
                let eid = self.experts[idx].expert_id;
                let adj = self.niche_adjusted_fitness(eid, niche_threshold, divergence_beta);
                let eff = adj / self.experts[idx].metabolic_cost().max(1e-4);
                if eff < worst_eff {
                    worst_eff = eff;
                    worst_idx = idx;
                }
            }
            self.experts[worst_idx].state = ExpertPoolState::Dormant;
            slept += 1;
        }
        slept
    }

    pub fn register_expert(&mut self, genome: MicroExpertGenome) {
        self.experts.push(genome);
    }

    pub fn active_count(&self) -> usize {
        self.experts
            .iter()
            .filter(|e| e.state == ExpertPoolState::Active)
            .count()
    }

    pub fn archived_count(&self) -> usize {
        self.experts
            .iter()
            .filter(|e| e.state == ExpertPoolState::Archived)
            .count()
    }

    /// Moves an expert to `Archived` (NEVER deletes it).
    pub fn archive_expert(&mut self, expert_id: usize) -> bool {
        if let Some(e) = self.experts.iter_mut().find(|x| x.expert_id == expert_id) {
            e.state = ExpertPoolState::Archived;
            return true;
        }
        false
    }

    /// Returns any `Dormant` or `Archived` expert directly back to `Active`.
    pub fn reactivate_expert(&mut self, expert_id: usize) -> bool {
        if let Some(e) = self.experts.iter_mut().find(|x| x.expert_id == expert_id) {
            e.state = ExpertPoolState::Active;
            return true;
        }
        false
    }

    /// Recalls the dormant/archived expert whose `routing_key` best matches `query`.
    pub fn recall_best_dormant(&mut self, query: &[f32]) -> Option<usize> {
        let mut best_id: Option<usize> = None;
        let mut best_sim = f32::NEG_INFINITY;
        for e in &self.experts {
            if e.state == ExpertPoolState::Active {
                continue;
            }
            let sim = t13_grace_memory::cosine_similarity_f32(&e.routing_key, query);
            if sim > best_sim {
                best_sim = sim;
                best_id = Some(e.expert_id);
            }
        }
        if let Some(id) = best_id {
            let _ = self.reactivate_expert(id);
        }
        best_id
    }

    /// Ecological fitness sharing: penalizes crowded experts whose routing keys overlap
    /// with other active experts (`crowding = sum max(0, cos(k_i, k_j) - niche_threshold)`),
    /// protecting unique niche specialists over redundant clones.
    pub fn niche_adjusted_fitness(
        &self,
        expert_id: usize,
        niche_threshold: f32,
        divergence_beta: f32,
    ) -> f32 {
        let Some(target) = self.experts.iter().find(|e| e.expert_id == expert_id) else {
            return 0.0;
        };
        let mut crowding = 0.0_f32;
        for other in &self.experts {
            if other.state != ExpertPoolState::Active || other.expert_id == expert_id {
                continue;
            }
            let cos =
                t13_grace_memory::cosine_similarity_f32(&target.routing_key, &other.routing_key);
            if cos > niche_threshold {
                crowding += cos - niche_threshold;
            }
        }
        target.fitness_score / (1.0 + divergence_beta.max(0.0) * crowding)
    }

    /// Spawns a new specialist with a routing key Gram-Schmidt orthogonalized against all
    /// currently active experts and picks an under-represented `(bracket, density)` dial
    /// within `budget_bytes`.
    pub fn spawn_divergent_specialist(
        &mut self,
        new_id: usize,
        seed: u64,
        budget_bytes: usize,
        d_ssm: usize,
    ) -> MicroExpertGenome {
        let key_len = self
            .experts
            .first()
            .map(|e| e.routing_key.len())
            .filter(|&n| n > 0)
            .unwrap_or(d_ssm.max(3));
        let mut rng = Xoshiro256StarStar::seed(seed);
        let mut k: Vec<f32> = (0..key_len)
            .map(|_| (((rng.next_u64() >> 40) as f32) / ((1u32 << 24) as f32)) * 2.0 - 1.0)
            .collect();
        // Gram-Schmidt orthogonalization against active routing keys
        for e in &self.experts {
            if e.state != ExpertPoolState::Active || e.routing_key.len() != key_len {
                continue;
            }
            let en = e.routing_key.iter().map(|&v| v * v).sum::<f32>().sqrt();
            if en < 1e-6 {
                continue;
            }
            let dot: f32 = k
                .iter()
                .zip(e.routing_key.iter())
                .map(|(&a, &b)| a * b)
                .sum();
            let proj = dot / (en * en);
            for i in 0..key_len {
                k[i] -= proj * e.routing_key[i];
            }
        }
        let kn = k.iter().map(|&v| v * v).sum::<f32>().sqrt();
        if kn > 1e-6 {
            for v in &mut k {
                *v /= kn;
            }
        }
        let max_side = UpthinkBracket::max_side_for_memory_budget(budget_bytes, d_ssm);
        let density_counts = [
            self.experts
                .iter()
                .filter(|e| e.density == UpthinkDensity::Sparse)
                .count(),
            self.experts
                .iter()
                .filter(|e| e.density == UpthinkDensity::Dense)
                .count(),
            self.experts
                .iter()
                .filter(|e| e.density == UpthinkDensity::Hyperdense)
                .count(),
        ];
        let density =
            if density_counts[0] <= density_counts[1] && density_counts[0] <= density_counts[2] {
                UpthinkDensity::Sparse
            } else if density_counts[1] <= density_counts[2] {
                UpthinkDensity::Dense
            } else {
                UpthinkDensity::Hyperdense
            };
        let genome = MicroExpertGenome {
            expert_id: new_id,
            state: ExpertPoolState::Active,
            bracket: UpthinkBracket::from_side(max_side.min(64)),
            density,
            bottleneck_dim: 64,
            fitness_score: 0.5,
            activations: 0,
            parents: Vec::new(),
            routing_key: k,
        };
        self.experts.push(genome.clone());
        genome
    }

    /// Survival-of-the-fittest tournament: merges the top-2 `Active` experts into a new
    /// offspring `MicroExpertGenome` (keeping parents & archiving the lowest **niche-adjusted**
    /// expert only if over `max_active`, protecting unique specialists in empty niches).
    pub fn tournament_select_and_merge(
        &mut self,
        new_child_id: usize,
    ) -> Option<MicroExpertGenome> {
        let mut active_idxs: Vec<usize> = self
            .experts
            .iter()
            .enumerate()
            .filter(|(_, e)| e.state == ExpertPoolState::Active)
            .map(|(i, _)| i)
            .collect();
        if active_idxs.len() < 2 {
            return None;
        }
        active_idxs.sort_by(|&a, &b| {
            self.experts[b]
                .fitness_score
                .total_cmp(&self.experts[a].fitness_score)
        });
        let p1 = &self.experts[active_idxs[0]];
        let p2 = &self.experts[active_idxs[1]];
        let key_len = p1.routing_key.len().max(p2.routing_key.len());
        let mut child_key = vec![0.0_f32; key_len];
        for i in 0..key_len {
            let v1 = p1.routing_key.get(i).copied().unwrap_or(0.0);
            let v2 = p2.routing_key.get(i).copied().unwrap_or(0.0);
            child_key[i] = 0.5 * (v1 + v2);
        }
        let child = MicroExpertGenome {
            expert_id: new_child_id,
            state: ExpertPoolState::Active,
            bracket: p1.bracket,
            density: p1.density,
            bottleneck_dim: ((p1.bottleneck_dim + p2.bottleneck_dim) / 2).max(16),
            fitness_score: 0.5 * (p1.fitness_score + p2.fitness_score),
            activations: 0,
            parents: vec![p1.expert_id, p2.expert_id],
            routing_key: child_key,
        };
        if self.active_count() >= self.max_active {
            // Archive the active expert with the LOWEST niche-adjusted fitness
            let mut weakest_idx = active_idxs[0];
            let mut weakest_score = f32::INFINITY;
            for &idx in &active_idxs {
                let eid = self.experts[idx].expert_id;
                let adj = self.niche_adjusted_fitness(eid, 0.5, 2.0);
                if adj < weakest_score {
                    weakest_score = adj;
                    weakest_idx = idx;
                }
            }
            self.experts[weakest_idx].state = ExpertPoolState::Archived;
        }
        self.experts.push(child.clone());
        Some(child)
    }

    /// Selective Converge-and-Speciate: ONLY merges two `Active` experts if their routing-key
    /// cosine similarity reaches `merge_cosine_threshold` (never blindly merges distinct
    /// specialists!). Archives both parents (never deleted, freeing 1 active slot), then
    /// immediately spawns a new orthogonal divergent specialist into the freed slot.
    pub fn converge_and_speciate(
        &mut self,
        merged_id: usize,
        divergent_id: usize,
        merge_cosine_threshold: f32,
        seed: u64,
        budget_bytes: usize,
        d_ssm: usize,
    ) -> Option<(MicroExpertGenome, MicroExpertGenome)> {
        let active_idxs: Vec<usize> = self
            .experts
            .iter()
            .enumerate()
            .filter(|(_, e)| e.state == ExpertPoolState::Active)
            .map(|(i, _)| i)
            .collect();
        if active_idxs.len() < 2 {
            return None;
        }
        let mut best_pair: Option<(usize, usize, f32)> = None;
        for ii in 0..active_idxs.len() {
            for jj in (ii + 1)..active_idxs.len() {
                let ia = active_idxs[ii];
                let ib = active_idxs[jj];
                let cos = t13_grace_memory::cosine_similarity_f32(
                    &self.experts[ia].routing_key,
                    &self.experts[ib].routing_key,
                );
                if best_pair.map(|p| cos > p.2).unwrap_or(true) {
                    best_pair = Some((ia, ib, cos));
                }
            }
        }
        let (ia, ib, best_cos) = best_pair?;
        if best_cos < merge_cosine_threshold {
            return None;
        }
        let p1 = self.experts[ia].clone();
        let p2 = self.experts[ib].clone();
        let key_len = p1.routing_key.len().max(p2.routing_key.len());
        let mut merged_key = vec![0.0_f32; key_len];
        for i in 0..key_len {
            let v1 = p1.routing_key.get(i).copied().unwrap_or(0.0);
            let v2 = p2.routing_key.get(i).copied().unwrap_or(0.0);
            merged_key[i] = 0.5 * (v1 + v2);
        }
        let merged = MicroExpertGenome {
            expert_id: merged_id,
            state: ExpertPoolState::Active,
            bracket: p1.bracket,
            density: p1.density,
            bottleneck_dim: ((p1.bottleneck_dim + p2.bottleneck_dim) / 2).max(16),
            fitness_score: 0.5 * (p1.fitness_score + p2.fitness_score),
            activations: 0,
            parents: vec![p1.expert_id, p2.expert_id],
            routing_key: merged_key,
        };
        // Archive both converging parents (NEVER deleted), freeing 1 active slot
        self.experts[ia].state = ExpertPoolState::Archived;
        self.experts[ib].state = ExpertPoolState::Archived;
        self.experts.push(merged.clone());
        // Immediately reinvest the freed slot into a divergent specialist
        let divergent = self.spawn_divergent_specialist(divergent_id, seed, budget_bytes, d_ssm);
        Some((merged, divergent))
    }
}

/// Sparse `2^8` (`256x`) Hyperdimensional Upthink projection via factored `16 x 16 = 256`
/// orthogonal subspace banks with Top-K active-dimension pruning (drops inactive banks).
/// Returns `(projected_vec, active_dims, total_virtual_dims)`.
pub fn sparse_hd_upthink_expand(
    u: &[f32],
    active_banks: usize,
    seed: u64,
) -> (Vec<f32>, usize, usize) {
    let d = u.len();
    if d == 0 {
        return (Vec::new(), 0, 0);
    }
    const NUM_BANKS: usize = 256; // 16 x 16 = 2^8
    let total_virtual_dims = NUM_BANKS * d;
    let keep = active_banks.clamp(1, NUM_BANKS);
    let mut bank_scores: Vec<(usize, f32)> = Vec::with_capacity(NUM_BANKS);
    for b in 0..NUM_BANKS {
        let mut h = seed ^ ((b as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let mut acc = 0.0_f32;
        for (i, &val) in u.iter().enumerate() {
            h = h
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407 + i as u64);
            let sign = if (h & 1) == 0 { 1.0_f32 } else { -1.0_f32 };
            acc += sign * val;
        }
        bank_scores.push((b, acc.abs()));
    }
    bank_scores.sort_by(|a, b| b.1.total_cmp(&a.1));
    bank_scores.truncate(keep);

    let mut out = vec![0.0_f32; d];
    let inv = 1.0 / (keep as f32).sqrt();
    for &(b, _) in &bank_scores {
        let mut h = seed ^ ((b as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
        for i in 0..d {
            h = h
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407 + i as u64);
            let sign = if (h & 1) == 0 { 1.0_f32 } else { -1.0_f32 };
            out[i] += sign * u[i] * inv;
        }
    }
    let norm = out.iter().map(|&v| v * v).sum::<f32>().sqrt();
    if norm > 1e-6 {
        for v in &mut out {
            *v /= norm;
        }
    }
    (out, keep * d, total_virtual_dims)
}

/// Configuration for `GraceInferenceEngine::run_adaptive_parallel_pipeline`.
#[derive(Clone, Debug)]
pub struct AdaptiveLoopConfig {
    pub branch_count: usize,
    pub branch_mode: BranchCombineMode,
    pub max_loops: u32,
    pub loop_policy: AdaptiveLoopPolicy,
    pub energy_tolerance: f32,
    pub min_context_cos: f32,
    pub diegetic_check: bool,
    pub base_seed: u64,
    pub upthink_steps_override: Option<u32>,
    pub upthink_temp_var: f32,
    pub auto_escalate: bool,
    pub thought_pattern: ThoughtPattern,
    pub misfire_prob: f32,
    pub markov_cap: f32,
}

impl Default for AdaptiveLoopConfig {
    fn default() -> Self {
        Self {
            branch_count: 1,
            branch_mode: BranchCombineMode::SelectBest,
            max_loops: 1,
            loop_policy: AdaptiveLoopPolicy::HoneUntilConverged,
            energy_tolerance: 0.015,
            min_context_cos: 0.05,
            diegetic_check: true,
            base_seed: 1337,
            upthink_steps_override: None,
            upthink_temp_var: 0.08,
            auto_escalate: true,
            thought_pattern: ThoughtPattern::Linear,
            misfire_prob: 0.0,
            markov_cap: 0.50,
        }
    }
}

/// Output of `run_adaptive_parallel_pipeline`, including verification and loop telemetry.
#[derive(Clone, Debug)]
pub struct ParallelPipelineOutcome {
    pub result: UnwindPipelineResult,
    pub best_branch_index: usize,
    pub branches: Vec<ParallelBranchSummary>,
    pub loops_executed: u32,
    pub verified: bool,
    pub stop_reason: String,
    pub rejection_reasons: Vec<String>,
    pub energy_history: Vec<f32>,
    pub aggregated_gele_hex: Option<String>,
    pub escalated: bool,
    pub final_temperature: f32,
    pub final_upthink_steps: u32,
    pub final_inference_loops: u32,
    pub final_upthink_temp_var: f32,
    pub novel_plateau_discovered: bool,
    pub final_thought_pattern: ThoughtPattern,
    pub synaptic_misfire: bool,
}

/// Summary of one parallel Upthink branch evaluated during multi-threaded inference.
#[derive(Clone, Debug)]
pub struct ParallelBranchSummary {
    pub branch_index: usize,
    pub temp_variance: f32,
    pub gele_hex: String,
    pub manifold_energy: f32,
    pub context_cosine: f32,
    pub in_context_region: bool,
    pub hit_void_splat: bool,
    pub novel_plateau: bool,
    pub weight: f32,
}

/// Portolan woken during prompt ingestion (`"input"`) or live generation (`"output"`).
#[derive(Clone, Debug, PartialEq)]
pub struct WokenPortolan {
    pub portolan_id: u64,
    pub name: String,
    pub distance: f32,
    pub hit_step: usize,
    pub role: &'static str,
}

/// Stage 1 output: prompt ingested into a canonical 256-byte `GelePacket` + prefilled state
/// + Upthink plan & InfoNCE Contrastive Context-Region anchor.
#[derive(Clone, Debug)]
pub struct IngestedPromptGele {
    pub prompt_tokens: Vec<u32>,
    pub input_pos_4d: [f64; 4],
    pub prompt_latent_sig: Vec<f32>,
    pub upthink_plan: Vec<f32>,
    pub contrastive_plan_sig: Vec<f32>,
    pub downthink_bias: Vec<f32>,
    pub packet: t13_grace_core::GelePacket,
    pub prefilled_state: crate::engram_cache::CachedSsmState,
}

/// Stage 2 output: Portolan context frame woken from the ingested `GelePacket`.
#[derive(Clone, Debug)]
pub struct PortolanContextFrame {
    pub woken_input_portolans: Vec<WokenPortolan>,
    pub context_coords_4d: [f64; 4],
    pub context_radius_4d: f32,
    pub context_steering_vec: Vec<f32>,
    pub contrastive_target_sig: Vec<f32>,
    pub void_penalty: f32,
    pub region_miss: bool,
    pub edge_scope_rejections: usize,
    pub polarity_conflict_mass: f32,
}

/// Stage 3 output: generated text + live-woken output Portolans + Context Region evaluation.
#[derive(Clone, Debug)]
pub struct UnwindPipelineResult {
    pub text: String,
    pub generation: GenerationResult,
    pub gen_latent_sig: Vec<f32>,
    pub final_pos_4d: [f64; 4],
    pub woken_output_portolans: Vec<WokenPortolan>,
    pub context_eval: t13_grace_memory::ContextRegionEval,
    pub mean_token_prob: f32,
    pub repeat_ratio: f32,
    pub hit_void_splat: bool,
    pub novel_plateau: bool,
    pub stopped_by_eos: bool,
    pub upthink_steps: u32,
    pub contrastive_space: bool,
}

/// Diffusion-inspired composite energy score for ranking multi-pass refinements.
/// Higher is better: rewards Context Region alignment & confidence while penalizing
/// Void repulsion and repetition loops.
pub fn composite_manifold_energy(res: &UnwindPipelineResult) -> f32 {
    let void_hit_pen = if res.hit_void_splat { 1.25 } else { 0.0 };
    res.context_eval.max_cosine
        - 0.5 * res.generation.max_void_penalty
        - void_hit_pen
        - 0.35 * res.repeat_ratio
        + 0.15 * res.mean_token_prob
}

pub struct GraceInferenceEngine {
    pub checkpoint: std::sync::Arc<GraceCheckpoint>,
    pub ssm_state: Vec<f32>,
    /// V4 per-layer Cross-Portolan Attention SSM state bank (`[L * P * slot_dim]`).
    pub portolan_states: Vec<f32>,
    /// V5 causal depthwise Conv1D(k=4) ring buffer (`[L * d_ssm * 4]`).
    pub conv_buf: Vec<f32>,
    /// V5 per-layer ring cursor in `0..4` (avoids shifting `d_ssm * 4` floats every token).
    pub conv_pos: Vec<usize>,
    /// V5 Global Meta-SSM coordinator state per layer (`[L * slot_dim]`).
    pub meta_states: Vec<f32>,
    /// V6 medium-episodic temporal coordinator state per layer (`[L * slot_dim]`).
    pub meta_states_med: Vec<f32>,
    /// V7 Hybrid SWA-GQA K ring buffer (`[L * swa_window * kv_dim]`).
    pub swa_k_buf: Vec<f32>,
    /// V7 Hybrid SWA-GQA V ring buffer (`[L * swa_window * kv_dim]`).
    pub swa_v_buf: Vec<f32>,
    /// V7 per-layer SWA ring write cursor.
    pub swa_pos: Vec<usize>,
    /// V7 per-layer active SWA token count (`0..=swa_window`).
    pub swa_len: Vec<usize>,
    /// V7 live activation counts per Micro-Expert (`[num_experts]`).
    pub expert_activations: Vec<u64>,
    /// Grace v0.8 `E x E` co-firing matrix tracking pairs of experts activated together
    /// to detect redundant pairs eligible for fusion into a single replacement `T13EXP01`.
    pub expert_cofire_matrix: Vec<u64>,
    /// V7 recurrent looped-inference depth (`1` = standard single pass).
    pub runtime_inference_loops: u32,
    /// V7 frozen Dedicated Output-to-Input Cross-Attention K memory (`[L * mem_len * kv_dim]`).
    pub xattn_mem_k: Vec<f32>,
    /// V7 frozen Dedicated Output-to-Input Cross-Attention V memory (`[L * mem_len * kv_dim]`).
    pub xattn_mem_v: Vec<f32>,
    /// V7 frozen Cross-Attention memory length (prompt tokens + Upthink plan slots).
    pub xattn_mem_len: usize,
    /// Precomputed static `Cl(4,0)` layer rotors (`[L * C]`) — eliminates `L * C` `exp_map` calls/tok.
    cached_layer_rotors: Vec<Rotor4D>,
    /// Precomputed `logit(clamp(cp_ssm_a, 0.01, 0.99))` — eliminates `L * P * sd` `ln()` calls/tok.
    cached_cp_ssm_logit_a: Vec<f32>,
    /// Precomputed `sigmoid(meta_ssm_a)` and `sigmoid(meta_ssm_a_med)`.
    cached_meta_ag: Vec<f32>,
    cached_meta_ag_med: Vec<f32>,
    pub last_latent_y: Vec<f32>,
    pub position: usize,
    pub director: KraitDirector,
    pub nodens: NodensStandingWaveDetector,
    pub kan_stripe: KanSplineStripe,
    pub rng: Xoshiro256StarStar,
}

impl GraceInferenceEngine {
    pub fn new(checkpoint: GraceCheckpoint, seed: u64) -> Result<Self, String> {
        checkpoint.validate()?;
        let d = checkpoint.d_ssm as usize;
        let ps_len = (checkpoint.num_layers as usize)
            * (checkpoint.num_portolan_slots as usize)
            * (checkpoint.slot_dim as usize);
        let conv_len = if checkpoint.conv_w.is_empty() {
            0
        } else {
            (checkpoint.num_layers as usize) * d * 4
        };
        let meta_len = if checkpoint.meta_ssm_a.is_empty() {
            0
        } else {
            (checkpoint.num_layers as usize) * (checkpoint.slot_dim as usize)
        };
        let meta_med_len = if checkpoint.meta_ssm_a_med.is_empty() {
            0
        } else {
            (checkpoint.num_layers as usize) * (checkpoint.slot_dim as usize)
        };
        let cached_layer_rotors: Vec<Rotor4D> = checkpoint
            .layer_bivectors
            .iter()
            .map(|&comps| {
                Rotor4D::exp_map(&Bivector4D {
                    components: comps,
                    _pad: [0.0; 2],
                })
            })
            .collect();
        let cached_cp_ssm_logit_a: Vec<f32> = checkpoint
            .cp_ssm_a
            .iter()
            .map(|&a| {
                let ab = a.clamp(0.01, 0.99);
                (ab / (1.0 - ab)).ln()
            })
            .collect();
        let cached_meta_ag: Vec<f32> = checkpoint
            .meta_ssm_a
            .iter()
            .map(|&a| 1.0 / (1.0 + (-a).exp()))
            .collect();
        let cached_meta_ag_med: Vec<f32> = checkpoint
            .meta_ssm_a_med
            .iter()
            .map(|&a| 1.0 / (1.0 + (-a).exp()))
            .collect();
        let conv_pos_len = if checkpoint.conv_w.is_empty() {
            0
        } else {
            checkpoint.num_layers as usize
        };
        let use_v7 = checkpoint.n_heads > 0
            && checkpoint.swa_window > 0
            && !checkpoint.attn_q_proj.is_empty();
        let (swa_k_len, swa_l_len) = if use_v7 {
            let head_dim = (checkpoint.d_ssm as usize) / (checkpoint.n_heads as usize);
            let kv_dim = (checkpoint.n_kv_heads as usize) * head_dim;
            let l = checkpoint.num_layers as usize;
            let w = checkpoint.swa_window as usize;
            (l * w * kv_dim, l)
        } else {
            (0, 0)
        };
        let n_exp = checkpoint.num_experts as usize;
        Ok(Self {
            checkpoint: std::sync::Arc::new(checkpoint),
            ssm_state: vec![0.0_f32; d],
            portolan_states: vec![0.0_f32; ps_len],
            conv_buf: vec![0.0_f32; conv_len],
            conv_pos: vec![0usize; conv_pos_len],
            meta_states: vec![0.0_f32; meta_len],
            meta_states_med: vec![0.0_f32; meta_med_len],
            swa_k_buf: vec![0.0_f32; swa_k_len],
            swa_v_buf: vec![0.0_f32; swa_k_len],
            swa_pos: vec![0usize; swa_l_len],
            swa_len: vec![0usize; swa_l_len],
            expert_activations: vec![0u64; n_exp],
            expert_cofire_matrix: vec![0u64; n_exp * n_exp],
            runtime_inference_loops: 1,
            xattn_mem_k: Vec::new(),
            xattn_mem_v: Vec::new(),
            xattn_mem_len: 0,
            cached_layer_rotors,
            cached_cp_ssm_logit_a,
            cached_meta_ag,
            cached_meta_ag_med,
            last_latent_y: vec![0.0_f32; d],
            position: 0,
            director: KraitDirector::default(),
            nodens: NodensStandingWaveDetector::default(), // default OFF per SPEC_12 §6.2
            kan_stripe: KanSplineStripe::new(-4.0, 4.0, 6, 1.0, 0.0),
            rng: Xoshiro256StarStar::seed(seed),
        })
    }

    pub fn reseed(&mut self, seed: u64) {
        self.rng = Xoshiro256StarStar::seed(seed);
    }

    pub fn reset_state(&mut self) {
        self.ssm_state.fill(0.0);
        self.portolan_states.fill(0.0);
        self.conv_buf.fill(0.0);
        self.conv_pos.fill(0);
        self.meta_states.fill(0.0);
        self.meta_states_med.fill(0.0);
        self.swa_k_buf.fill(0.0);
        self.swa_v_buf.fill(0.0);
        self.swa_pos.fill(0);
        self.swa_len.fill(0);
        self.xattn_mem_k.clear();
        self.xattn_mem_v.clear();
        self.xattn_mem_len = 0;
        self.last_latent_y.fill(0.0);
        self.position = 0;
        self.nodens.reset();
    }

    /// Creates a zero-copy worker engine sharing the `Arc<GraceCheckpoint>` for parallel
    /// multi-threaded Upthink / `GelePacket` branch execution.
    pub fn fork_branch_worker(&self, seed: u64) -> Self {
        Self {
            checkpoint: std::sync::Arc::clone(&self.checkpoint),
            ssm_state: self.ssm_state.clone(),
            portolan_states: self.portolan_states.clone(),
            conv_buf: self.conv_buf.clone(),
            conv_pos: self.conv_pos.clone(),
            meta_states: self.meta_states.clone(),
            meta_states_med: self.meta_states_med.clone(),
            swa_k_buf: self.swa_k_buf.clone(),
            swa_v_buf: self.swa_v_buf.clone(),
            swa_pos: self.swa_pos.clone(),
            swa_len: self.swa_len.clone(),
            expert_activations: vec![0u64; self.expert_activations.len()],
            expert_cofire_matrix: vec![0u64; self.expert_cofire_matrix.len()],
            runtime_inference_loops: self.runtime_inference_loops,
            xattn_mem_k: self.xattn_mem_k.clone(),
            xattn_mem_v: self.xattn_mem_v.clone(),
            xattn_mem_len: self.xattn_mem_len,
            cached_layer_rotors: self.cached_layer_rotors.clone(),
            cached_cp_ssm_logit_a: self.cached_cp_ssm_logit_a.clone(),
            cached_meta_ag: self.cached_meta_ag.clone(),
            cached_meta_ag_med: self.cached_meta_ag_med.clone(),
            last_latent_y: self.last_latent_y.clone(),
            position: self.position,
            director: KraitDirector::default(),
            nodens: NodensStandingWaveDetector::default(),
            kan_stripe: self.kan_stripe.clone(),
            rng: Xoshiro256StarStar::seed(seed),
        }
    }

    /// Returns `true` if this checkpoint contains V7 Upthink + Contrastive heads.
    pub fn has_upthink(&self) -> bool {
        self.checkpoint.upthink_steps > 0
            && self.checkpoint.upthink_dim > 0
            && !self.checkpoint.upthink_gate_w.is_empty()
    }

    /// Pre-projects frozen `[Input Hidden States || Upthink Plan Slots]` into every layer's
    /// Dedicated Output-to-Input Cross-Attention KV memory bank.
    pub fn set_cross_attn_memory(&mut self, mem_vecs: &[Vec<f32>]) {
        if mem_vecs.is_empty()
            || self.checkpoint.xattn_k_proj.is_empty()
            || self.checkpoint.n_heads == 0
        {
            self.xattn_mem_k.clear();
            self.xattn_mem_v.clear();
            self.xattn_mem_len = 0;
            return;
        }
        let d = self.checkpoint.d_ssm as usize;
        let l = self.checkpoint.num_layers as usize;
        let nh = self.checkpoint.n_heads as usize;
        let nkv = self.checkpoint.n_kv_heads as usize;
        let kv_dim = nkv * (d / nh);
        let m = mem_vecs.len();
        self.xattn_mem_k = vec![0.0_f32; l * m * kv_dim];
        self.xattn_mem_v = vec![0.0_f32; l * m * kv_dim];
        self.xattn_mem_len = m;
        for layer in 0..l {
            let kv_base = layer * kv_dim * d;
            for (t, mv) in mem_vecs.iter().enumerate() {
                let out_off = (layer * m + t) * kv_dim;
                for i in 0..kv_dim {
                    let kr = &self.checkpoint.xattn_k_proj[kv_base + i * d..kv_base + (i + 1) * d];
                    let vr = &self.checkpoint.xattn_v_proj[kv_base + i * d..kv_base + (i + 1) * d];
                    let mut dk = 0.0_f32;
                    let mut dv = 0.0_f32;
                    for j in 0..d.min(mv.len()) {
                        dk += kr[j] * mv[j];
                        dv += vr[j] * mv[j];
                    }
                    self.xattn_mem_k[out_off + i] = dk;
                    self.xattn_mem_v[out_off + i] = dv;
                }
            }
        }
    }

    /// Runs `K` silent `2x` higher-dimensional (`2 * d_ssm`) Upthink cycles over `h_last`.
    /// Optional `temp_var > 0.0` injects deterministic perturbation for parallel branches.
    pub fn run_upthink_cycles(
        &self,
        h_last: &[f32],
        steps_override: Option<u32>,
        temp_var: f32,
        seed: u64,
    ) -> (Vec<Vec<f32>>, Vec<f32>, Vec<f32>, Vec<f32>) {
        let d = self.checkpoint.d_ssm as usize;
        if !self.has_upthink() || h_last.len() < d || steps_override == Some(0) {
            let mut unit = h_last.to_vec();
            let n = unit.iter().map(|&v| v * v).sum::<f32>().sqrt();
            if n > 1e-6 {
                for v in &mut unit {
                    *v /= n;
                }
            }
            return (
                vec![h_last.to_vec()],
                h_last.to_vec(),
                unit,
                vec![0.0_f32; d],
            );
        }
        let steps = steps_override
            .unwrap_or(self.checkpoint.upthink_steps)
            .clamp(1, 32) as usize;
        let uh = d * 2;
        let ud = self.checkpoint.upthink_dim as usize;
        let mut u = h_last[..d].to_vec();
        if temp_var > 0.0 {
            let mut rng = Xoshiro256StarStar::seed(seed);
            for slot in &mut u {
                let r = ((rng.next_u64() >> 40) as f32) / ((1u32 << 24) as f32) * 2.0 - 1.0;
                *slot += r * temp_var;
            }
        }
        let mut loop_mon = t13_grace_algebra::GrassmannLoopEscapeMonitor::new(
            d,
            4.min(d),
            0.05,
            seed ^ 0x517C_C1B7_2722_0A95,
        );
        let mut trace = Vec::with_capacity(steps);
        for step_idx in 0..steps {
            let u_prev = u.clone();
            let mut ms = 0.0_f32;
            for &val in &u {
                ms += val * val;
            }
            let inv_rms = 1.0 / (ms / (d as f32) + 1e-6).sqrt();
            let mut un = vec![0.0_f32; d];
            for i in 0..d {
                un[i] = u[i] * inv_rms * self.checkpoint.upthink_ln_gamma[i];
            }
            let mut hid = vec![0.0_f32; uh];
            for k in 0..uh {
                let gr = &self.checkpoint.upthink_gate_w[k * d..(k + 1) * d];
                let ur = &self.checkpoint.upthink_up_w[k * d..(k + 1) * d];
                let mut dg = 0.0_f32;
                let mut du = 0.0_f32;
                for j in 0..d {
                    dg += gr[j] * un[j];
                    du += ur[j] * un[j];
                }
                hid[k] = (dg / (1.0 + (-dg).exp())) * du;
            }
            for i in 0..d {
                let dr = &self.checkpoint.upthink_down_w[i * uh..(i + 1) * uh];
                let mut dot = 0.0_f32;
                for k in 0..uh {
                    dot += dr[k] * hid[k];
                }
                u[i] += dot;
            }
            let u_f64: Vec<f64> = u.iter().map(|&v| v as f64).collect();
            let (stalled, _dp, kick) = loop_mon.push(&u_f64);
            if stalled {
                if let Some(kv) = kick {
                    let kick_scale = 0.15_f32;
                    for i in 0..d {
                        u[i] += kick_scale * (kv[i] as f32);
                    }
                }
            }
            trace.push(u.clone());
            // Early fixed-point convergence check after at least 2 cycles (only if not stalled)
            if step_idx >= 1 && !stalled {
                let mut diff_sq = 0.0_f32;
                let mut norm_sq = 0.0_f32;
                for i in 0..d {
                    let df = u[i] - u_prev[i];
                    diff_sq += df * df;
                    norm_sq += u[i] * u[i];
                }
                if diff_sq.sqrt() / (norm_sq.sqrt() + 1e-6) < 0.01 {
                    break;
                }
            }
        }
        // Final plan RMSNorm
        let mut ms_p = 0.0_f32;
        for &val in &u {
            ms_p += val * val;
        }
        let inv_rms_p = 1.0 / (ms_p / (d as f32) + 1e-6).sqrt();
        let mut u_plan = vec![0.0_f32; d];
        for i in 0..d {
            u_plan[i] = u[i] * inv_rms_p * self.checkpoint.upthink_plan_ln_gamma[i];
        }
        // InfoNCE contrastive plan projection
        let mut c_plan = vec![0.0_f32; ud];
        for i in 0..ud {
            let row = &self.checkpoint.contrast_plan_proj[i * d..(i + 1) * d];
            let mut dot = 0.0_f32;
            for j in 0..d {
                dot += row[j] * u_plan[j];
            }
            c_plan[i] = dot;
        }
        let cn = c_plan.iter().map(|&v| v * v).sum::<f32>().sqrt();
        if cn > 1e-6 {
            for v in &mut c_plan {
                *v /= cn;
            }
        }
        // Pre-logit Downthink steering bias
        let mut dt_bias = vec![0.0_f32; d];
        for i in 0..d {
            let row = &self.checkpoint.downthink_proj[i * d..(i + 1) * d];
            let mut dot = 0.0_f32;
            for j in 0..d {
                dot += row[j] * u_plan[j];
            }
            dt_bias[i] = dot;
        }
        (trace, u_plan, c_plan, dt_bias)
    }

    /// Projects a generated latent mean into the InfoNCE Contrastive Context-Region space
    /// (zero-mean-centered L2 fallback for legacy V6 checkpoints without an Upthink head).
    pub fn project_contrastive_answer(&self, raw_gen_lat_mean: &[f32]) -> Vec<f32> {
        let d = self.checkpoint.d_ssm as usize;
        if self.has_upthink() && raw_gen_lat_mean.len() >= d {
            let ud = self.checkpoint.upthink_dim as usize;
            let mut out = vec![0.0_f32; ud];
            for i in 0..ud {
                let row = &self.checkpoint.contrast_ans_proj[i * d..(i + 1) * d];
                let mut dot = 0.0_f32;
                for j in 0..d {
                    dot += row[j] * raw_gen_lat_mean[j];
                }
                out[i] = dot;
            }
            let n = out.iter().map(|&v| v * v).sum::<f32>().sqrt();
            if n > 1e-6 {
                for v in &mut out {
                    *v /= n;
                }
            }
            return out;
        }
        // Zero-mean centered fallback eliminates raw anisotropy floor on V6
        let mean = if !raw_gen_lat_mean.is_empty() {
            raw_gen_lat_mean.iter().sum::<f32>() / (raw_gen_lat_mean.len() as f32)
        } else {
            0.0
        };
        let mut out: Vec<f32> = raw_gen_lat_mean.iter().map(|&v| v - mean).collect();
        let n = out.iter().map(|&v| v * v).sum::<f32>().sqrt();
        if n > 1e-6 {
            for v in &mut out {
                *v /= n;
            }
        }
        out
    }

    /// Computes logits from `self.last_latent_y + y_extra_bias` (true pre-logit Downthink steering!).
    pub fn compute_steered_logits(&self, y_extra_bias: &[f32], void_penalty: f32) -> Vec<f32> {
        let v = self.checkpoint.vocab_size as usize;
        let d = self.checkpoint.d_ssm as usize;
        let damp = 1.0 / (1.0 + void_penalty.max(0.0));
        let mut y = self.last_latent_y.clone();
        for i in 0..d.min(y_extra_bias.len()) {
            y[i] += y_extra_bias[i];
        }
        let lm_head = &self.checkpoint.lm_head;
        let mut logits = vec![0.0_f32; v];
        for (tok, slot) in logits.iter_mut().enumerate() {
            let row = &lm_head[tok * d..(tok + 1) * d];
            let mut acc = 0.0_f32;
            for i in 0..d {
                acc += y[i] * row[i];
            }
            *slot = acc * damp;
        }
        logits
    }

    /// Computes boosted logits combining:
    /// 1. Grassmann subspace context energy damping/projection on `deep_bias`
    /// 2. Plausibility-masked DoLa / Contrastive Decoding (`deep` vs `shallow`)
    /// 3. Optional Context-Contrastive Guidance (Text CFG) when `cfg_scale > 1.0`
    /// 4. Atlas `stochastic_edge_prior` log-probability boost clamped to `markov_weight <= 0.85`
    #[allow(clippy::too_many_arguments)]
    pub fn compute_boosted_logits(
        &self,
        shallow_bias: &[f32],
        deep_bias: &[f32],
        context_frame: Option<&t13_grace_algebra::GrassmannFrame>,
        atlas_prior: Option<&[(u32, f32)]>,
        markov_weight: f32,
        void_penalty: f32,
        dola_alpha: f32,
        dola_beta: f32,
        cfg_scale: f32,
    ) -> Vec<f32> {
        let d = self.checkpoint.d_ssm as usize;
        let mut eff_deep = vec![0.0_f32; d];
        for i in 0..d.min(deep_bias.len()) {
            eff_deep[i] = deep_bias[i];
        }
        if let Some(frame) = context_frame {
            if frame.dim == d && frame.k > 0 {
                let x_f64: Vec<f64> = eff_deep.iter().map(|&v| v as f64).collect();
                let (_orth_energy, in_ratio) = frame.subspace_energy(&x_f64);
                let damp = (0.5 + 0.5 * in_ratio as f32).clamp(0.5, 1.0);
                for v in &mut eff_deep {
                    *v *= damp;
                }
            }
        }
        let shallow_logits = self.compute_steered_logits(shallow_bias, void_penalty);
        let deep_logits = self.compute_steered_logits(&eff_deep, void_penalty);
        let mut out = if dola_alpha > 0.0 {
            t13_grace_algebra::contrastive_decode_logits(
                &deep_logits,
                &shallow_logits,
                dola_alpha,
                dola_beta.max(0.0),
            )
        } else {
            deep_logits.clone()
        };
        if cfg_scale > 1.0 {
            out = t13_grace_algebra::context_cfg_logits(&out, &shallow_logits, cfg_scale);
        }
        let mw = markov_weight.clamp(0.0, 0.85);
        if mw > 0.0 {
            if let Some(priors) = atlas_prior {
                for &(tok, prob) in priors {
                    let idx = tok as usize;
                    if idx < out.len() && out[idx].is_finite() {
                        let log_p = prob.clamp(1e-6, 1.0).ln();
                        out[idx] += mw * log_p;
                    }
                }
            }
        }
        out
    }

    /// Captures the complete recurrent state for `SsmEngramCache` / `T13SSTM1` persistence.
    pub fn capture_state(&self) -> crate::engram_cache::CachedSsmState {
        crate::engram_cache::CachedSsmState {
            ssm_state: self.ssm_state.clone(),
            portolan_states: self.portolan_states.clone(),
            conv_buf: self.conv_buf.clone(),
            conv_pos: self.conv_pos.clone(),
            meta_states: self.meta_states.clone(),
            meta_states_med: self.meta_states_med.clone(),
            last_latent_y: self.last_latent_y.clone(),
            position: self.position,
            swa_k_buf: self.swa_k_buf.clone(),
            swa_v_buf: self.swa_v_buf.clone(),
            swa_pos: self.swa_pos.clone(),
            swa_len: self.swa_len.clone(),
        }
    }

    /// Restores a previously captured recurrent state if all buffer lengths match this checkpoint.
    pub fn restore_state(
        &mut self,
        state: &crate::engram_cache::CachedSsmState,
    ) -> Result<(), String> {
        if state.ssm_state.len() != self.ssm_state.len()
            || state.portolan_states.len() != self.portolan_states.len()
            || state.conv_buf.len() != self.conv_buf.len()
            || state.conv_pos.len() != self.conv_pos.len()
            || state.meta_states.len() != self.meta_states.len()
            || state.meta_states_med.len() != self.meta_states_med.len()
            || state.last_latent_y.len() != self.last_latent_y.len()
        {
            return Err("CachedSsmState dimensions do not match loaded checkpoint".into());
        }
        self.ssm_state.copy_from_slice(&state.ssm_state);
        self.portolan_states.copy_from_slice(&state.portolan_states);
        self.conv_buf.copy_from_slice(&state.conv_buf);
        self.conv_pos.copy_from_slice(&state.conv_pos);
        self.meta_states.copy_from_slice(&state.meta_states);
        self.meta_states_med.copy_from_slice(&state.meta_states_med);
        self.last_latent_y.copy_from_slice(&state.last_latent_y);
        if state.swa_k_buf.len() == self.swa_k_buf.len()
            && state.swa_v_buf.len() == self.swa_v_buf.len()
            && state.swa_pos.len() == self.swa_pos.len()
            && state.swa_len.len() == self.swa_len.len()
        {
            self.swa_k_buf.copy_from_slice(&state.swa_k_buf);
            self.swa_v_buf.copy_from_slice(&state.swa_v_buf);
            self.swa_pos.copy_from_slice(&state.swa_pos);
            self.swa_len.copy_from_slice(&state.swa_len);
        } else {
            self.swa_k_buf.fill(0.0);
            self.swa_v_buf.fill(0.0);
            self.swa_pos.fill(0);
            self.swa_len.fill(0);
        }
        self.position = state.position;
        self.nodens.reset();
        Ok(())
    }

    /// Gently conditions the episodic temporal coordinator (`meta_states_med`) using
    /// an NPC's compact 256-byte `GelePacket` without scrambling `portolan_states` or
    /// the SWA-GQA KV window.
    pub fn hotswap_npc_gele(&mut self, pkt: &t13_grace_core::GelePacket, blend: f32) {
        let w = (blend.clamp(0.0, 1.0) * 0.08).clamp(0.0, 0.12);
        let keep = 1.0 - w;
        for (i, slot) in self.meta_states_med.iter_mut().enumerate() {
            *slot = keep * (*slot) + w * pkt.meta_kv[i % 16];
        }
        self.nodens.reset();
    }

    /// Prefills `tokens` into the current recurrent state without resetting.
    pub fn prefill_tokens(
        &mut self,
        tokens: &[u32],
        atlas: Option<&PortolanSplatAtlas>,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> f32 {
        let mut max_void = 0.0_f32;
        for &tok in tokens {
            let out = self.step_token(tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
        }
        max_void
    }

    /// Executes one sequential, race-free forward step on `token_id`.
    pub fn step_token(
        &mut self,
        token_id: u32,
        atlas: Option<&PortolanSplatAtlas>,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
        system_pressure: f32,
    ) -> StepOutput {
        let v = self.checkpoint.vocab_size as usize;
        let c = self.checkpoint.num_channels as usize;
        let d = self.checkpoint.d_ssm as usize;
        let l = self.checkpoint.num_layers as usize;
        let tid = (token_id as usize) % v;

        // 1. Token embedding lookup -> pack into SoA [16][C] Clifford bank
        let emb_row = &self.checkpoint.embed_proj[tid * d..(tid + 1) * d];
        let mut bank = CliffordBankSoA::new(c);
        for (i, &val) in emb_row.iter().enumerate() {
            let ch = (i / 16) % c;
            let blade = i % 16;
            bank.lanes[blade][ch] += val;
        }

        // 2. Clifford RoPE at current sequence position
        bank.apply_clifford_rope(self.position, 10000.0);

        // 3. Optional Portolan Splat Atlas Metric rotor blend + Void repulsion
        let mut void_penalty = 0.0_f32;
        let metric_rotor_opt = if let Some(portolan_atlas) = atlas {
            let (_, metric_rotor) =
                portolan_atlas.blend_metric_rotor(query_pos, viewer_scope, Bivector4D::ZERO);
            bank.apply_rotors_reversible(&[metric_rotor]);
            void_penalty = portolan_atlas.void_repulsion_penalty(query_pos);
            Some(metric_rotor)
        } else {
            None
        };

        // 4. Stacked reversible Cl(4,0) rotor layers + equivariant Grade-Norm SiLU gate
        //    (V4-V6: Cross-Portolan Attention SSM; V7 Hybrid: SWA-GQA + Portolan SSM + SwiGLU/Micro-Experts)
        let p_slots = self.checkpoint.num_portolan_slots as usize;
        let slot_dim = self.checkpoint.slot_dim as usize;
        let key_dim = self.checkpoint.key_dim as usize;
        let use_v6 = key_dim > 0 && !self.checkpoint.portolan_keys.is_empty();
        let use_v7 = self.checkpoint.n_heads > 0
            && self.checkpoint.swa_window > 0
            && !self.checkpoint.attn_q_proj.is_empty();
        let use_cp =
            p_slots > 0 && slot_dim > 0 && (!self.checkpoint.cp_route_w.is_empty() || use_v6);
        let mut x_resid = emb_row.to_vec();
        let mut layer_gs: Vec<Vec<f32>> = if use_v6 {
            Vec::with_capacity(l)
        } else {
            Vec::new()
        };
        for layer in 0..l {
            // V7 Branch 1: Sliding-Window Grouped-Query Attention (SWA-GQA) with RoPE
            if use_v7 {
                let nh = self.checkpoint.n_heads as usize;
                let nkv = self.checkpoint.n_kv_heads as usize;
                let head_dim = d / nh;
                let kv_dim = nkv * head_dim;
                let win = self.checkpoint.swa_window as usize;
                let gqa_group = nh / nkv;

                let mut ms_a = 0.0_f32;
                for &val in &x_resid {
                    ms_a += val * val;
                }
                let inv_rms_a = 1.0 / (ms_a / (d as f32) + 1e-6).sqrt();
                let mut xa = vec![0.0_f32; d];
                for i in 0..d {
                    xa[i] = x_resid[i] * inv_rms_a * self.checkpoint.attn_ln_gamma[layer * d + i];
                }

                let mut q = vec![0.0_f32; d];
                let q_base = layer * d * d;
                for i in 0..d {
                    let row = &self.checkpoint.attn_q_proj[q_base + i * d..q_base + (i + 1) * d];
                    let mut dot = 0.0_f32;
                    for j in 0..d {
                        dot += row[j] * xa[j];
                    }
                    q[i] = dot;
                }
                let mut k = vec![0.0_f32; kv_dim];
                let mut v_cur = vec![0.0_f32; kv_dim];
                let kv_base = layer * kv_dim * d;
                for i in 0..kv_dim {
                    let kr = &self.checkpoint.attn_k_proj[kv_base + i * d..kv_base + (i + 1) * d];
                    let vr = &self.checkpoint.attn_v_proj[kv_base + i * d..kv_base + (i + 1) * d];
                    let mut dk = 0.0_f32;
                    let mut dv = 0.0_f32;
                    for j in 0..d {
                        dk += kr[j] * xa[j];
                        dv += vr[j] * xa[j];
                    }
                    k[i] = dk;
                    v_cur[i] = dv;
                }

                // Exact pairwise RoPE (theta=10000.0) on Q and K matching PyTorch trainer
                let pos_f = self.position as f32;
                let half_hd = head_dim / 2;
                for h in 0..nh {
                    let off = h * head_dim;
                    for idx in 0..half_hd {
                        let freq = 10000.0_f32.powf(-(2.0 * idx as f32) / (head_dim as f32));
                        let angle = pos_f * freq;
                        let (sn, cs) = angle.sin_cos();
                        let q0 = q[off + idx];
                        let q1 = q[off + half_hd + idx];
                        q[off + idx] = q0 * cs - q1 * sn;
                        q[off + half_hd + idx] = q0 * sn + q1 * cs;
                    }
                }
                for h in 0..nkv {
                    let off = h * head_dim;
                    for idx in 0..half_hd {
                        let freq = 10000.0_f32.powf(-(2.0 * idx as f32) / (head_dim as f32));
                        let angle = pos_f * freq;
                        let (sn, cs) = angle.sin_cos();
                        let k0 = k[off + idx];
                        let k1 = k[off + half_hd + idx];
                        k[off + idx] = k0 * cs - k1 * sn;
                        k[off + half_hd + idx] = k0 * sn + k1 * cs;
                    }
                }

                // Push (K, V) into sliding-window ring buffer
                let write_pos = self.swa_pos[layer];
                let ring_base = layer * win * kv_dim;
                let slot_off = ring_base + write_pos * kv_dim;
                self.swa_k_buf[slot_off..slot_off + kv_dim].copy_from_slice(&k);
                self.swa_v_buf[slot_off..slot_off + kv_dim].copy_from_slice(&v_cur);
                self.swa_pos[layer] = (write_pos + 1) % win;
                if self.swa_len[layer] < win {
                    self.swa_len[layer] += 1;
                }
                let active_len = self.swa_len[layer];
                let inv_sqrt_hd = 1.0 / (head_dim as f32).sqrt();

                let mut attn_out = vec![0.0_f32; d];
                let mut scores = vec![0.0_f32; active_len];
                for h in 0..nh {
                    let kvh = h / gqa_group;
                    let q_off = h * head_dim;
                    let kv_h_off = kvh * head_dim;
                    let mut max_s = f32::NEG_INFINITY;
                    for t in 0..active_len {
                        let k_off = ring_base + t * kv_dim + kv_h_off;
                        let mut dot = 0.0_f32;
                        for j in 0..head_dim {
                            dot += q[q_off + j] * self.swa_k_buf[k_off + j];
                        }
                        let s = dot * inv_sqrt_hd;
                        scores[t] = s;
                        if s > max_s {
                            max_s = s;
                        }
                    }
                    let mut sum_e = 0.0_f32;
                    for s in &mut scores {
                        *s = (*s - max_s).exp();
                        sum_e += *s;
                    }
                    let inv_sum = 1.0 / sum_e.max(1e-8);
                    for j in 0..head_dim {
                        let mut acc = 0.0_f32;
                        for t in 0..active_len {
                            let v_off = ring_base + t * kv_dim + kv_h_off;
                            acc += (scores[t] * inv_sum) * self.swa_v_buf[v_off + j];
                        }
                        attn_out[q_off + j] = acc;
                    }
                }
                let o_base = layer * d * d;
                for i in 0..d {
                    let row = &self.checkpoint.attn_o_proj[o_base + i * d..o_base + (i + 1) * d];
                    let mut dot = 0.0_f32;
                    for j in 0..d {
                        dot += row[j] * attn_out[j];
                    }
                    x_resid[i] += dot;
                }

                // Dedicated Output-to-Input Cross-Attention against frozen [Input || Upthink] KV bank
                if self.xattn_mem_len > 0 && !self.checkpoint.xattn_q_proj.is_empty() {
                    let xq_dim = d / 2;
                    let xnh = (nh / 2).max(1);
                    let x_group = (xnh / nkv).max(1);
                    let m = self.xattn_mem_len;
                    let mut ms_x = 0.0_f32;
                    for &val in &x_resid {
                        ms_x += val * val;
                    }
                    let inv_rms_x = 1.0 / (ms_x / (d as f32) + 1e-6).sqrt();
                    let mut xx = vec![0.0_f32; d];
                    for i in 0..d {
                        xx[i] =
                            x_resid[i] * inv_rms_x * self.checkpoint.xattn_ln_gamma[layer * d + i];
                    }
                    let mut xq = vec![0.0_f32; xq_dim];
                    let xq_base = layer * xq_dim * d;
                    for i in 0..xq_dim {
                        let row =
                            &self.checkpoint.xattn_q_proj[xq_base + i * d..xq_base + (i + 1) * d];
                        let mut dot = 0.0_f32;
                        for j in 0..d {
                            dot += row[j] * xx[j];
                        }
                        xq[i] = dot;
                    }
                    let mut xout = vec![0.0_f32; xq_dim];
                    let mut xscores = vec![0.0_f32; m];
                    let m_base = layer * m * kv_dim;
                    for h in 0..xnh {
                        let kvh = (h / x_group).min(nkv - 1);
                        let q_off = h * head_dim;
                        let kv_h_off = kvh * head_dim;
                        let mut max_s = f32::NEG_INFINITY;
                        for t in 0..m {
                            let k_off = m_base + t * kv_dim + kv_h_off;
                            let mut dot = 0.0_f32;
                            for j in 0..head_dim {
                                dot += xq[q_off + j] * self.xattn_mem_k[k_off + j];
                            }
                            let s = dot * inv_sqrt_hd;
                            xscores[t] = s;
                            if s > max_s {
                                max_s = s;
                            }
                        }
                        let mut sum_e = 0.0_f32;
                        for s in &mut xscores {
                            *s = (*s - max_s).exp();
                            sum_e += *s;
                        }
                        let inv_sum = 1.0 / sum_e.max(1e-8);
                        for j in 0..head_dim {
                            let mut acc = 0.0_f32;
                            for t in 0..m {
                                let v_off = m_base + t * kv_dim + kv_h_off;
                                acc += (xscores[t] * inv_sum) * self.xattn_mem_v[v_off + j];
                            }
                            xout[q_off + j] = acc;
                        }
                    }
                    let xo_base = layer * d * xq_dim;
                    for i in 0..d {
                        let row = &self.checkpoint.xattn_o_proj
                            [xo_base + i * xq_dim..xo_base + (i + 1) * xq_dim];
                        let mut dot = 0.0_f32;
                        for j in 0..xq_dim {
                            dot += row[j] * xout[j];
                        }
                        x_resid[i] += dot;
                    }
                }
            }

            if use_cp {
                let mut ms = 0.0_f32;
                for &val in &x_resid {
                    ms += val * val;
                }
                let inv_rms = 1.0 / (ms / (d as f32) + 1e-6).sqrt();
                bank = CliffordBankSoA::new(c);
                let use_conv = !self.checkpoint.conv_w.is_empty();
                let cb_base = layer * d * 4;
                let cur_pos = if use_conv { self.conv_pos[layer] } else { 0 };
                for i in 0..d {
                    let mut xn = x_resid[i] * inv_rms * self.checkpoint.ln_gamma[layer * d + i];
                    if use_conv {
                        let off = cb_base + i * 4;
                        self.conv_buf[off + cur_pos] = xn;
                        let p0 = (cur_pos + 1) & 3;
                        let p1 = (cur_pos + 2) & 3;
                        let p2 = (cur_pos + 3) & 3;
                        xn = self.checkpoint.conv_w[off] * self.conv_buf[off + p0]
                            + self.checkpoint.conv_w[off + 1] * self.conv_buf[off + p1]
                            + self.checkpoint.conv_w[off + 2] * self.conv_buf[off + p2]
                            + self.checkpoint.conv_w[off + 3] * self.conv_buf[off + cur_pos];
                    }
                    bank.lanes[i % 16][(i / 16) % c] += xn;
                }
                if use_conv {
                    self.conv_pos[layer] = (cur_pos + 1) & 3;
                }
                // Preserve Portolan Atlas metric rotor on layer 0 (fixes V6 discard bug)
                if layer == 0 {
                    if let Some(mr) = metric_rotor_opt {
                        bank.apply_rotors_reversible(&[mr]);
                    }
                }
            }
            bank.apply_rotors_reversible(&self.cached_layer_rotors[layer * c..(layer + 1) * c]);
            bank.apply_grade_norm_silu_gate(&self.checkpoint.grade_biases);

            if use_cp {
                let mut x_cl = vec![0.0_f32; d];
                for ch in 0..c {
                    let mv: Multivector4D = bank.get_mv(ch);
                    for blade in 0..16 {
                        x_cl[(ch * 16 + blade) % d] += mv.blades[blade];
                    }
                }
                // Portolan Router: V6 Coordinate-Keyed Routing OR V4/V5 fixed matrix
                let mut alpha = vec![0.0_f32; p_slots];
                let mut max_a = f32::NEG_INFINITY;
                if use_v6 {
                    let rq_base = layer * key_dim * d;
                    let mut rq = vec![0.0_f32; key_dim];
                    for k in 0..key_dim {
                        let row =
                            &self.checkpoint.cp_route_q[rq_base + k * d..rq_base + (k + 1) * d];
                        let mut dot = 0.0_f32;
                        for i in 0..d {
                            dot += row[i] * x_cl[i];
                        }
                        rq[k] = dot;
                    }
                    let inv_sqrt_kd = 1.0 / (key_dim as f32).sqrt();
                    for p in 0..p_slots {
                        let k_row = &self.checkpoint.portolan_keys[p * key_dim..(p + 1) * key_dim];
                        let mut dot = 0.0_f32;
                        for k in 0..key_dim {
                            dot += k_row[k] * rq[k];
                        }
                        let val = dot * inv_sqrt_kd;
                        alpha[p] = val;
                        if val > max_a {
                            max_a = val;
                        }
                    }
                } else {
                    let rw_base = layer * p_slots * d;
                    for p in 0..p_slots {
                        let row =
                            &self.checkpoint.cp_route_w[rw_base + p * d..rw_base + (p + 1) * d];
                        let mut dot = 0.0_f32;
                        for i in 0..d {
                            dot += row[i] * x_cl[i];
                        }
                        alpha[p] = dot;
                        if dot > max_a {
                            max_a = dot;
                        }
                    }
                }
                let mut sum_a = 0.0_f32;
                for a in &mut alpha {
                    *a = (*a - max_a).exp();
                    sum_a += *a;
                }
                for a in &mut alpha {
                    *a /= sum_a.max(1e-8);
                }
                // Input projection u_t = cp_in_proj @ x_cl
                let ip_base = layer * slot_dim * d;
                let mut u_t = vec![0.0_f32; slot_dim];
                for j in 0..slot_dim {
                    let row = &self.checkpoint.cp_in_proj[ip_base + j * d..ip_base + (j + 1) * d];
                    let mut dot = 0.0_f32;
                    for i in 0..d {
                        dot += row[i] * x_cl[i];
                    }
                    u_t[j] = dot;
                }
                // Per-Portolan selective SSM state update
                let st_base = layer * p_slots * slot_dim;
                for p in 0..p_slots {
                    let p_off = st_base + p * slot_dim;
                    let ap = alpha[p];
                    for j in 0..slot_dim {
                        let logit_a = self.cached_cp_ssm_logit_a[p_off + j];
                        let z = logit_a + self.checkpoint.cp_ssm_delta_w[p_off + j] * u_t[j];
                        let a_eff = 1.0 / (1.0 + (-z).exp());
                        self.portolan_states[p_off + j] =
                            a_eff * self.portolan_states[p_off + j] + ap * u_t[j];
                    }
                }
                // Optional V5: 16x16 Meta-Attention between the Portolan SSMs + Global Meta-SSM coordinator
                let inv_sqrt_sd = 1.0 / (slot_dim as f32).sqrt();
                let use_meta = !self.checkpoint.meta_proj_w.is_empty()
                    && !self.checkpoint.meta_ssm_a.is_empty();
                let mut h_meta = vec![0.0_f32; p_slots * slot_dim];
                if use_meta {
                    let mp_base = layer * slot_dim * slot_dim;
                    let mut m_proj = vec![0.0_f32; p_slots * slot_dim];
                    for p in 0..p_slots {
                        let p_off = st_base + p * slot_dim;
                        for j in 0..slot_dim {
                            let row = &self.checkpoint.meta_proj_w
                                [mp_base + j * slot_dim..mp_base + (j + 1) * slot_dim];
                            let mut dot = 0.0_f32;
                            for k in 0..slot_dim {
                                dot += row[k] * self.portolan_states[p_off + k];
                            }
                            m_proj[p * slot_dim + j] = dot;
                        }
                    }
                    for p in 0..p_slots {
                        let mut scores = vec![0.0_f32; p_slots];
                        let mut max_ms = f32::NEG_INFINITY;
                        for q_idx in 0..p_slots {
                            let q_off = st_base + q_idx * slot_dim;
                            let mut s = 0.0_f32;
                            for j in 0..slot_dim {
                                s += m_proj[p * slot_dim + j] * self.portolan_states[q_off + j];
                            }
                            s *= inv_sqrt_sd;
                            if use_v6 {
                                s += self.checkpoint.tree_bias[p * p_slots + q_idx];
                            }
                            scores[q_idx] = s;
                            if s > max_ms {
                                max_ms = s;
                            }
                        }
                        let mut sum_ms = 0.0_f32;
                        for s in &mut scores {
                            *s = (*s - max_ms).exp();
                            sum_ms += *s;
                        }
                        let p_off = st_base + p * slot_dim;
                        for j in 0..slot_dim {
                            let mut agg = 0.0_f32;
                            for q_idx in 0..p_slots {
                                agg += (scores[q_idx] / sum_ms.max(1e-8))
                                    * self.portolan_states[st_base + q_idx * slot_dim + j];
                            }
                            h_meta[p * slot_dim + j] = self.portolan_states[p_off + j] + 0.25 * agg;
                        }
                    }
                    // Global Meta-SSM coordinator (V6 blends Fast + Medium timescales)
                    let g_off = layer * slot_dim;
                    let mut g_l = if use_v6 {
                        vec![0.0_f32; slot_dim]
                    } else {
                        Vec::new()
                    };
                    for j in 0..slot_dim {
                        let mut mean_h = 0.0_f32;
                        for p in 0..p_slots {
                            mean_h += h_meta[p * slot_dim + j];
                        }
                        mean_h /= p_slots as f32;
                        let ag = self.cached_meta_ag[g_off + j];
                        self.meta_states[g_off + j] =
                            ag * self.meta_states[g_off + j] + (1.0 - ag) * mean_h;
                        if use_v6 {
                            let ag_m = self.cached_meta_ag_med[g_off + j];
                            self.meta_states_med[g_off + j] =
                                ag_m * self.meta_states_med[g_off + j] + (1.0 - ag_m) * mean_h;
                            g_l[j] = 0.5
                                * (self.meta_states[g_off + j] + self.meta_states_med[g_off + j]);
                        }
                    }
                    if use_v6 {
                        layer_gs.push(g_l);
                    }
                } else {
                    h_meta.copy_from_slice(
                        &self.portolan_states[st_base..st_base + p_slots * slot_dim],
                    );
                }

                // Cross-Portolan Attention O(P)
                let qp_base = layer * slot_dim * d;
                let mut q = vec![0.0_f32; slot_dim];
                for j in 0..slot_dim {
                    let row = &self.checkpoint.cp_q_proj[qp_base + j * d..qp_base + (j + 1) * d];
                    let mut dot = 0.0_f32;
                    for i in 0..d {
                        dot += row[i] * x_cl[i];
                    }
                    q[j] = dot;
                }
                let mut attn = vec![0.0_f32; p_slots];
                let mut max_s = f32::NEG_INFINITY;
                for p in 0..p_slots {
                    let mut s = 0.0_f32;
                    for j in 0..slot_dim {
                        s += q[j] * h_meta[p * slot_dim + j];
                    }
                    s *= inv_sqrt_sd;
                    attn[p] = s;
                    if s > max_s {
                        max_s = s;
                    }
                }
                let mut sum_s = 0.0_f32;
                for s in &mut attn {
                    *s = (*s - max_s).exp();
                    sum_s += *s;
                }
                for s in &mut attn {
                    *s /= sum_s.max(1e-8);
                }
                let mut ctx = vec![0.0_f32; slot_dim];
                for p in 0..p_slots {
                    let wp = attn[p];
                    for j in 0..slot_dim {
                        ctx[j] += wp * h_meta[p * slot_dim + j];
                    }
                }
                if use_meta {
                    let g_off = layer * slot_dim;
                    for j in 0..slot_dim {
                        let gv = if use_v6 {
                            0.5 * (self.meta_states[g_off + j] + self.meta_states_med[g_off + j])
                        } else {
                            self.meta_states[g_off + j]
                        };
                        ctx[j] += 0.25 * gv;
                    }
                }
                let op_base = layer * d * slot_dim;
                for i in 0..d {
                    let row = &self.checkpoint.cp_o_proj
                        [op_base + i * slot_dim..op_base + (i + 1) * slot_dim];
                    let mut y_cp = 0.0_f32;
                    for j in 0..slot_dim {
                        y_cp += row[j] * ctx[j];
                    }
                    x_resid[i] += y_cp;
                }
                // V7 Branch 3: Shared SwiGLU + Sparse Top-K Persisted Micro-Experts
                if use_v7 {
                    let mr = self.checkpoint.mix_rank as usize;
                    let mut ms_f = 0.0_f32;
                    for &val in &x_resid {
                        ms_f += val * val;
                    }
                    let inv_rms_f = 1.0 / (ms_f / (d as f32) + 1e-6).sqrt();
                    let mut xf = vec![0.0_f32; d];
                    for i in 0..d {
                        xf[i] =
                            x_resid[i] * inv_rms_f * self.checkpoint.ffn_ln_gamma[layer * d + i];
                    }
                    // Shared SwiGLU
                    let mut swig = vec![0.0_f32; mr];
                    let fg_base = layer * mr * d;
                    for k in 0..mr {
                        let gr = &self.checkpoint.ffn_gate[fg_base + k * d..fg_base + (k + 1) * d];
                        let ur = &self.checkpoint.ffn_up[fg_base + k * d..fg_base + (k + 1) * d];
                        let mut dg = 0.0_f32;
                        let mut du = 0.0_f32;
                        for j in 0..d {
                            dg += gr[j] * xf[j];
                            du += ur[j] * xf[j];
                        }
                        let silu_g = dg / (1.0 + (-dg).exp());
                        swig[k] = silu_g * du;
                    }
                    let fd_base = layer * d * mr;
                    for i in 0..d {
                        let dr =
                            &self.checkpoint.ffn_down[fd_base + i * mr..fd_base + (i + 1) * mr];
                        let mut dot = 0.0_f32;
                        for k in 0..mr {
                            dot += dr[k] * swig[k];
                        }
                        x_resid[i] += dot;
                    }
                    // Sparse Top-K Micro-Experts
                    let ne = self.checkpoint.num_experts as usize;
                    let er = self.checkpoint.expert_rank as usize;
                    let top_k = (self.checkpoint.expert_top_k as usize).clamp(1, ne.max(1));
                    if ne > 0 && er > 0 {
                        let mut scores = Vec::with_capacity(ne);
                        let rw_base = layer * ne * d;
                        for e in 0..ne {
                            let row = &self.checkpoint.exp_router_w
                                [rw_base + e * d..rw_base + (e + 1) * d];
                            let mut dot = 0.0_f32;
                            for j in 0..d {
                                dot += row[j] * xf[j];
                            }
                            scores.push((e, dot));
                        }
                        scores.sort_by(|a, b| b.1.total_cmp(&a.1));
                        let max_s = scores[0].1;
                        let mut exp_w = vec![0.0_f32; top_k];
                        let mut sum_w = 0.0_f32;
                        for k in 0..top_k {
                            let w = (scores[k].1 - max_s).exp();
                            exp_w[k] = w;
                            sum_w += w;
                        }
                        let inv_sqrt_er = 1.0 / (er as f32).sqrt();
                        if !self.expert_cofire_matrix.is_empty() && ne > 0 {
                            for a in 0..top_k {
                                let ea = scores[a].0;
                                for b in (a + 1)..top_k {
                                    let eb = scores[b].0;
                                    let (i, j) = if ea <= eb { (ea, eb) } else { (eb, ea) };
                                    if i < ne && j < ne {
                                        self.expert_cofire_matrix[i * ne + j] += 1;
                                        self.expert_cofire_matrix[j * ne + i] += 1;
                                    }
                                }
                            }
                        }
                        for k in 0..top_k {
                            let e = scores[k].0;
                            let w = exp_w[k] / sum_w.max(1e-8);
                            if e < self.expert_activations.len() {
                                self.expert_activations[e] += 1;
                            }
                            let ev_base = (layer * ne + e) * er * d;
                            let eu_base = (layer * ne + e) * d * er;
                            let mut hid = vec![0.0_f32; er];
                            for r in 0..er {
                                let vr =
                                    &self.checkpoint.exp_v[ev_base + r * d..ev_base + (r + 1) * d];
                                let mut dot = 0.0_f32;
                                for j in 0..d {
                                    dot += vr[j] * xf[j];
                                }
                                hid[r] = dot / (1.0 + (-dot).exp());
                            }
                            for i in 0..d {
                                let ur = &self.checkpoint.exp_u
                                    [eu_base + i * er..eu_base + (i + 1) * er];
                                let mut dot = 0.0_f32;
                                for r in 0..er {
                                    dot += ur[r] * hid[r];
                                }
                                x_resid[i] += w * dot * inv_sqrt_er;
                            }
                        }
                    }
                    continue;
                }
                let mr = self.checkpoint.mix_rank as usize;
                if mr > 0
                    && !self.checkpoint.layer_mix_u.is_empty()
                    && !self.checkpoint.layer_mix_v.is_empty()
                {
                    let v_base = layer * mr * d;
                    let u_base = layer * d * mr;
                    let mut hidden = vec![0.0_f32; mr];
                    for k in 0..mr {
                        let v_row =
                            &self.checkpoint.layer_mix_v[v_base + k * d..v_base + (k + 1) * d];
                        let mut dot = 0.0_f32;
                        for i in 0..d {
                            dot += v_row[i] * x_cl[i];
                        }
                        hidden[k] = dot / (1.0 + (-dot).exp());
                    }
                    let inv_sqrt_r = 1.0 / (mr as f32).sqrt();
                    for i in 0..d {
                        let u_row =
                            &self.checkpoint.layer_mix_u[u_base + i * mr..u_base + (i + 1) * mr];
                        let mut delta = 0.0_f32;
                        for k in 0..mr {
                            delta += u_row[k] * hidden[k];
                        }
                        x_resid[i] += delta * inv_sqrt_r;
                    }
                }
                continue;
            }

            // Optional V3 residual cross-channel Clifford mixing:
            // delta = U * silu(V * flat) / sqrt(mix_rank)
            let mr = self.checkpoint.mix_rank as usize;
            if mr > 0
                && !self.checkpoint.layer_mix_u.is_empty()
                && !self.checkpoint.layer_mix_v.is_empty()
            {
                let mut tmp = vec![0.0_f32; d];
                for ch in 0..c {
                    let mv: Multivector4D = bank.get_mv(ch);
                    for blade in 0..16 {
                        let idx = (ch * 16 + blade) % d;
                        tmp[idx] += mv.blades[blade];
                    }
                }
                let v_base = layer * mr * d;
                let u_base = layer * d * mr;
                let mut hidden = vec![0.0_f32; mr];
                for k in 0..mr {
                    let v_row = &self.checkpoint.layer_mix_v[v_base + k * d..v_base + (k + 1) * d];
                    let mut dot = 0.0_f32;
                    for i in 0..d {
                        dot += v_row[i] * tmp[i];
                    }
                    let sig = 1.0 / (1.0 + (-dot).exp());
                    hidden[k] = dot * sig;
                }
                let inv_sqrt_r = 1.0 / (mr as f32).sqrt();
                for i in 0..d {
                    let u_row =
                        &self.checkpoint.layer_mix_u[u_base + i * mr..u_base + (i + 1) * mr];
                    let mut delta = 0.0_f32;
                    for k in 0..mr {
                        delta += u_row[k] * hidden[k];
                    }
                    let ch = (i / 16) % c;
                    let blade = i % 16;
                    bank.lanes[blade][ch] += delta * inv_sqrt_r;
                }
            }
        }

        // 5. Collapse [16][C] SoA bank -> d_ssm vector `x_t`
        let mut x_t = vec![0.0_f32; d];
        for ch in 0..c {
            let mv: Multivector4D = bank.get_mv(ch);
            for blade in 0..16 {
                let idx = (ch * 16 + blade) % d;
                x_t[idx] += mv.blades[blade];
            }
        }
        // Apply KAN spline activation only when spline coefficients are active
        if self.kan_stripe.w_spline.abs() > 1e-6 {
            for val in &mut x_t {
                *val = self.kan_stripe.eval(*val);
            }
        }

        // Compute normalized energy proxy for KraitDirector telemetry
        let x_norm = x_t.iter().map(|v| v * v).sum::<f32>().sqrt();
        let entropy_proxy = (x_norm / (d as f32).sqrt()).clamp(0.0, 1.0);
        let director_decision = self.director.select_mode(entropy_proxy, system_pressure);

        // 6. Stage 2a O(1) SSM Unwinder recurrence (V1-V3) OR V4-V6 final RMSNorm output
        let mut y_t = vec![0.0_f32; d];
        if use_cp {
            if use_v6 && !layer_gs.is_empty() {
                // Vertical LxL Cross-Layer Meta-Meta-Attention over [g_1(t)..g_L(t)]
                let inv_sqrt_sd = 1.0 / (slot_dim as f32).sqrt();
                let mut v_scores = vec![0.0_f32; layer_gs.len()];
                let mut max_vs = f32::NEG_INFINITY;
                for (li, gl) in layer_gs.iter().enumerate() {
                    let mut dot = 0.0_f32;
                    for j in 0..slot_dim {
                        dot += gl[j] * self.checkpoint.vert_attn_q[j];
                    }
                    let val = dot * inv_sqrt_sd;
                    v_scores[li] = val;
                    if val > max_vs {
                        max_vs = val;
                    }
                }
                let mut sum_vs = 0.0_f32;
                for s in &mut v_scores {
                    *s = (*s - max_vs).exp();
                    sum_vs += *s;
                }
                let mut g_vert = vec![0.0_f32; slot_dim];
                for (li, gl) in layer_gs.iter().enumerate() {
                    let wl = v_scores[li] / sum_vs.max(1e-8);
                    for j in 0..slot_dim {
                        g_vert[j] += wl * gl[j];
                    }
                }
                for i in 0..d {
                    let row = &self.checkpoint.vert_o_proj[i * slot_dim..(i + 1) * slot_dim];
                    let mut dot = 0.0_f32;
                    for j in 0..slot_dim {
                        dot += row[j] * g_vert[j];
                    }
                    x_resid[i] += dot;
                }
            }
            let mut ms = 0.0_f32;
            for &v in &x_resid {
                ms += v * v;
            }
            let inv_rms = 1.0 / (ms / (d as f32) + 1e-6).sqrt();
            for i in 0..d {
                y_t[i] = x_resid[i] * inv_rms * self.checkpoint.final_ln_gamma[i];
            }
        } else {
            let use_selective = !self.checkpoint.ssm_delta_w.is_empty();
            for i in 0..d {
                let a = if use_selective {
                    let a_base = self.checkpoint.ssm_a[i].clamp(0.01, 0.99);
                    let logit_a = (a_base / (1.0 - a_base)).ln();
                    let z = logit_a + self.checkpoint.ssm_delta_w[i] * x_t[i];
                    1.0 / (1.0 + (-z).exp())
                } else {
                    self.checkpoint.ssm_a[i].clamp(-0.999, 0.999)
                };
                let h_new = a * self.ssm_state[i] + self.checkpoint.ssm_b[i] * x_t[i];
                self.ssm_state[i] = h_new;
                y_t[i] = self.checkpoint.ssm_c[i] * h_new + self.checkpoint.ssm_d[i] * x_t[i];
            }
        }
        self.last_latent_y.copy_from_slice(&y_t);

        // 7. Dimension-matched DUCHESS un-embedding (lm_head: [V, d_ssm])
        //    Parallelized across CPU cores via zero-dep `std::thread::scope` with 4-way unrolled dot product.
        let mut logits = vec![0.0_f32; v];
        let damp = 1.0 / (1.0 + void_penalty.max(0.0));
        let lm_head = &self.checkpoint.lm_head;
        let dot_row = |row: &[f32], y: &[f32]| -> f32 {
            let mut s0 = 0.0_f32;
            let mut s1 = 0.0_f32;
            let mut s2 = 0.0_f32;
            let mut s3 = 0.0_f32;
            let chunks = d / 4;
            for c in 0..chunks {
                let b = c * 4;
                s0 += y[b] * row[b];
                s1 += y[b + 1] * row[b + 1];
                s2 += y[b + 2] * row[b + 2];
                s3 += y[b + 3] * row[b + 3];
            }
            let mut acc = (s0 + s1) + (s2 + s3);
            for i in (chunks * 4)..d {
                acc += y[i] * row[i];
            }
            acc * damp
        };
        if v >= 2048 {
            let n_threads = std::thread::available_parallelism()
                .map(|n| n.get().min(8))
                .unwrap_or(4);
            let chunk_size = (v + n_threads - 1) / n_threads;
            std::thread::scope(|s| {
                for (t_idx, out_chunk) in logits.chunks_mut(chunk_size).enumerate() {
                    let row_start = t_idx * chunk_size;
                    let y_ref = &y_t;
                    s.spawn(move || {
                        for (local_i, slot) in out_chunk.iter_mut().enumerate() {
                            let tok = row_start + local_i;
                            let row = &lm_head[tok * d..(tok + 1) * d];
                            *slot = dot_row(row, y_ref);
                        }
                    });
                }
            });
        } else {
            for (tok, slot) in logits.iter_mut().enumerate() {
                let row = &lm_head[tok * d..(tok + 1) * d];
                *slot = dot_row(row, &y_t);
            }
        }

        // 8. Fail-closed Nodens standing-wave check
        let standing_wave_halted = self.nodens.observe(&self.ssm_state);
        self.position += 1;

        StepOutput {
            logits,
            standing_wave_halted,
            void_penalty,
            director_decision,
        }
    }

    /// Deterministic top-k / temperature sampler backed by `Xoshiro256StarStar`.
    pub fn sample_token(&mut self, logits: &[f32], temperature: f32, top_k: usize) -> u32 {
        if logits.is_empty() {
            return 0;
        }
        if temperature <= 1e-5 || top_k <= 1 {
            let mut best_i = 0usize;
            let mut best_v = f32::NEG_INFINITY;
            for (i, &v) in logits.iter().enumerate() {
                if v.is_finite() && v > best_v {
                    best_v = v;
                    best_i = i;
                }
            }
            return best_i as u32;
        }

        let mut indexed: Vec<(usize, f32)> = logits
            .iter()
            .enumerate()
            .filter(|(_, v)| v.is_finite())
            .map(|(i, &v)| (i, v / temperature))
            .collect();
        if indexed.is_empty() {
            return 0;
        }
        indexed.sort_by(|a, b| b.1.total_cmp(&a.1));
        indexed.truncate(top_k.min(indexed.len()));

        let max_l = indexed[0].1;
        let mut probs = Vec::with_capacity(indexed.len());
        let mut sum = 0.0_f32;
        for &(_, l) in &indexed {
            let p = (l - max_l).exp();
            probs.push(p);
            sum += p;
        }

        let u = (((self.rng.next_u64() >> 40) as f32) / ((1u32 << 24) as f32)) * sum;
        let mut acc = 0.0_f32;
        for (&(tok, _), &p) in indexed.iter().zip(probs.iter()) {
            acc += p;
            if u <= acc {
                return tok as u32;
            }
        }
        let indexed_last = indexed.last().map(|&(tok, _)| tok as u32).unwrap_or(0);
        indexed_last
    }

    /// Samples a token with optional `temperature` (up to `2.5` for high-uncertainty exploration),
    /// `top_k`, `min_p` (relative to top-1 prob), and `top_p` (nucleus cutoff).
    pub fn sample_token_filtered(
        &mut self,
        logits: &[f32],
        temperature: f32,
        top_k: usize,
        top_p: f32,
        min_p: f32,
    ) -> u32 {
        if temperature <= 1e-4 || top_k <= 1 {
            let mut best_i = 0usize;
            let mut best_v = f32::NEG_INFINITY;
            for (i, &v) in logits.iter().enumerate() {
                if v.is_finite() && v > best_v {
                    best_v = v;
                    best_i = i;
                }
            }
            return best_i as u32;
        }

        let temp = temperature.clamp(1e-4, 2.5);
        let mut indexed: Vec<(usize, f32)> = logits
            .iter()
            .enumerate()
            .filter(|(_, v)| v.is_finite())
            .map(|(i, &v)| (i, v / temp))
            .collect();
        if indexed.is_empty() {
            return 0;
        }
        indexed.sort_by(|a, b| b.1.total_cmp(&a.1));
        indexed.truncate(top_k.min(indexed.len()));

        let max_l = indexed[0].1;
        let mut candidates: Vec<(usize, f32)> = indexed
            .iter()
            .map(|&(tok, l)| (tok, (l - max_l).exp()))
            .collect();
        let sum_raw: f32 = candidates.iter().map(|&(_, p)| p).sum();
        if sum_raw <= 1e-12 {
            return candidates[0].0 as u32;
        }
        for (_, p) in &mut candidates {
            *p /= sum_raw;
        }

        // Apply min_p floor relative to top-1 probability (always keeps rank-0)
        if min_p > 0.0 {
            let threshold = candidates[0].1 * min_p.clamp(0.0, 1.0);
            let mut keep = 1usize;
            for &(_, p) in candidates.iter().skip(1) {
                if p >= threshold {
                    keep += 1;
                } else {
                    break;
                }
            }
            candidates.truncate(keep);
        }

        // Apply top_p nucleus cutoff (always keeps at least 1 token)
        if top_p > 0.0 && top_p < 1.0 {
            let mut cum = 0.0_f32;
            let mut keep = 0usize;
            for &(_, p) in &candidates {
                cum += p;
                keep += 1;
                if cum >= top_p {
                    break;
                }
            }
            candidates.truncate(keep.max(1));
        }

        let sum_kept: f32 = candidates.iter().map(|&(_, p)| p).sum();
        let u = (((self.rng.next_u64() >> 40) as f32) / ((1u32 << 24) as f32)) * sum_kept;
        let mut acc = 0.0_f32;
        for &(tok, p) in &candidates {
            acc += p;
            if u <= acc {
                return tok as u32;
            }
        }
        candidates.last().map(|&(tok, _)| tok as u32).unwrap_or(0)
    }

    /// Runs prompt prefill + autoregressive decoding with optional Portolan Splat conditioning.
    pub fn generate(
        &mut self,
        prompt_tokens: &[u32],
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> GenerationResult {
        self.reset_state();
        let mut last_out = None;
        let mut max_void = 0.0_f32;
        let mut halted = false;

        for &tok in prompt_tokens {
            let out = self.step_token(tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            last_out = Some(out);
        }

        let mut generated = Vec::with_capacity(max_new_tokens);
        for _ in 0..max_new_tokens {
            let next_tok = match &last_out {
                Some(out) => self.sample_token(&out.logits, temperature, top_k),
                None => 0,
            };
            generated.push(next_tok);
            let out = self.step_token(next_tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            if out.standing_wave_halted {
                halted = true;
                break;
            }
            last_out = Some(out);
        }

        GenerationResult {
            tokens: generated,
            halted_by_nodens: halted,
            max_void_penalty: max_void,
        }
    }

    /// Convenience end-to-end pure-Rust text generation: encodes `prompt` with
    /// `GraceBpeTokenizer`, projects prompt tokens onto `atlas` (if supplied),
    /// runs autoregressive decoding, and decodes the generated tokens.
    #[allow(clippy::too_many_arguments)]
    pub fn generate_text(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
    ) -> (String, GenerationResult, [f64; 4]) {
        let prompt_tokens = tokenizer.encode(prompt);
        let query_pos = atlas
            .map(|a| {
                crate::atlas_loader::estimate_query_pos_from_tokens(a, &prompt_tokens, viewer_scope)
            })
            .unwrap_or([0.0; 4]);
        let res = self.generate(
            &prompt_tokens,
            max_new_tokens,
            temperature,
            top_k,
            atlas,
            query_pos,
            viewer_scope,
        );
        let text = tokenizer.decode(&res.tokens);
        (text, res, query_pos)
    }

    /// Continues generation from the current warm recurrent state without resetting.
    #[allow(clippy::too_many_arguments)]
    pub fn generate_continuing(
        &mut self,
        prompt_tokens: &[u32],
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        query_pos: [f64; 4],
        viewer_scope: ScopeLevel,
    ) -> GenerationResult {
        let mut last_out = None;
        let mut max_void = 0.0_f32;
        let mut halted = false;

        for &tok in prompt_tokens {
            let out = self.step_token(tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            last_out = Some(out);
        }

        let mut generated = Vec::with_capacity(max_new_tokens);
        for _ in 0..max_new_tokens {
            let next_tok = match &last_out {
                Some(out) => self.sample_token(&out.logits, temperature, top_k),
                None => 0,
            };
            generated.push(next_tok);
            let out = self.step_token(next_tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            if out.standing_wave_halted {
                halted = true;
                break;
            }
            last_out = Some(out);
        }

        GenerationResult {
            tokens: generated,
            halted_by_nodens: halted,
            max_void_penalty: max_void,
        }
    }

    /// Continues pure-Rust text generation from the current warm recurrent state.
    #[allow(clippy::too_many_arguments)]
    pub fn generate_text_continuing(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
    ) -> (String, GenerationResult, [f64; 4]) {
        self.generate_text_continuing_guided(
            tokenizer,
            prompt,
            max_new_tokens,
            temperature,
            top_k,
            atlas,
            viewer_scope,
            GenerationConstraints::default(),
        )
    }

    /// Continues pure-Rust text generation with optional diegetic logit masking,
    /// repetition penalty, and Context Region steering vector guidance.
    /// Also returns `(prompt_mean_latent, gen_mean_latent)` for Context Region verification.
    #[allow(clippy::too_many_arguments)]
    pub fn generate_text_continuing_guided(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        constraints: GenerationConstraints<'_>,
    ) -> (String, GenerationResult, [f64; 4]) {
        let (text, res, qpos, _gen_lat) = self.generate_text_continuing_guided_with_latent(
            tokenizer,
            prompt,
            max_new_tokens,
            temperature,
            top_k,
            atlas,
            viewer_scope,
            constraints,
        );
        (text, res, qpos)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn generate_text_continuing_guided_with_latent(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        constraints: GenerationConstraints<'_>,
    ) -> (String, GenerationResult, [f64; 4], Vec<f32>) {
        let prompt_tokens = tokenizer.encode(prompt);
        let query_pos = atlas
            .map(|a| {
                crate::atlas_loader::estimate_query_pos_from_tokens(a, &prompt_tokens, viewer_scope)
            })
            .unwrap_or([0.0; 4]);
        let d = self.checkpoint.d_ssm as usize;
        let mut last_out = None;
        let mut max_void = 0.0_f32;
        let mut halted = false;

        for &tok in &prompt_tokens {
            let out = self.step_token(tok, atlas, query_pos, viewer_scope, 0.0);
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            last_out = Some(out);
        }

        let mut generated = Vec::with_capacity(max_new_tokens);
        let mut gen_lat_sum = vec![0.0_f32; d];
        let mut gen_lat_cnt = 0usize;
        let repeat_pen = if constraints.repeat_penalty > 1.0 {
            constraints.repeat_penalty
        } else {
            1.0
        };

        for _ in 0..max_new_tokens {
            let next_tok = match &mut last_out {
                Some(out) => {
                    if let Some(mask) = constraints.forbidden_token_mask {
                        for (i, &banned) in mask.iter().enumerate() {
                            if banned && i < out.logits.len() {
                                out.logits[i] = f32::NEG_INFINITY;
                            }
                        }
                    }
                    if repeat_pen > 1.0 {
                        let start = generated.len().saturating_sub(32);
                        for &prev in &generated[start..] {
                            let idx = prev as usize;
                            if idx < out.logits.len() && out.logits[idx].is_finite() {
                                if out.logits[idx] > 0.0 {
                                    out.logits[idx] /= repeat_pen;
                                } else {
                                    out.logits[idx] *= repeat_pen;
                                }
                            }
                        }
                    }
                    self.sample_token(&out.logits, temperature, top_k)
                }
                None => 0,
            };
            if tokenizer.eos_id() == Some(next_tok) {
                break;
            }
            generated.push(next_tok);
            let mut out = self.step_token(next_tok, atlas, query_pos, viewer_scope, 0.0);
            for i in 0..d {
                gen_lat_sum[i] += self.last_latent_y[i];
            }
            gen_lat_cnt += 1;
            if constraints.steering_gain > 0.0 {
                if let Some(sv) = constraints.context_steering_vec {
                    let g = constraints.steering_gain.clamp(0.0, 0.35);
                    let mut bias = vec![0.0_f32; d];
                    for i in 0..d.min(sv.len()) {
                        bias[i] = g * sv[i];
                    }
                    out.logits = self.compute_steered_logits(&bias, out.void_penalty);
                }
            }
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }
            if out.standing_wave_halted {
                halted = true;
                break;
            }
            last_out = Some(out);
        }
        if gen_lat_cnt > 0 {
            let inv = 1.0 / (gen_lat_cnt as f32);
            for v in &mut gen_lat_sum {
                *v *= inv;
            }
        }
        let text = tokenizer.decode(&generated);
        (
            text,
            GenerationResult {
                tokens: generated,
                halted_by_nodens: halted,
                max_void_penalty: max_void,
            },
            query_pos,
            gen_lat_sum,
        )
    }

    /// Stage 1 of the separated pipeline: ingests `prompt` into the current warm (or reset)
    /// engine state, computes its unit-normalized `prompt_latent_sig`, and packs a canonical
    /// 256-byte `GelePacket`.
    pub fn ingest_prompt_to_gele(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        prompt: &str,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        ckpt_crc32: u32,
        atlas_rev: u32,
    ) -> IngestedPromptGele {
        let prompt_tokens = tokenizer.encode(prompt);
        let input_pos_4d = atlas
            .map(|a| {
                crate::atlas_loader::estimate_query_pos_from_tokens(a, &prompt_tokens, viewer_scope)
            })
            .unwrap_or([0.0; 4]);
        let d = self.checkpoint.d_ssm as usize;
        let mut lat_sum = vec![0.0_f32; d];
        for &tok in &prompt_tokens {
            let _ = self.step_token(tok, atlas, input_pos_4d, viewer_scope, 0.0);
            for i in 0..d {
                lat_sum[i] += self.last_latent_y[i];
            }
        }
        let norm = lat_sum.iter().map(|&v| v * v).sum::<f32>().sqrt();
        if norm > 1e-6 {
            let inv = 1.0 / norm;
            for v in &mut lat_sum {
                *v *= inv;
            }
        }
        let prefilled_state = self.capture_state();
        let key = crate::engram_cache::EngramCacheKey::new(&prompt_tokens, ckpt_crc32, atlas_rev);
        let packet = crate::engram_cache::pack_state_to_gele(
            &prefilled_state,
            key,
            key.prefix_hash,
            [0.0; 4],
            1.0,
            0.95,
        );
        let (up_trace, upthink_plan, contrastive_plan_sig, downthink_bias) =
            self.run_upthink_cycles(&self.last_latent_y, None, 0.0, key.prefix_hash);
        // Freeze Input latent summary + Upthink trace into Dedicated Output-to-Input Cross-Attn memory
        let mut xattn_mem = Vec::with_capacity(1 + up_trace.len());
        xattn_mem.push(lat_sum.clone());
        xattn_mem.extend(up_trace);
        self.set_cross_attn_memory(&xattn_mem);
        IngestedPromptGele {
            prompt_tokens,
            input_pos_4d,
            prompt_latent_sig: lat_sum,
            upthink_plan,
            contrastive_plan_sig,
            downthink_bias,
            packet,
            prefilled_state,
        }
    }

    /// Stage 2 of the separated pipeline: processes the ingested `GelePacket` against the
    /// `PortolanSplatAtlas` to wake top-3 Input Portolans and construct a Context Region frame.
    pub fn process_gele_against_portolans(
        ingested: &IngestedPromptGele,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        radius_4d: f32,
    ) -> PortolanContextFrame {
        let mut woken_input_portolans = Vec::new();
        let mut void_penalty = 0.0_f32;
        let mut steering_vec = ingested.prompt_latent_sig.clone();

        if let Some(a) = atlas {
            void_penalty = a.void_repulsion_penalty(ingested.input_pos_4d);
            let mut candidates = crate::atlas_loader::retrieve_top_anchors(
                a,
                ingested.input_pos_4d,
                viewer_scope,
                8,
            );
            candidates.sort_by(|a0, b0| {
                let a_support = a.edge_wake_support(a0.0, viewer_scope)
                    + a.velocity_wake_support(a0.0, ingested.input_pos_4d, viewer_scope);
                let b_support = a.edge_wake_support(b0.0, viewer_scope)
                    + a.velocity_wake_support(b0.0, ingested.input_pos_4d, viewer_scope);
                let a_rank = a0.2 / (1.0 + f64::from(a_support));
                let b_rank = b0.2 / (1.0 + f64::from(b_support));
                a_rank.total_cmp(&b_rank)
            });
            for (pid, name, dist) in candidates.into_iter().take(3) {
                woken_input_portolans.push(WokenPortolan {
                    portolan_id: pid,
                    name,
                    distance: dist as f32,
                    hit_step: 0,
                    role: "input",
                });
            }
            let region_eval = a.evaluate_context_region(
                ingested.input_pos_4d,
                &ingested.prompt_latent_sig,
                viewer_scope,
            );
            if region_eval.matched_regions > 0 && !region_eval.steering_vec.is_empty() {
                for i in 0..steering_vec.len().min(region_eval.steering_vec.len()) {
                    steering_vec[i] = 0.7 * steering_vec[i] + 0.3 * region_eval.steering_vec[i];
                }
                let n = steering_vec.iter().map(|&v| v * v).sum::<f32>().sqrt();
                if n > 1e-6 {
                    for v in &mut steering_vec {
                        *v /= n;
                    }
                }
                let mut edge_scope_rejections = 0usize;
                let mut polarity_conflict_mass = 0.0_f32;
                for (&splat_id, splat) in &a.splats {
                    if !matches!(
                        splat.kind,
                        t13_grace_memory::StructuralSplatKind::Edge { .. }
                    ) {
                        continue;
                    }
                    if let Some(decision) =
                        a.edge_transfer_decision(splat_id, viewer_scope, 1.0, 1.0)
                    {
                        if !decision.allowed && decision.conflict == 0.0 {
                            edge_scope_rejections += 1;
                        }
                        polarity_conflict_mass += decision.conflict;
                    }
                }
                return PortolanContextFrame {
                    woken_input_portolans,
                    context_coords_4d: ingested.input_pos_4d,
                    context_radius_4d: radius_4d,
                    context_steering_vec: steering_vec,
                    contrastive_target_sig: ingested.contrastive_plan_sig.clone(),
                    void_penalty,
                    region_miss: a.contains_context_regions() && region_eval.matched_regions == 0,
                    edge_scope_rejections,
                    polarity_conflict_mass,
                };
            }
        }

        PortolanContextFrame {
            woken_input_portolans,
            context_coords_4d: ingested.input_pos_4d,
            context_radius_4d: radius_4d,
            context_steering_vec: steering_vec,
            contrastive_target_sig: ingested.contrastive_plan_sig.clone(),
            void_penalty,
            region_miss: false,
            edge_scope_rejections: 0,
            polarity_conflict_mass: 0.0,
        }
    }

    /// Stage 3 of the separated pipeline: unwinds output tokens from the ingested state
    /// while dynamically waking Output Portolans hit during generation (every 4 tokens + final)
    /// and validating the final trajectory against the prompt's Context Region.
    #[allow(clippy::too_many_arguments)]
    pub fn unwind_with_live_portolan_waking(
        &mut self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        ingested: &IngestedPromptGele,
        frame: &PortolanContextFrame,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        constraints: GenerationConstraints<'_>,
        min_context_cos: f32,
    ) -> UnwindPipelineResult {
        let _ = self.restore_state(&ingested.prefilled_state);
        let prev_loops = self.runtime_inference_loops;
        self.runtime_inference_loops = constraints.inference_loops.clamp(1, 4);
        let d = self.checkpoint.d_ssm as usize;
        let mut cur_pos_4d = ingested.input_pos_4d;
        let mut woken_output_portolans: Vec<WokenPortolan> = Vec::new();
        let mut seen_out: Vec<u64> = frame
            .woken_input_portolans
            .iter()
            .map(|w| w.portolan_id)
            .collect();
        let mut generated = Vec::with_capacity(max_new_tokens);
        let mut gen_lat_sum = vec![0.0_f32; d];
        let mut max_void = frame.void_penalty;
        let mut halted = false;
        let mut stopped_by_eos = false;
        let mut prob_sum = 0.0_f32;
        let eos_id = tokenizer.eos_id();
        let repeat_pen = if constraints.repeat_penalty > 1.0 {
            constraints.repeat_penalty
        } else {
            1.0
        };
        let mut combined_bias = vec![0.0_f32; d];
        let g_steer = constraints.steering_gain.clamp(0.0, 0.35);
        for i in 0..d {
            let dt = ingested.downthink_bias.get(i).copied().unwrap_or(0.0);
            let st = if g_steer > 0.0 {
                g_steer * frame.context_steering_vec.get(i).copied().unwrap_or(0.0)
            } else {
                0.0
            };
            combined_bias[i] = dt + st;
        }
        let has_bias = combined_bias.iter().any(|&v| v.abs() > 1e-6);

        // Produce first output logits from last prompt token state
        let mut last_logits = if self.has_upthink() && ingested.upthink_plan.len() >= d {
            let shallow_bias = &ingested.prompt_latent_sig;
            let raw_cols: Vec<Vec<f64>> = vec![
                shallow_bias.iter().take(d).map(|&v| v as f64).collect(),
                ingested
                    .upthink_plan
                    .iter()
                    .take(d)
                    .map(|&v| v as f64)
                    .collect(),
            ];
            let g_frame = t13_grace_algebra::GrassmannFrame::from_columns(&raw_cols, 2.min(d));
            self.compute_boosted_logits(
                shallow_bias,
                &combined_bias,
                Some(&g_frame),
                None,
                0.0,
                frame.void_penalty,
                0.25,
                0.05,
                1.0,
            )
        } else {
            self.compute_steered_logits(&combined_bias, frame.void_penalty)
        };

        for step in 0..max_new_tokens {
            if let Some(mask) = constraints.forbidden_token_mask {
                for (i, &banned) in mask.iter().enumerate() {
                    if banned && i < last_logits.len() {
                        last_logits[i] = f32::NEG_INFINITY;
                    }
                }
            }
            if repeat_pen > 1.0 {
                let start = generated.len().saturating_sub(32);
                for &prev in &generated[start..] {
                    let idx = prev as usize;
                    if idx < last_logits.len() && last_logits[idx].is_finite() {
                        if last_logits[idx] > 0.0 {
                            last_logits[idx] /= repeat_pen;
                        } else {
                            last_logits[idx] *= repeat_pen;
                        }
                    }
                }
            }
            if constraints.cfg_guidance_scale > 0.0 {
                let mut sum_l = 0.0_f64;
                let mut cnt_l = 0usize;
                for &v in &last_logits {
                    if v.is_finite() {
                        sum_l += v as f64;
                        cnt_l += 1;
                    }
                }
                if cnt_l > 0 {
                    let mean_l = (sum_l / (cnt_l as f64)) as f32;
                    let g = constraints.cfg_guidance_scale.clamp(0.0, 1.0);
                    for v in &mut last_logits {
                        if v.is_finite() {
                            *v += g * (*v - mean_l);
                        }
                    }
                }
            }
            let next_tok = self.sample_token_filtered(
                &last_logits,
                temperature,
                top_k,
                constraints.top_p,
                constraints.min_p,
            );
            if eos_id == Some(next_tok) {
                stopped_by_eos = true;
                break;
            }
            // Track sampled token probability for energy scoring
            {
                let mut max_l = f32::NEG_INFINITY;
                for &v in &last_logits {
                    if v.is_finite() && v > max_l {
                        max_l = v;
                    }
                }
                if max_l.is_finite() {
                    let mut denom = 0.0_f32;
                    for &v in &last_logits {
                        if v.is_finite() {
                            denom += (v - max_l).exp();
                        }
                    }
                    let chosen = last_logits.get(next_tok as usize).copied().unwrap_or(max_l);
                    if denom > 1e-8 && chosen.is_finite() {
                        prob_sum += ((chosen - max_l).exp() / denom).clamp(0.0, 1.0);
                    }
                }
            }
            generated.push(next_tok);

            let out = self.step_token(next_tok, atlas, cur_pos_4d, viewer_scope, 0.0);
            // Accumulate the unsteered latent so Context Region verification is honest
            for i in 0..d {
                gen_lat_sum[i] += self.last_latent_y[i];
            }
            if out.void_penalty > max_void {
                max_void = out.void_penalty;
            }

            // Dynamically wake Output Portolans hit every 4 tokens (and on final token)
            if let Some(a) = atlas {
                if (step + 1) % 4 == 0 || step + 1 == max_new_tokens {
                    let win_start = generated.len().saturating_sub(8);
                    let win_pos = crate::atlas_loader::estimate_query_pos_from_tokens(
                        a,
                        &generated[win_start..],
                        viewer_scope,
                    );
                    for k in 0..4 {
                        cur_pos_4d[k] = 0.5 * cur_pos_4d[k] + 0.5 * win_pos[k];
                    }
                    for (pid, name, dist) in
                        crate::atlas_loader::retrieve_top_anchors(a, cur_pos_4d, viewer_scope, 2)
                    {
                        if !seen_out.contains(&pid) {
                            seen_out.push(pid);
                            woken_output_portolans.push(WokenPortolan {
                                portolan_id: pid,
                                name,
                                distance: dist as f32,
                                hit_step: step + 1,
                                role: "output",
                            });
                        }
                    }
                }
            }

            if out.standing_wave_halted {
                halted = true;
                break;
            }
            last_logits = if has_bias {
                self.compute_steered_logits(&combined_bias, out.void_penalty)
            } else {
                out.logits
            };
        }

        self.runtime_inference_loops = prev_loops;
        if !generated.is_empty() {
            let inv = 1.0 / (generated.len() as f32);
            for v in &mut gen_lat_sum {
                *v *= inv;
            }
        }
        let mut context_eval = t13_grace_memory::evaluate_ephemeral_context_region(
            frame.context_coords_4d,
            frame.context_radius_4d,
            &frame.contrastive_target_sig,
            min_context_cos,
            cur_pos_4d,
            &self.project_contrastive_answer(&gen_lat_sum),
        );
        let hit_void_splat = max_void >= 0.5;
        let novel_plateau = !hit_void_splat
            && context_eval.min_distance_4d > frame.context_radius_4d
            && context_eval.max_cosine >= min_context_cos;
        if novel_plateau {
            // Entering unmapped manifold space without hitting a Void Splat while staying
            // semantically aligned is a new cognitive plateau, not an error.
            context_eval.in_region = true;
        }
        if hit_void_splat {
            context_eval.in_region = false;
        }
        let mean_token_prob = if !generated.is_empty() {
            prob_sum / (generated.len() as f32)
        } else {
            0.0
        };
        let repeat_ratio = if generated.len() >= 3 {
            let mut seen = std::collections::HashSet::new();
            let total = generated.len() - 2;
            for w in generated.windows(3) {
                seen.insert((w[0], w[1], w[2]));
            }
            1.0 - (seen.len() as f32 / total as f32)
        } else {
            0.0
        };
        let text = tokenizer.decode(&generated);
        UnwindPipelineResult {
            text,
            generation: GenerationResult {
                tokens: generated,
                halted_by_nodens: halted,
                max_void_penalty: max_void,
            },
            gen_latent_sig: gen_lat_sum,
            final_pos_4d: cur_pos_4d,
            woken_output_portolans,
            context_eval,
            mean_token_prob,
            repeat_ratio,
            hit_void_splat,
            novel_plateau,
            stopped_by_eos,
            upthink_steps: self.checkpoint.upthink_steps,
            contrastive_space: self.has_upthink(),
        }
    }

    /// Returns the pair of micro-experts with the highest Jaccard co-firing overlap
    /// `(expert_a, expert_b, jaccard)` for continual fusion candidate detection.
    pub fn top_cofiring_expert_pair(&self) -> Option<(usize, usize, f32)> {
        let ne = self.expert_activations.len();
        if ne < 2 || self.expert_cofire_matrix.len() < ne * ne {
            return None;
        }
        let mut best: Option<(usize, usize, f32)> = None;
        for i in 0..ne {
            let ai = self.expert_activations[i];
            if ai == 0 {
                continue;
            }
            for j in (i + 1)..ne {
                let aj = self.expert_activations[j];
                let co = self.expert_cofire_matrix[i * ne + j];
                if co == 0 || aj == 0 {
                    continue;
                }
                let union = (ai + aj).saturating_sub(co).max(1) as f32;
                let jaccard = (co as f32) / union;
                if best.map(|b| jaccard > b.2).unwrap_or(true) {
                    best = Some((i, j, jaccard));
                }
            }
        }
        best
    }

    /// Evaluates the 4-part active answer verifier on a single branch result.
    fn verify_branch_output(
        res: &UnwindPipelineResult,
        diegetic_check: bool,
    ) -> (bool, Vec<String>) {
        let mut reasons = Vec::new();
        if !res.context_eval.in_region {
            reasons.push("out_of_context_region".to_string());
        }
        if res.hit_void_splat || res.generation.max_void_penalty >= 0.5 {
            reasons.push("hit_void_splat".to_string());
        }
        let term_ok = if diegetic_check {
            t13_grace_core::validate_diegetic_text(&res.text).is_ok()
        } else {
            t13_grace_core::validate_t13_terminology(&res.text).is_ok()
        };
        if !term_ok {
            reasons.push("terminology_violation".to_string());
        }
        if res.repeat_ratio > 0.35 {
            reasons.push("repetition_loop".to_string());
        }
        (reasons.is_empty(), reasons)
    }

    /// Adaptive multi-loop parallel Upthink & verification pipeline:
    /// runs `branch_count` (`1..=8`) temperature-jittered workers per loop via
    /// `std::thread::scope` + `fork_branch_worker`, checks each output against
    /// the Context Region, Void Portolans, diegetic/terminology rules, and
    /// repetition bounds, and either stops early (`FirstValid` / `HoneUntilConverged`)
    /// or feeds back a refined consensus plan / contrastive repulsion nudge.
    #[allow(clippy::too_many_arguments)]
    pub fn run_adaptive_parallel_pipeline(
        &self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        ingested: &IngestedPromptGele,
        frame: &PortolanContextFrame,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        constraints: GenerationConstraints<'_>,
        cfg: &AdaptiveLoopConfig,
    ) -> ParallelPipelineOutcome {
        let count = cfg.branch_count.clamp(1, 8);
        let max_loops = cfg.max_loops.clamp(1, 6);
        let d = self.checkpoint.d_ssm as usize;

        let mut seed_h = if ingested.upthink_plan.len() >= d {
            ingested.upthink_plan[..d].to_vec()
        } else {
            ingested.prefilled_state.last_latent_y.clone()
        };
        let mut cur_temp = temperature.clamp(0.0, 2.5);
        let mut cur_pattern = cfg.thought_pattern;
        let mut synaptic_misfire = false;
        let mut cur_upthink_steps = cfg
            .upthink_steps_override
            .unwrap_or_else(|| self.checkpoint.upthink_steps.max(2));
        let mut cur_upthink_temp_var = cfg.upthink_temp_var.max(0.0);
        if matches!(
            cur_pattern,
            ThoughtPattern::Divergent | ThoughtPattern::Intuitive
        ) {
            cur_upthink_temp_var = cur_upthink_temp_var.max(0.14);
        } else if cur_pattern == ThoughtPattern::Cyclical {
            cur_upthink_steps = cur_upthink_steps.max(5);
        }
        let mut escalated = false;
        let mut cur_constraints = constraints;
        let mut energy_history: Vec<f32> = Vec::with_capacity(max_loops as usize);
        let mut prev_best_energy = f32::NEG_INFINITY;
        let mut last_best_res: Option<UnwindPipelineResult> = None;
        let mut last_best_idx: usize = 0;
        let mut last_summaries: Vec<ParallelBranchSummary> = Vec::new();
        let mut last_verified = false;
        let mut last_reasons: Vec<String> = Vec::new();
        let mut aggregated_gele_hex: Option<String> = None;
        let mut stop_reason = "max_loops_reached".to_string();
        let mut loops_executed = 0u32;

        for loop_idx in 0..max_loops {
            loops_executed = loop_idx + 1;
            let loop_seed = cfg
                .base_seed
                .wrapping_add((loop_idx as u64).wrapping_mul(0xD1B5_4A32_D192_ED03));
            let base_jit_scale = 1.0 / (1.0 + 0.35 * (loop_idx as f32));

            let branch_outputs: Vec<(
                UnwindPipelineResult,
                bool,
                Vec<String>,
                f32,
                f32,
                Vec<f32>,
                Vec<f32>,
                String,
            )> = std::thread::scope(|scope| {
                let mut handles = Vec::with_capacity(count);
                for idx in 0..count {
                    let temp_var = if count > 1 {
                        (idx as f32) * cur_upthink_temp_var * base_jit_scale
                    } else {
                        0.0
                    };
                    let branch_temp = (cur_temp + temp_var).clamp(0.0, 2.5);
                    let branch_seed = loop_seed
                        .wrapping_add((idx as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15));
                    let seed_h_ref = &seed_h;
                    let upthink_steps_override =
                        if loop_idx == 0 && !escalated && cfg.upthink_steps_override == Some(0) {
                            Some(0)
                        } else {
                            Some(cur_upthink_steps)
                        };
                    let mut worker = self.fork_branch_worker(branch_seed);
                    let mut branch_ingested = ingested.clone();
                    handles.push(scope.spawn(move || {
                        let (up_trace, up_plan, c_plan, dt_bias) = worker.run_upthink_cycles(
                            seed_h_ref,
                            upthink_steps_override,
                            temp_var,
                            branch_seed,
                        );
                        let mut xattn_mem = Vec::with_capacity(1 + up_trace.len());
                        xattn_mem.push(branch_ingested.prompt_latent_sig.clone());
                        xattn_mem.extend(up_trace);
                        worker.set_cross_attn_memory(&xattn_mem);
                        branch_ingested.upthink_plan = up_plan.clone();
                        branch_ingested.contrastive_plan_sig = c_plan;
                        branch_ingested.downthink_bias = dt_bias.clone();

                        let branch_key = crate::engram_cache::EngramCacheKey::new(
                            &branch_ingested.prompt_tokens,
                            0,
                            0,
                        );
                        let branch_pkt = crate::engram_cache::pack_state_to_gele(
                            &branch_ingested.prefilled_state,
                            branch_key,
                            branch_seed,
                            [temp_var, loop_idx as f32, idx as f32, 0.0],
                            1.0,
                            0.95,
                        );
                        let gele_hex = crate::engram_cache::gele_to_hex(&branch_pkt);

                        let res = worker.unwind_with_live_portolan_waking(
                            tokenizer,
                            &branch_ingested,
                            frame,
                            max_new_tokens,
                            branch_temp,
                            top_k,
                            atlas,
                            viewer_scope,
                            cur_constraints,
                            cfg.min_context_cos,
                        );
                        let (ok, reasons) = Self::verify_branch_output(&res, cfg.diegetic_check);
                        let energy = composite_manifold_energy(&res);
                        (
                            res, ok, reasons, energy, temp_var, up_plan, dt_bias, gele_hex,
                        )
                    }));
                }
                handles
                    .into_iter()
                    .map(|h| h.join().expect("parallel upthink branch panicked"))
                    .collect()
            });

            // Compute Boltzmann weights across branches
            let mut max_e = f32::NEG_INFINITY;
            for b in &branch_outputs {
                if b.3 > max_e {
                    max_e = b.3;
                }
            }
            let mut exp_w = Vec::with_capacity(count);
            let mut sum_w = 0.0_f32;
            for b in &branch_outputs {
                let w = ((b.3 - max_e) * 4.0).exp();
                exp_w.push(w);
                sum_w += w;
            }
            let inv_sum_w = 1.0 / sum_w.max(1e-8);

            // Pick best branch: prefer verified branches over rejected ones
            let any_valid = branch_outputs.iter().any(|b| b.1);
            let mut best_idx = 0usize;
            let mut best_score = f32::NEG_INFINITY;
            for (i, b) in branch_outputs.iter().enumerate() {
                let eligible = if any_valid { b.1 } else { true };
                if eligible && b.3 > best_score {
                    best_score = b.3;
                    best_idx = i;
                }
            }
            let loop_best_energy = branch_outputs[best_idx].3;
            energy_history.push(loop_best_energy);

            let summaries: Vec<ParallelBranchSummary> = branch_outputs
                .iter()
                .enumerate()
                .map(|(i, b)| ParallelBranchSummary {
                    branch_index: i,
                    temp_variance: b.4,
                    gele_hex: b.7.clone(),
                    manifold_energy: b.3,
                    context_cosine: b.0.context_eval.max_cosine,
                    in_context_region: b.0.context_eval.in_region,
                    hit_void_splat: b.0.hit_void_splat,
                    novel_plateau: b.0.novel_plateau,
                    weight: exp_w[i] * inv_sum_w,
                })
                .collect();

            // Build consensus GelePacket if in AggregateConsensus mode with valid branches
            if cfg.branch_mode == BranchCombineMode::AggregateConsensus && any_valid {
                let mut valid_w_sum = 0.0_f32;
                let mut cons_plan = vec![0.0_f32; d];
                for (i, b) in branch_outputs.iter().enumerate() {
                    if b.1 {
                        let w = exp_w[i];
                        valid_w_sum += w;
                        for j in 0..d.min(b.5.len()) {
                            cons_plan[j] += w * b.5[j];
                        }
                    }
                }
                if valid_w_sum > 1e-8 {
                    let inv = 1.0 / valid_w_sum;
                    for v in &mut cons_plan {
                        *v *= inv;
                    }
                    let mut cons_state = ingested.prefilled_state.clone();
                    cons_state.last_latent_y = cons_plan.clone();
                    let cons_key =
                        crate::engram_cache::EngramCacheKey::new(&ingested.prompt_tokens, 0, 0);
                    let cons_pkt = crate::engram_cache::pack_state_to_gele(
                        &cons_state,
                        cons_key,
                        loop_seed,
                        [loop_best_energy, loops_executed as f32, count as f32, 1.0],
                        1.0,
                        0.95,
                    );
                    aggregated_gele_hex = Some(crate::engram_cache::gele_to_hex(&cons_pkt));
                    seed_h = cons_plan;
                }
            }

            let best_out = &branch_outputs[best_idx];
            last_best_idx = best_idx;
            last_verified = best_out.1;
            last_reasons = best_out.2.clone();
            last_best_res = Some(best_out.0.clone());
            last_summaries = summaries;

            // Adaptive stopping checks
            if max_loops <= 1 {
                stop_reason = "single_pass".to_string();
                break;
            }
            if any_valid && cfg.loop_policy == AdaptiveLoopPolicy::FirstValid {
                stop_reason = "first_valid".to_string();
                break;
            }
            if any_valid
                && loop_idx > 0
                && cfg.loop_policy == AdaptiveLoopPolicy::HoneUntilConverged
                && loop_best_energy <= prev_best_energy + cfg.energy_tolerance
            {
                stop_reason = "converged".to_string();
                break;
            }

            prev_best_energy = loop_best_energy;
            if any_valid {
                // Hone-in: tighten sampling temperature and nudge steering/CFG gently
                if cfg.branch_mode == BranchCombineMode::SelectBest && best_out.5.len() >= d {
                    seed_h = best_out.5[..d].to_vec();
                }
                cur_temp = (cur_temp * 0.78).max(0.10);
                cur_constraints.steering_gain = (cur_constraints.steering_gain + 0.04).min(0.30);
                cur_constraints.cfg_guidance_scale =
                    (cur_constraints.cfg_guidance_scale + 0.10).min(0.55);
            } else {
                // Rejection feedback: repulse from failed output vector toward context steering
                let failed_lat = &best_out.0.gen_latent_sig;
                for i in 0..d {
                    let f = failed_lat.get(i).copied().unwrap_or(0.0);
                    let s = frame.context_steering_vec.get(i).copied().unwrap_or(0.0);
                    seed_h[i] = seed_h[i] - 0.15 * f + 0.15 * s;
                }
                let n = seed_h.iter().map(|&v| v * v).sum::<f32>().sqrt();
                if n > 1e-6 {
                    for v in &mut seed_h {
                        *v /= n;
                    }
                }
                cur_constraints.steering_gain = (cur_constraints.steering_gain + 0.06).min(0.32);
                cur_constraints.cfg_guidance_scale =
                    (cur_constraints.cfg_guidance_scale + 0.12).min(0.60);
                if cfg.auto_escalate {
                    escalated = true;
                    cur_pattern = cur_pattern.escalate();
                    cur_temp = (cur_temp + 0.18).min(1.65);
                    cur_upthink_temp_var = (cur_upthink_temp_var + 0.06).min(0.35);
                    cur_upthink_steps = (cur_upthink_steps + 2).min(8);
                    cur_constraints.inference_loops = (cur_constraints.inference_loops + 1).min(3);
                }
                if cfg.misfire_prob > 0.0 {
                    let r_u01 = ((loop_seed >> 40) as f32) / ((1u32 << 24) as f32);
                    if r_u01 < cfg.misfire_prob {
                        synaptic_misfire = true;
                    }
                }
            }
        }

        let final_res = last_best_res.expect("at least one loop executed");
        let novel_plateau_discovered = final_res.novel_plateau;
        ParallelPipelineOutcome {
            result: final_res,
            best_branch_index: last_best_idx,
            branches: last_summaries,
            loops_executed,
            verified: last_verified,
            stop_reason,
            rejection_reasons: last_reasons,
            energy_history,
            aggregated_gele_hex,
            escalated,
            final_temperature: cur_temp,
            final_upthink_steps: cur_upthink_steps,
            final_inference_loops: cur_constraints.inference_loops,
            final_upthink_temp_var: cur_upthink_temp_var,
            novel_plateau_discovered,
            final_thought_pattern: cur_pattern,
            synaptic_misfire,
        }
    }

    /// Runs `branch_count` (`1..=8`) temperature-jittered GELE upthink branches in parallel
    /// via `std::thread::scope` and `fork_branch_worker`, then selects the highest-energy
    /// branch (`"best"`) or averages their consensus (`"aggregate"`).
    #[allow(clippy::too_many_arguments)]
    pub fn run_parallel_upthink_branches(
        &self,
        tokenizer: &crate::bpe::GraceBpeTokenizer,
        ingested: &IngestedPromptGele,
        frame: &PortolanContextFrame,
        max_new_tokens: usize,
        temperature: f32,
        top_k: usize,
        atlas: Option<&PortolanSplatAtlas>,
        viewer_scope: ScopeLevel,
        constraints: GenerationConstraints<'_>,
        min_context_cos: f32,
        branch_count: usize,
        branch_mode: &str,
        base_seed: u64,
    ) -> (UnwindPipelineResult, usize, Vec<f32>) {
        let mode = if branch_mode.eq_ignore_ascii_case("aggregate")
            || branch_mode.eq_ignore_ascii_case("consensus")
        {
            BranchCombineMode::AggregateConsensus
        } else {
            BranchCombineMode::SelectBest
        };
        let cfg = AdaptiveLoopConfig {
            branch_count,
            branch_mode: mode,
            max_loops: 1,
            loop_policy: AdaptiveLoopPolicy::HoneUntilConverged,
            energy_tolerance: 0.015,
            min_context_cos,
            diegetic_check: true,
            base_seed,
            upthink_steps_override: None,
            upthink_temp_var: 0.08,
            auto_escalate: true,
            thought_pattern: ThoughtPattern::Linear,
            misfire_prob: 0.0,
            markov_cap: 0.50,
        };
        let outcome = self.run_adaptive_parallel_pipeline(
            tokenizer,
            ingested,
            frame,
            max_new_tokens,
            temperature,
            top_k,
            atlas,
            viewer_scope,
            constraints,
            &cfg,
        );
        let energies = outcome.branches.iter().map(|b| b.manifold_energy).collect();
        (outcome.result, outcome.best_branch_index, energies)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use t13_grace_memory::{
        CascadingReferentPyramid, PortolanChainAddress, PortolanFrameNode, SplatOriginKind,
        SplatProvenance, StructuralSplat, StructuralSplatKind,
    };

    #[test]
    fn deterministic_generation_responds_to_metric_and_void_splats() {
        let ckpt = GraceCheckpoint::deterministic_init(32, 4, 64, 2, 99);
        let mut e1 = GraceInferenceEngine::new(ckpt.clone(), 42).unwrap();
        let mut e2 = GraceInferenceEngine::new(ckpt.clone(), 42).unwrap();

        let g1 = e1.generate(&[1, 5, 9], 6, 0.7, 8, None, [0.0; 4], ScopeLevel::Player);
        let g2 = e2.generate(&[1, 5, 9], 6, 0.7, 8, None, [0.0; 4], ScopeLevel::Player);
        assert_eq!(g1.tokens, g2.tokens);
        assert!(!g1.halted_by_nodens);

        // Now attach a Portolan Atlas with a Metric Splat + Void Splat
        let mut atlas = PortolanSplatAtlas::new();
        atlas
            .insert_portolan(
                PortolanFrameNode {
                    portolan_id: 1,
                    shard_id: 0,
                    coords: [0.0; 4],
                    stacking_axis: 3,
                    shared_dim_id: 3,
                    chain_addr: PortolanChainAddress::default(),
                    neighbor_rings: vec![1],
                    pheromone_density: 1.0,
                    standing_wave_energy: 1.0,
                },
                None,
            )
            .unwrap();
        let mut mv = Multivector4D::ZERO;
        mv.blades[5] = 0.85; // e12 curvature
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 1,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::PureMetric {
                        multivector: mv,
                        curvature_constant: 1.0,
                        influence_radius: 2.0,
                        coords: [0.0; 4],
                        pyramid: CascadingReferentPyramid::encode_from_distances(&[1.0; 63], 15.0),
                    },
                    provenance: SplatProvenance {
                        creator: "test".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: "verified rule".into(),
                        verified_independently: true,
                        scope: ScopeLevel::Player,
                        content_tag: t13_grace_core::SplatContentTag::default(),

                        origin_kind: SplatOriginKind::Unknown,
                        source_ref: String::new(),
                        first_seen_step: 0,
                        context_hash: 0,
                    },
                },
                None,
            )
            .unwrap();
        atlas
            .promote_canonical_splat(
                StructuralSplat {
                    splat_id: 2,
                    shard_id: 0,
                    owner_portolan_id: 1,
                    kind: StructuralSplatKind::Void {
                        coords: [0.0; 4],
                        negative_opacity: 4.0,
                        radius: 2.0,
                    },
                    provenance: SplatProvenance {
                        creator: "firewall".into(),
                        policy_version: 1,
                        revision_id: 1,
                        parent_revision_id: 0,
                        evidence_summary: "forbidden zone".into(),
                        verified_independently: true,
                        scope: ScopeLevel::Public,
                        content_tag: t13_grace_core::SplatContentTag::default(),

                        origin_kind: SplatOriginKind::Unknown,
                        source_ref: String::new(),
                        first_seen_step: 0,
                        context_hash: 0,
                    },
                },
                None,
            )
            .unwrap();

        let mut e3 = GraceInferenceEngine::new(ckpt, 42).unwrap();
        let step_plain = e1.step_token(3, None, [0.0; 4], ScopeLevel::Player, 0.0);
        let step_atlas = e3.step_token(3, Some(&atlas), [0.0; 4], ScopeLevel::Player, 0.0);
        assert!(step_atlas.void_penalty > 3.9);
        assert_ne!(step_plain.logits, step_atlas.logits);
    }

    #[test]
    fn capture_restore_and_continuing_generation_are_bit_exact() {
        let ckpt = GraceCheckpoint::deterministic_init(32, 4, 64, 2, 77);
        let mut e_full = GraceInferenceEngine::new(ckpt.clone(), 123).unwrap();
        let mut e_split = GraceInferenceEngine::new(ckpt, 123).unwrap();

        let prefix = [1u32, 4, 7, 11];
        let cont = [2u32, 9];

        let _ = e_full.prefill_tokens(&prefix, None, [0.0; 4], ScopeLevel::Player);
        let out_full =
            e_full.generate_continuing(&cont, 6, 0.0, 1, None, [0.0; 4], ScopeLevel::Player);

        let _ = e_split.prefill_tokens(&prefix, None, [0.0; 4], ScopeLevel::Player);
        let snap = e_split.capture_state();
        e_split.reset_state();
        e_split.restore_state(&snap).unwrap();
        let out_split =
            e_split.generate_continuing(&cont, 6, 0.0, 1, None, [0.0; 4], ScopeLevel::Player);

        assert_eq!(out_full.tokens, out_split.tokens);
    }

    #[test]
    fn parallel_upthink_branches_select_best_energy() {
        let ckpt = GraceCheckpoint::deterministic_init(32, 4, 64, 2, 55);
        let tok_json = r#"{"model":{"vocab":{"<pad>":0,"<unk>":1,"<|endoftext|>":2,"A":3,"l":4,"c":5,"h":6,"e":7,"m":8,"i":9,"a":10," ":11,"g":12,"t":13},"merges":[]}}"#;
        let tok = crate::bpe::GraceBpeTokenizer::from_json_str(tok_json).unwrap();
        let mut engine = GraceInferenceEngine::new(ckpt, 7).unwrap();
        let ingested =
            engine.ingest_prompt_to_gele(&tok, "Alchemical gate", None, ScopeLevel::Player, 0, 0);
        let frame = GraceInferenceEngine::process_gele_against_portolans(
            &ingested,
            None,
            ScopeLevel::Player,
            4.0,
        );
        let (res, best_idx, energies) = engine.run_parallel_upthink_branches(
            &tok,
            &ingested,
            &frame,
            6,
            0.3,
            8,
            None,
            ScopeLevel::Player,
            GenerationConstraints::default(),
            0.25,
            3,
            "best",
            101,
        );
        assert_eq!(energies.len(), 3);
        assert!(best_idx < 3);
        assert!(!res.generation.tokens.is_empty());
    }

    #[test]
    fn adaptive_parallel_pipeline_reports_verification_and_consensus() {
        let ckpt = GraceCheckpoint::deterministic_init(32, 4, 64, 2, 66);
        let tok_json = r#"{"model":{"vocab":{"<pad>":0,"<unk>":1,"<|endoftext|>":2,"A":3,"l":4,"c":5,"h":6,"e":7,"m":8,"i":9,"a":10," ":11,"g":12,"t":13},"merges":[]}}"#;
        let tok = crate::bpe::GraceBpeTokenizer::from_json_str(tok_json).unwrap();
        let mut engine = GraceInferenceEngine::new(ckpt, 13).unwrap();
        let ingested =
            engine.ingest_prompt_to_gele(&tok, "Alchemical gate", None, ScopeLevel::Player, 0, 0);
        let frame = GraceInferenceEngine::process_gele_against_portolans(
            &ingested,
            None,
            ScopeLevel::Player,
            4.0,
        );

        let cfg_reject = AdaptiveLoopConfig {
            branch_count: 2,
            branch_mode: BranchCombineMode::AggregateConsensus,
            max_loops: 3,
            loop_policy: AdaptiveLoopPolicy::HoneUntilConverged,
            energy_tolerance: 0.015,
            min_context_cos: 0.9999,
            diegetic_check: true,
            base_seed: 202,
            upthink_steps_override: None,
            upthink_temp_var: 0.08,
            auto_escalate: true,
            thought_pattern: ThoughtPattern::Linear,
            misfire_prob: 0.0,
            markov_cap: 0.50,
        };
        let out_rej = engine.run_adaptive_parallel_pipeline(
            &tok,
            &ingested,
            &frame,
            6,
            0.3,
            8,
            None,
            ScopeLevel::Player,
            GenerationConstraints::default(),
            &cfg_reject,
        );
        assert_eq!(out_rej.loops_executed, 3);
        assert_eq!(out_rej.stop_reason, "max_loops_reached");
        assert!(!out_rej.verified);
        assert!(out_rej
            .rejection_reasons
            .iter()
            .any(|r| r == "out_of_context_region"));
        assert_eq!(out_rej.energy_history.len(), 3);
        assert_eq!(out_rej.branches.len(), 2);
        assert!(out_rej.escalated);
        assert!(out_rej.final_temperature > 0.3);
        assert!(out_rej.final_upthink_steps >= 4);
        assert!(out_rej.final_inference_loops >= 2);
        assert!(out_rej.final_upthink_temp_var > 0.08);

        let cfg_ok = AdaptiveLoopConfig {
            min_context_cos: -1.0,
            loop_policy: AdaptiveLoopPolicy::FirstValid,
            ..cfg_reject
        };
        let out_ok = engine.run_adaptive_parallel_pipeline(
            &tok,
            &ingested,
            &frame,
            6,
            0.3,
            8,
            None,
            ScopeLevel::Player,
            GenerationConstraints::default(),
            &cfg_ok,
        );
        assert_eq!(out_ok.loops_executed, 1);
        assert!(out_ok.verified);
        assert!(out_ok.rejection_reasons.is_empty());
        assert!(out_ok.aggregated_gele_hex.is_some());
        assert!(!out_ok.result.hit_void_splat);
    }

    #[test]
    fn void_named_portolan_without_void_splat_is_not_a_void_hit() {
        let ckpt = GraceCheckpoint::deterministic_init(32, 4, 64, 2, 71);
        let tok_json = r#"{"model":{"vocab":{"<pad>":0,"<unk>":1,"<|endoftext|>":2,"A":3,"l":4,"c":5,"h":6,"e":7,"m":8,"i":9,"a":10," ":11,"g":12,"t":13},"merges":[]}}"#;
        let tok = crate::bpe::GraceBpeTokenizer::from_json_str(tok_json).unwrap();
        let mut engine = GraceInferenceEngine::new(ckpt, 23).unwrap();
        let ingested =
            engine.ingest_prompt_to_gele(&tok, "Alchemical gate", None, ScopeLevel::Player, 0, 0);
        let mut frame = GraceInferenceEngine::process_gele_against_portolans(
            &ingested,
            None,
            ScopeLevel::Player,
            0.0,
        );
        frame.woken_input_portolans.push(WokenPortolan {
            portolan_id: 58,
            name: "void_nondiegetic_jargon".to_string(),
            distance: 0.5,
            hit_step: 0,
            role: "input",
        });
        let res = engine.unwind_with_live_portolan_waking(
            &tok,
            &ingested,
            &frame,
            6,
            0.2,
            8,
            None,
            ScopeLevel::Player,
            GenerationConstraints::default(),
            -1.0,
        );
        assert!(!res.hit_void_splat);
        assert!(res.context_eval.in_region);
    }

    #[test]
    fn thinking_effort_presets_and_filtered_sampling() {
        let (ut_min, loops_min, bc_min, ml_min, _, _, tv_min) =
            ThinkingEffort::Minimal.preset_params();
        assert_eq!((ut_min, loops_min, bc_min, ml_min), (Some(0), 1, 1, 1));
        assert_eq!(tv_min, 0.0);

        let (ut_xh, loops_xh, bc_xh, ml_xh, _, mode_xh, tv_xh) =
            ThinkingEffort::from_str_lossy("xhigh").preset_params();
        assert_eq!((ut_xh, loops_xh, bc_xh, ml_xh), (Some(8), 3, 6, 6));
        assert_eq!(mode_xh, BranchCombineMode::AggregateConsensus);
        assert!(tv_xh > 0.1);

        let ckpt = GraceCheckpoint::deterministic_init(16, 4, 32, 2, 19);
        let mut engine = GraceInferenceEngine::new(ckpt, 77).unwrap();
        // With min_p = 0.99, only the dominant token (index 3) survives
        let logits = vec![0.0_f32, 0.1, 0.2, 8.0, 0.0];
        let tok = engine.sample_token_filtered(&logits, 2.0, 5, 0.9, 0.99);
        assert_eq!(tok, 3);
    }

    #[test]
    fn thought_patterns_sparse_hd_upthink_and_cofire_matrix() {
        assert_eq!(ThoughtPattern::Linear.escalate(), ThoughtPattern::Parallel);
        assert_eq!(
            ThoughtPattern::Parallel.escalate(),
            ThoughtPattern::Divergent
        );
        assert_eq!(
            ThoughtPattern::Divergent.escalate(),
            ThoughtPattern::Intuitive
        );
        assert_eq!(
            ThoughtPattern::from_str_lossy("cyclical"),
            ThoughtPattern::Cyclical
        );

        let (proj, active_dims, total_dims) =
            sparse_hd_upthink_expand(&[1.0, 2.0, -1.0, 0.5], 8, 99);
        assert_eq!(proj.len(), 4);
        assert_eq!(active_dims, 8 * 4);
        assert_eq!(total_dims, 256 * 4);
        let norm = proj.iter().map(|&v| v * v).sum::<f32>().sqrt();
        assert!(norm <= 1.0 + 1e-4 && norm.is_finite());

        let ckpt = GraceCheckpoint::deterministic_init(16, 4, 32, 2, 19);
        let mut engine = GraceInferenceEngine::new(ckpt, 77).unwrap();
        engine.expert_activations = vec![10, 10, 5, 2];
        engine.expert_cofire_matrix = vec![0u64; 16];
        engine.expert_cofire_matrix[0 * 4 + 1] = 8;
        engine.expert_cofire_matrix[1 * 4 + 0] = 8;
        let (a, b, jac) = engine.top_cofiring_expert_pair().unwrap();
        assert_eq!((a, b), (0, 1));
        assert!((jac - (8.0 / 12.0)).abs() < 1e-5);
    }

    #[test]
    fn upthink_brackets_hyperdense_and_never_delete_expert_pool() {
        assert_eq!(UpthinkBracket::GRID_4X4.num_banks(), 16);
        assert_eq!(UpthinkBracket::GRID_8X8.num_banks(), 64);
        assert_eq!(UpthinkBracket::GRID_16X16.num_banks(), 256);
        assert_eq!(UpthinkBracket::GRID_32X32.num_banks(), 1024);
        assert_eq!(UpthinkBracket::GRID_64X64.num_banks(), 4096);
        assert_eq!(UpthinkBracket::GRID_128X128.num_banks(), 16384);
        assert_eq!(UpthinkBracket::GRID_256X256.num_banks(), 65536);
        assert_eq!(UpthinkBracket::GRID_256X256.grow_next().label(), "512x512");
        // Verify platform memory-budget cap stops growth cleanly
        let cap_side = UpthinkBracket::max_side_for_memory_budget(1024 * 1024, 384);
        assert!(cap_side >= 4 && cap_side <= 512);
        let capped = UpthinkBracket::from_side(cap_side).grow_next_within_budget(1024 * 1024, 384);
        assert_eq!(capped.side, cap_side);

        let mut ssm_bank = vec![0.0_f32; 4096];
        let (out_s, active_s, total_s) = upthink_ssm_bank_step(
            &[1.0, -0.5, 0.25, 0.75],
            &mut ssm_bank,
            UpthinkBracket::GRID_256X256,
            UpthinkDensity::Sparse,
            16,
            11,
        );
        assert_eq!(out_s.len(), 4);
        assert_eq!(active_s, 16 * 4);
        assert_eq!(total_s, 65536 * 4);

        let mut ssm_bank_128 = vec![0.0_f32; 16384];
        let (out_h128, active_h128, total_h128) = upthink_ssm_bank_step(
            &[1.0, -0.5, 0.25, 0.75],
            &mut ssm_bank_128,
            UpthinkBracket::GRID_128X128,
            UpthinkDensity::Hyperdense,
            32,
            7,
        );
        assert_eq!(out_h128.len(), 4);
        assert_eq!(active_h128, 16384);
        assert_eq!(total_h128, 16384 * 4);
        assert!(ssm_bank_128.iter().any(|&v| v.abs() > 1e-6));

        let mut ssm_bank_4 = vec![0.0_f32; 16];
        let (_, active_h4, total_h4) = upthink_ssm_bank_step(
            &[1.0, -0.5, 0.25, 0.75],
            &mut ssm_bank_4,
            UpthinkBracket::GRID_4X4,
            UpthinkDensity::Hyperdense,
            16,
            7,
        );
        assert_eq!(active_h4, 16);
        assert_eq!(total_h4, 16 * 4);

        let mut pool = NeverDeleteExpertPool::new(3);
        pool.register_expert(MicroExpertGenome {
            expert_id: 0,
            state: ExpertPoolState::Active,
            bracket: UpthinkBracket::GRID_16X16,
            density: UpthinkDensity::Sparse,
            bottleneck_dim: 64,
            fitness_score: 0.9,
            activations: 100,
            parents: vec![],
            routing_key: vec![1.0, 0.0, 0.0],
        });
        pool.register_expert(MicroExpertGenome {
            expert_id: 1,
            state: ExpertPoolState::Active,
            bracket: UpthinkBracket::GRID_128X128,
            density: UpthinkDensity::Hyperdense,
            bottleneck_dim: 128,
            fitness_score: 0.8,
            activations: 80,
            parents: vec![],
            routing_key: vec![0.8, 0.2, 0.0],
        });
        pool.register_expert(MicroExpertGenome {
            expert_id: 2,
            state: ExpertPoolState::Active,
            bracket: UpthinkBracket::GRID_4X4,
            density: UpthinkDensity::Dense,
            bottleneck_dim: 32,
            fitness_score: 0.2,
            activations: 5,
            parents: vec![],
            routing_key: vec![0.0, 0.0, 1.0],
        });

        let child = pool.tournament_select_and_merge(3).unwrap();
        assert_eq!(child.parents, vec![0, 1]);
        assert_eq!(pool.experts.len(), 4); // NEVER deleted
        assert_eq!(pool.archived_count(), 1);
        let recalled = pool.recall_best_dormant(&[0.0, 0.0, 1.0]).unwrap();
        assert_eq!(recalled, 2);
        assert_eq!(pool.archived_count(), 0);

        // Divergence/niche pressure: unique specialist (fitness 0.5) beats crowded clone (0.6)
        let f_unique = pool.niche_adjusted_fitness(2, 0.5, 2.0);
        let f_crowded = pool.niche_adjusted_fitness(1, 0.5, 2.0);
        assert!(f_unique > 0.19);
        assert!(f_crowded < pool.experts[1].fitness_score);

        // Orthogonal speciation produces a key orthogonal to existing active specialists
        let spec = pool.spawn_divergent_specialist(10, 404, 1024 * 1024, 3);
        assert_eq!(spec.routing_key.len(), 3);
        let norm_s = spec.routing_key.iter().map(|&v| v * v).sum::<f32>().sqrt();
        assert!(norm_s.is_finite());

        // Selective Converge-and-Speciate: distinct experts are NOT merged
        let mut distinct_pool = NeverDeleteExpertPool::new(4);
        distinct_pool.register_expert(MicroExpertGenome {
            expert_id: 0,
            state: ExpertPoolState::Active,
            bracket: UpthinkBracket::GRID_16X16,
            density: UpthinkDensity::Sparse,
            bottleneck_dim: 64,
            fitness_score: 0.8,
            activations: 10,
            parents: vec![],
            routing_key: vec![1.0, 0.0, 0.0],
        });
        distinct_pool.register_expert(MicroExpertGenome {
            expert_id: 1,
            state: ExpertPoolState::Active,
            bracket: UpthinkBracket::GRID_16X16,
            density: UpthinkDensity::Dense,
            bottleneck_dim: 64,
            fitness_score: 0.8,
            activations: 10,
            parents: vec![],
            routing_key: vec![0.0, 1.0, 0.0],
        });
        assert!(distinct_pool
            .converge_and_speciate(2, 3, 0.85, 77, 1024 * 1024, 3)
            .is_none());

        // Converging pair (cos = 1.0 >= 0.85) merges into 1 unified expert, archives both, spawns 1 divergent
        distinct_pool.register_expert(MicroExpertGenome {
            expert_id: 2,
            state: ExpertPoolState::Active,
            bracket: UpthinkBracket::GRID_16X16,
            density: UpthinkDensity::Sparse,
            bottleneck_dim: 64,
            fitness_score: 0.75,
            activations: 8,
            parents: vec![],
            routing_key: vec![0.99, 0.1, 0.0],
        });
        let (merged, div) = distinct_pool
            .converge_and_speciate(10, 11, 0.85, 77, 1024 * 1024, 3)
            .unwrap();
        assert_eq!(merged.parents.len(), 2);
        assert_eq!(distinct_pool.archived_count(), 2);
        assert_eq!(div.expert_id, 11);
        assert_eq!(distinct_pool.experts.len(), 5); // NEVER deleted

        // Hardware-scaled Metabolic Energy Pool: RTX 4060 vs 8xH100 cluster
        let p_4060 = NeverDeleteExpertPool::from_hardware_budget(8192, 32768);
        let p_h100 = NeverDeleteExpertPool::from_hardware_budget(655360, 1048576);
        assert!(p_4060.max_active < 64);
        assert!(p_h100.max_active >= 1000);

        let mut e_pool = NeverDeleteExpertPool::new(4);
        e_pool.energy_budget = 20.0;
        e_pool.register_expert(MicroExpertGenome {
            expert_id: 0,
            state: ExpertPoolState::Active,
            bracket: UpthinkBracket::GRID_16X16,
            density: UpthinkDensity::Sparse,
            bottleneck_dim: 32,
            fitness_score: 0.9,
            activations: 10,
            parents: vec![],
            routing_key: vec![1.0, 0.0, 0.0],
        });
        e_pool.register_expert(MicroExpertGenome {
            expert_id: 1,
            state: ExpertPoolState::Active,
            bracket: UpthinkBracket::GRID_64X64,
            density: UpthinkDensity::Hyperdense,
            bottleneck_dim: 128,
            fitness_score: 0.2,
            activations: 2,
            parents: vec![],
            routing_key: vec![0.0, 1.0, 0.0],
        });
        let slept = e_pool.rebalance_energy_pool(0.5, 2.0);
        assert_eq!(slept, 1);
        assert_eq!(e_pool.experts[1].state, ExpertPoolState::Dormant);
        assert_eq!(e_pool.experts.len(), 2); // NEVER deleted
    }

    #[test]
    fn compute_boosted_logits_dola_and_atlas_prior() {
        let ckpt = GraceCheckpoint::deterministic_init(16, 4, 32, 2, 123);
        let engine = GraceInferenceEngine::new(ckpt, 7).unwrap();
        let d = engine.checkpoint.d_ssm as usize;
        let shallow = vec![0.1_f32; d];
        let mut deep = vec![0.1_f32; d];
        deep[0] = 0.8;
        deep[1] = -0.4;
        let raw_cols = vec![
            shallow.iter().map(|&v| v as f64).collect(),
            deep.iter().map(|&v| v as f64).collect(),
        ];
        let g_frame = t13_grace_algebra::GrassmannFrame::from_columns(&raw_cols, 2.min(d));
        let base = engine.compute_boosted_logits(
            &shallow,
            &deep,
            Some(&g_frame),
            None,
            0.0,
            0.0,
            0.5,
            0.01,
            1.2,
        );
        let priors = [(2u32, 0.9_f32), (3u32, 0.01_f32)];
        let boosted = engine.compute_boosted_logits(
            &shallow,
            &deep,
            Some(&g_frame),
            Some(&priors),
            0.85,
            0.0,
            0.5,
            0.01,
            1.2,
        );
        assert_eq!(boosted.len(), engine.checkpoint.vocab_size as usize);
        if boosted[2].is_finite() && boosted[3].is_finite() {
            assert!(
                (boosted[2] - base[2]) > (boosted[3] - base[3]),
                "higher Atlas edge prior should yield larger logit boost"
            );
        }
    }

    #[test]
    fn grassmann_loop_escape_handles_upthink_stalls() {
        let ckpt = GraceCheckpoint::deterministic_init(16, 4, 32, 2, 42);
        let engine = GraceInferenceEngine::new(ckpt, 99).unwrap();
        let d = engine.checkpoint.d_ssm as usize;
        let h = vec![0.25_f32; d];
        let (trace, plan, c_plan, dt_bias) = engine.run_upthink_cycles(&h, Some(12), 0.05, 11);
        assert!(!trace.is_empty());
        assert_eq!(plan.len(), d);
        assert_eq!(dt_bias.len(), d);
        assert!(!c_plan.is_empty());
    }
}
