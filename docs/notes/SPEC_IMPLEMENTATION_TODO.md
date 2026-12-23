# T13 Narrative Game Engine — Specification Implementation Todo List

Generated from the four companion specifications in `updated_external_specs/`:
1. **Part 1:** Universal Planetary Simulation Model Specification
2. **Part 2:** Biosphere, Morphology & Animation Simulation Specification
3. **Part 4:** Colonial Divergence, Cultural Drift & Galactic History Simulation Specification
4. **Part 5:** T13NE System & Workbench Inconsistencies (Companion Note)

---

## Wave 1: Part 5 — Critical Runtime Crashes, Rule-Inversion Bugs & Core Consistency Fixes

- [x] **1.1 `t13ne-reasoning.js` (§7 Rules of the Loom & Reasoning Engine):**
  - Rename internal `this.loomRules` to `this.narrativePrinciples` (disambiguating from `t13ne-narrative-weaving.js` structural invariants) with a compatibility getter.
  - Implement 4-Tier Loom Rule Hierarchy (Tier 1 Override 4.0–5.0, Tier 2 Primary Dynamic 3.0, Tier 3 Structural Baseline 2.0, Tier 4 Pacing & Continuity 1.0).
  - Add `TAPESTRY_PROFILES` and `resolveRuleWeights(tapestryProfile, validOverrides)` validating override keys.
  - Fix `evaluateNarrative()` template interpolation (`${proposedEvent}` and weighted rule list).
  - Replace hardcoded escalation bias in `suggestNextBeat()` with beat-type aware pacing (`Weft` vs `Warp`, Tension level, Tapestry profile).
- [x] **1.2 `t13ne-npc.js` (§11 & §13 NPCController & CharacterTraitProjector):**
  - Fix `_getIChingAdvice()` `TypeError` crash (`behaviorBiases = null` -> safe default `{ biases: {} }`).
  - Export `CharacterTraitProjector` with dirty-flag memoization across `'minimal'`, `'standard'`, and `'referee'` tiers and normalized 6-field behavioral grammar.
  - Update `NPCController.getAIProfile(options)` to merge `promptProjection`, live `psychosocialState`, and `interlocutorImpression`.
- [x] **1.3 `t13ne-social-ordeals.js` & `T13PsychosocialStateMachine.js` (§12 & §13 Psychosocial Ordeals & State Machine):**
  - Fix `Suggested_Facets` comma-separated string indexing bug (`"Awe"` instead of `"A"`).
  - Add `resolveSocialAction()` updating both `target.impressions` and `actor.reactions` plus 3-scene sustained ≥2 delta First Impression replacement.
  - Fix `transferStress()` to use the target's actual Facet and Boon instead of `'Generic'` / `13`.
  - Add `applyTopologicalPsychDefence()` and expand `applyPsychologicalDefence()` to cover all 20 canonical defences.
  - Export `calculatePsychosocialMoveDifficulty(mode, stance, spaceStats, ownerStats)` implementing all 9 `PsychosocialDifficulties.json` formulas.
  - Add emotional `momentum` / `currentDirection` resistance & decay, locked-node handling, and co-occupancy contagion in `T13PsychosocialStateMachine.applyStimulus()`.
- [x] **1.4 `t13ne-stress.js` (§11 Shock & Strain Mechanics):**
  - Store `boon` and `diceStr` on `stressState[dieId]`.
  - Fix `rollShock()` to roll the actual Boon Die (not hardcoded `1d6`) and evaluate `Minimum`, `Maximum`, `Over Stress`, `Odd`, `Even` against true die bounds.
  - Add `isShockLocked(character)`, `relieveShockWithTwistChi()`, and `relieveShockViaUnconsciousness()`.
- [x] **1.5 `t13ne-boon.js`, `T13TestRules.js`, `t13ne-pacts.js` (§9 & §10 Cooperative Values, Value Tests & Crowd/Horde):**
  - Add `T13Boons.combineCooperativeValues(entries, options)` (`1× Super-Value` adhoc cap, `2× Super-Value` horde cap, O(1) `{ boon, scale, count }` batching), `calculateReducedBoonSum()`, and `calculateMonsterFacetValue()`.
  - Export `resolveValueTest()` in `T13TestRules.js` (direct comparison, `d100` strict `<`, cross-suit/Yin-Yang/doubles/multiples/Gematria Failure Levels).
  - Export `CrowdHordeEntity` (`Dominion` Incarna, pooled Facet Boons, `Monster Pool` grow/split/scatter).
- [x] **1.6 `t13ne-tension.js`, `t13ne-plots.js`, `T13SessionDramaCards.js` (§8 Tension Scale, Hierarchical Pull, Multi-Slot Embodiments & Conflict Totals):**
  - Add `toSuspense11()` / `toTension6()` and `propagatePlotPull(node, options)` (true 2-delta pull + Referee Break veto).
  - Fix `generatePlotOutline()` `plot.Rank || plot.PlotRank` reference.
  - Upgrade `T13Plot.hookCharacter()` and `attachEmbodiment()` for multi-slot `Hidden`/`Pulled`/`Pushed`/`External` embodiments without overwriting dual-side hooks.
  - Upgrade `T13Plot.getConflictTotal()` to compute `reducedBoonTotal` via `T13Boons.getBoonValue` + `getBoonReduced`.
  - Separate `decayYarn()` from Tension `applyAutoDecay()`, and upgrade `pushOpposedCharacters()` from log-only stub to structured encounter pairing.
  - Fix `Drama:Configure` in `T13SessionDramaCards.js` to not truncate `tensionLevel` at `6`.
- [x] **1.7 `t13ne-sway.js`, `T13Tapestry.js`, `t13ne-tests.js` (§10 Tao-Sway, Mutable Tapestry, 0-Proficiency Ordeals & Hybrid Card/Dice):**
  - Export `TaoSwayManager` (Yin/Yang dual pools, 2:1 blind fallback, conversions).
  - Export `MutableTapestryGraph` (reconfigurable Anti-Facet pairings, Yin/Yang polarities, I-Ching changing-line transitions).
  - Export `calculateOrdealDrawAllowance()` (0-Proficiency Score-to-Draw gating + pool overflow) and `resolveHybridCardDiceTest()`.
- [x] **1.8 `T13SessionRules.js` (§9 & §12 Session Engine Commands):**
  - Register `Test:Value`, `Test:Assist`, `Social:Action`, and `Psychosocial:Stimulus`.

---

## Wave 2: Part 1 — Universal Planetary Simulation Model

- [x] **2.1 Regime-First Planetary Synthesis:** Deterministic world seed, macro descriptors, and regime tags (`terrestrial_hydro`, `cryo_alkane`, `molten_silicate`, `tidally_locked_eyeball`, `gas_giant_envelope`, `airless_body`, `ring_system`).
- [x] **2.2 Configurable Stellar Parameters:** Spectral class, luminosity, age, configurable `[Fe/H]` metallicity, and interplanetary transit/communication lag `tau`.
- [x] **2.3 Crustal Relief Modes:** Active plate-tectonic spherical Voronoi/dual-mesh vs. stagnant-lid, airless crater saturation, tidal/icy lineaments, and molten-silicate cooling tiles.
- [x] **2.4 Coupled Hydrology & Erosion:** Fluid selection (`H2O`, `CH4/C2H6`, `NH3`, silicate lava), thermal slumping, and hydraulic advection.
- [x] **2.5 Exported Requirement Vector & Epochal Catastrophe Log:** Read-only contract (`surface_gravity_g`, `pressure_and_oxidizer`, `active_solvent & temp_band`, `magnetic_field_and_uv`, `regime_tags`, `epochal_events`).

---

## Wave 3: Part 2 — Biosphere, Morphology, Animation & Pipeline Graph Compiler

- [x] **3.1 Exotic Biosphere Regimes & 4-Tier System Guarantee:** Support all 8 regimes (including Mineralized Ice Pressure-Shells, Diamond-Shell Electrostatic Cells, Piezoelectric Superconducting Ring Life) and 4-tier fallback.
- [x] **3.2 T13 Lea/Bulmäs Adaptive Radiation & Offline FEM Veto:** Niche shuffling, epochal catastrophe bottlenecks, homology/vestigial inheritance, controlled chimerical splicing, and FEM stress/buckling veto.
- [x] **3.3 Procedural Dimorphism & Inverse Bind Synchronization:** `g ∈ [-1, 1]` orthogonal sub-channels (`skel_ratio`, `torso_volume`, `limb_mass`, `craniofacial`, `larynx_neck`), `j_rest(g, seed)` + `IBM` recalculation, and midpoint corrective shapes.
- [x] **3.4 `PipelineGraphCompiler` & Manifest Presets:** Zod-validated JSON manifest schema, 6 engine presets, topological cycle validation, binary config serialization, and shader permutation fallback rules.

---

## Wave 4: Part 4 — Colonial Divergence, Cultural Drift & Galactic History

- [x] **4.1 Coupled Cultural State Vector:** `T(t)` (Tapestry + mutable Anti-Facet/polarity), `H(t)` (Gematria/Harmonics), and `A(t)` segmented into Surface/Environmental, Institutional/Legal, and Imported/Immigrant inertia bands.
- [x] **4.2 Founder-Effect Snapshot & Internal Drift:** `A_colony(t0) = A_parent(t0) + epsilon_sample` with transit lag `tau` and archaic preservation.
- [x] **4.3 Indigenous Substrate & Absorbed-Colony Mixing:** Weighted convex blend `A_new = (1 - alpha - beta) * A_colonizer + alpha * A_substrate + beta * A_absorbed`.
- [x] **4.4 Post-Contact Convergence & Trade-Lingua Persistence:** `Delta A_i = kappa * F_ij * (A_j - A_i)`, dominant-standard gravity, creolization, and Dissonant Gematria rebound.
- [x] **4.5 Event-Driven Galactic Scaling:** Macro-event stepping, hierarchical Pact rollup, and seed + delta persistence.


---

## Wave 5: Partial T13 Rules, Action Spaces & Rulebook Extraction

- [x] **5.1 Legacy Singletons Rulebook Parity (`t13ne-tests.js`, `t13ne-drama.js`, `t13ne-ordeals-core.js`)**
- [x] **5.2 Canonical Physical Action Spaces Boon Math & Tactical Disengagement (`T13PhysicalActionSpaces.js`, `ActionSpace.js`)**
- [x] **5.3 24 Facet Umbrals/Nimbeds/SL-FL, 54-Card Guide Interpreter & Full Lea/Bulmäs (`T13AnnexRules.js`, `T13CardPlayRules.js`, `T13BulmasLea.js`)**
- [x] **5.4 On-Demand Rule Markdown Extractor (`RuleDocExtractor.js`)**

## Wave 6: Nightmare Zones, Psychosocial Maps, Dynamic Embodiments & Live AI Coupling

- [x] **6.1 Nightmare Zones 0–5 Runtime (`T13NightmareZones.js`)**
- [x] **6.2 Extrovert/Introvert Stress, 3–12 Facet Private Maps, Parasocial Caps, 4×6 Clique Edges, Underworld Annexes & Social Level Responses**
- [x] **6.3 Dynamic Embodiments (Stand-Ins, Projections, Collapses, Secrecy), Hooked Gain Guard & Live Psychosocial→AI Coupling**

## Wave 7: Streaming Chunk Erosion, Cultural Realizer & Bio-Voxel/CSG Meshing

- [x] **7.1 Streaming Chunk-Level Erosion Deltas (`ChunkErosionStreamer.js`) & Road/Pad vs. River/Lake Carve Ordering**
- [x] **7.2 `A(t)` Cultural Lexicon Realizer & Body-Plan Architectural Affordances (`CulturalArtifactRealizer.js`, `BuildingGenerator.js`)**
- [x] **7.3 Bio-Voxel SVO, Chunked Greedy Mesher, Dual Contouring & Hybrid CSG/SDF Body Assembler (`BioVoxelSVOMesher.js`, `CSGSDFBodyAssembler.js`, `SurfaceSynth.js`)**

## Wave 8: Concurrent Kinematics, sBVH, C-ABI Buffers & 7-Node Runtime

- [x] **8.1 Concurrent 2-Bone/FABRIK IK, Bipedal/Theropod Counterbalance, PBD Soft-Body, Lorentz/Verlet Field Solvers & Async LOD Scheduler**
- [x] **8.2 Deformable Cluster Partitioner, Skin-Aware BVH (`sBVH`), Brushstroke/Nanite Splatter & Neural Pose Surrogate**
- [x] **8.3 Executable 7-Node Pipeline Runtime, C-ABI 32B/64B/128B Structs & WASM Polyglot Interface + `preset_isometric_strategy`**

## Wave 9: Improved Render Engine Systems

- [x] **9.1 Instanced 3D Gaussian Brushstroke & Volumetric Nanite Renderer (`GaussianSplatRenderer.js`)**
- [x] **9.2 Unified Surface Shading, WebGL2 MRT G-Buffer, 128B `MaterialUniformStruct` Shaders, 3-Cascade Shadows & Node 7 Neural Upscaler (`UnifiedRenderPipeline.js`)**
- [x] **9.3 Color-Preserving Ink-Outline Composite, Low-Res Offscreen Targeting & `CelShader`/`RenderStyleManager`/`PostProcessingManager`/`RenderBridge`/`PlanetaryRenderer`/`ViewManager` Integration**


## Wave 10: Unified Improved Node-Based Render Engine & Interactive Render Graph Studio
- [x] **10.1** C-ABI 128B `MaterialUniformStruct` & 32B/64B `SplatAttributeStruct` wire parity.
- [x] **10.2** Real 7-Node DAG kernels & `PipelineSlotPool` with `TripleBufferedOctreeSlot` & zero-copy adapters.
- [x] **10.3** `NodeBasedRenderEngine` orchestrator & `RenderStyleManager` / `PostProcessingManager` / `RenderBridge` / `PlanetaryRenderer` / `ViewManager` integration.
- [x] **10.4** `RenderGraphEditorUI` & `UHPPEditorUI` integration.


## Wave 11: WebGPU Backend, `OffscreenCanvas` Render Worker, WGSL Compute & WebNN Node 7
> Specification: `docs/architecture/WEBGPU_RUST_WASM_SPECIFICATION.md` (§§2–3)
- [x] **11.1** `WebGPURenderBackend.js`: 4-tier capability negotiation (`WEBGPU_ULTIMATE`, `WEBGPU_COMPUTE`, `WEBGL2_MRT_WASM`, `WEBGL2_FORWARD_LITE`) + `OffscreenCanvas` Render Worker (`WebGPURenderWorker.js`).
- [x] **11.2** WGSL Compute Kernels W1–W3: `wormhole_wall.wgsl` (12D Perlin + 32-ship waves), `kinematics_pbd_field.wgsl` (Nodes 1–2), `sbvh_cull.wgsl` (`subgroup` compaction + DQS + `drawIndexedIndirect`).
- [x] **11.3** WGSL Compute & Render Kernels W4–W6: `splat_radix_sort.wgsl` + `splat_raster.wgsl` (Node 5), `surface_gbuffer.wgsl` (Node 6 `f16` 4-MRT + `GPURenderBundle`), and Node 7 WebNN `MLTensor` zero-copy / `shader-f16` temporal upscaler (`WebGPUComputeKernels.js`).

## Wave 12: Spatial, Avatar, Voxel/SDF, Planet/WFC & Audio Rust WASM SIMD Crates (E1–E5)
> Specification: `docs/architecture/WEBGPU_RUST_WASM_SPECIFICATION.md` (§4, §6)
- [x] **12.1** Workspace `crates/t13-abi` + `t13-engine-dod` (E1, 65,536 SoA instances + frustum/sphere cull, wired into `DODInstancePool.js`) & `t13-engine-avatar` (E2, tube tessellation, 5-channel dimorphism + 4×4 IBM inversion, shelf UV packer, seam-safe clamped brush).
- [x] **12.2** `t13-engine-voxel-sdf` (E3, Morton 64-tree SVO, `smin`/chamferUnion, capsule voxelizer, Greedy Mesher & Dual Contouring) & `t13-engine-planet-wfc` (E4, `u64` bitset WFC + D8 hydraulic/thermal chunk erosion).
- [x] **12.3** `t13-engine-audio-dsp` (E5, zero-alloc `AudioWorklet`-safe Mode synth, Euclidean rhythm & VoiceFX radio filter) + `npm run wasm:build` (`scripts/build_rust_wasm.mjs`) & `WasmManager.initializeRust()` / `getPipelineWasmBindings()`.

## Wave 13: High-Leverage T13 Rules, Combinatorics, Graph & Macro-Sim Rust WASM Crates (T1–T6)
> Specification: `docs/architecture/WEBGPU_RUST_WASM_SPECIFICATION.md` (§5)
- [x] **13.1** `t13-rules-wasm` (T1, bit-exact canonical Boon Value/Super-Value/Reduced, batch `combineCooperativeValues` wired into `T13Boons.attachRustWasm`, `Xoshiro256**` Monte-Carlo EV & 54-card multi-deck shoe MC) & (T3, 3,899-Proficiency bitset query table + dual-reduction Gematria).
- [x] **13.2** `t13-rules-wasm` (T2, 512-actor × 24-Facet Psychosocial contagion & Nightmare Zone stepper with locked-facet bitmasks) & (T4, 3D VTT heightfield LOS + canonical T13 tactical space range envelope).
- [x] **13.3** `t13-rules-wasm` (T5, Colonial Drift + Galactic convergence stepper + Loom plot pull) & (T6, FNV-1a `stateHash64` + zero-copy role-redacted session delta compactor).


## Wave 11C: Earth Spectral Grading, Fantasy Magic/Lightning, Superset Element-Chains, Fountains, 3-Tier Explosions & Damage Deformation
- [x] **11C.1** Explicit `earth` / `earth_daylight` / `earth_golden_hour` / `earth_twilight` presets & `ATMOSPHERIC_LIGHTNING_SPECTRA.earth` + 8 `FANTASY_MAGIC_PALETTES` (`RenderEngineSettings.js`).
- [x] **11C.2** Superset `ElementChainSystem.js` (`lightning_branch`, `magic_arc`, `energy_beam`, `ribbon`, `flexible_tube`, `chain_links`).
- [x] **11C.3** `VFXFountainAndExplosionSystem.js` (6 fountain presets, `createGlowHaloMaterial`, 3-tier `sprite_sheet_2d` / `hybrid_particles_glow` / `volumetric_splat_sim` explosions) & `MeshDamageDeformer.js`.

## Wave 14 (Rust Client): High-Density VFX, Destruction & High-Res Portrait / V-Tuber Pipeline
> Specification: `docs/architecture/WEBGPU_RUST_WASM_SPECIFICATION.md` (§7)
- [x] **14.1** Rust/WGSL Unified Element-Chain Kernel (`t13_vfx_portrait_wasm` + `element_chain_compute` WGSL).
- [x] **14.2** Rust/WGSL Particle Fountain & Pyro Simulation Kernel (`t13_vfx_portrait_wasm` + `particle_pyro_sim` WGSL).
- [x] **14.3** Rust Mesh Fracture / Dent Impact Deformer (`t13_mesh_fracture_impact`).
- [x] **14.4** High-Resolution Portrait & Speaking/Emoting V-Tuber Avatar Rig (`VTuberPortraitRig.js`, ARKit 52-blendshape weights via `t13_vtuber_viseme_step`, switchable `etching_engraving` / `cel_cartoon` / `painterly` modes).

## Wave 15 (Native Rust Client): Desktop Bridge, Installers & `.io` Server Download Links
- [x] **15.1** Extract shared WGSL kernels from `WebGPUComputeKernels.js` into standalone `shaders/wgsl/*.wgsl` + `manifest.json` (`npm run wgsl:export`).
- [x] **15.2** Native desktop client core (`crates/t13-client-native`): `--info`, `--self-test`, `--verify-assets`, and loopback HTTP JSON bridge (`--serve-bridge 13130`), compiled cleanly with `npm run client:build:native` (ready for optional `wgpu`/`winit`/Tauri v2 GUI shell).
- [x] **15.3** Cross-platform desktop packaging & CI workflow (`scripts/package_native_client.mjs` with SHA-256 checksums + `.github/workflows/build-native-client.yml` matrix for Windows, macOS, Linux).
- [x] **15.4** `.io` Server Client Installation Links: OS-aware desktop client download cards and `public/data/client-releases.json` manifest added to `index.html`.
