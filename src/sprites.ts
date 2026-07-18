// Programmatic pixel sprites (12x17), ported from the design mocks. These are
// the placeholder art for Phase 1-3; a purchased tileset replaces them in Phase 4.
import type { Manager } from './data/managers';

export const SPRITE_W = 12;
export const SPRITE_H = 17;

export type PxFn = (x: number, y: number, w: number, h: number, color: string) => void;

export interface CharOpts {
  c1: number;
  c2: number;
  zombie?: boolean;
  frame?: number;
  walk?: boolean;
}

const css = (n: number) => '#' + n.toString(16).padStart(6, '0');

function mix(a: number, b: number, t: number) {
  const ch = (s: number) => ((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t | 0;
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

// draw a 12x17-unit character through px(x,y,w,h,color)
export function drawChar(px: PxFn, o: CharOpts) {
  const z = o.zombie, f = (o.frame ?? 0) | 0, walking = o.walk !== false;
  const skin = z ? '#a8d072' : '#eab287';
  const skinS = z ? '#78a04c' : '#c98e63';
  const c1 = z ? mix(o.c1, 0x5a6b4a, .55) : css(o.c1);
  const c2 = z ? mix(o.c2, 0x46543c, .55) : css(o.c2);
  const hx = z && walking ? (f % 2) : 0;            // zombie head lurch
  const bob = !z && walking && (f % 2) ? 1 : 0;     // survivor step bob
  if (z) {
    px(3 + hx, 1, 6, 1, '#2f3d24');                 // messy hair
    px(3 + hx, 2, 1, 1, '#2f3d24'); px(8 + hx, 2, 1, 1, '#2f3d24'); px(4 + hx, 2, 4, 1, skin);
    px(3 + hx, 3, 6, 1, skin); px(4 + hx, 3, 1, 1, '#ff5039');   // uneven red eyes
    px(3 + hx, 4, 6, 1, skin); px(7 + hx, 4, 1, 1, '#ff5039');
    px(3 + hx, 5, 6, 1, skin);
    px(3 + hx, 6, 6, 1, skinS); px(5 + hx, 6, 2, 1, '#4a1410');  // mouth
  } else {
    px(4, 0 + bob, 4, 1, c1);                       // team cap
    px(3, 1 + bob, 6, 1, c1);
    px(3, 2 + bob, 6, 1, c1);
    px(2, 3 + bob, 8, 1, c2);                       // brim
    px(3, 4 + bob, 6, 1, skin);
    px(3, 5 + bob, 6, 1, skin);
    px(4, 5 + bob, 1, 1, '#26221e'); px(7, 5 + bob, 1, 1, '#26221e');
    px(3, 6 + bob, 6, 1, skinS);
  }
  px(5, 7, 2, 1, skinS);                            // neck
  // torso
  px(2, 8 + bob, 8, 1, c1); px(2, 9 + bob, 8, 1, c1);
  px(2, 10 + bob, 8, 1, c1); px(2, 11 + bob, 8, 1, c1);
  if (z) { px(2, 12, 2, 1, c2); px(5, 12, 1, 1, c2); px(8, 12, 2, 1, c2); }  // torn hem
  else { px(2, 12 + bob, 8, 1, c2); }
  if (z) { px(7, 9, 2, 2, '#6e1812'); }             // blood stain
  else { px(5, 9 + bob, 2, 2, '#efeadb'); }         // jersey number patch
  // arms
  if (z) {
    const ay = 8 + (walking ? (f % 2) : 0);
    px(0, ay, 2, 2, skin); px(10, ay, 2, 2, skin);  // raised grabby hands
  } else {
    const sw = walking ? (f % 2) : 0;
    px(1, 9 + bob - sw, 1, 2, c2); px(10, 9 + bob + sw, 1, 2, c2);
    px(1, 11 + bob - sw, 1, 1, skin); px(10, 11 + bob + sw, 1, 1, skin);
  }
  // legs
  const pants = z ? '#2e3542' : '#3c4658', pantsS = z ? '#242a35' : '#333d4c';
  px(3, 13, 6, 1, pants); px(3, 14, 6, 1, pants);
  if (z) {
    px(3, 15, 2, 1, pantsS); px(7, 15, 2, 1, skin); // one bare leg
    px(3, 16, 2, 1, '#22262c'); px(7, 16, 2, 1, skinS);
  } else {
    px(3, 15, 2, 1, pantsS); px(7, 15, 2, 1, pantsS);
    px(3, 16, 2, 1, '#22262c'); px(7, 16, 2, 1, '#22262c');
  }
}

// Generic walkers (the anonymous horde): 3 drab palette variants, keys 'zom-0..2'.
const ZOM_PALETTES: [number, number][] = [
  [0x5a6b52, 0x424f3c], [0x6b5f52, 0x4f463c], [0x53616b, 0x3c474f],
];

export function bakeZombieTextures(scene: Phaser.Scene) {
  for (let i = 0; i < ZOM_PALETTES.length; i++) {
    const key = `zom-${i}`;
    if (scene.textures.exists(key)) continue;
    const cv = document.createElement('canvas');
    cv.width = SPRITE_W * 2; cv.height = SPRITE_H;
    const g = cv.getContext('2d')!;
    for (const frame of [0, 1]) {
      const ox = frame * SPRITE_W;
      drawChar((x, y, w, h, c) => { g.fillStyle = c; g.fillRect(ox + x, y, w, h); },
        { c1: ZOM_PALETTES[i][0], c2: ZOM_PALETTES[i][1], zombie: true, frame });
    }
    const tex = scene.textures.addCanvas(key, cv)!;
    tex.add('f0', 0, 0, 0, SPRITE_W, SPRITE_H);
    tex.add('f1', 0, SPRITE_W, 0, SPRITE_W, SPRITE_H);
  }
}

// Loot pickup icons, keys 'loot-<type>'.
export function bakeLootTextures(scene: Phaser.Scene) {
  const draw: Record<string, [number, number, (g: CanvasRenderingContext2D) => void]> = {
    'loot-medkit': [10, 8, g => {
      g.fillStyle = '#e9e5d3'; g.fillRect(0, 0, 10, 8);
      g.fillStyle = '#e2422c'; g.fillRect(4, 1, 2, 6); g.fillRect(2, 3, 6, 2);
    }],
    'loot-snack': [8, 8, g => {
      g.fillStyle = '#e8b23c'; g.fillRect(0, 1, 8, 7);
      g.fillStyle = '#b3821f'; g.fillRect(0, 3, 8, 2); g.fillRect(2, 0, 4, 1);
    }],
    'loot-bat': [4, 12, g => {
      g.fillStyle = '#8a5a30'; g.fillRect(1, 0, 2, 12);
      g.fillStyle = '#a8743f'; g.fillRect(0, 0, 4, 5);
    }],
    'loot-machete': [4, 13, g => {
      g.fillStyle = '#b9c4c9'; g.fillRect(1, 0, 2, 9); g.fillRect(0, 1, 3, 6);
      g.fillStyle = '#6e4a28'; g.fillRect(1, 9, 2, 4);
    }],
  };
  for (const key of Object.keys(draw)) {
    if (scene.textures.exists(key)) continue;
    const [w, h, fn] = draw[key];
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    fn(cv.getContext('2d')!);
    scene.textures.addCanvas(key, cv);
  }
}

// Bake a 2-frame walk sheet per manager into the Phaser texture manager.
// Texture key: `mgr-<i>` (survivor) / `zed-<i>` (zombie), frames 'f0' and 'f1'.
export function bakeManagerTextures(scene: Phaser.Scene, managers: Manager[]) {
  for (let i = 0; i < managers.length; i++) {
    for (const zombie of [false, true]) {
      const key = `${zombie ? 'zed' : 'mgr'}-${i}`;
      if (scene.textures.exists(key)) continue;
      const cv = document.createElement('canvas');
      cv.width = SPRITE_W * 2; cv.height = SPRITE_H;
      const g = cv.getContext('2d')!;
      for (const frame of [0, 1]) {
        const ox = frame * SPRITE_W;
        drawChar((x, y, w, h, c) => { g.fillStyle = c; g.fillRect(ox + x, y, w, h); },
          { c1: managers[i].c1, c2: managers[i].c2, zombie, frame });
      }
      const tex = scene.textures.addCanvas(key, cv)!;
      tex.add('f0', 0, 0, 0, SPRITE_W, SPRITE_H);
      tex.add('f1', 0, SPRITE_W, 0, SPRITE_W, SPRITE_H);
    }
  }
}
