//! Portolan Odometer v4 Engine: 4-slot strict-monotonic frame, persistent column locks,
//! SCROLL mode, tryte bundling, `"1+3"` SWAR decoding, and 64-bit base-3 packing.

/// Portolan Odometer 64-bit packed microcode register (10 cycles / 40 trits per word).
#[repr(C, align(8))]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct PortolanOdometerWord {
    pub raw_word: u64,
}

/// 4D integer state frame enforcing `L0 < L1 < L2 < L3` strict monotonicity.
#[repr(C, align(16))]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct PortolanFrame {
    pub channels: [i32; 4],
}

/// Persistent odometer state carrying both the frame and sticky column lock mask.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct OdometerState {
    pub frame: PortolanFrame,
    /// Bit `i` set => column `i` is locked until `reset_locks()` is called.
    pub lock_mask: u8,
}

/// Decoded `"1+3"` representation of a 4-trit control vector.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct OdometerDecode {
    pub is_scroll: bool,
    pub boundary_k: usize,
    pub first_plus_p: Option<usize>,
    pub doubler_count: u32,
    pub multiplier_m: i32,
    pub lift_mask: u8,
}

const _: () = assert!(core::mem::size_of::<PortolanOdometerWord>() == 8);
const _: () = assert!(core::mem::size_of::<PortolanFrame>() == 16);

impl Default for PortolanFrame {
    fn default() -> Self {
        Self::ORIGIN
    }
}

impl PortolanFrame {
    pub const ORIGIN: Self = Self {
        channels: [0, 1, 2, 3],
    };

    #[inline]
    pub fn is_valid(&self) -> bool {
        self.channels[0] < self.channels[1]
            && self.channels[1] < self.channels[2]
            && self.channels[2] < self.channels[3]
    }
}

#[inline]
fn next_mult_4(x: i32) -> i32 {
    (x.div_euclid(4) + 1) * 4
}

/// Plain reference decoder for a 4-trit vector.
pub fn decode_plain(v: [i8; 4]) -> OdometerDecode {
    let is_scroll = v == [0, 0, 0, 0];
    let mut boundary_k = 4;
    let mut first_plus_p = None;
    let mut doubler_count = 0u32;
    let mut lift_mask = 0u8;
    for (i, &t) in v.iter().enumerate() {
        if boundary_k == 4 && t != 0 {
            boundary_k = i;
        }
        if t == -1 {
            doubler_count += 1;
        } else if t == 1 {
            lift_mask |= 1u8 << i;
            if first_plus_p.is_none() {
                first_plus_p = Some(i);
            }
        }
    }
    OdometerDecode {
        is_scroll,
        boundary_k,
        first_plus_p,
        doubler_count,
        multiplier_m: 1i32 << doubler_count,
        lift_mask,
    }
}

/// `"1+3"` SWAR parallel decoder using bit-masks + POPCNT.
pub fn decode_one_plus_three(v: [i8; 4]) -> OdometerDecode {
    let mut neg_mask = 0u8;
    let mut pos_mask = 0u8;
    for i in 0..4 {
        let t = v[i];
        neg_mask |= ((t < 0) as u8) << i;
        pos_mask |= ((t > 0) as u8) << i;
    }
    let active_mask = neg_mask | pos_mask;
    let is_scroll = active_mask == 0;
    let boundary_k = if is_scroll {
        4
    } else {
        active_mask.trailing_zeros() as usize
    };
    let first_plus_p = if pos_mask == 0 {
        None
    } else {
        Some(pos_mask.trailing_zeros() as usize)
    };
    let doubler_count = neg_mask.count_ones();
    OdometerDecode {
        is_scroll,
        boundary_k,
        first_plus_p,
        doubler_count,
        multiplier_m: 1i32 << doubler_count,
        lift_mask: pos_mask,
    }
}

/// Applies a single 4-trit vector against `frame` without persistent locks.
/// Returns `None` if a unit decrement would violate strict monotonicity.
pub fn odometer_apply(frame: &PortolanFrame, v: [i8; 4]) -> Option<PortolanFrame> {
    let dec = decode_one_plus_three(v);
    if dec.is_scroll {
        return Some(*frame);
    }

    let mut work = frame.channels;
    if let Some(p) = dec.first_plus_p {
        for i in p..4 {
            if (dec.lift_mask & (1u8 << i)) != 0 {
                let target = if i == p {
                    next_mult_4(work[i]).checked_mul(dec.multiplier_m)?
                } else {
                    next_mult_4(work[i])
                };
                let shift = target - work[i];
                for val in &mut work[i..4] {
                    *val += shift;
                }
            }
        }
        let next = PortolanFrame { channels: work };
        return next.is_valid().then_some(next);
    }

    // No +1 trit present: unit decrement on boundary_k if valid.
    let k = dec.boundary_k;
    if k < 4 && v[k] == -1 {
        let candidate = work[k].checked_sub(1)?;
        if k > 0 && candidate <= work[k - 1] {
            return None;
        }
        work[k] = candidate;
        let next = PortolanFrame { channels: work };
        return next.is_valid().then_some(next);
    }
    Some(*frame)
}

/// Atomic tryte execution: folds up to `K` cycles against the current frame with
/// no committed intermediate state. On failure at cycle `j`, returns `Err(j)`.
pub fn odometer_apply_tryte(
    frame: &PortolanFrame,
    cycles: &[[i8; 4]],
) -> Result<PortolanFrame, usize> {
    let mut work = *frame;
    for (j, &c) in cycles.iter().enumerate() {
        work = odometer_apply(&work, c).ok_or(j)?;
    }
    Ok(work)
}

impl Default for OdometerState {
    fn default() -> Self {
        Self::new(PortolanFrame::ORIGIN)
    }
}

impl OdometerState {
    pub const fn new(frame: PortolanFrame) -> Self {
        Self {
            frame,
            lock_mask: 0,
        }
    }

    pub fn is_scroll_mode(&self) -> bool {
        self.lock_mask == 0b1111
    }

    pub fn reset_locks(&mut self) {
        self.lock_mask = 0;
    }

    /// Steps the odometer with persistent column locks.
    /// Per author decision: once column `i < p` is locked, it remains locked until reset.
    pub fn step(&mut self, v: [i8; 4]) -> Option<PortolanFrame> {
        if self.is_scroll_mode() || v == [0, 0, 0, 0] {
            return Some(self.frame);
        }

        let dec = decode_one_plus_three(v);
        if let Some(p) = dec.first_plus_p {
            // Lock every channel strictly below the first active lift.
            for i in 0..p {
                self.lock_mask |= 1u8 << i;
            }
            let next = odometer_apply(&self.frame, v)?;
            self.frame = next;
            return Some(next);
        }

        // All active trits are -1 or 0: lock channels before k; reject decrement on locked channel.
        let k = dec.boundary_k;
        if k < 4 {
            if (self.lock_mask & (1u8 << k)) != 0 {
                return Some(self.frame);
            }
            for i in 0..k {
                self.lock_mask |= 1u8 << i;
            }
            let next = odometer_apply(&self.frame, v)?;
            self.frame = next;
            return Some(next);
        }
        Some(self.frame)
    }
}

pub trait PortolanOdometerSWAR {
    fn pack_cycles(cycles: &[[i8; 4]; 10]) -> PortolanOdometerWord;
    fn unpack_cycle(&self, cycle_index: usize) -> [i8; 4];
    fn step_frame(&self, current_frame: &PortolanFrame, cycle_index: usize) -> PortolanFrame;
}

impl PortolanOdometerSWAR for PortolanOdometerWord {
    fn pack_cycles(cycles: &[[i8; 4]; 10]) -> PortolanOdometerWord {
        let mut raw = 0u64;
        let mut pow3 = 1u64;
        for cycle in cycles {
            for &trit in cycle {
                let digit = (trit + 1) as u64;
                raw += digit * pow3;
                pow3 = pow3.wrapping_mul(3);
            }
        }
        PortolanOdometerWord { raw_word: raw }
    }

    fn unpack_cycle(&self, cycle_index: usize) -> [i8; 4] {
        assert!(cycle_index < 10, "cycle_index must be in 0..10");
        let mut val = self.raw_word;
        for _ in 0..cycle_index {
            val /= 81;
        }
        let mut out = [0i8; 4];
        for slot in &mut out {
            *slot = (val % 3) as i8 - 1;
            val /= 3;
        }
        out
    }

    fn step_frame(&self, current_frame: &PortolanFrame, cycle_index: usize) -> PortolanFrame {
        let v = self.unpack_cycle(cycle_index);
        odometer_apply(current_frame, v).unwrap_or(*current_frame)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worked_examples_from_v4_spec() {
        let f0 = PortolanFrame::ORIGIN;
        assert_eq!(odometer_apply(&f0, [1, -1, -1, -1]).unwrap().channels, [32, 33, 34, 35]);
        assert_eq!(odometer_apply(&f0, [1, 0, 0, 0]).unwrap().channels, [4, 5, 6, 7]);
        assert_eq!(odometer_apply(&f0, [1, -1, 0, 0]).unwrap().channels, [8, 9, 10, 11]);
        assert_eq!(odometer_apply(&f0, [1, 1, 0, 0]).unwrap().channels, [4, 8, 9, 10]);
        assert_eq!(odometer_apply(&f0, [0, 1, 0, 0]).unwrap().channels, [0, 4, 5, 6]);

        let f_mid = PortolanFrame { channels: [0, 4, 5, 6] };
        assert_eq!(odometer_apply(&f_mid, [0, 1, 0, 0]).unwrap().channels, [0, 8, 9, 10]);
        assert_eq!(odometer_apply(&f_mid, [-1, 1, 0, 0]).unwrap().channels, [0, 16, 17, 18]);
        assert_eq!(odometer_apply(&f_mid, [-1, 1, 1, 1]).unwrap().channels, [0, 16, 20, 24]);
    }

    #[test]
    fn one_plus_three_swar_matches_plain_for_all_81_vectors() {
        for t0 in -1i8..=1 {
            for t1 in -1i8..=1 {
                for t2 in -1i8..=1 {
                    for t3 in -1i8..=1 {
                        let v = [t0, t1, t2, t3];
                        assert_eq!(decode_one_plus_three(v), decode_plain(v), "mismatch for {:?}", v);
                    }
                }
            }
        }
    }

    #[test]
    fn persistent_locks_and_scroll_mode() {
        let mut st = OdometerState::default();
        assert_eq!(st.step([0, 1, 0, 0]).unwrap().channels, [0, 4, 5, 6]);
        assert_eq!(st.lock_mask & 0b0001, 0b0001);
        assert_eq!(st.step([-1, 1, 0, 0]).unwrap().channels, [0, 16, 17, 18]);
        assert_eq!(st.lock_mask & 0b0001, 0b0001);

        st.lock_mask = 0b1111;
        assert!(st.is_scroll_mode());
        assert_eq!(st.step([1, 0, 0, 0]).unwrap().channels, [0, 16, 17, 18]);
    }

    #[test]
    fn word_pack_unpack_and_atomic_tryte() {
        let cycles = [
            [1, 0, 0, 0],
            [0, 1, 0, 0],
            [-1, 1, 0, 0],
            [0, 0, 1, 0],
            [0, 0, 0, 1],
            [-1, -1, -1, 1],
            [1, -1, 0, 1],
            [0, 0, 0, 0],
            [1, 1, 1, 1],
            [-1, 0, 1, -1],
        ];
        let word = PortolanOdometerWord::pack_cycles(&cycles);
        for (i, &expected) in cycles.iter().enumerate() {
            assert_eq!(word.unpack_cycle(i), expected);
        }

        // Atomic tryte failure leaves original frame unchanged.
        let f0 = PortolanFrame::ORIGIN;
        let bad = [[0, -1, 0, 0]]; // L1=1 decrementing to 0 collides with L0=0
        assert_eq!(odometer_apply_tryte(&f0, &bad), Err(0));
        assert_eq!(f0.channels, [0, 1, 2, 3]);
    }
}
