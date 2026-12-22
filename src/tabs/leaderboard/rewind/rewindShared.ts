// Rewind availability + per-member local state. Non-component exports live
// here so react-refresh stays happy (same split as highlightsShared.ts).
import { rewindWindow, REWIND_FIRST_SEASON } from "../../../lib/rewind";

export { rewindWindow, REWIND_FIRST_SEASON };

// localStorage keys, scoped per member+season so switching profiles (Settings >
// Your Profile) or a new year starts clean.
const seenKey = (gid: number, season: number) => `ss_rewind_seen_${season}_${gid}`;
const doneKey = (gid: number, season: number) => `ss_rewind_done_${season}_${gid}`;

// "Seen" = the first-run prompt has been answered either way (Yes or Not now).
// It never comes back as a modal after this; the banner carries it instead.
export function rewindPromptSeen(gid: number, season: number): boolean {
  try { return localStorage.getItem(seenKey(gid, season)) === "1"; } catch { return false; }
}
export function markRewindPromptSeen(gid: number, season: number) {
  try { localStorage.setItem(seenKey(gid, season), "1"); } catch (_: any) {}
}

// "Done" = they reached the final card. Per the spec this retires the
// leaderboard banner; Settings > Profile keeps its entry permanently so the
// rewind is still reachable all window long.
export function rewindCompleted(gid: number, season: number): boolean {
  try { return localStorage.getItem(doneKey(gid, season)) === "1"; } catch { return false; }
}
export function markRewindCompleted(gid: number, season: number) {
  try { localStorage.setItem(doneKey(gid, season), "1"); } catch (_: any) {}
}

// Should the leaderboard show the Rewind banner (and therefore SUPPRESS the
// sign-up alert banner)? Only inside the window, for an identified member who
// has answered the prompt but not finished the reel.
export function showRewindBanner(gid: number | null | undefined, now: Date = new Date()): boolean {
  if (gid == null) return false;
  const { open, season } = rewindWindow(now);
  if (!open || season < REWIND_FIRST_SEASON) return false;
  return rewindPromptSeen(gid, season) && !rewindCompleted(gid, season);
}

// Settings > Profile keeps its banner for the whole window, finished or not.
export function showRewindProfileEntry(gid: number | null | undefined, now: Date = new Date()): boolean {
  if (gid == null) return false;
  const { open, season } = rewindWindow(now);
  return open && season >= REWIND_FIRST_SEASON;
}
