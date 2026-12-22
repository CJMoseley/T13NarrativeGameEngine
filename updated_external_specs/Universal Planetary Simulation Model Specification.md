# **Universal Planetary Simulation Model Specification (Part 1 of 4\)**

**Companion Documents:** This specification covers planetary synthesis, crustal relief, hydrology, and the exported **Requirement Vector** contract. For biological constraints, T13 Lea/Bulmäs niche shuffling, adaptive radiation, CSG/SDF \+ FEM morphology compilation, and tiered runtime animation/LOD, see [Biosphere, Morphology & Animation Simulation Specification](https://docs.google.com/document/d/1rSjREqPEQPT629XBoYX7yyG7kNPiC7cQaQ4DGuMAhQ8/edit) (Part 2). For T13 Tapestry potency, Pact Descendants, Gematria harmonics, and body-plan architecture/calibration anchors, see [Alien Culture, Tapestry & Affordance Specification](https://docs.google.com/document/d/1hlFaAofmq-TGmoIsHFd-0LzaImNH8qaI4NMgicpPljA/edit) (Part 3). For multi-era time-domain divergence, interstellar expansion, cultural drift, and socio-technological evolution consuming the system's astrophysical topology and catastrophe logs, see [Colonial Divergence, Cultural Drift & Galactic History Simulation Specification](https://docs.google.com/document/d/18Y0SiaKnZYIY1QkAZqHjud1fMOsocoLwX3IbNPAYd3s/edit) (Part 4).  
---

# **1\. Core Architecture: Regime-First Pipeline**

Every planet is generated via a deterministic, regime-driven pipeline that avoids Earth-centric assumptions (liquid water, carbon biology, uniform gravity):

* **Deterministic World Seed & Macro Descriptor:**  
  * **Astrophysics & Bulk:** Mass, radius, surface gravity (g), rotation period, axial tilt, insolation, magnetic field strength, internal heat flux.  
  * **Envelope & Phase State:** Surface pressure, atmospheric composition, dominant volatile species (water, methane/ethane, ammonia, CO2, supercritical fluids, or vacuum), mean and diurnal temperature.  
  * **Regime Tags (for conditional passes):** terrestrial\_hydro, cryo\_alkane, molten\_silicate, tidally\_locked\_eyeball, gas\_giant\_envelope, airless\_body, ring\_system.

This allows downstream passes to skip or swap cleanly (e.g., no liquid rivers on airless moons; silicate/lava channels on magma worlds; cryogenic alkane lakes on Titan-like bodies).

## **Star System, Stellar Type, Metallicity & Orbital Topology**

Primary stellar parameters—spectral class/type, luminosity, stellar age, metallicity (\[Fe/H\], fully configurable rather than hardcoded to outdated galactic-radius gradients), and orbital architecture—establish global boundary conditions across the system. These parameters directly govern planetary insolation curves, volatile condensation frost lines, solar flare/radiation flux, tidal dissipation envelopes, and the interplanetary communication/transit delay metrics (tau) utilized by planetary, orbital, and historical simulation pipelines.  
---

# **2\. Crustal Synthesis, Tectonics & Relief Operators**

Crustal relief is gated by body radius, internal heat, volatile fraction, and tidal regime rather than applying a single plate-tectonics model everywhere.

## **A. Active Plate-Tectonic Worlds (Rare / Large / Wet)**

* **Spherical Voronoi / Dual Mesh:** Sample \~200–5,000 points on a Fibonacci sphere (or cube-sphere/icosahedron dual graph) to form tectonic plates and provinces without polar seams.  
* **Plate Kinematics:** Assign angular velocities to plates and compute relative boundary motion from edge normals:  
  * **Convergent:** Mountain ranges, island arcs, trenches.  
  * **Divergent:** Rifts, mid-ocean ridges, volcanic chains.  
  * **Transform:** Strike-slip fault scarps and offset drainage.  
* **Multi-Octave Spherical Noise:** Layer ridged multifractal noise (ranges), domain-warped fBm (coastlines), and cratering distributions (scaled by atmosphere thickness and age) after tectonic uplift so fault lines remain legible.

## **B. Small Moons & Stagnant-Lid Worlds (Relief Without Continental Drift)**

* **Airless / Small Rocky:** Giant impact basins with raised rims (and antipodal rough terrain), crater saturation, and sparse contraction scarps.  
* **Stagnant-Lid Terrestrial:** Early magma-ocean hemisphere thickness bias (crustal dichotomy/isostasy), flood-basalt lowlands, stationary hotspot volcanic shields and plateaus, and global thermal-contraction thrust faults (lobate scarps and wrinkle ridges).  
* **Tidal / Icy:** Lineament fracture networks from tidal flexing, buoyant warm-ice diapiric domes, and cryovolcanic calderas/plains.  
* **Molten / Silicate:** Cooling-crust Voronoi tiles and magma-plume domes.

---

# **3\. Coupled Hydrology & Erosion (Where Applicable)**

Run erosion on a coupled low-resolution spherical grid and local chunk heightfields so macro basins align with micro valleys.

* **Fluid Selection:** Map the planet's active\_liquid (H2O, CH4/C2H6, NH3, or silicate lava) with its own viscosity, density, freezing/boiling curves, and latent heat.  
* **Thermal Erosion:** Talus-angle slumping for cliffs, scree aprons, and crater walls.  
* **Hydraulic / Advection Pass:**  
  * Compute orographic rainfall from wind vectors crossed with elevation gradients.  
  * Route flow accumulation (D8/D-infinity or shallow-water particles) to carve canyons and deposit alluvial fans.  
  * Fill depressions to equilibrium level for lakes and seas; tag closed basins as evaporite flats, salt pans, or tholin/mineral crusts where evaporation exceeds inflow.  
* **Streaming / LOD Strategy:** Precompute a global river/basin graph at generation time, then evaluate fine erosion deltas inside active player chunks.

---

# **4\. Interface Contract: Exported Planetary Requirement Vector**

At the end of planetary synthesis, this system exports a read-only **Requirement Vector**, **Scarcity/Resource Topology**, and **Epochal Catastrophe Log** consumed by [Biosphere, Morphology & Animation Simulation Specification](https://docs.google.com/document/d/1rSjREqPEQPT629XBoYX7yyG7kNPiC7cQaQ4DGuMAhQ8/edit) (Part 2\) and [Alien Culture, Tapestry & Affordance Specification](https://docs.google.com/document/d/1hlFaAofmq-TGmoIsHFd-0LzaImNH8qaI4NMgicpPljA/edit) (Part 3):

| Exported Field | Type / Range | Downstream Consumer Role |
| :---- | :---- | :---- |
| **surface\_gravity\_g** | Float (g) | Governs limb thickness, muscle cross-section, bipedal balance, and FEM buckling checks. |
| **pressure\_and\_oxidizer** | Struct | Gates internal vs. external gills, lungs, tracheal systems, or pressurized mineral-ice domes. |
| **active\_solvent & temp\_band** | Enum \+ Min/Max K | Selects hydro, cryo-alkane, refractory silicate, or superconducting ring regimes. |
| **magnetic\_field\_and\_uv** | Float | Gates plasma/MHD filaments, diamondoid electrostatic charging, and ring-life Lorentz propulsion. |
| **regime\_tags** | Array | Enables/disables biome and biosphere compatibility templates. |
| **epochal\_events** | List | Supplies geology-tied extinction triggers (flood-basalt volcanism, bolide winters, volatile loss, magnetic reversals, ring-gap shear) for adaptive radiation. |

---

# **5\. Practical Engineering Principles**

* **Determinism First:** Isolate visual noise seeds from geology, hydrology, and exported Requirement Vector seeds so LOD changes never alter terrain gameplay or downstream ecology.  
* **Clean Separation:** Planetary simulation owns *environment and physics*; biological synthesis, morphology compilation, and animation live in [Biosphere, Morphology & Animation Simulation Specification](https://docs.google.com/document/d/1rSjREqPEQPT629XBoYX7yyG7kNPiC7cQaQ4DGuMAhQ8/edit) (Part 2), while culture, technology, and sociological affordances live in [Alien Culture, Tapestry & Affordance Specification](https://docs.google.com/document/d/1hlFaAofmq-TGmoIsHFd-0LzaImNH8qaI4NMgicpPljA/edit) (Part 3).

