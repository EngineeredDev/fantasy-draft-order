// Generates the show's four music cues via Eleven Music into
// assets/audio/music/ (gitignored) + manifest.json for the browser Jukebox.
// Idempotent — existing files are skipped. Force-redo a cue by naming it:
//   node --env-file=.env scripts/audio/generate-music.mjs [cue...]

import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const KEY = process.env.ELEVENLABS_API_KEY;
if (!KEY) { console.error('ELEVENLABS_API_KEY not set (run via node --env-file=.env)'); process.exit(1); }

const OUT = 'assets/audio/music';
mkdirSync(OUT, { recursive: true });

const CUES = {
  title: {
    ms: 75000, loop: true, vol: 0.32,
    prompt: 'Dark 1980s synthwave horror title theme for a late-night sports broadcast about a zombie outbreak: driving analog bass pulse, gated drums, a big heroic brass-synth hook — Monday Night Football filtered through John Carpenter dread. Instrumental, energetic, confident.',
  },
  dirge: {
    ms: 45000, loop: true, vol: 0.30,
    prompt: 'Slow funeral dirge: solemn church organ and low strings under a distant tolling bell, mournful and grand, played completely straight — a state funeral. Instrumental, sparse, somber.',
  },
  fanfare: {
    ms: 25000, loop: false, vol: 0.40,
    prompt: 'Triumphant victory fanfare: stadium brass over 80s synthwave, fireworks energy, a champion crowned at the end of the apocalypse. Instrumental, explosive, ends on a resolved final chord.',
  },
  bed: {
    ms: 90000, loop: true, vol: 0.16,
    prompt: 'Very sparse dark ambient tension underscore for a zombie survival night: low drones, a faint slow pulse, distant metallic creaks. No melody, no drums, unobtrusive, seamless loop. Instrumental.',
  },
};

const wanted = process.argv.slice(2);
const manifest = {};

for (const [cue, cfg] of Object.entries(CUES)) {
  const file = join(OUT, `${cue}.mp3`);
  manifest[cue] = { file: `${cue}.mp3`, loop: cfg.loop, vol: cfg.vol };
  const force = wanted.includes(cue);
  if (existsSync(file) && !force) { console.log(`skip ${cue} (exists)`); continue; }
  if (force) rmSync(file, { force: true });
  console.log(`composing ${cue} (${cfg.ms / 1000}s)...`);
  const res = await fetch('https://api.elevenlabs.io/v1/music', {
    method: 'POST',
    headers: { 'xi-api-key': KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: cfg.prompt, music_length_ms: cfg.ms }),
  });
  if (!res.ok) { console.error(`  ${cue} FAILED ${res.status}: ${(await res.text()).slice(0, 200)}`); continue; }
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`manifest: ${OUT}/manifest.json`);
