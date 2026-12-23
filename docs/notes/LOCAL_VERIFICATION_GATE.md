# Local Verification Gate — Hold Before Merging to `main` / `.io`

**Status:** **HOLD — Local Testing Only** (do not merge or push to `main` / live `.io` until manual visual & playtest sign-off is complete).  
**Branch:** `feat/rust-wasm-hybrid`  
**Rust WASM Artifacts:** 14 `.wasm` modules built offline via `npm --prefix T13NarrativeGameEngine run wasm:build`.  
**WGSL Shaders:** 16 exported kernels in `shaders/wgsl/manifest.json`.

## Local Launch Commands
```powershell
cd D:\GIthubreps\t13nge\T13NarrativeGameEngine
npm run wasm:build
npm run test:node
npx vite
```
- **Author Mode 2.0 Studio:** `http://localhost:5173/author-studio.html`
- **2D Top-Down Mini-Game Proof:** `http://localhost:5173/games/t13-2d-vigil-proto/index.html`
- **Wormhole Racers Sandbox (WIP):** `http://localhost:5173/games/wormhole-racers/sandbox.html`
- **Optional Native Client Bridge:** `cargo run --manifest-path crates/Cargo.toml --bin t13-client-native -- --serve-bridge 13130` (requires MSVC `link.exe` on Windows or CI build artifact).

## Wormhole Racers WIP Notes (Known Pre-Playtest Gaps)
- **Fixed in Wave 22:** Shifting to a zero-shared-note Mode on a `'standard'` raceway no longer instantly ejects the ship; it triggers `harmonicMismatchWarning`, harmonic drag, and shield heat. Instant ejection on Mode mismatch is now gated to `dangerClass === 'extreme'`, `instability >= 0.82`, or explicit `forceBreach: true`.
- **Not Yet Implemented / Playtested:**
  - Engineer repair mini-game (stubbed in `rules/wormhole_rules.js`).
  - Gunner targeting / shooting mini-game (stubbed in `rules/wormhole_rules.js`).
  - Full live piloting playtest pass across spline and 3D-inertial modes.

## Sign-Off Checklist Before Merging to `main` / `.io`
- [ ] Visually inspect `author-studio.html` (New Game Wizard, PIE, GUI Designer, VM Node Graph, Bridge probe).
- [ ] Playtest `games/t13-2d-vigil-proto/index.html` (WASD movement + `E` Thermal-IR lens mimic reveal).
- [ ] Playtest Wormhole Racers key-shift handling on standard vs. extreme wormholes.
- [ ] Confirm `npm run test:node` reports 0 failures.
- [ ] Explicit user approval to merge `feat/rust-wasm-hybrid` into `main`.
