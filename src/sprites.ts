// Programmatic pixel icons. Characters moved to Horror City art (hcSprites.ts)
// in Phase 4; only the loot pickups remain hand-drawn.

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
    // BRAIN STASH — a pink brain in an amber-strapped jar (betting currency)
    'loot-stash': [10, 10, g => {
      g.fillStyle = '#cfd8dc'; g.fillRect(1, 2, 8, 8);
      g.fillStyle = '#e893a9'; g.fillRect(2, 3, 6, 5);
      g.fillStyle = '#c66a84'; g.fillRect(3, 4, 2, 1); g.fillRect(6, 5, 1, 2); g.fillRect(4, 6, 2, 1);
      g.fillStyle = '#e8b23c'; g.fillRect(1, 0, 8, 2);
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
