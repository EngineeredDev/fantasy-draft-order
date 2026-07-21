// Survivor behavior: steering, scavenging, combat, knockdown/bleed-out.
// Ported 1:1 from the old Phaser Agent class — same numbers, same decisions —
// but operating on SimAgent structs and emitting events instead of touching
// sprites, the booth, or the DOM.
import {
  b2Vec2, b2Body_GetPosition, b2Body_SetLinearVelocity, b2Body_ApplyLinearImpulseToCenter,
} from 'phaser-box2d/dist/PhaserBox2D.js';
import { SCALE, SPEED, ATTACK_RANGE, KNOCKBACK, WEAPON_MULT, rnd } from './const.ts';
import { poiAt, doorPoints, type LootItem, type Poi } from './town.ts';
import type { SimAgent, SimFoe, DeathCause } from './types.ts';
import type { Game } from './game.ts';
import { zombieTakeHit } from './zombieSys.ts';

export function updateAgent(g: Game, a: SimAgent, dt: number, now: number) {
  if (a.state === 'dead' || !a.bodyId) return;
  a.heat = Math.max(0, a.heat - dt * 1.1);

  const p = b2Body_GetPosition(a.bodyId);
  a.x = p.x * SCALE;
  a.y = p.y * SCALE;

  if (a.state === 'down') {
    updateDown(g, a, now);
    return;
  }

  if (now >= a.nextDecision) {
    think(g, a, now);
    a.nextDecision = now + 180 + rnd(180);
  }

  if (now < a.stunUntil) return;  // knockback owns the body right now

  // catching a breath: hiding heals fastest, quiet travel a little
  if (a.state === 'hide') a.hp = Math.min(75, a.hp + dt * 3);
  else if ((a.state === 'roam' || a.state === 'flee') && a.hp < 55) {
    a.hp = Math.min(55, a.hp + dt * 1.2);
  }

  let vx = 0, vy = 0;
  let sprinting = false;

  if (a.state === 'loot') {
    if (now >= a.lootUntil) collectLoot(g, a, now);
  } else if (a.state === 'fight') {
    const t = validFoe(a, a.target) ? a.target! : null;
    if (!t) { a.state = 'roam'; }
    else {
      const d = Math.hypot(t.x - a.x, t.y - a.y);
      if (d <= ATTACK_RANGE) tryAttack(g, a, t, now);
      else {
        let ang = Math.atan2(t.y - a.y, t.x - a.x);
        if (now < a.detourUntil) ang = a.detourAngle;
        vx = Math.cos(ang) * SPEED.run; vy = Math.sin(ang) * SPEED.run;
        stuckCheck(a, now, Math.atan2(t.y - a.y, t.x - a.x));
      }
    }
  } else if (a.state === 'flee') {
    let ang = fleeAngle(g, a, now);
    if (now < a.detourUntil) ang = a.detourAngle;
    sprinting = a.stamina > 4;
    const spd = sprinting ? SPEED.sprint : SPEED.jog;
    vx = Math.cos(ang) * spd; vy = Math.sin(ang) * spd;
    stuckCheck(a, now, ang);
    if (now > a.fleeUntil && !g.zombiesNear(a.x, a.y, 260).length) {
      a.state = 'roam'; a.dest = null;
    }
  } else if (a.state === 'roam') {
    if (!a.dest) pickDestination(g, a);
    if (a.dest) {
      const wp = routePoint(a);
      const d = Math.hypot(a.dest.x - a.x, a.dest.y - a.y);
      if (d < 18) {
        if (a.destLoot && !a.destLoot.taken) {
          a.state = 'loot';
          a.lootUntil = now + 1100;
        } else { a.dest = null; a.destLoot = null; }
      } else {
        let ang = Math.atan2(wp.y - a.y, wp.x - a.x);
        if (now < a.detourUntil) ang = a.detourAngle;
        vx = Math.cos(ang) * SPEED.walk; vy = Math.sin(ang) * SPEED.walk;
        stuckCheck(a, now, ang);
      }
    }
  }
  // hide: stand still

  if (Math.abs(vx) > 2 || Math.abs(vy) > 2) {
    a.facing = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 2 : 1) : (vy > 0 ? 0 : 3);
  }
  b2Body_SetLinearVelocity(a.bodyId, new b2Vec2(vx / SCALE, vy / SCALE));

  if (sprinting) a.stamina = Math.max(0, a.stamina - dt * 14);
  else if (a.state === 'roam' || a.state === 'hide' || a.state === 'loot') {
    a.stamina = Math.min(100, a.stamina + dt * 12);
  }
}

// steer to a door first when the path crosses a building wall
function routePoint(a: SimAgent): { x: number; y: number } {
  const d = a.dest!;
  const inP = poiAt(a.x, a.y);
  const destP = poiAt(d.x, d.y);
  if (inP === destP) return d;
  const boundary: Poi = (inP ?? destP)!;
  let best = d, bd = Infinity;
  for (const dp of doorPoints(boundary)) {
    const dist = Math.hypot(dp.x - a.x, dp.y - a.y);
    if (dist < bd) { bd = dist; best = dp; }
  }
  return bd > 20 ? best : d;
}

function stuckCheck(a: SimAgent, now: number, desired: number) {
  if (now - a.navAt < 800) return;
  if (Math.hypot(a.x - a.navX, a.y - a.navY) < 14) {
    a.detourUntil = now + 700;
    a.detourAngle = desired + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
  }
  a.navX = a.x; a.navY = a.y; a.navAt = now;
}

function fleeAngle(g: Game, a: SimAgent, now: number): number {
  const zeds = g.zombiesNear(a.x, a.y, 280);
  if (zeds.length) {
    let cx = 0, cy = 0;
    for (const z of zeds) { cx += z.x; cy += z.y; }
    cx /= zeds.length; cy /= zeds.length;
    a.wanderAngle = Math.atan2(a.y - cy, a.x - cx);
  } else if (a.lastAttacker && a.lastAttacker.state !== 'dead') {
    a.wanderAngle = Math.atan2(a.y - a.lastAttacker.y, a.x - a.lastAttacker.x);
  }
  return a.wanderAngle + Math.sin(now / 300) * 0.4;
}

function updateDown(g: Game, a: SimAgent, now: number) {
  // crawl away from the nearest thing that wants to eat you
  const threat = g.nearestThreatTo(a);
  if (threat && a.bodyId) {
    const ang = Math.atan2(a.y - threat.y, a.x - threat.x);
    b2Body_SetLinearVelocity(a.bodyId,
      new b2Vec2(Math.cos(ang) * SPEED.crawl / SCALE, Math.sin(ang) * SPEED.crawl / SCALE));
  }
  if (now >= a.downUntil) {
    const recoverChance = 30 + a.def.lck * 0.3;
    if (rnd(100) < recoverChance) recover(g, a, now);
    else killAgent(g, a, null, 'bleed', now);
  }
}

// ---------- thinking ----------

function think(g: Game, a: SimAgent, now: number) {
  const zNear = g.zombiesNear(a.x, a.y, 240);
  const nearestZ = zNear[0] ?? null;
  const zDist = nearestZ ? Math.hypot(nearestZ.x - a.x, nearestZ.y - a.y) : Infinity;

  // immediate horde danger: stand and swing, or run
  if (nearestZ && (zDist < 150 || zNear.length >= 3)) {
    const cornered = zDist < 42;
    const canFight = zNear.length <= 2 && a.hp > 40;
    const bold = rnd(100) < a.def.agg * 0.6 + (a.weapon !== 'fists' ? 22 : 0) - zNear.length * 12;
    if (cornered || (canFight && bold)) {
      a.state = 'fight'; a.target = nearestZ;
    } else startFlee(a, now);
    return;
  }

  if (a.state === 'flee') {
    if (now > a.fleeUntil && !zNear.length) { a.state = 'roam'; a.dest = null; }
    return;
  }

  if (a.state === 'fight' && a.target) {
    const t = a.target;
    if (!validFoe(a, t)) { a.state = 'roam'; a.target = null; return; }
    const d = Math.hypot(t.x - a.x, t.y - a.y);
    if (t.kind === 'zombie') {
      // don't stand and trade while the rest of the horde converges on the noise
      if (zNear.length >= 3 && zDist >= 42) { startFlee(a, now); return; }
      if (d > 200) { a.state = 'roam'; a.target = null; a.dest = null; }
    } else {
      // pvp: give up on runners, save your own skin, mercy from the gentle
      if (d > 220) { a.state = 'roam'; a.target = null; return; }
      if (a.hp < 35 && rnd(100) < a.def.cwd) { startFlee(a, now); return; }
      if (t.state === 'down' && a.def.agg < 50 && Math.random() < 0.6) {
        a.state = 'roam'; a.target = null;
      }
    }
    return;
  }

  // patch up when it's quiet
  if (a.hp < 50 && a.medkits > 0) { useMedkit(g, a, now); return; }

  // pvp is rare and personal: grace period first, then grudges
  const pvpRamp = Math.min(1, now / 90000);
  const grudge = (a.lastAttacker && a.lastAttacker.state !== 'dead' &&
                  a.lastAttacker.state !== 'down') ? a.lastAttacker : null;
  if (grudge && Math.hypot(grudge.x - a.x, grudge.y - a.y) < 300 &&
      rnd(100) < (8 + a.def.agg * 0.1) * pvpRamp) {
    a.state = 'fight'; a.target = grudge;
    return;
  }
  // ...then loot disputes and the occasional cold-blooded ambush
  const rival = g.nearestSurvivor(a, 120);
  if (rival && !zNear.length) {
    const contesting = !!a.destLoot && rival.destLoot === a.destLoot;
    const p = (contesting ? 6 : 0.5) * (a.def.agg / 100) * g.escalation() * pvpRamp;
    if (rnd(100) < p) {
      a.state = 'fight'; a.target = rival;
      a.heat += 2;
      return;
    }
  }

  // hole up when hurt, cowardly, and indoors
  if (a.state === 'hide') {
    if (a.hp >= 72 || zNear.length) { a.state = 'roam'; a.dest = null; }
    return;
  }
  if (a.hp < 55 && a.def.cwd > 55 && poiAt(a.x, a.y) && !zNear.length) {
    a.state = 'hide';
    if (a.bodyId) b2Body_SetLinearVelocity(a.bodyId, new b2Vec2(0, 0));
    return;
  }

  if (a.state === 'roam' && a.destLoot?.taken) { a.dest = null; a.destLoot = null; }
}

function validFoe(a: SimAgent, f: SimFoe | null): boolean {
  return !!f && f !== (a as SimFoe) && f.state !== 'dead';
}

function startFlee(a: SimAgent, now: number) {
  a.state = 'flee';
  a.target = null;
  a.dest = null;
  a.destLoot = null;
  a.fleeUntil = now + 2000 + rnd(2000);
}

// nobody lingers over a fresh body — everyone knows what it turns into
export function backAwayFrom(a: SimAgent, x: number, y: number, now: number) {
  if (a.state === 'dead' || a.state === 'down') return;
  a.state = 'flee';
  a.target = null;
  a.dest = null;
  a.destLoot = null;
  a.wanderAngle = Math.atan2(a.y - y, a.x - x);
  a.fleeUntil = now + 2600 + rnd(1400);
}

// ---------- scavenging ----------

function pickDestination(g: Game, a: SimAgent) {
  const items = g.availableLoot();
  if (!items.length) {
    const p = g.randomPoi();
    a.dest = { x: p.x + rnd(60) - 30, y: p.y + rnd(40) - 20 };
    a.destLoot = null;
    return;
  }
  const need = (t: LootItem['type']) => {
    switch (t) {
      case 'medkit': return a.hp < 60 ? 3 : a.medkits === 0 ? 1.6 : 0.4;
      case 'snack': return a.hp < 80 ? 1.2 : 0.5;
      case 'bat': return a.weapon === 'fists' ? 1.5 : 0.1;
      case 'machete': return a.weapon !== 'machete' ? 1.8 : 0;
    }
  };
  const scored = items
    .map(L => ({ L, s: need(L.type) / (100 + Math.hypot(L.x - a.x, L.y - a.y)) }))
    .sort((x, y) => y.s - x.s);
  const top = scored.slice(0, 3);
  const pickItem = top[rnd(top.length) | 0].L;
  a.dest = { x: pickItem.x, y: pickItem.y };
  a.destLoot = pickItem;
}

function collectLoot(g: Game, a: SimAgent, now: number) {
  const L = a.destLoot;
  a.state = 'roam';
  a.dest = null;
  a.destLoot = null;
  if (!L || L.taken) return;
  L.taken = true;
  switch (L.type) {
    case 'snack': a.hp = Math.min(100, a.hp + 14); break;
    case 'medkit':
      if (a.medkits < 2) a.medkits++;
      else a.hp = Math.min(100, a.hp + 10);
      break;
    case 'bat': if (a.weapon === 'fists') a.weapon = 'bat'; break;
    case 'machete': a.weapon = 'machete'; break;
  }
  a.heat += L.type === 'machete' ? 4 : 1;
  g.emitNoise(a.x, a.y, 110, now);
  g.emit({ t: 'loot', simMs: now, id: a.id, lootId: L.id, type: L.type, at: L.at, x: L.x, y: L.y });
}

function useMedkit(g: Game, a: SimAgent, now: number) {
  a.medkits--;
  a.hp = Math.min(100, a.hp + 45);
  g.emitNoise(a.x, a.y, 70, now);
  g.emit({ t: 'medkit', simMs: now, id: a.id });
}

// ---------- combat ----------

function tryAttack(g: Game, a: SimAgent, t: SimFoe, now: number) {
  if (now < a.nextAttack || !a.bodyId) return;
  const pace = Math.max(0.7, Math.min(1.6, g.escalation()));
  a.nextAttack = now + (700 + rnd(400)) / pace;

  // lunge at them
  const ang = Math.atan2(t.y - a.y, t.x - a.x);
  b2Body_ApplyLinearImpulseToCenter(a.bodyId,
    new b2Vec2(Math.cos(ang) * KNOCKBACK.lunge, Math.sin(ang) * KNOCKBACK.lunge), true);

  g.emitNoise(a.x, a.y, 380, now);  // fighting rings the dinner bell

  // lucky survivors slip the punch (walkers don't dodge)
  if (t.kind === 'survivor' && t.state !== 'down' && rnd(100) < t.def.lck * 0.18) return;

  const crit = rnd(100) < 4 + a.def.lck * 0.12;
  const dmg = (7 + rnd(6)) * WEAPON_MULT[a.weapon] * (crit ? 2 : 1);
  if (t.kind === 'zombie') zombieTakeHit(g, t, a, dmg, crit, now);
  else agentTakeHit(g, t, a, dmg, crit, now);
}

export function agentTakeHit(g: Game, a: SimAgent, from: SimFoe, dmg: number, crit: boolean, now: number) {
  if (a.state === 'dead' || g.ended) return;  // corpses don't get deader
  if (from.kind === 'survivor') a.lastAttacker = from;
  g.noteDamage(now);
  a.heat += 2.5;
  if (from.kind === 'survivor') from.heat += 2;

  if (a.bodyId) {
    const ang = Math.atan2(a.y - from.y, a.x - from.x);
    const k = crit ? KNOCKBACK.crit : KNOCKBACK.hit;
    b2Body_ApplyLinearImpulseToCenter(a.bodyId,
      new b2Vec2(Math.cos(ang) * k, Math.sin(ang) * k), true);
  }
  // bites barely stagger (else two alternating walkers perma-stun a survivor)
  a.stunUntil = now + (from.kind === 'zombie' ? 60 : crit ? 300 : 180);

  const byWeapon = from.kind === 'survivor' ? from.weapon : null;

  if (a.state === 'down') {
    g.emit({
      t: 'hit', simMs: now, targetKind: 'survivor', targetId: a.id, x: a.x, y: a.y,
      dmg, crit, byKind: from.kind, byId: from.id, byWeapon, standing: false,
    });
    if (--a.finishHits <= 0) {
      const cause: DeathCause =
        from.kind === 'zombie' ? (from.named ? 'revenge' : 'horde') : 'finished';
      killAgent(g, a, from, cause, now);
    }
    return;
  }

  a.hp -= dmg;
  g.emit({
    t: 'hit', simMs: now, targetKind: 'survivor', targetId: a.id, x: a.x, y: a.y,
    dmg, crit, byKind: from.kind, byId: from.id, byWeapon, standing: a.hp > 0,
  });
  if (a.hp <= 0) {
    knockdown(g, a, from, now);
  } else {
    // still standing — the attention tracker watches the 'hit' events for this
    if (a.state !== 'fight' && a.state !== 'flee') {
      // provoked: fight back or bolt, personality decides
      if (rnd(100) < 100 - a.def.cwd) { a.state = 'fight'; a.target = from; }
      else startFlee(a, now);
    }
  }
}

function knockdown(g: Game, a: SimAgent, from: SimFoe, now: number) {
  a.hp = 0;
  a.state = 'down';
  a.target = null;
  a.finishHits = from.kind === 'survivor' ? 3 : 2;   // killing a friend takes commitment
  a.downUntil = now + 6000 + rnd(6000);
  a.heat += 9;
  if (from.kind === 'survivor') from.knockdowns++;
  g.emit({
    t: 'knockdown', simMs: now, id: a.id, x: a.x, y: a.y,
    byKind: from.kind, byId: from.id,
    byName: from.kind === 'survivor' ? from.name : null,
    byNamed: from.kind === 'zombie' && from.named ? from.named.name : null,
  });
}

function recover(g: Game, a: SimAgent, now: number) {
  a.hp = 20 + a.def.lck * 0.2;
  a.state = 'flee';
  a.fleeUntil = now + 2500;
  a.heat += 4;
  g.emit({ t: 'recover', simMs: now, id: a.id });
}

export function killAgent(g: Game, a: SimAgent, by: SimFoe | null, cause: DeathCause, now: number) {
  a.state = 'dead';
  a.deathCause = cause;
  a.target = null;
  a.heat += 14;
  if (a.bodyId) g.releaseBody(a.bodyId);
  a.bodyId = null;

  if (by && by.kind === 'survivor') { by.kills++; backAwayFrom(by, a.x, a.y, now); }
  if (by && by.kind === 'zombie') by.revengeKills++;
  g.onAgentDeath(a, by, cause, now);
}
