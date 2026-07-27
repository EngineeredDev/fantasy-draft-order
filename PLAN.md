# Outbreak Night — Project Plan

A custom zombie-outbreak survival simulation (DayZ-lite) that decides the draft order
of a 14-team fantasy football league, streamed live as an annual broadcast event.
14 autonomous agents (one per manager) scavenge a big town map and try to outlast the
horde — most deaths come from zombies, not each other; PvP is rare, personal, and
noisy. Elimination order = draft order, reversed: first out gets pick 14, last one
standing takes pick 1.

**Target:** stream-ready before the draft (~late August 2026). Runtime 20–45 minutes.
**Long game:** an evolving yearly platform — same engine, new theme skin each season.

Visual mocks (5 frames): https://claude.ai/code/artifact/1d4238fa-fc49-4b59-b349-4a0fe94e5ff5

---

## The show

The stream is a broadcast with a sim at the center, not a raw sim:

1. **Pregame show (~5 min)** — odds board with personality stats, AI-generated
   roast "hype tapes" per manager, predictions lock.
2. **The outbreak** — the sim runs in acts. On every death the sim pauses for an
   **Elimination Ceremony**: obituary graphic, slow-mo killcam, AI eulogy-roast,
   draft slot locked on the Big Board. 14 ceremonies are the skeleton of the show.
3. **Endgame** — horde squeezes the final few onto one screen; last survivor takes
   pick 1.
4. **Postgame** — a slow-mo hero lap on the last one standing, then three takeover
   cards: CHAMPION (with the press-conference quote), THE BOOK OF THE NIGHT
   (betting payoff), THE ORDER IS SET (the finished draft board). Shipped
   2026-07-25 — see Phase 5 Stage 5.

## Locked decisions

| Area | Decision |
|---|---|
| Theme | Zombie outbreak in a small town. Gore welcome. |
| Signature mechanic | Eliminated managers **turn** — they roam as named zombie-managers (☠ DAVE) hunting former friends. Revenge kills tracked and roasted. |
| Engine | **Phaser 4 + Box2D**. No deterministic/provably-fair build — league runs on trust. |
| Art | 16px tile grid, top-down 3/4 perspective, pixel art. Tileset from asset packs (Kenney / itch.io), chosen in Phase 4. |
| Aesthetic | "Saturday-morning zombie" at night: swampy greens; toxic green = living/locked; blood red = death only; amber = betting/warnings. |
| Core loop | **Zombie survival, not arena brawl** (pivoted after Phase 1 v1): big map (3×3 screens, 2880×1620), POI scavenging (med kits, snacks, bat/machete), stamina sprinting, hide/holdout. Fighting makes **noise** that draws the horde, so PvP is rare + costly. Most deaths by horde design target. |
| Pressure mechanic | No storm circle — the **horde encroaches** from map edges; spawn rate ramps over ~8 min and accelerates as managers turn. Endgame: ring-spawn around survivors + FINAL SIREN (≤3 alive) converges everything. |
| Spectator UX | Full-width **survivor tracker rail** (all 14: HP bar, loot icons 🏏/🔪/✚, state shown as a light chip tint — red fight, deep-red down, yellow run, green loot, blue hide), minimap, kill feed, wide-shot camera. No AI director in MVP — manual camera fallback. |
| Commentary | Two AI personas — **Brick** (play-by-play) + **Howie** (color). Event JSON → Claude → TTS via Node sidecar. Hand-written league lore file drives the comedy. "Seconds since last mentioned" fairness counter so no manager is forgotten. |
| Agents | Personality stats derived from real league history (aggression / loyalty / luck / cowardice) driving a utility state machine: loot / hunt / flee / hide. |
| Combat | Down-but-not-out: knocked → crawl → recover, be finished, or bleed out. Death is final → ceremony → respawn as zombie. |
| Pacing valves | Authored world events: blizzard, supply drop, horde breach, etc. |
| Betting | Pregame predicted-finish-order contest + live prop bets between ceremonies. Currency: **brains**. Bets never influence the outcome. |
| Companion site | Public mobile page via cloudflared tunnel from the Node sidecar. No auth — magic-link URLs per manager (`/join/<token>`). Tracks your character, board, feed; collects all bets. |
| Stream platform | **Twitch** (decided 2026-07-18). The companion feed therefore needs the spoiler buffer — build it as a config knob in Phase 5. |
| Spoiler protection | Companion feed buffered by a configurable offset to match Twitch delay; bet locking on server time. |
| Commentary LLM | **OpenRouter** (`OPENROUTER_API_KEY` + swappable `BOOTH_MODEL`, default Claude Sonnet 4.5) so different models can be A/B'd for comedy. TTS is a separate abstraction regardless (neither OpenRouter nor Anthropic does TTS): browser speechSynthesis is v0; OpenAI vs ElevenLabs decided after hearing the show end-to-end. |

## Build phases

Gate for the whole project is Phase 1: if agents brawling isn't fun to watch,
we rethink before investing further.

- [x] **Phase 1 — The outbreak (fun-to-watch gate)**
  - [x] Phaser 4 project scaffold (TypeScript + Vite), 16px logical grid
  - [x] ~~v1: single open arena brawl~~ — built, verified, judged **not fun enough**
        (small map = lame; PvP-only misses the zombie fantasy). Pivoted to DayZ-lite.
  - [x] Big town map (2880×1620): 6 POI buildings w/ doors, roads, cars, outdoor loot
  - [x] 14 survivor agents: scavenge/fight/flee/hide/down states, stamina, weapons,
        med kits, door-aware routing, stuck-detection steering
  - [x] Zombie horde: generic walkers (evadable singles, deadly swarms) + risen
        **named zombie-managers** (faster/tougher, revenge kills tracked); noise
        attraction; encroachment drift; escalating spawns; FINAL SIREN endgame
  - [x] Spectator kit pulled forward from Phase 2: survivor tracker rail, minimap,
        heuristic auto-camera (interest-scored, death cuts, ←/→ manual + A auto)
  - [x] Kill feed + winner banner + final draft order (walker kills 🧟 / pvp kills ✕)
  - [x] Watch full runs; judge pacing and chaos. **Go/no-go: GO** (Matt, 2026-07-18 —
        after the DayZ-lite pivot and zoom addition).
- [x] **Phase 2 — The broadcast skeleton**
  - [x] Elimination Ceremony takeover (killcam slow-mo → sim freezes under obituary
        card → pick lock → countdown → resume; ceremonies queue; SPACE skips;
        `?turbo` shortens for rehearsals; hand-written epitaphs until Phase 3 eulogies)
  - [x] Big Board overlay (persistent draft-order board, fills bottom-up, cause icons;
        vertically centered right so it clears the minimap; `B` toggles it;
        tracker rail + minimap shipped early in Phase 1)
  - [x] World events system + basic scheduler (supply drop, horde breach, blackout;
        first at ~95–125s sim, then every 70–110s, never during a ceremony); each
        event announces itself with an amber takeover card (icon, subtitle, flavor
        line) through the same queue as the elimination ceremonies
  - [x] Camera polish: killcam slow-mo, zoom punches on ceremonies; the full-town
        wide shot (zoom 0.34, whole map in frame) as an **establishing shot** the
        director cuts to after ceremonies / during quiet stretches — 14 dots
        scattering between buildings with the horde filtering in reads like a war map
- [x] **Phase 3 — The commentary booth**
  - [x] Node sidecar (`npm run sidecar`, ws://7777); sim streams events out over
        WebSocket, gets Brick & Howie lines back; fully optional — sim runs
        unchanged if the sidecar is down; mock mode (canned lines) without a key
  - [x] LLM via OpenRouter w/ league lore file (`sidecar/lore.md`, placeholder
        until Phase 6); Brick & Howie personas; "seconds since last mentioned"
        fairness nudge; banter batched every ~14s from the event buffer
  - [x] TTS + audio queue: browser speechSynthesis v0 (two voices via pitch/rate),
        lower-third captions, [M] mute, watchdog for audio-less environments;
        provider abstraction slot for OpenAI/ElevenLabs later
        → RESOLVED 2026-07-19: ElevenLabs, sidecar-side (see the voice-acting
        block below); speechSynthesis demoted to offline fallback
  - [x] Ceremony eulogies generated live at death (requested at enqueue so
        they're ready when the card shows; card holds up to 40s while they play;
        canned fallback on any failure) + world-event reaction lines over the
        amber cards + pregame hype tapes via `?pregame` (sim freezes until the
        14 tale-of-the-tape cards run through the ceremony queue)
- [x] **Phase 4 — Art & juice**
  - [x] Research + pick zombie-town tileset and character sprites (Kenney / itch.io)
    - Research DONE (2026-07-18): 14 packs scouted, graded scouting report w/ previews:
      https://claude.ai/code/artifact/c25f3248-60fa-4dfb-bb54-1dac0f890412
      Three paths — A: Horror City family (~$25–30; per-character zombie forms +
      corpse poses, 16 civilians, same-author urban tile pack; scout's pick);
      B: LimeZu Modern Exteriors + Interiors (~$7; best modern town + character
      generator, zombies via recolor); C: TheLazyStone all-in-one ($2; one civilian
      body, 14 recolors).
    - DECIDED + PURCHASED (2026-07-18, Matt): hybrid — LimeZu Modern Exteriors
      (town) + Horror City Sprite Packs 1&2 + Bases (people/zombies) + Cute SCKR
      Post-Apocalyptic Zombie City (bought on looks). All in `assets/` (GITIGNORED —
      licenses forbid redistribution; never commit).
    - Digest/verification results:
      - LimeZu: 16×16 confirmed. Use `assets/limezu/Modern_Exteriors_16x16/` —
        24 themed sheets (+ Singles + Autotiles + animated vehicles/terrains),
        complete master tileset 2816×8224. Covers streets, shops, houses,
        police/fire, graveyard, military. 32/48px trees left unextracted in zip.
      - Horror City: 16px original format confirmed ("- Vexed" rars; MV/VX Ace rars
        are 48/32px, ignore). Frames are 16×32 on a 16px grid, char block 48×128
        (3-frame walk × 4 dirs), 8 chars/sheet. Packs 1+2 = 32 humans (A/B outfit
        variants) + 40 zombie sheets-worth (Zombies1-4, A-D color variants),
        per-character corpse sheets (clean + gory), 40 facesets (A human/B zombie —
        use for tracker rail + obit cards), vehicles (cars/cop car/taxi), powerups.
        Bases pack incl. $...ZomBase_* skin-tone bases for custom zombies.
      - STYLE TEST PASSED: composited HC people on LimeZu streets at native scale
        (assets/style-test.html, served locally) — same outline language, compatible
        palettes; night tint will close the remaining gap.
      - SCKR: NOT grid tiles — ~32-48px painterly objects on 8×768×768 pages. Use
        as 50%-downscaled DECALS/props only: blood splats, rubble, barricades,
        "HELP US"/ZOMBIE OUTBREAK signage, tents, wrecked storefront dressing.
      - Credits owed on stream/repo: LimeZu (limezu.itch.io), "Darby Machin"
        (Horror City), Cute SCKR.
  - [x] Real town map (LimeZu 16x16 @2x world scale, composed in code from the
        Singles library — no Tiled needed; `townArt.ts`): baked ground canvas
        (per-tile randomized grass, roads/sidewalks/curbs/dashes, aprons,
        interior floors), 6 art POIs sized to their art (PHARMACY=Market_Small_5,
        DINER=Roof_2+Butchery, HARDWARE=Hardware_Store, MOTEL=2x(Roof_6+Condo_GF)
        +HOTEL sign, GAS STOP=Gas_Station_1 w/ drive-through door gap,
        CHURCH=Grace_Chapel+graveyard), props/vehicles w/ physics, y-sorted
        depth model, roof x-ray fade (0.28) when occupied
  - [x] Horror City characters (`hcSprites.ts`): 14 managers cast from the 32
        designs (`managers.ts hc:` — placeholder until Phase 6), 4-dir 3-frame
        walks, per-manager zombie forms (zombie sheets mirror humans 1:1;
        frames are 20x32 in 60x128 blocks), generic walkers from the 36-variant
        uncast pool, dying/corpse art (down=clean frames, corpse=gory f2,
        bleed-outs stay clean), facesets: rail portraits (flip to zombie on
        death), obit eyes-closed, hype-tape shout. assets/hc-picker.html =
        casting contact sheet for recasting.
  - [x] SCKR set dressing: ZOMBIE OUTBREAK/ZONE/XING + EVAC signage, HELP US &
        SURVIVORS HERE graffiti walls, roadblocks at town-edge road mouths,
        failed refugee camp, containers/tires/rubble; puddles + dried blood
        baked into ground; kills stamp real SCKR blood pools into the decal RT
  - [x] Night lighting (`NightLight.ts`): screen-space darkness w/
        destination-out light pools — flickering street lamps (die in
        blackouts), gas canopy, motel sign, chapel candle, survivor phone
        auras, supply-flare glow; blackout event integrated (DOM veil softened)
  - [x] Screen shake on knockdowns/deaths (killcam slow-mo since Phase 2)
  - [x] Sound (`SoundKit.ts`, all procedural WebAudio — zero audio assets):
        wind+dread-drone ambience (opens up with horde size), distant moans,
        weapon-specific hits, bites, thuds, kill-squelch, death sting, rise
        swell, FINAL SIREN air-raid sweep, endgame heartbeat, supply whistle,
        blackout power-down, pick-lock gong; [N] mutes SFX, positional
        falloff from camera. Autoplay policy: needs one click/keypress.
        (Upgrade path if wanted: real samples slot into the same SoundKit API.)
- [x] **Phase 4 addendum — make the anonymous horde read as DEAD (grey direction approved 2026-07-18; SHIPPED same day)**
  - [x] Swap generic walkers from zombie-twin civilian sheets to rot-recolored `$*ZomBase`
        bodies (already owned — `assets/horror-city/bases/Bases/`; 20x32 frames in the same
        60x128 block geometry the loader already speaks). Grey corpse recipes: ash / slate /
        mottled / pale / gorged, per-walker brightness jitter (charcoal cut — dies under the
        night dim). Named zombie-managers unchanged: outfit = "used to be somebody".
        Lab page: `assets/zombie-lab.html` (needs dev server). Green recolor rejected —
        reads radioactive; parked in backlog as a special-walker skin.
        DONE: `rotTexture()` in hcSprites.ts bakes 24 canvas textures at load
        (12 bodies × 2 recipe variants, deterministic clumpy blotch/blood noise,
        maw kept dark, underwear → rags); walker pool = the 24 rot skins;
        `hc-zc` civilian-twin sheets no longer loaded; named zombies untouched;
        `window.game` exposed for headless verification. Verified: full turbo
        run to "GREG SURVIVES", 14-pick board, walkers/corpses/risen managers
        all reading correctly, console clean.
- [x] **Phase 6 pre-work — Yahoo league history seeding (2026-07-18, pulled forward ahead of Phase 5 at Matt's request)**
  - [x] One-time OAuth against the league's Yahoo developer app (reused from
        ~/repos/tinker.fail: same client creds, `tinker.local` redirect + mkcert
        certs; hosts entry already present). `npm run yahoo:auth` → tokens in
        `.yahoo-tokens.json` (gitignored), auto-refreshed by the SDK thereafter.
  - [x] `npm run yahoo:fetch` — walks Yahoo's year-over-year `renew` chain
        backwards from the 2025 league (461.l.185083) and saves per season:
        meta, settings, final standings, teams/managers, draft results,
        transactions, every weekly scoreboard → `data/league-history/<season>/`
        (committed — Matt's call: private repo, lore data survives machines)
  - [x] `npm run yahoo:distill` — per-manager dossiers (career records,
        titles/last places, playoff + nailbiter records, nemesis/victim
        head-to-head, signature games, trade partners) as
        `data/dossiers/<name>.md` + `league-almanac.md` + `managers-seed.json`
        with suggested aggression/loyalty/luck/cowardice (league-relative
        percentiles, formulas documented in the JSON — hand-tune in Phase 6).
        Identity = exact Yahoo nickname (GUIDs now come back "--hidden--");
        only the 14 current (2025) managers get dossiers; both 2012 Bryans
        merged into Bryan (Matt); "nick"/"Nick" are two people, kept split.
  - [x] Wire into the game (2026-07-19): `managers.ts` = the real 14 (short
        display names + `yahoo` key linking to dossiers; history-derived
        agg/loy/lck/cwd; colors + hc casting still Phase 6 placeholders;
        NICK/NICK2 pending Matt's identification) and `sidecar/lore.md`
        rewritten with real history — league facts, 14 capsule bios,
        must-service rivalries, record book; inside-joke TODOs left for Matt
  - [x] Integrate JOSH's 2024 preseason preamble (2026-07-19, provided by
        Matt; verbatim + team→manager decode table in
        `data/lore/2024-preseason-preamble.md`, verified against the fetched
        2024 draft order). Unlocked: JOSH is the league's bard; nicknames
        Hut=BRYAN, Miller=ERIC, Shore=JOE, Nevans=NICK, Horgan=MIKE,
        Demich=MATT; NICK=Jets fan / NICK2=Martin's Italy travel buddy;
        rituals (championship belt, whammy shots, baby karma, rename game)
        all folded into `sidecar/lore.md`
  - [x] Matt's lore interview + identity corrections (2026-07-19): "tr" =
        Toms River NJ; ADAM is BRYAN's son (Huntenburgs — Hut & Big Hut;
        owned Bamboo in Seaside Heights, of Jersey Shore fame); the two 2012
        Bryans were DIFFERENT people (un-merged — team 2 "Hut" = Big Hut
        continues, team 11 "SuckMyVick" departed after 2012); Mark ≠ Martin,
        confirmed — Mark left after JOSH's infamous swindle trade; Nicks
        named: NICK→NEVANS (Jets fan), NICK2→NIZ (Italy buddy) in
        managers.ts/lore.md/personas.ts; Jar Jar Binks punishment (MARTIN,
        the only one ever enforced); belt is white/black WWE-style, with
        ADAM. Distill re-run; BRYAN loy 77, JON loy 44; dossiers + lore.md
        refreshed
  - [x] Draft busts & steals — "Draft crimes" (2026-07-23, Matt's ask; his
        calls: blend methodology — positional-rank labels + raw points for
        the booth; 2021–2025 only, the years the room remembers; surface in
        dossiers/almanac + booth lore + a browsable league page, NO hype-tape
        changes). `npm run yahoo:fetch-draft` resolves the draft-results
        player_keys nobody was consuming into names/positions + SEASON POINTS
        IN LEAGUE SCORING (player_points only exists league-scoped) + each
        season's league-wide top 200 (honest finish ranks vs waiver-wire
        guys) + Yahoo ADP where kept (2021–24 yes, 2025 purged) →
        `data/league-history/<season>/draft-players.json`. Distill now scores
        every pick: value = season pts − slot expectation (avg season of the
        Nth-best positional finisher across the window); busts ranked
        CAPITAL-WEIGHTED (a rd-11 QB miss isn't a crime), steals raw (late
        is the whole joke); leaderboard shown vs league average because
        everyone loses to hindsight. Outputs: draft_history per manager in
        managers-seed + dossier "Draft record" sections + almanac Draft Room
        (halls + drafter leaderboard) + full pick log
        `data/dossiers/draft-history.json`; lore.md "Draft crimes" section
        (J-MART the commissioner is the WORST drafter −847, JOE best +740,
        JOSH 1/15 early hits, the McCaffrey curse, NEVANS×Rodgers ×3 incl.
        the 0.0, Kupp the monkey's paw, MIKE's rd-4 Gus Edwards zero) + a
        TODO for Matt: which crimes does the room still argue about?
        `npm run yahoo:draft-room` renders `data/lore/draft-room.html`
        (show palette, committed dark; blood=bust/toxic=steal, values
        printed everywhere) — published for the league:
        https://claude.ai/code/artifact/b213b934-2bff-4b95-ad7b-08ea95012072
        CAVEAT for the booth: season totals ≠ "points while rostered" — a
        bust is a draft-day crime, never "carried him to the playoffs".
  - [x] Lore corrections (2026-07-27, Matt): JOSH is the league's MAYOR, not
        the bard — he makes friends with everybody, talks to everybody,
        always knows everybody (supersedes the "bard" framing above; the
        preamble authorship is still his). Bamboo is PAST TENSE: ADAM and
        BIG HUT *used to* own it, the bar no longer exists — never "Adam's
        bar," never present-tense ownership. Applied to `sidecar/lore.md`,
        JOSH's tale-of-the-tape tag in `src/data/managers.ts` (THE MAYOR OF
        TOMS RIVER) and his hype-tape line in `data/hype-tapes.json` — that
        one line is now a TTS cache miss and gets voiced live at pregame
        (every other line still hits the cache). NOTE: do NOT re-run
        `scripts/audio/pregen-broadcast.mjs` to warm it — that script
        rewrites hype-tapes.json from a fresh LLM pass and would discard the
        hand edit.
- [x] **Voice acting, SFX & score — the broadcast gets real audio (2026-07-19, Matt provided ELEVENLABS_API_KEY + OPENROUTER_API_KEY)**
  - [x] Casting (Matt's calls: classic-NFL-booth texture; all three extra
        roles; full score; sharp-but-loving roast level): BRICK = Matt's
        pre-existing "Cotton Dodgeball" clone, HOWIE = "Pepper Brooks
        Dodgeball" (found in the ElevenLabs account — the Dodgeball announcer
        archetypes ARE Brick & Howie), plus three Voice-Designed roles: MORT
        (In Memoriam narrator, opens every eulogy), PA (Township emergency
        broadcast — scripted deadpan-bureaucratic bulletins over world-event
        cards, radio-filtered in the browser), HYPE (tale-of-the-tape trailer
        voice for pregame). `sidecar/voices.json` = cast sheet; audition page
        with all candidates at `assets/audio/auditions/index.html`; recast via
        `scripts/audio/design-voices.mjs <role>` (~1k credits/round).
  - [x] `sidecar/tts.ts` — ElevenLabs stays server-side (key never reaches the
        browser); base64 MP3 rides the existing ws; sha1 disk cache in
        `assets/audio/cache/` (reruns free); 3-slot pool with a priority lane
        for card-holding lines; `TTS_OFF=1` = free rehearsal mode (browser
        speechSynthesis fallback, same show).
  - [x] Booth.ts WebAudio playback: caption sync with v3 audio-tag stripping
        ([laughs] etc. perform but never display), per-speaker caption colors,
        PA radio EQ chain, 45s card-hold window, speechSynthesis fallback.
  - [x] Dialogue upgraded live on OpenRouter (sonnet-4.5 default): five-voice
        cast sheet in personas.ts, sharp-but-loving calibration, v3 audio-tag
        performance direction, eulogy = MORT line + 3-line booth format.
        Banter holds while a eulogy is in flight (the booth doesn't talk over
        a memorial — also keeps the render queue clear for the ceremony).
  - [x] SFX bank: 13 slots / 28 samples (`scripts/audio/generate-sfx.mjs` →
        assets/audio/sfx/) layered into SoundKit — random variant + rate
        jitter, procedural synth remains per-slot fallback, ambience bed stays
        procedural. [N] now mutes SFX + music together.
  - [x] Score: 4 Eleven Music cues (`scripts/audio/generate-music.mjs`) —
        synthwave title theme (pregame + hype), funeral dirge (obit
        ceremonies), one-shot victory fanfare, low tension bed — driven by
        Jukebox.ts state poll with crossfades, ducks to 30% under booth VO.
  - [x] Pre-generated broadcast (`scripts/audio/pregen-broadcast.mjs`): PA
        bulletins cache-warmed; the 14 hype tapes written once by the LLM into
        `data/hype-tapes.json` (committed, hand-editable — re-run to re-voice
        edits) and served instantly by the sidecar (roster-validated, live
        fallback). Pregame is now instant, deterministic, free.
  - [x] Verified end-to-end in the browser (Playwright + live sidecar): tapes
        with THE TAPE captions + title theme, live BRICK/HOWIE banter with
        real audio, TOMS RIVER EBS bulletin on a supply-drop card, IN MEMORIAM
        line on an obit card over the dirge, 13 SFX slots + 4 music buffers
        decoded, speechSynthesis idle (real audio path). Budget: ~14.3k/40k
        credits spent this cycle (voices+SFX+score+pregen+testing); quota
        resets Aug 19 — a fresh 40k covers show night (~25k) comfortably.
- [x] **Broadcast presentation v2 (2026-07-20, Matt: cutaways like real booths + camera/map/label upgrades)**
  Order locked with Matt: labels → cutaways → map expansion → auto-cam v2.
  - [x] Label legibility: name tags + HP/stamina bars counter-scale against the
        camera (`max(1, 0.9/zoom)`) so a full wide shot stays readable — incl.
        dead survivors' ☠ tags and named walkers (Agent/Zombie `layoutLabels`).
  - [x] Booth cutaways — the short-circuit: `Attention.ts` (browser) watches the
        damage flow and fires hot beats (mauled ≥22 dmg in 3s w/ walkers, PvP
        brawl, knockdown) with rate limits (20s global, 40s per-agent, downs
        bust the gap at 6s); suppressed during ceremonies/pregame/postgame.
        Director cuts mid-sentence: `{t:'cut'}` (client flushes untagged queue,
        hard-stops current audio), instant cached stinger (6 pre-voiced
        interrupts, `STINGERS` in director.ts, warmed by pregen script), then
        the LLM's urgent present-tense live call as `hot` lines that bypass the
        banter cap. In-flight banter that finishes rendering after a cut is
        dropped (`cutSeq`). Director-side 20s cut cooldown; rate-limited beats
        fall back to the buffered banter path. Knockdown events route through
        `Attention.noteDown` first — hot when possible, buffered otherwise.
        Verified live E2E: stinger at +0s, live call at +10.7s, mid-line cut
        + queue flush + hot bypass all exercised. `agent.heat += 6` on every
        beat pulls today's auto-cam to the same story (camera v2 will consume
        `attention.current` directly).
  - [x] Map expansion: 4480×1620 (~1.56× area) — the Shore Medical District
        east of the old town. HOSPITAL (medkit motherlode, ambulance +
        injured stretchers at the doors, walkers can spawn inside — haunted
        on purpose) and POLICE STATION (bats+medkit armory, road-side entry
        is a smashed breach since the art faces south), second avenue,
        helicopter on a baked landing pad, police cars, district dressing.
        Pacing rescaled: ZOMBIE_CAP 70→110, 16 starting walkers, spawn
        cadence ×1.56, siren floor 1800ms — 110 walkers renders at 110fps.
        Camera floor/establish derive from map dims (`WIDE_ZOOM`); establish
        centers on the survivors' centroid. BONUS FIX: [R] RESTART had been
        crashing since the canvas-texture work (stale `town-ground` key) —
        all canvas textures now clear stale keys; restart is show-safe.
  - [x] Auto-cam v2: hot beats own the camera (12s lock, zoom 1.45–1.6);
        situational zoom otherwise (fight 1.25, flee 1.0, travel 0.85);
        hard cut when the new shot is >60% of visible width away (no more
        slow cross-map drags); `aimPoint` frames victim + foe/pack together;
        manual wheel/keys pin zoom until [A] returns it to auto. Verified
        live: 48/48 beat samples on the beat agent, 6 clean cuts in 90s
        incl. a 2735px cross-map cut, zoom breathing 0.33–1.45.
- [x] **Booth tightening (2026-07-21, Matt: chaotic/unnatural — delayed calls,
      death-screen audio clipped, cutaways too frequent)**
  - [x] Death-screen protection: hot lines (stinger + live call) are dropped
        browser-side while any card is up (`Booth.hotAdmissible` — the
        pre-death fight is old news once the obit shows); natural card close
        is graceful (speaking eulogy line finishes over resumed action; only
        manual SPACE skip hard-cuts, `cardClosed(tag, hard)`); post-card
        `Attention.settle()` clears stale damage windows + 5s beat breather
        (kills the instant post-card cutaway stampede — CUT_GAP used to run
        down in real time while the sim was frozen).
  - [x] Rarity: CUT_GAP 20→45s, BANTER_GAP 14→30s, HOT_DMG 22→30 + victim
        must be ≤50 HP (a scare isn't a story). Stinger only plays if the cut
        actually interrupted speech (`cutLive`) — no more "hold that thought"
        into silence. Verified: 31s of clean dead air after a card, single
        banter line after.
  - [x] Hot lane (latency): live call is now 1 Brick line ≤30 words, gen'd on
        BOOTH_HOT_MODEL (default anthropic/claude-haiku-4.5, 120 tok, 15s
        leash) + ElevenLabs Flash v2.5 (`ELEVENLABS_FAST_MODEL`, ~75ms model
        latency, half-price credits; v3 audio tags stripped pre-render —
        flash verified live against brick's cloned voice). Stale-call guard:
        browser drops a live call if its beat is >15s old or the agent died;
        director drops it if a eulogy started mid-render. Camera beat lock
        8→12s so the shot covers the call actually playing. Banter prompt now
        orders past tense / skip for superseded events (no more fake-live
        narration of old news; "1:12 = 1m12s" fix stays).
        Measured beat→air: stinger +2ms (cached), live call +2.0s silent /
        +3.0s cut-into-speech (was 8–12s). E2E: cut-into-silence (stinger
        skipped), cut-into-speech (mid-word stop + stinger), mid-card beat
        (all dropped, memorial untouched), rate-limited beats → banter path.
  - [x] Present-tense banter (Matt: "narrate the present like real
        broadcasters"): Booth heartbeats `{t:'quiet'}` every 4s while its
        speech queue is empty (suppressed during cards/pregame), carrying
        `scene.tableau()` — a per-survivor "RIGHT NOW" snapshot (state, POI,
        walkers near, low HP), most interesting first. Director only writes
        banter when the air is open (`boothQuiet` + gap; any line sent
        un-quiets), so the script is authored ≤4s-fresh and airs ~2s later on
        the fast lane (banter TTS now Flash; v3 stays on eulogies/PA/hype).
        Prompt leads with the tableau (present tense), buffered events ride
        along in past tense, quiet stretches get one color line at 2× gap
        (60s). Cards own the air completely now: untagged banter is dropped
        while a card is up (PA exempt) — post-card the heartbeat triggers a
        fresh, current segment instead of stale leftovers. Banter renders
        also drop if a death/cutaway beat them to air. BOOTH_MODEL default
        flipped to sonnet-4.6 (won cutaway bake-off + eulogy shootout; same
        price as 4.5, consistently faster; mini/others one env var away).
        Verified live: cold open narrated the opening tableau, live HP
        callout ("J-MART at thirty-seven HP — EXPOSED") true at air time,
        eulogy uninterrupted, machete grab correctly past-tense.
- [x] **Broadcast Server v2** (kicked off early by Matt 2026-07-21; design in
      `PLAN-BROADCAST-SERVER.md`) — authoritative sim in the sidecar + browser
      as delayed replay renderer.
  - [x] Stage A — sim/render split: pure sim core in `src/sim/` (zero
        Phaser/DOM, purity gate in `npm run check`, runs headless in Node via
        `npm run sim:smoke`), browser entities became render views. The
        all-in-browser fallback show build is tagged `stage-a-fallback`.
  - [x] Stage B — sidecar hosts the one true Game (60Hz step, 12Hz snapshots,
        keyframes + replay buffer for rejoin), Director/Attention in-process
        (quiet-heartbeat ws protocol dissolved), ShowRunner runs ceremonies
        server-side with deterministic audio-duration card holds, browser is
        a net-client renderer (`src/net/`), Booth is a timeline audio
        scheduler. Roles: `?role=producer` (0 delay + pause/speed/restart/
        skip), `?delay=N` viewers. `PREGAME=1` / `TURBO=1` env knobs.
  - [x] Stage C — real broadcast delay: obs default 15s with jitter margin +
        auto-widen, hindsight camera peeks ahead in the buffer, producer
        buffer-health readout. Booth lines air within ±250ms of their subject
        on a delayed client. Phase 5's companion feed = same stream at
        stream-matching delay (`role=companion`).
  - [x] First-viewing tuning pass (Matt's 4 notes, 2026-07-21):
        1) Dead-air open — root causes: welcome replay used a timestamp
        boundary, so the stream-0 start PA was NEVER delivered to anyone who
        connected after match build (fixed with a msg seq counter on the
        replay log), plus nothing between the PA and the first 30s-gap
        banter. Now: `director.coldOpen()` airs a scene-setter right behind
        the PA (fires at match build, or when the last pregame hype card
        closes), and the buffer-building freeze shows an "on air in Ns"
        countdown in the BUF readout. 2) Card-open→eulogy gap — ShowRunner
        scheduled card lines at `streamNow()+150` when audio RESOLVED (seconds
        after open); now anchored to card-open time (+400ms lead-in, floor
        `now-12s` to stay inside a 15s viewer's runway) — verified 400ms on
        every card. 3) Commentary/camera mismatch — lines carry `who` (subject
        agent ids: banter/cold-open via name scan, hot lane via beat agent);
        camera line-follows `booth.onAirWho` below beats/pre-cuts; big beats
        RETRACT pending banter over the wire (`line-drop` finally used — the
        delay makes the near future editable; talking lines survive for the
        stinger cut, 250ms fuzz); killcam now owns the air until its card
        opens (untagged lines blocked, not just cut); peekBeat no longer hard
        pre-cuts uncovered knockdowns (covered ones arrive as `hot`).
        4) ElevenLabs read "NIZ" as N-I-Z — TTS-only respell table in
        `sidecar/tts.ts` (`NIZ`→"Nizz", applied to render text + cache key,
        never captions; phoneme tags unsupported on v3/Flash-2.5).
  - [x] Backlog pass (Matt's 2nd viewing, 2026-07-22): three leaks behind
        "booth trips over itself in dense action" — 1) cutaway live call had
        no staleness guard and re-stamped its own airAt (`max(callAt, now)`),
        so a slow hot-lane render aired a "RIGHT NOW" call up to 15s late and
        `who` dragged the camera back to the old subject; now >6s
        (CUT_STALE_MS) past the beat → `cutFizzled()`: drop, hand ev to the
        banter buffer (past tense), rewind lastCutAt (+15s not full 45s gap)
        and lastBanterAt (~8s) so the air refills. 2) banter that SLID past a
        cutaway beat escaped both nets (server retracts only post-beat airAt;
        client cut only stops the PLAYING line) and aired right after the
        stinger — Booth.update() now purges pending untagged non-hot/pa lines
        scheduled at or before any due hot line's airAt. 3) banter buffer
        re-served covered/stale events — deaths now clear the buffer and never
        enter it (the ceremony IS the coverage); hot/knockdown items older
        than 25 sim-sec age out at banter time. Plus voice-shape variety:
        eulogies pick shapes (marquee deaths — first blood, PvP, elimNo≥11,
        kills≥2 — get the full mort/brick/howie/brick; mid-pack rolls
        45% mort+brick, 35% mort+howie, 20% full; howie's roast now reacts to
        Brick's line, not the death), world-event reactions are mostly solo
        (35% brick / 25% howie / 40% exchange where the 2nd line answers the
        1st), banter prompt asks one voice to carry with replies not
        re-takes. Verified: 16-assertion synthetic suite (fake-clock Director
        + DOM-stub Booth), checks, both smokes, full-match run, probe (cards
        still 400ms-anchored, cold open intact). Zero TTS credits spent; the
        real-voice dress rehearsal is still owed.
- [x] **The Wilds — forest ring, perimeter spawns, walk-in opening (planned +
      SHIPPED 2026-07-22, commits c25f09d/a33c65b/8b3909a; Matt: spread agents
      out DayZ/Tarkov style — spawn around the outskirts in woods, converge on
      town). Outcome: sim-smoke funnel 12–14/14 in town by 3 sim-min, matches
      6–16 sim-min, FULL wire match 13 deaths 18/18 cards 14 locks, fix-probe
      intact (PA 0.2s, cold open 8.2s, cards 400ms). Screenshot review:
      https://claude.ai/code/artifact/22dfc20c-2d91-4a9e-bc01-1874b1409157 —
      new shapes/opening not yet heard with live LLM + real voices (dress
      rehearsal). Deviations from plan: checkpoint zones got clearR 430
      (bigger treeless pockets than the label radius); old sk-barricade
      roadblocks intentionally left at the town line (the shift lands them
      exactly where the roads cross the treeline); WIDE_ZOOM kept at full-map
      fit as planned.**
  - Geometry: MAP 4480×1620 → **5760×2880** (2.28× area, 2:1 aspect). The town
    keeps its exact layout, shifted +640/+630 so a ~640px forest band rings it
    on all four sides (640px ≈ 12s at walk speed — outskirts, not wilderness).
    town.ts keeps authored literals and applies TOWN_DX/DY at export time (one
    mechanical diff, no coordinate rewrites); ROAD_H/V bands extend to the new
    edges (the highway pierces the woods and dead-ends at checkpoints); export
    `TOWN` rect + `inWoods(x,y)`. All consumers found via grep already derive
    from MAP_W/H (border walls, breach sides, zombie center-bias, supply-drop
    scatter, minimap 180/MAP_W, WIDE_ZOOM, decals RT, ground bake).
  - [x] Forest: `FOREST` tree/rock array generated at module scope in town.ts
        with a seeded PRNG (mulberry32, fixed seed) — pure & deterministic, so
        the sidecar builds identical colliders to the sprites the browser
        draws, no wire sync. ~230 trees (1/40k px² over the ~9.3M px² band),
        min-gap ~110px, exclusions: roads±90, town rect+40, POI aprons, spawn
        clearings. Art: LimeZu Camping trees (349 variants — pick 6–8 + a few
        Tree_Dead) + Rock_1–9; same coll boxes as existing trees; tufts/pine
        cones/sticks visual-only. Ground bake: darker mottle + 2× tuft density
        + dirt patches in the band so the treeline reads on the wide shot;
        denser tree row hugging the map border. Quarantine dressing
        (sk-barricades/barbed-wire at the old road ends) moves to the NEW road
        ends, beefed up with Military_Base barbed wire/barriers/tents.
  - [x] New POIs: **FARMHOUSE** (LimeZu Country_House 288×256 native → 576×512
        world) — a true enterable Poi in the north woods; doors s + w-breach;
        loot snack/snack/medkit/bat; compose/bakeFloor/roof-fade/label all
        free via POIS membership. **CAMPGROUND** (south woods): open-air loot
        site — Camping tents/campfire/benched-table/backpacks as dressing with
        colliders, no walls; 4 OUTDOOR_LOOT items (add optional per-item `at`
        label). **CHECKPOINT WEST/EAST** at the highway ends: military medical
        tents + 2 medkit-ish loot each (the triage that failed). Add
        `ZONES`/`zoneAt(x,y)` so tableau/feed say "the CAMPGROUND" /
        "CHECKPOINT WEST" / "the WOODS" instead of 'the open'.
  - [x] Spawns & opening: agents spawn on the **rectangular perimeter ring**
        inset ~300px from the map edge — equal arc-length spacing along the
        ring (≈1060px apart vs today's 230px min-gap) + jitter + random
        rotation per match (ellipse rejected: dips inside the town corners on
        a 2:1 rect). Initial 16 walkers scatter INSIDE the town rect only (the
        outbreak is in town; woods start quiet, singles there are evadable) +
        2–3 seeded at the campground/checkpoints guarding loot, Tarkov-style.
        Creep-in spawns move from map edges to the treeline ring (~120px into
        the woods) so town pressure holds; endgame centroid squeeze unchanged.
        Breach world event fires from town-rect edges ("pouring out of the
        trees"), not map edges. Supply drop 70% town / 30% anywhere. New
        `OPENING_GRACE_MS = 75000` gates the stall/scent check so the trek
        stays quiet (bite ramp already softens act 1; PvP needs 120px
        proximity so the ring self-gates it). Loot-need scoring
        (need/(100+dist)) already produces the funnel-in: everyone beelines
        to their nearest woods site or edge POI, then pushes inland — zero AI
        work needed. Tuning lever if the trek drags: jog-in-the-woods when
        unthreatened, or shrink the ring inset.
  - [x] Pacing: ZOMBIE_CAP 110 → **140**, NOT density-preserving 250 — the
        point is breathing room; town density holds because creep-ins enter
        at the treeline and wander biases toward center. Spawn cadence ramp
        unchanged; STALL_MS 25000 unchanged after grace. Watch a match, then
        tune.
  - [x] Presentation: WIDE_ZOOM drops 0.333 → 0.1875 — keep it; the opening
        establish (14 phone-light dots emerging from the treeline all around
        the map) is the new money shot and labels counter-scale. Clamp
        establishes to the town band (~0.26) only if rehearsal says illegible.
        Minimap auto-scales (band → 92px tall); shade the woods band darker
        green. NightLight needs nothing: no fixed lights in the woods =
        naturally dark, survivors' phone auras keep trekkers findable. Decals
        RT grows to 5760×2880 (~66MB GPU) — half-res + setScale(2) only if
        the streaming rig complains.
  - [x] Booth: tableau uses poiAt ?? zoneAt ?? 'the WOODS'; one context line
        in the director persona/cold-open prompt ("dropped at the treeline
        around a sealed quarantine town; the opening minutes are the walk-in")
        so the booth calls the hike, not phantom action. PA bulletins fine.
  - [x] Verify: extend sim-smoke with a funnel assertion (≥12/14 agents inside
        the town rect by ~120 sim-sec — catches tree-stuck steering, the main
        risk since agents path by straight-line + detours, no pathfinding);
        checks + both smokes + FULL=1 + fix-probe; playwright screenshot of
        the wide shot + minimap for Matt's eyeball pass. All mock/TTS_OFF.
- [x] **Spend meter — OpenRouter + ElevenLabs balances in the HUD (2026-07-22;
      Matt: "track it at a glance", balance is enough if consumption is hard).
      Shipped both.** `sidecar/usage.ts` polls every 30s (free GETs, keys stay
      server-side): OpenRouter `/api/v1/credits` for the account balance +
      `/api/v1/key` for what THIS key burned (the account has other projects
      on it, so key usage is the honest per-show number), ElevenLabs
      `/v1/user/subscription` for cycle credits + reset date. Session spend is
      measured as a delta against the first poll rather than counted locally —
      cached TTS renders cost 0 and Flash bills at half rate, so tallying
      characters in-process overstates it. Rides the ws as an out-of-band
      `usage` message (never msgLog'd: spend is a right-now number, not part
      of the delayed timeline) + sent to each joiner after `welcome`.
      HUD = second row of the status panel (`#meter`, `src/broadcast/CostMeter.ts`),
      colour-banded green/amber/red — ElevenLabs bands are "shows left" at
      ≈25k credits per show. **Producer view only** (balances are production
      chrome, not broadcast content); `?cost=1` forces it on any view,
      `?cost=0` off. Sidecar also logs the summary line on change. Verified
      live: HUD read `OPENROUTER $11.49 · ELEVENLABS 49.5k ↻8/19`, then the
      booth's own OpenRouter calls moved it to `$11.47 −$0.02` → `$11.44
      −$0.06` across polls; obs view hidden, `?cost=1` shown; checks green.
      ElevenLabs spend this session: 0 (ran TTS_OFF), which also confirmed the
      EL delta tracks real renders rather than local character counting.
- [x] **Lobby / start screen — the server boots armed and waits (SHIPPED
      2026-07-22; Matt: "server starts and waits; UI has a start screen with a
      button").** Sidecar boots into `phase: 'lobby'`: the world is built (the
      frozen treeline tableau ghosts through the veil — a free establishing
      shot) but the stream clock never ticks and snapshots/keyframes/director
      banter are all gated off — zero pre-show LLM/TTS spend and no unbounded
      msgLog. START = the battle-tested restart path (reset → buildMatch →
      re-welcome all) with the opening beats fired on the live build; `[R]`
      restart now returns to the lobby (fresh world roll) instead of
      relaunching instantly. The start screen offers the pregame choice —
      "START THE SHOW" (hype tapes first) vs "skip the tapes" — which retires
      the `PREGAME=1` boot env. START is accepted from ANY joined view (all
      localhost; no-op once live); everything else stays producer-only. The
      card shows a booth preflight line (LIVE+model / MOCK, ELEVENLABS /
      BROWSER voices, view delay) and the status pill no longer lies 'LIVE'
      in mock mode. `FullState.lobby` rides the keyframe; PROTOCOL_VERSION 3.
      Verified: broadcast-smoke grew lobby assertions (boot-lobby, zero
      snaps/lines pre-start, start→live welcome, restart→lobby welcome) +
      FULL match; browser pass confirmed producer + plain-obs start, [R]
      round-trip, pregame tapes, and the delayed view's "on air in Ns"
      countdown after a lobby start.
- [x] **Agent AI v2 — universal smarts + alliances + speech bubbles (SHIPPED
      2026-07-22; Matt picked items 1/2/4/5 from the expansion exploration —
      item/zombie/specials ideas parked in `ideas.md`).** Four universal AI
      upgrades plus a sight gag, all pure-sim:
      (1) *Decision ladder* — think() is now ordered rules over one shared
      perception pass (survive → flee/fight upkeep → ally aid → heal → grudge
      → prey → pact → shelter → regroup → reroute → chatter); tuned numbers
      unchanged, new behaviors are one rule each.
      (2) *Danger awareness* — `DangerField` (320px cell grid of living
      walkers, 400ms cadence, bilinear-sampled): flee headings pick quiet
      ground from 7 candidates (cowards look farther), loot scoring divides
      by local danger (cwd-weighted), roam reroutes away from hordes ahead.
      (3) *Alliances & betrayal* — the dormant `loy` stat finally drives play:
      mid-game pacts (mutual `allyId`, 60s grace, window closes ≤6 alive),
      travel-together loot gravity + regroup, ally defense (joins fights vs
      swarms and pvp attackers), auto-dissolution at ≤5 alive with
      loyalty-rolled BETRAYAL (lower-loy partner turns if close), rare
      finish-a-downed-ally dark path (loy<45 agg>55), ally-death grudges;
      `pact`/`pact-end` events → booth lines + feed, death event gained
      `betrayal` flag, tableau says "alongside ally X".
      (4) *Road travel* — closed-form routing over the 3-band road network
      (highway + two avenues), taken only when ≤1.35× direct distance; woods
      walk-ins file down the highway past the checkpoints.
      (5) *Speech bubbles* — authored quip bank (`speech.ts`, 21 triggers,
      personality-split chatter, `Manager.quips` hook for Matt's Phase 6
      lines), sim-side rate limits (per-agent 12–20s + 2.8s global; story
      beats bypass), `speech` events → renderer bubbles (mood-colored border,
      counter-scaled with labels, replaced-per-agent, fade). Booth never
      reads them.
      PACING: first build stalled endgames at alive=4 (danger-smart agents
      orbited the empty quiet); fixed by ringing a RANDOM survivor (not the
      centroid), giving scent convergence real cross-map pursuit via noise
      beacons, and a 12s endgame stall fuse. Measured vs baseline: runtime
      10–17 sim-min (was 7–11, band intact), death mix unchanged (~27% pvp
      vs 23% baseline), pacts 4–7/match, betrayal ~1 in 3 matches, quips
      ~12/min. sim-smoke now asserts speech alive + spam cap + no dangling
      pacts + ≤28min pacing guard. Verified: checks green, 6× sim-smoke,
      broadcast-smoke + FULL (13 deaths/21 cards/14 locks with pact+speech
      events on the wire), live browser pass (mock sidecar, zero credits):
      bubble render, 🤝 alliance feed line, cards/killcams unaffected.
      NOTE: quick (non-FULL) broadcast-smoke's 75s window is now marginal —
      first blood lands 0.8–2.9 sim-min, so a slow open can miss it; FULL is
      authoritative. Speech cadence knobs: `GLOBAL_GAP_MS`/per-agent cooldown
      in speech.ts, per-trigger `p` at call sites.
- [ ] **Phase 5 — Betting & companion site** (spike approved 2026-07-22; mock:
      https://claude.ai/code/artifact/38f768b3-2872-4b59-95e1-c21770d1de87)
  - [x] Stage 0 — the book (2026-07-22, commit 21e97df): `sidecar/book.ts` =
        append-only journal, entries tagged by match — abandoned matches
        ([R]/crash) roll back wholesale, pre-event bets survive; odds locked
        per slip at placement; magic-link tokens minted into gitignored
        `data/book.json` (`BOOK_FILE` env for tests, `npm run book:links` /
        `book:reset`); HTTP + ws share the sidecar port (hosting-agnostic —
        tunnel vs Railway still open); companion snaps slimmed to 2Hz, no
        walker array
  - [x] Stage 1 — companion pre-event (2026-07-22, commit 390ab20):
        `sidecar/companion.html` at `/b/<token>` — 5-line explainer, podium
        group + YOUR NUMBER + 10 props, free-form stakes with live winnings
        calc, slips survive reload/server-restart via welcome; odds from
        `npm run odds:sim` (500 outbreaks, sharded child processes because
        phaser-box2d's world pool corrupts ~25 create/destroy cycles in) →
        committed `data/odds.json`, hand-tunable
  - [x] Stage 2 — live engine (21e97df): 7 auto-triggers (next-out on obit
        close, death-watch, kill-counter w/ progress, pact-watch,
        supply-sprint, blackout, revenge-watch), one market at a time, 90s
        global gap + per-kind cooldowns; only post-lock events resolve;
        premise dying mid-window voids + refunds on the spot; per-market
        settlement as outcomes land; pity floor 20; BRAIN STASH loot type
        (4 on map + 35% of supply crates) pays the agent's owner 25;
        producer veto = [V]
  - [x] Stage 3 — broadcast surfaces (390ab20): `src/broadcast/TheBook.ts`
        overlay — live-bet card under the minimap (open → locked/progress →
        result w/ canned roast), THE BOOK panel above the hint line, toasts;
        pull-driven off `net.drainBook()` at the render clock. Verified:
        23-assertion wire probe (bets/locks/settlement/live lifecycle/
        rollback), live browser pass both views, checks + smokes green
  - [x] Companion LIVE tab — follow cam (2026-07-23): the real broadcast
        renderer in an iframe on a new first tab, following your agent.
        `?follow=<mgr>` puts the client in mobile mode (`src/mobile.ts`):
        portrait-native viewport (Scale.RESIZE), camera framed in WORLD-WIDTH
        terms — `FOLLOW_SPAN = 600` world px across the shorter screen edge,
        zoom re-derived on every resize/rotation — desktop HUD/booth/SFX all
        dark, one `#mchip` status line. Follow ladder: agent → named zombie
        after the turn ("hunting former friends") → sits with the body when
        the story ends. Iframe joins as a plain obs at the page's 15s delay
        (zero server changes, spoiler-safe by construction); companion
        sleeps/wakes the render loop on tab switches; live markets show a
        tap-to-bet banner over the map instead of yanking to BETS; SETTLED
        folded into THE BOOK to keep five tabs. Scope call (Matt): NO auto
        cam on the phone — the TV carries the storytelling. Verified:
        21-assertion playwright-core probe (zoom math at 3 viewports incl.
        rotation, follow err ≤23px, sleep/wake, banner, death ladder on a
        risen victim), checks + both smokes green. NOT yet tried against a
        Railway-style deploy (iframe needs the vite/built client served
        somewhere reachable).
  - [x] Real-phone fixes (2026-07-23, b7fd5cc): Matt's phone test (Android
        Chrome + iOS Safari) passed functionally but caught two desktop
        assumptions — NightLight's darkness sheet was a hardcoded 960×540
        screen box (a floating translucent rectangle on portrait phones;
        now sized to the live viewport, rebuilt on rotation), and
        body.mobile only landed when main.ts ran (HUD flashed on slow
        loads; an inline <body> script now sets it pre-paint and a #mboot
        "TUNING IN" cover holds until the world is built — it also names a
        dead broadcast server). The boot wait itself is inherent: vite dev
        modules + assets + welcome over LAN. 14-assertion probe green.
        GPU/heat verdict from the phone test: functionally fine so far; no
        mobile quality preset needed yet.
  - [x] Takeover cards on the phone (2026-07-23, cee45f4): eulogy memorial
        + world-event cards now render in mobile mode (they were DOM all
        along, just display:none'd) — sized via min() to both orientations,
        memorial type scaled with container-query cqw units. Killed the
        chip bug that labeled world events "ELIMINATION CEREMONY" (chip
        per-kind copy removed; the veil covers the chip anyway). Hype
        tapes deliberately stay TV-only.
  - [x] Stage 4 — whammy store (2026-07-23, ae66ed3): STORE tab + real
        route `/b/<token>/store` (same SPA, path-switched; URL follows the
        tab). Pre-seal = inactive preview: menu + on-pace check against the
        gate + a storefront promo card on BETS. The producer SEALS the
        night ([W] producer view, shift+W reopens, `npm run book:seal`
        offline) → persisted {ts, seq} marker in book.json; every phone
        auto-jumps to the store; sealed books refuse bets and START.
        Eligibility (≥1 bet AND >100) judged at the seal's pinned ledger
        seq — store spending can't revoke it. Redemptions: unlimited,
        two-tap confirm, instant redeem-ack + broadcast bank entry
        (why:'redeem', matchId null — rollback-proof, reboot-derived),
        REDEEMED ×n stamps, shared party ledger, per-verdict lockout copy.
        Menu (Matt hand-tunes): sidecar/whammies.ts. Protocol v7.
        Verified: 27-assert wire probe over three boots + 24-assert
        phone-viewport browser pass + checks/smokes. Decisions (Matt,
        2026-07-23): instant self-serve on phones, NO stream display
        (stream is over by then); unlimited buys; producer-command seal;
        redemption happens WAY after the live event → everything persists
        in the book. book:reset now also unseals.
  - [x] Stage 5 — THE POSTGAME (2026-07-25): the show had no ending. Thirteen
        full memorial ceremonies, then a banner — the weakest sixty seconds
        were the last thing the league saw, and the betting layer's payoff
        never reached the screen at all. Now three server-run takeover cards on
        the SAME ShowRunner queue every ceremony rides, so the broadcast delay,
        the sim freeze, [SPACE] skip and rejoin-mid-card all come free:
        a slow-mo **HERO LAP** on the last one standing (the killcam phase,
        longer — new per-item `lapMs`), then **CHAMPION** (the memorial card
        inverted: living portrait never turns, team color holds instead of
        bleeding to red, 👑 stamps where the ☠ goes, press-conference quote in
        the epitaph's slot — and PICK №1 locks HERE with the gong, on the same
        beat as every other pick, instead of silently at gameover), **THE BOOK
        OF THE NIGHT** (final balances against the 100 everyone started with —
        the same number the store gate is drawn at — plus biggest cash and
        worst beat off the settled markets), **THE ORDER IS SET** (all 14 picks,
        22s minimum hold: the one artifact of the whole broadcast the league
        keeps). Booth: one `champion()` call writes the quote AND the reaction
        together so Howie answers the quote instead of talking past it, kicked
        off at the LAST DEATH under cover of that memorial card so it's warm
        when the lap ends; `bookBoard()` and `orderRoll()` (MORT closes the book
        on the thirteen, BRICK signs off) resolve while the earlier cards play.
        Two new scripted PA bulletins bookend it. Protocol v8 (ChampCard +
        BoardCard/BoardRow; one client renderer, two board skins). Companion:
        the finished draft order now lives on the BOOK tab — the phone had NO
        draft order anywhere before this. Nobody bet → the book board is
        skipped rather than shipped empty.
        **Decisions (Matt, 2026-07-25):** all three beats; the quote is card
        text the booth reacts to (no new voice casting, no extra TTS); the
        whammy store gets exactly ONE on-air mention, no names and no counts
        (the PA bulletin leading THE BOOK) — the 2026-07-23 "no stream display"
        call was about redemptions, not about telling people the store exists;
        draft order on the phone.
        The banner and the corner order panel are now HELD behind the postgame
        and revealed when the veil lifts — see the decision log for why that
        matters more than it sounds.
        Verified: check + sim:smoke + quick smoke + FULL smoke (asserts all
        three finale cards open AND close after gameover, the champion payload
        names the right manager and carries a quote, the order board is 14 rows,
        pick №1 locks with 👑) + a live browser pass on all three cards at
        1600×900 and the companion order block at 414×896.
  - [x] Stage 6 — THE NIGHT OF, the post-show artifact page (2026-07-27): the
        draft order is what the league actually keeps, and until now it lived
        only on a Big Board that disappeared when OBS stopped. Two pieces,
        because the audit's framing ("generate it after the fact from
        book.json + the final order") turned out to be wrong: **nothing about
        the night was persisted anywhere.** The order was a field on the
        server, the memorial cards were wire payloads, the eulogies were
        promised Lines consumed by a card that closed, and a live market's
        title existed only while the Bookmaker held it — the ledger kept
        `L3-7` and opt `y` and nothing else. So:
        (1) **The capture** (`sidecar/recap.ts`) — the server accumulates the
        night off paths it already funnels everything through (`onSimEvent`,
        `emitShow` card payloads, `sendLine` card-tagged lines) and writes ONE
        file when THE ORDER IS SET closes: `data/recaps/night-<date>-match<n>.json`.
        Off the critical path by construction (the show is over), wrapped in
        try/catch anyway so a full disk can't throw through the ShowRunner's
        tick. `RECAP_DIR` env override. Untagged booth banter is deliberately
        NOT kept — that's the rehearsal harness's job, not the page's.
        (2) **The page** (`scripts/recap-page.mjs`, `npm run recap:page`) —
        one self-contained HTML file, draft-room.html's palette and pattern:
        champion + press-conference quote, the 14-pick order, THE BOOK with
        every slip (market title, question, option label, odds, result), all
        13 memorial cards with before/after portraits and the eulogy that
        played over each, whammies bought, and a full timeline (deaths, pacts,
        betrayals, world events). Portraits inline as data URIs (~4.5 MB;
        assets/ is gitignored, so a checkout without it degrades to colored
        monograms rather than breaking).
        **The two-file split is the design, not a shortcut**: the recap is the
        SHOW, `data/book.json` is the MONEY and is read fresh at render time —
        whammy redemptions happen hours later at the sealed store, so the
        ledger is always the newer truth. Slips join to the recap's market
        snapshot; the ledger is the authority on what was actually paid.
        Finishing totals count more than slips (pre-slate bankroll, brain
        stashes, the reanimation clause), so each slip card tallies those out
        and reconciles exactly to the aired board.
        Verified: FULL broadcast-smoke now asserts the dump (14-row order with
        the winner at pick №1, 13 obits that all kept their epitaph AND their
        eulogy, champion quote + booth call, every slip in the book resolving
        to a market in the recap, timeline reaching gameover) + a browser pass
        at 1200×1000 and 414×896 over four fixtures: the real smoke output, a
        nobody-survived night (14 obits, ☠ on pick №1), a nobody-bet night
        (book and store sections drop cleanly), and a full-money fixture
        covering wins/losses/voids/redemptions. Recap audited for secrets: 0
        of 14 magic-link tokens reach it.
        Also fixed here: broadcast-smoke got its own `RECAP_DIR` for the same
        reason it got its own `BOOK_FILE` in Stage 5 — smoke runs must not
        pile fake nights into `data/` next to the real one. `KEEP=1` keeps
        both as dev fixtures.
        **Both outputs are gitignored** (`data/recaps/`,
        `data/lore/the-night-of-*.html`) — they're run products, not source.
        A real deploy runs the show and then SERVES them; it doesn't commit
        them back. Note this diverges from `draft-room.html`, which is
        committed: that one is generated from Yahoo history that doesn't
        change, and it's 251 KB against this page's 4.5 MB of inlined
        portraits. Where the finished page lives after draft night (a bucket,
        most likely) is an open hosting question, not a repo one.
  - [x] ~~cloudflared tunnel or Railway deploy (Matt undecided)~~ → **Railway,
        decided + deployed 2026-07-27** (project `outbreak-night`). The
        one-origin hosting fix: sidecar serves `dist/` + `assets/` on its own
        port (wss + page + art, no mixed content, LIVE-tab iframe same-origin);
        `PRODUCER_KEY` gates `?role=producer` and floors public viewers at the
        spoiler buffer; Dockerfile + `railway up --no-gitignore` +
        `.railwayignore` (the gitignored licensed assets ship by upload, never
        via git; secrets/book excluded). Book + recaps on the `/data` volume
        (`BOOK_FILE`/`RECAP_DIR`). Run artifacts → Railway bucket is P1
        (finish-line.md 5½), after the dress test.
  - [x] Pre-event card on the phone's LIVE tab (2026-07-27): before START the
        tab followed a frozen world — on a phone that reads as a broken
        stream, not as "we haven't begun". LIVE now opens on YOUR tale of the
        tape: the saga intro's beats (speed-line burst, portrait punch-in,
        name slam in your team color, stat bars counting up, ⟨POWER LEVEL⟩,
        the career line, a zombie-portrait flicker teasing the turn) stacked
        for a thumb, with a live status foot — STANDING BY + the EBS card's
        rotating busywork in the lobby, `ON AIR IN :NN` through the delay
        pre-roll, "THE TAPES ARE ROLLING" while the hype reel plays — and a
        slate CTA that counts the open pre-event markets down, then flips to
        "✓ YOUR SLATE IS IN". Client-side (`#prelive` in companion.html), one
        additive wire field: `RosterEntry[]` on the welcome (name, team color,
        stats, tape tag/lore — the phone can't import managers.ts; static per
        boot, spoiler-free), PROTOCOL_VERSION 9. The map iframe still warms
        behind the card but sleeps through the lobby and wakes at START, so
        it's buffered by the time the card lifts. GOTCHAS worth keeping:
        (1) the burst overhangs the card and the punch-in scales past it —
        overflow that reaches `#prelive` makes it a scroll box, and re-showing
        the tab scrolls the focused nav button into view, shoving the card up
        by the overhang; both are clipped inside their own wrappers now.
        (2) The fallback monogram was sized in vh and its glyph painted over
        the header, eating whole words of it — sized to the frame and clipped.
        (3) An idle (opacity 0) `.toast` still swallowed taps meant for the
        button under it; `pointer-events:none` (that one protected the bet
        buttons too). (4) Hiding a tab cancels CSS entrances, so returning to
        LIVE replays the card — the stat count-up has to ride along or the
        bars refill under numbers that already landed. Verified: 21-assertion
        phone probe (lobby → START → pre-roll → handover), the pregame path
        skipped through to the outbreak, a 4-viewport fit matrix (SE 320×568
        through 430×932 and landscape), monogram fallback, betting regression,
        checks + both smokes.
  - [x] The companion after the show (2026-07-27): once the night is over the
        app stops being a broadcast companion and becomes the record of one —
        people open it later for the draft order, the betting results and the
        store, and everything that only meant something while the show was
        live now gets out of the way. THE TRIGGER IS THE LAST CARD, NOT THE
        LAST DEATH: `game.ended` flips at the final elimination, but the
        broadcast runs on for CHAMPION / THE BOOK OF THE NIGHT / THE ORDER IS
        SET, and a phone that jumped straight to the full board would spoil
        the TV's own reveal by a minute. New wire field `FullState.over`
        (= server phase `'over'`, the parked rig), PROTOCOL_VERSION 10;
        connected phones flip on the `card-close` of `fin-order`, cold ones
        read the keyframe. As built: a new **ORDER** tab — the champion slam
        plus the 14-pick board, the thing everyone screenshots — which appears
        the moment there is an order and is where the phone lands by itself at
        the sign-off (and on every later visit); LIVE goes away and its iframe
        is *released* (`about:blank` + attribute removed, so [R] can re-arm
        it) — no reason for a parked rig to keep a Phaser game and its
        textures alive all through draft night; BETS and OPEN go too, but only
        once they hold nothing real (a window that somehow outlived the match,
        a slip still waiting on settlement, both keep their tab); the agent
        chip stops reporting HP and becomes `YOUR PICK · №10 · 5th out — bled
        out`; INFO swaps the betting rules for what-happens-now; the store's
        gate copy reads as a verdict instead of a forecast; and the ORDER tab
        carries links to `/recap` and `/draft-room`, each shown only if a HEAD
        probe finds it (the recap doesn't exist until someone renders it, and
        the probe repeats so one rendered later still lands). One function,
        `tabOn()`, owns which tabs exist in which mode, and a viewer standing
        on a tab that stops existing gets bounced rather than left on a blank
        section — which also unwinds cleanly when [R] builds the next lobby.
        Verified: 30-assertion phone probe (`postshow-probe.mjs`) driving a
        REAL match to the sign-off against an isolated mock sidecar — lobby
        nav, the in-between window where LIVE survives and BETS doesn't, the
        sign-off handover, a cold reopen that learns it all from the keyframe,
        and the seal handing the phone to the store; checks + both smokes.
        KNOWN GAP for Matt: the order and the standings live in server memory,
        so a sidecar restart (a Railway redeploy) empties them — the durable
        record is the recap dump on the volume. Persisting the night for the
        companion is a separate call.
  - [ ] dress-test the companion at a real 15s delay against Twitch, from the
        deployed rig (full voices — the owed dress rehearsal)
  - [x] Walls block sight, pursuit uses the door (2026-07-27, commit 9e9b203):
        Matt caught zombies and survivors detecting each other THROUGH building
        walls and standing pinned against the siding trying to reach something
        unreachable. Sim-only fix: `hasLOS` in town.ts (segment vs the same
        wall rects physics uses, precomputed as `POI_WALLS`; door gaps are
        naturally see-through) gates ordinary walker sight, agent threat
        perception (think/flee/ally reads), pvp+pact perception, bites and
        attacks — while the siren, the anti-stall scent and breach targeting
        stay deliberately all-knowing (they are pacing valves, not eyes). When
        something IS known behind a wall, `approachPoint` — the shared
        route-to-the-entrance primitive, replacing agentSys's nearest-door
        routePoint — steers chase, noise pursuit, fight approach and indoor
        panic at a standoff point outside the best doorway, rounding building
        corners hop-by-hop when the door is on the far side (first cut aimed
        at the raw door point and just recreated the wall-pin one level out).
        Emergent win: holing up indoors genuinely hides you now, until the
        horde files in through the door. Verified: scenario probe (no
        through-wall acquire; forced-target zombie enters via door in ~3s from
        the doorless side and bites inside; indoor agent stays calm), checks,
        ~10 sim-smoke runs in band. NOTE: sim-smoke's spawn-gap assert flakes
        ~1/10 on baseline too, and funnel-in sits one notch above the observed
        floor of both old and new code — rerun before diagnosing either.
- [ ] **Phase 6 — Production & dress rehearsal**
  - [ ] Lore inside-jokes layer (TODO sections in sidecar/lore.md) — needs Matt;
        data layer (real records/rivalries) done via the Yahoo seeding
  - [ ] Manager polish: tune the derived stats, recast HC looks + colors
        (real names/stats wired from league history; Nicks now NEVANS/NIZ)
  - [ ] OBS scene setup; full dress-rehearsal run; runtime tuning to 20–45 min

## Deferred backlog (good ideas, later years)

- Purgatory pit — first 3–4 eliminated fight in a side arena for the order of picks 11–14
- ~~Alliances & betrayal~~ — SHIPPED 2026-07-22 (Agent AI v2, above)
- Expanded loot / zombie variants / specials-as-world-events — full designs in `ideas.md`
  (guns approved-in-spirit, runner/screamer/brute/glower variants, escalation acts)
- AI director camera — interest-scored auto camera, split-screen for simultaneous fights
- Betting-influenced nudges (NBA-lottery flavor) — prop winnings buy tiny odds tweaks, only if the league opts in
- Persistent cross-year lore — rivalry records, hall of fame, championship banners in the map
- New theme skins on the same engine (gladiator colosseum, slasher camp, space derby…)
- Special walker types (radioactive green glower, big/small bodies via Ittai Manero's free
  apocalypse pack) — only if special-zombie logic ever exists; green ZomBase recolor is ready-made for it

## Open questions

- [x] ~~Twitch vs Discord~~ — **Twitch** (2026-07-18); spoiler buffer required in Phase 5
- [ ] TTS provider: OpenAI TTS (cheap, good) vs ElevenLabs (best voices, ~10× cost) — decide after hearing the speechSynthesis v0 show end-to-end
- [ ] Which BOOTH_MODEL is funniest — OpenRouter makes this swappable; A/B during rehearsals
- [ ] Real prize for winning the prediction contest?
- [ ] Weighted odds by last season's finish, or pure chaos? (League decision — engine supports either via personality/luck stats)

## Decision log

- **2026-07-27 (the start screen becomes a title card, and START stops jump-cutting)** —
  Matt: the pre-show screen carried rig detail viewers don't care about, and START
  cut straight to the world. The lobby is now the thing the stream sits on while he
  talks: `body.lobby` hides the status readout, the keybind hint, the empty Big
  Board, the feed and the minimap; the camera holds the war-map wide shot with a
  slow drift (the sim is frozen in the lobby, so without it the backdrop is a
  photograph); the survivor rail STAYS and rides above the veil, because fourteen
  faces is the one piece of genuine pre-show content. The preflight line (model
  slug, TTS vendor, view delay) became three lamps — SIGNAL / BOOTH / VOICES, green
  live, amber mock — which reads as rack gear on stream and still answers the only
  question worth asking before spending credits. Copy lost the jargon ("hype tapes"
  → "the tale of the tape"). The transition is a CRT power-down: the card collapses
  into a bright line, a toxic hairline sweeps the black, the world fades up.
  ARCHITECTURE NOTE for anyone touching it: START is the restart path, so the
  rebuild lands ~120ms after the click — well inside any fade. Two consequences,
  both load-bearing. (1) `#lobby.go`'s blackout is INSTANT and untransitioned; a
  gradient→solid transition flips discretely mid-way and showed the new world
  through the half-black. (2) `Transition.curtainBusy()` makes create() leave the
  title card standing (opaque, under the curtain) until the black is full — create()
  tearing it down on its own schedule was the same leak one level out. Verified by
  sampling computed styles on rAF through the swap: 82 post-rebuild frames, zero
  uncovered. `curtainUp(intoShow)` takes the direction because on show→lobby ([R])
  create() has just BUILT the card behind the black and clearing it wipes the
  reveal. Phone (`?follow=`) opts out entirely — its own pre-live card owns that job.

- **2026-07-27 (hosting: Railway, and the one-origin fix that made it possible)** —
  Matt picked Railway over the cloudflared tunnel for the deployed rehearsal (public
  URL, bought a domain to wire later). The blocker was never Railway — it was the
  three problems finish-line.md named: client never served, `ws://` + `:5173`
  hardcodes, mixed-content iframe. Fixed as one stage: the sidecar serves `dist/`
  (vite `assetsDir` moved to `/bundle/` — `/assets/` belongs to the art) and
  `assets/` off its one port; the client's socket URL derives from the page origin
  (wss under https, `?ws`/vite-dev fallbacks intact); the companion LIVE iframe
  HEAD-probes `/` and goes same-origin when the server has a build (vite fallback
  otherwise). Deploy path: `railway up --no-gitignore` + `.railwayignore` because
  `assets/` is gitignored on license grounds — a git-based deploy can never work;
  the ignore file is the security gate (.env, Yahoo tokens, real book all listed).
  Volume at `/data` (NOT `/app/data` — volumes aren't overlays and would shadow the
  committed `data/`), `BOOK_FILE`/`RECAP_DIR` pointed at it. New with the public
  URL: `PRODUCER_KEY` demotes keyless producer joins AND floors every non-producer
  delay at the spoiler buffer (a delay-0 obs view reads the future off the live
  edge and beats the phone locks — LAN trust doesn't survive a public URL). Matt's
  budget call: the deployed rehearsal is the full dress, real voices (~25k EL,
  show month refills Aug 19). Run artifacts → bucket filed as P1 (finish-line 5½).

- **2026-07-27 (the artifact page was the wrong half of a two-half job)** — The
  audit filed the post-show page as a zero-risk, build-it-whenever item: "generated
  after the fact from `book.json` + the final order." Reading the code to build it
  showed that sentence was load-bearing and false. **Nothing about a night is
  persisted anywhere.** The draft order is `server.locks`, in memory. The memorial
  cards are `CardPayload`s that go out on the wire and are never kept. The eulogies
  are `Promise<Line[]>` consumed by a card that closes. The champion's quote lives
  in one `champPrep` field. And a live market's title and option labels exist only
  as long as the `Bookmaker` holds them — the ledger records `L3-7` and opt `y`, so
  even the betting section couldn't be reconstructed: you can derive WHO won WHICH
  market id, but not what the market was called or what `y` meant.
  So the item was never "deferrable until after draft night" — the RENDERER is, but
  the CAPTURE had to ship before the show or the data is gone forever, and the show
  is annual. That reframing is the reason this shipped now rather than in September.
  **The split it forced is better than what was proposed**: the recap holds the
  SHOW, `book.json` stays the MONEY and is read fresh at render time. That falls out
  of the store's own semantics — the book is sealed and redemptions happen hours
  after the stream ends, so a money snapshot taken at gameover would have been
  stale about whammies the moment it was written. Two files, each read at the time
  it's actually true.
  Corollary worth remembering: **the aired board and per-slip P&L are different
  numbers on purpose.** A manager's finishing balance includes the pre-slate
  bankroll (+50), brain stashes their agent picked up (+25 each) and the pity
  floor — none of which are slips. The page tallies them out per manager so the
  two sections reconcile; anything that reports "what X won betting" has to make
  the same distinction or it will be wrong by 50 for every pre-bettor.

- **2026-07-25 (the postgame — and two things the read turned up)** — Building the
  ending (Phase 5 Stage 5 above) meant reading the whole finale path, which surfaced
  two defects worth recording separately from the feature.
  **(1) The final memorial card was playing the victory fanfare.** `game.ended` flips
  true at the THIRTEENTH DEATH (`onAgentDeath`, the moment one survivor remains), not
  at the finale — and `musicCue()` tested `sim.ended` BEFORE the obit cue, so from the
  last elimination onward the jukebox wanted 'fanfare'. The most loaded ceremony of the
  night got a celebration instead of the dirge, every single run. Fixed by gating on
  `sim.winner`, which only the gameover event sets; the fanfare now belongs to the
  champion beat alone and the boards ride the title theme out.
  **(2) `broadcast-smoke.mjs` was running against the real `data/book.json`.** No
  `BOOK_FILE` override, so every smoke run bumped the match counter in the file that
  holds the league's live magic-link tokens and real stakes (that's why matchSeq had
  crept to 6). It now writes a seeded temp book — which also gives the new BOOK OF THE
  NIGHT board real slips to settle, including both sides of one market so the
  biggest-cash AND worst-beat branches are exercised.
  **Two more the browser pass caught, both invisible to a headless smoke:**
  (3) The winner banner and the corner DRAFT ORDER panel were shown the instant
  gameover fired — and at 80% veil opacity a 64px Impact banner ghosts straight
  through a takeover card. Worse, the corner panel printed the entire draft order a
  full minute before THE ORDER IS SET got to reveal it: the finale spoiled itself.
  Both are now built at gameover but held; `update()` lifts them once the air has been
  card-free for 1.5s. That threshold is deliberately dumb — the gaps BETWEEN postgame
  cards are one frame long, so it only fires when the last card is done, and a server
  that queues no postgame at all still gets its banner a beat after the finale.
  (4) The order board's cause icons are a MIX of color emoji (🧟💀🩸👑) and plain
  glyphs (✕ for a PvP kill). `.bd-ic` inherited no color, so the emoji rendered fine
  and every ✕ came out black on a black card — four of fourteen picks silently lost
  their icon. Same family as the Phase 4 `#obit img` specificity gotcha: on these cards,
  assume nothing about inherited color.
  **Design notes worth keeping:** the postgame is *not* new machinery — it is three
  more entries in the ceremony queue, which is why it inherits the delay, the freeze,
  skip and rejoin for nothing. The champion's copy is generated at the last DEATH, not
  at gameover, because the memorial card that follows a death is 20-40s of natural
  cover; by the time the hero lap ends the quote is already on the card. The BOOK
  board, by contrast, has to be built at gameover and only AFTER `maker.onSimEvent`
  runs — the last pre-event markets (podium, pacifist, revenge, Italy) settle in that
  call, so reading balances a line earlier would print a stale board.

- **2026-07-22 (Phase 5 spike: the betting economy + companion direction)** — Matt's
  brief: live-bet for whammy credits, cash in at the draft (double a shot, redirect a
  shot…); no-shows must not afford anything; bust → small pity top-up; whammy-credit
  loot on the map credited to the agent's real owner; concise how-it-works on the
  companion; pre-event slate shared days ahead + live bets with an on-stream card
  (stretch: live progress bar) and a small streamed leaderboard. **Decisions (Matt):**
  currency stays **brains** (redemptions = the Whammy Store); book lives in the
  sidecar but the tunnel is DEFERRED — Matt may deploy the whole rig to Railway
  instead, undecided, so build hosting-agnostic (one port, file-backed state, no
  local-machine assumptions); live markets are **auto-triggered with producer veto**;
  pre-event centerpiece is **PODIUM + FIRST BLOOD** (not full 14-rank — the old
  "rank all 14" checklist item is superseded). Economy: start 100 🧠, cheapest whammy
  150, store gated on ≥1 bet placed AND finishing >100, bust reanimates to 20,
  BRAIN STASH loot +25. All betting rides stream time (locks enforced server-side on
  the delayed timeline — phones and TV agree; resolution counts only post-lock
  events). Mock frames (economy ladder, companion pre-event/live, overlay card
  states, THE BOOK panel, whammy store):
  https://claude.ai/code/artifact/38f768b3-2872-4b59-95e1-c21770d1de87

- **2026-07-22 (silent first hype tape: booth line custody across scene restarts)** — Matt:
  tape №1 had no voiceover; suspected the 15s buffer. Real cause: every `welcome` triggers
  `scene.restart()`, and `create()` builds a **new Booth** — but pending voice lines lived
  only inside the old Booth instance, so anything the server sent between the welcome and
  the new Booth attaching died with it. With pregen `data/hype-tapes.json` resolving
  instantly, tape №1's line lands ~15ms after the welcome — mid-restart — every time. Same
  hole ate the whole welcome **replay** (rejoin mid-eulogy = silent booth) and the match-open
  quarantine PA. Fix: **NetClient owns line custody through restarts** — `restartPending`
  set on reset/welcome buffers `line` msgs (replay included) into `pendingLines`; `attach()`
  primes the new booth's clock (`booth.update(renderClock)` — its stale-line check runs
  against a fresh rc) and flushes. Plus: keyframe-card reopen in create() now calls
  `booth.cardOpened(tag)` so replayed tagged lines can air, and the un-swallowed START PA
  turned out to collide with tape №1 — for pregame runs the **quarantine PA + cold open both
  fire at pregame end** (last tape closes → outbreak begins), not at match build. Verified:
  repro test (tape №1 captionless before, voiced at +0.4s after), 14-tape skip-through shows
  the PA airing at the handoff, saga/obit suites + check + broadcast-smoke green.

- **2026-07-22 (pregame presentation: standby screen + saga hype cards)** — Matt: the
  hype-tape wait showed a lame frozen world, and hype cards looked like every other card.
  Shipped two pieces. (1) **"PLEASE STAND BY" EBS test card** (client-only): covers from
  START-with-tapes until the first card opens — CRT scanlines/static/roll, radar-sweep ☣
  ring, rotating league-flavored status lines. (2) **Hype cards v2 = full-bleed "saga
  intro"** (Matt picked direction A from three animated mockups): DBZ-style AI-generated
  anime portrait punches in over a speed-line burst, name slams in the manager's color,
  full-word stat bars (AGGRESSION/LOYALTY/LUCK/COWARDICE — Matt's call over abbreviations)
  with count-ups, ⟨POWER LEVEL⟩ total gag, career-lore line (new `tape:{tag,lore}` per
  manager in managers.ts — facts from the dossiers, Matt hand-tunes like quips), Howie's
  jab as a lower third, and an end-beat glitch flicker of the manager's ZOMBIE portrait.
  **Portrait pipeline:** `scripts/art/generate-hype-portraits.mjs` → 14 hype + 14 zombie
  portraits via OpenRouter `google/gemini-2.5-flash-image` (~4¢ each, ~$1.40 all-in this
  session incl. re-rolls) into gitignored `assets/hype-portraits/` (pixel-face fallback if
  missing); prompts need the NO-TEXT guard, and gore words trip Google's IMAGE_SAFETY —
  zombie prompt is Saturday-morning-monster register instead. Re-run after Phase 6
  recasting (STEVE's placeholder sprite is canonically a red-haired woman in an HPD cap —
  the portraits follow the sprite). Wire: EventCardP gains optional stats/tagline/lore,
  PROTOCOL_VERSION 4; event cards untouched. Mockups (all three directions, for the
  record): https://claude.ai/code/artifact/156a2836-c9d4-450b-a36b-db243aea26b9
  **Follow-up same day: eulogy = MEMORIAL CARD** (Matt: use the zombie portraits; take
  from the football-card mock). The obituary is now direction C inverted for a funeral —
  a 5:7 trading card spins in ALIVE (team-color frame, living hype portrait, tape tag),
  then at +1.5s it **TURNS**: glitch flash, zombie portrait takes over, frame bleeds
  blood-red, ☠ TURNED stamp slams on — paying off the saga intro's end-glitch tease.
  Card carries cause/killer, SURVIVED/WALKERS/PVP/weapon stat cells, epitaph, PICK №N
  LOCKED, and the 3-2-1 count. Pixel-face fallbacks (eyes-closed / generic zomface) if
  jpgs are missing. Client-only (Ceremony.showObit + #obit.mem CSS); wire untouched.
  GOTCHA: the legacy `#obit img { width:72px }` ID selector silently beat `.mem-port img`
  — memorial portrait rules are scoped `#obit.mem .mem-port img` to out-rank it.

- **2026-07-18 (league history seeding)** — Before Phase 5, Matt wanted real league data to
  fuel the lore. The old tinker.fail repo supplied the Yahoo developer app + `yahoo-fantasy`
  SDK patterns; league history is one continuous Yahoo league (renewed yearly), so the
  `renew` chain discovers every season automatically. **Decisions (Matt):** commit the
  fetched data + dossiers (private repo); dossiers plus auto-derived personality-stat
  suggestions; OAuth helper over manual token pasting. Scripts live in `scripts/yahoo/`;
  Yahoo creds in `.env` (gitignored, never committed).

- **2026-07-18 (walker readability)** — Matt: generic walkers look too much like living managers
  (they're literally the civilians' zombie twins — same silhouette and outfits). Researched
  third-party packs (all clash: HD density, overhead-shooter perspective, or different pixel
  style) then found the fix in-house: the owned Bases folder has bare `$*ZomBase` shambler
  bodies (bald, hunched, arms out) in our exact frame geometry. Direction chosen: **grey corpse
  recolors only** — Matt rejected green ("radioactive") since no special-zombie logic exists.
  Proof artifact: https://claude.ai/code/artifact/80c058b5-1f6d-4d89-addd-709bba39c4bd.
  Implementation queued as the Phase 4 addendum above.

- **2026-07-18 (Phase 4 build)** — Shipped art & juice on the purchased packs. **Approach
  decisions:** town composed **in code from LimeZu Singles** (named per-object PNGs) rather than
  Tiled — buildings are canvas-composited per POI and physics still derives from the POI configs,
  so geometry stays data-driven; world scale = 2 world px per native px; y-sorted depths
  (`depth = y`) with ground/decals/corpses/loot on negative planes and HUD 2400+. Buildings
  **alpha-fade to 0.28 when occupied** (broadcast x-ray) over baked interior floors. Characters:
  HC sheet formats reverse-engineered (zombie frames are 20x32 in 60x128 blocks — sheets mirror
  the 32 human designs 1:1), managers cast via `hc:` numbers (placeholder casting; Matt recasts
  in Phase 6 with assets/hc-picker.html), corpse art from the dead sheets (gory vs clean by
  cause), facesets drive rail/obit/hype portraits (rail portrait flips to a zombie face at
  death). SCKR used strictly as decals/dressing at half apparent scale; kill blood pools stamp
  SCKR splats into the decal RenderTexture (Phaser 4 `stamp()`). Night is a screen-space canvas
  overlay (destination-out light pools; lamps flicker and die in blackouts; survivors carry
  phone-light auras) — no renderer pipeline dependency. Sound is **100% procedural WebAudio**
  (`SoundKit.ts`) so nothing needs licensing: ambience drone scales with horde size, weapon-
  specific hits, death stings, rise swells, an air-raid FINAL SIREN, endgame heartbeat; [N]
  mutes; browser autoplay needs one gesture. Verified via Playwright: full turbo runs with all
  six POIs looted through their real doors, ceremonies/board/booth intact, night+lamps+flare
  rendering, corpses and blood persisting. Commits 6b23d09 → a2aac76 → c4edb9d → (this one).

- **2026-07-18 (Phase 3)** — Built the commentary booth. **Decisions:** stream on **Twitch**
  (spoiler buffer becomes a Phase 5 requirement); commentary LLM via **OpenRouter** (swappable
  `BOOTH_MODEL`, default Claude Sonnet 4.5) so models can be A/B'd for comedy; TTS is its own
  abstraction (no LLM router does audio out) — **speechSynthesis v0 now**, OpenAI/ElevenLabs
  after Matt hears a full show. **Architecture:** Node sidecar (`sidecar/`, ws://7777) holds the
  personas + lore and all LLM calls; the browser `Booth` streams events out and plays lines back
  through a TTS/caption queue. Everything is tagged: eulogies and event reactions carry the tag
  of their ceremony card, and the card **holds** (up to 40s obit / 18s event) while tagged audio
  is pending/speaking — this is the mechanism that stretches ceremonies from ~10s toward ~45s.
  Eulogies are generated live at death-enqueue time (ready by card-show; canned fallback on any
  error/timeout — the show never goes silent, and the sim runs unchanged with no sidecar at all).
  Pregame hype tapes (`?pregame`): sim freezes until one big LLM call cuts 14 tapes, which run
  as tale-of-the-tape cards through the ceremony queue. Fairness counter nudges the prompt with
  managers unmentioned for 90s. Verified live via Playwright: real OpenRouter tapes/banter/
  eulogies flowing ("MATT actually engaging instead of hiding? The cowardice stats said this was
  impossible!"), captions over held cards, mock mode clean, booth-off run clean. Late-arriving
  eulogies for already-closed cards are dropped (closed-tag set). Known v0 limits: speechSynthesis
  voices are robotic (provider upgrade pending) and browser autoplay policy may need one click
  before audio starts.

- **2026-07-18 (Phase 2)** — Phase 1 declared **GO** by Matt; built the broadcast skeleton.
  Elimination Ceremonies are timed in **real ms, not sim ms** (the broadcast doesn't speed up
  because the sim does) and run killcam slow-mo (sim at 0.25×) → frozen sim under the card →
  countdown → resume; deaths that land mid-ceremony queue and chain back-to-back. The winner
  banner now waits for the final ceremony (`finale` stash in the scene; `ended` is set early so
  the horde freezes during the last killcam). Big Board fills bottom-up with cause icons
  (🧟 horde / 💀 revenge / ✕ pvp / 🩸 bleed / 👑 winner). World events are pacing valves on a
  sim-time scheduler: supply drop (crate noise r520 pulls survivors AND horde — drama magnet),
  horde breach (7–10 walkers from one edge, half pre-aggroed), blackout (20s dark veil, walker
  sight ×1.6). Camera runs on real dt so it moves while the sim is frozen; establishing shot
  auto-cancels if a new ceremony starts. Ceremony length is ~10s until Phase 3 commentary
  stretches it toward the ~45s target. Verified: full turbo run → 14 clean picks (DAVE won at
  7:25 sim; 8 horde / 2 bleed / 2 finished / 1 revenge), chained ceremonies, supply-drop loot
  actually grabbed by agents, breach and rises consistent with telemetry.

- **2026-07-18 (later)** — **Pivot: arena brawl → DayZ-lite zombie survival.** Matt's verdict on
  v1: small map "kind of lame"; wants spread-out spawns, room to narrate, and deaths mostly by
  zombies. Rebuilt the fun-gate: 3×3-screen town, POI looting, horde AI, noise attraction,
  stamina, hide/holdout; PvP kept but rare + costly (fight noise summons walkers). Tracker rail,
  minimap, and interest-based auto-camera pulled forward from Phase 2 (a big map demands them).
  Balance findings (4 tuned iterations):
  - Survivors stun-locked walkers (260ms stagger) and mowed the horde — walker stagger cut to
    160ms, hp 26→40, and survivors now flee a fight when 3+ converge on the noise.
  - Two alternating walkers perma-stunned a survivor (180ms bite stun) — bite stun cut to 60ms.
  - Gassed jog (60) < walker chase (64) made every chase lethal → jog 66: **singles are evadable,
    swarms/named kill**. Named zombies (76) still run down tired survivors.
  - Bites ramp 55%→100% over 5 min (quiet first act); zombie targets drop beyond 420px.
  - PvP cascade variance (one early fight → grudge massacre) damped: 90s grace ramp, mid-fight
    self-preservation, 3 finisher hits vs survivors, recover chance 30+lck·0.3.
  - Corpse-biting double-death bug: takeHit now guards state==='dead' (was producing 17-pick
    draft orders with duplicates).
  Verified runs: 482s (winner MATT — hid at 94 cowardice, comedy gold) and 436s (winner JAMAL,
  13 walker kills); causes ~60–70% horde / rest revenge + pvp / occasional bleed-out. ~7–8 min
  sim + 14 ceremonies ≈ 18–20 min show.

- **2026-07-18** — Converted to TypeScript (Vite + `tsc --noEmit` check script); wrote minimal
  `.d.ts` for phaser-box2d (ships untyped JS). TS immediately caught a real bug: Phaser 4
  deprecated `setTintFill()` into a no-op — damage flash now uses `setTint().setTintMode(FILL)`.
  Balance findings from first full runs: flee speed must be slower than hunt speed or endgame
  chases never resolve; early aggression needs a ramp (0.2→1 over 60s) or spawn brawls kill 5
  managers in the first minute; out-of-combat HP regen (to 60) stops wounded agents from
  cowering forever. Run length at 1×: ~3.5–4 min sim, which plus 14 ceremonies (~45s each,
  Phase 2) lands the show near the 20-min target.

- **2026-07-17** — Concept chosen: battle royale sim + broadcast framing + prediction betting, over gauntlet/lottery-machine/season-sim alternatives. Zombie theme over gladiator/slasher/survivor. Phaser 4 + Box2D over PixiJS + deterministic Rapier (trust > provability). Managers-turn-into-zombies locked as the signature mechanic. AI director camera, purgatory pit, alliances all deferred. Mocks approved with notes: lean into gore; use purchased tileset rather than hand-pixeled art. Tracker rail + minimap added to mocks. Companion site approach agreed (tunnel + magic links + spoiler buffer).
