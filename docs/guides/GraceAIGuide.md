# T13-GRACE AI & Game-Building Co-Pilot Guide

**Working Codename:** **`T13-GRACE`** (*T13 **G**eometric **R**elational **A**lgebraic **C**ognitive **E**ngine*, informally *"Grace"*)  
**Scope:** Sovereign local AI engine, Clifford-JEPA decision system, and internal codebase/game-building co-pilot for the **T13 Narrative Game Engine (`T13NGE`)**.  
**Companion Architecture Spec:** [LOCAL_AI_COGNITIVE_SPECIFICATION.md](../architecture/LOCAL_AI_COGNITIVE_SPECIFICATION.md)

- **G — Geometric:** Stacked 4D Portolan manifolds, Minkowski metric, `PureMetric (0x91)` curvature splats, and `Void` contradiction repellers.
- **R — Relational:** 48-byte 6-ring `CascadingReferentPyramid` (extrinsic relational distances to 63 stacked Portolans simultaneously) + `CanonicalPortolanProjector` RMS relational scaling across `gemma4:e2b`, `e4b`, `26b`, and `31b`.
- **A — Algebraic:** `Cl(4,0)` Clifford Geometric Algebra (`CliffordBankSoA`, Lie-algebra bivectors, exact simple & double rotors $R = \exp(-B/2)$, rotational-equivariant Grade-Norm SiLU, and canonical 2-bit ternary algebra).
- **C — Cognitive:** DNGE Dual-Mode scheduling, 5-layer anti-catastrophic-forgetting stack (`ShadowBrain` SLERP, `AnchorValidationFirewall`, `GhostSplat` Verisimilitude, Counterfactual Sleep Dreaming), and `CliffordJepaPredictor` zero-text option/card-play reasoning.
- **E — Engine:** Zero-external-dependency pure-Rust runtime (`t13-grace-coda` $O(1)$ SSM Unwinder + `t13-grace-store` 7-CF persistent LSM).

---

## 1. Identity & Design Philosophy

- **Distinct T13NGE-Native AI:** `T13-Grace` is T13NGE's own **pure-Rust, zero-external-dependency** geometry-based cognitive engine. It is inspired by the `Project-Grace` Rust spine combined with salvaged specs from `PWCA`, `Phasm`, `Krait`, `DNGE`, `Thoth`, `Nodens`, `Phantasm`, and `Trivial-Scout`—it is **not** the standalone `Project-Grace` repository.
- **Zero Third-Party Runtime Dependencies:** Gemma 4, `Ollama`, `llama.cpp`, and PyTorch CUDA are **strictly offline teacher/training tools** used during distillation (`ai-grace/training/` and `t13-grace-distill`). None of them are linked or loaded inside T13NGE's runtime.
- **100% Deterministic Offline Fallback:** Every game, tabletop session, and Author Studio workflow remains fully playable and editable with zero AI daemon running.

---

## 2. How Grace Operates

### 2.1 Geometric Compute (`t13-grace-kernels` & `t13-grace-coda`)
Grace computes over **`Cl(4,0)` multivector banks** (`CliffordBankSoA`, `[16][C]` Structure-of-Arrays layout) rather than unstructured flat dense vectors:
- **Exact Simple & Double-Rotation 4D Rotors:** $R = \exp(-B/2)$, $M' = R M \tilde{R}$, preserving norm and enabling exact inverse recomputation ($\tilde{R} M' R = M$ within $10^{-4}$).
- **Clifford RoPE (`SPEC_06 §4.2`):** Orthogonal `(e12, e34)` double-plane positional rotations.
- **Rotational-Equivariant Grade-Norm SiLU Gating:** Uniformly gates each grade $g \in \{0..4\}$ so $\text{Gate}(R M \tilde{R}) = R\,\text{Gate}(M)\,\tilde{R}$.
- **Entropy-Gated Clifford Attention (`SPEC_06 §5.2`):** Low-entropy queries use fast Grades 0 & 2 only; high-entropy queries unlock all 5 grades (16 blades).
- **KAN Cubic B-Spline Vertical Striping (`SPEC_05 §4–5`):** Clamped Cox-de Boor basis with exact partition of unity ($\sum B_k(x) = 1$).
- **Inverted-Choice Nano-Experts (`d_nano = 64`) + `NACTE` Entropy Bypass + `KraitDirector`:** Low-entropy tokens bypass MoE; `system_pressure > 0.8` from `EnginePerformanceGovernor` enforces 50% sparsity and Reflexive mode.
- **Stage 2a $O(1)$ SSM Unwinder & Fail-Closed `Nodens`:** Constant-state recurrent decoding with a normalized standing-wave cycle detector (default OFF, fails closed on NaN/Inf).

### 2.2 Stacked 4D Portolan Memory (`t13-grace-memory` & `t13-grace-store`)
- **Stacked 4D Portolan Atlas:** Overlapping 4D Portolans share one designated `stacking_axis` (`shared_dim_id`) to synthesize arbitrarily high-dimensional semantic space without densifying unrelated records.
- **Exact 48-Byte 6-Ring `CascadingReferentPyramid` (`6 × u64`):** Every semantic/metric splat stores cascading bit-depth distances to **63 stacked Portolans simultaneously**:
  - Ring 0 (nearest 1 Portolan): `1 × 64-bit` (`f64` exact distance)
  - Ring 1 (next 2 Portolans): `2 × 32-bit` (`f32`)
  - Ring 2 (next 4 Portolans): `4 × 16-bit` (`f16`)
  - Ring 3 (next 8 Portolans): `8 × 8-bit` (log-quantized `u8`)
  - Ring 4 (next 16 Portolans): `16 × 4-bit` (log-quantized `INT4`)
  - Ring 5 (next 32 Portolans): `32 × 2-bit` (canonical balanced ternary bearing `01=+1, 00=0, 10=-1`)
- **Polymorphic `StructuralSplat` Taxonomy:** `Anchor`, `PendingAnchor` (one-way terminal lifecycle), `Semantic (0xA1)`, `PureMetric (0x91)` (Lie-algebra bivector curvature), `Boundary`, `Void` (strictly negative-opacity contradiction/forbidden repellers), `Velocity`, and `Ghost` (`VerisimilitudeMatrix`).
- **7-Column-Family Persistent Store (`t13-grace-store`):** Pure-Rust LSM with IEEE CRC-32 WAL crash recovery, sorted SSTables + 10-bit Bloom filter, NTFS-safe binary keys (zero `:`), eviction-protected `cf_failures`, content-addressed `.awb` `ColdVault`, `T13BNDL1` atomic manifold bundles, and an optional `rocksdb-native` feature seam.

### 2.3 Shared-Portolan Cross-Model Scaling (`CanonicalPortolanProjector`)
The four local Gemma 4 teachers have different hidden widths and MoE structures (`e2b`: `d=1536`, `e4b`: `d=2560`, `26b`: MoE, `31b`: dense), yet share the same **262,144-token vocabulary**.  
`CanonicalPortolanProjector` (`t13-grace-kernels::uvt`) calibrates each teacher against the **same 63 canonical Portolan landmarks** by its pairwise RMS distance $\sigma_m$ and projects queries via top-8 Gaussian RBF barycentric weighting. Because Euclidean distances are invariant to orthogonal basis rotations and zero-padded width differences, all four teachers address the **exact same 4D Portolan coordinates and 6-ring pyramids**.

### 2.4 Five-Layer Anti-Catastrophic-Forgetting Defense Stack
1. **Immutable Core & Authoritative Rules:** Frozen distilled base + immutable `Anchor` splats + `0.95`-confidence `Familiarizer` Engrams for canonical T13 rules.
2. **Reflexive Isolation & Localized BF16 Hydration:** Reflexive `<16 ms` ticks never mutate weights; plasticity runs only inside localized Cognitive hydration stalls using the fixed STDP rule.
3. **Blue-Green `ShadowBrain` & Swappable `BivectorDeltaPack`s:** Async CPU updates step in Lie-algebra bivector space with Grassmann simplicity regularization ($\|B \wedge B\|^2$) and soft-merge via SLERP ($\gamma = 0.01$). Per-game/per-setting packs stay isolated from the shared base.
4. **Verification Firewalls & Accumulative Contradiction:** `AnchorValidationFirewall` blocks drift, `scopes.json` leaks, and `HP`/`XP` terminology violations; `SPEC_06 §1.2` requires independent verification for canonical promotion; `GhostSplat`s accumulate weak contradictions without overwriting canon.
5. **Counterfactual Sleep Dreaming & Bounded Homeostatic Erosion:** Idle `Xoshiro256**` sleep dreaming replays `cf_failures` alongside anchor invariants, while `SPEC_06 §9.6` bounded sigmoid tax prunes low-salience noise without singularities.

---

## 3. How Grace Was Built & Trained

1. **Pre-Training Teacher Refresh:** All unique local Gemma 4 models (`e2b`, `e4b`, `26b`, `31b`) are updated via scoped `ollama pull` (`run_gemma4_distill.ps1 -Mode update -AllModels`) before distillation.
2. **3-Domain T13 Curriculum (`1,085` files → `17,010` chunks):**
   - **`rules` (`confidence = 0.95`, 2,209 chunks):** `docs/rules/`, `docs/referee/` (`3=ref`), `docs/notes/sway_rules.md`.
   - **`architecture` (`confidence = 0.85`, 394 chunks):** `docs/architecture/`, `docs/guides/`, `docs/t13-summary/`, `docs/wormhole-racers/`, `mcp/README.md`.
   - **`codebase` (`confidence = 0.80`, 14,407 chunks):** `crates/**/*.rs`, `server/**/*.js`, `mcp/*`, and `src/t13ne/**/*` (prefixed `[T13Code: <path>]`), allowing code guards to remain intact while player-facing prose quarantines forbidden `HP`/`XP` strings.
3. **Multi-Teacher GPU Distillation (`llama-server.exe` + RTX 4060 PyTorch CUDA):**
   - Top-64 exact logprob caching across all four updated Gemma 4 teachers (`e2b`, `e4b`, `26b`, `31b`).
   - Vectorized CUDA training combining **weighted multi-teacher KL divergence**, **JEPA next-state predictive loss + VICReg variance hinge**, **scale-normalized Shared-Portolan relational distance loss**, and **Grassmann simplicity loss** ($\|B \wedge B\|^2$).
4. **GitHub-Safe Paged Artifacts (`T13GRACE_PAGED_V1` + `T13GCKP2`):**
   - No Git LFS and no external HuggingFace hosting required.
   - `T13GCKP2` packs `embed_proj` and `lm_head` with canonical 2-bit ternary weights (`00=0, 01=+1, 10=-1`) + per-row `f32` AbsMean scales (~15× smaller than FP32).
   - Checkpoints (`manifest.t13ckpt.json` + `pages/page_XXXX.t13pg`) and canonical Portolan Atlas bundles (`manifest.t13bndl.json` + `pages/`) are split into `<= 24 MiB` pages (hard ceiling `32 MiB`, strictly below GitHub's 50 MiB warning and 100 MiB block) with per-page and whole-payload IEEE CRC-32 verification.

---

### 3.5 Training Status: Pass 2 Completed (~12.6M Params) & Tomorrow's Remaining Manifold Steps
- **Completed & verified today (`models/t13-grace-gemma4-all-stage2a`):** **Pass 2 Scaled Multi-Teacher Checkpoint** (`3.11 MiB` / `3,256,884` bytes paged 2-bit ternary `T13GCKP2`, ~12.6M params: `vocab=12288, channels=32, d_ssm=512, layers=6`) trained on RTX 4060 CUDA across **1,048 sequences / 12,309 supervised top-64 steps** (`e2b`: 497, `e4b`: 497, `26b`: 27, `31b`: 27; ~6.1% of the 17,051-chunk corpus), achieving `KL: 8.380988 → 0.512910`, `final_jepa_loss = 0.253198`, `final_rel_loss = 0.027103`, and **`84.78%` top-1 teacher agreement**.
- **Remaining for full production fluency & manifold geometry:**
  1. **63-Landmark Stacked 4D Portolan Atlas (`models/t13-canonical-atlas` — COMPLETED):** Built & persisted across 4 stacked strata (`63` Portolans, `63` `Anchor`s, `63` Pass-2-seeded `PureMetric (0x91)` curvature splats, `5` `Void` guard repellers, and `5,144` `Semantic (0xA1)` splats with 48-byte 6-ring pyramids = **`5,275` total splats**, `0.56 MiB` paged `T13BNDL1` + durable 7-CF `LsmStore`).
  2. **Pass 3 — `T13GCKP3` LittleBit-2 Joint-ITQ + Cross-Channel Mixing + Selective SSM + Contrastive Embodied NPC JEPA (`models/t13-grace-gemma4-all-stage3` — COMPLETED):** Fixed the OOV `<pad>` leak (UTID `0` never receives target mass), expanded vocab to `16,384`, added per-layer low-rank cross-channel Clifford mixing (`mix_rank=64`), input-selective SSM decay modulation (`ssm_delta_w`), 6-domain contrastive JEPA head (`jepa_action_head`), and **LittleBit-2 Joint-ITQ** (`littlebit2_rank=32`) reducing quantization MSE by **-18.1% on `embed_proj`** (`ratio=0.8191`) and **-37.6% on `lm_head`** (`ratio=0.6244`). Packed in **`4.64 MiB`** (`4,870,204` bytes, 1 page), `KL: 8.7047 → 0.9729`, `jepa = 0.1937`, **`76.16%` top-1 teacher agreement**, zero `<pad>` tokens emitted.
  3. **Pass 4 — `T13GCKP4` Cross-Portolan Attention SSM + Local 10.57M-Token Staged Curriculum (`models/t13-grace-gemma4-all-stage4` — COMPLETED):** Per-layer `P=16` Portolan state bank (`slot_dim=128`), sparse Portolan router, per-Portolan selective SSM, $O(P)=O(1)$ Cross-Portolan Attention, RMSNorm, residual cross-channel mixing (`mix_rank=64`), 16,384-vocab byte-level BPE (`bpe_tokenizer.json`), and **weight-tied LittleBit-2 Joint-ITQ** (`rank=32`, **-24.25% MSE**, `ratio=0.7575`). Trained in two stages (BF16 warm-up → Ternary STE QAT) on **4.9M supervised tokens** drawn from the gitignored **10.57M-token staged corpus** (`stage0`: 5.81M Gutenberg tokens from `D:\GoogleDrive\LightBrain\data\txt-files.tar.zip`; `stage1`: 0.80M deduplicated user novels/lore; `stage2`: 3.97M T13NGE & sibling repo code/docs). Packed in **`2.80 MiB`** (`2,933,192` bytes, 1 page), **`ppl: 16,778.47 → 81.87` peak / `116.87` final**, `top1 = 30.35%` peak / `25.32%` final, zero `<pad>` tokens, coherent free-running English dialogue.
  4. **Pass 5 — `T13GCKP5` Causal Conv1D(k=4) + `16×16` Meta-Attention Portolan SSM (*pruned*):** Trained via exact `log₂(T)` Kogge-Stone parallel associative prefix scan at **97% RTX 4060 utilization** across the **23.26M-token staged corpus** (`ppl: 17,580.25 → 24.87` peak / `35.52` final, `top1 = 44.86%` peak / `37.34%` final, `2.87 MiB`). Export-time ternary quantization of non-STE `cp_*`/`meta_proj_w` matrices caused post-training shock, motivating `T13GCKP6` Blended Precision.
  5. **Pass 6 — `T13GCKP6` Blended-Precision 3-Axis Unbounded Hierarchical Portolan SSM (`models/t13-grace-gemma4-all-stage6` — CURRENT):** Replaces aggressive ternary router packing with **Blended Precision** (`FP32` geometry/control ~0.45 MiB + `BF16` routers/attn/FFN ~3.4 MiB + `Per-Row INT8` weight-tied vocab ~8.0 MiB = **`11.74 MiB`**, `12,312,652` bytes, 1 GitHub page) and adds **Horizontal Coordinate-Keyed Routing + Tree-Biased Meta-Attention**, **Temporal Fast+Medium multi-timescale coordinators**, and **Vertical `6×6` Cross-Layer Meta-Meta-Attention**. Trained 1,600 steps (`batch=48, seq=128`) on the 23.26M-token staged corpus (`ppl: 17,613.71 → 47.46 peak / 52.17 final`, `top1 = 33.50% peak / 32.89% final`), **zero export shock** (coherent dialogue, T13 Markdown tables, and JS/TS/Rust syntax with zero `<pad>` tokens), and pure-Rust multi-threaded CPU **`177.84 tok/s` (`5.62 ms/tok`, `39.19 MiB` weight RAM, `106.0 KiB` state, `243.44 ms` load, `0%` GPU)**.
  - *Checkpoint Hygiene:* Superseded `stage2a`–`stage5` checkpoints have been pruned; only `t13-grace-gemma4-all-stage6/` and `t13-canonical-atlas/` are retained (`13.98 MiB` total across `ai-grace/`).

### 3.6 Continual Learning & Sleep/Dream Consolidation
`T13GCKP6` concludes repeated from-scratch architectural rebuilds. Future improvements do **not** require re-running early Gutenberg passes:
- **Instant Memory & Domain Growth:** New lore, rules, codebase docs, and digitized booklet characters ingest directly into `PortolanSplatAtlas` / `LsmStore` and `FirstOccurrenceLedger`.
- **Modular Specialists & Per-Game Packs:** Narrow skills (such as the `< 60 s` **24-Facet JEPA** Proficiency/Annex/Hitch assessor) and game-specific styles live in compact swappable **`BivectorDeltaPack`**s or auxiliary heads rather than forcing base-model retraining.
- **Background Sleep/Dream Consolidation:** Idle `Xoshiro256**` Sleep/Dreaming replays `cf_failures`, corrected Character Exam diffs, and recent sessions alongside immutable Anchor invariants under `AnchorValidationFirewall`, re-impressing earlier teachings in the background while Grace keeps learning new material continuously.
- **Staging-Protected Pass-3 Validation Gate:** Pass-3 (`1,600` steps, `grad_accum=2`, `13.11M` tokens, `--val-fraction 0.02`) reached train `ce=3.4288` (`ppl=30.84`) and `pred_cos=0.565` with `jepa_acc=1.000`, while held-out `val_ce` moved `3.7648 -> 3.8149` (`val_ppl 43.16 -> 45.37`). Because held-out `val_ce` did not beat Pass-2's `3.7648`, the staging promotion guard kept `models/t13-grace-gemma4-all-stage6` on the better-generalizing Pass-2 checkpoint (`PROMOTED=false`).

### 3.7 Live Engine Integration (Pure-Rust BPE, Atlas Grounding & Native Client)
Grace is now integrated directly into the T13NGE runtime stack with zero Python or external crates.io dependencies:
- **Pure-Rust ByteLevel BPE Tokenizer (`t13-grace-coda::bpe`):** Zero-dependency `GraceBpeTokenizer` backed by `mini_json.rs` matching HuggingFace `bpe_tokenizer.json` with **`10/10` exact token-for-token parity** across prose, contractions, Rust/JS code, T13 rules, and Unicode.
- **Live Portolan Atlas Grounding (`t13-grace-coda::atlas_loader`):** Hydrates `models/t13-canonical-atlas` (`63` Portolans, `5,275` splats) directly into `PortolanSplatAtlas` during inference, mapping prompt tokens to 4D query coordinates and redacting `3=ref` Referee anchors from Player queries.
- **Direct In-Process Native Client (`crates/t13-client-native/src/grace_runtime.rs`):** Embeds `GraceInferenceEngine`, `GraceBpeTokenizer`, `PortolanSplatAtlas`, `FacetJepaAssessor` (`T13FJEP1`), and `PeerTrustLedger` directly inside `t13-client-native`, exposing CLI flags (`--grace-self-test`, `--grace-status`, `--grace-assess-word`, `--grace-generate`) and loopback `/api/grace/*` HTTP endpoints on `--serve-bridge`.
- **Server & JS Surface (`server/index.js`, `AIService.js`, `T13AnnexSynthesizer.js`):** Proxies `/api/grace/*` REST endpoints and scope-blind WebSocket `GRACE_OFFLOAD_JOB` / `GRACE_OFFLOAD_RECEIPT` routing; adds `provider: 'grace'` (now the engine default, with legacy `'mock'` auto-migrated) with `rankNpcActions`, `assessProficiencyWord`, `assessAnnexKnot`, `executeOffloadJob`, and `verifyOffloadReceipt`; adds `assessProficiencyWithGrace` compound-Proficiency warnings to `T13AnnexSynthesizer.js`.
- **Separated Saved States & 256-Byte `GelePacket` NPC Hotswapping (`engram_cache.rs`, `/api/grace/state/*`, `/api/grace/npc/pack`):**
  - Canonical identity establishes Grace as *"automated T13 AI Referee, Yarn-Teller, and Co-author / expert developer in the T13 Narrative Game Engine (T13NGE)"* in `dev_copilot` mode (with MCP tools & engine tags), strictly separated from `game_referee` (`3=ref`) and `game_player` (`2=player`, zero dev/MCP leaks) saved as CRC-32 verified `T13SSTM1` disk Engrams invalidated automatically whenever `ckpt_crc32` or `atlas_rev` changes.
  - Individual NPCs pack into exact **256-byte `GelePacket`s** (`512` hex chars, `gele_to_hex` / `gele_from_hex` with CRC-32) so characters hotswap into `generateGraceFull` and `rankNpcActions` in `< 0.05 ms` without cold starts or messy prompt rebuilding, returning `updatedNpcGeleHex` after each turn.
  - **Shareable `.gele` File Format (`T13GELE1`, `gele_file.rs`):** Wraps human-legible metadata JSON (`id`, `displayName`, `t13ngeId`, `summary`, `mode`, `game`, `genre`, `era`, `tags`, `extraContext`, `author`), source `ckpt_crc32`/`atlas_rev`, the compact exact 256-byte `GelePacket`, and whole-file IEEE CRC-32 (`mcp_tools` stripped on load for `npc_actor` / `game_player` community safety, automatic forward-compatible rehydration on upgraded checkpoints). Inspect via `t13-grace-distill --inspect-gele <file.gele>`, manage via `/api/grace/gele/{save,load,list}`, and browse starter files in `ai-grace/models/gele_library/` (`dev_copilot.gele`, `fiona_talbot.gele`).

---

## 4. How to Use Grace — Three Practical Modes

### Mode A — Internal Diegetic Text, Dialogue & Yarn-Teller Narration
Grace pairs with `AIService.js` (`generateTextStream`, `generateJson`, user consent gate, `<think>` stripping), `T13AgenticGematriaBridge`, `ContextCompaction` (`StateMask`), `SkillTreeManager`, and `T13OracleBreaker`.
- **Strict Authority:** *AI suggests; deterministic rules commands or Referee confirmation commit state.* AI outputs never mutate `GameState` directly.
- **Role Privacy (`scopes.json`):** Player-facing prompts strictly redact `3=ref` Referee secrets, shadow motives, and hidden stakes.
- **Diegetic UI Masking:** Standalone games (such as *Wormhole Racers*) expose zero raw T13 tabletop jargon (`Yin`, `Yang`, `Facet`, `Sway`, `Boon`, `Chi`, `Yarn-Teller`, `Monster Pool`, `Psychosocial`).

### Mode B — Embodied NPC Clifford-JEPA & Option Decision Engine (`CliffordJepaPredictor`)
Rather than asking an LLM to emit free text to pick a move, T13's rules engine passes legal candidate actions across **`Navigation`, `CombatAttack`, `SpeechChoice`, `EmotionalShift`, `CardPlay`, and `EnvironmentSolve`** into `rank_options` / `rank_embodied_actions`, conditioned on hardware-scaled **`SensorComputeTier`** (`Tier0DistanceProbes` → `Tier1Psychosocial` → `Tier2TacticalGrid` → `Tier3CameraVisionLatent`):
1. Prefill the shared context + active sensor tokens once and snapshot `(ssm_state, last_latent_y, position, nodens)`.
2. Drop any option with `required_scope > viewer_scope` (`3=ref` hidden from players).
3. Step each legal option (+ optional 2-step `follow_up_tokens` rollout) through the Clifford+SSM transition operator **with zero text decoding**.
4. Score every option by energy (lower = better fit):
   $$E(z_t, a_k) = w_l \|z_{t+1} - z_{\text{goal}}\|_2^2 + w_p\,d_{\text{Minkowski}}(\hat{x}_{t+1}, x_{\text{goal}})^2 + w_v\,\big(V_{\text{void}}(\hat{x}_{t+1}) + P_{\text{probe}}\big) - w_h\,H_{\text{Gematria}}(a_k)$$

### Mode C — Internal Codebase Expert & Game-Building Co-Pilot
Because Grace's training curriculum includes **14,407 chunks of the live T13NGE codebase** alongside `394` architecture chunks and `2,209` rule chunks, Grace can act as an offline specialist inside **Author Studio 2.0**:
- **Author Studio 2.0 Panels:** `WorkspaceWindowManager`, `NarrativeNodeGraphPanel` (`.ng` DAGs), `StateMachineGraphPanel`, `CodeJsonEditorPanel`, `T13GematriaInspectorPanel`, and `AiBudgetAndDiagnosticsPanel`.
- **Codebase & Schema Queries:** Answer questions about `src/t13ne/`, `crates/t13-*`, `server/`, and `mcp/` APIs, event buses, and JSON schemas offline.
- **Scaffolding New Standalone Games:** Guide authors through the canonical *Wormhole Racers* adapter pattern (`ViewManager` game adapter, `moduleSettingsSchema` → `T13RuleSettings`, shared species `PsychosocialSpace` + Bridge Nodes, `.ng` Narrative DAGs, Facet/Annex/Species JSON packs, and session Gain plugins).
- **Per-Game Specialization:** Attach a tiny swappable **`BivectorDeltaPack`** per game or setting so each project develops its own tone and tactical intuition on top of the shared `T13-GRACE` base.

---

## 5. Zero-Trust Networked AI Offloading & Anti-Cheat (`t13-grace-coda::offload`)
To let modest-GPU players offload heavy `T13-GRACE` / `CliffordJepaPredictor` decisions to stronger networked machines without compromising game integrity:
- **Role Tiering:** **`DedicatedNonPlayerNode`** (trusted headless/spectator compute node) vs. **`PeerPlayerWorker`** (another player's GPU, **hard-capped at `ScopeLevel::Player`** so `3=ref` secrets never leave the authority).
- **Closed Legal-Option Envelopes:** Workers only rank indices inside `legal_candidates`, bound to `session_revision`, `state_snapshot_hash` (`t13_net_snapshot_checksum`), and `checkpoint_crc32`.
- **Deterministic Canary Spot-Checks & `PeerTrustLedger`:** Authority hosts run `< 0.2 ms` single-candidate + rival canary verification checking `ssm_trace_crc32` and energy ordering to catch "dumb-boss" sabotage or tampered weights, automatically quarantining dishonest peers with instant local Tier-0 fallback.
