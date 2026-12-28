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

### 3.5 Training Status: Committed Stage 2a Seed vs. Full-Corpus Distillation Passes
- **What is committed today (`models/t13-grace-gemma4-all-stage2a`):** A **Stage 1 + Stage 2a multi-teacher seed checkpoint** (`0.54 MiB` paged 2-bit ternary `T13GCKP2`, `vocab=4096, channels=16, d_ssm=256, layers=4`) distilled across **236 stratified sequences / 2,770 supervised token steps** (~1.4% of the 17,023-chunk corpus) from all 4 updated Gemma 4 teachers (`e2b`: 110, `e4b`: 110, `26b`: 8, `31b`: 8), achieving `KL: 7.435510 → 0.172657` and `90.07%` top-1 teacher agreement on the seed batch.
- **Still needed for production fluency:**
  1. **Pass 2 — Full 17,023-Chunk Rules + Codebase Saturation (~2–4h unattended GPU run):** Scale resumable caching (`4,000–17,000` chunks on `e2b`/`e4b` + `250+` high-value chunks on `26b`/`31b`) and scale student capacity (`vocab_size=16384..32768`, `num_channels=32..64`, `d_ssm=512..1024`, `num_layers=8..12`), which in 2-bit ternary `T13GCKP2` still fits in **~6–22 MiB** (1–2 GitHub-safe pages).
  2. **Pass 3 — General Q&A, JEPA Counterfactual Card Rollouts & Phase 2b:** Distill multi-turn Author/Referee Q&A + legal-vs-illegal T13 action pairs for `CliffordJepaPredictor`, then unlock Phase 2b (Clause Block Diffusion, full Nano-Expert routing, Latent CoT).

---

## 4. How to Use Grace — Three Practical Modes

### Mode A — Internal Diegetic Text, Dialogue & Yarn-Teller Narration
Grace pairs with `AIService.js` (`generateTextStream`, `generateJson`, user consent gate, `<think>` stripping), `T13AgenticGematriaBridge`, `ContextCompaction` (`StateMask`), `SkillTreeManager`, and `T13OracleBreaker`.
- **Strict Authority:** *AI suggests; deterministic rules commands or Referee confirmation commit state.* AI outputs never mutate `GameState` directly.
- **Role Privacy (`scopes.json`):** Player-facing prompts strictly redact `3=ref` Referee secrets, shadow motives, and hidden stakes.
- **Diegetic UI Masking:** Standalone games (such as *Wormhole Racers*) expose zero raw T13 tabletop jargon (`Yin`, `Yang`, `Facet`, `Sway`, `Boon`, `Chi`, `Yarn-Teller`, `Monster Pool`, `Psychosocial`).

### Mode B — Clifford-JEPA Gameplay & Option Decision Engine (`CliffordJepaPredictor`)
Rather than asking an LLM to emit free text to pick a move, T13's rules engine passes the finite list of **legal candidate options** (card play from hand, Sway/Chi spend, Plot beat, tactical stance) directly to `t13_grace_coda::CliffordJepaPredictor::rank_options`:
1. Prefill the shared context once and snapshot `(ssm_state, last_latent_y, position, nodens)`.
2. Drop any option with `required_scope > viewer_scope` (`3=ref` hidden from players).
3. Step each legal option forward through the Clifford+SSM transition operator **with zero text decoding**.
4. Score every option by energy (lower = better fit):
   $$E(z_t, a_k) = w_l \|z_{t+1} - z_{\text{goal}}\|_2^2 + w_p\,d_{\text{Minkowski}}(\hat{x}_{t+1}, x_{\text{goal}})^2 + w_v\,V_{\text{void}}(\hat{x}_{t+1}) - w_h\,H_{\text{Gematria}}(a_k)$$

### Mode C — Internal Codebase Expert & Game-Building Co-Pilot
Because Grace's training curriculum includes **14,407 chunks of the live T13NGE codebase** alongside `394` architecture chunks and `2,209` rule chunks, she can act as an offline specialist inside **Author Studio 2.0**:
- **Author Studio 2.0 Panels:** `WorkspaceWindowManager`, `NarrativeNodeGraphPanel` (`.ng` DAGs), `StateMachineGraphPanel`, `CodeJsonEditorPanel`, `T13GematriaInspectorPanel`, and `AiBudgetAndDiagnosticsPanel`.
- **Codebase & Schema Queries:** Answer questions about `src/t13ne/`, `crates/t13-*`, `server/`, and `mcp/` APIs, event buses, and JSON schemas offline.
- **Scaffolding New Standalone Games:** Guide authors through the canonical *Wormhole Racers* adapter pattern (`ViewManager` game adapter, `moduleSettingsSchema` → `T13RuleSettings`, shared species `PsychosocialSpace` + Bridge Nodes, `.ng` Narrative DAGs, Facet/Annex/Species JSON packs, and session Gain plugins).
- **Per-Game Specialization:** Attach a tiny swappable **`BivectorDeltaPack`** per game or setting so each project develops its own tone and tactical intuition on top of the shared `T13-Grace` base.
