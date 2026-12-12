# T13 Unimplemented Features & Engine Bridge Todo

> **Companion Document:** Cross-linked with [`T13ImplementationTodoList.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/architecture/T13ImplementationTodoList.md).  
> **Non-Destructive Policy:** Do **not** delete [`TODO.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/architecture/TODO.md) or [`TODO-avatars.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/archive/legacy-notes/TODO-avatars.md).  
> **Excluded Legacy File:** `wordpress_legacy/includes/class-t13-ne-wordchains.php` was never fully implemented in PHP and is excluded from required parity.

---

## Workstream A — Unimplemented Core T13 Mechanical Systems

1. **Spinners**
   - **Rule Source:** [`docs/rules/Spinners.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Spinners.md)
   - **Target Module:** `src/t13ne/modules/mechanics/T13Spinners.js`
   - [ ] Implement continuous/cyclic tension & chance spinners as an alternative/complement to cards and dice, with deterministic PRNG seeding (`t13ne-prng.js`) and `T13Session` integration.

2. **Full Atmospherics Engine**
   - **Rule Source:** [`docs/rules/Atmospherics.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Atmospherics.md)
   - **Target Modules:** [`T13AtmosphericBridge.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/systems/T13AtmosphericBridge.js) (bridge scaffold), `src/t13ne/modules/systems/T13Atmospherics.js`
   - [ ] Implement environmental mood, sensory layering, mechanical tone shifts, and author-prepared media packs (audio stems, SFX/foley, 3D models, lighting/shaders, animations) layered onto `T13AtmosphericBridge.js`.

3. **Bulmäs & The Lea**
   - **Rule Sources:** [`docs/rules/Bulmas.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Bulmas.md), [`docs/rules/The-Lea.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/The-Lea.md)
   - **Target Module:** `src/t13ne/modules/mechanics/T13BulmasLea.js`
   - [ ] Implement Vermis Bulmäs / Dominion swarm mechanics and The Lea rules.

4. **4 Missing PHP RulePages + 12-Level Tension, Pressure & Suspense**
   - **Legacy Source:** [`class-t13-ne-rules.php`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/wordpress_legacy/includes/class-t13-ne-rules.php)
   - [ ] Extract and port `Conflict Spreads`, `Monsters`, `Pact Descendants`, and `Modelling Weather` into `docs/rules/` and canonical JS modules.
   - [ ] Wire all 12 levels of `Tension, Pressure and Suspense` (1–4 Tension, 5–8 Pressure, 9–12 Suspense) into `T13Session` and `T13AtmosphericBridge.js`.

5. **11 Healing Modes**
   - **Rule & Data Sources:** [`docs/rules/Wounds.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Wounds.md), [`healingModes.json`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/data/json/wounds/healingModes.json)
   - **Target Modules:** [`T13HealingRules.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/mechanics/T13HealingRules.js), [`t13ne-wounds.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/mechanics/t13ne-wounds.js)
   - [x] Implemented all 11 canonical Healing Modes (`Chirurgery`, `First-Aid`, `Healing`, `Jury-rigging`, `Medicine`, `Narrative Healing`, `Natural Regeneration`, `Physical Therapy`, `Psychotherapy`, `Repair`, `Surgery`) with Freshness transitions and composite Descendant `applyHealingToCompositeTarget`.

6. **Twists Economy, Nightmare Fuel / Form / Zones & Færy Yarn → Twists**
   - **Rule Source:** [`docs/rules/Twists.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Twists.md)
   - **Target Module:** `src/t13ne/modules/mechanics/T13Twists.js`
   - [ ] Implement Twists currency, Nightmare Fuel / Form / Zones, and Færy Yarn → Twists conversion.

7. **Alternates System**
   - **Data Sources:** `src/t13ne/data/json/` (`altTypes.json`, `similarityTypes.json`, `integrationTypes.json`)
   - **Target Module:** `src/t13ne/modules/characters/T13Alternates.js`
   - [ ] Implement Alternate character creation, similarity scoring, and integration rules.

8. **Chronoliths & 7-Tier Tapestry Chronology**
   - **Rule Sources:** [`docs/rules/Tapestries.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Tapestries.md), [`docs/rules/Death-and-Immortality.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Death-and-Immortality.md)
   - **Target Module:** [`T13Tapestry.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/world/T13Tapestry.js)
   - [ ] Implement Chronolith save-points, temporal anchoring, and 7-tier Tapestry chronology.

9. **14 Rival Generators**
   - **Rule & Data Sources:** [`docs/rules/Characters-and-Plots.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Characters-and-Plots.md), `rivals.json`
   - [ ] Implement all 14 Rival archetypes and relationship generation.

10. **5 Non-Linear Ordeal Stage Graphs**
    - **Target Module:** [`T13Session.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/systems/T13Session.js) / `ordeals/`
    - [ ] Support `Forking`, `Pyramid`, `Block`, `Tree-of-Life`, and `Geo-Map` stage topologies.

11. **7 Physical Action Space Models + Reach / Motion / Engagement**
    - **Rule Source:** [`docs/rules/Action-Spaces.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Action-Spaces.md)
    - [ ] Implement all 7 physical action space models with Reach, Reaction Time, Motion, and Engagement rules.

12. **Thresholds Liminal Graph DB**
    - **Legacy & Data Sources:** `wordpress_legacy/includes/class-t13-ne-thresholds.php`, [`thresholdTypes.json`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/data/json/other/thresholdTypes.json)
    - **Target Module:** [`T13Thresholds.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/mechanics/T13Thresholds.js)
    - [x] Implemented all 34 canonical Threshold types (`holds`, `structural`, `way`, `window`, `difficulty`, `cartesian`, `relative`, etc.) with `canAccess`, `openWindowToWay`, lossless serialization, and `T13CompositeDescendant.js` integration.

13. **Full 19-Element Quests**
    - **Rule & Legacy Sources:** [`docs/rules/Quests.md`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/docs/rules/Quests.md), `wordpress_legacy/includes/class-t13-ne-quests.php`, [`QuestSpread.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/systems/QuestSpread.js)
    - [ ] Expand `QuestSpread.js` to full 19-element Quest generation and resolution.

---

## Workstream B — Composite / Nested Descendants & Vehicle-Locations

- [x] **Core Composite / Nested Descendant Module:** Implemented [`T13CompositeDescendant.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/mechanics/T13CompositeDescendant.js) supporting `Zeal` (`Vehicle`) `Location` Descendants (`SizeAnnex`, `Yonder` Incarna, canonical Facet Location Types), `mountSlots`, Size/volume containment (`T13Boons.getBoonValue`), mounting/unmounting/atomic replacement, independent child Wound routing & structural cascade, recursive Chi/Edge/Glow costing, and lossless JSON serialization.
- [x] **Class-Level Hooks:** Updated [`SuperKnot`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/mechanics/t13ne-knots.js), [`Descendant`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/characters/t13ne-descendants.js), and [`T13Location`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/world/t13ne-locations.js) with `removeDescendant`, `mountDescendant`, `unmountDescendant`, `replaceDescendant`, canonical `locationType`, and nested `saveAsProficiency()` / `serialize()` persistence.
- [x] **Sub-Locations, Loose Contents & Transfers:** Added `createRoomLocationDescendant`, `addSubLocation`, `connectSubLocations`, `placeDescendant`, `takeDescendant`, `transferDescendant`, `getSubLocations`, and `listAllContents` in [`T13CompositeDescendant.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/mechanics/T13CompositeDescendant.js), plus `applyHealingToCompositeTarget` in [`T13HealingRules.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/mechanics/T13HealingRules.js).
- [ ] **Migrate `T13ShipBlueprint.js` off `hp`/`maxHp`:** Replace generic `hp`/`maxHp` fields on ship components with canonical T13 `WOUND_LEVELS`, Freshness states, and `T13CompositeDescendant` slots.
- [ ] **Session Actions:** Add `mountDescendant`, `unmountDescendant`, and `repairComponentWound` actions to `T13Session.js`.
- [ ] **3D Visual Attachment & Workbench Inspector:** Wire `ShipFactory` visual attachment to composite `mountSlots` and add a nested Descendant inspector in the Workbench UI.

---

## Workstream C — Hitches & Trigger Proficiencies Pool (≥100/Facet = 2,400+ Hitches)

> **Schema Note:** Modern Knot-schema Hitches (`HitchType` + `Gnarl` + `Trigger` Proficiencies + `Bane`) differ from the 272 legacy PHP `Handicaps` in `class-t13-ne-hitches.php` / `class-t13-ne-db.php`. Treat legacy PHP entries as conceptual seeds only—never port the flat schema directly.

- [ ] **Generic Core Hitches:** Author ≥60 modern Knot-schema Hitches per Facet across all 24 Facets (1,440+ Hitches).
- [ ] **Species-Specific Hitches:** Author species-bound Hitches and Trigger Proficiencies (≥15 per Facet equivalent across core + game species).
- [ ] **Culture-Specific Hitches:** Author culture/pact-bound Hitches (≥15 per Facet equivalent).
- [ ] **Planet / Environment-Specific Hitches:** Author world/hazard-bound Hitches (≥10 per Facet equivalent).
- [ ] **Validation CLI:** Create `scripts/validate_hitch_pack.mjs` to enforce Knot-schema validity, valid Facet/Gnarl/Trigger references, and zero duplicate names.

---

## Workstream D — Engine-to-T13 Bridge Systems & Game Authoring Helpers

1. **D1. Atmospheric & Sensory Asset Bridge**
   - [x] Created [`T13AtmosphericBridge.js`](file:///D:/GIthubreps/t13nge/T13NarrativeGameEngine/src/t13ne/modules/systems/T13AtmosphericBridge.js) (`createAtmosphericPack`, `validateAtmosphericPack`, `resolveAtmosphericState`, `TENSION_LEVEL_NAMES`, `missingAssets` telemetry).
   - [ ] Build Three.js lighting/shader driver, WebAudio stem mixer, animation trigger adapter, and Workbench Atmospheric Pack editor.
2. **D2. Typed Narrative Cue & Event Bus (`T13CueBus`)**
   - [ ] Emit typed cues (`WOUND_INFLICTED`, `HITCH_TRIGGERED`, `DRAMA_PLAYED`, `SHOCK_ROLLED`, `ATMOSPHERE_SHIFT`, `COMPONENT_DETACHED`, `COMPONENT_DISABLED`) for game engines to subscribe to.
3. **D3. Simulation ↔ T13 Telemetry Contract**
   - [ ] Translate physics impulse, thermal load, and harmonic dissonance into T13 Stakes, Wounds, and Stress without leaking `hp` into core.
4. **D4. Diegetic Presentation / Masking Registry**
   - [ ] Allow per-game UI terminology skinning over canonical T13 mechanics.
5. **D5. Runtime Procedural Proficiency / Hitch / Location Minter**
   - [ ] Deterministic save-scoped minting for procedural galaxies, species, and worlds without mutating immutable Core Codex (`src/t13ne/data/json/proficiencies/Profs/*`).
6. **D6. Deterministic Chronolith Save/Replay & Diff Engine**
   - [ ] Unified serialization of `T13Session`, Composite Descendants, delta `t13-content-package`, and PRNG state.
7. **D7. Authoring CLI & Lint Suite**
   - [ ] Scaffolds and rule validators for Content Packages, Hitch Packs, Atmospheric Packs, Composite Blueprints, and Tech Trees.
