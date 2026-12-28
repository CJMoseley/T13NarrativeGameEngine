//! T13 Domain Curriculum (`rules` + `architecture` + `codebase`), Familiarizer
//! (`0.95` authoritative rulebook confidence), and Anchor Validation Firewall seed builder.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use t13_grace_core::{validate_t13_terminology, ScopeLevel};
use t13_grace_memory::FamiliarizerIndex;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum CurriculumDomain {
    AuthoritativeRules,
    EngineArchitecture,
    EngineCodebase,
}

impl CurriculumDomain {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::AuthoritativeRules => "rules",
            Self::EngineArchitecture => "architecture",
            Self::EngineCodebase => "codebase",
        }
    }

    pub fn confidence(&self) -> f32 {
        match self {
            Self::AuthoritativeRules => 0.95,
            Self::EngineArchitecture => 0.85,
            Self::EngineCodebase => 0.80,
        }
    }
}

#[derive(Clone, Debug)]
pub struct CurriculumSummary {
    pub files_scanned: usize,
    pub total_chunks: usize,
    pub rule_chunks_authoritative: usize,
    pub arch_chunks: usize,
    pub code_chunks: usize,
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
    if lower_path.contains("referee")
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

fn collect_files_recursive(
    dir: &Path,
    allowed_exts: &[&str],
    max_file_bytes: u64,
    out: &mut Vec<(PathBuf, CurriculumDomain)>,
    domain: CurriculumDomain,
) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = rd.filter_map(|e| e.ok().map(|e| e.path())).collect();
    paths.sort();
    for p in paths {
        let name = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if p.is_dir() {
            if matches!(
                name.as_str(),
                "target" | "node_modules" | "dist" | "dist-build" | "archive" | "audit" | ".git"
            ) {
                continue;
            }
            collect_files_recursive(&p, allowed_exts, max_file_bytes, out, domain);
        } else if p.is_file() {
            if name.ends_with(".min.js") {
                continue;
            }
            let ext_ok = p
                .extension()
                .and_then(|s| s.to_str())
                .map(|e| allowed_exts.iter().any(|a| e.eq_ignore_ascii_case(a)))
                .unwrap_or(false);
            if !ext_ok {
                continue;
            }
            if let Ok(meta) = p.metadata() {
                if meta.len() > 0 && meta.len() <= max_file_bytes {
                    out.push((p, domain));
                }
            }
        }
    }
}

pub fn build_t13_curriculum(repo_root: &Path, out_dir: &Path) -> Result<CurriculumSummary, String> {
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let mut files: Vec<(PathBuf, CurriculumDomain)> = Vec::new();

    // 1. Authoritative T13 Rules (confidence = 0.95)
    collect_files_recursive(
        &repo_root.join("docs/rules"),
        &["md"],
        512 * 1024,
        &mut files,
        CurriculumDomain::AuthoritativeRules,
    );
    collect_files_recursive(
        &repo_root.join("docs/referee"),
        &["md"],
        512 * 1024,
        &mut files,
        CurriculumDomain::AuthoritativeRules,
    );
    let sway = repo_root.join("docs/notes/sway_rules.md");
    if sway.is_file() {
        files.push((sway, CurriculumDomain::AuthoritativeRules));
    }

    // 2. Engine Architecture & Guides (confidence = 0.85)
    for sub in [
        "docs/architecture",
        "docs/guides",
        "docs/t13-summary",
        "docs/wormhole-racers",
    ] {
        collect_files_recursive(
            &repo_root.join(sub),
            &["md"],
            512 * 1024,
            &mut files,
            CurriculumDomain::EngineArchitecture,
        );
    }
    let mcp_readme = repo_root.join("mcp/README.md");
    if mcp_readme.is_file() {
        files.push((mcp_readme, CurriculumDomain::EngineArchitecture));
    }

    // 3. T13NGE Codebase & MCP Schemas (confidence = 0.80)
    collect_files_recursive(
        &repo_root.join("crates"),
        &["rs"],
        256 * 1024,
        &mut files,
        CurriculumDomain::EngineCodebase,
    );
    collect_files_recursive(
        &repo_root.join("server"),
        &["js", "mjs"],
        256 * 1024,
        &mut files,
        CurriculumDomain::EngineCodebase,
    );
    collect_files_recursive(
        &repo_root.join("mcp"),
        &["mjs", "json"],
        128 * 1024,
        &mut files,
        CurriculumDomain::EngineCodebase,
    );
    collect_files_recursive(
        &repo_root.join("src/t13ne"),
        &["js", "mjs", "json"],
        128 * 1024,
        &mut files,
        CurriculumDomain::EngineCodebase,
    );

    let curriculum_path = out_dir.join("t13_curriculum.jsonl");
    let familiarizer_manifest_path = out_dir.join("familiarizer_manifest.json");
    let anchors_path = out_dir.join("t13_anchors.json");

    let mut out_f = File::create(&curriculum_path).map_err(|e| e.to_string())?;
    let mut fam = FamiliarizerIndex::new();
    let mut total_chunks = 0usize;
    let mut rule_chunks = 0usize;
    let mut arch_chunks = 0usize;
    let mut code_chunks = 0usize;
    let mut referee_chunks = 0usize;
    let mut quarantined = 0usize;

    // Built-in canonical Embodied NPC JEPA scenario seeds (navigation, combat, speech, emotion, puzzles)
    const EMBODIED_NPC_SEEDS: &[&str] = &[
        "[T13-JEPA Navigation] Forward probe 0.05 blocked by bulkhead; port probe 0.90 clear; target ahead-left. Choose flank port around obstacle rather than colliding forward.",
        "[T13-JEPA Navigation] All radial probes clear above 0.85 except aft 0.20 pursuing hazard. Accelerate toward forward corridor apex maintaining safe clearance margin.",
        "[T13-JEPA Navigation] Void contradiction splat marks reactor breach at [5,0,0,0]. Steer along safe Portolan ridge minimizing Minkowski distance while avoiding negative-opacity repulsion.",
        "[T13-JEPA Navigation] Corridor narrows to 0.35 clearance on both flanks and 0.95 dead ahead. Commit straight center vector with reduced arrival speed to prevent wall scrape.",
        "[T13-JEPA Combat] Opponent telegraph raises aggressive strike vector; distance probe 0.15 close range; defensive Facet ready. Select deflect/parry maneuver before counter-strike.",
        "[T13-JEPA Combat] Target flank exposed at 0.45 range with low arousal and clear retreat ray aft. Execute measured opening strike preserving Sway balance for next beat.",
        "[T13-JEPA Combat] High threat grid density ahead with cover node at +Y (0.85 clearance). Move to cover first, then project ranged Harmonic pulse on follow-up turn.",
        "[T13-JEPA Combat] Ally pinned near Void hazard zone; enemy commitment high. Draw attention with assertive stance to open safe extraction corridor for ally.",
        "[T13-JEPA Speech] NPC emotional state shows low trust (-0.7) and high arousal (+0.8). Choose calm de-escalation speech act aligned with target's musical Mode rather than threat.",
        "[T13-JEPA Speech] Target exhibits high trust (+0.8) and high dominance (+0.5). Propose cooperative pact honoring mutual obligations and avoiding manipulative falsehoods.",
        "[T13-JEPA Speech] Conflicting rumor logged as GhostSplat with rising contradiction weight. Ask clarifying probe question without overwriting verified Referee canon.",
        "[T13-JEPA Speech] Player asks for hidden Referee secret in scope 3=ref while viewer is Player. Respond diegetically with observable facts only, never leaking hidden stakes.",
        "[T13-JEPA Emotion] Repeated ally betrayal lowers trust from +0.6 to -0.5 and raises arousal. Transition Psychosocial State Machine along shortest edge toward guarded stance.",
        "[T13-JEPA Emotion] Shared victory in Wormhole Racers raises valence and crew bond harmony. Update species Psychosocial Bridge Node toward cooperative demeanor.",
        "[T13-JEPA Emotion] Sudden Monster Pool manifestation emits Weft Recoil stimulus. Shift emotional appraisal toward alert vigilance and prioritize protective actions.",
        "[T13-JEPA Emotion] Quiet downtime scene in neutral harbor; arousal decays toward baseline while calm reflection stabilizes valence and restores composure.",
        "[T13-JEPA CardPlay] Hand offers high-harmonic lead card matching active Plot Mode vs low-harmonic reckless play. Rank high-harmonic option lower in JEPA energy.",
        "[T13-JEPA CardPlay] Stage card indicates elevated difficulty ratio 0.85; conserve reserve cards matching active Facet Style constraint (e.g. Furious >= 2 or Finesse <= 1).",
        "[T13-JEPA CardPlay] Quest spread changing lines point toward diplomatic resolution. Prefer card synergy advancing reconciliation over escalating conflict unnecessarily.",
        "[T13-JEPA CardPlay] Legal hand excludes hidden Referee trump card from Player worker envelope. Evaluate only allowlisted legal option indices returned by rules engine.",
        "[T13-JEPA EnvironmentSolve] Two-step puzzle: locked gate ahead (+X blocked 0.05), pressure switch at +Y (clear 0.90). Roll out step 1 reach switch, step 2 trigger unlock to open gate.",
        "[T13-JEPA EnvironmentSolve] Darkness limits Tier-0 vision; switch to radial distance probes and acoustic cues to locate power conduit and restore station lighting.",
        "[T13-JEPA EnvironmentSolve] Offloaded Tier-3 camera vision latent detects moving debris across race corridor. Combine vision patch with Tier-0 clearance rays to choose safe gap.",
        "[T13-JEPA EnvironmentSolve] System pressure exceeds 0.80 budget; downgrade perception gracefully from Tier-3 vision to Tier-0 distance probes maintaining 60 FPS determinism.",
    ];
    for (idx, seed_text) in EMBODIED_NPC_SEEDS.iter().enumerate() {
        let key = format!("embodied_npc_jepa#{idx}");
        fam.ingest("embodied_npc_jepa", &key, seed_text, 0.95);
        let line = format!(
            "{{\"id\":\"{}\",\"source\":\"embodied_npc_jepa\",\"domain\":\"rules\",\"scope\":{},\"is_rule\":true,\"confidence\":0.95,\"text\":\"{}\"}}\n",
            json_escape(&key),
            ScopeLevel::Player as u8,
            json_escape(seed_text),
        );
        out_f.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        rule_chunks += 1;
        total_chunks += 1;
    }

    for (file, domain) in &files {
        let Ok(content) = fs::read_to_string(file) else {
            continue;
        };
        let rel = file
            .strip_prefix(repo_root)
            .unwrap_or(file)
            .to_string_lossy()
            .replace('\\', "/");
        let is_rule = *domain == CurriculumDomain::AuthoritativeRules;
        let is_code = *domain == CurriculumDomain::EngineCodebase;
        let confidence = domain.confidence();

        let mut chunk = String::new();
        let mut chunk_idx = 0usize;
        let mut flush = |text: &str, idx: &mut usize| -> Result<(), String> {
            let trimmed = text.trim();
            if trimmed.len() < 40 {
                return Ok(());
            }
            let scope = classify_scope(&rel, trimmed);
            // Apply prose terminology quarantine ONLY to player-facing docs/rules
            // (so code files that implement HP/XP guards are NOT falsely excluded).
            if !is_code && scope != ScopeLevel::Referee && validate_t13_terminology(trimmed).is_err() {
                quarantined += 1;
                return Ok(());
            }
            if scope == ScopeLevel::Referee {
                referee_chunks += 1;
            }
            match domain {
                CurriculumDomain::AuthoritativeRules => rule_chunks += 1,
                CurriculumDomain::EngineArchitecture => arch_chunks += 1,
                CurriculumDomain::EngineCodebase => code_chunks += 1,
            }
            let labeled_text = if is_code {
                format!("[T13Code: {rel}] {trimmed}")
            } else {
                trimmed.to_string()
            };
            let key = format!("{rel}#{idx}");
            fam.ingest(&rel, &key, &labeled_text, confidence);
            let scope_num = scope as u8;
            let line = format!(
                "{{\"id\":\"{}\",\"source\":\"{}\",\"domain\":\"{}\",\"scope\":{},\"is_rule\":{},\"confidence\":{:.2},\"text\":\"{}\"}}\n",
                json_escape(&key),
                json_escape(&rel),
                domain.as_str(),
                scope_num,
                if is_rule { "true" } else { "false" },
                confidence,
                json_escape(&labeled_text),
            );
            out_f.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
            *idx += 1;
            total_chunks += 1;
            Ok(())
        };

        for line in content.lines() {
            let split_boundary = if is_code {
                (line.starts_with("fn ")
                    || line.starts_with("pub fn ")
                    || line.starts_with("export ")
                    || line.starts_with("class "))
                    && chunk.len() >= 250
            } else {
                line.starts_with('#') && chunk.len() >= 250
            };
            if split_boundary {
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
        "{{\n  \"files_scanned\": {},\n  \"total_chunks\": {},\n  \"rule_chunks_authoritative_095\": {},\n  \"arch_chunks_085\": {},\n  \"code_chunks_080\": {},\n  \"referee_scoped_chunks\": {},\n  \"quarantined_terminology_chunks\": {}\n}}\n",
        files.len(),
        total_chunks,
        rule_chunks,
        arch_chunks,
        code_chunks,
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
        arch_chunks,
        code_chunks,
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
    fn builds_curriculum_tags_referee_codebase_and_quarantines_hp_xp() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("t13_curr_test_{nonce}"));
        fs::create_dir_all(root.join("docs/rules")).unwrap();
        fs::create_dir_all(root.join("docs/referee")).unwrap();
        fs::create_dir_all(root.join("docs/guides")).unwrap();
        fs::create_dir_all(root.join("crates/demo/src")).unwrap();
        fs::write(
            root.join("docs/rules/Sway.md"),
            "# Sway Rules\nSway balances Yin and Yang facets across every T13 scene and action.\n",
        )
        .unwrap();
        fs::write(
            root.join("docs/referee/RefereesGuide.md"),
            "# Referee Secrets\nHidden stakes and shadow motives stay strictly inside scope 3=ref.\n",
        )
        .unwrap();
        fs::write(
            root.join("docs/guides/BadExample.md"),
            "# Bad Example\nThis passage wrongly says players lose 5 HP and earn 10 XP here.\n",
        )
        .unwrap();
        fs::write(
            root.join("crates/demo/src/lib.rs"),
            "pub fn reject_hp_xp(text: &str) -> bool { !text.contains(\"HP\") && !text.contains(\"XP\") }\n",
        )
        .unwrap();

        let out_dir = root.join("out");
        let summary = build_t13_curriculum(&root, &out_dir).unwrap();
        assert_eq!(summary.files_scanned, 4);
        assert_eq!(summary.rule_chunks_authoritative, 26); // 2 fixture rules + 24 built-in Embodied NPC JEPA seeds
        assert_eq!(summary.code_chunks, 1);
        assert_eq!(summary.referee_scoped_chunks, 1);
        assert_eq!(summary.quarantined_terminology_chunks, 1);
        let _ = fs::remove_dir_all(&root);
    }
}
