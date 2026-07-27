// Headless broadcast-server smoke: spawns the sidecar (mock booth, TTS off,
// turbo cards), joins as a delayed viewer + a producer, and asserts the
// stream protocol end to end — welcome/keyframe/replay, 12Hz snapshots,
// events, scheduled booth lines, cards, producer commands. FULL=1 runs a
// whole match through gameover AND the postgame AND the recap dump (Stage B
// acceptance); default is a ~90s pass. Usage: node scripts/broadcast-smoke.mjs
//   KEEP=1 leaves the temp book + recap on disk (dev: real fixtures to build
//   the artifact page against — the paths are printed on exit)
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

const PORT = 7791;
const FULL = process.env.FULL === '1';
const KEEP = process.env.KEEP === '1';
const fail = (msg) => { console.error(`BROADCAST SMOKE FAIL: ${msg}`); process.exit(1); };

// The smoke gets its OWN book. Without BOOK_FILE the sidecar defaults to
// data/book.json — the real one, holding the league's magic-link tokens and
// real stakes — and every smoke run was bumping its matchSeq. Seeded with four
// pre-event slips (both sides of THE ITALY BOYS, so exactly one of them cashes)
// to give the postgame's BOOK OF THE NIGHT board something real to settle.
const BOOK_FILE = join(tmpdir(), `outbreak-smoke-book-${process.pid}.json`);
const seedBet = (mgr, mkt, opt, stake, odds) => ({ mgr, mkt, opt, stake, odds, ts: 1, matchId: null });
const SEED = [
  seedBet(2, 'p-italy', 'y', 30, 3.4),
  seedBet(3, 'p-italy', 'n', 20, 1.1),
  seedBet(0, 'p-blood', '1', 40, 17.7),
  seedBet(1, 'p-podium1', '5', 25, 16.3),
];
writeFileSync(BOOK_FILE, JSON.stringify({
  v: 1, tokens: {}, bets: SEED,
  ledger: SEED.map((b, i) => ({ seq: i + 1, ts: 1, matchId: null, i: b.mgr, d: -b.stake, why: 'bet', mkt: b.mkt })),
  settled: {}, matchSeq: 0, openMatch: null,
}));
// ...and its OWN recap directory, for the same reason: the sidecar dumps the
// night's record when THE ORDER IS SET closes, and smoke runs must not pile
// fake nights into data/recaps/ next to the real one.
const RECAP_DIR = join(tmpdir(), `outbreak-smoke-recaps-${process.pid}`);
process.on('exit', () => {
  if (KEEP) { console.error(`[keep] book=${BOOK_FILE}\n[keep] recaps=${RECAP_DIR}`); return; }
  for (const p of [BOOK_FILE, RECAP_DIR]) {
    try { rmSync(p, { force: true, recursive: true }); } catch { /* gone already */ }
  }
});

const server = spawn('node', ['sidecar/server.ts'], {
  env: { ...process.env, BOOTH_PORT: String(PORT), TURBO: '1', TTS_OFF: '1',
    OPENROUTER_API_KEY: '', BOOK_FILE, RECAP_DIR },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; process.stderr.write(`[server err] ${d}`); });
process.on('exit', () => server.kill());

const wait = (ms) => new Promise(r => setTimeout(r, ms));
await wait(1200);

// ---- viewer at 2s delay ----
const stats = {
  snaps: 0, evts: 0, lines: 0, deaths: 0, cardOpens: 0, cardCloses: 0,
  locks: 0, welcome: null, snapStreams: [], lineAirDeltas: [], gameover: null,
  killcams: 0, hots: 0, resets: 0, welcomes: [],   // per-welcome key.lobby flags
  // the postgame
  finOpen: new Set(), finClose: new Set(), champCard: null, boardRows: {}, pick1: null,
  recap: null,
};
const viewer = new WebSocket(`ws://localhost:${PORT}`);
viewer.on('open', () => viewer.send(JSON.stringify({ t: 'join', role: 'obs', delayMs: 2000 })));
viewer.on('message', raw => {
  const m = JSON.parse(String(raw));
  if (m.t === 'welcome') { stats.welcome = m; stats.welcomes.push(m.key.lobby); }
  else if (m.t === 'snap') { stats.snaps++; stats.snapStreams.push(m.stream); }
  else if (m.t === 'reset') stats.resets++;
  else if (m.t === 'line') { stats.lines++; stats.lineAirDeltas.push(m.airAt - m.stream); }
  else if (m.t === 'evt') {
    stats.evts++;
    const e = m.e;
    if (e.t === 'death') stats.deaths++;
    if (e.t === 'card-open') {
      stats.cardOpens++;
      if (e.card.tag.startsWith('fin-')) stats.finOpen.add(e.card.tag);
      if (e.card.kind === 'champ') stats.champCard = e.card;
      if (e.card.kind === 'board') stats.boardRows[e.card.tag] = e.card.rows.length;
    }
    if (e.t === 'card-close') {
      stats.cardCloses++;
      if (e.tag.startsWith('fin-')) stats.finClose.add(e.tag);
    }
    if (e.t === 'board-lock') { stats.locks++; if (e.pick === 1) stats.pick1 = e.icon; }
    if (e.t === 'killcam') stats.killcams++;
    if (e.t === 'hot') stats.hots++;
    if (e.t === 'gameover') stats.gameover = e;
  }
});

// ---- producer ----
const producer = new WebSocket(`ws://localhost:${PORT}`);
await new Promise(r => producer.on('open', r));
producer.send(JSON.stringify({ t: 'join', role: 'producer', delayMs: 0 }));
await wait(500);

// ---- lobby: server boots armed and silent until START ----
if (stats.welcomes[0] !== true) fail('server did not boot into the lobby (first welcome key.lobby !== true)');
if (stats.snaps > 0) fail(`snapshots streamed during the lobby (${stats.snaps})`);
if (stats.lines > 0) fail(`booth lines aired during the lobby (${stats.lines})`);
producer.send(JSON.stringify({ t: 'cmd', cmd: 'start', pregame: false }));
await wait(700);
if (stats.resets < 1) fail('no reset broadcast after start cmd');
if (stats.welcomes.at(-1) !== false) fail('post-start welcome still flagged lobby');
producer.send(JSON.stringify({ t: 'cmd', cmd: 'speed', n: 4 }));

if (FULL) {
  // 12 min: a 16-sim-min roll at 4x plus ~3 min of wall-clock ceremony cards
  // brushes 8 — the old budget flaked on long matches since the walk-in
  // opening (75s scent grace) slowed act 1. Run in the FOREGROUND: macOS
  // nices/App-Naps backgrounded processes and the throttled timers slow the
  // 60Hz server to a crawl, which reads as a hung match.
  const t0 = Date.now();
  while (!stats.gameover && Date.now() - t0 < 12 * 60000) {
    await wait(1000);
    if ((Date.now() - t0) % 60000 < 1000) {
      console.error(`[full ${(Date.now() - t0) / 60000 | 0}m] deaths=${stats.deaths} cards=${stats.cardOpens}/${stats.cardCloses} locks=${stats.locks} snapStream=${((stats.snapStreams.at(-1) ?? 0) / 1000) | 0}s`);
    }
  }
  if (!stats.gameover) fail(`no gameover within 12 minutes (deaths=${stats.deaths} cards=${stats.cardOpens}/${stats.cardCloses} locks=${stats.locks})`);
  if (stats.deaths < 13) fail(`only ${stats.deaths} deaths at gameover`);

  // ---- the postgame: hero lap, then CHAMPION / THE BOOK / THE ORDER ----
  // all three land AFTER gameover, and pick №1 lands with them
  // generous: TURBO shortens the MINIMUM card time, but a card still holds for
  // as long as its lines take to air, and canned mock-mode copy is wordy
  const t1 = Date.now();
  while (!stats.finClose.has('fin-order') && Date.now() - t1 < 150000) await wait(500);

  // ---- and then the rig parks ----
  // THE ORDER IS SET closing is the end of the night: no more booth lines (each
  // one is real LLM + TTS money), no more sim, no more stream. The freeze rides
  // out with the close event, so sample the counters right here. One trailing
  // snapshot is expected — the server sends a final frame at the frozen stream
  // so late joiners and post-show redemptions land on it.
  const parked = { lines: stats.lines, snaps: stats.snaps, stream: stats.snapStreams.at(-1) ?? 0 };
  await wait(20000);
  if (stats.lines > parked.lines) fail(`booth wrote ${stats.lines - parked.lines} line(s) after the show ended`);
  if (stats.snaps > parked.snaps + 1) fail(`${stats.snaps - parked.snaps} snapshots streamed after the show ended`);
  if ((stats.snapStreams.at(-1) ?? 0) - parked.stream > 250) fail('the stream clock kept running after the show ended');

  for (const tag of ['fin-champ', 'fin-book', 'fin-order']) {
    if (!stats.finOpen.has(tag)) fail(`postgame card ${tag} never opened`);
    if (!stats.finClose.has(tag)) fail(`postgame card ${tag} never closed`);
  }
  if (!stats.champCard) fail('no champion card on the wire');
  if (stats.champCard.id !== stats.gameover.winnerId) fail('champion card names the wrong manager');
  if (!stats.champCard.quote) fail('champion card shipped without a press-conference quote');
  if (stats.boardRows['fin-order'] !== 14) fail(`order board has ${stats.boardRows['fin-order']} rows, want 14`);
  if (!stats.boardRows['fin-book']) fail('book board shipped with no rows (seeded slips did not settle?)');
  if (!stats.pick1) fail('pick №1 never locked on the board');
  // the crown belongs to a survivor; a winner who fell last keeps their own
  // obituary's cause icon (that lock fired a card earlier)
  if (!stats.gameover.allDead && stats.pick1 !== '👑') fail(`pick №1 locked with ${stats.pick1}, want 👑`);

  if (stats.locks < 14) fail(`only ${stats.locks} board locks (want 14 incl. winner)`);
  if (stats.cardOpens < 16) fail(`only ${stats.cardOpens} cards opened (want 13 obits + 3 postgame)`);
  if (stats.cardOpens !== stats.cardCloses) fail(`card open/close mismatch ${stats.cardOpens}/${stats.cardCloses}`);

  // ---- the recap dump: the night's only record once the process exits ----
  // Written server-side as fin-order closes, which the viewer saw a delay ago.
  await wait(500);
  const files = readdirSync(RECAP_DIR).filter(f => f.endsWith('.json'));
  if (files.length !== 1) fail(`expected 1 recap file, found ${files.length}`);
  const rec = JSON.parse(readFileSync(join(RECAP_DIR, files[0]), 'utf8'));
  if (rec.order.length !== 14) fail(`recap order has ${rec.order.length} rows, want 14`);
  if (rec.order[0].rank !== 1 || rec.order[0].id !== stats.gameover.winnerId) {
    fail('recap pick №1 is not the winner');
  }
  if (rec.obits.length !== 13) fail(`recap has ${rec.obits.length} obits, want 13`);
  const mute = rec.obits.filter(o => !o.epitaph || !o.lines.length);
  if (mute.length) fail(`${mute.length} recap obits lost their epitaph or eulogy`);
  if (rec.champion?.id !== stats.gameover.winnerId) fail('recap champion is not the winner');
  if (!rec.champion.quote || !rec.champion.lines.length) fail('recap champion lost the quote or the call');
  if (!rec.bookBoard?.rows.length) fail('recap kept no book board');
  // the join the artifact page depends on: every slip in the book must find
  // its market here, since the ledger only ever kept the id
  const bookNow = JSON.parse(readFileSync(BOOK_FILE, 'utf8'));
  const known = new Set(rec.markets.map(m => m.id));
  const orphan = bookNow.bets.filter(b => !known.has(b.mkt));
  if (orphan.length) fail(`${orphan.length} slips have no market in the recap (${orphan[0].mkt})`);
  if (!rec.markets.some(m => m.kind === 'live')) fail('recap kept no live markets');
  if (!rec.timeline.some(b => b.t === 'gameover')) fail('recap timeline never reached gameover');
  if (rec.timeline.filter(b => b.t === 'death').length !== 13) fail('recap timeline is missing deaths');
  stats.recap = `${rec.obits.length} obits, ${rec.markets.length} markets, ${rec.timeline.length} beats`;
} else {
  // ~75s of match at 4x: expect deaths, cards, lines
  await wait(60000);

  // pause / resume: stream clock must hold still
  producer.send(JSON.stringify({ t: 'cmd', cmd: 'pause' }));
  await wait(700);
  const s1 = stats.snapStreams.at(-1);
  await wait(1500);
  const s2 = stats.snapStreams.at(-1);
  if (Math.abs(s2 - s1) > 1) fail(`stream clock moved while paused (${s1} -> ${s2})`);
  producer.send(JSON.stringify({ t: 'cmd', cmd: 'resume' }));
  await wait(1500);
  if (stats.snapStreams.at(-1) - s2 < 800) fail('stream clock did not resume');

  // restart: reset + fresh welcome, back to the lobby (start screen returns)
  const welcomesBefore = stats.welcomes.length;
  const resetsBefore = stats.resets;
  producer.send(JSON.stringify({ t: 'cmd', cmd: 'restart' }));
  await wait(1500);
  if (stats.resets <= resetsBefore) fail('no reset broadcast after restart cmd');
  if (stats.welcomes.length <= welcomesBefore) fail('no fresh welcome after restart');
  if (stats.welcomes.at(-1) !== true) fail('restart did not return to the lobby');
}

// ---- invariants (both modes) ----
if (!stats.welcome) fail('no welcome received');
if (!stats.welcome.key || !Array.isArray(stats.welcome.key.agents) || stats.welcome.key.agents.length !== 14) {
  fail('welcome keyframe malformed');
}
if (stats.snaps < 100) fail(`too few snapshots (${stats.snaps})`);
// snapshot cadence ~12Hz
const gaps = stats.snapStreams.slice(1, 200).map((s, i) => s - stats.snapStreams[i]).filter(g => g > 0);
const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
if (avgGap < 60 || avgGap > 120) fail(`snapshot cadence off (${avgGap.toFixed(1)}ms avg gap)`);
if (stats.deaths < 1) fail('no deaths seen');
if (stats.killcams < 1) fail('no killcam events');
if (stats.cardOpens < 1) fail('no cards opened');
if (stats.lines < 2) fail(`too few booth lines (${stats.lines})`);
// card lines anchor to their card's OPEN time, which can sit up to ~12s
// behind the live edge by the time the audio finishes rendering — that's the
// delay buffer doing its job, not a scheduling bug. Anything earlier is.
if (stats.lineAirDeltas.some(d => d < -12500)) fail('a line was scheduled beyond the card-anchor floor');

console.log(`BROADCAST SMOKE OK: snaps=${stats.snaps} (${avgGap.toFixed(0)}ms cadence) evts=${stats.evts} ` +
  `lines=${stats.lines} deaths=${stats.deaths} cards=${stats.cardOpens}/${stats.cardCloses} locks=${stats.locks} ` +
  `killcams=${stats.killcams} hots=${stats.hots}` +
  (stats.gameover ? ` gameover=winner#${stats.gameover.winnerId}` : '') +
  (stats.champCard ? ` postgame=${[...stats.finClose].join('+')} book=${stats.boardRows['fin-book']}rows` +
    ` quote="${stats.champCard.quote.slice(0, 48)}…"` : '') +
  (stats.recap ? ` recap=${stats.recap}` : ''));
process.exit(0);
