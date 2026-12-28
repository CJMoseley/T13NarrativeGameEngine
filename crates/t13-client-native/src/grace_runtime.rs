//! Direct in-process `T13-GRACE` runtime embedded inside `t13-client-native`.
//! Zero external crates.io dependencies. Zero HTTP hop for native Rust callers.
//! Also exposes JSON request handlers for the loopback `--serve-bridge` server.

use std::path::{Path, PathBuf};
use std::time::Instant;

use t13_grace_coda::mini_json::{json_escape, parse_json, JsonValue};
use t13_grace_coda::{
    execute_offload_job_on_worker, load_portolan_atlas_from_bundle_dir, retrieve_top_anchors,
    verify_offload_receipt_with_spotcheck, CliffordJepaPredictor, ComputeNodeRole,
    EmbodiedActionCandidate, EmbodiedSensorFrame, FacetJepaAssessor, GraceBpeTokenizer,
    GraceCheckpoint, GraceInferenceEngine, JepaCandidateOption, JepaDecisionGoal, NpcActionDomain,
    OffloadExecutionReceipt, OffloadJobEnvelope, OffloadWorkerDescriptor, PeerTrustLedger,
    SensorComputeTier, VerificationVerdict,
};
use t13_grace_core::{validate_t13_terminology, ScopeLevel};
use t13_grace_memory::PortolanSplatAtlas;
use t13_grace_store::crc32_ieee;

pub struct GraceRuntime {
    pub models_dir: PathBuf,
    pub engine: GraceInferenceEngine,
    pub tokenizer: GraceBpeTokenizer,
    pub atlas: Option<PortolanSplatAtlas>,
    pub facet_jepa: Option<FacetJepaAssessor>,
    pub trust_ledger: PeerTrustLedger,
    pub checkpoint_crc32: u32,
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
    let candidates = [
        root.join("ai-grace").join("models"),
        root.join("models"),
    ];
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
        let models_dir = resolve_models_dir(root)
            .ok_or_else(|| format!("Could not locate ai-grace/models under {:?}", root))?;
        let ckpt_dir = models_dir.join("t13-grace-gemma4-all-stage6");
        let tok_path = ckpt_dir.join("bpe_tokenizer.json");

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

        Ok(Self {
            models_dir,
            engine,
            tokenizer,
            atlas,
            facet_jepa,
            trust_ledger: PeerTrustLedger::default(),
            checkpoint_crc32,
        })
    }

    pub fn status_json(&self) -> String {
        let c = &self.engine.checkpoint;
        let (atlas_portolans, atlas_splats) = match &self.atlas {
            Some(a) => (a.portolans.len(), a.splats.len()),
            None => (0, 0),
        };
        format!(
            "{{\"ok\":true,\"modelName\":\"t13-grace-gemma4-all-stage6\",\"format\":\"T13GCKP6\",\"vocabSize\":{},\"channels\":{},\"dSsm\":{},\"layers\":{},\"checkpointCrc32\":\"0x{:08x}\",\"jepaHeadTrained\":{},\"atlasLoaded\":{},\"atlasPortolans\":{},\"atlasSplats\":{},\"facetJepaLoaded\":{},\"modelsDir\":\"{}\"}}",
            c.vocab_size,
            c.num_channels,
            c.d_ssm,
            c.num_layers,
            self.checkpoint_crc32,
            c.jepa_action_head.len() == 6 * (c.d_ssm as usize),
            self.atlas.is_some(),
            atlas_portolans,
            atlas_splats,
            self.facet_jepa.is_some(),
            json_escape(&self.models_dir.to_string_lossy().replace('\\', "/")),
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
        let scope = scope_from_value(req.get("scope"), ScopeLevel::Player);
        if let Some(seed) = req.get("seed").and_then(|v| v.as_u64()) {
            self.engine.reseed(seed);
        }

        let t0 = Instant::now();
        let (text, res, qpos) = self.engine.generate_text(
            &self.tokenizer,
            prompt,
            max_tokens,
            temperature,
            top_k,
            self.atlas.as_ref(),
            scope,
        );
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let terminology_ok = if scope <= ScopeLevel::Player {
            validate_t13_terminology(&text).is_ok()
        } else {
            true
        };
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

        Ok(format!(
            "{{\"ok\":true,\"text\":\"{}\",\"tokens\":[{}],\"haltedByNodens\":{},\"maxVoidPenalty\":{:.4},\"terminologyOk\":{},\"anchors\":[{}],\"elapsedMs\":{:.2}}}",
            json_escape(&text),
            ids_json,
            res.halted_by_nodens,
            res.max_void_penalty,
            terminology_ok,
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
        let viewer_scope = scope_from_value(req.get("viewerScope"), ScopeLevel::Player);
        let system_pressure = req
            .get("systemPressure")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0) as f32;
        let goal_coords = parse_f64_array4(req.get("goalCoords"), [0.0; 4]);
        let sensor = EmbodiedSensorFrame {
            active_tier: match req.get("sensorTier").and_then(|v| v.as_u64()).unwrap_or(1) {
                0 => SensorComputeTier::Tier0DistanceProbes,
                1 => SensorComputeTier::Tier1Psychosocial,
                2 => SensorComputeTier::Tier2TacticalGrid,
                _ => SensorComputeTier::Tier3CameraVisionLatent,
            },
            distance_probes_8: parse_f32_array8(req.get("distanceProbes"), [1.0; 8]),
            target_rel_pos: goal_coords,
            emotional_state: parse_f32_array4(req.get("emotionalState"), [0.0; 4]),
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

        let goal = JepaDecisionGoal {
            goal_portolan_coords: goal_coords,
            ..JepaDecisionGoal::default()
        };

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
        let context_tokens = if let Some(arr) = obj.get("contextTokens").and_then(|v| v.as_array()) {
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
            node_id: req.get("workerNodeId").and_then(|v| v.as_u64()).unwrap_or(1) as u32,
            role: worker_role_from_value(req.get("workerRole")),
            max_authorized_scope: scope_from_value(req.get("workerMaxScope"), ScopeLevel::Player),
            vram_mib: req.get("vramMib").and_then(|v| v.as_u64()).unwrap_or(4096),
            compute_score: req.get("computeScore").and_then(|v| v.as_u64()).unwrap_or(100) as u32,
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
            .handle_generate_json(r#"{"prompt":"In T13, a character draws","maxTokens":12,"temperature":0.0}"#)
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
        let ok = gen_ok && jepa_ok && scent_ok && compound_ok && offload_ok;
        let report = format!(
            "{{\"ok\":{},\"generateOk\":{},\"jepaOk\":{},\"facetScentAtomic\":{},\"facetCompoundRejected\":{},\"offloadRoundtripOk\":{},\"atlasPortolans\":{},\"atlasSplats\":{}}}",
            ok,
            gen_ok,
            jepa_ok,
            scent_ok,
            compound_ok,
            offload_ok,
            rt.atlas.as_ref().map(|a| a.portolans.len()).unwrap_or(0),
            rt.atlas.as_ref().map(|a| a.splats.len()).unwrap_or(0)
        );
        (ok, report)
    }
}
