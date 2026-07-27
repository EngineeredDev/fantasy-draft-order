// The broadcast stream protocol — shared by the sidecar (authoritative
// server) and every renderer (OBS view, producer view, companion site).
// Pure types + tiny helpers; no Phaser, no DOM, no Node.
//
// The one true clock is streamMs: wall-clock milliseconds since match start,
// accumulated only while the server is unpaused. Every snapshot, event and
// booth line is stamped with it; a renderer at delay D shows the world as of
// (live streamMs - D) and airs each line when its render clock reaches the
// line's airAt. simMs (the game-logic clock) rides along for the T+ display
// and animation phase — it freezes under ceremony cards while streamMs runs.
import type { AgentState, DeathCause, NamedZombie, Weapon } from './types.ts';
import type { LootType } from './town.ts';
import type { SimEvent } from './events.ts';

export const PROTOCOL_VERSION = 10;
export const DEFAULT_PORT = 7777;
export const SNAP_HZ = 12;
export const KEYFRAME_MS = 5000;

export type Role = 'obs' | 'producer' | 'companion';
export type Speaker = 'brick' | 'howie' | 'mort' | 'pa' | 'hype';

// estimated speech length for lines without rendered audio (speechSynthesis
// fallback) — the same formula the browser has always used
export const estMs = (text: string) => 600 + text.split(/\s+/).length * 340;

// ElevenLabs renders are CBR mp3_44100_128 → duration is just size/bitrate.
// base64 length → bytes → ms. Close enough for scheduling (±1 frame).
export function mp3DurMs(b64: string): number {
  let pad = 0;
  if (b64.endsWith('==')) pad = 2;
  else if (b64.endsWith('=')) pad = 1;
  const bytes = b64.length * 3 / 4 - pad;
  return bytes * 8 / 128000 * 1000;
}

// ---------- snapshots ----------

export interface AgentSnap {
  i: number; x: number; y: number;
  st: AgentState; hp: number; sta: number;
  wpn: Weapon; mk: number; fc: number; ht: number; rs: 0 | 1;
  al: number;               // current ally's agent id, -1 when unallied
  // camera framing: what they're locked onto ('a' survivor / 'z' zombie)
  tg: ['a' | 'z', number] | 0;
}
export interface ZombieSnap { i: number; x: number; y: number; fc: number }

export interface SnapMsg {
  t: 'snap';
  stream: number; sim: number;
  a: AgentSnap[];
  z: ZombieSnap[];          // living walkers only — corpses never move again
  siren: 0 | 1; blackout: 0 | 1; ended: 0 | 1;
  flare: { x: number; y: number; until: number } | null;
}

// ---------- full state (welcome / periodic keyframe) ----------

export interface FullAgent {
  id: number; x: number; y: number; state: AgentState; hp: number; stamina: number;
  weapon: Weapon; medkits: number; facing: number; heat: number;
  risen: boolean; deathCause: DeathCause | null; kills: number; zKills: number;
}
export interface FullZombie {
  id: number; x: number; y: number; dead: boolean; facing: number;
  named: NamedZombie | null; skinSeed: number;
}
export interface FullLoot { id: number; x: number; y: number; type: LootType; at: string; taken: boolean }
export interface BoardLock { pick: number; id: number; icon: string }

export interface FullState {
  agents: FullAgent[];
  zombies: FullZombie[];
  loot: FullLoot[];
  elim: number[];                     // agent ids, first out first
  locks: BoardLock[];
  siren: boolean; blackout: boolean; ended: boolean;
  flare: { x: number; y: number; until: number } | null;
  winner: { id: number; allDead: boolean } | null;
  card: CardState | null;             // takeover card currently on screen
  pregame: boolean;
  lobby: boolean;                     // armed and waiting — START begins the show
  // the last card is down and the rig has parked. Distinct from `ended`: the
  // sim is decided at the final death, but the show runs on for the champion,
  // the book and THE ORDER IS SET. Companions only drop their live surfaces
  // once this flips, so a phone never gets ahead of the broadcast's own finale.
  over: boolean;
  sim: number;                        // simMs at capture
  book: BookState;                    // balances + markets as of this keyframe
}

// ---------- takeover cards (server-run ceremony) ----------

export interface ObitCard {
  kind: 'obit'; tag: string;
  id: number; cause: DeathCause; byLabel: string | null;
  elimNo: number; pickNo: number; simSec: number;
  zKills: number; kills: number; weapon: Weapon;
  epitaph: string;
}
export interface EventCardP {
  kind: 'event' | 'hype'; tag: string;
  icon: string; title: string; subtitle: string; flavor: string;
  header?: string;
  portraitIndex?: number;
  titleColor?: string;
  // hype (saga-intro) extras: full stat block for the bars, the epithet line,
  // and the career-lore line (from managers.ts tape entries)
  stats?: { agg: number; loy: number; lck: number; cwd: number };
  tagline?: string;
  lore?: string;
}
// The champion card: the memorial card inverted. Same 5:7 frame and the same
// entrance, but the living portrait never turns, the team color holds instead
// of bleeding to red, and a crown stamps where the ☠ would. `quote` is the
// press-conference line written in the winner's own voice — card chrome the
// booth answers, never something the booth reads aloud.
export interface ChampCard {
  kind: 'champ'; tag: string;
  id: number; allDead: boolean;
  simSec: number; zKills: number; kills: number; weapon: Weapon;
  quote: string;
}

// The postgame boards — one renderer, two skins: what the night did to the
// book, and the finished draft order. Rows carry manager INDEXES; names and
// colors come from the client's MANAGERS table, so the wire stays small.
export interface BoardRow {
  rank: number;             // standings place / pick number
  id: number;               // manager index
  value?: string;           // '412' — the book board's balance column
  delta?: number;           // net against the 100 everyone started with
  icon?: string;            // cause icon — the order board's right column
}
export interface BoardCard {
  kind: 'board'; tag: string;
  board: 'book' | 'order';
  title: string;
  rows: BoardRow[];
  notes?: string[];         // superlative lines under the rule (book)
  footer?: string;
}

export type CardPayload = ObitCard | EventCardP | ChampCard | BoardCard;
export interface CardState { card: CardPayload; openedAt: number }

// ---------- show events: sim events + presentation beats ----------

export type ShowEvent =
  | SimEvent
  | { t: 'killcam'; simMs: number; id: number; ms: number }
  | { t: 'card-open'; simMs: number; card: CardPayload }
  | { t: 'card-count'; simMs: number; tag: string; ms: number }   // 3-2-1 on the obit
  | { t: 'card-close'; simMs: number; tag: string; hard: boolean }
  | { t: 'board-lock'; simMs: number; pick: number; id: number; icon: string }
  | { t: 'hot'; simMs: number; kind: 'mauled' | 'brawl' | 'down'; id: number; text: string }
  | { t: 'pregame'; simMs: number; on: boolean }
  // producer sealed (or unsealed) the book — the whammy store flips with it
  | { t: 'sealed'; simMs: number; on: boolean };

// ---------- the book (betting) ----------
//
// Everything the book does rides the same delayed timeline as the rest of the
// broadcast: markets, results and balance changes are stream-stamped and only
// fold into a view when its render clock reaches them, so phones and the OBS
// overlay always agree and nobody sees a settlement the room hasn't. Bet
// LOCKS are enforced server-side against the bettor's render clock (live
// stream minus their delay), so the window is the same length for everyone.

export interface MarketOption { id: string; label: string; odds: number }  // decimal multiplier

export interface MarketState {
  id: string;
  kind: 'pre' | 'live';
  group?: 'podium' | 'props' | 'personal';   // companion layout hint (pre only)
  forIdx?: number;          // personal markets (YOUR NUMBER): only shown to this manager
  title: string;            // 'FIRST BLOOD'
  q: string;                // the question line
  options: MarketOption[];
  opensAt: number;          // stream ms (0 for pre-event)
  locksAt: number | null;   // stream ms; null = locks when the match starts (pre-event)
  // live counter markets (kill counter): n counts only post-lock events
  progress?: { n: number; goal: number } | null;
  status: 'open' | 'settled' | 'void';
  outcome?: string | null;  // winning option id once settled
}

// public per-manager book state — balances are the leaderboard, stakes are
// table talk; the league has no secrets
export interface BookState {
  balances: number[];       // by manager index
  hasBet: boolean[];        // placed ≥1 bet ever (the whammy-store gate)
  markets: MarketState[];   // pre-event slate + live markets still on screen
  // every open slip on the book — bank msgs older than the replay window are
  // pruned, so rejoiners need the full picture of who's riding what
  bets: { mkt: string; i: number; stake: number; opt: string }[];
  // the whammy store: sealed = the event is final and redemptions are open.
  // eligible = who the store would open for (final verdict once sealed,
  // on-pace preview before). Redemptions are ledger-derived, reboot-proof.
  sealed: boolean;
  eligible: boolean[];
  redemptions: RedemptionEntry[];
}

export interface RedemptionEntry { mgr: number; item: string; price: number; ts: number }

// the draft-night menu — static per boot, rides the welcome (not keyframes)
export interface WhammyItem { id: string; name: string; price: number; fx: string }

// the tale of the tape, wired for the phone: the companion draws its own
// pre-event hype card and doesn't bundle managers.ts, so the card copy rides
// the welcome (static per boot, like the whammy menu). Spoiler-free by
// construction — it's all pregame lore.
export interface RosterEntry {
  name: string;
  color: string;                                  // '#rrggbb' team primary
  agg: number; loy: number; lck: number; cwd: number;
  tag?: string; lore?: string;                    // saga-card epithet + career line
}

export type BankWhy = 'bet' | 'win' | 'refund' | 'stash' | 'pity' | 'bonus' | 'redeem';

export interface BankEntry { i: number; d: number; why: BankWhy; mkt?: string; opt?: string }

export interface MarketMsg { t: 'market'; stream: number; m: MarketState }
export interface MarketProgMsg { t: 'market-prog'; stream: number; id: string; n: number }
export interface MarketResultMsg {
  t: 'market-result'; stream: number; id: string;
  outcome: string | 'void';
  deltas: BankEntry[];      // win/refund credits (stakes were debited at placement)
  roast?: string;           // canned one-liner for the result card
}
export interface BankMsg { t: 'bank'; stream: number; entries: BankEntry[] }

// ---------- account meters ----------

// What the show is burning at the two paid services. Measured in the sidecar
// (the API keys live there and stay there) and pushed to the producer HUD
// out-of-band — these numbers are about right now, not about the delayed
// picture on screen, so they never ride the msgLog or the delay buffer.
export interface UsageInfo {
  or: {
    balance: number;      // USD left on the OpenRouter account
    spent: number;        // USD this key has burned since the sidecar came up
    keyTotal: number;     // USD this key has burned all-time
  } | null;
  el: {
    left: number;         // ElevenLabs credits left in the cycle
    limit: number;        // credits the cycle started with
    spent: number;        // credits burned since the sidecar came up
    resetUnix: number;    // when the cycle rolls over
    tier: string;
  } | null;
  stale: boolean;         // last poll failed — these are the last good numbers
}
export interface UsageMsg extends UsageInfo { t: 'usage' }

// ---------- wire messages ----------

export interface LineMsg {
  t: 'line';
  id: number;               // for revocation
  stream: number;           // when it was authored (live edge)
  airAt: number;            // when it should air on the viewer timeline
  s: Speaker;
  text: string;
  a?: string;               // base64 MP3; absent => speechSynthesis fallback
  durMs: number;            // real audio duration, or estMs(text)
  tag?: string;             // card-tagged: airs only while its card is open
  hot?: boolean;            // cutaway lane (stinger + live call)
  stinger?: boolean;        // skip if it wouldn't interrupt actual speech
  cut?: boolean;            // hard-stop any playing untagged line at air time
  who?: number[];           // subject agent ids — the camera frames them on air
}

export type ServerMsg =
  | { t: 'welcome'; stream: number;
      you: { role: Role; delayMs: number; mgr: number | null;    // mgr from magic-link token
             bets?: { mkt: string; opt: string; stake: number; odds: number }[] };
      live: boolean; tts: boolean; model: string;
      whammies: WhammyItem[];           // the store menu (static per boot)
      roster: RosterEntry[];            // the 14 as the phone's hype card draws them
      key: FullState; keyStream: number;
      replay: ServerMsg[] }             // snaps/evts/lines since the keyframe
  | SnapMsg
  | { t: 'evt'; stream: number; e: ShowEvent }
  | LineMsg
  | { t: 'line-drop'; ids: number[] }
  | { t: 'pause'; on: boolean; stream: number }
  | UsageMsg
  | MarketMsg | MarketProgMsg | MarketResultMsg | BankMsg
  // direct reply to a bet attempt — never broadcast, never logged
  | { t: 'bet-ack'; ok: boolean; mkt: string; balance: number; err?: string }
  // direct reply to a whammy redemption — the broadcast bank msg is canonical
  | { t: 'redeem-ack'; ok: boolean; item: string; balance: number; err?: string }
  | { t: 'reset' };                     // new match — a fresh welcome follows

export type ClientMsg =
  | { t: 'join'; role: Role; delayMs: number;
      token?: string;                   // companion magic-link identity
      key?: string }                    // producer key (public rigs gate the controls)
  // start: lobby → live, from ANY view (the whole rig is localhost); pregame
  // picks the hype tapes. void = producer pulls the open live market.
  // seal/unseal = producer marks the event final: betting closes for good and
  // the whammy store opens (persisted in the book — survives reboots).
  | { t: 'cmd'; cmd: 'start' | 'pause' | 'resume' | 'speed' | 'restart' | 'skip' | 'void' | 'seal' | 'unseal'; n?: number; pregame?: boolean }
  | { t: 'bet'; mkt: string; opt: string; stake: number }
  | { t: 'redeem'; item: string };
