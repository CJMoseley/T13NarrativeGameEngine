#!/usr/bin/env python3
"""Level 1 Public-Domain Character Reverse-Engineer & Active-Learning Exam for T13-GRACE.

Selects a recognizable public-domain character from `ai-grace/distill_out/local_corpus/stage0_gutenberg.txt`,
computes exact canonical T13 Name Geometry (Gematria), extracts book passages, infers:
  - Age Category, Hitches (Quirk/Flaw/Woe with citations), and Scale FIRST
  - 12-pair Facet Stat Block centered on `13 + Scale` (with canonical Hamlet->World Boon ruler)
  - Exact I-Ching Present & Future Hexagrams + Changing Lines
  - Broad Grade-1 Atomic Proficiency Threads (filtered by `FacetJepaTeacher`)
  - 2-Thread Skill Annexes with exact `Boons.md` Dice/Draw/Score
  - Best-matching canonical Persona & Core from `class-t13-ne-facets.php`
  - Deterministic Name Geometry vs Story cross-check

Supports `--record-feedback <exam_json> <corrections_json>` to append author corrections
into `ai-grace/distill_out/canonical_char_feedback.jsonl` for continual Sleep/Dream learning.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import re
import urllib.request
from collections import Counter
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

GRACE_ROOT = Path(r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace")
REPO_MAIN = Path(r"D:\GIthubreps\t13nge\T13NarrativeGameEngine")
DISTILL_OUT = GRACE_ROOT / "distill_out"
CORPUS_TXT = DISTILL_OUT / "local_corpus" / "stage0_gutenberg.txt"
LEXICON_JSON = DISTILL_OUT / "t13_facet_lexicon.json"
TEACHER_PT = DISTILL_OUT / "facet_jepa_bge.pt"
EXAMS_DIR = DISTILL_OUT / "exams"
FEEDBACK_JSONL = DISTILL_OUT / "canonical_char_feedback.jsonl"
GEOMETRY_PHP = REPO_MAIN / "wordpress_legacy" / "includes" / "class-t13-ne-geometry.php"
ICHING_PHP = REPO_MAIN / "wordpress_legacy" / "includes" / "class-t13-ne-iching.php"

OLLAMA_EMBED_URL = "http://127.0.0.1:11434/api/embed"
OLLAMA_MODEL = "bge-m3:latest"

# Exact Boons.md lookup table (Boon -> (Draw, Score, Value, Dice))
BOON_TABLE: dict[int, tuple[float, float, int, str]] = {
    1: (0.25, 0.5, 2, "1d2-1"), 2: (0.5, 1, 5, "2d2-2"), 3: (0.5, 1, 8, "1d2"),
    4: (0.5, 1, 12, "3d2-3"), 5: (1, 2, 16, "2d2-1"), 6: (1, 2, 21, "3d2-2"),
    7: (1, 2, 26, "1d2+1"), 8: (1, 3, 32, "4d2-3"), 9: (1, 3, 38, "2d2"),
    10: (1, 3, 45, "1d2+2"), 11: (1, 3, 51, "3d2-1"), 12: (1, 4, 59, "6d2-5"),
    13: (1, 4, 66, "2d2+1"), 14: (1, 4, 74, "1d2+3"), 15: (1, 4, 83, "7d2-6"),
    16: (2, 5, 92, "2d2+2"), 17: (2, 5, 101, "4d2-1"), 18: (2, 5, 111, "3d3-1"),
    19: (2, 5, 121, "1d2+4"), 20: (2, 5, 131, "3d2+1"), 21: (2, 6, 142, "6d2-3"),
    22: (2, 6, 153, "1d3+4"), 23: (2, 6, 165, "2d2+3"), 24: (2, 6, 177, "1d2+5"),
    25: (2, 6, 190, "3d2+2"), 26: (2, 7, 203, "2d3+3"), 27: (2, 7, 216, "2d2+4"),
    28: (2, 7, 230, "6d2-2"), 29: (2, 7, 244, "1d4+5"), 30: (2, 7, 259, "3d2+3"),
    31: (2, 7, 274, "3d4"), 32: (3, 8, 289, "4d2+2"), 33: (3, 8, 305, "6d2-1"),
    34: (3, 8, 321, "2d2+5"), 35: (3, 8, 338, "3d4+1"), 36: (3, 8, 355, "7d2-2"),
    37: (3, 8, 373, "3d2+4"), 38: (3, 9, 391, "4d2+3"), 39: (3, 9, 409, "4d3+1"),
    40: (3, 9, 428, "6d2"),
}

SCOPE_RULER = {
    13: "Average", 14: "Hamlet", 15: "Village", 16: "Town",
    17: "City", 18: "County", 19: "Country", 20: "Continent",
    21: "World", 22: "History", 23: "System", 24: "All",
}

FACET_NAMES = [
    "Awe", "Burden", "Craft", "Dominion", "Enigma", "Fury",
    "Gossamer", "Heresy", "Inertia", "Jeer", "Key", "Liberty",
    "Miasma", "Nature", "Orthodox", "Phoenix", "Quiet", "Rook",
    "Sin", "Trial", "Virtue", "Wyrd", "Yonder", "Zeal",
]

# Canonical 12 Yang-Yin pairs (exact order matches Facet-Folio.md)
PAIRS: list[tuple[int, int]] = [
    (0, 9),   # Awe / Jeer
    (6, 1),   # Gossamer / Burden
    (2, 13),  # Craft / Nature
    (3, 22),  # Dominion / Yonder
    (10, 4),  # Key / Enigma
    (5, 16),  # Fury / Quiet
    (7, 14),  # Heresy / Orthodox
    (23, 8),  # Zeal / Inertia
    (11, 21), # Liberty / Wyrd
    (15, 12), # Phoenix / Miasma
    (19, 17), # Trial / Rook
    (18, 20), # Sin / Virtue
]

GEOMETRY_NAMES = [
    "Void", "Circle", "Half-Moon", "Triangle", "Square", "Pentagon",
    "Hexagon", "Heptagon", "Octagon", "Nonagon", "Decagon", "Undecagon",
    "Dodecagon", "Triskaidecagon",
]

# Exact digraph-first T13 Gematria table from class-t13-ne-geometry.php
GEMATRIA_DIGRAPHS = [
    ("bh", 2), ("gh", 3), ("sh", 3), ("ch", 8),
    ("ph", 8), ("th", 9), ("ts", 9), ("tz", 9),
]
GEMATRIA_SINGLE = {
    "a": 1, "b": 2, "c": 2, "d": 4, "e": 5, "f": 8, "g": 3, "h": 8,
    "i": 1, "j": 1, "k": 2, "l": 3, "m": 4, "n": 5, "o": 7, "p": 8,
    "q": 1, "r": 2, "s": 6, "t": 4, "u": 6, "v": 6, "w": 6, "x": 6,
    "y": 1, "z": 7,
}
VOWELS = set("aeiouy")

# Curated recognizable public-domain characters present in stage0_gutenberg.txt
ROSTER = [
    {"name": "Robin Hood", "book_marker": "THE MERRY ADVENTURES OF ROBIN HOOD", "search": ["Robin Hood", "Robin"]},
    {"name": "Little John", "book_marker": "THE MERRY ADVENTURES OF ROBIN HOOD", "search": ["Little John"]},
    {"name": "Sheriff of Nottingham", "book_marker": "THE MERRY ADVENTURES OF ROBIN HOOD", "search": ["Sheriff"]},
    {"name": "Carmilla", "book_marker": "Carmilla", "search": ["Carmilla"]},
    {"name": "Cavor", "book_marker": "The First Men In The Moon", "search": ["Cavor"]},
]

STOPWORDS = {
    "the", "and", "that", "have", "for", "not", "with", "you", "this", "but", "his", "from",
    "they", "say", "her", "she", "will", "one", "all", "would", "there", "their", "what", "out",
    "about", "who", "get", "which", "when", "make", "can", "like", "time", "just", "him", "know",
    "take", "into", "your", "good", "some", "could", "them", "see", "other", "than", "then",
    "now", "look", "only", "come", "its", "over", "think", "also", "back", "after", "two",
    "how", "our", "first", "well", "way", "even", "new", "want", "because", "any", "these",
    "give", "most", "was", "were", "had", "has", "been", "said", "are", "more", "upon", "such",
    "very", "much", "before", "little", "good", "man", "men", "did", "made", "came", "went",
    "here", "again", "shall", "must", "down", "great", "where", "still", "own", "through",
    "while", "should", "never", "might", "every", "though", "long", "eyes", "hand", "head",
    "face", "voice", "room", "door", "day", "night", "told", "asked", "answered", "replied",
    "cried", "thou", "thee", "thy", "hath", "doth", "upon", "into", "unto", "robin", "hood",
    "john", "carmilla", "cavor", "sheriff", "quoth", "master", "goodly", "good",
}


def crunch_13(num: int) -> int:
    while num > 13:
        num = sum(int(d) for d in str(num))
    return num


def gematria_sum(s: str) -> int:
    s = re.sub(r"[^a-z]", "", s.lower())
    total = 0
    i = 0
    while i < len(s):
        matched = False
        if i + 2 <= len(s):
            dg = s[i : i + 2]
            for pat, val in GEMATRIA_DIGRAPHS:
                if dg == pat:
                    total += val
                    i += 2
                    matched = True
                    break
        if not matched:
            total += GEMATRIA_SINGLE.get(s[i], 0)
            i += 1
    return total


def calc_geometry(name: str) -> dict:
    clean = re.sub(r"[^a-z]", "", name.lower())
    primary_raw = gematria_sum(clean)
    primary = crunch_13(primary_raw)
    nascent = GEMATRIA_SINGLE.get(clean[0], 0) if clean else 0
    cons = "".join(c for c in clean if c not in VOWELS)
    vows = "".join(c for c in clean if c in VOWELS)
    facade = crunch_13(gematria_sum(cons))
    soul = crunch_13(gematria_sum(vows))
    return {
        "name": name,
        "primary_raw": primary_raw,
        "primary": primary,
        "primary_name": GEOMETRY_NAMES[primary],
        "nascent": nascent,
        "nascent_name": GEOMETRY_NAMES[nascent],
        "facade": facade,
        "facade_name": GEOMETRY_NAMES[facade],
        "soul": soul,
        "soul_name": GEOMETRY_NAMES[soul],
    }


def value_to_boon(val: int) -> int:
    best = 1
    for b in range(1, 41):
        if BOON_TABLE[b][2] <= val:
            best = b
        else:
            break
    return best


def parse_iching_names() -> dict[int, str]:
    if not ICHING_PHP.exists():
        return {}
    src = ICHING_PHP.read_text(encoding="utf-8", errors="ignore")
    out: dict[int, str] = {}
    for m in re.finditer(
        r"'Hexagram_Name'\s*=>\s*'([^']+)'.*?'Logical'\s*=>\s*(\d+)", src, re.S
    ):
        out[int(m.group(2))] = m.group(1)
    return out


def parse_geometry_descriptions() -> dict[int, dict]:
    if not GEOMETRY_PHP.exists():
        return {}
    src = GEOMETRY_PHP.read_text(encoding="utf-8", errors="ignore")
    out: dict[int, dict] = {}
    for m in re.finditer(
        r"'Name'\s*=>\s*'([^']+)',\s*'Geometry'\s*=>\s*(\d+),\s*'Geometry_Description'\s*=>\s*'([^']*)'",
        src,
    ):
        out[int(m.group(2))] = {"name": m.group(1), "desc": m.group(3)}
    return out


class FacetJepaTeacher(nn.Module):
    def __init__(self, emb_dim: int = 1024, hidden: int = 256) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(emb_dim * 2, hidden),
            nn.LayerNorm(hidden),
            nn.GELU(),
            nn.Dropout(0.15),
            nn.Linear(hidden, hidden),
            nn.GELU(),
        )
        self.head_facet = nn.Linear(hidden, 24)
        self.head_role = nn.Linear(hidden, 5)
        self.head_atomic = nn.Linear(hidden, 1)
        self.head_cl4 = nn.Linear(hidden, 4)

    def forward(self, w_emb: torch.Tensor, c_emb: torch.Tensor):
        h = self.net(torch.cat([w_emb, c_emb], dim=-1))
        return self.head_facet(h), self.head_role(h), self.head_atomic(h).squeeze(-1), self.head_cl4(h)


def ollama_embed(texts: list[str], batch_size: int = 32) -> np.ndarray:
    out: list[list[float]] = []
    for i in range(0, len(texts), batch_size):
        batch = texts[i : i + batch_size]
        payload = json.dumps({"model": OLLAMA_MODEL, "input": batch}).encode("utf-8")
        req = urllib.request.Request(
            OLLAMA_EMBED_URL,
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=180) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        out.extend(data["embeddings"])
    return np.array(out, dtype=np.float32)


def extract_passages(book_text: str, terms: list[str], max_passages: int = 80) -> list[str]:
    paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", book_text)]
    pat = re.compile("|".join(re.escape(t) for t in terms), re.I)
    hits = [p for p in paras if 80 <= len(p) <= 650 and pat.search(p)]
    if len(hits) <= max_passages:
        return hits
    step = len(hits) / max_passages
    return [hits[int(i * step)] for i in range(max_passages)]


def run_exam(seed: int | None = None) -> None:
    rng = random.Random(seed)
    EXAMS_DIR.mkdir(parents=True, exist_ok=True)

    # Sanity check canonical Desi example
    desi = calc_geometry("Desi")
    assert desi["primary"] == 7 and desi["nascent"] == 4, f"Gematria mismatch on Desi: {desi}"

    corpus = CORPUS_TXT.read_text(encoding="utf-8", errors="ignore")
    books = corpus.split("<|endoftext|>")
    facets = json.loads(LEXICON_JSON.read_text(encoding="utf-8"))
    geo_descs = parse_geometry_descriptions()
    iching_names = parse_iching_names()

    # Find eligible characters with >= 25 passages
    candidates = []
    for entry in ROSTER:
        book_txt = next((b for b in books if entry["book_marker"].lower() in b[:2000].lower()), None)
        if not book_txt:
            continue
        passages = extract_passages(book_txt, entry["search"], max_passages=80)
        if len(passages) >= 25:
            candidates.append((entry, passages))
    if not candidates:
        raise RuntimeError("No eligible public-domain characters found in stage0_gutenberg.txt")

    chosen, passages = rng.choice(candidates)
    name = chosen["name"]
    print(f"[Exam] Selected: {name} (from {chosen['book_marker']}, {len(passages)} passages)")

    # Load FacetJepaTeacher
    ckpt = torch.load(TEACHER_PT, map_location="cpu", weights_only=False)
    teacher = FacetJepaTeacher(emb_dim=ckpt["emb_dim"], hidden=256)
    teacher.load_state_dict(ckpt["state_dict"])
    teacher.eval()

    # Embed passages + Persona/Core/Hitch prototypes
    persona_texts = [
        f"{f['persona'].get('Name', '')}: {f['persona'].get('Motivation', '')} {f['persona'].get('Avoid', '')}"
        for f in facets
    ]
    core_texts = [f"{f.get('core', '')}: {f.get('core_text', '')}" for f in facets]
    hitch_texts = [f"{f.get('hitch', '')}: {f.get('hitch_text', '')}" for f in facets]

    all_txt = passages + persona_texts + core_texts + hitch_texts
    embs = ollama_embed(all_txt, batch_size=32)
    p_embs = embs[: len(passages)]
    off = len(passages)
    per_embs = embs[off : off + 24]
    cor_embs = embs[off + 24 : off + 48]
    hit_embs = embs[off + 48 : off + 72]

    # Step A: Score passages for Hitches, Age & Scale FIRST
    p_mean = p_embs.mean(axis=0)
    p_mean /= max(np.linalg.norm(p_mean), 1e-6)
    def norm_rows(m: np.ndarray) -> np.ndarray:
        n = np.linalg.norm(m, axis=1, keepdims=True)
        return m / np.maximum(n, 1e-6)

    p_norm = norm_rows(p_embs)
    hit_norm = norm_rows(hit_embs)
    sim_hit = p_norm @ hit_norm.T  # [N_passages, 24]
    best_hit_scores = sim_hit.max(axis=0)
    top_hit_facets = np.argsort(-best_hit_scores)[:3].tolist()

    hitches = []
    for k, fi in enumerate(top_hit_facets):
        pi = int(np.argmax(sim_hit[:, fi]))
        tier = "Flaw" if k < 2 else "Quirk"
        bane = 11 if k == 0 else (9 if k == 1 else 6)
        b_info = BOON_TABLE[bane]
        hitches.append({
            "tier": tier,
            "hitch_type": f"{facets[fi]['name']} ({facets[fi]['hitch']})",
            "gnarl": f"{facets[fi]['name']} ({facets[fi]['gnarl']})",
            "bane": bane,
            "marks": b_info[1],
            "ruins": b_info[0],
            "citation": passages[pi][:220] + ("..." if len(passages[pi]) > 220 else ""),
        })

    # Age & Scale (Adult=0 baseline; Hero-tier with 3 Hitches -> Scale 0)
    age_category = "Adult"
    scale = 0
    char_type = "Hero" if len(hitches) >= 3 else "Grunt"
    center = 13 + scale

    # Step B: 13 + Scale Facet Stat Block (Bayesian-shrunk tanh around human average)
    with torch.no_grad():
        wt = torch.tensor(p_embs, dtype=torch.float32)
        zt = torch.zeros_like(wt)
        f_logits, _, _, _ = teacher(wt, zt)
        f_probs = torch.sigmoid(f_logits).numpy()  # [N_passages, 24]

    mean_f = f_probs.mean(axis=0)
    n_p = len(passages)
    tau = 0.22
    lam = 0.45
    max_dev = 6
    stat_block = []
    hex1_bits = 0
    hex2_bits = 0
    for pidx, (ya, yi) in enumerate(PAIRS):
        delta_raw = float(mean_f[ya] - mean_f[yi])
        dev = int(round(max_dev * math.tanh(delta_raw / (tau + lam / math.sqrt(n_p)))))
        y_boon = max(1, center + dev)
        n_boon = max(1, center - dev)
        y_scope = SCOPE_RULER.get(y_boon, "Extreme")
        n_scope = SCOPE_RULER.get(n_boon, "Extreme")
        stat_block.append({
            "yang_facet": FACET_NAMES[ya], "yang_boon": y_boon, "yang_scope": y_scope,
            "yin_facet": FACET_NAMES[yi], "yin_boon": n_boon, "yin_scope": n_scope,
            "raw_delta": round(delta_raw, 4),
        })
        bit = 1 if y_boon > n_boon else 0
        if pidx < 6:
            hex1_bits |= (bit << pidx)
        else:
            hex2_bits |= (bit << (pidx - 6))

    changing_lines = [i + 1 for i in range(6) if ((hex1_bits ^ hex2_bits) >> i) & 1]

    # Step C: Persona, Core, Atomic Grade-1 Proficiencies & Skill Annexes
    per_scores = norm_rows(per_embs) @ p_mean
    cor_scores = norm_rows(cor_embs) @ p_mean
    best_per = int(np.argmax(per_scores))
    best_cor = int(np.argmax(cor_scores))

    # Extract high-frequency candidate headwords from passages
    wc = Counter()
    for p in passages:
        for w in re.findall(r"\b[A-Za-z]{4,14}\b", p.lower()):
            if w not in STOPWORDS:
                wc[w] += 1
    top_words = [w.capitalize() for w, _ in wc.most_common(45)]
    tw_embs = ollama_embed(top_words, batch_size=32)
    with torch.no_grad():
        tw_t = torch.tensor(tw_embs, dtype=torch.float32)
        fl, _, al, _ = teacher(tw_t, torch.zeros_like(tw_t))
        fp = torch.sigmoid(fl).numpy()
        ap = torch.sigmoid(al).numpy()

    profs = []
    for i, w in enumerate(top_words):
        if ap[i] >= 0.65:
            fi = int(np.argmax(fp[i]))
            profs.append({
                "name": w,
                "facet": FACET_NAMES[fi],
                "facet_idx": fi,
                "confidence": round(float(fp[i, fi]), 3),
                "atomicity": round(float(ap[i]), 3),
            })
        if len(profs) >= 8:
            break

    # Build 2 Skill Annexes from top distinct-Facet atomic Proficiencies
    boon_by_facet = {}
    for row in stat_block:
        boon_by_facet[row["yang_facet"]] = row["yang_boon"]
        boon_by_facet[row["yin_facet"]] = row["yin_boon"]

    annexes = []
    if len(profs) >= 4:
        pairs_idx = [(0, 1), (2, 3)]
        for r_i, c_i in pairs_idx:
            rp, cp = profs[r_i], profs[c_i]
            rv = BOON_TABLE[min(40, boon_by_facet.get(rp["facet"], 13))][2]
            cv = BOON_TABLE[min(40, boon_by_facet.get(cp["facet"], 13))][2]
            sb = value_to_boon(rv + cv)
            s_info = BOON_TABLE[sb]
            annexes.append({
                "type": "Skill",
                "name": f"{rp['name']} / {cp['name']}",
                "root": f"{rp['name']} ({rp['facet']})",
                "channel": f"{cp['name']} ({cp['facet']})",
                "tangle": rp["facet"],
                "value": rv + cv,
                "boon": sb,
                "dice": s_info[3],
                "draw_play": f"{s_info[0]}/1",
            })

    # Exact Name Geometry cross-check
    geo = calc_geometry(name)
    geo_info = geo_descs.get(geo["primary"], {"name": geo["primary_name"], "desc": ""})
    geo_emb = ollama_embed([f"{geo_info['name']}: {geo_info['desc']}"])[0]
    geo_emb /= max(np.linalg.norm(geo_emb), 1e-6)
    geo_align = float(geo_emb @ p_mean)

    exam = {
        "character": name,
        "source_book": chosen["book_marker"],
        "passages_analyzed": len(passages),
        "age_category": age_category,
        "character_type": char_type,
        "scale": scale,
        "baseline_center": center,
        "geometry": geo,
        "geometry_description": geo_info["desc"],
        "geometry_story_alignment": round(geo_align, 3),
        "persona": f"{facets[best_per]['persona'].get('Name', '')} ({facets[best_per]['name']})",
        "core": f"{facets[best_cor].get('core', '')} ({facets[best_cor]['name']})",
        "stat_block": stat_block,
        "iching": {
            "present_logical": hex1_bits,
            "present_name": iching_names.get(hex1_bits, f"Hex#{hex1_bits}"),
            "future_logical": hex2_bits,
            "future_name": iching_names.get(hex2_bits, f"Hex#{hex2_bits}"),
            "changing_lines": changing_lines,
        },
        "proficiencies": profs,
        "hitches": hitches,
        "annexes": annexes,
    }

    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    out_path = EXAMS_DIR / f"exam_001_{slug}.json"
    out_path.write_text(json.dumps(exam, indent=2), encoding="utf-8")
    print(json.dumps(exam, indent=2))
    print(f"\n[Saved] {out_path}")


def record_feedback(exam_path: Path, corr_path: Path) -> None:
    rec = {
        "exam": json.loads(exam_path.read_text(encoding="utf-8")),
        "corrections": json.loads(corr_path.read_text(encoding="utf-8")),
    }
    FEEDBACK_JSONL.parent.mkdir(parents=True, exist_ok=True)
    with FEEDBACK_JSONL.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(rec) + "\n")
    print(f"Appended feedback to {FEEDBACK_JSONL}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--record-feedback", nargs=2, metavar=("EXAM_JSON", "CORRECTIONS_JSON"))
    args = ap.parse_args()
    if args.record_feedback:
        record_feedback(Path(args.record_feedback[0]), Path(args.record_feedback[1]))
    else:
        run_exam(seed=args.seed)


if __name__ == "__main__":
    main()
