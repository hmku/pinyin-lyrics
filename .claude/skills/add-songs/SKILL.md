---
name: add-songs
description: Add songs or a whole Spotify playlist to the pinyin-lyrics site - fetch the track list, deduplicate against public/songs.json, match each track to LRCLIB, verify the matches, add duet singer colouring (public/parts.json) for every duet/feature track, add guitar chords (public/chords/<id>.json) and song-part labels (public/sections.json), and cross-check them. Use when the user shares a Spotify playlist/song link or asks to add songs, fix a wrong match, or colour who sings what.
---

# Add songs (and duet singer parts)

Network (all on the Default cloud environment): `open.spotify.com`, `lrclib.net`; duet labels: `music.163.com`,
`www.kkbox.com`, `y.qq.com`/`c.y.qq.com`; chords: `www.ultimate-guitar.com`, `tabs.ultimate-guitar.com` (`www.91pu.com.tw` is allowed but unusable: scrambled sheets).
`mojim.com` is allowed but unreachable from cloud egress; `genius.com` is refused by the environment service.

## 1. Track list from Spotify
The embed page has all tracks in `__NEXT_DATA__` (no API key needed):
```bash
curl -s -A "Mozilla/5.0 ... Chrome/120" "https://open.spotify.com/embed/playlist/<ID>" -o embed.html
# props.pageProps.state.data.entity -> name, trackList[{title, subtitle(artists), duration(ms), uri}]
```
Save as `scripts/playlist_<slug>.json` = `{"name", "tracks": [{"title","artist","duration"(s),"spotify_uri"}]}`.

## 2. Deduplicate (keep only new songs in the playlist file)
Drop a track if its `spotify_uri` is already in `public/songs.json`, or if its normalized title
(cut at ` - ` / first bracket) + main artist matches an existing song. Then eyeball the rest for the
**same song under another title** (e.g. 我的歌声里 = "You Exist In My Song", Wanting) and drop those too.
Tell the user how many were new vs duplicates.

## 3. Match to LRCLIB
`python3 scripts/resolve_lrclib.py scripts/playlist_tpop.json scripts/playlist_hku24.json scripts/playlist_<slug>.json`
(list ALL playlist files; existing matches are kept). For "not found": search by hand with the
traditional/simplified variant of the title (`/api/search?q=為一人`), set `lrclib_id` etc. in songs.json.
Verify every new match has >12 non-empty lines and mostly Chinese text; flag romanized/English-only ones to the user.

## 4. Duets → singer colouring (mandatory)
A duet = more than one artist, or "with/feat." in the title, or a known duet. Groups (S.H.E, F4, Mayday…) are not duets.
For each duet, in order of preference:
1. **Inline markers in an LRCLIB version.** Search all LRCLIB candidates of the song (same duration ±25 s) for
   line markers `男：/女：/合：` or names (`Jay：`, `aMEI：`, `J：/G：`). If the current `lrclib_id` has none but another
   good version does (synced, full lyrics), switch `lrclib_id` to it. Then add to `public/parts.json`:
   `"<lrclib_id>": {"singers": {"A": "周杰倫", "B": "張惠妹 aMEI"}, "markers": {"Jay": "A", "aMEI": "B", "合": "+"}, "source": "..."}`
   The app parses markers at runtime (also mid-line `男：… 女：…` and backing echoes `(G：…)`) and hides them.
2. **Annotated lyrics from the web** (mojim.com is the standard source for 男/女/合 labels; also KKBOX, Genius).
   Save the annotated text to the scratchpad (never the repo), then
   `python3 scripts/singer_parts.py <lrclib_id> --src-file <file> --map 男=A 女=B 合=+ --singers A=… B=… --source-note <url> --dry-run`,
   review the table (no `?` left; fix by hand with `--codes`), run again without `--dry-run`. This writes
   `"lines": "AAB+-..."` (one code per non-empty lyric line of that LRCLIB entry).
   Reachable sources that worked (2026-12): NetEase (`music.163.com/api/search/get?s=<q>&type=1`, then
   `/api/song/lyric?id=<id>&lv=1`) and QQ Music (search via `c.y.qq.com`, lyric API with Referer `https://y.qq.com/`;
   `u.y.qq.com` is blocked). KKBOX pages sit behind an AWS WAF JS check (curl fails). Use the ORIGINAL recording's
   lyrics, never a live cover by other singers. Lines where both singers alternate within the line are coded `+`.
3. If no source is reachable, do NOT guess: list the song in `docs/TODO.md` under "Duets missing singer parts".
Codes: `A`,`B`,`C` singers, `+` together, `-` nobody/credits.
Check in the browser: legend appears, no marker text (`男：`) left in the lyrics, colours look right.

## 5. Chords (every new song)
1. Ultimate Guitar search: `https://www.ultimate-guitar.com/search.php?search_type=title&value=<title>` → JSON in the
   `js-store` `data-content` attribute (`store.page.data.results`). Use type `Chords` only (Pro/Official are paywalled),
   matching artist, most votes. **Fetch UG slowly, from ONE agent at a time** (≥2 s between requests; `ug_page`
   caches pages): parallel agents triggered a Cloudflare 429 challenge that lasted >1 h.
2. `python3 scripts/chords.py <lrclib_id> --ug <tab_url> --dry-run --show` — review coverage (≥0.6), match, and that
   chords sit on sensible characters; then run without `--dry-run`. Sheets in Chinese or romanized pinyin both work
   (both sides are aligned as toneless pinyin syllables). The parser already handles, so no per-song wrapper is
   needed: untagged chord lines ("Em7  Cadd9  G"), joined pinyin ("duīqì"), tab staves in any tuning (Eb|, e|),
   a Chinese + pinyin row per line (either order), sheets that write the song twice (trad + simp, or Chinese +
   pinyin: only the chorded/first copy is aligned), "N.C." tokens, several chords on one syllable (spread forward /
   joined "E7 E7/G#"), and strum sheets repeating a chord every beat (repeats within a line dropped).
   `--key X` / `--capo N` override; otherwise UG metadata, then "Key: X" / "Capo: N" text in the sheet.
   After changing `chords.py`, run `python3 scripts/test_chords.py`.
3. Verify: cross-check against a second independent UG tab (compare chord sequences after transposition; ≥0.7
   agreement = verified) and check the capo against the other tabs. Note single-source songs as unverified.
4. Fallback: other UG tabs — also search by simplified / pinyin / English title, the "Misc Soundtrack" / "Misc
   Television" listings, and the artist page filtered to Chords. A hand-cleaned sheet (scratchpad, never the repo) goes
   through `scripts/chords.py <id> --file <txt> --source-note <url>`. Nothing usable → no file (never invent chords).
   (www.91pu.com.tw is NOT usable: it serves scrambled decoy sheets unless logged in.)
5. Output has `built_from`: "ug" (--ug) or "file" (--file, cleaned sheet). **Never regenerate a `built_from: "file"`
   song from --ug** (or overwrite any existing file) without comparing coverage/match with the old file first.
   The app shows chords only when `public/chords/<id>.json` exists (stores chord names + char positions, no lyrics).
   If you change an `lrclib_id`, re-run chords for it (positions are tied to that LRCLIB version's lines).

## 6. Song-part labels (every new song)
Write `public/sections.json["<lrclib_id>"] = [{"before": i, "label": "Verse 1"}, ...]` (i = non-empty lyric line
index). Start from the chord file's `sections` if any, but verify against the lyric structure (CLAUDE.md "Data
quality"): chorus = repeating block, fix mid-verse "Verse 2", numbered choruses, Intro/Interlude on lyric lines,
missing labels on repeated choruses. Never put lyric text in the file. Re-read + merge by key before writing.

## 7. Verify, then ship
Cross-check (or have a subagent cross-check) the new chords and labels as in CLAUDE.md "Data quality"; record
unverified/no-chord songs in `docs/TODO.md`. Update README song count, `npm run build`, commit, push to `main` (Vercel
auto-deploys), then confirm `https://lyrics.harrisonku.com/songs.json` has the new count.
Then open `https://lyrics.harrisonku.com/api/translate?id=<lrclib_id>` once per new song: it creates and caches the English translation (expect 200).
