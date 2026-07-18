import Phaser from 'phaser';
import {
  CreateCircle, b2DefaultBodyDef, b2BodyType, b2Vec2, b2BodyId,
  b2Body_GetPosition, b2Body_SetLinearVelocity, b2Body_ApplyLinearImpulseToCenter,
} from 'phaser-box2d/dist/PhaserBox2D.js';
import type { Manager } from '../data/managers';
import type { ArenaScene } from '../scenes/ArenaScene';

export const SCALE = 32;            // px per Box2D meter
const RADIUS_PX = 7;
// hunt must outpace flee or endgame chases never resolve
const SPEED = { roam: 55, hunt: 92, flee: 84, crawl: 18 };    // px/s
const ATTACK_RANGE = 26;
const KNOCKBACK = { hit: 0.5, crit: 1.0, lunge: 0.22 };       // impulses (kg·m/s)

const rnd = (n: number) => Math.random() * n;

export type AgentState = 'roam' | 'hunt' | 'flee' | 'down' | 'dead';
export type DeathCause = 'finished' | 'bleed';

export class Agent {
  scene: ArenaScene;
  def: Manager;
  index: number;
  name: string;

  hp = 100;
  state: AgentState = 'roam';
  target: Agent | null = null;
  lastAttacker: Agent | null = null;
  kills = 0;
  knockdowns = 0;
  deathCause: DeathCause | null = null;

  nextDecision: number;
  nextAttack = 0;
  stunUntil = 0;
  fleeUntil = 0;
  downUntil = 0;
  finishHits = 0;
  wanderAngle: number;
  nextWander = 0;
  downTilt = 0;

  bodyId: b2BodyId | null;
  x: number;
  y: number;
  sprite: Phaser.GameObjects.Sprite;
  nameText: Phaser.GameObjects.Text;
  hpBg: Phaser.GameObjects.Rectangle;
  hpBar: Phaser.GameObjects.Rectangle;

  constructor(scene: ArenaScene, def: Manager, index: number, x: number, y: number) {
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
    this.sprite = scene.add.sprite(x, y, `mgr-${index}`, 'f0')
      .setScale(2).setOrigin(0.5, 0.62).setDepth(10);
    this.nameText = scene.add.text(x, y, def.name, {
      fontFamily: 'Menlo, monospace', fontSize: '9px', color: '#e9e5d3',
    }).setOrigin(0.5, 1).setResolution(3).setStroke('#070907', 3).setDepth(20);
    this.hpBg = scene.add.rectangle(x, y, 22, 3, 0x20291d).setDepth(20);
    this.hpBar = scene.add.rectangle(x, y, 22, 3, 0x8fe23f).setDepth(21);
  }

  // ---------- per-frame ----------

  update(dt: number, now: number) {
    if (this.state === 'dead' || !this.bodyId) return;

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
      this.nextDecision = now + 150 + rnd(150);
    }

    if (now < this.stunUntil) return;  // knockback owns the body right now

    // lick wounds while out of combat so the hurt rejoin instead of cowering forever
    if ((this.state === 'roam' || this.state === 'flee') && this.hp < 60) {
      this.hp = Math.min(60, this.hp + dt * 2);
    }

    let vx = 0, vy = 0;
    const t = this.validTarget() ? this.target : null;
    if (this.state === 'hunt' && t) {
      const d = Math.hypot(t.x - this.x, t.y - this.y);
      if (d <= ATTACK_RANGE) {
        this.tryAttack(t, now);
      } else {
        const a = Math.atan2(t.y - this.y, t.x - this.x);
        vx = Math.cos(a) * SPEED.hunt; vy = Math.sin(a) * SPEED.hunt;
      }
    } else if (this.state === 'flee') {
      if (now > this.fleeUntil) { this.state = 'roam'; }
      const threat = this.scene.nearestOther(this, false);
      if (threat) {
        const a = Math.atan2(this.y - threat.y, this.x - threat.x) + Math.sin(now / 300) * 0.5;
        vx = Math.cos(a) * SPEED.flee; vy = Math.sin(a) * SPEED.flee;
      }
    } else {
      // roam
      if (now >= this.nextWander) {
        this.wanderAngle += rnd(2.4) - 1.2;
        this.nextWander = now + 700 + rnd(1300);
      }
      // steer back toward the middle when hugging a wall
      const cx = this.scene.scale.width / 2, cy = this.scene.scale.height / 2;
      if (this.x < 70 || this.x > cx * 2 - 70 || this.y < 70 || this.y > cy * 2 - 70) {
        this.wanderAngle = Math.atan2(cy - this.y, cx - this.x) + rnd(0.8) - 0.4;
      }
      vx = Math.cos(this.wanderAngle) * SPEED.roam;
      vy = Math.sin(this.wanderAngle) * SPEED.roam;
    }
    b2Body_SetLinearVelocity(this.bodyId, new b2Vec2(vx / SCALE, vy / SCALE));
  }

  private updateDown(now: number) {
    // crawl away from the nearest upright agent
    const threat = this.scene.nearestOther(this, false);
    if (threat && this.bodyId) {
      const a = Math.atan2(this.y - threat.y, this.x - threat.x);
      b2Body_SetLinearVelocity(this.bodyId,
        new b2Vec2(Math.cos(a) * SPEED.crawl / SCALE, Math.sin(a) * SPEED.crawl / SCALE));
    }
    this.sprite.rotation = this.downTilt + Math.sin(now / 120) * 0.07;  // crawl wiggle
    if (now >= this.downUntil) {
      const recoverChance = 18 + this.def.lck * 0.3;
      if (rnd(100) < recoverChance) this.recover(now);
      else this.die(null, 'bleed', now);
    }
  }

  private syncVisuals(now: number) {
    this.sprite.x = this.x; this.sprite.y = this.y;
    const moving = this.state !== 'down';
    this.sprite.setFrame(moving && ((now / 180 | 0) % 2) ? 'f1' : 'f0');
    this.nameText.setPosition(this.x, this.y - 26);
    this.hpBg.setPosition(this.x, this.y - 22);
    this.hpBar.setPosition(this.x - 11 + (11 * this.hp / 100), this.y - 22);
    this.hpBar.width = Math.max(0, 22 * this.hp / 100);
    this.hpBar.fillColor = this.hp > 60 ? 0x8fe23f : this.hp > 30 ? 0xe8b23c : 0xe2422c;
  }

  // ---------- thinking ----------

  private think(now: number) {
    const others = this.scene.livingOthers(this);
    if (!others.length) { this.state = 'roam'; return; }

    // panic: hurt + cowardly => run
    if (this.hp < 40 && this.state !== 'flee' &&
        rnd(100) < this.def.cwd * (this.scene.inFrenzy() ? 0.15 : 1)) {
      this.startFlee(now);
      return;
    }

    // frenzy overrides caution — everyone finds someone to swing at
    if (this.scene.inFrenzy() && this.state !== 'hunt' && Math.random() < 0.5) {
      this.state = 'hunt';
      this.target = this.scene.nearestOther(this, true);
      return;
    }

    const grudge = (this.lastAttacker && this.lastAttacker.state !== 'dead') ? this.lastAttacker : null;

    if (this.state === 'hunt') {
      if (!this.validTarget()) this.target = grudge || this.scene.nearestOther(this, true);
      // mercy: gentle souls wander off instead of finishing a downed manager
      if (this.target && this.target.state === 'down' && this.def.agg < 40 && Math.random() < 0.5) {
        this.target = null;
        this.state = 'roam';
      }
    } else if (this.state === 'roam') {
      const p = (this.def.agg / 100) * 0.4 * this.scene.escalation() + (grudge ? 0.35 : 0);
      if (Math.random() < p) {
        this.state = 'hunt';
        this.target = grudge || this.scene.nearestOther(this, true);
      }
    }
  }

  private validTarget(): boolean {
    return !!this.target && this.target !== this && this.target.state !== 'dead';
  }

  private startFlee(now: number) {
    this.state = 'flee';
    this.target = null;
    this.fleeUntil = now + 2000 + rnd(2000);
  }

  // ---------- combat ----------

  private tryAttack(t: Agent, now: number) {
    if (now < this.nextAttack || !this.bodyId) return;
    this.nextAttack = now + (850 + rnd(550)) / this.scene.escalation();

    // lunge at them
    const a = Math.atan2(t.y - this.y, t.x - this.x);
    b2Body_ApplyLinearImpulseToCenter(this.bodyId,
      new b2Vec2(Math.cos(a) * KNOCKBACK.lunge, Math.sin(a) * KNOCKBACK.lunge), true);

    // lucky targets slip the punch
    if (t.state !== 'down' && rnd(100) < t.def.lck * 0.18) return;

    const crit = rnd(100) < 4 + this.def.lck * 0.12;
    const dmg = (7 + rnd(7)) * (crit ? 2 : 1);
    t.takeHit(this, dmg, crit, now);
  }

  takeHit(from: Agent, dmg: number, crit: boolean, now: number) {
    this.lastAttacker = from;
    this.scene.noteDamage(now);

    if (this.bodyId) {
      const a = Math.atan2(this.y - from.y, this.x - from.x);
      const k = crit ? KNOCKBACK.crit : KNOCKBACK.hit;
      b2Body_ApplyLinearImpulseToCenter(this.bodyId,
        new b2Vec2(Math.cos(a) * k, Math.sin(a) * k), true);
    }
    this.stunUntil = now + (crit ? 300 : 180);

    this.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
    this.scene.time.delayedCall(70, () => {
      if (this.state !== 'dead') this.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    });
    this.scene.spawnBlood(this.x, this.y, crit ? 14 : 7, false);
    if (crit) this.scene.cameras.main.shake(120, 0.004);

    if (this.state === 'down') {
      if (--this.finishHits <= 0) this.die(from, 'finished', now);
      return;
    }

    this.hp -= dmg;
    if (this.hp <= 0) {
      this.knockdown(from, now);
    } else if (this.state === 'roam') {
      // provoked: fight back or bolt, personality decides
      if (rnd(100) < 100 - this.def.cwd) { this.state = 'hunt'; this.target = from; }
      else this.startFlee(now);
    }
  }

  private knockdown(from: Agent, now: number) {
    this.hp = 0;
    this.state = 'down';
    this.target = null;
    this.finishHits = 2;
    this.downUntil = now + 6000 + rnd(6000);
    this.downTilt = (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
    this.sprite.rotation = this.downTilt;
    from.knockdowns++;
    this.scene.onKnockdown(this, from);
  }

  private recover(now: number) {
    this.hp = 20 + this.def.lck * 0.2;
    this.state = 'flee';
    this.fleeUntil = now + 2500;
    this.sprite.rotation = 0;
    this.scene.onRecover(this);
  }

  private die(by: Agent | null, cause: DeathCause, now: number) {
    this.state = 'dead';
    this.deathCause = cause;
    this.target = null;
    if (this.bodyId) this.scene.releaseBody(this.bodyId);
    this.bodyId = null;

    this.sprite.rotation = this.downTilt || Math.PI / 2;
    this.sprite.setTintMode(Phaser.TintModes.MULTIPLY).setTint(0x667061).setDepth(2);
    this.nameText.setText('☠ ' + this.name).setAlpha(0.55).setColor('#8fa084');
    this.hpBg.setVisible(false);
    this.hpBar.setVisible(false);
    this.scene.spawnBlood(this.x, this.y, 20, true);
    if (by) by.kills++;
    this.scene.onDeath(this, by, cause);
  }
}
