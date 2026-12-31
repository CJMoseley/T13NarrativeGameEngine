# Grace v0.9 Architecture Specification

> **Status:** Active clean-slate specification (supersedes Grace v0.8)
> **Versioning:** Hex-minor pre-RC track (`0.9` → `0.a` → … → `1.0-rc`)
> **Excluded:** Continuous-Loop Asynchronous Wave-Driven Fibre execution runtime (deferred / excluded per user direction)
> **Identity:** Always refer to Grace gender-neutrally (`Grace` / `they` / `their`).

---

## 1. Tri-Stream Modality-Agnostic MOSS Front-End (Zero Vocab Hardcap)

Grace v0.9 perceives raw binary structure, spectral periodicity, and growable semantic tokens simultaneously inside shared 4D Portolan Splats (`OmniVector256` + `Cl(4,0)`) and strict 4D GELE packets:

1. **Stream A — Raw Byte Stream (`0..255` + framing tokens `256..263`)**:
   - Control/modality framing IDs: `SOF (256)`, `EOF (257)`, `PKT_BOUND (258)`, `MODALITY_TEXT (259)`, `MODALITY_BINARY (260)`, `MODALITY_AUDIO (261)`, `MODALITY_VIDEO (262)`, `MODALITY_GELE (263)`.
   - Parallel next-byte prediction head allows Grace to inspect arbitrary client-to-client packets, `.gele` streams, audio frames, and video payloads directly.
2. **Stream B — 28-Dim MOSS Deep Signal & Structural Feature Extractor (`rfft` + wavelets + cepstrum + compressibility)**:
   - Zero-dependency extraction producing 16 FFT log-magnitude bins, 4-level multi-scale Discrete Haar Wavelet detail energies, Real Cepstrum peak & quefrency lag, LZ77 compressibility ratio, Shannon byte entropy, bigram conditional entropy, spectral flatness (Wiener entropy), run-length variance, skewness, and kurtosis.
   - Stored directly inside splats (`StructuralSplatKind::SignalEnvelope` `0xE1` + `PortolanSplatAtlas::signal_attachments`) and aggregated via `aggregate_portolan_signal_vec28` so Grace can inspect periodicity, transients, headers, audio harmonics, and compression/encryption signatures during inference.
3. **Stream C — Growable Dynamic Token Stream**:
   - Initialized dynamically from the full `bpe_tokenizer.json` (`16,384` tokens — zero hardcoded `8,192` clipping!).
   - Expandable at runtime via `grow_vocab(new_size)` up to platform memory limits, preserving existing weights.

---

## 2. APIS-4D / H.I.V.E. Reversible Backbone & Genetics

- **Reversible `Cl(4,0)` Clifford Rotor Coupling Backbone (`ReversibleCliffordCoupling` / `ReversibleCliffordBlock`)**:
  - Splits hidden state `(x1, x2)` (`d_ssm/2` each) and computes additive coupling `y1 = x1 + F(x2)`, `y2 = x2 + G(y1)` with exact analytic inverse `x2 = y2 - G(y1)`, `x1 = y1 - F(x2)`.
  - Preserves VRAM during training on 8 GB GPUs (RTX 4060) and obeys the strict 4D GELE `U/D` Balance Law.
- **Granular Nucleotide Genome DSL**:
  - Micro-experts carry mutable gene strings composed of `U`, `D`, `L`, `A_Base`, `A_GQA`, `A_MLA`, `N_RMS`, `S`, `B`.
  - `validate_ud_balance()` enforces balanced `U` and `D` counts across every boundary-crossing expert.
- **P-Code Trophic Resonance Routing**:
  - `pcode_vector(dim_tag, balance_tau)` produces a compact 12-float routing signature matched via `trophic_resonance_softmax` against active expert affinities.

---

## 3. Nano-Expert MoE Evolutionary Engine

- **Uncertainty-Triggered Spawning**: Spawns a new orthogonal divergent specialist when batch loss spikes above `spike_ratio * ema_loss` (with cooldown) up to the hardware metabolic energy budget.
- **SLERP Crossover & Low-Rank Exploratory Mutation**: Replaces naive linear weight averaging with spherical linear interpolation (`slerp_tensors`) plus low-rank mutation (`dW = U @ V.T`).
- **Archive-Never-Delete & 64D Vector Fingerprinting**: Every expert receives a normalized 64D activation fingerprint (`compute_expert_fingerprint_64d`) for zero-loss cold-storage archival and on-demand recall.

---

## 4. METIS / DMPSPE Sleep, Anchoring & Binary Subnet Storage

- **Bicameral Sleep Stability Gate (`BicameralSleepGate`)**:
  - Snapshots weights before every sleep compaction/merge block, validates held-out `val_ce`, and rejects regressions exceeding `max_allowed_regression`.
  - Rejected compactions emit a **Nightmare Stall Coordinate** (`v09_nightmare_remining.jsonl`) pointing to the unresolved domain and 4D Portolan coordinate for targeted teacher remining.
- **Deterministic Anchoring vs. Probabilistic Traversal**:
  - `apply_deterministic_anchor_mask` enforces hard logit constraints for `JsonObject`, `T13SheetSlot` (masks `/` in proficiencies/skills), and `DiegeticMasked` (masks out-of-world jargon like `T13`, `HP`, `XP`, `Boon`).
  - Creative Chronicle prose runs unconstrained probabilistic traversal.
- **Aligned Type-Segregated Binary Subnet Storage (`T13SUB9\0`) + XOR Differential Patching**:
  - Descending natural alignment (`8B f64 -> 4B f32 -> 2B u16 -> sub-byte tail` + trailing IEEE CRC-32) for zero-copy `mmap`, staying well under GitHub's `32 MiB/file` plain-git limit.
  - Specialist variants stored as XOR delta masks against a shared base packet.

---

## 5. PHASM V3 + 4-Trit Portolan Odometer

- **`OmniVector256` Word-Length Marker (WLM)** bit-manifolds (`1.5..64-bit`, hardware `popcount(XOR)` gradients) with quantization-capped neighborhoods.
- **Lingering Scouts (`LingeringScoutPool`)**: Low-cost background Portolan watchers that wake up on cosine/WLM alignment spikes across long contexts.
- **Ghost Splat Synthesis**: Triangulates temporary virtual 4D anchors inside unmapped novel plateaus instead of flagging Void errors.
- **4-Trit Monotonic Portolan Odometer**: `L0 < L1 < L2 < L3` hierarchical frames with 8-cycle 64-bit microcode words collapsing to linear displacement sums.

---

## 6. NACTE + LightBrain Runtime Dynamics

- **Entropy-Gated Pass-Forward Bypass**: Computes `token_entropy_nats(logits)` and skips deep multi-cycle upthink on low-entropy connective tokens.
- **MTM State Rollback + Perturbation Redirect**: Reverts `h_t` to a medium-term checkpoint and applies seeded perturbation `sigma * N(0, I)` when entropy or verifier checks spike.
- **Frozen Semantic Core + Plastic Hebbian Free Dimensions**: Reserves trailing plastic dims (serializable inside `.gele` packets) for live per-game / per-NPC adaptation. Spark entanglement is strictly confined to plastic/edge dims.
- **Coherence-Triggered LTD**: Weakens stochastic `Edge` splat weights after verifier rejections (clamped to `[0.01, 1.0]`).

---

## 7. Purpose Scope, Polyglot Game-Engine Languages & Multi-Teacher Council

- **Purpose-Scoped Game-Engine AI**: Grace is explicitly domain-anchored to T13NGE narrative authoring, runtime refereeing, game-engine tooling, and legacy game-engine interop / reverse-engineering (not an unbound general-purpose LLM). **Wormhole Racers & Science Fiction** serve as the primary narrative, acoustic-harmonic, and sci-fi worldbuilding benchmark alongside general T13NGE worlds.
- **Polyglot Code & Low-Level Coverage**: Alongside raw byte streams and FFT spectral signatures, Grace's teacher council and coding prompts span **Rust, TypeScript, JavaScript, Lua, C, C++, C#, Assembly / WebAssembly (WASM), and BASIC** so Grace can maintain modern engine code, mod scripts, WASM modules, and legacy/reverse-engineered game engine codebases.
- **Resumable Polyglot Multi-Teacher Council**: Health-probed sweep (`ai-grace/training/harvest_teacher_council.py`) making at least one pass across every working local Ollama model plus `BitNet-b1.58-2B-4T`, skipping unhealthy or flaky models cleanly (e.g., `Ouro` if broken) and excluding `-cloud` stubs.
- Every record is stored with UTF-8 raw byte hex, `moss_spectral_sig` (`rfft`), teacher P-Code signature, and optional `bge-m3` 16D semantic anchor so Grace distills cross-tokenizer without collapsing into any single teacher.
- **Stage B — Cross-Model Peer Critique, Grading & Repair (`council_critiques.jsonl`)**: Pairs an Author model's draft with a contrasting Critic model from another family to produce explicit `<critic_thought>` (inner reasoning / ad-hoc post-rationalization), `<grade>` (`0..10`), and `<revised_output>` across both technical/rules tasks AND prose/verse/dialogue continuations. Grace trains on both contrasting drafts and repaired traces to learn self-critique, contrastive preference (feeding Coherence-Triggered LTD & JEPA), and narrative planning.

---

## 8. Native Pure-Rust `Spatial3D` & `Visual` Lobes (Three-Tier Sovereignty Policy & Offline Distillation)

- **Three-Tier Sovereignty & External Hook Policy:**
  1. **Live Internal Runtime & Studio Default = 100% Sovereign `T13-Grace`:** Only Grace runs live internally by default. Zero external servers, APIs, or ComfyUI instances are ever required or enabled by default.
  2. **Offline Training Freedom (`ai-grace/training/`):** ComfyUI workflows, raw `.safetensors`/`.ckpt`/`.onnx` weights, Ollama, `llama.cpp`, BitNet, and local offline MP3/video libraries **may** be used offline to generate synthetic multi-view/UV/style training pairs and distill Grace's pure-Rust lobes (`T13SUB9` paged subnets `<= 24 MiB/page`).
  3. **Opt-In User External Hooks (`ExternalProviderRegistry`, Default OFF):** Extending `src/t13ne/modules/ai/AIService.js` (`provider: 'grace'` default), T13NGE provides optional, disabled-by-default adapter hooks (`claude`, `ollama`, `openai`, `gemini`, `comfyui_external`, `external_tts`) for users who explicitly configure external tools—never enabled by default and never replacing Grace as the built-in default.
- **Offline Raw Weight Reading (`ai-grace/training/`):** Local `.safetensors`, `.ckpt`, `.onnx`, and `.npz` files serve strictly as offline distillation teachers and are never linked into T13NGE's runtime.

### 8.1 Inventoried Local Offline 3D & Vision Teacher Weights
| Role | Local Teacher Artifact / Source | What Grace Distills Offline |
| :--- | :--- | :--- |
| **Multi-View DiT + `VecSet` 3D SDF** | `C:\Users\chris\ComfyUI\models\checkpoints\hunyuan3d-dit-v2-mv-turbo_fp16.safetensors` (`4.70 GB`, plus `Hunyuan3D-2` / `2.1` reference modules) | Unordered `VecSet` latent 3D signed-distance field geometry |
| **Single-Pass Triplane LRM** | `D:\comfy\ComfyUI_windows_portable\ComfyUI\models\checkpoints\TripoSR.ckpt` (`1.60 GB`, plus HF cache `models--stabilityai--TripoSR`) | Feed-forward 3D Triplane `(XY, XZ, YZ)` neural reconstruction |
| **Camera-Pose `SO(3)` Equivariance** | `D:\comfy\ComfyUI_windows_portable\ComfyUI\models\checkpoints\stable_zero123.ckpt` & `stable_zero123_c.ckpt` (`8.19 GB`) | Multi-view rotation equivariance aligned directly to Grace's native `Cl(4,0)` `Rotor4D` sandwich products ($R M \tilde{R}$) |
| **Articulated Sub-Part Decomposition & DMTet** | `TripoSG` + `PartCrafter` (`comfyui-triposg/partcrafter`), `Hi3DGen` (`ComfyUI-Stable3DGen`), `StableFast3D`/`CharacterGen` DMTet grids (`160_tets.npz`, `256_tets.npz`) | Semantic sub-part splitting, joint priors, and deformable tetrahedral surface extraction |
| **Sci-Fi Low-Poly & Procedural Corpus** | `D:\GoogleDrive\models\*.obj` (`Sci-fi guns.obj`, `Sci-Fi Tank.obj`, `Sci-fi Towers.obj`, `Small Robots.obj`, `Turrets.obj`, `Ray Guns.obj`, `Rocket launchers.obj`) + T13NGE builders (`ShipAssembler`, `AvatarEngine`, `UHPPPropBuilder`, `CSGSDFBodyAssembler`) | Ground-truth parametric T13 shapes, silhouettes, and kitbash proportions |
| **UV Skin Atlas Prior** | `D:\comfy\ComfyUI_windows_portable\ComfyUI\models\diffusers\mc_skin_diffusion.safetensors` (`251.7 MB`) | Flat UV character skin layout prior matching `AvatarAtlas.js` |
| **Spatial Vision & Segmentation** | `clip_vision_g.safetensors` (`3.52 GB`), `openai--clip-vit-large-patch14`, `facebook--dino-vitb16`, `sam_vit_b_01ec64.{encoder,decoder}.onnx`, `u2net_cloth_seg.onnx`, `u2net_human_seg.onnx` | 3D-consistent spatial patch features, garment/cloth masks, and part segmentation |
| **Fast PBR / Style Micro-Distillation** | `sd_xl_turbo_1.0_fp16.safetensors`, `future-diffusion-v1.ckpt`, `Steampunk-Character.ckpt`, *Ironmaster* chapter-head illustrations *(plus `audio_checkpoints\model.safetensors` `4.63 GB` reserved for the `Audio` lobe)* | 1–4 step albedo/normal/roughness/metallic/emissive & illustration style priors |
| **Multi-Teacher Vision/Video VLMs (Ollama)** | `qwen2.5vl:3b`, `moondream:latest`, `minicpm-v:8b` | Native dynamic-resolution OCR/frame analysis, temporal video captioning, and multi-image spatial grounding |
| **Text-to-3D-Mesh LLM (Ollama)** | `hf.co/bartowski/LLaMA-Mesh-GGUF:Q6_K` | Direct text-to-OBJ mesh vertex/face structure distillation complementing `Hunyuan3D-2` / `TripoSR` / `PartCrafter` |

### 8.2 Pure-Rust Runtime Architecture of the Two Lobes
1. **Grace `Spatial3D` Lobe** (shared `Cl(4,0)` + 4D Portolan state, two native output modes):
   - *Articulated Parametric Part-Graph Mode:* Emits deterministic-anchored `.t13model.json` + `.t13rig.json` semantic sub-parts and joints (distilled from PartCrafter + T13NGE procedural schemas).
   - *Direct Neural Triplane (`3×64×64`) + `VecSet` (256-token) Implicit SDF Mode:* Evaluates `(x, y, z) -> (sdf, normal, part_id, mat_id)` natively in pure Rust / WebGPU WGSL for freeform sculpted/organic forms beyond primitive CSG, extracted into clean watertight game meshes + LODs via `crates/t13-engine-voxel-sdf` (Dual Contouring / DMTet / Marching Cubes).
2. **Grace `Visual` Lobe (`t13-grace-imagination`):**
   - Synthesizes UV-unwrapped skins, seamless PBR maps `(albedo, normal, roughness, metallic, emissive)`, cloth weave patterns, VFX sprites, and 2D portraits natively in Rust/WGSL via **KAN Cubic B-Spline UV Coordinate Fields `(u, v, normal, curvature, ao)` + Multi-Scale Neural Cellular Automata + 4-Step Latent Flow Micro-Decoder**, backed by 4D Portolan Image-Feature Interference Splats.

---

## 9. Native Pure-Rust `Audio` Lobe & 3-Phase Offline Audio/Video Training Pipeline

Never commit copyrighted raw MP3 or video files (or `distill_out/`) to git. Offline media harvesters stream local files via `ffmpeg` in memory and extract strictly structural, spectral, and latent features locally.

### 9.1 Phase A — Start Simple: `GraceVoice` Multi-Teacher Neural-Harmonic & Micro-Codec Voice Lobe (`< 16 MiB` `T13SUB9`)
- **Multi-Teacher Voice Council (Never Single-Teacher Cloning):** `GraceVoice` distills across **4 contrasting voice/speech architectures** stored offline on `D:\comfy\grace_offline_teachers\`:
  1. **`Kokoro-82M v1.0 ONNX`** (Apache-2.0, StyleTTS2 + ISTFTNet, 54 multi-accent 256D style vectors for rendering multi-speaker synthetic dialogues)
  2. **`Piper VITS Multi-Speaker ONNX`** (MIT, `en_US-libritts_r-medium` **904 real LibriTTS human speakers** + `en_GB-cori-high` + `en_US-ryan-high` with explicit VITS duration predictors)
  3. **`Orpheus-3B-0.1-ft GGUF` (`Q8_0`)** (Apache-2.0, conversational paralinguistics: `<laugh>`, `<chuckle>`, `<sigh>`, `<gasp>`, `<groan>`, natural pauses)
  4. **`Llama-OuteTTS-1.0-1B GGUF` (`Q8_0`)** (Apache-2.0, DAC-token zero-shot speaker cloning)
- **Front-End:** Text + `.gele` `timbre_vec64` (`64 × f32 = 256 B` per-NPC speaker vector for instant voice hot-swap) + T13 Psychosocial state `[valence, arousal, dominance, trust]` → phoneme/G2P sequence, $F_0$ pitch contour, phoneme durations, breathiness, and **frame-exact 15-viseme weights** (driving `crates/t13-animation` / `VTuberPortraitRig` lip-sync in one pass).
- **Dual Pure-Rust Synthesis Backend in `crates/t13-audio`:**
  1. **Neural Harmonic-Plus-Noise (`H+N` / DDSP) Fast Path (`< 2 ms`, `< 5 MiB`):** Predicts `[F0, 64 harmonic partials, 24-band noise envelope]` at `50–86 Hz` directly into `crates/t13-audio`'s existing `FOURIER_PARTIALS` additive/wavetable engine.
  2. **Compact Snake-Activation RVQ/Latent Micro-Vocoder (`~12–16 MiB`, `24 kHz`):** Natural vocal texture leveraging Grace v0.9's built-in 28D MOSS **Real Cepstrum ($F_0$ vs. vocal-tract formants)**, `rfft`, and Haar transient features.
- **T13 Pipeline Coupling:** Dry `GraceVoice` output routes automatically through **`VoiceFXChain.js`** (Species + 24-Formation Incarna presets & accessibility dry bypass) and **`t13_audio_spatialize_stereo_block`** (3D head-tracked binaural ITD/pinna/Doppler + acoustic noise map for AI hearing).

### 9.2 Phase B — Recorded Multi-Speaker Conversations & Offline Music Corpus Harvester (`.mp3` / `.wav` / `.ogg` / `.flac` / `.m4a`)
Streams local recorded conversations and offline music libraries via PyAV / `ffmpeg` in memory (zero verbatim song memorization, zero raw media committed to git):
1. **Multi-Speaker Conversation Diarization & Overlap Segmentation:** Uses `sherpa-onnx-pyannote-segmentation-3-0` + **two contrasting speaker-embedding encoders** (`WeSpeaker VoxCeleb ResNet34` + `3D-Speaker ERes2Net`) to segment turns, backchannels, interruptions, and cluster per-speaker `.gele` `timbre_vec64` targets without single-encoder bias.
2. **Dual-Teacher Timestamped ASR:** `whisper.cpp` (`ggml-base.en.bin` + `ggml-small.bin`) + `Systran/faster-whisper-small` produce word-timed transcripts and prosody/pause alignments across multi-speaker recordings.
3. **4-Stem Vocal/Music Separation (`HTDemucs`):** Demixes `vocals / drums / bass / other` cleanly for recorded conversations with background music as well as offline MP3 music libraries.
4. **Symbolic Structure & T13 `Mode` Extraction:** Beat/BPM/meter tracking, harmonic interval & chord transition graphs mapped strictly to canonical T13 **`Modes`** (never "Scale"), tension curves, and section transitions (`intro/build/climax/outro`) to train Grace's adaptive **`T13ProceduralComposer`** and `.scenescript.json` `AudioModeTrack` authoring.
5. **Instrument Timbre → `.asd` / DDSP Patch Clustering:** Extracts 64-partial DFT (`t13_audio_fourier_analyze_dft`) + ADSR transient envelopes + MOSS 28D signatures from isolated note/stem windows into compact `< 1 KB` parametric instrument patches anchored in 4D Portolan Acoustic Space.
6. **Multi-Codec Continuous & Discrete Latent Targets:** Trains against **3 complementary neural audio codecs**: local `Stable Audio Open 1.0` (`Oobleck` 44.1 kHz stereo 64D continuous VAE, `D:\comfy\...\audio_checkpoints\model.safetensors`), **`hubertsiuzdak/snac_24khz`** (hierarchical multi-scale discrete tokens), and **`kyutai/mimi`** (12.5 Hz joint semantic+acoustic conversational codec).

### 9.3 Phase C — Offline Video Multimodal Corpus Harvester (`ai-grace/training/ingest_offline_video_corpus.py`)
Streams local offline video files (`ffmpeg` keyframes + optical flow + synchronized audio track) to train cross-lobe grounding without turning Grace into a heavy raw-video renderer:
1. **Audio-Visual Foley & Lip-Sync Causality (`Visual ↔ Audio`):** Aligns visual impact/motion/mouth transients with MOSS 28D Haar/cepstrum + Oobleck 64D audio bursts so Grace learns material Foley and visual-speech alignment.
2. **Kinematic Motion & Secondary-Lag Priors (`Video → crates/t13-animation`):** Extracts pose, gait timing, weight-shift, and cloth/hair follow-through priors for `.t13anim.json`.
3. **Cinematography & Editing Grammar (`Video → .scenescript.json`):** Extracts shot boundaries, framing transitions (`wide/medium/close`), camera pan/dolly pacing, and cut rhythm to train Grace's `CameraTrack` + `AudioModeTrack` scene direction.
4. **Temporal World-Model Transitions (`CliffordJepaPredictor`):** Projects frame embeddings (`DINOv2`/`CLIP` → `CanonicalPortolanProjector`) across $\Delta t$ to sharpen Grace's physical causality and multi-step JEPA lookahead.

---

## 10. Neural Simulation, Auto-Rigging, Music-Theory & Domain-Specialist Teacher Council

Offline training lifts all artificial speed/timeout/token caps (`timeout=3600s`, `num_predict=2048`, `num_ctx=8192`, full-buffer MOSS spectral FFT, `32 KB` raw byte traces, zero Nightmare prompt cap). Slow CPU-offloaded teachers are kept untouched — never pruned for speed.

| Domain | Verified Offline Teacher Models (`D:\comfy\`) | Role in Grace's Training |
| :--- | :--- | :--- |
| **Neural Physics, PDE & World Models** | `camlab-ethz/Poseidon-B`, `polymathic-ai/FNO-MHD_64`, `polymathic-ai/FNO-gray_scott_reaction_diffusion`, `facebook/vjepa2-vitl-fpc64-256` | Multiscale Navier-Stokes/shockwave/vortex PDE operators, MHD plasma flows, reaction-diffusion morphogenesis, and Meta V-JEPA 2 physical dynamics → `CliffordJepaPredictor` & `t13-physics` surrogates |
| **3D Auto-Rigging & Part Decomposition** | `VAST-AI/UniRig`, `jasongzy/Make-It-Animatable`, `wgsxm/PartCrafter` | Universal creature/humanoid/prop skeleton + skin-weight prediction, fast humanoid/splat auto-rigging, and compositional 3D semantic sub-part generation → `crates/t13-animation` & `Spatial3D` lobe |
| **Music Theory & Audio Semantics** | `m-a-p/MERT-v1-95M`, `laion/clap-htsat-fused` | Constant-Q + RVQ music structure / T13 **`Mode`** / chord encoder & `512D` text↔audio Foley/music embedding space |
| **Referee, Drama, Symbolic Physics & Tool-Grammar SLMs (Ollama)** | `LatitudeGames/Wayfarer-2-12B-GGUF:Q4_K_M`, `LatitudeGames/Muse-12B-GGUF:Q4_K_M`, `unsloth/Phi-4-mini-reasoning-GGUF:Q4_K_M`, `ggml-org/SmolLM3-3B-GGUF:Q4_K_M`, `mradermacher/Hammer2.1-3b-GGUF:Q4_K_M`, `Salesforce/xLAM-2-1b-fc-r-gguf:Q8_0` | Non-sycophantic Ordeal/consequence Referee, interpersonal Social Ordeal drama, symbolic physics/math CoT, dual-mode `think`/`no_think` reasoning, and dual structured JSON / MCP tool-calling teachers |
| **Formal Theorem Provers (Ollama + Local `Lean 4`)** | `mradermacher/Kimina-Prover-Distill-1.7B-GGUF:Q8_0`, `mradermacher/DeepSeek-Prover-V2-7B-GGUF:Q4_K_M` + local `lean.exe` | Kernel-checked formal mathematics & invariant proofs (`sorry`/`admit`/`axiom` rejected) |

### 10.1 Dynamic Random Corpus Prompts, Falsifiable RLVR Verification & Polite Download Pacing
- **Dynamic Random Corpus Literary Prompts (`ai-grace/training/verifiable_challenges.py`):** Every teacher draws fresh random characters, passages, physical objects, and song/poem topics directly from `stage0_gutenberg.txt` (`179` books), `stage1_novels_lore.txt` (`43` author novels & lore files), and `physics_cl13_corpus/*.md` (never static hardcoded character pairs).
- **Falsifiable Compiler, `SymPy` & `Lean 4` Verification:** Polyglot coding challenges are compiled & unit-tested directly (`rustc`, `gcc`, `g++`, `node`, `python`), exact symbolic/rational math answers are verified via `SymPy`, and formal proofs are kernel-checked via `lean.exe`. Failures feed exact compiler/verifier diagnostics into Stage B peer repair and re-verification.
- **Slow-and-Steady Network Pacing:** Offline downloads execute single-file with `6–10s` pauses between files, `12–20s` jittered pauses between repos/`ollama pull` calls, and `30s → 90s → 240s` backoff on transient errors.

---

## 11. Grassmann Manifold Gr(k, d) Inference Booster (v0.9 Inference-Time & v0.a Core)

Via the **Plücker embedding**, every $k$-dimensional linear subspace $U \in \mathrm{Gr}(k, d)$ ($U^\top U = I_k$, $k \in [4, 8]$) maps canonically to a simple $k$-blade $[u_1 \wedge u_2 \wedge \dots \wedge u_k]$ in exterior/Clifford algebra. Upgrading Portolan context regions, active `upthink` windows, and Micro-Expert signatures from 1D rays ($\mathrm{Gr}(1, d)$) to orthonormal $k$-frames unlocks four fast, basis-invariant inference boosters (`ai-grace/crates/t13-grace-algebra/src/grassmann.rs`, pure Rust):

1. **Subspace Context-Region Splats ($O(dk)$ Anti-Drift Gate):**
   Instead of averaging active constraints into a single centroid vector, measure a candidate state/token $x$'s orthogonal energy against the active context frame $U$:
   $$E_{\mathrm{Gr}}(x, U) = \|x\|_2^2 - \|U^\top x\|_2^2$$
   At $d = 384, k = 8$ this costs only ~3,000 FLOPs and lets Grace hold multiple independent constraints (voice, tone, diegetic mask, plot thread, physics invariant) without collapsing them.
2. **Orthogonal Tangent-Space Loop-Escape (`GrassmannLoopEscapeMonitor`):**
   Tracks a sliding $k$-frame $U_t$ over recent `upthink` reasoning steps. When the chordal projection distance $d_P(U_t, U_{t-1}) < \epsilon$ flags a cyclical stall, it emits a unit **Grassmann tangent-space kick** $v_\perp = (I - U_t U_t^\top)\xi / \|(I - U_t U_t^\top)\xi\|_2$, guaranteed orthogonal to the stuck loop ($\|U_t^\top v_\perp\|_2 \approx 0$).
3. **Principal-Angle Grassmann Geodesic Blending ($\gamma(t) \in \mathrm{Gr}(k, d)$):**
   A tiny $k \times k$ SVD of $U^\top V = A(\cos\Theta)B^\top$ yields principal angles $\Theta$ and the canonical geodesic $\gamma(t)$ smoothly interpolating between two thought-pattern or Micro-Expert subspaces with zero rank collapse.
4. **Basis-Invariant Projection Distance ($d_P(U, V) = \sqrt{k - \|U^\top V\|_F^2}$):**
   Detects functionally redundant Micro-Experts even under arbitrary internal basis rotations ($d_P \approx 0 \Rightarrow$ safe to merge; large $d_P \Rightarrow$ true niche divergence).

- **Compute Budget & Wire Format:** Strictly $k \in [4, 8]$ with thin QR / 2-step Newton-Schulz orthogonalization (never full $d \times d$ SVDs per token). Compact orthonormal $k$-frames also serve as a low-rank transport option for `HyperGelePacket` core↔lobe context handoffs.

---

## 12. Contrastive Language Model Boosters (DoLa, Contrastive Search, SimPO & InfoNCE)

Lightweight contrastive decoding and preference-optimization primitives (`ai-grace/crates/t13-grace-algebra/src/contrastive.rs`, pure Rust) complement the Grassmann $\mathrm{Gr}(k, d)$ booster with **zero extra reference-model VRAM**:

1. **DoLa / Contrastive Decoding (Inference-Time, Zero Retraining):**
   Contrasts Grace's final `upthink` loop logits against loop-0/shallow logits on plausible head tokens ($p_{\mathrm{deep}}(y) \ge \beta \max p_{\mathrm{deep}}$):
   $$\ell_{\mathrm{CD}}(y) = \ell_{\mathrm{deep}}(y) - \alpha\,\ell_{\mathrm{shallow}}(y)$$
   plus **Context-CFG** contrasting Portolan/Grassmann-guided logits against unconditioned logits to prevent context drift.
2. **SimCTG & Contrastive Search (Anti-Anisotropy / Anti-Repetition):**
   Inference-time degeneration penalty $(1-\alpha)p(y) - \alpha \max_j \cos(h_y, h_j)$ paired with `GrassmannLoopEscapeMonitor`, plus training-time SimCTG token-dispersion margin loss so hidden states do not collapse into a narrow cone.
3. **Reference-Free SimPO / ORPO Post-Training (Stage 4.5):**
   Consumes Stage B `(verified_pass, failed_draft)` compiler/`SymPy`/`Lean 4` and critique/repair pairs directly via SimPO ($-\log\sigma(\beta(r_w - r_l) - \gamma)$, $r = \log P / L$) with **zero extra reference-model VRAM** on the 8 GB RTX 4060.
4. **Tri-Stream & Core↔Lobe InfoNCE Alignment:**
   Extends the `visual` lobe InfoNCE pattern to align Token, Raw-Byte, and 28D MOSS FFT streams plus all 5 Brain Lobes (`visual`, `audio`, `spatial3d`, `psychosocial`, `physics_cl13`) into one shared 4D Portolan space.

---

## 13. Typed Splat Content Tags, Output Auditor & 4-Axis Reversible Spatio-Temporal Attention (Pure Rust v0.9)

- **`SplatContentTag` (`t13-grace-core/src/content_tag.rs`, persisted in `T13BNDL1` v3):** Compact 4-byte `[file_type, language, encoding, flags]` metadata covering `plain_text`, `markdown`, `html`, `xhtml`, `xml`, `json`, `toml`, `yaml`, `source_code`, `stylesheet`, `shader`, `wasm_module`, `binary_packet`; polyglot languages (`en_prose`, `t13_lore_prose`, `html`, `xhtml`, `xml`, `rust`, `typescript`, `javascript`, `lua`, `c`, `cpp`, `csharp`, `basic`, `wasm_wat`, `assembly`, `wgsl_glsl`, `sql`, `math_physics`); and encodings (`utf8`, `ascii`, `html_entities`, `xml_entities`, `percent_encoded`, `latin1`, `base64`, `raw_bytes`). Legacy `v1`/`v2` bundles remain backward-compatible.
- **Internal Output Failure-Mode Auditor (`audit_output_against_tag`):** Deterministically catches HTML/XML entity leaks in clean UTF-8 text, `// FILE:` concatenation header leaks, markup/code bleed into prose, and missing expected markup/JSON delimiters — paired with a differentiable token-level audit penalty (`AUDIT_LOSS_WEIGHT = 0.35`) via `ArtifactGuardTable` during training and decoding.
- **Unified Multi-Horizon Active-Splat Selective SSM & 4-Axis Attention (`v09_rust_trainer.rs`, `CKPT_VERSION = 3`):**
  1. **Tier 1 — `3 × 6 = 18` Reversible `RevAttnSplatRotorLayer`s:** `F` = RoPE Causal Multi-Head Self-Attention with Active-Splat KV injection; `G` = Causal Depthwise Conv1D (`k=3`) + Active-Splat injection + SiLU MLP (exact layer-by-layer analytic inverse, $O(1)$ intra-block activation memory).
  2. **Tier 2a — Spatial Portolan Meta-Attention (`ActiveSplatSpatioTemporalSsm`):** `4`-head $7 \times 7$ attention with structural `portolan_tree_bias` across the `7` active Ring 0–2 Portolan Selective SSM slots (`DemandPagedSplatStreamer`).
  3. **Tier 2b — Dedicated `TemporalAttentionHead`:** `4`-head causal trajectory attention over the 4-horizon log-spaced Active-Splat SSM (`a ≈ [0.35, 0.75, 0.92, 0.985]`) with learnable power-law log-time decay $-\mathrm{softplus}(\gamma_h)\ln(1 + \Delta t)$ and oscillatory phase resonance $+\phi_h\cos(\omega_h \Delta t)$.
  4. **Tier 3 — Cross-Block Vertical `MetaMetaAttention`:** `4`-head vertical arbitration across `5` cognitive strata (`Spatial SSM`, `Temporal Attention Head`, `Block 1`, `Block 2`, `Block 3`) before readout and auxiliary `tag_cls_head`.
