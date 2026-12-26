import { useState } from "react";
import { Link } from "react-router-dom";
import { useRegistry } from "../state/registry";
import { useWallet } from "../wallet/WalletContext";
import { useTx } from "../state/tx";
import { DAY_MS, GRACE_MS, TLDS, full, type Tld } from "../lib/names";
import { fmtDate, short, until, usd } from "../lib/format";
import type { NameRecord } from "../core/types";
import { Avatar, Modal, Pill, Stepper, Toggle } from "../components/ui";
import { Icon } from "../components/icons";
import { useReveal } from "../lib/motion";
import { SignIns } from "../components/SignIns";

const SOON = 60 * DAY_MS;

/** Quiet nudges once someone owns a name: the two things most people do next. */
function NextSteps({ names }: { names: NameRecord[] }) {
  const noProfile = names.find((n) => !n.records.description && !n.records.x && !n.records.url);
  const noAgent = names.find((n) => !n.agents.some((a) => !a.revoked));
  if (!noProfile && !noAgent) return null;
  return (
    <div className="next-steps">
      {noProfile && (
        <Link className="ns-card" to={`/${full(noProfile.label, noProfile.tld)}?edit=1`}>
          <span className="ben-ic"><Icon name="sparkle" size={20} /></span>
          <span><b>Finish your profile</b><small className="muted">A bio, an avatar and your links on <span className="mono">{full(noProfile.label, noProfile.tld)}</span></small></span>
          <Icon name="chevron" size={18} />
        </Link>
      )}
      {noAgent && (
        <Link className="ns-card" to={`/${full(noAgent.label, noAgent.tld)}?tab=agents`}>
          <span className="ben-ic"><Icon name="bot" size={20} /></span>
          <span><b>Let an agent help</b><small className="muted">Give it a subname, a budget and the right to renew, nothing more</small></span>
          <Icon name="chevron" size={18} />
        </Link>
      )}
    </div>
  );
}

export default function Names() {
  const reg = useRegistry();
  const w = useWallet();
  const { run, busy } = useTx();
  const [filter, setFilter] = useState<Tld | "all">("all");
  const [renewing, setRenewing] = useState<NameRecord[] | null>(null);
  const cards = useReveal<HTMLUListElement>();

  if (!w.address) {
    return (
      <div className="page">
        <div className="page-head"><div><h1>My names</h1></div></div>
        <div className="empty">
          <span className="empty-ic"><Icon name="wallet" size={26} /></span>
          <h2>Sign in to see your names</h2>
          <p className="muted">Everything you own shows up here, with renewal dates and your primary name.</p>
          <button className="btn primary lg" onClick={w.openPicker}>Sign in</button>
        </div>
      </div>
    );
  }

  const all = reg.namesOf(w.address);
  const list = filter === "all" ? all : all.filter((n) => n.tld === filter);
  const primary = reg.primaryOf(w.address);
  const now = Date.now();
  const expiring = all.filter((n) => n.expires - now < SOON && !n.autoRenew);

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>My names</h1><p className="muted mono small">{short(w.address, 8)}</p></div>
        <Link className="btn primary" to="/"><Icon name="plus" size={16} />Get a name</Link>
      </div>

      {expiring.length > 0 && (
        <div className="notice warn">
          <Icon name="clock" size={18} />
          <span><b>{expiring.length} {expiring.length > 1 ? "names expire" : "name expires"} soon</b> and {expiring.length > 1 ? "aren't" : "isn't"} set to renew.</span>
          <button className="btn sm" onClick={() => setRenewing(expiring)}>Renew {expiring.length > 1 ? "all" : "now"}</button>
        </div>
      )}

      {all.length === 0 ? (
        <>
        <div className="empty">
          <span className="empty-ic"><Icon name="search" size={26} /></span>
          <h2>You don't have a name yet</h2>
          <p className="muted">Search for one you like. Registering takes a single signature.</p>
          <Link className="btn primary lg" to="/">Find a name</Link>
        </div>
        <SignIns />
        </>
      ) : (
        <>
          <div className="filters" role="group" aria-label="Filter by extension">
            <button className={`chip${filter === "all" ? " on" : ""}`} onClick={() => setFilter("all")}>All <span className="muted">{all.length}</span></button>
            {TLDS.map((t) => {
              const c = all.filter((n) => n.tld === t).length;
              return c ? <button key={t} className={`chip mono${filter === t ? " on" : ""}`} onClick={() => setFilter(t)}>.{t} <span className="muted">{c}</span></button> : null;
            })}
          </div>
          <ul className="name-cards reveal-children" ref={cards}>
            {list.map((n) => {
              const name = full(n.label, n.tld);
              const grace = n.expires <= now;
              const soon = !grace && n.expires - now < SOON;
              return (
                <li key={name} className="name-card">
                  <Link to={`/${name}`} className="nc-id" viewTransition>
                    <Avatar rec={n} label={n.label} size={44} />
                    <div>
                      <span className="mono nc-name">{n.label}<span className="tld">.{n.tld}</span></span>
                      <div className="nc-tags">
                        {primary === name && <Pill tone="acc">Primary</Pill>}
                        {grace ? <Pill tone="warn">Expired, renew by {fmtDate(n.expires + GRACE_MS)}</Pill> : soon ? <Pill tone="warn">Expires {until(n.expires)}</Pill> : <Pill tone="ok">Active</Pill>}
                        {n.agents.some((a) => !a.revoked) && <Pill tone="mute">{n.agents.filter((a) => !a.revoked).length} agent</Pill>}
                      </div>
                    </div>
                  </Link>
                  <div className="nc-exp">
                    <small className="muted">Expires</small>
                    <span className="tnum">{fmtDate(n.expires)}</span>
                  </div>
                  <label className="nc-auto">
                    <Toggle checked={n.autoRenew} label={`Auto renew ${name}`} disabled={busy === name}
                      onChange={(v) => run(name, (a) => reg.setAutoRenew(a, n.label, n.tld, v), v ? `Auto renew is on for ${name}` : `Auto renew is off for ${name}`)} />
                    <span className="small">Auto renew</span>
                  </label>
                  <div className="nc-acts">
                    {primary !== name && !grace && (
                      <button className="btn sm ghost" disabled={!!busy} onClick={() => run("p" + name, (a) => reg.setPrimary(a, name), `${name} is now your primary name`)}>Make primary</button>
                    )}
                    <button className="btn sm" onClick={() => setRenewing([n])}>Renew</button>
                  </div>
                </li>
              );
            })}
          </ul>
          <NextSteps names={all} />
          <SignIns />
        </>
      )}
      <RenewDialog names={renewing} onClose={() => setRenewing(null)} />
    </div>
  );
}

export function RenewDialog({ names, onClose }: { names: NameRecord[] | null; onClose(): void }) {
  const reg = useRegistry();
  const { run, busy } = useTx();
  const [years, setYears] = useState(1);
  if (!names) return null;
  const total = names.reduce((a, n) => a + reg.lookup(n.label, n.tld).yearlyUsd * years, 0);
  const title = names.length === 1 ? `Renew ${full(names[0].label, names[0].tld)}` : `Renew ${names.length} names`;
  return (
    <Modal open={!!names} onClose={onClose} title={title}>
      <ul className="plain small renew-list">
        {names.map((n) => (
          <li key={full(n.label, n.tld)} className="row-between">
            <span className="mono">{full(n.label, n.tld)}</span>
            <span className="muted">{fmtDate(n.expires)} <Icon name="arrow" size={13} /> <b className="ink">{fmtDate(n.expires + years * 365 * DAY_MS)}</b></span>
          </li>
        ))}
      </ul>
      <div className="row-between renew-total">
        <Stepper value={years} onChange={(v) => setYears(Math.max(1, Math.min(10, v)))} label="Years to add" />
        <b className="tnum big">{usd(total)}</b>
      </div>
      <div className="dlg-actions">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!!busy} onClick={async () => {
          const ok = await run("renew", (a) => reg.renew(a, names.map((n) => ({ label: n.label, tld: n.tld })), years),
            names.length > 1 ? `Renewed ${names.length} names` : `Renewed ${full(names[0].label, names[0].tld)}`);
          if (ok) onClose();
        }}>{busy ? "Confirming…" : `Renew for ${usd(total)}`}</button>
      </div>
    </Modal>
  );
}
