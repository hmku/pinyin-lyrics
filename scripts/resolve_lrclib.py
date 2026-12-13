"""Match songs to LRCLIB entries and write public/songs.json.

Only metadata + LRCLIB ids are stored; the web app fetches lyrics from LRCLIB at runtime.

Usage:
  python scripts/resolve_lrclib.py scripts/playlist_tpop.json [more playlists...]
Playlist JSON: {"name": ..., "tracks": [{"title", "artist", "duration"(s), "spotify_uri"?}]}
Existing entries in public/songs.json (matched by spotify_uri or title+artist) keep their lrclib_id,
so you can hand-fix a bad match by editing songs.json and re-running.
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://lrclib.net/api"
UA = "pinyin-lyrics/0.1 (https://github.com/hmku/pinyin-lyrics)"
OUT = Path(__file__).resolve().parent.parent / "public" / "songs.json"
CJK = re.compile(r"[一-鿿]")


def clean_title(t: str) -> list[str]:
    base = re.split(r"\s+-\s+", t)[0]
    base = re.sub(r"\s*[\(（](with|feat\.?)[^\)）]*[\)）]", "", base, flags=re.I)
    base = re.sub(r"\s+feat\..*$", "", base, flags=re.I).strip()
    out = [base]
    inner = re.findall(r"[\(（]([^\)）]+)[\)）]", base)
    out += [i.strip() for i in inner]
    stripped = re.sub(r"\s*[\(（][^\)）]*[\)）]", "", base).strip()
    if stripped and stripped not in out:
        out.append(stripped)
    return out


def get(path: str, **params: str) -> list | dict:
    url = f"{API}/{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            if attempt == 2:
                print(f"  ! {url}: {e}", file=sys.stderr)
                return []
            time.sleep(2)
    return []


def score(r: dict, dur: float) -> float:
    text = r.get("plainLyrics") or ""
    if r.get("instrumental") or not text:
        return -1e9
    s = -abs((r.get("duration") or 0) - dur)
    s += 10 if r.get("syncedLyrics") else 0
    cjk_frac = len(CJK.findall(text)) / max(1, len(text))
    s += 20 * min(1.0, cjk_frac * 3)
    if re.search(r"live|演唱會|演唱会", (r.get("albumName") or "") + (r.get("trackName") or ""), re.I):
        s -= 15
    return s


def resolve(track: dict) -> dict | None:
    dur = float(track.get("duration") or 0)
    artist = track["artist"].split(",")[0].strip()
    cands: dict[int, dict] = {}
    for title in clean_title(track["title"]):
        for params in ({"track_name": title, "artist_name": artist}, {"q": title}):
            res = get("search", **params)
            for r in res if isinstance(res, list) else []:
                if dur and abs((r.get("duration") or 0) - dur) > 20:
                    continue
                cands[r["id"]] = r
            time.sleep(0.2)
        if cands:
            break
    if not cands:
        return None
    return max(cands.values(), key=lambda r: score(r, dur))


def main(paths: list[str]) -> None:
    existing = json.loads(OUT.read_text()) if OUT.exists() else {"songs": []}
    by_key = {(s.get("spotify_uri") or f"{s['title']}|{s['artist']}"): s for s in existing["songs"]}
    songs: list[dict] = []
    seen: set[str] = set()
    for p in paths:
        pl = json.loads(Path(p).read_text())
        for t in pl["tracks"]:
            key = t.get("spotify_uri") or f"{t['title']}|{t['artist']}"
            if key in seen:
                continue
            seen.add(key)
            old = by_key.get(key)
            if old and old.get("lrclib_id"):
                songs.append(old)
                continue
            r = resolve(t)
            entry = {
                "title": t["title"],
                "artist": t["artist"],
                "duration": t.get("duration"),
                "spotify_uri": t.get("spotify_uri"),
                "playlist": pl.get("name"),
                "lrclib_id": r["id"] if r else None,
                "lrclib_title": r["trackName"] if r else None,
                "lrclib_artist": r["artistName"] if r else None,
                "album": r.get("albumName") if r else None,
                "synced": bool(r and r.get("syncedLyrics")),
            }
            print(("OK " if r else "-- ") + f"{t['title']} | {t['artist']} -> "
                  + (f"{r['id']} {r['trackName']} / {r['artistName']} / {r.get('albumName')}" if r else "not found"))
            songs.append(entry)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"songs": songs}, ensure_ascii=False, indent=1) + "\n")
    missing = [s["title"] for s in songs if not s.get("lrclib_id")]
    print(f"\n{len(songs)} songs, {len(songs) - len(missing)} matched. Missing: {missing}")


if __name__ == "__main__":
    main(sys.argv[1:] or [str(Path(__file__).parent / "playlist_tpop.json")])
