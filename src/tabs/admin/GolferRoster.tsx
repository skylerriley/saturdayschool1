import { useState, useRef, useMemo } from "react";
import { scrollMainTop, scrollMainToEl } from "../../lib/formatters";
import { GlassPicker } from "../../components/common";
import { DEFAULT_DUES_AMOUNT, financeSeasons, defaultDuesSeason } from "../../lib/finances";

// -- 3a) GOLFER ROSTER ----------------------------------------
// DUES ARE PER SEASON. The paid toggle writes a season_dues row for the season
// selected at the top of this page, NOT a boolean on the golfer row. The old
// golfers.season_fee_paid flag had no year attached, so marking next year's
// dues erased this year's answer and no past season could be audited. The
// season picker also offers next year, because members routinely pay the
// upcoming season's dues in Nov/Dec and the admin needs somewhere to put that
// now rather than remembering it in January.
export function GolferRoster({ golfers, setGolfers, seasonDues, setSeasonDues, events, showSuccess }: any) {
  const blank = { first_name: "", last_name: "", email_address: "", current_handicap_index: "18" };
  const [form, setForm] = useState<any>(blank);
  const [editId, setEditId] = useState<number | null>(null);
  const editFormTopRef = useRef<HTMLDivElement>(null);

  const seasons = useMemo(() => financeSeasons(events, seasonDues), [events, seasonDues]);
  // Lands on the current season, never the forward slot — that year is opt-in
  // for early payers via the picker.
  const [duesSeason, setDuesSeason] = useState<number>(() => defaultDuesSeason(seasons));

  const duesFor = (golferId: number) =>
    (seasonDues || []).find((d: any) => d.golfer_id === golferId && d.season === duesSeason);
  const hasPaid = (golferId: number) => !!duesFor(golferId)?.paid;
  const paidCount = (golfers || []).filter((g: any) => !g.is_guest && g.status === "Active" && hasPaid(g.golfer_id)).length;
  const activeCount = (golfers || []).filter((g: any) => !g.is_guest && g.status === "Active").length;

  const byLastName = (a: any, b: any) => (a.last_name || "").localeCompare(b.last_name || "") || (a.first_name || "").localeCompare(b.first_name || "");
  const nonGuests = golfers.filter((g: any) => !g.is_guest);
  const activeMembers = nonGuests.filter((g: any) => g.status === "Active").sort(byLastName);
  const inactiveMembers = nonGuests.filter((g: any) => g.status !== "Active").sort(byLastName);

  const save = () => {
    if (!form.first_name.trim() || !form.last_name.trim()) return;
    // parseFloat(...) || 18 would coerce a legitimate 0 (scratch golfer) to 18
    const parsedHcp = parseFloat(form.current_handicap_index);
    if (editId !== null) {
      setGolfers((p: any) => p.map((g: any) => g.golfer_id === editId ? { ...g, ...form, current_handicap_index: Number.isFinite(parsedHcp) ? parsedHcp : g.current_handicap_index } : g));
      showSuccess(`${form.first_name} ${form.last_name} updated`);
    } else {
      const newId = Date.now();
      setGolfers((p: any) => [...p, { golfer_id: newId, first_name: form.first_name.trim(), last_name: form.last_name.trim(), email_address: form.email_address.trim(), current_handicap_index: Number.isFinite(parsedHcp) ? parsedHcp : 18, is_guest: false, status: "Active" }]);
      showSuccess(`${form.first_name} ${form.last_name} added`);
    }
    setForm(blank); setEditId(null);
    setTimeout(() => scrollMainTop(), 50);
  };

  const startEdit = (g: any) => {
    setEditId(g.golfer_id);
    setForm({ first_name: g.first_name, last_name: g.last_name, email_address: g.email_address || "", current_handicap_index: String(g.current_handicap_index) });
    setTimeout(() => scrollMainToEl(editFormTopRef.current), 50);
  };

  const toggleStatus = (id: number, cur: string) => {
    setGolfers((p: any) => p.map((g: any) => g.golfer_id === id ? { ...g, status: cur === "Active" ? "Inactive" : "Active" } : g));
    setTimeout(() => scrollMainTop(), 50);
  };
  // Writes the (golfer, season) dues row. A golfer who has never been marked
  // for this season has no row yet, so the first tap creates one; after that we
  // flip `paid` in place rather than deleting, which keeps the payment date and
  // any amount override around if the admin toggles back and forth.
  const toggleFee = (id: number) => {
    // A golfer added moments ago still carries a temp id (Date.now()); its real
    // row id arrives when the insert resolves. Writing dues against the temp id
    // would orphan the row against a golfer_id that never exists.
    if (id > 1e12) { showSuccess("Save the new golfer first, then mark dues"); return; }
    const existing = duesFor(id);
    setSeasonDues((p: any) => {
      if (existing) {
        return p.map((d: any) => (d.golfer_id === id && d.season === duesSeason)
          ? { ...d, paid: !d.paid, date_paid: !d.paid ? (d.date_paid || new Date().toISOString().split("T")[0]) : d.date_paid }
          : d);
      }
      return [...p, {
        golfer_id: id,
        season: duesSeason,
        paid: true,
        amount_paid: DEFAULT_DUES_AMOUNT,
        date_paid: new Date().toISOString().split("T")[0],
      }];
    });
    showSuccess(`${duesSeason} dues ${existing?.paid ? "cleared" : "marked paid"}`);
  };

  return (
    <div>
      <div ref={editFormTopRef} className="card-title" style={{ marginBottom: 12 }}>{editId ? "Edit Golfer" : "Add New Golfer"}</div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8, marginBottom: 8 }}>
        <div className="form-group" style={{ marginBottom: 0 }}><label className="form-label">First Name</label><input className="form-input" value={form.first_name} onChange={e => setForm((p: any) => ({ ...p, first_name: e.target.value }))} /></div>
        <div className="form-group" style={{ marginBottom: 0 }}><label className="form-label">Last Name</label><input className="form-input" value={form.last_name} onChange={e => setForm((p: any) => ({ ...p, last_name: e.target.value }))} /></div>
      </div>
      <div className="form-group"><label className="form-label">Email</label><input className="form-input" type="email" value={form.email_address} onChange={e => setForm((p: any) => ({ ...p, email_address: e.target.value }))} /></div>
      <div className="form-group" style={{ marginBottom: 12 }}><label className="form-label">HCP Index</label><input className="form-input" type="number" step="0.1" min="0" max="54" value={form.current_handicap_index} onChange={e => setForm((p: any) => ({ ...p, current_handicap_index: e.target.value }))} /></div>
      <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
        <button className="btn btn-primary" style={{ flex: 1 }} onClick={save} disabled={!form.first_name.trim() || !form.last_name.trim()}>{editId ? "Save Changes" : "Add Golfer"}</button>
        {editId && <button className="btn btn-outline" onClick={() => { setEditId(null); setForm(blank); }}>Cancel</button>}
      </div>

      {/* Dues season selector — governs every $ toggle on this page. */}
      <div className="roster-dues-bar">
        <div style={{ minWidth: 0 }}>
          <div className="roster-dues-label">Dues Season</div>
          <div className="roster-dues-count">{paidCount}/{activeCount} paid · ${DEFAULT_DUES_AMOUNT} each</div>
        </div>
        <div style={{ width: "auto", flexShrink: 0 }}>
          <GlassPicker<number>
            value={duesSeason}
            onChange={v => setDuesSeason(Number(v))}
            options={seasons.map(y => ({ value: y, label: String(y) }))}
            style={{ fontSize: 13, padding: "4px 8px" }}
          />
        </div>
      </div>

      <div className="card-title" style={{ marginBottom: 8 }}>Members</div>
      {activeMembers.map((g: any) => (
        <div key={g.golfer_id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "9px 0", borderBottom: "1px solid var(--border)" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 15 }}>{g.first_name} {g.last_name}</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>HCP {g.current_handicap_index?.toFixed(1)} · {g.email_address || "no email"}</div>
          </div>
          <button title={`Toggle ${duesSeason} dues ($${DEFAULT_DUES_AMOUNT})`} onClick={() => toggleFee(g.golfer_id)} className={`btn btn-sm${hasPaid(g.golfer_id) ? " btn-primary" : " btn-outline"}`}>{hasPaid(g.golfer_id) ? "$✓" : "$?"}</button>
          <button className="btn btn-sm btn-outline" onClick={() => startEdit(g)}>Edit</button>
          <button className="btn btn-sm btn-danger" onClick={() => toggleStatus(g.golfer_id, g.status)}>Deactivate</button>
        </div>
      ))}
      {inactiveMembers.length > 0 && (
        <>
          <div className="card-title" style={{ marginTop: 24, marginBottom: 8 }}>Inactive</div>
          {inactiveMembers.map((g: any) => (
            <div key={g.golfer_id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "9px 0", borderBottom: "1px solid var(--border)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 15 }}>{g.first_name} {g.last_name}</div>
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>HCP {g.current_handicap_index?.toFixed(1)} · {g.email_address || "no email"}</div>
              </div>
              <button title={`Toggle ${duesSeason} dues ($${DEFAULT_DUES_AMOUNT})`} onClick={() => toggleFee(g.golfer_id)} className={`btn btn-sm${hasPaid(g.golfer_id) ? " btn-primary" : " btn-outline"}`}>{hasPaid(g.golfer_id) ? "$✓" : "$?"}</button>
              <button className="btn btn-sm btn-outline" onClick={() => startEdit(g)}>Edit</button>
              <button className="btn btn-sm btn-primary" onClick={() => toggleStatus(g.golfer_id, g.status)}>Activate</button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
