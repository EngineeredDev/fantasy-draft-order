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
import { SCALE, RADIUS_PX, FIXED_DT, WALL, STALL_MS, SCENT_GRACE_MS, ZOMBIE_CAP, rnd, clamp } from './const.ts';
import {
  MAP_W, MAP_H, TOWN, POIS, OUTDOOR_LOOT, VEHICLES, PROPS, DRESSING, FOREST, ZONES,
  POI_WALLS, poiAt, zoneAt, inWoods, hasLOS,
  type LootItem, type Poi,
} from './town.ts';
import type { SimAgent, SimZombie, SimFoe, NamedZombie, Noise, DeathCause } from './types.ts';
import { EventBus, type SimEvent } from './events.ts';
import { updateAgent } from './agentSys.ts';
import { updateZombie } from './zombieSys.ts';
import { WorldEventsSys } from './worldEventsSys.ts';
import { DangerField } from './danger.ts';
import { say } from './speech.ts';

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
  // seeded so the first scent-convergence can't fire before SCENT_GRACE_MS —
  // the opening walk-in from the treeline stays quiet
  lastDamage = SCENT_GRACE_MS - STALL_MS;
  sirenOn = false;
  blackoutOn = false;
  ended = false;
  elimOrder: SimAgent[] = [];
  finale: { winner: SimAgent; allDead: boolean } | null = null;
  flare: { x: number; y: number; until: number } | null = null;
  pactsDissolved = false;   // endgame: alliances are over, for good
  lastQuipAt = 0;           // global speech-bubble spacing (see speech.ts)

  readonly bus = new EventBus();
  readonly danger = new DangerField();

  private deadBodies: b2BodyId[] = [];
  private worldEvents = new WorldEventsSys();
  private lastScentMsg = 0;
  private nextDangerAt = 0;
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

    // THE WILDS opening: survivors spread around the treeline ring and walk
    // in; the outbreak is IN town, so that's where the horde starts
    const spawns = this.perimeterSpawns(MANAGERS.length);
    this.agents = MANAGERS.map((def, i) => this.makeAgent(def, i, spawns[i].x, spawns[i].y));
    const townRect = { x0: TOWN.x0 + 120, y0: TOWN.y0 + 110, x1: TOWN.x1 - 120, y1: TOWN.y1 - 110 };
    for (let i = 0; i < 16; i++) {
      const p = this.scatterPoints(1, 0, [], 0, townRect)[0];
      this.spawnZombieAt(p.x, p.y);
    }
    // the woods sites weren't abandoned in an orderly fashion — loot has guards
    for (const z of ZONES) {
      const n = z.name.includes('CAMPGROUND') ? 2 : 1;
      for (let i = 0; i < n; i++) {
        this.spawnZombieAt(z.x + rnd(140) - 70, z.y + rnd(140) - 70);
      }
    }
  }

  emit(e: SimEvent) { this.bus.emit(e); }

  // ---------- world construction ----------

  private scatterPoints(
    n: number, minGap: number, avoid: { x: number; y: number }[], avoidR = 0,
    rect = { x0: 150, y0: 130, x1: MAP_W - 150, y1: MAP_H - 130 },
  ) {
    const pts: { x: number; y: number }[] = [];
    const rand = () => ({
      x: rect.x0 + Math.random() * (rect.x1 - rect.x0),
      y: rect.y0 + Math.random() * (rect.y1 - rect.y0),
    });
    let attempts = 0;
    while (pts.length < n && attempts < 3000) {
      attempts++;
      const gap = attempts > 800 ? minGap * 0.6 : minGap;
      const p = rand();
      if (poiAt(p.x, p.y)) continue;
      if (pts.some(q => Math.hypot(q.x - p.x, q.y - p.y) < gap)) continue;
      if (avoid.some(q => Math.hypot(q.x - p.x, q.y - p.y) < avoidR)) continue;
      pts.push(p);
    }
    while (pts.length < n) pts.push(rand());
    return pts;
  }

  // 14 spawn points around a rectangular ring in the woods — everyone walks in
  // from the treeline (the DayZ opening). Equal arc spacing (~1060px apart) +
  // jitter, random rotation each match, nudged along the ring off tree trunks.
  private perimeterSpawns(n: number) {
    const inset = 300;
    const x0 = inset, y0 = inset, x1 = MAP_W - inset, y1 = MAP_H - inset;
    const w = x1 - x0, h = y1 - y0, P = 2 * (w + h);
    const at = (s: number) => {
      s = ((s % P) + P) % P;
      if (s < w) return { x: x0 + s, y: y0 };
      if (s < w + h) return { x: x1, y: y0 + s - w };
      if (s < 2 * w + h) return { x: x1 - (s - w - h), y: y1 };
      return { x: x0, y: y1 - (s - 2 * w - h) };
    };
    const off = Math.random() * P;
    // never start anyone inside a building, a named woods site (loot guards
    // live there), or on a tree trunk — slide along the ring until clear
    const blockedSpawn = (p: { x: number; y: number }) =>
      !!poiAt(p.x, p.y) ||
      ZONES.some(z => Math.hypot(z.x - p.x, z.y - p.y) < z.r + 90) ||
      FOREST.some(f => Math.hypot(f.x - p.x, f.y + (f.coll?.dy ?? 0) - p.y) < 46);
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < n; i++) {
      let s = off + (i + 0.5 + (Math.random() * 0.5 - 0.25)) * (P / n);
      let p = at(s);
      for (let k = 0; k < 24 && blockedSpawn(p); k++) {
        s += 52; p = at(s);
      }
      pts.push(p);
    }
    return pts;
  }

  private buildStatics() {
    const solids: { x: number; y: number; hx: number; hy: number }[] = [
      { x: MAP_W / 2, y: WALL / 2, hx: MAP_W / 2, hy: WALL / 2 },
      { x: MAP_W / 2, y: MAP_H - WALL / 2, hx: MAP_W / 2, hy: WALL / 2 },
      { x: WALL / 2, y: MAP_H / 2, hx: WALL / 2, hy: MAP_H / 2 },
      { x: MAP_W - WALL / 2, y: MAP_H / 2, hx: WALL / 2, hy: MAP_H / 2 },
      ...VEHICLES.map(v => ({ x: v.x, y: v.y, hx: v.hx, hy: v.hy })),
      ...[...PROPS, ...DRESSING, ...FOREST].filter(p => p.coll)
        .map(p => ({ x: p.x, y: p.y + (p.coll!.dy ?? 0), hx: p.coll!.hx, hy: p.coll!.hy })),
    ];
    for (const pw of POI_WALLS) solids.push(...pw.walls);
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
      this.addLoot({ x: o.x, y: o.y, type: o.type, at: o.at ?? 'the street' });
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
      allyId: null, exAllyId: null, noPactUntil: 0,
      dest: null, destLoot: null, route: null, lootUntil: 0,
      nextDecision: rnd(400), nextAttack: 0, stunUntil: 0, fleeUntil: 0, downUntil: 0,
      fleeAngUntil: 0, nextQuip: 15000 + rnd(20000),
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

    // anti-stall: the horde catches a scent and converges. Danger-aware
    // survivors can keep out of sight range indefinitely, so the scent must
    // be a real cross-map pursuit: the target itself drops past 420px on the
    // next zombie think, but the noise beacon at the survivor's position
    // keeps the walker traveling there. Endgame lulls get a shorter fuse.
    const stallMs = this.agents.length - this.elimOrder.length <= 4 ? 12000 : STALL_MS;
    if (!this.ended && now - this.lastDamage > stallMs) {
      this.lastDamage = now;
      for (const z of this.zombies) {
        if (z.state !== 'dead' && !z.target) {
          const s = this.nearestSurvivorTo(z.x, z.y, 1e5);
          if (s) { z.target = s; z.noiseX = s.x; z.noiseY = s.y; }
        }
      }
      const announce = now - this.lastScentMsg > 30000;
      if (announce) this.lastScentMsg = now;
      this.emit({ t: 'scent', simMs: now, announce });
    }

    if (now >= this.nextDangerAt) {
      this.nextDangerAt = now + 400;
      this.danger.update(this.zombies);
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
      // endgame: ring a random survivor and squeeze. The centroid of four
      // spread survivors is empty ground — pressure has to land on SOMEONE,
      // including the ones camping the quiet woods.
      const anchor = alive[rnd(alive.length) | 0];
      const ang = Math.random() * Math.PI * 2;
      const r = 600 + Math.random() * 300;
      x = clamp(anchor.x + Math.cos(ang) * r, 40, MAP_W - 40);
      y = clamp(anchor.y + Math.sin(ang) * r, 40, MAP_H - 40);
    } else {
      // creep in from the treeline ringing town (not the far map edges — the
      // deep woods stay sparse; reinforcements reach the action at the old rate)
      for (let i = 0; ; i++) {
        const side = Math.random() * 4 | 0;
        const d = 30 + Math.random() * 130;
        if (side < 2) {
          x = TOWN.x0 + Math.random() * (TOWN.x1 - TOWN.x0);
          y = side === 0 ? TOWN.y0 - d : TOWN.y1 + d;
        } else {
          x = side === 2 ? TOWN.x0 - d : TOWN.x1 + d;
          y = TOWN.y0 + Math.random() * (TOWN.y1 - TOWN.y0);
        }
        if (i >= 8 || !alive.some(a => Math.hypot(a.x - x, a.y - y) < 320)) break;
      }
    }
    this.spawnZombieAt(x, y);
  }

  private rise(a: SimAgent, now: number) {
    a.risen = true;   // the body got up — the renderer hides the corpse
    const z = this.spawnZombieAt(a.x, a.y, { index: a.id, name: a.name });
    const near = this.nearestSurvivorTo(a.x, a.y, 400);
    if (near) {
      near.heat += 5;
      say(this, near, 'riseSeen', now, { priority: true, name: a.name });
    }
    this.emit({ t: 'rise', simMs: now, id: a.id, zid: z.id, x: a.x, y: a.y });
  }

  // called from agentSys.killAgent — the game-level bookkeeping of a death
  onAgentDeath(a: SimAgent, by: SimFoe | null, cause: DeathCause, now: number) {
    if (this.elimOrder.includes(a)) return;
    this.elimOrder.push(a);
    const elimNo = this.elimOrder.length;
    const byLabel = cause === 'revenge' && by?.kind === 'zombie' && by.named ? '☠ ' + by.named.name
      : cause === 'finished' && by?.kind === 'survivor' ? by.name : null;

    // the pact dies with them; the survivor remembers who did this
    if (a.allyId !== null) {
      const partner = this.agents[a.allyId];
      a.allyId = null;
      if (partner && partner.allyId === a.id) {
        partner.allyId = null;
        partner.heat += 4;
        if (by && by.kind === 'survivor' && by !== partner) partner.lastAttacker = by;
        if (partner.state !== 'dead' && partner.state !== 'down') {
          say(this, partner, 'allyDown', now, { priority: true });
        }
      }
    }

    const alive = this.agents.filter(x => x.state !== 'dead');
    this.emit({
      t: 'death', simMs: now, id: a.id, x: a.x, y: a.y, cause,
      byKind: by?.kind ?? null, byId: by?.id ?? null, byLabel,
      betrayal: cause === 'finished' && by?.kind === 'survivor' && a.exAllyId === by.id,
      elimNo, pickNo: 15 - elimNo, simSec: now / 1000 | 0,
      zKills: a.zKills, kills: a.kills, weapon: a.weapon,
      aliveLeft: alive.length,
    });

    // endgame: pacts don't survive the stretch run — they dissolve, or turn
    if (!this.pactsDissolved && alive.length <= 5 && alive.length > 1) {
      this.pactsDissolved = true;
      for (const s of alive) {
        if (s.allyId === null) continue;
        const partner = this.agents[s.allyId];
        if (!partner || partner.allyId !== s.id) { s.allyId = null; continue; }
        s.allyId = partner.allyId = null;
        s.noPactUntil = partner.noPactUntil = Number.MAX_SAFE_INTEGER;
        const [lo, hi] = s.def.loy <= partner.def.loy ? [s, partner] : [partner, s];
        const close = Math.hypot(lo.x - hi.x, lo.y - hi.y) < 520;
        if (close && rnd(100) < (100 - lo.def.loy) * 0.5) {
          lo.exAllyId = hi.id; hi.exAllyId = lo.id;
          lo.state = 'fight'; lo.target = hi; lo.heat += 9;
          hi.lastAttacker = lo;
          this.emit({
            t: 'pact-end', simMs: now, aId: s.id, bId: partner.id,
            betrayal: true, byId: lo.id, aliveLeft: alive.length,
          });
          say(this, lo, 'betrayer', now, { priority: true });
          say(this, hi, 'betrayed', now, { priority: true });
        } else {
          this.emit({
            t: 'pact-end', simMs: now, aId: s.id, bId: partner.id,
            betrayal: false, byId: null, aliveLeft: alive.length,
          });
        }
      }
    }

    // the dead don't rise right away — the fever needs time to finish its work,
    // and the killer needs time to clear the scene
    if (!this.ended) this.risePending.push({ agent: a, at: now + 9000 + Math.random() * 5000 });

    if (!this.sirenOn && alive.length <= 3 && alive.length > 1) {
      this.sirenOn = true;
      this.emit({ t: 'siren', simMs: now, alive: alive.map(x => x.name) });
      for (const s of alive) say(this, s, 'siren', now, { p: 45 });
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
      const where = poiAt(a.x, a.y)?.name ?? zoneAt(a.x, a.y)?.name ??
        (inWoods(a.x, a.y) ? 'the WOODS' : 'the open');
      const zn = this.zombiesNear(a.x, a.y, 200).length;
      let doing: string, rank = 0;
      if (a.state === 'down') { doing = 'DOWN and crawling'; rank = 3; }
      else if (a.state === 'fight' && a.target?.kind === 'survivor') { doing = `FIGHTING ${a.target.name}`; rank = 3; }
      else if (a.state === 'fight') { doing = `fighting ${Math.max(zn, 1)} walker${zn === 1 ? '' : 's'}`; rank = 2; }
      else if (a.state === 'flee') { doing = zn ? `running from ${zn} walker${zn === 1 ? '' : 's'}` : 'running'; rank = 2; }
      else if (a.state === 'hide') doing = 'holed up';
      else if (a.state === 'loot') doing = 'scavenging';
      else doing = 'on the move';
      const mate = a.allyId !== null ? this.agents[a.allyId] : null;
      if (rank === 0 && mate && mate.state !== 'dead' &&
          Math.hypot(mate.x - a.x, mate.y - a.y) < 420) {
        doing += ` alongside ally ${mate.name}`;
      }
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

  // LOS-gated: the anti-stall scent and siren use nearestSurvivorTo instead —
  // those are deliberate all-knowing pressure valves, ordinary sight is not
  nearestVisibleSurvivorTo(x: number, y: number, range: number): SimAgent | null {
    let best: SimAgent | null = null, bd = range;
    for (const a of this.agents) {
      if (a.state === 'dead') continue;
      const d = Math.hypot(a.x - x, a.y - y);
      if (d < bd && hasLOS(x, y, a.x, a.y)) { bd = d; best = a; }
    }
    return best;
  }

  // rival perception (pvp, pacts): you can't size up someone you can't see
  nearestSurvivor(me: SimAgent, range: number): SimAgent | null {
    let best: SimAgent | null = null, bd = range;
    for (const a of this.agents) {
      if (a === me || a.state === 'dead' || a.state === 'down') continue;
      const d = Math.hypot(a.x - me.x, a.y - me.y);
      if (d < bd && hasLOS(me.x, me.y, a.x, a.y)) { bd = d; best = a; }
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

  // what a survivor standing at (x,y) actually sees — walls hide the horde,
  // and the horde outside a wall is not yet a problem
  visibleZombiesNear(x: number, y: number, r: number): SimZombie[] {
    return this.zombiesNear(x, y, r).filter(z => hasLOS(x, y, z.x, z.y));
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

  // horde density around a point (see DangerField) — flee steering, loot
  // scoring and the roam reroute rule all read this
  dangerAt(x: number, y: number): number {
    return this.danger.at(x, y);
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
