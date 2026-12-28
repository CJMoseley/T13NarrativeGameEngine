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
CORPUS_STAGE1 = DISTILL_OUT / "local_corpus" / "stage1_novels_lore.txt"
LEXICON_JSON = DISTILL_OUT / "t13_facet_lexicon.json"
TEACHER_PT = DISTILL_OUT / "facet_jepa_bge.pt"
EXAMS_DIR = DISTILL_OUT / "exams"
FEEDBACK_JSONL = DISTILL_OUT / "canonical_char_feedback.jsonl"
GEOMETRY_PHP = REPO_MAIN / "wordpress_legacy" / "includes" / "class-t13-ne-geometry.php"
ICHING_PHP = REPO_MAIN / "wordpress_legacy" / "includes" / "class-t13-ne-iching.php"
DICE_PHP = REPO_MAIN / "wordpress_legacy" / "includes" / "class-t13-ne-dice.php"

_STD_SIDES = {4, 6, 8, 10, 12, 20}


def parse_canonical_dice() -> dict[int, str]:
    """Parse canonical T13 Normal Dice from class-t13-ne-dice.php (prefer Main=true, then standard polyhedra)."""
    if not DICE_PHP.exists():
        return {b: BOON_TABLE[b][3] for b in BOON_TABLE}
    src = DICE_PHP.read_text(encoding="utf-8", errors="ignore")
    by_boon: dict[int, list[tuple[str, bool]]] = {}
    for m in re.finditer(r"array\(([^)]+)\)", src):
        blk = m.group(1)
        if "Dice_Id" not in blk:
            continue
        dm = re.search(r"'Die'\s*=>\s*'([^']+)'", blk)
        mm = re.search(r"'Main'\s*=>\s*(true|false)", blk)
        bm = re.search(r"'Boon'\s*=>\s*'(\d+)'", blk)
        if dm and bm:
            by_boon.setdefault(int(bm.group(1)), []).append((dm.group(1), mm.group(1) == "true" if mm else False))

    def _rank(item: tuple[str, bool]) -> tuple:
        die, is_main = item
        dm = re.match(r"(\d+)d(\d+)([+-]\d+)?$", die)
        if not dm:
            return (9, 9, 9, 9, 9, 9)
        n, s, mod = int(dm.group(1)), int(dm.group(2)), int(dm.group(3) or 0)
        return (0 if is_main else 1, 0 if s in _STD_SIDES else 1, 0 if mod == 0 else (1 if mod > 0 else 2), abs(mod), n, -s)

    out: dict[int, str] = {}
    for b in range(1, 41):
        opts = by_boon.get(b, [])
        if opts:
            out[b] = sorted(opts, key=_rank)[0][0]
        elif b in BOON_TABLE:
            out[b] = BOON_TABLE[b][3]
    return out


def boon_die(boon: int, dice_map: dict[int, str]) -> str:
    b = max(1, min(40, int(boon)))
    if b in dice_map:
        return dice_map[b]
    return BOON_TABLE[b][3]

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


def scope_label(base: int) -> str:
    if base <= 6:
        return "Minimal"
    if base == 7:
        return "Severely Weak"
    if base == 8:
        return "Markedly Weak"
    if base == 9:
        return "Deficient"
    if base == 10:
        return "Poor"
    if base == 11:
        return "Weak"
    if base == 12:
        return "Below Avg"
    return SCOPE_RULER.get(base, "Omniversal")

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
        "source": "stage0",
        "book_marker": "The First Men In The Moon",
        "search": ["Cavor"],
        "aliases": ["Joseph Cavor", "Selwyn Cavor", "Cavor", "Mr. Cavor", "Professor Cavor"],
        "pov_exclude": "Bedford (narrator/businessman/colonizer)",
        "pronouns": "he/him",
        "canonical_structure": "Detailed",
        "origin_keywords": ["cavorite", "metal", "helium", "gravitation", "physics", "furnace", "laboratory", "sphere", "experiment", "scientific"],
        "max_mortal_scale": 1,
        "canonical_note": "Victorian experimental scientist. Cavorite and the Lunar Sphere are Descendants owning Gravity Shielding / Lunar Transit Annexes (NOT Cavor's personal skills).",
    },
    {
        "name": "Fiona Talbot",
        "full_written_name": "Fiona Henry-Canute-Victoria-Henry Gordon-Setter Talbot",
        "source": "stage1",
        "primary_doc_index": 42,
        "first_person_pov": False,
        "book_marker": "Ironmaster (Local Novel)",
        "search": ["Fiona"],
        "pov_exclude": "Admiral Talbot (a separate male mercenary commander — do NOT mix Admiral Talbot into Fiona Talbot)",
        "pronouns": "she/her",
        "canonical_structure": "Detailed",
        "aliases": [
            "Fiona Talbot",
            "Fiona",
            "Fi",
            "Detective Sergeant Fiona Talbot",
            "Fiona Henry-Canute-Victoria-Henry Gordon-Setter Talbot",
        ],
    },
    {
        "name": "Desi",
        "source": "stage1",
        "book_marker": "Paradox War / An0ma1y (Local Novels)",
        "search": ["Desi"],
        "aliases": ["Desi", "Desi Clary", "Des"],
        "pronouns": "she/her",
        "primary_doc_index": 0,
        "first_person_pov": True,
        "alt_keywords": ["Royal Engineer", "tank", "Yuàn Wàng", "other Desi", "another Desi", "local Desi", "Grey", "all the Desis", "every Desi"],
        "canonical_structure": "Full_Gestalt",
        "canonical_note": "Full Character (Gestalt) and Prime Anomaly of the Sway table. Core Desi Clary (1995 Liverpool) is a student microbiologist and sci-fi/RPG nerd. Femites are a Symbiotic Descendant owning comms/sensing/hacking Annexes (NOT Desi's personal skills).",
    },
    {
        "name": "Teucoi",
        "source": "stage1",
        "book_marker": "Paradox War / An0ma1y (Local Novels)",
        "search": ["Teucoi"],
        "aliases": ["Teucoi"],
    },
    {
        "name": "Garner",
        "source": "stage1",
        "book_marker": "Paradox War / An0ma1y (Local Novels)",
        "search": ["Garner"],
        "aliases": ["Garner"],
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


def _strip_html_simple(s: str) -> str:
    s = re.sub(r"<[^>]+>", " ", s)
    s = s.replace("&apos;", "'").replace("&#39;", "'").replace("&amp;", "&")
    return re.sub(r"\s+", " ", s).strip()


def parse_iching_names() -> dict[int, tuple[str, str]]:
    if not ICHING_PHP.exists():
        return {}
    src = ICHING_PHP.read_text(encoding="utf-8", errors="ignore")
    out: dict[int, tuple[str, str]] = {}
    for m in re.finditer(
        r"'Hexagram_Name'\s*=>\s*'([^']+)'.*?'Logical'\s*=>\s*(\d+).*?'Hexagram_Text'\s*=>\s*'((?:\\.|[^'])*)'",
        src,
        re.S,
    ):
        out[int(m.group(2))] = (m.group(1), _strip_html_simple(m.group(3).replace("\\'", "'")))
    return out


def parse_geometry_descriptions() -> dict[int, dict]:
    if not GEOMETRY_PHP.exists():
        return {}
    src = GEOMETRY_PHP.read_text(encoding="utf-8", errors="ignore")
    out: dict[int, dict] = {}
    starts = [m.start() for m in re.finditer(r"array\s*\(\s*'Name'\s*=>\s*'[^']+'\s*,\s*'Geometry'\s*=>\s*\d+", src)]
    for i, st in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else src.find(");", st)
        blk = src[st:end]
        def _gf(k: str) -> str:
            mm = re.search(rf"'{re.escape(k)}'\s*=>\s*'((?:\\.|[^'])*)'", blk, re.S)
            return _strip_html_simple(mm.group(1).replace("\\'", "'")) if mm else ""
        gm = re.search(r"'Geometry'\s*=>\s*(\d+)", blk)
        if not gm:
            continue
        gnum = int(gm.group(1))
        name = _gf("Name")
        desc = _gf("Geometry_Description")
        goal = _gf("Goal")
        gift = _gf("Gift")
        full = (
            f"{name}: {desc} "
            f"Goal ({goal}): {_gf('Goal_Description')} "
            f"Gift ({gift}): {_gf('Gift_Description')} "
            f"Chi: {_gf('Chi')} Yang: {_gf('Yang')} Yin: {_gf('Yin')} Stress: {_gf('Stress')}"
        )
        out[gnum] = {"name": name, "desc": desc, "goal": goal, "gift": gift, "full_profile": full}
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


def load_character_feedback(name: str, include_character_specific: bool = True) -> str:
    """Load prior author corrections from canonical_char_feedback.jsonl for active learning."""
    if not FEEDBACK_JSONL.exists():
        return ""
    notes: list[str] = []
    for line in FEEDBACK_JSONL.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            rec = json.loads(line)
        except Exception:
            continue
        corr = rec.get("corrections", {})
        if not isinstance(corr, dict):
            continue
        if rec.get("exam_file") == "global_rule":
            for v in corr.values():
                notes.append(f"GLOBAL RULE: {v}")
        elif include_character_specific and str(corr.get("character", "")).lower() == name.lower():
            summary_parts = [f"{k}={v}" for k, v in corr.items() if k not in ("character", "pronouns")]
            if summary_parts:
                notes.append(f"PRIOR AUTHOR FEEDBACK ({name}): " + "; ".join(summary_parts[:5]))
    return "\n".join(notes[-8:])


def extract_literary_facts(
    name: str,
    book: str,
    passages: list[str],
    pov_exclude: str | None = None,
    canonical_note: str | None = None,
    author_feedback: str = "",
    lore_passages: list[str] | None = None,
) -> dict:
    """Offline Stage-1 factual extraction via local gemma4:e2b/e4b (zero T13 terminology, Core ONLY)."""
    digest = "\n---\n".join(p[:360] for p in passages[:24])
    lore_block = ""
    if lore_passages:
        lore_digest = "\n---\n".join(p[:340] for p in lore_passages[:6])
        lore_block = (
            "\n\n--- BACKGROUND WORLD LORE (setting/species context ONLY — do NOT assume the character personally led or navigated these political organizations unless the character excerpts explicitly state so) ---\n"
            + lore_digest
        )
    extra_notes = []
    if pov_exclude:
        extra_notes.append(f"IMPORTANT: Exclude traits, greed, and actions belonging to {pov_exclude}; extract ONLY {name}'s own qualities.")
    if canonical_note:
        extra_notes.append(f"IMPORTANT: {canonical_note}")
    if author_feedback:
        extra_notes.append("AUTHOR CORRECTIONS (follow strictly):\n" + author_feedback)
    notes_block = ("\n" + "\n".join(extra_notes) + "\n") if extra_notes else ""
    prompt = f"""Analyze the literary character "{name}" from "{book}" based on these excerpts.{notes_block}
Infer real human competencies, hobbies, disciplines, species/physiology, quirks/curses, and Descendant equipment from BEHAVIOR, EVENTS, and OUTCOMES (do NOT expect literal skill names in the prose; do NOT lift incidental prose verbs like "races" from "my mind races").
Respond ONLY with a valid JSON object matching this exact schema (plain modern English, no markdown, no RPG jargon):
{{
  "age_category": "Kid" | "Young-Adult" | "Adult" | "Aged",
  "experience_tier": "Fresh" | "Experienced" | "Veteran" | "Maxed",
  "character_structure": "Detailed" | "Full_Gestalt",
  "is_innately_supernatural_or_cosmic": boolean,
  "species_anatomy_and_stigma": "Concise description of the character's physical form, species/heritage (e.g. human vs non-human, animal-headed/Theriocephalic, undead, construct), natural physical senses/traits (fur, muzzle, scent, fangs, tail, etc.), and any social prejudice or stigma attached to their form.",
  "antagonists_threats_and_evidence": ["List every enemy, hostile construct, attacker, trap, or impounded piece of evidence mentioned in the excerpts — these are NOT owned by the character and MUST NEVER be placed in descendants"],
  "persona_motivation_and_avoidance": "2 to 3 plain-English sentences describing what motivates the character emotionally (curiosity, puzzle-solving, discovery, solitude, crafting, rebellion, etc.), what they avoid, and their shadow flaw. Do NOT frame scientists or anomalies as leaders seeking command/followers.",
  "core_identity_and_knack": "2 to 3 plain-English sentences describing who the character really is at their core, the environment/domain they naturally master, and their innate knack.",
  "capabilities_and_domains": ["12 to 16 DISTINCT real single English words or canonical in-world nouns. NO CamelCase glued words (NEVER write OlfactoryMemory, ArrestTechniques, or EvidenceCollection — use real single English words like Scent, Memory, Arrest, Evidence, Tracking, Investigation, Law, Procedure!). NO Descendant-only abilities."],
  "named_skills": [
    {{"name": "idiomatic English/T13 skill name", "threads": ["SingleWord1", "SingleWord2"], "description": "one concise sentence"}}
  ],
  "named_talents": [
    {{"name": "idiomatic talent name", "threads": ["SingleWord1", "SingleWord2", "SingleWord3"], "description": "one concise sentence"}}
  ],
  "named_powers": [
    {{"name": "idiomatic power name (empty list [] for mortal civilian characters)", "threads": ["W1", "W2", "W3", "W4", "W5"], "description": "one concise sentence"}}
  ],
  "descendants": [
    {{
      "name": "e.g. Cavorite / Lunar Sphere, Femites, or Theriocephalic (Gordon-Setter Talbot)",
      "descendant_type": "Species/Body" | "Item" | "Vehicle" | "Symbiote" | "Location" | "Pact/Faction",
      "summary": "one concise sentence",
      "annexes": [{{"name": "idiomatic Descendant Annex name", "type": "Skill" | "Talent" | "Power", "threads": ["Word1", "Word2"]}}],
      "hitches": ["optional Descendant hitch/upkeep/stigma"]
    }}
  ],
  "defining_actions_and_traits": ["8 to 10 concise modern-English sentences describing what the character actually does, excels at, and how they behave"],
  "weaknesses_and_blindspots": ["4 to 6 concise modern-English sentences describing what the character is BAD at, physically fragile in, socially blind to, or lacks"],
  "resolved_past_struggles": ["1 to 3 past hardships, wars, crusades, or early flaws the character already survived or overcame"],
  "flaws_duties_and_hazards": [
    {{"summary": "concise real flaw, moral duty, compulsion, species stigma, defensive vulnerability, or curse", "trigger": "broad single-word trigger", "severity": "minor" | "major" | "extreme"}}
  ]
}}

Notes:
- ONLY include in "descendants" what the character IS (non-human species/body/lineage with innate traits, e.g. Theriocephalic/Gordon-Setter physiology), OWNS, CARRIES, or BELONGS TO (e.g. police force, guild, political league). NEVER include enemies, hostile machines, or impounded evidence!
- EVERY Proficiency word may be used in AT MOST ONE Character Annex (named_powers / named_talents / named_skills) — ZERO reuse across Annexes! Upgrade a Skill into a Talent/Power if a core discipline spans multiple roles.
- Every thread word in named_skills, named_talents, and named_powers MUST be drawn from capabilities_and_domains so the character's Proficiencies actually live inside their Annexes (zero orphan Proficiencies, zero reuse across Annexes).
- Provide 3 to 5 disjoint "named_skills" (2 unique words each) and 1 "named_talent" (3 unique words).
- Leave "named_powers" as [] unless the character is "Full_Gestalt" or "is_innately_supernatural_or_cosmic" is true.

Excerpts:
{digest}{lore_block}"""

    for model in (FACT_MODEL, "gemma4:e4b"):
        try:
            payload = json.dumps({
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "format": "json",
                "stream": False,
                "think": False,
                "options": {"num_ctx": 8192, "num_predict": 4096},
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
    raise RuntimeError("Both gemma4:e2b and gemma4:e4b failed to return valid JSON facts.")


def extract_alternates_facts(
    name: str,
    book: str,
    alt_passages: list[str],
    canonical_note: str | None = None,
) -> list[dict]:
    """Dedicated Stage-1 extraction for Gestalt Alternate identities (strictly isolated from Core)."""
    digest = "\n---\n".join(p[:300] for p in alt_passages[:12])
    note = f"\nNote: {canonical_note}\n" if canonical_note else ""
    prompt = f"""List 3 to 5 distinct alternate identities/versions of "{name}" actually mentioned in these excerpts from "{book}".{note}
Respond ONLY with a valid JSON object matching this exact schema (plain modern English, no markdown):
{{
  "detailed_alternates": [
    {{
      "name": "short alternate identity name (e.g. Royal Engineer Corporal Desi, Tank-Driver Desi, Yuàn Wàng, Grey-Working Roboticist Desi)",
      "alt_type": "Quantum Alternate",
      "similarity": "Similar" | "Related",
      "integration": "Integrated" | "Coalesced",
      "summary": "one concise sentence describing this alternate",
      "proficiencies": ["2 to 4 single real English words"],
      "signature_skill": {{"name": "2-word skill title", "threads": ["Word1", "Word2"]}}
    }}
  ]
}}

Excerpts:
{digest}{lore_block}"""
    for model in (FACT_MODEL, "gemma4:e4b"):
        try:
            payload = json.dumps({
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "format": "json",
                "stream": False,
                "think": False,
                "options": {"num_ctx": 8192, "num_predict": 2048},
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
            parsed = json.loads(content)
            return parsed.get("detailed_alternates", []) if isinstance(parsed, dict) else []
        except Exception as e:
            print(f"  [warn] alternates extractor {model} failed: {e}")
    return []


def extract_passages(
    book_text: str,
    terms: list[str],
    max_passages: int = 36,
    origin_keywords: list[str] | None = None,
) -> list[str]:
    paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", book_text)]
    pat = re.compile("|".join(re.escape(t) for t in terms), re.I)
    hits = [p for p in paras if 80 <= len(p) <= 650 and pat.search(p)]
    if origin_keywords:
        o_pat = re.compile("|".join(re.escape(k) for k in origin_keywords), re.I)
        early_cutoff = int(len(book_text) * 0.35)
        early_paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", book_text[:early_cutoff])]
        origin_hits = [p for p in early_paras if 80 <= len(p) <= 650 and o_pat.search(p)]
        o_target = int(max_passages * 0.45)
        if len(origin_hits) > o_target:
            step = len(origin_hits) / o_target
            origin_hits = [origin_hits[int(i * step)] for i in range(o_target)]
        rest_target = max(1, max_passages - len(origin_hits))
        rest_hits = [p for p in hits if p not in origin_hits]
        if len(rest_hits) > rest_target:
            step = len(rest_hits) / rest_target
            rest_hits = [rest_hits[int(i * step)] for i in range(rest_target)]
        return origin_hits + rest_hits
    if len(hits) <= max_passages:
        return hits
    step = len(hits) / max_passages
    return [hits[int(i * step)] for i in range(max_passages)]


BANNED_GLUED_WORDS = {
    "holographprojection", "weapondesign", "dataanalysis", "anomalydetection",
    "mentalprocess", "multi-threadoperation", "multithreadoperation",
    "sensoryoverload", "intensifiedexposure", "races",
}

CANONICAL_ANCHOR_FACETS: dict[str, list[int]] = {
    "control": [3],         # Dominion
    "science": [10],        # Key
    "toon": [9, 7],         # Jeer, Heresy
    "toons": [9, 7],        # Jeer, Heresy
    "physics": [14, 10],    # Orthodox, Key
    "chemistry": [12, 2],   # Miasma, Craft
    "metallurgy": [2, 1],   # Craft, Burden
    "smithing": [2, 1],     # Craft, Burden
    "engineering": [2],     # Craft
    "technology": [2],      # Craft
    "tech": [2],            # Craft
    "microbiology": [13, 10], # Nature, Key
    "biology": [13, 10],    # Nature, Key
    "astronomy": [22, 10],  # Yonder, Key
    "astrophysics": [22, 10], # Yonder, Key
    "astrogation": [22, 10],  # Yonder, Key
    "studying": [14, 16],   # Orthodox, Quiet
    "study": [14, 16],      # Orthodox, Quiet
    "reading": [14, 16],    # Orthodox, Quiet
    "books": [14, 16],      # Orthodox, Quiet
    "research": [14, 10],   # Orthodox, Key
    "fiction": [7, 0],      # Heresy, Awe
    "scifi": [7, 0],        # Heresy, Awe
    "media": [7, 0],        # Heresy, Awe
    "trivia": [7, 14],      # Heresy, Orthodox
    "break": [5, 7],        # Fury, Heresy
    "malfunction": [5, 7],  # Fury, Heresy
    "technogremlin": [5, 7], # Fury, Heresy
    "gremlin": [5, 7],      # Fury, Heresy
    "poke": [11, 9],        # Liberty, Jeer
    "buttons": [11, 9],     # Liberty, Jeer
    "mathematics": [14, 10], # Orthodox, Key
    "mechanics": [2, 14],    # Craft, Orthodox
    "relativity": [14, 10],  # Orthodox, Key
    "calculation": [14, 10], # Orthodox, Key
    "scent": [10, 13],       # Key, Nature
    "smells": [10, 13],      # Key, Nature
    "pheromones": [10, 13],  # Key, Nature
    "forensics": [10, 14],   # Key, Orthodox
}

GLUED_SUFFIX_RE = re.compile(
    r"^[a-z]{4,}(projection|design|analysis|detection|operation|process|overload|exposure)$"
)


def is_valid_atomic_word(word: str) -> bool:
    """Structural guard: rejects glued AI compounds & CamelCase WITHOUT requiring verbatim prose matches."""
    w = word.strip()
    if not w or " " in w or "_" in w or "-" in w:
        return False
    if re.search(r"[a-z][A-Z]", w):
        return False
    wl = w.lower()
    if wl in BANNED_GLUED_WORDS:
        return False
    if GLUED_SUFFIX_RE.match(wl):
        return False
    return True


_COMMON_CAP_STOPWORDS = {
    "There", "Their", "These", "Those", "Where", "Which", "While", "After", "Before",
    "About", "Could", "Would", "Should", "Might", "Never", "Again", "Still", "Under",
    "Other", "First", "Every", "Being", "Having", "Without", "Through", "Because",
    "Between", "Chapter", "Maybe", "Perhaps", "Nothing", "Something", "Anything",
    "Everything", "Someone", "Anyone", "Everyone", "Inside", "Outside", "Against",
    "Another", "Right", "Wrong", "Would", "Shall", "Since", "Until", "Though",
}


def extract_world_lore_passages(
    book_txt: str,
    char_passages: list[str],
    exclude_terms: list[str],
    pov_exclude: str | None = None,
    max_lore: int = 8,
) -> list[str]:
    """General 2-hop world-lore retrieval: pulls rare capitalized species/faction/setting nouns."""
    joined = " ".join(char_passages)
    excl_l = {t.lower() for t in exclude_terms}
    if pov_exclude:
        for tok in re.findall(r"[A-Z][a-z]{3,}", pov_exclude.split("(")[0]):
            excl_l.add(tok.lower())
    cand_counts: dict[str, int] = {}
    for tok in re.findall(r"\b[A-Z][a-z]{4,}(?:-[A-Z][a-z]+)?\b", joined):
        if tok in _COMMON_CAP_STOPWORDS or tok.lower() in excl_l:
            continue
        cand_counts[tok] = cand_counts.get(tok, 0) + 1
    rare_terms: list[str] = []
    for tok, cnt in sorted(cand_counts.items(), key=lambda x: -x[1]):
        if cnt < 2:
            continue
        book_cnt = len(re.findall(r"\b" + re.escape(tok) + r"\b", book_txt))
        if 3 <= book_cnt <= 120:
            rare_terms.append(tok)
        if len(rare_terms) >= 10:
            break
    if not rare_terms:
        return []
    char_set = set(char_passages)
    paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", book_txt)]
    scored: list[tuple[int, str]] = []
    for p in paras:
        if not (80 <= len(p) <= 700) or p in char_set:
            continue
        hits = sum(1 for t in rare_terms if re.search(r"\b" + re.escape(t) + r"\b", p))
        if hits >= 1:
            if re.search(r"species|born|league|rights|equality|abomination|prejudice|origin|invent|substance|society", p, re.I):
                hits += 2
            scored.append((hits, p))
    scored.sort(key=lambda x: -x[0])
    out: list[str] = []
    for _, p in scored:
        if p not in out:
            out.append(p)
        if len(out) >= max_lore:
            break
    return out


def boon_adjective(facet_entry: dict, boon: int) -> str:
    adjs = facet_entry.get("facet_adjectives", [])
    if not adjs:
        return ""
    best = min(adjs, key=lambda a: abs(int(a.get("boon", 13)) - boon))
    return str(best.get("adjective", ""))
def norm_rows(m: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(m, axis=1, keepdims=True)
    return m / np.maximum(n, 1e-6)


def centered_sim(protos: np.ndarray, query: np.ndarray) -> np.ndarray:
    """Mean-centered cosine similarity to eliminate embedding hubness bias."""
    mu = protos.mean(axis=0, keepdims=True)
    pc = norm_rows(protos - mu)
    qc = query - mu[0]
    qc = qc / max(float(np.linalg.norm(qc)), 1e-6)
    return pc @ qc


def classify_personality_and_geometry(
    name: str,
    facts: dict,
    facets: list[dict],
    geo_descs: dict[int, dict],
) -> dict:
    """Structured reasoned classification of Persona, Core, and Geometry (fixes bge-m3 hubness)."""
    persona_lines = "\n".join(
        f"- {f['persona'].get('Name', '')} ({f['name']}): "
        f"{f['persona'].get('Motivation', '')[:150]} | Avoids: {f['persona'].get('Avoid', '')[:100]}"
        for f in facets
    )
    core_lines = "\n".join(
        f"- {f.get('core', '')} ({f['name']}): {f.get('core_text', '')[:150]}"
        for f in facets
    )
    geo_lines = "\n".join(
        f"- {g} {geo_descs[g]['name']} | Goal={geo_descs[g]['goal']} | Gift={geo_descs[g]['gift']} | {geo_descs[g]['desc'][:150]}"
        for g in sorted(geo_descs)
    )
    hitch_lines = "\n".join(
        f"- {f['name']}: {f.get('hitch', '')} ({f.get('hitch_text', '')[:90]})"
        for f in facets
    )
    pair_guide = (
        "1. Awe (charm/awe/majesty) vs Jeer (wit/mockery/cynicism)\n"
        "2. Gossamer (light/agile/poor) vs Burden (heavy/wealthy/encumbered)\n"
        "3. Craft (making/mechanics/skill) vs Nature (instinct/biology/wild)\n"
        "4. Dominion (command/authority/followers) vs Yonder (range/travel/distance)\n"
        "5. Key (insight/mystery/perception) vs Enigma (secrecy/stealth/riddle)\n"
        "6. Fury (rage/aggression/impulse) vs Quiet (calm/restraint/patience)\n"
        "7. Heresy (subversive/rule-breaking/weird) vs Orthodox (procedural/lawful/knowledge)\n"
        "8. Zeal (passion/urgency/drive) vs Inertia (endurance/patience/routine)\n"
        "9. Liberty (freedom/luck/improvisation) vs Wyrd (fate/duty/law/judgment)\n"
        "10. Phoenix (renewal/fire/vitality) vs Miasma (decay/poison/chemistry)\n"
        "11. Trial (offensive/contest/combat) vs Rook (cautious/defensive/protective)\n"
        "12. Sin (selfish/immoral/wicked) vs Virtue (good/moral/decent)"
    )
    raw_hitches_txt = "\n".join(
        f"- [{i}] {h.get('summary', '')} (trigger: {h.get('trigger', '')})"
        for i, h in enumerate(facts.get("flaws_duties_and_hazards", [])[:4])
    )
    prompt = f"""Classify the character "{name}" against the 24 canonical Personas, 24 canonical Cores, 13 canonical Geometries, 12 Facet Pairs, and 24 Hitch Types below.

Character profile:
- Species/Anatomy/Stigma: {facts.get('species_anatomy_and_stigma', '')}
- Motivation & Avoidance: {facts.get('persona_motivation_and_avoidance', '')}
- Core Identity & Knack: {facts.get('core_identity_and_knack', '')}
- Defining Actions & Traits: {'; '.join(str(x) for x in facts.get('defining_actions_and_traits', [])[:8])}
- Weaknesses & Blindspots: {'; '.join(str(x) for x in facts.get('weaknesses_and_blindspots', [])[:5])}
- Flaws/Duties/Hazards:
{raw_hitches_txt}

Anti-hubness rules (FOLLOW STRICTLY):
- Do NOT choose Fiend unless the character is genuinely selfish, ruthless, and callously harms others for personal gratification (confident or tough detectives/heroes are NOT Fiends!).
- Do NOT choose Leader unless the character primarily seeks followers and command.
- Do NOT choose Crafter unless the character is an artisan/maker who physically manufactures or crafts objects — detectives, trackers, or characters with heightened senses (e.g. acute smell or danger sense) match Sensor!
- Do NOT choose Pentagon merely because the character appears in an adventure story — choose Pentagon ONLY if their core personality is a restless, reckless, freedom-loving thrill-seeker.
- Do NOT default procedural/disciplined characters to Orthodox (Bias) unless they genuinely suffer from closed-minded prejudice or confirmation bias! Persecution/prejudice suffered by a minority matches Dominion (Social) or Jeer (Odd); sensory overload matches Yonder (Loss-of-Sense) or Awe (Irrational).
- Evaluate the 12 Facet pairs holistically (do NOT inflate Fury/Dominion from a single snarl or rank title; rate a good, decent character with negative Sin/Virtue lean so Virtue > Sin).

24 Personas:
{persona_lines}

24 Cores:
{core_lines}

13 Geometries:
{geo_lines}

12 Yang/Yin Facet Pairs (lean from -5 Yin to +5 Yang, 0 = average):
{pair_guide}

24 Canonical Hitch Types:
{hitch_lines}

Respond ONLY with a valid JSON object matching this schema:
{{
  "persona_top3": [{{"name": "exact Persona Name", "facet": "exact Facet Name", "reason": "one concise sentence"}}],
  "core_top3": [{{"name": "exact Core Name", "facet": "exact Facet Name", "reason": "one concise sentence"}}],
  "geometry_top3": [{{"geometry": 6, "name": "exact Geometry Name", "reason": "one concise sentence"}}],
  "facet_pair_leanings": [{{"yang": "Awe", "yin": "Jeer", "lean": 0}}],
  "hitch_facet_assignments": [{{"index": 0, "facet": "exact Facet Name", "reason": "one concise phrase"}}]
}}"""
    for model in (FACT_MODEL, "gemma4:e4b"):
        try:
            payload = json.dumps({
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "format": "json",
                "stream": False,
                "think": False,
                "options": {"num_ctx": 8192, "num_predict": 2048},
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
            print(f"  [warn] classify_personality_and_geometry {model} failed: {e}")
    return {}


def run_exam(seed: int | None = None, character: str | None = None, no_feedback: bool = False) -> None:
    rng = random.Random(seed)
    EXAMS_DIR.mkdir(parents=True, exist_ok=True)

    desi = calc_geometry("Desi")
    assert desi["primary"] == 7 and desi["nascent"] == 4, f"Gematria mismatch on Desi: {desi}"

    corpus = CORPUS_TXT.read_text(encoding="utf-8", errors="ignore")
    books = corpus.split("<|endoftext|>")
    stage1_txt = CORPUS_STAGE1.read_text(encoding="utf-8", errors="ignore") if CORPUS_STAGE1.exists() else ""
    facets = json.loads(LEXICON_JSON.read_text(encoding="utf-8"))
    geo_descs = parse_geometry_descriptions()
    iching_names = parse_iching_names()
    resolved_edges = parse_resolved_hitch_edges()
    dice_map = parse_canonical_dice()

    candidates = []
    stage1_docs = stage1_txt.split("<|endoftext|>") if stage1_txt else []
    for entry in ROSTER:
        if character and entry["name"].lower() != character.lower():
            continue
        alt_passages: list[str] = []
        if entry.get("source") == "stage1":
            if entry.get("first_person_pov") and entry.get("primary_doc_index") is not None and entry["primary_doc_index"] < len(stage1_docs):
                p_doc = stage1_docs[entry["primary_doc_index"]]
                p_paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", p_doc)]
                opening = [p for p in p_paras[:80] if 80 <= len(p) <= 650][:8]
                core_pat = re.compile(r"\b(Desi|Femite|Femites|Toon|Toons|microbiolog|Liverpool|Dungeons)\b", re.I)
                mid_hits = [p for p in p_paras[80:] if 80 <= len(p) <= 650 and core_pat.search(p)]
                if len(mid_hits) > 10:
                    step = len(mid_hits) / 10
                    mid_hits = [mid_hits[int(i * step)] for i in range(10)]
                passages = opening + mid_hits
                if entry.get("alt_keywords"):
                    alt_pat = re.compile("|".join(re.escape(k) for k in entry["alt_keywords"]), re.I)
                    all_alt = []
                    for d_idx in (0, 38, 40):
                        if d_idx < len(stage1_docs):
                            dp = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", stage1_docs[d_idx])]
                            all_alt.extend([p for p in dp if 80 <= len(p) <= 650 and alt_pat.search(p)])
                    if len(all_alt) > 12:
                        step = len(all_alt) / 12
                        alt_passages = [all_alt[int(i * step)] for i in range(12)]
                    else:
                        alt_passages = all_alt
                book_txt = p_doc
            elif entry.get("primary_doc_index") is not None and entry["primary_doc_index"] < len(stage1_docs):
                p_doc = stage1_docs[entry["primary_doc_index"]]
                p_paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", p_doc)]
                pat_s = re.compile("|".join(re.escape(t) for t in entry["search"]), re.I)
                all_hits = [p for p in p_paras if 80 <= len(p) <= 650 and pat_s.search(p)]
                intro = all_hits[:6]
                rest = all_hits[6:]
                if len(rest) > 30:
                    step = len(rest) / 30
                    rest = [rest[int(i * step)] for i in range(30)]
                passages = intro + rest
                book_txt = p_doc
            else:
                book_txt = stage1_txt if stage1_txt else None
                passages = extract_passages(book_txt, entry["search"], max_passages=36) if book_txt else []
        else:
            book_txt = next((b for b in books if entry["book_marker"].lower() in b[:2000].lower()), None)
            passages = extract_passages(
                book_txt,
                entry["search"],
                max_passages=36,
                origin_keywords=entry.get("origin_keywords"),
            ) if book_txt else []
        if not book_txt:
            continue
        if len(passages) >= 12:
            candidates.append((entry, passages, alt_passages, book_txt))
    if not candidates:
        raise RuntimeError(f"No eligible public-domain character found for filter={character!r}")

    chosen, passages, alt_passages, book_txt = rng.choice(candidates)
    name = chosen["name"]
    lore_passages = extract_world_lore_passages(
        book_txt,
        passages,
        exclude_terms=chosen.get("search", []) + chosen.get("aliases", []),
        pov_exclude=chosen.get("pov_exclude"),
        max_lore=8,
    )
    print(f"[Exam V7] Selected: {name} (from {chosen['book_marker']}, {len(passages)} core + {len(lore_passages)} lore + {len(alt_passages)} alt passages, blind={no_feedback})")

    # Stage 1: Offline plain-English literary facts (Core ONLY + 2-hop world lore + optional feedback)
    author_feedback = load_character_feedback(name, include_character_specific=not no_feedback)
    facts = extract_literary_facts(
        name,
        chosen["book_marker"],
        passages,
        pov_exclude=chosen.get("pov_exclude"),
        canonical_note=chosen.get("canonical_note"),
        author_feedback=author_feedback,
        lore_passages=lore_passages if lore_passages else None,
    )
    species_anatomy = str(facts.get("species_anatomy_and_stigma", "")).strip()
    antagonists = [str(a).strip() for a in facts.get("antagonists_threats_and_evidence", []) if str(a).strip()]
    cap_words = [str(w).replace("_", " ").strip() for w in facts.get("capabilities_and_domains", []) if str(w).strip()]
    raw_descendants = facts.get("descendants", []) if isinstance(facts.get("descendants"), list) else []
    traits = [str(t).strip() for t in facts.get("defining_actions_and_traits", []) if str(t).strip()]
    weaknesses = [str(w).strip() for w in facts.get("weaknesses_and_blindspots", []) if str(w).strip()]
    persona_mot_text = str(facts.get("persona_motivation_and_avoidance", "")).strip() or " ".join(traits[:4])
    core_id_text = str(facts.get("core_identity_and_knack", "")).strip() or " ".join(traits[:4])
    raw_named_skills = facts.get("named_skills", []) if isinstance(facts.get("named_skills"), list) else []
    raw_named_talents = facts.get("named_talents", []) if isinstance(facts.get("named_talents"), list) else []
    raw_named_powers = facts.get("named_powers", []) if isinstance(facts.get("named_powers"), list) else []
    raw_hitches = facts.get("flaws_duties_and_hazards", [])[:4]
    raw_resolved = facts.get("resolved_past_struggles", [])[:3]
    age_category = facts.get("age_category", "Adult")
    exp_tier = str(facts.get("experience_tier", "Experienced"))
    if exp_tier not in ("Fresh", "Experienced", "Veteran", "Maxed"):
        exp_tier = "Experienced"
    if chosen.get("canonical_structure") == "Full_Gestalt" or alt_passages:
        char_structure = "Full_Gestalt"
    else:
        char_structure = "Detailed"
    raw_detailed_alts = (
        extract_alternates_facts(name, chosen["book_marker"], alt_passages, chosen.get("canonical_note"))
        if (char_structure == "Full_Gestalt" and alt_passages)
        else []
    )
    is_supernatural = bool(facts.get("is_innately_supernatural_or_cosmic", False))

    # Build canonical term -> Facet index map (lexicon roots/channels + explicit canonical rules)
    canon_term_facets: dict[str, list[int]] = {k: list(v) for k, v in CANONICAL_ANCHOR_FACETS.items()}
    for f in facets:
        fi_c = int(f["index"])
        for t in f.get("root_terms", []) + f.get("channel_terms", []) + [f.get("name", "")]:
            tl = t.strip().lower()
            if tl and tl not in canon_term_facets:
                canon_term_facets[tl] = [fi_c]

    # Stage 2: Load Grace's FacetJepaTeacher
    ckpt = torch.load(TEACHER_PT, map_location="cpu", weights_only=False)
    teacher = FacetJepaTeacher(emb_dim=ckpt["emb_dim"], hidden=256)
    teacher.load_state_dict(ckpt["state_dict"])
    teacher.eval()

    # Split Persona Motivation vs Avoid (REMOVE huge Shadow texts that polluted Fiend/Familiar)
    persona_mot_texts = [f"{f['persona'].get('Name', '')}: {f['persona'].get('Motivation', '')}" for f in facets]
    persona_avd_texts = [f"{f['persona'].get('Name', '')}: Avoids {f['persona'].get('Avoid', '')}" for f in facets]
    core_texts = [f"{f.get('core', '')}: {f.get('core_text', '')}" for f in facets]
    hitch_texts = [f"{f.get('hitch', '')}: {f.get('hitch_text', '')}" for f in facets]
    hit_summaries = [f"{h.get('summary', '')} (trigger: {h.get('trigger', '')})" for h in raw_hitches]

    all_txt = (
        traits
        + weaknesses
        + cap_words
        + passages[:12]
        + [persona_mot_text, core_id_text]
        + persona_mot_texts
        + persona_avd_texts
        + core_texts
        + hitch_texts
        + hit_summaries
    )
    embs = ollama_embed(all_txt, batch_size=32)

    o = 0
    tr_embs = embs[o : o + len(traits)]; o += len(traits)
    wk_embs = embs[o : o + len(weaknesses)]; o += len(weaknesses)
    cp_embs = embs[o : o + len(cap_words)]; o += len(cap_words)
    ps_embs = embs[o : o + min(12, len(passages))]; o += min(12, len(passages))
    per_query = embs[o]; o += 1
    cor_query = embs[o]; o += 1
    per_mot_embs = embs[o : o + 24]; o += 24
    per_avd_embs = embs[o : o + 24]; o += 24
    cor_embs = embs[o : o + 24]; o += 24
    hit_proto_embs = embs[o : o + 24]; o += 24
    hit_sum_embs = embs[o : o + len(hit_summaries)]

    # Weighted Facet evidence: traits (1.5) + capabilities (1.2) + passages (0.3)
    def score_embs(arr: np.ndarray) -> np.ndarray:
        if len(arr) == 0:
            return np.zeros((0, 24), dtype=np.float32), np.zeros((0,), dtype=np.float32)
        with torch.no_grad():
            t = torch.tensor(arr, dtype=torch.float32)
            fl, _, al, _ = teacher(t, torch.zeros_like(t))
            return torch.sigmoid(fl).numpy(), torch.sigmoid(al).numpy()

    tr_f, _ = score_embs(tr_embs)
    wk_f, _ = score_embs(wk_embs)
    cp_f, cp_a = score_embs(cp_embs)
    ps_f, _ = score_embs(ps_embs)

    # Combine weighted positive Facet signal, then subtract explicit negative weakness pull
    weights = []
    mats = []
    if len(tr_f):
        mats.append(tr_f.mean(axis=0)); weights.append(1.5)
    if len(cp_f):
        mats.append(cp_f.mean(axis=0)); weights.append(1.2)
    if len(ps_f):
        mats.append(ps_f.mean(axis=0)); weights.append(0.3)
    pos_f = np.average(np.stack(mats, axis=0), axis=0, weights=weights)
    neg_f = wk_f.mean(axis=0) if len(wk_f) else np.zeros(24, dtype=np.float32)
    net_f = pos_f - 0.65 * neg_f

    # Scale FIRST from Age + Experience Tier + Innately Supernatural/Cosmic (clamp mortal civilian scientists)
    age_scale = {"New-born": -4, "Infant": -3, "Kid": -2, "Young-Adult": -1, "Adult": 0, "Aged": 0}.get(age_category, 0)
    exp_scale = {"Fresh": 0, "Experienced": 1, "Veteran": 2, "Maxed": 3}.get(exp_tier, 1)
    scale = age_scale + exp_scale + (1 if is_supernatural else 0)
    if chosen.get("max_mortal_scale") is not None and not is_supernatural:
        scale = min(scale, int(chosen["max_mortal_scale"]))
    center = 13 + scale

    # Evidence-gated 13 + Scale 12-pair Stat Block with canonical Boon Adjectives & below-13 scope labels
    tau = 0.16
    max_dev = 6
    stat_block = []
    boon_by_facet: dict[str, int] = {}
    hex1_bits = 0
    hex2_bits = 0
    for pidx, (ya, yi) in enumerate(PAIRS):
        delta_raw = float(net_f[ya] - net_f[yi])
        strength = float(abs(pos_f[ya] - pos_f[yi]) + 0.65 * abs(neg_f[ya] - neg_f[yi]))
        conf_gate = float(np.clip(strength / 0.12, 0.35, 1.0))
        dev = int(round(max_dev * conf_gate * math.tanh(delta_raw / tau)))
        y_base = max(1, 13 + dev)
        n_base = max(1, 13 - dev)
        y_boon = max(1, y_base + scale)
        n_boon = max(1, n_base + scale)
        stat_block.append({
            "yang_facet": FACET_NAMES[ya],
            "yang_base": y_base,
            "yang_scale": scale,
            "yang_boon": y_boon,
            "yang_adjective": boon_adjective(facets[ya], y_boon),
            "yang_scope": scope_label(y_base),
            "yin_facet": FACET_NAMES[yi],
            "yin_base": n_base,
            "yin_scale": scale,
            "yin_boon": n_boon,
            "yin_adjective": boon_adjective(facets[yi], n_boon),
            "yin_scope": scope_label(n_base),
            "raw_delta": round(delta_raw, 4),
            "conf_gate": round(conf_gate, 3),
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
        sim = np.stack([centered_sim(hit_proto_embs, hit_sum_embs[j]) for j in range(len(hit_sum_embs))], axis=0)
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
        r_sim = np.stack([centered_sim(hit_proto_embs, res_embs[j]) for j in range(len(res_embs))], axis=0)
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
    if char_structure == "Full_Gestalt":
        char_type = "Full Character (Gestalt)"
    elif any(h["tier"] == "Woe" for h in hitches):
        char_type = "Demon"
    elif total_hitches >= 3:
        char_type = "Hero"
    else:
        char_type = "Grunt"

    # Alternate-leak guard: collect Alternate-only words for Full_Gestalt
    core_protected = {"toons", "toon", "poke", "technogremlin", "microbiology", "studying", "reading", "science"}
    alt_only_words: set[str] = set()
    if char_structure == "Full_Gestalt":
        for alt in raw_detailed_alts:
            if isinstance(alt, dict):
                for aw in alt.get("proficiencies", []):
                    awl = str(aw).strip().lower()
                    if awl and awl not in core_protected:
                        alt_only_words.add(awl)

    def _anchored_probs(raw_probs: np.ndarray, word: str) -> np.ndarray:
        p = raw_probs.copy()
        wl = word.strip().lower()
        if wl in canon_term_facets:
            for rank_idx, fi_a in enumerate(canon_term_facets[wl]):
                p[fi_a] += 0.65 - (0.08 * rank_idx)
        return p

    # Strict single-word atomic Proficiencies with structural glued-compound guard & canonical anchors
    profs = []
    prof_by_lower: dict[str, dict] = {}
    for i, w in enumerate(cap_words):
        if is_valid_atomic_word(w) and cp_a[i] >= 0.50:
            if w.lower() in alt_only_words or w.lower() in prof_by_lower:
                continue
            anchored = _anchored_probs(cp_f[i], w)
            fi = int(np.argmax(anchored))
            entry_p = {
                "name": w,
                "facet": FACET_NAMES[fi],
                "confidence": round(float(min(1.0, anchored[fi])), 3),
                "atomicity": round(float(cp_a[i]), 3),
            }
            profs.append(entry_p)
            prof_by_lower[w.lower()] = entry_p

    # Context-conditioned JEPA Facet resolver with canonical lexicon anchors
    def resolve_word_facet(word: str, context_text: str = "") -> str:
        wl = word.strip().lower()
        if not context_text and wl in prof_by_lower:
            return prof_by_lower[wl]["facet"]
        if context_text:
            batch = ollama_embed([word, context_text], batch_size=2)
            with torch.no_grad():
                wt = torch.tensor(batch[0:1], dtype=torch.float32)
                ct = torch.tensor(batch[1:2], dtype=torch.float32)
                fl, _, _, _ = teacher(wt, ct)
                raw_p = torch.sigmoid(fl).numpy()[0]
        else:
            w_emb = ollama_embed([word], batch_size=1)
            wf, _ = score_embs(w_emb)
            raw_p = wf[0]
        anchored = _anchored_probs(raw_p, word)
        return FACET_NAMES[int(np.argmax(anchored))]

    # Build Detailed Alternates with JEPA Facets (separate from Core Desi)
    detailed_alternates = []
    if char_structure == "Full_Gestalt":
        for alt in raw_detailed_alts:
            if not isinstance(alt, dict) or not alt.get("name"):
                continue
            alt_ctx = f"{alt.get('name', '')}: {alt.get('summary', '')}"
            alt_profs = []
            for aw in alt.get("proficiencies", []):
                aws = str(aw).strip()
                if is_valid_atomic_word(aws):
                    alt_profs.append({"name": aws, "facet": resolve_word_facet(aws, alt_ctx)})
            sig = alt.get("signature_skill", {})
            sig_obj = None
            if isinstance(sig, dict) and sig.get("name"):
                st = [str(t).strip() for t in sig.get("threads", []) if str(t).strip()][:2]
                if len(st) == 2:
                    st_f = [(t, resolve_word_facet(t, f"{sig['name']} ({alt_ctx})")) for t in st]
                    val = sum(BOON_TABLE[min(40, boon_by_facet.get(f, center))][2] for _, f in st_f)
                    sb = value_to_boon(val)
                    sig_obj = {
                        "name": str(sig["name"]).strip(),
                        "threads": [f"{t} ({f})" for t, f in st_f],
                        "boon": sb,
                        "dice": BOON_TABLE[sb][3],
                    }
            detailed_alternates.append({
                "name": str(alt["name"]).strip(),
                "alt_type": str(alt.get("alt_type", "Quantum Alternate")),
                "similarity": str(alt.get("similarity", "Similar")),
                "integration": str(alt.get("integration", "Integrated")),
                "summary": str(alt.get("summary", "")).strip(),
                "proficiencies": alt_profs,
                "signature_skill": sig_obj,
            })

    # Persona scored via 0.70 Motivation + 0.30 Avoid (NO Shadow pollution, NO f_prior)
    p_mean = tr_embs.mean(axis=0) if len(tr_embs) else ps_embs.mean(axis=0)
    p_mean /= max(np.linalg.norm(p_mean), 1e-6)
    per_scores = 0.70 * centered_sim(per_mot_embs, per_query) + 0.30 * centered_sim(per_avd_embs, per_query)
    cor_scores = centered_sim(cor_embs, cor_query)
    per_order = np.argsort(-per_scores)
    cor_order = np.argsort(-cor_scores)
    best_per = int(per_order[0])
    best_cor = int(cor_order[0])
    persona_top3 = [
        {"name": f"{facets[int(i)]['persona'].get('Name', '')} ({facets[int(i)]['name']})", "score": round(float(per_scores[int(i)]), 3)}
        for i in per_order[:3]
    ]
    core_top3 = [
        {"name": f"{facets[int(i)].get('core', '')} ({facets[int(i)]['name']})", "score": round(float(cor_scores[int(i)]), 3)}
        for i in cor_order[:3]
    ]

    # Build Named Character Annexes with STRICT T13 Proficiency Exclusivity (ZERO reuse across Annexes!)
    annexes = []
    used_profs: set[str] = set()

    def _assign_slot_roles(atype: str, count: int) -> list[str]:
        if atype == "Skill" or count == 2:
            return ["Root (Tangle)", "Channel"][:count]
        if count == 3:
            return ["Root (Tangle)", "Channel", "Umbral"]
        roles = ["Root", "Channel", "Tangle", "Umbral", "Nimbed", "Edge", "Glow", "Success"]
        return [roles[i] if i < len(roles) else "Free" for i in range(count)]

    def _build_annex(atype: str, aname: str, threads: list[str], desc: str = "", enforce_unique: bool = True) -> dict | None:
        aname = re.sub(r"\s*/\s*", " and ", str(aname)).strip()
        clean_t: list[str] = []
        seen_local: set[str] = set()
        for t in threads:
            ts = t.strip()
            tl = ts.lower()
            if not ts or not is_valid_atomic_word(ts) or tl in seen_local:
                continue
            if enforce_unique and tl in used_profs:
                continue
            seen_local.add(tl)
            clean_t.append(ts)
        min_req = 4 if atype == "Power" else (3 if atype == "Talent" else 2)
        if len(clean_t) < min_req:
            return None
        ctx_str = f"{aname}: {desc}" if desc else aname
        tf = [(t, resolve_word_facet(t, ctx_str)) for t in clean_t]
        slot_roles = _assign_slot_roles(atype, len(tf))
        slots = [
            {
                "slot": slot_roles[i],
                "proficiency": tf[i][0],
                "facet": tf[i][1],
                "facet_boon": boon_by_facet.get(tf[i][1], center),
            }
            for i in range(len(tf))
        ]
        val = sum(BOON_TABLE[min(40, boon_by_facet.get(f, center))][2] for _, f in tf)
        ab = value_to_boon(val)
        bi = BOON_TABLE[ab]
        play = 3 if atype == "Power" else (2 if atype == "Talent" else 1)
        dp = f"{bi[0]}/{play}"
        grt = 2 if atype == "Power" else (1 if atype == "Talent" else 0)
        if enforce_unique:
            for t, _ in tf:
                used_profs.add(t.lower())
        return {
            "type": atype,
            "name": aname,
            "slots": slots,
            "threads": [f"{t} ({f})" for t, f in tf],
            "raw_threads": [t for t, _ in tf],
            "tangle": tf[0][1],
            "value": val,
            "boon": ab,
            "draw": bi[0],
            "play": play,
            "score": bi[1],
            "dice": bi[3],
            "draw_play": dp,
            "grt": grt,
            "description": desc,
        }

    # 1. Powers (only for Full_Gestalt or innately supernatural/cosmic)
    if char_structure == "Full_Gestalt" or is_supernatural:
        for npw in raw_named_powers[:1]:
            if isinstance(npw, dict) and npw.get("name") and len(npw.get("threads", [])) >= 4:
                ax = _build_annex("Power", str(npw["name"]), list(npw["threads"])[:5], str(npw.get("description", "")))
                if ax:
                    annexes.append(ax)

    # 2. Talents (3 unique Threads)
    for ntl in raw_named_talents[:2]:
        if isinstance(ntl, dict) and ntl.get("name") and len(ntl.get("threads", [])) >= 3:
            ax = _build_annex("Talent", str(ntl["name"]), list(ntl["threads"])[:3], str(ntl.get("description", "")))
            if ax:
                annexes.append(ax)

    # 3. Skills (2 unique Threads)
    for nsk in raw_named_skills[:6]:
        if isinstance(nsk, dict) and nsk.get("name") and len(nsk.get("threads", [])) >= 2:
            ax = _build_annex("Skill", str(nsk["name"]), list(nsk["threads"])[:2], str(nsk.get("description", "")))
            if ax:
                annexes.append(ax)

    # Remaining unused atomic Proficiencies belong cleanly in Personality Proficiency Slots
    # (never synthetically stapled together with '/' into fake Skills or Talents).

    # Assert T13 Proficiency Exclusivity Law across all Character Annexes & unify proficiencies
    seen_char_threads: dict[str, str] = {}
    for ax in annexes:
        for rt in ax.get("raw_threads", []):
            rtl = rt.lower()
            assert rtl not in seen_char_threads, f"Duplicate Proficiency across Annexes: {rt}"
            seen_char_threads[rtl] = ax["name"]
            if rtl in prof_by_lower:
                prof_by_lower[rtl]["slot_location"] = f"Annex Slot ({ax['name']})"
            else:
                tf_lbl = next((x for x in ax.get("threads", []) if x.lower().startswith(rtl + " ")), "")
                m_f = re.search(r"\(([^)]+)\)", tf_lbl)
                new_p = {
                    "name": rt,
                    "facet": m_f.group(1) if m_f else ax["tangle"],
                    "confidence": 0.75,
                    "atomicity": 1.0,
                    "slot_location": f"Annex Slot ({ax['name']})",
                }
                profs.append(new_p)
                prof_by_lower[rtl] = new_p
    for p in profs:
        p.setdefault("slot_location", "Personality Proficiency Slot")
    personality_proficiency_slots = [p for p in profs if p.get("slot_location") == "Personality Proficiency Slot"]

    # Build structured Descendants with Antagonist Quarantine Filter
    antag_lowers = [a.lower() for a in antagonists]
    descendants = []
    for d in raw_descendants:
        if not isinstance(d, dict) or not d.get("name"):
            continue
        dn = str(d["name"]).strip()
        dnl = dn.lower()
        if any((al in dnl or dnl in al) for al in antag_lowers if len(al) >= 4):
            continue
        d_annexes = []
        for da in d.get("annexes", []):
            if not isinstance(da, dict) or not da.get("name"):
                continue
            d_type = str(da.get("type", "Skill"))
            if d_type not in ("Skill", "Talent", "Power"):
                d_type = "Skill"
            d_ax = _build_annex(
                d_type,
                str(da["name"]),
                list(da.get("threads", []))[:5],
                str(d.get("summary", "")),
                enforce_unique=False,
            )
            if d_ax:
                d_ax.pop("raw_threads", None)
                d_annexes.append(d_ax)
        descendants.append({
            "name": dn,
            "descendant_type": str(d.get("descendant_type", "Item")),
            "summary": str(d.get("summary", "")).strip(),
            "annexes": d_annexes,
            "hitches": [str(h).strip() for h in d.get("hitches", []) if str(h).strip()],
        })

    # Holistic Character Vector: 65% Story Traits + 20% Persona/Core + 15% Present/Future I-Ching
    p_info = iching_names.get(hex1_bits, (f"Hex#{hex1_bits}", ""))
    f_info = iching_names.get(hex2_bits, (f"Hex#{hex2_bits}", ""))
    iching_summary = f"Present: {p_info[0]} - {p_info[1]} Future: {f_info[0]} - {f_info[1]}"
    all_gnums = list(range(1, 14))
    g_texts = [geo_descs.get(g, {"full_profile": GEOMETRY_NAMES[g]})["full_profile"] for g in all_gnums]
    batch_extra = ollama_embed([iching_summary] + g_texts, batch_size=16)
    iching_emb = batch_extra[0]
    iching_emb = iching_emb / max(float(np.linalg.norm(iching_emb)), 1e-6)
    all13_embs = batch_extra[1:]

    pc_vec = per_mot_embs[best_per] + cor_embs[best_cor]
    pc_vec = pc_vec / max(float(np.linalg.norm(pc_vec)), 1e-6)
    holistic_vec = 0.65 * p_mean + 0.20 * pc_vec + 0.15 * iching_emb
    holistic_vec = holistic_vec / max(float(np.linalg.norm(holistic_vec)), 1e-6)

    g_sims = centered_sim(all13_embs, holistic_vec)
    g_fit_map = {all_gnums[i]: round(float(g_sims[i]), 3) for i in range(len(all_gnums))}
    ranked_13 = sorted(all_gnums, key=lambda g: -g_fit_map[g])
    g_rank_map = {g: r + 1 for r, g in enumerate(ranked_13)}

    calculated_best_fit_geometries = [
        {
            "rank": r + 1,
            "geometry": g,
            "name": geo_descs.get(g, {"name": GEOMETRY_NAMES[g]})["name"],
            "holistic_fit": g_fit_map[g],
            "goal": geo_descs.get(g, {}).get("goal", ""),
            "gift": geo_descs.get(g, {}).get("gift", ""),
        }
        for r, g in enumerate(ranked_13[:3])
    ]

    # Reasoned Persona, Core, Geometry, 12-pair Facet leanings & Hitch assignment (fixes bge-m3 hubness)
    cls_res = classify_personality_and_geometry(name, facts, facets, geo_descs)
    facet_by_name = {f["name"].lower(): f for f in facets}
    persona_by_name = {f["persona"].get("Name", "").lower(): f for f in facets}
    core_by_name = {f.get("core", "").lower(): f for f in facets}

    # Blend reasoned 12-pair leanings (65%) with neural JEPA deltas (35%) when provided
    lean_map: dict[tuple[str, str], int] = {}
    for lp in cls_res.get("facet_pair_leanings", []):
        if isinstance(lp, dict) and lp.get("yang") and lp.get("yin"):
            try:
                lv = max(-5, min(5, int(lp.get("lean", 0))))
                lean_map[(str(lp["yang"]).strip().lower(), str(lp["yin"]).strip().lower())] = lv
            except Exception:
                pass
    if lean_map:
        stat_block = []
        boon_by_facet = {}
        hex1_bits = 0
        hex2_bits = 0
        for pidx, (ya, yi) in enumerate(PAIRS):
            delta_raw = float(net_f[ya] - net_f[yi])
            strength = float(abs(pos_f[ya] - pos_f[yi]) + 0.65 * abs(neg_f[ya] - neg_f[yi]))
            conf_gate = float(np.clip(strength / 0.12, 0.35, 1.0))
            jepa_dev = max_dev * conf_gate * math.tanh(delta_raw / tau)
            yn_l, nn_l = FACET_NAMES[ya].lower(), FACET_NAMES[yi].lower()
            if (yn_l, nn_l) in lean_map:
                llm_dev = (lean_map[(yn_l, nn_l)] / 5.0) * max_dev
                dev = int(round(max(-max_dev, min(max_dev, 0.65 * llm_dev + 0.35 * jepa_dev))))
            else:
                dev = int(round(jepa_dev))
            y_base = max(1, 13 + dev)
            n_base = max(1, 13 - dev)
            y_boon = max(1, y_base + scale)
            n_boon = max(1, n_base + scale)
            stat_block.append({
                "yang_facet": FACET_NAMES[ya],
                "yang_base": y_base,
                "yang_scale": scale,
                "yang_boon": y_boon,
                "yang_die": boon_die(y_boon, dice_map),
                "yang_adjective": boon_adjective(facets[ya], y_boon),
                "yang_scope": scope_label(y_base),
                "yin_facet": FACET_NAMES[yi],
                "yin_base": n_base,
                "yin_scale": scale,
                "yin_boon": n_boon,
                "yin_die": boon_die(n_boon, dice_map),
                "yin_adjective": boon_adjective(facets[yi], n_boon),
                "yin_scope": scope_label(n_base),
                "raw_delta": round(delta_raw, 4),
                "conf_gate": round(conf_gate, 3),
            })
            boon_by_facet[FACET_NAMES[ya]] = y_boon
            boon_by_facet[FACET_NAMES[yi]] = n_boon
            bit = 1 if y_boon > n_boon else 0
            if pidx < 6:
                hex1_bits |= (bit << pidx)
            else:
                hex2_bits |= (bit << (pidx - 6))
        changing_lines = [i + 1 for i in range(6) if ((hex1_bits ^ hex2_bits) >> i) & 1]
    else:
        for r in stat_block:
            r["yang_die"] = boon_die(r["yang_boon"], dice_map)
            r["yin_die"] = boon_die(r["yin_boon"], dice_map)

    # Apply reasoned canonical Hitch facet assignments when provided
    hitch_assign_map: dict[int, dict] = {}
    for ha in cls_res.get("hitch_facet_assignments", []):
        if isinstance(ha, dict) and isinstance(ha.get("index"), int):
            hitch_assign_map[ha["index"]] = ha
    for idx_h, h_obj in enumerate(hitches):
        ha = hitch_assign_map.get(idx_h)
        if not ha:
            continue
        f_match = facet_by_name.get(str(ha.get("facet", "")).strip().lower())
        if f_match:
            f_nm = f_match["name"]
            f_boon = boon_by_facet.get(f_nm, center)
            h_obj["hitch_type"] = f"{f_nm} ({f_match['hitch']})"
            h_obj["gnarl"] = f"{f_nm} ({f_match['gnarl']})"
            h_obj["facet_boon"] = f_boon
            if h_obj["tier"] == "Quirk":
                bane = max(2, min(max(4, round(f_boon * 0.45)), f_boon // 2))
            elif h_obj["tier"] == "Flaw":
                bane = max(4, min(max(8, round(f_boon * 0.80)), f_boon))
            else:
                bane = min(40, f_boon + 2)
            h_obj["bane"] = bane
            h_obj["marks"] = BOON_TABLE[bane][1]
            h_obj["ruins"] = BOON_TABLE[bane][0]

    # Fix parenthetical stripping bug so "Sleuth (Key)" or "Sleuth" both resolve cleanly
    def _resolve_persona_or_core(item: dict, name_map: dict) -> dict | None:
        raw_nm = str(item.get("name", "")).strip()
        clean_nm = re.sub(r"\s*\([^)]*\)", "", raw_nm).strip().lower()
        fac_str = str(item.get("facet", "")).strip().lower()
        if not fac_str:
            pm = re.search(r"\(([^)]+)\)", raw_nm)
            if pm:
                fac_str = pm.group(1).strip().lower()
        return name_map.get(clean_nm) or facet_by_name.get(fac_str)

    # Moral alignment guardrail on bge-m3 fallback: penalize Fiend (Sin) when Virtue > Sin
    if boon_by_facet.get("Virtue", 13) > boon_by_facet.get("Sin", 13):
        sin_idx = FACET_NAMES.index("Sin")
        per_scores[sin_idx] -= 0.25

    cls_personas = []
    for cp_item in cls_res.get("persona_top3", [])[:3]:
        if not isinstance(cp_item, dict):
            continue
        f_match = _resolve_persona_or_core(cp_item, persona_by_name)
        if f_match:
            cls_personas.append({
                "name": f"{f_match['persona'].get('Name', '')} ({f_match['name']})",
                "reason": str(cp_item.get("reason", "")).strip(),
                "score": round(float(per_scores[int(f_match["index"])]), 3),
            })
    if cls_personas:
        cls_personas = [x for _, x in sorted(enumerate(cls_personas), key=lambda ix: -(0.08 * (3 - ix[0]) + ix[1]["score"]))]
        persona_top3 = cls_personas
        best_per_name = persona_top3[0]["name"]
        best_per = next((f["index"] for f in facets if f"{f['persona'].get('Name', '')} ({f['name']})" == best_per_name), best_per)

    cls_cores = []
    for cc_item in cls_res.get("core_top3", [])[:3]:
        if not isinstance(cc_item, dict):
            continue
        f_match = _resolve_persona_or_core(cc_item, core_by_name)
        if f_match:
            cls_cores.append({
                "name": f"{f_match.get('core', '')} ({f_match['name']})",
                "reason": str(cc_item.get("reason", "")).strip(),
                "score": round(float(cor_scores[int(f_match["index"])]), 3),
            })
    if cls_cores:
        cls_cores = [x for _, x in sorted(enumerate(cls_cores), key=lambda ix: -(0.08 * (3 - ix[0]) + ix[1]["score"]))]
        core_top3 = cls_cores
        best_cor_name = core_top3[0]["name"]
        best_cor = next((f["index"] for f in facets if f"{f.get('core', '')} ({f['name']})" == best_cor_name), best_cor)

    # Refresh Annex & Descendant Annex dice to canonical polyhedral Normal Dice
    for ax in annexes:
        ax["dice"] = boon_die(ax["boon"], dice_map)
    for d in descendants:
        for da in d.get("annexes", []):
            da["dice"] = boon_die(da["boon"], dice_map)

    cls_geos = []
    for cg_item in cls_res.get("geometry_top3", [])[:3]:
        if not isinstance(cg_item, dict):
            continue
        gnum = cg_item.get("geometry")
        if isinstance(gnum, int) and 1 <= gnum <= 13:
            cls_geos.append({
                "rank": len(cls_geos) + 1,
                "geometry": gnum,
                "name": geo_descs.get(gnum, {"name": GEOMETRY_NAMES[gnum]})["name"],
                "holistic_fit": g_fit_map.get(gnum, 0.0),
                "goal": geo_descs.get(gnum, {}).get("goal", ""),
                "gift": geo_descs.get(gnum, {}).get("gift", ""),
                "reason": str(cg_item.get("reason", "")).strip(),
            })
    if cls_geos:
        calculated_best_fit_geometries = cls_geos

    primary_name = chosen.get("full_written_name") or name
    geo = calc_geometry(primary_name)
    geo_info = geo_descs.get(geo["primary"], {"name": geo["primary_name"], "desc": ""})
    geo_align = g_fit_map.get(geo["primary"], 0.0)
    alias_list = list(dict.fromkeys([primary_name, name] + chosen.get("aliases", [])))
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
            "holistic_fit": g_fit_map.get(ag["primary"], 0.0),
            "rank_of_13": g_rank_map.get(ag["primary"], 13),
        })
    nominative_alternates.sort(key=lambda x: -x["holistic_fit"])

    for ax in annexes:
        ax.pop("raw_threads", None)
    exam = {
        "exam_version": "v8",
        "character": name,
        "full_written_name": primary_name,
        "pronouns": chosen.get("pronouns", "they/them"),
        "source_book": chosen["book_marker"],
        "blind_exam": no_feedback,
        "passages_analyzed": len(passages),
        "lore_passages_analyzed": len(lore_passages),
        "alt_passages_analyzed": len(alt_passages),
        "species_anatomy_and_stigma": species_anatomy,
        "antagonists_threats_and_evidence": antagonists,
        "age_category": age_category,
        "experience_tier": exp_tier,
        "character_structure": char_structure,
        "is_innately_supernatural_or_cosmic": is_supernatural,
        "character_type": char_type,
        "scale": scale,
        "baseline_center": center,
        "geometry": geo,
        "geometry_description": geo_info["desc"],
        "geometry_holistic_fit": round(geo_align, 3),
        "geometry_rank_of_13": g_rank_map.get(geo["primary"], 13),
        "calculated_best_fit_geometries": calculated_best_fit_geometries,
        "nominative_alternates": nominative_alternates,
        "persona": f"{facets[best_per]['persona'].get('Name', '')} ({facets[best_per]['name']})",
        "persona_top3": persona_top3,
        "core": f"{facets[best_cor].get('core', '')} ({facets[best_cor]['name']})",
        "core_top3": core_top3,
        "stat_block": stat_block,
        "weaknesses_and_blindspots": weaknesses,
        "iching": {
            "present_logical": hex1_bits,
            "present_name": p_info[0],
            "future_logical": hex2_bits,
            "future_name": f_info[0],
            "changing_lines": changing_lines,
        },
        "proficiencies": profs,
        "personality_proficiency_slots": personality_proficiency_slots,
        "detailed_alternates": detailed_alternates,
        "descendants": descendants,
        "hitches": hitches,
        "resolved_hitches": resolved_hitches,
        "annexes": annexes,
    }

    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    out_path = EXAMS_DIR / f"exam_v8_{slug}.json"
    out_path.write_text(json.dumps(exam, indent=2), encoding="utf-8")
    sheet_path = EXAMS_DIR / f"exam_v8_{slug}_sheet.md"
    sheet_md = render_t13_sheet_markdown(exam, facets)
    sheet_path.write_text(sheet_md, encoding="utf-8")
    print(sheet_md)
    print(f"\n[Saved] {out_path}")
    print(f"[Saved] {sheet_path}")


def _fmt_annex_md(ax: dict) -> list[str]:
    lines = [
        f"- **{ax['type']}: {ax['name']}** — **Boon {ax['boon']}** "
        f"(Draw {ax.get('draw', ax.get('draw_play', '?'))}, Play {ax.get('play', '?')}, "
        f"Score {ax.get('score', '?')}, Value {ax['value']}, Dice `{ax['dice']}`, "
        f"GRT {ax.get('grt', 0)}, Tangle: {ax['tangle']})"
    ]
    if ax.get("description"):
        lines.append(f"  - *{ax['description']}*")
    slots = ax.get("slots", [])
    if slots:
        for idx, s in enumerate(slots, 1):
            lines.append(
                f"  - {idx}. **{s['slot']}:** {s['proficiency']} ({s['facet']}, Boon {s.get('facet_boon', '?')})"
            )
    else:
        for idx, t in enumerate(ax.get("threads", []), 1):
            lines.append(f"  - {idx}. {t}")
    return lines


def render_t13_sheet_markdown(exam: dict, facets: list[dict]) -> str:
    """Render an exam JSON in canonical T13 Character Sheet format (zero '/' synthetic Annex names)."""
    geo = exam.get("geometry", {})
    sb = exam.get("stat_block", [])
    scale = exam.get("scale", 0)
    ich = exam.get("iching", {})
    boon_map = {}
    max_yang = 0
    max_yin = 0
    yang_vals = []
    for row in sb:
        boon_map[row["yang_facet"]] = row["yang_boon"]
        boon_map[row["yin_facet"]] = row["yin_boon"]
        max_yang += int(row["yang_boon"])
        max_yin += int(row["yin_boon"])
        yang_vals.append(str(row["yang_base"]))
    statcode = f"{scale}:{','.join(yang_vals)}:{ich.get('present_logical', 0)}={ich.get('future_logical', 0)}"
    facet_sway = {f["name"]: f.get("sway", "") for f in facets}

    lines = [
        f"# {exam.get('full_written_name') or exam['character']}",
        "",
        f"**Character Type:** {exam.get('character_structure', 'Detailed')} Character · "
        f"**PC Type:** {exam.get('character_type', 'Hero')} · "
        f"**Age / Tier:** {exam.get('age_category', 'Adult')} / {exam.get('experience_tier', 'Veteran')} · "
        f"**Scale:** `{scale:+d}` · "
        f"**Pronouns:** {exam.get('pronouns', 'they/them')}",
        f"**Primary Geometry:** **{geo.get('primary', '?')} {geo.get('primary_name', '')}** "
        f"(Nascent `{geo.get('nascent', '?')} {geo.get('nascent_name', '')}`, "
        f"Facade `{geo.get('facade', '?')} {geo.get('facade_name', '')}`, "
        f"Soul `{geo.get('soul', '?')} {geo.get('soul_name', '')}`)",
        f"**Statcode:** `{statcode}` · **Max Yang:** `{max_yang}` · **Max Yin:** `{max_yin}`",
        f"**Source:** {exam.get('source_book', '')} (`{exam.get('passages_analyzed', 0)}` core, "
        f"`{exam.get('lore_passages_analyzed', 0)}` world-lore, blind=`{exam.get('blind_exam', False)}`)",
    ]
    if exam.get("species_anatomy_and_stigma"):
        lines.append(f"**Species / Anatomy:** {exam['species_anatomy_and_stigma']}")

    lines.extend([
        "",
        "## Statblock (12 Yang/Yin Facet Pairs)",
        "",
        "| Yang Facet | Adjective | Boon (Base+Scale) | Die | Yin Facet | Adjective | Boon (Base+Scale) | Die |",
        "|---|---|---:|---|---|---|---:|---|",
    ])
    dice_map_md = parse_canonical_dice()
    for r in sb:
        yf, nf = r["yang_facet"], r["yin_facet"]
        yb, nb = r.get("yang_base", r["yang_boon"] - scale), r.get("yin_base", r["yin_boon"] - scale)
        ys, ns = r.get("yang_scale", scale), r.get("yin_scale", scale)
        yd = r.get("yang_die") or boon_die(r["yang_boon"], dice_map_md)
        nd = r.get("yin_die") or boon_die(r["yin_boon"], dice_map_md)
        lines.append(
            f"| {yf} | {r.get('yang_adjective', '')} | **{r['yang_boon']}** ({yb}+{ys}) | `{yd}` "
            f"| {nf} | {r.get('yin_adjective', '')} | **{r['yin_boon']}** ({nb}+{ns}) | `{nd}` |"
        )
    cl = ", ".join(str(x) for x in ich.get("changing_lines", [])) or "none"
    lines.extend([
        "",
        f"**I-Ching:** Present `{ich.get('present_logical', '?')}` *{ich.get('present_name', '')}* "
        f"-> Future `{ich.get('future_logical', '?')}` *{ich.get('future_name', '')}* (Changing lines: {cl})",
        "",
        "## Personality Annex",
        "",
        f"- **Persona:** **{exam.get('persona', '')}**",
    ])
    for p in exam.get("persona_top3", []):
        rsn = f" — *{p['reason']}*" if p.get("reason") else ""
        lines.append(f"  - Candidate: {p['name']} (score `{p.get('score', 0)}`){rsn}")
    lines.append(f"- **Core:** **{exam.get('core', '')}**")
    for c in exam.get("core_top3", []):
        rsn = f" — *{c['reason']}*" if c.get("reason") else ""
        lines.append(f"  - Candidate: {c['name']} (score `{c.get('score', 0)}`){rsn}")

    lines.extend(["", "### Active Hitches"])
    for h in exam.get("hitches", []):
        lines.append(
            f"- **{h['tier']}: {h['hitch_type']}** (Gnarl: {h['gnarl']}, Bane {h['bane']}, "
            f"Marks {h['marks']}, Ruins {h['ruins']}, Trigger: `{h['trigger']}`) — {h['summary']}"
        )
    lines.extend(["", "### Resolved Hitches (Edges)"])
    for rh in exam.get("resolved_hitches", []):
        lines.append(f"- **{rh['resolved_hitch_edge']} ({rh['facet']})** — {rh['summary']}")

    pps = exam.get("personality_proficiency_slots", [])
    lines.extend(["", "### Personality Proficiency Slots"])
    if pps:
        for p in pps:
            lines.append(f"- **{p['name']}** ({p['facet']}, Facet Boon {boon_map.get(p['facet'], '?')})")
    else:
        lines.append("- *(none)*")

    lines.extend(["", "## Character Annexes (Powers, Talents, Skills)", ""])
    for ax in exam.get("annexes", []):
        lines.extend(_fmt_annex_md(ax))

    lines.extend(["", "## Descendants", ""])
    descs = exam.get("descendants", [])
    if descs:
        for d in descs:
            lines.append(f"- **{d['name']}** ({d.get('descendant_type', 'Item')}) — {d.get('summary', '')}")
            for da in d.get("annexes", []):
                for ln in _fmt_annex_md(da):
                    lines.append("  " + ln)
            for dh in d.get("hitches", []):
                lines.append(f"  - Descendant Hitch: {dh}")
    else:
        lines.append("- *(none)*")

    alts = exam.get("detailed_alternates", [])
    if alts:
        lines.extend(["", "## Detailed Alternates", ""])
        for a in alts:
            lines.append(f"- **{a['name']}** ({a['alt_type']}, {a['similarity']}, {a['integration']}) — {a['summary']}")

    antags = exam.get("antagonists_threats_and_evidence", [])
    if antags:
        lines.extend(["", f"> **Quarantined Antagonists / Threats / Evidence (not Descendants):** {', '.join(antags)}"])
    return "\n".join(lines) + "\n"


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
    ap.add_argument("--no-feedback", action="store_true")
    ap.add_argument("--render-sheet", type=str, default=None, metavar="EXAM_JSON")
    ap.add_argument("--record-feedback", nargs=2, metavar=("EXAM_JSON", "CORRECTIONS_JSON"))
    args = ap.parse_args()
    if args.render_sheet:
        ex_path = Path(args.render_sheet)
        exam = json.loads(ex_path.read_text(encoding="utf-8"))
        facets = json.loads(LEXICON_JSON.read_text(encoding="utf-8"))
        print(render_t13_sheet_markdown(exam, facets))
    elif args.record_feedback:
        record_feedback(Path(args.record_feedback[0]), Path(args.record_feedback[1]))
    else:
        run_exam(seed=args.seed, character=args.character, no_feedback=args.no_feedback)


if __name__ == "__main__":
    main()
