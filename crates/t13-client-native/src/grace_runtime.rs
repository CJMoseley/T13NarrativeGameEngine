//! Direct in-process `T13-GRACE` runtime embedded inside `t13-client-native`.
//! Zero external crates.io dependencies. Zero HTTP hop for native Rust callers.
//! Also exposes JSON request handlers for the loopback `--serve-bridge` server.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Instant;

use t13_grace_coda::mini_json::{json_escape, parse_json, JsonValue};
use t13_grace_coda::{
    estimate_query_pos_from_tokens, execute_offload_job_on_worker, gele_from_hex, gele_to_hex,
    load_portolan_atlas_from_bundle_dir, pack_state_to_gele, retrieve_top_anchors,
    verify_offload_receipt_with_spotcheck, AdaptiveLoopConfig, AdaptiveLoopPolicy,
    BrainLobeRegistry, BranchCombineMode, CachedSsmState, CliffordJepaPredictor, ComputeNodeRole,
    EmbodiedActionCandidate, EmbodiedSensorFrame, EngramCacheKey, FacetJepaAssessor, GeleFile,
    GenerationConstraints, GraceBpeTokenizer, GraceCheckpoint, GraceInferenceEngine,
    GraceProfileMode, GraceStateProfile, GuideIndex, InferenceGuide, JepaCandidateOption,
    JepaDecisionGoal, NpcActionDomain, OffloadExecutionReceipt, OffloadJobEnvelope,
    OffloadWorkerDescriptor, PeerTrustLedger, SensorComputeTier, SsmEngramCache, ThinkingEffort,
    ThoughtPattern, VerificationVerdict,
};
use t13_grace_core::{validate_diegetic_text, validate_t13_terminology, ScopeLevel};
use t13_grace_memory::{evaluate_ephemeral_context_region, PortolanSplatAtlas};
use t13_grace_store::crc32_ieee;

pub struct GraceRuntime {
    pub models_dir: PathBuf,
    pub state_dir: PathBuf,
    pub gele_dir: PathBuf,
    pub engine: GraceInferenceEngine,
    pub tokenizer: GraceBpeTokenizer,
    pub atlas: Option<PortolanSplatAtlas>,
    pub facet_jepa: Option<FacetJepaAssessor>,
    pub lobe_registry: BrainLobeRegistry,
    pub trust_ledger: PeerTrustLedger,
    pub engram_cache: SsmEngramCache,
    pub guide_index: GuideIndex,
    pub profiles: BTreeMap<String, (GraceStateProfile, EngramCacheKey, CachedSsmState)>,
    pub checkpoint_crc32: u32,
    pub diegetic_ban_mask: Vec<bool>,
}

fn sanitize_profile_id(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(64));
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            out.push(ch);
        } else if ch.is_whitespace() || ch == '.' {
            out.push('_');
        }
        if out.len() >= 64 {
            break;
        }
    }
    if out.is_empty() {
        "default".to_string()
    } else {
        out
    }
}

fn parse_string_vec(v: Option<&JsonValue>) -> Vec<String> {
    v.and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn scope_from_value(v: Option<&JsonValue>, default: ScopeLevel) -> ScopeLevel {
    match v {
        Some(JsonValue::Number(n)) => match *n as i64 {
            0 => ScopeLevel::Dev,
            1 => ScopeLevel::Public,
            2 => ScopeLevel::Player,
            3 => ScopeLevel::Referee,
            9 => ScopeLevel::Private,
            _ => default,
        },
        Some(JsonValue::String(s)) => match s.to_ascii_lowercase().as_str() {
            "dev" | "0" => ScopeLevel::Dev,
            "public" | "1" => ScopeLevel::Public,
            "player" | "2" => ScopeLevel::Player,
            "referee" | "ref" | "3" => ScopeLevel::Referee,
            "private" | "9" => ScopeLevel::Private,
            _ => default,
        },
        _ => default,
    }
}

fn domain_from_str(s: &str) -> NpcActionDomain {
    match s.to_ascii_lowercase().as_str() {
        "navigation" | "nav" | "move" => NpcActionDomain::Navigation,
        "combatattack" | "combat" | "attack" => NpcActionDomain::CombatAttack,
        "speechchoice" | "speech" | "dialogue" => NpcActionDomain::SpeechChoice,
        "emotionalshift" | "emotion" | "emotional" => NpcActionDomain::EmotionalShift,
        "cardplay" | "card" => NpcActionDomain::CardPlay,
        "environmentsolve" | "environment" | "solve" => NpcActionDomain::EnvironmentSolve,
        _ => NpcActionDomain::EnvironmentSolve,
    }
}

fn worker_role_from_value(v: Option<&JsonValue>) -> ComputeNodeRole {
    match v {
        Some(JsonValue::String(s)) => match s.to_ascii_lowercase().as_str() {
            "authoritativehost" | "host" => ComputeNodeRole::AuthoritativeHost,
            "dedicatednonplayernode" | "dedicated" => ComputeNodeRole::DedicatedNonPlayerNode,
            _ => ComputeNodeRole::PeerPlayerWorker,
        },
        _ => ComputeNodeRole::PeerPlayerWorker,
    }
}

fn parse_f64_array4(v: Option<&JsonValue>, default: [f64; 4]) -> [f64; 4] {
    let Some(arr) = v.and_then(|x| x.as_array()) else {
        return default;
    };
    let mut out = default;
    for i in 0..4.min(arr.len()) {
        if let Some(n) = arr[i].as_f64() {
            out[i] = n;
        }
    }
    out
}

fn parse_f32_array4(v: Option<&JsonValue>, default: [f32; 4]) -> [f32; 4] {
    let Some(arr) = v.and_then(|x| x.as_array()) else {
        return default;
    };
    let mut out = default;
    for i in 0..4.min(arr.len()) {
        if let Some(n) = arr[i].as_f64() {
            out[i] = n as f32;
        }
    }
    out
}

fn parse_f32_array8(v: Option<&JsonValue>, default: [f32; 8]) -> [f32; 8] {
    let Some(arr) = v.and_then(|x| x.as_array()) else {
        return default;
    };
    let mut out = default;
    for i in 0..8.min(arr.len()) {
        if let Some(n) = arr[i].as_f64() {
            out[i] = n as f32;
        }
    }
    out
}

fn resolve_models_dir(root: &Path) -> Option<PathBuf> {
    let candidates = [root.join("ai-grace").join("models"), root.join("models")];
    for c in candidates {
        if c.join("t13-grace-gemma4-all-stage6").is_dir() {
            return Some(c);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent();
        for _ in 0..5 {
            if let Some(dir) = cur {
                let cand = dir.join("ai-grace").join("models");
                if cand.join("t13-grace-gemma4-all-stage6").is_dir() {
                    return Some(cand);
                }
                cur = dir.parent();
            } else {
                break;
            }
        }
    }
    None
}

fn read_manifest_crc32(ckpt_dir: &Path, fallback_vocab: u32, fallback_layers: u32) -> u32 {
    let mf = ckpt_dir.join("manifest.t13ckpt.json");
    if let Ok(raw) = std::fs::read_to_string(mf) {
        if let Ok(val) = parse_json(&raw) {
            if let Some(s) = val.get("payload_crc32").and_then(|v| v.as_str()) {
                let hex = s.trim_start_matches("0x").trim_start_matches("0X");
                if let Ok(crc) = u32::from_str_radix(hex, 16) {
                    return crc;
                }
            }
        }
    }
    let seed = format!("t13gckp6:{}:{}", fallback_vocab, fallback_layers);
    crc32_ieee(seed.as_bytes())
}

impl GraceRuntime {
    pub fn discover_and_load(root: &Path) -> Result<Self, String> {
        Self::discover_and_load_with_ckpt(root, None)
    }

    pub fn discover_and_load_with_ckpt(
        root: &Path,
        ckpt_override: Option<&Path>,
    ) -> Result<Self, String> {
        let models_dir = resolve_models_dir(root)
            .ok_or_else(|| format!("Could not locate ai-grace/models under {:?}", root))?;
        let default_ckpt_dir = models_dir.join("t13-grace-gemma4-all-stage6");
        let ckpt_dir = ckpt_override
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| default_ckpt_dir.clone());
        let tok_path = if ckpt_dir.join("bpe_tokenizer.json").is_file() {
            ckpt_dir.join("bpe_tokenizer.json")
        } else {
            default_ckpt_dir.join("bpe_tokenizer.json")
        };

        let ckpt = GraceCheckpoint::load_any(&ckpt_dir)?;
        let checkpoint_crc32 = read_manifest_crc32(&ckpt_dir, ckpt.vocab_size, ckpt.num_layers);
        let engine = GraceInferenceEngine::new(ckpt, 1337)?;
        let tokenizer = GraceBpeTokenizer::from_file(&tok_path)?;

        let atlas_dir = models_dir.join("t13-canonical-atlas");
        let atlas = if atlas_dir.is_dir() {
            load_portolan_atlas_from_bundle_dir(&atlas_dir).ok()
        } else {
            None
        };

        let fjep_path = models_dir.join("t13-facet-jepa").join("facet_jepa.t13fjep");
        let facet_jepa = if fjep_path.is_file() {
            FacetJepaAssessor::load(&fjep_path).ok()
        } else {
            None
        };

        let state_dir = root
            .join("ai-grace")
            .join("distill_out")
            .join("saved_states");
        let gele_dir = models_dir.join("gele_library");
        let v_size = engine.checkpoint.vocab_size as usize;
        let mut diegetic_ban_mask = vec![false; v_size];
        for tid in 0..v_size {
            let s = tokenizer.decode(&[tid as u32]);
            let sl = s.to_ascii_lowercase();
            if sl.contains("t13")
                || sl.contains("t13nge")
                || sl.contains("mcp")
                || sl.contains("##")
                || sl.contains("```")
                || sl.contains("|**")
                || s.trim() == "HP"
                || s.trim() == "XP"
                || sl.contains(" hp ")
                || sl.contains(" xp ")
            {
                diegetic_ban_mask[tid] = true;
            }
        }

        Ok(Self {
            models_dir,
            state_dir,
            gele_dir,
            engine,
            tokenizer,
            atlas,
            facet_jepa,
            lobe_registry: BrainLobeRegistry::with_default_grace_lobes(),
            trust_ledger: PeerTrustLedger::default(),
            engram_cache: SsmEngramCache::new(32),
            guide_index: GuideIndex::new(),
            profiles: BTreeMap::new(),
            checkpoint_crc32,
            diegetic_ban_mask,
        })
    }

    pub fn handle_pipeline_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let prompt = req
            .get("prompt")
            .and_then(|v| v.as_str())
            .ok_or("Missing 'prompt'")?;
        let max_tokens = req
            .get("maxTokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(32)
            .clamp(1, 256) as usize;
        let temperature = req
            .get("temperature")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.45) as f32;
        let top_k = req
            .get("topK")
            .and_then(|v| v.as_u64())
            .unwrap_or(40)
            .clamp(1, 256) as usize;
        let scope = scope_from_value(req.get("scope"), ScopeLevel::Player);
        let diegetic_masked = req
            .get("diegetic")
            .and_then(|v| v.as_bool())
            .unwrap_or_else(|| scope != ScopeLevel::Dev);
        let min_cos = req
            .get("minContextCosine")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.05) as f32;
        let base_seed = req.get("seed").and_then(|v| v.as_u64()).unwrap_or(1337);
        if req.get("seed").is_some() {
            self.engine.reseed(base_seed);
        }
        let top_p = req.get("topP").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
        let min_p = req.get("minP").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
        let effort_opt = req
            .get("thinkingEffort")
            .and_then(|v| v.as_str())
            .map(ThinkingEffort::from_str_lossy);
        let (
            preset_upthink_steps,
            preset_inf_loops,
            preset_branch_count,
            preset_max_loops,
            preset_loop_policy,
            preset_branch_mode,
            preset_upthink_temp_var,
        ) = match effort_opt {
            Some(e) => e.preset_params(),
            None => (
                None,
                1,
                1,
                1,
                AdaptiveLoopPolicy::HoneUntilConverged,
                BranchCombineMode::SelectBest,
                0.08,
            ),
        };
        let branch_count = req
            .get("branchCount")
            .and_then(|v| v.as_u64())
            .unwrap_or(preset_branch_count as u64)
            .clamp(1, 8) as usize;
        let (branch_mode, branch_mode_label) = match req.get("branchMode").and_then(|v| v.as_str())
        {
            Some(s) => match s.to_ascii_lowercase().as_str() {
                "aggregate" | "consensus" => (BranchCombineMode::AggregateConsensus, "aggregate"),
                _ => (BranchCombineMode::SelectBest, "best"),
            },
            None => match preset_branch_mode {
                BranchCombineMode::AggregateConsensus => {
                    (BranchCombineMode::AggregateConsensus, "aggregate")
                }
                BranchCombineMode::SelectBest => (BranchCombineMode::SelectBest, "best"),
            },
        };
        let max_loops = req
            .get("maxLoops")
            .or_else(|| req.get("inferenceLoops"))
            .and_then(|v| v.as_u64())
            .unwrap_or(preset_max_loops as u64)
            .clamp(1, 6) as u32;
        let (loop_policy, loop_policy_label) = match req.get("loopPolicy").and_then(|v| v.as_str())
        {
            Some(s) => match s.to_ascii_lowercase().as_str() {
                "first_valid" | "firstvalid" => (AdaptiveLoopPolicy::FirstValid, "first_valid"),
                "fixed" => (AdaptiveLoopPolicy::Fixed, "fixed"),
                _ => (AdaptiveLoopPolicy::HoneUntilConverged, "hone"),
            },
            None => match preset_loop_policy {
                AdaptiveLoopPolicy::FirstValid => (AdaptiveLoopPolicy::FirstValid, "first_valid"),
                AdaptiveLoopPolicy::Fixed => (AdaptiveLoopPolicy::Fixed, "fixed"),
                AdaptiveLoopPolicy::HoneUntilConverged => {
                    (AdaptiveLoopPolicy::HoneUntilConverged, "hone")
                }
            },
        };
        let upthink_steps_override = req
            .get("upthinkSteps")
            .and_then(|v| v.as_u64())
            .map(|n| n.min(8) as u32)
            .or(preset_upthink_steps);
        let upthink_temp_var = req
            .get("upthinkTempVar")
            .and_then(|v| v.as_f64())
            .unwrap_or(preset_upthink_temp_var as f64) as f32;
        let inference_loops = req
            .get("inferenceLoops")
            .and_then(|v| v.as_u64())
            .unwrap_or(preset_inf_loops as u64) as u32;
        let energy_tolerance = req
            .get("energyTolerance")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.015) as f32;
        let atlas_rev: u32 = if self.atlas.is_some() { 1 } else { 0 };
        self.engine.reset_state();
        let t0 = Instant::now();
        let ingested = self.engine.ingest_prompt_to_gele(
            &self.tokenizer,
            prompt,
            self.atlas.as_ref(),
            scope,
            self.checkpoint_crc32,
            atlas_rev,
        );
        let frame = GraceInferenceEngine::process_gele_against_portolans(
            &ingested,
            self.atlas.as_ref(),
            scope,
            4.0,
        );
        let constraints = GenerationConstraints {
            forbidden_token_mask: if diegetic_masked {
                Some(&self.diegetic_ban_mask)
            } else {
                None
            },
            context_steering_vec: None,
            steering_gain: req
                .get("steeringGain")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.08) as f32,
            repeat_penalty: req
                .get("repeatPenalty")
                .and_then(|v| v.as_f64())
                .unwrap_or(1.15) as f32,
            cfg_guidance_scale: req
                .get("cfgGuidanceScale")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0) as f32,
            inference_loops,
            top_p,
            min_p,
        };
        let auto_escalate = req
            .get("autoEscalate")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let thought_pattern = req
            .get("thoughtPattern")
            .and_then(|v| v.as_str())
            .map(ThoughtPattern::from_str_lossy)
            .unwrap_or(ThoughtPattern::Linear);
        let misfire_prob = req
            .get("misfireProb")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0) as f32;
        let markov_cap = req
            .get("markovCap")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.50)
            .clamp(0.0, 0.95) as f32;
        let loop_cfg = AdaptiveLoopConfig {
            branch_count,
            branch_mode,
            max_loops,
            loop_policy,
            energy_tolerance,
            min_context_cos: min_cos,
            diegetic_check: diegetic_masked,
            base_seed,
            upthink_steps_override,
            upthink_temp_var,
            auto_escalate,
            thought_pattern,
            misfire_prob,
            markov_cap,
        };
        let outcome = self.engine.run_adaptive_parallel_pipeline(
            &self.tokenizer,
            &ingested,
            &frame,
            max_tokens,
            temperature,
            top_k,
            self.atlas.as_ref(),
            scope,
            constraints,
            &loop_cfg,
        );
        let out = &outcome.result;
        let boundary_epoch = self
            .atlas
            .as_ref()
            .map(|atlas| atlas.boundary_epoch())
            .unwrap_or(0);
        let guide_key = GuideIndex::key(
            t13_grace_coda::task_signature(prompt),
            self.checkpoint_crc32,
            u32::from(self.atlas.is_some()),
            scope,
            boundary_epoch,
        );
        let guide_verification = self.guide_index.verify(
            guide_key,
            &out.gen_latent_sig,
            boundary_epoch,
            1,
            out.mean_token_prob,
            0.20,
            0.20,
        );
        if !guide_verification.applicable && !out.gen_latent_sig.is_empty() {
            self.guide_index.insert(
                guide_key,
                InferenceGuide::identity_for_reference(
                    out.gen_latent_sig.clone(),
                    "adaptive_parallel_pipeline",
                    boundary_epoch,
                    0.0,
                    8,
                ),
            );
        }
        let guide_telemetry = self.guide_index.telemetry().clone();
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let terminology_ok = if diegetic_masked {
            validate_diegetic_text(&out.text).is_ok()
        } else {
            validate_t13_terminology(&out.text).is_ok()
        };
        let energy = t13_grace_coda::composite_manifold_energy(out);
        let fmt_woken = |items: &[t13_grace_coda::WokenPortolan]| -> String {
            items
                .iter()
                .map(|w| {
                    format!(
                        "{{\"portolanId\":{},\"name\":\"{}\",\"distance\":{:.4},\"hitStep\":{},\"role\":\"{}\"}}",
                        w.portolan_id,
                        json_escape(&w.name),
                        w.distance,
                        w.hit_step,
                        w.role
                    )
                })
                .collect::<Vec<_>>()
                .join(",")
        };
        let reasons_json = outcome
            .rejection_reasons
            .iter()
            .map(|r| format!("\"{}\"", json_escape(r)))
            .collect::<Vec<_>>()
            .join(",");
        let energy_hist_json = outcome
            .energy_history
            .iter()
            .map(|e| format!("{:.4}", e))
            .collect::<Vec<_>>()
            .join(",");
        let agg_gele_json = outcome
            .aggregated_gele_hex
            .as_deref()
            .map(|h| format!("\"{}\"", h))
            .unwrap_or_else(|| "null".to_string());
        let branches_json = outcome
            .branches
            .iter()
            .map(|b| {
                format!(
                    "{{\"branchIndex\":{},\"tempVariance\":{:.4},\"geleHex\":\"{}\",\"manifoldEnergy\":{:.4},\"contextCosine\":{:.4},\"inContextRegion\":{},\"hitVoidSplat\":{},\"novelPlateau\":{},\"weight\":{:.4}}}",
                    b.branch_index,
                    b.temp_variance,
                    b.gele_hex,
                    b.manifold_energy,
                    b.context_cosine,
                    b.in_context_region,
                    b.hit_void_splat,
                    b.novel_plateau,
                    b.weight
                )
            })
            .collect::<Vec<_>>()
            .join(",");
        let effort_json = effort_opt
            .map(|e| format!("\"{}\"", e.as_str()))
            .unwrap_or_else(|| "null".to_string());
        let input_gele_hex = gele_to_hex(&ingested.packet);
        Ok(format!(
            "{{\"ok\":true,\"stage1Ingest\":{{\"promptTokens\":{},\"inputGeleHex\":\"{}\",\"inputPos4d\":[{:.4},{:.4},{:.4},{:.4}]}},\"stage2Portolans\":{{\"wokenInputPortolans\":[{}],\"voidPenalty\":{:.4},\"regionMiss\":{},\"edgeScopeRejections\":{},\"polarityConflictMass\":{:.4}}},\"stage3Unwind\":{{\"text\":\"{}\",\"wokenOutputPortolans\":[{}],\"inContextRegion\":{},\"contextCosine\":{:.4},\"contextDistance4d\":{:.4},\"manifoldEnergy\":{:.4},\"meanTokenProb\":{:.4},\"repeatRatio\":{:.4},\"diegeticMasked\":{},\"terminologyOk\":{},\"stoppedByEos\":{},\"hitVoidSplat\":{},\"novelPlateau\":{},\"manifoldSurprise\":{},\"verified\":{},\"rejectionReasons\":[{}]}},\"parallelUpthink\":{{\"thinkingEffort\":{},\"thoughtPattern\":\"{}\",\"finalThoughtPattern\":\"{}\",\"synapticMisfire\":{},\"markovCap\":{:.2},\"branchCount\":{},\"branchMode\":\"{}\",\"bestBranchIndex\":{},\"loopsExecuted\":{},\"maxLoops\":{},\"loopPolicy\":\"{}\",\"upthinkTempVar\":{:.4},\"topP\":{:.4},\"minP\":{:.4},\"autoEscalate\":{},\"escalated\":{},\"finalTemperature\":{:.4},\"finalUpthinkSteps\":{},\"finalInferenceLoops\":{},\"finalUpthinkTempVar\":{:.4},\"novelPlateauDiscovered\":{},\"stopReason\":\"{}\",\"verified\":{},\"energyHistory\":[{}],\"aggregatedGeleHex\":{},\"branches\":[{}]}},\"guideTelemetry\":{{\"applicable\":{},\"accepted\":{},\"escalated\":{},\"guideMissRate\":{:.4},\"falseAcceptEscalation\":{},\"dParallel\":{:.4},\"dPerp\":{:.4}}},\"elapsedMs\":{:.2}}}",
            ingested.prompt_tokens.len(),
            input_gele_hex,
            ingested.input_pos_4d[0],
            ingested.input_pos_4d[1],
            ingested.input_pos_4d[2],
            ingested.input_pos_4d[3],
            fmt_woken(&frame.woken_input_portolans),
            frame.void_penalty,
            frame.region_miss,
            frame.edge_scope_rejections,
            frame.polarity_conflict_mass,
            json_escape(&out.text),
            fmt_woken(&out.woken_output_portolans),
            out.context_eval.in_region,
            out.context_eval.max_cosine,
            out.context_eval.min_distance_4d,
            energy,
            out.mean_token_prob,
            out.repeat_ratio,
            diegetic_masked,
            terminology_ok,
            out.stopped_by_eos,
            out.hit_void_splat,
            out.novel_plateau,
            out.novel_plateau,
            outcome.verified,
            reasons_json,
            effort_json,
            thought_pattern.as_str(),
            outcome.final_thought_pattern.as_str(),
            outcome.synaptic_misfire,
            markov_cap,
            branch_count,
            branch_mode_label,
            outcome.best_branch_index,
            outcome.loops_executed,
            max_loops,
            loop_policy_label,
            upthink_temp_var,
            top_p,
            min_p,
            auto_escalate,
            outcome.escalated,
            outcome.final_temperature,
            outcome.final_upthink_steps,
            outcome.final_inference_loops,
            outcome.final_upthink_temp_var,
            outcome.novel_plateau_discovered,
            json_escape(&outcome.stop_reason),
            outcome.verified,
            energy_hist_json,
            agg_gele_json,
            branches_json,
            guide_verification.applicable,
            guide_verification.accepted,
            guide_verification.escalated,
            if guide_telemetry.hits + guide_telemetry.guide_misses == 0 {
                0.0
            } else {
                guide_telemetry.guide_misses as f32
                    / (guide_telemetry.hits + guide_telemetry.guide_misses) as f32
            },
            guide_telemetry.false_accept_escalations,
            guide_verification.d_parallel,
            guide_verification.d_perp,
            elapsed_ms
        ))
    }

    pub fn handle_experts_json(&self) -> String {
        let c = &self.engine.checkpoint;
        let manifest_path = self
            .models_dir
            .join("t13-grace-gemma4-all-stage6")
            .join("micro_experts_manifest.json");
        let manifest_json = std::fs::read_to_string(&manifest_path)
            .ok()
            .filter(|s| s.trim().starts_with('{'))
            .unwrap_or_else(|| "null".to_string());
        let counts_json = self
            .engine
            .expert_activations
            .iter()
            .map(|n| n.to_string())
            .collect::<Vec<_>>()
            .join(",");
        let cofire_json = self
            .engine
            .top_cofiring_expert_pair()
            .map(|(a, b, j)| {
                format!(
                    "{{\"expertA\":{},\"expertB\":{},\"jaccard\":{:.4},\"recommendFuse\":{}}}",
                    a,
                    b,
                    j,
                    j > 0.65
                )
            })
            .unwrap_or_else(|| "null".to_string());
        format!(
            "{{\"ok\":true,\"numExperts\":{},\"expertRank\":{},\"expertTopK\":{},\"liveActivations\":[{}],\"cofireFusionCandidate\":{},\"manifest\":{}}}",
            c.num_experts, c.expert_rank, c.expert_top_k, counts_json, cofire_json, manifest_json
        )
    }

    pub fn status_json(&self) -> String {
        let c = &self.engine.checkpoint;
        let fmt_name = if c.n_heads > 0 {
            "T13GCKP7"
        } else {
            "T13GCKP6"
        };
        let (atlas_portolans, atlas_splats) = match &self.atlas {
            Some(a) => (a.portolans.len(), a.splats.len()),
            None => (0, 0),
        };
        format!(
            "{{\"ok\":true,\"modelName\":\"t13-grace-gemma4-all-stage6\",\"format\":\"{}\",\"vocabSize\":{},\"channels\":{},\"dSsm\":{},\"layers\":{},\"nHeads\":{},\"nKvHeads\":{},\"swaWindow\":{},\"numExperts\":{},\"checkpointCrc32\":\"0x{:08x}\",\"jepaHeadTrained\":{},\"atlasLoaded\":{},\"atlasPortolans\":{},\"atlasSplats\":{},\"facetJepaLoaded\":{},\"activeLobeVramMib\":{},\"lobes\":{},\"modelsDir\":\"{}\"}}",
            fmt_name,
            c.vocab_size,
            c.num_channels,
            c.d_ssm,
            c.num_layers,
            c.n_heads,
            c.n_kv_heads,
            c.swa_window,
            c.num_experts,
            self.checkpoint_crc32,
            c.jepa_action_head.len() == 6 * (c.d_ssm as usize),
            self.atlas.is_some(),
            atlas_portolans,
            atlas_splats,
            self.facet_jepa.is_some(),
            self.lobe_registry.active_vram_mib(),
            self.lobe_registry.status_json_fragment(),
            json_escape(&self.models_dir.to_string_lossy().replace('\\', "/")),
        )
    }

    pub fn handle_state_establish_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let raw_id = req
            .get("profileId")
            .and_then(|v| v.as_str())
            .ok_or("Missing 'profileId'")?;
        let profile_id = sanitize_profile_id(raw_id);
        let mode = req
            .get("mode")
            .and_then(|v| v.as_str())
            .map(GraceProfileMode::from_str_lossy)
            .unwrap_or(GraceProfileMode::GamePlayer);
        let profile = GraceStateProfile {
            profile_id: profile_id.clone(),
            mode,
            game: req
                .get("game")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            genre: req
                .get("genre")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            era: req
                .get("era")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            tags: parse_string_vec(req.get("tags")),
            mcp_tools: parse_string_vec(req.get("mcpTools")),
            extra_context: req
                .get("extraContext")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
        };
        let persist = req.get("persist").and_then(|v| v.as_bool()).unwrap_or(true);
        let reset = req.get("reset").and_then(|v| v.as_bool()).unwrap_or(false);
        let scope = mode.max_scope();
        let atlas_rev: u32 = if self.atlas.is_some() { 1 } else { 0 };

        let t0 = Instant::now();
        let establishing_prompt = profile.build_establishing_prompt();
        let tokens = self.tokenizer.encode(&establishing_prompt);
        let key = EngramCacheKey::new(&tokens, self.checkpoint_crc32, atlas_rev);
        let state_path = self.state_dir.join(format!("{profile_id}.t13state"));

        let mut cache_hit = false;
        let state = if !reset {
            if let Some(st) = self.engram_cache.get(&key) {
                cache_hit = true;
                st.clone()
            } else if state_path.is_file() {
                if let Ok(st) = CachedSsmState::load_from_file(&state_path, key) {
                    cache_hit = true;
                    self.engram_cache.insert(key, st.clone());
                    st
                } else {
                    self.engine.reset_state();
                    let qpos = self
                        .atlas
                        .as_ref()
                        .map(|a| estimate_query_pos_from_tokens(a, &tokens, scope))
                        .unwrap_or([0.0; 4]);
                    let _ = self
                        .engine
                        .prefill_tokens(&tokens, self.atlas.as_ref(), qpos, scope);
                    let st = self.engine.capture_state();
                    self.engram_cache.insert(key, st.clone());
                    if persist {
                        let _ = st.save_to_file(&state_path, key);
                    }
                    st
                }
            } else {
                self.engine.reset_state();
                let qpos = self
                    .atlas
                    .as_ref()
                    .map(|a| estimate_query_pos_from_tokens(a, &tokens, scope))
                    .unwrap_or([0.0; 4]);
                let _ = self
                    .engine
                    .prefill_tokens(&tokens, self.atlas.as_ref(), qpos, scope);
                let st = self.engine.capture_state();
                self.engram_cache.insert(key, st.clone());
                if persist {
                    let _ = st.save_to_file(&state_path, key);
                }
                st
            }
        } else {
            self.engine.reset_state();
            let qpos = self
                .atlas
                .as_ref()
                .map(|a| estimate_query_pos_from_tokens(a, &tokens, scope))
                .unwrap_or([0.0; 4]);
            let _ = self
                .engine
                .prefill_tokens(&tokens, self.atlas.as_ref(), qpos, scope);
            let st = self.engine.capture_state();
            self.engram_cache.insert(key, st.clone());
            if persist {
                let _ = st.save_to_file(&state_path, key);
            }
            st
        };

        let position = state.position;
        self.profiles
            .insert(profile_id.clone(), (profile, key, state));
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        Ok(format!(
            "{{\"ok\":true,\"profileId\":\"{}\",\"mode\":\"{}\",\"scope\":{},\"cacheHit\":{},\"position\":{},\"prefixHash\":\"0x{:016x}\",\"establishingPrompt\":\"{}\",\"elapsedMs\":{:.2}}}",
            json_escape(&profile_id),
            mode.as_str(),
            scope as u8,
            cache_hit,
            position,
            key.prefix_hash,
            json_escape(&establishing_prompt),
            elapsed_ms
        ))
    }

    pub fn handle_state_list_json(&self) -> String {
        let items = self
            .profiles
            .iter()
            .map(|(id, (p, _k, st))| {
                let tags_json = p
                    .tags
                    .iter()
                    .map(|t| format!("\"{}\"", json_escape(t)))
                    .collect::<Vec<_>>()
                    .join(",");
                let tools_json = p
                    .mcp_tools
                    .iter()
                    .map(|t| format!("\"{}\"", json_escape(t)))
                    .collect::<Vec<_>>()
                    .join(",");
                format!(
                    "{{\"profileId\":\"{}\",\"mode\":\"{}\",\"scope\":{},\"game\":\"{}\",\"genre\":\"{}\",\"era\":\"{}\",\"tags\":[{}],\"mcpTools\":[{}],\"position\":{}}}",
                    json_escape(id),
                    p.mode.as_str(),
                    p.mode.max_scope() as u8,
                    json_escape(&p.game),
                    json_escape(&p.genre),
                    json_escape(&p.era),
                    tags_json,
                    tools_json,
                    st.position
                )
            })
            .collect::<Vec<_>>()
            .join(",");
        format!("{{\"ok\":true,\"states\":[{}]}}", items)
    }

    pub fn handle_state_reset_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let raw_id = req
            .get("profileId")
            .and_then(|v| v.as_str())
            .ok_or("Missing 'profileId'")?;
        let profile_id = sanitize_profile_id(raw_id);
        let delete = req.get("delete").and_then(|v| v.as_bool()).unwrap_or(false);
        let state_path = self.state_dir.join(format!("{profile_id}.t13state"));
        if delete {
            let removed = self.profiles.remove(&profile_id).is_some();
            if state_path.is_file() {
                let _ = std::fs::remove_file(&state_path);
            }
            return Ok(format!(
                "{{\"ok\":true,\"profileId\":\"{}\",\"deleted\":{}}}",
                json_escape(&profile_id),
                removed
            ));
        }
        let Some((profile, _old_key, _old_st)) = self.profiles.get(&profile_id).cloned() else {
            return Err(format!("Unknown profileId '{profile_id}'"));
        };
        let scope = profile.mode.max_scope();
        let prompt = profile.build_establishing_prompt();
        let tokens = self.tokenizer.encode(&prompt);
        let atlas_rev: u32 = if self.atlas.is_some() { 1 } else { 0 };
        let key = EngramCacheKey::new(&tokens, self.checkpoint_crc32, atlas_rev);
        self.engine.reset_state();
        let qpos = self
            .atlas
            .as_ref()
            .map(|a| estimate_query_pos_from_tokens(a, &tokens, scope))
            .unwrap_or([0.0; 4]);
        let _ = self
            .engine
            .prefill_tokens(&tokens, self.atlas.as_ref(), qpos, scope);
        let st = self.engine.capture_state();
        self.engram_cache.insert(key, st.clone());
        let _ = st.save_to_file(&state_path, key);
        let pos = st.position;
        self.profiles.insert(profile_id.clone(), (profile, key, st));
        Ok(format!(
            "{{\"ok\":true,\"profileId\":\"{}\",\"reset\":true,\"position\":{}}}",
            json_escape(&profile_id),
            pos
        ))
    }

    pub fn handle_npc_pack_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let raw_id = req
            .get("npcId")
            .or_else(|| req.get("profileId"))
            .and_then(|v| v.as_str())
            .ok_or("Missing 'npcId'")?;
        let npc_id = sanitize_profile_id(raw_id);
        let name = req
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or(&npc_id)
            .to_string();
        let emotional_4d = parse_f32_array4(req.get("emotionalState"), [0.0; 4]);
        let tau_balance = req
            .get("tauBalance")
            .and_then(|v| v.as_f64())
            .unwrap_or(1.0) as f32;
        let half_life = req.get("halfLife").and_then(|v| v.as_f64()).unwrap_or(0.95) as f32;
        let profile = GraceStateProfile {
            profile_id: npc_id.clone(),
            mode: GraceProfileMode::NpcActor,
            game: name,
            genre: req
                .get("genre")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            era: req
                .get("era")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            tags: parse_string_vec(req.get("tags")),
            mcp_tools: Vec::new(),
            extra_context: req
                .get("extraContext")
                .or_else(|| req.get("persona"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
        };
        let t0 = Instant::now();
        let prompt = profile.build_establishing_prompt();
        let tokens = self.tokenizer.encode(&prompt);
        let atlas_rev: u32 = if self.atlas.is_some() { 1 } else { 0 };
        let key = EngramCacheKey::new(&tokens, self.checkpoint_crc32, atlas_rev);
        let state = if let Some(st) = self.engram_cache.get(&key) {
            st.clone()
        } else {
            self.engine.reset_state();
            let qpos = self
                .atlas
                .as_ref()
                .map(|a| estimate_query_pos_from_tokens(a, &tokens, ScopeLevel::Player))
                .unwrap_or([0.0; 4]);
            let _ =
                self.engine
                    .prefill_tokens(&tokens, self.atlas.as_ref(), qpos, ScopeLevel::Player);
            let st = self.engine.capture_state();
            self.engram_cache.insert(key, st.clone());
            st
        };
        let npc_id_hash = t13_abi::fnv1a64(npc_id.as_bytes());
        let pkt = pack_state_to_gele(
            &state,
            key,
            npc_id_hash,
            emotional_4d,
            tau_balance,
            half_life,
        );
        let gele_hex = gele_to_hex(&pkt);
        let mv_json = pkt
            .multivector_channels
            .iter()
            .map(|v| format!("{v:.4}"))
            .collect::<Vec<_>>()
            .join(",");
        let kv_json = pkt
            .meta_kv
            .iter()
            .map(|v| format!("{v:.4}"))
            .collect::<Vec<_>>()
            .join(",");
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        Ok(format!(
            "{{\"ok\":true,\"npcId\":\"{}\",\"byteSize\":256,\"geleHex\":\"{}\",\"multivector\":[{}],\"metaKv\":[{}],\"emotionalState\":[{:.4},{:.4},{:.4},{:.4}],\"prefixHash\":\"0x{:016x}\",\"position\":{},\"elapsedMs\":{:.2}}}",
            json_escape(&npc_id),
            gele_hex,
            mv_json,
            kv_json,
            emotional_4d[0],
            emotional_4d[1],
            emotional_4d[2],
            emotional_4d[3],
            key.prefix_hash,
            state.position,
            elapsed_ms
        ))
    }

    pub fn handle_gele_save_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let raw_id = req
            .get("id")
            .or_else(|| req.get("npcId"))
            .or_else(|| req.get("profileId"))
            .and_then(|v| v.as_str())
            .ok_or("Missing 'id'")?;
        let id = sanitize_profile_id(raw_id);
        let mode = req
            .get("mode")
            .and_then(|v| v.as_str())
            .map(GraceProfileMode::from_str_lossy)
            .unwrap_or(GraceProfileMode::NpcActor);
        let name = req
            .get("name")
            .or_else(|| req.get("game"))
            .and_then(|v| v.as_str())
            .unwrap_or(&id)
            .to_string();
        let mcp_tools = if matches!(
            mode,
            GraceProfileMode::NpcActor | GraceProfileMode::GamePlayer
        ) {
            Vec::new()
        } else {
            parse_string_vec(req.get("mcpTools"))
        };
        let profile = GraceStateProfile {
            profile_id: id.clone(),
            mode,
            game: name,
            genre: req
                .get("genre")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            era: req
                .get("era")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            tags: parse_string_vec(req.get("tags")),
            mcp_tools,
            extra_context: req
                .get("extraContext")
                .or_else(|| req.get("persona"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
        };
        let display_name = req
            .get("displayName")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| profile.game.clone());
        let t13nge_id = req
            .get("t13ngeId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("t13:{}:{}", mode.as_str(), id));
        let summary = req
            .get("summary")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| profile.extra_context.clone());
        let author = req
            .get("author")
            .and_then(|v| v.as_str())
            .unwrap_or("T13NGE")
            .to_string();
        let atlas_rev: u32 = if self.atlas.is_some() { 1 } else { 0 };
        let packet = if let Some(hex) = req.get("geleHex").and_then(|v| v.as_str()) {
            gele_from_hex(hex)?
        } else {
            let prompt = profile.build_establishing_prompt();
            let tokens = self.tokenizer.encode(&prompt);
            let key = EngramCacheKey::new(&tokens, self.checkpoint_crc32, atlas_rev);
            let scope = mode.max_scope();
            let st = if let Some(cached) = self.engram_cache.get(&key) {
                cached.clone()
            } else {
                self.engine.reset_state();
                let qpos = self
                    .atlas
                    .as_ref()
                    .map(|a| estimate_query_pos_from_tokens(a, &tokens, scope))
                    .unwrap_or([0.0; 4]);
                let _ = self
                    .engine
                    .prefill_tokens(&tokens, self.atlas.as_ref(), qpos, scope);
                let captured = self.engine.capture_state();
                self.engram_cache.insert(key, captured.clone());
                captured
            };
            let emotional_4d = parse_f32_array4(req.get("emotionalState"), [0.0; 4]);
            let tau = req
                .get("tauBalance")
                .and_then(|v| v.as_f64())
                .unwrap_or(1.0) as f32;
            let hl = req.get("halfLife").and_then(|v| v.as_f64()).unwrap_or(0.95) as f32;
            pack_state_to_gele(
                &st,
                key,
                t13_abi::fnv1a64(id.as_bytes()),
                emotional_4d,
                tau,
                hl,
            )
        };
        let gf = GeleFile {
            profile,
            display_name: display_name.clone(),
            t13nge_id: t13nge_id.clone(),
            summary: summary.clone(),
            author,
            ckpt_crc32: self.checkpoint_crc32,
            atlas_rev,
            packet,
        };
        let path = self.gele_dir.join(format!("{id}.gele"));
        let file_bytes = gf.save_to_file(&path)?;
        let hex = gele_to_hex(&gf.packet);
        Ok(format!(
            "{{\"ok\":true,\"id\":\"{}\",\"displayName\":\"{}\",\"t13ngeId\":\"{}\",\"summary\":\"{}\",\"path\":\"{}\",\"fileBytes\":{},\"packetBytes\":256,\"ckptCrc32\":\"0x{:08x}\",\"geleHex\":\"{}\"}}",
            json_escape(&id),
            json_escape(&display_name),
            json_escape(&t13nge_id),
            json_escape(&summary),
            json_escape(&path.to_string_lossy().replace('\\', "/")),
            file_bytes,
            self.checkpoint_crc32,
            hex
        ))
    }

    pub fn handle_gele_load_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let (raw_bytes, gf) = if let Some(file_hex) = req.get("fileHex").and_then(|v| v.as_str()) {
            let clean = file_hex.trim();
            if clean.len() % 2 != 0 {
                return Err("Invalid fileHex length".into());
            }
            let mut bytes = Vec::with_capacity(clean.len() / 2);
            for i in 0..clean.len() / 2 {
                bytes.push(
                    u8::from_str_radix(&clean[i * 2..i * 2 + 2], 16)
                        .map_err(|_| format!("Invalid hex at byte {i}"))?,
                );
            }
            let g = GeleFile::from_bytes(&bytes)?;
            (bytes.len(), g)
        } else {
            let raw_id = req
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or("Missing 'id' or 'fileHex'")?;
            let id = sanitize_profile_id(raw_id);
            let path = self.gele_dir.join(format!("{id}.gele"));
            let bytes = std::fs::read(&path).map_err(|e| format!("Read {:?} failed: {e}", path))?;
            let g = GeleFile::from_bytes(&bytes)?;
            (bytes.len(), g)
        };
        let ckpt_match = gf.ckpt_crc32 == self.checkpoint_crc32;
        let mut rehydrated = false;
        let packet = if ckpt_match {
            gf.packet
        } else {
            // Forward-compatible rehydration on upgraded Grace checkpoints
            rehydrated = true;
            let prompt = gf.profile.build_establishing_prompt();
            let tokens = self.tokenizer.encode(&prompt);
            let atlas_rev: u32 = if self.atlas.is_some() { 1 } else { 0 };
            let key = EngramCacheKey::new(&tokens, self.checkpoint_crc32, atlas_rev);
            let scope = gf.profile.mode.max_scope();
            self.engine.reset_state();
            let qpos = self
                .atlas
                .as_ref()
                .map(|a| estimate_query_pos_from_tokens(a, &tokens, scope))
                .unwrap_or([0.0; 4]);
            let _ = self
                .engine
                .prefill_tokens(&tokens, self.atlas.as_ref(), qpos, scope);
            let st = self.engine.capture_state();
            pack_state_to_gele(
                &st,
                key,
                t13_abi::fnv1a64(gf.profile.profile_id.as_bytes()),
                gf.packet.p_code.v_dim,
                gf.packet.p_code.tau_balance,
                gf.packet.metabolic_half_life,
            )
        };
        let tags_json = gf
            .profile
            .tags
            .iter()
            .map(|t| format!("\"{}\"", json_escape(t)))
            .collect::<Vec<_>>()
            .join(",");
        let hex = gele_to_hex(&packet);
        Ok(format!(
            "{{\"ok\":true,\"id\":\"{}\",\"displayName\":\"{}\",\"t13ngeId\":\"{}\",\"summary\":\"{}\",\"mode\":\"{}\",\"game\":\"{}\",\"genre\":\"{}\",\"era\":\"{}\",\"tags\":[{}],\"extraContext\":\"{}\",\"author\":\"{}\",\"ckptMatch\":{},\"rehydrated\":{},\"fileBytes\":{},\"packetBytes\":256,\"geleHex\":\"{}\"}}",
            json_escape(&gf.profile.profile_id),
            json_escape(&gf.display_name),
            json_escape(&gf.t13nge_id),
            json_escape(&gf.summary),
            gf.profile.mode.as_str(),
            json_escape(&gf.profile.game),
            json_escape(&gf.profile.genre),
            json_escape(&gf.profile.era),
            tags_json,
            json_escape(&gf.profile.extra_context),
            json_escape(&gf.author),
            ckpt_match,
            rehydrated,
            raw_bytes,
            hex
        ))
    }

    pub fn handle_gele_ingest_splat_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let splat_id = req
            .get("splatId")
            .and_then(|v| v.as_u64())
            .ok_or("Missing 'splatId'")?;
        let viewer_scope = scope_from_value(req.get("scope"), ScopeLevel::Player);
        let atlas = self.atlas.as_ref().ok_or("No Portolan Atlas loaded")?;
        let splat = atlas
            .splats
            .get(&splat_id)
            .ok_or_else(|| format!("Unknown splat {splat_id}"))?;
        if splat.provenance.scope > viewer_scope {
            return Err("GeleReference is outside the active scope".into());
        }
        let t13_grace_memory::StructuralSplatKind::GeleReference {
            gele_id,
            blend,
            checkpoint_crc32: reference_checkpoint,
            atlas_revision: reference_atlas,
            ..
        } = &splat.kind
        else {
            return Err("Splat is not a GeleReference".into());
        };
        let atlas_revision = u32::from(self.atlas.is_some());
        if (*reference_checkpoint != 0 && *reference_checkpoint != self.checkpoint_crc32)
            || (*reference_atlas != 0 && *reference_atlas != atlas_revision)
        {
            return Err("GeleReference is stale for the active checkpoint/atlas epoch".into());
        }
        let path = self
            .gele_dir
            .join(format!("{}.gele", sanitize_profile_id(gele_id)));
        let gf = GeleFile::load_from_file(&path)?;
        let mut packet = gf.packet;
        let mut rehydrated = false;
        if gf.ckpt_crc32 != self.checkpoint_crc32 || gf.atlas_rev != atlas_revision {
            let prompt = gf.profile.build_establishing_prompt();
            let tokens = self.tokenizer.encode(&prompt);
            let key = EngramCacheKey::new(&tokens, self.checkpoint_crc32, atlas_revision);
            self.engine.reset_state();
            let query_pos = self
                .atlas
                .as_ref()
                .map(|a| {
                    estimate_query_pos_from_tokens(
                        a,
                        &tokens,
                        gf.profile.mode.max_scope().min(viewer_scope),
                    )
                })
                .unwrap_or([0.0; 4]);
            let _ = self.engine.prefill_tokens(
                &tokens,
                self.atlas.as_ref(),
                query_pos,
                gf.profile.mode.max_scope().min(viewer_scope),
            );
            packet = pack_state_to_gele(
                &self.engine.capture_state(),
                key,
                t13_abi::fnv1a64(gf.profile.profile_id.as_bytes()),
                gf.packet.p_code.v_dim,
                gf.packet.p_code.tau_balance,
                gf.packet.metabolic_half_life,
            );
            rehydrated = true;
        }
        let effective_blend = req
            .get("blend")
            .and_then(|v| v.as_f64())
            .map(|value| value as f32)
            .unwrap_or(*blend)
            .clamp(0.0, 1.0);
        self.engine.hotswap_npc_gele(&packet, effective_blend);
        Ok(format!(
            "{{\"ok\":true,\"splatId\":{},\"geleId\":\"{}\",\"displayName\":\"{}\",\"scope\":\"{}\",\"blend\":{:.4},\"rehydrated\":{},\"geleHex\":\"{}\"}}",
            splat_id,
            json_escape(gele_id),
            json_escape(&gf.display_name),
            match splat.provenance.scope {
                ScopeLevel::Dev => "dev",
                ScopeLevel::Public => "public",
                ScopeLevel::Player => "player",
                ScopeLevel::Referee => "referee",
                ScopeLevel::Private => "private",
            },
            effective_blend,
            rehydrated,
            gele_to_hex(&packet)
        ))
    }

    pub fn handle_gele_list_json(&self) -> String {
        let mut items = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&self.gele_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()) != Some("gele") {
                    continue;
                }
                if let Ok(bytes) = std::fs::read(&p) {
                    if let Ok(gf) = GeleFile::from_bytes(&bytes) {
                        let tags_json = gf
                            .profile
                            .tags
                            .iter()
                            .map(|t| format!("\"{}\"", json_escape(t)))
                            .collect::<Vec<_>>()
                            .join(",");
                        items.push(format!(
                            "{{\"id\":\"{}\",\"displayName\":\"{}\",\"t13ngeId\":\"{}\",\"summary\":\"{}\",\"mode\":\"{}\",\"game\":\"{}\",\"genre\":\"{}\",\"era\":\"{}\",\"tags\":[{}],\"author\":\"{}\",\"fileBytes\":{},\"ckptMatch\":{}}}",
                            json_escape(&gf.profile.profile_id),
                            json_escape(&gf.display_name),
                            json_escape(&gf.t13nge_id),
                            json_escape(&gf.summary),
                            gf.profile.mode.as_str(),
                            json_escape(&gf.profile.game),
                            json_escape(&gf.profile.genre),
                            json_escape(&gf.profile.era),
                            tags_json,
                            json_escape(&gf.author),
                            bytes.len(),
                            gf.ckpt_crc32 == self.checkpoint_crc32
                        ));
                    }
                }
            }
        }
        format!(
            "{{\"ok\":true,\"dir\":\"{}\",\"files\":[{}]}}",
            json_escape(&self.gele_dir.to_string_lossy().replace('\\', "/")),
            items.join(",")
        )
    }

    pub fn handle_generate_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let prompt = req
            .get("prompt")
            .and_then(|v| v.as_str())
            .ok_or("Missing 'prompt'")?;
        let max_tokens = req
            .get("maxTokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(32)
            .clamp(1, 256) as usize;
        let temperature = req
            .get("temperature")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.5) as f32;
        let top_k = req
            .get("topK")
            .and_then(|v| v.as_u64())
            .unwrap_or(40)
            .clamp(1, 256) as usize;
        let mut scope = scope_from_value(req.get("scope"), ScopeLevel::Player);
        if let Some(seed) = req.get("seed").and_then(|v| v.as_u64()) {
            self.engine.reseed(seed);
        }
        let profile_id = req
            .get("profileId")
            .and_then(|v| v.as_str())
            .map(sanitize_profile_id);
        let persist_turn = req
            .get("persistTurn")
            .and_then(|v| v.as_bool())
            .unwrap_or(profile_id.is_some());
        let npc_gele_hex = req.get("npcGeleHex").and_then(|v| v.as_str());
        let npc_blend = req.get("npcBlend").and_then(|v| v.as_f64()).unwrap_or(0.75) as f32;
        let npc_pkt = match npc_gele_hex {
            Some(hex) if !hex.trim().is_empty() => Some(gele_from_hex(hex)?),
            _ => None,
        };
        let diegetic_masked = req
            .get("diegetic")
            .and_then(|v| v.as_bool())
            .unwrap_or_else(|| scope != ScopeLevel::Dev);
        let repeat_penalty = req
            .get("repeatPenalty")
            .and_then(|v| v.as_f64())
            .unwrap_or(1.15) as f32;
        let min_context_cos = req
            .get("minContextCosine")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.05) as f32;
        let steering_gain = req
            .get("steeringGain")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.08) as f32;
        let constraints = GenerationConstraints {
            forbidden_token_mask: if diegetic_masked {
                Some(&self.diegetic_ban_mask)
            } else {
                None
            },
            context_steering_vec: None,
            steering_gain,
            repeat_penalty,
            cfg_guidance_scale: req
                .get("cfgGuidanceScale")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0) as f32,
            inference_loops: req
                .get("inferenceLoops")
                .and_then(|v| v.as_u64())
                .unwrap_or(1) as u32,
            top_p: req.get("topP").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32,
            min_p: req.get("minP").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32,
        };

        let t0 = Instant::now();
        let before_exp = self.engine.expert_activations.clone();
        let (text, res, qpos, state_pos, updated_npc_hex, gen_lat) =
            if let Some(pid) = profile_id.as_deref() {
                if let Some((profile, key, saved)) = self.profiles.get(pid).cloned() {
                    if (profile.mode == GraceProfileMode::GamePlayer || npc_pkt.is_some())
                        && scope > ScopeLevel::Player
                    {
                        scope = ScopeLevel::Player;
                    }
                    self.engine.restore_state(&saved)?;
                    if let Some(pkt) = &npc_pkt {
                        self.engine.hotswap_npc_gele(pkt, npc_blend);
                    }
                    let (t, r, qp, gl) = self.engine.generate_text_continuing_guided_with_latent(
                        &self.tokenizer,
                        prompt,
                        max_tokens,
                        temperature,
                        top_k,
                        self.atlas.as_ref(),
                        scope,
                        constraints,
                    );
                    let new_pos = self.engine.position;
                    let upd = npc_pkt.as_ref().map(|pkt| {
                        let st = self.engine.capture_state();
                        let np = pack_state_to_gele(
                            &st,
                            key,
                            pkt.p_code.h_genome[0],
                            pkt.p_code.v_dim,
                            pkt.p_code.tau_balance,
                            pkt.metabolic_half_life,
                        );
                        gele_to_hex(&np)
                    });
                    if persist_turn {
                        let updated = self.engine.capture_state();
                        self.profiles
                            .insert(pid.to_string(), (profile, key, updated));
                    }
                    (t, r, qp, new_pos, upd, gl)
                } else {
                    if npc_pkt.is_some() && scope > ScopeLevel::Player {
                        scope = ScopeLevel::Player;
                    }
                    self.engine.reset_state();
                    if let Some(pkt) = &npc_pkt {
                        self.engine.hotswap_npc_gele(pkt, npc_blend);
                    }
                    let (t, r, qp, gl) = self.engine.generate_text_continuing_guided_with_latent(
                        &self.tokenizer,
                        prompt,
                        max_tokens,
                        temperature,
                        top_k,
                        self.atlas.as_ref(),
                        scope,
                        constraints,
                    );
                    let upd = npc_pkt.as_ref().map(|pkt| {
                        let st = self.engine.capture_state();
                        let key = EngramCacheKey {
                            prefix_hash: pkt.p_code.h_genome[1],
                            ckpt_crc32: self.checkpoint_crc32,
                            atlas_rev: if self.atlas.is_some() { 1 } else { 0 },
                        };
                        let np = pack_state_to_gele(
                            &st,
                            key,
                            pkt.p_code.h_genome[0],
                            pkt.p_code.v_dim,
                            pkt.p_code.tau_balance,
                            pkt.metabolic_half_life,
                        );
                        gele_to_hex(&np)
                    });
                    (t, r, qp, self.engine.position, upd, gl)
                }
            } else if let Some(pkt) = &npc_pkt {
                if scope > ScopeLevel::Player {
                    scope = ScopeLevel::Player;
                }
                self.engine.reset_state();
                self.engine.hotswap_npc_gele(pkt, npc_blend);
                let (t, r, qp, gl) = self.engine.generate_text_continuing_guided_with_latent(
                    &self.tokenizer,
                    prompt,
                    max_tokens,
                    temperature,
                    top_k,
                    self.atlas.as_ref(),
                    scope,
                    constraints,
                );
                let st = self.engine.capture_state();
                let key = EngramCacheKey {
                    prefix_hash: pkt.p_code.h_genome[1],
                    ckpt_crc32: self.checkpoint_crc32,
                    atlas_rev: if self.atlas.is_some() { 1 } else { 0 },
                };
                let np = pack_state_to_gele(
                    &st,
                    key,
                    pkt.p_code.h_genome[0],
                    pkt.p_code.v_dim,
                    pkt.p_code.tau_balance,
                    pkt.metabolic_half_life,
                );
                (t, r, qp, self.engine.position, Some(gele_to_hex(&np)), gl)
            } else {
                self.engine.reset_state();
                let (t, r, qp, gl) = self.engine.generate_text_continuing_guided_with_latent(
                    &self.tokenizer,
                    prompt,
                    max_tokens,
                    temperature,
                    top_k,
                    self.atlas.as_ref(),
                    scope,
                    constraints,
                );
                (t, r, qp, self.engine.position, None, gl)
            };
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let terminology_ok = if diegetic_masked {
            validate_diegetic_text(&text).is_ok()
        } else if scope <= ScopeLevel::Player {
            validate_t13_terminology(&text).is_ok()
        } else {
            true
        };
        let ctx_eval = evaluate_ephemeral_context_region(
            qpos,
            4.0,
            &self.engine.last_latent_y,
            min_context_cos,
            qpos,
            &gen_lat,
        );
        let active_experts_json = self
            .engine
            .expert_activations
            .iter()
            .enumerate()
            .filter_map(|(idx, &cnt)| {
                let prev = before_exp.get(idx).copied().unwrap_or(0);
                if cnt > prev {
                    Some(idx.to_string())
                } else {
                    None
                }
            })
            .collect::<Vec<_>>()
            .join(",");
        let anchors_json = self
            .atlas
            .as_ref()
            .map(|a| {
                retrieve_top_anchors(a, qpos, scope, 3)
                    .into_iter()
                    .map(|(pid, name, dist)| {
                        format!(
                            "{{\"portolanId\":{},\"name\":\"{}\",\"distance\":{:.4}}}",
                            pid,
                            json_escape(&name),
                            dist
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(",")
            })
            .unwrap_or_default();
        let ids_json = res
            .tokens
            .iter()
            .map(|t| t.to_string())
            .collect::<Vec<_>>()
            .join(",");
        let pid_field = profile_id
            .as_deref()
            .map(|p| format!("\"{}\"", json_escape(p)))
            .unwrap_or_else(|| "null".to_string());
        let npc_field = updated_npc_hex
            .as_deref()
            .map(|h| format!("\"{h}\""))
            .unwrap_or_else(|| "null".to_string());

        Ok(format!(
            "{{\"ok\":true,\"text\":\"{}\",\"tokens\":[{}],\"haltedByNodens\":{},\"maxVoidPenalty\":{:.4},\"terminologyOk\":{},\"diegeticMasked\":{},\"inContextRegion\":{},\"contextCosine\":{:.4},\"contextDistance4d\":{:.4},\"activeExperts\":[{}],\"profileId\":{},\"statePosition\":{},\"updatedNpcGeleHex\":{},\"anchors\":[{}],\"elapsedMs\":{:.2}}}",
            json_escape(&text),
            ids_json,
            res.halted_by_nodens,
            res.max_void_penalty,
            terminology_ok,
            diegetic_masked,
            ctx_eval.in_region,
            ctx_eval.max_cosine,
            ctx_eval.min_distance_4d,
            active_experts_json,
            pid_field,
            state_pos,
            npc_field,
            anchors_json,
            elapsed_ms
        ))
    }

    pub fn handle_jepa_rank_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let context = req.get("context").and_then(|v| v.as_str()).unwrap_or("");
        let context_tokens = if !context.is_empty() {
            self.tokenizer.encode(context)
        } else {
            Vec::new()
        };
        let mut viewer_scope = scope_from_value(req.get("viewerScope"), ScopeLevel::Player);
        let npc_pkt = match req.get("npcGeleHex").and_then(|v| v.as_str()) {
            Some(hex) if !hex.trim().is_empty() => Some(gele_from_hex(hex)?),
            _ => None,
        };
        if npc_pkt.is_some() && viewer_scope > ScopeLevel::Player {
            viewer_scope = ScopeLevel::Player;
        }
        let system_pressure = req
            .get("systemPressure")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0) as f32;
        let goal_coords = parse_f64_array4(req.get("goalCoords"), [0.0; 4]);
        let emotional_state = if req.get("emotionalState").is_some() {
            parse_f32_array4(req.get("emotionalState"), [0.0; 4])
        } else if let Some(pkt) = &npc_pkt {
            pkt.p_code.v_dim
        } else {
            [0.0; 4]
        };
        let sensor = EmbodiedSensorFrame {
            active_tier: match req.get("sensorTier").and_then(|v| v.as_u64()).unwrap_or(1) {
                0 => SensorComputeTier::Tier0DistanceProbes,
                1 => SensorComputeTier::Tier1Psychosocial,
                2 => SensorComputeTier::Tier2TacticalGrid,
                _ => SensorComputeTier::Tier3CameraVisionLatent,
            },
            distance_probes_8: parse_f32_array8(req.get("distanceProbes"), [1.0; 8]),
            target_rel_pos: goal_coords,
            emotional_state,
            tactical_affordances: Vec::new(),
            vision_camera_latent: Vec::new(),
        };
        let default_domain = req
            .get("domain")
            .and_then(|v| v.as_str())
            .map(domain_from_str)
            .unwrap_or(NpcActionDomain::CardPlay);

        let cands_arr = req
            .get("candidates")
            .and_then(|v| v.as_array())
            .ok_or("Missing 'candidates' array")?;
        let mut candidates = Vec::with_capacity(cands_arr.len());
        for c in cands_arr {
            let id = c
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("opt")
                .to_string();
            let text = c.get("text").and_then(|v| v.as_str()).unwrap_or(&id);
            let follow_up = c
                .get("followUp")
                .and_then(|v| v.as_str())
                .map(|s| self.tokenizer.encode(s))
                .unwrap_or_default();
            let dom = c
                .get("domain")
                .and_then(|v| v.as_str())
                .map(domain_from_str)
                .unwrap_or(default_domain);
            let option_tokens = self.tokenizer.encode(text);
            candidates.push(EmbodiedActionCandidate {
                domain: dom,
                option: JepaCandidateOption {
                    option_id: id,
                    option_tokens,
                    predicted_portolan_offset: parse_f64_array4(c.get("portolanOffset"), [0.0; 4]),
                    gematria_harmonic_score: c
                        .get("gematriaScore")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0) as f32,
                    required_scope: scope_from_value(c.get("scope"), ScopeLevel::Player),
                },
                follow_up_tokens: follow_up,
            });
        }

        let mut goal = JepaDecisionGoal {
            goal_portolan_coords: goal_coords,
            ..JepaDecisionGoal::default()
        };
        if let Some(pkt) = &npc_pkt {
            let d = self.engine.checkpoint.d_ssm as usize;
            let mut tgt = vec![0.0_f32; d];
            for (i, slot) in tgt.iter_mut().enumerate() {
                *slot = pkt.multivector_channels[i % 16];
            }
            goal.target_latent = tgt;
            goal.latent_weight = 0.25;
        }

        let t0 = Instant::now();
        let ranked = CliffordJepaPredictor::rank_embodied_actions(
            &mut self.engine,
            &context_tokens,
            &sensor,
            &candidates,
            &goal,
            self.atlas.as_ref(),
            [0.0; 4],
            viewer_scope,
        );
        let _ = system_pressure;
        let domain_probs = CliffordJepaPredictor::predict_domain_distribution(&self.engine)
            .unwrap_or([1.0 / 6.0; 6]);
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;

        let ranked_json = ranked
            .iter()
            .map(|r| {
                format!(
                    "{{\"optionId\":\"{}\",\"totalEnergy\":{:.5},\"latentL2Sq\":{:.5},\"minkowskiDistSq\":{:.5},\"voidPenalty\":{:.5},\"harmonicBonus\":{:.5}}}",
                    json_escape(&r.option_id),
                    r.total_energy,
                    r.latent_l2_sq,
                    r.minkowski_dist_sq,
                    r.void_penalty,
                    r.harmonic_bonus
                )
            })
            .collect::<Vec<_>>()
            .join(",");

        let dom_json = format!(
            "{{\"Navigation\":{:.4},\"CombatAttack\":{:.4},\"SpeechChoice\":{:.4},\"EmotionalShift\":{:.4},\"CardPlay\":{:.4},\"EnvironmentSolve\":{:.4}}}",
            domain_probs[0],
            domain_probs[1],
            domain_probs[2],
            domain_probs[3],
            domain_probs[4],
            domain_probs[5]
        );

        Ok(format!(
            "{{\"ok\":true,\"source\":\"grace_native\",\"ranked\":[{}],\"domainProbs\":{},\"elapsedMs\":{:.3}}}",
            ranked_json, dom_json, elapsed_ms
        ))
    }

    pub fn handle_facet_assess_json(&self, body: &str) -> Result<String, String> {
        let fjep = self
            .facet_jepa
            .as_ref()
            .ok_or("T13FJEP1 facet_jepa.t13fjep is not loaded")?;
        let req = parse_json(body)?;
        if let (Some(root), Some(channel)) = (
            req.get("root").and_then(|v| v.as_str()),
            req.get("channel").and_then(|v| v.as_str()),
        ) {
            let knot = fjep.assess_annex_knot(root, channel);
            return Ok(format!(
                "{{\"ok\":true,\"mode\":\"annex_knot\",\"root\":\"{}\",\"channel\":\"{}\",\"rootTopFacet\":\"{}\",\"channelTopFacet\":\"{}\",\"bivectorNorm\":{:.4},\"harmonicAlignment\":{:.4},\"note\":\"{}\"}}",
                json_escape(root),
                json_escape(channel),
                json_escape(knot.root_top_facet),
                json_escape(knot.channel_top_facet),
                knot.bivector_norm,
                knot.harmonic_alignment,
                json_escape(&knot.note),
            ));
        }

        let word = req
            .get("word")
            .and_then(|v| v.as_str())
            .ok_or("Missing 'word' (or 'root'+'channel')")?;
        let res = fjep.assess_word(word, None, None);
        let top_json = res
            .ranked_facets
            .iter()
            .take(5)
            .map(|(_, f, s)| format!("{{\"name\":\"{}\",\"score\":{:.4}}}", f, s))
            .collect::<Vec<_>>()
            .join(",");
        let is_compound = res.atomicity_prob < 0.5;
        Ok(format!(
            "{{\"ok\":true,\"mode\":\"word\",\"word\":\"{}\",\"topFacets\":[{}],\"atomicProb\":{:.4},\"isCompound\":{},\"suggestedRole\":\"{}\",\"cliffordGrade\":\"{}\"}}",
            json_escape(word),
            top_json,
            res.atomicity_prob,
            is_compound,
            json_escape(res.top_role),
            json_escape(res.clifford_grade_label)
        ))
    }

    fn parse_envelope(&self, obj: &JsonValue) -> Result<OffloadJobEnvelope, String> {
        let context_tokens = if let Some(arr) = obj.get("contextTokens").and_then(|v| v.as_array())
        {
            arr.iter()
                .filter_map(|x| x.as_u64().map(|n| n as u32))
                .collect()
        } else if let Some(ctx) = obj.get("context").and_then(|v| v.as_str()) {
            self.tokenizer.encode(ctx)
        } else {
            Vec::new()
        };
        let cands_arr = obj
            .get("legalCandidates")
            .and_then(|v| v.as_array())
            .ok_or("Missing 'legalCandidates'")?;
        let mut legal_candidates = Vec::with_capacity(cands_arr.len());
        for c in cands_arr {
            let id = c
                .get("optionId")
                .or_else(|| c.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("opt")
                .to_string();
            let toks = if let Some(arr) = c.get("optionTokens").and_then(|v| v.as_array()) {
                arr.iter()
                    .filter_map(|x| x.as_u64().map(|n| n as u32))
                    .collect()
            } else {
                let txt = c.get("text").and_then(|v| v.as_str()).unwrap_or(&id);
                self.tokenizer.encode(txt)
            };
            legal_candidates.push(JepaCandidateOption {
                option_id: id,
                option_tokens: toks,
                predicted_portolan_offset: parse_f64_array4(c.get("portolanOffset"), [0.0; 4]),
                gematria_harmonic_score: c
                    .get("gematriaScore")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(0.0) as f32,
                required_scope: scope_from_value(
                    c.get("requiredScope").or_else(|| c.get("scope")),
                    ScopeLevel::Player,
                ),
            });
        }
        let checkpoint_crc32 = obj
            .get("checkpointCrc32")
            .and_then(|v| v.as_u64())
            .map(|n| n as u32)
            .unwrap_or(self.checkpoint_crc32);
        Ok(OffloadJobEnvelope {
            job_id: obj.get("jobId").and_then(|v| v.as_u64()).unwrap_or(1),
            session_revision: obj
                .get("sessionRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(1),
            state_snapshot_hash: obj
                .get("stateSnapshotHash")
                .and_then(|v| v.as_u64())
                .unwrap_or(0),
            checkpoint_crc32,
            job_scope: scope_from_value(obj.get("jobScope"), ScopeLevel::Player),
            context_tokens,
            legal_candidates,
            goal: JepaDecisionGoal {
                goal_portolan_coords: parse_f64_array4(obj.get("goalCoords"), [0.0; 4]),
                ..JepaDecisionGoal::default()
            },
            base_pos: parse_f64_array4(obj.get("basePos"), [0.0; 4]),
        })
    }

    pub fn handle_offload_execute_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let env_val = req.get("envelope").unwrap_or(&req);
        let envelope = self.parse_envelope(env_val)?;
        let worker = OffloadWorkerDescriptor {
            node_id: req
                .get("workerNodeId")
                .and_then(|v| v.as_u64())
                .unwrap_or(1) as u32,
            role: worker_role_from_value(req.get("workerRole")),
            max_authorized_scope: scope_from_value(req.get("workerMaxScope"), ScopeLevel::Player),
            vram_mib: req.get("vramMib").and_then(|v| v.as_u64()).unwrap_or(4096),
            compute_score: req
                .get("computeScore")
                .and_then(|v| v.as_u64())
                .unwrap_or(100) as u32,
        };
        envelope.can_dispatch_to(&worker)?;
        let receipt = execute_offload_job_on_worker(
            worker.node_id,
            &mut self.engine,
            &envelope,
            self.atlas.as_ref(),
        )?;
        let chosen_id = envelope
            .legal_candidates
            .get(receipt.chosen_option_index)
            .map(|c| c.option_id.as_str())
            .unwrap_or("");
        let energies_json = receipt
            .reported_energies
            .iter()
            .map(|e| format!("{:.6}", e))
            .collect::<Vec<_>>()
            .join(",");
        Ok(format!(
            "{{\"ok\":true,\"receipt\":{{\"jobId\":{},\"workerNodeId\":{},\"sessionRevision\":{},\"stateSnapshotHash\":{},\"checkpointCrc32\":{},\"chosenOptionIndex\":{},\"chosenOptionId\":\"{}\",\"reportedEnergies\":[{}],\"ssmTraceCrc32\":{}}}}}",
            receipt.job_id,
            receipt.worker_node_id,
            receipt.session_revision,
            receipt.state_snapshot_hash,
            receipt.checkpoint_crc32,
            receipt.chosen_option_index,
            json_escape(chosen_id),
            energies_json,
            receipt.ssm_trace_crc32
        ))
    }

    pub fn handle_offload_verify_json(&mut self, body: &str) -> Result<String, String> {
        let req = parse_json(body)?;
        let env_val = req.get("envelope").ok_or("Missing 'envelope'")?;
        let rec_val = req.get("receipt").ok_or("Missing 'receipt'")?;
        let envelope = self.parse_envelope(env_val)?;
        let energies: Vec<f32> = rec_val
            .get("reportedEnergies")
            .and_then(|v| v.as_array())
            .ok_or("Missing 'receipt.reportedEnergies'")?
            .iter()
            .filter_map(|x| x.as_f64().map(|n| n as f32))
            .collect();
        let receipt = OffloadExecutionReceipt {
            job_id: rec_val.get("jobId").and_then(|v| v.as_u64()).unwrap_or(0),
            worker_node_id: rec_val
                .get("workerNodeId")
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as u32,
            session_revision: rec_val
                .get("sessionRevision")
                .and_then(|v| v.as_u64())
                .unwrap_or(0),
            state_snapshot_hash: rec_val
                .get("stateSnapshotHash")
                .and_then(|v| v.as_u64())
                .unwrap_or(0),
            checkpoint_crc32: rec_val
                .get("checkpointCrc32")
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as u32,
            chosen_option_index: rec_val
                .get("chosenOptionIndex")
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as usize,
            reported_energies: energies,
            ssm_trace_crc32: rec_val
                .get("ssmTraceCrc32")
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as u32,
        };
        let run_canary = req
            .get("runCanary")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let verdict = verify_offload_receipt_with_spotcheck(
            &mut self.engine,
            &envelope,
            &receipt,
            self.atlas.as_ref(),
            envelope.checkpoint_crc32,
            run_canary,
            1e-2,
            &mut self.trust_ledger,
        );
        let trust = self.trust_ledger.record(receipt.worker_node_id);
        match verdict {
            VerificationVerdict::Verified { chosen_option_id } => Ok(format!(
                "{{\"ok\":true,\"verdict\":\"Verified\",\"chosenOptionId\":\"{}\",\"quarantineWorker\":false,\"workerTrust\":{{\"verifiedJobs\":{},\"strikes\":{},\"quarantined\":{}}}}}",
                json_escape(&chosen_option_id),
                trust.verified_jobs,
                trust.strikes,
                trust.quarantined
            )),
            VerificationVerdict::RejectedCheatOrDesync {
                reason,
                quarantine_worker,
            } => Ok(format!(
                "{{\"ok\":true,\"verdict\":\"RejectedCheatOrDesync\",\"reason\":\"{}\",\"quarantineWorker\":{},\"workerTrust\":{{\"verifiedJobs\":{},\"strikes\":{},\"quarantined\":{}}}}}",
                json_escape(&reason),
                quarantine_worker,
                trust.verified_jobs,
                trust.strikes,
                trust.quarantined
            )),
        }
    }

    pub fn run_grace_self_test(root: &Path) -> (bool, String) {
        let mut rt = match Self::discover_and_load(root) {
            Ok(r) => r,
            Err(e) => {
                return (
                    false,
                    format!("{{\"ok\":false,\"error\":\"{}\"}}", json_escape(&e)),
                );
            }
        };
        let gen_ok = rt
            .handle_generate_json(
                r#"{"prompt":"In T13, a character draws","maxTokens":12,"temperature":0.0}"#,
            )
            .is_ok();
        let jepa_ok = rt
            .handle_jepa_rank_json(
                r#"{"context":"Locked door ahead","candidates":[{"id":"pick","text":"Pick the lock"},{"id":"bash","text":"Bash the door"}]}"#,
            )
            .is_ok();
        let (scent_ok, compound_ok) = if let Some(fj) = &rt.facet_jepa {
            let s = fj.assess_word("Scent", None, None);
            let c = fj.assess_word("OlfactoryMemory", None, None);
            (s.atomicity_prob >= 0.5, c.atomicity_prob < 0.5)
        } else {
            (false, false)
        };
        let offload_ok = match rt.handle_offload_execute_json(
            r#"{"jobId":1,"sessionRevision":1,"stateSnapshotHash":42,"jobScope":2,"workerNodeId":7,"workerRole":"PeerPlayerWorker","workerMaxScope":2,"context":"Combat turn","legalCandidates":[{"optionId":"defend","text":"Defend"},{"optionId":"strike","text":"Strike"}]}"#,
        ) {
            Ok(exec_json) => {
                if let Ok(parsed) = parse_json(&exec_json) {
                    if let Some(rec) = parsed.get("receipt") {
                        let rec_str = exec_json
                            .split_once("\"receipt\":")
                            .and_then(|(_, t)| t.strip_suffix('}'))
                            .unwrap_or("{}");
                        let verify_body = format!(
                            "{{\"envelope\":{{\"jobId\":1,\"sessionRevision\":1,\"stateSnapshotHash\":42,\"jobScope\":2,\"context\":\"Combat turn\",\"legalCandidates\":[{{\"optionId\":\"defend\",\"text\":\"Defend\"}},{{\"optionId\":\"strike\",\"text\":\"Strike\"}}]}},\"receipt\":{},\"runCanary\":true}}",
                            rec_str
                        );
                        let _ = rec;
                        rt.handle_offload_verify_json(&verify_body)
                            .map(|s| s.contains("\"Verified\""))
                            .unwrap_or(false)
                    } else {
                        false
                    }
                } else {
                    false
                }
            }
            Err(_) => false,
        };
        let pipeline_ok = rt
            .handle_pipeline_json(
                r#"{"prompt":"The iron grate holds a secret","maxTokens":8,"temperature":0.2,"thinkingEffort":"medium","topP":0.92,"minP":0.05,"branchMode":"aggregate"}"#,
            )
            .map(|s| s.contains("\"parallelUpthink\"") && s.contains("\"thinkingEffort\":\"medium\"") && s.contains("\"branchCount\":2"))
            .unwrap_or(false);
        let ok = gen_ok && jepa_ok && scent_ok && compound_ok && offload_ok && pipeline_ok;
        let report = format!(
            "{{\"ok\":{},\"generateOk\":{},\"jepaOk\":{},\"facetScentAtomic\":{},\"facetCompoundRejected\":{},\"offloadRoundtripOk\":{},\"pipelineOk\":{},\"atlasPortolans\":{},\"atlasSplats\":{}}}",
            ok,
            gen_ok,
            jepa_ok,
            scent_ok,
            compound_ok,
            offload_ok,
            pipeline_ok,
            rt.atlas.as_ref().map(|a| a.portolans.len()).unwrap_or(0),
            rt.atlas.as_ref().map(|a| a.splats.len()).unwrap_or(0)
        );
        (ok, report)
    }
}
