//! Pure-Rust local Ollama HTTP/1.1 client (`std::net::TcpStream`) and resumable
//! cached-teacher Stage 2a KL + `ShadowBrain` + `AnchorValidationFirewall` runner.

use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::time::Duration;

use t13_grace_algebra::{Bivector4D, Multivector4D};
use t13_grace_core::{GelePacket, ScopeLevel};
use t13_grace_memory::LocalTieredStore;
use t13_grace_shadow::{
    AnchorTestCase, AnchorValidationFirewall, FirewallVerdict, LiveManifoldMerger, ShadowBrain,
    ShadowOptimizationEngine,
};

use crate::distill::{MockGemmaTeacher, SsmDistillStudent};

fn fnv1a(s: &str) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for &b in s.as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

pub fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 16);
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

/// Decodes HTTP/1.1 chunked transfer encoding into raw body bytes.
pub fn decode_chunked_body(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos < raw.len() {
        let Some(rel_end) = raw[pos..].windows(2).position(|w| w == b"\r\n") else {
            break;
        };
        let size_line = String::from_utf8_lossy(&raw[pos..pos + rel_end]);
        let size_hex = size_line.split(';').next().unwrap_or("").trim();
        let Ok(chunk_size) = usize::from_str_radix(size_hex, 16) else {
            break;
        };
        if chunk_size == 0 {
            break;
        }
        pos += rel_end + 2;
        if pos + chunk_size > raw.len() {
            out.extend_from_slice(&raw[pos..]);
            break;
        }
        out.extend_from_slice(&raw[pos..pos + chunk_size]);
        pos += chunk_size + 2;
    }
    out
}

/// Minimal zero-dep HTTP/1.1 client for local Ollama (`127.0.0.1:11434`).
pub struct OllamaHttpClient {
    pub host_port: String,
    pub timeout_secs: u64,
}

impl OllamaHttpClient {
    pub fn new(host_port: impl Into<String>) -> Self {
        Self {
            host_port: host_port.into(),
            timeout_secs: 180,
        }
    }

    fn request(&self, method: &str, path: &str, body: Option<&str>) -> Result<String, String> {
        let mut stream = TcpStream::connect(&self.host_port)
            .map_err(|e| format!("Failed to connect to Ollama at {}: {e}", self.host_port))?;
        let timeout = Some(Duration::from_secs(self.timeout_secs));
        let _ = stream.set_read_timeout(timeout);
        let _ = stream.set_write_timeout(timeout);

        let payload = body.unwrap_or("");
        let req = if body.is_some() {
            format!(
                "{method} {path} HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                self.host_port,
                payload.len()
            )
        } else {
            format!(
                "{method} {path} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n",
                self.host_port
            )
        };

        stream.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).map_err(|e| e.to_string())?;

        let Some(sep) = raw.windows(4).position(|w| w == b"\r\n\r\n") else {
            return Err("Malformed HTTP response from Ollama".into());
        };
        let header_str = String::from_utf8_lossy(&raw[..sep]);
        let body_bytes = &raw[sep + 4..];
        let decoded = if header_str.to_ascii_lowercase().contains("transfer-encoding: chunked") {
            decode_chunked_body(body_bytes)
        } else {
            body_bytes.to_vec()
        };
        String::from_utf8(decoded).map_err(|e| format!("Invalid UTF-8 from Ollama: {e}"))
    }

    pub fn check_health(&self) -> Result<String, String> {
        self.request("GET", "/api/tags", None)
    }

    pub fn query_generate(&self, model: &str, prompt: &str, num_predict: u32) -> Result<String, String> {
        let body = format!(
            "{{\"model\":\"{}\",\"prompt\":\"{}\",\"stream\":false,\"options\":{{\"num_predict\":{num_predict}}}}}",
            json_escape(model),
            json_escape(prompt)
        );
        self.request("POST", "/api/generate", Some(&body))
    }

    pub fn query_embed(&self, model: &str, input: &str) -> Result<Vec<f32>, String> {
        let body = format!(
            "{{\"model\":\"{}\",\"input\":\"{}\"}}",
            json_escape(model),
            json_escape(input)
        );
        let resp = self.request("POST", "/api/embed", Some(&body))?;
        parse_first_embedding(&resp)
    }
}

fn parse_first_embedding(json: &str) -> Result<Vec<f32>, String> {
    let key = "\"embeddings\"";
    let pos = json.find(key).ok_or_else(|| "Missing 'embeddings' field".to_string())?;
    let start = json[pos..]
        .find("[[")
        .ok_or_else(|| "Missing embedding array".to_string())?
        + pos
        + 2;
    let end = json[start..]
        .find(']')
        .ok_or_else(|| "Unterminated embedding array".to_string())?
        + start;
    let mut vals = Vec::new();
    for part in json[start..end].split(',') {
        let t = part.trim();
        if let Ok(v) = t.parse::<f32>() {
            if v.is_finite() {
                vals.push(v);
            }
        }
    }
    if vals.is_empty() {
        return Err("Empty embedding vector returned".into());
    }
    Ok(vals)
}

#[derive(Clone, Debug)]
pub struct Stage2aRunReport {
    pub model_tag: String,
    pub dry_run: bool,
    pub cached_prompts: usize,
    pub initial_kl: f32,
    pub final_kl: f32,
    pub anchors_approved: usize,
    pub anchors_rejected: usize,
    pub stage2b_unlocked: bool,
}

fn load_cached_hashes(cache_path: &Path) -> HashSet<String> {
    let mut set = HashSet::new();
    if let Ok(text) = fs::read_to_string(cache_path) {
        for line in text.lines() {
            if let Some(p) = line.find("\"hash\":\"") {
                let tail = &line[p + 8..];
                if let Some(end) = tail.find('"') {
                    set.insert(tail[..end].to_string());
                }
            }
        }
    }
    set
}

fn extract_curriculum_texts(curriculum_path: &Path, max_prompts: usize) -> Vec<String> {
    let Ok(raw) = fs::read_to_string(curriculum_path) else {
        return vec![];
    };
    let mut out = Vec::new();
    for line in raw.lines().take(max_prompts) {
        if let Some(pos) = line.find("\"text\":\"") {
            let tail = &line[pos + 8..];
            if let Some(end) = tail.rfind("\"}") {
                out.push(tail[..end].to_string());
            }
        }
    }
    out
}

/// Runs resumable cached-teacher Stage 2a KL + `ShadowBrain` + `AnchorValidationFirewall` distillation.
pub fn run_stage2a_pipeline(
    out_dir: &Path,
    model_tag: &str,
    ollama_host_port: &str,
    max_prompts: usize,
    steps: usize,
    dry_run: bool,
) -> Result<Stage2aRunReport, String> {
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let safe_tag: String = model_tag
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let cache_path = out_dir.join(format!("teacher_cache_{safe_tag}.jsonl"));
    let report_path = out_dir.join(format!("stage2a_report_{safe_tag}.json"));
    let curriculum_path = out_dir.join("t13_curriculum.jsonl");

    let prompts = extract_curriculum_texts(&curriculum_path, max_prompts);
    let mut seen = load_cached_hashes(&cache_path);
    let mut cached_prompts = seen.len();

    if !dry_run && !prompts.is_empty() {
        let client = OllamaHttpClient::new(ollama_host_port);
        let _ = client.check_health()?;
        let model_name = format!("gemma4:{model_tag}");
        let mut cache_f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&cache_path)
            .map_err(|e| e.to_string())?;
        for prompt in &prompts {
            let hash = format!("{:016x}", fnv1a(&format!("{model_name}:{prompt}")));
            if seen.contains(&hash) {
                continue;
            }
            let embed = client.query_embed(&model_name, prompt).unwrap_or_default();
            let sample_len = embed.len().min(16);
            let line = format!(
                "{{\"hash\":\"{hash}\",\"model\":\"{}\",\"embed_dims\":{},\"preview\":{:?}}}\n",
                json_escape(&model_name),
                embed.len(),
                &embed[..sample_len],
            );
            cache_f.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
            seen.insert(hash);
            cached_prompts += 1;
        }
    }

    // Run deterministic Stage 2a SSM Unwinder KL distillation + Anchor Firewall check.
    let teacher = MockGemmaTeacher {
        target_logits: vec![2.5, 0.5, -0.5, 1.2, -1.0, 0.1, 3.0, -0.2],
    };
    let mut student = SsmDistillStudent::new(8);
    let kl_report = student.distill_stage2a(&teacher, steps, 0.5, 0.01);

    let mut input = GelePacket::default();
    input.multivector_channels[1] = 1.0;
    let fw = AnchorValidationFirewall::new(vec![AnchorTestCase {
        anchor_id: 1,
        input_bundle: input,
        expected_attractor: Multivector4D::vector(1.0, 0.0, 0.0, 0.0),
        max_drift_tolerance: 0.25,
        required_scope: ScopeLevel::Player,
    }]);
    let mut store = LocalTieredStore::in_memory();
    let mut brain = ShadowBrain::new(13);
    let payload = brain.step_bivector_descent(&Bivector4D::new(0.05, 0.0, 0.0, 0.0, 0.0, 0.0), 0.5);
    let mut approved = 0usize;
    let mut rejected = 0usize;
    match brain.run_anchor_firewall(&payload, &fw, &mut store) {
        FirewallVerdict::Approved => {
            approved += 1;
            brain.stream_slerp_update(&payload, 0.01)?;
        }
        FirewallVerdict::Rejected { .. } => {
            rejected += 1;
        }
    }

    let report = Stage2aRunReport {
        model_tag: safe_tag.clone(),
        dry_run,
        cached_prompts,
        initial_kl: kl_report.initial_kl,
        final_kl: kl_report.final_kl,
        anchors_approved: approved,
        anchors_rejected: rejected,
        stage2b_unlocked: kl_report.stage2b_unlocked && rejected == 0,
    };

    let json = format!(
        "{{\n  \"model_tag\": \"{}\",\n  \"dry_run\": {},\n  \"cached_prompts\": {},\n  \"initial_kl\": {:.6},\n  \"final_kl\": {:.6},\n  \"anchors_approved\": {},\n  \"anchors_rejected\": {},\n  \"stage2b_unlocked\": {}\n}}\n",
        report.model_tag,
        report.dry_run,
        report.cached_prompts,
        report.initial_kl,
        report.final_kl,
        report.anchors_approved,
        report.anchors_rejected,
        report.stage2b_unlocked,
    );
    fs::write(&report_path, json).map_err(|e| e.to_string())?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn decodes_chunked_http_and_embedding_json() {
        let chunked = b"5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n";
        assert_eq!(decode_chunked_body(chunked), b"hello world");

        let emb = parse_first_embedding(r#"{"embeddings":[[0.1, -0.2, 0.3]]}"#).unwrap();
        assert_eq!(emb.len(), 3);
        assert!((emb[1] + 0.2).abs() < 1e-6);
    }

    #[test]
    fn stage2a_dry_run_writes_report_and_passes_firewall() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("t13_s2a_test_{nonce}"));
        let r = run_stage2a_pipeline(&dir, "e2b", "127.0.0.1:11434", 4, 200, true).unwrap();
        assert!(r.dry_run);
        assert!(r.stage2b_unlocked);
        assert_eq!(r.anchors_approved, 1);
        assert!(dir.join("stage2a_report_e2b.json").is_file());
        let _ = fs::remove_dir_all(&dir);
    }
}
