// Headless full-match smoke test: runs the pure sim core under Node until a
// winner emerges, then sanity-checks the outcome. No Phaser, no browser, no
// sidecar — this is the Stage A acceptance that the sim/render split is real,
// and the Stage B acceptance that a match can run entirely server-side.
// Usage: npm run sim:smoke  (SIM_SMOKE_RUNS=3 for repeats)
import { Game } from '../src/sim/game.ts';

const runs = Number(process.env.SIM_SMOKE_RUNS ?? 1);

for (let run = 1; run <= runs; run++) {
  const game = new Game();
  game.speedMult = 4;                 // same fidelity as the browser's [3] key

  const deaths = [];
  const events = { hit: 0, knockdown: 0, rise: 0, worldevent: 0, zspawn: 0 };
  game.bus.on(e => {
    if (e.t === 'death') deaths.push(e);
    if (e.t in events) events[e.t]++;
  });

  const t0 = performance.now();
  let steps = 0;
  // 60 calls per wall-second at 4x => sim advances ~4s per 60 calls
  while (!game.ended && game.simNow < 60 * 60 * 1000) {
    game.step(1 / 60);
    steps++;
    if (steps % 20000 === 0) {
      const alive = game.livingSurvivors().length;
      console.log(`  t+${(game.simNow / 1000 / 60).toFixed(1)}m alive=${alive} horde=${game.livingHorde()}`);
    }
  }
  const wallMs = performance.now() - t0;

  const fail = (msg) => { console.error(`SMOKE FAIL (run ${run}): ${msg}`); process.exit(1); };

  if (!game.ended || !game.finale) fail(`no winner after ${(game.simNow / 60000).toFixed(1)} sim-minutes`);
  const finale = game.consumeFinale();
  if (!finale) fail('finale missing after ended');
  const expectDeaths = finale.allDead ? 14 : 13;
  if (deaths.length !== expectDeaths) fail(`${deaths.length} deaths, expected ${expectDeaths}`);
  const picks = deaths.map(d => d.pickNo);
  const expectedPicks = Array.from({ length: expectDeaths }, (_, i) => 14 - i);
  if (JSON.stringify(picks) !== JSON.stringify(expectedPicks)) fail(`pick order wrong: ${picks}`);
  for (const a of game.agents) {
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.hp)) {
      fail(`agent ${a.name} has non-finite state`);
    }
  }
  if (events.hit === 0 || events.zspawn === 0) fail('suspiciously quiet match');

  console.log(`SMOKE OK (run ${run}): winner=${finale.winner.name}${finale.allDead ? ' (fell last)' : ''} ` +
    `in ${(game.simNow / 60000).toFixed(1)} sim-min · ${deaths.length} elims · ` +
    `hits=${events.hit} downs=${events.knockdown} rises=${events.rise} worldevents=${events.worldevent} ` +
    `· ${(wallMs / 1000).toFixed(1)}s wall`);
  game.destroy();
}
