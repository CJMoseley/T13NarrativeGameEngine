# Grace `v0.a` Architecture Specification — Internal Efficiency Ecology

> **Status:** Active next-milestone specification (evolves Grace `v0.9` → `v0.a`)
> **Versioning:** Hex-minor pre-RC track (`0.9` → `0.a` → `0.b` → … → `1.0-rc`)
> **Identity:** Always refer to Grace gender-neutrally (`Grace` / `they` / `their`).
> **Canonical Terminology:** Use `Mode` for music, `Scale` strictly for T13 Scale, and zero `HP`/`XP` in player-facing prose.

---

## 1. Evolution from `v0.9` to `v0.a`

Grace `v0.a` retains **everything** verified in `v0.9` (`Tri-Stream MOSS`, typed 4-byte `SplatContentTag` covering `file_type`, `language` including `html`/`xhtml`/`xml` & polyglot game-engine code, and `encoding`; `audit_output_against_tag`; `DemandPagedSplatStreamer` Ring 0–2; `ActiveSplatSpatioTemporalSsm` with 7 Portolan slots, Tier 2a Spatial Portolan Meta-Attention, 4-horizon Unified Global Active-Splat SSM, and Tier 2b Dedicated `TemporalAttentionHead`; Tier 3 5-stratum Vertical `MetaMetaAttention`; Grassmann $\mathrm{Gr}(k,d)$ & Contrastive boosters; and the 6 Brain Lobes).

What `v0.a` replaces is the fixed, narrow, homogeneous `3 × 6, d_model = 256` trunk:
- **Widened VRAM-Resident Shared Bus (`d_bus = 768` Default Only — Uncapped, Hardware-Bounded):** `d_bus = 768` is strictly a starting default on 8 GB GPUs, **neither a minimum nor a maximum**. It scales down to a single 16-blade $\mathrm{Cl}(4,0)$ multivector (`16` dims) for ultra-lean edge deployments and scales up with **zero hardcoded numeric cap** (bounded solely by the host's live `EcologicalPressure` RAM/VRAM/core safety envelope), preventing rank bottlenecks on `16,384+` tokens, raw bytes, 28D MOSS spectral signatures, and `48`-dim `SplatContentTag` conditioning.
- **Heterogeneous Bidirectional `(Depth × Width × Precision × Device)` Internal Efficiency Ecology:** Instead of uniform rectangles, competing expert shapes evolve both **upward** (breaking plateaus) and **downward** (replacing heavier incumbents whenever a leaner, lower-core, or lower-cycle shape matches fidelity).

---

## 2. Variable Reversible Block Granularity & `4`-Layer Seam Anchoring

`6`-layer blocks originated from $\mathrm{Cl}(4,0)$'s 6 bivector planes, not from numerical or GPU optimality. In `v0.a`:
- **Base Reversible Seam Stride (`seam_stride = 4`):** Saving one `[S, d_bus]` anchor every `4` layers (`128–384 KiB` per seam) resets `f32` inversion rounding drift (`inv_err < 1e-5`), decoupling stability from total depth (`6 → 12 → 24 → 48 → 96+` layers).
- **Variable Block/Expert Depth & Width (No Hard Numeric Cap):** Individual experts/blocks scale freely with `depth_layers >= 1` and `width_dim >= 16` (bounded only by available host memory/cores/cycles), attaching to `d_bus` via zero-initialized output projections (`proj_out = 0` → exact mathematical identity insertion with zero loss spike).

---

## 3. Four-Axis Internal Efficiency Ecology (Maximize Fidelity [>= 2x Priority]; Minimize Memory, Cores & Cycles)

Every competing expert/block $e$ carries a measured `ResourceCostVector`:
1. **`memory_bytes`** — VRAM + hot RAM weights, SSM state, and seam-anchor buffers.
2. **`core_units`** — parallel GPU SM/warp occupancy or CPU thread lanes occupied.
3. **`cycle_cost`** — total arithmetic/bandwidth cycles plus critical-path `serial_hops`.
4. **`quality_loss`** — `val_loss + audit_penalty` (incorporating `audit_output_against_tag`).

### 3.1 Three-Resource Pareto Dominance Replacement Rule
A challenger $A$ **dominates and replaces** an incumbent $B$ in the same niche iff:
- $\mathcal{L}(A) \le \mathcal{L}(B) + \varepsilon$ (matches or beats fidelity within tolerance $\varepsilon$),
- $A$ uses $\le B$ on all three axes `(memory_bytes, core_units, cycle_cost)`, **and**
- $A$ is **strictly smaller (`<`) on at least one** of `memory_bytes`, `core_units`, or `cycle_cost`.

Replaced incumbents are **never deleted** — they move safely to `.awb` `cold_archive` (`Archive-Never-Delete`) and can be recalled automatically if the host regime gains headroom or a niche regresses.

### 3.2 Context-Weighted Metabolic Objective (Hard `>= 2×` Fidelity Priority)
$$\mathcal{E}(e \mid \pi) = w_{\text{fidelity}}\bigl(\mathcal{L}_{\text{val}}(e) + \mathcal{L}_{\text{audit}}(e)\bigr) + \pi_{\text{mem}} \frac{M(e)}{M_{\text{cap}}} + \pi_{\text{cores}} \frac{C(e)}{C_{\text{cap}}} + \pi_{\text{cycles}} \frac{T(e)}{T_{\text{cap}}}$$
subject to the hard invariant:
$$w_{\text{fidelity}} \ge 2 \cdot (\pi_{\text{mem}} + \pi_{\text{cores}} + \pi_{\text{cycles}})$$
so fidelity is maximized (`loss` minimized) with **at least double** the weight of all three hardware cost penalties combined, while `Memory`, `Cores`, and `Cycles` are minimized — never multiplied together.

---

## 4. Bidirectional Morphogenesis (Competing Shapes)

| Archetype | Example `(Depth × Width)` | Strength |
| :--- | :--- | :--- |
| **`TallThinChain`** | `8 × 192`, `6 × 256` | Multi-hop serial logic, XML/XHTML nesting, state machines (low core usage) |
| **`BalancedGeometric`** | `4 × 512`, `6 × 384` | Narrative prose, T13 rules/Sway, $\mathrm{Cl}(1,3)$ facet physics |
| **`ShortWideAssociative`** | `2 × 1024`, `2 × 1536` | Minimum serial cycles on idle GPU SMs, broad idiom/code recall |
| **`LeanSlimmerParasite`** | `2 × 192`, `4 × 128`, `Ternary2Bit` / `CpuRamLane` | Continuously challenges heavier incumbents to reclaim Memory, Cores, and Cycles |

- **Scale-Up Pioneers** spawn (`2× width` or `+4 depth`) only when a niche's loss stalls.
- **Scale-Down Slimmers** continuously self-distill from winning incumbents (`0.5× width`, `0.5× depth/cycles`, or `Ternary2Bit` / `CpuRamLane`) and replace them the moment fidelity matches within $\varepsilon$.

### 4.1 Intra-Core / Intra-SM Symbiotic Co-Residency (`CoResidentPod`)
Thin micro-experts aligned to 16-lane $\mathrm{Cl}(4,0)$ algebraic quanta (`w = 16, 32, ...`) do **not** each require a dedicated core or SM:
- **GPU SM Packing (`128`-lane warp tile):** Up to `8 × w=16` compatible micro-experts pack side-by-side into a single grouped block-diagonal tile inside one SM's shared memory (`x_bus` loaded once and broadcast across all co-tenants).
- **CPU Core Packing (`64`-lane L1D / AVX2 tile):** Up to `4 × w=16` compatible micro-experts execute inside one CPU core's L1D cache pass.
- **Accounting:** `core_units` are measured in **16-lane sub-core quanta** (`1` quantum = `16` dims), and `pack_coresident_pods` amortizes `2 * seq_len * d_bus` bus-read/write bandwidth cycles once per pod instead of once per micro-expert.

---

## 5. Four Environmental Pressure Regimes (Saturate Safely to Train → Thin Down to Work)

1. **`TrainingHighWaterSaturation`:** Safely fills available headroom (`BELOW_NORMAL_PRIORITY_CLASS`, hard **`>= 2.0 GiB` free VRAM floor** for Windows DWM → `~4.2 GiB` GPU training arena; hard **`>= 8.0 GB` free RAM floor** → `~14–16 GB` RAM pool) so competing shapes (`200M–500M+` active competing params) explore freely.
2. **`MetisSleepConsolidation`:** Runs Slimmer distillation tournaments, low-RMS channel pruning, Grassmann subspace redundancy merging ($d_P(U, V) < \varepsilon$), and Bicameral rollback gating.
3. **`LiveGameplayReflexive`:** Applies high $\pi_{\text{cycles}}$ and $\pi_{\text{cores}}$ taxes so Grace yields GPU SMs and `< 16 ms` frame budgets to T13NGE and Wormhole Racers (`< 320 MiB` VRAM footprint).
4. **`LowMemoryEdge`:** Applies high $\pi_{\text{mem}}$ tax, selecting `Ternary2Bit` (`T13GCKP2`) and compact shapes for 4 GB / WebGPU clients while retaining heavier specialists in cold archive for high-headroom hosts.
