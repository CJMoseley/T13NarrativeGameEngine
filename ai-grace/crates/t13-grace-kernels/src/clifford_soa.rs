//! Structure-of-Arrays `[16][C]` multi-channel `Cl(4,0)` compute bank ("HIVE Vectors"),
//! Clifford RoPE (`SPEC_06 §4.2`), Third-Order GELE reversible rotors, rotational-equivariant
//! grade-norm SiLU gating, and entropy-gated Clifford attention (`SPEC_06 §5.2`).

use t13_grace_algebra::{
    Bivector4D, GeometricAlgebraEngine, LieAlgebraRotorMap, Multivector4D, Rotor4D,
};

/// Blade index ranges for each grade `g ∈ 0..=4` in `Multivector4D`.
pub const GRADE_RANGES: [(usize, usize); 5] = [
    (0, 1),   // Grade 0: scalar (1)
    (1, 5),   // Grade 1: vectors (e1..e4)
    (5, 11),  // Grade 2: bivectors (e12..e34)
    (11, 15), // Grade 3: trivectors (e123..e234)
    (15, 16), // Grade 4: pseudoscalar (e1234)
];

/// Smooth SiLU activation `x * sigmoid(x)`.
#[inline]
pub fn silu(x: f32) -> f32 {
    x / (1.0 + (-x).exp())
}

/// Structure-of-Arrays `[16][C]` bank of `Cl(4,0)` multivectors for coalesced SIMD/GPU access.
#[derive(Clone, Debug, PartialEq)]
pub struct CliffordBankSoA {
    pub num_channels: usize,
    pub lanes: [Vec<f32>; 16],
}

impl CliffordBankSoA {
    pub fn new(num_channels: usize) -> Self {
        Self {
            num_channels,
            lanes: std::array::from_fn(|_| vec![0.0_f32; num_channels]),
        }
    }

    pub fn from_multivectors(mvs: &[Multivector4D]) -> Self {
        let mut bank = Self::new(mvs.len());
        for (ch, mv) in mvs.iter().enumerate() {
            bank.set_mv(ch, mv);
        }
        bank
    }

    #[inline]
    pub fn get_mv(&self, ch: usize) -> Multivector4D {
        let mut blades = [0.0_f32; 16];
        for b in 0..16 {
            blades[b] = self.lanes[b][ch];
        }
        Multivector4D { blades }
    }

    #[inline]
    pub fn set_mv(&mut self, ch: usize, mv: &Multivector4D) {
        for b in 0..16 {
            self.lanes[b][ch] = mv.blades[b];
        }
    }

    pub fn channel_norm(&self, ch: usize) -> f32 {
        let mut sq = 0.0_f32;
        for b in 0..16 {
            let v = self.lanes[b][ch];
            sq += v * v;
        }
        sq.sqrt()
    }

    pub fn grade_norms(&self, ch: usize) -> [f32; 5] {
        let mut out = [0.0_f32; 5];
        for (g, &(start, end)) in GRADE_RANGES.iter().enumerate() {
            let mut sq = 0.0_f32;
            for b in start..end {
                let v = self.lanes[b][ch];
                sq += v * v;
            }
            out[g] = sq.sqrt();
        }
        out
    }

    /// Applies `SPEC_06 §4.2` Clifford RoPE at sequence position `pos` across the
    /// orthogonal `(e12, e34)` bivector planes using frequency `theta_c = base^(-2c / C)`.
    pub fn apply_clifford_rope(&mut self, pos: usize, base: f32) {
        let c_len = self.num_channels.max(1) as f32;
        let p = pos as f32;
        for ch in 0..self.num_channels {
            let exponent = -2.0 * (ch as f32) / c_len;
            let theta = p * base.powf(exponent);
            // Orthogonal commuting planes e12 (idx 0) and e34 (idx 5).
            let biv = Bivector4D::new(theta, 0.0, 0.0, 0.0, 0.0, theta * 0.5);
            let rotor = Rotor4D::exp_map(&biv);
            let mv = self.get_mv(ch).rotor_sandwich(&rotor);
            self.set_mv(ch, &mv);
        }
    }

    /// Forward reversible even-grade rotor transform: `M'_c = R_c * M_c * R_tilde_c`.
    /// When `rotors.len() < num_channels`, wraps cyclically over `rotors`.
    pub fn apply_rotors_reversible(&mut self, rotors: &[Rotor4D]) {
        if rotors.is_empty() {
            return;
        }
        for ch in 0..self.num_channels {
            let mut r = rotors[ch % rotors.len()];
            r.normalize();
            let mv = self.get_mv(ch).rotor_sandwich(&r);
            self.set_mv(ch, &mv);
        }
    }

    /// Exact inverse of `apply_rotors_reversible`: `M_c = R_tilde_c * M'_c * R_c`.
    /// Enables Third-Order GELE zero-activation-checkpoint recomputation.
    pub fn invert_rotors(&mut self, rotors: &[Rotor4D]) {
        if rotors.is_empty() {
            return;
        }
        for ch in 0..self.num_channels {
            let mut r = rotors[ch % rotors.len()];
            r.normalize();
            let r_inv = r.reverse();
            let mv = self.get_mv(ch).rotor_sandwich(&r_inv);
            self.set_mv(ch, &mv);
        }
    }

    /// Rotational-equivariant Grade-Norm SiLU gating:
    /// Scales every blade in grade `g` by `sigmoid(norm_g + bias_g)` so that
    /// `Gate(R * M * R_tilde) == R * Gate(M) * R_tilde` identically for any unit 4D rotor `R`.
    pub fn apply_grade_norm_silu_gate(&mut self, grade_biases: &[f32; 5]) {
        for ch in 0..self.num_channels {
            let norms = self.grade_norms(ch);
            for (g, &(start, end)) in GRADE_RANGES.iter().enumerate() {
                let n = norms[g];
                let gate = 1.0 / (1.0 + (-(n + grade_biases[g])).exp());
                for b in start..end {
                    self.lanes[b][ch] *= gate;
                }
            }
        }
    }

    pub fn l2_distance(&self, other: &Self) -> f32 {
        assert_eq!(self.num_channels, other.num_channels);
        let mut sq = 0.0_f32;
        for b in 0..16 {
            for ch in 0..self.num_channels {
                let d = self.lanes[b][ch] - other.lanes[b][ch];
                sq += d * d;
            }
        }
        sq.sqrt()
    }
}

/// Scalar part of `a * reverse(b)` restricted either to even Grades 0 & 2 (fast path)
/// or all 5 grades (full geometric path).
#[inline]
fn clifford_inner_score(a: &Multivector4D, b: &Multivector4D, full_grades: bool) -> f32 {
    if !full_grades {
        // Low-entropy fast path: Grade 0 (scalar) + Grade 2 (bivectors, sign-flipped by reverse)
        let mut s = a.blades[0] * b.blades[0];
        for i in 5..=10 {
            s += a.blades[i] * b.blades[i];
        }
        s / 7.0_f32.sqrt()
    } else {
        // Full 5-grade scalar inner product <a * reverse(b)>_0 = sum_i a_i * b_i in Euclidean Cl(4,0).
        let mut s = 0.0_f32;
        for i in 0..16 {
            s += a.blades[i] * b.blades[i];
        }
        s / 4.0 // sqrt(16)
    }
}

/// `SPEC_06 §5.2` Entropy-Gated Clifford Attention across channels/tokens.
///
/// - When `scalar_entropy < entropy_threshold`: runs the fast Grades 0 & 2 scoring path
///   and returns `(attended_bank, false)`.
/// - When `scalar_entropy >= entropy_threshold`: runs full 5-grade 16-blade scoring
///   and returns `(attended_bank, true)`.
pub fn entropy_gated_clifford_attention(
    q: &CliffordBankSoA,
    k: &CliffordBankSoA,
    v: &CliffordBankSoA,
    scalar_entropy: f32,
    entropy_threshold: f32,
) -> (CliffordBankSoA, bool) {
    let n = q.num_channels;
    assert_eq!(k.num_channels, n);
    assert_eq!(v.num_channels, n);
    let full_grades = scalar_entropy >= entropy_threshold;
    let mut out = CliffordBankSoA::new(n);
    if n == 0 {
        return (out, full_grades);
    }

    let mut scores = vec![0.0_f32; n];
    for i in 0..n {
        let qi = q.get_mv(i);
        let mut max_s = f32::NEG_INFINITY;
        for j in 0..n {
            let kj = k.get_mv(j);
            let s = clifford_inner_score(&qi, &kj, full_grades);
            scores[j] = s;
            if s > max_s {
                max_s = s;
            }
        }
        let mut denom = 0.0_f32;
        for s in &mut scores {
            *s = (*s - max_s).exp();
            denom += *s;
        }
        let inv = if denom > 1e-12 { 1.0 / denom } else { 0.0 };
        let mut acc = [0.0_f32; 16];
        for j in 0..n {
            let w = scores[j] * inv;
            for b in 0..16 {
                acc[b] += w * v.lanes[b][j];
            }
        }
        out.set_mv(i, &Multivector4D { blades: acc });
    }
    (out, full_grades)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reversible_rotors_invert_within_1e4_and_preserve_norm() {
        let mut mvs = Vec::new();
        for i in 0..8 {
            let f = (i as f32) * 0.25 + 0.5;
            let mut mv = Multivector4D::vector(f, -0.4 * f, 0.7, -1.1);
            mv.blades[0] = 0.3 * f;
            mv.blades[5] = -0.2;
            mv.blades[15] = 0.15;
            mvs.push(mv);
        }
        let orig = CliffordBankSoA::from_multivectors(&mvs);
        let rotors: Vec<Rotor4D> = (0..8)
            .map(|i| {
                let t = 0.3 + 0.17 * (i as f32);
                Rotor4D::exp_map(&Bivector4D::new(t, -0.2 * t, 0.1, 0.0, 0.25, 0.6 * t))
            })
            .collect();

        let mut work = orig.clone();
        work.apply_rotors_reversible(&rotors);
        for ch in 0..8 {
            assert!((work.channel_norm(ch) - orig.channel_norm(ch)).abs() < 1e-4);
        }
        work.invert_rotors(&rotors);
        assert!(work.l2_distance(&orig) < 1e-4);
    }

    #[test]
    fn clifford_rope_preserves_norm_and_grade_norm_gate_is_equivariant() {
        let mut mv = Multivector4D::vector(1.2, -0.8, 0.5, 0.9);
        mv.blades[0] = 0.4;
        mv.blades[6] = -0.7;
        mv.blades[11] = 0.3;
        let mut bank = CliffordBankSoA::from_multivectors(&[mv, mv]);
        let before = bank.channel_norm(0);
        bank.apply_clifford_rope(7, 10000.0);
        assert!((bank.channel_norm(0) - before).abs() < 1e-4);

        // Equivariance check: Gate(R M R~) == R Gate(M) R~
        let rotor = Rotor4D::exp_map(&Bivector4D::new(0.7, 0.0, 0.0, 0.0, 0.0, 0.45));
        let biases = [0.1, -0.2, 0.3, 0.0, -0.1];

        let mut lhs = CliffordBankSoA::from_multivectors(&[mv]);
        lhs.apply_rotors_reversible(&[rotor]);
        lhs.apply_grade_norm_silu_gate(&biases);

        let mut rhs = CliffordBankSoA::from_multivectors(&[mv]);
        rhs.apply_grade_norm_silu_gate(&biases);
        rhs.apply_rotors_reversible(&[rotor]);

        assert!(lhs.l2_distance(&rhs) < 1e-4);
    }

    #[test]
    fn entropy_gated_attention_switches_between_even_and_full_grades() {
        let mut m0 = Multivector4D::scalar(1.0);
        m0.blades[1] = 2.0; // Grade 1 only differentiates under full-grade mode
        let mut m1 = Multivector4D::scalar(1.0);
        m1.blades[1] = -2.0;

        let q = CliffordBankSoA::from_multivectors(&[m0, m1]);
        let k = q.clone();
        let v = CliffordBankSoA::from_multivectors(&[
            Multivector4D::vector(1.0, 0.0, 0.0, 0.0),
            Multivector4D::vector(0.0, 1.0, 0.0, 0.0),
        ]);

        let (low_out, full_low) = entropy_gated_clifford_attention(&q, &k, &v, 0.2, 0.5);
        assert!(!full_low);
        // Low entropy sees identical Grade 0 & 2 -> uniform 0.5/0.5 mix.
        assert!((low_out.lanes[1][0] - 0.5).abs() < 1e-5);

        let (high_out, full_high) = entropy_gated_clifford_attention(&q, &k, &v, 0.8, 0.5);
        assert!(full_high);
        // Full 5-grade sees Grade 1 alignment -> strongly attends to self (>0.8).
        assert!(high_out.lanes[1][0] > 0.8);
    }
}
