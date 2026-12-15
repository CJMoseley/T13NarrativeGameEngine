# Atmospherics

T13 Atmospherics is the declarative bridge that maps canonical T13 Narrative Engine state—Facets, 12-level Tension/Pressure/Suspense, Weather, Ordeal phases, and active Hitches—to sensory and presentation cues such as audio stems, SFX/foley, 3D models, lighting/shader presets, and animations.

## 12-Level Tension Scale

Tension, Pressure, and Suspense are tracked across 12 named levels:

| Level | Name |
| --- | --- |
| 1 | Calm |
| 2 | Unease |
| 3 | Alert |
| 4 | Strain |
| 5 | Pressure |
| 6 | Friction |
| 7 | Escalation |
| 8 | Crisis |
| 9 | Suspense |
| 10 | Dread |
| 11 | Threshold |
| 12 | Climax |

## Atmospheric Packs and Cues

An **Atmospheric Pack** normalizes per-game cues across:
- **Audio:** `musicStem`, `ambientLoop`, and `sfxTriggers`.
- **Visuals:** `lightingPreset`, `fogDensity`, `shaderMood`, and `palette`.
- **Scene Elements:** `models`, `animations`, and `narrativeTags`.
- **Triggers:** `facetCues`, `tensionCues`, `weatherCues`, `hitchCues`, and `ordealPhaseCues`.
