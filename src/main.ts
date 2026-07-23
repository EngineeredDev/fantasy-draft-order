import Phaser from 'phaser';
import { net } from './net/client';
import { MOBILE } from './mobile';
import { OutbreakScene } from './scenes/OutbreakScene';

if (MOBILE) document.body.classList.add('mobile');

// exposed for headless Playwright verification runs
(window as any).net = net;
(window as any).game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  // mobile rides the real viewport (portrait or landscape); the broadcast
  // view keeps its fixed 960×540 stage letterboxed by FIT
  width: MOBILE ? window.innerWidth : 960,
  height: MOBILE ? window.innerHeight : 540,
  backgroundColor: '#0a0d09',
  pixelArt: true,
  scale: MOBILE
    ? { mode: Phaser.Scale.RESIZE }
    : { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [OutbreakScene],
});

// the companion page sleeps the render loop while its LIVE tab is hidden —
// the websocket stays up (rejoin costs a full welcome; idling costs battery)
if (MOBILE) {
  window.addEventListener('message', ev => {
    const game = (window as any).game as Phaser.Game;
    if (ev.data === 'sleep') { game.loop.sleep(); console.log('[mobile] sleep'); }
    else if (ev.data === 'wake') { game.loop.wake(); console.log('[mobile] wake'); }
  });
}
