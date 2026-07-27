// The night's record — the one file that outlives the broadcast.
//
// Everything the show is made of dies with the process. The draft order is a
// field on the server, the memorial cards are wire payloads, the eulogies are
// promised Lines consumed by a card that closes, and a live market's title
// ("NEXT OUT", and what option `y` actually meant) exists only as long as the
// Bookmaker holds it — the ledger keeps `L3-7` and nothing else. So the
// artifact page the league keeps can't be generated from data/book.json alone:
// book.json is the money, this is the night.
//
// Written ONCE, synchronously, when THE ORDER IS SET closes. Everything the
// postgame needs has been assembled by then and the show is over, so the write
// is off the critical path by construction. Money is deliberately NOT copied
// in — whammy redemptions happen hours later at the sealed store, so the page
// generator reads book.json fresh and joins on the market metadata kept here
// (scripts/recap-page.mjs).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SimEvent } from '../src/sim/events.ts';
import type { BoardRow, CardPayload, MarketState } from '../src/sim/protocol.ts';

export const RECAP_DIR = process.env.RECAP_DIR ?? join(process.cwd(), 'data', 'recaps');

export interface RecapLine { s: string; t: string }

// death facts come off the sim event (it carries `betrayal`, which the obit
// card payload doesn't); the epitaph and the eulogy come off the ceremony
export interface RecapObit {
  elimNo: number; pickNo: number; id: number;
  cause: string; byLabel: string | null; byId: number | null; betrayal: boolean;
  simSec: number; zKills: number; kills: number; weapon: string;
  epitaph: string;
  lines: RecapLine[];
}

export type RecapBeat =
  | { at: number; t: 'death'; id: number; cause: string; byLabel: string | null;
      betrayal: boolean; elimNo: number; pickNo: number }
  | { at: number; t: 'worldevent'; kind: string; label: string }
  | { at: number; t: 'pact'; aId: number; bId: number }
  | { at: number; t: 'betrayal'; aId: number; bId: number; byId: number | null }
  | { at: number; t: 'rise'; id: number }
  | { at: number; t: 'gameover'; winnerId: number; allDead: boolean };

export interface RecapManager {
  i: number; name: string; color: string; tag?: string; lore?: string;
}

export interface RecapMeta {
  matchId: number | null;
  startedAt: string;
  turbo: boolean; live: boolean; tts: boolean; model: string;
  managers: RecapManager[];
}

export class Recap {
  private meta: RecapMeta;
  private beats: RecapBeat[] = [];
  private deaths = new Map<number, Omit<RecapObit, 'epitaph' | 'lines'>>();
  private epitaphs = new Map<number, string>();
  private lines = new Map<string, RecapLine[]>();      // card tag → its lines
  private champ: Extract<CardPayload, { kind: 'champ' }> | null = null;
  private order: { rows: BoardRow[]; footer?: string } | null = null;
  private bookBoard: { rows: BoardRow[]; notes: string[] } | null = null;
  private written = false;

  constructor(meta: RecapMeta) {
    this.meta = meta;
  }

  // ---------- intake ----------

  noteSim(e: SimEvent) {
    const at = e.simMs / 1000 | 0;
    switch (e.t) {
      case 'death':
        this.deaths.set(e.elimNo, {
          elimNo: e.elimNo, pickNo: e.pickNo, id: e.id,
          cause: e.cause, byLabel: e.byLabel, byId: e.byId, betrayal: e.betrayal,
          simSec: e.simSec, zKills: e.zKills, kills: e.kills, weapon: e.weapon,
        });
        this.beats.push({ at, t: 'death', id: e.id, cause: e.cause, byLabel: e.byLabel,
          betrayal: e.betrayal, elimNo: e.elimNo, pickNo: e.pickNo });
        break;
      case 'worldevent': {
        const label = e.kind === 'supply' ? `crate down near the ${e.poiName}`
          : e.kind === 'breach' ? `the ${e.side} fence gave way — ${e.n} more inside`
          : 'the grid went down';
        this.beats.push({ at, t: 'worldevent', kind: e.kind, label });
        break;
      }
      case 'pact':
        this.beats.push({ at, t: 'pact', aId: e.aId, bId: e.bId });
        break;
      case 'pact-end':
        // a pact that simply expires is bookkeeping; a pact somebody TURNED is
        // the story, so only betrayals reach the timeline
        if (e.betrayal) this.beats.push({ at, t: 'betrayal', aId: e.aId, bId: e.bId, byId: e.byId });
        break;
      case 'rise':
        this.beats.push({ at, t: 'rise', id: e.id });
        break;
      case 'gameover':
        this.beats.push({ at, t: 'gameover', winnerId: e.winnerId, allDead: e.allDead });
        break;
      default:
        break;
    }
  }

  // the ceremony cards, read straight off the wire payloads the room saw
  noteCard(card: CardPayload) {
    if (card.kind === 'obit') {
      this.epitaphs.set(card.elimNo, card.epitaph);
    } else if (card.kind === 'champ') {
      this.champ = card;
    } else if (card.kind === 'board') {
      if (card.board === 'order') this.order = { rows: card.rows, footer: card.footer };
      else this.bookBoard = { rows: card.rows, notes: card.notes ?? [] };
    }
  }

  // card-tagged lines only: those are the eulogies and the postgame calls.
  // Untagged booth banter is the full transcript, which is the rehearsal
  // harness's job, not the artifact page's.
  noteLine(L: { tag?: string; s: string; text: string }) {
    if (!L.tag) return;
    const arr = this.lines.get(L.tag) ?? [];
    arr.push({ s: L.s, t: L.text });
    this.lines.set(L.tag, arr);
  }

  // ---------- the write ----------

  write(opts: { markets: MarketState[]; durationSec: number; dir?: string }): string | null {
    if (this.written) return null;
    this.written = true;

    const obits: RecapObit[] = [...this.deaths.values()]
      .sort((a, b) => a.elimNo - b.elimNo)
      .map(d => ({
        ...d,
        epitaph: this.epitaphs.get(d.elimNo) ?? '',
        lines: this.lines.get(`obit-${d.elimNo}`) ?? [],
      }));

    const doc = {
      v: 1 as const,
      matchId: this.meta.matchId,
      startedAt: this.meta.startedAt,
      endedAt: new Date().toISOString(),
      durationSec: opts.durationSec,
      turbo: this.meta.turbo, live: this.meta.live, tts: this.meta.tts, model: this.meta.model,
      managers: this.meta.managers,
      champion: this.champ && {
        id: this.champ.id, allDead: this.champ.allDead, simSec: this.champ.simSec,
        zKills: this.champ.zKills, kills: this.champ.kills, weapon: this.champ.weapon,
        quote: this.champ.quote, lines: this.lines.get('fin-champ') ?? [],
      },
      order: this.order?.rows ?? [],
      orderFooter: this.order?.footer ?? null,
      obits,
      bookBoard: this.bookBoard && {
        ...this.bookBoard, lines: this.lines.get('fin-book') ?? [],
      },
      orderLines: this.lines.get('fin-order') ?? [],
      // every market this match ever opened, with its title, question and
      // option labels — the only place `L3-7` / opt `y` can ever be read back
      markets: opts.markets,
      timeline: this.beats,
    };

    const dir = opts.dir ?? RECAP_DIR;
    const day = doc.endedAt.slice(0, 10);
    const file = join(dir, `night-${day}-match${this.meta.matchId ?? 0}.json`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify(doc, null, 1));
    return file;
  }
}
