import { useState, useMemo } from "react";
import { GlassPicker } from "../../components/common";
import { scrollMainTop } from "../../lib/formatters";
import {
  DEFAULT_DUES_AMOUNT, FUND_KINDS, fundKindMeta as kindMeta,
  duesAmount, seasonBalance, financeSeasons, defaultDuesSeason,
} from "../../lib/finances";

// ── Admin > Finances > Funds ──────────────────────────────────────────────────
// The league's OPERATING ledger: dues collected, carryover from the prior year,
// expenses (dinners, gifts to course staff), and year-end payouts to season
// winners. Math lives in lib/finances.ts; this file is presentation only.
//
// CHARITY IS A SEPARATE POT AND MUST STAY THAT WAY. Nothing in this file reads
// charity_donations or event_leaderboard.charity_paid, and no total here may
// ever be summed with the Tzedakah figure shown in the Charity subtab. They are
// different money with different obligations.
//
// Weekly $20 buy-ins / $10 skins are deliberately NOT counted: that money pays
// out to the same week's winners on the day, so it is not funds on hand. The
// Charity subtab's Event Breakdown still shows it per event for reconciliation.

const money = (n: number) => `$${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const today = () => new Date().toISOString().split("T")[0];

export function FundsView({ golfers, events, seasonDues, setSeasonDues, leagueFunds, setLeagueFunds, showSuccess }: any) {
  const seasons = useMemo(
    () => financeSeasons(events, seasonDues, leagueFunds),
    [events, seasonDues, leagueFunds]
  );
  const [season, setSeason] = useState<number>(() => defaultDuesSeason(seasons));
  const [kind, setKind] = useState<string>("expense");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(today());
  const [payoutGolferId, setPayoutGolferId] = useState<number | "">("");
  const [editId, setEditId] = useState<number | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editDate, setEditDate] = useState("");

  const golferName = (id: any) => {
    const g = (golfers || []).find((x: any) => x.golfer_id === id);
    return g ? `${g.first_name} ${g.last_name}` : "";
  };

  // ── Dues for this season ────────────────────────────────────
  // Dues come from season_dues (the Roster's season picker writes them) rather
  // than being ledger rows, so the roster stays the single source of truth for
  // who paid and there is no second copy to drift.
  const duesRows = useMemo(
    () => (seasonDues || []).filter((d: any) => d.season === season && d.paid),
    [seasonDues, season]
  );
  const activeMembers = (golfers || []).filter((g: any) => !g.is_guest && g.status === "Active");
  const unpaidMembers = activeMembers
    .filter((g: any) => !duesRows.find((d: any) => d.golfer_id === g.golfer_id))
    .sort((a: any, b: any) => (a.last_name || "").localeCompare(b.last_name || ""));

  // ── Ledger for this season ──────────────────────────────────
  const entries = useMemo(
    () => (leagueFunds || [])
      .filter((f: any) => f.season === season)
      .sort((a: any, b: any) => String(b.date || "").localeCompare(String(a.date || "")) || (b.id - a.id)),
    [leagueFunds, season]
  );
  const { carryover, income, expenses, payouts, dues: duesCollected, moneyIn, moneyOut, balance } =
    seasonBalance(seasonDues, leagueFunds, season);

  const hasCarryover = entries.some((e: any) => e.kind === "carryover");

  const resetForm = () => { setAmount(""); setNote(""); setDate(today()); setPayoutGolferId(""); };

  const addEntry = () => {
    const amt = parseFloat(amount);
    if (!Number.isFinite(amt) || amt < 0) return;
    const isPayout = kind === "payout";
    const row: any = {
      id: Date.now(),
      season,
      kind,
      amount: amt,
      note: note.trim() || kindMeta(kind)?.label || "Entry",
      date: date || today(),
      golfer_id: isPayout && payoutGolferId !== "" ? Number(payoutGolferId) : null,
    };
    setLeagueFunds((p: any) => [...p, row]);
    resetForm();
    showSuccess(`${kindMeta(kind)?.label} recorded`);
    setTimeout(() => scrollMainTop(), 50);
  };

  const startEdit = (e: any) => {
    setEditId(e.id);
    setEditAmount(String(e.amount));
    setEditNote(e.note || "");
    setEditDate(e.date || "");
  };
  const saveEdit = () => {
    const amt = parseFloat(editAmount);
    if (!Number.isFinite(amt) || amt < 0) return;
    setLeagueFunds((p: any) => p.map((e: any) => e.id === editId
      ? { ...e, amount: amt, note: editNote.trim() || e.note, date: editDate || e.date }
      : e));
    setEditId(null);
    showSuccess("Entry updated");
    setTimeout(() => scrollMainTop(), 50);
  };
  const removeEntry = (e: any) => {
    if (!window.confirm(`Delete this ${kindMeta(e.kind)?.label.toLowerCase()} of ${money(Number(e.amount))}?`)) return;
    setLeagueFunds((p: any) => p.filter((x: any) => x.id !== e.id));
    showSuccess("Entry deleted");
  };

  // Rolls the prior season's closing balance in as this season's opening entry.
  // Computed from the same math this view displays for that season, so the two
  // can't disagree.
  const rollForward = () => {
    const prev = season - 1;
    const { balance: prevBalance } = seasonBalance(seasonDues, leagueFunds, prev);
    if (prevBalance <= 0) { showSuccess(`${prev} closed at ${money(prevBalance)} — nothing to roll forward`); return; }
    setLeagueFunds((p: any) => [...p, {
      id: Date.now(), season, kind: "carryover", amount: prevBalance,
      note: `Carryover from ${prev}`, date: `${season}-01-01`, golfer_id: null,
    }]);
    showSuccess(`Rolled ${money(prevBalance)} forward from ${prev}`);
    setTimeout(() => scrollMainTop(), 50);
  };

  return (
    <div>
      {/* ── Balance hero ─────────────────────────────────────── */}
      <div className="funds-hero">
        <div className="funds-hero-label">{season} Funds on Hand</div>
        <div className={`funds-hero-amount${balance < 0 ? " neg" : ""}`}>{balance < 0 ? "-" : ""}{money(balance)}</div>
        <div className="funds-hero-sub">
          {money(moneyIn)} in · {money(moneyOut)} out
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <div className="card-title">Season</div>
        <div style={{ width: "auto", flexShrink: 0 }}>
          <GlassPicker<number>
            value={season}
            onChange={v => setSeason(Number(v))}
            options={seasons.map(y => ({ value: y, label: String(y) }))}
            style={{ fontSize: 13, padding: "4px 8px" }}
          />
        </div>
      </div>

      {/* ── Breakdown ────────────────────────────────────────── */}
      <div className="card" style={{ padding: "12px 16px", marginBottom: 12 }}>
        <div className="info-row">
          <span className="info-key">Carryover from {season - 1}</span>
          <span className="info-val money">{money(carryover)}</span>
        </div>
        <div className="info-row">
          <span className="info-key">
            Dues collected
            <span style={{ color: "var(--text-muted)", fontWeight: 500 }}> · {duesRows.length}/{activeMembers.length} paid</span>
          </span>
          <span className="info-val money">{money(duesCollected)}</span>
        </div>
        {income > 0 && (
          <div className="info-row"><span className="info-key">Other income</span><span className="info-val money">{money(income)}</span></div>
        )}
        <div className="info-row">
          <span className="info-key">Expenses</span>
          <span className="info-val money neg">-{money(expenses)}</span>
        </div>
        <div className="info-row">
          <span className="info-key">Year-end payouts</span>
          <span className="info-val money neg">-{money(payouts)}</span>
        </div>
        <div className="info-row funds-total-row">
          <span className="info-key">Balance</span>
          <span className="info-val money" style={{ color: balance < 0 ? "var(--red-600)" : "var(--green-700)" }}>
            {balance < 0 ? "-" : ""}{money(balance)}
          </span>
        </div>
      </div>

      {!hasCarryover && (
        <button className="btn btn-outline btn-full" style={{ marginBottom: 14 }} onClick={rollForward}>
          Roll {season - 1} balance forward
        </button>
      )}

      {/* ── Dues status ──────────────────────────────────────── */}
      <div className="card-title" style={{ marginBottom: 6 }}>Dues · {season}</div>
      <p className="funds-hint">
        Marked on the <strong>Roster</strong> tab — set its season picker to {season}.
      </p>
      {duesRows.length === 0 ? (
        <div className="funds-empty">No dues recorded for {season} yet.</div>
      ) : (
        <div className="card" style={{ padding: "10px 16px", marginBottom: 10 }}>
          {duesRows
            .slice()
            .sort((a: any, b: any) => golferName(a.golfer_id).localeCompare(golferName(b.golfer_id)))
            .map((d: any) => (
              <div className="info-row" key={`${d.golfer_id}:${d.season}`}>
                <span className="info-key">{golferName(d.golfer_id) || `Golfer ${d.golfer_id}`}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {d.date_paid && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{d.date_paid}</span>}
                  <span className="money">{money(duesAmount(d))}</span>
                </span>
              </div>
            ))}
        </div>
      )}
      {unpaidMembers.length > 0 && (
        <div className="funds-unpaid">
          <span className="funds-unpaid-label">Outstanding ({unpaidMembers.length})</span>
          <span className="funds-unpaid-names">{unpaidMembers.map((g: any) => `${g.first_name} ${g.last_name}`).join(", ")}</span>
        </div>
      )}

      <hr className="divider" />

      {/* ── Ledger ───────────────────────────────────────────── */}
      <div className="card-title" style={{ marginBottom: 8 }}>Ledger · {season}</div>
      {entries.length === 0 && <div className="funds-empty">No entries recorded for {season}.</div>}
      {entries.map((e: any) => (
        <div key={e.id}>
          {editId === e.id ? (
            <div className="card" style={{ padding: "12px 14px", marginBottom: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--green-800)", marginBottom: 8 }}>
                Edit {kindMeta(e.kind)?.label}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8, marginBottom: 8 }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Amount ($)</label>
                  <input className="form-input" type="number" min="0" value={editAmount} onChange={ev => setEditAmount(ev.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Note</label>
                  <input className="form-input" value={editNote} onChange={ev => setEditNote(ev.target.value)} />
                </div>
              </div>
              <div className="form-group" style={{ marginBottom: 8 }}>
                <label className="form-label">Date</label>
                <input className="form-input" type="date" value={editDate} onChange={ev => setEditDate(ev.target.value)} />
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-primary" style={{ flex: 1 }} onClick={saveEdit}>Save</button>
                <button className="btn btn-outline" onClick={() => setEditId(null)}>Cancel</button>
              </div>
            </div>
          ) : (
            <div className="info-row funds-ledger-row">
              <span className="info-key">
                <span className={`funds-kind-chip k-${e.kind}`}>{kindMeta(e.kind)?.label}</span>
                <span style={{ marginLeft: 8 }}>{e.note}</span>
                {e.golfer_id ? <span style={{ color: "var(--text-muted)", fontWeight: 500 }}> · {golferName(e.golfer_id)}</span> : null}
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                {e.date && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{e.date}</span>}
                <span className={`money${(kindMeta(e.kind)?.sign ?? 1) < 0 ? " neg" : ""}`}>
                  {(kindMeta(e.kind)?.sign ?? 1) < 0 ? "-" : "+"}{money(Number(e.amount))}
                </span>
                <button className="btn btn-sm btn-outline" onClick={() => startEdit(e)}>Edit</button>
                <button className="btn btn-sm btn-danger" onClick={() => removeEntry(e)}>×</button>
              </span>
            </div>
          )}
        </div>
      ))}

      {/* ── Add entry ────────────────────────────────────────── */}
      <div className="card" style={{ marginTop: 12 }}>
        <div className="card-title" style={{ marginBottom: 10 }}>Add Entry</div>
        <div className="funds-kind-row">
          {FUND_KINDS.map(k => (
            <button
              key={k.id}
              className={`btn btn-sm${kind === k.id ? " btn-primary" : " btn-outline"}`}
              onClick={() => setKind(k.id)}
            >{k.label}</button>
          ))}
        </div>
        <p className="funds-hint" style={{ marginTop: 2 }}>{kindMeta(kind)?.blurb}</p>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8, marginBottom: 8 }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Amount ($)</label>
            <input className="form-input" type="number" min="0" placeholder="150" value={amount} onChange={e => setAmount(e.target.value)} />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Note</label>
            <input
              className="form-input"
              placeholder={kind === "expense" ? "e.g. Year-end dinner" : kind === "payout" ? "e.g. Season champion" : "e.g. Sponsorship"}
              value={note}
              onChange={e => setNote(e.target.value)}
            />
          </div>
        </div>
        {kind === "payout" && (
          <div className="form-group" style={{ marginBottom: 8 }}>
            <label className="form-label">Recipient (optional)</label>
            <GlassPicker<number | "">
              value={payoutGolferId}
              onChange={v => setPayoutGolferId(v === "" ? "" : Number(v))}
              options={[
                { value: "", label: "No specific golfer" },
                ...[...activeMembers]
                  .sort((a: any, b: any) => (a.last_name || "").localeCompare(b.last_name || ""))
                  .map((g: any) => ({ value: g.golfer_id, label: `${g.first_name} ${g.last_name}` })),
              ]}
            />
          </div>
        )}
        <div className="form-group" style={{ marginBottom: 10 }}>
          <label className="form-label">Date</label>
          <input className="form-input" type="date" value={date} onChange={e => setDate(e.target.value)} />
        </div>
        <button className="btn btn-primary btn-full" onClick={addEntry} disabled={!amount}>
          Record {kindMeta(kind)?.label}
        </button>
      </div>
    </div>
  );
}
