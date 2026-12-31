# Grace v0.8 (`T13GCKP8`) Architecture Specification

**Status:** Draft / Phase 1 Implementing (Rust Runtime & Manifold Layer)
**Branch:** `feat/t13-grace-ai`

Grace v0.8 bridges the gap between V7's working geometric runtime and genuine semantic/logical comprehension by combining a widened, soft-logit-distilled neural core with a hierarchical, cross-modal Portolan manifold map.

---

## 1. Widened 3-Zone Neural Core (`T13GCKP8`)
- **Backbone:** `d_ssm = 384`, `num_layers = 6`, SWA-GQA (`window = 256`, exact pairwise RoPE), Clifford/Portolan SSM bank, Dedicated Output-to-Input Cross-Attention (`flags & 4`), `2×`+ Upthink & InfoNCE Contrastive Head (`flags & 2`), Pre-logit Downthink steering.
- **Storage:** Paged BF16 / blended-quant format strictly enforcing `<= 32 MiB/page` and `<= 800 MiB` total repository size (zero Git LFS).
- **Neural Core vs. Manifold Division of Labor:**
  - *Neural Core:* compositional grammar, long-range agreement, logic, character voice, and learned read-gate $\lambda_t$.
  - *Manifold Map:* proper nouns, canon lore, idioms, multi-scale document hierarchy, cross-modal bindings, and Portolan-scoped stochastic continuations.

## 2. Memory-Bounded Factored `N×N` Upthink SSM Banks (Starting at `4×4`)
- Anchored at **`4×4` (`16` banks — exact 4D `Cl(4,0)` multivector base)** and scales through `8×8` (`64`), `16×16` (`256`), `32×32` (`1,024`), `64×64` (`4,096`), **`128×128` (`16,384`)**, **`256×256` (`65,536`)**, and up to the **host platform's memory budget** (`max_side_for_memory_budget(budget_bytes, d_ssm)` / `grow_next_within_budget(...)`).
- **Factored `O(2·N)` Row×Col Product-Key Routing:** Rather than materializing `N²` weights, Upthink scores `N` row projections and `N` column projections, selects only the Top-K `(row, col)` active cells, and **drops inactive banks immediately** — keeping `128×128`, `256×256`, and `512×512` fast and compact.
- **Per-Expert Density Dial (`UpthinkDensity`):** `Sparse` (Top-K active-cell pruning), `Dense` (full active bank accumulation), `Hyperdense` (strictly **bracket-proportional** hourglass expansion to `side²` channels — e.g. `4×4 → 16`, `64×64 → 4,096`, `128×128 → 16,384`, `256×256 → 65,536` — bounded only by platform RAM/VRAM budget via tiled RAM↔VRAM streaming).
- **`HyperGelePacket` (`T13HGL1`) & RAM/VRAM Parallel Upthink:** High-dimensional thought state can be offloaded into pinned System RAM (`HyperGeleRamVault`) while VRAM is cleared for large tiled Hyperdense Upthink passes, then restored seamlessly.

## 3. Hierarchical Nested Semantic Splat Clusters
Documents and worlds are represented as nested clusters linked by typed `Edge` splats:
```text
Book (e.g., Ironmaster)
 └─ Story ("A Maid's Tale") ──[Depicts]──▶ VisualFeature Splat (item_010.jpeg)
     └─ Chapter
         └─ Paragraph
             └─ Sentence
                 └─ Phrase ("Detective Chief Superintendent Kenneth Hoxton")
                     └─ TokenChain
```
- `ClusterGranularity`: `Book`, `Story`, `Chapter`, `Paragraph`, `Sentence`, `Phrase`, `TokenChain`.
- `EdgeRelationKind`: `Contains`, `PartOf`, `Next`, `Associates`, `Depicts`, `StochasticTransition`, `Contradicts`.

## 4. Cross-Portolan `Edge` Splats (`0xC1`), Threshold Modes & `VisualFeature` Interference Splats (`0xD1`)
- **`StructuralSplatKind::Edge`:** Connects any `(from_portolan_id, from_splat_id)` to `(to_portolan_id, to_splat_id)` — intra- or cross-Portolan — carrying `relation`, `threshold: EdgeThresholdMode`, `transition_prob`, a `Cl(4,0)` `Rotor4D` alignment, and optional `target_token_id`.
- **Threshold Edge Types (`EdgeThresholdMode`):**
  - `Structural`: container / hierarchy traversal (always passable within scope).
  - `Gated { min_activation }`: requires current node activation `>= min_activation` to fire.
  - `Stochastic { temperature }`: sampled transition subject to the `λ_max <= 0.85` hard Markov cap.
  - `Metaphorical { min_analogy_resonance, allow_cross_stratum }`: cross-Portolan analogical leaps enabled in creative/divergent/intuitive modes.
  - `Inhibitory { trigger_activation }`: suppresses downstream continuation when triggered (`activation >= trigger_activation`).
- **`StructuralSplatKind::VisualFeature`:** Stores a compact multi-image **feature interference basis** (`basis_modes`, `mode_weights`, `encoder_id`, `source_image_count`) extracted offline from local CLIP / SigLIP / Gemma 4 encoders (seeded initially from `Ironmaster.epub`'s 33 cohesive monochrome Victorian-noir chapter-head illustrations). Pixel-level 3D Gaussian splats remain attached separately via `Edge` splats only for concrete renderable instances.

## 5. Bounded Stochastic Edge Read-Gate & Synaptic Misfire
- During decoding, manifold edge transitions blend with the neural core:
  $$P(t_{i+1}) = (1 - \lambda_t)\, P_{\text{core}}(t_{i+1}) + \lambda_t\, P_{\text{edge\_map}}(t_{i+1})$$
- **Tunable Markov Cap Slider (`markovCap`, `0.00..=0.95`, default `0.50`):** Adjustable live so you can dial anywhere from pure neural composition (`0%`) to balanced (`50%`) up to heavy manifold-guided decoding (`95%` max, always leaving `>= 5%` live neural composition).
- **Synaptic Misfire (`misfire_prob ≈ 1e-6`, `0.0001%`):** Optional PageRank-style teleportation jump to an unlinked splat to escape local minima in creative/divergent exploration (`0.0` in strict factual/rules mode).

## 6. Five Geometric Thought Patterns (`ThoughtPattern`)
1. **`Linear` (`— — — — —`):** Geodesic sequential chain unwind (`branchCount = 1`).
2. **`Parallel` (`|||||`):** Multi-Portolan evidence stacking with Boltzmann `AggregateConsensus`.
3. **`Divergent` (spokes outward):** Radial fan-out with high `upthinkTempVar` and toggleable `0.0001%` synaptic misfire, then linear articulation.
4. **`Cyclical` (closed loop):** Silent internal Upthink orbit converging to a latent fixed point before speaking.
5. **`Intuitive` (gap + jump):** Contrastive/JEPA leap across 4D Portolan space followed by a short bridging verification pass.
- With `autoEscalate = true`, repeated verification failures escalate `Linear → Parallel → Divergent → Intuitive` while ramping `temperature`, `upthinkSteps`, `inferenceLoops`, and `upthinkTempVar`.

## 7. True Gemma 4 Soft-Logit Distillation & Promptless Random-Activation Probing (Latent Tomography)
- Training consumes soft top-64 teacher logprobs from local caches (`llamacpp_cache_{e4b,e2b,26b,31b}.jsonl`) via KL divergence + hidden-state alignment rather than one-hot cross-entropy alone.
- **Promptless Random-Activation Probing (`PromptlessActivationProbe`):** Injects the **exact same random activation vector `z_rand`** (with **no text prompt**) directly into Gemma 4 to record which internal pathways and output logprobs light up, maps `(z_rand → lit-up activations + 4D Portolan Splat)` straight into Grace's Atlas, and distills the response directly into Grace via `forward_from_latent(z_rand)`. This sparks vastly different unprompted areas of the teacher's knowledge manifold without corrupting prompted text targets.
- **Sleep-Cycle Dreaming (`t13-grace-shadow`):** Pairs **Sweeping Frequency Nudges** (`frequency_sweep_recovery_dream`, training recovery back onto canonical anchors across all 6 `Cl(4,0)` blade axes) with **Random Old-Splat Reactivation** (`random_splat_reactivation_dream`, recombining older splats into novel dream inferences without overwriting canon).

## 8. Always-On Continual Micro-Expert Growth & Co-Firing Fusion
- `GraceInferenceEngine` tracks an `E × E` **`expert_cofire_matrix`**.
- `top_cofiring_expert_pair()` computes the Jaccard co-firing score across all `(i, j)` pairs. When Jaccard `> 0.65`, the runtime flags `recommendFuse: true` so a new fused `T13EXP01` candidate expert is trained alongside the next run to replace the redundant pair without forgetting older capabilities.

## 9. Archive-Never-Delete Micro-Expert Pool & Survival-of-the-Fittest Tournament
- **Zero Catastrophic Forgetting Invariant:** Micro-Experts are **never deleted**. Every expert moves between `Active`, `Dormant`, and `Archived` states inside `NeverDeleteExpertPool` (persisted on disk in `experts_archive/pool_ledger.json`) and can always be recalled/reactivated into the active pool.
- **Per-Expert Dials:** Each `MicroExpertGenome` carries its own `(bracket, density, bottleneck_dim)` profile, `fitness_score`, `activations`, `parents`, and `routing_key`.
- **Tournament & Crossover Merging:** During training, competing experts are scored by validation fitness + JEPA alignment; top-2 competitors (or high-Jaccard co-firing pairs) merge their weights and routing keys into a new offspring `T13EXP01` expert while lower-ranked experts transition safely to `Dormant`/`Archived` (never erased).
- **Divergence / Niche Pressure:** Prevents collapse into redundant clones via three mechanisms:
  1. **Ecological Fitness Sharing (`niche_adjusted_fitness`):** divides raw fitness by `1 + β · Σ max(0, cos(k_i, k_j) - τ)` across active experts so unique specialists in empty niches survive over crowded duplicates.
  2. **Orthogonal Speciation (`spawn_divergent_specialist`):** initializes new specialists with Gram-Schmidt orthogonalized routing keys and under-represented `(bracket, density)` dials within platform memory budget.
  3. **Gradient Repulsion Loss (`divergence_loss`):** penalizes excess cosine overlap between active routing keys during training to continuously force new expert divergences.
  4. **Selective Converge-and-Speciate (`converge_and_speciate`):** only merges pairs whose routing-key similarity genuinely converges (`cos >= merge_cosine_threshold`, never blindly merging distinct specialists), archives both parents (never deleted, freeing 1 active slot), and immediately reinvests that freed slot into a new orthogonal divergent specialist.
- **Metabolic Energy Pool Scaling (`from_hardware_budget` / `rebalance_energy_pool`):** Each active expert carries a metabolic cost proportional to `(density, bottleneck_dim, bracket)`. When over the host's VRAM+RAM energy budget (e.g., ~`32` active experts on an 8 GB RTX 4060 vs. `1,000+` on an 8×H100 cluster), the lowest `niche_adjusted_fitness / metabolic_cost` experts transition smoothly to `Dormant` (never deleted).

## 10. Modular 6-Lobe Corpus Callosum (`BrainLobeRegistry`)
Grace separates core cognition from modality specialists so future lobes plug in cleanly over `GelePacket` / `HyperGelePacket` and 4D Portolan coordinates with zero catastrophic forgetting:
- **`language`** (always awake): core SWA-GQA + Clifford/Portolan SSM + Upthink hub.
- **`facet-jepa`** (always awake, CPU-light): 24-Facet word-to-proficiency assessor (`T13FJEP1`).
- **`visual`** (on-demand): CLIP / SigLIP / Gemma 4 vision adapter & `VisualFeature` splat reader.
- **`audio`** (on-demand): DSP synth-patch, SFX, and T13 harmonic/MIDI lobe.
- **`3d-spatial`** (on-demand): procedural/CSG 3D blueprint & Gaussian-splat instance lobe.
- **`psycho-social`** (on-demand): character affect, trust, and empathic-map consequence lobe.
- **Per-Lobe Training Regimes (`ai-grace/training/train_grace_lobes.py`):**
  1. `visual`: bidirectional InfoNCE contrastive adapter aligning Ironmaster's 33 chapter-head `VisualFeature` splats ↔ chapter excerpts (`grace_lobe_visual.pt`).
  2. `audio`: T13 musical-mode / harmonic-ratio / DSP synth-patch predictor (`grace_lobe_audio.pt`).
  3. `3d-spatial`: parametric 3D architectural/prop blueprint generator with geometric validity checks (`grace_lobe_spatial3d.pt`).
  4. `psycho-social`: T13 4D Affect `[valence, arousal, dominance, trust]` & First Impressions predictor aligned to `GelePacket.p_code.v_dim` (`grace_lobe_psychosocial.pt`).
