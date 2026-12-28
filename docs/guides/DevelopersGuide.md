# T13 Developer & Maintenance Guide

This guide covers maintaining the **T13 Narrative Game Engine (`src/t13ne/`)** and building standalone games on top of it (such as `games/wormhole-racers/`).

---

## Architecture Overview & Engine/Game Separation
- **Canonical Engine (`src/t13ne/`)**: Genre-agnostic T13 mechanics, session authority (`T13Session`), Plot/Yarn Loom, Codex, Psychosocial State Machines, Monster Pools, Procedural Audio/Worlds/Avatars, PhysX physics, Camera/LOD, FPS Governor, and Remappable Controls.
- **Game Adapter Layer (`src/t13ne/games/<game>/`)**: Mounts game-specific content onto `ViewManager` (`WormholeRacersAdapter`, `LeagueDirectory`, `YarnTellerRegistry`, `WormholeWarpMonsters`, `WormholePsychosocialAdapter`) without baking genre assumptions into `src/t13ne/` core boot.
- **Standalone Distribution (`games/wormhole-racers/`)**: Separate Vite bundle (`npm run build:wormhole-racers`) and zero-dependency ZIP packager (`scripts/package_game_zip.mjs` -> `dist-games/wormhole-racers.zip`) with `publicDir: false` so unrelated large workspace assets are never shipped inside standalone game archives.
- **TTRPG Companion (`ttrpg-companion/`)**: Vite view on port `5714` importing canonical `src/t13ne/` directly (no duplicate source tree).
- **Server (`server/`)**: Node/Express + WebSocket backend on port `5713` hosting canonical session authority and static assets.

---

## Core Subsystems (Stages 1–11)

### 1. Remappable Controls, Camera & Settings (`src/t13ne/core/`)
- `Controls.js` (`ControlsManager`): Canonical `DEFAULT_CONTROL_ACTIONS` across `Locomotion & Flight`, `Harmonics & Combat`, and `Camera, Comms & System`. Supports Primary, Secondary, and Gamepad bindings, click-to-capture, conflict detection/swapping, live `EventBus` `'controls:rebound'` updates, backwards-compatible `Controls.isPressed(keys, scheme, action)` scheme sync, and `sampleUnifiedInput(context)` feeding `UnifiedCameraController.normalizeControls(...)`.
- `UnifiedCameraController.js`: Zero-alloc 1st/3rd-person camera controller preserving player perspective seamlessly across `'interior'` and `'flight'` contexts.
- `PerformanceMonitor.js` (`EnginePerformanceGovernor`) & `UnifiedLODManager.js`: 60 / 30 / 15 FPS resilience budget—hard 30 FPS cutoff shedding non-critical systems (auto-repair, auto-tuners, comms video, ambient flourishes) while protecting wormhole geometry integrity, rival visibility, and base flight controls down to a 15 FPS survival floor.
- `GameSettingsStore.js`, `settingsMenu.js`, `PauseMenu.js`, and `SaveGameManager.js`: Persisted settings (`camera`, `performance`, `audio`, `controls.bindings`, `modules`, `t13Rules`) + Chi-costed anti-save-scum campaign slots.

### 2. Canonical T13 Monster System & Plot/Yarn Warp Embodiments
- **T13 Engine Core (`src/t13ne/modules/mechanics/T13MonsterSystem.js`)**:
  - Exact canonical Boon table helpers (`boonToValue`, `valueToBoon`, `boonToScore`, `boonToDraw` matching `docs/rules/Boons.md`).
  - All 24 Facet Monster profiles (`MONSTER_FACET_PROFILES`) and all **5 canonical Monster Tiers** (`Banal`, `Intrepid`, `Bold`, `Monstrous`, `Twisted` from `monsterRules.json`), including exact Boon transformations (`computeMonsterFacetBoon`) and tier-specific Monster Pool bonuses (`Banal`/`Intrepid` add Pool Size Reduced; `Bold` adds full Pool Size; `Monstrous`/`Twisted` add Pool Size **Success Levels**).
  - `FacetWeb` tracks Monster Facets directly (`setMonsterFacet`, `getMonsterFacets`, `isMonsterFacet`).
- **Wormhole Racers Embodiments (`src/t13ne/games/wormhole-racers/WormholeWarpMonsters.js`)**:
  - Strictly **NOT** a random TTRPG encounter table. `WormholeWarpMonsterController.manifestFromWarpEvent()` ONLY manifests Monsters when triggered by a canonical **Plot Warp Spread** (`warpEvent` Fray/Snag), a **Yarn-Teller Yarn Spend** (`yarnSpend`), or a **Monstrous Location Edge/Glow** (`locationMonstrousEdge`), resolving steps via `MonsterPoolManager` and emitting a **Weft Recoil** stimulus back into the Psychosocial State Machine. All player-facing strings remain strictly diegetic.

### 3. Psychosocial Action Spaces as State Machines + Bridge Nodes
- `PsychosocialSpace.js` & `t13ne-psychosocial-spaces.js`: Classes 1–4 (`Private`, `Clique`, `Underworld`, `Mercurial`) and all canonical Empathic Map topologies (`createTriangularMap`, `createAnimalTriangularMap`, `createElementalTemperamentsMap` 4-Quadrant ring where diagonal opposites take 2 moves, `createHexagonalMap`, `createPrivateGeometryMap`, `createCliqueSocialMap`, `createUnderworldOverlay`, `createMercurialSpace`) with independent multi-occupant tracking (`space.occupants`).
- `T13PsychosocialStateMachine.js`: Executes push/pull transitions, shortest-path stepping, and **Bridge Nodes** (`role`, `mentor`, `pact`) connecting shared Spaces cleanly.
- `WormholePsychosocialAdapter.js`: Maintains **one shared Species Psychosocial Space per species** so all members of that species share a common underlying temperament map, linked dynamically via **Role Bridge Nodes** and **Mentor Bridge Nodes** into station/mentor spaces, returning diegetic demeanor summaries.

### 4. Extended T13 Rules, Module Modifiers & Diegetic UI Masking
- `T13ExtendedRules.js`: Canonical `DeathAndImmortalitySystem` (Formation Facet `Dead` Hitch, Chi Negation, Quantum Dodge, Chronolith Reload, Yarn-Burst Death Actions, 15 Afterlife Cosmologies), `StyleReserveSystem` (all 24 Facet Styles enforcing card-count & domain constraints like `Furious >= 2` cards and `Finesse <= 1` card), `TrophyProgressionSystem` (Boon->Value Glow Tier Cost `27 -> 216`, Edge/Glow promotion & demotion), and `EmbeddedFacetConflictGrid` + `T13_GAME_AXES`.
- `t13ne-narrative-tricks.js` & `t13ne-snapfire.js`: Canonical Trick Type unlocks (`Promise`, `Karmic Shift`, `Plight`, `Discord`, `Geas`, `Schism` + Trump `+2 Pip` Set matching) and Snap-fire POIS/Snap-Failure resolution.
- `T13RuleSettings.js` + `YarnTellerRegistry.js`: Every Story Module exposes diegetic per-module toggles (`moduleSettingsSchema`) whose changes compile cleanly via `resolveEffectiveT13Rules()` into canonical `T13RuleSettings` flags.
- **Diegetic UI Masking Constraint**: Wormhole Racers player-facing UI, manifests, Story Module settings labels, and `docs/wormhole-racers/` docs MUST never expose internal T13 jargon (`Yin`, `Yang`, `Facet`, `Sway`, `Boon`, `Incarna`, `Chi`, `Yarn-Teller`, `Monster Pool`, `Psychosocial`).

---

### 5. Sovereign Local AI (`T13-Grace`), Clifford-JEPA Decisions & Game-Building Co-Pilot
- **Integration Boundaries & Offline Fallback**: Browser clients communicate through `AIService.js` (consent gate, `<think>` stripping, streaming + `AbortSignal`, strict JSON checks) behind same-origin `server/` (`localhost:5713`) or `t13-client-native` (`127.0.0.1:13130`). **AI suggests; rules commands or Referee confirmation commit state.** All `scopes.json` (`3=ref`) redaction and Diegetic UI Masking rules apply, and every game remains 100% playable with zero AI daemon running.
- **Clifford-JEPA Option Scoring (`t13_grace_coda::CliffordJepaPredictor`)**: For finite T13 choices (navigation, combat attack/parry, speech choices, emotional shifts, card play from hand, multi-step puzzles), pass legal candidates and `SensorComputeTier` (`Tier0DistanceProbes`..`Tier3CameraVisionLatent`) into `rank_embodied_actions()` for zero-text latent/Portolan scoring.
- **Zero-Trust Networked Offloading (`t13_grace_coda::offload`)**: Supports `DedicatedNonPlayerNode` and `PeerPlayerWorker` (hard-capped at `ScopeLevel::Player`, never receiving `3=ref` secrets), closed legal-option allowlists bound to `t13_net_snapshot_checksum`/`checkpoint_crc32`, `< 0.2 ms` deterministic canary spot-checks, and `PeerTrustLedger` auto-quarantine with local Tier-0 fallback.
- **Codebase Expert & New-Game Co-Pilot**: Trained on the 3-domain curriculum (`rules` `0.95`, `architecture` `0.85`, `codebase` `0.80` across `crates/`, `src/t13ne/`, `server/`, `mcp/`), `T13-Grace` assists developers in scaffolding standalone games following the *Wormhole Racers* adapter pattern (`ViewManager` adapter, `moduleSettingsSchema` → `T13RuleSettings`, species `PsychosocialSpace` + Bridge Nodes, `.ng` DAGs, and per-game `BivectorDeltaPack`s). See [GraceAIGuide.md](./GraceAIGuide.md) and [LOCAL_AI_COGNITIVE_SPECIFICATION.md](../architecture/LOCAL_AI_COGNITIVE_SPECIFICATION.md).

---

## Testing & Verification Workflow
- **`T13EngineTestbench.js`**: **17** self-contained suites inspectable via the Engine Workbench (`testbench.html`) or executed headlessly via `npm run test:node`.
- **Node Test Suite**: `npm run test:node` runs all unit/integration tests in `tests/`.
- **Rule & Codex Generation**: `npm run rules:md` compiles Markdown rules from JSON; `npm run index:models` and `npm run index:audio` index public assets cleanly without touching originals.
- **Session Plugins Guide**: See [PluginsAndGainsGuide.md](./PluginsAndGainsGuide.md) for authoring session-scoped rules plugins and Gain reactors.
