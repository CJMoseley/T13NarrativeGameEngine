//! T13 Domain Curriculum, Familiarizer (`0.95` rulebook confidence), and
//! Anchor Validation Firewall seed builder.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use t13_grace_core::{validate_t13_terminology, ScopeLevel};
use t13_grace_memory::FamiliarizerIndex;

#[derive(Clone, Debug)]
pub struct CurriculumSummary {
    pub files_scanned: usize,
    pub total_chunks: usize,
    pub rule_chunks_authoritative: usize,
    pub referee_scoped_chunks: usize,
    pub quarantined_terminology_chunks: usize,
    pub curriculum_path: PathBuf,
    pub familiarizer_manifest_path: PathBuf,
    pub anchors_path: PathBuf,
}

fn json_escape(s: &str) -> String {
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

fn classify_scope(rel_path: &str, text: &str) -> ScopeLevel {
    let lower_path = rel_path.to_ascii_lowercase();
    let lower_text = text.to_ascii_lowercase();
    if lower_path.contains("refereeguide")
        || lower_text.starts_with("# referee")
        || lower_text.starts_with("## referee")
        || lower_text.starts_with("## secret")
        || lower_text.starts_with("## hidden")
    {
        ScopeLevel::Referee
    } else {
        ScopeLevel::Player
    }
}

fn collect_md_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = rd.filter_map(|e| e.ok().map(|e| e.path())).collect();
    paths.sort();
    for p in paths {
        if p.is_file() && p.extension().and_then(|s| s.to_str()) == Some("md") {
            out.push(p);
        }
    }
}

pub fn build_t13_curriculum(repo_root: &Path, out_dir: &Path) -> Result<CurriculumSummary, String> {
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let mut files = Vec::new();
    collect_md_files(&repo_root.join("docs/rules"), &mut files);
    collect_md_files(&repo_root.join("docs/guides"), &mut files);

    for single in [
        "docs/notes/sway_rules.md",
        "docs/architecture/LOCAL_AI_COGNITIVE_SPECIFICATION.md",
    ] {
        let p = repo_root.join(single);
        if p.is_file() {
            files.push(p);
        }
    }

    let curriculum_path = out_dir.join("t13_curriculum.jsonl");
    let familiarizer_manifest_path = out_dir.join("familiarizer_manifest.json");
    let anchors_path = out_dir.join("t13_anchors.json");

    let mut out_f = File::create(&curriculum_path).map_err(|e| e.to_string())?;
    let mut fam = FamiliarizerIndex::new();
    let mut total_chunks = 0usize;
    let mut rule_chunks = 0usize;
    let mut referee_chunks = 0usize;
    let mut quarantined = 0usize;

    for file in &files {
        let Ok(content) = fs::read_to_string(file) else {
            continue;
        };
        let rel = file
            .strip_prefix(repo_root)
            .unwrap_or(file)
            .to_string_lossy()
            .replace('\\', "/");
        let is_rule = rel.to_ascii_lowercase().contains("rule");

        let mut chunk = String::new();
        let mut chunk_idx = 0usize;
        let mut flush = |text: &str, idx: &mut usize| -> Result<(), String> {
            let trimmed = text.trim();
            if trimmed.len() < 40 {
                return Ok(());
            }
            let scope = classify_scope(&rel, trimmed);
            let term_ok = validate_t13_terminology(trimmed).is_ok();
            if !term_ok && scope != ScopeLevel::Referee {
                quarantined += 1;
                return Ok(());
            }
            if scope == ScopeLevel::Referee {
                referee_chunks += 1;
            }
            if is_rule {
                rule_chunks += 1;
            }
            let key = format!("{rel}#{idx}");
            fam.ingest(&rel, &key, trimmed, if is_rule { 0.95 } else { 0.65 });
            let scope_num = scope as u8;
            let line = format!(
                "{{\"id\":\"{}\",\"source\":\"{}\",\"scope\":{},\"is_rule\":{},\"confidence\":{:.2},\"text\":\"{}\"}}\n",
                json_escape(&key),
                json_escape(&rel),
                scope_num,
                if is_rule { "true" } else { "false" },
                if is_rule { 0.95 } else { 0.65 },
                json_escape(trimmed),
            );
            out_f.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
            *idx += 1;
            total_chunks += 1;
            Ok(())
        };

        for line in content.lines() {
            if line.starts_with('#') && chunk.len() >= 250 {
                flush(&chunk, &mut chunk_idx)?;
                chunk.clear();
            }
            chunk.push_str(line);
            chunk.push('\n');
            if chunk.len() >= 1000 {
                flush(&chunk, &mut chunk_idx)?;
                chunk.clear();
            }
        }
        flush(&chunk, &mut chunk_idx)?;
    }

    let fam_json = format!(
        "{{\n  \"files_scanned\": {},\n  \"total_chunks\": {},\n  \"rule_chunks_authoritative_095\": {},\n  \"referee_scoped_chunks\": {},\n  \"quarantined_terminology_chunks\": {}\n}}\n",
        files.len(),
        total_chunks,
        rule_chunks,
        referee_chunks,
        quarantined,
    );
    fs::write(&familiarizer_manifest_path, fam_json).map_err(|e| e.to_string())?;

    let anchors_json = "{\n  \"anchors\": [\n    {\"anchor_id\": 1, \"name\": \"terminology_no_hp_xp\", \"required_scope\": \"Player\", \"max_drift_tolerance\": 0.1},\n    {\"anchor_id\": 2, \"name\": \"scope_referee_isolation\", \"required_scope\": \"Player\", \"max_drift_tolerance\": 0.1},\n    {\"anchor_id\": 3, \"name\": \"music_mode_vs_t13_scale\", \"required_scope\": \"Public\", \"max_drift_tolerance\": 0.1}\n  ]\n}\n";
    fs::write(&anchors_path, anchors_json).map_err(|e| e.to_string())?;

    Ok(CurriculumSummary {
        files_scanned: files.len(),
        total_chunks,
        rule_chunks_authoritative: rule_chunks,
        referee_scoped_chunks: referee_chunks,
        quarantined_terminology_chunks: quarantined,
        curriculum_path,
        familiarizer_manifest_path,
        anchors_path,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn builds_curriculum_tags_referee_and_quarantines_hp_xp() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("t13_curr_test_{nonce}"));
        fs::create_dir_all(root.join("docs/rules")).unwrap();
        fs::create_dir_all(root.join("docs/guides")).unwrap();
        fs::write(
            root.join("docs/rules/Sway.md"),
            "# Sway Rules\nSway balances Yin and Yang facets across every T13 scene and action.\n",
        )
        .unwrap();
        fs::write(
            root.join("docs/guides/RefereesGuide.md"),
            "# Referee Secrets\nHidden stakes and shadow motives stay strictly inside scope 3=ref.\n",
        )
        .unwrap();
        fs::write(
            root.join("docs/guides/BadExample.md"),
            "# Bad Example\nThis passage wrongly says players lose 5 HP and earn 10 XP here.\n",
        )
        .unwrap();

        let out_dir = root.join("out");
        let summary = build_t13_curriculum(&root, &out_dir).unwrap();
        assert_eq!(summary.files_scanned, 3);
        assert_eq!(summary.rule_chunks_authoritative, 1);
        assert_eq!(summary.referee_scoped_chunks, 1);
        assert_eq!(summary.quarantined_terminology_chunks, 1);
        let _ = fs::remove_dir_all(&root);
    }
}
