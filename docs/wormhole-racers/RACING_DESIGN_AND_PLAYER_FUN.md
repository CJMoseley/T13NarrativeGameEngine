# Wormhole Racers — Racing Design, Physics Sweet Spot & Player Fun

This document records the core racing-design principles, player psychology insights, and implemented/specced physics & HUD systems for **Wormhole Racers**.

---

## 1. What Racing Players Explicitly Want & Dislike

Synthesized from community feedback (including the GTPlanet *What makes a racing game appealing to you?* thread) and live playtesting:

### Explicitly Wanted
- **Balanced Driving Feel & Skill ("The Sweet Spot")**: Physics that reward genuine skill (braking into turns, hitting apexes, powersliding, managing grip) without feeling punishingly inaccessible on a standard controller.
- **Purpose & Structured Campaigns**: Finite, replayable championships and clear progression goals rather than endless hot-lapping or aimless wandering.
- **Unrestricted Sandbox & Custom Championships**: Offline access to ships, tracks, liveries, and custom grids without forced credit grinds.
- **Competent, Raceable AI**: Wheel-to-wheel opponents that race on the same physics, battle fairly, and stay engaging without cheating rubber-banding.
- **Scenic Exploration & Curated Vistas**: Memorable landmarks, music, and open-space vistas around bends.

### Explicitly Disliked
- **Live-Service FOMO & Artificial Grinds**: Daily logins, engagement-metric manipulation, and locking core fun behind hours of repetitive grinding.
- **Patronizing Tutorials & Cringey Banter**: Hand-holding popups and forced NPC chatter that interrupt flow.
- **Unreadable Text HUDs**: Walls of telemetry text during high-speed racing; humans read dials, gauges, meters, and sound—not paragraphs.
- **Cheating Rubber-Band AI & Random-Roll Hazards**: Rivals teleporting past on different physics, or blind random dice tables spawning obstacles.

---

## 2. The Unsaid Subtext (Psychological Drivers of Fun)

1. **Respect for Time & Autonomy**: Players want to own their leisure time—jumping straight into a custom race or progressing through a finite campaign on their own terms.
2. **The Illusion of Mastery (Flow State)**: The physics sweet spot sits between *too punishing* (pure sim) and *too trivial* (pure arcade). Players want to feel like they are taming a violent hyper-spatial machine at the edge of grip, supported by readable, fair physics.
3. **Curated Fantasy Over Strict Realism**: Players chase authentic motorsport/sci-fi drama without real-world monotony or tedious friction.
4. **Frictionless Immersion (Zero Cringe)**: Diegetic gauges, two-sinewave acoustic resonance cues, and clean visual feedback let the player stay locked in the race.

---

## 3. Design Audit — Features to Gate, Soften, or Reconsider

To protect the flow channel and avoid player frustration:
- **Never Grind-Lock Sandbox / Quick Play**: Keep Quick Play, Tuning Lab, and Custom Grids unrestricted offline; reserve progression unlocks for Story/League Career.
- **Soften Early-Game Friction**: Start players on **Planetary** and **Orbital** circuits before full **Wormholes**, provide optional **Engineer Auto-Tune** for players learning the ropes, and keep normal wall-contact forgiving while reserving ejection for high-speed airborne impacts or zero-harmony breaches.
- **Keep Comms Brief & Skippable**: Avoid forced mid-race banter; use concise, diegetic audio/visual cues.
- **No Random-Roll Obstacles**: All tunnel obstacles and pinch throats must be triggered by **T13 Race Ordeals** or **dramatic song-structure stages** (`Bridge`, `Solo`, `Fork`/`Cross`), never random dice tables.

---

## 4. Updated Racing Physics, Controls & Systems Spec

### 3D Inertial Rolling-Ball & Projectile Physics (`3d-inertial`)
- **True 3D Velocity & Free Heading**: Ships move by a 3D world-space `velocity` vector and a free `headingForward` projected onto the local wall tangent plane (no tunnel-axis rail lock when Auto-Pilot is OFF). Entering a curve off-axis naturally carries momentum into a **helical spiral** around the tube.
- **Inverse-Square Dark Energy Core Gravity**: Outward repulsion scales as $1/r^2$, pinning ships to the wall and making flying down the center impossible.
- **Surface Traction Zones (`sticky` / `grip` / `slippery`)**:
  - `grip`: High traction, peak rolling acceleration.
  - `sticky`: High rolling drag that bogs down rolling ships—must be **Slid** across (`Space`) or **Jumped** over.
  - `slippery`: Low lateral grip on sharp bends; going flat-out pushes wide off the apex unless **braking into the turn** or **powersliding**.
- **No-Accel Slide & Slipstream Wake Surfing**: Holding `Space` flattens traction (immune to `sticky` drag, no `W`/`S` rolling acceleration, reduced steering) and lets you **surf lead-ship wakes** and **running soliton waves**. Releasing `Space` fires an inward **Jump**; tapping again on landing triggers a **Jump-Cancel Boost**.
- **Powersliding**: Braking (`S`) while turning (`A`/`D`) engages `powersliding` to carve tight apexes.

### Retuning, Thermal Distortion & Rhythm Boosts
- **Circle of Fifths (`Shift` / `Ctrl`) & Semitones (`Q` / `E`)**: Left-hand retuning steps by fifths/fourths or semitones; optional **Engineer Auto-Tune** locks harmony over time.
- **Shield Distortion (`Z` / `\`) & Heat Sinks**: Holding Distortion boosts speed on unstable/low-solidity walls and drives a sustained electric lead guitar, but builds **Heat**. Overheating disables Distortion and damages parts until cooled by the ship's **Heat Sink**.
- **Generator Relay Rhythm Boosts**: Tapping thrust, slide, or distortion on the ship's relay beat (`±110 ms`) grants a speed pulse and flashes the **Beat Ring** around the speedometer.

### Environment, AI & Diegetic HUD
- **Ordeal-Triggered Hazards & Cosmic Landmarks**: `BackSide` tunnel rendering hides distant knots from outside while revealing external landmarks (**Ringed Planet**, **Binary Star**, **Black Hole**) driven by the actual galactic geography and real appearance of the systems the wormhole passes through (informed by T13, not inverted by it). Timed **Pinch Throats** and **Tunnel Obstacles** spawn strictly from Ordeal/dramatic course sections.
- **T13 Personality Rival AI**: Rivals (`Reckless`, `Tactician`, `Aggressor`, `Safe`) run the exact same `3d-inertial` physics, hunt apexes, avoid asteroids, manage heat, and pace within an **80–120%** player-calibrated skill band.
- **Plotted (Ordeal-Curated) ↔ Free-Form Race Spectrum (`raceCuration: 0..1`)**:
  - `0.0` (Free-Form): Open grid, unscripted pack racing.
  - `1.0` (Ordeal-Plotted): Staggers named rivals ahead of the player for immediate wheel-to-wheel hunting, triggers brief diegetic rival comms taunts when closing in or overtaking, and celebrates each rival overtaken (`Rivals Overtaken: X / Y`) so even beating 1 rival feels rewarding.
- **Cockpit Instrument Cluster & Straight-Line Scanner**: Analog dials (Speed + Beat Ring, Heat), Harmony/Distortion VU meter, `WALL` & bipolar `±G` LED bars, annunciator lamps (`ROLL`/`SLIDE`/`AIR`/`OVR` + Surface/Wake badge), two-sinewave wall-contact audio, and a **straight-line unwrapped tunnel scanner**.
