// The 14 managers. Names/colors/stats are placeholders until the real league
// config lands (Phase 6). Stats are 0-100 and drive the agent state machine:
//   agg — how eagerly they pick fights        loy — unused until alliances (deferred)
//   lck — dodge/crit/recovery rolls           cwd — how readily they flee when hurt
// hc — Horror City character number 1-32 (avoid 31/32: no face art). Casting
// is a placeholder too; Matt reassigns looks with the real league in Phase 6.
export interface Manager {
  name: string;
  c1: number;   // team primary color
  c2: number;   // team shade
  hc: number;
  agg: number;
  loy: number;
  lck: number;
  cwd: number;
}

export const MANAGERS: Manager[] = [
  { name: 'SARAH',  c1: 0xe5c95b, c2: 0xb39434, hc: 4,  agg: 70, loy: 55, lck: 80, cwd: 20 },
  { name: 'JAMAL',  c1: 0xe07a7a, c2: 0xad5151, hc: 24, agg: 55, loy: 75, lck: 65, cwd: 30 },
  { name: 'RICH',   c1: 0xc977c9, c2: 0x9a4f9a, hc: 10, agg: 40, loy: 50, lck: 90, cwd: 45 },
  { name: 'KYLE',   c1: 0xd98a4a, c2: 0xa8642e, hc: 5,  agg: 65, loy: 40, lck: 50, cwd: 35 },
  { name: 'PETE',   c1: 0x7fd9a8, c2: 0x54a87a, hc: 19, agg: 45, loy: 70, lck: 45, cwd: 50 },
  { name: 'COLIN',  c1: 0x9a8ee0, c2: 0x6f63b3, hc: 25, agg: 60, loy: 35, lck: 55, cwd: 40 },
  { name: 'NATE',   c1: 0xe0e0e0, c2: 0xa8a8a8, hc: 12, agg: 50, loy: 45, lck: 40, cwd: 55 },
  { name: 'MATT',   c1: 0x6db3d9, c2: 0x4a86ad, hc: 8,  agg: 22, loy: 61, lck: 8,  cwd: 94 },
  { name: 'BEANS',  c1: 0xb3583f, c2: 0x7e3a28, hc: 16, agg: 75, loy: 30, lck: 35, cwd: 25 },
  { name: 'HUTCH',  c1: 0x90b06a, c2: 0x647e46, hc: 22, agg: 35, loy: 80, lck: 50, cwd: 60 },
  { name: 'TONY',   c1: 0xe8b23c, c2: 0xb3821f, hc: 29, agg: 30, loy: 25, lck: 45, cwd: 70 },
  { name: 'STEVIE', c1: 0x7c96c9, c2: 0x566d9a, hc: 7,  agg: 55, loy: 50, lck: 20, cwd: 45 },
  { name: 'GREG',   c1: 0x62c9b8, c2: 0x3f9a8a, hc: 28, agg: 25, loy: 65, lck: 30, cwd: 65 },
  { name: 'DAVE',   c1: 0xc2b28a, c2: 0x94875f, hc: 6,  agg: 45, loy: 20, lck: 15, cwd: 80 },
];
