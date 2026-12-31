//! Zero-dependency Grassmann Manifold `Gr(k, d)` operations for Grace inference.
//!
//! Via the Plucker embedding, every orthonormal `k`-frame `U in R^{d x k}` maps
//! canonically to a simple `k`-blade `[u_1 ^ ... ^ u_k]`. This module provides:
//!   - Two-pass Modified Gram-Schmidt orthonormalization (`GrassmannFrame`)
//!   - `O(dk)` subspace context-region orthogonal energy (`subspace_energy`)
//!   - Basis-invariant chordal projection distance (`projection_distance`)
//!   - Tiny `k x k` one-sided Jacobi SVD principal angles & geodesic blending
//!   - Orthogonal tangent-space loop-escape monitor (`GrassmannLoopEscapeMonitor`)

use std::collections::VecDeque;

#[inline]
fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}

#[inline]
fn norm(a: &[f64]) -> f64 {
    dot(a, a).sqrt()
}

#[inline]
fn scale_in_place(a: &mut [f64], s: f64) {
    for x in a.iter_mut() {
        *x *= s;
    }
}

/// Deterministic xorshift64 PRNG (zero external dependencies).
#[derive(Clone, Debug)]
struct XorShift64(u64);

impl XorShift64 {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed })
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn next_signed_f64(&mut self) -> f64 {
        // Uniform in [-1, 1)
        let u = (self.next_u64() >> 11) as f64 / ((1u64 << 53) as f64);
        2.0 * u - 1.0
    }
}

/// An orthonormal `k`-frame `U in R^{d x k}` representing a point on `Gr(k, d)`.
#[derive(Clone, Debug)]
pub struct GrassmannFrame {
    pub dim: usize,
    pub k: usize,
    pub cols: Vec<Vec<f64>>,
}

impl GrassmannFrame {
    /// Two-pass Modified Gram-Schmidt orthonormalization of up to `k` columns.
    pub fn from_columns(raw_cols: &[Vec<f64>], k: usize) -> Self {
        let dim = raw_cols.first().map(|c| c.len()).unwrap_or(0);
        let target_k = k.min(raw_cols.len()).min(dim);
        let mut cols: Vec<Vec<f64>> = Vec::with_capacity(target_k);

        for raw in raw_cols.iter().take(target_k) {
            let mut v = raw.clone();
            if v.len() != dim {
                v.resize(dim, 0.0);
            }
            // Two passes of MGS for near-machine-precision orthogonality.
            for _pass in 0..2 {
                for u in &cols {
                    let p = dot(u, &v);
                    for i in 0..dim {
                        v[i] -= p * u[i];
                    }
                }
            }
            let n = norm(&v);
            if n > 1e-12 {
                scale_in_place(&mut v, 1.0 / n);
                cols.push(v);
            }
        }
        let actual_k = cols.len();
        Self {
            dim,
            k: actual_k,
            cols,
        }
    }

    /// Computes `U^T x` in `O(dk)`.
    pub fn project_coords(&self, x: &[f64]) -> Vec<f64> {
        self.cols.iter().map(|u| dot(u, x)).collect()
    }

    /// Returns `(orthogonal_energy, in_subspace_ratio)` for vector `x` against `span(U)`.
    pub fn subspace_energy(&self, x: &[f64]) -> (f64, f64) {
        let norm_sq = dot(x, x);
        if norm_sq <= 1e-18 {
            return (0.0, 1.0);
        }
        let mut in_sq = 0.0;
        for u in &self.cols {
            let c = dot(u, x);
            in_sq += c * c;
        }
        let orth_energy = (norm_sq - in_sq).max(0.0);
        let ratio = (in_sq / norm_sq).clamp(0.0, 1.0);
        (orth_energy, ratio)
    }

    /// Computes the small `k x k` cross matrix `M = U^T V`.
    pub fn cross_matrix(&self, other: &GrassmannFrame) -> Vec<Vec<f64>> {
        let kk = self.k.min(other.k);
        let mut m = vec![vec![0.0; kk]; kk];
        for i in 0..kk {
            for j in 0..kk {
                m[i][j] = dot(&self.cols[i], &other.cols[j]);
            }
        }
        m
    }

    /// Basis-invariant Grassmann chordal projection distance:
    /// `d_P(U, V) = sqrt(max(0, k - ||U^T V||_F^2))`.
    pub fn projection_distance(&self, other: &GrassmannFrame) -> f64 {
        let kk = self.k.min(other.k);
        let mut frob_sq = 0.0;
        for i in 0..kk {
            for j in 0..kk {
                let c = dot(&self.cols[i], &other.cols[j]);
                frob_sq += c * c;
            }
        }
        ((kk as f64) - frob_sq).max(0.0).sqrt()
    }

    /// Principal angles `theta in [0, pi/2]` between `span(U)` and `span(V)`.
    pub fn principal_angles(&self, other: &GrassmannFrame) -> Vec<f64> {
        let m = self.cross_matrix(other);
        let (_a, s, _b) = jacobi_svd_square(&m, 64);
        s.into_iter().map(|sv| sv.clamp(0.0, 1.0).acos()).collect()
    }

    /// Canonical Grassmann geodesic `gamma(t)` from `self` (`t = 0`) to `other` (`t = 1`).
    pub fn geodesic(&self, other: &GrassmannFrame, t: f64) -> GrassmannFrame {
        if t <= 0.0 {
            return self.clone();
        }
        if t >= 1.0 {
            return other.clone();
        }
        let kk = self.k.min(other.k);
        let m = self.cross_matrix(other);
        let (a, s, b) = jacobi_svd_square(&m, 64);

        let mut ua: Vec<Vec<f64>> = vec![vec![0.0; self.dim]; kk];
        let mut vb: Vec<Vec<f64>> = vec![vec![0.0; self.dim]; kk];
        for j in 0..kk {
            for p in 0..kk {
                let apj = a[p][j];
                let bpj = b[p][j];
                for i in 0..self.dim {
                    ua[j][i] += self.cols[p][i] * apj;
                    vb[j][i] += other.cols[p][i] * bpj;
                }
            }
        }

        let mut perp: Vec<Vec<f64>> = Vec::with_capacity(kk);
        let mut theta: Vec<f64> = Vec::with_capacity(kk);
        for j in 0..kk {
            let cs = s[j].clamp(0.0, 1.0);
            let th = cs.acos();
            theta.push(th);
            let mut pcol = vec![0.0; self.dim];
            for i in 0..self.dim {
                pcol[i] = vb[j][i] - ua[j][i] * cs;
            }
            let pn = norm(&pcol);
            if pn > 1e-10 {
                scale_in_place(&mut pcol, 1.0 / pn);
            } else {
                pcol.fill(0.0);
            }
            perp.push(pcol);
        }

        let mut out_cols: Vec<Vec<f64>> = Vec::with_capacity(kk);
        for j in 0..kk {
            let c = (t * theta[j]).cos();
            let sn = (t * theta[j]).sin();
            let mut gcol = vec![0.0; self.dim];
            for i in 0..self.dim {
                gcol[i] = ua[j][i] * c + perp[j][i] * sn;
            }
            out_cols.push(gcol);
        }
        GrassmannFrame::from_columns(&out_cols, kk)
    }

    /// Computes exact Frobenius error `||U^T U - I_k||_F`.
    pub fn orthonormality_error(&self) -> f64 {
        let mut sum = 0.0;
        for i in 0..self.k {
            for j in 0..self.k {
                let target = if i == j { 1.0 } else { 0.0 };
                let diff = dot(&self.cols[i], &self.cols[j]) - target;
                sum += diff * diff;
            }
        }
        sum.sqrt()
    }
}

/// One-sided Jacobi SVD for tiny `k x k` matrices (`k <= 8`).
/// Returns `(A, singular_values, B)` such that `M ~= A * diag(s) * B^T`.
fn jacobi_svd_square(m: &[Vec<f64>], max_sweeps: usize) -> (Vec<Vec<f64>>, Vec<f64>, Vec<Vec<f64>>) {
    let n = m.len();
    // Work on columns of `w` (initialized to M) and accumulate right orthogonal `v` (B).
    let mut w = m.to_vec();
    let mut v = vec![vec![0.0; n]; n];
    for i in 0..n {
        v[i][i] = 1.0;
    }

    for _sweep in 0..max_sweeps {
        let mut converged = true;
        for p in 0..n {
            for q in (p + 1)..n {
                let mut alpha = 0.0;
                let mut beta = 0.0;
                let mut gamma = 0.0;
                for r in 0..n {
                    let wp = w[r][p];
                    let wq = w[r][q];
                    alpha += wp * wp;
                    beta += wq * wq;
                    gamma += wp * wq;
                }
                if gamma.abs() <= 1e-13 * (alpha * beta).sqrt().max(1e-15) {
                    continue;
                }
                converged = false;
                let zeta = (beta - alpha) / (2.0 * gamma);
                let t = if zeta >= 0.0 {
                    1.0 / (zeta + (1.0 + zeta * zeta).sqrt())
                } else {
                    -1.0 / (-zeta + (1.0 + zeta * zeta).sqrt())
                };
                let c = 1.0 / (1.0 + t * t).sqrt();
                let s = c * t;

                for r in 0..n {
                    let wp = w[r][p];
                    let wq = w[r][q];
                    w[r][p] = c * wp - s * wq;
                    w[r][q] = s * wp + c * wq;

                    let vp = v[r][p];
                    let vq = v[r][q];
                    v[r][p] = c * vp - s * vq;
                    v[r][q] = s * vp + c * vq;
                }
            }
        }
        if converged {
            break;
        }
    }

    let mut singular = vec![0.0; n];
    let mut a = vec![vec![0.0; n]; n];
    for j in 0..n {
        let mut s2 = 0.0;
        for r in 0..n {
            s2 += w[r][j] * w[r][j];
        }
        let sv = s2.sqrt();
        singular[j] = sv;
        if sv > 1e-14 {
            for r in 0..n {
                a[r][j] = w[r][j] / sv;
            }
        } else {
            a[j][j] = 1.0;
        }
    }
    (a, singular, v)
}

/// Detects cyclical `upthink` reasoning stalls in `Gr(k, d)` and emits an exact
/// unit tangent-space kick orthogonal to the stuck frame.
#[derive(Clone, Debug)]
pub struct GrassmannLoopEscapeMonitor {
    dim: usize,
    k: usize,
    stall_eps: f64,
    rng: XorShift64,
    window: VecDeque<Vec<f64>>,
    prev_frame: Option<GrassmannFrame>,
}

impl GrassmannLoopEscapeMonitor {
    pub fn new(dim: usize, k: usize, stall_eps: f64, seed: u64) -> Self {
        let clamped_k = k.max(1).min(dim.max(1));
        Self {
            dim,
            k: clamped_k,
            stall_eps,
            rng: XorShift64::new(seed),
            window: VecDeque::with_capacity(clamped_k),
            prev_frame: None,
        }
    }

    /// Pushes a reasoning-step vector and returns `(stalled, dp, Option<unit_tangent_kick>)`.
    pub fn push(&mut self, vec: &[f64]) -> (bool, f64, Option<Vec<f64>>) {
        assert_eq!(vec.len(), self.dim, "GrassmannLoopEscapeMonitor dim mismatch");
        if self.window.len() == self.k {
            self.window.pop_front();
        }
        self.window.push_back(vec.to_vec());
        if self.window.len() < self.k {
            return (false, f64::INFINITY, None);
        }

        let cols: Vec<Vec<f64>> = self.window.iter().cloned().collect();
        let cur = GrassmannFrame::from_columns(&cols, self.k);
        let dp = match &self.prev_frame {
            None => {
                self.prev_frame = Some(cur);
                return (false, f64::INFINITY, None);
            }
            Some(prev) => cur.projection_distance(prev),
        };
        if dp >= self.stall_eps {
            self.prev_frame = Some(cur);
            return (false, dp, None);
        }

        let mut v_perp: Vec<f64> = (0..self.dim).map(|_| self.rng.next_signed_f64()).collect();
        for u in &cur.cols {
            let p = dot(u, &v_perp);
            for i in 0..self.dim {
                v_perp[i] -= p * u[i];
            }
        }
        let n = norm(&v_perp);
        self.prev_frame = Some(cur);
        if n <= 1e-12 {
            return (true, dp, None);
        }
        scale_in_place(&mut v_perp, 1.0 / n);
        (true, dp, Some(v_perp))
    }

    pub fn current_frame(&self) -> Option<&GrassmannFrame> {
        self.prev_frame.as_ref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rand_cols(rng: &mut XorShift64, d: usize, k: usize) -> Vec<Vec<f64>> {
        (0..k)
            .map(|_| (0..d).map(|_| rng.next_signed_f64()).collect())
            .collect()
    }

    #[test]
    fn grassmann_orthonormality_and_basis_invariance() {
        let mut rng = XorShift64::new(2026);
        let (d, k) = (64, 8);
        let u = GrassmannFrame::from_columns(&rand_cols(&mut rng, d, k), k);
        assert!(u.orthonormality_error() < 1e-11);

        // Rotate basis by a random orthogonal k x k matrix R.
        let r = GrassmannFrame::from_columns(&rand_cols(&mut rng, k, k), k);
        let mut ur_cols = vec![vec![0.0; d]; k];
        for j in 0..k {
            for p in 0..k {
                let rpj = r.cols[j][p];
                for i in 0..d {
                    ur_cols[j][i] += u.cols[p][i] * rpj;
                }
            }
        }
        let ur = GrassmannFrame::from_columns(&ur_cols, k);
        assert!(u.projection_distance(&ur) < 1e-10);
    }

    #[test]
    fn grassmann_subspace_energy_and_geodesic_symmetry() {
        let mut rng = XorShift64::new(77);
        let (d, k) = (48, 6);
        let u = GrassmannFrame::from_columns(&rand_cols(&mut rng, d, k), k);
        let v = GrassmannFrame::from_columns(&rand_cols(&mut rng, d, k), k);

        // In-subspace vector has zero orthogonal energy.
        let mut x_in = vec![0.0; d];
        for j in 0..k {
            let c = rng.next_signed_f64();
            for i in 0..d {
                x_in[i] += c * u.cols[j][i];
            }
        }
        let (e_in, r_in) = u.subspace_energy(&x_in);
        assert!(e_in < 1e-11 && r_in > 0.999999);

        // Orthogonal vector has full orthogonal energy.
        let mut x_perp: Vec<f64> = (0..d).map(|_| rng.next_signed_f64()).collect();
        for col in &u.cols {
            let p = dot(col, &x_perp);
            for i in 0..d {
                x_perp[i] -= p * col[i];
            }
        }
        let (e_perp, r_perp) = u.subspace_energy(&x_perp);
        assert!((e_perp - dot(&x_perp, &x_perp)).abs() < 1e-11 && r_perp < 1e-11);

        // Geodesic endpoints & midpoint symmetry.
        let g0 = u.geodesic(&v, 0.0);
        let g1 = u.geodesic(&v, 1.0);
        let gm = u.geodesic(&v, 0.5);
        assert!(g0.projection_distance(&u) < 1e-6);
        assert!(g1.projection_distance(&v) < 1e-6);
        assert!(gm.orthonormality_error() < 1e-10);
        let d_mu = gm.projection_distance(&u);
        let d_mv = gm.projection_distance(&v);
        assert!((d_mu - d_mv).abs() < 1e-5, "d_mu={d_mu}, d_mv={d_mv}");
    }

    #[test]
    fn grassmann_loop_escape_emits_orthogonal_kick() {
        let mut rng = XorShift64::new(1337);
        let (d, k) = (32, 6);
        let base = GrassmannFrame::from_columns(&rand_cols(&mut rng, d, k), k);
        let mut mon = GrassmannLoopEscapeMonitor::new(d, k, 0.08, 42);

        let mut kicked = false;
        let mut max_proj = 1.0_f64;
        for _step in 0..16 {
            let mut vec = vec![0.0; d];
            for j in 0..k {
                let c = rng.next_signed_f64();
                for i in 0..d {
                    vec[i] += c * base.cols[j][i];
                }
            }
            for x in &mut vec {
                *x += 1e-4 * rng.next_signed_f64();
            }
            let (stalled, _dp, kick) = mon.push(&vec);
            if stalled {
                if let Some(kv) = kick {
                    let frame = mon.current_frame().unwrap();
                    max_proj = frame
                        .cols
                        .iter()
                        .map(|u| dot(u, &kv).abs())
                        .fold(0.0, f64::max);
                    kicked = true;
                    break;
                }
            }
        }
        assert!(kicked, "expected loop escape monitor to detect stall");
        assert!(max_proj < 1e-10, "kick not orthogonal: max_proj={max_proj}");
    }
}
