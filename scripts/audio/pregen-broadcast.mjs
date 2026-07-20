// Pre-generates everything the broadcast can know ahead of show night:
//   1. all Township PA bulletins -> warms the sidecar TTS disk cache
//   2. the 14 pregame hype tapes  -> data/hype-tapes.json (committed; the
//      sidecar serves it instantly instead of a 60s+ LLM+TTS wait) with the
//      audio warmed into the same cache
// Re-run after editing lore.md, PA scripts, or the roster. Costs ~one LLM call
// + TTS for any lines not already cached.
//   node --env-file=.env scripts/audio/pregen-broadcast.mjs

import { writeFileSync } from 'node:fs';
import { speak, ttsSpent } from '../../sidecar/tts.ts';
import { PA, STINGERS, hypePrompt } from '../../sidecar/director.ts';
import { SYSTEM } from '../../sidecar/personas.ts';
import { complete, extractJson } from '../../sidecar/llm.ts';
import { MANAGERS } from '../../src/data/managers.ts';

const log = m => console.log('  ' + m);

console.log('warming PA bulletins...');
for (const [kind, variants] of Object.entries(PA)) {
  for (const t of variants) {
    const ok = await speak('pa', t, log);
    if (ok) console.log(`  pa/${kind}: "${t.slice(0, 50)}..."`);
    else { console.error(`  pa/${kind} FAILED — is ELEVENLABS_API_KEY set?`); process.exit(1); }
  }
}

console.log('warming cutaway stingers...');
for (const st of STINGERS) {
  const ok = await speak(st.s, st.t, log, true);
  if (ok) console.log(`  ${st.s}: "${st.t.slice(0, 50)}"`);
  else { console.error(`  stinger FAILED — is ELEVENLABS_API_KEY set?`); process.exit(1); }
}

console.log('writing hype-tape scripts (LLM)...');
const roster = MANAGERS.map(m => ({ name: m.name, agg: m.agg, lck: m.lck, cwd: m.cwd }));
const raw = await complete(SYSTEM, hypePrompt(roster), 4000, 120000);
const tapes = extractJson(raw);
if (!Array.isArray(tapes) || tapes.length !== roster.length)
  throw new Error(`expected ${roster.length} tapes, got ${Array.isArray(tapes) ? tapes.length : typeof tapes}`);
const names = new Set(roster.map(m => m.name));
for (const t of tapes) {
  if (!names.has(t.name)) throw new Error(`tape for unknown manager "${t.name}"`);
  if (!Array.isArray(t.lines) || !t.lines.every(L => L && typeof L.t === 'string' && ['hype', 'howie', 'brick'].includes(L.s)))
    throw new Error(`bad lines for ${t.name}`);
}

// scripts only — audio stays in the cache keyed by text, so the file is
// reviewable/editable by hand; edit a line and re-run to re-voice just it
const clean = tapes.map(t => ({ name: t.name, lines: t.lines.map(L => ({ s: L.s, t: L.t })) }));
writeFileSync('data/hype-tapes.json', JSON.stringify(clean, null, 2) + '\n');
console.log(`data/hype-tapes.json written (${clean.length} tapes)`);

console.log('voicing hype tapes...');
for (const tape of clean) {
  for (const L of tape.lines) {
    if (!await speak(L.s, L.t, log)) { console.error(`  ${tape.name} FAILED`); process.exit(1); }
  }
  console.log(`  ${tape.name} voiced`);
}

console.log(`done — ${ttsSpent()} fresh TTS chars this run (cached lines are free)`);
