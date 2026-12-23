# T13 NGE Author 2.0 — Implementation TODO (Waves 16–22)

> Master Specification: [`docs/architecture/T13_NGE_AUTHOR_2_0_SPECIFICATION.md`](../architecture/T13_NGE_AUTHOR_2_0_SPECIFICATION.md)  
> Archived V1 Specs & Completed Waves 1–15: [`docs/archive/specs-v1/`](../archive/specs-v1/SPEC_IMPLEMENTATION_TODO.md)  
> **Gate Rule:** All testing happens **locally** (local Vite dev server + `t13-client-native` bridge). Do NOT push to `main` / `.io` until local visual and functional review passes.

---

## Wave 16: `t13-core-ecs`, `GameEngine.js` Decoupling & Game Package Runtime
- [x] **16.1** Create `crates/t13-core-ecs`: generational `Entity` pool (4,096 entities), immutable Origin enum (14 classes), canonical `Scope` (`0..=9` from `scopes.json`), `u128` Tag Bitmask, `t13_ecs_query_scoped`, and `T13CoreEcsWasmBridge`.
- [x] **16.2** Implement universal `TemporalOrchestrator` bridge in `crates/t13-core-ecs`: all 5 temporal modes (`STRICT_TURN`, `HYBRID_TIME_SLICED`, `CONTINUOUS_INITIATIVE_PACED`, `RHYTHM_QUANTIZED_TURN`, `FREE_FORM`), canonical `sway_durations.json` tick quantization ladder (`t13_sway_chi_to_ticks`), distance-to-gait scaling (`t13_distance_to_gait`), opt-in `rhythmQuantization` (`t13_rhythm_window_check`), and stun deadlock-breaker (`t13_temporal_resolve_stun_deadlock`).
- [x] **16.3** Decouple sci-fi defaults (`ShipFactory`, `ProceduralComponentGenerator`) in `src/t13ne/core/GameEngine.js` behind composable `GenrePackRegistry.js` (`composeGenrePacks` + canonical `T13_SCOPE_TAGS` / `ERA_PROFILES` / 7-Axis schema).
- [x] **16.4** Upgrade `T13NE_Game` with Author 2.0 Game Directory CRUD (`updateGame`, `deleteGame`, `duplicateGame`, `listGamesByGenre`/`Era`/`Scope`), Core immutability guard, and `.t13project.json` v2 manifest export/import.

## Wave 17: Unified Rust Physics Engine (`crates/t13-physics`: 3D + 2D)
- [x] **17.1** Core 3D + 2D rigid bodies, pairwise sphere/circle collisions, raycasts, shapecasts, and kinematic controller (`crates/t13-physics` → `t13_physics.wasm`).
- [x] **17.2** Generic `6-DOF vehicle/flight`, `spline-tube wall constraint`, `harmonic shield wave` response, and `tether/harpoon` spring solvers.
- [x] **17.3** `Lock`, `Bake` (dynamic-to-static commitment), `Portal`, and `Pocket` (non-Euclidean interior scale) primitives.
- [x] **17.4** `UnifiedRustPhysicsEngine.js` adapter extending `PhysicsEngine` (wired into `T13PhysicsWasmBridge` & `WasmManager.getPipelineWasmBindings().physics`; legacy JS physics retained for compatibility).
- [x] **17.5** Soft-Body XPBD & elastic/plastic deformation (`t13_soft_step_xpbd`, `t13_soft_add_constraint`).
- [x] **17.6** Articulated Ragdoll solver with bone-length & cone-angle joint limits (`t13_ragdoll_add_joint`, `t13_ragdoll_step`).
- [x] **17.7** Inverse Kinematics: analytical 2-Bone IK (`t13_ik_solve_two_bone`) & multi-joint FABRIK (`t13_ik_solve_fabrik`).
- [x] **17.8** Neuro-Muscle Force-Based Kinematics: Hill-type muscle + PD reflex torque + metabolic fatigue (`t13_muscle_step_batch`).
- [x] **17.9** Water & Fluid Physics: Archimedes buoyancy + hydrodynamic drag + 32×32 shallow-water wave PDE (`t13_fluid_apply_buoyancy`, `t13_water_step_waves`).
- [x] **17.10** Light Transport & Optics: Fresnel-Schlick (+TIR), Snell refraction, Beer-Lambert attenuation & shadowed 3D irradiance probe (`t13_optics_sample_irradiance`).

## Wave 18: Unified Rust Sound & Acoustic Ecology Engine (`crates/t13-audio`)
- [x] **18.1** Fourier / `.asd` additive sampler, real DFT spectral analyzer & wavetable playback (`t13_audio_fourier_bake`, `t13_audio_fourier_analyze_dft`, `t13_audio_fourier_sample_block`).
- [x] **18.2** Full-3D head-tracked dual-ear binaural spatializer with ITD delay lines, **vertical pinna elevation EQ**, Doppler shift & `t13_audio_set_listener_head`.
- [x] **18.3** Multi-bus stereo mixer (`Music`/`SFX`/`Ambience`/`Voice`) with Voice sidechain ducking, comb reverb & soft-clip limiter (`t13_audio_mix_buses_stereo`).
- [x] **18.4** Acoustic noise-propagation map for AI hearing ecology + adaptive just-intonation Mode composer + VoiceFX formant/RMS bridge into `VTuberPortraitRig` (`UnifiedRustAudioEngine.js`).

## Wave 19: Unified 2D Secondary Engine & Declarative GUI/HUD Engine (`crates/t13-2d-gui`)
- [x] **19.1** 2D Secondary Engine: layered tilemaps, sprite/atlas animation, 2D camera/parallax, 2D lights/normal maps, 2D particles/element chains, and V-Tuber etching/cel portrait stage (`t13_2d_step_sprites_and_cull`, `t13_2d_tilemap_visible_bounds`).
- [x] **19.2** Declarative GUI/HUD Engine (`T13GuiAnd2DEngine.js` + `.gui.json`): dual adaptive named box-model layout + node-based modifier API (`on_reveal`, `on_hide`, `wobble`, `shake`, `glitch`, `pulse`, `attachShaderFilter`), reactive `bind:` data paths, and keyboard/gamepad focus navigation.
- [x] **19.3** Built-in reusable UI shells (`GUI_SHELL_PRESETS`): Title, Pause, Save/Load, Settings, QuickPlay, Emote/Overwatch stance wheel, and Cockpit HUD.

## Wave 20: 81-Opcode Spatial/Logic VM, Universal AI Probes/A*/Flow-Field, Cycle/Ephemeris, Field/WFC & Sensory Shaders
- [x] **20.1** `crates/t13-vm` (`t13_vm.wasm`): deterministic Turing-complete 81-opcode bytecode VM (`0..=80`), universal AI positional sensory ray probes + MLP forward pass, weighted Grid A*, weighted 3D Graph A*, and Dijkstra Flow-Field (`T13UniversalSolvers.js`).
- [x] **20.2** Universal Multi-Cycle Ephemeris & Coupled-Oscillator Pool Solver (with declarative `FIVE_ELEMENT_BIORHYTHM` `23/28/33/38/53`-day & `TIDAL_LUNAR` presets, `poolCoeff * X^poolExp` cap, interference/predation trigger, overcharge breach, diurnal altitude & Chaldean planetary hours).
- [x] **20.3** Isomorphic scalar field `f(P)=d` + persistent `Delta-Buffer` + Slime-Mold chemotaxis/compaction + Irregular Graph WFC (`gridWeight ∈ [0, 1]`) + generic `runChronologicalPasses` (`THREE_ERA_SETTLEMENT` preset).
- [x] **20.4** Dynamic Graph Mutator (`mutateRegion`), Multi-Spectrum Signature/Disguise Mimic evaluator (`SENSORY_CHANNEL_BITS`), and exported `sensory_lens_composite.wgsl` + `fog_of_war_visibility.wgsl` WGSL compute shaders.

## Wave 21: Author Mode 2.0 Studio
- [x] **21.1** New Game Wizard (`NewGameWizard.js`: 3D Action/Racer, 3D Tactical/VTT, 2D Game/RPG, Visual Novel/Chronicle templates generating v2 `.t13project.json` manifests).
- [x] **21.2** Scene Hierarchy + Prefab Browser + Transform/Spline/Collider Gizmos + Undo/Redo + Fog-of-War/Sensory overlays + Play-in-Editor (PIE) snapshot/revert (`SceneStudioController.js`).
- [x] **21.3** Visual 2D GUI/HUD Designer (`VisualGuiDesignerController.js`): widget palette, live `bind:` preview, node modifiers/shader filters, and multi-aspect ratios via `t13_2d_gui.wasm`.
- [x] **21.4** Entity Origin, `u128` Tag Library & Component Module Inspector (`EntityTagInspectorController.js`) with Origin immutability guard and live `t13_core_ecs.wasm` sync.
- [x] **21.5** Visual `t13-vm` Node Graph Compiler (`VmNodeGraphEditor`), Input Action Map Editor (`InputActionMapEditor`), Local Native Client Bridge Inspector (`NativeClientBridgeInspector`), and `author-studio.html` shell.

## Wave 22: Wormhole Racers Migration, 2D Mini-Game Proof & Local Verification Gate
- [x] **22.1** Extract generic AI steering/macro-director and delta-net/role-redaction/lobby primitives into `crates/t13-ai-sim` (`t13_ai_sim.wasm`) and `crates/t13-net` (`t13_net.wasm`). (14 WASM crates total.)
- [x] **22.2** Upgrade `games/wormhole-racers/` to a declarative v2 Game Package (`game.manifest.json`, `scenes/wormhole_track.scene.json`, `ui/cockpit_hud.gui.json`, `rules/wormhole_rules.js` < 100 lines with repair/gunner WIP stubs) and fix key-shift instant ejection on standard raceways.
- [x] **22.3** Build minimal 2D top-down T13 mini-game proof (`games/t13-2d-vigil-proto/`) purely on Author 2.0 primitives (`t13-core-ecs`, `t13-physics`, `t13-2d-gui`, `t13-vm` A* & Sensory Lens).
- [ ] **22.4** **Local Visual & Functional Sign-Off Gate:** Hold on `feat/rust-wasm-hybrid` — test both games & `author-studio.html` locally before merging to `main` / `.io` (see `docs/notes/LOCAL_VERIFICATION_GATE.md`).
