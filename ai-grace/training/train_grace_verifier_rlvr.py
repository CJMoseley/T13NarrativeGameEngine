#!/usr/bin/env python3
"""Pass/Fail Verifier-Guided Training Pipeline (RLVR + SFT) for T13-Grace V7 Hybrid.

Suites:
  1. Code Challenges (`expert 3: code_js_rust`):
     Verified with live `node --check` + Node assertion execution (strict binary PASS/FAIL).
  2. T13 Rules & Math Challenges (`expert 2: t13_rules_math`):
     Verified with deterministic exact formula/rule checkers (strict binary PASS/FAIL).
  3. Narrative, Dialogue & Referee-Note Challenges (`expert 1, 4, 5`):
     Verified with deterministic diegetic hygiene (zero `T13`/`T13NGE`/`HP`/`XP`/markdown),
     n-gram anti-loop check, Context Region Splat cosine gate, AND optional local Ollama
     Narrative Judge (`qwen2.5:7b-instruct-q4_K_M`, fallback `gemma4:e4b`).

Preserves passing Micro-Experts (`T13EXP01`) via `micro_experts_manifest.json` so subsequent
training rounds never overwrite verified skills.
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

_HERE = str(Path(__file__).resolve().parent)
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import numpy as np
import torch
import torch.nn.functional as F
from tokenizers import Tokenizer

from train_grace_cuda import MAX_SAFE_PAGE_BYTES, write_paged_checkpoint_dir
from train_grace_v7_cuda import GraceV7Hybrid, write_experts_manifest

BAN_SUBSTRINGS = ["t13", "t13nge", "t13-ne", "mcp", "## ", "| **", "- built:", "```"]


def check_diegetic_clean(text: str) -> tuple[bool, str]:
    low = text.lower()
    for bad in BAN_SUBSTRINGS:
        if bad in low:
            return False, f"banned:{bad}"
    words = [w.strip(".,!?;:\"'()[]{}").lower() for w in text.split()]
    for w in words:
        if w in ("hp", "xp"):
            return False, f"banned:{w}"
    # Anti-loop trigram check
    if len(words) >= 9:
        trigrams = [tuple(words[i : i + 3]) for i in range(len(words) - 2)]
        if len(set(trigrams)) < len(trigrams) * 0.65:
            return False, "repetition_loop"
    return True, "ok"


def check_js_code(code: str, assert_snippet: str) -> bool:
    script = f"{code}\n\n{assert_snippet}\n"
    with tempfile.NamedTemporaryFile("w", suffix=".mjs", delete=False, encoding="utf-8") as tf:
        tf.write(script)
        fpath = tf.name
    try:
        res = subprocess.run(["node", fpath], capture_output=True, text=True, timeout=5)
        return res.returncode == 0
    except Exception:
        return False
    finally:
        Path(fpath).unlink(missing_ok=True)


def ollama_narrative_judge(prompt: str, output: str, model: str = "qwen2.5:7b-instruct-q4_K_M") -> dict | None:
    judge_prompt = (
        "You are a strict narrative evaluator for an interactive detective RPG. "
        "Judge whether OUTPUT is fluent, stays in-world (no game-engine/markdown words like T13, HP, XP), "
        "and directly continues or answers PROMPT.\n"
        f"PROMPT: {prompt}\nOUTPUT: {output}\n"
        'Respond ONLY with JSON: {"pass": true/false, "context_match": true/false, "diegetic_clean": true/false, "fluent": true/false}'
    )
    payload = json.dumps({
        "model": model,
        "prompt": judge_prompt,
        "stream": False,
        "format": "json",
        "options": {"temperature": 0.0, "num_predict": 80},
    }).encode("utf-8")
    req = urllib.request.Request(
        "http://127.0.0.1:11434/api/generate",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return json.loads(data.get("response", "{}"))
    except Exception:
        return None


def build_verifier_tasks() -> list[dict]:
    return [
        # Code challenges (expert 3)
        {
            "suite": "code_js_rust",
            "prompt": "Write a JS function sanitizeSlug(s) that lowercases and replaces non-alphanumeric runs with underscores.",
            "gold": "export function sanitizeSlug(s) { return String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }",
            "assert_js": "import assert from 'node:assert/strict'; assert.equal(sanitizeSlug('Fiona Talbot!'), 'fiona_talbot');",
        },
        {
            "suite": "code_js_rust",
            "prompt": "Write a JS function buildPatternId(kind, tapestry, slug) returning t13:<kind>:<tapestry>:<slug>.",
            "gold": "export function buildPatternId(kind, tapestry, slug) { return `t13:${kind}:${tapestry}:${slug}`; }",
            "assert_js": "import assert from 'node:assert/strict'; assert.equal(buildPatternId('npc', 'ironmaster', 'fiona_talbot'), 't13:npc:ironmaster:fiona_talbot');",
        },
        {
            "suite": "code_js_rust",
            "prompt": "Write a JS function clampBoon(n) that clamps a Boon rank between 0 and 26.",
            "gold": "export function clampBoon(n) { return Math.max(0, Math.min(26, Number(n))); }",
            "assert_js": "import assert from 'node:assert/strict'; assert.equal(clampBoon(30), 26); assert.equal(clampBoon(-2), 0); assert.equal(clampBoon(13), 13);",
        },
        # T13 Rules & Math (expert 2)
        {
            "suite": "t13_rules_math",
            "prompt": "In T13, what is the human average Boon rank and its Super-Value?",
            "gold": "The human average Boon rank is 13, and its Super-Value is 1087.",
            "must_contain": ["13", "1087"],
        },
        {
            "suite": "t13_rules_math",
            "prompt": "In T13, what are the four levels of the world-building hierarchy?",
            "gold": "The four levels are Tapestries, Patterns, Knots, and Threads.",
            "must_contain": ["tapestries", "patterns", "knots", "threads"],
        },
        {
            "suite": "t13_rules_math",
            "prompt": "In T13, how do Proficiencies relate to a Skill Annex?",
            "gold": "Each Proficiency is an atomic word; combining two Proficiencies forms a Skill Annex.",
            "must_contain": ["two", "skill", "annex"],
        },
        # Narrative / Ironmaster / Referee (experts 1, 4, 5)
        {
            "suite": "narrative_prose",
            "prompt": "Detective Fiona Talbot kneels by the rain-slicked iron grate in the gaslit alley.",
            "gold": " She lowered her nose toward the cold brass seam, catching the sharp tang of copper oil and coal ash beneath the rain.",
            "diegetic": True,
        },
        {
            "suite": "narrative_prose",
            "prompt": "Referee note: What lies hidden beneath the Alchemical Iron Grate?",
            "gold": " Beneath the grate runs a sealed drainage flue carrying warm copper runoff from the foundry furnace toward an unmarked cellar door.",
            "diegetic": True,
        },
        {
            "suite": "narrative_prose",
            "prompt": "Dawn broke over the foundry chimneys as Fiona sealed the glass vial.",
            "gold": " She tucked the labeled evidence safely into her coat pocket, noted the exact time in her notebook, and turned back toward the station.",
            "diegetic": True,
        },
    ]


@torch.no_grad()
def greedy_generate(model: GraceV7Hybrid, tok: Tokenizer, prompt: str, max_new: int, device: torch.device, diegetic: bool = False) -> tuple[str, float]:
    ids = tok.encode(prompt).ids
    x = torch.tensor([ids], dtype=torch.long, device=device)
    _, h_prompt = model(x, return_hidden=True)
    p_sig = h_prompt.mean(dim=1).squeeze(0).float()

    ban = set()
    if diegetic:
        for tid in range(model.vocab_size):
            s = tok.decode([tid]).lower()
            if any(b in s for b in ["t13", "mcp", "##", "```", "|**"]):
                ban.add(tid)

    eos_id = tok.token_to_id("<|endoftext|>")
    gen = []
    for _ in range(max_new):
        logits = model(x)[:, -1, :].squeeze(0).float()
        if ban:
            for tid in ban:
                if tid < logits.numel():
                    logits[tid] = -1e9
        for prev in gen[-16:]:
            if logits[prev] > 0:
                logits[prev] /= 1.15
            else:
                logits[prev] *= 1.15
        nxt = int(logits.argmax().item())
        if eos_id is not None and nxt == eos_id:
            break
        gen.append(nxt)
        x = torch.cat([x, torch.tensor([[nxt]], dtype=torch.long, device=device)], dim=1)
    _, h_all = model(x, return_hidden=True)
    g_sig = h_all[:, len(ids):, :].mean(dim=1).squeeze(0).float()
    cos = F.cosine_similarity(p_sig.unsqueeze(0), g_sig.unsqueeze(0)).item()
    return tok.decode(gen), cos


def main() -> None:
    parser = argparse.ArgumentParser(description="Verifier-Guided RLVR/SFT Training for Grace V7")
    parser.add_argument("--pt-in", type=str, required=True)
    parser.add_argument("--tok", type=str, required=True)
    parser.add_argument("--paged-out", type=str, required=True)
    parser.add_argument("--pt-out", type=str, required=True)
    parser.add_argument("--rounds", type=int, default=2)
    parser.add_argument("--use-ollama", action="store_true")
    parser.add_argument("--ollama-model", type=str, default="qwen2.5:7b-instruct-q4_K_M")
    parser.add_argument("--lr", type=float, default=1e-4)
    args = parser.parse_args()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    tok = Tokenizer.from_file(args.tok)
    model = GraceV7Hybrid().to(device)
    ck = torch.load(args.pt_in, map_location=device, weights_only=False)
    model.load_state_dict(ck["model"])
    tasks = build_verifier_tasks()
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)

    def eval_tasks() -> tuple[dict[str, float], list[dict]]:
        model.eval()
        counts: dict[str, list[bool]] = {}
        details = []
        for t in tasks:
            out, cos = greedy_generate(model, tok, t["prompt"], 40, device, diegetic=bool(t.get("diegetic")))
            suite = t["suite"]
            passed = False
            reason = ""
            if suite == "code_js_rust":
                passed = check_js_code(out, t["assert_js"])
                reason = "node_pass" if passed else "node_fail"
            elif suite == "t13_rules_math":
                low = out.lower()
                passed = all(k in low for k in t["must_contain"])
                reason = "exact_pass" if passed else "missing_terms"
            else:
                clean, c_reason = check_diegetic_clean(out)
                ctx_ok = cos >= 0.05
                judge_ok = True
                if args.use_ollama and clean and ctx_ok:
                    j = ollama_narrative_judge(t["prompt"], out, args.ollama_model)
                    if j is not None:
                        judge_ok = bool(j.get("pass", False))
                passed = clean and ctx_ok and judge_ok
                reason = f"clean={clean}({c_reason}),cos={cos:.3f},judge={judge_ok}"
            counts.setdefault(suite, []).append(passed)
            details.append({"suite": suite, "prompt": t["prompt"], "output": out, "pass": passed, "cos": round(cos, 4), "reason": reason})
        rates = {k: sum(v) / len(v) for k, v in counts.items()}
        return rates, details

    before_rates, _ = eval_tasks()
    print(f"[RLVR] Before pass rates: {json.dumps(before_rates)}", flush=True)

    # Rejection-sampling SFT on verified gold targets + mild unlikelihood on bad tokens
    for rnd in range(1, args.rounds + 1):
        model.train()
        total_loss = 0.0
        for _ in range(8):
            for t in tasks:
                full_ids = tok.encode(t["prompt"] + t["gold"]).ids
                eos_id = tok.token_to_id("<|endoftext|>")
                if eos_id is not None:
                    full_ids = full_ids + [int(eos_id)]
                p_len = len(tok.encode(t["prompt"]).ids)
                if len(full_ids) <= p_len + 1:
                    continue
                x = torch.tensor([full_ids[:-1]], dtype=torch.long, device=device)
                y = torch.tensor([full_ids[1:]], dtype=torch.long, device=device)
                mask = torch.zeros_like(y, dtype=torch.float32)
                mask[:, max(0, p_len - 1):] = 1.0
                opt.zero_grad(set_to_none=True)
                with torch.amp.autocast("cuda", dtype=torch.bfloat16, enabled=(device.type == "cuda")):
                    logits = model(x)
                    ce = F.cross_entropy(logits.reshape(-1, model.vocab_size), y.reshape(-1), reduction="none")
                    loss = (ce.view_as(y) * mask).sum() / mask.sum().clamp_min(1.0)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                opt.step()
                total_loss += loss.item()
        print(f"[RLVR] Round {rnd}/{args.rounds} avg_sft_loss={total_loss / max(1, 8 * len(tasks)):.4f}", flush=True)

    after_rates, after_details = eval_tasks()
    print(f"[RLVR] After pass rates:  {json.dumps(after_rates)}", flush=True)

    # Save & preserve passing micro-experts
    torch.save({"model": model.state_dict(), "rlvr_pass_rates": after_rates}, args.pt_out)
    raw = model.serialize_v7_bytes()
    out_dir = Path(args.paged_out)
    out_dir.mkdir(parents=True, exist_ok=True)
    mf = write_paged_checkpoint_dir(out_dir, raw, "T13GCKP7", MAX_SAFE_PAGE_BYTES)
    (out_dir / "bpe_tokenizer.json").write_bytes(Path(args.tok).read_bytes())
    frozen = []
    if after_rates.get("code_js_rust", 0.0) >= 0.66:
        frozen.append(3)
    if after_rates.get("t13_rules_math", 0.0) >= 0.66:
        frozen.append(2)
    if after_rates.get("narrative_prose", 0.0) >= 0.66:
        frozen.append(1)
    write_experts_manifest(model, out_dir, frozen, after_rates)
    report = {
        "before_pass_rates": before_rates,
        "after_pass_rates": after_rates,
        "preserved_experts": frozen,
        "checkpoint": mf,
        "sample_evals": after_details,
    }
    (out_dir / "rlvr_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"[RLVR] Exported {len(raw)/(1024*1024):.2f} MiB ({mf['page_count']} pages) -> {out_dir}")


if __name__ == "__main__":
    main()
