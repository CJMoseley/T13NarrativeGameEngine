# TODO: Staged Plan — T13 Engine, VTT, and Wormhole Racers

Last updated: 2026-11-27

Baseline: `npm run test:node` passes **207 tests** (Stages 1, 2, 3 & 4 complete on branch `feat/staged-engine-vtt-wormhole`), and both root (`vite.config.js`) and companion (`ttrpg-companion/vite.config.js`) Rollup bundles resolve cleanly against the single canonical `src/t13ne/` source tree (`ttrpg-companion/src/t13ne/` has been retired). Remaining Facet-role/body-language confirmations and authored cultural outfit catalogs stay parked in [TODO-avatars.md](./TODO-avatars.md), while **3D modelling/sculpting upgrades, audio/VOIP overhaul, T13 species voice effects, and Avatar puppeting** have been pulled directly into the active VTT pass (Stages 3–4 below).

## Standing Rules & Product Boundaries

- **Authoritative rules:** The rulebook in `docs/rules/` is authoritative. Compare legacy PHP (`wordpress_legacy/`), current JSON, and JS before encoding ambiguous mechanics; record discrepancies for Author review rather than silently guessing.
- **Terminology:** Use **"Mode"** for the musical key-set concept, never "Scale". **Scale** is reserved strictly for T13.
- **Single engine, multiple views/games:**
  - `src/t13ne/` (core mechanics, narrative, Codex, Ordeals, VTT runtime, Avatars/UHPP, modelling tools, audio/VOIP/puppeting infrastructure) is the genre-agnostic **T13 Narrative Game Engine**.
  - `ttrpg-companion/` is a **view** over `src/t13ne/`, not a separate app. Never mirror or copy engine files into `ttrpg-companion/src/t13ne/`.
  - Galaxy, galactic history, stellar system, planet, corporation, and modular ship generators—along with space/orbital/shipyard scenes and Wormhole course adapters—belong to **Wormhole Racers**, built *on top of* the T13 Engine rather than baked into core engine boot.
- **T13 Species vs. Wormhole Racers Species:**
  - **T13 species and Wormhole Racers species are not the same specification or catalog.**
  - In **T13**, species, bloodlines, and genetics are typically specified as **Descendants** (specifically Natural `Nature` Descendants per `docs/rules/Patterns-Extras-Descendants.md`, paired with Character/Pattern **Formation Incarna** when modelling non-flesh beings such as `Trial` metal/cyborgs, `Burden` stone/golems, `Phoenix` fire/plasma, `Fury` liquid, `Gossamer` gas, `Awe` spirits, `Dominion` hive minds, `Wyrd` fae, etc.).
  - **Wormhole Racers species** (`SpeciesGenerator.js` / `05_Species.md`: Humans, Theriocephalics, Drones, The First, Draco, Kathorri, Vemlek, Grenk, Thf-Thf, and procedural species) are a **setting-specific subset** within the `"Humans"` and `"Aliens"` of T13, bridged via an adapter onto T13 Species Descendants + Formation Incarna.
- **Visuals & performance:** Keep dynamic lighting (`MeshLambertMaterial`) unless baked lighting is an explicit user setting; target PS1/PS2-era low-poly model detail.
- **Workflow discipline:** Keep `npm run test:node` green at every stage, update `docs/architecture/current-state.md` as capabilities land, clean up temporary harnesses, and **do not commit unless asked**.

---

## Development Stages Overview

| Stage | Focus | Target Cadence | Exit Gate (Definition of Done) |
| :--- | :--- | :--- | :--- |
| **Stage 1** | Engine Boundary, Species Contract & Headless Session | Days 1–3 | Legacy `ttrpg-companion/src/t13ne/` retired; Wormhole Racers decoupled from T13 boot; T13 Species-as-Descendant contract defined; concurrent headless `T13Session` instances pass in Node. |
| **Stage 2** | Authoritative T13 Rules & Ordeal Execution | Days 3–6 | T13 Tests (Dice, Card Draw, Value), multi-deck Card play/prepare/discard, Ordeal Stages/Rounds/Stakes, Hitches, Wounds, Sway, and Plots execute deterministically via `T13Session`. |
| **Stage 3** | VTT Service, 2D/3D Tabletop & Modelling Tools | Week 1–2 | Role-filtered VTT transport protects private Hands/Referee secrets; `<t13-vtt-canvas>` supports Top-Down 2D + 3D Orbit, token drag/snap, 3D Avatar/Descendant tokens, and upgraded low-poly sculptor/UHPP modelling tools. |
| **Stage 4** | VTT Audio, VOIP, T13 Species Voice FX & Puppeting | Week 2 | Unified WebAudio bus + composition pass; WebRTC/PeerJS VOIP with T13 Species (`Descendant`/Formation) voice modulation FX; audio + webcam Avatar puppeting (`LiveAvatarController`) verified by automated tests. |
| **Stage 5** | Playable Companion Views & Referee Console | Week 2–3 | **Playable Tabletop Slice (M2):** Referee and Player run a live Plot, Character Sheet Tests, Card Hand/Wild Pool Ordeal, VOIP/puppeted tokens, and save/reconnect in two browser views. |
| **Stage 6** | Authoring Workbench, Packaging & Asset Catalogs | Week 3 | **Dev-Ready Engine Slice (M4):** Scenarios/characters/Descendants authored in Workbench validate, preview, export/import as versioned packages; offline model/audio indexers complete. |
| **Stage 7** | Wormhole Racers Physics & Dynamic Tunnel | Week 3–4 | `PhysXProvider` (`addCapsule`, ship hulls) and `HyperphysicsEngine` work in a live scene; rebuilt 3D `WormholeEnvironment` vibrates with ship component frequencies, 12D Perlin turbulence, and `wormholeCourse.js` Modes/forks. |
| **Stage 8** | Wormhole Racers Playable Race & Crew Consoles | Week 4–5 | **Playable Race Slice (M3):** Single-player wormhole race runs start-to-finish with Pilot flight, Engineer Mode tuning, Navigator scanner, puppeted crew comms, AI racers, and Race → T13 Ordeal consequences. |
| **Stage 9** | Campaign Loop, Multi-Crew Sync & Hardening | Week 5–6+ | Full loop (Galaxy → System/Station NPCs → Shipyard customization → League Race), networked multi-role crew + VOIP comms, 60 fps + 100-racer budgets verified, end-to-end smoke suites green. |

---

## Stage 1: Engine Boundary, T13 Species Contract & Headless Session Core (Days 1–3) — COMPLETED

Goal: Separate the genre-agnostic T13 Engine from Wormhole Racers space-generation boot paths, formalize the T13 Species (`Descendant`) vs. Wormhole Racers species boundary, eliminate the legacy duplicate companion tree, and stand up a pure headless `T13Session`.

- [x] **1.1 Retire legacy `ttrpg-companion/src/t13ne/` copy:** Diffed `ttrpg-companion/src/t13ne/` against canonical `src/t13ne/` (all differing JS/JSON files were older snapshots; `SafeDOM.js` was copied to `src/t13ne/utils/SafeDOM.js`), updated dual-tree tests (`t13-codex-initialization.test.js`, `t13-gematria.test.js`, `t13-proficiency-catalog.test.js`), and removed the duplicate directory.
- [x] **1.2 Separate T13 Core from Wormhole Racers & formalize Species boundary:**
  - Moved Wormhole Racers `GameEngine`, `LoreData`, `GalacticHistory`, and loader tasks behind `src/t13ne/games/wormhole-racers/WormholeRacersAdapter.js`; added `mode: 'headless' | 'companion' | 'full'` to `T13NE.initializeEngine` / `T13NE.start` (plus updated `ttrpg-companion/main.js` and removed the unused `GalacticEpic` leak in `t13ne-referee.js`).
  - Defined the canonical **T13 Species-as-Descendant schema** in `src/t13ne/modules/characters/T13SpeciesDescendant.js` and Wormhole Racers adapter in `src/t13ne/games/wormhole-racers/WormholeSpeciesAdapter.js` mapping Wormhole Racers templates/lore as a sci-fi subset within T13's `'human'` and `'alien'` categories.
- [x] **1.3 Remove browser/root-slash coupling in core mechanics:** Converted 135 `/src/t13ne/...` imports across 48 files in `mechanics/`, `characters/`, `narrative/`, `systems/`, `codex/`, `world/`, `ai/`, and `vtt/` to relative ESM paths, lazy-loaded `OpenAI` in `AIService.js`, and guarded `window`/`localStorage`/`crypto` in core runtime paths.
- [x] **1.4 Build `T13Session` command/event/snapshot core:** Implemented `src/t13ne/modules/systems/T13Session.js` with instance-owned mulberry32 PRNG, revisioned optimistic concurrency, idempotent deduplication with error rollback, visibility-tagged event logs (`public`, `player:<id>`, `referee`), role-filtered projections, built-in commands, and JSON `snapshot()` / `T13Session.fromSnapshot()`.
- [x] **1.5 Stage 1 tests:** Added `tests/t13-session-core.test.js` proving native Node ESM imports, headless `T13NE` boot, concurrent seeded `T13Session` isolation, role/privacy enforcement, idempotency, snapshot round-trip, and `T13SpeciesDescendant` / `WormholeSpeciesAdapter` contracts.

---

## Stage 2: Authoritative T13 Rules & Ordeal Execution (Days 3–6) — COMPLETED

Goal: Make T13 mechanics execute real, rulebook-backed state transitions inside `T13Session` instead of acting only as read-only calculators or UI stubs.

- [x] **2.1 Executable T13 Tests (`Dice`, `Card`, `Value`):** Created pure `src/t13ne/modules/mechanics/T13TestRules.js` (canonical 24-Facet metadata, Trump/Misfit alignment, Potency Chi/Difficulty scaling, Dice Tests summing Strain/Extra dice with Crisis reversal & Numerology, Card Draw Tests using `T13Boons.getBoonDraw` & Suit bonuses, and Direct/Percentage Value Tests), updated `t13ne-tests.js` with `bindSession(session)`, and wired `Test:Perform` into `T13SessionRules.js`.
- [x] **2.2 Complete `CardsAPI` & Deck triggers:** Removed duplicate `discardSpread`, added `preparedReserves` and `styleReserves`, implemented `prepareCard(...)` (`onPrepare`) and upgraded `playCard` / `discard` with location cleanup & preserved `cardContext` (`Ordeal`, `QuestSpread`, `WyrdTarot`, `Wound`, `Yarn`) in both `t13ne-cards-api.js` and `T13SessionRules.js` (`Deck:Initialize`, `Card:Draw`, `Card:Prepare`, `Card:Play`, `Card:Discard`).
- [x] **2.3 Authoritative Ordeal state machine:** Wired `Ordeal:Start`, `Ordeal:DrawStage`, `Ordeal:PlayCards` (`full`, `half-wait`, `half-quick`, Wild Pool Tricks, RT/GRT tracking & paydown), `Ordeal:AdvancePhase`, `Ordeal:AdvanceRound` (RT/GRT clear, pool reduction via `getBoonReduced`, `Fresh` -> `Untreated` wound transition), and `Ordeal:Resolve` into `T13SessionRules.js`.
- [x] **2.4 Plots, Quest Spreads, I-Ching Gains & Wounds/Hitches:**
  - Wired `Spread:InterpretQuest`, `Plot:Confirm`, and `Plot:Update` for persistent Plot & Line-Quest creation from 6-card spreads.
  - Wired `IChing:Calculate` (preserving existing saves unless `forceRecalculate`) and Referee-only adjudicated `IChing:GrantReward` with idempotent grant deduplication.
  - Wired `Hitch:Evaluate` (`Quirk`/`Flaw`/`Woe`, Marks/Ruins, synchronous Gnarl effects), Stakes-aware `Wound:Apply` / `Wound:UpdateState` (including Chi reduction & Freshness lifecycle), and overdraft-checked `Sway:Adjust` into character persistence.
- [x] **2.5 Stage 2 tests:** Added `tests/t13-stage2-rules.test.js` covering rulebook Dice/Card/Value golden examples, `CardsAPI` reserve/trigger/context handling, and an end-to-end multi-round Ordeal + Plot + I-Ching + Hitch + Wound + Snapshot replay in `T13Session`.
- [x] **2.6 Drama Systems, Wyrd Tarot, Yarn Card Play & Card Draw / Ordeal Cross-Links:**
  - Created pure `src/t13ne/modules/mechanics/T13CardPlayRules.js` covering D2–D20 Drama Dice, Water/Fire/Wood/Earth/Metal/Void pool thresholds (1-die-never-triggers, multi-plot consumption, Drama Storm prevention), Tension-level Latent limits, Card-based Drama (`Diamonds`/`Hearts`/`Spades`/`Clubs`/`Wildcard`), Chi-% Wyrd Tarot hand limits (`Grunt`/`Mercari`/`Solo`), Court persistence vs. Non-Court discard, Top-of-Chi-pool Yarn↔Chi math + Færy Yarn + reality-manipulation techniques (`Side-step`, `Quantum Swap`, `Retcon`, `Flip-Flop`), Narrative Trick detection (`Promise`, `Karmic Shift`, `Plight`, `Discord`, `Geas`, `Schism`), Suit Parry/Soak defense effects, and Competitive Card Draw Test rankings/complications.
  - Extended `T13Session` & `T13SessionRules.js` with `T13SessionDramaCards.js`: `Drama:Configure/AddDie/RollPool/PlayCard/Reject/RelieveStress` (with 3-in-a-row Latent Plot rotation and Stress-gain auto-die feedback), privacy-masked `WyrdTarot:Draw/Play/TriggerFaceDown/DiscardSlot` (including face-down Court suspension & auto-flip when acting), `Yarn:PlayCards/ManipulateReality`, `Ordeal:Defend`, `Ordeal:YarnTangleAction` (`Bust >= 32`, `Knock-Out`, 4-Suit victory), Wild Pool Trick enforcement + Narrative Trick execution inside `Ordeal:PlayCards`, and `testType: 'card-competitive'` in `Test:Perform`.
  - Added `tests/t13-stage2-drama-tarot-yarn.test.js` covering all Stage 2.6 systems and full `snapshot()` / `fromSnapshot()` round-trips.

---

## Stage 3: VTT Service, Privacy, 2D/3D Tabletop & Upgraded Modelling Tools (Week 1–2) — COMPLETED

Goal: Replace the companion's static grid and mock P2P messages with an authoritative VTT service, role-filtered privacy, Top-Down 2D + 3D views, 3D Avatar/Descendant tokens, and upgraded in-app low-poly modelling/sculpting tools.

- [x] **3.1 VTT Authority & Role-Filtered Transport:**
  - Unified session transport across Referee-hosted PeerJS (`P2PNetworkManager.js`), deterministic `InMemoryTransportHub`, and WebSocket/REST (`server/index.js`) behind `VTTSessionHost` / `VTTSessionClient` (`VTTTransportService.js`) + `T13SessionVTT.js`, with ECDSA P-256 (`ES256`) signed JWTs + salted PBKDF2/HMAC challenge-response Referee elevation (`VTTAuthService.js`, `server/PermissionService.js`).
  - Enforced **per-role state projections at the transport boundary**: Referee secrets, hidden tokens, unrevealed Plot cards, face-down Wyrd Tarot cards, and other players' private hands stay on the authority; each Player receives only public table state plus their own private Hand.
  - Expanded `P2PNetworkManager` validation schemas to cover revisioned `SESSION_COMMAND`, `SESSION_EVENT`, `STATE_PROJECTION`, `SESSION_SYNC_REQUEST`, `SESSION_ERROR`, compact PackBits `SKIN_SYNC`, and rate-limited `AVATAR_PUPPET` frames, with reconnect catch-up.
- [x] **3.2 Top-Down 2D & 3D Camera + Board Controls (`T13VttCanvas.js`, `VTTBoardController.js` & `VTTScene.js`):**
  - Fixed `VTTScene.js`'s vertical `GridHelper` rotation bug and unified the VTT scene controller (`VTTBoardController`) between `<t13-vtt-canvas>` and `VTTScene`.
  - Added **View Mode switcher**: **2D Top-Down (`OrthographicCamera`)** ↔ **3D Tactical (`PerspectiveCamera` Orbit)** ↔ **Psychosocial / Abstract Node Graph**.
  - Attached pointer raycast handlers (`pointerdown`, `pointermove`, `pointerup`) for **token drag-and-drop**, square/hex snapping, Reach/distance measurement ruler, terrain/zone overlays (`Open`, `Closed`, `Difficult`, `Hazard`), and custom map/backdrop image loading with role-aware fog-of-war masks.
- [x] **3.3 3D Avatar & Descendant VTT Tokens:**
  - Built `VTTTokenBuilder.js` replacing cylinder/sphere placeholders in `T13VttCanvas` and `VTTScene` with 3D `SkinnedMesh` miniatures via `AvatarStage` + `sharedAvatarCache` (and `UHPPPropBuilder` Formation-tinted terrain/props).
  - Mounted each 3D avatar on a readable VTT token base ring showing allegiance colour, facing arrow, speaking/VOIP indicator ring, nameplate metadata, and compact Wound/Stress pips, with portable `AvatarSkinDocument` sync.
- [x] **3.4 Upgrade Modelling, Sculpting & UHPP Prop Tools (`AvatarSculptor.js`, `AvatarModelMaker.js`, `UHPPPropBuilder.js`, `UHPPEditorUI.js`):**
  - Extended `AvatarModelMaker` with `AvatarSculptor`: per-part proportion/offset/inflate sculpting (with symmetry toggle and triangle-budget guardrails), deterministic procedural brushes (`noise`, `weathering`, `scales`, `cloth-weave`, `emblem`), UV-region overlay inspection, and detachable low-poly weirdfiction/science-fantasy accessory slots (`hat`, `helmet`, `visor`, `horns`, `crest`, `halo`, `armour_chest`, `armour_shoulder`).
  - Built `UHPPPropBuilder` and upgraded `UHPPEditorUI` so Referees and Authors can configure Formation-tinted 3D Location terrain blocks and Item Descendants and place them directly onto the VTT scene.
- [x] **3.5 Stage 3 tests:** Added `tests/t13-stage3-vtt-transport.test.js` and `tests/t13-stage3-vtt-board-sculptor.test.js` proving ECDSA P-256 JWT + salted challenge-response auth, unauthorized/spoofed command rejection, hidden token/hand/secret non-disclosure, reconnect catch-up, PackBits `SKIN_SYNC` within P2P 131 KB limit, 2D/3D/Psychosocial board controls, 3D VTT tokens, symmetric non-drifting sculpting, deterministic procedural brushes, and `UHPPPropBuilder`.

---

## Stage 4: VTT Audio System, VOIP, T13 Species Voice FX & Avatar Puppeting (Week 2) — COMPLETED

Goal: Upgrade the engine's audio architecture while working in the VTT, wire WebRTC/PeerJS VOIP through a T13 Species/Formation voice-effects pipeline, connect live audio + optional webcam tracking to the Avatar puppeting system, and verify both with automated tests.

- [x] **4.1 Upgrade Audio Engine, VTT Soundscape & Music Composition (`SoundEngine.js`, `src/t13ne/modules/audio/`):**
  - Upgraded `SoundEngine` into a structured 5-bus WebAudio mixer (`master`, `music`, `sfx`, `ambience`, `voip`) with clean headless/suspended fallbacks and per-bus metering/mute/volume controls.
  - Wired `T13NE_AudioDirector` (`bindSession`) and `T13Effects` to live VTT `T13Session` events: Plot tension transitions, Ordeal rhythm hot-swapping (`setRhythm`), and procedural Foley for T13 Dice rolls, Yarn card plays, and Hitch/Wound stingers.
  - Added `MusicCompositionRules.js` enforcing strict Mode adherence (never "Scale"), smooth voice leading, and arrangement registers wired into `t13ne-music.js` (and converted `/src/t13ne/` imports in `t13ne-music.js` / `t13ne-conductor.js` to relative ESM paths).
- [x] **4.2 VOIP Overhaul & Peer Connection Lifecycle (`VOIPManager.js`, `WebRTCManager.js`, `P2PNetworkManager.js`):**
  - Fixed `VOIPManager` + `WebRTCManager` so peer audio tracks attach dynamically for peers joining *after* `start()`, added PeerJS media call handling alongside `WebRTCManager`, and routed remote streams into `SoundEngine`'s `voip` bus (with optional 3D `PannerNode` spatialization) with full peer cleanup on leave.
  - Routed local microphone capture through Noise Gate → `VoiceFXChain` → outbound `MediaStreamAudioDestinationNode`, with push-to-talk, calibrated RMS/hysteresis VAD (`evaluateVADFrame`), per-peer volume/mute, local "hear myself" monitor toggle, and shared analyser export.
- [x] **4.3 T13 Species (`Descendant`) & Formation Voice Modulation FX (`VoiceFXChain.js`):**
  - Built modular WebAudio + deterministic offline DSP `VoiceFXChain` (`SPECIES_VOICE_PRESETS`, `FORMATION_VOICE_OVERLAYS` across all 24 Formation Incarna, `resolveVoiceFXConfig`, `processSamplesOffline`) integrated with `resolveCharacterSpecies()` and Wormhole Racers species adapters (`Kathorri`, `Thf-Thf`, `Draco`, `Drones`, etc.).
  - Included dry/wet mix control, safety brick-wall output limiting (`<= 0.98`), and one-click **Clean Voice / Accessibility Bypass**.
- [x] **4.4 Avatar Puppeting System (`LiveAvatarController.js`, `VTuberBridge.js`, `MorphManager.js`, `AnimationBlender.js`):**
  - Refactored `VTuberBridge` with zero `document.body` side-effects on import/construct, configurable `assetBaseUrl`, shared `VOIPManager` analyser support, `extractAudioPuppetFrame` formant viseme extraction, and compact quantized `encodePuppetPacket` / `decodePuppetPacket`.
  - Added `viseme_aa`, `viseme_ee`, `viseme_oh`, `viseme_oo` morphs to `AvatarEngine`, articulated `mandible_l`/`mandible_r` chains to `INSECTOID`/`SPIDER` in `BodyPlanSchema`, additive expression+viseme blending + mandible rotation in `MorphManager`, anatomical rotation clamping in `AnimationBlender`, and `'idle' | 'audio' | 'webcam'` modes + remote puppet packet playback in `LiveAvatarController`.
- [x] **4.5 Stage 4 Automated Tests:** Added `tests/t13-stage4-audio-voip-fx.test.js` and `tests/t13-stage4-avatar-puppeting.test.js` covering 5-bus mixer, Mode/voice-leading rules, session-driven audio cues, VAD hysteresis, dynamic peer join/leave, T13 Species/Formation DSP spectral shifts + limiter/bypass, audio formant visemes, `INSECTOID`/`SPIDER` mandible rotation, landmark clamping, and quantized puppet packets.

---

## Stage 5: Playable Companion Views — Character Sheet, Card Tray & Referee Console (Week 2–3)

Goal: Achieve **Milestone M2 (Playable Tabletop Vertical Slice)** so a group can run a full T13 tabletop session using the VTT, VOIP/puppeted Avatars, and Companion views.

- [x] **5.1 Interactive Character Sheet (`T13CharacterSheet.js`):**
  - Add character roster creation, selection, import/export, and IndexedDB/server persistence (supporting `Extra`, `Lite`, `Archetype`, `Detailed`, and `Full` models from `docs/rules/Creating-Characters.md`, plus T13 Species `Descendant` selection).
  - Make Facet Boons, Annexes, Proficiencies, and Hitches clickable to configure and submit real `T13Session` Dice/Card/Value Tests (with optional Strain/Sway spend).
  - Add live interactive panels for Sway Purse (`Yin`, `Yang`, `Chi`, Facet Sway), Stress/Strain/Shock dice pools, active Wounds, equipped Descendants, and quick controls for Model Maker sculpting, VOIP Species Voice FX preview, and Avatar puppeting mode.
- [x] **5.2 Player Card Tray & Ordeal Action Bar (`T13YarnCardWidget.js`):**
  - Upgrade `<t13-yarn-card>` from hover-only to interactive selection (`Play`, `Prepare`, `Discard`, `Use Significator`).
  - Build a persistent bottom/side **Card & Ordeal HUD** showing the player's private Hand, Prepared Reserve, Style Reserve, active Stage Difficulty, shared Wild Pool, Turn/RT tracker, VOIP peer roster/mute/FX bypass strip, and a shared **Roll & Narrative Log** feed.
- [x] **5.3 Referee / Yarn-Teller Console:**
  - Replace the hardcoded `"Breaking of the Third Seal"` mock in `ttrpg-companion/main.js` with live `T13NE_Plots` + `QuestSpread` generation and editing.
  - Add Referee controls to spawn Extras/Monsters/Descendants onto the VTT (with Referee NPC voice-FX switching when voicing different NPCs!), set Stakes, deal/advance Ordeal Stages & Rounds, adjudicate Hitch triggers and I-Ching Gains, toggle fog/zones/mood audio, and save/load campaign snapshots.
- [x] **5.4 Stage 5 acceptance test:** Automated two-client Playwright test (Referee + Player) executing session join, character + Species Descendant creation, token spawn/move, T13 Test roll, private card draw/play in an Ordeal round, synthetic VOIP/puppet indicator sync, disconnect/reconnect, and save/restore.
- [x] **5.45 Core T13 Rules Alignment, Location Descendants & Rulebook Examples (Author Option C — Prerequisite to 5.5):**
  - Fixed `Inertia` Fumble card typo in `src/t13ne/data/facets/inertia.js` (`9&spades;` -> `6&spades;` matching `wordpress_legacy/includes/class-t13-ne-facets.php:951`) and added `parseFacetCardSpec` / `getFacetCriticalFumble` / `doesCardMatchFacetSpec` / `resolveActiveFacetForTest` across all 24 Facets.
  - Added configurable `T13RuleSettings.js` (`full` default with all T13 rules ON + `lite-dice` / `lite-card` baseline presets) persisted in `T13Session` snapshots and configurable via `Session:ConfigureRules`.
  - Upgraded `T13TestRules.js`, `t13ne-tests.js`, and `T13SessionRules.js`: fixed 3-digit doubles (`133`), unified Single Roll and Pool post-roll pipelines (Doubles, Numerology, Crisis, Key/Gossamer/Phoenix Annex Crit/Fumble hooks), separated Character Geometry (`+1 SL`) from Perfect Harmony (**Critical**) and Nemesis (**Fumble** + `+1 FL`), removed Borderline on Card Draw Tests (`total >= difficulty` passes cleanly), added Percentage Value Test Crit/Fumble checks, enforced Ordeal 0-Proficiency Phase-1 restriction, added Ordeal Card Crit/Fumble detection, Tide of Battle tracking, between-round Proficiency draws, and `calculateSizeShift()`.
  - Built pure `T13AnnexRules.js` (Annex Boon, Super-Annex Boon, Chi Cost, Nimbed→Edge→Glow→Auto-SL progression, RT/GRT + Size table, Pattern validation, Descendant cost, `calculateSizeShift`), extended `FacetRuleRegistry.js` with synchronous/async Gnarl handlers across all 24 Facets, added Hitch Tier Gnarl caps + Trigger Compensation + `Hitch:Revolve` + `Hitch:Resolve`, unified `T13Location extends Descendant` (`SizeAnnex.boon === size`, `SuperKnot.getSizeModifiers()` checks `masterAnnex` first, `'Confined'` terrain zone), and added first-class `Descendant:*`, `Location:*`, and multi-target `Hitch:*`/`Wound:*` support in `T13Session` & `T13SessionRules.js`.
  - Added canonical rulebook defaults (`src/t13ne/data/T13RulebookExamples.js`: Josephine Bloggs + Stone Axe + Rented Apartment + Society, Desi, Darren the Demon-Hunter, Nigel the Necromancer, Jim, Kerry, Skunkape, Zeitgeist, Sports Car, Two-Handed Longsword, Skunkape's Bayou Nest, Vampire Lord's Castle, Orichalcum Bridge), fixed full Gematria attachment on Companion character creation, and updated `T13CharacterSheet.js`, `T13CardOrdealHud.js`, `T13AnnexWidget.js`, and `T13RefereeConsole.js`.
  - Added `tests/t13-core-rules-alignment.test.js` bringing `npm run test:node` to **218 tests passing**.
- [x] **5.5 Live VTT Tabletop Environment, Tools, Camera-Driven Avatar & T13 Aesthetic Overhaul — COMPLETED:**
  - **T13 Sci-Fi Fantasy Weirdfiction Aesthetic Overhaul (`ttrpg-companion/css/styles.css`, `index.html`, Web Components):** Replaced generic light/office SaaS styling across `index.html`, `T13CharacterSheet.js`, `T13AnnexWidget.js`, `T13ProficiencyWidget.js`, `T13CardOrdealHud.js`, `T13RefereeConsole.js`, and `T13VttCanvas.js` with T13's astral twilight indigo (`#060410`–`#161642`), gilded brass/orichalcum gold (`#d8b236` / `border: double` & `ridge` framing), arcane cyan (`#38e8ff`), `/media/images/t13logo.png`, rotating clockwork watermark (`/media/images/cog1.svg`), swirl header textures (`/media/images/background-swirl1.png`), and `small-caps` `Cinzel`/`Jura` typography.
  - **3D VTT Environment & Ground Textures (`VTTBoardController.js`, `UHPPPropBuilder.js`):** Added procedural tiled ground `CanvasTexture` (Node-safe fallback) and low-poly `MeshLambertMaterial` perimeter architecture presets (`bayou-nest`, `vampire-castle`, `orichalcum-bridge`, `rented-apartment`, `outpost-courtyard`, `starship-deck`, `cavern-floor`, `flat-grid`) keeping the central arena clear, plus automatic starter `Darren` & `Skunkape` Bayou Nest tabletop seeding for local host sessions.
  - **True Hexagonal Grid Geometry (`VTTBoardController.js`):** Pointy-top hexagonal `THREE.LineSegments` matching `snapBoardPosition()` axial coordinates when `gridType === 'hex'`, preserving horizontal `THREE.GridHelper` (`rotation.x === 0`) for `'square'`.
  - **Working Map & Scene Selector & Backdrop Persistence (`VTTBoardController.js`, `T13VttCanvas.js`, `T13SessionVTT.js`):** Separated `backdropGroup` and `environmentGroup` from `boardGroup` so `configureBoard()` / `syncFromProjection()` never wipe active map backdrops; added a Referee-gated `Scene & Map` popover supporting 3D arena presets, legacy T13 maps (`/media/images/Testmap.jpg`, `UnderworldMap.png`, `backgroundmap.jpg`), local image file upload (`data:image/*`), and custom URL input with load/error feedback.
  - **Visible Click/Drag Fog of War (`VTTBoardController.js`, `T13VttCanvas.js`):** Rendered Referee fog tiles as a clearly visible arcane indigo translucent veil (`opacity: 0.45`, square or hex prism) while keeping Player fog `opacity: 1.0`, added click-and-drag fog painting with deduplication + `Clear Fog`, and hid Referee-only `Fog` / `Scene & Map` controls from Players.
  - **Contextual Reach Readout (`T13VttCanvas.js`, `VTTBoardController.js`):** Hid `#vtt-measure-readout` unless `Reach Ruler` is active, included metres (`1.5m/u`) + Reach Band, and automatically cleared drawn ruler lines when switching tools.
  - **Camera-Driven Webcam Avatar & Clear Widget Controls (`VTuberBridge.js`, `LiveAvatarController.js`, `index.html`, `main.js`):** Added raw 468-point MediaPipe `faceLandmarks` head/mouth/blink extraction in `processLandmarkFixture()`, zero-WASM `getUserMedia` camera motion fallback with PiP `<video>` preview (`#vtuberPip`), `LiveAvatarController.setMesh()` clean rebinding on character/species swap, and clear `Webcam` / `Voice Sync` / `Customize` widget controls with live status badge.
  - **Stage 5.5 Verification:** Added `tests/t13-stage55-vtt-polish.test.js` bringing `npm run test:node` to **224 tests passing**.

---

## Stage 6: Engine Packaging, Workbench & Asset Tooling (Week 3) — COMPLETED

Goal: Achieve **Milestone M4 (Creator & Dev-Ready Engine)** so new settings, scenarios, and games can be authored cleanly without forking `src/t13ne/`.

- [x] **6.1 Author Workbench & Package Validation (`src/t13ne/modules/workbench/`):**
  - Replaced placeholder merge/cut logic in `t13ne-editor.js` with pure non-mutating `mergeEntities()` (deduplicating proficiencies with bitwise knot OR and recalculating Annex Boons/RT/GRT via `T13AnnexRules`) and `cutEntity()`, plus Core-immutability guards and an interactive Data/Scene/Music editor panel.
  - Converted root-slash `/src/t13ne/` imports across Workbench modules to relative ESM paths, guarded `window.*` bindings, wired `t13ne-knots-UI.js` to runtime `T13AnnexRules` calculators and `ProficiencyIdentity`, wired `t13ne-codex-UI.js` to `CodexDB` / `ProficiencyValidation` / `RuleComponent`, and added full **T13 Species Descendant** authoring (`renderSpeciesForm` / `readSpeciesForm` covering `T13_SPECIES_CATEGORIES`, 24 Formations, bodyPlans, `sizeMatrix`, `VoiceFXChain` presets, and `naturalAnnexes` / `naturalHitches`) in `t13ne-chars-UI.js`.
  - Built `T13PackageManager.js` (`t13-content-package` schema, deterministic checksum, `validateContentPackage()` with Core-immutability/RuleComponent/Species/Annex/Asset-provenance validation, `previewPackageInIsolatedSession()` loading into an ephemeral sandboxed `T13Session`, `exportContentPackageJSON`/`importContentPackageJSON`, and `CodexDB` persistence) and wired full Author Mode studio panes (`Plot Daemons`, `Knots & Annexes`, `Characters & Species`, `Packages & Assets`) into `ttrpg-companion/index.html` & `main.js`.
- [x] **6.2 Non-Destructive Model & Audio Indexers (`AssetCatalogIndexers.js`, `scripts/index_models.mjs`, `scripts/index_audio.mjs`):**
  - Built offline indexers emitting versioned manifests `public/data/manifests/model-catalog.v1.json` (**239 models, 366.47 MB, 5 duplicate groups, 39 attributed / 200 unverified**) and `public/data/manifests/audio-catalog.v1.json` (**7,207 audio files, 12,064.60 MB, 3 duplicate groups, WAV header metrics, BPM/loop hints, preserved analysis, explicit provenance**) using non-destructive streaming/edge-chunk SHA-256 fingerprinting and `credits.md` attribution matching.
  - Extended `t13ne-asset-browser.js` to browse both Model and Audio catalogs with mesh/audio metrics and provenance badges, and added `tests/t13-stage6-workbench-packaging.test.js` (bringing `npm run test:node` to **227 tests passing**).
- [x] **6.3 Automated VTT Model Set-Dressing & Auto-Dressed Locations (Canonical T13 Tag Taxonomy Aligned):**
  - Built [T13TagTaxonomy.js](../../src/t13ne/modules/codex/T13TagTaxonomy.js) unifying all 7 canonical T13 taxonomies (`genres.json` [72], `eras.json` [45], `scopes.json` [10], `types.json` [47], 24 Facets/Formation Incarna, Nominative Geometry 1–13, and Element Data) with hierarchy-aware `matchesT13TagFilter()` and `scoreT13TagAffinity()`, wired into `CodexLibrarian.matchesFilter()`, `T13RulebookExamples.js`, `t13ne-asset-browser.js`, and offline indexers (`AssetCatalogIndexers.js` for both 239 models and 7,207 audio files).
  - Extended `AssetCatalogIndexers.js` (`classifyModelForVTT`, `classifyModelT13Tags`, `classifyAudioT13Tags`) to infer `vttRole` (`set-piece`, `prop`, `vehicle`, `item`, `avatar`, `celestial`), canonical T13 `tags` (`genres`, `eras`, `scopes`, `types`, `facets`, `geometry`, `data`), sibling `.mtl` paths, triangle budgets, and normalized `suggestedScale` from bounding boxes without requiring manual Locations for every model.
  - Added `src/t13ne/modules/vtt/VTTModelAssetLoader.js` (cached `.obj/.mtl`, `.gltf/.glb`, `.fbx` loader normalized to dynamic `MeshLambertMaterial` + headless Node fallback, plus deterministic affinity-scored `selectCatalogSetPiecesForLocation()`), persisted `modelAsset` on tokens in `T13SessionVTT.js`, hid miniature base rings for scenery in `VTTTokenBuilder.js`, added `autoDressEnvironmentFromCatalog()` in `VTTBoardController.js`, and wired Referee **Set Dressing (Genre / Era / Facet / Match Location) + Auto-Dress Arena + Promote to Descendant** controls into `T13VttCanvas.js`.
- [x] **6.4 Synth Overhaul, Procedural Music v2 & T13 Synth Studio (DAW):**
  - Fixed critical synth/DSP bugs (`t13ne-InstrumentEngine.js`, `T13Synth.js`, `t13ne-wavetable-baker.js`, `t13ne-additiveProcessor.js`, `t13ne-effects.js`, `t13ne-audio-director.js`): fixed pooled `AudioWorkletNode` disconnect leak, fixed `inst.baseFreq` sampler pitch tracking, switched wavetables to single-cycle `bakeSingleCycle(2048)`, added persistent Aux Reverb/Delay send buses + 3-band EQ channel strips, added 2-Op FM, Unison/Sub-Osc, Vibrato LFO, Bitcrusher, and Filter ADSR envelopes with layered procedural Foley.
  - Built pure `src/t13ne/modules/audio/core/T13ProceduralComposer.js` (`resolveMusicalProfileFromT13Tags`, Bjorklund `generateEuclideanPattern`, Mode-locked multi-section `generateStructuredTrack`, pure `renderTrackToPCM` + `encodeWavFromPCM`) and wired Mode-adherent quantization & O(1) swing scheduler into `ThemeGenerator.js` and `t13ne-music.js`.
  - Upgraded `src/t13ne/modules/workbench/t13ne-music-editor.js` into a full T13-aesthetic **Synth Studio (DAW)** inside Companion Author Mode (`#wb-pane-daw`) featuring multi-track Mode-locked Piano Roll, Channel Mixer, Live Synth Patch Designer + Audition Keyboard, T13 Tag Procedural Co-Pilot, `.WAV`/JSON export, and `T13PackageManager` attachment.

---

## Stage 7: Wormhole Racers Foundation — Physics & Dynamic Wormhole Tunnel (Week 3–4) — COMPLETED

Goal: Fix the physics foundation and build the signature physics-reactive, musical 3D Wormhole tunnel.

- [x] **7.1 Repair `PhysXProvider` & Ship Colliders (`PhysXProvider.js`, `AdvancedPhysicsEngine.js`) — COMPLETED:**
  - Implemented `addCapsule` (rotating PhysX X-aligned capsules by `PI/2` around Z to match Three.js Y-up `CapsuleGeometry`), `addSphere`, `addSoftBody` (native or spring-damped shield collider proxy), `addConvexHull`, `addCompoundCollider` (for multi-part `ShipFactory` hulls), `removeActor`, `applyLocalForce`/`applyLocalTorque`/`applyTorque`, `getOrientation`/`setOrientation`, `setBodyMaterial`, `setDamping`, and `computeBoundingBox()` guards in `PhysXProvider.js`, backed by a zero-GC quaternion-native `DeterministicPhysicsBackend` (module-level scratch vectors/quaternions, 3D surface-friction rolling spin under zero down-gravity, and `'wormhole-frame'` radial gravity perpendicular to arbitrary 3D tangents).
  - Converted all `/src/t13ne/` root-slash imports in `AdvancedPhysicsEngine.js` to relative ESM paths, fixed `calculateHarmonyFactor()` via octave-folded ratio matching, replaced `updateCamera()` & roll extraction with Parallel-Transport quaternion `slerp` + swing-twist decomposition, wired `setupEnvironment()` ground collider cleanup via `removeActor()`, and mounted dynamic `WormholeEnvironment` + `WormholeShader` meshes.
  - Tidied top-level repo clutter into `archive/prototypes/`, `archive/scripts/`, `archive/data/`, `archive/logs/`, `docs/prompts/`, and `docs/notes/`.
- [x] **7.2 Live `HyperphysicsEngine` Coupling (`HyperphysicsEngine.js`) — COMPLETED:**
  - Replaced number-only logging with live PhysX mutation: `calculateShipState()` extracts modular ship `componentFrequencies`, dark-energy `vortex_generator_power`, `harmonic_consonance` against the wormhole segment root/tuning, `resonance_stress`, lane-sensitive `shield_friction`, `elasticity`, damping, `resonance_force`/`torque`, and calibrated T13 `PhysicalValueTest` + `annexBonus` payloads, invoking `applyHyperphysics()` directly onto PhysX bodies and materials.
- [x] **7.3 Rebuild 3D `WormholeEnvironment`, Stellar-System Keys, Fast Breakbeats, Ordeal Surface Splits & Tunnel Obstacles (`wormholeSong.js`, `wormholeCourse.js`, `WormholeEnvironment.js`, `WormholeShader.js`) — COMPLETED:**
  - Extended `wormholeSong.js` and `wormholeCourse.js` with `resolveSystemMusicalKey()`, `buildSongSectionsForSystems()` (every stellar system on a route adds its musical Key, Mode, root ratio, and `tuningHz` to the 288-beat song & key changes), `generateBreakbeatTrackPlan()` (fast 172 BPM complex breakbeats & Euclidean fills evolving synchronously with track instability, forks, twists, and engine retuning), and `ordealStagesByKey` (`Fork` / `Cross` forcing diverging surface `wallPaths` on the tunnel wall while preserving safe melodic routes and `tunnelBranches: false`).
  - Rebuilt `WormholeEnvironment.js` per Author specification: opening entry funnel → stabilized racing tube (scaled by `shipCount` & `vortexPower`) → closing exit funnel; complex 3D topologies (`straight`, `helix`, `loop`, `knot`, `orbital`, `compound`) with Parallel-Transport (Bishop) frames; softened gravitational lensing bends and dynamic orbital planetary tidal perturbations; multi-ship guitar-string standing waves + wall-contact displacement & opposite-node reaction forces; `sin(π u)` mid-tunnel turbulence + deterministic `CyclicPerlin12D` stepping every 23 ticks; procedural tunnel obstacles (`realspace-breach`, entry/exit `dragged-debris`, and unofficial-race `mega-vessel` freighters/tankers/liners with `findSqueezeCorridor()` wave-clearance traversal); and `createWormholeShaderMaterial()` in `WormholeShader.js` (`three`).
  - Added [T13EngineTestbench.js](../../src/t13ne/modules/workbench/T13EngineTestbench.js), [t13ne-testbench-ui.js](../../src/t13ne/modules/workbench/t13ne-testbench-ui.js), standalone [testbench.html](../../testbench.html), and Author Mode `Testbench Lab` tab (`#wb-pane-testbench` + `t13ne-workbench.js`) providing an extensible component calibration & test suite with live sliders/selects, Three.js 3D preview, breakbeat matrix readout, `localStorage`/JSON persistence, and Package attachment. Any new Stage 8–9 components should register a harness on `EngineTestbench`.
  - Added `tests/t13-stage7-physics-wormhole.test.js` and `tests/t13-stage7-testbench.test.js` covering Stages 7.1–7.3 and the Testbench Lab.

---

## Stage 8: Wormhole Racers Playable Race Loop & Crew Stations (Week 4–5) — COMPLETED

Goal: Achieve **Milestone M3 (Playable Racing Vertical Slice)** with T13 Descendant ship engineering, full multi-crew stations (including Gunners & Marines/Security), puppeted comms, and T13 Ordeal integration.

- [x] **8.1 Starter Basic Wormhole Racer (`Sparrow Mk-I`), T13 Descendant Components (Wealth Sway) & Quaternion Vortex Harmony Flight (`T13ShipBlueprint.js`, `WormholeFlightController.js`) — COMPLETED:**
  - Wrapped modular ship components as canonical **T13 Descendants** (`descendantType: 'ShipComponent'`, Facet Incarna hints, Wealth Sway pricing via `T13SwayPurse` & `DESCENDANT_BASE_CHI`, Engineer conduit wiring subharmonics, and `tasksBits`/`materialsBits` bit flags) and formalized all 5 crew roles (`pilot`, `navigator`, `engineer`, `gunner`, `marine_security`) with solo AI fill-in defaults.
  - Built quaternion-native 6-DOF `WormholeFlightController` (`WormholeEnvironment` Parallel-Transport frames, full 360°+ interior wall rolling without ejection when in harmony, Shield Compression slide → release inward jump → jump-cancel forward boost, live Mode retuning, and discordant `unsolid` ejection), plus registered the **`vortex-harmony-flight`** 3D Testbench suite and `tests/t13-stage81-basic-racer-flight.test.js`.
- [x] **8.2 In-Game Ship Designer, Wiring Subharmonics & Playable Multi-Role Crew Stations (`ShipDesignerController.js`, `CrewStationsController.js`) — COMPLETED:**
  - Built `ShipDesignerController` managing rival corporate catalogs across distinct musical Modes, Wealth Sway purchase/salvage transactions via `T13SwayPurse`, Engineer conduit wiring routing (`routeWiringConduit`), explorable 4-deck interior rooms, and bitmask/power validation (`getDesignSummary`).
  - Built `CrewStationsController` covering all 5 playable + AI-assisted crew stations (**Pilot**, **Engineer** live Mode retuning/power routing/repairs, **Navigator** Mode overlap & obstacle radar, **Gunner / Weapons** turret clearing + vortex standing-wave ripples, and **Marines / Security** boarding/breach containment) plus puppeted Avatar + `VoiceFXChain` comms callouts (`emitCommsCallout`).
- [x] **8.3 `WormholeRaceScene`, Ground/Hyperspace Tutorial Modes & Racing Ordeal ↔ `T13Session` Bridge (`WormholeRaceScene.js`, `RacingOrdealBridge.js`) — COMPLETED:**
  - Built `WormholeRaceScene` supporting `'wormhole'`, `'ground'` (`planetCourse.js`), and dual-floor `'hyperspace'` league modes with `enterFromScene` camera continuity, `prewarmRoster(100)` hook, countdown → racing → finished state machine, AI opponent racers expanding/vibrating the tunnel, and live standings HUD snapshots.
  - Built idempotent `RacingOrdealBridge` coalescing out-of-mode spikes, wall ejections, stage completions, and race placement into deduplicated `T13Session` `Ordeal:Start`/`Ordeal:AdvanceRound`/`Ordeal:Resolve`/`Hitch:Evaluate`/`Wound:Apply`/`Plot:Update` commands and Wealth Sway prize purses, registered **`ship-designer-crew`** & **`wormhole-race-loop`** in [T13EngineTestbench.js](../../src/t13ne/modules/workbench/T13EngineTestbench.js), and added `tests/t13-stage8-race-crew-ordeal.test.js`.

---

## Stage 9: Wormhole Racers Campaign Loop, Economy, Multi-Crew Networking & Hardening (Week 5–6+)

Goal: Connect racing, exploration, coherent Galactic → Local System histories, Stations/Ports/Shops (Wealth Sway economy), and multiplayer crew play into a release candidate.

- [ ] **9.1 Coherent Galactic → Local System History, Stations, Ports, Corporate Shops & Shipyard Loop:**
  - Ensure `GalacticHistory`, `SystemHistoryGenerator`, `PlanetarySystemGenerator`, and `SystemGenerator` form one coherent, causal procedural pipeline (galactic era/wars/relics seeding system histories, corporate territories, leagues, and local musical Keys/Modes).
  - Build dockable **Stations, Space Ports, and Corporate Component Shops** (stocked with procedural T13 Descendant components & cargo priced in Wealth Sway, tied to rival corporate tunings) connecting `GalaxyMapScene` → `LocalSpaceScene` → `PlanetaryOrbitScene` / Station (`DialogueScene` with puppeted 3D NPC avatars) → `ShipyardScene` → League Race entry.
  - Ensure every new Stage 8–9 component registers a live suite in [T13EngineTestbench.js](../../src/t13ne/modules/workbench/T13EngineTestbench.js).
- [ ] **9.2 Multiplayer Crew, VOIP & Race Synchronization:**
  - Synchronize multi-player crew stations aboard a shared ship (Pilot, Navigator, Engineer, Weapons) and competing ships over `WebRTCManager` / authoritative session state, with ship-intercom VOIP + alien species voice FX and graceful AI-crew takeover on disconnect.
- [ ] **9.3 Performance, Security & End-to-End Release Verification:**
  - Profile browser frame times (PhysX + dynamic wormhole mesh updates + 100 prewarmed character avatars + WebAudio voice FX); offload non-Three.js math to workers only where measurements justify it.
  - Complete P2P/server security and privacy audit; run full Node + Playwright smoke suites across both the TTRPG Companion/VTT and Wormhole Racers.
