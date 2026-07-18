# Outbreak Night — Project Plan

A custom zombie-outbreak battle royale simulation that decides the draft order of a
14-team fantasy football league, streamed live as an annual broadcast event.
14 autonomous agents (one per manager) fight to survive a small town overrun by the
horde. Elimination order = draft order, reversed: first out gets pick 14, last one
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
   pick 1; championship press-conference quote; final prediction-contest standings.

## Locked decisions

| Area | Decision |
|---|---|
| Theme | Zombie outbreak in a small town. Gore welcome. |
| Signature mechanic | Eliminated managers **turn** — they roam as named zombie-managers (☠ DAVE) hunting former friends. Revenge kills tracked and roasted. |
| Engine | **Phaser 4 + Box2D**. No deterministic/provably-fair build — league runs on trust. |
| Art | 16px tile grid, top-down 3/4 perspective, pixel art. Tileset from asset packs (Kenney / itch.io), chosen in Phase 4. |
| Aesthetic | "Saturday-morning zombie" at night: swampy greens; toxic green = living/locked; blood red = death only; amber = betting/warnings. |
| Pressure mechanic | No storm circle — the **horde encroaches** from map edges; grows as managers turn, so pacing self-escalates. Map ~2×2 screens. |
| Spectator UX | Full-width **survivor tracker rail** (all 14: HP + status LOOT/FIGHT/HIDE/DOWN/☠HORDE), minimap, kill feed, wide-shot camera. No AI director in MVP — manual camera fallback. |
| Commentary | Two AI personas — **Brick** (play-by-play) + **Howie** (color). Event JSON → Claude → TTS via Node sidecar. Hand-written league lore file drives the comedy. "Seconds since last mentioned" fairness counter so no manager is forgotten. |
| Agents | Personality stats derived from real league history (aggression / loyalty / luck / cowardice) driving a utility state machine: loot / hunt / flee / hide. |
| Combat | Down-but-not-out: knocked → crawl → recover, be finished, or bleed out. Death is final → ceremony → respawn as zombie. |
| Pacing valves | Authored world events: blizzard, supply drop, horde breach, etc. |
| Betting | Pregame predicted-finish-order contest + live prop bets between ceremonies. Currency: **brains**. Bets never influence the outcome. |
| Companion site | Public mobile page via cloudflared tunnel from the Node sidecar. No auth — magic-link URLs per manager (`/join/<token>`). Tracks your character, board, feed; collects all bets. |
| Spoiler protection | Companion feed buffered by a configurable offset to match stream delay; bet locking on server time. (Moot if streaming via low-latency Discord instead of Twitch.) |

## Build phases

Gate for the whole project is Phase 1: if agents brawling isn't fun to watch,
we rethink before investing further.

- [ ] **Phase 1 — The brawl (fun-to-watch gate)**
  - [x] Phaser 4 project scaffold (TypeScript + Vite), 16px logical grid
  - [x] Single open arena, placeholder art (mock's hand-pixeled sprites baked as textures)
  - [x] 14 agents with personality-stat state machines (Box2D bodies)
  - [x] Combat: melee shoves/hits, HP, knockdown → crawl → recover/die, grudges, mercy
  - [x] Kill feed overlay + winner banner + final draft order + speed controls (1/2/4×)
  - [ ] Watch full runs; judge pacing and chaos. **Go/no-go.** (Claude-verified full runs
        headlessly: ~3.5–4 min sim at 1×, endgame resolves, order produced. Matt's verdict pending.)
- [ ] **Phase 2 — The broadcast skeleton**
  - [ ] Elimination Ceremony takeover (pause sim, obituary card, pick lock, countdown)
  - [ ] Big Board + survivor tracker rail + minimap overlays
  - [ ] Turned managers respawn as zombie-agents; horde encroachment as zone pressure
  - [ ] World events system + basic scheduler
- [ ] **Phase 3 — The commentary booth**
  - [ ] Node sidecar; sim → sidecar event stream
  - [ ] Claude prompt w/ league lore file; Brick & Howie personas
  - [ ] TTS + audio queue (pick provider; browser speechSynthesis as v0)
  - [ ] Pregame hype tapes + ceremony eulogies (pre-generated, fill-in-the-blank details)
- [ ] **Phase 4 — Art & juice**
  - [ ] Research + pick zombie-town tileset and character sprites (Kenney / itch.io)
  - [ ] Real town map (pharmacy, diner, motel, hardware store…)
  - [ ] Night lighting, particles, screen shake, gore decals, killcam slow-mo
  - [ ] Sound: music beds, hits, horde ambience
- [ ] **Phase 5 — Betting & companion site**
  - [ ] Sidecar serves mobile companion page + WebSocket state feed (buffered)
  - [ ] Magic-link identity; pregame prediction form (rank all 14)
  - [ ] Live prop rounds + brains balances + leaderboard overlay on stream
  - [ ] cloudflared tunnel setup
- [ ] **Phase 6 — Production & dress rehearsal**
  - [ ] League lore file written (bios, history, feuds, inside jokes) — needs Matt
  - [ ] Real manager names/teams/personality stats configured
  - [ ] OBS scene setup; full dress-rehearsal run; runtime tuning to 20–45 min

## Deferred backlog (good ideas, later years)

- Purgatory pit — first 3–4 eliminated fight in a side arena for the order of picks 11–14
- Alliances & betrayal — pacts, guaranteed endgame breaks, grudge memory
- AI director camera — interest-scored auto camera, split-screen for simultaneous fights
- Betting-influenced nudges (NBA-lottery flavor) — prop winnings buy tiny odds tweaks, only if the league opts in
- Persistent cross-year lore — rivalry records, hall of fame, championship banners in the map
- New theme skins on the same engine (gladiator colosseum, slasher camp, space derby…)

## Open questions

- [ ] Twitch (needs spoiler buffer) vs Discord screen-share (low latency) for the stream
- [ ] TTS provider: OpenAI TTS (cheap, good) vs ElevenLabs (best voices, ~10× cost) — decide in Phase 3
- [ ] Real prize for winning the prediction contest?
- [ ] Weighted odds by last season's finish, or pure chaos? (League decision — engine supports either via personality/luck stats)

## Decision log

- **2026-07-18** — Converted to TypeScript (Vite + `tsc --noEmit` check script); wrote minimal
  `.d.ts` for phaser-box2d (ships untyped JS). TS immediately caught a real bug: Phaser 4
  deprecated `setTintFill()` into a no-op — damage flash now uses `setTint().setTintMode(FILL)`.
  Balance findings from first full runs: flee speed must be slower than hunt speed or endgame
  chases never resolve; early aggression needs a ramp (0.2→1 over 60s) or spawn brawls kill 5
  managers in the first minute; out-of-combat HP regen (to 60) stops wounded agents from
  cowering forever. Run length at 1×: ~3.5–4 min sim, which plus 14 ceremonies (~45s each,
  Phase 2) lands the show near the 20-min target.

- **2026-07-17** — Concept chosen: battle royale sim + broadcast framing + prediction betting, over gauntlet/lottery-machine/season-sim alternatives. Zombie theme over gladiator/slasher/survivor. Phaser 4 + Box2D over PixiJS + deterministic Rapier (trust > provability). Managers-turn-into-zombies locked as the signature mechanic. AI director camera, purgatory pit, alliances all deferred. Mocks approved with notes: lean into gore; use purchased tileset rather than hand-pixeled art. Tracker rail + minimap added to mocks. Companion site approach agreed (tunnel + magic links + spoiler buffer).
