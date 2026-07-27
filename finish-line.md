# Finish line — what's left to add before draft night

Written 2026-07-25 after an audit of `PLAN.md` / `ideas.md` against the code.
Draft is ~late August 2026, so this is a **4–5 week** document.

- `PLAN.md` = source of truth for what's built and what's committed to.
- `ideas.md` = the parked expansion backlog (loot, zombie variants, specials).
- **This file** = the proposals that came out of the audit — things that aren't
  in either doc, or that are one stale line in PLAN when they're really a
  blocked stage. It started as a menu; items get marked here as they ship and
  the full record moves to `PLAN.md`. **#1 (the postgame) shipped 2026-07-25;
  #2 (the artifact page) shipped 2026-07-27.**

## Where the project actually stands

Phases 1–4 + the Broadcast Server v2 rewrite + The Wilds + Agent AI v2 + the
whole betting/companion/store stack + the postgame + the recap/artifact page are
shipped and verified. What's open:

- **Phase 5's last item** — hosting + the real-delay dress test. More blocked
  than it reads; see "Hosting is the real blocker" below.
- **Phase 6, entirely** — lore inside jokes, manager casting/colors/stat tuning,
  OBS setup, dress rehearsal, runtime tuning (`PLAN.md:818-823`).
- **`ideas.md`, entirely** — deliberately parked.

The one line that matters most: **nobody has heard the current show.** Every
change since 2026-07-22 — the Wilds walk-in opening, AI v2 pacts/betrayal/speech
bubbles, the memorial card, the whole book overlay, the whammy store, and now
the postgame — has been verified in mock mode / `TTS_OFF` only, and the postgame
adds three more never-heard minutes at the very end. PLAN admits this. The dress
rehearsal isn't a checklist tick, it's the largest untested surface in the
project and it will generate its own bug list.

---

## The list

### 1. ~~The postgame — the show currently has no ending~~ — SHIPPED 2026-07-25

Built as **Phase 5 Stage 5** (`PLAN.md:719-758`); four defects the build turned
up are in the decision log (`PLAN.md:875`). The show has an ending.

The reuse bet paid: it is not new machinery, it's three more entries in the
ceremony queue (`showRunner.ts:227`), so the broadcast delay, the sim freeze,
`[SPACE]` skip and rejoin-mid-card all came free. A slow-mo **HERO LAP**, then
**CHAMPION** — `showObit`'s frame with the turn taken out (`Ceremony.ts:162`):
portrait never flips, team color holds instead of bleeding to red, 👑 stamps
where the ☠ goes, press-conference quote in the epitaph's slot — then **THE BOOK
OF THE NIGHT** off `Bookmaker.nightBoard()` (`markets.ts:205`), then **THE ORDER
IS SET**. The press-conference beat is one `Director.champion()` call that writes
the quote *and* the booth's answer together, started at the last death under the
memorial card's cover.

Two things beyond the proposal: pick №1 now locks on the champion card with the
gong, on the same beat as every other pick, instead of silently at gameover; and
the finished draft order also lives on the companion's BOOK tab — the phone had
no draft order anywhere before. The bonus was taken as written: the store gets
exactly one on-air mention, the scripted PA bulletin leading THE BOOK, no names
and no counts.

**Still unheard**, like everything else since 2026-07-22 — and it's now the last
three minutes of the show that no one has heard. The dress rehearsal is the gate.

### 2. ~~Post-show artifact page — the thing that gets posted in the group chat~~ — SHIPPED 2026-07-27

Built as **Phase 5 Stage 6** (`PLAN.md:759-814`); the finding that reshaped it
is in the decision log (`PLAN.md:848`). `npm run recap:page` → `data/lore/the-night-of-<date>.html`.

**This item's risk assessment above was wrong, and it mattered.** "Generated
after the fact from `book.json` + the final order" assumed the night was
persisted somewhere. It isn't — the order is a field on the server, the memorial
cards are wire payloads, the eulogies are promised `Line[]`s consumed by a card
that closes, and a live market's title exists only while the `Bookmaker` holds
it (the ledger keeps `L3-7` and opt `y`, so even the betting section was
unreconstructable). So this was never a "build it any time" item: the RENDERER
is, but the CAPTURE had to exist before the show or the night is gone for good.

Two pieces. `sidecar/recap.ts` accumulates off paths the server already funnels
everything through and writes ONE file when THE ORDER IS SET closes
(`data/recaps/`, `RECAP_DIR` overridable, wrapped so a full disk can't throw
through the ShowRunner tick). `scripts/recap-page.mjs` renders it into a single
self-contained page in draft-room.html's palette: champion + quote, the 14-pick
order, THE BOOK with every slip resolved to its market title and option label,
13 memorial cards with before/after portraits and the eulogy that played over
each, whammies bought, and the full timeline. Portraits inline (~4.5 MB).

The recap is the SHOW; `book.json` stays the MONEY and is read fresh at render
time, because redemptions land hours later at the sealed store. Slip cards tally
out the non-slip credits (pre-slate bankroll, brain stashes, pity floor) so they
reconcile exactly to the aired board.

Verified against four fixtures incl. a nobody-survived and a nobody-bet night;
FULL `broadcast-smoke` now asserts the dump end to end and got its own
`RECAP_DIR` so smoke runs stop short of `data/`.

### 3. Rehearsal-in-a-box — make the booth reviewable

**Why.** The single biggest unresolved quality question is "is the booth actually
funny with the real lore," and the only current way to evaluate it is to sit
through a 20–45 minute show in real time. That's not an iteration loop, and it's
also how BOOTH_MODEL A/B (`PLAN.md:842`) stays open forever.

**What.** `npm run rehearse` — full match at 3–4× with `TTS_OFF`, dumping a
timestamped transcript: every booth line with its speaker, its `who` subject, the
camera shot live at air time, and the event that triggered it. Read the comedy in
two minutes instead of thirty. Makes model A/B a diff instead of a vibe.

**What to reuse.** `scripts/sim-smoke.mjs` and `scripts/broadcast-smoke.mjs`
already drive headless matches; the director already stamps `who` and `airAt` on
every line for the delay scheduler.

**Risk.** None — it's a dev harness, costs zero credits in `TTS_OFF`.

### 4. From `ideas.md`, the three cheapest camera-readable wins

Only if there's appetite after the rehearsal. In payoff-per-risk order:

- **SCREAMER** — one behavior branch in `zombieSys.think()`: on first sighting a
  survivor, giant `emitNoise` ring. "Kill it FAST" scrambles.
- **RUNNER** — pure stat variant (speed ~72–80 vs `SPEED.jog` 66). Cheapest
  possible change, big tension.
- **Distraction throwables** — pure reuse of the existing noise system; a coward
  dumping a horde onto a rival is booth gold.

All three produce a moment the camera reads at spectator zoom and a line the
booth can call, which is `ideas.md`'s bar.

**Guns are the fun one and the wrong one for this year.** Every shot is a kill,
which moves the death-cause mix, and horde-dominant deaths is a design pillar
(`PLAN.md:38`). Post-draft-year project.

**Gate.** Any of these needs `sim-smoke` extended with a death-cause-mix
assertion first — `ideas.md:112-116` already says so.

### 5½. Run artifacts to a Railway bucket — P1, after the dress rehearsal

**Why.** (Matt, 2026-07-27, at the hosting call.) The night's outputs — the
recap dump in `RECAP_DIR`, the sealed `book.json`, its `book:reset`/`book:nuke`
backups — live on the Railway volume. The volume already survives restarts and
redeploys, so this is NOT about pod churn; it's about the two failure modes the
volume can't cover (volume/service deletion, human `book:nuke` regret) plus a
place the rendered recap page can live with a shareable URL. Railway buckets
are S3-compatible object storage with per-bucket credentials.

**Shape.** Small and off the critical path, in `sidecar/` or a script:
- Create bucket `outbreak-archive` (`railway bucket` / dashboard), inject its
  credentials as service vars.
- A `sidecar/archive.ts` hook mirroring `Recap.write()`'s output + the current
  `book.json` to the bucket (S3 PUT, no SDK needed — a signed fetch is ~40
  lines, or use the bucket's credentials with any S3 lib). Fire-and-forget
  with the same "never throw through the ShowRunner" wrapper as the recap.
- `npm run recap:page` learns to read from the bucket when not on the box.
- Optional last step: the rendered `the-night-of-<date>.html` uploaded too,
  public-read, so the group-chat link outlives everything.

**Gate.** After hosting + dress rehearsal prove the volume flow; before draft
night (the one night the data is irreplaceable).

### 6. Lore assist — turn Matt's homework into editing

**Why.** Five TODOs sit open in `sidecar/lore.md:265-279` (Mark trade specifics,
which Star Wars premiere MARTIN wore the Jar Jar costume to, this year's
last-place punishment, group-chat catchphrases, which draft crimes the room still
argues about). Plus `Manager.quips` — declared in `managers.ts:28`, plumbed
through `speech.ts` at double weight, and **zero managers have a single line**.
That's free comedy sitting at 0%.

**What.** Rather than leaving blank prompts: a short structured interview, plus
pre-drafted candidate quips per manager mined from the draft-crimes data
(`data/dossiers/draft-history.json`) and JOSH's 2024 preamble
(`data/lore/2024-preseason-preamble.md`). Matt edits and cuts instead of
authoring cold.

---

## Hardening found in the audit

Not features — things that could cost the night.

- **A crash ends the show.** `sidecar/book.ts:65-68`: an open match found on boot
  is treated as abandoned and rolled back wholesale. Sidecar dies at minute 30 →
  no resume, restart from the lobby, and every live bet placed that night
  reverses (pre-event slips survive by design). For a once-a-year event this is
  the scariest failure mode and it has no runbook. Minimum: rehearse a `kill -9`
  and decide whether rolled-back live bets should instead be visibly
  voided-and-refunded. Better: a mid-match resume path.
- **Degradation is per-call, never rehearsed as a scenario.** OpenRouter erroring
  or ElevenLabs quota dying at minute 20 has fallbacks in code, never exercised
  end to end. ~25k credits/show against a 40k cycle that resets Aug 19. A chaos
  flag that fails N% of LLM/TTS calls would settle it in one run.
- **No show-night runbook.** The knobs only exist in PLAN prose: `?role=producer`,
  `?delay=N`, `?cost=1`, `[P]` `[1-3]` `[R]` `[V]` `[W]` `[SPACE]`, `TURBO=1`,
  `TTS_OFF=1`, `book:links` / `book:reset` / `book:seal`. One page: boot order,
  link distribution, what to do when each thing fails.
- **Quick `broadcast-smoke` is marginal.** PLAN notes it (`PLAN.md:623-626`): the
  75s window can miss first blood (0.8–2.9 sim-min), so a green quick smoke can
  mean nothing. Widen it or make `FULL=1` the documented gate. *(Still open. #1
  did fix a worse thing in the same file: the smoke had no `BOOK_FILE` override,
  so every run was mutating the real `data/book.json` — the one holding live
  magic-link tokens and real stakes. It now seeds its own temp book.)*
- ~~**`.gitignore` misses `data/book.json.bak-*`.**~~ Done with #1 — the
  untracked, token-bearing backup in `data/` is ignored now.
- ~~**Nor the recap's two outputs.**~~ Done with #2 — `data/recaps/` and
  `data/lore/the-night-of-*.html` are ignored. They're run products: the show
  writes them, a deploy serves them, git never sees them. Which leaves a real
  question for the hosting decision below — **the artifact page needs somewhere
  to live.** It's 4.5 MB of inlined portraits, so it wants a bucket or a static
  upload, not a repo file and not the sidecar serving it off Matt's laptop a
  week later.

## Hosting is the real blocker (Phase 5's last item)

`PLAN.md:815` reads like a decision. It's three unsolved problems:

1. `sidecar/server.ts:668-694` serves **only** `/b/<token>` and
   `/b/<token>/store`. The game client is never served — the LIVE tab iframe
   hardcodes `http://<hostname>:5173/` (`companion.html:645-653`), which is vite
   dev, LAN only.
2. Both hosting options terminate **https**. An https companion page with an
   http iframe is blocked as mixed content → **the LIVE tab dies off-LAN.** This
   is the unverified assumption the whole stage rests on.
3. `assets/` is gitignored (licensed art, correctly never committed), so a
   Railway git deploy ships a client with no art. Cloudflared from Matt's machine
   sidesteps this entirely; Railway needs a separate asset-delivery plan.

**Fix shape** (small, and it unblocks the dress test): `npm run build`, serve
`dist/` + `assets/` from the sidecar's existing port, make the iframe src
same-origin relative. One origin, one tunnel, no mixed content, hosting-agnostic
— which is what the 2026-07-22 Phase 5 decision asked for in the first place.

## Dependency chains that bite

Not recorded anywhere else — both will silently produce a wrong show:

- **Recasting sprites → regenerate portraits.** Phase 6 reassigns `hc:` numbers
  (`managers.ts:8-9`, still placeholders). The hype/zombie portraits follow the
  sprite, so `scripts/art/generate-hype-portraits.mjs` must re-run (~$1.40).
  Note STEVE's portrait is canonically a red-haired woman *because* the
  placeholder sprite is.
- **Tuning manager stats → re-sim the odds.** `data/odds.json` was generated
  2026-07-23 (500 runs) against the current agg/loy/lck/cwd. Hand-tuning those in
  Phase 6 invalidates it, and the pre-event slate is priced off it. Re-run
  `npm run odds:sim` **after** stats are frozen, before links go out — otherwise
  payouts are priced against a different sim than the one people are betting on.

## Suggested order

~~**Postgame**~~ jumped the queue and shipped first (2026-07-25) — it was the
biggest presentation gap and it needed no hosting and no rehearsal to build.
~~**The artifact page**~~ followed (2026-07-27), out of order on purpose: its
capture half is draft-night-critical, not deferrable, which is the opposite of
what this document said about it. What's left, in order:

1. **Hosting fix** — unblocks everything downstream.
2. **Dress rehearsal, real voices, real LLM** — it will generate its own bug
   list, and everything after this is better informed by it. The postgame's
   three cards are now part of what has to be heard.
3. **Phase 6 lore / casting / quips** — needs Matt, so start the interview early
   and let it run in parallel.
4. **Odds re-sim** — last, after stats are frozen.

Rehearsal-in-a-box (#3 in the list) is worth pulling ahead of step 2 if the
booth's comedy is going to need more than one pass — it turns each pass from
thirty minutes into two. `ideas.md` items are safely after draft night if the
calendar tightens.

One thing the dress rehearsal now also proves: it will write a real recap. If
`data/recaps/` is empty after the rehearsal, the artifact page has no night to
render and something in the finale path broke — a free end-to-end check that
costs nothing to look at.
