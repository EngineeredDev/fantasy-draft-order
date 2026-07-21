// Guard: src/sim/ is the pure sim core — it must run in Node (sidecar) and
// the browser alike. No Phaser, no DOM. phaser-box2d is allowed (pure JS
// Box2D port, despite the name). Run as part of `npm run check`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SIM = new URL('../src/sim', import.meta.url).pathname;
const BAD = [
  { re: /from\s+['"]phaser['"]/, why: "imports 'phaser'" },
  { re: /import\s+Phaser/, why: 'imports Phaser' },
  { re: /\bdocument\./, why: 'touches document' },
  { re: /\bwindow\./, why: 'touches window' },
  { re: /getElementById/, why: 'touches the DOM' },
  { re: /\blocation\./, why: 'touches location' },
];

let failed = false;
for (const f of readdirSync(SIM).filter(f => f.endsWith('.ts'))) {
  const src = readFileSync(join(SIM, f), 'utf8');
  for (const { re, why } of BAD) {
    const m = src.match(re);
    if (m) {
      const line = src.slice(0, m.index).split('\n').length;
      console.error(`PURITY FAIL src/sim/${f}:${line} — ${why}`);
      failed = true;
    }
  }
}
if (failed) process.exit(1);
console.log('sim purity OK — src/sim is Phaser- and DOM-free');
