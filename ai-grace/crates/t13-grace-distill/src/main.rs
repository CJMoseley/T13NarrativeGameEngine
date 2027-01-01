use std::env;
use std::path::Path;

use t13_grace_algebra::{Bivector4D, Multivector4D};
use t13_grace_coda::{
    CliffordJepaPredictor, FacetJepaAssessor, GraceCheckpoint, GraceInferenceEngine,
    NpcActionDomain,
};
use t13_grace_core::{GelePacket, ScopeLevel, SplatContentTag};
use t13_grace_distill::{
    build_full_portolan_atlas, build_t13_curriculum, discover_ollama_models,
    evaluate_pure_rust_v09_generation, resolve_gemma4_model, run_llamacpp_teacher_cache,
    run_stage1_warmstart, run_stage2a_pipeline, run_v09_rust_selftest, start_live_viewer_server,
    train_pure_rust_v09, GgufHeader, LiveTelemetrySnapshot, MockGemmaTeacher, SafetensorsHeader,
    SsmDistillStudent, V09RustTrainConfig,
};
use t13_grace_memory::{
    CascadingReferentPyramid, LocalTieredStore, PortolanChainAddress, PortolanFrameNode,
    PortolanSplatAtlas, SplatOriginKind, SplatProvenance, StructuralSplat, StructuralSplatKind,
};
use t13_grace_shadow::{
    AnchorTestCase, AnchorValidationFirewall, FirewallVerdict, ShadowBrain,
    ShadowOptimizationEngine,
};
use t13_grace_store::{
    audit_github_directory, export_paged_manifold_bundle, import_paged_manifold_bundle,
    BundlePortolanRecord, BundleProvenance, BundleSplatRecord, BundleSplatType, ManifoldBundle,
    DEFAULT_PAGE_SIZE_BYTES, MAX_SAFE_PAGE_SIZE_BYTES,
};

fn usage() -> ! {
    eprintln!(
        "Usage:\n  t13-grace-distill --discover-ollama <dir>\n  t13-grace-distill --stage1-warmstart <ollama_dir> <model_tag> <out_dir> [--force]\n  t13-grace-distill --build-curriculum <repo_root> <out_dir>\n  t13-grace-distill --build-curriculum-v0a3 <out_dir> [--text-roots <dir1;dir2>] [--per-tier N] [--tiers A-B] [--seed S]\n  t13-grace-distill --fill-voice-v0a3 <curriculum_dir> [--limit N] [--single-voice] [--rate R] [--dry-run]\n  t13-grace-distill --build-portolan-atlas <curriculum_jsonl> <ckpt_dir> <lsm_out_dir> <paged_atlas_dir> [--page-size-mib N] [--max-code-splats N]\n  t13-grace-distill --distill-stage2a <out_dir> <model_tag> [--ollama-url 127.0.0.1:11434] [--max-prompts N] [--steps N] [--dry-run]\n  t13-grace-distill --distill-llamacpp <out_dir> <model_tag> [--server-url 127.0.0.1:8080] [--max-prompts N] [--n-predict N] [--n-probs N] [--dry-run]\n  t13-grace-distill --verify-checkpoint <file_or_paged_dir>\n  t13-grace-distill --benchmark <file_or_paged_dir> [--tokens N]\n  t13-grace-distill --generate-ids <file_or_paged_dir> <csv_u32_ids> [--tokens N] [--temp F] [--top-k K] [--seed S]\n  t13-grace-distill --assess-word <facet_jepa_path> <word> [--context <ctx>]\n  t13-grace-distill --assess-annex <facet_jepa_path> <root_word> <channel_word>\n  t13-grace-distill --eval-jepa <file_or_paged_dir>\n  t13-grace-distill --package-paged <in_ckpt> <out_dir> [--page-size-mib N] [--ternary-v2]\n  t13-grace-distill --export-canonical-atlas <out_dir> [--page-size-mib N]\n  t13-grace-distill --audit-github <root_dir> [--max-file-mib N] [--max-total-mib N]\n  t13-grace-distill --inspect-gguf <path>\n  t13-grace-distill --inspect-safetensors <path>\n  t13-grace-distill --verify-anchors\n  t13-grace-distill --dry-run-distill\n  t13-grace-distill --selftest-v09-rust\n  t13-grace-distill --train-v09-rust <ai_grace_dir> <run_dir> [--steps N] [--batch-size B] [--seq-len S] [--d-model D] [--rotor-blocks RB] [--markov-cap F] [--save-every K] [--sleep-cycles C] [--auto-resume]\n  t13-grace-distill --eval-v09-rust <ai_grace_dir> <run_dir> [--tokens N]"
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
                                    m.name,
                                    m.tag,
                                    gb,
                                    m.vram_tier.as_str()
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
                        "Curriculum built | files={} | chunks={} | rules_095={} | arch_085={} | code_080={} | referee_3ref={} | quarantined_hp_xp={} | out={:?}",
                        s.files_scanned,
                        s.total_chunks,
                        s.rule_chunks_authoritative,
                        s.arch_chunks,
                        s.code_chunks,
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
        "--build-portolan-atlas" => {
            let (Some(curr), Some(ckpt_dir), Some(lsm_dir), Some(paged_dir)) =
                (args.get(2), args.get(3), args.get(4), args.get(5))
            else {
                usage()
            };
            let mut page_size_bytes = DEFAULT_PAGE_SIZE_BYTES;
            let mut max_code_splats = 2500usize;
            let mut i = 6;
            while i < args.len() {
                match args[i].as_str() {
                    "--page-size-mib" if i + 1 < args.len() => {
                        let mib: usize = args[i + 1].parse().unwrap_or(24);
                        page_size_bytes = mib
                            .saturating_mul(1024 * 1024)
                            .min(MAX_SAFE_PAGE_SIZE_BYTES);
                        i += 2;
                    }
                    "--max-code-splats" if i + 1 < args.len() => {
                        max_code_splats = args[i + 1].parse().unwrap_or(2500);
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            match build_full_portolan_atlas(
                Path::new(curr),
                Path::new(ckpt_dir),
                Path::new(lsm_dir),
                Path::new(paged_dir),
                page_size_bytes,
                max_code_splats,
            ) {
                Ok(s) => {
                    println!(
                        "Full Portolan Atlas built & verified | portolans={} | anchors={} | metrics={} | voids={} | semantics={} | total_splats={} | pages={} | total_bytes={} | crc32=0x{:08x} | lsm={:?} | paged={:?}",
                        s.portolans,
                        s.anchor_splats,
                        s.metric_splats,
                        s.void_splats,
                        s.semantic_splats,
                        s.total_splats,
                        s.bundle_pages,
                        s.bundle_total_bytes,
                        s.bundle_crc32,
                        s.lsm_dir,
                        s.paged_atlas_dir
                    );
                }
                Err(e) => {
                    eprintln!("Portolan Atlas build error: {e}");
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

            match run_stage2a_pipeline(
                Path::new(out),
                tag,
                &ollama_url,
                max_prompts,
                steps,
                dry_run,
            ) {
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
        "--distill-llamacpp" => {
            let (Some(out), Some(tag)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let mut server_url = "127.0.0.1:8080".to_string();
            let mut max_prompts = 16usize;
            let mut n_predict = 16u32;
            let mut n_probs = 64u32;
            let mut dry_run = false;

            let mut i = 4;
            while i < args.len() {
                match args[i].as_str() {
                    "--server-url" if i + 1 < args.len() => {
                        server_url = args[i + 1].clone();
                        i += 2;
                    }
                    "--max-prompts" if i + 1 < args.len() => {
                        max_prompts = args[i + 1].parse().unwrap_or(16);
                        i += 2;
                    }
                    "--n-predict" if i + 1 < args.len() => {
                        n_predict = args[i + 1].parse().unwrap_or(16);
                        i += 2;
                    }
                    "--n-probs" if i + 1 < args.len() => {
                        n_probs = args[i + 1].parse().unwrap_or(64);
                        i += 2;
                    }
                    "--dry-run" => {
                        dry_run = true;
                        i += 1;
                    }
                    _ => i += 1,
                }
            }

            match run_llamacpp_teacher_cache(
                Path::new(out),
                tag,
                &server_url,
                max_prompts,
                n_predict,
                n_probs,
                dry_run,
            ) {
                Ok(r) => {
                    println!(
                        "llama.cpp teacher cache | tag={} | dry_run={} | newly_cached={} | total_cached={} | cache={:?}",
                        r.model_tag,
                        r.dry_run,
                        r.prompts_processed,
                        r.total_cached_records,
                        r.cache_path
                    );
                }
                Err(err) => {
                    eprintln!("llama.cpp teacher error: {err}");
                    std::process::exit(2);
                }
            }
        }
        "--verify-checkpoint" => {
            let Some(path) = args.get(2) else { usage() };
            let ckpt = match GraceCheckpoint::load_any(Path::new(path)) {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("Checkpoint verification FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let v = ckpt.vocab_size;
            let c = ckpt.num_channels;
            let d = ckpt.d_ssm;
            let l = ckpt.num_layers;
            let mut engine = match GraceInferenceEngine::new(ckpt, 1337) {
                Ok(e) => e,
                Err(e) => {
                    eprintln!("Inference engine init FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let step = engine.step_token(1 % v, None, [0.0; 4], ScopeLevel::Player, 0.0);
            let mut ranked: Vec<(usize, f32)> = step.logits.iter().copied().enumerate().collect();
            ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
            let top3: Vec<(usize, f32)> = ranked.into_iter().take(3).collect();
            let gen = engine.generate(
                &[1 % v, 2 % v, 3 % v],
                4,
                0.0,
                1,
                None,
                [0.0; 4],
                ScopeLevel::Player,
            );
            println!(
                "Checkpoint VERIFIED (CRC-32 OK, finite weights OK) | path={} | vocab={} | channels={} | d_ssm={} | layers={} | top3_logits={:?} | greedy_gen={:?}",
                path, v, c, d, l, top3, gen.tokens
            );
        }
        "--benchmark" => {
            let Some(path) = args.get(2) else { usage() };
            let mut n_tok = 32usize;
            let mut i = 3;
            while i < args.len() {
                if args[i] == "--tokens" && i + 1 < args.len() {
                    n_tok = args[i + 1].parse().unwrap_or(32).max(1);
                    i += 2;
                } else {
                    i += 1;
                }
            }
            let t_load = std::time::Instant::now();
            let ckpt = match GraceCheckpoint::load_any(Path::new(path)) {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("Benchmark load FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let load_ms = t_load.elapsed().as_secs_f64() * 1000.0;
            let v = ckpt.vocab_size;
            let c = ckpt.num_channels;
            let d = ckpt.d_ssm;
            let l = ckpt.num_layers;
            let p_slots = ckpt.num_portolan_slots;
            let weight_floats = ckpt.layer_bivectors.len() * 6
                + ckpt.ssm_a.len()
                + ckpt.ssm_b.len()
                + ckpt.ssm_c.len()
                + ckpt.ssm_d.len()
                + ckpt.ssm_delta_w.len()
                + ckpt.jepa_action_head.len()
                + ckpt.layer_mix_u.len()
                + ckpt.layer_mix_v.len()
                + ckpt.cp_route_w.len()
                + ckpt.cp_ssm_a.len()
                + ckpt.cp_ssm_delta_w.len()
                + ckpt.cp_in_proj.len()
                + ckpt.cp_q_proj.len()
                + ckpt.cp_o_proj.len()
                + ckpt.ln_gamma.len()
                + ckpt.final_ln_gamma.len()
                + ckpt.conv_w.len()
                + ckpt.meta_proj_w.len()
                + ckpt.meta_ssm_a.len()
                + ckpt.cp_route_q.len()
                + ckpt.portolan_keys.len()
                + ckpt.tree_bias.len()
                + ckpt.meta_ssm_a_med.len()
                + ckpt.vert_attn_q.len()
                + ckpt.vert_o_proj.len()
                + ckpt.embed_proj.len()
                + if ckpt.tied_embeddings {
                    0
                } else {
                    ckpt.lm_head.len()
                };
            let weight_mib = (weight_floats * 4) as f64 / (1024.0 * 1024.0);
            let mut engine = match GraceInferenceEngine::new(ckpt, 1337) {
                Ok(e) => e,
                Err(e) => {
                    eprintln!("Engine init FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let state_bytes = (engine.ssm_state.len()
                + engine.portolan_states.len()
                + engine.conv_buf.len()
                + engine.meta_states.len()
                + engine.meta_states_med.len()
                + engine.last_latent_y.len())
                * 4;
            let state_kib = state_bytes as f64 / 1024.0;
            // Warmup 1 token
            let _ = engine.step_token(1 % v, None, [0.0; 4], ScopeLevel::Player, 0.0);
            let t_dec = std::time::Instant::now();
            for t in 0..n_tok {
                let _ = engine.step_token(
                    ((t + 2) as u32) % v,
                    None,
                    [0.0; 4],
                    ScopeLevel::Player,
                    0.0,
                );
            }
            let dec_ms = t_dec.elapsed().as_secs_f64() * 1000.0;
            let ms_per_tok = dec_ms / (n_tok as f64);
            let tps = 1000.0 / ms_per_tok.max(1e-6);
            let _ = engine.last_latent_y.len();
            println!(
                "BENCH | path={} | V={} C={} D={} L={} P={} | load_ms={:.2} | weight_ram_mib={:.2} | state_kib={:.1} | cpu_ms_per_tok={:.2} | cpu_tps={:.2}",
                path, v, c, d, l, p_slots, load_ms, weight_mib, state_kib, ms_per_tok, tps
            );
        }
        "--generate-ids" => {
            let (Some(path), Some(csv_ids)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let mut max_new_tokens: usize = 40;
            let mut temperature: f32 = 0.7;
            let mut top_k: usize = 40;
            let mut seed: u64 = 1337;
            let mut i = 4;
            while i < args.len() {
                match args[i].as_str() {
                    "--tokens" if i + 1 < args.len() => {
                        max_new_tokens = args[i + 1].parse().unwrap_or(40).max(1);
                        i += 2;
                    }
                    "--temp" if i + 1 < args.len() => {
                        temperature = args[i + 1].parse().unwrap_or(0.7);
                        i += 2;
                    }
                    "--top-k" if i + 1 < args.len() => {
                        top_k = args[i + 1].parse().unwrap_or(40).max(1);
                        i += 2;
                    }
                    "--seed" if i + 1 < args.len() => {
                        seed = args[i + 1].parse().unwrap_or(1337);
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            let ckpt = match GraceCheckpoint::load_any(Path::new(path)) {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("Generate load FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let v = ckpt.vocab_size as u32;
            let prompt_ids: Vec<u32> = csv_ids
                .split(',')
                .filter_map(|s| s.trim().parse::<u32>().ok())
                .map(|id| id % v)
                .collect();
            let mut engine = match GraceInferenceEngine::new(ckpt, seed) {
                Ok(e) => e,
                Err(e) => {
                    eprintln!("Engine init FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let gen = engine.generate(
                &prompt_ids,
                max_new_tokens,
                temperature,
                top_k,
                None,
                [0.0; 4],
                ScopeLevel::Player,
            );
            let out_csv: Vec<String> = gen.tokens.iter().map(|t| t.to_string()).collect();
            println!("GEN_IDS={}", out_csv.join(","));
        }
        "--assess-word" => {
            let (Some(path), Some(word)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let mut ctx: Option<&str> = None;
            let mut i = 4;
            while i < args.len() {
                if args[i] == "--context" && i + 1 < args.len() {
                    ctx = Some(args[i + 1].as_str());
                    i += 2;
                } else {
                    i += 1;
                }
            }
            let assessor = match FacetJepaAssessor::load(Path::new(path)) {
                Ok(a) => a,
                Err(e) => {
                    eprintln!("FacetJEPA load FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let res = assessor.assess_word(word, ctx, None);
            let top4: Vec<String> = res
                .ranked_facets
                .iter()
                .take(4)
                .map(|(_, n, p)| format!("{n}:{p:.2}"))
                .collect();
            println!(
                "FACET_ASSESS | word={:?} | ctx={:?} | top4=[{}] | role={} | atomic={:.2} ({})",
                res.word,
                res.context.as_deref().unwrap_or(""),
                top4.join(", "),
                res.top_role,
                res.atomicity_prob,
                res.clifford_grade_label
            );
        }
        "--assess-annex" => {
            let (Some(path), Some(root_w), Some(chan_w)) = (args.get(2), args.get(3), args.get(4))
            else {
                usage()
            };
            let assessor = match FacetJepaAssessor::load(Path::new(path)) {
                Ok(a) => a,
                Err(e) => {
                    eprintln!("FacetJEPA load FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let res = assessor.assess_annex_knot(root_w, chan_w);
            println!(
                "ANNEX_KNOT | {} ({}) -> {} ({}) | |u^v|={:.3} | align={:+.3} | {}",
                res.root_word,
                res.root_top_facet,
                res.channel_word,
                res.channel_top_facet,
                res.bivector_norm,
                res.harmonic_alignment,
                res.note
            );
        }
        "--package-paged" => {
            let (Some(in_path), Some(out_dir)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let mut page_size_bytes = DEFAULT_PAGE_SIZE_BYTES;
            let mut ternary_v2 = false;
            let mut i = 4;
            while i < args.len() {
                match args[i].as_str() {
                    "--page-size-mib" if i + 1 < args.len() => {
                        let mib: usize = args[i + 1].parse().unwrap_or(24);
                        page_size_bytes = mib
                            .saturating_mul(1024 * 1024)
                            .min(MAX_SAFE_PAGE_SIZE_BYTES);
                        i += 2;
                    }
                    "--ternary-v2" => {
                        ternary_v2 = true;
                        i += 1;
                    }
                    _ => i += 1,
                }
            }
            let ckpt = match GraceCheckpoint::load_any(Path::new(in_path)) {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("Load error: {e}");
                    std::process::exit(2);
                }
            };
            match ckpt.save_paged_dir(Path::new(out_dir), page_size_bytes, ternary_v2) {
                Ok(m) => {
                    println!(
                        "Paged checkpoint written | format={} | pages={} | total_bytes={} | page_cap={} | crc32=0x{:08x} | out={}",
                        m.payload_format, m.page_count, m.total_bytes, m.page_size_bytes, m.payload_crc32, out_dir
                    );
                }
                Err(e) => {
                    eprintln!("Package error: {e}");
                    std::process::exit(2);
                }
            }
        }
        "--export-canonical-atlas" => {
            let Some(out_dir) = args.get(2) else { usage() };
            let mut page_size_bytes = DEFAULT_PAGE_SIZE_BYTES;
            let mut i = 3;
            while i < args.len() {
                if args[i] == "--page-size-mib" && i + 1 < args.len() {
                    let mib: usize = args[i + 1].parse().unwrap_or(24);
                    page_size_bytes = mib
                        .saturating_mul(1024 * 1024)
                        .min(MAX_SAFE_PAGE_SIZE_BYTES);
                    i += 2;
                } else {
                    i += 1;
                }
            }

            // Build canonical T13 seed Portolan Atlas (4 stacked 4D Portolans + verified Anchor/PureMetric/Void splats)
            let mut atlas = PortolanSplatAtlas::new();
            let frames = [
                (1u64, [0.0, 0.0, 0.0, 0.0], 3u8, 0u32, vec![1, 2, 3, 4]),
                (2u64, [1.0, 0.0, 0.0, 1.0], 3u8, 0u32, vec![2, 1, 3, 4]),
                (3u64, [0.0, 1.0, 0.0, 2.0], 3u8, 0u32, vec![3, 2, 1, 4]),
                (4u64, [0.0, 0.0, 1.0, 3.0], 3u8, 0u32, vec![4, 3, 2, 1]),
            ];
            let mut bundle_portolans = Vec::new();
            for (pid, coords, axis, shared_dim, refs) in frames {
                atlas
                    .insert_portolan(
                        PortolanFrameNode {
                            portolan_id: pid,
                            shard_id: 0,
                            coords,
                            stacking_axis: axis,
                            shared_dim_id: shared_dim,
                            chain_addr: PortolanChainAddress::default(),
                            neighbor_rings: refs.clone(),
                            pheromone_density: 1.0,
                            standing_wave_energy: 1.0,
                        },
                        None,
                    )
                    .unwrap();
                bundle_portolans.push(BundlePortolanRecord {
                    shard_id: 0,
                    portolan_id: pid,
                    coords,
                    stacking_axis: axis,
                    shared_dim_id: shared_dim,
                    referenced_portolans: refs,
                });
            }

            let pyr = CascadingReferentPyramid::encode_from_distances(&[1.0; 63], 15.0);
            let mut mv = Multivector4D::ZERO;
            mv.blades[5] = 0.25; // canonical T13 harmonic e12 curvature
            mv.blades[10] = 0.15; // e34 harmonic balance
            atlas
                .promote_canonical_splat(
                    StructuralSplat {
                        splat_id: 101,
                        shard_id: 0,
                        owner_portolan_id: 1,
                        kind: StructuralSplatKind::PureMetric {
                            multivector: mv,
                            curvature_constant: 1.0,
                            influence_radius: 2.5,
                            coords: [0.0; 4],
                            pyramid: pyr,
                        },
                        provenance: SplatProvenance {
                            creator: "t13-grace-canonical".into(),
                            policy_version: 2,
                            revision_id: 1,
                            parent_revision_id: 0,
                            evidence_summary: "T13 Scale & musical Mode harmonic metric".into(),
                            verified_independently: true,
                            scope: ScopeLevel::Public,
                            content_tag: SplatContentTag::default(),

                            origin_kind: SplatOriginKind::ModelWeights,
                            source_ref: String::new(),
                            first_seen_step: 0,
                            context_hash: 0,
                        },
                    },
                    None,
                )
                .unwrap();

            let mut mv_bytes = Vec::with_capacity(64);
            for b in mv.blades {
                mv_bytes.extend_from_slice(&b.to_le_bytes());
            }
            let bundle = ManifoldBundle {
                format_version: 2,
                portolans: bundle_portolans,
                splats: vec![
                    BundleSplatRecord {
                        splat_id: 101,
                        owner_portolan_id: 1,
                        splat_type: BundleSplatType::PureMetric,
                        revision_id: 1,
                        parent_revision_id: 0,
                        scope: ScopeLevel::Public as u8,
                        content_tag: SplatContentTag::default().to_bytes(),
                        creator: "t13-grace-canonical".into(),
                        provenance: BundleProvenance::default(),
                        cascading_rings: pyr.to_raw_rings(),
                        payload: mv_bytes,
                    },
                    BundleSplatRecord {
                        splat_id: 102,
                        owner_portolan_id: 2,
                        splat_type: BundleSplatType::Void,
                        revision_id: 1,
                        parent_revision_id: 0,
                        scope: ScopeLevel::Public as u8,
                        content_tag: SplatContentTag::default().to_bytes(),
                        creator: "t13-firewall".into(),
                        provenance: BundleProvenance::default(),
                        cascading_rings: pyr.to_raw_rings(),
                        payload: b"FORBIDDEN_HP_XP_ZONE".to_vec(),
                    },
                    BundleSplatRecord {
                        splat_id: 103,
                        owner_portolan_id: 3,
                        splat_type: BundleSplatType::Anchor,
                        revision_id: 1,
                        parent_revision_id: 0,
                        scope: ScopeLevel::Referee as u8,
                        content_tag: SplatContentTag::default().to_bytes(),
                        creator: "t13-referee-guard".into(),
                        provenance: BundleProvenance::default(),
                        cascading_rings: pyr.to_raw_rings(),
                        payload: b"SCOPE_3_REF_BOUNDARY".to_vec(),
                    },
                ],
            };
            match export_paged_manifold_bundle(Path::new(out_dir), &bundle, page_size_bytes) {
                Ok(m) => {
                    let _ = import_paged_manifold_bundle(Path::new(out_dir)).unwrap_or_else(|e| {
                        eprintln!("Round-trip bundle verification failed: {e}");
                        std::process::exit(2);
                    });
                    println!(
                        "Canonical Portolan Atlas paged bundle exported & verified | portolans={} | splats={} | pages={} | total_bytes={} | crc32=0x{:08x} | out={}",
                        bundle.portolans.len(),
                        bundle.splats.len(),
                        m.page_count,
                        m.total_bytes,
                        m.payload_crc32,
                        out_dir
                    );
                }
                Err(e) => {
                    eprintln!("Export canonical atlas failed: {e}");
                    std::process::exit(2);
                }
            }
        }
        "--audit-github" => {
            let Some(root) = args.get(2) else { usage() };
            let mut max_file_mib: u64 = 32;
            let mut max_total_mib: u64 = 800;
            let mut i = 3;
            while i < args.len() {
                match args[i].as_str() {
                    "--max-file-mib" if i + 1 < args.len() => {
                        max_file_mib = args[i + 1].parse().unwrap_or(32);
                        i += 2;
                    }
                    "--max-total-mib" if i + 1 < args.len() => {
                        max_total_mib = args[i + 1].parse().unwrap_or(800);
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            let max_file_bytes = max_file_mib.saturating_mul(1024 * 1024);
            let max_total_bytes = max_total_mib.saturating_mul(1024 * 1024);
            match audit_github_directory(Path::new(root), max_file_bytes, max_total_bytes) {
                Ok(rep) => {
                    println!(
                        "GitHub Preflight Audit | passed={} | files={} | total_mib={:.2}/{:.0} | largest_mib={:.2}/{:.0} ({:?}) | paged_manifests_verified={}",
                        rep.passed(),
                        rep.files_scanned,
                        (rep.total_bytes as f64) / (1024.0 * 1024.0),
                        max_total_mib as f64,
                        (rep.largest_file_bytes as f64) / (1024.0 * 1024.0),
                        max_file_mib as f64,
                        rep.largest_file_path,
                        rep.paged_manifests_verified
                    );
                    if !rep.passed() {
                        for v in &rep.violations {
                            eprintln!("  VIOLATION: {v}");
                        }
                        std::process::exit(3);
                    }
                }
                Err(e) => {
                    eprintln!("GitHub audit error: {e}");
                    std::process::exit(2);
                }
            }
        }
        "--generate-text" => {
            let (Some(ckpt_dir), Some(prompt)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let mut max_new_tokens: usize = 32;
            let mut temperature: f32 = 0.5;
            let mut top_k: usize = 40;
            let mut seed: u64 = 1337;
            let mut atlas_dir: Option<String> = None;
            let mut viewer_scope = ScopeLevel::Player;
            let mut i = 4;
            while i < args.len() {
                match args[i].as_str() {
                    "--tokens" if i + 1 < args.len() => {
                        max_new_tokens = args[i + 1].parse().unwrap_or(32).max(1);
                        i += 2;
                    }
                    "--temp" if i + 1 < args.len() => {
                        temperature = args[i + 1].parse().unwrap_or(0.5);
                        i += 2;
                    }
                    "--top-k" if i + 1 < args.len() => {
                        top_k = args[i + 1].parse().unwrap_or(40).max(1);
                        i += 2;
                    }
                    "--seed" if i + 1 < args.len() => {
                        seed = args[i + 1].parse().unwrap_or(1337);
                        i += 2;
                    }
                    "--atlas" if i + 1 < args.len() => {
                        atlas_dir = Some(args[i + 1].clone());
                        i += 2;
                    }
                    "--scope" if i + 1 < args.len() => {
                        viewer_scope = match args[i + 1].to_ascii_lowercase().as_str() {
                            "referee" | "ref" | "3" => ScopeLevel::Referee,
                            "public" | "1" => ScopeLevel::Public,
                            _ => ScopeLevel::Player,
                        };
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            let dir = Path::new(ckpt_dir);
            let tok_path = dir.join("bpe_tokenizer.json");
            let tok = match t13_grace_coda::GraceBpeTokenizer::from_file(&tok_path) {
                Ok(t) => t,
                Err(e) => {
                    eprintln!("Tokenizer load FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let atlas = atlas_dir.as_ref().and_then(|ad| {
                match t13_grace_coda::load_portolan_atlas_from_bundle_dir(Path::new(ad)) {
                    Ok(a) => Some(a),
                    Err(e) => {
                        eprintln!("Atlas load warning ({ad}): {e}");
                        None
                    }
                }
            });
            let ckpt = match GraceCheckpoint::load_any(dir) {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("Checkpoint load FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let mut engine = match GraceInferenceEngine::new(ckpt, seed) {
                Ok(e) => e,
                Err(e) => {
                    eprintln!("Engine init FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let t0 = std::time::Instant::now();
            let (text, res, qpos) = engine.generate_text(
                &tok,
                prompt,
                max_new_tokens,
                temperature,
                top_k,
                atlas.as_ref(),
                viewer_scope,
            );
            let dt_ms = t0.elapsed().as_secs_f64() * 1000.0;
            let anchors = atlas
                .as_ref()
                .map(|a| t13_grace_coda::retrieve_top_anchors(a, qpos, viewer_scope, 3))
                .unwrap_or_default();
            let anchor_names: Vec<String> = anchors.into_iter().map(|(_, n, _)| n).collect();
            println!(
                "TEXT={:?}\nVOID_PENALTY={:.4} | HALTED={} | ANCHORS={:?} | ELAPSED_MS={:.2}",
                text, res.max_void_penalty, res.halted_by_nodens, anchor_names, dt_ms
            );
        }
        "--tokenize" => {
            let (Some(tok_path), Some(text)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let tok = match t13_grace_coda::GraceBpeTokenizer::from_file(Path::new(tok_path)) {
                Ok(t) => t,
                Err(e) => {
                    eprintln!("Tokenizer load FAILED: {e}");
                    std::process::exit(2);
                }
            };
            let ids = tok.encode(text);
            let csv = ids
                .iter()
                .map(|i| i.to_string())
                .collect::<Vec<_>>()
                .join(",");
            println!("IDS={csv}");
        }
        "--eval-jepa" => {
            let Some(ckpt_path) = args.get(2) else {
                usage()
            };
            let p = Path::new(ckpt_path);
            let ckpt = if p.is_dir() {
                GraceCheckpoint::load_paged_dir(p)
            } else {
                GraceCheckpoint::load_from_file(p)
            }
            .unwrap_or_else(|e| {
                eprintln!("Checkpoint load error: {e}");
                std::process::exit(2);
            });
            let d = ckpt.d_ssm as usize;
            let has_head = ckpt.jepa_action_head.len() == 6 * d;
            println!(
                "JEPA_EVAL | d_ssm={} | jepa_action_head_len={} | trained_head={}",
                d,
                ckpt.jepa_action_head.len(),
                has_head
            );
            if !has_head {
                eprintln!("Checkpoint has no 6x{d} jepa_action_head");
                std::process::exit(3);
            }
            let mut engine = GraceInferenceEngine::new(ckpt, 7).unwrap_or_else(|e| {
                eprintln!("Engine init error: {e}");
                std::process::exit(2);
            });
            let t0 = std::time::Instant::now();
            let mut ok = 0usize;
            for dom in NpcActionDomain::ALL {
                let idx = dom.as_index();
                engine.last_latent_y =
                    engine.checkpoint.jepa_action_head[idx * d..(idx + 1) * d].to_vec();
                let probs = CliffordJepaPredictor::predict_domain_distribution(&engine).unwrap();
                let (top_i, top_p) = probs
                    .iter()
                    .enumerate()
                    .max_by(|a, b| a.1.total_cmp(b.1))
                    .unwrap();
                let hit = top_i == idx;
                if hit {
                    ok += 1;
                }
                println!(
                    "  domain={:<16} | pred={:<16} (p={:.3}) | {}",
                    dom.label(),
                    NpcActionDomain::ALL[top_i].label(),
                    top_p,
                    if hit { "OK" } else { "MISS" }
                );
            }
            let dt_ms = t0.elapsed().as_secs_f64() * 1000.0;
            println!("JEPA_HEAD_CHECK | separable={ok}/6 | elapsed_ms={dt_ms:.3}");
        }
        "--inspect-gele" => {
            let Some(path) = args.get(2) else { usage() };
            match t13_grace_coda::GeleFile::load_from_file(Path::new(path)) {
                Ok(gf) => {
                    let file_bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
                    println!(
                        "GELE VERIFIED (T13GELE1, CRC-32 OK) | id={} | display_name={} | t13nge_id={} | mode={} | game={} | genre={} | tags={:?} | author={} | ckpt_crc32=0x{:08x} | file_bytes={} | packet_bytes=256\n  SUMMARY: {}",
                        gf.profile.profile_id,
                        gf.display_name,
                        gf.t13nge_id,
                        gf.profile.mode.as_str(),
                        gf.profile.game,
                        gf.profile.genre,
                        gf.profile.tags,
                        gf.author,
                        gf.ckpt_crc32,
                        file_bytes,
                        gf.summary
                    );
                }
                Err(e) => {
                    eprintln!("GELE inspect error: {e}");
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
            let payload =
                brain.step_bivector_descent(&Bivector4D::new(0.02, 0.0, 0.0, 0.0, 0.0, 0.0), 0.5);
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
        "--build-curriculum-v0a3" => {
            let Some(out_dir) = args.get(2) else { usage() };
            let mut cfg = t13_grace_distill::curriculum_v0a3::V0a3Config {
                out_dir: Path::new(out_dir).to_path_buf(),
                text_roots: Vec::new(),
                per_tier: 20,
                tiers: 1..=4,
                seed: 13,
            };
            let mut i = 3;
            while i < args.len() {
                match args[i].as_str() {
                    "--text-roots" => {
                        if let Some(v) = args.get(i + 1) {
                            cfg.text_roots = v
                                .split(';')
                                .filter(|s| !s.trim().is_empty())
                                .map(|s| Path::new(s.trim()).to_path_buf())
                                .collect();
                        }
                        i += 2;
                    }
                    "--per-tier" => {
                        if let Some(v) = args.get(i + 1).and_then(|s| s.parse::<usize>().ok()) {
                            cfg.per_tier = v.max(1);
                        }
                        i += 2;
                    }
                    "--tiers" => {
                        if let Some(v) = args.get(i + 1) {
                            let mut parts = v.split('-').filter_map(|p| p.parse::<u8>().ok());
                            if let (Some(a), Some(b)) = (parts.next(), parts.next()) {
                                cfg.tiers = a.min(b)..=a.max(b);
                            }
                        }
                        i += 2;
                    }
                    "--seed" => {
                        if let Some(v) = args.get(i + 1).and_then(|s| s.parse::<u64>().ok()) {
                            cfg.seed = v;
                        }
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            match t13_grace_distill::curriculum_v0a3::build_v0a3_curriculum(&cfg) {
                Ok(summary) => {
                    for ((tier, domain), count) in summary.counts {
                        println!("V0A3_CURRICULUM | tier={tier} domain={domain} count={count}");
                    }
                }
                Err(e) => {
                    eprintln!("V0A3_CURRICULUM_FAILED: {e}");
                    std::process::exit(2);
                }
            }
        }
        "--fill-voice-v0a3" => {
            let Some(curriculum_dir) = args.get(2) else {
                usage()
            };
            let mut cfg = t13_grace_distill::curriculum_v0a3::voice_filler::VoiceFillConfig {
                curriculum_dir: Path::new(curriculum_dir).to_path_buf(),
                all_voices: true,
                max_items: None,
                rate: 0,
                dry_run: false,
            };
            let mut i = 3;
            while i < args.len() {
                match args[i].as_str() {
                    "--limit" => {
                        if let Some(v) = args.get(i + 1).and_then(|s| s.parse::<usize>().ok()) {
                            cfg.max_items = Some(v);
                        }
                        i += 2;
                    }
                    "--single-voice" => {
                        cfg.all_voices = false;
                        i += 1;
                    }
                    "--rate" => {
                        if let Some(v) = args.get(i + 1).and_then(|s| s.parse::<i32>().ok()) {
                            cfg.rate = v.clamp(-5, 5);
                        }
                        i += 2;
                    }
                    "--dry-run" => {
                        cfg.dry_run = true;
                        i += 1;
                    }
                    _ => i += 1,
                }
            }
            match t13_grace_distill::curriculum_v0a3::voice_filler::fill_voice_pending_sapi(&cfg) {
                Ok(rep) => {
                    println!(
                        "V0A3_VOICE_FILL | voices={} | jobs={} | wavs_written={}",
                        rep.voices_detected.join(","),
                        rep.jobs_found,
                        rep.wavs_written
                    );
                }
                Err(e) => {
                    eprintln!("V0A3_VOICE_FILL_FAILED: {e}");
                    std::process::exit(2);
                }
            }
        }
        "--selftest-v09-rust" => {
            if let Err(e) = run_v09_rust_selftest() {
                eprintln!("V09_RUST_SELFTEST_FAILED: {e}");
                std::process::exit(2);
            }
        }
        "--train-v09-rust" => {
            let (Some(ai_grace_dir), Some(run_dir)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let mut cfg = V09RustTrainConfig::new(
                Path::new(ai_grace_dir).to_path_buf(),
                Path::new(run_dir).to_path_buf(),
            );
            let mut i = 4;
            while i < args.len() {
                match args[i].as_str() {
                    "--steps" if i + 1 < args.len() => {
                        cfg.steps = args[i + 1].parse().unwrap_or(cfg.steps);
                        i += 2;
                    }
                    "--batch-size" if i + 1 < args.len() => {
                        cfg.batch_size = args[i + 1].parse().unwrap_or(cfg.batch_size).max(1);
                        i += 2;
                    }
                    "--seq-len" if i + 1 < args.len() => {
                        cfg.seq_len = args[i + 1].parse().unwrap_or(cfg.seq_len).max(4);
                        i += 2;
                    }
                    "--d-model" if i + 1 < args.len() => {
                        cfg.d_model = args[i + 1].parse().unwrap_or(cfg.d_model).max(16);
                        i += 2;
                    }
                    "--rotor-blocks" if i + 1 < args.len() => {
                        cfg.rotor_blocks = args[i + 1].parse().unwrap_or(cfg.rotor_blocks).max(1);
                        i += 2;
                    }
                    "--block-depth" if i + 1 < args.len() => {
                        cfg.block_depth = args[i + 1].parse().unwrap_or(cfg.block_depth).max(1);
                        i += 2;
                    }
                    "--viewer-port" if i + 1 < args.len() => {
                        cfg.viewer_port = args[i + 1].parse().unwrap_or(cfg.viewer_port);
                        i += 2;
                    }
                    "--markov-cap" if i + 1 < args.len() => {
                        cfg.markov_cap = args[i + 1].parse().unwrap_or(cfg.markov_cap);
                        i += 2;
                    }
                    "--save-every" if i + 1 < args.len() => {
                        cfg.save_every = args[i + 1].parse().unwrap_or(cfg.save_every).max(1);
                        i += 2;
                    }
                    "--sleep-cycles" if i + 1 < args.len() => {
                        cfg.sleep_cycles = args[i + 1].parse().unwrap_or(cfg.sleep_cycles);
                        i += 2;
                    }
                    "--auto-resume" => {
                        cfg.auto_resume = true;
                        i += 1;
                    }
                    _ => i += 1,
                }
            }
            if let Err(e) = train_pure_rust_v09(&cfg) {
                eprintln!("V09_RUST_TRAIN_FAILED: {e}");
                std::process::exit(2);
            }
        }
        "--eval-v09-rust" => {
            let (Some(ai_grace_dir), Some(run_dir)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let mut max_new_tokens = 32usize;
            let mut i = 4;
            while i < args.len() {
                if args[i] == "--tokens" && i + 1 < args.len() {
                    max_new_tokens = args[i + 1].parse().unwrap_or(32).max(1);
                    i += 2;
                } else {
                    i += 1;
                }
            }
            if let Err(e) = evaluate_pure_rust_v09_generation(
                Path::new(ai_grace_dir),
                Path::new(run_dir),
                max_new_tokens,
            ) {
                eprintln!("V09_RUST_EVAL_FAILED: {e}");
                std::process::exit(2);
            }
        }
        "--serve-viewer" => {
            let (Some(ai_grace_dir), Some(run_dir)) = (args.get(2), args.get(3)) else {
                usage()
            };
            let mut port = 13137u16;
            let mut i = 4;
            while i < args.len() {
                if args[i] == "--port" && i + 1 < args.len() {
                    port = args[i + 1].parse().unwrap_or(13137);
                    i += 2;
                } else {
                    i += 1;
                }
            }
            let atlas_idx = Path::new(ai_grace_dir)
                .join("distill_out")
                .join("v09_statistical_atlas")
                .join("atlas_index.json");
            let state =
                std::sync::Arc::new(std::sync::Mutex::new(LiveTelemetrySnapshot::default()));
            if let Some((actual, handle)) = start_live_viewer_server(
                port,
                atlas_idx,
                state,
                Path::new(run_dir).to_path_buf(),
                true,
            ) {
                println!("GRACE_VIEWER_URL | http://127.0.0.1:{actual}/ (standalone)");
                let _ = handle.join();
            } else {
                eprintln!(
                    "Failed to bind viewer server on ports {port}..={}",
                    port + 2
                );
                std::process::exit(2);
            }
        }
        other => {
            eprintln!("Unknown flag: {other}");
            usage();
        }
    }
}
