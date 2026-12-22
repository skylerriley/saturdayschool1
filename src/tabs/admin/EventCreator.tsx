import { useState, useRef, useEffect } from "react";
import { scrollMainTop, scrollMainToEl, formatDate, uniqueCourseNames } from "../../lib/formatters";
import { GlassPicker } from "../../components/common";
import { SUPABASE_URL, SUPABASE_KEY, supabase, reportWriteError } from "../../lib/supabaseClient";
import { reconcileSignups } from "../../lib/golfMath";

// Admins can regenerate the AI recap once per event, within 24h of the round
// date — for cases where players were added/removed after the round was
// finalized. The single-use limit is tracked client-side in localStorage.
const RECAP_WINDOW_MS = 24 * 60 * 60 * 1000;
const recapResentKey = (evId: number) => `ss_recap_resent_${evId}`;

// Events finished more than 8 weeks ago are frozen — the season record is
// settled by then and an accidental date/course edit would silently rewrite
// past results (leaderboard rows key off the event).
const EDIT_LOCK_MS = 8 * 7 * 24 * 60 * 60 * 1000;
const isEditLocked = (ev: any) =>
  ev.status === "Completed" && Date.now() - new Date(ev.date).getTime() > EDIT_LOCK_MS;

// A Completed event is never deletable directly — it carries leaderboard rows
// that feed season stats. Removing one is a two-step act: Reopen it (offered
// only within 7 days of the round, see the Reopen button) which flips it to
// In-Progress, then delete. Opening the edit form must NOT widen this.
const canDeleteEvent = (ev: any) => ev.status !== "Completed" && !isEditLocked(ev);

export function EventCreator({ courses, events, setEvents, signups, setSignups, leaderboard, setLeaderboard, golfers, showSuccess }: any) {
  const formTopRef = useRef<HTMLDivElement>(null);
  const [date, setDate] = useState("");
  const [courseName, setCourseName] = useState("");
  const [teeTimes, setTeeTimes] = useState("09:10\n09:20\n09:30");
  const [season, setSeason] = useState(new Date().getFullYear());
  const [editId, setEditId] = useState<number | null>(null);
  const courseNames = uniqueCourseNames(courses);

  const resetForm = () => { setDate(""); setCourseName(""); setTeeTimes("08:00\n08:10\n08:20\n08:30"); setSeason(new Date().getFullYear()); setEditId(null); };

  const editingEvent = editId === null ? null : events.find((e: any) => e.event_id === editId);

  // SELF-HEAL: the sign-up page renders from event_signups rows, which are
  // snapshotted once at event creation from the then-Active roster — so a
  // golfer activated AFTER the season's events were built has no row and is
  // invisible on the sign-up page (and a deactivated one lingers). Opening
  // this page reconciles the Active roster against every upcoming event.
  // See reconcileSignups() in lib/golfMath.ts for the rules (future events
  // only; deletes limited to Unconfirmed).
  //
  // Silent by design — the admin asked for no feedback on a heal that is
  // restoring the state they already expressed via the roster. Failures still
  // surface through reportWriteError's toast.
  //
  // Runs once per mount, not on every signups change: the inserts below update
  // `signups`, which would re-run the effect, and a row the server hasn't
  // acknowledged yet would look missing again and be inserted twice. The
  // (event_id, golfer_id) upsert conflict target makes a duplicate harmless,
  // but the guard keeps it from happening at all.
  const healedRef = useRef(false);
  useEffect(() => {
    if (healedRef.current) return;
    if (!golfers?.length || !events?.length) return; // initial load not in yet
    healedRef.current = true;

    const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local
    const { add, removeIds } = reconcileSignups(golfers, events, signups, today);
    if (!add.length && !removeIds.length) return;

    if (add.length) {
      // Temp ids keep the optimistic rows keyable until the real ones land,
      // matching the convention elsewhere (>1e12 = not yet persisted).
      const optimistic = add.map((r: any, i: number) => ({ ...r, signup_id: Date.now() + i + 1 }));
      setSignups((p: any) => [...p, ...optimistic]);
      supabase.from("event_signups").upsert(add, "event_id,golfer_id")
        .then((inserted: any[]) => {
          if (!inserted?.length) return;
          // Swap temp ids for real ones, matching on (event_id, golfer_id) —
          // the upsert's conflict target and the only stable key here.
          setSignups((p: any) => p.map((s: any) => {
            if (!(s.signup_id > 1e12)) return s;
            const hit = inserted.find((r: any) => r.event_id === s.event_id && r.golfer_id === s.golfer_id);
            return hit?.signup_id ? { ...s, signup_id: hit.signup_id } : s;
          }));
        })
        .catch((e: any) => {
          // Roll the optimistic rows back so the UI doesn't promise a sign-up
          // slot the server never created.
          setSignups((p: any) => p.filter((s: any) => !optimistic.some((o: any) => o.signup_id === s.signup_id)));
          reportWriteError("Roster sync")(e);
        });
    }

    if (removeIds.length) {
      setSignups((p: any) => p.filter((s: any) => !removeIds.includes(s.signup_id)));
      // No bulk delete on the wrapper — one call per row, same pattern as
      // RSVPTab's removeGuest.
      removeIds.forEach(id =>
        supabase.from("event_signups").delete({ signup_id: id }).catch(reportWriteError("Roster sync")),
      );
    }
  }, [golfers, events, signups, setSignups]);

  const startEdit = (ev: any) => {
    if (isEditLocked(ev)) return;
    setEditId(ev.event_id); setDate(ev.date); setCourseName(ev.course_name);
    setTeeTimes(ev.tee_times.join("\n")); setSeason(ev.season);
    setTimeout(() => scrollMainToEl(formTopRef.current), 50);
  };

  const handleSave = () => {
    if (!date || !courseName) return;
    const tts = teeTimes.split("\n").map((t: string) => t.trim()).filter(Boolean);
    if (editId !== null) {
      if (editingEvent && isEditLocked(editingEvent)) { showSuccess("This event is locked — finished more than 8 weeks ago."); resetForm(); return; }
      setEvents((p: any) => p.map((e: any) => e.event_id === editId ? { ...e, date, course_name: courseName, tee_times: tts, season } : e));
      showSuccess(`Event updated: ${formatDate(date)}`);
    } else {
      const newId = Date.now();
      setEvents((p: any) => [...p, { event_id: newId, season, date, course_name: courseName, tee_times: tts, status: "Upcoming" }]);
      const activeGs = golfers.filter((g: any) => !g.is_guest && g.status === "Active");
      setSignups((p: any) => [...p, ...activeGs.map((g: any, i: number) => ({ signup_id: Date.now() + i + 1, event_id: newId, golfer_id: g.golfer_id, attending: "Unconfirmed", assigned_tee_time: null, tee_box_course_id: null, playing_handicap: null, is_guest_entry: false, sponsor_golfer_id: null }))]);
      showSuccess(`Event created: ${formatDate(date)}`);
    }
    resetForm();
    setTimeout(() => scrollMainTop(), 50);
  };

  const deleteEvent = (evId: number, evDate: string) => {
    // An In-Progress event can already have leaderboard rows — leaving them
    // behind orphans them into season stats, so they're deleted along with
    // the event (the DB cascades their hole_scores).
    const scoreRows = (leaderboard || []).filter((r: any) => r.event_id === evId);
    const scoreNote = scoreRows.length ? ` ${scoreRows.length} recorded score${scoreRows.length > 1 ? "s" : ""} for this event will also be deleted.` : "";
    if (!window.confirm(`Delete event on ${formatDate(evDate)}?${scoreNote} This cannot be undone.`)) return;
    setEvents((p: any) => p.filter((e: any) => e.event_id !== evId));
    setSignups((p: any) => p.filter((s: any) => s.event_id !== evId));
    if (scoreRows.length && setLeaderboard) setLeaderboard((p: any) => p.filter((r: any) => r.event_id !== evId));
    showSuccess("Event deleted");
    setTimeout(() => scrollMainTop(), 50);
  };

  const reopenEvent = (evId: number, evDate: string) => {
    if (!window.confirm(`Reopen "${formatDate(evDate)}" as In-Progress?`)) return;
    setEvents((p: any) => p.map((e: any) => e.event_id === evId ? { ...e, status: "In-Progress" } : e));
    showSuccess("Event reopened");
  };

  // Track which events have already used their one-time recap regeneration so
  // the button disables immediately (re-render), not just on next mount.
  const [recapResent, setRecapResent] = useState<Record<number, boolean>>({});
  const [recapRunning, setRecapRunning] = useState<number | null>(null);

  const regenerateRecap = async (evId: number, evDate: string) => {
    if (recapRunning !== null) return;
    if (typeof localStorage !== "undefined" && localStorage.getItem(recapResentKey(evId))) {
      showSuccess("Recap already regenerated once for this event.");
      return;
    }
    if (!window.confirm(`Regenerate the AI recap for "${formatDate(evDate)}"? This can only be done once, and rewrites the existing recap. Use it if players were added or removed after the round was finalized.`)) return;
    setRecapRunning(evId);
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/generate-event-recap`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + SUPABASE_KEY },
        body: JSON.stringify({ event_id: evId, force: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        showSuccess(`Recap failed: ${data.error || res.status}`);
        return;
      }
      // Success — burn the one-time allowance.
      if (typeof localStorage !== "undefined") localStorage.setItem(recapResentKey(evId), String(Date.now()));
      setRecapResent(prev => ({ ...prev, [evId]: true }));
      showSuccess("AI recap regenerated!");
    } catch (err: any) {
      showSuccess(`Recap failed: ${err.message}`);
    } finally {
      setRecapRunning(null);
    }
  };

  const currentYear = new Date().getFullYear();
  const allSeasonsList = [...new Set(events.map((e: any) => e.season))].sort((a: any, b: any) => b - a) as number[];
  const [filterSeason, setFilterSeason] = useState<number | "all">(allSeasonsList[0] || currentYear);
  const sortedEvents = [...events].sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());
  const allEmails = golfers.filter((g: any) => !g.is_guest && g.email_address).map((g: any) => g.email_address);
  const filteredEvents = filterSeason === "all" ? sortedEvents : sortedEvents.filter((e: any) => e.season === filterSeason);

  return (
    <div>
      <div ref={formTopRef} className="card-title" style={{ marginBottom: 12 }}>{editId ? "Edit Event" : "Create New Event"}</div>
      <div className="form-group"><label className="form-label">Season (Year)</label><input className="form-input" type="number" min="2020" max="2040" value={season} onChange={e => setSeason(parseInt(e.target.value))} /></div>
      <div className="form-group"><label className="form-label">Date</label>
        <input className="form-input" type="date" placeholder="Select date…" required value={date} onChange={e => setDate(e.target.value)} style={{ cursor: "pointer" }} />
        {date && <div style={{ fontSize: 12, color: "var(--green-700)", marginTop: 4, fontWeight: 500 }}>📅 {formatDate(date)}</div>}
      </div>
      <div className="form-group"><label className="form-label">Golf Course</label><GlassPicker value={courseName} onChange={v => setCourseName(v)} options={[{ value: "", label: "Select course…" }, ...courseNames.map(n => ({ value: n, label: n }))]} /></div>
      <div className="form-group"><label className="form-label">Tee Times (one per line)</label><textarea className="form-input" rows={4} value={teeTimes} onChange={e => setTeeTimes(e.target.value)} style={{ resize: "vertical" }} /></div>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button className="btn btn-primary" style={{ flex: 1 }} onClick={handleSave} disabled={!date || !courseName}>{editId ? "Save Changes" : "Create Event"}</button>
        {editId && <button className="btn btn-outline" onClick={resetForm}>Cancel</button>}
      </div>
      {/* Delete lives with the edit form too — the admin is already scrolled
          here after tapping Edit, so they shouldn't have to hunt the list row.
          Gated by the SAME rule as the list-row Del: editing never unlocks a
          delete the list wouldn't have offered. Completed events show the
          reopen-first hint instead. */}
      {editingEvent && canDeleteEvent(editingEvent) && (
        <button
          className="btn btn-danger btn-full"
          style={{ marginBottom: 16 }}
          onClick={() => { const ev = editingEvent; deleteEvent(ev.event_id, ev.date); resetForm(); }}
        >Delete This Event</button>
      )}
      {editingEvent && !canDeleteEvent(editingEvent) && (
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 16, lineHeight: 1.5 }}>
          This event is Completed and can't be deleted directly. Reopen it first (available within 7 days of the round).
        </div>
      )}
      <hr className="divider" />
      <div className="card-title" style={{ marginBottom: 8 }}>Invitation Email</div>
      <a href={`mailto:?cc=${allEmails.join(",")}&subject=Saturday Golf Reminder&body=Hi all,%0D%0A%0D%0A Please make sure to sign up in the app for next Saturday's round.%0D%0A%0D%0A Sign up here: https://saturdayschool.vercel.app/?tab=rsvp`} className="btn btn-outline btn-full" style={{ textDecoration: "none", display: "flex", marginBottom: 20 }}>✉ Send Invitation</a>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <div className="card-title">All Events</div>
        <GlassPicker<number | "all">
          value={filterSeason}
          onChange={v => setFilterSeason(v)}
          options={[{ value: "all", label: "All Seasons" }, ...allSeasonsList.map(y => ({ value: y, label: String(y) }))]}
          style={{ fontSize: 13, padding: "4px 8px" }}
        />
      </div>
      {filteredEvents.map((ev: any) => {
        const withinRecapWindow = ev.status === "Completed" && (Date.now() - new Date(ev.date).getTime() < RECAP_WINDOW_MS);
        const alreadyResent = recapResent[ev.event_id] || (typeof localStorage !== "undefined" && !!localStorage.getItem(recapResentKey(ev.event_id)));
        const isRunning = recapRunning === ev.event_id;
        const locked = isEditLocked(ev);
        const isEditing = editId === ev.event_id;
        return (
        <div key={ev.event_id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 0", borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 15 }}>{formatDate(ev.date)}</div>
            <div style={{ fontSize: 13, color: "var(--text-muted)" }}>{ev.course_name} · <span className={`pill ${ev.status === "Completed" ? "pill-green" : ev.status === "Upcoming" ? "pill-gold" : "pill-blue"}`} style={{ fontSize: 10 }}>{ev.status}</span></div>
          </div>
          {ev.season === currentYear && !locked && <button className="btn btn-sm btn-outline" onClick={() => startEdit(ev)}>{isEditing ? "Editing…" : "Edit"}</button>}
          {ev.season === currentYear && locked && <span style={{ fontSize: 11, color: "var(--text-muted)", padding: "4px 8px" }}>locked</span>}
          {ev.season === currentYear && ev.status === "Completed" && (Date.now() - new Date(ev.date).getTime() < 7 * 24 * 60 * 60 * 1000) && <button className="btn btn-sm btn-outline" style={{ color: "var(--gold-600)" }} onClick={() => reopenEvent(ev.event_id, ev.date)}>Reopen</button>}
          {ev.season === currentYear && withinRecapWindow && (
            <button
              className="btn btn-sm btn-outline"
              style={{ color: "var(--green-700)", opacity: (alreadyResent || isRunning) ? 0.55 : 1 }}
              disabled={alreadyResent || isRunning || recapRunning !== null}
              title={alreadyResent ? "Recap already regenerated once for this event" : "Regenerate the AI recap (once per event, if players changed after finalizing)"}
              onClick={() => regenerateRecap(ev.event_id, ev.date)}
            >{isRunning ? "Regenerating…" : alreadyResent ? "Recap redone" : "Redo Recap"}</button>
          )}
          {ev.season === currentYear && canDeleteEvent(ev) && <button className="btn btn-sm btn-danger" onClick={() => deleteEvent(ev.event_id, ev.date)}>Del</button>}
          {ev.season !== currentYear && <span style={{ fontSize: 11, color: "var(--text-muted)", padding: "4px 8px" }}>view only</span>}
        </div>
        );
      })}
    </div>
  );
}
