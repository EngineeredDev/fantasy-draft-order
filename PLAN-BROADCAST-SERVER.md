# Broadcast Server v2 — authoritative sim + delayed renderer

> **STATUS (2026-07-21): BUILT.** Matt kicked this off early, same day the plan
> landed. Stages A, B and C are implemented and verified (see PLAN.md and the
> stage commits). The pre-split all-in-browser build survives at the git tag
> `stage-a-fallback` as the fallback show. Architecture notes below are the
> original design; the implementation matches it with these file mappings:
> sim core `src/sim/` (game.ts, agentSys, zombieSys, worldEventsSys, events,
> protocol, boothText) · server `sidecar/server.ts` + `showRunner.ts` +
> `attention.ts` + reworked `director.ts` · client `src/net/` (client.ts,
> replica.ts) + scheduler `src/broadcast/Booth.ts` + passive `Ceremony.ts`.
> Knobs: viewer `?delay=SECONDS` (default 15) · `?role=producer` (0 delay,
> [P]/[1-3]/[R]/[SPACE] commands) · server env `TURBO=1`, `TTS_OFF=1`.
> The server boots into a LOBBY (world armed, clock frozen, booth silent);
> any view's START button begins the show — with or without the pregame hype
> tapes — and [R] returns to the lobby. Checks: `npm run check` (incl. sim purity gate),
> `npm run sim:smoke` (headless match), `scripts/broadcast-smoke.mjs`
> (protocol E2E; `FULL=1` for a whole match).

Post-show architecture plan (decided 2026-07-21 with Matt; kicked off same day). This
file is self-contained so a future session/workflow can implement it without
re-deriving the design.

## The idea (why)

A real broadcast delay. The sim runs at the **live edge inside the sidecar** (it
becomes the authoritative game server); the browser becomes a **pure renderer of a
delayed replay stream** (default ~15s behind). The booth writes commentary against
the live edge with a full D-second lead, and every line is *scheduled* onto the
viewer timeline so it airs exactly over the action it describes.

What this buys over the current (shipped, working) present-tense pipeline:

- **Perfect sync** — lines air over their subject, not ~2–6s after. Stingers become
  style, not latency-masking.
- **Any model, full v3 voices everywhere** — latency budget goes from ~2s to ~15s.
  No Flash-vs-v3 tradeoff, multi-line exchanges return, eulogies render fully
  before the viewer's card even opens (card holds become deterministic).
- **Hindsight camera** — the renderer's buffer *contains the future*; camera logic
  peeks ahead D seconds locally and cuts to the fight before the killing blow.
- **Phase 5 unification** — the betting companion's spoiler buffer and this are the
  same timestamped stream. Build once: OBS client at 15s, Matt's producer view at
  0s, companion site at stream-matching delay.
- **No tab throttling** (Node doesn't throttle like background browser tabs),
  **crash isolation** (browser reload = "viewer rejoined", not "game died").

Confirmed feasible: `phaser-box2d` is a pure-JS port of Box2D v3 — runs in Node
as-is. Assets stay client-side only (licenses forbid redistribution; the server
never needs them).

## Current entanglement (what makes this expensive)

The sim and renderer are the same objects today:

- `src/agents/Agent.ts` + `src/agents/Zombie.ts` — Phaser sprites that also own
  AI/combat/state machines (`roam|loot|fight|flee|hide|down|dead`), Box2D
  `bodyId`s, labels, blood spawns, and calls into `scene.attention`/`booth`.
- `src/scenes/OutbreakScene.ts` — update loop, spawning/pacing (ZOMBIE_CAP 110),
  world events, camera v2, ceremony/booth/bigboard/jukebox wiring, queries
  (`livingSurvivors`, `zombiesNear`, `tableau`), keyboard controls, feed, rail.
- `sidecar/server.ts` — creates a **Director per websocket connection**; must
  invert to one authoritative game with many clients.
- Render-only (stays browser, mostly untouched): `townArt`, `hcSprites`,
  `NightLight`, `SoundKit`, `Jukebox`, `BigBoard`, obit/card DOM, captions.

## Target architecture

```
sidecar (Node, live edge)                     browser clients (delayed renderers)
┌─────────────────────────────┐               ┌───────────────────────────────┐
│ Game: sim core (plain TS)   │  snapshots    │ ring buffer (D seconds)        │
│  fixed 60Hz step,           │  12Hz + evts  │ render clock = liveClock - D   │
│  phaser-box2d world         ├──────────────▶│ interpolated sprites, HUD,     │
│ Attention → Director → TTS  │  scheduled    │ cards, captions, SoundKit cues │
│ (in-process, no ws hop)     │  booth lines  │ camera peeks AHEAD in buffer   │
└─────────────────────────────┘               └───────────────────────────────┘
   roles: obs (D=15s) · producer (D=0, commands) · companion (D=stream delay)
```

### Protocol sketch

- `→ {t:'welcome', simMs, full state, yourDelayMs}` on join
- `→ {t:'snap', simMs, agents:[{id,x,y,st,hp,sta,wpn}...], zombies:[...], gone:[ids]}` @ ~12Hz
- `→ {t:'evt', simMs, kind, ...}` — death/knockdown/loot/worldevent/card-open(+holdMs)/rise/siren
- `→ {t:'line', s, text, a, airAtSimMs, tag?}` — booth audio, scheduled; renderer
  airs when its render clock reaches `airAtSimMs`, sliding later (never earlier)
  to avoid overlap
- `← {t:'join', role, delayMs}` · `← {t:'cmd', pause|speed|restart|skip}` (producer only)

No prediction/rollback — this is replay streaming, not multiplayer. Nothing the
client does steers the sim.

## Stages (each independently shippable)

### Stage 0 — happens anyway during Phase 5 (pre-show, allowed)
Shape the betting companion's buffered feed as a **timestamped event stream** with
the schema above (`simMs` on everything). No sim changes. This is the shared
foundation; v2 becomes "point a renderer at the stream we already have."

### Stage A — sim/render split, still in-browser (~3–4 focused sessions)
The dominant cost. Zero behavior change; verifiable at every step.

1. Create `src/sim/` — plain TS, **zero Phaser imports** (enforce via a lint/grep
   check in `npm run check`). Move entity state to structs; keep phaser-box2d
   world ownership here.
2. Move decision logic out of Agent/Zombie/Scene into sim systems: steering,
   combat (`takeHit`, knockdown/bleed-out, `backAwayFrom`), scavenging/loot,
   hide/heal, spawning/pacing ramp, world-event effects, win condition.
3. Introduce a typed event bus. Consumers (Attention, Ceremony triggers, feed,
   SoundKit cues, blood/label visuals) subscribe instead of being called from
   sim code. Agent/Zombie classes shrink to render views (sprite + labels +
   `syncVisuals` driven by sim structs).
4. Acceptance: `npm run check` clean; no `phaser` import under `src/sim/`; full
   game runs at 110 walkers ≥100fps; existing booth E2E behaviors intact
   (cutaway mid-word cut, card protection, present-tense banter, [R] restart).

### Stage B — lift the core into the sidecar (~1–2 sessions)
1. Run the sim core in Node: fixed 60Hz step (decoupled from any rAF), snapshots
   at 12Hz. One `Game` instance in `server.ts`; Director/Attention consume the
   in-process bus (the browser quiet-heartbeat protocol dissolves).
2. Browser: replace local sim with a net client — ring buffer, interpolation,
   spawn/despawn lifecycle, animation-state mapping. HUD/rail/cards/captions all
   read the (initially 0-delay) stream.
3. Acceptance: full match runs headless server-side; two clients at different
   delays see consistent shows; mid-game reload rejoins cleanly; producer
   commands (pause/speed/restart) work.

### Stage C — the actual broadcast delay (~1–2 sessions)
1. Per-client delay offsets; audio scheduler (overlap-sliding, card-tag
   coordination — server pre-renders eulogies and encodes card `holdMs`).
2. Hindsight camera: port camera v2 to peek ahead in the buffer (cut to the
   beat ~1s before it peaks; keep beat lock/zoom/aimPoint logic).
3. Producer console: 0-delay view + command strip (can just be a URL flag).
4. Acceptance: on a 15s-delay client, every booth line airs within ±250ms of its
   subject appearing on screen; no overlapping speech; obit card audio exact;
   killing and rejoining a client mid-card stays consistent.

## What dissolves / simplifies afterward

Quiet heartbeat + tableau protocol, `cutSeq` supersede races, stale-hot-line
guards, `REQUEST_WAIT_MS` card holds (all become "schedule on the timeline");
keep the browser-side guards during migration as belts, delete after C.

## Risks & mitigations

- **Desync / drift** → periodic full keyframes (every ~5s), snapshot `simMs` is
  the only clock; renderer never extrapolates past buffer.
- **Buffer stall (ws hiccup)** → jitter margin inside D (render at D−1s of
  buffer), auto-widen delay if starved; producer view shows buffer health.
- **Animation/visual fidelity** in the mapping (walk cycles, facing, blood
  timing) → Stage B acceptance includes a side-by-side eyeball run vs. a video
  of the pre-split sim.
- **Dev loop slows** (server restart per sim change) → `node --watch`; keep sim
  core import-clean so it can also run in vitest without Node/ws.
- **Show-night failure modes are new** → full dress rehearsal on the delayed
  path before committing the stream to it; the Stage A build (all-in-browser)
  remains a working fallback show.

## Defaults & open decisions

- Delay D: **15s** default (covers any model + full eulogy renders); make it a
  URL/env knob. Snapshot rate 12Hz (revisit if bandwidth ever matters — it
  won't locally). Producer = same page with `?role=producer`.
- Open: does Matt's manual camera operate on the delayed view only (simplest,
  recommended), or also steer a server-side "broadcast camera" hint channel?
- Open: keep speechSynthesis fallback in the scheduler path or drop it (audio
  without `a` payload gets estimated duration for scheduling either way).

## Kicking this off later

Run stages as separate workflows in order (A is parallelizable by system:
steering/combat/scavenging/spawning can be extracted concurrently once the
struct + bus skeleton lands). Before starting: read PLAN.md "Booth tightening"
+ "Present-tense banter" entries and the memory file's 2026-07-21 paragraphs for
the current booth invariants that must survive the migration (card protection,
cutaway behavior, rarity gaps, hot-lane models).
