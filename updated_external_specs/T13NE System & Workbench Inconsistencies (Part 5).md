# **T13NE System & Workbench Inconsistencies (Companion Note — Part 5\)**

This document records design, semantic, and code-vs-rules inconsistencies surfaced across the T13 Narrative Engine (T13NE) specification and workbench discussions so they can be audited without losing track of them.

## ***1\. Facet Semantics & Graph Mutability***

- **Kinematics vs. generic stat axes:** **Burden** is the load/impediment of carrying something (not gravitational or inertial mass), **Inertia** is unaccelerated motion/momentum (not static friction or stasis), and **Zeal** is acceleration/impetus (not generic work throughput). Annexes rooted in these Facets exhibit distinct behaviors: Burden brings costs or physical Descendant prerequisites, Inertia introduces activation delays/coasting reserves, and Zeal demands physical movement/travel across terrain.  
- **Static 12-pair assumption vs. mutable Tapestry graph:** Anti-Facet pairings and Yin/Yang polarities are mutable per Tapestry rather than hardcoded into 12 fixed opposite pairs; the 24 Facets should be treated as a configurable graph while preserving canonical names and single-letter notation. This mutability also affects Annex construction, where Root, Channel, Umbral, and Nimbed Facet combinations dictate Boons, Edges, and Glows.

## ***2\. Test Engine vs. Rulebook Parity***

- **Ordeal test wrapper vs. Ordeal draw loop:** `T13NE_Tests.ordealTest` primarily acts as a Stakes-multiplier router into `cardTest`/`diceTest`, whereas table Ordeals rely on Proficiency-gated draws (0/1/2+ proficiencies), Score-to-Draw reduction, pool-limit overflow, shared Wild Pool pairing, and Annex/Descendant draw mechanics (averaged vs. rolled-and-reduced). Specialized Ordeals like Snap-fire use Snap-fire cards to limit actions and trigger Snap-Failures, while Yarn-Tangling Ordeals resolve retcons/paradoxes across suits (Clubs for actual facts, Hearts for lies/myths, Diamonds for rumor/art, Spades for perception).  
- **Card test vs. dice/resource hooks:** `cardTest` does not incorporate d6 Proficiency dice, Strain dice, or Extra Chi/Sway dice in the same way `diceTest` does. Card mechanics rely heavily on Pip values, Trumps (e.g., Clubs trumping Bartering, Controlling, Guarding, and Magic), suit-based defenses (Disarm Parries or Ward Soaks), and Ordeal Pool manipulation.

## ***3\. Wounds, Healing & Death-Spiral Assumptions***

- **Banal healing / Chi-sink bias:** Treating recovery as a flat Chi-removal sink overlooks healing and repair modes (*First-Aid*, *Chirurgery*, *Medicine*, *Surgery*, *Repair*, *Psychotherapy*, *Healing*, *Jury-rigging*, *Narrative Healing*, *Natural Regeneration*, *Physical Therapy*) that use card suits, Trumps, Stakes, and state transitions (`Fresh`, `Untreated`, `Treated`, `Stabilized`, `Re-opened`, `Festering`). Specific Annex Edges and Glows (e.g., Festering, Living, Relief Successes) directly modify healing difficulties, wound stabilization, or wound degradation.  
- **Mortal/Carnage \= death assumption:** High-tier wounds can mutate characters via non-lethal Hitches, scars, or Alternate/Facet shifts rather than acting solely as terminal failure states. Wound levels range from Distract (Level 1\) up to Carnage (Level 6), where high-level wounds like Ace of Clubs Carnage can induce Maiming, Crippling, or permanent character transformations.

## ***4\. Plots, Hooks, Gains & Tension***

- **Hooks vs. Gains:** Hooks latch/target characters into Plots or Conflicts; Gains (Sway, Chi, Descendants, membership, advancement) provide the actual payouts. Hook events can target character I-Ching Hexagrams or Hitches, while Gains yield specific rewards such as Accolades, Lore Descendants, or Province Super-Skills.  
- **Multi-side hooking:** A single character can be hooked on both sides of a Conflict, turning split loyalties into contested leverage rather than a single-track quest. This interacts with Wyrd Tarot dispatches, Snags, and Frays that exploit split loyalties during Opposed Ordeals.  
- **Tension vs. Suspense naming & coupling:** `t13ne-tension.js` mixes legacy `Tension` documentation with `T13NE_Suspense` (0–11 clamping) alongside Scene/Act/Plot pull rules (2+ level delta tugs) and Five Changes dynamics (`Tension` and `Pressure`). High Tension scenes dictate when Snap-fire Ordeals apply, while specific card plays (e.g., Comic Successes) can lower Tension Levels and flush the Drama Pool.

## ***5\. Conflict Embodiments, Sides & Conflation Risks***

- **Three distinct axes easily conflated in code:** Embodiment Modes, Conflict Sides, and Embodiment Anchors must be handled as discrete systems to prevent schema misalignment during state updates.  
  - **Embodiment Modes (**`conflictEmbodiments.json`**):** `Hidden` (embedded inside a character already embodying another side, creating internal Tension/Pressure), `Pulled` (influenced predominantly by Tensions), `Pushed` (influenced predominantly by Pressures), and `External` (attached outside characters—Tones, Hurdles, Monsters, Turns, Locations, Descendants, Quests, Ordeals, Tests, Pact-Descendants, Obstacles—or used as an External Stand-in in low-Suspense scenes).  
  - **Conflict Sides / Positional Roles (**`conflictSides.json`**):** `Dominant`, `Pressed`, `Above`, `Internal`, `Below`, `External`, `Shadows`, and `DeeperShadows`.  
  - **Embodiment Anchors / Forms (**`EmbodimentTypes.json`**):** The 21 Facet-anchoring forms (`Incarna`, `Persona`, `Core`, `Hitch`, `Monster`, `Proficiency`, `Annex`, `Descendant`, `Location`, `Pact-Descendant`, `Lore`, `Tone`, `Ordeal/Test/Hurdle`, `Obstacle`, `Quest/Hurdle`, `Emotions`, `Turn`, `Failure`, `Success`, `Fumble`, `Critical`).  
- **Overloaded / conflated terms to audit in code & schemas:**  
  - `External` appearing as both an Embodiment Mode (`conflictEmbodiments.json`) and a Conflict Side (`conflictSides.json`).  
  - `Internal` appearing as a Conflict Side (`conflictSides.json`) while internal-to-character attachment is modeled via the `Hidden` Embodiment Mode (`conflictEmbodiments.json`).  
  - `Rational` appearing as a narrative/conflict classification (e.g., Rational Conflicts, Rational characters/monsters) rather than a member of the `conflictEmbodiments.json` enum.  
  - **Tension vs. Pressure routing asymmetry:** `Pulled` defaults to Tension; `Pushed` defaults to Pressure; `Hidden` creates internal Tension/Pressure between sides. Different Monster types embody these dynamics, such as Object (Burden), Horde (Dominion), Temperamental (Fury), Guardian (Rook), Villain (Sin), and Doom-weaver (Wyrd).

## ***6\. T13 Narrative Logic & State-Machine Mismatches***

- **Plot Rank vs. Hooked-Target & Payout Rules:** Plots can only directly target or spend Yarn on Hooked characters and Extras (or established party Pacts), and only Hooked characters receive direct Gains (unhooked characters at best share a Gain). The multi-rank Yarn rollup across Scene, Act, Story, Arc, Volume, Epic, and Cycle needs explicit auditing where sub-plots split the party or branch asynchronously. Payout calculations are strictly defined via Chi cost formulas (\`Base Cost \+ Boon \+ Proficiencies \+ Nimbeds \- Umbrals\`) when converting narrative gains into structured Annexes.  
- **Dual-Sided Hooking, Identification & Payout Collisions:** Hooking a single character on both sides of a Conflict creates internal fault lines. Rules must audit identification and secrecy constraints (characters should not know their own Embodiment unless revealed by the Yarn-Teller or guessed from context “I’m not the hero? I’m the comic relief?\!”), conflicting Gain triggers, and how opposing Hooks resolve without deadlock during Weft and Zenith beats, especially when paradoxical stakes arise during Yarn-Tangling Ordeals.  
- **Quest I-Ching & Changing-Line Transitions:** Dynamic objective trajectories across changing hexagrams, Age shifts (e.g., Age of Law, Age of Jumbling, Age of Crime, Age of Inundation), and Conflict resolution must be tracked so quest conditions, Perils, and Gain triggers do not desync from active Plot states in state-machine tracking.  
- **Suspense/Tension Pull vs. Genre/Tone Vetoes:** Mechanical pull rules (such as 2+ level deltas tugging Act/Plot suspense) risk tonal whiplash—such as light romance or comedy threads drifting into lethal slaughterhouse stakes—requiring explicit Yarn-Teller/Referee break or veto semantics rather than unchecked numeric drift. Tone can be actively shifted or anchored via specialized Success types, such as Comic, Fierce, or Radiant Successes.

## ***7\. Rules of the Loom, Rule of Cool & Reasoning Engine Weighting***

- **Flat unweighted rule list vs. human Yarn-Teller hierarchy:** *Narrative-Weaving.md* designates *The Entertaining Loom* (Rule of Fun) as the single most important rule, allows Tapestries/genres to re-rank rule order (e.g., placing *The Tonal Loom* first in genre pieces), and defines *The Glorious Loom* (Rule of Cool), *The Comedic Loom* (Rule of Funny), and *The Tonal Loom* as override rules that suspend *The Believable Loom* or *Logical Loom*, whereas `t13ne-reasoning.js` stores `this.loomRules` as a flat, unweighted array with no priority order, Tapestry overrides, or exception semantics.  
- **Template string interpolation bugs in t13ne-reasoning.js evaluateNarrative():** Proposed Event is rendered as an empty string (`""`) instead of `${proposedEvent}` and ``this.loomRules.map(r => `- `)`` omits `${r}`, sending 13 blank bullet points to `AIService.generateText()`.  
- **Hardcoded escalation bias in suggestNextBeat():** Unconditionally prioritizes *The Tensioned Loom* and *The Surprise Loom* regardless of genre, tone, player agency (*The Collaborative Loom*), or whether the active beat is a Weft (recovery/tension release) vs. a Warp.  
- **Naming collision between this.loomRules in t13ne-reasoning.js and this.loomRules / LOOM\_RULES in t13ne-narrative-weaving.js:** The former represents the 13 meta-narrative Loom rules from *Narrative-Weaving.md*, while the latter represents the 13 structural weaving invariants such as *Warp Demands Weft* and *Memory of the Knot*.  
- **Proposed 4-Tier Loom Rule Hierarchy:** To resolve unweighted evaluation issues, rules should be evaluated in four distinct tiers:  
  - **Tier 1: Override Looms (Weight 4.0–5.0):** `Entertaining`, `Glorious` (Cool), `Comedic` (Funny), `Tonal`. Supercede physical/logical constraints when activated by Tapestry profiles or active narrative overrides.  
  - **Tier 2: Primary Dynamic Looms (Weight 3.0):** `Collaborative`, `Tensioned`, `Surprise`, `Dramatic`. Drive core narrative pacing, beat shifts, player agency, and suspense scaling.  
  - **Tier 3: Structural Baseline Looms (Weight 2.0):** `Believable`, `Logical`, `Consistent`. Provide causality, verisimilitude, and internal coherence when higher-tier overrides are inactive.  
  - **Tier 4: Pacing & Continuity Looms (Weight 1.0):** `Harmonious`, `Resonant`. Govern long-term thematic resolution and arc stability.  
- **Tapestry Profiles & Dynamic Overrides:** Specific genres re-rank tier weights dynamically (e.g., Action/Heroic elevates `Glorious` to Tier 1; Comedy elevates `Comedic` to Tier 1; Horror/Noir elevates `Tonal` and `Tensioned` while suppressing `Glorious`).  
- **Refactored t13ne-reasoning.js Architecture:**  
  - **Disambiguation Rename:** Rename internal `this.loomRules` to `this.narrativePrinciples` to prevent collisions with structural weaving invariants in *t13ne-narrative-weaving.js*.  
  - **Dynamic Weight Resolution (**`resolveRuleWeights`**):** Implement weight calculation taking into account the active Tapestry profile and validating `validOverrides` against known rule keys before applying modifiers.  
  - **Fix** `evaluateNarrative()` **String Interpolation:** Repair broken prompt formatting by properly inserting `${proposedEvent}` and mapping rules via `` `- ${r.name} (Weight: ${r.weight}): ${r.description}` ``.  
  - **Beat-Type Aware Pacing in** `suggestNextBeat()`**:** Replace hardcoded escalation logic with beat-aware guidance—promoting Weft (recovery, tension release, character moments) when Tension is high or following Warp beats, and promoting Warp (action, escalation, conflict) when momentum stalls.  
- 

## ***8\. Dramatic Tensions, Embodiments, Conflicts & Plot Tension Audit***

- **1\. Three Incompatible Tension / Pressure / Suspense Scales & Clamping Collisions:**  
  - **Rulebook vs. Runtime Scale Drift:** *Tension.md* and `tensionLevels.json` define a **1–6 scale** (*1: None*, *2: Low*, *3: Medium*, *4: High*, *5: Open Conflict*, *6: Tragic Conflict*, while *Tension.md* prose also mentions recording Plot tension on a **1–13** scale); `suspenseLevels.json` defines a **0–11 scale** (*0: Exhausted* through *11: Catastrophic*); and `T13Session.js` / `T13AtmosphericBridge.js` / `T13SessionRules.js` define a **1–12 scale** split into three 4-level bands (`1–4: Tension`, `5–8: Pressure`, `9–12: Suspense`).  
  - **Cross-Module Clamping Bugs:** `t13ne-tension.js` clamps raw values to `0..11` and normalizes them to `1..6` via `Math.ceil(level / 2)`, whereas `T13SessionRules.js` (`Tension:SetLevel` / `Tension:Adjust`) clamps to `1..12`, and `T13SessionDramaCards.js` (`Drama:Configure`) clamps `drama.tensionLevel` to `1..6` (`Math.max(1, Math.min(6, ...))`)—truncating any session level above 6 whenever `Drama:Configure` runs.  
  - **Threshold Mismatches in** `t13ne-plots.js`**:** `T13Plot` defaults `this.tensionLevel = 2` ("Default Low/Medium"), triggers `pushOpposedCharacters()` at `this.tensionLevel >= 4` with the comment `// Medium Tension or higher` (even though `4` is *High* in `tensionLevels.json`, *Alert* in `suspenseLevels.json`, and *Strain* in `T13Session`), checks `this.tensionLevel >= 5` in `Loom` toward `Zenith`, and shifts narrative voice tiers at `4` and `7` (matching `suspenseLevels.json` / *Subplots.md* Tension ≥ 7, which `t13ne-tension.js` can never distinguish once normalized to `1..6`).  
- **2\. Plot Tension Hierarchy & Pull Propagation Errors (**`t13ne-tension.js` **vs.** `t13ne-plots.js`**):**  
  - **Global Singleton Overwrites Per-Plot State:***Tension.md* and *Subplots.md* specify that every element in the 8-rank hierarchy (Cycle, Epic, Volume, Arc, Chapter, Story, Act, Scene) maintains its own Tension/Suspense level so different Plots can hold distinct Tension levels simultaneously. Instead, `T13NE_Tension` (`t13ne-tension.js`) is a global singleton with only three flat slots (`tiers: { scene, act, plot }`) and sets `effective = Math.max(scene, act, plot)`. Every `T13Plot.updateTension()` call overwrites the shared global `scene`, `act`, or `plot` slot (collapsing `Chapter` through `Cycle` into `plot`), while `T13Session` (`Plot:Update`) mutates `plot.tensionLevel` in isolation without syncing `state.drama.tensionLevel` or parent/child Plots. Additionally, `generatePlotOutline()` contains a property reference mismatch, referencing `this.PlotRank` instead of `this.Rank`.  
  - **Incorrect "2+ Level Delta Pull" Math in** `propagatePull()`**:** *Tension.md* states: *"If the current Scene is 2 or more Tension Levels away from the Act then it will pull the Act one closer, and if the Act is 2 or more Tension Levels away from its Plot's Tension Level then it will also pull the Plot one Level closer."* `T13NE_Tension.propagatePull(sourceTier, delta)` ignores the actual tier delta (`|scene - act| >= 2`) and instead cascades `Math.floor(mag / 2)` of the input step upward—causing a `+1` step from `0` to pull `act` by `+1` even when the gap is only `1`, and failing to pull an Act downward when a Scene drops 2+ levels below it.  
  - **Missing Top-Down Bounds, Genre Vetoes & Incorrect Auto-Decay:** *Tension.md* defines Suggested Tension windows from parent Plot → Act → Scene and requires Referee/Yarn-Teller **Breaks** to prevent genre/tonal drift (e.g., Romance escalating into lethal conflict). Additionally, `T13Plot.applyAutoDecay()` decays `tensionLevel` down to `0` and marks the plot `isDormant = true`, conflating Tension with *Subplots.md*'s Yarn decay (`1 Yarn/session` until `0` triggers the **Rogue Subplot Procedure**).  
- **3\. Dramatic Tensions (**`Internal`**,** `Hidden`**,** `Pull`**,** `Push`**,** `External`**) & Embodiment Registry Collisions:**  
  - **Four-Way Embodiment Vocabulary Mismatch:**  
    - `conflictEmbodiments.json` defines the 4 **Embodiment Modes**: `Hidden`, `Pulled`, `Pushed`, `External`.  
    - `conflictSides.json` defines the 8 **Conflict Sides**: `Dominant`, `Pressed`, `Above`, `Internal`, `Below`, `External`, `Shadows`, `DeeperShadows`.  
    - `EmbodimentTypes.json` defines the 21 **Facet-Anchoring Forms**: `Incarna`, `Persona`, `Core`, `Hitch`, `Monster`, `Proficiency`, `Annex`, `Descendant`, `Location`, `Pact-Descendant`, `Lore`, `Tone`, `Ordeal/Test/Hurdle`, `Obstacle`, `Quest/Hurdle`, `Emotions`, `Turn`, `Failure`, `Success`, `Fumble`, `Critical`.  
    - **Bug in** `t13ne-plots.js`**:** `PLOT_EMBODIMENTS` hardcodes 21 unrelated literary archetypes (`Antagonist`, `Catalyst`, `Guardian`, `Herald`, `Mentor`, `Shadow`, `Trickster`, `Ally`, `Threshold`, `Artifact`, `Sanctuary`, `Maze`, `Prophecy`, `Betrayal`, `Sacrifice`, `Revelation`, `Reversal`, `Catastrophe`, `Redemption`, `Legacy`, `Nexus`) and enforces them in `attachEmbodiment()`, bypassing `conflictEmbodiments.json`, `conflictSides.json`, and `EmbodimentTypes.json`.  
  - **Single-Hook Overwrite Breaks** `Hidden` **/** `Internal` **Dual-Side Embodiments:** Per `conflictEmbodiments.json`, a `Hidden` Embodiment embeds a Conflict side inside a Character *already embodying another side*, creating **Internal Tension and/or Pressure** between those sides (distinct from the positional `Internal` Conflict Side in `conflictSides.json`). Because `T13Plot.hookCharacter()` overwrites `this.characters[existingIndex]` with a single `{ hookSide, hookFacet }`, a character cannot hold both a primary Embodiment (`Pulled`/`Pushed`) and a `Hidden` Embodiment (or dual-side hook) on the same Plot.  
  - **Unimplemented Embodiment Dynamics (**`Pulled` **vs.** `Pushed`**, Projections & Stand-ins):** `T13Plot.pushOpposedCharacters()` is a log-only stub. The engine does not differentiate `Pulled` Embodiments (drawn together by Tension) from `Pushed` Embodiments (driven into confrontation by Pressure), nor does it implement `tensionLevels.json` / `suspenseLevels.json` rules for Add-Stress events, **External Stand-in Embodiments** in low-Suspense scenes, **Projected Embodiments** (when confronting a `Hidden` Embodiment at Tension ≥ 3 / Suspense ≥ 6 projects a fake `Pulled`/`Pushed` role onto the confronter), or `Hidden` collapsing into `Push`/`Pull`/`External Monster` at Open/Tragic Conflict (Tension ≥ 5 / Suspense ≥ 8).  
  - **Conflict Total Formula Mismatch:** `T13Plot.getConflictTotal()` sums raw `conflictBoons` plus ad-hoc `conflictAnnexes` (`escalation`, `stakes`, `fallout`), whereas `T13NE_Plots.displayConflict()` computes Side Boons by summing Facet **Boon Values** (`T13Boons.getBoonValue(Scale + Boon)`) and reducing the sum via `T13Boons.getBoonReduced(totalValue)`.  
- **4\. Proposed Architectural Fixes:**  
  - **Unify Scale Mapping (**`0–11` **Canonical Suspense ↔** `1–6` **Tension Band):** Standardize `0–11` (*suspenseLevels.json*) as the canonical numeric scale (aligning `Drama:Configure` and `T13Session` to `0..11` or providing a lossless `toSuspense11()` / `toTension6()` mapper so `Tension:SetLevel` and `Drama:Configure` never desync).  
  - **Per-Plot Tension & True 2-Delta Pull Algorithm:** Store `tensionLevel` on each `T13Plot` node in the 8-rank hierarchy (`Cycle → Epic → Volume → Arc → Chapter → Story → Act → Scene`) and compute pull via actual tier distance: when `|child.tensionLevel - parent.tensionLevel| >= 2` (and no genre/Referee Break veto is active), move `parent.tensionLevel` by `Math.sign(child.tensionLevel - parent.tensionLevel)` (1 step closer), cascading upward one tier at a time. Separate Yarn decay (`decay() -> goRogue()`) from Tension levels.  
  - **Multi-Slot Embodiment Model on Plots & Conflicts:** Replace single-slot `hookCharacter()` overwrites with an `embodiments[]` array per Plot/Conflict supporting multiple entries per Character (`{ entityId, side, mode: 'Pulled'|'Pushed'|'Hidden'|'External', anchorType, facet, isStandIn, projectedFrom }`), preserving `PLOT_EMBODIMENTS` only as optional narrative motif tags.  
- **Unify Conflict Boon Valuation:** Route `T13Plot.getConflictTotal()` through `T13Boons.getBoonValue()` and `T13Boons.getBoonReduced()` to match `displayConflict()` and *Conflict-Spreads.md*.  
- **5\. Reference Implementation: propagatePull(), hookCharacter() & getConflictTotal():**  
  - The following JavaScript reference implementations update the plot hierarchy, multi-slot embodiment attachment, and conflict valuation logic:

```js
// 1) Hierarchical 2-Delta propagatePull() with Referee/Genre Break Vetoes
function propagatePull(node, options = {}) {
  if (!node || !node.parent || options.refereeBreakVeto) return;
  const parent = node.parent;
  const delta = node.tensionLevel - parent.tensionLevel;
  if (Math.abs(delta) >= 2) {
    parent.tensionLevel += Math.sign(delta);
    propagatePull(parent, options);
  }
}

// 2) Multi-Slot hookCharacter() / attachEmbodiment()
function attachEmbodiment(plot, entry) {
  if (!plot.embodiments) plot.embodiments = [];
  const newEmbodiment = {
    entityId: entry.entityId,
    side: entry.side, // Dominant, Pressed, Above, Internal, Below, External, Shadows, DeeperShadows
    mode: entry.mode, // Hidden, Pulled, Pushed, External
    anchorType: entry.anchorType, // 21 Facet-Anchoring Forms from EmbodimentTypes.json
    facet: entry.facet,
    isStandIn: !!entry.isStandIn,
    projectedFrom: entry.projectedFrom || null
  };
  plot.embodiments.push(newEmbodiment);
  return newEmbodiment;
}

// 3) Value-Reduced getConflictTotal()
function getConflictTotal(sideBoons = []) {
  const totalValue = sideBoons.reduce((sum, boon) => sum + T13Boons.getBoonValue(boon), 0);
  return T13Boons.getBoonReduced(totalValue);
}">}
```

## ***9\. Cooperative Actions, Rule of Values & Crowd / Horde Modeling***

- **1\. Rulebook Specification (Rule of Values, Cooperative Lifting & Horde/Crowd Pooling):**  
  - **Rule of Values (**`dominion.js`**,** *Boons.md***,** *Test-Value.md***):** Rather than adding Boons linearly (`13 + 13 ≠ 26`), T13 converts each participant's Boon into its numeric **Value** (`V = round(B * 2^(B^(1/3)))`), sums the Values (`V_total = Σ V_i`), and reduces `V_total` back to a combined **Boon** via the Boon table. For example, two characters with **Boon 13** (*Value 66* each) lifting or pushing together generate `66 + 66 = 132 Value`, reducing to **Boon 21** (sufficient to overcome a car's *Inertia 18* \= *Value 111* in *Test-Value.md*).  
  - **Asymptotic Coordination Caps (**`Super-Value` **vs.** `2× Super-Value`**):**  
    - *Ad-Hoc / Uncoordinated Cooperation (*`dominion.js -> Rule: "Values"`*):* Combined Values cannot exceed the base Boon's **\`Super-Value\`** (`getBoonValue(getBoonValue(B))`). For Boon 13 (*Value 66*, *Super-Value 1,087*), even 17 or 1,000 people lifting together cap at **1,087 Value** (*Boon 32/33*), modeling coordination bottlenecks and preventing an army of ants from linearly overpowering a giant.  
    - *Coordinated Crowd / Horde Monster (*`dominion.js -> Monster: "Horde"`*, Patterns-Extras-Descendants.md, Pact-Descendants.md):* A **Horde** or organized crowd is modeled as a single `Pact Descendant` entity (`Dominion` Incarna) that automatically pools member Facet and Annex Values into larger Boons up to **\`2 × Super-Value\`** due to group coordination (with an optional legacy variant capping at the individual's Value as a Boon). Hordes also maintain a **Monster Pool** (drawing `Dominion Draw` cards when growing, playing at least 1 card when split or attacked, scattering into individuals when emptied, and adding `Monster Pool Size Score` bonuses to perception, overwhelming, or multi-target actions).  
- **2\. Current Codebase Gaps & Inconsistencies:**  
  - **Unbounded** `T13Boons.addBoons()` **& Minimal Adoption (**`t13ne-boon.js`**):** `T13Boons.addBoons(...boons)` sums `getBoonValue(boon)` and reduces back to a Boon (with ceiling bump `if (value > getBoonValue(nboon)) nboon += 1`, yielding `21` for `13 + 13`), but implements **no \`Super-Value\` (1×) or Horde (2×) coordination ceiling**. Moreover, `addBoons()` is currently invoked in only one place (`poolCollectiveBoons()` in `CreationOrdeal.js`, where Creation Ordeals themselves set `boonsPooled: false`) and is unused across gameplay tests, actions, and character/group modules.  
  - **No Cooperative / Assist Resolution in Test & Session Engines (**`T13TestRules.js`**,** `t13ne-tests.js`**,** `T13SessionRules.js`**):** `resolveDiceTest()` accepts only a single scalar `boon` and `proficiencies` count, and `T13TestRules.js` lacks a `resolveValueTest()` function altogether (missing direct Value comparisons, cross-suit/Yin-Yang Failure Levels, and probabilistic `d100` `aval / (aval + bval)` resolution from *Test-Value.md*). `T13SessionRules.js` also lacks a `Test:Assist` or `Group:PoolAction` command to merge multiple characters into one pooled check.  
  - **Fragmented Pact & Crowd Modeling (**`t13ne-pacts.js`**,** `T13PactSocialAges.js`**,** `t13ne-conflicts.js`**,** `t13ne-plots.js`**):** `PactAnnex` (`t13ne-knots.js` / `t13ne-pacts.js`) stores only a flat `members` array without pooling member Facet/Annex Values or tracking a Horde `Monster Pool`. Meanwhile, `T13PactSocialAges.js` estimates `masterAnnex.boon` with a heuristic (`pactTierChi + Math.floor(groupSize.chi / 4)`) rather than Value pooling, and `t13ne-conflicts.js` / `t13ne-plots.js` have no unified Crowd/Horde adapter allowing a group of Extras or citizens to act and be targeted as a single object.  
- **3\. Proposed Architectural Fixes:**  
  - **Add** `combineCooperativeValues(entries, options)` **to** `t13ne-boon.js`**:** Support both individual Boons and `{ boon, scale, count }` batch entries (so a crowd of 500 Extras computes in O(1) without instantiating 500 objects), applying `1 × maxSuperValue` for `mode: 'adhoc'` (cooperative lifting/assists) and `2 × maxSuperValue` for `mode: 'horde'` (coordinated crowds/Hordes).  
  - **Add** `resolveValueTest()` **&** `helpers` **Pooling to** `T13TestRules.js` **/** `T13SessionRules.js`**:** Allow `Test:Roll` and `Test:Value` to accept `cooperatingActors` / `helpers`, automatically combining their relevant Facet/Annex Values via `combineCooperativeValues()` and supporting *Test-Value.md* probabilistic `d100` rolls.  
- **Add** `CrowdHordeEntity` **/** `PactAnnex.getPooledFacetBoon()`**:** Model crowds, mobs, and Hordes as a single `Pact` Descendant (`Dominion` Incarna) with pooled Facet/Annex Boons (`mode: 'horde'`), `Monster Pool` state (`grow()`, `sufferSplitOrAttack()`, `isScattered`), and single-entity combat/ordeal/physics interfaces.  
- **4\. Reference Implementation: combineCooperativeValues(), resolveValueTest() & CrowdHordeEntity:**  
  - The following concrete JavaScript reference implementations provide the standardized cooperative pooling, probabilistic value tests, and single-entity crowd/horde adapters across the engine:

```js
// 1) combineCooperativeValues() in t13ne-boon.js
function combineCooperativeValues(entries = [], options = {}) {
  const mode = options.mode || 'adhoc'; // 'adhoc' | 'horde'
  const legacyCap = options.legacyCap || false;
  if (!entries || entries.length === 0) return 0;
  let totalValue = 0;
  let anchorBoon = 0;
  let maxSingleValue = 0;
  for (const entry of entries) {
    let boon = 0, scale = 0, count = 1;
    if (typeof entry === 'number') {
      boon = entry;
    } else if (entry && typeof entry === 'object') {
      boon = entry.boon || 0;
      scale = entry.scale || 0;
      count = entry.count || 1;
    }
    const effectiveBoon = boon + scale;
    const val = getBoonValue(effectiveBoon);
    if (effectiveBoon > anchorBoon) anchorBoon = effectiveBoon;
    if (val > maxSingleValue) maxSingleValue = val;
    totalValue += val * count;
  }
  const superVal = getBoonValue(getBoonValue(anchorBoon));
  let cap = (mode === 'horde') ? (2 * superVal) : superVal;
  if (mode === 'horde' && legacyCap) cap = Math.min(cap, maxSingleValue);
  const finalValue = Math.min(totalValue, cap);
  return getBoonReduced(finalValue);
}


// 2) resolveValueTest() in T13TestRules.js matching Test-Value.md

function resolveValueTest(params = {}) {

  const { actorBoon = 0, targetBoon = 0, targetDifficulty = null, helpers = [], mode = 'adhoc', rollD100 = null, actorSuit = null, targetSuit = null } = params;

  const effectiveTargetBoon = targetDifficulty !== null ? T13Boons.difficultyToBoon(targetDifficulty) : targetBoon;

  const pooledActorEntries = [actorBoon, ...helpers];

  const finalActorBoon = combineCooperativeValues(pooledActorEntries, { mode });

  const aval = getBoonValue(finalActorBoon);

  const bval = getBoonValue(effectiveTargetBoon);

  const total = aval + bval;

  const smallerVal = Math.min(aval, bval);

  const winProb = total > 0 ? (aval / total) : 0.5;

  let success = false, isTie = false, roll = null;

  if (typeof rollD100 === 'number') {

    roll = rollD100;

    const pctThreshold = Math.floor(winProb * 100);

    success = roll < pctThreshold; // Strict '<' per Test-Value.md

  } else {

    if (aval === bval) { isTie = true; success = false; }

    else { success = aval > bval; }

  }

  let failureLevel = 0;

  if (!success && !isTie) {

    failureLevel = Math.max(1, Math.ceil(smallerVal / 10)); // Test smaller-Value side

    if (actorSuit && targetSuit) {

      if (getSuitColor(actorSuit) !== getSuitColor(targetSuit)) failureLevel += 1;

      if (isSameYinYangPolarity(actorSuit, targetSuit)) failureLevel += 1;

    }
    if (roll !== null && (roll % 11 === 0)) failureLevel += 1; // Double numbers (11, 22...)
    if (roll !== null && (roll % 10 === 0 || roll % 25 === 0)) failureLevel += 1; // Target % multiples/sub-multiples
    if (roll !== null && (roll >= 1 && roll <= 13)) failureLevel += 1; // 1-13 Gematria numerology crunch
  }
  return { success, isTie, finalActorBoon, aval, bval, winProb, roll, failureLevel };
}

// 3) CrowdHordeEntity in t13ne-pacts.js / t13ne-conflicts.js
class CrowdHordeEntity {
  constructor(id, name, members = [], dominionBoon = 10) {
    this.id = id;
    this.name = name;
    this.incarna = 'Dominion';
    this.members = members; // Array of { entityId, facetBoons: { FacetName: boon }, scale: 0 }
    this.dominionBoon = dominionBoon;
    this.monsterPool = [];
    this.isScattered = false;
  }
  getPooledFacetBoon(facetName) {
    if (this.isScattered) return 0;
    const entries = this.members.map(m => ({
      boon: (m.facetBoons && m.facetBoons[facetName]) || 0,
      scale: m.scale || 0,
      count: 1
    }));
    return combineCooperativeValues(entries, { mode: 'horde' });
  }
  grow(cardsDrawn = []) {
    if (this.isScattered && this.members.length > 1) this.isScattered = false;
    this.monsterPool.push(...cardsDrawn);
  }
  sufferSplitOrAttack(cardsToPlayCount = 1) {
    if (this.monsterPool.length === 0) {
      this.isScattered = true;
      return [];
    }
    const played = this.monsterPool.splice(0, cardsToPlayCount);
    if (this.monsterPool.length === 0) this.isScattered = true;
    return played;
  }
  getMultiTargetBonus() { return this.isScattered ? 0 : this.monsterPool.length; }
  getPerceptionBonus() { return this.isScattered ? 0 : Math.floor(this.monsterPool.length / 2); }
}
```

- **Note on Character and Descendant Value Double-Counting:** When pooling values for cooperative actions or Horde entities, care must be taken to avoid double-counting character Facet values and descendant Master Annex values when a descendant derives its rating directly from its owner's base stat.

## ***10\. Summary of Cross-System Dual-Layer Architectural Drift & Critical Runtime / Rule-Inversion Bugs***

- **1\. Dual-Layer Boon Calculation Inconsistency (t13ne-boon.js / T13MonsterSystem.js):**  
  - **Root-Cause Diagnostic:** Codebase modules frequently perform direct linear addition of Boon ratings (e.g., `13 + 13 = 26`) instead of adhering to the rulebook specification (`Boons.md`, `Annexes.md`), which requires converting each Boon to its non-linear Value (`V = round(B * 2^(B^(1/3)))`), summing raw Values, and mapping back to a reduced Boon rating (yielding `Boon 21`). Additionally, Monster Facet scaling (`Value * (1 + count)`) is omitted in monster creation pipelines.  
  - **Reference Implementation:**

```js
// Value-Reduced Boon Addition & Monster Facet Multiplier in t13ne-boon.js
function calculateReducedBoonSum(boons = []) {
  const totalValue = boons.reduce((sum, b) => sum + T13Boons.getBoonValue(b), 0);
  return T13Boons.getBoonReduced(totalValue);
}

function calculateMonsterFacetValue(baseBoon, activeMonsterFacetCount = 1) {
  const baseValue = T13Boons.getBoonValue(baseBoon);
  const scaledValue = baseValue * (1 + activeMonsterFacetCount);
  return { scaledValue, effectiveBoon: T13Boons.getBoonReduced(scaledValue) };
}
```

- **2\. Ordeal 0-Proficiency Draw Mechanical Discrepancy (T13SessionRules.js / t13ne-tests.js):**  
  - **Root-Cause Diagnostic:** Runtime test engines default 0-Proficiency Ordeal checks to instant failures or un-gated single card draws. Table rules specify that having zero Proficiencies gates draw access, requires Score-to-Draw conversions to reduce draw allowances, and enforces Ordeal Pool overflow and Wild Pool pairing restrictions.  
  - **Reference Implementation:**

```js
// Gated 0-Proficiency Draw Calculation in T13SessionRules.js
function calculateOrdealDrawAllowance(character, ordealContext) {
  const proficiencyCount = ordealContext.proficiencies ? ordealContext.proficiencies.length : 0;
  let baseDraws = 0;
  if (proficiencyCount === 0) {
    const scoreLimit = ordealContext.score || 0;
    baseDraws = Math.max(1, Math.floor(scoreLimit / 10)); // Score-to-Draw reduction
  } else if (proficiencyCount === 1) {
    baseDraws = 2;
  } else {
    baseDraws = 2 + (proficiencyCount - 1);
  }
  const poolLimit = ordealContext.poolLimit || 7;
  const overflow = Math.max(0, (ordealContext.currentPool.length + baseDraws) - poolLimit);
  return { allowedDraws: baseDraws - overflow, overflowDiscard: overflow, isZeroProficiencyGated: proficiencyCount === 0 };
}
```

- **3\. Shock / Strain Dice & Resource Integration Omissions (t13ne-tests.js / t13ne-stress.js):**  
  - **Root-Cause Diagnostic:** Executable test wrappers isolate card draws from d6 Proficiency dice, Strain dice, and Extra Chi/Sway resource injections, breaking the hybrid card/dice mechanics defined in rulebook specifications.  
  - **Reference Implementation:**

```js
// Hybrid Test Resolution in t13ne-tests.js
function resolveHybridCardDiceTest(params = {}) {
  const { drawnCards = [], proficiencyDiceCount = 0, strainDiceCount = 0, extraChiSpent = 0, extraSwaySpent = 0 } = params;
  const cardPips = drawnCards.reduce((sum, c) => sum + (c.pips || 0), 0);
  let profBonus = 0;
  for (let i = 0; i < proficiencyDiceCount; i++) { profBonus += Math.floor(Math.random() * 6) + 1; }
  let strainBonus = 0, strainHazards = 0;
  for (let i = 0; i < strainDiceCount; i++) {
    const roll = Math.floor(Math.random() * 6) + 1;
    if (roll === 1) strainHazards += 1;
    else strainBonus += roll;
  }
  const resourcePips = (extraChiSpent * 2) + extraSwaySpent;
  const totalScore = cardPips + profBonus + strainBonus + resourcePips;
  return { totalScore, cardPips, profBonus, strainBonus, strainHazards, resourcePips };
}
```

- **4\. Sway ↔ Tao-Sway Conversion Mechanics (t13ne-sway.js / T13GainRules.js):**  
  - **Root-Cause Diagnostic:** Runtime schemas store Sway as a monolithic scalar pool rather than dynamically splitting and converting between Yin (defensive/passive) and Yang (active/offensive) Sway pools during Ordeal blinds, Annex Tangle payments, and payout transactions.  
  - **Reference Implementation:**

```js
// Dual-Pool Tao-Sway State Manager in t13ne-sway.js
class TaoSwayManager {
  constructor(yin = 0, yang = 0) { this.yinSway = yin; this.yangSway = yang; }
  payBlind(amount, type = 'yang') {
    if (type === 'yang') {
      if (this.yangSway >= amount) { this.yangSway -= amount; return true; }
      const deficit = amount - this.yangSway;
      if (this.yinSway >= deficit * 2) { this.yangSway = 0; this.yinSway -= deficit * 2; return true; }
    } else {
      if (this.yinSway >= amount) { this.yinSway -= amount; return true; }
      const deficit = amount - this.yinSway;
      if (this.yangSway >= deficit * 2) { this.yinSway = 0; this.yangSway -= deficit * 2; return true; }
    }
    return false;
  }
  convertYinToYang(yinAmount) {
    if (this.yinSway < yinAmount) return false;
    this.yinSway -= yinAmount;
    this.yangSway += Math.floor(yinAmount / 2);
    return true;
  }
}
```

- **5\. I-Ching / Tapestry Schema Mismatches (T13SessionRules.js / T13Tapestry.js):**  
  - **Root-Cause Diagnostic:** Character I-Ching hexagrams, changing-line state transitions, and Tapestry graph mutability are treated as static descriptive metadata in runtime JSON rather than active state drivers that dynamically drive quest trajectories, hook triggers, and Anti-Facet pairings.  
  - **Reference Implementation:**

```js
// Active I-Ching Transition & Tapestry Graph Mutator in T13Tapestry.js
class MutableTapestryGraph {
  constructor(canonicalPairs = {}) { this.facetGraph = { ...canonicalPairs }; }
  reconfigureAntiFacet(facetA, newAntiFacet) { this.facetGraph[facetA] = newAntiFacet; }
  triggerChangingLine(character, lineIndex) {
    if (!character.hexagram) return null;
    const lines = character.hexagram.lines || [0,0,0,0,0,0];
    lines[lineIndex] = lines[lineIndex] === 0 ? 1 : 0;
    character.hexagram.primary = this.calculateHexagramId(lines);
    return character.hexagram.primary;
  }
  calculateHexagramId(lines) { return lines.reduce((acc, val, idx) => acc + (val << idx), 0); }
}
```

- 

## ***11\. Character Personality & Characterization Architecture and AI Prompt Projection Helpers***

- **1\. Unified Multi-Layer Character Personality Framework:**  
  - **Facet Boons, Adjectives & Tapestry Pairings:** *\[source: 2\]* Core behavioral tendencies derive directly from the 24 canonical Facet ratings (e.g., Awe, Burden, Craft, Dominion) and their descriptive adjective registers *\[source: 2\]*. Anti-Facet pairings and Yin/Yang polarities form a mutable Tapestry graph mapping innate psychological drives and behavioral tension axes.  
  - **Personality Annexes (Personas, Cores, Archetypes & Resolved Hitches):** *\[source: 2\]* Characters organize psychological identity into Master Annexes and Personality Annexes *\[source: 2, 3\]*. Personas represent public/social fronts, Cores represent internal motivations, Archetypes dictate narrative roles, and Resolved Hitches serve as structural character-growth anchors that expand proficiency slot capacity *\[source: 2\]*.  
  - **Name Geometry, Gematria & Musical Harmonics:** *\[source: 3\]* Character names map to numeric Gematria crunch values (1–13 Gematria cycles) *\[source: 3\]*, geometric letter resonances, and musical interval frequencies that establish baseline emotional chords and failure/critical numerology triggers.  
  - **I-Ching Hexagrams, Changing Lines & Unchanging Powers:** *\[source: 3\]* Primary hexagrams define overarching archetypal state trajectories, changing lines govern active quest transitions and story-beat triggers *\[source: 3\]*, and unchanging hexagrams grant stable Unchanging Powers.  
  - **Card Yarn Significators & Wyrd Tarot Integration:** *\[source: 3\]* Suit significators (Clubs/Hearts/Diamonds/Spades) align characters with specific Ordeal trumps *\[source: 3\]*, structural themes (such as The Court) *\[source: 3\]*, and Wyrd Tarot spreads *\[source: 2, 3\]*.  
  - **Character Catalysts & Psychosocial Action Spaces:** *\[source: 2, 3\]* Catalysts define dramatic behavioral triggers, while Psychosocial Action Spaces (such as mindscapes or the Lea) *\[source: 2, 3\]* provide internal environments where psychological conflicts unfold as Ordeals *\[source: 2, 3\]*.  
- **2\. Game-Specific Expansion Datasets (Setting Extensions):**  
  - **Optional Astrological & Hermetic Correspondences:** Datasets such as `astrologySigns.json` and `hermeticCorrespondences.json` are framed as optional, setting-specific expansion modules rather than core engine requirements. They demonstrate how the standard T13 Trigger → Gain / Stress grammar seamlessly extends into specialized planetary, elemental, or esoteric campaigns.  
- **3\. Memoized CharacterTraitProjector Helper Architecture:**  
  - **Dirty-Flag Memoization & Lossless Compression:** To prevent state duplication and eliminate lossy vector compression on active character traits, the `CharacterTraitProjector` maintains a dirty flag keyed to state mutation timestamps. Prompts are generated across three distinct profile tiers:  
    - **Minimal Tier (NPC/Extra):** Compact projection containing top Facet adjectives, core Persona/Archetype, primary hexagram, and active Catalyst.  
    - **Standard Tier (Hero/Major NPC):** Includes full Facet ratings, Personas, Cores, changing lines, and card significator themes.  
  - **Normalized Short Deterministic Behavioral Grammar:** Rather than injecting verbatim rule tables, the multi-tiered personality state is compressed into a normalized short-descriptor grammar containing six concise behavioral fields:  
    - **Voice/Mask:** Public presentation and persona tone derived from Personas, Archetypes, and Awe/Jeer Facet registers.  
    - **Seeks/Gain:** Core motivations and primary payoff conditions derived from Cores, I-Ching Hexagrams, and active Quests.  
    - **Pressured By:** Friction axes and active vulnerabilities derived from Anti-Facet pairings, Hitches, and Catalysts.  
    - **Vents Via:** Preferred stress-relief or action channels derived from Fury/Zeal Facets, Master Annexes, and Ordeal preferences.  
    - **Acute Shock Triggers:** Environmental or psychological conditions that trigger immediate Shock/Strain accumulation or trauma state transitions.  
    - **Relational Harmonics:** Inter-character affinity and tension resonances derived from Name Geometry, Gematria cycles, and card suit significators.  
- **2\. Game-Specific Expansion Datasets, System Independence & Trigger Hooks:**  
  - **Optional Astrological & Hermetic Correspondences:** Datasets such as `astrologySigns.json` and `hermeticCorrespondences.json` are framed as optional, setting-specific expansion modules rather than core engine requirements. They demonstrate how the standard T13 Trigger → Gain / Stress grammar seamlessly extends into specialized planetary, elemental, or esoteric campaigns.  
  - **System Independence of Yin/Yang Gains and Stress/Strain/Shock:** Yin and Yang Gains (representing passive/receptive vs. active/assertive polarities in Tao-Sway and Chi) operate entirely independently from the Stress, Strain, and Shock resource tracking mechanics. There is no direct correlation or functional equivalence between Yin/Yang states and the accumulation or relief of Stress, Strain, or Shock.  
    - **Actual T13NE Shock & Strain Mechanics (**`Shocks-and-Shocked-Dice.md` **&** `Strains-and-Straining-Dice.md`**):** Shock is not a standalone sanity or trauma meter, but the overflow state when a Facet or Annex Boon Die exceeds its Stress Limit (Max Roll) or Stress-Strain Limit (Min Roll \+ 1). On the Sway Table, 1 Shock is directly equivalent to 1 Twist. Any Shocked Die locks the character out of taking normal actions or paying Sway, Chi, or Yarn until all Shocks on that die are relieved—either by rolling the Shocked Die per `shockDice.json`, paying the Twist-equivalent Chi cost, or taking unconsciousness for an Extend Duration (which can be mitigated by discarding cards from Style Reserves). In `t13ne-stress.js`, `rollShock()` incorrectly hardcodes a 1d6 RNG instead of rolling the actual Boon Die (breaking Minimum/Maximum and Over Stress checks) and misses Twist-Chi payment and unconsciousness/Style Reserve relief mechanisms.  
- **3\. Memoized CharacterTraitProjector Helper Architecture:**  
  - **Minimal Tier (NPC/Extra):** Compact projection containing normalized Voice/Mask, Seeks/Gain, and Primary Drive descriptors.  
  - **Standard Tier (Hero/Major NPC):** Includes full normalized behavioral grammar (Voice/Mask, Seeks/Gain, Pressured By, Vents Via, Stress/Strain/Shock Lockdown Posture, Relational Harmonics) alongside Facets, Hexagrams, and Card Significators.  
    - **Referee Tier (Full Engine Context):** Exhaustive export including full behavioral grammar, Gematria numerology, Shocked Die lockdown states and Twist-Chi relief options, optional expansion datasets, Psychosocial Action Space bounds, and full Resolved Hitch histories.  
- **4\. Reference Implementation: CharacterTraitProjector:**  
  - The following JavaScript reference implementation provides memoized prompt projection across minimal, standard, and referee context tiers:  
- 

```js
class CharacterTraitProjector {
  constructor(character) {
    this.character = character;
    this.cache = new Map();
    this.isDirty = true;
  }
  markDirty() { this.isDirty = true; this.cache.clear(); }
  projectPrompt(profile = 'standard') {
    if (!this.isDirty && this.cache.has(profile)) return this.cache.get(profile);
    const c = this.character;
    let text = `[Character: ${c.name}]\n`;
    if (profile === 'minimal') {
      text += `Archetype: ${c.archetype || 'Extra'} | Persona: ${c.persona || 'None'}\n`;
      text += `Primary Drive: ${c.topFacetAdjective || 'Unspecified'} | Hexagram: ${c.hexagramId || 'Unset'}\n`;
    } else if (profile === 'standard') {
      text += `Persona: ${c.persona} | Core: ${c.core} | Archetype: ${c.archetype}\n`;
      text += `Facets: ${JSON.stringify(c.facetBoons || {})}\n`;
      text += `Hexagram: ${c.hexagramId} (Changing Lines: ${c.changingLines || 'None'})\n`;
      text += `Significator: ${c.cardSignificator || 'Unassigned'}\n`;
      text += `Lockdown Posture: ${c.isShockLocked ? 'Action & Resource Locked (Shocked Die)' : 'Active'}\n`;
    } else if (profile === 'referee') {
      text += `FULL ENGINE PROJECTION:\nPersona: ${c.persona} | Core: ${c.core} | Archetype: ${c.archetype}\n`;
      text += `Gematria Value: ${c.gematriaScore || 0} | Harmonics: ${c.musicalKey || 'C Major'}\n`;
      text += `Facets & Annexes: ${JSON.stringify(c.annexes || [])}\n`;
      text += `Shock States: ${JSON.stringify(c.shockedDice || [])} | Twist-Chi Relief Cost: ${c.twistChiReliefCost || 0}\n`;
      text += `Resolved Hitches: ${JSON.stringify(c.resolvedHitches || [])}\n`;
      if (c.expansions) text += `Expansions (Astrology/Hermetic): ${JSON.stringify(c.expansions)}\n`;
    }
    this.cache.set(profile, text);
    if (profile === 'referee') this.isDirty = false;
    return text;
  }
}
```

- 

## ***12\. Psychosocial Ordeals, Action Spaces & Psychological Defences Audit***

- **1\. Rulebook Architecture vs. Runtime Split & Session Engine Disconnection:**  
  - **Four Canonical Psychosocial Space Classes:** The rulebook (*Psychosocial-Action-Spaces.md*, *Social-Ordeals.md*) defines four distinct space classes: **Class 1** (Private mindscapes containing 3–12 Facet Spaces mapped via Triangular, Animal Triangular, 4-Quadrant Elemental Temperament, and Hexagonal Empathic layouts), **Class 2** (Clique Social Maps spanning \-10 Violent to \+10 Kinship Social Ordeal Levels across 9 interactionTypes, 6 Dominion-capped parasocialTypes contact tiers, and 4 edge colors × 6 line styles), **Class 3** (Underworlds operating as Descendant entities with Master Annexes, Edges, and Glows), and **Class 4** (Mercurial chaotic spaces).  
  - **Codebase Split & Session Disconnection:** Operational logic is split between graph state-machines (`t13ne-psychosocial-spaces.js`, `T13PsychosocialStateMachine.js`) and legacy map factories in `t13ne-social-ordeals.js` that overwrite `char.psychosocialSpace.currentState` directly. Crucially, neither module is registered in the headless session engine—`T13SessionRules.js` completely lacks `Social:*` and `Psychosocial:*` execution commands.  
- **2\. Unenforced Psychosocial Traversal Difficulties & Empathic Map Stress Rules:**  
  - **Ignored** `PsychosocialDifficulties.json` **Formulas:** `PsychosocialDifficulties.json` defines 9 distinct formulas across 3 movement types (Border Crossing, Line Transit, Space Traversal) and 3 Eidolon stances (Assisted, Neutral, Opposed) scaled by Space Facet Draw/Score/Boon and owner Zeal, Rook, Wyrd, Yonder, or Incarna ratings. `T13PsychosocialStateMachine.applyStimulus()` ignores all 9 formulas, performing unweighted BFS steps using raw input intensity.  
  - **Unimplemented Personality & Geometry Mechanics:** Extrovert/Introvert Stress Gain/Relief rules on Hexagonal states (Socializing vs. Considering) are completely missing. `createPrivateGeometryMap()` hardcodes only 4 Facets instead of 3–12 Facet Spaces plus compressed/hidden sub-spaces; `createCliqueSocialMap()` omits dotted/arrowed line styles, proximity/Venn overlaps, and `parasocialTypes.json` Dominion contact caps; and `createUnderworldOverlay()` omits Descendant Annexes, Edges, and Glows.  
- **3\. Critical Bugs in Social Ordeals & Actions (t13ne-social-ordeals.js):**  
  - **Suggested\_Facets String Indexing Bug:** `socialOrdealActions.json` stores `Suggested_Facets` as a comma-separated string (e.g., `"Awe, Dominion, Enigma..."`). `performSocialAction()` evaluates `actionData?.Suggested_Facets?.[0]`, extracting the single character `"A"` instead of `"Awe"`.  
  - **One-Way ±1 Impression Updates & Omitted Social Dynamics:** `performSocialAction()` hardcodes a ±1 impression change on the target only, ignoring each action's specific Impression range, ignoring Reaction (how the actor's impression of the target changes), omitting Soul/Facade modifiers in `calculateZerothImpression()`, omitting First Impression replacement after a ≥ 2 level delta sustained for 3+ Scenes, and omitting automatic `socialOrdealLevels.json` / `interactionTypes.json` responses (e.g., \-10 Violent 3-card Psych attacks or Suspense gating) and bystander effects (Boo, Cheer-on, Humiliate, Insult).  
  - **Histrionic transferStress() Bug:** Relieves `overstressedCount + 1` across dice while hardcoding target Facet `'Generic'` with Boon 13 instead of using the target's actual Facet Boon.  
- **4\. Stubbed Psychological Defences & Missing Nightmare Zones:**  
  - **Prose-Only Defences & Omitted Topological Mutations:** `applyPsychologicalDefence()` implements only 5 of 20 canonical defences from `psychologicalDefences.json` as prose-only stubs (Denial, Avoidance, Projection, Rationalization, Repression)—missing the other 15 (Acting out, Displacement, Dissociation, Distortion, Frenzy, Hysteria, Monstrous, Passive-Aggression, Posturing, Reaction Formation, Reflection, Regression, Sublimation, Suppression, Working Through) and failing to mutate the character's Psychosocial Space (such as Denial fog/veils, Displacement portals, Dissociation emotion-card Obstacles locking out Facets, Reaction Formation fortresses/Extras, or Repression \+1 Stress/day ticks on waking/sleeping).  
  - **Missing Nightmare Zones (**`nightmareZones.json`**):** `nightmareZones.json` (0 Relieved through 5 Parasomnia Nightmare Star, featuring mandatory Stress-to-exit costs, Monster Facet spawning, and cross-sleeper contagion) completely lacks implementation in the runtime engine.  
- **5\. Reference Implementation: Psychosocial Traversal Difficulty, Dual-Impact Social Action & Topological Psychological Defence:**  
  - The following JavaScript reference implementations resolve psychosocial traversal difficulties, dual-impact social action processing, and topological space mutations for psychological defences:

```js
// 1) calculatePsychosocialMoveDifficulty() implementing PsychosocialDifficulties.json
function calculatePsychosocialMoveDifficulty(mode, stance, spaceStats = {}, ownerStats = {}) {
  const draw = spaceStats.draw || 1;
  const score = spaceStats.score || 4;
  const boon = spaceStats.boon || 13;
  const zeal = ownerStats.zealDraw || 1;
  const rook = ownerStats.rookDraw || 1;
  const wyrd = ownerStats.wyrdBoon || 13;
  const yonder = ownerStats.yonderBoon || 13;
  const incarna = ownerStats.incarnaBoon || 13;
  if (mode === 'Border Crossing') {
    if (stance === 'Assisted') return Math.max(1, draw - zeal);
    if (stance === 'Opposed') return score + rook;
    return score;
  } else if (mode === 'Line Transit') {
    if (stance === 'Assisted') return Math.max(1, draw);
    if (stance === 'Opposed') return score + T13Boons.getBoonValue(wyrd);
    return score + draw;
  } else if (mode === 'Space Traversal') {
    if (stance === 'Assisted') return Math.max(1, score - zeal);
    if (stance === 'Opposed') return boon + T13Boons.getBoonValue(incarna);
    return boon + yonder;
  }
  return score;
}

// 2) resolveSocialAction() with parsed Suggested_Facets & Impression/Reaction tracking
function resolveSocialAction(actor, target, actionDef, testResult) {
  const rawFacets = actionDef.Suggested_Facets || "Awe, Dominion";
  const suggestedFacets = typeof rawFacets === 'string' ? rawFacets.split(',').map(s => s.trim()) : rawFacets;
  const primaryFacet = suggestedFacets[0] || "Awe";
  const success = testResult.success;
  const impDelta = success ? (actionDef.Impression_Gain || 1) : -(actionDef.Impression_Loss || 1);
  const reactDelta = success ? (actionDef.Reaction_Gain || 1) : -(actionDef.Reaction_Loss || 1);
  if (!target.impressions) target.impressions = {};
  if (!actor.reactions) actor.reactions = {};
  target.impressions[actor.id] = (target.impressions[actor.id] || 0) + impDelta;
  actor.reactions[target.id] = (actor.reactions[target.id] || 0) + reactDelta;
  if (!target.impressionHistory) target.impressionHistory = {};
  const hist = target.impressionHistory[actor.id] || { count: 0, sustainedDelta: 0 };
  if (Math.abs(impDelta) >= 2) { hist.count += 1; hist.sustainedDelta += impDelta; }
  else { hist.count = 0; hist.sustainedDelta = 0; }
  if (hist.count >= 3) {
    target.firstImpressions = target.firstImpressions || {};
    target.firstImpressions[actor.id] = target.impressions[actor.id];
  }
  target.impressionHistory[actor.id] = hist;
  return { primaryFacet, impDelta, reactDelta, currentImpression: target.impressions[actor.id] };
}

// 3) applyTopologicalPsychDefence() mutating Private Psychosocial Space
function applyTopologicalPsychDefence(character, space, defenceType, attack) {
  if (!space || !space.nodes) return;
  if (defenceType === 'Denial') {
    space.nodes.forEach(node => {
      if (node.facet === attack.targetFacet) {
        node.hasDenialVeil = true;
        node.perceptionDifficulty = (node.perceptionDifficulty || 0) + 10;
      }
    });
  } else if (defenceType === 'Displacement') {
    const portal = { id: `portal_${Date.now()}`, sourceFacet: attack.targetFacet, targetFacet: attack.redirectFacet || 'Burden' };
    space.conceptPortals = space.conceptPortals || [];
    space.conceptPortals.push(portal);
  } else if (defenceType === 'Dissociation') {
    const targetNode = space.nodes.find(n => n.facet === attack.targetFacet);
    if (targetNode) {
      targetNode.isLockedOut = true;
      targetNode.lockoutObstacleCard = attack.card || { pip: 10, suit: 'Spades' };
    }
  } else if (defenceType === 'Repression') {
    character.repressedMemories = character.repressedMemories || [];
    character.repressedMemories.push({ card: attack.card, facet: attack.targetFacet, dailyStressTick: 1 });
  }
}
```

- 

## ***13\. Unified Psychosocial State Machine & AI NPC Prompt Architecture***

- **1\. Architectural Overview & Current Disconnections:**  
  - **Multi-Character Psychosocial State Machine:** `PsychosocialSpace.js`, `T13PsychosocialStateMachine.js`, and `t13ne-psychosocial-spaces.js` define deterministic behavioral and emotional state machines. Shared Empathic topologies maintain per-character occupancy, Role/Mentor/Pact Bridge Nodes, and live `behavioralIntent` bias vectors that govern character responses.  
  - **Five Codebase Gaps & Disconnections:**  
    - **NPCController Disconnection & TypeError Crash:** `NPCController` (`t13ne-npc.js`) never queries current emotional nodes, `behavioralIntent`, active Bridge Nodes, or Class 2 Clique impressions toward the interlocutor—dumping raw un-compressed gain lists and `ichingAdvice`. Furthermore, `_getIChingAdvice()` throws a runtime `TypeError` crash when setting `behaviorBiases` to `null` and subsequently accessing `behaviorBiases.biases`.  
    - **Unimplemented Co-Occupancy & Contagion:** `getOccupantsInSpace()` is unused by `applyStimulus()`, preventing co-located NPCs on shared maps from reinforcing or dampening each other's emotional states. Class 2 Clique social actions (`t13ne-social-ordeals.js`) mutate `char.psychosocialSpace.currentState` directly instead of routing through `T13PsychosocialStateMachine`.  
    - **Stubbed Emotional Momentum/Inertia:** Emotional momentum is initialized in `moveToState()` but never incremented or decayed in `applyStimulus()`, leading to instantaneous state snap-backs rather than sustained emotional inertia.  
    - **Missing Personality-to-Psychosocial Coupling:** Extrovert/Introvert Stress rules on Socializing vs. Considering, Facet Boons, Psychological Defences locking nodes, and `PsychosocialDifficulties.json` formulas fail to modulate transitions or `behavioralIntent`.  
    - **Disconnected Reasoning & Generation Services:** `T13NE_Reasoning` and `T13NarrativeGenerator` do not read active cast states from `T13PsychosocialStateMachine`.  
- **2\. Proposed Unified Bridge Architecture:**  
  - **Deterministic Context Synthesis:** Static `CharacterTraitProjector` descriptors (Voice/Mask, Seeks, Pressured By, Vents Via, Relational Harmonics) merge with live `T13PsychosocialStateMachine` state (active node, momentum, `behavioralIntent`, Role/Mentor bridge connections, and interlocutor Clique impressions) into a compact prompt projection for AI NPCs, Yarn-Tellers, and reasoning engines.  
- **3\. Reference Implementation: Fixed NPCController & Enhanced State Machine:**  
  - The following JavaScript reference implementations fix the `NPCController` crash, integrate prompt projections with state machine inputs, and handle co-occupancy contagion alongside momentum decay:

```js
// 1) NPCController Fixes & AI Prompt Integration (t13ne-npc.js)
_getIChingAdvice(character) {
  const hex = character.hexagram;
  if (!hex) return null;
  const behaviorBiases = character.behaviorBiases || { biases: {} };
  return {
    primaryHexagram: hex.primary || 1,
    changingLines: hex.lines || [],
    biases: behaviorBiases.biases || {}
  };
}

getAIProfile(character, interlocutor = null, stateMachine = null) {
  const projector = new CharacterTraitProjector(character);
  const basePrompt = projector.projectPrompt('standard');
  let dynamicState = "";
  if (stateMachine) {
    const psychState = stateMachine.getCharacterState(character.id);
    if (psychState) {
      dynamicState += `Current Emotion Node: ${psychState.currentNode} (Momentum: ${psychState.momentum})\n`;
      dynamicState += `Behavioral Intent: ${JSON.stringify(psychState.behavioralIntent)}\n`;
      dynamicState += `Active Bridge Nodes: ${JSON.stringify(psychState.activeBridges || [])}\n`;
    }
  }
  if (interlocutor && character.impressions) {
    const impression = character.impressions[interlocutor.id] || 0;
    dynamicState += `Impression of Interlocutor (${interlocutor.name}): ${impression}\n`;
  }
  return `${basePrompt}\n[LIVE PSYCHOSOCIAL & CLIQUE STATE]\n${dynamicState}`;
}

// 2) T13PsychosocialStateMachine Stimulus Processing with Contagion & Momentum
applyStimulus(characterId, stimulus) {
  const state = this.getCharacterState(characterId);
  if (!state) return;
  let intensity = stimulus.intensity || 1;
  if (state.isNodeLockedByDefence) intensity *= 0.5;
  if (state.momentum > 0 && stimulus.direction !== state.currentDirection) {
    if (intensity < state.momentum) {
      state.momentum -= intensity;
      return;
    } else {
      intensity -= state.momentum;
      state.momentum = 0;
    }
  }
  const targetNode = this.resolveTargetNode(state.currentNode, stimulus.type, intensity);
  if (targetNode !== state.currentNode) {
    state.currentNode = targetNode;
    state.momentum += 1;
    this.updateBehavioralIntent(state);
  }
  const coOccupants = this.getOccupantsInSpace(state.currentSpaceId);
  for (const occupantId of coOccupants) {
    if (occupantId !== characterId) {
      this.applyContagion(occupantId, stimulus.type, intensity * 0.3);
    }
  }
}
```

- 