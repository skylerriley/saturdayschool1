// Canvas composer for the shareable REPORT CARD summary.
//
// Same approach as shareBeatImage.ts: no DOM-screenshot library exists in this
// project (and none is allowed), so the card is re-drawn natively at 1080x1920.
// Self-contained -- no external images, so none of that file's CORS/iOS
// cache dance is needed here.
import type { RewindData } from "../../../lib/rewind";

const W = 1080;
const H = 1920;
const PAD = 72;

const SANS = "'DM Sans', sans-serif";
const SERIF = "'DM Serif Display', serif";
const GOLD = "#ffc947";
const GREEN_300 = "#5cc98a";

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function composeRewindShareImage(d: RewindData): Promise<Blob | null> {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Wait for the brand fonts so the shared image matches the app. Without
    // this the first share can render in a fallback face.
    try { await (document as any).fonts?.ready; } catch (_: any) {}

    // Background: the same radial the viewer uses for the recap card.
    const g = ctx.createRadialGradient(W / 2, 0, 0, W / 2, 0, H * 0.95);
    g.addColorStop(0, "#155c32");
    g.addColorStop(0.72, "#0a2e1a");
    g.addColorStop(1, "#071f12");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Header
    let y = 280;
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff";
    ctx.font = `170px ${SERIF}`;
    ctx.fillText(String(d.season), W / 2, y);

    y += 58;
    ctx.fillStyle = GOLD;
    ctx.font = `800 30px ${SANS}`;
    ctx.letterSpacing = "11px";
    ctx.fillText("REPORT CARD", W / 2, y);
    ctx.letterSpacing = "0px";

    y += 92;
    ctx.fillStyle = "rgba(255,255,255,.9)";
    ctx.font = `52px ${SERIF}`;
    ctx.fillText(d.fullName, W / 2, y);

    // Same six figures, same order as the in-app recap card (3 columns x 2
    // rows) so the shared image and the screen agree.
    // Results first, matching the in-app card; medal colour on the finishes.
    const SILVER = "#d6dde3";
    const stats: [string, string, string?][] = [
      [String(d.firsts), "1ST PLACE", GOLD],
      [String(d.seconds), "2ND PLACE", SILVER],
      [String(d.skins), "SKINS WON"],
      [String(d.rounds), "ROUNDS"],
      [d.avgGross != null ? d.avgGross.toFixed(0) : "–", "AVG SCORE"],
      [String(d.birdies), "BIRDIES"],
      [d.avgPoints.toFixed(1), "AVG PTS"],
      [String(d.bestRound?.points ?? "–"), "BEST"],
      [String(d.worstRound?.points ?? "–"), "WORST"],
    ];

    const COLS = 3;
    const colW = (W - PAD * 2 - 24 * (COLS - 1)) / COLS;
    const cardH = 196;
    const gy = y + 120;
    stats.forEach(([val, label, colour], idx) => {
      const col = idx % COLS;
      const row = Math.floor(idx / COLS);
      const x = PAD + col * (colW + 24);
      const cy = gy + row * (cardH + 24);
      ctx.fillStyle = "rgba(255,255,255,.07)";
      roundRect(ctx, x, cy, colW, cardH, 28);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.14)";
      ctx.lineWidth = 2;
      roundRect(ctx, x, cy, colW, cardH, 28);
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.fillStyle = colour || "#fff";
      ctx.font = `88px ${SERIF}`;
      ctx.fillText(val, x + colW / 2, cy + 108);
      ctx.fillStyle = "rgba(255,255,255,.5)";
      ctx.font = `800 19px ${SANS}`;
      ctx.letterSpacing = "2px";
      ctx.fillText(label, x + colW / 2, cy + 152);
      ctx.letterSpacing = "0px";
    });

    // Season trend sparkline
    const sparkTop = gy + 3 * (cardH + 24) + 74;
    const sparkH = 215;
    if (d.trend.length > 1) {
      const pts = d.trend.map((r) => r.points);
      const hi = Math.max(...pts);
      const lo = Math.min(...pts);
      const span = Math.max(1, hi - lo);
      const x0 = PAD + 10;
      const x1 = W - PAD - 10;
      const px = (i: number) => x0 + (i / (d.trend.length - 1)) * (x1 - x0);
      const py = (p: number) => sparkTop + sparkH - ((p - lo) / span) * sparkH;

      ctx.strokeStyle = "rgba(255,255,255,.18)";
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 10]);
      ctx.beginPath();
      ctx.moveTo(x0, py(d.avgPoints));
      ctx.lineTo(x1, py(d.avgPoints));
      ctx.stroke();
      ctx.setLineDash([]);

      // Area fill, matching the in-app chart's mass.
      const grad = ctx.createLinearGradient(0, sparkTop, 0, sparkTop + sparkH);
      grad.addColorStop(0, "rgba(92,201,138,.30)");
      grad.addColorStop(1, "rgba(92,201,138,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      d.trend.forEach((r, i) => {
        const x = px(i), yy = py(r.points);
        if (i === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      });
      ctx.lineTo(x1, sparkTop + sparkH);
      ctx.lineTo(x0, sparkTop + sparkH);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = GREEN_300;
      ctx.lineWidth = 6;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      d.trend.forEach((r, i) => {
        const x = px(i), yy = py(r.points);
        if (i === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      });
      ctx.stroke();

      const hiIdx = pts.indexOf(hi);
      const loIdx = pts.indexOf(lo);
      ctx.fillStyle = GOLD;
      ctx.beginPath(); ctx.arc(px(hiIdx), py(hi), 13, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ff8a7a";
      ctx.beginPath(); ctx.arc(px(loIdx), py(lo), 13, 0, Math.PI * 2); ctx.fill();

      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(255,255,255,.5)";
      ctx.font = `600 28px ${SANS}`;
      ctx.fillText(`${d.rounds} rounds · avg ${d.avgPoints.toFixed(1)} points`, W / 2, sparkTop + sparkH + 64);
    }

    // Footer
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(255,255,255,.4)";
    ctx.font = `600 30px ${SANS}`;
    ctx.fillText(`Saturday School · ${d.season} Report Card`, W / 2, H - 110);

    return await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), "image/png"));
  } catch (_: any) {
    return null;
  }
}
