// Shared by the browser app and api/translate.js: both must split a lyric into the same lines.

/** Lyric lines; prefers plain lyrics. LRC timestamps are stripped (some "plain" lyrics contain them). */
export function toLines(rec) {
  const text = rec.plainLyrics || rec.syncedLyrics || '';
  return text.replace(/\r/g, '').split('\n').map((l) => l.replace(/^\s*(\[[^\]]*\])+/, '').trim());
}

export const hasHan = (s) => /[\u3400-\u9fff]/.test(s);
export const displayTitle = (s) => s.title.replace(/\s+-\s+.*$/, '');
