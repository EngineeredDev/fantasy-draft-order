// Generates the real SFX bank via ElevenLabs sound-generation into
// assets/audio/sfx/ (gitignored) + a manifest.json the browser SoundKit loads.
// Idempotent: existing files are skipped, so re-runs only fill gaps. Pass slot
// names to force-regenerate those slots:
//   node --env-file=.env scripts/audio/generate-sfx.mjs [slot...]
// The procedural SoundKit remains the fallback for any missing slot.

import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const KEY = process.env.ELEVENLABS_API_KEY;
if (!KEY) { console.error('ELEVENLABS_API_KEY not set (run via node --env-file=.env)'); process.exit(1); }

const OUT = 'assets/audio/sfx';
mkdirSync(OUT, { recursive: true });

// slot -> { n: variants, secs, prompt }. Slot names match SoundKit call sites.
const BANK = {
  'hit-machete': { n: 3, secs: 0.9, prompt: 'sharp machete blade chopping into a zombie body, wet metallic slice, close, punchy, no ambience' },
  'hit-bat':     { n: 3, secs: 0.9, prompt: 'heavy baseball bat impact hitting a body, dull wooden crack, close, punchy, no ambience' },
  'hit-fists':   { n: 2, secs: 0.6, prompt: 'quick hard fist punch impact on a body, dull close thump, no ambience' },
  'bite':        { n: 3, secs: 0.9, prompt: 'zombie bite tearing into flesh, wet gristly crunch, close, no ambience' },
  'thud':        { n: 2, secs: 1.0, prompt: 'heavy body collapsing onto pavement, dull weighty thud, no ambience' },
  'squelch':     { n: 3, secs: 0.9, prompt: 'wet gore splatter, thick visceral squelch, close, no ambience' },
  'sting':       { n: 2, secs: 2.0, prompt: 'deep dark cinematic horror impact sting, sub boom with a cold metallic tail' },
  'rise':        { n: 2, secs: 1.8, prompt: 'zombie awakening: guttural rising groan into a wet snarl, close, menacing' },
  'siren':       { n: 1, secs: 7.0, prompt: 'distant air raid siren wailing across an empty town at night, lonely and eerie' },
  'power-down':  { n: 1, secs: 1.6, prompt: 'town power grid failing: deep electrical hum descending into silence with a final clunk' },
  'whistle':     { n: 1, secs: 1.6, prompt: 'signal flare shrieking as it falls through the night sky, doppler whistle descending' },
  'gong':        { n: 1, secs: 2.4, prompt: 'single deep funeral bell toll, dark and ceremonial, long decay' },
  'moan':        { n: 4, secs: 2.2, prompt: 'single distant zombie moan drifting through night air, mournful, eerie, faint' },
};

const wanted = process.argv.slice(2);

async function gen(prompt, secs, file) {
  const res = await fetch('https://api.elevenlabs.io/v1/sound-generation', {
    method: 'POST',
    headers: { 'xi-api-key': KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: prompt, duration_seconds: secs, prompt_influence: 0.55 }),
  });
  if (!res.ok) throw new Error(`sound-generation ${res.status}: ${(await res.text()).slice(0, 200)}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

const manifest = {};
for (const [slot, cfg] of Object.entries(BANK)) {
  const force = wanted.includes(slot);
  manifest[slot] = [];
  for (let i = 1; i <= cfg.n; i++) {
    const name = `${slot}-${i}.mp3`;
    const file = join(OUT, name);
    manifest[slot].push(name);
    if (existsSync(file) && !force) { console.log(`skip ${name} (exists)`); continue; }
    if (force) rmSync(file, { force: true });
    console.log(`gen  ${name} (${cfg.secs}s) — ${cfg.prompt.slice(0, 60)}...`);
    await gen(cfg.prompt, cfg.secs, file);
  }
}

writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`\nmanifest: ${OUT}/manifest.json (${Object.keys(manifest).length} slots)`);
