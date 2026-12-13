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

## PWA / service worker
- `vite-plugin-pwa` (config in `vite.config.js`) generates `manifest.webmanifest`, `sw.js` (Workbox) and `registerSW.js`
  at build time; icons are `public/icons/*.png` (rendered with Playwright; red rounded square + white 歌). Sidebar
  controls ("Download for offline", "Install app", iOS hint) live in `src/pwa.js`.
- **Cached**: precache = app shell (index.html, JS, CSS, icons, manifest) + `songs.json` + `parts.json` (revisioned
  by content hash, so every deploy that changes them ships a new SW). Runtime: `/chords/*.json` StaleWhileRevalidate
  (only 200 + JSON responses are stored), LRCLIB `/api/get/*` CacheFirst (1 year), LRCLIB `/api/search` NetworkFirst.
  Lyrics are also in localStorage (`lrc:<id>`, `fetchLyrics`); "Download for offline" fills it for all songs (with
  429 backoff) and puts chord files into the `chords` cache.
- **404 rule**: a missing `/chords/<id>.json` must stay a 404 (the app treats non-JSON / non-OK as "no chords").
  `navigateFallback` (index.html) applies only to navigations and denylists `/chords/`, `/songs.json`, `/parts.json`,
  `/api/` and any path with a file extension. Don't add an SPA rewrite in Vercel. (`vite preview` itself answers
  missing files with index.html 200; test the 404 with a plain static server, e.g. `python3 -m http.server` in dist/.)
- Updates: `registerType: 'autoUpdate'` + skipWaiting/clientsClaim; nothing to bump manually — a deploy changes the
  precache manifest and clients pick it up on the next load.

## Before pushing
`npm run build` must pass; for UI changes, check it in headless Chromium (Playwright is preinstalled in cloud
sessions) — open a duet (`#/song/31709775`) and a normal song (`#/song/17787`), and check there are no page errors.
