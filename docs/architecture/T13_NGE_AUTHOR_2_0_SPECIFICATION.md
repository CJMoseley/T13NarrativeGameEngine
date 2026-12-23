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
| **`t13-physics`** | Unified **3D + 2D** deterministic physics: broadphase spatial hash/BVH, primitives/heightfield/mesh colliders, rigid bodies, CCD, raycasts/shapecasts, kinematic controller, 6-DOF vehicle/flight + spline-tube constraints + harmonic shield waves, joints/tethers/harpoons, portals, non-Euclidean pockets, `Bake` dynamic→static commitment | WASM + Native |
| **`t13-audio`** | Zero-alloc DSP graph: multi-bus mixer (`Master/Music/SFX/Ambience/Voice`) + reverb/delay/EQ/ducking, 3D spatializer + Doppler, **acoustic noise-propagation map** for AI hearing, parametric Foley/engine/weapon synths, adaptive just-intonation Mode composer, VoiceFX + RMS/viseme stream | `AudioWorklet` + `cpal` |
| **`t13-2d-gui`** | Dual-purpose **2D Secondary Engine** (layered tilemaps, sprite atlases, 2D camera/parallax/lights/particles, V-Tuber etching/cel portrait stage) & **Declarative GUI/HUD Engine** (flex/grid anchors, bars/dials/radial emote wheels/cards/inventory/minimap, reactive `bind:` paths, keyboard/gamepad focus nav) | WebGPU/Canvas2D + `wgpu` |
| **`t13-vm`** | **81-Opcode Deterministic Bytecode VM** (Elements/Modalities, Domains/Stack/Registers, LIFO/FIFO/Loops/Signals/Branches, Spatial Sensing [Proximity/Angle/Occlusion/Shapecast/Nav], Splat/Field/Vector-Domain, Physics/Joint/Portal/Pocket/Bake, World-State & Hardware Terminal Bridge) | WASM + Native |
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

## §7. Phased Implementation Roadmap (Waves 16–22)

- **Wave 16 — `t13-core-ecs`, `GameEngine.js` Decoupling & `.t13project.json`/`.scene.json` Runtime**
- **Wave 17 — Unified Rust Physics Engine (`crates/t13-physics`: 3D + 2D + 6-DOF/Spline-Tube/Shields/Joints/Portals/Bake)**
- **Wave 18 — Unified Rust Sound & Acoustic Ecology Engine (`crates/t13-audio`: Multi-Bus DSP, 3D Spatializer, Noise Map, Adaptive Mode Composer)**
- **Wave 19 — Unified 2D Secondary Engine & Declarative GUI/HUD Engine (`crates/t13-2d-gui` + `T13GuiEngine.js` + Visual HUD Designer)**
- **Wave 20 — 81-Opcode Spatial/Logic VM (`crates/t13-vm`), Celestial/Biorhythm Engine, Slime-Mold/Irregular-WFC & Sensory Lens Shaders**
- **Wave 21 — Author Mode 2.0 Studio (Viewport + Gizmos, Prefabs, Tag/Component Inspector, Input Map, Node Graph, PIE, New Game Wizard)**
- **Wave 22 — Wormhole Racers Migration to Minimal Game Package + 2D Mini-Game Proof + Local Verification Gate (before any `.io` push)**

---

## §8. Sovereign Local AI & Cognitive Extension — `T13-Grace` (Waves 23–27)

See [Local AI & Cognitive Architecture Specification](./LOCAL_AI_COGNITIVE_SPECIFICATION.md) for the full design. **`T13-Grace`** (informally called *"Grace"*) is **T13NGE's distinct sovereign Rust AI system**—not the standalone `Project-Grace` repo itself—combining `Project-Grace`'s 6-crate Rust spine with offline **Gemma 4 distillation** (`t13-grace-distill`, zero Gemma 4 at runtime), **`Phantasm`** narrative/Gematria ports (`T13AgenticGematria` harmonics wired to `t13-audio`/`T13ProceduralComposer`, `LoomGraphAnalytics`, and `.ng` DAGs), **`Project-Krait`**'s Director/Familiarizer/`t13-grace-imagination` (<5 MB Neural-CA 32×32 tiles & low-poly 3D mesh descriptors for Author Mode 2.0), **`DNGE`** Dual-Mode Latency, and **`Trivial-Scout`** OPFS/WebGPU browser delivery.

All `t13-grace-*` crates live in an **optional native Rust companion workspace** bridged via `t13-client-native` (`127.0.0.1:13130`) or `server/` (`localhost:5713`), keeping T13NGE's 14 core `crates/t13-*-wasm` modules strictly zero-external-dependency.
