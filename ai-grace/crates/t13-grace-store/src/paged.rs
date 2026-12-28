//! GitHub-Safe Paged Artifact Container (`T13GRACE_PAGED_V1`) & Upload Preflight Auditor.
//!
//! Splits any `T13-Grace` binary checkpoint (`T13GCKP1`/`T13GCKP2`) or Portolan/Splat
//! `ManifoldBundle` (`T13BNDL1`) into deterministic, NTFS-safe, CRC-32-verified pages
//! strictly under GitHub's 50 MiB soft warning and 100 MiB hard push block — requiring
//! zero Git LFS and zero external Hugging Face hosting.

use std::fs;
use std::path::{Path, PathBuf};

use crate::crc32::crc32_ieee;

pub const PAGED_FORMAT_ID: &str = "T13GRACE_PAGED_V1";
pub const GITHUB_HARD_LIMIT_BYTES: usize = 100 * 1024 * 1024;
pub const GITHUB_WARN_LIMIT_BYTES: usize = 50 * 1024 * 1024;
/// Default page size: 24 MiB (< half of GitHub's 50 MiB warning threshold).
pub const DEFAULT_PAGE_SIZE_BYTES: usize = 24 * 1024 * 1024;
/// Hard safety ceiling enforced when writing GitHub-safe pages: 32 MiB.
pub const MAX_SAFE_PAGE_SIZE_BYTES: usize = 32 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageEntry {
    pub index: usize,
    pub file: String,
    pub bytes: usize,
    pub crc32: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PagedArtifactManifest {
    pub format: String,
    pub kind: String,
    pub payload_format: String,
    pub total_bytes: usize,
    pub page_size_bytes: usize,
    pub page_count: usize,
    pub payload_crc32: u32,
    pub pages: Vec<PageEntry>,
}

impl PagedArtifactManifest {
    pub fn to_json(&self) -> String {
        let mut out = String::new();
        out.push_str("{\n");
        out.push_str(&format!("  \"format\": \"{}\",\n", self.format));
        out.push_str(&format!("  \"kind\": \"{}\",\n", self.kind));
        out.push_str(&format!("  \"payload_format\": \"{}\",\n", self.payload_format));
        out.push_str(&format!("  \"total_bytes\": {},\n", self.total_bytes));
        out.push_str(&format!("  \"page_size_bytes\": {},\n", self.page_size_bytes));
        out.push_str(&format!("  \"page_count\": {},\n", self.page_count));
        out.push_str(&format!("  \"payload_crc32\": \"0x{:08x}\",\n", self.payload_crc32));
        out.push_str(&format!(
            "  \"github_safe_max_page_bytes\": {},\n",
            MAX_SAFE_PAGE_SIZE_BYTES
        ));
        out.push_str("  \"pages\": [\n");
        for (i, p) in self.pages.iter().enumerate() {
            let comma = if i + 1 < self.pages.len() { "," } else { "" };
            out.push_str(&format!(
                "    {{ \"index\": {}, \"file\": \"{}\", \"bytes\": {}, \"crc32\": \"0x{:08x}\" }}{}\n",
                p.index, p.file, p.bytes, p.crc32, comma
            ));
        }
        out.push_str("  ]\n");
        out.push_str("}\n");
        out
    }

    pub fn from_json(raw: &str) -> Result<Self, String> {
        let format = extract_json_string(raw, "format")?;
        if format != PAGED_FORMAT_ID {
            return Err(format!("Unsupported paged manifest format: {format}"));
        }
        let kind = extract_json_string(raw, "kind")?;
        let payload_format = extract_json_string(raw, "payload_format")?;
        let total_bytes = extract_json_usize(raw, "total_bytes")?;
        let page_size_bytes = extract_json_usize(raw, "page_size_bytes")?;
        let page_count = extract_json_usize(raw, "page_count")?;
        let payload_crc32 = extract_json_hex_u32(raw, "payload_crc32")?;

        let pages_key = raw
            .find("\"pages\"")
            .ok_or_else(|| "Missing 'pages' array in paged manifest".to_string())?;
        let arr_start = raw[pages_key..]
            .find('[')
            .ok_or_else(|| "Missing '[' for pages array".to_string())?
            + pages_key
            + 1;
        let arr_end = raw[arr_start..]
            .rfind(']')
            .ok_or_else(|| "Missing ']' for pages array".to_string())?
            + arr_start;
        let arr_body = &raw[arr_start..arr_end];

        let mut pages = Vec::new();
        let mut cursor = 0usize;
        while let Some(rel_s) = arr_body[cursor..].find('{') {
            let s = cursor + rel_s;
            let Some(rel_e) = arr_body[s..].find('}') else {
                return Err("Unterminated page object in manifest".into());
            };
            let e = s + rel_e;
            let obj = &arr_body[s..=e];
            cursor = e + 1;

            let index = extract_json_usize(obj, "index")?;
            let file = extract_json_string(obj, "file")?;
            let bytes = extract_json_usize(obj, "bytes")?;
            let crc32 = extract_json_hex_u32(obj, "crc32")?;
            pages.push(PageEntry {
                index,
                file,
                bytes,
                crc32,
            });
        }

        if pages.len() != page_count {
            return Err(format!(
                "Manifest page_count mismatch: header says {page_count}, found {}",
                pages.len()
            ));
        }

        Ok(Self {
            format,
            kind,
            payload_format,
            total_bytes,
            page_size_bytes,
            page_count,
            payload_crc32,
            pages,
        })
    }
}

fn extract_json_string(src: &str, key: &str) -> Result<String, String> {
    let needle = format!("\"{key}\"");
    let pos = src
        .find(&needle)
        .ok_or_else(|| format!("Missing JSON string key '{key}'"))?;
    let colon = src[pos + needle.len()..]
        .find(':')
        .ok_or_else(|| format!("Missing ':' after '{key}'"))?
        + pos
        + needle.len()
        + 1;
    let tail = src[colon..].trim_start();
    if !tail.starts_with('"') {
        return Err(format!("Expected string value for '{key}'"));
    }
    let rest = &tail[1..];
    let end = rest
        .find('"')
        .ok_or_else(|| format!("Unterminated string value for '{key}'"))?;
    Ok(rest[..end].to_string())
}

fn extract_json_usize(src: &str, key: &str) -> Result<usize, String> {
    let needle = format!("\"{key}\"");
    let pos = src
        .find(&needle)
        .ok_or_else(|| format!("Missing JSON integer key '{key}'"))?;
    let colon = src[pos + needle.len()..]
        .find(':')
        .ok_or_else(|| format!("Missing ':' after '{key}'"))?
        + pos
        + needle.len()
        + 1;
    let tail = src[colon..].trim_start();
    let end = tail
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(tail.len());
    tail[..end]
        .parse::<usize>()
        .map_err(|_| format!("Invalid integer for '{key}'"))
}

fn extract_json_hex_u32(src: &str, key: &str) -> Result<u32, String> {
    let s = extract_json_string(src, key)?;
    let hex = s
        .strip_prefix("0x")
        .or_else(|| s.strip_prefix("0X"))
        .unwrap_or(&s);
    u32::from_str_radix(hex, 16).map_err(|_| format!("Invalid hex u32 for '{key}': {s}"))
}

fn validate_relative_page_path(rel: &str) -> Result<(), String> {
    if rel.is_empty()
        || rel.contains("..")
        || rel.contains(':')
        || rel.starts_with('/')
        || rel.starts_with('\\')
    {
        return Err(format!("Unsafe page path in manifest: '{rel}'"));
    }
    Ok(())
}

/// Splits `payload` into GitHub-safe pages (`<= MAX_SAFE_PAGE_SIZE_BYTES`) under `dir/pages/`
/// and atomically writes `dir/<manifest_name>`.
pub fn write_paged_artifact(
    dir: &Path,
    manifest_name: &str,
    kind: &str,
    payload_format: &str,
    payload: &[u8],
    page_size_bytes: usize,
) -> Result<PagedArtifactManifest, String> {
    if page_size_bytes == 0 {
        return Err("page_size_bytes must be > 0".into());
    }
    if page_size_bytes > MAX_SAFE_PAGE_SIZE_BYTES {
        return Err(format!(
            "page_size_bytes ({page_size_bytes}) exceeds GitHub-safe ceiling ({MAX_SAFE_PAGE_SIZE_BYTES} bytes = 32 MiB)"
        ));
    }
    validate_relative_page_path(manifest_name)?;

    let pages_dir = dir.join("pages");
    fs::create_dir_all(&pages_dir).map_err(|e| format!("create pages dir failed: {e}"))?;

    // Clean any stale page files from previous exports
    if let Ok(entries) = fs::read_dir(&pages_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) == Some("t13pg") {
                let _ = fs::remove_file(p);
            }
        }
    }

    let mut pages = Vec::new();
    if payload.is_empty() {
        let rel = "pages/page_0000.t13pg".to_string();
        let full = dir.join(&rel);
        fs::write(&full, &[]).map_err(|e| e.to_string())?;
        pages.push(PageEntry {
            index: 0,
            file: rel,
            bytes: 0,
            crc32: crc32_ieee(&[]),
        });
    } else {
        for (idx, chunk) in payload.chunks(page_size_bytes).enumerate() {
            let rel = format!("pages/page_{idx:04}.t13pg");
            let full = dir.join(&rel);
            let tmp = full.with_extension("t13pg.tmp");
            fs::write(&tmp, chunk).map_err(|e| format!("write page {idx} failed: {e}"))?;
            if full.exists() {
                let _ = fs::remove_file(&full);
            }
            fs::rename(&tmp, &full).map_err(|e| format!("rename page {idx} failed: {e}"))?;
            pages.push(PageEntry {
                index: idx,
                file: rel,
                bytes: chunk.len(),
                crc32: crc32_ieee(chunk),
            });
        }
    }

    let manifest = PagedArtifactManifest {
        format: PAGED_FORMAT_ID.into(),
        kind: kind.into(),
        payload_format: payload_format.into(),
        total_bytes: payload.len(),
        page_size_bytes,
        page_count: pages.len(),
        payload_crc32: crc32_ieee(payload),
        pages,
    };

    let manifest_path = dir.join(manifest_name);
    let tmp_m = manifest_path.with_extension("json.tmp");
    fs::write(&tmp_m, manifest.to_json())
        .map_err(|e| format!("write paged manifest failed: {e}"))?;
    if manifest_path.exists() {
        let _ = fs::remove_file(&manifest_path);
    }
    fs::rename(&tmp_m, &manifest_path)
        .map_err(|e| format!("rename paged manifest failed: {e}"))?;

    Ok(manifest)
}

/// Reads and deeply verifies every page + whole-payload CRC-32 from `manifest_path`.
pub fn read_paged_artifact(manifest_path: &Path) -> Result<(PagedArtifactManifest, Vec<u8>), String> {
    let raw_json = fs::read_to_string(manifest_path)
        .map_err(|e| format!("read paged manifest {:?} failed: {e}", manifest_path))?;
    let manifest = PagedArtifactManifest::from_json(&raw_json)?;
    let base_dir = manifest_path
        .parent()
        .ok_or_else(|| "Manifest path has no parent directory".to_string())?;

    let mut payload = Vec::with_capacity(manifest.total_bytes);
    for (expected_idx, page) in manifest.pages.iter().enumerate() {
        if page.index != expected_idx {
            return Err(format!(
                "Out-of-order page index: expected {expected_idx}, got {}",
                page.index
            ));
        }
        validate_relative_page_path(&page.file)?;
        if page.bytes > MAX_SAFE_PAGE_SIZE_BYTES {
            return Err(format!(
                "Page '{}' ({} bytes) exceeds GitHub-safe page ceiling ({MAX_SAFE_PAGE_SIZE_BYTES})",
                page.file, page.bytes
            ));
        }
        let full = base_dir.join(&page.file);
        let bytes = fs::read(&full)
            .map_err(|e| format!("read page {:?} failed: {e}", full))?;
        if bytes.len() != page.bytes {
            return Err(format!(
                "Page '{}' size mismatch: manifest={} bytes, disk={} bytes",
                page.file,
                page.bytes,
                bytes.len()
            ));
        }
        let actual_crc = crc32_ieee(&bytes);
        if actual_crc != page.crc32 {
            return Err(format!(
                "Page '{}' CRC-32 mismatch: expected=0x{:08x}, actual=0x{:08x}",
                page.file, page.crc32, actual_crc
            ));
        }
        payload.extend_from_slice(&bytes);
    }

    if payload.len() != manifest.total_bytes {
        return Err(format!(
            "Reassembled payload size mismatch: manifest={}, actual={}",
            manifest.total_bytes,
            payload.len()
        ));
    }
    let whole_crc = crc32_ieee(&payload);
    if whole_crc != manifest.payload_crc32 {
        return Err(format!(
            "Reassembled payload CRC-32 mismatch: expected=0x{:08x}, actual=0x{:08x}",
            manifest.payload_crc32, whole_crc
        ));
    }
    Ok((manifest, payload))
}

#[derive(Clone, Debug)]
pub struct GitHubAuditReport {
    pub files_scanned: usize,
    pub total_bytes: u64,
    pub largest_file_bytes: u64,
    pub largest_file_path: Option<PathBuf>,
    pub paged_manifests_verified: usize,
    pub violations: Vec<String>,
}

impl GitHubAuditReport {
    pub fn passed(&self) -> bool {
        self.violations.is_empty()
    }
}

/// Audits `root_dir` for GitHub plain-Git upload readiness (zero LFS, zero HuggingFace):
/// - Skips `.git`, `target`, `distill_out`, `node_modules`.
/// - Rejects any file > `max_file_bytes` (default 32 MiB < GitHub 50 MiB warn / 100 MiB block).
/// - Rejects total tracked payload > `max_total_bytes` (default 800 MiB < GitHub 1 GiB soft cap).
/// - Rejects Windows NTFS-unsafe `:` characters in file names.
/// - Deeply verifies every `manifest.t13ckpt.json` and `manifest.t13bndl.json` page set.
pub fn audit_github_directory(
    root_dir: &Path,
    max_file_bytes: u64,
    max_total_bytes: u64,
) -> Result<GitHubAuditReport, String> {
    if !root_dir.exists() {
        return Err(format!("Audit root {:?} does not exist", root_dir));
    }
    let mut report = GitHubAuditReport {
        files_scanned: 0,
        total_bytes: 0,
        largest_file_bytes: 0,
        largest_file_path: None,
        paged_manifests_verified: 0,
        violations: Vec::new(),
    };

    let mut stack = vec![root_dir.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = fs::read_dir(&dir)
            .map_err(|e| format!("read_dir {:?} failed: {e}", dir))?;
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.contains(':') {
                report
                    .violations
                    .push(format!("NTFS-unsafe ':' in path {:?}", path));
            }
            if path.is_dir() {
                if matches!(
                    name.as_str(),
                    ".git" | "target" | "distill_out" | "node_modules" | "__pycache__"
                ) {
                    continue;
                }
                stack.push(path);
                continue;
            }
            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(e) => {
                    report
                        .violations
                        .push(format!("metadata error on {:?}: {e}", path));
                    continue;
                }
            };
            let len = meta.len();
            report.files_scanned += 1;
            report.total_bytes += len;
            if len > report.largest_file_bytes {
                report.largest_file_bytes = len;
                report.largest_file_path = Some(path.clone());
            }
            if len > max_file_bytes {
                report.violations.push(format!(
                    "File {:?} is {} bytes (> GitHub-safe limit {} bytes)",
                    path, len, max_file_bytes
                ));
            }
            if name == "manifest.t13ckpt.json" || name == "manifest.t13bndl.json" {
                match read_paged_artifact(&path) {
                    Ok(_) => report.paged_manifests_verified += 1,
                    Err(e) => report
                        .violations
                        .push(format!("Paged manifest {:?} failed verification: {e}", path)),
                }
            }
        }
    }

    if report.total_bytes > max_total_bytes {
        report.violations.push(format!(
            "Total audited bytes {} exceeds GitHub repo budget {} bytes",
            report.total_bytes, max_total_bytes
        ));
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn paged_artifact_roundtrip_tamper_detection_and_github_audit() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("t13_paged_test_{nonce}"));
        let payload: Vec<u8> = (0..10_000).map(|i| ((i * 37 + 13) & 0xFF) as u8).collect();

        // Reject page sizes above 32 MiB GitHub safety ceiling
        assert!(write_paged_artifact(
            &dir,
            "manifest.t13ckpt.json",
            "checkpoint",
            "T13GCKP2",
            &payload,
            MAX_SAFE_PAGE_SIZE_BYTES + 1
        )
        .is_err());

        // Split into 3 pages of 4096 bytes (4096 + 4096 + 1808)
        let manifest = write_paged_artifact(
            &dir,
            "manifest.t13ckpt.json",
            "checkpoint",
            "T13GCKP2",
            &payload,
            4096,
        )
        .unwrap();
        assert_eq!(manifest.page_count, 3);

        let manifest_path = dir.join("manifest.t13ckpt.json");
        let (loaded_m, restored) = read_paged_artifact(&manifest_path).unwrap();
        assert_eq!(loaded_m, manifest);
        assert_eq!(restored, payload);

        // GitHub preflight audit passes cleanly
        let audit = audit_github_directory(&dir, 8192, 1024 * 1024).unwrap();
        assert!(audit.passed(), "unexpected violations: {:?}", audit.violations);
        assert_eq!(audit.paged_manifests_verified, 1);

        // Tamper 1 byte in page 1 -> both read_paged_artifact and audit catch it
        let p1 = dir.join("pages/page_0001.t13pg");
        let mut p1_bytes = fs::read(&p1).unwrap();
        p1_bytes[10] ^= 0x55;
        fs::write(&p1, p1_bytes).unwrap();
        assert!(read_paged_artifact(&manifest_path).is_err());
        let bad_audit = audit_github_directory(&dir, 8192, 1024 * 1024).unwrap();
        assert!(!bad_audit.passed());

        let _ = fs::remove_dir_all(&dir);
    }
}
