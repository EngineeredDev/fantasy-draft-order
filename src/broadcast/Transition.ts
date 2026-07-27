// The cut between the title card and the show.
//
// START is the restart path: the server rebuilds the match and re-welcomes
// every view, which tears down and re-creates the scene. Without a curtain
// that lands as a hard jump-cut from the title card straight into the world.
// So: the card powers down like a CRT, the screen goes black, the rebuild
// happens behind it, and the next thing up (EBS test card or the town) fades
// in. Both the DOM node and this module outlive scene.restart(), which is the
// only reason the timing survives the rebuild at all.
//
// Views that never touched the button get the same reveal — they learn about
// START from the welcome, by which point the world is already built, so the
// curtain drops instantly (no fade in) and only the lift is animated.

const FADE_IN_MS = 420;       // matches #curtain.on's opacity transition
const FADE_OUT_MS = 900;      // matches #curtain's default opacity transition
const MIN_BLACK_MS = 850;     // the black holds at least this long after the click
const STUCK_MS = 6000;        // a START the server never honours can't strand us

let downAt = 0;               // >0 while a curtain cycle is in flight
let liftAt = 0;               // timer id guard: only the newest lift wins
let phase: 'lobby' | 'live' | null = null;

const el = () => document.getElementById('curtain')!;

// The scene rebuild lands ~120ms after the click — well inside the curtain's
// fade — so create() must NOT tear the title card down on its own schedule or
// the new world shows through the half-black. While this is true the card
// stays up (opaque, under the curtain) and Transition clears it at full black.
export function curtainBusy(): boolean {
  return downAt > 0;
}

function clearLobby() {
  document.getElementById('lobby')!.classList.remove('on', 'go');
  document.body.classList.remove('lobby');
}

// Drop the curtain on click, before the answer comes back over the wire. The
// lobby card plays its power-down underneath.
export function curtainDown() {
  const c = el();
  document.getElementById('lobby')!.classList.add('go');
  c.classList.add('on');
  downAt = performance.now();
  const stamp = downAt;
  // the server ignored us (sealed book, unkeyed producer, dropped socket):
  // give the screen back rather than sitting on black forever
  window.setTimeout(() => {
    if (downAt === stamp && phase === 'lobby') {
      downAt = 0;
      c.classList.remove('on');
      document.getElementById('lobby')!.classList.remove('go');
      document.querySelectorAll<HTMLButtonElement>('#lobby button')
        .forEach(b => { b.disabled = false; });
    }
  }, STUCK_MS);
}

// Called from scene create() once the new world is standing. Holds the black
// for the rest of MIN_BLACK_MS, then lifts.
//
// `intoShow` is the direction of travel. Going lobby→show the title card is
// still up and this owns tearing it down; going show→lobby ([R]) create() has
// just BUILT that card behind the black, and clearing it would wipe the very
// thing we're about to reveal.
export function curtainUp(intoShow: boolean) {
  const c = el();
  if (!c.classList.contains('on')) {
    // this view didn't press the button — snap to black with no transition so
    // the swap is already hidden, then lift on the same schedule as the clicker
    c.style.transition = 'none';
    c.classList.add('on');
    void c.offsetWidth;                 // commit the snap before restoring the fade
    c.style.transition = '';
    downAt = performance.now();
  }
  const now = performance.now();
  // hand the title card off at full black, not before
  if (intoShow) window.setTimeout(clearLobby, Math.max(0, downAt + FADE_IN_MS - now));
  const stamp = ++liftAt;
  window.setTimeout(() => {
    if (liftAt !== stamp) return;
    c.classList.remove('on');
    downAt = 0;
  }, Math.max(0, downAt + MIN_BLACK_MS - now));
}

// True the first time a build lands on a different phase than the last one —
// i.e. lobby→show (START) or show→lobby ([R]). A plain rejoin mid-match, or
// the very first build of the page, returns false and gets no curtain.
export function phaseChanged(next: 'lobby' | 'live'): boolean {
  const changed = phase !== null && phase !== next;
  phase = next;
  return changed;
}

export function curtainTime(): number {
  return FADE_OUT_MS + MIN_BLACK_MS;
}
