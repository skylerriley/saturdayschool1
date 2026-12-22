// Roster <-> sign-up reconciliation (reconcileSignups in src/lib/golfMath.ts).
//
// Run with Node's built-in runner (no vitest in this repo; Node >=22 strips
// erasable TS syntax natively):
//
//   node --test tests/reconcileSignups.test.ts
//
// THE BUG THIS GUARDS: the sign-up page renders from event_signups rows, which
// EventCreator snapshots ONCE from the then-Active roster. A golfer activated
// after the season's events were built therefore had no row and was invisible
// on the sign-up page while appearing everywhere else in the app (analytics,
// odds, handicaps). Reported for "Jason Koonin", 2026-12-22.
//
// The asserts below are mostly about what reconcile must NOT do: invent a
// participant in a past event's historical field, or discard a real Yes/No.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileSignups } from "../src/lib/golfMath.ts";

const TODAY = "2026-07-11";
const FUTURE = "2026-07-18";
const PAST = "2026-07-04";

const member = (id: number, status = "Active") => ({
  golfer_id: id, first_name: `G${id}`, last_name: "X", is_guest: false, status,
});
const guest = (id: number) => ({ golfer_id: id, first_name: `Guest${id}`, last_name: "Y", is_guest: true, status: "Active" });
const event = (id: number, date: string, status = "Upcoming") => ({ event_id: id, date, status });
const row = (sid: number, ev: number, gid: number, over: any = {}) => ({
  signup_id: sid, event_id: ev, golfer_id: gid, attending: "Unconfirmed",
  assigned_tee_time: null, in_waiting_room: false, is_guest_entry: false,
  sponsor_golfer_id: null, ...over,
});

test("adds a missing row for a newly activated member on a future event", () => {
  const { add, removeIds } = reconcileSignups(
    [member(1), member(2)], [event(10, FUTURE)], [row(100, 10, 1)], TODAY,
  );
  assert.equal(add.length, 1);
  assert.equal(add[0].golfer_id, 2);
  assert.equal(add[0].event_id, 10);
  assert.equal(add[0].attending, "Unconfirmed");
  assert.equal(add[0].is_guest_entry, false);
  assert.deepEqual(removeIds, []);
});

test("adds to EVERY upcoming event, which is the January case", () => {
  const events = [event(10, FUTURE), event(11, "2026-07-25"), event(12, "2026-08-01")];
  const { add } = reconcileSignups([member(1)], events, [], TODAY);
  assert.equal(add.length, 3);
  assert.deepEqual(add.map((r: any) => r.event_id).sort(), [10, 11, 12]);
});

test("today counts as future — the round may not have been played yet", () => {
  const { add } = reconcileSignups([member(1)], [event(10, TODAY)], [], TODAY);
  assert.equal(add.length, 1);
});

// The single most important assert: a past event's field is a historical
// record, and adding a row would invent a participant in a round they missed.
test("never touches a past event", () => {
  const { add, removeIds } = reconcileSignups(
    [member(1), member(2, "Inactive")],
    [event(10, PAST)],
    [row(100, 10, 2)],
    TODAY,
  );
  assert.deepEqual(add, []);
  assert.deepEqual(removeIds, []);
});

test("never touches a Completed event even if dated in the future", () => {
  const { add } = reconcileSignups([member(1)], [event(10, FUTURE, "Completed")], [], TODAY);
  assert.deepEqual(add, []);
});

test("no-ops when the roster already matches (the common case)", () => {
  const { add, removeIds } = reconcileSignups(
    [member(1), member(2)], [event(10, FUTURE)], [row(100, 10, 1), row(101, 10, 2)], TODAY,
  );
  assert.deepEqual(add, []);
  assert.deepEqual(removeIds, []);
});

test("guests are never added — they are sponsored per event, not rostered", () => {
  const { add } = reconcileSignups([member(1), guest(90)], [event(10, FUTURE)], [], TODAY);
  assert.equal(add.length, 1);
  assert.equal(add[0].golfer_id, 1);
});

test("an existing guest_entry row does not satisfy a member's missing row", () => {
  // A guest row carrying a member's golfer_id must not mask the gap.
  const { add } = reconcileSignups(
    [member(1)], [event(10, FUTURE)], [row(100, 10, 1, { is_guest_entry: true })], TODAY,
  );
  assert.equal(add.length, 1);
  assert.equal(add[0].golfer_id, 1);
});

test("removes an inactive member's Unconfirmed row on a future event", () => {
  const { removeIds } = reconcileSignups(
    [member(1), member(2, "Inactive")], [event(10, FUTURE)], [row(100, 10, 1), row(101, 10, 2)], TODAY,
  );
  assert.deepEqual(removeIds, [101]);
});

// Destructive-and-unrecoverable guard: a Yes/No is a real statement about a
// real event. Reconcile leaves it for the admin.
test("never removes a row where the golfer answered Yes or No", () => {
  for (const answer of ["Yes", "No"]) {
    const { removeIds } = reconcileSignups(
      [member(2, "Inactive")], [event(10, FUTURE)], [row(101, 10, 2, { attending: answer })], TODAY,
    );
    assert.deepEqual(removeIds, [], `${answer} must survive`);
  }
});

test("never removes a golfer already slotted into a group or waiting room", () => {
  const slotted = reconcileSignups(
    [member(2, "Inactive")], [event(10, FUTURE)], [row(101, 10, 2, { assigned_tee_time: "08:10" })], TODAY,
  );
  assert.deepEqual(slotted.removeIds, []);
  const waiting = reconcileSignups(
    [member(2, "Inactive")], [event(10, FUTURE)], [row(102, 10, 2, { in_waiting_room: true })], TODAY,
  );
  assert.deepEqual(waiting.removeIds, []);
});

test("never removes a guest entry", () => {
  const { removeIds } = reconcileSignups(
    [member(1), guest(90)], [event(10, FUTURE)],
    [row(100, 10, 1), row(101, 10, 90, { is_guest_entry: true, sponsor_golfer_id: 1 })], TODAY,
  );
  assert.deepEqual(removeIds, []);
});

test("leaves an unknown golfer_id alone rather than assuming deactivation", () => {
  // A row for a golfer missing from the roster prop (mid-load, or deleted)
  // must not be read as "inactive".
  const { removeIds } = reconcileSignups([member(1)], [event(10, FUTURE)], [row(100, 10, 1), row(999, 10, 777)], TODAY);
  assert.deepEqual(removeIds, []);
});

test("ignores preview fixtures (negative ids) and in-flight rows (>1e12)", () => {
  const events = [event(-1, FUTURE), event(1e12 + 5, FUTURE), event(10, FUTURE)];
  const { add } = reconcileSignups([member(1)], events, [], TODAY);
  assert.equal(add.length, 1);
  assert.equal(add[0].event_id, 10);

  // A temp/preview signup row is never queued for deletion.
  const { removeIds } = reconcileSignups(
    [member(2, "Inactive")], [event(10, FUTURE)],
    [row(-5, 10, 2), row(1e12 + 9, 10, 2)], TODAY,
  );
  assert.deepEqual(removeIds, []);
});

test("date compare is lexical, so no UTC-midnight off-by-one west of GMT", () => {
  // new Date("2026-07-11") parses as UTC midnight -> Jul 10 local in the
  // league's PST, which would drop the day's own event from the heal.
  const { add } = reconcileSignups([member(1)], [event(10, "2026-01-01")], [], "2026-01-01");
  assert.equal(add.length, 1);
});

test("handles empty/missing inputs without throwing", () => {
  assert.deepEqual(reconcileSignups([], [], [], TODAY), { add: [], removeIds: [] });
  assert.deepEqual(reconcileSignups(null as any, null as any, null as any, TODAY), { add: [], removeIds: [] });
});
