//! Column-major Cubic Cox-de Boor KAN B-Spline Vertical Striping (`SPEC_05 §4–5`, `SPEC_13 §7`),
//! Inverted-Choice Nano-Experts (`d_nano = 64`) + `NACTE` Entropy Bypass Highway,
//! `KraitDirector` pressure-aware sparsity gating, and fail-closed `NodensStandingWaveDetector`
//! (`SPEC_12 §6.2`, default OFF).

use t13_grace_core::ExecutionMode;

use crate::clifford_soa::silu;

/// Column-major cubic (`k = 3`) B-spline stripe for Kolmogorov-Arnold Networks (KAN).
/// Uses a clamped uniform knot vector over `[x_min, x_max]` so the basis functions
/// satisfy exact partition of unity `sum_i B_i(x) == 1.0` across `[x_min, x_max]`.
#[derive(Clone, Debug)]
pub struct KanSplineStripe {
    pub x_min: f32,
    pub x_max: f32,
    pub num_intervals: usize,
    pub knots: Vec<f32>,
    pub coeffs: Vec<f32>, // length = num_intervals + 3
    pub w_base: f32,
    pub w_spline: f32,
}

impl KanSplineStripe {
    pub fn new(x_min: f32, x_max: f32, num_intervals: usize, w_base: f32, w_spline: f32) -> Self {
        let g = num_intervals.max(1);
        let p = 3usize; // cubic
        let num_basis = g + p;
        // Clamped knot vector length = num_basis + p + 1 = g + 7
        let mut knots = Vec::with_capacity(num_basis + p + 1);
        for _ in 0..=p {
            knots.push(x_min);
        }
        let step = (x_max - x_min) / (g as f32);
        for i in 1..g {
            knots.push(x_min + (i as f32) * step);
        }
        for _ in 0..=p {
            knots.push(x_max);
        }
        Self {
            x_min,
            x_max,
            num_intervals: g,
            knots,
            coeffs: vec![0.0_f32; num_basis],
            w_base,
            w_spline,
        }
    }

    pub fn num_basis(&self) -> usize {
        self.coeffs.len()
    }

    /// Evaluates the cubic Cox-de Boor B-spline basis vector `B(x)` for clamped input `x`.
    pub fn eval_basis(&self, x_raw: f32) -> Vec<f32> {
        let p = 3usize;
        let n = self.num_basis();
        let x = x_raw.clamp(self.x_min, self.x_max);
        let mut b = vec![0.0_f32; n + p];

        // Order 0 basis
        for i in 0..(n + p) {
            let left = self.knots[i];
            let right = self.knots[i + 1];
            if (x >= left && x < right) || (x == self.x_max && i == n - 1 && right == self.x_max) {
                b[i] = 1.0;
            }
        }
        // If x == x_max and multiple clamped knots sit at right edge, ensure single active interval
        if x == self.x_max {
            b.fill(0.0);
            b[n - 1] = 1.0;
        }

        // Cox-de Boor recursion for degrees d = 1..=3
        for d in 1..=p {
            let mut next = vec![0.0_f32; n + p - d];
            for i in 0..next.len() {
                let d1 = self.knots[i + d] - self.knots[i];
                let term1 = if d1.abs() > 1e-12 {
                    ((x - self.knots[i]) / d1) * b[i]
                } else {
                    0.0
                };
                let d2 = self.knots[i + d + 1] - self.knots[i + 1];
                let term2 = if d2.abs() > 1e-12 {
                    ((self.knots[i + d + 1] - x) / d2) * b[i + 1]
                } else {
                    0.0
                };
                next[i] = term1 + term2;
            }
            b = next;
        }
        b.truncate(n);
        b
    }

    /// Computes `phi(x) = w_base * SiLU(x) + w_spline * sum_k c_k B_k(x)`.
    #[inline]
    pub fn eval(&self, x: f32) -> f32 {
        let basis = self.eval_basis(x);
        let mut spline_val = 0.0_f32;
        for (c, b) in self.coeffs.iter().zip(basis.iter()) {
            spline_val += c * b;
        }
        self.w_base * silu(x) + self.w_spline * spline_val
    }
}

/// Output of `InvertedNanoExpertRouter::route_and_eval`.
#[derive(Clone, Debug)]
pub struct NanoExpertOutput {
    pub bypassed_via_nacte: bool,
    pub active_experts: usize,
    pub outputs: Vec<Vec<f32>>,
}

/// Inverted-Choice Nano-Expert Router (`d_nano = 64` default) with `NACTE` Entropy Bypass Highway.
///
/// Unlike standard token-choice MoE (which suffers load imbalance), each Nano-Expert selects
/// its top-`capacity` tokens by affinity score, and low-entropy tokens bypass MoE entirely.
#[derive(Clone, Debug)]
pub struct InvertedNanoExpertRouter {
    pub num_experts: usize,
    pub d_nano: usize,
    pub epsilon_bypass: f32,
    pub expert_keys: Vec<Vec<f32>>,   // [num_experts][d_nano]
    pub expert_scales: Vec<f32>,      // [num_experts]
}

impl InvertedNanoExpertRouter {
    pub fn new(num_experts: usize, d_nano: usize, epsilon_bypass: f32) -> Self {
        let mut expert_keys = Vec::with_capacity(num_experts);
        let mut expert_scales = Vec::with_capacity(num_experts);
        for e in 0..num_experts {
            let mut key = vec![0.0_f32; d_nano];
            for (d, slot) in key.iter_mut().enumerate() {
                let phase = ((e * 31 + d * 17) as f32) * 0.13;
                *slot = phase.sin() / (d_nano.max(1) as f32).sqrt();
            }
            expert_keys.push(key);
            expert_scales.push(0.25 + 0.05 * ((e % 4) as f32));
        }
        Self {
            num_experts,
            d_nano,
            epsilon_bypass,
            expert_keys,
            expert_scales,
        }
    }

    /// Routes `tokens` (`[T][d_nano]`) through experts (capped by `sparsity_ratio` in `(0, 1]`).
    /// When `scalar_entropy < epsilon_bypass`, activates the `NACTE` entropy bypass highway.
    pub fn route_and_eval(
        &self,
        tokens: &[Vec<f32>],
        scalar_entropy: f32,
        capacity_per_expert: usize,
        sparsity_ratio: f32,
    ) -> NanoExpertOutput {
        if scalar_entropy < self.epsilon_bypass || tokens.is_empty() || self.num_experts == 0 {
            return NanoExpertOutput {
                bypassed_via_nacte: true,
                active_experts: 0,
                outputs: tokens.to_vec(),
            };
        }

        let active_experts = (((self.num_experts as f32) * sparsity_ratio.clamp(0.1, 1.0)).ceil()
            as usize)
            .clamp(1, self.num_experts);
        let cap = capacity_per_expert.clamp(1, tokens.len());
        let mut outputs = tokens.to_vec();

        for e in 0..active_experts {
            let key = &self.expert_keys[e];
            let mut scored: Vec<(usize, f32)> = tokens
                .iter()
                .enumerate()
                .map(|(t_idx, tok)| {
                    let dot: f32 = tok
                        .iter()
                        .zip(key.iter())
                        .map(|(a, b)| a * b)
                        .sum();
                    (t_idx, dot)
                })
                .collect();
            scored.sort_by(|a, b| b.1.total_cmp(&a.1));

            for &(t_idx, affinity) in scored.iter().take(cap) {
                let gate = 1.0 / (1.0 + (-affinity).exp());
                let scale = self.expert_scales[e] * gate;
                for (o, k_val) in outputs[t_idx].iter_mut().zip(key.iter()) {
                    *o += scale * silu(*o + *k_val);
                }
            }
        }

        NanoExpertOutput {
            bypassed_via_nacte: false,
            active_experts,
            outputs,
        }
    }
}

/// Decision returned by `KraitDirector::select_mode`.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct DirectorDecision {
    pub mode: ExecutionMode,
    pub sparsity_ratio: f32, // 1.0 = full experts, 0.5 = 50% pressure-throttled sparsity
    pub enable_upthinking: bool,
}

/// `KraitDirector` pressure-aware execution & sparsity governor.
/// Enforces 50% sparsity cap and Reflexive fallback whenever `system_pressure > 0.8`.
#[derive(Copy, Clone, Debug)]
pub struct KraitDirector {
    pub entropy_upthink_threshold: f32,
    pub pressure_throttle_threshold: f32,
}

impl Default for KraitDirector {
    fn default() -> Self {
        Self {
            entropy_upthink_threshold: 0.45,
            pressure_throttle_threshold: 0.80,
        }
    }
}

impl KraitDirector {
    pub fn select_mode(&self, entropy: f32, system_pressure: f32) -> DirectorDecision {
        if system_pressure > self.pressure_throttle_threshold {
            DirectorDecision {
                mode: ExecutionMode::Reflexive,
                sparsity_ratio: 0.50,
                enable_upthinking: false,
            }
        } else if entropy >= self.entropy_upthink_threshold {
            DirectorDecision {
                mode: ExecutionMode::Cognitive,
                sparsity_ratio: 1.0,
                enable_upthinking: true,
            }
        } else {
            DirectorDecision {
                mode: ExecutionMode::Reflexive,
                sparsity_ratio: 0.75,
                enable_upthinking: false,
            }
        }
    }
}

/// `SPEC_12 §6.2` Fail-Closed Normalized Standing-Wave Loop Detector ("Nodens").
///
/// - **Default OFF** (`enabled = false`): never prematurely halts unless explicitly enabled.
/// - **Fail-Closed**: NaN/Inf or short sequences (`iterations < min_iterations`) return `false`.
#[derive(Clone, Debug)]
pub struct NodensStandingWaveDetector {
    pub enabled: bool,
    pub drift_threshold: f32,
    pub min_iterations: usize,
    pub stable_checks_required: usize,
    iterations: usize,
    consecutive_stable: usize,
    prev_state: Option<Vec<f32>>,
}

impl Default for NodensStandingWaveDetector {
    fn default() -> Self {
        Self {
            enabled: false, // Default OFF per SPEC_12 §6.2
            drift_threshold: 1e-3,
            min_iterations: 4,
            stable_checks_required: 2,
            iterations: 0,
            consecutive_stable: 0,
            prev_state: None,
        }
    }
}

impl NodensStandingWaveDetector {
    pub fn reset(&mut self) {
        self.iterations = 0;
        self.consecutive_stable = 0;
        self.prev_state = None;
    }

    /// Observes the latest hidden state vector and returns `true` ONLY when:
    /// 1. `enabled == true`,
    /// 2. All elements are finite (fail-closed on NaN/Inf),
    /// 3. `iterations >= min_iterations`, and
    /// 4. Normalized relative drift `||s_t - s_{t-1}|| / (||s_t|| + 1e-6) < drift_threshold`
    ///    for `stable_checks_required` consecutive steps.
    pub fn observe(&mut self, state: &[f32]) -> bool {
        if !self.enabled || state.is_empty() || state.iter().any(|v| !v.is_finite()) {
            self.consecutive_stable = 0;
            return false;
        }
        self.iterations += 1;
        if let Some(prev) = &self.prev_state {
            if prev.len() != state.len() {
                self.consecutive_stable = 0;
                self.prev_state = Some(state.to_vec());
                return false;
            }
            let mut diff_sq = 0.0_f32;
            let mut norm_sq = 0.0_f32;
            for (&a, &b) in state.iter().zip(prev.iter()) {
                let d = a - b;
                diff_sq += d * d;
                norm_sq += a * a;
            }
            let rel_drift = diff_sq.sqrt() / (norm_sq.sqrt() + 1e-6);
            if rel_drift < self.drift_threshold {
                self.consecutive_stable += 1;
            } else {
                self.consecutive_stable = 0;
            }
        }
        self.prev_state = Some(state.to_vec());
        self.iterations >= self.min_iterations
            && self.consecutive_stable >= self.stable_checks_required
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kan_cubic_bspline_satisfies_partition_of_unity() {
        let mut stripe = KanSplineStripe::new(-2.0, 2.0, 6, 0.5, 1.0);
        for c in &mut stripe.coeffs {
            *c = 1.0;
        }
        for i in 0..=40 {
            let x = -2.0 + 4.0 * (i as f32) / 40.0;
            let basis = stripe.eval_basis(x);
            let sum: f32 = basis.iter().sum();
            assert!((sum - 1.0).abs() < 1e-5, "partition of unity failed at x={x}: sum={sum}");
            let expected = 0.5 * silu(x) + 1.0;
            assert!((stripe.eval(x) - expected).abs() < 1e-4);
        }
    }

    #[test]
    fn nacte_bypass_and_krait_director_enforce_50pct_pressure_sparsity() {
        let router = InvertedNanoExpertRouter::new(8, 64, 0.25);
        let tokens = vec![vec![0.5_f32; 64]; 4];

        let bypassed = router.route_and_eval(&tokens, 0.10, 2, 1.0);
        assert!(bypassed.bypassed_via_nacte);
        assert_eq!(bypassed.active_experts, 0);

        let director = KraitDirector::default();
        let pressured = director.select_mode(0.9, 0.85);
        assert_eq!(pressured.mode, ExecutionMode::Reflexive);
        assert!((pressured.sparsity_ratio - 0.50).abs() < 1e-6);

        let routed = router.route_and_eval(&tokens, 0.9, 2, pressured.sparsity_ratio);
        assert!(!routed.bypassed_via_nacte);
        assert_eq!(routed.active_experts, 4); // 50% of 8 experts
    }

    #[test]
    fn nodens_detector_is_default_off_and_fail_closed() {
        let mut det = NodensStandingWaveDetector::default();
        assert!(!det.enabled);
        for _ in 0..10 {
            assert!(!det.observe(&[1.0, 0.0, 0.0]));
        }

        det.enabled = true;
        det.reset();
        // Needs min_iterations=4 and stable_checks=2
        assert!(!det.observe(&[1.0, 0.0, 0.0]));
        assert!(!det.observe(&[1.0, 0.0, 0.0]));
        assert!(!det.observe(&[1.0, 0.0, 0.0]));
        assert!(det.observe(&[1.0, 0.0, 0.0]));

        // Fail-closed on NaN
        assert!(!det.observe(&[f32::NAN, 0.0, 0.0]));
    }
}
