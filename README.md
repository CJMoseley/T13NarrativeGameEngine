# T13 Narrative Game Engine, TTRPG Companion & Wormhole Racers

A comprehensive, procedurally-driven narrative game engine, 3D Virtual Tabletop (VTT) companion for the **T13 TTRPG** system, and platform for standalone games including **Wormhole Racers**.

## Key Features
- **Canonical T13 Narrative & Rule System**: Full 24-Facet web, Yin/Yang Tao & Facet Sway, Chi, Yarn, Twists, I-Ching & Quest Spreads, Narrative Loom & Causal Historical Plots, 54 Yarn Social Ages, Pacts, Monster Tiers & Plot/Yarn Warp Embodiments, Psychosocial Action Space State Machines & Bridge Nodes, and per-session `T13RuleSettings`.
- **PhysX WASM Physics & Procedural Worlds**: Deterministic `PhysXProvider` (`physx-js-webidl`) + headless rigid-body runtime, `UnifiedLODManager`, `EnginePerformanceGovernor` (60/30/15 FPS resilient degradation), and procedural terrain/flora/settlement/ship synthesis.
- **3D VTT & Multi-Client Companion**: Role-gated Referee/Player views (`ttrpg-companion/`), ECDSA P-256 (`ES256`) session auth, spatial audio & T13 Species Voice FX over WebRTC VOIP, and procedural avatar puppeting.
- **Standalone Game Distribution (`games/wormhole-racers/`)**: Separate standalone racing application featuring unified 1st/3rd-person controls, fully remappable Keyboard/Mouse/Gamepad settings, 4-tier Galactic Leagues, Wireframe Simulators, P2P multiplayer (`coop_crew`, `vs_racers`, `multi_crew_fleet`), and 13 installable Story Modules with strict diegetic UI masking.
- **Author Workbench & Testbench**: Integrated `T13EngineTestbench` with **17** interactive & headless subsystem suites, procedural Synth/DAW music engine (`T13ProceduralComposer`), and package export tools.

## Project Structure
- [docs/README.md](docs/README.md): **Master Documentation Hub** (T13 Engine, Rulebook, Guides, Wormhole Racers & Legacy Archive).
- `src/t13ne/`: Canonical T13 Narrative Engine core modules (`core/`, `modules/`, `procgen/`, `scenes/`, `rendering/`, `wasm/`, and game adapters under `games/wormhole-racers/`).
- `games/wormhole-racers/`: Standalone build entry, PWA manifest, and ZIP packager (`dist-games/wormhole-racers.zip`).
- `ttrpg-companion/`: Player & Referee VTT companion view over `src/t13ne/`.
- `server/`: Express + WebSocket canonical session server, permission gate, and static benchmark API.
- `tests/`: Automated Node test suite (`npm run test:node`) and Playwright suite.

## Quick Start
```powershell
npm install

# Run T13 Engine / Workbench (http://localhost:5713)
npm run dev

# Run TTRPG Companion Player or Referee client (http://localhost:5714)
npm run companion:dev:player
npm run companion:dev:referee

# Build & zip standalone Wormhole Racers into dist-games/wormhole-racers.zip
npm run package:wormhole-racers

# Run full Node test suite + all 17 Engine Testbench suites
npm run test:node
```

## Documentation Links
- [Documentation Hub](docs/README.md)
- [Wormhole Racers Player Handbook](docs/wormhole-racers/README.md)
- [Wormhole Racers Controls & Settings](docs/wormhole-racers/CONTROLS.md)
- [Standalone Wormhole Racers Guide](games/wormhole-racers/README.md)
- [Developer & Maintenance Guide](docs/guides/DevelopersGuide.md)
- [Standard Player's Guide](docs/guides/PlayersGuide.md) | [Hero's Guide](docs/guides/HeroGuide.md) | [Yarn-Teller's Guide](docs/guides/YarnTellerGuide.md) | [Referee's Guide](docs/guides/RefereesGuide.md) | [Author's Guide](docs/guides/AuthorsGuide.md)
- [Session Plugins & Gain System Guide](docs/guides/PluginsAndGainsGuide.md)
