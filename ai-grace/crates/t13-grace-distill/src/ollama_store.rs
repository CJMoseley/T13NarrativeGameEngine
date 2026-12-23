//! Native Ollama store resolver (`manifests/registry.ollama.ai/library/<model>/<tag>`
//! -> verified `blobs/sha256-<64-hex>` path). Skips cloud-only manifests and
//! strictly rejects path traversal or malformed digests.

use std::fs;
use std::path::{Path, PathBuf};

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum VramTier {
    Fit8GbFast,
    Fit8GbBalanced,
    SplitOvernight,
}

impl VramTier {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Fit8GbFast => "8GB-Fast",
            Self::Fit8GbBalanced => "8GB-Balanced",
            Self::SplitOvernight => "Split-Overnight",
        }
    }
}

#[derive(Clone, Debug)]
pub struct OllamaModelEntry {
    pub name: String,
    pub tag: String,
    pub manifest_path: PathBuf,
    pub blob_path: PathBuf,
    pub size_bytes: u64,
    pub digest_hex: String,
    pub vram_tier: VramTier,
}

fn classify_vram_tier(size_bytes: u64) -> VramTier {
    const GIB: u64 = 1024 * 1024 * 1024;
    if size_bytes <= 4 * GIB {
        VramTier::Fit8GbFast
    } else if size_bytes <= (6 * GIB) + (GIB / 2) {
        VramTier::Fit8GbBalanced
    } else {
        VramTier::SplitOvernight
    }
}

/// Strictly validates a 64-character lowercase/uppercase SHA-256 hex digest.
pub fn validate_sha256_hex(hex: &str) -> Result<String, String> {
    if hex.len() != 64 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!("Invalid sha256 digest '{hex}'"));
    }
    Ok(hex.to_ascii_lowercase())
}

/// Extracts `(digest_hex, size_bytes)` for the `application/vnd.ollama.image.model` layer.
fn extract_model_layer(manifest_json: &str) -> Option<(String, u64)> {
    const MARKER: &str = "application/vnd.ollama.image.model";
    let pos = manifest_json.find(MARKER)?;
    let tail = &manifest_json[pos + MARKER.len()..];
    let obj_end = tail.find('}').unwrap_or(tail.len());
    let slice = &tail[..obj_end];

    let dig_pos = slice.find("\"digest\"")?;
    let dig_tail = &slice[dig_pos + "\"digest\"".len()..];
    let first_q = dig_tail.find('"')?;
    let rest_q = &dig_tail[first_q + 1..];
    let second_q = rest_q.find('"')?;
    let raw_digest = &rest_q[..second_q];
    let hex_part = raw_digest.strip_prefix("sha256:")?;
    let digest_hex = validate_sha256_hex(hex_part).ok()?;

    let size_bytes = slice
        .find("\"size\"")
        .and_then(|sp| {
            let st = &slice[sp + "\"size\"".len()..];
            let colon = st.find(':')?;
            let num_part: String = st[colon + 1..]
                .trim_start()
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            num_part.parse::<u64>().ok()
        })
        .unwrap_or(0);

    Some((digest_hex, size_bytes))
}

/// Discovers local Ollama model blobs under `<root>/manifests/registry.ollama.ai/library/`.
pub fn discover_ollama_models(
    root: &Path,
    filter_prefix: Option<&str>,
) -> Result<Vec<OllamaModelEntry>, String> {
    let lib_dir = root.join("manifests").join("registry.ollama.ai").join("library");
    if !lib_dir.is_dir() {
        return Err(format!("Ollama library manifests dir not found: {lib_dir:?}"));
    }
    let blobs_dir = root.join("blobs");
    let mut entries = Vec::new();

    for model_entry in fs::read_dir(&lib_dir).map_err(|e| e.to_string())? {
        let model_entry = model_entry.map_err(|e| e.to_string())?;
        if !model_entry.path().is_dir() {
            continue;
        }
        let model_name = model_entry.file_name().to_string_lossy().to_string();
        if let Some(prefix) = filter_prefix {
            if !model_name.to_ascii_lowercase().starts_with(&prefix.to_ascii_lowercase()) {
                continue;
            }
        }
        for tag_entry in fs::read_dir(model_entry.path()).map_err(|e| e.to_string())? {
            let tag_entry = tag_entry.map_err(|e| e.to_string())?;
            let manifest_path = tag_entry.path();
            if !manifest_path.is_file() {
                continue;
            }
            let tag = tag_entry.file_name().to_string_lossy().to_string();
            let raw = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
            let Some((digest_hex, size_bytes)) = extract_model_layer(&raw) else {
                // Skip cloud-only / remote manifests with no local model layer.
                continue;
            };
            let blob_path = blobs_dir.join(format!("sha256-{digest_hex}"));
            if !blob_path.is_file() {
                continue;
            }
            let real_size = fs::metadata(&blob_path)
                .map(|m| m.len())
                .unwrap_or(size_bytes);
            entries.push(OllamaModelEntry {
                name: model_name.clone(),
                tag,
                manifest_path,
                blob_path,
                size_bytes: real_size,
                digest_hex,
                vram_tier: classify_vram_tier(real_size),
            });
        }
    }

    entries.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.tag.cmp(&b.tag)));
    Ok(entries)
}

/// Resolves a model selector (`"e2b"`, `"e4b"`, `"gemma4:e2b"`, `"26b"`, `"31b"`, or file path).
pub fn resolve_gemma4_model(root: &Path, selector: &str) -> Result<OllamaModelEntry, String> {
    let p = Path::new(selector);
    if p.is_file() {
        let size_bytes = fs::metadata(p).map_err(|e| e.to_string())?.len();
        let tag = p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "custom".into());
        return Ok(OllamaModelEntry {
            name: "gemma4".into(),
            tag,
            manifest_path: p.to_path_buf(),
            blob_path: p.to_path_buf(),
            size_bytes,
            digest_hex: String::new(),
            vram_tier: classify_vram_tier(size_bytes),
        });
    }

    let want_tag = selector
        .strip_prefix("gemma4:")
        .unwrap_or(selector)
        .to_ascii_lowercase();
    let models = discover_ollama_models(root, Some("gemma4"))?;
    models
        .into_iter()
        .find(|m| m.tag.to_ascii_lowercase() == want_tag)
        .ok_or_else(|| format!("Local Gemma 4 model tag '{selector}' not found in {root:?}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn discovers_local_skips_cloud_and_rejects_traversal() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("t13_ollama_test_{nonce}"));
        let mdir = root.join("manifests/registry.ollama.ai/library/gemma4");
        let bdir = root.join("blobs");
        fs::create_dir_all(&mdir).unwrap();
        fs::create_dir_all(&bdir).unwrap();

        let good_hex = "a".repeat(64);
        fs::write(bdir.join(format!("sha256-{good_hex}")), b"GGUFtest").unwrap();
        fs::write(
            mdir.join("e2b"),
            format!(
                r#"{{"layers":[{{"mediaType":"application/vnd.ollama.image.model","digest":"sha256:{good_hex}","size":8}}]}}"#
            ),
        )
        .unwrap();
        // Cloud manifest (no model layer)
        fs::write(mdir.join("cloud"), r#"{"layers":[]}"#).unwrap();
        // Path-traversal digest
        fs::write(
            mdir.join("evil"),
            r#"{"layers":[{"mediaType":"application/vnd.ollama.image.model","digest":"sha256:../../etc/passwd","size":8}]}"#,
        )
        .unwrap();

        let found = discover_ollama_models(&root, Some("gemma4")).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].tag, "e2b");
        assert!(validate_sha256_hex("../../etc/passwd").is_err());

        let _ = fs::remove_dir_all(&root);
    }
}
