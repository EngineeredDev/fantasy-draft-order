// Companion LIVE tab: the real broadcast renderer in phone follow-cam mode.
// ?follow=<mgr index> turns it on — the camera pins to that manager's agent
// (then their risen zombie), every desktop HUD/audio surface goes dark, and
// the shot is framed in WORLD-WIDTH terms so any phone, either orientation,
// shows the same slice of town. The companion page hosts this in an iframe
// and drives sleep/wake as its LIVE tab shows and hides.
const q = new URLSearchParams(location.search);
const f = q.get('follow');
export const FOLLOW: number = f === null ? -1 : Number(f);
export const MOBILE = Number.isInteger(FOLLOW) && FOLLOW >= 0;

// world px visible across the SHORTER screen edge. One tuned constant instead
// of the desktop's situational zoom ladder: portrait shows ~this much across
// and more vertically, landscape the reverse. Derive zoom per viewport —
// never hardcode a zoom number, it would only fit the phone it was tuned on.
export const FOLLOW_SPAN = 600;
export const followZoom = (w: number, h: number) => Math.min(w, h) / FOLLOW_SPAN;
