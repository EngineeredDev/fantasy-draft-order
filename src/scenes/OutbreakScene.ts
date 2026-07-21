import Phaser from 'phaser';
import {
  CreateWorld, CreateBoxPolygon, b2DefaultWorldDef, b2World_Step, b2DestroyWorld,
  b2DestroyBody, b2Vec2, b2BodyType, b2WorldId, b2BodyId,
} from 'phaser-box2d/dist/PhaserBox2D.js';
import { MANAGERS } from '../data/managers';
import { bakeLootTextures } from '../sprites';
import { preloadHC, registerHC, faceURI, zomFaceURI } from '../hcSprites';
import { Agent, SCALE, type DeathCause, type Foe } from '../agents/Agent';
import { Zombie } from '../agents/Zombie';
import {
  MAP_W, MAP_H, POIS, OUTDOOR_LOOT, VEHICLES, PROPS, DRESSING, buildingWalls, poiAt,
  type LootItem, type Poi,
} from '../world/town';
import { TownArt, preloadTownArt } from '../world/townArt';
import { NightLight } from '../world/NightLight';
import { SoundKit } from '../SoundKit';
import { Jukebox, type Cue } from '../broadcast/Jukebox';
import { Ceremony } from '../broadcast/Ceremony';
import { BigBoard } from '../broadcast/BigBoard';
import { WorldEvents } from '../broadcast/WorldEvents';
import { Booth, type HypeTape } from '../broadcast/Booth';
import { Attention } from '../broadcast/Attention';

const VIEW_W = 960, VIEW_H = 540;
const WALL = 16;                       // map border thickness
const FIXED_DT = 1 / 60;
const STALL_MS = 25000;                // no damage for this long => the horde catches a scent
const ZOMBIE_CAP = 110;                // scaled with the medical-district expansion (~1.56x area)
// widest useful shot: fit the map height; the map is wider than 16:9 now, so
// the war-map establish pans to the survivors' centroid instead of a fixed center
const WIDE_ZOOM = VIEW_H / MAP_H;

const FINISH_VERBS = ['finished off', 'put down', 'curb-stomped', 'showed no mercy to'];
const DOWN_VERBS = ['decked', 'flattened', 'clobbered', 'sucker-punched', 'dropped'];
const HORDE_VERBS = [
  'was torn apart by the horde', 'got swarmed', 'was dragged down screaming',
  'was eaten alive', 'disappeared under the pile',
];
const pick = (a: string[]) => a[Math.random() * a.length | 0];

interface Noise { x: number; y: number; r: number; until: number }

export class OutbreakScene extends Phaser.Scene {
  worldId!: b2WorldId;
  agents!: Agent[];
  zombies!: Zombie[];
  deadBodies!: b2BodyId[];
  lootItems!: LootItem[];
  noises!: Noise[];
  risePending!: { agent: Agent; at: number }[];
  decals!: Phaser.GameObjects.RenderTexture;
  bloodEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  minimapG!: Phaser.GameObjects.Graphics;
  feedEl!: HTMLElement;
  railChips!: { hpEl: HTMLElement; itEl: HTMLElement; root: HTMLElement;
    faceEl: HTMLImageElement; lastHp: number; lastTint: string; lastItems: string }[];

  ceremony!: Ceremony;
  bigBoard!: BigBoard;
  worldEvents!: WorldEvents;
  booth!: Booth;
  attention!: Attention;
  townArt!: TownArt;
  night!: NightLight;
  sfx!: SoundKit;
  jukebox!: Jukebox;
  flare: { x: number; y: number; until: number } | null = null;
  pregameWait = false;   // ?pregame: freeze the sim until the hype tapes arrive

  simNow = 0;
  realNow = 0;
  phAcc = 0;
  speedMult = 1;
  lastDamage = 0;
  lastScentMsg = 0;
  nextZombieAt = 0;
  sirenOn = false;
  blackoutOn = false;
  ended = false;
  elimOrder: Agent[] = [];
  finale: { winner: Agent; allDead: boolean } | null = null;

  camTarget: Agent | null = null;
  camHoldUntil = 0;
  camPickAt = 0;
  autoCam = true;
  manualIdx = 0;
  targetZoom = 1;
  manualZoom = false;   // wheel/keys pin the zoom until [A] hands it back to auto
  labelScale = 1;   // counter-zoom for name tags: never let them shrink illegible
  establishActive = false;
  establishUntil = 0;
  preEstablishZoom = 1;
  nextEstablishAt = 0;

  constructor() { super('outbreak'); }

  preload() {
    preloadTownArt(this);
    preloadHC(this);
    this.load.on('loaderror', (f: { key: string }) => console.error('ASSET 404:', f.key));
  }

  create() {
    registerHC(this);
    bakeLootTextures(this);
    this.townArt = new TownArt();
    this.townArt.build(this);
    this.night = new NightLight(this);
    this.sfx = new SoundKit();
    this.jukebox = new Jukebox();
    this.flare = null;

    const worldDef = b2DefaultWorldDef();
    worldDef.gravity = new b2Vec2(0, 0);
    this.worldId = CreateWorld({ worldDef }).worldId;
    this.deadBodies = [];
    this.buildStatics();

    // blood: particles for spray, a render texture for permanent decals
    if (!this.textures.exists('blood-px')) {
      const cv = document.createElement('canvas');
      cv.width = 3; cv.height = 3;
      const g = cv.getContext('2d')!;
      g.fillStyle = '#a01f14'; g.fillRect(0, 0, 3, 3);
      this.textures.addCanvas('blood-px', cv);
    }
    this.decals = this.add.renderTexture(MAP_W / 2, MAP_H / 2, MAP_W, MAP_H).setDepth(-8);
    this.bloodEmitter = this.add.particles(0, 0, 'blood-px', {
      speed: { min: 30, max: 130 }, lifespan: { min: 250, max: 500 },
      scale: { start: 1, end: 0 }, emitting: false,
    }).setDepth(3500);

    this.placeLoot();

    // survivors scattered across town, walkers already shambling the outskirts
    const spawns = this.scatterPoints(MANAGERS.length, 230, []);
    this.agents = MANAGERS.map((def, i) => new Agent(this, def, i, spawns[i].x, spawns[i].y));
    this.zombies = [];
    for (let i = 0; i < 16; i++) {
      const p = this.scatterPoints(1, 0, this.agents.map(a => ({ x: a.x, y: a.y })), 450)[0];
      this.zombies.push(new Zombie(this, p.x, p.y));
    }

    this.simNow = 0;
    this.realNow = 0;
    this.phAcc = 0;
    this.speedMult = 1;
    this.lastDamage = 0;
    this.lastScentMsg = 0;
    this.nextZombieAt = 8000;
    this.sirenOn = false;
    this.blackoutOn = false;
    this.ended = false;
    this.elimOrder = [];
    this.finale = null;
    this.risePending = [];
    this.noises = [];
    this.camTarget = null;
    this.camHoldUntil = 0;
    this.camPickAt = 0;
    this.autoCam = true;
    this.targetZoom = 1;
    this.establishActive = false;
    this.establishUntil = 0;
    this.preEstablishZoom = 1;
    this.nextEstablishAt = 30000;

    this.minimapG = this.add.graphics().setScrollFactor(0).setDepth(6000);
    this.cameras.main.setBounds(0, 0, MAP_W, MAP_H);
    this.cameras.main.centerOn(MAP_W / 2, MAP_H / 2);

    this.feedEl = document.getElementById('feed')!;
    this.feedEl.innerHTML = '';
    document.getElementById('banner')!.style.display = 'none';
    document.getElementById('order')!.style.display = 'none';
    document.getElementById('ceremony')!.style.display = 'none';
    document.getElementById('blackout')!.classList.remove('on');
    this.pregameWait = new URLSearchParams(location.search).has('pregame');
    this.booth = new Booth(this);
    this.attention = new Attention(this);
    this.ceremony = new Ceremony(this);
    this.bigBoard = new BigBoard();
    this.bigBoard.build(MANAGERS.length);
    this.worldEvents = new WorldEvents(this);
    this.buildRail();
    this.updateAliveCounter();

    const kb = this.input.keyboard!;
    kb.on('keydown-ONE', () => this.setSpeed(1));
    kb.on('keydown-TWO', () => this.setSpeed(2));
    kb.on('keydown-THREE', () => this.setSpeed(4));
    kb.on('keydown-R', () => this.scene.restart());
    kb.on('keydown-A', () => { this.autoCam = true; this.manualZoom = false; });
    kb.on('keydown-SPACE', () => this.ceremony.skip());
    kb.on('keydown-B', () => {
      const el = document.getElementById('bigboard')!;
      el.style.display = el.style.display === 'none' ? '' : 'none';
    });
    kb.on('keydown-M', () => this.booth.toggleMute());
    kb.on('keydown-N', () => this.jukebox.setMuted(this.sfx.toggleMute()));
    kb.on('keydown-LEFT', () => this.cycleCam(-1));
    kb.on('keydown-RIGHT', () => this.cycleCam(1));
    kb.on('keydown-MINUS', () => this.zoomBy(1 / 1.25));
    kb.on('keydown-PLUS', () => this.zoomBy(1.25));
    this.input.on('wheel',
      (_p: unknown, _o: unknown, _dx: number, dy: number) => this.zoomBy(dy > 0 ? 1 / 1.12 : 1.12));
    this.events.once('shutdown', () => { b2DestroyWorld(this.worldId); this.booth.destroy(); });

    this.feed('THE OUTBREAK BEGINS — 14 managers scattered across town. Last one standing takes pick №1', 'event');
    this.booth.ev('start', 'The outbreak begins: 14 managers scattered across town. Last one standing takes pick 1.');
    if (this.pregameWait) this.feed('🎙 PREGAME — the booth is cutting the hype tapes…', 'event');
  }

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

  buildStatics() {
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

  placeLoot() {
    this.lootItems = [];
    for (const p of POIS) {
      for (const type of p.loot) {
        const x = p.x - p.w / 2 + 42 + Math.random() * (p.w - 84);
        const y = p.y - p.h / 2 + 36 + Math.random() * (p.h - 72);
        this.lootItems.push({ x, y, type, at: 'the ' + p.name, taken: false });
      }
    }
    for (const o of OUTDOOR_LOOT) {
      this.lootItems.push({ x: o.x, y: o.y, type: o.type, at: 'the street', taken: false });
    }
    for (const L of this.lootItems) {
      L.sprite = this.add.image(L.x, L.y, `loot-${L.type}`).setScale(2).setDepth(-4);
    }
  }

  // ---------- main loop ----------

  // which music cue the moment calls for: winner fanfare > ceremony dirge >
  // pregame/hype title theme > the low tension bed under gameplay
  private musicCue(): Cue | null {
    if (this.ended) return 'fanfare';
    const c = this.ceremony.showing;
    if (c === 'obit') return 'dirge';
    if (this.pregameWait || c === 'hype') return 'title';
    return 'bed';
  }

  update(_: number, deltaMs: number) {
    const realDt = Math.min(deltaMs, 50) / 1000;
    this.realNow += realDt * 1000;
    this.ceremony.update(realDt);
    this.jukebox.update(this.musicCue(), this.booth.speechActive && !this.booth.muted);

    // pregame: hold the sim dark until the hype tapes arrive (or give up at 90s)
    if (this.pregameWait && this.realNow > 90000) this.pregameWait = false;

    // ceremonies own time: slow-mo during the killcam, frozen under the card
    const dt = realDt * this.speedMult * this.ceremony.simScale() * (this.pregameWait ? 0 : 1);
    if (dt > 0) {
      this.simNow += dt * 1000;

      if (!this.ended && this.simNow - this.lastDamage > STALL_MS) {
        // anti-stall: the horde catches a scent and converges
        this.lastDamage = this.simNow;
        for (const z of this.zombies) {
          if (z.state !== 'dead' && !z.target) {
            z.target = this.nearestSurvivorTo(z.x, z.y, 1e5);
          }
        }
        if (this.simNow - this.lastScentMsg > 30000) {
          this.feed('⚡ THE HORDE CATCHES A SCENT — RUN', 'event');
          this.booth.ev('scent', 'Too quiet for too long — the horde catches a scent and converges on the survivors.');
          this.lastScentMsg = this.simNow;
        }
      }
      const t = this.simNow / 1000 | 0;
      document.getElementById('clock')!.textContent =
        `${t / 60 | 0}:${String(t % 60).padStart(2, '0')}`;

      for (const a of this.agents) a.update(dt, this.simNow);
      for (const z of this.zombies) z.update(dt, this.simNow);

      // the dead rise
      for (let i = this.risePending.length - 1; i >= 0; i--) {
        const r = this.risePending[i];
        if (this.simNow >= r.at) {
          this.risePending.splice(i, 1);
          if (this.ended) continue;
          this.rise(r.agent);
        }
      }

      this.spawnZombies();
      this.worldEvents.update(this.simNow);
      this.noises = this.noises.filter(n => n.until > this.simNow);

      for (const id of this.deadBodies) b2DestroyBody(id);
      this.deadBodies.length = 0;

      this.phAcc = Math.min(this.phAcc + dt, FIXED_DT * 8);
      while (this.phAcc >= FIXED_DT) {
        b2World_Step(this.worldId, FIXED_DT, 4);
        this.phAcc -= FIXED_DT;
      }
    }

    // quiet stretch: cut to the war-map wide shot now and then
    if (this.autoCam && !this.ceremony.active && !this.ended &&
        this.simNow - this.lastDamage > 14000 && this.realNow >= this.nextEstablishAt) {
      this.startEstablish(4500);
    }

    this.townArt.update(this, realDt);
    this.night.update(realDt);
    this.sfx.update(realDt,
      this.zombies ? this.zombies.filter(z => z.state !== 'dead').length : 0,
      this.sirenOn && !this.ended);
    this.updateCamera(realDt);
    // labels hold ~constant screen size once the camera zooms below 1× — a wide
    // shot where you can't tell who anyone is defeats the point of a wide shot
    this.labelScale = Math.max(1, 0.9 / this.cameras.main.zoom);
    for (const a of this.agents) if (a.state === 'dead') a.layoutLabels(this.labelScale);
    for (const z of this.zombies) if (z.state === 'dead') z.layoutLabel(this.labelScale);
    this.drawMinimap();
    this.updateRail();
  }

  // distance falloff for positional SFX: full near the camera, faint far away
  sfxGain(x: number, y: number): number {
    const wv = this.cameras.main.worldView;
    const d = Math.hypot(x - wv.centerX, y - wv.centerY);
    return d < 350 ? 1 : Math.max(0.1, 1 - (d - 350) / 950);
  }

  private spawnZombies() {
    if (this.ended || this.simNow < this.nextZombieAt) return;
    const living = this.zombies.filter(z => z.state !== 'dead').length;
    // cadence scaled ~1/1.56 with the map expansion to hold encounter density
    const rampT = Math.min(1, this.simNow / 480000);
    let interval = (6400 - rampT * 5100) / (1 + this.turned() * 0.04);
    if (this.sirenOn) interval = Math.min(interval, 1800);
    this.nextZombieAt = this.simNow + interval;
    if (living >= ZOMBIE_CAP) return;

    const alive = this.livingSurvivors();
    let x = 40, y = 40;
    if (alive.length > 0 && alive.length <= 4) {
      // endgame: spawn on a ring around the survivors and squeeze
      const cx = alive.reduce((s, a) => s + a.x, 0) / alive.length;
      const cy = alive.reduce((s, a) => s + a.y, 0) / alive.length;
      const ang = Math.random() * Math.PI * 2;
      const r = 600 + Math.random() * 300;
      x = Phaser.Math.Clamp(cx + Math.cos(ang) * r, 40, MAP_W - 40);
      y = Phaser.Math.Clamp(cy + Math.sin(ang) * r, 40, MAP_H - 40);
    } else {
      // creep in from the map edges
      for (let i = 0; ; i++) {
        const side = Math.random() * 4 | 0;
        x = side < 2 ? 40 + Math.random() * (MAP_W - 80) : side === 2 ? 40 : MAP_W - 40;
        y = side >= 2 ? 40 + Math.random() * (MAP_H - 80) : side === 0 ? 40 : MAP_H - 40;
        if (i >= 8 || !alive.some(a => Math.hypot(a.x - x, a.y - y) < 320)) break;
      }
    }
    this.zombies.push(new Zombie(this, x, y));
    this.updateAliveCounter();
  }

  private rise(a: Agent) {
    a.sprite.setVisible(false);   // the body got up
    a.nameText.setVisible(false);
    this.sfx.rise();
    // cut back to the corpse for the rise unless a bigger beat owns the camera
    if (this.autoCam && !this.ceremony.active) {
      this.camTarget = a;
      this.camHoldUntil = this.simNow + 3200;
      this.camPickAt = this.simNow + 3200;
    }
    const z = new Zombie(this, a.x, a.y, { index: a.index, name: a.name });
    this.zombies.push(z);
    this.feed(`🧟 <b>☠ ${a.name}</b> RISES — the horde grows`, 'event');
    this.booth.ev('rise', `☠ ${a.name} rises from the dead and joins the horde, hunting former league mates.`);
    const near = this.nearestSurvivorTo(a.x, a.y, 400);
    if (near) near.heat += 5;
    this.updateAliveCounter();
  }

  // ---------- queries used by agents & zombies ----------

  livingSurvivors() {
    return this.agents.filter(a => a.state !== 'dead');
  }

  // one line per survivor about RIGHT NOW, most interesting first — the
  // director writes present-tense banter against this snapshot, not against
  // the event backlog (it rides the Booth's quiet heartbeat)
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

  nearestSurvivorTo(x: number, y: number, range: number): Agent | null {
    let best: Agent | null = null, bd = range;
    for (const a of this.agents) {
      if (a.state === 'dead') continue;
      const d = Math.hypot(a.x - x, a.y - y);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  nearestSurvivor(me: Agent, range: number): Agent | null {
    let best: Agent | null = null, bd = range;
    for (const a of this.agents) {
      if (a === me || a.state === 'dead' || a.state === 'down') continue;
      const d = Math.hypot(a.x - me.x, a.y - me.y);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  zombiesNear(x: number, y: number, r: number): Zombie[] {
    const out: { z: Zombie; d: number }[] = [];
    for (const z of this.zombies) {
      if (z.state === 'dead') continue;
      const d = Math.hypot(z.x - x, z.y - y);
      if (d < r) out.push({ z, d });
    }
    return out.sort((a, b) => a.d - b.d).map(o => o.z);
  }

  nearestThreatTo(me: Agent): { x: number; y: number } | null {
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

  // ---------- camera director ----------

  // WIDE_ZOOM fits the map height; 2.2 is a tight closeup
  private zoomBy(f: number) {
    this.manualZoom = true;
    this.targetZoom = Phaser.Math.Clamp(this.targetZoom * f, WIDE_ZOOM, 2.2);
  }

  private cycleCam(dir: number) {
    const alive = this.livingSurvivors();
    if (!alive.length) return;
    this.autoCam = false;
    this.manualIdx = (this.manualIdx + dir + alive.length) % alive.length;
    this.camTarget = alive[this.manualIdx];
  }

  private interest(a: Agent): number {
    return a.heat
      + this.zombiesNear(a.x, a.y, 220).length * 1.4
      + (a.state === 'fight' ? 3 : 0)
      + (a.state === 'down' ? 8 : 0)
      + (a.state === 'flee' ? 1.5 : 0)
      + (100 - a.hp) * 0.02;
  }

  // cut to the full-town wide: 14 dots scattering between buildings while the
  // horde filters in — the war map. Used between ceremonies and in quiet spells.
  startEstablish(ms: number) {
    this.preEstablishZoom = this.targetZoom;
    this.establishActive = true;
    this.establishUntil = this.realNow + ms;
    this.nextEstablishAt = this.realNow + 40000;
  }

  // ---------- commentary booth hooks ----------

  // hype tapes arrived: run them as ceremony cards (sim frozen under each),
  // then the outbreak proper begins when the queue drains
  startPregame(tapes: HypeTape[]) {
    if (!this.pregameWait) return;
    this.pregameWait = false;
    tapes.forEach((tape, i) => {
      const idx = MANAGERS.findIndex(m => m.name === tape.name);
      const def = idx >= 0 ? MANAGERS[idx] : null;
      this.ceremony.enqueueEvent({
        icon: '🎙', title: tape.name,
        subtitle: def ? `AGG ${def.agg} · LCK ${def.lck} · CWD ${def.cwd}` : 'TALE OF THE TAPE',
        flavor: [tape.lines[tape.lines.length - 1]?.t ?? 'No comment.'],
        header: `THE TALE OF THE TAPE — ${i + 1} OF ${tapes.length}`,
        cls: 'hype',
        portraitIndex: idx >= 0 ? idx : undefined,
        titleColor: def ? '#' + def.c1.toString(16).padStart(6, '0') : undefined,
        tag: `hype-${i}`,
        holdMs: 30000,
      });
    });
  }

  // booth went away mid-pregame — don't leave the show frozen on a black screen
  boothOffline() {
    this.pregameWait = false;
  }

  // called by the Ceremony when a card closes; queueEmpty=false means another
  // death is already waiting its turn
  afterCeremony(queueEmpty: boolean) {
    if (!queueEmpty) return;
    if (this.finale) {
      const f = this.finale;
      this.finale = null;
      this.endGame(f.winner, f.allDead);
      return;
    }
    this.startEstablish(3800);
  }

  private updateCamera(dt: number) {
    if (this.ended && !this.ceremony.active) return;
    const cam0 = this.cameras.main;

    if (this.establishActive) {
      if (this.realNow >= this.establishUntil || this.ceremony.active) {
        this.establishActive = false;
        this.targetZoom = this.preEstablishZoom;
      } else {
        cam0.setZoom(cam0.zoom + (WIDE_ZOOM - cam0.zoom) * Math.min(1, dt * 3.5));
        // the map is wider than the widest shot — center the war map on the
        // survivors' centroid (camera bounds clamp the edges)
        const alive = this.livingSurvivors();
        let cx = MAP_W / 2, cy = MAP_H / 2;
        if (alive.length) {
          cx = alive.reduce((s, a) => s + a.x, 0) / alive.length;
          cy = alive.reduce((s, a) => s + a.y, 0) / alive.length;
        }
        const k = Math.min(1, dt * 3);
        cam0.scrollX += ((cx - VIEW_W / 2) - cam0.scrollX) * k;
        cam0.scrollY += ((cy - VIEW_H / 2) - cam0.scrollY) * k;
        return;
      }
    }

    if (this.autoCam && !this.ceremony.active && this.simNow >= this.camPickAt) {
      this.camPickAt = this.simNow + 400;
      // a live beat owns the camera: the booth is yelling about it, show it.
      // 12s covers the stinger plus the live call actually playing out
      const beat = this.attention.current;
      const beatAgent = beat && this.realNow - beat.realAt < 12000 &&
        beat.agent.state !== 'dead' ? beat.agent : null;
      const alive = this.livingSurvivors();
      if (beatAgent) {
        if (this.camTarget !== beatAgent) {
          this.camTarget = beatAgent;
          this.camHoldUntil = this.simNow + 4000;
        }
      } else if (alive.length) {
        let best = alive[0], bs = -1;
        for (const a of alive) {
          const s = this.interest(a);
          if (s > bs) { bs = s; best = a; }
        }
        if (!this.camTarget || this.camTarget.state === 'dead') {
          if (!this.camTarget || this.simNow >= this.camHoldUntil) {
            this.camTarget = best;
            this.camHoldUntil = this.simNow + 3500;
          }
        } else if (this.simNow >= this.camHoldUntil &&
                   bs > this.interest(this.camTarget) + 3) {
          this.camTarget = best;
          this.camHoldUntil = this.simNow + 3500;
        }
      }
    }
    // situational zoom: tight on the story, mid on a fight, loose in transit
    if (this.autoCam && !this.manualZoom && this.camTarget) {
      this.targetZoom += (this.shotZoom(this.camTarget) - this.targetZoom) * Math.min(1, dt * 2.2);
    }
    const cam = this.cameras.main;
    if (Math.abs(cam.zoom - this.targetZoom) > 0.001) {
      cam.setZoom(cam.zoom + (this.targetZoom - cam.zoom) * Math.min(1, dt * 5));
    }
    const t = this.camTarget;
    if (!t) return;
    const aim = this.aimPoint(t);
    // cut vs pan: a slow drag across half the town reads as amateur hour.
    // If the new shot is far from the current one, hard cut like a real truck.
    const visW = VIEW_W / cam.zoom;
    const dist = Math.hypot(aim.x - cam.worldView.centerX, aim.y - cam.worldView.centerY);
    if (dist > visW * 0.6) {
      cam.scrollX = aim.x - VIEW_W / 2;
      cam.scrollY = aim.y - VIEW_H / 2;
      return;
    }
    const k = Math.min(1, dt * 3);
    cam.scrollX += ((aim.x - VIEW_W / 2) - cam.scrollX) * k;
    cam.scrollY += ((aim.y - VIEW_H / 2) - cam.scrollY) * k;
  }

  // how close the shot should be, given what the target is going through
  private shotZoom(t: Agent): number {
    const beat = this.attention.current;
    if (beat?.agent === t && this.realNow - beat.realAt < 8000) {
      return beat.kind === 'down' ? 1.6 : 1.45;
    }
    if (t.state === 'fight' || this.zombiesNear(t.x, t.y, 200).length >= 2) return 1.25;
    if (t.state === 'flee') return 1.0;
    return 0.85;
  }

  // frame the fight, not just the fighter: bias toward the foe or the pack
  private aimPoint(t: Agent): { x: number; y: number } {
    const foe = t.target && t.target.state !== 'dead' ? t.target : null;
    if (foe && Math.hypot(foe.x - t.x, foe.y - t.y) < 420) {
      return { x: t.x * 0.6 + foe.x * 0.4, y: t.y * 0.6 + foe.y * 0.4 };
    }
    const zn = this.zombiesNear(t.x, t.y, 260);
    if (zn.length) {
      let cx = 0, cy = 0;
      for (const z of zn) { cx += z.x; cy += z.y; }
      return { x: t.x * 0.65 + (cx / zn.length) * 0.35, y: t.y * 0.65 + (cy / zn.length) * 0.35 };
    }
    return { x: t.x, y: t.y };
  }

  // ---------- HUD: minimap + tracker rail ----------

  private drawMinimap() {
    const g = this.minimapG;
    const s = 180 / MAP_W;
    // scrollFactor(0) pins position but zoom still scales the object — counter it
    // so the minimap stays the same size at the same corner at any zoom
    const zoom = this.cameras.main.zoom;
    g.setScale(1 / zoom);
    g.x = (VIEW_W - 196 - VIEW_W / 2) / zoom + VIEW_W / 2;
    g.y = (40 - VIEW_H / 2) / zoom + VIEW_H / 2;
    g.clear();
    g.fillStyle(0x070907, 0.82).fillRect(-4, -4, 188, MAP_H * s + 8);
    g.lineStyle(1, 0x2a3626).strokeRect(-4, -4, 188, MAP_H * s + 8);
    g.fillStyle(0x2a3626, 1);
    for (const p of POIS) g.fillRect((p.x - p.w / 2) * s, (p.y - p.h / 2) * s, p.w * s, p.h * s);
    for (const z of this.zombies) {
      if (z.state === 'dead') continue;
      if (z.named) g.fillStyle(0xe2422c, 0.95).fillRect(z.x * s - 1, z.y * s - 1, 3, 3);
      else g.fillStyle(0x6fae4a, 0.7).fillRect(z.x * s - 1, z.y * s - 1, 2, 2);
    }
    for (const a of this.agents) {
      if (a.state === 'dead') continue;
      g.fillStyle(a.def.c1, 1).fillRect(a.x * s - 1.5, a.y * s - 1.5, 3.5, 3.5);
    }
    const wv = this.cameras.main.worldView;
    g.lineStyle(1, 0x8fa084, 0.7)
      .strokeRect(wv.x * s, wv.y * s, wv.width * s, wv.height * s);
  }

  private buildRail() {
    const rail = document.getElementById('rail')!;
    rail.innerHTML = '';
    this.railChips = this.agents.map(a => {
      const chip = document.createElement('div');
      chip.className = 'chip';
      const hex = '#' + a.def.c1.toString(16).padStart(6, '0');
      chip.innerHTML =
        `<div class="tp"><img class="fc" src="${faceURI(this, a.index, 2)}" alt="">` +
        `<span class="nm" style="color:${hex}">${a.name}</span></div>` +
        `<div class="hpb"><i style="width:100%"></i></div><span class="it"></span>`;
      rail.appendChild(chip);
      return {
        root: chip,
        faceEl: chip.querySelector('.fc') as HTMLImageElement,
        hpEl: chip.querySelector('.hpb i') as HTMLElement,
        itEl: chip.querySelector('.it') as HTMLElement,
        lastHp: 100, lastTint: '', lastItems: '',
      };
    });
    // fit AFTER all chips exist — flex widths settle only once the row is
    // full. Long names (BIG HUT) exactly fill the chip at 1920; shrink
    // rather than clip when the window (or OBS font rendering) is tighter.
    this.fitRailNames();
    if (!this.railFitHooked) {
      this.railFitHooked = true;
      window.addEventListener('resize', () => this.fitRailNames());
    }
  }

  private railFitHooked = false;

  private fitRailNames() {
    for (const nm of document.querySelectorAll<HTMLElement>('#rail .chip .nm')) {
      let px = 12;
      nm.style.fontSize = px + 'px';
      while (px > 9 && nm.scrollWidth > nm.clientWidth) {
        nm.style.fontSize = --px + 'px';
      }
    }
  }

  private updateRail() {
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i], c = this.railChips[i];
      const hp = Math.round(a.hp);
      if (hp !== c.lastHp) {
        c.lastHp = hp;
        c.hpEl.style.width = Math.max(0, hp) + '%';
        c.hpEl.style.background = hp > 60 ? '#8fe23f' : hp > 30 ? '#e8b23c' : '#e2422c';
      }
      const tint = a.state === 'dead' ? '' : a.railTint();
      if (tint !== c.lastTint) {
        c.lastTint = tint;
        c.root.style.background = tint;
        if (a.state === 'dead') {
          c.root.classList.add('dead');
          c.faceEl.src = zomFaceURI(this);   // the portrait turns with them
        }
      }
      const items = a.state === 'dead' ? '☠'
        : (a.weapon === 'bat' ? '🏏' : a.weapon === 'machete' ? '🔪' : '') +
          (a.medkits ? `<span class="mk">${'✚'.repeat(a.medkits)}</span>` : '');
      if (items !== c.lastItems) {
        c.lastItems = items;
        c.itEl.innerHTML = items;
      }
    }
  }

  // ---------- effects ----------

  spawnBlood(x: number, y: number, n: number, pool: boolean) {
    this.bloodEmitter.explode(n, x, y);
    if (pool) {
      // a real SCKR pool under the body + a satellite spatter
      this.decals.stamp('sk7', 'blood-big', x, y + 4, { alpha: 0.92 });
      this.decals.stamp('sk7', 'blood-small',
        x + Phaser.Math.Between(-30, 30), y + Phaser.Math.Between(-2, 26), { alpha: 0.85 });
    } else if (Math.random() < 0.3) {
      this.decals.stamp('sk7', Math.random() < 0.5 ? 'blood-small' : 'blood-drip',
        x + Phaser.Math.Between(-10, 10), y + Phaser.Math.Between(-4, 12), { alpha: 0.7 });
    }
    const g = this.make.graphics({}, false);
    for (let i = 0; i < (pool ? 8 : 3); i++) {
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

  onKnockdown(who: Agent, by: Foe) {
    this.sfx.thud(this.sfxGain(who.x, who.y));
    this.cameras.main.shake(140, 0.0028);
    let text: string;
    if (by.kind === 'survivor') {
      this.feed(`<b>${by.name}</b> ${pick(DOWN_VERBS)} <b>${who.name}</b> — down, crawling`);
      text = `PVP! ${by.name} knocked down ${who.name} — ${who.name} is crawling, may recover, be finished off, or bleed out.`;
    } else if (by.named) {
      this.feed(`<b>☠ ${by.named.name}</b> dragged down <b>${who.name}</b>`, 'kill');
      text = `Zombie ☠ ${by.named.name} dragged down former league mate ${who.name} — revenge is close.`;
    } else {
      this.feed(`<b>${who.name}</b> is down — the horde closes in`, 'kill');
      text = `${who.name} is down and crawling — the horde is closing in.`;
    }
    // a knockdown is breaking news — cut the booth to it; if the cutaway is
    // rate-limited it goes down the normal buffered path instead
    if (!this.attention.noteDown(who, text)) this.booth.ev('knockdown', text);
  }

  onRecover(who: Agent) {
    this.feed(`<b>${who.name}</b> is back on their feet!`, 'good');
    this.booth.ev('recover', `${who.name} fought back to their feet — still in it.`);
  }

  onLoot(who: Agent, L: LootItem) {
    who.heat += L.type === 'machete' ? 4 : 1;
    if (L.type === 'snack') return;
    const item = L.type === 'medkit' ? 'a med kit' : L.type === 'bat' ? 'a bat' : 'the machete';
    this.feed(`<b>${who.name}</b> grabbed ${item} at ${L.at}`, L.type === 'machete' ? 'good' : '');
    if (L.type === 'machete') this.booth.ev('loot', `${who.name} grabbed THE MACHETE at ${L.at} — the best weapon in town.`);
  }

  onMedkit(who: Agent) {
    this.feed(`<b>${who.name}</b> patched up with a med kit`, 'good');
  }

  onZombieKilled(z: Zombie, by: Agent) {
    this.sfx.squelch(this.sfxGain(z.x, z.y));
    by.zKills++;
    by.heat += z.named ? 5 : 1;
    if (z.named) {
      this.feed(`<b>${by.name}</b> put <b>☠ ${z.named.name}</b> down for good`, 'kill');
      this.booth.ev('zkill', `${by.name} put zombie ☠ ${z.named.name} down for good — a former league mate, twice dead.`);
    } else if (by.zKills === 1 || by.zKills % 4 === 0) {
      this.feed(`<b>${by.name}</b> has put down ${by.zKills} walker${by.zKills > 1 ? 's' : ''}`);
      this.booth.ev('zkill', `${by.name} is up to ${by.zKills} walker kills.`);
    }
  }

  onDeath(who: Agent, by: Foe | null, cause: DeathCause) {
    if (this.elimOrder.includes(who)) return;
    this.sfx.sting();
    this.cameras.main.shake(260, 0.005);
    this.elimOrder.push(who);
    console.log(`DEATH ${this.elimOrder.length}: ${who.name} (${cause}) at ${(this.simNow / 1000).toFixed(0)}s`);
    switch (cause) {
      case 'horde': this.feed(`<b>${who.name}</b> ${pick(HORDE_VERBS)}`, 'kill'); break;
      case 'revenge':
        this.feed(`💀 REVENGE — <b>☠ ${(by as Zombie).named!.name}</b> killed <b>${who.name}</b>`, 'kill');
        break;
      case 'finished':
        this.feed(`<b>${(by as Agent).name}</b> ${pick(FINISH_VERBS)} <b>${who.name}</b>`, 'kill');
        break;
      case 'bleed': this.feed(`<b>${who.name}</b> bled out`, 'kill'); break;
    }
    this.updateAliveCounter();
    const byText = cause === 'revenge' ? ` by zombie ☠ ${(by as Zombie).named!.name}`
      : cause === 'finished' ? ` by ${(by as Agent).name}` : '';
    this.booth.ev('death',
      `${who.name} was ELIMINATED (№${this.elimOrder.length} of 14, cause: ${cause}${byText}) — pick №${15 - this.elimOrder.length} locked.`);
    this.ceremony.enqueue(who, cause, by);

    // camera: hold on the corpse for the death beat; the rise gets its own cut later
    this.camTarget = who;
    this.camHoldUntil = this.simNow + 5200;
    this.camPickAt = this.simNow + 5200;

    // the dead don't rise right away — the fever needs time to finish its work,
    // and the killer needs time to clear the scene
    if (!this.ended) this.risePending.push({ agent: who, at: this.simNow + 9000 + Math.random() * 5000 });

    const alive = this.agents.filter(a => a.state !== 'dead');
    if (!this.sirenOn && alive.length <= 3 && alive.length > 1) {
      this.sirenOn = true;
      this.sfx.siren();
      this.feed('🚨 FINAL SIREN — THE WHOLE HORDE CONVERGES', 'event');
      this.booth.ev('siren', `FINAL SIREN — only ${alive.length} managers left (${alive.map(a => a.name).join(', ')}) and the ENTIRE horde is converging on them.`);
    }
    if (alive.length <= 1 && !this.ended) {
      // freeze the hunt now; the winner banner waits for the last ceremony
      this.ended = true;
      this.finale = { winner: alive[0] ?? who, allDead: alive.length === 0 };
    }
  }

  updateAliveCounter() {
    document.getElementById('alive')!.textContent = String(
      this.agents ? this.agents.filter(a => a.state !== 'dead').length : MANAGERS.length);
    document.getElementById('horde')!.textContent = String(
      this.zombies ? this.zombies.filter(z => z.state !== 'dead').length : 0);
  }

  setSpeed(n: number) {
    this.speedMult = n;
    document.getElementById('speed')!.textContent = n + '×';
  }

  endGame(winner: Agent, allDead: boolean) {
    this.ended = true;
    if (winner.state !== 'dead') winner.state = 'roam';
    this.bigBoard.lock(1, winner.name, allDead ? '☠' : '👑', winner.def.c1);
    this.targetZoom = 1.6;

    document.getElementById('winner')!.textContent =
      winner.name + (allDead ? ' FELL LAST' : ' SURVIVES');
    document.getElementById('banner')!.style.display = 'block';

    const orderEl = document.getElementById('order')!;
    const picks = allDead
      ? this.elimOrder.slice().reverse()
      : [winner, ...this.elimOrder.slice().reverse()];
    orderEl.innerHTML = '<div style="color:#e9e5d3;letter-spacing:.2em;margin-bottom:6px">DRAFT ORDER</div>' +
      picks.map((a, i) =>
        `<div><span class="pk">${String(i + 1).padStart(2, '0')}</span> <b>${a.name}</b>` +
        `${a.zKills ? ` <span style="color:#8fe23f">🧟${a.zKills}</span>` : ''}` +
        `${a.kills ? ` <span style="color:#e2422c">✕${a.kills}</span>` : ''}</div>`).join('');
    orderEl.style.display = 'block';

    this.cameras.main.pan(winner.x, winner.y, 1200, 'Sine.easeInOut');
    this.cameras.main.zoomTo(1.6, 1200, 'Sine.easeInOut');
    this.feed(allDead
      ? `🏆 nobody made it out — <b>${winner.name}</b> outlasted them all, takes PICK №1`
      : `🚁 EXTRACTION — <b>${winner.name}</b> SURVIVES THE NIGHT, takes PICK №1`, 'good');
    this.booth.ev('winner', allDead
      ? `IT'S OVER — nobody survived, but ${winner.name} fell LAST and takes pick №1. Send them off like a champion.`
      : `IT'S OVER — ${winner.name} SURVIVES THE NIGHT and takes pick №1. Send them off like a champion.`);
    console.log(`RUN COMPLETE in ${(this.simNow / 1000).toFixed(0)}s sim time`);
  }
}
