# Current-state assessment

Updated: 2026-12-02. This is a targeted assessment, not an exhaustive audit or proof of runtime behavior. Preserve unrelated work and verify the actual branch before continuing.

Status vocabulary: **Present** means code or data exists, not that it is production-ready. **Partial** means an inspected path has an explicit limitation. **Unverified** means the path needs an end-to-end test or closer rules review.

## Current implementation handoff

The shared goal is one T13 rules and narrative engine for tabletop/VTT play,
Wormhole Racers and future games. Simulation is not merely presentation: T13
capabilities and outcomes should inform physics, and measured simulation
conditions should inform appropriate T13 decisions. Rules, simulation units
and game-specific calibration must remain distinguishable.

### Implemented foundations

The UHPP [AvatarStage](../../src/t13ne/procgen/uhpp/AvatarStage.js) awaits
avatar generation before adding it to a scene and delegates through a shared
[AvatarCache](../../src/t13ne/procgen/avatar/AvatarCache.js) and
`sharedAvatarEngine` (also used by `PlanetaryOrbitScene`, with loading-screen
prewarm hooks on `ViewManager.toggleLoadingScreen` / `queueRaceRosterPrewarm`
and `LoaderManager` for multi-crew ships and ~100-racer rosters). When supplied
a Character with `facetweb.Stats` or a T13 `Descendant` (`context.descendant`),
`AvatarStage` derives Facet-based body proportions (`Burden`, `Nature`,
`Gossamer`, `Zeal`/`Inertia`), appearance (`Awe` clothing vividness, `Miasma`
skin tint and atlas mottling), and Formation surface material across all 24
Formation families (`FORMATION_PALETTES`, with Character Formation taking
precedence over species Formation); an explicit `avatarOptions.variant` takes
precedence. An initial species size adjustment matrix (`calculateSpeciesSize`
in [AvatarFacetBody](../../src/t13ne/procgen/avatar/AvatarFacetBody.js))
converts Human Nature Boon T13 Values from inches to centimetres (`Value * 2.54`)
and applies configured phenotype adjustments in order without assuming
universal sex modifiers, retaining the prior Nature-to-height ratio when no
species size rule is configured. The companion
[T13CharacterSheet](../../ttrpg-companion/src/components/T13CharacterSheet.js)
and character creator now populate `facetweb.Stats`, display centimetre height
and Formation material, render an `AvatarStage` preview, and list linked
Descendants with their Formation material and model inspection hook; in-game
Wormhole Racers crew/station character screens are not yet built. Because
`ttrpg-companion` is a view over the shared engine rather than a separate
application, companion components import canonical `src/t13ne/` modules
directly (no file mirroring).
Procedural avatars have a lit 512×512 body atlas and configurable painted
clothing coverage, with a UV raycast painting component.
The model maker is accessible from the game main menu and companion character
sheet: left-drag rotates by default; Paint mode enables left-drag painting,
right-drag rotates, and the wheel zooms. Undo restores the previous stroke or
loaded skin (up to 30 changes). Skin documents
can be saved and loaded; they validate atlas version, body plan and
regions. The editor also loads and saves 512×512 PNG atlases for external
painting. PNG files have no layout metadata: import requires confirmation and
cannot check compatibility. Keep a skin document for a layout-checked backup.
A character sheet with an ID can also save a skin in the local Codex
IndexedDB file store; reopening the sheet restores it. `AvatarStage` loads
the saved skin by character ID in the browser, or accepts an explicit
`skinDocument` or `skinStore`. Saved skins are stored separately from
character records and are local to the browser origin (including its port):
character exports and network synchronization do not yet include them. Game
and companion pages on different origins do not share these skins. Save a
skin document to transfer or back it up.

Species lore can supply `avatarSkins`, an array of objects with unique `id` and
24-bit integer `skinTone`, optionally `hairColor`, `clothing`, and
`clothingCoverage`. The first is the default; `skinId` selects another in
`AvatarStage`. Species without authored variants get a deterministic default
from their identity (or their existing `color`). Character seeds vary facial
proportions. These are procedural placeholders, not an authored species skin
catalog. Facial features are separate skinned meshes sharing the rig, with
independent atlas regions and basic expression previews; they remain simple
primitives, not a finished facial animation system. Humanoid eyes, brows and
mouth are separate polygonal markings fitted to the head rather than protruding
boxes; the nose has a faceted profile. The humanoid head and hair
cap have a raised crown and tapered jaw. The neutral body uses measured
head, shoulder, hip, elbow, knee and wrist landmarks; the neck and joint caps
have faceted cross sections, and the thigh and lower leg taper independently.
The torso overlaps the pelvis to close the waist gap. These remain separate
primitives, and hip and limb transitions
need refinement in motion. Facet-driven motion remains unimplemented. Hats,
armour plates and helmets may be separate accessories.

Intro sequencing now reports the system name and body count, signals completion
of the local flyby, retains other bodies when their meshes are visible, and
honours minimum scene durations. The ship showcase's preview scene is passed to
the ship factory. Camera continuity and the complete intro remain to be verified
as a continuous experience. Music key lookup now accepts Geometry's nested
frequency, and scene preloading no longer changes the playing track; the
requested listening and arrangement pass is still outstanding.

| Area | Current state and evidence | Boundary |
|---|---|---|
| Codex and Proficiencies | [CodexDB](../../src/t13ne/modules/codex/CodexDB.js), validation and identity helpers support custom Proficiencies and preserve Core records. A Proficiency needs a name, description and tags including at least one Facet; numeric IDs are not universally required. | Package-wide versioning, author verification and a complete creator workflow remain open. No complete Core list of Skills, Talents or Powers is assumed. |
| Descendants, T13 Species and components | [Descendants](../../src/t13ne/modules/characters/t13ne-descendants.js) retain or generate Incarna; [T13SpeciesDescendant](../../src/t13ne/modules/characters/T13SpeciesDescendant.js) now defines the canonical T13 Species-as-Descendant schema (Natural lineage Descendant + Formation Incarna + size/voice profiles), while [WormholeSpeciesAdapter](../../src/t13ne/games/wormhole-racers/WormholeSpeciesAdapter.js) maps Wormhole Racers' [SpeciesGenerator](../../src/t13ne/procgen/system/SpeciesGenerator.js) entries into T13's `'human'` and `'alien'` categories. | Annex-derived technology, appropriate Hitches and actual component/physics behavior are not yet fully integrated; hints in [ComponentFacetHints](../../src/t13ne/procgen/ships/components/ComponentFacetHints.js) are not mandatory classifications. |
| Session runtime & Stage 2–5 VTT / Companion slice | [T13Session](../../src/t13ne/modules/systems/T13Session.js), [T13SessionRules](../../src/t13ne/modules/systems/T13SessionRules.js), [T13SessionDramaCards](../../src/t13ne/modules/systems/T13SessionDramaCards.js), [T13SessionVTT](../../src/t13ne/modules/vtt/T13SessionVTT.js), [VTTTransportService](../../src/t13ne/modules/vtt/VTTTransportService.js), [VTTAuthService](../../src/t13ne/modules/vtt/VTTAuthService.js), [server/PermissionService](../../server/PermissionService.js), [server/index](../../server/index.js), [VTTBoardController](../../src/t13ne/modules/vtt/VTTBoardController.js), [VTTTokenBuilder](../../src/t13ne/modules/vtt/VTTTokenBuilder.js), [SessionCompanionBridge](../../ttrpg-companion/src/services/SessionCompanionBridge.js), [T13CharacterSheet](../../ttrpg-companion/src/components/T13CharacterSheet.js), [T13CardOrdealHud](../../ttrpg-companion/src/components/T13CardOrdealHud.js), and [T13RefereeConsole](../../ttrpg-companion/src/components/T13RefereeConsole.js) deliver **Milestone M2 (Playable Tabletop & VTT Vertical Slice)**: ECDSA P-256 (`ES256`) JWT + salted PBKDF2/HMAC challenge-response Referee elevation, interactive Character Sheet + Species Descendant roster & Test/Sway/Wound/VoiceFX controls, persistent Card/Ordeal HUD + VOIP strip + log, and Role-gated Referee Console with QuestSpread plots, secret notes, NPC spawner, Ordeal director, and snapshot save/restore. | Author Workbench (Stage 6) and Wormhole Racers physics/tunnel integration (Stages 7–9) remain ahead. |
| Audio, VOIP and Avatar puppeting | [SoundEngine](../../src/t13ne/core/SoundEngine.js) (5-bus mixer), [MusicCompositionRules](../../src/t13ne/modules/audio/core/MusicCompositionRules.js), [T13NE_AudioDirector](../../src/t13ne/modules/audio/t13ne-audio-director.js), [VoiceFXChain](../../src/t13ne/modules/audio/VoiceFXChain.js), [VOIPManager](../../src/t13ne/core/VOIPManager.js), [WebRTCManager](../../src/t13ne/net/WebRTCManager.js), [LiveAvatarController](../../src/t13ne/procgen/avatar/LiveAvatarController.js), [VTuberBridge](../../src/t13ne/procgen/avatar/VTuberBridge.js), [MorphManager](../../src/t13ne/procgen/avatar/MorphManager.js), and [AnimationBlender](../../src/t13ne/procgen/avatar/AnimationBlender.js) implement session-driven Foley/mood/rhythm cues, Mode-adherent voice leading, dynamic PeerJS/WebRTC VOIP over `voip` bus with T13 Species Descendant + 24 Formation voice FX (and accessibility dry-bypass), audio formant visemes, `INSECTOID`/`SPIDER` mandibles, and quantized VTT puppet packets. | Real-browser microphone/webcam hardware E2E remains manual/optional; automated tests verify WebAudio mixer, offline DSP, VAD hysteresis, dynamic peer routing, formant visemes, mandible rotation, and landmark slerp bounds. |
| Hitches and Facet rules | [HitchRules](../../src/t13ne/modules/mechanics/HitchRules.js) evaluates roles, matching triggers, Marks/Ruins and tier; [FacetRuleRegistry](../../src/t13ne/modules/mechanics/FacetRuleRegistry.js) provides extensible handlers and several Gnarl proposals. Explicit difficulty effects can affect a Dice Test. | This is not automatic Hitch discovery or a complete effect pipeline. Most Facet mechanics require further source-backed encoding, choices, state or adjudication. The Author confirmed a Quirk's maximum Bane is half the relevant Facet Boon numerically. |
| Rules catalog | [RuleCatalog](../../src/t13ne/modules/mechanics/RuleCatalog.js) combines source pages, Facet pages and sections; [RuleComponent](../../src/t13ne/modules/mechanics/RuleComponent.js) defines source-linked, revision-checked drafts stored in IndexedDB. | A Facet is a page, not a component per section. Draft classification is an unverified assertion; no verification, selection, enforcement or executable-rule pipeline exists. The original source JSON remains in use, including both distinct Character Arcs records. |
| Character I-Ching | [I-Ching](../../src/t13ne/modules/mechanics/t13ne-iching.js) calculates from 12 Facet pairs, permits a caller-provided tie choice, checks data, and exposes Gain and Unchanging power text. The changing-line lookup and `%` statblock-generation marker were corrected. | UI choice, consistent species generation, save/migration review and execution of powers and Gain conditions remain open. Previously saved hexagrams are not silently recalculated. |
| Quest spreads | [QuestSpread](../../src/t13ne/modules/mechanics/QuestSpread.js) and the [Cards API](../../src/t13ne/modules/mechanics/t13ne-cards-api.js) explicitly interpret a six-card spread; `Spread:InterpretQuest` accepts it in command context. The Author confirmed each card's two Tao bits represent the corresponding lines of the two hexagrams, bottom to top. | Interpretation does not automatically create or advance a Quest or Plot, resolve card effects, or apply Quest rules. It does not replace other card contexts. |
| Physics & Wormhole Tunnel (Stage 7) | [PhysXProvider](../../src/t13ne/core/physics/PhysXProvider.js) (native WASM + deterministic headless rigid-body backend with `addCapsule`, `addCompoundCollider`, `addConvexHull`, `addSoftBody`, `applyTorque`, material friction & `removeActor` cleanup), [AdvancedPhysicsEngine](../../src/t13ne/core/AdvancedPhysicsEngine.js), [HyperphysicsEngine](../../src/t13ne/core/HyperphysicsEngine.js) (`applyHyperphysics` + [PhysicalValueTest](../../src/t13ne/modules/mechanics/PhysicalValueTest.js)), [wormholeSong](../../src/t13ne/modules/minigames/adapters/wormhole/wormholeSong.js), [wormholeCourse](../../src/t13ne/modules/minigames/adapters/wormhole/wormholeCourse.js), [WormholeEnvironment](../../src/t13ne/procgen/galaxy/WormholeEnvironment.js), and [WormholeShader](../../src/t13ne/rendering/WormholeShader.js) deliver Stage 7: complex 3D spline topologies (`helix`, `loop`, `knot`, `orbital`, `compound`) with Parallel-Transport frames, gravitational lensing bends, orbital planetary perturbations, opening/closing funnels, ship-count & vortex-power tube scaling, multi-ship standing waves + opposite-node wall contact reaction forces, 23-tick 12D-cycled Perlin noise, per-system musical Keys/Modes/tunings, coupled fast complex breakbeats, Race Ordeal wall surface splits (`Fork`/`Cross` + melodic routes, `tunnelBranches: false`), and tunnel obstacles (`realspace-breach`, entry/exit `dragged-debris`, unofficial `mega-vessel` wave-squeeze corridors). | Playable race loop, pilot/crew stations, rival comms, and Racing Ordeal → `T13Session` wiring remain in Stages 8–9. |
| Stage 8 Playable Race Loop, Crew Stations, Ordeal Bridge & Procgen Overhaul | [T13ShipBlueprint](../../src/t13ne/procgen/ships/T13ShipBlueprint.js) (`createBasicWormholeRacer` "Sparrow Mk-I" with canonical T13 Descendant components priced in Wealth Sway via [SwayCosting](../../src/t13ne/procgen/sway/SwayCosting.js)), [ShipDesignerController](../../src/t13ne/games/wormhole-racers/ShipDesignerController.js) (corporate catalogs, conduit wiring subharmonics, 4-deck interior, Wealth Sway swaps), [WormholeFlightController](../../src/t13ne/games/wormhole-racers/WormholeFlightController.js), [CrewStationsController](../../src/t13ne/games/wormhole-racers/CrewStationsController.js), [WormholeRaceScene](../../src/t13ne/scenes/WormholeRaceScene.js), [RacingOrdealBridge](../../src/t13ne/games/wormhole-racers/RacingOrdealBridge.js), [CultureProfile](../../src/t13ne/procgen/culture/CultureProfile.js) + [TechniqueAnnexes](../../src/t13ne/procgen/culture/TechniqueAnnexes.js) + [CreationOrdeal](../../src/t13ne/procgen/sway/CreationOrdeal.js), [MaterialSkins](../../src/t13ne/procgen/skin/MaterialSkins.js), and [PropCatalog](../../src/t13ne/procgen/props/PropCatalog.js) + [PropMeshBuilder](../../src/t13ne/procgen/props/PropMeshBuilder.js) deliver **Milestone M3 (Playable Racing Vertical Slice)** and Stage 8.4 procedural generation overhaul. | Multi-crew WebRTC networking (Stage 9.2) and release profiling/hardening (Stage 9.3) remain ahead. |
| Stage 9.1 Causal Galactic → Station Economy, Pacts, Yarn Social Ages & Historical Plots | [GalacticHistory](../../src/t13ne/procgen/galaxy/GalacticHistory.js), [GalacticTimelineGenerator](../../src/t13ne/procgen/galaxy/GalacticTimelineGenerator.js), [TerritoryManager](../../src/t13ne/procgen/galaxy/TerritoryManager.js), [SystemHistoryGenerator](../../src/t13ne/procgen/system/SystemHistoryGenerator.js), [SystemGenerator](../../src/t13ne/procgen/system/SystemGenerator.js), [PlanetarySystemGenerator](../../src/t13ne/procgen/system/PlanetarySystemGenerator.js), [T13PactSocialAges](../../src/t13ne/modules/mechanics/T13PactSocialAges.js), [T13HistoricalPlots](../../src/t13ne/modules/narrative/T13HistoricalPlots.js), [T13NarrativeGenerator](../../src/t13ne/modules/ai/T13NarrativeGenerator.js), and [Referee](../../src/t13ne/modules/systems/t13ne-referee.js) form one causal pipeline: Galactic **Mythic Cycle** → **Modern Cycle** (`mythicTraces`), Era `Epic` → Event `Arc` → Local System `Epic`/`Volume` → Planetary `Volume`/`Arc`/`Story` Plots with Yarn Card Plot Significators, universal `locationStory` (`origin` + `historicalEvents`) on every planet/system/station, explicit `PlotHook` (`isQuest: false`) separation from `QuestSpread`, all 54 Yarn Card Social Ages (`cards.json`), `Dominion` Incarna `Pact` Descendants across species/peoples, inhabitants, societies, corporations, leagues, stations, and crews (Extras `Vex`/`Chorus`/`Cast` + at best `Grunt`s for planetary/system populations), hierarchical `deriveLocalSeed` seed adjustments with on-demand regeneration of local Pact groups, hooked background Characters, non-forced Player Hook offers, ephemeral Character Histories + 1–2 ongoing personal Plots, and Referee historical summary/flavor brief generation. [StationEconomyController](../../src/t13ne/games/wormhole-racers/StationEconomyController.js) and [CampaignLoopController](../../src/t13ne/games/wormhole-racers/CampaignLoopController.js) connect `GalaxyMapScene` → `LocalSpaceScene` → [PlanetaryOrbitScene](../../src/t13ne/scenes/PlanetaryOrbitScene.js) → [DialogueScene](../../src/t13ne/scenes/DialogueScene.js) → [ShipyardScene](../../src/t13ne/scenes/ShipyardScene.js) → [WormholeRaceScene](../../src/t13ne/scenes/WormholeRaceScene.js). | Stage 9.3 profiling & security audit remain ahead. |
| Stage 9.2 Multiplayer Crew, VOIP & Race Synchronization | [MultiplayerCrewRaceSync](../../src/t13ne/games/wormhole-racers/MultiplayerCrewRaceSync.js), [VOIPManager](../../src/t13ne/core/VOIPManager.js), [VoiceFXChain](../../src/t13ne/modules/audio/VoiceFXChain.js), and [WebRTCManager](../../src/t13ne/net/WebRTCManager.js) synchronize multi-player 5-role crew stations (`pilot`, `navigator`, `engineer`, `gunner`, `marine_security`) aboard shared ships with role-authorized actions, `ship_intercom` vs `race_open` VOIP with Species/Formation Voice FX + `accessibilityBypass`, graceful AI Chorus takeover on disconnect + reconnect restoration, competing rival telemetry sync, and packet trust-boundary validation (`multiplayer-crew-race-sync` suite #13 in [T13EngineTestbench](../../src/t13ne/modules/workbench/T13EngineTestbench.js); **286** passing Node tests). | Real-browser multi-peer hardware audio/frame profiling & security audit belong to Stage 9.3. |
| Stage 9.3 Engine Camera/LOD Optimization, 60/30/15 FPS Governor, Pause/Settings/Save & Security Audit | [PerformanceMonitor / EnginePerformanceGovernor](../../src/t13ne/core/PerformanceMonitor.js), [UnifiedLODManager](../../src/t13ne/procgen/lod/UnifiedLODManager.js), [UnifiedCameraController](../../src/t13ne/core/UnifiedCameraController.js), [CommsWindowController](../../src/t13ne/core/CommsWindowController.js), [WormholeEnvironment](../../src/t13ne/procgen/galaxy/WormholeEnvironment.js), [GameSettingsStore](../../src/t13ne/core/GameSettingsStore.js), [SaveGameManager](../../src/t13ne/core/SaveGameManager.js), [PauseMenu](../../src/t13ne/core/ui/components/PauseMenu.js), [SettingsMenu](../../src/t13ne/core/ui/components/settingsMenu.js), and [SecurityPrivacyAuditor](../../src/t13ne/core/SecurityPrivacyAuditor.js) implement 60/30/15 FPS diegetic subsystem shedding while protecting wormhole integrity, rival ship visibility, and base manual flight controls; persistent 1st/3rd person unified controls across ship interior and flight; zero-alloc wormhole radius/trig paths; versioned save/load slots; and runtime security/privacy auditing (**14** Testbench suites; **292 / 292** passing Node tests). | Playwright browser E2E suite (`npm run test:playwright`) still needs execution in a clean local terminal without `http_proxy` intercepting `localhost:5713/health`. |
| Stage 10 Zippable `games/wormhole-racers`, Leagues, Wireframe Simulators, Weapons, Stories & P2P Lobby | [games/wormhole-racers](../../games/wormhole-racers/index.html), [package_game_zip.mjs](../../scripts/package_game_zip.mjs), [LeagueDirectory](../../src/t13ne/games/wormhole-racers/LeagueDirectory.js) (Orbital -> System -> equal Level 3 `Core` / `Arm & Spur` / `Rim` -> Apex `Galactic`), [LeagueSimulatorController](../../src/t13ne/games/wormhole-racers/LeagueSimulatorController.js), [WormholeWeaponsCatalog](../../src/t13ne/games/wormhole-racers/WormholeWeaponsCatalog.js), [YarnTellerRegistry](../../src/t13ne/games/wormhole-racers/YarnTellerRegistry.js) (13 installable Story Modules + mature opt-in gating), [TheRookieModule](../../src/t13ne/games/wormhole-racers/TheRookieModule.js), [QuickPlayController](../../src/t13ne/games/wormhole-racers/QuickPlayController.js), [MultiplayerLobbyController](../../src/t13ne/games/wormhole-racers/MultiplayerLobbyController.js), and anti-save-scum Chi Save/Load + diegetic UI masking (**15** Testbench suites; **297 / 297** passing Node tests). | Playwright browser E2E suite remains to be run locally outside `http_proxy`. |
| Stage 11 Remappable Controls, Plot/Yarn Warp Monster Embodiments, Psychosocial State Machines & Bridges, Extended T13 Rules, Module Rule Modifiers & Documentation Overhaul | [Controls](../../src/t13ne/core/Controls.js) (`DEFAULT_CONTROL_ACTIONS`, primary/secondary/gamepad remapping, conflict swap, live capture, unified 1st/3rd-person sampling) synced with [SettingsMenu](../../src/t13ne/core/ui/components/settingsMenu.js) & [GameSettingsStore](../../src/t13ne/core/GameSettingsStore.js); [T13MonsterSystem](../../src/t13ne/modules/mechanics/T13MonsterSystem.js) (all 24 Facets + all 5 canonical Monster Tiers `Banal`..`Twisted` + Boon/Value table helpers) & [WormholeWarpMonsters](../../src/t13ne/games/wormhole-racers/WormholeWarpMonsters.js) (Plot Warp Fray/Snag, Yarn Spend & Monstrous Location Embodiments + Weft Recoil, zero random encounter tables); [T13PsychosocialStateMachine](../../src/t13ne/modules/systems/ordeals/T13PsychosocialStateMachine.js) & [WormholePsychosocialAdapter](../../src/t13ne/games/wormhole-racers/WormholePsychosocialAdapter.js) (shared Species Spaces + Role/Mentor Bridge Nodes across all 5 canonical complexities); [T13ExtendedRules](../../src/t13ne/modules/mechanics/T13ExtendedRules.js), canonical [NarrativeTricks](../../src/t13ne/modules/systems/ordeals/t13ne-narrative-tricks.js), [Snapfire](../../src/t13ne/modules/systems/ordeals/t13ne-snapfire.js), per-module `T13RuleSettings` overrides in [YarnTellerRegistry](../../src/t13ne/games/wormhole-racers/YarnTellerRegistry.js), legacy archival into [docs/archive/](../archive/README.md), and strictly diegetic [docs/wormhole-racers/](../wormhole-racers/README.md). | Automated tests verify all mechanics, Testbench suites #16–#17, and zero diegetic leaks; Playwright browser E2E remains pending local non-proxied run. |
| Procedural worlds and ship components | [PlanetSurfaceGenerator](../../src/t13ne/procgen/planet/PlanetSurfaceGenerator.js), [VegetationGenerator](../../src/t13ne/procgen/planet/VegetationGenerator.js), [BuildingGenerator](../../src/t13ne/procgen/planet/BuildingGenerator.js), [LocationLayoutGenerator](../../src/t13ne/procgen/planet/LocationLayoutGenerator.js) (seedable [ndwfc](../../src/t13ne/utils/ndwfc.js) + `ProcGen.fbm3D` settlement streets, paths, buildings & dense foliage), and [PlanetaryRenderer](../../src/t13ne/rendering/PlanetaryRenderer.js) (`InstancedMesh` flora LODs, 4-level [LODPolicy](../../src/t13ne/procgen/lod/LODPolicy.js) building LODs, shared [MaterialSkins](../../src/t13ne/procgen/skin/MaterialSkins.js) `MeshLambertMaterial` textures) render culture-styled planetary surfaces. [UHPPPropBuilder](../../src/t13ne/procgen/uhpp/UHPPPropBuilder.js), [ComponentBrochureGenerator](../../src/t13ne/procgen/ships/ComponentBrochureGenerator.js), and [ShipAssembler](../../src/t13ne/core/ship/ShipAssembler.js) route meshes and ship LODs through `MaterialSkins` and `LODPolicy`. | Biome history/civilization causality, navigation discovery, exterior-to-interior transitions, and browser 60 fps / 100-racer profiling belong to Stage 9. |
| Builds and trust | Deployment/static-copy changes and bounded P2P payload handling were made; whole Character objects are no longer broadcast by the changed path. | Payload validation is not authentication, authorization, privacy enforcement, sandboxing or a distributed compute scheduler. Both applications still need end-to-end validation. |

### Source and authority decisions already made

- Compare relevant original PHP, authored rules, current data and JavaScript
  for each substantial rules change; do not assume any one implementation is
  always correct or silently copy known defects. Record discrepancies and
  consult the Author when a rule remains ambiguous.
- The legacy I-Ching changing-line `% 63` wraps the last hexagram incorrectly;
  the Author confirmed `% 64` was intended. Current JavaScript instead
  validates indexes. The legacy Quest trigram arithmetic cannot represent all
  hexagrams; the card-to-line mapping above was confirmed by the Author.
- The Core is immutable during play but authorized maintainers can release
  canonical revisions. Verification, authorization and execution isolation
  are separate. A local trusted JavaScript handler is not a sandbox for
  downloaded code.
- Individual rule pages can contain required and optional extractable rules.
  Cards have context-dependent uses and interpretations; do not collapse
  Quest, Ordeal, Tarot, Wound and other uses into one meaning.

### Remaining work, in practical order

1. **Establish reproducible parity and state.** Trace rules against PHP and
   later authoritative sources, reconcile the root and companion consumers,
   verify save compatibility and migrations, and establish versioned session,
   authority and event contracts. Preserve source distinctions and record
   unresolved discrepancies rather than overwriting old data.
2. **Make rule components usable.** Add source/version provenance,
   authorized verification, game/referee selection, dependency validation,
   import/export and explicit execution permissions. Implement one selected
   rule through a real Test/Hitch outcome with persistence and replay tests;
   extend state machines around actual lifecycles rather than replacing them
   wholesale.
3. **Complete Character I-Ching.** Connect player tie choices to creation and
   editing; assess species and other generation paths against Facet pairing
   rules; preserve existing saves and choices. Encode and test Unchanging
   powers and changing-line effects individually against PHP and rules. Avoid
   treating display text as an executable power.
4. **Model Gains without forcing every condition into one category.** Define
   observations, contextual evidence, rule-specific matchers or explicit
   player/referee adjudication, authority, deduplication, effects and an
   audit trail. Reconcile the existing manual `IChing:GrantReward` command,
   including unsupported reward types and condition/authority checks.
5. **Connect Quest, Yarn cards and Plots.** Trace the PHP spread and Plot
   implementations and source card contexts; carry interpreted hexagrams,
   trigrams, line rules and card roles into a persistent Quest/Plot lifecycle.
   Define choices, completion, effects and role authority; test draw,
   interpretation, play, persistence and continuation. Do not equate an
   AI-generated narrative or command with an authorized rules outcome.
6. **Complete physics integration.** Verify and repair the actual PhysX
   provider and runnable scene, then connect Character and Annex/Descendant
   properties, suitable Hitches, units and author-approved calibration in
   both directions. Test a real physical interaction with recorded inputs and
   observable results; account for physics nondeterminism, repeated forces,
   authority and simulation observations. Do not claim movement from a mock
   provider test.
7. **Finish remaining rule families and products.** Encode Criticals,
   Failures, Gnarls and other cross-Facet systems with their real choices and
   timing. Then verify a tabletop/VTT session and a playable race using the
   shared engine, including multiplayer privacy and recovery.

The broader dependencies and acceptance gates are in the
[roadmap](roadmap.md). These items describe unfinished work, not a claim that
the current prototypes implement complete rules.

### Latest validation

- `npm test` (`npm run test:node`): **260 Node tests passed (`fail 0`)**, including deterministic procedural world, biome/POI, low-poly renderer, asteroid/comet, ship interior, T13 Descendant component, brochure, and scrapyard coverage alongside Stages 1–8.
- Offline asset manifests generated via `npm run index:models` and `npm run index:audio`: [model-catalog.v1.json](../../public/data/manifests/model-catalog.v1.json) (**239 models, 366.47 MB, 5 duplicate groups, 39 attributed / 200 unverified**) and [audio-catalog.v1.json](../../public/data/manifests/audio-catalog.v1.json) (**7,207 audio files, 12,064.60 MB, 3 duplicate groups, WAV header duration/sample-rate/BPM hints, 0 attributed / 7,207 unverified**).
- Stage 6 Workbench & Packaging modules ([t13ne-editor.js](../../src/t13ne/modules/systems/t13ne-editor.js), [T13PackageManager.js](../../src/t13ne/modules/workbench/T13PackageManager.js), [AssetCatalogIndexers.js](../../src/t13ne/modules/workbench/AssetCatalogIndexers.js), [t13ne-chars-UI.js](../../src/t13ne/modules/workbench/t13ne-chars-UI.js), [t13ne-knots-UI.js](../../src/t13ne/modules/workbench/t13ne-knots-UI.js), [t13ne-codex-UI.js](../../src/t13ne/modules/workbench/t13ne-codex-UI.js), [t13ne-asset-browser.js](../../src/t13ne/modules/workbench/t13ne-asset-browser.js)) deliver **Milestone M4 (Creator & Dev-Ready Engine)**, wired into Companion Author Mode (`Knots & Annexes`, `Characters & Species`, `Packages & Assets`).
- Both T13 Companion shell (`ttrpg-companion/css/styles.css`, `index.html`) and companion Shadow DOM widgets (`T13CharacterSheet`, `T13AnnexWidget`, `T13ProficiencyWidget`, `T13CardOrdealHud`, `T13RefereeConsole`, `T13VttCanvas`) now share T13's weirdfiction sci-fi fantasy aesthetic derived from `wordpress_legacy/` CSS and `/media/images/` assets (clockwork cog watermark, twilight indigo cosmos, orichalcum brass `double`/`ridge` framing, swirl textures, legacy map backdrops).
- `npx playwright test tests/t13ne_companion.spec.cjs tests/t13-stage5-vtt-e2e.spec.cjs`: **2 Playwright E2E suites passed** (`22.8s`), verifying two-client Referee + Player session join over WebSocket, ES256 challenge-response Referee elevation/de-elevation with zero hardcoded secrets, hidden token & secret note non-disclosure, Insectoid Species Descendant character creation, VTT token spawn/move, T13 Dice Test resolution, private hand draw & Ordeal stage card play, synthetic avatar puppet frame sync, page reload session recovery, and REST snapshot/restore convergence.
- Both Vite/Rollup production module graphs (`vite.config.js` to `dist-build/` and `ttrpg-companion/vite.config.js` `--mode player` / `--mode referee` to `dist-ttrpg/`) bundle cleanly without overwriting tracked `dist/`, and the legacy `ttrpg-companion/src/t13ne/` directory remains deleted. Large-chunk warnings remain.
- Cross-referenced duplicate `FacetAdjectives` Boon rungs against `wordpress_legacy/includes/class-t13-ne-facets.php`: Phoenix (two Boon 12 entries), Enigma (two Boon 16 entries), Liberty (two Boon 32 entries) and Trial (Boon 14 `Competitive` in two fields) exist verbatim in legacy PHP; `adjectiveForBoon` deterministically selects the later entry. Canonical facet data was preserved pending Author confirmation.

## Earlier baseline assessment

The following inventory records the 2026-11-02 assessment. It may describe
issues subsequently addressed in the handoff above; retain it as historical
context rather than treating every statement as current.

## What exists

| Area | Evidence | Assessment |
|---|---|---|
| Engine composition | [T13NE](../../src/t13ne/T13NE.js) imports mechanics, narrative, AI, VTT and presentation infrastructure. | Present, but browser/application lifecycle and rule modules are closely coupled. Headless reuse and multiple independent sessions are unverified. |
| Rules and data | [Mechanics](../../src/t13ne/modules/mechanics/), [ordeals](../../src/t13ne/modules/systems/ordeals/), [rules](../rules/) and codex data exist. | Broad implementation, but file existence is not rules conformance. Map each rule and edge case to executable tests and an owner-reviewed source. |
| Cards and authoring | [Cards API](../../src/t13ne/modules/mechanics/t13ne-cards-api.js) identifies missing play/discard command triggers; [editor](../../src/t13ne/modules/systems/t13ne-editor.js) labels merge/cut logic a placeholder. | Partial; do not treat all card effects or authoring operations as implemented. |
| Persistence | [GameState](../../src/t13ne/modules/systems/t13ne-gamestate.js) saves several subsystems, but describes its character serialization as simplified and assumes some object graphs are serializable. [Referee](../../ttrpg-companion/src/t13ne/modules/systems/t13ne-referee.js) supports local save slots. | Save/load exists; completeness, migration and deterministic continuation are unverified. |
| Plugins | [PluginManager](../../src/t13ne/core/PluginManager.js) has registration and exposed APIs, but discovery is Vite-specific and named after Wormhole Racers; [engine README](../../src/t13ne/README.md) still describes T13 as a plugin while the manager treats it as core. | Present; public extension contract and documentation need reconciliation. |
| Racing | [GameEngine](../../src/t13ne/core/GameEngine.js) initializes a galaxy, narrative cycle and a prototype ship; [Wormhole Racers design](../../WormholeRacers.html) describes a race. | World and simulation scaffolding exist. A complete race loop and automated end-to-end test were not found in the inspected scene/controller paths. A genre-neutral course contract and two course adapters (Wormhole and planet surface) exist with unit tests. The Wormhole adapter restricts engine tuning to the engine mode (Ionian by default) and adds instability where the tuning is not a note in a segment's mode; a key may transpose its mode by a root ratio, so the final choruses need their own tuning. Mode is used in this sense to avoid confusion with the T13 Scale. The adapters are not yet wired to a scene, the Ordeal manager or the T13 authority. Runtime-loaded or unexplored components could change that conclusion. |
| Simulation and narrative | [GameEngine](../../src/t13ne/core/GameEngine.js) derives world/start context using T13. | Initialization bridge exists; a verified round trip from race events to T13 consequences and back was not found. |
| Companion | [main.js](../../ttrpg-companion/main.js) starts a companion, provides plot/character/VTT controls and networking hooks; [VTTManager](../../ttrpg-companion/src/t13ne/modules/vtt/VTTManager.js) handles ordeal scene lifecycle. | Partial. Network authority, hidden information, turn and dice arbitration, and recovery need end-to-end verification. |
| Duplicate engines | Canonical [root engine](../../src/t13ne/) and a legacy duplicate `ttrpg-companion/src/t13ne/` directory exist; `ttrpg-companion/vite.config.js` aliases `/src/t13ne` to `../src/t13ne`. | Author confirmed `ttrpg-companion` is a view, not a separate app: companion views must import canonical `src/t13ne/` modules directly rather than mirroring files. The legacy `ttrpg-companion/src/t13ne/` copy should be audited for any unmerged edits and retired. |
| Network and compute | [P2P manager](../../ttrpg-companion/src/t13ne/core/P2PNetworkManager.js) wraps PeerJS. [Server](../../server/index.js) offers benchmark registration and task assignment; [compute worker](../../src/t13ne/net/computeWorker.js) calculates wormhole samples. | Transport and compute prototypes are separate. A complete scheduler, result routing, fault handling and application consumer were not established. PeerJS does not provide scheduling by itself. |
| Character models | [AvatarEngine](../../src/t13ne/procgen/avatar/AvatarEngine.js) builds PS1-style low-poly procedural skinned rigs across 14 [body plans](../../src/t13ne/procgen/avatar/BodyPlanSchema.js) via [AvatarLowPoly](../../src/t13ne/procgen/avatar/AvatarLowPoly.js), with dynamic Lambert lighting, independently mapped 512×512 atlas regions, 24 Formation surface palettes, `Awe` vividness, `Miasma` tint/mottle, species size matrix (`cm`), separate rigged facial features, 10 face morphs and `bend_<joint>` morphs, cached via [AvatarCache](../../src/t13ne/procgen/avatar/AvatarCache.js). The optional FBX humanoid is separate. [AvatarStage](../../src/t13ne/procgen/uhpp/AvatarStage.js) drives both Character (`T13CharacterSheet`) and `Descendant` avatars. The [model maker](../../src/t13ne/procgen/avatar/AvatarModelMaker.js) supports direct UV painting, layout-checked skin documents, raw PNG atlases and local per-character skin storage. [Rig](../../tests/t13-avatar-rig.test.js), [facets](../../tests/t13-avatar-facets.test.js), [stage](../../tests/t13-avatar-stage.test.js), [atlas](../../tests/t13-avatar-atlas.test.js) and [cache](../../tests/t13-avatar-cache.test.js) tests cover the procedural foundation. | Sculpting, UV-layout and weight-painting tools, authored species/cultural outfits, Facet-driven motion/animation, dedicated portrait/speaking/3D-VTT-token renderers, and browser 100-avatar WebGL frame benchmarks remain incomplete. PNGs cannot verify layout compatibility. The UHPP environment pipeline has not been verified end-to-end. |
| Geometry | [Gematria](../../src/t13ne/modules/world/t13ne-gematria.js), [geometry](../../src/t13ne/modules/world/t13ne-geometry.js), [legacy PHP](../../wordpress_legacy/includes/class-t13-ne-geometry.php) and [updated implementation](../../updatedgeometry/agenticGematria.ts) coexist. | PHP-compatible additive digraph scoring was selected and partially integrated; harmonics, impressions, agent decisions and all consumers still need comparison and behavioral tests. The updated C and TypeScript disagree about digraph scoring. |
| Validation | [Tests](../../tests/) include companion smoke and gematria tests. | Coverage is limited; tests do not establish end-to-end racing, multi-client VTT or full rules conformance. |

## Known baseline and limitations

- The previous companion build failed because `peerjs` was declared but absent from the local installation. The previous main build was stopped before completion. Neither product build is currently verified. Restore dependencies according to the lockfile only after checking manifest/lockfile consistency and without destroying local work.
- The previous gematria tests passed, but they do not prove full geometry parity. Their existence does not establish that geometry guidance reaches all decision paths.
- `dist/` had tracked and untracked changes during this assessment, including changes produced by a previously stopped build. Treat it as user work until provenance is confirmed; do not clean or overwrite it casually.
- Companion authorization includes client-side state and an offline path. This is not sufficient evidence for a secure shared-session permission model. Inspect server and peer enforcement separately; do not claim a specific exploit without a dedicated review.
- Existing documentation describes capabilities and desired design; it is not acceptance evidence. The root README's quick start and the companion's actual configuration should be verified before relying on them.

## What has not been established

This assessment has not executed a complete play session, enumerated every module, compared every T13 rule with its implementation, validated multiplayer across networks, benchmarked racing, or tested releases. It does not declare uninspected systems absent. Establish a reproducible baseline and a rule-by-rule traceability matrix before labeling a subsystem complete.

## Highest-risk uncertainties

1. What exactly is authoritative when tabletop rules, PHP, JavaScript and updated data disagree?
2. Which session state is authoritative, durable and visible to each role across reconnects?
3. Can the two engine trees be unified without changing save formats, rules behavior or application imports?
4. What observable contract translates real-time simulation events into narrative outcomes without conflating physics with rules?
5. Which authoring operations are real and round-trip safely, rather than only rendering an editor?
6. What is the minimum playable slice for both tabletop and racing that proves the shared platform is actually reusable?
