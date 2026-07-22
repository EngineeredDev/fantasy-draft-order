// Headless broadcast-server smoke: spawns the sidecar (mock booth, TTS off,
// turbo cards), joins as a delayed viewer + a producer, and asserts the
// stream protocol end to end — welcome/keyframe/replay, 12Hz snapshots,
// events, scheduled booth lines, cards, producer commands. FULL=1 runs a
// whole match to gameover (Stage B acceptance); default is a ~90s pass.
// Usage: node scripts/broadcast-smoke.mjs
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const PORT = 7791;
const FULL = process.env.FULL === '1';
const fail = (msg) => { console.error(`BROADCAST SMOKE FAIL: ${msg}`); process.exit(1); };

const server = spawn('node', ['sidecar/server.ts'], {
  env: { ...process.env, BOOTH_PORT: String(PORT), TURBO: '1', TTS_OFF: '1', OPENROUTER_API_KEY: '' },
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
    if (e.t === 'card-open') stats.cardOpens++;
    if (e.t === 'card-close') stats.cardCloses++;
    if (e.t === 'board-lock') stats.locks++;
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
  if (stats.locks < 14) fail(`only ${stats.locks} board locks (want 14 incl. winner)`);
  if (stats.cardOpens < 13) fail(`only ${stats.cardOpens} cards opened`);
  if (stats.cardOpens !== stats.cardCloses) fail(`card open/close mismatch ${stats.cardOpens}/${stats.cardCloses}`);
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
  (stats.gameover ? ` gameover=winner#${stats.gameover.winnerId}` : ''));
process.exit(0);
