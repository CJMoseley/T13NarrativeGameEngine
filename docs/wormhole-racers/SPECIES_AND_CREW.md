# Wormhole Racers — Species, Crew Stations & Behavioral Bonds

## Species Across the Circuits
Wormhole Racers circuits span human colonies and diverse off-world species, including:
- **Humans**: Balanced generalist pilots and engineers favored across Core and Orbital circuits.
- **Therios, Draco & Grenk**: High-resilience biological species with distinctive instinctual and endurance profiles suited to high-G Rim endurance runs.
- **Vemlek, Vemleko, Drones & Convergent**: Precision cybernetic, hive-linked, and synthetic engineering lineages common in industrial shipyards and technical leagues.
- **Kathorri, Thfthf & First Relic**: Specialized exotic physiology crews—ranging from atmospheric resonance flyers to ancient deep-void navigators requiring custom cockpit scaling.

Each crewmember's live voice over **VOIP** receives species-appropriate acoustic shaping (subharmonic growl, metallic ring, deep resonator, vocoder, or shimmer)—with a one-click **VOIP Accessibility Dry Bypass** toggle in Settings for crystal-clear unmodulated speech.

---

## Five Shipboard Crew Stations (Solo + Autopilot or P2P Co-Op)
Large hulls and multi-crew endurance races organize ship operations across **5 distinct consoles** (`Tab` to cycle):
1. **Pilot**: Main flight control, shield rolling, slide/jump-up impulses, and collision avoidance.
2. **Engineer**: Conduit harmonic retuning, capacitor distribution, thermal management, and emergency field repairs.
3. **Navigator**: Breakbeat apex callouts, upcoming tunnel curvature lookahead, and hazard vectoring.
4. **Weapons Officer**: Directed-energy, ballistic, missile, Shield Tuning interference, and Vortex Manipulator Hacks.
5. **Quartermaster / Comms**: Station hails, dockside trade/bribes, crew morale, and open-channel diplomacy.

When solo or if a P2P teammate drops mid-race, the ship's **Co-Pilot Assist** automatically staffs unmanned consoles and hands live control seamlessly back whenever the player reconnects.

### Inter-Station Crew Chemistry & Autonomous Coordination
Every crewmate across **all 5 stations** (Pilot, Engineer, Navigator, Weapons Officer, and Security) brings their own temperament, flight instincts, and interpersonal rapport with the rest of the cockpit:
- **Pilot ↔ Engineer**: High rapport yields faster anticipatory drive retunes ahead of key changes and smooth power handoffs; friction makes stubborn engineers hold extra reactor power in shields or override risky throttle pushes.
- **Pilot ↔ Navigator**: Tight coordination sharpens hazard lookahead and squeeze-corridor alignment along tight tunnel bends.
- **Pilot / Engineer ↔ Weapons Officer**: Coordinated crews share capacitor power and fire disciplined interceptors or frequency-tuned shields; tense, trigger-happy gunners may fire uncoordinated bursts or contend with throttled weapon capacitors under heat load.
- **Core League Exception**: Apex Core League ships carry a strict **single-pilot cockpit** with zero inter-crew friction—victory rests solely on one pilot's reflexes and nerve.

---

## Shared Species Mindsets & Role / Mentor Bonds
NPC pilots, dockside contacts, rivals, and mentors react organically through unified behavioral state models (controlled in **Settings → Story Module Settings**):
- **Shared Species Baseline**: Characters of the same species share a common underlying temperament model (ranging from focused multi-state analytical loops for complex crews to 4-temperament instinct cycles or 3-node triad routines), while still tracking each individual character's own state independently.
- **Role Behavioral Shifts**: Stepping into a Cockpit, Engineering Bay, Ordnance Console, Smuggling Hold, or Corporate Briefing shifts a character across dedicated **Role States** (e.g., *Apex Line Focus*, *Damage Triage*, *Transponder Bluff*, *Quota Pressure*) and back to baseline off-duty.
- **Mentor & Patron Bonds**: Active mentors and antagonistic patrons maintain dedicated **Mentorship Stances** (constructive coaching, blunt dockside critique, or high-pressure syndicate leverage) that color comms transmissions, racing aggression, and negotiation offers depending on how you respond during station intervals and races.

---

## Veiled Entities Across Worlds
- **Hidden Presence on Any Planet**: Any of the canonical character entities listed in the **Galactic Registry**—including **Bulmäs** (`Child`, `Adult`, `Broccen`, `Vermis`, `Labyrinthine`), **Eelafin / Eelané**, **Fæ** (`Commoner`, `Noble`), **Goblins / Hobgoblins**, **Giants**, **Ettins**, **Ogres**, **Dæmons / Archfiends / Dæmon-Princes**, **Immortals / Eternals**, **Cambions**, **Wyrdchildes**, **Neechies**, and others—can be present on **any planet** or orbital station.
- **Guise & Concealment**: **Bulmäs** typically adopt a **theriocephalic or humanoid alien form**, and **rarely do any of these entities reveal their true nature**—appearing to pilots and crews as ordinary locals, dockside patrons, mechanics, or rival racers.


## Crew Gematria ↔ Key/Mode Resonance & Colour-Wheel Frequency Blending

- **Crew Gematria ↔ Key/Mode Resonance (`evaluateCrewModeResonance`)**: Each crew member's canonical gematria profile derives a tonal key (`GeoHarmonics.key`). When a crew member operates in a given musical **Key** and **Mode** (e.g., `Ionian/Major`, `Dorian`, `Phrygian`, `Lydian`, `Mixolydian`, `Aeolian`, `Locrian`), `T13GeometryRuntime.evaluateCrewModeResonance` evaluates the harmonic interval between the crew member's tonal key and the active Key root using Zeroth Impressions consonance/dissonance logic:
  - **Consonant Bonuses**: Unison (`+1`), Octave (`+5`), Perfect Fifth (`+5`), Perfect Fourth (`+4`), Major Third (`+3`), Major Sixth (`+3`), Minor Third (`+1`), plus `+1` when the crew tone belongs to the active **Mode**.
  - **Dissonant Penalties**: Tritone (`-5`), Minor Second / Major Seventh (`-4`), Major Second / Minor Seventh (`-2`), Minor Sixth (`-1`), plus `-2` when the crew tone falls outside the active **Mode**.
- **Colour-Wheel Shield Contact & Weapon-Gematria Frequency Blending**: Shipboard shields and weapon systems map their gematria-derived frequencies onto the 12-tone colour wheel. On shield contact or weapon discharge, the incoming weapon-gematria frequency blends with the defending shield's tonal frequency—consonant intervals stabilize and reinforce shield harmonics, while dissonant intervals (e.g., Tritone or Semitone clashes) destabilize shield resonance and amplify hull/system stress.
