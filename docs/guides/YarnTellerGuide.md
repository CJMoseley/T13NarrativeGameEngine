# T13 Yarn-Teller's Guide

As a **Yarn-Teller**, you focus on the cards, the flow of narrative, and the interpretation of results.

## The Yarn System
- **Yarn Cards**: Every card has a Pip value (1-13) and a narrative meaning.
- **Card Spreads**: Plots are structured using spreads. A "Story" spread typically contains Frame (Beginning), Loom (Middle), and Zenith (Climax) acts.
- **Interpretation**: Your role is to interpret the card meanings in context. The Engine's AIService can assist by generating evocative summaries of spreads.

## Interaction
- You play cards from the Plot's hand to create "Hooks", "Warps" (conflict), and "Wefts" (recovery).
- Work with the Referee to ensure mechanical results (dice) are reflected in the Yarn cards being played.

## Advanced Engine Features
- **Canonical Narrative Trick Types (`t13ne-narrative-tricks.js`)**: Sets and multi-card Plays unlock canonical Effects (`Promise`, `Karmic Shift`, `Plight`, `Discord`, `Geas`, `Schism`) plus `+2 Pip` Trump suit shifts.
- **Plot-Driven Monster Embodiments (`T13MonsterSystem.js`)**: Summon Monsters as Embodiments of Loom Warp Spreads (*Fray* + *Snag* such as *"A New Star Rises"*), Yarn spends, or Monstrous Location Edges, then resolve **Weft Recoil** directly through characters' Psychosocial State Machines.
- **Alternate Ordeals (`t13ne-snapfire.js` / `t13ne-yarntangling.js`)**: Run POIS-governed Snap-fire Phases (with Snap-Failure escalation) or 31-Pip Paradoxical Yarn-Tangling retcon disputes.
- **Story Module Packaging (`YarnTellerRegistry.js`)**: Bundle Yarn-Teller Voices, Mentors, Rivals, Plots, and per-module `T13RuleSettings` overrides as exportable JSON packs.
