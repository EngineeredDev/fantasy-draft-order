// The town: a 3x3-screen map with lootable POIs, drawn from the LimeZu
// Modern Exteriors 16x16 pack at 2x world scale (1 native px = 2 world px).
// Physics (walls, doors) still derives from these configs; townArt.ts renders.
import type Phaser from 'phaser';

export const MAP_W = 2880;
export const MAP_H = 1620;

// road cross: world-space bands (asphalt), with 32px sidewalks each side
export const ROAD_H = { y0: 768, y1: 896 };
export const ROAD_V = { x0: 1408, x1: 1536 };
export const WALK = 32;

export type LootType = 'medkit' | 'snack' | 'bat' | 'machete';

export interface Door { side: 'n' | 's' | 'e' | 'w'; t: number; w?: number; breach?: boolean }

export interface Poi {
  name: string;
  x: number; y: number;   // center of the full art rect
  w: number; h: number;   // art size x2 (facade band included)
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
  { name: 'PHARMACY', x: 560,  y: 608,  w: 160, h: 256, doors: [{ side: 's', t: 0.625 }, { side: 'e', t: 0.55, breach: true }], loot: ['medkit', 'medkit', 'medkit', 'snack'] },
  { name: 'DINER',    x: 1900, y: 560,  w: 224, h: 352, doors: [{ side: 's', t: 0.34 }, { side: 's', t: 0.625 }],               loot: ['snack', 'snack', 'snack', 'medkit'] },
  { name: 'HARDWARE', x: 2380, y: 1072, w: 256, h: 288, doors: [{ side: 's', t: 0.54 }, { side: 'w', t: 0.45, breach: true }],  loot: ['bat', 'machete', 'snack'] },
  { name: 'MOTEL',    x: 480,  y: 1250, w: 448, h: 288, doors: [{ side: 's', t: 0.34 }, { side: 's', t: 0.84 }, { side: 'n', t: 0.5, breach: true }], loot: ['snack', 'medkit', 'bat'] },
  { name: 'GAS STOP', x: 2050, y: 1300, w: 384, h: 352, doors: [{ side: 's', t: 0.29 }, { side: 's', t: 0.76, w: 140 }],        loot: ['snack', 'snack', 'bat'] },
  { name: 'CHURCH',   x: 1180, y: 1150, w: 160, h: 288, doors: [{ side: 's', t: 0.5 }, { side: 'n', t: 0.5, breach: true }],    loot: ['medkit', 'medkit', 'snack'] },
];

export const OUTDOOR_LOOT: { x: number; y: number; type: LootType }[] = [
  { x: 1440, y: 520,  type: 'snack' },
  { x: 960,  y: 700,  type: 'bat' },
  { x: 1750, y: 980,  type: 'medkit' },
  { x: 2600, y: 180,  type: 'snack' },
  { x: 300,  y: 780,  type: 'snack' },
  { x: 2650, y: 1450, type: 'medkit' },
  { x: 860,  y: 1500, type: 'snack' },
  { x: 1300, y: 180,  type: 'bat' },
];

// abandoned vehicles: cover / obstacles. Art keys resolve in townArt.ts.
export interface Vehicle { key: string; x: number; y: number; hx: number; hy: number }
export const VEHICLES: Vehicle[] = [
  { key: 'car-left-1',  x: 1200, y: 864, hx: 52, hy: 24 },
  { key: 'car-right-5', x: 1700, y: 800, hx: 52, hy: 24 },
  { key: 'car-left-3',  x: 700,  y: 864, hx: 52, hy: 24 },
  { key: 'wreck-1',     x: 2150, y: 864, hx: 52, hy: 24 },
  { key: 'car-up-3',    x: 1504, y: 560, hx: 26, hy: 52 },
  { key: 'car-down-4',  x: 1440, y: 1150, hx: 26, hy: 52 },
  { key: 'wreck-5',     x: 2300, y: 795, hx: 52, hy: 24 },
];

// set dressing; coll = optional physics box at the visual base
export interface Prop { key: string; x: number; y: number; coll?: { hx: number; hy: number; dy?: number } }
export const PROPS: Prop[] = [
  // street lamps along the roads (bases collide)
  { key: 'lamp', x: 420,  y: 700, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 980,  y: 700, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 1720, y: 700, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 2360, y: 700, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 680,  y: 875, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 1260, y: 875, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 2080, y: 875, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 2620, y: 875, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 1355, y: 350, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 1590, y: 1180, coll: { hx: 6, hy: 6, dy: 56 } },
  // trees: NW field cluster + scattered
  { key: 'tree-1', x: 260,  y: 240, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 420,  y: 330, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-1', x: 640,  y: 190, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 850,  y: 400, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-1', x: 1130, y: 300, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 2700, y: 350, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-1', x: 2500, y: 1520, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 180,  y: 1000, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-1', x: 900,  y: 1080, coll: { hx: 12, hy: 8, dy: 40 } },
  // landmarks
  { key: 'water-tower', x: 300, y: 460, coll: { hx: 30, hy: 12, dy: 100 } },
  { key: 'billboard',   x: 2550, y: 480, coll: { hx: 60, hy: 8, dy: 88 } },
  // street furniture
  { key: 'bench',   x: 760,  y: 745 },
  { key: 'bench',   x: 2000, y: 745 },
  { key: 'hydrant', x: 500,  y: 920 },
  { key: 'hydrant', x: 1990, y: 745 },
  { key: 'dumpster', x: 2040, y: 480, coll: { hx: 28, hy: 12, dy: 16 } },
  { key: 'dumpster', x: 2530, y: 1000, coll: { hx: 28, hy: 12, dy: 16 } },
  { key: 'trash-pile', x: 1620, y: 740 },
  { key: 'trash-pile', x: 1380, y: 1240 },
  { key: 'trash-small', x: 620, y: 905 },
  { key: 'trash-small', x: 2450, y: 740 },
  { key: 'cone', x: 2060, y: 830 },
  { key: 'cone', x: 2240, y: 890 },
  { key: 'cone', x: 1470, y: 1290 },
  { key: 'danger-sign', x: 2260, y: 930 },
  // churchyard: rows of graves flanking the chapel
  { key: 'tomb-black-1', x: 1030, y: 1060 }, { key: 'tomb-black-2', x: 1030, y: 1140 },
  { key: 'tomb-grey-1',  x: 1030, y: 1220 }, { key: 'cross-grey',   x: 1300, y: 1060 },
  { key: 'tomb-black-3', x: 1300, y: 1140 }, { key: 'tomb-long',    x: 1300, y: 1225 },
  { key: 'dirt-pile',    x: 1075, y: 1300 }, { key: 'bones',        x: 1330, y: 1300 },
  { key: 'grass-tufts',  x: 1090, y: 1010 }, { key: 'grass-tufts',  x: 1255, y: 1330 },
];

// Cute SCKR set dressing (painterly, ~2-3x our pixel density — placed at
// half apparent scale). Keys resolve to page crops in townArt.ts.
// y = baseline (bottom edge); coll boxes are centered above the baseline.
export const DRESSING: Prop[] = [
  // the signature pieces
  { key: 'sk-outbreak-sign', x: 1330, y: 952 },
  { key: 'sk-helpus-wall', x: 900, y: 966, coll: { hx: 110, hy: 12, dy: -14 } },
  { key: 'sk-zombie-xing', x: 1590, y: 738 },
  { key: 'sk-evac-signs', x: 2210, y: 942 },
  { key: 'sk-zombie-zone', x: 1272, y: 1016 },
  { key: 'sk-survivors-here', x: 700, y: 1146, coll: { hx: 60, hy: 10, dy: -12 } },
  { key: 'sk-danger-graffiti', x: 2560, y: 906, coll: { hx: 52, hy: 10, dy: -12 } },
  { key: 'sk-help-billboard', x: 600, y: 306 },
  // roadblocks at the sealed town edges
  { key: 'sk-barricade-metal', x: 130, y: 850 },
  { key: 'sk-barbed-wire', x: 210, y: 862 },
  { key: 'sk-barricade-stripes', x: 2790, y: 848 },
  { key: 'sk-barricade-orange', x: 1472, y: 118 },
  { key: 'sk-barricade-orange', x: 1440, y: 1572 },
  // refugee camp that didn't make it (NE field)
  { key: 'sk-tent-1', x: 2350, y: 350, coll: { hx: 44, hy: 18, dy: -20 } },
  { key: 'sk-tent-2', x: 2480, y: 430, coll: { hx: 42, hy: 18, dy: -20 } },
  { key: 'sk-tent-small', x: 2260, y: 452, coll: { hx: 40, hy: 16, dy: -18 } },
  { key: 'sk-crates', x: 2380, y: 500 },
  // junk around town
  { key: 'sk-tires', x: 2180, y: 1490, coll: { hx: 60, hy: 22, dy: -24 } },
  { key: 'sk-containers', x: 2680, y: 1220, coll: { hx: 54, hy: 26, dy: -30 } },
  { key: 'sk-rubble-1', x: 760, y: 712, coll: { hx: 48, hy: 20, dy: -22 } },
  { key: 'sk-rubble-2', x: 2080, y: 640, coll: { hx: 46, hy: 20, dy: -22 } },
  { key: 'sk-rubble-3', x: 1120, y: 1400, coll: { hx: 50, hy: 20, dy: -22 } },
  { key: 'sk-rubble-1', x: 360, y: 1130, coll: { hx: 48, hy: 20, dy: -22 } },
  { key: 'sk-pallet', x: 1900, y: 1470 },
  { key: 'sk-crates', x: 2030, y: 470 },
];

const DOOR_W = 56;
const T = 12;  // wall thickness

interface Gap { c: number; w: number }

function segments(a: number, b: number, gaps: Gap[]): [number, number][] {
  const segs: [number, number][] = [];
  let cur = a;
  for (const g of gaps.slice().sort((x, y) => x.c - y.c)) {
    const d0 = g.c - g.w / 2, d1 = g.c + g.w / 2;
    if (d0 > cur) segs.push([cur, d0]);
    cur = Math.max(cur, d1);
  }
  if (cur < b) segs.push([cur, b]);
  return segs;
}

export function buildingWalls(p: Poi): WallRect[] {
  const L = p.x - p.w / 2, R = p.x + p.w / 2, TP = p.y - p.h / 2, B = p.y + p.h / 2;
  const out: WallRect[] = [];
  const gapsOn = (s: Door['side']): Gap[] => p.doors.filter(d => d.side === s)
    .map(d => ({ c: (s === 'n' || s === 's') ? L + d.t * p.w : TP + d.t * p.h, w: d.w ?? DOOR_W }));
  for (const [x0, x1] of segments(L, R, gapsOn('n'))) out.push({ x: (x0 + x1) / 2, y: TP, hx: (x1 - x0) / 2, hy: T / 2 });
  for (const [x0, x1] of segments(L, R, gapsOn('s'))) out.push({ x: (x0 + x1) / 2, y: B, hx: (x1 - x0) / 2, hy: T / 2 });
  for (const [y0, y1] of segments(TP, B, gapsOn('w'))) out.push({ x: L, y: (y0 + y1) / 2, hx: T / 2, hy: (y1 - y0) / 2 });
  for (const [y0, y1] of segments(TP, B, gapsOn('e'))) out.push({ x: R, y: (y0 + y1) / 2, hx: T / 2, hy: (y1 - y0) / 2 });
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
