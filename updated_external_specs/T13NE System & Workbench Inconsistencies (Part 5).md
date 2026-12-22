# **T13NE System & Workbench Inconsistencies (Companion Note — Part 5\)**

This document records design, semantic, and code-vs-rules inconsistencies surfaced across the T13 Narrative Engine (T13NE) specification and workbench discussions so they can be audited without losing track of them.

## ***1\. Facet Semantics & Graph Mutability***

- **Kinematics vs. generic stat axes:** **Burden** is the load/impediment of carrying something (not gravitational or inertial mass), **Inertia** is unaccelerated motion/momentum (not static friction or stasis), and **Zeal** is acceleration/impetus (not generic work throughput).  
- **Static 12-pair assumption vs. mutable Tapestry graph:** Anti-Facet pairings and Yin/Yang polarities are mutable per Tapestry rather than hardcoded into 12 fixed opposite pairs; the 24 Facets should be treated as a configurable graph while preserving canonical names and single-letter notation.

## ***2\. Test Engine vs. Rulebook Parity***

- **Ordeal test wrapper vs. Ordeal draw loop:** `T13NE_Tests.ordealTest` primarily acts as a Stakes-multiplier router into `cardTest`/`diceTest`, whereas table Ordeals rely on Proficiency-gated draws (0/1/2+ proficiencies), Score-to-Draw reduction, pool-limit overflow, shared Wild Pool pairing, and Annex/Descendant draw mechanics (averaged vs. rolled-and-reduced).  
- **Card test vs. dice/resource hooks:** `cardTest` does not incorporate d6 Proficiency dice, Strain dice, or Extra Chi/Sway dice in the same way `diceTest` does.

## ***3\. Wounds, Healing & Death-Spiral Assumptions***

- **Banal healing / Chi-sink bias:** Treating recovery as a flat Chi-removal sink overlooks healing and repair modes (*First-Aid*, *Chirurgery*, *Medicine*, *Surgery*, *Repair*, *Psychotherapy*, *Healing*, *Jury-rigging*, *Narrative Healing*, *Natural Regeneration*, *Physical Therapy*) that use card suits, Trumps, Stakes, and state transitions (`Fresh`, `Untreated`, `Treated`, `Stabilized`, `Re-opened`, `Festering`).  
- **Mortal/Carnage \= death assumption:** High-tier wounds can mutate characters via non-lethal Hitches, scars, or Alternate/Facet shifts rather than acting solely as terminal failure states.

## ***4\. Plots, Hooks, Gains & Tension***

- **Hooks vs. Gains:** Hooks latch/target characters into Plots or Conflicts; Gains (Sway, Chi, Descendants, membership, advancement) provide the actual payouts.  
- **Multi-side hooking:** A single character can be hooked on both sides of a Conflict, turning split loyalties into contested leverage rather than a single-track quest.  
- **Tension vs. Suspense naming & coupling:** `t13ne-tension.js` mixes legacy `Tension` documentation with `T13NE_Suspense` (0–11 clamping) alongside Scene/Act/Plot pull rules (2+ level delta tugs) and Five Changes dynamics (`Tension` and `Pressure`).

## ***5\. Conflict Embodiments, Sides & Conflation Risks***

- **Three distinct axes easily conflated in code:**  
  - **Embodiment Modes (**`conflictEmbodiments.json`**):** `Hidden` (embedded inside a character already embodying another side, creating internal Tension/Pressure), `Pulled` (influenced predominantly by Tensions), `Pushed` (influenced predominantly by Pressures), and `External` (attached outside characters—Tones, Hurdles, Monsters, Turns, Locations, Descendants, Quests, Ordeals, Tests, Pact-Descendants, Obstacles—or used as an External Stand-in in low-Suspense scenes).  
  - **Conflict Sides / Positional Roles (**`conflictSides.json`**):** `Dominant`, `Pressed`, `Above`, `Internal`, `Below`, `External`, `Shadows`, and `DeeperShadows`.  
  - **Embodiment Anchors / Forms (**`EmbodimentTypes.json`**):** The 21 Facet-anchoring forms (`Incarna`, `Persona`, `Core`, `Hitch`, `Monster`, `Proficiency`, `Annex`, `Descendant`, `Location`, `Pact-Descendant`, `Lore`, `Tone`, `Ordeal/Test/Hurdle`, `Obstacle`, `Quest/Hurdle`, `Emotions`, `Turn`, `Failure`, `Success`, `Fumble`, `Critical`).  
- **Overloaded / conflated terms to audit in code & schemas:**  
  - `External` appearing as both an Embodiment Mode (`conflictEmbodiments.json`) and a Conflict Side (`conflictSides.json`).  
  - `Internal` appearing as a Conflict Side (`conflictSides.json`) while internal-to-character attachment is modeled via the `Hidden` Embodiment Mode (`conflictEmbodiments.json`).  
  - `Rational` appearing as a narrative/conflict classification (e.g., Rational Conflicts, Rational characters/monsters) rather than a member of the `conflictEmbodiments.json` enum.  
  - **Tension vs. Pressure routing asymmetry:** `Pulled` defaults to Tension; `Pushed` defaults to Pressure; `Hidden` creates internal Tension/Pressure between sides.

## ***6\. T13 Narrative Logic & State-Machine Mismatches***

- **Plot Rank vs. Hooked-Target & Payout Rules:** Plots can only directly target or spend Yarn on Hooked characters and Extras (or established party Pacts), and only Hooked characters receive direct Gains (unhooked characters at best share a Gain). The multi-rank Yarn rollup across Scene, Act, Story, Arc, Volume, Epic, and Cycle needs explicit auditing where sub-plots split the party or branch asynchronously.  
- **Dual-Sided Hooking, Identification & Payout Collisions:** Hooking a single character on both sides of a Conflict creates internal fault lines. Rules must audit identification and secrecy constraints (characters generally should not know their own Embodiment unless revealed by the Yarn-Teller), conflicting Gain triggers, and how opposing Hooks resolve without deadlock during Weft and Zenith beats.  
- **Quest I-Ching & Changing-Line Transitions:** Dynamic objective trajectories across changing hexagrams, Age shifts, and Conflict resolution must be tracked so quest conditions, Perils, and Gain triggers do not desync from active Plot states in state-machine tracking.  
- **Suspense/Tension Pull vs. Genre/Tone Vetoes:** Mechanical pull rules (such as 2+ level deltas tugging Act/Plot suspense) risk tonal whiplash—such as light romance or comedy threads drifting into lethal slaughterhouse stakes—requiring explicit Yarn-Teller/Referee break or veto semantics rather than unchecked numeric drift.  
- 