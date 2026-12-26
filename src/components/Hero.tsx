import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useRegistry } from "../state/registry";
import { reducedMotion } from "../lib/motion";
import { TLDS, full, type Tld } from "../lib/names";
import { ago, short } from "../lib/format";
import { Avatar } from "./ui";
import { Icon } from "./icons";

/**
 * The halo itself: one ring, four arcs, one per extension. An arc is lit while its
 * extension is in the search, and brightens when a result row is pointed at, so the
 * diagram and the list are the same object.
 */
export function HaloRings({ active, hovered }: { active: Tld[]; hovered: Tld | null }) {
  const R = 380, C = 2 * Math.PI * R;          // the arc ring
  const seg = C / TLDS.length;
  return (
    <div className="rings" aria-hidden="true">
      <svg viewBox="0 0 900 900">
        <circle className="ring-base" cx="450" cy="450" r="430" />
        <circle className="ring-base" cx="450" cy="450" r="330" />
        <circle className="ring-base" cx="450" cy="450" r="236" />
        <g className="ring-spin">
          {TLDS.map((t, i) => (
            <circle key={t} className={`arc${active.includes(t) ? " lit" : ""}${hovered === t ? " hot" : ""}`}
              cx="450" cy="450" r={R} stroke={`var(--halo-${i + 1})`}
              strokeDasharray={`${seg * 0.82} ${C - seg * 0.82}`} strokeDashoffset={-seg * i} />
          ))}
        </g>
      </svg>
    </div>
  );
}

const ADDRESS = "9fUEx6G6e8stRxVjZ3E28yn4DGBZwHhjGV3cK1HkxeMj";
const POOL = "abcdefghijkmnopqrstuvwxyz0123456789";

/** One orchestrated moment on load: the address resolves, character by character, into a name. */
export function DecodeLine({ target = "you.rialo" }: { target?: string }) {
  const [out, setOut] = useState(reducedMotion() ? target : "");
  const [fade, setFade] = useState(0);
  useEffect(() => {
    if (reducedMotion()) { setOut(target); setFade(1); return; }
    let locked = 0, timer = 0;
    const tick = () => {
      const noise = [...target.slice(locked)].map((c) => (c === "." ? "." : POOL[(Math.random() * POOL.length) | 0])).join("");
      setOut(target.slice(0, locked) + noise);
      setFade(locked / target.length);
      if (locked < target.length) { locked += 1; timer = window.setTimeout(tick, 95); }
    };
    timer = window.setTimeout(tick, 620);
    return () => clearTimeout(timer);
  }, [target]);
  return (
    <p className="decode" aria-hidden="true">
      <span className="decode-from" style={{ opacity: 1 - fade * 0.8 }}>{ADDRESS}</span>
      <span className="decode-bar" />
      <span className="decode-to mono">{out}</span>
    </p>
  );
}

/** A quiet strip of the latest names registered or renewed. Pauses on hover and when
 *  asked to reduce motion. The label says what the list is, not how fresh it is: entries
 *  carry their own age, and the newest can be weeks old on a quiet week. */
export function LiveStrip() {
  const reg = useRegistry();
  const [paused, setPaused] = useState(false);
  const items = reg.activity(40).filter((a) => a.kind === "registered" || a.kind === "renewed").slice(0, 10);
  if (items.length < 4) return null;
  const run = [...items, ...items];
  // The pulse means "something is happening now", so it only runs when the registry is
  // connected and the newest entry really is from the last couple of days.
  const live = reg.ready && Date.now() - items[0].at < 48 * 3600 * 1000;
  return (
    <div className="strip" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <span className={`strip-label${live ? " live" : ""}`}><span className="dot" />Latest names</span>
      <div className="strip-mask">
        <ul className={`strip-run${paused || reducedMotion() ? " paused" : ""}`}>
          {run.map((a, i) => {
            const parts = a.name.split(".");
            const rec = reg.get(parts[parts.length - 2], parts[parts.length - 1] as Tld);
            return (
              <li key={a.tx + i}>
                <Avatar rec={rec} label={a.name} size={22} />
                <Link to={`/${parts.slice(-2).join(".")}`} className="mono">{a.name}</Link>
                <span className="muted tiny">{ago(a.at)}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** Three numbers that make the registry feel alive. Counts up once on view. */
export function HeroStats() {
  const reg = useRegistry();
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 30_000); return () => clearInterval(t); }, []);
  const stats = useMemo(() => {
    void tick;
    const t = reg.total();
    return [
      { k: "Names registered", v: t.names.toLocaleString("en-US"), s: TLDS.map((x) => `.${x}`).join(" ") },
      { k: "Subnames", v: t.subnames.toLocaleString("en-US"), s: "free under any name you own" },
      { k: "Agents with limits", v: t.agents.toLocaleString("en-US"), s: "every call checked by Latch" },
    ];
  }, [reg, tick]);
  return (
    <dl className="hstats">
      {stats.map((s) => (
        <div key={s.k}>
          <dt>{s.k}</dt>
          <dd><span className="tnum">{s.v}</span><small className="muted">{s.s}</small></dd>
        </div>
      ))}
    </dl>
  );
}

/** Small card used on the landing page to show a real profile. */
export function SampleProfile({ label, tld }: { label: string; tld: Tld }) {
  const reg = useRegistry();
  const r = reg.get(label, tld);
  if (!r) return null;
  return (
    <Link className="sample" to={`/${full(label, tld)}`} viewTransition>
      <Avatar rec={r} label={full(label, tld)} size={40} />
      <div>
        <b className="mono">{full(label, tld)}</b>
        <small className="muted">{r.records.description || short(r.owner, 6)}</small>
      </div>
      <Icon name="arrow" size={16} />
    </Link>
  );
}
