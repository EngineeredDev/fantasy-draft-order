import type { OutbreakScene } from '../scenes/OutbreakScene';
import { MANAGERS } from '../data/managers';

export interface BoothLine { s: 'brick' | 'howie'; t: string }
export interface HypeTape { name: string; lines: BoothLine[] }

interface Utter { s: 'brick' | 'howie'; text: string; tag?: string }

const BOOTH_URL = 'ws://localhost:7777';
const REQUEST_WAIT_MS = 15000;   // how long a card holds for lines still being generated

// estimated speech length — used when muted / headless, and as a watchdog
const estMs = (text: string) => 600 + text.split(/\s+/).length * 340;

// Client for the commentary sidecar: streams sim events out, queues Brick &
// Howie lines back through TTS + captions. Fully optional — if the sidecar
// isn't running, the show plays exactly as it did in Phase 2.
export class Booth {
  connected = false;
  muted = false;

  private scene: OutbreakScene;
  private ws: WebSocket | null = null;
  private destroyed = false;
  private queue: Utter[] = [];
  private speaking: Utter | null = null;
  private stored = new Map<string, Utter[]>();     // tagged lines waiting for their card
  private awaiting = new Map<string, number>();    // tag -> deadline for in-flight request
  private closed = new Set<string>();              // cards already gone — drop late lines
  private openTag: string | null = null;           // tag of the card currently on screen
  private watchdog = 0;
  private capHide = 0;
  private voiceBrick: SpeechSynthesisVoice | null = null;
  private voiceHowie: SpeechSynthesisVoice | null = null;

  private capEl = document.getElementById('captions')!;
  private statusEl = document.getElementById('booth')!;

  constructor(scene: OutbreakScene) {
    this.scene = scene;
    this.pickVoices();
    if ('speechSynthesis' in window) {
      speechSynthesis.onvoiceschanged = () => this.pickVoices();
    }
    this.connect();
  }

  private pickVoices() {
    if (!('speechSynthesis' in window)) return;
    const en = speechSynthesis.getVoices().filter(v => v.lang.startsWith('en'));
    if (!en.length) return;
    this.voiceBrick = en.find(v => /Daniel|Alex|Aaron|Fred|Arthur/i.test(v.name)) ?? en[0];
    this.voiceHowie = en.find(v => v !== this.voiceBrick && /Rocko|Reed|Gordon|Samantha|Karen/i.test(v.name))
      ?? en.find(v => v !== this.voiceBrick) ?? this.voiceBrick;
  }

  private connect() {
    if (this.destroyed) return;
    const ws = new WebSocket(BOOTH_URL);
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.setStatus('LIVE', '#8fe23f');
      ws.send(JSON.stringify({
        t: 'hello',
        managers: MANAGERS.map(m => ({ name: m.name, agg: m.agg, lck: m.lck, cwd: m.cwd })),
        pregame: this.scene.pregameWait,
      }));
    };
    ws.onmessage = e => this.onMessage(JSON.parse(e.data));
    ws.onclose = () => {
      const was = this.connected;
      this.connected = false;
      this.setStatus('OFF', '#5c6b54');
      if (was || this.scene.pregameWait) this.scene.boothOffline();
      if (!this.destroyed) setTimeout(() => this.connect(), 4000);
    };
    ws.onerror = () => ws.close();
  }

  private setStatus(text: string, color: string) {
    this.statusEl.textContent = text;
    this.statusEl.style.color = color;
  }

  private onMessage(msg: any) {
    if (msg.t === 'status' && !msg.live) this.setStatus('MOCK', '#e8b23c');
    else if (msg.t === 'line') {
      // untagged banter — drop it rather than let a backlog build up
      if (this.queue.filter(u => !u.tag).length >= 2) return;
      this.queue.push({ s: msg.s, text: msg.text });
      this.pump();
    } else if (msg.t === 'lines') {
      if (this.closed.has(msg.tag)) return;        // card already gone — too late
      const utters: Utter[] = msg.lines.map((L: BoothLine) => ({ s: L.s, text: L.t, tag: msg.tag }));
      this.awaiting.delete(msg.tag);
      if (msg.tag === this.openTag) { this.queue.push(...utters); this.pump(); }
      else this.stored.set(msg.tag, utters);
    } else if (msg.t === 'hype') {
      const tapes = msg.tapes as HypeTape[];
      tapes.forEach((tape, i) =>
        this.stored.set(`hype-${i}`, tape.lines.map(L => ({ s: L.s, text: L.t, tag: `hype-${i}` }))));
      this.scene.startPregame(tapes);
    }
  }

  // ---- outbound ----

  ev(kind: string, text: string, tag?: string) {
    if (!this.connected) return;
    this.ws!.send(JSON.stringify({
      t: 'ev', kind, text, tag,
      simSec: this.scene.simNow / 1000 | 0,
      alive: this.scene.livingSurvivors().length,
      horde: this.scene.zombies.filter(z => z.state !== 'dead').length,
    }));
    if (tag) this.awaiting.set(tag, Date.now() + REQUEST_WAIT_MS);
  }

  requestEulogy(req: {
    tag: string; name: string; cause: string; byLabel: string | null;
    pickNo: number; elimNo: number; simSec: number;
    zKills: number; kills: number; weapon: string;
  }) {
    if (!this.connected) return;
    this.awaiting.set(req.tag, Date.now() + REQUEST_WAIT_MS);
    this.ws!.send(JSON.stringify({ t: 'need-eulogy', ...req }));
  }

  // ---- card coordination (called by Ceremony) ----

  playTag(tag: string) {
    this.openTag = tag;
    const st = this.stored.get(tag);
    if (st) {
      this.stored.delete(tag);
      this.queue.push(...st);
      this.pump();
    }
  }

  cardClosed(tag: string) {
    if (this.openTag === tag) this.openTag = null;
    this.closed.add(tag);
    this.awaiting.delete(tag);
    this.stored.delete(tag);
    this.queue = this.queue.filter(u => u.tag !== tag);
    if (this.speaking?.tag === tag) this.cutCurrent();
  }

  // should the card stay up? true while this tag has lines pending, queued, or speaking
  holdFor(tag: string): boolean {
    if (!this.connected && !this.stored.has(tag)) return false;
    return (this.awaiting.get(tag) ?? 0) > Date.now()
      || this.stored.has(tag)
      || this.queue.some(u => u.tag === tag)
      || this.speaking?.tag === tag;
  }

  // ---- speech queue ----

  private pump() {
    if (this.speaking || !this.queue.length) return;
    const u = this.queue.shift()!;
    this.speaking = u;
    clearTimeout(this.capHide);
    this.capEl.innerHTML =
      `<div class="cap-line ${u.s}"><b>${u.s === 'brick' ? 'BRICK' : 'HOWIE'}</b>${u.text}</div>`;
    this.capEl.style.display = 'block';

    const est = estMs(u.text);
    if (!this.muted && 'speechSynthesis' in window) {
      const utt = new SpeechSynthesisUtterance(u.text.replace(/☠/g, 'zombie '));
      if (u.s === 'brick') {
        if (this.voiceBrick) utt.voice = this.voiceBrick;
        utt.pitch = 0.7; utt.rate = 1.02;
      } else {
        if (this.voiceHowie) utt.voice = this.voiceHowie;
        utt.pitch = 1.3; utt.rate = 1.12;
      }
      utt.onend = () => this.finishUtter();
      utt.onerror = () => this.finishUtter();
      speechSynthesis.speak(utt);
      // headless / autoplay-blocked environments never fire onend — watchdog it
      this.watchdog = window.setTimeout(() => this.finishUtter(), est * 1.8 + 2500);
    } else {
      this.watchdog = window.setTimeout(() => this.finishUtter(), est);
    }
  }

  private finishUtter() {
    if (!this.speaking) return;
    clearTimeout(this.watchdog);
    this.speaking = null;
    if (!this.queue.length) {
      this.capHide = window.setTimeout(() => { this.capEl.style.display = 'none'; }, 900);
    }
    this.pump();
  }

  private cutCurrent() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    this.finishUtter();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.muted && 'speechSynthesis' in window) speechSynthesis.cancel();
    this.scene.feed(this.muted ? '🔇 booth muted' : '🔊 booth unmuted', 'event');
  }

  destroy() {
    this.destroyed = true;
    this.ws?.close();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    clearTimeout(this.watchdog);
    clearTimeout(this.capHide);
    this.capEl.style.display = 'none';
  }
}
