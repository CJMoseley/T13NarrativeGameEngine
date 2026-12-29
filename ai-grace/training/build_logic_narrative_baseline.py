#!/usr/bin/env python3
"""Builds the expanded Logic & Narrative-Rules dataset + 3-Way Comparison Baseline.

Outputs strictly to gitignored `ai-grace/distill_out/logic_narrative_baseline/`:
  - `logic_narrative_train.jsonl` : structured train pairs across 3 tracks.
  - `baseline_eval.json`          : held-out unseen evaluation prompts (3 tracks).
  - `stage3_logic_narrative.bin`  : uint16 BPE token stream for V7 continual training.

Tracks:
  1. `public_domain_logic_narrative`: deductive/causal passages & scene continuations
     extracted from `stage0_gutenberg.txt`.
  2. `user_stories_lore`: real diegetic prose & dialogue from Ironmaster, Paradox War,
     and Book of Shadows in `stage1_novels_lore.txt`.
  3. `t13_rules_math_code`: programmatic Q&A + rules/math/code pairs from canonical
     T13NGE JSON data (`src/t13ne/data/json/`).
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np
from tokenizers import Tokenizer

ROOT = Path(r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai")
CORPUS_DIR = ROOT / "ai-grace" / "distill_out" / "local_corpus"
OUT_DIR = ROOT / "ai-grace" / "distill_out" / "logic_narrative_baseline"

LOGIC_RE = re.compile(r"\b(because|therefore|concluded|deduced|evidence|consequently|since|thus|reasoned)\b", re.I)


def extract_paragraph_pairs(path: Path, max_pairs: int, require_logic: bool = False) -> list[dict]:
    if not path.is_file():
        return []
    text = path.read_text(encoding="utf-8", errors="ignore")
    paras = [p.strip() for p in re.split(r"\n{2,}", text) if 140 <= len(p.strip()) <= 650]
    pairs = []
    for p in paras:
        if require_logic and not LOGIC_RE.search(p):
            continue
        sentences = re.split(r"(?<=[.!?])\s+", p)
        if len(sentences) < 3:
            continue
        prompt = " ".join(sentences[:1]).strip()
        target = " ".join(sentences[1:3]).strip()
        if len(prompt) < 30 or len(target) < 40:
            continue
        pairs.append({"prompt": prompt, "target": target})
        if len(pairs) >= max_pairs:
            break
    return pairs


def build_t13_baseline_pairs() -> list[dict]:
    pairs = [
        {"prompt": "In T13, what is the four-level world-building hierarchy?", "target": "The four levels are Tapestries, Patterns, Knots, and Threads."},
        {"prompt": "In T13, what is the human average Boon rank and its Super-Value?", "target": "The human average Boon rank is 13, and its Super-Value is 1087."},
        {"prompt": "In T13, what die represents Boon rank 23?", "target": "Boon rank 23 maps to 1d8+2."},
        {"prompt": "In T13, how are Proficiencies combined into a Skill Annex?", "target": "Each Proficiency is an atomic word; combining two Proficiencies forms a Skill Annex."},
        {"prompt": "In T13, what are the 7 Tapestry chronology tiers from largest to smallest?", "target": "Boundless, Sacrosanct, Keep, Cascade, Causal Nexus, Crux, and Chronolith."},
        {"prompt": "In T13, what is Fiona Talbot's role and key Descendant trait?", "target": "Fiona Talbot is a Theriocephalic detective with a keen Talbot nose and ears for scent and forensics."},
        {"prompt": "In T13, what is Kenneth Hoxton's official rank and signature weapon?", "target": "Detective Chief Superintendent Kenneth Hoxton carries steel knuckledusters against Fae and magical threats."},
        {"prompt": "In T13, why are anti-facets important when building a character?", "target": "The Facets a character is weak at define their constraints and limits just as strongly as their elevated Facets."},
        {"prompt": "In T13, what is the difference between a Vex and a Full Character?", "target": "A Vex is a simple one-dimensional Extra with no Hexagram or Personality Annex, while a Full Character pools abilities across Alternates."},
        {"prompt": "In T13, what does Scope 3 (ref) protect?", "target": "Scope 3 (ref) protects Referee-only secrets so they are redacted from Player-scope outputs."},
        {"prompt": "Write a JS function sanitizeSlug(s) that lowercases and replaces non-alphanumeric runs with underscores.", "target": "export function sanitizeSlug(s) { return String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }"},
        {"prompt": "Write a JS function buildPatternId(kind, tapestry, slug) returning t13:<kind>:<tapestry>:<slug>.", "target": "export function buildPatternId(kind, tapestry, slug) { return `t13:${kind}:${tapestry}:${slug}`; }"},
        {"prompt": "Write a JS function clampBoon(n) clamping a Boon rank between 0 and 26.", "target": "export function clampBoon(n) { return Math.max(0, Math.min(26, Number(n))); }"},
    ]
    facets_path = ROOT / "src" / "t13ne" / "data" / "json" / "facets" / "facets.json"
    if facets_path.is_file():
        try:
            data = json.loads(facets_path.read_text(encoding="utf-8"))
            items = data if isinstance(data, list) else data.get("facets", [])
            by_idx = {f.get("FacetIndex"): f.get("FacetName") for f in items if f.get("FacetName")}
            for f in items:
                name = f.get("FacetName")
                anti_idx = f.get("AntiFacet")
                anti = by_idx.get(anti_idx, "")
                polarity = "Yang" if f.get("Yang") else "Yin"
                desc = (f.get("Description") or "").strip().split(".")[0]
                if name:
                    pairs.append({
                        "prompt": f"In T13, describe the {polarity} Facet {name}.",
                        "target": f"{name} is a {polarity} Facet paired against {anti}. {desc}.",
                    })
                adjs = f.get("FacetAdjectives") or []
                for adj in adjs[:2]:
                    boon = adj.get("Boon")
                    label = adj.get("Adjective")
                    if name and boon is not None and label:
                        pairs.append({
                            "prompt": f"In T13, what adjective describes {name} at Boon {boon}?",
                            "target": f"At Boon {boon}, {name} is described as {label}.",
                        })
        except Exception:
            pass
    return pairs


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    pd_logic = extract_paragraph_pairs(CORPUS_DIR / "stage0_gutenberg.txt", max_pairs=900, require_logic=True)
    pd_narr = extract_paragraph_pairs(CORPUS_DIR / "stage0_gutenberg.txt", max_pairs=700, require_logic=False)
    user_lore = extract_paragraph_pairs(CORPUS_DIR / "stage1_novels_lore.txt", max_pairs=900, require_logic=False)
    t13_rules = build_t13_baseline_pairs()

    # Reserve held-out eval prompts (10 per track)
    eval_pd = pd_logic[-10:] if len(pd_logic) >= 10 else pd_logic
    eval_user = user_lore[-10:] if len(user_lore) >= 10 else user_lore
    eval_t13 = t13_rules[-10:] if len(t13_rules) >= 10 else t13_rules

    train_records = []
    for r in pd_logic[:-10] + pd_narr:
        train_records.append({"track": "public_domain_logic_narrative", **r})
    for r in user_lore[:-10]:
        train_records.append({"track": "user_stories_lore", **r})
    for _ in range(12):  # upsample structured T13 rules/math/code
        for r in t13_rules[:-10]:
            train_records.append({"track": "t13_rules_math_code", **r})

    train_path = OUT_DIR / "logic_narrative_train.jsonl"
    with train_path.open("w", encoding="utf-8") as f:
        for rec in train_records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    eval_payload = {
        "public_domain_logic_narrative": eval_pd,
        "user_stories_lore": eval_user,
        "t13_rules_math_code": eval_t13,
    }
    (OUT_DIR / "baseline_eval.json").write_text(json.dumps(eval_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    # Tokenize into stage3_logic_narrative.bin (uint16) with explicit <|endoftext|> (id=2)
    tok = Tokenizer.from_file(str(CORPUS_DIR / "bpe_tokenizer.json"))
    eos_id = tok.token_to_id("<|endoftext|>")
    all_ids: list[int] = []
    for rec in train_records:
        chunk = f"{rec['prompt']} {rec['target']}"
        all_ids.extend(tok.encode(chunk).ids)
        if eos_id is not None:
            all_ids.append(int(eos_id))
    arr = np.array(all_ids, dtype=np.uint16)
    bin_path = OUT_DIR / "stage3_logic_narrative.bin"
    arr.tofile(bin_path)

    print(
        f"[BASELINE] train_records={len(train_records)} "
        f"(pd_logic={len(pd_logic)-10}, pd_narr={len(pd_narr)}, user_lore={len(user_lore)-10}, t13={len(t13_rules)-10}x12) | "
        f"stage3_tokens={len(arr):,} -> {bin_path}"
    )


if __name__ == "__main__":
    main()
