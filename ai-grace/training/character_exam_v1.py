#!/usr/bin/env python3
"""Level 1 Public-Domain Character Reverse-Engineer & Active-Learning Exam (V2) for T13-GRACE.

Two-stage pipeline grounded in author critique (Exam #1 Robin Hood):
  - Stage 1 (Offline Literary Fact Extraction via local `gemma4:e4b`, plain modern English,
    zero T13 jargon): distills 20 diverse character passages from `stage0_gutenberg.txt` into
    broad atomic capabilities, named location/group Descendants, defining actions/traits,
    and real flaws/duties/hazards.
  - Stage 2 (100% Grace 24-Facet JEPA + Deterministic Canonical T13 Rules):
      * Separates Grade-1 Atomic Proficiencies from Location/Lore Descendants
      * Infers Age, Hitches & Scale FIRST, enforcing exact T13 Tier bounds
        (`Quirk <= Facet/2`, `Flaw <= Facet`, `Woe > Facet`)
      * Computes `13 + Scale` 12-pair Facet balance (`Yang + Yin = 26 + 2*Scale`)
        with canonical `Hamlet -> World` Boon ruler
      * Computes exact Name Geometry (Gematria/Nascent/Facade/Soul) & I-Ching Hexagrams
      * Weaves 2-Thread Skill Annexes with exact `Boons.md` Value -> Boon -> Dice

Supports `--character <name>`, `--seed <int>`, and `--record-feedback <exam_json> <corr_json>`.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import re
import urllib.request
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
OLLAMA_CHAT_URL = "http://127.0.0.1:11434/api/chat"
EMBED_MODEL = "bge-m3:latest"
FACT_MODEL = "gemma4:e2b"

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

ROSTER = [
    {
        "name": "Robin Hood",
        "book_marker": "THE MERRY ADVENTURES OF ROBIN HOOD",
        "search": ["Robin Hood", "Robin"],
        "aliases": ["Robin Hood", "Robin", "Rob", "Bob", "Robbin", "Loxley", "Robin of Locksley", "Earl of Huntingdon"],
    },
    {
        "name": "Little John",
        "book_marker": "THE MERRY ADVENTURES OF ROBIN HOOD",
        "search": ["Little John"],
        "aliases": ["Little John", "John Little", "John"],
    },
    {
        "name": "Sheriff of Nottingham",
        "book_marker": "THE MERRY ADVENTURES OF ROBIN HOOD",
        "search": ["Sheriff"],
        "aliases": ["Sheriff of Nottingham", "The Sheriff", "Sheriff"],
    },
    {
        "name": "Carmilla",
        "book_marker": "Carmilla",
        "search": ["Carmilla"],
        "aliases": ["Carmilla", "Mircalla", "Millarca", "Countess Karnstein"],
    },
    {
        "name": "Cavor",
        "book_marker": "The First Men In The Moon",
        "search": ["Cavor"],
        "aliases": ["Cavor", "Mr. Cavor"],
    },
]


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
    for m in re.finditer(r"'Hexagram_Name'\s*=>\s*'([^']+)'.*?'Logical'\s*=>\s*(\d+)", src, re.S):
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


def parse_resolved_hitch_edges() -> dict[int, str]:
    facets_php = REPO_MAIN / "wordpress_legacy" / "includes" / "class-t13-ne-facets.php"
    if not facets_php.exists():
        return {}
    src = facets_php.read_text(encoding="utf-8", errors="ignore")
    starts = [m.start() for m in re.finditer(r"(?:array\s*\(|\[)\s*'FacetIndex'\s*=>\s*\d+", src)]
    out: dict[int, str] = {}
    for i, st in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else src.find("];", st)
        blk = src[st:end]
        im = re.search(r"'FacetIndex'\s*=>\s*(\d+)", blk)
        rm = re.search(r"'Resolved_Hitch'\s*=>\s*'([^']+)'", blk)
        if im and rm:
            out[int(im.group(1))] = rm.group(1).strip()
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
        payload = json.dumps({"model": EMBED_MODEL, "input": batch}).encode("utf-8")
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


def extract_literary_facts(name: str, book: str, passages: list[str]) -> dict:
    """Offline Stage-1 factual extraction via local gemma4:e4b (zero T13 terminology)."""
    digest = "\n---\n".join(p[:320] for p in passages[:18])
    prompt = f"""Analyze the literary character "{name}" from "{book}" based on these excerpts.
Respond ONLY with a valid JSON object matching this exact schema (plain modern English, no markdown, no RPG jargon):
{{
  "age_category": "Kid" | "Young-Adult" | "Adult" | "Aged",
  "experience_tier": "Fresh" | "Experienced" | "Veteran" | "Maxed",
  "is_supernatural_or_legendary": boolean,
  "capabilities_and_domains": ["8 to 12 single broad atomic nouns/verbs like Bow, Arrows, Sword, Robbery, Forests, Woodcraft, Disguise, Stealth, Alchemy, Medicine — NO proper place names, NO filler words"],
  "location_and_lore_descendants": ["2 to 4 named places, items, or groups from the book"],
  "defining_actions_and_traits": ["8 to 10 concise modern-English sentences describing what the character actually does, fights for, excels at, and how they behave"],
  "resolved_past_struggles": ["1 to 3 past hardships, wars, crusades, or early flaws the character already survived or overcame"],
  "flaws_duties_and_hazards": [
    {{"summary": "concise real flaw, moral duty, compulsion, defensive vulnerability, or curse", "trigger": "broad single-word trigger", "severity": "minor" | "major" | "extreme"}}
  ]
}}

Note: Use "Veteran" for seasoned characters with past wars, crusades, or many adventures; "Experienced" for mid-career characters; "Fresh" only for novices or youths just starting out.

Excerpts:
{digest}"""

    for model in (FACT_MODEL, "gemma4:e2b"):
        try:
            payload = json.dumps({
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "format": "json",
                "stream": False,
                "think": False,
            }).encode("utf-8")
            req = urllib.request.Request(
                OLLAMA_CHAT_URL,
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=180) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            content = data.get("message", {}).get("content", "").strip()
            return json.loads(content)
        except Exception as e:
            print(f"  [warn] fact extractor {model} failed: {e}")
    raise RuntimeError("Both gemma4:e4b and gemma4:e2b failed to return valid JSON facts.")


def extract_passages(book_text: str, terms: list[str], max_passages: int = 36) -> list[str]:
    paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", book_text)]
    pat = re.compile("|".join(re.escape(t) for t in terms), re.I)
    hits = [p for p in paras if 80 <= len(p) <= 650 and pat.search(p)]
    if len(hits) <= max_passages:
        return hits
    step = len(hits) / max_passages
    return [hits[int(i * step)] for i in range(max_passages)]


def norm_rows(m: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(m, axis=1, keepdims=True)
    return m / np.maximum(n, 1e-6)


def run_exam(seed: int | None = None, character: str | None = None) -> None:
    rng = random.Random(seed)
    EXAMS_DIR.mkdir(parents=True, exist_ok=True)

    desi = calc_geometry("Desi")
    assert desi["primary"] == 7 and desi["nascent"] == 4, f"Gematria mismatch on Desi: {desi}"

    corpus = CORPUS_TXT.read_text(encoding="utf-8", errors="ignore")
    books = corpus.split("<|endoftext|>")
    facets = json.loads(LEXICON_JSON.read_text(encoding="utf-8"))
    geo_descs = parse_geometry_descriptions()
    iching_names = parse_iching_names()
    resolved_edges = parse_resolved_hitch_edges()

    candidates = []
    for entry in ROSTER:
        if character and entry["name"].lower() != character.lower():
            continue
        book_txt = next((b for b in books if entry["book_marker"].lower() in b[:2000].lower()), None)
        if not book_txt:
            continue
        passages = extract_passages(book_txt, entry["search"], max_passages=36)
        if len(passages) >= 15:
            candidates.append((entry, passages))
    if not candidates:
        raise RuntimeError(f"No eligible public-domain character found for filter={character!r}")

    chosen, passages = rng.choice(candidates)
    name = chosen["name"]
    print(f"[Exam V2] Selected: {name} (from {chosen['book_marker']}, {len(passages)} passages)")

    # Stage 1: Offline plain-English literary facts
    facts = extract_literary_facts(name, chosen["book_marker"], passages)
    cap_words = [str(w).strip() for w in facts.get("capabilities_and_domains", []) if str(w).strip()]
    descendants = [str(d).strip() for d in facts.get("location_and_lore_descendants", []) if str(d).strip()]
    traits = [str(t).strip() for t in facts.get("defining_actions_and_traits", []) if str(t).strip()]
    raw_hitches = facts.get("flaws_duties_and_hazards", [])[:4]
    raw_resolved = facts.get("resolved_past_struggles", [])[:3]
    age_category = facts.get("age_category", "Adult")
    exp_tier = str(facts.get("experience_tier", "Experienced"))
    if exp_tier not in ("Fresh", "Experienced", "Veteran", "Maxed"):
        exp_tier = "Experienced"
    is_supernatural = bool(facts.get("is_supernatural_or_legendary", False))

    # Stage 2: Load Grace's FacetJepaTeacher
    ckpt = torch.load(TEACHER_PT, map_location="cpu", weights_only=False)
    teacher = FacetJepaTeacher(emb_dim=ckpt["emb_dim"], hidden=256)
    teacher.load_state_dict(ckpt["state_dict"])
    teacher.eval()

    persona_texts = [
        f"{f['persona'].get('Name', '')}: {f['persona'].get('Motivation', '')} {f['persona'].get('Avoid', '')}"
        for f in facets
    ]
    core_texts = [f"{f.get('core', '')}: {f.get('core_text', '')}" for f in facets]
    hitch_texts = [f"{f.get('hitch', '')}: {f.get('hitch_text', '')}" for f in facets]
    hit_summaries = [f"{h.get('summary', '')} (trigger: {h.get('trigger', '')})" for h in raw_hitches]

    all_txt = traits + cap_words + passages[:12] + persona_texts + core_texts + hitch_texts + hit_summaries
    embs = ollama_embed(all_txt, batch_size=32)

    o = 0
    tr_embs = embs[o : o + len(traits)]; o += len(traits)
    cp_embs = embs[o : o + len(cap_words)]; o += len(cap_words)
    ps_embs = embs[o : o + min(12, len(passages))]; o += min(12, len(passages))
    per_embs = embs[o : o + 24]; o += 24
    cor_embs = embs[o : o + 24]; o += 24
    hit_proto_embs = embs[o : o + 24]; o += 24
    hit_sum_embs = embs[o : o + len(hit_summaries)]

    # Weighted Facet evidence: traits (1.5) + capabilities (1.2) + passages (0.3)
    def score_embs(arr: np.ndarray) -> np.ndarray:
        if len(arr) == 0:
            return np.zeros((0, 24), dtype=np.float32)
        with torch.no_grad():
            t = torch.tensor(arr, dtype=torch.float32)
            fl, _, al, _ = teacher(t, torch.zeros_like(t))
            return torch.sigmoid(fl).numpy(), torch.sigmoid(al).numpy()

    tr_f, _ = score_embs(tr_embs)
    cp_f, cp_a = score_embs(cp_embs)
    ps_f, _ = score_embs(ps_embs)

    # Combine weighted mean Facet signal
    weights = []
    mats = []
    if len(tr_f):
        mats.append(tr_f.mean(axis=0)); weights.append(1.5)
    if len(cp_f):
        mats.append(cp_f.mean(axis=0)); weights.append(1.2)
    if len(ps_f):
        mats.append(ps_f.mean(axis=0)); weights.append(0.3)
    mean_f = np.average(np.stack(mats, axis=0), axis=0, weights=weights)

    # Scale FIRST from Age + Experience Tier + Supernatural/Legendary
    age_scale = {"New-born": -4, "Infant": -3, "Kid": -2, "Young-Adult": -1, "Adult": 0, "Aged": 0}.get(age_category, 0)
    exp_scale = {"Fresh": 0, "Experienced": 1, "Veteran": 2, "Maxed": 3}.get(exp_tier, 1)
    scale = age_scale + exp_scale + (1 if is_supernatural else 0)
    center = 13 + scale

    # Build 13 + Scale 12-pair Stat Block (SCOPE_RULER indexed by boon - scale per Plots-in-T13.md)
    tau = 0.16
    max_dev = 6
    stat_block = []
    boon_by_facet: dict[str, int] = {}
    hex1_bits = 0
    hex2_bits = 0
    for pidx, (ya, yi) in enumerate(PAIRS):
        delta_raw = float(mean_f[ya] - mean_f[yi])
        dev = int(round(max_dev * math.tanh(delta_raw / tau)))
        y_boon = max(1, center + dev)
        n_boon = max(1, center - dev)
        assert y_boon + n_boon == 26 + 2 * scale or y_boon == 1 or n_boon == 1
        stat_block.append({
            "yang_facet": FACET_NAMES[ya], "yang_boon": y_boon, "yang_scope": SCOPE_RULER.get(y_boon - scale, "Extreme"),
            "yin_facet": FACET_NAMES[yi], "yin_boon": n_boon, "yin_scope": SCOPE_RULER.get(n_boon - scale, "Extreme"),
            "raw_delta": round(delta_raw, 4),
        })
        boon_by_facet[FACET_NAMES[ya]] = y_boon
        boon_by_facet[FACET_NAMES[yi]] = n_boon
        bit = 1 if y_boon > n_boon else 0
        if pidx < 6:
            hex1_bits |= (bit << pidx)
        else:
            hex2_bits |= (bit << (pidx - 6))
    changing_lines = [i + 1 for i in range(6) if ((hex1_bits ^ hex2_bits) >> i) & 1]

    # Hitches with STRICT T13 Tier bounds (Quirk <= Facet/2, Flaw <= Facet, Woe > Facet)
    hitches = []
    if len(hit_sum_embs):
        sim = norm_rows(hit_sum_embs) @ norm_rows(hit_proto_embs).T
        used_facets: set[int] = set()
        for idx_h, h in enumerate(raw_hitches):
            order = np.argsort(-sim[idx_h])
            fi = next((int(c) for c in order if int(c) not in used_facets), int(order[0]))
            used_facets.add(fi)
            f_name = facets[fi]["name"]
            f_boon = boon_by_facet.get(f_name, center)
            sev = str(h.get("severity", "major")).lower()
            if sev == "extreme" and is_supernatural:
                tier = "Woe"
                bane = min(40, f_boon + 2)
            elif sev == "minor":
                tier = "Quirk"
                bane = max(2, min(max(4, round(f_boon * 0.45)), f_boon // 2))
            else:
                tier = "Flaw"
                bane = max(4, min(max(8, round(f_boon * 0.80)), f_boon))
            b_info = BOON_TABLE[bane]
            hitches.append({
                "tier": tier,
                "hitch_type": f"{f_name} ({facets[fi]['hitch']})",
                "gnarl": f"{f_name} ({facets[fi]['gnarl']})",
                "facet_boon": f_boon,
                "bane": bane,
                "marks": b_info[1],
                "ruins": b_info[0],
                "trigger": h.get("trigger", ""),
                "summary": h.get("summary", ""),
            })

    # Resolved Hitches (from past struggles / Experience Tier)
    min_resolved = {"Fresh": 0, "Experienced": 1, "Veteran": 2, "Maxed": 3}.get(exp_tier, 0)
    resolved_hitches = []
    res_texts = [str(s).strip() for s in raw_resolved if str(s).strip()]
    while len(res_texts) < min_resolved:
        res_texts.append("Surviving earlier trials and conflicts")
    if res_texts:
        res_embs = ollama_embed(res_texts[:3], batch_size=16)
        r_sim = norm_rows(res_embs) @ norm_rows(hit_proto_embs).T
        used_r: set[int] = set()
        for r_idx, r_sum in enumerate(res_texts[:3]):
            order = np.argsort(-r_sim[r_idx])
            fi = next((int(c) for c in order if int(c) not in used_r), int(order[0]))
            used_r.add(fi)
            resolved_hitches.append({
                "tier": "Resolved (Edge)",
                "facet": facets[fi]["name"],
                "resolved_hitch_edge": resolved_edges.get(fi, f"{facets[fi]['name']} Edge"),
                "summary": r_sum,
            })

    total_hitches = len(hitches) + len(resolved_hitches)
    char_type = "Demon" if any(h["tier"] == "Woe" for h in hitches) else ("Hero" if total_hitches >= 3 else "Grunt")

    # Atomic Proficiencies (Grade-1 filter: single/short broad headwords only)
    profs = []
    for i, w in enumerate(cap_words):
        n_w = len(w.split())
        if n_w <= 2 and cp_a[i] >= 0.55:
            fi = int(np.argmax(cp_f[i]))
            profs.append({
                "name": w,
                "facet": FACET_NAMES[fi],
                "confidence": round(float(cp_f[i, fi]), 3),
                "atomicity": round(float(cp_a[i]), 3),
            })

    # Persona & Core matched against trait profile
    p_mean = tr_embs.mean(axis=0) if len(tr_embs) else ps_embs.mean(axis=0)
    p_mean /= max(np.linalg.norm(p_mean), 1e-6)
    best_per = int(np.argmax(norm_rows(per_embs) @ p_mean))
    best_cor = int(np.argmax(norm_rows(cor_embs) @ p_mean))

    # Build Annexes: Skills (2 Threads) + Talents (3 Threads for Experienced/Veteran/Maxed)
    annexes = []
    if len(profs) >= 3 and exp_tier in ("Experienced", "Veteran", "Maxed"):
        rp, cp, up = profs[0], profs[1], profs[2]
        rv = BOON_TABLE[min(40, boon_by_facet.get(rp["facet"], center))][2]
        cv = BOON_TABLE[min(40, boon_by_facet.get(cp["facet"], center))][2]
        uv = BOON_TABLE[min(40, boon_by_facet.get(up["facet"], center))][2]
        tb = value_to_boon(rv + cv + uv)
        t_info = BOON_TABLE[tb]
        annexes.append({
            "type": "Talent",
            "name": f"{rp['name']} / {cp['name']} ({up['name']})",
            "root": f"{rp['name']} ({rp['facet']})",
            "channel": f"{cp['name']} ({cp['facet']})",
            "umbral": f"{up['name']} ({up['facet']})",
            "tangle": rp["facet"],
            "value": rv + cv + uv,
            "boon": tb,
            "dice": t_info[3],
            "draw_play": f"{t_info[0]}/2",
            "grt": 1,
        })
    if len(profs) >= 4:
        for r_i, c_i in ((0, 1), (2, 3)):
            rp, cp = profs[r_i], profs[c_i]
            rv = BOON_TABLE[min(40, boon_by_facet.get(rp["facet"], center))][2]
            cv = BOON_TABLE[min(40, boon_by_facet.get(cp["facet"], center))][2]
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

    # Exact Name Geometry cross-check + Nominative Alternates sweep
    geo = calc_geometry(name)
    geo_info = geo_descs.get(geo["primary"], {"name": geo["primary_name"], "desc": ""})
    alias_list = list(dict.fromkeys([name] + chosen.get("aliases", [])))
    unique_gnums = sorted({calc_geometry(a)["primary"] for a in alias_list})
    g_texts = [f"{geo_descs.get(g, {'name': GEOMETRY_NAMES[g]})['name']}: {geo_descs.get(g, {'desc': ''})['desc']}" for g in unique_gnums]
    g_embs = norm_rows(ollama_embed(g_texts, batch_size=16))
    g_align_map = {g: round(float(g_embs[idx] @ p_mean), 3) for idx, g in enumerate(unique_gnums)}
    geo_align = g_align_map.get(geo["primary"], 0.0)
    nominative_alternates = []
    for alias in alias_list:
        ag = calc_geometry(alias)
        nominative_alternates.append({
            "alias": alias,
            "primary": ag["primary"],
            "primary_name": ag["primary_name"],
            "nascent": ag["nascent"],
            "facade": ag["facade"],
            "soul": ag["soul"],
            "story_alignment": g_align_map.get(ag["primary"], 0.0),
        })
    nominative_alternates.sort(key=lambda x: -x["story_alignment"])

    exam = {
        "exam_version": "v2",
        "character": name,
        "source_book": chosen["book_marker"],
        "passages_analyzed": len(passages),
        "age_category": age_category,
        "experience_tier": exp_tier,
        "is_supernatural_or_legendary": is_supernatural,
        "character_type": char_type,
        "scale": scale,
        "baseline_center": center,
        "geometry": geo,
        "geometry_description": geo_info["desc"],
        "geometry_story_alignment": round(geo_align, 3),
        "nominative_alternates": nominative_alternates,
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
        "location_and_lore_descendants": descendants,
        "hitches": hitches,
        "resolved_hitches": resolved_hitches,
        "annexes": annexes,
    }

    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    out_path = EXAMS_DIR / f"exam_v2_{slug}.json"
    out_path.write_text(json.dumps(exam, indent=2), encoding="utf-8")
    print(json.dumps(exam, indent=2))
    print(f"\n[Saved] {out_path}")


def record_feedback(exam_path: Path, corr_path: Path) -> None:
    rec = {
        "exam_file": exam_path.name,
        "corrections": json.loads(corr_path.read_text(encoding="utf-8")),
    }
    FEEDBACK_JSONL.parent.mkdir(parents=True, exist_ok=True)
    with FEEDBACK_JSONL.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(rec) + "\n")
    print(f"Appended feedback to {FEEDBACK_JSONL}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--character", type=str, default=None)
    ap.add_argument("--record-feedback", nargs=2, metavar=("EXAM_JSON", "CORRECTIONS_JSON"))
    args = ap.parse_args()
    if args.record_feedback:
        record_feedback(Path(args.record_feedback[0]), Path(args.record_feedback[1]))
    else:
        run_exam(seed=args.seed, character=args.character)


if __name__ == "__main__":
    main()
