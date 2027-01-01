# `ai-grace/` — T13-GRACE 0.b.1 (*Geometric Relational Algebraic Cognitive Engine*) Workspace

Runtime is pure Rust and dependency-light; the offline distillation/curriculum crate additionally uses the Rust `zip` package for EPUB ingestion. The workspace is kept isolated from `crates/t13-*-wasm`.
See [docs/guides/GraceAIGuide.md](../docs/guides/GraceAIGuide.md) and [docs/architecture/LOCAL_AI_COGNITIVE_SPECIFICATION.md](../docs/architecture/LOCAL_AI_COGNITIVE_SPECIFICATION.md).

## Crates (8)
| Crate | Purpose |
|---|---|
| `t13-grace-algebra` | `Cl(4,0)` simple & double 4D rotors, Portolan Odometer v4 SWAR, canonical 2-bit ternary packing (`00=0, 01=+1, 10=-1`) |
| `t13-grace-core` | 64 KiB `FibrePage`, `GelePacket`, `UTID`, DNGE Dual-Mode, bounded sigmoid tax, fixed STDP, `SliceCrossoverMeta`, `scopes.json` |
| `t13-grace-store` | 7-CF pure-Rust LSM, v5 `T13BNDL1` provenance/model-stack metadata, `.awb` `ColdVault`, paging & GitHub preflight audit |
| `t13-grace-memory` | Multi-model 4D Portolan hyperstack, provenance, scoped edges, cross-model Semantic bindings, polarity/affine/velocity/warp/GELE splats, and verifier-safe selection |
| `t13-grace-shadow` | Blue-Green CPU `ShadowBrain`, `AnchorValidationFirewall`, SLERP (`γ=0.01`), `BivectorDeltaPack`, `Xoshiro256**` Sleep Dreaming |
| `t13-grace-kernels` | `CliffordBankSoA` `[16][C]`, Clifford RoPE, reversible rotors, grade-norm SiLU, KAN B-splines, `NACTE`, `KraitDirector`, fail-closed `Nodens`, `UVT`, `CanonicalPortolanProjector` |
| `t13-grace-coda` | Checkpoint loader, reusable checkpoint-splat extraction, model-stack bridge projection, Portolan grounding, GELE loading/ingestion, guide verifier, and JEPA/offload runtime |
| `t13-grace-distill` | Offline GGUF/Safetensors reader, EPUB + multimodal curriculum ingestion, checkpoint-to-splat extraction, v5 canonical atlas build, GELE library indexing, teacher caches, and verification |

## Directory Layout
- `crates/` — 8 pure-Rust crates (zero external crates.io deps by default).
- `training/train_grace_cuda.py` — Offline RTX 4060 PyTorch CUDA trainer (multi-teacher KL + JEPA + VICReg + Shared-Portolan relational + Grassmann simplicity + paged `T13GCKP2` export).
- `scripts/run_gemma4_distill.ps1` — PowerShell orchestrator (`-Mode discover|update|prepare|distill|full`, `-AllModels`, `-UpdateModels`, `-TrainCuda`, `-PackTernary`).
- `config/distill.toml` — Local Ollama directory, hardware VRAM budget, and GitHub paging ceilings.
- `models/` — **Git-tracked**, GitHub-safe paged artifacts (`<= 24 MiB/page`, zero Git LFS, zero HuggingFace).
- `distill_out/` & `target/` — **Gitignored** local caches and build artifacts.

## Common Commands
```powershell
# Test all 8 Rust crates
cargo test --manifest-path ai-grace/Cargo.toml --workspace

# Update all unique local Gemma 4 models, cache top-64 logprobs, train on CUDA & export paged T13GCKP2
pwsh -NoProfile -ExecutionPolicy Bypass -File ai-grace/scripts/run_gemma4_distill.ps1 `
  -Mode full -AllModels -UpdateModels -Teacher llamacpp -TrainCuda -TernarySte -PackTernary

# Verify paged checkpoint & run GitHub preflight audit (<= 32 MiB/file, <= 800 MiB total)
ai-grace/target/release/t13-grace-distill.exe --verify-checkpoint ai-grace/models/t13-grace-gemma4-all-stage6
ai-grace/target/release/t13-grace-distill.exe --build-portolan-atlas ai-grace/distill_out/t13_curriculum.jsonl ai-grace/models/t13-grace-gemma4-all-stage6 ai-grace/distill_out/portolan_lsm ai-grace/models/t13-canonical-atlas --page-size-mib 24 --max-code-splats 2500
ai-grace/target/release/t13-grace-distill.exe --audit-github ai-grace --max-file-mib 32 --max-total-mib 800
```

The checked-in Grace 0.b.1 atlas advertises its version in `atlas_index.json`.
Its v5 bundle stores 25,989+ typed records, explicit source/model provenance,
checkpoint-derived velocity/warp/boundary records, 20,576 scoped edges, and
GELE references for the local portable library. See
[SPEC_GRACE_V0B1.md](../docs/architecture/SPEC_GRACE_V0B1.md).
