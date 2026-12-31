//! Multi-speaker Windows SAPI5 offline `voice_pending:` WAV filler (training-time only).
//!
//! Scans `<curriculum_dir>/tier_*/{vision,audio,language,spatial,math}.jsonl` for records
//! whose `"text"` field contains `"voice_pending:"`, synthesizes 16 kHz / 16-bit / mono PCM
//! WAV clips using installed Windows SAPI5 voices (`System.Speech`), and writes grounded
//! speech records into `<curriculum_dir>/tier_<k>/voice.jsonl`.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use super::record::CurriculumRecord;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VoicePendingJob {
    pub id: String,
    pub tier: u8,
    pub group_id: Option<String>,
    pub phrase: String,
}

#[derive(Clone, Debug)]
pub struct VoiceFillConfig {
    pub curriculum_dir: PathBuf,
    pub all_voices: bool,
    pub max_items: Option<usize>,
    pub rate: i32,
    pub dry_run: bool,
}

#[derive(Clone, Debug, Default)]
pub struct VoiceFillReport {
    pub voices_detected: Vec<String>,
    pub jobs_found: usize,
    pub wavs_written: usize,
}

fn unescape_json_str(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = String::with_capacity(raw.len());
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && i + 1 < bytes.len() {
            let esc = bytes[i + 1];
            i += 2;
            match esc {
                b'"' => out.push('"'),
                b'\\' => out.push('\\'),
                b'/' => out.push('/'),
                b'b' => out.push('\u{0008}'),
                b'f' => out.push('\u{000C}'),
                b'n' => out.push('\n'),
                b'r' => out.push('\r'),
                b't' => out.push('\t'),
                b'u' if i + 4 <= bytes.len() => {
                    if let Ok(hex) = std::str::from_utf8(&bytes[i..i + 4]) {
                        if let Ok(cp) = u32::from_str_radix(hex, 16) {
                            if let Some(c) = char::from_u32(cp) {
                                out.push(c);
                            }
                        }
                    }
                    i += 4;
                }
                other => out.push(other as char),
            }
        } else if b < 0x80 {
            out.push(b as char);
            i += 1;
        } else {
            let width = if b & 0xE0 == 0xC0 {
                2
            } else if b & 0xF0 == 0xE0 {
                3
            } else if b & 0xF8 == 0xF0 {
                4
            } else {
                1
            };
            let end = (i + width).min(bytes.len());
            if let Ok(s) = std::str::from_utf8(&bytes[i..end]) {
                out.push_str(s);
            }
            i = end;
        }
    }
    out
}

fn find_json_string_field(line: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = line.find(&needle)? + needle.len();
    let bytes = line.as_bytes();
    let mut i = start;
    while i < bytes.len() {
        if bytes[i] == b'\\' {
            i += 2;
            continue;
        }
        if bytes[i] == b'"' {
            return Some(unescape_json_str(&line[start..i]));
        }
        i += 1;
    }
    None
}

fn find_json_u8_field(line: &str, key: &str) -> Option<u8> {
    let needle = format!("\"{key}\":");
    let start = line.find(&needle)? + needle.len();
    let rest = line[start..].trim_start();
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse::<u8>().ok()
}

pub fn extract_voice_pending_jobs(
    curriculum_dir: &Path,
    max_items: Option<usize>,
) -> Result<Vec<VoicePendingJob>, String> {
    let mut jobs = Vec::new();
    let Ok(entries) = fs::read_dir(curriculum_dir) else {
        return Err(format!("cannot read curriculum_dir: {}", curriculum_dir.display()));
    };
    let mut tier_dirs: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_dir()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with("tier_"))
                    .unwrap_or(false)
        })
        .collect();
    tier_dirs.sort();

    let domain_files = ["vision.jsonl", "audio.jsonl", "language.jsonl", "spatial.jsonl", "math.jsonl"];
    for tdir in tier_dirs {
        for fname in domain_files {
            let p = tdir.join(fname);
            let Ok(content) = fs::read_to_string(&p) else {
                continue;
            };
            for line in content.lines() {
                if !line.contains("voice_pending:") {
                    continue;
                }
                let Some(text) = find_json_string_field(line, "text") else {
                    continue;
                };
                let Some(vp_idx) = text.find("voice_pending:") else {
                    continue;
                };
                let phrase = text[vp_idx + "voice_pending:".len()..].trim().to_string();
                if phrase.is_empty() {
                    continue;
                }
                let id = find_json_string_field(line, "id").unwrap_or_else(|| format!("vp_{}", jobs.len()));
                let tier = find_json_u8_field(line, "tier").unwrap_or(1);
                let group_id = find_json_string_field(line, "group_id");
                jobs.push(VoicePendingJob {
                    id,
                    tier,
                    group_id,
                    phrase,
                });
                if let Some(cap) = max_items {
                    if jobs.len() >= cap {
                        return Ok(jobs);
                    }
                }
            }
        }
    }
    Ok(jobs)
}

fn sanitize_tsv(s: &str) -> String {
    s.replace(['\t', '\r', '\n'], " ").trim().to_string()
}

pub fn fill_voice_pending_sapi(cfg: &VoiceFillConfig) -> Result<VoiceFillReport, String> {
    let jobs = extract_voice_pending_jobs(&cfg.curriculum_dir, cfg.max_items)?;
    let mut report = VoiceFillReport {
        voices_detected: Vec::new(),
        jobs_found: jobs.len(),
        wavs_written: 0,
    };
    if jobs.is_empty() || cfg.dry_run {
        return Ok(report);
    }

    #[cfg(not(target_os = "windows"))]
    {
        return Ok(report);
    }

    #[cfg(target_os = "windows")]
    {
        let voice_dir = cfg.curriculum_dir.join("assets").join("voice");
        fs::create_dir_all(&voice_dir).map_err(|e| e.to_string())?;

        // Probe enabled SAPI5 voices first
        let probe_out = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name }",
            ])
            .output()
            .map_err(|e| format!("failed to launch powershell.exe: {e}"))?;
        if !probe_out.status.success() {
            return Err(format!(
                "SAPI voice probe failed: {}",
                String::from_utf8_lossy(&probe_out.stderr)
            ));
        }
        let voices: Vec<String> = String::from_utf8_lossy(&probe_out.stdout)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();
        if voices.is_empty() {
            return Err("no enabled Windows SAPI5 voices found".to_string());
        }
        report.voices_detected = voices.clone();

        let rate = cfg.rate.clamp(-5, 5);
        let tsv_path = voice_dir.join("_sapi_jobs.tsv");
        let mut tsv = String::new();
        let mut planned: Vec<(VoicePendingJob, usize, String, String)> = Vec::new();
        for (jidx, job) in jobs.iter().enumerate() {
            if cfg.all_voices {
                for (vi, vname) in voices.iter().enumerate() {
                    let fname = format!("{}_v{}.wav", job.id, vi);
                    let abs = voice_dir.join(&fname);
                    tsv.push_str(&format!(
                        "{}\t{}\t{}\t{}\n",
                        abs.display(),
                        vi,
                        rate,
                        sanitize_tsv(&job.phrase)
                    ));
                    planned.push((job.clone(), vi, vname.clone(), fname));
                }
            } else {
                let vi = jidx % voices.len();
                let vname = voices[vi].clone();
                let fname = format!("{}_v{}.wav", job.id, vi);
                let abs = voice_dir.join(&fname);
                tsv.push_str(&format!(
                    "{}\t{}\t{}\t{}\n",
                    abs.display(),
                    vi,
                    rate,
                    sanitize_tsv(&job.phrase)
                ));
                planned.push((job.clone(), vi, vname, fname));
            }
        }
        fs::write(&tsv_path, &tsv).map_err(|e| e.to_string())?;

        let tsv_esc = tsv_path.display().to_string().replace('\'', "''");
        let ps_script = format!(
            "Add-Type -AssemblyName System.Speech; \
             $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer; \
             $voices = @($synth.GetInstalledVoices() | Where-Object {{ $_.Enabled }} | ForEach-Object {{ $_.VoiceInfo.Name }}); \
             $fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); \
             foreach ($line in [System.IO.File]::ReadAllLines('{tsv_esc}', [System.Text.Encoding]::UTF8)) {{ \
               if ([string]::IsNullOrWhiteSpace($line)) {{ continue }}; \
               $parts = $line -split \"`t\", 4; \
               if ($parts.Length -lt 4) {{ continue }}; \
               $wav = $parts[0]; $vi = [int]$parts[1]; $rt = [int]$parts[2]; $txt = $parts[3]; \
               if ($vi -ge 0 -and $vi -lt $voices.Count) {{ $synth.SelectVoice($voices[$vi]) }}; \
               $synth.Rate = $rt; \
               $synth.SetOutputToWaveFile($wav, $fmt); \
               $synth.Speak($txt); \
               $synth.SetOutputToNull(); \
               Write-Output \"OK:$wav\" \
             }}; \
             $synth.Dispose()"
        );

        let run_out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .output()
            .map_err(|e| format!("failed to run SAPI batch: {e}"))?;
        let _ = fs::remove_file(&tsv_path);

        if !run_out.status.success() {
            return Err(format!(
                "SAPI batch failed: {}",
                String::from_utf8_lossy(&run_out.stderr)
            ));
        }

        let mut by_tier: BTreeMap<u8, Vec<CurriculumRecord>> = BTreeMap::new();
        for (job, vi, vname, fname) in planned {
            let abs = voice_dir.join(&fname);
            if abs.exists() {
                report.wavs_written += 1;
                by_tier.entry(job.tier).or_default().push(CurriculumRecord {
                    id: format!("voice_{}_v{vi}", job.id),
                    tier: job.tier,
                    domain: "audio".to_string(),
                    modality: "speech_wav".to_string(),
                    group_id: job.group_id,
                    text: job.phrase,
                    asset: Some(format!("assets/voice/{fname}")),
                    content_tag: "audio/wav/sapi_pcm16".to_string(),
                    source: format!("curriculum_v0a3::voice_filler::{vname}"),
                });
            }
        }
        for (tier, recs) in by_tier {
            let tdir = cfg.curriculum_dir.join(format!("tier_{tier}"));
            fs::create_dir_all(&tdir).map_err(|e| e.to_string())?;
            let mut body = String::new();
            for r in recs {
                body.push_str(&r.to_json_line());
                body.push('\n');
            }
            fs::write(tdir.join("voice.jsonl"), body).map_err(|e| e.to_string())?;
        }
        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_voice_pending_and_unescapes() {
        let dir = std::env::temp_dir().join("v0a3_voice_filler_test");
        let t1 = dir.join("tier_1");
        fs::create_dir_all(&t1).unwrap();
        let vis = r#"{"id":"vis_t1_0","tier":1,"domain":"vision","modality":"image_text","group_id":"num_3","text":"Here are \"3\" balls. voice_pending: Three balls.","asset":"assets/images/t1_count_3.png","content_tag":"image/png/rgb8","source":"test"}
{"id":"vis_t1_1","tier":1,"domain":"vision","modality":"image_text","group_id":null,"text":"No speech slot here.","asset":null,"content_tag":"image/png/rgb8","source":"test"}
"#;
        let aud = r#"{"id":"aud_t1_0","tier":1,"domain":"audio","modality":"audio_text","group_id":"num_1","text":"1 beep. voice_pending: One beep.","asset":"assets/audio/t1_beeps_1.wav","content_tag":"audio/wav/pcm16","source":"test"}
"#;
        fs::write(t1.join("vision.jsonl"), vis).unwrap();
        fs::write(t1.join("audio.jsonl"), aud).unwrap();

        let jobs = extract_voice_pending_jobs(&dir, None).unwrap();
        assert_eq!(jobs.len(), 2);
        assert_eq!(jobs[0].id, "vis_t1_0");
        assert_eq!(jobs[0].group_id.as_deref(), Some("num_3"));
        assert_eq!(jobs[0].phrase, "Three balls.");
        assert_eq!(jobs[1].id, "aud_t1_0");
        assert_eq!(jobs[1].group_id.as_deref(), Some("num_1"));
        assert_eq!(jobs[1].phrase, "One beep.");

        let rep = fill_voice_pending_sapi(&VoiceFillConfig {
            curriculum_dir: dir.clone(),
            all_voices: true,
            max_items: None,
            rate: 0,
            dry_run: true,
        })
        .unwrap();
        assert_eq!(rep.jobs_found, 2);
        assert_eq!(rep.wavs_written, 0);
        let _ = fs::remove_dir_all(&dir);
    }
}
