// The "PLEASE STAND BY" test card that covers the hype-tape wait: between
// START (tapes path) and the first card opening, every view would otherwise
// stare at the frozen treeline while the booth writes and voices 14 tapes —
// near-instant off the pregen cache, up to a couple of minutes generated
// live. The card itself is pure CSS in index.html; this module just flips it
// on/off and rotates the status line. Module-level state on purpose: the DOM
// outlives scene restarts, so the timer must too.

const LINES = [
  'CUTTING THE HYPE TAPES',
  'REVIEWING 14 SEASONS OF GAME FILM',
  'CALIBRATING THE ODDS',
  'POLISHING THE CHAMPIONSHIP BELT',
  'POURING THE WHAMMY SHOTS',
  'SHARPENING THE ROASTS',
  'COUNTING THE BRAINS',
  'SEALING THE QUARANTINE PERIMETER',
  'FEEDING THE WALKERS',
  'TESTING THE EMERGENCY SIRENS',
];

let timer: ReturnType<typeof setInterval> | null = null;
let at = 0;

export function showStandby() {
  const el = document.getElementById('standby')!;
  if (el.classList.contains('on')) return;
  el.classList.add('on');
  const msg = document.getElementById('sb-msg')!;
  at = Math.random() * LINES.length | 0;
  msg.textContent = LINES[at];
  timer ??= setInterval(() => {
    at = (at + 1) % LINES.length;
    msg.textContent = LINES[at];
  }, 2600);
}

export function hideStandby() {
  document.getElementById('standby')!.classList.remove('on');
  if (timer) { clearInterval(timer); timer = null; }
}
