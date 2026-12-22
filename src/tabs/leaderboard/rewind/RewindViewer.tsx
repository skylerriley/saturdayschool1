// Year-end REPORT CARD story viewer (code identifiers stay `rewind*`).
//
// PARALLEL to HighlightsViewer by deliberate choice, not duplication-by-
// accident. That file is 1700 lines of per-EVENT sequence machinery (beat
// cooldowns, anti-repeat windows, tracer anchors, admin hide/caption, social
// rows) built around the RecapCard model, with a long handoff history of
// regressions. Rewind is season-scoped and per-golfer: it shares the VISUAL
// LANGUAGE (.hl-overlay/.viewer shell, progress pips, tap zones, hold-to-pause)
// and reuses those exact CSS classes, but none of the sequence state. Extending
// RecapCard would have put season cards through machinery that has no meaning
// for them.
//
// Gesture contract, matched to the highlights viewer so the two feel identical:
//   - left third taps back, right third taps forward, centre does nothing
//   - press-and-hold pauses IMMEDIATELY (no pause indicator, by design);
//     a press >180ms counts as a hold so its release never navigates
//   - swipe down closes
//   - reduced motion: no auto-advance, no animation
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom";
import type { RewindData, RewindCardKind, RewindScorecardHole } from "../../../lib/rewind";
import { rewindCards } from "../../../lib/rewind";

// Per-card dwell before auto-advance. The data cards carry more to read than a
// highlight photo, so these run longer than DUR_DATA (8s) in the event viewer.
const DUR: Record<RewindCardKind, number> = {
  intro: 5200,
  overview: 8000,
  months: 8500,
  trend: 9000,
  best: 9500,
  worst: 9500,
  holes: 9500,
  skins: 8000,
  birdies: 9500,
  partner: 8000,
  grind: 9000,
  recap: 60000, // the shareable card: effectively holds until dismissed
};

const HOLD_MS = 180;

function prefersReducedMotion(): boolean {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}

// Score-to-par notation. REUSES the .sc-* classes from the highlights
// scorecard, which carry the league's notation rules -- and with them the
// DATA-HONESTY rule recorded in App.tsx: .sc-* notation is the ONLY thing
// allowed to encode score-to-par, and emphasis never adds shape to a glyph
// (a circle means birdie in golf; a highlighted par must not become one).
function scClass(gross: number | null, par: number | null): string {
  if (gross == null || par == null) return "";
  const d = gross - par;
  if (d <= -2) return "sc-eagle";
  if (d === -1) return "sc-birdie";
  if (d === 0) return "sc-par";
  if (d === 1) return "sc-bogey";
  return "sc-dbl";
}

function money(n: number): string {
  return "$" + Math.round(n).toLocaleString();
}

function shortDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// Headline sizing: a figure-bearing headline runs long and would otherwise
// out-shout the card's own content.
function headSizeClass(text: string): string {
  const n = (text || "").length;
  if (n <= 22) return "";
  if (n <= 34) return "h-md";
  return "h-sm";
}

// Caption sizing mirrors capSizeClass in the highlights viewer: a long line
// shrinks rather than running past the footer.
function capSizeClass(text: string): string {
  const n = (text || "").length;
  if (n <= 48) return "cap-xl";
  if (n <= 86) return "cap-lg";
  if (n <= 130) return "cap-md";
  return "cap-sm";
}

// ── Small presentational pieces ───────────────────────────────────────────────

function Scorecard({ card, highlight }: { card: RewindScorecardHole[]; highlight: "best" | "worst" }) {
  const front = card.slice(0, 9);
  const back = card.slice(9);
  const total = (rows: RewindScorecardHole[], key: "gross" | "points") =>
    rows.reduce((a, r) => a + (r[key] ?? 0), 0);
  const nine = (rows: RewindScorecardHole[], label: string) => (
    <div className="rw-sc-nine">
      <div className="rw-sc-row">
        <div className="rw-sc-h rw-sc-lbl">{label}</div>
        {rows.map((r) => <div key={r.hole} className="rw-sc-h">{r.hole}</div>)}
        <div className="rw-sc-h rw-sc-tot">TOT</div>
      </div>
      <div className="rw-sc-row">
        <div className="rw-sc-p rw-sc-lbl">Par</div>
        {rows.map((r) => <div key={r.hole} className="rw-sc-p">{r.par ?? "–"}</div>)}
        <div className="rw-sc-p rw-sc-tot">{rows.reduce((a, r) => a + (r.par ?? 0), 0) || "–"}</div>
      </div>
      <div className="rw-sc-row">
        <div className="rw-sc-c rw-sc-lbl">Score</div>
        {rows.map((r) => (
          <div key={r.hole} className={`rw-sc-c ${scClass(r.gross, r.par)}`}>
            <span>{r.gross ?? "–"}</span>
          </div>
        ))}
        <div className="rw-sc-c rw-sc-tot">{total(rows, "gross") || "–"}</div>
      </div>
      <div className="rw-sc-row">
        <div className="rw-sc-pt rw-sc-lbl">Pts</div>
        {rows.map((r) => (
          <div key={r.hole} className={`rw-sc-pt${(r.points ?? 0) >= 3 ? " hi" : ""}${(r.points ?? 1) === 0 ? " zero" : ""}`}>
            {r.points ?? "–"}
          </div>
        ))}
        <div className="rw-sc-pt rw-sc-tot">{total(rows, "points") || "–"}</div>
      </div>
    </div>
  );
  // ROUND TOTALS. The nine-by-nine TOT columns only ever showed Out and In;
  // the number a golfer actually quotes -- the 18-hole gross, and the points
  // it earned -- was missing. Par is included so the gross reads as a
  // score-to-par without doing arithmetic.
  const grossAll = total(card, "gross");
  const ptsAll = total(card, "points");
  const parAll = card.reduce((a, r) => a + (r.par ?? 0), 0);
  const toPar = parAll > 0 ? grossAll - parAll : null;
  return (
    <div className={`rw-sc ${highlight}`}>
      {nine(front, "Out")}
      <div className="rw-sc-div" />
      {nine(back, "In")}
      <div className="rw-sc-total">
        <div className="rw-sc-t">
          <span className="rw-sc-tv">{grossAll || "–"}</span>
          <span className="rw-sc-tl">
            Gross{toPar != null ? ` · ${toPar === 0 ? "E" : toPar > 0 ? `+${toPar}` : toPar}` : ""}
          </span>
        </div>
        <div className="rw-sc-t">
          <span className="rw-sc-tv gold">{ptsAll || "–"}</span>
          <span className="rw-sc-tl">Points</span>
        </div>
      </div>
    </div>
  );
}

// ── The cards ─────────────────────────────────────────────────────────────────

function CardBody({ kind, d, holeImg }: {
  kind: RewindCardKind;
  d: RewindData;
  /** Artistic photo for a given course+hole, or null. */
  holeImg: (courseName: string, hole: number) => string | null;
}) {
  switch (kind) {
    case "intro":
      return (
        <div className="rw-intro">
          <div className="rw-intro-year">{d.season}</div>
          <div className="rw-intro-word">REPORT CARD</div>
          <div className="rw-intro-rule" />
          <div className="rw-intro-name">{d.firstName}, here's your year.</div>
        </div>
      );

    case "overview":
      // ONE hero (rounds -- the number that frames everything else), with
      // holes and yards demoted to a supporting pair. Three equal figures read
      // as a spreadsheet; one dominant figure reads as a statement.
      return (
        <>
          <div className="rw-fig rw-hero-fig">{d.rounds}</div>
          <div className="rw-hero-unit">Rounds played</div>
          <div className="rw-pair">
            <div>
              <div className="rw-fig">{d.holesPlayed.toLocaleString()}</div>
              <div className="rw-lbl">Holes</div>
            </div>
            <div>
              <div className="rw-fig">{d.yards != null ? `${Math.round(d.yards / 1000)}k` : "–"}</div>
              <div className="rw-lbl">{d.miles != null ? `Yards · ~${d.miles.toFixed(0)} mi` : "Yards"}</div>
            </div>
          </div>
        </>
      );

    case "months": {
      const max = Math.max(...d.byMonth.map((m) => m.rounds), 1);
      return (
        <div className="rw-months">
          {d.byMonth.map((m) => (
            <div key={m.month} className={`rw-mo${m.isMax ? " hi" : ""}`}>
              <div className="rw-mo-bar-wrap">
                <div
                  className="rw-mo-bar"
                  style={{ height: `${Math.max(2, (m.rounds / max) * 100)}%` }}
                />
              </div>
              <div className="rw-mo-n">{m.rounds || ""}</div>
              <div className="rw-mo-l">{m.label[0]}</div>
            </div>
          ))}
        </div>
      );
    }

    case "trend": {
      // Sparkline over the season. Points are plotted at their real index so a
      // gap in play reads as a gap, and the hi/lo dots are the actual rounds.
      const pts = d.trend.map((r) => r.points);
      const hi = Math.max(...pts);
      const lo = Math.min(...pts);
      const span = Math.max(1, hi - lo);
      const W = 300, H = 110;
      const xy = (i: number, p: number) => [
        d.trend.length > 1 ? (i / (d.trend.length - 1)) * W : W / 2,
        H - ((p - lo) / span) * H,
      ];
      const path = d.trend.map((r, i) => {
        const [x, y] = xy(i, r.points);
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(" ");
      const hiIdx = pts.indexOf(hi);
      const loIdx = pts.indexOf(lo);
      const [hx, hy] = xy(hiIdx, hi);
      const [lx, ly] = xy(loIdx, lo);
      // Average line, drawn in the same coordinate space.
      const avgY = H - ((d.avgPoints - lo) / span) * H;
      // Area under the line, so the chart reads as a mass rather than a wire.
      const fill = `${path} L${W},${H + 20} L0,${H + 20} Z`;
      return (
        <div className="rw-trend">
          {/* preserveAspectRatio="none" would squash the plot: the viewBox is
              300x110 but the rendered box is taller, so a "none" fit compresses
              Y and the season reads flatter than it played. */}
          <svg viewBox={`-8 -16 ${W + 16} ${H + 36}`} className="rw-spark" preserveAspectRatio="xMidYMid meet">
            <defs>
              <linearGradient id="rwFillGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--green-300)" stopOpacity="0.30" />
                <stop offset="100%" stopColor="var(--green-300)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <line x1={0} y1={avgY} x2={W} y2={avgY} className="rw-avgline" />
            <path d={fill} className="rw-sparkfill" />
            <path d={path} className="rw-sparkline" />
            <circle cx={hx} cy={hy} r={9} className="rw-dot-ring hi" />
            <circle cx={lx} cy={ly} r={9} className="rw-dot-ring lo" />
            <circle cx={hx} cy={hy} r={5} className="rw-dot hi" />
            <circle cx={lx} cy={ly} r={5} className="rw-dot lo" />
          </svg>
          {/* Legend as three real figures, not colour keys with text. */}
          <div className="rw-legend">
            <div className="rw-leg hi">
              <div className="rw-leg-v">{hi}</div>
              <div className="rw-leg-l">Best</div>
              <div className="rw-leg-d">{shortDate(d.trend[hiIdx].date)}</div>
            </div>
            <div className="rw-leg">
              <div className="rw-leg-v">{d.avgPoints.toFixed(1)}</div>
              <div className="rw-leg-l">Average</div>
              <div className="rw-leg-d">{d.rounds} rounds</div>
            </div>
            <div className="rw-leg lo">
              <div className="rw-leg-v">{lo}</div>
              <div className="rw-leg-l">Low</div>
              <div className="rw-leg-d">{shortDate(d.trend[loIdx].date)}</div>
            </div>
          </div>
        </div>
      );
    }

    case "best":
    case "worst": {
      const round = kind === "best" ? d.bestRound! : d.worstRound!;
      const card = kind === "best" ? d.bestCard : d.worstCard;
      return (
        <>
          <div className="rw-round">
            <div className="rw-fig">{round.points}</div>
            <div className="rw-round-meta">
              <div className="rw-round-u">points</div>
              <div className="rw-round-d">{shortDate(round.date)} · {round.courseName}</div>
            </div>
          </div>
          {card
            ? <Scorecard card={card} highlight={kind} />
            : (
              // THE COMMON CASE (only 8 of 19 golfers have cards at both ends):
              // say so plainly rather than rendering an empty grid.
              <div className="rw-nocard">Scores were entered as a round total, so there's no hole-by-hole card for this one.</div>
            )}
        </>
      );
    }

    case "holes": {
      const fav = d.favoriteHole!;
      const nem = d.nemesisHole!;
      // Each tile carries a photo OF THAT HOLE where one exists -- this is the
      // card most improved by real imagery, since it is about specific holes.
      const tile = (h: typeof fav, cls: "good" | "bad", tag: string) => (
        <div className={`rw-hole ${cls}`}>
          {holeImg(h.courseName, h.hole) ? (
            <div className="rw-hole-img">
              <img src={holeImg(h.courseName, h.hole)!} alt="" loading="lazy" />
            </div>
          ) : null}
          <div className="rw-hole-c">
            <div className="rw-hole-tag">{tag}</div>
            <div className="rw-hole-n">{h.hole}</div>
            <div className="rw-hole-avg">{h.avgPoints.toFixed(2)} pts</div>
            <div className="rw-hole-sub">{h.par ? `Par ${h.par} · ` : ""}{h.rounds} rounds</div>
          </div>
        </div>
      );
      return (
        <div className="rw-holes">
          {tile(fav, "good", "Favorite")}
          {tile(nem, "bad", "Nemesis")}
        </div>
      );
    }

    case "skins":
      // The DOLLARS are the hero -- the skin count is the mechanism, the money
      // is the story. (Previously two equal stats, which flattened both.)
      return (
        <>
          <div className="rw-money">
            <span className="rw-cur">$</span>
            <span className="rw-fig">{Math.round(d.skinsDollars).toLocaleString()}</span>
          </div>
          <div className="rw-hero-unit">
            {d.skins} {d.skins === 1 ? "skin" : "skins"} · {d.skinsEvents} {d.skinsEvents === 1 ? "round" : "rounds"}
          </div>
        </>
      );

    case "birdies":
      return (
        <>
          {/* No big-number block here: the board below already states the
              figure on the member's own row, and stacking both clipped the
              7th row off the bottom of the card. The rank line carries the
              context the number alone would have. */}
          {/* No standalone figure: the headline now states the count, and the
              member's own board row repeats it a third time. Only the rank --
              which neither of those carries -- is left here. */}
          <div className="rw-rankline">
            <span className="rw-rankline-l">
              {d.birdieRank === 1 && !d.birdieWindow.find((r) => r.isMe)?.tied
                ? "League leader"
                : `${d.birdieWindow.find((r) => r.isMe)?.tied ? "T" : ""}${d.birdieRank} of ${d.birdieField} in the league`}
            </span>
          </div>
          {/* Snapshot, not the full list: 3 above and 3 below. Rendered with
              the REAL leaderboard classes (.lb-row / .lb-rank-cell /
              .lb-name-* / .lb-score-*) inside a .finalboard shell -- the same
              board the highlights round-recap uses for its final standings, so
              a league board looks like a league board everywhere in the app.
              `.me-row` is the app-wide "that's me" gold accent. */}
          <div className="finalboard rw-board">
            {d.birdieWindow.map((r) => (
              <div key={r.golferId} className={`lb-row${r.isMe ? " me-row" : ""}`}>
                <div className={`lb-rank-cell${r.rank === 1 ? " r1" : r.rank === 2 ? " r2" : r.rank === 3 ? " r3" : ""}`}>
                  {r.tied ? "T" : ""}{r.rank}
                </div>
                <div className="lb-name-cell">
                  <div className="lb-name-main">{r.isMe ? "You" : r.name}</div>
                  <div className="lb-name-sub">{r.holes} holes</div>
                </div>
                <div className="lb-score-cell">
                  <div className="lb-score-big">{r.value}</div>
                  <div className="lb-score-label">{r.value === 1 ? "birdie" : "birdies"}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      );

    case "partner": {
      const p = d.topPartner!;
      return (
        <>
          <div className="rw-partner-n">{p.name}</div>
          {/* The rounds-together figure is the hero of this card. */}
          <div className="rw-partner-rounds">
            <span className="rw-partner-big">{p.rounds}</span>
            <span className="rw-partner-unit">rounds together</span>
          </div>
          <div className="rw-note">of your {d.partnerRounds} paired rounds</div>
          {/* Partnership quality -- shown ONLY when the sample supports it
              (verdict is null below MIN_PARTNER_COMPARE on either side). */}
          {p.verdict && p.avgWith != null && p.avgWithout != null ? (
            <div className={`rw-pv ${p.verdict}`}>
              <div className="rw-pv-cmp">
                <div className="rw-pv-col">
                  <div className="rw-pv-v">{p.avgWith.toFixed(1)}</div>
                  <div className="rw-pv-l">with {p.firstName}</div>
                </div>
                <div className="rw-pv-col">
                  <div className="rw-pv-v">{p.avgWithout.toFixed(1)}</div>
                  <div className="rw-pv-l">everyone else</div>
                </div>
              </div>
              <div className="rw-pv-verdict">
                {p.verdict === "better"
                  ? `You average ${Math.abs(p.delta!).toFixed(1)} more points with ${p.firstName}`
                  : p.verdict === "worse"
                    ? `You average ${Math.abs(p.delta!).toFixed(1)} fewer points with ${p.firstName}`
                    : `Your scoring is about the same either way`}
              </div>
            </div>
          ) : null}
        </>
      );
    }

    case "grind": {
      const g = d.grind!;
      // Two bars scaled to the longer streak, so the gap is the message.
      const max = Math.max(g.streak, g.benchmarkStreak, 1);
      const bar = (label: string, value: number, mine: boolean) => (
        <div className={`rw-gr-row${mine ? " me" : ""}`}>
          <div className="rw-gr-name">{label}</div>
          <div className="rw-gr-track">
            <div className="rw-gr-fill" style={{ width: `${Math.max(6, (value / max) * 100)}%` }}>
              <span className="rw-gr-v">{value}</span>
            </div>
          </div>
        </div>
      );
      return (
        <>
          <div className="rw-gr">
            {bar("You", g.streak, true)}
            {bar(g.benchmarkName, g.benchmarkStreak, false)}
          </div>
          {/* Rates, not raw counts: the two golfers play different numbers of
              holes, so "37 in 396" vs "22 in 360" needs mental arithmetic to
              compare. Percentages are directly comparable. The label sits
              BELOW the figures -- it describes what they are, so it reads as a
              caption rather than a heading for the bars above. */}
          <div className="rw-gr-rates">
            <span><b>{(g.rate * 100).toFixed(1)}%</b> of your holes</span>
            <span className="rw-gr-vs">vs</span>
            <span><b>{(g.benchmarkRate * 100).toFixed(1)}%</b> of {g.benchmarkName}'s</span>
          </div>
          <div className="rw-gr-unit">Blow-up hole rate</div>
        </>
      );
    }

    case "recap":
      return (
        <div className="rw-recap">
          <div className="rw-recap-year">{d.season}</div>
          <div className="rw-recap-word">REPORT CARD</div>
          <div className="rw-recap-name">{d.fullName}</div>
          {/* 3x3, RESULTS FIRST: the top row is what the year was actually
              worth (1st / 2nd / skins), with medal colouring on the finishes;
              then volume, then scoring. Nine figures fill the grid exactly --
              eight would leave a dead cell. */}
          <div className="rw-recap-grid">
            <div className="rw-rc"><div className="rw-rc-v gold">{d.firsts}</div><div className="rw-rc-l">1st place</div></div>
            <div className="rw-rc"><div className="rw-rc-v silver">{d.seconds}</div><div className="rw-rc-l">2nd place</div></div>
            <div className="rw-rc"><div className="rw-rc-v">{d.skins}</div><div className="rw-rc-l">Skins won</div></div>
            <div className="rw-rc"><div className="rw-rc-v">{d.rounds}</div><div className="rw-rc-l">Rounds</div></div>
            <div className="rw-rc"><div className="rw-rc-v">{d.avgGross != null ? d.avgGross.toFixed(0) : "–"}</div><div className="rw-rc-l">Avg score</div></div>
            <div className="rw-rc"><div className="rw-rc-v">{d.birdies}</div><div className="rw-rc-l">Birdies</div></div>
            <div className="rw-rc"><div className="rw-rc-v">{d.avgPoints.toFixed(1)}</div><div className="rw-rc-l">Avg pts</div></div>
            <div className="rw-rc"><div className="rw-rc-v">{d.bestRound!.points}</div><div className="rw-rc-l">Best</div></div>
            <div className="rw-rc"><div className="rw-rc-v">{d.worstRound!.points}</div><div className="rw-rc-l">Worst</div></div>
          </div>
          <div className="rw-recap-foot">Saturday School</div>
        </div>
      );
  }
}

// Copy per card: a SECTION label (small, top-left -- a chapter marker), a
// HEADLINE (large, directly above the stats -- the card's actual title), and a
// CAPTION (the so-what, at the bottom).
//
// Why three tiers: the title used to live only in the 15px top-left eyebrow,
// which is easy to miss -- a real problem for this league's older members.
// Simply enlarging that corner text would have been the lazy fix; moving the
// title down to where the eye already is (and leaving a quiet section marker
// above) is the legible one.
//
// VOICE: SECOND PERSON, ALWAYS. This reel is shown to the golfer it is about,
// so it addresses them directly -- "You played 34 rounds", never "Joe played 34
// rounds". Talking about the viewer in the third person reads like a report
// written about someone else, and it clashed with the UI around it (the birdie
// table has always said "You"). The ONLY places a name appears are:
//   - the intro ("Joe, here's your year.") -- a greeting, addressed TO them
//   - the partner's name (a different person, correctly third person)
//   - the recap card's byline + share image (an artifact meant to leave the
//     phone, where the name is the whole point of identifying whose year it is)
// Captions stay self-contained (the highlights caption rule): each states
// who/what/so-what without leaning on the tiers above it.
interface CardCopy { section: string; headline: string; sub?: string; caption: string }

// Caption rule, learned the hard way: the figure is already on screen in
// 90pt type. A caption that repeats it ("You played 29 rounds and 522 holes")
// is wasted space and reads like a spreadsheet footnote. Every caption below
// adds something the number CANNOT show -- context, comparison, consequence,
// or a bit of warmth. If a caption can be deleted without losing meaning, it
// should be.
function cardCopy(kind: RewindCardKind, d: RewindData): CardCopy {
  switch (kind) {
    case "intro":
      return { section: "", headline: "", caption: "" };

    case "overview": {
      // Context the raw totals can't carry: how often that actually is.
      const perMonth = d.rounds / 12;
      const cadence = perMonth >= 2.5 ? "most weekends of the year"
        : perMonth >= 1.5 ? "a couple of weekends a month"
        : perMonth >= 0.8 ? "about once a month"
        : "when you could get out";
      return {
        section: "Overview",
        headline: "Your year consisted of",
        caption: `That's ${cadence} — and roughly ${d.miles != null ? `${d.miles.toFixed(0)} miles` : "a long way"} of golf.`,
      };
    }

    case "months": {
      const played = d.byMonth.filter((m) => m.rounds > 0).length;
      return {
        section: "Overview",
        headline: "The year at a glance",
        sub: "Rounds played each month",
        caption: d.busiestMonth
          ? `${d.busiestMonth} was your heaviest stretch. You teed it up in ${played} of 12 months.`
          : `No single month ran away with it — you teed it up in ${played} of 12.`,
      };
    }

    case "trend": {
      const first = d.trend.slice(0, Math.ceil(d.trend.length / 2));
      const second = d.trend.slice(Math.ceil(d.trend.length / 2));
      const avg = (a: typeof first) => a.reduce((s, r) => s + r.points, 0) / Math.max(1, a.length);
      const delta = avg(second) - avg(first);
      const dir = Math.abs(delta) < 0.8 ? "steady" : delta > 0 ? "up" : "down";
      const spread = Math.max(...d.trend.map((r) => r.points)) - Math.min(...d.trend.map((r) => r.points));
      return {
        section: "Performance",
        headline: "So how did you play?",
        sub: "Stableford points, round by round",
        caption: dir === "up"
          ? "You finished the year stronger than you started it."
          : dir === "down"
            ? "Your sharpest golf came early — the back half asked harder questions."
            : spread >= 18
              ? "Right around the same average all year, by way of some wild swings."
              : "Remarkably level all year. You knew what you were going to shoot.",
      };
    }

    case "best":
      return {
        section: "Highs & Lows",
        headline: "Your best round",
        caption: `Nothing else came close${d.bestRound!.points - d.avgPoints >= 6 ? " — a full gear above your average" : ""}.`,
      };

    case "worst":
      return {
        section: "Highs & Lows",
        headline: "Your worst round",
        caption: "Every year has one. This was yours, and you kept showing up.",
      };

    case "holes": {
      const gap = d.favoriteHole!.avgPoints - d.nemesisHole!.avgPoints;
      return {
        section: "Highs & Lows",
        headline: "Easiest and hardest holes",
        // The course MUST be named: a season can span several courses and hole
        // 7 at Strawberry is not hole 7 at Oak Creek. Both holes are scoped to
        // the golfer's most-played course (see buildRewind).
        sub: d.favoriteHole!.courseName,
        caption: `Nearly ${gap.toFixed(1)} points a round separates them. One you can play in your sleep; the other you'll be thinking about on the drive over.`,
      };
    }

    case "skins": {
      const perRound = d.skinsEvents > 0 ? d.skinsDollars / d.skinsEvents : 0;
      return {
        section: "The Money",
        headline: `Skins won in '${String(d.season).slice(2)}`,
        caption: d.skins >= 10
          ? `You were a problem in the skins game this year — about ${money(perRound)} every time you cashed.`
          : `Not a fortune, but it spends the same.`,
      };
    }

    case "birdies": {
      const me = d.birdieWindow.find((r) => r.isMe);
      const lead = d.birdieRank === 1 && !me?.tied;
      const top = d.birdieWindow[0];
      const chase = !lead && top && !top.isMe ? top.value - d.birdies : 0;
      return {
        section: "The Field",
        headline: `You made ${d.birdies} gross ${d.birdies === 1 ? "birdie" : "birdies"} or better this year`,
        caption: lead
          ? "Nobody in the league made more. That's the outright lead."
          : chase > 0
            ? `${chase} more and you'd have passed ${top.firstName}.`
            : "Gross birdies count the same whatever your handicap.",
      };
    }

    case "partner": {
      const p = d.topPartner!;
      const share = d.partnerRounds > 0 ? Math.round((p.rounds / d.partnerRounds) * 100) : 0;
      // The partner IS a third person -- their name is correct here.
      if (p.verdict === "better") {
        return { section: "The Field", headline: "Your go-to playing partner",
          caption: `Whatever ${p.firstName} is doing, keep him in your group.` };
      }
      if (p.verdict === "worse") {
        return { section: "The Field", headline: "Your go-to playing partner",
          caption: `Great company, tougher scoring. Make of that what you will.` };
      }
      return { section: "The Field", headline: "Your go-to playing partner",
        caption: `Roughly ${share}% of your paired rounds this year were alongside ${p.firstName}.` };
    }

    case "grind": {
      const g = d.grind!;
      const diff = Math.abs(g.streak - g.benchmarkStreak);
      return {
        section: "The Field",
        headline: `Did you grind harder than ${g.benchmarkName}?`,
        sub: "Consecutive holes without a blow-up",
        caption: g.beat
          ? `Yes — by ${diff} hole${diff === 1 ? "" : "s"}. ${g.benchmarkName} will want a word.`
          : diff === 0
            ? `Dead heat. Neither of you blinked first.`
            : diff <= 5
              ? `Close — ${g.benchmarkName} held on for ${diff} more.`
              : `Not this year. ${g.benchmarkName} is the league's most stubborn scorer.`,
      };
    }

    case "recap":
      return { section: "", headline: "", caption: "" };
  }
}

// Colour grade per card. The "reflect" card cools rather than going red -- a
// low round is not a failure state; money/field cards warm toward gold.
const GRADE: Partial<Record<RewindCardKind, "cool" | "warm">> = {
  worst: "cool",
  skins: "warm",
  birdies: "warm",
  partner: "warm",
  grind: "warm",
};

export function RewindViewer({ data, holeImages = [], onClose, onComplete }: {
  data: RewindData;
  /** hole_images rows -- artistic photos become card backgrounds. */
  holeImages?: any[];
  onClose: () => void;
  onComplete?: () => void;
}) {
  const cards = useMemo(() => rewindCards(data), [data]);

  // Artistic photos for the golfer's home course, used as card backgrounds and
  // on the favourite/nemesis tiles. Falls back to any artistic shot on the
  // course, then to the house gradient (.rw-nophoto) -- never a flat fill.
  const course = data.favoriteHole?.courseName || data.bestRound?.courseName || null;
  const artistic = useMemo(() => (holeImages || []).filter(
    (im: any) => im.public_url && (im.view_type == null || im.view_type === "artistic"),
  ), [holeImages]);
  const holeImg = useMemo(() => (courseName: string, hole: number): string | null => {
    const exact = artistic.find((im: any) => im.course_name === courseName && im.hole_number === hole);
    if (exact) return exact.public_url;
    const anyOnCourse = artistic.find((im: any) => im.course_name === courseName);
    return anyOnCourse ? anyOnCourse.public_url : null;
  }, [artistic]);
  // BACKGROUND SELECTION, by meaning where there is one.
  // Round-robin by card index was arbitrary: the best-round card could show a
  // hole the golfer never mentioned. Cards that are ABOUT a specific hole or
  // round now show that hole; the rest fall back to a stable rotation so the
  // photo still changes as the reel advances and never flickers mid-card.
  const bgFor = useMemo(() => {
    const pool = course ? artistic.filter((im: any) => im.course_name === course) : artistic;
    const onCourse = (courseName: string, hole: number | null): string | null => {
      if (hole == null) return null;
      const hit = artistic.find((im: any) => im.course_name === courseName && im.hole_number === hole);
      return hit ? hit.public_url : null;
    };
    // The hole that best represents each card, where one exists.
    const anchor = (kind: RewindCardKind): string | null => {
      switch (kind) {
        // Best/worst: the hole where the round turned -- the player's highest
        // (or lowest) scoring hole on that card.
        case "best": {
          const c = data.bestCard;
          if (!c || !data.bestRound) return null;
          const top = [...c].filter((h) => h.points != null)
            .sort((a, b) => (b.points ?? 0) - (a.points ?? 0))[0];
          return onCourse(data.bestRound.courseName, top?.hole ?? null);
        }
        case "worst": {
          const c = data.worstCard;
          if (!c || !data.worstRound) return null;
          const low = [...c].filter((h) => h.points != null)
            .sort((a, b) => (a.points ?? 0) - (b.points ?? 0))[0];
          return onCourse(data.worstRound.courseName, low?.hole ?? null);
        }
        // The holes card is about the favourite -- show it.
        case "holes":
          return data.favoriteHole ? onCourse(data.favoriteHole.courseName, data.favoriteHole.hole) : null;
        default:
          return null;
      }
    };
    return (idx: number, kind: RewindCardKind): string | null =>
      anchor(kind) || (pool.length ? pool[idx % pool.length].public_url : null);
  }, [artistic, course, data]);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const reduced = useMemo(() => prefersReducedMotion(), []);

  // Fires onComplete the first time the last card is reached. The caller uses
  // this to move the entry point to Settings-only (per the spec: once someone
  // has gone through every card, the leaderboard banner retires).
  const completedRef = useRef(false);
  useEffect(() => {
    if (i === cards.length - 1 && !completedRef.current) {
      completedRef.current = true;
      onComplete?.();
    }
  }, [i, cards.length, onComplete]);

  const go = useCallback((dir: 1 | -1) => {
    setI((prev) => {
      const next = prev + dir;
      if (next < 0) return 0;
      if (next >= cards.length) { onClose(); return prev; }
      return next;
    });
  }, [cards.length, onClose]);

  // Auto-advance. Skipped entirely under reduced motion and while paused.
  useEffect(() => {
    if (paused || reduced) return;
    const kind = cards[i];
    const t = setTimeout(() => go(1), DUR[kind]);
    return () => clearTimeout(t);
  }, [i, paused, reduced, cards, go]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  // Pointer: hold-to-pause + tap zones + swipe-down-to-close, matching the
  // highlights viewer's contract exactly.
  // `down` gates everything: without it the first pointermove after mount is
  // measured against a stale origin, dy clears the drag threshold, and the
  // release takes the swipe branch instead of navigating -- which ate the very
  // first tap of every reel (caught in a browser pass; tsc cannot see it).
  const press = useRef<{ t: number; x: number; y: number; held: boolean; down: boolean }>(
    { t: 0, x: 0, y: 0, held: false, down: false },
  );
  const holdTimer = useRef<any>(null);

  const onDown = (e: any) => {
    press.current = { t: Date.now(), x: e.clientX, y: e.clientY, held: false, down: true };
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => {
      press.current.held = true;
      setPaused(true);
    }, HOLD_MS);
  };
  const onMove = (e: any) => {
    if (!press.current.down) return; // hover / stray move: not a gesture
    const dy = e.clientY - press.current.y;
    const dx = e.clientX - press.current.x;
    if (!dragging && dy > 12 && Math.abs(dy) > Math.abs(dx)) {
      setDragging(true);
      if (holdTimer.current) clearTimeout(holdTimer.current);
    }
    if (dragging) setDragY(Math.max(0, dy));
  };
  const finish = (e: any) => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    if (!press.current.down) return; // release without a matching press
    press.current.down = false;
    const wasHeld = press.current.held;
    const wasDragging = dragging;
    const dy = dragY;
    setPaused(false);
    setDragging(false);
    setDragY(0);
    if (wasDragging) {
      if (dy > 110) onClose();
      return;
    }
    // A hold's release never navigates.
    if (wasHeld) return;
    const w = window.innerWidth;
    const x = e.clientX ?? w / 2;
    if (x < w / 3) go(-1);
    else if (x > (w * 2) / 3) go(1);
    // centre third: deliberately nothing
  };

  const kind = cards[i];
  const copy = cardCopy(kind, data);
  const isFull = kind === "intro" || kind === "recap";
  const bg = bgFor(i, kind);
  // Cards whose visual IS the content need the vertical room; the rest stay
  // bottom-anchored so the reel keeps one rhythm.
  const isTall = kind === "best" || kind === "worst" || kind === "birdies" || kind === "months" || kind === "trend";

  const node = (
    <div className="hl-overlay rw-overlay">
      <div
        className={`viewer rw-viewer${paused ? " paused" : ""}${dragging ? " dragging" : ""}`}
        style={dragging ? { transform: `translateY(${dragY}px) scale(${Math.max(0.88, 1 - dragY / 1400)})`, borderRadius: 22, opacity: Math.max(0.5, 1 - dragY / 700) } : undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        {/* Background: a real course photo, blurred + graded. The flat
            gradient this replaced was the single biggest "unfinished" tell. */}
        {bg ? (
          // `key` on the card index remounts the img each card, which restarts
          // the Ken Burns drift + cross-fade from the top. Without it the
          // browser keeps the old element and the animation never replays.
          <div className="rw-photo" key={`bg${i}`}>
            <img src={bg} alt="" className={`rw-ken k${i % 4}`} />
          </div>
        ) : (
          <div className="rw-nophoto" />
        )}
        <div className={`rw-grade${GRADE[kind] ? ` ${GRADE[kind]}` : ""}`} />
        <div className="rw-grain" />

        {/* progress pips -- one per card, reusing the highlights classes */}
        <div className="v-progress">
          {cards.map((c, idx) => (
            <div key={c} className="seg-bar auto">
              <span
                style={{
                  width: idx < i ? "100%" : idx === i ? undefined : 0,
                  animation: idx === i && !reduced ? `rwFill ${DUR[c]}ms linear forwards` : undefined,
                }}
              />
            </div>
          ))}
        </div>

        <div className="v-topbar">
          {/* Section label only -- a quiet chapter marker. The card's title
              lives in .rw-head below, where it is actually legible. */}
          <div className="v-eyebrow">{copy.section}</div>
          <button className="v-ico" onClick={(e) => { e.stopPropagation(); onClose(); }} aria-label="Close">
            <svg viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>

        <div className={`rw-body${isFull ? " full" : ""}${isTall ? " tall" : ""} k-${kind}`}>
          {copy.headline ? (
            <div className="rw-head">
              <div className={`rw-head-t ${headSizeClass(copy.headline)}`}>{copy.headline}</div>
              {copy.sub ? <div className="rw-head-s">{copy.sub}</div> : null}
            </div>
          ) : null}
          <div className="rw-mid">
            <CardBody kind={kind} d={data} holeImg={holeImg} />
          </div>
          {copy.caption ? (
            <div className="rw-foot">
              <div className={`beat-cap ${capSizeClass(copy.caption)}`}>{copy.caption}</div>
            </div>
          ) : null}
        </div>

        {/* The recap card is the shareable one. */}
        {kind === "recap" && (
          <div className="rw-share-row">
            <button
              className="act rw-share"
              onClick={(e) => { e.stopPropagation(); onShare(data); }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7" /><path d="M12 15V3" /><path d="M8 7l4-4 4 4" />
              </svg>
              <span className="n">Share</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return ReactDOM.createPortal(node, document.body);
}

// Share uses the Web Share API with a rendered PNG when available, falling
// back to text. The canvas composer lives in rewindShareImage.ts so this
// component stays render-only.
async function onShare(d: RewindData) {
  const { composeRewindShareImage } = await import("./rewindShareImage");
  try {
    const blob = await composeRewindShareImage(d);
    const file = blob ? new File([blob], `report-card-${d.season}.png`, { type: "image/png" }) : null;
    const nav: any = navigator;
    if (file && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], title: `${d.season} Report Card` });
      return;
    }
    if (blob) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `report-card-${d.season}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
    if (nav.share) await nav.share({ title: `${d.season} Report Card`, text: `${d.fullName} — ${d.season}: ${d.rounds} rounds, ${d.avgPoints.toFixed(1)} avg points, ${d.skins} skins.` });
  } catch (_: any) {
    // user cancelled the share sheet, or no share target -- nothing to report
  }
}
