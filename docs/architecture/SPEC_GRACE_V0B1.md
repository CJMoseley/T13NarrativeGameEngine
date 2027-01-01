# Grace 0.b.1 — Provenanced Multi-Model Portolan Hyperstack Specification

Status: **Active implementation specification**.

Grace 0.b.1 extends the v0.a/v0.9 architecture with persisted source provenance,
model-specific Portolan stacks, cross-model bindings, checkpoint-signal extraction,
GELE references, and source-preserving EPUB ingestion.

## 1. Invariants

1. The original four hot-path types remain backward compatible: `Anchor`,
   `PureMetric`, `Void`, and `Semantic`.
2. A splat is passive geometry, provenance, or constraint. Routing, gating,
   selection, escalation, and hotswapping remain runtime/agent responsibilities.
3. Guides never mutate `PureMetric`, `Anchor`, or `Semantic` records.
4. Scope, checkpoint CRC, atlas revision, boundary epoch, and model stack are
   explicit applicability dimensions.
5. Model-specific coordinates are not averaged across incompatible stacks.
6. Cross-model equivalence is represented by typed binding edges and corrected by
   an affine/rotor bridge.
7. Every persisted splat carries an origin class, source reference, first-seen
   step, context hash, evidence summary, and optional model stack hash.

## 2. Bundle and Provenance

`T13BNDL1` format 5 adds `BundleProvenance`:

- origin class: canonical, training data, read prompt, conversation, internal
  thought, speculation, model weights, GELE packet, or runtime;
- exact source reference or model lineage;
- first-seen step;
- source/context FNV-1a hash;
- evidence summary;
- model stack hash.

Versions 1–4 remain readable. Missing legacy provenance is reported as
`Unknown`; it is never fabricated. Rebuilt records resolve their source from the
checkpoint model card/manifest, curriculum row, `.gele` path, or canonical
registry.

## 3. Splat Taxonomy

| Splat | Purpose | Runtime use |
| --- | --- | --- |
| `Anchor` | Stable landmark and wake point | Active |
| `PureMetric` | Bivector curvature; Lie-algebra rotor | Active |
| `Void` | Forbidden/contradictory region repeller | Active |
| `Semantic` | Token/UTID to local polar position | Active |
| `Edge` | Directed typed relation, scope metadata, token prior | Active where present |
| `PolarityBoundary` | Signed pass/reflect/conflict gate | Edge/region gating |
| `AffineBoundary` | Bounded frame handoff | Cross-domain/model bridge |
| `InferenceScope` | Ephemeral shadow bounding scope/region transfer | Region gating |
| `ContextRegion` | Direction/radius membership and steering | Inference verification |
| `Velocity` | SSM-derived wake/navigation tendency | Wake ranking only |
| `Warp` | Attention-asymmetry query deflection | Passive coordinate correction |
| `GeleReference` | Cold reference to a `.gele` packet | Discovery + ingestion |
| `CrossModelEquivalent` edge | Semantically related nodes in distinct model stacks | Binding/traversal |

`Boundary` and `VisualFeature`/`SignalEnvelope` remain quarantined from the
canonical hot loop until producers and consumers satisfy the same parity gate.

## 4. Checkpoint Extraction

`extract_checkpoint_splat_projection` derives bounded records from a checkpoint:

| Output | Source tensors |
| --- | --- |
| region direction | `contrast_plan_proj`, `downthink_proj`, `embed_proj` |
| polarity and softness | `loop_gate`, `grade_biases`, layer bivectors |
| affine bridge matrix/translation | `downthink_proj`/`cp_route_q`, episodic SSM |
| warp deflection | `attn_q_proj - attn_k_proj` asymmetry |
| velocity/decay | `ssm_a`, `ssm_delta_w` |
| metric rotor | `layer_bivectors`, `grade_biases` |

Every model-weight source includes the checkpoint directory/model name, known
manifest/model-card text, vocabulary, layer count, hidden dimension, and tensor
family. `audit_checkpoint_splat_coverage` classifies all present checkpoint
signals as encoded, partial, quarantined, or missing a splat type.

The current uncovered families are:

- **Flux:** `ssm_b/c/d`, Conv1D, selective/Meta-SSM flow;
- **GrammarRegion:** contrast answer and output-to-input cross-attention
  constraints;
- **RoutingGate:** Portolan route/query weights, Portolan keys, `tree_bias`;
- **Mode:** micro-expert router/up/down matrices and top-k activation;
- **Vertical/Episodic Memory:** temporal coordinators and vertical
  cross-layer attention.

These are audit findings, not silently fabricated records.

## 5. Multi-Model Hyperstack

Each model-derived splat may carry `model_stack_hash`. A stack may be selected
explicitly, but normal inference chooses the best available stack independently
per Portolan and purpose:

- Geometry: `PureMetric`, `Warp`, `AffineBoundary`;
- Narrative: `Semantic`, `ContextRegion`;
- Navigation: `Velocity`, `Edge`;
- Memory: `GeleReference`, `PendingAnchor`;
- Validation: `Void`, `PolarityBoundary`, `InferenceScope`.

`best_model_stack_for_purpose` prevents incompatible stacks from being blended.
Universal canonical/training records remain shared.

`extract_model_stack_bridge` compares a reference projection with a target
projection and derives a bounded affine matrix, translation, and Clifford rotor
correction. Cross-attention asymmetry and Portolan odometer orientation remain
separate inputs; the bridge absorbs the frame correction.

`suggest_cross_model_bindings` correlates model-specific Semantic splats using
source identity, UTID equality, local-polar distance, and scope. Bindings become
`CrossModelEquivalent` edges with persisted confidence rather than collapsing
the source nodes.

## 6. GELE Retrieval and Ingestion

`.gele` files remain the authoritative 256-byte packet plus profile metadata.
`GeleReference` stores only:

- GELE identifier and FNV hash;
- Portolan position;
- blend strength and influence radius;
- checkpoint CRC and atlas revision;
- provenance pointing to the library file.

The atlas discovers nearby, scope-valid references. Native ingestion:

1. resolves the splat;
2. validates scope and epoch;
3. loads and CRC-verifies the `.gele`;
4. rehydrates on checkpoint/atlas mismatch;
5. hotswaps the packet into the recurrent coordinator.

Endpoint: `POST /api/grace/gele/ingest-splat`
with `{ "splatId": <u64>, "scope": "player", "blend": <optional 0..1> }`.

## 7. Side-Car Guides

Guide keys include task signature, checkpoint CRC, atlas revision, scope, and
boundary epoch. The verifier computes bridge-rotor `d_parallel` and `d_perp`;
it is advisory only and never mutates metrics or memory coordinates.
`guide_miss`, `false_accept_escalation`, `region_miss`, `scope_rejection`,
`polarity_conflict`, and `manifold_surprise` are distinct telemetry counters.

## 8. Corpus Inputs

The v0.a.3 curriculum remains tiered (T1–T4). EPUB is now a first-class
reader:

- reads `META-INF/container.xml`;
- follows package spine order;
- extracts XHTML chapter text;
- preserves `path.epub#chapter` source locations;
- feeds sentence, paragraph, and chapter tiers with book-domain tags.

Other supported text inputs remain TXT, Markdown, HTML/XHTML/XML, JSON, and
source-tagged T13 code. Images, WAV/voice, math, programming, and spatial
generators continue to produce their own grounded modality records.

## 9. Compatibility and Verification Gates

Required checks:

1. v1–v4 bundles load unchanged.
2. v5 provenance round-trips, including model lineage and model stack hash.
3. Player scope never receives `3=ref` edges, GELE, or stack data.
4. Stale guide/GELE epochs force miss or rehydration.
5. Cross-model equivalent nodes remain distinct and linked.
6. Metric/anchor/semantic weights do not change on guide hits.
7. Polarity inversion routes to conflict/abstention, not averaging.
8. EPUB source order and source location remain intact.
