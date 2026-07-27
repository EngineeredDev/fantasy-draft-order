// Outbreak Night broadcast server (Broadcast Server v2, Stage B+). The
// authoritative game runs HERE, at the live edge: one Game instance stepped
// at 60Hz on a wall clock, snapshots at 12Hz, every discrete beat broadcast
// as a timestamped event, booth lines scheduled onto the same timeline.
// Browsers are pure renderers of the stream at their chosen delay; the
// producer view (delay 0) sends commands. Run: npm run sidecar
//
// The server boots into a LOBBY: the world is built and visible but the
// clock is frozen and the booth is silent (no LLM/TTS spend before air).
// Any view's START button begins the show — with or without the pregame
// hype tapes — via the same reset/rebuild/re-welcome path as [R] restart,
// which now returns to the lobby instead of relaunching instantly.
//   env: TURBO=1 (short cards for rehearsal)
//        TTS_OFF=1 (no ElevenLabs spend) · BOOTH_PORT (default 7777)
import { WebSocketServer, type WebSocket } from 'ws';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { createReadStream, readFileSync, readdirSync, statSync } from 'node:fs';
import { join as pathJoin, dirname, extname, resolve as pathResolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game } from '../src/sim/game.ts';
import { MANAGERS } from '../src/data/managers.ts';
import { boothTextFor, START_TEXT } from '../src/sim/boothText.ts';
import {
  SNAP_HZ, KEYFRAME_MS, DEFAULT_PORT,
  type ServerMsg, type ClientMsg, type SnapMsg, type FullState, type ShowEvent,
  type LineMsg, type BoardLock, type Role, type RosterEntry,
} from '../src/sim/protocol.ts';
import type { SimEvent } from '../src/sim/events.ts';
import { Director, type Ev, type Line } from './director.ts';
import { Attention } from './attention.ts';
import { ShowRunner } from './showRunner.ts';
import { LIVE, MODEL } from './llm.ts';
import { TTS_LIVE, ttsSpent } from './tts.ts';
import { UsageMeter } from './usage.ts';
import { Book } from './book.ts';
import { Bookmaker } from './markets.ts';
import { Recap } from './recap.ts';
import { WHAMMIES } from './whammies.ts';

// BOOTH_PORT wins (the rig's own knob), then the host's PORT (Railway and
// friends inject it), then the 7777 everyone's muscle memory expects
const PORT = Number(process.env.BOOTH_PORT ?? process.env.PORT ?? DEFAULT_PORT);
const TURBO = process.env.TURBO === '1';
const RETAIN_MS = 60000;             // keyframe + message retention (max delay + margin)
// companion phones ride the broadcast at this delay unless their URL overrides
const COMPANION_DELAY_MS = Number(process.env.COMPANION_DELAY_MS ?? 15000);
const SIDECAR_DIR = dirname(fileURLToPath(import.meta.url));
// production serving: the vite build and the (never-bundled) art/audio live
// on this same port so one origin carries the page, the fetches and the wss
const DIST_DIR = pathJoin(SIDECAR_DIR, '..', 'dist');
const ASSETS_DIR = pathJoin(SIDECAR_DIR, '..', 'assets');
// finished league pages (the night recaps). On a deployed rig LORE_DIR points
// at the /data volume so pages survive redeploys; locally it's the repo dir
// where recap:page has always written.
const LORE_DIR = process.env.LORE_DIR ?? pathJoin(SIDECAR_DIR, '..', 'data', 'lore');
// with a key set, ?role=producer must present it (?key=...) or it demotes to
// a plain viewer — the show controls can't ride a guessable query param on a
// public URL. Unset (local rigs) keeps the old trust-the-LAN behavior.
const PRODUCER_KEY = process.env.PRODUCER_KEY ?? '';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.map': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

// the tale of the tape for the phones: the companion's pre-event card draws
// the same copy the TV hype tapes do, but it can't import managers.ts, so the
// roster rides the welcome. Static per boot — pure pregame lore, no spoilers.
const ROSTER: RosterEntry[] = MANAGERS.map(m => ({
  name: m.name,
  color: '#' + m.c1.toString(16).padStart(6, '0'),
  agg: m.agg, loy: m.loy, lck: m.lck, cwd: m.cwd,
  ...(m.tape ? { tag: m.tape.tag, lore: m.tape.lore } : {}),
}));

const stamp = () => new Date().toISOString().slice(11, 19);
const log = (msg: string) => console.log(`[${stamp()}] ${msg}`);
const r1 = (n: number) => Math.round(n * 10) / 10;

interface Client {
  ws: WebSocket; role: Role; delayMs: number; joined: boolean;
  mgr: number | null;                // magic-link identity (betting rights)
}

class Host {
  game!: Game;
  director!: Director;
  attention!: Attention;
  runner!: ShowRunner;
  maker!: Bookmaker;
  // the book outlives matches: pre-event bets arrive days before air and
  // balances carry through restarts (abandoned matches roll back)
  readonly book = new Book(MANAGERS.length, log);

  streamMs = 0;
  paused = false;
  private snapCount = 0;
  // lobby: world armed, clock frozen, booth silent — nothing streams but the
  // boot keyframe until a START command builds the real match.
  // over: the last card came down — the whole rig parks (see endShow)
  private phase: 'lobby' | 'live' | 'over' = 'lobby';
  private lastW = performance.now();
  private clients = new Set<Client>();
  // seq disambiguates messages logged in the same millisecond as a keyframe
  // capture — the match-open lines land at stream 0, the same stamp as the
  // initial keyframe, and a timestamp-only replay filter would drop them
  private msgSeq = 0;
  private msgLog: { stream: number; seq: number; msg: ServerMsg }[] = [];
  private keyframes: { stream: number; seq: number; state: FullState }[] = [];
  private locks: BoardLock[] = [];
  private winner: { id: number; allDead: boolean } | null = null;
  // the champion's card copy, written under the cover of the final memorial
  // ceremony (see the death case below) so it's ready when the finale queues
  private champPrep: Promise<{ quote: string; lines: Line[] }> | null = null;
  // the night's record, written once when THE ORDER IS SET closes — the show
  // is the only place this data ever exists (see sidecar/recap.ts)
  private recap!: Recap;
  private lineId = 1;
  // account balances for the producer HUD. Deliberately outside the msgLog:
  // spend is a right-now number, not part of the delayed broadcast timeline.
  private usage = new UsageMeter(u => this.broadcast({ t: 'usage', ...u }), log);

  constructor() {
    this.buildMatch(false, true);
    this.usage.start();
    setInterval(() => this.tick(), 10);
    // all four idle outside the live phase: in the lobby the world can't change
    // (no snaps to send, no state worth keyframing — unbounded logs otherwise)
    // and the director must not fill pre-show silence with banter (or LLM
    // spend); after the last card the same is true of post-show silence.
    setInterval(() => { if (this.phase === 'live') this.sendSnap(); }, 1000 / SNAP_HZ);
    setInterval(() => { if (this.phase === 'live') this.keyframe(); }, KEYFRAME_MS);
    // the booth goes off the air at the LAST DEATH, not at the last card: from
    // that moment the postgame ceremony carries every remaining line (champion,
    // book, order), so ambient banter here is pure spend with nothing to call.
    setInterval(() => {
      if (this.phase === 'live' && !this.game.ended) this.director.tick();
    }, 2500);
    setInterval(() => { if (this.phase === 'live') this.maker.tick(); }, 1000);
  }

  streamNow = () => this.streamMs;

  // ---------- match lifecycle ----------

  buildMatch(pregame: boolean, lobby = false) {
    this.phase = lobby ? 'lobby' : 'live';
    this.game = new Game();
    this.streamMs = 0;
    this.msgSeq = 0;
    this.msgLog = [];
    this.keyframes = [];
    this.locks = [];
    this.winner = null;
    this.champPrep = null;
    this.paused = false;

    // an incomplete previous match rolls back wholesale (its live bets,
    // settlements, stashes and pity all reverse; pre-event bets survive)
    this.book.abandonOpenMatch();
    this.maker = new Bookmaker({
      game: this.game,
      book: this.book,
      mgrs: MANAGERS.map(m => m.name),
      streamNow: this.streamNow,
      send: msg => this.broadcast(msg),
      isPregame: () => this.runner.pregame,
      isLobby: () => this.phase === 'lobby',
      log,
    });
    if (!lobby) this.maker.beginMatch();

    // the recap belongs to THIS match — a lobby build's copy is thrown away by
    // the START rebuild, and an [R] restart starts the record over with it
    this.recap = new Recap({
      matchId: this.book.openMatch,
      startedAt: new Date().toISOString(),
      turbo: TURBO, live: LIVE, tts: TTS_LIVE, model: MODEL,
      managers: MANAGERS.map((m, i) => ({
        i, name: m.name, color: '#' + m.c1.toString(16).padStart(6, '0'),
        tag: m.tape?.tag, lore: m.tape?.lore,
      })),
    });

    this.director = new Director({
      sendLine: L => this.sendLine(L),
      dropLines: ids => this.dropLines(ids),
      streamNow: this.streamNow,
      state: () => ({
        tableau: this.game.tableau(),
        simSec: this.game.simNow / 1000 | 0,
        alive: this.game.livingSurvivors().length,
        horde: this.game.livingHorde(),
      }),
      cardOpen: () => this.runner.active || this.runner.pregame,
      log,
    });
    this.director.init(MANAGERS.map(m => ({ name: m.name, agg: m.agg, lck: m.lck, cwd: m.cwd })));

    this.runner = new ShowRunner({
      game: this.game,
      director: this.director,
      streamNow: this.streamNow,
      emitShow: e => this.emitShow(e),
      sendLine: L => this.sendLine(L),
      settle: () => this.attention.settle(),
      log, turbo: TURBO,
    });

    this.attention = new Attention({
      game: this.game,
      streamNow: this.streamNow,
      ceremonyActive: () => this.runner.active,
      pregame: () => this.runner.pregame,
      onHot: beat => {
        this.emitShow({ t: 'hot', simMs: this.game.simNow, kind: beat.kind, id: beat.agent.id, text: beat.text });
        void this.director.cutaway(beat, this.evMeta('hot', beat.text));
      },
    });

    this.game.bus.on(e => this.onSimEvent(e));
    this.keyframe();   // joiners before the first interval fire still get one

    // armed and waiting: the world exists for the viewers' frozen tableau,
    // but the opening beats belong to the START command's rebuild
    if (lobby) {
      log('lobby — world armed, waiting for START');
      return;
    }

    this.maker.liveBonus();

    if (pregame) {
      this.runner.pregame = true;
      this.emitShow({ t: 'pregame', simMs: 0, on: true });
      log('pregame — cutting the hype tapes');
      void this.director.hype().then(tapes => {
        this.runner.enqueueHype(
          tapes,
          name => MANAGERS.findIndex(m => m.name === name),
          i => {
            const m = MANAGERS[i];
            return m ? {
              agg: m.agg, loy: m.loy, lck: m.lck, cwd: m.cwd,
              color: '#' + m.c1.toString(16).padStart(6, '0'),
              tag: m.tape?.tag, lore: m.tape?.lore,
            } : null;
          });
      });
    }
    // top of the show: the quarantine PA, then scene-setting color right
    // behind it — not 30s of dead air. Pregame runs fire both when the last
    // hype card closes instead, so the PA doesn't talk over tape №1.
    if (!pregame) {
      this.director.event(this.evMeta('start', START_TEXT));
      void this.director.coldOpen();
    }
    log(`match built${pregame ? ' (pregame)' : ''}${TURBO ? ' [turbo]' : ''}`);
  }

  private evMeta(kind: string, text: string, tag?: string): Ev {
    return {
      kind, text, tag,
      simSec: this.game.simNow / 1000 | 0,
      alive: this.game.livingSurvivors().length,
      horde: this.game.livingHorde(),
    };
  }

  // ---------- the live edge ----------

  private tick() {
    const nowW = performance.now();
    const dt = Math.min(nowW - this.lastW, 50);
    this.lastW = nowW;
    if (this.paused || this.phase !== 'live') return;
    this.streamMs += dt;
    this.runner.update();            // phases + presentation time-scale
    this.game.step(dt / 1000);
  }

  private onSimEvent(e: SimEvent) {
    this.broadcast({ t: 'evt', stream: this.streamMs, e });
    switch (e.t) {
      case 'hit': {
        if (e.targetKind === 'survivor' && e.standing) {
          const victim = this.game.agents[e.targetId];
          const from = e.byKind === 'survivor'
            ? this.game.agents[e.byId]
            : this.game.zombies.find(z => z.id === e.byId);
          if (victim && from) this.attention.noteHit(victim, from, e.dmg, e.simMs);
        }
        break;
      }
      case 'knockdown': {
        const text = boothTextFor(e)!.text;
        // a knockdown is breaking news — cut the booth to it; rate-limited
        // beats go down the normal buffered path instead
        if (!this.attention.noteDown(this.game.agents[e.id], text)) {
          this.director.event(this.evMeta('knockdown', text));
        }
        break;
      }
      case 'death': {
        this.runner.onDeath(e);
        // banter scheduled to start after the blow is retracted — the killcam
        // and the obit card own the air from this stream moment on
        this.director.onDeathBeat(this.streamMs);
        this.director.event(this.evMeta('death', boothTextFor(e)!.text));
        // this elimination decided the champion. Start writing their card NOW,
        // under the cover of the memorial ceremony that's about to run (20-40s
        // of it), so the press-conference quote is on the card the instant the
        // hero lap ends. game.finale isn't set until after this event returns,
        // so read the survivor off the roster instead.
        if (e.aliveLeft <= 1) {
          const survivor = this.game.livingSurvivors()[0] ?? null;
          const wa = this.game.agents[survivor?.id ?? e.id];   // nobody left => the last to fall
          const def = MANAGERS[wa.id];
          this.champPrep = this.director.champion({
            name: def.name, allDead: !survivor, simSec: this.game.simNow / 1000 | 0,
            zKills: wa.zKills, kills: wa.kills, weapon: wa.weapon,
            tag: def.tape?.tag, lore: def.tape?.lore,
          });
        }
        break;
      }
      case 'worldevent': {
        this.runner.onWorldEvent(e);
        this.director.event(this.evMeta('worldevent', boothTextFor(e)!.text, e.tag));
        break;
      }
      case 'gameover': {
        // pick №1 and the booth's call both belong to the postgame now: the
        // crown lands as the CHAMPION card opens (same beat, same gong as
        // every other pick) and the champion card carries the commentary, so
        // nothing generic gets written over the hero lap. See startFinale.
        this.winner = { id: e.winnerId, allDead: e.allDead };
        log(`RUN COMPLETE — ${MANAGERS[e.winnerId].name}${e.allDead ? ' fell last' : ' survives'}`);
        break;
      }
      default: {
        const bt = boothTextFor(e);
        if (bt) this.director.event(this.evMeta(bt.kind, bt.text, bt.tag));
      }
    }
    this.recap.noteSim(e);
    // the bookmaker watches everything: live triggers, poisoned windows,
    // resolutions, pre-event settlements, stash credits
    this.maker.onSimEvent(e);
    // ...and the postgame board has to read a fully settled book, so it queues
    // only once the bookmaker is done with the finale
    if (e.t === 'gameover') this.startFinale(e);
  }

  // ---------- the postgame ----------

  // Three takeover cards close the show: CHAMPION (after a slow-mo hero lap),
  // THE BOOK OF THE NIGHT, THE ORDER IS SET. The champion's copy was written
  // back at the last death and is normally warm by now; if it isn't, the cards
  // simply queue a beat later — the runner polls its queue, nothing blocks.
  private startFinale(e: Extract<SimEvent, { t: 'gameover' }>) {
    const w = this.game.agents[e.winnerId];
    const def = MANAGERS[e.winnerId];
    const simSec = this.game.simNow / 1000 | 0;
    const nb = this.maker.nightBoard();
    const prep = this.champPrep ?? this.director.champion({
      name: def.name, allDead: e.allDead, simSec,
      zKills: w.zKills, kills: w.kills, weapon: w.weapon,
      tag: def.tape?.tag, lore: def.tape?.lore,
    });
    this.champPrep = null;

    // THE BOOK: everyone who put a brain down, richest first. The PA leads the
    // card with the store's only on-air mention — no names, no counts.
    const book = nb.rows.length ? {
      rows: nb.rows.map((r, k) => ({ rank: k + 1, id: r.i, value: `${r.balance} 🧠`, delta: r.delta })),
      notes: [
        nb.bigWin && `BIGGEST CASH · ${MANAGERS[nb.bigWin.i].name} +${nb.bigWin.amt} · ${nb.bigWin.title}`,
        nb.worstBeat && `WORST BEAT · ${MANAGERS[nb.worstBeat.i].name} −${nb.worstBeat.amt} · ${nb.worstBeat.title}`,
      ].filter((s): s is string => !!s),
      blocks: [
        this.director.paFor('store').then(L => [L]),
        this.director.bookBoard({
          rows: nb.rows.map(r => ({ name: MANAGERS[r.i].name, balance: r.balance, delta: r.delta })),
          bigWin: nb.bigWin ? `${MANAGERS[nb.bigWin.i].name} +${nb.bigWin.amt} on ${nb.bigWin.title}` : null,
          worstBeat: nb.worstBeat
            ? `${MANAGERS[nb.worstBeat.i].name} lost ${nb.worstBeat.amt} on ${nb.worstBeat.title}` : null,
        }),
      ],
    } : null;
    if (!book) log('postgame — nobody placed a bet, skipping the book board');

    // THE ORDER: every lock the show made, plus the crown the champion card is
    // about to strike (an allDead winner locked pick 1 in their own obituary)
    const picks = new Map<number, BoardLock>();
    for (const l of this.locks) if (!picks.has(l.pick)) picks.set(l.pick, l);
    if (!picks.has(1)) picks.set(1, { pick: 1, id: e.winnerId, icon: e.allDead ? '☠' : '👑' });
    const order = [...picks.values()].sort((a, b) => a.pick - b.pick);

    // [R] during the postgame builds a whole new runner — a champion card
    // resolving afterwards must not land in the fresh lobby
    const runner = this.runner;
    void prep.then(champ => runner === this.runner && runner.enqueueFinale({
      champ: {
        id: e.winnerId, allDead: e.allDead, simSec,
        zKills: w.zKills, kills: w.kills, weapon: w.weapon,
        quote: champ.quote, blocks: [Promise.resolve(champ.lines)],
      },
      book,
      order: {
        rows: order.map(l => ({ rank: l.pick, id: l.id, icon: l.icon })),
        footer: 'OUTBREAK NIGHT ’26 · TOMS RIVER',
        blocks: [
          this.director.orderRoll({
            winner: def.name, allDead: e.allDead,
            picks: order.map(l => ({ pick: l.pick, name: MANAGERS[l.id].name })),
          }),
          this.director.paFor('signoff').then(L => [L]),
        ],
      },
    }));
    log(`postgame — champion ${def.name}${e.allDead ? ' (fell last)' : ''}, `
      + `${nb.rows.length} on the book, ${nb.cleared} cleared the store gate`);
  }

  // The last card is down and the record is written — the show is over, so the
  // rig parks instead of idling at full tilt forever. The clock stops (the
  // stream freezes at this instant, which is where every delayed viewer's
  // render clock comes to rest), the sim stops stepping, and the snapshot,
  // keyframe, banter and market heartbeats all fall silent with it. Nothing
  // resumes until [R] builds the next lobby.
  private endShow() {
    if (this.phase !== 'live') return;
    this.phase = 'over';
    // one last snap + keyframe AT the frozen stream: the final frame is what
    // late joiners land on, and post-show bank entries (whammy redemptions)
    // are stamped with this same streamMs — a client whose render clock stops
    // one snapshot short would never fold them in
    this.sendSnap();
    this.keyframe();
    log('show over — sim frozen, booth off the air (no further LLM/TTS spend). [R] for a new lobby.');
  }

  // The record of the night, dumped as the last card comes down. Wrapped
  // because this runs inside the ShowRunner's tick: a full disk must not throw
  // through the timeline and take the process out on the one night it matters.
  private writeRecap() {
    try {
      const file = this.recap.write({
        markets: this.maker.marketsForState(),
        durationSec: this.game.simNow / 1000 | 0,
      });
      if (file) log(`recap written — ${file} (npm run recap:page to render it)`);
    } catch (err) {
      log(`recap write FAILED (${err}) — the show is unaffected`);
    }
  }

  private emitShow(e: ShowEvent) {
    if (e.t === 'board-lock') this.locks.push({ pick: e.pick, id: e.id, icon: e.icon });
    if (e.t === 'card-open') this.recap.noteCard(e.card);
    // THE ORDER IS SET closing is the end of the show — everything the record
    // needs exists, and nothing is waiting on this write
    if (e.t === 'card-close' && e.tag === 'fin-order') this.writeRecap();
    // the outbreak proper begins as the last hype card closes — the
    // quarantine PA and the cold open land here for pregame runs
    if (e.t === 'pregame' && !e.on) {
      this.director.event(this.evMeta('start', START_TEXT));
      void this.director.coldOpen();
    }
    this.broadcast({ t: 'evt', stream: this.streamMs, e });
    this.maker.onShowEvent(e);   // obit card-close is the NEXT OUT trigger
    // ...and with that same close the broadcast is finished. Park the rig only
    // once the event is on the wire, so the freeze lands behind it.
    if (e.t === 'card-close' && e.tag === 'fin-order') this.endShow();
  }

  private sendLine(L: Omit<LineMsg, 't' | 'id' | 'stream'>): number {
    this.recap.noteLine(L);
    const msg: LineMsg = { t: 'line', id: this.lineId++, stream: this.streamMs, ...L };
    this.broadcast(msg);
    return msg.id;
  }

  private dropLines(ids: number[]) {
    if (ids.length) this.broadcast({ t: 'line-drop', ids });
  }

  // ---------- snapshots & keyframes ----------

  private buildSnap(): SnapMsg {
    const g = this.game;
    return {
      t: 'snap', stream: this.streamMs, sim: g.simNow,
      a: g.agents.map(a => ({
        i: a.id, x: r1(a.x), y: r1(a.y), st: a.state, hp: r1(a.hp), sta: r1(a.stamina),
        wpn: a.weapon, mk: a.medkits, fc: a.facing, ht: r1(a.heat), rs: a.risen ? 1 as const : 0 as const,
        al: a.allyId ?? -1,
        tg: a.target ? [a.target.kind === 'survivor' ? 'a' as const : 'z' as const, a.target.id] as ['a' | 'z', number] : 0 as const,
      })),
      z: g.zombies.filter(z => z.state !== 'dead')
        .map(z => ({ i: z.id, x: r1(z.x), y: r1(z.y), fc: z.facing })),
      siren: g.sirenOn ? 1 : 0, blackout: g.blackoutOn ? 1 : 0, ended: g.ended ? 1 : 0,
      flare: g.flare,
    };
  }

  private captureState(): FullState {
    const g = this.game;
    return {
      agents: g.agents.map(a => ({
        id: a.id, x: r1(a.x), y: r1(a.y), state: a.state, hp: r1(a.hp), stamina: r1(a.stamina),
        weapon: a.weapon, medkits: a.medkits, facing: a.facing, heat: r1(a.heat),
        risen: a.risen, deathCause: a.deathCause, kills: a.kills, zKills: a.zKills,
      })),
      zombies: g.zombies.map(z => ({
        id: z.id, x: r1(z.x), y: r1(z.y), dead: z.state === 'dead', facing: z.facing,
        named: z.named, skinSeed: z.skinSeed,
      })),
      loot: g.lootItems.map(L => ({ id: L.id, x: L.x, y: L.y, type: L.type, at: L.at, taken: L.taken })),
      elim: g.elimOrder.map(a => a.id),
      locks: [...this.locks],
      siren: g.sirenOn, blackout: g.blackoutOn, ended: g.ended,
      flare: g.flare,
      winner: this.winner,
      card: this.runner.cardState(),
      pregame: this.runner.pregame,
      lobby: this.phase === 'lobby',
      over: this.phase === 'over',
      sim: g.simNow,
      book: {
        balances: this.book.balances(MANAGERS.length),
        hasBet: this.book.hasBet(MANAGERS.length),
        markets: this.maker.marketsForState(),
        bets: this.book.allBets().map(b => ({ mkt: b.mkt, i: b.mgr, stake: b.stake, opt: b.opt })),
        sealed: this.book.sealed,
        eligible: this.book.eligible(MANAGERS.length),
        redemptions: this.book.redemptions(),
      },
    };
  }

  private keyframe() {
    this.keyframes.push({ stream: this.streamMs, seq: this.msgSeq, state: this.captureState() });
    const cutoff = this.streamMs - RETAIN_MS;
    while (this.keyframes.length > 2 && this.keyframes[0].stream < cutoff) this.keyframes.shift();
    const floor = this.keyframes[0].seq;
    while (this.msgLog.length && this.msgLog[0].seq <= floor) this.msgLog.shift();
  }

  // ---------- clients ----------

  private broadcast(msg: ServerMsg) {
    // line-drop is logged too — a rejoining client replays the retraction
    // right after the lines it revokes. Book messages are logged so delayed
    // rejoiners rebuild balances/markets between keyframe and render clock.
    if (msg.t === 'snap' || msg.t === 'evt' || msg.t === 'line' || msg.t === 'line-drop'
        || msg.t === 'market' || msg.t === 'market-prog' || msg.t === 'market-result' || msg.t === 'bank') {
      this.msgLog.push({ stream: this.streamMs, seq: ++this.msgSeq, msg });
    }
    const raw = JSON.stringify(msg);
    for (const c of this.clients) {
      if (c.joined && c.ws.readyState === c.ws.OPEN) c.ws.send(raw);
    }
  }

  // snapshots: full fidelity for the render views, slimmed to 2Hz with no
  // walker array for companion phones (they only track agents + clocks)
  private sendSnap() {
    const snap = this.buildSnap();
    this.msgLog.push({ stream: this.streamMs, seq: ++this.msgSeq, msg: snap });
    const raw = JSON.stringify(snap);
    this.snapCount++;
    const slim = this.snapCount % 6 === 0 ? JSON.stringify({ ...snap, z: [] }) : null;
    for (const c of this.clients) {
      if (!c.joined || c.ws.readyState !== c.ws.OPEN) continue;
      if (c.role === 'companion') { if (slim) c.ws.send(slim); }
      else c.ws.send(raw);
    }
  }

  private welcome(c: Client) {
    // newest keyframe old enough for this client's delay, so its replay
    // window covers the whole render-clock runway
    const target = this.streamMs - c.delayMs;
    let kf = this.keyframes[0];
    for (const k of this.keyframes) if (k.stream <= target) kf = k;
    let replay = this.msgLog.filter(m => m.seq > kf.seq).map(m => m.msg);
    let key = kf.state;
    if (c.role === 'companion') {
      // phones don't render walkers and don't interpolate — thin the replay
      const snaps = replay.filter(m => m.t === 'snap');
      const keep = new Set(snaps.filter((_, i) => i % 6 === 0 || i === snaps.length - 1));
      const thin: ServerMsg[] = [];
      for (const m of replay) {
        if (m.t !== 'snap') thin.push(m);
        else if (keep.has(m)) thin.push({ ...m, z: [] });
      }
      replay = thin;
      key = { ...kf.state, zombies: [] };
    }
    c.ws.send(JSON.stringify({
      t: 'welcome', stream: this.streamMs,
      you: {
        role: c.role, delayMs: c.delayMs, mgr: c.mgr,
        // your open slips survive server restarts — the page rebuilds them
        ...(c.mgr !== null ? {
          bets: this.book.betsFor(c.mgr).map(b => ({ mkt: b.mkt, opt: b.opt, stake: b.stake, odds: b.odds })),
        } : {}),
      },
      live: LIVE, tts: TTS_LIVE, model: MODEL,
      whammies: WHAMMIES, roster: ROSTER,
      key, keyStream: kf.stream, replay,
    } satisfies ServerMsg));
    // balances aren't in the replay window — hand the joiner the latest poll
    const u = this.usage.current;
    if (u.or || u.el) c.ws.send(JSON.stringify({ t: 'usage', ...u } satisfies ServerMsg));
    log(`welcome ${c.role} (delay ${c.delayMs}ms, keyframe ${(this.streamMs - kf.stream) / 1000 | 0}s back, ${replay.length} replay msgs)`);
  }

  connect(ws: WebSocket) {
    const client: Client = { ws, role: 'obs', delayMs: 0, joined: false, mgr: null };
    this.clients.add(client);
    ws.on('message', raw => {
      let msg: ClientMsg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      try {
        if (msg.t === 'join') {
          client.role = msg.role;
          if (PRODUCER_KEY && client.role === 'producer' && msg.key !== PRODUCER_KEY) {
            client.role = 'obs';   // wrong/no key: the view works, the controls don't
          }
          // companions ride the configured broadcast delay unless overridden
          let asked = msg.delayMs < 0 && msg.role === 'companion' ? COMPANION_DELAY_MS : msg.delayMs;
          // key-guarded (= public) rigs also refuse live-edge peeking: a
          // delay-0 obs view is a betting exploit (watch the outcome at the
          // live edge, bet on your phone before ITS lock), not a preference
          if (PRODUCER_KEY && client.role !== 'producer') asked = Math.max(asked, COMPANION_DELAY_MS);
          client.delayMs = Math.max(0, Math.min(45000, asked | 0));
          client.mgr = msg.token ? this.book.mgrForToken(msg.token) : null;
          client.joined = true;
          this.welcome(client);
        } else if (msg.t === 'bet') {
          if (client.mgr === null) return;   // spectators watch, managers bet
          // the bettor's own render clock decides whether the window is open
          const res = this.maker.placeBet(
            client.mgr, msg.mkt, String(msg.opt), Number(msg.stake),
            this.streamMs - client.delayMs);
          ws.send(JSON.stringify({
            t: 'bet-ack', ok: res.ok, mkt: msg.mkt, balance: res.balance, err: res.err,
          } satisfies ServerMsg));
          if (res.ok) log(`bet: ${MANAGERS[client.mgr].name} ${msg.stake} on ${msg.mkt}/${msg.opt}`);
        } else if (msg.t === 'redeem') {
          if (client.mgr === null) return;   // the store knows no spectators
          const res = this.book.redeem(client.mgr, msg.item);
          ws.send(JSON.stringify({
            t: 'redeem-ack', ok: res.ok, item: msg.item,
            balance: this.book.balance(client.mgr),
            ...(res.ok ? {} : { err: res.err }),
          } satisfies ServerMsg));
          if (res.ok) {
            // the broadcast entry updates every phone (stamps, balances, the
            // party ledger). Streams frozen post-show fold it immediately.
            this.broadcast({ t: 'bank', stream: this.streamMs, entries: [res.entry] });
            log(`redeem: ${MANAGERS[client.mgr].name} bought ${msg.item} — balance ${this.book.balance(client.mgr)}`);
          }
        } else if (msg.t === 'cmd') {
          // START is open to every joined view on a trusted (local/LAN) rig —
          // it's a no-op once the show is live. A key-guarded public rig
          // can't afford that: a stray visitor pressing START ignites the
          // real LLM + TTS spend, so there even START stays producer-only.
          if ((msg.cmd !== 'start' || PRODUCER_KEY) && client.role !== 'producer') return;
          this.command(msg, client.role);
        }
      } catch (err) {
        log(`error handling ${msg.t}: ${err}`);
      }
    });
    ws.on('close', () => {
      this.clients.delete(client);
      log(`client left (${client.role})${TTS_LIVE ? ` — ${ttsSpent()} TTS chars this session` : ''}`);
    });
    ws.on('error', err => log(`ws error: ${err.message}`));
  }

  private command(msg: Extract<ClientMsg, { t: 'cmd' }>, role: Role) {
    log(`${role} cmd: ${msg.cmd}${msg.n ? ' ' + msg.n : ''}`);
    if (msg.cmd === 'start') {
      // lobby → live: the same reset/rebuild/re-welcome as restart, but this
      // build fires the opening (pregame hype or PA + cold open)
      if (this.phase !== 'lobby') return;
      if (this.book.sealed) { log('start refused — the book is sealed ([W] on the producer view unseals)'); return; }
      this.rebuild(() => this.buildMatch(msg.pregame ?? false));
    } else if (msg.cmd === 'seal' || msg.cmd === 'unseal') {
      // the event is final — betting closes for good, the whammy store opens.
      // Refused mid-match: seal after the finale (or from the lobby any time
      // later, e.g. a draft-day boot). Works in lobby, hence above that gate.
      // The flip travels as a stream event (msgLog'd, replayed) — connected
      // phones fold it, rejoiners replay it, fresh joins get keyframe state.
      const on = msg.cmd === 'seal';
      if (on && this.phase === 'live' && !this.game.ended) { log('seal refused — match still running'); return; }
      if (on === this.book.sealed) return;
      if (on) this.book.seal(); else this.book.unseal();
      this.emitShow({ t: 'sealed', simMs: this.game.simNow, on });
    } else if (msg.cmd === 'restart') {
      // back to the start screen (and a fresh world roll), not straight to air
      this.rebuild(() => this.buildMatch(false, true));
    } else if (this.phase !== 'live') {
      return;                          // frozen clock — nothing to command
    } else if (msg.cmd === 'pause') {
      this.paused = true;
      this.broadcast({ t: 'pause', on: true, stream: this.streamMs });
    } else if (msg.cmd === 'resume') {
      this.paused = false;
      this.broadcast({ t: 'pause', on: false, stream: this.streamMs });
    } else if (msg.cmd === 'speed') {
      this.game.speedMult = [1, 2, 4].includes(msg.n ?? 1) ? msg.n! : 1;
    } else if (msg.cmd === 'skip') {
      this.runner.skip();
    } else if (msg.cmd === 'void') {
      // producer veto: pull the open live market, refund every stake
      if (!this.maker.voidCurrent()) log('void: no open live market');
    }
  }

  private rebuild(build: () => void) {
    this.broadcast({ t: 'reset' });
    build();
    for (const c of this.clients) if (c.joined) this.welcome(c);
  }

  // ---------- companion HTTP (same port as the ws — one tunnel/deploy) ----------

  http(req: IncomingMessage, res: ServerResponse) {
    const url = (req.url ?? '/').split('?')[0];
    // /b/<token> = the companion app; /b/<token>/store = same app opening on
    // the whammy store view (the page reads its path client-side)
    const bMatch = url.match(/^\/b\/([A-Za-z0-9_-]+)(\/store)?$/);
    if (bMatch) {
      // the page itself is identical for everyone — the token in the URL is
      // read client-side and presented at the ws join; unknown tokens get the
      // spectator view rather than a closed door
      try {
        const html = readFileSync(pathJoin(SIDECAR_DIR, 'companion.html'));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(html);
      } catch {
        res.writeHead(500, { 'content-type': 'text/plain' });
        res.end('companion page missing');
      }
      return;
    }
    const headOnly = req.method === 'HEAD';
    if (req.method === 'GET' || headOnly) {
      // the producer's link sheet: every manager's magic link, as
      // clipboard-ready JSON — no log spelunking. Computed fresh from the
      // live book, so token rotation (book:nuke) can't leave a stale file
      // behind. The links ARE betting identities, so on a key-guarded rig
      // the sheet demands the same key as the controls.
      if (url === '/links') {
        const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
        if (PRODUCER_KEY && q.get('key') !== PRODUCER_KEY) {
          res.writeHead(404, { 'content-type': 'text/plain' });
          res.end('nothing here but walkers');
          return;
        }
        const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0] === 'https' ? 'https' : 'http';
        const base = `${proto}://${req.headers.host ?? `localhost:${PORT}`}`;
        const links = this.book.tokens()
          .sort((a, b) => a.mgr - b.mgr)
          .map(({ token, mgr }) => ({ manager: MANAGERS[mgr].name, url: `${base}/b/${token}` }));
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(links, null, 2));
        return;
      }
      // the league reports. /draft-room = the committed draft-crimes page;
      // /recap = the newest night page recap:page rendered into LORE_DIR —
      // explicit routes on purpose: the rest of data/ (dossiers, almanac,
      // tapes) is league-private and stays unserved.
      if (url === '/draft-room') {
        if (this.sendFile(pathJoin(SIDECAR_DIR, '..', 'data', 'lore', 'draft-room.html'), 'no-store', headOnly, res)) return;
      }
      if (url === '/recap') {
        const page = newestNightPage();
        if (page && this.sendFile(page, 'no-store', headOnly, res)) return;
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('no night recorded yet — the recap appears here after a show runs (npm run recap:page).');
        return;
      }
      // the built client + art (deployed rigs; dev rigs run the client off
      // vite and this quietly finds no dist/ to serve)
      if (this.serveStatic(url, headOnly, res)) return;
    }
    if (url === '/' || url === '/b' || url === '/b/') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('OUTBREAK NIGHT — this is the companion server. Use your personal link (/b/<your-token>).');
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('nothing here but walkers');
  }

  // Static files for the one-origin deploy: dist/ (the vite build, hashed
  // bundle under /bundle/) and assets/ (art + audio the client fetches by URL
  // at runtime — vite never bundles those). Only these two roots are ever
  // exposed; anything else falls through to the 404.
  private serveStatic(url: string, headOnly: boolean, res: ServerResponse): boolean {
    let rel: string;
    try { rel = decodeURIComponent(url); } catch { return false; }
    let root: string, sub: string, cache: string;
    if (rel === '/') {
      root = DIST_DIR; sub = 'index.html'; cache = 'no-store';   // deploys land instantly
    } else if (rel.startsWith('/assets/')) {
      root = ASSETS_DIR; sub = rel.slice('/assets/'.length); cache = 'public, max-age=86400';
    } else {
      root = DIST_DIR; sub = rel.slice(1);
      // vite's content-hashed bundle is immutable by construction
      cache = rel.startsWith('/bundle/') ? 'public, max-age=31536000, immutable' : 'public, max-age=86400';
    }
    const file = pathResolve(root, sub);
    if (file !== root && !file.startsWith(root + sep)) return false;   // no ../ escapes
    return this.sendFile(file, cache, headOnly, res);
  }

  private sendFile(file: string, cache: string, headOnly: boolean, res: ServerResponse): boolean {
    let st; try { st = statSync(file); } catch { return false; }
    if (!st.isFile()) return false;
    res.writeHead(200, {
      'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'content-length': st.size,
      'cache-control': cache,
    });
    if (headOnly) { res.end(); return true; }
    createReadStream(file).pipe(res);
    return true;
  }

  logLinks(base: string, title = 'companion magic links:') {
    log(title);
    for (const { token, mgr } of this.book.tokens()) {
      log(`  ${MANAGERS[mgr].name.padEnd(8)} ${base}/b/${token}`);
    }
  }
}

// newest rendered night page — draft night may restart the show; the last
// complete run is the one that counted (same rule recap-page.mjs uses)
function newestNightPage(): string | null {
  let names: string[];
  try { names = readdirSync(LORE_DIR); } catch { return null; }
  const pages = names.filter(f => /^the-night-of-.*\.html$/.test(f))
    .map(f => pathJoin(LORE_DIR, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return pages[0] ?? null;
}

// first non-internal IPv4 — the address phones on the same LAN can reach
function lanIPv4(): string | null {
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return null;
}

const host = new Host();
const httpServer = createServer((req, res) => host.http(req, res));
const wss = new WebSocketServer({ server: httpServer });
wss.on('connection', ws => host.connect(ws));
httpServer.listen(PORT);
// deployed rigs (Railway sets RAILWAY_PUBLIC_DOMAIN) hand out the public
// https links — localhost/LAN addresses mean nothing off the box
const publicDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
const lan = publicDomain ? null : lanIPv4();
if (publicDomain) {
  host.logLinks(`https://${publicDomain}`, 'companion magic links (public):');
} else {
  host.logLinks(`http://localhost:${PORT}`);
  if (lan) host.logLinks(`http://${lan}:${PORT}`, 'phone links (same tokens, over the LAN — keep the port!):');
}

console.log(`[broadcast] authoritative sim listening on ${publicDomain ? `wss://${publicDomain} (local port ${PORT})` : `ws://localhost:${PORT}${lan ? ` + ws://${lan}:${PORT}` : ''}`} (companion pages on http)`);
console.log('[broadcast] LOBBY — waiting for the START button (any view) before the show rolls');
console.log(LIVE
  ? `[broadcast] booth LIVE via OpenRouter — model: ${MODEL} (override with BOOTH_MODEL)`
  : '[broadcast] booth MOCK MODE — no OPENROUTER_API_KEY, serving canned lines');
console.log(TTS_LIVE
  ? '[broadcast] VOICES LIVE via ElevenLabs (disable with TTS_OFF=1)'
  : '[broadcast] TTS off — browser speechSynthesis fallback');
