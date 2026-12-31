//! Lingering Scouts, Ghost Splat plateau triangulation, and LightBrain-style
//! frozen-core + plastic Hebbian free dimensions with coherence-triggered LTD.

use crate::splats::cosine_similarity_f32;

#[derive(Debug, Clone, PartialEq)]
pub struct LingeringScout {
    pub scout_id: u32,
    pub anchor_portolan_id: u32,
    pub wlm_bits: u8,
    pub coords_4d: [f32; 4],
    pub wake_threshold: f32,
    pub last_score: f32,
}

#[derive(Debug, Default, Clone)]
pub struct LingeringScoutPool {
    pub scouts: Vec<LingeringScout>,
}

impl LingeringScoutPool {
    pub fn new() -> Self {
        Self { scouts: Vec::new() }
    }

    pub fn register(&mut self, scout: LingeringScout) {
        self.scouts.push(scout);
    }

    /// Scans all lingering scouts against `query_4d` and returns the IDs of
    /// scouts whose alignment meets or exceeds `wake_threshold`.
    pub fn scan_and_wake(&mut self, query_4d: [f32; 4]) -> Vec<u32> {
        let mut woken = Vec::new();
        for s in &mut self.scouts {
            let score = cosine_similarity_f32(&s.coords_4d, &query_4d);
            s.last_score = score;
            if score >= s.wake_threshold {
                woken.push(s.scout_id);
            }
        }
        woken
    }

    /// Triangulates a temporary Ghost Splat coordinate inside an unmapped novel
    /// plateau by blending the query position with the centroid of neighbor coordinates.
    pub fn synthesize_ghost_splat_for_plateau(
        query_4d: [f32; 4],
        neighbor_coords: &[[f32; 4]],
    ) -> [f32; 4] {
        if neighbor_coords.is_empty() {
            return query_4d;
        }
        let mut centroid = [0.0_f32; 4];
        for n in neighbor_coords {
            for i in 0..4 {
                centroid[i] += n[i];
            }
        }
        let inv = 1.0 / neighbor_coords.len() as f32;
        let mut out = [0.0_f32; 4];
        let mut norm_sq = 0.0_f32;
        for i in 0..4 {
            out[i] = 0.5 * query_4d[i] + 0.5 * (centroid[i] * inv);
            norm_sq += out[i] * out[i];
        }
        let norm = norm_sq.sqrt();
        if norm > 1e-6 {
            for v in &mut out {
                *v /= norm;
            }
        }
        out
    }
}

/// Frozen semantic core size metadata paired with mutable plastic Hebbian free
/// dimensions (safe to serialize inside `.gele` packets for per-NPC/game adaptation).
#[derive(Debug, Clone, PartialEq)]
pub struct PlasticHebbianSlot {
    pub frozen_core_dim: usize,
    pub plastic_dims: Vec<f32>,
}

impl PlasticHebbianSlot {
    pub fn new(frozen_core_dim: usize, plastic_len: usize) -> Self {
        Self {
            frozen_core_dim,
            plastic_dims: vec![0.0; plastic_len],
        }
    }

    /// Pulls plastic dimensions toward `target_plastic` without touching any frozen core dims.
    pub fn hebbian_attract(&mut self, target_plastic: &[f32], lr: f32) {
        let rate = lr.clamp(0.0, 1.0);
        for (p, &t) in self.plastic_dims.iter_mut().zip(target_plastic.iter()) {
            *p += (t - *p) * rate;
        }
    }

    /// Entangles two slots on a single plastic dimension toward a polarity pole
    /// (strictly confined to `plastic_dims` — never injected into frozen semantic core).
    pub fn spark_entangle_plastic(&mut self, other: &mut Self, dim_idx: usize, pole: f32) {
        let clamped_pole = pole.clamp(-4.0, 4.0);
        if dim_idx < self.plastic_dims.len() && dim_idx < other.plastic_dims.len() {
            self.plastic_dims[dim_idx] = self.plastic_dims[dim_idx] * 0.7 + clamped_pole * 0.3;
            other.plastic_dims[dim_idx] = other.plastic_dims[dim_idx] * 0.7 + clamped_pole * 0.3;
        }
    }
}

/// Coherence-triggered Long-Term Depression (LTD) on a stochastic `Edge` splat weight.
pub fn apply_coherence_ltd(edge_weight: &mut f32, coherence: f32, threshold: f32) {
    if threshold > 0.0 && coherence < threshold {
        let scale = ((threshold - coherence) / threshold).clamp(0.0, 1.0);
        *edge_weight = (*edge_weight * (1.0 - 0.1 * scale)).clamp(0.01, 1.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scouts_wake_and_synthesize_ghost_plateau() {
        let mut pool = LingeringScoutPool::new();
        pool.register(LingeringScout {
            scout_id: 1,
            anchor_portolan_id: 10,
            wlm_bits: 8,
            coords_4d: [1.0, 0.0, 0.0, 0.0],
            wake_threshold: 0.8,
            last_score: 0.0,
        });
        pool.register(LingeringScout {
            scout_id: 2,
            anchor_portolan_id: 20,
            wlm_bits: 8,
            coords_4d: [0.0, 1.0, 0.0, 0.0],
            wake_threshold: 0.8,
            last_score: 0.0,
        });
        let woken = pool.scan_and_wake([0.95, 0.1, 0.0, 0.0]);
        assert_eq!(woken, vec![1]);

        let ghost = LingeringScoutPool::synthesize_ghost_splat_for_plateau(
            [1.0, 0.0, 0.0, 0.0],
            &[[0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0]],
        );
        let norm: f32 = ghost.iter().map(|v| v * v).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-4);
        assert!(ghost[0] > 0.0 && ghost[1] > 0.0 && ghost[2] > 0.0);
    }

    #[test]
    fn plastic_hebbian_spark_and_coherence_ltd() {
        let mut a = PlasticHebbianSlot::new(320, 8);
        let mut b = PlasticHebbianSlot::new(320, 8);
        a.hebbian_attract(&[1.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], 0.5);
        assert!((a.plastic_dims[0] - 0.5).abs() < 1e-5);
        a.spark_entangle_plastic(&mut b, 3, 4.0);
        assert!((a.plastic_dims[3] - 1.2).abs() < 1e-5);
        assert!((b.plastic_dims[3] - 1.2).abs() < 1e-5);

        let mut w = 0.8_f32;
        apply_coherence_ltd(&mut w, 0.1, 0.5);
        assert!(w < 0.8 && w >= 0.01);
        let w_before = w;
        apply_coherence_ltd(&mut w, 0.9, 0.5);
        assert_eq!(w, w_before);
    }
}
