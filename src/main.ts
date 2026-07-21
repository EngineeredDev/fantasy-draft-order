import Phaser from 'phaser';
import { net } from './net/client';
import { OutbreakScene } from './scenes/OutbreakScene';

// exposed for headless Playwright verification runs
(window as any).net = net;
(window as any).game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: 960,
  height: 540,
  backgroundColor: '#0a0d09',
  pixelArt: true,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [OutbreakScene],
});
