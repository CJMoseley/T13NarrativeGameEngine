//! Pure-Rust 16-bit mono WAV generator for tones, counted beeps, and named Modes.

use std::f32::consts::PI;
use std::fs;
use std::path::Path;

use super::record::CurriculumRecord;

const SAMPLE_RATE: u32 = 16_000;

fn write_wav(path: &Path, samples: &[i16]) -> Result<(), String> {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let data_bytes = (samples.len() * 2) as u32;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&1u16.to_le_bytes()); // mono
    buf.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    buf.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        buf.extend_from_slice(&s.to_le_bytes());
    }
    fs::write(path, buf).map_err(|e| e.to_string())
}

fn push_tone(out: &mut Vec<i16>, freq_hz: f32, ms: u32, amp: f32) {
    let n = (SAMPLE_RATE * ms / 1000) as usize;
    for i in 0..n {
        let t = i as f32 / SAMPLE_RATE as f32;
        let env = ((i as f32 / 80.0).min(1.0)) * (((n - i) as f32 / 80.0).min(1.0));
        out.push((amp * env * (2.0 * PI * freq_hz * t).sin() * 32767.0) as i16);
    }
}

fn push_silence(out: &mut Vec<i16>, ms: u32) {
    let n = (SAMPLE_RATE * ms / 1000) as usize;
    out.resize(out.len() + n, 0);
}

pub fn generate_audio(out_dir: &Path, per_tier: usize) -> Result<Vec<CurriculumRecord>, String> {
    let dir = out_dir.join("assets").join("audio");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut recs = Vec::new();

    // T1: counted beeps (1..=10 sharing num_<n>) + single tones
    for i in 0..per_tier {
        let mut pcm = Vec::new();
        let (text, gid, fname) = if i < 10 {
            let n = i + 1;
            for _ in 0..n {
                push_tone(&mut pcm, 440.0, 90, 0.45);
                push_silence(&mut pcm, 60);
            }
            (
                format!("{n} counted beeps at 440 Hz. voice_pending: {n} beeps."),
                Some(format!("num_{n}")),
                format!("t1_beeps_{n}.wav"),
            )
        } else {
            let freq = 261.63 + ((i % 8) as f32) * 55.0;
            push_tone(&mut pcm, freq, 200, 0.4);
            (
                format!("Single tone at {freq:.1} Hz. voice_pending: single tone."),
                None,
                format!("t1_tone_{i}.wav"),
            )
        };
        write_wav(&dir.join(&fname), &pcm)?;
        recs.push(CurriculumRecord {
            id: format!("aud_t1_{i}"),
            tier: 1,
            domain: "audio".to_string(),
            modality: "audio_text".to_string(),
            group_id: gid,
            text,
            asset: Some(format!("assets/audio/{fname}")),
            content_tag: "audio/wav/pcm16".to_string(),
            source: "curriculum_v0a3::audio_gen".to_string(),
        });
    }

    // T2: named Modes (never "scales")
    let modes: &[(&str, &[f32])] = &[
        ("Ionian Mode", &[261.63, 293.66, 329.63, 349.23, 392.0]),
        ("Dorian Mode", &[293.66, 329.63, 349.23, 392.0, 440.0]),
        ("Aeolian Mode", &[220.0, 246.94, 261.63, 293.66, 329.63]),
    ];
    for i in 0..per_tier {
        let (mname, freqs) = modes[i % modes.len()];
        let mut pcm = Vec::new();
        for &f in freqs {
            push_tone(&mut pcm, f, 110, 0.4);
            push_silence(&mut pcm, 20);
        }
        let fname = format!("t2_mode_{i}.wav");
        write_wav(&dir.join(&fname), &pcm)?;
        recs.push(CurriculumRecord {
            id: format!("aud_t2_{i}"),
            tier: 2,
            domain: "audio".to_string(),
            modality: "audio_text".to_string(),
            group_id: None,
            text: format!("Ascending phrase in {mname}. voice_pending: {mname}."),
            asset: Some(format!("assets/audio/{fname}")),
            content_tag: "audio/wav/pcm16".to_string(),
            source: "curriculum_v0a3::audio_gen".to_string(),
        });
    }

    Ok(recs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_header_matches_pcm_length() {
        let tmp = std::env::temp_dir().join("v0a3_wav_test.wav");
        let mut s = Vec::new();
        push_tone(&mut s, 440.0, 50, 0.3);
        write_wav(&tmp, &s).unwrap();
        let bytes = fs::read(&tmp).unwrap();
        assert_eq!(&bytes[..4], b"RIFF");
        assert_eq!(&bytes[8..12], b"WAVE");
        assert_eq!(bytes.len(), 44 + s.len() * 2);
        let _ = fs::remove_file(&tmp);
    }
}
