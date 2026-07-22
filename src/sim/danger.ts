// Coarse spatial danger map: where the horde is, cell-blurred so agents can
// read "that block is crawling" without ray-casting every walker. Rebuilt on
// a slow cadence in Game.step; queried by flee steering, loot scoring and
// the roam reroute rule. Pure sim data — no Phaser, no DOM.
import { MAP_W, MAP_H } from './town.ts';
import { clamp } from './const.ts';
import type { SimZombie } from './types.ts';

const CELL = 320;
const GW = Math.ceil(MAP_W / CELL);
const GH = Math.ceil(MAP_H / CELL);

export class DangerField {
  private grid = new Float32Array(GW * GH);

  // value ≈ living walkers in the cell (plus a spill into neighbors so a
  // pack sitting on a cell border still reads from both sides)
  update(zombies: SimZombie[]) {
    this.grid.fill(0);
    for (const z of zombies) {
      if (z.state === 'dead') continue;
      const cx = clamp(z.x / CELL | 0, 0, GW - 1);
      const cy = clamp(z.y / CELL | 0, 0, GH - 1);
      this.grid[cy * GW + cx] += 1;
      if (cx > 0) this.grid[cy * GW + cx - 1] += 0.35;
      if (cx < GW - 1) this.grid[cy * GW + cx + 1] += 0.35;
      if (cy > 0) this.grid[(cy - 1) * GW + cx] += 0.35;
      if (cy < GH - 1) this.grid[(cy + 1) * GW + cx] += 0.35;
    }
  }

  // bilinear over cell centers — smooth enough that neighboring flee
  // candidates don't all snap to the same cell value
  at(x: number, y: number): number {
    const gx = clamp(x / CELL - 0.5, 0, GW - 1);
    const gy = clamp(y / CELL - 0.5, 0, GH - 1);
    const x0 = gx | 0, y0 = gy | 0;
    const x1 = Math.min(GW - 1, x0 + 1), y1 = Math.min(GH - 1, y0 + 1);
    const fx = gx - x0, fy = gy - y0;
    const g = this.grid;
    return (g[y0 * GW + x0] * (1 - fx) + g[y0 * GW + x1] * fx) * (1 - fy) +
           (g[y1 * GW + x0] * (1 - fx) + g[y1 * GW + x1] * fx) * fy;
  }
}
