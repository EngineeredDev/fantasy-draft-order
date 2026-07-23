// The book: balances, bets and the ledger behind Outbreak Night betting.
// Everything money is an append-only journal entry tagged with the match it
// happened in — an abandoned match ([R] mid-run, a false start, a crash)
// reverses its entries wholesale while pre-event bets placed days earlier
// ride through untouched. Balances are always derived, never stored.
//
// Persistence is one JSON file (BOOK_FILE env overrides data/book.json so
// test servers never touch the real stakes), written atomically and
// debounced. Identity is a magic-link token per manager: the link IS the
// login, minted once and kept in the same file.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { BankEntry, BankWhy } from '../src/sim/protocol.ts';

export const START_BRAINS = 100;
export const PITY_FLOOR = 20;        // busted? the house reanimates you to here
export const MIN_STAKE = 5;
export const STASH_BRAINS = 25;      // a BRAIN STASH pickup, credited to the agent's owner
export const LIVE_BONUS = 50;        // played the pre slate? the house stakes your live betting

export interface PlacedBet {
  mgr: number; mkt: string; opt: string;
  stake: number; odds: number;       // odds locked at placement — retunes never touch old slips
  ts: number; matchId: number | null; // null = pre-event, survives match rollbacks
}

interface LedgerEntry {
  seq: number; ts: number; matchId: number | null;
  i: number; d: number; why: BankWhy; mkt?: string;
}

interface BookFile {
  v: 1;
  tokens: Record<string, number>;    // magic-link token → manager index
  bets: PlacedBet[];
  ledger: LedgerEntry[];
  // pre-event markets that have settled, and in which match — rollback undoes
  // exactly the ones tagged with the abandoned match
  settled: Record<string, { outcome: string; matchId: number }>;
  matchSeq: number;
  openMatch: number | null;          // a live match in progress (crash marker)
}

export class Book {
  private file: string;
  private data: BookFile;
  private seq = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private log: (msg: string) => void;

  constructor(managerCount: number, log: (msg: string) => void, file?: string) {
    this.log = log;
    this.file = file ?? process.env.BOOK_FILE ?? join(process.cwd(), 'data', 'book.json');
    this.data = this.load();
    this.ensureTokens(managerCount);
    this.seq = this.data.ledger.reduce((m, e) => Math.max(m, e.seq), 0);
    // crash recovery: a match that never completed reverses like an abandon
    if (this.data.openMatch !== null) {
      this.log(`book: match ${this.data.openMatch} never completed — rolling it back`);
      this.abandonOpenMatch();
    }
  }

  private load(): BookFile {
    if (existsSync(this.file)) {
      try {
        return JSON.parse(readFileSync(this.file, 'utf8')) as BookFile;
      } catch (err) {
        this.log(`book: ${this.file} unreadable (${err}) — starting fresh`);
      }
    }
    return { v: 1, tokens: {}, bets: [], ledger: [], settled: {}, matchSeq: 0, openMatch: null };
  }

  save(now = false) {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    const write = () => {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      writeFileSync(tmp, JSON.stringify(this.data, null, 1));
      renameSync(tmp, this.file);
    };
    if (now) write();
    else this.saveTimer = setTimeout(() => { this.saveTimer = null; write(); }, 250);
  }

  // ---------- identity ----------

  private ensureTokens(n: number) {
    const have = new Set(Object.values(this.data.tokens));
    let minted = 0;
    for (let i = 0; i < n; i++) {
      if (have.has(i)) continue;
      this.data.tokens[randomBytes(6).toString('base64url')] = i;
      minted++;
    }
    if (minted) { this.log(`book: minted ${minted} magic-link tokens`); this.save(true); }
  }

  mgrForToken(token: string): number | null {
    return this.data.tokens[token] ?? null;
  }

  tokens(): { token: string; mgr: number }[] {
    return Object.entries(this.data.tokens).map(([token, mgr]) => ({ token, mgr }));
  }

  // ---------- balances (always derived) ----------

  balances(n: number): number[] {
    const b = Array<number>(n).fill(START_BRAINS);
    for (const e of this.data.ledger) if (e.i < n) b[e.i] += e.d;
    return b;
  }

  balance(i: number): number {
    return this.balances(i + 1)[i];
  }

  hasBet(n: number): boolean[] {
    const h = Array<boolean>(n).fill(false);
    for (const b of this.data.bets) if (b.mgr < n) h[b.mgr] = true;
    return h;
  }

  betsFor(mgr: number): PlacedBet[] {
    return this.data.bets.filter(b => b.mgr === mgr);
  }

  // managers with ≥1 pre-event slip (matchId null = placed before any match)
  preBettors(): number[] {
    return [...new Set(this.data.bets.filter(b => b.matchId === null).map(b => b.mgr))]
      .sort((a, b) => a - b);
  }

  betsOn(mkt: string): PlacedBet[] {
    return this.data.bets.filter(b => b.mkt === mkt);
  }

  allBets(): PlacedBet[] {
    return this.data.bets.slice();
  }

  settledOutcome(mkt: string): string | null {
    return this.data.settled[mkt]?.outcome ?? null;
  }

  // ---------- the journal ----------

  private post(i: number, d: number, why: BankWhy, matchId: number | null, mkt?: string): BankEntry {
    this.data.ledger.push({ seq: ++this.seq, ts: Date.now(), matchId, i, d, why, mkt });
    return { i, d, why, mkt };
  }

  placeBet(mgr: number, mkt: string, opt: string, stake: number, odds: number,
           matchId: number | null): { ok: true; entry: BankEntry } | { ok: false; err: string } {
    stake = Math.floor(stake);
    if (!Number.isFinite(stake) || stake < MIN_STAKE) return { ok: false, err: `minimum stake is ${MIN_STAKE}` };
    if (this.data.bets.some(b => b.mgr === mgr && b.mkt === mkt)) return { ok: false, err: 'already riding this one' };
    if (stake > this.balance(mgr)) return { ok: false, err: 'not enough brains' };
    this.data.bets.push({ mgr, mkt, opt, stake, odds, ts: Date.now(), matchId });
    const entry = this.post(mgr, -stake, 'bet', matchId, mkt);
    this.save();
    return { ok: true, entry };
  }

  // winners are credited stake × odds (their stake was debited at placement);
  // returns the credit entries for the broadcast
  settleMarket(mkt: string, outcome: string, matchId: number, isPre: boolean): BankEntry[] {
    const entries: BankEntry[] = [];
    for (const b of this.betsOn(mkt)) {
      if (b.opt !== outcome) continue;
      entries.push(this.post(b.mgr, Math.round(b.stake * b.odds), 'win', matchId, mkt));
    }
    if (isPre) this.data.settled[mkt] = { outcome, matchId };
    this.save();
    return entries;
  }

  voidMarket(mkt: string, matchId: number | null): BankEntry[] {
    const entries: BankEntry[] = [];
    for (const b of this.betsOn(mkt)) {
      entries.push(this.post(b.mgr, b.stake, 'refund', matchId, mkt));
    }
    this.save();
    return entries;
  }

  credit(i: number, d: number, why: BankWhy, matchId: number | null, mkt?: string): BankEntry {
    const e = this.post(i, d, why, matchId, mkt);
    this.save();
    return e;
  }

  // the reanimation clause: any bettor under the floor gets topped back up
  pityCheck(n: number): BankEntry[] {
    const bal = this.balances(n);
    const played = this.hasBet(n);
    const entries: BankEntry[] = [];
    for (let i = 0; i < n; i++) {
      if (played[i] && bal[i] < PITY_FLOOR) {
        entries.push(this.post(i, PITY_FLOOR - bal[i], 'pity', this.data.openMatch));
      }
    }
    if (entries.length) this.save();
    return entries;
  }

  // ---------- match lifecycle ----------

  beginMatch(): number {
    if (this.data.openMatch !== null) this.abandonOpenMatch();
    this.data.openMatch = ++this.data.matchSeq;
    this.save(true);
    return this.data.openMatch;
  }

  completeMatch() {
    this.data.openMatch = null;
    this.save(true);
  }

  // reverse everything the abandoned match did: its ledger entries vanish,
  // its live-market bets never happened, pre-event markets it settled reopen
  abandonOpenMatch(): string[] {
    const m = this.data.openMatch;
    if (m === null) return [];
    const reopened = Object.entries(this.data.settled)
      .filter(([, s]) => s.matchId === m).map(([id]) => id);
    for (const id of reopened) delete this.data.settled[id];
    const dropped = this.data.ledger.filter(e => e.matchId === m).length;
    this.data.ledger = this.data.ledger.filter(e => e.matchId !== m);
    this.data.bets = this.data.bets.filter(b => b.matchId !== m);
    this.data.openMatch = null;
    this.save(true);
    if (dropped || reopened.length) {
      this.log(`book: rolled back match ${m} (${dropped} ledger entries, ${reopened.length} pre-markets reopened)`);
    }
    return reopened;
  }

  get openMatch(): number | null { return this.data.openMatch; }
}
