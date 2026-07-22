// One-time (per casting) generation of the saga-intro portraits: each
// manager's 48px Horror City face tile → a DBZ-style anime portrait (and a
// zombified variant for the end-of-tape glitch) via OpenRouter image gen.
//
//   node --env-file=.env scripts/art/generate-hype-portraits.mjs
//     --only joe,big-hut   regenerate specific managers (slug = lowercase name,
//                          spaces → dashes)
//     --force              overwrite existing files
//     --zombie-only        just the zombie variants
//
// Output: assets/hype-portraits/<slug>.jpg + <slug>-zombie.jpg (640px, ~120KB).
// assets/ is gitignored (derived from licensed sprites) — regen after Phase 6
// recasting. The saga card falls back to the pixel face if a file is missing,
// so a bad take can simply be deleted until re-rolled. Uses macOS `sips` for
// the crops. ~3.9¢ per image ≈ $1.10 for the full 28.
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const KEY = process.env.OPENROUTER_API_KEY;
if (!KEY) { console.error('OPENROUTER_API_KEY missing — run with --env-file=.env'); process.exit(1); }
if (process.platform !== 'darwin') { console.error('needs macOS (sips)'); process.exit(1); }

const MODEL = 'google/gemini-2.5-flash-image';
const OUT = 'assets/hype-portraits';
const P1 = 'assets/horror-city/pack1/Horror City - Sprite Pack 1/';
const P2 = 'assets/horror-city/pack2/Horror City - Sprite Pack 2/';

// keep in sync with src/data/managers.ts (name, hc, stats drive the pose)
const MANAGERS = [
  { name: 'KEVIN',   hc: 4,  agg: 68, loy: 58, lck: 25, cwd: 33 },
  { name: 'J-MART',  hc: 24, agg: 61, loy: 61, lck: 69, cwd: 59 },
  { name: 'JOSH',    hc: 10, agg: 39, loy: 72, lck: 14, cwd: 84 },
  { name: 'BIG HUT', hc: 5,  agg: 25, loy: 77, lck: 52, cwd: 57 },
  { name: 'MATT',    hc: 8,  agg: 54, loy: 63, lck: 82, cwd: 18 },
  { name: 'STEVE',   hc: 25, agg: 82, loy: 52, lck: 46, cwd: 34 },
  { name: 'ERIC',    hc: 12, agg: 46, loy: 45, lck: 46, cwd: 68 },
  { name: 'JOE',     hc: 16, agg: 96, loy: 25, lck: 57, cwd: 56 },
  { name: 'MIKE',    hc: 19, agg: 89, loy: 49, lck: 86, cwd: 30 },
  { name: 'ADAM',    hc: 22, agg: 75, loy: 33, lck: 49, cwd: 25 },
  { name: 'JON',     hc: 29, agg: 18, loy: 44, lck: 9,  cwd: 59 },
  { name: 'MARTIN',  hc: 7,  agg: 32, loy: 37, lck: 45, cwd: 82 },
  { name: 'NEVANS',  hc: 28, agg: 4,  loy: 43, lck: 61, cwd: 47 },
  { name: 'NIZ',     hc: 6,  agg: 11, loy: 40, lck: 59, cwd: 50 },
];

const slug = n => n.toLowerCase().replace(/\s+/g, '-');
const sheet = hc => ((hc - 1) / 8 | 0) + 1;
const pack = hc => (sheet(hc) <= 2 ? P1 : P2);

// pose energy + which faceset expression to hand the model as reference
// (0 angry 1 closed 2 side-eye 3 talk 4 grit 5 shout 6 smirk 7 laugh)
function pose(m) {
  if (m.agg >= 70) return { expr: 5, vibe: 'shouting a ferocious battle roar, veins of intensity' };
  if (m.lck >= 65) return { expr: 6, vibe: 'a cocky knowing smirk, one eyebrow raised, unbothered' };
  if (m.cwd >= 65 || m.agg <= 20) return {
    expr: 2, vibe: 'NERVOUS: wide anxious sideways glance, a bead of sweat, gritted uneasy half-smile, shoulders slightly hunched' };
  return { expr: 4, vibe: 'a hard determined game-face, gritted teeth, steady eyes' };
}

const STYLE =
  '1990s shonen anime fighter-introduction portrait, Dragon Ball Z hype-screen style: ' +
  'dramatic three-quarter angle, bold cel shading, thick confident linework, dynamic ' +
  'speed-line burst background. Palette: dark swampy green-black night tones with a toxic ' +
  'green rim light on one side, zombie-apocalypse grime. KEEP THE LIKENESS of the pixel ' +
  'character exactly: same skin tone, same hairstyle, same facial hair, same outfit and ' +
  'colors as the pixel art. Square composition, head and shoulders filling the frame. ' +
  'ABSOLUTELY NO TEXT anywhere in the image — no words, no letters, no captions, no ' +
  'titles, pure illustration only.';

const hypePrompt = m =>
  `Redraw this pixel-art video game character as a ${STYLE} The fighter's expression: ${pose(m).vibe}.`;
// gore words trip Google's IMAGE_SAFETY filter (finish_reason content_filter,
// zero images) — keep this on the Saturday-morning-monster register: stylized,
// theatrical, explicitly no gore/blood/wounds
const zombiePrompt = () =>
  `Redraw this pixel-art video game character as a ${STYLE} BUT reimagine the character ` +
  'as a classic Saturday-morning-cartoon ZOMBIE version of himself: greenish-grey skin, ' +
  'shadowed sunken eyes with pale glowing pupils, slack spooky expression, tattered ' +
  'version of the same outfit in the same colors, same hairstyle. Playful spooky ' +
  'Halloween-monster energy — stylized, theatrical, NO gore, NO blood, NO wounds.';

function faceTile(m, expr) {
  const src = `${pack(m.hc)}Faces/HC_Face${m.hc}A.png`;
  const tmp = join(tmpdir(), `hype-face-${slug(m.name)}.png`);
  execFileSync('sips', ['-c', '48', '48', '--cropOffset',
    String((expr / 4 | 0) * 48), String((expr % 4) * 48), src, '--out', tmp], { stdio: 'ignore' });
  execFileSync('sips', ['-z', '384', '384', tmp], { stdio: 'ignore' });
  return readFileSync(tmp).toString('base64');
}

let spent = 0;
async function generate(m, prompt, outFile, label) {
  const ref = faceTile(m, pose(m).expr);
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL, modalities: ['image', 'text'],
        messages: [{ role: 'user', content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${ref}` } },
        ]}],
      }),
    }).then(r => r.json()).catch(e => ({ error: String(e) }));
    const uri = res.choices?.[0]?.message?.images?.[0]?.image_url?.url;
    spent += res.usage?.cost ?? 0;
    if (uri) {
      const tmp = join(tmpdir(), `hype-out-${slug(m.name)}.png`);
      writeFileSync(tmp, Buffer.from(uri.split(',')[1], 'base64'));
      execFileSync('sips', ['-z', '640', '640', '-s', 'format', 'jpeg',
        '-s', 'formatOptions', '82', tmp, '--out', outFile], { stdio: 'ignore' });
      rmSync(tmp, { force: true });
      console.log(`  ✓ ${label}`);
      return;
    }
    console.log(`  ✗ ${label} attempt ${attempt}: ${JSON.stringify(res).slice(0, 160)}`);
  }
  console.log(`  !! ${label} FAILED — card will use the pixel-face fallback`);
}

const args = process.argv.slice(2);
const force = args.includes('--force');
const zombieOnly = args.includes('--zombie-only');
const only = (args.find(a => a.startsWith('--only')) ?? '').split('=')[1]?.split(',');

mkdirSync(OUT, { recursive: true });
const jobs = [];
for (const m of MANAGERS) {
  const s = slug(m.name);
  if (only && !only.includes(s)) continue;
  const hype = join(OUT, `${s}.jpg`), zom = join(OUT, `${s}-zombie.jpg`);
  if (!zombieOnly && (force || !existsSync(hype)))
    jobs.push(() => generate(m, hypePrompt(m), hype, `${s} (hype)`));
  if (force || !existsSync(zom))
    jobs.push(() => generate(m, zombiePrompt(), zom, `${s} (zombie)`));
}
console.log(`${jobs.length} portraits to generate…`);
// 3-wide worker pool — polite to the provider, still ~90s for the full set
let i = 0;
await Promise.all(Array.from({ length: 3 }, async () => {
  while (i < jobs.length) await jobs[i++]();
}));
console.log(`done — total cost $${spent.toFixed(2)} (assets/hype-portraits/)`);
