# Roadmap and prioritized backlog

Updated: 2026-12-02 (Stage 11B sync + Stages 12–17 Vertical Slice & Design-Doc Timeline). Completed milestones are checked below; **Stage 12 (M3b — Playable Multi-Role 3D Vertical Slice)** is the immediate next target, followed by **Stages 13–17**.

For current implementation details and verification status, see [current-state.md](current-state.md) and [TODO.md](TODO.md). For archived historical task specs, see [docs/archive/](../archive/README.md).

## Milestones and gates

| Milestone | Status | Outcome | Gate |
|---|---|---|---|
| M0 Baseline | **Done** | Repeatable builds and known starting behavior. | `npm run test:node`, `build`, `companion:build:player`, and `package:wormhole-racers` all pass cleanly. |
| M1 Shared core | **Done** | One tested rules/session core usable without rendering (`src/t13ne/` + `T13Session` + `T13RuleSettings`). | Headless Node test suite validates deterministic sessions, Codex immutability, I-Ching, QuestSpreads, and Gain reactors. |
| M2 Tabletop vertical slice | **Done (Headless + Build)** | Referee and player complete a shared T13 action and resume it (`ttrpg-companion/`, `server/`). | ECDSA P-256 auth, role-filtered views, VTT board, VOIP FX, and save/restore verified in Node tests (`test:playwright` pending local non-proxied run). |
| M3a Racing Engine & Simulation Core | **Done** | Simulation, leagues, weapons, PHP-parity Geometry/I-Ching, 5-station Crew AI, and 306 Node tests + standalone zip (`games/wormhole-racers/`). | Quick Play, 4-level Leagues, Wireframe Simulators, 13 Story Modules, remappable controls, Plot/Yarn Warp Monster Embodiments, Psychosocial State Machines, and 18-suite Testbench pass in Node tests. |
| M3b Playable Multi-Role 3D Vertical Slice | **Done (Stage 12)** | Canonical T13 `ViewManager`/`IntroSequence`/Canvas unification, scaled canvas & sub-region viewports, 5 shader modes, walkable 3D ship interior (`ShipInteriorController.js`) with physical consoles, Vortex inertial dampening, piped gravity plating, Mag gear, 1st-person full-body visibility, species FOV + `%` adjustment, post-New-Game Character Generator (`PlayerCharacterGenerator.js`), non-Pilot multi-role views, 20 Musical Modes, Wake Smoothing, Dark Energy Core, Scoop `Q`. | Suite #18 in Testbench, `tests/t13-stage12-vertical-slice.test.js`, full `test:node` suite, and `package:wormhole-racers` build pass cleanly. |
| M3c Full Feature Campaign & Design-Doc Systems | **Planned (Stages 13–16)** | Multi-deck ship-class interior hazards, Harpoon launch, Orbital loop shortcuts, 8 Fuels/6 Power Plants/Burnout, Fog-of-War Tech Tree, Station POIs, 5+ Relationship Vectors, Mega-Vessel Hitching, 2D Portraits, 3-Peer P2P consensus. | Every system specified in the Wormhole Racers Design Document playable across Story, League Career, and P2P Multiplayer. |
| M4 Creator & Packaging workflow | **Mostly Done** | Exportable Story Modules, Workbench packager, model/audio indexers. | `T13PackageManager`, `YarnTellerRegistry` module export/import, and `package_game_zip.mjs` live; external second-game sample tracked in M5 / Stage 17. |
| M5 Platform Hardening & Playtest Tuning | **Partial / Stage 17** | Security/privacy auditor (`SecurityPrivacyAuditor`), FPS governor (`60`/`30`/`15`), unified LOD/camera complete; balancing, Playwright E2E, GPU stress, and second-game proof open. | Real-browser Playwright E2E, 60 FPS / 100-racer WebGL benchmarks, playtest physics balance, and `games/<second-game>/` proof green. |

## Completed Foundations (Stages 1–11B)
- [x] **B01–B03**: Inventoried entry points, retired duplicate `ttrpg-companion/src/t13ne/` copy, unified `src/t13ne/` across root, companion, and `games/wormhole-racers/`.
- [x] **C01–C05**: Separated `T13Session` / `T13RuleSettings`, added versioned commands/events, QuestSpreads, I-Ching changing-line `% 64` + full 64-hexagram `T13IChingRuntime.js`, Gain reactors (`T13GainTriggers.js`), PHP-parity Geometry & `T13GeometryRuntime.js`, Monster Tiers/Pools (`T13MonsterSystem.js`), Psychosocial State Machines + Role/Mentor Bridge Nodes (`T13PsychosocialStateMachine.js`), and Extended T13 Rules (`T13ExtendedRules.js`, canonical Narrative Tricks, Snap-fire POIS/Failures).
- [x] **T01–T04**: Server/P2P trust boundary validation, ES256 JWT Referee auth, WebRTC crew sync (`coop_crew`, `vs_racers`, `multi_crew_fleet`), and Chi-costed Save/Load.
- [x] **R01–R04**: `WormholeFlightController`, 5-station Crew AI & Group Chord (`WormholeCrewAI.js`, `WormholeRacingAI.js`, `CrewStationsController.js`), `RacingOrdealBridge`, `LeagueDirectory` (with Canonical vs. Custom/Randomized Galactic Seed), `LeagueSimulatorController`, `WormholeWarpMonsters`, `WormholePsychosocialAdapter`, `WormholePilotIdentity`, and remappable `ControlsManager` + `SettingsMenu`.
- [x] **A04–A07**: Non-destructive model/audio indexers (`AssetCatalogIndexers.js`, `scripts/index_models.mjs`, `scripts/index_audio.mjs`).
- [x] **H01–H02**: `EnginePerformanceGovernor` (60/30/15 FPS), `UnifiedLODManager`, `UnifiedCameraController`, and `SecurityPrivacyAuditor`.

## Upcoming Staged Timeline (Stages 12–17)

Detailed task checklists live in [TODO.md](TODO.md).

- [x] **Stage 12 (Playable Multi-Role 3D Vertical Slice — COMPLETED):** Booted `games/wormhole-racers/` through canonical T13 `ViewManager`, `SceneManager`, and `IntroSequence`; refactored `WormholeRaceScene` onto `Scene`; built `ViewportRegionManager` (scaled internal canvas resolution, DRS, sub-region viewports), `RenderStyleManager` (5 shader modes, audio-only harmonics), & `PanoramicVisionRenderer` (`multi_eye` Spider Perceptual Matrix default + `cylindrical_360` CubeCamera shader); built walkable 3D `ShipInteriorController` with Engine Room tuning console, Vortex inertial dampening, Engineer-piped artificial gravity plating, Mag Boots/Gloves, mid-race walk-to-node repairs, and 1st-person full-body visibility; linked true Horizontal FOV (`70–120 deg` Human -> `360 deg` Arachnid) + `%` adjustment + flight acceleration FOV scaling & post-New-Game `PlayerCharacterGenerator`; wired non-Pilot multi-role telemetry (`MultiplayerCrewRaceSync`), 20 Musical Modes, Lead-Ship Wake Smoothing, Dark Energy Core hazard, and Molecular Scoop (`Q`).
- [x] **Stage 13 (Vertical Slice Expansion 1 — Advanced Interior Hazards, Launch & Shortcuts):** Multi-deck ship-class layouts (`ShipLayouts.js`) & mid-race turbulence/fire/decompression hazards, Harpoon & Circular Spin-Up Launch Sequence with gravity lensing, Orbital Loop Shortcut Breach & Collapse, and optional extended song + 3-coordinate Galactic Position → 3-Note Planet Chord derivation.
- [x] **Stage 14 (Vertical Slice Expansion 2 — Deep Engineering & Discovery):** `M:N`/`NNN:NNN` component efficiency & per-physics-tick burnout, all 8 Fuels & 6 Power Plants with Plasma→Electrical conversion bottlenecks, Fog-of-War Tech Tree, and Species-Specific Repair Minigames.
- [x] **Stage 15 (Career Slice — Living Stations & Cargo/Hitching):** Procedural Restaurants, Clubs, Bars, and Factories alongside League Offices/Scrapyards/Shops; 5+ Story-Extensible Relationship Vectors (`Honour`, `Trust`, `Love`, `Financial`, `Aggression` + Story Axis) over Psychosocial/Zeroth Impressions; Elite-style Cargo Mass physics & Mega-Vessel Hitching tutorial.
- [x] **Stage 16 (Visual Polish, 2D Portraits & 3-Peer Distributed Net):** Optional 2D palette-swapped Species Sprite-Sheet Portraits, 3-Player Distributed P2P Tunnel Physics Consensus (slim interior-crew telemetry), and story-gated Galactic War / Alien Warp-Bubble incursion arcs.
- [ ] **Stage 17 (Playtest Balancing, E2E Benchmarks & Second-Game Proof):** Iterative playtest tuning (shield slide, jump-cancel curve, hyperspace/wormhole balance), local non-proxied `npm run test:playwright`, 60 FPS / 100-racer WebGL benchmarks across shader/scale presets, Ollama/Bitnet streaming polish, and non-racing `games/t13-chronicle-demo/` boundary proof (implemented).

## Open Platform Gates (Carried into Stage 17)
- [ ] **T05 / M0-E2E**: Run `npm run test:playwright` locally in an environment without `http_proxy` intercepting `localhost:5713/health`.
- [ ] **H01-Bench**: Execute live browser 60 FPS / 100-racer WebGL stress benchmark across target desktop & mobile GPUs.
- [x] **A03**: Build a small non-racing genre demo game (`games/t13-chronicle-demo/`) proving zero Wormhole Racers coupling in `src/t13ne/`.
- [ ] **H04**: Interactive live LLM consent/streaming polish against local endpoints — full Waves 23–27 architecture for T13NGE's distinct sovereign Rust AI (`T13-Grace` / "Grace", Gemma 4-distilled) + `Phantasm` ports specified in [LOCAL_AI_COGNITIVE_SPECIFICATION.md](./LOCAL_AI_COGNITIVE_SPECIFICATION.md).

## Future Native Engine & Cross-Engine Plugins (Stage 18+)
- [ ] **Native Rust (or C++) Engine Branch**: Port the canonical T13 Narrative Game Engine core into a native Rust or C++ library on a dedicated branch.
- [ ] **Godot / Unity / Unreal Engine Plugins**: Expose the native Rust/C++ T13 core via GDExtension / C# bindings / Unreal plugin for third-party engine integration.
