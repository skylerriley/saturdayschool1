// Finance math for Admin > Finances > Funds (src/lib/finances.ts).
//
// Run with Node's built-in runner (no vitest in this repo; Node >=22 strips
// erasable TS syntax natively):
//
//   node --test tests/finances.test.ts
//
// Guards the invariants that would silently mis-state the league's money:
// per-season dues isolation (the reason season_dues replaced the old boolean),
// the balance formula, amounts-stored-positive with the sign carried by `kind`,
// roll-forward agreeing with the displayed balance, and -- most importantly --
// that CHARITY money can never enter the operating balance.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DUES_AMOUNT, duesAmount, duesCollectedFor, seasonBalance,
  financeSeasons, defaultDuesSeason, fundKindMeta,
} from "../src/lib/finances.ts";

const YEAR = new Date().getFullYear();

test("null amount_paid falls back to the league default", () => {
  assert.equal(duesAmount({ amount_paid: null }), DEFAULT_DUES_AMOUNT);
  assert.equal(duesAmount({ amount_paid: 150 }), 150);
  // A legitimate 0 (comped member) must NOT coerce to 300.
  assert.equal(duesAmount({ amount_paid: 0 }), 0);
});

test("dues are counted per season and only when paid", () => {
  const dues = [
    { golfer_id: 1, season: 2026, paid: true },
    { golfer_id: 2, season: 2026, paid: false },          // unpaid -> excluded
    { golfer_id: 3, season: 2026, paid: true, amount_paid: 150 },
    { golfer_id: 1, season: 2027, paid: true },            // other season
  ];
  assert.equal(duesCollectedFor(dues, 2026), 300 + 150);
  assert.equal(duesCollectedFor(dues, 2027), 300);
  assert.equal(duesCollectedFor(dues, 2025), 0);
});

test("toggling 2027 dues does not alter the 2026 answer", () => {
  const dues = [
    { golfer_id: 1, season: 2026, paid: true },
    { golfer_id: 1, season: 2027, paid: true },
  ];
  // The whole point of the per-season table: both years are true at once.
  assert.equal(duesCollectedFor(dues, 2026), 300);
  assert.equal(duesCollectedFor(dues, 2027), 300);
});

test("balance = carryover + dues + income - expenses - payouts", () => {
  const dues = [
    { golfer_id: 1, season: 2026, paid: true },
    { golfer_id: 2, season: 2026, paid: true },
  ];
  const funds = [
    { season: 2026, kind: "carryover", amount: 420 },
    { season: 2026, kind: "income",    amount: 150 },
    { season: 2026, kind: "expense",   amount: 680 },
    { season: 2026, kind: "payout",    amount: 200 },
    { season: 2025, kind: "expense",   amount: 9999 }, // other season, ignored
  ];
  const r = seasonBalance(dues, funds, 2026);
  assert.equal(r.dues, 600);
  assert.equal(r.moneyIn, 420 + 600 + 150);
  assert.equal(r.moneyOut, 680 + 200);
  assert.equal(r.balance, 420 + 600 + 150 - 680 - 200);
});

test("amounts are stored positive; kind carries the sign", () => {
  // Guards the invariant the DB check constraint enforces: an expense is a
  // POSITIVE amount with kind 'expense', never a negative amount.
  assert.equal(fundKindMeta("expense").sign, -1);
  assert.equal(fundKindMeta("payout").sign, -1);
  assert.equal(fundKindMeta("carryover").sign, 1);
  assert.equal(fundKindMeta("income").sign, 1);
  const r = seasonBalance([], [{ season: 2026, kind: "expense", amount: 100 }], 2026);
  assert.equal(r.balance, -100, "a positive expense amount must subtract");
});

test("roll-forward uses the same formula the view displays", () => {
  const dues = [{ golfer_id: 1, season: 2025, paid: true }];
  const funds = [{ season: 2025, kind: "expense", amount: 100 }];
  const prev = seasonBalance(dues, funds, 2025);
  assert.equal(prev.balance, 200);
  // Carrying that forward makes it 2026's opening balance verbatim.
  const next = seasonBalance(dues, [...funds, { season: 2026, kind: "carryover", amount: prev.balance }], 2026);
  assert.equal(next.carryover, 200);
  assert.equal(next.balance, 200);
});

test("charity money never enters the operating balance", () => {
  // Charity rows live in a different table entirely; prove that even if a
  // charity-shaped row were handed in, no kind matches it so it cannot land.
  const r = seasonBalance([], [
    { season: 2026, kind: "charity", amount: 5000 },
    { season: 2026, kind: "income",  amount: 100 },
  ], 2026);
  assert.equal(r.balance, 100, "an unrecognised kind must not be summed");
});

test("season list always offers next year for early payers", () => {
  const events = [{ season: 2025 }, { season: 2026 }];
  const seasons = financeSeasons(events, [], []);
  assert.ok(seasons.includes(YEAR + 1), "next year must be offered");
  assert.ok(seasons.includes(2025) && seasons.includes(2026));
  assert.deepEqual(seasons, [...seasons].sort((a, b) => b - a), "newest first");
});

test("season list surfaces a season known only from dues rows", () => {
  // The 2027 payment recorded in Dec 2026 must remain selectable afterwards.
  const seasons = financeSeasons([{ season: 2026 }], [{ season: 2099 }], []);
  assert.ok(seasons.includes(2099));
});

test("default season is the current year, not the forward slot", () => {
  const seasons = financeSeasons([{ season: 2025 }, { season: YEAR }], [], []);
  assert.equal(defaultDuesSeason(seasons), YEAR, "must not default to next year");
  assert.notEqual(defaultDuesSeason(seasons), YEAR + 1);
});

test("default season works when the league has played nothing yet", () => {
  const seasons = financeSeasons([], [], []);
  assert.equal(defaultDuesSeason(seasons), YEAR);
});
