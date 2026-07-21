import Phaser from 'phaser';
import {
  CreateCircle, b2DefaultBodyDef, b2BodyType, b2Vec2, b2BodyId,
  b2Body_GetPosition, b2Body_SetLinearVelocity, b2Body_ApplyLinearImpulseToCenter,
} from 'phaser-box2d/dist/PhaserBox2D.js';
import type { Manager } from '../data/managers';
import type { OutbreakScene } from '../scenes/OutbreakScene';
import type { Zombie } from './Zombie';
import { poiAt, doorPoints, type LootItem, type Poi } from '../world/town';
import { hcSheet, hcLocal } from '../hcSprites';

export const SCALE = 32;            // px per Box2D meter
const RADIUS_PX = 7;
// survivors outrun the horde only while stamina lasts; gassed = caught
// jog just outruns a generic walker (66 vs 64): singles are evadable even when
// gassed — the horde kills with swarms, corners, and named zombies (76)
const SPEED = { walk: 52, run: 82, sprint: 106, jog: 66, crawl: 18 };
const ATTACK_RANGE = 26;
const KNOCKBACK = { hit: 0.5, crit: 1.0, lunge: 0.22 };       // impulses (kg·m/s)
const WEAPON_MULT = { fists: 1, bat: 1.7, machete: 2.4 } as const;

const rnd = (n: number) => Math.random() * n;

export type Weapon = keyof typeof WEAPON_MULT;
export type AgentState = 'roam' | 'loot' | 'fight' | 'flee' | 'hide' | 'down' | 'dead';
export type DeathCause = 'horde' | 'revenge' | 'finished' | 'bleed';
export type Foe = Agent | Zombie;

export class Agent {
  readonly kind = 'survivor' as const;
  scene: OutbreakScene;
  def: Manager;
  index: number;
  name: string;

  hp = 100;
  stamina = 100;
  state: AgentState = 'roam';
  target: Foe | null = null;
  lastAttacker: Agent | null = null;
  kills = 0;            // pvp kills
  zKills = 0;           // walkers put down
  knockdowns = 0;
  deathCause: DeathCause | null = null;
  heat = 0;             // camera interest, bumped by events, decays

  medkits = 0;
  weapon: Weapon = 'fists';

  dest: { x: number; y: number } | null = null;
  destLoot: LootItem | null = null;
  lootUntil = 0;

  nextDecision: number;
  nextAttack = 0;
  stunUntil = 0;
  fleeUntil = 0;
  downUntil = 0;
  finishHits = 0;
  wanderAngle: number;
  facing = 0;   // 0 down, 1 left, 2 right, 3 up
  navX = 0; navY = 0; navAt = 0;
  detourUntil = 0;
  detourAngle = 0;

  // Horror City art hooks
  private walkKey: string;
  private deadKey: string;
  private local: number;

  bodyId: b2BodyId | null;
  x: number;
  y: number;
  sprite: Phaser.GameObjects.Sprite;
  nameText: Phaser.GameObjects.Text;
  hpBg: Phaser.GameObjects.Rectangle;
  hpBar: Phaser.GameObjects.Rectangle;
  stBar: Phaser.GameObjects.Rectangle;

  constructor(scene: OutbreakScene, def: Manager, index: number, x: number, y: number) {
    this.scene = scene;
    this.def = def;
    this.index = index;
    this.name = def.name;
    this.nextDecision = rnd(400);
    this.wanderAngle = rnd(Math.PI * 2);

    const bodyDef = b2DefaultBodyDef();
    bodyDef.type = b2BodyType.b2_dynamicBody;
    bodyDef.position = new b2Vec2(x / SCALE, y / SCALE);
    bodyDef.fixedRotation = true;
    bodyDef.linearDamping = 6;
    this.bodyId = CreateCircle({
      worldId: scene.worldId, bodyDef,
      radius: RADIUS_PX / SCALE, density: 1, friction: 0.1,
    }).bodyId;

    this.x = x; this.y = y;
    this.walkKey = `hc-h${hcSheet(def.hc)}`;
    this.deadKey = `hc-d${hcSheet(def.hc)}`;
    this.local = hcLocal(def.hc);
    this.sprite = scene.add.sprite(x, y, this.walkKey, `c${this.local}-0-1`)
      .setScale(2).setOrigin(0.5, 0.75).setDepth(y);
    this.nameText = scene.add.text(x, y, def.name, {
      fontFamily: 'Menlo, monospace', fontSize: '9px', color: '#e9e5d3',
    }).setOrigin(0.5, 1).setResolution(3).setStroke('#070907', 3).setDepth(3000);
    this.hpBg = scene.add.rectangle(x, y, 22, 3, 0x20291d).setDepth(3000);
    this.hpBar = scene.add.rectangle(x, y, 22, 3, 0x8fe23f).setDepth(3001);
    this.stBar = scene.add.rectangle(x, y, 22, 2, 0xe8b23c).setDepth(3001);
  }

  // ---------- per-frame ----------

  update(dt: number, now: number) {
    if (this.state === 'dead' || !this.bodyId) return;
    this.heat = Math.max(0, this.heat - dt * 1.1);

    const p = b2Body_GetPosition(this.bodyId);
    this.x = p.x * SCALE;
    this.y = p.y * SCALE;
    this.syncVisuals(now);

    if (this.state === 'down') {
      this.updateDown(now);
      return;
    }

    if (now >= this.nextDecision) {
      this.think(now);
      this.nextDecision = now + 180 + rnd(180);
    }

    if (now < this.stunUntil) return;  // knockback owns the body right now

    // catching a breath: hiding heals fastest, quiet travel a little
    if (this.state === 'hide') this.hp = Math.min(75, this.hp + dt * 3);
    else if ((this.state === 'roam' || this.state === 'flee') && this.hp < 55) {
      this.hp = Math.min(55, this.hp + dt * 1.2);
    }

    let vx = 0, vy = 0;
    let sprinting = false;

    if (this.state === 'loot') {
      if (now >= this.lootUntil) this.collectLoot(now);
    } else if (this.state === 'fight') {
      const t = this.validFoe(this.target) ? this.target! : null;
      if (!t) { this.state = 'roam'; }
      else {
        const d = Math.hypot(t.x - this.x, t.y - this.y);
        if (d <= ATTACK_RANGE) this.tryAttack(t, now);
        else {
          let a = Math.atan2(t.y - this.y, t.x - this.x);
          if (now < this.detourUntil) a = this.detourAngle;
          vx = Math.cos(a) * SPEED.run; vy = Math.sin(a) * SPEED.run;
          this.stuckCheck(now, Math.atan2(t.y - this.y, t.x - this.x));
        }
      }
    } else if (this.state === 'flee') {
      let a = this.fleeAngle(now);
      if (now < this.detourUntil) a = this.detourAngle;
      sprinting = this.stamina > 4;
      const spd = sprinting ? SPEED.sprint : SPEED.jog;
      vx = Math.cos(a) * spd; vy = Math.sin(a) * spd;
      this.stuckCheck(now, a);
      if (now > this.fleeUntil && !this.scene.zombiesNear(this.x, this.y, 260).length) {
        this.state = 'roam'; this.dest = null;
      }
    } else if (this.state === 'roam') {
      if (!this.dest) this.pickDestination();
      if (this.dest) {
        const wp = this.routePoint();
        const d = Math.hypot(this.dest.x - this.x, this.dest.y - this.y);
        if (d < 18) {
          if (this.destLoot && !this.destLoot.taken) {
            this.state = 'loot';
            this.lootUntil = now + 1100;
          } else { this.dest = null; this.destLoot = null; }
        } else {
          let a = Math.atan2(wp.y - this.y, wp.x - this.x);
          if (now < this.detourUntil) a = this.detourAngle;
          vx = Math.cos(a) * SPEED.walk; vy = Math.sin(a) * SPEED.walk;
          this.stuckCheck(now, a);
        }
      }
    }
    // hide: stand still

    if (Math.abs(vx) > 2 || Math.abs(vy) > 2) {
      this.facing = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 2 : 1) : (vy > 0 ? 0 : 3);
    }
    b2Body_SetLinearVelocity(this.bodyId, new b2Vec2(vx / SCALE, vy / SCALE));

    if (sprinting) this.stamina = Math.max(0, this.stamina - dt * 14);
    else if (this.state === 'roam' || this.state === 'hide' || this.state === 'loot') {
      this.stamina = Math.min(100, this.stamina + dt * 12);
    }
  }

  // steer to a door first when the path crosses a building wall
  private routePoint(): { x: number; y: number } {
    const d = this.dest!;
    const inP = poiAt(this.x, this.y);
    const destP = poiAt(d.x, d.y);
    if (inP === destP) return d;
    const boundary: Poi = (inP ?? destP)!;
    let best = d, bd = Infinity;
    for (const dp of doorPoints(boundary)) {
      const dist = Math.hypot(dp.x - this.x, dp.y - this.y);
      if (dist < bd) { bd = dist; best = dp; }
    }
    return bd > 20 ? best : d;
  }

  private stuckCheck(now: number, desired: number) {
    if (now - this.navAt < 800) return;
    if (Math.hypot(this.x - this.navX, this.y - this.navY) < 14) {
      this.detourUntil = now + 700;
      this.detourAngle = desired + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
    }
    this.navX = this.x; this.navY = this.y; this.navAt = now;
  }

  private fleeAngle(now: number): number {
    const zeds = this.scene.zombiesNear(this.x, this.y, 280);
    if (zeds.length) {
      let cx = 0, cy = 0;
      for (const z of zeds) { cx += z.x; cy += z.y; }
      cx /= zeds.length; cy /= zeds.length;
      this.wanderAngle = Math.atan2(this.y - cy, this.x - cx);
    } else if (this.lastAttacker && this.lastAttacker.state !== 'dead') {
      this.wanderAngle = Math.atan2(this.y - this.lastAttacker.y, this.x - this.lastAttacker.x);
    }
    return this.wanderAngle + Math.sin(now / 300) * 0.4;
  }

  private updateDown(now: number) {
    // crawl away from the nearest thing that wants to eat you
    const threat = this.scene.nearestThreatTo(this);
    if (threat && this.bodyId) {
      const a = Math.atan2(this.y - threat.y, this.x - threat.x);
      b2Body_SetLinearVelocity(this.bodyId,
        new b2Vec2(Math.cos(a) * SPEED.crawl / SCALE, Math.sin(a) * SPEED.crawl / SCALE));
    }
    if (now >= this.downUntil) {
      const recoverChance = 30 + this.def.lck * 0.3;
      if (rnd(100) < recoverChance) this.recover(now);
      else this.die(null, 'bleed', now);
    }
  }

  private syncVisuals(now: number) {
    this.sprite.x = this.x; this.sprite.y = this.y;
    this.sprite.setDepth(this.y);   // y-sort against props & building fronts
    if (this.state === 'down') {
      // wounded, dragging themselves along (clean dying frames, slow cycle)
      this.sprite.setFrame(`d${this.local}-clean-${(now / 380 | 0) % 2}`);
    } else {
      const moving = this.state !== 'hide' && this.state !== 'loot';
      const f = moving ? [0, 1, 2, 1][(now / 160 | 0) % 4] : 1;
      this.sprite.setFrame(`c${this.local}-${this.facing}-${f}`);
    }
    this.layoutLabels(this.scene.labelScale);
    this.hpBar.fillColor = this.hp > 60 ? 0x8fe23f : this.hp > 30 ? 0xe8b23c : 0xe2422c;
    this.stBar.setVisible(this.stamina < 99);
  }

  // name + bars, counter-scaled against the camera so a wide shot stays legible;
  // ls=1 reproduces the classic layout (name -52, hp -47, st -44, 22px bars)
  layoutLabels(ls: number) {
    const yb = this.y - 38;
    this.nameText.setScale(ls).setPosition(this.x, yb - 14 * ls);
    if (this.state === 'dead') return;
    const w = 22 * ls;
    this.hpBg.setPosition(this.x, yb - 9 * ls);
    this.hpBg.width = w; this.hpBg.height = 3 * ls;
    this.hpBar.width = Math.max(0, w * this.hp / 100);
    this.hpBar.height = 3 * ls;
    this.hpBar.setPosition(this.x - w / 2 + this.hpBar.width / 2, yb - 9 * ls);
    this.stBar.width = Math.max(0, w * this.stamina / 100);
    this.stBar.height = 2 * ls;
    this.stBar.setPosition(this.x - w / 2 + this.stBar.width / 2, yb - 6 * ls);
  }

  // ---------- thinking ----------

  private think(now: number) {
    const zNear = this.scene.zombiesNear(this.x, this.y, 240);
    const nearestZ = zNear[0] ?? null;
    const zDist = nearestZ ? Math.hypot(nearestZ.x - this.x, nearestZ.y - this.y) : Infinity;

    // immediate horde danger: stand and swing, or run
    if (nearestZ && (zDist < 150 || zNear.length >= 3)) {
      const cornered = zDist < 42;
      const canFight = zNear.length <= 2 && this.hp > 40;
      const bold = rnd(100) < this.def.agg * 0.6 + (this.weapon !== 'fists' ? 22 : 0) - zNear.length * 12;
      if (cornered || (canFight && bold)) {
        this.state = 'fight'; this.target = nearestZ;
      } else this.startFlee(now);
      return;
    }

    if (this.state === 'flee') {
      if (now > this.fleeUntil && !zNear.length) { this.state = 'roam'; this.dest = null; }
      return;
    }

    if (this.state === 'fight' && this.target) {
      const t = this.target;
      if (!this.validFoe(t)) { this.state = 'roam'; this.target = null; return; }
      const d = Math.hypot(t.x - this.x, t.y - this.y);
      if (t.kind === 'zombie') {
        // don't stand and trade while the rest of the horde converges on the noise
        if (zNear.length >= 3 && zDist >= 42) { this.startFlee(now); return; }
        if (d > 200) { this.state = 'roam'; this.target = null; this.dest = null; }
      } else {
        // pvp: give up on runners, save your own skin, mercy from the gentle
        if (d > 220) { this.state = 'roam'; this.target = null; return; }
        if (this.hp < 35 && rnd(100) < this.def.cwd) { this.startFlee(now); return; }
        if (t.state === 'down' && this.def.agg < 50 && Math.random() < 0.6) {
          this.state = 'roam'; this.target = null;
        }
      }
      return;
    }

    // patch up when it's quiet
    if (this.hp < 50 && this.medkits > 0) { this.useMedkit(now); return; }

    // pvp is rare and personal: grace period first, then grudges
    const pvpRamp = Math.min(1, now / 90000);
    const grudge = (this.lastAttacker && this.lastAttacker.state !== 'dead' &&
                    this.lastAttacker.state !== 'down') ? this.lastAttacker : null;
    if (grudge && Math.hypot(grudge.x - this.x, grudge.y - this.y) < 300 &&
        rnd(100) < (8 + this.def.agg * 0.1) * pvpRamp) {
      this.state = 'fight'; this.target = grudge;
      return;
    }
    // ...then loot disputes and the occasional cold-blooded ambush
    const rival = this.scene.nearestSurvivor(this, 120);
    if (rival && !zNear.length) {
      const contesting = !!this.destLoot && rival.destLoot === this.destLoot;
      const p = (contesting ? 6 : 0.5) * (this.def.agg / 100) * this.scene.escalation() * pvpRamp;
      if (rnd(100) < p) {
        this.state = 'fight'; this.target = rival;
        this.heat += 2;
        return;
      }
    }

    // hole up when hurt, cowardly, and indoors
    if (this.state === 'hide') {
      if (this.hp >= 72 || zNear.length) { this.state = 'roam'; this.dest = null; }
      return;
    }
    if (this.hp < 55 && this.def.cwd > 55 && poiAt(this.x, this.y) && !zNear.length) {
      this.state = 'hide';
      if (this.bodyId) b2Body_SetLinearVelocity(this.bodyId, new b2Vec2(0, 0));
      return;
    }

    if (this.state === 'roam' && this.destLoot?.taken) { this.dest = null; this.destLoot = null; }
  }

  private validFoe(f: Foe | null): boolean {
    return !!f && f !== (this as unknown as Foe) && f.state !== 'dead';
  }

  private startFlee(now: number) {
    this.state = 'flee';
    this.target = null;
    this.dest = null;
    this.destLoot = null;
    this.fleeUntil = now + 2000 + rnd(2000);
  }

  // nobody lingers over a fresh body — everyone knows what it turns into
  backAwayFrom(x: number, y: number, now: number) {
    if (this.state === 'dead' || this.state === 'down') return;
    this.state = 'flee';
    this.target = null;
    this.dest = null;
    this.destLoot = null;
    this.wanderAngle = Math.atan2(this.y - y, this.x - x);
    this.fleeUntil = now + 2600 + rnd(1400);
  }

  // ---------- scavenging ----------

  private pickDestination() {
    const items = this.scene.availableLoot();
    if (!items.length) {
      const p = this.scene.randomPoi();
      this.dest = { x: p.x + rnd(60) - 30, y: p.y + rnd(40) - 20 };
      this.destLoot = null;
      return;
    }
    const need = (t: LootItem['type']) => {
      switch (t) {
        case 'medkit': return this.hp < 60 ? 3 : this.medkits === 0 ? 1.6 : 0.4;
        case 'snack': return this.hp < 80 ? 1.2 : 0.5;
        case 'bat': return this.weapon === 'fists' ? 1.5 : 0.1;
        case 'machete': return this.weapon !== 'machete' ? 1.8 : 0;
      }
    };
    const scored = items
      .map(L => ({ L, s: need(L.type) / (100 + Math.hypot(L.x - this.x, L.y - this.y)) }))
      .sort((a, b) => b.s - a.s);
    const top = scored.slice(0, 3);
    const pickItem = top[rnd(top.length) | 0].L;
    this.dest = { x: pickItem.x, y: pickItem.y };
    this.destLoot = pickItem;
  }

  private collectLoot(now: number) {
    const L = this.destLoot;
    this.state = 'roam';
    this.dest = null;
    this.destLoot = null;
    if (!L || L.taken) return;
    L.taken = true;
    L.sprite?.destroy();
    switch (L.type) {
      case 'snack': this.hp = Math.min(100, this.hp + 14); break;
      case 'medkit':
        if (this.medkits < 2) this.medkits++;
        else this.hp = Math.min(100, this.hp + 10);
        break;
      case 'bat': if (this.weapon === 'fists') this.weapon = 'bat'; break;
      case 'machete': this.weapon = 'machete'; break;
    }
    this.scene.emitNoise(this.x, this.y, 110, now);
    this.scene.onLoot(this, L);
  }

  private useMedkit(now: number) {
    this.medkits--;
    this.hp = Math.min(100, this.hp + 45);
    this.scene.emitNoise(this.x, this.y, 70, now);
    this.scene.onMedkit(this);
  }

  // ---------- combat ----------

  private tryAttack(t: Foe, now: number) {
    if (now < this.nextAttack || !this.bodyId) return;
    const pace = Math.max(0.7, Math.min(1.6, this.scene.escalation()));
    this.nextAttack = now + (700 + rnd(400)) / pace;

    // lunge at them
    const a = Math.atan2(t.y - this.y, t.x - this.x);
    b2Body_ApplyLinearImpulseToCenter(this.bodyId,
      new b2Vec2(Math.cos(a) * KNOCKBACK.lunge, Math.sin(a) * KNOCKBACK.lunge), true);

    this.scene.emitNoise(this.x, this.y, 380, now);  // fighting rings the dinner bell

    // lucky survivors slip the punch (walkers don't dodge)
    if (t.kind === 'survivor' && t.state !== 'down' && rnd(100) < t.def.lck * 0.18) return;

    const crit = rnd(100) < 4 + this.def.lck * 0.12;
    const dmg = (7 + rnd(6)) * WEAPON_MULT[this.weapon] * (crit ? 2 : 1);
    t.takeHit(this, dmg, crit, now);
  }

  takeHit(from: Foe, dmg: number, crit: boolean, now: number) {
    if (this.state === 'dead' || this.scene.ended) return;  // corpses don't get deader
    if (from.kind === 'survivor') this.lastAttacker = from;
    this.scene.noteDamage(now);
    this.heat += 2.5;
    if (from.kind === 'survivor') from.heat += 2;

    if (this.bodyId) {
      const a = Math.atan2(this.y - from.y, this.x - from.x);
      const k = crit ? KNOCKBACK.crit : KNOCKBACK.hit;
      b2Body_ApplyLinearImpulseToCenter(this.bodyId,
        new b2Vec2(Math.cos(a) * k, Math.sin(a) * k), true);
    }
    // bites barely stagger (else two alternating walkers perma-stun a survivor)
    this.stunUntil = now + (from.kind === 'zombie' ? 60 : crit ? 300 : 180);

    this.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
    this.scene.time.delayedCall(70, () => {
      if (this.state !== 'dead') this.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    });
    this.scene.spawnBlood(this.x, this.y, crit ? 14 : 7, false);
    if (crit) this.scene.cameras.main.shake(120, 0.004);
    if (from.kind === 'zombie') this.scene.sfx.bite(this.scene.sfxGain(this.x, this.y));
    else this.scene.sfx.hit(from.weapon, this.scene.sfxGain(this.x, this.y));

    if (this.state === 'down') {
      if (--this.finishHits <= 0) {
        const cause: DeathCause =
          from.kind === 'zombie' ? (from.named ? 'revenge' : 'horde') : 'finished';
        this.die(from, cause, now);
      }
      return;
    }

    this.hp -= dmg;
    if (this.hp <= 0) {
      this.knockdown(from, now);
    } else {
      // still standing — sustained hurt is what the broadcast cuts away for
      this.scene.attention.noteHit(this, from, dmg, now);
      if (this.state !== 'fight' && this.state !== 'flee') {
        // provoked: fight back or bolt, personality decides
        if (rnd(100) < 100 - this.def.cwd) { this.state = 'fight'; this.target = from; }
        else this.startFlee(now);
      }
    }
  }

  private knockdown(from: Foe, now: number) {
    this.hp = 0;
    this.state = 'down';
    this.target = null;
    this.finishHits = from.kind === 'survivor' ? 3 : 2;   // killing a friend takes commitment
    this.downUntil = now + 6000 + rnd(6000);
    this.sprite.setTexture(this.deadKey, `d${this.local}-clean-0`).setOrigin(0.5, 0.55);
    this.sprite.rotation = 0;
    this.heat += 9;
    if (from.kind === 'survivor') from.knockdowns++;
    this.scene.onKnockdown(this, from);
  }

  private recover(now: number) {
    this.hp = 20 + this.def.lck * 0.2;
    this.state = 'flee';
    this.fleeUntil = now + 2500;
    this.sprite.setTexture(this.walkKey, `c${this.local}-0-1`).setOrigin(0.5, 0.75);
    this.heat += 4;
    this.scene.onRecover(this);
  }

  die(by: Foe | null, cause: DeathCause, now: number) {
    this.state = 'dead';
    this.deathCause = cause;
    this.target = null;
    this.heat += 14;
    if (this.bodyId) this.scene.releaseBody(this.bodyId);
    this.bodyId = null;

    // the corpse: bleed-outs stay clean, everything else is a mess
    this.sprite.setTexture(this.deadKey,
      `d${this.local}-${cause === 'bleed' ? 'clean' : 'gory'}-2`)
      .setOrigin(0.5, 0.55).setDepth(-6);
    this.sprite.rotation = 0;
    this.sprite.clearTint();
    this.nameText.setText('☠ ' + this.name).setAlpha(0.55).setColor('#8fa084');
    this.hpBg.setVisible(false);
    this.hpBar.setVisible(false);
    this.stBar.setVisible(false);
    this.scene.spawnBlood(this.x, this.y, 20, true);
    if (by && by.kind === 'survivor') { by.kills++; by.backAwayFrom(this.x, this.y, now); }
    if (by && by.kind === 'zombie') by.revengeKills++;
    this.scene.onDeath(this, by, cause);
  }

  // light background hint for the tracker rail: red = trouble, yellow = running,
  // green = looting, blue = hiding; roaming stays neutral
  railTint(): string {
    switch (this.state) {
      case 'fight': return 'rgba(226,66,44,.22)';
      case 'down': return 'rgba(226,66,44,.48)';
      case 'flee': return 'rgba(232,178,60,.22)';
      case 'loot': return 'rgba(143,226,63,.16)';
      case 'hide': return 'rgba(109,179,217,.20)';
      default: return '';
    }
  }
}
