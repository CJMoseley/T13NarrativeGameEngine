# Universal T13 Sovereign Pure-Rust Physics Engine Specification

> **Status:** Active (`crates/t13-physics`, Waves `17.11`–`17.13`)
> **Dependencies:** Zero external crates.io dependencies (sovereign pure Rust — no external Ammo/Jolt/Rapier JS wrappers)
> **Targets:** Native (`rlib` for `t13-client-native` & Grace) + WebAssembly (`cdylib` for browser/PWA)
> **Grounded In:** `D:\GoogleDrive\Physics` (*Unified Clifford Multivector Field Framework ($\text{Cl}_{1,3}$) V2* & *Fractional Dimensionality in $\text{Cl}_{1,3}$*)

---

## 1. Wave 17.11 — Lorentzian $\text{Cl}_{1,3}$ Predictive Field Engine (`cl13.rs`)

- **Signature:** $\eta_{\mu\nu} = \text{diag}(-1, +1, +1, +1)$, 16-blade multivector (`gamma0^2 = -1`, `gamma1^2 = gamma2^2 = gamma3^2 = +1`, `gamma5 = gamma0*gamma1*gamma2*gamma3`, `gamma5^2 = -1`, `gamma0 = -gamma5*(gamma1*gamma2*gamma3)`).
- **Grades 0–4:** Metric ($g_{\mu\nu}$), worldline/connection ($\mathcal{A}$), Faraday/causal-screen bivector ($\mathcal{F}$), cross-branch bulk trivector ($\mathcal{B}$), horizon pseudoscalar ($\Theta\gamma_5$).
- **Unitarity & No-Signaling:** Antisymmetric Grade-3 wedge guarantees $\psi_k \wedge \psi_k \equiv 0$ and $\langle \psi_j \wedge \psi_k \rangle_0 \equiv 0$.
- **Gradient Screening & Dual QUMOND:** $\chi(x) = |\nabla\Phi_{\text{tot}}|/a_H$ ($a_H = 1.1\times 10^{-10}\text{ m s}^{-2}$), $\nu(\chi_N) = \frac{1}{2} + \sqrt{\frac{1}{4} + \chi_N^{-1}}$.
- **Anisotropic Axis Exponents:** $d_r + 2 d_\perp = 3$, force exponent $2 d_\perp / d_r$ (planetary pinning $(1,1)$, flat wake/galactic $(1.5, 0.75)$, wormhole throat flaring $d_r < 1, d_\perp > 1$).
- **DBI Determinantal Ceiling & Vortex Regimes:** $c_s^2 = 1 - \ell_H^2 b_0^2 \in [0, 1]$, Type-II shear-vortex proliferation ($\Omega_{c1} / \Omega_{c2}$), acoustic horizon floor $a_{H,\text{phonon}} = c_s^2 / R_{\text{trap}}$.
- **Information-Dimensionality Conservation Law:** $D_{\text{eff}}(t) + \eta\ln(1 + \rho_{\text{overlap}}(t)) = \text{const}$ over $D_{\text{eff}} \in [2.0, 16.0]$.
- **Paradox-Free Time Travel:** Retrograde transitions (`temporal_delta_s < 0`) increment `branch_id` (Everettian branch-shifting avoids CTC grandfather paradoxes).

---

## 2. Wave 17.12 — User-Corrected 24-Facet ↔ $\text{Cl}_{1,3}$ Physics Test Bridge (`cl13.rs`)

All 24 bindings are **data-driven and overridable per game** under T13's Optional Rule:

| Facet (ID, Polarity) | Tier | Physical Property |
| :--- | :---: | :--- |
| **Inertia** (8, Yin) | `Direct` | **Inertial mass** ($m$, geodesic momentum resistance, $\Delta m / m$ dressing) |
| **Zeal** (23, Yang) | `Direct` | **Acceleration** ($\mathbf{a} = d\mathbf{v}/dt$, thrust impulse) |
| **Gossamer** (6, Yang) | `Direct` | **Force** ($\mathbf{F} = m\mathbf{a}$, pure physical force — unrelated to gravity) |
| **Burden** (1, Yin) | `Contextual` | **Material load / structural impedance / capacity** (NOT mass or gravity) |
| **Fury** (5, Yang) | `Direct` | **Acoustic noise, fluidic perturbation, Brownian / turbulent noise** ($\Omega$) |
| **Quiet** (16, Yin) | `Direct` | **Silence, laminar stillness, noise & perturbation suppression** |
| **Phoenix** (15, Yang) | `Direct` | **Fire / heat / active energy consumption & combustion** |
| **Miasma** (12, Yin) | `Direct` | **Entropy & decay** ($dS/dt$, chemical/structural decay, decoherence) |
| **Dominion** (3, Yang) | `Direct` | **Volumes, shapes, groups, sets, and aggregations** ($D_{\text{eff}}$, $dV$, bounded regions) |
| **Yonder** (22, Yin) | `Direct` | **Distance, separation, and the space between** ($R$, throat separation, $d_r, d_\perp$) |
| **Key** (10, Yang) | `Direct` | **Informational** (available information, signal clarity, negentropy) |
| **Enigma** (4, Yin) | `Direct` | **Lack of information** (missing information, occlusion, uncertainty) |
| **Nature** (13, Yin) | `Contextual` | **Unguided evolution & shaping to fit niches** |
| **Craft** (2, Yang) | `Contextual` | **Deliberate guided adaptation** (engineering, calibration, conduits) |
| **Wyrd** (21, Yin) | `Direct` | **Axiomatic** (invariants, conservation laws — unrelated to light cones) |
| **Liberty** (11, Yang) | `Direct` | **Degrees of freedom / unconstrained flux** (branch-shifting freedom) |
| **Rook** (17, Yin) | `Direct` | **Defence / structural resilience / shielding** (DBI margin $c_s^2$) |
| **Trial** (19, Yang) | `Contextual` | **Active contest / applied stress against resilience** |
| **Awe** (0, Yang) | `Direct` | **Emission** (radiative, optical, acoustic, or field emission / source output) |
| **Jeer** (9, Yin) | `Direct` | **Reflection** (optical/acoustic/wave reflection, specular boundary echoes, GW screen echoes) |
| **Orthodox** (14, Yin) | `Direct` | **Informational fidelity / verified canonical state** (signal consistency, confirmed data) |
| **Heresy** (7, Yang) | `Direct` | **Informational anomaly / divergence / spoofing** (data corruption, signal error, false echoes) |
| **Virtue** (20, Yin) | `Direct` | **Energy** (system/field energy budget $E$, distinct from `Phoenix` fire/heat consumption) |
| **Sin** (18, Yang) | `Direct` | **Matter** (material/baryonic substance density $\rho$, distinct from `Inertia` inertial mass) |

---

## 3. Wave 17.13 — Sovereign Pure-Rust Rigid-Body Core (`rigid_body.rs`)

- Unit `Quat` orientation, inverse mass, local inverse inertia diagonal.
- `ColliderShape`: `Sphere`, `BoxObb`, `Capsule`.
- `Aabb` + `BvhBroadphase` candidate pruning.
- Deterministic sequential-impulse normal + friction + angular torque contact solver with rest-state sleeping.
