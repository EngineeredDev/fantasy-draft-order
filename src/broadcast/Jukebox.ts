// Show music: four Eleven Music cues (assets/audio/music/, built by
// scripts/audio/generate-music.mjs) driven by a per-frame state poll from the
// scene — pregame & hype tapes get the title theme, obituary ceremonies the
// dirge, the winner a one-shot fanfare, everything else the low tension bed.
// Crossfades between cues and ducks under booth VO. Missing assets = silence;
// the show runs fine without music. Shares the [N] mute with SoundKit.

export type Cue = 'title' | 'dirge' | 'fanfare' | 'bed';
interface CueCfg { file: string; loop: boolean; vol: number }

const FADE = 1.3;

export class Jukebox {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<Cue, AudioBuffer>();
  private cfg: Partial<Record<Cue, CueCfg>> = {};
  private cur: { cue: Cue; src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private muted = false;
  private loading = false;
  private fanfareDone = false;

  constructor() {
    // autoplay policy: build + resume on the first gesture, like SoundKit
    const kick = () => this.ensure();
    window.addEventListener('pointerdown', kick);
    window.addEventListener('keydown', kick);
  }

  private ensure() {
    if (!this.ac) {
      try {
        this.ac = new AudioContext();
        this.master = this.ac.createGain();
        this.master.gain.value = this.muted ? 0 : 1;
        this.master.connect(this.ac.destination);
      } catch { return; }
      void this.load();
    }
    if (this.ac.state === 'suspended') void this.ac.resume();
  }

  private async load() {
    if (this.loading || !this.ac) return;
    this.loading = true;
    try {
      const manifest: Record<Cue, CueCfg> =
        await (await fetch('assets/audio/music/manifest.json')).json();
      this.cfg = manifest;
      await Promise.all((Object.entries(manifest) as [Cue, CueCfg][]).map(async ([cue, c]) => {
        try {
          const raw = await (await fetch(`assets/audio/music/${c.file}`)).arrayBuffer();
          this.buffers.set(cue, await this.ac!.decodeAudioData(raw));
        } catch { /* cue missing — stays silent */ }
      }));
    } catch { /* no score generated */ }
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ac) this.master.gain.setTargetAtTime(m ? 0 : 1, this.ac.currentTime, 0.05);
  }

  // called every frame: desired cue (null = silence) + whether booth VO is live
  update(desired: Cue | null, duck: boolean) {
    if (!this.ac || !this.master || this.ac.state !== 'running') return;
    // duck under the booth (mute wins outright)
    if (!this.muted) {
      this.master.gain.setTargetAtTime(duck ? 0.3 : 1, this.ac.currentTime, 0.35);
    }
    // the fanfare is a one-shot: once it has played (or finished), stay quiet
    if (desired === 'fanfare' && this.fanfareDone) desired = this.cur?.cue === 'fanfare' ? 'fanfare' : null;
    if ((this.cur?.cue ?? null) === desired) return;
    if (this.cur) {
      const { src, gain } = this.cur;
      gain.gain.setTargetAtTime(0.0001, this.ac.currentTime, FADE / 3);
      setTimeout(() => { try { src.stop(); } catch { /* ended */ } }, FADE * 1000);
      this.cur = null;
    }
    if (!desired) return;
    const buf = this.buffers.get(desired);
    const c = this.cfg[desired];
    if (!buf || !c) return;
    if (desired === 'fanfare') this.fanfareDone = true;
    const src = this.ac.createBufferSource();
    src.buffer = buf;
    src.loop = c.loop;
    const gain = this.ac.createGain();
    gain.gain.setValueAtTime(0.0001, this.ac.currentTime);
    gain.gain.exponentialRampToValueAtTime(c.vol, this.ac.currentTime + FADE);
    src.connect(gain);
    gain.connect(this.master);
    src.onended = () => { if (this.cur?.src === src) this.cur = null; };
    src.start();
    this.cur = { cue: desired, src, gain };
  }
}
