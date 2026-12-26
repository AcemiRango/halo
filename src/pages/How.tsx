import { Link } from "react-router-dom";
import { BUNDLE_DISCOUNT, PREMIUM_START_USD } from "../lib/names";
import { usd } from "../lib/format";
import { useReveal } from "../lib/motion";

export default function How() {
  const steps = useReveal<HTMLOListElement>();
  const prices = useReveal<HTMLDivElement>();
  const rules = useReveal<HTMLUListElement>();
  return (
    <div className="page narrow">
      <div className="page-head"><div><h1>A name's life on Rialo</h1></div></div>
      <p className="lede">Every Halo name is an account on Rialo that points to an owner, a receiving address and a set of records. Here is what happens from the moment you search to the day it would expire.</p>

      {/* Says plainly whose network this is, and that Halo is not them. */}
      <a className="chain-note" href="https://rialo.io" target="_blank" rel="noreferrer noopener">
        <img src="/rialo-mark.png" alt="" width="40" height="40" />
        <span>
          <b>Rialo</b> is the network underneath. Halo is an independent name service built on it,
          not operated by the Rialo team.
          <span className="chain-link">rialo.io</span>
        </span>
      </a>

      <ol className="timeline reveal-children" ref={steps}>
        <li><b>Search once, see every extension</b><p>Type a word and Halo checks .halo, .rialo, .rlo and .ria at the same time. Taken names show who owns them and when they expire, with similar open names next to them.</p></li>
        <li><b>Sign once</b><p>Checkout is one transaction, whether you register one name or four. Your names are encrypted to the network's key until the transaction lands, so nobody can read them from the queue and register them first. Other services make you sign twice and wait a minute to get the same protection.</p></li>
        <li><b>Use it everywhere</b><p>Your primary name replaces your address in any app that resolves Halo. Add a bio, socials and links, and verify them so people know the account is really you.</p></li>
        <li><b>Let it renew itself</b><p>With auto renew on, a Rialo workflow renews the name a month before it expires. You can also renew by hand at any time, and anyone can pay to renew a name for someone else.</p></li>
        <li><b>90 days of grace</b><p>If a name lapses it stops resolving, but nobody else can register it for 90 days and it can still be renewed.</p></li>
        <li><b>21 day premium, then open</b><p>After grace, the name reopens with a {usd(PREMIUM_START_USD)} premium that halves every day, so the person who wants it most gets it first and squatters can't snipe it at midnight. After 21 days it costs the normal price.</p></li>
      </ol>

      <h2 className="mt">Prices</h2>
      <div className="tablewrap reveal" ref={prices}>
        <table className="tnum">
          <thead><tr><th>Length</th><th>Per year</th><th>Why</th></tr></thead>
          <tbody>
            <tr><td>3 characters</td><td>{usd(320)}</td><td className="muted">Very few exist, so they cost more to keep them from being hoarded</td></tr>
            <tr><td>4 characters</td><td>{usd(80)}</td><td className="muted">Scarce, still easy to remember</td></tr>
            <tr><td>5 or more</td><td>{usd(5)}</td><td className="muted">Most names</td></tr>
          </tbody>
        </table>
      </div>
      <p className="muted small">Prices are the same on all four extensions. The same name on two or more extensions in one checkout is {Math.round(BUNDLE_DISCOUNT * 100)}% off. Prices are set in dollars and paid in RLO at the oracle rate when you check out. Network fees are covered by Halo's Stake for Service paymaster.</p>

      <h2 className="mt">Rules for names</h2>
      <ul className="plain dots reveal-children" ref={rules}>
        <li>Letters a to z, digits and hyphens. No spaces, emoji or lookalike characters, so <span className="mono">rialo</span> can never be spoofed with a Cyrillic "а".</li>
        <li>3 to 32 characters, no hyphen at the start or end and no two in a row.</li>
        <li>The chain checks the same rules, so no app can register something invalid.</li>
        <li>A short list of names such as <span className="mono">rialo</span>, <span className="mono">wallet</span> and <span className="mono">support</span> is reserved to protect users from impersonation.</li>
      </ul>

      <div className="cta-band">
        <div><b>Ready to pick yours?</b><p className="muted small">It takes about a minute.</p></div>
        <Link className="btn primary" to="/">Search a name</Link>
      </div>
    </div>
  );
}
