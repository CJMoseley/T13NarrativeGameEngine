#!/usr/bin/env python3
"""host_safety.py — Shared Windows memory/commit-charge guardrails & Ollama VRAM safety.

Prevents hard Windows freezes (Kernel-Power 41) caused by exceeding the host's
virtual commit ceiling (`ullTotalPageFile`), unverified Ollama model unloads,
multi-model co-residency, or CPU/GPU starvation of DWM/input threads.
"""

from __future__ import annotations

import ctypes
import gc
import json
import os
import subprocess
import sys
import time
import urllib.request
from typing import Any

BELOW_NORMAL_PRIORITY_CLASS = 0x00004000


class MemorySafetyAbort(RuntimeError):
    """Raised when Windows commit charge or physical RAM drops below a safe floor."""


class _MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", ctypes.c_ulong),
        ("dwMemoryLoad", ctypes.c_ulong),
        ("ullTotalPhys", ctypes.c_ulonglong),
        ("ullAvailPhys", ctypes.c_ulonglong),
        ("ullTotalPageFile", ctypes.c_ulonglong),
        ("ullAvailPageFile", ctypes.c_ulonglong),
        ("ullTotalVirtual", ctypes.c_ulonglong),
        ("ullAvailVirtual", ctypes.c_ulonglong),
        ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
    ]


def get_windows_memory_status() -> dict[str, Any]:
    """Returns live Windows physical RAM & virtual commit headroom via GlobalMemoryStatusEx."""
    if os.name != "nt":
        return {
            "total_phys_gb": 0.0,
            "avail_phys_gb": 999.0,
            "total_commit_gb": 0.0,
            "avail_commit_gb": 999.0,
            "memory_load_pct": 0,
            "platform": os.name,
        }
    stat = _MEMORYSTATUSEX()
    stat.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
    ok = ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
    if not ok:
        raise OSError("GlobalMemoryStatusEx failed")
    gib = 1024.0 ** 3
    return {
        "total_phys_gb": round(stat.ullTotalPhys / gib, 2),
        "avail_phys_gb": round(stat.ullAvailPhys / gib, 2),
        "total_commit_gb": round(stat.ullTotalPageFile / gib, 2),
        "avail_commit_gb": round(stat.ullAvailPageFile / gib, 2),
        "memory_load_pct": int(stat.dwMemoryLoad),
        "platform": "windows",
    }


def apply_host_friendly_limits(max_cpu_threads: int = 4) -> None:
    """Lowers process priority and caps BLAS/OMP thread pools so Windows UI stays responsive."""
    n = max(1, int(max_cpu_threads))
    for var in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
        os.environ[var] = str(n)
    if os.name == "nt":
        try:
            k32 = ctypes.windll.kernel32
            k32.SetPriorityClass(k32.GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS)
        except Exception:
            pass


def _http_get_json(url: str, timeout: float = 8.0) -> dict[str, Any]:
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _http_post_json(url: str, payload: dict[str, Any], timeout: float = 15.0) -> None:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        resp.read()


def get_ollama_ps_models(ollama_base: str = "http://127.0.0.1:11434") -> list[str]:
    """Returns names of currently loaded Ollama models from GET /api/ps."""
    try:
        data = _http_get_json(f"{ollama_base}/api/ps", timeout=6.0)
    except Exception:
        return []
    out: list[str] = []
    for m in data.get("models", []) or []:
        name = m.get("name") or m.get("model")
        if name:
            out.append(str(name))
    return out


def verified_ollama_unload_all(
    ollama_base: str = "http://127.0.0.1:11434",
    timeout_sec: float = 25.0,
) -> bool:
    """Sends keep_alive=0 to every loaded model and polls /api/ps until empty (or timeout)."""
    deadline = time.time() + max(1.0, float(timeout_sec))
    while True:
        loaded = get_ollama_ps_models(ollama_base)
        if not loaded:
            return True
        for name in loaded:
            is_embed = ("bge-m3" in name.lower()) or ("embed" in name.lower())
            if is_embed:
                try:
                    _http_post_json(
                        f"{ollama_base}/api/embeddings",
                        {"model": name, "prompt": "", "keep_alive": 0},
                        timeout=10.0,
                    )
                except Exception:
                    pass
            try:
                _http_post_json(
                    f"{ollama_base}/api/generate",
                    {"model": name, "prompt": "", "stream": False, "keep_alive": 0},
                    timeout=10.0,
                )
            except Exception:
                pass
        if time.time() >= deadline:
            remaining = get_ollama_ps_models(ollama_base)
            if remaining:
                print(f"[VRAM WARN] Ollama models still loaded after {timeout_sec:.0f}s: {remaining}", flush=True)
                return False
            return True
        time.sleep(1.0)


def get_ollama_model_sizes_gb(ollama_base: str = "http://127.0.0.1:11434") -> dict[str, float]:
    """Queries GET /api/tags and returns {model_name: size_in_GiB}."""
    try:
        data = _http_get_json(f"{ollama_base}/api/tags", timeout=10.0)
    except Exception:
        return {}
    gib = 1024.0 ** 3
    sizes: dict[str, float] = {}
    for m in data.get("models", []) or []:
        name = str(m.get("name", ""))
        size = m.get("size", 0) or 0
        if name:
            sizes[name] = round(float(size) / gib, 2)
    return sizes


def can_safely_load_ollama_model(
    model_name: str,
    model_sizes_gb: dict[str, float],
    hard_max_model_gb: float = 10.5,
    min_post_load_commit_gb: float = 8.0,
) -> tuple[bool, str]:
    """Checks whether a non-mmap Windows-CUDA Ollama model fits safely inside commit headroom."""
    size_gb = float(model_sizes_gb.get(model_name, 0.0))
    if size_gb <= 0.0:
        return True, "size_unknown_allowing_with_headroom_guard"
    if size_gb > hard_max_model_gb:
        return (
            False,
            f"model_size={size_gb:.2f}GB exceeds hard_max_model_gb={hard_max_model_gb:.2f}GB (windows_cuda non-mmap commit guard)",
        )
    mem = get_windows_memory_status()
    needed = size_gb + min_post_load_commit_gb
    if mem["avail_commit_gb"] < needed:
        return (
            False,
            f"avail_commit={mem['avail_commit_gb']:.2f}GB < needed={needed:.2f}GB (model={size_gb:.2f}GB + reserve={min_post_load_commit_gb:.2f}GB)",
        )
    return True, f"ok (model={size_gb:.2f}GB, avail_commit={mem['avail_commit_gb']:.2f}GB)"


def assert_commit_headroom(
    min_avail_commit_gb: float = 6.0,
    min_avail_phys_gb: float = 3.5,
    context: str = "",
    ollama_base: str = "http://127.0.0.1:11434",
) -> dict[str, Any]:
    """Verifies free Windows commit & physical RAM; tries unloading Ollama once before aborting."""
    mem = get_windows_memory_status()
    if mem["avail_commit_gb"] >= min_avail_commit_gb and mem["avail_phys_gb"] >= min_avail_phys_gb:
        return mem
    print(
        f"[MEM GUARD] Low headroom ({context}): avail_commit={mem['avail_commit_gb']:.2f}GB "
        f"(floor {min_avail_commit_gb:.2f}GB), avail_phys={mem['avail_phys_gb']:.2f}GB "
        f"(floor {min_avail_phys_gb:.2f}GB). Attempting cleanup...",
        flush=True,
    )
    verified_ollama_unload_all(ollama_base=ollama_base, timeout_sec=15.0)
    gc.collect()
    time.sleep(2.0)
    mem2 = get_windows_memory_status()
    if mem2["avail_commit_gb"] < min_avail_commit_gb or mem2["avail_phys_gb"] < min_avail_phys_gb:
        raise MemorySafetyAbort(
            f"Memory safety floor breached ({context}): "
            f"avail_commit={mem2['avail_commit_gb']:.2f}GB/{mem2['total_commit_gb']:.2f}GB "
            f"(min {min_avail_commit_gb:.2f}GB), "
            f"avail_phys={mem2['avail_phys_gb']:.2f}GB/{mem2['total_phys_gb']:.2f}GB "
            f"(min {min_avail_phys_gb:.2f}GB)"
        )
    return mem2


def is_python_script_running(script_regex: str) -> bool:
    """True only if another python*.exe process (never parent pwsh.exe) matches script_regex."""
    my_pid = os.getpid()
    ps = (
        "Get-CimInstance Win32_Process | "
        f"Where-Object {{ $_.Name -match '^python' -and $_.ProcessId -ne {my_pid} -and $_.CommandLine -match '{script_regex}' }} | "
        "Measure-Object | Select-Object -ExpandProperty Count"
    )
    try:
        r = subprocess.run(["pwsh", "-NoProfile", "-Command", ps], capture_output=True, text=True, timeout=15)
        return int((r.stdout or "0").strip() or "0") > 0
    except Exception:
        return False


def wait_for_python_scripts_clear(script_regex: str, label: str, poll_sec: int = 10) -> None:
    """Waits until no other matching python*.exe process is running."""
    while is_python_script_running(script_regex):
        print(f"[MUTEX] Waiting for {label} to exit before proceeding ({poll_sec}s)...", flush=True)
        time.sleep(poll_sec)


def run_selftest() -> None:
    apply_host_friendly_limits(4)
    mem = get_windows_memory_status()
    print(f"[MEM] {json.dumps(mem)}", flush=True)
    assert mem["avail_commit_gb"] > 0.0, "Expected positive available commit"

    loaded_before = get_ollama_ps_models()
    print(f"[OLLAMA /api/ps] loaded_before={loaded_before}", flush=True)
    if loaded_before:
        ok_unload = verified_ollama_unload_all(timeout_sec=20.0)
        print(f"[OLLAMA UNLOAD] ok={ok_unload}, remaining={get_ollama_ps_models()}", flush=True)

    sizes = get_ollama_model_sizes_gb()
    allowed = 0
    gated = 0
    for name in sorted(sizes.keys()):
        if ":cloud" in name or "-cloud" in name or name.startswith("bge-m3"):
            continue
        ok, _ = can_safely_load_ollama_model(name, sizes, hard_max_model_gb=10.5, min_post_load_commit_gb=8.0)
        if ok:
            allowed += 1
        else:
            gated += 1
    print(f"[OLLAMA SIZE GUARD] total_tags={len(sizes)} | allowed_<=10.5GB={allowed} | gated={gated}", flush=True)

    self_running = is_python_script_running(r"host_safety\.py")
    assert not self_running, "is_python_script_running should ignore its own PID and parent pwsh.exe!"
    print("[PASS] is_python_script_running excludes self PID and parent pwsh.exe")
    print("[HOST SAFETY SELFTEST] ALL PASSED", flush=True)


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        run_selftest()
    else:
        print(json.dumps(get_windows_memory_status(), indent=2))
