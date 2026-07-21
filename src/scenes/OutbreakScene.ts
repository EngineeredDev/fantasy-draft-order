// The broadcast presentation. Since the sim/render split (Broadcast Server
// v2, Stage A) this scene owns NO game logic: it hosts a pure-sim Game
// instance, mirrors its structs onto sprites/HUD/DOM every frame, and reacts
// to its event bus (blood, sfx, feed, cards, booth). Everything it does to
// the sim goes through two knobs: speedMult and presentation time-scale.
import Phaser from 'phaser';
import { MANAGERS } from '../data/managers';
import { bakeLootTextures } from '../sprites';
import { preloadHC, registerHC, faceURI, zomFaceURI } from '../hcSprites';
import { Game } from '../sim/game.ts';
import type { SimAgent } from '../sim/types.ts';
import type { SimEvent } from '../sim/events.ts';
import { boothTextFor, START_TEXT } from '../sim/boothText.ts';
import { MAP_W, MAP_H, POIS } from '../sim/town.ts';
import { TownArt, preloadTownArt } from '../world/townArt';
import { NightLight } from '../world/NightLight';
import { SoundKit } from '../SoundKit';
import { Jukebox, type Cue } from '../broadcast/Jukebox';
import { Ceremony } from '../broadcast/Ceremony';
import { BigBoard } from '../broadcast/BigBoard';
import { Booth, type HypeTape } from '../broadcast/Booth';
import { Attention } from '../broadcast/Attention';
import { AgentView, ZombieView, railTint } from '../render/views';

const VIEW_W = 960, VIEW_H = 540;
// widest useful shot: fit the map height; the map is wider than 16:9 now, so
// the war-map establish pans to the survivors' centroid instead of a fixed center
const WIDE_ZOOM = VIEW_H / MAP_H;

const FINISH_VERBS = ['finished off', 'put down', 'curb-stomped', 'showed no mercy to'];
const DOWN_VERBS = ['decked', 'flattened', 'clobbered', 'sucker-punched', 'dropped'];
const HORDE_VERBS = [
  'was torn apart by the horde', 'got swarmed', 'was dragged down screaming',
  'was eaten alive', 'disappeared under the pile',
];
// world-event card flavor (the sim only announces the event; the card is ours)
const EVT_FLAVOR: Record<string, string[]> = {
  supply: [
    'Somebody up there still thinks this is a rescue mission.',
    'Med kits, steel, and a dinner bell for the dead.',
    'Fourteen managers, one crate. Do the math.',
    'Nothing brings old friends together like free stuff.',
  ],
  breach: [
    'The fence was never going to hold.',
    'They found a way in. They always find a way in.',
    'Whoever was on watch duty is fired. And probably eaten.',
    'The neighborhood just got a lot less exclusive.',
  ],
  blackout: [
    'The dark belongs to them now.',
    'Somebody forgot to pay the electric bill.',
    'You can’t see them. They can smell you.',
    'The town votes to turn the lights back on. Motion denied.',
  ],
};
const pick = (a: string[]) => a[Math.random() * a.length | 0];

export class OutbreakScene extends Phaser.Scene {
  sim!: Game;                         // the authoritative sim ("game" is Phaser.Game here)
  views!: AgentView[];
  zViews!: Map<number, ZombieView>;
  lootSprites!: Map<number, Phaser.GameObjects.Image>;

  decals!: Phaser.GameObjects.RenderTexture;
  bloodEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  minimapG!: Phaser.GameObjects.Graphics;
  feedEl!: HTMLElement;
  railChips!: { hpEl: HTMLElement; itEl: HTMLElement; root: HTMLElement;
    faceEl: HTMLImageElement; lastHp: number; lastTint: string; lastItems: string }[];

  ceremony!: Ceremony;
  bigBoard!: BigBoard;
  booth!: Booth;
  attention!: Attention;
  townArt!: TownArt;
  night!: NightLight;
  sfx!: SoundKit;
  jukebox!: Jukebox;
  pregameWait = false;   // ?pregame: freeze the sim until the hype tapes arrive

  realNow = 0;

  camTarget: SimAgent | null = null;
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
    this.sfx = new SoundKit();
    this.jukebox = new Jukebox();

    // ---- the authoritative sim ----
    this.sim = new Game();
    this.sim.bus.on(e => this.onSimEvent(e));
    this.views = this.sim.agents.map(a => new AgentView(this, a));
    this.zViews = new Map(this.sim.zombies.map(z => [z.id, new ZombieView(this, z)]));
    this.lootSprites = new Map();
    for (const L of this.sim.lootItems) {
      if (!L.taken) this.lootSprites.set(L.id, this.add.image(L.x, L.y, `loot-${L.type}`).setScale(2).setDepth(-4));
    }

    this.night = new NightLight(this);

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

    this.realNow = 0;
    this.camTarget = null;
    this.camHoldUntil = 0;
    this.camPickAt = 0;
    this.autoCam = true;
    this.targetZoom = 1;
    this.manualZoom = false;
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
    this.events.once('shutdown', () => { this.sim.destroy(); this.booth.destroy(); });

    this.feed('THE OUTBREAK BEGINS — 14 managers scattered across town. Last one standing takes pick №1', 'event');
    this.booth.ev('start', START_TEXT);
    if (this.pregameWait) this.feed('🎙 PREGAME — the booth is cutting the hype tapes…', 'event');
  }

  // ---------- sim event fan-in: everything discrete the show reacts to ----------

  private onSimEvent(e: SimEvent) {
    const g = this.sim;
    switch (e.t) {
      case 'hit': {
        if (e.targetKind === 'survivor') {
          this.views[e.targetId]?.flash();
          this.spawnBlood(e.x, e.y, e.crit ? 14 : 7, false);
          if (e.crit) this.cameras.main.shake(120, 0.004);
          if (e.byKind === 'zombie') this.sfx.bite(this.sfxGain(e.x, e.y));
          else this.sfx.hit(e.byWeapon ?? 'fists', this.sfxGain(e.x, e.y));
          if (e.standing) {
            const victim = g.agents[e.targetId];
            const from = e.byKind === 'survivor' ? g.agents[e.byId]
              : g.zombies.find(z => z.id === e.byId) ?? null;
            if (victim && from) this.attention.noteHit(victim, from, e.dmg, e.simMs);
          }
        } else {
          this.zViews.get(e.targetId)?.flash();
          this.spawnBlood(e.x, e.y, 6, false);
          this.sfx.hit(e.byWeapon ?? 'fists', this.sfxGain(e.x, e.y));
        }
        break;
      }
      case 'knockdown': {
        this.sfx.thud(this.sfxGain(e.x, e.y));
        this.cameras.main.shake(140, 0.0028);
        const name = MANAGERS[e.id].name;
        if (e.byKind === 'survivor') {
          this.feed(`<b>${e.byName}</b> ${pick(DOWN_VERBS)} <b>${name}</b> — down, crawling`);
        } else if (e.byNamed) {
          this.feed(`<b>☠ ${e.byNamed}</b> dragged down <b>${name}</b>`, 'kill');
        } else {
          this.feed(`<b>${name}</b> is down — the horde closes in`, 'kill');
        }
        // a knockdown is breaking news — cut the booth to it; if the cutaway is
        // rate-limited it goes down the normal buffered path instead
        const text = boothTextFor(e)!.text;
        if (!this.attention.noteDown(g.agents[e.id], text)) this.booth.ev('knockdown', text);
        break;
      }
      case 'recover': {
        this.feed(`<b>${MANAGERS[e.id].name}</b> is back on their feet!`, 'good');
        this.booth.ev('recover', boothTextFor(e)!.text);
        break;
      }
      case 'loot': {
        this.lootSprites.get(e.lootId)?.destroy();
        this.lootSprites.delete(e.lootId);
        if (e.type !== 'snack') {
          const item = e.type === 'medkit' ? 'a med kit' : e.type === 'bat' ? 'a bat' : 'the machete';
          this.feed(`<b>${MANAGERS[e.id].name}</b> grabbed ${item} at ${e.at}`, e.type === 'machete' ? 'good' : '');
        }
        const bt = boothTextFor(e);
        if (bt) this.booth.ev(bt.kind, bt.text);
        break;
      }
      case 'medkit': {
        this.feed(`<b>${MANAGERS[e.id].name}</b> patched up with a med kit`, 'good');
        break;
      }
      case 'zkill': {
        this.sfx.squelch(this.sfxGain(e.x, e.y));
        const by = MANAGERS[e.byId].name;
        if (e.named) {
          this.feed(`<b>${by}</b> put <b>☠ ${e.named}</b> down for good`, 'kill');
        } else if (e.byZKills === 1 || e.byZKills % 4 === 0) {
          this.feed(`<b>${by}</b> has put down ${e.byZKills} walker${e.byZKills > 1 ? 's' : ''}`);
        }
        const bt = boothTextFor(e);
        if (bt) this.booth.ev(bt.kind, bt.text);
        break;
      }
      case 'death': {
        this.sfx.sting();
        this.cameras.main.shake(260, 0.005);
        const name = MANAGERS[e.id].name;
        console.log(`DEATH ${e.elimNo}: ${name} (${e.cause}) at ${(e.simMs / 1000).toFixed(0)}s`);
        switch (e.cause) {
          case 'horde': this.feed(`<b>${name}</b> ${pick(HORDE_VERBS)}`, 'kill'); break;
          case 'revenge': this.feed(`💀 REVENGE — <b>${e.byLabel}</b> killed <b>${name}</b>`, 'kill'); break;
          case 'finished': this.feed(`<b>${e.byLabel}</b> ${pick(FINISH_VERBS)} <b>${name}</b>`, 'kill'); break;
          case 'bleed': this.feed(`<b>${name}</b> bled out`, 'kill'); break;
        }
        this.updateAliveCounter();
        this.booth.ev('death', boothTextFor(e)!.text);
        this.ceremony.enqueue(g.agents[e.id], e);

        // camera: hold on the corpse for the death beat; the rise gets its own cut later
        this.camTarget = g.agents[e.id];
        this.camHoldUntil = g.simNow + 5200;
        this.camPickAt = g.simNow + 5200;
        break;
      }
      case 'siren': {
        this.sfx.siren();
        this.feed('🚨 FINAL SIREN — THE WHOLE HORDE CONVERGES', 'event');
        this.booth.ev('siren', boothTextFor(e)!.text);
        break;
      }
      case 'rise': {
        this.sfx.rise();
        // cut back to the corpse for the rise unless a bigger beat owns the camera
        if (this.autoCam && !this.ceremony.active) {
          this.camTarget = g.agents[e.id];
          this.camHoldUntil = g.simNow + 3200;
          this.camPickAt = g.simNow + 3200;
        }
        this.feed(`🧟 <b>☠ ${MANAGERS[e.id].name}</b> RISES — the horde grows`, 'event');
        this.booth.ev('rise', boothTextFor(e)!.text);
        this.updateAliveCounter();
        break;
      }
      case 'zspawn': {
        this.zViews.set(e.zid, new ZombieView(this, this.sim.zombies.find(z => z.id === e.zid)!));
        this.updateAliveCounter();
        break;
      }
      case 'lootspawn': {
        this.add.rectangle(e.x, e.y, 20, 16, 0x6b563a).setStrokeStyle(1, 0x8a755a).setDepth(-5);
        for (const it of e.items) {
          this.lootSprites.set(it.id, this.add.image(it.x, it.y, `loot-${it.type}`).setScale(2).setDepth(-4));
        }
        this.sfx.thud(1);
        this.feed('📦 SUPPLY DROP DOWN — med kits and steel up for grabs', 'event');
        break;
      }
      case 'worldevent': {
        const bt = boothTextFor(e)!;
        if (e.kind === 'supply') {
          this.feed(`📦 SUPPLY DROP INBOUND — flare spotted near the ${e.poiName}`, 'event');
          this.booth.ev('worldevent', bt.text, e.tag);
          this.ceremony.enqueueEvent({
            icon: '📦', title: 'SUPPLY DROP',
            subtitle: `FLARE SPOTTED NEAR THE ${e.poiName}`,
            flavor: EVT_FLAVOR.supply, tag: e.tag,
          });
          const flare = this.add.circle(e.x!, e.y!, 7, 0xe8b23c).setDepth(2600);
          this.tweens.add({ targets: flare, alpha: 0.25, scale: 2.2, duration: 320, yoyo: true, repeat: 12 });
          this.time.delayedCall(9000, () => flare.destroy());
          this.sfx.whistle();
        } else if (e.kind === 'breach') {
          this.feed(`🧟 HORDE BREACH — they're pouring in from the ${e.side}`, 'event');
          this.booth.ev('worldevent', bt.text, e.tag);
          this.ceremony.enqueueEvent({
            icon: '🧟', title: 'HORDE BREACH',
            subtitle: `THE ${e.side} FENCE GAVE WAY — ${e.n} MORE INSIDE`,
            flavor: EVT_FLAVOR.breach, tag: e.tag,
          });
        } else {
          this.sfx.powerDown();
          document.getElementById('blackout')!.classList.add('on');
          this.feed('🌑 BLACKOUT — the grid is down, and they hunt in the dark', 'event');
          this.booth.ev('worldevent', bt.text, e.tag);
          this.ceremony.enqueueEvent({
            icon: '🌑', title: 'BLACKOUT',
            subtitle: 'THE GRID IS DOWN — THEY SEE FARTHER THAN YOU',
            flavor: EVT_FLAVOR.blackout, tag: e.tag,
          });
        }
        break;
      }
      case 'blackout-end': {
        document.getElementById('blackout')!.classList.remove('on');
        this.feed('💡 the grid sputters back to life', 'event');
        this.booth.ev('worldevent-end', boothTextFor(e)!.text);
        break;
      }
      case 'scent': {
        if (e.announce) {
          this.feed('⚡ THE HORDE CATCHES A SCENT — RUN', 'event');
          this.booth.ev('scent', boothTextFor(e)!.text);
        }
        break;
      }
      case 'gameover': {
        this.endGame(e.winnerId, e.allDead);
        break;
      }
    }
  }

  // ---------- main loop ----------

  // which music cue the moment calls for: winner fanfare > ceremony dirge >
  // pregame/hype title theme > the low tension bed under gameplay
  private musicCue(): Cue | null {
    if (this.sim.ended) return 'fanfare';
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
    const g = this.sim;
    g.presentation.scale = this.ceremony.simScale() * (this.pregameWait ? 0 : 1);
    g.presentation.ceremonyActive = this.ceremony.active;
    g.step(realDt);

    const t = g.simNow / 1000 | 0;
    document.getElementById('clock')!.textContent =
      `${t / 60 | 0}:${String(t % 60).padStart(2, '0')}`;

    // quiet stretch: cut to the war-map wide shot now and then
    if (this.autoCam && !this.ceremony.active && !g.ended &&
        g.simNow - g.lastDamage > 14000 && this.realNow >= this.nextEstablishAt) {
      this.startEstablish(4500);
    }

    this.townArt.update({ agents: g.agents, zombies: g.zombies }, realDt);
    this.night.update(realDt);
    this.sfx.update(realDt, g.livingHorde(), g.sirenOn && !g.ended);
    this.updateCamera(realDt);
    // labels hold ~constant screen size once the camera zooms below 1× — a wide
    // shot where you can't tell who anyone is defeats the point of a wide shot
    this.labelScale = Math.max(1, 0.9 / this.cameras.main.zoom);
    for (const v of this.views) v.sync(g.simNow, this.labelScale);
    for (const v of this.zViews.values()) v.sync(g.simNow, this.labelScale);
    this.drawMinimap();
    this.updateRail();
  }

  // distance falloff for positional SFX: full near the camera, faint far away
  sfxGain(x: number, y: number): number {
    const wv = this.cameras.main.worldView;
    const d = Math.hypot(x - wv.centerX, y - wv.centerY);
    return d < 350 ? 1 : Math.max(0.1, 1 - (d - 350) / 950);
  }

  // ---------- camera director ----------

  // WIDE_ZOOM fits the map height; 2.2 is a tight closeup
  private zoomBy(f: number) {
    this.manualZoom = true;
    this.targetZoom = Phaser.Math.Clamp(this.targetZoom * f, WIDE_ZOOM, 2.2);
  }

  private cycleCam(dir: number) {
    const alive = this.sim.livingSurvivors();
    if (!alive.length) return;
    this.autoCam = false;
    this.manualIdx = (this.manualIdx + dir + alive.length) % alive.length;
    this.camTarget = alive[this.manualIdx];
  }

  private interest(a: SimAgent): number {
    return a.heat
      + this.sim.zombiesNear(a.x, a.y, 220).length * 1.4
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
    if (this.sim.finale) {
      this.sim.consumeFinale();   // emits 'gameover' → endGame()
      return;
    }
    this.startEstablish(3800);
  }

  private updateCamera(dt: number) {
    const g = this.sim;
    if (g.ended && !this.ceremony.active) return;
    const cam0 = this.cameras.main;

    if (this.establishActive) {
      if (this.realNow >= this.establishUntil || this.ceremony.active) {
        this.establishActive = false;
        this.targetZoom = this.preEstablishZoom;
      } else {
        cam0.setZoom(cam0.zoom + (WIDE_ZOOM - cam0.zoom) * Math.min(1, dt * 3.5));
        // the map is wider than the widest shot — center the war map on the
        // survivors' centroid (camera bounds clamp the edges)
        const alive = g.livingSurvivors();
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

    if (this.autoCam && !this.ceremony.active && g.simNow >= this.camPickAt) {
      this.camPickAt = g.simNow + 400;
      // a live beat owns the camera: the booth is yelling about it, show it.
      // 12s covers the stinger plus the live call actually playing out
      const beat = this.attention.current;
      const beatAgent = beat && this.realNow - beat.realAt < 12000 &&
        beat.agent.state !== 'dead' ? beat.agent : null;
      const alive = g.livingSurvivors();
      if (beatAgent) {
        if (this.camTarget !== beatAgent) {
          this.camTarget = beatAgent;
          this.camHoldUntil = g.simNow + 4000;
        }
      } else if (alive.length) {
        let best = alive[0], bs = -1;
        for (const a of alive) {
          const s = this.interest(a);
          if (s > bs) { bs = s; best = a; }
        }
        if (!this.camTarget || this.camTarget.state === 'dead') {
          if (!this.camTarget || g.simNow >= this.camHoldUntil) {
            this.camTarget = best;
            this.camHoldUntil = g.simNow + 3500;
          }
        } else if (g.simNow >= this.camHoldUntil &&
                   bs > this.interest(this.camTarget) + 3) {
          this.camTarget = best;
          this.camHoldUntil = g.simNow + 3500;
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
  private shotZoom(t: SimAgent): number {
    const beat = this.attention.current;
    if (beat?.agent === t && this.realNow - beat.realAt < 8000) {
      return beat.kind === 'down' ? 1.6 : 1.45;
    }
    if (t.state === 'fight' || this.sim.zombiesNear(t.x, t.y, 200).length >= 2) return 1.25;
    if (t.state === 'flee') return 1.0;
    return 0.85;
  }

  // frame the fight, not just the fighter: bias toward the foe or the pack
  private aimPoint(t: SimAgent): { x: number; y: number } {
    const foe = t.target && t.target.state !== 'dead' ? t.target : null;
    if (foe && Math.hypot(foe.x - t.x, foe.y - t.y) < 420) {
      return { x: t.x * 0.6 + foe.x * 0.4, y: t.y * 0.6 + foe.y * 0.4 };
    }
    const zn = this.sim.zombiesNear(t.x, t.y, 260);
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
    for (const z of this.sim.zombies) {
      if (z.state === 'dead') continue;
      if (z.named) g.fillStyle(0xe2422c, 0.95).fillRect(z.x * s - 1, z.y * s - 1, 3, 3);
      else g.fillStyle(0x6fae4a, 0.7).fillRect(z.x * s - 1, z.y * s - 1, 2, 2);
    }
    for (const a of this.sim.agents) {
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
    this.railChips = this.sim.agents.map(a => {
      const chip = document.createElement('div');
      chip.className = 'chip';
      const hex = '#' + a.def.c1.toString(16).padStart(6, '0');
      chip.innerHTML =
        `<div class="tp"><img class="fc" src="${faceURI(this, a.id, 2)}" alt="">` +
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
    const agents = this.sim.agents;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i], c = this.railChips[i];
      const hp = Math.round(a.hp);
      if (hp !== c.lastHp) {
        c.lastHp = hp;
        c.hpEl.style.width = Math.max(0, hp) + '%';
        c.hpEl.style.background = hp > 60 ? '#8fe23f' : hp > 30 ? '#e8b23c' : '#e2422c';
      }
      const tint = a.state === 'dead' ? '' : railTint(a);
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

  updateAliveCounter() {
    document.getElementById('alive')!.textContent = String(
      this.sim ? this.sim.livingSurvivors().length : MANAGERS.length);
    document.getElementById('horde')!.textContent = String(
      this.sim ? this.sim.livingHorde() : 0);
  }

  setSpeed(n: number) {
    this.sim.speedMult = n;
    document.getElementById('speed')!.textContent = n + '×';
  }

  private endGame(winnerId: number, allDead: boolean) {
    const g = this.sim;
    const winner = g.agents[winnerId];
    this.bigBoard.lock(1, winner.name, allDead ? '☠' : '👑', winner.def.c1);
    this.targetZoom = 1.6;

    document.getElementById('winner')!.textContent =
      winner.name + (allDead ? ' FELL LAST' : ' SURVIVES');
    document.getElementById('banner')!.style.display = 'block';

    const orderEl = document.getElementById('order')!;
    const picks = allDead
      ? g.elimOrder.slice().reverse()
      : [winner, ...g.elimOrder.slice().reverse()];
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
    console.log(`RUN COMPLETE in ${(g.simNow / 1000).toFixed(0)}s sim time`);
  }
}
