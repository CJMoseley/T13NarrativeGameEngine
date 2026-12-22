# T13 Narrative Game Engine — Specification Implementation Todo List

Generated from the four companion specifications in `updated_external_specs/`:
1. **Part 1:** Universal Planetary Simulation Model Specification
2. **Part 2:** Biosphere, Morphology & Animation Simulation Specification
3. **Part 4:** Colonial Divergence, Cultural Drift & Galactic History Simulation Specification
4. **Part 5:** T13NE System & Workbench Inconsistencies (Companion Note)

---

## Wave 1: Part 5 — Critical Runtime Crashes, Rule-Inversion Bugs & Core Consistency Fixes

- [x] **1.1 `t13ne-reasoning.js` (§7 Rules of the Loom & Reasoning Engine):**
  - Rename internal `this.loomRules` to `this.narrativePrinciples` (disambiguating from `t13ne-narrative-weaving.js` structural invariants) with a compatibility getter.
  - Implement 4-Tier Loom Rule Hierarchy (Tier 1 Override 4.0–5.0, Tier 2 Primary Dynamic 3.0, Tier 3 Structural Baseline 2.0, Tier 4 Pacing & Continuity 1.0).
  - Add `TAPESTRY_PROFILES` and `resolveRuleWeights(tapestryProfile, validOverrides)` validating override keys.
  - Fix `evaluateNarrative()` template interpolation (`${proposedEvent}` and weighted rule list).
  - Replace hardcoded escalation bias in `suggestNextBeat()` with beat-type aware pacing (`Weft` vs `Warp`, Tension level, Tapestry profile).
- [x] **1.2 `t13ne-npc.js` (§11 & §13 NPCController & CharacterTraitProjector):**
  - Fix `_getIChingAdvice()` `TypeError` crash (`behaviorBiases = null` -> safe default `{ biases: {} }`).
  - Export `CharacterTraitProjector` with dirty-flag memoization across `'minimal'`, `'standard'`, and `'referee'` tiers and normalized 6-field behavioral grammar.
  - Update `NPCController.getAIProfile(options)` to merge `promptProjection`, live `psychosocialState`, and `interlocutorImpression`.
- [x] **1.3 `t13ne-social-ordeals.js` & `T13PsychosocialStateMachine.js` (§12 & §13 Psychosocial Ordeals & State Machine):**
  - Fix `Suggested_Facets` comma-separated string indexing bug (`"Awe"` instead of `"A"`).
  - Add `resolveSocialAction()` updating both `target.impressions` and `actor.reactions` plus 3-scene sustained ≥2 delta First Impression replacement.
  - Fix `transferStress()` to use the target's actual Facet and Boon instead of `'Generic'` / `13`.
  - Add `applyTopologicalPsychDefence()` and expand `applyPsychologicalDefence()` to cover all 20 canonical defences.
  - Export `calculatePsychosocialMoveDifficulty(mode, stance, spaceStats, ownerStats)` implementing all 9 `PsychosocialDifficulties.json` formulas.
  - Add emotional `momentum` / `currentDirection` resistance & decay, locked-node handling, and co-occupancy contagion in `T13PsychosocialStateMachine.applyStimulus()`.
- [x] **1.4 `t13ne-stress.js` (§11 Shock & Strain Mechanics):**
  - Store `boon` and `diceStr` on `stressState[dieId]`.
  - Fix `rollShock()` to roll the actual Boon Die (not hardcoded `1d6`) and evaluate `Minimum`, `Maximum`, `Over Stress`, `Odd`, `Even` against true die bounds.
  - Add `isShockLocked(character)`, `relieveShockWithTwistChi()`, and `relieveShockViaUnconsciousness()`.
- [x] **1.5 `t13ne-boon.js`, `T13TestRules.js`, `t13ne-pacts.js` (§9 & §10 Cooperative Values, Value Tests & Crowd/Horde):**
  - Add `T13Boons.combineCooperativeValues(entries, options)` (`1× Super-Value` adhoc cap, `2× Super-Value` horde cap, O(1) `{ boon, scale, count }` batching), `calculateReducedBoonSum()`, and `calculateMonsterFacetValue()`.
  - Export `resolveValueTest()` in `T13TestRules.js` (direct comparison, `d100` strict `<`, cross-suit/Yin-Yang/doubles/multiples/Gematria Failure Levels).
  - Export `CrowdHordeEntity` (`Dominion` Incarna, pooled Facet Boons, `Monster Pool` grow/split/scatter).
- [x] **1.6 `t13ne-tension.js`, `t13ne-plots.js`, `T13SessionDramaCards.js` (§8 Tension Scale, Hierarchical Pull, Multi-Slot Embodiments & Conflict Totals):**
  - Add `toSuspense11()` / `toTension6()` and `propagatePlotPull(node, options)` (true 2-delta pull + Referee Break veto).
  - Fix `generatePlotOutline()` `plot.Rank || plot.PlotRank` reference.
  - Upgrade `T13Plot.hookCharacter()` and `attachEmbodiment()` for multi-slot `Hidden`/`Pulled`/`Pushed`/`External` embodiments without overwriting dual-side hooks.
  - Upgrade `T13Plot.getConflictTotal()` to compute `reducedBoonTotal` via `T13Boons.getBoonValue` + `getBoonReduced`.
  - Separate `decayYarn()` from Tension `applyAutoDecay()`, and upgrade `pushOpposedCharacters()` from log-only stub to structured encounter pairing.
  - Fix `Drama:Configure` in `T13SessionDramaCards.js` to not truncate `tensionLevel` at `6`.
- [x] **1.7 `t13ne-sway.js`, `T13Tapestry.js`, `t13ne-tests.js` (§10 Tao-Sway, Mutable Tapestry, 0-Proficiency Ordeals & Hybrid Card/Dice):**
  - Export `TaoSwayManager` (Yin/Yang dual pools, 2:1 blind fallback, conversions).
  - Export `MutableTapestryGraph` (reconfigurable Anti-Facet pairings, Yin/Yang polarities, I-Ching changing-line transitions).
  - Export `calculateOrdealDrawAllowance()` (0-Proficiency Score-to-Draw gating + pool overflow) and `resolveHybridCardDiceTest()`.
- [x] **1.8 `T13SessionRules.js` (§9 & §12 Session Engine Commands):**
  - Register `Test:Value`, `Test:Assist`, `Social:Action`, and `Psychosocial:Stimulus`.

---

## Wave 2: Part 1 — Universal Planetary Simulation Model

- [x] **2.1 Regime-First Planetary Synthesis:** Deterministic world seed, macro descriptors, and regime tags (`terrestrial_hydro`, `cryo_alkane`, `molten_silicate`, `tidally_locked_eyeball`, `gas_giant_envelope`, `airless_body`, `ring_system`).
- [x] **2.2 Configurable Stellar Parameters:** Spectral class, luminosity, age, configurable `[Fe/H]` metallicity, and interplanetary transit/communication lag `tau`.
- [x] **2.3 Crustal Relief Modes:** Active plate-tectonic spherical Voronoi/dual-mesh vs. stagnant-lid, airless crater saturation, tidal/icy lineaments, and molten-silicate cooling tiles.
- [x] **2.4 Coupled Hydrology & Erosion:** Fluid selection (`H2O`, `CH4/C2H6`, `NH3`, silicate lava), thermal slumping, and hydraulic advection.
- [x] **2.5 Exported Requirement Vector & Epochal Catastrophe Log:** Read-only contract (`surface_gravity_g`, `pressure_and_oxidizer`, `active_solvent & temp_band`, `magnetic_field_and_uv`, `regime_tags`, `epochal_events`).

---

## Wave 3: Part 2 — Biosphere, Morphology, Animation & Pipeline Graph Compiler

- [x] **3.1 Exotic Biosphere Regimes & 4-Tier System Guarantee:** Support all 8 regimes (including Mineralized Ice Pressure-Shells, Diamond-Shell Electrostatic Cells, Piezoelectric Superconducting Ring Life) and 4-tier fallback.
- [x] **3.2 T13 Lea/Bulmäs Adaptive Radiation & Offline FEM Veto:** Niche shuffling, epochal catastrophe bottlenecks, homology/vestigial inheritance, controlled chimerical splicing, and FEM stress/buckling veto.
- [x] **3.3 Procedural Dimorphism & Inverse Bind Synchronization:** `g ∈ [-1, 1]` orthogonal sub-channels (`skel_ratio`, `torso_volume`, `limb_mass`, `craniofacial`, `larynx_neck`), `j_rest(g, seed)` + `IBM` recalculation, and midpoint corrective shapes.
- [x] **3.4 `PipelineGraphCompiler` & Manifest Presets:** Zod-validated JSON manifest schema, 6 engine presets, topological cycle validation, binary config serialization, and shader permutation fallback rules.

---

## Wave 4: Part 4 — Colonial Divergence, Cultural Drift & Galactic History

- [x] **4.1 Coupled Cultural State Vector:** `T(t)` (Tapestry + mutable Anti-Facet/polarity), `H(t)` (Gematria/Harmonics), and `A(t)` segmented into Surface/Environmental, Institutional/Legal, and Imported/Immigrant inertia bands.
- [x] **4.2 Founder-Effect Snapshot & Internal Drift:** `A_colony(t0) = A_parent(t0) + epsilon_sample` with transit lag `tau` and archaic preservation.
- [x] **4.3 Indigenous Substrate & Absorbed-Colony Mixing:** Weighted convex blend `A_new = (1 - alpha - beta) * A_colonizer + alpha * A_substrate + beta * A_absorbed`.
- [x] **4.4 Post-Contact Convergence & Trade-Lingua Persistence:** `Delta A_i = kappa * F_ij * (A_j - A_i)`, dominant-standard gravity, creolization, and Dissonant Gematria rebound.
- [x] **4.5 Event-Driven Galactic Scaling:** Macro-event stepping, hierarchical Pact rollup, and seed + delta persistence.
