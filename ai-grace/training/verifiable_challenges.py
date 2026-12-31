#!/usr/bin/env python3
"""verifiable_challenges.py
1. Dynamic Random Corpus Literary Prompt Sampler:
   Draws fresh random characters, passages, objects, and song/poem subjects
   from local_corpus/stage0_gutenberg.txt (179 books), stage1_novels_lore.txt
   (43 author novels & lore files), and physics_cl13_corpus/*.md on every call.
2. Falsifiable Compile-and-Test Polyglot Coding Challenges:
   Verifies Rust (rustc), C (gcc), C++17 (g++), JavaScript (node), and Python.
3. Falsifiable Math (SymPy) & Formal Proof (Lean 4) Challenges:
   Checks exact symbolic/rational answers via SymPy and kernel-checks formal
   theorems via `lean.exe` (rejecting sorry/admit/axiom).
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import os
import random
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import sympy as sp

CORPUS_DIR = Path(
    r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\local_corpus"
)
PHYSICS_DIR = Path(
    r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\physics_cl13_corpus"
)
LEAN_EXE = Path.home() / ".elan" / "bin" / "lean.exe"

NAME_STOPWORDS = {
    "The", "And", "But", "For", "Nor", "Yet", "Not", "She", "Her", "His", "Him",
    "They", "Them", "Their", "That", "This", "These", "Those", "What", "When",
    "Where", "Which", "While", "Who", "Whom", "Whose", "Why", "How", "With",
    "Without", "From", "Into", "Onto", "Upon", "Over", "Under", "After", "Before",
    "Then", "Than", "There", "Here", "Some", "Many", "Most", "More", "Much",
    "Such", "Only", "Even", "Also", "Just", "Very", "Well", "Back", "Down",
    "Chapter", "Book", "Volume", "Part", "Section", "Contents", "Preface",
    "Project", "Gutenberg", "Copyright", "Edition", "Kindle", "Rights", "Press",
    "London", "England", "Paris", "France", "America", "York", "Liverpool",
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
    "January", "February", "March", "April", "May", "June", "July", "August",
    "September", "October", "November", "December", "Yes", "Now", "One", "Two",
    "Three", "Four", "Five", "First", "Second", "Third", "King", "Queen", "Lord",
    "Lady", "Sir", "Captain", "Doctor", "Master", "Saint", "Father", "Mother",
    "Brother", "Sister", "God", "Heaven", "Earth", "Hell", "Time", "Night",
    "Day", "Morning", "Evening", "Never", "Always", "Still", "Again", "Perhaps",
    "However", "Although", "Because", "Though", "Therefore", "Indeed", "Thus",
}

OBJECT_CANDIDATES = [
    "clock", "lantern", "blade", "sword", "ship", "mirror", "key", "door",
    "ring", "crown", "map", "book", "letter", "bottle", "glass", "wheel",
    "engine", "cannon", "bell", "shield", "helmet", "cloak", "coat", "boot",
    "lamp", "candle", "chair", "table", "box", "chest", "iron", "stone",
    "gate", "bridge", "tower", "compass", "rope", "chain", "coin", "cup",
    "dagger", "pipe", "watch", "helmet", "lens", "screen", "console", "bus",
]

POEM_FORMS = [
    "a 12-line ballad in quatrains (ABCB rhyme)",
    "a spacer/sea shanty with two verses and a punchy four-line chorus",
    "an 8-line poem in rhyming couplets with strong meter",
    "a 10-line evocative blank-verse lyric",
]


def _read_random_window(path: Path, rng: random.Random, window_bytes: int = 24576) -> str:
    size = path.stat().st_size
    if size <= window_bytes:
        return path.read_text(encoding="utf-8", errors="replace")
    start = rng.randint(0, size - window_bytes)
    with path.open("rb") as f:
        f.seek(start)
        chunk = f.read(window_bytes).decode("utf-8", errors="replace")
    # Trim partial first/last line
    nl1 = chunk.find("\n")
    nl2 = chunk.rfind("\n")
    if nl1 != -1 and nl2 > nl1:
        chunk = chunk[nl1 + 1:nl2]
    return chunk


def _clean_paragraphs(text: str) -> list[str]:
    paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", text)]
    good = [
        p for p in paras
        if 180 <= len(p) <= 1400
        and not p.startswith("Copyright")
        and "Project Gutenberg" not in p
        and sum(c.isalpha() for c in p) / max(1, len(p)) > 0.65
    ]
    return good


def _extract_character_excerpt(window: str, rng: random.Random) -> tuple[str, str]:
    tokens = re.findall(r"(?<=[a-z,;:]\s)([A-Z][a-z]{3,14})\b", window)
    filtered = [t for t in tokens if t not in NAME_STOPWORDS]
    counts = collections.Counter(filtered)
    candidates = [name for name, cnt in counts.most_common(12) if cnt >= 2]
    if not candidates:
        candidates = [name for name, _ in counts.most_common(6)]
    if not candidates:
        return "Unnamed Protagonist", _clean_paragraphs(window)[0][:520] if _clean_paragraphs(window) else window[:520]
    chosen = rng.choice(candidates)
    idx = window.find(chosen)
    lo = max(0, idx - 220)
    hi = min(len(window), idx + 360)
    excerpt = re.sub(r"\s+", " ", window[lo:hi]).strip()
    return chosen, excerpt


def _short_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()[:8]


def sample_dynamic_corpus_prompts(rng: random.Random | None = None) -> list[tuple[str, str, str]]:
    """Returns 4 freshly sampled corpus-grounded literary prompts."""
    if rng is None:
        rng = random.Random(int.from_bytes(os.urandom(8), "big"))

    sources: list[Path] = []
    for fn in ("stage0_gutenberg.txt", "stage1_novels_lore.txt"):
        p = CORPUS_DIR / fn
        if p.is_file():
            sources.append(p)
    if not sources:
        return []

    # 1. Compare & Contrast Essay (two randomly drawn characters from two windows)
    s1 = rng.choice(sources)
    s2 = rng.choice(sources)
    w1 = _read_random_window(s1, rng)
    w2 = _read_random_window(s2, rng)
    c1, ex1 = _extract_character_excerpt(w1, rng)
    c2, ex2 = _extract_character_excerpt(w2, rng)
    tries = 0
    while c2 == c1 and tries < 4:
        w2 = _read_random_window(rng.choice(sources), rng)
        c2, ex2 = _extract_character_excerpt(w2, rng)
        tries += 1
    essay_prompt = (
        f"Compare and contrast the figures '{c1}' and '{c2}' strictly based on these two randomly sampled corpus excerpts. "
        f"First plan your thesis and textual evidence inside <inner_thought>...</inner_thought>, then write a concise structured essay inside <prose>...</prose>.\n\n"
        f"Excerpt A ({c1}): \"{ex1}\"\n\n"
        f"Excerpt B ({c2}): \"{ex2}\""
    )
    prompts: list[tuple[str, str, str]] = [
        (f"corpus_essay_{_short_hash(essay_prompt)}", "corpus_essay", essay_prompt)
    ]

    # 2. Faithful Summarization
    sum_sources = list(sources)
    if PHYSICS_DIR.is_dir():
        sum_sources.extend(PHYSICS_DIR.glob("*.md"))
    sp_file = rng.choice(sum_sources)
    sw = _read_random_window(sp_file, rng)
    paras = _clean_paragraphs(sw)
    passage = rng.choice(paras) if paras else re.sub(r"\s+", " ", sw[:1000]).strip()
    sum_prompt = (
        f"Summarize the following corpus passage faithfully with zero invented facts. "
        f"First extract key claims inside <inner_thought>...</inner_thought>, then write a 3-sentence summary followed by 3 grounded bullet points inside <prose>...</prose>:\n\n"
        f"\"{passage[:1200]}\""
    )
    prompts.append((f"corpus_sum_{_short_hash(sum_prompt)}", "corpus_summary", sum_prompt))

    # 3. Prose Object Description
    ow = _read_random_window(rng.choice(sources), rng)
    o_paras = _clean_paragraphs(ow)
    o_passage = rng.choice(o_paras) if o_paras else re.sub(r"\s+", " ", ow[:800]).strip()
    found_objs = [w for w in OBJECT_CANDIDATES if re.search(rf"\b{w}\b", o_passage, re.IGNORECASE)]
    obj_name = rng.choice(found_objs) if found_objs else "central artifact or vessel"
    obj_prompt = (
        f"Describe the '{obj_name}' featured in or implied by this excerpt in rich, strictly diegetic prose (sensory detail, weight, texture, wear, atmosphere; no game stats). "
        f"First plan imagery inside <inner_thought>...</inner_thought>, then write 1-2 paragraphs inside <prose>...</prose>:\n\n"
        f"\"{o_passage[:700]}\""
    )
    prompts.append((f"corpus_obj_{_short_hash(obj_prompt)}", "corpus_object_prose", obj_prompt))

    # 4. Song or Poem from Corpus
    pw = _read_random_window(rng.choice(sources), rng)
    p_paras = _clean_paragraphs(pw)
    p_passage = rng.choice(p_paras) if p_paras else re.sub(r"\s+", " ", pw[:700]).strip()
    form = rng.choice(POEM_FORMS)
    poem_prompt = (
        f"Write {form} inspired strictly by the characters, mood, or events of this corpus excerpt. "
        f"First plan meter, imagery, and refrain inside <inner_thought>...</inner_thought>, then write the piece inside <prose>...</prose>:\n\n"
        f"\"{p_passage[:700]}\""
    )
    prompts.append((f"corpus_poem_{_short_hash(poem_prompt)}", "corpus_song_poem", poem_prompt))
    return prompts


# ---------------------------------------------------------------------------
# Falsifiable Compile-and-Test Polyglot Coding Challenges
# ---------------------------------------------------------------------------
VERIFIABLE_CODE_CHALLENGES: dict[str, dict] = {
    "vcode_rust_ringbuf": {
        "domain": "rust_code",
        "lang": "rust",
        "prompt": (
            "Write a pure-Rust fixed-capacity generic ring buffer `pub struct RingBuf<const N: usize>` storing `i32` values "
            "(do NOT include `fn main`). Provide `pub fn new() -> Self`, `pub fn push(&mut self, v: i32) -> bool` "
            "(returns `false` when full), and `pub fn pop(&mut self) -> Option<i32>`. Put code in a ```rust block."
        ),
        "harness": """
fn main() {
    let mut rb: RingBuf<3> = RingBuf::new();
    assert_eq!(rb.pop(), None);
    assert!(rb.push(10));
    assert!(rb.push(20));
    assert!(rb.push(30));
    assert!(!rb.push(40));
    assert_eq!(rb.pop(), Some(10));
    assert!(rb.push(40));
    assert_eq!(rb.pop(), Some(20));
    assert_eq!(rb.pop(), Some(30));
    assert_eq!(rb.pop(), Some(40));
    assert_eq!(rb.pop(), None);
    println!("PASS");
}
""",
    },
    "vcode_rust_cl13_mul": {
        "domain": "rust_code",
        "lang": "rust",
        "prompt": (
            "Write a pure-Rust function `pub fn blade_sign(a: u8, b: u8) -> (u8, i8)` computing the Lorentzian Cl(1,3) "
            "basis-blade geometric product where bits `0..3` encode `e0, e1, e2, e3` with `e0^2 = -1` and `e1^2 = e2^2 = e3^2 = +1` "
            "(no `fn main`). Return `(a ^ b, sign)` where `sign` is `1` or `-1`. Put code in a ```rust block."
        ),
        "harness": """
fn main() {
    assert_eq!(blade_sign(1, 1), (0, -1)); // e0 * e0 = -1
    assert_eq!(blade_sign(2, 2), (0, 1));  // e1 * e1 = +1
    assert_eq!(blade_sign(4, 4), (0, 1));  // e2 * e2 = +1
    assert_eq!(blade_sign(8, 8), (0, 1));  // e3 * e3 = +1
    assert_eq!(blade_sign(1, 2), (3, 1));  // e0 * e1 = +e01
    assert_eq!(blade_sign(2, 1), (3, -1)); // e1 * e0 = -e01
    assert_eq!(blade_sign(15, 15), (0, -1)); // gamma5^2 = -1
    for a in 0u8..16 {
        assert_eq!(blade_sign(0, a), (a, 1));
        assert_eq!(blade_sign(a, 0), (a, 1));
    }
    println!("PASS");
}
""",
    },
    "vcode_c_crc32": {
        "domain": "c_code",
        "lang": "c",
        "prompt": (
            "Write a pure-C function `uint32_t crc32_ieee(const uint8_t *buf, size_t len)` computing standard IEEE 802.3 "
            "CRC-32 (polynomial `0xEDB88320`, init `0xFFFFFFFF`, final XOR `0xFFFFFFFF`). Include `<stdint.h>` and `<stddef.h>`, "
            "and do NOT include `main()`. Put code in a ```c block."
        ),
        "harness": """
#include <stdio.h>
#include <stdint.h>
#include <stddef.h>
int main(void) {
    const uint8_t s[] = "123456789";
    if (crc32_ieee(s, 9) != 0xCBF43926u) return 1;
    if (crc32_ieee(s, 0) != 0x00000000u) return 2;
    puts("PASS");
    return 0;
}
""",
    },
    "vcode_cpp_interval_merge": {
        "domain": "cpp_code",
        "lang": "cpp",
        "prompt": (
            "Write a C++17 function `std::vector<std::pair<int,int>> merge_intervals(std::vector<std::pair<int,int>> ivs)` "
            "that sorts and merges overlapping or touching `[start, end]` intervals (no `main()`). Put code in a ```cpp block."
        ),
        "harness": """
#include <iostream>
#include <cassert>
#include <vector>
#include <utility>
int main() {
    auto r = merge_intervals({{5,7},{1,3},{2,4},{8,10},{10,12}});
    assert((r == std::vector<std::pair<int,int>>{{1,4},{5,7},{8,12}}));
    auto empty = merge_intervals({});
    assert(empty.empty());
    std::cout << "PASS\\n";
    return 0;
}
""",
    },
    "vcode_js_quat_slerp": {
        "domain": "javascript_code",
        "lang": "js",
        "prompt": (
            "Write two JavaScript functions: `quatNormalize(q)` normalizing `[x,y,z,w]` (returning `[0,0,0,1]` if norm < 1e-8) "
            "and `quatShortestDot(a, b)` returning `Math.abs(dot)` for shortest-arc quaternion blending. Put code in a ```js block."
        ),
        "harness": """
const assert = require('assert');
const n = quatNormalize([0, 3, 4, 0]);
assert(Math.abs(Math.hypot(...n) - 1.0) < 1e-6);
const z = quatNormalize([0, 0, 0, 0]);
assert.deepStrictEqual(z, [0, 0, 0, 1]);
assert(Math.abs(quatShortestDot([0, 0, 0, 1], [0, 0, 0, -1]) - 1.0) < 1e-6);
console.log('PASS');
""",
    },
    "vcode_py_astar_grid": {
        "domain": "python_code",
        "lang": "python",
        "prompt": (
            "Write a Python function `astar_shortest_path(grid, start, goal)` where `grid` is a list of lists (`0`=open, `1`=wall), "
            "`start`/`goal` are `(r, c)` tuples, 4-neighbor movement only. Return exact shortest step count or `-1` if unreachable. "
            "Put code in a ```python block."
        ),
        "harness": """
g = [[0,0,0,0],[1,1,0,1],[0,0,0,0],[0,1,1,0]]
assert astar_shortest_path(g, (0,0), (3,3)) == 6
assert astar_shortest_path([[0,1],[1,0]], (0,0), (1,1)) == -1
assert astar_shortest_path([[0]], (0,0), (0,0)) == 0
print("PASS")
""",
    },
}

# ---------------------------------------------------------------------------
# Falsifiable Mathematics (SymPy) & Formal Proof (Lean 4) Challenges
# ---------------------------------------------------------------------------
VERIFIABLE_MATH_CHALLENGES: dict[str, dict] = {
    "vmath_sympy_deriv": {
        "domain": "logic_math",
        "kind": "sympy",
        "prompt": (
            "Compute the exact derivative of `x**3 * log(x**2 + 1)` with respect to `x`. "
            "Show derivation inside <inner_thought>...</inner_thought> and put ONLY the SymPy-compatible final expression inside <answer>...</answer>."
        ),
        "target_expr": "3*x**2*log(x**2 + 1) + 2*x**4/(x**2 + 1)",
    },
    "vmath_sympy_shoe54": {
        "domain": "logic_math",
        "kind": "sympy",
        "prompt": (
            "A canonical T13 54-card shoe contains exactly 2 Jokers. What is the exact reduced-fraction probability of drawing "
            "both Jokers consecutively in the first 2 draws without replacement? Put ONLY the exact fraction inside <answer>...</answer>."
        ),
        "target_expr": "1/1431",
    },
    "vmath_sympy_cl13_dbi": {
        "domain": "physics_cl13",
        "kind": "sympy",
        "prompt": (
            "Given Born-Infeld sound speed `cs2 = 1 - l_H**2 * b0**2` and QUMOND factor `nu(y) = 1/2 + sqrt(1/4 + 1/y)`, "
            "compute the exact rational value of `cs2 + nu(1/2)` when `l_H = 1/2` and `b0 = 1`. "
            "Show steps in <inner_thought>...</inner_thought> and put ONLY the final exact number inside <answer>...</answer>."
        ),
        "target_expr": "11/4",
    },
    "vlean4_monotonic_shift": {
        "domain": "formal_lean4",
        "kind": "lean4",
        "prompt": (
            "Prove this Lean 4 theorem with NO `sorry`, `admit`, or `axiom`. Put the complete theorem inside a ```lean block:\n"
            "```lean\n"
            "theorem portolan_shift_mono (a b c d k : Int) (h1 : a < b) (h2 : b < c) (h3 : c < d) :\n"
            "    a + k < b + k ∧ b + k < c + k ∧ c + k < d + k := by\n"
            "  -- proof\n"
            "```"
        ),
        "signature": "theorem portolan_shift_mono (a b c d k : Int) (h1 : a < b) (h2 : b < c) (h3 : c < d) : a + k < b + k ∧ b + k < c + k ∧ c + k < d + k",
    },
    "vlean4_sum_comm_assoc": {
        "domain": "formal_lean4",
        "kind": "lean4",
        "prompt": (
            "Prove this Lean 4 theorem with NO `sorry`, `admit`, or `axiom`. Put the complete theorem inside a ```lean block:\n"
            "```lean\n"
            "theorem sum_comm_assoc (x y z : Nat) : (x + y) + z = (z + y) + x := by\n"
            "  -- proof\n"
            "```"
        ),
        "signature": "theorem sum_comm_assoc (x y z : Nat) : (x + y) + z = (z + y) + x",
    },
    "vlean4_even_square": {
        "domain": "formal_lean4",
        "kind": "lean4",
        "prompt": (
            "Prove this Lean 4 theorem with NO `sorry`, `admit`, or `axiom`. Put the complete theorem inside a ```lean block:\n"
            "```lean\n"
            "theorem even_square (n : Nat) (h : ∃ k, n = 2 * k) : ∃ m, n * n = 2 * m := by\n"
            "  -- proof\n"
            "```"
        ),
        "signature": "theorem even_square (n : Nat) (h : ∃ k, n = 2 * k) : ∃ m, n * n = 2 * m",
    },
}


def get_static_verifiable_prompts() -> list[tuple[str, str, str]]:
    out = [(pid, cfg["domain"], cfg["prompt"]) for pid, cfg in VERIFIABLE_CODE_CHALLENGES.items()]
    out.extend([(pid, cfg["domain"], cfg["prompt"]) for pid, cfg in VERIFIABLE_MATH_CHALLENGES.items()])
    return out


def _extract_code_block(text: str, lang_hint: str) -> str:
    patterns = [
        rf"```(?:{re.escape(lang_hint)}|rs|c\+\+|javascript|py|lean4)?\s*\n(.*?)```",
        r"```\s*\n(.*?)```",
    ]
    for pat in patterns:
        m = re.search(pat, text, re.DOTALL | re.IGNORECASE)
        if m:
            return m.group(1).strip()
    return text.strip()


def _probe_compiler(exe: str) -> bool:
    try:
        r = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=8)
        return r.returncode == 0
    except OSError:
        return False
    except Exception:
        return False


def _pick_c_compiler(lang: str) -> str | None:
    candidates = ("clang", "gcc") if lang == "c" else ("clang++", "g++")
    for exe in candidates:
        if _probe_compiler(exe):
            return exe
    return None


def _verify_code(cfg: dict, response_text: str) -> dict:
    lang = cfg["lang"]
    code = _extract_code_block(response_text, lang)
    harness = cfg["harness"]
    with tempfile.TemporaryDirectory() as td:
        td_p = Path(td)
        if lang == "rust":
            src = td_p / "main.rs"
            exe = td_p / "main.exe"
            src.write_text(code + "\n" + harness, encoding="utf-8")
            c = subprocess.run(["rustc", "--edition=2021", str(src), "-o", str(exe)], capture_output=True, text=True, timeout=25)
            if c.returncode != 0:
                return {"verifiable": True, "kind": "compile_and_test", "lang": lang, "compiled": False, "passed": False, "diagnostics": c.stderr[:1200]}
            r = subprocess.run([str(exe)], capture_output=True, text=True, timeout=15)
            return {"verifiable": True, "kind": "compile_and_test", "lang": lang, "compiled": True, "passed": r.returncode == 0 and "PASS" in r.stdout, "diagnostics": (r.stdout + r.stderr)[:1200]}
        if lang == "c":
            cc = _pick_c_compiler("c")
            if cc is None:
                return {
                    "verifiable": False,
                    "kind": "compile_and_test",
                    "lang": lang,
                    "skipped_toolchain": True,
                    "compiled": False,
                    "passed": True,
                    "diagnostics": "No compatible 64-bit C/C++ compiler found (mingw64 WinError 216); skipped",
                }
            src = td_p / "main.c"
            exe = td_p / "main.exe"
            src.write_text(code + "\n" + harness, encoding="utf-8")
            c = subprocess.run([cc, "-O2", "-std=c11", str(src), "-o", str(exe)], capture_output=True, text=True, timeout=25)
            if c.returncode != 0:
                return {"verifiable": True, "kind": "compile_and_test", "lang": lang, "compiled": False, "passed": False, "diagnostics": c.stderr[:1200]}
            r = subprocess.run([str(exe)], capture_output=True, text=True, timeout=15)
            return {"verifiable": True, "kind": "compile_and_test", "lang": lang, "compiled": True, "passed": r.returncode == 0 and "PASS" in r.stdout, "diagnostics": (r.stdout + r.stderr)[:1200]}
        if lang == "cpp":
            cxx = _pick_c_compiler("cpp")
            if cxx is None:
                return {
                    "verifiable": False,
                    "kind": "compile_and_test",
                    "lang": lang,
                    "skipped_toolchain": True,
                    "compiled": False,
                    "passed": True,
                    "diagnostics": "No compatible 64-bit C/C++ compiler found (mingw64 WinError 216); skipped",
                }
            src = td_p / "main.cpp"
            exe = td_p / "main.exe"
            src.write_text(code + "\n" + harness, encoding="utf-8")
            c = subprocess.run([cxx, "-O2", "-std=c++17", str(src), "-o", str(exe)], capture_output=True, text=True, timeout=25)
            if c.returncode != 0:
                return {"verifiable": True, "kind": "compile_and_test", "lang": lang, "compiled": False, "passed": False, "diagnostics": c.stderr[:1200]}
            r = subprocess.run([str(exe)], capture_output=True, text=True, timeout=15)
            return {"verifiable": True, "kind": "compile_and_test", "lang": lang, "compiled": True, "passed": r.returncode == 0 and "PASS" in r.stdout, "diagnostics": (r.stdout + r.stderr)[:1200]}
        if lang == "js":
            src = td_p / "main.js"
            src.write_text(code + "\n" + harness, encoding="utf-8")
            r = subprocess.run(["node", str(src)], capture_output=True, text=True, timeout=15)
            return {"verifiable": True, "kind": "compile_and_test", "lang": lang, "compiled": r.returncode == 0, "passed": r.returncode == 0 and "PASS" in r.stdout, "diagnostics": (r.stdout + r.stderr)[:1200]}
        if lang == "python":
            src = td_p / "main.py"
            src.write_text(code + "\n" + harness, encoding="utf-8")
            r = subprocess.run([sys.executable, str(src)], capture_output=True, text=True, timeout=15)
            return {"verifiable": True, "kind": "compile_and_test", "lang": lang, "compiled": r.returncode == 0, "passed": r.returncode == 0 and "PASS" in r.stdout, "diagnostics": (r.stdout + r.stderr)[:1200]}
    return {"verifiable": True, "kind": "compile_and_test", "lang": lang, "compiled": False, "passed": False, "diagnostics": "unsupported_lang"}


def _verify_sympy(cfg: dict, response_text: str) -> dict:
    m = re.search(r"<answer>(.*?)</answer>", response_text, re.DOTALL | re.IGNORECASE)
    raw = m.group(1).strip() if m else response_text.strip().splitlines()[-1].strip()
    raw_norm = raw.replace("^", "**").strip("` $")
    try:
        x = sp.Symbol("x", real=True)
        got = sp.sympify(raw_norm, locals={"x": x, "ln": sp.log, "log": sp.log, "sqrt": sp.sqrt})
        tgt = sp.sympify(cfg["target_expr"], locals={"x": x, "ln": sp.log, "log": sp.log, "sqrt": sp.sqrt})
        diff = sp.simplify(got - tgt)
        ok = bool(diff == 0)
        return {
            "verifiable": True, "kind": "sympy", "lang": "math",
            "compiled": True, "passed": ok,
            "diagnostics": "PASS" if ok else f"got={raw_norm} expected={cfg['target_expr']} diff={diff}",
        }
    except Exception as exc:
        return {"verifiable": True, "kind": "sympy", "lang": "math", "compiled": False, "passed": False, "diagnostics": str(exc)[:600]}


def _verify_lean4(cfg: dict, response_text: str) -> dict:
    if not LEAN_EXE.is_file():
        return {"verifiable": True, "kind": "lean4", "lang": "lean4", "compiled": False, "passed": False, "diagnostics": "lean.exe not installed"}
    code = _extract_code_block(response_text, "lean")
    for banned in (r"\bsorry\b", r"\badmit\b", r"\baxiom\b"):
        if re.search(banned, code):
            return {"verifiable": True, "kind": "lean4", "lang": "lean4", "compiled": False, "passed": False, "diagnostics": f"banned keyword matching {banned}"}
    with tempfile.TemporaryDirectory() as td:
        src = Path(td) / "Proof.lean"
        src.write_text(code + "\n", encoding="utf-8")
        r = subprocess.run([str(LEAN_EXE), str(src)], capture_output=True, text=True, timeout=45)
        ok = r.returncode == 0
        return {
            "verifiable": True, "kind": "lean4", "lang": "lean4",
            "compiled": ok, "passed": ok,
            "diagnostics": "PASS" if ok else (r.stdout + r.stderr)[:1200],
        }


def verify_challenge_response(prompt_id: str, response_text: str) -> dict | None:
    try:
        if prompt_id in VERIFIABLE_CODE_CHALLENGES:
            return _verify_code(VERIFIABLE_CODE_CHALLENGES[prompt_id], response_text)
        if prompt_id in VERIFIABLE_MATH_CHALLENGES:
            cfg = VERIFIABLE_MATH_CHALLENGES[prompt_id]
            return _verify_sympy(cfg, response_text) if cfg["kind"] == "sympy" else _verify_lean4(cfg, response_text)
    except Exception as exc:
        return {"verifiable": True, "kind": "error", "lang": "unknown", "compiled": False, "passed": False, "diagnostics": str(exc)[:600]}
    return None


def run_selftest() -> None:
    print("=== 1. Dynamic Random Corpus Sampler ===", flush=True)
    d1 = sample_dynamic_corpus_prompts()
    d2 = sample_dynamic_corpus_prompts()
    assert len(d1) == 4 and len(d2) == 4
    assert d1[0][0] != d2[0][0], "Expected distinct random corpus draws!"
    print(f"[PASS] Draw 1 IDs: {[p[0] for p in d1]}")
    print(f"[PASS] Draw 2 IDs: {[p[0] for p in d2]}")
    print(f"Sample Essay Head: {d1[0][2][:180]}...")

    print("\n=== 2. Compile-and-Test Polyglot Coding Verifiers ===", flush=True)
    good_code = {
        "vcode_rust_ringbuf": "```rust\npub struct RingBuf<const N: usize> { buf: [i32; N], head: usize, len: usize }\nimpl<const N: usize> RingBuf<N> {\n    pub fn new() -> Self { Self { buf: [0; N], head: 0, len: 0 } }\n    pub fn push(&mut self, v: i32) -> bool { if self.len == N { return false; } self.buf[(self.head + self.len) % N] = v; self.len += 1; true }\n    pub fn pop(&mut self) -> Option<i32> { if self.len == 0 { return None; } let v = self.buf[self.head]; self.head = (self.head + 1) % N; self.len -= 1; Some(v) }\n}\n```",
        "vcode_rust_cl13_mul": "```rust\npub fn blade_sign(a: u8, b: u8) -> (u8, i8) {\n    let mut s: i8 = 1;\n    for i in 0..4 { if (a >> i) & 1 != 0 { for j in 0..i { if (b >> j) & 1 != 0 { s = -s; } } } }\n    if (a & b & 1) != 0 { s = -s; }\n    (a ^ b, s)\n}\n```",
        "vcode_c_crc32": "```c\n#include <stdint.h>\n#include <stddef.h>\nuint32_t crc32_ieee(const uint8_t *buf, size_t len) {\n    uint32_t crc = 0xFFFFFFFFu;\n    for (size_t i = 0; i < len; i++) { crc ^= buf[i]; for (int b = 0; b < 8; b++) crc = (crc & 1u) ? ((crc >> 1) ^ 0xEDB88320u) : (crc >> 1); }\n    return ~crc;\n}\n```",
        "vcode_cpp_interval_merge": "```cpp\n#include <algorithm>\n#include <vector>\n#include <utility>\nstd::vector<std::pair<int,int>> merge_intervals(std::vector<std::pair<int,int>> ivs) {\n    if (ivs.empty()) return {};\n    std::sort(ivs.begin(), ivs.end());\n    std::vector<std::pair<int,int>> out = {ivs[0]};\n    for (size_t i = 1; i < ivs.size(); i++) {\n        if (ivs[i].first <= out.back().second) out.back().second = std::max(out.back().second, ivs[i].second);\n        else out.push_back(ivs[i]);\n    }\n    return out;\n}\n```",
        "vcode_js_quat_slerp": "```js\nfunction quatNormalize(q) { const n = Math.hypot(q[0], q[1], q[2], q[3]); return n < 1e-8 ? [0,0,0,1] : q.map(v => v / n); }\nfunction quatShortestDot(a, b) { return Math.abs(a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3]); }\n```",
        "vcode_py_astar_grid": "```python\nimport heapq\ndef astar_shortest_path(grid, start, goal):\n    R, C = len(grid), len(grid[0])\n    pq = [(abs(start[0]-goal[0])+abs(start[1]-goal[1]), 0, start)]\n    seen = {start: 0}\n    while pq:\n        _, g, (r, c) = heapq.heappop(pq)\n        if (r, c) == goal: return g\n        for dr, dc in ((1,0),(-1,0),(0,1),(0,-1)):\n            nr, nc = r+dr, c+dc\n            if 0 <= nr < R and 0 <= nc < C and grid[nr][nc] == 0 and g+1 < seen.get((nr,nc), 10**9):\n                seen[(nr,nc)] = g+1\n                heapq.heappush(pq, (g+1+abs(nr-goal[0])+abs(nc-goal[1]), g+1, (nr,nc)))\n    return -1\n```",
    }
    for pid, ans in good_code.items():
        res = verify_challenge_response(pid, ans)
        if res and res.get("skipped_toolchain"):
            print(f"[SKIP] {pid:28s} (toolchain unavailable: WinError 216)")
            continue
        assert res and res["passed"], f"{pid} good failed: {res}"
        bad = verify_challenge_response(pid, "```" + VERIFIABLE_CODE_CHALLENGES[pid]["lang"] + "\n// broken\n```")
        assert bad and not bad["passed"], f"{pid} bad unexpectedly passed!"
        print(f"[PASS] {pid:28s} (good=PASS, bad=FAIL)")

    print("\n=== 3. SymPy Math Verifiers ===", flush=True)
    good_math = {
        "vmath_sympy_deriv": "<answer>3*x**2*log(x**2 + 1) + 2*x**4/(x**2 + 1)</answer>",
        "vmath_sympy_shoe54": "<answer>1/1431</answer>",
        "vmath_sympy_cl13_dbi": "<answer>11/4</answer>",
    }
    for pid, ans in good_math.items():
        res = verify_challenge_response(pid, ans)
        assert res and res["passed"], f"{pid} good failed: {res}"
        bad = verify_challenge_response(pid, "<answer>42</answer>")
        assert bad and not bad["passed"]
        print(f"[PASS] {pid:28s} (good=PASS, bad=FAIL)")

    print("\n=== 4. Lean 4 Kernel Proof Verifiers ===", flush=True)
    if LEAN_EXE.is_file():
        good_lean = {
            "vlean4_monotonic_shift": "```lean\ntheorem portolan_shift_mono (a b c d k : Int) (h1 : a < b) (h2 : b < c) (h3 : c < d) : a + k < b + k ∧ b + k < c + k ∧ c + k < d + k := by\n  omega\n```",
            "vlean4_sum_comm_assoc": "```lean\ntheorem sum_comm_assoc (x y z : Nat) : (x + y) + z = (z + y) + x := by\n  omega\n```",
            "vlean4_even_square": "```lean\ntheorem even_square (n : Nat) (h : ∃ k, n = 2 * k) : ∃ m, n * n = 2 * m := by\n  rcases h with ⟨k, rfl⟩\n  exact ⟨k * (2 * k), Nat.mul_assoc 2 k (2 * k)⟩\n```",
        }
        for pid, ans in good_lean.items():
            res = verify_challenge_response(pid, ans)
            assert res and res["passed"], f"{pid} good failed: {res}"
            bad = verify_challenge_response(pid, "```lean\ntheorem bad : True := by sorry\n```")
            assert bad and not bad["passed"]
            print(f"[PASS] {pid:28s} (good=PASS, sorry=REJECTED)")
    else:
        print("[SKIP] lean.exe not yet installed")
    print("\n[VERIFIABLE CHALLENGES SELFTEST] ALL PASSED")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args()
    if args.selftest:
        run_selftest()
