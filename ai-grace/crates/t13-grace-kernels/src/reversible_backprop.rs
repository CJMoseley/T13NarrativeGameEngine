//! Pure-Rust zero-dependency reversible 6-rotor coupling backbone with
//! exact analytic backpropagation (zero cached activations) and a modulated
//! 3-factor Hebbian plastic tail.
//!
//! Each `ReversibleRotorLayer` computes the invertible additive coupling:
//! - `y1 = x1 + F(x2)`
//! - `y2 = x2 + G(y1)`
//!
//! and recovers exact inputs analytically in reverse:
//! - `x2 = y2 - G(y1)`
//! - `x1 = y1 - F(x2)`
//!
//! `StackedSixRotorBackbone` stacks `num_blocks * 6` layers so arbitrarily
//! deep backbones (e.g. `3 * 6 = 18` layers) train with O(1) activation memory.

/// Deterministic xorshift64 PRNG (zero external dependencies).
#[derive(Clone, Debug)]
struct XorShift64(u64);

impl XorShift64 {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 {
            0x9E37_79B9_7F4A_7C15
        } else {
            seed
        })
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn next_signed_f32(&mut self) -> f32 {
        let u = (self.next_u64() >> 40) as f32 / ((1u32 << 24) as f32);
        2.0 * u - 1.0
    }
}

#[inline]
fn sigmoid(x: f32) -> f32 {
    if x >= 0.0 {
        1.0 / (1.0 + (-x).exp())
    } else {
        let e = x.exp();
        e / (1.0 + e)
    }
}

#[inline]
fn silu(x: f32) -> f32 {
    x * sigmoid(x)
}

#[inline]
fn silu_grad(x: f32) -> f32 {
    let s = sigmoid(x);
    s * (1.0 + x * (1.0 - s))
}

/// Two-layer `Linear -> SiLU -> Linear` coupling block over `half` channels.
#[derive(Clone, Debug)]
pub struct LinearSiLULinear {
    pub half: usize,
    pub hidden: usize,
    pub w1: Vec<f32>,
    pub b1: Vec<f32>,
    pub w2: Vec<f32>,
    pub b2: Vec<f32>,
}

impl LinearSiLULinear {
    /// Initializes weights deterministically with small Xavier-like scale so
    /// deep reversible stacks remain well-conditioned for exact inversion.
    pub fn new(half: usize, hidden: usize, seed: u64) -> Self {
        let mut rng = XorShift64::new(seed);
        let s1 = 0.25 / (half.max(1) as f32).sqrt();
        let s2 = 0.25 / (hidden.max(1) as f32).sqrt();
        let w1 = (0..hidden * half)
            .map(|_| rng.next_signed_f32() * s1)
            .collect();
        let b1 = (0..hidden)
            .map(|_| rng.next_signed_f32() * 0.02)
            .collect();
        let w2 = (0..half * hidden)
            .map(|_| rng.next_signed_f32() * s2)
            .collect();
        let b2 = (0..half)
            .map(|_| rng.next_signed_f32() * 0.02)
            .collect();
        Self {
            half,
            hidden,
            w1,
            b1,
            w2,
            b2,
        }
    }

    /// Evaluates `y = W2 * silu(W1 * x + b1) + b2`.
    pub fn forward(&self, x: &[f32]) -> Vec<f32> {
        let mut a = vec![0.0_f32; self.hidden];
        for k in 0..self.hidden {
            let row = &self.w1[k * self.half..(k + 1) * self.half];
            let mut sum = self.b1[k];
            for j in 0..self.half {
                sum += row[j] * x[j];
            }
            a[k] = silu(sum);
        }
        let mut y = vec![0.0_f32; self.half];
        for i in 0..self.half {
            let row = &self.w2[i * self.hidden..(i + 1) * self.hidden];
            let mut sum = self.b2[i];
            for k in 0..self.hidden {
                sum += row[k] * a[k];
            }
            y[i] = sum;
        }
        y
    }

    /// Computes exact analytic VJP of this block, applies SGD `-lr * grad`,
    /// and applies a modulated 3-factor Hebbian update on the trailing
    /// `plastic_tail_dims` channels only. Returns `dx`.
    pub fn backward_and_update(
        &mut self,
        x: &[f32],
        grad_y: &[f32],
        lr: f32,
        surprise_mod: f32,
        plastic_tail_dims: usize,
    ) -> Vec<f32> {
        let half = self.half;
        let hidden = self.hidden;

        // Recompute local activations (no cross-layer cache).
        let mut h = vec![0.0_f32; hidden];
        let mut a = vec![0.0_f32; hidden];
        for k in 0..hidden {
            let row = &self.w1[k * half..(k + 1) * half];
            let mut sum = self.b1[k];
            for j in 0..half {
                sum += row[j] * x[j];
            }
            h[k] = sum;
            a[k] = silu(sum);
        }
        let mut y = vec![0.0_f32; half];
        for i in 0..half {
            let row = &self.w2[i * hidden..(i + 1) * hidden];
            let mut sum = self.b2[i];
            for k in 0..hidden {
                sum += row[k] * a[k];
            }
            y[i] = sum;
        }

        // Backprop through W2 -> da.
        let mut da = vec![0.0_f32; hidden];
        for i in 0..half {
            let gy = grad_y[i];
            let row = &self.w2[i * hidden..(i + 1) * hidden];
            for k in 0..hidden {
                da[k] += row[k] * gy;
            }
        }

        // Backprop through SiLU -> dh.
        let mut dh = vec![0.0_f32; hidden];
        for k in 0..hidden {
            dh[k] = da[k] * silu_grad(h[k]);
        }

        // Backprop through W1 -> dx (using pre-update weights).
        let mut dx = vec![0.0_f32; half];
        for k in 0..hidden {
            let dhk = dh[k];
            let row = &self.w1[k * half..(k + 1) * half];
            for j in 0..half {
                dx[j] += row[j] * dhk;
            }
        }

        // Exact SGD parameter update.
        if lr != 0.0 {
            for i in 0..half {
                let gy = grad_y[i];
                self.b2[i] -= lr * gy;
                let row = &mut self.w2[i * hidden..(i + 1) * hidden];
                for k in 0..hidden {
                    row[k] -= lr * gy * a[k];
                }
            }
            for k in 0..hidden {
                let dhk = dh[k];
                self.b1[k] -= lr * dhk;
                let row = &mut self.w1[k * half..(k + 1) * half];
                for j in 0..half {
                    row[j] -= lr * dhk * x[j];
                }
            }
        }

        // Modulated 3-factor Hebbian update on trailing `plastic_tail_dims` channels only.
        let tail = plastic_tail_dims.min(half);
        if tail > 0 && surprise_mod != 0.0 {
            let hebb_lr = 1e-3_f32;
            let start = half - tail;
            for i in start..half {
                let post = y[i];
                let row = &mut self.w2[i * hidden..(i + 1) * hidden];
                for k in 0..hidden {
                    row[k] += hebb_lr * surprise_mod * a[k] * post;
                }
            }
            for k in 0..hidden {
                let post = a[k];
                let row = &mut self.w1[k * half..(k + 1) * half];
                for j in start..half {
                    row[j] += hebb_lr * surprise_mod * x[j] * post;
                }
            }
        }

        dx
    }
}

/// Reversible coupling layer:
/// - `y1 = x1 + F(x2)`
/// - `y2 = x2 + G(y1)`
#[derive(Clone, Debug)]
pub struct ReversibleRotorLayer {
    pub half: usize,
    pub f: LinearSiLULinear,
    pub g: LinearSiLULinear,
}

impl ReversibleRotorLayer {
    pub fn new(half: usize, hidden: usize, seed: u64) -> Self {
        Self {
            half,
            f: LinearSiLULinear::new(half, hidden, seed ^ 0xA5A5_5A5A_1234_5678),
            g: LinearSiLULinear::new(half, hidden, seed ^ 0x5A5A_A5A5_8765_4321),
        }
    }

    pub fn forward_no_cache(&self, x: &[f32]) -> Vec<f32> {
        let half = self.half;
        debug_assert_eq!(x.len(), half * 2);
        let x1 = &x[..half];
        let x2 = &x[half..];
        let fx2 = self.f.forward(x2);
        let mut y = vec![0.0_f32; half * 2];
        for i in 0..half {
            y[i] = x1[i] + fx2[i];
        }
        let gy1 = self.g.forward(&y[..half]);
        for i in 0..half {
            y[half + i] = x2[i] + gy1[i];
        }
        y
    }

    pub fn inverse_reconstruct(&self, y: &[f32]) -> Vec<f32> {
        let half = self.half;
        debug_assert_eq!(y.len(), half * 2);
        let y1 = &y[..half];
        let y2 = &y[half..];
        let gy1 = self.g.forward(y1);
        let mut x = vec![0.0_f32; half * 2];
        for i in 0..half {
            x[half + i] = y2[i] - gy1[i];
        }
        let fx2 = self.f.forward(&x[half..]);
        for i in 0..half {
            x[i] = y1[i] - fx2[i];
        }
        x
    }

    /// Reconstructs `(x1, x2)` from `(y1, y2)`, computes exact analytic VJP
    /// gradients, updates parameters, and returns `(x_reconstructed, grad_x)`.
    pub fn analytic_backward_step(
        &mut self,
        y: &[f32],
        grad_y: &[f32],
        lr: f32,
        surprise_mod: f32,
        plastic_tail_dims: usize,
    ) -> (Vec<f32>, Vec<f32>) {
        let half = self.half;
        let y1 = &y[..half];
        let y2 = &y[half..];
        let grad_y1 = &grad_y[..half];
        let grad_y2 = &grad_y[half..];

        // 1. Exact inverse reconstruction of x2 then x1.
        let gy1 = self.g.forward(y1);
        let mut x = vec![0.0_f32; half * 2];
        for i in 0..half {
            x[half + i] = y2[i] - gy1[i];
        }
        let fx2 = self.f.forward(&x[half..]);
        for i in 0..half {
            x[i] = y1[i] - fx2[i];
        }

        // 2. Analytic VJP through G then F.
        let grad_y1_from_g =
            self.g
                .backward_and_update(y1, grad_y2, lr, surprise_mod, plastic_tail_dims);
        let mut total_grad_y1 = vec![0.0_f32; half];
        for i in 0..half {
            total_grad_y1[i] = grad_y1[i] + grad_y1_from_g[i];
        }
        let grad_x2_from_f = self.f.backward_and_update(
            &x[half..],
            &total_grad_y1,
            lr,
            surprise_mod,
            plastic_tail_dims,
        );

        let mut grad_x = vec![0.0_f32; half * 2];
        for i in 0..half {
            grad_x[i] = total_grad_y1[i];
            grad_x[half + i] = grad_y2[i] + grad_x2_from_f[i];
        }
        (x, grad_x)
    }
}

/// Deep stack of `num_blocks * 6` reversible rotor coupling layers.
#[derive(Clone, Debug)]
pub struct StackedSixRotorBackbone {
    pub num_blocks: usize,
    pub dim: usize,
    pub layers: Vec<ReversibleRotorLayer>,
}

impl StackedSixRotorBackbone {
    pub const LAYERS_PER_BLOCK: usize = 6;

    pub fn new(dim: usize, num_blocks: usize, seed: u64) -> Self {
        assert!(dim >= 2 && dim % 2 == 0, "dim must be even and >= 2");
        let half = dim / 2;
        let total = num_blocks * Self::LAYERS_PER_BLOCK;
        let mut layers = Vec::with_capacity(total);
        for i in 0..total {
            let l_seed = seed.wrapping_add((i as u64 + 1).wrapping_mul(0xD1B5_4A32_D192_ED03));
            layers.push(ReversibleRotorLayer::new(half, half, l_seed));
        }
        Self {
            num_blocks,
            dim,
            layers,
        }
    }

    pub fn num_layers(&self) -> usize {
        self.layers.len()
    }

    /// Forward pass storing zero intermediate activations.
    pub fn forward_no_cache(&self, x: &[f32]) -> Vec<f32> {
        let mut cur = x.to_vec();
        for layer in &self.layers {
            cur = layer.forward_no_cache(&cur);
        }
        cur
    }

    /// Exact analytic reverse pass recovering `x` from `y`.
    pub fn inverse_reconstruct(&self, y: &[f32]) -> Vec<f32> {
        let mut cur = y.to_vec();
        for layer in self.layers.iter().rev() {
            cur = layer.inverse_reconstruct(&cur);
        }
        cur
    }

    /// Reconstructs `(x1, x2)` layer-by-layer in reverse from top down to layer 0,
    /// computes exact analytic VJP parameter + input gradients, applies SGD `-lr * grad`,
    /// and applies a modulated 3-factor Hebbian update on the trailing
    /// `plastic_tail_dims` channels only. Returns `grad_x0`.
    pub fn analytic_backward_step(
        &mut self,
        y_final: &[f32],
        grad_y: &[f32],
        lr: f32,
        surprise_mod: f32,
        plastic_tail_dims: usize,
    ) -> Vec<f32> {
        let mut cur_y = y_final.to_vec();
        let mut cur_grad = grad_y.to_vec();
        for layer in self.layers.iter_mut().rev() {
            let (prev_x, prev_grad) = layer.analytic_backward_step(
                &cur_y,
                &cur_grad,
                lr,
                surprise_mod,
                plastic_tail_dims,
            );
            cur_y = prev_x;
            cur_grad = prev_grad;
        }
        cur_grad
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dot(a: &[f32], b: &[f32]) -> f32 {
        a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
    }

    #[test]
    fn exact_inverse_reconstruction_18_layers() {
        let backbone = StackedSixRotorBackbone::new(16, 3, 2026);
        assert_eq!(backbone.num_layers(), 18);
        let x: Vec<f32> = (0..16).map(|i| ((i as f32) * 0.17).sin()).collect();
        let y = backbone.forward_no_cache(&x);
        let x_rec = backbone.inverse_reconstruct(&y);
        let max_err = x
            .iter()
            .zip(x_rec.iter())
            .map(|(a, b)| (a - b).abs())
            .fold(0.0_f32, f32::max);
        assert!(max_err < 1e-4, "max inverse error {max_err} >= 1e-4");
    }

    #[test]
    fn analytic_gradients_match_central_finite_difference() {
        let eps = 1e-3_f32;
        let x: Vec<f32> = (0..8).map(|i| (i as f32) * 0.2 - 0.7).collect();
        let g: Vec<f32> = (0..8).map(|i| ((i as f32) * 0.31).cos()).collect();

        // Check input gradient on a 1-block (6-layer) backbone.
        let mut bb = StackedSixRotorBackbone::new(8, 1, 77);
        let y = bb.forward_no_cache(&x);
        let grad_x = bb.analytic_backward_step(&y, &g, 0.0, 0.0, 0);

        for i in 0..x.len() {
            let mut xp = x.clone();
            let mut xm = x.clone();
            xp[i] += eps;
            xm[i] -= eps;
            let lp = dot(&bb.forward_no_cache(&xp), &g);
            let lm = dot(&bb.forward_no_cache(&xm), &g);
            let num = (lp - lm) / (2.0 * eps);
            let denom = num.abs().max(grad_x[i].abs()).max(1e-3);
            let rel_err = (grad_x[i] - num).abs() / denom;
            assert!(
                rel_err < 1e-2,
                "input grad[{i}] analytic={} num={} rel_err={rel_err}",
                grad_x[i],
                num
            );
        }

        // Check weight gradient on layer 0's f.w2[0] via SGD step with lr.
        let lr = 1e-3_f32;
        let mut bb_w = StackedSixRotorBackbone::new(8, 1, 77);
        let w_before = bb_w.layers[0].f.w2[0];
        let y_w = bb_w.forward_no_cache(&x);
        let _ = bb_w.analytic_backward_step(&y_w, &g, lr, 0.0, 0);
        let analytic_dw = (w_before - bb_w.layers[0].f.w2[0]) / lr;

        let mut bb_p = StackedSixRotorBackbone::new(8, 1, 77);
        let mut bb_m = StackedSixRotorBackbone::new(8, 1, 77);
        bb_p.layers[0].f.w2[0] += eps;
        bb_m.layers[0].f.w2[0] -= eps;
        let num_dw = (dot(&bb_p.forward_no_cache(&x), &g) - dot(&bb_m.forward_no_cache(&x), &g))
            / (2.0 * eps);
        let denom = num_dw.abs().max(analytic_dw.abs()).max(1e-3);
        let rel_err = (analytic_dw - num_dw).abs() / denom;
        assert!(
            rel_err < 1e-2,
            "weight grad analytic={analytic_dw} num={num_dw} rel_err={rel_err}"
        );
    }

    #[test]
    fn hebbian_plastic_tail_preserves_non_plastic_channels() {
        let mut bb = StackedSixRotorBackbone::new(8, 1, 99);
        let before = bb.clone();
        let x: Vec<f32> = vec![0.4, -0.3, 0.2, 0.5, -0.1, 0.6, -0.2, 0.3];
        let grad_y: Vec<f32> = vec![1.0; 8];
        let y = bb.forward_no_cache(&x);

        // lr = 0.0 so ONLY the 3-factor Hebbian update on the last 2 of 4 half-channels runs.
        let _ = bb.analytic_backward_step(&y, &grad_y, 0.0, 1.5, 2);

        let half = 4;
        let hidden = 4;
        for (l_after, l_before) in bb.layers.iter().zip(before.layers.iter()) {
            // Non-plastic rows of w2 (0..2) must be bit-exact unchanged.
            for i in 0..2 {
                assert_eq!(
                    &l_after.f.w2[i * hidden..(i + 1) * hidden],
                    &l_before.f.w2[i * hidden..(i + 1) * hidden]
                );
                assert_eq!(
                    &l_after.g.w2[i * hidden..(i + 1) * hidden],
                    &l_before.g.w2[i * hidden..(i + 1) * hidden]
                );
            }
            // Non-plastic cols of w1 (0..2) must be bit-exact unchanged.
            for k in 0..hidden {
                for j in 0..2 {
                    assert_eq!(l_after.f.w1[k * half + j], l_before.f.w1[k * half + j]);
                    assert_eq!(l_after.g.w1[k * half + j], l_before.g.w1[k * half + j]);
                }
            }
        }
        // Trailing plastic channels must have moved.
        let mut moved = false;
        for (l_after, l_before) in bb.layers.iter().zip(before.layers.iter()) {
            for i in 2..half {
                for k in 0..hidden {
                    if (l_after.f.w2[i * hidden + k] - l_before.f.w2[i * hidden + k]).abs() > 0.0 {
                        moved = true;
                    }
                }
            }
        }
        assert!(moved, "expected plastic tail weights to update");
    }
}
