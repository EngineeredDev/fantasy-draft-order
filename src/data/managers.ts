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
  // saga-intro card copy: tag = the epithet under the name slam, lore = the
  // career line (facts from data/dossiers). Hand-tune freely — booth never
  // reads these, they're pure card chrome
  tape?: { tag: string; lore: string };
}

export const MANAGERS: Manager[] = [
  { name: 'KEVIN',  yahoo: 'Kevin Mulholland', c1: 0xe5c95b, c2: 0xb39434, hc: 4,  agg: 68, loy: 58, lck: 25, cwd: 33,
    tape: { tag: 'THE GREAT CORNJULIO', lore: '2× CHAMP · 95–92 CAREER · SURVIVED THE 163.3 TIE' } },
  { name: 'J-MART', yahoo: 'j-mart',           c1: 0xe07a7a, c2: 0xad5151, hc: 24, agg: 61, loy: 61, lck: 69, cwd: 59,
    tape: { tag: 'THE COMMISSIONER', lore: '14 SEASONS · 92–95 · ZERO RINGS · STILL IN CHARGE' } },
  { name: 'JOSH',   yahoo: 'josh sternlieb',   c1: 0xc977c9, c2: 0x9a4f9a, hc: 10, agg: 39, loy: 72, lck: 14, cwd: 84,
    tape: { tag: 'THE MAYOR OF TOMS RIVER', lore: 'AUTHOR OF THE MARK SWINDLE · 90–97 CAREER' } },
  { name: 'BIG HUT', yahoo: 'Bryan',           c1: 0xd98a4a, c2: 0xa8642e, hc: 5,  agg: 25, loy: 77, lck: 52, cwd: 57,
    tape: { tag: 'THE PATRIARCH', lore: '14 SEASONS · ZERO RINGS · THE BOY HAS THREE' } },
  { name: 'MATT',   yahoo: 'Matthew',          c1: 0x6db3d9, c2: 0x4a86ad, hc: 8,  agg: 54, loy: 63, lck: 82, cwd: 18,
    tape: { tag: 'AMENDONUTS', lore: '2021 CHAMP · 89–98 CAREER · RELUCTANT COWBOY' } },
  { name: 'STEVE',  yahoo: 'steve fischer',    c1: 0x9a8ee0, c2: 0x6f63b3, hc: 25, agg: 82, loy: 52, lck: 46, cwd: 34,
    tape: { tag: 'ACHANE IN THE MEMBRANE', lore: '2024 CHAMP · OWNED BY JOE 13–2 · 75 PODCASTS' } },
  { name: 'ERIC',   yahoo: 'Eric',             c1: 0xe0e0e0, c2: 0xa8a8a8, hc: 12, agg: 46, loy: 45, lck: 46, cwd: 68,
    tape: { tag: 'MILLER TIME', lore: '101–73 · BEST WIN% IN THE LEAGUE · OWNS MARTIN 12–1' } },
  { name: 'JOE',    yahoo: 'Joe',              c1: 0xb3583f, c2: 0x7e3a28, hc: 16, agg: 96, loy: 25, lck: 57, cwd: 56,
    tape: { tag: 'THE SWINDLER', lore: '2× CHAMP · 127.8 PPG · OWNS MATT 12–4' } },
  { name: 'MIKE',   yahoo: 'Michael',          c1: 0x7fd9a8, c2: 0x54a87a, hc: 19, agg: 89, loy: 49, lck: 86, cwd: 30,
    tape: { tag: 'TICKLE MY PICKLES', lore: '3× CHAMP · BABY KARMA 2023 · 221.7 RECORD WEEK' } },
  { name: 'ADAM',   yahoo: 'Adam',             c1: 0x90b06a, c2: 0x647e46, hc: 22, agg: 75, loy: 33, lck: 49, cwd: 25,
    tape: { tag: 'THE BELT HOLDER', lore: '3× CHAMP · DEFENDING 2025 · DAD HAS ZERO' } },
  { name: 'JON',    yahoo: 'jonathan',         c1: 0xe8b23c, c2: 0xb3821f, hc: 29, agg: 18, loy: 44, lck: 9,  cwd: 59,
    tape: { tag: 'THE ANNUAL DONATION', lore: '2022 CHAMP · WENT 13–1 IN 2025 AND CHOKED' } },
  { name: 'MARTIN', yahoo: 'Martin',           c1: 0x7c96c9, c2: 0x566d9a, hc: 7,  agg: 32, loy: 37, lck: 45, cwd: 82,
    tape: { tag: 'JAR JAR', lore: '69–92 · 2× LAST PLACE · HE WORE THE COSTUME' } },
  { name: 'NEVANS', yahoo: 'Nick',             c1: 0x62c9b8, c2: 0x3f9a8a, hc: 28, agg: 4,  loy: 43, lck: 61, cwd: 47,
    tape: { tag: 'THE JETS TRUTHER', lore: '61–48 CAREER · NEVER SEEN BEFORE OCTOBER' } },
  { name: 'NIZ',    yahoo: 'nick',             c1: 0xc2b28a, c2: 0x94875f, hc: 6,  agg: 11, loy: 40, lck: 59, cwd: 50,
    tape: { tag: 'THE ITALY BOY', lore: '56–53 CAREER · MARTIN’S TRAVEL AGENT' } },
];
