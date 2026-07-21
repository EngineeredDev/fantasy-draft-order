import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYSTEM } from './personas.ts';
import { complete, extractJson, HOT_MODEL, LIVE } from './llm.ts';
import { speak, voiceLines, TTS_LIVE, type Speaker } from './tts.ts';

const here = dirname(fileURLToPath(import.meta.url));
const TAPES_FILE = join(here, '..', 'data', 'hype-tapes.json');

export interface Line { s: Speaker; t: string; a?: string }
export interface ManagerInfo { name: string; agg: number; lck: number; cwd: number }
interface Ev { kind: string; text: string; simSec: number; alive: number; horde: number; tag?: string }
interface NowSnap { now: string; simSec: number; alive: number; horde: number }
interface EulogyReq {
  tag: string; name: string; cause: string; byLabel: string | null;
  pickNo: number; elimNo: number; simSec: number;
  zKills: number; kills: number; weapon: string;
}

const BANTER_GAP_MS = 30000;      // min real ms between play-by-play calls — dead air is a feature
const MENTION_STALE_MS = 90000;   // unmentioned this long => fairness nudge
const CUT_GAP_MS = 45000;         // min real ms between mid-sentence cutaways — rare enough to land

const pick = <T>(a: T[]): T => a[Math.random() * a.length | 0];
// unambiguous duration for LLM prompts — "1:12" once got read as one HOUR twelve
const mmss = (sec: number) => sec >= 60 ? `${sec / 60 | 0}m${String(sec % 60).padStart(2, '0')}s` : `${sec}s`;

// The emergency-broadcast PA is scripted, not generated — the bit is that the
// Township's automated system stays bureaucratically calm about the apocalypse.
// Rendered once through TTS, then served from the disk cache forever
// (scripts/audio/pregen-broadcast.mjs warms it ahead of show night).
export const PA: Record<string, string[]> = {
  start: [
    'Attention all residents of Toms River. The quarantine has failed. A curfew is in effect... indefinitely. Good luck. And good night.',
  ],
  supply: [
    'Attention survivors. An unscheduled aid delivery is now inbound. The Township apologizes for the noise... and for what the noise attracts.',
    'Attention. A supply crate is entering the township. Contents: medical supplies, blunt instruments, and false hope.',
  ],
  breach: [
    'Attention. A perimeter fence has failed. Please disregard all previous assurances regarding the perimeter fence.',
    'Attention. Additional guests have entered the township. The Township reminds you that running is permitted... and encouraged.',
  ],
  blackout: [
    'Attention. The power grid is experiencing a scheduled interruption. The darkness is temporary. What is in the darkness... is not.',
    'Attention. Streetlight service has been suspended. The Township recommends you stop screaming. They triangulate.',
  ],
  siren: [
    'This is the final siren. To those still standing: the Township of Toms River thanks you for your participation.',
  ],
};
// shared by the live path and scripts/audio/pregen-broadcast.mjs
export const hypePrompt = (managers: ManagerInfo[]): string => {
  const roster = managers
    .map(m => `${m.name} (aggression ${m.agg}, luck ${m.lck}, cowardice ${m.cwd})`).join('\n');
  return `PREGAME HYPE TAPES. Before the outbreak starts, the broadcast introduces all 14 managers.\n`
    + `ROSTER:\n${roster}\n\nFor EACH manager, exactly 2 lines:\n`
    + `1. hype — the trailer-voice tale of the tape: mock-epic, escalating, built on their REAL lore `
    + `(titles, chokes, rivalries, nicknames) with one stat woven in. 25-35 words.\n`
    + `2. howie — one-line jab deflating the hype. Under 18 words.\n`
    + `Output ONLY a JSON array of 14 objects, in roster order:\n`
    + `[{"name":"KEVIN","lines":[{"s":"hype","t":"..."},{"s":"howie","t":"..."}]}, ...]`;
};

const paKindOf = (ev: Ev): string | null => {
  if (ev.kind === 'start' || ev.kind === 'siren') return ev.kind;
  if (ev.kind === 'worldevent') return ev.tag?.match(/^evt-(supply|breach|blackout)/)?.[1] ?? null;
  return null;
};

// Cutaway stingers: the reflex before the analysis. When live action trumps
// whatever the booth was rambling about, one of these fires INSTANTLY (cached
// audio, zero render wait) while the LLM writes the actual call. Scripted so
// they pre-voice once and serve from the disk cache forever — warmed by
// scripts/audio/pregen-broadcast.mjs alongside the PA bulletins.
export const STINGERS: Line[] = [
  { s: 'brick', t: '[shouts] Whoa whoa whoa — hold that thought —' },
  { s: 'brick', t: '— wait a minute, folks. Wait a minute —' },
  { s: 'brick', t: '[gasps] — hold on. HOLD ON —' },
  { s: 'brick', t: '— folks, we have got TROUBLE —' },
  { s: 'howie', t: '— Brick. Brick! Forget all that, LOOK —' },
  { s: 'howie', t: '[shouts] — stop the tape, stop the tape —' },
];

// canned fallbacks so the show never goes silent (mock mode / LLM failure)
const CANNED_EULOGY: Record<string, Line[][]> = {
  horde: [
    [{ s: 'mort', t: 'He was not fast. He was not clever. He was, briefly, warm.' },
     { s: 'brick', t: 'And that, folks, is how the town takes you — NAME, swallowed by the horde.' },
     { s: 'howie', t: 'The zombies held a meeting about NAME, Brick, and the vote was unanimous.' }],
    [{ s: 'mort', t: 'The horde has no draft strategy. The horde simply drafts everyone.' },
     { s: 'brick', t: 'NAME fought to the last. The horde simply had more roster depth.' },
     { s: 'howie', t: 'Cardio, Brick. It always comes down to cardio.' }],
  ],
  revenge: [
    [{ s: 'mort', t: 'In this league, your friends bury you. Then they come back to check.' },
     { s: 'brick', t: 'Revenge from beyond the grave — NAME, taken down by a former league mate.' },
     { s: 'howie', t: 'You can veto a trade, Brick, but you cannot veto the undead.' }],
  ],
  finished: [
    [{ s: 'mort', t: 'Let the record show: it was not the dead who did this.' },
     { s: 'brick', t: 'Finished off in cold blood. NAME learned there are no friends after dark.' },
     { s: 'howie', t: 'That wasn’t survival, Brick. That was personal.' }],
  ],
  bleed: [
    [{ s: 'mort', t: 'He called for help. The league checked their lineups.' },
     { s: 'brick', t: 'NAME crawled off alone, and nobody came back. Brutal way to lose a draft slot.' },
     { s: 'howie', t: 'Fourteen managers in this league and not one friend among them, Brick.' }],
  ],
};
const CANNED_BANTER: Line[][] = [
  [{ s: 'brick', t: 'The night grinds on, folks, and the horde is only getting hungrier.' }],
  [{ s: 'howie', t: 'I’ve seen livelier drafts, Brick, and I once watched a man pick from an airport shuttle.' }],
  [{ s: 'brick', t: 'Every manager still breathing is one bad corner away from pick fourteen.' }],
];

export class Director {
  private send: (msg: unknown) => void;
  private managers: ManagerInfo[] = [];
  private dead = new Map<string, number>();       // name -> pick locked
  private risen = new Set<string>();
  private buffer: Ev[] = [];
  private lastBanterAt = 0;
  private lastMention = new Map<string, number>();
  private busy = 0;                                // in-flight LLM calls
  private eulogies = 0;                            // in-flight ceremonies — banter holds
  private lastCutAt = 0;
  private cutSeq = 0;                              // bumps on every cutaway — stale banter checks it
  private boothQuiet = true;                       // browser heartbeats while its speech queue is empty
  private lastNow: NowSnap | null = null;          // freshest "right now" tableau (≤4s old while quiet)
  private log: (msg: string) => void;

  constructor(send: (msg: unknown) => void, log: (msg: string) => void) {
    // anything we put on air un-quiets the booth until its heartbeat says otherwise
    this.send = (msg: unknown) => {
      const t = (msg as { t?: string }).t;
      if (t === 'line' || t === 'lines') this.boothQuiet = false;
      send(msg);
    };
    this.log = log;
  }

  quiet(snap: NowSnap) {
    this.boothQuiet = true;
    this.lastNow = snap;
  }

  hello(managers: ManagerInfo[], pregame: boolean) {
    this.managers = managers;
    this.dead.clear();
    this.risen.clear();
    this.buffer = [];
    this.lastBanterAt = Date.now();                // let the sim breathe first
    this.lastMention.clear();
    for (const m of managers) this.lastMention.set(m.name, Date.now());
    this.send({
      t: 'status', live: LIVE, tts: TTS_LIVE,
      model: process.env.BOOTH_MODEL ?? 'anthropic/claude-sonnet-4.5',
    });
    if (pregame) void this.hype();
  }

  event(ev: Ev) {
    // hot beat from the sim's attention tracker: breaking action cuts the booth
    // off mid-sentence instead of waiting its turn in the banter buffer
    if (ev.kind === 'hot') {
      void this.cutaway(ev);
      return;
    }
    if (ev.kind === 'death') {
      const m = this.managers.find(x => ev.text.includes(x.name) && !this.dead.has(x.name));
      if (m) this.dead.set(m.name, 15 - this.dead.size - 1);
    }
    if (ev.kind === 'rise') {
      const m = this.managers.find(x => ev.text.includes(x.name));
      if (m) this.risen.add(m.name);
    }
    this.buffer.push(ev);
    if (this.buffer.length > 14) this.buffer.shift();
    // the Township weighs in first — instant, cached, always on message
    const paKind = paKindOf(ev);
    if (paKind) void this.paLine(paKind, ev.tag);
    // tagged events (world events) get an immediate on-card reaction
    if (ev.tag) void this.reactTagged(ev);
    // big untagged beats shouldn't wait out the full banter gap
    if (ev.kind === 'siren' || ev.kind === 'winner') this.lastBanterAt = 0;
  }

  // periodic pump — the present-tense pipeline. Banter is written only when
  // the air is actually open (the booth heartbeats 'quiet' with a fresh
  // tableau), so the script describes NOW and the fast render lane has it on
  // air ~2s later. Buffered events ride along in past tense. A quiet stretch
  // with nothing buffered still gets a color segment, at half the cadence.
  // The booth does not banter over a memorial — while a eulogy is in flight,
  // hold, so its render never queues behind ambient chatter.
  tick() {
    if (this.busy > 0 || this.eulogies > 0 || !this.boothQuiet) return;
    if (!this.buffer.length && !this.lastNow) return;
    const gap = this.buffer.length ? BANTER_GAP_MS : BANTER_GAP_MS * 2;
    if (Date.now() - this.lastBanterAt < gap) return;
    const events = this.buffer.splice(0);
    this.lastBanterAt = Date.now();
    void this.banter(events, this.lastNow);
  }

  // ---- generation ----

  private stateBlock(): string {
    const alive = this.managers.filter(m => !this.dead.has(m.name)).map(m => m.name);
    const zombies = [...this.risen].map(n => '☠ ' + n);
    const neglected = alive.filter(n => Date.now() - (this.lastMention.get(n) ?? 0) > MENTION_STALE_MS);
    return `ALIVE (${alive.length}): ${alive.join(', ') || 'none'}\n`
      + `RISEN AS ZOMBIES: ${zombies.join(', ') || 'none yet'}\n`
      + `PICKS LOCKED: ${[...this.dead.entries()].map(([n, p]) => `${n}=pick ${p}`).join(', ') || 'none yet'}`
      + (neglected.length ? `\nFAIRNESS NOTE — not mentioned lately: ${neglected.join(', ')}` : '');
  }

  private noteMentions(lines: Line[]) {
    for (const L of lines) {
      for (const m of this.managers) {
        if (L.t.toUpperCase().includes(m.name)) this.lastMention.set(m.name, Date.now());
      }
    }
  }

  private async gen(user: string, maxTokens: number, speakers: Speaker[] = ['brick', 'howie'],
                    model?: string, timeoutMs = 30000): Promise<Line[]> {
    this.busy++;
    try {
      const raw = await complete(SYSTEM, user, maxTokens, timeoutMs, model);
      const arr = extractJson(raw);
      if (!Array.isArray(arr)) throw new Error('not an array');
      const lines = arr
        .filter((L): L is Line => !!L && speakers.includes(L.s) && typeof L.t === 'string')
        .map(L => ({ s: L.s, t: L.t.slice(0, 260) }));
      if (!lines.length) throw new Error('no valid lines');
      this.noteMentions(lines);
      return lines;
    } finally {
      this.busy--;
    }
  }

  private async paLine(kind: string, tag?: string) {
    const t = pick(PA[kind] ?? PA.breach);
    const a = await speak('pa', t, this.log, true) ?? undefined;
    // world-event PA rides the event card (tagged); start/siren play immediately
    if (tag) this.send({ t: 'lines', tag, lines: [{ s: 'pa', t, a }], lead: true });
    else this.send({ t: 'line', s: 'pa', text: t, a });
  }

  private async banter(events: Ev[], nowSnap: NowSnap | null) {
    const seq = this.cutSeq;
    const clock = nowSnap ?? events[events.length - 1];
    const user = `LIVE PLAY-BY-PLAY. The air is open. Sim clock ${mmss(clock.simSec)}, `
      + `${clock.alive} alive, ${clock.horde} walkers.\n`
      + (nowSnap ? `RIGHT NOW ON SCREEN (most interesting first):\n${nowSnap.now}\n` : '')
      + `${this.stateBlock()}\n`
      + (events.length
        ? `\nSINCE LAST SEGMENT (already happened — past tense if mentioned):\n`
          + events.map(e => `- [${mmss(e.simSec)}] ${e.text}`).join('\n') + '\n'
        : '\n(quiet stretch — no new incidents)\n')
      + `\nYou are live NOW. Lead with what is on screen this second, present tense. `
      + `Recent happenings get past tense, and only if they earn it. A quiet stretch `
      + `gets one line of color or lore, not manufactured panic. 1-2 lines total.`;
    try {
      const lines = await this.gen(user, 300);
      await voiceLines(lines, this.log, false, true);   // fast lane — on air while it's still "now"
      // a cutaway or a death beat this render to the air — it's old news
      if (seq !== this.cutSeq) { this.log('banter superseded by cutaway — dropped'); return; }
      if (this.eulogies > 0) { this.log('banter dropped — a death intervened'); return; }
      for (const L of lines) this.send({ t: 'line', s: L.s, text: L.t, a: L.a });
    } catch (err) {
      this.log(`banter failed (${err}), using canned line`);
      if (seq !== this.cutSeq || this.eulogies > 0) return;
      const lines = await voiceLines(pick(CANNED_BANTER).map(L => ({ ...L })), this.log, false, true);
      for (const L of lines) this.send({ t: 'line', s: L.s, text: L.t, a: L.a });
    }
  }

  // breaking action: kill the queue client-side, fire an instant cached
  // stinger (the reflex), then the LLM's live call (the analysis). Real booths
  // stop mid-word for this — so do we.
  private async cutaway(ev: Ev) {
    const now = Date.now();
    if (now - this.lastCutAt < CUT_GAP_MS || this.eulogies > 0) {
      // too soon to cut again — let the regular banter pick it up
      this.buffer.push(ev);
      if (this.buffer.length > 14) this.buffer.shift();
      return;
    }
    this.lastCutAt = now;
    this.lastBanterAt = now;   // ambient chatter yields after a cut
    this.cutSeq++;
    this.send({ t: 'cut' });
    const st = pick(STINGERS);
    const sa = await speak(st.s, st.t, this.log, true) ?? undefined;
    this.send({ t: 'line', s: st.s, text: st.t, a: sa, hot: true, stinger: true });
    // the hot lane: one line, small model, Flash TTS, short leash — every
    // second this render takes is a second of "live" call describing the past
    const user = `CUTAWAY. You just cut yourselves off mid-sentence because THIS is happening right now, live:\n`
      + `${ev.text}\nSim clock ${mmss(ev.simSec)}, ${ev.alive} alive, ${ev.horde} walkers.\n${this.stateBlock()}\n\n`
      + `Call the live action, urgent, present tense — it is unfolding as you speak. `
      + `Call what is on screen; only reach for lore you are CERTAIN of — never invent `
      + `relationships or history under pressure. Exactly 1 line: brick. Under 30 words.`;
    try {
      const lines = await this.gen(user, 120, ['brick'], HOT_MODEL, 15000);
      await voiceLines(lines, this.log, true, true);
      // the beat led straight to a kill — the obit card owns the air now
      if (this.eulogies > 0) { this.log('cutaway call dropped — a death intervened'); return; }
      for (const L of lines) this.send({ t: 'line', s: L.s, text: L.t, a: L.a, hot: true });
    } catch (err) {
      this.log(`cutaway call failed (${err}) — speaking the raw event`);
      if (this.eulogies > 0) return;
      const fallback: Line[] = [{ s: 'brick', t: ev.text }];
      const lines = await voiceLines(fallback, this.log, true, true);
      for (const L of lines) this.send({ t: 'line', s: L.s, text: L.t, a: L.a, hot: true });
    }
  }

  // world-event reaction: plays over the amber takeover card, so it's tagged
  private async reactTagged(ev: Ev) {
    const user = `WORLD EVENT just hit at ${mmss(ev.simSec)} (${ev.alive} alive, ${ev.horde} walkers):\n`
      + `${ev.text}\n${this.stateBlock()}\n\nThe emergency PA has already made its announcement over the card. `
      + `React to THIS event. Exactly 2 lines: brick then howie.`;
    try {
      const lines = await this.gen(user, 300);
      await voiceLines(lines, this.log, true);
      this.send({ t: 'lines', tag: ev.tag, lines });
    } catch (err) {
      this.log(`event reaction failed (${err})`);
      const lines = await voiceLines([
        { s: 'brick' as Speaker, t: 'The town itself is turning on them now, folks.' },
        { s: 'howie' as Speaker, t: 'I love this game, Brick.' },
      ], this.log, true);
      this.send({ t: 'lines', tag: ev.tag, lines });
    }
  }

  async eulogy(req: EulogyReq) {
    const stats = [`survived ${mmss(req.simSec)}`, `${req.zKills} walker kills`, `${req.kills} PvP kills`,
      req.weapon !== 'fists' ? `died holding the ${req.weapon}` : 'died empty-handed'].join(', ');
    const user = `ELIMINATION CEREMONY. The sim is frozen on the obituary card. Deliver the eulogy.\n`
      + `DEAD: ${req.name} — cause: ${req.cause}${req.byLabel ? ` (by ${req.byLabel})` : ''}\n`
      + `Elimination №${req.elimNo} of 14 → pick №${req.pickNo} LOCKED. Stats: ${stats}.\n`
      + `${this.stateBlock()}\n\nExactly 4 lines, in order:\n`
      + `1. mort — the In Memoriam narrator. One devastating, funeral-solemn sentence about the fallen. `
      + `Dry as a headstone. Use their real lore or how they died. Under 20 words.\n`
      + `2. brick — solemn sportscaster obituary, cite the night's stats.\n`
      + `3. howie — the roast. Their lore is the ammunition.\n`
      + `4. brick — button it with the draft-pick stakes.`;
    this.eulogies++;
    try {
      const lines = await this.gen(user, 400, ['mort', 'brick', 'howie']);
      await voiceLines(lines, this.log, true);
      this.send({ t: 'lines', tag: req.tag, lines });
    } catch (err) {
      this.log(`eulogy failed (${err}), using canned`);
      const lines = pick(CANNED_EULOGY[req.cause] ?? CANNED_EULOGY.horde)
        .map(L => ({ ...L, t: L.t.replaceAll('NAME', req.name) }));
      await voiceLines(lines, this.log, true);
      this.send({ t: 'lines', tag: req.tag, lines });
    } finally {
      this.eulogies--;
    }
  }

  // pregame hype tapes: one call, all 14 tapes, sent as tagged sets.
  // The HYPE trailer voice carries each tape; Howie stamps the jab on the end.
  private async hype() {
    // pre-generated tapes (scripts/audio/pregen-broadcast.mjs) play instantly
    // and free — audio comes straight out of the disk cache
    try {
      const tapes = JSON.parse(readFileSync(TAPES_FILE, 'utf8')) as { name: string; lines: Line[] }[];
      const names = new Set(this.managers.map(m => m.name));
      if (tapes.length === this.managers.length && tapes.every(t => names.has(t.name))) {
        this.busy++;
        try {
          await Promise.all(tapes.map(t => voiceLines(t.lines, this.log)));
          this.send({ t: 'hype', tapes });
          this.log(`hype tapes served from ${TAPES_FILE}`);
          return;
        } finally { this.busy--; }
      }
      this.log('hype-tapes.json roster mismatch — regenerating live');
    } catch { /* no pre-generated tapes — generate live */ }
    try {
      this.busy++;
      // 14 tapes is the biggest generation of the night — give it real time
      const raw = await complete(SYSTEM, hypePrompt(this.managers), 4000, 120000);
      const arr = extractJson(raw);
      if (!Array.isArray(arr)) throw new Error('not an array');
      const tapes = arr.filter(t => t && typeof t.name === 'string' && Array.isArray(t.lines));
      if (!tapes.length) throw new Error('no tapes');
      for (const t of tapes) this.noteMentions(t.lines);
      await Promise.all(tapes.map(t => voiceLines(t.lines, this.log)));
      this.send({ t: 'hype', tapes });
      this.log(`hype tapes generated for ${tapes.length} managers`);
    } catch (err) {
      this.log(`hype failed (${err}), using canned`);
      const tapes = this.managers.map(m => ({
        name: m.name,
        lines: [
          { s: 'hype' as Speaker, t: `${m.name}! Aggression ${m.agg}! Luck ${m.lck}! One township stands between this man and pick number one!` },
          { s: 'howie' as Speaker, t: `Cowardice ${m.cwd}, Brick. I’ve made my prediction and it’s not kind.` },
        ],
      }));
      await Promise.all(tapes.map(t => voiceLines(t.lines, this.log)));
      this.send({ t: 'hype', tapes });
    } finally {
      this.busy--;
    }
  }
}
