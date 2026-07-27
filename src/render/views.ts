// Render views: thin Phaser sprites + labels driven by sim structs. All the
// decisions live in src/sim — these classes only mirror state onto screen.
// State transitions (down/dead/recover/rise) are detected by diffing, so a
// view built from a mid-game snapshot renders correctly too (Stage B rejoin).
import Phaser from 'phaser';
import { MANAGERS } from '../data/managers';
import type { AgentState } from '../sim/types.ts';
import type { RepAgent, RepZombie } from '../net/replica';
import { hcSheet, hcLocal, walkerSkinFor } from '../hcSprites';

export class AgentView {
  readonly a: RepAgent;
  sprite: Phaser.GameObjects.Sprite;
  nameText: Phaser.GameObjects.Text;
  hpBg: Phaser.GameObjects.Rectangle;
  hpBar: Phaser.GameObjects.Rectangle;
  stBar: Phaser.GameObjects.Rectangle;

  private scene: Phaser.Scene;
  private walkKey: string;
  private deadKey: string;
  private local: number;
  private shownState: AgentState;
  private shownRisen = false;

  constructor(scene: Phaser.Scene, a: RepAgent) {
    this.scene = scene;
    this.a = a;
    const def = a.def;
    this.walkKey = `hc-h${hcSheet(def.hc)}`;
    this.deadKey = `hc-d${hcSheet(def.hc)}`;
    this.local = hcLocal(def.hc);
    this.sprite = scene.add.sprite(a.x, a.y, this.walkKey, `c${this.local}-0-1`)
      .setScale(2).setOrigin(0.5, 0.75).setDepth(a.y);
    this.nameText = scene.add.text(a.x, a.y, def.name, {
      fontFamily: 'Menlo, monospace', fontSize: '9px', color: '#e9e5d3',
    }).setOrigin(0.5, 1).setResolution(3).setStroke('#070907', 3).setDepth(3000);
    this.hpBg = scene.add.rectangle(a.x, a.y, 22, 3, 0x20291d).setDepth(3000);
    this.hpBar = scene.add.rectangle(a.x, a.y, 22, 3, 0x8fe23f).setDepth(3001);
    this.stBar = scene.add.rectangle(a.x, a.y, 22, 2, 0xe8b23c).setDepth(3001);
    this.shownState = 'roam';
    if (a.state !== 'roam') this.applyState(a.state);   // built from mid-game state
    if (a.risen) this.applyRisen();
  }

  // hit flash — event-driven, transient
  flash() {
    if (this.a.state === 'dead') return;
    this.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
    this.scene.time.delayedCall(70, () => {
      if (this.a.state !== 'dead') this.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    });
  }

  sync(now: number, labelScale: number) {
    const a = this.a;
    if (a.state !== this.shownState) this.applyState(a.state);
    if (a.risen && !this.shownRisen) this.applyRisen();
    this.layoutLabels(labelScale);
    if (a.state === 'dead') return;   // the corpse doesn't move

    this.sprite.x = a.x; this.sprite.y = a.y;
    this.sprite.setDepth(a.y);   // y-sort against props & building fronts
    if (a.state === 'down') {
      // wounded, dragging themselves along (clean dying frames, slow cycle)
      this.sprite.setFrame(`d${this.local}-clean-${(now / 380 | 0) % 2}`);
    } else {
      const moving = a.state !== 'hide' && a.state !== 'loot';
      const f = moving ? [0, 1, 2, 1][(now / 160 | 0) % 4] : 1;
      this.sprite.setFrame(`c${this.local}-${a.facing}-${f}`);
    }
    this.hpBar.fillColor = a.hp > 60 ? 0x8fe23f : a.hp > 30 ? 0xe8b23c : 0xe2422c;
    this.stBar.setVisible(a.stamina < 99);
  }

  private applyState(next: AgentState) {
    const from = this.shownState;
    this.shownState = next;
    if (next === 'down') {
      this.sprite.setTexture(this.deadKey, `d${this.local}-clean-0`).setOrigin(0.5, 0.55);
      this.sprite.rotation = 0;
    } else if (next === 'dead') {
      // the corpse: bleed-outs stay clean, everything else is a mess
      this.sprite.setTexture(this.deadKey,
        `d${this.local}-${this.a.deathCause === 'bleed' ? 'clean' : 'gory'}-2`)
        .setOrigin(0.5, 0.55).setDepth(-6);
      this.sprite.rotation = 0;
      this.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
      this.sprite.x = this.a.x; this.sprite.y = this.a.y;
      this.nameText.setText('☠ ' + this.a.name).setAlpha(0.55).setColor('#8fa084');
      this.hpBg.setVisible(false);
      this.hpBar.setVisible(false);
      this.stBar.setVisible(false);
    } else if (from === 'down' || from === 'dead') {
      // back on their feet
      this.sprite.setTexture(this.walkKey, `c${this.local}-0-1`).setOrigin(0.5, 0.75);
    }
  }

  private applyRisen() {
    this.shownRisen = true;
    this.sprite.setVisible(false);   // the body got up
    this.nameText.setVisible(false);
  }

  // name + bars, counter-scaled against the camera so a wide shot stays legible;
  // ls=1 reproduces the classic layout (name -52, hp -47, st -44, 22px bars).
  // Resize through setSize, never by assigning .width: a bare assignment leaves
  // _displayOrigin at its build-time 22×3 half-extents, and the renderer draws
  // from that origin — so every bar slid right of and below its agent as ls grew
  layoutLabels(ls: number) {
    const a = this.a;
    const yb = a.y - 38;
    this.nameText.setScale(ls).setPosition(a.x, yb - 14 * ls);
    if (a.state === 'dead') return;
    const w = 22 * ls;
    this.hpBg.setSize(w, 3 * ls).setPosition(a.x, yb - 9 * ls);
    // fills grow from the left edge of the track, so the track stays centred
    const hw = Math.max(0, w * a.hp / 100);
    this.hpBar.setSize(hw, 3 * ls).setPosition(a.x - w / 2 + hw / 2, yb - 9 * ls);
    const sw = Math.max(0, w * a.stamina / 100);
    this.stBar.setSize(sw, 2 * ls).setPosition(a.x - w / 2 + sw / 2, yb - 6 * ls);
  }
}

// light background hint for the tracker rail: red = trouble, yellow = running,
// green = looting, blue = hiding; roaming stays neutral
export function railTint(state: AgentState): string {
  switch (state) {
    case 'fight': return 'rgba(226,66,44,.22)';
    case 'down': return 'rgba(226,66,44,.48)';
    case 'flee': return 'rgba(232,178,60,.22)';
    case 'loot': return 'rgba(143,226,63,.16)';
    case 'hide': return 'rgba(109,179,217,.20)';
    default: return '';
  }
}

export class ZombieView {
  readonly z: RepZombie;
  sprite: Phaser.GameObjects.Sprite;
  nameText: Phaser.GameObjects.Text | null = null;

  private scene: Phaser.Scene;
  private local: number;
  private shownDead = false;

  constructor(scene: Phaser.Scene, z: RepZombie) {
    this.scene = scene;
    this.z = z;
    // risen managers wear their own zombie design; walkers draw from the pool
    let key: string;
    if (z.named) {
      const hc = MANAGERS[z.named.index].hc;
      key = `hc-za${hcSheet(hc)}`;
      this.local = hcLocal(hc);
    } else {
      const skin = walkerSkinFor(z.skinSeed);
      key = skin.key;
      this.local = skin.local;
    }
    this.sprite = scene.add.sprite(z.x, z.y, key, `c${this.local}-0-1`)
      .setScale(2).setOrigin(0.5, 0.75).setDepth(z.y);
    if (z.named) {
      this.nameText = scene.add.text(z.x, z.y, '☠ ' + z.named.name, {
        fontFamily: 'Menlo, monospace', fontSize: '9px', color: '#e2422c',
      }).setOrigin(0.5, 1).setResolution(3).setStroke('#070907', 3).setDepth(3000);
    }
    if (z.state === 'dead') this.applyDead();   // built from mid-game state
  }

  flash() {
    if (this.z.state === 'dead') return;
    this.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
    this.scene.time.delayedCall(70, () => {
      if (this.z.state !== 'dead') this.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    });
  }

  // named-walker tag counter-scaled against the zoom, same scheme as Agent labels
  layoutLabel(ls: number) {
    this.nameText?.setScale(ls).setPosition(this.z.x, this.z.y - 38 - 12 * ls);
  }

  sync(now: number, labelScale: number) {
    const z = this.z;
    if (z.state === 'dead') {
      if (!this.shownDead) this.applyDead();
      this.layoutLabel(labelScale);
      return;
    }
    this.sprite.x = z.x; this.sprite.y = z.y;
    this.sprite.setDepth(z.y);
    this.sprite.setFrame(`c${this.local}-${z.facing}-${[0, 1, 2, 1][(now / 240 | 0) % 4]}`);
    this.layoutLabel(labelScale);
  }

  private applyDead() {
    this.shownDead = true;
    // deterministic sprawl direction so every client shows the same corpse
    this.sprite.rotation = (this.z.id % 2 ? 1 : -1) * Math.PI / 2;
    this.sprite.setTintMode(Phaser.TintModes.MULTIPLY).setTint(0x4a5443).setDepth(-6);
    this.sprite.x = this.z.x; this.sprite.y = this.z.y;
    this.nameText?.setAlpha(0.4);
  }
}
