# `ai-grace/` — T13-GRACE (*Geometric Relational Algebraic Cognitive Engine*) Workspace

Pure-Rust, zero-external-dependency companion workspace for **`T13-Grace`** (kept isolated from `crates/t13-*-wasm`).  
See [docs/guides/GraceAIGuide.md](../docs/guides/GraceAIGuide.md) and [docs/architecture/LOCAL_AI_COGNITIVE_SPECIFICATION.md](../docs/architecture/LOCAL_AI_COGNITIVE_SPECIFICATION.md).

## Crates (8)
| Crate | Purpose |
|---|---|
| `t13-grace-algebra` | `Cl(4,0)` simple & double 4D rotors, Portolan Odometer v4 SWAR, canonical 2-bit ternary packing (`00=0, 01=+1, 10=-1`) |
| `t13-grace-core` | 64 KiB `FibrePage`, `GelePacket`, `UTID`, DNGE Dual-Mode, bounded sigmoid tax, fixed STDP, `SliceCrossoverMeta`, `scopes.json` |
| `t13-grace-store` | 7-CF pure-Rust LSM (`WAL+CRC32+Bloom+SSTable`), NTFS-safe keys, `.awb` `ColdVault`, `T13BNDL1` bundles, `T13GRACE_PAGED_V1` paging & GitHub preflight audit |
| `t13-grace-memory` | Stacked 4D Portolan Atlas, 48-byte 6-ring `CascadingReferentPyramid`, polymorphic `StructuralSplat`s, `FamiliarizerIndex`, `VerisimilitudeMatrix` |
| `t13-grace-shadow` | Blue-Green CPU `ShadowBrain`, `AnchorValidationFirewall`, SLERP (`γ=0.01`), `BivectorDeltaPack`, `Xoshiro256**` Sleep Dreaming |
| `t13-grace-kernels` | `CliffordBankSoA` `[16][C]`, Clifford RoPE, reversible rotors, grade-norm SiLU, KAN B-splines, `NACTE`, `KraitDirector`, fail-closed `Nodens`, `UVT`, `CanonicalPortolanProjector` |
| `t13-grace-coda` | `T13GCKP1`–`T13GCKP6` checkpoint loader (single-file or paged: V6 **Blended Precision `FP32+BF16+INT8`** 3-Axis Unbounded Hierarchical Portolan Meta-Attention SSM + precomputed static rotors & ring-buffer `conv_buf` + multi-threaded CPU decode up to **`771.84 tok/s`**, `0%` GPU), Portolan Metric/Void conditioning, embodied `CliffordJepaPredictor` (`SensorComputeTier` 0..3), and zero-trust verifiable `offload` anti-cheat |
| `t13-grace-distill` | Offline streaming GGUF/Safetensors reader, 3-domain T13 curriculum builder, Ollama & `llama.cpp` teacher caches, `--verify-checkpoint`, `--package-paged`, `--export-canonical-atlas`, `--audit-github` |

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
ai-grace/target/release/t13-grace-distill.exe --verify-checkpoint ai-grace/models/t13-grace-gemma4-all-stage2a
ai-grace/target/release/t13-grace-distill.exe --build-portolan-atlas ai-grace/distill_out/t13_curriculum.jsonl ai-grace/models/t13-grace-gemma4-all-stage2a ai-grace/distill_out/portolan_lsm ai-grace/models/t13-canonical-atlas --page-size-mib 24 --max-code-splats 2500
ai-grace/target/release/t13-grace-distill.exe --audit-github ai-grace --max-file-mib 32 --max-total-mib 800
```
