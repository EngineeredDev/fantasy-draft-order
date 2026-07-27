// The broadcast renderer. Since Stage B of the Broadcast Server v2 plan the
// authoritative sim lives in the sidecar; this scene is a pure renderer of
// the delayed replay stream — it interpolates entity snapshots at its render
// clock, applies timestamped show events (blood, cards, feed, sfx), and airs
// scheduled booth audio. Nothing here steers the sim; producer commands
// (speed/pause/restart/skip) go over the wire from a ?role=producer client.
import Phaser from 'phaser';
import { MANAGERS } from '../data/managers';
import { bakeLootTextures } from '../sprites';
import { preloadHC, registerHC, faceURI, zomFaceURI } from '../hcSprites';
import { net } from '../net/client';
import { MOBILE, FOLLOW, followZoom } from '../mobile';
import { ClientWorld, type RepAgent } from '../net/replica';
import type { ShowEvent } from '../sim/protocol.ts';
import { MAP_W, MAP_H, TOWN, POIS } from '../sim/town.ts';
import { TownArt, preloadTownArt } from '../world/townArt';
import { NightLight } from '../world/NightLight';
import { SoundKit } from '../SoundKit';
import { Jukebox, type Cue } from '../broadcast/Jukebox';
import { Ceremony, prefetchSagaPortraits } from '../broadcast/Ceremony';
import { BigBoard } from '../broadcast/BigBoard';
import { Booth } from '../broadcast/Booth';
import { TheBook } from '../broadcast/TheBook';
import { showStandby, hideStandby } from '../broadcast/Standby';
import { curtainDown, curtainUp, curtainBusy, phaseChanged } from '../broadcast/Transition';
import { renderCostMeter } from '../broadcast/CostMeter';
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
const pick = (a: string[]) => a[Math.random() * a.length | 0];

export class OutbreakScene extends Phaser.Scene {
  sim!: ClientWorld;                  // the replica — NightLight/TownArt read it like the old sim
  views!: AgentView[];
  zViews!: Map<number, ZombieView>;
  lootSprites!: Map<number, Phaser.GameObjects.Image>;
  bubbles = new Map<number, { box: Phaser.GameObjects.Container; born: number; dur: number }>();
  built = false;

  decals!: Phaser.GameObjects.RenderTexture;
  bloodEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  minimapG!: Phaser.GameObjects.Graphics;
  feedEl!: HTMLElement;
  railChips!: { hpEl: HTMLElement; itEl: HTMLElement; root: HTMLElement;
    faceEl: HTMLImageElement; alyEl: HTMLElement;
    lastHp: number; lastTint: string; lastItems: string; lastAlly: number }[];

  ceremony!: Ceremony;
  bigBoard!: BigBoard;
  booth!: Booth;
  theBook!: TheBook;
  townArt!: TownArt;
  night!: NightLight;
  sfx!: SoundKit;
  jukebox!: Jukebox;

  realNow = 0;
  hotBeat: { agent: RepAgent; kind: string; realAt: number } | null = null;
  pendingEstablishAt = 0;

  camTarget: RepAgent | null = null;
  camHoldUntil = 0;
  camPickAt = 0;
  autoCam = true;
  lobbyDrift = 0;      // seconds of title-card camera drift
  manualIdx = 0;
  targetZoom = 1;
  manualZoom = false;   // wheel/keys pin the zoom until [A] hands it back to auto
  labelScale = 1;   // counter-zoom for name tags: never let them shrink illegible
  establishActive = false;
  establishUntil = 0;
  preEstablishZoom = 1;
  nextEstablishAt = 0;
  paused = false;
  outroTheme = false;   // a postgame board has opened — the show plays out on the theme
  endShown = false;     // the winner banner + order panel have been revealed
  endQuiet = 0;         // ms of card-free air since the finale — see revealEnd()
  mobileZoom = 1;       // derived from the viewport each resize (companion LIVE tab)
  private lastChip = '';

  constructor() { super('outbreak'); }

  preload() {
    preloadTownArt(this);
    preloadHC(this);
    this.load.on('loaderror', (f: { key: string }) => console.error('ASSET 404:', f.key));
  }

  create() {
    this.built = false;
    this.feedEl = document.getElementById('feed')!;
    this.booth = new Booth(() => this.feed('🔊 audio armed — ElevenLabs voices live', 'good'));
    this.theBook = new TheBook();
    net.attach({
      applyShowEvent: (e, catchUp) => this.applyShowEvent(e, catchUp),
      onWelcome: () => this.scene.restart(),
      onStatus: (text, color) => this.booth.setStatus(text, color),
    }, this.booth);
    // a welcome restarts the scene and rebuilds all three audio owners — the
    // outgoing ones must close their contexts or every reconnect stacks
    // another ambience bed (and another music cue) on top of the last
    this.events.once('shutdown', () => {
      this.booth.destroy();
      this.jukebox?.destroy();
      this.sfx?.destroy();
    });

    if (!net.ready) {
      this.add.text(this.scale.width / 2, this.scale.height / 2,
        'WAITING FOR THE BROADCAST SERVER…\nnpm run sidecar', {
          fontFamily: 'Menlo, monospace', fontSize: '16px', color: '#8fa084', align: 'center',
        }).setOrigin(0.5);
      const sub = document.getElementById('mboot-sub');
      if (sub) sub.textContent = 'WAITING FOR THE BROADCAST SERVER…';
      this.booth.setStatus('OFF', '#5c6b54');
      return;
    }
    this.booth.setStatus(net.boothLive ? 'LIVE' : 'MOCK', net.boothLive ? '#8fe23f' : '#e8b23c');

    registerHC(this);
    bakeLootTextures(this);
    this.townArt = new TownArt();
    this.townArt.build(this);
    this.sfx = new SoundKit();
    this.jukebox = new Jukebox();

    // ---- rebuild the show from the replica (fresh join or rejoin) ----
    this.sim = net.world;
    this.views = this.sim.agents.map(a => new AgentView(this, a));
    this.zViews = new Map(this.sim.zombies.map(z => [z.id, new ZombieView(this, z)]));
    this.lootSprites = new Map();
    for (const L of this.sim.loot.values()) {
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
    // corpses older than the replay buffer still deserve their pools
    for (const a of this.sim.agents) {
      if (a.state === 'dead') this.spawnBlood(a.x, a.y, 0, true);
    }

    this.realNow = 0;
    this.hotBeat = null;
    this.pendingEstablishAt = 0;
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
    this.paused = false;
    this.outroTheme = false;
    this.endShown = false;
    this.endQuiet = 0;

    this.minimapG = this.add.graphics().setScrollFactor(0).setDepth(6000);
    this.cameras.main.setBounds(0, 0, MAP_W, MAP_H);
    this.cameras.main.centerOn(MAP_W / 2, MAP_H / 2);

    if (MOBILE) {
      // phone follow cam: the shot is a fixed WORLD span across the short
      // screen edge — rotate the phone and the resize event re-derives the
      // zoom, so portrait and landscape both frame the same slice of town
      this.mobileZoom = followZoom(this.scale.width, this.scale.height);
      this.cameras.main.setZoom(this.mobileZoom);
      this.scale.off('resize', this.onMobileResize, this);   // restart-safe
      this.scale.on('resize', this.onMobileResize, this);
      const ft = this.followTarget();
      if (ft) this.cameras.main.centerOn(ft.x, ft.y);
      // the TV carries every voice, sting and cue — the phone stays silent
      this.booth.muted = true;
      this.jukebox.setMuted(true);
      if (!this.sfx.toggleMute()) this.sfx.toggleMute();
    }

    this.feedEl.innerHTML = '';
    this.bubbles.clear();   // scene restart: the old objects died with the scene
    document.getElementById('banner')!.style.display = 'none';
    document.getElementById('order')!.style.display = 'none';
    document.getElementById('ceremony')!.style.display = 'none';
    document.getElementById('saga')!.classList.remove('on', 'play', 'jab');
    // a START in flight owns the title card: it stays up (opaque, under the
    // curtain) until the black is full, or the new world shows through the fade
    if (!curtainBusy()) {
      document.getElementById('lobby')!.classList.remove('on', 'go');
      document.body.classList.remove('lobby');   // the HUD comes back with the show
    }
    hideStandby();
    document.getElementById('blackout')!.classList.toggle('on', this.sim.blackoutOn);
    this.ceremony = new Ceremony(this);
    // the saga card's Howie jab rises the moment Howie's line actually airs
    this.booth.onAir = L => {
      if (L.s === 'howie' && L.tag) this.ceremony.revealJab();
    };
    this.bigBoard = new BigBoard();
    this.bigBoard.build(MANAGERS.length);
    for (const lock of this.sim.locks) {
      const m = MANAGERS[lock.id];
      this.bigBoard.lock(lock.pick, m.name, lock.icon, m.c1);
    }
    if (this.sim.card) {
      // rejoin mid-card: the booth must know the card is up, or its replayed
      // tagged lines wait for a card-open that already streamed by. The
      // replica (not the raw keyframe) holds the card — catch-up events have
      // already corrected the keyframe→render-clock gap there
      const card = this.sim.card;
      this.ceremony.open(card);
      // the saga stage prints Howie's jab in its own type — only that line
      // skips the lower-third; the trailer voice still gets captioned
      this.booth.cardOpened(card.tag, card.kind === 'hype' ? 'howie' : null);
      // the jab's air moment may already be behind this viewer — show it now
      if (card.kind === 'hype') this.ceremony.revealJab();
      // rejoining onto a postgame board: the show is already playing out
      if (card.kind === 'board') this.outroTheme = true;
    }
    this.buildRail();
    this.updateAliveCounter();

    const kb = this.input.keyboard!;
    // producer commands ride the wire; harmless no-ops on plain viewers
    kb.on('keydown-ONE', () => this.setSpeed(1));
    kb.on('keydown-TWO', () => this.setSpeed(2));
    kb.on('keydown-THREE', () => this.setSpeed(4));
    kb.on('keydown-R', () => net.cmd('restart'));
    kb.on('keydown-P', () => {
      this.paused = !this.paused;
      net.cmd(this.paused ? 'pause' : 'resume');
    });
    kb.on('keydown-SPACE', () => net.cmd('skip'));
    // local presentation controls
    kb.on('keydown-A', () => { this.autoCam = true; this.manualZoom = false; });
    kb.on('keydown-B', () => {
      const el = document.getElementById('bigboard')!;
      el.style.display = el.style.display === 'none' ? '' : 'none';
    });
    kb.on('keydown-V', () => net.cmd('void'));   // producer veto: pull the live bet
    // seal the book after the finale (shift+W reopens it): betting is over
    // for good and the whammy store unlocks on every phone. Persisted.
    kb.on('keydown-W', (ev: KeyboardEvent) => net.cmd(ev.shiftKey ? 'unseal' : 'seal'));
    kb.on('keydown-M', () => this.booth.toggleMute(msg => this.feed(msg, 'event')));
    kb.on('keydown-N', () => this.jukebox.setMuted(this.sfx.toggleMute()));
    kb.on('keydown-LEFT', () => this.cycleCam(-1));
    kb.on('keydown-RIGHT', () => this.cycleCam(1));
    kb.on('keydown-MINUS', () => this.zoomBy(1 / 1.25));
    kb.on('keydown-PLUS', () => this.zoomBy(1.25));
    this.input.on('wheel',
      (_p: unknown, _o: unknown, _dx: number, dy: number) => this.zoomBy(dy > 0 ? 1 / 1.12 : 1.12));

    // START and [R] both come back as a full rebuild, so the phase flip is only
    // visible here: drop the curtain over the swap and fade up on the far side
    const showPhase = this.sim.lobby ? 'lobby' : 'live';
    if (!MOBILE && phaseChanged(showPhase)) curtainUp(showPhase === 'live');

    if (this.sim.lobby) {
      prefetchSagaPortraits();
      this.showLobby();
    } else if (this.sim.pregame) {
      // the EBS test card covers the tape wait — unless we're rejoining with
      // a hype card already up (the restored card outranks it)
      prefetchSagaPortraits();
      if (!this.sim.card) showStandby();
      this.feed('🎙 PREGAME — the booth is cutting the hype tapes…', 'event');
    }
    else if (this.sim.simNow < 2000 && !this.sim.ended) {
      this.feed('THE OUTBREAK BEGINS — 14 managers at the treeline, walking in. Last one standing takes pick №1', 'event');
    }
    if (this.sim.ended && this.sim.winner) this.showEndState();
    this.built = true;
    // the phone boot cover lifts only now, with a real world behind it
    const boot = document.getElementById('mboot');
    if (boot) { boot.classList.add('off'); setTimeout(() => boot.remove(), 700); }
  }

  // the pre-show title card: server is armed in the lobby, world frozen at the
  // treeline behind the vignette. Either button starts the broadcast for every
  // connected view at once (server-side reset + fresh welcome).
  //
  // The stream sits on this screen while Matt talks, so it says nothing about
  // the rig — no model slug, no delay, no keybinds. The preflight survives as
  // three lamps: green all the way across means the booth and the voices are
  // real, amber means this is a rehearsal on canned lines.
  private showLobby() {
    const lamp = (label: string, live: boolean) =>
      `<span class="${live ? 'live' : 'mock'}">${label}</span>`;
    document.getElementById('lobby-pre')!.innerHTML =
      lamp('SIGNAL', true) + lamp('BOOTH', net.boothLive) + lamp('VOICES', net.boothTts);

    const wire = (id: string, pregame: boolean) => {
      const b = document.getElementById(id) as HTMLButtonElement;
      b.disabled = false;
      b.onclick = () => {
        net.cmd('start', { pregame });
        document.querySelectorAll<HTMLButtonElement>('#lobby button').forEach(x => x.disabled = true);
        curtainDown();   // the card powers down now; the rebuild lands behind the black
      };
    };
    wire('lobby-start', true);
    wire('lobby-quick', false);
    document.getElementById('lobby')!.classList.add('on');
    document.body.classList.add('lobby');
    // open on the war map instead of wherever the camera director last parked:
    // the whole town, lamps lit, fourteen names waiting at the treeline
    this.cameras.main.setZoom(WIDE_ZOOM);
    this.targetZoom = WIDE_ZOOM;
    this.cameras.main.centerOn(MAP_W / 2, MAP_H / 2);
  }

  // the title-card shot: locked wide, drifting slowly enough that it reads as
  // a held frame rather than a pan. The sim is frozen in the lobby, so without
  // this the picture is a still photograph.
  private lobbyCamera(dt: number) {
    const cam = this.cameras.main;
    cam.setZoom(cam.zoom + (WIDE_ZOOM - cam.zoom) * Math.min(1, dt * 3));
    this.lobbyDrift += dt;
    cam.centerOn(MAP_W / 2 + Math.sin(this.lobbyDrift * 0.16) * 300, MAP_H / 2);
  }

  // ---------- stream event fan-in ----------

  private applyShowEvent(e: ShowEvent, catchUp: boolean) {
    if (!this.built) return;
    const w = this.sim;
    switch (e.t) {
      case 'hit': {
        if (catchUp) break;
        if (e.targetKind === 'survivor') {
          this.views[e.targetId]?.flash();
          this.spawnBlood(e.x, e.y, e.crit ? 14 : 7, false);
          if (e.crit) this.cameras.main.shake(120, 0.004);
          if (e.byKind === 'zombie') this.sfx.bite(this.sfxGain(e.x, e.y));
          else this.sfx.hit(e.byWeapon ?? 'fists', this.sfxGain(e.x, e.y));
        } else {
          this.zViews.get(e.targetId)?.flash();
          this.spawnBlood(e.x, e.y, 6, false);
          this.sfx.hit(e.byWeapon ?? 'fists', this.sfxGain(e.x, e.y));
        }
        break;
      }
      case 'knockdown': {
        if (!catchUp) {
          this.sfx.thud(this.sfxGain(e.x, e.y));
          this.cameras.main.shake(140, 0.0028);
        }
        const name = MANAGERS[e.id].name;
        if (e.byKind === 'survivor') {
          this.feed(`<b>${e.byName}</b> ${pick(DOWN_VERBS)} <b>${name}</b> — down, crawling`);
        } else if (e.byNamed) {
          this.feed(`<b>☠ ${e.byNamed}</b> dragged down <b>${name}</b>`, 'kill');
        } else {
          this.feed(`<b>${name}</b> is down — the horde closes in`, 'kill');
        }
        break;
      }
      case 'recover':
        this.feed(`<b>${MANAGERS[e.id].name}</b> is back on their feet!`, 'good');
        break;
      case 'loot': {
        this.lootSprites.get(e.lootId)?.destroy();
        this.lootSprites.delete(e.lootId);
        if (e.type !== 'snack') {
          const item = e.type === 'medkit' ? 'a med kit' : e.type === 'bat' ? 'a bat' : 'the machete';
          this.feed(`<b>${MANAGERS[e.id].name}</b> grabbed ${item} at ${e.at}`, e.type === 'machete' ? 'good' : '');
        }
        break;
      }
      case 'medkit':
        this.feed(`<b>${MANAGERS[e.id].name}</b> patched up with a med kit`, 'good');
        break;
      case 'pact':
        this.feed(`🤝 <b>${MANAGERS[e.aId].name}</b> + <b>${MANAGERS[e.bId].name}</b> — alliance formed`, 'good');
        if (!catchUp) { this.chipFlash(e.aId, 'pactflash'); this.chipFlash(e.bId, 'pactflash'); }
        break;
      case 'pact-end':
        if (e.betrayal) {
          const victim = e.byId === e.aId ? e.bId : e.aId;
          this.feed(`🔪 BETRAYAL — <b>${MANAGERS[e.byId!].name}</b> turns on <b>${MANAGERS[victim].name}</b>`, 'kill');
          if (!catchUp) { this.chipFlash(e.aId, 'betray'); this.chipFlash(e.bId, 'betray'); }
        } else {
          this.feed(`the <b>${MANAGERS[e.aId].name}</b> + <b>${MANAGERS[e.bId].name}</b> alliance dissolves`, 'event');
        }
        break;
      case 'speech':
        if (!catchUp) this.showBubble(e.id, e.text, e.mood);
        break;
      case 'zkill': {
        if (!catchUp) this.sfx.squelch(this.sfxGain(e.x, e.y));
        const by = MANAGERS[e.byId].name;
        if (e.named) this.feed(`<b>${by}</b> put <b>☠ ${e.named}</b> down for good`, 'kill');
        else if (e.byZKills === 1 || e.byZKills % 4 === 0) {
          this.feed(`<b>${by}</b> has put down ${e.byZKills} walker${e.byZKills > 1 ? 's' : ''}`);
        }
        break;
      }
      case 'death': {
        if (!catchUp) {
          this.sfx.sting();
          this.cameras.main.shake(260, 0.005);
        }
        const name = MANAGERS[e.id].name;
        switch (e.cause) {
          case 'horde': this.feed(`<b>${name}</b> ${pick(HORDE_VERBS)}`, 'kill'); break;
          case 'revenge': this.feed(`💀 REVENGE — <b>${e.byLabel}</b> killed <b>${name}</b>`, 'kill'); break;
          case 'finished': this.feed(`<b>${e.byLabel}</b> ${pick(FINISH_VERBS)} <b>${name}</b>`, 'kill'); break;
          case 'bleed': this.feed(`<b>${name}</b> bled out`, 'kill'); break;
        }
        this.updateAliveCounter();
        this.camTarget = w.agents[e.id];
        this.camHoldUntil = w.simNow + 5200;
        this.camPickAt = w.simNow + 5200;
        break;
      }
      case 'siren':
        if (!catchUp) this.sfx.siren();
        this.feed('🚨 FINAL SIREN — THE WHOLE HORDE CONVERGES', 'event');
        break;
      case 'rise': {
        if (!catchUp) {
          this.sfx.rise();
          if (this.autoCam && !this.ceremony.active) {
            this.camTarget = w.agents[e.id];
            this.camHoldUntil = w.simNow + 3200;
            this.camPickAt = w.simNow + 3200;
          }
        }
        this.feed(`🧟 <b>☠ ${MANAGERS[e.id].name}</b> RISES — the horde grows`, 'event');
        this.updateAliveCounter();
        break;
      }
      case 'zspawn': {
        const z = w.zMap.get(e.zid);
        if (z && !this.zViews.has(e.zid)) this.zViews.set(e.zid, new ZombieView(this, z));
        this.updateAliveCounter();
        break;
      }
      case 'lootspawn': {
        this.add.rectangle(e.x, e.y, 20, 16, 0x6b563a).setStrokeStyle(1, 0x8a755a).setDepth(-5);
        for (const it of e.items) {
          this.lootSprites.set(it.id, this.add.image(it.x, it.y, `loot-${it.type}`).setScale(2).setDepth(-4));
        }
        if (!catchUp) this.sfx.thud(1);
        this.feed('📦 SUPPLY DROP DOWN — med kits and steel up for grabs', 'event');
        break;
      }
      case 'worldevent': {
        if (e.kind === 'supply') {
          this.feed(`📦 SUPPLY DROP INBOUND — flare spotted near the ${e.poiName}`, 'event');
          if (!catchUp) {
            const flare = this.add.circle(e.x!, e.y!, 7, 0xe8b23c).setDepth(2600);
            this.tweens.add({ targets: flare, alpha: 0.25, scale: 2.2, duration: 320, yoyo: true, repeat: 12 });
            this.time.delayedCall(9000, () => flare.destroy());
            this.sfx.whistle();
          }
        } else if (e.kind === 'breach') {
          this.feed(`🧟 HORDE BREACH — they're pouring in from the ${e.side}`, 'event');
        } else {
          if (!catchUp) this.sfx.powerDown();
          document.getElementById('blackout')!.classList.add('on');
          this.feed('🌑 BLACKOUT — the grid is down, and they hunt in the dark', 'event');
        }
        break;
      }
      case 'blackout-end':
        document.getElementById('blackout')!.classList.remove('on');
        this.feed('💡 the grid sputters back to life', 'event');
        break;
      case 'scent':
        if (e.announce) this.feed('⚡ THE HORDE CATCHES A SCENT — RUN', 'event');
        break;
      case 'gameover':
        this.endGame(e.winnerId, e.allDead, e.order);
        break;
      // ---- presentation beats from the show runner ----
      case 'killcam': {
        this.booth.killcamStarted();    // the death owns the air, mid-word
        this.camTarget = w.agents[e.id];
        this.camHoldUntil = w.simNow + 5200;
        this.camPickAt = w.simNow + 5200;
        this.targetZoom = 1.7;          // killcam punch-in
        break;
      }
      case 'card-open': {
        hideStandby();                  // the tapes are rolling
        this.pendingEstablishAt = 0;
        this.booth.cardOpened(e.card.tag, e.card.kind === 'hype' ? 'howie' : null);
        this.ceremony.open(e.card);
        if (e.card.kind === 'board') this.outroTheme = true;
        break;
      }
      case 'card-count':
        this.ceremony.count(e.ms);
        break;
      case 'card-close': {
        this.ceremony.close(e.tag, e.hard);
        this.booth.cardClosed(e.tag, e.hard);
        this.hotBeat = null;            // the world the card froze is old news
        this.pendingEstablishAt = this.realNow + 700;
        break;
      }
      case 'board-lock': {
        const m = MANAGERS[e.id];
        this.bigBoard.lock(e.pick, m.name, e.icon, m.c1);
        if (!catchUp) this.sfx.gong();
        break;
      }
      case 'hot':
        this.hotBeat = { agent: w.agents[e.id], kind: e.kind, realAt: this.realNow };
        break;
      case 'pregame':
        if (!e.on) { hideStandby(); this.feed('🧟 THE OUTBREAK BEGINS', 'event'); }
        break;
    }
  }

  // ---------- main loop ----------

  // Which music cue the moment calls for. NOTE the winner test is `winner`,
  // not `ended`: `ended` flips true at the THIRTEENTH DEATH, so gating on it
  // played the victory fanfare over the final memorial card — the most loaded
  // ceremony of the night got a celebration instead of the dirge. The winner
  // isn't real until the gameover event lands. From there the fanfare belongs
  // to the champion beat alone; the postgame boards and the outro shot ride
  // the title theme out.
  private musicCue(): Cue | null {
    const c = this.ceremony.showing;
    if (c === 'obit') return 'dirge';
    if (this.sim.lobby || this.sim.pregame || c === 'hype') return 'title';
    if (this.outroTheme) return 'title';
    if (this.sim.winner) return 'fanfare';
    return 'bed';
  }

  // How far the score yields to the booth. The outbreak's banter is sparse and
  // lands over a near-silent bed, so it can afford to flatten the music. The
  // tale of the tape can't: it is four unbroken minutes of trailer voice, so
  // the same duck pinned the theme at 0.3 for the ENTIRE roll — measured, not
  // estimated: 100% of samples with a hype card up had the booth live, master
  // never once climbing off the floor. The theme the lobby sells the show with
  // was down 10dB the whole time the show was actually being sold. A hype
  // package is mixed the other way round: the voice rides ON the music.
  private musicDuck(): number {
    if (!this.booth.speechActive || this.booth.muted) return 1;
    return this.ceremony.showing === 'hype' ? 0.82 : 0.3;
  }

  // The world's room tone. Full whenever the world is the shot; way down under
  // the saga stage, which is a full-bleed takeover — there is no town on camera
  // to have wind in it. At its usual 0.195 the bed would sit level with the
  // theme under the tapes, which is the last thing a hype package wants.
  private ambienceLevel(): number {
    return this.ceremony.showing === 'hype' ? 0.15 : 1;
  }

  update(_: number, deltaMs: number) {
    const realDt = Math.min(deltaMs, 50) / 1000;
    this.realNow += realDt * 1000;
    net.update(realDt * 1000);
    // cheap identity check — the balances only change when a poll lands, and
    // this runs even before the match is built (and survives scene restarts)
    renderCostMeter(net.usage);
    this.theBook.update();
    if (!this.built) return;
    const w = this.sim;

    this.ceremony.update(realDt);
    this.jukebox.update(this.musicCue(), this.musicDuck());
    this.sfx.setAmbience(this.ambienceLevel());

    // the veil lifts on the outro: reveal once the air has been card-free for
    // a beat. Gaps BETWEEN postgame cards are a frame long, so this only fires
    // when the last one is done — and a server that queues no postgame at all
    // still gets its banner 1.5s after the finale.
    if (this.sim.winner && !this.endShown) {
      this.endQuiet = this.ceremony.active ? 0 : this.endQuiet + realDt * 1000;
      if (this.endQuiet > 1500) this.revealEnd();
    }

    const t = w.simNow / 1000 | 0;
    document.getElementById('clock')!.textContent =
      `${t / 60 | 0}:${String(t % 60).padStart(2, '0')}`;
    // broadcast-buffer health: seconds of future in hand. Green = healthy,
    // red = starving (the client auto-widens its delay before it stutters).
    // A negative render clock means the delay buffer is still filling after
    // a fresh match start — show the on-air countdown instead of dead air.
    const bufEl = document.getElementById('buf')!;
    const bufS = net.bufferAheadMs / 1000;
    if (net.delayMs > 0 && net.renderClock < 0) {
      bufEl.textContent = `on air in ${Math.ceil(-net.renderClock / 1000)}s`;
      bufEl.style.color = 'var(--amber, #e8b23c)';
    } else {
      bufEl.textContent = net.delayMs > 0 ? bufS.toFixed(1) + 's' : 'live';
      bufEl.style.color = net.delayMs === 0 ? '' : bufS < 1 ? 'var(--blood)' : 'var(--toxic)';
    }

    // post-card breather establishes wide unless another card follows
    if (this.pendingEstablishAt && this.realNow >= this.pendingEstablishAt) {
      this.pendingEstablishAt = 0;
      if (!this.ceremony.active && !w.ended) this.startEstablish(3800);
    }
    // quiet stretch: cut to the war-map wide shot now and then
    if (this.autoCam && !this.ceremony.active && !w.ended &&
        w.simNow - w.lastDamage > 14000 && this.realNow >= this.nextEstablishAt) {
      this.startEstablish(4500);
    }

    this.townArt.update({ agents: w.agents, zombies: w.zombies }, realDt);
    this.night.update(realDt);
    this.sfx.update(realDt, w.livingHorde(), w.sirenOn && !w.ended);
    this.updateCamera(realDt);
    // labels counter-scale once the camera zooms below 1× — a wide shot where
    // you can't tell who anyone is defeats the point of a wide shot. They also
    // grow toward the full-town wide: 0.9× type was legible on the old map,
    // but WIDE_ZOOM shrank with the bigger map and turned it to mush. Keep the
    // ramp gentle — past ~1.15× the tags out-bulk the sprites they belong to
    const z = this.cameras.main.zoom;
    if (MOBILE) {
      // fixed zoom → one fixed counter-scale: names land ~11 CSS px on any
      // phone (scale × zoom cancels), no wideness ramp to compute
      this.labelScale = 1.25 / z;
    } else {
      const wideness = Phaser.Math.Clamp((0.9 - z) / (0.9 - WIDE_ZOOM), 0, 1);
      this.labelScale = Math.max(1, (0.9 + 0.25 * wideness) / z);
    }
    for (const v of this.views) v.sync(w.simNow, this.labelScale);
    for (const v of this.zViews.values()) v.sync(w.simNow, this.labelScale);
    this.updateBubbles();
    this.drawMinimap();
    this.updateRail();
  }

  // ---------- speech bubbles ----------

  private showBubble(id: number, text: string, mood: string) {
    this.bubbles.get(id)?.box.destroy();
    this.bubbles.delete(id);
    const a = this.sim.agents[id];
    if (!a || a.state === 'dead' || a.risen) return;
    const edges: Record<string, number> = {
      panic: 0xe2422c, boast: 0x8fe23f, grim: 0x8fa084, chat: 0xd8d4c2,
    };
    const edge = edges[mood] ?? 0xd8d4c2;
    const t = this.add.text(0, -4, text, {
      fontFamily: 'Menlo, monospace', fontSize: '9px', color: '#e9e5d3',
      wordWrap: { width: 130 },
    }).setResolution(3).setOrigin(0.5, 1);
    const bw = t.width + 10, bh = t.height + 7;
    const gfx = this.add.graphics();
    gfx.fillStyle(0x0d120c, 0.88);
    gfx.fillRoundedRect(-bw / 2, -bh, bw, bh, 3);
    gfx.fillTriangle(-4, -1, 4, -1, 0, 5);   // tail down toward the speaker
    gfx.lineStyle(1, edge, 0.9);
    gfx.strokeRoundedRect(-bw / 2, -bh, bw, bh, 3);
    const box = this.add.container(a.x, a.y - 56, [gfx, t]).setDepth(3200);
    this.bubbles.set(id, { box, born: this.realNow, dur: 2400 + text.length * 45 });
  }

  private updateBubbles() {
    const ls = this.labelScale;
    for (const [id, b] of this.bubbles) {
      const a = this.sim.agents[id];
      const age = this.realNow - b.born;
      if (age > b.dur || !a || a.state === 'dead' || a.risen) {
        b.box.destroy();
        this.bubbles.delete(id);
        continue;
      }
      // ride above the name tag, which counter-scales against the zoom
      b.box.setPosition(a.x, a.y - 56 - 16 * (ls - 1)).setScale(ls);
      b.box.setAlpha(age < 120 ? age / 120 : age > b.dur - 350 ? (b.dur - age) / 350 : 1);
    }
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

  private interest(a: RepAgent): number {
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

  private updateCamera(dt: number) {
    if (MOBILE) { this.mobileCamera(dt); return; }
    const w = this.sim;
    if (w.lobby) { this.lobbyCamera(dt); return; }
    if (w.ended && !this.ceremony.active) return;
    const cam0 = this.cameras.main;

    if (this.establishActive) {
      if (this.realNow >= this.establishUntil || this.ceremony.active) {
        this.establishActive = false;
        this.targetZoom = this.preEstablishZoom;
      } else {
        cam0.setZoom(cam0.zoom + (WIDE_ZOOM - cam0.zoom) * Math.min(1, dt * 3.5));
        // the map is wider than the widest shot — center the war map on the
        // survivors' centroid (camera bounds clamp the edges)
        const alive = w.livingSurvivors();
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

    if (this.autoCam && !this.ceremony.active && w.simNow >= this.camPickAt) {
      this.camPickAt = w.simNow + 400;
      // HINDSIGHT: the buffer contains the future. If a kill, knockdown or
      // hot beat lands within the next ~1.3s of the viewer timeline, cut to
      // its subject now — the camera is already there when the blow falls.
      const coming = net.peekBeat(1300);
      if (coming) {
        const subject = w.agents[coming.id];
        if (subject && subject.state !== 'dead' && this.camTarget !== subject) {
          this.camTarget = subject;
          this.camHoldUntil = w.simNow + 4000;
        }
      }
      // a live beat owns the camera: the booth is yelling about it, show it.
      // 12s covers the stinger plus the live call actually playing out
      const beat = this.hotBeat;
      const beatAgent = !coming && beat && this.realNow - beat.realAt < 12000 &&
        beat.agent.state !== 'dead' ? beat.agent : null;
      const alive = w.livingSurvivors();
      // the booth is talking about someone specific — show them. Beats and
      // pre-cuts still outrank a mention; this is what makes the commentary
      // and the shot agree during ambient stretches.
      const onAir = this.booth.onAirWho;
      const onAirAgent = !coming && !beatAgent && onAir
        ? onAir.map(i => w.agents[i]).find(a => a && a.state !== 'dead') ?? null
        : null;
      if (coming) {
        // pre-cut holds until the beat itself arrives and takes over
      } else if (beatAgent) {
        if (this.camTarget !== beatAgent) {
          this.camTarget = beatAgent;
          this.camHoldUntil = w.simNow + 4000;
        }
      } else if (onAirAgent) {
        if (this.camTarget !== onAirAgent) this.camTarget = onAirAgent;
        // keep extending through the line (and the gap to the next one) so
        // the interest score can't yank the shot away mid-sentence
        this.camHoldUntil = Math.max(this.camHoldUntil, w.simNow + 2600);
      } else if (alive.length) {
        let best = alive[0], bs = -1;
        for (const a of alive) {
          const s = this.interest(a);
          if (s > bs) { bs = s; best = a; }
        }
        if (!this.camTarget || this.camTarget.state === 'dead') {
          if (!this.camTarget || w.simNow >= this.camHoldUntil) {
            this.camTarget = best;
            this.camHoldUntil = w.simNow + 3500;
          }
        } else if (w.simNow >= this.camHoldUntil &&
                   bs > this.interest(this.camTarget) + 3) {
          this.camTarget = best;
          this.camHoldUntil = w.simNow + 3500;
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
  private shotZoom(t: RepAgent): number {
    const beat = this.hotBeat;
    if (beat?.agent === t && this.realNow - beat.realAt < 8000) {
      return beat.kind === 'down' ? 1.6 : 1.45;
    }
    if (t.state === 'fight' || this.sim.zombiesNear(t.x, t.y, 200).length >= 2) return 1.25;
    if (t.state === 'flee') return 1.0;
    return 0.85;
  }

  // ---------- mobile follow cam (companion LIVE tab, ?follow=N) ----------

  // the follow ladder: your agent while they draw breath, your named zombie
  // once you turn — and when the story ends (corpse that never rose, zombie
  // put down for good) the camera sits with the body, which also lands a
  // rejoin-after-death on the right spot instead of wherever the camera was
  private followTarget(): { x: number; y: number } | null {
    const a = this.sim.agents[FOLLOW];
    if (!a) return null;
    if (a.state !== 'dead') return a;
    if (a.risen) {
      const z = this.sim.zombies.find(z => z.named?.index === FOLLOW);
      if (z) return z;   // wandering, or down for good — their story ended there
    }
    return a;            // corpse — the rise, if it comes, happens right here
  }

  private onMobileResize(sz: { width: number; height: number }) {
    this.mobileZoom = followZoom(sz.width, sz.height);
    this.cameras.main.setZoom(this.mobileZoom);
  }

  private mobileCamera(dt: number) {
    const cam = this.cameras.main;
    const t = this.followTarget();
    if (t) {
      const k = Math.min(1, dt * 3.2);
      cam.scrollX += ((t.x - cam.width / 2) - cam.scrollX) * k;
      cam.scrollY += ((t.y - cam.height / 2) - cam.scrollY) * k;
    }
    this.updateMobileChip();
  }

  private pickFor(id: number): number {
    return this.sim.locks.find(l => l.id === id)?.pick ?? 0;
  }

  private updateMobileChip() {
    const w = this.sim;
    const a = w.agents[FOLLOW];
    let txt = '';
    if (!a) txt = '';
    else if (w.lobby) txt = 'STANDING BY — the show hasn\'t started';
    else if (w.pregame) txt = '📼 HYPE TAPES ROLLING — eyes on the stream';
    else if (w.ended && w.winner) {
      txt = w.winner.id === FOLLOW
        ? `🏆 YOU ${w.winner.allDead ? 'FELL LAST' : 'SURVIVE'} — PICK №1 IS YOURS`
        : `🏁 ${w.agents[w.winner.id]?.name ?? ''} takes pick №1`;
    } else if (a.state !== 'dead') {
      // takeover cards render on the phone too, and their veil covers the
      // chip — no per-kind copy needed here
      txt = `${a.name} · ${Math.max(0, Math.round(a.hp))} HP${a.state === 'down' ? ' · CRAWLING' : ''}`;
    } else if (a.risen) {
      const z = w.zombies.find(z => z.named?.index === FOLLOW);
      txt = z && z.state !== 'dead'
        ? `🧟 ☠ ${a.name} — hunting former friends`
        : `☠ YOUR WATCH HAS ENDED — pick №${this.pickFor(FOLLOW)} locked`;
    } else {
      const pk = this.pickFor(FOLLOW);
      txt = `☠ YOU FELL${pk ? ` — PICK №${pk} LOCKED` : ''}`;
    }
    if (txt !== this.lastChip) {
      this.lastChip = txt;
      document.getElementById('mchip')!.textContent = txt;
    }
  }

  // frame the fight, not just the fighter: bias toward the foe or the pack
  private aimPoint(t: RepAgent): { x: number; y: number } {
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
    if (MOBILE) return;   // no minimap on the phone — the map IS the view
    const g = this.minimapG;
    // the live-bet card borrows this corner; the map yields while it's up.
    // The title card owns the whole screen, so it yields there too.
    if (this.theBook?.cardVisible || this.sim.lobby) { g.clear(); return; }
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
    // the woods band reads dark green; the town floor sits slightly lifted
    g.fillStyle(0x141f0c, 0.9).fillRect(0, 0, 180, MAP_H * s);
    g.fillStyle(0x0a0d08, 1).fillRect(TOWN.x0 * s, TOWN.y0 * s,
      (TOWN.x1 - TOWN.x0) * s, (TOWN.y1 - TOWN.y0) * s);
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
    if (MOBILE) { this.railChips = []; return; }   // rail is display:none — skip the DOM churn
    const rail = document.getElementById('rail')!;
    rail.innerHTML = '';
    this.railChips = this.sim.agents.map(a => {
      const chip = document.createElement('div');
      chip.className = 'chip';
      const hex = '#' + a.def.c1.toString(16).padStart(6, '0');
      chip.innerHTML =
        `<div class="tp"><img class="fc" src="${faceURI(this, a.id, 2)}" alt="">` +
        `<span class="nm" style="color:${hex}">${a.name}</span></div>` +
        `<div class="hpb"><i style="width:100%"></i></div><span class="it"></span>` +
        `<span class="aly"></span>`;
      rail.appendChild(chip);
      return {
        root: chip,
        faceEl: chip.querySelector('.fc') as HTMLImageElement,
        hpEl: chip.querySelector('.hpb i') as HTMLElement,
        itEl: chip.querySelector('.it') as HTMLElement,
        alyEl: chip.querySelector('.aly') as HTMLElement,
        lastHp: 100, lastTint: '', lastItems: '', lastAlly: -1,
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

  // one-shot chip pulse for alliance beats; restartable if the same chip
  // fires twice inside an animation
  private chipFlash(id: number, cls: 'pactflash' | 'betray') {
    const root = this.railChips?.[id]?.root;
    if (!root) return;
    root.classList.remove(cls);
    void root.offsetWidth;
    root.classList.add(cls);
    this.time.delayedCall(1700, () => root.classList.remove(cls));
  }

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
    if (MOBILE) return;
    const agents = this.sim.agents;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i], c = this.railChips[i];
      const hp = Math.round(a.hp);
      if (hp !== c.lastHp) {
        c.lastHp = hp;
        c.hpEl.style.width = Math.max(0, hp) + '%';
        c.hpEl.style.background = hp > 60 ? '#8fe23f' : hp > 30 ? '#e8b23c' : '#e2422c';
      }
      const tint = a.state === 'dead' ? '' : railTint(a.state);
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
      const ally = a.state === 'dead' ? -1 : a.allyId ?? -1;
      if (ally !== c.lastAlly) {
        c.lastAlly = ally;
        if (ally >= 0) {
          const hex = '#' + MANAGERS[ally].c1.toString(16).padStart(6, '0');
          c.alyEl.innerHTML =
            `<img src="${faceURI(this, ally, 2)}" style="border-color:${hex}" alt="">🤝`;
          c.alyEl.classList.add('on');
        } else {
          c.alyEl.classList.remove('on');
        }
      }
    }
  }

  // ---------- effects ----------

  spawnBlood(x: number, y: number, n: number, pool: boolean) {
    if (n > 0) this.bloodEmitter.explode(n, x, y);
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

  // ---------- feed & endgame ----------

  feed(html: string, cls = '') {
    if (MOBILE) return;   // the ticker is hidden — skip the DOM churn
    const div = document.createElement('div');
    div.className = 'feed-item ' + cls;
    div.innerHTML = html;
    this.feedEl.prepend(div);
    while (this.feedEl.children.length > 7) this.feedEl.lastChild!.remove();
    let i = 0;
    for (const c of this.feedEl.children) (c as HTMLElement).style.opacity = String(1 - (i++ * 0.11));
  }

  updateAliveCounter() {
    if (MOBILE) return;
    document.getElementById('alive')!.textContent = String(this.sim.livingSurvivors().length);
    document.getElementById('horde')!.textContent = String(this.sim.livingHorde());
  }

  setSpeed(n: number) {
    net.cmd('speed', { n });
    if (net.role === 'producer') {
      document.getElementById('speed')!.textContent = n + '×';
    }
  }

  // rejoin after the match ended: reconstruct the winner screen
  private showEndState() {
    const w = this.sim.winner!;
    const order = this.sim.elim.map(id => {
      const a = this.sim.agents[id];
      return { id, zKills: a.zKills, kills: a.kills };
    });
    this.endGame(w.id, w.allDead, order);
  }

  // The banner and the draft-order panel are BUILT at gameover but not shown:
  // the postgame cards own the screen for the next minute, and at 80% veil
  // opacity a 64px winner banner ghosts straight through them — worse, the
  // corner panel would print the whole draft order before THE ORDER IS SET
  // gets to reveal it. update() lifts them once the cards are done (or 1.5s
  // after gameover if no postgame ever arrives).
  private revealEnd() {
    if (this.endShown) return;
    this.endShown = true;
    document.getElementById('banner')!.style.display = 'block';
    document.getElementById('order')!.style.display = 'block';
  }

  private endGame(winnerId: number, allDead: boolean,
                  order: { id: number; zKills: number; kills: number }[]) {
    const winner = this.sim.agents[winnerId];
    this.targetZoom = 1.6;

    document.getElementById('winner')!.textContent =
      winner.name + (allDead ? ' FELL LAST' : ' SURVIVES');

    const rows = allDead
      ? order.slice().reverse()
      : [{ id: winnerId, zKills: winner.zKills, kills: winner.kills }, ...order.slice().reverse()];
    const orderEl = document.getElementById('order')!;
    orderEl.innerHTML = '<div style="color:#e9e5d3;letter-spacing:.2em;margin-bottom:6px">DRAFT ORDER</div>' +
      rows.map((r, i) =>
        `<div><span class="pk">${String(i + 1).padStart(2, '0')}</span> <b>${MANAGERS[r.id].name}</b>` +
        `${r.zKills ? ` <span style="color:#8fe23f">🧟${r.zKills}</span>` : ''}` +
        `${r.kills ? ` <span style="color:#e2422c">✕${r.kills}</span>` : ''}</div>`).join('');

    if (!MOBILE) {
      this.cameras.main.pan(winner.x, winner.y, 1200, 'Sine.easeInOut');
      this.cameras.main.zoomTo(1.6, 1200, 'Sine.easeInOut');
    }
    this.feed(allDead
      ? `🏆 nobody made it out — <b>${winner.name}</b> outlasted them all, takes PICK №1`
      : `🚁 EXTRACTION — <b>${winner.name}</b> SURVIVES THE NIGHT, takes PICK №1`, 'good');
  }
}
