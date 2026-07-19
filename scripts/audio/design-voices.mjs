// Designs the three supporting booth voices via ElevenLabs Voice Design and
// builds the audition page. The two leads are NOT designed here — Brick is the
// "Cotton Dodgeball" clone and Howie is "Pepper Brooks Dodgeball", both already
// in the account. For each designed role we get 3 candidate previews; candidate
// 1 is saved to the account as the default cast, all 3 land on the audition
// page (assets/audio/auditions/) so Matt can listen and recast. Re-run with
//   node --env-file=.env scripts/audio/design-voices.mjs [role...]
// to redo specific roles (each design call costs ~1k credits).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const KEY = process.env.ELEVENLABS_API_KEY;
if (!KEY) { console.error('ELEVENLABS_API_KEY not set (run via node --env-file=.env)'); process.exit(1); }

const API = 'https://api.elevenlabs.io';
const OUT = 'assets/audio/auditions';
mkdirSync(OUT, { recursive: true });

// The leads — pre-existing clones, sampled (not designed) for the audition page.
const LEADS = [
  {
    role: 'brick', voice: '5X5COXWH4RDZHajtKbLV', label: 'Cotton Dodgeball (clone)',
    sample: `Ladies and gentlemen, I have called games in this booth for forty years, and I have never seen a draft decided quite like this. Fourteen grown men. One infested township. It's a beautiful night for the undead, Howie.`,
  },
  {
    role: 'howie', voice: 'C5cCCVaxtlqM3ebNHar2', label: 'Pepper Brooks Dodgeball (clone)',
    sample: `That's right, Brick! You can't teach cardio, and you can't teach dead! I'm being told MARTIN is hiding inside a dumpster. Bold strategy — let's see if it pays off for him!`,
  },
];

// The designed supporting cast.
const ROLES = [
  {
    role: 'mort', name: 'Outbreak MORT (In Memoriam)',
    description: `A very deep, solemn American male narrator in his 60s — the voice of prestige movie trailers and state funerals. Slow, measured, reverent delivery with velvet low-end and long dramatic pauses. Sounds like he is delivering a eulogy carved into granite.`,
    text: `We gather tonight to honor a fallen manager. He survived the sirens. He survived the blackout. He did not survive his own decisions. Fourteen entered the town. One by one, the night collects them all. Rest now, sweet prince of the waiver wire. Pick fourteen... is yours forever.`,
  },
  {
    role: 'pa', name: 'Outbreak PA (Emergency Broadcast)',
    description: `A clipped, formal mid-century American civil-defense announcer speaking through a public address system. Slightly tinny, distant, megaphone-like timbre with unsettling calm. Emotionless bureaucratic authority, like an emergency broadcast test that never ends.`,
    text: `Attention all residents. This is the Toms River emergency broadcast system. This is not a test. A curfew is in effect as of sundown. Remain indoors. Lock your doors. Do not attempt to reach the stadium. Anyone who has been bitten must report to the nearest fence. Message repeats.`,
  },
  {
    role: 'hype', name: 'Outbreak HYPE (Tale of the Tape)',
    description: `An explosive American monster-truck-rally announcer crossed with a movie-trailer voice. Gravel-throated with huge dynamic swings — starts at a low growl and erupts into full-throated roaring hype. Barely contained mania, selling the biggest event in the history of events.`,
    text: `LADIES AND GENTLEMEN... he has fourteen seasons of heartbreak, nine dollars of dignity, and absolutely nothing left to lose! Riding a three-game losing streak straight into the apocalypse... give it up... for the commissioner of catastrophe himself!`,
  },
];

const wanted = process.argv.slice(2);
const todo = wanted.length ? ROLES.filter(r => wanted.includes(r.role)) : ROLES;

async function api(path, body) {
  const res = await fetch(API + path, {
    method: 'POST',
    headers: { 'xi-api-key': KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

// Voice Design lived at /create-previews, newer accounts use /design — try both.
async function designPreviews(description, text) {
  try {
    const d = await api('/v1/text-to-voice/design', { voice_description: description, text, model_id: 'eleven_multilingual_ttv_v2' });
    return d.previews;
  } catch (err) {
    if (!/404|405/.test(String(err))) throw err;
    const d = await api('/v1/text-to-voice/create-previews', { voice_description: description, text });
    return d.previews;
  }
}

async function saveVoice(name, description, generatedId) {
  try {
    const v = await api('/v1/text-to-voice', { voice_name: name, voice_description: description, generated_voice_id: generatedId });
    return v.voice_id;
  } catch (err) {
    if (!/404|405/.test(String(err))) throw err;
    const v = await api('/v1/text-to-voice/create-voice-from-preview', { voice_name: name, voice_description: description, generated_voice_id: generatedId });
    return v.voice_id;
  }
}

async function tts(voiceId, text, file, model = 'eleven_v3') {
  const res = await fetch(`${API}/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, model_id: model }),
  });
  if (!res.ok) throw new Error(`tts ${voiceId} -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

const cast = {};
for (const lead of LEADS) {
  const file = join(OUT, `${lead.role}.mp3`);
  console.log(`sampling lead ${lead.role} (${lead.label})...`);
  await tts(lead.voice, lead.sample, file);
  cast[lead.role] = { voice_id: lead.voice, label: lead.label, candidates: [`${lead.role}.mp3`] };
}

for (const r of todo) {
  console.log(`designing ${r.role}...`);
  const previews = await designPreviews(r.description, r.text);
  const files = [];
  previews.forEach((p, i) => {
    const f = `${r.role}-${i + 1}.mp3`;
    writeFileSync(join(OUT, f), Buffer.from(p.audio_base_64, 'base64'));
    files.push(f);
    console.log(`  candidate ${i + 1}: ${p.generated_voice_id} (${Math.round(p.duration_secs)}s)`);
  });
  const voiceId = await saveVoice(r.name, r.description, previews[0].generated_voice_id);
  console.log(`  saved candidate 1 as "${r.name}" -> ${voiceId}`);
  cast[r.role] = { voice_id: voiceId, label: `${r.name} (candidate 1)`, candidates: files };
}

// ---- audition page ----
const block = (role, info) => `
  <section>
    <h2>${role.toUpperCase()} <span>${info.label}</span></h2>
    ${info.candidates.map((f, i) => `
    <div class="cand">
      <b>${info.candidates.length > 1 ? `candidate ${i + 1}${i === 0 ? ' — CAST' : ''}` : 'current cast'}</b>
      <audio controls preload="none" src="${f}"></audio>
    </div>`).join('')}
  </section>`;

writeFileSync(join(OUT, 'index.html'), `<!doctype html>
<meta charset="utf-8">
<title>Outbreak Night — voice auditions</title>
<style>
  body { background:#101410; color:#cfe0c8; font:14px/1.5 ui-monospace,monospace; max-width:720px; margin:2rem auto; padding:0 1rem; }
  h1 { color:#8fe23f; font-size:18px; } h2 { font-size:15px; margin:1.6em 0 .4em; color:#e8b23c; }
  h2 span { color:#7a8a72; font-weight:normal; font-size:12px; margin-left:.6em; }
  .cand { display:flex; align-items:center; gap:1em; margin:.4em 0; }
  .cand b { width:150px; color:#9ab08e; font-weight:600; }
  audio { flex:1; height:32px; }
  p { color:#7a8a72; }
</style>
<h1>OUTBREAK NIGHT — voice auditions</h1>
<p>Candidate 1 of each designed role is already cast (saved to the account and wired into
<code>sidecar/voices.json</code>). To recast: pick the candidate you like, then re-run
<code>node --env-file=.env scripts/audio/design-voices.mjs &lt;role&gt;</code> for fresh candidates,
or tell Claude which candidate number to switch to.</p>
${Object.entries(cast).map(([r, i]) => block(r, i)).join('')}
`);

console.log('\ncast:');
console.log(JSON.stringify(cast, null, 2));
console.log(`\naudition page: ${OUT}/index.html (serve via vite: /assets/audio/auditions/index.html)`);
