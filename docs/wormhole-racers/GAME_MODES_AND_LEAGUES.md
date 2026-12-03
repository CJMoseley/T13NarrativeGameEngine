# Wormhole Racers — Game Modes, Leagues & Story Modules

## Entry Flow & Core Modes

1. **Title Page, Pilot Callsign & Galaxy Sector Seed**: Launch straight into the **Wormhole Racers** Title Screen with an immediate **Skip Intro** control. Enter your **Pilot Name / Callsign** to awaken personal cockpit instincts, Flow Surges, and rival paddock rapport, and choose between the **Shared Canonical Galaxy** (where every player explores the same stars and leagues) or a **Custom / Randomized Galaxy Seed** to forge an all-new sector layout.
2. **Story Mode — Starts with *"The Rookie"***: A 5-chapter interactive Pilot + Engineer campaign tutorial:
   - **Chapter 1 (Dockyard Build)**: Assemble propulsion, shields, thruster array, and custom conduit wiring ratios (`3:2`, `5:4`, etc.).
   - **Chapter 2 (Planetary Surface Trial)**: Ground-hugging shield rolling, **Hold `<SPACE>` to Slide / Release to Jump Up**, and audio-driven harmonic locking.
   - **Chapter 3 (Simulator Bay Qualification)**: Practice coarse route shapes in low-poly wireframe before live traffic.
   - **Chapter 4 (Planet Orbital League Heat)**: Earn your entry circuit license against live orbital NPCs.
   - **Chapter 5 (Open Galaxy Clearance)**: Receive circuit authorization to pick regional championships and unlock Story Modules.
3. **Quick Play (Single Player vs NPCs)**: Instant grid setup with configurable AI opponent count, course topology (`loop` or `point_to_point`), difficulty tier, and camera perspective.
4. **League Simulator Training**: Simplified, coarse wireframe training tracks using clean harmonic cues. Shows overall track curves and chord changes while **intentionally omitting secret race-day hazards** (dynamic tunnel fractures, minefields, rival sabotage, and weather drift) so real races still test adaptability.

---

## Four-Level Galactic League Structure

Progression moves from local planetary tracks up through **equal Level 3 regional prestige tiers** into the apex Formula circuit:

| Level | Tier | Scope & Rules |
|---|---|---|
| **Level 1** | **Orbital Leagues** | Present around every settled planet or moon. Entry-level shield-rolling heats, minimal weaponry, strict safety governors. |
| **Level 2** | **System Leagues** | Inter-planetary routes within a single star system. Core-sector System Leagues are prestigious spectator events with high purses. |
| **Level 3** *(Equal Peers)* | **Core League** | Prestigious established circuits in dense Core worlds. Small, ultra-high-output single-pilot unarmed craft; pilots are galactic celebrities. |
| **Level 3** *(Equal Peers)* | **Arm & Spur Leagues** | Named after major galactic arms/spurs (each governed by local faction charters). Mixed Grand Prix stages and ad-hoc endurance corridors from Core toward the Rim or back. |
| **Level 3** *(Equal Peers)* | **Rim Leagues** | Split by Galactic Quadrant. Loose rally-style route plotting along hazardous frontier corridors; live weapons often permitted, and ships sometimes cooperate temporarily to excite unstable wormholes. |
| **Level 4** *(Apex)* | **Galactic League (F1)** | Sponsored Galaxy-wide Formula Championship for top alumni of Core, Arm/Spur, and Rim circuits. Standard ordnance is banned under Dockside **Scrutineering**, though **shield spikes/blades** and **mutual shield frequency interference** are legal tactical tools. |

> **Dockside Scrutineering**: Before Galactic F1 or sanctioned heats, automated inspectors scan for banned ordnance (`Autocannons`, `Missiles`, `Kinetic Shells`). Illegal bays fail entry—unless concealed by illicit smuggling hardware such as a **Transponder Spoofer**.

---

## Peer-to-Peer Multiplayer (`coop_crew`, `vs_racers`, `multi_crew_fleet`)
Host-authoritative P2P sessions let friends join seamlessly by **Room Code**:
- **Co-Op Crew (`coop_crew`)**: Players share one vessel across 5 live stations (**Pilot**, **Engineer**, **Navigator**, **Weapons Officer**, **Quartermaster/Comms**). Disconnected seats fall back to onboard autopilot assist and restore cleanly on reconnect.
- **Versus Racers (`vs_racers`)**: Separate player ships competing head-to-head alongside NPC rivals.
- **Mixed Multi-Crew Fleet (`multi_crew_fleet`)**: Multiple crewed ships racing in the same corridor simultaneously.
- **Voice Comms**: Isolated **Ship Intercom** vs **Open Race** channels with optional **Accessibility Dry Bypass** in Settings.

---

## Installable Story Modules (Chronicle Packs) & Configurable Settings

Each Story Module is an installable standalone chronicle pack (`t13-wormhole-story-module-v1` JSON import/export) that activates automatically based on league tier, sector zone, or galactic events—injecting new **Mentors**, **Rivals** (`Recurring Rival`, `Frenemy`, `Evil Rival`, `Good Rival`, `Broken Team`), **Weapons/Gadgets**, and **Plotlines**:

| Module | Focus & Triggers | Key Additions |
|---|---|---|
| **The Rookie** | Starting Pilot + Engineer tutorial | Tutorial mentors, Shield Spikes, Lookahead Array |
| **Leagues** | Career rivalry circuits (System+) | Full 5-archetype Rival roster, Shield Spurs, Pounding Shield |
| **Sports** | Underdog comebacks & photo finishes | Veteran trainer Coach Merritt, Shield Blades, Overdrive Rig |
| **Criminal** | Rim smuggling, freighter boarding, bounty hunters | Transponder Spoofer, Tractor Beam, Vortex Disruptor Hack |
| **War Pigs** | Active galactic warzones & armed convoys | Rail Guns & Explosive/EMP/Nuclear/Fusion/Antimatter Missiles |
| **Party Pack** | Crew loans, favors, stranded passengers | Phase-Slip Dampener, Inertial Anchor Lock |
| **Big Leagues** | Corporate PR, sponsor quotas & Galactic F1 | Pulse Weapons, Repulsive Tuner, Thermal Surge Capacitor |
| **The Rabbithole** | Off-chart anomalies & bizarre deep mysteries | Dark Matter Projector, Chroniton Cannon, Slip Anchor |
| **Better the Devil** *(Mature Opt-In)* | Abusive patrons, coercive debt, liberation arcs | Shearing Beam, Conduit-Fouling Spores, Gravity Missile |
| **Grease & Harmonics** | Salvage prototypes & custom conduit wiring trials | Shield Destabiliser, Plasma Missile |
| **Ghost Tracks** | Collapsed outer-arm cartography & allied openings | Repulsor Beam, Phase-Slip Dampener |
| **Pit Politics** | Dockworker unions, strikes & charter votes | Autocannon Bullets, Kinetic Shells |
| **The Legends** | Endgame stable ownership & mentoring rookies | Advanced championship signatures & coaching arcs |

### Per-Module Settings
Every installed Story Module exposes customizable toggles inside **Settings → Story Module Settings**:
- **Corridor Creatures & Interceptors** (enable/disable narrative-triggered bio-hazards and pursuing gunships)
- **Crew & Rival Demeanor Depth** (`Simple` / `Balanced` / `Deep` behavioral simulation)
- **Role & Mentor Behavioral Shifts** (enable dynamic demeanor transitions when assuming cockpit roles or talking with mentors)
- **Bonded Ship Signature Mastery** (enable long-term performance quirks/bonuses accumulated on heavily flown hulls)
- **Hull Loss & Emergency Protocol** (`Chrono Recall / Escape Pod`, `Station Neural / Med-Pod Backup`, or `Strict Ironman Loss`)
- **High-Speed Split-Second Events** (rapid mid-race reaction bids and sudden overtaking interruptions)
