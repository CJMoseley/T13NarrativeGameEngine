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
- [ ] **17.1** Core 3D + 2D broadphase spatial hash/BVH, primitive/heightfield/mesh colliders, rigid bodies, CCD, raycasts/shapecasts, and kinematic character controller.
- [ ] **17.2** Extract Wormhole Racers physics (`WormholeFlightController`, `WormholeCombatAndMotionEngine`, `ShieldWaveformPhysics`, `HarpoonLaunchController`) into generic `6-DOF vehicle/flight`, `spline-tube constraint`, `harmonic shield wave`, and `joint/tether/harpoon` solvers.
- [ ] **17.3** Support `Portal`, `Pocket` (non-Euclidean interior), `Lock`, and `Bake` (dynamic-to-static world commitment) primitives.
- [ ] **17.4** Retire overlapping JS physics engines (`BasicPhysicsEngine`, `AdvancedPhysicsEngine`, `HyperphysicsEngine`) behind the unified `t13_physics.wasm` + native adapter.

## Wave 18: Unified Rust Sound & Acoustic Ecology Engine (`crates/t13-audio`)
- [ ] **18.1** Zero-alloc multi-bus DSP mixer (`Master`, `Music`, `SFX`, `Ambience`, `Voice`) with reverb, delay, EQ, and sidechain ducking (`AudioWorklet` + `cpal` parity).
- [ ] **18.2** 3D spatializer (distance attenuation, stereo/HRTF panning, Doppler) + **acoustic noise-propagation map** emitting hearing events for AI ecology.
- [ ] **18.3** Parametric Foley/vehicle/weapon synth bank + adaptive just-intonation Mode composer reacting to T13 Tension / harmonic instability / combat state.
- [ ] **18.4** Integrate VoiceFX radio/species formant pipeline directly with `VTuberPortraitRig.stepFromAudio()`.

## Wave 19: Unified 2D Secondary Engine & Declarative GUI/HUD Engine (`crates/t13-2d-gui`)
- [ ] **19.1** 2D Secondary Engine: layered tilemaps, sprite/atlas animation, 2D camera/parallax, 2D lights/normal maps, 2D particles/element chains, and V-Tuber etching/cel portrait stage.
- [ ] **19.2** Declarative GUI/HUD Engine (`T13GuiEngine.js` + `.gui.json`): anchor/flex/grid layout, themeable widgets (`bar`, `dial`, `radial_wheel`, `card_hand`, `inventory_grid`, `minimap`, `dialogue_box`, `portrait_vtuber`), reactive `bind:` data paths, and keyboard/gamepad focus navigation.
- [ ] **19.3** Built-in reusable UI shells: Title, Pause, Save/Load, Settings, QuickPlay, Emote/Overwatch stance wheel.

## Wave 20: 81-Opcode Spatial/Logic VM, Celestial/Biorhythm Engine, Slime-Mold/Irregular-WFC & Sensory Shaders
- [ ] **20.1** `crates/t13-vm`: deterministic sandboxed 81-opcode bytecode VM (Elements/Modalities, Domains/Stack/Registers, Signals/Branches/Loops, Spatial Sensing, Splat/Field/Vector-Domain, Physics/Joint/Portal/Pocket/Bake, World-State & Hardware Terminal Bridge).
- [ ] **20.2** Celestial/Ephemeris Clock & non-branching Biorhythm Engine (`23/28/33/38/53`-day cycles, `7 * X^2` pool cap, Support/Shielding vs. 3-body Predation math, volatile Overcharge Breach Wound trigger).
- [ ] **20.3** Isomorphic scalar field `f(P)=d` + persistent `Delta-Buffer` + Slime-Mold pheromone/flow-field compute + Irregular Graph WFC (`Grid-Weight ∈ [0, 1]`) + Chronological History Passes (`Primordial → Medieval → Victorian`).
- [ ] **20.4** Boss-driven Map-Node Graph mutator, regional environmental signatures, disguised prop mimics, Fog-of-War & Multi-Spectrum Sensory Lens WGSL shaders (`Thermal-IR`, `Scent Trails`, `Aura Vision`, `Double-Shadow`, `No-Reflection`).

## Wave 21: Author Mode 2.0 Studio
- [ ] **21.1** New Game Wizard (3D Action/Racer, 3D Tactical/VTT, 2D Game/RPG, Visual Novel/Chronicle).
- [ ] **21.2** Scene Hierarchy + Live 2D/3D Viewport + Transform/Spline/Collider Gizmos + Prefab Browser + Play-in-Editor (PIE).
- [ ] **21.3** Visual 2D GUI/HUD Designer with drag-and-drop widgets, live `bind:` preview, and multi-aspect ratios.
- [ ] **21.4** Entity Origin, `u128` Tag Library & Component Module Inspector.
- [ ] **21.5** Visual `t13-vm` Node Graph Editor + Input Action Map Editor + Local Native Client Bridge Inspector (`127.0.0.1:13130`).

## Wave 22: Wormhole Racers Migration, 2D Mini-Game Proof & Local Verification Gate
- [ ] **22.1** Extract remaining Wormhole Racers systems into `T13 NGE` core crates (`t13-ai-sim`, `t13-net`, `t13-physics`, `t13-audio`, `t13-2d-gui`).
- [ ] **22.2** Shrink `games/wormhole-racers/` to a declarative Game Package (`game.manifest.json`, `scenes/*.scene.json`, `ui/*.gui.json`, `data/*.json`, `<500` lines of unique rules).
- [ ] **22.3** Build a minimal 2D top-down T13 mini-game purely in Author Mode 2.0 as proof of generality.
- [ ] **22.4** **Local Visual & Functional Sign-Off Gate:** Test both games locally on browser WebGPU/WebGL2 + native Rust client bridge before merging to `main` / `.io`.
