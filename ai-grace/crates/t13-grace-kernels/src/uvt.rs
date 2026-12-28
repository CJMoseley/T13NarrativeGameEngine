//! `SPEC_16` Universal Vector Translator (UVT):
//! Translates arbitrary dense latent embeddings (e.g., Gemma 4 `d=1536` / `d=2560`)
//! into `CliffordBankSoA` (`[16][C]` compute banks) and local 4D Portolan polar
//! coordinates `(θ1, θ2, θ3, ρ)` for `CascadingReferentPyramid` memory indexing.

use t13_grace_algebra::Multivector4D;
use t13_grace_memory::CascadingReferentPyramid;

use crate::clifford_soa::CliffordBankSoA;

/// Deterministic projection profile mapping dense `in_dim` latents into `[16][num_channels]` SoA.
#[derive(Clone, Debug)]
pub struct ProjectionProfile {
    pub in_dim: usize,
    pub num_channels: usize,
    pub w_rot: Vec<f32>,   // length = num_channels * 6 (bivector mixing weights)
    pub w_scale: Vec<f32>, // length = num_channels * 16 (blade scaling weights)
}

impl ProjectionProfile {
    /// Creates a deterministic, seeded `ProjectionProfile` with unit-RMS scales.
    pub fn deterministic(in_dim: usize, num_channels: usize, seed: u64) -> Self {
        let mut state = seed ^ 0x9E37_79B9_7F4A_7C15;
        let mut next_f32 = || -> f32 {
            state ^= state >> 12;
            state ^= state << 25;
            state ^= state >> 27;
            let u = state.wrapping_mul(0x2545_F491_4F6C_DD1D);
            ((u >> 40) as f32) / ((1u32 << 24) as f32) * 2.0 - 1.0
        };

        let w_rot = (0..num_channels * 6).map(|_| next_f32() * 0.25).collect();
        let w_scale = (0..num_channels * 16)
            .map(|_| 0.75 + 0.25 * next_f32())
            .collect();

        Self {
            in_dim: in_dim.max(1),
            num_channels: num_channels.max(1),
            w_rot,
            w_scale,
        }
    }

    /// Projects a unit-normalized `N`-D latent vector into a `[16][num_channels]` `CliffordBankSoA`.
    pub fn project_latent_to_soa(&self, latent: &[f32]) -> CliffordBankSoA {
        let mut bank = CliffordBankSoA::new(self.num_channels);
        if latent.is_empty() {
            return bank;
        }
        let norm_sq: f32 = latent.iter().filter(|v| v.is_finite()).map(|v| v * v).sum();
        let inv_norm = if norm_sq > 1e-12 {
            1.0 / norm_sq.sqrt()
        } else {
            0.0
        };

        // Fold normalized latent slices deterministically into 16 blades per channel.
        for ch in 0..self.num_channels {
            let mut blades = [0.0_f32; 16];
            for b in 0..16 {
                let stride = (self.num_channels * 16).max(1);
                let mut acc = 0.0_f32;
                let mut idx = (ch * 16 + b) % latent.len();
                let hops = (latent.len() / stride).clamp(1, 8);
                for h in 0..hops {
                    let v = latent[idx];
                    if v.is_finite() {
                        let sign = if ((ch + b + h) & 1) == 0 { 1.0 } else { -1.0 };
                        acc += sign * v * inv_norm;
                    }
                    idx = (idx + stride) % latent.len();
                }
                let scale = self.w_scale[ch * 16 + b];
                blades[b] = acc * scale;
            }
            // Inject grade-2 bivector mixing from `w_rot` so geometric products carry phase.
            for r in 0..6 {
                blades[5 + r] += self.w_rot[ch * 6 + r] * blades[1 + (r % 4)];
            }
            bank.set_mv(ch, &Multivector4D { blades });
        }
        bank
    }
}

/// Converts the Grade-1 vector `(e1, e2, e3, e4)` of a 4D Clifford multivector into
/// Portolan 4D hyperspherical/polar coordinates `[θ1, θ2, θ3, ρ]`:
/// - `ρ  = sqrt(x1^2 + x2^2 + x3^2 + x4^2)`
/// - `θ1 = acos(x1 / ρ)` in `[0, π]`
/// - `θ2 = acos(x2 / sqrt(x2^2 + x3^2 + x4^2))` in `[0, π]`
/// - `θ3 = atan2(x4, x3)` in `(-π, π]`
pub fn project_to_portolan_polar(mv: &Multivector4D) -> [f64; 4] {
    let x1 = mv.blades[1] as f64;
    let x2 = mv.blades[2] as f64;
    let x3 = mv.blades[3] as f64;
    let x4 = mv.blades[4] as f64;
    let rho = (x1 * x1 + x2 * x2 + x3 * x3 + x4 * x4).sqrt();
    if rho < 1e-12 {
        return [0.0, 0.0, 0.0, 0.0];
    }
    let theta1 = (x1 / rho).clamp(-1.0, 1.0).acos();
    let r234 = (x2 * x2 + x3 * x3 + x4 * x4).sqrt();
    let theta2 = if r234 < 1e-12 {
        0.0
    } else {
        (x2 / r234).clamp(-1.0, 1.0).acos()
    };
    let theta3 = x4.atan2(x3);
    [theta1, theta2, theta3, rho]
}

/// Exact inverse of `project_to_portolan_polar`: reconstructs Grade-1 4D vector `(e1..e4)`.
pub fn portolan_polar_to_vector4(polar: [f64; 4]) -> Multivector4D {
    let [t1, t2, t3, rho] = polar;
    let s1 = t1.sin();
    let s2 = t2.sin();
    let x1 = rho * t1.cos();
    let x2 = rho * s1 * t2.cos();
    let x3 = rho * s1 * s2 * t3.cos();
    let x4 = rho * s1 * s2 * t3.sin();
    Multivector4D::vector(x1 as f32, x2 as f32, x3 as f32, x4 as f32)
}

/// Cross-model **Shared-Portolan Projector** mapping embeddings from distinct teacher
/// architectures (`gemma4:e2b` `d=1536`, `e4b` `d=2560`, `26b` MoE, `31b` dense) into
/// one canonical 4D Portolan coordinate frame and identical 6-ring `CascadingReferentPyramid`.
///
/// Because distances to the 63 canonical landmarks are invariant under any orthogonal
/// rotation $Q_m \in O(d_m)$ and width zero-padding, normalizing by the teacher's
/// pairwise RMS landmark distance $\sigma_m$ makes all teachers address the same Portolan space.
#[derive(Clone, Debug)]
pub struct CanonicalPortolanProjector {
    pub teacher_dim: usize,
    pub rms_scale: f64,
    pub canonical_rms_scale: f64,
    pub landmarks_unit: Vec<Vec<f32>>,
    pub canonical_coords_4d: Vec<[f64; 4]>,
}

impl CanonicalPortolanProjector {
    pub fn calibrate(
        landmark_embeddings: &[Vec<f32>],
        canonical_coords_4d: &[[f64; 4]; 63],
    ) -> Result<Self, String> {
        if landmark_embeddings.len() != 63 {
            return Err(format!(
                "CanonicalPortolanProjector requires exactly 63 landmarks, got {}",
                landmark_embeddings.len()
            ));
        }
        let dim = landmark_embeddings[0].len();
        if dim == 0 {
            return Err("Landmark embedding dimension must be non-zero".into());
        }

        let mut normalized = Vec::with_capacity(63);
        for (idx, emb) in landmark_embeddings.iter().enumerate() {
            if emb.len() != dim {
                return Err(format!(
                    "Landmark {idx} dim {} != expected {dim}",
                    emb.len()
                ));
            }
            if emb.iter().any(|v| !v.is_finite()) {
                return Err(format!("Landmark {idx} contains non-finite value"));
            }
            normalized.push(emb.clone());
        }

        // Compute pairwise RMS Euclidean distance sigma_m across all 63 landmarks.
        let mut sq_sum = 0.0_f64;
        let mut count = 0.0_f64;
        for i in 0..63 {
            for j in 0..63 {
                let mut d_sq = 0.0_f64;
                for k in 0..dim {
                    let diff = (normalized[i][k] as f64) - (normalized[j][k] as f64);
                    d_sq += diff * diff;
                }
                sq_sum += d_sq;
                count += 1.0;
            }
        }
        let rms_scale = (sq_sum / count.max(1.0)).sqrt().max(1e-6);

        // Compute canonical 4D landmark RMS radius for consistent Portolan metric scale.
        let mut c_sq_sum = 0.0_f64;
        for i in 0..63 {
            for j in 0..63 {
                let mut d_sq = 0.0_f64;
                for a in 0..4 {
                    let diff = canonical_coords_4d[i][a] - canonical_coords_4d[j][a];
                    d_sq += diff * diff;
                }
                c_sq_sum += d_sq;
            }
        }
        let canonical_rms_scale = (c_sq_sum / count.max(1.0)).sqrt().max(1e-6);

        Ok(Self {
            teacher_dim: dim,
            rms_scale,
            canonical_rms_scale,
            landmarks_unit: normalized,
            canonical_coords_4d: canonical_coords_4d.to_vec(),
        })
    }

    /// Projects a teacher embedding into the shared 4D Portolan frame and 6-ring pyramid.
    pub fn project_to_shared_portolan(
        &self,
        embedding: &[f32],
        far_pivot: f64,
    ) -> Result<([f64; 4], CascadingReferentPyramid), String> {
        if embedding.len() != self.teacher_dim {
            return Err(format!(
                "Embedding dim {} != calibrated teacher_dim {}",
                embedding.len(),
                self.teacher_dim
            ));
        }
        if embedding.iter().any(|v| !v.is_finite()) {
            return Err("Embedding contains non-finite value".into());
        }

        let scale_factor = self.canonical_rms_scale / self.rms_scale;
        let mut dists = [0.0_f64; 63];
        let mut order: Vec<(usize, f64)> = Vec::with_capacity(63);
        for (i, lm) in self.landmarks_unit.iter().enumerate() {
            let mut d_sq = 0.0_f64;
            for k in 0..self.teacher_dim {
                let diff = (embedding[k] as f64) - (lm[k] as f64);
                d_sq += diff * diff;
            }
            let d_scaled = d_sq.sqrt() * scale_factor;
            dists[i] = d_scaled;
            order.push((i, d_scaled));
        }

        let pyramid = CascadingReferentPyramid::encode_from_distances(&dists, far_pivot);

        // Gaussian RBF barycentric coordinate over the top-8 nearest landmarks.
        order.sort_by(|a, b| a.1.total_cmp(&b.1));
        let tau = self.canonical_rms_scale.max(1e-6);
        let inv_2tau2 = 1.0 / (2.0 * tau * tau);
        let mut coords = [0.0_f64; 4];
        let mut w_sum = 0.0_f64;
        for &(lm_idx, d_val) in order.iter().take(8) {
            let w = (-d_val * d_val * inv_2tau2).exp();
            w_sum += w;
            for a in 0..4 {
                coords[a] += w * self.canonical_coords_4d[lm_idx][a];
            }
        }
        if w_sum > 1e-12 {
            for c in &mut coords {
                *c /= w_sum;
            }
        }
        Ok((coords, pyramid))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rotate_and_scale_and_pad(v: &[f32], scale: f32, theta: f32, out_dim: usize) -> Vec<f32> {
        let mut out = vec![0.0_f32; out_dim];
        let c = theta.cos();
        let s = theta.sin();
        let pairs = v.len() / 2;
        for p in 0..pairs {
            let x = v[2 * p] * scale;
            let y = v[2 * p + 1] * scale;
            out[2 * p] = c * x - s * y;
            out[2 * p + 1] = s * x + c * y;
        }
        if v.len() % 2 == 1 {
            out[v.len() - 1] = v[v.len() - 1] * scale;
        }
        out
    }

    #[test]
    fn uvt_projects_gemma_latent_and_roundtrips_portolan_polar() {
        let profile = ProjectionProfile::deterministic(1536, 16, 42);
        let latent: Vec<f32> = (0..1536).map(|i| ((i as f32) * 0.031).sin()).collect();
        let bank = profile.project_latent_to_soa(&latent);
        assert_eq!(bank.num_channels, 16);
        assert!(bank.channel_norm(0) > 0.0);

        let v = Multivector4D::vector(0.6, -1.2, 0.8, -0.4);
        let polar = project_to_portolan_polar(&v);
        let back = portolan_polar_to_vector4(polar);
        assert!(v.l2_distance(&back) < 1e-5);
    }

    #[test]
    fn shared_portolan_projector_is_invariant_to_scale_rotation_and_width_padding() {
        let canonical_coords: [[f64; 4]; 63] = std::array::from_fn(|i| {
            let f = i as f64;
            [(f * 0.37).sin(), (f * 0.53).cos(), (f * 0.29).sin(), f * 0.1]
        });
        let lm_a: Vec<Vec<f32>> = (0..63)
            .map(|i| (0..32).map(|k| ((i * 7 + k * 3) as f32 * 0.19).sin()).collect())
            .collect();
        // Second teacher: 3.75x scaled, rotated in every 2D plane, zero-padded to 64-D
        let lm_b: Vec<Vec<f32>> = lm_a
            .iter()
            .map(|v| rotate_and_scale_and_pad(v, 3.75, 0.83, 64))
            .collect();

        let proj_a = CanonicalPortolanProjector::calibrate(&lm_a, &canonical_coords).unwrap();
        let proj_b = CanonicalPortolanProjector::calibrate(&lm_b, &canonical_coords).unwrap();

        let q_a: Vec<f32> = (0..32).map(|k| (k as f32 * 0.41).cos()).collect();
        let q_b = rotate_and_scale_and_pad(&q_a, 3.75, 0.83, 64);

        let (coords_a, pyr_a) = proj_a.project_to_shared_portolan(&q_a, 2.0).unwrap();
        let (coords_b, pyr_b) = proj_b.project_to_shared_portolan(&q_b, 2.0).unwrap();

        let coord_l2 = (0..4)
            .map(|a| {
                let d = coords_a[a] - coords_b[a];
                d * d
            })
            .sum::<f64>()
            .sqrt();
        assert!(coord_l2 < 1e-5, "Portolan coordinate mismatch: {coord_l2}");
        // Ring 0 is exact f64 distance (may differ by ~1e-7 from f32 rotation rounding).
        assert!(
            (pyr_a.distance_at_slot(0, 2.0) - pyr_b.distance_at_slot(0, 2.0)).abs() < 1e-5,
            "Ring 0 distance mismatch"
        );
        // Rings 1..=5 match bit-for-bit identically across rotated/scaled/padded teachers.
        assert_eq!(pyr_a.ring1_2x32, pyr_b.ring1_2x32);
        assert_eq!(pyr_a.ring2_4x16, pyr_b.ring2_4x16);
        assert_eq!(pyr_a.ring3_8x8, pyr_b.ring3_8x8);
        assert_eq!(pyr_a.ring4_16x4, pyr_b.ring4_16x4);
        assert_eq!(pyr_a.ring5_32x2, pyr_b.ring5_32x2);
    }
}
