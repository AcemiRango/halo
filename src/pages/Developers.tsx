import { useState } from "react";
import { Link } from "react-router-dom";
import { Copy } from "../components/ui";
import { Icon, type IconName } from "../components/icons";
import { useRegistry } from "../state/registry";
import { isAccount } from "../lib/format";
import { env } from "../chain/rialo";
import { latchMcpConfig } from "../components/Agents";
import { gatewayMcpConfig, useGateway } from "../state/gateway";
import { useReveal } from "../lib/motion";

const RESOLVE = `// Any app: resolve names with one HTTP call
const state = await fetch("${env.api || "https://api.your-halo-domain"}/api/state").then(r => r.json());
const owner = state.names["nova.rialo"]?.records.rialo;

// On chain (once the Halo program is live), with @rialo/ts-cdk
import { createRialoClient, getDefaultRialoClientConfig, PublicKey } from "@rialo/ts-cdk";
const [namePda] = PublicKey.findProgramAddress(["name", "rialo", "nova"], HALO_PROGRAM_ID);
const account = await createRialoClient(getDefaultRialoClientConfig("devnet")).getAccountInfo(namePda);`;

const TOOLS: [string, string][] = [
  ["halo_whoami", "The agent's name, owner, limits and budget left"],
  ["halo_search", "Status and price of a name on every extension"],
  ["halo_resolve", "Name or subname to Rialo address"],
  ["halo_reverse", "Rialo address to primary name"],
  ["halo_quote", "Price for a list of names and years"],
  ["halo_register", "Register names, checked by policy and Latch"],
  ["halo_renew", "Renew names, checked by policy and Latch"],
  ["halo_set_records", "Update bio, links and avatar, checked by policy and Latch"],
];

const RIALO: [IconName, string, string][] = [
  ["wallet", "Frost and the wallet standard", "Wallet discovery, connect and message signing for every write."],
  ["code", "ts-cdk", "Program addresses, transactions and RPC. See src/chain/rialo.ts."],
  ["lock", "REX", "Names are encrypted until the registration lands, and private records stay encrypted."],
  ["refresh", "Reactive workflows", "Auto renew and expiry timers without keeper bots."],
  ["badge", "Web calls", "X, GitHub and website checks run over HTTPS inside the transaction."],
  ["zap", "Oracle registry and Stake for Service", "USD prices paid in RLO, and network fees sponsored for users."],
  ["shield", "Latch", "Every agent call passes the Halo Gateway, a Latch that enforces filters in a TEE and holds the secret Halo trusts. Owners can also run their own Latch. Later, Latch's /proxy/rpc route can sign Rialo transactions for agents."],
];

export default function Developers() {
  const reg = useRegistry();
  const [addr, setAddr] = useState("");
  const [out, setOut] = useState<React.ReactNode>(null);
  const { gateway } = useGateway();
  const cfg = gateway ? gatewayMcpConfig(gateway, "halo_sk_YOUR_AGENT_KEY") : latchMcpConfig();
  const tools = useReveal<HTMLDivElement>();
  const rialo = useReveal<HTMLUListElement>();
  return (
    <div className="page narrow">
      <div className="page-head"><div><h1>Build with Halo</h1></div></div>
      <p className="lede">Show names instead of addresses, let people pay <span className="mono">nova.rialo</span> directly, and give AI agents a name with limits they can't break.</p>

      {/* Two jobs bring people here, and they need different halves of this page. */}
      <div className="dev-start">
        <a className="dev-card" href="#resolve">
          <span className="set-ic"><Icon name="search" size={18} /></span>
          <b>Resolve a name</b>
          <span className="muted small">Turn <span className="mono">nova.rialo</span> into an address in your app, and an address back into a name.</span>
        </a>
        <a className="dev-card" href="#agents">
          <span className="set-ic"><Icon name="bot" size={18} /></span>
          <b>Connect an agent</b>
          <span className="muted small">Give an agent its own name over MCP, with limits it cannot talk its way past.</span>
        </a>
      </div>

      <section className="dev-sec">
        <h2 id="agents"><Icon name="bot" size={22} />Agents over MCP</h2>
        <p>Every agent created on a name gets a Halo key. By default it connects through the Halo Gateway: a shared Latch that checks each call in secure hardware and adds the secret Halo trusts, so the key is useless anywhere else. Then Halo checks the agent's name policy and the registry's own rules. Any "no" stops the call. Nobody has to set up Latch.</p>
        <div className="flow" aria-label="Request flow">
          <span>Agent</span><Icon name="arrow" size={16} /><span className="hl">Latch</span><Icon name="arrow" size={16} /><span>Halo policy</span><Icon name="arrow" size={16} /><span>Registry</span>
        </div>
        <div className="code">
          <div className="code-head"><b>MCP client config, through {gateway ? "the Halo Gateway" : "Latch"}</b><Copy text={cfg} /></div>
          <pre tabIndex={0}><code>{cfg}</code></pre>
        </div>
        <div className="tablewrap reveal" ref={tools}>
          <table><thead><tr><th>Tool</th><th>What it does</th></tr></thead>
            <tbody>{TOOLS.map(([t, d]) => <tr key={t}><td className="mono">{t}</td><td>{d}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="prompts">
          <b className="small">Try these once it's connected</b>
          <ul>
            {["Is erkan.halo available, and what would 2 years cost?",
              "Check these names on every extension: vibe, glow, noir, jade",
              "Renew every name I own that expires in the next 60 days",
              "Set my bio to \u201cbuilding on Rialo\u201d and link my GitHub",
              "Who does atlas.rialo resolve to right now?"].map((t) => (
              <li key={t}><span>{t}</span><Copy text={t} label="Copy" /></li>
            ))}
          </ul>
          <p className="muted tiny">The agent can only do what its policy allows. Anything outside it is refused and logged on the name's Agents tab.</p>
        </div>
                <p className="small muted">Create an agent from any name you own: open the name, then <b>Agents</b>. <Link to="/atlas.rialo?tab=agents">See an example</Link>.</p>
      </section>

      <section className="dev-sec">
        <h2 id="resolve"><Icon name="search" size={22} />Resolve names</h2>
        <p className="notice warn dev-note"><Icon name="info" size={18} /><span>Today every lookup answers from the Halo server. The on-chain program is still in development, so treat these calls as the server's answer, not the chain's.</span></p>
        <div className="code">
          <div className="code-head"><b>JavaScript</b><Copy text={RESOLVE} /></div>
          <pre tabIndex={0}><code>{RESOLVE}</code></pre>
        </div>
        <h3>Try a reverse lookup</h3>
        <form className="lookup" onSubmit={(e) => {
          e.preventDefault();
          const v = addr.trim();
          if (!isAccount(v)) return setOut(<span className="err">Paste a Rialo, Solana or 0x address.</span>);
          const n = reg.primaryOf(v.startsWith("0x") ? v.toLowerCase() : v);
          setOut(n ? <span>Primary name: <Link className="mono" to={`/${n}`}>{n}</Link></span> : <span className="muted">No primary name for this address.</span>);
        }}>
          <input className="input mono" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="Rialo address" aria-label="Rialo address" />
          <button className="btn">Look up</button>
        </form>
        <div className="lookup-out small">{out}</div>
      </section>

      <section className="dev-sec">
        <h2><Icon name="zap" size={22} />Rialo features Halo uses</h2>
        <ul className="tech-list reveal-children" ref={rialo}>
          {RIALO.map(([i, t, d]) => <li key={t}><span className="set-ic"><Icon name={i} size={18} /></span><div><b>{t}</b><p className="muted small">{d}</p></div></li>)}
        </ul>
      </section>

      <section className="dev-sec">
        <h2><Icon name="info" size={22} />Rules for resolvers</h2>
        <ul className="plain dots">
          <li>Lowercase and trim before lookup. Only a to z, 0 to 9 and hyphens are valid.</li>
          <li>Show a primary name only if that name points back to the same address.</li>
          <li>Treat an expired name as unresolved, even during its grace period.</li>
          <li>Treat a marked handle as the owner's own claim, not as a checked proof.</li>
        </ul>
      </section>
    </div>
  );
}
