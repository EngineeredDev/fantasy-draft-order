// Survivor behavior: steering, scavenging, combat, knockdown/bleed-out,
// alliances. The tuned numbers from the original Phaser Agent class are
// unchanged; think() is a decision LADDER — ordered rules sharing one
// perception pass, first rule that acts wins the tick. New behaviors are one
// rule each, slotted by urgency, instead of another arm on an if-chain.
import {
  b2Vec2, b2Body_GetPosition, b2Body_SetLinearVelocity, b2Body_ApplyLinearImpulseToCenter,
} from 'phaser-box2d/dist/PhaserBox2D.js';
import { SCALE, SPEED, ATTACK_RANGE, KNOCKBACK, WEAPON_MULT, rnd } from './const.ts';
import { MAP_W, MAP_H, poiAt, doorPoints, type LootItem, type Poi } from './town.ts';
import { roadRoute } from './roads.ts';
import { say } from './speech.ts';
import type { SimAgent, SimZombie, SimFoe, DeathCause } from './types.ts';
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
    let ang = fleeHeading(g, a, now);
    if (now < a.detourUntil) ang = a.detourAngle;
    sprinting = a.stamina > 4;
    const spd = sprinting ? SPEED.sprint : SPEED.jog;
    vx = Math.cos(ang) * spd; vy = Math.sin(ang) * spd;
    stuckCheck(a, now, ang);
    if (now > a.fleeUntil && !g.zombiesNear(a.x, a.y, 260).length) {
      a.state = 'roam'; clearDest(a);
    }
  } else if (a.state === 'roam') {
    if (!a.dest) pickDestination(g, a);
    if (a.dest) {
      // consume road waypoints on the way; the final leg steers via doors
      if (a.route?.length && Math.hypot(a.route[0].x - a.x, a.route[0].y - a.y) < 26) {
        a.route.shift();
      }
      const wp = routePoint(a, a.route?.[0] ?? a.dest);
      const d = Math.hypot(a.dest.x - a.x, a.dest.y - a.y);
      if (d < 18) {
        if (a.destLoot && !a.destLoot.taken) {
          a.state = 'loot';
          a.lootUntil = now + 1100;
        } else clearDest(a);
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

function clearDest(a: SimAgent) {
  a.dest = null;
  a.destLoot = null;
  a.route = null;
}

// steer to a door first when the path to the target crosses a building wall
function routePoint(a: SimAgent, d: { x: number; y: number }): { x: number; y: number } {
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

// commit to the road network when it barely costs extra distance — agents
// filing down the highway reads purposeful; a 2x detour does not
function planRoute(g: Game, a: SimAgent) {
  a.route = null;
  if (!a.dest) return;
  const direct = Math.hypot(a.dest.x - a.x, a.dest.y - a.y);
  if (direct < 640) return;
  const r = roadRoute(a, a.dest);
  if (r.len <= direct * 1.35) a.route = r.pts;
}

function stuckCheck(a: SimAgent, now: number, desired: number) {
  if (now - a.navAt < 800) return;
  if (Math.hypot(a.x - a.navX, a.y - a.navY) < 14) {
    a.detourUntil = now + 700;
    a.detourAngle = desired + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
  }
  a.navX = a.x; a.navY = a.y; a.navAt = now;
}

// flee direction: away from the pack, then danger-field-corrected — commit to
// a heading for ~450ms (no per-frame jitter), run toward quiet ground instead
// of blindly away into the next horde
function fleeHeading(g: Game, a: SimAgent, now: number): number {
  if (now >= a.fleeAngUntil) {
    a.fleeAngUntil = now + 450;
    const zeds = g.zombiesNear(a.x, a.y, 280);
    let base = a.wanderAngle;
    if (zeds.length) {
      let cx = 0, cy = 0;
      for (const z of zeds) { cx += z.x; cy += z.y; }
      base = Math.atan2(a.y - cy / zeds.length, a.x - cx / zeds.length);
    } else if (a.lastAttacker && a.lastAttacker.state !== 'dead') {
      base = Math.atan2(a.y - a.lastAttacker.y, a.x - a.lastAttacker.x);
    }
    const look = 240 + a.def.cwd * 1.2;   // the cowardly look farther ahead
    let best = base, bestScore = Infinity;
    for (let k = -3; k <= 3; k++) {
      const ang = base + k * (Math.PI / 6);
      const px = a.x + Math.cos(ang) * look, py = a.y + Math.sin(ang) * look;
      let s = g.dangerAt(px, py) + Math.abs(k) * 0.22;  // prefer straight away
      if (px < 60 || px > MAP_W - 60 || py < 60 || py > MAP_H - 60) s += 4;
      if (s < bestScore) { bestScore = s; best = ang; }
    }
    a.wanderAngle = best;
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

// ---------- thinking: the decision ladder ----------
// One shared perception pass, then ordered rules — first to act wins the
// tick. Order = urgency: staying alive, then commitments (flee/fight), then
// people (allies, grudges, prey), then upkeep (hide, regroup, reroute, talk).

function think(g: Game, a: SimAgent, now: number) {
  const zNear = g.zombiesNear(a.x, a.y, 240);
  const ally = allyOf(g, a);

  if (surviveHorde(g, a, zNear, now)) return;
  if (fleeUpkeep(g, a, zNear, now)) return;
  if (fightUpkeep(g, a, zNear, now)) return;
  if (aidOrBetrayAlly(g, a, ally, zNear, now)) return;
  if (heal(g, a, now)) return;
  if (avenge(g, a, now)) return;
  if (prey(g, a, zNear, now)) return;
  if (formPact(g, a, ally, zNear, now)) return;
  if (shelter(g, a, zNear, now)) return;
  if (regroup(g, a, ally, now)) return;
  if (rerouteOnDanger(g, a, zNear, now)) return;
  chatter(g, a, zNear, now);
  if (a.state === 'roam' && a.destLoot?.taken) clearDest(a);
}

function allyOf(g: Game, a: SimAgent): SimAgent | null {
  if (a.allyId === null) return null;
  const p = g.agents[a.allyId];
  return p && p.allyId === a.id && p.state !== 'dead' ? p : null;
}

// immediate horde danger: stand and swing, or run
function surviveHorde(g: Game, a: SimAgent, zNear: SimZombie[], now: number): boolean {
  const nearestZ = zNear[0] ?? null;
  const zDist = nearestZ ? Math.hypot(nearestZ.x - a.x, nearestZ.y - a.y) : Infinity;
  if (!nearestZ || !(zDist < 150 || zNear.length >= 3)) return false;
  const cornered = zDist < 42;
  const canFight = zNear.length <= 2 && a.hp > 40;
  const bold = rnd(100) < a.def.agg * 0.6 + (a.weapon !== 'fists' ? 22 : 0) - zNear.length * 12;
  if (cornered || (canFight && bold)) {
    a.state = 'fight'; a.target = nearestZ;
    if (cornered) say(g, a, 'cornered', now, { p: 40 });
  } else {
    startFlee(a, now);
    if (zNear.length >= 2) say(g, a, 'fleeHorde', now, { p: 30 });
  }
  return true;
}

function fleeUpkeep(g: Game, a: SimAgent, zNear: SimZombie[], now: number): boolean {
  if (a.state !== 'flee') return false;
  if (now > a.fleeUntil && !zNear.length) { a.state = 'roam'; clearDest(a); }
  return true;
}

function fightUpkeep(g: Game, a: SimAgent, zNear: SimZombie[], now: number): boolean {
  if (a.state !== 'fight' || !a.target) return false;
  const t = a.target;
  if (!validFoe(a, t)) { a.state = 'roam'; a.target = null; return true; }
  const d = Math.hypot(t.x - a.x, t.y - a.y);
  const nearestZ = zNear[0] ?? null;
  const zDist = nearestZ ? Math.hypot(nearestZ.x - a.x, nearestZ.y - a.y) : Infinity;
  if (t.kind === 'zombie') {
    // don't stand and trade while the rest of the horde converges on the noise
    if (zNear.length >= 3 && zDist >= 42) { startFlee(a, now); return true; }
    if (d > 200) { a.state = 'roam'; a.target = null; clearDest(a); }
  } else {
    // pvp: give up on runners, save your own skin, mercy from the gentle
    if (d > 220) { a.state = 'roam'; a.target = null; return true; }
    if (a.hp < 35 && rnd(100) < a.def.cwd) { startFlee(a, now); return true; }
    if (t.state === 'down' && a.def.agg < 50 && Math.random() < 0.6) {
      a.state = 'roam'; a.target = null;
    }
  }
  return true;
}

// an ally in real trouble pulls you in — protection, or the rarest and
// coldest kind of opportunity
function aidOrBetrayAlly(g: Game, a: SimAgent, ally: SimAgent | null, zNear: SimZombie[], now: number): boolean {
  if (!ally) return false;
  const d = Math.hypot(ally.x - a.x, ally.y - a.y);
  if (d > 420) return false;

  // the dark path: a downed friend can't stop what happens next
  if (ally.state === 'down' && d < 300 &&
      a.def.loy < 45 && a.def.agg > 55 && rnd(1000) < 4) {
    a.allyId = null; ally.allyId = null;
    a.exAllyId = ally.id; ally.exAllyId = a.id;
    a.noPactUntil = ally.noPactUntil = Number.MAX_SAFE_INTEGER;
    a.state = 'fight'; a.target = ally;
    a.heat += 8;
    g.emit({
      t: 'pact-end', simMs: now, aId: a.id, bId: ally.id,
      betrayal: true, byId: a.id, aliveLeft: g.livingSurvivors().length,
    });
    say(g, a, 'betrayer', now, { priority: true });
    return true;
  }

  const pvp = ally.lastAttacker;
  const pvpThreat = !!(pvp && pvp !== a && pvp.state !== 'dead' && pvp.state !== 'down' &&
    Math.hypot(pvp.x - a.x, pvp.y - a.y) < 320);
  const zOnAlly = g.zombiesNear(ally.x, ally.y, 200);
  const inTrouble = ally.state === 'down' ||
    (ally.state === 'fight' && (ally.hp < 55 || zOnAlly.length >= 2)) || pvpThreat;
  if (!inTrouble) return false;
  if (a.hp < 30 || zNear.length > 3) return false;   // no heroics on fumes
  if (rnd(100) >= 30 + a.def.loy * 0.5) return false;

  if (pvpThreat) {
    a.state = 'fight'; a.target = pvp!;
  } else {
    const z = zOnAlly[0] ?? g.zombiesNear(ally.x, ally.y, 260)[0];
    if (z) { a.state = 'fight'; a.target = z; }
    else if (d > 120) {
      clearDest(a);
      a.dest = { x: ally.x + rnd(80) - 40, y: ally.y + rnd(80) - 40 };
    } else return false;
  }
  say(g, a, 'defend', now, { p: 45 });
  return true;
}

// patch up when it's quiet
function heal(g: Game, a: SimAgent, now: number): boolean {
  if (a.hp < 50 && a.medkits > 0) { useMedkit(g, a, now); return true; }
  return false;
}

// pvp is rare and personal: grace period first, then grudges
function avenge(g: Game, a: SimAgent, now: number): boolean {
  const pvpRamp = Math.min(1, now / 90000);
  const grudge = (a.lastAttacker && a.lastAttacker.state !== 'dead' &&
                  a.lastAttacker.state !== 'down') ? a.lastAttacker : null;
  if (grudge && Math.hypot(grudge.x - a.x, grudge.y - a.y) < 300 &&
      rnd(100) < (8 + a.def.agg * 0.1) * pvpRamp) {
    a.state = 'fight'; a.target = grudge;
    return true;
  }
  return false;
}

// ...then loot disputes and the occasional cold-blooded ambush
function prey(g: Game, a: SimAgent, zNear: SimZombie[], now: number): boolean {
  const pvpRamp = Math.min(1, now / 90000);
  const rival = g.nearestSurvivor(a, 120);
  if (rival && rival.id !== a.allyId && !zNear.length) {
    const contesting = !!a.destLoot && rival.destLoot === a.destLoot;
    const p = (contesting ? 6 : 0.5) * (a.def.agg / 100) * g.escalation() * pvpRamp;
    if (rnd(100) < p) {
      a.state = 'fight'; a.target = rival;
      a.heat += 2;
      return true;
    }
  }
  return false;
}

// two managers, no walkers around, enough loyalty in the room: a pact
function formPact(g: Game, a: SimAgent, ally: SimAgent | null, zNear: SimZombie[], now: number): boolean {
  if (ally || zNear.length) return false;
  if (g.pactsDissolved || now < a.noPactUntil || now < 60000) return false;
  if (g.livingSurvivors().length <= 6) return false;
  const r = g.nearestSurvivor(a, 220);
  if (!r || r.allyId !== null || now < r.noPactUntil) return false;
  if (r.state === 'fight' || r.state === 'flee') return false;
  if (r === a.lastAttacker || a === r.lastAttacker) return false;
  const avgLoy = (a.def.loy + r.def.loy) / 2;
  if (rnd(100) >= avgLoy * 0.055) return false;
  a.allyId = r.id; r.allyId = a.id;
  a.heat += 3; r.heat += 3;
  g.emit({
    t: 'pact', simMs: now, aId: a.id, bId: r.id,
    x: (a.x + r.x) / 2, y: (a.y + r.y) / 2,
  });
  say(g, a, 'pactForm', now, { priority: true });
  say(g, r, 'pactReply', now, { priority: true });
  return true;
}

// hole up when hurt, cowardly, and indoors
function shelter(g: Game, a: SimAgent, zNear: SimZombie[], now: number): boolean {
  if (a.state === 'hide') {
    if (a.hp >= 72 || zNear.length) { a.state = 'roam'; clearDest(a); }
    return true;
  }
  if (a.hp < 55 && a.def.cwd > 55 && poiAt(a.x, a.y) && !zNear.length) {
    a.state = 'hide';
    if (a.bodyId) b2Body_SetLinearVelocity(a.bodyId, new b2Vec2(0, 0));
    say(g, a, 'hide', now, { p: 45 });
    return true;
  }
  return false;
}

// drifted apart from the ally: wander back toward them
function regroup(g: Game, a: SimAgent, ally: SimAgent | null, now: number): boolean {
  if (!ally || a.state !== 'roam') return false;
  if (Math.hypot(ally.x - a.x, ally.y - a.y) < 600) return false;
  if (rnd(100) >= 1.2 + a.def.loy * 0.02) return false;
  clearDest(a);
  a.dest = { x: ally.x + rnd(120) - 60, y: ally.y + rnd(120) - 60 };
  planRoute(g, a);
  return true;
}

// reads the street ahead and turns around instead of strolling into a horde
function rerouteOnDanger(g: Game, a: SimAgent, zNear: SimZombie[], now: number): boolean {
  if (a.state !== 'roam' || !a.dest || zNear.length) return false;
  const wp = a.route?.[0] ?? a.dest;
  const ang = Math.atan2(wp.y - a.y, wp.x - a.x);
  if (g.dangerAt(a.x + Math.cos(ang) * 230, a.y + Math.sin(ang) * 230) < 2.6) return false;
  if (rnd(100) >= 40) return false;
  clearDest(a);
  say(g, a, 'reroute', now, { p: 25 });
  return true;
}

// idle small talk, personality-flavored, rare by design
function chatter(g: Game, a: SimAgent, zNear: SimZombie[], now: number) {
  if (zNear.length || (a.state !== 'roam' && a.state !== 'loot')) return;
  if (rnd(1000) < 2) say(g, a, 'chatter', now);
}

function validFoe(a: SimAgent, f: SimFoe | null): boolean {
  return !!f && f !== (a as SimFoe) && f.state !== 'dead';
}

function startFlee(a: SimAgent, now: number) {
  a.state = 'flee';
  a.target = null;
  clearDest(a);
  a.fleeAngUntil = 0;   // pick a fresh heading immediately
  a.fleeUntil = now + 2000 + rnd(2000);
}

// nobody lingers over a fresh body — everyone knows what it turns into
export function backAwayFrom(a: SimAgent, x: number, y: number, now: number) {
  if (a.state === 'dead' || a.state === 'down') return;
  a.state = 'flee';
  a.target = null;
  clearDest(a);
  a.wanderAngle = Math.atan2(a.y - y, a.x - x);
  a.fleeAngUntil = now + 1200;   // commit to leaving the scene first
  a.fleeUntil = now + 2600 + rnd(1400);
}

// ---------- scavenging ----------

function pickDestination(g: Game, a: SimAgent) {
  const items = g.availableLoot();
  if (!items.length) {
    const p = g.randomPoi();
    a.dest = { x: p.x + rnd(60) - 30, y: p.y + rnd(40) - 20 };
    a.destLoot = null;
    planRoute(g, a);
    return;
  }
  const need = (t: LootItem['type']) => {
    switch (t) {
      case 'medkit': return a.hp < 60 ? 3 : a.medkits === 0 ? 1.6 : 0.4;
      case 'snack': return a.hp < 80 ? 1.2 : 0.5;
      case 'bat': return a.weapon === 'fists' ? 1.5 : 0.1;
      case 'machete': return a.weapon !== 'machete' ? 1.8 : 0;
      case 'stash': return 0.9;   // free brains — worth a detour, not a fight
    }
  };
  const ally = allyOf(g, a);
  const dWeight = 0.3 + a.def.cwd * 0.006;   // cowards mind the crowd more
  const scored = items
    .map(L => {
      let s = need(L.type) / (100 + Math.hypot(L.x - a.x, L.y - a.y));
      s /= 1 + g.dangerAt(L.x, L.y) * dWeight;   // contested ground scores low
      if (ally) {   // gentle gravity toward loot near the ally
        const ad = Math.hypot(L.x - ally.x, L.y - ally.y);
        s *= 1 + Math.max(0, 1 - ad / 900) * (a.def.loy / 250);
      }
      return { L, s };
    })
    .sort((x, y) => y.s - x.s);
  const top = scored.slice(0, 3);
  const pickItem = top[rnd(top.length) | 0].L;
  a.dest = { x: pickItem.x, y: pickItem.y };
  a.destLoot = pickItem;
  planRoute(g, a);
}

function collectLoot(g: Game, a: SimAgent, now: number) {
  const L = a.destLoot;
  a.state = 'roam';
  clearDest(a);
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
    case 'stash': break;   // no sim effect — the broadcast server pays the owner
  }
  a.heat += L.type === 'machete' ? 4 : 1;
  if (L.type === 'machete') say(g, a, 'gotWeapon', now, { priority: true });
  else if (L.type === 'bat') say(g, a, 'gotWeapon', now, { p: 45 });
  else if (L.type !== 'stash') say(g, a, 'gotMeds', now, { p: 22 });
  g.emitNoise(a.x, a.y, 110, now);
  g.emit({ t: 'loot', simMs: now, id: a.id, lootId: L.id, type: L.type, at: L.at, x: L.x, y: L.y });
}

function useMedkit(g: Game, a: SimAgent, now: number) {
  a.medkits--;
  a.hp = Math.min(100, a.hp + 45);
  say(g, a, 'healed', now, { p: 35 });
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
  say(g, a, 'downed', now, { priority: true });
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
  say(g, a, 'recovered', now, { priority: true });
  g.emit({ t: 'recover', simMs: now, id: a.id });
}

export function killAgent(g: Game, a: SimAgent, by: SimFoe | null, cause: DeathCause, now: number) {
  a.state = 'dead';
  a.deathCause = cause;
  a.target = null;
  a.heat += 14;
  if (a.bodyId) g.releaseBody(a.bodyId);
  a.bodyId = null;

  if (by && by.kind === 'survivor') {
    by.kills++;
    say(g, by, 'finishedRival', now, { priority: true });
    backAwayFrom(by, a.x, a.y, now);
  }
  if (by && by.kind === 'zombie') by.revengeKills++;
  g.onAgentDeath(a, by, cause, now);
}
