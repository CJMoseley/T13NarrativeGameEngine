//! Stacked 4D Portolan Atlas & Exact 48-Byte 6-Ring `CascadingReferentPyramid`:
//!
//! - Ring 0 (nearest  1 Portolan):  `1 × 64-bit` (`f64` exact distance)      = 64 bits
//! - Ring 1 (next     2 Portolans): `2 × 32-bit` (`f32` distances)           = 64 bits
//! - Ring 2 (next     4 Portolans): `4 × 16-bit` (IEEE-754 `f16` distances)  = 64 bits
//! - Ring 3 (next     8 Portolans): `8 ×  8-bit` (log-quantized `u8`)        = 64 bits
//! - Ring 4 (next    16 Portolans): `16 × 4-bit` (`INT4` nibbles)            = 64 bits
//! - Ring 5 (next    32 Portolans): `32 × 2-bit` (balanced ternary bearing)  = 64 bits
//!
//! Total: 6 × `u64` = **48 bytes** triangulating **63 stacked Portolans simultaneously**
//! (`1 + 2 + 4 + 8 + 16 + 32 = 63`).

use t13_grace_core::PrecisionTier;

/// Hierarchical Portolan chain address (`12.5.992.1.8`).
#[repr(C, align(32))]
#[derive(Copy, Clone, Debug, PartialEq, Eq, Default)]
pub struct PortolanChainAddress {
    pub depth: u16,
    pub _pad: u16,
    pub cluster_ids: [u32; 7],
}

const _: () = assert!(core::mem::size_of::<PortolanChainAddress>() == 32);

/// Stacked 4D Portolan coordinate frame node. Overlapping Portolans share one
/// designated `stacking_axis` (`shared_dim_id`) to synthesize arbitrarily high
/// dimensional space without densifying unrelated records.
#[derive(Clone, Debug)]
pub struct PortolanFrameNode {
    pub portolan_id: u64,
    pub shard_id: u32,
    pub coords: [f64; 4],
    pub stacking_axis: u8, // 0..4 designated stacking coordinate
    pub shared_dim_id: u32,
    pub chain_addr: PortolanChainAddress,
    /// Deterministic 63-neighbor ring topology (index 0 = self/nearest, 1..3 = Ring 1, ..., 31..63 = Ring 5).
    pub neighbor_rings: Vec<u64>,
    pub pheromone_density: f32,
    pub standing_wave_energy: f32,
}

impl PortolanFrameNode {
    /// Applies token-triggered Portolan resonance warming (`SPEC_01 §6.2`).
    pub fn apply_resonance_warming(
        &mut self,
        resonance_rho: f32,
        threshold: f32,
        phi_base: f32,
        e_base: f32,
    ) -> bool {
        if resonance_rho <= threshold {
            return false;
        }
        let excess = resonance_rho - threshold;
        self.pheromone_density = (self.pheromone_density + phi_base * excess).clamp(0.0, 100.0);
        self.standing_wave_energy =
            (self.standing_wave_energy + e_base * excess * excess).clamp(0.0, 1000.0);
        true
    }
}

/// Non-Euclidean Minkowski distance `sqrt(|dx^2 + dy^2 + dz^2 - c^2 * dw^2|)` (`SPEC_01 §2.A`).
#[inline]
pub fn minkowski_distance_4d(a: [f64; 4], b: [f64; 4], c_metric: f64) -> f64 {
    let dx = a[0] - b[0];
    let dy = a[1] - b[1];
    let dz = a[2] - b[2];
    let dw = a[3] - b[3];
    (dx * dx + dy * dy + dz * dz - (c_metric * c_metric) * dw * dw)
        .abs()
        .sqrt()
}

/// Exact 48-byte (`6 × u64`) 6-ring cascading bit-depth multi-Portolan referent pyramid.
#[repr(C, align(8))]
#[derive(Copy, Clone, Debug, PartialEq, Eq, Default)]
pub struct CascadingReferentPyramid {
    pub ring0_1x64: u64,
    pub ring1_2x32: u64,
    pub ring2_4x16: u64,
    pub ring3_8x8: u64,
    pub ring4_16x4: u64,
    pub ring5_32x2: u64,
}

const _: () = assert!(core::mem::size_of::<CascadingReferentPyramid>() == 48);

fn f32_to_f16_bits(val: f32) -> u16 {
    if !val.is_finite() || val <= 0.0 {
        return 0;
    }
    let bits = val.to_bits();
    let sign = ((bits >> 16) & 0x8000) as u16;
    let exp = (((bits >> 23) & 0xFF) as i32) - 127 + 15;
    let mant = (bits >> 13) & 0x03FF;
    if exp <= 0 {
        sign
    } else if exp >= 31 {
        sign | 0x7BFF // max finite f16
    } else {
        sign | ((exp as u16) << 10) | (mant as u16)
    }
}

fn f16_bits_to_f32(bits: u16) -> f32 {
    let sign = ((bits >> 15) & 1) as u32;
    let exp = ((bits >> 10) & 0x1F) as i32;
    let mant = (bits & 0x03FF) as u32;
    if exp == 0 {
        if mant == 0 {
            0.0
        } else {
            let v = (mant as f32) * 2.0_f32.powi(-24);
            if sign == 1 { -v } else { v }
        }
    } else if exp == 31 {
        0.0
    } else {
        f32::from_bits((sign << 31) | (((exp + 112) as u32) << 23) | (mant << 13))
    }
}

#[inline]
fn encode_log8(d: f64) -> u8 {
    // Maps [0, ~64] smoothly into 0..=255 via log1p(d) * 60.0.
    let v = (d.max(0.0).ln_1p() * 60.0).round().clamp(0.0, 255.0);
    v as u8
}

#[inline]
fn decode_log8(q: u8) -> f64 {
    ((q as f64) / 60.0).exp_m1()
}

#[inline]
fn encode_log4(d: f64) -> u8 {
    let v = (d.max(0.0).ln_1p() * 3.5).round().clamp(0.0, 15.0);
    v as u8
}

#[inline]
fn decode_log4(q: u8) -> f64 {
    (((q & 0x0F) as f64) / 3.5).exp_m1()
}

impl CascadingReferentPyramid {
    pub const TOTAL_LANDMARKS: usize = 63;

    pub fn to_raw_rings(&self) -> [u64; 6] {
        [
            self.ring0_1x64,
            self.ring1_2x32,
            self.ring2_4x16,
            self.ring3_8x8,
            self.ring4_16x4,
            self.ring5_32x2,
        ]
    }

    pub fn from_raw_rings(r: [u64; 6]) -> Self {
        Self {
            ring0_1x64: r[0],
            ring1_2x32: r[1],
            ring2_4x16: r[2],
            ring3_8x8: r[3],
            ring4_16x4: r[4],
            ring5_32x2: r[5],
        }
    }

    /// Encodes 63 sorted/ring-ordered distances into the 6 cascading 64-bit registers.
    /// Ring 5 (slots 31..63) encodes directional ternary bearings (`01=+1` closer than pivot,
    /// `00=0` neutral, `10=-1` farther than pivot) using the canonical 2-bit ternary code.
    pub fn encode_from_distances(distances: &[f64; 63], far_pivot: f64) -> Self {
        // Ring 0: 1 x 64-bit f64
        let ring0_1x64 = distances[0].max(0.0).to_bits();

        // Ring 1: 2 x 32-bit f32 (slots 1..3)
        let d1 = (distances[1].max(0.0) as f32).to_bits() as u64;
        let d2 = (distances[2].max(0.0) as f32).to_bits() as u64;
        let ring1_2x32 = d1 | (d2 << 32);

        // Ring 2: 4 x 16-bit f16 (slots 3..7)
        let mut ring2_4x16 = 0u64;
        for i in 0..4 {
            let h = f32_to_f16_bits(distances[3 + i].max(0.0) as f32) as u64;
            ring2_4x16 |= h << (i * 16);
        }

        // Ring 3: 8 x 8-bit log-u8 (slots 7..15)
        let mut ring3_8x8 = 0u64;
        for i in 0..8 {
            let q = encode_log8(distances[7 + i]) as u64;
            ring3_8x8 |= q << (i * 8);
        }

        // Ring 4: 16 x 4-bit log-INT4 (slots 15..31)
        let mut ring4_16x4 = 0u64;
        for i in 0..16 {
            let q = (encode_log4(distances[15 + i]) & 0x0F) as u64;
            ring4_16x4 |= q << (i * 4);
        }

        // Ring 5: 32 x 2-bit canonical ternary (`01=+1` near, `00=0` mid, `10=-1` far) (slots 31..63)
        let mut ring5_32x2 = 0u64;
        let band = (far_pivot * 0.15).max(0.5);
        for i in 0..32 {
            let d = distances[31 + i];
            let code: u64 = if d < far_pivot - band {
                0b01 // +1 (closer bearing)
            } else if d > far_pivot + band {
                0b10 // -1 (farther bearing)
            } else {
                0b00 // 0 (neutral)
            };
            ring5_32x2 |= code << (i * 2);
        }

        Self {
            ring0_1x64,
            ring1_2x32,
            ring2_4x16,
            ring3_8x8,
            ring4_16x4,
            ring5_32x2,
        }
    }

    /// Decodes the distance/bearing at landmark slot `0..63`.
    pub fn distance_at_slot(&self, slot: usize, far_pivot: f64) -> f64 {
        match slot {
            0 => f64::from_bits(self.ring0_1x64),
            1 => f32::from_bits((self.ring1_2x32 & 0xFFFF_FFFF) as u32) as f64,
            2 => f32::from_bits((self.ring1_2x32 >> 32) as u32) as f64,
            3..=6 => {
                let shift = (slot - 3) * 16;
                f16_bits_to_f32(((self.ring2_4x16 >> shift) & 0xFFFF) as u16) as f64
            }
            7..=14 => {
                let shift = (slot - 7) * 8;
                decode_log8(((self.ring3_8x8 >> shift) & 0xFF) as u8)
            }
            15..=30 => {
                let shift = (slot - 15) * 4;
                decode_log4(((self.ring4_16x4 >> shift) & 0x0F) as u8)
            }
            31..=62 => {
                let shift = (slot - 31) * 2;
                match (self.ring5_32x2 >> shift) & 0b11 {
                    0b01 => (far_pivot * 0.7).max(0.0),
                    0b10 => far_pivot * 1.3,
                    _ => far_pivot,
                }
            }
            _ => f64::INFINITY,
        }
    }

    /// Returns the observer-relative `PrecisionTier` implied by landmark ring `slot`.
    pub fn observer_tier_for_slot(slot: usize) -> PrecisionTier {
        match slot {
            0..=2 => PrecisionTier::Bf16Shadow,
            3..=14 => PrecisionTier::Fp16OrFp8,
            15..=30 => PrecisionTier::Int4,
            _ => PrecisionTier::Ternary1_5Bit,
        }
    }

    /// `SPEC_15 §3` unmapped-coordinate interpolation: aggregates surrounding splats'
    /// cascading referents into an estimated pyramid for an unmapped query coordinate.
    pub fn interpolate_unmapped(
        neighbors: &[(f64, &CascadingReferentPyramid)],
        far_pivot: f64,
    ) -> Self {
        let mut accum = [0.0_f64; 63];
        let mut total_w = 0.0_f64;
        for &(w, pyr) in neighbors {
            if w <= 0.0 || !w.is_finite() {
                continue;
            }
            total_w += w;
            for slot in 0..63 {
                accum[slot] += w * pyr.distance_at_slot(slot, far_pivot);
            }
        }
        if total_w > 1e-12 {
            for v in &mut accum {
                *v /= total_w;
            }
        }
        Self::encode_from_distances(&accum, far_pivot)
    }
}

/// Computes the pheromone-energy weighted gravitational centre `c_input` (`SPEC_01 §7.1`).
pub fn compute_gravitational_centre(warmed: &[&PortolanFrameNode]) -> Option<[f64; 4]> {
    let mut sum = [0.0_f64; 4];
    let mut w_total = 0.0_f64;
    for node in warmed {
        let w = (node.pheromone_density as f64) * (node.standing_wave_energy as f64);
        if w <= 0.0 || !w.is_finite() {
            continue;
        }
        w_total += w;
        for i in 0..4 {
            sum[i] += w * node.coords[i];
        }
    }
    if w_total <= 1e-12 {
        return None;
    }
    Some([
        sum[0] / w_total,
        sum[1] / w_total,
        sum[2] / w_total,
        sum[3] / w_total,
    ])
}

/// Deterministic lifecycle for transient `PendingAnchorSplat` (`SPEC_12 §5.2`).
/// Terminal states (`Committed`, `Cancelled`, `Expired`) are one-way and idempotent.
#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum PendingAnchorLifecycle {
    Pending = 0,
    Active = 1,
    Sealed = 2,
    Committed = 3,
    Cancelled = 4,
    Expired = 5,
}

#[derive(Clone, Debug)]
pub struct PendingAnchorSplat {
    pub position: [f64; 4],
    pub state: PendingAnchorLifecycle,
    pub originating_token_id: u32,
    pub expiry_step: u64,
}

impl PendingAnchorSplat {
    pub fn new(position: [f64; 4], originating_token_id: u32, current_step: u64, ttl: u64) -> Self {
        Self {
            position,
            state: PendingAnchorLifecycle::Pending,
            originating_token_id,
            expiry_step: current_step.saturating_add(ttl),
        }
    }

    pub fn is_terminal(&self) -> bool {
        matches!(
            self.state,
            PendingAnchorLifecycle::Committed
                | PendingAnchorLifecycle::Cancelled
                | PendingAnchorLifecycle::Expired
        )
    }

    pub fn transition(&mut self, next: PendingAnchorLifecycle) {
        if self.is_terminal() {
            return;
        }
        self.state = next;
    }

    pub fn check_expiry(&mut self, current_step: u64) {
        if !self.is_terminal() && current_step >= self.expiry_step {
            self.state = PendingAnchorLifecycle::Expired;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cascading_pyramid_packs_63_landmarks_in_48_bytes_and_interpolates() {
        let mut dists = [0.0_f64; 63];
        dists[0] = 0.123456789;
        dists[1] = 1.25;
        dists[2] = 1.75;
        for i in 3..7 {
            dists[i] = 2.0 + (i as f64) * 0.5;
        }
        for i in 7..15 {
            dists[i] = 4.0 + (i as f64) * 0.5;
        }
        for i in 15..31 {
            dists[i] = 8.0 + (i as f64) * 0.25;
        }
        for i in 31..63 {
            dists[i] = if i % 2 == 0 { 10.0 } else { 20.0 };
        }

        let pyr = CascadingReferentPyramid::encode_from_distances(&dists, 15.0);
        assert!((pyr.distance_at_slot(0, 15.0) - 0.123456789).abs() < 1e-12);
        assert!((pyr.distance_at_slot(1, 15.0) - 1.25).abs() < 1e-5);
        assert!((pyr.distance_at_slot(2, 15.0) - 1.75).abs() < 1e-5);
        assert!((pyr.distance_at_slot(3, 15.0) - 3.5).abs() < 0.05);
        assert!((pyr.distance_at_slot(7, 15.0) - 7.5).abs() < 0.25);
        assert!(pyr.distance_at_slot(32, 15.0) < 15.0); // closer bearing (+1)
        assert!(pyr.distance_at_slot(31, 15.0) > 15.0); // farther bearing (-1)

        // Unmapped coordinate interpolation
        let interp = CascadingReferentPyramid::interpolate_unmapped(&[(0.5, &pyr), (0.5, &pyr)], 15.0);
        assert!((interp.distance_at_slot(0, 15.0) - 0.123456789).abs() < 1e-12);
    }

    #[test]
    fn warming_gravitational_centre_and_pending_anchor_lifecycle() {
        let mut p1 = PortolanFrameNode {
            portolan_id: 1,
            shard_id: 0,
            coords: [0.0, 0.0, 0.0, 0.0],
            stacking_axis: 3,
            shared_dim_id: 3,
            chain_addr: PortolanChainAddress::default(),
            neighbor_rings: vec![1, 2],
            pheromone_density: 0.0,
            standing_wave_energy: 0.0,
        };
        let mut p2 = p1.clone();
        p2.portolan_id = 2;
        p2.coords = [4.0, 0.0, 0.0, 0.0];

        assert!(p1.apply_resonance_warming(0.8, 0.42, 1.0, 2.0));
        assert!(p2.apply_resonance_warming(0.8, 0.42, 1.0, 2.0));
        let c = compute_gravitational_centre(&[&p1, &p2]).unwrap();
        assert!((c[0] - 2.0).abs() < 1e-6);

        let mut anchor = PendingAnchorSplat::new(c, 7, 10, 4);
        anchor.transition(PendingAnchorLifecycle::Cancelled);
        anchor.transition(PendingAnchorLifecycle::Committed); // terminal -> idempotent
        assert_eq!(anchor.state, PendingAnchorLifecycle::Cancelled);
    }
}
