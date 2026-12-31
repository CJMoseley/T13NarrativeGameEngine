//! Zero-dependency Radix-2 Cooley-Tukey Real FFT, 4-level Haar Wavelets,
//! Real Cepstrum, LZ77 compressibility estimator, MOSS 28D deep signal
//! signatures for raw byte streams, and reversible `Cl(4,0)` coupling blocks.

use std::collections::BTreeMap;

use crate::clifford::{Multivector4D, Rotor4D};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamModalityKind {
    Text,
    StructuredProtocol,
    CompressedOrEncrypted,
    AudioPcm,
    VideoFrame,
    BinaryGeneric,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MossSpectralSignature {
    pub bins_16: [f32; 16],
    pub haar_wavelet_energies: [f32; 4],
    pub cepstrum_peak: f32,
    pub cepstrum_quefrency: u16,
    pub phase_coherence: f32,
    pub shannon_entropy_bits: f32,
    pub bigram_entropy_bits: f32,
    pub spectral_flatness: f32,
    pub lz77_compress_ratio: f32,
    pub dominant_period_lag: u16,
    pub periodicity_peak: f32,
    pub run_length_var: f32,
    pub skewness: f32,
    pub kurtosis: f32,
    pub modality_hint: StreamModalityKind,
}

impl MossSpectralSignature {
    /// Packs the core deep signal signature into 28 finite normalized floats.
    pub fn to_feature_vec_28(&self) -> [f32; 28] {
        let mut out = [0.0_f32; 28];
        out[0..16].copy_from_slice(&self.bins_16);
        out[16..20].copy_from_slice(&self.haar_wavelet_energies);
        out[20] = self.cepstrum_peak;
        out[21] = self.cepstrum_quefrency as f32 / 32.0;
        out[22] = self.shannon_entropy_bits / 8.0;
        out[23] = self.bigram_entropy_bits / 8.0;
        out[24] = self.spectral_flatness;
        out[25] = self.lz77_compress_ratio;
        out[26] = (self.run_length_var.max(0.0) + 1.0).ln() / 5.0;
        out[27] = self.skewness / 10.0;
        out
    }
}

/// Computes a Radix-2 Cooley-Tukey FFT returning `(re, im)` bins for the
/// non-negative half-spectrum (`0..=n/2`), padding or truncating to a power of
/// 2 clamped to `[16..=1024]`.
pub fn rfft_spectrum(samples: &[f32]) -> Vec<(f32, f32)> {
    let target = samples.len().max(16).min(1024);
    let n = if target.is_power_of_two() {
        target
    } else {
        target.next_power_of_two().min(1024)
    };
    let mut re = vec![0.0_f32; n];
    let mut im = vec![0.0_f32; n];
    for (i, &s) in samples.iter().take(n).enumerate() {
        re[i] = s;
    }

    // Bit-reversal permutation
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }

    // Iterative Cooley-Tukey butterflies
    let mut len = 2usize;
    while len <= n {
        let ang = -2.0 * std::f32::consts::PI / (len as f32);
        let wlen_re = ang.cos();
        let wlen_im = ang.sin();
        let half = len >> 1;
        let mut i = 0usize;
        while i < n {
            let mut w_re = 1.0_f32;
            let mut w_im = 0.0_f32;
            for k in 0..half {
                let u_re = re[i + k];
                let u_im = im[i + k];
                let v_re = re[i + k + half] * w_re - im[i + k + half] * w_im;
                let v_im = re[i + k + half] * w_im + im[i + k + half] * w_re;
                re[i + k] = u_re + v_re;
                im[i + k] = u_im + v_im;
                re[i + k + half] = u_re - v_re;
                im[i + k + half] = u_im - v_im;
                let nw_re = w_re * wlen_re - w_im * wlen_im;
                w_im = w_re * wlen_im + w_im * wlen_re;
                w_re = nw_re;
            }
            i += len;
        }
        len <<= 1;
    }

    let half_n = n / 2;
    (0..=half_n).map(|k| (re[k], im[k])).collect()
}

/// Pure-Rust zero-dependency greedy sliding-window LZ77 compressibility ratio.
fn estimate_lz77_ratio(bytes: &[u8]) -> f32 {
    if bytes.len() < 4 {
        return 1.0;
    }
    let window = 64usize;
    let min_match = 3usize;
    let mut pos = 0usize;
    let mut est_bytes = 0.0_f32;
    while pos < bytes.len() {
        let start = pos.saturating_sub(window);
        let mut best_len = 0usize;
        for cand in start..pos {
            let mut mlen = 0usize;
            while pos + mlen < bytes.len()
                && mlen < 32
                && bytes[cand + (mlen % (pos - cand))] == bytes[pos + mlen]
            {
                mlen += 1;
            }
            if mlen > best_len {
                best_len = mlen;
            }
        }
        if best_len >= min_match {
            est_bytes += 2.0; // (offset, length) token
            pos += best_len;
        } else {
            est_bytes += 1.0; // literal byte
            pos += 1;
        }
    }
    (est_bytes / bytes.len() as f32).clamp(0.05, 1.25)
}

/// Extracts a compact 28D MOSS deep signal + information-theoretic signature from raw bytes.
pub fn extract_moss_spectral_signature(bytes: &[u8]) -> MossSpectralSignature {
    if bytes.is_empty() {
        return MossSpectralSignature {
            bins_16: [0.0; 16],
            haar_wavelet_energies: [0.0; 4],
            cepstrum_peak: 0.0,
            cepstrum_quefrency: 0,
            phase_coherence: 0.0,
            shannon_entropy_bits: 0.0,
            bigram_entropy_bits: 0.0,
            spectral_flatness: 0.0,
            lz77_compress_ratio: 1.0,
            dominant_period_lag: 0,
            periodicity_peak: 0.0,
            run_length_var: 0.0,
            skewness: 0.0,
            kurtosis: 0.0,
            modality_hint: StreamModalityKind::BinaryGeneric,
        };
    }

    // Shannon byte entropy, ASCII printable ratio, and statistical moments
    let mut hist = [0u32; 256];
    let mut ascii_printable = 0usize;
    let mut sum_x = 0.0_f64;
    for &b in bytes {
        hist[b as usize] += 1;
        sum_x += b as f64;
        if (0x20..=0x7e).contains(&b) || b == b'\n' || b == b'\r' || b == b'\t' {
            ascii_printable += 1;
        }
    }
    let total = bytes.len() as f32;
    let mean_x = sum_x / bytes.len() as f64;
    let mut entropy = 0.0_f32;
    for &c in &hist {
        if c > 0 {
            let p = c as f32 / total;
            entropy -= p * p.log2();
        }
    }

    let mut m2 = 0.0_f64;
    let mut m3 = 0.0_f64;
    let mut m4 = 0.0_f64;
    for &b in bytes {
        let d = b as f64 - mean_x;
        let d2 = d * d;
        m2 += d2;
        m3 += d2 * d;
        m4 += d2 * d2;
    }
    m2 /= bytes.len() as f64;
    m3 /= bytes.len() as f64;
    m4 /= bytes.len() as f64;
    let std_x = m2.sqrt();
    let skewness = if std_x > 1e-6 {
        (m3 / (std_x * std_x * std_x)).clamp(-10.0, 10.0) as f32
    } else {
        0.0
    };
    let kurtosis = if m2 > 1e-6 {
        (m4 / (m2 * m2)).clamp(0.0, 20.0) as f32
    } else {
        0.0
    };

    // Bigram conditional entropy H(b_t, b_{t+1}) - H(b_t)
    let bigram_entropy_bits = if bytes.len() >= 2 {
        let mut bi_counts: BTreeMap<(u8, u8), u32> = BTreeMap::new();
        for w in bytes.windows(2) {
            *bi_counts.entry((w[0], w[1])).or_insert(0) += 1;
        }
        let bt = (bytes.len() - 1) as f32;
        let mut h_joint = 0.0_f32;
        for &c in bi_counts.values() {
            let p = c as f32 / bt;
            h_joint -= p * p.log2();
        }
        (h_joint - entropy).clamp(0.0, 8.0)
    } else {
        0.0
    };

    let lz77_compress_ratio = estimate_lz77_ratio(bytes);

    // Run-length variance
    let mut runs = Vec::new();
    let mut cur_run = 1.0_f32;
    for w in bytes.windows(2) {
        if w[0] == w[1] {
            cur_run += 1.0;
        } else {
            runs.push(cur_run);
            cur_run = 1.0;
        }
    }
    runs.push(cur_run);
    let r_mean = runs.iter().sum::<f32>() / runs.len() as f32;
    let run_length_var = runs.iter().map(|r| (r - r_mean) * (r - r_mean)).sum::<f32>() / runs.len() as f32;

    // Centered samples for rFFT, Haar wavelets, and Cepstrum
    let samples: Vec<f32> = bytes
        .iter()
        .take(1024)
        .map(|&b| (b as f32 / 127.5) - 1.0)
        .collect();

    // 4-level multi-scale Discrete Haar Wavelet detail energies
    let mut haar_wavelet_energies = [0.0_f32; 4];
    let s_mean_pre = samples.iter().sum::<f32>() / samples.len().max(1) as f32;
    let mut wav_buf: Vec<f32> = samples.iter().map(|x| x - s_mean_pre).collect();
    let inv_sqrt2 = std::f32::consts::FRAC_1_SQRT_2;
    for lvl in 0..4 {
        if wav_buf.len() < 2 {
            break;
        }
        let pairs = wav_buf.len() / 2;
        let mut next = Vec::with_capacity(pairs);
        let mut e_acc = 0.0_f32;
        for p in 0..pairs {
            let a = wav_buf[2 * p];
            let b = wav_buf[2 * p + 1];
            let diff = (a - b) * inv_sqrt2;
            let avg = (a + b) * inv_sqrt2;
            e_acc += diff * diff;
            next.push(avg);
        }
        haar_wavelet_energies[lvl] = e_acc / pairs.max(1) as f32;
        wav_buf = next;
    }

    let spec = rfft_spectrum(&samples);
    let mags: Vec<f32> = spec
        .iter()
        .skip(1)
        .map(|(re, im)| (re * re + im * im).sqrt())
        .collect();
    let eps = 1e-6_f32;

    let mut bins_16 = [0.0_f32; 16];
    let step = (mags.len() as f32 / 16.0).max(1.0);
    for b in 0..16 {
        let start = (b as f32 * step) as usize;
        let end = (((b + 1) as f32 * step) as usize).min(mags.len()).max(start + 1);
        let avg = if start < mags.len() {
            mags[start..end].iter().sum::<f32>() / (end - start) as f32
        } else {
            0.0
        };
        bins_16[b] = (avg + 1.0).ln();
    }

    // Real Cepstrum over non-DC log magnitudes
    let log_mags: Vec<f32> = mags.iter().map(|m| (m + 1e-5).ln()).collect();
    let cep_spec = rfft_spectrum(&log_mags);
    let cep_max_q = 32usize.min(cep_spec.len().saturating_sub(1));
    let mut cepstrum_peak = 0.0_f32;
    let mut cepstrum_quefrency = 0u16;
    for q in 2..=cep_max_q {
        let (re, im) = cep_spec[q];
        let m = (re * re + im * im).sqrt() / cep_spec.len().max(1) as f32;
        if m > cepstrum_peak + 1e-5 {
            cepstrum_peak = m;
            cepstrum_quefrency = q as u16;
        }
    }

    // Spectral flatness (geometric mean / arithmetic mean)
    let arith = mags.iter().sum::<f32>() / mags.len().max(1) as f32;
    let log_mean = mags.iter().map(|m| (m + eps).ln()).sum::<f32>() / mags.len().max(1) as f32;
    let spectral_flatness = if arith > eps {
        (log_mean.exp() / (arith + eps)).clamp(0.0, 1.0)
    } else {
        0.0
    };

    // Phase coherence (mean unit phasor magnitude across active bins)
    let mut c_sum = 0.0_f32;
    let mut s_sum = 0.0_f32;
    let mut active = 0usize;
    for &(re, im) in spec.iter().skip(1) {
        let m = (re * re + im * im).sqrt();
        if m > eps {
            c_sum += re / m;
            s_sum += im / m;
            active += 1;
        }
    }
    let phase_coherence = if active > 0 {
        ((c_sum * c_sum + s_sum * s_sum).sqrt() / active as f32).clamp(0.0, 1.0)
    } else {
        0.0
    };

    // Dominant autocorrelation lag in [1..=min(32, len/2)] on zero-mean samples
    let max_lag = 32usize.min(samples.len() / 2);
    let centered: Vec<f32> = samples.iter().map(|x| x - s_mean_pre).collect();
    let energy: f32 = centered.iter().map(|x| x * x).sum::<f32>().max(eps);
    let mut best_lag = 0u16;
    let mut best_peak = 0.0_f32;
    let n_f = centered.len() as f32;
    for lag in 1..=max_lag {
        let mut acc = 0.0_f32;
        let overlap = centered.len() - lag;
        for i in 0..overlap {
            acc += centered[i] * centered[i + lag];
        }
        let norm = (acc / (energy * (overlap as f32 / n_f))).clamp(-1.0, 1.0);
        if norm > best_peak + 0.01 {
            best_peak = norm;
            best_lag = lag as u16;
        }
    }

    let ascii_ratio = ascii_printable as f32 / total;
    let modality_hint = if entropy > 7.4 && spectral_flatness > 0.75 {
        StreamModalityKind::CompressedOrEncrypted
    } else if ascii_ratio > 0.85 {
        if best_peak > 0.75 {
            StreamModalityKind::StructuredProtocol
        } else {
            StreamModalityKind::Text
        }
    } else if best_peak > 0.65 && entropy > 3.5 && entropy < 7.2 {
        StreamModalityKind::AudioPcm
    } else if run_length_var > 25.0 {
        StreamModalityKind::VideoFrame
    } else if best_peak > 0.45 {
        StreamModalityKind::StructuredProtocol
    } else {
        StreamModalityKind::BinaryGeneric
    };

    MossSpectralSignature {
        bins_16,
        haar_wavelet_energies,
        cepstrum_peak,
        cepstrum_quefrency,
        phase_coherence,
        shannon_entropy_bits: entropy,
        bigram_entropy_bits,
        spectral_flatness,
        lz77_compress_ratio,
        dominant_period_lag: best_lag,
        periodicity_peak: best_peak,
        run_length_var,
        skewness,
        kurtosis,
        modality_hint,
    }
}

/// Reversible additive `Cl(4,0)` coupling layer:
/// `y1 = x1 + F(x2)`, `y2 = x2 + G(y1)` with exact analytic inverse.
#[derive(Debug, Clone, Copy)]
pub struct ReversibleCliffordCoupling {
    pub rotor_f: Rotor4D,
    pub rotor_g: Rotor4D,
    pub scale: f32,
}

impl ReversibleCliffordCoupling {
    pub fn new(rotor_f: Rotor4D, rotor_g: Rotor4D, scale: f32) -> Self {
        Self {
            rotor_f,
            rotor_g,
            scale,
        }
    }

    fn apply_sub(rotor: &Rotor4D, m: &Multivector4D, scale: f32) -> Multivector4D {
        use crate::clifford::GeometricAlgebraEngine;
        let mut r = m.rotor_sandwich(rotor);
        for c in &mut r.blades {
            *c = (*c * scale).tanh();
        }
        r
    }

    pub fn forward(&self, x1: &Multivector4D, x2: &Multivector4D) -> (Multivector4D, Multivector4D) {
        let fx2 = Self::apply_sub(&self.rotor_f, x2, self.scale);
        let mut y1 = Multivector4D { blades: [0.0; 16] };
        for i in 0..16 {
            y1.blades[i] = x1.blades[i] + fx2.blades[i];
        }
        let gy1 = Self::apply_sub(&self.rotor_g, &y1, self.scale);
        let mut y2 = Multivector4D { blades: [0.0; 16] };
        for i in 0..16 {
            y2.blades[i] = x2.blades[i] + gy1.blades[i];
        }
        (y1, y2)
    }

    pub fn inverse(&self, y1: &Multivector4D, y2: &Multivector4D) -> (Multivector4D, Multivector4D) {
        let gy1 = Self::apply_sub(&self.rotor_g, y1, self.scale);
        let mut x2 = Multivector4D { blades: [0.0; 16] };
        for i in 0..16 {
            x2.blades[i] = y2.blades[i] - gy1.blades[i];
        }
        let fx2 = Self::apply_sub(&self.rotor_f, &x2, self.scale);
        let mut x1 = Multivector4D { blades: [0.0; 16] };
        for i in 0..16 {
            x1.blades[i] = y1.blades[i] - fx2.blades[i];
        }
        (x1, x2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clifford::Bivector4D;

    #[test]
    fn rfft_detects_periodic_sine_peak() {
        let n = 64;
        let samples: Vec<f32> = (0..n)
            .map(|i| (2.0 * std::f32::consts::PI * 8.0 * i as f32 / n as f32).sin())
            .collect();
        let spec = rfft_spectrum(&samples);
        assert_eq!(spec.len(), n / 2 + 1);
        let (peak_bin, _) = spec
            .iter()
            .enumerate()
            .max_by(|a, b| {
                let ma = a.1 .0 * a.1 .0 + a.1 .1 * a.1 .1;
                let mb = b.1 .0 * b.1 .0 + b.1 .1 * b.1 .1;
                ma.partial_cmp(&mb).unwrap()
            })
            .unwrap();
        assert_eq!(peak_bin, 8);
    }

    #[test]
    fn moss_signature_distinguishes_text_from_periodic_bytes() {
        let text = b"Detective Fiona Talbot stepped out of the fog near the dockyard.";
        let sig_t = extract_moss_spectral_signature(text);
        assert_eq!(sig_t.modality_hint, StreamModalityKind::Text);
        assert!(sig_t.shannon_entropy_bits > 3.0);

        let periodic: Vec<u8> = (0..128)
            .map(|i| (128.0 + 100.0 * (2.0 * std::f32::consts::PI * i as f32 / 16.0).sin()) as u8)
            .collect();
        let sig_p = extract_moss_spectral_signature(&periodic);
        assert!(sig_p.periodicity_peak > 0.7);
        assert_eq!(sig_p.dominant_period_lag, 16);
    }

    #[test]
    fn deep_signal_lz77_haar_and_vec28() {
        let rep = b"ABCD".repeat(32);
        let sig_rep = extract_moss_spectral_signature(&rep);
        assert!(sig_rep.lz77_compress_ratio < 0.5, "got {}", sig_rep.lz77_compress_ratio);

        let pseudo_rand: Vec<u8> = (0..128)
            .map(|i| ((i * 73 + 19) as u8) ^ (i as u8).rotate_left(3))
            .collect();
        let sig_rand = extract_moss_spectral_signature(&pseudo_rand);
        assert!(sig_rand.lz77_compress_ratio > 0.85, "got {}", sig_rand.lz77_compress_ratio);

        let mut step = vec![0u8; 64];
        for b in &mut step[19..] {
            *b = 255;
        }
        let sig_step = extract_moss_spectral_signature(&step);
        assert!(sig_step.haar_wavelet_energies.iter().any(|&e| e > 0.1));

        let v28 = sig_rand.to_feature_vec_28();
        assert!(v28.iter().all(|v| v.is_finite()));
    }

    #[test]
    fn reversible_clifford_coupling_roundtrips_exactly() {
        let b1 = Bivector4D { components: [0.4, -0.2, 0.1, 0.3, -0.1, 0.25], _pad: [0.0; 2] };
        let b2 = Bivector4D { components: [-0.3, 0.5, -0.2, 0.1, 0.4, -0.15], _pad: [0.0; 2] };
        let layer = ReversibleCliffordCoupling::new(
            <Rotor4D as crate::clifford::LieAlgebraRotorMap>::exp_map(&b1),
            <Rotor4D as crate::clifford::LieAlgebraRotorMap>::exp_map(&b2),
            0.5,
        );
        let mut x1 = Multivector4D { blades: [0.0; 16] };
        let mut x2 = Multivector4D { blades: [0.0; 16] };
        for i in 0..16 {
            x1.blades[i] = (i as f32) * 0.1 - 0.5;
            x2.blades[i] = ((15 - i) as f32) * 0.08 - 0.4;
        }
        let (y1, y2) = layer.forward(&x1, &x2);
        let (rx1, rx2) = layer.inverse(&y1, &y2);
        for i in 0..16 {
            assert!((rx1.blades[i] - x1.blades[i]).abs() < 1e-5);
            assert!((rx2.blades[i] - x2.blades[i]).abs() < 1e-5);
        }
    }
}
