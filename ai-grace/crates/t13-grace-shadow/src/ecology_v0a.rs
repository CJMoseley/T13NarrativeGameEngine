//! Grace `v0.a` Internal Efficiency Ecology (Maximize Fidelity [>= 2x]; Minimize Memory, Cores, Cycles).
//!
//! Enables bidirectional morphogenesis (`Depth x Width x Precision x Device`) with
//! 3-axis Pareto dominance replacement, `Archive-Never-Delete` cold storage, and
//! regime-driven pressure presets (`TrainingHighWaterSaturation` -> `MetisSleepConsolidation`
//! -> `LiveGameplayReflexive` / `LowMemoryEdge`).

use std::collections::BTreeSet;

/// Starting default shared-bus dimension on 8 GB GPUs (neither a min nor a max).
pub const DEFAULT_BUS_DIM: u32 = 768;
/// Algebraic lower floor: one 16-blade `Cl(4,0)` multivector.
pub const MIN_ALGEBRAIC_DIM: u32 = 16;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ComputePlacement {
    GpuVramResident,
    HybridStreamed,
    CpuRamLane,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum WeightPrecision {
    Fp32,
    Bf16,
    Ternary2Bit,
}

impl WeightPrecision {
    #[inline]
    pub fn bytes_per_param(self) -> f32 {
        match self {
            Self::Fp32 => 4.0,
            Self::Bf16 => 2.0,
            Self::Ternary2Bit => 0.3125, // 2-bit ternary + block scale overhead
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ShapeArchetype {
    TallThinChain,
    BalancedGeometric,
    ShortWideAssociative,
    LeanSlimmerParasite,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct ExpertShapeSpec {
    pub depth_layers: u32,
    pub width_dim: u32,
    pub seam_stride: u8,
    pub heads: u8,
    pub placement: ComputePlacement,
    pub precision: WeightPrecision,
}

impl ExpertShapeSpec {
    pub fn estimate_resources(&self, bus_dim: u32, seq_len: u32) -> ResourceCostVector {
        let l = self.depth_layers.max(1) as u64;
        let w = self.width_dim.max(1) as u64;
        let b = bus_dim.max(1) as u64;
        let s = seq_len.max(1) as u64;

        // Adapter projections (in/out to shared bus) + per-layer internal weights.
        let params = (2 * b * w) + l * (4 * w * w);
        let weight_bytes = (params as f64 * self.precision.bytes_per_param() as f64) as u64;

        // Reversible seam anchors every `seam_stride` layers (default 4).
        let stride = self.seam_stride.max(1) as u64;
        let seams = (l + stride - 1) / stride;
        let seam_bytes = seams * s * b * 4;

        let memory_bytes = weight_bytes + seam_bytes;

        // Sub-core occupancy in 16-lane Cl(4,0) algebraic quanta
        // (4 quanta = 1 64-lane CPU tile, 8 quanta = 1 128-lane GPU SM tile).
        let lane_quanta = ((w + 15) / 16).max(1) as u32;
        let core_units = match self.placement {
            ComputePlacement::GpuVramResident => lane_quanta,
            ComputePlacement::HybridStreamed => lane_quanta + 1,
            ComputePlacement::CpuRamLane => lane_quanta,
        };

        // Arithmetic MAC cycles + critical-path serial hop latency.
        let mac_cycles = s * l * (w * w + 2 * b * w) / (core_units.max(1) as u64);
        let hop_penalty = l * 256;
        let cycle_cost = mac_cycles + hop_penalty;

        ResourceCostVector {
            memory_bytes,
            core_units,
            cycle_cost,
            serial_hops: self.depth_layers.max(1),
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct ResourceCostVector {
    pub memory_bytes: u64,
    pub core_units: u32,
    pub cycle_cost: u64,
    pub serial_hops: u32,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum EcologyRegime {
    TrainingHighWaterSaturation,
    MetisSleepConsolidation,
    LiveGameplayReflexive,
    LowMemoryEdge,
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct EcologicalPressure {
    pub fidelity_weight: f32,
    pub mem_weight: f32,
    pub core_weight: f32,
    pub cycle_weight: f32,
    pub loss_tolerance_eps: f32,
    pub max_vram_bytes: u64,
    pub max_ram_bytes: u64,
    pub max_core_units: u32,
}

impl EcologicalPressure {
    /// Hard invariant: fidelity is always rated at least `2x` all three resource
    /// penalties (`mem + core + cycle`) combined.
    #[inline]
    pub fn enforced_fidelity_weight(&self) -> f32 {
        let min_req = 2.0 * (self.mem_weight + self.core_weight + self.cycle_weight);
        self.fidelity_weight.max(min_req).max(2.0)
    }

    pub fn for_regime(regime: EcologyRegime) -> Self {
        const MIB: u64 = 1024 * 1024;
        const GIB: u64 = 1024 * MIB;
        match regime {
            // Safe saturation on 8 GB RTX 4060 (>= 2.0 GiB reserved for DWM) + 32 GB RAM.
            EcologyRegime::TrainingHighWaterSaturation => Self {
                fidelity_weight: 2.50,
                mem_weight: 0.05,
                core_weight: 0.05,
                cycle_weight: 0.05,
                loss_tolerance_eps: 0.02,
                max_vram_bytes: 4 * GIB + 200 * MIB,
                max_ram_bytes: 16 * GIB,
                max_core_units: 256,
            },
            EcologyRegime::MetisSleepConsolidation => Self {
                fidelity_weight: 2.50,
                mem_weight: 0.25,
                core_weight: 0.20,
                cycle_weight: 0.20,
                loss_tolerance_eps: 0.015,
                max_vram_bytes: 2 * GIB,
                max_ram_bytes: 8 * GIB,
                max_core_units: 128,
            },
            EcologyRegime::LiveGameplayReflexive => Self {
                fidelity_weight: 2.50,
                mem_weight: 0.15,
                core_weight: 0.35,
                cycle_weight: 0.50,
                loss_tolerance_eps: 0.03,
                max_vram_bytes: 320 * MIB,
                max_ram_bytes: 2 * GIB,
                max_core_units: 32,
            },
            EcologyRegime::LowMemoryEdge => Self {
                fidelity_weight: 2.50,
                mem_weight: 0.55,
                core_weight: 0.20,
                cycle_weight: 0.25,
                loss_tolerance_eps: 0.04,
                max_vram_bytes: 128 * MIB,
                max_ram_bytes: 512 * MIB,
                max_core_units: 16,
            },
        }
    }
}

#[derive(Clone, Debug)]
pub struct CompetingExpertEntry {
    pub expert_id: u64,
    pub niche_id: u32,
    pub shape: ExpertShapeSpec,
    pub cost: ResourceCostVector,
    pub val_loss: f32,
    pub audit_penalty: f32,
    pub parent_id: Option<u64>,
    pub active: bool,
}

impl CompetingExpertEntry {
    #[inline]
    pub fn effective_loss(&self) -> f32 {
        self.val_loss + self.audit_penalty
    }

    pub fn metabolic_score(&self, pressure: &EcologicalPressure) -> f32 {
        let mem_cap = (pressure.max_vram_bytes.max(1) + pressure.max_ram_bytes.max(1)) as f32;
        let core_cap = pressure.max_core_units.max(1) as f32;
        let cycle_cap = 50_000_000.0_f32;
        pressure.enforced_fidelity_weight() * self.effective_loss()
            + pressure.mem_weight * (self.cost.memory_bytes as f32 / mem_cap)
            + pressure.core_weight * (self.cost.core_units as f32 / core_cap)
            + pressure.cycle_weight * (self.cost.cycle_cost as f32 / cycle_cap)
    }
}

/// Returns `true` iff `challenger` matches/beats `incumbent` within `loss_eps`,
/// uses no more resources on `(memory_bytes, core_units, cycle_cost)`, and is
/// strictly smaller on at least one of those three axes.
pub fn pareto_efficiency_dominates(
    challenger: &CompetingExpertEntry,
    incumbent: &CompetingExpertEntry,
    loss_eps: f32,
) -> bool {
    if challenger.effective_loss() > incumbent.effective_loss() + loss_eps {
        return false;
    }
    let mem_ok = challenger.cost.memory_bytes <= incumbent.cost.memory_bytes;
    let core_ok = challenger.cost.core_units <= incumbent.cost.core_units;
    let cyc_ok = challenger.cost.cycle_cost <= incumbent.cost.cycle_cost;
    let strictly_better = challenger.cost.memory_bytes < incumbent.cost.memory_bytes
        || challenger.cost.core_units < incumbent.cost.core_units
        || challenger.cost.cycle_cost < incumbent.cost.cycle_cost;
    mem_ok && core_ok && cyc_ok && strictly_better
}

#[derive(Clone, Debug, Default)]
pub struct EcologyTournamentReport {
    pub replaced_by_pareto: usize,
    pub hibernated_by_budget: usize,
    pub active_count: usize,
    pub archived_count: usize,
    pub active_vram_bytes: u64,
    pub active_ram_bytes: u64,
    pub active_core_units: u32,
}

pub struct EfficiencyEcologyArena {
    pub bus_dim: u32,
    pub seq_len: u32,
    pub active_pool: Vec<CompetingExpertEntry>,
    pub cold_archive: Vec<CompetingExpertEntry>,
    next_id: u64,
}

impl EfficiencyEcologyArena {
    pub fn new(bus_dim: u32, seq_len: u32) -> Self {
        Self {
            bus_dim: bus_dim.max(MIN_ALGEBRAIC_DIM),
            seq_len: seq_len.max(1),
            active_pool: Vec::new(),
            cold_archive: Vec::new(),
            next_id: 1,
        }
    }

    /// Adapt `d_bus` bidirectionally with zero hardcoded upper cap: scales down to
    /// `MIN_ALGEBRAIC_DIM` (16) when `can_slim_bus` is true, or scales up freely when
    /// `stalled` and the widened bus still fits inside `pressure`'s memory envelope.
    pub fn adapt_bus_dim(
        &mut self,
        stalled: bool,
        can_slim_bus: bool,
        pressure: &EcologicalPressure,
    ) -> u32 {
        let mut new_bus = self.bus_dim;
        if can_slim_bus && self.bus_dim > MIN_ALGEBRAIC_DIM {
            new_bus = (self.bus_dim / 2).max(MIN_ALGEBRAIC_DIM);
        } else if stalled {
            let candidate = self.bus_dim.saturating_mul(2);
            let probe_bytes = (candidate as u64)
                .saturating_mul(self.seq_len as u64)
                .saturating_mul(4);
            let budget = pressure.max_vram_bytes.max(pressure.max_ram_bytes);
            if probe_bytes <= budget / 4 {
                new_bus = candidate;
            }
        }
        if new_bus != self.bus_dim {
            self.bus_dim = new_bus;
            for e in &mut self.active_pool {
                e.cost = e.shape.estimate_resources(self.bus_dim, self.seq_len);
            }
        }
        self.bus_dim
    }

    pub fn add_expert(
        &mut self,
        niche_id: u32,
        shape: ExpertShapeSpec,
        val_loss: f32,
        audit_penalty: f32,
        parent_id: Option<u64>,
    ) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        let cost = shape.estimate_resources(self.bus_dim, self.seq_len);
        self.active_pool.push(CompetingExpertEntry {
            expert_id: id,
            niche_id,
            shape,
            cost,
            val_loss,
            audit_penalty,
            parent_id,
            active: true,
        });
        id
    }

    pub fn seed_competing_archetypes(&mut self, niche_id: u32) -> Vec<u64> {
        let shapes = [
            // Tall-Thin Serial Chain (logic/parsing)
            ExpertShapeSpec {
                depth_layers: 8,
                width_dim: 192,
                seam_stride: 4,
                heads: 4,
                placement: ComputePlacement::GpuVramResident,
                precision: WeightPrecision::Bf16,
            },
            // Balanced Geometric (prose/rules/physics)
            ExpertShapeSpec {
                depth_layers: 4,
                width_dim: 512,
                seam_stride: 4,
                heads: 8,
                placement: ComputePlacement::GpuVramResident,
                precision: WeightPrecision::Bf16,
            },
            // Short-Wide Associative (min serial hops)
            ExpertShapeSpec {
                depth_layers: 2,
                width_dim: 1024,
                seam_stride: 2,
                heads: 8,
                placement: ComputePlacement::GpuVramResident,
                precision: WeightPrecision::Bf16,
            },
            // Ultra-Lean Slimmer Parasite
            ExpertShapeSpec {
                depth_layers: 2,
                width_dim: 192,
                seam_stride: 2,
                heads: 4,
                placement: ComputePlacement::CpuRamLane,
                precision: WeightPrecision::Ternary2Bit,
            },
        ];
        shapes
            .into_iter()
            .map(|sh| self.add_expert(niche_id, sh, 5.0, 0.0, None))
            .collect()
    }

    /// Spawns Scale-Down Slimmer challengers against the niche's best incumbent,
    /// and optionally spawns uncapped hardware-bounded Scale-Up Pioneers when `stalled == true`.
    pub fn spawn_bidirectional_challengers(
        &mut self,
        niche_id: u32,
        stalled: bool,
        pressure: &EcologicalPressure,
    ) -> Vec<u64> {
        let Some(best) = self
            .active_pool
            .iter()
            .filter(|e| e.niche_id == niche_id && e.active)
            .min_by(|a, b| {
                a.effective_loss()
                    .partial_cmp(&b.effective_loss())
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .cloned()
        else {
            return Vec::new();
        };

        let bus_dim = self.bus_dim;
        let seq_len = self.seq_len;
        let fits = |sh: &ExpertShapeSpec| -> bool {
            let cost = sh.estimate_resources(bus_dim, seq_len);
            let budget = match sh.placement {
                ComputePlacement::GpuVramResident => pressure.max_vram_bytes,
                ComputePlacement::HybridStreamed => {
                    pressure.max_vram_bytes.saturating_add(pressure.max_ram_bytes)
                }
                ComputePlacement::CpuRamLane => pressure.max_ram_bytes,
            };
            cost.memory_bytes <= budget
        };

        let mut spawned = Vec::new();
        let sh = best.shape;
        if stalled {
            let wider = ExpertShapeSpec {
                width_dim: sh.width_dim.saturating_mul(2),
                ..sh
            };
            if fits(&wider) {
                spawned.push(self.add_expert(niche_id, wider, best.val_loss, best.audit_penalty, Some(best.expert_id)));
            }
            let deeper = ExpertShapeSpec {
                depth_layers: sh.depth_layers.saturating_add(4),
                seam_stride: 4,
                ..sh
            };
            if fits(&deeper) {
                spawned.push(self.add_expert(niche_id, deeper, best.val_loss, best.audit_penalty, Some(best.expert_id)));
            }
        }

        // Half-width slimmer (Memory & Core saver, down to MIN_ALGEBRAIC_DIM = 16).
        let min_w = MIN_ALGEBRAIC_DIM.max(sh.heads as u32 * 2);
        let half_w = ExpertShapeSpec {
            width_dim: (sh.width_dim / 2).max(min_w),
            ..sh
        };
        if half_w.width_dim < sh.width_dim {
            spawned.push(self.add_expert(niche_id, half_w, best.val_loss, best.audit_penalty, Some(best.expert_id)));
        }

        // Half-depth slimmer (Cycle & serial-hop saver).
        let half_d = ExpertShapeSpec {
            depth_layers: (sh.depth_layers / 2).max(1),
            ..sh
        };
        if half_d.depth_layers < sh.depth_layers {
            spawned.push(self.add_expert(niche_id, half_d, best.val_loss, best.audit_penalty, Some(best.expert_id)));
        }

        // Precision / CPU-lane slimmer (VRAM & GPU-SM saver).
        let next_prec = match sh.precision {
            WeightPrecision::Fp32 => WeightPrecision::Bf16,
            WeightPrecision::Bf16 | WeightPrecision::Ternary2Bit => WeightPrecision::Ternary2Bit,
        };
        let next_place = match sh.placement {
            ComputePlacement::GpuVramResident => ComputePlacement::CpuRamLane,
            other => other,
        };
        if next_prec != sh.precision || next_place != sh.placement {
            let lean = ExpertShapeSpec {
                precision: next_prec,
                placement: next_place,
                ..sh
            };
            spawned.push(self.add_expert(niche_id, lean, best.val_loss, best.audit_penalty, Some(best.expert_id)));
        }
        spawned
    }

    /// Runs 3-axis Pareto replacement within each niche and enforces global
    /// `(max_vram_bytes, max_ram_bytes, max_core_units)` budgets by moving
    /// dominated/excess experts to `cold_archive` (never deleting!).
    pub fn run_tournament_step(&mut self, pressure: &EcologicalPressure) -> EcologyTournamentReport {
        let mut report = EcologyTournamentReport::default();
        let niches: BTreeSet<u32> = self.active_pool.iter().map(|e| e.niche_id).collect();
        let mut to_archive: BTreeSet<u64> = BTreeSet::new();

        for niche in niches {
            let group: Vec<CompetingExpertEntry> = self
                .active_pool
                .iter()
                .filter(|e| e.niche_id == niche)
                .cloned()
                .collect();
            for inc in &group {
                if group.iter().any(|ch| {
                    ch.expert_id != inc.expert_id
                        && pareto_efficiency_dominates(ch, inc, pressure.loss_tolerance_eps)
                }) {
                    if to_archive.insert(inc.expert_id) {
                        report.replaced_by_pareto += 1;
                    }
                }
            }
        }

        if !to_archive.is_empty() {
            let mut keep = Vec::with_capacity(self.active_pool.len());
            for mut e in self.active_pool.drain(..) {
                if to_archive.contains(&e.expert_id) {
                    e.active = false;
                    self.cold_archive.push(e);
                } else {
                    keep.push(e);
                }
            }
            self.active_pool = keep;
        }

        // Enforce global VRAM, RAM, and Core budgets by hibernating worst metabolic_score first.
        loop {
            let (vram, ram, cores) = self.usage_totals();
            if vram <= pressure.max_vram_bytes
                && ram <= pressure.max_ram_bytes
                && cores <= pressure.max_core_units
            {
                break;
            }
            if self.active_pool.len() <= 1 {
                break;
            }
            let Some((worst_idx, _)) = self
                .active_pool
                .iter()
                .enumerate()
                .max_by(|(_, a), (_, b)| {
                    a.metabolic_score(pressure)
                        .partial_cmp(&b.metabolic_score(pressure))
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
            else {
                break;
            };
            let mut evicted = self.active_pool.remove(worst_idx);
            evicted.active = false;
            self.cold_archive.push(evicted);
            report.hibernated_by_budget += 1;
        }

        let (vram, ram, cores) = self.usage_totals();
        report.active_count = self.active_pool.len();
        report.archived_count = self.cold_archive.len();
        report.active_vram_bytes = vram;
        report.active_ram_bytes = ram;
        report.active_core_units = cores;
        report
    }

    fn usage_totals(&self) -> (u64, u64, u32) {
        let mut vram = 0u64;
        let mut ram = 0u64;
        let mut cores = 0u32;
        for e in &self.active_pool {
            match e.shape.placement {
                ComputePlacement::GpuVramResident => vram += e.cost.memory_bytes,
                ComputePlacement::HybridStreamed => {
                    vram += e.cost.memory_bytes / 2;
                    ram += e.cost.memory_bytes / 2;
                }
                ComputePlacement::CpuRamLane => ram += e.cost.memory_bytes,
            }
            cores += e.cost.core_units;
        }
        (vram, ram, cores)
    }

    /// Targeted challenger spawning driven by the `v0.a.3` `CliffordGrowthGate`.
    pub fn spawn_for_clifford_action(
        &mut self,
        niche_id: u32,
        action: CliffordGrowthAction,
        pressure: &EcologicalPressure,
    ) -> Vec<u64> {
        if action == CliffordGrowthAction::HoldCooldown {
            return Vec::new();
        }
        let Some(best) = self
            .active_pool
            .iter()
            .filter(|e| e.niche_id == niche_id && e.active)
            .min_by(|a, b| {
                a.effective_loss()
                    .partial_cmp(&b.effective_loss())
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .cloned()
        else {
            return Vec::new();
        };
        let sh = best.shape;
        let mut spawned = Vec::new();
        match action {
            CliffordGrowthAction::HoldCooldown => {}
            CliffordGrowthAction::GrowLength => {
                let deeper = ExpertShapeSpec {
                    depth_layers: sh.depth_layers.saturating_add(2),
                    seam_stride: 4,
                    ..sh
                };
                spawned.push(self.add_expert(niche_id, deeper, best.val_loss, best.audit_penalty, Some(best.expert_id)));
            }
            CliffordGrowthAction::ForkSwarm => {
                spawned.push(self.add_expert(niche_id, sh, best.val_loss, best.audit_penalty, Some(best.expert_id)));
            }
            CliffordGrowthAction::GrowWidth => {
                let wider = ExpertShapeSpec {
                    width_dim: sh.width_dim.saturating_mul(2),
                    ..sh
                };
                let cost = wider.estimate_resources(self.bus_dim, self.seq_len);
                if cost.memory_bytes <= pressure.max_vram_bytes.max(pressure.max_ram_bytes) {
                    spawned.push(self.add_expert(niche_id, wider, best.val_loss, best.audit_penalty, Some(best.expert_id)));
                }
            }
            CliffordGrowthAction::SlimOnly => {
                spawned.extend(self.spawn_bidirectional_challengers(niche_id, false, pressure));
            }
        }
        spawned
    }
}

/// Signal-driven structural mutation decision for Grace `v0.a.3` Nano-Experts.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum CliffordGrowthAction {
    HoldCooldown,
    SlimOnly,
    GrowLength,
    ForkSwarm,
    GrowWidth,
}

/// Two-window hysteresis & two-speed cooldown gate preventing spurious mutations
/// from noisy single-batch spikes.
#[derive(Clone, Debug, Default)]
pub struct CliffordGrowthGate {
    pub consecutive_stall_windows: u32,
    pub consecutive_high_theta_windows: u32,
    pub consecutive_bimodal_windows: u32,
    pub cooldown_steps_remaining: usize,
}

impl CliffordGrowthGate {
    pub fn step_tick(&mut self) {
        self.cooldown_steps_remaining = self.cooldown_steps_remaining.saturating_sub(1);
    }

    pub fn evaluate_window(
        &mut self,
        stalled: bool,
        exit_delta_theta: f32,
        batch_spread: f32,
    ) -> CliffordGrowthAction {
        if self.cooldown_steps_remaining > 0 {
            return CliffordGrowthAction::HoldCooldown;
        }
        if stalled {
            self.consecutive_stall_windows += 1;
        } else {
            self.consecutive_stall_windows = 0;
        }
        if exit_delta_theta > 0.32 {
            self.consecutive_high_theta_windows += 1;
        } else {
            self.consecutive_high_theta_windows = 0;
        }
        if batch_spread > 0.22 {
            self.consecutive_bimodal_windows += 1;
        } else {
            self.consecutive_bimodal_windows = 0;
        }

        if self.consecutive_high_theta_windows >= 2 && self.consecutive_stall_windows >= 1 {
            self.reset_counters();
            self.cooldown_steps_remaining = 40;
            CliffordGrowthAction::GrowLength
        } else if self.consecutive_bimodal_windows >= 2 {
            self.reset_counters();
            self.cooldown_steps_remaining = 20;
            CliffordGrowthAction::ForkSwarm
        } else if self.consecutive_stall_windows >= 2 {
            self.reset_counters();
            self.cooldown_steps_remaining = 40;
            CliffordGrowthAction::GrowWidth
        } else {
            CliffordGrowthAction::SlimOnly
        }
    }

    fn reset_counters(&mut self) {
        self.consecutive_stall_windows = 0;
        self.consecutive_high_theta_windows = 0;
        self.consecutive_bimodal_windows = 0;
    }
}

/// Packed group of compatible thin micro-experts co-inhabiting the same
/// GPU SM warp tile (`128` lanes) or CPU core L1D SIMD tile (`64` lanes)
/// so `x_bus` is loaded once and broadcast across all co-tenants.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CoResidentPod {
    pub expert_ids: Vec<u64>,
    pub placement: ComputePlacement,
    pub depth_layers: u32,
    pub total_width_lanes: u32,
    pub packed_core_tiles: u32,
    pub amortized_cycle_cost: u64,
}

/// Packs active experts of matching `(placement, depth_layers)` into shared
/// core/SM tiles, amortizing `2 * seq_len * bus_dim` bus-read/write cycles once per pod.
pub fn pack_coresident_pods(
    experts: &[CompetingExpertEntry],
    bus_dim: u32,
    seq_len: u32,
) -> Vec<CoResidentPod> {
    let mut pods: Vec<CoResidentPod> = Vec::new();
    let bus_io = 2u64 * (seq_len.max(1) as u64) * (bus_dim.max(1) as u64);

    for e in experts.iter().filter(|e| e.active) {
        let tile_cap = match e.shape.placement {
            ComputePlacement::GpuVramResident | ComputePlacement::HybridStreamed => 128u32,
            ComputePlacement::CpuRamLane => 64u32,
        };
        let mut placed = false;
        for pod in &mut pods {
            if pod.placement == e.shape.placement
                && pod.depth_layers == e.shape.depth_layers
                && pod.total_width_lanes + e.shape.width_dim <= tile_cap
            {
                pod.expert_ids.push(e.expert_id);
                pod.total_width_lanes += e.shape.width_dim;
                let inner = e.cost.cycle_cost.saturating_sub(bus_io);
                pod.amortized_cycle_cost = pod.amortized_cycle_cost.saturating_add(inner);
                placed = true;
                break;
            }
        }
        if !placed {
            let tiles = ((e.shape.width_dim + tile_cap - 1) / tile_cap).max(1);
            pods.push(CoResidentPod {
                expert_ids: vec![e.expert_id],
                placement: e.shape.placement,
                depth_layers: e.shape.depth_layers,
                total_width_lanes: e.shape.width_dim,
                packed_core_tiles: tiles,
                amortized_cycle_cost: e.cost.cycle_cost.max(bus_io),
            });
        }
    }
    pods
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pareto_replacement_triggers_on_less_memory_or_fewer_cores_or_fewer_cycles() {
        let base_cost = ResourceCostVector {
            memory_bytes: 10_000,
            core_units: 8,
            cycle_cost: 5_000,
            serial_hops: 4,
        };
        let shape = ExpertShapeSpec {
            depth_layers: 4,
            width_dim: 256,
            seam_stride: 4,
            heads: 4,
            placement: ComputePlacement::GpuVramResident,
            precision: WeightPrecision::Bf16,
        };
        let mk = |id, cost, loss| CompetingExpertEntry {
            expert_id: id,
            niche_id: 1,
            shape,
            cost,
            val_loss: loss,
            audit_penalty: 0.0,
            parent_id: None,
            active: true,
        };

        let inc = mk(1, base_cost, 3.00);
        let less_mem = mk(2, ResourceCostVector { memory_bytes: 5_000, ..base_cost }, 3.01);
        let less_cores = mk(3, ResourceCostVector { core_units: 4, ..base_cost }, 3.01);
        let less_cycles = mk(4, ResourceCostVector { cycle_cost: 2_000, ..base_cost }, 3.01);
        let bad_loss = mk(5, ResourceCostVector { memory_bytes: 1_000, ..base_cost }, 3.50);

        assert!(pareto_efficiency_dominates(&less_mem, &inc, 0.02));
        assert!(pareto_efficiency_dominates(&less_cores, &inc, 0.02));
        assert!(pareto_efficiency_dominates(&less_cycles, &inc, 0.02));
        assert!(!pareto_efficiency_dominates(&bad_loss, &inc, 0.02));
    }

    #[test]
    fn saturate_in_training_then_thin_down_for_live_gameplay() {
        let mut arena = EfficiencyEcologyArena::new(768, 128);
        arena.seed_competing_archetypes(0);
        let train_p = EcologicalPressure::for_regime(EcologyRegime::TrainingHighWaterSaturation);
        let r_train = arena.run_tournament_step(&train_p);
        assert!(r_train.active_count >= 1);

        let game_p = EcologicalPressure::for_regime(EcologyRegime::LiveGameplayReflexive);
        let _ = arena.spawn_bidirectional_challengers(0, false, &game_p);
        let r_game = arena.run_tournament_step(&game_p);
        assert!(r_game.active_vram_bytes <= game_p.max_vram_bytes);
        assert!(r_game.active_core_units <= game_p.max_core_units);
        // Archive-Never-Delete invariant
        assert!(r_game.archived_count > 0);
    }

    #[test]
    fn fidelity_is_always_at_least_double_rated_over_resources() {
        for regime in [
            EcologyRegime::TrainingHighWaterSaturation,
            EcologyRegime::MetisSleepConsolidation,
            EcologyRegime::LiveGameplayReflexive,
            EcologyRegime::LowMemoryEdge,
        ] {
            let p = EcologicalPressure::for_regime(regime);
            let sum_res = p.mem_weight + p.core_weight + p.cycle_weight;
            assert!(
                p.enforced_fidelity_weight() >= 2.0 * sum_res,
                "regime {:?} violated >=2x fidelity invariant",
                regime
            );
        }

        // Even if a caller passes a tiny fidelity_weight, enforced_fidelity_weight clamps it up.
        let mut p_low = EcologicalPressure::for_regime(EcologyRegime::LowMemoryEdge);
        p_low.fidelity_weight = 0.1;
        assert!(p_low.enforced_fidelity_weight() >= 2.0 * (p_low.mem_weight + p_low.core_weight + p_low.cycle_weight));

        let shape = ExpertShapeSpec {
            depth_layers: 4,
            width_dim: 256,
            seam_stride: 4,
            heads: 4,
            placement: ComputePlacement::GpuVramResident,
            precision: WeightPrecision::Bf16,
        };
        let accurate = CompetingExpertEntry {
            expert_id: 1,
            niche_id: 0,
            shape,
            cost: ResourceCostVector {
                memory_bytes: p_low.max_vram_bytes,
                core_units: p_low.max_core_units,
                cycle_cost: 50_000_000,
                serial_hops: 4,
            },
            val_loss: 2.0,
            audit_penalty: 0.0,
            parent_id: None,
            active: true,
        };
        let tiny_dumb = CompetingExpertEntry {
            expert_id: 2,
            niche_id: 0,
            shape,
            cost: ResourceCostVector {
                memory_bytes: 0,
                core_units: 0,
                cycle_cost: 0,
                serial_hops: 1,
            },
            val_loss: 2.6,
            audit_penalty: 0.0,
            parent_id: None,
            active: true,
        };
        assert!(accurate.metabolic_score(&p_low) < tiny_dumb.metabolic_score(&p_low));
    }

    #[test]
    fn bus_and_expert_dims_scale_freely_below_and_above_768_default() {
        let train_p = EcologicalPressure::for_regime(EcologyRegime::TrainingHighWaterSaturation);
        let mut arena = EfficiencyEcologyArena::new(DEFAULT_BUS_DIM, 128);
        assert_eq!(arena.bus_dim, 768);

        // Scales UP past 2048 with zero hardcoded numeric cap.
        assert_eq!(arena.adapt_bus_dim(true, false, &train_p), 1536);
        assert_eq!(arena.adapt_bus_dim(true, false, &train_p), 3072);
        assert_eq!(arena.adapt_bus_dim(true, false, &train_p), 6144);

        // Scales DOWN all the way to MIN_ALGEBRAIC_DIM (16) for ultra-lean deployments.
        while arena.bus_dim > MIN_ALGEBRAIC_DIM {
            let prev = arena.bus_dim;
            let next = arena.adapt_bus_dim(false, true, &train_p);
            assert!(next < prev);
        }
        assert_eq!(arena.bus_dim, MIN_ALGEBRAIC_DIM);
    }

    #[test]
    fn thin_microexperts_coinhabit_same_core_tile_and_amortize_bus_cycles() {
        let mut arena = EfficiencyEcologyArena::new(768, 128);
        let thin_cpu = ExpertShapeSpec {
            depth_layers: 2,
            width_dim: 16,
            seam_stride: 2,
            heads: 2,
            placement: ComputePlacement::CpuRamLane,
            precision: WeightPrecision::Ternary2Bit,
        };
        for i in 0..4 {
            arena.add_expert(i, thin_cpu, 3.0, 0.0, None);
        }
        let unpacked_cycles: u64 = arena.active_pool.iter().map(|e| e.cost.cycle_cost).sum();
        let pods = pack_coresident_pods(&arena.active_pool, 768, 128);
        assert_eq!(pods.len(), 1);
        assert_eq!(pods[0].expert_ids.len(), 4);
        assert_eq!(pods[0].total_width_lanes, 64);
        assert_eq!(pods[0].packed_core_tiles, 1);
        assert!(pods[0].amortized_cycle_cost < unpacked_cycles);
    }
}
