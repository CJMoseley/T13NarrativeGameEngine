//! E5: Zero-Allocation AudioWorklet-safe DSP Kernel
//! (Just-Intonation Mode Synth, Euclidean Rhythm Generator & VoiceFX Comms Radio Filter).
//! Zero external crates.io dependencies.

const MAX_AUDIO_SAMPLES: usize = 1024;
static mut AUDIO_OUT_BUF: [f32; MAX_AUDIO_SAMPLES] = [0.0; MAX_AUDIO_SAMPLES];

#[no_mangle]
pub extern "C" fn t13_audio_out_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(AUDIO_OUT_BUF) as *mut f32
}

/// Synthesize a just-intonation Mode tone at `root_hz * (ratio_num / ratio_den)`.
/// Returns wrapped phase in `[0.0, 1.0)`.
#[no_mangle]
pub extern "C" fn t13_audio_synth_mode_block(
    sample_count: u32,
    sample_rate: f32,
    root_hz: f32,
    ratio_num: u32,
    ratio_den: u32,
    phase_in: f32,
    gain: f32,
) -> f32 {
    let n = (sample_count as usize).min(MAX_AUDIO_SAMPLES);
    let sr = sample_rate.max(1000.0);
    let ratio = ratio_num.max(1) as f32 / ratio_den.max(1) as f32;
    let freq = root_hz.max(1.0) * ratio;
    let inc = freq / sr;
    let mut phase = phase_in.rem_euclid(1.0);
    let g = gain.clamp(0.0, 1.0);

    unsafe {
        for i in 0..n {
            let s = (phase * core::f32::consts::TAU).sin() * g;
            AUDIO_OUT_BUF[i] = s;
            phase += inc;
            if phase >= 1.0 {
                phase -= phase.floor();
            }
        }
    }
    phase
}

/// Deterministic Euclidean rhythm bitmask (up to 32 steps).
#[no_mangle]
pub extern "C" fn t13_audio_euclidean_pattern(pulses: u32, steps: u32, rotation: u32) -> u32 {
    let st = steps.clamp(1, 32);
    let pu = pulses.min(st);
    let rot = rotation % st;
    let mut mask = 0u32;
    for i in 0..st {
        let val = ((i * pu) % st) < pu;
        if val {
            let idx = (i + rot) % st;
            mask |= 1u32 << idx;
        }
    }
    mask
}

#[inline]
fn soft_clip(x: f32) -> f32 {
    // Fast rational approximation to tanh(x)
    let x2 = x * x;
    (x * (27.0 + x2) / (27.0 + 9.0 * x2)).clamp(-1.0, 1.0)
}

/// In-place one-pole high-pass + low-pass bandpass + soft-clip comms radio VoiceFX.
#[no_mangle]
pub extern "C" fn t13_audio_voicefx_radio_block(
    sample_count: u32,
    sample_rate: f32,
    drive: f32,
    band_hz: f32,
) -> u32 {
    let n = (sample_count as usize).min(MAX_AUDIO_SAMPLES);
    let sr = sample_rate.max(1000.0);
    let lp_alpha = (core::f32::consts::TAU * band_hz.clamp(200.0, sr * 0.45) / sr).clamp(0.01, 0.99);
    let hp_alpha = (core::f32::consts::TAU * 300.0 / sr).clamp(0.01, 0.95);
    let drv = drive.max(0.5);

    let mut lp = 0.0f32;
    let mut hp_prev_in = 0.0f32;
    let mut hp_prev_out = 0.0f32;

    unsafe {
        for i in 0..n {
            let x = AUDIO_OUT_BUF[i];
            // High-pass ~300 Hz
            let hp = (1.0 - hp_alpha) * (hp_prev_out + x - hp_prev_in);
            hp_prev_in = x;
            hp_prev_out = hp;
            // Low-pass ~band_hz
            lp += lp_alpha * (hp - lp);
            AUDIO_OUT_BUF[i] = soft_clip(lp * drv);
        }
    }
    n as u32
}
