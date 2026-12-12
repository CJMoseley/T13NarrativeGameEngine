# Wormhole Racers — Controls & Settings Reference

All actions in **Wormhole Racers** are **fully remappable** for Keyboard, Mouse, and Gamepad directly from **Settings → Controls & Sensitivity**. Rebinding detects conflicts automatically (swapping or clearing conflicting keys), supports Primary, Secondary, and Gamepad slots, and persists immediately across sessions.

---

## Unified 1st-Person & 3rd-Person Model
Press **`V`** (default) at any time to switch between **1st-Person** (cockpit / eye-level) and **3rd-Person** (chase / over-shoulder) cameras.
- Your perspective choice is preserved seamlessly when stepping between **Ship Interior** stations and **Active Flight** inside a wormhole.
- Movement, steering, and camera look bindings map identically in both 1st-person and 3rd-person views.

---

## Core Wormhole Flight & Handling Mechanics

### 1. Magnetic Wall Rolling (`A` / `D` & `W` / `S`)
Inside a wormhole tunnel, outward centrifugal gravity pins your shield sphere against the circular wall.
- **`W`** applies forward roll torque through your ship's shields.
- **`S`** brakes or stabilizes forward velocity.
- **`A` / `D`** rolls your ship counter-clockwise or clockwise around the tunnel's circumference.

### 2. Hold to Slide, Release to Jump *Up* (`<SPACE>`)
- **Hold `<SPACE>`**: Flattens shield traction into a low-friction **Inertial Slide**, gripping the wall cleanly to carry angular momentum without rolling drag.
- **Release `<SPACE>`**: Fires an instantaneous **Jump Up** relative to your ship (because tunnel gravity pulls outward toward the wall, **up is toward the open center of the tunnel**, letting you clear ridges, mines, and corridor obstacles).
- **Pulse Boost (Jump Cancel)**: Re-pressing Slide right after landing within the ~300 ms landing window stacks a forward velocity pulse.

### 3. Audio-Cue Harmonic Resonance (`[` / `]` or `-` / `=`)
- **Harmonic resonance is cued strictly by sound**, not shield color or tunnel-wall color shifts.
- Listen for the live acoustic interval between your ship's drive oscillator and the corridor's ambient chord progression; step your harmonic tuning up (**`]`**) or down (**`[`**) to lock consonance for peak top speed and shield efficiency.

---

## Default Control Bindings

### Locomotion & Flight
| Action | Primary Key | Secondary | Gamepad | Behavior |
|---|---|---|---|---|
| **Drive Thrust / Move Forward** | `W` | `ArrowUp` | Left Stick Up | Forward thrust / roll torque / walk forward |
| **Brake / Move Backward** | `S` | `ArrowDown` | Left Stick Down | Stabilize & decelerate / walk backward |
| **Strafe / Roll Left** | `A` | `ArrowLeft` | Left Stick Left | Roll counter-clockwise / strafe left |
| **Strafe / Roll Right** | `D` | `ArrowRight` | Left Stick Right | Roll clockwise / strafe right |
| **Shield Slide / Jump Up** | `Space` | — | Button 0 (A/Cross) | **Hold** to slide; **release** to jump up away from tunnel wall |
| **Pitch Up / Ascend** | `R` | — | Right Stick Up | Air pitch up / vertical look |
| **Pitch Down / Descend** | `F` | — | Right Stick Down | Air pitch down / vertical look |
| **Circle of Fifths Up (+5th)** | `ShiftLeft` | `ShiftRight` | D-Pad Right / RB | Step tuning up a fifth |
| **Circle of Fifths Down (-5th)** | `ControlLeft` | `ControlRight` | D-Pad Left / LB | Step tuning down a fifth |
| **Semitone Up / Down** | `E` / `Q` | — | D-Pad Up / Down | Step tuning by semitone |
| **Shield Distortion** | `Z` | `\` (`Backslash`) | Button 1 (B) / L3 | Hold for high-gain distortion boost (builds Heat) |
| **Thrusters** | `Mouse Left` | `F` | Left Trigger (LT) | Fire reaction thrusters (grounded or airborne) |
| **Fire Primary Weapon** | `Mouse Right` | `X` | Right Trigger (RT) | Fire equipped directed-energy, kinetic, or ordnance weapon |
| **Re-Center Chase Camera** | `R` | — | — | Snap chase camera behind ship |

### Harmonics, Shields & Weapons
| Action | Primary Key | Secondary | Gamepad | Behavior |
|---|---|---|---|---|
| **Step Harmonic Up** | `]` (`BracketRight`) | `=` | Right Bumper (RB) | Raise shield/drive harmonic interval |
| **Step Harmonic Down** | `[` (`BracketLeft`) | `-` | Left Bumper (LB) | Lower shield/drive harmonic interval |
| **Cycle Shield Tuning** | `T` | — | Left Trigger (LT) | Cycle `Neutral` / `Attractive` / `Repulsive` / `Interference` shield tuning |
| **Shield Slam / Pulse** | `G` | — | — | Trigger Pounding Shield bounce slam or Pulse Ring burst |
| **Fire Primary Weapon** | `Mouse Left` | `X` | Right Trigger (RT) | Fire equipped directed-energy, kinetic, or ordnance weapon |
| **Vortex Disruptor Hack** | `H` | — | — | Inject programmed `pinch`, `ripple`, or `whip` tunnel disturbance |
| **Micro-Chrono Slip Anchor** | `Z` | — | — | Mark or recall brief temporal slip-phase position |
| **Cycle Crew Console** | `Tab` | — | Select / Back | Cycle active multi-crew station telemetry |

### Camera, Comms & System
| Action | Primary Key | Secondary | Gamepad | Behavior |
|---|---|---|---|---|
| **Toggle 1st / 3rd Person** | `V` | — | Button 3 (Y/Triangle) | Switch seamlessly between cockpit/first-person and chase camera |
| **Toggle Comms Window** | `C` | — | — | Open/close non-blocking transmission & station briefing window |
| **VOIP Push-to-Talk** | `P` | — | — | Transmit over encrypted Ship Intercom or Open Race channel |
| **Pause / Settings Menu** | `Escape` | — | Start / Options | Open Pause Menu, Settings & Controls, or Chrono Save/Load |
| **Diagnostic HUD Toggle** | `` ` `` (`Backquote`) | `F3` | — | Toggle FPS governor tier & telemetry diagnostic overlay |

---

## Remapping & Calibration in Settings
Open **Settings** (from the Title Page or **Pause Menu** during any race/station visit):
1. Adjust **Mouse Sensitivity**, **Gamepad Deadzone**, **Invert Look X / Y**, **Camera FOV**, and **Default Perspective**.
2. Click any **Primary**, **Secondary**, or **Gamepad** binding button and press the desired key, mouse button, or pad button (`Escape` cancels capture unless rebinding `Pause / Menu`).
3. Use per-action **Reset** or **Reset Controls** at any time to restore defaults.
