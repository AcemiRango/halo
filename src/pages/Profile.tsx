import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useRegistry } from "../state/registry";
import { useWallet } from "../wallet/WalletContext";
import { useCart } from "../state/cart";
import { useTx } from "../state/tx";
import { GRACE_MS, full, parseQuery, validateLabel, type Tld } from "../lib/names";
import { AVATAR_COLORS, ago, fmtDate, isAccount, isEvmAddress, isRialoAddress, short, until, usd } from "../lib/format";
import type { NameRecord, Records, VerifyKind } from "../core/types";
import { Avatar, Copy, Modal, Pill, StatusPill, Toggle } from "../components/ui";
import { Icon, type IconName } from "../components/icons";
import { AgentPublic, AgentsTab } from "../components/Agents";
import { PremiumCurve } from "../components/Premium";
import { RenewDialog } from "./Names";

export default function Profile() {
  const { name = "" } = useParams();
  const reg = useRegistry();
  const parts = name.toLowerCase().split(".");
  if (parts.length === 3) {
    const ag = reg.agentAt(name);
    if (ag) return <AgentPublic parent={ag.parent} agent={ag.agent} />;
    return <SubnameView sub={parts[0]} parent={`${parts[1]}.${parts[2]}`} />;
  }
  const p = parseQuery(name);
  if (!p.tld || validateLabel(p.label)) return <NotAName raw={name} />;
  return <NameView key={name} label={p.label} tld={p.tld} />;
}

function NotAName({ raw }: { raw: string }) {
  return (
    <div className="page"><div className="empty">
      <span className="empty-ic"><Icon name="search" size={26} /></span>
      <h3>"{raw}" isn't a Halo name</h3>
      <p className="muted">Names end in .halo, .rialo, .rlo or .ria.</p>
      <Link className="btn primary" to={`/?q=${encodeURIComponent(parseQuery(raw).label)}`}>Search for it</Link>
    </div></div>
  );
}

type Tab = "profile" | "subnames" | "agents" | "settings";

function NameView({ label, tld }: { label: string; tld: Tld }) {
  const reg = useRegistry();
  const w = useWallet();
  const cart = useCart();
  const nav = useNavigate();
  const { run, busy } = useTx();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) || "profile");
  const [editing, setEditing] = useState(params.get("edit") === "1");
  const [renew, setRenew] = useState<NameRecord[] | null>(null);
  const look = reg.lookup(label, tld);
  const r = look.record;
  const name = full(label, tld);

  useEffect(() => { if (params.get("edit") || params.get("tab")) setParams({}, { replace: true }); }, []); // eslint-disable-line

  if (!r || look.status === "available" || look.status === "premium" || look.status === "reserved") {
    return (
      <div className="page"><div className="empty">
        <StatusPill status={look.status} />
        <h3 className="mono" style={{ marginTop: 12 }}>{name}</h3>
        {look.status === "reserved" ? <p className="muted">This name is kept for its brand owner.</p> : (
          <>
            <p className="muted">{look.status === "premium" ? "It just reopened, so it still carries a premium that halves every day." : `Nobody owns this name yet. ${usd(look.yearlyUsd)} a year.`}</p>
            {look.status === "premium" && look.record && <PremiumCurve expires={look.record.expires} yearly={look.yearlyUsd} />}
            <button className="btn primary lg" onClick={() => { cart.add(label, tld); cart.setOpen(true); }}>Register {name}</button>
          </>
        )}
      </div></div>
    );
  }

  const isOwner = w.address === r.owner;
  const canEdit = isOwner || w.address === r.manager;
  const primary = reg.primaryOf(r.owner) === name;
  const grace = look.status === "grace";
  const rec = r.records;
  const agents = r.agents.filter((a) => !a.revoked).length;
  const empty = !rec.description && !rec.x && !rec.github && !rec.url;

  const tabs: [Tab, string][] = [["profile", "Profile"], ["subnames", `Subnames${r.subnames.filter((s) => !s.agentId).length ? ` ${r.subnames.filter((s) => !s.agentId).length}` : ""}`], ["agents", `Agents${agents ? ` ${agents}` : ""}`]];
  if (canEdit) tabs.push(["settings", "Settings"]);

  return (
    <div className="page profile">
      <div className="p-card">
        {/* The owner's colour belongs to the avatar. Up here it only tints the band,
            so the page keeps one accent and the name stays the loudest thing on it. */}
        <div className="p-banner" style={{ background: `linear-gradient(120deg, color-mix(in srgb, ${rec.color} 16%, var(--surface)), color-mix(in srgb, ${rec.color} 5%, var(--surface)))` }} />
        <div className="p-head">
          <div className="p-avatar"><Avatar rec={r} label={label} size={112} /></div>
          <div className="p-title">
            <h1 className="mono">{label}<span className="tld">.{tld}</span></h1>
            <div className="p-badges">
              {primary && <Pill tone="acc">Primary name</Pill>}
              {grace ? <Pill tone="warn">Expired</Pill> : <Pill tone="ok">Active</Pill>}
              {isOwner && <Pill tone="mute">Yours</Pill>}
              {!isOwner && w.address === r.manager && <Pill tone="mute">You manage this</Pill>}
            </div>
            {rec.description && <p className="p-desc">{rec.description}</p>}
            <SocialRow r={r} />
          </div>
          <div className="p-actions">
            <Copy text={`${location.origin}/${name}`} label="Share" />
            {canEdit && <button className="btn primary" onClick={() => setEditing(true)}><Icon name="settings" size={16} />Edit profile</button>}
          </div>
        </div>
      </div>

      {!grace && !rec.rialo && !rec.eth && (
        <div className="notice warn">
          <Icon name="info" size={18} />
          <span><b>{name} doesn’t resolve yet.</b> It has no address, so payments sent to it can’t arrive. {canEdit ? "Add a Rialo address in your profile." : "Only the owner can set one."}</span>
          {canEdit && <button className="btn sm" onClick={() => setEditing(true)}>Set address</button>}
        </div>
      )}

      {grace && (
        <div className="notice warn">
          <Icon name="clock" size={18} />
          <span>Expired on {fmtDate(r.expires)}. It can be renewed until {fmtDate(r.expires + GRACE_MS)}, then anyone can register it.</span>
          <button className="btn sm" onClick={() => setRenew([r])}>Renew now</button>
        </div>
      )}

      {canEdit && empty && tab === "profile" && (
        <button className="setup-card" onClick={() => setEditing(true)}>
          <span className="ben-ic"><Icon name="sparkle" size={20} /></span>
          <span><b>Finish your profile</b><small>Add a short bio and link your X, GitHub or website so people know it's you.</small></span>
          <Icon name="chevron" size={18} />
        </button>
      )}

      <div className="tabs" role="tablist" aria-label={`Sections of ${name}`}
        onKeyDown={(e) => {
          const i = tabs.findIndex(([t]) => t === tab);
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length][0];
            setTab(next);
            (e.currentTarget.querySelector(`#tab-${next}`) as HTMLButtonElement | null)?.focus();
          }
        }}>
        {tabs.map(([t, l]) => (
          <button key={t} id={`tab-${t}`} role="tab" type="button" aria-selected={tab === t} aria-controls={`panel-${t}`}
            tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)}>{l}</button>
        ))}
      </div>

      {tab === "profile" && (
        <div className="p-grid fade-in" id="panel-profile" role="tabpanel" aria-labelledby="tab-profile" tabIndex={-1}>
          <div className="recs">
            {/* A visitor came here to pay this name or to check it is the right account.
                The address leads, and rows with nothing in them are the owner's business,
                so they only show while the owner is looking. */}
            <RecRow icon="wallet" k="Receives at" v={rec.rialo} mono copy lead />
            {(canEdit || rec.eth) && <RecRow icon="link" k="Ethereum address" v={rec.eth} mono copy />}
            {(canEdit || rec.x) && <RecRow icon="user" k="X" v={rec.x ? `@${rec.x}` : ""} href={rec.x ? `https://x.com/${rec.x}` : ""} verified={r.verified.x} />}
            {(canEdit || rec.github) && <RecRow icon="code" k="GitHub" v={rec.github} href={rec.github ? `https://github.com/${rec.github}` : ""} verified={r.verified.github} />}
            {(canEdit || rec.url) && <RecRow icon="link" k="Website" v={rec.url} href={rec.url ? (/^https?:/.test(rec.url) ? rec.url : `https://${rec.url}`) : ""} verified={r.verified.url} />}
            {(canEdit || rec.email) && <RecRow icon="lock" k="Email" v={rec.email ? "Private" : ""} note={rec.email ? "Only apps you approve can read it" : ""} />}
            {!canEdit && !rec.eth && !rec.x && !rec.github && !rec.url && (
              <p className="muted small recs-empty">The owner hasn't added links to this name yet.</p>
            )}
          </div>
          <aside className="panel kv tnum">
            <div><span>Owner</span><span className="mono">{short(r.owner)}</span></div>
            <div><span>Registered</span><span>{fmtDate(r.registeredAt)}</span></div>
            <div><span>Expires</span><span>{fmtDate(r.expires)}<br /><small className="muted">{until(r.expires)}</small></span></div>
            <div><span>Auto renew</span><span>{r.autoRenew ? "On" : "Off"}</span></div>
            <div className="kv-cta">
              <button className="btn block" onClick={() => setRenew([r])}><Icon name="refresh" size={16} />{isOwner ? "Renew" : "Renew for the owner"}</button>
              {/* Anyone may pay to extend any name. It never changes hands, so this is safe,
                  but on someone else's page it needs saying out loud. */}
              {!canEdit && <p className="muted tiny kv-note">Anyone can pay to extend a name. It stays with {short(r.owner)} either way, and nothing about it transfers to you.</p>}
            </div>
          </aside>
        </div>
      )}

      {tab === "subnames" && <div className="fade-in" id="panel-subnames" role="tabpanel" aria-labelledby="tab-subnames" tabIndex={-1}><Subnames r={r} canEdit={canEdit} /></div>}
      {tab === "agents" && <div className="fade-in" id="panel-agents" role="tabpanel" aria-labelledby="tab-agents" tabIndex={-1}><AgentsTab r={r} canEdit={canEdit} /></div>}

      {tab === "settings" && canEdit && (
        <div className="settings fade-in" id="panel-settings" role="tabpanel" aria-labelledby="tab-settings" tabIndex={-1}>
          <SettingRow icon="refresh" title="Auto renew" desc="We renew this name a month before it expires, from your wallet. Turn off any time.">
            <Toggle checked={r.autoRenew} label="Auto renew" disabled={!!busy || !isOwner} onChange={(v) => run("auto", (a) => reg.setAutoRenew(a, label, tld, v), v ? "Auto renew is on" : "Auto renew is off")} />
          </SettingRow>
          {isOwner && (
            <SettingRow icon="badge" title="Primary name" desc={rec.rialo !== r.owner && rec.eth.toLowerCase() !== r.owner.toLowerCase() ? "Point this name to your own address first, then it can be your primary name." : "Wallets and apps show your primary name instead of your address."}>
              {primary
                ? <button className="btn sm" disabled={!!busy} onClick={() => run("prim", (a) => reg.setPrimary(a, null), "Primary name removed")}>Remove</button>
                : <button className="btn sm primary" disabled={!!busy || grace || (rec.rialo !== r.owner && rec.eth.toLowerCase() !== r.owner.toLowerCase())} onClick={() => run("prim", (a) => reg.setPrimary(a, name), `${name} is now your primary name`)}>Make primary</button>}
            </SettingRow>
          )}
          {isOwner && <AddressSetting icon="user" title="Manager" desc="A manager can edit the profile, subnames and agents, but can't transfer the name." cta="Save manager"
            current={r.manager === r.owner ? "" : r.manager} allowEmpty onSave={(m) => run("mgr", (a) => reg.setManager(a, label, tld, m || r.owner), m ? "Manager saved" : "Manager removed")} />}
          {isOwner && <AddressSetting icon="arrow" title="Transfer" desc="Give this name to another wallet. They get full control, and your agents on it stop working." cta="Transfer" danger
            current="" onSave={async (to) => { const ok = await run("xfer", (a) => reg.transfer(a, label, tld, to), `Sent to ${short(to)}`); if (ok) nav("/names"); }} />}
        </div>
      )}

      {editing && <EditProfile r={r} onClose={() => setEditing(false)} />}
      <RenewDialog names={renew} onClose={() => setRenew(null)} />
    </div>
  );
}

function SocialRow({ r }: { r: NameRecord }) {
  const s = r.records;
  const items = [
    s.x && { href: `https://x.com/${s.x}`, label: `@${s.x}`, v: r.verified.x },
    s.github && { href: `https://github.com/${s.github}`, label: s.github, v: r.verified.github },
    s.url && { href: /^https?:/.test(s.url) ? s.url : `https://${s.url}`, label: s.url.replace(/^https?:\/\//, ""), v: r.verified.url },
  ].filter(Boolean) as { href: string; label: string; v?: number }[];
  if (!items.length) return null;
  return (
    <div className="socials">
      {items.map((i) => <a key={i.href} href={i.href} target="_blank" rel="noreferrer" className="social">{i.label}{i.v && <Icon name="badge" size={14} className="vbadge" aria-label="Marked as theirs by the owner" />}</a>)}
    </div>
  );
}

function RecRow({ icon, k, v, href, mono, copy, verified, note, lead }: { icon: IconName; k: string; v: string | null; href?: string; mono?: boolean; copy?: boolean; verified?: number; note?: string; lead?: boolean }) {
  return (
    <div className={`rec${lead ? " lead" : ""}`}>
      <span className="rec-ic"><Icon name={icon} size={16} /></span>
      <span className="k">{k}</span>
      <span className={`v${mono ? " mono" : ""}`}>
        {v ? (href ? <a href={href} target="_blank" rel="noreferrer">{v}</a> : v) : <span className="muted">Not set</span>}
        {note && <small className="muted block">{note}</small>}
      </span>
      <span className="rec-side">
        {verified && <span className="pill mute" title={`The owner marked this as theirs ${ago(verified)}. Halo records the claim and does not check it.`}>Owner claim</span>}
        {copy && v && <Copy text={v} label={lead ? "Copy address" : "Copy"} />}
      </span>
    </div>
  );
}

function SettingRow({ icon, title, desc, children }: { icon: IconName; title: string; desc: string; children: React.ReactNode }) {
  return <div className="setting"><span className="set-ic"><Icon name={icon} size={18} /></span><div className="set-txt"><b>{title}</b><p className="muted small">{desc}</p></div><div className="setting-ctl">{children}</div></div>;
}

function AddressSetting({ icon, title, desc, cta, current, onSave, danger, allowEmpty }: { icon: IconName; title: string; desc: string; cta: string; current: string; onSave(a: string): void; danger?: boolean; allowEmpty?: boolean }) {
  const [v, setV] = useState(current);
  const [err, setErr] = useState("");
  return (
    <div className="setting col">
      <div className="set-top"><span className="set-ic"><Icon name={icon} size={18} /></span><div className="set-txt"><b>{title}</b><p className="muted small">{desc}</p></div></div>
      <form className="lookup" onSubmit={(e) => {
        e.preventDefault();
        const a = v.trim();
        if (!(allowEmpty && !a) && !isAccount(a)) { setErr("Paste a Rialo, Solana or EVM address."); return; }
        setErr(""); onSave(a);
      }}>
        <input className="input mono" value={v} onChange={(e) => setV(e.target.value)} placeholder="Rialo, Solana or 0x address" aria-label={`${title} address`} />
        <button className={`btn${danger ? " danger" : ""}`}>{cta}</button>
      </form>
      {err && <p className="err small">{err}</p>}
    </div>
  );
}

function EditProfile({ r, onClose }: { r: NameRecord; onClose(): void }) {
  const reg = useRegistry();
  const { run, busy } = useTx();
  const [f, setF] = useState<Records>({ ...r.records, email: r.records.email === "private" ? "" : r.records.email });
  const [err, setErr] = useState("");
  const name = full(r.label, r.tld);
  const set = (k: keyof Records) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const changed = (Object.keys(f) as (keyof Records)[]).filter((k) => f[k] !== r.records[k] && !(k === "email" && !f.email && r.records.email === "private"));

  async function save() {
    const x = f.x.replace(/^@/, "").trim();
    if (f.rialo && !isRialoAddress(f.rialo)) return setErr("The Rialo address isn't valid.");
    if (f.eth && !isEvmAddress(f.eth)) return setErr("The Ethereum address should start with 0x and have 40 more characters.");
    if (x && !/^[A-Za-z0-9_]{1,15}$/.test(x)) return setErr("X handles use letters, numbers and underscores, up to 15 characters.");
    if (f.github && !/^[A-Za-z0-9-]{1,39}$/.test(f.github)) return setErr("GitHub usernames use letters, numbers and hyphens.");
    if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) return setErr("That email address doesn't look right.");
    setErr("");
    const patch: Partial<Records> = {};
    changed.forEach((k) => { (patch as Record<string, unknown>)[k] = k === "x" ? x : f[k]; });
    const ok = await run("save", (a) => reg.setRecords(a, r.label, r.tld, patch), "Profile saved");
    if (ok) onClose();
  }

  async function verify(kind: VerifyKind) {
    await run(kind, async (a) => {
      if (f[kind] !== r.records[kind]) await reg.setRecords(a, r.label, r.tld, { [kind]: kind === "x" ? f.x.replace(/^@/, "") : f[kind] });
      return reg.verify(a, r.label, r.tld, kind);
    }, "Marked as yours");
  }

  // Halo records that the owner claimed the handle. It does not contact X, GitHub or
  // the site, so the button and the badge must not imply that it did.
  const VerifyBtn = ({ k }: { k: VerifyKind }) => r.verified[k] && f[k] === r.records[k]
    ? <span className="pill mute">Marked as mine</span>
    : <button type="button" className="btn sm" disabled={!f[k] || !!busy} onClick={() => verify(k)}>{busy === k ? "Saving…" : "Mark as mine"}</button>;

  return (
    <Modal open onClose={onClose} title={`Edit ${name}`} wide>
      <div className="form">
        <div className="full edit-top">
          <Avatar rec={{ ...r, records: f }} label={r.label} size={64} />
          <div>
            <span className="lbl">Color</span>
            <div className="swatches">
              {AVATAR_COLORS.map((c) => <button key={c} type="button" style={{ background: c }} aria-label={`Color ${c}`} aria-pressed={f.color === c} onClick={() => setF({ ...f, color: c })} />)}
            </div>
          </div>
        </div>
        <label className="full">Bio<textarea className="input" rows={2} maxLength={160} value={f.description} onChange={set("description")} placeholder="What you build, or what this wallet is for" /></label>
        <label>X<div className="with-btn"><input className="input" value={f.x} onChange={set("x")} placeholder="handle" /><VerifyBtn k="x" /></div></label>
        <label>GitHub<div className="with-btn"><input className="input" value={f.github} onChange={set("github")} placeholder="username" /><VerifyBtn k="github" /></div></label>
        <label className="full">Website<div className="with-btn"><input className="input" value={f.url} onChange={set("url")} placeholder="example.com" /><VerifyBtn k="url" /></div></label>
        <details className="full more">
          <summary>Addresses, avatar image and email<Icon name="chevron" size={14} /></summary>
          <div className="form">
            <label className="full">Rialo address<input className="input mono" value={f.rialo ?? ""} onChange={set("rialo")} spellCheck={false} /></label>
            <label className="full">Ethereum address<input className="input mono" value={f.eth} onChange={set("eth")} placeholder="0x… (optional)" spellCheck={false} /></label>
            <label className="full">Avatar image URL<input className="input" value={f.avatar} onChange={set("avatar")} placeholder="https://… (optional)" /></label>
            <label className="full"><span>Email <span className="muted small">· private, only apps you approve can read it</span></span><input className="input" type="email" value={f.email} onChange={set("email")} placeholder="you@example.com" /></label>
          </div>
        </details>
      </div>
      <p className="muted small">To verify, Halo looks for {name} in your X bio or a recent post, your GitHub profile, or a tag on your site.</p>
      {err && <p className="err">{err}</p>}
      <div className="dlg-actions">
        <span className="muted small">{changed.length ? `${changed.length} ${changed.length === 1 ? "change" : "changes"}, saved with one signature` : "No changes yet"}</span>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!changed.length || !!busy} onClick={save}>{busy === "save" ? "Confirm in wallet…" : "Save"}</button>
      </div>
    </Modal>
  );
}

function Subnames({ r, canEdit }: { r: NameRecord; canEdit: boolean }) {
  const reg = useRegistry();
  const w = useWallet();
  const { run, busy } = useTx();
  const [sub, setSub] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState("");
  const name = full(r.label, r.tld);
  const list = r.subnames.filter((s) => !s.agentId);
  return (
    <div className="subs">
      <p className="muted">Subnames like <span className="mono">pay.{name}</span> are free. Hand them to teammates or your community. They stay under your control and expire with {name}.</p>
      {canEdit && (
        <form className="sub-form" onSubmit={async (e) => {
          e.preventDefault();
          const s = sub.trim().toLowerCase();
          const owner = to.trim() || w.address!;
          const v = validateLabel(s); if (v) return setErr(v);
          if (!isAccount(owner)) return setErr("Paste a Rialo, Solana or 0x address, or leave it empty to use yours.");
          setErr("");
          const ok = await run("sub", (a) => reg.createSubname(a, r.label, r.tld, s, owner), `${s}.${name} created`);
          if (ok) { setSub(""); setTo(""); }
        }}>
          <div className="suffix-input"><input className="input mono" value={sub} onChange={(e) => setSub(e.target.value)} placeholder="pay" aria-label="Subname" /><span className="mono muted">.{name}</span></div>
          <input className="input mono" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Points to (empty = your address)" aria-label="Subname address" />
          <button className="btn primary" disabled={!!busy}>{busy === "sub" ? "Creating…" : "Create"}</button>
        </form>
      )}
      {err && <p className="err small">{err}</p>}
      {list.length === 0 ? <div className="empty slim"><p className="muted">No subnames yet.</p></div> : (
        <ul className="sub-list">
          {list.map((s) => (
            <li key={s.label}>
              <Link to={`/${s.label}.${name}`} className="mono">{s.label}<span className="tld">.{name}</span></Link>
              <span className="mono muted small">{short(s.owner)}</span>
              <span className="muted small">{ago(s.createdAt)}</span>
              {canEdit && <button className="link-btn" disabled={!!busy} onClick={() => run("rm" + s.label, (a) => reg.removeSubname(a, r.label, r.tld, s.label), `${s.label}.${name} removed`)}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SubnameView({ sub, parent }: { sub: string; parent: string }) {
  const reg = useRegistry();
  const addr = reg.resolve(`${sub}.${parent}`);
  return (
    <div className="page"><div className="empty">
      {addr ? <Pill tone="ok">Subname</Pill> : <Pill tone="mute">Not found</Pill>}
      <h3 className="mono" style={{ marginTop: 12 }}>{sub}.{parent}</h3>
      {addr ? <p>Points to <span className="mono">{short(addr, 8)}</span></p> : <p className="muted">The owner of {parent} hasn't created this subname.</p>}
      <Link className="btn" to={`/${parent}`}>Open {parent}</Link>
    </div></div>
  );
}
