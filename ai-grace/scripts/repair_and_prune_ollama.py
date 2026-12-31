#!/usr/bin/env python3
"""
repair_and_prune_ollama.py
Automated doctor for the local Ollama model store:
  1. --prune-confirmed-dead: immediately removes corrupt GGUFs & remote :cloud stubs.
  2. --diagnose-and-repair: waits cleanly for any active harvest_teacher_council.py
     process, re-probes every remaining suspect model at num_ctx=4096 (capturing
     Ollama 0.40 `thinking` traces and allowing 180s non-mmap cold loads), keeps
     healthy/repaired models, removes unrecoverable ones, pulls clean replacements,
     writes ollama_repair_report.json, and optionally resumes harvest_teacher_council.py.
"""

import argparse
import json
import os
import sqlite3
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "training"))
from host_safety import (
    apply_host_friendly_limits,
    can_safely_load_ollama_model,
    get_ollama_model_sizes_gb,
    is_python_script_running,
    verified_ollama_unload_all,
)

OLLAMA_BASE = "http://127.0.0.1:11434"
DEFAULT_OLLAMA_MODELS = Path(r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\ollamas")
COUNCIL_DIR = Path(
    r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\v09_teacher_council"
)
MANIFEST_PATH = COUNCIL_DIR / "council_manifest.json"
REPORT_PATH = COUNCIL_DIR / "ollama_repair_report.json"
HARVEST_SCRIPT = Path(
    r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\training\harvest_teacher_council.py"
)

CONFIRMED_DEAD_AND_CLOUD = [
    "hf.co/deepgrove/maple-preview-GGUF:latest",
    "hf.co/prism-ml/Ternary-Bonsai-27B-gguf:Q2_0",
    "glm-5.3:cloud",
    "gemma4:31b-cloud",
    "gemma4:cloud",
]

REPLACEMENTS = {
    "granite-code:latest": "granite3.3:2b",
    "zoecohn4/Ouro:latest": "qwen3:1.7b",
    "falcon3:3b": "granite3.3:2b",
}


def detect_ollama_models_dir() -> Path:
    db_path = Path.home() / "AppData" / "Local" / "Ollama" / "db.sqlite"
    if db_path.exists():
        try:
            conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
            row = conn.execute("SELECT value FROM settings WHERE key='models_dir'").fetchone()
            conn.close()
            if row and row[0]:
                p = Path(row[0])
                if p.exists():
                    return p
        except Exception:
            pass
    return DEFAULT_OLLAMA_MODELS


def ollama_env(models_dir: Path) -> dict:
    env = os.environ.copy()
    env["OLLAMA_MODELS"] = str(models_dir)
    return env


def list_installed(models_dir: Path) -> set[str]:
    res = subprocess.run(["ollama", "list"], capture_output=True, text=True, env=ollama_env(models_dir), timeout=30)
    names = set()
    for line in res.stdout.splitlines()[1:]:
        parts = line.split()
        if parts:
            names.add(parts[0])
    return names


def remove_model(model: str, models_dir: Path) -> tuple[bool, str]:
    res = subprocess.run(["ollama", "rm", model], capture_output=True, text=True, env=ollama_env(models_dir), timeout=60)
    out = (res.stdout + " " + res.stderr).strip()
    return res.returncode == 0, out[:200]


def pull_model(model: str, models_dir: Path) -> tuple[bool, str]:
    print(f"[PULL] ollama pull {model}", flush=True)
    res = subprocess.run(["ollama", "pull", model], capture_output=True, text=True, env=ollama_env(models_dir), timeout=1800)
    out = (res.stdout + " " + res.stderr).strip()
    return res.returncode == 0, out[-200:]


def probe_model(model: str, timeout: int = 3600) -> tuple[bool, str, float]:
    payload = {
        "model": model,
        "prompt": "Reply with one clear sentence explaining what a clock measures.",
        "stream": False,
        "keep_alive": 0,
        "options": {"num_ctx": 2048, "num_predict": 128, "num_thread": 6, "temperature": 0.4},
    }
    req = urllib.request.Request(
        f"{OLLAMA_BASE}/api/generate",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        return False, str(exc)[:180], round(time.time() - t0, 2)
    elapsed = round(time.time() - t0, 2)
    text = str(data.get("response", "")).strip()
    think = str(data.get("thinking", "")).strip()
    combined = (f"{think}\n{text}").strip()
    if len(combined) < 8:
        return False, "empty_or_too_short", elapsed
    uniq_ratio = len(set(combined)) / max(1, len(combined))
    if len(combined) > 32 and uniq_ratio < 0.08:
        return False, "degenerate_repetition", elapsed
    return True, ("ok_thinking" if (think and not text) else "ok"), elapsed


def is_harvester_running() -> bool:
    return is_python_script_running(r"(harvest_teacher_council|install_multimodal_teachers|train_grace_v09)\.py")


def wait_for_harvester(poll_sec: int = 15) -> None:
    while is_harvester_running():
        print(f"[WAIT] Existing harvest_teacher_council.py still running; rechecking in {poll_sec}s...", flush=True)
        time.sleep(poll_sec)
    print("[WAIT] No active harvest_teacher_council.py detected. Proceeding with doctor pass.", flush=True)


def prune_confirmed_dead(models_dir: Path) -> None:
    installed = list_installed(models_dir)
    print(f"=== Pruning Confirmed Corrupt GGUFs & Remote :cloud Stubs ({models_dir}) ===", flush=True)
    for model in CONFIRMED_DEAD_AND_CLOUD:
        if model not in installed:
            print(f"[SKIP] {model} not installed", flush=True)
            continue
        ok, msg = remove_model(model, models_dir)
        print(f"[{'RM_OK' if ok else 'RM_ERR'}] {model} :: {msg}", flush=True)


def diagnose_and_repair(models_dir: Path, resume_harvest: bool = False, max_model_gb: float = 10.5) -> None:
    COUNCIL_DIR.mkdir(parents=True, exist_ok=True)
    installed = list_installed(models_dir)
    sizes_gb = get_ollama_model_sizes_gb(ollama_base=OLLAMA_BASE)
    suspects: list[str] = []
    if MANIFEST_PATH.is_file():
        manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        for name, info in manifest.get("models", {}).items():
            if info.get("status") != "healthy" and info.get("family") == "ollama":
                if name in installed and name not in CONFIRMED_DEAD_AND_CLOUD:
                    suspects.append(name)
    for extra in ("zoecohn4/Ouro:latest", "hf.co/scpalmetto/Ouro-2.6B-Thinking-Fixed:Q4_K_M"):
        if extra in installed and extra not in suspects:
            suspects.append(extra)

    report = {
        "updated_unix": time.time(),
        "ollama_models_dir": str(models_dir),
        "repaired": {},
        "slow_kept": {},
        "skipped_commit_guard": {},
        "removed": {},
        "replaced": {},
    }
    print(f"\n=== Diagnosing {len(suspects)} Suspect Ollama Models at num_ctx=2048 (max_model_gb={max_model_gb:.1f}, verified unload) ===", flush=True)
    for model in suspects:
        verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
        safe_ok, safe_reason = can_safely_load_ollama_model(
            model, sizes_gb, hard_max_model_gb=max_model_gb, min_post_load_commit_gb=8.0
        )
        if not safe_ok:
            print(f"[SKIP_COMMIT_GUARD] {model}: {safe_reason}", flush=True)
            report["skipped_commit_guard"][model] = {"reason": safe_reason}
            REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
            continue
        ok, reason, sec = probe_model(model, timeout=3600)
        verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
        if ok:
            print(f"[REPAIRED] {model} ({reason}, {sec}s)", flush=True)
            report["repaired"][model] = {"reason": reason, "probe_sec": sec}
            continue
        rlow = reason.lower()
        if "timed out" in rlow or "timeout" in rlow:
            print(f"[SLOW_KEPT] {model} ({reason}, {sec}s) -> kept untouched (never deleting slow models)", flush=True)
            report["slow_kept"][model] = {"reason": reason, "probe_sec": sec}
            REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
            continue
        print(f"[DEAD]     {model} ({reason}, {sec}s) -> removing", flush=True)
        rm_ok, rm_msg = remove_model(model, models_dir)
        report["removed"][model] = {"probe_reason": reason, "rm_ok": rm_ok, "rm_msg": rm_msg}
        repl = REPLACEMENTS.get(model)
        if repl:
            installed = list_installed(models_dir)
            if repl not in installed:
                pull_ok, pull_msg = pull_model(repl, models_dir)
                if pull_ok:
                    r_ok, r_reason, r_sec = probe_model(repl, timeout=3600)
                    print(f"[REPLACED] {model} -> {repl} ({'OK' if r_ok else 'FAIL'}: {r_reason}, {r_sec}s)", flush=True)
                    report["replaced"][model] = {"replacement": repl, "healthy": r_ok, "reason": r_reason, "probe_sec": r_sec}
                else:
                    report["replaced"][model] = {"replacement": repl, "healthy": False, "reason": pull_msg}
        REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")

    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\nRepair report saved: {REPORT_PATH}", flush=True)
    print(f"Summary -> Repaired: {len(report['repaired'])} | Slow kept: {len(report['slow_kept'])} | Removed: {len(report['removed'])} | Replaced: {len(report['replaced'])}", flush=True)

    if resume_harvest:
        print("\n=== Launching Resumable Follow-Up Harvest + Stage B Critiques ===", flush=True)
        subprocess.run([sys.executable, "-u", str(HARVEST_SCRIPT), "--harvest", "--then-critique", "--from-doctor", "--max-model-gb", str(max_model_gb)], check=False)


def main() -> int:
    apply_host_friendly_limits(4)
    parser = argparse.ArgumentParser(description="Prune, diagnose, repair, and replace unhealthy Ollama models.")
    parser.add_argument("--prune-confirmed-dead", action="store_true")
    parser.add_argument("--diagnose-and-repair", action="store_true")
    parser.add_argument("--wait-for-harvester", action="store_true")
    parser.add_argument("--then-resume-harvest", action="store_true")
    parser.add_argument("--max-model-gb", type=float, default=10.5)
    args = parser.parse_args()

    models_dir = detect_ollama_models_dir()
    if args.prune_confirmed_dead:
        prune_confirmed_dead(models_dir)
    if args.diagnose_and_repair:
        if args.wait_for_harvester:
            wait_for_harvester()
        diagnose_and_repair(models_dir, resume_harvest=args.then_resume_harvest, max_model_gb=args.max_model_gb)
    return 0


if __name__ == "__main__":
    sys.exit(main())
