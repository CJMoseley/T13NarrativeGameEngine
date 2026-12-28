# T13 NGE Sovereign Local AI & Cognitive Architecture Specification (T13-GRACE: Geometric Relational Algebraic Cognitive Engine, v2 Unified)

Status: Active architectural specification (Waves 23–27; complements [T13 NGE Author 2.0 Master Specification](./T13_NGE_AUTHOR_2_0_SPECIFICATION.md), [Platform Architecture Specification](./platform-specification.md), and [Product and Implementation Specifications](./product-specifications.md)).

Last updated: 2026-12-27.

---

## 1. Executive Verdict & Owned-Project Assessment Matrix

### 1.1 System Identity, Strict Exclusions & Why `KRAQEn` Is Removed from Runtime
- **Distinct T13NGE-Native AI System (`T13-Grace`):** This system is **technically a distinct, T13NGE-native sovereign AI system** (informally called *"Grace"* for convenience, working codename **`T13-Grace`**), **not** the standalone `Project-Grace` repository itself. It fuses `Project-Grace`'s Clifford/SSM Rust spine with **Vector Duality (`SPEC_15` + `SPEC_16`)**, a **7-Column-Family RocksDB-class persistent store (`t13-grace-store`)**, a **Stacked 4D Portolan Atlas with 48-byte 6-ring `CascadingReferentPyramid`s**, a **5-Layer Anti-Catastrophic-Forgetting Defense Stack**, offline Gemma 4 distillation (`llama.cpp` + RTX 4060 CUDA exporting `T13GRACE_CKPT_V1`), `Phantasm`'s T13 narrative/Gematria/editor layer, `Project-Krait`'s game-native Director/Familiarizer/Imagination, `DNGE`'s Dual-Mode Latency, `Trivial-Scout`'s OPFS/WebGPU delivery, and salvaged specs from `PWCA v1–v4`, `Phasm`, `Thoth`, and `Nodens`.
- **Third-party runtimes excluded from T13NGE runtime:** `larql`, `BitNet`, `llama.cpp`, `Ollama`, and `mamba` are **not** T13NGE's runtime. Local `llama-server.exe`, `Ollama`, and CUDA PyTorch (`BitNet\venv_gpu`) serve strictly as **offline teacher/training tools** in `ai-grace/training/` and `t13-grace-distill`, and are never linked or loaded by T13NGE at runtime.
- **No C++ hybrid embedding:** None of the C++20 prototypes (`Project-PWCA`, `Project-Phasm`, `Project-Krait`, `Project-Medusa`, `KRAQEn`, `Project Thoth`, `Project APIS`, `Project-Chrysalis`, `Project-STUPIDNAME`) are linked into T13NGE as C++ libraries. All 8 core AI crates in `ai-grace/` are **100% zero-external-dependency pure Rust** by default (with an optional `rocksdb-native` Cargo feature seam).
- **Why `KRAQEn` is NOT in `T13-Grace`'s student runtime:** Embedding `KRAQEn`'s Transformer micro-block execution inside `T13-Grace`'s runtime would conflict with distilling from a Gemma 4 teacher, creating a split-brain hybrid. `T13-Grace` borrows only the architecture-compatible concept of **Per-Game/Per-Setting Swappable `BivectorDeltaPack`s**.

### 1.2 Complete Owned-Project Disposition Matrix

| Owned Project | Role in T13NGE | Key Contribution | Runtime Language |
|---|---|---|---|
| **`Project-Grace`** (`d:\GIthubreps\Project-Grace`) | **Core Sovereign AI Spine (Evolved into `T13-Grace` v2)** | 8-crate pure-Rust workspace (`t13-grace-algebra`, `t13-grace-core`, `t13-grace-store`, `t13-grace-memory`, `t13-grace-shadow`, `t13-grace-kernels`, `t13-grace-coda`, `t13-grace-distill`) distilled offline from Gemma 4 | **Pure Rust** (isolated companion workspace) |
| **`Phantasm`** (`d:\GIthubreps\Phantasm`) | **Immediate T13 Narrative & Editor Layer (Wave 23)** | `T13AgenticGematriaBridge` + harmonics + impressions, 4-tier `ContextCompaction`, `SkillTreeManager`, `T13OracleBreaker`, `NarrativeDagEngine`, Author Studio editor window/graph/code/diagnostics panels | **JS/TS + Rust/WASM** |
| **`Project-Krait`** (`d:\GIthubreps\Project-Krait`) | **Game-Native Multiplier (3 Rust Ports)** | **Director** (pressure-gated 50% sparsity), **Familiarizer** (4-head Engrams, `0.95` authoritative rulebook learning + Ribbon Filter seam), **`t13-grace-imagination`** (<5 MB Neural-CA tile/mesh micro-models) | **Rust** |
| **`DNGE`** (`d:\GIthubreps\DNGE`) | **Scheduling & Memory Control Contract** | Dual-Mode Latency (Reflexive `<16 ms` vs. Cognitive BF16 hydration stalls), canonical near=high Precision Continuum, bounded sigmoid Homeostatic Tax (`μ`), fixed STDP, 32-byte `SliceCrossoverMeta` | **Rust** (`t13-grace-core`) |
| **`Trivial-Scout`** (`d:\GIthubreps\Trivial-Scout`) | **Browser/WebGPU Delivery Layer (Wave 27)** | Pure-64 Header-Split 64-byte tiles, Carto-Index prefetch, **OPFS Zipped Tile Stacks** (4 GB RAM browser streaming), Least-Resonant Eviction, `.wgsl` shaders | **Rust/WASM + WGSL** (`t13-grace-webgpu`) |
| **`Project-PWCA` v1–v4 Specs** (`d:\GIthubreps\Project-PWCA`) | **Spec Salvage Only (NOT C++)** | `SPEC_15` Vector Duality, `SPEC_16` UVT, Stacked 4D Portolans + 48-byte 6-ring `CascadingReferentPyramid`, `PureMetric (0x91)` / `Semantic (0xA1)` splats, `SPEC_05` cubic KAN B-splines, `SPEC_06` Clifford RoPE & entropy-gated attention, `UTID`, Portolan Odometer v4 SWAR, bounded streaming GGUF/Safetensors reader, `T13BNDL1` atomic manifold bundles | **Rust** |
| **`Project-Phasm`** (`d:\GIthubreps\Project-Phasm`) | **Spec Salvage Only (NOT C++)** | **Ghost Splats & Verisimilitude Calibration Matrix (Accumulative Contradiction)**, `SPEC_06 §1.2` independent-verification promotion gate, `Ingest → Snapshot → Plan → Execute → Commit`, `/v1/resource/limits` governor API | **Rust** |
| **`Project Thoth`** (`d:\GIthubreps\Project Thoth`) | **Kernel Math Salvage Only** | Canonical 2-bit packed ternary math (`00=0, 01=+1, 10=-1, 11=reserved`) & Stage 2a $O(1)$ SSM Unwinder | **Rust** |
| **`Nodens`** (`d:\GIthubreps\Nodens\Project Nodens`) | **Cycle Breaker Salvage Only** | Fail-closed normalized standing-wave detector (`SPEC_12 §6.2`, default OFF) for `t13-grace-coda` loop breaking | **Rust** |
| **`KRAQEn`** (`d:\GIthubreps\KRAQEn`) | **Design Inspiration Only** | Inspiration for swappable `BivectorDeltaPack`s; excluded from runtime | **Excluded from runtime** |
| **`Project-Medusa` / `APIS` / `Chrysalis` / `STUPIDNAME`** | **Vault Pattern Salvage Only** | NTFS-safe content-addressed `.awb` cold vault pattern (`t13-grace-store`); C++ codebases excluded | — |

---

## 2. Unified `T13-Grace` v2 Sovereign Rust Architecture (`ai-grace/` Workspace)

T13NGE's 14 existing `crates/t13-*-wasm` crates remain **zero-external-dependency**. All 8 `T13-Grace` crates live in the isolated companion workspace `ai-grace/` (developed on branch `feat/t13-grace-ai`, bridged later via `t13-client-native` `127.0.0.1:13130` or `server/` `localhost:5713`).

### 2.1 Eight-Crate Companion Dependency Hierarchy

```text
                        +------------------------+
                        |   t13-grace-algebra    |  Cl(4,0) exact simple & double rotors,
                        +------------------------+  Portolan Odometer v4 SWAR, 2-bit ternary
                                    |
                                    v
                        +------------------------+
                        |    t13-grace-core      |  64 KiB FibrePage, GelePacket, UTID,
                        +------------------------+  DNGE Dual-Mode, bounded sigmoid tax,
                                 /     \            fixed STDP, SliceCrossoverMeta, scopes.json
                                v       v
            +------------------------+  |
            |    t13-grace-store     |  |   7-CF pure-Rust LSM (WAL+CRC32+Bloom+SSTable)
            +------------------------+  |   + rocksdb-native feature + .awb ColdVault + T13BNDL1
                        |               |
                        v               |
            +------------------------+  |
            |    t13-grace-memory    |  |   Stacked 4D Portolan Atlas, 48B 6-ring Pyramid,
            +------------------------+  |   Polymorphic StructuralSplats (0xA1/0x91/Void),
                   /         \          |   Familiarizer (0.95 rules), Ghost/Verisimilitude
                  v           v         v
    +------------------------+  +------------------------+
    |    t13-grace-shadow    |  |   t13-grace-kernels    |  SoA [16][C] Cl(4,0), Clifford RoPE,
    | Blue-Green Shadow Brain|  | Reversible Rotors,     |  Grade-Norm SiLU, Entropy Attention,
    | Anchor Firewall, SLERP,|  | KAN B-Splines, NACTE,  |  KraitDirector, Nodens, SPEC_16 UVT
    | BivectorDeltaPack, RNG |  | Inverted Nano-Experts  |
    +------------------------+  +------------------------+
                   \                    /
                    v                  v
                        +------------------------+
                        |    t13-grace-coda      |  T13GRACE_CKPT_V1 loader (CRC-32),
                        +------------------------+  Portolan Metric/Void conditioning,
                                    ^               Stage 2a O(1) SSM Unwinder
                                    | (Offline training/verification only)
                        +------------------------+
                        |   t13-grace-distill    |  Streaming GGUF/Safetensors, Ollama &
                        +------------------------+  llama.cpp teacher cache, T13 curriculum,
                                    ^               --verify-checkpoint
                                    | (Offline GPU training)
                        [ ai-grace/training/train_grace_cuda.py ] (PyTorch CUDA RTX 4060)
```

### 2.2 Vector Duality (`SPEC_15`) & Universal Vector Translator (`SPEC_16`)

`T13-Grace` refuses to flatten compute vectors and persistent memory into a single representation:
1. **Compute Representation ("HIVE Vectors" — `t13-grace-kernels`):**
   - **Structure-of-Arrays `CliffordBankSoA` (`[16][C]`):** Coalesced multi-channel `Cl(4,0)` multivector banks for SIMD/GPU throughput.
   - **Clifford RoPE (`SPEC_06 §4.2`):** Exact orthogonal double-plane `(e12, e34)` rotor rotation preserving multivector norm.
   - **Reversible Even-Grade Rotors (Third-Order GELE):** $R = \exp(-B/2)$, $M' = R M \tilde{R}$, exact inverse $\tilde{R} M' R = M$ within $10^{-4}$ for zero-activation-checkpoint recomputation.
   - **Rotational-Equivariant Grade-Norm SiLU Gating:** Scales each grade $g \in \{0..4\}$ uniformly by $\sigma(\|\langle M \rangle_g\|_2 + b_g)$ so $\text{Gate}(R M \tilde{R}) = R\,\text{Gate}(M)\,\tilde{R}$.
   - **Entropy-Gated Clifford Attention (`SPEC_06 §5.2`):** Low entropy routes through even Grades 0 & 2 only; high entropy unlocks all 5 grades (all 16 blades).
   - **KAN Cubic B-Spline Vertical Striping (`SPEC_05 §4–5`, `SPEC_13 §7`):** Clamped Cox-de Boor cubic basis satisfying exact partition of unity ($\sum B_k(x) = 1$) with $\phi(x) = w_b\,\text{SiLU}(x) + w_s \sum c_k B_k(x)$.
   - **Inverted-Choice Nano-Experts (`d_nano = 64`) + `NACTE` Entropy Bypass + `KraitDirector` + Fail-Closed `Nodens`:** Experts choose top-capacity tokens; low-entropy tokens bypass MoE; `system_pressure > 0.8` enforces 50% sparsity + Reflexive mode; `Nodens` (`SPEC_12 §6.2`) is **default OFF** and fails closed on NaN/Inf.
2. **Memory Representation ("Manifold Vectors" — `t13-grace-memory`):**
   - **Stacked 4D Portolan Atlas (`PortolanFrameNode`, 32-byte `PortolanChainAddress`):** Overlapping 4D Portolans share one designated `stacking_axis` (`shared_dim_id`) to synthesize arbitrarily high-dimensional semantic space without densifying unrelated records.
   - **Exact 48-Byte 6-Ring `CascadingReferentPyramid` (`6 × u64`, triangulating 63 stacked Portolans simultaneously):**
     - Ring 0 (nearest 1 Portolan): `1 × 64-bit` (`f64` exact distance)
     - Ring 1 (next 2 Portolans): `2 × 32-bit` (`f32`)
     - Ring 2 (next 4 Portolans): `4 × 16-bit` (IEEE-754 `f16`)
     - Ring 3 (next 8 Portolans): `8 × 8-bit` (log-quantized `u8`)
     - Ring 4 (next 16 Portolans): `16 × 4-bit` (log-quantized `INT4` nibbles)
     - Ring 5 (next 32 Portolans): `32 × 2-bit` (canonical balanced ternary bearing `01=+1, 00=0, 10=-1`)
   - **Unmapped-Coordinate Pyramid Interpolation (`SPEC_15 §3`):** Queries between mapped splats interpolate neighboring pyramids dynamically.
   - **Polymorphic Flat `StructuralSplat` Taxonomy:** `Anchor`, `PendingAnchor` (deterministic terminal lifecycle `Pending → Active → Sealed → Committed|Cancelled|Expired`), `Semantic (0xA1)` (UTID + local 4D polar `(θ1, θ2, θ3, ρ)` + 6-ring pyramid), `PureMetric (0x91)` (full 16-blade `Cl(4,0)` curvature blended in Lie-algebra bivector space -> guaranteed unit `Rotor4D`), `Boundary`, `Void` (strictly negative-opacity contradiction/forbidden repellers), `Velocity`, and `Ghost` (`VerisimilitudeMatrix`).
- **Universal Vector Translator (`SPEC_16` — `t13-grace-kernels::uvt`):** Projects unit-normalized dense Gemma 4 latents ($d=1536/2560$) into `CliffordBankSoA` (`ProjectionProfile`), maps Grade-1 vectors reversibly to/from Portolan 4D hyperspherical coordinates `(θ1, θ2, θ3, ρ)`, and provides **`CanonicalPortolanProjector`** (calibrating each teacher by its pairwise RMS landmark distance $\sigma_m$ across 63 canonical landmarks + top-8 Gaussian RBF barycentric projection so `e2b`, `e4b`, `26b`, and `31b` address the **same** 4D Portolan coordinates and 6-ring pyramids regardless of width, scaling, or orthogonal rotation).
- **Clifford-JEPA Embodied NPC & Option Engine (`t13-grace-coda::jepa`):** `CliffordJepaPredictor::rank_options` and `rank_embodied_actions` prefill shared context + sensor tokens once, snapshot SSM/latent state, evaluate finite candidate actions across **`Navigation`, `CombatAttack`, `SpeechChoice`, `EmotionalShift`, `CardPlay`, and `EnvironmentSolve`** (with optional 2-step lookahead rollout and **zero text decoding**), rank by Minkowski distance + `Void`/probe obstacle repulsion + Gematria harmony, and strictly hide `ScopeLevel::Referee` (`3=ref`) options from players.
- **Hardware-Scaled Sensor Tiers (`SensorComputeTier`):** `Tier0DistanceProbes` (8 radial clearance rays, modest CPU/GPU) → `Tier1Psychosocial` (4D emotional state `[valence, arousal, dominance, trust]`) → `Tier2TacticalGrid` → `Tier3CameraVisionLatent` (powerful local or offloaded GPU), all projecting into the same `Cl(4,0)` + Portolan frame.
- **Zero-Trust Verifiable Networked AI Offloading (`t13-grace-coda::offload`):** Supports **`DedicatedNonPlayerNode`** (trusted headless/spectator compute node) and **`PeerPlayerWorker`** (hard-capped at `ScopeLevel::Player`, never receives `3=ref` secrets), closed legal-option allowlist envelopes bound to `t13_net_snapshot_checksum` and `checkpoint_crc32`, `< 0.2 ms` deterministic **canary spot-checks** catching "dumb-boss" sabotage or tampered energies, and `PeerTrustLedger` auto-quarantine with instant local Tier-0 fallback.

### 2.3 7-Column-Family RocksDB-Class Persistent Storage (`t13-grace-store`)
- **Trait `GraceStorageEngine` & Pure-Rust `LsmStore` (Zero-Dep Default + `rocksdb-native` Feature Seam):**
  - 7 dedicated Column Families: `cf_portolan_maps`, `cf_splats_canonical`, `cf_shadow_pages`, `cf_engrams`, `cf_failures` (**strictly protected from eviction/compaction deletion**), `cf_successes`, `cf_cold_archive`.
  - Durable IEEE CRC-32 Write-Ahead Log (WAL) with crash replay, immutable sorted SSTables with 10-bit Bloom filters, compaction, explicit `block_cache_mib` configuration, and `use_ribbon_filter_when_rocksdb: true` for native RocksDB builds.
- **NTFS-Safe Binary Keys & `.awb` `ColdVault`:** Binary big-endian composite keys (`key_portolan`, `key_splat`, `key_shadow_page`, `key_engram`) with **zero `:` characters** (preventing Windows NTFS Alternate Data Stream corruption), plus content-addressed atomic `awb-<hex>.awb` cold storage.
- **Atomic Manifold Bundles (`T13BNDL1`):** Single-file export/import supporting `PureMetric (0x91)`, `Semantic (0xA1)`, `Anchor`, `Void`, 6-ring cascading pyramids, `SPEC_01 §4.2` provenance, and `validate_bundle_closure` verifying transitive Portolan reference integrity before import.

### 2.4 Five-Layer Anti-Catastrophic-Forgetting Defense Stack
1. **Immutable Core & Authoritative Rules:** Frozen distilled base + immutable `Anchor` Splats + `0.95`-confidence `Familiarizer` Engrams for canonical T13 rules.
2. **Reflexive Isolation & Localized BF16 Hydration:** Reflexive `<16 ms` ticks never mutate weights; plasticity occurs only inside localized Cognitive hydration stalls governed by the fixed STDP rule.
3. **Blue-Green Shadow Brain & Orthogonal Bivector Packs (`t13-grace-shadow`):** Offline/async CPU Shadow Brain steps in Lie-algebra bivector space with Grassmann simplicity regularization ($\|B \wedge B\|^2$), soft-merges via SLERP ($\gamma = 0.01$), and isolates campaign/setting adaptation into swappable `BivectorDeltaPack`s.
4. **Verification Firewalls & Accumulative Contradiction:** `AnchorValidationFirewall` rejects any drift > $\varepsilon$, scope leak, or `HP`/`XP` terminology violation; `SPEC_06 §1.2` blocks unverified working memory from canonical promotion (`verified_independently == true` required); `Phasm` `GhostSplat`s & `VerisimilitudeMatrix` accumulate weak contradictions rather than overwriting canon; `SPEC_01 §4.2` maintains versioned revisions.
5. **Counterfactual Sleep Dreaming & Bounded Homeostatic Erosion:** Idle `Xoshiro256**` sleep dreaming replays `cf_failures` alongside anchor invariants, while `SPEC_06 §9.6` bounded sigmoid homeostatic tax prunes low-salience noise without singularities.

### 2.5 Cross-Spec & Storage Defect Resolution Ledger (14 Resolved Bugs)
1. **Ternary Encoding (`SPEC_02` vs `SPEC_13`):** Unified across all crates to canonical `0b00=0, 0b01=+1, 0b10=-1, 0b11=reserved` (`t13-grace-algebra::ternary`).
2. **`PrecisionTier` Distance Inversion (`SPEC_12 §6.3`):** Standardized near=high (`Bf16Shadow=0`) to far=coarse (`Ternary1_5Bit=4`).
3. **STDP Negative-`dt` Sign Error (`SPEC_04 §4B`):** Fixed to `-a_minus * (-dt.abs() / tau_minus).exp()`.
4. **Homeostatic Tax Singularity (`SPEC_04 §5`):** Replaced singular exponential with `SPEC_06 §9.6` bounded sigmoid.
5. **Stage-2 Concurrent Mutation Race (`SPEC_06`/`SPEC_12`):** Replaced unsynchronized parallel span writers with clean sequential/staged race-free pipeline in `t13-grace-coda`.
6. **`Void` Splat Ambiguity (`V2_SPEC_09`):** `Void` splats strictly denote negative-opacity contradiction/forbidden repellers (never VAE latents).
7. **DUCHESS Un-Embedding Dimension Mismatch (`SPEC_12 §12`):** Enforced exact `[vocab_size, d_ssm]` projection matching in `GraceCheckpoint` and `GraceInferenceEngine`.
8. **RocksDB Cache Bytes-vs-MiB Bug (`Krait`):** Explicit `StorageConfig::block_cache_mib`.
9. **NTFS Alternate Data Stream `:` Bug (`Medusa`):** Zero `:` characters in all store keys and `.awb` filenames.
10. **Closed-DB Dehydration Data Loss (`Phasm`):** Persistent open `GraceStorageEngine` lifecycle.
11. **PWCA Bundle `PureMetric (0x91)` Omission:** Included in `T13BNDL1` with full 16-blade multivector + 6-ring pyramid + closure check.
12. **Single-CF / Missing Ribbon Filter (`C++` repos):** Replaced by 7-CF `t13-grace-store` + `use_ribbon_filter_when_rocksdb: true`.
13. **4D Double-Rotation `exp_map` Pseudoscalar Sign (`Project-Grace`):** Fixed to `0.5 * (cm - cp)` so $R \tilde{R} = 1$ holds for general double rotations.
14. **Gematria Digraph Triple-Counting (`Phantasm`):** Unified on greedy left-to-right digraph tokenization (`bh, gh, sh, ch, ph, th, ts, tz`).

---

## 3. Gemma 4 → `T13-Grace` Progressive Offline Distillation & CUDA Training Pipeline

Gemma 4 (`e2b`, `e4b`, `26b`, `31b` local GGUF blobs) is strictly an **offline teacher**, never a runtime dependency of T13NGE.

### 3.1 Stage 1 — Vocabulary, Subspace & Curriculum Preparation (Offline)
- `t13-grace-distill --discover-ollama <dir>` discovers local Gemma 4 GGUF v3 blobs directly from Ollama manifests without duplicating files.
- `t13-grace-distill --stage1-warmstart` streams bounded GGUF panels (`BufReader`, zero pickle, resumable), maps Gemma 4's 262,144-token vocab into model-independent `UTID`, and seeds layer bivector packs.
- `t13-grace-distill --build-curriculum` builds `t13_curriculum.jsonl` across **3 weighted domains**: `rules` (`0.95` authoritative, `docs/rules/`, `docs/referee/`, `sway_rules.md`), `architecture` (`0.85`, `docs/architecture/`, `docs/guides/`, `docs/t13-summary/`, `docs/wormhole-racers/`), and `codebase` (`0.80`, `crates/*.rs`, `server/*.js`, `mcp/*`, `src/t13ne/*`), tagging `3=ref` scope and quarantining forbidden `HP`/`XP` in player-facing prose without false-positiving on code guards.

### 3.2 Stage 2 — Offline `llama.cpp` / Ollama Teacher Cache + RTX 4060 CUDA Training (`T13GRACE_CKPT_V1`)
- **High-Fidelity Logprob Teacher (`--distill-llamacpp`):** Connects over pure-Rust HTTP/1.1 (`TcpStream`) to local `llama-server.exe` serving the exact local Gemma 4 GGUF blob (`/tokenize`, `/embedding`, `/completion` with `n_probs: 64`) and caches resumable JSONL records (`llamacpp_cache_<tag>.jsonl`). Local Ollama (`/api/embed`, `/api/generate`) remains supported via `--distill-stage2a`.
- **CUDA Student Trainer (`ai-grace/training/train_grace_cuda.py`):** Runs differentiable `Cl(4,0)` multi-channel rotor + Clifford RoPE + grade-norm SiLU + Stage 2a $O(1)$ SSM Unwinder training on RTX 4060 CUDA across **all available local Gemma 4 teachers** (`e2b`, `e4b`, `26b`, `31b`, weighted by tier with collision-free `UTID` mapping, optional `--ternary-ste` 1.58-bit AbsMean STE, and Grassmann simplicity loss $\|B \wedge B\|^2$), exporting either FP32 **`T13GCKP1`** or **canonical 2-bit packed ternary `T13GCKP2`** (~15× smaller) inside a **GitHub-safe paged directory (`T13GRACE_PAGED_V1`)**.
- **GitHub-Safe Paged Storage (Zero Git LFS, Zero HuggingFace):** Both trained checkpoints (`manifest.t13ckpt.json` + `pages/page_XXXX.t13pg`) and canonical Portolan/Splat manifold bundles (`manifest.t13bndl.json` + `pages/page_XXXX.t13pg`) are automatically paged at `<= 24 MiB` per file (hard ceiling `32 MiB`, strictly below GitHub's 50 MiB warning and 100 MiB push block) with per-page and whole-payload IEEE CRC-32 verification.
- **Pure-Rust Verification & GitHub Preflight Gates:**
  - `--verify-checkpoint <file_or_paged_dir>`: `t13-grace-coda::GraceCheckpoint::load_any` transparently loads `T13GCKP1`, `T13GCKP2`, and paged directories, validating magic, version, finite weights, and CRC-32 before running pure-Rust inference.
  - `--audit-github <root_dir>`: enforces `<= 32 MiB/file`, `<= 800 MiB total`, zero NTFS `:` characters, and deep CRC-32 validation of every paged manifest before `git push`.
- **Orchestrator Script (`ai-grace/scripts/run_gemma4_distill.ps1`):** Supports `-Mode discover|update|prepare|distill|full`, `-AllModels`, `-UpdateModels` (runs scoped `ollama pull` against all unique local Gemma 4 tags before training), `-Teacher llamacpp|ollama` (auto-selecting Ollama's CUDA-accelerated `llama-server.exe`), `-TrainCuda`, `-TernarySte`, and `-PackTernary`, always cleaning up temporary server processes in `finally`.
- **Mandatory Convergence Order:** Phase 2a (SSM Unwinder + reversible rotors) must converge on KL & T13 JSON/rule gates before Phase 2b (Clause Block Diffusion, full Nano-Expert routing, Latent CoT + `Nodens`) activates.

### 3.3 Stage 3 — Sovereign Runtime & Online Self-Learning (Zero Gemma 4 at Runtime)
- Once a `T13GRACE_CKPT_V1` checkpoint passes coherence and anchor gates, Gemma 4, `llama.cpp`, and Python are completely unloaded.
- At runtime inside T13NGE, `t13-grace-coda` loads the verified `.t13bin` checkpoint alongside `PortolanSplatAtlas` (`t13-grace-store` 7-CF persistence), while `t13-grace-shadow` runs asynchronously on CPU behind the **Anchor Validation Firewall** + SLERP soft-merge (`γ = 0.01`) + idle Counterfactual Sleep Dreaming.

---

## 4. `Phantasm` → T13NGE Direct Porting Specification

| `Phantasm` Source Path | T13NGE Target Path | Role & Key Modifications |
|---|---|---|
| `src/harness/agenticGematria.ts` | `src/t13ne/modules/ai/T13AgenticGematriaBridge.js` | Port 4+1 identity layers (`Full`, `Facade`, `Soul`, `Nascent`, `Ghost`), traits, harmonics, pairwise impressions. **Greedy digraph parity fix applied.** |
| `src/wasm/gematria_t13.{ts,c}` | `crates/t13-rules-wasm/` (Rust port) | Native Rust/WASM `crunchGematria` + greedy digraph tokenization for runtime parity. |
| `src/harness/contextCompaction.ts` & `contextSelector.ts` | `src/t13ne/modules/ai/ContextCompaction.js` | 4-tier memory (immutable rules, sliding window, T13 `StateMask`, episodic cosine recall). |
| `src/harness/skillTreeManager.ts` | `src/t13ne/modules/ai/SkillTreeManager.js` | Zero-dep Markdown+YAML hierarchical inheritance compiler under strict token budgets. |
| `src/harness/oracleEngine.ts` + stalemate check | `src/t13ne/modules/ai/T13OracleBreaker.js` | Stalemate detector + canonical T13 I-Ching, Quest Spread, and Twist decks. |
| `src/graph/nodeGraphEngine.ts` | `src/t13ne/modules/ai/NarrativeDagEngine.js` | Executable `.ng` DAG layer for Author Mode 2.0 visual scene/event scripting. |
| `editor/` IDE panels | `src/t13ne/studio/editor/{WorkspaceWindowManager,StateMachineGraphPanel,NarrativeNodeGraphPanel,CodeJsonEditorPanel,T13GematriaInspectorPanel,AiBudgetAndDiagnosticsPanel}.js` | Real dockable Author Studio panels rebuilt cleanly over `T13AgenticGematriaBridge` (discarding Phantasm's dummy char-code stub). |

---

## 5. Integrated Subsystems from `Krait`, `DNGE`, `PWCA v1–v4`, `Phasm`, `Trivial-Scout`, `Thoth`, `Nodens`

1. **`Project-Krait`:** `KraitDirector` (`t13-grace-kernels`, 50% sparsity cap when `system_pressure > 0.8`), `FamiliarizerIndex` (`t13-grace-memory`, 4-head Engrams, `0.95` authoritative T13 rules + Ribbon Filter seam), and `t13-grace-imagination` (<5 MB LRU Neural-CA 32×32 tiles & low-poly 3D descriptors, Wave 26).
2. **`DNGE` (`t13-grace-core`):** Dual-Mode Latency (*Reflexive* `<16 ms` vs. *Cognitive* BF16 hydration stalls), canonical near=high `PrecisionTier`, bounded sigmoid `HomeostaticGovernor`, fixed `stdp_delta`, and 32-byte `SliceCrossoverMeta`.
3. **`Project-PWCA` v1–v4 (Pure Rust):** `SPEC_15` Vector Duality, `SPEC_16` UVT, Stacked 4D Portolans + 48-byte 6-ring `CascadingReferentPyramid`, `PureMetric (0x91)` / `Semantic (0xA1)` splats, `UTID`, Portolan Odometer v4 SWAR, bounded streaming GGUF/Safetensors reader, and `T13BNDL1` atomic bundles.
4. **`Project-Phasm` (Pure Rust):** `GhostSplat`s & `VerisimilitudeMatrix` (*Accumulative Contradiction*), `SPEC_06 §1.2` independent-verification promotion gate, `Ingest → Snapshot → Plan → Execute → Commit`, `/v1/resource/limits` governor API.
5. **`Trivial-Scout` (`t13-grace-webgpu`, Wave 27):** Pure-64 Header-Split 64-byte tiles, Carto-Index prefetch, OPFS Zipped Tile Stacks, Least-Resonant Eviction, `.wgsl` compute shaders.
6. **`Project Thoth` (`t13-grace-algebra` / `t13-grace-coda`):** Canonical 2-bit packed ternary arithmetic (`00=0, 01=+1, 10=-1, 11=reserved`) and Stage 2a $O(1)$ SSM Unwinder.
7. **`Nodens` (`t13-grace-kernels` / `t13-grace-coda`):** Fail-closed normalized standing-wave cycle detector (`SPEC_12 §6.2`, default OFF).

---

## 6. T13NGE Transport, Authority, Privacy & Terminology Contracts

1. **COOP/COEP-Safe Proxy Topology:** `vite.config.js` enforces `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Route browser requests through `server/` (`localhost:5713`, same-origin + ES256 JWT Referee auth + `scopes.json` redaction) or `t13-client-native` (`127.0.0.1:13130` loopback bridge with explicit CORP/CORS headers).
2. **`AIService.js` Upgrades:** SSE/WebSocket token streaming (`generateTextStream`, `AbortSignal`), strict JSON validation (`generateJson`), explicit user consent gate, `<think>` stripping, and zero-key local operation.
3. **Strict Authority & Determinism:** **AI suggests; rules commands or Referee confirmation commit state** (`server/NarrativeWriteFlowHandler.js`). AI outputs never mutate `GameState` directly, never fabricate dice/card/Boon/Value outcomes, and are never serialized as live client objects into `GameState`.
4. **Role Privacy & Terminology:** Every player-facing prompt and Portolan/splat query obeys `scopes.json` (`0=dev`..`9=private`, stripping `3=ref` secrets, shadow traits, and hidden stakes). Preserve canonical T13 terminology (musical `Mode` vs T13 `Scale`; zero generic `HP`/`XP`).
5. **100% Deterministic Offline Fallback:** Every game and tabletop workflow remains fully playable with zero Layer 1 AI daemon running.

---

## 7. Phased Implementation Roadmap (Waves 23–27)

- **Wave 23 (Implemented on `feat/rust-wasm-hybrid`) — `Phantasm` Core Ports, Editor Panels & `AIService` Streaming/Consent:**
  `T13AgenticGematriaBridge` (greedy digraph fix), `ContextCompaction`, `SkillTreeManager`, `T13OracleBreaker`, `NarrativeDagEngine`, upgraded `AIService.js`, and 6 Author Studio editor panels.
- **Wave 24–25 (Implemented on `feat/t13-grace-ai`) — Full 8-Crate `T13-Grace` v2 Workspace + Offline CUDA Pipeline:**
  `t13-grace-algebra`, `t13-grace-core`, `t13-grace-store` (7-CF LSM + `.awb` vault + `T13BNDL1`), `t13-grace-memory` (Stacked 4D Portolan Atlas + 48-byte 6-ring `CascadingReferentPyramid` + polymorphic splats + Familiarizer + Verisimilitude), `t13-grace-shadow`, `t13-grace-kernels` (Clifford SoA + KAN + NACTE + Director + Nodens + UVT), `t13-grace-coda` (`T13GRACE_CKPT_V1` + SSM Unwinder), `t13-grace-distill` (Ollama + `llama.cpp` teacher cache + `--verify-checkpoint`), and `train_grace_cuda.py`.
- **Wave 26 — Live Bridge, `t13-grace-imagination` & Full Gemma 4 Distillation Run:**
  Execute full-scale offline Gemma 4 (`e2b`/`e4b`) distillation via `llama.cpp` + RTX 4060 CUDA, connect verified `.t13bin` checkpoints behind `t13-client-native:13130` and `server:5713`, build `t13-grace-imagination`, and wire Author Studio 2.0 live graph panels.
- **Wave 27 — `t13-grace-coda` Phase 2b & `t13-grace-webgpu` Browser Delivery:**
  Activate Clause Block Diffusion, full Nano-Expert routing, Latent CoT + `Nodens` breaker, DENS expansion, and `Trivial-Scout` OPFS Zipped Tile Stacks + `.wgsl` WebGPU delivery for standalone browser builds.

---

## 8. Verification & Acceptance Gates

1. **Gematria Parity & Wave 23 Suite:** `npm run test:node` passes 100% including greedy-digraph parity (`bh, gh, sh, ch, ph, th, ts, tz`) and all 6 Author Studio editor panels.
2. **8-Crate `T13-Grace` v2 Rust Workspace Suite:** `cargo test --workspace` passes 100% with 0 warnings across `Cl(4,0)` simple/double rotors, canonical 2-bit ternary packing, Portolan Odometer v4 SWAR, 7-CF WAL crash recovery & `cf_failures` protection, `.awb` NTFS-safe vault, `T13BNDL1` closure validation, 48-byte 6-ring `CascadingReferentPyramid`, `SPEC_06 §1.2` promotion gate, reversible SoA rotors (`L2 < 1e-4`), rotational-equivariant grade-norm SiLU, KAN partition of unity, fail-closed `Nodens`, `T13GRACE_CKPT_V1` CRC-32 tamper rejection, and `llama.cpp` logprob parsing.
3. **End-to-End CUDA → Pure-Rust `T13GRACE_CKPT_V1` Round-Trip:** `train_grace_cuda.py --smoke-test` converges KL loss on RTX 4060 CUDA and exports a `.t13bin` checkpoint verified directly by `t13-grace-distill --verify-checkpoint`.
4. **Anchor Firewall & Scope Privacy Gates:** Simulated shadow updates violating anchor invariants, `scopes.json` (`3=ref`), or terminology (`HP`/`XP`) are rejected and logged to `cf_failures` without touching live state.
5. **Offline Determinism & Performance Governor Non-Regression:** Full T13NGE playability with zero Layer 1 daemon; active background AI requests respect `EnginePerformanceGovernor` 60/30/15 FPS budgets with zero main-thread stalls.


---

## Cross-Portolan Attention SSM (`T13GCKP4`) & Staged Curriculum Update

### 1. Architecture Upgrade: Per-Layer Cross-Portolan Attention SSM (`T13GCKP4`)
To eliminate the single-state bottleneck where one global SSM vector at the output of Layer 6 had to store English grammar, Rust code, T13 rules, and spatial NPC memory simultaneously, **`T13GCKP4`** equips **every layer** (`L=6`) with a **Cross-Portolan Attention SSM**:
1. **RMSNorm → Reversible `Cl(4,0)` Double-Rotors + Grade-Norm SiLU Gate:** Transforms the token representation into geometric multivector bank `x_cl`.
2. **Sparse Portolan Router:** Computes $\alpha(t) = \text{softmax}(W_{\text{route}}\,x_{\text{cl}})$ over $P = 16$ dedicated Portolan state-machine slots (`slot_dim = 128`).
3. **Per-Portolan Selective SSM Update:** Each slot updates independently with input-selective decay $a_p(u_t) = \sigma(\text{logit}(a_p) + \Delta_p \odot u_t)$, preserving dormant slots against cross-domain interference:
   $$h_p(t) = a_p(u_t) \odot h_p(t-1) + \alpha_p(t)\,u_t$$
4. **$O(P) = O(1)$ Cross-Portolan Attention:** Because $P$ is fixed, each layer cross-attends across all $P$ Portolan state machines in constant time and memory per token:
   $$y_{\text{cp}} = W_o \sum_{p=1}^{P} \text{softmax}\!\left(\frac{\langle q_t, h_p(t) \rangle}{\sqrt{d_{\text{slot}}}}\right) h_p(t)$$
5. **Residual Cross-Channel Mixing & Weight-Tied LittleBit-2 Vocab:** Combines $x \leftarrow x + y_{\text{cp}} + U\,\text{SiLU}(V\,x_{\text{cl}})/\sqrt{r_{\text{mix}}}$ (`mix_rank = 64`), final RMSNorm, and a **weight-tied** `embed_proj` / `lm_head` (`16,384 × 512`) compressed with **LittleBit-2 Joint-ITQ** (`rank = 32`).

### 2. Local-Only Staged Curriculum & Specialist Teacher Separation
Rather than forcing T13 jargon through Gemma 4 alone, **`T13-GRACE`** now trains on a **10.57M-token staged curriculum** stored strictly inside gitignored `ai-grace/distill_out/local_corpus/` (zero raw manuscripts or third-party books ever enter Git):
- **Stage 0 — Elementary English Prose (`5,806,512` tokens):** 72 public-domain Project Gutenberg books streamed locally from `D:\GoogleDrive\LightBrain\data\txt-files.tar.zip`.
- **Stage 1 — User Novels & Lore (`797,038` tokens):** Deduplicated locally (`5,189` repeated paragraphs skipped) from *An0ma1y*, *Paradox War*, *Ironmaster*, `Book Of Shadows`, and exported Google Docs.
- **Stage 2 — T13NGE Rules, Architecture & Code (`3,966,059` tokens):** 791 source and spec files across `T13NGE` (`docs/`, `crates/`, `src/t13ne/`), `Project-Grace`, `Project-PWCA`, `DNGE`, and `Phantasm`.
- **Tokenizer:** Corpus-native **`16,384`-vocab byte-level BPE** (`bpe_tokenizer.json`), eliminating `<UNK>`/`<pad>` drops on character names and Rust identifiers.
- **Specialist Local Teacher Roles:** `bge-m3` (Portolan Atlas embedding seeder), `BitNet-b1.58-2B-4T` (ternary-native English calibration), `nemotron-3-nano:4b` / `lfm2.5-thinking` (native SSM/dynamical-system teachers), `qwen2.5-coder` (code foundation), and `gemma4` (general English/dialogue/reasoning only).

### 3. Two-Stage Quantization-Aware Schedule
- **Steps 1–70% (BF16 Warm-Up):** Clean `bfloat16` optimization across Stage 0 (`S0-Gutenberg-BF16`, steps 1–40%) and Stage 1 (`S1-Novels+Replay-BF16`, steps 40–70%) so Cross-Portolan Attention SSM stabilizes grammar and structure without quantization noise.
- **Steps 70–100% (Ternary STE QAT + Replay):** Stage 2 (`S2-T13Code+STE`, 50% T13/Code + 30% Novels + 20% Gutenberg replay) with AbsMean ternary STE enabled, followed by **LittleBit-2 Joint-ITQ** (`rank = 32`) export to GitHub-safe paged `T13GCKP4`.


---

## `T13GCKP5` → `T13GCKP6`: 3-Axis Unbounded Hierarchical Portolan Meta-Attention & Upthink/Downthink

### 1. Three Orthogonal Meta-Attention Axes ($O(1)$ Constant Per-Token Cost)
1. **Horizontal Axis — Unbounded Active Working Set + Tree-Biased Meta-Attention:**
   - The Atlas itself is **not** capped at `63` Portolans (`63` is only the local 6-ring `CascadingReferentPyramid` triangulation horizon per splat: `1+2+4+8+16+32 = 63`).
   - The `K = 16–32` in-RAM SSM state slots (`~52 KiB`) act as a **resonance-evicted L1 working set** hydrated on demand from $N \to \infty$ Portolans persisted in `LsmStore`.
   - **Coordinate-Keyed Routing** replaces any fixed `[P, d]` router table: $\alpha_p(t) = \text{softmax}_p(\langle W_q x_{\text{cl}}, \text{Key}(\text{Portolan}_p)\rangle / \sqrt{d_k})$, so new Portolans require zero weight resizing or retraining.
   - **Tree-Biased Hierarchical Meta-Attention** adds a zero-parameter structural bias $B_{\text{tree}}(p, q)$ derived from shared `PortolanChainAddress` prefix depth and 6-ring proximity directly into the $K \times K$ Meta-Attention logits.
2. **Vertical Axis — `L×L` Cross-Layer Meta-Meta-Attention:**
   - A lightweight **`6×6` attention** over each layer's Global Meta-SSM coordinator $[g_1(t), \dots, g_6(t)]$ dynamically fuses local syntax (Layers 1–2) with clause grammar (Layers 3–4) and narrative/rules intent (Layers 5–6) at negligible cost (`36` dot products/token).
3. **Temporal Axis — Surprise-Gated Multi-Timescale Memory:**
   - Splits temporal coordination into **Fast Working** ($\tau \approx 4\text{–}16$ tok), **Medium Episodic** ($\tau \approx 64\text{–}512$ tok), and a **Slow Surprise Keyframe Ring** ($K = 8\text{–}16$ `GelePacket` slots written only when surprise $-\log p(x_t) > \theta$, promoting persistent keyframes into `PortolanSplatAtlas` / `LsmStore`).

### 2. Hyperdimensional Upthink & Downthink (`KraitDirector` + `GelePacket`)
- **Downthink (Reflexive Fast Path, `< 1 ms`):** Under low entropy or `system_pressure > 0.8`, early-exit after Layer 2 using only the top-2 Portolan slots and Grades 0 & 2 (~3× faster for routine prose or tight 60 FPS frames).
- **Upthink (Hyperdimensional Latent Pondering):** Under high entropy (hard T13 Ordeals, lore contradictions, complex code queries), loop Layers 3–6 for $K = 2\text{–}4$ **silent latent ticks** without emitting a token, routing a `GelePacket` across stacked Portolan strata (`SliceCrossoverMeta`) and reading the Vertical `6×6` Meta-Meta-Attention state before emission.

### 3. Pure-Rust Multi-Threaded CPU Inference Benchmarks (`0%` GPU, Zero External Crates)
Parallelized `lm_head` projection via `std::thread::scope` with 4-way unrolled dot products (`t13-grace-distill --benchmark`):

| Checkpoint | Format | Disk | Load + CRC32 + Unpack | Unpacked FP32 RAM | Per-Session State | 1-Thread CPU TPS | Multi-Thread CPU TPS | Latency / Token |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `stage2a` | `T13GCKP2` (`V=12288, P=0`) | `3.11 MiB` | `83.7 ms` | `48.01 MiB` | `4.0 KiB` | `140.85 tok/s` | **`771.84 tok/s`** | **`1.30 ms`** |
| `stage3` | `T13GCKP3` (`V=16384, P=0`) | `4.64 MiB` | `400.6 ms` | `65.53 MiB` | `4.0 KiB` | `101.65 tok/s` | **`538.56 tok/s`** | **`1.86 ms`** |
| `stage4` | `T13GCKP4` (`V=16384, P=16`) | `2.80 MiB` | `227.0 ms` | `38.32 MiB` | `52.0 KiB` | `85.57 tok/s` | **`277.47 tok/s`** | **`3.60 ms`** |
| `stage6` | `T13GCKP6` (`V=16384, P=16`, Blended BF16+INT8) | `11.74 MiB` | `243.4 ms` | `39.19 MiB` | `106.0 KiB` | — | **`177.84 tok/s`** | **`5.62 ms`** |

*Note: `T13GCKP6` (`models/t13-grace-gemma4-all-stage6`) is the active checkpoint with zero export shock. Superseded `stage2a`–`stage5` checkpoints have been pruned.*


---

## `T13GCKP6` Blended Precision, Multi-Scale Splat Attention, Recovered PHASM Dynamics & Pareto Optimizations

### 1. Blended Precision Profile (`FP32 + BF16 + Per-Row INT8` ≈ `11.8 MiB`, 1 GitHub Page)
Because a single GitHub-safe page holds `24 MiB` (ceiling `32 MiB`), aggressive ternary packing on sensitive attention/router matrices is unnecessary during base training and caused export-time quantization shock on `T13GCKP5`. **`T13GCKP6`** aligns storage precision to sensitivity:

| Weight Group | Params | Precision | Size | Rationale |
| :--- | :---: | :---: | :---: | :--- |
| Clifford rotors, `Conv1D(k=4)`, RMSNorm, SSM `a/Δ`, Vertical query, Portolan keys, tree bias, JEPA head | `0.11 M` | **FP32** | `~0.45 MiB` | Extreme geometric/dynamical sensitivity |
| Coordinate-keyed router queries, `cp_in/q/o`, `meta_proj`, `layer_mix_u/v`, `vert_o` | `1.77 M` | **BF16** | `~3.4 MiB` | Exact bit-for-bit match to RTX 4060 `torch.bfloat16` training; preserves FP32 exponent range (`±3.4e38`) and unpacks via single shift `f32::from_bits((u16 as u32) << 16)` |
| Weight-tied vocab (`embed_proj` = `lm_head`) | `8.39 M` | **Per-Row INT8** | `~8.0 MiB` | `< 0.05%` perplexity delta vs. FP32; no STE required |

*Note:* Aggressive ternary / LittleBit-2 / INT4 / FP8 remain optional post-training export profiles (`--mobile-pack`) for ultra-constrained WASM/mobile targets.

### 2. Coarse-to-Fine Splat-Specific Attention & Multi-Scale Decomposition
- **Coarse-to-Fine Resonance Attention ($O(1)$):** Active Portolans (coarse Coordinate-Keyed Routing) surface only their **top $k = 8$ highest-resonance `0xA1` Semantic Splats** via 48-byte `CascadingReferentPyramid` distances for cross-attention inside Layers 4–5 — letting Grace read lore facts, rules, and code signatures live without memorizing everything in weights.
- **Multi-Scale Splat Hierarchy:** Uses the 7-level `PortolanChainAddress` (`Stratum.Doc.Para.Sentence.Phrase.Word`) to decompose text hierarchically inside `LsmStore`: Upthink zoom-in walks down from Paragraph splats to Sentence/Phrase/Word child splats for internal re-examination and recombinatory composition.

### 3. Recovered Original `Project-Phasm` Splat Mechanics (`t13-grace-memory` Roadmap)
1. **Anisotropic `HyperSplat` Variance + Split/Merge + Relational Streaks:** Per-axis variance $\sigma$ crushes along axes where independent sources agree and stretches where they conflict; overlapping reliable splats **merge**, while reliable outliers (`> 4σ, R > 0.8`) **bifurcate** into nuance variants linked by a Relational Streak.
2. **View-Dependent Dichroic / Spherical-Harmonic Encoding:** Same concept reads *sharp/literal* from a Formal/Rules angle and *fuzzy/metaphorical* from a Narrative/Allegorical angle.
3. **Emergent `GhostSplat` Triangulation & Lexical Crystallization (Safe Neologisms):** When thought rays intersect an empty manifold gap, a transient Ghost Splat spawns (`lexicon_ptr = 0`, `UnverifiedHypothesis`) — unvisited ghosts **evaporate**, while reinforced/named neologisms stay session-scoped and **crystallize** into canonical splats only after independent verification (`SPEC_06 §1.2`, preventing model collapse).
4. **WLM `OmniVector256` + `XOR + Popcount` Routing:** 32-byte SIMD-aligned vectors with 2-bit Word-Length Marker headers enabling 3-instruction integer Hamming distances (`popcount((S ^ V) & Mask_b)`) for coarse routing.
5. **Live `Velocity` & `Boundary` Splat Execution:** `Velocity` applies Gaussian-falloff momentum with exponential decay; `Boundary` applies 4×4 `translation_matrix` projection across incompatible domains (*Tabletop Rules* ↔ *Wormhole Racers* ↔ *Alchemy Lore*).
6. **Authority Atlas, `FirstOccurrenceLedger` & Recursive Source Self-Vetting:** Tracks exact first-occurrence citations (`file:line` / `doc:chunk` / `session:turn`) and recursively updates each source's authority offset from where its claims land in the manifold.

### 4. Zero-Tradeoff Pareto Optimization Roadmap
- **Runtime (Applied in `unwinder.rs`):** Precomputed static `Cl(4,0)` `Rotor4D::exp_map` cache, precomputed `logit(cp_ssm_a)` / `sigmoid(meta_ssm_a)`, and zero-shift `conv_buf` ring cursor (`59/59` tests passing).
- **Runtime (Next):** Reusable zero-alloc `WorkspaceScratch` buffer (eliminates ~90 `vec![]` allocs/token), persistent worker pool (replaces per-token OS thread spawn/join), direct BF16/INT8 matmuls (2–4× less RAM & bandwidth), and shared-prefix batched JEPA.
- **Training (Next):** `<|endoftext|>` SSM state boundary resets, `AdamW(fused=True)`, surprise-weighted loss, Multi-Token Prediction (MTP, 2–3× speculative self-drafting), and `bge-m3` Portolan Atlas embedding seeding.


### 5. Recovered `Project-PWCA` Architectural Mechanisms (Next Build Pass)
1. **Multi-Portolan Observer Quantization (`SPEC_13 §5`):** Dynamically assigns precision **per observer distance** $d_M$: **BF16/FP32** for focused near Portolans ($d_M < 2$) and **multiplication-free 2-bit Ternary** for distant background waves ($d_M \ge 10$).
2. **Gravitational Centre Active Geometric Inference (`GCAGI`, `SPEC_13 §3`):** Computes the weighted centroid $\mathbf{G}(t)$ of active Portolans and descends `PortolanChainAddress` using `Cl(4,0)` rotor cones ($\mathbf{d}' = R\mathbf{d}\tilde{R}$) to prune candidates before Coarse-to-Fine Splat Attention.
3. **Versioned Rebuildable SSM Engram Cache (`SPEC_13 §9`):** Maps `(hash(tokens[t-W..t]), ckpt_crc32, atlas_rev)` → cached Portolan SSM state to bypass re-prefilling repeated T13 rule headers and system prompts (auto-invalidated on checkpoint/atlas change; never replaces canonical splats).
4. **GORGON Delta Routing Cache (`SPEC_13 §8`):** On consecutive tokens within the same modality/chain address, reuses the previous routing geometry and updates via the embedding delta $\Delta\mathbf{s} = \mathbf{e}(t) - \mathbf{e}(t-1)$.
5. **Tutor Linear-Probe Entrainment (`V2_SPEC_08`):** Extracts internal hidden-layer linear probes from local tutors (`BitNet`, `nemotron`/Mamba, `llama.cpp`, `bge-m3`) to steer Portolan coordinates and `PureMetric (0x91)` bivectors directly via geometric tension.
6. **GELE Sharding, Dimensional Bloom & 8D Spinor Evolution (`V2_SPEC_06`, `GELE_Spec`):** Shards deadlocked `GelePacket`s into temporary arena-reclaimed 4D pockets during Upthinking, with a clean evolution path to **8D Biquaternion Spinors** encoding primary attention and meta-modulation together.
7. **Vector Duality & Shadow Vector Splats (`SPEC_15 §1–3`):** Enforces strict separation between permanent **Manifold Vectors** and ephemeral **HIVE State Vectors**, adding transient **Shadow Splats** so Grace can evaluate resonance of a coined term/fact *before* lithifying it into the Atlas.
8. **4D PCode Pheromone Control Directives (`SPEC_15 §4–5`):** Compact 4D internal intent signals directly driving runtime control (`PCODE_FAST_PROCESS` → Downthink, `PCODE_SURPRISED` → Surprise Keyframe + hydration stall, `PCODE_WEAVE_GELE` → crystallize, `PCODE_IGNORE_GELE` → prune, `PCODE_HIBERNATE`/`WAKE` → idle NPC sleep).

---

## T13 24-Facet JEPA, Clifford Thread/Knot Grade Mapping & Reverse-Engineered Character/Plot Active Learning

1. **24 Stratum-0 `PureMetric (0x91)` Facet Portolan Anchors:** Seeded directly from `wordpress_legacy/includes/class-t13-ne-facets.php` (`Annex_Root_Text`, `Annex_Channel_Text`, `FacetAdjectives` Boon `0→37`, `Tangle`, `Umbral`, `Nimbed`, `Hitch`, `Gnarl`, `Emotion_Positive/Negative`) and `class-t13-ne-wordchains.php`. Stores **24 individual Facet centroids** and dynamically derives the **12 bipolar Yang ↔ Yin axes** from the active setting's pairing table so custom Anti-Facet swaps re-orient conflict geometry with zero retraining.
2. **Context-Conditioned Word-to-Proficiency Facet JEPA:** Distilled offline from local `bge-m3` onto Grace's 16k BPE + Portolan latent space (`< 500 KiB` BF16, `< 0.1 ms` offline Rust/WASM). Predicts `(e_word, e_context) -> R^24` so any atomic word shifts cleanly with scene context (e.g., `"Webs"` alone vs. control/trap context).
3. **Clifford `Cl(4,0)` Grade Mapping & Atomicity Audit:**
   - **Grade 1 (Vectors `u`):** Broad, atomic **Proficiency Threads** (`"Repair"`, `"Swords"`, `"Locks"`, `"Tools"`, `"Silent"`).
   - **Grade 2 (Bivectors `u ∧ v`):** **2-Thread Skills** (antisymmetry naturally distinguishes **Root → Channel** ordering, e.g., `Lock-picking (C–K)` vs. `Locksmithing (K–C)`).
   - **Grade 3+ (Multivectors):** **Talents, Powers, Hitches**, and recursive Knots. Flags over-specific phrases (e.g., `"Repairing Swords"`) or Skill-of-Skills compounds (e.g., `"Clockwork Locksmithing"`) as advisory suggestions.
4. **Two-Level Public-Domain Active-Learning Exam:**
   - **Level 1 — Single Character Reverse-Engineering:** Infer `Age` + `Hitches` (`Quirk`/`Flaw`/`Woe`) → derive **`Scale`** → anchor baseline at **`13 + Scale`** (`Facet + AntiFacet = 26 + 2·Scale`), shrinking deviations with the canonical `Hamlet (14) → World (21)` Boon ruler, computing exact **Name Geometry** (Gematria/Nascent/Facade/Soul) cross-checks, **I-Ching Hexagrams**, and Rival/Plot/Card-Archetype shortcuts.
   - **Level 2 — Story Plot & Conflict Reconstruction:** Infer **Plot Rank** (`Story`/`Arc`/`Volume`), **4+ Facet Central Conflict** (`Dominant >= Pressed+1`, `Pressed`, `Above >= Pressed+2`, `Below <= Pressed-1`, `Internal`, `Shadows`), Hooked Character Boons, and **21 Embodiment types** across characters, Locations, and Descendants. Author corrections save as high-weight calibration records fed into Sleep/Dream consolidation.
