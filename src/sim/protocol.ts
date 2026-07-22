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

export const PROTOCOL_VERSION = 4;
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
  sim: number;                        // simMs at capture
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
export type CardPayload = ObitCard | EventCardP;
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
  | { t: 'pregame'; simMs: number; on: boolean };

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
  | { t: 'welcome'; stream: number; you: { role: Role; delayMs: number };
      live: boolean; tts: boolean; model: string;
      key: FullState; keyStream: number;
      replay: ServerMsg[] }             // snaps/evts/lines since the keyframe
  | SnapMsg
  | { t: 'evt'; stream: number; e: ShowEvent }
  | LineMsg
  | { t: 'line-drop'; ids: number[] }
  | { t: 'pause'; on: boolean; stream: number }
  | UsageMsg
  | { t: 'reset' };                     // new match — a fresh welcome follows

export type ClientMsg =
  | { t: 'join'; role: Role; delayMs: number }
  // start: lobby → live, from ANY view (the whole rig is localhost); pregame
  // picks the hype tapes. Everything else stays producer-only.
  | { t: 'cmd'; cmd: 'start' | 'pause' | 'resume' | 'speed' | 'restart' | 'skip'; n?: number; pregame?: boolean };
