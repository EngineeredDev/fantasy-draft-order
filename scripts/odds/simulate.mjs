// Monte Carlo odds for the book: run the real sim headless N times and count
// everything the pre-event slate prices. Output is raw probabilities
// (data/odds.json) — sidecar/markets.ts converts them to offered multipliers
// with the house margin, and Matt can hand-tune the JSON afterward.
//
// phaser-box2d's world pool corrupts after ~25 create/destroy cycles in one
// process, so the parent shards the work across short-lived child processes
// (ODDS_WORKER mode) and merges their tallies — 4 at a time, CPU permitting.
// Usage: npm run odds:sim   (ODDS_RUNS=1000 to override; ~1s of sim per run)
import { writeFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUNS = Number(process.env.ODDS_RUNS ?? 500);
const CHUNK = 15;              // comfortably under the world-pool corruption point
const WORKERS = 4;

// pair markets priced from history's grudges — keep in sync with sidecar/markets.ts
const PAIRS = [
  ['BIG HUT', 'ADAM'],
  ['JOE', 'MATT'],
  ['ERIC', 'MARTIN'],
  ['STEVE', 'JOE'],
];

// ---------------------------------------------------------------- worker ----
if (process.env.ODDS_WORKER === '1') {
  const { Game } = await import('../../src/sim/game.ts');
  const { poiAt } = await import('../../src/sim/town.ts');
  const { MANAGERS } = await import('../../src/data/managers.ts');
  const N = MANAGERS.length;
  const idx = name => MANAGERS.findIndex(m => m.name === name);

  const t = {
    runs: 0,
    winner: Array(N).fill(0),
    firstOut: Array(N).fill(0),
    posCount: Array.from({ length: N }, () => Array(N + 1).fill(0)),
    pairWins: PAIRS.map(() => 0),
    italyBoth: 0, revengeAny: 0, pacifistAny: 0, hospitalAny: 0, jonBottom3: 0,
  };

  for (let run = 0; run < Number(process.env.ODDS_RUNS); run++) {
    const game = new Game();
    game.speedMult = 4;
    let revenge = false, hospital = false, winId = -1;
    game.bus.on(e => {
      if (e.t === 'death') {
        if (e.byKind === 'zombie' && e.byLabel) revenge = true;
        if (poiAt(e.x, e.y)?.name === 'HOSPITAL') hospital = true;
      }
      if (e.t === 'gameover') winId = e.winnerId;
    });
    while (!game.ended && game.simNow < 60 * 60 * 1000) game.step(1 / 60);
    if (game.ended) game.consumeFinale();   // fires gameover (the ShowRunner's job on air)
    if (winId < 0) { game.destroy(); console.error('no gameover — skipped'); continue; }

    const pos = Array(N).fill(1);
    game.elimOrder.forEach((a, i) => { pos[a.id] = N - i; });
    t.runs++;
    t.winner[winId]++;
    t.firstOut[game.elimOrder[0].id]++;
    for (let i = 0; i < N; i++) t.posCount[i][pos[i]]++;
    PAIRS.forEach(([a, b], k) => { if (pos[idx(a)] < pos[idx(b)]) t.pairWins[k]++; });
    if (pos[idx('MARTIN')] <= 7 && pos[idx('NIZ')] <= 7) t.italyBoth++;
    if (revenge) t.revengeAny++;
    if (hospital) t.hospitalAny++;
    if (game.agents.some(a => pos[a.id] <= 5 && a.kills + a.zKills === 0)) t.pacifistAny++;
    if (pos[idx('JON')] >= 12) t.jonBottom3++;
    game.destroy();
  }
  console.log(JSON.stringify(t));
  process.exit(0);
}

// ---------------------------------------------------------------- parent ----
const { MANAGERS } = await import('../../src/data/managers.ts');
const N = MANAGERS.length;
const self = fileURLToPath(import.meta.url);

const total = {
  runs: 0,
  winner: Array(N).fill(0),
  firstOut: Array(N).fill(0),
  posCount: Array.from({ length: N }, () => Array(N + 1).fill(0)),
  pairWins: PAIRS.map(() => 0),
  italyBoth: 0, revengeAny: 0, pacifistAny: 0, hospitalAny: 0, jonBottom3: 0,
};

const chunks = [];
for (let left = RUNS; left > 0; left -= CHUNK) chunks.push(Math.min(CHUNK, left));

const t0 = performance.now();
let done = 0;

function runChunk(n) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [self], {
      env: { ...process.env, ODDS_WORKER: '1', ODDS_RUNS: String(n) },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.on('close', code => {
      if (code !== 0) return reject(new Error(`worker exit ${code}`));
      const t = JSON.parse(out.trim().split('\n').pop());
      total.runs += t.runs;
      for (let i = 0; i < N; i++) {
        total.winner[i] += t.winner[i];
        total.firstOut[i] += t.firstOut[i];
        for (let k = 0; k <= N; k++) total.posCount[i][k] += t.posCount[i][k];
      }
      PAIRS.forEach((_, k) => { total.pairWins[k] += t.pairWins[k]; });
      for (const k of ['italyBoth', 'revengeAny', 'pacifistAny', 'hospitalAny', 'jonBottom3']) total[k] += t[k];
      done += t.runs;
      const per = (performance.now() - t0) / done;
      console.log(`${done}/${RUNS} runs · ${(per / 1000).toFixed(1)}s/run · ~${((RUNS - done) * per / 60000).toFixed(0)}m left`);
      resolve();
    });
  });
}

const queue = [...chunks];
await Promise.all(Array.from({ length: WORKERS }, async () => {
  while (queue.length) await runChunk(queue.shift());
}));

const R = total.runs;
const p = c => c / R;
// median finishing position from the tally distribution
const medianOf = counts => {
  let acc = 0;
  for (let k = 1; k <= N; k++) { acc += counts[k]; if (acc * 2 >= R) return k; }
  return N;
};

const out = {
  generatedAt: new Date().toISOString(),
  runs: R,
  managers: MANAGERS.map(m => m.name),
  winner: total.winner.map(p),
  firstOut: total.firstOut.map(p),
  // pos[mgr][k] = P(finishing position == k+1), k 0..13
  pos: total.posCount.map(row => row.slice(1).map(p)),
  lines: MANAGERS.map((m, i) => {
    const line = medianOf(total.posCount[i]) + 0.5;
    let over = 0;
    for (let k = 1; k <= N; k++) if (k > line) over += total.posCount[i][k];
    return { name: m.name, line, overP: over / R };
  }),
  pairs: PAIRS.map(([a, b], k) => ({ a, b, aOutlivesP: p(total.pairWins[k]) })),
  props: {
    italyBothTopHalf: p(total.italyBoth),
    revengeKill: p(total.revengeAny),
    pacifistTop5: p(total.pacifistAny),
    hospitalDeath: p(total.hospitalAny),
    jarjar: p(total.firstOut[MANAGERS.findIndex(m => m.name === 'MARTIN')]),
    jonBottom3: p(total.jonBottom3),
  },
};

mkdirSync('data', { recursive: true });
writeFileSync('data/odds.json', JSON.stringify(out, null, 1));
console.log(`\nwrote data/odds.json — ${R} outbreaks in ${((performance.now() - t0) / 60000).toFixed(1)} minutes`);
for (let i = 0; i < N; i++) {
  console.log(`  ${MANAGERS[i].name.padEnd(8)} win ${(out.winner[i] * 100).toFixed(1)}% · first out ${(out.firstOut[i] * 100).toFixed(1)}% · median pos ${out.lines[i].line - 0.5}`);
}
