// The 14 managers — REAL league (Yahoo "tr fantasy football", 2012–2025).
// Names are shortened Yahoo nicknames; `yahoo` ties each entry to the full
// dossier in data/dossiers/ (managers-seed.json has the raw numbers).
// Stats are 0-100, derived from 14 seasons of history (formulas in the seed
// JSON) and drive the agent state machine — hand-tune freely before the show:
//   agg — how eagerly they pick fights        loy — pact formation, defense, betrayal
//   lck — dodge/crit/recovery rolls           cwd — how readily they flee when hurt
// hc — Horror City character number 1-32 (avoid 31/32: no face art). Casting
// and colors are STILL placeholders; Matt reassigns looks in Phase 6 via
// assets/hc-picker.html. The two real-life Nicks: NEVANS (Yahoo "Nick", the
// Jets fan) and NIZ (Yahoo "nick", Martin's Italy travel buddy) — names per
// Matt, 2026-07-19.
import type { QuipTrigger } from '../sim/speech.ts';

export interface Manager {
  name: string;
  yahoo: string;  // exact Yahoo nickname = dossier key
  c1: number;   // team primary color
  c2: number;   // team shade
  hc: number;
  agg: number;
  loy: number;
  lck: number;
  cwd: number;
  // optional per-manager speech-bubble lines (≤ ~24 chars), merged into the
  // shared pools at double weight — Matt's Phase 6 lore pass fills these
  // (see src/sim/speech.ts for the trigger list)
  quips?: Partial<Record<QuipTrigger, string[]>>;
}

export const MANAGERS: Manager[] = [
  { name: 'KEVIN',  yahoo: 'Kevin Mulholland', c1: 0xe5c95b, c2: 0xb39434, hc: 4,  agg: 68, loy: 58, lck: 25, cwd: 33 },
  { name: 'J-MART', yahoo: 'j-mart',           c1: 0xe07a7a, c2: 0xad5151, hc: 24, agg: 61, loy: 61, lck: 69, cwd: 59 },
  { name: 'JOSH',   yahoo: 'josh sternlieb',   c1: 0xc977c9, c2: 0x9a4f9a, hc: 10, agg: 39, loy: 72, lck: 14, cwd: 84 },
  { name: 'BIG HUT', yahoo: 'Bryan',           c1: 0xd98a4a, c2: 0xa8642e, hc: 5,  agg: 25, loy: 77, lck: 52, cwd: 57 },
  { name: 'MATT',   yahoo: 'Matthew',          c1: 0x6db3d9, c2: 0x4a86ad, hc: 8,  agg: 54, loy: 63, lck: 82, cwd: 18 },
  { name: 'STEVE',  yahoo: 'steve fischer',    c1: 0x9a8ee0, c2: 0x6f63b3, hc: 25, agg: 82, loy: 52, lck: 46, cwd: 34 },
  { name: 'ERIC',   yahoo: 'Eric',             c1: 0xe0e0e0, c2: 0xa8a8a8, hc: 12, agg: 46, loy: 45, lck: 46, cwd: 68 },
  { name: 'JOE',    yahoo: 'Joe',              c1: 0xb3583f, c2: 0x7e3a28, hc: 16, agg: 96, loy: 25, lck: 57, cwd: 56 },
  { name: 'MIKE',   yahoo: 'Michael',          c1: 0x7fd9a8, c2: 0x54a87a, hc: 19, agg: 89, loy: 49, lck: 86, cwd: 30 },
  { name: 'ADAM',   yahoo: 'Adam',             c1: 0x90b06a, c2: 0x647e46, hc: 22, agg: 75, loy: 33, lck: 49, cwd: 25 },
  { name: 'JON',    yahoo: 'jonathan',         c1: 0xe8b23c, c2: 0xb3821f, hc: 29, agg: 18, loy: 44, lck: 9,  cwd: 59 },
  { name: 'MARTIN', yahoo: 'Martin',           c1: 0x7c96c9, c2: 0x566d9a, hc: 7,  agg: 32, loy: 37, lck: 45, cwd: 82 },
  { name: 'NEVANS', yahoo: 'Nick',             c1: 0x62c9b8, c2: 0x3f9a8a, hc: 28, agg: 4,  loy: 43, lck: 61, cwd: 47 },
  { name: 'NIZ',    yahoo: 'nick',             c1: 0xc2b28a, c2: 0x94875f, hc: 6,  agg: 11, loy: 40, lck: 59, cwd: 50 },
];
