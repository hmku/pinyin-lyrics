# Pinyin Lyrics — project instructions

Static Vite site (vanilla JS) showing Chinese pop lyrics with pinyin. Hosted on Vercel
(project `pinyin-lyrics`, team `hku-projects`); every push to `main` deploys https://lyrics.harrisonku.com
(custom domain, DNS on Vercel) and https://pinyin-lyrics.vercel.app.

## Hard rules
- **Never commit lyric text** (copyright). The repo stores only metadata: `public/songs.json` (song list +
  LRCLIB ids), `public/parts.json` (duet singer codes), `public/sections.json` (song-part labels) and
  `public/chords/<lrclib_id>.json` (chord names + character positions). The browser fetches lyrics from LRCLIB at runtime.
- **English translations are never stored in the repo either.** `api/translate.js` (Vercel function, `ANTHROPIC_API_KEY` in Vercel, Production only) translates a song with Claude Haiku 5.5: `GET /api/translate?id=<lrclib_id>`, ids in `public/songs.json` only, lyrics fetched server-side. Results are kept in Vercel's Runtime Cache + CDN and in localStorage `tr2:<id>`; bump `VERSION` in the function AND `CLAUDE_PREFIX` in `src/lyrics.js` when the prompt or model changes. English is matched by non-empty line index, so server and client must share `src/lines.js`.
- **Fallback = Google** (`translate_a/single?client=gtx`, from the browser, cached as `tr1:<id>`): used for songs not on the list or when the function fails. It blocks datacenter IPs, so test it from cloud with a mocked route (Playwright `page.route`), not live.
  Annotated lyrics used as a source for duet parts live in the scratchpad, never in the repo.
- Pinyin is computed client-side (`src/lyrics.js`): text → simplified via OpenCC `tw→cn` preset → pinyin-pro.
  Fix systematic misreadings there (`PY_CHAR_FIX`, `customPinyin`), not per song.

## Adding songs / playlists
Use the `add-songs` skill (`.claude/skills/add-songs/SKILL.md`). It covers: reading a Spotify playlist,
deduplicating (by Spotify URI **and** by normalized title + main artist; also the same song under another title),
matching to LRCLIB, verifying matches, **duet singer colouring** (mandatory for every duet/feature track) and
**guitar chords** (every song, when a chord sheet exists). Chord and part data are tied to the song's `lrclib_id`
(line/character positions): if you switch a song to another LRCLIB version, redo its parts and chords.

## Data quality (user requirement: web sources are often wrong — cross-check)
- **Song-part labels**: `public/sections.json` (`{"<lrclib_id>": [{"before": i, "label": "Chorus"}]}`, i = non-empty
  line index) is authoritative and overrides the `sections` inside chord files. Labels copied from chord sheets are
  unreliable (Intro/Interlude on lyric lines, "Verse 2" in the middle of verse 1, "Chorus 1/3", duplicate labels inside
  one chorus, last chorus called Outro). Derive/verify labels from OUR lyrics' structure: chorus = the block that
  repeats (title hook), pre-chorus = short block repeating right before each chorus, verses = parallel non-repeating
  blocks, bridge = once-only block late in the song; English labels Verse 1/2/3, Pre-Chorus, Chorus, Bridge, Outro, Rap.
  Every song gets an entry, with or without chords. Prefer fewer, safer labels when ambiguous.
- **Chords**: verify against a second independent tab (after transposition; ≥0.7 agreement = verified) and check capo;
  single-source songs are "unverified". Some files were built from cleaned sheets (`"built_from": "file"`): never
  regenerate those from `--ug` without comparing coverage.
- **Duet parts**: use the original recording's labelled lyrics (NetEase / QQ Music), never a cover.
- Fetch Ultimate Guitar slowly from ONE agent (parallel agents triggered a Cloudflare 429 challenge for >1 h).
- Push as you go; delegate verification to subagents with disjoint song batches, each committing only its own paths
  (sections.json: re-read + merge by key right before writing).

## Layout
- `src/lyrics.js` — LRCLIB fetch/cache, `toLines`, pinyin annotation, duet `assignSingers`.
- `src/main.js` — UI (sidebar search, toggles, routing `#/song/<lrclib_id>`, singer legend).
- `scripts/resolve_lrclib.py` — playlist JSON → `public/songs.json`. `scripts/singer_parts.py` — annotated lyrics →
  `public/parts.json` line codes. `scripts/chords.py` — Ultimate Guitar tab / chord sheet → `public/chords/<id>.json`. `scripts/playlist_*.json` — source playlists (metadata only).
- `docs/TODO.md` — open data work (duets missing singer parts, chords to verify, songs without chords).

## PWA / service worker
- Updates: `skipWaiting` alone leaves the open page on the OLD code until the next launch (users saw old features after a deploy). `autoUpdate()` in `src/pwa.js` reloads once a new worker takes over (just after opening, else when backgrounded) and checks for a deploy on resume.
- Dark mode top bar: keep the two media-scoped `theme-color` metas (light #b3402a, dark #16150f) and `apple-mobile-web-app-status-bar-style: black-translucent`; the page paints the status-bar strip (`body::before`, `--bar`), and every top element pads with `env(safe-area-inset-top)`. A single theme-color / `default` style gave a light bar in dark mode.
- `vite-plugin-pwa` (config in `vite.config.js`) generates `manifest.webmanifest`, `sw.js` (Workbox) and `registerSW.js`
  at build time; icons are `public/icons/*.png` (rendered with Playwright; red rounded square + white 歌). Sidebar
  controls ("Download for offline", "Install app", iOS hint) live in `src/pwa.js`.
- **Cached**: precache = app shell (index.html, JS, CSS, icons, manifest) + `songs.json` + `parts.json` (revisioned
  + `sections.json` (revisioned by content hash, so every deploy that changes them ships a new SW). Runtime: `/chords/*.json` StaleWhileRevalidate
  (only 200 + JSON responses are stored), LRCLIB `/api/get/*` CacheFirst (1 year), LRCLIB `/api/search` NetworkFirst.
  Lyrics are also in localStorage (`lrc:<id>`, `fetchLyrics`); "Download for offline" fills it for all songs (with
  429 backoff) and puts chord files into the `chords` cache.
- **404 rule**: a missing `/chords/<id>.json` must stay a 404 (the app treats non-JSON / non-OK as "no chords").
  `navigateFallback` (index.html) applies only to navigations and denylists `/chords/`, `/songs.json`, `/parts.json`, `/sections.json`,
  `/api/` and any path with a file extension. Don't add an SPA rewrite in Vercel. (`vite preview` itself answers
  missing files with index.html 200; test the 404 with a plain static server, e.g. `python3 -m http.server` in dist/.)
- Updates: `registerType: 'autoUpdate'` + skipWaiting/clientsClaim; nothing to bump manually — a deploy changes the
  precache manifest and clients pick it up on the next load.

## Navigation
`← Back` / `Forward →` (bottom bar, keys `[` `]` / Alt+←/→) walk the songs the user actually viewed, via real browser
history: `showSong` pushes a history entry (state `{pos}`) when a *different* song is opened, replaces it otherwise;
`popstate` shows the song from the URL. `histMax` (sessionStorage) disables Forward at the newest entry. There is no
next/prev-in-list navigation any more.

## Mobile layout rules
Must hold on phones (360–430px, iOS Safari, Android Chrome, installed PWA) and at 2× zoom (≈190px layout width):
- **The page never scrolls**: html/body are `overflow: hidden`, body `position: fixed`, `#app` is `100dvh`. Only
  `#content` (lyrics), the sidebar song list / online results and the toolbar's control row scroll, all with
  `overscroll-behavior: contain` (no scroll chaining / rubber-banding of the outer page).
- **No horizontal overflow**: lyric lines wrap per character (`<ruby>`/`.cw` are inline); no fixed widths on mobile.
  The chord row is reserved per chorded character (`.cw` padding-top, or `rt` padding-top in 字+pīn mode, because
  ruby annotations overflow into padding), never per line, so wrapped rows keep their chord space. `fitChords()`
  shifts labels at the right edge left (re-run on render and on width change).
- Mobile toolbar = ☰ + one horizontally scrolling row of controls. Search input ≥16px (no iOS focus zoom).
  `viewport-fit=cover` + `env(safe-area-inset-*)` padding on toolbar, content, pager, sidebar. Pinch-zoom stays enabled.
- Phones default to font size 22 (desktop 26) unless the user pressed A−/A+ (`settings.sizeChosen`).
- Test: Playwright with devices `iPhone 13`, `Pixel 7`, a 360px and a 190px viewport, songs 17787 / 31709775 /
  15393902, modes 字+pīn, pīn, chords off, size 56: `document.scrollingElement.scrollWidth <= clientWidth`,
  `#content.scrollWidth <= clientWidth`, every `.chord` right edge ≤ viewport; touch-scroll (CDP
  `Input.synthesizeScrollGesture`) leaves `window.scrollY === 0` while `#content.scrollTop` grows. Look at screenshots.
  LRCLIB rate-limits many fresh contexts: route `lrclib.net/api/get/*` through an in-test cache.
- Swipe right (starting in the left 40% of the screen) opens the song list, swipe left closes it (`src/swipe.js`). Touches in the left 20 px are `preventDefault`ed so iOS doesn't treat them as "back"; vertical drags there are scrolled by hand. Sideways-scrolling rows (`.toggles`, `.chips`) are excluded: add any new one to that list.

## Before pushing
`npm run build` must pass; for UI changes, check it in headless Chromium (Playwright is preinstalled in cloud
sessions) — open a duet (`#/song/31709775`) and a normal song (`#/song/17787`), and check there are no page errors.
