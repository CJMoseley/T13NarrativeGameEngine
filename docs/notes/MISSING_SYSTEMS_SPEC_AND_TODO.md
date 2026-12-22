# T13 Narrative Game Engine — Partially Implemented & Unimplemented Systems Specification and TODO (Waves 5–9)

This document catalogs **every partially implemented and unimplemented system** across the T13 Rulebook (`docs/rules/*.md`), the External Simulation Specifications (Parts 1, 2, 3-interface, 4, and 5), and the **Improved Render Engine Systems**, together with their exact engineering specifications and implementation checklists.

---

## Classification Summary

| Wave | Subsystem | Status | Authoritative Spec / Source |
| :--- | :--- | :--- | :--- |
| **5.1** | Legacy singletons (`t13ne-tests.js`, `t13ne-drama.js`, `t13ne-ordeals-core.js`) | `[Partially Implemented]` | `Proficiencies.md`, `Test-Value.md`, `Drama.md`, `Ordeal-Rounds.md` |
| **5.2** | Physical Action Spaces Boon math & tactical disengagement (`T13PhysicalActionSpaces.js`, `ActionSpace.js`) | `[Partially Implemented]` | `Action-Spaces.md` |
| **5.3** | 24 Facet Umbrals/Nimbeds/Edges/Glows/SL/FL, 54-Card Guide interpreter, full Lea/Bulmäs | `[Partially Implemented]` | `Annexes.md`, `Card-Guide*.md`, `Bulmas.md`, `The-Lea.md` |
| **5.4** | On-demand Rule Markdown Extractor (`RuleDocExtractor.js`) | `[Unimplemented]` | `docs/rules/*.md`, `data/json/rules/*.json` |
| **6.1** | Nightmare Zones 0–5 runtime (`T13NightmareZones.js`) | `[Unimplemented]` | Part 5 §12.4, `nightmareZones.json` |
| **6.2** | Extrovert/Introvert Hexagonal stress, 3–12 Facet Private Maps, Parasocial Dominion caps, 4×6 Clique edges, Underworld Annexes, Social Level auto-responses & Bystanders | `[Partially Implemented]` | Part 5 §12.1–12.3, `parasocialTypes.json`, `socialOrdealLevels.json` |
| **6.3** | Dynamic Embodiments (Stand-ins, Projections, Collapses, Secrecy), Hooked Payout Guard, Live Psychosocial→AI Coupling | `[Partially Implemented]` / `[Unimplemented]` | Part 5 §6, §8.3, §13.1 |
| **7.1** | Streaming Chunk-Level Erosion Deltas (`ChunkErosionStreamer.js`) & Road/Pad vs. River/Lake carve ordering | `[Partially Implemented]` | Part 1 §3, `PlanetSurfaceGenerator.js` |
| **7.2** | `A(t)` Cultural Lexicon Realizer & Body-Plan Architectural Affordances (`CulturalArtifactRealizer.js`) | `[Partially Implemented]` | Part 3 Interface, Part 4 §§2–3 |
| **7.3** | Bio-Voxel SVO, Chunked Greedy Mesher, Dual Contouring & Hybrid CSG/SDF Body Assembler | `[Unimplemented]` | Part 2 §3.C, §4.A |
| **8.1** | Concurrent 2-Bone/FABRIK IK, Bipedal/Theropod Counterbalance, PBD Soft-Body, Lorentz/Verlet Field Solvers & Async LOD Scheduler | `[Unimplemented]` | Part 2 §5, §6 |
| **8.2** | Deformable Cluster Partitioner, Skin-Aware BVH (`sBVH`), Brushstroke/Nanite Splatter & Neural Pose Surrogate | `[Unimplemented]` | Part 2 §5, §6, §7.B, §7.D |
| **8.3** | Executable 7-Node Pipeline Runtime, C-ABI 32B/64B/128B Structs & WASM Polyglot Interface + `preset_isometric_strategy` | `[Unimplemented]` | Part 2 §7.A–F, §8 |
| **9.1** | Live Three.js / WGSL Instanced 3D Gaussian Brushstroke & Volumetric Nanite Renderer (`GaussianSplatRenderer.js`) | `[Unimplemented]` | Part 2 §5, §7.C–E |
| **9.2** | Unified Surface Shading, WebGL2 MRT G-Buffer, 128B `MaterialUniformStruct` Exotic Shaders, 3-Cascade Shadows & Node 7 Neural Upscaler (`UnifiedRenderPipeline.js`) | `[Unimplemented]` | Part 2 §6, §7.A–F |
| **9.3** | Color-Preserving Ink-Outline Composite, Low-Res `540p/720p` Offscreen Targeting & Scene/ViewManager Integration | `[Partially Implemented]` | `CelShader.js`, `RenderStyleManager.js`, `PostProcessingManager.js`, `RenderBridge.js`, `PlanetaryRenderer.js`, `ViewManager.js` |

---

## Shared C-ABI Binary Memory Contract (Waves 8 & 9)

### `MaterialUniformStruct` (128 bytes, 16-byte aligned)
- `0..15` (`f32[4]`): `albedo` `[r, g, b, a]`
- `16..31` (`f32[4]`): `[metallic, roughness, subsurfaceScattering, refractiveIndex]`
- `32..47` (`f32[4]`): `[uDimorphism, cryoAlkaneOpacity, ferrofluidIridescence, mineralIceTranslucency]`
- `48..63` (`f32[4]`): `[lorentzEmission, brushstrokeScale, inkRimStrength, watercolorBleed]`
- `64..79` (`f32[4]`): `emissiveColor` `[r, g, b, intensity]`
- `80..95` (`u32[4]`): `[regimeCode, shadingModeCode, flags, materialId]`
- `96..127` (`f32[8]`): chemical phase & custom shader floats

### `DeformableClusterHeader` (64 bytes, 16-byte aligned)
- `0..19` (`u32[5]`): `cluster_id, vertex_offset, vertex_count, index_offset, index_count`
- `20..23` (`u16[2]`): `primary_bone_idx, secondary_bone_idx`
- `24..27` (`f32`): `max_skinning_error`
- `28..39` (`f32[3]`): `obb_center`
- `40..51` (`f32[3]`): `obb_extents`
- `52..63` (`u32[3]`): alignment padding to 64 bytes

### `SplatAttributeStruct` (64-byte aligned & 32-byte compact GPU wire view)
- **64-byte aligned:** `f32[3] position` @0, `f32 opacity` @12, `f32[4] rotation` @16, `f32[3] color_rgb` @32, `f32 sh1_luma` @44, `f32[2] scale` @48, `f32[2] tangent2d` @56.
- **32-byte compact:** `f32[3] position` @0, `u32 rgba8` @12, `u16[4] quatHalf` @16, `u16[2] scaleHalf` @24, `u32 flagsAndSH` @28.

---

## Wave 5: Partial T13 Rules, Action Spaces & Rulebook Extraction
- [x] **5.1** Legacy singletons (`t13ne-tests.js`, `t13ne-drama.js`, `t13ne-ordeals-core.js`): remove `Math.random()`, wire `getProficiencyDieSides` (`d4`/`d6`/`d8`/`d10`/`d12`), `doubleApplicable` proficiencies, Crisis `redeal`/`autosaveChronolith`/`annexing`, `unresolved` Crisis Stalemate, `getBoonSuperValue` Difficulty->Value, 9-tier `resolveNarrativeHazard`, `applyBreak`, and `1–3` Obstacle cards.
- [x] **5.2** `T13PhysicalActionSpaces.js` & `ActionSpace.js`: canonical `T13Boons` Open/Closed/Confined range & movement math (`105m -> 5 / Hip-Fire 17`, `J♦ -> 66m`, `CRAWL_CREEP` `15 -> 4`, `30 -> 7`), tactical Disengagement/Threat/Embraced resolvers.
- [x] **5.3** `T13AnnexRules.js`, `T13CardPlayRules.js`, `T13BulmasLea.js`: 24 Facet Umbrals, Nimbeds/Edges/Glows, SL/FL flavours, 54-card `evaluateCardGuideEffect`, and full Lea/Bulmäs scale shifts & compensation.
- [x] **5.4** `RuleDocExtractor.js`: on-demand Node Markdown rule parser merging with `data/json/rules/*.json` stubs.

## Wave 6: Nightmare Zones, Psychosocial Maps, Dynamic Embodiments & Live AI Coupling
- [x] **6.1** `T13NightmareZones.js`: Level 0–5 Nightmare Zones (`Relieved`..`Parasomnia` Nightmare Star), entry/exit Stress gates, Monster Facet spawning, Level 4 `>= 20m` awake lock, Level 5 sleepwalking & sleeper contagion.
- [x] **6.2** `t13ne-psychosocial-spaces.js`, `t13ne-social-ordeals.js`, `T13PsychosocialStateMachine.js`: Extrovert/Introvert Hexagonal Stress, 3–12 Facet `createPrivateGeometryMap`, `parasocialTypes.json` Dominion contact caps, 4×6 Clique edge styles + Venn overlaps, Underworld Descendant Annexes, `socialOrdealLevels.json` automatic responses & Bystanders.
- [x] **6.3** `t13ne-plots.js`, `t13ne-reasoning.js`, `T13NarrativeGenerator.js`: Embodiment secrecy, Stand-in/Projected/Collapsed Embodiments, Hooked-only Gain distribution, and live `PsychosocialStateMachine` cast-state prompt injection.

## Wave 7: Streaming Chunk Erosion, Cultural Realizer & Bio-Voxel/CSG Meshing
- [x] **7.1** `ChunkErosionStreamer.js` & `PlanetSurfaceGenerator.js`: deterministic LRU chunk thermal + D8 micro-erosion deltas decoupled from LOD, plus road/pad grading ordered *after* lake/river carving.
- [x] **7.2** `CulturalArtifactRealizer.js` & `BuildingGenerator.js`: `A(t)` phonology/lexicon realization + gravity/pressure/Gematria/body-plan architectural affordances.
- [x] **7.3** `BioVoxelSVOMesher.js`, `CSGSDFBodyAssembler.js`, `SurfaceSynth.js`: Sparse Voxel Octree (`0.01m–0.1m`), chunked Greedy Mesher, QEF/Hermite Dual Contouring, and typed-socket CSG/SDF body assembler with smooth `smin` & crisp chamfer booleans.

## Wave 8: Concurrent Kinematics, sBVH, C-ABI Buffers & 7-Node Runtime
- [x] **8.1** `ConcurrentKinematicPhysicsEngine.js` & `GaitSynthesizer.js`: 2-Bone/FABRIK IK, bipedal/theropod counterbalance, PBD soft-body clusters, Lorentz/Verlet field & ring-life solvers, and `NEAR`/`MID`/`FAR` async LOD scheduler.
- [x] **8.2** `DeformableClusterSplatterEngine.js`: 128–256 tri deformable cluster partitioner, Skin-Aware BVH (`sBVH`) dynamic OBB culling & compute skinning, SH-0/1 painterly/Nanite splatter, and 2-layer neural pose manifold surrogate.
- [x] **8.3** `PipelineNodeRuntime.js` & `PipelineGraphCompiler.js`: 64B/32B/128B C-ABI binary codecs, `t13_node_*` / `t13_compiler_*` interfaces, executable kernels for Nodes 1–7, zero-copy adapters, and `EXTENDED_PIPELINE_MANIFEST` (`preset_isometric_strategy`).

## Wave 9: Improved Render Engine Systems (Three.js / WebGL2 MRT / WGSL + GLSL)
- [x] **9.1** `GaussianSplatRenderer.js`: instanced 3D Gaussian `PAINTERLY_BRUSHSTROKE` & `VOLUMETRIC_GAUSSIAN_NANITE` renderer with depth sorting, SH-0/1 shading, and `0–150m` -> `150m+` LOD transition.
- [x] **9.2** `UnifiedRenderPipeline.js`: 4-mode surface shading (`DEFERRED_GBUFFER`, `DEFERRED_PBR_CASCADE_SHADOWS`, `FORWARD_SINGLE_PASS`, `VOLUMETRIC_COMPOSITING`), 128B `MaterialUniformStruct` exotic-regime & `uDimorphism` shaders, WebGL2 MRT G-Buffer, 3-cascade shadow splits, `540p/720p` internal resolution controller, and Node 7 Neural Upscaler (`ShaderPass` + CPU verification kernel).
- [x] **9.3** `CelShader.js`, `RenderStyleManager.js`, `PostProcessingManager.js`, `RenderBridge.js`, `PlanetaryRenderer.js`, `ViewManager.js`: color-preserving ink-outline composite pass, low-res offscreen targeting, 7-preset pipeline switching, and scene/planet integration.


## Wave 10: Unified Improved Node-Based Render Engine & Interactive Render Graph Studio
- [x] **10.1** C-ABI Wire Parity: aligned 128-byte `MaterialUniformStruct` across `PipelineGraphCompiler`, `UnifiedRenderPipeline`, `CelShader`, and `RenderStyleManager`; aligned 32-byte/64-byte `SplatAttributeStruct` across `PipelineNodeRuntime` and `GaussianSplatRenderer`; aligned `ISOMETRIC_STRATEGY_PRESET` slot bindings (`[1, 3, 4, 6]`).
- [x] **10.2** Real 7-Node DAG Kernels & Ring-Buffered Slot Pool: upgraded `PipelineNodeRuntime` with `TripleBufferedOctreeSlot` (Slot 2), `PipelineSlotPool` (Slots 0–5 + `SWAPCHAIN`), real Nodes 1–7 solvers/meshers/splatters/shaders/upscaler, and zero-copy adapters (`DIRECT_PBD_MESH_BIND`, `SBVH_PREAUTHORED_CLUSTER_STREAM`, `ZERO_COPY_PASSTHROUGH`).
- [x] **10.3** `NodeBasedRenderEngine` & Scene/ViewManager Integration: created `NodeBasedRenderEngine.js` with preset loading, custom graph compilation, dynamic `setNodeEnabled`/`rewireNode` with cycle rollback, and wired into `RenderStyleManager`, `PostProcessingManager`, `RenderBridge`, `PlanetaryRenderer`, and `ViewManager`.
- [x] **10.4** Workbench `RenderGraphEditorUI`: created `RenderGraphEditorUI.js` and embedded it in `UHPPEditorUI.js` with `GREEDY_MESH` and `DUAL_CONTOURING` surface options.
