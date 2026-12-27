// Lyrics fetching (LRCLIB, runtime, cached) and pinyin annotation.
import { pinyin, customPinyin } from 'pinyin-pro';
import * as OpenCC from 'opencc-js';
import { hasHan } from './lines.js';

export { toLines, displayTitle } from './lines.js';

const API = 'https://lrclib.net/api';
const CACHE_PREFIX = 'lrc:';
// 'tw' handles Taiwan-standard phrases (e.g. 飄著 -> 飘着 but 著名 stays); 't' is char-level fallback.
const twToCn = OpenCC.Converter({ from: 'tw', to: 'cn' });
const tToCn = OpenCC.Converter({ from: 't', to: 'cn' });
export const toSimp = (s) => {
  const a = twToCn(s);
  return (Array.from(a).length === Array.from(s).length ? a : tToCn(s)).replace(/[妳祢]/g, '你');
};

// Phrase readings pinyin-pro gets wrong in song lyrics.
customPinyin({
  睡不着: 'shuì bù zháo', 睡得着: 'shuì de zháo', 找不着: 'zhǎo bù zháo', 找得着: 'zhǎo de zháo',
  摸不着: 'mō bù zháo', 够不着: 'gòu bù zháo', 见不着: 'jiàn bù zháo',
});
export const toTrad = OpenCC.Converter({ from: 'cn', to: 'tw' });

export async function fetchLyrics(id) {
  const key = CACHE_PREFIX + id;
  const cached = localStorage.getItem(key);
  if (cached) return JSON.parse(cached);
  const r = await fetch(`${API}/get/${id}`);
  if (!r.ok) throw new Error(`LRCLIB ${r.status}`);
  const d = await r.json();
  const rec = {
    id: d.id, trackName: d.trackName, artistName: d.artistName, albumName: d.albumName,
    plainLyrics: d.plainLyrics, syncedLyrics: d.syncedLyrics, instrumental: d.instrumental,
  };
  try { localStorage.setItem(key, JSON.stringify(rec)); } catch { /* quota: ignore */ }
  return rec;
}

export async function searchOnline(q) {
  const r = await fetch(`${API}/search?q=${encodeURIComponent(q)}`);
  if (!r.ok) throw new Error(`LRCLIB ${r.status}`);
  return (await r.json()).filter((x) => x.plainLyrics && !x.instrumental);
}

// ---------- duet singers ----------
// parts.json (keyed by LRCLIB id): { singers: {A: name, B: name}, and either
//   markers: {"男": "A", "女": "B", "合": "+"}  -> inline markers in the lyric text ("男：…"), or
//   lines: "AAB+-..."                          -> one code per non-empty lyric line }.
// Codes: A/B/C = singer, "+" = together, "-" = nobody (credits etc.).
export const GENERIC_PART = { singers: { A: '男', B: '女' }, markers: { 男: 'A', 女: 'B', 合: '+', 男女: '+', 女男: '+' } };

const CREDIT = /(作詞|作词|作曲|編曲|编曲|製作|制作|監製|监制|詞|词|曲)\s*[:：]/;
const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function markerRe(keys) {
  const alt = [...keys].sort((a, b) => b.length - a.length).map(reEsc).join('|');
  return new RegExp(`(^|\\s+)[\\(（\\[【]?\\s*(${alt})\\s*[\\)）\\]】]?\\s*[:：]\\s*`, 'g');
}

/** Does this lyric text use generic 男/女/合 markers (for songs without a parts.json entry)? */
export function hasGenericMarkers(lines) {
  const re = markerRe(Object.keys(GENERIC_PART.markers));
  return lines.filter((l) => { re.lastIndex = 0; return re.test(l); }).length >= 3;
}

/**
 * Split lines into singer segments. Returns [{segs: [{text, who}]}] aligned with `lines`
 * (blank lines -> segs []), or null if the part data doesn't fit these lyrics.
 */
export function assignSingers(lines, part) {
  if (part.lines) {
    const nonEmpty = lines.filter(Boolean).length;
    if (nonEmpty !== part.lines.length) return null;
    let k = 0;
    return lines.map((l) => ({ segs: l ? [{ text: l, who: part.lines[k++], start: 0 }] : [] }));
  }
  const re = markerRe(Object.keys(part.markers));
  // "(G：echo)" = another singer's backing echo inside a line; it doesn't change who sings next.
  const alt = Object.keys(part.markers).sort((a, b) => b.length - a.length).map(reEsc).join('|');
  const echoRe = new RegExp(`[\\(（]\\s*(${alt})\\s*[:：]\\s*([^\\)）]*)[\\)）]`, 'g');
  let cur = '-';
  const push = (segs, raw, at, who) => {
    const text = raw.trim();
    if (text) segs.push({ text, who, start: at + (raw.length - raw.trimStart().length) });
  };
  const markerSegs = (piece, base, segs) => {
    let last = 0;
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(piece))) {
      push(segs, piece.slice(last, m.index), base + last, cur);
      cur = part.markers[m[2]];
      last = m.index + m[0].length;
    }
    const rest = piece.slice(last);
    push(segs, rest, base + last, CREDIT.test(rest) ? '-' : cur);
  };
  return lines.map((l) => {
    if (!l) return { segs: [] };
    const segs = [];
    let last = 0;
    let m;
    echoRe.lastIndex = 0;
    while ((m = echoRe.exec(l))) {
      markerSegs(l.slice(last, m.index), last, segs);
      push(segs, m[2], m.index + m[0].indexOf(m[2]), part.markers[m[1]]);
      last = m.index + m[0].length;
    }
    markerSegs(l.slice(last), last, segs);
    return { segs, markerOnly: segs.length === 0 };
  });
}

const HAN = /\p{Script=Han}/u;

// Characters OpenCC keeps but pinyin-pro reads wrongly in lyrics: map to a
// same-reading character before computing pinyin (display is unaffected).
const PY_CHAR_FIX = { 牠: '它' };

/**
 * Annotate a line: [{ch, py, han}] per character, pinyin computed on the
 * simplified form (pinyin-pro's polyphone rules are tuned on simplified text).
 */
export function annotate(line, toneType) {
  const chars = Array.from(line);
  const simp = Array.from(toSimp(line)).map((c) => PY_CHAR_FIX[c] ?? c);
  const base = simp.length === chars.length ? simp.join('') : line;
  const py = pinyin(base, { type: 'array', toneType, nonZh: 'removed' });
  const nums = pinyin(base, { type: 'array', toneType: 'num', nonZh: 'removed' });
  let k = 0;
  return chars.map((ch) => {
    if (!HAN.test(ch)) return { ch, han: false, py: '', tone: 0 };
    const m = /([0-5])$/.exec(nums[k] ?? '');
    const out = { ch, han: true, py: (py[k] ?? '').replace(/0$/, ''), tone: m ? Number(m[1]) || 5 : 5 };
    k++;
    return out;
  });
}

export function pinyinKeys(text) {
  const s = toSimp(text);
  const full = pinyin(s, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join('');
  const initials = pinyin(s, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'removed' }).join('');
  return { full: full.toLowerCase().replace(/[^a-z0-9]/g, ''), initials: initials.toLowerCase() };
}

// ---------- chords ----------
const chordCache = new Map();
/** public/chords/<id>.json or null. Format: see scripts/chords.py. */
export async function fetchChords(id) {
  if (chordCache.has(id)) return chordCache.get(id);
  let d = null;
  try {
    const r = await fetch(`/chords/${id}.json`);
    if (r.ok && (r.headers.get('content-type') || '').includes('json')) d = await r.json();
  } catch { /* none */ }
  chordCache.set(id, d);
  return d;
}

// ---------- English translation (fetched at runtime; never stored in the repo) ----------
// Claude Haiku via /api/translate for songs on the site's list; Google Translate for other songs or if that fails.
const TR_API = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=en&dt=t';
const TR_PREFIX = 'tr1:';      // Google
const CLAUDE_PREFIX = 'tr2:';  // Claude

async function gtx(text) {
  const r = await fetch(TR_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: 'q=' + encodeURIComponent(text),
  });
  if (!r.ok) throw new Error(`translate ${r.status}`);
  const d = await r.json();
  return (d[0] || []).map((s) => s[0] || '').join('');
}

async function claudeTranslation(id) {
  const key = CLAUDE_PREFIX + id;
  const cached = localStorage.getItem(key);
  if (cached) return JSON.parse(cached);
  const r = await fetch(`/api/translate?id=${id}`, { signal: AbortSignal.timeout?.(60000) });
  if (!r.ok) throw new Error(`api/translate ${r.status}`);
  const d = await r.json();
  try { localStorage.setItem(key, JSON.stringify(d)); } catch { /* quota: ignore */ }
  return d;
}

/** Map of Chinese text -> English for the title and rows ({key: text, ne: non-empty line index}). */
export async function fetchTranslation(id, title, rows, onList) {
  if (onList) {
    try {
      const d = await claudeTranslation(id);
      return { [title]: d.title, ...Object.fromEntries(rows.map((r) => [r.key, d.lines[r.ne]])) };
    } catch (e) { console.warn('Claude translation failed, using Google', e); }
  }
  return googleTranslation(id, [title, ...rows.map((r) => r.key)]);
}

/** Map of Chinese line -> English, for the given lines (translated as one batch, simplified text in).
 *  Cached in localStorage per song (`tr1:<id>`). Falls back to one request per line if the batch
 *  comes back with a different number of lines. */
async function googleTranslation(id, lines) {
  const key = TR_PREFIX + id;
  const cached = JSON.parse(localStorage.getItem(key) || 'null') || {};
  const todo = [...new Set(lines.filter((l) => l && hasHan(l) && !(l in cached)))];
  if (!todo.length) return cached;
  const simp = todo.map((l) => toSimp(l).replace(/\n/g, ' '));
  const chunks = []; // keep each POST well under the endpoint's ~5000-char limit
  for (let i = 0, cur = []; i <= simp.length; i++) {
    if (i === simp.length || cur.join('\n').length + simp[i].length > 1500) { if (cur.length) chunks.push(cur); cur = []; }
    if (i < simp.length) cur.push(simp[i]);
  }
  let k = 0;
  for (const c of chunks) {
    let out = (await gtx(c.join('\n'))).split('\n').map((s) => s.trim());
    if (out.length !== c.length) { // one at a time: bursts get rate-limited
      out = [];
      for (const l of c) out.push((await gtx(l)).trim());
    }
    out.forEach((t) => { cached[todo[k++]] = t; });
  }
  try { localStorage.setItem(key, JSON.stringify(cached)); } catch { /* quota: ignore */ }
  return cached;
}
