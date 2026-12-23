# T13 Narrative Game Engine — WebGPU, WebNN & Compiled Rust WASM Architecture Specification

**Status:** Architectural Specification (Waves 11–13)  
**Companion Documents:**
- [Part 2: Biosphere, Morphology & Animation Simulation Specification](../../docs/architecture/platform-specification.md) (§7 Modular Node-Based Rendering & Simulation Pipeline)
- [Missing Systems Specification & TODO (Waves 5–10)](../notes/MISSING_SYSTEMS_SPEC_AND_TODO.md)
- [Specification Implementation TODO](../notes/SPEC_IMPLEMENTATION_TODO.md)

---

## §1. Architectural Principles, Measured Baselines & Zero-Copy Memory Model

### 1.1 Measured Engine Baselines
Empirical benchmarks on this codebase establish where JavaScript + WebGL2 is already display-bound and where compute/WASM acceleration yields 10×–100× gains:

| Subsystem | Measured Baseline | Bottleneck | Target (WebGPU + Rust WASM SIMD) |
| :--- | :---: | :--- | :---: |
| `PlanetaryRenderer` + `dod_instances.wasm` (4,206 instances) | **`0.021 ms/frame`** | Already zero-copy WASM SoA | **`<0.02 ms`** (64k+ instances, frustum/Hi-Z cull) |
| `WormholeRaceScene` (8 ships, 12D Perlin + harmonic waves) | **`11.05 ms/frame`** (~91 FPS CPU cap) | JS CPU vertex loops & `BufferAttribute` upload | **`<0.2 ms` GPU** (`wormhole_wall.wgsl` `@compute`, 144–240+ FPS) |
| `NodeBasedRenderEngine` (`preset_hybrid_brushstroke`, 7 nodes) | **`35.98 ms`** (CPU upscaler) / **`~3.5 ms`** (GPU pass) | CPU depth-sort `O(N log N)` & CPU upscaler | **`<2.0 ms` GPU** (GPU radix sort + WebNN `MLTensor` / `f16` CNN) |
| `AvatarCache.prewarmRoster` (100 race avatars + atlas pack) | **`3,984 ms`** | JS tube tessellation, IBM math, PNG/atlas copy | **`~60–120 ms`** (`t13-wasm-avatar-atlas` SIMD) |
| `Codex` 3,899-Proficiency manifest build | **`207–309 ms`** | JS object/string indexing | **`<2 ms`** (`t13-wasm-gematria-codex` bitset/trie) |

### 1.2 Core Engineering Rules
1. **Zero-Copy Linear Memory (Deprecating Emscripten `embind`):**
   - Legacy `src/cpp/{core,prng,audio}/*.cpp` modules use `EMSCRIPTEN_BINDINGS` (`std::string`, `std::vector`, `std::map` marshaling across the JS/WASM boundary).
   - All new Rust WASM crates (`wasm32-unknown-unknown` compiled with `-C target-feature=+simd128,+relaxed-simd,+atomics,+bulk-memory`) communicate exclusively via flat `#[repr(C, align(16))]` Structure-of-Arrays (SoA) buffers in `WebAssembly.Memory` (`SharedArrayBuffer`), matching the proven `dod_instances.wasm` pattern.
2. **Dual-Target Rust + WGSL Parity:**
   - One shared Rust workspace (`crates/t13-*`) + WGSL shader library runs in the browser (**WebGPU + WASM SIMD**) and compiles 1:1 to a native desktop binary (**`wgpu-native`** over Vulkan / DirectX 12 / Metal) with zero gameplay or shader rewrites.
3. **Strict Determinism & T13 Invariants:**
   - All PRNG streams use seeded `Xoshiro256**` SIMD4 (never `Math.random()` and never non-deterministic parallel float reductions).
   - Canonical T13 terminology is enforced everywhere: `"Mode"` for musical key-sets, `"Scale"` strictly for T13 Scale, no generic RPG `hp` or `XP`, and immutable 3,899 Core Proficiencies.

---

## §2. WebGPU Backend, Capability Tiering, `OffscreenCanvas` Threading & WebGL2 Fallback

### 2.1 Four-Tier Capability Negotiation (`WebGPURenderBackend.js`)
At engine boot, `WebGPURenderBackend` probes `navigator.gpu` and `navigator.ml` and selects the highest supported tier:

| Tier | ID | Required Capabilities | Execution Path |
| :---: | :--- | :--- | :--- |
| **0** | `WEBGPU_ULTIMATE` | `navigator.gpu` + `subgroups` + `shader-f16` + `navigator.ml` (`MLTensor`) | Full WGSL `@compute` + Subgroup Radix Sort + `f16` MRT + Zero-Copy WebNN Node 7 |
| **1** | `WEBGPU_COMPUTE` | Baseline `GPUDevice` (`STORAGE \| VERTEX \| INDIRECT`) | WGSL `@compute` + `GPURenderBundle` + `drawIndexedIndirect` + WGSL Node 7 |
| **2** | `WEBGL2_MRT_WASM` | WebGL2 (no WebGPU) | Existing `UnifiedRenderPipeline.js` 4-MRT + `ShaderPass` backed by Rust WASM SIMD workers |
| **3** | `WEBGL2_FORWARD_LITE` | Constrained/mobile WebGL2 | `preset_mobile_forward_lite` single-pass forward shading |

### 2.2 `OffscreenCanvas` + Worker Pool Topology
- **Main Browser Thread:** DOM/HTML UI only (`ttrpg-companion`, Workbench, Character Sheet, HUD overlays). Zero heavy geometry, meshing, or sorting on the UI thread.
- **Dedicated Render Worker:** Owns `OffscreenCanvas`, `GPUDevice`, `GPURenderBundle` cache, and the 7-Node `GPUBuffer` slot ring (`Slots 0–5`).
- **`N` Compute/Sim WASM Workers (`SharedArrayBuffer` ring):** WFC, planetary chunk erosion, SVO/Dual-Contour meshing, avatar baking, T13 Monte-Carlo EV, and macro-simulation.
- **`AudioWorklet` Real-Time Thread:** `no_std` Rust DSP synthesizer & VoiceFX (`t13-wasm-audio-dsp`).

---

## §3. WebGPU WGSL Compute (`@compute`) & Render Pipeline Specifications (Kernels W1–W6)

All 7-Node slots (`Slots 0–5`) reside in `GPUBufferUsage.STORAGE | VERTEX | INDIRECT` memory to eliminate CPU readbacks. Target total GPU frame budget at 1080p: **`<2.0 ms`**.

| Kernel | Pipeline Stage | `@workgroup_size` | Key `GPUBuffer` Bindings | Function & Expected Budget |
| :--- | :--- | :---: | :--- | :--- |
| **W1** | `wormhole_wall.wgsl` | `(64, 1, 1)` | `Uniforms` (tick, ship count), `ShipState[]` (32×64B), `VertexOut[]` (`STORAGE \| VERTEX`) | Evaluates `CyclicPerlin12D` (`cyclePeriodTicks = 23`), up to 32 ships' harmonic standing waves, self-repulsion, and analytical normals every frame (`<0.2 ms`, removes `wallUpdateFrames: 6` throttle). |
| **W2** | `kinematics_pbd_field.wgsl` | `(64, 1, 1)` | `Slot 0` (`EntityPoseHeader` 32B + `TransformMatrix` 64B), `Slot 1` (`STORAGE`) | Batched Jacobi PBD distance/volume constraints (8–32 nodes/creature), magnetic Verlet splines, and piezo-fin pulse thrusters (`<0.15 ms`). |
| **W3** | `sbvh_cull.wgsl` | `(64, 1, 1)` | `DeformableClusterHeader[]` (64B), `IndirectArgs` (`INDIRECT \| STORAGE`) | Dynamic bone OBB transform, frustum/Hi-Z occlusion, `subgroupBallot` / `subgroupExclusiveAdd` compaction, DQS skinning, and `drawIndexedIndirect()` (`<0.25 ms`). |
| **W4** | `splat_radix_sort.wgsl` + `splat_raster.wgsl` | `(256, 1, 1)` | `Slot 4` (`32B`/`64B` `SplatAttributeStruct`), `SortKeys[]` | 4-pass 8-bit `subgroup` GPU radix sort in VRAM (`100k–500k` splats in `<0.8 ms`), `f16` SH-0/1 anisotropic brushstroke rasterization, and `150m+` point-cloud LOD. |
| **W5** | `surface_gbuffer.wgsl` | Render Pass | `128B` `MaterialUniformStruct`, `rgba16float` 4-MRT, `GPURenderBundle` | Unified 4-mode surface shading, 3-cascade shadow maps, and `GPURenderBundle` replay for static VTT/settlement/ship-interior geometry (`<0.5 ms`). |
| **W6** | `neural_upscale_ink.wgsl` / WebNN `MLTensor` | `(8, 8, 1)` | `Slot 5` (`540p`/`720p` Color + Depth + Motion), `Swapchain` | Zero-copy `navigator.ml.createContext({ gpuDevice })` `MLTensor` inference on Tensor Cores/NPUs, with `shader-f16` tiled spatial-temporal CNN + `INK_OUTLINE_COMPOSITE` fallback (`0.5–1.5 ms`). |

---

## §4. Spatial, Procedural, Avatar & Audio Rust WASM Crates (`crates/t13-engine-*`)

| Crate | Replaces / Accelerates | Key Data Structures & C-ABI Exports | Target Speedup |
| :--- | :--- | :--- | :---: |
| **`t13-wasm-dod-instances`** (E1) | Expands `dod_instances.wasm` (`DODInstancePool.js`) | SoA `posX/Y/Z`, `rotY`, `scale`, `swayPhase`, `matrices[64B]` up to 64k+ instances; frustum + Hi-Z sphere cull; `t13_dod_update_batch()` | **Zero-copy** (`<0.02 ms`) |
| **`t13-wasm-avatar-atlas`** (E2) | `AvatarEngine`, `AvatarDimorphism`, `AvatarAtlas`, `AvatarCache.prewarmRoster` | `f32x4` tube tessellation, 5-channel `g ∈ [-1, 1]` morph + batch 4×4 `IBM` inversion, shelf UV packer, seam-safe brush rasterizer, fast RGBA/PNG codec | **30×–60×** (`3,984 ms` → `~60–120 ms` for 100 avatars) |
| **`t13-wasm-voxel-sdf`** (E3) | `BioVoxelSVOMesher.js`, `CSGSDFBodyAssembler.js`, `SurfaceSynth.js` | Bitpacked 64-tree / Morton SVO (`u64::count_ones`), `f32x4` CSG/SDF (`smin`, `chamferUnion`, 19 `TYPED_MORPHOLOGY_SOCKETS`), Greedy Mesher, 3×3 QEF SVD Dual Contouring | **20×–50×** (live 60 FPS `VTTGodTools` sculpting) |
| **`t13-wasm-planet-wfc`** (E4) | `ChunkErosionStreamer.js`, `WFCManager.js`, `PlanetSurfaceGenerator.js` | `u64`/`u128` bitset WFC domains with hardware popcount entropy, spherical Voronoi tectonics, SIMD D8 hydraulic + thermal chunk erosion | **25×** (`~100 ms` → `<4 ms` per chunk) |
| **`t13-wasm-audio-dsp`** (E5) | `src/cpp/audio/audio.cpp`, `T13ProceduralComposer.js`, `VoiceFXChain.js` | `no_std` zero-alloc `AudioWorklet` synth: just-intonation Mode synthesis, Euclidean breakbeats, species formant/comms radio filters | **Zero GC dropouts** |

---

## §5. High-Leverage T13 Rules, Combinatorics, Graph & Macro-Sim Rust WASM Crates (`crates/t13-rules-*`)

### 5.1 Decision Matrix: Where JS Stays vs. Where Rust WASM Wins Big
- **Keep in JS:** Single interactive dice rolls (`1d100`, `1d4..1d12`), single card draws, UI forms, and Narrative/AI prompt assembly (already `<0.05 ms` — WASM boundary overhead would not help).
- **Move to Rust WASM SIMD:** `O(N²)`, Monte-Carlo/hypergeometric rollouts, SIMD vector state machines, bitset/trie indexing, 3D tactical raycasting, and multi-century/multi-league macro-simulations (**15×–100×** speedups):

| Crate | T13 Systems Accelerated | Architecture & C-ABI Contract | Target Speedup |
| :--- | :--- | :--- | :---: |
| **`t13-wasm-boon-prob-mc`** (T1) | `T13Boons`, `T13TestRules`, `CrowdHordeEntity`, `POIS`/Snapfire | Exact lookup + SIMD batch `combineCooperativeValues` / `calculateMonsterFacetValue` for Dominion swarms; `Xoshiro256**` SIMD4 Monte-Carlo & hypergeometric solver (`10k–100k` trials in `<1.5 ms`) over remaining 54-card multi-deck shoes, `d4..d12` Proficiencies, Shocked/Strained locks, and Gematria/Suit/Yin-Yang Failure Levels for Rival AI & live odds gauges. | **40×–100×** |
| **`t13-wasm-psychosocial-graph`** (T2) | `T13PsychosocialStateMachine`, `t13ne-social-ordeals`, `T13NightmareZones` | 24-Facet state, momentum, resistance & locked nodes packed in **6 `f32x4` SIMD registers (`96B`/actor)** + CSR sparse 4×6 Clique Venn & Parasocial Dominion graphs. Evaluates all 9 `PsychosocialDifficulties`, 20 topological defences, co-occupancy contagion, 3-scene First Impression shifts, and Level 0–5 Nightmare Star contagion across **500–2,000 NPCs in `<0.3 ms`**. | **30×–80×** |
| **`t13-wasm-gematria-codex`** (T3) | `Codex` (3,899 Proficiencies), `T13GeometryRuntime`, `T13IChingRuntime` | Binary trie + `u64` Facet-pair bitset index over the 3,899 immutable Core Proficiencies + `T13TagTaxonomy` (`<2 ms` boot, `<0.1 ms` fuzzy search); batch UTF-8 Gematria → Geometry (1..13 + 10..13 dual reductions) → Tonal Mode subset matching → Interval Ratios → I-Ching transitions. | **50×–100×** (`207–309 ms` → `<2 ms`) |
| **`t13-wasm-action-space-tactics`** (T4) | `T13PhysicalActionSpaces`, `ActionSpace`, `VTTBoardController` | Shares VTT terrain/building heightfield in WASM memory for real-time 3D LOS/cover raycasts, canonical T13 Open/Closed/Confined Boon range envelopes (`105m -> 5 / Hip-Fire 17`, `CRAWL_CREEP`), Embraced/Threat disengagement costs, and multi-unit AI positioning in `<0.5 ms` during 60 FPS token drag. | **20×–40×** |
| **`t13-wasm-macro-sim`** (T5) | `LeagueSimulatorController`, Galactic Colonial Drift (`T(t), H(t), A(t)`), Loom `propagatePlotPull` | Steps off-screen multi-division Wormhole Racers seasons (20+ AI crews × 288-beat courses × Silent Ordeal pools) and multi-century Colonial Divergence ($\Delta A_i = \kappa F_{ij}(A_j - A_i)$), hierarchical Pact rollups, and Loom tension constraint solving across **200–2,000 star systems in `5–20 ms`**. | **15×–50×** |
| **`t13-wasm-session-sync`** (T6) | Replaces `src/cpp/core/core.cpp`; `T13Session` & P2P projection | Zero-copy binary delta encoder + role-redacted projection filter (stripping `refereeSecrets`, hidden ambush tokens, and unrevealed `Embodiments` per peer role before WebSocket/WebRTC broadcast) + deterministic XXH3/SHA-256 state hash. | **10×–25×** |

---

## §6. Unified Rust Workspace Layout, Build Toolchain & C-ABI / JS Bridge Contract

```text
T13NarrativeGameEngine/
├── crates/
│   ├── Cargo.toml                  # Workspace (opt-level = 3, lto = "fat", codegen-units = 1)
│   ├── t13-abi/                    # Shared #[repr(C, align(16))] 32B/64B/128B/512B structs
│   ├── t13-engine-dod/             # Crate E1
│   ├── t13-engine-avatar/          # Crate E2
│   ├── t13-engine-voxel-sdf/       # Crate E3
│   ├── t13-engine-planet-wfc/      # Crate E4
│   ├── t13-engine-audio-dsp/       # Crate E5 (no_std AudioWorklet)
│   ├── t13-rules-boon-mc/          # Crate T1
│   ├── t13-rules-psychosocial/     # Crate T2
│   ├── t13-rules-gematria-codex/   # Crate T3
│   ├── t13-rules-action-tactics/   # Crate T4
│   ├── t13-rules-macro-sim/        # Crate T5
│   └── t13-rules-session-sync/     # Crate T6
└── shaders/wgsl/                   # Shared WGSL kernels (W1–W6) for Browser WebGPU & wgpu-native
```

- **Build Pipeline:** `cargo build --target wasm32-unknown-unknown --release` with `RUSTFLAGS="-C target-feature=+simd128,+relaxed-simd,+atomics,+bulk-memory"` followed by `wasm-opt -O3 --enable-simd --enable-bulk-memory --enable-threads`.
- **JS Integration:** `WasmManager.js` loads the `.wasm` modules into `SharedArrayBuffer`-backed `WebAssembly.Memory` and binds them into `PipelineNodeRuntime.bindWasmExports()` and the respective T13/rendering modules with automatic JS fallback when `SharedArrayBuffer` or SIMD is unavailable.

---

## §7. Phased Implementation Roadmap (Waves 11–13) & Verification Gates

- **Wave 11 — WebGPU Backend, `OffscreenCanvas` Render Worker, WGSL Compute Kernels (W1–W6) & WebNN `MLTensor` Node 7:**
  - *Gate:* `WebGPURenderBackend` negotiates Tiers 0–3 cleanly; `wormhole_wall.wgsl` runs `<0.25 ms` at 144+ FPS; `splat_radix_sort.wgsl` sorts 100k+ splats `<1.0 ms`; automatic WebGL2 fallback passes all existing Wave 9/10 tests.
- **Wave 12 — Spatial, Avatar, Voxel/SDF, Planet/WFC & `AudioWorklet` Rust WASM Crates (E1–E5):**
  - *Gate:* Legacy `src/cpp/{core,prng,audio}/*.cpp` retired; 100-avatar `prewarmRoster` `<150 ms`; chunk erosion `<5 ms`; `AudioWorklet` zero-allocation DSP verified.
- **Wave 13 — High-Leverage T13 Rules, Monte-Carlo EV, Psychosocial Graph, Gematria/Codex, VTT Tactics & Macro-Sim Crates (T1–T6):**
  - *Gate:* 100% bit-exact parity with canonical JS T13 rules (`T13Boons`, `T13TestRules`, `T13GeometryRuntime`, `T13PsychosocialStateMachine`, `T13PhysicalActionSpaces`); 3,899-Proficiency index `<2 ms`; 100k Monte-Carlo T13 test trials `<1.5 ms`; 1,000-NPC psychosocial tick `<0.3 ms`.

---

## §8. Wave 14 (Rust Client): High-Density VFX, Destruction & High-Res V-Tuber Portrait Pipeline
- **14.1 Unified Element-Chain Kernel (`element_chain.wgsl` + Rust):** Generalizes Wormhole tunnel splines, branching atmospheric/fantasy lightning, energy beams, ribbons, and harmonic tethers into a single GPU-driven curve/ribbon kernel supporting 100+ active chains per frame.
- **14.2 1M+ GPU Particle Fountain & Volumetric Pyro/Smoke:** Replaces JS particle pools and 2D flipbook fallbacks with indirect GPU particle buffers and coarse-grid Eulerian/FLIP volumetric smoke & fire simulation on Tier 0/1 and native `wgpu`.
- **14.3 FEM/Voronoi Brittle Fracture & Hull Crumpling:** Upgrades `MeshDamageDeformer.js` with precomputed Voronoi fracture cells and real-time plastic buckling on ship hulls, buildings, and asteroids.
- **14.4 High-Res Speaking & Emoting V-Tuber Portrait Rig:** Dedicated high-poly portrait rig with 52 ARKit blendshapes, real-time audio viseme lip-sync (coupled to `t13-wasm-audio-dsp`), eye saccades/blinks, and live Etching / Cel / Painterly portrait rendering.
