# T13 Author's Guide

The **Author** creates the building blocks of the T13 universe: Plots, Worlds, Characters, and Knots.

## Author Workbench
Use the **Author Mode** in the Companion or the **Workbench** in the Engine Editor.

### Creating Components
- **Proficiencies**: The basic units of skill and power. Defined by a Facet, a Genre, and an Era.
- **Annexes**: Combinations of proficiencies. They can be Skills, Talents, or Powers.
- **Plots**: Create complex narrative hierarchies (Cycle -> Epic -> ... -> Scene). Use the **Cascade** feature to procedurally generate sub-plots.

### Narrative Loom
- Define the **Conflict** (Dominant vs. Pressed sides).
- Hook characters into specific facets of the conflict.
- Use **`T13-Grace`** (via `AIService` and Author Studio 2.0) to flesh out descriptions, titles, and Plot beats harmonized with T13 Gematria.

## Author Studio 2.0 & `T13-Grace` Co-Pilot
- **Dockable Editor Panels**: Author Studio 2.0 integrates `WorkspaceWindowManager`, `NarrativeNodeGraphPanel` (`.ng` DAGs), `StateMachineGraphPanel`, `CodeJsonEditorPanel`, `T13GematriaInspectorPanel`, and `AiBudgetAndDiagnosticsPanel`.
- **Internal Text & Stalemate Breaking**: Pair `T13AgenticGematriaBridge` with `T13OracleBreaker` to generate canon-safe internal text and break stalled scenes (always respecting `scopes.json` `3=ref` redaction and zero `HP`/`XP` terminology).
- **JEPA Option & Card-Play Testing**: Use `CliffordJepaPredictor` to rank candidate Plot beats, card plays from hand, and Sway spends directly in latent/Portolan space without free-text decoding.
- **Game-Building Guidance**: Because `T13-Grace` is trained on T13's rules, architecture, and live codebase (`crates/`, `src/t13ne/`, `server/`, `mcp/`), authors can query schemas and adapter patterns offline while keeping each game specialized via swappable `BivectorDeltaPack`s. See [GraceAIGuide.md](./GraceAIGuide.md).
