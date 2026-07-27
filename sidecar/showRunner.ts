// The show runner — server-side ceremony engine (Broadcast Server v2). Owns
// the takeover-card timeline that used to live in the browser Ceremony class:
// killcam slow-mo, frozen obit cards, world-event cards, pregame hype tapes,
// the countdown, and the finale. Freezes the sim at the live edge while a
// card is up; every client sees the same frozen world arrive on its own
// delay. Card holds are computed from real audio durations (CBR MP3 math),
// so the card closes exactly when the eulogy stops talking — deterministic,
// no browser-side hold negotiation.
import type { Game } from '../src/sim/game.ts';
import type { SimEvent } from '../src/sim/events.ts';
import type { BoardRow, CardPayload, CardState, LineMsg, ShowEvent } from '../src/sim/protocol.ts';
import type { DeathCause, Weapon } from '../src/sim/types.ts';
import { lineDur, type Director, type Line } from './director.ts';

type DeathEvent = Extract<SimEvent, { t: 'death' }>;
type WorldEvent = Extract<SimEvent, { t: 'worldevent' }>;

const pick = <T,>(a: T[]): T => a[Math.random() * a.length | 0];

const BOARD_ICON: Record<DeathCause, string> = {
  horde: '🧟', revenge: '💀', finished: '✕', bleed: '🩸',
};

// hand-written texture for the cards; the AI eulogy is the audio layer on top
const EPITAPHS: Record<DeathCause, string[]> = {
  horde: [
    'They heard the moaning too late.',
    'There were simply too many.',
    'Cardio was never their thing.',
    'The town takes everyone, eventually.',
  ],
  revenge: [
    'Old league grudges outlive the flesh.',
    'That one was personal.',
    'Never trust a dead friend.',
  ],
  finished: [
    'The real monsters were the managers all along.',
    'Business is business.',
    'Trust no one after dark.',
  ],
  bleed: [
    'Crawled off to die alone.',
    'Nobody came back for them.',
    'Took the quiet way out.',
  ],
};
const EVT_FLAVOR: Record<string, string[]> = {
  supply: [
    'Somebody up there still thinks this is a rescue mission.',
    'Med kits, steel, and a dinner bell for the dead.',
    'Fourteen managers, one crate. Do the math.',
    'Nothing brings old friends together like free stuff.',
  ],
  breach: [
    'The fence was never going to hold.',
    'They found a way in. They always find a way in.',
    'Whoever was on watch duty is fired. And probably eaten.',
    'The neighborhood just got a lot less exclusive.',
  ],
  blackout: [
    'The dark belongs to them now.',
    'Somebody forgot to pay the electric bill.',
    'You can’t see them. They can smell you.',
    'The town votes to turn the lights back on. Motion denied.',
  ],
};

interface Item {
  payload: CardPayload;
  killcamId: number | null;         // obit: victim to punch in on
  lapMs?: number;                   // punch-in length; defaults to T.killcam
  minMs: number;                    // minimum card time
  capMs: number;                    // max extra hold waiting for audio
  count: boolean;                   // obit countdown after the card
  blocks: Promise<Line[]>[];        // audio blocks to play over the card, in order
}

// Timing knobs. `lap`/`champ`/`board`/`order`/`holdFin` are the postgame's.
interface Timings {
  killcam: number; card: number; count: number; event: number;
  holdObit: number; holdEvent: number;
  lap: number; champ: number; board: number; order: number; holdFin: number;
}

// Everything the postgame needs, built by the host (it owns the book and the
// roster) and handed over fully formed so card assembly and timing stay here.
export interface FinaleCards {
  champ: {
    id: number; allDead: boolean;
    simSec: number; zKills: number; kills: number; weapon: Weapon;
    quote: string; blocks: Promise<Line[]>[];
  };
  // null when nobody in the league placed a single bet — no board beats an
  // empty one
  book: { rows: BoardRow[]; notes: string[]; blocks: Promise<Line[]>[] } | null;
  order: { rows: BoardRow[]; footer: string; blocks: Promise<Line[]>[] };
}

export interface ShowRunnerDeps {
  game: Game;
  director: Director;
  streamNow: () => number;
  emitShow: (e: ShowEvent) => void;
  sendLine: (line: Omit<LineMsg, 't' | 'id' | 'stream'>) => void;
  settle: () => void;               // attention breather on card close
  log: (msg: string) => void;
  turbo: boolean;
}

export class ShowRunner {
  pregame = false;

  private deps: ShowRunnerDeps;
  private T: Timings;
  private queue: Item[] = [];
  private phase: 'idle' | 'killcam' | 'card' | 'count' = 'idle';
  private current: Item | null = null;
  private opened = false;
  private openedAt = 0;
  private phaseEnd = 0;             // killcam / count deadline
  private lineEnd = 0;              // when the last scheduled card line stops
  private resolved = 0;             // audio blocks scheduled so far
  private closeAt: number | null = null;

  constructor(deps: ShowRunnerDeps) {
    this.deps = deps;
    this.T = deps.turbo
      ? { killcam: 450, card: 1100, count: 700, event: 800, holdObit: 1500, holdEvent: 800,
          lap: 600, champ: 1200, board: 1000, order: 1400, holdFin: 2000 }
      : { killcam: 1700, card: 5600, count: 2400, event: 3400, holdObit: 40000, holdEvent: 18000,
          lap: 3500, champ: 6000, board: 5000, order: 22000, holdFin: 40000 };
  }

  get active() { return this.phase !== 'idle'; }

  cardState(): CardState | null {
    return this.opened && this.current
      ? { card: this.current.payload, openedAt: this.openedAt }
      : null;
  }

  // ---- intake ----

  onDeath(e: DeathEvent) {
    const name = this.deps.game.agents[e.id].name;
    const payload: CardPayload = {
      kind: 'obit', tag: `obit-${e.elimNo}`,
      id: e.id, cause: e.cause, byLabel: e.byLabel,
      elimNo: e.elimNo, pickNo: e.pickNo, simSec: e.simSec,
      zKills: e.zKills, kills: e.kills, weapon: e.weapon,
      epitaph: pick(EPITAPHS[e.cause]),
    };
    this.queue.push({
      payload, killcamId: e.id, minMs: this.T.card, capMs: this.T.holdObit, count: true,
      blocks: [this.deps.director.eulogy({
        tag: payload.tag, name, cause: e.cause, byLabel: e.byLabel,
        pickNo: e.pickNo, elimNo: e.elimNo, simSec: e.simSec,
        zKills: e.zKills, kills: e.kills, weapon: e.weapon,
      })],
    });
  }

  onWorldEvent(e: WorldEvent) {
    const ev = {
      kind: 'worldevent', tag: e.tag, simSec: e.simMs / 1000 | 0,
      alive: this.deps.game.livingSurvivors().length,
      horde: this.deps.game.livingHorde(),
      text: '',
    };
    let payload: CardPayload;
    if (e.kind === 'supply') {
      ev.text = `SUPPLY DROP: a crate of med kits and weapons is dropping near the ${e.poiName} — its crash will ring the dinner bell for survivors AND the horde.`;
      payload = { kind: 'event', tag: e.tag, icon: '📦', title: 'SUPPLY DROP',
        subtitle: `FLARE SPOTTED NEAR THE ${e.poiName}`, flavor: pick(EVT_FLAVOR.supply) };
    } else if (e.kind === 'breach') {
      ev.text = `HORDE BREACH: the ${e.side} fence gave way — ${e.n} fresh walkers pouring in, half already locked onto the nearest survivors.`;
      payload = { kind: 'event', tag: e.tag, icon: '🧟', title: 'HORDE BREACH',
        subtitle: `THE ${e.side} FENCE GAVE WAY — ${e.n} MORE INSIDE`, flavor: pick(EVT_FLAVOR.breach) };
    } else {
      ev.text = 'BLACKOUT: the grid is down for 20 seconds — the town goes dark and the walkers see farther than the living.';
      payload = { kind: 'event', tag: e.tag, icon: '🌑', title: 'BLACKOUT',
        subtitle: 'THE GRID IS DOWN — THEY SEE FARTHER THAN YOU', flavor: pick(EVT_FLAVOR.blackout) };
    }
    // the Township leads (cached, near-instant), the booth reaction follows
    this.queue.push({
      payload, killcamId: null, minMs: this.T.event, capMs: this.T.holdEvent, count: false,
      blocks: [
        this.deps.director.paFor(e.kind).then(L => [L]),
        this.deps.director.reactTagged(ev),
      ],
    });
  }

  // pregame hype tapes as a run of saga-intro takeover cards; resolves when queued
  enqueueHype(tapes: { name: string; lines: Line[] }[],
              managerIndex: (name: string) => number,
              managerMeta: (i: number) => { agg: number; loy: number; lck: number; cwd: number;
                color: string; tag?: string; lore?: string } | null) {
    tapes.forEach((tape, i) => {
      const idx = managerIndex(tape.name);
      const meta = idx >= 0 ? managerMeta(idx) : null;
      const payload: CardPayload = {
        kind: 'hype', tag: `hype-${i}`,
        icon: '🎙', title: tape.name,
        subtitle: meta ? `AGG ${meta.agg} · LCK ${meta.lck} · CWD ${meta.cwd}` : 'TALE OF THE TAPE',
        flavor: tape.lines[tape.lines.length - 1]?.t ?? 'No comment.',
        header: `THE TALE OF THE TAPE — ${i + 1} OF ${tapes.length}`,
        portraitIndex: idx >= 0 ? idx : undefined,
        titleColor: meta?.color,
        stats: meta ? { agg: meta.agg, loy: meta.loy, lck: meta.lck, cwd: meta.cwd } : undefined,
        tagline: meta?.tag,
        lore: meta?.lore,
      };
      this.queue.push({
        payload, killcamId: null, minMs: this.T.event, capMs: 30000, count: false,
        blocks: [Promise.resolve(tape.lines)],
      });
    });
  }

  // The postgame: three takeover cards on the same queue every ceremony rides,
  // so the delay, the sim freeze, [SPACE] and rejoin-mid-card all come free.
  // CHAMPION leads with a slow-mo hero lap on the last one standing; THE BOOK
  // OF THE NIGHT pays off the betting layer; THE ORDER IS SET holds long
  // enough to be read — and photographed — before the veil lifts.
  enqueueFinale(f: FinaleCards) {
    this.queue.push({
      payload: {
        kind: 'champ', tag: 'fin-champ',
        id: f.champ.id, allDead: f.champ.allDead, simSec: f.champ.simSec,
        zKills: f.champ.zKills, kills: f.champ.kills, weapon: f.champ.weapon,
        quote: f.champ.quote,
      },
      // the champion gets the same slow-mo push-in the fallen get — the
      // killcam phase is the mechanism here, not a claim about who died (and
      // when nobody survived, it is in fact a body)
      killcamId: f.champ.id, lapMs: this.T.lap,
      minMs: this.T.champ, capMs: this.T.holdFin, count: false,
      blocks: f.champ.blocks,
    });
    if (f.book) {
      this.queue.push({
        payload: {
          kind: 'board', tag: 'fin-book', board: 'book',
          title: 'THE BOOK OF THE NIGHT', rows: f.book.rows, notes: f.book.notes,
        },
        killcamId: null, minMs: this.T.board, capMs: this.T.holdFin, count: false,
        blocks: f.book.blocks,
      });
    }
    this.queue.push({
      payload: {
        kind: 'board', tag: 'fin-order', board: 'order',
        title: 'THE ORDER IS SET', rows: f.order.rows, footer: f.order.footer,
      },
      killcamId: null, minMs: this.T.order, capMs: this.T.holdFin, count: false,
      blocks: f.order.blocks,
    });
    this.deps.log(`postgame queued — champion + ${f.book ? 'book + ' : ''}order`);
  }

  skip() {
    if (this.phase !== 'idle') this.finish(true);
  }

  // the pick a card is responsible for putting on the Big Board, if any
  private lockFor(p: CardPayload): { pick: number; id: number; icon: string } | null {
    if (p.kind === 'obit') return { pick: p.pickNo, id: p.id, icon: BOARD_ICON[p.cause] };
    // pick №1 lands with the crown on the champion card, on the same beat and
    // the same gong as every other pick — unless nobody survived, in which
    // case the winner's own obituary locked it a minute ago
    if (p.kind === 'champ' && !p.allDead) return { pick: 1, id: p.id, icon: '👑' };
    return null;
  }

  // ---- the timeline ----

  update() {
    const g = this.deps.game;
    const now = this.deps.streamNow();

    if (this.phase === 'idle') {
      if (this.queue.length) this.start(this.queue.shift()!);
    } else if (this.phase === 'killcam') {
      if (now >= this.phaseEnd) this.openCard();
    } else if (this.phase === 'card') {
      // audio blocks schedule themselves in order as they resolve (see
      // openCard); we close once everything scheduled has finished airing
      const cur = this.current!;
      if (this.closeAt === null && now >= this.openedAt + cur.minMs + cur.capMs) {
        // audio never resolved inside the cap — the show must go on
        this.deps.log(`card ${cur.payload.tag} hit its hold cap — closing`);
        this.closeAt = now;
      }
      if (this.closeAt !== null && now >= this.closeAt) {
        if (cur.count) {
          this.phase = 'count';
          this.phaseEnd = now + this.T.count;
          this.deps.emitShow({ t: 'card-count', simMs: g.simNow, tag: cur.payload.tag, ms: this.T.count });
        } else {
          this.finish();
        }
      }
    } else if (this.phase === 'count') {
      if (now >= this.phaseEnd) this.finish();
    }

    // the runner owns presentation time: killcam slow-mo, frozen cards,
    // frozen pregame
    g.presentation.ceremonyActive = this.phase !== 'idle';
    g.presentation.scale = this.phase === 'killcam' ? 0.25
      : this.phase !== 'idle' ? 0
      : this.pregame ? 0 : 1;
  }

  private start(item: Item) {
    this.current = item;
    this.opened = false;
    if (item.killcamId !== null) {
      const ms = item.lapMs ?? this.T.killcam;
      this.phase = 'killcam';
      this.phaseEnd = this.deps.streamNow() + ms;
      this.deps.emitShow({ t: 'killcam', simMs: this.deps.game.simNow, id: item.killcamId, ms });
    } else {
      this.openCard();
    }
  }

  private openCard() {
    const item = this.current!;
    const now = this.deps.streamNow();
    this.phase = 'card';
    this.opened = true;
    this.openedAt = now;
    this.lineEnd = now + 400;      // first line leads in shortly after the card
    this.resolved = 0;
    this.closeAt = null;
    const lock = this.lockFor(item.payload);
    if (lock) this.deps.emitShow({ t: 'board-lock', simMs: this.deps.game.simNow, ...lock });
    this.deps.emitShow({ t: 'card-open', simMs: this.deps.game.simNow, card: item.payload });

    // chain the audio blocks onto the card as each one resolves. Lines anchor
    // to the card's OPEN time, not to when their audio finished rendering —
    // the broadcast delay means a viewer at D seconds hasn't reached the card
    // yet, so audio that took 5s to render still airs 400ms after the card
    // opens on their screen. (Scheduling into the live edge's past is fine;
    // the floor below only matters if a render outruns most of the delay
    // budget — it keeps the line inside a 15s viewer's remaining runway.)
    let chain = Promise.resolve();
    for (const block of item.blocks) {
      chain = chain.then(() => block).then(lines => {
        if (this.current !== item || !this.opened) return;   // card already gone
        let at = Math.max(this.lineEnd, this.deps.streamNow() - 12000);
        for (const L of lines) {
          const durMs = lineDur(L);
          this.deps.sendLine({ airAt: at, s: L.s, text: L.t, a: L.a, durMs, tag: item.payload.tag });
          at += durMs + 300;
        }
        this.lineEnd = at;
        this.deps.director.noteAir(at);
        if (++this.resolved === item.blocks.length) {
          this.closeAt = Math.max(this.openedAt + item.minMs, this.lineEnd + 400);
        }
      }).catch(err => {
        this.deps.log(`card audio block failed (${err})`);
        if (++this.resolved === item.blocks.length && this.current === item) {
          this.closeAt = Math.max(this.openedAt + item.minMs, this.lineEnd + 400);
        }
      });
    }
  }

  private finish(hard = false) {
    const item = this.current!;
    // an early skip still locks the pick — the board never misses a death,
    // or the crown
    if (!this.opened) {
      const lock = this.lockFor(item.payload);
      if (lock) this.deps.emitShow({ t: 'board-lock', simMs: this.deps.game.simNow, ...lock });
    }
    if (this.opened) {
      this.deps.emitShow({ t: 'card-close', simMs: this.deps.game.simNow, tag: item.payload.tag, hard });
    }
    this.phase = 'idle';
    this.current = null;
    this.opened = false;
    // the world the card froze is old news — no instant post-card cutaways
    this.deps.settle();
    if (!this.queue.length) {
      if (this.pregame && !this.queue.length) {
        // last hype card closed — the outbreak proper begins
        this.pregame = false;
        this.deps.emitShow({ t: 'pregame', simMs: this.deps.game.simNow, on: false });
      }
      this.deps.game.consumeFinale();   // emits 'gameover' if the match just ended
    }
  }
}
