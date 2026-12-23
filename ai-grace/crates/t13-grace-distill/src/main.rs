use std::env;
use std::path::Path;

use t13_grace_algebra::{Bivector4D, Multivector4D};
use t13_grace_core::{GelePacket, ScopeLevel};
use t13_grace_distill::{
    build_t13_curriculum, discover_ollama_models, resolve_gemma4_model, run_stage1_warmstart,
    run_stage2a_pipeline, GgufHeader, MockGemmaTeacher, SafetensorsHeader, SsmDistillStudent,
};
use t13_grace_memory::LocalTieredStore;
use t13_grace_shadow::{
    AnchorTestCase, AnchorValidationFirewall, FirewallVerdict, ShadowBrain,
    ShadowOptimizationEngine,
};

fn usage() -> ! {
    eprintln!(
        "Usage:\n  t13-grace-distill --discover-ollama <dir>\n  t13-grace-distill --stage1-warmstart <ollama_dir> <model_tag> <out_dir> [--force]\n  t13-grace-distill --build-curriculum <repo_root> <out_dir>\n  t13-grace-distill --distill-stage2a <out_dir> <model_tag> [--ollama-url 127.0.0.1:11434] [--max-prompts N] [--steps N] [--dry-run]\n  t13-grace-distill --inspect-gguf <path>\n  t13-grace-distill --inspect-safetensors <path>\n  t13-grace-distill --verify-anchors\n  t13-grace-distill --dry-run-distill"
    );
    std::process::exit(1);
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        usage();
    }

    match args[1].as_str() {
        "--discover-ollama" => {
            let Some(dir) = args.get(2) else { usage() };
            match discover_ollama_models(Path::new(dir), Some("gemma4")) {
                Ok(models) => {
                    println!("Found {} local Gemma 4 model(s) in {dir}:", models.len());
                    for m in models {
                        let gb = m.size_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
                        match GgufHeader::parse_file(&m.blob_path) {
                            Ok(hdr) => {
                                println!(
                                    "  {}:{} | {:.2} GB | {} | GGUF v{} | arch={:?} | vocab={} | tensors={} | emb={:?} | blocks={:?}",
                                    m.name,
                                    m.tag,
                                    gb,
                                    m.vram_tier.as_str(),
                                    hdr.version,
                                    hdr.architecture,
                                    hdr.vocab.len(),
                                    hdr.tensors.len(),
                                    hdr.embedding_length,
                                    hdr.block_count
                                );
                            }
                            Err(e) => {
                                println!(
                                    "  {}:{} | {:.2} GB | {} | header error: {e}",
                                    m.name, m.tag, gb, m.vram_tier.as_str()
                                );
                            }
                        }
                    }
                }
                Err(e) => {
                    eprintln!("Discovery error: {e}");
                    std::process::exit(2);
                }
            }
        }
        "--stage1-warmstart" => {
            let (Some(dir), Some(sel), Some(out)) = (args.get(2), args.get(3), args.get(4)) else {
                usage()
            };
            let force = args.iter().any(|a| a == "--force");
            let entry = match resolve_gemma4_model(Path::new(dir), sel) {
                Ok(e) => e,
                Err(err) => {
                    eprintln!("{err}");
                    std::process::exit(2);
                }
            };
            match run_stage1_warmstart(&entry.blob_path, &entry.tag, Path::new(out), 65536, force) {
                Ok(s) => {
                    println!(
                        "Stage 1 warm-start | tag={} | resumed={} | vocab={} | tensors={} | block_seeds={} | sampled_bytes={} | pack={:?}",
                        s.model_tag,
                        s.skipped_resumed,
                        s.vocab_size,
                        s.tensor_count,
                        s.block_seeds,
                        s.sampled_bytes,
                        s.pack_path
                    );
                }
                Err(err) => {
                    eprintln!("Stage 1 error: {err}");
                    std::process::exit(2);
                }
            }
        }
        "--build-curriculum" => {
            let (Some(repo_root), Some(out)) = (args.get(2), args.get(3)) else {
                usage()
            };
            match build_t13_curriculum(Path::new(repo_root), Path::new(out)) {
                Ok(s) => {
                    println!(
                        "Curriculum built | files={} | chunks={} | authoritative_095={} | referee_3ref={} | quarantined_hp_xp={} | out={:?}",
                        s.files_scanned,
                        s.total_chunks,
                        s.rule_chunks_authoritative,
                        s.referee_scoped_chunks,
                        s.quarantined_terminology_chunks,
                        s.curriculum_path
                    );
                }
                Err(err) => {
                    eprintln!("Curriculum error: {err}");
                    std::process::exit(2);
                }
            }
        }
        "--distill-stage2a" => {
            let (Some(out), Some(tag)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let mut ollama_url = "127.0.0.1:11434".to_string();
            let mut max_prompts = 16usize;
            let mut steps = 200usize;
            let mut dry_run = false;

            let mut i = 4;
            while i < args.len() {
                match args[i].as_str() {
                    "--ollama-url" if i + 1 < args.len() => {
                        ollama_url = args[i + 1].clone();
                        i += 2;
                    }
                    "--max-prompts" if i + 1 < args.len() => {
                        max_prompts = args[i + 1].parse().unwrap_or(16);
                        i += 2;
                    }
                    "--steps" if i + 1 < args.len() => {
                        steps = args[i + 1].parse().unwrap_or(200);
                        i += 2;
                    }
                    "--dry-run" => {
                        dry_run = true;
                        i += 1;
                    }
                    _ => i += 1,
                }
            }

            match run_stage2a_pipeline(Path::new(out), tag, &ollama_url, max_prompts, steps, dry_run) {
                Ok(r) => {
                    println!(
                        "Stage 2a | tag={} | dry_run={} | cached_prompts={} | initial_kl={:.6} | final_kl={:.6} | anchors={}/{} | stage2b_unlocked={}",
                        r.model_tag,
                        r.dry_run,
                        r.cached_prompts,
                        r.initial_kl,
                        r.final_kl,
                        r.anchors_approved,
                        r.anchors_approved + r.anchors_rejected,
                        r.stage2b_unlocked
                    );
                }
                Err(err) => {
                    eprintln!("Stage 2a error: {err}");
                    std::process::exit(2);
                }
            }
        }
        "--inspect-gguf" => {
            let Some(path) = args.get(2) else { usage() };
            match GgufHeader::parse_file(Path::new(path)) {
                Ok(hdr) => {
                    println!(
                        "GGUF v{} | arch={:?} | vocab={} | tensors={} | data_start={} | size={} bytes",
                        hdr.version,
                        hdr.architecture,
                        hdr.vocab.len(),
                        hdr.tensors.len(),
                        hdr.data_start_offset,
                        hdr.file_size
                    );
                }
                Err(e) => {
                    eprintln!("GGUF parse error: {e}");
                    std::process::exit(2);
                }
            }
        }
        "--inspect-safetensors" => {
            let Some(path) = args.get(2) else { usage() };
            match SafetensorsHeader::parse_file(Path::new(path)) {
                Ok(hdr) => {
                    println!(
                        "Safetensors | tensors={} | data_base={} | size={} bytes",
                        hdr.tensors.len(),
                        hdr.data_base_offset,
                        hdr.file_size
                    );
                }
                Err(e) => {
                    eprintln!("Safetensors parse error: {e}");
                    std::process::exit(2);
                }
            }
        }
        "--verify-anchors" => {
            let mut input = GelePacket::default();
            input.multivector_channels[1] = 1.0;
            let fw = AnchorValidationFirewall::new(vec![AnchorTestCase {
                anchor_id: 1,
                input_bundle: input,
                expected_attractor: Multivector4D::vector(1.0, 0.0, 0.0, 0.0),
                max_drift_tolerance: 0.1,
                required_scope: ScopeLevel::Player,
            }]);
            let mut store = LocalTieredStore::in_memory();
            let mut brain = ShadowBrain::new(13);
            let payload = brain.step_bivector_descent(&Bivector4D::new(0.02, 0.0, 0.0, 0.0, 0.0, 0.0), 0.5);
            let verdict = brain.run_anchor_firewall(&payload, &fw, &mut store);
            println!("Anchor Firewall self-test: {verdict:?}");
            if verdict != FirewallVerdict::Approved {
                std::process::exit(3);
            }
        }
        "--dry-run-distill" => {
            let teacher = MockGemmaTeacher {
                target_logits: vec![2.5, 0.5, -0.5, 1.2, -1.0, 0.1, 3.0, -0.2],
            };
            let mut student = SsmDistillStudent::new(8);
            let report = student.distill_stage2a(&teacher, 200, 0.5, 0.01);
            println!(
                "Stage 2a dry-run distillation | initial_kl={:.6} | final_kl={:.6} | steps={} | stage2b_unlocked={}",
                report.initial_kl, report.final_kl, report.steps_run, report.stage2b_unlocked
            );
        }
        other => {
            eprintln!("Unknown flag: {other}");
            usage();
        }
    }
}
