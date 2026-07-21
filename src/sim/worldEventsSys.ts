// Authored pacing valves, fired on a sim-time scheduler to manufacture drama
// during lulls: loot rushes, spawn bursts, and darkness. Never fires while a
// ceremony holds the screen. This is the sim half — spawns, flags, noise;
// the takeover cards, PA bulletins and flare visuals ride the events.
import { rnd, clamp } from './const.ts';
import { MAP_W, MAP_H, POIS, poiAt, type LootType } from './town.ts';
import type { Game } from './game.ts';

type Kind = 'supply' | 'breach' | 'blackout';

export class WorldEventsSys {
  private nextAt = 95000 + rnd(30000);
  private lastKind: Kind | '' = '';
  private drop: { at: number; x: number; y: number } | null = null;
  private blackoutUntil = 0;

  update(g: Game, now: number) {
    if (this.drop && now >= this.drop.at) this.landDrop(g, now);
    if (g.blackoutOn && now >= this.blackoutUntil) {
      g.blackoutOn = false;
      g.emit({ t: 'blackout-end', simMs: now });
    }
    if (g.ended || now < this.nextAt) return;
    if (g.presentation.ceremonyActive) { this.nextAt = now + 5000; return; }
    this.fire(g, now);
    this.nextAt = now + 70000 + rnd(40000);
  }

  private fire(g: Game, now: number) {
    const pool: Kind[] = ['supply', 'supply', 'breach', 'breach', 'blackout'];
    let kind: Kind;
    do { kind = pool[rnd(pool.length) | 0]; } while (kind === this.lastKind);
    this.lastKind = kind;
    if (kind === 'supply') this.supplyDrop(g, now);
    else if (kind === 'breach') this.breach(g, now);
    else this.blackout(g, now);
  }

  // ---- supply drop: flare, then a crate of good loot everyone hears land ----

  private supplyDrop(g: Game, now: number) {
    let x = MAP_W / 2, y = MAP_H / 2;
    for (let i = 0; i < 40; i++) {
      x = 260 + rnd(MAP_W - 520);
      y = 220 + rnd(MAP_H - 440);
      if (!poiAt(x, y)) break;
    }
    const near = POIS.reduce((b, p) =>
      Math.hypot(p.x - x, p.y - y) < Math.hypot(b.x - x, b.y - y) ? p : b);
    const tag = `evt-supply-${now | 0}`;
    g.flare = { x, y, until: now + 14000 };   // burns through the night overlay
    g.emit({ t: 'worldevent', simMs: now, kind: 'supply', tag, x, y, poiName: near.name });
    this.drop = { at: now + 3200, x, y };
  }

  private landDrop(g: Game, now: number) {
    const { x, y } = this.drop!;
    this.drop = null;
    const types: LootType[] =
      ['medkit', 'medkit', 'snack', Math.random() < 0.5 ? 'machete' : 'bat'];
    const items = types.map(type => g.addLoot({
      x: x + rnd(56) - 28, y: y + rnd(44) - 22,
      type, at: 'the supply drop',
    }));
    g.emitNoise(x, y, 520, now);   // the crash rings out — dinner bell for everyone
    for (const a of g.livingSurvivors()) {
      if (a.state === 'roam' && Math.hypot(a.x - x, a.y - y) < 800) {
        a.dest = null;
        a.destLoot = null;
      }
    }
    const closest = g.nearestSurvivorTo(x, y, 1e5);
    if (closest) closest.heat += 6;
    g.emit({
      t: 'lootspawn', simMs: now, x, y,
      items: items.map(L => ({ id: L.id, x: L.x, y: L.y, type: L.type, at: L.at })),
    });
  }

  // ---- horde breach: a burst of walkers pours in from one side ----

  private breach(g: Game, now: number) {
    const sides = [
      { name: 'WEST', x: 60, y: 200 + rnd(MAP_H - 400) },
      { name: 'EAST', x: MAP_W - 60, y: 200 + rnd(MAP_H - 400) },
      { name: 'NORTH', x: 200 + rnd(MAP_W - 400), y: 60 },
      { name: 'SOUTH', x: 200 + rnd(MAP_W - 400), y: MAP_H - 60 },
    ];
    const side = sides[rnd(4) | 0];
    const n = 7 + (rnd(4) | 0);
    for (let i = 0; i < n; i++) {
      const z = g.spawnZombieAt(
        clamp(side.x + rnd(240) - 120, 40, MAP_W - 40),
        clamp(side.y + rnd(240) - 120, 40, MAP_H - 40));
      if (i % 2 === 0) z.target = g.nearestSurvivorTo(z.x, z.y, 1e5);
    }
    const closest = g.nearestSurvivorTo(side.x, side.y, 1e5);
    if (closest) closest.heat += 4;
    g.emit({
      t: 'worldevent', simMs: now, kind: 'breach',
      tag: `evt-breach-${now | 0}`, side: side.name, n,
    });
  }

  // ---- blackout: the lights die and the horde sees farther than you do ----

  private blackout(g: Game, now: number) {
    g.blackoutOn = true;
    this.blackoutUntil = now + 20000;
    g.emit({
      t: 'worldevent', simMs: now, kind: 'blackout',
      tag: `evt-blackout-${now | 0}`,
    });
  }
}
