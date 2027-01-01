# T13 narrative game platform: planning index

Status: active architecture & milestone index (updated through Stage 11, 2026-12-02).

The goal is a JavaScript-first platform for creating and running narrative-driven games: T13 is the underlying rules and narrative model; Wormhole Racers is a real-time game made with it (`games/wormhole-racers/`); the companion (`ttrpg-companion/`) is a view over `src/t13ne/` for tabletop play. Legacy historical drafts and superseded planning notes live in [docs/archive/](../archive/README.md).

- [Master Documentation Hub](../README.md): entry index for Wormhole Racers, T13 Engine, Rules & Archive.
- [Active staged TODO (Engine, VTT & Wormhole Racers)](./TODO.md): Stages 1–11 implementation record & remaining verification gates.
- [Current-state assessment](./current-state.md): verified systems, limitations, and boundaries.
- [Roadmap and backlog](./roadmap.md): milestone gates (M0–M5) and remaining platform work.
- [Platform architecture specification](./platform-specification.md): boundaries and contracts.
- [T13 NGE Author 2.0 Master Specification](./T13_NGE_AUTHOR_2_0_SPECIFICATION.md): active Rust-first core, 2D/GUI engine, unified physics & audio, 81-opcode VM, animation, scene scripting, modern cloth/particle/continuum sim, and Author Mode 2.0 / Grace Co-Builder Studio spec (Waves 16–32).
- [Universal T13 $\text{Cl}_{1,3}$ Physics Engine Specification](./SPEC_T13_CL13_PHYSICS_ENGINE.md): sovereign pure-Rust Lorentzian $\text{Cl}_{1,3}$ predictive field engine, user-corrected 24-Facet physics bridge, and rigid-body core (Waves 17.11–17.13).
- [Scene Scripting, Unified Animation, Simulation & Grace Co-Builder Specification](./SPEC_ENGINE_SCRIPTING_ANIMATION_SIM_AND_GRACE_BUILDERS.md): `.scenescript.json` / `.t13s` Timeline Director, pure-Rust `crates/t13-animation` & semi-rigid ragdoll recovery, XPBD cloth/strands + GPU indirect particles + sparse pyro + PBF/MLS-MPM + Voronoi fracture, unified `.t13model.json` Grace Co-Builder Studio, `GraceVoice` integration, and opt-in `ExternalProviderRegistry` (Waves 28–32).
- [Grace v0.a.3 Synchronized Developmental Curriculum Specification](./SPEC_GRACE_V0A3.md): tier-aligned multimodal curriculum (Language, Math, Programming, Vision, Audio, Spatial), grounding groups (`group_id`), dual-pass bottom-up ingestion, Clifford growth gates, self-organizing Lobes, and pure-Rust `curriculum_v0a3` generators.
- [Grace 0.b.1 Provenanced Multi-Model Portolan Hyperstack Specification](./SPEC_GRACE_V0B1.md): active v5 atlas/bundle provenance, checkpoint-derived boundary/polarity/warp/velocity extraction, model-stack selection and correction bridges, cross-model Semantic binding edges, GELE references, EPUB ingestion, and explicit missing-signal audit.
- [Grace v0.a Internal Efficiency Ecology Specification](./SPEC_GRACE_V0A.md): widened shared bus (`d_bus = 768`), `4`-layer reversible seam anchoring, bidirectional `(Depth × Width × Precision × Device)` competing shapes, 3-axis Pareto replacement (`Memory`, `Cores`, `Cycles`), and saturate-to-train / thin-to-work pressure regimes.
- [Grace v0.9 Architecture Specification](./SPEC_GRACE_V09.md): clean-slate Tri-Stream MOSS, reversible `Cl(4,0)` rotor coupling, Bicameral Sleep, deterministic anchoring, native `Spatial3D`/`Visual`/`Audio` (`GraceVoice` + offline MP3/video) lobes, and Three-Tier Sovereignty Policy.
- [Local AI & Cognitive Architecture Specification](./LOCAL_AI_COGNITIVE_SPECIFICATION.md): T13NGE's distinct sovereign pure-Rust AI (`T13-Grace` v2 — 8-crate Vector Duality, Stacked 4D Portolans + 48-byte 6-ring pyramids, 7-CF store, `CanonicalPortolanProjector`, `CliffordJepaPredictor`, 3-domain Rules+Codebase curriculum, and GitHub-safe paged `T13GCKP2` models; Waves 23–27).
- [T13-Grace AI & Game-Building Co-Pilot Guide](../guides/GraceAIGuide.md): operational guide covering how Grace works, how she was trained across all Gemma 4 teachers, and how to use her for diegetic text, JEPA card/option scoring, and codebase/game-building assistance.
- [Author 2.0 Implementation TODO (Waves 16–22)](../notes/AUTHOR_2_0_IMPLEMENTATION_TODO.md): active implementation checklist and local verification gates.
- [Product and implementation specifications](./product-specifications.md): vertical slices for rules, VTT, racing and authoring.
- [Archived Notes & V1 Specs (`specs-v1/`, Legacy Avatar TODO & Jules Pass)](../archive/README.md): completed V1 Waves 1–15 specs and historical task documents.
