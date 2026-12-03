# Wormhole Racers — Standalone App & Distribution Package

**Wormhole Racers** is packaged under `games/wormhole-racers/` as a self-contained web and PWA distribution sharing the underlying simulation runtime from `src/t13ne/` while presenting a clean, standalone racing experience.

---

## Features Included in the Standalone Build
- **Pilot Callsign & Galaxy Sector Seed**: Enter your Pilot Callsign on the Title Screen to awaken cockpit instincts and crew rapport, and choose between the **Shared Canonical Galaxy** (where every player explores the same stars) or a **Custom / Randomized Galaxy Seed** for fresh star sectors.
- **Title Page & Skippable Intro** with direct one-click entry to:
  - **Story Mode (*The Rookie*)**: Full 5-chapter Pilot + Engineer onboarding campaign.
  - **Quick Play**: Instant solo racing against customizable AI crews (`loop` or `point_to_point`), with live interaction across Pilot, Engineer, Navigator, Gunner, and Security stations.
  - **League Simulator Training**: Wireframe harmonic-training courses (coarse course geometry and chord progression only; hides live race-day hazards).
  - **13 Story Modules**: Installable JSON chronicle packs (`Import / Export`), automatic league/sector triggers, mature-content opt-in toggle, and per-module gameplay settings.
  - **Peer-to-Peer Multiplayer**: Host-authoritative **Room Code** hosting for `coop_crew` (5 ship stations), `vs_racers`, and `multi_crew_fleet` with isolated Ship Intercom / Race VOIP.
  - **Chrono-Reserve Save & Load**: Anti-rewind save slots consuming Chrono-Charges.
  - **Full Settings & Controls Menu**: Unified 1st/3rd-person camera defaults, FPS Performance Governor (`60`/`30`/`15` FPS limits), Audio/VOIP toggles, Per-Module settings, and complete Keyboard/Mouse/Gamepad remapping.

---

## Build, Run & Zip Packaging

From the `T13NarrativeGameEngine/` directory:

```powershell
# Build standalone web/PWA bundle into dist-games/wormhole-racers/
npm run build:wormhole-racers

# Build and pack a portable zip archive into dist-games/wormhole-racers.zip
npm run package:wormhole-racers
```

### Deploying the Portable Zip
Unzip `dist-games/wormhole-racers.zip` onto any static web host (GitHub Pages, Netlify, Cloudflare Pages, local HTTP server) or install it as a desktop/mobile PWA via the included `manifest.json`.

---

## Further Reading
- [Player Handbook](../../docs/wormhole-racers/README.md)
- [Controls & Rebinding Guide](../../docs/wormhole-racers/CONTROLS.md)
- [Game Modes, Leagues & Story Modules](../../docs/wormhole-racers/GAME_MODES_AND_LEAGUES.md)
- [Ships, Tech & Corridor Threats](../../docs/wormhole-racers/SHIPS_TECH_AND_HAZARDS.md)
- [Species & Crew Stations](../../docs/wormhole-racers/SPECIES_AND_CREW.md)
