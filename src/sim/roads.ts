// Road-network routing for long roam trips: agents walk the highway and the
// avenues instead of beelining through fields and woods. The network is tiny
// (one full-width horizontal road, two vertical avenues that tee into it) so
// pathing is closed-form case analysis, not a graph search. The caller only
// commits to a road route when it isn't much longer than the straight line —
// see planRoute in agentSys. Pure sim math — no Phaser, no DOM.
import { MAP_W, ROAD_H, ROAD_V, ROAD_V2, TOWN } from './town.ts';
import { clamp } from './const.ts';

export interface Pt { x: number; y: number }

interface Band { axis: 'h' | 'v'; c: number; lo: number; hi: number }

// center-lines: the highway spans the whole map (it pierces the woods);
// the avenues only exist inside town, where the art draws them
const H: Band = { axis: 'h', c: (ROAD_H.y0 + ROAD_H.y1) / 2, lo: 0, hi: MAP_W };
const V1: Band = { axis: 'v', c: (ROAD_V.x0 + ROAD_V.x1) / 2, lo: TOWN.y0, hi: TOWN.y1 };
const V2: Band = { axis: 'v', c: (ROAD_V2.x0 + ROAD_V2.x1) / 2, lo: TOWN.y0, hi: TOWN.y1 };
const BANDS = [H, V1, V2];

const proj = (b: Band, p: Pt): Pt =>
  b.axis === 'h' ? { x: clamp(p.x, b.lo, b.hi), y: b.c } : { x: b.c, y: clamp(p.y, b.lo, b.hi) };

const d = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

// both avenues tee into the highway
const tee = (v: Band): Pt => ({ x: v.c, y: H.c });

// waypoints along the network from a point ON band `from` to a point ON band
// `to` (entry/exit projections included, corners between)
function alongRoads(from: Band, a: Pt, to: Band, b: Pt): Pt[] {
  if (from === to) return [a, b];
  if (from === H) return [a, tee(to), b];
  if (to === H) return [a, tee(from), b];
  return [a, tee(from), tee(to), b];   // avenue → highway → other avenue
}

export interface RoadRoute { pts: Pt[]; len: number }

// best road route from -> to: enter at the nearest band, exit at the band
// nearest the destination. Returns waypoints (not including `to` itself)
// and the full trip length including the on/off-road legs.
export function roadRoute(from: Pt, to: Pt): RoadRoute {
  let best: RoadRoute | null = null;
  for (const eb of BANDS) {
    const entry = proj(eb, from);
    for (const xb of BANDS) {
      const exit = proj(xb, to);
      const pts = alongRoads(eb, entry, xb, exit);
      let len = d(from, pts[0]) + d(pts[pts.length - 1], to);
      for (let i = 1; i < pts.length; i++) len += d(pts[i - 1], pts[i]);
      if (!best || len < best.len) best = { pts, len };
    }
  }
  // drop degenerate corners (entry == tee when already at the junction)
  const pts = best!.pts.filter((p, i, arr) => i === 0 || d(p, arr[i - 1]) > 8);
  return { pts, len: best!.len };
}
