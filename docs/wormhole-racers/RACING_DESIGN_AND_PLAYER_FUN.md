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
- **Airborne Flight vs. Rolling Control Schemas**: While **rolling**, `W`/`S` drive forward/brake, `A`/`D` steer, and mouse movement orbits the chase camera (or steers when pointer-locked). While **airborne** (after jumping or launching off a bend), `W`/`S` and vertical mouse movement pitch the nose (`airPitch`), `A`/`D` and horizontal mouse movement yaw (`airYaw`), and the chase camera smoothly centers directly astern of the ship.
- **Belly-Alignment & `Space` Flex Cushioning Landing**: Airborne ships auto-align their belly toward the nearest wall normal; holding `Space` on touchdown compresses the flex suspension to absorb impact energy and convert it into a smooth **Jump-Cancel Boost** instead of bouncing wildly.
- **Pressure-Driven Shield Visibility**: The ship's energy shield remains subtle/transparent during clean cruising and flares (`triggerShieldFlare`) proportionally to wall pressure, high-speed impacts, and Distortion load.
- **In-Engine Harpoon / Tractor-Beam Spin-Up**: Races can open directly inside the wormhole throat with an in-engine harpoon/tractor-beam spin-up and brief shared-coordinates/tunings comms, avoiding jarring scene jumps.

### Retuning, Thermal Distortion & Rhythm Boosts
- **Circle of Fifths (`Shift` / `Ctrl`) & Semitones (`Q` / `E`)**: Left-hand retuning steps by fifths/fourths or semitones; optional **Engineer Auto-Tune** locks harmony over time.
- **Shield Distortion (`Z` / `\`) & Heat Sinks**: Holding Distortion boosts speed on unstable/low-solidity walls and drives a sustained electric lead guitar, but builds **Heat**. Overheating disables Distortion and damages parts until cooled by the ship's **Heat Sink**.
- **Generator Relay Rhythm Boosts**: Tapping thrust, slide, or distortion on the ship's relay beat (`±110 ms`) grants a speed pulse and flashes the **Beat Ring** around the speedometer.

### Environment, AI & Diegetic HUD
- **Ordeal-Triggered Hazards & Cosmic Landmarks**: `BackSide` tunnel rendering hides distant knots from outside while revealing external landmarks (**Ringed Planet**, **Binary Star**, **Black Hole**) driven by the actual galactic geography and real appearance of the systems the wormhole passes through (informed by T13, not inverted by it). Timed **Pinch Throats** and **Tunnel Obstacles** spawn strictly from Ordeal/dramatic course sections, with T13 Ordeal cards assigned from a dealt hand to match the underlying galactic geography rather than drawn blindly from the top of the deck.
- **T13 Personality Rival AI**: Rivals (`Reckless`, `Tactician`, `Aggressor`, `Safe`) run the exact same `3d-inertial` physics, hunt apexes, avoid asteroids, manage heat, and pace within an **80–120%** player-calibrated skill band.
- **Plotted (Ordeal-Curated) ↔ Free-Form Race Spectrum (`raceCuration: 0..1`)**:
  - `0.0` (Free-Form): Open grid, unscripted pack racing.
  - `1.0` (Ordeal-Plotted): Staggers named rivals ahead of the player for immediate wheel-to-wheel hunting, triggers brief diegetic rival comms taunts when closing in or overtaking, and celebrates each rival overtaken (`Rivals Overtaken: X / Y`) so even beating 1 rival feels rewarding.
- **Cockpit Instrument Cluster & Straight-Line Scanner**: Analog dials (Speed + Beat Ring, Heat), Harmony/Distortion VU meter, `WALL` & bipolar `±G` LED bars, annunciator lamps (`ROLL`/`SLIDE`/`AIR`/`OVR` + Surface/Wake badge), two-sinewave wall-contact audio, and a **straight-line unwrapped tunnel scanner**.


## 5. Crew Gematria ↔ Key/Mode Resonance & Colour-Wheel Frequency Blending

- **Crew Gematria ↔ Key/Mode Resonance**: Tracked via `evaluateCrewModeResonance(crewNameOrGeometry, { key, mode, rootSemitone })` in `T13GeometryRuntime.js`. Crew members gain performance bonuses when their gematria key forms consonant Zeroth Impressions intervals (Unison, Octave, Perfect Fifth, Perfect Fourth, Major/Minor Third) with the ship/sector's active **Key** and **Mode**, and suffer penalties on dissonant intervals (Semitone, Tritone, Wolf/Nemesis) or out-of-**Mode** clashes.
- **Colour-Wheel Shield Contact & Weapon-Gematria Frequency Blending**: Shield contact and weapon-gematria frequencies blend on the 12-tone colour wheel. Consonant frequency blends reinforce shield harmonics and reduce bleed-through, whereas dissonant blends (e.g., Tritone or Semitone clashes) create destructive interference that spikes shield drain and stress.

---

## 6. Rival AI Architecture, Track Modes & Tactical Racing

### AI Competency Tiers
Rivals scale across five player-selectable **Competency Tiers** (`Rookie`, `Amateur`, `Pro`, `Elite`, `Apex`) using the exact same ship physics as the player—no cheating rubber-banding or off-physics speedups:
- **Reaction Cadence & Precision**: Lower tiers (`Rookie`, `Amateur`) react more slowly to sudden obstacles and cornering transitions, while `Pro`, `Elite`, and `Apex` rivals read upcoming bends early and hold tighter steering/throttle lines.
- **Heat & Resource Discipline**: Higher-tier rivals manage **Shield Distortion** heat sinks cleanly, avoid overheating, and time **Jump-Cancel Boosts** on landings.

### Ray-Cast Neural Policy (`tactical` / `neural` / `hybrid`)
- **Multi-Ray Spatial Perception**: Rivals cast forward-looking spatial rays to sense tunnel walls, pinch throats, asteroids, and nearby ships in real time.
- **Selectable Brain Modes**: Rivals can run pure **Tactical** state-machine logic, a lightweight **Neural** policy driven by ray-cast inputs, or a **Hybrid** blend that pairs neural obstacle/line intuition with tactical racecraft.

### Racing Lines, Distortion, Holding & Vying Tactics
- **Dynamic Racing Lines**: Rivals choose between `Apex Groove` (fastest cornering), `High Bank` (carrying momentum around wide sweeps), `Slipstream` (drafting in a lead ship's wake), `Defensive Hold`, and `Recovery`.
- **Distortion Bursts**: Rivals engage **Shield Distortion** on straightaways and unstable wall sections to surge past opponents, backing off before thermal limits are reached.
- **Holding & Vying**: When defending a position, rivals **Hold** the inside line to force challengers wide; when attacking, they **Vy** side-by-side—applying lateral pressure and setting up late-braking or slipstream overtakes.

### Hyperspace Ceiling/Floor & Tracking Connecting Vortices
- **Dual-Surface Hyperspace**: Hyperspace stages feature both a **Floor** and an inverted **Ceiling** racing surface, each with its own gravity orientation.
- **Tracking Connecting Vortices**: Swirling **Connecting Vortices** link the Floor and Ceiling planes. Both players and AI rivals can track and dive into these vortices to transition between surfaces, take alternate racing lines, or break away from a pack.

### Planetary Rally / Motocross & Free-Flight AI
- **Planetary Rally / Motocross**: Ground-circuit AI adapts to rolling terrain, crests, dirt/ice traction shifts, and big-air jumps—modulating throttle and powersliding through loose corners.
- **Free-Flight AI**: During airborne jumps and open-space segments, AI pilots switch seamlessly to 3D attitude control (`airPitch` and `airYaw`), threading gaps and aligning their ship's belly with the upcoming surface for clean, cushioned landings.
