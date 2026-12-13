"""Build per-line singer assignments ("parts") for duets -> public/parts.json.

The repo never stores lyric text. parts.json stores, per LRCLIB id, one code per
NON-EMPTY lyric line of that LRCLIB entry (same line definition as src/lyrics.js
toLines(): timestamps stripped, blank lines dropped):
    A, B, C...  = a singer (see "singers")
    +           = sung together (合)
    -           = not sung / credits / spoken metadata

Source of the singer info is an *annotated* copy of the lyrics: another LRCLIB entry
(--src-id) or a local text file (--src-file, keep it OUTSIDE the repo), with markers like
"男：", "女：", "合：", "周杰倫：", "(合)" at the start of a line (or alone on a line).
A marker applies to its line and all following lines until the next marker.
Lines of the target are aligned to the source (traditional/simplified-insensitive).

Example:
  python scripts/singer_parts.py 29479038 --src-id 31648545 \
     --map 男=A 女=B 合=+ 男女=+ 女男=+ --singers A=周杰倫 B=梁心頤
Prints a review table (line, code, start of line) — check it, then it is written.
"""
from __future__ import annotations

import argparse
import difflib
import json
import re
import sys
import urllib.request
from pathlib import Path

try:
    from opencc import OpenCC  # pip install opencc-python-reimplemented
    _t2s = OpenCC("t2s").convert
except ImportError:  # pragma: no cover
    _t2s = lambda s: s  # noqa: E731

OUT = Path(__file__).resolve().parent.parent / "public" / "parts.json"
TS = re.compile(r"^\s*(\[[^\]]*\])+")
CREDIT = re.compile(r"(词|詞|曲|编曲|編曲|制作|製作|監製|监制|演唱|和声|和聲|Lyric|Compos|Arrang|Produc)\s*[:：]", re.I)


def fetch(i: int) -> str:
    req = urllib.request.Request(f"https://lrclib.net/api/get/{i}", headers={"User-Agent": "pinyin-lyrics/0.1"})
    d = json.load(urllib.request.urlopen(req, timeout=30))
    return d.get("plainLyrics") or d.get("syncedLyrics") or ""


def lines_of(text: str) -> list[str]:
    """Must match src/lyrics.js toLines() + non-empty filter."""
    out = [TS.sub("", l.replace("\r", "")).strip() for l in text.split("\n")]
    return [l for l in out if l]


def norm(s: str) -> str:
    return re.sub(r"[\W_]+", "", _t2s(s)).lower()


def parse_annotated(lines: list[str], mapping: dict[str, str]) -> list[tuple[str, str]]:
    keys = sorted(mapping, key=len, reverse=True)
    alt = "|".join(re.escape(k) for k in keys)
    mk = re.compile(rf"^(?:[\(（\[【]\s*({alt})\s*[\)）\]】]\s*[:：]?|({alt})\s*[:：])\s*")
    cur = "-"
    out: list[tuple[str, str]] = []
    for l in lines:
        m = mk.match(l)
        if m:
            cur = mapping[m.group(1) or m.group(2)]
            l = l[m.end(0):].strip()
            if not l:
                continue
        out.append((l, "-" if CREDIT.search(l) else cur))
    return out


def align(target: list[str], src: list[tuple[str, str]]) -> str:
    a = [norm(t) for t in target]
    b = [norm(s) for s, _ in src]
    codes = ["?"] * len(a)
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            for k in range(i2 - i1):
                codes[i1 + k] = src[j1 + k][1]
        elif op == "replace":
            for i in range(i1, i2):  # fuzzy match within the replaced block
                best = max(range(j1, j2), key=lambda j: difflib.SequenceMatcher(None, a[i], b[j]).ratio())
                if difflib.SequenceMatcher(None, a[i], b[best]).ratio() > 0.5:
                    codes[i] = src[best][1]
    for i, t in enumerate(target):
        if CREDIT.search(t):
            codes[i] = "-"
    return "".join(codes)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("lrclib_id", type=int)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--src-id", type=int)
    g.add_argument("--src-file")
    g.add_argument("--codes", help="give the code string directly (one char per non-empty line)")
    ap.add_argument("--map", nargs="*", default=[], help="marker=code, e.g. 男=A 女=B 合=+")
    ap.add_argument("--singers", nargs="+", required=True, help="code=name, e.g. A=周杰倫 B=費玉清")
    ap.add_argument("--source-note", default="", help="where the singer info came from (URL/description)")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    target = lines_of(fetch(a.lrclib_id))
    if a.codes:
        codes = a.codes
    else:
        mapping = dict(m.split("=", 1) for m in a.map)
        text = fetch(a.src_id) if a.src_id else Path(a.src_file).read_text(encoding="utf-8")
        codes = align(target, parse_annotated(lines_of(text), mapping))
    if len(codes) != len(target):
        sys.exit(f"code length {len(codes)} != {len(target)} lines")
    for i, (t, c) in enumerate(zip(target, codes)):
        print(f"{i:3d} {c} {t[:10]}")
    unk = codes.count("?")
    print(f"\n{len(codes)} lines, unresolved '?': {unk}", file=sys.stderr)
    if a.dry_run:
        return
    data = json.loads(OUT.read_text()) if OUT.exists() else {}
    data[str(a.lrclib_id)] = {
        "singers": dict(s.split("=", 1) for s in a.singers),
        "lines": codes,
        "source": a.source_note or (f"lrclib:{a.src_id}" if a.src_id else "manual"),
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True) + "\n")
    print(f"wrote {OUT}", file=sys.stderr)


if __name__ == "__main__":
    main()
