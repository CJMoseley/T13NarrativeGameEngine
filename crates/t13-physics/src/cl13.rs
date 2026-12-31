//! Wave 17.11 & 17.12: Universal T13 Lorentzian `Cl(1,3)` Predictive Physics
//! Engine & User-Corrected Bidirectional 24-Facet Physics Test Bridge.
//!
//! Zero external crates.io dependencies.

pub const A_H_HORIZON: f64 = 1.1e-10;

/// Exact 16-blade Lorentzian Clifford Algebra `Cl(1,3)` with signature `(-,+,+,+)`.
/// Bit 0 = `gamma0` (`gamma0^2 = -1`), bits 1..=3 = `gamma1, gamma2, gamma3` (`+1`).
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Cl13Multivector {
    pub blades: [f64; 16],
}

impl Default for Cl13Multivector {
    fn default() -> Self {
        Self::zero()
    }
}

impl Cl13Multivector {
    pub const fn zero() -> Self {
        Self { blades: [0.0; 16] }
    }

    pub const fn scalar(s: f64) -> Self {
        let mut blades = [0.0; 16];
        blades[0] = s;
        Self { blades }
    }

    pub const fn basis(mask: usize) -> Self {
        let mut blades = [0.0; 16];
        blades[mask & 15] = 1.0;
        Self { blades }
    }

    pub const fn gamma0() -> Self { Self::basis(0b0001) }
    pub const fn gamma1() -> Self { Self::basis(0b0010) }
    pub const fn gamma2() -> Self { Self::basis(0b0100) }
    pub const fn gamma3() -> Self { Self::basis(0b1000) }
    pub const fn gamma5() -> Self { Self::basis(0b1111) }

    #[inline]
    fn basis_sign_lorentzian(a: usize, b: usize) -> f64 {
        let mut inv = 0u32;
        for i in 0..4 {
            if (b >> i) & 1 != 0 {
                inv += (a >> (i + 1)).count_ones();
            }
        }
        let mut sign = if inv & 1 == 0 { 1.0 } else { -1.0 };
        if (a & 1) != 0 && (b & 1) != 0 {
            sign = -sign; // Lorentzian gamma0^2 = -1
        }
        sign
    }

    pub fn geometric_product(&self, rhs: &Self) -> Self {
        let mut out = Self::zero();
        for a in 0..16 {
            let va = self.blades[a];
            if va == 0.0 {
                continue;
            }
            for b in 0..16 {
                let vb = rhs.blades[b];
                if vb == 0.0 {
                    continue;
                }
                let sign = Self::basis_sign_lorentzian(a, b);
                out.blades[a ^ b] += sign * va * vb;
            }
        }
        out
    }

    pub fn wedge(&self, rhs: &Self) -> Self {
        let mut out = Self::zero();
        for a in 0..16 {
            let va = self.blades[a];
            if va == 0.0 {
                continue;
            }
            for b in 0..16 {
                if (a & b) != 0 {
                    continue;
                }
                let vb = rhs.blades[b];
                if vb == 0.0 {
                    continue;
                }
                let sign = Self::basis_sign_lorentzian(a, b);
                out.blades[a ^ b] += sign * va * vb;
            }
        }
        out
    }

    pub fn reverse(&self) -> Self {
        let mut out = Self::zero();
        for a in 0..16 {
            let k = (a as u32).count_ones();
            let sign = if ((k * k.saturating_sub(1)) / 2) & 1 == 0 {
                1.0
            } else {
                -1.0
            };
            out.blades[a] = sign * self.blades[a];
        }
        out
    }

    pub fn grade(&self, k: u32) -> Self {
        let mut out = Self::zero();
        for a in 0..16 {
            if (a as u32).count_ones() == k {
                out.blades[a] = self.blades[a];
            }
        }
        out
    }

    #[inline]
    pub fn scalar_part(&self) -> f64 {
        self.blades[0]
    }
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Cl13FieldState {
    pub chi_env: f64,
    pub nu_qumond: f64,
    pub inertial_mass_dressing: f64,
    pub d_eff: f64,
    pub d_r: f64,
    pub d_perp: f64,
    pub dbi_b0_ratio: f64,
    pub dbi_cs2: f64,
    pub noise_perturbation: f64,
    pub omega_c1: f64,
    pub omega_c2: f64,
    pub thermal_flux: f64,
    pub entropy_rate: f64,
    pub information_clarity: f64,
    pub emission_flux: f64,
    pub reflection_albedo: f64,
    pub canonical_fidelity: f64,
    pub energy_density: f64,
    pub matter_density: f64,
    pub rho_overlap: f64,
    pub eta_conservation: f64,
    pub acoustic_trap_radius: f64,
    pub acoustic_horizon_floor: f64,
    pub branch_id: u64,
    conservation_const: f64,
}

impl Cl13FieldState {
    pub fn qumond_nu(chi_n: f64) -> f64 {
        let c = chi_n.max(1e-12);
        0.5 + (0.25 + 1.0 / c).sqrt()
    }

    pub fn anisotropic_force_exponent(d_r: f64, d_perp: f64) -> f64 {
        (2.0 * d_perp) / d_r.max(1e-6)
    }

    pub fn dbi_ceiling_and_cs2(
        l_uv: f64,
        l_h: f64,
        e_field: f64,
        b_field: f64,
        e_dot_b: f64,
        b0: f64,
    ) -> (f64, f64) {
        let num = l_uv * l_uv * e_field * e_field + l_uv.powi(4) * e_dot_b * e_dot_b;
        let den = 1.0 + l_uv * l_uv * b_field * b_field;
        let max_sq = (1.0 - num / den).max(0.0);
        let cur_sq = (l_h * b0) * (l_h * b0);
        let cs2 = (1.0 - cur_sq).clamp(0.0, 1.0);
        (max_sq, cs2)
    }

    pub fn planetary_default() -> Self {
        let chi = 8.9e10;
        let rho = 0.01;
        let eta = 0.5;
        let d_eff = 3.0;
        Self {
            chi_env: chi,
            nu_qumond: Self::qumond_nu(chi),
            inertial_mass_dressing: 0.0,
            d_eff,
            d_r: 1.0,
            d_perp: 1.0,
            dbi_b0_ratio: 0.1,
            dbi_cs2: 0.99,
            noise_perturbation: 0.05,
            omega_c1: 0.5,
            omega_c2: 1.5,
            thermal_flux: 0.1,
            entropy_rate: 0.05,
            information_clarity: 0.9,
            emission_flux: 0.25,
            reflection_albedo: 0.30,
            canonical_fidelity: 0.95,
            energy_density: 0.50,
            matter_density: 0.90,
            rho_overlap: rho,
            eta_conservation: eta,
            acoustic_trap_radius: 10.0,
            acoustic_horizon_floor: 0.99 / 10.0,
            branch_id: 0,
            conservation_const: d_eff + eta * (1.0 + rho).ln(),
        }
    }

    pub fn deep_corridor_default() -> Self {
        let chi = 0.05;
        let rho = 1.2;
        let eta = 0.5;
        let d_eff = 2.6;
        Self {
            chi_env: chi,
            nu_qumond: Self::qumond_nu(chi),
            inertial_mass_dressing: 0.04,
            d_eff,
            d_r: 0.85,
            d_perp: 1.075,
            dbi_b0_ratio: 0.4,
            dbi_cs2: 0.84,
            noise_perturbation: 0.65,
            omega_c1: 0.5,
            omega_c2: 1.5,
            thermal_flux: 0.35,
            entropy_rate: 0.25,
            information_clarity: 0.65,
            emission_flux: 0.60,
            reflection_albedo: 0.70,
            canonical_fidelity: 0.60,
            energy_density: 0.85,
            matter_density: 0.15,
            rho_overlap: rho,
            eta_conservation: eta,
            acoustic_trap_radius: 4.0,
            acoustic_horizon_floor: 0.84 / 4.0,
            branch_id: 0,
            conservation_const: d_eff + eta * (1.0 + rho).ln(),
        }
    }

    pub fn vortex_regime(&self) -> u32 {
        if self.noise_perturbation >= self.omega_c2 {
            2
        } else if self.noise_perturbation >= self.omega_c1 {
            1
        } else {
            0
        }
    }

    pub fn step_conservation(&mut self, new_rho_overlap: f64) {
        self.rho_overlap = new_rho_overlap.max(0.0);
        let raw_d = self.conservation_const - self.eta_conservation * (1.0 + self.rho_overlap).ln();
        self.d_eff = raw_d.clamp(2.0, 16.0);
        self.dbi_cs2 = (1.0 - self.dbi_b0_ratio * self.dbi_b0_ratio).clamp(0.0, 1.0);
        self.acoustic_horizon_floor = self.dbi_cs2 / self.acoustic_trap_radius.max(1e-3);
        self.nu_qumond = Self::qumond_nu(self.chi_env);
    }
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct WormholeTransitionPrediction {
    pub throat_traversable: bool,
    pub nec_violation_margin: f64,
    pub ctc_paradox_avoided: bool,
    pub target_branch_id: u64,
    pub effective_dim_at_throat: f64,
    pub vortex_regime: u32,
}

pub fn predict_wormhole_transition(
    field: &Cl13FieldState,
    temporal_delta_s: f64,
) -> WormholeTransitionPrediction {
    let vr = field.vortex_regime();
    let nec_margin = field.rho_overlap - 0.25;
    let traversable = field.chi_env < 1.0 && nec_margin > 0.0 && field.dbi_cs2 > 0.05 && vr < 2;
    let (target_branch_id, ctc_paradox_avoided) = if temporal_delta_s < 0.0 {
        (field.branch_id.wrapping_add(1), true)
    } else {
        (field.branch_id, false)
    };
    WormholeTransitionPrediction {
        throat_traversable: traversable,
        nec_violation_margin: nec_margin,
        ctc_paradox_avoided,
        target_branch_id,
        effective_dim_at_throat: field.d_eff,
        vortex_regime: vr,
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum CouplingTier {
    Direct,
    Contextual,
    None,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum PhysicalPropertyKind {
    InertialMass,
    Acceleration,
    Force,
    MaterialLoad,
    NoisePerturbation,
    NoiseSuppression,
    HeatConsumption,
    EntropyDecay,
    SpatialVolumeSet,
    SpatialDistance,
    InformationClarity,
    InformationDeficit,
    UnguidedEvolution,
    GuidedAdaptation,
    AxiomaticInvariant,
    DegreesOfFreedom,
    StructuralResilience,
    AppliedStress,
    Emission,
    Reflection,
    InformationFidelity,
    InformationAnomaly,
    Energy,
    Matter,
    PsychosocialNone,
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct FacetPhysicsBinding {
    pub facet_id: u8,
    pub tier: CouplingTier,
    pub property: PhysicalPropertyKind,
    pub coupling_weight: f32,
}

/// Canonical user-corrected 24-Facet <-> Cl(1,3) physical-property table.
/// Overridable per game under T13's Optional Rule.
pub const fn canonical_facet_physics_table() -> [FacetPhysicsBinding; 24] {
    use CouplingTier::*;
    use PhysicalPropertyKind::*;
    [
        FacetPhysicsBinding { facet_id: 0,  tier: Direct,     property: Emission,             coupling_weight: 1.0 }, // Awe
        FacetPhysicsBinding { facet_id: 1,  tier: Contextual, property: MaterialLoad,         coupling_weight: 0.5 }, // Burden
        FacetPhysicsBinding { facet_id: 2,  tier: Contextual, property: GuidedAdaptation,     coupling_weight: 0.6 }, // Craft
        FacetPhysicsBinding { facet_id: 3,  tier: Direct,     property: SpatialVolumeSet,     coupling_weight: 1.0 }, // Dominion
        FacetPhysicsBinding { facet_id: 4,  tier: Direct,     property: InformationDeficit,   coupling_weight: 1.0 }, // Enigma
        FacetPhysicsBinding { facet_id: 5,  tier: Direct,     property: NoisePerturbation,    coupling_weight: 1.0 }, // Fury
        FacetPhysicsBinding { facet_id: 6,  tier: Direct,     property: Force,                coupling_weight: 1.0 }, // Gossamer
        FacetPhysicsBinding { facet_id: 7,  tier: Direct,     property: InformationAnomaly,   coupling_weight: 1.0 }, // Heresy
        FacetPhysicsBinding { facet_id: 8,  tier: Direct,     property: InertialMass,         coupling_weight: 1.0 }, // Inertia
        FacetPhysicsBinding { facet_id: 9,  tier: Direct,     property: Reflection,           coupling_weight: 1.0 }, // Jeer
        FacetPhysicsBinding { facet_id: 10, tier: Direct,     property: InformationClarity,   coupling_weight: 1.0 }, // Key
        FacetPhysicsBinding { facet_id: 11, tier: Direct,     property: DegreesOfFreedom,     coupling_weight: 1.0 }, // Liberty
        FacetPhysicsBinding { facet_id: 12, tier: Direct,     property: EntropyDecay,         coupling_weight: 1.0 }, // Miasma
        FacetPhysicsBinding { facet_id: 13, tier: Contextual, property: UnguidedEvolution,    coupling_weight: 0.5 }, // Nature
        FacetPhysicsBinding { facet_id: 14, tier: Direct,     property: InformationFidelity,  coupling_weight: 1.0 }, // Orthodox
        FacetPhysicsBinding { facet_id: 15, tier: Direct,     property: HeatConsumption,      coupling_weight: 1.0 }, // Phoenix
        FacetPhysicsBinding { facet_id: 16, tier: Direct,     property: NoiseSuppression,     coupling_weight: 1.0 }, // Quiet
        FacetPhysicsBinding { facet_id: 17, tier: Direct,     property: StructuralResilience, coupling_weight: 1.0 }, // Rook
        FacetPhysicsBinding { facet_id: 18, tier: Direct,     property: Matter,               coupling_weight: 1.0 }, // Sin
        FacetPhysicsBinding { facet_id: 19, tier: Contextual, property: AppliedStress,        coupling_weight: 0.8 }, // Trial
        FacetPhysicsBinding { facet_id: 20, tier: Direct,     property: Energy,               coupling_weight: 1.0 }, // Virtue
        FacetPhysicsBinding { facet_id: 21, tier: Direct,     property: AxiomaticInvariant,  coupling_weight: 1.0 }, // Wyrd
        FacetPhysicsBinding { facet_id: 22, tier: Direct,     property: SpatialDistance,     coupling_weight: 1.0 }, // Yonder
        FacetPhysicsBinding { facet_id: 23, tier: Direct,     property: Acceleration,        coupling_weight: 1.0 }, // Zeal
    ]
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct FacetPhysicsBridgeResult {
    pub facet_id: u8,
    pub property: PhysicalPropertyKind,
    pub effective_difficulty: f32,
    pub boon_modifier: f32,
    pub scale_shift: i32,
    pub hazard_code: u32,
    pub expected_margin: f32,
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Cl13PerturbationReport {
    pub d_eff_after: f64,
    pub rho_overlap_after: f64,
    pub noise_perturbation_after: f64,
    pub branch_shifted: bool,
    pub new_branch_id: u64,
    pub vortex_regime_after: u32,
}

pub fn evaluate_facet_against_cl13_field(
    facet_id: u8,
    base_difficulty: f32,
    actor_boon_value: f32,
    actor_scale: i32,
    field: &Cl13FieldState,
    table: &[FacetPhysicsBinding; 24],
) -> FacetPhysicsBridgeResult {
    let idx = (facet_id as usize).min(23);
    let binding = table[idx];
    let w = binding.coupling_weight;
    let raw_mod = match binding.property {
        PhysicalPropertyKind::PsychosocialNone => 0.0,
        PhysicalPropertyKind::InertialMass => (field.inertial_mass_dressing * 10.0) as f32,
        PhysicalPropertyKind::Acceleration => (field.dbi_cs2 * 2.0 - 1.0) as f32,
        PhysicalPropertyKind::Force => ((field.nu_qumond.min(10.0) - 1.0) * 0.25) as f32,
        PhysicalPropertyKind::MaterialLoad => ((1.0 - field.dbi_cs2) * 2.0) as f32,
        PhysicalPropertyKind::NoisePerturbation => (field.noise_perturbation - 0.5) as f32,
        PhysicalPropertyKind::NoiseSuppression => (0.5 - field.noise_perturbation) as f32,
        PhysicalPropertyKind::HeatConsumption => (field.thermal_flux - 0.25) as f32,
        PhysicalPropertyKind::EntropyDecay => (field.entropy_rate - 0.15) as f32,
        PhysicalPropertyKind::SpatialVolumeSet => ((field.d_eff - 3.0) * 0.5) as f32,
        PhysicalPropertyKind::SpatialDistance => ((field.d_perp - field.d_r) * 2.0) as f32,
        PhysicalPropertyKind::InformationClarity => (field.information_clarity - 0.5) as f32 * 2.0,
        PhysicalPropertyKind::InformationDeficit => (0.5 - field.information_clarity) as f32 * 2.0,
        PhysicalPropertyKind::UnguidedEvolution => (field.entropy_rate * 0.5) as f32,
        PhysicalPropertyKind::GuidedAdaptation => (field.information_clarity * 0.5) as f32,
        PhysicalPropertyKind::AxiomaticInvariant => (1.0 - (field.d_eff - 3.0).abs().min(1.0)) as f32,
        PhysicalPropertyKind::DegreesOfFreedom => (field.rho_overlap * 0.5) as f32,
        PhysicalPropertyKind::StructuralResilience => (field.dbi_cs2 * 2.0 - 1.0) as f32,
        PhysicalPropertyKind::AppliedStress => (field.noise_perturbation * 0.5 + field.thermal_flux * 0.5) as f32,
        PhysicalPropertyKind::Emission => (field.emission_flux - 0.3) as f32,
        PhysicalPropertyKind::Reflection => (field.reflection_albedo - 0.3) as f32,
        PhysicalPropertyKind::InformationFidelity => (field.canonical_fidelity - 0.5) as f32 * 2.0,
        PhysicalPropertyKind::InformationAnomaly => (0.5 - field.canonical_fidelity) as f32 * 2.0,
        PhysicalPropertyKind::Energy => (field.energy_density - 0.5) as f32,
        PhysicalPropertyKind::Matter => (field.matter_density - 0.5) as f32,
    };
    let boon_modifier = if binding.tier == CouplingTier::None {
        0.0
    } else {
        raw_mod * w
    };
    let hazard_code = field.vortex_regime();
    let scale_shift = if binding.tier == CouplingTier::None {
        0
    } else if field.d_eff > 4.0 {
        1
    } else if field.d_eff < 2.2 {
        -1
    } else {
        0
    };
    let effective_difficulty = (base_difficulty - boon_modifier * 0.5).max(1.0);
    let expected_margin = actor_boon_value + boon_modifier - effective_difficulty + actor_scale as f32 * 0.1;
    FacetPhysicsBridgeResult {
        facet_id: binding.facet_id,
        property: binding.property,
        effective_difficulty,
        boon_modifier,
        scale_shift,
        hazard_code,
        expected_margin,
    }
}

pub fn apply_facet_outcome_to_cl13_field(
    facet_id: u8,
    margin: f32,
    field: &mut Cl13FieldState,
    table: &[FacetPhysicsBinding; 24],
) -> Cl13PerturbationReport {
    let idx = (facet_id as usize).min(23);
    let binding = table[idx];
    let mut branch_shifted = false;
    let delta = (margin as f64 * 0.05).clamp(-0.5, 0.5);
    if binding.tier != CouplingTier::None {
        match binding.property {
            PhysicalPropertyKind::NoisePerturbation => {
                field.noise_perturbation = (field.noise_perturbation + delta).clamp(0.0, 4.0);
            }
            PhysicalPropertyKind::NoiseSuppression => {
                field.noise_perturbation = (field.noise_perturbation - delta).clamp(0.0, 4.0);
            }
            PhysicalPropertyKind::InformationClarity => {
                field.information_clarity = (field.information_clarity + delta * 0.5).clamp(0.0, 1.0);
            }
            PhysicalPropertyKind::InformationDeficit => {
                field.information_clarity = (field.information_clarity - delta * 0.5).clamp(0.0, 1.0);
            }
            PhysicalPropertyKind::SpatialDistance => {
                field.d_r = (field.d_r + delta * 0.2).clamp(0.5, 1.8);
                field.d_perp = (3.0 - field.d_r) * 0.5;
            }
            PhysicalPropertyKind::DegreesOfFreedom => {
                field.step_conservation(field.rho_overlap + delta);
                if margin > 5.0 {
                    field.branch_id = field.branch_id.wrapping_add(1);
                    branch_shifted = true;
                }
            }
            PhysicalPropertyKind::HeatConsumption => {
                field.thermal_flux = (field.thermal_flux + delta * 0.5).clamp(0.0, 4.0);
            }
            PhysicalPropertyKind::EntropyDecay => {
                field.entropy_rate = (field.entropy_rate + delta * 0.5).clamp(0.0, 4.0);
            }
            PhysicalPropertyKind::Emission => {
                field.emission_flux = (field.emission_flux + delta * 0.5).clamp(0.0, 4.0);
            }
            PhysicalPropertyKind::Reflection => {
                field.reflection_albedo = (field.reflection_albedo + delta * 0.25).clamp(0.0, 1.0);
            }
            PhysicalPropertyKind::InformationFidelity => {
                field.canonical_fidelity = (field.canonical_fidelity + delta * 0.5).clamp(0.0, 1.0);
            }
            PhysicalPropertyKind::InformationAnomaly => {
                field.canonical_fidelity = (field.canonical_fidelity - delta * 0.5).clamp(0.0, 1.0);
            }
            PhysicalPropertyKind::Energy => {
                field.energy_density = (field.energy_density + delta * 0.5).clamp(0.0, 4.0);
            }
            PhysicalPropertyKind::Matter => {
                field.matter_density = (field.matter_density + delta * 0.5).clamp(0.0, 4.0);
            }
            _ => {}
        }
    }
    Cl13PerturbationReport {
        d_eff_after: field.d_eff,
        rho_overlap_after: field.rho_overlap,
        noise_perturbation_after: field.noise_perturbation,
        branch_shifted,
        new_branch_id: field.branch_id,
        vortex_regime_after: field.vortex_regime(),
    }
}

// ---------------------------------------------------------------------------
// C / WASM ABI Arenas
// ---------------------------------------------------------------------------
static mut CL13_STATE_OUT: [f32; 16] = [0.0; 16];
static mut CL13_BRIDGE_OUT: [f32; 8] = [0.0; 8];
static mut CL13_ACTIVE: Cl13FieldState = Cl13FieldState {
    chi_env: 8.9e10,
    nu_qumond: 1.0,
    inertial_mass_dressing: 0.0,
    d_eff: 3.0,
    d_r: 1.0,
    d_perp: 1.0,
    dbi_b0_ratio: 0.1,
    dbi_cs2: 0.99,
    noise_perturbation: 0.05,
    omega_c1: 0.5,
    omega_c2: 1.5,
    thermal_flux: 0.1,
    entropy_rate: 0.05,
    information_clarity: 0.9,
    emission_flux: 0.25,
    reflection_albedo: 0.30,
    canonical_fidelity: 0.95,
    energy_density: 0.50,
    matter_density: 0.90,
    rho_overlap: 0.01,
    eta_conservation: 0.5,
    acoustic_trap_radius: 10.0,
    acoustic_horizon_floor: 0.099,
    branch_id: 0,
    conservation_const: 3.004975,
};

fn sync_cl13_arena(f: &Cl13FieldState) {
    unsafe {
        CL13_STATE_OUT = [
            f.chi_env as f32,
            f.nu_qumond as f32,
            f.inertial_mass_dressing as f32,
            f.d_eff as f32,
            f.d_r as f32,
            f.d_perp as f32,
            f.dbi_b0_ratio as f32,
            f.dbi_cs2 as f32,
            f.noise_perturbation as f32,
            f.thermal_flux as f32,
            f.entropy_rate as f32,
            f.information_clarity as f32,
            f.rho_overlap as f32,
            f.acoustic_horizon_floor as f32,
            f.branch_id as f32,
            f.vortex_regime() as f32,
        ];
    }
}

#[no_mangle]
pub extern "C" fn t13_cl13_state_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(CL13_STATE_OUT) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_cl13_bridge_out_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(CL13_BRIDGE_OUT) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_cl13_init_planetary() {
    let f = Cl13FieldState::planetary_default();
    unsafe { CL13_ACTIVE = f; }
    sync_cl13_arena(&f);
}

#[no_mangle]
pub extern "C" fn t13_cl13_init_corridor(chi_env: f32, rho_overlap: f32) {
    let mut f = Cl13FieldState::deep_corridor_default();
    f.chi_env = (chi_env as f64).max(1e-6);
    f.step_conservation(rho_overlap as f64);
    unsafe { CL13_ACTIVE = f; }
    sync_cl13_arena(&f);
}

#[no_mangle]
pub extern "C" fn t13_cl13_step(new_rho_overlap: f32, noise_pert: f32, dbi_b0_ratio: f32) -> u32 {
    let mut f = unsafe { *core::ptr::addr_of!(CL13_ACTIVE) };
    f.noise_perturbation = (noise_pert as f64).max(0.0);
    f.dbi_b0_ratio = (dbi_b0_ratio as f64).clamp(0.0, 1.0);
    f.step_conservation(new_rho_overlap as f64);
    let vr = f.vortex_regime();
    unsafe { *core::ptr::addr_of_mut!(CL13_ACTIVE) = f; }
    sync_cl13_arena(&f);
    vr
}

#[no_mangle]
pub extern "C" fn t13_cl13_eval_facet_test(
    facet_id: u32,
    base_difficulty: f32,
    actor_boon: f32,
    actor_scale: i32,
) -> f32 {
    let table = canonical_facet_physics_table();
    let f = unsafe { *core::ptr::addr_of!(CL13_ACTIVE) };
    let res = evaluate_facet_against_cl13_field(
        facet_id as u8,
        base_difficulty,
        actor_boon,
        actor_scale,
        &f,
        &table,
    );
    unsafe {
        CL13_BRIDGE_OUT = [
            res.facet_id as f32,
            res.effective_difficulty,
            res.boon_modifier,
            res.scale_shift as f32,
            res.hazard_code as f32,
            res.expected_margin,
            0.0,
            0.0,
        ];
    }
    res.effective_difficulty
}

#[no_mangle]
pub extern "C" fn t13_cl13_apply_facet_outcome(facet_id: u32, margin: f32) -> u32 {
    let table = canonical_facet_physics_table();
    let mut f = unsafe { *core::ptr::addr_of!(CL13_ACTIVE) };
    let rep = apply_facet_outcome_to_cl13_field(facet_id as u8, margin, &mut f, &table);
    unsafe { *core::ptr::addr_of_mut!(CL13_ACTIVE) = f; }
    sync_cl13_arena(&f);
    rep.vortex_regime_after
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lorentzian_cl13_identities_and_antisymmetry() {
        let g0 = Cl13Multivector::gamma0();
        let g1 = Cl13Multivector::gamma1();
        let g2 = Cl13Multivector::gamma2();
        let g3 = Cl13Multivector::gamma3();
        let g5 = Cl13Multivector::gamma5();
        assert!((g0.geometric_product(&g0).scalar_part() - (-1.0)).abs() < 1e-12);
        assert!((g1.geometric_product(&g1).scalar_part() - 1.0).abs() < 1e-12);
        assert!((g5.geometric_product(&g5).scalar_part() - (-1.0)).abs() < 1e-12);

        // Hodge duality: gamma0 = -gamma5 * (gamma1 * gamma2 * gamma3)
        let vol = g1.geometric_product(&g2).geometric_product(&g3);
        let rhs = g5.geometric_product(&vol);
        assert!((g0.blades[1] + rhs.blades[1]).abs() < 1e-12);

        // Antisymmetry: psi ^ psi == 0, <psi_j ^ psi_k>_0 == 0
        let psi_a = Cl13Multivector::basis(0b0010);
        let psi_b = Cl13Multivector::basis(0b0100);
        assert_eq!(psi_a.wedge(&psi_a), Cl13Multivector::zero());
        assert_eq!(psi_a.wedge(&psi_b).scalar_part(), 0.0);
    }

    #[test]
    fn conservation_law_and_paradox_free_branch_shift() {
        let mut f = Cl13FieldState::deep_corridor_default();
        let c0 = f.d_eff + f.eta_conservation * (1.0 + f.rho_overlap).ln();
        f.step_conservation(2.5);
        let c1 = f.d_eff + f.eta_conservation * (1.0 + f.rho_overlap).ln();
        assert!((c1 - c0).abs() < 1e-9);

        let pred = predict_wormhole_transition(&f, -10.0);
        assert!(pred.throat_traversable);
        assert!(pred.ctc_paradox_avoided);
        assert_eq!(pred.target_branch_id, f.branch_id + 1);
    }

    #[test]
    fn user_corrected_24_facet_bridge_properties() {
        let table = canonical_facet_physics_table();
        let f = Cl13FieldState::deep_corridor_default();

        assert_eq!(table[8].property, PhysicalPropertyKind::InertialMass); // Inertia
        assert_eq!(table[23].property, PhysicalPropertyKind::Acceleration); // Zeal
        assert_eq!(table[6].property, PhysicalPropertyKind::Force); // Gossamer
        assert_eq!(table[1].property, PhysicalPropertyKind::MaterialLoad); // Burden
        assert_eq!(table[5].property, PhysicalPropertyKind::NoisePerturbation); // Fury
        assert_eq!(table[16].property, PhysicalPropertyKind::NoiseSuppression); // Quiet
        assert_eq!(table[3].property, PhysicalPropertyKind::SpatialVolumeSet); // Dominion
        assert_eq!(table[22].property, PhysicalPropertyKind::SpatialDistance); // Yonder
        assert_eq!(table[10].property, PhysicalPropertyKind::InformationClarity); // Key
        assert_eq!(table[4].property, PhysicalPropertyKind::InformationDeficit); // Enigma
        assert_eq!(table[21].property, PhysicalPropertyKind::AxiomaticInvariant); // Wyrd
        assert_eq!(table[11].property, PhysicalPropertyKind::DegreesOfFreedom); // Liberty

        assert_eq!(table[0].property, PhysicalPropertyKind::Emission); // Awe
        assert_eq!(table[9].property, PhysicalPropertyKind::Reflection); // Jeer
        assert_eq!(table[14].property, PhysicalPropertyKind::InformationFidelity); // Orthodox
        assert_eq!(table[7].property, PhysicalPropertyKind::InformationAnomaly); // Heresy
        assert_eq!(table[20].property, PhysicalPropertyKind::Energy); // Virtue
        assert_eq!(table[18].property, PhysicalPropertyKind::Matter); // Sin

        // All 24 facets now carry physical coupling
        for fid in [0u8, 7, 9, 14, 18, 20] {
            let r = evaluate_facet_against_cl13_field(fid, 10.0, 12.0, 0, &f, &table);
            assert!(r.boon_modifier.is_finite());
            assert!(r.boon_modifier.abs() > 0.0, "expected non-zero modifier for facet {}", fid);
        }
    }
}
