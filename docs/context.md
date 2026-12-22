# Working Context

_Last updated: 2026-07-07. Update this file when starting/finishing features or discovering bugs._

---

## Recent Work (last 5 commits)

| Commit | Summary |
|--------|---------|
| `673dd57` | bug fix |
| `b82c470` | saturday handicap (WHS engine: lib/saturdayHandicap.ts + adapter + chart) |
| `806878c` | analytics dropdown |
| `e4eab39` | course handicap trend |
| `c47ec7d` | updated gif |

Active focus: 2026-07-06 full-app audit → three fix batches (2026-07-07):
(1) payouts/dedupe, offline score entry, RSVP crash, odds vig/staleness/memoization, weather races, StrictMode double-inserts, dead-code removal;
(2) offline-first PWA (vite-plugin-pwa precache + IndexedDB write outbox + sync pill), silent-catch sweep → reportWriteError, fonts to index.html, reduced-motion support, WindParticles DPR/pause, Saturday Handicap chart windowing;
(4) 2026-07-12: RSVP "EARLY badge resurrection" fix (removed early-tee request came back
after reload — root cause: stale queued outbox op replaying over a newer successful write,
plus same-row PATCH dedupe dropping the other column's intent). Changes: outbox same-row
PATCH dedupe now MERGES bodies per column instead of replacing; a successful direct
PATCH/DELETE/UPSERT supersedes queued ops for the same row (per-column strip, full void on
DELETE); replay max-age (event_signups 6h, other tables 48h) discards stale ops with a toast;
all write fetches use keepalive so iOS can't abort them at app-close; dbUpsertSignup PATCHes
only changed columns (setSignupsDB passes the prev row) so a stale device can't echo a whole
row over concurrent edits. Behavioral test of all scenarios passed (scratchpad harness, in-memory
outbox + mocked fetch). Note: RSVPTab intentionally still receives setSignupsDB — PairingPanel's
generate/move/swap rely on its diff-writes for persistence.
(3) vig only in payout odds (Win % now raw, sums to 100% — applyVig() in monteCarlo), charity edit persistence (dbUpdateCharity PATCH path), outbox hardening (pre-mount error buffer + 5xx/429 retry w/ attempts counter, drop only on 4xx), scratch-handicap 0→18 coercions (GolferRoster + guest quick-add), ScoreCorrection add-golfer double-insert/temp-summary_id fix, hole-image insert array-vs-row fix, estimateHolePts weight inversion, pairing engine player-unit sizing + waiting-room overflow (no more 5-7 player groups) + assignLateAdd latest-tee behavior, chart deps include plotted values, event delete now removes its leaderboard rows.

---

## Known Issues / Bugs

- Nav indicator alignment was recently fixed (3 commits) — treat nav layout as potentially fragile
- 2026-07-06 audit found ~90 issues; the highest-priority batch is being fixed now. Notable
  still-open items (deliberately deferred): modals paint under the bottom nav
  (`.tab-pane` `will-change: opacity` stacking context vs nav z-index 200 — portal modals to body),
  NaN guard missing in saturdayHandicap.ts adjustedGross, front/back-nine split by array index in
  LeaderboardTab/GolferHistoryChart, no offline support (sw.js is push-only), 6.2s forced splash.

---

## Features In Progress

- DONE 2026-12-20: **Year-end REPORT CARD** (renamed from "Rewind" 2026-12-22 to
  play off the league's Saturday School name — all USER-FACING copy says
  "Report Card"; CODE IDENTIFIERS stay `rewind*`/`rw-*` deliberately, since
  renaming files and types would be churn with no payoff). Per-golfer season
  retrospective played as a story reel, in the highlights visual language. Available **Dec 20 – Jan 7
  only** (`rewindWindow()`; in January it reports the PREVIOUS year).
  Files: `src/lib/rewind.ts` (all math, pure), `tests/rewind.test.ts` (33 tests,
  `node --test tests/rewind.test.ts`), and `src/tabs/leaderboard/rewind/`
  (RewindViewer / RewindBanner / rewindShareImage / rewindShared).
  **PARALLEL viewer, not an extension of HighlightsViewer** — that file is 1700
  lines of per-EVENT sequence machinery (cooldowns, anti-repeat, tracers, social
  rows) around the RecapCard model; Rewind is season-scoped and per-golfer, so it
  reuses the CSS SHELL (.hl-overlay/.viewer/.v-progress/.beat-cap, hold-to-pause
  freeze) and none of the state. Gesture contract matches exactly: left/right
  third taps, centre dead, hold >180ms pauses and its release never navigates,
  swipe-down closes.
  11 cards: intro, overview (rounds/holes/**yards PLAYED** — "played" not
  "walked", the league carts), months bar chart, season trend sparkline,
  best round, worst round, favorite/**nemesis** hole, skins + $, gross birdies
  with a **3-above/3-below rank snapshot**, most-frequent playing partner,
  shareable recap (canvas 1080x1920 → Web Share API / PNG download).
  COPY VOICE: **second person, always** ("You played 34 rounds"). A name appears
  in exactly three places — the intro greeting (addressed TO them), the
  partner's name (a genuine third person), and the recap byline + share image
  (an artifact that leaves the phone). Third-person copy read like a report
  about someone else and clashed with the birdie board, which always said "You".
  VISUAL PASS 2026-12-21 (the build-order version "looked like a dev laid out
  data"). Five changes, in order of impact: (1) PHOTOGRAPHY — every card now
  sits on a real artistic course photo from `hole_images` (blurred 7px, graded,
  plus film grain to kill OLED banding); the favourite/nemesis tiles show the
  ACTUAL holes, green- vs red-graded. A flat gradient was the single biggest
  "unfinished" tell. Falls back to the house gradient (.rw-nophoto), never a
  flat fill. (2) ONE VERTICAL RHYTHM — content is bottom-anchored and reads
  upward (section → headline → figure → support); the old centred blocks left
  dead space above and below. (3) ONE HERO PER CARD — overview leads with
  rounds (holes/yards demoted to a pair), skins leads with DOLLARS not a
  2-up tie. (4) TABULAR FIGURES + tight tracking everywhere. (5) CAPTIONS NO
  LONGER RESTATE THE FIGURE — "You played 29 rounds and 522 holes" under a 90pt
  "29" was wasted space; every caption now adds context, comparison or
  consequence the number can't show. The rule is commented at `cardCopy`.
  The share image was rebuilt to match (3x2 grid, wordmark under the year,
  area-filled sparkline).
  REFINEMENT PASS 2026-12-21 (same day): (a) SCORECARD ROUND TOTALS — the
  per-nine TOT columns only ever gave Out and In, so the figure a golfer
  actually quotes (18-hole gross, with score-to-par, alongside the points it
  earned) was missing; added as a two-up footer on the card. (b) SMART PHOTO
  SELECTION — backgrounds were round-robin by card index, so the best-round
  card could show a hole the golfer never mentioned. Cards that are ABOUT a
  hole now use it: best/worst show the highest/lowest-scoring hole of THAT
  round, the holes card shows the easiest hole. Everything else keeps the
  stable rotation. (c) KEN BURNS — a 24s drift + 0.85s cross-fade per card
  (four variants keyed off card index so consecutive cards never push the same
  direction; duration deliberately exceeds the longest card so the motion never
  parks). `key={bg${i}}` remounts the img to restart it; the .paused freeze
  catches it for free; disabled under reduced motion. (d) COPY: "roughly XX
  miles of golf", "Your worst round" (was "Not your best"), "Easiest and
  hardest holes" (was "Friend and nemesis", tile tags now Easiest/Hardest to
  match), "Skins won in '26", "Your go-to playing partner", and the birdie
  headline states the figure ("You made 6 gross birdies or better this year")
  so its sub and standalone number were both dropped as triplication.
  Headlines are length-bucketed (`headSizeClass`, h-md/h-sm) so a
  figure-bearing headline shrinks instead of running to three lines.
  HEADER IS THREE TIERS, after a round of feedback: a small uppercase SECTION
  label top-left (Overview / Performance / Highs & Lows / The Money / The
  Field), a large serif HEADLINE directly above the stats, and an optional
  one-line sub. The title used to live only in the 15px top-left eyebrow, which
  older members missed; enlarging that corner text was the lazy fix, moving the
  title to where the eye already is was the legible one.
  The birdie board renders with the REAL leaderboard classes (`.finalboard` +
  `.lb-row`/`.lb-rank-cell`/`.lb-name-*`/`.lb-score-*`, `.me-row` gold accent) —
  the same board the highlights round-recap uses for final standings, so a
  league board looks like a league board everywhere. Its grid drops the app's
  4th THRU column, and the board scrolls internally (`min-height:0`) because 7
  rows plus a stat block clipped the last row.
  The PARTNER card shows the partner's FULL name, the rounds-together count as
  a gold hero figure, and a **partnership verdict**: the member's own scoring
  average in rounds paired with that partner vs. every other round. The verdict
  is WITHHELD (`verdict: null`) unless BOTH sides have >= 3 rounds
  (`MIN_PARTNER_COMPARE`) and the gap clears 1.0 points (`PARTNER_DELTA_POINTS`)
  — on real data that correctly suppresses Charlie Cassidy's +7.5 from a single
  round while surfacing Errol/Stuart +2.2 and Tony/Stuart −2.0.
  The favorite/nemesis card NAMES ITS COURSE in the subheading — a season can
  span several courses and hole 7 at Strawberry is not hole 7 at Oak Creek.
  GRIND CARD 2026-12-22 ("Did you grind harder than Errol?"): longest run of
  consecutive holes WITHOUT a blow-up (0 Stableford points), the member vs the
  league's benchmark grinder, as two bars. The streak spans ROUNDS in date
  order — "consecutive holes" means exactly that, and a run carrying from one
  Saturday to the next is the brag. A hole with NO recorded score is SKIPPED,
  not treated as a break (absence of evidence must not invent a blow-up).
  Benchmark is `GRIND_BENCHMARK_NAME` in rewind.ts (currently "Errol", matched
  on first name against the non-guest roster) — he has the league's lowest
  blow-up rate by a clear margin (2026: 22 in 360 holes = 6.1%; next best at
  that volume is Jake at 9.3%). **OMITTED FROM THE BENCHMARK'S OWN REWIND** —
  you cannot out-grind yourself, asserted in tests. Also withheld under
  `MIN_GRIND_HOLES` (54) so a short clean season can't "beat" a full-season
  grinder on one tidy round. Real 2026: Errol 48; only Dave Metz beats it (52),
  everyone else 10–45; Errol gets 11 cards, everyone else 12.
  PASS 2026-12-22: renamed to Report Card (above); overview headline → "Your
  year consisted of"; trend legend centre-aligned to match the chart; hole tile
  tags back to Favorite/Nemesis (the headline carries easiest/hardest); grind
  card MOVED BEFORE the partner card (both are "vs the field" beats; partner is
  the warmer one to land on before the recap) and its subtext swapped from raw
  counts to BLOW-UP RATES (14.9% of your holes vs 6.1% of Errol's) — the two
  golfers play different hole totals, so counts needed mental arithmetic to
  compare. Recap grid is now 3x3, RESULTS FIRST: 1st (gold) / 2nd (silver) /
  skins won, then rounds / avg score / birdies, then avg pts / best / worst.
  NEW `firsts`/`seconds` in rewind.ts follow THE LEAGUE'S OWN RULE, identical
  to `seasonStats.golferStats` and the payout logic: a tie for 1st counts as a
  1st for everyone in it, **and when 1st is TIED there is no 2nd place at all
  that week** (the tied leaders take the whole pot, so nobody finishes 2nd).
  Behind a SOLO winner, 2nd is the next distinct score and a tie for 2nd counts
  for everyone in it; a 1st is never also a 2nd. Five tests cover the tie
  cases. CORRECTED 2026-12-22 — the first implementation awarded a 2nd behind a
  tied lead, which credited finishes the league neither recognises nor pays;
  8 of 49 2026 events had a tied lead, so that was 10 phantom 2nds league-wide
  (Tony 9→6, Vu 3→1, Errol 6→5, Jake 8→7, Dave 2→1, Pete 3→2). Cross-checked:
  all 19 golfers' 1st/2nd now match `golferStats()` exactly.
  Real 2026: Stuart 7/3, Joe 7/2, Tony 1/6.
  The share image mirrors the in-app recap exactly (same nine figures, same
  order, same medal colours).
  LEGIBILITY + LAYOUT PASS 2026-12-22 (league's average member is 55+):
  cards are now VERTICALLY CENTRED (`.rw-body{justify-content:center}`) — the
  bottom-anchored first pass left up to 528px of dead space above the content
  on a tall phone. `.rw-body.tall .rw-mid` is `flex:0 1 auto` (shrink, never
  grow) so the group stays together instead of the headline pinning top and
  the caption bottom. Section label is WHITE (was 50% white) and 13px. All
  in-card support type up ~1.5-2px with muted greys lifted toward white;
  headline/caption sizes were already right and are unchanged. Recap tile
  figures 25→33px with 22px vertical padding.
  THE SCORECARD IS A DELIBERATE EXCEPTION — an enlargement was tried and
  REVERTED: 11 columns cannot carry body-copy sizes without the formatting
  going wonky, and nobody expects a scorecard to be set large. What was
  actually cluttering it was the `.sc-*` notation outlines (a 22px glyph box
  around a 12.5px digit, plus a 2px outline at 2px offset); the box is now
  19px with 1.5px borders/outlines at 1px offset, so the rings hug the
  numbers. Shapes untouched (data-honesty rule).
  Prompt sheet: `.rw-prompt-art` negative margins corrected to -28px/-24px to
  match `.modal-sheet`'s actual padding (was -22px, leaving a white strip down
  both sides and above) + the sheet's top radius.
  ENTRY POINTS (spec): first-run prompt on open for an identified member →
  dismissed/answered → banner at the top of the Leaderboard that **SUPPRESSES the
  sign-up alert banner** (one slot) + a banner in Settings > Profile → once every
  card has been viewed, the leaderboard banner retires and **only the Profile
  entry remains**. State in localStorage `ss_rewind_seen_{season}_{gid}` /
  `ss_rewind_done_{season}_{gid}`.
  DATA GATES, all forced by real 2026 data and asserted in tests:
  **2026-ONWARD ONLY** (2021-2025 are 100% `Total Only`, zero hole-by-hole rows);
  scorecards are OPTIONAL on best/worst (only **8 of 19** golfers have cards at
  BOTH ends — card-less rounds render a plain points treatment, never an empty
  grid); favorite/nemesis holes are scoped to the golfer's most-played course
  (hole 7 differs per course) with a 3-round minimum; busiest month named only
  when UNIQUE; birdie ranks tie-aware (T4) and guest-excluded; partner
  denominator is rounds PAIRED (~22 of 34) not rounds played; yardage uses the
  course's MIDDLE tee and is labelled `~` because
  `event_signups.tee_box_course_id` is set on only 42% of rounds.
  `src/lib/rewind.ts` has **NO IMPORTS** on purpose (same as skins.ts /
  finances.ts): the bare `node --test` type-stripper needs .ts extensions that
  Vite then rejects, so dedupeLeaderboard + computeSkinWinners/SKIN_VALUE are
  re-stated with pointers to their canonical source.
  TWO BROWSER-ONLY BUGS found in the Playwright pass (neither visible to tsc):
  (1) the Rewind hooks were declared BELOW App's `if(loading||!splashDone)
  return(...)` early return → "Rendered more hooks than during the previous
  render" the moment data arrived; they now sit above it with a comment saying
  why. (2) The FIRST tap of every reel was swallowed — `onMove` measured against
  a stale origin so dy cleared the drag threshold and the release took the swipe
  branch; fixed with a `press.down` gate.
  Verified on production data for all 19 members (Joe Fischman: 34 rounds, 612
  holes, ~213,651 yards, 27 skins/$390, favorite #10 / nemesis #18, 6 birdies
  12th of 19, partner Tony Del Duca 6 rounds at -1.5) + a 390px Playwright pass
  across 5 golfers: all cards, zero horizontal overflow, nothing vertically
  clipped, no console errors, all three banner states, the Dec 19/20 and
  Jan 7/8 window boundaries, reduced motion, and the share PNG.
  Tests: 23 (`node --test tests/rewind.test.ts`).

- DONE 2026-12-20: Analytics > Overview **skins leader cards**. Two cards in the
  hero grid under High Score / Earnings: SKINS LEADER (most skins won this
  season) and SKINS AVG (highest skins per round). Math is a new
  `computeSeasonSkins()` in `src/lib/skins.ts` — it calls the existing
  `computeSkinWinners` per event rather than re-deriving a winner, so these can
  never drift from the weekly skins card (the stated reason that file exists).
  Three judgement calls, all asserted in `tests/skins.test.ts` (11 tests, run
  `node --test tests/skins.test.ts`): (1) an event with ANY `Total Only` entry
  is skipped WHOLE — same `skinsEligible` gate as the weekly card, since a hole
  winner is unknowable there — contributing to neither numerator nor
  denominator; (2) the average's denominator is rounds the golfer PAID INTO
  skins, not rounds played (they couldn't win a skin in a pot they sat out);
  (3) unscored rounds are skipped so an in-progress event can't bank a
  guaranteed zero. Guests excluded like every other leader card. The avg card
  has a min-rounds gate (`min(4, max(2, ceil(events/4)))`) or one 3-skin round
  would top the season — `entries` is still computed for that gate even though
  it is no longer displayed. Cards show icon / label / first name / figure only
  (round-count subtitles and a runner-up chaser line were built, then removed
  at user request 2026-12-20 — they matched the height of the High Score /
  Earnings cards better without them). NOTE: one golfer often leads BOTH cards,
  since volume and rate correlate; that is expected, not a bug.
  SeasonOverview gained a `holeScores` prop (passed from AnalyticsTab).
  Verified on production data: 2026 = 31 skins-eligible of 49 events, 190 skins
  (6.1/event of a possible 18 — the rest tied), Joe Fischman 27 skins / 1.23 per
  round; Playwright pass at 390px confirms both cards render those exact figures
  with zero horizontal overflow. Build/tests clean.

- DONE 2026-12-20: Admin > **Finances** (Charity + Funds). The admin "Charity"
  tab became "Finances" (subTab id `payouts` -> `finances`) wrapping two ink
  sub-views: CHARITY (the existing FinanceView, unchanged) and FUNDS (new
  `src/tabs/admin/FundsView.tsx`). Funds is the league OPERATING ledger —
  carryover, dues, misc income, expenses, year-end payouts — with a balance
  hero, per-season breakdown, dues status (paid list + outstanding names), an
  editable/deletable ledger, and a "Roll <prev> balance forward" button that
  computes the prior season's close with the SAME function the view displays.
  CHARITY AND FUNDS ARE SEPARATE POTS and no total crosses between them; weekly
  $20/$10 pots are excluded (same-day payout, not funds on hand).
  DUES ARE NOW PER SEASON. `golfers.season_fee_paid` was a year-less boolean —
  marking next year erased this year and no past season could be audited. New
  `season_dues` table (unique golfer_id+season); the Roster page gained a dues
  season picker at the top that governs every `$` toggle, and it offers NEXT
  year because members routinely pay the coming season in Nov/Dec. The old
  column is deprecated in place (not dropped) as backfill provenance; nothing
  reads it. Dues can no longer be set on the add-golfer form — a new golfer has
  a temp id until its insert resolves, so the toggle is gated until saved.
  Math extracted to `src/lib/finances.ts` (single source for the balance
  formula) + `tests/finances.test.ts` (11 tests: per-season isolation, the
  balance formula, amounts-stored-positive/sign-from-kind, roll-forward
  agreement, charity-never-enters-the-balance, forward-season offering).
  Run: `node --test tests/finances.test.ts`.
  Verified: typecheck/lint/build clean, 11/11 tests, and a Playwright pass on a
  390px viewport with all Supabase writes blocked — Finances tab renders, both
  ink views switch, zero horizontal overflow, the dues toggle flips and fires
  exactly ONE `POST season_dues?on_conflict=golfer_id,season`. That last point
  needed a fix: StrictMode double-invokes updaters, so the write is coalesced by
  golfer+season in a pending-map (deferring with setTimeout alone was not
  enough — each invocation scheduled its own).
  **OPERATOR STEP OWED: apply `supabase/migrations/20261220_finances.sql`.**
  Until then both tables 404; the reads are `.catch(()=>[])` so the app boots
  fine and simply shows an empty ledger, but no dues or ledger write persists.

- IN PROGRESS 2026-07-13: Event Highlights + Auto Recap (admin-gated, flag
  `HIGHLIGHTS_AUDIENCE` in src/tabs/leaderboard/highlights/highlightsShared.ts).
  Story rail on the completed-event detail overlay (between skins card and
  leaderboard) + full-screen story viewer mixing auto data beats (win-prob
  replay selector in src/lib/recapEngine.ts, adapted from WinProbabilityChart's
  checkpoint/simulate math) with member photo/video moments. New tables:
  highlights / highlight_likes / highlight_comments / story_beats_history
  (migration supabase/migrations/20260713_highlights.sql — NOT YET APPLIED).
  Media on Cloudflare R2 via presigned PUTs from the new r2-presign Edge
  Function (NOT YET DEPLOYED; operator steps in docs/highlights-r2-setup.md).
  Feature CSS appended to the CSS const in App.tsx (rail .story/.ring, viewer
  .v-*/.beat*, sheets, add flow). Members see zero change until the flag flips
  to 'all'. Remaining before flipping: apply migration, create R2 bucket +
  secrets + deploy function, verify R2 round-trip on a phone.
  UPDATE 2026-07-13 (same day): beat selection rebuilt as an independent
  DETECTOR CATALOG (14 angles: three_way/duel/wire_to_wire/pace_setter openings;
  charge/collapse/hold/grinder/wildcard/tough_hole this-event middles;
  nemesis/redemption/out_of_character/rivalry cross-event middles; final) with
  a weighted composer (strength x surprise x recency x protagonist penalties).
  Cross-event history built client-side from leaderboard/events/holeScores
  props (buildPlayerHistories). New viz payloads grind/fieldStat/h2h/histBars
  render in the viewer. Acceptance gate: tests/recapEngine.backtest.test.ts
  (run: node --test tests/recapEngine.backtest.test.ts) replays the last 7
  real hole-by-hole events from tests/fixtures/recapBacktest.json -- asserts
  angle variety, no repeating skeleton, spotlight rotation, grammar (verbs,
  no gendered pronouns), determinism. Beat cache key bumped to hl_beats_v2_.
  Known limitation: simulate() uses one fixed hole-outcome distribution for
  all players; per-player distributions are the next lever if beats feel noisy.
  UPDATE 2026-07-15 (Handoff #3, "recap visual language"): engine + viewer pass.
  Engine (src/lib/recapEngine.ts): Monte Carlo now SEEDED on event_id
  (mulberry32) so a given event yields identical beats forever; beat valence
  keys on Stableford POINTS not gross-par (DataBeat.score gained `points`);
  charge detector requires protagonist merit (>=2 pts on the anchor hole, run
  variant "The Run" when a >=3-hole >=2pt stretch exists); collapse requires
  <=1 pt; all odds-speak removed from copy (win-prob stays internal; users see
  points + position via new ptsPanel/streak/scoreRow/scorecard/fieldBars/
  weekBars payloads; odds/swing payloads retired); beats carry heroLabel/
  eyebrow/holeMeta (kicker/title mapped for compat); nemesis per-hole history
  is now SAME-COURSE only (buildPlayerHistories holeStatsEventIds) while
  season baselines stay cross-course; hidden angles filter PRE-composition.
  Cache key hl_beats_v3_. Backtest rewritten to run the real seeded path
  twice + new asserts (no odds-speak, charge merit, par consistency) -- 11/11.
  Viewer (HighlightsViewer.tsx) rebuilt to the approved mockup
  (recap-visual-language.html): blurred scenic bg + mood tints, right-aligned
  hero label over the focus .shot card, animated hole number, glass panels,
  real .lb-* finalboard w/ bottom-up reveal + leader shine (scoped
  .finalboard), anchor-driven tracers (normalized anchors on hole_images
  view_type 'hole'|'green'; green view = OUTCOME ONLY, never putt counts;
  fixed-arc fallback when no anchors). Pressing down pauses IMMEDIATELY
  (.viewer.paused freezes all CSS animation, video pauses too) with NO pause
  indicator; release always resumes, and a press >180ms counts as a hold so
  its release never navigates. Left/right-third tap zones navigate (centre
  tap does nothing; nav arrows and the pause pill were removed at user
  request 2026-07-15); topbar dots/close icons have no background circle;
  iOS long-press callout suppressed. Dots menu: admin hide-beat (updates
  story_beats_history.hidden, busts cache, recomposes so the next-best
  candidate fills the slot) + edit-caption (caption_override); human cards get
  owner/admin edit + delete (soft-hide). Yardage in hole meta follows the
  protagonist's tee (event_signups.tee_box_course_id) -> most common tee ->
  first course row. Admin anchor authoring tool: Admin > Courses > hole-images
  grid, the crosshair button (src/tabs/admin/AnchorTool.tsx; shared math in
  highlights/tracerMath.ts + TracerSvg.tsx). NEW MIGRATION NOT YET APPLIED:
  supabase/migrations/20260715_highlights_visuals.sql (hole_images.view_type/
  anchors; story_beats_history.hidden/caption_override + anon update grant).
  Until applied, hide/edit-caption writes fail soft (reportWriteError toast)
  and anchors cannot be saved; everything else works. Verified via seeded
  backtest + read-only Playwright smoke (hold-to-pause, tap zones, dots menu,
  member-gate isolation: zero highlights API calls for non-admin).
  UPDATE 2026-07-15 (same day, "late-round bias" pass): beat SELECTION
  reworked -- no viewer/CSS changes, all new beats reuse existing payloads.
  Governing principle (comment block in recapEngine.ts): narrative weight AT
  THE MOMENT != contribution to the final result; win-prob deltas grow
  ~1/sqrt(holesRemaining) so ranking on them selects "the latest hole".
  Merit beats (charge/hold/fast_start/fade) now rank on FIELD-RELATIVE
  Stableford points (holeMerit/spanMerit vs ctx.fieldMeanAt) -- position-
  independent by construction; collapse stays the ONE odds-driven beat (the
  turning point legitimately skews late). Openings are DETECTED in holes 3-9
  (three_way: bunched-count x depth; duel: points separation of a top pair;
  pace_setter: peak early margin; wire_to_wire: permanent-lead onset <= 4 +
  late margin never below 1, else the caption's "never threatened" would
  lie). hold un-gated from h>12 (led -> lead lost -> >=2pt answer restoring
  margin). New detectors: fast_start (burst merit over holes 1-5, ranked on
  the burst NEVER on whether it lasted; streak payload), fade (top-2 at an
  early/mid checkpoint -> finished >=4 spots back outside top 3; ranked on
  earlyStanding x positionsLost, explicitly not outcome impact; two-col
  ptsPanel), the_turn (hole-9 state, low base strength, middle filler).
  Composer: soft spread constraint (x0.55 for an occupied round-third
  1-6/7-12/13-18, x0.75 within 4 holes of a chosen beat -- multipliers,
  never blocks), iterative weighted pick replaces the static two-pass sort,
  and the opening's protagonist counts against middle pass-1 freshness (no
  more "Mark's hot start" told twice). grinder loosened (zero blanks + <=1
  net birdie; the all-1s-and-2s gate never fired on real data), rivalry
  loosened (mean gap <= 2.5, crossings >= 2). Long-run streak strips cap
  their context so they stay phone-width. Beat cache key bumped to
  hl_beats_v4_. Backtest: 4 new distribution asserts (opening variety,
  round coverage >= 2 thirds majority, front-nine merit reachability,
  7-13 dead-zone) + per-third histogram in the dump; 15/15 pass. Result on
  the last 7 real events: openings 9,6,8,3,7,4,7 (was 6x7); thirds histogram
  5/7/4 (was ~0 outside the last third for merit beats); fade/fast_start/
  rivalry fire on real data. duel/wire/grinder verified genuinely absent in
  this 7-event window (conditions checked directly against the fixture),
  not threshold-starved.
  UPDATE 2026-07-16 (Handoff #5, "repetition / notation / labels"): beat
  SELECTION + one CSS fix; NO viewer/tracer changes. (1) Anti-repeat: the
  pool was too thin for soft penalties to work (wildcard recurred, dead
  detectors starved competition). Revived DEAD detectors by tuning to the
  real distribution: grinder was "birdie-free top-3" (mythical -- every real
  top-3 card has 7+ net birdies) -> now "few BLOWUPS" (<=1 blank, birdies<=pars);
  duel g23 relaxed 3->2 (early Stableford leaders rarely open a 3pt gap to
  3rd by hole 9). Added HARD COOLDOWNS in composeBeats (blocks, not
  multipliers): (angle,protagonist,hole) 4 events, (angle,protagonist) 3
  events -- nemesis is structurally sticky (worst hole is stable) so a soft
  decay could never dislodge it. Steepened angle decay 0.6^n->0.45^n over a
  6-event window (was 4). Added a DIVERSITY FLOOR: past the first middle beat,
  a candidate must clear a recency-decayed weight floor or we emit FEWER
  beats (an honest 3-beat recap beats a 5-beat one that repeats last week).
  Threads `hole` + `eventsAgo` through BeatHistoryRow; module persists
  b.hole to story_beats_history (new col via migration 20260716_beat_hole.sql,
  additive, null=whole-round); recentEventIds widened 4->6 in LeaderboardTab.
  (2) DATA-HONESTY: .sr-c.hi emphasised the glyph with border-radius:50% + a
  gold ring -- a CIRCLE MEANS BIRDIE in golf notation, so a par rendered as a
  birdie. Moved emphasis to the CELL (bg/border/scale), added a durable CSS
  rule comment: .sc-* notation is the ONLY thing allowed to encode
  score-to-par; emphasis never adds shape to a glyph. Audited st-c.on /
  sccard sc-cell / vb.hi / st-win -- all clean (scale/bg/window only).
  (3) finalStandings now full "First Last" (was "Joe F"); the board uses the
  ellipsising .lb-name-main cell. (4) Chart labels are real event dates
  ("May 30", "Jun 6") not "Wk -N" offsets -- threaded recentDates /
  holeDatesByEvent through buildPlayerHistories + a shortDate() helper.
  (5) TIE-AWARE copy: added standingPhrase()/leadByPhrase() and routed all
  position claims (openings, fade, fast_start, final title+caption) through
  them -- "XYZ has the lead" during a 4-way tie was a false statement, not a
  grammar nit. Backtest: +5 asserts (no-exact-repeats, angle-rotation <=4/7,
  detector-liveness, tie-safety, date-labels) + per-angle frequency table;
  20/20 pass. Fixed pre-existing "blowoutss" double-plural in wildcard.
  Result: every registered detector fires (the_turn exempt as starvation
  filler); no angle > 3/7 events; openings 9,3,8,8,6,4,6.
  UPDATE 2026-07-16 (Handoff #6, "scratch-golf assumptions + history rebuild").
  (A) DETERMINISM -- the big one. story_beats_history was written ON READ
  (HighlightsModule persisted surfaced beats), so the story was a side effect
  of who viewed what in which order. Opening the newest event first finds no
  rows for events N-1..N-6 => no cooldowns => every event composed as if it
  were the first ever played. MEASURED on the real fixture: 6/7 events told a
  different story by viewing order, wildcard fired 7/7 (vs 2/7 chronological),
  and only 10 of 17 angles ever surfaced. This is why "wildcard recurs" and
  "Joe's nemesis 3 weeks running" were reported while the backtest passed --
  the backtest replays chronologically, i.e. only ever tests the ideal case.
  FIX: reads are now PURE (write removed; invariant comment in the effect).
  New src/lib/rebuildBeatHistory.ts is the SOLE author: chronological replay,
  idempotent (seeded MC), preserves admin hidden/caption_override across the
  wipe, applies carried hides DURING composition. Run from Admin > Events
  ("Rebuild Beat History", client-side, ~hundreds of ms at 25 events/yr) and
  automatically on ScoreEntry finalize. New src/lib/buildBeatsInput.ts is
  shared by BOTH the read path and the rebuild so they cannot drift (it also
  fixes the history fetch window, which used the globally-newest events rather
  than the ones preceding THIS event -- wrong for mid-season). Cache key ->
  hl_beats_v5_ via BEATS_CACHE_VERSION in buildBeatsInput. Verified: 0/7
  events differ across forward/reverse/random read order; reads leave history
  byte-identical. NOT frozen -- while HIGHLIGHTS_AUDIENCE='admin' beats stay
  live/re-derivable so engine improvements improve past recaps; revisit
  immutability when flipping to 'all'.
  (B) SCRATCH-GOLF AUDIT (same class as the tracer-valence and grinder bugs:
  gross where net belongs, absolute where relative belongs). NEMESIS was
  ranking a player's worst hole by ABSOLUTE gross average -- that just
  re-finds the hardest hole on the course, which is everyone's worst hole
  permanently (probed: hole 14 was the "nemesis" of 2/7 players in one event;
  18 recurred across three). Now field- AND baseline-relative in POINTS:
  deficit = (player mean pts on hole) - (field mean pts on hole) - (player
  overall mean - field overall mean), min 3 rounds on the hole + 6 field
  samples, needs <= -0.6. New buildFieldHoleBaseline() + ctx.fieldBaseline.
  Caption now states the personal gap, not the absolute average. GRINDER now
  ranks on VARIANCE (per-hole points stddev < 0.8x field median) + birdies <=
  pars -- "birdies <= pars" alone let a 7-birdie card be called "no
  fireworks". DUEL was probed and rebuilt: a 3+ point gap to third never
  happens over holes 3-9 ([1,0,1,2,1,1,2]) and a 3-cushion two-horse race
  never survives 2 holes; so it is now a whole-round MIDDLE beat requiring a
  2-point cushion SUSTAINED >= 4 holes (duration is the evidence the gap is
  real). Fires 1/7, honestly. COLLAPSE is exempt from the spread penalty --
  the turning point is allowed to be late because it is true.
  (C) Backtest 20 -> 26 tests: viewing-order independence (forward/reverse/
  random reads identical), reads-do-not-write, rebuild determinism, nemesis-
  is-personal (never shadows tough_hole, <=2 protagonists per hole), grinder-
  low-variance, turning-point-truth (argmax |delta| within its merit gate).
  Docs: docs/highlights-r2-setup.md section 5b documents when to rebuild.

  UPDATE 2026-07-16 (Handoff #7, "rare fireworks: gross eagle or better"). One
  new detector: detectFireworks in recapEngine.ts emits ace / albatross / eagle
  from GROSS score (gross === 1 => ace; gross - par === -3 => albatross; -2 =>
  eagle), classified by the RAREST applicable label (an ace on a par 3 is an
  ace, not an eagle). THIS IS THE DELIBERATE GROSS EXCEPTION to the net-points
  valence rule -- a gross eagle is a real achievement regardless of handicap,
  where a NET eagle is routine here; the exception is commented prominently at
  the detector so a future "consistency" pass does not convert it to net and
  delete the feature. It is a CERTAINTY, not a competition: detected OUTSIDE the
  DETECTORS pool and appended additively in composeBeats, so it is exempt from
  every anti-repeat rule (cooldowns, angle decay, protagonist rotation, the
  spread/thirds constraint, the diversity floor) -- an eagle on the same hole
  three weeks running still fires. Additive means it takes a slot ON TOP of the
  arc (an eagle event may emit 6-7 beats) and never displaces a middle. Capped
  at 2 per event (highest tier first, then earliest hole) so a freak day cannot
  flood the recap. Admin hides still apply. Rarity claims are data-honest: the
  only claim we can PROVE is "first ever here" (from same-course per-hole gross
  history); a season-wide "first this season" is NOT asserted (we do not carry
  the all-hole gross history to prove it). Real fixture: event 303 has Greg's
  gross eagle on 16 (par 5) -- it surfaces alongside the full arc, displacing
  nothing. Backtest 26 -> 31 tests: always-fires (real + synthetic), cooldown
  exemption, tier classification, cap, additive (arc unchanged with/without the
  eagle); fireworks angles exempted from the rotation and liveness asserts (0
  aces/albatrosses in the fixture is not a dead detector). No viewer/CSS work;
  reuses the existing score payload (tracer valence is points-based, eagle = 4
  pts, so the best arc already draws). Milestone gold-badge visual deferred
  (asset-library follow-up, out of scope). BEATS_CACHE_VERSION bumped v5 -> v6
  (new detector changes output; other devices must drop cached beats), and a
  history rebuild is required after deploy.

  UPDATE 2026-07-16 (Handoff #8, "chronological ordering: no forced opening").
  BUG: the race-state beat (three_way/duel/pace_setter/wire_to_wire) was always
  emitted first regardless of hole, so a recap could go "standings through 9"
  -> "eagle on 4" -> "run over 5-8" and jump backwards. Handoff #4 made the
  opening DETECTED across holes 3-9, which exposed it. ROOT CAUSE was in TWO
  places: composeBeats assembled in slot order (opening pushed first), and
  HighlightsModule's watch-model gave every opening the hardcoded sort key
  hole=0 ("cold open, before hole 1") so watchOrderCompare pinned it first and
  floated whole-round (hole:null) beats to the end. FIX: every beat now carries
  resolutionHole -- the hole where its story RESOLVES -- and both the composer
  and the module sort on it. Single-hole beats resolve at their hole; span
  beats at their END (a run over 5-8 -> 8, fast_start -> burst end, fade/
  wildcard/grinder/rivalry/redemption/out_of_character whole-round -> 18 so
  they land by the finish); the opening -> its throughHole. resolutionHoleFor()
  in recapEngine derives it (endHole added to charge/fast_start evidence, duel
  already carried throughHole). The composer's forced-first slice is GONE -- the
  opening goes through the same sort; watchOrderCompare is UNTOUCHED (the module
  just feeds it resolutionHole as the hole key, with a throughHole/hole
  fallback for pre-v7 cached beats). Opening SLOT guarantee kept: exactly one
  throughHole-bearing race-state beat per recap, only its forced POSITION
  removed. Position-aware labels via relabelRaceState(): "The Opening" and
  earliness copy ("takes shape"/"opening stretch"/"finding its footing") only
  when the beat is chronologically first; otherwise three_way gets a neutral
  "A Three-Way Race"/"Where It Stands" label + rewritten copy. pace_setter/
  wire_to_wire keep their labels (earliness is baked into the ANGLE meaning,
  and "one clear early leader" stays true even after an eagle on 4). Verified
  on the exact bug shape: event 302 now reads fast_start(3) -> three_way(8) ->
  fade(18) -> duel(18), no backwards jump. Backtest 31 -> 35 tests: monotonic
  chronology (the assert that would have caught it), span resolution, opening-
  slot guaranteed, label truth (no "The Opening"/earliness off the front).
  BEATS_CACHE_VERSION bumped v6 -> v7; history rebuild required after deploy.

  UPDATE 2026-07-16 (Handoff #9, "caption architecture, layout bugs, copy").
  1 CAPTIONS SELF-CONTAINED: the visual hierarchy makes the caption primary
  (~24px under the graphic) and the eyebrow a 15px aside the eye skips, so every
  caption now states who+what+so-what alone and never leans on the eyebrow. The
  final beat was the worst case ("A tie for second sits just behind" named no
  winner) -- rewritten to always name the champion + margin, with 3 structural
  variants. Rule commented at the Phrasing header in recapEngine.
  2 CAPTION LAYOUT (App.tsx viewer CSS): .beat-mid (flex:1,min-height:0,
  overflow:hidden) and .beat-auto (flex:0 0 auto) are siblings that cannot
  overlap the footer; .beat-cap gets 3px side padding + length-bucketed font
  (cap-xl/lg/md/sm = 24/21/18/16px picked by capSizeClass in the viewer) so a
  long caption shrinks instead of running on. ~140-char copy budget enforced by
  a backtest assert (caught nemesis at 177 -> rewritten to 3 shorter variants).
  3 tough_hole BARS RENDERED EMPTY: root cause was @keyframes hbFill animating
  to width:var(--w) (custom-property-in-keyframe, fragile on iOS WebKit). Fixed:
  .hb-f gets its final width INLINE and animates transform:scaleX(0->1) from the
  left; added a non-finite-value guard (renders 0, warns, never NaN%). vbars
  audited -- already scaleY off the correct key, no change.
  4 SCORECARD: grinder/wildcard already render standalone (hole==null => no
  shot); .sccard.stand bumped to bigger cells (34px)/gap/padding with a divider
  between the front/back nine. .sc-* notation shapes untouched (the standing
  data-honesty rule).
  5 STANDINGS BEATS = REAL LEADERBOARD: race-state (three_way/pace_setter/
  wire_to_wire) + the_turn + final now render the .lb-* board floating over the
  blurred photo (no decorative hole image -- a standings beat has no shot to
  trace), via a shared StandingsBoard renderer. New engine payload beat.standings
  {label,thru,isFinal,rows} carries the WHOLE tie-aware field (buildStandingsBoard
  + input.fullStandings from buildBeatsInput). THRU column reuses .lb-thru-*
  (checkpoint hole on standings beats, "F" on final). Gentle translateY
  auto-scroll (sbScroll keyframe, ~46px/sec, completes inside the beat, holds top
  + bottom), capped at 12 rows + "+N more", frozen by .paused, static under
  reduced motion. Final keeps its bottom-up reveal + leader shine (scoped to
  .is-final), scroll sequenced after. Money column deferred (points only).
  6 COPY VARIETY: multi-shape pick() caption pools added to final/nemesis/
  grinder/wildcard/fade (3 structural shapes each: lead with number / name /
  consequence); others carry varied eyebrows + movement clauses. New asserts:
  caption-self-contained (protagonist named), char-budget (<=160), cross-event
  variety (an angle firing 3+ times is not one fixed shape). Gemini rephrase
  noted as a rebuild-time seam, not wired.
  7 Migrations made idempotent last turn; setup doc 5 documents the 4-file
  order + re-runnability + the required DELETE grant.
  Backtest 35 -> 38 tests, all green; typecheck/lint/build clean.
  BEATS_CACHE_VERSION bumped v7 -> v8; history rebuild required after deploy.

  UPDATE 2026-07-16 (Handoff #10, "standings truth, bar bug, date identity").
  1 P0 STANDINGS TRUTH: a checkpoint standings beat showed each golfer's FINAL
  points under a "THRU 6" label -- so the positions were final too, i.e. the
  finishing order relabelled. Root cause: buildStandingsBoard sourced
  input.fullStandings (the final board). Rewritten to take ctx and build from
  ctx.totalsSeries[i][hole] (cumulative through the checkpoint) with tie-aware
  positions derived from THOSE totals; the final beat is the only caller that
  reads ctx.totals. Assert: a checkpoint board equals cumulative-through-N, at
  least one golfer differs from their final total, positions derive from the
  same series. (input.fullStandings now unused by the board.)
  2 P0 tough_hole BARS EMPTY -- the Handoff #9 scaleX/keyframe fix was NOT the
  cause. Real cause: .hb-f is a <span> with no display, so it was inline, and
  WIDTH IS IGNORED ON INLINE BOXES -- the inline width:X% did nothing and the
  fill had zero width (numbers printed from a separate span, bars empty: the
  exact symptom). Fix: .hb-f{display:block}. Keys were already {label,value,
  color} (not the l/v/c mismatch hypothesised). Assert: fieldBars values finite,
  >0 count => >0 proportional width, key shape correct.
  3a STANDINGS SCROLL measured the wrong element -- trackRef on .sb-track, which
  grows to fit its rows so scrollHeight==clientHeight==0 distance. Now measures
  the fixed-height .sb-viewport (scrollHeight - clientHeight) with a row-count x
  46px fallback for pre-paint. 3b FINAL no longer scrolls -- reveal + shine
  only, scroll gated to !isFinal.
  4 COLUMNS reordered POS | GOLFER | PTS | THRU on both boards (points is the
  subject, THRU the timestamp, last).
  5 out_of_character never named its golfer (the "up" branch said "the outlier
  round of the year"); Handoff #9 1 was scoped too narrowly. Rewritten to lead
  with the name in both branches. The self-contained assert was STRENGTHENED:
  every beat with a non-null protagonist must contain that name in the caption
  (the weak version checked length/punct and passed the bug).
  6 EVENT IDENTITY: "Week N" removed from all captions + the final title (it is
  internal bookkeeping, same class as Wk -5 on charts) -- captions read
  self-contained without it. The beat footer now carries the date
  authoritatively: "Auto highlight   Jul 11, 2026" and "Added by X   Jul 11,
  2026", via footerDate() (month spelling matches the chart shortDate, plus the
  year since the footer is the identification line). Assert: no /Week \d/ in UI.
  Backtest 38 -> 41 tests, all green; typecheck/lint/build clean.
  DEVICE PASS STILL OWED: 2 (bars fill) and 3 (scroll timing/legibility) are
  fixed at the data/build layer and asserted, but a real 380px device pass has
  NOT been done in this environment -- verify on hardware before closing.
  BEATS_CACHE_VERSION bumped v8 -> v9; history rebuild required after deploy.

  UPDATE 2026-07-17 (Handoff #11, "hole image taxonomy + mobile anchor tooling").
  RENDER-ONLY -- no beat selection/ordering/detector/MC/gate change, so NO
  history rebuild and NO cache bump (still v9). Confirmed: nothing touches
  recapEngine/buildBeatsInput or the beat payload shape.
  1 TAXONOMY: hole_images.view_type is now four kinds -- artistic (beauty shots:
  event/upcoming cards, course stats, AND the blurred highlight background;
  NEVER traced), hole + green (tracer layouts, need anchors), course (routing
  map, one per course, NO consumer yet -- schema+upload only per the prove-
  before-build principle). Migration 20260717_hole_image_taxonomy.sql (NOT YET
  APPLIED, idempotent/re-runnable): BACKFILLS every pre-existing row to
  'artistic' -- the 20260715 migration added view_type with `default 'hole'`, so
  every existing beauty shot was mislabelled a tracer-able layout (THE bug in
  schema form). Sets default 'artistic', adds check(view_type in
  artistic/hole/green/course), and drops any legacy unique(course_name,
  hole_number) for unique(course_name,hole_number,view_type) + a partial
  one-map-per-course index -- so one hole holds artistic+hole+green at once.
  Keyed on course_name (the app's key everywhere; the handoff said course_id but
  that would be a whole-app migration for a cosmetic key). Report the
  before/after counts: `select view_type, count(*) from hole_images group by 1`.
  2 ADMIN > Course > Images (src/tabs/admin/HoleImageManager.tsx): coverage grid
  as the landing view -- 18 holes x 3 (artistic/hole/green) + a separate course-
  map slot, "N of 54 placed", per-cell states present / NEEDS ANCHORS / empty.
  Tapping a cell opens upload/replace + (hole/green) the anchor wizard. Replaces
  the old per-course hole-images modal (which only knew 'hole').
  3 ANCHOR WIZARD (src/tabs/admin/AnchorWizard.tsx) -- rebuilt for mobile
  precision, replaces AnchorTool.tsx (DELETED): sequential one-at-a-time steps,
  tap-to-place THEN drag-to-fine-tune, a MAGNIFIER LOUPE offset above the finger
  (so the finger never covers the target -- the iOS/Maps pattern), 1px nudge
  arrows, skippable dogleg-apex step, and a live preview across ALL valences
  (3/2/1/0 for hole; in-cup/beside/past for green) before saving. Reuses
  arcPath/puttPath via TracerSvg so preview == render. Reopening a placed hole
  shows the pins for adjustment. DEVICE PASS OWED: loupe precision cannot be
  validated in the type/build layer.
  4 UPLOAD: course assets go to R2 (zero egress; the Cache-Control header is not
  honored on this project's Supabase bucket). r2-presign gained an
  `asset:'course'` branch (key courses/{course_id}/{hole|'map'}/{view_type}-{uuid}
  .{ext}, image content-types, fresh uuid = cache-bust on replace); client
  uploadCourseAsset in r2Upload.ts compresses to 1600px q0.85. SINGLE WRITER:
  the constraint unique(course_name,hole_number,view_type) makes the Course>Images
  grid and the LeaderboardTab weekly-card uploader (CourseStatsModule) CONTEND
  for the same artistic row, so both now write through uploadCourseAsset (R2)
  and match one row; the LeaderboardTab path dropped its Supabase-Storage
  upload/remove (scorecard uploads are unrelated and still use Storage). Existing
  artistic URLs are NOT backfilled -- public_url is backend-invisible at read
  time so a dual-URL is harmless; the dual-WRITER was the actual defect.
  5 CONSUMERS: background -> artistic (holeAerialUrl/courseArtisticUrl now source
  artistic, fall back to any course artistic); focus card + tracer -> hole/green
  + ANCHORS. FALLBACK_ANCHORS and the fixed-arc path are REMOVED entirely -- a
  tracer now requires layout image AND anchors, else the beat renders its glass
  panel ONLY (no shot, no tracer). A wrong arc is worse than no arc. Card
  consumers (UpcomingCourseCard, LeaderboardTab feed/hero/weekly cards) switched
  to artistic via isArtisticView (isHoleView was RENAMED -> isArtisticView; null
  now means artistic). THIN BEATS: every hole-anchored middle beat (charge/run,
  collapse, hold, fast_start, hole-scoped tough_hole, nemesis-on-hole,
  redemption, out_of_character, fireworks ace/eagle) renders panel-only until
  layouts+anchors are authored -- the honest sparseness signal, visible in the
  coverage grid. Whole-round beats (grinder/wildcard/fade/rivalry) and standings
  beats (race-state/the_turn/final) were already panel/board-only -- unchanged.
  typecheck/build clean; new lint findings are the repo's usual exhaustive-deps
  warnings only. OPERATOR STEPS BEFORE THIS WORKS: apply
  20260717_hole_image_taxonomy.sql, re-deploy r2-presign, then author
  layout+anchor assets per hole in Admin > Course > Images.

- DONE 2026-07-08: Member identity + persistent logins. Admin unlock moved from
  sessionStorage to localStorage (`ss_admin`) and auto-restored on boot, so it
  survives an iOS force-quit; cleared only via the profile-icon logout. New
  member identity (personalization only, no auth): first-run "Who are you?"
  picker in App.tsx (localStorage `ss_member` + `ss_member_skip` for the
  "just browsing" dismissal), changeable via the new Your Profile card in
  SettingsTab. The picker auto-shows on load only in the installed PWA
  (html.is-pwa from index.html's standalone detection); in a plain mobile
  browser (e.g. emailed links) it waits until the Settings tab is opened.
  EventAlertBanner (leaderboard sign-up reminder, Mon–Wed) hides for an
  identified member who has already answered In OR Out for the upcoming
  event; unidentified users and Unconfirmed members still see it. Dismissal
  (swipe or ×) is per-event and permanent — localStorage
  `ss_alert_dismissed_event` stores the event_id, self-managed inside
  EventAlertBanner (App's old midnight-expiry sessionStorage flag is gone);
  the banner returns when a new event becomes the target.
  Drives a time-of-day greeting in AppHeader
  (`.app-bar__greeting`) and gold `.me-row` highlights (accent bar + wash,
  CSS in App.tsx) on season/top15/weekly lb-rows, live + upcoming-field rows
  in LeaderboardTab, and the member's RSVP row. Also defaults selections:
  Analytics > By Golfer pre-selects the member, and Analytics > Odds >
  Head-to-Head pre-selects them as Golfer A (lazy useState init in
  AnalyticsTab/OddsTab, only when the member passes the picker's
  active-non-guest filter). RSVP "Member Sign Ups" list hoists the member's
  row (with their nested guest rows) to the top, rest stay alphabetical.
  Weekly feed EventFeedCards: the date pill turns gold (same treatment as the
  "1st" chip) on events the member has a leaderboard entry for — subtle
  played-it marker, no extra badge. Analytics > Pts Gained: me-row accents on
  every PGLeaderboard (all categories + yardage/hole subcategories), on
  overview leader rows when the member leads, and on the member's row in the
  Consistency table (inline gold there — its zebra striping is inline styles).
  Profile view (src/tabs/settings/ProfileView.tsx): "Welcome, Name" season
  snapshot — Season Avg + Top 15 standings with week-over-week rank delta
  (standings vs standings minus latest event, mirrors LeaderboardTab math),
  last round (gross from hole_scores, finish, derived skins $ — stored
  skins_payout_won is always 0; scorecard was tried then removed as clutter),
  next-event RSVP status w/ early-tee badge (filled pills matching the RSVP
  tab's active In/Out buttons; when the member's assigned_tee_time is set the
  card is promoted above the standings cards and shows tee time + group
  chips). Standings cards scroll the leaderboard to the member's row
  (LeaderboardTab initialScrollToMe — NOTE: no done-ref guard; StrictMode
  double-invokes mount effects with the same refs, a guard set in run 1
  suppresses run 2 after cleanup cleared run 1's timer). Last Round card
  opens the event detail scrolled to the POS/GOLFER/PTS/$$$ table.
  IMPORTANT iOS PWA gotcha: never use scrollIntoView for these deep-link
  scrolls — in standalone mode it also scrolls the window/body, lifting the
  whole app shell out of the safe areas. Scroll the owning container
  (.main-content / the feed-overlay node) via scrollTo, and offset overlay
  targets by env(safe-area-inset-top) (measured via a fixed probe div).
  Settings tab header is contextual: Profile subtab shows "Welcome, X / Your
  YYYY season at a glance", Settings subtab shows the normal header; the
  ProfileView greeting block renders in overlay mode only. "View More Stats"
  button at the profile's bottom deep-links to Analytics > By Golfer
  (member pre-selected) with a "← Return to Profile" back chip — the
  analytics back chip's destination is now App state analyticsBackTarget
  ("leaderboard" | "settings"), reset to leaderboard after use. Header
  greeting is absolutely centred on the app bar (unequal logo/profile widths
  pushed flex centring off) and fades out 20s after load (1.2s opacity
  transition in AppHeader; timer restarts when the greeting text changes);
  profile stat strip uses a 3-col grid for true centring. Testing tip: the signups table is event_signups; Playwright
  page.route can inject pairings, but block service workers in the context.
  Cards deep-link: leaderboard subtabs via lbRestoreSubTab, weekly event
  detail via new LeaderboardTab initialOpenEventId prop, RSVP tab. Shown as
  full-screen overlay after the first-run picker; permanently lives under
  Settings > Profile subtab (ToggleGroup Profile|Settings, defaults to
  Profile when identity set). Score Entry deliberately untouched (user opted out).
- Upcoming event leaderboard formatting (last commit, possibly ongoing)
- DONE 2026-07-07: Score Entry side-game lens — pill on the Score Sheet swaps to
  "Nines" (3 started scorers; 5/3/1 pool per hole, ties split, always integers) or
  "Sixes" (4 scorers; 2v2 best-ball skins, teams rotate every 6 holes, pairing chips
  pick player 0's partner per stretch, carryovers cross segments, forfeited after 18).
  Math in `src/lib/sideGames.ts` (pure); nets use handicaps reduced to the group low
  man via calcHoleNetScore. Display-only — no DB writes, local component state.

---

## Hot Files (most likely to be touched)

1. `src/App.tsx` — global state, tab routing, everything flows through here
2. `src/tabs/leaderboard/LeaderboardTab.tsx` — recent active work
3. `src/tabs/leaderboard/UpcomingCourseCard.tsx` — upcoming event display
4. `src/components/nav/BottomNav.tsx` — recently fixed, handle carefully
5. `src/lib/golfMath.ts` — scoring/payout/pairing logic
6. `src/index.css` / `src/App.css` — all visual changes go here

---

## Environment Notes

- Dev server runs on port 5173 (sometimes 5175 if 5173 is taken)
- Test on physical phone via LAN: `http://[machine-ip]:5173`
- `.env` has real Supabase keys — the app talks to production DB in dev
- Admin PIN: `0602`

---

## Architecture Constraints (don't change without discussion)

- No router — manual tab state in App.tsx
- No state management library — prop drilling from App.tsx is intentional
- TypeScript strict mode is off — don't tighten it
- App.tsx being large (~2000 lines) is accepted — don't extract without being asked
