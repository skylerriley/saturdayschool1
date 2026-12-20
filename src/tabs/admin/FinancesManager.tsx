import { useState } from "react";
import { FinanceView } from "../../components/common";
import { FundsView } from "./FundsView";
import { InkViewNav } from "./InkViewNav";

const FINANCE_VIEW_TABS = [
  { id: "charity", label: "CHARITY" },
  { id: "funds", label: "FUNDS" },
];

// Charity + Funds consolidated behind one admin tab, split by the shared ink
// sub-view nav (same pattern as Events > Events/Pairings and Courses >
// Course/Images).
//
// The two views are deliberately separate accounts: CHARITY is the Tzedakah pot
// ($5/player/round + donations) and FUNDS is league operating money (dues,
// carryover, expenses, year-end payouts). No figure is shared between them.
export function FinancesManager(props: any) {
  const [view, setView] = useState<"charity" | "funds">("charity");
  return (
    <div>
      <InkViewNav tabs={FINANCE_VIEW_TABS} view={view} setView={setView} />
      {view === "charity" && (
        <FinanceView
          golfers={props.golfers}
          leaderboard={props.leaderboard}
          events={props.charityEvents}
          charityDonations={props.charityDonations}
          setCharityDonations={props.setCharityDonations}
          showSuccess={props.showSuccess}
        />
      )}
      {view === "funds" && (
        <FundsView
          golfers={props.golfers}
          events={props.events}
          seasonDues={props.seasonDues}
          setSeasonDues={props.setSeasonDues}
          leagueFunds={props.leagueFunds}
          setLeagueFunds={props.setLeagueFunds}
          showSuccess={props.showSuccess}
        />
      )}
    </div>
  );
}
