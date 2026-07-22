# Ideas backlog — loot, zombies, specials

Parked 2026-07-22 after the expansion exploration. The universal agent-AI work
(decision ladder, danger awareness, alliances/betrayal, road travel, speech
bubbles) shipped separately; everything below is **approved-in-spirit but not
scheduled** — Matt: "I like the idea of adding guns, zombie variants, specials."
Read alongside `PLAN.md` (source of truth for what's actually being built).

The bar for every item here: it must produce (a) a moment the camera can read
at spectator zoom and (b) a line the booth can call. Sim complexity with no
broadcast payoff doesn't ship.

## Items / loot

### Tier 1 — cheap, reuse existing systems
- **Distraction throwables (firecrackers / air horn)** — throw → `emitNoise`
  burst at the landing point → horde redirects. The noise system already does
  all the work; zombies already chase noise. Personality-expressive: a coward
  dumping a horde onto a rival is booth gold. AI hook: throw while fleeing
  with a pack locked on, or offensively near a rival (agg-gated).
- **Adrenaline / energy drink** — temporary sprint/stamina burst. Visible on
  screen (speed), trivial to implement, makes escape-by-inches moments.
- **Bandage vs medkit split** — bandage = fast small heal; medkit becomes a
  slow big heal with a channel time (interruptible = drama). Watch pacing:
  more healing extends matches.

### Tier 2 — medium effort, big moments
- **Molotov / pipe bomb** — AoE horde clear + lingering fire patch. Hot-beat
  material. RISK: makes agents good at zombie-clearing; "most deaths by
  horde" is a design pillar — keep it scarce (supply drops only?).
- **Bear trap (placeable)** — area denial; zombies AND rival managers trigger
  it. A manager stepping in a rival's trap is comedy + grudge fuel. Needs
  placement AI (trap a door before holing up) and a trigger entity.
- **One ranged weapon, scarce ammo** — pistol in a police-station gun locker /
  shotgun at the FARMHOUSE (classic). Every shot is a kill AND a map-wide
  noise ring — self-balancing dinner-bell economy. Fire discipline becomes
  personality (cowards hoard, aggros blast). Hitscan, not projectiles.
  Matt is pro-guns (2026-07-22). Flavor call: reveal via world event
  ("the ARMORY is open") so the booth can build an arc around it.
- **Sledgehammer** — slow swing, big knockback, cleaves adjacent walkers.
  Forks the weapon ladder instead of strictly-better (bat → machete/sledge).

### Deliberately skipped
- Armor / damage-reduction gear — invisible on screen, no booth line.
- Weapon durability — inventory churn without drama.
- Anything with projectile physics.

### Loot systemics (when item count grows)
- Rarity tiers: common floor loot vs rare (supply drops, armory, farmhouse).
- POI theming already exists (`Poi.loot`) — extend: hospital = adrenaline,
  police = firearm, campground = bear traps.
- `WEAPON_MULT` keyof drives the `Weapon` type — new melee weapons flow
  through types/protocol automatically. New non-weapon items need: `LootType`
  union + `need()` scoring + `collectLoot` effect + baked icon in
  `sprites.ts` + feed/booth lines. An `use-item` agent action exists once the
  decision ladder ships (see agentSys rules) — per-item tactics slot in as
  one rule each.

## Zombie variants

The named/generic split already proves the machinery (per-zombie hp / speed /
sight / bite mult). Generalize with a `variant` field on `SimZombie`, thread
through `zspawn` + `FullZombie` + replica + `ZombieView` skin pick.

- **RUNNER** — fresh-turned, faster than a jogging survivor (SPEED.jog 66;
  runner ~72–80). Pure stat variant, huge tension, cheapest possible.
- **SCREAMER** — on first sighting a survivor: scream = giant `emitNoise`
  ring (600px+) pulling the horde. "Kill it FAST" scrambles. Cheap — one
  behavior branch in zombieSys think().
- **BRUTE** — slow, big HP pool, shove with heavy knockback impulse that
  sends survivors flying. Big silhouette reads from orbit. (Wall-smashing =
  big physics lift, skip v1.)
- **GLOWER** — radioactive green: the ready-made rejected ZomBase recolor
  (`hcSprites.ts rotTexture`, green recipe parked 2026-07-18). Glows via
  NightLight aura, best deployed during blackouts. Rare bounty target.
- **CRAWLER** — half-body ankle-biter near corpses; jump-scare texture. Low
  priority.

Art levers already in hand: green + charcoal rot recipes parked in backlog;
Ittai Manero's free apocalypse pack for big/small bodies (PLAN deferred
backlog); charcoal's "invisible at night" failure is a FEATURE for a
blackout-only stalker variant.

## Specials as world events (the delivery mechanism)

Don't background-spawn variants — deliver them through `WorldEventsSys` as
announced, booth-narrated moments, which keeps pacing control where it lives:

- Escalation acts: Act 1 pure shamblers → "RUNNER PACK" breach variant
  mid-game → screamers → BRUTE at the final siren. Horror-movie arc the booth
  narrates; directly attacks the known mid-game lull.
- Blackout upgrade: glowers spawn only during blackouts (currently the
  weakest world event on screen).
- First appearance of each type = PA bulletin / booth event like existing
  world events; after that they can join regular breach mixes.

## Agent-AI follow-ons (deferred with the items)

- **Item tactics rules** (was #3 in the AI list) — per-item, personality-
  weighted: when to throw distraction (fleeing + pack locked on), when to
  molotov (3+ clustered, self clear), trap placement (door before hiding),
  shot discipline (noise cost vs kill value, cwd-weighted). Each is one rule
  in the think() ladder once its item exists.
- **LLM speech bubbles** — the shipped bubbles use an authored quip bank
  (free, deterministic, delay-safe). A later layer could let the sidecar
  LLM-write situational quips for marquee moments (betrayals, finale) on the
  hot lane. Costs OpenRouter credits; canned bank is the fallback.
- **Per-manager quip packs** — `Manager.quips` field exists; Matt fills
  catchphrases in the Phase 6 lore pass (inside jokes, "Fuck Jack Doyle",
  whammy shots...).

## Guardrails (apply to everything above)

- Pacing is sacred: 20–45 min broadcast, horde-dominant deaths, PvP rare.
  Every mechanic shifts the kill-rate distribution — extend `sim-smoke` with
  death-cause-mix and runtime assertions when adding any of these.
- Legibility at WIDE_ZOOM: specials need strong silhouettes/recolors and an
  announcement beat; items need distinct icons and feed lines.
- ElevenLabs/OpenRouter budget only matters for LLM-flavored ideas; sim
  mechanics are free to test (`TTS_OFF=1`, mock mode, headless smokes).
