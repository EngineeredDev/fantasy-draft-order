import Phaser from 'phaser';
import {
  CreateWorld, CreateBoxPolygon, b2DefaultWorldDef, b2World_Step, b2DestroyWorld,
  b2DestroyBody, b2Vec2, b2BodyType, b2WorldId, b2BodyId,
} from 'phaser-box2d/dist/PhaserBox2D.js';
import { MANAGERS } from '../data/managers';
import { bakeManagerTextures } from '../sprites';
import { Agent, SCALE, type DeathCause } from '../agents/Agent';

const W = 960, H = 540;
const WALL = 16;                       // arena inset
const FIXED_DT = 1 / 60;
const STALL_MS = 18000;                // no damage for this long => frenzy

const DOWN_VERBS = ['decked', 'flattened', 'clobbered', 'sucker-punched', 'dropped'];
const FINISH_VERBS = ['finished off', 'put down', 'curb-stomped', 'showed no mercy to'];
const pick = (a: string[]) => a[Math.random() * a.length | 0];

export class ArenaScene extends Phaser.Scene {
  worldId!: b2WorldId;
  agents!: Agent[];
  deadBodies!: b2BodyId[];
  crates!: number[][];
  decals!: Phaser.GameObjects.RenderTexture;
  bloodEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  feedEl!: HTMLElement;

  simNow = 0;
  phAcc = 0;
  speedMult = 1;
  lastDamage = 0;
  frenzyUntil = 0;
  lastFrenzyMsg = 0;
  ended = false;
  elimOrder: Agent[] = [];

  constructor() { super('arena'); }

  create() {
    bakeManagerTextures(this, MANAGERS);
    this.buildGround();

    const worldDef = b2DefaultWorldDef();
    worldDef.gravity = new b2Vec2(0, 0);
    this.worldId = CreateWorld({ worldDef }).worldId;
    this.deadBodies = [];
    this.buildWallsAndCrates();

    // blood: particles for spray, a render texture for permanent decals
    if (!this.textures.exists('blood-px')) {
      const cv = document.createElement('canvas');
      cv.width = 3; cv.height = 3;
      const g = cv.getContext('2d')!;
      g.fillStyle = '#a01f14'; g.fillRect(0, 0, 3, 3);
      this.textures.addCanvas('blood-px', cv);
    }
    this.decals = this.add.renderTexture(W / 2, H / 2, W, H).setDepth(1);
    this.bloodEmitter = this.add.particles(0, 0, 'blood-px', {
      speed: { min: 30, max: 130 }, lifespan: { min: 250, max: 500 },
      scale: { start: 1, end: 0 }, emitting: false,
    }).setDepth(15);

    // agents in a spawn ring
    this.agents = MANAGERS.map((def, i) => {
      const a = (i / MANAGERS.length) * Math.PI * 2;
      const x = W / 2 + Math.cos(a) * 220 + Phaser.Math.Between(-18, 18);
      const y = H / 2 + Math.sin(a) * 190 + Phaser.Math.Between(-14, 14);
      return new Agent(this, def, i, x, y);
    });

    this.simNow = 0;
    this.phAcc = 0;
    this.speedMult = 1;
    this.lastDamage = 0;
    this.frenzyUntil = 0;
    this.ended = false;
    this.elimOrder = [];

    this.feedEl = document.getElementById('feed')!;
    this.feedEl.innerHTML = '';
    document.getElementById('banner')!.style.display = 'none';
    document.getElementById('order')!.style.display = 'none';
    this.updateAliveCounter();

    const kb = this.input.keyboard!;
    kb.on('keydown-ONE', () => this.setSpeed(1));
    kb.on('keydown-TWO', () => this.setSpeed(2));
    kb.on('keydown-THREE', () => this.setSpeed(4));
    kb.on('keydown-R', () => this.scene.restart());
    this.events.once('shutdown', () => { b2DestroyWorld(this.worldId); });

    this.feed('THE OUTBREAK BEGINS — 14 managers enter, one takes pick №1', 'event');
  }

  buildGround() {
    const g = this.add.graphics().setDepth(0);
    g.fillStyle(0x131a10).fillRect(0, 0, W, H);
    for (let i = 0; i < 700; i++) {
      g.fillStyle([0x1a2415, 0x0e130b, 0x18220f][Math.random() * 3 | 0]);
      g.fillRect(Math.random() * W | 0, Math.random() * H | 0, 3, 3);
    }
    g.lineStyle(4, 0x2a3626).strokeRect(WALL, WALL, W - WALL * 2, H - WALL * 2);
  }

  buildWallsAndCrates() {
    const walls = [
      [W / 2, WALL / 2, W / 2, WALL / 2], [W / 2, H - WALL / 2, W / 2, WALL / 2],
      [WALL / 2, H / 2, WALL / 2, H / 2], [W - WALL / 2, H / 2, WALL / 2, H / 2],
    ];
    this.crates = [[300, 190, 34, 26], [660, 360, 42, 26], [480, 130, 28, 28], [210, 400, 30, 22], [740, 150, 30, 24]];
    for (const [x, y, hx, hy] of walls.concat(this.crates)) {
      CreateBoxPolygon({
        worldId: this.worldId, type: b2BodyType.b2_staticBody,
        position: new b2Vec2(x / SCALE, y / SCALE),
        size: new b2Vec2(hx / SCALE, hy / SCALE), friction: 0.1,
      });
    }
    for (const [x, y, hx, hy] of this.crates) {
      this.add.rectangle(x, y, hx * 2, hy * 2, 0x232b21).setStrokeStyle(2, 0x2e3a29).setDepth(3);
    }
  }

  // ---------- main loop ----------

  update(_: number, deltaMs: number) {
    const dt = Math.min(deltaMs, 50) / 1000 * this.speedMult;
    this.simNow += dt * 1000;

    if (!this.ended && this.simNow - this.lastDamage > STALL_MS) {
      this.frenzyUntil = this.simNow + 6000;
      this.lastDamage = this.simNow;
      if (this.simNow - this.lastFrenzyMsg > 30000) {
        this.feed('⚡ THE HORDE HOWLS NEARBY — EVERYONE PANICS', 'event');
        this.lastFrenzyMsg = this.simNow;
      }
    }
    const t = this.simNow / 1000 | 0;
    document.getElementById('clock')!.textContent =
      `${t / 60 | 0}:${String(t % 60).padStart(2, '0')}`;

    for (const a of this.agents) a.update(dt, this.simNow);

    for (const id of this.deadBodies) b2DestroyBody(id);
    this.deadBodies.length = 0;

    this.phAcc = Math.min(this.phAcc + dt, FIXED_DT * 8);
    while (this.phAcc >= FIXED_DT) {
      b2World_Step(this.worldId, FIXED_DT, 4);
      this.phAcc -= FIXED_DT;
    }
  }

  // ---------- queries used by agents ----------

  livingOthers(me: Agent) {
    return this.agents.filter(a => a !== me && a.state !== 'dead');
  }

  nearestOther(me: Agent, preferUpright: boolean) {
    let candidates = this.livingOthers(me);
    if (preferUpright) {
      const upright = candidates.filter(a => a.state !== 'down');
      if (upright.length) candidates = upright;
    } else {
      candidates = candidates.filter(a => a.state !== 'down');
    }
    let best: Agent | null = null, bd = Infinity;
    for (const a of candidates) {
      const d = Math.hypot(a.x - me.x, a.y - me.y);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  escalation() {
    const alive = this.agents.filter(a => a.state !== 'dead').length;
    // early game simmers (ramp), late game boils (fewer alive)
    const ramp = Math.min(1, Math.max(0.2, this.simNow / 60000));
    let e = ramp * (1 + (MANAGERS.length - alive) * 0.08);
    if (this.inFrenzy()) e *= 2.5;
    return e;
  }

  inFrenzy() { return this.simNow < this.frenzyUntil; }
  noteDamage(now: number) { this.lastDamage = now; }
  releaseBody(id: b2BodyId) { this.deadBodies.push(id); }

  // ---------- effects ----------

  spawnBlood(x: number, y: number, n: number, pool: boolean) {
    this.bloodEmitter.explode(n, x, y);
    const g = this.make.graphics({}, false);
    if (pool) {
      g.fillStyle(0x5a1410, 0.9).fillEllipse(x, y + 6, 26 + Math.random() * 14, 14 + Math.random() * 8);
    }
    for (let i = 0; i < (pool ? 10 : 3); i++) {
      g.fillStyle(0x6e1812, 0.85)
        .fillRect(x + Phaser.Math.Between(-14, 14), y + Phaser.Math.Between(-10, 12), 2, 2);
    }
    this.decals.draw(g);
    g.destroy();
  }

  // ---------- feed & flow ----------

  feed(html: string, cls = '') {
    const div = document.createElement('div');
    div.className = 'feed-item ' + cls;
    div.innerHTML = html;
    this.feedEl.prepend(div);
    while (this.feedEl.children.length > 7) this.feedEl.lastChild!.remove();
    let i = 0;
    for (const c of this.feedEl.children) (c as HTMLElement).style.opacity = String(1 - (i++ * 0.11));
  }

  onKnockdown(who: Agent, by: Agent) {
    this.feed(`<b>${by.name}</b> ${pick(DOWN_VERBS)} <b>${who.name}</b> — down, crawling`);
  }

  onRecover(who: Agent) {
    this.feed(`<b>${who.name}</b> is back on their feet!`, 'good');
  }

  onDeath(who: Agent, by: Agent | null, cause: DeathCause) {
    this.elimOrder.push(who);
    if (cause === 'bleed' || !by) this.feed(`<b>${who.name}</b> bled out`, 'kill');
    else this.feed(`<b>${by.name}</b> ${pick(FINISH_VERBS)} <b>${who.name}</b>`, 'kill');
    this.updateAliveCounter();

    const alive = this.agents.filter(a => a.state !== 'dead');
    if (alive.length === 1 && !this.ended) this.endGame(alive[0]);
  }

  updateAliveCounter() {
    document.getElementById('alive')!.textContent = String(
      this.agents ? this.agents.filter(a => a.state !== 'dead').length : MANAGERS.length);
  }

  setSpeed(n: number) {
    this.speedMult = n;
    document.getElementById('speed')!.textContent = n + '×';
  }

  endGame(winner: Agent) {
    this.ended = true;
    this.frenzyUntil = 0;
    winner.state = 'roam';

    document.getElementById('winner')!.textContent = winner.name + ' SURVIVES';
    document.getElementById('banner')!.style.display = 'block';

    const orderEl = document.getElementById('order')!;
    const picks = [winner, ...this.elimOrder.slice().reverse()];
    orderEl.innerHTML = '<div style="color:#e9e5d3;letter-spacing:.2em;margin-bottom:6px">DRAFT ORDER</div>' +
      picks.map((a, i) =>
        `<div><span class="pk">${String(i + 1).padStart(2, '0')}</span> <b>${a.name}</b>` +
        `${a.kills ? ` <span style="color:#e2422c">✕${a.kills}</span>` : ''}</div>`).join('');
    orderEl.style.display = 'block';

    this.cameras.main.pan(winner.x, winner.y, 1200, 'Sine.easeInOut');
    this.cameras.main.zoomTo(1.6, 1200, 'Sine.easeInOut');
    this.feed(`🏆 <b>${winner.name}</b> takes PICK №1`, 'good');
    console.log(`RUN COMPLETE in ${(this.simNow / 1000).toFixed(0)}s sim time`);
  }
}
