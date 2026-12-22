# T13 narrative game platform: planning index

Status: active architecture & milestone index (updated through Stage 11, 2026-12-02).

The goal is a JavaScript-first platform for creating and running narrative-driven games: T13 is the underlying rules and narrative model; Wormhole Racers is a real-time game made with it (`games/wormhole-racers/`); the companion (`ttrpg-companion/`) is a view over `src/t13ne/` for tabletop play. Legacy historical drafts and superseded planning notes live in [docs/archive/](../archive/README.md).

- [Master Documentation Hub](../README.md): entry index for Wormhole Racers, T13 Engine, Rules & Archive.
- [Active staged TODO (Engine, VTT & Wormhole Racers)](./TODO.md): Stages 1–11 implementation record & remaining verification gates.
- [Current-state assessment](./current-state.md): verified systems, limitations, and boundaries.
- [Roadmap and backlog](./roadmap.md): milestone gates (M0–M5) and remaining platform work.
- [Platform architecture specification](./platform-specification.md): boundaries and contracts.
- [WebGPU, WebNN & Compiled Rust WASM Architecture Specification](./WEBGPU_RUST_WASM_SPECIFICATION.md): WebGPU compute/render pipeline, `OffscreenCanvas` threading, and Rust WASM SIMD crates (Waves 11–13).
- [Product and implementation specifications](./product-specifications.md): vertical slices for rules, VTT, racing and authoring.
- [Archived Notes (Legacy Avatar TODO & Jules Pass)](../archive/README.md): historical task documents archived during Stage 11.
