# T13 narrative game platform: planning index

Status: active architecture & milestone index (updated through Stage 11, 2026-12-02).

The goal is a JavaScript-first platform for creating and running narrative-driven games: T13 is the underlying rules and narrative model; Wormhole Racers is a real-time game made with it (`games/wormhole-racers/`); the companion (`ttrpg-companion/`) is a view over `src/t13ne/` for tabletop play. Legacy historical drafts and superseded planning notes live in [docs/archive/](../archive/README.md).

- [Master Documentation Hub](../README.md): entry index for Wormhole Racers, T13 Engine, Rules & Archive.
- [Active staged TODO (Engine, VTT & Wormhole Racers)](./TODO.md): Stages 1–11 implementation record & remaining verification gates.
- [Current-state assessment](./current-state.md): verified systems, limitations, and boundaries.
- [Roadmap and backlog](./roadmap.md): milestone gates (M0–M5) and remaining platform work.
- [Platform architecture specification](./platform-specification.md): boundaries and contracts.
- [T13 NGE Author 2.0 Master Specification](./T13_NGE_AUTHOR_2_0_SPECIFICATION.md): active Rust-first core, 2D/GUI engine, unified physics & audio, 81-opcode VM, and Author Mode 2.0 Studio spec (Waves 16–22).
- [Local AI & Cognitive Architecture Specification](./LOCAL_AI_COGNITIVE_SPECIFICATION.md): T13NGE's distinct sovereign Rust AI (`T13-Grace` / "Grace", built on `Project-Grace`'s spine + Gemma 4 offline distillation + `Phantasm` + `Krait` + `DNGE` + `Trivial-Scout`; Waves 23–27).
- [Author 2.0 Implementation TODO (Waves 16–22)](../notes/AUTHOR_2_0_IMPLEMENTATION_TODO.md): active implementation checklist and local verification gates.
- [Product and implementation specifications](./product-specifications.md): vertical slices for rules, VTT, racing and authoring.
- [Archived Notes & V1 Specs (`specs-v1/`, Legacy Avatar TODO & Jules Pass)](../archive/README.md): completed V1 Waves 1–15 specs and historical task documents.
