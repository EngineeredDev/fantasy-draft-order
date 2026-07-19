import type { OutbreakScene } from '../scenes/OutbreakScene';
import { Zombie } from '../agents/Zombie';
import { MAP_W, MAP_H, POIS, poiAt, type LootItem } from '../world/town';

type Kind = 'supply' | 'breach' | 'blackout';

const rnd = (n: number) => Math.random() * n;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const FLAVOR: Record<Kind, string[]> = {
  supply: [
    'Somebody up there still thinks this is a rescue mission.',
    'Med kits, steel, and a dinner bell for the dead.',
    'Fourteen managers, one crate. Do the math.',
    'Nothing brings old friends together like free stuff.',
  ],
  breach: [
    'The fence was never going to hold.',
    'They found a way in. They always find a way in.',
    'Whoever was on watch duty is fired. And probably eaten.',
    'The neighborhood just got a lot less exclusive.',
  ],
  blackout: [
    'The dark belongs to them now.',
    'Somebody forgot to pay the electric bill.',
    'You can’t see them. They can smell you.',
    'The town votes to turn the lights back on. Motion denied.',
  ],
};

// Authored pacing valves, fired on a sim-time scheduler to manufacture drama
// during lulls: loot rushes, spawn bursts, and darkness. Never fires while a
// ceremony holds the screen.
export class WorldEvents {
  private nextAt = 95000 + rnd(30000);
  private lastKind: Kind | '' = '';
  private drop: { at: number; x: number; y: number } | null = null;
  private blackoutUntil = 0;

  constructor(private scene: OutbreakScene) {}

  update(now: number) {
    const s = this.scene;
    if (this.drop && now >= this.drop.at) this.landDrop(now);
    if (s.blackoutOn && now >= this.blackoutUntil) {
      s.blackoutOn = false;
      document.getElementById('blackout')!.classList.remove('on');
      s.feed('💡 the grid sputters back to life', 'event');
      s.booth.ev('worldevent-end', 'The blackout ends — the grid sputters back to life.');
    }
    if (s.ended || now < this.nextAt) return;
    if (s.ceremony.active) { this.nextAt = now + 5000; return; }
    this.fire(now);
    this.nextAt = now + 70000 + rnd(40000);
  }

  private fire(now: number) {
    const pool: Kind[] = ['supply', 'supply', 'breach', 'breach', 'blackout'];
    let kind: Kind;
    do { kind = pool[rnd(pool.length) | 0]; } while (kind === this.lastKind);
    this.lastKind = kind;
    if (kind === 'supply') this.supplyDrop(now);
    else if (kind === 'breach') this.breach(now);
    else this.blackout(now);
  }

  // ---- supply drop: flare, then a crate of good loot everyone hears land ----

  private supplyDrop(now: number) {
    const s = this.scene;
    let x = MAP_W / 2, y = MAP_H / 2;
    for (let i = 0; i < 40; i++) {
      x = 260 + rnd(MAP_W - 520);
      y = 220 + rnd(MAP_H - 440);
      if (!poiAt(x, y)) break;
    }
    const near = POIS.reduce((b, p) =>
      Math.hypot(p.x - x, p.y - y) < Math.hypot(b.x - x, b.y - y) ? p : b);
    s.feed(`📦 SUPPLY DROP INBOUND — flare spotted near the ${near.name}`, 'event');
    const tag = `evt-supply-${now | 0}`;
    s.booth.ev('worldevent',
      `SUPPLY DROP: a crate of med kits and weapons is dropping near the ${near.name} — its crash will ring the dinner bell for survivors AND the horde.`, tag);
    s.ceremony.enqueueEvent({
      icon: '📦', title: 'SUPPLY DROP',
      subtitle: `FLARE SPOTTED NEAR THE ${near.name}`,
      flavor: FLAVOR.supply, tag,
    });
    const flare = s.add.circle(x, y, 7, 0xe8b23c).setDepth(2600);
    s.tweens.add({ targets: flare, alpha: 0.25, scale: 2.2, duration: 320, yoyo: true, repeat: 12 });
    s.time.delayedCall(9000, () => flare.destroy());
    s.flare = { x, y, until: now + 14000 };   // burns through the night overlay
    s.sfx.whistle();
    this.drop = { at: now + 3200, x, y };
  }

  private landDrop(now: number) {
    const s = this.scene;
    const { x, y } = this.drop!;
    this.drop = null;
    s.add.rectangle(x, y, 20, 16, 0x6b563a).setStrokeStyle(1, 0x8a755a).setDepth(-5);
    const types: LootItem['type'][] =
      ['medkit', 'medkit', 'snack', Math.random() < 0.5 ? 'machete' : 'bat'];
    for (const type of types) {
      const L: LootItem = {
        x: x + rnd(56) - 28, y: y + rnd(44) - 22,
        type, at: 'the supply drop', taken: false,
      };
      L.sprite = s.add.image(L.x, L.y, `loot-${type}`).setScale(2).setDepth(-4);
      s.lootItems.push(L);
    }
    s.sfx.thud(1);
    s.emitNoise(x, y, 520, now);   // the crash rings out — dinner bell for everyone
    for (const a of s.livingSurvivors()) {
      if (a.state === 'roam' && Math.hypot(a.x - x, a.y - y) < 800) {
        a.dest = null;
        a.destLoot = null;
      }
    }
    const closest = s.nearestSurvivorTo(x, y, 1e5);
    if (closest) closest.heat += 6;
    s.feed('📦 SUPPLY DROP DOWN — med kits and steel up for grabs', 'event');
  }

  // ---- horde breach: a burst of walkers pours in from one side ----

  private breach(_now: number) {
    const s = this.scene;
    const sides = [
      { name: 'WEST', x: 60, y: 200 + rnd(MAP_H - 400) },
      { name: 'EAST', x: MAP_W - 60, y: 200 + rnd(MAP_H - 400) },
      { name: 'NORTH', x: 200 + rnd(MAP_W - 400), y: 60 },
      { name: 'SOUTH', x: 200 + rnd(MAP_W - 400), y: MAP_H - 60 },
    ];
    const side = sides[rnd(4) | 0];
    const n = 7 + (rnd(4) | 0);
    for (let i = 0; i < n; i++) {
      const z = new Zombie(s,
        clamp(side.x + rnd(240) - 120, 40, MAP_W - 40),
        clamp(side.y + rnd(240) - 120, 40, MAP_H - 40));
      if (i % 2 === 0) z.target = s.nearestSurvivorTo(z.x, z.y, 1e5);
      s.zombies.push(z);
    }
    s.updateAliveCounter();
    s.feed(`🧟 HORDE BREACH — they're pouring in from the ${side.name}`, 'event');
    const tag = `evt-breach-${_now | 0}`;
    s.booth.ev('worldevent',
      `HORDE BREACH: the ${side.name} fence gave way — ${n} fresh walkers pouring in, half already locked onto the nearest survivors.`, tag);
    s.ceremony.enqueueEvent({
      icon: '🧟', title: 'HORDE BREACH',
      subtitle: `THE ${side.name} FENCE GAVE WAY — ${n} MORE INSIDE`,
      flavor: FLAVOR.breach, tag,
    });
    const closest = s.nearestSurvivorTo(side.x, side.y, 1e5);
    if (closest) closest.heat += 4;
  }

  // ---- blackout: the lights die and the horde sees farther than you do ----

  private blackout(now: number) {
    const s = this.scene;
    s.blackoutOn = true;
    this.blackoutUntil = now + 20000;
    s.sfx.powerDown();
    document.getElementById('blackout')!.classList.add('on');
    s.feed('🌑 BLACKOUT — the grid is down, and they hunt in the dark', 'event');
    const tag = `evt-blackout-${now | 0}`;
    s.booth.ev('worldevent',
      'BLACKOUT: the grid is down for 20 seconds — the town goes dark and the walkers see farther than the living.', tag);
    s.ceremony.enqueueEvent({
      icon: '🌑', title: 'BLACKOUT',
      subtitle: 'THE GRID IS DOWN — THEY SEE FARTHER THAN YOU',
      flavor: FLAVOR.blackout, tag,
    });
  }
}
