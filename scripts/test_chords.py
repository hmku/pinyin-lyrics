"""Regression tests for scripts/chords.py (no network: synthetic sheets + target lines).

Run: python3 scripts/test_chords.py
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import chords  # noqa: E402
from chords import build, parse_sheet, plain_chord_line, split_pinyin, tokenize  # noqa: E402

META = {"capo": None, "key": None, "source": "test"}
TARGET = ["我想你了", "你在哪里", "天空很蓝", "白云很白"]


def run(sheet: str, target: list[str] = TARGET) -> dict:
    data, _ = build(0, sheet, META, target)
    assert set(data) == {"source", "capo", "key", "coverage", "match", "lines", "interludes", "sections"}, data.keys()
    return data


def lyric_rows(sheet: str) -> list:
    return [r for r in parse_sheet(sheet) if r[0] == "lyric"]


def test_tagged_chord_lines() -> None:
    d = run("[Verse]\n[tab][ch]G[/ch]   [ch]Em[/ch]\n我想你了[/tab]\n[ch]C[/ch]     [ch]D[/ch]\n你在哪里\n")
    # chord columns: G at col 0 -> 我, Em at col 4 -> 你 (CJK chars are 2 columns wide)
    assert d["lines"]["0"] == [[0, "G"], [2, "Em"]], d["lines"]
    assert d["lines"]["1"] == [[0, "C"], [3, "D"]], d["lines"]
    assert d["sections"] == [{"before": 0, "label": "Verse"}]


def test_inline_chords() -> None:
    d = run("[ch]G[/ch]我想[ch]Em[/ch]你了\n你在[ch]C[/ch]哪里\n")
    assert d["lines"]["0"] == [[0, "G"], [2, "Em"]]
    assert d["lines"]["1"] == [[2, "C"]]


def test_interludes_and_sections() -> None:
    sheet = ("[Intro]\n[ch]Am[/ch] [ch]F[/ch] [ch]C[/ch] [ch]G[/ch]\n\n[Verse 1]\n[ch]G[/ch]\n我想你了\n"
             "[ch]C[/ch]\n你在哪里\n\n[Chorus x2]\n[ch]F[/ch]\n天空很蓝\n[ch]G[/ch]\n白云很白\n")
    d = run(sheet)
    assert d["interludes"] == [{"before": 0, "label": "Intro", "chords": "Am F C G"}], d["interludes"]
    assert d["sections"] == [{"before": 0, "label": "Verse 1"}, {"before": 2, "label": "Chorus"}], d["sections"]
    assert d["coverage"] == 1.0 and d["match"] == 1.0


def test_plain_chord_lines() -> None:
    assert plain_chord_line("Em7   Cadd9   G") == "[ch]Em7[/ch]   [ch]Cadd9[/ch]   [ch]G[/ch]"
    assert plain_chord_line("| C - G/B | (x2)") == "| [ch]C[/ch] - [ch]G/B[/ch] | (x2)"
    for not_chords in ["Ba ba ba", "Am I wrong", "我想你了", "Capo 2", ""]:
        assert plain_chord_line(not_chords) is None, not_chords
    # UG content and --file sheets: plain chord line above a lyric line, columns preserved
    d = run("Em7 Cadd9\n我想你了\nG   D/F#\n你在哪里\nAm  F  C  G\n\n天空很蓝\n")
    assert d["lines"]["0"] == [[0, "Em7"], [2, "Cadd9"]], d["lines"]
    assert d["lines"]["1"] == [[0, "G"], [2, "D/F#"]], d["lines"]
    assert d["interludes"] == [{"before": 2, "label": "", "chords": "Am F C G"}], d["interludes"]


def test_joined_pinyin() -> None:
    assert split_pinyin("duiqi") == ["dui", "qi"]
    assert split_pinyin("xiangni") == ["xiang", "ni"]
    assert split_pinyin("women") == ["wo", "men"]
    assert split_pinyin("baby") == ["baby"] and split_pinyin("no") == ["no"] and split_pinyin("woo") == ["woo"]
    assert [t for t, *_ in tokenize("Bié duīqì huáiniàn")] == ["bie", "dui", "qi", "huai", "nian"]
    # decomposed tone marks (combining characters) stay inside the word
    assert [t for t, *_ in tokenize("xiàng nǐ")] == ["xiang", "ni"]
    # chords above joined pinyin land on the right syllable: col 7 = "ni" of "xiangni"
    d = run("G      Em\nwoxiangnile\n", ["我想你了"])
    assert d["lines"]["0"] == [[0, "G"], [2, "Em"]], d["lines"]


def test_tab_lines_skipped() -> None:
    sheet = ("[ch]G[/ch]\n我想你了\n"
             "e|-----0-----|\nB|---1---1---|\nEb|--3--3-----|\nBb|-----------|\nD#|--2-------|\n"
             "Ab|-----------|\neb|---0---|\nA |--2--2--|\n|----2----|\n"
             "[ch]C[/ch]\n你在哪里\n")
    rows = parse_sheet(sheet)
    assert [r[0] for r in rows] == ["lyric", "lyric"], rows
    assert chords.TAB_LINE.match("G | C | D") is None


def test_chinese_and_pinyin_rows() -> None:
    # chords above the Chinese row, pinyin row below -> keep the Chinese row
    rows = lyric_rows("[ch]G[/ch]  [ch]Em[/ch]\n我想你了\nwǒ xiǎng nǐ le\n")
    assert rows == [("lyric", "我想你了", [(0, "G"), (3, "Em")])], rows
    # chords above the pinyin row, Chinese row below -> keep the pinyin row
    rows = lyric_rows("G       Em\nwo xiang ni le\n我想你了\n")
    assert len(rows) == 1 and rows[0][1] == "wo xiang ni le", rows
    # pinyin row first, then chords + Chinese row
    rows = lyric_rows("wǒ xiǎngnǐ le\n[ch]G[/ch]  [ch]Em[/ch]\n我想你了\n")
    assert len(rows) == 1 and rows[0][1] == "我想你了", rows
    # neither has chords -> keep the Chinese row
    rows = lyric_rows("wo xiang ni le\n我想你了\n")
    assert len(rows) == 1 and rows[0][1] == "我想你了", rows
    d = run("G       Em\nwo xiang ni le\n我想你了\nC\n你在哪里\nni zai na li\n")
    assert d["lines"]["0"] == [[0, "G"], [2, "Em"]] and d["lines"]["1"] == [[0, "C"]], d["lines"]
    assert d["match"] == 1.0


def test_repeated_copy() -> None:
    target = ["我想你了", "你在哪里", "天空很蓝", "白云很白", "我们一起走吧", "不要回头"]
    trad = ("TRADITIONAL CHINESE (SIMPLIFIED BELOW)\n[Verse]\n[ch]G[/ch]\n我想你了\n[ch]C[/ch]\n你在哪裡\n"
            "[ch]Am[/ch]\n天空很藍\n[ch]F[/ch]\n白雲很白\n[Chorus]\n[ch]D[/ch]\n我們一起走吧\n[ch]G[/ch]\n不要回頭\n")
    simp = "SIMPLIFIED CHINESE\n[Verse]\n我想你了\n你在哪里\n天空很蓝\n白云很白\n[Chorus]\n我们一起走吧\n不要回头\n"
    for sheet, first_chord in [(trad + "\n" + simp, "G"), (simp + "\n" + trad, "G")]:
        d = run(sheet, target)
        assert d["match"] == 1.0 and d["coverage"] == 1.0, (d["match"], d["coverage"])
        assert d["lines"]["0"] == [[0, first_chord]], d["lines"]
        assert d["sections"] == [{"before": 0, "label": "Verse"}, {"before": 4, "label": "Chorus"}], d["sections"]
    # both copies chorded (Chinese + pinyin copy): first copy wins
    pinyin = ("Pinyin\n[Verse]\nEm\nwo xiang ni le\nEm\nni zai na li\nEm\ntian kong hen lan\nEm\nbai yun hen bai\n"
              "[Chorus]\nEm\nwomen yiqi zou ba\nEm\nbu yao hui tou\n")
    d = run(trad + "\n" + pinyin, target)
    assert d["match"] == 1.0 and d["lines"]["0"] == [[0, "G"]], d
    # a song the sheet writes once is not cut even if a chorus repeats
    once = trad.replace("SIMPLIFIED BELOW", "")
    assert len(chords.drop_repeated_copy(parse_sheet(once), 30)) == len(parse_sheet(once))


def test_repeated_lines_copied() -> None:
    d = run("[ch]G[/ch]\n我想你了\n[ch]C[/ch]\n你在哪里\n", ["我想你了", "你在哪里", "我想你了！"])
    assert d["lines"]["2"] == [[0, "G"]], d["lines"]


if __name__ == "__main__":
    tests = [(n, f) for n, f in sorted(globals().items()) if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"ok   {name}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {name}: {type(e).__name__} {e}")
    print(f"{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
