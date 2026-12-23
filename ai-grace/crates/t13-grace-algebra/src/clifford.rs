//! Euclidean 4D Clifford Geometric Algebra `Cl(4,0)` multivectors, rotors,
//! sandwich products, Lie-algebra exponential/logarithm maps, and SLERP.

/// Full 16-blade 4D Clifford Algebra `Cl(4,0)` multivector.
///
/// Blade ordering:
/// - `[0]`: Scalar (`1`)
/// - `[1..=4]`: Vectors (`e1, e2, e3, e4`)
/// - `[5..=10]`: Bivectors (`e12, e13, e14, e23, e24, e34`)
/// - `[11..=14]`: Trivectors (`e123, e124, e134, e234`)
/// - `[15]`: Pseudoscalar (`e1234`)
#[repr(C, align(64))]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Multivector4D {
    pub blades: [f32; 16],
}

/// 4D Rotor in the even subalgebra of `Cl(4,0)` (8 components).
#[repr(C, align(32))]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Rotor4D {
    pub scalar: f32,
    pub bivectors: [f32; 6], // e12, e13, e14, e23, e24, e34
    pub pseudoscalar: f32,   // e1234
}

/// Lie-algebra bivector generator for local parameter updates.
#[repr(C, align(32))]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Bivector4D {
    pub components: [f32; 6], // e12, e13, e14, e23, e24, e34
    pub _pad: [f32; 2],
}

const _: () = assert!(core::mem::size_of::<Multivector4D>() == 64);
const _: () = assert!(core::mem::align_of::<Multivector4D>() == 64);
const _: () = assert!(core::mem::size_of::<Rotor4D>() == 32);
const _: () = assert!(core::mem::align_of::<Rotor4D>() == 32);
const _: () = assert!(core::mem::size_of::<Bivector4D>() == 32);
const _: () = assert!(core::mem::align_of::<Bivector4D>() == 32);

/// Bitmask representation for each blade index in `Multivector4D`.
const BLADE_MASKS: [u8; 16] = [
    0b0000, // 0: 1
    0b0001, // 1: e1
    0b0010, // 2: e2
    0b0100, // 3: e3
    0b1000, // 4: e4
    0b0011, // 5: e12
    0b0101, // 6: e13
    0b1001, // 7: e14
    0b0110, // 8: e23
    0b1010, // 9: e24
    0b1100, // 10: e34
    0b0111, // 11: e123
    0b1011, // 12: e124
    0b1101, // 13: e134
    0b1110, // 14: e234
    0b1111, // 15: e1234
];

/// Reverse mapping from 4-bit basis mask to blade index.
const MASK_TO_BLADE: [usize; 16] = [
    0,  // 0000 -> 1
    1,  // 0001 -> e1
    2,  // 0010 -> e2
    5,  // 0011 -> e12
    3,  // 0100 -> e3
    6,  // 0101 -> e13
    8,  // 0110 -> e23
    11, // 0111 -> e123
    4,  // 1000 -> e4
    7,  // 1001 -> e14
    9,  // 1010 -> e24
    12, // 1011 -> e124
    10, // 1100 -> e34
    13, // 1101 -> e134
    14, // 1110 -> e234
    15, // 1111 -> e1234
];

/// Sign of multiplying canonical basis blades with bitmasks `a` and `b` in `Cl(4,0)`.
/// Counts the number of swaps needed to bring `a`'s basis vectors past `b`'s.
#[inline]
const fn basis_sign(a: u8, b: u8) -> f32 {
    let mut swaps: u32 = 0;
    let mut a_rem = a >> 1;
    let mut b_rem = b;
    while a_rem != 0 {
        swaps += (a_rem & b_rem).count_ones();
        a_rem >>= 1;
        b_rem &= 0x0F;
        // Count how many set bits in `a` are strictly greater than each bit in `b`.
    }
    // Recompute cleanly with exact canonical inversion count:
    let _ = swaps;
    let mut inv: u32 = 0;
    let mut i = 0;
    while i < 4 {
        if (b >> i) & 1 != 0 {
            let higher_mask = a >> (i + 1);
            inv += higher_mask.count_ones();
        }
        i += 1;
    }
    if inv & 1 == 0 {
        1.0
    } else {
        -1.0
    }
}

pub trait GeometricAlgebraEngine {
    fn geometric_product(&self, rhs: &Multivector4D) -> Multivector4D;
    fn reverse(&self) -> Multivector4D;
    fn rotor_sandwich(&self, rotor: &Rotor4D) -> Multivector4D;
    fn damped_rotor_step(&self, rotor: &Rotor4D, alpha: f32) -> Multivector4D;
    fn norm_sq(&self) -> f32;
    fn norm(&self) -> f32;
    fn normalize(&mut self);
}

pub trait LieAlgebraRotorMap {
    fn exp_map(bivector: &Bivector4D) -> Rotor4D;
    fn log_map(rotor: &Rotor4D) -> Bivector4D;
    fn slerp(r0: &Rotor4D, r1: &Rotor4D, t: f32) -> Rotor4D;
}

impl Default for Multivector4D {
    fn default() -> Self {
        Self::ZERO
    }
}

impl Multivector4D {
    pub const ZERO: Self = Self { blades: [0.0; 16] };

    pub const fn scalar(s: f32) -> Self {
        let mut blades = [0.0; 16];
        blades[0] = s;
        Self { blades }
    }

    pub const fn vector(e1: f32, e2: f32, e3: f32, e4: f32) -> Self {
        let mut blades = [0.0; 16];
        blades[1] = e1;
        blades[2] = e2;
        blades[3] = e3;
        blades[4] = e4;
        Self { blades }
    }

    pub fn l2_distance(&self, other: &Self) -> f32 {
        let mut sum = 0.0_f32;
        for i in 0..16 {
            let d = self.blades[i] - other.blades[i];
            sum += d * d;
        }
        sum.sqrt()
    }
}

impl GeometricAlgebraEngine for Multivector4D {
    fn geometric_product(&self, rhs: &Multivector4D) -> Multivector4D {
        let mut out = [0.0_f32; 16];
        for i in 0..16 {
            let a = self.blades[i];
            if a == 0.0 {
                continue;
            }
            let ma = BLADE_MASKS[i];
            for j in 0..16 {
                let b = rhs.blades[j];
                if b == 0.0 {
                    continue;
                }
                let mb = BLADE_MASKS[j];
                let idx = MASK_TO_BLADE[(ma ^ mb) as usize];
                out[idx] += basis_sign(ma, mb) * a * b;
            }
        }
        Multivector4D { blades: out }
    }

    fn reverse(&self) -> Multivector4D {
        let mut out = self.blades;
        // Grade 2 (bivectors) and grade 3 (trivectors) negate under reversion.
        for blade in &mut out[5..=14] {
            *blade = -*blade;
        }
        Multivector4D { blades: out }
    }

    fn rotor_sandwich(&self, rotor: &Rotor4D) -> Multivector4D {
        let r = rotor.to_multivector();
        let r_tilde = rotor.reverse().to_multivector();
        r.geometric_product(self).geometric_product(&r_tilde)
    }

    fn damped_rotor_step(&self, rotor: &Rotor4D, alpha: f32) -> Multivector4D {
        let transformed = self.rotor_sandwich(rotor);
        let one_minus_a = 1.0 - alpha;
        let mut out = [0.0_f32; 16];
        for i in 0..16 {
            out[i] = one_minus_a * self.blades[i] + alpha * transformed.blades[i];
        }
        let mut mv = Multivector4D { blades: out };
        mv.normalize();
        mv
    }

    fn norm_sq(&self) -> f32 {
        self.blades.iter().map(|v| v * v).sum()
    }

    fn norm(&self) -> f32 {
        self.norm_sq().sqrt()
    }

    fn normalize(&mut self) {
        let n = self.norm();
        if n > 1e-8 {
            let inv = 1.0 / n;
            for b in &mut self.blades {
                *b *= inv;
            }
        }
    }
}

impl Default for Bivector4D {
    fn default() -> Self {
        Self::ZERO
    }
}

impl Bivector4D {
    pub const ZERO: Self = Self {
        components: [0.0; 6],
        _pad: [0.0; 2],
    };

    pub const fn new(e12: f32, e13: f32, e14: f32, e23: f32, e24: f32, e34: f32) -> Self {
        Self {
            components: [e12, e13, e14, e23, e24, e34],
            _pad: [0.0; 2],
        }
    }

    pub fn norm_sq(&self) -> f32 {
        self.components.iter().map(|v| v * v).sum()
    }

    pub fn norm(&self) -> f32 {
        self.norm_sq().sqrt()
    }

    /// Pseudoscalar component of `B ^ B` = `2 (e12*e34 - e13*e24 + e14*e23)`.
    #[inline]
    pub fn wedge_self_pseudo(&self) -> f32 {
        let [b12, b13, b14, b23, b24, b34] = self.components;
        2.0 * (b12 * b34 - b13 * b24 + b14 * b23)
    }

    /// Hodge dual of a 4D bivector in `Cl(4,0)` (`e1234 * B` negated sign).
    #[inline]
    fn hodge_dual(&self) -> [f32; 6] {
        let [b12, b13, b14, b23, b24, b34] = self.components;
        [b34, -b24, b23, b14, -b13, b12]
    }
}

impl Default for Rotor4D {
    fn default() -> Self {
        Self::IDENTITY
    }
}

impl Rotor4D {
    pub const IDENTITY: Self = Self {
        scalar: 1.0,
        bivectors: [0.0; 6],
        pseudoscalar: 0.0,
    };

    pub fn to_multivector(&self) -> Multivector4D {
        let mut blades = [0.0; 16];
        blades[0] = self.scalar;
        blades[5..=10].copy_from_slice(&self.bivectors);
        blades[15] = self.pseudoscalar;
        Multivector4D { blades }
    }

    pub fn from_multivector(mv: &Multivector4D) -> Self {
        let mut bivectors = [0.0; 6];
        bivectors.copy_from_slice(&mv.blades[5..=10]);
        Self {
            scalar: mv.blades[0],
            bivectors,
            pseudoscalar: mv.blades[15],
        }
    }

    #[inline]
    pub fn reverse(&self) -> Self {
        Self {
            scalar: self.scalar,
            bivectors: [
                -self.bivectors[0],
                -self.bivectors[1],
                -self.bivectors[2],
                -self.bivectors[3],
                -self.bivectors[4],
                -self.bivectors[5],
            ],
            pseudoscalar: self.pseudoscalar,
        }
    }

    #[inline]
    pub fn compose(&self, rhs: &Self) -> Self {
        Self::from_multivector(&self.to_multivector().geometric_product(&rhs.to_multivector()))
    }

    #[inline]
    pub fn dot(&self, other: &Self) -> f32 {
        let mut s = self.scalar * other.scalar + self.pseudoscalar * other.pseudoscalar;
        for i in 0..6 {
            s += self.bivectors[i] * other.bivectors[i];
        }
        s
    }

    pub fn norm(&self) -> f32 {
        self.dot(self).max(0.0).sqrt()
    }

    pub fn normalize(&mut self) {
        let n = self.norm();
        if n > 1e-8 {
            let inv = 1.0 / n;
            self.scalar *= inv;
            for b in &mut self.bivectors {
                *b *= inv;
            }
            self.pseudoscalar *= inv;
        } else {
            *self = Self::IDENTITY;
        }
    }
}

impl LieAlgebraRotorMap for Rotor4D {
    /// Exact `Cl(4,0)` exponential map `exp(-B / 2)`.
    ///
    /// Supports both simple bivectors (`|w| < 1e-7`) and general 4D double-rotation
    /// bivectors (`B^2 = -s + w e1234`) by decomposing into two commuting orthogonal
    /// simple planes `B1, B2` so `R * R_tilde == 1` exactly.
    fn exp_map(bivector: &Bivector4D) -> Rotor4D {
        let norm = bivector.norm();
        if norm < 1e-8 {
            return Rotor4D::IDENTITY;
        }

        // Scale to -B/2 so `R * v * R_tilde` rotates by angle ||B||.
        let half = Bivector4D {
            components: [
                -0.5 * bivector.components[0],
                -0.5 * bivector.components[1],
                -0.5 * bivector.components[2],
                -0.5 * bivector.components[3],
                -0.5 * bivector.components[4],
                -0.5 * bivector.components[5],
            ],
            _pad: [0.0; 2],
        };

        let s = half.norm_sq();
        let w = half.wedge_self_pseudo();

        if w.abs() < 1e-7 * s.max(1.0) {
            // Simple bivector fast path.
            let theta = s.sqrt();
            let scale = theta.sin() / theta;
            let mut bivectors = [0.0; 6];
            for i in 0..6 {
                bivectors[i] = scale * half.components[i];
            }
            return Rotor4D {
                scalar: theta.cos(),
                bivectors,
                pseudoscalar: 0.0,
            };
        }

        // General 4D double-rotation decomposition using self-dual/anti-self-dual split.
        // B_+ = (B + *B)/2, B_- = (B - *B)/2 commute in Cl(4,0).
        let dual = half.hodge_dual();
        let mut bp = [0.0_f32; 6];
        let mut bm = [0.0_f32; 6];
        for i in 0..6 {
            bp[i] = 0.5 * (half.components[i] + dual[i]);
            bm[i] = 0.5 * (half.components[i] - dual[i]);
        }

        // Compute norms of self-dual and anti-self-dual halves via direct Cl(4,0) formula:
        // (B_+)^2 = -alpha^2 (1 + e1234), (B_-)^2 = -beta^2 (1 - e1234)
        let alpha = (0.5 * (s + w).max(0.0)).sqrt();
        let beta = (0.5 * (s - w).max(0.0)).sqrt();

        // exp(B_+) = cos(alpha) + sin(alpha)/alpha * B_+
        // Wait: (B_+)^2 = -alpha^2 * (1 + I), so for unit self-dual I_+ = (1+I)/2,
        // exp(B_+) = I_- + cos(theta_p) I_+ + sin(theta_p)/theta_p * B_+,
        // where theta_p = sqrt(2) * alpha = sqrt((s + w)).
        let theta_p = (s + w).max(0.0).sqrt();
        let theta_m = (s - w).max(0.0).sqrt();
        let _ = (alpha, beta);

        let cp = theta_p.cos();
        let cm = theta_m.cos();
        let sp = if theta_p > 1e-7 {
            theta_p.sin() / theta_p
        } else {
            1.0
        };
        let sm = if theta_m > 1e-7 {
            theta_m.sin() / theta_m
        } else {
            1.0
        };

        let mut bivectors = [0.0_f32; 6];
        for i in 0..6 {
            bivectors[i] = sp * bp[i] + sm * bm[i];
        }

        let mut r = Rotor4D {
            scalar: 0.5 * (cp + cm),
            bivectors,
            pseudoscalar: 0.5 * (cm - cp),
        };
        r.normalize();
        r
    }

    /// Inverse of `exp_map` returning the Lie-algebra bivector generator `B`.
    /// Exact for simple rotors and accurate first-order/self-dual recovery for general rotors.
    fn log_map(rotor: &Rotor4D) -> Bivector4D {
        let mut r = *rotor;
        r.normalize();
        if r.scalar < 0.0 {
            r.scalar = -r.scalar;
            for b in &mut r.bivectors {
                *b = -*b;
            }
            r.pseudoscalar = -r.pseudoscalar;
        }

        if r.pseudoscalar.abs() < 1e-6 {
            let b_norm_sq: f32 = r.bivectors.iter().map(|v| v * v).sum();
            let b_norm = b_norm_sq.sqrt();
            if b_norm < 1e-8 {
                return Bivector4D::ZERO;
            }
            let theta = b_norm.atan2(r.scalar);
            let scale = -2.0 * theta / b_norm;
            return Bivector4D {
                components: [
                    scale * r.bivectors[0],
                    scale * r.bivectors[1],
                    scale * r.bivectors[2],
                    scale * r.bivectors[3],
                    scale * r.bivectors[4],
                    scale * r.bivectors[5],
                ],
                _pad: [0.0; 2],
            };
        }

        // General double-rotation rotor recovery via self-dual / anti-self-dual split.
        let cp = (r.scalar + r.pseudoscalar).clamp(-1.0, 1.0);
        let cm = (r.scalar - r.pseudoscalar).clamp(-1.0, 1.0);
        let b_dual = Bivector4D {
            components: r.bivectors,
            _pad: [0.0; 2],
        }
        .hodge_dual();
        let mut bp = [0.0_f32; 6];
        let mut bm = [0.0_f32; 6];
        for i in 0..6 {
            bp[i] = 0.5 * (r.bivectors[i] + b_dual[i]);
            bm[i] = 0.5 * (r.bivectors[i] - b_dual[i]);
        }
        let sp_norm = (0.5_f32 * bp.iter().map(|v| v * v).sum::<f32>()).sqrt() * 2.0_f32.sqrt();
        let sm_norm = (0.5_f32 * bm.iter().map(|v| v * v).sum::<f32>()).sqrt() * 2.0_f32.sqrt();
        let tp = sp_norm.atan2(cp);
        let tm = sm_norm.atan2(cm);
        let fp = if sp_norm > 1e-7 { tp / sp_norm } else { 1.0 };
        let fm = if sm_norm > 1e-7 { tm / sm_norm } else { 1.0 };

        Bivector4D {
            components: [
                -2.0 * (fp * bp[0] + fm * bm[0]),
                -2.0 * (fp * bp[1] + fm * bm[1]),
                -2.0 * (fp * bp[2] + fm * bm[2]),
                -2.0 * (fp * bp[3] + fm * bm[3]),
                -2.0 * (fp * bp[4] + fm * bm[4]),
                -2.0 * (fp * bp[5] + fm * bm[5]),
            ],
            _pad: [0.0; 2],
        }
    }

    /// Spherical Linear Interpolation (SLERP) on the unit rotor manifold.
    fn slerp(r0: &Rotor4D, r1: &Rotor4D, t: f32) -> Rotor4D {
        let mut a = *r0;
        let mut b = *r1;
        a.normalize();
        b.normalize();

        let mut dot = a.dot(&b);
        if dot < 0.0 {
            dot = -dot;
            b.scalar = -b.scalar;
            for v in &mut b.bivectors {
                *v = -*v;
            }
            b.pseudoscalar = -b.pseudoscalar;
        }

        let (wa, wb) = if dot > 0.9995 {
            (1.0 - t, t)
        } else {
            let theta = dot.clamp(-1.0, 1.0).acos();
            let sin_theta = theta.sin();
            (((1.0 - t) * theta).sin() / sin_theta, (t * theta).sin() / sin_theta)
        };

        let mut out = Rotor4D {
            scalar: wa * a.scalar + wb * b.scalar,
            bivectors: [
                wa * a.bivectors[0] + wb * b.bivectors[0],
                wa * a.bivectors[1] + wb * b.bivectors[1],
                wa * a.bivectors[2] + wb * b.bivectors[2],
                wa * a.bivectors[3] + wb * b.bivectors[3],
                wa * a.bivectors[4] + wb * b.bivectors[4],
                wa * a.bivectors[5] + wb * b.bivectors[5],
            ],
            pseudoscalar: wa * a.pseudoscalar + wb * b.pseudoscalar,
        };
        out.normalize();
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clifford_basis_identities_and_associativity() {
        let mut e12 = Multivector4D::ZERO;
        e12.blades[5] = 1.0;
        let e12_sq = e12.geometric_product(&e12);
        assert!((e12_sq.blades[0] + 1.0).abs() < 1e-6);

        let mut ps = Multivector4D::ZERO;
        ps.blades[15] = 1.0;
        let ps_sq = ps.geometric_product(&ps);
        assert!((ps_sq.blades[0] - 1.0).abs() < 1e-6);

        let a = Multivector4D::vector(1.2, -0.5, 0.7, 2.1);
        let b = Multivector4D::vector(-0.3, 1.5, 0.4, -0.8);
        let c = Multivector4D::vector(0.6, 0.9, -1.1, 0.2);
        let lhs = a.geometric_product(&b).geometric_product(&c);
        let rhs = a.geometric_product(&b.geometric_product(&c));
        assert!(lhs.l2_distance(&rhs) < 1e-5);
    }

    #[test]
    fn exp_map_simple_and_double_rotation_preserve_norm() {
        let v = Multivector4D::vector(1.0, 2.0, -1.5, 0.5);
        let v_norm = v.norm();

        // Simple rotor (e12 plane)
        let b_simple = Bivector4D::new(0.8, 0.0, 0.0, 0.0, 0.0, 0.0);
        let r_simple = Rotor4D::exp_map(&b_simple);
        let prod = r_simple.compose(&r_simple.reverse());
        assert!((prod.scalar - 1.0).abs() < 1e-5);
        let vr = v.rotor_sandwich(&r_simple);
        assert!((vr.norm() - v_norm).abs() < 1e-4);

        let recovered = Rotor4D::log_map(&r_simple);
        for i in 0..6 {
            assert!((recovered.components[i] - b_simple.components[i]).abs() < 1e-4);
        }

        // General double-rotation bivector (e12 + e34)
        let b_double = Bivector4D::new(0.6, 0.0, 0.0, 0.0, 0.0, 0.9);
        let r_double = Rotor4D::exp_map(&b_double);
        assert!(r_double.pseudoscalar.abs() > 1e-4);
        let prod_d = r_double.compose(&r_double.reverse());
        assert!((prod_d.scalar - 1.0).abs() < 1e-4);
        assert!(prod_d.pseudoscalar.abs() < 1e-4);
        let vd = v.rotor_sandwich(&r_double);
        assert!((vd.norm() - v_norm).abs() < 1e-4);
    }

    #[test]
    fn slerp_endpoints_and_midpoint() {
        let r0 = Rotor4D::IDENTITY;
        let r1 = Rotor4D::exp_map(&Bivector4D::new(0.7, -0.3, 0.2, 0.0, 0.0, 0.0));
        let s0 = Rotor4D::slerp(&r0, &r1, 0.0);
        let s1 = Rotor4D::slerp(&r0, &r1, 1.0);
        let sm = Rotor4D::slerp(&r0, &r1, 0.5);
        assert!((s0.dot(&r0) - 1.0).abs() < 1e-5);
        assert!((s1.dot(&r1) - 1.0).abs() < 1e-5);
        assert!((sm.norm() - 1.0).abs() < 1e-5);
    }
}
