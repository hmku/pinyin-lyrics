// GET /api/translate?id=<lrclib_id> -> { title, lines: [English per non-empty lyric line] }
// Translates a song with Claude Haiku. Only ids in public/songs.json are accepted and the lyrics are fetched here, so the
// endpoint can't be used to translate anything else. Results live in Vercel's caches only, never in the repo.
import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import { getCache } from '@vercel/functions';
import data from '../public/songs.json' with { type: 'json' };
import { toLines, hasHan, displayTitle } from '../src/lines.js';

export const config = { maxDuration: 60 };

const VERSION = 'v1'; // bump when the prompt or model changes
const YEAR = 31536000;
const songs = new Map(data.songs.map((s) => [String(s.lrclib_id), s]));

const SYSTEM = `You translate Chinese song lyrics into English for someone learning Chinese through songs.
- Give natural English that keeps the meaning and imagery of each line. No rhyming, no padding, no notes.
- Read the whole song first, so pronouns, tone and phrases that run across lines are consistent.
- Translate each numbered line on its own number; never merge, split or skip lines.
- Leave out singer labels such as 男：, 女：, 合： or a singer's name before a colon.
- Line 0 is the song title.`;

const SCHEMA = {
  type: 'object',
  properties: {
    translations: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, english: { type: 'string' } },
        required: ['n', 'english'],
        additionalProperties: false,
      },
    },
  },
  required: ['translations'],
  additionalProperties: false,
};

async function translate(song) {
  const r = await fetch(`https://lrclib.net/api/get/${song.lrclib_id}`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`LRCLIB ${r.status}`);
  const lines = toLines(await r.json()).filter(Boolean);
  const title = displayTitle(song);
  const todo = [title, ...new Set(lines.filter((l) => hasHan(l) && l !== title))];
  const client = new Anthropic({ timeout: 40000, maxRetries: 0 });
  const msg = await client.messages.parse({
    model: 'claude-haiku-5-5',
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: 'low', format: jsonSchemaOutputFormat(SCHEMA) },
    messages: [{ role: 'user', content: `Artist: ${song.artist}\n\n${todo.map((l, i) => `${i}. ${l}`).join('\n')}` }],
  });
  if (msg.stop_reason !== 'end_turn') throw new Error(`Claude stopped: ${msg.stop_reason}`);
  const en = new Map((msg.parsed_output?.translations || []).map((t) => [t.n, t.english.trim()]));
  if (todo.some((_, i) => !en.get(i))) throw new Error(`incomplete translation: ${en.size}/${todo.length}`);
  const byLine = new Map(todo.map((l, i) => [l, en.get(i)]));
  console.log(`translated ${song.lrclib_id}: ${todo.length} lines, ${msg.usage.input_tokens} in, ${msg.usage.output_tokens} out`);
  return { title: hasHan(title) ? en.get(0) : '', lines: lines.map((l) => (hasHan(l) ? byLine.get(l) : '')) };
}

const fail = (status, error) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request) {
  const song = songs.get(new URL(request.url).searchParams.get('id'));
  if (!song) return fail(404, 'unknown song');
  try {
    // Runtime cache outlives deployments and ignores extra query parameters, unlike the CDN cache in front of it.
    const cache = getCache();
    const key = `translation:${VERSION}:${song.lrclib_id}`;
    let out = await cache.get(key);
    if (!out) {
      out = await translate(song);
      await cache.set(key, out, { ttl: YEAR });
    }
    return Response.json(out, { headers: { 'Cache-Control': `public, max-age=0, s-maxage=${YEAR}` } });
  } catch (e) {
    console.error('translate failed', song.lrclib_id, e?.status || '', e?.message);
    return fail(502, 'translation failed');
  }
}
