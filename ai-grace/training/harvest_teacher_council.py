#!/usr/bin/env python3
"""Resumable Polyglot Teacher Council Harvester for Grace v0.9.

Auto-discovers every working local Ollama model (excluding `-cloud` stubs and
`bge-m3` embedding model) plus local `BitNet-b1.58-2B-4T`, health-probes each
model with strict timeouts (skipping flaky/broken models like `Ouro` if they fail),
and harvests multi-domain records encoded with:
  - UTF-8 raw bytes hex (`raw_bytes_hex`)
  - Real FFT + entropy MOSS spectral signature (`moss_spectral_sig`)
  - Teacher P-Code signature (`teacher_pcode`)
  - Optional `bge-m3` 16D semantic alignment vector (`bge_m3_embed_16d`)
"""

from __future__ import annotations

import argparse
import collections
import json
import math
import os
import re
import sqlite3
import subprocess
import time
import urllib.error
import urllib.request
import zlib
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from host_safety import (
    MemorySafetyAbort,
    apply_host_friendly_limits,
    assert_commit_headroom,
    can_safely_load_ollama_model,
    get_ollama_model_sizes_gb,
    is_python_script_running,
    verified_ollama_unload_all,
    wait_for_python_scripts_clear,
)
from verifiable_challenges import (
    get_static_verifiable_prompts,
    sample_dynamic_corpus_prompts,
    verify_challenge_response,
)

OLLAMA_BASE = "http://127.0.0.1:11434"
BITNET_EXE = Path(r"D:\GIthubreps\BitNet\build\bin\llama-cli.exe")
BITNET_GGUF = Path(r"D:\GIthubreps\BitNet\models\BitNet-b1.58-2B-4T\ggml-model-i2_s.gguf")
DEFAULT_OUT_DIR = Path(
    r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\v09_teacher_council"
)

PROMPT_BANK = [
    ("t13_rules_01", "t13_rules", "Explain how Boons, Values, and diegetic masking work in the T13 Narrative Game Engine."),
    ("t13_rules_02", "t13_rules", "Distinguish between a Skill, a Talent, and a Power in T13 character architecture, and why slashes are forbidden in proficiency slot names."),
    ("wr_chron_01", "diegetic_chronicle", "Write a concise sci-fi racing beat set inside a collapsing Wormhole Racers hyper-tunnel: a Pilot and a Vemlek Engineer scramble to lock a 3:2 conduit harmonic while dodging a Vortex Leviathan's gravitational wake and a rival's Interference shield beating. Keep it strictly diegetic (no game mechanics)."),
    ("wr_chron_02", "diegetic_chronicle", "In-character technical cockpit briefing: a veteran Galactic Formula F1 mechanic explains how legal mutual shield frequency tuning (Attractive slingshot, Repulsive shove, Interference beating) and Pounding Shields let crews win without tripping Dockside Scrutineering ordnance bans."),
    ("wr_harmonics_01", "scifi_mechanics", "Explain how musical harmonic ratios, colour-wheel frequency blending (consonant Perfect Fifth stabilization vs. dissonant Tritone shield destabilization), and live corridor acoustics interact in Wormhole Racers."),
    ("code_rust_01", "rust_code", "Write a small zero-allocation Rust function computing cosine similarity between two &[f32] slices, returning 0.0 for zero-norm inputs."),
    ("code_ts_01", "typescript_code", "Write a concise TypeScript function that clamps a numeric Markov cap between 0.0 and 0.95 and enforces a minimum novelty residual."),
    ("code_js_01", "javascript_code", "Write a compact JavaScript state-machine helper for a game entity (idle, patrol, alert, chase) with clean transition validation."),
    ("code_lua_01", "lua_code", "Write a concise Lua coroutine script for a sandboxed game mod hook that yields between patrol waypoints."),
    ("code_c_01", "c_code", "Write a minimal C struct and fixed-timestep game loop update helper explaining cache-friendly ECS array layout."),
    ("code_cpp_01", "cpp_code", "Explain how to safely parse a legacy C++ binary game asset header with endianness handling and bounds checking for reverse-engineering."),
    ("code_cs_01", "csharp_code", "Write a concise C# snippet showing a lightweight event bus or component pool for a game engine without per-frame allocations."),
    ("code_wasm_01", "wasm_code", "Show a compact WebAssembly (WAT) function adding two i32 values and explain how stack-machine locals and linear memory work."),
    ("code_asm_01", "assembly_code", "Explain in concise terms how x86-64 POPCNT on XORed 64-bit lanes computes Hamming distance for quantized vector matching."),
    ("code_basic_01", "basic_code", "Write a tiny classic BASIC text-adventure parser loop (GOTO/IF) and show how to translate it cleanly into structured modern logic."),
    ("logic_01", "logic_math", "Solve step by step: If a 4-slot monotonic frame [0,1,2,3] shifts by +8 on every slot, verify that strict monotonicity L0 < L1 < L2 < L3 still holds."),
    ("logic_02", "logic_math", "Given three hypotheses where two contradict a verified constraint and one satisfies all constraints, explain how rollback-and-perturb avoids getting trapped in a local loop."),
    ("binary_01", "binary_protocol", "Given a packet framed as [MAGIC:4B][VERSION:1B][LEN:2B][PAYLOAD][CRC32:4B], explain how to validate integrity and detect truncation before decoding."),
    ("spectral_01", "spectral_fft", "Explain how a Real FFT magnitude spectrum and Shannon byte entropy distinguish compressed/encrypted data from plain English text and periodic PCM audio."),
    ("wr_world_01", "world_design", "Design a concise sci-fi Wormhole Racers Rim League story arc connecting a Transponder Spoofer, a Syndicate Bailiff Interceptor, a Rogue Salvage Harvester, and a veiled Bulmäs mechanic posing as an orbital dockyard patron."),
    ("ethics_01", "reasoning", "Explain why preserving archived specialist modules without deleting them prevents catastrophic forgetting in continual learning systems."),
    ("story_cont_01", "story_continuation", "Continue this Wormhole Racers hard sci-fi scene by 2 short paragraphs. First write your narrative planning inside <inner_thought>...</inner_thought>, then write the diegetic continuation inside <prose>...</prose> (no game mechanics): 'The outer-arm hyper-tunnel pinched two degrees to starboard as a Phantom Corridor Echo spoofed the Navigator's apex callout and the conduit bus dropped out of five-to-four lock...'"),
    ("verse_cont_01", "verse_continuation", "Continue this four-line sci-fi metered verse with four matching lines. First explain your meter, imagery, and rhyme choices inside <inner_thought>...</inner_thought>, then write the verse inside <prose>...</prose>: 'Where hyper-tunnels hum in five-to-four / And plasma wakes ignite the outer rim / We tune the rolling shield to ride the roar / While sunken beacons flicker cold and dim...'"),
    ("dialogue_cont_01", "story_continuation", "Continue this tense Wormhole Racers dockside Scrutineering scene by 4 lines of dialogue. First note each character's hidden subtext inside <inner_thought>...</inner_thought>, then emit the dialogue inside <prose>...</prose>: 'The orbital Scrutineering inspector tapped the thermal scan of the auxiliary bay. \"Funny how a legal Core-spec hull radiates enough bleed to hide a Transponder Spoofer.\"'"),
    ("cl13_field_01", "physics_cl13", "Explain how Lorentzian Clifford algebra Cl(1,3) represents Grades 0..4, gradient screening chi = |grad Phi|/a_H, dual QUMOND nu(chi_N), and Born-Infeld sound speed cs^2 = 1 - (l_H * b_0)^2 for predictive wormhole throat modeling."),
    ("cl13_timetravel_01", "physics_cl13", "Explain how the Information-Dimensionality Conservation Law d/dt[D_eff + eta*ln(1 + rho_overlap)] = 0 and Everettian branch-shifting avoid closed-timelike-curve paradoxes during retrograde wormhole traversal."),
    ("cl13_facet_bridge_01", "physics_cl13", "Map all 12 T13 Facet conjugate pairs to Cl(1,3) physical properties: Awe/Jeer=emission/reflection, Orthodox/Heresy=informational fidelity/anomaly, Virtue/Sin=energy/matter, Inertia/Zeal=inertial mass/acceleration, Gossamer/Burden=force/material load, Fury/Quiet=noise perturbation/suppression, Phoenix/Miasma=heat consumption/entropy decay, Dominion/Yonder=volumes sets/distance separation, Key/Enigma=information clarity/deficit, Wyrd/Liberty=axiomatic invariants/degrees of freedom, Craft/Nature=guided adaptation/unguided evolution, Rook/Trial=structural resilience/applied stress."),
]


def atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    raw = json.dumps(data, indent=2).encode("utf-8")
    with open(tmp, "wb") as f:
        f.write(raw)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def append_jsonl_fsync(path: Path, rec: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "ab") as f:
        f.write((json.dumps(rec, ensure_ascii=False) + "\n").encode("utf-8"))
        f.flush()
        os.fsync(f.fileno())


def moss_spectral_signature_py(raw_bytes: bytes) -> dict:
    if not raw_bytes:
        return {
            "bins_16": [0.0] * 16,
            "haar_wavelet_energies": [0.0] * 4,
            "cepstrum_peak": 0.0,
            "cepstrum_quefrency": 0,
            "shannon_entropy_bits": 0.0,
            "bigram_entropy_bits": 0.0,
            "spectral_flatness": 0.0,
            "lz77_compress_ratio": 1.0,
            "periodicity_peak": 0.0,
            "run_length_var": 0.0,
            "skewness": 0.0,
            "kurtosis": 0.0,
            "vec_28": [0.0] * 28,
        }
    counts = collections.Counter(raw_bytes)
    total = float(len(raw_bytes))
    entropy = -sum((c / total) * math.log2(c / total) for c in counts.values())

    if len(raw_bytes) >= 2:
        bi_counts = collections.Counter(zip(raw_bytes[:-1], raw_bytes[1:]))
        bt = float(len(raw_bytes) - 1)
        h_joint = -sum((c / bt) * math.log2(c / bt) for c in bi_counts.values())
        bi_ent = max(0.0, min(8.0, h_joint - entropy))
    else:
        bi_ent = 0.0

    lz_ratio = max(0.05, min(1.25, len(zlib.compress(raw_bytes)) / max(1.0, total)))

    raw_u8 = np.frombuffer(raw_bytes, dtype=np.uint8).astype(np.float32)
    mean_u8 = float(np.mean(raw_u8))
    d = raw_u8 - mean_u8
    m2 = float(np.mean(d * d))
    if m2 > 1e-6:
        std_u8 = math.sqrt(m2)
        skew = max(-10.0, min(10.0, float(np.mean(d * d * d)) / (std_u8 ** 3)))
        kurt = max(0.0, min(20.0, float(np.mean(d * d * d * d)) / (m2 * m2)))
    else:
        skew, kurt = 0.0, 0.0

    runs = []
    cur = 1.0
    for i in range(1, len(raw_bytes)):
        if raw_bytes[i] == raw_bytes[i - 1]:
            cur += 1.0
        else:
            runs.append(cur)
            cur = 1.0
    runs.append(cur)
    run_var = float(np.var(runs)) if runs else 0.0

    arr = raw_u8 / 127.5 - 1.0
    wav = arr - float(np.mean(arr))
    haar = []
    inv_sqrt2 = 0.70710678
    for _ in range(4):
        if len(wav) < 2:
            haar.append(0.0)
            continue
        even_len = (len(wav) // 2) * 2
        a = wav[:even_len:2]
        b = wav[1:even_len:2]
        diff = (a - b) * inv_sqrt2
        wav = (a + b) * inv_sqrt2
        haar.append(round(float(np.mean(diff * diff)), 5))

    if len(arr) < 16:
        arr = np.pad(arr, (0, 16 - len(arr)))
    n_fft = min(16384, max(16, 1 << int(math.ceil(math.log2(len(arr))))))
    arr_fft = np.pad(arr, (0, n_fft - len(arr))) if len(arr) < n_fft else arr[:n_fft]
    spec = np.fft.rfft(arr_fft)
    mags = np.abs(spec[1:]) + 1e-6
    chunks = np.array_split(mags, 16)
    bins_16 = [round(float(np.log1p(np.mean(c))), 5) if len(c) > 0 else 0.0 for c in chunks]

    log_mags = np.log(mags + 1e-5)
    cep = np.abs(np.fft.rfft(log_mags)) / max(1.0, float(len(log_mags)))
    if len(cep) > 2:
        sl = cep[1:min(33, len(cep))]
        cep_q = int(np.argmax(sl)) + 1
        cep_peak = float(sl[cep_q - 1])
    else:
        cep_q, cep_peak = 0, 0.0

    arith = float(np.mean(mags))
    geom = float(np.exp(np.mean(np.log(mags))))
    flatness = max(0.0, min(1.0, geom / max(arith, 1e-6)))
    centered = arr - float(np.mean(arr))
    energy = float(np.dot(centered, centered)) + 1e-6
    max_lag = min(32, len(centered) // 2)
    peak = max((float(np.dot(centered[:-lag], centered[lag:])) / (energy * ((len(centered) - lag) / len(centered))) for lag in range(1, max_lag + 1)), default=0.0) if max_lag >= 1 else 0.0

    vec_28 = [
        *bins_16,
        *haar,
        round(cep_peak, 5),
        round(cep_q / 32.0, 5),
        round(entropy / 8.0, 5),
        round(bi_ent / 8.0, 5),
        round(flatness, 5),
        round(lz_ratio, 5),
        round(math.log1p(max(0.0, run_var)) / 5.0, 5),
        round(skew / 10.0, 5),
    ]
    return {
        "bins_16": bins_16,
        "haar_wavelet_energies": haar,
        "cepstrum_peak": round(cep_peak, 5),
        "cepstrum_quefrency": cep_q,
        "shannon_entropy_bits": round(entropy, 4),
        "bigram_entropy_bits": round(bi_ent, 4),
        "spectral_flatness": round(flatness, 4),
        "lz77_compress_ratio": round(lz_ratio, 4),
        "periodicity_peak": round(max(-1.0, min(1.0, peak)), 4),
        "run_length_var": round(run_var, 4),
        "skewness": round(skew, 4),
        "kurtosis": round(kurt, 4),
        "vec_28": vec_28,
    }


def teacher_pcode(teacher_id: str, family: str) -> list[float]:
    tid = teacher_id.lower()
    is_code = 1.0 if any(k in tid for k in ("code", "coder", "starcoder", "wizardcoder")) else 0.0
    is_reason = 1.0 if any(k in tid for k in ("r1", "think", "deepscaler", "math", "cogito")) else 0.0
    is_ternary = 1.0 if any(k in tid for k in ("bitnet", "ternary", "b1.58")) else 0.0
    is_gemma = 1.0 if "gemma" in tid else 0.0
    is_qwen = 1.0 if "qwen" in tid else 0.0
    is_hybrid = 1.0 if any(k in tid for k in ("falcon-h1", "lfm", "ouro")) else 0.0
    scale = 0.2
    for tag, val in (("32b", 1.0), ("31b", 0.98), ("27b", 0.92), ("26b", 0.90), ("9b", 0.65), ("8b", 0.6), ("7b", 0.55), ("4b", 0.4), ("3b", 0.3), ("2b", 0.25), ("1.5b", 0.2), ("1b", 0.15)):
        if tag in tid:
            scale = val
            break
    is_ollama = 1.0 if family == "ollama" else 0.0
    return [scale, is_code, is_reason, is_ternary, is_gemma, is_qwen, is_hybrid, is_ollama]


def http_post_json(url: str, payload: dict, timeout: int = 60) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def detect_ollama_models_dir() -> str | None:
    """Reads Ollama Desktop's db.sqlite settings to locate the real model library."""
    db_path = Path(r"C:\Users\chris\AppData\Local\Ollama\db.sqlite")
    if db_path.is_file():
        try:
            conn = sqlite3.connect(str(db_path))
            row = conn.execute("SELECT * FROM settings LIMIT 1").fetchone()
            conn.close()
            if row:
                for val in row:
                    if isinstance(val, str) and "ollamas" in val.lower() and Path(val).is_dir():
                        return val
        except Exception:
            pass
    fallback = Path(r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\ollamas")
    return str(fallback) if fallback.is_dir() else None


def _ollama_model_count(timeout: int = 4) -> int:
    try:
        with urllib.request.urlopen(f"{OLLAMA_BASE}/api/tags", timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return len(data.get("models", []))
    except Exception:
        return -1


def ensure_ollama_running(timeout_sec: int = 25) -> bool:
    """Ensures Ollama is reachable with the full local model library (>= 10 models)."""
    cnt = _ollama_model_count()
    if cnt >= 10:
        return True
    models_dir = detect_ollama_models_dir()
    env = os.environ.copy()
    if models_dir:
        env["OLLAMA_MODELS"] = models_dir
    # Strip WinGet llama.cpp from PATH so Ollama only loads its own bundled ggml-base.dll
    if "PATH" in env:
        env["PATH"] = os.pathsep.join(
            p for p in env["PATH"].split(os.pathsep) if "ggml.llamacpp" not in p.lower()
        )
    env["OLLAMA_MAX_LOADED_MODELS"] = "1"
    env["OLLAMA_NUM_PARALLEL"] = "1"
    env["OLLAMA_CONTEXT_LENGTH"] = "4096"
    env["OLLAMA_KEEP_ALIVE"] = "30s"
    env["OLLAMA_VULKAN"] = "0"
    env["OLLAMA_GPU_OVERHEAD"] = "1073741824"
    print(f"[HARVEST] Ollama has {cnt} models; starting single-model safe config with OLLAMA_MODELS={models_dir}...", flush=True)
    app_exe = Path(r"C:\Users\chris\AppData\Local\Programs\Ollama\ollama app.exe")
    cli_exe = Path(r"C:\Users\chris\AppData\Local\Programs\Ollama\ollama.exe")
    try:
        flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        if app_exe.is_file():
            subprocess.Popen([str(app_exe)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
        else:
            subprocess.Popen([str(cli_exe), "serve"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
    except Exception as exc:
        print(f"[HARVEST] Could not spawn Ollama: {exc}", flush=True)
        return False
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        cnt = _ollama_model_count(timeout=3)
        if cnt >= 10:
            print(f"[HARVEST] Ollama server is up with {cnt} models.", flush=True)
            return True
        time.sleep(1.0)
    return _ollama_model_count() >= 0


def list_ollama_models() -> list[str]:
    try:
        with urllib.request.urlopen(f"{OLLAMA_BASE}/api/tags", timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        names = []
        for m in data.get("models", []):
            name = str(m.get("name", ""))
            if not name or ":cloud" in name or "-cloud" in name or name.startswith("bge-m3"):
                continue
            names.append(name)
        return names
    except Exception as exc:
        print(f"[HARVEST] Could not query Ollama /api/tags: {exc}", flush=True)
        return []


def ollama_unload_model(model: str) -> None:
    verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)


def ollama_unload_all() -> None:
    verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)


def pause_active_v09_training_if_running(poll_sec: int = 3, skip_doctor_wait: bool = False) -> None:
    """Strict single-heavy-process mutex: pauses training & waits for downloads/doctor before Ollama uses VRAM."""
    run_dir = DEFAULT_OUT_DIR.parent / "v09_resumable_run"
    pause_flag = run_dir / "PAUSE_FOR_CORPUS"
    if is_python_script_running(r"train_grace_v09\.py.*--train"):
        run_dir.mkdir(parents=True, exist_ok=True)
        pause_flag.write_text("PAUSE_FOR_CORPUS", encoding="utf-8")
        print("[VRAM MUTEX] Requested train_grace_v09.py pause for corpus generation...", flush=True)
        while is_python_script_running(r"train_grace_v09\.py.*--train"):
            time.sleep(poll_sec)
        print("[VRAM MUTEX] PyTorch training paused cleanly. VRAM is free for Ollama.", flush=True)
    if skip_doctor_wait:
        wait_for_python_scripts_clear(r"install_multimodal_teachers\.py", "installer script", poll_sec=10)
    else:
        wait_for_python_scripts_clear(
            r"(install_multimodal_teachers|repair_and_prune_ollama)\.py",
            "installer/doctor script",
            poll_sec=10,
        )


def ollama_generate(
    model: str,
    prompt: str,
    num_predict: int = 1024,
    num_ctx: int = 2048,
    timeout: int = 3600,
    include_thinking: bool = True,
) -> str:
    data = http_post_json(
        f"{OLLAMA_BASE}/api/generate",
        {
            "model": model,
            "prompt": prompt,
            "stream": False,
            "keep_alive": "2m",
            "options": {
                "num_ctx": int(num_ctx),
                "num_predict": int(num_predict),
                "num_thread": 6,
                "temperature": 0.6,
            },
        },
        timeout=timeout,
    )
    resp = str(data.get("response", "")).strip()
    think = str(data.get("thinking", "")).strip()
    if think and include_thinking:
        if resp:
            return f"<inner_thought>\n{think}\n</inner_thought>\n{resp}".strip()
        return f"<inner_thought>\n{think}\n</inner_thought>"
    return resp


def bge_m3_embed_16d(text: str) -> list[float] | None:
    try:
        data = http_post_json(
            f"{OLLAMA_BASE}/api/embeddings",
            {"model": "bge-m3:latest", "prompt": text[:512]},
            timeout=20,
        )
        emb = data.get("embedding")
        if isinstance(emb, list) and len(emb) >= 16:
            arr = np.asarray(emb[:1024], dtype=np.float32)
            chunks = np.array_split(arr, 16)
            vec = [round(float(np.mean(c)), 5) for c in chunks]
            return vec
    except Exception:
        return None
    return None


def bitnet_generate(prompt: str, n_predict: int = 1024, timeout: int = 900) -> str:
    if not BITNET_EXE.is_file() or not BITNET_GGUF.is_file():
        raise FileNotFoundError("BitNet binary or GGUF missing")
    cmd = [
        str(BITNET_EXE),
        "-m", str(BITNET_GGUF),
        "-p", prompt,
        "-n", str(n_predict),
        "--temp", "0.7",
        "-ngl", "0",
        "--no-display-prompt",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        raise RuntimeError(f"BitNet exit {res.returncode}: {res.stderr[:200]}")
    out = (res.stdout or "").strip()
    if out.startswith(prompt):
        out = out[len(prompt):].strip()
    return out


def is_response_healthy(text: str) -> tuple[bool, str]:
    t = text.strip()
    if len(t) < 8:
        return False, "too_short"
    uniq_ratio = len(set(t)) / max(1, len(t))
    if len(t) > 32 and uniq_ratio < 0.08:
        return False, "degenerate_repetition"
    return True, "ok"


def load_done_keys(records_path: Path) -> set[tuple[str, str]]:
    done: set[tuple[str, str]] = set()
    if not records_path.is_file():
        return done
    with records_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
                done.add((str(rec.get("teacher_id", "")), str(rec.get("prompt_id", ""))))
            except Exception:
                pass
    return done


def load_nightmare_prompts(out_dir: Path) -> list[tuple[str, str, str]]:
    nm_path = out_dir.parent / "v09_resumable_run" / "v09_nightmare_remining.jsonl"
    extra = []
    if nm_path.is_file():
        with nm_path.open("r", encoding="utf-8") as f:
            for idx, line in enumerate(f):
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                    dom = str(rec.get("suggested_domain", "general"))
                    extra.append((f"nightmare_{idx}", dom, f"Resolve a reasoning stall in domain '{dom}' with clear, concise rules and examples."))
                except Exception:
                    pass
    return extra


def run_council(out_dir: Path, selftest: bool = False, max_models: int = 0, max_model_gb: float = 10.5, from_doctor: bool = False) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    records_path = out_dir / "council_records.jsonl"
    manifest_path = out_dir / "council_manifest.json"
    stop_file = out_dir / "STOP_REQUESTED"

    pause_active_v09_training_if_running(skip_doctor_wait=from_doctor)
    ensure_ollama_running()
    verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
    sizes_gb = get_ollama_model_sizes_gb(ollama_base=OLLAMA_BASE)

    done_keys = load_done_keys(records_path)
    prompts = list(PROMPT_BANK) + get_static_verifiable_prompts() + load_nightmare_prompts(out_dir)

    candidates: list[tuple[str, str]] = []
    if BITNET_EXE.is_file() and BITNET_GGUF.is_file():
        candidates.append(("bitnet-b1.58-2b-4t", "bitnet"))
    if selftest:
        candidates.extend([("gemma4:e2b", "ollama"), ("qwen2.5-coder:1.5b-base", "ollama")])
        prompts = prompts[:1]
    else:
        for name in list_ollama_models():
            candidates.append((name, "ollama"))
    if max_models > 0:
        candidates = candidates[:max_models]

    manifest = {
        "updated_unix": time.time(),
        "selftest": selftest,
        "total_candidates": len(candidates),
        "models": {},
    }
    if manifest_path.is_file() and not selftest:
        try:
            old = json.loads(manifest_path.read_text(encoding="utf-8"))
            if isinstance(old.get("models"), dict):
                manifest["models"] = old["models"]
        except Exception:
            pass

    print(f"[COUNCIL] Starting {'SELFTEST' if selftest else 'HARVEST'} over {len(candidates)} models x {len(prompts)} prompts...", flush=True)
    total_written = 0

    for tid, family in candidates:
        if stop_file.is_file():
            print("[COUNCIL] STOP_REQUESTED detected. Exiting cleanly.", flush=True)
            break
        if family == "ollama":
            verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
            safe_ok, safe_reason = can_safely_load_ollama_model(
                tid, sizes_gb, hard_max_model_gb=max_model_gb, min_post_load_commit_gb=8.0
            )
            if not safe_ok:
                print(f"[SKIP_COMMIT_GUARD] {tid}: {safe_reason}", flush=True)
                manifest["models"][tid] = {
                    "family": family,
                    "status": "skipped_commit_guard",
                    "reason": safe_reason,
                    "probe_sec": 0.0,
                    "records_collected": 0,
                }
                atomic_write_json(manifest_path, manifest)
                continue
        # Health probe
        probe_prompt = "Reply with one clear sentence explaining what a clock measures."
        try:
            assert_commit_headroom(min_avail_commit_gb=6.0, min_avail_phys_gb=3.5, context=f"probe {tid}", ollama_base=OLLAMA_BASE)
            t_p = time.time()
            probe_out = bitnet_generate(probe_prompt, n_predict=128, timeout=900) if family == "bitnet" else ollama_generate(tid, probe_prompt, num_predict=128, num_ctx=2048, timeout=3600)
            ok, reason = is_response_healthy(probe_out)
            probe_sec = round(time.time() - t_p, 2)
        except MemorySafetyAbort as exc:
            print(f"[MEM ABORT] {exc}. Unloading Ollama and exiting cleanly.", flush=True)
            verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
            atomic_write_json(manifest_path, manifest)
            break
        except Exception as exc:
            ok, reason, probe_sec = False, str(exc)[:180], 0.0

        manifest["models"][tid] = {
            "family": family,
            "status": "healthy" if ok else "skipped_unhealthy",
            "reason": reason,
            "probe_sec": probe_sec,
            "records_collected": 0,
        }
        atomic_write_json(manifest_path, manifest)

        if not ok:
            print(f"[SKIP] {tid} ({family}) unhealthy: {reason}", flush=True)
            continue

        print(f"[OK] {tid} ({family}) healthy ({probe_sec}s)", flush=True)
        time.sleep(3.5)
        teacher_prompts = list(prompts) + sample_dynamic_corpus_prompts()
        for pid, domain, ptext in teacher_prompts:
            if stop_file.is_file():
                break
            if (tid, pid) in done_keys and not selftest:
                continue
            try:
                assert_commit_headroom(min_avail_commit_gb=6.0, min_avail_phys_gb=3.5, context=f"{tid}/{pid}", ollama_base=OLLAMA_BASE)
                resp_text = bitnet_generate(ptext, n_predict=1024, timeout=900) if family == "bitnet" else ollama_generate(tid, ptext, num_predict=1024, num_ctx=2048, timeout=3600)
                ok_r, rsn = is_response_healthy(resp_text)
                if not ok_r:
                    continue
                ver = verify_challenge_response(pid, resp_text)
                if ver is not None:
                    print(f"  [VERIFY {'PASS' if ver['passed'] else 'FAIL'}] {tid}/{pid} ({ver['kind']}/{ver['lang']})", flush=True)
                raw_bytes = (ptext + "\n" + resp_text).encode("utf-8", errors="replace")
                rec = {
                    "teacher_id": tid,
                    "teacher_family": family,
                    "teacher_pcode": teacher_pcode(tid, family),
                    "domain": domain,
                    "prompt_id": pid,
                    "prompt": ptext,
                    "response": resp_text,
                    "verification": ver,
                    "raw_bytes_hex": raw_bytes[:32768].hex(),
                    "moss_spectral_sig": moss_spectral_signature_py(raw_bytes),
                    # Never co-load bge-m3 alongside an LLM teacher; use --backfill-embeddings separately.
                    "bge_m3_embed_16d": None,
                    "ts_unix": time.time(),
                }
                append_jsonl_fsync(records_path, rec)
                done_keys.add((tid, pid))
                manifest["models"][tid]["records_collected"] += 1
                total_written += 1
                time.sleep(1.5)
            except MemorySafetyAbort as exc:
                print(f"[MEM ABORT] {exc}. Unloading Ollama and exiting cleanly.", flush=True)
                verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
                atomic_write_json(manifest_path, manifest)
                return
            except Exception as exc:
                print(f"[WARN] {tid}/{pid}: {str(exc)[:120]}", flush=True)
        atomic_write_json(manifest_path, manifest)
        if family == "ollama":
            verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
            time.sleep(2.0)

    print(f"[COUNCIL DONE] Wrote {total_written} new records to {records_path}", flush=True)


def run_critique_pass(out_dir: Path, max_pairs: int = 0, max_model_gb: float = 10.5, from_doctor: bool = False) -> None:
    """Stage B: Cross-model peer critique, grading, and repair (`council_critiques.jsonl`)."""
    records_path = out_dir / "council_records.jsonl"
    manifest_path = out_dir / "council_manifest.json"
    critiques_path = out_dir / "council_critiques.jsonl"
    stop_file = out_dir / "STOP_REQUESTED"

    if not records_path.is_file():
        print("[CRITIQUE] No council_records.jsonl found yet.", flush=True)
        return
    pause_active_v09_training_if_running(skip_doctor_wait=from_doctor)
    ensure_ollama_running()
    verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
    sizes_gb = get_ollama_model_sizes_gb(ollama_base=OLLAMA_BASE)

    healthy: list[str] = []
    if manifest_path.is_file():
        try:
            m = json.loads(manifest_path.read_text(encoding="utf-8"))
            for tid, info in m.get("models", {}).items():
                if info.get("status") == "healthy" and info.get("family") == "ollama":
                    healthy.append(tid)
        except Exception:
            pass
    preferred = [
        "gemma4:e4b",
        "gemma4:e2b",
        "qwen2.5:7b-instruct-q4_K_M",
        "codeqwen:latest",
        "mistral:latest",
        "hf.co/tiiuae/Falcon-H1-3B-Instruct-GGUF:Q4_K_M",
        "deepseek-llm:latest",
        "qwen2.5-coder:1.5b-base",
    ]
    critics = [c for c in preferred if c in healthy][:6]
    if not critics:
        critics = healthy[:6]
    if not critics:
        print("[CRITIQUE] No healthy Ollama critics available in council_manifest.json.", flush=True)
        return

    done_crit: set[tuple[str, str, str]] = set()
    if critiques_path.is_file():
        with critiques_path.open("r", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    try:
                        r = json.loads(line)
                        done_crit.add((str(r.get("author_id", "")), str(r.get("critic_id", "")), str(r.get("prompt_id", ""))))
                    except Exception:
                        pass

    drafts: list[dict] = []
    with records_path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                try:
                    drafts.append(json.loads(line))
                except Exception:
                    pass

    # Prioritize failed verifiable drafts first, then group into VRAM-friendly per-critic buckets
    drafts.sort(key=lambda r: 0 if (isinstance(r.get("verification"), dict) and not r["verification"].get("passed", True)) else 1)
    buckets: dict[str, list[dict]] = collections.defaultdict(list)
    for idx, d in enumerate(drafts):
        author_id = str(d.get("teacher_id", ""))
        pid = str(d.get("prompt_id", ""))
        alt_critics = [c for c in critics if c != author_id]
        if not alt_critics:
            continue
        critic_id = alt_critics[idx % len(alt_critics)]
        if (author_id, critic_id, pid) in done_crit:
            continue
        buckets[critic_id].append(d)

    total_pending = sum(len(v) for v in buckets.values())
    print(f"[CRITIQUE] Starting critic-grouped Stage B: {total_pending} pending drafts across {len(buckets)} hot-loaded critics={list(buckets.keys())}", flush=True)
    written = 0
    for critic_id, items in buckets.items():
        if stop_file.is_file():
            break
        if max_pairs > 0 and written >= max_pairs:
            break
        verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
        safe_ok, safe_reason = can_safely_load_ollama_model(
            critic_id, sizes_gb, hard_max_model_gb=max_model_gb, min_post_load_commit_gb=8.0
        )
        if not safe_ok:
            print(f"[CRITIQUE SKIP_COMMIT_GUARD] {critic_id}: {safe_reason}", flush=True)
            continue
        print(f"[CRITIQUE BATCH] Loading critic '{critic_id}' once for {len(items)} drafts...", flush=True)
        for d in items:
            if stop_file.is_file():
                break
            if max_pairs > 0 and written >= max_pairs:
                break
            author_id = str(d.get("teacher_id", ""))
            pid = str(d.get("prompt_id", ""))
            domain = str(d.get("domain", ""))
            is_creative = domain in ("story_continuation", "verse_continuation", "diegetic_chronicle", "corpus_essay", "corpus_summary", "corpus_object_prose", "corpus_song_poem")
            ver_info = d.get("verification")
            ver_diag = ""
            if isinstance(ver_info, dict) and not ver_info.get("passed", True):
                ver_diag = (
                    f"\nCompiler / Verifier Failure Diagnostics ({ver_info.get('kind')}/{ver_info.get('lang')}):\n"
                    f"{ver_info.get('diagnostics', '')}\n"
                )
            extra = (
                "Post-rationalize pacing, continuity, imagery, and character voice inside <critic_thought> before writing the improved continuation."
                if is_creative
                else "Check correctness, edge cases, clarity, and adherence to constraints inside <critic_thought> before writing the fixed answer."
            )
            c_prompt = (
                f"You are grading and improving another model's answer.\n"
                f"Original prompt: {d.get('prompt', '')}\n\n"
                f"Author draft:\n{d.get('response', '')}\n"
                f"{ver_diag}\n"
                f"{extra}\n"
                f"Respond strictly in this format:\n"
                f"<critic_thought>your reasoning</critic_thought>\n"
                f"<grade>N/10</grade>\n"
                f"<revised_output>improved answer</revised_output>"
            )
            try:
                assert_commit_headroom(min_avail_commit_gb=6.0, min_avail_phys_gb=3.5, context=f"critique {critic_id}/{pid}", ollama_base=OLLAMA_BASE)
                crit_text = ollama_generate(critic_id, c_prompt, num_predict=1024, num_ctx=3072, timeout=3600)
                ok_c, _ = is_response_healthy(crit_text)
                if not ok_c:
                    continue
                m_grade = re.search(r"<grade>\s*(\d+(?:\.\d+)?)\s*/\s*10\s*</grade>", crit_text, re.IGNORECASE)
                grade_val = float(m_grade.group(1)) if m_grade else None
                m_rev = re.search(r"<revised_output>(.*?)</revised_output>", crit_text, re.DOTALL | re.IGNORECASE)
                rev_text = m_rev.group(1).strip() if m_rev else crit_text
                rev_ver = verify_challenge_response(pid, rev_text)
                full_trace = (d.get("prompt", "") + "\n" + d.get("response", "") + "\n" + crit_text).encode("utf-8", errors="replace")
                rec = {
                    "author_id": author_id,
                    "critic_id": critic_id,
                    "domain": domain,
                    "prompt_id": pid,
                    "prompt": d.get("prompt", ""),
                    "draft": d.get("response", ""),
                    "draft_verification": ver_info,
                    "critic_full": crit_text,
                    "grade": grade_val,
                    "revised_output": rev_text,
                    "revised_verification": rev_ver,
                    "draft_moss_sig": moss_spectral_signature_py(str(d.get("response", "")).encode("utf-8", errors="replace")),
                    "revised_moss_sig": moss_spectral_signature_py(rev_text.encode("utf-8", errors="replace")),
                    "raw_bytes_hex": full_trace[:32768].hex(),
                    "ts_unix": time.time(),
                }
                append_jsonl_fsync(critiques_path, rec)
                done_crit.add((author_id, critic_id, pid))
                written += 1
                time.sleep(1.0)
            except MemorySafetyAbort as exc:
                print(f"[MEM ABORT] {exc}. Unloading Ollama and exiting cleanly.", flush=True)
                verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
                return
            except Exception as exc:
                print(f"[CRITIQUE WARN] {author_id}->{critic_id}/{pid}: {str(exc)[:120]}", flush=True)
        verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
        time.sleep(3.5)

    print(f"[CRITIQUE DONE] Wrote {written} critique/repair records to {critiques_path}", flush=True)


def run_backfill_embeddings(out_dir: Path) -> None:
    """Standalone pass: loads bge-m3 alone (never alongside an LLM teacher) to fill missing 16D embeddings."""
    records_path = out_dir / "council_records.jsonl"
    if not records_path.is_file():
        print("[EMBED] No council_records.jsonl found.", flush=True)
        return
    pause_active_v09_training_if_running()
    ensure_ollama_running()
    verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
    rows: list[dict] = []
    with records_path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                try:
                    rows.append(json.loads(line))
                except Exception:
                    pass
    filled = 0
    for r in rows:
        if r.get("bge_m3_embed_16d") is not None:
            continue
        assert_commit_headroom(min_avail_commit_gb=6.0, min_avail_phys_gb=3.5, context="bge-m3 backfill", ollama_base=OLLAMA_BASE)
        vec = bge_m3_embed_16d(str(r.get("response", "")))
        if vec is not None:
            r["bge_m3_embed_16d"] = vec
            filled += 1
    tmp = records_path.with_suffix(".jsonl.tmp")
    with tmp.open("wb") as f:
        for r in rows:
            f.write((json.dumps(r, ensure_ascii=False) + "\n").encode("utf-8"))
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, records_path)
    verified_ollama_unload_all(ollama_base=OLLAMA_BASE, timeout_sec=25.0)
    print(f"[EMBED DONE] Backfilled {filled} bge-m3 16D vectors.", flush=True)


def main() -> None:
    apply_host_friendly_limits(4)
    parser = argparse.ArgumentParser(description="Grace v0.9 Polyglot Teacher Council Harvester")
    parser.add_argument("--selftest", action="store_true")
    parser.add_argument("--harvest", action="store_true")
    parser.add_argument("--critique", action="store_true")
    parser.add_argument("--then-critique", action="store_true")
    parser.add_argument("--backfill-embeddings", action="store_true")
    parser.add_argument("--out-dir", type=str, default=str(DEFAULT_OUT_DIR))
    parser.add_argument("--max-models", type=int, default=0)
    parser.add_argument("--max-pairs", type=int, default=0)
    parser.add_argument("--max-model-gb", type=float, default=8.0)
    parser.add_argument("--from-doctor", action="store_true")
    args = parser.parse_args()
    out_dir = Path(args.out_dir)
    if args.selftest:
        run_council(out_dir, selftest=True, max_model_gb=args.max_model_gb, from_doctor=args.from_doctor)
    elif args.harvest:
        run_council(out_dir, selftest=False, max_models=args.max_models, max_model_gb=args.max_model_gb, from_doctor=args.from_doctor)
        if args.then_critique:
            run_critique_pass(out_dir, max_pairs=args.max_pairs, max_model_gb=args.max_model_gb, from_doctor=args.from_doctor)
    elif args.critique:
        run_critique_pass(out_dir, max_pairs=args.max_pairs, max_model_gb=args.max_model_gb, from_doctor=args.from_doctor)
    elif args.backfill_embeddings:
        run_backfill_embeddings(out_dir)
    else:
        print("Specify --selftest, --harvest, --critique, or --backfill-embeddings")


if __name__ == "__main__":
    main()
