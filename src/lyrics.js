// Lyrics fetching (LRCLIB, runtime, cached) and pinyin annotation.
import { pinyin, customPinyin } from 'pinyin-pro';
import * as OpenCC from 'opencc-js';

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

/** Lyric lines; prefers plain lyrics, else strips LRC timestamps. */
export function toLines(rec) {
  const text = rec.plainLyrics || (rec.syncedLyrics || '').replace(/^\s*(\[[^\]]*\])+/gm, '');
  return text.replace(/\r/g, '').split('\n').map((l) => l.trim());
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
