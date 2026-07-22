// Renders the town from the LimeZu Modern Exteriors 16x16 pack (assets/ is
// gitignored — licenses forbid redistribution). 1 native px = 2 world px.
// Physics stays in town.ts configs; this file is visuals only:
//   - ground: one big baked canvas (grass, roads, sidewalks, interior floors)
//   - buildings: one composited image per POI, y-sorted, alpha-fades when
//     someone is inside (broadcast x-ray)
//   - props + vehicles: y-sorted images from the singles library
import Phaser from 'phaser';
import {
  MAP_W, MAP_H, TOWN, TOWN_DX, TOWN_DY, ROAD_H, ROAD_V, ROAD_V2, WALK,
  POIS, VEHICLES, PROPS, DRESSING, FOREST, type Poi,
} from './town';

const BASE = 'assets/limezu/Modern_Exteriors_16x16/ME_Theme_Sorter_16x16/';
const T1 = '1_Terrains_and_Fences_16x16.png';
const T2 = '2_City_Terrains_16x16.png';
const CP = '3_City_Props_Singles_16x16/ME_Singles_City_Props_16x16_';
const GB = '4_Generic_Building_Singles_16x16/ME_Singles_Generic_Building_16x16_';
const FM = '5_Floor_Modular_Building_Singles_16x16/ME_Singles_Floor_Modular_Building_16x16_';
const SM = '9_Shopping_Center_and_Markets_Singles_16x16/ME_Singles_Shopping_Center_and_Markets_16x16_';
const VH = '10_Vehicles_Singles_16x16/ME_Singles_Vehicles_16x16_';
const HH = '12_Hotel_and_Hospital_Singles_16x16/ME_Singles_Hotel_and_Hospital_16x16_';
const PS = '15_Police_Station_Singles_16x16/ME_Singles_Police_Station_16x16_';
const GY = '19_Graveyard_Singles_16x16/ME_Singles_Graveyard_16x16_';
const CM = '11_Camping_Singles_16x16/ME_Singles_Camping_16x16_';
const AH = '24_Additional_Houses_Singles_16x16/24_Additional_Houses_';
const ML = '23_MIlitary_Base_Singles_16x16/23_MIlitary_Base_16x16_';

const FILES: Record<string, string> = {
  'lz-t1': T1,
  'lz-t2': T2,
  // buildings
  'lz-market5': SM + 'Market_Small_5.png',
  'lz-roof2': FM + 'Roof_2.png',
  'lz-roof6': FM + 'Roof_6.png',
  'lz-butchery': FM + 'Ground_Floor_Butchery_1.png',
  'lz-condo-gf': FM + 'Ground_Floor_Condo_1.png',
  'lz-hardware': GB + 'Hardware_Store.png',
  'lz-hw-sign': GB + 'Hardware_Store_Roof_Sign.png',
  'lz-chapel': GY + 'Grace_Chapel.png',
  'lz-gas': VH + 'Gas_Station_1.png',
  'lz-hotel-sign': HH + 'Hotel_Signboard_1.png',
  'lz-hospital': HH + 'Hospital_1.png',
  'lz-police': PS + 'Police_Station_1.png',
  'lz-country-house': AH + 'Country_House_No_Banisters_16x16.png',
  // vehicles
  'car-left-1': VH + 'Car_Left_1.png',
  'car-left-3': VH + 'Car_Left_3.png',
  'car-right-5': VH + 'Car_Right_5.png',
  'car-up-3': VH + 'Car_Up_3.png',
  'car-down-4': VH + 'Car_Down_4.png',
  'wreck-1': CP + 'Car_Wreck_1.png',
  'wreck-5': CP + 'Car_Wreck_5.png',
  'ambulance-left': VH + 'Ambulance_Left_2.png',
  'ambulance-up': VH + 'Ambulance_Up_1.png',
  'police-car-1': PS + 'Police_Car_1.png',
  'police-car-2': PS + 'Police_Car_2.png',
  // props
  'lamp': CP + 'Street_Lamp_1.png',
  'tree-1': CP + 'Tree_1.png',
  'tree-2': CP + 'Tree_2.png',
  'water-tower': CP + 'Water_Tower_1.png',
  'billboard': CP + 'Billboard_1.png',
  'bench': CP + 'Bench_1.png',
  'hydrant': CP + 'Hydrant_1.png',
  'dumpster': CP + 'Dumpster_1.png',
  'trash-pile': CP + 'Trash_Pile_1.png',
  'trash-small': CP + 'Small_Trash_Pile_1.png',
  'cone': CP + 'Cone_3.png',
  'danger-sign': CP + 'Danger_Sign_1.png',
  'tomb-black-1': GY + 'Small_Black_Tombstone_1.png',
  'tomb-black-2': GY + 'Small_Black_Tombstone_2.png',
  'tomb-black-3': GY + 'Small_Black_Tombstone_3.png',
  'tomb-grey-1': GY + 'Marble_Grey_Tombstone_1.png',
  'tomb-long': GY + 'Long_Tombstone_1.png',
  'cross-grey': GY + 'Grey_Cross_2.png',
  'dirt-pile': GY + 'Big_Pile_Of_Dirt.png',
  'bones': GY + 'Bones.png',
  'grass-tufts': GY + 'Grass_Tufts.png',
  // medical district
  'stretcher-injured-1': HH + 'Stretcher_Injured_1.png',
  'stretcher-injured-2': HH + 'Stretcher_Injured_2.png',
  'stretcher-plain': HH + 'Stretcher_1.png',
  'hospital-sign': HH + 'Hospital_Sign_1.png',
  'badge-sign': PS + 'Badge_Sign_1.png',
  'helicopter': PS + 'Helicopter_1.png',
  'landing-pad': PS + 'Landing_Pad_1.png',
  // the Wilds: forest ring (keys referenced by town.ts TREE_SPECS)
  'ftree-1': CM + 'Tree_195.png',
  'ftree-2': CM + 'Tree_235.png',
  'ftree-3': CM + 'Tree_215.png',
  'ftree-4': CM + 'Tree_9.png',
  'ftree-5': CM + 'Tree_50.png',
  'ftree-6': CM + 'Tree_1.png',
  'ftree-7': CM + 'Tree_260.png',
  'ftree-8': CM + 'Tree_205.png',
  'fdead-1': CM + 'Tree_Dead_14.png',
  'fdead-2': CM + 'Tree_Dead_5.png',
  'frock-1': CM + 'Rock_1.png',
  'frock-2': CM + 'Rock_4.png',
  'frock-3': CM + 'Rock_7.png',
  // the Wilds: campground + quarantine checkpoints
  'camp-tent-1': CM + 'Tent_1.png',
  'camp-tent-2': CM + 'Tent_2.png',
  'camp-tent-3': CM + 'Tent_4.png',
  'camp-fire': CM + 'Campfire_1.png',
  'camp-table': CM + 'Benched_Table_1.png',
  'camp-pack-1': CM + 'Backpack_1.png',
  'camp-pack-2': CM + 'Backpack_5.png',
  'mil-tent-brown': ML + 'Military_Tent_Brown.png',
  'mil-tent-black': ML + 'Military_Tent_Black.png',
  'mil-barrier': ML + 'Barrier.png',
  'mil-wire': ML + 'Barbed_Wire_1_Horizontal.png',
  'mil-sandbag': ML + 'Sandbag_Horizontal_Single.png',
  'mil-crate': ML + 'Military_Tent_Box.png',
};

// Cute SCKR "Post-Apocalyptic Zombie City" pages (painterly, decals only)
const SK = 'assets/sckr-zombie-city/zombie city/';
const SK_PAGES: Record<string, string> = {
  sk1: SK + '1.png', sk2: SK + '2.png', sk3: SK + '3.png',
  sk4: SK + '4.png', sk7: SK + '7.png', sk8: SK + '8.png',
};

// crops for the y-sorted dressing objects placed via town.ts DRESSING
const SK_CROPS: Record<string, { page: string; x: number; y: number; w: number; h: number; scale?: number }> = {
  'sk-outbreak-sign': { page: 'sk3', x: 238, y: 598, w: 140, h: 78 },
  'sk-helpus-wall': { page: 'sk3', x: 0, y: 593, w: 230, h: 82 },
  'sk-zombie-xing': { page: 'sk2', x: 520, y: 196, w: 70, h: 88 },
  'sk-evac-signs': { page: 'sk2', x: 478, y: 100, w: 122, h: 92 },
  'sk-zombie-zone': { page: 'sk4', x: 0, y: 678, w: 92, h: 88 },
  'sk-survivors-here': { page: 'sk4', x: 378, y: 578, w: 132, h: 105 },
  'sk-danger-graffiti': { page: 'sk4', x: 573, y: 583, w: 113, h: 95 },
  'sk-help-billboard': { page: 'sk4', x: 289, y: 682, w: 108, h: 82 },
  'sk-barricade-metal': { page: 'sk1', x: 290, y: 390, w: 95, h: 45, scale: 1.3 },
  'sk-barbed-wire': { page: 'sk2', x: 390, y: 197, w: 120, h: 85 },
  'sk-barricade-stripes': { page: 'sk2', x: 676, y: 105, w: 90, h: 62, scale: 1.3 },
  'sk-barricade-orange': { page: 'sk8', x: 383, y: 553, w: 95, h: 45, scale: 1.3 },
  'sk-tent-1': { page: 'sk1', x: 670, y: 483, w: 95, h: 95, scale: 1.2 },
  'sk-tent-2': { page: 'sk1', x: 578, y: 588, w: 92, h: 102, scale: 1.2 },
  'sk-tent-small': { page: 'sk1', x: 577, y: 678, w: 96, h: 86, scale: 1.2 },
  'sk-tires': { page: 'sk2', x: 388, y: 288, w: 190, h: 95 },
  'sk-containers': { page: 'sk1', x: 473, y: 600, w: 110, h: 150, scale: 1.1 },
  'sk-rubble-1': { page: 'sk3', x: 0, y: 487, w: 120, h: 100 },
  'sk-rubble-2': { page: 'sk3', x: 130, y: 487, w: 113, h: 100 },
  'sk-rubble-3': { page: 'sk3', x: 243, y: 487, w: 135, h: 100 },
  'sk-pallet': { page: 'sk7', x: 185, y: 685, w: 120, h: 80 },
  'sk-crates': { page: 'sk7', x: 378, y: 675, w: 140, h: 90 },
};

// flat stains baked into the ground (drawn at half size)
const SK_GROUND: { page: string; x: number; y: number; w: number; h: number; at: [number, number][] }[] = [
  { page: 'sk1', x: 390, y: 487, w: 88, h: 58, at: [[830, 1010], [2440, 700]] },          // green puddle
  { page: 'sk1', x: 473, y: 490, w: 95, h: 60, at: [[1660, 1210], [520, 420]] },          // blue puddle
  { page: 'sk7', x: 233, y: 578, w: 66, h: 52, at: [[1450, 860], [1240, 780], [2280, 880]] },  // dried blood
  { page: 'sk7', x: 247, y: 645, w: 40, h: 26, at: [[1500, 920], [660, 750], [2420, 1350]] },
];

// source regions on the sheets (native px) — found by pixel-scanning the sheets
const REG = {
  asphalt: { sheet: 'lz-t2', x: 328, y: 184, w: 32, h: 32 },
  sidewalk: { sheet: 'lz-t2', x: 112, y: 960, w: 32, h: 32 },
};
// pure grass fill tiles + tuft variants from the terrain autotile block
const GRASS_FILL: [number, number][] = [[16, 112], [48, 128]];
const GRASS_VAR: [number, number][] = [[48, 112], [64, 112], [64, 96]];

export function preloadTownArt(scene: Phaser.Scene) {
  for (const key of Object.keys(FILES)) scene.load.image(key, BASE + FILES[key]);
  for (const key of Object.keys(SK_PAGES)) scene.load.image(key, SK_PAGES[key]);
}

const src = (scene: Phaser.Scene, key: string) =>
  scene.textures.get(key).getSourceImage() as HTMLImageElement;

function tileRegion(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement,
  r: { x: number; y: number; w: number; h: number },
  dx0: number, dy0: number, dx1: number, dy1: number,
) {
  for (let y = dy0; y < dy1; y += r.h) {
    const h = Math.min(r.h, dy1 - y);
    for (let x = dx0; x < dx1; x += r.w) {
      const w = Math.min(r.w, dx1 - x);
      ctx.drawImage(img, r.x, r.y, w, h, x, y, w, h);
    }
  }
}

// occupancy source, satisfied structurally by OutbreakScene
export interface TownWatch {
  agents: { x: number; y: number; state: string }[];
  zombies: { x: number; y: number; state: string; named: unknown }[];
}

export class TownArt {
  private roofs: { poi: Poi; img: Phaser.GameObjects.Image; alpha: number }[] = [];

  build(scene: Phaser.Scene) {
    this.registerSkFrames(scene);
    this.bakeGround(scene);
    this.buildPois(scene);
    this.placeSprites(scene);
    this.placeDressing(scene);
  }

  // named crops on the SCKR pages (dressing + runtime blood splats)
  private registerSkFrames(scene: Phaser.Scene) {
    for (const key of Object.keys(SK_CROPS)) {
      const c = SK_CROPS[key];
      const tex = scene.textures.get(c.page);
      if (!tex.has(key)) tex.add(key, 0, c.x, c.y, c.w, c.h);
    }
    const sk7 = scene.textures.get('sk7');
    if (!sk7.has('blood-big')) {
      sk7.add('blood-big', 0, 233, 578, 66, 52);
      sk7.add('blood-small', 0, 247, 645, 40, 26);
      sk7.add('blood-drip', 0, 533, 633, 45, 30);
    }
  }

  // ---------- ground ----------

  private bakeGround(scene: Phaser.Scene) {
    // canvas textures outlive scene.restart() — stale keys crash addCanvas
    if (scene.textures.exists('town-ground')) scene.textures.remove('town-ground');
    const W = MAP_W / 2, H = MAP_H / 2;   // native px
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    const t1 = src(scene, 'lz-t1'), t2 = src(scene, 'lz-t2');

    for (let y = 0; y < H; y += 16) {
      for (let x = 0; x < W; x += 16) {
        const r = Math.random();
        const [sx, sy] = r < 0.8
          ? GRASS_FILL[r < 0.55 ? 0 : 1]
          : GRASS_VAR[Math.random() * GRASS_VAR.length | 0];
        ctx.drawImage(t1, sx, sy, 16, 16, x, y, 16, 16);
      }
    }

    // mottle the lawn so the repeat doesn't read on the wide shot
    ctx.fillStyle = 'rgba(8, 16, 8, 0.10)';
    for (let i = 0; i < 380; i++) {
      const r = 20 + Math.random() * 55;
      ctx.beginPath();
      ctx.ellipse(Math.random() * W, Math.random() * H, r, r * (0.4 + Math.random() * 0.4), 0, 0, 7);
      ctx.fill();
    }
    const tufts = src(scene, 'grass-tufts');
    for (let i = 0; i < 300; i++) {
      ctx.drawImage(tufts, Math.random() * (W - 16) | 0, Math.random() * (H - 16) | 0);
    }

    // the Wilds: forest floor darker and patchier than the town lawns, so the
    // band reads even where trees are sparse (roads overdraw where they pierce)
    const inTownN = (x: number, y: number) =>
      x > TOWN.x0 / 2 && x < TOWN.x1 / 2 && y > TOWN.y0 / 2 && y < TOWN.y1 / 2;
    ctx.fillStyle = 'rgba(5, 11, 5, 0.18)';
    for (let i = 0; i < 520; i++) {
      const x = Math.random() * W, y = Math.random() * H;
      if (inTownN(x, y)) continue;
      const r = 18 + Math.random() * 50;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * (0.4 + Math.random() * 0.4), 0, 0, 7);
      ctx.fill();
    }
    for (let i = 0; i < 300; i++) {
      const x = Math.random() * (W - 16), y = Math.random() * (H - 16);
      if (inTownN(x, y)) continue;
      ctx.drawImage(tufts, x | 0, y | 0);
    }

    // roads (native halves of the world bands): one main street, two avenues
    const hy0 = ROAD_H.y0 / 2, hy1 = ROAD_H.y1 / 2;
    const wk = WALK / 2;
    const vroads = [ROAD_V, ROAD_V2].map(rv => ({ x0: rv.x0 / 2, x1: rv.x1 / 2 }));
    // sidewalks first (roads overdraw their inner edge)
    tileRegion(ctx, t2, REG.sidewalk, 0, hy0 - wk, W, hy1 + wk);
    for (const v of vroads) tileRegion(ctx, t2, REG.sidewalk, v.x0 - wk, 0, v.x1 + wk, H);
    tileRegion(ctx, t2, REG.asphalt, 0, hy0, W, hy1);
    for (const v of vroads) tileRegion(ctx, t2, REG.asphalt, v.x0, 0, v.x1, H);

    // curbs
    ctx.fillStyle = '#43463e';
    ctx.fillRect(0, hy0 - 1, W, 1); ctx.fillRect(0, hy1, W, 1);
    for (const v of vroads) { ctx.fillRect(v.x0 - 1, 0, 1, H); ctx.fillRect(v.x1, 0, 1, H); }

    // centre dashes, stopping at the intersections
    ctx.fillStyle = '#c9cabe';
    const cy = (hy0 + hy1) / 2 - 1;
    for (let x = 8; x < W - 8; x += 24) {
      if (vroads.some(v => x > v.x0 - wk - 16 && x < v.x1 + wk)) continue;
      ctx.fillRect(x, cy, 10, 2);
    }
    for (const v of vroads) {
      const cx = (v.x0 + v.x1) / 2 - 1;
      for (let y = 8; y < H - 8; y += 24) {
        if (y > hy0 - wk - 16 && y < hy1 + wk) continue;
        ctx.fillRect(cx, y, 2, 10);
      }
    }

    // motel parking apron + stalls
    const mo = POIS.find(p => p.name === 'MOTEL')!;
    const mx0 = (mo.x - mo.w / 2) / 2, mx1 = (mo.x + mo.w / 2) / 2, my1 = (mo.y + mo.h / 2) / 2;
    tileRegion(ctx, t2, REG.asphalt, mx0, my1, mx1, my1 + 36);
    ctx.fillStyle = '#b9bab0';
    for (let x = mx0 + 8; x < mx1 - 4; x += 28) ctx.fillRect(x, my1 + 2, 2, 26);

    // gas station forecourt
    const gs = POIS.find(p => p.name === 'GAS STOP')!;
    const gx0 = (gs.x - gs.w / 2) / 2, gx1 = (gs.x + gs.w / 2) / 2, gy1 = (gs.y + gs.h / 2) / 2;
    tileRegion(ctx, t2, REG.sidewalk, gx0 - 8, gy1 - 8, gx1 + 8, gy1 + 30);
    ctx.fillStyle = 'rgba(20, 20, 16, 0.45)';
    ctx.beginPath(); ctx.ellipse(gx0 + 60, gy1 + 12, 14, 5, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(gx1 - 40, gy1 + 6, 10, 4, 0, 0, 7); ctx.fill();

    // hospital ambulance apron: paved walk from the front doors to the street
    const ho = POIS.find(p => p.name === 'HOSPITAL')!;
    const hx0 = (ho.x - ho.w / 2) / 2, hx1 = (ho.x + ho.w / 2) / 2, hb = (ho.y + ho.h / 2) / 2;
    tileRegion(ctx, t2, REG.sidewalk, hx0, hb, hx1, hy0 - wk);
    // police forecourt: apron from the sidewalk to the station entrance
    const pd = POIS.find(p => p.name === 'POLICE STATION')!;
    const px0 = (pd.x - pd.w / 2) / 2, px1 = (pd.x + pd.w / 2) / 2, pt = (pd.y - pd.h / 2) / 2;
    tileRegion(ctx, t2, REG.sidewalk, px0, hy1 + wk, px1, pt);
    // medevac landing pad, baked flat into the ground (helicopter prop sits on it)
    const pad = src(scene, 'landing-pad');
    ctx.drawImage(pad, (4080 + TOWN_DX) / 2 - 48, (400 + TOWN_DY) / 2 - 52, 96, 96);

    // dried stains and puddles (SCKR, drawn at half size = native-ish scale);
    // `at` coords are authored in town-space — shift like the rest of the town
    for (const s of SK_GROUND) {
      const page = src(scene, s.page);
      for (const [tx, ty] of s.at) {
        const wx = tx + TOWN_DX, wy = ty + TOWN_DY;
        ctx.drawImage(page, s.x, s.y, s.w, s.h,
          (wx / 2 - s.w / 4) | 0, (wy / 2 - s.h / 4) | 0, s.w / 2 | 0, s.h / 2 | 0);
      }
    }

    // interior floors (revealed by the roof-fade x-ray)
    for (const p of POIS) this.bakeFloor(ctx, p);

    const tex = scene.textures.addCanvas('town-ground', cv)!;
    tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
    scene.add.image(0, 0, 'town-ground').setOrigin(0, 0).setScale(2).setDepth(-10);
  }

  private bakeFloor(ctx: CanvasRenderingContext2D, p: Poi) {
    const x0 = (p.x - p.w / 2) / 2, y0 = (p.y - p.h / 2) / 2, w = p.w / 2, h = p.h / 2;
    ctx.fillStyle = '#211f1a';
    ctx.fillRect(x0, y0, w, h);
    // plank seams
    ctx.fillStyle = '#191713';
    for (let y = y0 + 8; y < y0 + h; y += 8) ctx.fillRect(x0, y, w, 1);
    for (let x = x0 + 24; x < x0 + w; x += 24) ctx.fillRect(x, y0, 1, h);
    // wall trim
    ctx.strokeStyle = '#0f0e0b';
    ctx.lineWidth = 3;
    ctx.strokeRect(x0 + 1.5, y0 + 1.5, w - 3, h - 3);
  }

  // ---------- buildings ----------

  private buildPois(scene: Phaser.Scene) {
    for (const p of POIS) {
      if (scene.textures.exists(`bld-${p.name}`)) scene.textures.remove(`bld-${p.name}`);
      const cv = document.createElement('canvas');
      cv.width = p.w / 2; cv.height = p.h / 2;
      const ctx = cv.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      this.compose(scene, ctx, p);
      this.paintBreaches(ctx, p);
      const tex = scene.textures.addCanvas(`bld-${p.name}`, cv)!;
      tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
      const img = scene.add.image(p.x - p.w / 2, p.y - p.h / 2, `bld-${p.name}`)
        .setOrigin(0, 0).setScale(2).setDepth(p.y + p.h / 2);
      this.roofs.push({ poi: p, img, alpha: 1 });

      scene.add.text(p.x, p.y - p.h / 2 - 12, p.name, {
        fontFamily: 'Menlo, monospace', fontSize: '12px', color: '#93a688',
      }).setOrigin(0.5, 1).setResolution(3).setStroke('#070907', 4).setAlpha(0.9).setDepth(2500);
    }
  }

  private compose(scene: Phaser.Scene, ctx: CanvasRenderingContext2D, p: Poi) {
    const at = (key: string, dx: number, dy: number) => ctx.drawImage(src(scene, key), dx, dy);
    switch (p.name) {
      case 'PHARMACY':
        at('lz-market5', 0, 0);
        break;
      case 'DINER':
        at('lz-roof2', 0, 0);
        at('lz-butchery', 0, 96);
        break;
      case 'HARDWARE':
        at('lz-hardware', 0, 0);
        break;
      case 'MOTEL':
        at('lz-roof6', 0, 0); at('lz-roof6', 112, 0);
        at('lz-condo-gf', 0, 96); at('lz-condo-gf', 112, 96);
        at('lz-hotel-sign', 40, 6);
        break;
      case 'GAS STOP':
        at('lz-gas', 0, 0);
        break;
      case 'CHURCH':
        at('lz-chapel', 0, 0);
        break;
      case 'HOSPITAL':
        at('lz-hospital', 0, 0);
        break;
      case 'POLICE STATION':
        at('lz-police', 0, 0);
        break;
      case 'FARMHOUSE':
        at('lz-country-house', 0, 0);
        break;
    }
  }

  // a smashed hole where physics has a door but the art doesn't
  private paintBreaches(ctx: CanvasRenderingContext2D, p: Poi) {
    const W = p.w / 2, H = p.h / 2;
    for (const d of p.doors) {
      if (!d.breach) continue;
      ctx.fillStyle = '#0c0d0a';
      if (d.side === 'e' || d.side === 'w') {
        const y = d.t * H - 8;
        const x = d.side === 'w' ? 0 : W - 6;
        ctx.fillRect(x, y, 6, 16);
        ctx.fillStyle = '#33362c';
        ctx.fillRect(x, y - 2, 6, 2); ctx.fillRect(x, y + 16, 6, 2);
      } else {
        const x = d.t * W - 10;
        const y = d.side === 'n' ? 0 : H - 6;
        ctx.fillRect(x, y, 20, 6);
        ctx.fillStyle = '#33362c';
        ctx.fillRect(x - 2, y, 2, 6); ctx.fillRect(x + 20, y, 2, 6);
      }
    }
  }

  // ---------- props & vehicles ----------

  private placeSprites(scene: Phaser.Scene) {
    for (const v of VEHICLES) {
      const h = src(scene, v.key).height;
      scene.add.image(v.x, v.y, v.key).setScale(2).setDepth(v.y + h - 8);
    }
    for (const pr of PROPS) {
      const h = src(scene, pr.key).height;
      scene.add.image(pr.x, pr.y, pr.key).setScale(2).setDepth(pr.y + h - 4);
    }
    for (const f of FOREST) {
      const h = src(scene, f.key).height;
      scene.add.image(f.x, f.y, f.key).setScale(2).setDepth(f.y + h - 4);
    }
  }

  // SCKR dressing: baseline-anchored, y-sorted, half apparent pixel scale
  private placeDressing(scene: Phaser.Scene) {
    for (const d of DRESSING) {
      const c = SK_CROPS[d.key];
      if (!c) continue;
      scene.add.image(d.x, d.y, c.page, d.key)
        .setOrigin(0.5, 1).setScale(c.scale ?? 1).setDepth(d.y - 2);
    }
  }

  // ---------- per-frame ----------

  update(watch: TownWatch, dt: number) {
    for (const r of this.roofs) {
      const p = r.poi;
      const inside = (o: { x: number; y: number; state: string }) =>
        o.state !== 'dead' &&
        Math.abs(o.x - p.x) < p.w / 2 - 6 && Math.abs(o.y - p.y) < p.h / 2 - 6;
      const occupied = watch.agents.some(inside) ||
        watch.zombies.some(z => z.named !== null && inside(z));
      const target = occupied ? 0.28 : 1;
      r.alpha += (target - r.alpha) * Math.min(1, dt * 6);
      if (Math.abs(r.alpha - target) < 0.01) r.alpha = target;
      r.img.setAlpha(r.alpha);
    }
  }
}
