import Phaser from 'phaser';
import {
  CreateCircle, b2DefaultBodyDef, b2BodyType, b2Vec2, b2BodyId,
  b2Body_GetPosition, b2Body_SetLinearVelocity, b2Body_ApplyLinearImpulseToCenter,
} from 'phaser-box2d/dist/PhaserBox2D.js';
import type { OutbreakScene } from '../scenes/OutbreakScene';
import type { Agent } from './Agent';
import { MAP_W, MAP_H } from '../world/town';
import { MANAGERS } from '../data/managers';
import { hcSheet, hcLocal, walkerSkin } from '../hcSprites';

const SCALE = 32;
const RADIUS_PX = 7;
const BITE_RANGE = 22;

const rnd = (n: number) => Math.random() * n;

export interface NamedZombie { index: number; name: string }

// The horde. Generic walkers are slow but relentless; risen managers (named)
// are faster, tougher, and hold the camera — they hunt their former friends.
export class Zombie {
  readonly kind = 'zombie' as const;
  scene: OutbreakScene;
  named: NamedZombie | null;

  state: 'wander' | 'dead' = 'wander';
  hp: number;
  chaseSpeed: number;
  sight: number;
  revengeKills = 0;

  target: Agent | null = null;
  noiseX: number | null = null;
  noiseY: number | null = null;

  nextThink: number;
  nextAttack = 0;
  stunUntil = 0;
  wanderAngle: number;
  facing = 0;   // 0 down, 1 left, 2 right, 3 up
  nextWander = 0;
  navX = 0; navY = 0; navAt = 0;
  detourUntil = 0;
  detourAngle = 0;
  private local: number;

  bodyId: b2BodyId | null;
  x: number;
  y: number;
  sprite: Phaser.GameObjects.Sprite;
  nameText: Phaser.GameObjects.Text | null = null;

  constructor(scene: OutbreakScene, x: number, y: number, named: NamedZombie | null = null) {
    this.scene = scene;
    this.named = named;
    this.hp = named ? 70 : 40;
    this.chaseSpeed = named ? 76 : 64;
    this.sight = named ? 240 : 180;
    this.nextThink = rnd(400);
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
    // risen managers wear their own zombie design; walkers draw from the pool
    let key: string;
    if (named) {
      const hc = MANAGERS[named.index].hc;
      key = `hc-za${hcSheet(hc)}`;
      this.local = hcLocal(hc);
    } else {
      const skin = walkerSkin();
      key = skin.key;
      this.local = skin.local;
    }
    this.sprite = scene.add.sprite(x, y, key, `c${this.local}-0-1`)
      .setScale(2).setOrigin(0.5, 0.75).setDepth(y);
    if (named) {
      this.nameText = scene.add.text(x, y, '☠ ' + named.name, {
        fontFamily: 'Menlo, monospace', fontSize: '9px', color: '#e2422c',
      }).setOrigin(0.5, 1).setResolution(3).setStroke('#070907', 3).setDepth(3000);
    }
  }

  // named-walker tag counter-scaled against the zoom, same scheme as Agent labels
  layoutLabel(ls: number) {
    this.nameText?.setScale(ls).setPosition(this.x, this.y - 38 - 12 * ls);
  }

  update(dt: number, now: number) {
    if (this.state === 'dead' || !this.bodyId) return;

    const p = b2Body_GetPosition(this.bodyId);
    this.x = p.x * SCALE;
    this.y = p.y * SCALE;
    this.sprite.x = this.x; this.sprite.y = this.y;
    this.sprite.setDepth(this.y);
    this.sprite.setFrame(`c${this.local}-${this.facing}-${[0, 1, 2, 1][(now / 240 | 0) % 4]}`);
    this.layoutLabel(this.scene.labelScale);

    if (now >= this.nextThink) {
      this.think(now);
      this.nextThink = now + 260 + rnd(240);
    }
    if (now < this.stunUntil) return;

    let vx = 0, vy = 0;
    if (this.scene.ended) this.target = null;  // the show is over, shamble in peace
    if (this.target) {
      const t = this.target;
      const d = Math.hypot(t.x - this.x, t.y - this.y);
      if (d <= BITE_RANGE) {
        this.bite(t, now);
      } else {
        let a = Math.atan2(t.y - this.y, t.x - this.x);
        if (now < this.detourUntil) a = this.detourAngle;
        vx = Math.cos(a) * this.chaseSpeed;
        vy = Math.sin(a) * this.chaseSpeed;
        this.stuckCheck(now, Math.atan2(t.y - this.y, t.x - this.x));
      }
    } else if (this.noiseX !== null && this.noiseY !== null) {
      const d = Math.hypot(this.noiseX - this.x, this.noiseY - this.y);
      if (d < 24) { this.noiseX = this.noiseY = null; }
      else {
        let a = Math.atan2(this.noiseY - this.y, this.noiseX - this.x);
        if (now < this.detourUntil) a = this.detourAngle;
        vx = Math.cos(a) * this.chaseSpeed * 0.8;
        vy = Math.sin(a) * this.chaseSpeed * 0.8;
        this.stuckCheck(now, a);
      }
    } else {
      if (now >= this.nextWander) {
        this.wanderAngle += rnd(2.6) - 1.3;
        this.nextWander = now + 900 + rnd(1500);
        // encroachment: the horde slowly squeezes toward the middle of town
        if (Math.random() < this.scene.encroach()) {
          this.wanderAngle = Math.atan2(MAP_H / 2 - this.y, MAP_W / 2 - this.x) + rnd(1.2) - 0.6;
        }
      }
      vx = Math.cos(this.wanderAngle) * 26;
      vy = Math.sin(this.wanderAngle) * 26;
    }
    if (Math.abs(vx) > 2 || Math.abs(vy) > 2) {
      this.facing = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 2 : 1) : (vy > 0 ? 0 : 3);
    }
    b2Body_SetLinearVelocity(this.bodyId, new b2Vec2(vx / SCALE, vy / SCALE));
  }

  private stuckCheck(now: number, desired: number) {
    if (now - this.navAt < 900) return;
    if (Math.hypot(this.x - this.navX, this.y - this.navY) < 12) {
      this.detourUntil = now + 700;
      this.detourAngle = desired + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
    }
    this.navX = this.x; this.navY = this.y; this.navAt = now;
  }

  private think(now: number) {
    if (this.target && this.target.state === 'dead') this.target = null;
    if (this.target &&
        Math.hypot(this.target.x - this.x, this.target.y - this.y) > 420) this.target = null;

    if (!this.target) {
      // blackout: the dark favors the dead — they sense you from farther away
      const range = this.scene.sirenOn ? 1e5
        : this.sight * (this.scene.blackoutOn ? 1.6 : 1);
      const s = this.scene.nearestSurvivorTo(this.x, this.y, range);
      if (s) { this.target = s; return; }
      const n = this.scene.noiseFor(this.x, this.y, now);
      if (n) { this.noiseX = n.x; this.noiseY = n.y; }
    }
  }

  private bite(t: Agent, now: number) {
    if (now < this.nextAttack || !this.bodyId) return;
    this.nextAttack = now + 750 + rnd(350);
    const a = Math.atan2(t.y - this.y, t.x - this.x);
    b2Body_ApplyLinearImpulseToCenter(this.bodyId,
      new b2Vec2(Math.cos(a) * 0.2, Math.sin(a) * 0.2), true);
    // lucky survivors slip the grab
    if (t.state !== 'down' && rnd(100) < t.def.lck * 0.15) return;
    const dmg = (7 + rnd(6)) * (this.named ? 1.35 : 1) * this.scene.biteRamp();
    t.takeHit(this, dmg, false, now);
  }

  takeHit(from: Agent, dmg: number, crit: boolean, now: number) {
    if (this.state === 'dead' || !this.bodyId) return;
    const a = Math.atan2(this.y - from.y, this.x - from.x);
    const k = crit ? 1.0 : 0.55;
    b2Body_ApplyLinearImpulseToCenter(this.bodyId,
      new b2Vec2(Math.cos(a) * k, Math.sin(a) * k), true);
    this.stunUntil = now + 160;   // short: hitting a walker doesn't stun-lock it

    this.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
    this.scene.time.delayedCall(70, () => {
      if (this.state !== 'dead') this.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    });
    this.scene.spawnBlood(this.x, this.y, 6, false);
    this.scene.sfx.hit(from.weapon, this.scene.sfxGain(this.x, this.y));
    this.scene.noteDamage(now);

    this.hp -= dmg;
    if (this.hp <= 0) this.die(from);
    else if (!this.target) this.target = from;  // you have its attention now
  }

  private die(by: Agent) {
    this.state = 'dead';
    this.target = null;
    if (this.bodyId) this.scene.releaseBody(this.bodyId);
    this.bodyId = null;

    this.sprite.rotation = (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
    this.sprite.setTintMode(Phaser.TintModes.MULTIPLY).setTint(0x4a5443).setDepth(-6);
    this.nameText?.setAlpha(0.4);
    this.scene.spawnBlood(this.x, this.y, 12, true);
    this.scene.onZombieKilled(this, by);
  }
}
