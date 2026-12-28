//! Canonical 2-bit packed ternary encoding (`0b00 = 0`, `0b01 = +1`, `0b10 = -1`,
//! `0b11 = reserved`) resolving the `SPEC_02` vs `SPEC_13` conflict, plus
//! multiplication-free GEMV dot product (`Y = sum(X+) - sum(X-)`).

/// Packs four ternary trits in `{-1, 0, +1}` into one byte (`00=0, 01=+1, 10=-1`).
#[inline]
pub fn pack_ternary_4(trits: [i8; 4]) -> u8 {
    let enc = |t: i8| -> u8 {
        if t > 0 {
            0b01
        } else if t < 0 {
            0b10
        } else {
            0b00
        }
    };
    enc(trits[0]) | (enc(trits[1]) << 2) | (enc(trits[2]) << 4) | (enc(trits[3]) << 6)
}

/// Unpacks one byte into four ternary trits in `{-1, 0, +1}` (reserved `0b11` -> `0`).
#[inline]
pub fn unpack_ternary_4(byte: u8) -> [i8; 4] {
    let dec = |code: u8| -> i8 {
        match code & 0b11 {
            0b01 => 1,
            0b10 => -1,
            _ => 0,
        }
    };
    [
        dec(byte),
        dec(byte >> 2),
        dec(byte >> 4),
        dec(byte >> 6),
    ]
}

/// Packs a slice of ternary trits (4 weights per byte, zero-padded to multiple of 4).
pub fn pack_ternary_slice(trits: &[i8]) -> Vec<u8> {
    let mut out = Vec::with_capacity((trits.len() + 3) / 4);
    for chunk in trits.chunks(4) {
        let mut buf = [0i8; 4];
        buf[..chunk.len()].copy_from_slice(chunk);
        out.push(pack_ternary_4(buf));
    }
    out
}

/// Multiplication-free ternary dot product over packed weights (`sum(x+) - sum(x-)`).
pub fn ternary_packed_dot(packed_weights: &[u8], x: &[f32]) -> f32 {
    let mut acc = 0.0_f32;
    for (byte_idx, &byte) in packed_weights.iter().enumerate() {
        let base = byte_idx * 4;
        if base >= x.len() {
            break;
        }
        let w = unpack_ternary_4(byte);
        for lane in 0..4 {
            let idx = base + lane;
            if idx >= x.len() {
                break;
            }
            match w[lane] {
                1 => acc += x[idx],
                -1 => acc -= x[idx],
                _ => {}
            }
        }
    }
    acc
}

/// AbsMean 1.58-bit ternary quantization (`RoundClip(W / mean(|W|)) in {-1, 0, +1}`).
pub fn quantize_absmean_ternary(weights: &[f32]) -> (Vec<u8>, f32) {
    if weights.is_empty() {
        return (Vec::new(), 1.0);
    }
    let mean_abs: f32 = weights.iter().map(|v| v.abs()).sum::<f32>() / (weights.len() as f32);
    let gamma = mean_abs.max(1e-6);
    let trits: Vec<i8> = weights
        .iter()
        .map(|&w| (w / gamma).round().clamp(-1.0, 1.0) as i8)
        .collect();
    (pack_ternary_slice(&trits), gamma)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_ternary_pack_unpack_and_dot() {
        let trits = [1i8, -1, 0, 1, -1, 0];
        let packed = pack_ternary_slice(&trits);
        assert_eq!(packed.len(), 2);
        assert_eq!(unpack_ternary_4(packed[0]), [1, -1, 0, 1]);
        assert_eq!(unpack_ternary_4(0b11_11_11_11), [0, 0, 0, 0]); // reserved -> 0

        let x = [2.0, 3.0, 5.0, 7.0, 11.0, 13.0];
        // +2 - 3 + 0 + 7 - 11 + 0 = -5
        let dot = ternary_packed_dot(&packed, &x);
        assert!((dot + 5.0).abs() < 1e-6);

        let (q, gamma) = quantize_absmean_ternary(&[1.2, -1.1, 0.05, 0.9]);
        assert!(gamma > 0.5);
        assert_eq!(unpack_ternary_4(q[0]), [1, -1, 0, 1]);
    }
}
