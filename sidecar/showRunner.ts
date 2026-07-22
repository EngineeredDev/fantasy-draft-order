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
import type { CardPayload, CardState, LineMsg, ShowEvent } from '../src/sim/protocol.ts';
import type { DeathCause } from '../src/sim/types.ts';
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
  minMs: number;                    // minimum card time
  capMs: number;                    // max extra hold waiting for audio
  count: boolean;                   // obit countdown after the card
  blocks: Promise<Line[]>[];        // audio blocks to play over the card, in order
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
  private T: { killcam: number; card: number; count: number; event: number;
    holdObit: number; holdEvent: number };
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
      ? { killcam: 450, card: 1100, count: 700, event: 800, holdObit: 1500, holdEvent: 800 }
      : { killcam: 1700, card: 5600, count: 2400, event: 3400, holdObit: 40000, holdEvent: 18000 };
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

  skip() {
    if (this.phase !== 'idle') this.finish(true);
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
      this.phase = 'killcam';
      this.phaseEnd = this.deps.streamNow() + this.T.killcam;
      this.deps.emitShow({ t: 'killcam', simMs: this.deps.game.simNow, id: item.killcamId, ms: this.T.killcam });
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
    if (item.payload.kind === 'obit') {
      this.deps.emitShow({
        t: 'board-lock', simMs: this.deps.game.simNow,
        pick: item.payload.pickNo, id: item.payload.id, icon: BOARD_ICON[item.payload.cause],
      });
    }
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
    // an early skip still locks the pick — the board never misses a death
    if (!this.opened && item.payload.kind === 'obit') {
      this.deps.emitShow({
        t: 'board-lock', simMs: this.deps.game.simNow,
        pick: item.payload.pickNo, id: item.payload.id, icon: BOARD_ICON[item.payload.cause],
      });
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
