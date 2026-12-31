# T13 NGE Author 2.0 — Master Engine & Studio Specification

**Status:** Active Specification (Supersedes V1 `WEBGPU_RUST_WASM_SPECIFICATION.md`, archived in [`docs/archive/specs-v1/`](../archive/specs-v1/WEBGPU_RUST_WASM_SPECIFICATION.md))  
**Implementation Tracker:** [`docs/notes/AUTHOR_2_0_IMPLEMENTATION_TODO.md`](../notes/AUTHOR_2_0_IMPLEMENTATION_TODO.md)  
**Target Branch:** `feat/rust-wasm-hybrid` (Local-first verification required before any push to `main` / `.io`)

---

## §1. Architectural Vision, Namespace & Core Principles

**T13 NGE Author 2.0** transforms the T13 Narrative Game Engine from a narrative/TTRPG-first web workbench with bespoke game folders into a **general-purpose, Rust-first 2D/3D game engine and authoring studio** comparable in workflow to Unity, Unreal, and Godot—while preserving its unmatched T13 narrative, procedural worldbuilding, and systemic rules core.

### Non-Negotiable Engineering Principles
1. **Single Rust Core (`crates/t13-*`) under the `T13 NGE` Namespace:**
   - Core simulation, ECS, physics (2D + 3D), audio DSP, 2D/GUI layout, bytecode VM, procedural worldgen, AI, networking, and T13 rules compile cleanly from one Rust workspace to both:
     - **Browser Hybrid Target:** WebGPU (with automatic WebGL2 fallback) + `wasm32-unknown-unknown` WASM modules + `AudioWorklet`.
     - **Native Desktop Target:** `wgpu-native` (Vulkan / DirectX 12 / Metal) + `cpal` audio + native loopback bridge / Tauri v2 UI shell.
2. **Zero-Copy C-ABI & Structure-of-Arrays (SoA):**
   - Shared `#[repr(C, align(16))]` structs in `crates/t13-abi` (`TransformMatrix` 64B, `EntityPoseHeader` 32B, `SplatAttributeStruct` 64B, `MaterialUniformStruct` 128B) keep JS/WebGPU/Rust memory aligned with zero marshaling overhead.
3. **Strict Determinism:**
   - All simulation, physics, procgen, AI, and rules PRNG use seeded `Xoshiro256**` (never `Math.random()`).
4. **Canonical T13 Terminology & Zero Setting Contamination:**
   - Use **`"Mode"`** for musical key-sets (`"Scale"` strictly for T13 Scale); zero generic RPG `hp` / `XP`.
   - Core engine crates contain **zero game-specific names** (no Wormhole Racers, Dusk Guard, or Pardon Me Boys logic hardcoded in core).
5. **Local-First Validation Gate:**
   - All Author 2.0 waves are developed and visually/functionally verified **locally** (local Vite dev server + native Rust client bridge) before touching `main` or the live `.io` server.

---

## §2. Wormhole Racers Code Audit, Extraction & Core De-Hardcoding

Today **Wormhole Racers** spans **~950 KB across 41 JS/HTML files**. Roughly **90–95%** of that code is reusable engine functionality that belongs in the `T13 NGE` Rust core framework:

| Currently in `wormhole-racers` | Approx. Size | Target `T13 NGE` Subsystem |
| :--- | :---: | :--- |
| `WormholeFlightController.js`, `WormholeCombatAndMotionEngine.js`, `ShieldWaveformPhysics.js`, `HarpoonLaunchController.js` | 133 KB | `crates/t13-physics` (6-DOF vehicle/flight, spline-tube surface constraints, harmonic shield waves, projectiles, tethers/harpoons) |
| `main.js`, `sandbox.js`, `index.html`, `sandbox.html`, `QuickPlayController.js`, `PlayerCharacterGenerator.js` | 208 KB | `crates/t13-2d-gui` + declarative `.gui.json` HUD/menu shell + Title/Pause/Save/QuickPlay lifecycle |
| `ShipInteriorController.js`, `CrewStationsController.js`, `ShipDesignerController.js`, `DeepEngineeringSystem.js`, `ShipComponentWounds.js` | 117 KB | `crates/t13-core-ecs` + Modular Vehicle/Base Interior & Subsystem Component Pack (walkable interiors, multi-seat stations, power/heat/component wounds) |
| `WormholeCrewAI.js`, `WormholeRacingAI.js`, `AlternateFlightRacersAI.js`, `NeuralRacerPolicy.js`, `WormholeAIBehaviorWeights.js` | 87 KB | `crates/t13-ai-sim` (spline/flow-field steering, utility crew/companion AI, neural policy runner) |
| `StationEconomyController.js`, `CargoAndHitchingSystem.js`, `CampaignLoopController.js`, `LeagueDirectory.js`, `LeagueSimulatorController.js`, `GalacticWarDirector.js` | 125 KB | `crates/t13-ai-sim` Meta-Game Director (economy/shops/inventory, cargo/contracts, tournament/league brackets, background faction/war sim) |
| `WormholeRaceAudioEngine.js`, `IntroSoundtrackEngine.js` | 57 KB | `crates/t13-audio` (parametric Foley/vehicle synths, multi-stem adaptive Mode soundtrack) |
| `MultiplayerCrewRaceSync.js`, `MultiplayerLobbyController.js` | 44 KB | `crates/t13-net` (room lobby, authoritative/P2P delta snapshots, multi-crew shared-entity sync) |
| `WormholePsychosocialAdapter.js`, `WormholeSpeciesAdapter.js`, `RacingOrdealBridge.js`, `YarnTellerRegistry.js` | 79 KB | `crates/t13-rules` + Standard T13 Gameplay Bridges |
| `HyperspacePlaneEnvironment.js`, `WormholeWarpMonsters.js` | 29 KB | `crates/t13-world-procgen` + `SceneVFXManager` / `ElementChainSystem` |

### De-Hardcoding `GameEngine.js`
Move `ShipFactory`, `GalaxyGenerator`, `WormholeAmbiance`, and `playerShip` out of `src/t13ne/core/GameEngine.js` into an optional **`SpaceGenrePack`**, leaving `GameEngine` as a clean generic host over `t13-core-ecs`, `t13-physics`, `t13-audio`, `t13-2d-gui`, and `t13-vm`.

---

## §3. Cross-Genre Engine Requirements (From Reference Game Designs)

These three reference game concepts are **not** hardcoded into the engine; they serve as concrete stress-tests that prove Author 2.0 can build radically different genres with zero engine rewrites:

### 3.1 From *Wormhole Racers* (High-Speed 3D Action / Sim)
- 6-DOF vehicle/flight physics constrained to dynamic procedural spline-tubes.
- Harmonic energy shield wave-impulse math coupled to musical **Modes**.
- Multi-crew shared-entity interiors, component wounds, league/economy/war macro-simulation.

### 3.2 From *Pardon Me Boys* (1930s Squad Tactical ↔ First-Person On-Rails Horror)
- **Hybrid Camera & Turn-to-Real-Time Scheduler:** Seamless cut between top-down tactical planning and first-person on-rails execution, plus interrupt "body-summon" camera jumps when Overwatch triggers.
- **Fixed Real-Time Distance-to-Gait Scaling:** A turn spans a constant real-time duration; target waypoint distance automatically maps to gait speed (`sneak → walk → jog → run → sprint`) and exposure risk.
- **Fog-of-War & Multi-Floor Map-Node Graph Navigation:** Pathfinding through unexplored fog across connected floor/zone nodes (e.g., Mansion → Attic / Cellars → Crypts → Caverns).
- **Boss-Driven Regional Mutation & Disguised Mimics:** Active regional boss dynamically unlocks/seals graph nodes, applies environmental signature layers (fungal growth, glowing auras, creeping dampness), and lets interactable props (crates, barrels, corpses) roll as disguised ambush mimics.
- **Acoustic Cross-Faction AI Ecology:** Sound emission events propagate through the level, drawing roaming factions (e.g., undead) toward noise and living signatures so rival factions can organically clash.
- **Configurable Overwatch Trigger System & Emote-Wheel UI:** Reusable trigger predicates (`Hair Trigger`, `Confirm Targets 75%`, `Whites of Their Eyes 50%`, `Return Fire`, `Hold Fire`) and radial/emote-styled stance picker in `t13-2d-gui`.
- **Stun / Deadlock-Breaker Turn Logic:** Interrupted/injured actors skip a turn cycle; if all party actors are stunned simultaneously, one random stun lifts deterministically.

### 3.3 From *The Dusk Guard* & *Biorhythm Engine V2.0* (Systemic Monster-Hunting, Ephemeris & Procedural Worlds)
- **Universal Origin + `u128` Tag Bitmask + Typed Data-Component ECS:**
  - Immutable Origin Class (`Biological`, `Reanimated`, `Animated`, `Transformed`, `Spiritual`, `Primordial`, `Elemental`, `Extra-Systemic`, `Anomalous`, `Memetic`, `Hyperdimensional`, `Umbral`, `Abstract-Mathematical`, `Parasitic`).
  - Zero-branch boolean `u128` Tag Library (Sensory/Tells, Nutritional, Vulnerability/Ineffective—meaning *can harm/bypass*, never arbitrary `10x` multipliers—Anatomy, Resolution, Constraint, Trigger).
  - Typed Data Components (`Signature`, `Transformation`, `Presence`, `Counter`, `CombatStats`).
- **Information Asymmetry & Multi-Spectrum Sensory Lens Shaders:**
  - Role/equipment-gated rendering passes exposing `Thermal-IR`, `Scent Trails`, `Aura Vision`, `Double-Shadow`, and `No-Reflection` tells that are invisible to standard sight.
- **Deterministic Celestial / Ephemeris Clock & Non-Branching Biorhythm Engine:**
  - Local horizon diurnal arcs ("Up" logic), weekday Regnant Planet, Chaldean planetary hours.
  - 5-Element (`Earth`, `Water`, `Air`, `Fire`, `Aether`) prime-period biorhythms (`23, 28, 33, 38, 53` days), quadratic pool cap `7 * X^2`, parental Support/Shielding (`Fire → Earth → Water → Air → Fire`), 3-body-only Predation math:
    `Result = (Base + Support) - (K * (1 - Shielded) * GrandchildBase)` where `K = 1` iff active element count == `3`.
  - Volatile Overcharge Breach: any overflow above `7 * X^2` triggers a domain-specific Wound.
- **Isomorphic Single-Seed World Pipeline:**
  - One scalar field `f(P) = d` + persistent `Delta-Buffer` (felled trees, dug tunnels, player structures).
  - **Slime-Mold Pheromone/Flow-Field Compute:** Produces compaction/road maps (`Trade Scent`), vegetation suppression (`1 / Density`), soot darkening, and AI cost-field navigation without baking traditional NavMeshes.
  - **Irregular Graph Wave Function Collapse (WFC):** Non-grid spiderweb/Voronoi plots with meso/micro hierarchy and `Grid-Weight ∈ [0, 1]` (`0.0` organic medieval ↔ `1.0` orthogonal industrial).
  - **Chronological History Passes:** Sequential `Pass A (Primordial) → Pass B (Medieval) → Pass C (Victorian)` stored in the SVO.
- **81-Opcode Sandboxed Spatial/Logic VM (`t13-vm`):**
  - Unifies visual scripting, procedural magic/sigils, Overwatch predicates, and world-event logic without arbitrary JS eval.

---

## §4. Unified Rust Core Framework (`crates/t13-*`)

| Crate | Purpose & Key Responsibilities | Dual Targets |
| :--- | :--- | :--- |
| **`t13-abi`** | Shared `#[repr(C, align(16))]` structs (32B/64B/128B), `Xoshiro256ss` PRNG, `fnv1a64` | WASM + Native |
| **`t13-core-ecs`** | Generational `Entity` allocator, Origin enum, `u128` Tag Bitmask, typed Component Storage, `.scene.json`/`.prefab.json` serializer, fixed-timestep + hybrid turn/real-time scheduler | WASM + Native |
| **`t13-physics`** | Unified **3D + 2D** deterministic physics: broadphase spatial hash/BVH, primitives/heightfield/mesh colliders, rigid bodies (`rigid_body.rs`), CCD, raycasts/shapecasts, kinematic controller, 6-DOF vehicle/flight + spline-tube constraints + harmonic shield waves, joints/tethers/harpoons, portals, non-Euclidean pockets, `Bake` dynamic→static commitment, **universal Lorentzian $\text{Cl}_{1,3}$ field engine & user-corrected 24-Facet physics bridge** ([`SPEC_T13_CL13_PHYSICS_ENGINE.md`](./SPEC_T13_CL13_PHYSICS_ENGINE.md)), and **sub-stepped XPBD cloth/strand/soft-body, PBF/MLS-MPM & Voronoi fracture** ([`SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md`](./SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md) §3) | WASM + Native |
| **`t13-animation`** | Zero-dep **Dual-Quaternion & Mat4 skinning**, hierarchical ASM & 1D/2D blend trees (`.t13anim.json`), Rust IK/FABRIK/Gait/Lorentz-Verlet, **Bio-socket auto-rigger**, **Ship/Prop mechanical `.t13rig.json` articulation** + breakaway wounds, **PD-driven semi-rigid / active ragdoll & inertialized ragdoll-to-animation recovery**, anim events, and live **bone collision capsules** for XPBD cloth/strands ([`SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md`](./SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md) §2) | WASM + Native |
| **`t13-vfx-sim`** *(upgrades `t13-vfx-portrait-wasm`)* | GPU-indirect declarative particle/ribbon/mesh/splat pipeline (`.t13vfx.json`, `Tier 0/1/2` budgets), curl noise & **live $\text{Cl}_{1,3}$ field advection**, sparse 3D Eulerian pyro/smoke (`Phoenix`/`Miasma`/`Fury`/`Quiet`), PBF/MLS-MPM fluid/granular compute, and deterministic Voronoi fracture handoff ([`SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md`](./SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md) §3) | WebGPU + `wgpu` + WASM |
| **`t13-audio`** | Zero-alloc DSP graph: multi-bus mixer (`Master/Music/SFX/Ambience/Voice`) + reverb/delay/EQ/ducking, 3D spatializer + Doppler, **acoustic noise-propagation map** for AI hearing, parametric Foley/engine/weapon synths, adaptive just-intonation Mode composer, VoiceFX + RMS/viseme stream, **`GraceVoice` neural `H+N` / micro-vocoder synthesis (`.gele` `timbre_vec64` speaker hot-swap) & Oobleck-distilled Foley/ambience** ([`SPEC_GRACE_V09.md`](./SPEC_GRACE_V09.md) §9) | `AudioWorklet` + `cpal` |
| **`t13-2d-gui`** | Dual-purpose **2D Secondary Engine** (layered tilemaps, sprite atlases, 2D camera/parallax/lights/particles, V-Tuber etching/cel portrait stage) & **Declarative GUI/HUD Engine** (flex/grid anchors, bars/dials/radial emote wheels/cards/inventory/minimap, reactive `bind:` paths, keyboard/gamepad focus nav) | WebGPU/Canvas2D + `wgpu` |
| **`t13-vm`** | **81-Opcode Deterministic Bytecode VM** (Elements/Modalities, Domains/Stack/Registers, LIFO/FIFO/Loops/Signals/Branches, Spatial Sensing [Proximity/Angle/Occlusion/Shapecast/Nav], Splat/Field/Vector-Domain, Physics/Joint/Portal/Pocket/Bake, World-State & Hardware Terminal Bridge) — deterministic compilation target for **`.scenescript.json` timelines and `.t13s` T13-Script** ([`SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md`](./SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md) §1) | WASM + Native |
| **`t13-world-procgen`** | Consolidates `t13-engine-planet-wfc`, `t13-engine-voxel-sdf`, `t13-engine-avatar` + adds Isomorphic Scalar Field/Delta-Buffer, Slime-Mold flow-field, Irregular Graph WFC, Chronological History Passes, Boss-driven Map-Node Graph mutator, & Celestial/Biorhythm Ephemeris Clock | WASM + Native |
| **`t13-ai-sim`** | Acoustic/sensory cross-faction ecology, flow-field/spline steering, utility/crew/companion AI, neural policy runner, economy/cargo/league/war macro-director | WASM + Native |
| **`t13-net`** | Room lobby, authoritative/P2P snapshot delta sync, multi-crew shared-entity sync, role-redacted information-asymmetry filter | WASM + Native |
| **`t13-rules`** | Canonical T13 rules (upgrades `t13-rules-wasm`: Boons, 54-card shoe MC, 512×24 Psychosocial, 3,899-Proficiency bitset, Gematria, Action Spaces) | WASM + Native |
| **`t13-render` / `t13-client-native`** | Shared `shaders/wgsl/*.wgsl` 7-node pipeline + Multi-Spectrum Sensory Lens & Fog-of-War shaders + native `wgpu` desktop client & loopback bridge | WebGPU + Native |

### §4.1A Universal Temporal & Time-Slicing Bridge (`TemporalOrchestrator` in `crates/t13-core-ecs`)

#### Current V1 Baseline (Why Unification Is Needed)
In V1, real-time↔turn-based and rhythm timing live in four separate places:
- `T13SimulationBridge.js` — pure event translator (physics impulse, thermal load, dissonance → T13 Stakes / `WOUND_LEVELS` 1–6 / Stress on `T13CueBus`). Does **not** measure Ordeal Rounds or pace actor speeds.
- `RacingOrdealBridge.js` — idempotent game-specific adapter dispatching `Ordeal:Start` / `Ordeal:AdvanceRound` / `Ordeal:Resolve` / `Wound:Apply` / `Hitch:Evaluate` into `T13Session`.
- `WormholeFlightController._cardCadenceSec` (default `0.5s`) — local silent-ordeal card-draw timer scaling `driveCadenceFactor`.
- `WormholeFlightController.rhythmBeatPhase` — standalone modulo clock (`gTime % (60 / relayBpm)`, ±`0.11s` window) granting a `+45` velocity impulse on a rising action press during the beat window. It is **not** tied to T13 turn/initiative sequencing.

#### Unified Author 2.0 Design: One Clock, Five Temporal Modes
`TemporalOrchestrator` owns a single deterministic **Ordeal Round / Stage / Initiative** clock inside `crates/t13-core-ecs` so NPCs and player characters always share the same movement and action budget appropriate to their initiative, Ordeal type, and active ruleset:

| Mode | Active Clock Behavior | Typical Games / Ordeal Types |
| :--- | :--- | :--- |
| **`STRICT_TURN`** | `timeScale = 0` between actor actions; discrete T13 Ordeal Round/Stage steps advance strictly in initiative order. | Classic VTT, Social Ordeals, Card Spreads |
| **`HYBRID_TIME_SLICED`** | Real-time execution runs for a fixed slice duration `T_slice` per turn/round. Waypoint distance scales actor gait (`sneak → walk → jog → run → sprint`) so every actor finishes within the slice; NPCs are capped to the same initiative-scaled action budget as players. | *Pardon Me Boys* (top-down plan → FP on-rails slice) |
| **`CONTINUOUS_INITIATIVE_PACED`** | World runs continuously, but every actor's `actionCooldown` / `cadenceWindow` is derived directly from T13 Initiative / Boon rank (e.g., `SilentOrdealPool` draw cadence). | *The Dusk Guard* (real-time hunt/vigil), open-space combat |
| **`RHYTHM_QUANTIZED_TURN`** | Continuous clock where each actor's turn window phase-locks to a musical/relay beat clock (`bpmSource`). Acting inside `±windowSec` executes an **on-time synchronized turn** (rewarding a Rhythm Boost / harmonic bonus). | *Wormhole Racers* |
| **`FREE_FORM`** | Traditional real-time play with no forced background turn loop. A T13 Turn / Action Slice is dynamically **allocated on demand** the moment an actor initiates an action, governing wind-up/attack charging, active frames, recovery, and cooldowns via canonical Sway Durations. | Real-time action RPGs, exploration, free-form combat |

#### Canonical Sway Duration Quantization Ladder (`sway_durations.json`)
Because the fixed-timestep engine runs at deterministic clock rates (`60 Hz` / `120 Hz`), **all temporal limits** (attack charge times, cooldowns, buff/debuff durations, Overwatch windows, beat windows, and celestial triggers) quantize to exact integer tick counts mapped from `src/t13ne/data/json/sway/sway_durations.json`:

| Chi Tier | Canonical `Extend_Duration` | Quantization Role in `TemporalOrchestrator` | Dual `Limit_Duration` Ceiling |
| :---: | :--- | :--- | :--- |
| **0** | Instant | 1 fixed simulation tick (`1/60s` or `1/120s`) | Forever |
| **1** | An Action / Ordeal Phase | On-demand `FREE_FORM` action slice (charge / active / recovery) | A Millennia |
| **2** | Seconds / Ordeal Stage | Short cooldowns, beat windows, Stun/Stage durations | A Century |
| **3** | Ordeal Round | Full tactical Round / `HYBRID_TIME_SLICED` `T_slice` | A Decade |
| **4** | A Moment (3 Rounds) | Multi-round lingering effects, burns, overwatch holds | A Year |
| **5–11** | `<5 min` to `<16 hr` / Scenes | Scene-scoped conditions, vigils, scouting phases | 6 Months → 8 Weeks |
| **12–15** | Until Dawn / Dusk / Noon / Midnight | Celestial/Ephemeris Clock anchor transitions | 7 Weeks → 4 Weeks |
| **16+** | Lunar Phase / Days | Campaign, biorhythm (`23/28/33/38/53`-day), & colonial cycles | 21 Days → 3 Days |

#### Opt-In Rhythm Quantization Contract
Each Scene / Ordeal Type declares a single declarative block in `.scene.json` (defaulting to disabled):
```json
{
  "temporalMode": "RHYTHM_QUANTIZED_TURN",
  "rhythmQuantization": {
    "enabled": true,
    "bpmSource": "song_or_relay_bpm",
    "windowSec": 0.11,
    "onSyncHook": "vm:rhythm_boost_impulse"
  }
}
```
- When `enabled: true` (*Wormhole Racers*), pressing a rising action inside the actor's quantized beat window triggers the turn action with a synchronized bonus via `t13-vm` / `t13-physics`.
- When `enabled: false` (*Pardon Me Boys*, *The Dusk Guard*, VTT), beat-window bonuses are completely inert while the exact same `TemporalOrchestrator` clock still drives Round/Stage progression, NPC initiative pacing, and action budgets.

#### Mid-Slice Interrupt & Overwatch Preemption
- Any `t13-vm` trigger (Overwatch, Snapfire, Reaction, Wound Stun) can request `TemporalOrchestrator.preempt(actorId, reason)`:
  - Pauses or dilates `timeScale` cleanly inside the fixed-timestep loop.
  - Evaluates the trigger predicate deterministically.
  - Optionally summons camera/input focus into the reacting actor before resuming or ending the interrupted slice (and lifting one random stun deterministically if all party actors are stunned simultaneously).

### §4.1B Universal Sovereign $\text{Cl}_{1,3}$ Physics, 24-Facet Bridge & Rigid-Body Core (Waves 17.11–17.13)
`crates/t13-physics` provides a zero-external-dependency pure-Rust Lorentzian $\text{Cl}_{1,3}$ field engine (`cl13.rs`, `diag(-1,+1,+1,+1)`), the user-corrected 12-conjugate-pair 24-Facet physics bridge (`Inertia`=inertial mass, `Zeal`=acceleration, `Gossamer`=force [not gravity], `Burden`=contextual material load [not mass], `Wyrd`=axiomatic [not light cones], `Fury`/`Quiet`=noise vs. stillness, `Phoenix`/`Miasma`=fire/heat/consumption vs. entropy/decay, `Dominion`/`Yonder`=volumes/groups vs. distance/separation, `Key`/`Enigma`=informational vs. lack of information, `Nature`/`Craft`=unguided evolution vs. guided adaptation, `Orthodox`/`Heresy`=fidelity vs. anomaly/spoofing, `Virtue`/`Sin`=energy vs. matter, `Awe`/`Jeer`=emission vs. reflection), and a pure-Rust rigid-body core (`rigid_body.rs`: `Quat`, `Sphere`/`BoxObb`/`Capsule`, `BvhBroadphase`, sequential-impulse + sleeping). See [`SPEC_T13_CL13_PHYSICS_ENGINE.md`](./SPEC_T13_CL13_PHYSICS_ENGINE.md).

### §4.2 Internal Scene Scripting, T13-Script & Deterministic Timeline Director (Wave 29)
Three synchronized authoring surfaces — declarative 10-track **`.scenescript.json`** timelines, sandboxed Lua/GDScript-adjacent **`.t13s` T13-Script** (zero `eval()`), and an expanded **`VmNodeGraphEditor` + scrubbable Timeline** — compile deterministically into **`t13-vm` bytecode** quantized to `TemporalOrchestrator` + `sway_durations.json` ticks (replacing legacy `setTimeout` stubs in `DynamicScene.js`), including live `GraceBeatTrack` hot-swaps and lossless bidirectional `T13ChronicleFormatter.js` export (`script`, `screenplay`, `novelization`, `diegetic`, `summary`, `newstory`). See [`SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md`](./SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md) §1.

### §4.3 Unified Pure-Rust Animation, Semi-Rigid Ragdoll & Multi-Domain Rigging (`crates/t13-animation`, Wave 28)
Consolidates JS-only animation solvers (`ConcurrentKinematicPhysicsEngine.js`, `AnimationBlender.js`, `GaitSynthesizer.js`) into pure-Rust **`crates/t13-animation`** with Dual-Quaternion/Mat4 skinning, hierarchical ASM & 1D/2D blend trees (`.t13anim.json`), automatic **Bio-socket-to-skeleton compilation** (`CSGSDFBodyAssembler`), **hard-surface mechanical rigging (`.t13rig.json`)** for ships/props with breakaway wound detachment, **PD-driven semi-rigid / active ragdoll (`physicalityWeight ∈ [0, 1]`) with 4-stage zero-pop inertialized ragdoll-to-animation recovery**, frame-accurate animation events, and live bone collision capsules exported to XPBD cloth/strands. See [`SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md`](./SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md) §2.

### §4.4 Modern Cloth, Strand, GPU Particle & Continuum Simulation Pipeline (Wave 31)
Upgrades the stub compute shaders (`kinematics_pbd_field.wgsl`, `particle_pyro_sim.wgsl`) and 1,024-cap `t13-vfx-portrait-wasm` into a split **deterministic-gameplay vs. visual-LOD** simulation pipeline: sub-stepped **XPBD cloth (stretch/bend/LRA/tearing/bone-capsule & self-collision), Cosserat 1D strands/hair/cables & Neo-Hookean soft bodies** (`xpbd.rs` / `xpbd_cloth_strand.wgsl`), GPU-indirect **`.t13vfx.json` particles/ribbons/meshes/Gaussian-splat plumes** advected by curl noise and live $\text{Cl}_{1,3}$ fields (`particle_gpu_sim.wgsl`), **sparse 3D Eulerian pyro/smoke** (`Phoenix`/`Miasma`/`Fury`/`Quiet`), **PBF/MLS-MPM fluids & granulars**, and deterministic **Voronoi fracture** feeding `rigid_body.rs`. See [`SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md`](./SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md) §3.

---

## §5. Author Mode 2.0 Studio Specification

Author Mode 2.0 upgrades `t13ne-workbench.js` into a unified local studio over `.t13project.json` Game Packages:
1. **New Game Wizard:** Templates for *3D Action / Racer*, *3D Tactical / VTT*, *2D Game / RPG*, and *Visual Novel / Chronicle*.
2. **Scene Hierarchy & Live 2D/3D Viewport:** Drag/drop entity tree, Translate/Rotate/Scale/Spline/Collider gizmos, Fog-of-War & Sensory Lens preview toggles, Prefab browser.
3. **Play-in-Editor (PIE):** Instant Run / Pause / Single-Step / Revert snapshot without leaving the editor.
4. **Visual 2D GUI & HUD Designer:** Drag-and-drop declarative widgets (`bar`, `dial`, `radial_wheel`, `card_hand`, `portrait_vtuber`, `minimap`, `dialogue_box`, `inventory_grid`) with live `bind:` expressions and 16:9 / ultrawide / mobile preview.
5. **Origin, `u128` Tag & Component Inspector:** Checkbox-driven monster/vehicle/prop/mimic authoring with live `t13-core-ecs` validation.
6. **Visual `t13-vm` Node Graph Editor:** Author Overwatch triggers, Sigil spells, quest hooks, and state transitions visually, compiled straight to `t13-vm` bytecode.
7. **Input Action Map Editor:** Rebindable actions for Keyboard, Mouse, Gamepad, and HOTAS.
8. **Local Client Bridge & One-Click Export:** Connects to `t13-client-native --serve-bridge 13130` for native desktop testing and packages web or native releases only after local sign-off.

### §5.1 Game Directory CRUD, Composable Genre/Era Packs, Canonical Scope Tags & 7-Axis Schema
- **Game Directory CRUD (`src/t13ne/modules/systems/t13ne-game.js`):** Full `createGame`, `updateGame`, `deleteGame`, `duplicateGame`, `listGamesByGenre` / `Era` / `Scope`, and `.t13project.json` v2 `exportProjectManifest` / `importProjectManifest`. `Core` games (`type === 'Core'`, `scope === 'omni'`) are immutable unless explicitly unlocked.
- **Canonical Scope Tags (`src/t13ne/data/tagging/scopes.json` → `T13_SCOPE_TAGS` & `t13-core-ecs`):** All 10 canonical scopes (`0=dev`, `1=omni`, `2=limited`, `3=ref`, `4=multi`, `5=game`, `6=verse`, `7=location`, `8=plot`, `9=private`) enforced at both the ECS query layer (`t13_ecs_query_scoped`) and JS visibility layer (`isScopeAccessible`), including hiding `dev` from exports, restricting `ref` to Referee/Author, and supporting nested `locationChain` inheritance.
- **Composable Genre & Era Packs (`src/t13ne/packs/GenrePackRegistry.js`):** `composeGenrePacks(genreSlugs, eraSlugs, scopeSlugs)` merges any omniversal genre mash (`core`, `science-fiction`, `sports`, `war`, `horror`, `fantasy`, `science-fantasy`, `weird`, `crime`, `historical`) with era profiles (`swayPotencyDefault`, `gridWeight`, `techTier`). `GameEngine` uses this to conditionally load `SpaceGenrePack` systems (`ShipFactory`, `ProceduralComponentGenerator`).
- **7-Axis Game Configuration:** Combines the **4 canonical Tabletop Axes** (`Types-of-Games.json`: `narrative`, `simulationist`, `tactical`, `creative`) with **3 Video-Game Axes** (`temporalMode`, `presentation`, `controlLoop`) alongside `gameTypes.json` container types and `gamePlayTypes.json` play emphases.

### §5.2 Unified Model, VFX & Cloth Studio with Grace-in-the-Loop Co-Builder (Wave 30)
Unifies the four siloed makers (`AvatarModelMaker`, `ShipAssembler`/`ShipyardScene`, `UHPPPropBuilder`/`t13-engine-voxel-sdf`, and `CSGSDFBodyAssembler`/`BioVoxelSVOMesher`) under one portable declarative **`.t13model.json`** schema (with embedded `.t13rig.json`, `.t13anim.json`, `.t13sim.json`, `.t13vfx.json`, auto-fitted `t13-physics` colliders/CoM/inertia/$\text{Cl}_{1,3}$ coupling, and `T13PatternRegistry` / `.gele` bindings) inside a single Author Mode 2.0 workbench. **Three-Tier Sovereignty & External Hook Policy:** **Only Grace** runs live internally by default — synthesizing 3D geometry/parts and 2D/UV PBR textures natively via pure-Rust **`Spatial3D`** (articulated part-graphs + `3×64×64` Triplane / `VecSet` implicit SDFs meshed via `t13-engine-voxel-sdf`) and **`Visual`** (KAN UV coordinate fields + Neural-CA + 4-step micro-flow) lobes. ComfyUI, Ollama, and local offline media **may** be used offline in `ai-grace/training/` to train Grace ([`SPEC_GRACE_V09.md`](./SPEC_GRACE_V09.md) §8–§9). Optional, disabled-by-default **`ExternalProviderRegistry`** hooks (`claude`, `ollama`, `openai`, `gemini`, `comfyui_external`, `external_tts`) exist for users who explicitly opt in, never as a default. See [`SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md`](./SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md) §4.

---

## §6. Minimal Game Package Structure (Proof of Generality)

```text
games/wormhole-racers/
├── game.manifest.json              # Engine version, enabled packs (SpacePack, T13Core), input map, render/audio presets
├── scenes/
│   ├── title.scene.json
│   ├── station_hub.scene.json
│   ├── wormhole_track.scene.json
│   └── hyperspace.scene.json
├── ui/
│   ├── cockpit_hud.gui.json
│   ├── engineer_console.gui.json
│   └── league_standings.gui.json
├── data/
│   ├── wormhole-racers-catalog.package.json
│   ├── wormhole-racers-tech-tree.json
│   └── story-packs/*.json
└── rules/
    └── wormhole_rules.js           # ~300–500 lines: song-mode instability, harmonic boost curve, league scoring
```

---

## §7. Phased Implementation Roadmap (Waves 16–32)

- **Wave 16 — `t13-core-ecs`, `GameEngine.js` Decoupling & `.t13project.json`/`.scene.json` Runtime**
- **Wave 17 — Unified Rust Physics Engine (`crates/t13-physics`: 3D + 2D + 6-DOF/Spline-Tube/Shields/Joints/Portals/Bake + Waves 17.11–17.13 Lorentzian $\text{Cl}_{1,3}$, 24-Facet Bridge & Pure-Rust Rigid-Body Core)**
- **Wave 18 — Unified Rust Sound & Acoustic Ecology Engine (`crates/t13-audio`: Multi-Bus DSP, 3D Spatializer, Noise Map, Adaptive Mode Composer)**
- **Wave 19 — Unified 2D Secondary Engine & Declarative GUI/HUD Engine (`crates/t13-2d-gui` + `T13GuiEngine.js` + Visual HUD Designer)**
- **Wave 20 — 81-Opcode Spatial/Logic VM (`crates/t13-vm`), Celestial/Biorhythm Engine, Slime-Mold/Irregular-WFC & Sensory Lens Shaders**
- **Wave 21 — Author Mode 2.0 Studio (Viewport + Gizmos, Prefabs, Tag/Component Inspector, Input Map, Node Graph, PIE, New Game Wizard)**
- **Wave 22 — Wormhole Racers Migration to Minimal Game Package + 2D Mini-Game Proof + Local Verification Gate (before any `.io` push)**
- **Waves 23–27 — `T13-Grace` v2 / v0.9 Sovereign Local AI (8-Crate Rust Workspace, Tri-Stream MOSS, Reversible `Cl(4,0)` Rotors, Bicameral Sleep, `CliffordJepaPredictor` & OPFS/WebGPU Delivery)**
- **Wave 28 — Unified Pure-Rust Animation, Semi-Rigid Ragdoll & Multi-Domain Rigging (`crates/t13-animation`: Dual-Quat Skinning, ASM/Blend-Trees, IK/FABRIK/Gait/Lorentz-Verlet, Bio-Socket Auto-Rigger, Ship/Prop `.t13rig.json`, PD Active Ragdoll & Inertialized Recovery, Bone Capsules)**
- **Wave 29 — Internal Scene Scripting, `.t13s` T13-Script & Deterministic Timeline Director (`.scenescript.json`, `t13-vm` + `TemporalOrchestrator`, Upgraded `SceneDirector`/`DynamicScene`, Expanded `VmNodeGraphEditor`, Chronicle Sync)**
- **Wave 30 — Unified `.t13model.json` Studio & Grace-in-the-Loop Co-Builder (4-Maker Unification, Zero-ComfyUI Native `Spatial3D` & `Visual` Lobes, Engineering Critic Self-Repair, `.gele` Pattern Binding)**
- **Wave 31 — Modern Cloth, Strand, GPU Particle & Continuum Simulation Pipeline (`xpbd.rs`, `xpbd_cloth_strand.wgsl`, `.t13vfx.json` + `particle_gpu_sim.wgsl`, Sparse 3D Pyro, PBF/MLS-MPM Fluids/Granulars & Voronoi Fracture)**
- **Wave 32 — `GraceVoice` & Native `Audio` Lobe, Offline MP3/Video Multimodal Training & Opt-In `ExternalProviderRegistry` (`.gele` `timbre_vec64`, 15-viseme stream, T13 `Mode` / `.asd` / `Oobleck` 64D VAE distillation, Foley/camera/motion priors, default-OFF external hooks)**

---

## §8. Sovereign Local AI & Cognitive Extension — `T13-Grace` (Waves 23–27)

See [Local AI & Cognitive Architecture Specification](./LOCAL_AI_COGNITIVE_SPECIFICATION.md) and [Grace v0.9 Architecture Specification](./SPEC_GRACE_V09.md) for the full design. **`T13-Grace`** (informally called *"Grace"*) is **T13NGE's distinct sovereign Rust AI system**—not the standalone `Project-Grace` repo itself—combining `Project-Grace`'s 8-crate Rust spine with offline **Gemma 4 + polyglot council distillation** (`t13-grace-distill`, zero teacher LLM at runtime), v0.9 **Tri-Stream MOSS** (raw bytes + 28D FFT/wavelet/cepstrum/LZ77 + growable tokens), **reversible `Cl(4,0)` rotor coupling**, **Bicameral Sleep**, **`DeterministicAnchorKind`**, **`Phantasm`** narrative/Gematria ports (`T13AgenticGematria` harmonics wired to `t13-audio`/`T13ProceduralComposer`, `LoomGraphAnalytics`, and `.ng` DAGs), **`Project-Krait`**'s Director/Familiarizer/`t13-grace-imagination` (<5 MB Neural-CA 32×32 tiles & low-poly 3D mesh descriptors for Author Mode 2.0), **`DNGE`** Dual-Mode Latency, and **`Trivial-Scout`** OPFS/WebGPU browser delivery. Grace integrates directly into Author Mode 2.0 via **`GraceBeatTrack`** scene scripting (`.t13s` / `.scenescript.json`) and the **Model, Rig, Cloth & VFX Co-Builder Studio** using native pure-Rust **`Spatial3D`**, **`Visual`**, and **`Audio`** (`GraceVoice`) lobes. ComfyUI, Ollama, and local offline media may be used offline to train Grace, while **only Grace** runs live internally by default; optional external hooks (`ExternalProviderRegistry` for Claude, Ollama, ComfyUI, etc.) remain strictly disabled unless explicitly enabled by the user ([`SPEC_GRACE_V09.md`](./SPEC_GRACE_V09.md) §8–§9).

All `t13-grace-*` crates live in an **optional native Rust companion workspace** bridged via `t13-client-native` (`127.0.0.1:13130`) or `server/` (`localhost:5713`), keeping T13NGE's 14 core `crates/t13-*-wasm` modules strictly zero-external-dependency.
