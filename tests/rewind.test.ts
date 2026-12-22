// Year-end Rewind math (src/lib/rewind.ts).
//
//   node --test tests/rewind.test.ts
//
// These guard the judgement calls that the real 2026 data forced, each of
// which is a silent-wrong-answer risk rather than a crash:
//   - the Dec 20 - Jan 7 window, including the January "last year" rollover
//   - scorecards being OPTIONAL (only 8/19 golfers have both best+worst)
//   - favorite/nemesis holes scoped to ONE course (hole 7 differs per course)
//   - tie-aware birdie ranks + the clamped 3-above/3-below snapshot window
//   - the partner denominator being rounds PAIRED, not rounds played
//   - dedupe running before every aggregate
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRewind, rewindCards, rewindWindow, REWIND_FIRST_SEASON, GRIND_BENCHMARK_NAME } from "../src/lib/rewind.ts";

const COURSE = "Strawberry Farms GC";
const PARS = [4, 5, 4, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 4];

function courses(name = COURSE, yards: number[] | null = new Array(18).fill(350)) {
  return [
    { course_id: 1, course_name: name, tee_box_name: "White", par: 71, hole_pars: PARS, hole_yards: yards },
    { course_id: 2, course_name: name, tee_box_name: "Blue", par: 71, hole_pars: PARS, hole_yards: yards ? yards.map((y) => y + 20) : null },
    { course_id: 3, course_name: name, tee_box_name: "Black", par: 71, hole_pars: PARS, hole_yards: yards ? yards.map((y) => y + 40) : null },
  ];
}

const GOLFERS = [
  { golfer_id: 1, first_name: "Test", last_name: "Golfer", is_guest: false, status: "Active" },
  { golfer_id: 2, first_name: "Rival", last_name: "Two", is_guest: false, status: "Active" },
  { golfer_id: 3, first_name: "Third", last_name: "Three", is_guest: false, status: "Active" },
  { golfer_id: 9, first_name: "Guest", last_name: "Nine", is_guest: true, status: "Active" },
];

// Build a season: `rounds` = [{date, points, holes?}]; holes is per-hole gross.
function season(rounds: any[], season = 2026, golferId = 1, courseName = COURSE) {
  const events = rounds.map((r, i) => ({
    event_id: 100 + i, season, date: r.date, status: "Completed", course_name: r.course || courseName,
  }));
  const leaderboard = rounds.map((r, i) => ({
    summary_id: 500 + i, event_id: 100 + i, golfer_id: golferId, season,
    entry_type: r.holes ? "Hole-by-Hole" : "Total Only",
    total_stableford_points: r.points, buy_in_paid: true, skins_paid: r.skinsPaid ?? true,
  }));
  const holeScores: any[] = [];
  rounds.forEach((r, i) => {
    if (!r.holes) return;
    r.holes.forEach((gross: number, h: number) => {
      holeScores.push({
        summary_id: 500 + i, hole_number: h + 1, gross_score: gross,
        net_score: gross, stableford_points: r.pts ? r.pts[h] : 2,
      });
    });
  });
  return { events, leaderboard, holeScores };
}

const base = { golfers: GOLFERS, signups: [], courses: courses() };

// ── the availability window ──────────────────────────────────────────────────

test("window opens Dec 20 and reports the year that just ended", () => {
  assert.equal(rewindWindow(new Date("2026-12-19T12:00:00")).open, false);
  const dec20 = rewindWindow(new Date("2026-12-20T12:00:00"));
  assert.equal(dec20.open, true);
  assert.equal(dec20.season, 2026);
  assert.equal(rewindWindow(new Date("2026-12-31T12:00:00")).open, true);
});

test("window stays open through Jan 7 and reports the PREVIOUS year", () => {
  const jan1 = rewindWindow(new Date("2027-01-01T12:00:00"));
  assert.equal(jan1.open, true);
  assert.equal(jan1.season, 2026, "in January the rewind is still LAST year's");
  const jan7 = rewindWindow(new Date("2027-01-07T12:00:00"));
  assert.equal(jan7.open, true);
  assert.equal(jan7.season, 2026);
  assert.equal(rewindWindow(new Date("2027-01-08T12:00:00")).open, false);
});

test("window is closed mid-season", () => {
  for (const m of ["2026-03-14", "2026-07-04", "2026-11-30"]) {
    assert.equal(rewindWindow(new Date(m + "T12:00:00")).open, false, m);
  }
});

// ── season gating ────────────────────────────────────────────────────────────

test("returns null before the first hole-by-hole season", () => {
  const s = season([{ date: "2025-05-03", points: 30 }, { date: "2025-05-10", points: 32 }, { date: "2025-05-17", points: 28 }], 2025);
  assert.equal(buildRewind({ golferId: 1, season: 2025, ...base, ...s }), null);
  assert.equal(REWIND_FIRST_SEASON, 2026);
});

test("returns null under the minimum round count", () => {
  const s = season([{ date: "2026-05-03", points: 30 }, { date: "2026-05-10", points: 32 }]);
  assert.equal(buildRewind({ golferId: 1, season: 2026, ...base, ...s }), null);
});

// ── overview ─────────────────────────────────────────────────────────────────

test("overview counts 18 holes for a Total Only round", () => {
  // The league plays full rounds; only the per-hole RECORD is missing. Counting
  // 0 holes for a Total Only round would understate the year badly (154 of 448
  // real 2026 rows are Total Only).
  const s = season([
    { date: "2026-05-03", points: 30 },
    { date: "2026-05-10", points: 32 },
    { date: "2026-05-17", points: 28, holes: new Array(18).fill(4) },
  ]);
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...s })!;
  assert.equal(d.rounds, 3);
  assert.equal(d.holesPlayed, 54);
});

test("yardage uses the middle tee and survives null hole_yards", () => {
  const rounds = [
    { date: "2026-05-03", points: 30 }, { date: "2026-05-10", points: 32 }, { date: "2026-05-17", points: 28 },
  ];
  const s = season(rounds);
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...s })!;
  // Middle of {6300, 6660, 7020} = 6660 per round.
  assert.equal(d.yards, 6660 * 3);
  assert.equal(d.yardsApproximate, true, "the played tee is unknown for most rounds -- never claim precision");
  assert.ok(d.miles! > 11 && d.miles! < 12);

  const noYards = buildRewind({ golferId: 1, season: 2026, ...base, courses: courses(COURSE, null), ...s })!;
  assert.equal(noYards.yards, null, "a course with no hole_yards yields null, not 0");
  assert.equal(noYards.miles, null);
});

// ── months ───────────────────────────────────────────────────────────────────

test("busiest month is named only when it is unique", () => {
  const two = season([
    { date: "2026-03-07", points: 30 }, { date: "2026-03-14", points: 31 },
    { date: "2026-04-04", points: 29 }, { date: "2026-04-11", points: 33 },
  ]);
  const tied = buildRewind({ golferId: 1, season: 2026, ...base, ...two })!;
  assert.equal(tied.busiestMonth, null, "March and April both have 2 -- naming one would be false");
  assert.equal(tied.byMonth.filter((m) => m.isMax).length, 2, "both still highlight");

  const clear = season([
    { date: "2026-03-07", points: 30 }, { date: "2026-03-14", points: 31 }, { date: "2026-03-21", points: 29 },
    { date: "2026-04-04", points: 33 },
  ]);
  assert.equal(buildRewind({ golferId: 1, season: 2026, ...base, ...clear })!.busiestMonth, "Mar");
});

test("byMonth always has 12 entries in calendar order", () => {
  const s = season([{ date: "2026-02-07", points: 30 }, { date: "2026-08-14", points: 31 }, { date: "2026-12-05", points: 29 }]);
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...s })!;
  assert.equal(d.byMonth.length, 12);
  assert.deepEqual(d.byMonth.map((m) => m.month), [0,1,2,3,4,5,6,7,8,9,10,11]);
  assert.equal(d.byMonth[1].rounds, 1);
  assert.equal(d.byMonth[0].rounds, 0);
});

// ── best / worst + optional scorecards ───────────────────────────────────────

test("scorecard is null when that round was Total Only", () => {
  // THE common case: only 8 of 19 real golfers have cards for both ends.
  const s = season([
    { date: "2026-05-03", points: 42 },                                  // best, no card
    { date: "2026-05-10", points: 30, holes: new Array(18).fill(4) },
    { date: "2026-05-17", points: 20, holes: new Array(18).fill(6) },    // worst, has card
  ]);
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...s })!;
  assert.equal(d.bestRound!.points, 42);
  assert.equal(d.bestCard, null, "no card for a Total Only best round");
  assert.equal(d.worstRound!.points, 20);
  assert.ok(d.worstCard, "the worst round had hole data, so its card renders");
  assert.equal(d.worstCard!.length, 18);
  assert.equal(d.worstCard![0].par, 4);

  const cards = rewindCards(d);
  assert.ok(cards.includes("best"), "a card-less best round still gets its beat");
});

test("worst card is dropped when best and worst are the same round", () => {
  const s = season([
    { date: "2026-05-03", points: 30 }, { date: "2026-05-10", points: 30 }, { date: "2026-05-17", points: 30 },
  ]);
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...s })!;
  const cards = rewindCards(d);
  assert.ok(cards.includes("best"));
  assert.ok(!cards.includes("worst"), "one flat season must not show the same round twice");
});

// ── favorite / nemesis hole ──────────────────────────────────────────────────

test("favorite and nemesis holes come from ONE course", () => {
  // Hole 7 at Strawberry and hole 7 at Oak Creek are different holes; averaging
  // them together would name a hole that does not exist. The golfer's
  // most-played course wins.
  const pts = (hole5: number, hole12: number) => {
    const a = new Array(18).fill(2);
    a[4] = hole5; a[11] = hole12;
    return a;
  };
  const rounds = [
    { date: "2026-05-03", points: 30, holes: new Array(18).fill(4), pts: pts(4, 0) },
    { date: "2026-05-10", points: 31, holes: new Array(18).fill(4), pts: pts(4, 0) },
    { date: "2026-05-17", points: 29, holes: new Array(18).fill(4), pts: pts(3, 1) },
    { date: "2026-06-07", points: 33, holes: new Array(18).fill(4), pts: pts(0, 4), course: "Oak Creek GC" },
  ];
  const s = season(rounds);
  const cs = [...courses(COURSE), ...courses("Oak Creek GC")];
  const d = buildRewind({ golferId: 1, season: 2026, ...base, courses: cs, ...s })!;
  assert.equal(d.favoriteHole!.hole, 5);
  assert.equal(d.nemesisHole!.hole, 12);
  assert.equal(d.favoriteHole!.courseName, COURSE, "scoped to the most-played course");
  assert.equal(d.nemesisHole!.courseName, COURSE);
  assert.ok(d.favoriteHole!.rounds >= 3, "min sample enforced");
  assert.equal(d.favoriteHole!.par, PARS[4]);
});

test("holes need a minimum sample before being named", () => {
  // Two rounds on a hole is variance, not a nemesis.
  const s = season([
    { date: "2026-05-03", points: 30, holes: new Array(18).fill(4) },
    { date: "2026-05-10", points: 31, holes: new Array(18).fill(4) },
  ].concat([{ date: "2026-05-17", points: 29 } as any]));
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...s })!;
  assert.equal(d.favoriteHole, null, "only 2 carded rounds -> no hole claims");
  assert.ok(!rewindCards(d).includes("holes"));
});

// ── birdies: tie-aware rank + clamped window ─────────────────────────────────

function birdieSeason() {
  // golfer 1: 2 birdies, golfer 2: 2 birdies (TIE), golfer 3: 5 birdies.
  const events = [{ event_id: 100, season: 2026, date: "2026-05-03", status: "Completed", course_name: COURSE },
                  { event_id: 101, season: 2026, date: "2026-05-10", status: "Completed", course_name: COURSE },
                  { event_id: 102, season: 2026, date: "2026-05-17", status: "Completed", course_name: COURSE }];
  const leaderboard: any[] = [];
  const holeScores: any[] = [];
  [1, 2, 3, 9].forEach((gid, gi) => {
    [100, 101, 102].forEach((eid, ei) => {
      const sid = 1000 + gi * 10 + ei;
      leaderboard.push({ summary_id: sid, event_id: eid, golfer_id: gid, season: 2026,
        entry_type: "Hole-by-Hole", total_stableford_points: 30, buy_in_paid: true, skins_paid: true });
      // birdies on round 0 only, count varies by golfer
      const nBirdies = ei === 0 ? ({ 1: 2, 2: 2, 3: 5, 9: 7 } as any)[gid] : 0;
      for (let h = 1; h <= 18; h++) {
        const par = PARS[h - 1];
        const gross = h <= nBirdies ? par - 1 : par;
        holeScores.push({ summary_id: sid, hole_number: h, gross_score: gross, net_score: gross, stableford_points: 2 });
      }
    });
  });
  return { events, leaderboard, holeScores };
}

test("birdie rank is tie-aware and excludes guests", () => {
  const s = birdieSeason();
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...s })!;
  assert.equal(d.birdies, 2);
  assert.equal(d.birdieField, 3, "the 7-birdie guest is excluded from the field");
  assert.equal(d.birdieRank, 2, "tied on 2 behind the 5 -> both are rank 2, not 2 and 3");
  assert.ok(d.birdieWindow.find((r) => r.golferId === 1)!.tied, "tie is flagged for a T-prefix");
  assert.ok(!d.birdieWindow.some((r) => r.golferId === 9), "no guest in the snapshot");
  assert.ok(d.birdieWindow.find((r) => r.isMe), "the window always contains me");
});

test("birdie window clamps at the ends and caps at 7 rows", () => {
  // 11 golfers, me in the middle -> exactly 3 above + me + 3 below.
  const events = [{ event_id: 100, season: 2026, date: "2026-05-03", status: "Completed", course_name: COURSE },
                  { event_id: 101, season: 2026, date: "2026-05-10", status: "Completed", course_name: COURSE },
                  { event_id: 102, season: 2026, date: "2026-05-17", status: "Completed", course_name: COURSE }];
  const golfers: any[] = [];
  const leaderboard: any[] = [];
  const holeScores: any[] = [];
  for (let gid = 1; gid <= 11; gid++) {
    golfers.push({ golfer_id: gid, first_name: `G${gid}`, last_name: "X", is_guest: false, status: "Active" });
    [100, 101, 102].forEach((eid, ei) => {
      const sid = gid * 100 + ei;
      leaderboard.push({ summary_id: sid, event_id: eid, golfer_id: gid, season: 2026,
        entry_type: "Hole-by-Hole", total_stableford_points: 30, buy_in_paid: true, skins_paid: true });
      const nBirdies = ei === 0 ? 12 - gid : 0; // gid 1 -> 11 birdies ... gid 11 -> 1
      for (let h = 1; h <= 18; h++) {
        const par = PARS[h - 1];
        holeScores.push({ summary_id: sid, hole_number: h, gross_score: h <= nBirdies ? par - 1 : par, net_score: par, stableford_points: 2 });
      }
    });
  }
  const mid = buildRewind({ golferId: 6, season: 2026, golfers, signups: [], courses: courses(), events, leaderboard, holeScores })!;
  assert.equal(mid.birdieWindow.length, 7, "3 above + me + 3 below");
  assert.equal(mid.birdieRank, 6);
  assert.equal(mid.birdieWindow[3].golferId, 6, "I sit in the middle");

  const top = buildRewind({ golferId: 1, season: 2026, golfers, signups: [], courses: courses(), events, leaderboard, holeScores })!;
  assert.ok(top.birdieWindow.length <= 7);
  assert.equal(top.birdieWindow[0].golferId, 1, "rank 1 clamps to the top of the list");

  const bottom = buildRewind({ golferId: 11, season: 2026, golfers, signups: [], courses: courses(), events, leaderboard, holeScores })!;
  assert.equal(bottom.birdieWindow[bottom.birdieWindow.length - 1].golferId, 11, "last place clamps to the bottom");
  assert.ok(bottom.birdieWindow.length <= 7);
});

// ── partner ──────────────────────────────────────────────────────────────────

test("partner counts come from (event, tee time) groups, denominator is rounds PAIRED", () => {
  const s = season([
    { date: "2026-05-03", points: 30 }, { date: "2026-05-10", points: 31 }, { date: "2026-05-17", points: 29 },
  ]);
  const signups = [
    // event 100: me + golfer 2
    { event_id: 100, golfer_id: 1, attending: "Yes", assigned_tee_time: "09:20" },
    { event_id: 100, golfer_id: 2, attending: "Yes", assigned_tee_time: "09:20" },
    // event 101: me + golfer 2 + golfer 3
    { event_id: 101, golfer_id: 1, attending: "Yes", assigned_tee_time: "09:30" },
    { event_id: 101, golfer_id: 2, attending: "Yes", assigned_tee_time: "09:30" },
    { event_id: 101, golfer_id: 3, attending: "Yes", assigned_tee_time: "09:30" },
    // event 102: no tee time assigned -> not a group at all
    { event_id: 102, golfer_id: 1, attending: "Yes", assigned_tee_time: null },
    { event_id: 102, golfer_id: 3, attending: "Yes", assigned_tee_time: null },
    // a different tee time in the same event is a DIFFERENT group
    { event_id: 100, golfer_id: 3, attending: "Yes", assigned_tee_time: "09:40" },
    // declined RSVPs never count
    { event_id: 100, golfer_id: 2, attending: "No", assigned_tee_time: "09:20" },
  ];
  const d = buildRewind({ golferId: 1, season: 2026, ...base, signups, ...s })!;
  assert.equal(d.topPartner!.golferId, 2);
  assert.equal(d.topPartner!.rounds, 2);
  assert.equal(d.topPartner!.name, "Rival Two", "the card shows the partner's FULL name");
  assert.equal(d.partnerRounds, 2, "only 2 of 3 rounds had pairings -- never 3");
  assert.ok(d.partnerRounds <= d.rounds);
  assert.equal(d.topPartner!.verdict, null, "2 rounds with / 1 without is too thin to judge a pairing");
});

// ── partnership quality ──────────────────────────────────────────────────────

// Build a season where the golfer is paired with golfer 2 on the FIRST
// `withN` rounds and alone thereafter, so the with/without split is exact.
function partnerSeason(withPts: number[], withoutPts: number[]) {
  const all = [...withPts, ...withoutPts].map((points, i) => ({
    date: `2026-0${1 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, "0")}`, points,
  }));
  const s = season(all);
  const signups: any[] = [];
  all.forEach((_, i) => {
    const eventId = 100 + i;
    signups.push({ event_id: eventId, golfer_id: 1, attending: "Yes", assigned_tee_time: "09:20" });
    if (i < withPts.length) signups.push({ event_id: eventId, golfer_id: 2, attending: "Yes", assigned_tee_time: "09:20" });
  });
  return { ...s, signups };
}

test("partnership verdict compares YOUR scoring with vs without that partner", () => {
  // 4 rounds with golfer 2 averaging 36; 4 without averaging 30 => +6.0.
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...partnerSeason([36, 36, 36, 36], [30, 30, 30, 30]) })!;
  const p = d.topPartner!;
  assert.equal(p.golferId, 2);
  assert.equal(p.rounds, 4);
  assert.equal(p.avgWith, 36);
  assert.equal(p.avgWithout, 30);
  assert.equal(p.delta, 6);
  assert.equal(p.verdict, "better");
});

test("partnership verdict can be negative", () => {
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...partnerSeason([26, 26, 26], [33, 33, 33]) })!;
  const p = d.topPartner!;
  assert.equal(p.delta, -7);
  assert.equal(p.verdict, "worse");
});

test("a small scoring gap is called neutral, not a trend", () => {
  // 0.5 points apart -- well inside round-to-round Stableford noise.
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...partnerSeason([31, 31, 32], [31, 31, 31]) })!;
  const p = d.topPartner!;
  assert.ok(Math.abs(p.delta!) < 1.0);
  assert.equal(p.verdict, "neutral", "below the threshold it must not claim an effect either way");
});

test("verdict is withheld when either side of the comparison is too thin", () => {
  // Only 2 rounds together: a real gap, but not enough rounds to claim it.
  const thin = buildRewind({ golferId: 1, season: 2026, ...base, ...partnerSeason([40, 40], [28, 28, 28, 28]) })!;
  assert.equal(thin.topPartner!.rounds, 2);
  assert.equal(thin.topPartner!.verdict, null, "2 rounds cannot establish a partnership effect");
  assert.ok(thin.topPartner!.avgWith != null, "the averages are still exposed for display");

  // Plenty together, but almost nothing to compare against.
  const noBase = buildRewind({ golferId: 1, season: 2026, ...base, ...partnerSeason([33, 33, 33, 33], [29, 29]) })!;
  assert.equal(noBase.topPartner!.verdict, null, "a 2-round baseline is not a baseline");
});

test("no partner card without pairing data", () => {
  const s = season([{ date: "2026-05-03", points: 30 }, { date: "2026-05-10", points: 31 }, { date: "2026-05-17", points: 29 }]);
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...s })!;
  assert.equal(d.topPartner, null);
  assert.ok(!rewindCards(d).includes("partner"));
});

// ── finishes (1st / 2nd, ties included) ──────────────────────────────────────

// A season of head-to-head events: `scores[i]` = [myPoints, rivalPoints, ...].
function finishSeason(scores: number[][]) {
  const G = [
    { golfer_id: 1, first_name: "Test", last_name: "Golfer", is_guest: false, status: "Active" },
    { golfer_id: 2, first_name: "Rival", last_name: "Two", is_guest: false, status: "Active" },
    { golfer_id: 3, first_name: "Third", last_name: "Three", is_guest: false, status: "Active" },
  ];
  const events: any[] = [], leaderboard: any[] = [];
  scores.forEach((row, i) => {
    events.push({ event_id: 100 + i, season: 2026, date: `2026-05-${String(i + 1).padStart(2, "0")}`,
      status: "Completed", course_name: COURSE });
    row.forEach((pts, gi) => {
      leaderboard.push({ summary_id: (gi + 1) * 100 + i, event_id: 100 + i, golfer_id: gi + 1, season: 2026,
        entry_type: "Total Only", total_stableford_points: pts, buy_in_paid: true, skins_paid: true });
    });
  });
  return { golfers: G, signups: [], courses: courses(), events, leaderboard, holeScores: [] };
}

test("a SHARED win counts as a win", () => {
  // Tied at the top with the rival -- the league treats tied leaders as
  // co-winners (they split the pot), so the finish is a 1st for both.
  const d = buildRewind({ golferId: 1, season: 2026, ...finishSeason([
    [36, 36, 30],  // tied for the lead -> 1st
    [28, 35, 30],  // last of three    -> neither
    [29, 31, 33],  // last of three    -> neither
  ]) })!;
  assert.equal(d.firsts, 1, "a tie for the lead is still a 1st");
  assert.equal(d.seconds, 0);
});

test("A TIED 1st MEANS NOBODY FINISHES 2nd", () => {
  // League rule: tied leaders split the whole pot, so there is no 2nd place
  // that week at all -- not for the next-best score, not for anyone. Counting
  // one would credit a finish the league neither recognises nor pays.
  // (Same rule as seasonStats.golferStats and the payout logic.)
  const d = buildRewind({ golferId: 1, season: 2026, ...finishSeason([
    [34, 38, 38],  // rivals TIE for 1st, I am next best -> NOT a 2nd
    [31, 32, 30],  // solo winner at 32, I am next best  -> a real 2nd
    [28, 33, 35],  // solo winner at 35, 33 is 2nd, I am last -> neither
  ]) })!;
  assert.equal(d.firsts, 0);
  assert.equal(d.seconds, 1, "only the solo-winner event yields a 2nd");
});

test("a tied 1st suppresses 2nd even for a clear next-best score", () => {
  // Every event has a tied lead, so the season yields zero 2nds no matter how
  // close the runner-up was.
  const d = buildRewind({ golferId: 1, season: 2026, ...finishSeason([
    [35, 36, 36], [34, 37, 37], [30, 31, 31],
  ]) })!;
  assert.equal(d.firsts, 0);
  assert.equal(d.seconds, 0, "three tied-lead events => no 2nd place anywhere");
});

test("a tie for 2nd counts for everyone in it (behind a SOLO winner)", () => {
  const d = buildRewind({ golferId: 1, season: 2026, ...finishSeason([
    [32, 36, 32],  // solo winner at 36, I tie for 2nd -> 2nd
    [40, 31, 30],  // solo win -> 1st
    [33, 33, 33],  // three-way tie at the top -> 1st, NOT also a 2nd
  ]) })!;
  assert.equal(d.firsts, 2);
  assert.equal(d.seconds, 1);
  assert.ok(d.firsts + d.seconds <= d.rounds, "a round can never be both");
});

test("finishing last all season yields zeroes, not nulls", () => {
  const d = buildRewind({ golferId: 1, season: 2026, ...finishSeason([
    [20, 36, 33], [21, 35, 30], [22, 31, 29],
  ]) })!;
  assert.equal(d.firsts, 0);
  assert.equal(d.seconds, 0);
});

// ── the grind (vs the benchmark grinder) ─────────────────────────────────────

// Build a season where golfer 1 and the benchmark (golfer 2, "Errol") each
// play `rounds` rounds; `blowAt[gid]` lists the global hole indexes (0-based
// across the whole season) that score 0 points. Everything else scores 2.
function grindSeason(rounds: number, blowAt: Record<number, number[]>) {
  const GOLFERS_G = [
    { golfer_id: 1, first_name: "Test", last_name: "Golfer", is_guest: false, status: "Active" },
    { golfer_id: 2, first_name: GRIND_BENCHMARK_NAME, last_name: "Kaplan", is_guest: false, status: "Active" },
  ];
  const events: any[] = [], leaderboard: any[] = [], holeScores: any[] = [];
  for (let i = 0; i < rounds; i++) {
    events.push({ event_id: 100 + i, season: 2026, date: `2026-05-${String(i + 1).padStart(2, "0")}`,
      status: "Completed", course_name: COURSE });
  }
  [1, 2].forEach((gid) => {
    const blows = new Set(blowAt[gid] || []);
    for (let i = 0; i < rounds; i++) {
      const sid = gid * 1000 + i;
      leaderboard.push({ summary_id: sid, event_id: 100 + i, golfer_id: gid, season: 2026,
        entry_type: "Hole-by-Hole", total_stableford_points: 30, buy_in_paid: true, skins_paid: true });
      for (let h = 1; h <= 18; h++) {
        const globalIdx = i * 18 + (h - 1);
        holeScores.push({ summary_id: sid, hole_number: h, gross_score: 4, net_score: 4,
          stableford_points: blows.has(globalIdx) ? 0 : 2 });
      }
    }
  });
  return { golfers: GOLFERS_G, signups: [], courses: courses(), events, leaderboard, holeScores };
}

test("grind streak counts consecutive blow-up-free holes ACROSS rounds", () => {
  // 4 rounds = 72 holes. Me: one blow-up at index 10 -> best run is 72-11 = 61.
  // Benchmark: blow-up at index 30 -> best run is 72-31 = 41.
  const s = grindSeason(4, { 1: [10], 2: [30] });
  const d = buildRewind({ golferId: 1, season: 2026, ...s })!;
  const g = d.grind!;
  assert.equal(g.streak, 61, "the streak carries from one round into the next");
  assert.equal(g.benchmarkStreak, 41);
  assert.equal(g.beat, true);
  assert.equal(g.blowouts, 1);
  assert.equal(g.holes, 72);
  // Rates, not raw counts -- the two golfers play different hole totals.
  assert.ok(Math.abs(g.rate - 1 / 72) < 1e-9);
  assert.ok(Math.abs(g.benchmarkRate - 1 / 72) < 1e-9);
  assert.equal(g.benchmarkName, GRIND_BENCHMARK_NAME);
  assert.ok(rewindCards(d).includes("grind"));
});

test("THE BENCHMARK GOLFER NEVER SEES THIS CARD", () => {
  // You cannot out-grind yourself. This is the whole reason the card is gated.
  const s = grindSeason(4, { 1: [10], 2: [30] });
  const d = buildRewind({ golferId: 2, season: 2026, ...s })!;
  assert.equal(d.grind, null);
  assert.ok(!rewindCards(d).includes("grind"), "omitted from the benchmark's own rewind");
});

test("losing the grind comparison still shows the card", () => {
  // Me: blow-up at 60 -> best run 60. Benchmark: clean -> 72.
  const s = grindSeason(4, { 1: [60], 2: [] });
  const g = buildRewind({ golferId: 1, season: 2026, ...s })!.grind!;
  assert.equal(g.streak, 60);
  assert.equal(g.benchmarkStreak, 72);
  assert.equal(g.beat, false, "the card is a comparison, not a trophy -- it shows either way");
});

test("a hole with NO recorded score does not break the streak", () => {
  // A missing score is an absence of evidence; breaking on it would invent a
  // blow-up that never happened. (4 rounds so the result still clears the
  // MIN_GRIND_HOLES gate once a hole is removed.)
  const s = grindSeason(4, { 1: [], 2: [20] });
  // Drop one of golfer 1's hole rows entirely.
  s.holeScores = s.holeScores.filter(
    (h: any) => !(h.summary_id === 1000 + 1 && h.hole_number === 5),
  );
  const g = buildRewind({ golferId: 1, season: 2026, ...s })!.grind!;
  assert.equal(g.holes, 71, "the missing hole is not counted");
  assert.equal(g.streak, 71, "...and does not break the run either");
  assert.equal(g.blowouts, 0);
});

test("grind card is withheld when the member has too few holes", () => {
  // 3 rounds = 54 holes is the floor; 3 rounds minus a few holes is under it.
  // A short clean season could otherwise "beat" a full-season grinder on one
  // tidy round. (Rewind itself needs MIN_ROUNDS=3, so 3 is the thinnest
  // season that produces a result at all.)
  const s = grindSeason(3, { 1: [], 2: [5] });
  s.holeScores = s.holeScores.filter(
    (h: any) => !(h.summary_id === 1000 + 2 && h.hole_number >= 16),
  );
  const d = buildRewind({ golferId: 1, season: 2026, ...s })!;
  assert.equal(d.grind, null, "51 holes is under the comparison floor");
  assert.ok(!rewindCards(d).includes("grind"));

  // ...and exactly at the floor it DOES show.
  const full = buildRewind({ golferId: 1, season: 2026, ...grindSeason(3, { 1: [], 2: [5] }) })!;
  assert.equal(full.grind!.holes, 54);
  assert.ok(rewindCards(full).includes("grind"));
});

test("grind card is absent when the benchmark golfer is not in the league", () => {
  const s = grindSeason(4, { 1: [10], 2: [30] });
  const noBench = { ...s, golfers: [s.golfers[0]] };
  const d = buildRewind({ golferId: 1, season: 2026, ...noBench })!;
  assert.equal(d.grind, null, "no benchmark, no card -- never a card comparing you to nobody");
});

// ── dedupe ───────────────────────────────────────────────────────────────────

test("duplicate leaderboard rows cannot inflate the year", () => {
  const s = season([{ date: "2026-05-03", points: 30 }, { date: "2026-05-10", points: 31 }, { date: "2026-05-17", points: 29 }]);
  const dup = { ...s, leaderboard: [...s.leaderboard, { ...s.leaderboard[0], summary_id: 9999 }] };
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...dup })!;
  assert.equal(d.rounds, 3, "a double-fired insert must not become a 4th round");
  assert.equal(d.holesPlayed, 54);
});

// ── card assembly ────────────────────────────────────────────────────────────

test("cards drop cleanly for a thin season and always bookend", () => {
  const s = season([{ date: "2026-05-03", points: 30 }, { date: "2026-05-10", points: 34 }, { date: "2026-05-17", points: 29 }]);
  const d = buildRewind({ golferId: 1, season: 2026, ...base, ...s })!;
  const cards = rewindCards(d);
  assert.equal(cards[0], "intro");
  assert.equal(cards[cards.length - 1], "recap");
  assert.ok(!cards.includes("holes"), "no hole data -> no hole card");
  assert.ok(!cards.includes("skins"), "no skins -> no skins card");
  assert.ok(!cards.includes("partner"));
  // The always-present spine.
  ["intro", "overview", "months", "trend", "recap"].forEach((k) => assert.ok(cards.includes(k as any), k));
});
