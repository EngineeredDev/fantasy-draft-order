// The authoritative game. Owns the Box2D world, every entity struct, pacing,
// world events and the win condition; steps at a fixed 60Hz; announces
// everything discrete on a typed event bus. No Phaser, no DOM — the same
// class runs under Vite in the browser (Stage A / fallback show) and under
// Node in the sidecar (the broadcast server).
import {
  CreateWorld, CreateBoxPolygon, CreateCircle, b2DefaultWorldDef, b2DefaultBodyDef,
  b2World_Step, b2DestroyWorld, b2DestroyBody, b2Vec2, b2BodyType,
  type b2WorldId, type b2BodyId,
} from 'phaser-box2d/dist/PhaserBox2D.js';
import { MANAGERS, type Manager } from '../data/managers.ts';
import { SCALE, RADIUS_PX, FIXED_DT, WALL, STALL_MS, ZOMBIE_CAP, rnd, clamp } from './const.ts';
import {
  MAP_W, MAP_H, POIS, OUTDOOR_LOOT, VEHICLES, PROPS, DRESSING, buildingWalls, poiAt,
  type LootItem, type Poi,
} from './town.ts';
import type { SimAgent, SimZombie, SimFoe, NamedZombie, Noise, DeathCause } from './types.ts';
import { EventBus, type SimEvent } from './events.ts';
import { updateAgent } from './agentSys.ts';
import { updateZombie } from './zombieSys.ts';
import { WorldEventsSys } from './worldEventsSys.ts';

// what the presentation layer is doing to time: killcam slow-mo, frozen cards,
// pregame hold. The sim multiplies it in; world events also check the flag so
// a pacing valve never fires under a takeover card.
export interface Presentation { scale: number; ceremonyActive: boolean }

export class Game {
  worldId: b2WorldId;
  agents: SimAgent[] = [];
  zombies: SimZombie[] = [];
  lootItems: LootItem[] = [];
  noises: Noise[] = [];
  risePending: { agent: SimAgent; at: number }[] = [];

  simNow = 0;
  speedMult = 1;
  presentation: Presentation = { scale: 1, ceremonyActive: false };
  lastDamage = 0;
  sirenOn = false;
  blackoutOn = false;
  ended = false;
  elimOrder: SimAgent[] = [];
  finale: { winner: SimAgent; allDead: boolean } | null = null;
  flare: { x: number; y: number; until: number } | null = null;

  readonly bus = new EventBus();

  private deadBodies: b2BodyId[] = [];
  private worldEvents = new WorldEventsSys();
  private lastScentMsg = 0;
  private nextZombieAt = 8000;
  private nextZid = 0;
  private nextLootId = 0;
  private phAcc = 0;

  constructor() {
    const worldDef = b2DefaultWorldDef();
    worldDef.gravity = new b2Vec2(0, 0);
    this.worldId = CreateWorld({ worldDef }).worldId;
    this.buildStatics();
    this.placeLoot();

    // survivors scattered across town, walkers already shambling the outskirts
    const spawns = this.scatterPoints(MANAGERS.length, 230, []);
    this.agents = MANAGERS.map((def, i) => this.makeAgent(def, i, spawns[i].x, spawns[i].y));
    for (let i = 0; i < 16; i++) {
      const p = this.scatterPoints(1, 0, this.agents.map(a => ({ x: a.x, y: a.y })), 450)[0];
      this.spawnZombieAt(p.x, p.y);
    }
  }

  emit(e: SimEvent) { this.bus.emit(e); }

  // ---------- world construction ----------

  private scatterPoints(n: number, minGap: number, avoid: { x: number; y: number }[], avoidR = 0) {
    const pts: { x: number; y: number }[] = [];
    let attempts = 0;
    while (pts.length < n && attempts < 3000) {
      attempts++;
      const gap = attempts > 800 ? minGap * 0.6 : minGap;
      const p = { x: 150 + Math.random() * (MAP_W - 300), y: 130 + Math.random() * (MAP_H - 260) };
      if (poiAt(p.x, p.y)) continue;
      if (pts.some(q => Math.hypot(q.x - p.x, q.y - p.y) < gap)) continue;
      if (avoid.some(q => Math.hypot(q.x - p.x, q.y - p.y) < avoidR)) continue;
      pts.push(p);
    }
    while (pts.length < n) pts.push({ x: 150 + Math.random() * (MAP_W - 300), y: 130 + Math.random() * (MAP_H - 260) });
    return pts;
  }

  private buildStatics() {
    const solids: { x: number; y: number; hx: number; hy: number }[] = [
      { x: MAP_W / 2, y: WALL / 2, hx: MAP_W / 2, hy: WALL / 2 },
      { x: MAP_W / 2, y: MAP_H - WALL / 2, hx: MAP_W / 2, hy: WALL / 2 },
      { x: WALL / 2, y: MAP_H / 2, hx: WALL / 2, hy: MAP_H / 2 },
      { x: MAP_W - WALL / 2, y: MAP_H / 2, hx: WALL / 2, hy: MAP_H / 2 },
      ...VEHICLES.map(v => ({ x: v.x, y: v.y, hx: v.hx, hy: v.hy })),
      ...[...PROPS, ...DRESSING].filter(p => p.coll)
        .map(p => ({ x: p.x, y: p.y + (p.coll!.dy ?? 0), hx: p.coll!.hx, hy: p.coll!.hy })),
    ];
    for (const p of POIS) solids.push(...buildingWalls(p));
    for (const s of solids) {
      CreateBoxPolygon({
        worldId: this.worldId, type: b2BodyType.b2_staticBody,
        position: new b2Vec2(s.x / SCALE, s.y / SCALE),
        size: new b2Vec2(s.hx / SCALE, s.hy / SCALE), friction: 0.1,
      });
    }
  }

  private placeLoot() {
    for (const p of POIS) {
      for (const type of p.loot) {
        const x = p.x - p.w / 2 + 42 + Math.random() * (p.w - 84);
        const y = p.y - p.h / 2 + 36 + Math.random() * (p.h - 72);
        this.addLoot({ x, y, type, at: 'the ' + p.name });
      }
    }
    for (const o of OUTDOOR_LOOT) {
      this.addLoot({ x: o.x, y: o.y, type: o.type, at: 'the street' });
    }
  }

  addLoot(L: Omit<LootItem, 'id' | 'taken'>): LootItem {
    const item: LootItem = { ...L, id: this.nextLootId++, taken: false };
    this.lootItems.push(item);
    return item;
  }

  private makeBody(x: number, y: number): b2BodyId {
    const bodyDef = b2DefaultBodyDef();
    bodyDef.type = b2BodyType.b2_dynamicBody;
    bodyDef.position = new b2Vec2(x / SCALE, y / SCALE);
    bodyDef.fixedRotation = true;
    bodyDef.linearDamping = 6;
    return CreateCircle({
      worldId: this.worldId, bodyDef,
      radius: RADIUS_PX / SCALE, density: 1, friction: 0.1,
    }).bodyId;
  }

  private makeAgent(def: Manager, id: number, x: number, y: number): SimAgent {
    return {
      kind: 'survivor', id, def, name: def.name,
      x, y, hp: 100, stamina: 100, state: 'roam',
      target: null, lastAttacker: null,
      kills: 0, zKills: 0, knockdowns: 0, deathCause: null, risen: false, heat: 0,
      medkits: 0, weapon: 'fists',
      dest: null, destLoot: null, lootUntil: 0,
      nextDecision: rnd(400), nextAttack: 0, stunUntil: 0, fleeUntil: 0, downUntil: 0,
      finishHits: 0, wanderAngle: rnd(Math.PI * 2), facing: 0,
      navX: 0, navY: 0, navAt: 0, detourUntil: 0, detourAngle: 0,
      bodyId: this.makeBody(x, y),
    };
  }

  spawnZombieAt(x: number, y: number, named: NamedZombie | null = null): SimZombie {
    const z: SimZombie = {
      kind: 'zombie', id: this.nextZid++, named,
      skinSeed: Math.random() * 0xffffff | 0,
      x, y, state: 'wander',
      hp: named ? 70 : 40,
      chaseSpeed: named ? 76 : 64,
      sight: named ? 240 : 180,
      revengeKills: 0,
      target: null, noiseX: null, noiseY: null,
      nextThink: this.simNow + rnd(400), nextAttack: 0, stunUntil: 0,
      wanderAngle: rnd(Math.PI * 2), facing: 0, nextWander: 0,
      navX: 0, navY: 0, navAt: 0, detourUntil: 0, detourAngle: 0,
      bodyId: this.makeBody(x, y),
    };
    this.zombies.push(z);
    this.emit({
      t: 'zspawn', simMs: this.simNow, zid: z.id, x, y, named, skinSeed: z.skinSeed,
    });
    return z;
  }

  // ---------- main loop ----------

  // realDtSec = wall-clock seconds since last call; speed and presentation
  // scaling happen here so every caller (browser rAF, Node interval) is dumb
  step(realDtSec: number) {
    const dt = realDtSec * this.speedMult * this.presentation.scale;
    if (dt <= 0) return;
    this.simNow += dt * 1000;
    const now = this.simNow;

    if (!this.ended && now - this.lastDamage > STALL_MS) {
      // anti-stall: the horde catches a scent and converges
      this.lastDamage = now;
      for (const z of this.zombies) {
        if (z.state !== 'dead' && !z.target) {
          z.target = this.nearestSurvivorTo(z.x, z.y, 1e5);
        }
      }
      const announce = now - this.lastScentMsg > 30000;
      if (announce) this.lastScentMsg = now;
      this.emit({ t: 'scent', simMs: now, announce });
    }

    for (const a of this.agents) updateAgent(this, a, dt, now);
    for (const z of this.zombies) updateZombie(this, z, dt, now);

    // the dead rise
    for (let i = this.risePending.length - 1; i >= 0; i--) {
      const r = this.risePending[i];
      if (now >= r.at) {
        this.risePending.splice(i, 1);
        if (this.ended) continue;
        this.rise(r.agent, now);
      }
    }

    this.spawnZombies(now);
    this.worldEvents.update(this, now);
    this.noises = this.noises.filter(n => n.until > now);
    if (this.flare && now >= this.flare.until) this.flare = null;

    for (const id of this.deadBodies) b2DestroyBody(id);
    this.deadBodies.length = 0;

    this.phAcc = Math.min(this.phAcc + dt, FIXED_DT * 8);
    while (this.phAcc >= FIXED_DT) {
      b2World_Step(this.worldId, FIXED_DT, 4);
      this.phAcc -= FIXED_DT;
    }
  }

  private spawnZombies(now: number) {
    if (this.ended || now < this.nextZombieAt) return;
    const living = this.zombies.filter(z => z.state !== 'dead').length;
    // cadence scaled ~1/1.56 with the map expansion to hold encounter density
    const rampT = Math.min(1, now / 480000);
    let interval = (6400 - rampT * 5100) / (1 + this.turned() * 0.04);
    if (this.sirenOn) interval = Math.min(interval, 1800);
    this.nextZombieAt = now + interval;
    if (living >= ZOMBIE_CAP) return;

    const alive = this.livingSurvivors();
    let x = 40, y = 40;
    if (alive.length > 0 && alive.length <= 4) {
      // endgame: spawn on a ring around the survivors and squeeze
      const cx = alive.reduce((s, a) => s + a.x, 0) / alive.length;
      const cy = alive.reduce((s, a) => s + a.y, 0) / alive.length;
      const ang = Math.random() * Math.PI * 2;
      const r = 600 + Math.random() * 300;
      x = clamp(cx + Math.cos(ang) * r, 40, MAP_W - 40);
      y = clamp(cy + Math.sin(ang) * r, 40, MAP_H - 40);
    } else {
      // creep in from the map edges
      for (let i = 0; ; i++) {
        const side = Math.random() * 4 | 0;
        x = side < 2 ? 40 + Math.random() * (MAP_W - 80) : side === 2 ? 40 : MAP_W - 40;
        y = side >= 2 ? 40 + Math.random() * (MAP_H - 80) : side === 0 ? 40 : MAP_H - 40;
        if (i >= 8 || !alive.some(a => Math.hypot(a.x - x, a.y - y) < 320)) break;
      }
    }
    this.spawnZombieAt(x, y);
  }

  private rise(a: SimAgent, now: number) {
    a.risen = true;   // the body got up — the renderer hides the corpse
    const z = this.spawnZombieAt(a.x, a.y, { index: a.id, name: a.name });
    const near = this.nearestSurvivorTo(a.x, a.y, 400);
    if (near) near.heat += 5;
    this.emit({ t: 'rise', simMs: now, id: a.id, zid: z.id, x: a.x, y: a.y });
  }

  // called from agentSys.killAgent — the game-level bookkeeping of a death
  onAgentDeath(a: SimAgent, by: SimFoe | null, cause: DeathCause, now: number) {
    if (this.elimOrder.includes(a)) return;
    this.elimOrder.push(a);
    const elimNo = this.elimOrder.length;
    const byLabel = cause === 'revenge' && by?.kind === 'zombie' && by.named ? '☠ ' + by.named.name
      : cause === 'finished' && by?.kind === 'survivor' ? by.name : null;

    const alive = this.agents.filter(x => x.state !== 'dead');
    this.emit({
      t: 'death', simMs: now, id: a.id, x: a.x, y: a.y, cause,
      byKind: by?.kind ?? null, byId: by?.id ?? null, byLabel,
      elimNo, pickNo: 15 - elimNo, simSec: now / 1000 | 0,
      zKills: a.zKills, kills: a.kills, weapon: a.weapon,
      aliveLeft: alive.length,
    });

    // the dead don't rise right away — the fever needs time to finish its work,
    // and the killer needs time to clear the scene
    if (!this.ended) this.risePending.push({ agent: a, at: now + 9000 + Math.random() * 5000 });

    if (!this.sirenOn && alive.length <= 3 && alive.length > 1) {
      this.sirenOn = true;
      this.emit({ t: 'siren', simMs: now, alive: alive.map(x => x.name) });
    }
    if (alive.length <= 1 && !this.ended) {
      // freeze the hunt now; the winner banner waits for the last ceremony
      this.ended = true;
      this.finale = { winner: alive[0] ?? a, allDead: alive.length === 0 };
    }
  }

  // the last obit card closed — time for the winner moment. Returns null if
  // there is no finale waiting (regular mid-game card close).
  consumeFinale(): { winner: SimAgent; allDead: boolean } | null {
    const f = this.finale;
    if (!f) return null;
    this.finale = null;
    if (f.winner.state !== 'dead') f.winner.state = 'roam';
    this.emit({
      t: 'gameover', simMs: this.simNow, winnerId: f.winner.id, allDead: f.allDead,
      order: this.elimOrder.map(a => ({ id: a.id, zKills: a.zKills, kills: a.kills })),
    });
    return f;
  }

  // ---------- queries used by agents, zombies & the broadcast layer ----------

  livingSurvivors() {
    return this.agents.filter(a => a.state !== 'dead');
  }

  // one line per survivor about RIGHT NOW, most interesting first — the
  // director writes present-tense banter against this snapshot, not against
  // the event backlog
  tableau(): string {
    const rows = this.livingSurvivors().map(a => {
      const where = poiAt(a.x, a.y)?.name ?? 'the open';
      const zn = this.zombiesNear(a.x, a.y, 200).length;
      let doing: string, rank = 0;
      if (a.state === 'down') { doing = 'DOWN and crawling'; rank = 3; }
      else if (a.state === 'fight' && a.target?.kind === 'survivor') { doing = `FIGHTING ${a.target.name}`; rank = 3; }
      else if (a.state === 'fight') { doing = `fighting ${Math.max(zn, 1)} walker${zn === 1 ? '' : 's'}`; rank = 2; }
      else if (a.state === 'flee') { doing = zn ? `running from ${zn} walker${zn === 1 ? '' : 's'}` : 'running'; rank = 2; }
      else if (a.state === 'hide') doing = 'holed up';
      else if (a.state === 'loot') doing = 'scavenging';
      else doing = 'on the move';
      if (a.hp <= 40) rank++;
      return { rank, s: `${a.name}: ${doing} at ${where}${a.hp <= 50 ? ` (hp ${a.hp | 0})` : ''}` };
    }).sort((x, y) => y.rank - x.rank);
    const top = rows.slice(0, 6).map(r => r.s);
    if (rows.length > 6) top.push(`(+${rows.length - 6} others keeping quiet)`);
    return top.join('\n');
  }

  nearestSurvivorTo(x: number, y: number, range: number): SimAgent | null {
    let best: SimAgent | null = null, bd = range;
    for (const a of this.agents) {
      if (a.state === 'dead') continue;
      const d = Math.hypot(a.x - x, a.y - y);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  nearestSurvivor(me: SimAgent, range: number): SimAgent | null {
    let best: SimAgent | null = null, bd = range;
    for (const a of this.agents) {
      if (a === me || a.state === 'dead' || a.state === 'down') continue;
      const d = Math.hypot(a.x - me.x, a.y - me.y);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  zombiesNear(x: number, y: number, r: number): SimZombie[] {
    const out: { z: SimZombie; d: number }[] = [];
    for (const z of this.zombies) {
      if (z.state === 'dead') continue;
      const d = Math.hypot(z.x - x, z.y - y);
      if (d < r) out.push({ z, d });
    }
    return out.sort((a, b) => a.d - b.d).map(o => o.z);
  }

  nearestThreatTo(me: SimAgent): { x: number; y: number } | null {
    const z = this.zombiesNear(me.x, me.y, 300)[0];
    if (z) return z;
    if (me.lastAttacker && me.lastAttacker.state !== 'dead') return me.lastAttacker;
    return null;
  }

  availableLoot() {
    return this.lootItems.filter(L => !L.taken);
  }

  randomPoi(): Poi {
    return POIS[Math.random() * POIS.length | 0];
  }

  emitNoise(x: number, y: number, r: number, now: number) {
    this.noises.push({ x, y, r, until: now + 2500 });
  }

  noiseFor(x: number, y: number, now: number): Noise | null {
    let best: Noise | null = null;
    for (const n of this.noises) {
      if (n.until < now) continue;
      if (Math.hypot(n.x - x, n.y - y) > n.r) continue;
      if (!best || n.until > best.until) best = n;
    }
    return best;
  }

  // bites start weak and sharpen as the night goes on — buys the quiet first act
  biteRamp() {
    return 0.55 + 0.45 * Math.min(1, this.simNow / 300000);
  }

  escalation() {
    const ramp = Math.min(1, Math.max(0.25, this.simNow / 180000));
    return ramp * (1 + this.turned() * 0.05);
  }

  encroach() {
    return Math.min(0.55, this.simNow / 600000 * 0.4 + this.turned() * 0.03);
  }

  turned() { return this.elimOrder.length; }
  noteDamage(now: number) { this.lastDamage = now; }
  releaseBody(id: b2BodyId) { this.deadBodies.push(id); }
  livingHorde() { return this.zombies.filter(z => z.state !== 'dead').length; }

  destroy() {
    b2DestroyWorld(this.worldId);
  }
}
