# T13 Referee's Guide

The **Referee** is the coordinator of the session, managing the technical state, the P2P connection, and the mechanical resolution of Ordeals.

## Hosting a Session
1. Enter a unique Room Name and click **Host Session**.
2. Share the Room Name with your players.
3. Manage VOIP and spatial audio settings in the connection panel.

## Managing Ordeals
- Use the VTT to visualize conflicts.
- Trigger **Tests** (Value, Card, or Dice) when characters face obstacles.
- Resolve Ordeals using **Action Spaces** and **Psychosocial Spaces**.

## The Chronicle
- Monitor the **Narrative Loom** and the **Chronicle** log. The Chronicle records every mechanical and diegetic event, providing a history of the session.

## Engine Modules & Optional Rule Toggles
- **Configurable Rulesets (`T13RuleSettings.js`)**: Toggle individual systems (`full`, `lite-dice`, `lite-card`, or `custom`), including `monsterFacetsAndPools`, `psychosocialStateMachines`, `psychosocialBridges`, `cliqueSocialMaps`, `styleReserves`, `trophyEdgeGlowProgression`, `deathAndImmortality`, `alternateOrdeals`, `narrativeTricksFull`, and `embeddedFacetConflicts`.
- **Monsters & Warp Embodiments (`T13MonsterSystem.js`)**: Supports all 24 Facet Monster archetypes across the 5 canonical Monster Tiers (`Banal`, `Intrepid`, `Bold`, `Monstrous`, `Twisted`), manifesting via Plot Warp Spreads, Yarn spends, or Monstrous Location Edges rather than random encounter tables.
- **Psychosocial State Machines (`T13PsychosocialStateMachine.js`)**: Run Class 1–4 Psychosocial Action Spaces (Triangular, Animal, 4-Quadrant Elemental Temperaments, Hexagonal, Private Geometry, Clique Social Maps) and link shared spaces with Role/Mentor Bridge Nodes.
- **Historical Context & Flavor Briefs (`Referee.summarizeHistoricalContext` / `narrateLocationFlavor`)**: Surface causal Galactic → System → Planetary plot traces cleanly for tabletop briefings.
