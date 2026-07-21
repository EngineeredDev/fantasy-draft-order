// Horror City character art (assets/ is gitignored — license forbids redistribution).
// Sheet formats (verified by pixel-scanning the sheets):
//   humans  HC_Humans{1-4}A.png   192x256, char block 48x128 = 3 frames (16x32) x 4 dirs
//   zombies HC_Zombies{1-4}{A-D}  240x256, char block 60x128 = 3 frames (20x32) x 4 dirs
//   dead    !HC_Humans{1-4}_Dead  384x256, 32x32 cells: rows 0-3 = A-outfit char pairs,
//           per row [charX clean x3][charY clean x3][charX gory x3][charY gory x3]
//   faces   HC_Face{n}A.png       192x96, 4x2 grid of 48x48 expressions:
//           0 angry 1 eyes-closed 2 side-eye 3 talk 4 grit 5 shout 6 smirk 7 laugh
//   zbases  Bases/$*ZomBase*.png  60x128 = one char block: bare shambler body,
//           3 frames (20x32) x 4 dirs — horde walkers, rot-recolored at load
// Direction rows are down/left/right/up. Char numbers are 1-32 across the 4 sheets;
// managers pin theirs via MANAGERS[i].hc. Zombie sheets mirror human designs 1:1 —
// which is why the anonymous horde does NOT use them: a walker in an outfit reads
// as a person. Outfit = used to be somebody; grey bare body = just the dead.
import Phaser from 'phaser';
import { MANAGERS } from './data/managers';

const P1 = 'assets/horror-city/pack1/Horror City - Sprite Pack 1/';
const P2 = 'assets/horror-city/pack2/Horror City - Sprite Pack 2/';
const PB = 'assets/horror-city/bases/Bases/';

export const hcSheet = (hc: number) => ((hc - 1) / 8 | 0) + 1;
export const hcLocal = (hc: number) => (hc - 1) % 8;
const pack = (sheet: number) => (sheet <= 2 ? P1 : P2);

const ZBASES = [
  '$MaleZomBase_Light', '$MaleZomBase_Mid', '$MaleZomBase_Dark',
  '$FemZomBase_Light', '$FemZomBase_Mid', '$FemZomBase_Dark',
  '$MaleZomBaseLarge_Light', '$MaleZomBaseLarge_Mid', '$MaleZomBaseLarge_Dark',
  '$FemZomBaseLarge_Light', '$FemZomBaseLarge_Mid', '$FemZomBaseLarge_Dark',
];

// Corpse-grey recipes (Matt-approved 2026-07-18; green rejected, charcoal cut
// for dying under the night dim). Applied to the skin ramp of the base bodies;
// eyes/outline/shadow pass through, the open maw stays dark, underwear → rags.
type Rot = { base: (l: number) => [number, number, number]; blotch?: number; blood?: number };
const ROT: Record<string, Rot> = {
  pale:    { base: l => [l * 0.78 + 26, l * 0.82 + 26, l * 0.86 + 24] },  // fresh, bloodless
  ash:     { base: l => [l * 0.72, l * 0.80, l * 0.74] },                 // the anchor grey
  slate:   { base: l => [l * 0.60 + 8, l * 0.66 + 10, l * 0.74 + 14] },   // cold morgue blue
  mottled: { base: l => [l * 0.72, l * 0.80, l * 0.74], blotch: 0.16 },   // necrotic patches
  gorged:  { base: l => [l * 0.74, l * 0.80, l * 0.76], blood: 0.05 },    // dried feed specks
};
const ROT_MIX = ['ash', 'slate', 'mottled', 'pale', 'gorged'];
const ROT_VARIANTS = 2;   // recipes per body → 24 distinct walkers

// generic-walker pool: rot-recolored bare bodies (filled by registerHC)
const POOL: { key: string; local: number }[] = [];

export function preloadHC(scene: Phaser.Scene) {
  for (let s = 1; s <= 4; s++) {
    scene.load.image(`hc-h${s}`, pack(s) + `HC_Humans${s}A.png`);
    scene.load.image(`hc-za${s}`, pack(s) + `HC_Zombies${s}A.png`);
    scene.load.image(`hc-d${s}`, pack(s) + `!HC_Humans${s}_Dead.png`);
  }
  for (let i = 0; i < ZBASES.length; i++) {
    scene.load.image(`hc-zb${i}`, PB + ZBASES[i] + '.png');
  }
  for (const m of MANAGERS) {
    scene.load.image(`hc-face-${m.hc}`, pack(hcSheet(m.hc)) + `Faces/HC_Face${m.hc}A.png`);
  }
  scene.load.image('hc-zomface', P1 + 'Faces/HC_ZomFace1A.png');
}

// Deterministic clumpy noise so rot reads as patches, not static
const hash = (px: number, py: number, seed: number, k: number) => {
  let h = (px * 73856093) ^ (py * 19349663) ^ (seed * 83492791) ^ (k * 2654435761);
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
};

function rotTexture(scene: Phaser.Scene, srcKey: string, outKey: string,
                    recipe: Rot, seed: number, gain: number) {
  if (scene.textures.exists(outKey)) return;
  const img = scene.textures.get(srcKey).getSourceImage() as HTMLImageElement;
  const cv = document.createElement('canvas');
  cv.width = img.width; cv.height = img.height;
  const g = cv.getContext('2d')!;
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, cv.width, cv.height);
  const p = d.data, w = cv.width;
  for (let i = 0; i < p.length; i += 4) {
    if (p[i + 3] < 40) continue;
    const r = p[i], gg = p[i + 1], b = p[i + 2];
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    const sat = mx === 0 ? 0 : (mx - mn) / mx;
    if (!(r > gg && gg >= b && sat > 0.12 && mx > 60)) continue;  // not the skin ramp
    const px = (i / 4) % w, py = (i / 4 / w) | 0;
    const lum = 0.3 * r + 0.59 * gg + 0.11 * b;
    if (r > gg * 1.6 && mx > 90) {
      if (py % 32 < 15) { p[i] = 46; p[i + 1] = 14; p[i + 2] = 14; }  // keep the maw dark
      else { p[i] = r * 0.40; p[i + 1] = gg * 0.30; p[i + 2] = b * 0.30; }  // underwear → rags
      continue;
    }
    let [nr, ng, nb] = recipe.base(lum);
    if (recipe.blotch && hash(px >> 2, py >> 2, seed, 1) < recipe.blotch) {
      nr *= 0.55; ng *= 0.58; nb *= 0.55;
    }
    if (recipe.blood && hash(px >> 1, py >> 1, seed, 2) < recipe.blood) {
      nr = 84 + lum * 0.15; ng = 20; nb = 16;
    }
    p[i] = nr * gain; p[i + 1] = ng * gain; p[i + 2] = nb * gain;
  }
  g.putImageData(d, 0, 0);
  const tex = scene.textures.addCanvas(outKey, cv)!;
  tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
  for (let dir = 0; dir < 4; dir++) {
    for (let f = 0; f < 3; f++) {
      tex.add(`c0-${dir}-${f}`, 0, f * 20, dir * 32, 20, 32);
    }
  }
}

export function registerHC(scene: Phaser.Scene) {
  for (let s = 1; s <= 4; s++) {
    const humans = scene.textures.get(`hc-h${s}`);
    const dead = scene.textures.get(`hc-d${s}`);
    for (let local = 0; local < 8; local++) {
      const bc = local % 4, br = local < 4 ? 0 : 1;
      for (let dir = 0; dir < 4; dir++) {
        for (let f = 0; f < 3; f++) {
          if (!humans.has(`c${local}-${dir}-${f}`)) {
            humans.add(`c${local}-${dir}-${f}`, 0, bc * 48 + f * 16, br * 128 + dir * 32, 16, 32);
          }
        }
      }
      const pairRow = local >> 1, pos = local & 1;
      for (let f = 0; f < 3; f++) {
        if (!dead.has(`d${local}-clean-${f}`)) {
          dead.add(`d${local}-clean-${f}`, 0, (pos * 3 + f) * 32, pairRow * 32, 32, 32);
          dead.add(`d${local}-gory-${f}`, 0, (6 + pos * 3 + f) * 32, pairRow * 32, 32, 32);
        }
      }
    }
    const zom = scene.textures.get(`hc-za${s}`);
    for (let local = 0; local < 8; local++) {
      const bc = local % 4, br = local < 4 ? 0 : 1;
      for (let dir = 0; dir < 4; dir++) {
        for (let f = 0; f < 3; f++) {
          if (!zom.has(`c${local}-${dir}-${f}`)) {
            zom.add(`c${local}-${dir}-${f}`, 0, bc * 60 + f * 20, br * 128 + dir * 32, 20, 32);
          }
        }
      }
    }
  }
  POOL.length = 0;
  for (let i = 0; i < ZBASES.length; i++) {
    for (let v = 0; v < ROT_VARIANTS; v++) {
      const key = `hc-rot-${i}-${v}`;
      rotTexture(scene, `hc-zb${i}`, key,
        ROT[ROT_MIX[(i * ROT_VARIANTS + v) % ROT_MIX.length]],
        7 + i * 31 + v * 17,
        0.92 + ((i * 37 + v * 53) % 10) / 10 * 0.16);
      POOL.push({ key, local: 0 });
    }
  }
}

// walker art is picked by the sim's per-zombie skinSeed so every client (and
// every rejoin) renders the same body on the same walker
export function walkerSkinFor(seed: number): { key: string; local: number } {
  return POOL[Math.abs(seed | 0) % POOL.length];
}

// 48x48 face crops as data URIs (rail chips + broadcast cards), cached
const faceCache = new Map<string, string>();

function cropFace(scene: Phaser.Scene, texKey: string, expr: number): string {
  const id = `${texKey}:${expr}`;
  const hit = faceCache.get(id);
  if (hit) return hit;
  const img = scene.textures.get(texKey).getSourceImage() as HTMLImageElement;
  const cv = document.createElement('canvas');
  cv.width = 48; cv.height = 48;
  const g = cv.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  g.drawImage(img, (expr % 4) * 48, (expr / 4 | 0) * 48, 48, 48, 0, 0, 48, 48);
  const uri = cv.toDataURL();
  faceCache.set(id, uri);
  return uri;
}

export const faceURI = (scene: Phaser.Scene, mgrIndex: number, expr: number) =>
  cropFace(scene, `hc-face-${MANAGERS[mgrIndex].hc}`, expr);

export const zomFaceURI = (scene: Phaser.Scene, expr = 0) =>
  cropFace(scene, 'hc-zomface', expr);
