//! Pure-Rust local `llama-server.exe` (`llama.cpp`) HTTP/1.1 client over `TcpStream`
//! for offline teacher distillation against local Gemma 4 GGUF blobs:
//! - `GET  /health`
//! - `POST /tokenize`   -> exact Gemma 4 token IDs
//! - `POST /embedding`  -> dense hidden embeddings
//! - `POST /completion` (`n_probs: 64`) -> exact top-K teacher logprobs per step
//!
//! Caches records resumably to `distill_out/llamacpp_cache_<tag>.jsonl` for consumption
//! by `ai-grace/training/train_grace_cuda.py`.

use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::ollama_teacher::{decode_chunked_body, json_escape};

fn fnv1a(s: &str) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for &b in s.as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

/// Zero-dependency HTTP/1.1 client for local `llama-server.exe` (default `127.0.0.1:8080`).
pub struct LlamaCppHttpClient {
    pub host_port: String,
    pub timeout_secs: u64,
}

impl LlamaCppHttpClient {
    pub fn new(host_port: impl Into<String>) -> Self {
        Self {
            host_port: host_port.into(),
            timeout_secs: 180,
        }
    }

    fn request(&self, method: &str, path: &str, body: Option<&str>) -> Result<String, String> {
        let mut stream = TcpStream::connect(&self.host_port)
            .map_err(|e| format!("Failed to connect to llama-server at {}: {e}", self.host_port))?;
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
            return Err("Malformed HTTP response from llama-server".into());
        };
        let header_str = String::from_utf8_lossy(&raw[..sep]);
        let body_bytes = &raw[sep + 4..];
        let decoded = if header_str.to_ascii_lowercase().contains("transfer-encoding: chunked") {
            decode_chunked_body(body_bytes)
        } else {
            body_bytes.to_vec()
        };
        String::from_utf8(decoded).map_err(|e| format!("Invalid UTF-8 from llama-server: {e}"))
    }

    pub fn check_health(&self) -> Result<String, String> {
        self.request("GET", "/health", None)
    }

    pub fn tokenize(&self, content: &str) -> Result<Vec<u32>, String> {
        let body = format!("{{\"content\":\"{}\"}}", json_escape(content));
        let resp = self.request("POST", "/tokenize", Some(&body))?;
        parse_tokenize_response(&resp)
    }

    pub fn embedding(&self, content: &str) -> Result<Vec<f32>, String> {
        let body = format!("{{\"content\":\"{}\"}}", json_escape(content));
        let resp = self.request("POST", "/embedding", Some(&body))?;
        parse_embedding_response(&resp)
    }

    /// Queries `/completion` with `n_probs` (e.g., 64) and extracts per-step `(token_id, logprob)` pairs.
    pub fn completion_top_logprobs(
        &self,
        prompt: &str,
        n_predict: u32,
        n_probs: u32,
    ) -> Result<Vec<Vec<(u32, f32)>>, String> {
        let body = format!(
            "{{\"prompt\":\"{}\",\"n_predict\":{n_predict},\"n_probs\":{n_probs},\"temperature\":0.0,\"stream\":false}}",
            json_escape(prompt)
        );
        let resp = self.request("POST", "/completion", Some(&body))?;
        parse_completion_top_logprobs(&resp)
    }
}

pub fn parse_tokenize_response(json: &str) -> Result<Vec<u32>, String> {
    let pos = json
        .find("\"tokens\"")
        .ok_or_else(|| "Missing 'tokens' key in /tokenize response".to_string())?;
    let start = json[pos..]
        .find('[')
        .ok_or_else(|| "Missing '[' after 'tokens'".to_string())?
        + pos
        + 1;
    let end = json[start..]
        .find(']')
        .ok_or_else(|| "Missing ']' in 'tokens'".to_string())?
        + start;
    let mut tokens = Vec::new();
    for part in json[start..end].split(',') {
        let t = part.trim();
        if let Ok(v) = t.parse::<u32>() {
            tokens.push(v);
        }
    }
    Ok(tokens)
}

/// Parses both modern llama.cpp `[{"index":0,"embedding":[[...]]}]` and flat `{"embedding":[...]}`.
pub fn parse_embedding_response(json: &str) -> Result<Vec<f32>, String> {
    let pos = json
        .find("\"embedding\"")
        .ok_or_else(|| "Missing 'embedding' key in /embedding response".to_string())?;
    let mut start = json[pos..]
        .find('[')
        .ok_or_else(|| "Missing '[' in embedding".to_string())?
        + pos
        + 1;
    // Unwrap nested `[[` if llama.cpp returned per-batch/per-token 2D array
    let trimmed_after = json[start..].trim_start();
    if trimmed_after.starts_with('[') {
        start = json[start..].find('[').unwrap() + start + 1;
    }
    let end = json[start..]
        .find(']')
        .ok_or_else(|| "Missing ']' in embedding".to_string())?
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
        return Err("Empty embedding returned by llama-server".into());
    }
    Ok(vals)
}

fn find_matching_bracket(s: &str, open_idx: usize, open_ch: u8, close_ch: u8) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut depth = 0i32;
    let mut in_str = false;
    let mut escaped = false;
    for i in open_idx..bytes.len() {
        let b = bytes[i];
        if in_str {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_str = false;
            }
            continue;
        }
        if b == b'"' {
            in_str = true;
        } else if b == open_ch {
            depth += 1;
        } else if b == close_ch {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
    }
    None
}

fn parse_number_after_key(obj: &str, key: &str) -> Option<f64> {
    let needle = format!("\"{key}\"");
    let pos = obj.find(&needle)?;
    let colon = obj[pos + needle.len()..].find(':')? + pos + needle.len() + 1;
    let tail = obj[colon..].trim_start();
    let end = tail
        .find(|c: char| !(c.is_ascii_digit() || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E'))
        .unwrap_or(tail.len());
    tail[..end].parse::<f64>().ok()
}

/// Parses llama.cpp `/completion` `completion_probabilities` into `Vec<Vec<(token_id, logprob)>>`.
/// Supports both `top_logprobs` (`"logprob"`) and legacy `probs` (`"prob"` -> `ln(prob)`).
pub fn parse_completion_top_logprobs(json: &str) -> Result<Vec<Vec<(u32, f32)>>, String> {
    let Some(cp_pos) = json.find("\"completion_probabilities\"") else {
        return Ok(Vec::new());
    };
    let arr_open = json[cp_pos..]
        .find('[')
        .ok_or_else(|| "Missing '[' for completion_probabilities".to_string())?
        + cp_pos;
    let arr_close = find_matching_bracket(json, arr_open, b'[', b']')
        .ok_or_else(|| "Unterminated completion_probabilities array".to_string())?;
    let body = &json[arr_open + 1..arr_close];

    let mut steps = Vec::new();
    let mut cursor = 0usize;
    while let Some(rel_obj) = body[cursor..].find('{') {
        let obj_start = cursor + rel_obj;
        let Some(obj_end) = find_matching_bracket(body, obj_start, b'{', b'}') else {
            break;
        };
        let step_obj = &body[obj_start..=obj_end];
        cursor = obj_end + 1;

        let inner_key = if step_obj.contains("\"top_logprobs\"") {
            "\"top_logprobs\""
        } else if step_obj.contains("\"probs\"") {
            "\"probs\""
        } else {
            continue;
        };
        let Some(kp) = step_obj.find(inner_key) else {
            continue;
        };
        let Some(rel_open) = step_obj[kp..].find('[') else {
            continue;
        };
        let p_open = kp + rel_open;
        let Some(p_close) = find_matching_bracket(step_obj, p_open, b'[', b']') else {
            continue;
        };
        let list_slice = &step_obj[p_open + 1..p_close];

        let mut step_pairs = Vec::new();
        let mut p_cur = 0usize;
        while let Some(rel_p) = list_slice[p_cur..].find('{') {
            let ps = p_cur + rel_p;
            let Some(pe) = find_matching_bracket(list_slice, ps, b'{', b'}') else {
                break;
            };
            let item = &list_slice[ps..=pe];
            p_cur = pe + 1;

            let Some(id_val) = parse_number_after_key(item, "id") else {
                continue;
            };
            if id_val < 0.0 {
                continue;
            }
            let logp = if let Some(lp) = parse_number_after_key(item, "logprob") {
                lp as f32
            } else if let Some(pr) = parse_number_after_key(item, "prob") {
                (pr.max(1e-12)).ln() as f32
            } else {
                continue;
            };
            if logp.is_finite() {
                step_pairs.push((id_val as u32, logp));
            }
        }
        if !step_pairs.is_empty() {
            steps.push(step_pairs);
        }
    }
    Ok(steps)
}

#[derive(Clone, Debug)]
pub struct LlamaCppDistillReport {
    pub model_tag: String,
    pub dry_run: bool,
    pub cache_path: PathBuf,
    pub prompts_processed: usize,
    pub total_cached_records: usize,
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

fn unescape_json_preview(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('r') => {}
                Some('t') => out.push(' '),
                Some('"') => out.push('"'),
                Some('\\') => out.push('\\'),
                Some(other) => out.push(other),
                None => break,
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn load_prompts(out_dir: &Path, max_prompts: usize) -> Vec<String> {
    let curriculum_path = out_dir.join("t13_curriculum.jsonl");
    let mut rules = Vec::new();
    let mut arch = Vec::new();
    let mut code = Vec::new();
    let mut other = Vec::new();

    if let Ok(raw) = fs::read_to_string(&curriculum_path) {
        for line in raw.lines() {
            if let Some(pos) = line.find("\"text\":\"") {
                let tail = &line[pos + 8..];
                if let Some(end) = tail.rfind("\"}") {
                    let clean = unescape_json_preview(&tail[..end]);
                    let trimmed = clean.trim();
                    if trimmed.len() >= 40 {
                        let capped: String = trimmed.chars().take(480).collect();
                        if line.contains("\"domain\":\"codebase\"") {
                            code.push(capped);
                        } else if line.contains("\"domain\":\"architecture\"") {
                            arch.push(capped);
                        } else if line.contains("\"domain\":\"rules\"") {
                            rules.push(capped);
                        } else {
                            other.push(capped);
                        }
                    }
                }
            }
        }
    }

    let sample_bucket = |bucket: &[String], quota: usize, dest: &mut Vec<String>| {
        if bucket.is_empty() || quota == 0 {
            return;
        }
        let stride = (bucket.len() / quota).max(1);
        for i in (0..bucket.len()).step_by(stride).take(quota) {
            dest.push(bucket[i].clone());
        }
    };

    let target = max_prompts.max(1);
    let mut out = Vec::new();
    if !code.is_empty() || !arch.is_empty() {
        let q_rules = (target / 2).max(1);
        let q_arch = target / 4;
        let q_code = target.saturating_sub(q_rules + q_arch);
        sample_bucket(&rules, q_rules, &mut out);
        sample_bucket(&arch, q_arch, &mut out);
        sample_bucket(&code, q_code, &mut out);
        if out.len() < target {
            sample_bucket(&other, target - out.len(), &mut out);
        }
    } else {
        sample_bucket(&rules, target, &mut out);
        if out.len() < target {
            sample_bucket(&other, target - out.len(), &mut out);
        }
    }
    out.truncate(target);

    if out.is_empty() {
        // Canonical T13 fallback seeds so dry-run works even before --build-curriculum
        out.push("T13 Scale uses musical Modes and Harmonic Resonance rather than hit points.".into());
        out.push("Referee-only scope 3=ref secrets must remain redacted from public players.".into());
        out.truncate(target);
    }
    out
}

/// Runs resumable offline teacher caching against `llama-server.exe` (`/tokenize`, `/embedding`, `/completion`).
pub fn run_llamacpp_teacher_cache(
    out_dir: &Path,
    model_tag: &str,
    server_host_port: &str,
    max_prompts: usize,
    n_predict: u32,
    n_probs: u32,
    dry_run: bool,
) -> Result<LlamaCppDistillReport, String> {
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let safe_tag: String = model_tag
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let cache_path = out_dir.join(format!("llamacpp_cache_{safe_tag}.jsonl"));
    let prompts = load_prompts(out_dir, max_prompts);
    let mut seen = load_cached_hashes(&cache_path);
    let mut newly_added = 0usize;

    let mut cache_f = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&cache_path)
        .map_err(|e| e.to_string())?;

    if dry_run {
        for (idx, prompt) in prompts.iter().enumerate() {
            let hash = format!("{:016x}", fnv1a(&format!("dry:{safe_tag}:{prompt}")));
            if seen.contains(&hash) {
                continue;
            }
            let base = (idx as u32 * 5 + 1) % 48;
            let tokens = vec![base, (base + 1) % 64, (base + 2) % 64, (base + 3) % 64];
            let top_lp = vec![vec![
                ((base + 4) % 64, -0.25_f32),
                ((base + 5) % 64, -1.60_f32),
                ((base + 6) % 64, -2.40_f32),
            ]];
            let line = format_cache_line(&hash, &safe_tag, &tokens, &[0.25, -0.15, 0.4, 0.1], &top_lp);
            cache_f.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
            seen.insert(hash);
            newly_added += 1;
        }
    } else {
        let pending: Vec<(String, String)> = prompts
            .iter()
            .filter_map(|prompt| {
                let hash = format!("{:016x}", fnv1a(&format!("llamacpp:{safe_tag}:{prompt}")));
                if seen.contains(&hash) {
                    None
                } else {
                    Some((hash, prompt.clone()))
                }
            })
            .collect();

        if !pending.is_empty() {
            let client = LlamaCppHttpClient::new(server_host_port);
            let _ = client.check_health()?;
            let workers = 4usize.min(pending.len());
            if workers <= 1 {
                for (hash, prompt) in pending {
                    let tokens = client.tokenize(&prompt)?;
                    let top_lp = client.completion_top_logprobs(&prompt, n_predict, n_probs)?;
                    let line = format_cache_line(&hash, &safe_tag, &tokens, &[], &top_lp);
                    cache_f.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
                    seen.insert(hash);
                    newly_added += 1;
                }
            } else {
                let next_idx = std::sync::atomic::AtomicUsize::new(0);
                let out_mutex = std::sync::Mutex::new((&mut cache_f, &mut seen, 0usize));
                let err_mutex: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

                std::thread::scope(|scope| {
                    for _ in 0..workers {
                        scope.spawn(|| {
                            let c = LlamaCppHttpClient::new(server_host_port);
                            loop {
                                let i = next_idx.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                                if i >= pending.len() {
                                    break;
                                }
                                let (ref hash, ref prompt) = pending[i];
                                let res = (|| -> Result<String, String> {
                                    let tokens = c.tokenize(prompt)?;
                                    let top_lp = c.completion_top_logprobs(prompt, n_predict, n_probs)?;
                                    Ok(format_cache_line(hash, &safe_tag, &tokens, &[], &top_lp))
                                })();
                                match res {
                                    Ok(line) => {
                                        if let Ok(mut guard) = out_mutex.lock() {
                                            if guard.0.write_all(line.as_bytes()).is_ok() {
                                                guard.1.insert(hash.clone());
                                                guard.2 += 1;
                                            }
                                        }
                                    }
                                    Err(e) => {
                                        if let Ok(mut eg) = err_mutex.lock() {
                                            if eg.is_none() {
                                                *eg = Some(e);
                                            }
                                        }
                                        break;
                                    }
                                }
                            }
                        });
                    }
                });

                let added_now = out_mutex.into_inner().map(|g| g.2).unwrap_or(0);
                newly_added += added_now;
                if let Ok(Some(err)) = err_mutex.into_inner() {
                    if added_now == 0 {
                        return Err(err);
                    }
                }
            }
        }
    }

    Ok(LlamaCppDistillReport {
        model_tag: safe_tag,
        dry_run,
        cache_path,
        prompts_processed: newly_added,
        total_cached_records: seen.len(),
    })
}

fn format_cache_line(
    hash: &str,
    model_tag: &str,
    tokens: &[u32],
    embedding: &[f32],
    top_logprobs: &[Vec<(u32, f32)>],
) -> String {
    let mut lp_str = String::from("[");
    for (si, step) in top_logprobs.iter().enumerate() {
        if si > 0 {
            lp_str.push(',');
        }
        lp_str.push('[');
        for (pi, &(tid, lp)) in step.iter().enumerate() {
            if pi > 0 {
                lp_str.push(',');
            }
            lp_str.push_str(&format!("[{tid},{lp:.5}]"));
        }
        lp_str.push(']');
    }
    lp_str.push(']');

    format!(
        "{{\"hash\":\"{hash}\",\"model\":\"{}\",\"tokens\":{:?},\"embedding\":{:?},\"top_logprobs\":{lp_str}}}\n",
        json_escape(model_tag),
        tokens,
        embedding
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn parses_llamacpp_tokenize_embedding_and_top_logprobs() {
        let toks = parse_tokenize_response(r#"{"tokens":[2, 13, 409, 77]}"#).unwrap();
        assert_eq!(toks, vec![2, 13, 409, 77]);

        let emb_nested =
            parse_embedding_response(r#"[{"index":0,"embedding":[[0.12, -0.34, 0.56]]}]"#).unwrap();
        assert_eq!(emb_nested.len(), 3);
        assert!((emb_nested[1] + 0.34).abs() < 1e-6);

        let emb_flat = parse_embedding_response(r#"{"embedding":[1.0, 2.0]}"#).unwrap();
        assert_eq!(emb_flat, vec![1.0, 2.0]);

        let comp = r#"{
            "content":"hello",
            "completion_probabilities":[
                {"id":42,"top_logprobs":[{"id":42,"logprob":-0.15},{"id":7,"logprob":-2.1}]},
                {"id":9,"probs":[{"id":9,"prob":0.5},{"id":11,"prob":0.25}]}
            ]
        }"#;
        let parsed = parse_completion_top_logprobs(comp).unwrap();
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0][0].0, 42);
        assert!((parsed[0][0].1 + 0.15).abs() < 1e-5);
        assert_eq!(parsed[1][0].0, 9);
        assert!((parsed[1][0].1 - 0.5_f32.ln()).abs() < 1e-4);
    }

    #[test]
    fn dry_run_llamacpp_cache_is_resumable() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("t13_lcpp_test_{nonce}"));
        let r1 = run_llamacpp_teacher_cache(&dir, "e2b", "127.0.0.1:8080", 2, 4, 64, true).unwrap();
        assert_eq!(r1.prompts_processed, 2);
        assert_eq!(r1.total_cached_records, 2);
        // Second call resumes cleanly with 0 duplicates added.
        let r2 = run_llamacpp_teacher_cache(&dir, "e2b", "127.0.0.1:8080", 2, 4, 64, true).unwrap();
        assert_eq!(r2.prompts_processed, 0);
        assert_eq!(r2.total_cached_records, 2);
        let _ = fs::remove_dir_all(&dir);
    }
}
