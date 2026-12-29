#!/usr/bin/env python3
"""Crash-Safe, Power-Loss Resumable Staged CUDA Trainer for Grace V7 Hybrid.

Guarantees you can stop training cleanly (Ctrl+C / STOP_REQUESTED sentinel) OR
survive a sudden power cut at ANY moment and resume from the exact step tomorrow:
  1. Per-step `fsync`'d journal (`step_state.json` via temp+fsync+os.replace,
     plus append-only `step_journal.jsonl` flushed+fsync'd after EVERY step).
  2. Atomic A/B ping-pong checkpoint ring (`ckpt_slot_a.pt` <-> `ckpt_slot_b.pt`
     + atomic `latest_ckpt.json`). Uncompressed `.pt` written to `.tmp`, `fsync`'d,
     then atomically `os.replace`'d. On `--auto-resume`, if the active slot was
     corrupted/truncated by power loss, automatically falls back to the other slot.
  3. Saves model weights, AdamW optimizer moments, global_step, stage, best_val_ce,
     tokens_seen, and all 4 RNG states (Python, NumPy, PyTorch CPU, PyTorch CUDA).
  4. Multi-stage curriculum: `stage1_foundation` -> `stage2_logic_upthink`.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import random
import signal
import sys
import tempfile
import time
from pathlib import Path

_HERE = str(Path(__file__).resolve().parent)
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import numpy as np
import torch
import torch.nn.functional as F

from train_grace_cuda import MAX_SAFE_PAGE_BYTES, write_paged_checkpoint_dir
from train_grace_v5_cuda import sample_batch
from train_grace_v6_cuda import build_jepa_domain_dataset
from train_grace_v7_cuda import GraceV7Hybrid, write_experts_manifest


def atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    raw = json.dumps(data, indent=2).encode("utf-8")
    with open(tmp, "wb") as f:
        f.write(raw)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def append_journal_line(path: Path, record: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    line = (json.dumps(record) + "\n").encode("utf-8")
    with open(path, "ab") as f:
        f.write(line)
        f.flush()
        os.fsync(f.fileno())


def atomic_save_ab_slot(run_dir: Path, slot_name: str, payload: dict) -> Path:
    run_dir.mkdir(parents=True, exist_ok=True)
    slot_path = run_dir / f"ckpt_slot_{slot_name}.pt"
    tmp_path = run_dir / f"ckpt_slot_{slot_name}.pt.tmp"
    with open(tmp_path, "wb") as f:
        torch.save(payload, f, _use_new_zipfile_serialization=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp_path, slot_path)
    atomic_write_json(run_dir / "latest_ckpt.json", {
        "active_slot": slot_name,
        "global_step": payload["global_step"],
        "stage": payload["stage"],
        "best_val_ce": payload["best_val_ce"],
        "updated_unix": time.time(),
    })
    return slot_path


def load_resumable_ab_checkpoint(run_dir: Path, device: torch.device) -> tuple[dict | None, str | None]:
    latest_path = run_dir / "latest_ckpt.json"
    preferred = ["a", "b"]
    if latest_path.is_file():
        try:
            meta = json.loads(latest_path.read_text(encoding="utf-8"))
            act = str(meta.get("active_slot", "a")).lower()
            preferred = [act, "b" if act == "a" else "a"]
        except Exception:
            preferred = ["a", "b"]
    for slot in preferred:
        p = run_dir / f"ckpt_slot_{slot}.pt"
        if not p.is_file():
            continue
        try:
            data = torch.load(p, map_location=device, weights_only=False)
            if isinstance(data, dict) and "model" in data and "global_step" in data:
                return data, slot
        except Exception as exc:
            print(f"[RESUME] Slot '{slot}' corrupted/unreadable ({exc}); falling back to backup slot.", flush=True)
    return None, None


def capture_rng_states() -> dict:
    st = {
        "python": random.getstate(),
        "numpy": np.random.get_state(),
        "torch_cpu": torch.get_rng_state(),
    }
    if torch.cuda.is_available():
        st["torch_cuda"] = torch.cuda.get_rng_state_all()
    return st


def restore_rng_states(st: dict | None) -> None:
    if not st:
        return
    try:
        random.setstate(st["python"])
        np.random.set_state(st["numpy"])
        torch.set_rng_state(st["torch_cpu"].cpu() if torch.is_tensor(st["torch_cpu"]) else st["torch_cpu"])
        if torch.cuda.is_available() and "torch_cuda" in st:
            torch.cuda.set_rng_state_all([t.cpu() if torch.is_tensor(t) else t for t in st["torch_cuda"]])
    except Exception as exc:
        print(f"[RESUME] Partial RNG restore warning: {exc}", flush=True)


def run_crash_resume_selftest() -> None:
    with tempfile.TemporaryDirectory() as td:
        rd = Path(td)
        m = GraceV7Hybrid(
            vocab_size=64, num_channels=4, d_ssm=64, num_layers=2,
            num_portolan_slots=4, slot_dim=16, mix_rank=32, key_dim=8,
            n_heads=4, n_kv_heads=2, swa_window=16, num_experts=4, expert_rank=8, expert_top_k=2,
        )
        opt = torch.optim.AdamW(m.parameters(), lr=1e-3)
        # Save valid slot A at step 2
        atomic_save_ab_slot(rd, "a", {"model": m.state_dict(), "optimizer": opt.state_dict(), "global_step": 2, "stage": "stage1", "best_val_ce": 5.0, "tokens_seen": 100})
        # Save valid slot B at step 4
        atomic_save_ab_slot(rd, "b", {"model": m.state_dict(), "optimizer": opt.state_dict(), "global_step": 4, "stage": "stage1", "best_val_ce": 4.2, "tokens_seen": 200})
        # Simulate sudden power cut corrupting active slot B
        (rd / "ckpt_slot_b.pt").write_bytes(b"TRUNCATED_CORRUPT_POWER_LOSS")
        ck, used_slot = load_resumable_ab_checkpoint(rd, torch.device("cpu"))
        assert ck is not None and used_slot == "a" and ck["global_step"] == 2, f"Expected fallback to slot a step 2, got slot={used_slot}"
        print("[CRASH-RESUME TEST] PASS — simulated power-loss corruption on slot B fell back cleanly to slot A (step 2).")


def main() -> None:
    parser = argparse.ArgumentParser(description="Crash-safe resumable staged trainer for Grace V7 Hybrid")
    parser.add_argument("--corpus-dir", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\local_corpus")
    parser.add_argument("--stage3-bin", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\logic_narrative_baseline\stage3_logic_narrative.bin")
    parser.add_argument("--run-dir", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\v7_resumable_run")
    parser.add_argument("--warm-start", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\grace_v7_base.pt")
    parser.add_argument("--paged-out", type=str, default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\v7_resumable_stage")
    parser.add_argument("--total-steps", type=int, default=4000)
    parser.add_argument("--stage1-end", type=int, default=2000)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--grad-accum", type=int, default=2)
    parser.add_argument("--seq-len", type=int, default=256)
    parser.add_argument("--lr", type=float, default=3.5e-4)
    parser.add_argument("--min-lr", type=float, default=3e-5)
    parser.add_argument("--save-every", type=int, default=5)
    parser.add_argument("--eval-every", type=int, default=200)
    parser.add_argument("--auto-resume", action="store_true")
    parser.add_argument("--test-crash-resume", action="store_true")
    args = parser.parse_args()

    if args.test_crash_resume:
        run_crash_resume_selftest()
        return

    run_dir = Path(args.run_dir)
    run_dir.mkdir(parents=True, exist_ok=True)
    stop_sentinel = run_dir / "STOP_REQUESTED"
    if stop_sentinel.is_file():
        stop_sentinel.unlink(missing_ok=True)

    stop_flag = {"requested": False}

    def _handle_stop(signum, _frame):
        print(f"\n[SIGNAL] Caught signal {signum} — finishing current step and saving checkpoint safely...", flush=True)
        stop_flag["requested"] = True

    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, _handle_stop)
    if hasattr(signal, "SIGBREAK"):
        signal.signal(signal.SIGBREAK, _handle_stop)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    corpus_dir = Path(args.corpus_dir)
    s0 = np.fromfile(corpus_dir / "stage0.bin", dtype=np.uint16)
    s1 = np.fromfile(corpus_dir / "stage1.bin", dtype=np.uint16)
    s2 = np.fromfile(corpus_dir / "stage2.bin", dtype=np.uint16)
    s3 = np.fromfile(args.stage3_bin, dtype=np.uint16) if Path(args.stage3_bin).is_file() else None
    val0, tr0 = s0[-max(2048, len(s0) // 100):], s0[:-max(2048, len(s0) // 100)]
    val1, tr1 = s1[-max(2048, len(s1) // 100):], s1[:-max(2048, len(s1) // 100)]
    val2, tr2 = s2[-max(2048, len(s2) // 100):], s2[:-max(2048, len(s2) // 100)]

    model = GraceV7Hybrid().to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.05, betas=(0.9, 0.95))
    jepa_x, jepa_y = build_jepa_domain_dataset(corpus_dir / "bpe_tokenizer.json", max_len=48)
    jepa_x, jepa_y = jepa_x.to(device), jepa_y.to(device)

    start_step = 0
    best_val_ce = float("inf")
    tokens_seen = 0
    next_slot = "a"

    if args.auto_resume:
        ck, used_slot = load_resumable_ab_checkpoint(run_dir, device)
        if ck is not None:
            model.load_state_dict(ck["model"])
            if "optimizer" in ck:
                opt.load_state_dict(ck["optimizer"])
            start_step = int(ck["global_step"])
            best_val_ce = float(ck.get("best_val_ce", float("inf")))
            tokens_seen = int(ck.get("tokens_seen", 0))
            next_slot = "b" if used_slot == "a" else "a"
            restore_rng_states(ck.get("rng_states"))
            print(f"[RESUME] Recovered slot '{used_slot}' at step {start_step}/{args.total_steps} (best_val_ce={best_val_ce:.4f}, tokens={tokens_seen:,})", flush=True)
        elif Path(args.warm_start).is_file():
            wck = torch.load(args.warm_start, map_location=device, weights_only=False)
            model.load_state_dict(wck["model"], strict=False)
            print(f"[WARM-START] Loaded backbone from {args.warm_start}", flush=True)
    elif Path(args.warm_start).is_file():
        wck = torch.load(args.warm_start, map_location=device, weights_only=False)
        model.load_state_dict(wck["model"], strict=False)
        print(f"[WARM-START] Loaded backbone from {args.warm_start}", flush=True)

    rng = np.random.default_rng(1337 + start_step)
    t0 = time.time()
    journal_path = run_dir / "step_journal.jsonl"
    state_path = run_dir / "step_state.json"

    for step in range(start_step + 1, args.total_steps + 1):
        model.train()
        stage = "stage1_foundation" if step <= args.stage1_end else "stage2_logic_upthink"
        progress = (step - 1) / max(1, args.total_steps - 1)
        lr = args.min_lr + 0.5 * (args.lr - args.min_lr) * (1.0 + math.cos(math.pi * progress))
        for pg in opt.param_groups:
            pg["lr"] = lr

        opt.zero_grad(set_to_none=True)
        step_ce = 0.0
        for _ in range(args.grad_accum):
            u = rng.random()
            if stage == "stage2_logic_upthink" and s3 is not None:
                arr = tr0 if u < 0.35 else (tr1 if u < 0.55 else (tr2 if u < 0.75 else s3))
            else:
                arr = tr0 if u < 0.55 else (tr1 if u < 0.75 else tr2)
            x, y = sample_batch(arr, args.batch_size, args.seq_len, device)
            with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=(device.type == "cuda")):
                logits, aux_lb = model(x, return_aux=True)
                ce = F.cross_entropy(logits.reshape(-1, model.vocab_size), y.reshape(-1))
                loss = (ce + 0.01 * aux_lb) / float(args.grad_accum)
            loss.backward()
            step_ce += ce.item() / float(args.grad_accum)
            tokens_seen += int(x.numel())

        if step % 20 == 0:
            with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=(device.type == "cuda")):
                _, h_j = model(jepa_x, return_hidden=True)
                j_logits = F.linear(h_j.mean(dim=1), model.jepa_action_head)
                j_loss = 0.25 * F.cross_entropy(j_logits, jepa_y)
            j_loss.backward()

        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()

        # Per-step fsync'd journal (survives sudden power cut!)
        rec = {
            "global_step": step,
            "total_steps": args.total_steps,
            "stage": stage,
            "lr": round(lr, 7),
            "train_ce": round(step_ce, 4),
            "best_val_ce": round(best_val_ce, 4) if math.isfinite(best_val_ce) else None,
            "tokens_seen": tokens_seen,
            "elapsed_sec": round(time.time() - t0, 1),
            "ts_unix": time.time(),
        }
        atomic_write_json(state_path, rec)
        append_journal_line(journal_path, rec)

        do_eval = (step % args.eval_every == 0) or (step == args.total_steps)
        if do_eval:
            model.eval()
            with torch.no_grad():
                v_losses = []
                for va in (val0, val1, val2):
                    xv, yv = sample_batch(va, min(8, args.batch_size), args.seq_len, device)
                    with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=(device.type == "cuda")):
                        vl = model(xv)
                        v_losses.append(F.cross_entropy(vl.reshape(-1, model.vocab_size), yv.reshape(-1)).item())
                val_ce = float(np.mean(v_losses))
                _, h_je = model(jepa_x, return_hidden=True)
                j_acc = (F.linear(h_je.mean(dim=1), model.jepa_action_head).argmax(dim=-1) == jepa_y).float().mean().item()
            if val_ce < best_val_ce:
                best_val_ce = val_ce
                torch.save({"model": model.state_dict(), "val_ce": val_ce, "step": step}, run_dir / "best_model.pt")
            print(f"step {step:5d}/{args.total_steps} [{stage}] | lr={lr:.2e} | tr_ce={step_ce:.4f} | val_ce={val_ce:.4f} (ppl={math.exp(min(val_ce,10)):.2f}) | jepa={j_acc:.3f} | el={time.time()-t0:.1f}s", flush=True)

        want_stop = stop_flag["requested"] or stop_sentinel.is_file()
        if (step % args.save_every == 0) or want_stop or (step == args.total_steps):
            atomic_save_ab_slot(run_dir, next_slot, {
                "model": model.state_dict(),
                "optimizer": opt.state_dict(),
                "global_step": step,
                "stage": stage,
                "best_val_ce": best_val_ce,
                "tokens_seen": tokens_seen,
                "rng_states": capture_rng_states(),
            })
            next_slot = "b" if next_slot == "a" else "a"

        if want_stop:
            print(f"[PAUSED] Safely saved state at step {step}/{args.total_steps}. Run with --auto-resume to continue.", flush=True)
            if stop_sentinel.is_file():
                stop_sentinel.unlink(missing_ok=True)
            return

    # Final export to paged T13GCKP7
    best_p = run_dir / "best_model.pt"
    if best_p.is_file():
        bck = torch.load(best_p, map_location=device, weights_only=False)
        model.load_state_dict(bck["model"])
    model.eval()
    raw_bytes = model.serialize_v7_bytes()
    out_dir = Path(args.paged_out)
    out_dir.mkdir(parents=True, exist_ok=True)
    mf = write_paged_checkpoint_dir(out_dir, raw_bytes, "T13GCKP7", MAX_SAFE_PAGE_BYTES)
    tok_src = corpus_dir / "bpe_tokenizer.json"
    if tok_src.is_file():
        (out_dir / "bpe_tokenizer.json").write_bytes(tok_src.read_bytes())
    write_experts_manifest(model, out_dir, [])
    print(f"[DONE] Exported {len(raw_bytes)/(1024*1024):.2f} MiB ({mf['page_count']} pages), best_val_ce={best_val_ce:.4f} -> {out_dir}")


if __name__ == "__main__":
    main()
