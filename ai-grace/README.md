# `T13-Grace` Companion Workspace (`ai-grace/`)

This workspace lives on the isolated git branch **`feat/t13-grace-ai`** (worktree: `T13NarrativeGameEngine.worktrees/t13-grace-ai`) so `T13-Grace` development and offline Gemma 4 distillation can proceed independently without disturbing `feat/rust-wasm-hybrid` or the 14 zero-dependency `crates/t13-*-wasm` engine modules.

## Branch Isolation Policy
- **Training/AI branch:** `feat/t13-grace-ai` (`ai-grace/`).
- **Main engine branch:** `feat/rust-wasm-hybrid` (remains untouched until `T13-Grace` passes §8 verification gates in `docs/architecture/LOCAL_AI_COGNITIVE_SPECIFICATION.md`).
- **Zero external dependencies:** All crates in `ai-grace/` compile offline using only `std` / `core`.

## Crate Layout
| Crate | Responsibility |
|---|---|
| `t13-grace-algebra` | `Cl(4,0)` 4D Clifford multivectors, rotors, exact Lie `exp`/`log`/`slerp`, and Portolan Odometer v4 SWAR packing/tryte execution |
| `t13-grace-core` | 64 KiB zero-alloc `FibrePage`, `GelePacket`, `PCodeHeader`, DNGE Dual-Mode governor, `UTID` Universal Tokenizer, T13 `scopes.json` redaction & terminology gate |
| `t13-grace-memory` | `OmniVector256` bitwise XOR+popcount sweep, durable 4-CF tiered persistence, `Krait` Familiarizer (0.95 rulebook confidence), `Phasm` Ghost Splats & Verisimilitude |
| `t13-grace-shadow` | Blue-Green Shadow Brain, **Anchor Validation Firewall**, SLERP soft-merge (`gamma = 0.01`), swappable `BivectorDeltaPack`, deterministic Sleep Dreaming |
| `t13-grace-distill` | Offline Gemma 4 streaming GGUF/Safetensors parser, Stage 2a SSM Unwinder KL distillation loop & CLI |

## Quick Start & Turnkey Gemma 4 Distillation
```powershell
cd ai-grace
cargo test --workspace

# 1. Discover local Gemma 4 models in your Ollama store
.\scripts\run_gemma4_distill.ps1 -Mode discover

# 2. Prepare Stage 1 warm-start (bounded-memory UTID + Cl(4,0) block seeds) & T13 curriculum
.\scripts\run_gemma4_distill.ps1 -Mode prepare -Model e2b

# 3. Run Stage 2a distillation (dry-run offline, or omit -DryRun to query local Gemma 4 via Ollama)
.\scripts\run_gemma4_distill.ps1 -Mode distill -Model e2b -DryRun
.\scripts\run_gemma4_distill.ps1 -Mode full -Model e4b -MaxPrompts 32 -Steps 300
```
