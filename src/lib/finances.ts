// League OPERATING finances — dues, carryover, expenses, year-end payouts.
//
// CHARITY IS A SEPARATE POT. Nothing here touches charity_donations or
// event_leaderboard.charity_paid (the Tzedakah pot, $5/player/round + extra
// donations), and no figure produced by this module may be summed with it.
// Two accounts, two obligations.
//
// Weekly $20 buy-ins / $10 skins are also excluded: that money pays out to the
// same week's winners on the day, so it is not funds on hand.

export const DEFAULT_DUES_AMOUNT = 300;

// Ledger entry kinds. `sign` is applied at read time — amounts are always
// STORED positive (enforced by a check constraint), so no call site ever has
// to ask "is this already negated?".
export const FUND_KINDS = [
  { id: "carryover", label: "Carryover", sign: 1,  blurb: "Opening balance rolled in from the prior season" },
  { id: "income",    label: "Income",    sign: 1,  blurb: "Non-dues money in (sponsorship, raffle, etc.)" },
  { id: "expense",   label: "Expense",   sign: -1, blurb: "Dinners, gifts to course staff, supplies" },
  { id: "payout",    label: "Payout",    sign: -1, blurb: "Year-end payout to a season winner" },
] as const;

export type FundKindId = typeof FUND_KINDS[number]["id"];

export const fundKindMeta = (id: string) => FUND_KINDS.find(k => k.id === id);

/** A dues row's dollar value. Null amount_paid means "the league default". */
export const duesAmount = (row: any): number =>
  row?.amount_paid == null ? DEFAULT_DUES_AMOUNT : Number(row.amount_paid) || 0;

/** Total dues collected for a season (paid rows only). */
export function duesCollectedFor(seasonDues: any[], season: number): number {
  return (seasonDues || [])
    .filter((d: any) => d.season === season && d.paid)
    .reduce((s: number, d: any) => s + duesAmount(d), 0);
}

/**
 * The season's operating balance. Single source of the formula so the displayed
 * breakdown and the carryover roll-forward can never disagree about what a
 * season closed at.
 */
export function seasonBalance(seasonDues: any[], leagueFunds: any[], season: number) {
  const entries = (leagueFunds || []).filter((f: any) => f.season === season);
  const sumOf = (k: string) =>
    entries.filter((e: any) => e.kind === k).reduce((s: number, e: any) => s + (Number(e.amount) || 0), 0);
  const carryover = sumOf("carryover");
  const income = sumOf("income");
  const expenses = sumOf("expense");
  const payouts = sumOf("payout");
  const dues = duesCollectedFor(seasonDues, season);
  return {
    carryover, income, expenses, payouts, dues,
    moneyIn: carryover + dues + income,
    moneyOut: expenses + payouts,
    balance: carryover + dues + income - expenses - payouts,
  };
}

/**
 * Seasons to offer in a season picker: every season played or already recorded,
 * plus NEXT year. The forward slot exists because members routinely pay the
 * upcoming season's dues in Nov/Dec — without it those payments have nowhere to
 * go and get forgotten by January.
 */
export function financeSeasons(events: any[], ...extraSources: any[][]): number[] {
  const played = (events || []).map((e: any) => e.season).filter(Boolean) as number[];
  const extra = extraSources.flat().map((r: any) => r?.season).filter(Boolean) as number[];
  const latest = Math.max(new Date().getFullYear(), ...played, 0);
  return [...new Set([...played, ...extra, latest, latest + 1])].sort((a, b) => b - a);
}

/**
 * The season a dues picker should land on by default: the most recent season
 * actually played, never the forward slot (which is opt-in for early payers).
 */
export function defaultDuesSeason(seasons: number[]): number {
  const currentYear = new Date().getFullYear();
  return seasons.find(s => s <= currentYear) ?? seasons[0] ?? currentYear;
}
