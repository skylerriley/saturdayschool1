// REPORT CARD entry points: the first-run prompt (Yes / Not now) and the
// persistent banner. The feature is NAMED "Report Card" in all user-facing
// copy (it plays off the league's "Saturday School" name); the code
// identifiers stay `rewind*` -- renaming the files and types would be churn
// with no payoff, and this comment is the bridge between the two.
// banner that replaces it afterwards.
//
// Placement rules, per spec:
//   - prompt     : on app open, identified member, once per member+season
//   - banner     : top of the Leaderboard, SUPPRESSING the sign-up alert banner,
//                  until the member has played every card
//   - profile    : Settings > Your Profile, for the whole Dec 20 - Jan 7 window
//                  (the only entry left once the reel has been completed)

export function RewindPrompt({ season, firstName, onYes, onNo }: {
  season: number;
  firstName: string | null;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div className="modal-overlay rw-prompt-overlay" onClick={onNo}>
      <div className="modal-sheet rw-prompt" onClick={(e: any) => e.stopPropagation()}>
        <div className="rw-prompt-art">
          <div className="rw-prompt-year">{season}</div>
          <div className="rw-prompt-word">REPORT CARD</div>
        </div>
        <div className="rw-prompt-title">
          {firstName ? `${firstName}, that's a wrap on ${season}.` : `That's a wrap on ${season}.`}
        </div>
        <div className="rw-prompt-sub">
          Every round, every skin, your favorite hole and the one that got you.
        </div>
        <button className="btn btn-primary btn-full rw-prompt-go" onClick={onYes}>
          See my Report Card
        </button>
        <button className="btn btn-outline btn-full" style={{ fontSize: 15 }} onClick={onNo}>
          Not now
        </button>
      </div>
    </div>
  );
}

// The slim banner. `variant` only changes the surrounding margin so it sits
// correctly in the leaderboard's glass header area vs the profile card stack.
export function RewindBanner({ season, variant, onOpen }: {
  season: number;
  variant: "leaderboard" | "profile";
  onOpen: () => void;
}) {
  return (
    <button className={`rw-banner rw-banner-${variant}`} onClick={onOpen}>
      <span className="rw-banner-pill">{season}</span>
      <span className="rw-banner-txt">
        Your Report Card is ready
        <span className="rw-banner-sub">How you graded out in {season}</span>
      </span>
      <span className="rw-banner-go">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 18l6-6-6-6" />
        </svg>
      </span>
    </button>
  );
}
