#!/usr/bin/env python3
"""
install_multimodal_teachers.py
Resumable offline installer & auditor for Grace's Multi-Teacher Multimodal Council.

Stores all standalone teacher weights outside git in:
  D:\\comfy\\grace_offline_teachers\\
Pulls Ollama vision/video & 3D mesh teachers into the real 57-model Ollama store:
  D:\\comfy\\ComfyUI_windows_portable\\ComfyUI\\models\\ollamas
Writes audit inventory JSON to:
  ai-grace/distill_out/multimodal_teachers_manifest.json (git-ignored)
"""

import argparse
import json
import os
import random
import sqlite3
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "training"))
from host_safety import apply_host_friendly_limits, is_python_script_running

TEACHERS_ROOT = Path(r"D:\comfy\grace_offline_teachers")
DEFAULT_OLLAMA_MODELS = Path(r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\ollamas")
MANIFEST_PATH = Path(
    r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\multimodal_teachers_manifest.json"
)

PREEXISTING_CHECKS = [
    ("hunyuan3d-v2-mv-turbo", "3d", r"C:\Users\chris\ComfyUI\models\checkpoints\hunyuan3d-dit-v2-mv-turbo_fp16.safetensors"),
    ("triposr", "3d", r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\checkpoints\TripoSR.ckpt"),
    ("stable-zero123", "3d", r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\checkpoints\stable_zero123.ckpt"),
    ("stable-zero123-c", "3d", r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\checkpoints\stable_zero123_c.ckpt"),
    ("stable-audio-open-oobleck", "codec", r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\audio_checkpoints\model.safetensors"),
    ("mc-skin-diffusion", "vision", r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\diffusers\mc_skin_diffusion.safetensors"),
    ("clip-vision-bigg", "vision", r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\clip_vision\clip_vision_g.safetensors"),
    ("sam-vit-b-encoder", "vision", r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\rembg\sam_vit_b_01ec64.encoder.onnx"),
    ("u2net-cloth-seg", "vision", r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\rembg\u2net_cloth_seg.onnx"),
    ("sdxl-turbo-fp16", "vision", r"D:\comfy\ComfyUI_windows_portable\ComfyUI\models\checkpoints\sd_xl_turbo_1.0_fp16.safetensors"),
]

STANDALONE_TARGETS = {
    # --- Kokoro-82M (StyleTTS2 + ISTFTNet, 54 voices) ---
    "kokoro-v1.0.onnx": ("tts_kokoro", "tts_kokoro/kokoro-v1.0.onnx", 100_000_000),
    "kokoro-voices-v1.0.bin": ("tts_kokoro", "tts_kokoro/voices-v1.0.bin", 10_000_000),
    # --- Piper VITS Multi-Speaker (904 LibriTTS + UK/US high) ---
    "piper-libritts-r-medium": ("tts_piper", "tts_piper/en_US-libritts_r-medium.onnx", 20_000_000),
    "piper-cori-high": ("tts_piper", "tts_piper/en_GB-cori-high.onnx", 20_000_000),
    "piper-ryan-high": ("tts_piper", "tts_piper/en_US-ryan-high.onnx", 20_000_000),
    # --- Multi-Speaker Diarization ---
    "pyannote-seg-3.0": ("diarization", "diarization/sherpa-onnx-pyannote-segmentation-3-0/model.onnx", 1_000_000),
    "wespeaker-resnet34": ("diarization", "diarization/wespeaker_en_voxceleb_resnet34_LM.onnx", 10_000_000),
    "3dspeaker-eres2net": ("diarization", "diarization/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx", 10_000_000),
    # --- Whisper ASR Council ---
    "whisper-base-en": ("asr_whisper", "asr_whisper/ggml-base.en.bin", 50_000_000),
    "whisper-small": ("asr_whisper", "asr_whisper/ggml-small.bin", 200_000_000),
    "faster-whisper-small": ("asr_whisper", "asr_whisper/faster-whisper-small/model.bin", 200_000_000),
    # --- Neural Audio Codecs & 4-Stem Demixer ---
    "snac-24khz": ("codecs", "codecs/snac_24khz/pytorch_model.bin", 20_000_000),
    "kyutai-mimi": ("codecs", "codecs/kyutai_mimi/model.safetensors", 100_000_000),
    "htdemucs-stems": ("demucs", "demucs/htdemucs_ft_vocals_stems.th", 50_000_000),
    # --- Speech-LLM GGUFs ---
    "outetts-1.0-1b-q8": ("tts_speech_llm", "tts_speech_llm/Llama-OuteTTS-1.0-1B-Q8_0.gguf", 500_000_000),
    "orpheus-3b-ft-q8": ("tts_speech_llm", "tts_speech_llm/orpheus-3b-0.1-ft-Q8_0.gguf", 1_000_000_000),
}

OLLAMA_TARGETS = [
    "moondream:latest",
    "qwen2.5vl:3b",
    "minicpm-v:8b",
    "hf.co/bartowski/LLaMA-Mesh-GGUF:Q6_K",
]

SPECIALIST_TARGETS = {
    "poseidon-b": ("neural_sim", "neural_sim/poseidon_b/model.safetensors", 50_000_000),
    "fno-mhd-64": ("neural_sim", "neural_sim/fno_mhd_64/model.safetensors", 1_000_000),
    "fno-gray-scott": ("neural_sim", "neural_sim/fno_gray_scott/model.safetensors", 1_000_000),
    "vjepa2-vitl": ("neural_sim", "neural_sim/vjepa2_vitl/model.safetensors", 100_000_000),
    "unirig-skeleton": ("rigging_3d", "rigging_3d/unirig/skeleton/articulation-xl_quantization_256/model.ckpt", 10_000_000),
    "unirig-skin": ("rigging_3d", "rigging_3d/unirig/skin/articulation-xl/model.ckpt", 10_000_000),
    "make-it-animatable": ("rigging_3d", "rigging_3d/make_it_animatable/output/best/joints.pth", 1_000_000),
    "partcrafter": ("rigging_3d", "rigging_3d/partcrafter/transformer/diffusion_pytorch_model.safetensors", 100_000_000),
    "mert-v1-95m": ("audio_music", "audio_music/mert_v1_95m/pytorch_model.bin", 50_000_000),
    "laion-clap-fused": ("audio_music", "audio_music/laion_clap_fused/model.safetensors", 50_000_000),
}

SPECIALIST_OLLAMA_TARGETS = [
    "hf.co/Salesforce/xLAM-2-1b-fc-r-gguf:Q8_0",
    "hf.co/mradermacher/Hammer2.1-3b-GGUF:Q4_K_M",
    "hf.co/ggml-org/SmolLM3-3B-GGUF:Q4_K_M",
    "hf.co/unsloth/Phi-4-mini-reasoning-GGUF:Q4_K_M",
    "hf.co/LatitudeGames/Wayfarer-2-12B-GGUF:Q4_K_M",
    "hf.co/LatitudeGames/Muse-12B-GGUF:Q4_K_M",
]

LEAN_PROVER_OLLAMA_TARGETS = [
    "hf.co/mradermacher/Kimina-Prover-Distill-1.7B-GGUF:Q8_0",
    "hf.co/mradermacher/DeepSeek-Prover-V2-7B-GGUF:Q4_K_M",
]


def _polite_pause(min_s: float = 12.0, max_s: float = 20.0, label: str = "between requests") -> None:
    wait = random.uniform(min_s, max_s)
    print(f"[PACE] Sleeping {wait:.1f}s ({label})...", flush=True)
    time.sleep(wait)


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


def get_ollama_installed(models_dir: Path) -> set[str]:
    env = os.environ.copy()
    env["OLLAMA_MODELS"] = str(models_dir)
    try:
        res = subprocess.run(["ollama", "list"], capture_output=True, text=True, env=env, timeout=20)
        names = set()
        for line in res.stdout.splitlines()[1:]:
            parts = line.split()
            if parts:
                names.add(parts[0])
        return names
    except Exception:
        return set()


def download_url(url: str, dest: Path, min_bytes: int = 1024) -> bool:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size >= min_bytes:
        print(f"[SKIP] {dest.name} already present ({dest.stat().st_size / 1e6:.1f} MB)", flush=True)
        return False
    tmp = dest.with_suffix(dest.suffix + ".part")
    backoffs = [30, 90, 240]
    for attempt in range(len(backoffs) + 1):
        try:
            print(f"[DL]   {dest.name} <- {url}", flush=True)
            req = urllib.request.Request(url, headers={"User-Agent": "T13GraceTeacherInstaller/1.0"})
            with urllib.request.urlopen(req, timeout=300) as resp, open(tmp, "wb") as out:
                total = 0
                while True:
                    chunk = resp.read(1024 * 1024)
                    if not chunk:
                        break
                    out.write(chunk)
                    total += len(chunk)
            tmp.replace(dest)
            print(f"[OK]   {dest.name} ({total / 1e6:.1f} MB)", flush=True)
            return True
        except Exception as exc:
            if attempt >= len(backoffs):
                raise
            wait = backoffs[attempt]
            print(f"[RETRY] {dest.name} failed ({exc}); backing off {wait}s...", flush=True)
            time.sleep(wait)
    return False


def hf_download_file(repo_id: str, filename: str, dest_dir: Path, rename_to: str | None = None, min_bytes: int = 1024) -> bool:
    from huggingface_hub import hf_hub_download

    dest_dir.mkdir(parents=True, exist_ok=True)
    final_name = rename_to or Path(filename).name
    final_path = dest_dir / final_name
    if final_path.exists() and final_path.stat().st_size >= min_bytes:
        print(f"[SKIP] {final_name} already present ({final_path.stat().st_size / 1e6:.1f} MB)", flush=True)
        return False
    backoffs = [30, 90, 240]
    for attempt in range(len(backoffs) + 1):
        try:
            print(f"[HF]   {repo_id} :: {filename}", flush=True)
            dl_path = Path(hf_hub_download(repo_id=repo_id, filename=filename, local_dir=str(dest_dir)))
            if rename_to and dl_path.resolve() != final_path.resolve():
                final_path.parent.mkdir(parents=True, exist_ok=True)
                if final_path.exists():
                    final_path.unlink()
                dl_path.replace(final_path)
            size_mb = final_path.stat().st_size / 1e6 if final_path.exists() else 0.0
            print(f"[OK]   {final_name} ({size_mb:.1f} MB)", flush=True)
            return True
        except Exception as exc:
            if attempt >= len(backoffs):
                raise
            wait = backoffs[attempt]
            print(f"[RETRY] {repo_id}/{filename} failed ({exc}); backing off {wait}s...", flush=True)
            time.sleep(wait)
    return False


def hf_snapshot(repo_id: str, dest_dir: Path, marker_rel: str, min_bytes: int = 1024) -> bool:
    from huggingface_hub import snapshot_download

    marker = dest_dir / marker_rel
    if marker.exists() and marker.stat().st_size >= min_bytes:
        print(f"[SKIP] {repo_id} already present ({marker.stat().st_size / 1e6:.1f} MB)", flush=True)
        return False
    dest_dir.mkdir(parents=True, exist_ok=True)
    backoffs = [30, 90, 240]
    for attempt in range(len(backoffs) + 1):
        try:
            print(f"[HF]   snapshot {repo_id} -> {dest_dir}", flush=True)
            snapshot_download(repo_id=repo_id, local_dir=str(dest_dir))
            print(f"[OK]   snapshot {repo_id}", flush=True)
            return True
        except Exception as exc:
            if attempt >= len(backoffs):
                raise
            wait = backoffs[attempt]
            print(f"[RETRY] snapshot {repo_id} failed ({exc}); backing off {wait}s...", flush=True)
            time.sleep(wait)
    return False


def run_audit() -> dict:
    ollama_dir = detect_ollama_models_dir()
    installed_ollama = get_ollama_installed(ollama_dir)
    manifest = {
        "updated_unix": time.time(),
        "teachers_root": str(TEACHERS_ROOT),
        "ollama_models_dir": str(ollama_dir),
        "preexisting": {},
        "standalone": {},
        "ollama": {},
    }

    print("=== Pre-existing Offline 3D / Vision / Audio Teachers ===", flush=True)
    for key, mod, p_str in PREEXISTING_CHECKS:
        p = Path(p_str)
        exists = p.exists()
        mb = round(p.stat().st_size / (1024 * 1024), 1) if exists else 0.0
        manifest["preexisting"][key] = {"modality": mod, "path": p_str, "present": exists, "mb": mb}
        print(f"  [{'OK' if exists else 'MISSING'}] {key:28s} {mod:8s} {mb:7.1f} MB", flush=True)

    print("\n=== Standalone Multimodal Council Targets (D:\\comfy\\grace_offline_teachers) ===", flush=True)
    for key, (group, rel, min_b) in STANDALONE_TARGETS.items():
        p = TEACHERS_ROOT / rel
        exists = p.exists() and p.stat().st_size >= min_b
        mb = round(p.stat().st_size / (1024 * 1024), 1) if p.exists() else 0.0
        manifest["standalone"][key] = {"group": group, "path": str(p), "present": exists, "mb": mb}
        print(f"  [{'OK' if exists else 'PENDING'}] {key:28s} {group:16s} {mb:7.1f} MB", flush=True)

    print("\n=== Ollama Multimodal Council Targets ===", flush=True)
    for name in OLLAMA_TARGETS + SPECIALIST_OLLAMA_TARGETS + LEAN_PROVER_OLLAMA_TARGETS:
        present = name in installed_ollama
        manifest["ollama"][name] = {"present": present}
        print(f"  [{'OK' if present else 'PENDING'}] {name}", flush=True)

    print("\n=== Wave-2 Specialist Neural-Sim / Rigging / Music Targets ===", flush=True)
    for key, (group, rel, min_b) in SPECIALIST_TARGETS.items():
        p = TEACHERS_ROOT / rel
        exists = p.exists() and p.stat().st_size >= min_b
        mb = round(p.stat().st_size / (1024 * 1024), 1) if p.exists() else 0.0
        manifest["standalone"][key] = {"group": group, "path": str(p), "present": exists, "mb": mb}
        print(f"  [{'OK' if exists else 'PENDING'}] {key:28s} {group:16s} {mb:7.1f} MB", flush=True)

    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nManifest written: {MANIFEST_PATH}", flush=True)
    return manifest


def stage_core() -> None:
    print("\n--- STAGE: CORE (~2.1 GB standalone teachers) ---", flush=True)
    tasks = [
        ("kokoro-v1.0.onnx", lambda: download_url(
            "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/kokoro-v1.0.onnx",
            TEACHERS_ROOT / "tts_kokoro/kokoro-v1.0.onnx", 100_000_000,
        )),
        ("kokoro-voices-v1.0.bin", lambda: download_url(
            "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.0.bin",
            TEACHERS_ROOT / "tts_kokoro/voices-v1.0.bin", 10_000_000,
        )),
        ("piper-libritts-r-medium", lambda: (
            hf_download_file("rhasspy/piper-voices", "en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx", TEACHERS_ROOT / "tts_piper", "en_US-libritts_r-medium.onnx", 20_000_000),
            hf_download_file("rhasspy/piper-voices", "en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx.json", TEACHERS_ROOT / "tts_piper", "en_US-libritts_r-medium.onnx.json", 256),
        )),
        ("piper-cori-high", lambda: (
            hf_download_file("rhasspy/piper-voices", "en/en_GB/cori/high/en_GB-cori-high.onnx", TEACHERS_ROOT / "tts_piper", "en_GB-cori-high.onnx", 20_000_000),
            hf_download_file("rhasspy/piper-voices", "en/en_GB/cori/high/en_GB-cori-high.onnx.json", TEACHERS_ROOT / "tts_piper", "en_GB-cori-high.onnx.json", 256),
        )),
        ("piper-ryan-high", lambda: (
            hf_download_file("rhasspy/piper-voices", "en/en_US/ryan/high/en_US-ryan-high.onnx", TEACHERS_ROOT / "tts_piper", "en_US-ryan-high.onnx", 20_000_000),
            hf_download_file("rhasspy/piper-voices", "en/en_US/ryan/high/en_US-ryan-high.onnx.json", TEACHERS_ROOT / "tts_piper", "en_US-ryan-high.onnx.json", 256),
        )),
        ("pyannote-seg-3.0", lambda: _install_pyannote()),
        ("wespeaker-resnet34", lambda: download_url(
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx",
            TEACHERS_ROOT / "diarization/wespeaker_en_voxceleb_resnet34_LM.onnx", 10_000_000,
        )),
        ("3dspeaker-eres2net", lambda: download_url(
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx",
            TEACHERS_ROOT / "diarization/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx", 10_000_000,
        )),
        ("whisper-base-en", lambda: download_url(
            "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin",
            TEACHERS_ROOT / "asr_whisper/ggml-base.en.bin", 50_000_000,
        )),
        ("whisper-small", lambda: download_url(
            "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
            TEACHERS_ROOT / "asr_whisper/ggml-small.bin", 200_000_000,
        )),
        ("faster-whisper-small", lambda: hf_snapshot(
            "Systran/faster-whisper-small", TEACHERS_ROOT / "asr_whisper/faster-whisper-small", "model.bin", 200_000_000,
        )),
        ("snac-24khz", lambda: hf_snapshot(
            "hubertsiuzdak/snac_24khz", TEACHERS_ROOT / "codecs/snac_24khz", "pytorch_model.bin", 20_000_000,
        )),
        ("kyutai-mimi", lambda: (
            hf_download_file("kyutai/mimi", "model.safetensors", TEACHERS_ROOT / "codecs/kyutai_mimi", "model.safetensors", 100_000_000),
            hf_download_file("kyutai/mimi", "config.json", TEACHERS_ROOT / "codecs/kyutai_mimi", "config.json", 64),
        )),
        ("htdemucs-stems", lambda: download_url(
            "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th",
            TEACHERS_ROOT / "demucs/htdemucs_ft_vocals_stems.th", 50_000_000,
        )),
    ]
    for label, fn in tasks:
        try:
            fn()
        except Exception as exc:
            print(f"[ERR]  {label}: {exc}", flush=True)
        run_audit()


def _install_pyannote() -> None:
    marker = TEACHERS_ROOT / "diarization/sherpa-onnx-pyannote-segmentation-3-0/model.onnx"
    if marker.exists() and marker.stat().st_size >= 1_000_000:
        print(f"[SKIP] pyannote-seg-3.0 already present", flush=True)
        return
    archive = TEACHERS_ROOT / "diarization/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2"
    download_url(
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2",
        archive, 1_000_000,
    )
    print(f"[EXT]  extracting {archive.name}", flush=True)
    with tarfile.open(archive, "r:bz2") as tf:
        tf.extractall(TEACHERS_ROOT / "diarization")
    if archive.exists():
        archive.unlink()
    print(f"[OK]   pyannote-seg-3.0 extracted", flush=True)


def stage_speech_llms() -> None:
    print("\n--- STAGE: SPEECH-LLMS (~4.7 GB GGUFs) ---", flush=True)
    try:
        hf_download_file(
            "OuteAI/Llama-OuteTTS-1.0-1B-GGUF",
            "Llama-OuteTTS-1.0-1B-Q8_0.gguf",
            TEACHERS_ROOT / "tts_speech_llm",
            "Llama-OuteTTS-1.0-1B-Q8_0.gguf",
            500_000_000,
        )
    except Exception as exc:
        print(f"[ERR]  outetts-1.0-1b-q8: {exc}", flush=True)
    run_audit()

    try:
        hf_download_file(
            "unsloth/orpheus-3b-0.1-ft-GGUF",
            "orpheus-3b-0.1-ft-Q8_0.gguf",
            TEACHERS_ROOT / "tts_speech_llm",
            "orpheus-3b-0.1-ft-Q8_0.gguf",
            1_000_000_000,
        )
    except Exception as exc:
        print(f"[WARN] unsloth orpheus Q8_0 failed ({exc}), trying Q4_K_M fallback...", flush=True)
        try:
            hf_download_file(
                "isaiahbjork/orpheus-3b-0.1-ft-Q4_K_M-GGUF",
                "orpheus-3b-0.1-ft-q4_k_m.gguf",
                TEACHERS_ROOT / "tts_speech_llm",
                "orpheus-3b-0.1-ft-Q8_0.gguf",
                1_000_000_000,
            )
        except Exception as exc2:
            print(f"[ERR]  orpheus-3b fallback failed: {exc2}", flush=True)
    run_audit()


def stage_ollama() -> None:
    print("\n--- STAGE: OLLAMA MULTIMODAL & 3D TEACHERS (~17 GB) ---", flush=True)
    ollama_dir = detect_ollama_models_dir()
    env = os.environ.copy()
    env["OLLAMA_MODELS"] = str(ollama_dir)
    installed = get_ollama_installed(ollama_dir)
    for model in OLLAMA_TARGETS:
        if model in installed:
            print(f"[SKIP] ollama {model} already installed", flush=True)
            continue
        print(f"[PULL] ollama pull {model} -> {ollama_dir}", flush=True)
        try:
            res = subprocess.run(["ollama", "pull", model], env=env, text=True, timeout=1800)
            if res.returncode == 0:
                print(f"[OK]   ollama {model}", flush=True)
            else:
                print(f"[ERR]  ollama {model} exited with {res.returncode}", flush=True)
        except Exception as exc:
            print(f"[ERR]  ollama {model}: {exc}", flush=True)
        run_audit()


def _wait_for_prev_installer(poll_sec: int = 15) -> None:
    while is_python_script_running(r"install_multimodal_teachers\.py"):
        print(f"[WAIT] Previous install_multimodal_teachers.py still running; rechecking in {poll_sec}s...", flush=True)
        time.sleep(poll_sec)


def stage_specialists() -> None:
    print("\n--- STAGE: SPECIALISTS (Neural Physics/PDE, V-JEPA 2, Auto-Rigging, Music Theory & Specialist SLMs) ---", flush=True)
    hf_jobs = [
        ("poseidon-b", "camlab-ethz/Poseidon-B", ["model.safetensors", "config.json"], TEACHERS_ROOT / "neural_sim/poseidon_b"),
        ("fno-mhd-64", "polymathic-ai/FNO-MHD_64", ["model.safetensors", "config.json"], TEACHERS_ROOT / "neural_sim/fno_mhd_64"),
        ("fno-gray-scott", "polymathic-ai/FNO-gray_scott_reaction_diffusion", ["model.safetensors", "config.json"], TEACHERS_ROOT / "neural_sim/fno_gray_scott"),
        ("vjepa2-vitl", "facebook/vjepa2-vitl-fpc64-256", ["model.safetensors", "config.json"], TEACHERS_ROOT / "neural_sim/vjepa2_vitl"),
        ("unirig", "VAST-AI/UniRig", ["skeleton/articulation-xl_quantization_256/model.ckpt", "skin/articulation-xl/model.ckpt"], TEACHERS_ROOT / "rigging_3d/unirig"),
        ("make-it-animatable", "jasongzy/Make-It-Animatable", ["output/best/joints.pth", "output/best/bw.pth", "output/best/bw_normal.pth", "output/ae/ae_d512_m512/checkpoint-199.pth"], TEACHERS_ROOT / "rigging_3d/make_it_animatable"),
        ("partcrafter", "wgsxm/PartCrafter", ["image_encoder_dinov2/model.safetensors", "transformer/diffusion_pytorch_model.safetensors", "vae/diffusion_pytorch_model.safetensors"], TEACHERS_ROOT / "rigging_3d/partcrafter"),
        ("mert-v1-95m", "m-a-p/MERT-v1-95M", ["pytorch_model.bin", "config.json"], TEACHERS_ROOT / "audio_music/mert_v1_95m"),
        ("laion-clap-fused", "laion/clap-htsat-fused", ["model.safetensors", "config.json"], TEACHERS_ROOT / "audio_music/laion_clap_fused"),
    ]
    for label, repo, files, dest_dir in hf_jobs:
        downloaded_any = False
        for fn in files:
            try:
                did_dl = hf_download_file(repo, fn, dest_dir, rename_to=fn, min_bytes=64)
                if did_dl:
                    downloaded_any = True
                    _polite_pause(6.0, 10.0, f"between files in {repo}")
            except Exception as exc:
                print(f"[ERR]  {label}/{fn}: {exc}", flush=True)
                _polite_pause(12.0, 20.0, "after error")
        run_audit()
        if downloaded_any:
            _polite_pause(12.0, 20.0, f"after repo {repo}")

    ollama_dir = detect_ollama_models_dir()
    env = os.environ.copy()
    env["OLLAMA_MODELS"] = str(ollama_dir)
    installed = get_ollama_installed(ollama_dir)
    for model in SPECIALIST_OLLAMA_TARGETS:
        if model in installed:
            print(f"[SKIP] ollama {model} already installed", flush=True)
            continue
        print(f"[PULL] ollama pull {model} -> {ollama_dir}", flush=True)
        try:
            res = subprocess.run(["ollama", "pull", model], env=env, text=True, timeout=3600)
            if res.returncode == 0:
                print(f"[OK]   ollama {model}", flush=True)
            else:
                print(f"[ERR]  ollama {model} exited with {res.returncode}", flush=True)
        except Exception as exc:
            print(f"[ERR]  ollama {model}: {exc}", flush=True)
        run_audit()
        _polite_pause(12.0, 20.0, f"after ollama pull {model}")


def stage_lean_provers() -> None:
    print("\n--- STAGE: LEAN 4 PROVER GGUFs (slow & steady) ---", flush=True)
    ollama_dir = detect_ollama_models_dir()
    env = os.environ.copy()
    env["OLLAMA_MODELS"] = str(ollama_dir)
    installed = get_ollama_installed(ollama_dir)
    for model in LEAN_PROVER_OLLAMA_TARGETS:
        if model in installed:
            print(f"[SKIP] ollama {model} already installed", flush=True)
            continue
        print(f"[PULL] ollama pull {model} -> {ollama_dir}", flush=True)
        try:
            res = subprocess.run(["ollama", "pull", model], env=env, text=True, timeout=3600)
            if res.returncode == 0:
                print(f"[OK]   ollama {model}", flush=True)
            else:
                print(f"[ERR]  ollama {model} exited with {res.returncode}", flush=True)
        except Exception as exc:
            print(f"[ERR]  ollama {model}: {exc}", flush=True)
        run_audit()
        _polite_pause(12.0, 20.0, f"after ollama pull {model}")


def main() -> int:
    apply_host_friendly_limits(2)
    parser = argparse.ArgumentParser(description="Install & audit Grace offline multimodal teachers.")
    parser.add_argument("--audit", action="store_true", help="Audit installed & pending teachers only.")
    parser.add_argument("--wait-for-prev-installer", action="store_true", help="Wait for any earlier installer process to finish.")
    parser.add_argument(
        "--stage",
        choices=["core", "speech-llms", "ollama", "specialists", "lean-provers", "wave2", "all"],
        help="Which installation stage to run.",
    )
    args = parser.parse_args()

    TEACHERS_ROOT.mkdir(parents=True, exist_ok=True)
    if args.wait_for_prev_installer:
        _wait_for_prev_installer()
    if args.audit or not args.stage:
        run_audit()
        return 0

    if args.stage in ("core", "all"):
        stage_core()
    if args.stage in ("speech-llms", "all"):
        stage_speech_llms()
    if args.stage in ("ollama", "all"):
        stage_ollama()
    if args.stage in ("specialists", "wave2", "all"):
        stage_specialists()
    if args.stage in ("lean-provers", "wave2", "all"):
        stage_lean_provers()
    run_audit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
