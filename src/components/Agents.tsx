import { useState } from "react";
import { Link } from "react-router-dom";
import { useRegistry } from "../state/registry";
import { useTx } from "../state/tx";
import { useWallet } from "../wallet/WalletContext";
import { env } from "../chain/rialo";
import { ACTION_LABEL, describe, evaluate, remaining, validatePattern } from "../core/policy";
import { randomAddress } from "../core/crypto";
import { GATEWAY, type Agent, type AgentAction, type NameRecord, type Policy, type Rule } from "../core/types";
import { gatewayMcpConfig, useGateway, type Gateway } from "../state/gateway";
import { TLDS, full, validateLabel, type Tld } from "../lib/names";
import { ago, isAccount, short, usd } from "../lib/format";
import { Copy, Modal, Pill } from "./ui";
import { Icon } from "./icons";

const ACTIONS: { id: AgentAction; hint: string }[] = [
  { id: "renew", hint: "Keep names from expiring" },
  { id: "records", hint: "Update bio, links and avatar" },
  { id: "register", hint: "Buy new names within the budget" },
];

type Scope = "this" | "subs" | "custom";

export const LATCH_URL = "https://onlatch.com";
export const apiBase = () => (env.api || "https://api.your-halo-domain").replace(/\/$/, "");

export function mcpConfig(apiKey: string) {
  return JSON.stringify({ mcpServers: { halo: { type: "http", url: `${apiBase()}/mcp`, headers: { Authorization: `Bearer ${apiKey}` } } } }, null, 2);
}

/** Through Latch the agent only holds its lat_ token; Latch injects the Halo key upstream. */
export function latchMcpConfig() {
  return JSON.stringify({ mcpServers: { halo: { type: "http", url: `${LATCH_URL}/proxy/mcp`, headers: { Authorization: "Bearer lat_YOUR_LATCH_TOKEN" } } } }, null, 2);
}

/** Suggested Latch filters that mirror the Halo policy, to paste in the Latch dashboard. */
export function latchFilters(p: Policy) {
  const tools = ["halo_whoami", "halo_search", "halo_resolve", "halo_reverse", "halo_quote",
    ...(p.actions.includes("register") ? ["halo_register"] : []),
    ...(p.actions.includes("renew") ? ["halo_renew"] : []),
    ...(p.actions.includes("records") ? ["halo_set_records"] : [])];
  return [
    { type: "endpoint", mode: "allowlist", patterns: ["/mcp"] },
    { type: "method", allowed: ["POST"] },
    { type: "payload", rules: [{ path: "$.method", op: "in", value: ["initialize", "notifications/initialized", "tools/list", "tools/call", "ping"] }] },
    { type: "payload", rules: [{ path: "$.params.name", op: "in", value: tools }], when: { path: "$.method", equals: "tools/call" } },
    { type: "rate_limit", maxRequests: 30, windowSeconds: 60 },
    { type: "spend_limit", pricing: "flat", costPerRequestCents: 1, maxDailyCents: Math.max(100, Math.round(p.maxUsdPerYear * 100 / 12)) },
  ];
}

export function AgentsTab({ r, canEdit }: { r: NameRecord; canEdit: boolean }) {
  const [adding, setAdding] = useState(false);
  const live = r.agents.filter((a) => !a.revoked);
  const name = full(r.label, r.tld);
  return (
    <div className="agents">
      <div className="agents-intro">
        <span className="ben-ic"><Icon name="bot" size={22} /></span>
        <div>
          <b>Let an AI agent look after {name}</b>
          <p className="muted small">An agent gets its own name, like <span className="mono">keeper.{name}</span>, and only the permissions you give it. Every call passes the Halo Gateway on Latch in secure hardware, then Halo checks it against your limits. Nothing to set up.</p>
        </div>
        {canEdit && <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} />Add agent</button>}
      </div>

      {live.length === 0 ? (
        <div className="empty slim">
          <p className="muted">{canEdit ? "No agents yet. Add one to automate renewals or profile updates." : "This name has no agents."}</p>
        </div>
      ) : (
        <div className="agent-list">{live.map((a) => <AgentCard key={a.id} r={r} a={a} canEdit={canEdit} />)}</div>
      )}
      {live.length > 0 && <RulesPanel r={r} canEdit={canEdit} />}
      {adding && <AddAgent r={r} onClose={() => setAdding(false)} />}
    </div>
  );
}

function Budget({ a }: { a: Agent }) {
  const left = remaining(a);
  const used = a.policy.maxUsdPerYear - left;
  const pct = a.policy.maxUsdPerYear ? Math.min(100, (used / a.policy.maxUsdPerYear) * 100) : 100;
  return (
    <div className="budget">
      {/* What an owner wants to know is how much the agent can still spend, not how
          much it already has. */}
      <div className="row-between small"><span className="muted">Left this year</span><span className="tnum"><b>{usd(left)}</b> <span className="muted">of {usd(a.policy.maxUsdPerYear)}</span></span></div>
      <div className="meter" role="meter" aria-label={`Budget left this year for ${a.label}`} aria-valuetext={`${usd(used)} of ${usd(a.policy.maxUsdPerYear)}`} aria-valuemin={0} aria-valuemax={a.policy.maxUsdPerYear} aria-valuenow={used}><i style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

export function AgentCard({ r, a, canEdit }: { r: NameRecord; a: Agent; canEdit: boolean }) {
  const reg = useRegistry();
  const { run, busy } = useTx();
  const [editing, setEditing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sure, setSure] = useState(false);
  const name = `${a.label}.${full(r.label, r.tld)}`;
  return (
    <article className="agent-card">
      <header className="ac-head">
        <span className="ac-av"><Icon name="bot" size={20} /></span>
        <div className="ac-id">
          <Link to={`/${name}`} className="mono ac-name">{name}</Link>
          <span className="muted small">Wallet <span className="mono">{short(a.address, 5)}</span> · added {ago(a.createdAt)}</span>
        </div>
      </header>
      <div className="ac-guard">
        {a.latchGuard ? <Pill tone="acc"><Icon name="shield" size={12} />Behind Latch: {a.latchGuard}</Pill> : <Pill tone="mute">Direct, Halo limits only</Pill>}
      </div>

      <div className="ac-perms">
        {ACTIONS.map((x) => (
          <span key={x.id} className={`perm${a.policy.actions.includes(x.id) ? " on" : ""}`}>
            <Icon name={a.policy.actions.includes(x.id) ? "check" : "x"} size={14} stroke={2.4} />{ACTION_LABEL[x.id]}
          </span>
        ))}
      </div>
      <p className="small muted ac-scope">Names: {a.policy.targets.map((t) => <span key={t} className="mono chip-static">{t}</span>)}</p>
      <Budget a={a} />

      {a.decisions[0] && (
        <p className="small ac-last">
          <span className={`verdict ${a.decisions[0].allow ? "ok" : "no"}`}>{a.decisions[0].allow ? "Allowed" : "Refused"}</span>
          <span className="muted">Last request {ago(a.decisions[0].at)}: {ACTION_LABEL[a.decisions[0].action]} <span className="mono">{a.decisions[0].target}</span></span>
        </p>
      )}

      {a.decisions.length > 0 && (
        <details className="ac-log">
          <summary>Recent requests <span className="muted">({a.decisions.length})</span><Icon name="chevron" size={14} /></summary>
          <ul>
            {a.decisions.slice(0, 8).map((d, i) => (
              <li key={i}>
                <span className={`verdict ${d.allow ? "ok" : "no"}`}>{d.allow ? "Allowed" : "Refused"}</span>
                <span className="small"><b>{ACTION_LABEL[d.action]}</b> <span className="mono">{d.target}</span>{d.usd ? ` · ${usd(d.usd)}` : ""}<br /><span className="muted">{d.reason} · {d.by === "latch" ? "via Latch" : "direct"} · {ago(d.at)}</span></span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <footer className="ac-foot">
        <button className="btn sm ghost" onClick={() => setTesting(true)}><Icon name="zap" size={14} />Test a request</button>
        {canEdit && <>
          <button className="btn sm" onClick={() => setEditing(true)}>Edit limits</button>
          {sure
            ? <button className="btn sm danger solid" disabled={!!busy} onClick={() => run("revoke", (au) => reg.revokeAgent(au, r.label, r.tld, a.id), `${name} can't act anymore`)}>Yes, revoke</button>
            : <button className="btn sm danger" onClick={() => { setSure(true); setTimeout(() => setSure(false), 4000); }}>Revoke</button>}
        </>}
      </footer>
      {editing && <EditLimits r={r} a={a} onClose={() => setEditing(false)} />}
      {testing && <Simulator r={r} a={a} onClose={() => setTesting(false)} />}
    </article>
  );
}

function PolicyEditor({ r, value, onChange }: { r: NameRecord; value: Policy; onChange(p: Policy): void }) {
  const name = full(r.label, r.tld);
  const scopeOf = (t: string[]): Scope => (t.length === 1 && t[0] === name ? "this" : t.length === 2 && t.includes(name) && t.includes(`*.${name}`) ? "subs" : "custom");
  const [scope, setScope] = useState<Scope>(scopeOf(value.targets));
  const [custom, setCustom] = useState(value.targets.join(", "));
  const setTargets = (s: Scope, c = custom) => {
    setScope(s);
    onChange({ ...value, targets: s === "this" ? [name] : s === "subs" ? [name, `*.${name}`] : c.split(",").map((x) => x.trim()).filter(Boolean) });
  };
  return (
    <div className="policy">
      <fieldset>
        <legend>What can it do?</legend>
        <div className="perm-pick">
          {ACTIONS.map((x) => {
            const on = value.actions.includes(x.id);
            return (
              <label key={x.id} className={`pick${on ? " on" : ""}`}>
                <input type="checkbox" checked={on} onChange={() => onChange({ ...value, actions: on ? value.actions.filter((y) => y !== x.id) : [...value.actions, x.id] })} />
                <span><b>{ACTION_LABEL[x.id]}</b><small>{x.hint}</small></span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <fieldset>
        <legend>On which names?</legend>
        <div className="seg">
          <button type="button" aria-pressed={scope === "this"} onClick={() => setTargets("this")}>Only {name}</button>
          <button type="button" aria-pressed={scope === "subs"} onClick={() => setTargets("subs")}>{name} and its subnames</button>
          <button type="button" aria-pressed={scope === "custom"} onClick={() => setTargets("custom")}>Custom</button>
        </div>
        {scope === "custom" && (
          <label className="field">
            <input className="input mono" value={custom} onChange={(e) => { setCustom(e.target.value); setTargets("custom", e.target.value); }} placeholder={`${name}, *.${name}, *.ria`} />
            <small className="muted">Separate with commas. <span className="mono">*.rialo</span> means any .rialo name.</small>
          </label>
        )}
      </fieldset>
      <fieldset>
        <legend>Yearly spending limit</legend>
        <div className="budget-pick">
          {[0, 10, 50, 200].map((v) => (
            <button key={v} type="button" className={`chip${value.maxUsdPerYear === v ? " on" : ""}`} onClick={() => onChange({ ...value, maxUsdPerYear: v })}>{v ? usd(v) : "No spending"}</button>
          ))}
          <label className="money"><span>$</span><input className="input tnum" type="number" min={0} max={100000} value={value.maxUsdPerYear} aria-label="Custom yearly limit in dollars"
            onChange={(e) => onChange({ ...value, maxUsdPerYear: Math.max(0, Number(e.target.value) || 0) })} /></label>
        </div>
      </fieldset>
    </div>
  );
}

function policyError(p: Policy): string | null {
  if (!p.actions.length) return "Pick at least one thing the agent can do.";
  if (!p.targets.length) return "Pick which names the agent may touch.";
  for (const t of p.targets) { const e = validatePattern(t); if (e) return e; }
  return null;
}

function AddAgent({ r, onClose }: { r: NameRecord; onClose(): void }) {
  const reg = useRegistry();
  const w = useWallet();
  const { run, busy } = useTx();
  const name = full(r.label, r.tld);
  const [step, setStep] = useState(1);
  const [label, setLabel] = useState("keeper");
  const [address, setAddress] = useState("");
  const { gateway } = useGateway();
  const [guard, setGuard] = useState<GuardChoice | null>(null);
  const choice: GuardChoice = guard ?? (gateway ? { mode: "gateway", name: "" } : { mode: "direct", name: "" });
  const [policy, setPolicy] = useState<Policy>({ actions: ["renew"], targets: [name], maxUsdPerYear: 50 });
  const [err, setErr] = useState("");
  const [created, setCreated] = useState<{ agent: Agent; apiKey: string } | null>(null);

  const next = () => {
    if (step === 1) {
      const e = validateLabel(label.trim().toLowerCase()); if (e) return setErr(e);
      if (r.subnames.some((s) => s.label === label.trim().toLowerCase())) return setErr(`${label}.${name} is already used.`);
      if (address && !isAccount(address.trim())) return setErr("That isn't a Rialo, Solana or EVM address. Leave it empty and Halo makes one for the agent.");
    }
    if (step === 2) { const e = policyError(policy); if (e) return setErr(e); }
    setErr(""); setStep(step + 1);
  };

  const create = async () => {
    const out = await run("create", (a) => reg.createAgent(a, r.label, r.tld, { label: label.trim().toLowerCase(), address: address.trim() || randomAddress(), policy, latchGuard: guardValue(choice) }), `${label}.${name} is ready`);
    if (out) setCreated(out);
  };

  return (
    <Modal open onClose={onClose} title={created ? "Your agent is ready" : "Add an agent"} wide>
      {!created && (
        <ol className="wizard-steps" aria-label="Steps">
          {["Name", "Limits", "Protection"].map((s, i) => <li key={s} className={step === i + 1 ? "on" : step > i + 1 ? "done" : ""}><span>{step > i + 1 ? <Icon name="check" size={12} stroke={3} /> : i + 1}</span>{s}</li>)}
        </ol>
      )}

      {created ? (
        <div className="created">
          {created.agent.latchGuard === GATEWAY && gateway ? <GatewayReady apiKey={created.apiKey} agent={created.agent} name={name} gateway={gateway} />
            : created.agent.latchGuard ? <LatchSetup apiKey={created.apiKey} agent={created.agent} /> : (
            <>
              <p>Copy this key now. It's shown once and gives <span className="mono">{created.agent.label}.{name}</span> exactly the permissions you set.</p>
              <div className="secret"><code className="mono">{created.apiKey}</code><Copy text={created.apiKey} /></div>
              <p className="small"><b>Connect it:</b> paste this into your agent's MCP settings (Claude, Cursor or any MCP client).</p>
              <pre tabIndex={0} className="codebox"><code>{mcpConfig(created.apiKey)}</code></pre>
              <div className="row-end"><Copy text={mcpConfig(created.apiKey)} label="Copy config" /></div>
            </>
          )}
          {reg.mode === "demo" && <p className="notice warn small"><Icon name="info" size={16} /><span>This is the in-browser demo, so the key only works once the site is connected to your Halo server.</span></p>}
          <div className="dlg-actions"><button className="btn primary" onClick={onClose}>Done</button></div>
        </div>
      ) : step === 1 ? (
        <div className="form one">
          <label>Agent name
            <div className="suffix-input"><input className="input mono" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus /><span className="mono muted">.{name}</span></div>
          </label>
          <label>Agent wallet <span className="muted small">optional</span>
            <input className="input mono" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Leave empty to create one" />
            <small className="muted">The name points to this wallet so people can see which agent they deal with.</small>
          </label>
        </div>
      ) : step === 2 ? (
        <PolicyEditor r={r} value={policy} onChange={setPolicy} />
      ) : (
        <div className="form one">
          <GuardPicker value={choice} onChange={setGuard} gateway={gateway} />
          <div className="summary-box small"><b>Summary</b><p>{label}.{name} · {describe(policy)} {choice.mode === "gateway" ? "Calls go through the Halo Gateway on Latch." : choice.mode === "own" ? `Calls go through ${choice.name || "your Latch"} first.` : "Calls go straight to Halo."}</p></div>
        </div>
      )}

      {!created && (
        <>
          {err && <p className="err">{err}</p>}
          <div className="dlg-actions">
            {step > 1 && <button className="btn ghost" onClick={() => { setErr(""); setStep(step - 1); }}>Back</button>}
            <span className="grow" />
            {step < 3 ? <button className="btn primary" onClick={next}>Continue</button>
              : <button className="btn primary" disabled={!!busy || !w.auth} onClick={create}>{busy ? "Confirm in wallet…" : "Create agent"}</button>}
          </div>
        </>
      )}
    </Modal>
  );
}

function EditLimits({ r, a, onClose }: { r: NameRecord; a: Agent; onClose(): void }) {
  const reg = useRegistry();
  const { run, busy } = useTx();
  const [policy, setPolicy] = useState<Policy>(a.policy);
  const { gateway } = useGateway();
  const [switched, setSwitched] = useState(false);
  const [guard, setGuard] = useState<GuardChoice>(a.latchGuard === GATEWAY ? { mode: "gateway", name: "" } : a.latchGuard ? { mode: "own", name: a.latchGuard } : { mode: "direct", name: "" });
  const [err, setErr] = useState("");
  return (
    <Modal open onClose={onClose} title={`Limits for ${a.label}.${full(r.label, r.tld)}`} wide>
      {switched && gateway ? (
        <div className="created">
          <p>{a.label}.{full(r.label, r.tld)} now uses the Halo Gateway. In your agent's MCP settings, use this config and put the agent's existing Halo key (<span className="mono">halo_sk_…</span>) in <span className="mono">X-Halo-Agent-Key</span>. If you set up your own Latch before, you can delete it.</p>
          <pre tabIndex={0} className="codebox"><code>{gatewayMcpConfig(gateway, "halo_sk_YOUR_AGENT_KEY")}</code></pre>
          <div className="dlg-actions"><Copy text={gatewayMcpConfig(gateway, "halo_sk_YOUR_AGENT_KEY")} label="Copy config" /><button className="btn primary" onClick={onClose}>Done</button></div>
        </div>
      ) : <>
      <PolicyEditor r={r} value={policy} onChange={setPolicy} />
      <h3 className="sub-h">Protection</h3>
      <GuardPicker value={guard} onChange={setGuard} gateway={gateway} />
      {guardValue(guard) !== a.latchGuard && <p className="notice small"><Icon name="info" size={16} /><span>Changing this changes how the agent connects. Its key stays the same{guard.mode === "gateway" && gateway ? ", and the new config is shown after you save." : "."}</span></p>}
      {err && <p className="err">{err}</p>}
      <div className="dlg-actions">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!!busy} onClick={async () => {
          const e = policyError(policy); if (e) return setErr(e);
          const ok = await run("upd", (au) => reg.updateAgent(au, r.label, r.tld, a.id, { policy, latchGuard: guardValue(guard) }), "Limits saved");
          if (ok) { if (guard.mode === "gateway" && a.latchGuard !== GATEWAY && gateway) setSwitched(true); else onClose(); }
        }}>Save</button>
      </div>
      </>}
    </Modal>
  );
}

/** Dry run of Halo's own check, the same code the server runs. Latch is only asked for real requests. */
function Simulator({ r, a, onClose }: { r: NameRecord; a: Agent; onClose(): void }) {
  const name = full(r.label, r.tld);
  const [action, setAction] = useState<AgentAction>("renew");
  const [target, setTarget] = useState(name);
  const [amount, setAmount] = useState(5);
  const d = evaluate(a, { action, target: target.trim().toLowerCase(), usd: action === "records" ? 0 : amount });
  return (
    <Modal open onClose={onClose} title="Test a request">
      <p className="muted small">See what Halo would do if <span className="mono">{a.label}.{name}</span> asked for this. Nothing is sent.{a.latchGuard ? ` Real calls pass ${a.latchGuard} first, which can refuse them before they reach Halo.` : ""}</p>
      <div className="form one">
        <label>Action
          <select className="input" value={action} onChange={(e) => setAction(e.target.value as AgentAction)}>
            {ACTIONS.map((x) => <option key={x.id} value={x.id}>{ACTION_LABEL[x.id]}</option>)}
          </select>
        </label>
        <label>Name<input className="input mono" value={target} onChange={(e) => setTarget(e.target.value)} /></label>
        {action !== "records" && <label>Cost in dollars<input className="input tnum" type="number" min={0} value={amount} onChange={(e) => setAmount(Math.max(0, Number(e.target.value) || 0))} /></label>}
      </div>
      <div className={`sim-out ${d.allow ? "ok" : "no"}`}>
        <Icon name={d.allow ? "check" : "x"} size={20} stroke={2.6} />
        <div><b>{d.allow ? "Halo allows it" : "Refused by Halo"}</b><p className="small">{d.reason}</p></div>
      </div>
    </Modal>
  );
}

/** Public page for an agent subname such as keeper.atlas.rialo */
export function AgentPublic({ parent, agent }: { parent: NameRecord; agent: Agent }) {
  const name = `${agent.label}.${full(parent.label, parent.tld)}`;
  return (
    <div className="page narrow">
      <div className="agent-hero">
        <span className="ac-av big"><Icon name="bot" size={34} /></span>
        <div>
          <div className="eyebrow">AI agent</div>
          <h1 className="mono">{name}</h1>
          <div className="p-badges">
            {agent.revoked ? <Pill tone="bad">Revoked</Pill> : <Pill tone="ok">Active</Pill>}
            {agent.latchGuard ? <Pill tone="acc"><Icon name="shield" size={12} />Guarded by {agent.latchGuard}</Pill> : <Pill tone="mute">Halo limits only</Pill>}
          </div>
        </div>
      </div>
      <p className="lede">Acts for <Link to={`/${full(parent.label, parent.tld)}`} className="mono">{full(parent.label, parent.tld)}</Link>. {describe(agent.policy)}</p>
      <div className="panel kv tnum">
        <div><span>Agent wallet</span><span className="mono">{short(agent.address, 8)}</span></div>
        <div><span>Operator</span><span className="mono">{short(parent.owner, 8)}</span></div>
        <div><span>Budget left this year</span><span>{usd(remaining(agent))}</span></div>
        <div><span>Requests</span><span>{agent.decisions.filter((d) => d.allow).length} allowed · {agent.decisions.filter((d) => !d.allow).length} refused</span></div>
      </div>
      <p className="muted small">Before paying or trusting this agent, check that its limits match what it claims to do.</p>
    </div>
  );
}

/** Step by step: the Halo key goes into Latch as a secret, the agent only gets the lat_ token. */
function LatchSetup({ apiKey, agent }: { apiKey: string; agent: Agent }) {
  const filters = JSON.stringify(latchFilters(agent.policy), null, 2);
  return (
    <div className="latch-setup">
      <p>Three steps in <a href={LATCH_URL} target="_blank" rel="noreferrer">onlatch.com</a>. This key is shown once and belongs in Latch, <b>not</b> in your agent.</p>
      <ol className="steps-list">
        <li>
          <b>Add a Secret</b>
          <p className="small muted">Credential: the key below. Inject as <span className="mono">Bearer</span> (header <span className="mono">Authorization</span>, prefix <span className="mono">Bearer </span>).</p>
          <div className="secret"><code className="mono">{apiKey}</code><Copy text={apiKey} /></div>
        </li>
        <li>
          <b>Create a Latch</b> named <span className="mono">{agent.latchGuard}</span>
          <p className="small muted">Upstream <span className="mono">{apiBase()}</span>, secret from step 1. Then add these filters so Latch mirrors the limits you just set:</p>
          <ul className="filter-list small">
            <li><b>Endpoint</b> allowlist <span className="mono">/mcp</span></li>
            <li><b>Method</b> POST only</li>
            <li><b>Payload</b> <span className="mono">$.method</span> is an MCP message (initialize, tools/list, tools/call, ping)</li>
            <li><b>Payload</b> on <span className="mono">tools/call</span>: <span className="mono">$.params.name</span> is one of {(latchFilters(agent.policy)[3].rules![0].value as string[]).join(", ")}</li>
            <li><b>Rate limit</b> 30 requests a minute</li>
            <li><b>Spend limit</b> flat 1¢ a call, {Math.max(100, Math.round(agent.policy.maxUsdPerYear * 100 / 12))}¢ a day</li>
          </ul>
          <details className="more"><summary>Filter values as JSON<Icon name="chevron" size={14} /></summary><pre tabIndex={0} className="codebox short"><code>{filters}</code></pre><div className="row-end"><Copy text={filters} label="Copy" /></div></details>
        </li>
        <li>
          <b>Give the agent only its Latch token</b>
          <p className="small muted">Paste this into the agent's MCP settings and replace the token with the <span className="mono">lat_</span> token Latch gave you.</p>
          <pre tabIndex={0} className="codebox"><code>{latchMcpConfig()}</code></pre>
          <div className="row-end"><Copy text={latchMcpConfig()} label="Copy config" /></div>
        </li>
      </ol>
    </div>
  );
}

type GuardChoice = { mode: "gateway" | "own" | "direct"; name: string };
const guardValue = (c: GuardChoice) => c.mode === "gateway" ? GATEWAY : c.mode === "own" ? c.name.trim() || "My Latch" : "";

/** How the agent reaches Halo. The shared gateway needs no setup, so it's the default when the server offers it. */
function GuardPicker({ value, onChange, gateway }: { value: GuardChoice; onChange(c: GuardChoice): void; gateway: Gateway | null }) {
  const opt = (mode: GuardChoice["mode"], title: string, hint: string, disabled = false) => (
    <label className={`pick${value.mode === mode ? " on" : ""}${disabled ? " off" : ""}`}>
      <input type="radio" name="guard" checked={value.mode === mode} disabled={disabled} onChange={() => onChange({ mode, name: value.name })} />
      <span><b>{title}</b><small>{hint}</small></span>
    </label>
  );
  return (
    <div className="guard-picker" role="radiogroup" aria-label="Protection">
      {opt("gateway", "Halo Gateway (recommended)", gateway ? "Nothing to set up. Every call passes Halo's Latch in secure hardware, then your limits here. The agent's key only works through it." : "Available when the site is connected to a Halo server with the gateway turned on.", !gateway)}
      {value.mode === "gateway" && gateway && (
        <div className="latch-flow" aria-label="How requests flow">
          <span>Agent<small>its Halo key</small></span><Icon name="arrow" size={16} />
          <span className="hl">Latch<small>Halo Gateway, TEE</small></span><Icon name="arrow" size={16} />
          <span>Halo<small>your limits</small></span>
        </div>
      )}
      {opt("own", "My own Latch (advanced)", "You run a Latch at onlatch.com with your own filters. The agent only gets your lat_ token.")}
      {value.mode === "own" && (
        <label>Your Latch name
          <input className="input" value={value.name} onChange={(e) => onChange({ mode: "own", name: e.target.value })} placeholder="e.g. Istanbul AI Guard" />
          <small className="muted">A label so you and others can see which Latch fronts this agent.</small>
        </label>
      )}
      {opt("direct", "Direct", "The agent calls Halo with its key. Only the limits you set here apply.")}
    </div>
  );
}

/** Gateway agents: one config with the public gateway token and the agent's own key. */
function GatewayReady({ apiKey, agent, name, gateway }: { apiKey: string; agent: Agent; name: string; gateway: Gateway }) {
  const cfg = gatewayMcpConfig(gateway, apiKey);
  return (
    <>
      <p><span className="mono">{agent.label}.{name}</span> is ready. Paste this into your agent's MCP settings (Claude, Cursor or any MCP client). It's shown once, so copy it now.</p>
      <pre tabIndex={0} className="codebox"><code>{cfg}</code></pre>
      <div className="row-end"><Copy text={cfg} label="Copy config" /></div>
      <p className="muted small">The key in <span className="mono">X-Halo-Agent-Key</span> only works through the Halo Gateway and only within the limits you set. Revoke the agent here any time and it stops at once.</p>
    </>
  );
}


/**
 * Standing rules. The owner writes the condition once; the agent asks Halo what is due
 * and runs it, so the agent's policy and the Latch guard still sit in front of the action.
 */
function RulesPanel({ r, canEdit }: { r: NameRecord; canEdit: boolean }) {
  const reg = useRegistry();
  const { run, busy } = useTx();
  const [adding, setAdding] = useState(false);
  const rules = reg.rulesOn(r.label, r.tld);
  const name = full(r.label, r.tld);
  return (
    <section className="rules">
      <div className="si-head">
        <div>
          <b>Rules the agent follows</b>
          <p className="muted small">Write the condition once. The agent checks it on its own schedule and acts only inside the limits you set.</p>
        </div>
        {canEdit && <button className="btn sm" disabled={!!busy} onClick={() => setAdding(true)}><Icon name="plus" size={15} />Add rule</button>}
      </div>

      {rules.length === 0 ? (
        <p className="muted small rules-empty">No rules yet. A common pair: renew this name when fewer than 30 days are left, and take a name you want the moment it opens.</p>
      ) : (
        <ul className="rule-list">
          {rules.map(({ rule, due, reason, targets, usd: cost }) => (
            <li key={rule.id}>
              <div className="rule-top">
                <span className="rule-what">
                  {rule.kind === "renew"
                    ? <>Renew <span className="mono">{rule.label}</span> on {rule.tlds.map((t) => `.${t}`).join(", ")} for {rule.years} year{rule.years > 1 ? "s" : ""} when under {rule.daysBefore} days are left</>
                    : <>Register <span className="mono">{rule.label}</span> on {rule.tlds.map((t) => `.${t}`).join(", ")} for {rule.years} year{rule.years > 1 ? "s" : ""} as soon as it opens</>}
                </span>
                {due ? <Pill tone="ok">Runs now</Pill> : <Pill tone="mute">Waiting</Pill>}
              </div>
              <p className="muted small rule-why">{reason}{due && targets.length ? ` ${targets.join(", ")}, ${usdLabel(cost)}.` : ""} Limit {usdLabel(rule.maxUsd)} a run.</p>
              {rule.runs[0] && <p className="small rule-run"><Icon name={rule.runs[0].ok ? "check" : "x"} size={13} />{rule.runs[0].note} <span className="muted">{ago(rule.runs[0].at)}</span></p>}
              {canEdit && (
                <div className="rule-acts">
                  <button className="btn sm" disabled={!!busy} onClick={() => run("rule" + rule.id, (a) => reg.updateRule(a, r.label, r.tld, rule.id, { active: !rule.active }), rule.active ? "Rule paused" : "Rule is on")}>{rule.active ? "Pause" : "Turn on"}</button>
                  <button className="btn sm danger" disabled={!!busy} onClick={() => run("del" + rule.id, (a) => reg.removeRule(a, r.label, r.tld, rule.id), "Rule removed")}>Remove</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && <AddRule r={r} onClose={() => setAdding(false)} />}
      <p className="muted tiny">Tell the agent: "check my Halo rules and run anything that is due". It uses <span className="mono">halo_rules</span> and <span className="mono">halo_run_rule</span>, and {name} stays yours either way.</p>
    </section>
  );
}

const usdLabel = (n: number) => usd(n);

function AddRule({ r, onClose }: { r: NameRecord; onClose(): void }) {
  const reg = useRegistry();
  const { run, busy } = useTx();
  const live = r.agents.filter((a) => !a.revoked);
  const [kind, setKind] = useState<Rule["kind"]>("renew");
  const [label, setLabel] = useState(r.label);
  const [tlds, setTlds] = useState<Tld[]>([r.tld]);
  const [days, setDays] = useState(30);
  const [years, setYears] = useState(1);
  const [maxUsd, setMaxUsd] = useState(50);
  const [agentId, setAgentId] = useState(live[0]?.id ?? "");
  const [err, setErr] = useState("");

  const toggle = (t: Tld) => setTlds((xs) => (xs.includes(t) ? xs.filter((x) => x !== t) : [...xs, t]));

  return (
    <Modal open onClose={onClose} title="Add a rule" wide>
      <div className="form one">
        <div className="seg" role="group" aria-label="What the rule does">
          <button className={`chip${kind === "renew" ? " on" : ""}`} onClick={() => { setKind("renew"); setLabel(r.label); setTlds([r.tld]); }}>Keep a name alive</button>
          <button className={`chip${kind === "catch" ? " on" : ""}`} onClick={() => { setKind("catch"); setLabel(""); }}>Take a name when it opens</button>
        </div>

        <label>{kind === "renew" ? "Name to keep" : "Name to watch"}
          <input className="input mono" value={label} onChange={(e) => setLabel(e.target.value.trim().toLowerCase())} placeholder="nova" />
        </label>

        <div className="field">Extensions
          <div className="tld-toggle">
            {TLDS.map((t) => (
              <button key={t} type="button" className={`tld-chip mono${tlds.includes(t) ? " on" : ""}`} aria-pressed={tlds.includes(t)} onClick={() => toggle(t)}>
                {tlds.includes(t) && <Icon name="check" size={13} stroke={2.6} />}.{t}
              </button>
            ))}
          </div>
        </div>

        <div className="form">
          {kind === "renew" && (
            <label>Run when fewer days are left than
              <input className="input tnum" type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value) || 30)} />
            </label>
          )}
          <label>Years each run
            <input className="input tnum" type="number" min={1} max={10} value={years} onChange={(e) => setYears(Number(e.target.value) || 1)} />
          </label>
          <label>Never spend more than
            <input className="input tnum" type="number" min={1} value={maxUsd} onChange={(e) => setMaxUsd(Number(e.target.value) || 1)} />
          </label>
          <label>Agent that runs it
            <select className="input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              {live.map((a) => <option key={a.id} value={a.id}>{a.label}.{full(r.label, r.tld)}</option>)}
            </select>
          </label>
        </div>

        <p className="muted small">The agent can still only do what its own policy allows. A rule never widens it.</p>
      </div>
      {err && <p className="err">{err}</p>}
      <div className="dlg-actions">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!!busy} onClick={async () => {
          const e = validateLabel(label); if (e) return setErr(e);
          if (!tlds.length) return setErr("Pick at least one extension.");
          if (!agentId) return setErr("Create an agent first, then give it a rule.");
          const ok = await run("rule", (a) => reg.createRule(a, r.label, r.tld, { kind, agentId, label, tlds, daysBefore: days, years, maxUsd, active: true }), "Rule added");
          if (ok) onClose();
        }}>Add rule</button>
      </div>
    </Modal>
  );
}
