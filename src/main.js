import './style.css';
import { initPwa } from './pwa.js';
import { fetchLyrics, searchOnline, toLines, annotate, pinyinKeys, toSimp, toTrad, assignSingers, hasGenericMarkers, GENERIC_PART, fetchChords } from './lyrics.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------- settings ----------
const DEFAULTS = { chords: true, singers: true, mode: 'both', tone: 'symbol', script: 'orig', toneColors: false, hoverReveal: false, size: 26, artist: '' };
const settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('settings') || '{}') };
const save = () => localStorage.setItem('settings', JSON.stringify(settings));

// ---------- songs ----------
let songs = [];          // curated (songs.json) + user-saved
let visible = [];        // filtered list in sidebar order
let current = null;      // song object
let parts = {};          // lrclib_id -> duet singer data (public/parts.json)
let sectionsData = {};   // lrclib_id -> [{before, label}] verified song parts (public/sections.json); overrides chord-sheet labels
const saved = () => JSON.parse(localStorage.getItem('savedSongs') || '[]');

const displayTitle = (s) => s.title.replace(/\s+-\s+.*$/, '');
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
  app.classList.toggle('singer-colors', settings.singers);
  $('#hoverReveal').checked = settings.hoverReveal;
}

let lastRec = null;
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
  for (const r of out) {
    if (r.ne !== null && !done.has(r.ne)) { html += interHtml(r.ne) + secHtml(r.ne); done.add(r.ne); }
    html += renderLine(r.l, r.a?.segs, r.chords);
  }
  for (const k of inter.keys()) if (!done.has(k) && k >= ne) html += interHtml(k);
  $('#lyrics').innerHTML = html;
  $('#app').classList.toggle('has-chords', !!cd);
  renderLegend(assigned ? part : null);
  renderChordInfo();
}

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

async function showSong(s, { push = true } = {}) {
  current = s;
  if (push) history.replaceState(null, '', `#/song/${s.lrclib_id}`);
  document.title = `${displayTitle(s)} · Pinyin Lyrics`;
  const isSaved = s.mine || songs.some((x) => x.lrclib_id === s.lrclib_id && !x.mine && !x.online);
  $('#songHeader').innerHTML = `
    <h1>${renderLine(convertScript(displayTitle(s))).replace('class="line"', 'class="line title"')}</h1>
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

function step(d) {
  const list = visible.length ? visible : songs;
  const i = current ? list.findIndex((s) => s.lrclib_id === current.lrclib_id) : -1;
  const next = list[(i + d + list.length) % list.length];
  if (next) showSong(next);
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
  $('#smaller').onclick = () => { settings.size = Math.max(14, settings.size - 2); rerender(); };
  $('#bigger').onclick = () => { settings.size = Math.min(56, settings.size + 2); rerender(); };
  $('#prev').onclick = () => step(-1);
  $('#next').onclick = () => step(1);
  $('#openSidebar').onclick = () => document.body.classList.add('sidebar-open');
  $('#closeSidebar').onclick = () => document.body.classList.remove('sidebar-open');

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
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === '/') { e.preventDefault(); $('#search').focus(); $('#search').select(); }
    else if (k === 'j' || k === 'ArrowRight') step(1);
    else if (k === 'k' || k === 'ArrowLeft') step(-1);
    else if (k === 'p') cycle('mode');
    else if (k === 't') cycle('tone');
    else if (k === 's') cycle('script');
    else if (k === 'c') { settings.toneColors = !settings.toneColors; rerender(); }
    else if (k === 'g') { settings.chords = !settings.chords; rerender(); }
    else if (k === 'v') { settings.singers = !settings.singers; rerender(); }
    else if (k === 'h') { settings.hoverReveal = !settings.hoverReveal; rerender(); }
    else if (k === '+' || k === '=') $('#bigger').click();
    else if (k === '-') $('#smaller').click();
  });
  window.addEventListener('hashchange', routeFromHash);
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
  applyView();
  bind();
  await loadSongs();
  renderChips();
  renderList();
  initPwa(() => songs);
  if (!routeFromHash()) showSong(songs.find((s) => displayTitle(s) === '晴天') || songs[0]);
})();
