"""Chord sheet -> public/chords/<lrclib_id>.json (chord names + character positions only, no lyrics).

Usage:
  python scripts/chords.py <lrclib_id> --ug <ultimate-guitar tab url or id> [--dry-run]
  python scripts/chords.py <lrclib_id> --file sheet.txt --source-note <url>   # chords-over-lyrics text

How it works: the sheet's lyric lines (Chinese characters OR romanized pinyin) and our LRCLIB lyric lines
are both turned into toneless pinyin syllable tokens; the two token streams are aligned (difflib), and each
chord is attached to the syllable under/after its column, i.e. to a character of our lyric line.
Lines the sheet skips (repeated choruses) copy chords from an identical line that has them.

Output JSON:
  {"source", "capo", "key", "coverage",
   "lines": {"<i>": [[char_index, "Em7"], ...]},   # i = index among NON-EMPTY lyric lines (src/lyrics.js toLines),
                                                  # char_index = UTF-16 index in that raw line
   "interludes": [{"before": i, "label": "Intro", "chords": "Em7 Cadd9 G D/F#"}]}
"""
from __future__ import annotations

import argparse
import difflib
import html
import json
import re
import sys
import unicodedata
import urllib.request
from pathlib import Path

from opencc import OpenCC
from pypinyin import Style, lazy_pinyin

sys.path.insert(0, str(Path(__file__).parent))
from singer_parts import fetch, lines_of  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / "public" / "chords"
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36"}
t2s = OpenCC("t2s").convert
HAN = re.compile(r"[㐀-鿿豈-﫿]")
CHORD = re.compile(r"^[A-G][#b]?(m|maj|min|dim|aug|sus|add|M)?\d*(sus\d*|add\d+|maj\d*|M\d*|[#b]\d+|\(\w+\))*(/[A-G][#b]?)?$")
SECTION = re.compile(r"^\s*\[([^\]]+)\]\s*$")


def width(ch: str) -> int:
    return 2 if unicodedata.east_asian_width(ch) in "WF" else 1


def ug_content(ref: str) -> tuple[str, dict]:
    tab_id = re.search(r"(\d+)\s*$", ref).group(1)
    req = urllib.request.Request(f"https://tabs.ultimate-guitar.com/tab/{tab_id}", headers=UA)
    h = urllib.request.urlopen(req, timeout=30).read().decode("utf-8")
    d = json.loads(html.unescape(re.search(r'class="js-store" data-content="([^"]+)"', h).group(1)))
    tv = d["store"]["page"]["data"]["tab_view"]
    meta = tv.get("meta") or {}
    return tv["wiki_tab"]["content"], {"capo": meta.get("capo"), "key": meta.get("tonality"),
                                       "source": f"https://tabs.ultimate-guitar.com/tab/{tab_id}"}


def latin_base(ch: str) -> str:
    """ASCII letter for a Latin letter, dropping pinyin tone marks (sāi -> sai, lǜ -> lv); '' otherwise."""
    if ch.isascii():
        return ch if ch.isalpha() else ""
    d = unicodedata.normalize("NFD", ch)
    if not (d[0].isascii() and d[0].isalpha()):
        return ""
    return "v" if d[0] in "uU" and "\u0308" in d else d[0]


def tokens_of_text(text: str) -> list[tuple[str, int, int]]:
    """(token, start_col, end_col) using display columns (CJK = 2)."""
    toks: list[tuple[str, int, int]] = []
    col = 0
    word, wstart = "", 0
    simp = t2s(text)
    py = lazy_pinyin(simp, style=Style.NORMAL, errors=lambda x: [None] * len(x))
    # lazy_pinyin returns one item per Han char and groups non-Han runs; rebuild per-char mapping
    han_py = iter([p for p in lazy_pinyin([c for c in simp if HAN.match(c)], style=Style.NORMAL)])

    def flush() -> None:
        nonlocal word
        if word:
            toks.append((word.lower(), wstart, col))
            word = ""

    for ch in text:
        w = width(ch)
        if HAN.match(ch):
            flush()
            toks.append((next(han_py), col, col + w))
        elif (base := latin_base(ch)):
            if not word:
                wstart = col
            word += base
        else:
            flush()
        col += w
    flush()
    del py
    return toks


def parse_sheet(content: str):
    """-> list of rows: ("lyric", text, [(col, chord)]) | ("inter", label, "chords")"""
    rows = []
    label = ""
    raw = content.replace("\r", "").split("\n")
    i = 0
    while i < len(raw):
        line = raw[i].replace("[tab]", "").replace("[/tab]", "")
        if re.match(r"^\s*[eBGDAE]\|", line) or re.search(r"\[/ch\]\s*[-:=]?\s*[x\d]{6}\s*$", line):
            i += 1
            continue
        m = SECTION.match(line)
        if m and "[ch]" not in line:
            label = m.group(1)
            i += 1
            continue
        plain = re.sub(r"\[/?ch\]", "", line)
        is_chord_line = "[ch]" in line and not HAN.search(re.sub(r"\[ch\].*?\[/ch\]", "", line)) and \
            len(re.sub(r"\[ch\].*?\[/ch\]|[\s|/()x\d.-]", "", line)) == 0
        if is_chord_line:
            chords, col, pos = [], 0, 0
            for mm in re.finditer(r"\[ch\](.*?)\[/ch\]", line):
                col += len(line[pos:mm.start()])
                chords.append((col, mm.group(1)))
                col += len(mm.group(1))
                pos = mm.end()
            nxt = raw[i + 1].replace("[tab]", "").replace("[/tab]", "") if i + 1 < len(raw) else ""
            if nxt.strip() and "[ch]" not in nxt and not SECTION.match(nxt) and not re.match(r"^\s*[eBGDAE]\|", nxt):
                rows.append(("lyric", nxt, chords))
                i += 2
            else:
                rows.append(("inter", label, " ".join(c for _, c in chords)))
                i += 1
            continue
        if "[ch]" in line:  # inline chords inside lyric text: "[ch]G[/ch]你好"
            text, chords, pos = "", [], 0
            for mm in re.finditer(r"\[ch\](.*?)\[/ch\]", line):
                text += line[pos:mm.start()]
                chords.append((sum(width(c) for c in text), mm.group(1)))
                pos = mm.end()
            text += line[pos:]
            rows.append(("lyric", text, chords))
        elif plain.strip() and (HAN.search(plain) or re.search(r"[a-zA-Z]{2,}", plain)) and not re.search(r"capo|tuning|key:", plain, re.I):
            rows.append(("lyric", plain, []))
        i += 1
    return rows


def build(lrclib_id: int, content: str, meta: dict) -> dict:
    target = lines_of(fetch(lrclib_id))
    # target tokens: (syllable, line_idx, char_idx)
    tt: list[tuple[str, int, int]] = []
    for li, l in enumerate(target):
        simp = t2s(l)
        hp = iter(lazy_pinyin([c for c in simp if HAN.match(c)], style=Style.NORMAL))
        for m in re.finditer(r"[㐀-鿿豈-﫿]|[A-Za-z]+", l):
            tt.append((next(hp) if HAN.match(m.group(0)) else m.group(0).lower(), li, m.start()))
    rows = parse_sheet(content)
    st: list[tuple[str, int]] = []  # (syllable, row index)
    chord_at: dict[int, list[str]] = {}  # sheet token index -> chords
    for ri, r in enumerate(rows):
        if r[0] != "lyric":
            continue
        toks = tokens_of_text(r[1])
        # pinyin sheets: split joined syllables like "re-so" handled by tokenizer; tokens are words
        base = len(st)
        st += [(t, ri) for t, _, _ in toks]
        for col, ch in r[2]:
            if not toks:
                continue
            k = next((j for j, (_, s, e) in enumerate(toks) if s <= col < e), None)
            if k is None:
                k = next((j for j, (_, s, _) in enumerate(toks) if s >= col), len(toks) - 1)
            chord_at.setdefault(base + k, []).append(ch)
    a = [t for t, _ in st]
    b = [t for t, _, _ in tt]
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    s2t: dict[int, int] = {}
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            for k in range(i2 - i1):
                s2t[i1 + k] = j1 + k
        elif op == "replace" and j2 > j1:
            for k in range(i1, i2):
                s2t[k] = j1 + min(j2 - j1 - 1, round((k - i1) * (j2 - j1) / max(1, i2 - i1)))
    lines: dict[int, dict[int, str]] = {}
    for si, chs in chord_at.items():
        if si in s2t:
            _, li, ci = tt[s2t[si]]
            lines.setdefault(li, {})[ci] = chs[-1]
    # copy chords to identical lines the sheet didn't repeat
    norm = [re.sub(r"[\W_]+", "", t2s(l)) for l in target]
    for li in range(len(target)):
        if li not in lines and norm[li]:
            src = next((k for k in lines if norm[k] == norm[li]), None)
            if src is not None:  # map via kept-char positions: the lines may differ in punctuation/spaces
                keep = lambda l: [i for i, c in enumerate(l) if re.match(r"[^\W_]", c)]
                ks, kd = keep(target[src]), keep(target[li])
                lines[li] = {kd[ks.index(ci)] if ci in ks and len(ks) == len(kd) else ci: c
                             for ci, c in lines[src].items()}
    # interludes: place before the target line aligned to the next sheet lyric row
    inter = []
    for ri, r in enumerate(rows):
        if r[0] != "inter" or not r[2]:
            continue
        nxt = next((si for si, (_, rr) in enumerate(st) if rr > ri and si in s2t), None)
        before = tt[s2t[nxt]][1] if nxt is not None else len(target)
        inter.append({"before": before, "label": r[1], "chords": r[2]})
    lyric_lines = [i for i, l in enumerate(target) if HAN.search(l) or re.search(r"[A-Za-z]{2,}", l)]
    cov = round(sum(1 for i in lyric_lines if i in lines) / max(1, len(lyric_lines)), 2)
    match = round(sum(n for *_, n in sm.get_matching_blocks()) / max(1, len(a)), 2)
    return {**meta, "coverage": cov, "match": match,
            "lines": {str(k): sorted([[ci, c] for ci, c in v.items()]) for k, v in sorted(lines.items())},
            "interludes": inter}, target


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("lrclib_id", type=int)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--ug")
    g.add_argument("--file")
    ap.add_argument("--source-note", default="")
    ap.add_argument("--capo", type=int)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--show", action="store_true", help="print lines with chords inline for review")
    a = ap.parse_args()
    if a.ug:
        content, meta = ug_content(a.ug)
    else:
        content, meta = Path(a.file).read_text(encoding="utf-8"), {"capo": None, "key": None, "source": a.source_note}
    if a.capo is not None:
        meta["capo"] = a.capo
    if meta.get("capo") in (None, 0):
        m = re.search(r"capo\D{0,6}(\d+)", content, re.I)
        meta["capo"] = int(m.group(1)) if m else meta.get("capo")
    data, target = build(a.lrclib_id, content, meta)
    if a.show:
        inter = {}
        for it in data["interludes"]:
            inter.setdefault(it["before"], []).append(it)
        for i, l in enumerate(target):
            for it in inter.get(i, []):
                print(f"     [{it['label']}] {it['chords']}")
            cs = dict(data["lines"].get(str(i), []))
            print(f"{i:3d} " + "".join(f"[{cs[k]}]{ch}" if k in cs else ch for k, ch in enumerate(l)))
    print(json.dumps({k: data[k] for k in ("source", "capo", "key", "coverage", "match")}, ensure_ascii=False), file=sys.stderr)
    if not a.dry_run:
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / f"{a.lrclib_id}.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
        print(f"wrote {OUT}/{a.lrclib_id}.json", file=sys.stderr)


if __name__ == "__main__":
    main()
