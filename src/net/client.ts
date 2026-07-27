// The broadcast net client: one WebSocket to the authoritative sidecar, a
// ring buffer of snapshots/events, and a render clock that trails the live
// edge by the chosen delay. The scene registers as the view; the Booth
// scheduler hangs off the same clock. Reloading the page is just a viewer
// rejoining — the server replays enough stream to refill the buffer.
//
// URL knobs: ?role=producer (0 delay + command rights; deployed rigs also
// need &key=PRODUCER_KEY) · ?delay=SECONDS ·
// ?ws=PORT (dev: point at a BOOTH_PORT sidecar without disturbing the rig on 7777)
// The sidecar host follows the page's own host, so a phone on the LAN
// (vite --host, page at http://192.168.x.x:5173) reaches the same machine.
import type {
  BankMsg, ClientMsg, FullState, LineMsg, MarketMsg, MarketProgMsg,
  MarketResultMsg, Role, ServerMsg, ShowEvent, SnapMsg, UsageInfo,
} from '../sim/protocol.ts';
import { ClientWorld } from './replica';

export type BookMsg = MarketMsg | MarketProgMsg | MarketResultMsg | BankMsg;

// dev: vite serves the page (:5173) and the sidecar rides :7777 next door,
// ?ws=PORT retargets it. deployed: the sidecar serves the page itself, so the
// socket is simply the page's own origin — wss whenever the page is https.
const WS_OVERRIDE = new URLSearchParams(location.search).get('ws');
const BOOTH_URL =
  WS_OVERRIDE ? `ws://${location.hostname || 'localhost'}:${WS_OVERRIDE}`
  : location.port === '5173' ? `ws://${location.hostname}:7777`
  : location.hostname ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`
  : 'ws://localhost:7777';
// the real broadcast delay: viewers trail the live edge by 15s (URL ?delay=
// overrides); the producer view rides at 0
const DEFAULT_OBS_DELAY_S = 15;

export interface NetView {
  applyShowEvent(e: ShowEvent, catchUp: boolean): void;
  onWelcome(): void;               // (re)build the scene from the replica
  onStatus(text: string, color: string): void;
}

export interface BoothSink {
  schedule(line: LineMsg): void;
  dropLines(ids: number[]): void;
  update(renderClock: number): void;
  reset(): void;
}

export class NetClient {
  readonly role: Role;
  readonly delayMs: number;
  world = new ClientWorld();
  ready = false;
  connected = false;
  renderClock = 0;
  liveStream = 0;
  welcomeKey: FullState | null = null;
  // latest OpenRouter/ElevenLabs balances; a new object each poll, so the
  // scene can cheaply spot a change by identity. Null until the first arrives
  // (or forever, when the sidecar is running without either key).
  usage: UsageInfo | null = null;
  // booth preflight from the welcome — the lobby screen shows these so a
  // mock-mode boot can't be mistaken for the real show before START
  boothLive = false;
  boothTts = false;
  boothModel = '';

  private ws: WebSocket | null = null;
  // producer key (?key=...) — deployed rigs demote keyless producer joins
  private key: string | null = null;
  private view: NetView | null = null;
  private booth: BoothSink | null = null;
  // welcome restarts the scene, which replaces the Booth — lines that arrive
  // before the new one attaches (the welcome replay, or a live line racing
  // the restart, like tape №1 of an instant pregen pregame) are held here so
  // they don't die with the doomed instance
  private pendingLines: LineMsg[] = [];
  private restartPending = false;
  private snaps: SnapMsg[] = [];
  private events: { stream: number; e: ShowEvent }[] = [];
  // book traffic (markets/results/balances) buffered for pull-draining at the
  // render clock — TheBook overlay re-seeds from welcomeKey.book on restart,
  // then drains this, so nothing rides a doomed instance
  private bookMsgs: BookMsg[] = [];
  private lastSnapLocal = 0;
  private paused = false;
  private effectiveDelayMs = 0;    // widens automatically if the buffer starves
  private starvedMs = 0;

  constructor() {
    const q = new URLSearchParams(location.search);
    this.role = q.get('role') === 'producer' ? 'producer' : 'obs';
    this.key = q.get('key');
    const delayS = q.has('delay') ? Number(q.get('delay')) : (this.role === 'producer' ? 0 : DEFAULT_OBS_DELAY_S);
    this.delayMs = Math.max(0, Math.min(45, isNaN(delayS) ? 0 : delayS)) * 1000;
    this.effectiveDelayMs = this.delayMs;
    this.connect();
  }

  // seconds of buffered future beyond the render clock — the producer view
  // shows this as broadcast-buffer health
  get bufferAheadMs(): number {
    const newest = this.snaps.length ? this.snaps[this.snaps.length - 1].stream : this.renderClock;
    return Math.max(0, newest - this.renderClock);
  }

  // hindsight camera: the next big beat inside the buffered future — the
  // renderer knows what's about to happen and cuts to it before it lands.
  // Only beats the BOOTH covers qualify: deaths (killcam + obit follow) and
  // hot beats (stinger + live call). A rate-limited knockdown the booth stays
  // quiet about gets no hard cut — a dramatic shot with unrelated commentary
  // over it reads worse than catching it on the drift.
  peekBeat(aheadMs: number): { id: number; kind: string } | null {
    const until = this.renderClock + aheadMs;
    for (const { stream, e } of this.events) {
      if (stream <= this.renderClock) continue;
      if (stream > until) break;   // sorted on drain; close enough pre-sort
      if (e.t === 'killcam' || e.t === 'death') return { id: e.id, kind: 'death' };
      if (e.t === 'hot') return { id: e.id, kind: e.kind };
    }
    return null;
  }

  attach(view: NetView, booth: BoothSink) {
    this.view = view;
    this.booth = booth;
    if (this.restartPending) {
      this.restartPending = false;
      booth.update(this.renderClock);   // prime its clock before the stale check
      for (const L of this.pendingLines) booth.schedule(L);
      this.pendingLines = [];
    }
  }

  // book messages due at the render clock — pulled by TheBook each frame
  drainBook(): BookMsg[] {
    this.bookMsgs.sort((a, b) => a.stream - b.stream);
    const due: BookMsg[] = [];
    while (this.bookMsgs.length && this.bookMsgs[0].stream <= this.renderClock) {
      due.push(this.bookMsgs.shift()!);
    }
    return due;
  }

  cmd(cmd: 'start' | 'pause' | 'resume' | 'speed' | 'restart' | 'skip' | 'void' | 'seal' | 'unseal',
      extra: { n?: number; pregame?: boolean } = {}) {
    // start is open to every view (the server enforces the same); the rest
    // of the deck stays producer-only
    if ((cmd !== 'start' && this.role !== 'producer') || !this.connected) return;
    this.ws!.send(JSON.stringify({ t: 'cmd', cmd, ...extra } satisfies ClientMsg));
  }

  private connect() {
    const ws = new WebSocket(BOOTH_URL);
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.ws!.send(JSON.stringify({
        t: 'join', role: this.role, delayMs: this.delayMs,
        ...(this.key ? { key: this.key } : {}),
      } satisfies ClientMsg));
    };
    ws.onmessage = ev => this.onMessage(JSON.parse(ev.data));
    ws.onclose = () => {
      this.connected = false;
      this.ready = false;
      this.view?.onStatus('OFF', '#5c6b54');
      setTimeout(() => this.connect(), 3000);
    };
    ws.onerror = () => ws.close();
  }

  private onMessage(msg: ServerMsg) {
    switch (msg.t) {
      case 'welcome': {
        this.snaps = [];
        this.events = [];
        this.bookMsgs = [];
        this.booth?.reset();
        this.world.initFromKey(msg.key);
        this.welcomeKey = msg.key;
        this.boothLive = msg.live;
        this.boothTts = msg.tts;
        this.boothModel = msg.model;
        this.liveStream = msg.stream;
        this.lastSnapLocal = performance.now();
        this.renderClock = Math.max(msg.keyStream, msg.stream - this.delayMs);
        this.paused = false;
        // onWelcome() below restarts the scene — buffer lines for the booth
        // that create() will attach (the replay right here included)
        this.restartPending = true;
        this.pendingLines = [];
        for (const m of msg.replay) this.onMessage(m);
        // events already behind the render clock apply as catch-up state
        this.drainEvents(true);
        this.ready = true;
        this.view?.onStatus(msg.live ? 'LIVE' : 'MOCK', msg.live ? '#8fe23f' : '#e8b23c');
        this.view?.onWelcome();
        break;
      }
      case 'snap': {
        this.snaps.push(msg);
        // hard cap: update() prunes at the render clock, but a slept mobile
        // frame (companion LIVE tab hidden) never updates while the ws keeps
        // delivering — 600 snaps ≈ 50s outlasts the deepest 45s delay
        if (this.snaps.length > 600) this.snaps.shift();
        this.liveStream = msg.stream;
        this.lastSnapLocal = performance.now();
        break;
      }
      case 'evt': {
        this.events.push({ stream: msg.stream, e: msg.e });
        break;
      }
      case 'line': {
        if (this.restartPending) this.pendingLines.push(msg);
        else this.booth?.schedule(msg);
        break;
      }
      case 'line-drop': {
        if (this.restartPending) {
          const drop = new Set(msg.ids);
          this.pendingLines = this.pendingLines.filter(L => !drop.has(L.id));
        }
        this.booth?.dropLines(msg.ids);
        break;
      }
      case 'usage': {
        const { t, ...u } = msg;
        this.usage = u;
        break;
      }
      case 'market': case 'market-prog': case 'market-result': case 'bank': {
        this.bookMsgs.push(msg);
        break;
      }
      case 'pause': {
        this.paused = msg.on;
        this.liveStream = msg.stream;
        this.lastSnapLocal = performance.now();
        break;
      }
      case 'reset': {
        // a fresh welcome follows and rebuilds everything; lines the server
        // sends while rebuilding already belong to the next scene's booth
        this.ready = false;
        this.restartPending = true;
        this.pendingLines = [];
        break;
      }
    }
  }

  private drainEvents(catchUp: boolean) {
    this.events.sort((a, b) => a.stream - b.stream);
    while (this.events.length && this.events[0].stream <= this.renderClock) {
      const { e } = this.events.shift()!;
      this.world.applyEvent(e);
      this.view?.applyShowEvent(e, catchUp);
    }
  }

  // called once per frame by the scene
  update(dtMs: number) {
    if (!this.ready) return;

    // live-edge estimate advances between snapshots unless the server paused
    const liveEst = this.liveStream + (this.paused ? 0 : performance.now() - this.lastSnapLocal);
    const target = liveEst - this.effectiveDelayMs;
    this.renderClock += dtMs;
    const err = target - this.renderClock;
    if (Math.abs(err) > 2000) this.renderClock = target;          // hard resync
    else this.renderClock += err * Math.min(1, dtMs / 1000);      // gentle drift correction
    // never past the newest real snapshot — the renderer does not extrapolate
    const newest = this.snaps.length ? this.snaps[this.snaps.length - 1].stream : this.renderClock;
    this.renderClock = Math.min(this.renderClock, newest);
    // buffer starving (ws hiccup): widen the delay rather than stutter at the
    // edge — a slightly later broadcast beats a broken one
    if (this.delayMs > 0 && !this.paused) {
      if (target > newest + 120) this.starvedMs += dtMs;
      else this.starvedMs = 0;
      if (this.starvedMs > 800 && this.effectiveDelayMs < this.delayMs + 5000) {
        this.effectiveDelayMs += 500;
        this.starvedMs = 0;
        console.warn(`[net] buffer starved — widening delay to ${this.effectiveDelayMs}ms`);
      }
    }

    this.drainEvents(false);

    // interpolate the replica at the render clock
    let i = this.snaps.length - 1;
    while (i > 0 && this.snaps[i].stream > this.renderClock) i--;
    if (i >= 0 && this.snaps.length) {
      const s0 = this.snaps[i];
      const s1 = this.snaps[i + 1] ?? null;
      if (s0.stream <= this.renderClock || !this.world.agents.length) {
        this.world.applySnaps(s0, s1, this.renderClock);
      }
    }
    // prune stale buffer (keep a little history for late brackets)
    while (this.snaps.length > 2 && this.snaps[1].stream < this.renderClock - 2000) this.snaps.shift();

    this.booth?.update(this.renderClock);
  }
}

export const net = new NetClient();
