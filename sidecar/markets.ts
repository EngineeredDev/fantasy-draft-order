// The bookmaker: builds the pre-event slate from Monte Carlo probabilities
// (data/odds.json), auto-opens live markets off sim events with pacing caps,
// enforces stream-time locks, and settles everything through the Book ledger.
//
// Timing model: a market is a broadcast artifact. It opens stamped at stream
// S, locks at S+window, and only events with stream > locksAt count toward
// resolution — every viewer, phone or OBS, gets the identical betting window
// on their own delayed clock, and a result can never air before the lock.
// Bets from high-delay clients are accepted until THEIR render clock hits the
// lock (viewerStream = live − delay), even if the live edge already knows the
// outcome — those late slips settle individually against the recorded result.
import { readFileSync, existsSync } from 'node:fs';
import type { Game } from '../src/sim/game.ts';
import type { SimEvent } from '../src/sim/events.ts';
import type {
  BankEntry, MarketOption, MarketState, ServerMsg, ShowEvent,
} from '../src/sim/protocol.ts';
import { Book, LIVE_BONUS, MIN_STAKE, STASH_BRAINS, START_BRAINS } from './book.ts';

const MARGIN = 0.85;                  // house edge on fair odds
const GLOBAL_GAP_MS = 90_000;         // stream ms between live market opens
const OPENING_BREATHER_MS = 60_000;   // sim ms of outbreak before the book opens — no bet on the cold open
const MAX_CLIENT_DELAY = 45_000;      // server clamp on join delays (protocol invariant)

const clampOdds = (x: number) => Math.max(1.05, Math.min(30, x));
const offered = (p: number) => Math.round(clampOdds(MARGIN / Math.max(p, 0.02)) * 10) / 10;

interface OddsFile {
  runs: number;
  managers: string[];
  winner: number[]; firstOut: number[];
  pos: number[][];
  lines: { name: string; line: number; overP: number }[];
  pairs: { a: string; b: string; aOutlivesP: number }[];
  props: Record<string, number>;
}

// ---------- live market internals ----------

// The book prefers quick-twitch bets ("run or pass"): frenzy and next-grab
// resolve inside a minute or two, and every slow watch carries a deadline so
// no market hogs the one-at-a-time slot while the next one waits.
type LiveKind = 'next-out' | 'death-watch' | 'kill-counter' | 'pact-watch'
              | 'supply-sprint' | 'blackout' | 'revenge-watch'
              | 'frenzy' | 'next-grab';

interface LiveMarket {
  m: MarketState;
  kind: LiveKind;
  subject?: number;                 // agent id the market is about
  pair?: [number, number];          // pact-watch
  crateIds?: Set<number>;           // supply-sprint
  goal?: number; n?: number;        // kill-counter
  zName?: string;                   // revenge-watch
  until?: number;                   // resolution deadline (stream ms)
  outcome?: string;                 // recorded at resolution for late slips
}

const ROASTS = [
  '{L} lit {amt} brains on fire. The house thanks you.',
  '{L} bet {amt} on the wrong horse. The horse was a walker.',
  'Tough beat for {L} — {amt} brains, gone by sunrise.',
  '{W} eats. {amt} brains richer and insufferable about it.',
  '{W} called it from the cheap seats — +{amt}.',
  'The book pays {W} +{amt}. Someone check the tapes.',
];

export interface BookmakerDeps {
  game: Game;
  book: Book;
  mgrs: string[];
  streamNow: () => number;
  send: (msg: ServerMsg) => void;   // broadcast + msgLog
  isPregame: () => boolean;
  isLobby: () => boolean;
  log: (msg: string) => void;
}

export class Bookmaker {
  private pre: MarketState[] = [];
  private live: LiveMarket[] = [];  // this match, newest last
  private matchId: number | null = null;
  private lastOpenAt = -1e9;
  private lastByKind = new Map<LiveKind, number>();
  private liveSeq = 0;
  private deathsSeen = 0;
  private recentZkills = new Map<number, number[]>();
  private hordeKills: number[] = [];   // stream times of ALL walker kills (frenzy trigger)
  private roastSeq = 0;

  private deps: BookmakerDeps;

  constructor(deps: BookmakerDeps) {
    this.deps = deps;
    this.pre = this.buildPreMarkets();
  }

  // ---------- the pre-event slate ----------

  private odds(): OddsFile | null {
    const file = 'data/odds.json';
    if (!existsSync(file)) return null;
    try { return JSON.parse(readFileSync(file, 'utf8')) as OddsFile; }
    catch { return null; }
  }

  private idx(name: string): number {
    const i = this.deps.mgrs.indexOf(name);
    if (i < 0) throw new Error(`bookmaker: unknown manager ${name}`);
    return i;
  }

  private fieldOptions(ps: number[]): MarketOption[] {
    return this.deps.mgrs.map((name, i) => ({ id: String(i), label: name, odds: offered(ps[i] ?? 1 / 14) }));
  }

  private yesNo(pYes: number, yes = 'YES', no = 'NO'): MarketOption[] {
    return [
      { id: 'y', label: yes, odds: offered(pYes) },
      { id: 'n', label: no, odds: offered(1 - pYes) },
    ];
  }

  private buildPreMarkets(): MarketState[] {
    const o = this.odds();
    const flat = () => this.deps.mgrs.map(() => 1 / 14);
    const P = (k: string, dflt: number) => o?.props[k] ?? dflt;
    const pairP = (a: string, b: string, dflt = 0.5) =>
      o?.pairs.find(p => p.a === a && p.b === b)?.aOutlivesP ?? dflt;

    const base = { kind: 'pre' as const, opensAt: 0, locksAt: null, status: 'open' as const };
    const M: MarketState[] = [
      { ...base, id: 'p-podium1', group: 'podium', title: '🥇 LAST BITE STANDING',
        q: 'Who wins the whole thing?', options: this.fieldOptions(o?.winner ?? flat()) },
      { ...base, id: 'p-blood', group: 'podium', title: '🩸 FIRST BLOOD',
        q: 'Who dies first?', options: this.fieldOptions(o?.firstOut ?? flat()) },
      { ...base, id: 'p-feud', group: 'props', title: 'FAMILY FEUD',
        q: 'Father vs son. Dad leads the series 9–7; the kid has three rings to his none. Who lasts longer tonight?',
        options: [
          { id: String(this.idx('BIG HUT')), label: 'BIG HUT', odds: offered(pairP('BIG HUT', 'ADAM')) },
          { id: String(this.idx('ADAM')), label: 'ADAM', odds: offered(1 - pairP('BIG HUT', 'ADAM')) },
        ] },
      // rivalry blurbs come straight from the 14-season record book
      ...([
        ['JOE', 'MATT', 'JOE owns this one 12–4 lifetime. Who lasts longer tonight?'],
        ['ERIC', 'MARTIN', 'ERIC is 12–1 against MARTIN. Twelve and one. Who lasts longer tonight?'],
        ['STEVE', 'JOE', 'JOE has beaten STEVE 13 times in 15 tries. Who lasts longer tonight?'],
      ] as const).map(([a, b, q]) => ({
        ...base, id: `p-bb-${a.toLowerCase()}${b.toLowerCase()}`, group: 'props' as const,
        title: 'BAD BLOOD', q,
        options: [
          { id: String(this.idx(a)), label: a, odds: offered(pairP(a, b)) },
          { id: String(this.idx(b)), label: b, odds: offered(1 - pairP(a, b)) },
        ] })),
      { ...base, id: 'p-italy', group: 'props', title: 'THE ITALY BOYS',
        q: 'MARTIN and NIZ both finish top half (7th or better)?',
        options: this.yesNo(P('italyBothTopHalf', 0.25)) },
      { ...base, id: 'p-revenge', group: 'props', title: 'REVENGE FROM THE GRAVE',
        q: 'Turned managers hunt their old friends. Does one of them actually finish the job tonight?',
        options: this.yesNo(P('revengeKill', 0.5)) },
      { ...base, id: 'p-pacifist', group: 'props', title: 'PACIFIST RUN',
        q: 'Does anyone crack the top 5 without a single kill?',
        options: this.yesNo(P('pacifistTop5', 0.2)) },
      { ...base, id: 'p-jarjar', group: 'props', title: 'THE JAR JAR LINE',
        q: 'MARTIN first out?',
        options: this.yesNo(P('jarjar', 1 / 14)) },
      { ...base, id: 'p-donation', group: 'props', title: 'THE ANNUAL DONATION',
        q: 'JON among the first three out?',
        options: this.yesNo(P('jonBottom3', 3 / 14)) },
      ...this.deps.mgrs.map((name, i) => {
        const L = o?.lines[i] ?? { line: 7.5, overP: 0.5 };
        return { ...base, id: `p-num-${i}`, group: 'personal' as const, forIdx: i,
          title: 'YOUR NUMBER', q: `${name}: your finishing position, over or under ${L.line}? (1st = winner)`,
          options: [
            { id: 'u', label: `UNDER ${L.line}`, odds: offered(1 - L.overP) },
            { id: 'o', label: `OVER ${L.line}`, odds: offered(L.overP) },
          ] };
      }),
    ];
    // overlay persisted settlement state (server restarts mid-window)
    for (const m of M) {
      const done = this.deps.book.settledOutcome(m.id);
      if (done !== null) { m.status = 'settled'; m.outcome = done; }
    }
    if (!o) this.deps.log('bookmaker: data/odds.json missing — slate priced flat (run npm run odds:sim)');
    return M;
  }

  // ---------- state exposure ----------

  marketsForState(): MarketState[] {
    return [...this.pre, ...this.live.map(L => L.m)];
  }

  findMarket(id: string): MarketState | null {
    return this.pre.find(m => m.id === id) ?? this.live.find(L => L.m.id === id)?.m ?? null;
  }

  // What the night did to the book — read by the postgame BOOK OF THE NIGHT
  // card, so call it only after gameover has settled everything. "The night"
  // is measured against the 100 brains everyone started with, the same number
  // the store gate is drawn at, so the column on screen and the rule people
  // were playing to are the same number. Only managers who actually put a
  // brain down make the board (same rule as the companion's standings).
  nightBoard(): {
    rows: { i: number; balance: number; delta: number }[];
    bigWin: { i: number; amt: number; title: string } | null;
    worstBeat: { i: number; amt: number; title: string } | null;
    cleared: number;
  } {
    const n = this.deps.mgrs.length;
    const bal = this.deps.book.balances(n);
    const played = this.deps.book.hasBet(n);
    const rows = bal.map((b, i) => ({ i, balance: b, delta: b - START_BRAINS }))
      .filter(r => played[r.i])
      .sort((a, b) => b.balance - a.balance || a.i - b.i);
    let bigWin: { i: number; amt: number; title: string } | null = null;
    let worstBeat: { i: number; amt: number; title: string } | null = null;
    for (const b of this.deps.book.allBets()) {
      // findMarket only knows THIS match's live markets, so slips left in the
      // book file by an earlier match drop out here on their own
      const m = this.findMarket(b.mkt);
      if (!m || m.status !== 'settled' || !m.outcome) continue;
      if (b.opt === m.outcome) {
        const amt = Math.round(b.stake * b.odds) - b.stake;      // profit, not return
        if (!bigWin || amt > bigWin.amt) bigWin = { i: b.mgr, amt, title: m.title };
      } else if (!worstBeat || b.stake > worstBeat.amt) {
        worstBeat = { i: b.mgr, amt: b.stake, title: m.title };
      }
    }
    // never goes on air (Matt, 2026-07-25: announce the store, no numbers) —
    // this is the producer's own readout in the server log
    return { rows, bigWin, worstBeat, cleared: this.deps.book.eligible(n).filter(Boolean).length };
  }

  // ---------- match lifecycle ----------

  beginMatch() {
    this.matchId = this.deps.book.beginMatch();
    // a rollback may have reopened pre-markets settled by an abandoned match
    for (const m of this.pre) {
      const done = this.deps.book.settledOutcome(m.id);
      m.status = done !== null ? 'settled' : 'open';
      m.outcome = done;
    }
    this.deathsSeen = 0;
  }

  // pre-event conviction buys a live bankroll: everyone who played the slate
  // gets +50 the moment the show goes live. Tagged to the match, so a restart
  // claws it back and the next START grants it fresh. Called after the match's
  // first keyframe is cut — the bank msg must ride the replay or nobody's
  // delayed view ever airs the toast.
  liveBonus() {
    if (this.matchId === null) return;
    const entries = this.deps.book.preBettors()
      .map(i => this.deps.book.credit(i, LIVE_BONUS, 'bonus', this.matchId));
    if (!entries.length) return;
    this.deps.send({ t: 'bank', stream: this.deps.streamNow(), entries });
    this.deps.log(`book: live bankroll +${LIVE_BONUS} × ${entries.length} pre-bettors`);
  }

  completeMatch() {
    this.deps.book.completeMatch();
    this.matchId = null;
  }

  abandon() {
    this.deps.book.abandonOpenMatch();
    this.live = [];
    this.matchId = null;
  }

  // ---------- betting ----------

  placeBet(mgr: number, mktId: string, opt: string, stake: number, viewerStream: number):
      { ok: boolean; balance: number; err?: string } {
    const bal = () => this.deps.book.balance(mgr);
    const m = this.findMarket(mktId);
    if (!m) return { ok: false, balance: bal(), err: 'no such market' };
    const option = m.options.find(op => op.id === opt);
    if (!option) return { ok: false, balance: bal(), err: 'no such option' };
    // personal markets (YOUR NUMBER) belong to one manager alone
    if (m.forIdx !== undefined && m.forIdx !== mgr) {
      return { ok: false, balance: bal(), err: 'not your number' };
    }

    if (m.kind === 'pre') {
      // the pre-event slate locks the moment the show starts
      if (!this.deps.isLobby()) return { ok: false, balance: bal(), err: 'the slate is locked — show started' };
      if (m.status !== 'open') return { ok: false, balance: bal(), err: 'market settled' };
      const res = this.deps.book.placeBet(mgr, mktId, opt, stake, option.odds, null);
      if (!res.ok) return { ok: false, balance: bal(), err: res.err };
      this.deps.send({ t: 'bank', stream: this.deps.streamNow(), entries: [{ ...res.entry, opt }] });
      return { ok: true, balance: bal() };
    }

    // live: the bettor's own render clock must still be before the lock
    const L = this.live.find(x => x.m.id === mktId)!;
    if (m.status === 'void') return { ok: false, balance: bal(), err: 'market voided' };
    if (viewerStream >= (m.locksAt ?? 0)) return { ok: false, balance: bal(), err: 'locked' };
    const res = this.deps.book.placeBet(mgr, mktId, opt, stake, option.odds, this.matchId);
    if (!res.ok) return { ok: false, balance: bal(), err: res.err };
    this.deps.send({ t: 'bank', stream: this.deps.streamNow(), entries: [{ ...res.entry, opt }] });
    // late slip on an already-resolved market (deep-delay viewer): settle it
    // solo against the recorded outcome — their result card airs later anyway
    if (m.status === 'settled' && L.outcome !== undefined) {
      if (opt === L.outcome) {
        const win = this.deps.book.credit(mgr, Math.round(stake * option.odds), 'win', this.matchId, mktId);
        this.deps.send({ t: 'bank', stream: this.deps.streamNow(), entries: [win] });
      }
      this.pity();
    }
    return { ok: true, balance: bal() };
  }

  // ---------- settlement plumbing ----------

  private pity() {
    const entries = this.deps.book.pityCheck(this.deps.mgrs.length);
    if (entries.length) {
      this.deps.send({ t: 'bank', stream: this.deps.streamNow(), entries });
      for (const e of entries) this.deps.log(`book: REANIMATED ${this.deps.mgrs[e.i]} (+${e.d})`);
    }
  }

  private roast(deltas: BankEntry[]): string | undefined {
    const winners = deltas.filter(e => e.why === 'win');
    // biggest loser = biggest stake among bets that did NOT win
    let L: { i: number; amt: number } | null = null;
    let W: { i: number; amt: number } | null = null;
    for (const w of winners) if (!W || w.d > W.amt) W = { i: w.i, amt: w.d };
    for (const b of this.losers) if (!L || b.stake > L.amt) L = { i: b.mgr, amt: b.stake };
    const t = ROASTS[this.roastSeq++ % ROASTS.length];
    if (t.includes('{L}') && L) return t.replace('{L}', this.deps.mgrs[L.i]).replace('{amt}', String(L.amt));
    if (t.includes('{W}') && W) return t.replace('{W}', this.deps.mgrs[W.i]).replace('{amt}', String(W.amt));
    if (L) return ROASTS[0].replace('{L}', this.deps.mgrs[L.i]).replace('{amt}', String(L.amt));
    if (W) return ROASTS[3].replace('{W}', this.deps.mgrs[W.i]).replace('{amt}', String(W.amt));
    return undefined;
  }

  private losers: { mgr: number; stake: number }[] = [];

  private settle(m: MarketState, outcome: string) {
    if (m.status !== 'open') return;
    if (this.matchId === null) return;
    this.losers = this.deps.book.betsOn(m.id).filter(b => b.opt !== outcome)
      .map(b => ({ mgr: b.mgr, stake: b.stake }));
    const deltas = this.deps.book.settleMarket(m.id, outcome, this.matchId, m.kind === 'pre');
    m.status = 'settled';
    m.outcome = outcome;
    const label = m.options.find(o => o.id === outcome)?.label ?? outcome;
    this.deps.send({
      t: 'market-result', stream: this.deps.streamNow(), id: m.id,
      outcome, deltas, roast: this.roast(deltas),
    });
    this.deps.log(`book: ${m.id} → ${label} (${deltas.length} winners, ${this.losers.length} busted)`);
    this.pity();
  }

  private voidMarket(m: MarketState, why: string) {
    if (m.status !== 'open') return;
    const deltas = this.deps.book.voidMarket(m.id, this.matchId);
    m.status = 'void';
    m.outcome = null;
    this.deps.send({
      t: 'market-result', stream: this.deps.streamNow(), id: m.id,
      outcome: 'void', deltas, roast: why,
    });
    this.deps.log(`book: ${m.id} VOID — ${why}`);
  }

  voidCurrent(): boolean {
    const cur = this.current();
    if (!cur) return false;
    this.voidMarket(cur.m, 'PULLED BY THE COMMISSIONER’S OFFICE — all stakes refunded');
    return true;
  }

  // ---------- live market triggers ----------

  private current(): LiveMarket | null {
    const last = this.live[this.live.length - 1];
    return last && last.m.status === 'open' ? last : null;
  }

  private canOpen(kind: LiveKind, cooldownMs: number): boolean {
    if (this.matchId === null || this.deps.isPregame() || this.deps.game.ended) return false;
    // sim time, not stream: hype tapes mustn't eat the breather, and card
    // freezes only ever stretch it
    if (this.deps.game.simNow < OPENING_BREATHER_MS) return false;
    if (this.current()) return false;                       // one at a time
    const now = this.deps.streamNow();
    if (now - this.lastOpenAt < GLOBAL_GAP_MS) return false;
    if (now - (this.lastByKind.get(kind) ?? -1e9) < cooldownMs) return false;
    if (this.deps.game.livingSurvivors().length < 3) return false;
    return true;
  }

  private open(kind: LiveKind, window: number, m: Omit<MarketState, 'id' | 'kind' | 'opensAt' | 'locksAt' | 'status'>,
               extra: Partial<LiveMarket> = {}) {
    const now = this.deps.streamNow();
    const state: MarketState = {
      ...m, id: `L${this.matchId}-${++this.liveSeq}`, kind: 'live',
      opensAt: now, locksAt: now + window, status: 'open',
    };
    const L: LiveMarket = { m: state, kind, ...extra };
    this.live.push(L);
    if (this.live.length > 6) this.live.splice(0, this.live.length - 6);  // keyframe hygiene
    this.lastOpenAt = now;
    this.lastByKind.set(kind, now);
    this.deps.send({ t: 'market', stream: now, m: state });
    this.deps.log(`book: LIVE ${kind} — "${state.q}" locks in ${window / 1000}s`);
  }

  private name(i: number) { return this.deps.mgrs[i]; }

  private aliveByHp(): { id: number; hp: number }[] {
    return this.deps.game.livingSurvivors()
      .map(a => ({ id: a.id, hp: a.hp })).sort((x, y) => x.hp - y.hp);
  }

  // ---------- event intake ----------

  onShowEvent(e: ShowEvent) {
    // between ceremonies is prime betting real estate: the obit just closed,
    // everyone is looking at the board — open the NEXT OUT book
    if (e.t === 'card-close' && e.tag.startsWith('obit-') && this.canOpen('next-out', 150_000)) {
      const weak = this.aliveByHp().slice(0, 3);
      if (weak.length < 3) return;
      const total = weak.reduce((s, w) => s + (110 - w.hp), 0);
      this.open('next-out', 40_000, {
        title: 'NEXT OUT', q: 'Who is the next manager eliminated? (counts from lock)',
        options: [
          ...weak.map(w => ({ id: String(w.id), label: this.name(w.id),
            odds: offered((110 - w.hp) / total * 0.75) })),
          { id: 'f', label: 'THE FIELD', odds: offered(0.25) },
        ],
      });
    }
    if (e.t === 'hot' && e.kind === 'mauled' && this.canOpen('death-watch', 180_000)) {
      const a = this.deps.game.agents[e.id];
      if (!a || a.state === 'dead' || a.hp > 35) return;
      const pDie = Math.min(0.75, 0.3 + (35 - a.hp) * 0.01);
      this.open('death-watch', 30_000, {
        title: 'DEATH WATCH', q: `${this.name(e.id)} is getting eaten alive — do they survive the next 90 seconds?`,
        options: [
          { id: 'y', label: 'LIVES', odds: offered(1 - pDie) },
          { id: 'n', label: 'DIES', odds: offered(pDie) },
        ],
      }, { subject: e.id });
    }
  }

  onSimEvent(e: SimEvent) {
    const stream = this.deps.streamNow();

    // ---- brain stashes pay the agent's real-life owner ----
    if (e.t === 'loot' && e.type === 'stash' && this.matchId !== null) {
      const entry = this.deps.book.credit(e.id, STASH_BRAINS, 'stash', this.matchId);
      this.deps.send({ t: 'bank', stream, entries: [entry] });
      this.deps.log(`book: ${this.name(e.id)} found a BRAIN STASH (+${STASH_BRAINS})`);
    }

    // ---- live triggers ----
    if (e.t === 'zkill') {
      const times = this.recentZkills.get(e.byId) ?? [];
      times.push(stream);
      while (times.length && times[0] < stream - 15_000) times.shift();
      this.recentZkills.set(e.byId, times);
      if (times.length >= 2 && this.canOpen('kill-counter', 240_000)) {
        const a = this.deps.game.agents[e.byId];
        if (a && a.state !== 'dead' && a.hp > 30) {
          const goal = 4;
          this.open('kill-counter', 30_000, {
            title: 'KILL COUNTER', q: `${this.name(e.byId)} is rolling — ${goal} more walkers inside 3:00? (counts from lock)`,
            options: [
              { id: 'y', label: 'YES', odds: offered(0.38) },
              { id: 'n', label: 'NO', odds: offered(0.62) },
            ],
            progress: { n: 0, goal },
          }, { subject: e.byId, goal, n: 0 });
        }
      }
      // whole-lobby flurry → the quick book: settled 60s after lock, tops
      this.hordeKills.push(stream);
      while (this.hordeKills.length && this.hordeKills[0] < stream - 20_000) this.hordeKills.shift();
      if (this.hordeKills.length >= 4 && this.canOpen('frenzy', 210_000)) {
        const goal = 5;
        this.open('frenzy', 30_000, {
          title: 'FEEDING FRENZY', q: `Walkers are dropping everywhere — do the managers stack ${goal} more kills in the next 60 seconds? (counts from lock)`,
          options: [
            { id: 'y', label: 'YES', odds: offered(0.45) },
            { id: 'n', label: 'NO', odds: offered(0.55) },
          ],
          progress: { n: 0, goal },
        }, { goal, n: 0 });
      }
    }
    // any pickup can open the coin-flip book on the NEXT one — quick to
    // open, quick to settle, the "run or pass" of the outbreak
    if (e.t === 'loot' && this.canOpen('next-grab', 210_000)) {
      this.open('next-grab', 30_000, {
        title: 'NEXT GRAB', q: 'Somebody’s always rummaging — the next thing scavenged by anyone: weapon or supplies? (first grab after lock)',
        options: [
          { id: 'w', label: 'A WEAPON', odds: offered(0.3) },
          { id: 's', label: 'SUPPLIES', odds: offered(0.7) },
        ],
      }, { until: stream + 30_000 + 120_000 });
    }
    if (e.t === 'pact' && this.canOpen('pact-watch', 360_000)) {
      this.open('pact-watch', 45_000, {
        title: 'PACT WATCH', q: `${this.name(e.aId)} and ${this.name(e.bId)} just shook on it — does somebody turn on the deal in the next 3:00? (from lock)`,
        options: [
          { id: 'y', label: 'BETRAYAL', odds: offered(0.22) },
          { id: 'n', label: 'THEY HOLD', odds: offered(0.78) },
        ],
      }, { pair: [e.aId, e.bId] });
    }
    if (e.t === 'lootspawn' && this.canOpen('supply-sprint', 300_000)) {
      const near = this.deps.game.livingSurvivors()
        .map(a => ({ id: a.id, d: Math.hypot(a.x - e.x, a.y - e.y) }))
        .sort((x, y) => x.d - y.d).slice(0, 3);
      if (near.length === 3) {
        const total = near.reduce((s, w) => s + 1 / (200 + w.d), 0);
        this.open('supply-sprint', 30_000, {
          title: 'SUPPLY SPRINT', q: 'A crate just landed — who gets there first? (first grab after lock)',
          options: [
            ...near.map(w => ({ id: String(w.id), label: this.name(w.id),
              odds: offered(1 / (200 + w.d) / total * 0.8) })),
            { id: 'f', label: 'THE FIELD', odds: offered(0.2) },
          ],
        }, { crateIds: new Set(e.items.map(it => it.id)), until: stream + 200_000 });
      }
    }
    // the blackout itself is short (20 sim-sec) — the bet is on the chaos it
    // leaves behind, not on outlasting the power company
    if (e.t === 'worldevent' && e.kind === 'blackout' && this.canOpen('blackout', 300_000)) {
      this.open('blackout', 30_000, {
        title: 'LIGHTS OUT', q: 'Blackout — the walkers see farther than the living. Does anyone go down in the next 60 seconds? (from lock)',
        options: this.yesNo(0.45, 'SOMEONE DROPS', 'ALL HOLD'),
      });
    }
    if (e.t === 'rise' && this.canOpen('revenge-watch', 300_000)) {
      const z = this.deps.game.zombies.find(zz => zz.id === e.zid);
      const who = z?.named?.name;
      if (who) {
        this.open('revenge-watch', 30_000, {
          title: 'REVENGE WATCH', q: `☠ ${who} just got up — do they drag a former friend down in the next 2:00? (from lock)`,
          options: this.yesNo(0.2, 'REVENGE', 'SHAMBLES OFF'),
        }, { zName: who });
      }
    }

    // ---- window poisoning: the market's premise dies DURING betting ----
    // (only post-lock events resolve, so a pre-lock upset means the market
    // can never settle honestly — refund on the spot)
    for (const L of [...this.live]) {
      if (L.m.status !== 'open' || stream > (L.m.locksAt ?? 0)) continue;
      const poison = (why: string) => this.voidMarket(L.m, why);
      switch (L.kind) {
        case 'next-out':
          if (e.t === 'death' && L.m.options.some(o => o.id === String(e.id))) {
            poison('events overtook the book — refunded');
          }
          break;
        case 'death-watch':
        case 'kill-counter':
          if (e.t === 'death' && e.id === L.subject) poison('events overtook the book — refunded');
          break;
        case 'pact-watch':
          if (e.t === 'pact-end' && L.pair &&
              ((e.aId === L.pair[0] && e.bId === L.pair[1]) || (e.aId === L.pair[1] && e.bId === L.pair[0]))) {
            poison('the pact ended during betting — refunded');
          }
          break;
        case 'supply-sprint':
          if (e.t === 'loot' && L.crateIds?.has(e.lootId)) poison('someone beat the window to the crate — refunded');
          break;
        case 'revenge-watch':
          if (e.t === 'death' && e.byKind === 'zombie' && e.byLabel?.includes(L.zName!)) {
            poison('the revenge landed during betting — refunded');
          }
          if (e.t === 'zkill' && e.named === L.zName) {
            poison('somebody put the walker back down during betting — refunded');
          }
          break;
        // frenzy / next-grab have no premise to die: only post-lock events count
      }
    }

    // ---- resolutions (only post-lock events count) ----
    for (const L of [...this.live]) {
      if (L.m.status !== 'open' || stream <= (L.m.locksAt ?? 0)) continue;
      switch (L.kind) {
        case 'next-out':
          if (e.t === 'death') {
            this.resolveLive(L, L.m.options.some(o => o.id === String(e.id)) ? String(e.id) : 'f');
          }
          break;
        case 'death-watch':
          if (e.t === 'death' && e.id === L.subject) this.resolveLive(L, 'n');
          break;
        case 'kill-counter':
          if (e.t === 'zkill' && e.byId === L.subject) {
            L.n = (L.n ?? 0) + 1;
            L.m.progress = { n: L.n, goal: L.goal! };
            this.deps.send({ t: 'market-prog', stream, id: L.m.id, n: L.n });
            if (L.n >= L.goal!) this.resolveLive(L, 'y');
          }
          if (e.t === 'death' && e.id === L.subject) this.resolveLive(L, 'n');
          break;
        case 'pact-watch':
          if (e.t === 'pact-end' && L.pair &&
              ((e.aId === L.pair[0] && e.bId === L.pair[1]) || (e.aId === L.pair[1] && e.bId === L.pair[0]))) {
            this.resolveLive(L, e.betrayal ? 'y' : 'n');
          }
          break;
        case 'supply-sprint':
          if (e.t === 'loot' && L.crateIds?.has(e.lootId)) {
            this.resolveLive(L, L.m.options.some(o => o.id === String(e.id)) ? String(e.id) : 'f');
          }
          break;
        case 'blackout':
          if (e.t === 'knockdown') this.resolveLive(L, 'y');
          break;
        case 'revenge-watch':
          if (e.t === 'death' && e.byKind === 'zombie' && e.byLabel?.includes(L.zName!)) {
            this.resolveLive(L, 'y');
          }
          // put down for good — no revenge coming; pay NO early
          if (e.t === 'zkill' && e.named === L.zName) this.resolveLive(L, 'n');
          break;
        case 'frenzy':
          if (e.t === 'zkill') {
            L.n = (L.n ?? 0) + 1;
            L.m.progress = { n: L.n, goal: L.goal! };
            this.deps.send({ t: 'market-prog', stream, id: L.m.id, n: L.n });
            if (L.n >= L.goal!) this.resolveLive(L, 'y');
          }
          break;
        case 'next-grab':
          if (e.t === 'loot') {
            this.resolveLive(L, e.type === 'bat' || e.type === 'machete' ? 'w' : 's');
          }
          break;
      }
    }

    // ---- pre-event settlements as outcomes land ----
    if (e.t === 'death') this.onDeathPre(e);
    if (e.t === 'gameover') this.onGameOver(e);
  }

  private resolveLive(L: LiveMarket, outcome: string) {
    L.outcome = outcome;
    this.settle(L.m, outcome);
  }

  // death #k → the victim finished position 15-k; settle everything that
  // becomes known the moment they drop
  private onDeathPre(e: Extract<SimEvent, { t: 'death' }>) {
    const n = this.deps.mgrs.length;
    this.deathsSeen = e.elimNo;
    const pos = n + 1 - e.elimNo;
    const S = (id: string, outcome: string) => {
      const m = this.pre.find(x => x.id === id);
      if (m && m.status === 'open') this.settle(m, outcome);
    };

    if (e.elimNo === 1) {
      S('p-blood', String(e.id));
      S('p-jarjar', e.id === this.idx('MARTIN') ? 'y' : 'n');
    }
    if (e.id === this.idx('JON')) S('p-donation', e.elimNo <= 3 ? 'y' : 'n');
    if (e.elimNo === 3 && this.pre.find(m => m.id === 'p-donation')?.status === 'open') S('p-donation', 'n');
    // pair markets: first of the pair to die loses
    for (const m of this.pre) {
      if (m.status !== 'open' || !(m.id === 'p-feud' || m.id.startsWith('p-bb-'))) continue;
      const ids = m.options.map(o => Number(o.id));
      if (ids.includes(e.id)) this.settle(m, String(ids.find(i => i !== e.id)));
    }
    // Italy boys: an early exit (bottom half) kills it; both surviving the
    // 7th elimination banks it
    const italy = this.pre.find(m => m.id === 'p-italy');
    if (italy?.status === 'open') {
      const martin = this.idx('MARTIN'), niz = this.idx('NIZ');
      if ((e.id === martin || e.id === niz) && pos > 7) this.settle(italy, 'n');
      else if (e.elimNo === 7) this.settle(italy, 'y');
    }
    if (e.byKind === 'zombie' && e.byLabel) S('p-revenge', 'y');
    // YOUR NUMBER settles the moment your position is known
    const num = this.pre.find(m => m.id === `p-num-${e.id}`);
    if (num?.status === 'open') {
      const line = Number(num.q.match(/under ([\d.]+)/)?.[1] ?? 7.5);
      this.settle(num, pos > line ? 'o' : 'u');
    }
  }

  private onGameOver(e: Extract<SimEvent, { t: 'gameover' }>) {
    const n = this.deps.mgrs.length;
    const S = (id: string, outcome: string) => {
      const m = this.pre.find(x => x.id === id);
      if (m && m.status === 'open') this.settle(m, outcome);
    };
    // positions for everyone
    const pos = Array(n).fill(1);
    e.order.forEach((o, i) => { pos[o.id] = n - i; });
    S('p-podium1', String(e.winnerId));
    // pacifist: anyone top-5 with zero kills (winner's counts live on the agent)
    const kills = new Map(e.order.map(o => [o.id, o.kills + o.zKills]));
    const wA = this.deps.game.agents[e.winnerId];
    if (!kills.has(e.winnerId)) kills.set(e.winnerId, wA.kills + wA.zKills);
    const pacifist = [...kills.entries()].some(([id, k]) => pos[id] <= 5 && k === 0);
    S('p-pacifist', pacifist ? 'y' : 'n');
    S('p-revenge', 'n');
    const italy = this.pre.find(m => m.id === 'p-italy');
    if (italy?.status === 'open') {
      this.settle(italy, pos[this.idx('MARTIN')] <= 7 && pos[this.idx('NIZ')] <= 7 ? 'y' : 'n');
    }
    const winNum = this.pre.find(m => m.id === `p-num-${e.winnerId}`);
    if (winNum?.status === 'open') this.settle(winNum, 'u');   // pos 1 is under any line
    // any live market still open resolves conservatively
    for (const L of this.live) {
      if (L.m.status !== 'open') continue;
      if (L.kind === 'pact-watch') this.resolveLive(L, 'n');
      else this.voidMarket(L.m, 'the outbreak ended first — stakes refunded');
    }
    this.pity();
    this.completeMatch();
  }

  // ---------- the 1s heartbeat: timeouts (poisoning is event-driven) ----------

  tick() {
    const stream = this.deps.streamNow();
    for (const L of [...this.live]) {
      if (L.m.status !== 'open' || stream <= (L.m.locksAt ?? 0)) continue;
      switch (L.kind) {
        case 'death-watch':
          if (L.until === undefined) L.until = L.m.locksAt! + 90_000;
          if (stream > L.until) this.resolveLive(L, 'y');
          break;
        case 'kill-counter':
          if (L.until === undefined) L.until = L.m.locksAt! + 180_000;
          if (stream > L.until) this.resolveLive(L, 'n');
          break;
        case 'frenzy':
          if (L.until === undefined) L.until = L.m.locksAt! + 60_000;
          if (stream > L.until) this.resolveLive(L, 'n');
          break;
        case 'pact-watch':
          if (L.until === undefined) L.until = L.m.locksAt! + 180_000;
          if (stream > L.until) this.resolveLive(L, 'n');
          break;
        case 'revenge-watch':
          if (L.until === undefined) L.until = L.m.locksAt! + 120_000;
          if (stream > L.until) this.resolveLive(L, 'n');
          break;
        case 'blackout':
          if (L.until === undefined) L.until = L.m.locksAt! + 60_000;
          if (stream > L.until) this.resolveLive(L, 'n');
          break;
        case 'supply-sprint':
          if (L.until !== undefined && stream > L.until) this.voidMarket(L.m, 'nobody wanted the crate — refunded');
          break;
        case 'next-grab':
          if (L.until !== undefined && stream > L.until) this.voidMarket(L.m, 'nobody picked anything up — refunded');
          break;
      }
    }
  }
}

export { MIN_STAKE };
