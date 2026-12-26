import { useEffect, useState } from "react";
import { DAY_MS, GRACE_MS, PREMIUM_MS, premiumUsd } from "../lib/names";
import { usd } from "../lib/format";

/**
 * The premium after a name lapses halves every day for 21 days. Showing the curve
 * with today's point on it answers the only question that matters: wait, or buy now.
 */
export function PremiumCurve({ expires, yearly }: { expires: number; yearly: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);

  const start = expires + GRACE_MS;
  const end = start + PREMIUM_MS;
  const days = PREMIUM_MS / DAY_MS;
  const top = premiumUsd(expires, start + 60_000) + yearly;
  const pts: string[] = [];
  const W = 320, H = 92;
  for (let i = 0; i <= 84; i++) {
    const t = start + (i / 84) * PREMIUM_MS;
    const v = premiumUsd(expires, t) + yearly;
    // log scale, otherwise the first day flattens the rest of the curve
    const y = H - (Math.log10(Math.max(v, 1)) / Math.log10(Math.max(top, 10))) * (H - 8) - 4;
    pts.push(`${(i / 84) * W},${y.toFixed(1)}`);
  }
  const k = Math.min(1, Math.max(0, (now - start) / PREMIUM_MS));
  const nowPrice = premiumUsd(expires, now) + yearly;
  const nowY = H - (Math.log10(Math.max(nowPrice, 1)) / Math.log10(Math.max(top, 10))) * (H - 8) - 4;
  const left = Math.max(0, end - now);
  const tomorrow = premiumUsd(expires, now + DAY_MS) + yearly;

  return (
    <div className="premium">
      <div className="premium-top">
        <div>
          <span className="muted small">Price right now</span>
          <b className="tnum premium-now">{usd(nowPrice)}</b>
        </div>
        <div className="right">
          <span className="muted small">Tomorrow</span>
          <b className="tnum">{usd(tomorrow)}</b>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="premium-chart" role="img"
        aria-label={`The premium falls from ${usd(top)} to ${usd(yearly)} over ${days} days. It is ${usd(nowPrice)} now and ${usd(tomorrow)} tomorrow.`}>
        <defs>
          <linearGradient id="pfill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity=".28" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={`0,${H} ${pts.join(" ")} ${W},${H}`} fill="url(#pfill)" />
        <polyline points={pts.join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" />
        <line x1={k * W} y1="0" x2={k * W} y2={H} stroke="var(--line-2)" strokeDasharray="3 3" />
        <circle cx={k * W} cy={nowY} r="4.5" fill="var(--accent)" stroke="var(--surface)" strokeWidth="2" />
      </svg>
      <div className="premium-foot small muted">
        <span>Day {Math.floor((now - start) / DAY_MS) + 1} of {days}</span>
        <span>Normal price {usd(yearly)} in {Math.ceil(left / DAY_MS)} days</span>
      </div>
    </div>
  );
}
