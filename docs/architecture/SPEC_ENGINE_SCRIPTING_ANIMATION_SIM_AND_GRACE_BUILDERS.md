# T13 NGE Author 2.0 — Scene Scripting, Unified Animation, Simulation & Grace Co-Builder Specification

> **Status:** Active Specification (Waves 28–32)
> **Extends:** [`T13_NGE_AUTHOR_2_0_SPECIFICATION.md`](./T13_NGE_AUTHOR_2_0_SPECIFICATION.md) | [`SPEC_T13_CL13_PHYSICS_ENGINE.md`](./SPEC_T13_CL13_PHYSICS_ENGINE.md) | [`SPEC_GRACE_V09.md`](./SPEC_GRACE_V09.md)
> **Core Invariants:** Pure-Rust zero-external-dependency engine crates (`cdylib` + `rlib`), strict determinism (`Xoshiro256**`, zero `Math.random()`, zero `setTimeout`), zero game-specific hardcoding, canonical T13 terminology (`Mode` for music, `Scale` for T13 Scale, zero `HP`/`XP`), gender-neutral `Grace` (`they`/`their`).

---

## §1. Internal Scene Scripting, T13-Script DSL & Deterministic Timeline Director (Wave 29)

### 1.1 Current-State Baseline Audit
| Existing Module | Status & Concrete Gaps |
| :--- | :--- |
| `crates/t13-vm/src/lib.rs` (Wave 20) | **Solid foundation:** Deterministic 81-opcode bytecode VM (32 registers, 256 stack, 64 call stack, 1024 RAM, FIFO, 64 world slots, 32-channel signal bus, spatial sensing, field/cycle sampling, physics impulse/joint/portal/pocket/bake commands). |
| `src/t13ne/studio/VmGraphAndBridgeStudio.js` | `VmNodeGraphEditor` compiles Kahn-sorted node graphs to `t13-vm` opcodes, **but currently supports only 14 low-level opcodes** (no camera, dialogue, animation, VFX/sim, Pattern, or Grace nodes). |
| `src/t13ne/modules/systems/t13ne-scene-director.js` | Only registers `Planet`, `Star`, and `Asteroid` dynamic components. |
| `src/t13ne/scenes/DynamicScene.js` | `playBeat()` contains placeholder comments for camera/dialogue and advances beats using **non-deterministic `setTimeout`**. |
| `src/t13ne/data/json/plots/sceneBeatTypes.json` | Defines all 10 canonical T13 Scene Beat types (`Not a Scene`, `Hook`, `Test`, `Ordeal`, `Gain`, `Revelation`, `Warp` [Ends/Fray/Snag], `Weft` [Recoil/Sweep/Pick], `Finale`, `Completion`), ready to drive scripted scene beats. |
| `src/t13ne/scenes/DialogueScene.js`, `src/t13ne/procgen/dressing/SceneDresser.js`, `src/t13ne/core/T13PatternRegistry.js` | Existing social-ordeal dialogue tree, procedural prop dressing, and canonical `t13:<kind>:<tapestry>:<slug>` Pattern binding. |

### 1.2 Three Synchronized Authoring Surfaces → One Canonical Runtime
All three authoring modes compile deterministically into **`.scenescript.json` + `t13-vm` bytecode**, scheduled exclusively on `TemporalOrchestrator` fixed ticks mapped from `src/t13ne/data/json/sway/sway_durations.json` (**zero `setTimeout`**):

1. **Declarative `.scenescript.json` Multi-Track Timeline** (10 typed tracks):
   - `CameraTrack`: cuts, spline dollies, shake, FOV, focus target, Overwatch body-summon jumps.
   - `PatternTrack`: spawn/despawn/transform/state updates by canonical `t13ngeId` (`T13PatternRegistry`).
   - `AnimationTrack`: state transitions, additive layers, procedural IK targets, clip blends, facial morphs.
   - `DialogueTrack`: speaker `t13ngeId`, line key, `VoiceFXChain` preset, RMS/viseme cues, social ordeal options.
   - `PhysicsCl13Track`: rigid-body impulses, joint locks/breaks, $\text{Cl}_{1,3}$ corridor field overrides, and canonical 24-Facet physics tests.
   - `VfxSimTrack`: particle bursts, wind/gust field ramps, pyro ignition, cloth pin/unpin and tear triggers, fracture events.
   - `AudioModeTrack`: multi-bus mixer cues, adaptive just-intonation **Mode** transitions, acoustic noise emissions for AI hearing.
   - `VfxLensTrack`: Fog-of-War updates and Multi-Spectrum Sensory Lens switches (`Thermal-IR`, `Scent Trails`, `Aura Vision`).
   - `OrdealBeatTrack`: canonical T13 `sceneBeatTypes.json` markers (`Hook`, `Test`, `Ordeal`, `Gain`, `Revelation`, `Warp`, `Weft`, `Finale`, `Completion`) and card-spread triggers.
   - `GraceBeatTrack`: live `.gele` Pattern hot-swap and bounded diegetic improvisation with deterministic scripted fallback when offline or pressure-gated.

2. **T13-Script Compact Textual DSL (`.t13s`):**
   - Sandboxed, Lua/GDScript-adjacent declarative scripting language with **zero `eval()`** and zero arbitrary JS execution.
   - Core primitives: `on_trigger`, Sway-Duration `wait`, `camera_cut`, `play_anim`, `spawn_vfx`, `set_wind`, `apply_cl13`, `facet_physics_test`, `run_ordeal`, `emit_signal`, `grace_beat`.
   - Compiles deterministically to `.scenescript.json` + `t13-vm` bytecode so **Grace** can read, draft, debug, and compiler-verify `.t13s` scripts under `DeterministicAnchorKind`.

3. **Expanded Visual Node Graph & Scrubbable Timeline Editor:**
   - Upgrades `VmNodeGraphEditor` from 14 raw opcodes to high-level Scene, Camera, Animation, VFX/Sim, Dialogue, Physics/Facet, Pattern, and `GraceBeat` nodes with reusable subgraphs.
   - Adds a scrubbable Timeline pane inside `SceneStudioController` supporting Play-in-Editor (PIE) single-step, rewind, and `TemporalOrchestrator` Overwatch/Reaction preemption.

### 1.3 Bidirectional Chronicle Cross-Compatibility (`T13ChronicleFormatter.js`)
- Lossless import/export mapping between `.scenescript.json` and Chronicle output modes: `script`, `screenplay`, `novelization`, `diegetic`, `summary`, and `newstory`.

---

## §2. Unified Pure-Rust Animation, Blend-Trees & Multi-Domain Rigging (`crates/t13-animation`, Wave 28)

### 2.1 Current-State Baseline Audit
| Existing Module | Status & Concrete Gaps |
| :--- | :--- |
| `src/t13ne/procgen/animation/ConcurrentKinematicPhysicsEngine.js` | JS-only analytical 2-Bone IK, terrain-heightfield FABRIK, bipedal/theropod counterbalance, PBD soft-body clusters (8–32 nodes), Lorentz Verlet piezo-fin thrusters, tiered scheduler. |
| `src/t13ne/procgen/avatar/AnimationBlender.js` & `GaitSynthesizer.js` | JS-only Three.js `AnimationMixer` + `CCDIKSolver` + procedural gaits (`biped`, `quadruped`, `hexapod`/`spider`, `centipede`, `radial`, `theropod`, `hopper`) + clamped live puppet rotations. |
| `crates/t13-engine-avatar/src/lib.rs` | Pure-Rust rest-pose tube tessellation, 5-channel dimorphism, 4×4 IBM inversion, shelf UV packer, and RGBA brush — **zero runtime animation evaluation**. |
| `src/t13ne/core/ship/ShipAssembler.js` & `src/t13ne/procgen/uhpp/UHPPPropBuilder.js` | Produce **static unrigged meshes** (no thruster gimbals, pistons, doors, recoil mounts, or conduit motion). |
| `src/t13ne/procgen/biosphere/CSGSDFBodyAssembler.js` | Emits rich `TYPED_MORPHOLOGY_SOCKETS` metadata (`frame`, `hingeAxis`, `muscleTag`, `skinningWeights`, `femStiffness`) that is **not yet compiled into runtime rigs**. |

### 2.2 New Zero-Dep Pure-Rust Crate `crates/t13-animation` (`cdylib` + `rlib`)
- **Zero-Copy Skinning & Collision Output:** `#[repr(C, align(16))]` SoA bone transform palettes supporting **Dual-Quaternion skinning** (volume-preserving joints) plus `Mat4` fallback, aligned to `crates/t13-abi` for direct WebGPU/`wgpu` upload. Exports live **bone collision capsules** directly into the XPBD cloth/strand solver (§3.2).
- **Hierarchical Animation State Machine (ASM) & 1D/2D Blend Trees (`.t13anim.json`):**
  - Multi-layer evaluation stack: `Base Clip / Locomotion` → `Additive Upper-Body / Aim` → `Procedural Gait / IK` → `XPBD / PBD Secondary Motion` → `Facial Morphs / Visemes` → `Live VTuber Puppet Clamp`.
  - Driven directly by ECS velocity, `TemporalOrchestrator` distance-to-gait scaling (`sneak → walk → jog → run → sprint`), `t13-physics` $\text{Cl}_{1,3}$ acceleration/load/stress, and T13 Wound/Psychosocial state.
- **Rust Consolidation of Procedural Solvers:** Ports analytical 2-Bone IK, terrain-aware FABRIK, counterbalance, multi-topology `GaitSynthesizer` (adding `serpentine_void` and `bio_fin_undulate` for wormhole/space fauna), and Lorentz piezo-fin Verlet into `crates/t13-animation`.
- **Multi-Domain Rigging Across All 4 Model Families:**
  1. *Avatars & Humanoids (`BodyPlanSchema` + `BoneMapper`):* Cross-dimorphism clip retargeting via normalized bone-length ratios + `t13-audio` RMS/viseme facial lip-sync.
  2. *Creatures & Bio-Voxels (`CSGSDFBodyAssembler` + `BioVoxelSVOMesher`):* Automatic **socket-to-skeleton compiler** turning `TYPED_MORPHOLOGY_SOCKETS` directly into rigged bone chains, IK targets, gait bindings, and soft-body clusters.
  3. *Starships, Vehicles & Mechanical Props (`ShipAssembler` + `UHPPPropBuilder`):* **Hard-Surface Articulation Rig (`.t13rig.json`)** supporting typed mechanical joints (`gimbal`, `piston`, `hinge`, `rotor`, `slide_door`, `recoil_mount`, `conduit_pulse`, `folding_pylon`) driven by `t13-physics` thrust/torque/$\text{Cl}_{1,3}$ field gradients, `WiringHarmonicsCalculator` **Mode** harmonics, and `t13-vm` signals — plus rigid-body breakaway joint detachment (`rigid_body.rs`) on `ShipComponentWounds`.
- **Frame-Accurate Animation Events:** Deterministic notifies (`footstep`, `weapon_fire`, `thruster_flare`, `airlock_seal`, `vortex_pulse`, `dialogue_cue`) firing directly into `t13-vm`, `t13-audio` Foley + acoustic noise map, `t13-physics`, and GPU VFX triggers.

### 2.3 Semi-Rigid / Active Ragdoll ↔ Animation Interpolation & Inertialized Pose Recovery
- **Articulated Ragdoll Twin:** Automatic capsule/OBB ragdoll chain generated in `crates/t13-physics/src/rigid_body.rs` with 3-DOF cone-twist and 1-DOF hinge joint limits derived directly from `BodyPlanSchema`, `CSGSDFBodyAssembler` `hingeAxis`, or `.t13rig.json`.
- **Continuous Per-Chain `physicalityWeight ∈ [0.0, 1.0]` & PD Torque/Force Motors (`kp`, `kd`, `maxTorque`):**
  - `0.0`: Kinematic animation (capsules still push world props and XPBD cloth).
  - `0.15–0.65` (**Semi-Rigid / Active Ragdoll**): Stiff balanced core/stance (`ConcurrentKinematicPhysicsEngine` CoM counterbalance) while struck limbs, tails, antennae, or wounded mechanical pylons/turrets dynamically dip `kp` under physical impacts, explosions, high-$g$ wormhole turns (`Zeal`/`Inertia`/`Gossamer`), or T13 Physical Wounds/Stuns—deflecting physically and springing smoothly back into the active animation.
  - `1.0`: Full dynamic ragdoll (knockdown, unconsciousness, zero-G drift) with optional residual muscle/servo tone (`kp_residual` scaled by Wound tier / `Rook`).
- **Seamless 4-Stage Ragdoll → Animation Recovery (Zero Visual Pop):**
  1. *Stability / Wake Detection:* Triggers when pelvis/root linear and angular velocities settle below rest threshold, zero-G thrusters engage, or `TemporalOrchestrator` lifts a T13 Stun.
  2. *Root Re-Anchoring & Posture Classification:* Projects pelvis onto the ground/deck normal, aligns yaw facing, classifies **supine (face-up)**, **prone (face-down)**, **side-lying**, or **zero-G floating**, and re-parents root without world-space pop.
  3. *Inertialization & Dual-Quaternion Cross-Fade:* Snapshots final ragdoll bone poses + angular velocities and decays pose/velocity offsets via **quintic/cubic Inertialization** (or Dual-Quaternion SLERP over Sway-Duration-quantized ticks, `0.20–0.45s`) into matched `GetUp_Supine`, `GetUp_Prone`, `ZeroG_Stabilize`, or `Locomotion` states.
  4. *Smooth Motor Ramp-Back:* Interpolates `physicalityWeight` (`1.0 → semi_rigid_baseline`) and PD stiffness `kp` smoothly across the recovery window.

---

## §3. Modern Cloth, Strand, GPU Particle & Continuum Simulation Pipeline (Wave 31)

### 3.1 Current-State Baseline Audit
| Existing Module | Status & Concrete Gaps |
| :--- | :--- |
| `shaders/wgsl/kinematics_pbd_field.wgsl` | **29-line stub:** simple spring toward `poseHeader.boundingCenter` (`toCenter * 2.5`) — no cloth stretch/bend/LRA constraints, no tearing, no bone capsule or self-collision. |
| `shaders/wgsl/particle_pyro_sim.wgsl` | **18-line stub:** basic Euler gravity (`velMax.y -= 9.81 * dt`) — no curl noise, no field advection, no GPU indirect emission, no collision, no ribbons. |
| `crates/t13-vfx-portrait-wasm/src/lib.rs` | Caps particles at `MAX_PARTICLES = 1024` with simple linear drag and a small CPU buoyancy grid (`SceneVFXManager.js`, `VFXFountainAndExplosionSystem.js`, `MeshDamageDeformer.js`). |
| `shaders/wgsl/splat_radix_sort.wgsl`, `splat_raster.wgsl`, `ElementChainSystem.js`, `DeformableClusterSplatterEngine.js` | **Strong rendering foundation:** already in place and ready to be driven by real GPU compute simulations. |

### 3.2 Sub-Stepped XPBD Cloth, Hair/Strand & Soft-Body Engine (`crates/t13-physics/src/xpbd.rs` + `shaders/wgsl/xpbd_cloth_strand.wgsl`)
Replaces the `kinematics_pbd_field.wgsl` stub with **Extended Position Based Dynamics (XPBD)** running `4–8` substeps per fixed simulation tick for unconditional high-velocity stability (essential for *Wormhole Racers* slipstreams and high-speed action):
- **Cloth Fabrics (`.t13sim.json`):** Distance (stretch), isometric/dihedral bending (drape stiffness), **Long-Range Attachments (LRA)** to prevent rubbery elongation, per-triangle aerodynamic lift/drag driven by wind + $\text{Cl}_{1,3}$ fluidic perturbation (`Fury`/`Quiet`) + ship slipstreams, **dynamic strain-threshold tearing** (splitting triangles along over-stressed seams during combat/wounds), **live skinned-bone capsule & OBB collision** sourced from `crates/t13-animation`, and spatial-hash self-collision.
- **Cosserat Rod / XPBD 1D Strands:** Twist- and bend-aware strands for hair, fur tufts, tentacles, space-suit hoses, wiring harnesses (`WiringGenerator`), mooring cables, and harpoon tethers.
- **Volumetric Soft Bodies (Tetrahedral / Neo-Hookean XPBD):** Elastic bio-organs, mollusc/amorphous bodies (`CSGSDFBodyAssembler` `femStiffness`), pressurized habitats, and shock-absorbing cushions.

### 3.3 GPU-Driven Million-Scale Particle & Ribbon Engine (`.t13vfx.json` + `shaders/wgsl/particle_gpu_sim.wgsl`)
Upgrades `t13-vfx-portrait-wasm` (evolving into `t13-vfx-sim`) and replaces the `particle_pyro_sim.wgsl` stub with a **Niagara / VFX-Graph-style declarative GPU pipeline** (WebGPU + native `wgpu`, zero CPU readback via GPU alive/dead free-lists and `drawIndirect`):
- **Hardware-Scaled Particle Budgets:**
  - `Tier 0` (WebGL2 / mobile): `4K–16K` particles
  - `Tier 1` (mid-range GPU): `64K–128K` particles
  - `Tier 2` (desktop RTX 4060+): `256K–1M+` particles
- **Force & Field Stack:** Divergence-free 3D Curl Noise turbulence, Vortex/Attractor/Orbit fields, **live $\text{Cl}_{1,3}$ Multivector Field Advection** (tracing wormhole throat flaring $d_r / d_\perp$, Type-II shear vortices $\Omega_{c1}/\Omega_{c2}$, Faraday bivector $\mathcal{F}$ curvature, and `Awe`/`Jeer` emission & boundary reflections), and **SDF + BVH world & depth collision** (bounce, friction, stick).
- **Multi-Mode Renderers:** Velocity-stretched & lit billboards, **GPU Ribbon/Trail Strips** (contrails, slipstreams, weapon arcs, spell ribbons), **Instanced 3D Mesh Particles** (shrapnel, casings, rubble, foliage), and **Volumetric Gaussian Splat Plumes** feeding directly into `splat_radix_sort.wgsl` + `splat_raster.wgsl`.
- **Sub-Emitters & Engine Hooks:** Collision and death events spawn secondary bursts, surface decals, `t13-audio` Foley triggers, and `t13-vm` signals.

### 3.4 Continuum Multi-Physics: Fluids, Granulars, Sparse Pyro & Fracture
- **PBF / MLS-MPM Unified Particle-Grid Fluids & Granulars:** Real-time liquids (coolant/fuel spills, water, zero-G floating plasma/ichor globules with surface tension), granular media (regolith, sand, snow, asteroid grit), and elastoplastic deformation (footprints, ductile hull crush).
- **Sparse 3D Eulerian Pyro / Smoke / Fire Grid (WebGPU/`wgpu` Compute):** Replaces the small CPU `injectPyroSphere`/`stepPyroBuoyancy` helper with a sparse tile-allocated 3D MacCormack advection + vorticity confinement + pressure projection grid, driven natively by the user-corrected Facets: **`Phoenix`** (fire/heat/combustion), **`Miasma`** (smoke/entropy/decay), and **`Fury`/`Quiet`** (turbulence/laminar damping), rendered via volumetric raymarch or Gaussian splat billboards.
- **Pre-Fractured Voronoi & Structural Stress-Graph Destruction:** Upgrades `MeshDamageDeformer.js` / `t13_mesh_fracture_impact` with deterministic Voronoi cell shatter and structural load graphs that dynamically spawn rigid-body shards into `crates/t13-physics/src/rigid_body.rs` plus dust/spark GPU sub-emitters.

### 3.5 Strict Gameplay Determinism vs. Visual-Tier Scaling Split
- **Gameplay-authoritative simulations** (tethers, destructible collision shards, pressure/fluid volumes, $\text{Cl}_{1,3}$ fields, gameplay cloth hitboxes) execute deterministically on fixed ticks in pure-Rust `crates/t13-physics` (`Xoshiro256**`).
- **Visual-tier compute simulations** (high-count GPU particles, fine cloth folds, hair strands, volumetric pyro) run asynchronously on WebGPU/`wgpu` compute with automatic hardware LOD scaling — **never** desyncing deterministic replay or `t13-net` multiplayer.

---

## §4. Unified Model Makers & Grace-in-the-Loop Co-Builder Studio (Wave 30)

### 4.1 Current-State Baseline Audit
T13NGE currently ships **four siloed builders** with no shared portable schema, no automatic physics/rig validation, and zero Grace co-authoring:
1. `AvatarModelMaker.js` / `AvatarSculptor.js` / `AvatarEngine.js` (low-poly avatar sculptor & skin painter).
2. `src/t13ne/core/ship/*` (`ShipAssembler.js`, `HullGenerator.js`, `InteriorGenerator.js`, `WiringGenerator.js`, `WiringHarmonicsCalculator.js`, `GreebleGenerator.js`) + `ShipyardScene.js`.
3. `UHPPPropBuilder.js` / `UHPPEditorUI.js` / `RenderGraphEditorUI.js` / `PrimitiveModelRegistry.js` / `crates/t13-engine-voxel-sdf`.
4. `CSGSDFBodyAssembler.js` / `BioVoxelSVOMesher.js`.

### 4.2 Unified Portable Declarative Asset Format (`.t13model.json`)
One versioned, deterministic, diffable descriptor unifying `avatar`, `creature_bio`, `ship_vehicle`, and `prop_architecture` across 6 structured blocks:
1. **`geometryGraph`:** Parametric ops for the target kernel (Avatar `BodyPlanSchema` + sculpt profile + accessories; Ship `ShipComponent[]` + hull/interior/wiring/greebles; UHPP L-System/CA/WFC/SDF + surface method; Bio `TYPED_MORPHOLOGY_SOCKETS` + `smin`/`chamferUnion`) **plus** Grace's native pure-Rust `Spatial3D` lobe (articulated part-graphs & direct `3×64×64` Triplane / `VecSet` implicit SDFs meshed via `crates/t13-engine-voxel-sdf`).
2. **`surfaceRecipe`:** Formation/Cultural palettes, `AvatarSkinPainter` / `ShipShaders` uniforms, UV atlas recipes, and Grace's native pure-Rust `Visual` lobe (`t13-grace-imagination` — **KAN Cubic B-Spline UV Coordinate Fields + Multi-Scale Neural-CA + 4-Step Latent Flow Micro-Decoder** for skins, seamless PBR maps, cloth weaves, and VFX sprites). **Three-Tier Sovereignty & External Hook Policy:** **Only Grace** runs live internally by default. ComfyUI, Ollama, and local offline media **may** be used offline in `ai-grace/training/` to train and distill Grace's pure-Rust lobes ([`SPEC_GRACE_V09.md`](./SPEC_GRACE_V09.md) §8–§9). Optional, disabled-by-default external adapter hooks (`ExternalProviderRegistry`) are available for users who explicitly configure external tools (Claude, Ollama, ComfyUI, OpenAI, Gemini, external TTS), never enabled by default.
3. **`rigAndAnimation`:** Auto-generated or custom `.t13rig.json` + starter `.t13anim.json` ASM/gait/mechanical-joint presets.
4. **`simulationAttachments`:** Embedded `.t13sim.json` (XPBD cloth garments/banners/cables/hair/soft-body zones, fracture material class) and `.t13vfx.json` (thruster plumes, aura/warp emitters, conduit sparks, volumetric pyro vents).
5. **`physicsAndFacets`:** Auto-fitted `t13-physics` compound colliders (`Sphere`/`BoxObb`/`Capsule` + BVH), computed center-of-mass & local inverse inertia diagonal (`rigid_body.rs`), $\text{Cl}_{1,3}$ field coupling, and canonical 24-Facet physical profile (e.g., `Inertia` = inertial mass, `Zeal` = acceleration, `Gossamer` = force [not gravity], `Burden` = contextual material load [not mass], `Wyrd` = axiomatic [not light cones], `Dominion`/`Yonder` = volumes/groups vs. distance/separation, `Key`/`Enigma` = informational vs. lack of information, `Nature`/`Craft` = unguided evolution vs. guided adaptation, `Orthodox`/`Heresy` = fidelity vs. anomaly/spoofing, `Virtue`/`Sin` = energy vs. matter, `Awe`/`Jeer` = emission vs. reflection).
6. **`patternBinding`:** `T13PatternRegistry` `t13ngeId`, `Origin`, `u128` tags, `Scope`, and `.gele` Grace brain state.

### 4.3 Unified Model, VFX & Simulation Studio Workbench (Author Mode 2.0)
A single Author Mode 2.0 viewport unifying Avatar, Ship, Creature, UHPP Prop, Cloth/Strand Simulator, and GPU Particle Graph editors with live overlays (LOD, wireframe, UV, bone weights, colliders, $\text{Cl}_{1,3}$ stress, wind-tunnel preview), full undo/redo stack, and one-click **"Place as Pattern in Scene"**.

### 4.4 Grace-in-the-Loop Co-Builder Architecture
- **Parametric Graphs & Scoped Diffs — Never Fragile Raw Triangle Soup:** Grace (`Spatial3D` + `Visual` + `Code/Rules` lobes, [`SPEC_GRACE_V09.md`](./SPEC_GRACE_V09.md)) emits deterministically anchored `.t13model.json`, `.t13sim.json`, `.t13vfx.json`, `.t13anim.json`, and `.t13s` build graphs and scoped JSON-patch diffs (`DeterministicAnchorKind::JsonSchema`, `T13Rules`, `PhysicsCl13`). Deterministic Rust/UHPP/CSG/Ship/Avatar/VFX kernels execute the graph so outputs remain manifold, UV-packed, LOD-ready, rigged, simulation-stable, and hand-editable.
- **Four Co-Builder Workflows:**
  1. *Brief / T13 Sheet → First-Draft Model + Cloth + VFX:* Author supplies a T13 Character Sheet, Species, Ship Blueprint, or prompt → Grace drafts `.t13model.json` (with starter cloth/strands & particle attachments) and explains design choices against T13 Facets/Lore.
  2. *Viewport-Selected Scoped Refinements:* Author selects a bone, hull module, cloth seam, socket, or emitter and requests a targeted edit → Grace emits an undoable scoped patch.
  3. *Starter Rig, Animation & Scene-Script Synthesis:* Grace generates matched `.t13rig.json`/`.t13anim.json` presets and `.scenescript.json`/`.t13s` behaviors/cutscenes, verified directly through the `t13-vm` compiler.
  4. *Automated Engineering Critic & Self-Repair Loop:* Fast deterministic preflight validates geometry/LOD/UV budgets, skin-weight normalization, `t13-physics` collider/CoM/inertia/$\text{Cl}_{1,3}$ DBI & vortex margin + `WiringHarmonicsCalculator` harmonics, XPBD/particle CFL & frame-budget stability, and `t13-rules` canonical compliance (`Scope`, zero `HP`/`XP`). Any failure feeds structured diagnostics back into Grace's MTM rollback/repair pass (`SPEC_GRACE_V09.md §6`) and logs to `cf_failures` / Nightmare sleep coordinates.

### 4.5 Grace `Audio` Lobe Integration & Opt-In `ExternalProviderRegistry` (Wave 32)
- **`GraceVoice` & Native `Audio` Lobe Runtime:** Connects `GraceVoice` (`.gele` 256-byte `timbre_vec64` speaker vector + 15-viseme stream + dual `H+N` / Snake micro-vocoder backend) directly to `crates/t13-audio` (`FOURIER_PARTIALS`, 3D binaural spatializer, acoustic noise map) and `VoiceFXChain.js` (Species + 24-Formation Incarna presets & accessibility dry bypass), alongside Oobleck-distilled Foley/ambience and MP3-trained T13 **`Mode`** progressions for `T13ProceduralComposer` ([`SPEC_GRACE_V09.md`](./SPEC_GRACE_V09.md) §9).
- **Opt-In `ExternalProviderRegistry` (Default OFF):** Extends `src/t13ne/modules/ai/AIService.js` (`provider: 'grace'` default) with disabled-by-default external adapter hooks (`claude`, `ollama`, `openai`, `gemini`, `comfyui_external`, `external_tts`). Zero external hooks run unless explicitly enabled and configured by the user.

---

## §5. Phased Implementation Roadmap & Verification Gates (Waves 28–32)

| Wave | Deliverable | Deterministic Verification Gate |
| :---: | :--- | :--- |
| **Wave 28** | `crates/t13-animation` (`cdylib` + `rlib`): Dual-Quat/Mat4 skinning, ASM/Blend-Trees, Rust IK/FABRIK/Gait/Lorentz-Verlet, Bio-socket auto-rigger, Ship/Prop `.t13rig.json`, **PD-driven semi-rigid / active ragdoll & inertialized pose recovery**, anim events, live bone capsules | `cargo test` unit/determinism tests on Dual-Quat blending, IK reach/limits, retargeting ratios, breakaway joint trigger, semi-rigid PD hit deflection, zero-pop inertialized ragdoll-to-animation get-up recovery, zero-alloc bone capsule export. |
| **Wave 29** | Scene Scripting & Timeline Director: `.scenescript.json`, `.t13s` compiler → `t13-vm` + `TemporalOrchestrator`, upgraded `SceneDirector`/`DynamicScene` (zero `setTimeout`), expanded `VmNodeGraphEditor`, Author Studio Timeline, bidirectional `T13ChronicleFormatter` | Compile `.t13s` round-trip tests, tick-exact Sway-Duration playback with zero `setTimeout`, Overwatch preemption determinism, lossless Chronicle mode exports. |
| **Wave 30** | Unified `.t13model.json` Studio & Grace Co-Builder Loop: unify Avatar/Ship/Creature/UHPP makers, Engineering Critic preflight, **native pure-Rust `Spatial3D` (Triplane/`VecSet` SDF + part-graph) & `Visual` (KAN UV field + Neural-CA) lobes (zero ComfyUI)**, anchored patch API, `T13PatternRegistry` + `.gele` binding | Schema validation & scoped-diff undo/redo tests, zero-ComfyUI native `Spatial3D`/`Visual` synthesis checks, Engineering Critic catches unnormalized weights / invalid CoM / bad `HP`/`XP` jargon, end-to-end "Place as Pattern in Scene". |
| **Wave 31** | Modern Simulation Pipeline: `crates/t13-physics/src/xpbd.rs`, `shaders/wgsl/xpbd_cloth_strand.wgsl`, `.t13vfx.json` + `shaders/wgsl/particle_gpu_sim.wgsl` (`drawIndirect` + $\text{Cl}_{1,3}$ advection + ribbon/mesh/splat renderers), sparse 3D pyro grid, PBF/MLS-MPM fluids & granulars, Voronoi fracture | XPBD substep stability under high-speed impulses, LRA elongation bound, cloth bone-capsule collision & tear tests, GPU particle Tier 0/1/2 budget checks, deterministic Voronoi shard spawn into `rigid_body.rs`. |
| **Wave 32** | `GraceVoice` & Native `Audio` Lobe (`H+N` / Snake micro-vocoder, `.gele` `timbre_vec64`, 15-viseme stream), Offline MP3 & Video Multimodal Harvesters (`T13 Modes`, `.asd` patches, `Oobleck` 64D VAE distillation, Foley/camera/motion priors), Opt-In `ExternalProviderRegistry` (`default: off`) | `GraceVoice` deterministic dry waveform + viseme sync test, `VoiceFXChain` dry bypass check, streaming `ffmpeg` MP3/video feature extraction tests (zero raw media committed), `AIService` defaults strictly to `'grace'` with external hooks disabled. |
