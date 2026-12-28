#!/usr/bin/env python3
"""Local-only Staged Corpus Ingestor & Byte-Fallback BPE Tokenizer Trainer for T13-Grace.

Writes strictly inside `ai-grace/distill_out/local_corpus/` (gitignored — zero raw manuscripts
or third-party books are ever committed to GitHub).

Stages:
  - stage0_gutenberg.txt : Clean public-domain English prose from Project Gutenberg archive
                           (`D:\\GoogleDrive\\LightBrain\\data\\txt-files.tar.zip`).
  - stage1_novels_lore.txt: User's novels/lore from `D:\\My Novels\\` + `D:\\GoogleDrive\\` +
                            exported Google Docs (`.txt`, `.md`, `.docx`, `.html`/`.htm`).
  - stage2_code_t13.txt  : T13NGE rules/architecture/code + sibling AI repos (`.md`, `.rs`,
                           `.js`, `.ts`, `.json`), strictly skipping build/deps dirs.
"""

from __future__ import annotations

import argparse
import hashlib
import html.parser
import io
import json
import os
import re
import tarfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import numpy as np

SKIP_DIRS = {
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    "vcpkg_installed",
    ".vcpkg",
    ".venv",
    "venv",
    "venv_gpu",
    "__pycache__",
    "distill_out",
    "graphify-out",
    "cold_archival_db",
    "test_rocksdb_decoupled",
    ".phasm_garden",
}

GUTENBERG_START_RE = re.compile(r"\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK.*?\*\*\*", re.I)
GUTENBERG_END_RE = re.compile(r"\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK", re.I)


class _TextHTMLParser(html.parser.HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._skip = 0
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, attrs) -> None:
        if tag in ("script", "style", "head", "nav", "footer", "svg"):
            self._skip += 1
        elif tag in ("p", "br", "div", "li", "h1", "h2", "h3", "h4"):
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style", "head", "nav", "footer", "svg") and self._skip > 0:
            self._skip -= 1

    def handle_data(self, data: str) -> None:
        if self._skip == 0:
            self.parts.append(data)


def clean_gutenberg(text: str) -> str:
    m_start = GUTENBERG_START_RE.search(text)
    if m_start:
        text = text[m_start.end() :]
    m_end = GUTENBERG_END_RE.search(text)
    if m_end:
        text = text[: m_end.start()]
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_docx_text(path: Path) -> str:
    try:
        with zipfile.ZipFile(path, "r") as zf:
            if "word/document.xml" not in zf.namelist():
                return ""
            xml_bytes = zf.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
        ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
        paras = []
        for p in root.iter(f"{{{ns['w']}}}p"):
            texts = [t.text for t in p.iter(f"{{{ns['w']}}}t") if t.text]
            if texts:
                paras.append("".join(texts))
        return "\n\n".join(paras)
    except Exception:
        return ""


def extract_html_text(path: Path) -> str:
    try:
        raw = path.read_text(encoding="utf-8", errors="ignore")
        parser = _TextHTMLParser()
        parser.feed(raw)
        txt = "".join(parser.parts)
        txt = re.sub(r"[ \t]{2,}", " ", txt)
        txt = re.sub(r"\n{3,}", "\n\n", txt)
        return txt.strip()
    except Exception:
        return ""


def _stream_zip_local_entry0(archive_path: Path):
    """Streams the first local entry of a ZIP/ZIP64 file even if its central directory is missing."""
    import struct
    import zlib

    class _DeflateReader(io.RawIOBase):
        def __init__(self, fobj, method: int) -> None:
            self._f = fobj
            self._method = method
            self._decomp = zlib.decompressobj(-zlib.MAX_WBITS) if method == 8 else None
            self._buf = b""
            self._eof = False

        def readable(self) -> bool:
            return True

        def read(self, size: int = -1) -> bytes:
            if size is None or size < 0:
                size = 65536
            while len(self._buf) < size and not self._eof:
                raw = self._f.read(262144)
                if not raw:
                    if self._decomp:
                        self._buf += self._decomp.flush()
                    self._eof = True
                    break
                if self._decomp:
                    try:
                        self._buf += self._decomp.decompress(raw)
                        if self._decomp.eof:
                            self._eof = True
                            break
                    except zlib.error:
                        self._eof = True
                        break
                else:
                    self._buf += raw
            out = self._buf[:size]
            self._buf = self._buf[size:]
            return out

    f = open(archive_path, "rb")
    hdr = f.read(30)
    if len(hdr) < 30 or hdr[:4] != b"PK\x03\x04":
        f.close()
        raise ValueError("Not a PK local header")
    method = struct.unpack_from("<H", hdr, 8)[0]
    fname_len, extra_len = struct.unpack_from("<HH", hdr, 26)
    fname = f.read(fname_len).decode("utf-8", errors="ignore")
    f.read(extra_len)
    return f, fname, _DeflateReader(f, method)


def build_stage0_gutenberg(archive_path: Path, out_path: Path, max_mb: float) -> dict:
    max_bytes = int(max_mb * 1024 * 1024)
    written = 0
    books = 0
    if not archive_path.exists():
        print(f"[stage0] Archive not found: {archive_path}", flush=True)
        out_path.write_text("", encoding="utf-8")
        return {"bytes": 0, "books": 0}

    with open(out_path, "w", encoding="utf-8") as out:
        try:
            f_raw, fname, tar_stream = _stream_zip_local_entry0(archive_path)
            print(f"[stage0] Streaming ZIP64 local entry 0: {fname}", flush=True)
            try:
                with tarfile.open(fileobj=tar_stream, mode="r|*") as tf:
                    for member in tf:
                        if written >= max_bytes:
                            break
                        if not member.isfile() or not member.name.lower().endswith(".txt"):
                            continue
                        if member.size < 2000 or member.size > 2_000_000:
                            continue
                        fobj = tf.extractfile(member)
                        if fobj is None:
                            continue
                        raw = fobj.read()
                        try:
                            txt = raw.decode("utf-8")
                        except UnicodeDecodeError:
                            txt = raw.decode("latin-1", errors="ignore")
                        cleaned = clean_gutenberg(txt)
                        if len(cleaned) < 1000:
                            continue
                        chunk = cleaned[: max_bytes - written] + "\n\n<|endoftext|>\n\n"
                        out.write(chunk)
                        written += len(chunk.encode("utf-8"))
                        books += 1
            finally:
                f_raw.close()
        except Exception as e:
            print(f"[stage0] Stream fallback note: {e}", flush=True)
    print(f"[stage0] Wrote {written / (1024*1024):.2f} MiB from {books} Gutenberg book(s)", flush=True)
    return {"bytes": written, "books": books}


def build_stage1_novels_lore(roots: list[Path], out_path: Path, max_mb: float) -> dict:
    max_bytes = int(max_mb * 1024 * 1024)
    seen_hashes: set[str] = set()
    written = 0
    files_used = 0
    dedup_skipped = 0

    with open(out_path, "w", encoding="utf-8") as out:
        for root in roots:
            if not root.exists():
                continue
            for dirpath, dirnames, filenames in os.walk(root):
                dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
                for fn in filenames:
                    if written >= max_bytes:
                        break
                    p = Path(dirpath) / fn
                    ext = p.suffix.lower()
                    if ext not in (".txt", ".md", ".docx", ".html", ".htm"):
                        continue
                    try:
                        if p.stat().st_size > 15 * 1024 * 1024 or p.stat().st_size < 100:
                            continue
                    except OSError:
                        continue

                    if ext == ".docx":
                        txt = extract_docx_text(p)
                    elif ext in (".html", ".htm"):
                        txt = extract_html_text(p)
                    else:
                        txt = p.read_text(encoding="utf-8", errors="ignore")

                    if len(txt) < 120:
                        continue
                    kept_paras = []
                    for para in re.split(r"\n\s*\n", txt):
                        p_clean = para.strip()
                        if len(p_clean) < 25:
                            continue
                        h = hashlib.blake2b(p_clean.lower().encode("utf-8"), digest_size=8).hexdigest()
                        if h in seen_hashes:
                            dedup_skipped += 1
                            continue
                        seen_hashes.add(h)
                        kept_paras.append(p_clean)
                    if not kept_paras:
                        continue
                    block = "\n\n".join(kept_paras) + "\n\n<|endoftext|>\n\n"
                    b_len = len(block.encode("utf-8"))
                    if written + b_len > max_bytes:
                        block = block[: max(0, max_bytes - written)]
                    out.write(block)
                    written += len(block.encode("utf-8"))
                    files_used += 1
                if written >= max_bytes:
                    break
    print(
        f"[stage1] Wrote {written / (1024*1024):.2f} MiB from {files_used} file(s) "
        f"(dedup skipped {dedup_skipped} repeated paragraphs)",
        flush=True,
    )
    return {"bytes": written, "files": files_used, "dedup_skipped": dedup_skipped}


def build_stage2_code_t13(roots: list[Path], out_path: Path, max_mb: float) -> dict:
    max_bytes = int(max_mb * 1024 * 1024)
    written = 0
    files_used = 0
    allowed_ext = {".md", ".rs", ".js", ".ts", ".json", ".toml", ".py"}

    with open(out_path, "w", encoding="utf-8") as out:
        for root in roots:
            if not root.exists():
                continue
            for dirpath, dirnames, filenames in os.walk(root):
                dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
                for fn in filenames:
                    if written >= max_bytes:
                        break
                    p = Path(dirpath) / fn
                    if p.suffix.lower() not in allowed_ext:
                        continue
                    if fn.endswith((".min.js", "package-lock.json")):
                        continue
                    try:
                        sz = p.stat().st_size
                        if sz < 80 or sz > 400_000:
                            continue
                    except OSError:
                        continue
                    txt = p.read_text(encoding="utf-8", errors="ignore").strip()
                    if len(txt) < 60:
                        continue
                    block = f"// FILE: {p.name}\n{txt}\n\n<|endoftext|>\n\n"
                    out.write(block)
                    written += len(block.encode("utf-8"))
                    files_used += 1
                if written >= max_bytes:
                    break
    print(f"[stage2] Wrote {written / (1024*1024):.2f} MiB from {files_used} code/doc file(s)", flush=True)
    return {"bytes": written, "files": files_used}


def train_and_encode_bpe(
    stage_files: list[tuple[str, Path]], out_dir: Path, vocab_size: int
) -> dict:
    """Trains a HuggingFace byte-level BPE tokenizer and encodes stages to uint16 `.bin` arrays."""
    from tokenizers import Tokenizer, decoders, models, pre_tokenizers, trainers

    tokenizer = Tokenizer(models.BPE(unk_token="<unk>"))
    tokenizer.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tokenizer.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(
        vocab_size=vocab_size,
        special_tokens=["<pad>", "<unk>", "<|endoftext|>"],
        initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
    )

    sample_paths = []
    for name, path in stage_files:
        if path.exists() and path.stat().st_size > 0:
            sample_paths.append(str(path))
    print(f"[bpe] Training {vocab_size}-vocab byte-level BPE on {len(sample_paths)} stage file(s)...", flush=True)
    tokenizer.train(sample_paths, trainer)
    tok_path = out_dir / "bpe_tokenizer.json"
    tokenizer.save(str(tok_path))

    # Pre-tokenize each stage into flat uint16 binary arrays for ultra-fast GPU batching
    counts = {}
    for name, path in stage_files:
        if not path.exists() or path.stat().st_size == 0:
            counts[name] = 0
            continue
        all_ids: list[int] = []
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            while True:
                chunk = f.read(512 * 1024)
                if not chunk:
                    break
                enc = tokenizer.encode(chunk)
                all_ids.extend(enc.ids)
        arr = np.array(all_ids, dtype=np.uint16)
        bin_path = out_dir / f"{name}.bin"
        arr.tofile(bin_path)
        counts[name] = int(arr.size)
        print(f"[bpe] Encoded {name}.bin: {arr.size:,} tokens ({bin_path.stat().st_size / (1024*1024):.2f} MiB)", flush=True)
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description="Build local-only staged corpus for T13-Grace V4")
    parser.add_argument(
        "--out-dir",
        type=str,
        default=r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\ai-grace\distill_out\local_corpus",
    )
    parser.add_argument("--gutenberg-zip", type=str, default=r"D:\GoogleDrive\LightBrain\data\txt-files.tar.zip")
    parser.add_argument("--gutenberg-mb", type=float, default=20.0)
    parser.add_argument("--novels-mb", type=float, default=18.0)
    parser.add_argument("--code-mb", type=float, default=14.0)
    parser.add_argument("--vocab-size", type=int, default=16384)
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    s0_path = out_dir / "stage0_gutenberg.txt"
    s1_path = out_dir / "stage1_novels_lore.txt"
    s2_path = out_dir / "stage2_code_t13.txt"

    s0_stats = build_stage0_gutenberg(Path(args.gutenberg_zip), s0_path, args.gutenberg_mb)
    novel_roots = [
        Path(r"D:\My Novels\An0ma1y_Final"),
        Path(r"D:\My Novels\Book Of Shadows"),
        Path(r"D:\GoogleDrive\Book1  Anomaly"),
        Path(r"D:\GoogleDrive\Book2  Culture Bomb"),
        Path(r"D:\GoogleDrive\Book3  Web of Wyrd"),
        Path(r"D:\GoogleDrive\ParadoxWar"),
        Path(r"D:\GoogleDrive\Ironmaster"),
        Path(r"D:\GoogleDrive\Ironmaster pre sequel"),
        Path(r"D:\GoogleDrive\Cyberpixies"),
        Path(r"D:\GoogleDrive\Game concepts"),
        Path(r"D:\GoogleDrive\Humour Files"),
        out_dir / "gdrive_exports",
    ]
    s1_stats = build_stage1_novels_lore(novel_roots, s1_path, args.novels_mb)

    code_roots = [
        Path(r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\docs"),
        Path(r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\crates"),
        Path(r"D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai\src\t13ne"),
        Path(r"D:\GIthubreps\Project-Grace"),
        Path(r"D:\GIthubreps\Project-PWCA"),
        Path(r"D:\GIthubreps\DNGE"),
        Path(r"D:\GIthubreps\Phantasm"),
    ]
    s2_stats = build_stage2_code_t13(code_roots, s2_path, args.code_mb)

    tok_counts = train_and_encode_bpe(
        [("stage0", s0_path), ("stage1", s1_path), ("stage2", s2_path)],
        out_dir,
        args.vocab_size,
    )

    manifest = {
        "format": "T13_STAGED_CORPUS_V1",
        "vocab_size": args.vocab_size,
        "stage0_gutenberg": {**s0_stats, "tokens": tok_counts["stage0"]},
        "stage1_novels_lore": {**s1_stats, "tokens": tok_counts["stage1"]},
        "stage2_code_t13": {**s2_stats, "tokens": tok_counts["stage2"]},
        "total_tokens": sum(tok_counts.values()),
    }
    (out_dir / "corpus_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"[done] Total tokens across all 3 stages: {manifest['total_tokens']:,}", flush=True)


if __name__ == "__main__":
    main()
