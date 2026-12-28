#!/usr/bin/env python3
"""Train the 24-Facet Context-Conditioned Word-to-Proficiency JEPA & export Sovereign T13FJEP1.

1. Parses all 24 canonical Facets from `wordpress_legacy/includes/class-t13-ne-facets.php`,
   multi-Facet wordchains from `class-t13-ne-wordchains.php`, and elemental proficiencies
   from `dist/data/proficiencies.json`.
2. Embeds canonical texts, contexts, and BPE headwords via local Ollama `bge-m3:latest`
   (`http://127.0.0.1:11434/api/embed`), caching in `distill_out/bge_m3_facet_cache.npz`.
3. Trains `FacetJepaTeacher` (RTX 4060 CUDA) with 50% context dropout, multi-label Facet loss,
   role classification, atomic vs compound discrimination, and 4D Clifford vector projection.
4. Distills a zero-external-dep pure-Rust student (`T13FJEP1`, FNV-1a signed char 3/4/5-gram
   hashing -> BF16 input layers -> FP32 output head, ~1.03 MiB) and writes
   `ai-grace/models/t13-facet-jepa/facet_jepa.t13fjep`.
"""

from __future__ import annotations

import json
import math
import random
import re
import struct
import urllib.request
import zlib
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

REPO_MAIN = Path(r"D:\GIthubreps\t13nge\T13NarrativeGameEngine")
GRACE_ROOT = Path(r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace")
FACETS_PHP = REPO_MAIN / "wordpress_legacy" / "includes" / "class-t13-ne-facets.php"
WORDCHAINS_PHP = REPO_MAIN / "wordpress_legacy" / "includes" / "class-t13-ne-wordchains.php"
PROFS_JSON = REPO_MAIN / "dist" / "data" / "proficiencies.json"
CHARS_PHP = REPO_MAIN / "wordpress_legacy" / "includes" / "class-t13-ne-chars.php"
TOKENIZER_JSON = GRACE_ROOT / "models" / "t13-grace-gemma4-all-stage6" / "bpe_tokenizer.json"

DISTILL_OUT = GRACE_ROOT / "distill_out"
LEXICON_OUT = DISTILL_OUT / "t13_facet_lexicon.json"
EMB_CACHE = DISTILL_OUT / "bge_m3_facet_cache.npz"
TEACHER_PT = DISTILL_OUT / "facet_jepa_bge.pt"
STUDENT_DIR = GRACE_ROOT / "models" / "t13-facet-jepa"
STUDENT_BIN = STUDENT_DIR / "facet_jepa.t13fjep"

OLLAMA_EMBED_URL = "http://127.0.0.1:11434/api/embed"
OLLAMA_MODEL = "bge-m3:latest"

HASH_DIM = 2048
HIDDEN_DIM = 128
OUT_DIM = 34  # 24 facet + 5 role + 1 atomic + 4 Clifford Grade-1 vector

FACET_NAMES = [
    "Awe", "Burden", "Craft", "Dominion", "Enigma", "Fury",
    "Gossamer", "Heresy", "Inertia", "Jeer", "Key", "Liberty",
    "Miasma", "Nature", "Orthodox", "Phoenix", "Quiet", "Rook",
    "Sin", "Trial", "Virtue", "Wyrd", "Yonder", "Zeal",
]
FACET_NAME_TO_IDX = {n.lower(): i for i, n in enumerate(FACET_NAMES)}


def _strip_html(s: str) -> str:
    s = re.sub(r"<[^>]+>", " ", s)
    s = re.sub(r"\[t13ne[^\]]*\]", " ", s)
    s = s.replace("&apos;", "'").replace("&quot;", '"').replace("&amp;", "&")
    s = s.replace("&aelig;", "ae").replace("&auml;", "a").replace("&diams;", "D")
    s = s.replace("&clubs;", "C").replace("&hearts;", "H").replace("&spades;", "S")
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def _extract_php_string_field(block: str, key: str) -> str:
    m = re.search(rf"'{re.escape(key)}'\s*=>\s*'((?:\\.|[^'])*)'", block, re.S)
    if not m:
        m = re.search(rf'"{re.escape(key)}"\s*=>\s*"((?:\\.|[^"])*)"', block, re.S)
    if not m:
        return ""
    return _strip_html(m.group(1).replace("\\'", "'").replace('\\"', '"'))


def _split_slash_terms(text: str) -> list[str]:
    text = re.sub(r"^[^:]+:\s*", "", text)
    parts = [p.strip(" .,:;()") for p in text.split("/")]
    return [p for p in parts if 2 <= len(p) <= 32 and re.match(r"^[A-Za-z][A-Za-z\s'\-]*$", p)]


def parse_canonical_facets() -> list[dict]:
    src = FACETS_PHP.read_text(encoding="utf-8", errors="ignore")
    starts = [m.start() for m in re.finditer(r"(?:array\s*\(|\[)\s*'FacetIndex'\s*=>\s*\d+", src)]
    if len(starts) != 24:
        raise RuntimeError(f"Expected 24 Facet blocks in {FACETS_PHP}, found {len(starts)}")
    facets = []
    for i, st in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else src.find("];", st)
        blk = src[st:end]
        idx_m = re.search(r"'FacetIndex'\s*=>\s*(\d+)", blk)
        idx = int(idx_m.group(1)) if idx_m else i
        anti_m = re.search(r"'AntiFacet'\s*=>\s*(\d+)", blk)
        anti = int(anti_m.group(1)) if anti_m else idx
        yang_m = re.search(r"'Yang'\s*=>\s*(true|false)", blk, re.I)
        is_yang = (yang_m.group(1).lower() == "true") if yang_m else True

        adjs = []
        for am in re.finditer(
            r"'Boon'\s*=>\s*(\d+)\s*,\s*'Adjective'\s*=>\s*'([^']+)'", blk
        ):
            adjs.append({"boon": int(am.group(1)), "adjective": am.group(2).strip()})

        persona_m = re.search(r"'Persona'\s*=>\s*array\s*\((.*?)'Psychosocial'\s*=>", blk, re.S)
        persona = {}
        if persona_m:
            pb = persona_m.group(1)
            for k in ("Name", "Motivation", "Avoid", "Shadow"):
                persona[k] = _extract_php_string_field(pb, k)

        root_text = _extract_php_string_field(blk, "Annex_Root_Text")
        chan_text = _extract_php_string_field(blk, "Annex_Channel_Text")
        emotions = []
        for em in re.finditer(r"'Name'\s*=>\s*'([^']+)'\s*,\s*'Description'\s*=>\s*'([^']+)'", blk):
            name_e = em.group(1).strip()
            if name_e != persona.get("Name", ""):
                emotions.append({"name": name_e, "desc": _strip_html(em.group(2))})

        entry = {
            "index": idx,
            "name": _extract_php_string_field(blk, "FacetName") or FACET_NAMES[idx],
            "initial": _extract_php_string_field(blk, "FacetInitial"),
            "yang": is_yang,
            "anti_facet": anti,
            "description": _extract_php_string_field(blk, "Description"),
            "facet_adjectives": adjs,
            "root_terms": _split_slash_terms(root_text),
            "channel_terms": _split_slash_terms(chan_text),
            "root_text": root_text,
            "channel_text": chan_text,
            "tangle": _extract_php_string_field(blk, "Tangle"),
            "tangle_text": _extract_php_string_field(blk, "Tangle_Text"),
            "umbral": _extract_php_string_field(blk, "Umbral"),
            "umbral_text": _extract_php_string_field(blk, "Umbral_Text"),
            "nimbed": _extract_php_string_field(blk, "Nimbed"),
            "nimbed_text": _extract_php_string_field(blk, "Nimbed_Text"),
            "hitch": _extract_php_string_field(blk, "Hitch"),
            "hitch_text": _extract_php_string_field(blk, "Hitch_Text"),
            "gnarl": _extract_php_string_field(blk, "Gnarl"),
            "gnarl_text": _extract_php_string_field(blk, "Gnarl_Text"),
            "emotions": emotions,
            "action": _extract_php_string_field(blk, "Action"),
            "action_text": _extract_php_string_field(blk, "Action_Text"),
            "core": _extract_php_string_field(blk, "Core"),
            "core_text": _extract_php_string_field(blk, "Core_Text"),
            "incarna": _extract_php_string_field(blk, "Incarna"),
            "incarna_text": _extract_php_string_field(blk, "Incarna_Text"),
            "sway": _extract_php_string_field(blk, "Sway"),
            "sway_text": _extract_php_string_field(blk, "Sway_Text"),
            "test": _extract_php_string_field(blk, "Test"),
            "tone": _extract_php_string_field(blk, "Tone"),
            "persona": persona,
        }
        facets.append(entry)

    facets.sort(key=lambda f: f["index"])
    return facets


def parse_wordchains_and_profs() -> list[tuple[str, list[int]]]:
    items: list[tuple[str, list[int]]] = []
    if WORDCHAINS_PHP.exists():
        wc_src = WORDCHAINS_PHP.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"addWordChain\(\s*'([^']+)'\s*,\s*\[([^\]]+)\]", wc_src):
            head = re.sub(r"\([^)]*\)", "", m.group(1)).strip()
            f_names = re.findall(r"'([^']+)'", m.group(2))
            f_idxs = [FACET_NAME_TO_IDX[fn.lower()] for fn in f_names if fn.lower() in FACET_NAME_TO_IDX]
            if head and f_idxs:
                items.append((head, f_idxs))
    if PROFS_JSON.exists():
        for row in json.loads(PROFS_JSON.read_text(encoding="utf-8")):
            name = row.get("name", "").strip()
            fn = row.get("facet", "").strip().lower()
            if name and fn in FACET_NAME_TO_IDX:
                items.append((name, [FACET_NAME_TO_IDX[fn]]))
    chars_count = 0
    if CHARS_PHP.exists():
        c_src = CHARS_PHP.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"array\s*\(([^()]*'Prof'\s*=>[^()]*)\)", c_src):
            blk = m.group(1)
            pm = re.search(r"'Prof'\s*=>\s*'([^']+)'", blk)
            fm = re.search(r"'Facet'\s*=>\s*'([^']+)'", blk)
            dm = re.search(r"'Prof_Description'\s*=>\s*'((?:\\.|[^'])*)'", blk)
            if pm and fm:
                pname = pm.group(1).strip()
                fname = fm.group(1).strip().lower()
                if pname and fname in FACET_NAME_TO_IDX:
                    fidx = FACET_NAME_TO_IDX[fname]
                    items.append((pname, [fidx]))
                    chars_count += 1
                    if dm:
                        desc = _strip_html(dm.group(1).replace("\\'", "'"))
                        if desc:
                            items.append((f"{pname}: {desc[:240]}", [fidx]))
    print(f"  Parsed {chars_count} canonical Proficiencies from class-t13-ne-chars.php")
    return items


def build_training_examples(facets: list[dict], wc_items: list[tuple[str, list[int]]]) -> list[dict]:
    """Role IDs: 0=Root/Quality, 1=Channel/Verb, 2=Tangle/Umbral/Nimbed, 3=HitchType, 4=Gnarl."""
    examples: list[dict] = []

    def add(text: str, ctx: str, idxs: list[int], role: int, atomic: float) -> None:
        text = text.strip()
        if not text:
            return
        examples.append({
            "text": text,
            "ctx": ctx,
            "facets": sorted(set(i for i in idxs if 0 <= i < 24)),
            "role": role,
            "atomic": atomic,
        })

    for f in facets:
        idx = f["index"]
        name = f["name"]
        add(name, "role: facet", [idx], 0, 1.0)
        add(f["description"], "role: facet description", [idx], 0, 0.5)
        for adj in f["facet_adjectives"]:
            add(adj["adjective"], "role: quality", [idx], 0, 1.0)
        for t in f["root_terms"]:
            add(t, "role: root proficiency", [idx], 0, 1.0)
        for t in f["channel_terms"]:
            add(t, "role: channel verb", [idx], 1, 1.0)
        if f["tangle"]:
            add(f["tangle"], "role: tangle", [idx], 2, 1.0)
        if f["tangle_text"]:
            add(f["tangle_text"][:400], "role: tangle", [idx], 2, 0.5)
        if f["umbral"]:
            add(f["umbral"], "role: umbral", [idx], 2, 1.0)
        if f["nimbed"]:
            add(f["nimbed"], "role: nimbed", [idx], 2, 1.0)
        if f["hitch"]:
            add(f["hitch"], "role: hitch", [idx], 3, 1.0)
        if f["hitch_text"]:
            add(f["hitch_text"][:400], "role: hitch", [idx], 3, 0.5)
        if f["gnarl"]:
            add(f["gnarl"], "role: gnarl", [idx], 4, 1.0)
        if f["gnarl_text"]:
            add(f["gnarl_text"][:400], "role: gnarl", [idx], 4, 0.5)
        if f["sway"]:
            add(f["sway"], "role: sway", [idx], 0, 1.0)
        if f["incarna"]:
            add(f["incarna"], "role: incarna", [idx], 0, 1.0)
        if f["action"]:
            add(f["action"], "role: action", [idx], 1, 1.0)
        if f["test"]:
            for tp in f["test"].split("/"):
                add(tp.strip(), "role: test", [idx], 1, 1.0)
        for em in f["emotions"]:
            add(em["name"], "role: emotion", [idx], 3, 1.0)
        if f["persona"].get("Name"):
            add(f["persona"]["Name"], "role: persona", [idx], 0, 1.0)

    for head, idxs in wc_items:
        add(head, "role: atomic proficiency", idxs, 0, 1.0)

    # Canonical explicit disambiguation anchors + core RPG atomic Proficiencies
    canonical_anchors = [
        ("Webs", "spider silk gossamer thread", [6, 13], 0),
        ("Webs", "trapping and control dominion", [3, 6], 2),
        ("Fire", "forge smithing craft anvil", [15, 2], 1),
        ("Fire", "wildfire rage fury destruction", [15, 5], 1),
        ("Fire", "flame heat phoenix", [15], 0),
        ("Locks", "key security puzzle", [10], 0),
        ("Tools", "craft repair build", [2], 0),
        ("Repair", "mend fix tools craft", [2], 1),
        ("Swords", "blade combat trial weapon", [19], 0),
        ("Sword", "blade combat trial weapon", [19], 0),
        ("Bow", "archery ranged arrow combat", [19, 22], 0),
        ("Arrows", "archery ranged bow distance", [22, 19], 0),
        ("Archery", "bow arrow ranged trial distance", [19, 22], 0),
        ("Quarterstaff", "melee staff combat", [19, 13], 0),
        ("Robbery", "steal loot wealth outlaw", [18, 1], 1),
        ("Theft", "steal crime wealth", [18, 1], 1),
        ("Forests", "woods nature wilderness distance", [13, 22], 0),
        ("Woodcraft", "forest survival craft nature", [13, 2], 0),
        ("Hunting", "track prey forest nature combat", [13, 19], 1),
        ("Disguise", "mask deception false identity", [7, 4], 0),
        ("Stealth", "secret quiet hide ambush", [4, 16], 0),
        ("Outlaw", "freedom exile crime liberty", [11, 18], 0),
        ("Duty", "obligation honour virtue", [20], 0),
        ("Shield", "defense armor guard rook", [17], 0),
        ("Armor", "defense protection rook", [17], 0),
        ("Leadership", "command govern dominion", [3], 0),
        ("Iron", "metal earth material burden", [1], 0),
        ("Gold", "virtue wealth metal precious", [20, 1], 0),
        ("Water", "liquid river fury", [5], 0),
        ("Silk", "gossamer thread binding", [6], 0),
        ("Spiders", "arachnid nature fear", [13, 0], 3),
        ("Silence", "quiet hush calm", [16], 0),
        ("Fear", "emotion awe dread phobia", [0], 3),
        ("Alchemy", "potions chemistry craft miasma", [2, 12], 0),
        ("Medicine", "heal cure phoenix miasma", [15, 12], 0),
        ("Navigation", "distance route compass yonder key", [22, 10], 0),
        ("Travel", "journey road distance motion", [22, 23], 1),
        ("Roads", "highway distance path yonder", [22], 0),
        ("Truth", "fact orthodox law", [14], 0),
        ("Lies", "deceit heresy fiction", [7], 0),
        ("Fate", "destiny doom wyrd", [21], 0),
        ("Freedom", "liberty escape dream", [11], 0),
        ("Time", "clock history inertia", [8], 0),
        ("Storm", "thunder tempest fury", [5], 0),
        ("Wealth", "money treasure burden", [1], 0),
        ("Secrets", "mystery hidden enigma", [4], 0),
        ("Courage", "bravery awe trial", [0, 19], 0),
        ("Merrie", "gallant bold spirited liberty zeal", [23, 11], 0),
    ]
    # Author-verified Facet / Proficiency / Hitch corrections (3x coverage for clean student distillation)
    author_anchors = [
        ("Control", "command authority govern dominion", [3], 1),
        ("Contest", "combat duel challenge trial", [19], 1),
        ("Physics", "science mechanics laws orthodox key", [14, 10], 0),
        ("Mathematics", "numbers logic calculation orthodox key", [14, 10], 0),
        ("Mechanics", "engineering machines craft orthodox", [2, 14], 0),
        ("Chemistry", "substances reactions miasma craft", [12, 2], 0),
        ("Metallurgy", "smelting metals smithing craft burden", [2, 1], 0),
        ("Smithing", "forging metalworking craft", [2], 1),
        ("Engineering", "building designing machines craft", [2], 0),
        ("Technology", "devices gadgets machines craft", [2], 0),
        ("Astronomy", "stars space celestial yonder key", [22, 10], 0),
        ("Astrophysics", "stars physics space yonder orthodox", [22, 14], 0),
        ("Astrogation", "space navigation stars yonder key", [22, 10], 0),
        ("Microbiology", "cells microbes biology nature key", [13, 10], 0),
        ("Biology", "life organisms nature", [13], 0),
        ("Scent", "smell olfactory track key nature", [10, 13], 0),
        ("Smell", "scent odor sense key nature", [10, 13], 0),
        ("Smells", "scents odors sense key nature", [10, 13], 0),
        ("Pheromones", "chemical scent biological nature key", [13, 10], 0),
        ("Forensics", "clues investigation evidence key orthodox", [10, 14], 0),
        ("Evidence", "clues proof forensics key orthodox", [10, 14], 0),
        ("Interrogation", "questioning authority pressure dominion key", [3, 10], 1),
        ("Arrest", "detain law enforcement dominion wyrd", [3, 21], 1),
        ("Apprehension", "capture arrest law dominion trial", [3, 19], 1),
        ("Procedure", "protocol rules law orthodox wyrd", [14, 21], 0),
        ("Protocol", "rules procedure orthodox wyrd", [14, 21], 0),
        ("Studying", "learning academic study orthodox quiet", [14, 16], 1),
        ("Reading", "books study literacy orthodox quiet", [14, 16], 1),
        ("Science", "research discovery key orthodox", [10, 14], 0),
        ("Toon", "cartoon projection absurd jeer heresy", [9, 7], 0),
        ("Toons", "cartoon holographic constructs jeer heresy", [9, 7], 0),
        ("Poke", "prod press button mischief liberty jeer", [11, 9], 1),
        ("Technogremlin", "break disrupt technology fury heresy", [5, 7], 0),
        ("Malfunction", "break disrupt failure fury miasma", [5, 12], 3),
        ("Fiction", "stories scifi imagination heresy awe", [7, 0], 0),
        ("Gaming", "games play competition trial jeer", [19, 9], 0),
        ("Persecuted", "social prejudice minority stigma dominion jeer", [3, 9], 3),
        ("Prejudice", "social discrimination dominion orthodox", [3, 14], 3),
    ]
    for w, c, idxs, role in canonical_anchors:
        add(w, c, idxs, role, 1.0)
        add(w, "", idxs, role, 1.0)
    for _ in range(3):
        for w, c, idxs, role in author_anchors:
            add(w, c, idxs, role, 1.0)
            add(w, "", idxs, role, 1.0)

    # Explicit compound / over-specialized / location negatives (Grade-2+ Knots, is_atomic = 0.0)
    explicit_compounds = [
        ("Repairing Swords", "compound skill", [2, 19]),
        ("Clockwork Locksmithing", "annex of annexes", [2, 10]),
        ("Silent Sword Fighting", "compound talent", [16, 19]),
        ("Flaming Steel Armor", "compound descendant", [15, 17, 19]),
        ("Secret Financial Fraud", "compound talent", [1, 4, 7]),
        ("Cautious Aerial Acrobatics", "compound skill", [6, 17, 23]),
        ("Alchemical Poison Brewing", "compound talent", [2, 12]),
        ("Mystic Star Navigation", "compound talent", [10, 21, 22]),
        ("Armored Siege Warfare", "compound power", [3, 17, 19]),
        ("Ancient Clockwork Automata", "compound descendant", [2, 8]),
        ("Bloody Ritual Necromancy", "compound power", [0, 12, 13]),
        ("Sarcastic Political Debate", "compound skill", [3, 9]),
        ("Sherwood Forest", "location descendant", [13, 22]),
        ("Nottingham Town", "location descendant", [3, 22]),
        ("OlfactoryMemory", "camelcase compound", [10, 13]),
        ("ArrestTechniques", "camelcase compound", [3, 21]),
        ("EvidenceCollection", "camelcase compound", [10, 14]),
        ("SituationalAwareness", "camelcase compound", [10, 22]),
        ("StressResilience", "camelcase compound", [17, 16]),
        ("SensoryAdaptation", "camelcase compound", [10, 13]),
        ("Holographprojection", "glued compound", [9, 7]),
        ("Weapondesign", "glued compound", [2, 19]),
        ("Dataanalysis", "glued compound", [10, 14]),
        ("Anomalydetection", "glued compound", [4, 10]),
    ]
    for txt, ctx, idxs in explicit_compounds:
        add(txt, ctx, idxs, 0, 0.0)
        add(txt, "", idxs, 0, 0.0)

    # Generate ~400 synthetic multi-word compounds (Grade-2+ Knots, atomic = 0.0)
    rng = random.Random(1337)
    for _ in range(400):
        f1, f2 = rng.sample(facets, 2)
        t1 = rng.choice(f1["root_terms"] or [f1["name"]])
        t2 = rng.choice(f2["channel_terms"] or [f2["name"]])
        if rng.random() < 0.5:
            phrase = f"{t2}ing {t1}" if not t2.lower().endswith(("ing", "e")) else f"{t2[:-1]}ing {t1}" if t2.lower().endswith("e") else f"{t2} {t1}"
        else:
            t3 = rng.choice(f2["root_terms"] or [f2["name"]])
            phrase = f"{t1} {t3}"
        add(phrase, "role: compound annex", [f1["index"], f2["index"]], 0, 0.0)

    return examples


def ollama_embed_batch(texts: list[str], batch_size: int = 64) -> np.ndarray:
    all_embs: list[list[float]] = []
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
        embs = data.get("embeddings")
        if not embs or len(embs) != len(batch):
            raise RuntimeError(f"Ollama embed mismatch at batch {i}: got {0 if not embs else len(embs)}")
        all_embs.extend(embs)
        if (i // batch_size) % 10 == 0:
            print(f"  [bge-m3] embedded {min(i + batch_size, len(texts))}/{len(texts)}", flush=True)
    return np.array(all_embs, dtype=np.float32)


def fnv1a_32(data: bytes) -> int:
    h = 0x811C9DC5
    for b in data:
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def encode_hashed_text(text: str, dim: int = HASH_DIM) -> np.ndarray:
    """Zero-dep deterministic FNV-1a signed char 3/4/5-gram + word hash encoder (matches Rust exactly)."""
    vec = np.zeros(dim, dtype=np.float32)
    s = text.strip().lower()
    if not s:
        return vec
    padded = f"<{s}>"
    # Whole word / whitespace tokens
    for tok in s.split():
        h = fnv1a_32(b"w:" + tok.encode("utf-8"))
        idx = h % dim
        sign = 1.0 if ((h >> 31) & 1) == 0 else -1.0
        vec[idx] += 2.0 * sign
    # Char 3, 4, 5-grams
    b_pad = padded.encode("utf-8")
    n = len(b_pad)
    for k in (3, 4, 5):
        if n < k:
            continue
        for i in range(n - k + 1):
            h = fnv1a_32(b_pad[i : i + k])
            idx = h % dim
            sign = 1.0 if ((h >> 31) & 1) == 0 else -1.0
            vec[idx] += sign
    # Structural atomicity hash tags (matches Rust exactly)
    toks = s.split()
    n_words = len(toks)
    def add_tag(tag: bytes, weight: float) -> None:
        h = fnv1a_32(tag)
        idx = h % dim
        sign = 1.0 if ((h >> 31) & 1) == 0 else -1.0
        vec[idx] += weight * sign
    if n_words == 1:
        add_tag(b"struct:single_word", 2.5)
    elif n_words >= 2:
        add_tag(b"struct:multi_word", 3.0)
        add_tag(b"struct:compound_len", 2.0)
        if any(t.endswith("ing") for t in toks):
            add_tag(b"struct:gerund_compound", 2.5)
    raw = text.strip()
    if any(raw[i].islower() and raw[i + 1].isupper() and raw[i].isascii() and raw[i + 1].isascii() for i in range(len(raw) - 1)):
        add_tag(b"struct:camelcase", 4.0)
        add_tag(b"struct:compound_len", 2.5)
    norm = float(np.linalg.norm(vec))
    if norm > 1e-6:
        vec /= norm
    return vec


def pack_bf16(mat: np.ndarray) -> bytes:
    arr = np.ascontiguousarray(mat, dtype=np.float32)
    return (arr.view(np.uint32) >> 16).astype(np.uint16).tobytes()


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


class FacetJepaStudent(nn.Module):
    def __init__(self, hash_dim: int = HASH_DIM, hidden: int = HIDDEN_DIM, out_dim: int = OUT_DIM) -> None:
        super().__init__()
        self.w_word = nn.Linear(hash_dim, hidden, bias=False)
        self.w_ctx = nn.Linear(hash_dim, hidden, bias=False)
        self.b_in = nn.Parameter(torch.zeros(hidden))
        self.out = nn.Linear(hidden, out_dim)

    def forward(self, w_h: torch.Tensor, c_h: torch.Tensor) -> torch.Tensor:
        h = F.gelu(self.w_word(w_h) + self.w_ctx(c_h) + self.b_in)
        return self.out(h)


def build_antipodal_targets(facets: list[dict]) -> torch.Tensor:
    """Assign each of the 12 Yang-Yin pairs a unit direction in R^4 so antipodes satisfy v_yin = -v_yang."""
    targets = torch.zeros(24, 4, dtype=torch.float32)
    pair_idx = 0
    seen = set()
    for f in facets:
        i = f["index"]
        j = f["anti_facet"]
        if i in seen or j in seen:
            continue
        seen.add(i)
        seen.add(j)
        angle = pair_idx * (math.pi / 6.0)
        z = (pair_idx % 3 - 1) * 0.45
        vec = torch.tensor([math.cos(angle), math.sin(angle), z, 0.35 * math.cos(2 * angle)], dtype=torch.float32)
        vec = vec / vec.norm().clamp_min(1e-6)
        if f["yang"]:
            targets[i] = vec
            targets[j] = -vec
        else:
            targets[i] = -vec
            targets[j] = vec
        pair_idx += 1
    return targets


def load_bpe_headwords(max_words: int = 6000) -> list[str]:
    tok = json.loads(TOKENIZER_JSON.read_text(encoding="utf-8"))
    vocab = tok.get("model", {}).get("vocab", {})
    seen = set()
    words = []
    for k in vocab.keys():
        w = k.lstrip("Ġ▁").strip()
        if 3 <= len(w) <= 18 and w.isalpha():
            wl = w.lower()
            if wl not in seen:
                seen.add(wl)
                words.append(wl)
                if len(words) >= max_words:
                    break
    return words


def main() -> None:
    DISTILL_OUT.mkdir(parents=True, exist_ok=True)
    STUDENT_DIR.mkdir(parents=True, exist_ok=True)

    print("[1/5] Parsing canonical T13 Facets, wordchains & proficiencies...")
    facets = parse_canonical_facets()
    wc_items = parse_wordchains_and_profs()
    LEXICON_OUT.write_text(json.dumps(facets, indent=2), encoding="utf-8")
    examples = build_training_examples(facets, wc_items)
    print(f"  Parsed {len(facets)} Facets, {len(wc_items)} wordchains/profs, {len(examples)} training examples.")

    bpe_words = load_bpe_headwords(6000)
    unique_texts = sorted(set([ex["text"] for ex in examples] + [ex["ctx"] for ex in examples] + bpe_words))
    # Add facet summary strings for prototype vectors
    facet_proto_texts = [f"{f['name']}: {f['description']} Root: {f['root_text']} Channel: {f['channel_text']}" for f in facets]
    unique_texts = sorted(set(unique_texts + facet_proto_texts))
    print(f"  Unique strings to embed with {OLLAMA_MODEL}: {len(unique_texts)}")

    print("[2/5] Fetching / loading cached bge-m3 embeddings...")
    emb_map: dict[str, np.ndarray] = {}
    if EMB_CACHE.exists():
        npz = np.load(EMB_CACHE, allow_pickle=True)
        for k, v in zip(npz["keys"].tolist(), npz["embs"]):
            emb_map[k] = v
    missing = [t for t in unique_texts if t not in emb_map]
    if missing:
        new_embs = ollama_embed_batch(missing, batch_size=64)
        for t, e in zip(missing, new_embs):
            emb_map[t] = e
        np.savez_compressed(
            EMB_CACHE,
            keys=np.array(list(emb_map.keys()), dtype=object),
            embs=np.stack(list(emb_map.values()), axis=0),
        )
    print(f"  Embedding cache ready: {len(emb_map)} entries (dim={next(iter(emb_map.values())).shape[0]}).")

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"[3/5] Training FacetJepaTeacher on {device}...")

    w_embs = torch.tensor(np.stack([emb_map[ex["text"]] for ex in examples]), dtype=torch.float32, device=device)
    c_embs = torch.tensor(np.stack([emb_map[ex["ctx"]] for ex in examples]), dtype=torch.float32, device=device)
    y_facet = torch.zeros(len(examples), 24, dtype=torch.float32, device=device)
    y_role = torch.tensor([ex["role"] for ex in examples], dtype=torch.long, device=device)
    y_atomic = torch.tensor([ex["atomic"] for ex in examples], dtype=torch.float32, device=device)
    antipodes = build_antipodal_targets(facets).to(device)
    y_cl4 = torch.zeros(len(examples), 4, dtype=torch.float32, device=device)
    for i, ex in enumerate(examples):
        for fi in ex["facets"]:
            y_facet[i, fi] = 1.0
        if ex["facets"]:
            y_cl4[i] = antipodes[ex["facets"]].mean(dim=0)

    # 85/15 split for validation reporting
    n = len(examples)
    perm = torch.randperm(n, generator=torch.Generator().manual_seed(42)).to(device)
    split = int(0.85 * n)
    tr_idx, va_idx = perm[:split], perm[split:]

    emb_dim = w_embs.shape[1]
    teacher = FacetJepaTeacher(emb_dim=emb_dim, hidden=256).to(device)
    opt = torch.optim.AdamW(teacher.parameters(), lr=2.5e-3, weight_decay=1e-2)
    zero_ctx = torch.zeros_like(c_embs)

    for epoch in range(1, 41):
        teacher.train()
        # Shuffle training indices
        ep_perm = tr_idx[torch.randperm(len(tr_idx), device=device)]
        total_loss = 0.0
        for b in range(0, len(ep_perm), 128):
            bi = ep_perm[b : b + 128]
            drop = (torch.rand(len(bi), 1, device=device) < 0.5).float()
            ci = c_embs[bi] * (1.0 - drop)
            fl, rl, al, cl4 = teacher(w_embs[bi], ci)
            loss_f = F.binary_cross_entropy_with_logits(fl, y_facet[bi], pos_weight=torch.full((24,), 6.0, device=device))
            loss_r = F.cross_entropy(rl, y_role[bi])
            loss_a = F.binary_cross_entropy_with_logits(al, y_atomic[bi])
            loss_c = F.mse_loss(cl4, y_cl4[bi])
            loss = loss_f + 0.35 * loss_r + 0.7 * loss_a + 0.5 * loss_c
            opt.zero_grad()
            loss.backward()
            opt.step()
            total_loss += float(loss.item())
        if epoch in (1, 10, 20, 40):
            teacher.eval()
            with torch.no_grad():
                fl_v, rl_v, al_v, _ = teacher(w_embs[va_idx], zero_ctx[va_idx])
                top3 = fl_v.topk(3, dim=-1).indices
                hit3 = (y_facet[va_idx].gather(1, top3).sum(dim=-1) > 0).float().mean().item()
                hit1 = (y_facet[va_idx].gather(1, fl_v.argmax(dim=-1, keepdim=True)).sum(dim=-1) > 0).float().mean().item()
                acc_a = ((torch.sigmoid(al_v) > 0.5).float() == y_atomic[va_idx]).float().mean().item()
            print(f"  epoch {epoch:2d}/40 | loss={total_loss:.3f} | val_top1={hit1:.3f} | val_top3={hit3:.3f} | atomic_acc={acc_a:.3f}")

    # Save teacher + prototypes for Character Exam
    facet_protos = np.stack([emb_map[t] for t in facet_proto_texts], axis=0)
    torch.save(
        {
            "emb_dim": emb_dim,
            "state_dict": teacher.state_dict(),
            "facet_protos": facet_protos,
            "antipodes": antipodes.cpu().numpy(),
        },
        TEACHER_PT,
    )

    print("[4/5] Distilling Sovereign Pure-Rust Student (T13FJEP1)...")
    teacher.eval()
    # Combine canonical examples + BPE headwords (soft teacher labels)
    stu_texts = [ex["text"] for ex in examples] + bpe_words
    stu_ctxs = [ex["ctx"] for ex in examples] + ([""] * len(bpe_words))
    stu_w_emb = torch.cat([w_embs, torch.tensor(np.stack([emb_map[w] for w in bpe_words]), dtype=torch.float32, device=device)], dim=0)
    stu_c_emb = torch.cat([c_embs, torch.zeros(len(bpe_words), emb_dim, dtype=torch.float32, device=device)], dim=0)
    with torch.no_grad():
        t_fl, t_rl, t_al, t_cl4 = teacher(stu_w_emb, stu_c_emb)
        t_target = torch.cat([t_fl, t_rl, t_al.unsqueeze(-1), t_cl4], dim=-1)
        # Also get no-context teacher targets for canonical words
        t_fl0, t_rl0, t_al0, t_cl40 = teacher(w_embs, zero_ctx)
        t_target0 = torch.cat([t_fl0, t_rl0, t_al0.unsqueeze(-1), t_cl40], dim=-1)

    wh_all = torch.tensor(np.stack([encode_hashed_text(t) for t in stu_texts]), dtype=torch.float32, device=device)
    ch_all = torch.tensor(np.stack([encode_hashed_text(c) for c in stu_ctxs]), dtype=torch.float32, device=device)
    n_can = len(examples)

    student = FacetJepaStudent(HASH_DIM, HIDDEN_DIM, OUT_DIM).to(device)
    s_opt = torch.optim.AdamW(student.parameters(), lr=3e-3, weight_decay=1e-3)

    for epoch in range(1, 81):
        student.train()
        p = torch.randperm(len(stu_texts), device=device)
        tot = 0.0
        for b in range(0, len(p), 256):
            bi = p[b : b + 256]
            pred = student(wh_all[bi], ch_all[bi])
            loss = F.mse_loss(pred[:, :29], t_target[bi, :29]) + 0.5 * F.mse_loss(pred[:, 30:], t_target[bi, 30:])
            # Stronger weight on canonical ground truth (and balanced atomicity ONLY on examples!)
            can_mask = bi < n_can
            if can_mask.any():
                ci = bi[can_mask]
                pr_c = student(wh_all[ci], ch_all[ci])
                loss_gt = (
                    F.binary_cross_entropy_with_logits(pr_c[:, :24], y_facet[ci], pos_weight=torch.full((24,), 6.0, device=device))
                    + 0.35 * F.cross_entropy(pr_c[:, 24:29], y_role[ci])
                    + 3.0 * F.binary_cross_entropy_with_logits(pr_c[:, 29], y_atomic[ci], pos_weight=torch.tensor(0.30, device=device))
                )
                loss = loss + 1.0 * loss_gt
            s_opt.zero_grad()
            loss.backward()
            s_opt.step()
            tot += float(loss.item())
        if epoch in (1, 20, 40, 60, 80):
            student.eval()
            with torch.no_grad():
                pr_v = student(wh_all[va_idx], torch.zeros_like(ch_all[va_idx]))
                hit3 = (y_facet[va_idx].gather(1, pr_v[:, :24].topk(3, dim=-1).indices).sum(dim=-1) > 0).float().mean().item()
                acc_a = ((torch.sigmoid(pr_v[:, 29]) > 0.5).float() == y_atomic[va_idx]).float().mean().item()
            print(f"  student epoch {epoch:2d}/60 | loss={tot:.3f} | val_top3={hit3:.3f} | atomic_acc={acc_a:.3f}")

    print("[5/5] Exporting T13FJEP1 binary...")
    student.eval()
    buf = bytearray()
    buf.extend(b"T13FJEP1")
    buf.extend(struct.pack("<IIII", 1, HASH_DIM, HIDDEN_DIM, OUT_DIM))
    buf.extend(pack_bf16(student.w_word.weight.detach().cpu().numpy()))
    buf.extend(pack_bf16(student.w_ctx.weight.detach().cpu().numpy()))
    buf.extend(student.b_in.detach().cpu().numpy().astype("<f4").tobytes())
    buf.extend(student.out.weight.detach().cpu().numpy().astype("<f4").tobytes())
    buf.extend(student.out.bias.detach().cpu().numpy().astype("<f4").tobytes())
    crc = zlib.crc32(buf) & 0xFFFFFFFF
    buf.extend(struct.pack("<I", crc))
    STUDENT_BIN.write_bytes(buf)
    print(f"  Wrote {STUDENT_BIN} ({len(buf):,} bytes = {len(buf)/(1024*1024):.3f} MiB, crc32=0x{crc:08x})")

    # Quick smoke print on key words
    checks = [
        ("Iron", ""), ("Gold", ""), ("Water", ""), ("Spiders", ""), ("Silk", ""),
        ("Locks", ""), ("Tools", ""), ("Swords", ""), ("Repair", ""), ("Silence", ""),
        ("Bow", ""), ("Arrows", ""), ("Archery", ""), ("Forests", ""), ("Woodcraft", ""), ("Robbery", ""),
        ("Webs", ""), ("Webs", "trapping and control dominion"),
        ("Fire", ""), ("Fire", "forge smithing craft anvil"), ("Fire", "wildfire rage fury destruction"),
        ("Repairing Swords", ""), ("Clockwork Locksmithing", ""), ("Sherwood Forest", ""),
    ]
    print("\n=== Student T13FJEP1 Live Smoke Checks ===")
    with torch.no_grad():
        for w, c in checks:
            wh = torch.tensor(encode_hashed_text(w)[None, :], dtype=torch.float32, device=device)
            ch = torch.tensor(encode_hashed_text(c)[None, :], dtype=torch.float32, device=device)
            out = student(wh, ch)[0]
            probs = torch.sigmoid(out[:24])
            top3 = probs.topk(3)
            top_str = ", ".join(f"{FACET_NAMES[int(i)]}:{float(v):.2f}" for v, i in zip(top3.values, top3.indices))
            at = float(torch.sigmoid(out[29]).item())
            label = "ATOMIC" if at >= 0.5 else "COMPOUND"
            ctx_lbl = f" [ctx={c}]" if c else ""
            print(f"  {w:24s}{ctx_lbl:36s} -> {top_str:42s} | atomic={at:.2f} ({label})")


if __name__ == "__main__":
    main()
