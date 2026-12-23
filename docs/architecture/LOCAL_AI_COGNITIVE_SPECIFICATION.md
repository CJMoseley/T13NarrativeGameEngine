# T13 NGE Sovereign Local AI & Cognitive Architecture Specification (Working Codename: T13-Grace)

Status: Active architectural specification (Waves 23–27; complements [T13 NGE Author 2.0 Master Specification](./T13_NGE_AUTHOR_2_0_SPECIFICATION.md), [Platform Architecture Specification](./platform-specification.md), and [Product and Implementation Specifications](./product-specifications.md)).

Last updated: 2026-12-23.

---

## 1. Executive Verdict & Owned-Project Assessment Matrix

### 1.1 System Identity, Strict Exclusions & Why `KRAQEn` Is Removed from Runtime
- **Distinct T13NGE-Native AI System (`T13-Grace`):** This system is **technically a distinct, T13NGE-native AI system** (informally called *"Grace"* for convenience, working codename **`T13-Grace`**), **not** the standalone `Project-Grace` repository itself. `Project-Grace` supplies the 6-crate Rust architectural spine, which `T13-Grace` fuses with Gemma 4 offline distillation, `Phantasm`'s T13 narrative/Gematria layer, `Project-Krait`'s game-native Director/Familiarizer/Imagination, `DNGE`'s Dual-Mode Latency, `Trivial-Scout`'s OPFS/WebGPU delivery, and salvaged specs from `PWCA v4`, `Phasm`, `Thoth`, and `Nodens`.
- **Third-party runtimes excluded:** `larql`, `BitNet`, `llama.cpp`, and `mamba` are **not** T13NGE's AI runtime.
- **No C++ hybrid embedding:** None of the C++20 prototypes (`Project-PWCA`, `Project-Phasm`, `Project-Krait`, `Project-Medusa`, `KRAQEn`, `Project Thoth`, `Project APIS`, `Project-Chrysalis`, `Project-STUPIDNAME`) are linked into T13NGE as C++ libraries. All core AI crates are **pure Rust** (plus direct TS/WASM ports of `Phantasm`'s narrative modules).
- **Why `KRAQEn` is NOT in `Project-Grace`'s student runtime:** Embedding `KRAQEn`'s Transformer micro-block execution inside Grace's student runtime would directly conflict with Grace's goal of **learning from a Gemma 4 teacher**, creating a split-brain hybrid (Transformer blocks vs. Clifford/SSM Fibre Pages) and working against Grace's own architecture converging.
  - **Runtime = Pure Rust `Project-Grace` (`PHASM-GRACE`)** — unified Cl(4,0) rotors, 64 KiB Fibre Pages, SSM/Mamba-3 Unwinder, Nano-Experts, NACTE highway, and `t13-grace-shadow`.
  - **`KRAQEn`'s only role (strictly offline/optional):** Optional VRAM-compression technique inside the **offline distillation harness (`t13-grace-distill`)** when a training host must fit both a large Gemma 4 teacher and the Grace student into tight consumer VRAM (e.g., 8 GB). One architecture-compatible concept is borrowed into Grace: **Per-Game/Per-Setting Swappable Bivector Delta Adapters**.

### 1.2 Complete Owned-Project Disposition Matrix

| Owned Project | Role in T13NGE | Key Contribution | Runtime Language |
|---|---|---|---|
| **`Project-Grace`** (`d:\GIthubreps\Project-Grace`) | **Core Sovereign AI Engine (Push to Completion)** | 6-crate Rust architecture (`t13-grace-algebra`, `t13-grace-core`, `t13-grace-memory`, `t13-grace-kernels`, `t13-grace-shadow`, `t13-grace-coda`) distilled offline from Gemma 4 | **Pure Rust** (optional sidecar workspace) |
| **`Phantasm`** (`d:\GIthubreps\Phantasm`) | **Immediate T13 Narrative & App Layer (Wave 23)** | `T13AgenticGematria` + harmonics + impressions, 4-tier `ContextCompaction`, `SkillTreeManager`, `T13OracleBreaker`, `LoomGraphAnalytics`, `.ng` DAGs, `AiRequestQueue` | **TS + Rust/WASM** |
| **`Project-Krait`** (`d:\GIthubreps\Project-Krait`) | **Game-Native Multiplier (3 Rust Ports)** | **Director** (~10K-FLOPs pressure gate), **Familiarizer** (4-head Engrams, 0.95 confidence rulebook learning + Ribbon Filters), **`t13-grace-imagination`** (<5 MB Neural-CA tile/mesh micro-models) | **Rust** |
| **`DNGE`** (`d:\GIthubreps\DNGE`) | **Scheduling & Memory Control Contract** | Dual-Mode Latency (Reflexive `<16 ms` vs. Cognitive hydration stalls), Precision Continuum, Homeostatic Tax (`μ`) pruning, VRAM budget enforcement | **Rust** (inside `t13-grace-core`) |
| **`Trivial-Scout`** (`d:\GIthubreps\Trivial-Scout`) | **Browser/WebGPU Delivery Layer (Wave 27)** | Pure-64 Header-Split 64-byte tiles, Carto-Index prefetch, **OPFS Zipped Tile Stacks** (4 GB RAM browser streaming), Least-Resonant Eviction, `.wgsl` shaders | **Rust/WASM + WGSL** (`t13-grace-webgpu`) |
| **`Project-PWCA` v4 Specs** (`d:\GIthubreps\Project-PWCA\Project PWCA`) | **Spec Salvage Only (NOT C++)** | `UTID` Universal Tokenizer, author-settled Portolan Odometer v4 math (tryte bundling, persistent locks, `SCROLL`, `1+3` SWAR), bounded streaming GGUF/Safetensors reader (`§3`), `config/inference.toml` early-exit rollback | **Rust** |
| **`Project-Phasm`** (`d:\GIthubreps\Project-Phasm`) | **Spec Salvage Only (NOT C++)** | **Ghost Splats & Verisimilitude Calibration Matrix (Accumulative Contradiction)**, `Ingest → Snapshot → Plan → Execute → Commit`, `/v1/resource/limits` governor API | **Rust** |
| **`Project Thoth`** (`d:\GIthubreps\Project Thoth`) | **Kernel Math Salvage Only** | 2-bit packed ternary SIMD math for `t13-grace-memory`/`t13-grace-kernels` sweep tiers | **Rust** |
| **`Nodens`** (`d:\GIthubreps\Nodens\Project Nodens`) | **Cycle Breaker Salvage Only** | Standing-wave cycle detector for `t13-grace-coda` Latent CoT loop breaking | **Rust** |
| **`KRAQEn`** (`d:\GIthubreps\KRAQEn`) | **Offline Training Helper Only** | Optional offline VRAM compression for hosting the Gemma 4 teacher inside `t13-grace-distill` + inspiration for swappable bivector delta packs | **Excluded from runtime** |
| **`Project-Medusa` / `APIS` / `Chrysalis` / `STUPIDNAME`** | **No Integration** | Superseded precursor/umbrella C++ specs & prototypes | — |

---

## 2. Four-Layer Sovereign Rust Architecture (`PHASM-GRACE` Companion Workspace)

T13NGE's 14 existing `crates/t13-*-wasm` crates remain **zero-external-dependency**. All `Project-Grace` crates live in an **optional native Rust companion workspace** bridged via `t13-client-native` (`127.0.0.1:13130`) or `server/` (`localhost:5713`).

```text
+---------------------------------------------------------------------------------+
|  Layer 3: Governance, Persistence & Invariant Firewalls                         |
|  - DNGE Dual-Mode Latency + Krait Director <-> EnginePerformanceGovernor        |
|  - t13-grace-shadow: Blue-Green Shadow Brain + Anchor Validation Firewall + SLERP   |
|  - PWCA config/inference.toml early-exit & quality-policy rollback              |
|  - Phasm Ghost Splats & Verisimilitude (Accumulative Contradiction)             |
|  - RocksDB 4-CF Persistence (cf_failures, cf_successes, cf_evicted_cold, telem) |
+---------------------------------------------------------------------------------+
|  Layer 2: T13 Narrative Orchestration & Memory (Ported from Phantasm)           |
|  - T13AgenticGematria (TS + Rust/WASM) + Harmonics -> T13ProceduralComposer     |
|  - ContextCompaction (4-tier + StateMask) + mcp/t13-knowledge-index.json        |
|  - SkillTreeManager (token-budgeted Facet/Species/Loom/Ordeal prompt compiler)  |
|  - T13OracleBreaker (stalemate detector + T13 I-Ching / Quest / Twist decks)    |
|  - LoomGraphAnalytics (LeidenCommunityDetector) + NarrativeDagEngine (.ng DAGs) |
+---------------------------------------------------------------------------------+
|  Layer 1: Pure Rust Project-Grace Runtime (Gemma 4-Distilled, Zero Gemma at RT) |
|  - t13-grace-algebra + t13-grace-core + t13-grace-memory + t13-grace-kernels + t13-grace-coda       |
|  - Per-Game/Setting Swappable Bivector Delta Adapters (tiny rotor packs)        |
|  - t13-grace-imagination (<5 MB LRU Neural-CA 32x32 tiles & low-poly 3D descriptors)|
|  - t13-grace-webgpu (Trivial-Scout OPFS Zipped Tile Stacks + .wgsl browser delivery)|
+---------------------------------------------------------------------------------+
|  Layer 0: Deterministic Reflexive Core (<16 ms, 0 LLM calls)                    |
|  - Existing WASM: t13-ai-sim, t13-vm, t13-rules-wasm, NeuralRacerPolicy         |
|  - Existing JS: T13PsychosocialStateMachine, T13HistoricalPlots                 |
|  - Ported: T13AgenticGematria WASM + Pairwise NPC Impression Matrix             |
+---------------------------------------------------------------------------------+
```

### 2.1 Rust Crate Dependency Hierarchy

```text
                        +-------------------+
                        |   t13-grace-algebra   |  (Cl(4,0) rotors, Portolan Odometer v4 SWAR)
                        +-------------------+
                                  |
                                  v
                        +-------------------+
                        |    t13-grace-core     |  (64 KiB Fibre Pages, GELE, UTID, DNGE Dual-Mode)
                        +-------------------+
                    /             |              \
                   v              v               v
   +-------------------+  +---------------+  +-------------------+
   |   t13-grace-memory    |  | t13-grace-kernels |  | t13-grace-imagination |
   | (OmniVector256,   |  | (SoA rotors,  |  | (<5 MB Neural-CA  |
   |  RocksDB 4-CF,    |  |  Nano-MoE,    |  |  32x32 tiles &    |
   |  Familiarizer,    |  |  NACTE, Krait |  |  low-poly meshes) |
   |  Ghost Splats)    |  |  Director)    |  +-------------------+
   +-------------------+  +---------------+
                    \             |
                     v            v
                        +-------------------+
                        |   t13-grace-shadow    |  (Blue-Green CPU Shadow, SLERP -> rotors &
                        +-------------------+   bivector delta packs, Anchor Firewall)
                                  |
                  +---------------+---------------+
                  v                               v
        +-------------------+           +-------------------+
        |    t13-grace-coda     |           |   t13-grace-webgpu    |
        | (SSM Unwinder,    |           | (Trivial-Scout    |
        |  Block Diffusion, |           |  Pure-64 / OPFS / |
        |  Latent CoT +     |           |  .wgsl shaders)   |
        |  Nodens breaker)  |           +-------------------+
        +-------------------+
                  ^
                  |  (Offline training/distillation only — NEVER loaded at runtime)
        +-------------------+
        |   t13-grace-distill   |  (Gemma 4 teacher -> Stage 1 warm-start & Stage 2 KL distill;
        +-------------------+   optional offline KRAQEn teacher-compression helper)
```

---

## 3. Gemma 4 → `Project-Grace` Progressive Distillation Pipeline (`t13-grace-distill`)

Gemma 4 is the **offline training/distillation teacher**, never a runtime dependency of T13NGE. This cleanly resolves Grace's Cold-Start Pretraining Wall without compromising Grace's unified Clifford/SSM architecture.

### 3.1 Stage 1 — Vocabulary, Embedding & Subspace Warm-Start (Offline)
- Use `PWCA v4`'s bounded-memory streaming GGUF/Safetensors reader (§5.2) to read Gemma 4 weights safely with zero pickle and hard caps.
- Map Gemma 4's vocabulary 1:1 into the model-independent **`UTID` Universal Tokenizer** lexicon (`t13-grace-core`), keeping Engrams and delta adapters portable across future Gemma upgrades.
- Transplant Gemma 4's input/output embedding projection to warm-start `t13-grace-coda`'s token head (`W_head`).
- Initialize `t13-grace-kernels`' Nano-Expert projection (`W_down: d_model → d_nano = 64`) and `t13-grace-algebra` bivector bases via single-pass randomized SVD over Gemma 4 layer projections.

### 3.2 Stage 2 — Staged Teacher–Student Distillation (Offline)
- Stream general English + T13 domain corpora through the local Gemma 4 teacher.
- Optimize Grace using logit KL divergence (`D_KL(P_Gemma4 || P_Grace)`) plus projected hidden-state alignment against Grace's Fibre Pages.
- **Mandatory Convergence Order:**
  1. **Phase 2a:** Converge the **SSM/Mamba-3 Output Unwinder** first against Gemma 4 logits (fast, proven token coherence and valid JSON schema output).
  2. **Phase 2b:** Activate **Clause Block Diffusion**, **Expert-Choice Nano-Experts**, **NACTE entropy bypass**, **Recurrent Latent CoT**, and **DENS** expansion only after Phase 2a passes coherence gates.
- *Optional offline helper:* If the training host has tight VRAM (e.g., 8 GB) when running both Gemma 4 teacher and Grace student simultaneously, `t13-grace-distill` may apply `KRAQEn`-style dynamic teacher bit-depth compression strictly during offline training.

### 3.3 Stage 3 — Sovereign Runtime & Online Self-Learning (Zero Gemma 4 at Runtime)
- Once distilled weights pass coherence and T13 anchor gates, **Gemma 4 is unloaded completely**.
- At runtime inside T13NGE, **`t13-grace-shadow`** runs asynchronously on CPU:
  1. Reads high-salience failure records from `cf_failures` in RocksDB.
  2. Computes Lie-algebra bivector gradient updates (`B_new = B_old - η ∇B`, `R_shadow = exp(-B_new / 2)`).
  3. Validates the update against all registered `AnchorTestCase` invariants via the **Anchor Validation Firewall** (if `||output - expected_attractor||_2 > ε_drift` for **any** anchor, reject immediately and log back to `cf_failures`).
  4. Soft-merges approved updates into live rotors via **SLERP DMA** (`γ = 0.01`) to prevent mid-session drift.
  5. Runs idle **Counterfactual Sleep Dreaming** between scenes/sessions.
- **Per-Game / Per-Setting Swappable Bivector Delta Packs:** Inspired by `KRAQEn`'s MoLoRA concept but native to Grace's math, each Game Package, Setting, Species, or Yarn-Teller Module can ship or learn a tiny, swappable bivector delta pack applied on top of Grace's shared distilled base rotors.

---

## 4. `Phantasm` → T13NGE Direct Porting Specification

| `Phantasm` Source Path | T13NGE Target Path | Role & Key Modifications |
|---|---|---|
| `src/harness/agenticGematria.ts` | `src/t13ne/modules/ai/gematria/T13AgenticGematria.js` | Port 4+1 identity layers (`Full`, `Facade`, `Soul`, `Nascent`, `Ghost`), `extractAgentTraits()`, `calculateHarmonics()`, `calculateImpression()`. **Mandatory digraph fix below.** |
| `src/wasm/gematria_t13.{ts,c}` & `assets/gematria_t13.wasm` | `crates/t13-rules-wasm/` (Rust port) | Native Rust/WASM `crunchGematria` + greedy digraph tokenization for zero-overhead runtime parity. |
| `assets/{geometries_t13,T13pitches,tonalModes,keys,interval_ratios,numberTypes,RomanChords}.json` | `src/t13ne/data/gematria/` | Canonical T13 data packs cross-checked against `design/unimplemented/class-t13-ne-geometry.php`. |
| `src/harness/contextCompaction.ts` & `contextSelector.ts` | `src/t13ne/modules/ai/memory/ContextCompaction.js` | 4-tier memory (immutable rules, sliding window, T13 `StateMask` for Plots/Sway/Chi/Action Spaces, episodic cosine recall) paired with `mcp/t13-knowledge-index.json`. |
| `src/harness/skillTreeManager.ts` | `src/t13ne/modules/ai/prompts/SkillTreeManager.js` | Zero-dep Markdown+YAML hierarchical inheritance compiler for Species, Facets, Loom Rules (`t13ne-reasoning.js`), Ordeals, and Yarn-Teller overrides under strict token budgets. |
| `src/harness/oracleEngine.ts` + stalemate check from `stateMachineEngine.ts` | `src/t13ne/modules/ai/oracle/T13OracleBreaker.js` | Swap programmer JSON decks for canonical T13 I-Ching, Quest Spread, and Twist decks to break stalled scenes. |
| `src/graph/phantasmContextEngine.ts` (`LeidenCommunityDetector`) | `src/t13ne/modules/narrative/LoomGraphAnalytics.js` | Narrative Loom community detection, centrality ("god nodes"), and shortest causal paths. |
| `src/graph/nodeGraphEngine.ts` | `src/t13ne/modules/author/NarrativeDagEngine.js` | Executable `.ng` DAG layer for Author Mode 2.0 visual scene/event scripting. |
| `src/harness/{harnessController,harnessQueue,mcpRouter}.ts` | `server/ai/AiRequestQueue.js` | Priority queueing, cancellation, and consent-gated MCP tool invocation (closes Roadmap **H04**). |

> **Do NOT port:** `editor/src/components/t13GeometryInspectorComponent.js` (hardcoded stub using dummy char-code hashing). Rebuild the inspector directly over `T13AgenticGematria`.

- **Mandatory Parity Fix (`getGeometryFromString()`):** `Phantasm`'s TS implementation scans substrings non-greedily and diverges from `gematria_t13.wasm` and `class-t13-ne-geometry.php`. Unify both TS and Rust/WASM ports on greedy left-to-right digraph tokenization (`bh, gh, sh, ch, ph, th, ts, tz`).
- **Musical Harmonic Wiring:** Connect `calculateHarmonics()`, `getTonalMode()`, `getKey()`, `getInterval()`, and `calculateChord()` directly into `T13ProceduralComposer` so locations, active Plots, and NPCs modulate soundtrack **Mode**, key, and interval tension.
- **Pairwise NPC Impression Matrix Schema:**
  ```json
  {
    "subjectId": "npc_001",
    "targetId": "hero_001",
    "subjectGeometry": { "full": 7, "facade": 5, "soul": 2, "nascent": 4, "ghost": 9 },
    "targetGeometry": { "full": 11, "facade": 8, "soul": 3, "nascent": 6, "ghost": 1 },
    "interval": "PerfectFifth",
    "harmonicTag": "Harmonic",
    "score": 8,
    "label": "FAVORABLE",
    "source": "T13AgenticGematria.v1"
  }
  ```

---

## 5. Integrated Subsystems from `Krait`, `DNGE`, `PWCA v4`, `Phasm`, `Trivial-Scout`, `Thoth`, `Nodens`

1. **`Project-Krait` (3 Game-Native Rust Ports):**
   - **Director (`t13-grace-kernels`):** ~10K-FLOPs gating net driven by pooled context vector, token entropy, and `EnginePerformanceGovernor` `system_pressure`. Selects `full / fast / sparse` compute mode and enforces 50% activation sparsity when `system_pressure > 0.8`.
   - **Familiarizer (`t13-grace-memory`):** 4-head multi-head hashed Engram DB with RocksDB Ribbon Filters (~30% less filter RAM). Canonical T13 rules/manuals receive **0.95 confidence** (*Authoritative Rule Learning*).
   - **`t13-grace-imagination`:** <5 MB LRU **Neural Cellular Automata + 2-layer transition MLP** micro-models per domain (`foliage`, `stonework`, `hull_plating`, `clothing`). Generates **32×32 palette tiles** and **parameterized low-poly 3D mesh descriptors**, scaling CA iterations down automatically under high `system_pressure`.
2. **`DNGE` (`t13-grace-core`):** Dual-Mode Latency (*Reflexive* `<16 ms` Layer 0 vs. *Cognitive* async hydration stalls), Precision Continuum, Homeostatic Tax (`μ`) edge pruning, and global VRAM budget enforcement.
3. **`Project-PWCA` v4 Specs (Salvaged into Rust, NOT C++):**
   - `Universal_Tokenizer_Specification.md`: Model-independent `UTID` lexicon + per-model `ModelVocabMap`.
   - `Portolan Odometer Mathematical Specification.md`: Author-settled v4 semantics — tryte bundling applied to start frame with **no intermediate frames**, **persistent column locks** transitioning to `SCROLL` mode when all 4 columns lock, and `"1+3"` SWAR decode verified against plain decode across all 81 trit vectors.
   - `PWCA_Implementation_Plan.md §3`: Bounded-memory streaming GGUF/Safetensors reader (sliding `mmap` windows, per-panel dequant, strict overflow/bounds caps, **zero pickle**, resumable journaled atomic commit) used by `t13-grace-distill`.
   - `config/inference.toml`: Deployment-owned early-exit thresholds (disabled unless explicitly configured) with automatic rollback on quality-policy breach.
4. **`Project-Phasm` (Salvaged into Rust, NOT C++):**
   - **Ghost Splats & Verisimilitude Calibration Matrix (Accumulative Contradiction):** Separates NPC rumors/unverified weak signals from Referee canon; aligned weak signals accumulate contradiction weight for adjudication instead of silently overwriting truth.
   - `Ingest → Snapshot → Plan → Execute → Commit` deterministic agentic cycle with least-privilege Tool Adapters.
   - `/v1/resource/limits` governor API contract.
5. **`Trivial-Scout` (`t13-grace-webgpu`):** Pure-64 Header-Split 64-byte tiles, Carto-Index N+5 look-ahead prefetching, **OPFS Zipped Tile Stacks** (4 GB RAM browser streaming), Least-Resonant Eviction (LRE), and `.wgsl` compute shaders.
6. **`Project Thoth`:** 2-bit packed ternary SIMD kernel math (`00:0, 01:+1, 11:-1`) for `t13-grace-memory`/`t13-grace-kernels` sweep tiers.
7. **`Nodens`:** Standing-wave cycle detector adapted as a runaway-loop circuit breaker in `t13-grace-coda` Latent CoT.

---

## 6. T13NGE Transport, Authority, Privacy & Terminology Contracts

1. **COOP/COEP-Safe Proxy Topology:** `vite.config.js` enforces `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Route browser requests through `server/` (`localhost:5713`, same-origin + ES256 JWT Referee auth + `scopes.json` redaction) or `t13-client-native` (`127.0.0.1:13130` loopback bridge with explicit CORP/CORS headers).
2. **`AIService.js` Upgrades:** Add SSE/WebSocket token streaming (`onToken`, `onComplete`, `onError`, `AbortSignal`), strict JSON schema validation (replacing brittle regex `/\{[\s\S]*\}/` extraction), explicit user consent before contacting any local daemon, and zero-key local operation.
3. **Strict Authority & Determinism:** **AI suggests; rules commands or Referee confirmation commit state** (`server/NarrativeWriteFlowHandler.js`). AI outputs never mutate `GameState` directly, never fabricate dice/card/Boon/Value outcomes, and are never serialized as live client objects into `GameState`.
4. **Role Privacy & Terminology:** Every player-facing prompt and memory query obeys `scopes.json` (`0=dev`..`9=private`, stripping `3=ref` secrets, shadow traits, and hidden stakes). Preserve canonical T13 terminology (musical `Mode` vs T13 `Scale`; zero generic `HP`/`XP`).
5. **100% Deterministic Offline Fallback:** Every game and tabletop workflow remains fully playable with zero Layer 1 AI daemon running.

---

## 7. Phased Implementation Roadmap (Waves 23–27)

- **Wave 23 — `Phantasm` Core Ports & `AIService` Streaming/Consent (Closes H04):**
  Port `T13AgenticGematria` (TS + Rust/WASM with greedy-digraph parity fix & JSON packs), wire harmonics into `T13ProceduralComposer`, port `ContextCompaction`, `SkillTreeManager`, and `T13OracleBreaker`, and upgrade `AIService.js` with streaming, `AbortSignal`, JSON schema validation, and consent gate.
- **Wave 24 — `t13-grace-algebra` + `t13-grace-core` + `t13-grace-memory`:**
  Create the optional `Project-Grace` Rust companion workspace outside `crates/t13-*-wasm`: Cl(4,0) rotors, Portolan Odometer v4 SWAR, 64 KiB Fibre Pages, `OmniVector256` tiered search, RocksDB 4-CF persistence, `Krait` Familiarizer (0.95 confidence rulebook Engrams + Ribbon Filters), `Phasm` Ghost Splats/Verisimilitude, and the **Anchor Validation Firewall** test harness.
- **Wave 25 — `t13-grace-kernels` + `t13-grace-coda` (SSM Unwinder First) + `t13-grace-distill`:**
  Implement SoA GPU/SIMD kernels, `Krait` Director pressure gating, `t13-grace-coda`'s SSM/Mamba-3 Unwinder, and `t13-grace-distill` (Gemma 4 Stage 1 warm-start via `PWCA v4` streaming reader + `UTID`, and Stage 2 logit KL distillation). Expose via `t13-client-native:13130` and `server:5713`.
- **Wave 26 — `t13-grace-shadow` + `t13-grace-imagination` + Author 2.0 Graphs:**
  Wire the Blue-Green Shadow Brain (SLERP soft-merge onto rotors & swappable bivector delta packs + Anchor Validation Firewall + Sleep Dreaming), build `t13-grace-imagination` (<5 MB Neural-CA micro-models for 32×32 tiles & low-poly meshes), and integrate `LoomGraphAnalytics` (`LeidenCommunityDetector`) + `NarrativeDagEngine` (`.ng` DAGs) into Author Mode 2.0.
- **Wave 27 — `t13-grace-coda` Advanced Phase & `t13-grace-webgpu` Browser Delivery:**
  Activate Clause Block Diffusion, Expert-Choice Nano-Experts, NACTE highway, Latent CoT + `Nodens` cycle breaker, DENS expansion, and `Trivial-Scout` OPFS Zipped Tile Stacks + `.wgsl` WebGPU delivery for standalone browser builds.

---

## 8. Verification & Acceptance Gates

1. **Gematria Parity Suite:** `T13AgenticGematria.js`, `crates/t13-rules-wasm`, and `class-t13-ne-geometry.php` match across ≥100 fixture strings (covering all digraphs `bh, gh, sh, ch, ph, th, ts, tz`).
2. **Portolan Odometer v4 Suite:** `"1+3"` SWAR decode equals plain decode across all 81 trit vectors; persistent column locks and `SCROLL` transition match spec; packed 10-cycle word matches 10 sequential applies.
3. **5 GiB Sparse Streaming Ingest Test (`t13-grace-distill`):** Streams a synthetic 5 GiB sparse Gemma 4 GGUF/Safetensors file under a 256 MiB private-byte cap, rejects malformed/overflowing headers safely, and resumes cleanly after simulated mid-tensor abort.
4. **Gemma 4 Distillation Convergence Gate:** `t13-grace-coda` Phase 2a (SSM Unwinder) must pass target perplexity, coherent dialogue, and valid T13 JSON-schema output tests before Phase 2b (Block Diffusion / Latent CoT / DENS) activates.
5. **Anchor Firewall Rejection Test:** Simulated shadow updates violating T13 anchor invariants, `scopes.json` privacy, or terminology rules (`HP`/`XP`) are rejected and logged to `cf_failures` without touching live state.
6. **Scope Privacy Leak Test:** Player-scoped prompts and memory queries never leak `3=ref` secrets, shadow traits, or hidden stakes.
7. **Offline Determinism & Performance Governor Non-Regression:** Full T13NGE playability with zero Layer 1 daemon; active background AI requests respect `EnginePerformanceGovernor` 60/30/15 FPS budgets with zero main-thread stalls.
