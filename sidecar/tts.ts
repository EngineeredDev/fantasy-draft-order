// ElevenLabs TTS for the booth. Runs ONLY in the sidecar — the API key never
// reaches the browser; audio ships over the WebSocket as base64 MP3. Every
// render is cached on disk (assets/audio/cache/, gitignored) keyed by
// voice+model+text, so reruns and rehearsals replay for free. No key or
// TTS_OFF=1 => speak() returns null and the browser falls back to
// speechSynthesis, exactly like the pre-ElevenLabs booth.
//
// Voice casting lives in voices.json. Brick and Howie are Matt's pre-existing
// "Cotton"/"Pepper Brooks" Dodgeball clones; MORT/PA/HYPE were designed via
// scripts/audio/design-voices.mjs (audition page: assets/audio/auditions/).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Speaker = 'brick' | 'howie' | 'mort' | 'pa' | 'hype';
export const SPEAKERS: Speaker[] = ['brick', 'howie', 'mort', 'pa', 'hype'];

interface VoiceCfg { id: string; label: string; model: string }

const here = dirname(fileURLToPath(import.meta.url));
const VOICES = JSON.parse(readFileSync(join(here, 'voices.json'), 'utf8')) as Record<Speaker, VoiceCfg>;
const CACHE = join(here, '..', 'assets', 'audio', 'cache');

const KEY = process.env.ELEVENLABS_API_KEY ?? '';
export const TTS_LIVE = KEY.length > 0 && process.env.TTS_OFF !== '1';

// The hot lane: cutaway live calls render on Flash (~75ms model latency vs
// seconds on v3) — a little vocal nuance traded for immediacy, which is the
// whole point of a live call. v3 audio tags ([shouts]...) are v3-only, so
// they're stripped before a Flash render rather than read out loud.
const FAST_MODEL = process.env.ELEVENLABS_FAST_MODEL ?? 'eleven_flash_v2_5';
const stripV3Tags = (t: string) => t.replace(/\[[^\]]{1,32}\]/g, '').replace(/\s{2,}/g, ' ').trim();

// ElevenLabs reads unfamiliar short names as initialisms — "NIZ" comes out
// N-I-Z. TTS-only respellings, applied to the rendered text (and therefore
// the cache key) but never to captions or the feed. Phoneme tags would be
// cleaner but aren't supported on v3 or Flash v2.5, so respelling it is.
// Extend as rehearsals surface more offenders.
const PRONOUNCE: [RegExp, string][] = [
  [/\bNIZ\b/gi, 'Nizz'],   // rhymes with "biz", not the letters
];
const respell = (t: string) => PRONOUNCE.reduce((s, [re, to]) => s.replace(re, to), t);

// Starter-plan concurrency is low — pool requests instead of firing them all.
// Priority renders (ceremony/eulogy/card lines, which a frozen screen is
// waiting on) jump the queue ahead of ambient banter.
const MAX_CONCURRENT = 3;
let running = 0;
const waiting: (() => void)[] = [];
const acquire = (priority: boolean) => new Promise<void>(res => {
  const grab = () => { running++; res(); };
  if (running < MAX_CONCURRENT) grab();
  else if (priority) waiting.unshift(grab);
  else waiting.push(grab);
});
const release = () => { running--; waiting.shift()?.(); };

let charsSpent = 0;
export const ttsSpent = () => charsSpent;

export async function speak(
  s: Speaker, text: string, log?: (m: string) => void, priority = false, fast = false,
): Promise<string | null> {
  if (!TTS_LIVE) return null;
  const v = VOICES[s];
  const model = fast ? FAST_MODEL : v.model;
  const sendText = respell(fast ? stripV3Tags(text) : text);
  const hash = createHash('sha1').update(`${v.id}|${model}|${sendText}`).digest('hex');
  const file = join(CACHE, `${s}-${hash.slice(0, 16)}.mp3`);
  if (existsSync(file)) return readFileSync(file).toString('base64');
  await acquire(priority);
  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${v.id}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: sendText, model_id: model }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 160)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(file, buf);
    charsSpent += sendText.length;
    log?.(`tts ${s} ${sendText.length} chars (session total ${charsSpent})`);
    return buf.toString('base64');
  } catch (err) {
    log?.(`tts ${s} FAILED (${err}) — line ships without audio`);
    return null;
  } finally {
    release();
  }
}

// Attach audio to a batch of lines in parallel (pool-limited). Mutates + returns.
export async function voiceLines<L extends { s: Speaker; t: string; a?: string }>(
  lines: L[], log?: (m: string) => void, priority = false, fast = false,
): Promise<L[]> {
  await Promise.all(lines.map(async L => {
    const a = await speak(L.s, L.t, log, priority, fast);
    if (a) L.a = a;
  }));
  return lines;
}
