---
name: add-songs
description: Add songs or a whole Spotify playlist to the pinyin-lyrics site - fetch the track list, deduplicate against public/songs.json, match each track to LRCLIB, verify the matches, and add duet singer colouring (public/parts.json) for every duet/feature track. Use when the user shares a Spotify playlist/song link or asks to add songs, fix a wrong match, or colour who sings what.
---

# Add songs (and duet singer parts)

Network: needs `open.spotify.com` and `lrclib.net` allowed (they are on the Default cloud environment).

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
3. If no source is reachable, do NOT guess: list the song in `docs/TODO.md` under "Duets missing singer parts".
Codes: `A`,`B`,`C` singers, `+` together, `-` nobody/credits.
Check in the browser: legend appears, no marker text (`男：`) left in the lyrics, colours look right.

## 5. Ship
Update README song count, `npm run build`, commit, push to `main` (Vercel auto-deploys), then confirm
`https://pinyin-lyrics.vercel.app/songs.json` has the new count.
