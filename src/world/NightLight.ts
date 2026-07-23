// Night: a screen-space darkness overlay with light pools carved out of it.
// Pure canvas 2D (no renderer-specific pipeline): base darkness fill, then
// destination-out radial gradients per light source, refreshed every frame.
// Lights: street lamps (flicker; die in blackouts), the gas canopy, the motel
// sign, a candle in the chapel, a phone-light aura on every living survivor,
// and the supply-drop flare. Names/HUD sit above the dark on higher depths.
// The sheet matches the camera's on-screen pixel size — 960×540 on the FIT
// broadcast stage, the live viewport on phones — and rebuilds when that
// changes (a phone rotation resizes the camera mid-show).
import Phaser from 'phaser';
import { PROPS, POIS } from './town';
import type { OutbreakScene } from '../scenes/OutbreakScene';

interface Fixed { x: number; y: number; r: number; grid: boolean; warm: number }

export class NightLight {
  private cv!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private tex!: Phaser.Textures.CanvasTexture;
  private img!: Phaser.GameObjects.Image;
  private vw = 0;
  private vh = 0;
  private fixed: Fixed[] = [];
  private darkness = 0.66;
  private t = 0;

  constructor(private scene: OutbreakScene) {
    this.buildSheet();

    for (const p of PROPS) {
      if (p.key === 'lamp') this.fixed.push({ x: p.x, y: p.y + 30, r: 165, grid: true, warm: 0.9 });
    }
    const gas = POIS.find(p => p.name === 'GAS STOP')!;
    this.fixed.push({ x: gas.x + 90, y: gas.y + 130, r: 190, grid: true, warm: 0.6 });
    const motel = POIS.find(p => p.name === 'MOTEL')!;
    this.fixed.push({ x: motel.x, y: motel.y - 80, r: 110, grid: true, warm: 1 });
    const church = POIS.find(p => p.name === 'CHURCH')!;
    this.fixed.push({ x: church.x, y: church.y - 20, r: 85, grid: false, warm: 1.2 }); // candlelight
  }

  private buildSheet() {
    const s = this.scene;
    this.vw = Math.max(2, Math.round(s.scale.width));
    this.vh = Math.max(2, Math.round(s.scale.height));
    this.img?.destroy();
    // canvas textures outlive scene.restart() — clear the stale key first
    if (s.textures.exists('night-overlay')) s.textures.remove('night-overlay');
    this.cv = document.createElement('canvas');
    this.cv.width = this.vw; this.cv.height = this.vh;
    this.ctx = this.cv.getContext('2d')!;
    this.tex = s.textures.addCanvas('night-overlay', this.cv)!;
    // scrollFactor 0 + centered on the camera midpoint: zoom scales around
    // that pivot, so setScale(1/zoom) keeps the sheet exactly screen-sized
    this.img = s.add.image(this.vw / 2, this.vh / 2, 'night-overlay')
      .setScrollFactor(0).setDepth(2000);
  }

  update(dt: number) {
    const s = this.scene;
    this.t += dt;
    const cam = s.cameras.main;
    const wv = cam.worldView;
    if (Math.round(s.scale.width) !== this.vw || Math.round(s.scale.height) !== this.vh) {
      this.buildSheet();
    }
    this.img.setScale(1 / cam.zoom);

    const target = s.sim.blackoutOn ? 0.85 : 0.66;
    this.darkness += (target - this.darkness) * Math.min(1, dt * 2.5);

    const ctx = this.ctx;
    const sx = (wx: number) => (wx - wv.x) / wv.width * this.vw;
    const sy = (wy: number) => (wy - wv.y) / wv.height * this.vh;
    const sr = (r: number) => Math.max(4, r / wv.width * this.vw);

    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, this.vw, this.vh);
    ctx.fillStyle = `rgba(7, 10, 22, ${this.darkness})`;
    ctx.fillRect(0, 0, this.vw, this.vh);

    ctx.globalCompositeOperation = 'destination-out';
    const carve = (wx: number, wy: number, wr: number, strength: number) => {
      if (wx + wr < wv.x || wx - wr > wv.right || wy + wr < wv.y || wy - wr > wv.bottom) return;
      const x = sx(wx), y = sy(wy), r = sr(wr);
      const g = ctx.createRadialGradient(x, y, r * 0.08, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${strength})`);
      g.addColorStop(0.55, `rgba(255,255,255,${strength * 0.45})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    };

    this.fixed.forEach((L, i) => {
      if (L.grid && s.sim.blackoutOn) return;
      const flicker = 0.84 + 0.10 * Math.sin(this.t * 6.3 + i * 2.1) * Math.sin(this.t * 2.2 + i);
      carve(L.x, L.y, L.r, Math.min(0.96, flicker * L.warm));
    });

    // survivors carry a dim phone light — they stay findable in the dark
    for (const a of s.sim.agents) {
      if (a.state === 'dead') continue;
      carve(a.x, a.y + 6, a.state === 'hide' ? 55 : 90, 0.6);
    }

    // supply-drop flare burns amber through the night
    if (s.sim.flare && s.sim.simNow < s.sim.flare.until) {
      const pulse = 0.75 + 0.25 * Math.sin(this.t * 9);
      carve(s.sim.flare.x, s.sim.flare.y, 230 * pulse, 0.9);
    }

    this.tex.refresh();
  }
}
