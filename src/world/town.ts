// The town: a 3x3-screen map with lootable POIs. Placeholder rect buildings
// until the purchased tileset lands in Phase 4.
import type Phaser from 'phaser';

export const MAP_W = 2880;
export const MAP_H = 1620;

export type LootType = 'medkit' | 'snack' | 'bat' | 'machete';

export interface Door { side: 'n' | 's' | 'e' | 'w'; t: number }  // t = 0..1 along the wall

export interface Poi {
  name: string;
  x: number; y: number;   // center
  w: number; h: number;
  doors: Door[];
  loot: LootType[];
}

export interface LootItem {
  x: number; y: number;
  type: LootType;
  at: string;             // where it is, for the feed ("the PHARMACY" / "the street")
  taken: boolean;
  sprite?: Phaser.GameObjects.Image;
}

export interface WallRect { x: number; y: number; hx: number; hy: number }

export const POIS: Poi[] = [
  { name: 'PHARMACY', x: 560,  y: 400,  w: 230, h: 150, doors: [{ side: 's', t: 0.5 }, { side: 'e', t: 0.5 }],  loot: ['medkit', 'medkit', 'medkit', 'snack'] },
  { name: 'DINER',    x: 1900, y: 300,  w: 240, h: 150, doors: [{ side: 's', t: 0.35 }, { side: 'w', t: 0.5 }], loot: ['snack', 'snack', 'snack', 'medkit'] },
  { name: 'HARDWARE', x: 2380, y: 560,  w: 260, h: 170, doors: [{ side: 'w', t: 0.5 }, { side: 'n', t: 0.3 }],  loot: ['bat', 'machete', 'snack'] },
  { name: 'MOTEL',    x: 480,  y: 1220, w: 300, h: 160, doors: [{ side: 'n', t: 0.3 }, { side: 'e', t: 0.6 }],  loot: ['snack', 'medkit', 'bat'] },
  { name: 'GAS STOP', x: 2360, y: 1240, w: 230, h: 140, doors: [{ side: 'n', t: 0.5 }, { side: 'w', t: 0.4 }],  loot: ['snack', 'snack', 'bat'] },
  { name: 'CHURCH',   x: 1180, y: 1150, w: 220, h: 190, doors: [{ side: 'n', t: 0.5 }, { side: 's', t: 0.5 }],  loot: ['medkit', 'medkit', 'snack'] },
];

export const OUTDOOR_LOOT: { x: number; y: number; type: LootType }[] = [
  { x: 1440, y: 520,  type: 'snack' },
  { x: 960,  y: 700,  type: 'bat' },
  { x: 1750, y: 980,  type: 'medkit' },
  { x: 2600, y: 180,  type: 'snack' },
  { x: 300,  y: 780,  type: 'snack' },
  { x: 2050, y: 1450, type: 'medkit' },
  { x: 860,  y: 1500, type: 'snack' },
  { x: 1300, y: 180,  type: 'bat' },
];

// abandoned cars: cover / obstacles
export const CARS: { x: number; y: number; hx: number; hy: number }[] = [
  { x: 1200, y: 700,  hx: 30, hy: 14 },
  { x: 1650, y: 850,  hx: 30, hy: 14 },
  { x: 2500, y: 900,  hx: 14, hy: 30 },
  { x: 700,  y: 900,  hx: 30, hy: 14 },
  { x: 2100, y: 760,  hx: 30, hy: 14 },
];

const DOOR_W = 56;
const T = 12;  // wall thickness

function segments(a: number, b: number, doors: number[]): [number, number][] {
  const segs: [number, number][] = [];
  let cur = a;
  for (const d of doors.slice().sort((x, y) => x - y)) {
    const d0 = d - DOOR_W / 2, d1 = d + DOOR_W / 2;
    if (d0 > cur) segs.push([cur, d0]);
    cur = Math.max(cur, d1);
  }
  if (cur < b) segs.push([cur, b]);
  return segs;
}

export function buildingWalls(p: Poi): WallRect[] {
  const L = p.x - p.w / 2, R = p.x + p.w / 2, TP = p.y - p.h / 2, B = p.y + p.h / 2;
  const out: WallRect[] = [];
  const doorsOn = (s: Door['side']) => p.doors.filter(d => d.side === s)
    .map(d => (s === 'n' || s === 's') ? L + d.t * p.w : TP + d.t * p.h);
  for (const [x0, x1] of segments(L, R, doorsOn('n'))) out.push({ x: (x0 + x1) / 2, y: TP, hx: (x1 - x0) / 2, hy: T / 2 });
  for (const [x0, x1] of segments(L, R, doorsOn('s'))) out.push({ x: (x0 + x1) / 2, y: B, hx: (x1 - x0) / 2, hy: T / 2 });
  for (const [y0, y1] of segments(TP, B, doorsOn('w'))) out.push({ x: L, y: (y0 + y1) / 2, hx: T / 2, hy: (y1 - y0) / 2 });
  for (const [y0, y1] of segments(TP, B, doorsOn('e'))) out.push({ x: R, y: (y0 + y1) / 2, hx: T / 2, hy: (y1 - y0) / 2 });
  return out;
}

export function doorPoints(p: Poi): { x: number; y: number }[] {
  return p.doors.map(d => {
    switch (d.side) {
      case 'n': return { x: p.x - p.w / 2 + d.t * p.w, y: p.y - p.h / 2 };
      case 's': return { x: p.x - p.w / 2 + d.t * p.w, y: p.y + p.h / 2 };
      case 'w': return { x: p.x - p.w / 2, y: p.y - p.h / 2 + d.t * p.h };
      case 'e': return { x: p.x + p.w / 2, y: p.y - p.h / 2 + d.t * p.h };
    }
  });
}

export function poiAt(x: number, y: number): Poi | null {
  for (const p of POIS) {
    if (Math.abs(x - p.x) < p.w / 2 && Math.abs(y - p.y) < p.h / 2) return p;
  }
  return null;
}
