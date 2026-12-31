# Grace v0.a.3 — Synchronized Developmental Curriculum & Self-Organizing Swarm Spec

Status: **Design + Pure-Rust Curriculum Tooling (`curriculum_v0a3`)** — trainer integration queued after the active `v0.a.2` run completes.

## 1. Purpose & Principles

Grace learns like a biological organism rather than a uniformly shuffled LLM:

1. **Synchronized Developmental Tiers:** Every domain (Language, Math, Programming, Vision, Audio, Spatial) advances through the same complexity tiers (`T1` → `T4`) at roughly the same rate.
2. **Cross-Modal Grounding First:** Shared concepts carry a single `group_id` (e.g. `num_3`) tying together prose (*"Here is a picture of 3 balls"*), arithmetic (`1 + 2 = 3`), raster image (`three_balls.png`), audio (`3` counted beeps + optional training-time voice clip), and a top-down spatial scene.
3. **Bottom-Up Then Top-Down Ingestion:** Atomic plain-text units (sentences, JSON string leaves, stripped HTML/XML/Markdown) are ingested *before* whole documents with their original `content_tag`.
4. **100% Pure Rust at Runtime:** All curriculum generators, extractors, PNG/WAV encoders, and trainers are pure Rust with zero Python, zero third-party Cargo crates, and zero external CDNs. External teachers (e.g. Comfy, TTS) are strictly **training-time only**, never live.

## 2. Developmental Tier Matrix

| Tier | Language | Math | Programming | Vision (Shapes) | Audio (WAV + Voice Slot) | Spatial (Game-Engine Scenes) |
| --- | --- | --- | --- | --- | --- | --- |
| **T1 — Foundations** | Single sentences (`<= 20` words), basic grammar, dictionary glosses | Counting (`1..10`) and single-digit addition (numeric + words) | `"Hello World"` in `>= 10` languages | Single named shapes & count scenes (`1..10` balls, `64×64` PNG) | Single tones & `N` counted beeps (`num_<n>`) + `voice_pending` | One object on a grid with position words (*"top-left corner"*) |
| **T2 — Operations** | Paragraphs, dialogue, JSON string leaves (plain text) | Subtraction, multiplication, division with remainders | Variables, loops, simple functions (`sum 1..n`, `FizzBuzz`) | 2–4 object relational scenes (*"blue square left of green triangle"*, `128×128`) | Intervals, simple rhythms, named **Modes** (never "scales") | 2–4 objects with relations (`left of`, `above`, `near`) & counts |
| **3 — Structures** | Full docs, books, HTML/XML/Markdown/JSON (dual-pass) | Linear equations, distributive law, substitution (worked) | Small module + unit test + expected output (falsifiable) | Composed multi-shape scenes with occlusion (`128×128`) | Short melodic phrases in named **Modes** | Rooms, doors, walls, shortest paths computed via BFS |
| **T4 — Synthesis** | Essays, character comparisons, songs/poems | Simple proofs by induction/identity (optional Lean check) | Multi-file architecture & falsifiable builds | Complex multimodal narrative scenes | Speech + ambient audio pairs (training-time teacher) | Multi-room navigation with cause & effect (door open/closed) |

## 3. Grounding Groups

Records that express the same concept share a `group_id` string (e.g. `num_1` .. `num_10`). Example for `num_3`:
- **Language:** `"Here is a picture of three balls."` (`voice_pending: Here is a picture of three balls.`)
- **Math:** `"1 + 2 = 3 (one plus two is three)"`
- **Vision:** `assets/images/t1_count_3.png` (3 filled balls on clean dark background)
- **Audio:** `assets/audio/t1_beeps_3.wav` (3 clean mono 16-bit PCM beeps) + `assets/voice/<id>_v<idx>.wav` (multi-speaker 16 kHz mono PCM16 speech synthesized offline by `--fill-voice-v0a3` via Windows SAPI5 `System.Speech`, writing grounded records to `tier_<k>/voice.jsonl`). Future offline teachers (`llama-tts` / OuteTTS, local user-owned MP3 conversations, mic/webcam recordings) plug into the same `assets/voice/` + `voice.jsonl` contract once the active `v0.a.2` training run completes.
- **Spatial:** `assets/scenes/t1_spatial_3.json` + top-down PNG showing 3 entities

## 4. Dual-Pass Ingestion

- **Sentence extraction (`split_sentences`):** Respects `. ! ?`, closing quotes/brackets, common abbreviations (`Mr.`, `Dr.`, `e.g.`, `i.e.`, `etc.`), decimals, and ellipses.
- **Markup stripping:** Reuses `t13_grace_core::content_tag::{SplatContentTag, strip_to_basic_plain_text}` (including `decode_html_xml_entities`). Plain-text pass lands first; original tagged document lands in `T3`.
- **JSON leaf extraction (`json_string_leaves`):** Pure-Rust tolerant JSON walker extracts every string leaf with its JSON path (`$.items[0].name`) into `T1`/`T2` plain-text records *before* ingesting the whole JSON in `T3`.
- **Book text:** Split into sentences (`T1`), paragraphs (`T2`), and whole chapters/documents (`T3`), tagged with `literature_prose` so books are not mislabelled as T13 lore. (EPUB archive extraction is deferred with a placeholder TODO.)

## 5. Tier Scheduler (Trainer Integration — Next Phase)

- **Balanced sampling:** Within the active tier, sample uniformly across all 6 domains so no single domain dominates gradient updates.
- **Advancement rule:** Promote a domain from `Tk` to `Tk+1` when its rolling validation CE plateaus (`Δ < ε` over window `W`) **and** its tier probe set passes.
- **Replay:** Keep ~`15%` replay drawn from earlier completed tiers to prevent catastrophic forgetting.
- **Boundary triggers:** Tier transitions invoke the Clifford growth gate check and a consolidation micro-sleep pass.

## 6. Integration with `v0.a` / `v0.a.3` Systems

- **Clifford Growth Decision Gate:**
  - *Grow Length* (identity-initialized residual stage / rotor step, `α → 0`) when exit angular velocity stays high while multi-hop loss plateaus.
  - *Fork Before Widening* when routed token clusters are bimodal.
  - *Grow Width* (zero-init grade/blade promotion or anti-symmetric lane split) on unimodal clusters with high cross-blade residual covariance.
  - Two-window hysteresis + cooldown, two-speed triggers (faster for forking, stricter for widening), and shadow canary mutations.
- **Self-Organizing Lobes:** Promote co-resident Nano-Experts that repeatedly co-activate on the same Portolan cluster into a **Lobe** with a lightweight local Attention-SSM.
- **Tiredness-Triggered Micro-Sleep (Implemented in `v0.a.2`):** Composite VRAM/RAM/ecology pressure triggers `DREAMING_SLEEP` reconciliation at `>= 80%` with a 50-step minimum wake window and young-challenger protection.
- **Viewer & Internal Memory:** Add live decoded training-sample feed, counters for **shadow splats** and **pre-anchoring splats**, dynamic semantic-splat minting from the training corpus, and a **cold-stored GELE archive** (`GeleSplat` or companion store) for preserved deep thoughts.
- **Book Domain Tag:** Add `literature_prose` tag classification so book corpora stay distinct from `t13_lore_prose`.

## 7. Corpus Construction Plan & Output Layout

```text
<out_dir>/
  manifest.json
  tier_1/{language,math,programming,vision,audio,spatial}.jsonl
  tier_2/{language,math,programming,vision,audio,spatial}.jsonl
  tier_3/{language,math,programming,vision,audio,spatial}.jsonl
  tier_4/{language,math,programming,vision,audio,spatial}.jsonl
  assets/
    images/*.png
    audio/*.wav
    scenes/*.json
```

All user-owned books, MP3s, and video are processed **locally only** for Grace training.

## 8. Verification & Metrics

- **Per-tier probe sets:** Exact arithmetic, unit-tested code outputs, BFS shortest-path answers, and shape/count questions.
- **Per-domain CE:** Track validation CE separately for each of the 6 domains.
- **Cross-modal grounding retrieval:** Given any record in a `group_id` (e.g. `num_3`), measure top-k retrieval of its sibling modalities across the Portolan Atlas.
