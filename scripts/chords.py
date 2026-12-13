"""Chord sheet -> public/chords/<lrclib_id>.json (chord names + character positions only, no lyrics).

Usage:
  python scripts/chords.py <lrclib_id> --ug <ultimate-guitar tab url or id> [--dry-run] [--key X] [--capo N]
  python scripts/chords.py <lrclib_id> --file sheet.txt --source-note <url> [--key X] [--capo N]
  Key/capo: flags win; else UG metadata (--ug); else "Key: X" / "Capo: N" text in the sheet.

How it works: the sheet's lyric lines (Chinese characters OR romanized pinyin) and our LRCLIB lyric lines
are both turned into toneless pinyin syllable tokens; the two token streams are aligned (difflib), and each
chord is attached to the syllable under/after its column, i.e. to a character of our lyric line.
Lines the sheet skips (repeated choruses) copy chords from an identical line that has them.
Several chords on one syllable are spread forward onto the following chord-free syllables of the line (up to the
next chorded one); what doesn't fit is joined with spaces ("E7 E7/G#") at the last slot. Within a line a chord
identical to the previous chord is dropped (strum-marker sheets repeat it every beat); the first chord of a line is
always kept. "N.C." / "NC" (no chord) is a chord token, normalized to "N.C.".

built_from: "ug" (--ug run) or "file" (--file run, usually a hand-cleaned sheet). Never regenerate a file whose
built_from is "file" (or a known cleaned-sheet song) from --ug without comparing coverage/match first: the cleaned
sheet usually aligns better and the UG output would silently replace it.

Output JSON:
  {"source", "capo", "key", "built_from", "coverage", "match",
   "lines": {"<i>": [[char_index, "Em7"], ...]},   # i = index among NON-EMPTY lyric lines (src/lyrics.js toLines),
                                                  # char_index = UTF-16 index in that raw line
   "interludes": [{"before": i, "label": "Intro", "chords": "Em7 Cadd9 G D/F#"}],
   "sections": [{"before": i, "label": "Chorus"}]}         # song-part labels (from the sheet's [Verse]/[Chorus]…)
"""
from __future__ import annotations

import argparse
import difflib
import html
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
from pathlib import Path

from opencc import OpenCC
from pypinyin import Style, lazy_pinyin

sys.path.insert(0, str(Path(__file__).parent))
from singer_parts import fetch, lines_of  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / "public" / "chords"
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36"}
t2s = OpenCC("t2s").convert
HAN = re.compile(r"[㐀-鿿豈-﫿]")
CHORD = re.compile(r"^(N\.?C\.?|[A-G][#b]?(m|maj|min|dim|aug|sus|add|M)?\d*(sus\d*|add\d+|maj\d*|M\d*|[#b]\d+|\(\w+\))*(/[A-G][#b]?)?)$")
NO_CHORD = re.compile(r"(?<![\w\]])N\.?C\.?(?![\w\[])")


def norm_chord(c: str) -> str:
    return "N.C." if re.fullmatch(r"N\.?C\.?", c.strip()) else c


def dedupe_consecutive(chords: list) -> list:
    """[(pos, chord), ...] in line order -> drop a chord equal to the previous chord of the same line."""
    out: list = []
    for item in chords:
        if not out or out[-1][1] != item[1]:
            out.append(item)
    return out


def sheet_meta(content: str, meta: dict, capo: int | None = None, key: str | None = None) -> dict:
    """Fill capo/key: explicit flags win, then existing meta (UG), then "Capo: N" / "Key: X" text in the sheet."""
    meta = dict(meta)
    if capo is not None:
        meta["capo"] = capo
    elif meta.get("capo") in (None, 0):
        m = re.search(r"capo\D{0,6}(\d+)", content, re.I)
        meta["capo"] = int(m.group(1)) if m else meta.get("capo")
    if key:
        meta["key"] = key
    elif not meta.get("key"):
        m = re.search(r"\b(?:key|tonality|調|调)\s*(?:of\s*)?[:：=]?\s*([A-G][#b♯♭]?m?)(?![a-z])", content, re.I)
        meta["key"] = m.group(1).replace("♯", "#").replace("♭", "b") if m else meta.get("key")
    return meta
SECTION = re.compile(r"^\s*\[([^\]]+)\]\s*$")
# guitar-tab staff lines in any tuning ("e|--0--", "Eb|-3-", "D#|", "|---2---|")
TAB_LINE = re.compile(r"^\s*([A-Ga-g][#b]?\s?\|.*--.*|[eBGDAE][#b]?\|.*|\|?[-\d|hpbrsx/\\~()*. ]*-{4,}[-\d|hpbrsx/\\~()*. ]*)$")
COPY_HEADER = re.compile(r"\b(simplified|traditional|pinyin|chinese|lyrics below|scroll down)\b", re.I)


def width(ch: str) -> int:
    return 2 if unicodedata.east_asian_width(ch) in "WF" else 1


CACHE = Path(os.environ.get("CHORDS_CACHE", Path.home() / ".cache" / "pinyin-lyrics" / "ug"))


def ug_page(url: str) -> str:
    """Fetch with curl (UG answers Python's urllib with HTTP 429) and cache on disk (outside the repo)."""
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / (re.sub(r"\W+", "_", url)[-120:] + ".html")
    if f.exists() and f.stat().st_size > 1000:
        return f.read_text(encoding="utf-8")
    for attempt in range(4):
        r = subprocess.run(["curl", "-s", "--max-time", "30", "-A", UA["User-Agent"], url], capture_output=True)
        h = r.stdout.decode("utf-8", "replace")
        if "js-store" in h:
            f.write_text(h, encoding="utf-8")
            return h
        time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"could not fetch {url}")


def ug_content(ref: str) -> tuple[str, dict]:
    tab_id = re.search(r"(\d+)\s*$", ref).group(1)
    h = ug_page(f"https://tabs.ultimate-guitar.com/tab/{tab_id}")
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


def _syllables() -> frozenset[str]:
    from pypinyin.pinyin_dict import pinyin_dict
    out = set()
    for v in pinyin_dict.values():
        for p in v.split(","):
            b = "".join(latin_base(c) for c in unicodedata.normalize("NFC", p))
            if b.isascii() and b.isalpha():
                out.add(b)
    return frozenset(out - {"n", "m", "ng", "hm", "hng"})  # interjection-only readings: would split "no" -> n|o


SYLLABLES = _syllables()


def split_pinyin(word: str) -> list[str]:
    """Joined pinyin -> syllables ("duiqi" -> dui|qi, "xiangni" -> xiang|ni): longest-match first, with
    backtracking so the whole word is covered. Words that don't segment (English "baby") stay whole, and so do
    words needing a one-letter syllable (a/e/o), which in sheets are mostly ad-libs ("woo", "ooh"), not pinyin."""
    if len(word) <= 6 and word in SYLLABLES:
        return [word]
    memo: dict[int, list[str] | None] = {}

    def go(i: int) -> list[str] | None:
        if i == len(word):
            return []
        if i not in memo:
            memo[i] = None
            for j in range(min(len(word), i + 6), i, -1):
                if j - i > 1 and word[i:j] in SYLLABLES and (rest := go(j)) is not None:
                    memo[i] = [word[i:j]] + rest
                    break
        return memo[i]

    return go(0) or [word]


def tokenize(text: str) -> list[tuple[str, int, int, int]]:
    """Toneless pinyin syllables of a line: (syllable, char_index, start_col, end_col).
    Han chars -> pypinyin (via simplified); Latin words (tone marks stripped by latin_base) -> split_pinyin.
    Columns are display columns (CJK = 2), used to put chord-line columns over sheet lyrics."""
    toks: list[tuple[str, int, int, int]] = []
    simp = t2s(text)
    han_py = iter(lazy_pinyin([c for c in simp if HAN.match(c)], style=Style.NORMAL))
    word: list[tuple[str, int, int]] = []  # (base letter, char index, col)
    col = 0

    def flush(end_col: int) -> None:
        if not word:
            return
        w = "".join(b for b, _, _ in word).lower()
        off = 0
        for k, syl in enumerate(pieces := split_pinyin(w)):
            _, ci, c0 = word[off]
            off += len(syl)
            toks.append((syl, ci, c0, word[off][2] if k < len(pieces) - 1 else end_col))
        word.clear()

    for i, ch in enumerate(text):
        if unicodedata.combining(ch):  # decomposed tone mark: part of the current letter, zero width
            continue
        w = width(ch)
        if HAN.match(ch):
            flush(col)
            toks.append((next(han_py), i, col, col + w))
        elif (base := latin_base(ch)):
            word.append((base, i, col))
        else:
            flush(col)
        col += w
    flush(col)
    return toks


def tokens_of_text(text: str) -> list[tuple[str, int, int]]:
    """(token, start_col, end_col) using display columns (CJK = 2)."""
    return [(t, c0, c1) for t, _, c0, c1 in tokenize(text)]


def clean_label(x: str) -> str:
    x = re.sub(r"\s*[x×]\s*\d+\s*$|\s*\(?\d+x\)?\s*$", "", x.strip(), flags=re.I)
    return x[:1].upper() + x[1:] if x else x


def same_lyric_other_script(r1: tuple, r2: tuple) -> bool:
    """Two lyric rows that are the same line in different scripts (Chinese vs pinyin): similar syllables."""
    t1, t2 = r1[1], r2[1]
    if bool(HAN.search(t1)) == bool(HAN.search(t2)) or (r1[2] and r2[2]):  # both chorded: two different lines
        return False
    a, b = [t for t, *_ in tokenize(t1)], [t for t, *_ in tokenize(t2)]
    if not a or not b:
        return False
    if difflib.SequenceMatcher(None, a, b, autojunk=False).ratio() >= 0.5:
        return True
    # unusual romanization: fall back to a similar syllable count when one of the two rows carries the chords
    return bool(r1[2] or r2[2]) and abs(len(a) - len(b)) <= max(2, 0.3 * max(len(a), len(b)))


def drop_other_script_copies(rows: list) -> list:
    """Sheets that print a Chinese row AND a pinyin row for each line (either order, chords above either):
    keep one — the row the chords were written above; if neither has chords, the Chinese row."""
    out: list = []
    for r in rows:
        prev = out[-1] if out else None
        if r[0] == "lyric" and prev and prev[0] == "lyric" and same_lyric_other_script(prev, r):
            if r[2] and not prev[2] or (not r[2] and not prev[2] and HAN.search(r[1])):
                out[-1] = r  # the new row carries the chords (or is the Chinese one): replace
            continue
        out.append(r)
    return out


def chord_count(rows: list) -> int:
    return sum(len(r[2]) for r in rows if r[0] == "lyric") + sum(len(r[2].split()) for r in rows if r[0] == "inter")


def drop_repeated_copy(rows: list, n_target: int) -> list:
    """Sheets that write the whole song twice (traditional + simplified, or Chinese + pinyin) while the
    target lyrics have it once: keep only the copy that carries chords (more chords; tie -> the first)."""
    lyr = [(ri, [t for t, *_ in tokenize(r[1])]) for ri, r in enumerate(rows) if r[0] == "lyric"]
    toks = [t for _, ts in lyr for t in ts]
    n = len(toks)
    if not n_target or n < 1.5 * n_target:
        return rows
    best, cut, acc = 0.0, None, 0
    for ri, ts in lyr:
        if 0.35 * n <= acc <= 0.65 * n:
            ratio = difflib.SequenceMatcher(None, toks[:acc], toks[acc:], autojunk=False).ratio()
            if ratio > best:
                best, cut = ratio, ri
        acc += len(ts)
    if cut is None or best < 0.7:
        return rows
    # start the 2nd copy at the section header(s) right before its first lyric row
    while cut > 0 and rows[cut - 1][0] == "section":
        cut -= 1
    first, second = rows[:cut], rows[cut:]
    return second if chord_count(second) > chord_count(first) else first


def plain_chord_line(line: str) -> str | None:
    """'Em7   Cadd9  G  (x2)' (chords without [ch] tags) -> the same line with [ch] tags; None if not a chord line."""
    if "[ch]" in line or HAN.search(line) or not line.strip():
        return None
    out, pos, n = "", 0, 0
    for m in re.finditer(r"[^\s|()\-]+", line):
        tok = m.group(0)
        if re.fullmatch(r"[x×]\d+|\d+[x×]|/|\.+|%", tok, re.I):
            continue
        if not CHORD.match(tok):
            return None
        out += line[pos:m.start()] + f"[ch]{norm_chord(tok)}[/ch]"
        pos, n = m.end(), n + 1
    return out + line[pos:] if n else None


def parse_sheet(content: str):
    """-> list of rows: ("lyric", text, [(col, chord)]) | ("inter", label, "chords") | ("section", label)"""
    rows = []
    label = ""
    raw = unicodedata.normalize("NFC", content).replace("\r", "").split("\n")

    def get(k: int) -> str:
        if k >= len(raw):
            return ""
        x = raw[k].replace("[tab]", "").replace("[/tab]", "")
        if "[ch]" in x and not HAN.search(x):  # bare "N.C." between tagged chords
            x = NO_CHORD.sub(lambda mm: "[ch]N.C.[/ch]", re.sub(r"\[ch\]\s*N\.?C\.?\s*\[/ch\]", "N.C.", x))
        return x if TAB_LINE.match(x) else plain_chord_line(x) or x

    def skip(x: str) -> bool:  # tab staff lines, chord-fingering lines ("[ch]Am[/ch] x02210", "Em - 022000 or 779987")
        return bool(TAB_LINE.match(x) or re.search(r"\[/ch\]\s*[-:=]?\s*[x\d]{6}\s*$", x)
                    or (not HAN.search(x) and re.search(r"(^|\s)[x\d]{6}(\s|$)", re.sub(r"\[/?\w+\]", " ", x))))

    i = 0
    while i < len(raw):
        line = get(i)
        if skip(line):
            i += 1
            continue
        m = SECTION.match(line)
        if m and "[ch]" not in line:
            label = clean_label(m.group(1))
            rows.append(("section", label))
            i += 1
            continue
        plain = re.sub(r"\[/?ch\]", "", line)
        is_chord_line = "[ch]" in line and not HAN.search(re.sub(r"\[ch\].*?\[/ch\]", "", line)) and \
            len(re.sub(r"\[ch\].*?\[/ch\]|\bor\b|[\s|/()x\d.-]", "", line)) == 0
        if is_chord_line:
            chords, col, pos = [], 0, 0
            for mm in re.finditer(r"\[ch\](.*?)\[/ch\]", line):
                col += len(line[pos:mm.start()])
                chords.append((col, norm_chord(mm.group(1))))
                col += len(mm.group(1))
                pos = mm.end()
            chords = dedupe_consecutive(chords)
            nxt = get(i + 1)
            if nxt.strip() and "[ch]" not in nxt and not SECTION.match(nxt) and not skip(nxt) \
                    and not COPY_HEADER.search(nxt):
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
                chords.append((sum(width(c) for c in text), norm_chord(mm.group(1))))
                pos = mm.end()
            text += line[pos:]
            chords = dedupe_consecutive(chords)
            rows.append(("lyric", text, chords))
        elif plain.strip() and (HAN.search(plain) or re.search(r"[a-zA-Z]{2,}", plain)) \
                and not re.search(r"capo|tuning|key:", plain, re.I) \
                and not (not HAN.search(plain) and COPY_HEADER.search(plain)):
            rows.append(("lyric", plain, []))
        i += 1
    return drop_other_script_copies(rows)


def place_chords(flat: list[tuple[int, str]], slots: list[int]) -> dict[int, str]:
    """[(char_idx, chord)] in order -> {char_idx: chord}. Several chords on one char: the extra ones move forward
    onto the line's following syllable chars (`slots`) that have no chord, up to the next chorded char; the rest
    are joined with spaces at the last slot used."""
    groups: dict[int, list[str]] = {}
    for ci, c in flat:
        groups.setdefault(ci, []).append(c)
    out: dict[int, str] = {}
    taken = sorted(groups)
    for n, ci in enumerate(taken):
        chs = groups[ci]
        nxt = taken[n + 1] if n + 1 < len(taken) else None
        free = [s for s in slots if s > ci and (nxt is None or s < nxt)]
        pos = [ci] + free[:len(chs) - 1]
        for k, p in enumerate(pos):
            out[p] = " ".join(chs[k:]) if k == len(pos) - 1 else chs[k]
    return out


def build(lrclib_id: int, content: str, meta: dict, target: list[str] | None = None):
    """-> (chord data, target lines). `target` (LRCLIB lines) is fetched when not given (tests pass it)."""
    if target is None:
        target = lines_of(fetch(lrclib_id))
    # target tokens: (syllable, line_idx, char_idx) - same tokenizer as the sheet side
    tt = [(t, li, ci) for li, l in enumerate(target) for t, ci, _, _ in tokenize(l)]
    rows = drop_repeated_copy(parse_sheet(content), len(tt))
    st: list[tuple[str, int]] = []  # (syllable, row index)
    chord_at: dict[int, list[str]] = {}  # sheet token index -> chords
    for ri, r in enumerate(rows):
        if r[0] != "lyric":
            continue
        toks = tokens_of_text(r[1])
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
    flat: dict[int, list[tuple[int, str]]] = {}  # target line -> [(char_idx, chord)] in sheet order
    for si in sorted(chord_at):
        if si in s2t:
            _, li, ci = tt[s2t[si]]
            flat.setdefault(li, []).extend((ci, c) for c in chord_at[si])
    lines = {li: place_chords(dedupe_consecutive(fl), [ci for _, ci, _, _ in tokenize(target[li])])
             for li, fl in flat.items()}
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
    # sections: a header followed by lyric rows -> label before the first aligned target line
    sections: list[dict] = []
    for ri, r in enumerate(rows):
        if r[0] != "section" or not r[1]:
            continue
        nxt_row = next((k for k in range(ri + 1, len(rows)) if rows[k][0] in ("lyric", "section")), None)
        if nxt_row is None or rows[nxt_row][0] != "lyric":
            continue  # instrumental section: shown via its interlude row
        nxt = next((si for si, (_, rr) in enumerate(st) if rr >= nxt_row and si in s2t), None)
        if nxt is None:
            continue
        before = tt[s2t[nxt]][1]
        if not any(x["before"] == before for x in sections) and (not sections or before > sections[-1]["before"]):
            sections.append({"before": before, "label": r[1]})
    # choruses the sheet didn't write out again: same opening line as a labelled chorus
    for sec in [x for x in sections if re.search(r"chorus|副歌", x["label"], re.I) and not re.search(r"pre", x["label"], re.I)]:
        key = (norm[sec["before"]], norm[sec["before"] + 1] if sec["before"] + 1 < len(norm) else "")
        for li in range(len(target) - 1):
            if norm[li] and (norm[li], norm[li + 1]) == key and all(abs(x["before"] - li) > 1 for x in sections):
                sections.append({"before": li, "label": sec["label"]})
    sections.sort(key=lambda x: x["before"])
    lyric_lines = [i for i, l in enumerate(target) if HAN.search(l) or re.search(r"[A-Za-z]{2,}", l)]
    cov = round(sum(1 for i in lyric_lines if i in lines) / max(1, len(lyric_lines)), 2)
    match = round(sum(n for *_, n in sm.get_matching_blocks()) / max(1, len(a)), 2)
    return {**meta, "coverage": cov, "match": match,
            "lines": {str(k): sorted([[ci, c] for ci, c in v.items()]) for k, v in sorted(lines.items())},
            "interludes": inter, "sections": sections}, target


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("lrclib_id", type=int)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--ug")
    g.add_argument("--file")
    ap.add_argument("--source-note", default="")
    ap.add_argument("--capo", type=int)
    ap.add_argument("--key")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--show", action="store_true", help="print lines with chords inline for review")
    a = ap.parse_args()
    if a.ug:
        content, meta = ug_content(a.ug)
    else:
        content, meta = Path(a.file).read_text(encoding="utf-8"), {"capo": None, "key": None, "source": a.source_note}
    meta = {**sheet_meta(content, meta, a.capo, a.key), "built_from": "ug" if a.ug else "file"}
    data, target = build(a.lrclib_id, content, meta)
    if a.show:
        inter = {}
        for it in data["interludes"]:
            inter.setdefault(it["before"], []).append(it)
        for i, l in enumerate(target):
            for it in inter.get(i, []):
                print(f"     [{it['label']}] {it['chords']}")
            for sec in [x for x in data["sections"] if x["before"] == i]:
                print(f"   == {sec['label']} ==")
            cs = dict(data["lines"].get(str(i), []))
            print(f"{i:3d} " + "".join(f"[{cs[k]}]{ch}" if k in cs else ch for k, ch in enumerate(l)))
    print(json.dumps({k: data[k] for k in ("source", "capo", "key", "built_from", "coverage", "match")}, ensure_ascii=False), file=sys.stderr)
    if not a.dry_run:
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / f"{a.lrclib_id}.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
        print(f"wrote {OUT}/{a.lrclib_id}.json", file=sys.stderr)


if __name__ == "__main__":
    main()
