import './style.css';
import { initPwa } from './pwa.js';
import { initSwipe } from './swipe.js';
import { displayTitle, fetchLyrics, searchOnline, toLines, annotate, pinyinKeys, toSimp, toTrad, assignSingers, hasGenericMarkers, GENERIC_PART, fetchChords, fetchTranslation } from './lyrics.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------- settings ----------
// Phones get a smaller default font size. A stored size counts as the user's choice if they pressed A-/A+
// (sizeChosen) or it differs from the old universal default 26 (saved before sizeChosen existed).
const SMALL_SCREEN = window.matchMedia('(max-width: 760px)').matches;
const DEFAULTS = { english: true, chords: true, singers: true, mode: 'both', tone: 'symbol', script: 'orig', toneColors: false, hoverReveal: false, size: SMALL_SCREEN ? 22 : 26, artist: '' };
const stored = JSON.parse(localStorage.getItem('settings') || '{}');
if (!stored.sizeChosen && stored.size === 26) delete stored.size;
const settings = { ...DEFAULTS, ...stored };
const save = () => localStorage.setItem('settings', JSON.stringify(settings));

// ---------- songs ----------
let songs = [];          // curated (songs.json) + user-saved
let visible = [];        // filtered list in sidebar order
let current = null;      // song object
let parts = {};          // lrclib_id -> duet singer data (public/parts.json)
let sectionsData = {};   // lrclib_id -> [{before, label}] verified song parts (public/sections.json); overrides chord-sheet labels
const saved = () => JSON.parse(localStorage.getItem('savedSongs') || '[]');

const mainArtist = (s) => s.artist.split(',')[0].trim();

function indexSong(s) {
  const text = `${s.title} ${s.artist} ${s.lrclib_title || ''} ${s.lrclib_artist || ''}`;
  const t = pinyinKeys(displayTitle(s));
  s._hay = [text.toLowerCase(), toSimp(text).toLowerCase(), t.full, t.initials].join(' | ');
  return s;
}

async function loadSongs() {
  const opt = (u) => fetch(u).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const [d, p, sec] = await Promise.all([fetch('/songs.json').then((r) => r.json()), opt('/parts.json'), opt('/sections.json')]);
  parts = p;
  sectionsData = sec;
  const ids = new Set(d.songs.map((s) => s.lrclib_id));
  const mine = saved().filter((s) => !ids.has(s.lrclib_id)).map((s) => ({ ...s, mine: true }));
  songs = [...d.songs.filter((s) => s.lrclib_id), ...mine].map(indexSong);
  $('#count').textContent = `${songs.length} songs`;
}

// ---------- sidebar ----------
function renderChips() {
  const counts = {};
  songs.forEach((s) => { const a = mainArtist(s); counts[a] = (counts[a] || 0) + 1; });
  const artists = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const chip = (name, label) => `<button class="chip ${settings.artist === name ? 'on' : ''}" data-artist="${esc(name)}">${esc(label)}</button>`;
  $('#artistChips').innerHTML = chip('', 'All') + (songs.some((s) => s.mine) ? chip('__mine', '★ Saved') : '')
    + artists.map(([a, n]) => chip(a, `${a} ${n}`)).join('');
}

function matches(s, q) {
  if (settings.artist === '__mine' && !s.mine) return false;
  if (settings.artist && settings.artist !== '__mine' && mainArtist(s) !== settings.artist) return false;
  if (!q) return true;
  const ql = q.toLowerCase();
  const qs = toSimp(ql);
  const qp = ql.replace(/[^a-z0-9]/g, '');
  return s._hay.includes(ql) || s._hay.includes(qs) || (qp.length > 0 && s._hay.includes(qp));
}

function renderList() {
  const q = $('#search').value.trim();
  visible = songs.filter((s) => matches(s, q));
  $('#songList').innerHTML = visible.map((s) => `
    <li class="${current && s.lrclib_id === current.lrclib_id ? 'active' : ''}" data-id="${s.lrclib_id}">
      <div class="t">${esc(displayTitle(s))}${s.mine ? ' <span class="star">★</span>' : ''}</div>
      <div class="a">${esc(s.artist)}</div>
    </li>`).join('') || '<li class="empty">No songs in your list match.</li>';
  $('#online').innerHTML = q ? `<button id="searchOnline" class="online-btn">Search LRCLIB for “${esc(q)}” →</button>` : '';
}

async function renderOnline(q) {
  const box = $('#online');
  box.innerHTML = '<div class="muted">Searching…</div>';
  try {
    const res = (await searchOnline(q)).slice(0, 25);
    box.innerHTML = `<div class="online-h">Online results <button id="closeOnline" class="link">clear</button></div>`
      + (res.map((r) => `<div class="online-item" data-id="${r.id}">
          <div class="t">${esc(r.trackName)}</div>
          <div class="a">${esc(r.artistName)} · ${esc(r.albumName || '')}${r.syncedLyrics ? '' : ' · plain'}</div></div>`).join('')
        || '<div class="muted">Nothing found. Online search needs Chinese characters (e.g. 稻香) or an English title, not pinyin.</div>');
    box._results = res;
  } catch (e) {
    box.innerHTML = `<div class="muted">Search failed: ${esc(e.message)}</div>`;
  }
}

// ---------- lyrics ----------
function convertScript(text) {
  if (settings.script === 'simp') return toSimp(text);
  if (settings.script === 'trad') return toTrad(text);
  return text;
}

/** Text to translate for a lyric row: the sung text without duet markers. */
const trKey = (r) => (r.a?.segs ? r.a.segs.map((g) => g.text).join(' ') : r.l);
let trPending = null;
async function loadTranslation(s, rows) {
  if (trPending === s.lrclib_id) return;
  trPending = s.lrclib_id;
  try {
    const map = await fetchTranslation(s.lrclib_id, displayTitle(s),
      rows.filter((r) => r.l).map((r) => ({ key: trKey(r), ne: r.ne })), !s.mine && !s.online);
    if (current !== s) return;
    lastTr = { id: s.lrclib_id, map };
    renderLyrics();
    showTitleEn();
  } catch (e) {
    console.warn('translation failed', e);
    if (current === s && !$('#trNote')) $('#lyrics').insertAdjacentHTML('afterbegin', '<div id="trNote" class="muted tr-note">English translation unavailable right now (translator not reachable). Toggle English off/on to retry.</div>');
  } finally { if (trPending === s.lrclib_id) trPending = null; }
}
function showTitleEn() {
  const el = $('#titleEn'); if (!el || !current) return;
  const en = settings.english && lastTr?.id === current.lrclib_id ? lastTr.map[displayTitle(current)] : '';
  el.textContent = en || ''; el.hidden = !en;
}

function renderLine(line, segs, chords) {
  if (!line) return '<div class="gap"></div>';
  const cls = chords && chords.size ? 'line chorded' : 'line';
  if (segs) {
    return `<div class="${cls}">${segs.map((g) => `<span class="who who-${g.who === '+' ? 'both' : g.who}">${renderSeg(g.text, g.start ?? 0, chords)}</span>`).join(' ')}</div>`;
  }
  return `<div class="${cls}">${renderSeg(line, 0, chords)}</div>`;
}

/** chords: Map(UTF-16 index in the raw lyric line -> chord name); start = offset of `line` in that raw line. */
function renderSeg(line, start = 0, chords = null) {
  const cells = annotate(line, settings.tone);
  const shown = Array.from(convertScript(line));
  const same = shown.length === cells.length;
  let html = '';
  let plain = '';
  let pos = start;
  const flush = () => { if (plain) { html += `<span class="nz">${esc(plain)}</span>`; plain = ''; } };
  cells.forEach((c, i) => {
    const ch = same ? shown[i] : c.ch;
    const chord = chords?.get(pos);
    pos += c.ch.length;
    let piece;
    if (!c.han) {
      if (!chord) { plain += ch; return; }
      piece = `<span class="nz">${esc(ch)}</span>`;
    } else {
      piece = `<ruby class="t${c.tone}"><span class="hz">${esc(ch)}</span><rt>${esc(c.py)}</rt></ruby>`;
    }
    flush();
    html += chord ? `<span class="cw"><span class="chord">${esc(chord)}</span>${piece}</span>` : piece;
  });
  flush();
  return html;
}

function applyView() {
  const app = $('#app');
  app.dataset.mode = settings.mode;
  app.classList.toggle('tone-colors', settings.toneColors);
  app.classList.toggle('hover-reveal', settings.hoverReveal);
  document.documentElement.style.setProperty('--size', settings.size + 'px');
  document.querySelectorAll('.seg').forEach((seg) => {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', settings[seg.dataset.setting] === b.dataset.value));
  });
  $('#toneColors').checked = settings.toneColors;
  $('#singers').checked = settings.singers;
  $('#chordsBox').checked = settings.chords;
  $('#englishBox').checked = settings.english;
  app.classList.toggle('singer-colors', settings.singers);
  $('#hoverReveal').checked = settings.hoverReveal;
}

let lastRec = null;
let lastTr = null; // { id, map: Chinese line -> English }
let lastChords = null; // chord data for current song (or null)
function renderLyrics() {
  if (!lastRec || !current || lastRec.id !== current.lrclib_id) return;
  const lines = toLines(lastRec);
  const part = parts[current?.lrclib_id] || (hasGenericMarkers(lines) ? GENERIC_PART : null);
  const assigned = part ? assignSingers(lines, part) : null;
  const cd = settings.chords && lastChords && lastChords._id === current.lrclib_id ? lastChords : null;
  // chord data is indexed by non-empty line number
  let ne = -1;
  const rows = lines.map((l, i) => {
    if (l) ne++;
    const cl = l && cd?.lines?.[ne];
    return { l, a: assigned?.[i], ne: l ? ne : null, chords: cl ? new Map(cl) : null };
  }).filter((r) => !r.a?.markerOnly);
  const out = rows.filter((r, i) => r.l || (i > 0 && rows[i - 1].l));
  const inter = new Map();
  (cd?.interludes || []).forEach((it) => { const k = it.before; inter.set(k, [...(inter.get(k) || []), it]); });
  const interHtml = (k) => (inter.get(k) || []).map((it) => `<div class="interlude"><span class="lbl">${esc(it.label || '')}</span>${it.chords.split(/\s+/).map((c) => `<span class="chord-i">${esc(c)}</span>`).join('')}</div>`).join('');
  // song-part labels (Verse/Chorus…) come with the chord data, shown even when chords are toggled off
  const secData = sectionsData[current.lrclib_id]
    || (lastChords && lastChords._id === current.lrclib_id ? lastChords.sections || [] : []);
  const secs = new Map(secData.map((x) => [x.before, x.label]));
  const secHtml = (k) => (secs.has(k) ? `<div class="section-label">${esc(secs.get(k))}</div>` : '');
  let html = '';
  const done = new Set();
  const tr = settings.english && lastTr?.id === current.lrclib_id ? lastTr.map : null;
  for (const r of out) {
    if (r.ne !== null && !done.has(r.ne)) { html += interHtml(r.ne) + secHtml(r.ne); done.add(r.ne); }
    html += renderLine(r.l, r.a?.segs, r.chords);
    const en = tr && r.l && tr[trKey(r)];
    if (en) html += `<div class="tr">${esc(en)}</div>`;
  }
  for (const k of inter.keys()) if (!done.has(k) && k >= ne) html += interHtml(k);
  $('#lyrics').innerHTML = html;
  $('#app').classList.toggle('has-chords', !!cd);
  if (settings.english && !tr) loadTranslation(current, out);
  fitChords();
  renderLegend(assigned ? part : null);
  renderChordInfo();
}

/** Chord labels hang to the right of their character; at the end of a (wrapped) row, shift them left so they
 *  stay inside the lyrics column instead of overflowing the screen edge. */
function fitChords() {
  const box = $('#lyrics');
  const labels = box.querySelectorAll('.chord');
  if (!labels.length) return;
  labels.forEach((c) => { c.style.left = ''; });
  const right = box.getBoundingClientRect().right;
  labels.forEach((c) => {
    const over = c.getBoundingClientRect().right - right;
    if (over > 0) c.style.left = `${-Math.ceil(over)}px`;
  });
}
let fitWidth = 0;
new ResizeObserver(([e]) => {
  const w = Math.round(e.contentRect.width);
  if (w !== fitWidth) { fitWidth = w; requestAnimationFrame(fitChords); }
}).observe(document.querySelector('#lyrics'));
document.fonts?.ready.then(fitChords);

function renderChordInfo() {
  const box = $('#chordInfo');
  const cd = lastChords && current && lastChords._id === current.lrclib_id ? lastChords : null;
  $('#chordToggle').hidden = !cd;
  if (!box) return;
  if (!cd || !settings.chords) { box.innerHTML = ''; return; }
  const bits = [];
  if (cd.capo) bits.push(`Capo ${cd.capo}`);
  if (cd.key) bits.push(`Key ${esc(cd.key)}`);
  bits.push(`chords: <a href="${esc(cd.source)}" target="_blank" rel="noopener">source</a>`);
  box.innerHTML = bits.join(' · ');
}

function renderLegend(part) {
  const box = $('#legend');
  $('#singerToggle').hidden = !part;
  if (!part) { box.innerHTML = ''; return; }
  const items = Object.entries(part.singers).map(([k, n]) => `<span class="who who-${k}"><i></i>${esc(n)}</span>`);
  items.push('<span class="who who-both"><i></i>合 together</span>');
  box.innerHTML = items.join('');
}

// ---------- viewing history (browser history: phone back gesture / browser back also work) ----------
// Every viewed song is a history entry with state {pos}; histMax = newest position (per tab, survives reload).
let histPos = typeof history.state?.pos === 'number' ? history.state.pos : 0;
let histMax = Math.max(histPos, Number(sessionStorage.getItem('histMax') || 0));
if (typeof history.state?.pos !== 'number') histMax = 0;
function setHist(pos, max = histMax) {
  histPos = pos; histMax = max;
  sessionStorage.setItem('histMax', String(max));
  $('#back').disabled = histPos <= 0;
  $('#fwd').disabled = histPos >= histMax;
}

async function showSong(s, { push = true } = {}) {
  const prev = current;
  current = s;
  if (push) {
    const url = `#/song/${s.lrclib_id}`;
    if (prev && prev.lrclib_id !== s.lrclib_id) { history.pushState({ pos: histPos + 1 }, '', url); setHist(histPos + 1, histPos + 1); }
    else { history.replaceState({ pos: histPos }, '', url); setHist(histPos); }
  }
  document.title = `${displayTitle(s)} · Pinyin Lyrics`;
  const isSaved = s.mine || songs.some((x) => x.lrclib_id === s.lrclib_id && !x.mine && !x.online);
  $('#songHeader').innerHTML = `
    <h1>${renderLine(convertScript(displayTitle(s))).replace('class="line"', 'class="line title"')}</h1>
    <div id="titleEn" class="title-en" hidden></div>
    <div class="meta">${esc(s.artist)}${s.album ? ' · ' + esc(s.album) : ''}
      ${s.spotify_uri ? `· <a href="https://open.spotify.com/track/${s.spotify_uri.split(':').pop()}" target="_blank" rel="noopener">Spotify</a>` : ''}
      ${!isSaved ? '· <button id="saveSong" class="link">★ save to my list</button>' : ''}
      ${s.mine ? '· <button id="unsaveSong" class="link">remove from my list</button>' : ''}
    </div>
    <div id="legend" class="legend"></div>
    <div id="chordInfo" class="chord-info"></div>`;
  $('#lyrics').innerHTML = '<div class="muted">Loading lyrics…</div>';
  renderList();
  $('#content').scrollTop = 0;
  document.body.classList.remove('sidebar-open');
  try {
    const [rec, cd] = await Promise.all([fetchLyrics(s.lrclib_id), fetchChords(s.lrclib_id)]);
    if (current !== s) return;
    lastRec = rec;
    lastChords = cd ? { ...cd, _id: s.lrclib_id } : null;
    renderLyrics();
  } catch (e) {
    $('#lyrics').innerHTML = `<div class="muted">Couldn't load lyrics (${esc(e.message)}).</div>`;
  }
}


// ---------- events ----------
function cycle(key) {
  const seg = document.querySelector(`.seg[data-setting="${key}"]`);
  const vals = [...seg.querySelectorAll('button')].map((b) => b.dataset.value);
  settings[key] = vals[(vals.indexOf(settings[key]) + 1) % vals.length];
  rerender();
}
function rerender() { save(); applyView(); renderLyrics(); if (current) showHeaderOnly(); }
function showHeaderOnly() {
  const h = $('#songHeader h1');
  if (h) h.innerHTML = renderLine(convertScript(displayTitle(current))).replace('class="line"', 'class="line title"');
  showTitleEn();
  // legend is re-rendered by renderLyrics
}

function bind() {
  document.querySelectorAll('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    settings[seg.dataset.setting] = b.dataset.value; rerender();
  }));
  $('#toneColors').addEventListener('change', (e) => { settings.toneColors = e.target.checked; rerender(); });
  $('#hoverReveal').addEventListener('change', (e) => { settings.hoverReveal = e.target.checked; rerender(); });
  $('#singers').addEventListener('change', (e) => { settings.singers = e.target.checked; rerender(); });
  $('#chordsBox').addEventListener('change', (e) => { settings.chords = e.target.checked; rerender(); });
  $('#englishBox').addEventListener('change', (e) => { settings.english = e.target.checked; rerender(); });
  $('#smaller').onclick = () => { settings.size = Math.max(14, settings.size - 2); settings.sizeChosen = true; rerender(); };
  $('#bigger').onclick = () => { settings.size = Math.min(56, settings.size + 2); settings.sizeChosen = true; rerender(); };
  $('#back').onclick = () => { if (histPos > 0) history.back(); };
  $('#fwd').onclick = () => { if (histPos < histMax) history.forward(); };
  $('#openSidebar').onclick = () => document.body.classList.add('sidebar-open');
  $('#closeSidebar').onclick = () => document.body.classList.remove('sidebar-open');
  initSwipe();

  $('#search').addEventListener('input', renderList);
  $('#search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      if (visible[0]) showSong(visible[0]); else renderOnline($('#search').value.trim());
    } else if (e.key === 'Escape') { $('#search').value = ''; renderList(); $('#search').blur(); }
  });
  $('#artistChips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    settings.artist = b.dataset.artist; save(); renderChips(); renderList();
  });
  $('#songList').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]'); if (!li) return;
    showSong(songs.find((s) => String(s.lrclib_id) === li.dataset.id));
  });
  $('#online').addEventListener('click', (e) => {
    if (e.target.id === 'searchOnline') return renderOnline($('#search').value.trim());
    if (e.target.id === 'closeOnline') return renderList();
    const it = e.target.closest('.online-item'); if (!it) return;
    const r = $('#online')._results.find((x) => String(x.id) === it.dataset.id);
    showSong(indexSong({ title: r.trackName, artist: r.artistName, album: r.albumName, lrclib_id: r.id, duration: r.duration, online: true }));
  });
  $('#songHeader').addEventListener('click', (e) => {
    if (e.target.id === 'saveSong') {
      const { title, artist, album, lrclib_id, duration } = current;
      const entry = { title, artist, album, lrclib_id, duration };
      localStorage.setItem('savedSongs', JSON.stringify([...saved().filter((s) => s.lrclib_id !== lrclib_id), entry]));
      const s = indexSong({ ...entry, mine: true });
      songs.push(s); renderChips(); showSong(s);
    } else if (e.target.id === 'unsaveSong') {
      localStorage.setItem('savedSongs', JSON.stringify(saved().filter((s) => s.lrclib_id !== current.lrclib_id)));
      songs = songs.filter((s) => !(s.mine && s.lrclib_id === current.lrclib_id));
      renderChips(); current.mine = false; current.online = true; showSong(current);
    }
  });
  // quiz mode: tap a character to reveal its pinyin
  $('#lyrics').addEventListener('click', (e) => {
    const r = e.target.closest('ruby'); if (r && settings.hoverReveal) r.classList.toggle('revealed');
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input')) return;
    const k = e.key;
    if (e.altKey && !e.metaKey && !e.ctrlKey && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      e.preventDefault(); $(k === 'ArrowLeft' ? '#back' : '#fwd').click(); return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (k === '/') { e.preventDefault(); $('#search').focus(); $('#search').select(); }
    else if (k === '[') $('#back').click();
    else if (k === ']') $('#fwd').click();
    else if (k === 'p') cycle('mode');
    else if (k === 't') cycle('tone');
    else if (k === 's') cycle('script');
    else if (k === 'c') { settings.toneColors = !settings.toneColors; rerender(); }
    else if (k === 'e') { settings.english = !settings.english; rerender(); }
    else if (k === 'g') { settings.chords = !settings.chords; rerender(); }
    else if (k === 'v') { settings.singers = !settings.singers; rerender(); }
    else if (k === 'h') { settings.hoverReveal = !settings.hoverReveal; rerender(); }
    else if (k === '+' || k === '=') $('#bigger').click();
    else if (k === '-') $('#smaller').click();
  });
  // back/forward (buttons, keys, browser, phone gesture) and hand-edited URLs
  window.addEventListener('popstate', (e) => {
    if (typeof e.state?.pos === 'number') setHist(e.state.pos);
    else { history.replaceState({ pos: histPos + 1 }, '', location.hash); setHist(histPos + 1, histPos + 1); } // typed a new #/song/ URL
    routeFromHash();
  });
  window.addEventListener('hashchange', routeFromHash); // fallback; no-op when popstate already showed the song
  // The page itself never scrolls (fixed app shell). iOS can still nudge the layout viewport when the keyboard
  // opens for the search field; put it back once the keyboard is gone.
  const unscroll = () => { if (window.scrollY || window.scrollX) window.scrollTo(0, 0); };
  $('#search').addEventListener('blur', () => setTimeout(unscroll, 50));
}

function routeFromHash() {
  const m = /#\/song\/(\d+)/.exec(location.hash);
  if (!m) return false;
  const id = Number(m[1]);
  if (current && current.lrclib_id === id) return true;
  const s = songs.find((x) => x.lrclib_id === id)
    || indexSong({ title: `Song ${id}`, artist: '', lrclib_id: id, online: true });
  showSong(s, { push: false }).then(() => {
    if (s.online && lastRec && lastRec.id === id && s.title.startsWith('Song ')) {
      Object.assign(s, { title: lastRec.trackName, artist: lastRec.artistName, album: lastRec.albumName });
      showSong(s, { push: false });
    }
  });
  return true;
}

(async function init() {
  if (typeof history.state?.pos !== 'number') history.replaceState({ pos: 0 }, '', location.href);
  setHist(histPos);
  applyView();
  bind();
  await loadSongs();
  renderChips();
  renderList();
  initPwa(() => songs);
  if (!routeFromHash()) showSong(songs.find((s) => displayTitle(s) === '晴天') || songs[0]);
})();
