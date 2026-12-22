// ============================================================
// GOLF SCORING / HANDICAP MATH
// Pure functions — extracted verbatim from App.tsx
// ============================================================

export function calcPlayingHandicap(hcp: number, slope: number, rating: number, par: number) {
  return Math.round(hcp * (slope / 113) + (rating - par));
}

export function calcHoleNetScore(gross: number, phcp: number, si: number, holes = 18) {
  if (!gross || isNaN(gross) || (!phcp && phcp !== 0)) return gross;
  const abs = Math.abs(phcp);
  const full = Math.floor(abs / holes);
  const remainder = abs % holes;
  let strokes = full;
  if (phcp >= 0) {
    if (si <= remainder) strokes += 1;           // extra stroke on hardest holes
  } else {
    if (si > holes - remainder) strokes += 1;    // plus-hcp: stroke back on easiest holes
  }
  return gross - Math.sign(phcp) * strokes;
}

export function calcStablefordPoints(net: number, par: number) {
  const d = net - par;
  if (d >= 2) return 0;
  // 2 pts at par, +1 for every stroke under. Uncapped above eagle so an
  // albatross (net -3) scores 5, net -4 scores 6, etc. — the old `d <= -2`
  // branch flattened everything better than an eagle to 4.
  return 2 - d;
}

export function calcHoleScores(grossScores: any[], phcp: number, course: any) {
  return grossScores.map((g, i) => {
    const gross = g && String(g).trim() != "" ? parseInt(String(g)) : null;
    if (!gross || isNaN(gross)) return { gross: null, net: null, points: null };
    const net = calcHoleNetScore(gross, phcp, course.hole_stroke_indices[i]);
    if (isNaN(net)) return { gross, net: null, points: null };
    return { gross, net, points: calcStablefordPoints(net, course.hole_pars[i]) };
  });
}

// Builds a map of how many times each pair of golfers has played together.
// Pass all historical signups (not just the current event).
// Returns: Record<"idA-idB", count> where idA < idB always.
export function buildPairingFrequencyMap(signups: { event_id: number; golfer_id: number; assigned_tee_time: string | null; attending: string }[]): Record<string, number> {
  // Group by event+tee_time to find who played together
  const groups: Record<string, number[]> = {};
  signups.forEach(s => {
    if (s.attending !== "Yes" || !s.assigned_tee_time) return;
    const key = `${s.event_id}::${s.assigned_tee_time}`;
    (groups[key] = groups[key] || []).push(s.golfer_id);
  });
  const freq: Record<string, number> = {};
  Object.values(groups).forEach(ids => {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = Math.min(ids[i], ids[j]);
        const b = Math.max(ids[i], ids[j]);
        const k = `${a}-${b}`;
        freq[k] = (freq[k] || 0) + 1;
      }
    }
  });
  return freq;
}

function pairKey(a: number, b: number) {
  return `${Math.min(a, b)}-${Math.max(a, b)}`;
}

// Packs seeds into GROUPS of at most maxPerGroup players, keeping every seed
// whole. Returns the groups themselves (not a flat pool) because the caller
// must honor these boundaries: flattening and re-slicing by an independently
// computed size is what split a sponsor from their guest (packed runs of
// 3/4/1 re-sliced into even 4s cuts straight through the pair).
// Order is preserved, so caller priority (early-tee seeds first) still holds.
function packSeeds(seedList: number[][], maxPerGroup = 4): number[][] {
  const groups: number[][] = [];
  let current: number[] = [];
  seedList.forEach(seed => {
    // A seed at/over the cap can't share a group — emit it alone. (Oversized
    // seeds are split by the cap enforcement in the caller, never dropped.)
    if (seed.length >= maxPerGroup) {
      if (current.length) { groups.push(current); current = []; }
      groups.push([...seed]);
      return;
    }
    if (current.length + seed.length > maxPerGroup) { groups.push(current); current = []; }
    current.push(...seed);
  });
  if (current.length) groups.push(current);
  return groups;
}

// Evens out group sizes WITHOUT splitting a seed, by moving whole trailing
// seed-chunks from over-full groups into under-full ones. packSeeds is greedy
// so it can leave a lone straggler (e.g. 4,4,1); that reads badly on a
// scorecard, and the old flat re-slice fixed it at the cost of breaking seeds.
function balanceGroups(groups: number[][], seedOf: Map<number, number>, maxPerGroup = 4): number[][] {
  const out = groups.map(g => [...g]);
  // Seed-aware chunks per group, so a move never separates seed-mates.
  const chunksOf = (g: number[]): number[][] => {
    const chunks: number[][] = [];
    g.forEach(id => {
      const s = seedOf.get(id);
      const last = chunks[chunks.length - 1];
      if (last && seedOf.get(last[0]) === s) last.push(id);
      else chunks.push([id]);
    });
    return chunks;
  };
  let moved = true;
  let guard = 0;
  while (moved && guard++ < 50) {
    moved = false;
    const sizes = out.map(g => g.length);
    const minIdx = sizes.indexOf(Math.min(...sizes));
    const maxIdx = sizes.indexOf(Math.max(...sizes));
    if (minIdx === maxIdx || sizes[maxIdx] - sizes[minIdx] < 2) break;
    const chunks = chunksOf(out[maxIdx]);
    // Move the smallest trailing chunk that fits and actually improves balance.
    for (let i = chunks.length - 1; i >= 0; i--) {
      const c = chunks[i];
      if (out[minIdx].length + c.length > maxPerGroup) continue;
      if (sizes[maxIdx] - c.length < sizes[minIdx] + c.length - 1) continue;
      out[maxIdx] = out[maxIdx].filter(id => !c.includes(id));
      out[minIdx].push(...c);
      moved = true;
      break;
    }
  }
  return out;
}

// Score a candidate group assignment: sum of pairing frequencies for all pairs in the group.
// Lower = less repeated, which is what we want.
function groupRepeatScore(group: number[], freq: Record<string, number>): number {
  let score = 0;
  for (let i = 0; i < group.length; i++) {
    for (let j = i + 1; j < group.length; j++) {
      score += freq[pairKey(group[i], group[j])] || 0;
    }
  }
  return score;
}

// A guest is glued to their sponsor's group for their first few rounds (so a
// newcomer always has their host in the group), then "graduates" to being paired
// like any other player. Keeps the pairings fresh once a guest is a regular.
export const GUEST_GRADUATION_ROUNDS = 4;

// Counts how many rounds each guest has actually PLAYED, from the same signup
// history the frequency map is built from. "Played" = attending Yes with a tee
// time assigned, which is what buildPairingFrequencyMap also treats as a round.
// Pass historical signups (exclude the event being paired) plus the events list
// so the count can be scoped to a single season.
export function buildGuestRoundCounts(
  signups: { event_id: number; golfer_id: number; assigned_tee_time: string | null; attending: string }[],
  events?: { event_id: number; date: string }[],
  seasonYear?: number
): Record<number, number> {
  let rows = signups;
  if (seasonYear != null && events) {
    // Year is read off the "YYYY-MM-DD" string, NOT via new Date(...).
    // getFullYear(): a date-only string parses as UTC midnight, so in a
    // western timezone `new Date("2026-01-01").getFullYear()` is 2025 — a
    // January event would be dropped from its own season.
    const inSeason = new Set(
      events.filter(e => e.date && parseInt(String(e.date).slice(0, 4), 10) === seasonYear).map(e => e.event_id)
    );
    rows = rows.filter(s => inSeason.has(s.event_id));
  }
  // De-dupe per golfer+event — a golfer can only play an event once, and a
  // duplicated signup row shouldn't inflate the count past the threshold.
  const seen = new Set<string>();
  const counts: Record<number, number> = {};
  rows.forEach(s => {
    if (s.attending !== "Yes" || !s.assigned_tee_time) return;
    const k = `${s.golfer_id}::${s.event_id}`;
    if (seen.has(k)) return;
    seen.add(k);
    counts[s.golfer_id] = (counts[s.golfer_id] || 0) + 1;
  });
  return counts;
}

export function runPairingEngine(
  attendees: { golfer_id: number; sponsor_golfer_id: number | null; early_tee_request?: boolean }[],
  teeTimes: string[],
  priorPairings?: Record<string, number>,
  guestRoundCounts?: Record<string, number> | Record<number, number>,
  graduationRounds: number = GUEST_GRADUATION_ROUNDS
) {
  const freq = priorPairings || {};
  const rounds = guestRoundCounts || {};
  const attendingIds = new Set(attendees.map(a => a.golfer_id));
  const sponsorMap: Record<number, number[]> = {};
  const soloIds: number[] = [];
  const earlySet = new Set(attendees.filter(a => a.early_tee_request).map(a => a.golfer_id));
  attendees.forEach(a => {
    // A guest sticks with their sponsor only while BOTH are true:
    //   • the sponsor is actually playing this event (a guest whose sponsor is
    //     Out must still be paired — previously their seed was keyed on an
    //     absent sponsor id and silently dropped from the field entirely), and
    //   • the guest hasn't yet graduated (< graduationRounds rounds played).
    // Otherwise they enter the pool as their own seed and get paired normally.
    const played = (rounds as any)[a.golfer_id] || 0;
    const glued =
      a.sponsor_golfer_id != null &&
      attendingIds.has(a.sponsor_golfer_id) &&
      played < graduationRounds;
    if (glued) {
      (sponsorMap[a.sponsor_golfer_id as number] = sponsorMap[a.sponsor_golfer_id as number] || []).push(a.golfer_id);
    } else {
      soloIds.push(a.golfer_id);
    }
  });
  const seeds = soloIds.map(id => [id, ...(sponsorMap[id] || [])]);

  // SAFETY NET: every attendee must appear in exactly one seed. A glued guest
  // whose sponsor is themselves glued to someone else (guest-of-a-guest) would
  // land in sponsorMap under a key that is never a solo seed, so its players
  // would silently vanish from the field — the same defect class as the
  // sponsor-is-Out bug above. Anyone not placed by the pass above is appended
  // as their own seed rather than dropped.
  const placed = new Set(seeds.flat());
  attendees.forEach(a => {
    if (!placed.has(a.golfer_id)) {
      placed.add(a.golfer_id);
      seeds.push([a.golfer_id]);
    }
  });

  // Seed membership, so the balancing pass below can avoid splitting a seed.
  const seedOf = new Map<number, number>();
  seeds.forEach((seed, i) => seed.forEach(id => seedOf.set(id, i)));

  // If we have history, use a greedy variety-maximizing sort instead of pure random.
  // We assign seeds one at a time, always picking the next seed that minimizes repeat
  // pairings with whoever is already in the current group-in-progress.
  // packedGroups carries SEED-ALIGNED group boundaries end to end — a flat pool
  // can't, because any later re-slice may cut through a sponsor+guest seed.
  let packedGroups: number[][];
  if (Object.keys(freq).length > 0) {
    // Partition seeds by early-tee status BEFORE greedy grouping, so early requesters
    // always land in the frontmost groups regardless of how many there are.
    const earlySeeds = seeds.filter(seed => seed.some(id => earlySet.has(id)));
    const otherSeeds = seeds.filter(seed => !seed.some(id => earlySet.has(id)));

    const greedyOrder = (seedList: number[][]): number[][] => {
      const remaining = [...seedList];
      const ordered: number[][] = [];
      // Group size is measured in PLAYERS — a seed can span several players
      // (sponsor + guests), so sizing by seed count overfilled groups.
      const totalPlayers = seedList.flat().length;
      if (totalPlayers === 0) return [];
      const G = Math.max(1, Math.ceil(totalPlayers / 4));
      const groupSize = Math.ceil(totalPlayers / G); // players per group, ≤ 4

      while (remaining.length > 0) {
        const currentGroup: number[] = [];
        // Start the group with the seed carrying the highest total repeat score
        // (most "overdue" to move) so frequent flyers get separated first
        let worstIdx = 0, worstScore = -1;
        remaining.forEach((seed, i) => {
          const s = seed.reduce((acc, id) => {
            return acc + Object.entries(freq).filter(([k]) => k.startsWith(`${id}-`) || k.endsWith(`-${id}`)).reduce((sum, [, v]) => sum + v, 0);
          }, 0);
          if (s > worstScore) { worstScore = s; worstIdx = i; }
        });
        currentGroup.push(...remaining.splice(worstIdx, 1)[0]);

        // Fill with the seeds that add the fewest repeat pairings — but only
        // seeds that FIT: spilling a multi-player seed past groupSize is how
        // 5-7 player groups used to appear.
        while (remaining.length > 0 && currentGroup.length < groupSize) {
          const space = groupSize - currentGroup.length;
          let bestIdx = -1, bestScore = Infinity;
          remaining.forEach((seed, i) => {
            if (seed.length > space) return;
            const score = groupRepeatScore([...currentGroup, ...seed], freq);
            if (score < bestScore) { bestScore = score; bestIdx = i; }
          });
          if (bestIdx === -1) break; // nothing fits — close the group
          currentGroup.push(...remaining.splice(bestIdx, 1)[0]);
        }
        ordered.push(currentGroup);
      }
      return ordered;
    };

    // greedyOrder already groups by repeat-minimization; re-pack those groups as
    // whole units so the early/other concatenation can't straddle a boundary.
    packedGroups = packSeeds([...greedyOrder(earlySeeds), ...greedyOrder(otherSeeds)]);
  } else {
    // No history: random shuffle, then pack seeds into groups.
    const shuffled = [...seeds].sort(() => Math.random() - 0.5);
    const earlyFirst = shuffled.sort((a, b) => {
      const aEarly = a.some(id => earlySet.has(id)) ? 0 : 1;
      const bEarly = b.some(id => earlySet.has(id)) ? 0 : 1;
      return aEarly - bEarly;
    });
    packedGroups = packSeeds(earlyFirst);
  }
  packedGroups = balanceGroups(packedGroups, seedOf);
  // Smallest groups first (earliest tee times) — preserved from the previous
  // flat-slice behavior. Stable sort keeps early-tee seeds ahead of their peers
  // within a size, and any group holding an early requester is pinned to the
  // front so the early-tee promise still outranks the size preference.
  packedGroups = packedGroups
    .map((players, i) => ({ players, i, early: players.some(id => earlySet.has(id)) }))
    .sort((a, b) => (a.early === b.early ? (a.players.length - b.players.length || a.i - b.i) : a.early ? -1 : 1))
    .map(x => x.players);

  // Groups are keyed by tee time downstream (assigned_tee_time IS the group),
  // so a hard capacity of 4 players per tee time applies. Anyone beyond
  // capacity comes back in a trailing { teeTime: null } group — the caller
  // sends them to the waiting room. Capping the group COUNT instead (the old
  // behavior) silently produced 5-7 player groups when tee times ran short,
  // and those mega-groups then poisoned the pairing-frequency history.
  // Each packed group takes one tee time, in order. Groups beyond the available
  // tee times overflow to the waiting room WHOLE, so a sponsor+guest seed is
  // never torn apart by the capacity cut either.
  const maxGroups = teeTimes.length || Math.max(1, packedGroups.length);
  const groups = packedGroups.slice(0, maxGroups);
  const overflowPlayers = packedGroups.slice(maxGroups).flat();
  // Belt-and-braces: a single seed bigger than 4 players (a sponsor bringing
  // 4+ guests) is the one case that can't be honored intact — trim to the cap
  // and send the remainder to the waiting room rather than tee off a 5-ball.
  const trimmed = groups.map(g => {
    if (g.length <= 4) return g;
    overflowPlayers.push(...g.slice(4));
    return g.slice(0, 4);
  });
  const result: { teeTime: string | null; players: number[] }[] = trimmed
    .filter(players => players.length > 0)
    .map((players, i) => ({ teeTime: teeTimes[i] || teeTimes[teeTimes.length - 1] || null, players }));
  if (overflowPlayers.length) result.push({ teeTime: null, players: overflowPlayers });
  return result;
}

// --- ROSTER / SIGN-UP RECONCILIATION -------------------------------------
//
// The sign-up page renders from event_signups rows, not from the roster, and
// those rows are snapshotted ONCE per event by EventCreator from whoever was
// status "Active" at creation time. So activating a golfer AFTER an event
// exists never gives them a row, and they are invisible on (and cannot RSVP
// to) that event even though they show up everywhere else in the app. The
// mirror case is a golfer deactivated after creation, who keeps their rows.
//
// This happens almost exclusively in January, when a new member joins: if the
// admin activates them BEFORE building the season's calendar the snapshot
// already covers them and nothing is wrong; it only breaks in the reverse
// order. Hence a reconcile rather than a fix at the activate button — it
// repairs both orders, and any past January that already drifted.
//
// FUTURE EVENTS ONLY. A past event's field is a historical record: an absent
// row there means they genuinely weren't in the field, and adding one would
// invent a participant. Today counts as future (the round may not have been
// played yet).
export function reconcileSignupsForEvent_isFuture(eventDate: string, today: string): boolean {
  // Both are "YYYY-MM-DD" in local time, so a lexical compare is a date
  // compare — and avoids Date parsing "YYYY-MM-DD" as UTC midnight, which
  // shifts the day backwards in every timezone west of Greenwich.
  return !!eventDate && eventDate >= today;
}

// Diffs the Active roster against the signup rows of upcoming events and
// returns the rows to add and the signup_ids to remove. PURE — the caller
// performs the writes.
//
// Deletes are deliberately limited to "Unconfirmed": a deactivated golfer who
// already answered Yes or No made a real statement about a real event, and
// discarding it is both destructive and unrecoverable. Those rows are left for
// the admin to handle by hand.
export function reconcileSignups(
  golfers: any[],
  events: any[],
  signups: any[],
  today: string,
): { add: any[]; removeIds: number[] } {
  const activeIds = new Set(
    (golfers || []).filter((g: any) => !g.is_guest && g.status === "Active").map((g: any) => g.golfer_id),
  );
  // A golfer must be a known non-guest to be removable; an unknown golfer_id is
  // left alone rather than treated as deactivated.
  const knownMemberIds = new Set(
    (golfers || []).filter((g: any) => !g.is_guest).map((g: any) => g.golfer_id),
  );

  const add: any[] = [];
  const removeIds: number[] = [];

  for (const ev of events || []) {
    // Preview-mode fixtures (negative ids) and events still mid-insert (temp
    // ids > 1e12) have nothing persistable to reconcile.
    if (!(ev.event_id > 0) || ev.event_id > 1e12) continue;
    if (ev.status === "Completed") continue;
    if (!reconcileSignupsForEvent_isFuture(ev.date, today)) continue;

    const rows = (signups || []).filter((s: any) => s.event_id === ev.event_id);
    const present = new Set(rows.filter((s: any) => !s.is_guest_entry).map((s: any) => s.golfer_id));

    for (const gid of activeIds) {
      if (!present.has(gid)) {
        add.push({
          event_id: ev.event_id,
          golfer_id: gid,
          attending: "Unconfirmed",
          assigned_tee_time: null,
          tee_box_course_id: null,
          playing_handicap: null,
          is_guest_entry: false,
          sponsor_golfer_id: null,
        });
      }
    }

    for (const s of rows) {
      if (s.is_guest_entry) continue;
      if (!(s.signup_id > 0) || s.signup_id > 1e12) continue;
      if (activeIds.has(s.golfer_id)) continue;
      if (!knownMemberIds.has(s.golfer_id)) continue;
      if (s.attending !== "Unconfirmed") continue;
      // Never pull someone already slotted into a group — that's a pairing
      // change, not a roster cleanup.
      if (s.assigned_tee_time || s.in_waiting_room) continue;
      removeIds.push(s.signup_id);
    }
  }

  return { add, removeIds };
}

// Assigns a late-add to the LATEST tee time with an open slot (max 4 per
// group), keeping early groups intact and filling from the back for pace of
// play. Returns null when every group is full → waiting room.
// (The old version preferred the MOST-FULL group anywhere, which contradicted
// this intent and could stuff a late-add into the first group out.)
export function assignLateAdd(eventSignups: any[], teeTimes: string[]): string | null {
  if (!teeTimes.length) return null;
  const MAX = 4;
  const counts: Record<string, number> = {};
  teeTimes.forEach(t => { counts[t] = 0; });
  eventSignups.filter((s: any) => s.attending === "Yes" && s.assigned_tee_time && !s.in_waiting_room)
    .forEach((s: any) => { if (counts[s.assigned_tee_time] !== undefined) counts[s.assigned_tee_time]++; });
  // "HH:MM" strings sort chronologically — walk from the last tee time back
  const sorted = [...teeTimes].sort();
  for (let i = sorted.length - 1; i >= 0; i--) {
    if ((counts[sorted[i]] ?? 0) < MAX) return sorted[i];
  }
  return null;
}
