#!/usr/bin/env python3
"""Offline 5-mode Chronicle style corpus generator using local Ollama.

Generates parallel training pairs for:
  `script`, `screenplay`, `novelization`, `diegetic`, `summary`
and writes strictly to gitignored `ai-grace/distill_out/chronicle_styles/`.
"""

from __future__ import annotations

import argparse
import json
import re
import urllib.request
from pathlib import Path

ROOT = Path(r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai")
CORPUS_DIR = ROOT / "ai-grace" / "distill_out" / "local_corpus"
OUT_DIR = ROOT / "ai-grace" / "distill_out" / "chronicle_styles"
MODES = ["script", "screenplay", "novelization", "diegetic", "summary", "newsstory"]


def validate_mode(mode: str, text: str) -> bool:
    s = text.strip()
    if len(s) < 12:
        return False
    if mode == "script":
        return "SAY:" in s or "CUE" in s
    if mode == "screenplay":
        return bool(re.search(r"\b(INT\.|EXT\.)", s))
    if mode in ("novelization", "diegetic"):
        return not bool(re.search(r"\b(t13|t13nge|hp|xp|mcp)\b", s, re.I))
    if mode == "summary":
        return len(s.split()) <= 90
    if mode == "newsstory":
        return not bool(re.search(r"\b(t13|t13nge|hp|xp|mcp)\b", s, re.I)) and len(s.split()) >= 8
    return True


def call_ollama(prompt: str, model: str) -> str:
    payload = json.dumps({
        "model": model,
        "prompt": prompt,
        "stream": False,
        "options": {"temperature": 0.4, "num_predict": 160},
    }).encode("utf-8")
    req = urllib.request.Request(
        "http://127.0.0.1:11434/api/generate",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return str(data.get("response", "")).strip()


def main() -> None:
    parser = argparse.ArgumentParser(description="Build 5-mode Chronicle style corpus")
    parser.add_argument("--model", type=str, default="qwen2.5:7b-instruct-q4_K_M")
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if args.dry_run:
        sample = {
            "source": "Detective Fiona Talbot knelt by the cold iron grate in the rain-slicked alley.",
            "modes": {
                "script": '[CUE 1] speaker="t13:npc:ironmaster:fiona_talbot"\nSAY: Smells like copper oil beneath this grate.',
                "screenplay": "INT. IRONWORKS ALLEY - NIGHT\n\nFIONA\nCopper oil. Fresh runoff.",
                "novelization": "Detective Fiona Talbot knelt by the cold iron grate, catching the sharp scent of copper oil.",
                "diegetic": '"I knelt in the rain beside that grate, and the copper hit my nose before the lantern even caught it."',
                "summary": "Fiona inspects the iron grate and detects fresh copper oil.",
                "newsstory": "COPPER TRACE FOUND AT IRONWORKS ALLEY — By Staff Correspondent. Authorities confirmed traces of fresh copper oil beside an alley grate late last night.",
            },
        }
        checks = {m: validate_mode(m, sample["modes"][m]) for m in MODES}
        assert all(checks.values()), f"Dry-run validation failed: {checks}"
        (OUT_DIR / "styles_dry_run.json").write_text(json.dumps(sample, indent=2), encoding="utf-8")
        print(f"[STYLES] dry-run ok: {checks}")
        return

    src_text = (CORPUS_DIR / "stage1_novels_lore.txt").read_text(encoding="utf-8", errors="ignore")
    paras = [p.strip() for p in re.split(r"\n{2,}", src_text) if 140 <= len(p.strip()) <= 500][: args.limit]
    out_path = OUT_DIR / "chronicle_styles.jsonl"
    written = 0
    with out_path.open("w", encoding="utf-8") as f:
        for p in paras:
            rec = {"source": p, "modes": {}}
            for m in MODES:
                pr = f"Rewrite the following scene strictly in '{m}' format. Output only the rewrite.\n\n{p}"
                try:
                    txt = call_ollama(pr, args.model)
                    if validate_mode(m, txt):
                        rec["modes"][m] = txt
                except Exception:
                    continue
            if rec["modes"]:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                written += 1
    print(f"[STYLES] wrote {written} records -> {out_path}")


if __name__ == "__main__":
    main()
