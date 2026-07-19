// Horror City character art (assets/ is gitignored — license forbids redistribution).
// Sheet formats (verified by pixel-scanning the sheets):
//   humans  HC_Humans{1-4}A.png   192x256, char block 48x128 = 3 frames (16x32) x 4 dirs
//   zombies HC_Zombies{1-4}{A-D}  240x256, char block 60x128 = 3 frames (20x32) x 4 dirs
//   dead    !HC_Humans{1-4}_Dead  384x256, 32x32 cells: rows 0-3 = A-outfit char pairs,
//           per row [charX clean x3][charY clean x3][charX gory x3][charY gory x3]
//   faces   HC_Face{n}A.png       192x96, 4x2 grid of 48x48 expressions:
//           0 angry 1 eyes-closed 2 side-eye 3 talk 4 grit 5 shout 6 smirk 7 laugh
// Direction rows are down/left/right/up. Char numbers are 1-32 across the 4 sheets;
// managers pin theirs via MANAGERS[i].hc. Zombie sheets mirror human designs 1:1.
import type Phaser from 'phaser';
import { MANAGERS } from './data/managers';

const P1 = 'assets/horror-city/pack1/Horror City - Sprite Pack 1/';
const P2 = 'assets/horror-city/pack2/Horror City - Sprite Pack 2/';

export const hcSheet = (hc: number) => ((hc - 1) / 8 | 0) + 1;
export const hcLocal = (hc: number) => (hc - 1) % 8;
const pack = (sheet: number) => (sheet <= 2 ? P1 : P2);

// generic-walker pool: every design NOT cast as a manager, in two colorways
const CAST = new Set(MANAGERS.map(m => m.hc));
const POOL: { key: string; local: number }[] = [];

export function preloadHC(scene: Phaser.Scene) {
  for (let s = 1; s <= 4; s++) {
    scene.load.image(`hc-h${s}`, pack(s) + `HC_Humans${s}A.png`);
    scene.load.image(`hc-za${s}`, pack(s) + `HC_Zombies${s}A.png`);
    scene.load.image(`hc-zc${s}`, pack(s) + `HC_Zombies${s}C.png`);
    scene.load.image(`hc-d${s}`, pack(s) + `!HC_Humans${s}_Dead.png`);
  }
  for (const m of MANAGERS) {
    scene.load.image(`hc-face-${m.hc}`, pack(hcSheet(m.hc)) + `Faces/HC_Face${m.hc}A.png`);
  }
  scene.load.image('hc-zomface', P1 + 'Faces/HC_ZomFace1A.png');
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
    for (const v of ['a', 'c']) {
      const zom = scene.textures.get(`hc-z${v}${s}`);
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
  }
  if (!POOL.length) {
    for (let n = 1; n <= 32; n++) {
      if (CAST.has(n)) continue;
      POOL.push({ key: `hc-za${hcSheet(n)}`, local: hcLocal(n) });
      POOL.push({ key: `hc-zc${hcSheet(n)}`, local: hcLocal(n) });
    }
  }
}

export function walkerSkin(): { key: string; local: number } {
  return POOL[Math.random() * POOL.length | 0];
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
