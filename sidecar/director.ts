// The booth director — runs in-process with the authoritative sim (Broadcast
// Server v2, Stage B+). It reads the game directly (no ws hop, no quiet-
// heartbeat protocol) and puts every line on the broadcast timeline with an
// airAt stamp: the renderer at delay D airs it exactly over the action it
// describes. Card lines (eulogies, event reactions, hype tapes) are returned
// to the ShowRunner, which schedules them against its card windows.
//
// Invariants preserved from the pre-server booth (see PLAN.md "Booth
// tightening" + "Present-tense banter"): banter only when the air is open,
// 30s banter gap (60s in quiet stretches), 45s cutaway gap, one ≤30-word
// Brick line on the hot lane (fast model + Flash TTS), banter dropped when a
// cutaway or death beats it to air, fairness mentions, lore-certainty guard.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYSTEM } from './personas.ts';
import { complete, extractJson, HOT_MODEL, LIVE } from './llm.ts';
import { speak, voiceLines, TTS_LIVE, type Speaker } from './tts.ts';
import { estMs, mp3DurMs, type LineMsg } from '../src/sim/protocol.ts';

const here = dirname(fileURLToPath(import.meta.url));
const TAPES_FILE = join(here, '..', 'data', 'hype-tapes.json');

export interface Line { s: Speaker; t: string; a?: string }
export interface ManagerInfo { name: string; agg: number; lck: number; cwd: number }
export interface Ev { kind: string; text: string; simSec: number; alive: number; horde: number; tag?: string }
export interface NowState { tableau: string; simSec: number; alive: number; horde: number }
export interface EulogyReq {
  tag: string; name: string; cause: string; byLabel: string | null;
  pickNo: number; elimNo: number; simSec: number;
  zKills: number; kills: number; weapon: string;
}
export interface Tape { name: string; lines: Line[] }
export interface ChampReq {
  name: string; allDead: boolean;
  simSec: number; zKills: number; kills: number; weapon: string;
  tag?: string; lore?: string;      // saga-card epithet + career line, for texture
}
export interface BookBoardReq {
  rows: { name: string; balance: number; delta: number }[];
  bigWin: string | null; worstBeat: string | null;
}
export interface OrderReq {
  winner: string; allDead: boolean;
  picks: { pick: number; name: string }[];
}

const BANTER_GAP_MS = 30000;      // min stream ms between play-by-play calls — dead air is a feature
const MENTION_STALE_MS = 90000;   // unmentioned this long => fairness nudge
const CUT_GAP_MS = 45000;         // min stream ms between mid-sentence cutaways — rare enough to land
const CUT_STALE_MS = 6000;        // a "RIGHT NOW" call older than this is tape delay, not live

const pick = <T,>(a: T[]): T => a[Math.random() * a.length | 0];
// unambiguous duration for LLM prompts — "1:12" once got read as one HOUR twelve
const mmss = (sec: number) => sec >= 60 ? `${sec / 60 | 0}m${String(sec % 60).padStart(2, '0')}s` : `${sec}s`;

// the champion quote is PRINTED, never performed: drop any v3 audio tags the
// model reaches for out of habit, and the wrapping quotes the card supplies
const cleanQuote = (t: string) => t
  .replace(/\[[^\]]{1,32}\]/g, '').replace(/\s{2,}/g, ' ').trim()
  .replace(/^["“”']+|["“”']+$/g, '').trim().slice(0, 200);

export const lineDur = (L: Line): number => L.a ? mp3DurMs(L.a) : estMs(L.t);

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
  // postgame bookends. `store` is the ONLY on-air mention the whammy store
  // gets: it points people at their phones and says nothing about who
  // qualified or what anyone buys (Matt, 2026-07-23 / 2026-07-25).
  store: [
    'Attention. The Township ledger is now closed. Managers finishing in credit may consult their personal devices... redemption is available where applicable.',
  ],
  signoff: [
    'This concludes the emergency broadcast. The Township of Toms River thanks the fourteen for their participation... and reminds you that the order is final.',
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

// Cutaway stingers: the reflex before the analysis. Scheduled AT the beat's
// stream time with cut:true — the renderer hard-stops any playing banter
// mid-word and fires this, then the live call lands right behind it. Cached
// audio, pre-voiced by scripts/audio/pregen-broadcast.mjs.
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
// the postgame never goes silent either — mock mode and a dead LLM both land
// here, and the show still gets an ending
const CANNED_CHAMP: { quote: string; lines: Line[] }[] = [
  { quote: 'I never doubted it. Not for one second. You can ask anybody.',
    lines: [
      { s: 'brick', t: 'NAME takes the whole thing, folks — last one standing in Toms River, and PICK NUMBER ONE is theirs.' },
      { s: 'howie', t: 'They hid behind a dumpster for six minutes, Brick. Put THAT on the plaque.' },
    ] },
  { quote: 'Everybody in this league owes me an apology. I’ll collect at the draft.',
    lines: [
      { s: 'brick', t: 'It is over. NAME outlasted thirteen managers and a town full of the dead.' },
      { s: 'howie', t: 'Thirteen people died so this one could draft first. Worth it? Ask the thirteen.' },
    ] },
];
const CANNED_BOOK: Line[] = [
  { s: 'howie', t: 'Somebody is going home rich tonight, Brick, and it is not the people who deserved it.' },
  { s: 'brick', t: 'The book is closed, folks. Every brain accounted for.' },
];
const CANNED_ORDER: Line[] = [
  { s: 'mort', t: 'Thirteen names. One order. Nothing about it can be appealed.' },
  { s: 'brick', t: 'That is your draft board, folks. Somebody is picking fourteenth, and they have a whole year to think about it.' },
];
const CANNED_OPEN: Line[][] = [
  [{ s: 'brick', t: 'And there it is, folks — fourteen managers stepping out of the treeline all around Toms River, with a long dark walk between them and the first medkit.' },
   { s: 'howie', t: 'Draft order on the line, Brick. Last one standing picks first — and the woods are the SAFE part of this town. That should tell you everything.' }],
  [{ s: 'brick', t: 'The siren fades, the streetlights hum, and fourteen fantasy managers start the longest walk of their lives — out of the woods, into a town that is already chewing.' },
   { s: 'howie', t: 'Thirteen of these people are about to be somebody’s cautionary tale, Brick. My money says the first one falls before the coffee’s cold.' }],
];

export interface DirectorDeps {
  // hands a finished line to the host for broadcast; the host stamps
  // id/stream and returns the id so the line can be retracted later
  sendLine: (line: Omit<LineMsg, 't' | 'id' | 'stream'>) => number;
  // revoke not-yet-aired lines on every client (the delay buffer means the
  // near future is still editable)
  dropLines: (ids: number[]) => void;
  streamNow: () => number;
  state: () => NowState;          // fresh tableau straight off the game
  cardOpen: () => boolean;        // a takeover card owns the air
  log: (msg: string) => void;
}

export class Director {
  private deps: DirectorDeps;
  private managers: ManagerInfo[] = [];
  private dead = new Map<string, number>();       // name -> pick locked
  private risen = new Set<string>();
  private buffer: Ev[] = [];
  private lastBanterAt = 0;
  private lastMention = new Map<string, number>();
  private busy = 0;                                // in-flight LLM calls
  private eulogies = 0;                            // in-flight ceremonies — banter holds
  private lastCutAt = -1e9;
  private cutSeq = 0;                              // bumps on every cutaway — stale banter checks it
  private lastAirEnd = 0;                          // when the last scheduled line stops talking
  // banter already on the wire but not yet aired on the delayed view — a big
  // beat can still retract it (unrelated chatter right after a kill reads as
  // the booth not watching its own broadcast)
  private retractable: { id: number; airAt: number; durMs: number }[] = [];

  constructor(deps: DirectorDeps) {
    this.deps = deps;
  }

  init(managers: ManagerInfo[]) {
    this.managers = managers;
    this.dead.clear();
    this.risen.clear();
    this.buffer = [];
    this.retractable = [];
    this.lastBanterAt = this.deps.streamNow();     // let the sim breathe first
    this.lastMention.clear();
    for (const m of managers) this.lastMention.set(m.name, this.deps.streamNow());
  }

  // the cold open — scene-setting color right behind the start PA, so the top
  // of the show isn't 30 seconds of dead air waiting out the banter gap. The
  // host fires this when the outbreak actually begins (immediately, or after
  // the last pregame hype card).
  async coldOpen() {
    const authored = this.deps.streamNow();
    this.lastBanterAt = authored;                  // the opener counts as banter
    const now = this.deps.state();
    const user = `COLD OPEN. The outbreak JUST began — the start-of-match PA is finishing as you come on air. `
      + `Sim clock ${mmss(now.simSec)}, ${now.alive} managers just stepped out of the treeline ringing the town, `
      + `${now.horde} walkers already inside the quarantine line.\n`
      + `RIGHT NOW ON SCREEN (most interesting first):\n${now.tableau}\n${this.stateBlock()}\n`
      + `\nSet the scene like a broadcast cold open: the stakes (14 managers, last one standing takes `
      + `draft pick №1, everyone else picks in the order they die), the dark woods, the long walk into a `
      + `town that is already crawling. Present tense, big energy, then hand it to the action. `
      + `Exactly 2 lines: brick then howie.`;
    try {
      const lines = await this.gen(user, 300);
      await voiceLines(lines, this.deps.log, false, true);   // fast lane — the top of the show can't wait
      this.schedule(lines, Math.max(authored + 400, this.lastAirEnd, this.deps.streamNow()),
        { who: this.whoFor(lines), retractable: true });
    } catch (err) {
      this.deps.log(`cold open failed (${err}), using canned`);
      const lines = await voiceLines(pick(CANNED_OPEN).map(L => ({ ...L })), this.deps.log, false, true);
      this.schedule(lines, Math.max(authored + 400, this.lastAirEnd, this.deps.streamNow()),
        { retractable: true });
    }
  }

  // a line block was scheduled somewhere (by us or the ShowRunner) — the air
  // is busy until it finishes. Banter yields.
  noteAir(endStream: number) {
    this.lastAirEnd = Math.max(this.lastAirEnd, endStream);
  }

  get eulogiesInFlight() { return this.eulogies; }

  // schedule a block of finished lines onto the timeline, chained back to
  // back from startAt; returns when the block ends
  private schedule(lines: Line[], startAt: number,
                   opts: { tag?: string; hot?: boolean; stinger?: boolean; cut?: boolean;
                     who?: number[]; retractable?: boolean } = {}): number {
    let at = startAt;
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      const durMs = lineDur(L);
      const id = this.deps.sendLine({
        airAt: at, s: L.s, text: L.t, a: L.a, durMs,
        tag: opts.tag, hot: opts.hot,
        stinger: opts.stinger && i === 0 ? true : undefined,
        cut: opts.cut && i === 0 ? true : undefined,
        who: opts.who?.length ? opts.who : undefined,
      });
      if (opts.retractable) this.retractable.push({ id, airAt: at, durMs });
      at += durMs + 300;
    }
    this.noteAir(at);
    return at;
  }

  // a beat at atStream owns the near future: revoke banter that would START
  // at or after it. A line already talking at that moment stays — the stinger
  // or the killcam cuts it mid-word, which is the bit.
  private retract(atStream: number, why: string) {
    const doomed = this.retractable.filter(r => r.airAt >= atStream - 250);
    if (doomed.length) {
      this.deps.dropLines(doomed.map(r => r.id));
      this.deps.log(`retracted ${doomed.length} scheduled line(s) — ${why}`);
    }
    const now = this.deps.streamNow();
    this.retractable = this.retractable.filter(r =>
      r.airAt < atStream - 250 && r.airAt + r.durMs > now - 30000);
  }

  // the death beat: killcam + obit card cover the air from here on — nothing
  // ambient should start talking after the blow lands
  onDeathBeat(atStream: number) {
    this.retract(atStream, 'a death owns the air');
  }

  // which living managers a block of lines is about (manager index == agent
  // id), in order of first mention — the renderer's camera frames them
  private whoFor(lines: Line[]): number[] {
    const text = lines.map(L => L.t.toUpperCase()).join(' ');
    const found: { id: number; at: number }[] = [];
    for (let i = 0; i < this.managers.length; i++) {
      const name = this.managers[i].name;
      if (this.dead.has(name)) continue;
      const at = text.search(new RegExp(`\\b${name}\\b`));
      if (at >= 0) found.push({ id: i, at });
    }
    return found.sort((a, b) => a.at - b.at).slice(0, 2).map(f => f.id);
  }

  // ---- event intake (from the host's bus glue) ----

  event(ev: Ev) {
    if (ev.kind === 'death') {
      const m = this.managers.find(x => ev.text.includes(x.name) && !this.dead.has(x.name));
      if (m) this.dead.set(m.name, 15 - this.dead.size - 1);
      // the ceremony IS the coverage: killcam + obit card retell this death,
      // and everything buffered before it is ancient news by the time the
      // card closes. Deaths never reach the banter buffer — after the
      // ceremony the booth moves forward, not back.
      this.buffer = [];
      return;
    }
    if (ev.kind === 'rise') {
      const m = this.managers.find(x => ev.text.includes(x.name));
      if (m) this.risen.add(m.name);
    }
    this.buffer.push(ev);
    if (this.buffer.length > 14) this.buffer.shift();
    // the Township weighs in on the big beats — instant, cached, always on
    // message. World-event PA rides its card via the ShowRunner instead.
    if (ev.kind === 'start' || ev.kind === 'siren') void this.paImmediate(ev.kind);
    // big untagged beats shouldn't wait out the full banter gap
    if (ev.kind === 'siren' || ev.kind === 'winner') this.lastBanterAt = 0;
  }

  // periodic pump — present-tense banter, written only when the air is open
  // (nothing scheduled still talking, no card up, no eulogy in flight), against
  // a tableau read straight off the live game. The fast render lane plus the
  // broadcast delay means it airs exactly over what it describes.
  tick() {
    if (this.busy > 0 || this.eulogies > 0) return;
    if (this.deps.cardOpen()) return;
    const now = this.deps.streamNow();
    if (now < this.lastAirEnd + 1500) return;      // someone is still talking
    const gap = this.buffer.length ? BANTER_GAP_MS : BANTER_GAP_MS * 2;
    if (now - this.lastBanterAt < gap) return;
    const state = this.deps.state();
    // present-tense action beats age badly — a "getting swarmed" from 40s ago
    // reads as live. Old hot/knockdown items fall out; the rest is context.
    const events = this.buffer.splice(0).filter(e =>
      (e.kind !== 'hot' && e.kind !== 'knockdown') || state.simSec - e.simSec <= 25);
    this.lastBanterAt = now;
    void this.banter(events, state);
  }

  // ---- generation ----

  private stateBlock(): string {
    const now = this.deps.streamNow();
    const alive = this.managers.filter(m => !this.dead.has(m.name)).map(m => m.name);
    const zombies = [...this.risen].map(n => '☠ ' + n);
    const neglected = alive.filter(n => now - (this.lastMention.get(n) ?? 0) > MENTION_STALE_MS);
    return `ALIVE (${alive.length}): ${alive.join(', ') || 'none'}\n`
      + `RISEN AS ZOMBIES: ${zombies.join(', ') || 'none yet'}\n`
      + `PICKS LOCKED: ${[...this.dead.entries()].map(([n, p]) => `${n}=pick ${p}`).join(', ') || 'none yet'}`
      + (neglected.length ? `\nFAIRNESS NOTE — not mentioned lately: ${neglected.join(', ')}` : '');
  }

  private noteMentions(lines: Line[]) {
    for (const L of lines) {
      for (const m of this.managers) {
        if (L.t.toUpperCase().includes(m.name)) this.lastMention.set(m.name, this.deps.streamNow());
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

  // instant untagged PA (match start, final siren)
  private async paImmediate(kind: string) {
    const t = pick(PA[kind] ?? PA.breach);
    const a = await speak('pa', t, this.deps.log, true) ?? undefined;
    this.schedule([{ s: 'pa', t, a }], Math.max(this.deps.streamNow() + 200, this.lastAirEnd));
  }

  // card-lead PA for a world event — returned to the ShowRunner, not sent
  async paFor(kind: string): Promise<Line> {
    const t = pick(PA[kind] ?? PA.breach);
    const a = await speak('pa', t, this.deps.log, true) ?? undefined;
    return { s: 'pa', t, a };
  }

  private async banter(events: Ev[], now: NowState) {
    const seq = this.cutSeq;
    const user = `LIVE PLAY-BY-PLAY. The air is open. Sim clock ${mmss(now.simSec)}, `
      + `${now.alive} alive, ${now.horde} walkers.\n`
      + `RIGHT NOW ON SCREEN (most interesting first):\n${now.tableau}\n`
      + `${this.stateBlock()}\n`
      + (events.length
        ? `\nSINCE LAST SEGMENT (already happened — past tense if mentioned):\n`
          + events.map(e => `- [${mmss(e.simSec)}] ${e.text}`).join('\n') + '\n'
        : '\n(quiet stretch — no new incidents)\n')
      + `\nYou are live NOW. Lead with what is on screen this second, present tense. `
      + `Recent happenings get past tense, and only if they earn it. A quiet stretch `
      + `gets one line of color or lore, not manufactured panic. 1-2 lines total. `
      + `Usually ONE voice carries a segment — vary who leads. If you write two lines, `
      + `the second answers the first, never a second take on the same subject.`;
    const authored = this.deps.streamNow();
    try {
      const lines = await this.gen(user, 300);
      await voiceLines(lines, this.deps.log, false, true);   // fast lane
      // a cutaway or a death beat this render to the air — it's old news
      if (seq !== this.cutSeq) { this.deps.log('banter superseded by cutaway — dropped'); return; }
      if (this.eulogies > 0) { this.deps.log('banter dropped — a death intervened'); return; }
      if (this.deps.cardOpen()) { this.deps.log('banter dropped — a card owns the air'); return; }
      // air it over the moment it was written about (the delay buffer absorbs
      // the render time); never earlier than the current air tail
      const startAt = Math.max(authored + 400, this.lastAirEnd, this.deps.streamNow());
      // if the air tail pushed it well past its subject, the tableau it
      // describes is gone — drop it and let a fresh read come sooner
      if (startAt - authored > 6000) {
        this.deps.log('banter went stale waiting for air — dropped');
        this.lastBanterAt = this.deps.streamNow() - BANTER_GAP_MS + 8000;
        return;
      }
      this.schedule(lines, startAt, { who: this.whoFor(lines), retractable: true });
    } catch (err) {
      this.deps.log(`banter failed (${err}), using canned line`);
      if (seq !== this.cutSeq || this.eulogies > 0 || this.deps.cardOpen()) return;
      const lines = await voiceLines(pick(CANNED_BANTER).map(L => ({ ...L })), this.deps.log, false, true);
      this.schedule(lines, Math.max(authored + 400, this.lastAirEnd, this.deps.streamNow()),
        { retractable: true });
    }
  }

  // breaking action: schedule an instant cached stinger AT the beat (cut:true
  // = the renderer stops any banter mid-word, or skips the stinger entirely if
  // nothing was playing), then the LLM's live call right behind it.
  async cutaway(beat: { text: string; streamAt: number; agent: { id: number } }, ev: Ev) {
    const now = this.deps.streamNow();
    if (now - this.lastCutAt < CUT_GAP_MS || this.eulogies > 0) {
      // too soon to cut again — let the regular banter pick it up
      this.buffer.push(ev);
      if (this.buffer.length > 14) this.buffer.shift();
      return;
    }
    this.lastCutAt = now;
    this.lastBanterAt = now;   // ambient chatter yields after a cut
    this.cutSeq++;
    // banter queued to start after the beat is off-topic by definition now
    this.retract(beat.streamAt, 'a cutaway owns the air');
    const who = [beat.agent.id];
    const st = pick(STINGERS);
    const sa = await speak(st.s, st.t, this.deps.log, true) ?? undefined;
    const stLine: Line = { ...st, a: sa };
    const callAt = this.schedule([stLine], beat.streamAt, { hot: true, stinger: true, cut: true, who });
    // the hot lane: one line, fast model, Flash TTS, short leash
    const user = `CUTAWAY. You just cut yourselves off mid-sentence because THIS is happening right now, live:\n`
      + `${ev.text}\nSim clock ${mmss(ev.simSec)}, ${ev.alive} alive, ${ev.horde} walkers.\n${this.stateBlock()}\n\n`
      + `Call the live action, urgent, present tense — it is unfolding as you speak. `
      + `Call what is on screen; only reach for lore you are CERTAIN of — never invent `
      + `relationships or history under pressure. Exactly 1 line: brick. Under 30 words.`;
    try {
      const lines = await this.gen(user, 120, ['brick'], HOT_MODEL, 15000);
      await voiceLines(lines, this.deps.log, true, true);
      // the beat led straight to a kill — the obit card owns the air now
      if (this.eulogies > 0) { this.deps.log('cutaway call dropped — a death intervened'); return; }
      if (this.deps.streamNow() - beat.streamAt > CUT_STALE_MS) { this.cutFizzled(ev, 'went stale in render'); return; }
      this.schedule(lines, Math.max(callAt, this.deps.streamNow()), { hot: true, who });
    } catch (err) {
      this.deps.log(`cutaway call failed (${err}) — speaking the raw event`);
      if (this.eulogies > 0) return;
      if (this.deps.streamNow() - beat.streamAt > CUT_STALE_MS) { this.cutFizzled(ev, 'failed too late to replace'); return; }
      const lines = await voiceLines([{ s: 'brick' as Speaker, t: ev.text }], this.deps.log, true, true);
      this.schedule(lines, Math.max(callAt, this.deps.streamNow()), { hot: true, who });
    }
  }

  // a cutaway whose call rendered too slowly would air as tape delay — a
  // "happening RIGHT NOW" line seconds after its moment, with the camera
  // dragged back to an old subject. Drop it, hand the news to banter (which
  // speaks in past tense), and don't burn the full cut gap on a fizzle.
  private cutFizzled(ev: Ev, why: string) {
    this.deps.log(`cutaway call ${why} — dropped, banter carries it`);
    this.buffer.push(ev);
    if (this.buffer.length > 14) this.buffer.shift();
    const now = this.deps.streamNow();
    this.lastCutAt = now - CUT_GAP_MS + 15000;
    this.lastBanterAt = Math.min(this.lastBanterAt, now - BANTER_GAP_MS + 8000);
  }

  // world-event reaction: returned to the ShowRunner to ride the amber card
  async reactTagged(ev: Ev): Promise<Line[]> {
    // no duet obligation: most events get one voice; sometimes an exchange
    // where the second line answers the first, not the event
    const roll = Math.random();
    const ask = roll < 0.35
      ? `React to THIS event. Exactly 1 line: brick. Howie sits this one out.`
      : roll < 0.6
      ? `React to THIS event. Exactly 1 line: howie. Brick sits this one out.`
      : `React to THIS event — exactly 2 lines. One voice calls it; the OTHER responds to that `
        + `line, not to the event. Either voice may lead.`;
    const user = `WORLD EVENT just hit at ${mmss(ev.simSec)} (${ev.alive} alive, ${ev.horde} walkers):\n`
      + `${ev.text}\n${this.stateBlock()}\n\nThe emergency PA has already made its announcement over the card. ${ask}`;
    try {
      const lines = await this.gen(user, 300);
      return await voiceLines(lines, this.deps.log, true);
    } catch (err) {
      this.deps.log(`event reaction failed (${err})`);
      return voiceLines([
        { s: 'brick' as Speaker, t: 'The town itself is turning on them now, folks.' },
        { s: 'howie' as Speaker, t: 'I love this game, Brick.' },
      ], this.deps.log, true);
    }
  }

  // eulogy for the obit card — returned to the ShowRunner, which computes the
  // card hold from the audio durations. Banter holds while one is in flight.
  async eulogy(req: EulogyReq): Promise<Line[]> {
    const stats = [`survived ${mmss(req.simSec)}`, `${req.zKills} walker kills`, `${req.kills} PvP kills`,
      req.weapon !== 'fists' ? `died holding the ${req.weapon}` : 'died empty-handed'].join(', ');
    // not every death is a two-man job. Marquee deaths (first blood, PvP,
    // the final four, a manager who racked up kills) get the full ceremony;
    // mid-pack horde deaths usually get mort plus ONE voice — variety, and
    // when both talk, the second reacts to the first, not to the death again.
    const marquee = req.elimNo === 1 || req.elimNo >= 11
      || req.cause === 'revenge' || req.cause === 'finished' || req.kills >= 2;
    const roll = Math.random();
    const shape: 'full' | 'brick' | 'howie' =
      marquee ? 'full' : roll < 0.45 ? 'brick' : roll < 0.8 ? 'howie' : 'full';
    const mortLine = `mort — the In Memoriam narrator. One devastating, funeral-solemn sentence about the fallen. `
      + `Dry as a headstone. Use their real lore or how they died. Under 20 words.`;
    const ask = shape === 'full'
      ? `Exactly 4 lines, in order:\n1. ${mortLine}\n`
        + `2. brick — solemn sportscaster obituary, cite the night's stats.\n`
        + `3. howie — the roast. React to what Brick JUST SAID — don't re-describe the death. Lore is the ammunition.\n`
        + `4. brick — button it with the draft-pick stakes.`
      : shape === 'brick'
      ? `Exactly 2 lines, in order (Howie sits this one out):\n1. ${mortLine}\n`
        + `2. brick — the sportscaster obituary in one breath: the stat that stings, then the pick-№ stakes.`
      : `Exactly 2 lines, in order (Brick sits this one out):\n1. ${mortLine}\n`
        + `2. howie — the roast, one line, lore as ammunition; the pick-№ stakes land as the punchline.`;
    const user = `ELIMINATION CEREMONY. The sim is frozen on the obituary card. Deliver the eulogy.\n`
      + `DEAD: ${req.name} — cause: ${req.cause}${req.byLabel ? ` (by ${req.byLabel})` : ''}\n`
      + `Elimination №${req.elimNo} of 14 → pick №${req.pickNo} LOCKED. Stats: ${stats}.\n`
      + `${this.stateBlock()}\n\n${ask}`;
    this.eulogies++;
    try {
      const lines = await this.gen(user, shape === 'full' ? 400 : 260, ['mort', 'brick', 'howie']);
      return await voiceLines(lines, this.deps.log, true);
    } catch (err) {
      this.deps.log(`eulogy failed (${err}), using canned`);
      const lines = pick(CANNED_EULOGY[req.cause] ?? CANNED_EULOGY.horde)
        .map(L => ({ ...L, t: L.t.replaceAll('NAME', req.name) }));
      return await voiceLines(lines, this.deps.log, true);
    } finally {
      this.eulogies--;
    }
  }

  // ---- the postgame ----

  // The champion beat. ONE generation produces both the press-conference quote
  // (card chrome, in the winner's own voice) and the booth's call, so Howie can
  // answer the quote instead of talking past it. The host kicks this off at the
  // LAST death, not at gameover — the final memorial card is 20-40s of cover, so
  // it's warm by the time the hero lap ends and the champion card opens.
  async champion(req: ChampReq): Promise<{ quote: string; lines: Line[] }> {
    const stats = [`survived ${mmss(req.simSec)}`, `${req.zKills} walker kills`, `${req.kills} PvP kills`,
      req.weapon !== 'fists' ? `finished holding the ${req.weapon}` : 'finished empty-handed'].join(', ');
    const user = `THE CHAMPION. The outbreak is over. ${req.name} `
      + (req.allDead
        ? `did NOT survive — nobody did — but they fell LAST, which takes pick №1 all the same.`
        : `is the last one standing and takes pick №1.`)
      + `\nStats: ${stats}.`
      + (req.tag ? `\nTheir epithet: ${req.tag}.` : '')
      + (req.lore ? `\nCareer line: ${req.lore}.` : '')
      + `\n${this.stateBlock()}\n\n`
      + `Output a JSON OBJECT (not an array) with exactly two keys:\n`
      + `"quote" — the championship press-conference line, written as ${req.name} THEMSELVES, `
      + `first person, into a bank of microphones. Insufferable, built on their real lore. `
      + `Under 22 words. It is PRINTED on the card — no audio tags, no stage directions.\n`
      + `"lines" — exactly 2 lines, in order: 1. brick — the call: they took the whole thing, `
      + `pick №1 is theirs, cite a stat from tonight. 2. howie — the needle, answering the QUOTE `
      + `above rather than re-describing the win. Lore is the ammunition.\n`
      + `Shape: {"quote":"...","lines":[{"s":"brick","t":"..."},{"s":"howie","t":"..."}]}`;
    this.busy++;
    try {
      const obj = extractJson(await complete(SYSTEM, user, 400, 25000)) as { quote?: unknown; lines?: unknown };
      const quote = typeof obj.quote === 'string' ? cleanQuote(obj.quote) : '';
      const lines = (Array.isArray(obj.lines) ? obj.lines as Line[] : [])
        .filter(L => !!L && (L.s === 'brick' || L.s === 'howie') && typeof L.t === 'string')
        .map(L => ({ s: L.s, t: L.t.slice(0, 260) }));
      if (!quote || !lines.length) throw new Error('no quote or no lines');
      this.noteMentions(lines);
      return { quote, lines: await voiceLines(lines, this.deps.log, true) };
    } catch (err) {
      this.deps.log(`champion failed (${err}), using canned`);
      const c = pick(CANNED_CHAMP);
      const lines = c.lines.map(L => ({ ...L, t: L.t.replaceAll('NAME', req.name) }));
      return { quote: c.quote, lines: await voiceLines(lines, this.deps.log, true) };
    } finally {
      this.busy--;
    }
  }

  // THE BOOK OF THE NIGHT — the betting layer's payoff, called like a second
  // scoreboard. The store's on-air mention is the scripted PA that leads this
  // card; the booth is told to stay off the subject so it can't invent a
  // qualification it has no way to know.
  async bookBoard(req: BookBoardReq): Promise<Line[]> {
    const board = req.rows.map((r, i) =>
      `${i + 1}. ${r.name} — ${r.balance} brains (${r.delta >= 0 ? '+' : ''}${r.delta} on the night)`).join('\n');
    const user = `THE BOOK OF THE NIGHT. The outbreak is over and every market has settled. `
      + `The final board is on screen — everyone started the night with 100 brains:\n${board}\n`
      + (req.bigWin ? `Biggest cash: ${req.bigWin}.\n` : '')
      + (req.worstBeat ? `Worst beat: ${req.worstBeat}.\n` : '')
      + `\nThe Township PA has already announced that the ledger is closed. Call the betting `
      + `results like the night's other scoreboard: who cleaned up, who set money on fire. `
      + `Name the worst beat. Say NOTHING about who qualified for anything, how many did, or `
      + `what brains can be spent on — you do not have that information. `
      + `Exactly 2 lines: howie leads, brick answers.`;
    try {
      return await voiceLines(await this.gen(user, 300), this.deps.log, true);
    } catch (err) {
      this.deps.log(`book board failed (${err}), using canned`);
      return voiceLines(CANNED_BOOK.map(L => ({ ...L })), this.deps.log, true);
    }
  }

  // THE ORDER IS SET — the last card of the night, and the only artifact of
  // this whole broadcast the league actually keeps. Mort closes the book on the
  // thirteen, Brick signs it off.
  async orderRoll(req: OrderReq): Promise<Line[]> {
    const board = req.picks.map(p => `pick ${p.pick}: ${p.name}`).join(', ');
    const user = `THE ORDER IS SET. The finished draft board is on screen — this is what the `
      + `entire night was for:\n${board}\n${req.winner} takes pick №1`
      + (req.allDead ? ` (they fell last; nobody survived).` : ` (last one standing).`)
      + `\n\nExactly 2 lines, in order:\n`
      + `1. mort — the In Memoriam narrator closing the book on the thirteen. Funeral-solemn, `
      + `one sentence, under 22 words. He is reading a list of names, not making a joke.\n`
      + `2. brick — sign the broadcast off: the order is final, the draft is coming, and `
      + `somebody has to live with picking last.`;
    try {
      return await voiceLines(await this.gen(user, 300, ['mort', 'brick']), this.deps.log, true);
    } catch (err) {
      this.deps.log(`order roll failed (${err}), using canned`);
      return voiceLines(CANNED_ORDER.map(L => ({ ...L })), this.deps.log, true);
    }
  }

  // pregame hype tapes: one call, all 14 tapes, returned for the ShowRunner's
  // hype cards. Pre-generated tapes (scripts/audio/pregen-broadcast.mjs) play
  // instantly and free — audio comes straight out of the disk cache.
  async hype(): Promise<Tape[]> {
    try {
      const tapes = JSON.parse(readFileSync(TAPES_FILE, 'utf8')) as Tape[];
      const names = new Set(this.managers.map(m => m.name));
      if (tapes.length === this.managers.length && tapes.every(t => names.has(t.name))) {
        this.busy++;
        try {
          await Promise.all(tapes.map(t => voiceLines(t.lines, this.deps.log)));
          this.deps.log(`hype tapes served from ${TAPES_FILE}`);
          return tapes;
        } finally { this.busy--; }
      }
      this.deps.log('hype-tapes.json roster mismatch — regenerating live');
    } catch { /* no pre-generated tapes — generate live */ }
    try {
      this.busy++;
      // 14 tapes is the biggest generation of the night — give it real time
      const raw = await complete(SYSTEM, hypePrompt(this.managers), 4000, 120000);
      const arr = extractJson(raw);
      if (!Array.isArray(arr)) throw new Error('not an array');
      const tapes = (arr as Tape[]).filter(t => t && typeof t.name === 'string' && Array.isArray(t.lines));
      if (!tapes.length) throw new Error('no tapes');
      for (const t of tapes) this.noteMentions(t.lines);
      await Promise.all(tapes.map(t => voiceLines(t.lines, this.deps.log)));
      this.deps.log(`hype tapes generated for ${tapes.length} managers`);
      return tapes;
    } catch (err) {
      this.deps.log(`hype failed (${err}), using canned`);
      const tapes = this.managers.map(m => ({
        name: m.name,
        lines: [
          { s: 'hype' as Speaker, t: `${m.name}! Aggression ${m.agg}! Luck ${m.lck}! One township stands between this man and pick number one!` },
          { s: 'howie' as Speaker, t: `Cowardice ${m.cwd}, Brick. I’ve made my prediction and it’s not kind.` },
        ],
      }));
      await Promise.all(tapes.map(t => voiceLines(t.lines, this.deps.log)));
      return tapes;
    } finally {
      this.busy--;
    }
  }
}
