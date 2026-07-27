// The horde. Generic walkers are slow but relentless; risen managers (named)
// are faster, tougher, and hold the camera — they hunt their former friends.
// Ported 1:1 from the old Phaser Zombie class onto SimZombie structs.
import {
  b2Vec2, b2Body_GetPosition, b2Body_SetLinearVelocity, b2Body_ApplyLinearImpulseToCenter,
} from 'phaser-box2d/dist/PhaserBox2D.js';
import { SCALE, BITE_RANGE, rnd } from './const.ts';
import { MAP_W, MAP_H, approachPoint, hasLOS } from './town.ts';
import type { SimAgent, SimZombie } from './types.ts';
import type { Game } from './game.ts';
import { agentTakeHit } from './agentSys.ts';
import { say } from './speech.ts';

export function updateZombie(g: Game, z: SimZombie, dt: number, now: number) {
  if (z.state === 'dead' || !z.bodyId) return;

  const p = b2Body_GetPosition(z.bodyId);
  z.x = p.x * SCALE;
  z.y = p.y * SCALE;

  if (now >= z.nextThink) {
    think(g, z, now);
    z.nextThink = now + 260 + rnd(240);
  }
  if (now < z.stunUntil) return;

  let vx = 0, vy = 0;
  if (g.ended) z.target = null;  // the show is over, shamble in peace
  if (z.target) {
    const t = z.target;
    const d = Math.hypot(t.x - z.x, t.y - z.y);
    if (d <= BITE_RANGE && hasLOS(z.x, z.y, t.x, t.y)) {
      bite(g, z, t, now);
    } else {
      // a wall between us means the doorway, not the drywall
      const wp = approachPoint(z.x, z.y, t);
      const want = Math.atan2(wp.y - z.y, wp.x - z.x);
      const a = now < z.detourUntil ? z.detourAngle : want;
      vx = Math.cos(a) * z.chaseSpeed;
      vy = Math.sin(a) * z.chaseSpeed;
      stuckCheck(z, now, want);
    }
  } else if (z.noiseX !== null && z.noiseY !== null) {
    const d = Math.hypot(z.noiseX - z.x, z.noiseY - z.y);
    if (d < 24) { z.noiseX = z.noiseY = null; }
    else {
      const wp = approachPoint(z.x, z.y, { x: z.noiseX, y: z.noiseY });
      const want = Math.atan2(wp.y - z.y, wp.x - z.x);
      const a = now < z.detourUntil ? z.detourAngle : want;
      vx = Math.cos(a) * z.chaseSpeed * 0.8;
      vy = Math.sin(a) * z.chaseSpeed * 0.8;
      stuckCheck(z, now, want);
    }
  } else {
    if (now >= z.nextWander) {
      z.wanderAngle += rnd(2.6) - 1.3;
      z.nextWander = now + 900 + rnd(1500);
      // encroachment: the horde slowly squeezes toward the middle of town
      if (Math.random() < g.encroach()) {
        z.wanderAngle = Math.atan2(MAP_H / 2 - z.y, MAP_W / 2 - z.x) + rnd(1.2) - 0.6;
      }
    }
    vx = Math.cos(z.wanderAngle) * 26;
    vy = Math.sin(z.wanderAngle) * 26;
  }
  if (Math.abs(vx) > 2 || Math.abs(vy) > 2) {
    z.facing = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 2 : 1) : (vy > 0 ? 0 : 3);
  }
  b2Body_SetLinearVelocity(z.bodyId, new b2Vec2(vx / SCALE, vy / SCALE));
}

function stuckCheck(z: SimZombie, now: number, desired: number) {
  if (now - z.navAt < 900) return;
  if (Math.hypot(z.x - z.navX, z.y - z.navY) < 12) {
    z.detourUntil = now + 700;
    z.detourAngle = desired + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
  }
  z.navX = z.x; z.navY = z.y; z.navAt = now;
}

function think(g: Game, z: SimZombie, now: number) {
  if (z.target && z.target.state === 'dead') z.target = null;
  if (z.target &&
      Math.hypot(z.target.x - z.x, z.target.y - z.y) > 420) z.target = null;

  if (!z.target) {
    // blackout: the dark favors the dead — they sense you from farther away.
    // Ordinary sight stops at walls; the siren doesn't care (endgame
    // convergence), and indoor prey still leaks noise through the doorway.
    const s = g.sirenOn
      ? g.nearestSurvivorTo(z.x, z.y, 1e5)
      : g.nearestVisibleSurvivorTo(z.x, z.y, z.sight * (g.blackoutOn ? 1.6 : 1));
    if (s) { z.target = s; return; }
    const n = g.noiseFor(z.x, z.y, now);
    if (n) { z.noiseX = n.x; z.noiseY = n.y; }
  }
}

function bite(g: Game, z: SimZombie, t: SimAgent, now: number) {
  if (now < z.nextAttack || !z.bodyId) return;
  z.nextAttack = now + 750 + rnd(350);
  const a = Math.atan2(t.y - z.y, t.x - z.x);
  b2Body_ApplyLinearImpulseToCenter(z.bodyId,
    new b2Vec2(Math.cos(a) * 0.2, Math.sin(a) * 0.2), true);
  // lucky survivors slip the grab
  if (t.state !== 'down' && rnd(100) < t.def.lck * 0.15) return;
  const dmg = (7 + rnd(6)) * (z.named ? 1.35 : 1) * g.biteRamp();
  agentTakeHit(g, t, z, dmg, false, now);
}

export function zombieTakeHit(g: Game, z: SimZombie, from: SimAgent, dmg: number, crit: boolean, now: number) {
  if (z.state === 'dead' || !z.bodyId) return;
  const a = Math.atan2(z.y - from.y, z.x - from.x);
  const k = crit ? 1.0 : 0.55;
  b2Body_ApplyLinearImpulseToCenter(z.bodyId,
    new b2Vec2(Math.cos(a) * k, Math.sin(a) * k), true);
  z.stunUntil = now + 160;   // short: hitting a walker doesn't stun-lock it
  g.noteDamage(now);

  z.hp -= dmg;
  g.emit({
    t: 'hit', simMs: now, targetKind: 'zombie', targetId: z.id, x: z.x, y: z.y,
    dmg, crit, byKind: 'survivor', byId: from.id, byWeapon: from.weapon,
    standing: z.hp > 0,
  });
  if (z.hp <= 0) die(g, z, from, now);
  else if (!z.target) z.target = from;  // you have its attention now
}

function die(g: Game, z: SimZombie, by: SimAgent, now: number) {
  z.state = 'dead';
  z.target = null;
  if (z.bodyId) g.releaseBody(z.bodyId);
  z.bodyId = null;

  by.zKills++;
  by.heat += z.named ? 5 : 1;
  if (by.zKills % 5 === 0) say(g, by, 'zMilestone', now, { p: 55 });
  g.emit({
    t: 'zkill', simMs: now, zid: z.id, x: z.x, y: z.y,
    named: z.named?.name ?? null, byId: by.id, byZKills: by.zKills,
  });
}
