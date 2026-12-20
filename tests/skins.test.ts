// Season skins aggregation for Analytics > Overview (src/lib/skins.ts).
//
//   node --test tests/skins.test.ts
//
// The per-event rules are long-settled; what is new (and easy to get wrong) is
// the SEASON rollup, so these guard the aggregation's judgement calls:
// eligibility skipping whole events, the average's denominator being
// skins-PAID rounds rather than rounds played, and ties not double-counting.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SKIN_VALUE, computeSkinWinners, computeSkinValue, computeSkinPayouts,
  computeSeasonSkins, type SeasonSkinsEvent,
} from "../src/lib/skins.ts";

// Build an event where each golfer's points-per-hole come from an array.
// `pts[i][h]` = golfer i's Stableford points on hole h+1.
function ev(pts: (number | null)[][], opts: { paid?: boolean[]; totalOnly?: number[] } = {}): SeasonSkinsEvent {
  const entries = pts.map((_, i) => ({
    golfer_id: i + 1,
    summary_id: 100 + i,
    skins_paid: opts.paid ? opts.paid[i] : true,
    entry_type: opts.totalOnly?.includes(i + 1) ? "Total Only" : "Hole-by-Hole",
  }));
  const holeScores = pts.flatMap((row, i) =>
    row.map((p, h) => ({ summary_id: 100 + i, hole_number: h + 1, stableford_points: p })));
  return { entries, holeScores };
}

// ── per-hole rule (regression floor for the shared calc) ─────────────────────

test("sole points leader takes the hole; a tie pays nobody", () => {
  const w = computeSkinWinners([
    { golferId: 1, hole: 1, points: 3 }, { golferId: 2, hole: 1, points: 2 },
    { golferId: 1, hole: 2, points: 2 }, { golferId: 2, hole: 2, points: 2 },
  ]);
  assert.equal(w[1], 1);
  assert.equal(w[2], undefined, "tied hole must carry no winner");
});

test("per-skin value is pot / total skins, and payouts sum to the pot", () => {
  assert.equal(computeSkinValue(10, 4), (10 * SKIN_VALUE) / 4);
  assert.equal(computeSkinValue(10, 0), 0, "no skins won => no value, not a divide-by-zero");
  const scores = [
    { golferId: 1, hole: 1, points: 3 }, { golferId: 2, hole: 1, points: 2 },
    { golferId: 1, hole: 2, points: 2 }, { golferId: 2, hole: 2, points: 3 },
  ];
  const payouts = computeSkinPayouts(scores, 2);
  const total = Object.values(payouts).reduce((a, b) => a + b, 0);
  assert.equal(total, 2 * SKIN_VALUE);
});

// ── season rollup ────────────────────────────────────────────────────────────

test("skins and entries accumulate across events", () => {
  // Two events, two golfers. G1 wins hole 1 both times; G2 wins hole 2 both times.
  const e = ev([[3, 2], [2, 3]]);
  const rows = computeSeasonSkins([e, e]);
  assert.equal(rows[1].skins, 2);
  assert.equal(rows[2].skins, 2);
  assert.equal(rows[1].entries, 2);
  assert.equal(rows[1].avg, 1);
});

test("a Total Only entry disqualifies the WHOLE event -- no skins, no entry", () => {
  // Same shape as above, but golfer 2 submitted a total. The hole-level winner
  // is unknowable, so the event must not contribute to anyone's numerator OR
  // denominator (counting G1's "wins" would award skins the league never paid).
  const rows = computeSeasonSkins([ev([[3, 2], [2, 3]], { totalOnly: [2] })]);
  assert.deepEqual(rows, {}, "ineligible event must contribute nothing at all");
});

test("the average's denominator is skins-PAID rounds, not rounds played", () => {
  // G1 pays into skins in event 1 only; G2 pays in both. G1 wins hole 1 of
  // event 1. G1's average must be 1/1, not 1/2 -- they had no chance to win a
  // skin in the round they sat out of the pot.
  const paidBoth = ev([[3, 2], [2, 3]]);
  const g1Out = ev([[3, 2], [2, 3]], { paid: [false, true] });
  const rows = computeSeasonSkins([paidBoth, g1Out]);
  assert.equal(rows[1].entries, 1);
  assert.equal(rows[1].skins, 1);
  assert.equal(rows[1].avg, 1);
  assert.equal(rows[2].entries, 2, "G2 paid into both pots");
});

test("a round with no scores yet does not dilute the average", () => {
  // An in-progress/unscored round would otherwise bank a guaranteed zero
  // against every entrant.
  const scored = ev([[3, 2], [2, 3]]);
  const unscored: SeasonSkinsEvent = { entries: ev([[null], [null]]).entries, holeScores: [] };
  const rows = computeSeasonSkins([scored, unscored]);
  assert.equal(rows[1].entries, 1);
  assert.equal(rows[1].avg, 1);
});

test("null-point holes are ignored rather than treated as zero", () => {
  // G2's hole 2 was never entered. G1 is then the sole leader there by default,
  // which is correct -- but hole 3, where BOTH are null, awards nothing.
  const rows = computeSeasonSkins([ev([[3, 1, null], [2, null, null]])]);
  assert.equal(rows[1].skins, 2, "holes 1 and 2");
  assert.equal(rows[2].skins, 0, "G2 won nothing but still paid in");
});

test("a golfer paying in but winning nothing still counts as an entry", () => {
  // The zero-skin denominator is the whole point: it is what makes the average
  // a rate rather than a highlight reel.
  const rows = computeSeasonSkins([ev([[3, 3], [2, 2]])]);
  assert.equal(rows[2].entries, 1);
  assert.equal(rows[2].skins, 0);
  assert.equal(rows[2].avg, 0);
});

test("total skins never exceed holes played", () => {
  const rows = computeSeasonSkins([ev([[3, 2, 4], [2, 3, 1], [1, 1, 1]])]);
  const total = Object.values(rows).reduce((s, r) => s + r.skins, 0);
  assert.ok(total <= 3, `awarded ${total} skins over 3 holes`);
});

test("an event where nobody paid into skins is skipped", () => {
  const rows = computeSeasonSkins([ev([[3, 2], [2, 3]], { paid: [false, false] })]);
  assert.deepEqual(rows, {});
});

test("empty input yields no rows", () => {
  assert.deepEqual(computeSeasonSkins([]), {});
  assert.deepEqual(computeSeasonSkins([{ entries: [], holeScores: [] }]), {});
});
