// The town: originally a 3x3-screen map, extended east in 2026-07 with the
// medical district (hospital + police station + crashed medevac), then ringed
// in 2026-07 by THE WILDS — a forest band around the whole town; survivors
// spawn at the treeline and walk in. Lootable POIs drawn from the LimeZu
// Modern Exteriors 16x16 pack at 2x world scale (1 native px = 2 world px).
// Physics (walls, doors) still derives from these configs; townArt.ts renders.
//
// Pure sim data (src/sim/): no Phaser, no DOM. The renderer keeps loot
// sprites in its own map keyed by LootItem.id.

export const MAP_W = 5760;
export const MAP_H = 2880;

// The hand-authored town keeps its original coordinate space (4480x1620) and
// is shifted to the middle of the bigger map at export time — everything
// below authored before the Wilds is in town-space; the shift happens in
// shift() at the bottom of the data section. New Wilds content is authored
// in world-space directly.
const TOWN_W = 4480, TOWN_H = 1620;
export const TOWN_DX = (MAP_W - TOWN_W) / 2;   // 640 — forest band width E/W
export const TOWN_DY = (MAP_H - TOWN_H) / 2;   // 630 — forest band width N/S
export const TOWN = { x0: TOWN_DX, y0: TOWN_DY, x1: TOWN_DX + TOWN_W, y1: TOWN_DY + TOWN_H };
export const inWoods = (x: number, y: number) =>
  x < TOWN.x0 || x > TOWN.x1 || y < TOWN.y0 || y > TOWN.y1;

// roads: world-space bands (asphalt), with 32px sidewalks each side.
// ROAD_H spans the full width (piercing the woods, dead-ending at the map
// edge); two vertical avenues cross it.
export const ROAD_H = { y0: 768 + TOWN_DY, y1: 896 + TOWN_DY };
export const ROAD_V = { x0: 1408 + TOWN_DX, x1: 1536 + TOWN_DX };
export const ROAD_V2 = { x0: 3560 + TOWN_DX, x1: 3688 + TOWN_DX };   // medical district avenue
export const WALK = 32;

// 'stash' is a BRAIN STASH — no gameplay effect; the broadcast server credits
// betting brains to the real-life owner of whichever agent grabs it
export type LootType = 'medkit' | 'snack' | 'bat' | 'machete' | 'stash';

export interface Door { side: 'n' | 's' | 'e' | 'w'; t: number; w?: number; breach?: boolean }

export interface Poi {
  name: string;
  x: number; y: number;   // center of the full art rect
  w: number; h: number;   // art size x2 (facade band included)
  doors: Door[];
  loot: LootType[];
}

export interface LootItem {
  id: number;             // stable across clients — the renderer keys sprites on it
  x: number; y: number;
  type: LootType;
  at: string;             // where it is, for the feed ("the PHARMACY" / "the street")
  taken: boolean;
}

export interface WallRect { x: number; y: number; hx: number; hy: number }

const POIS_T: Poi[] = [
  { name: 'PHARMACY', x: 560,  y: 608,  w: 160, h: 256, doors: [{ side: 's', t: 0.625 }, { side: 'e', t: 0.55, breach: true }], loot: ['medkit', 'medkit', 'medkit', 'snack'] },
  { name: 'DINER',    x: 1900, y: 560,  w: 224, h: 352, doors: [{ side: 's', t: 0.34 }, { side: 's', t: 0.625 }],               loot: ['snack', 'snack', 'snack', 'medkit'] },
  { name: 'HARDWARE', x: 2380, y: 1072, w: 256, h: 288, doors: [{ side: 's', t: 0.54 }, { side: 'w', t: 0.45, breach: true }],  loot: ['bat', 'machete', 'snack'] },
  { name: 'MOTEL',    x: 480,  y: 1250, w: 448, h: 288, doors: [{ side: 's', t: 0.34 }, { side: 's', t: 0.84 }, { side: 'n', t: 0.5, breach: true }], loot: ['snack', 'medkit', 'bat'] },
  { name: 'GAS STOP', x: 2050, y: 1300, w: 384, h: 352, doors: [{ side: 's', t: 0.29 }, { side: 's', t: 0.76, w: 140 }],        loot: ['snack', 'snack', 'bat'] },
  { name: 'CHURCH',   x: 1180, y: 1150, w: 160, h: 288, doors: [{ side: 's', t: 0.5 }, { side: 'n', t: 0.5, breach: true }],    loot: ['medkit', 'medkit', 'snack'] },
  // ---- the medical district (eastern expansion) ----
  // door t values matched to the art: hospital main entrance + EMERGENCY bay;
  // police art faces south, so the road-side (north) entry is a smashed breach
  { name: 'HOSPITAL', x: 3060, y: 384, w: 864, h: 672, doors: [{ side: 's', t: 0.2 }, { side: 's', t: 0.69, w: 90 }, { side: 'e', t: 0.5, breach: true }], loot: ['medkit', 'medkit', 'medkit', 'medkit', 'snack'] },
  { name: 'POLICE STATION', x: 4096, y: 1232, w: 672, h: 576, doors: [{ side: 'n', t: 0.5, breach: true }, { side: 's', t: 0.47 }, { side: 'w', t: 0.35, breach: true }], loot: ['bat', 'bat', 'medkit'] },
];

const OUTDOOR_LOOT_T: { x: number; y: number; type: LootType; at?: string }[] = [
  { x: 1440, y: 520,  type: 'snack' },
  { x: 960,  y: 700,  type: 'bat' },
  { x: 1750, y: 980,  type: 'medkit' },
  { x: 2600, y: 180,  type: 'snack' },
  { x: 300,  y: 780,  type: 'snack' },
  { x: 2650, y: 1450, type: 'medkit' },
  { x: 860,  y: 1500, type: 'snack' },
  { x: 1300, y: 180,  type: 'bat' },
  // medical district streets
  { x: 2950, y: 990,  type: 'snack' },
  { x: 4290, y: 660,  type: 'bat' },
  { x: 3300, y: 1450, type: 'snack' },
  { x: 4400, y: 120,  type: 'medkit' },
  // brain stashes — betting-currency pickups, paid to the agent's owner
  { x: 1260, y: 1500, type: 'stash', at: 'the CHURCHYARD' },
  { x: 3480, y: 1100, type: 'stash', at: 'SHORE MEDICAL' },
];

// abandoned vehicles: cover / obstacles. Art keys resolve in townArt.ts.
export interface Vehicle { key: string; x: number; y: number; hx: number; hy: number }
const VEHICLES_T: Vehicle[] = [
  { key: 'car-left-1',  x: 1200, y: 864, hx: 52, hy: 24 },
  { key: 'car-right-5', x: 1700, y: 800, hx: 52, hy: 24 },
  { key: 'car-left-3',  x: 700,  y: 864, hx: 52, hy: 24 },
  { key: 'wreck-1',     x: 2150, y: 864, hx: 52, hy: 24 },
  { key: 'car-up-3',    x: 1504, y: 560, hx: 26, hy: 52 },
  { key: 'car-down-4',  x: 1440, y: 1150, hx: 26, hy: 52 },
  { key: 'wreck-5',     x: 2300, y: 795, hx: 52, hy: 24 },
  // medical district: the evacuation that didn't finish
  { key: 'ambulance-left',  x: 3010, y: 748, hx: 56, hy: 26 },   // beached at the hospital doors
  { key: 'ambulance-up',    x: 3624, y: 1090, hx: 28, hy: 56 },  // abandoned mid-avenue
  { key: 'police-car-1',    x: 3900, y: 832, hx: 48, hy: 22 },
  { key: 'police-car-2',    x: 4210, y: 866, hx: 48, hy: 22 },
];

// set dressing; coll = optional physics box at the visual base
export interface Prop { key: string; x: number; y: number; coll?: { hx: number; hy: number; dy?: number } }
const PROPS_T: Prop[] = [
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
  // medical district lamps
  { key: 'lamp', x: 2900, y: 875, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 3350, y: 700, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 3950, y: 700, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 4330, y: 875, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 3505, y: 350, coll: { hx: 6, hy: 6, dy: 56 } },
  { key: 'lamp', x: 3740, y: 1180, coll: { hx: 6, hy: 6, dy: 56 } },
  // trees: NW field cluster + scattered
  { key: 'tree-1', x: 260,  y: 240, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 420,  y: 330, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-1', x: 640,  y: 190, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 850,  y: 400, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-1', x: 1130, y: 300, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 2560, y: 180, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-1', x: 2500, y: 1520, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 180,  y: 1000, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-1', x: 900,  y: 1080, coll: { hx: 12, hy: 8, dy: 40 } },
  // medical district greens
  { key: 'tree-1', x: 4380, y: 300, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 3900, y: 130, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-1', x: 2900, y: 1440, coll: { hx: 12, hy: 8, dy: 40 } },
  { key: 'tree-2', x: 3380, y: 1180, coll: { hx: 12, hy: 8, dy: 40 } },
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
  // medical district: triage that failed. Stretchers outside the hospital
  // doors, the medevac chopper dead on its pad, signage still on message.
  { key: 'stretcher-injured-1', x: 2800, y: 744 },
  { key: 'stretcher-injured-2', x: 3270, y: 750 },
  { key: 'stretcher-plain',     x: 2940, y: 950 },
  { key: 'hospital-sign', x: 3420, y: 736, coll: { hx: 14, hy: 8, dy: -6 } },
  { key: 'badge-sign',    x: 3960, y: 952, coll: { hx: 12, hy: 8, dy: -6 } },
  { key: 'helicopter',    x: 4080, y: 400, coll: { hx: 64, hy: 22, dy: 26 } },
  { key: 'dumpster', x: 4420, y: 1560, coll: { hx: 28, hy: 12, dy: 16 } },
  { key: 'cone', x: 3110, y: 830 },
  { key: 'cone', x: 2870, y: 892 },
  { key: 'cone', x: 3660, y: 1240 },
  { key: 'danger-sign', x: 3530, y: 944 },
  { key: 'trash-pile', x: 3820, y: 745 },
  { key: 'trash-small', x: 4270, y: 905 },
];

// Cute SCKR set dressing (painterly, ~2-3x our pixel density — placed at
// half apparent scale). Keys resolve to page crops in townArt.ts.
// y = baseline (bottom edge); coll boxes are centered above the baseline.
const DRESSING_T: Prop[] = [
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
  { key: 'sk-barricade-stripes', x: 4390, y: 848 },
  { key: 'sk-barbed-wire', x: 4310, y: 860 },
  { key: 'sk-barricade-orange', x: 1472, y: 118 },
  { key: 'sk-barricade-orange', x: 1440, y: 1572 },
  { key: 'sk-barricade-orange', x: 3624, y: 1572 },
  { key: 'sk-barricade-orange', x: 3624, y: 130 },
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
  // medical district decay
  { key: 'sk-rubble-2', x: 3320, y: 1300, coll: { hx: 46, hy: 20, dy: -22 } },
  { key: 'sk-rubble-1', x: 4390, y: 560, coll: { hx: 48, hy: 20, dy: -22 } },
  { key: 'sk-tires', x: 2760, y: 1250, coll: { hx: 60, hy: 22, dy: -24 } },
  { key: 'sk-crates', x: 4180, y: 640 },
  { key: 'sk-evac-signs', x: 2680, y: 940 },
];

// ---- town-space -> world-space ----

const shift = <A extends { x: number; y: number }>(a: A[]) =>
  a.map(o => ({ ...o, x: o.x + TOWN_DX, y: o.y + TOWN_DY }));

export const POIS: Poi[] = shift(POIS_T);
export const OUTDOOR_LOOT = shift(OUTDOOR_LOOT_T);
export const VEHICLES: Vehicle[] = shift(VEHICLES_T);
export const PROPS: Prop[] = shift(PROPS_T);
export const DRESSING: Prop[] = shift(DRESSING_T);
// nice accident of the shift: the sk-barricade roadblocks that sealed the old
// map edges now sit exactly on the town line where the roads enter the woods —
// the quarantine line at the treeline.

// ---- THE WILDS (authored in world-space) ----

// FARMHOUSE: the lone homestead in the north woods (LimeZu Country House,
// 288x256 native). A true POI — walls/doors/floor/roof-fade all apply.
POIS.push({
  name: 'FARMHOUSE', x: 2760, y: 300, w: 576, h: 512,
  doors: [
    { side: 's', t: 0.14 },                 // porch stairs, west end
    { side: 's', t: 0.68, w: 90 },          // open deck front
    { side: 'e', t: 0.55, breach: true },   // smashed east wall
  ],
  loot: ['snack', 'snack', 'medkit', 'bat'],
});

// the campground that didn't make it (south woods) + the quarantine
// checkpoints where the highway dies at the map edge
PROPS.push(
  { key: 'camp-tent-1', x: 3190, y: 2500, coll: { hx: 44, hy: 18, dy: 34 } },
  { key: 'camp-tent-2', x: 3420, y: 2540, coll: { hx: 44, hy: 18, dy: 34 } },
  { key: 'camp-tent-3', x: 3260, y: 2660, coll: { hx: 40, hy: 14, dy: 26 } },
  { key: 'camp-fire',   x: 3330, y: 2600 },
  { key: 'camp-table',  x: 3395, y: 2655 },
  { key: 'camp-pack-1', x: 3235, y: 2565 },
  { key: 'camp-pack-2', x: 3360, y: 2512 },
  // CHECKPOINT WEST: field-hospital tent, barrier across the road, wire torn open
  { key: 'mil-tent-brown', x: 290, y: 1160, coll: { hx: 170, hy: 70, dy: 130 } },
  { key: 'mil-barrier', x: 330, y: 1462, coll: { hx: 120, hy: 20, dy: 24 } },
  { key: 'mil-wire', x: 235, y: 1430 },
  { key: 'mil-wire', x: 435, y: 1508 },
  { key: 'mil-sandbag', x: 180, y: 1560 },
  { key: 'mil-crate', x: 470, y: 1420 },
  // CHECKPOINT EAST: the mirror that failed the same way
  { key: 'mil-tent-black', x: 5470, y: 1160, coll: { hx: 170, hy: 70, dy: 130 } },
  { key: 'mil-barrier', x: 5430, y: 1462, coll: { hx: 120, hy: 20, dy: 24 } },
  { key: 'mil-wire', x: 5520, y: 1430 },
  { key: 'mil-wire', x: 5330, y: 1508 },
  { key: 'mil-sandbag', x: 5580, y: 1560 },
  { key: 'mil-crate', x: 5290, y: 1420 },
);

// woods loot: the reason a spawn-adjacent agent detours before pushing inland
OUTDOOR_LOOT.push(
  { x: 3320, y: 2578, type: 'snack',  at: 'the CAMPGROUND' },
  { x: 3212, y: 2548, type: 'snack',  at: 'the CAMPGROUND' },
  { x: 3432, y: 2612, type: 'medkit', at: 'the CAMPGROUND' },
  { x: 3282, y: 2622, type: 'bat',    at: 'the CAMPGROUND' },
  { x: 352,  y: 1445, type: 'medkit', at: 'CHECKPOINT WEST' },
  { x: 232,  y: 1482, type: 'medkit', at: 'CHECKPOINT WEST' },
  { x: 5408, y: 1445, type: 'medkit', at: 'CHECKPOINT EAST' },
  { x: 5528, y: 1492, type: 'medkit', at: 'CHECKPOINT EAST' },
  { x: 3355, y: 2500, type: 'stash',  at: 'the CAMPGROUND' },
  { x: 300,  y: 1250, type: 'stash',  at: 'CHECKPOINT WEST' },
);

// named open-air places in the woods (no walls, so not POIs) — labels for the
// booth/feed plus clearings the forest generator respects (clearR carves a
// bigger treeless pocket than the label radius)
export interface Zone { name: string; x: number; y: number; r: number; clearR?: number }
export const ZONES: Zone[] = [
  { name: 'the CAMPGROUND', x: 3300, y: 2570, r: 230, clearR: 310 },
  { name: 'CHECKPOINT WEST', x: 280, y: 1330, r: 210, clearR: 430 },
  { name: 'CHECKPOINT EAST', x: 5480, y: 1330, r: 210, clearR: 430 },
];

export function zoneAt(x: number, y: number): Zone | null {
  for (const z of ZONES) {
    if (Math.hypot(x - z.x, y - z.y) < z.r) return z;
  }
  return null;
}

// The forest ring. Generated, not hand-authored — but it MUST be seeded:
// the sidecar builds tree colliders from the same array the browser draws
// sprites from, and there is no wire sync for statics. Never Math.random here.
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// art keys resolve in townArt.ts (LimeZu Camping singles); coll boxes sit at
// the trunk/base like the existing town trees
const TREE_SPECS: { key: string; w: number; coll: { hx: number; hy: number; dy: number } }[] = [
  { key: 'ftree-1', w: 20, coll: { hx: 10, hy: 7, dy: 34 } },  // teal pine 32x48
  { key: 'ftree-2', w: 16, coll: { hx: 10, hy: 7, dy: 48 } },  // tall teal pine 32x64
  { key: 'ftree-3', w: 16, coll: { hx: 10, hy: 7, dy: 48 } },  // dark pine 32x64
  { key: 'ftree-4', w: 10, coll: { hx: 12, hy: 8, dy: 44 } },  // teal round 64x64
  { key: 'ftree-5', w: 10, coll: { hx: 12, hy: 8, dy: 44 } },  // dark round 64x64
  { key: 'ftree-6', w: 7,  coll: { hx: 12, hy: 8, dy: 44 } },  // green round 64x64
  { key: 'ftree-7', w: 7,  coll: { hx: 9,  hy: 6, dy: 22 } },  // small clump 32x32
  { key: 'ftree-8', w: 6,  coll: { hx: 10, hy: 7, dy: 34 } },  // olive pine 32x48
  { key: 'fdead-1', w: 3,  coll: { hx: 8,  hy: 6, dy: 34 } },  // dead tree 48x48
  { key: 'fdead-2', w: 3,  coll: { hx: 8,  hy: 6, dy: 34 } },
  { key: 'frock-1', w: 3,  coll: { hx: 10, hy: 6, dy: 6 } },   // boulder 16x16
  { key: 'frock-2', w: 3,  coll: { hx: 10, hy: 6, dy: 6 } },
  { key: 'frock-3', w: 2,  coll: { hx: 10, hy: 6, dy: 6 } },
];

function genForest(): Prop[] {
  const rng = mulberry32(0x0B57A11);
  const total = TREE_SPECS.reduce((s, t) => s + t.w, 0);
  const pick = () => {
    let r = rng() * total;
    for (const t of TREE_SPECS) { if ((r -= t.w) < 0) return t; }
    return TREE_SPECS[0];
  };
  const out: Prop[] = [];
  // agents steer by straight line + bump detours (no pathfinding) — keep the
  // woods walkable: generous road clearance, min spacing, POI aprons
  const blocked = (x: number, y: number, gap: number) => {
    if (!inWoods(x, y)) return true;
    if (y > ROAD_H.y0 - 90 && y < ROAD_H.y1 + 90) return true;
    if (x > ROAD_V.x0 - 90 && x < ROAD_V.x1 + 90) return true;
    if (x > ROAD_V2.x0 - 90 && x < ROAD_V2.x1 + 90) return true;
    for (const p of POIS) {
      if (Math.abs(x - p.x) < p.w / 2 + 70 && Math.abs(y - p.y) < p.h / 2 + 70) return true;
    }
    for (const z of ZONES) {
      if (Math.hypot(x - z.x, y - z.y) < (z.clearR ?? z.r) + 60) return true;
    }
    return out.some(o => Math.hypot(o.x - x, o.y - y) < gap);
  };
  const put = (x: number, y: number) => {
    const t = pick();
    out.push({ key: t.key, x: Math.round(x), y: Math.round(y), coll: t.coll });
  };
  // treeline rows hugging the map border — hides the hard world edge
  for (let x = 60; x < MAP_W - 50; x += 95 + rng() * 55) {
    const yT = 46 + rng() * 30, yB = MAP_H - 46 - rng() * 30;
    if (!blocked(x, yT, 70)) put(x, yT);
    if (!blocked(x, yB, 70)) put(x, yB);
  }
  for (let y = 130; y < MAP_H - 120; y += 95 + rng() * 55) {
    const xL = 46 + rng() * 30, xR = MAP_W - 46 - rng() * 30;
    if (!blocked(xL, y, 70)) put(xL, y);
    if (!blocked(xR, y, 70)) put(xR, y);
  }
  // the body of the woods
  const target = out.length + 230;
  let tries = 0;
  while (out.length < target && tries < 9000) {
    tries++;
    const x = 60 + rng() * (MAP_W - 120);
    const y = 84 + rng() * (MAP_H - 170);
    if (!blocked(x, y, 115)) put(x, y);
  }
  return out;
}

export const FOREST: Prop[] = genForest();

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

// every building's physics walls, precomputed once — line-of-sight and the
// statics builder must agree on where the walls are
export const POI_WALLS: { poi: Poi; walls: WallRect[] }[] =
  POIS.map(p => ({ poi: p, walls: buildingWalls(p) }));

// segment vs axis-aligned rect (slab test)
function segHitsRect(x0: number, y0: number, x1: number, y1: number, r: WallRect): boolean {
  let t0 = 0, t1 = 1;
  for (const [p, d, lo, hi] of [
    [x0, x1 - x0, r.x - r.hx, r.x + r.hx],
    [y0, y1 - y0, r.y - r.hy, r.y + r.hy],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (p < lo || p > hi) return false;
    } else {
      let a = (lo - p) / d, b = (hi - p) / d;
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
      if (t0 > t1) return false;
    }
  }
  return true;
}

// walls block sight; door gaps don't — a walker shambling past an open
// doorway still catches a glimpse of whoever's inside
export function hasLOS(x0: number, y0: number, x1: number, y1: number): boolean {
  for (const { poi: p, walls } of POI_WALLS) {
    const L = p.x - p.w / 2 - T, R = p.x + p.w / 2 + T;
    const TP = p.y - p.h / 2 - T, B = p.y + p.h / 2 + T;
    if (Math.max(x0, x1) < L || Math.min(x0, x1) > R ||
        Math.max(y0, y1) < TP || Math.min(y0, y1) > B) continue;
    for (const w of walls) if (segHitsRect(x0, y0, x1, y1, w)) return false;
  }
  return true;
}

const WALLS_BY_POI = new Map(POI_WALLS.map(pw => [pw.poi, pw.walls]));
const STANDOFF = 22;   // steering waypoints sit this far off the wall plane

const clearOf = (walls: WallRect[], x0: number, y0: number, x1: number, y1: number) =>
  !walls.some(w => segHitsRect(x0, y0, x1, y1, w));

// door point + a standoff point just outside it — approaching along a wall
// grazes the wall rects, so outdoor steering aims at the standoff instead
function doorNav(p: Poi) {
  return p.doors.map(d => {
    switch (d.side) {
      case 'n': return { x: p.x - p.w / 2 + d.t * p.w, y: p.y - p.h / 2, wx: p.x - p.w / 2 + d.t * p.w, wy: p.y - p.h / 2 - STANDOFF };
      case 's': return { x: p.x - p.w / 2 + d.t * p.w, y: p.y + p.h / 2, wx: p.x - p.w / 2 + d.t * p.w, wy: p.y + p.h / 2 + STANDOFF };
      case 'w': return { x: p.x - p.w / 2, y: p.y - p.h / 2 + d.t * p.h, wx: p.x - p.w / 2 - STANDOFF, wy: p.y - p.h / 2 + d.t * p.h };
      case 'e': return { x: p.x + p.w / 2, y: p.y - p.h / 2 + d.t * p.h, wx: p.x + p.w / 2 + STANDOFF, wy: p.y - p.h / 2 + d.t * p.h };
    }
  });
}

// the "route to the entrance" primitive: when the straight line to d crosses
// a building boundary, steer for the doorway with the shortest total walk
// instead of pushing on the wall — and when the doorway itself is around the
// building, round the nearest corner first. Callers re-invoke every frame,
// so multi-corner trips converge one hop at a time.
export function approachPoint(x: number, y: number, d: { x: number; y: number }): { x: number; y: number } {
  const inP = poiAt(x, y);
  const destP = poiAt(d.x, d.y);
  if (inP === destP) return d;
  const boundary: Poi = (inP ?? destP)!;
  const doors = doorNav(boundary);

  if (inP) {
    // heading out (or to another building — out first): the interior is
    // convex, every door is straight-line reachable from anywhere inside
    let best = d, bs = Infinity, bd = Infinity;
    for (const dp of doors) {
      const dm = Math.hypot(dp.x - x, dp.y - y);
      const s = dm + Math.hypot(d.x - dp.x, d.y - dp.y);
      if (s < bs) { bs = s; bd = dm; best = { x: dp.x, y: dp.y }; }
    }
    return bd > 20 ? best : d;
  }

  // outside, dest inside: pick the door by total walk, aim at its standoff
  const walls = WALLS_BY_POI.get(boundary)!;
  let W: { x: number; y: number } | null = null, bs = Infinity, bd = Infinity;
  for (const dp of doors) {
    const dm = Math.hypot(dp.wx - x, dp.wy - y);
    const s = dm + Math.hypot(d.x - dp.wx, d.y - dp.wy);
    if (s < bs) { bs = s; bd = dm; W = { x: dp.wx, y: dp.wy }; }
  }
  if (!W || bd <= 24) return d;   // in the gap — step through
  if (clearOf(walls, x, y, W.x, W.y)) return W;
  // the door is around the building: hop the visible corner that shortens
  // the walk (skip a corner we're already standing on)
  const m = STANDOFF + T / 2;
  const L = boundary.x - boundary.w / 2 - m, R = boundary.x + boundary.w / 2 + m;
  const TP = boundary.y - boundary.h / 2 - m, B = boundary.y + boundary.h / 2 + m;
  let hop: { x: number; y: number } | null = null, hs = Infinity;
  for (const c of [{ x: L, y: TP }, { x: R, y: TP }, { x: L, y: B }, { x: R, y: B }]) {
    const dm = Math.hypot(c.x - x, c.y - y);
    if (dm < 12 || !clearOf(walls, x, y, c.x, c.y)) continue;
    const s = dm + Math.hypot(W.x - c.x, W.y - c.y);
    if (s < hs) { hs = s; hop = c; }
  }
  return hop ?? W;
}
