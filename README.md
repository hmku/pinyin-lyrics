# Pinyin Lyrics

Static web app for reading Chinese pop lyrics (mostly Jay Chou 周杰倫) with pinyin above every character.

- **Song list**: `public/songs.json`, 118 songs from the Spotify playlists "tpop" and "hku playlist #24" (deduplicated). Each song is matched to an
  [LRCLIB](https://lrclib.net) entry (`lrclib_id`).
- **Lyrics are not stored in this repo.** Your browser fetches them from LRCLIB's public API at runtime and caches
  them in localStorage.
- **Pinyin**: generated client-side with [pinyin-pro](https://github.com/zh-lx/pinyin-pro). The text is first
  converted to simplified with [opencc-js](https://github.com/nk2028/opencc-js) (Taiwan-phrase preset), because
  pinyin-pro handles polyphones better on simplified text (traditional 還是 → *huán shì* ✗, simplified 还是 →
  *hái shì* ✓). Small fixes live in `src/lyrics.js` (`PY_CHAR_FIX`, `customPinyin`).

## Features
- **Duets**: lines are coloured by singer (legend under the title, toggle `singers` / key `v`). Data in
  `public/parts.json` (singer codes only, no lyrics); see `.claude/skills/add-songs/SKILL.md` step 4.
- **Chords**: guitar chords above the lyrics (plus intro/interlude rows, capo) for songs with a chord sheet
  (mostly from Ultimate Guitar). Data in `public/chords/<lrclib_id>.json`: chord names and character positions only.
  Toggle `chords` / key `g`. Built with `scripts/chords.py`.
- Toggles: 字+pīn / 字 only / pīn only · tone marks / numbers / none · original / 简 / 繁 · tone colours ·
  quiz mode (pinyin hidden until you hover/tap a character) · font size. Settings persist.
- Search by characters (traditional or simplified), artist, full pinyin (`qingtian`) or initials (`qt`); filter by artist.
- "Search LRCLIB" finds any other song online (use characters or an English title); ★ save it to your list (stored in your browser).
- Keyboard: `/` search · `j`/`k` or ←/→ next/prev song · `p` view · `t` tones · `s` script · `c` colours · `v` singers · `g` chords · `h` quiz · `+`/`-` size.
- Deep links: `#/song/<lrclib_id>`.

## Develop
```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # -> dist/
```

## Add songs to the built-in list
Add tracks to a playlist JSON (`{"name", "tracks": [{"title", "artist", "duration", "spotify_uri"}]}`), then
`python3 scripts/resolve_lrclib.py scripts/playlist_tpop.json scripts/playlist_hku24.json scripts/<new>.json` (or `npm run resolve`). Existing matches are kept;
to fix a wrong match, edit its `lrclib_id` in `public/songs.json`.

Pinyin is automatic and can be wrong for some polyphonic characters (e.g. 地 as *de* vs *dì*).
