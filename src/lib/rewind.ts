// Year-end REWIND math. Pure functions only -- no Supabase calls, no side
// effects (same contract as golfMath/skins/finances).
//
// Builds a per-golfer season retrospective from the same props every tab
// already receives (events, leaderboard, holeScores, signups, courses,
// golfers). One builder -> one card array; the viewer renders, it never
// computes.
//
// ── DATA REALITY (probed against production 2026-12-20, 49 completed events) ──
// These shaped every gate below; do not "simplify" them away:
//
//  1. hole_scores keys on summary_id, NOT (event_id, golfer_id). The join runs
//     through event_leaderboard.summary_id.
//  2. entry_type is either 'Hole-by-Hole' or 'Total Only'. 2026 = 294 / 154.
//     Seasons 2021-2025 are 100% Total Only, so REWIND IS 2026-ONWARD ONLY --
//     cards 3-6 have literally no input for earlier years.
//  3. Only 8 of 19 eligible golfers have hole-by-hole data for BOTH their best
//     and worst round. Scorecards are therefore OPTIONAL on those cards, never
//     assumed (`card.scorecard === null` is the normal case, not an error).
//  4. event_signups.tee_box_course_id is set on only 42% of rounds, so the tee
//     a golfer actually played is unknowable per-round. Yardage uses the
//     course's most-common tee and is reported as APPROXIMATE ("~213,000 yards
//     played" -- "played", not "walked": most of the league takes a cart).
//  5. courses is one row PER TEE BOX, keyed by course_name + tee_box_name.
//     events has no course_id -- it joins on course_name.
//  6. hole_yards is null on 7 of 22 course rows (Black Gold, Tijeras Creek).
//     Both 2026 courses have full yardage, but the null path must survive.
//  7. Pairings (assigned_tee_time) exist for ~22 rounds per golfer, not all 34.
//     The partner card's denominator is ROUNDS PAIRED, not rounds played.
// NO IMPORTS, DELIBERATELY. This file is covered by tests/rewind.test.ts, which
// runs under bare `node --test` type-stripping -- that resolver needs explicit
// .ts extensions, which Vite's bundler then rejects. src/lib/skins.ts and
// src/lib/finances.ts are import-free for exactly this reason. The two helpers
// Rewind needs from elsewhere are therefore re-stated below, each pinned to its
// canonical source so a rule change there is findable from here.

// ── Re-stated helpers (see the no-imports note at the top) ──────────────────

// MIRRORS src/lib/seasonStats.ts dedupeLeaderboard. League-wide policy: one row
// per (event_id, golfer_id), keeping the highest points. Every aggregate must
// run on deduped rows or a double-fired insert fabricates a round.
function dedupeLeaderboard(rows: any[]): any[] {
  const byKey = new Map<string, any>();
  (rows || []).forEach((r: any) => {
    const key = `${r.event_id}|${r.golfer_id}`;
    const ex = byKey.get(key);
    if (!ex || r.total_stableford_points > ex.total_stableford_points) byKey.set(key, r);
  });
  return [...byKey.values()];
}

// MIRRORS src/lib/skins.ts computeSkinWinners + SKIN_VALUE. The skin on a hole
// goes to the SOLE Stableford-points leader; a tie means no skin (no carry).
// If the league ever changes that rule, change it in skins.ts and here.
const SKIN_VALUE = 10;
function computeSkinWinners(scores: { golferId: number; hole: number; points: number | null }[]): Record<number, number> {
  const byHole: Record<number, { golferId: number; points: number }[]> = {};
  for (const s of scores) {
    if (s.points == null) continue;
    (byHole[s.hole] ||= []).push({ golferId: s.golferId, points: s.points });
  }
  const winners: Record<number, number> = {};
  for (const [holeStr, arr] of Object.entries(byHole)) {
    if (arr.length < 1) continue;
    const maxPts = Math.max(...arr.map((x) => x.points));
    const leaders = arr.filter((x) => x.points === maxPts);
    if (leaders.length === 1) winners[Number(holeStr)] = leaders[0].golferId;
  }
  return winners;
}

// The one season Rewind can be built for. Hole-by-hole entry began in 2026;
// before that every leaderboard row is Total Only (see note 2 above).
export const REWIND_FIRST_SEASON = 2026;

// Minimum rounds on a hole before it can be called a favorite/nemesis. Below
// this a single blow-up names a "nemesis hole" that is really just variance.
const MIN_HOLE_SAMPLES = 3;

// Partnership verdict gates. BOTH sides of the comparison need enough rounds
// before "you play better with X" is a claim rather than noise, and the gap
// must clear a threshold before it means anything -- Stableford round-to-round
// variance in this league is several points, so a 0.3 difference is nothing.
const MIN_PARTNER_COMPARE = 3;      // rounds needed on EACH side
const PARTNER_DELTA_POINTS = 1.0;   // points of average separation to call it

// The grind card's benchmark golfer. Matched on first name against the
// non-guest roster (the league has one Errol). Change this one constant to
// move the benchmark; the card omits itself from the benchmark's own rewind.
export const GRIND_BENCHMARK_NAME = "Errol";
// Below this the member's own streak is too thin to be a fair comparison --
// a 2-round player could "win" on a single clean round.
const MIN_GRIND_HOLES = 54;

// Minimum rounds before Rewind is worth showing at all.
const MIN_ROUNDS = 3;

export interface RewindRound {
  eventId: number;
  summaryId: number;
  date: string;
  courseName: string;
  points: number;
  hasCard: boolean;
}

export interface RewindHole {
  hole: number;
  avgPoints: number;
  rounds: number;
  par: number | null;
  courseName: string;
}

export interface RewindRankRow {
  golferId: number;
  name: string;
  firstName: string;
  value: number;
  holes: number;
  rank: number;   // tie-aware: two golfers on 21 are both rank 2
  tied: boolean;
  isMe: boolean;
}

// "Did you grind harder than Errol?" -- the longest run of consecutive holes
// without a BLOWOUT (0 Stableford points), measured against the league's
// benchmark grinder.
//
// WHY ERROL: he is the league's most blowout-averse player by a clear margin
// (2026: 22 blowouts in 360 holes = 6.1%, the lowest rate of anyone with a
// full season; next best at that volume is Jake at 9.3%). The card is a
// running joke with a real number behind it. If the benchmark golfer ever
// stops being the right one, change GRIND_BENCHMARK_NAME below -- the whole
// card keys off that one constant and is omitted from the benchmark's OWN
// rewind (you cannot out-grind yourself).
export interface RewindGrind {
  benchmarkName: string;       // "Errol"
  benchmarkFullName: string;
  benchmarkStreak: number;     // their best run of blowout-free holes
  streak: number;              // the member's best run
  beat: boolean;               // member's streak > benchmark's
  blowouts: number;            // member's total blowout holes
  holes: number;               // member's holes with a recorded score
  rate: number;                // member's blow-up rate, 0-1
  benchmarkRate: number;       // the benchmark's blow-up rate, 0-1
}

export interface RewindPartner {
  golferId: number;
  name: string;      // full name -- the partner card shows "First Last"
  firstName: string;
  rounds: number;
  // Partnership quality: the golfer's OWN scoring average in rounds paired with
  // this partner vs. every other round they played. `verdict` is null when the
  // comparison would be noise (see MIN_PARTNER_COMPARE) -- a 1-round sample
  // cannot say whether a pairing helps, and claiming it would be a fabrication.
  avgWith: number | null;
  avgWithout: number | null;
  delta: number | null;
  verdict: "better" | "worse" | "neutral" | null;
}

export interface RewindScorecardHole {
  hole: number;
  par: number | null;
  gross: number | null;
  net: number | null;
  points: number | null;
}

export interface RewindData {
  golferId: number;
  season: number;
  firstName: string;
  fullName: string;
  // 1 overview
  rounds: number;
  holesPlayed: number;
  yards: number | null;          // null when the courses lack hole_yards
  yardsApproximate: boolean;
  miles: number | null;
  // 2 year at a glance
  byMonth: { month: number; label: string; rounds: number; isMax: boolean }[];
  busiestMonth: string | null;
  // 3 trend
  trend: RewindRound[];
  avgPoints: number;
  bestRound: RewindRound | null;
  worstRound: RewindRound | null;
  // 4/5 scorecards (null when that round was Total Only)
  bestCard: RewindScorecardHole[] | null;
  worstCard: RewindScorecardHole[] | null;
  // 6 holes
  favoriteHole: RewindHole | null;
  nemesisHole: RewindHole | null;
  // 7 finishes + skins
  firsts: number;
  seconds: number;
  skins: number;
  skinsDollars: number;
  skinsEvents: number;
  // 8 birdies + rank snapshot
  birdies: number;
  birdieRank: number | null;
  birdieField: number;
  birdieWindow: RewindRankRow[];
  // 9 partner
  topPartner: RewindPartner | null;
  partnerRounds: number;
  // 10 grind (null for the benchmark golfer themselves, or without hole data)
  grind: RewindGrind | null;
  // recap
  avgGross: number | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Rewind is a DECEMBER 20 -> JANUARY 7 surface. Outside that window every
// entry point (first-run prompt, leaderboard banner, profile banner) is hidden.
// The season it reports is the year that just ended: in late December that is
// the current year; in early January it is the PREVIOUS year.
export function rewindWindow(now: Date = new Date()): { open: boolean; season: number } {
  const m = now.getMonth(); // 0-indexed
  const d = now.getDate();
  if (m === 11 && d >= 20) return { open: true, season: now.getFullYear() };
  if (m === 0 && d <= 7) return { open: true, season: now.getFullYear() - 1 };
  return { open: false, season: now.getFullYear() };
}

// Most-common tee box for a course, used for the approximate yardage (note 4).
// Prefers a tee that actually has hole_yards -- a tee row with null yardage
// would zero out an otherwise computable total.
function courseYardage(courses: any[], courseName: string): number | null {
  const rows = (courses || []).filter((c: any) => c.course_name === courseName && c.hole_yards);
  if (!rows.length) return null;
  // Middle tee by total length: the league's default is the member tee, and
  // picking the median avoids flattering (tips) or shorting (forward) the number.
  const totals = rows
    .map((c: any) => (c.hole_yards || []).reduce((a: number, b: number) => a + (Number(b) || 0), 0))
    .filter((t: number) => t > 0)
    .sort((a: number, b: number) => a - b);
  if (!totals.length) return null;
  return totals[Math.floor(totals.length / 2)];
}

function coursePars(courses: any[], courseName: string): number[] | null {
  const row = (courses || []).find((c: any) => c.course_name === courseName && c.hole_pars);
  return row ? row.hole_pars : null;
}

function tieAwareRank(sorted: { value: number }[], index: number): { rank: number; tied: boolean } {
  const v = sorted[index].value;
  const rank = sorted.findIndex((r) => r.value === v) + 1;
  const tied = sorted.filter((r) => r.value === v).length > 1;
  return { rank, tied };
}

export interface BuildRewindArgs {
  golferId: number;
  season: number;
  golfers: any[];
  events: any[];
  leaderboard: any[];
  holeScores: any[];
  signups: any[];
  courses: any[];
}

export function buildRewind({
  golferId, season, golfers, events, leaderboard, holeScores, signups, courses,
}: BuildRewindArgs): RewindData | null {
  if (golferId == null || season < REWIND_FIRST_SEASON) return null;

  const me = (golfers || []).find((g: any) => g.golfer_id === golferId);
  if (!me) return null;

  // Completed events of this season, indexed by id.
  const evById: Record<number, any> = {};
  (events || []).forEach((e: any) => {
    if (e.season === season && e.status === "Completed") evById[e.event_id] = e;
  });

  // Dedupe before ANY aggregate (league-wide policy in seasonStats) -- a
  // double-fired insert would otherwise inflate rounds, skins and averages.
  const seasonRows = dedupeLeaderboard(
    (leaderboard || []).filter((r: any) => r.season === season && evById[r.event_id]),
  );

  const mine = seasonRows
    .filter((r: any) => r.golfer_id === golferId)
    .sort((a: any, b: any) => evById[a.event_id].date.localeCompare(evById[b.event_id].date));

  if (mine.length < MIN_ROUNDS) return null;

  // Hole scores indexed by summary_id (note 1).
  const holesBySummary: Record<number, any[]> = {};
  (holeScores || []).forEach((h: any) => {
    (holesBySummary[h.summary_id] ||= []).push(h);
  });

  // ── 1. Overview ───────────────────────────────────────────────────────────
  const trend: RewindRound[] = mine.map((r: any) => ({
    eventId: r.event_id,
    summaryId: r.summary_id,
    date: evById[r.event_id].date,
    courseName: evById[r.event_id].course_name,
    points: r.total_stableford_points,
    hasCard: r.entry_type === "Hole-by-Hole" && (holesBySummary[r.summary_id] || []).length > 0,
  }));

  const holesPlayed = mine.reduce((sum: number, r: any) => {
    const hs = holesBySummary[r.summary_id] || [];
    // A Total Only round still means 18 holes were played -- the league plays
    // full rounds; only the per-hole RECORD is missing.
    return sum + (hs.length > 0 ? hs.length : 18);
  }, 0);

  let yards = 0;
  let missingYardage = false;
  mine.forEach((r: any) => {
    const y = courseYardage(courses, evById[r.event_id].course_name);
    if (y == null) missingYardage = true;
    else yards += y;
  });

  // ── 2. Year at a glance ───────────────────────────────────────────────────
  const monthCounts = new Array(12).fill(0);
  trend.forEach((r) => { monthCounts[new Date(r.date + "T00:00:00").getMonth()]++; });
  const maxMonth = Math.max(...monthCounts);
  const byMonth = monthCounts.map((n, i) => ({
    month: i,
    label: MONTHS[i],
    rounds: n,
    isMax: n > 0 && n === maxMonth,
  }));
  // Only name a busiest month when it is UNIQUE -- "your busiest month was
  // March" is false if April tied it.
  const maxMonths = byMonth.filter((m) => m.isMax);
  const busiestMonth = maxMonths.length === 1 ? MONTHS[maxMonths[0].month] : null;

  // ── 3. Trend / best / worst ───────────────────────────────────────────────
  const pts = trend.map((r) => r.points);
  const avgPoints = pts.reduce((a, b) => a + b, 0) / pts.length;
  const bestRound = trend.reduce((b, r) => (b == null || r.points > b.points ? r : b), null as RewindRound | null);
  const worstRound = trend.reduce((w, r) => (w == null || r.points < w.points ? r : w), null as RewindRound | null);

  // ── 4/5. Scorecards (optional -- note 3) ──────────────────────────────────
  const cardFor = (round: RewindRound | null): RewindScorecardHole[] | null => {
    if (!round || !round.hasCard) return null;
    const hs = holesBySummary[round.summaryId] || [];
    if (!hs.length) return null;
    const pars = coursePars(courses, round.courseName);
    return Array.from({ length: 18 }, (_, i) => {
      const h = hs.find((x: any) => x.hole_number === i + 1);
      return {
        hole: i + 1,
        par: pars ? pars[i] ?? null : null,
        gross: h ? h.gross_score : null,
        net: h ? h.net_score : null,
        points: h ? h.stableford_points : null,
      };
    });
  };

  // ── 6. Favorite / nemesis hole ────────────────────────────────────────────
  // Scoped to the golfer's MOST-PLAYED course: hole 7 at Strawberry and hole 7
  // at Oak Creek are different holes, and averaging them together would name a
  // hole that doesn't exist. (Same same-course rule the recap engine's nemesis
  // detector landed on.)
  const courseRounds: Record<string, number> = {};
  trend.forEach((r) => { if (r.hasCard) courseRounds[r.courseName] = (courseRounds[r.courseName] || 0) + 1; });
  const homeCourse = Object.keys(courseRounds).sort((a, b) => courseRounds[b] - courseRounds[a])[0] || null;

  let favoriteHole: RewindHole | null = null;
  let nemesisHole: RewindHole | null = null;
  if (homeCourse) {
    const pars = coursePars(courses, homeCourse);
    const byHole: Record<number, number[]> = {};
    trend.filter((r) => r.courseName === homeCourse && r.hasCard).forEach((r) => {
      (holesBySummary[r.summaryId] || []).forEach((h: any) => {
        if (h.stableford_points != null) (byHole[h.hole_number] ||= []).push(h.stableford_points);
      });
    });
    const stats: RewindHole[] = Object.entries(byHole)
      .filter(([, v]) => v.length >= MIN_HOLE_SAMPLES)
      .map(([hole, v]) => ({
        hole: Number(hole),
        avgPoints: v.reduce((a, b) => a + b, 0) / v.length,
        rounds: v.length,
        par: pars ? pars[Number(hole) - 1] ?? null : null,
        courseName: homeCourse,
      }));
    if (stats.length >= 2) {
      const sorted = [...stats].sort((a, b) => b.avgPoints - a.avgPoints || a.hole - b.hole);
      favoriteHole = sorted[0];
      nemesisHole = sorted[sorted.length - 1];
    }
  }

  // ── 7a. Finishes ──────────────────────────────────────────────────────────
  // 1st and 2nd place counts, following THE LEAGUE'S OWN RULE (the same one
  // encoded in seasonStats.golferStats and the payout logic):
  //
  //   - A tie for 1st: every tied player counts as a 1st (they split the pot).
  //   - WHEN 1st IS TIED THERE IS NO 2nd PLACE AT ALL. The tied leaders have
  //     taken the whole pot, so nobody finishes 2nd that week -- not the
  //     next-best score, not anyone. This is a real league rule, not a
  //     rounding choice: counting a 2nd there would credit a finish the league
  //     does not recognise and does not pay.
  //   - A solo 1st: 2nd is the next distinct score, and a TIE for 2nd counts
  //     for everyone in it.
  //   - A 1st is never also a 2nd.
  let firsts = 0;
  let seconds = 0;
  Object.keys(evById).forEach((idStr) => {
    const entries = seasonRows.filter((r: any) => r.event_id === Number(idStr));
    if (!entries.length) return;
    const top = Math.max(...entries.map((e: any) => e.total_stableford_points));
    const tiedFirst = entries.filter((e: any) => e.total_stableford_points === top);
    if (tiedFirst.some((e: any) => e.golfer_id === golferId)) {
      firsts++;
      return; // a 1st is not also a 2nd
    }
    // Tied 1st => no 2nd place exists this week, for anyone.
    if (tiedFirst.length > 1) return;
    const below = entries.filter((e: any) => e.total_stableford_points < top);
    if (!below.length) return;
    const second = Math.max(...below.map((e: any) => e.total_stableford_points));
    if (below.some((e: any) => e.golfer_id === golferId && e.total_stableford_points === second)) seconds++;
  });

  // ── 7b. Skins ─────────────────────────────────────────────────────────────
  // ELIGIBILITY, matching the weekly card and computeSeasonSkins exactly: an
  // event contributes only when EVERY entry is Hole-by-Hole. With a Total Only
  // entry in the field the hole winner is unknowable, so counting the rest
  // would hand out skins the league never paid. Such events are skipped whole.
  // (2026 real: 31 of 49 events eligible, 208 skins.)
  let mySkins = 0;
  let skinsDollars = 0;
  let skinsEvents = 0;
  Object.keys(evById).forEach((idStr) => {
    const eid = Number(idStr);
    const entries = seasonRows.filter((r: any) => r.event_id === eid);
    if (!entries.length || !entries.every((e: any) => e.entry_type === "Hole-by-Hole")) return;
    const paid = entries.filter((e: any) => e.skins_paid);
    if (!paid.length) return;
    const sumToGid: Record<number, number> = {};
    paid.forEach((e: any) => { sumToGid[e.summary_id] = e.golfer_id; });
    const scores = (holeScores || [])
      .filter((h: any) => sumToGid[h.summary_id] != null && h.stableford_points != null)
      .map((h: any) => ({ golferId: sumToGid[h.summary_id], hole: h.hole_number, points: h.stableford_points }));
    if (!scores.length) return;
    const winners = computeSkinWinners(scores);
    const allSkins = Object.values(winners);
    const won = allSkins.filter((gid) => gid === golferId).length;
    if (!won) return;
    // Each skin is worth pot / total skins won -- no accumulation, no carryover.
    const perSkin = allSkins.length > 0 ? (paid.length * SKIN_VALUE) / allSkins.length : 0;
    mySkins += won;
    skinsDollars += won * perSkin;
    skinsEvents++;
  });

  // ── 8. Gross birdies-or-better + rank snapshot ────────────────────────────
  // GROSS, deliberately: a gross birdie is a real achievement at any handicap,
  // where a NET birdie is routine in this league. Same reasoning (and the same
  // exception to the net-points rule) as the recap engine's fireworks detector.
  const birdiesBy: Record<number, number> = {};
  const holesBy: Record<number, number> = {};
  seasonRows.forEach((r: any) => {
    const pars = coursePars(courses, evById[r.event_id].course_name);
    if (!pars) return;
    (holesBySummary[r.summary_id] || []).forEach((h: any) => {
      if (h.gross_score == null) return;
      const par = pars[h.hole_number - 1];
      if (par == null) return;
      holesBy[r.golfer_id] = (holesBy[r.golfer_id] || 0) + 1;
      if (h.gross_score - par <= -1) birdiesBy[r.golfer_id] = (birdiesBy[r.golfer_id] || 0) + 1;
    });
  });

  // Field excludes guests, like every other leader card in the app.
  const field = Object.keys(birdiesBy)
    .map(Number)
    .filter((gid) => {
      const g = (golfers || []).find((x: any) => x.golfer_id === gid);
      return g && !g.is_guest;
    })
    .map((gid) => {
      const g = (golfers || []).find((x: any) => x.golfer_id === gid);
      return {
        golferId: gid,
        name: `${g.first_name} ${g.last_name}`,
        firstName: g.first_name,
        value: birdiesBy[gid] || 0,
        holes: holesBy[gid] || 0,
        rank: 0,
        tied: false,
        isMe: gid === golferId,
      };
    })
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));

  field.forEach((row, i) => {
    const { rank, tied } = tieAwareRank(field, i);
    row.rank = rank;
    row.tied = tied;
  });

  const myIdx = field.findIndex((r) => r.isMe);
  // Snapshot window: 3 above and 3 below, clamped at both ends. Showing the
  // whole 19-name list is the thing this card exists to avoid.
  const birdieWindow = myIdx >= 0
    ? field.slice(Math.max(0, myIdx - 3), Math.min(field.length, myIdx + 4))
    : [];

  // ── 9. Most frequent playing partner ──────────────────────────────────────
  // A "group" is (event_id, assigned_tee_time) among attending, non-guest-entry
  // signups. Pairings exist for ~22 of 34 rounds (note 7), so the card's
  // denominator is ROUNDS PAIRED -- never rounds played.
  const groups: Record<string, number[]> = {};
  (signups || []).forEach((s: any) => {
    if (!evById[s.event_id]) return;
    if (s.attending !== "Yes" || !s.assigned_tee_time) return;
    (groups[`${s.event_id}|${s.assigned_tee_time}`] ||= []).push(s.golfer_id);
  });
  const partnerCounts: Record<number, number> = {};
  // Events (not groups) this golfer was paired in, and which partners were
  // there -- needed for the with/without scoring comparison below.
  const myPairedEvents = new Set<number>();
  const eventsWithPartner: Record<number, Set<number>> = {};
  let partnerRounds = 0;
  Object.entries(groups).forEach(([key, members]) => {
    if (!members.includes(golferId)) return;
    const eventId = Number(key.split("|")[0]);
    partnerRounds++;
    myPairedEvents.add(eventId);
    members.forEach((gid) => {
      if (gid === golferId) return;
      partnerCounts[gid] = (partnerCounts[gid] || 0) + 1;
      (eventsWithPartner[gid] ||= new Set()).add(eventId);
    });
  });
  const topPartnerId = Object.keys(partnerCounts)
    .map(Number)
    .sort((a, b) => partnerCounts[b] - partnerCounts[a] || a - b)[0];
  const tp = topPartnerId != null ? (golfers || []).find((g: any) => g.golfer_id === topPartnerId) : null;

  let topPartner: RewindPartner | null = null;
  if (tp) {
    // Did the pairing help? Compare THIS golfer's own points in rounds with the
    // partner against their points in every other round of the season. The
    // subject is always the member's own scoring -- never the partner's.
    const withEvents = eventsWithPartner[topPartnerId] || new Set<number>();
    const ptsIn = (ids: number[]) => ids
      .map((eid) => trend.find((r) => r.eventId === eid))
      .filter((r): r is RewindRound => !!r)
      .map((r) => r.points);
    const withPts = ptsIn([...withEvents]);
    const withoutPts = ptsIn(trend.map((r) => r.eventId).filter((eid) => !withEvents.has(eid)));

    const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const avgWith = mean(withPts);
    const avgWithout = mean(withoutPts);
    const enough = withPts.length >= MIN_PARTNER_COMPARE && withoutPts.length >= MIN_PARTNER_COMPARE;
    const delta = avgWith != null && avgWithout != null ? avgWith - avgWithout : null;
    const verdict: RewindPartner["verdict"] = !enough || delta == null
      ? null
      : delta >= PARTNER_DELTA_POINTS ? "better"
      : delta <= -PARTNER_DELTA_POINTS ? "worse"
      : "neutral";

    topPartner = {
      golferId: tp.golfer_id,
      name: `${tp.first_name} ${tp.last_name}`,
      firstName: tp.first_name,
      rounds: partnerCounts[topPartnerId],
      avgWith, avgWithout, delta, verdict,
    };
  }

  // ── 10. The grind ─────────────────────────────────────────────────────────
  // Longest run of consecutive holes WITHOUT a blowout (0 Stableford points),
  // for this golfer and for the benchmark grinder.
  //
  // The run spans ROUNDS, in date order -- "consecutive holes" means exactly
  // that, and a streak carrying from one Saturday to the next is the whole
  // point of the brag. Holes with no recorded score are skipped rather than
  // treated as a break: a missing score is an absence of evidence, so breaking
  // the streak on it would invent a blowout that never happened.
  const grindFor = (gid: number): { streak: number; blowouts: number; holes: number } => {
    const rows = seasonRows
      .filter((r: any) => r.golfer_id === gid && r.entry_type === "Hole-by-Hole")
      .sort((a: any, b: any) => evById[a.event_id].date.localeCompare(evById[b.event_id].date));
    let best = 0, cur = 0, blowouts = 0, holes = 0;
    for (const r of rows) {
      const byHole: Record<number, any> = {};
      (holesBySummary[r.summary_id] || []).forEach((h: any) => { byHole[h.hole_number] = h; });
      for (let hole = 1; hole <= 18; hole++) {
        const h = byHole[hole];
        if (!h || h.stableford_points == null) continue; // no score != a blowout
        holes++;
        if (h.stableford_points === 0) { blowouts++; cur = 0; }
        else { cur++; if (cur > best) best = cur; }
      }
    }
    return { streak: best, blowouts, holes };
  };

  const benchmark = (golfers || []).find(
    (g: any) => !g.is_guest && g.first_name === GRIND_BENCHMARK_NAME && g.golfer_id !== golferId,
  );
  let grind: RewindGrind | null = null;
  if (benchmark) {
    const mineGrind = grindFor(golferId);
    const theirs = grindFor(benchmark.golfer_id);
    // Both sides need real volume: the benchmark must have a streak to beat,
    // and a 2-round member could otherwise "win" on one clean round.
    if (mineGrind.holes >= MIN_GRIND_HOLES && theirs.streak > 0) {
      grind = {
        benchmarkName: benchmark.first_name,
        benchmarkFullName: `${benchmark.first_name} ${benchmark.last_name}`,
        benchmarkStreak: theirs.streak,
        streak: mineGrind.streak,
        beat: mineGrind.streak > theirs.streak,
        blowouts: mineGrind.blowouts,
        holes: mineGrind.holes,
        rate: mineGrind.holes > 0 ? mineGrind.blowouts / mineGrind.holes : 0,
        benchmarkRate: theirs.holes > 0 ? theirs.blowouts / theirs.holes : 0,
      };
    }
  }

  // ── Recap extras ──────────────────────────────────────────────────────────
  const grossRounds = mine
    .map((r: any) => {
      const hs = holesBySummary[r.summary_id] || [];
      if (hs.length < 18 || hs.some((h: any) => h.gross_score == null)) return null;
      return hs.reduce((a: number, h: any) => a + h.gross_score, 0);
    })
    .filter((x): x is number => x != null);
  const avgGross = grossRounds.length ? grossRounds.reduce((a, b) => a + b, 0) / grossRounds.length : null;

  return {
    golferId,
    season,
    firstName: me.first_name,
    fullName: `${me.first_name} ${me.last_name}`,
    rounds: mine.length,
    holesPlayed,
    yards: yards > 0 ? yards : null,
    yardsApproximate: true, // always: the played tee is unknown for 58% of rounds
    miles: yards > 0 ? yards / 1760 : null,
    byMonth,
    busiestMonth,
    trend,
    avgPoints,
    bestRound,
    worstRound,
    bestCard: cardFor(bestRound),
    worstCard: cardFor(worstRound),
    favoriteHole,
    nemesisHole,
    firsts,
    seconds,
    skins: mySkins,
    skinsDollars,
    skinsEvents,
    birdies: birdiesBy[golferId] || 0,
    birdieRank: myIdx >= 0 ? field[myIdx].rank : null,
    birdieField: field.length,
    birdieWindow,
    topPartner,
    partnerRounds,
    grind,
    avgGross,
  };
}

// The card sequence the viewer plays. Cards whose data is missing are dropped
// here (not rendered empty) so a thin season still tells an honest story.
export type RewindCardKind =
  | "intro" | "overview" | "months" | "trend" | "best" | "worst"
  | "holes" | "skins" | "birdies" | "partner" | "grind" | "recap";

export function rewindCards(d: RewindData): RewindCardKind[] {
  const cards: RewindCardKind[] = ["intro", "overview", "months", "trend"];
  if (d.bestRound) cards.push("best");
  if (d.worstRound && d.worstRound.eventId !== d.bestRound?.eventId) cards.push("worst");
  if (d.favoriteHole && d.nemesisHole) cards.push("holes");
  if (d.skins > 0) cards.push("skins");
  if (d.birdies > 0 && d.birdieWindow.length > 1) cards.push("birdies");
  // Grind sits BEFORE the partner card: both are "vs the field" beats, and the
  // partner card is the warmer one to land on before the recap.
  // Omitted for the benchmark golfer themselves (grind is null there).
  if (d.grind) cards.push("grind");
  if (d.topPartner) cards.push("partner");
  cards.push("recap");
  return cards;
}
