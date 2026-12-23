//! T13 NGE Author 2.0 Unified Rust Sound, Fourier Sampler, Full-3D Head-Tracked
//! Binaural Spatializer, Multi-Bus Mixer & Acoustic Ecology Engine (Wave 18).
//! Zero external crates.io dependencies.

// ---------------------------------------------------------------------------
// 18.1: Fourier / .asd Additive Sampler & Wavetable Synthesizer
// ---------------------------------------------------------------------------
const MAX_PARTIALS: usize = 64;
const MAX_TABLE_LEN: usize = 2048;
const MAX_BLOCK: usize = 1024;

// Stride 3: [harmonic_ratio, amplitude, phase_rad]
static mut FOURIER_PARTIALS: [f32; MAX_PARTIALS * 3] = [0.0; MAX_PARTIALS * 3];
static mut FOURIER_TABLE: [f32; MAX_TABLE_LEN] = [0.0; MAX_TABLE_LEN];
static mut MONO_IN_BUF: [f32; MAX_BLOCK] = [0.0; MAX_BLOCK];

#[no_mangle]
pub extern "C" fn t13_audio_partials_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(FOURIER_PARTIALS) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_audio_table_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(FOURIER_TABLE) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_audio_mono_in_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(MONO_IN_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_audio_fourier_bake(partial_count: u32, table_len: u32) -> f32 {
    let pc = (partial_count as usize).min(MAX_PARTIALS);
    let len = (table_len as usize).clamp(16, MAX_TABLE_LEN);
    let mut peak = 0.0f32;

    unsafe {
        for i in 0..len {
            let t = i as f32 / len as f32;
            let mut sum = 0.0f32;
            for p in 0..pc {
                let b = p * 3;
                let ratio = FOURIER_PARTIALS[b];
                let amp = FOURIER_PARTIALS[b + 1];
                let phase = FOURIER_PARTIALS[b + 2];
                sum += (core::f32::consts::TAU * ratio * t + phase).sin() * amp;
            }
            FOURIER_TABLE[i] = sum;
            let a = sum.abs();
            if a > peak {
                peak = a;
            }
        }
        if peak > 1e-6 {
            let inv = 1.0 / peak;
            for i in 0..len {
                FOURIER_TABLE[i] *= inv;
            }
        }
    }
    peak
}

/// Real DFT spectral analyzer (Rust-native `.asd` extractor).
/// Writes `[bin, magnitude, phase]` into `FOURIER_PARTIALS` for bins `1..=max_partials`.
#[no_mangle]
pub extern "C" fn t13_audio_fourier_analyze_dft(sample_count: u32, max_partials: u32) -> u32 {
    let n = (sample_count as usize).clamp(4, MAX_BLOCK);
    let mp = (max_partials as usize).min(MAX_PARTIALS).min(n / 2);
    let scale = 2.0 / n as f32;

    unsafe {
        for k in 1..=mp {
            let mut re = 0.0f32;
            let mut im = 0.0f32;
            let w_base = core::f32::consts::TAU * k as f32 / n as f32;
            for i in 0..n {
                let ang = w_base * i as f32;
                let s = MONO_IN_BUF[i];
                re += s * ang.cos();
                im -= s * ang.sin();
            }
            let mag = (re * re + im * im).sqrt() * scale;
            let phase = im.atan2(re);
            let b = (k - 1) * 3;
            FOURIER_PARTIALS[b] = k as f32;
            FOURIER_PARTIALS[b + 1] = mag;
            FOURIER_PARTIALS[b + 2] = phase;
        }
    }
    mp as u32
}

/// Linearly interpolated wavetable playback into `MONO_IN_BUF`.
#[no_mangle]
pub extern "C" fn t13_audio_fourier_sample_block(
    sample_count: u32,
    sample_rate: f32,
    freq_hz: f32,
    table_len: u32,
    phase_in: f32,
    gain: f32,
) -> f32 {
    let n = (sample_count as usize).min(MAX_BLOCK);
    let sr = sample_rate.max(1000.0);
    let len = (table_len as usize).clamp(2, MAX_TABLE_LEN);
    let len_f = len as f32;
    let inc = freq_hz.max(1.0) * len_f / sr;
    let mut ph = phase_in.rem_euclid(len_f);
    let g = gain.clamp(0.0, 2.0);

    unsafe {
        for i in 0..n {
            let i0 = ph as usize % len;
            let i1 = (i0 + 1) % len;
            let frac = ph - (ph as usize as f32);
            MONO_IN_BUF[i] = (FOURIER_TABLE[i0] * (1.0 - frac) + FOURIER_TABLE[i1] * frac) * g;
            ph += inc;
            if ph >= len_f {
                ph -= (ph / len_f).floor() * len_f;
            }
        }
    }
    ph
}

// ---------------------------------------------------------------------------
// 18.2: Full-3D Head-Tracked Dual-Ear Binaural Spatializer
// ---------------------------------------------------------------------------
const DELAY_LEN: usize = 256;
static mut DELAY_L: [f32; DELAY_LEN] = [0.0; DELAY_LEN];
static mut DELAY_R: [f32; DELAY_LEN] = [0.0; DELAY_LEN];
static mut DELAY_CURSOR: usize = 0;

static mut HEAD_POS: [f32; 3] = [0.0, 1.7, 0.0];
static mut HEAD_FWD: [f32; 3] = [0.0, 0.0, -1.0];
static mut HEAD_UP: [f32; 3] = [0.0, 1.0, 0.0];
static mut HEAD_RIGHT: [f32; 3] = [1.0, 0.0, 0.0];
static mut HEAD_VEL: [f32; 3] = [0.0, 0.0, 0.0];
static mut EARS_POS: [f32; 6] = [-0.09, 1.7, 0.0, 0.09, 1.7, 0.0]; // [lx, ly, lz, rx, ry, rz]

static mut STEREO_OUT_BUF: [f32; MAX_BLOCK * 2] = [0.0; MAX_BLOCK * 2];
// [gain_L, gain_R, itd_ms, elevation, doppler_ratio, pinna_freq_hz, ear_L_x, ear_R_x]
static mut SPATIAL_TELEMETRY: [f32; 8] = [0.0; 8];

#[no_mangle]
pub extern "C" fn t13_audio_stereo_out_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(STEREO_OUT_BUF) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_audio_spatial_telemetry_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(SPATIAL_TELEMETRY) as *mut f32
}

#[no_mangle]
pub extern "C" fn t13_audio_ears_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(EARS_POS) as *mut f32
}

fn norm3(x: f32, y: f32, z: f32) -> (f32, f32, f32) {
    let l = (x * x + y * y + z * z).sqrt().max(1e-6);
    (x / l, y / l, z / l)
}

#[no_mangle]
pub extern "C" fn t13_audio_set_listener_head(
    hx: f32, hy: f32, hz: f32,
    fx: f32, fy: f32, fz: f32,
    ux: f32, uy: f32, uz: f32,
    ear_spacing: f32,
    vx: f32, vy: f32, vz: f32,
) {
    let (nfx, nfy, nfz) = norm3(fx, fy, fz);
    // right = normalize(fwd x up)
    let rrx = nfy * uz - nfz * uy;
    let rry = nfz * ux - nfx * uz;
    let rrz = nfx * uy - nfy * ux;
    let (rx, ry, rz) = norm3(rrx, rry, rrz);
    // ortho up = right x fwd
    let nux = ry * nfz - rz * nfy;
    let nuy = rz * nfx - rx * nfz;
    let nuz = rx * nfy - ry * nfx;
    let half_ear = (ear_spacing.max(0.05)) * 0.5;

    unsafe {
        HEAD_POS = [hx, hy, hz];
        HEAD_FWD = [nfx, nfy, nfz];
        HEAD_UP = [nux, nuy, nuz];
        HEAD_RIGHT = [rx, ry, rz];
        HEAD_VEL = [vx, vy, vz];
        EARS_POS[0] = hx - rx * half_ear;
        EARS_POS[1] = hy - ry * half_ear;
        EARS_POS[2] = hz - rz * half_ear;
        EARS_POS[3] = hx + rx * half_ear;
        EARS_POS[4] = hy + ry * half_ear;
        EARS_POS[5] = hz + rz * half_ear;
    }
}

#[no_mangle]
pub extern "C" fn t13_audio_spatialize_stereo_block(
    sample_count: u32,
    sample_rate: f32,
    sx: f32, sy: f32, sz: f32,
    svx: f32, svy: f32, svz: f32,
    speed_of_sound: f32,
) -> f32 {
    let n = (sample_count as usize).min(MAX_BLOCK);
    let sr = sample_rate.max(8000.0);
    let c = speed_of_sound.max(50.0);

    unsafe {
        let dlx = sx - EARS_POS[0];
        let dly = sy - EARS_POS[1];
        let dlz = sz - EARS_POS[2];
        let dist_l = (dlx * dlx + dly * dly + dlz * dlz).sqrt().max(0.05);

        let drx = sx - EARS_POS[3];
        let dry = sy - EARS_POS[4];
        let drz = sz - EARS_POS[5];
        let dist_r = (drx * drx + dry * dry + drz * drz).sqrt().max(0.05);

        let dhx = sx - HEAD_POS[0];
        let dhy = sy - HEAD_POS[1];
        let dhz = sz - HEAD_POS[2];
        let (dx, dy, dz) = norm3(dhx, dhy, dhz);

        // Azimuth, vertical elevation & front/back cues relative to head frame
        let pan = (dx * HEAD_RIGHT[0] + dy * HEAD_RIGHT[1] + dz * HEAD_RIGHT[2]).clamp(-1.0, 1.0);
        let elev = (dx * HEAD_UP[0] + dy * HEAD_UP[1] + dz * HEAD_UP[2]).clamp(-1.0, 1.0);
        let front = (dx * HEAD_FWD[0] + dy * HEAD_FWD[1] + dz * HEAD_FWD[2]).clamp(-1.0, 1.0);

        let att_l = (1.0 / (1.0 + dist_l * 0.25)).min(1.0);
        let att_r = (1.0 / (1.0 + dist_r * 0.25)).min(1.0);
        let gain_l = att_l * (0.72 - 0.28 * pan).clamp(0.1, 1.0);
        let gain_r = att_r * (0.72 + 0.28 * pan).clamp(0.1, 1.0);

        // Sub-millisecond ITD from exact ear path difference (dist_l - dist_r) / c
        let itd_sec = (dist_l - dist_r) / c;
        let itd_samples = (itd_sec.abs() * sr).min((DELAY_LEN - 2) as f32);
        let delay_l_s = if itd_sec > 0.0 { itd_samples } else { 0.0 };
        let delay_r_s = if itd_sec < 0.0 { itd_samples } else { 0.0 };

        // Vertical pinna spectral cue: brightens above head, warms below head + rear shadow
        let rear_cut = if front < 0.0 { 1.0 + front * 0.35 } else { 1.0 };
        let pinna_freq = (3200.0 + elev * 2400.0).clamp(600.0, 7500.0) * rear_cut;
        let lp_alpha = (core::f32::consts::TAU * pinna_freq / sr).clamp(0.05, 0.99);

        // Doppler shift along line-of-sight
        let v_rel = (svx - HEAD_VEL[0]) * dx + (svy - HEAD_VEL[1]) * dy + (svz - HEAD_VEL[2]) * dz;
        let doppler = (c / (c + v_rel).max(c * 0.2)).clamp(0.5, 2.0);

        let mut lp_l = 0.0f32;
        let mut lp_r = 0.0f32;
        for i in 0..n {
            let s = MONO_IN_BUF[i];
            DELAY_L[DELAY_CURSOR] = s;
            DELAY_R[DELAY_CURSOR] = s;

            let idx_l = (DELAY_CURSOR + DELAY_LEN - (delay_l_s as usize)) % DELAY_LEN;
            let idx_r = (DELAY_CURSOR + DELAY_LEN - (delay_r_s as usize)) % DELAY_LEN;
            let raw_l = DELAY_L[idx_l] * gain_l;
            let raw_r = DELAY_R[idx_r] * gain_r;

            lp_l += lp_alpha * (raw_l - lp_l);
            lp_r += lp_alpha * (raw_r - lp_r);

            STEREO_OUT_BUF[i * 2] = lp_l;
            STEREO_OUT_BUF[i * 2 + 1] = lp_r;
            DELAY_CURSOR = (DELAY_CURSOR + 1) % DELAY_LEN;
        }

        SPATIAL_TELEMETRY[0] = gain_l;
        SPATIAL_TELEMETRY[1] = gain_r;
        SPATIAL_TELEMETRY[2] = itd_sec * 1000.0;
        SPATIAL_TELEMETRY[3] = elev;
        SPATIAL_TELEMETRY[4] = doppler;
        SPATIAL_TELEMETRY[5] = pinna_freq;
        SPATIAL_TELEMETRY[6] = EARS_POS[0];
        SPATIAL_TELEMETRY[7] = EARS_POS[3];
        doppler
    }
}

// ---------------------------------------------------------------------------
// 18.3: Multi-Bus Stereo Mixer (Music/SFX/Ambience/Voice) + Ducking & Reverb
// ---------------------------------------------------------------------------
static mut BUS_BUFS: [f32; 4 * MAX_BLOCK * 2] = [0.0; 4 * MAX_BLOCK * 2];
// [master, music, sfx, ambience, voice, duck_strength]
static mut BUS_GAINS: [f32; 6] = [1.0, 0.8, 1.0, 0.7, 1.0, 0.65];
const REVERB_LEN: usize = 4096;
static mut REVERB_BUF: [f32; REVERB_LEN] = [0.0; REVERB_LEN];
static mut REVERB_CURSOR: usize = 0;

#[no_mangle]
pub extern "C" fn t13_audio_bus_buf_ptr(bus_id: u32) -> *mut f32 {
    let b = (bus_id as usize).min(3);
    unsafe { core::ptr::addr_of_mut!(BUS_BUFS[b * MAX_BLOCK * 2]) as *mut f32 }
}

#[no_mangle]
pub extern "C" fn t13_audio_bus_gains_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BUS_GAINS) as *mut f32
}

#[inline]
fn soft_clip(x: f32) -> f32 {
    let x2 = x * x;
    (x * (27.0 + x2) / (27.0 + 9.0 * x2)).clamp(-1.0, 1.0)
}

#[no_mangle]
pub extern "C" fn t13_audio_mix_buses_stereo(
    sample_count: u32,
    _sample_rate: f32,
    reverb_wet: f32,
    _eq_tilt: f32,
) -> f32 {
    let n = (sample_count as usize).min(MAX_BLOCK);
    let wet = reverb_wet.clamp(0.0, 1.0);
    let mut peak = 0.0f32;

    unsafe {
        // Compute Voice bus RMS for sidechain ducking of Music & Ambience
        let voice_off = 3 * MAX_BLOCK * 2;
        let mut v_sq = 0.0f32;
        for i in 0..(n * 2) {
            let s = BUS_BUFS[voice_off + i];
            v_sq += s * s;
        }
        let v_rms = if n > 0 { (v_sq / (n * 2) as f32).sqrt() } else { 0.0 };
        let duck = (1.0 - (v_rms * 4.0 * BUS_GAINS[5])).clamp(0.15, 1.0);

        let g_master = BUS_GAINS[0];
        let g_music = BUS_GAINS[1] * duck;
        let g_sfx = BUS_GAINS[2];
        let g_amb = BUS_GAINS[3] * duck;
        let g_voice = BUS_GAINS[4];

        let m_off = 0;
        let s_off = MAX_BLOCK * 2;
        let a_off = 2 * MAX_BLOCK * 2;

        for i in 0..n {
            let li = i * 2;
            let ri = li + 1;
            let mut l = BUS_BUFS[m_off + li] * g_music
                + BUS_BUFS[s_off + li] * g_sfx
                + BUS_BUFS[a_off + li] * g_amb
                + BUS_BUFS[voice_off + li] * g_voice;
            let mut r = BUS_BUFS[m_off + ri] * g_music
                + BUS_BUFS[s_off + ri] * g_sfx
                + BUS_BUFS[a_off + ri] * g_amb
                + BUS_BUFS[voice_off + ri] * g_voice;

            let rev_tap = REVERB_BUF[REVERB_CURSOR];
            REVERB_BUF[REVERB_CURSOR] = (l + r) * 0.5 + rev_tap * 0.42;
            REVERB_CURSOR = (REVERB_CURSOR + 1) % REVERB_LEN;

            l = soft_clip((l * (1.0 - wet) + rev_tap * wet) * g_master);
            r = soft_clip((r * (1.0 - wet) + rev_tap * wet) * g_master);
            STEREO_OUT_BUF[li] = l;
            STEREO_OUT_BUF[ri] = r;
            peak = peak.max(l.abs()).max(r.abs());
        }
    }
    peak
}

// ---------------------------------------------------------------------------
// 18.4: Acoustic Noise-Propagation Map, Adaptive Mode Composer & VoiceFX
// ---------------------------------------------------------------------------
const MAX_NOISE_EVENTS: usize = 64;
// Stride 6: [x, y, z, loudness_db, source_id, faction_id]
static mut NOISE_EVENTS: [f32; MAX_NOISE_EVENTS * 6] = [0.0; MAX_NOISE_EVENTS * 6];
static mut NOISE_COUNT: usize = 0;

#[no_mangle]
pub extern "C" fn t13_audio_noise_clear() {
    unsafe {
        NOISE_COUNT = 0;
    }
}

#[no_mangle]
pub extern "C" fn t13_audio_noise_emit(
    x: f32, y: f32, z: f32,
    loudness_db: f32,
    source_id: u32,
    faction_id: u32,
) -> u32 {
    unsafe {
        if NOISE_COUNT >= MAX_NOISE_EVENTS {
            return 0;
        }
        let b = NOISE_COUNT * 6;
        NOISE_EVENTS[b] = x;
        NOISE_EVENTS[b + 1] = y;
        NOISE_EVENTS[b + 2] = z;
        NOISE_EVENTS[b + 3] = loudness_db;
        NOISE_EVENTS[b + 4] = source_id as f32;
        NOISE_EVENTS[b + 5] = faction_id as f32;
        NOISE_COUNT += 1;
        NOISE_COUNT as u32
    }
}

#[no_mangle]
pub extern "C" fn t13_audio_noise_query_loudest(
    lx: f32, ly: f32, lz: f32,
    min_audible_db: f32,
    ignore_faction: i32,
) -> i32 {
    let mut best_db = min_audible_db;
    let mut best_src: i32 = -1;
    unsafe {
        for i in 0..NOISE_COUNT {
            let b = i * 6;
            let fac = NOISE_EVENTS[b + 5] as i32;
            if ignore_faction >= 0 && fac == ignore_faction {
                continue;
            }
            let dx = NOISE_EVENTS[b] - lx;
            let dy = NOISE_EVENTS[b + 1] - ly;
            let dz = NOISE_EVENTS[b + 2] - lz;
            let d = (dx * dx + dy * dy + dz * dz).sqrt().max(1.0);
            let perceived_db = NOISE_EVENTS[b + 3] - 20.0 * d.log10();
            if perceived_db >= best_db {
                best_db = perceived_db;
                best_src = NOISE_EVENTS[b + 4] as i32;
                SPATIAL_TELEMETRY[0] = perceived_db;
                SPATIAL_TELEMETRY[1] = NOISE_EVENTS[b];
                SPATIAL_TELEMETRY[2] = NOISE_EVENTS[b + 1];
                SPATIAL_TELEMETRY[3] = NOISE_EVENTS[b + 2];
            }
        }
    }
    best_src
}

#[no_mangle]
pub extern "C" fn t13_audio_adaptive_mode_step(
    sample_count: u32,
    sample_rate: f32,
    root_hz: f32,
    tension: f32,
    instability: f32,
    phase_in: f32,
) -> f32 {
    let n = (sample_count as usize).min(MAX_BLOCK);
    let sr = sample_rate.max(1000.0);
    let ten = tension.clamp(0.0, 1.0);
    let inst = instability.clamp(0.0, 1.0);
    // Just-intonation interval ratio shifts from 3/2 (fifth) -> 7/5 (tritone) under instability
    let fifth_ratio = 1.5 - inst * 0.1;
    let inc = root_hz.max(20.0) / sr;
    let mut ph = phase_in.rem_euclid(1.0);

    unsafe {
        for i in 0..n {
            let root = (ph * core::f32::consts::TAU).sin() * 0.45;
            let voice2 = (ph * fifth_ratio * core::f32::consts::TAU).sin() * (0.2 + 0.25 * ten);
            let voice3 = (ph * 2.0 * core::f32::consts::TAU).sin() * (0.1 + 0.15 * inst);
            MONO_IN_BUF[i] = soft_clip(root + voice2 + voice3);
            ph += inc;
            if ph >= 1.0 {
                ph -= ph.floor();
            }
        }
    }
    ph
}

#[no_mangle]
pub extern "C" fn t13_audio_voicefx_formant_block(
    sample_count: u32,
    sample_rate: f32,
    drive: f32,
    band_hz: f32,
) -> f32 {
    let n = (sample_count as usize).min(MAX_BLOCK);
    let sr = sample_rate.max(1000.0);
    let lp_a = (core::f32::consts::TAU * band_hz.clamp(250.0, sr * 0.45) / sr).clamp(0.01, 0.99);
    let mut lp = 0.0f32;
    let mut sq = 0.0f32;
    unsafe {
        for i in 0..n {
            let x = soft_clip(MONO_IN_BUF[i] * drive.max(0.5));
            lp += lp_a * (x - lp);
            MONO_IN_BUF[i] = lp;
            sq += lp * lp;
        }
    }
    if n > 0 { (sq / n as f32).sqrt() } else { 0.0 }
}
