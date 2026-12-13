# Pinyin Lyrics — project instructions

Static Vite site (vanilla JS) showing Chinese pop lyrics with pinyin. Hosted on Vercel
(project `pinyin-lyrics`, team `hku-projects`); every push to `main` deploys https://pinyin-lyrics.vercel.app.

## Hard rules
- **Never commit lyric text** (copyright). The repo stores only metadata: `public/songs.json` (song list +
  LRCLIB ids), `public/parts.json` (duet singer codes) and `public/chords/<lrclib_id>.json` (chord names + character
  positions). The browser fetches lyrics from LRCLIB at runtime.
  Annotated lyrics used as a source for duet parts live in the scratchpad, never in the repo.
- Pinyin is computed client-side (`src/lyrics.js`): text → simplified via OpenCC `tw→cn` preset → pinyin-pro.
  Fix systematic misreadings there (`PY_CHAR_FIX`, `customPinyin`), not per song.

## Adding songs / playlists
Use the `add-songs` skill (`.claude/skills/add-songs/SKILL.md`). It covers: reading a Spotify playlist,
deduplicating (by Spotify URI **and** by normalized title + main artist; also the same song under another title),
matching to LRCLIB, verifying matches, **duet singer colouring** (mandatory for every duet/feature track) and
**guitar chords** (every song, when a chord sheet exists). Chord and part data are tied to the song's `lrclib_id`
(line/character positions): if you switch a song to another LRCLIB version, redo its parts and chords.

## Layout
- `src/lyrics.js` — LRCLIB fetch/cache, `toLines`, pinyin annotation, duet `assignSingers`.
- `src/main.js` — UI (sidebar search, toggles, routing `#/song/<lrclib_id>`, singer legend).
- `scripts/resolve_lrclib.py` — playlist JSON → `public/songs.json`. `scripts/singer_parts.py` — annotated lyrics →
  `public/parts.json` line codes. `scripts/chords.py` — Ultimate Guitar tab / chord sheet → `public/chords/<id>.json`. `scripts/playlist_*.json` — source playlists (metadata only).
- `docs/TODO.md` — open data work (e.g. duets still missing singer parts).

## Before pushing
`npm run build` must pass; for UI changes, check it in headless Chromium (Playwright is preinstalled in cloud
sessions) — open a duet (`#/song/31709775`) and a normal song (`#/song/17787`), and check there are no page errors.
