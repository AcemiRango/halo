import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useRegistry } from "../state/registry";
import { useCart } from "../state/cart";
import { useWallet } from "../wallet/WalletContext";
import { useToast } from "../state/toast";
import { BUNDLE_DISCOUNT, GRACE_MS, MIN_LEN, TLDS, full, parseQuery, suggestions, validateLabel, type Tld } from "../lib/names";
import { fmtDate, short, usd } from "../lib/format";
import { env } from "../chain/rialo";
import { useReveal } from "../lib/motion";
import type { Lookup } from "../core/types";
import { StatusPill } from "../components/ui";
import { Icon, type IconName } from "../components/icons";
import { DecodeLine, HaloRings, HeroStats, LiveStrip, SampleProfile } from "../components/Hero";

const EXAMPLES = ["nova", "atlas", "orbit", "satoshi"];

export default function Home() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [tlds, setTlds] = useState<Tld[]>([...TLDS]);
  const reg = useRegistry();
  const cart = useCart();
  const wallet = useWallet();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const parsed = parseQuery(q);
  const problem = parsed.label ? validateLabel(parsed.label) : null;
  // Somebody typing "no" is not making a mistake yet, they are two letters in. The
  // length rule only speaks once they stop, or once the name is long enough to judge.
  const tooShort = !!problem && parsed.label.length < MIN_LEN;
  const [settled, setSettled] = useState(false);
  useEffect(() => { setSettled(false); const t = setTimeout(() => setSettled(true), 900); return () => clearTimeout(t); }, [q]);
  const err = problem && (!tooShort || settled) ? problem : null;
  const searching = !!parsed.label && !problem;

  useEffect(() => { if (!params.get("q") && matchMedia("(min-width: 700px)").matches) input.current?.focus(); }, []); // eslint-disable-line

  // "/" focuses the search box from anywhere on the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey) return;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault(); input.current?.focus(); input.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Several names at once: "vibe, glow, noir" or a pasted list.
  const bulkLabels = q.split(/[,\s]+/).map((x) => parseQuery(x).label).filter(Boolean);
  const bulk = bulkLabels.length > 1 ? [...new Set(bulkLabels)].slice(0, 12) : [];

  const shown: Tld[] = parsed.tld ? [parsed.tld, ...tlds.filter((t) => t !== parsed.tld)] : tlds;
  const results: Lookup[] = !searching ? [] : shown.map((t) => reg.lookup(parsed.label, t));
  const open = results.filter((r) => r.status === "available" || r.status === "premium");
  const notInCart = open.filter((r) => !cart.has(r.label, r.tld));
  const ideas = results.some((r) => r.status !== "available")
    ? suggestions(parsed.label).filter((s) => TLDS.some((t) => reg.lookup(s, t).status === "available")).slice(0, 5) : [];

  // Landing on a link that already carries a query starts compact, so the collapse is
  // never a layout shift the visitor did not ask for.
  const [compact, setCompact] = useState(() => !!params.get("q"));
  useEffect(() => { if (results.length) setCompact(true); else if (!q.trim()) setCompact(false); }, [results.length, q]);

  const search = (v: string) => { setQ(v); setParams(v ? { q: v } : {}, { replace: true }); };
  const buyNow = (r: Lookup) => { cart.add(r.label, r.tld); cart.setOpen(true); };
  const addOne = (r: Lookup) => { cart.add(r.label, r.tld); toast(`${full(r.label, r.tld)} added to cart`); };
  const toggleTld = (t: Tld) => setTlds((xs) => (xs.includes(t) ? (xs.length > 1 ? xs.filter((x) => x !== t) : xs) : TLDS.filter((x) => xs.includes(x) || x === t)));

  const [hovered, setHovered] = useState<Tld | null>(null);
  const steps = useReveal<HTMLOListElement>();
  const benefits = useReveal<HTMLElement>();
  const agentSec = useReveal<HTMLElement>();
  const bottom = useReveal<HTMLElement>();

  return (
    <>
      {/* The hero steps back once a search is under way and stays back until the box is
          cleared, so deleting a character never throws the page around. */}
      <section className={`hero${compact ? " compact" : ""}`}>
        <div className="hero-glow" aria-hidden="true" />
        <HaloRings active={parsed.tld ? [parsed.tld] : tlds} hovered={hovered} />
        {/* Which network this is belongs on the first screen, not only in the footer. */}
        {!compact && (
          <p className="eyebrow-pill net-pill">
            <span className="dot" />
            {reg.mode === "demo"
              ? "Preview, saved in this browser only"
              : `Live on Rialo ${env.network}`}
          </p>
        )}
        <h1>A name people can read, on Rialo</h1>
        <p className="lede">Your wallet address is 44 characters nobody will ever type. Take a name instead, and get paid to it.</p>

        <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); input.current?.blur(); }}>
          <Icon name="search" size={22} className="search-ic" />
          <label htmlFor="q" className="sr-only">Search for a name</label>
          <input id="q" ref={input} value={q} onChange={(e) => search(e.target.value)} autoComplete="off" spellCheck={false}
            autoCapitalize="none" enterKeyHint="search" placeholder="Search for a name" />
          {q
            ? <button type="button" className="clear" onClick={() => { search(""); input.current?.focus(); }} aria-label="Clear search"><Icon name="x" size={18} /></button>
            : <kbd className="slash" aria-hidden="true">/</kbd>}
        </form>

        <div className="hero-row">
          <div className="tld-toggle" role="group" aria-label="Extensions to search">
            {TLDS.map((t) => (
              <button key={t} type="button" className={`tld-chip mono${tlds.includes(t) ? " on" : ""}`} aria-pressed={tlds.includes(t)} onClick={() => toggleTld(t)}>
                {tlds.includes(t) && <Icon name="check" size={13} stroke={2.6} />}.{t}
              </button>
            ))}
          </div>
          {!q && (
            <div className="examples"><span className="muted small">Try</span>
              {EXAMPLES.map((e) => <button key={e} className="link-btn mono" onClick={() => search(e)}>{e}</button>)}
            </div>
          )}
        </div>
        {/* What a name costs, before anyone picks one. A $320 three letter name should
            never be the first surprise in a result row. */}
        <p className="price-line small">
          <b>{usd(5)}</b> a year for 5 letters or more. Shorter names are rarer:{" "}
          <b>{usd(80)}</b> for 4, <b>{usd(320)}</b> for 3.{" "}
          <Link to="/how">How pricing works</Link>
        </p>

        {!results.length && <DecodeLine />}
      </section>

      <section className="results" aria-live="polite" aria-busy={searching && !reg.ready}>
        {bulk.length > 1 ? (
          <BulkResults labels={bulk} tlds={tlds} />
        ) : (
        <>
        {err && <div className="notice bad"><Icon name="info" size={18} /><span>{err}</span></div>}
        {/* A read that failed is an answer too. Skeletons here would promise results
            that are never coming. */}
        {searching && !reg.ready && reg.error && (
          <div className="notice bad load-fail">
            <Icon name="info" size={18} />
            <span>
              <b>{reg.error}</b> Until it does, no name can be checked or registered.
            </span>
            {reg.retry && <button className="btn" onClick={() => reg.retry!()}>Try again</button>}
          </div>
        )}
        {searching && !reg.ready && !reg.error && (
          <ul className="res-list" aria-hidden="true">
            {shown.map((t) => <li key={t} className="res-row skeleton"><span className="sk sk-name" /><span className="sk sk-pill" /><span className="sk sk-btn" /></li>)}
          </ul>
        )}
        {results.length > 0 && reg.ready && (
          <>
            {notInCart.length > 1 && (
              <div className="bundle">
                <div className="bundle-ic"><Icon name="sparkle" size={20} /></div>
                <div className="bundle-txt"><b>Get <span className="mono">{parsed.label}</span> on all {notInCart.length} open extensions</b><p className="muted small">Save {Math.round(BUNDLE_DISCOUNT * 100)}% and keep lookalikes away from you.</p></div>
                <button className="btn primary" onClick={() => { cart.addMany(notInCart.map((r) => ({ label: r.label, tld: r.tld }))); cart.setOpen(true); }}>Get all</button>
              </div>
            )}
            <ul className="res-list">
              {results.map((r, i) => (
                <ResultRow key={r.tld} r={r} index={i} me={wallet.address} inCart={cart.has(r.label, r.tld)}
                  onHover={setHovered}
                  onBuy={() => buyNow(r)} onAdd={() => addOne(r)} onRemove={() => cart.remove(r.label, r.tld)} />
              ))}
            </ul>
            {ideas.length > 0 && (
              <div className="ideas">
                <span className="muted small">Similar names you can get</span>
                <div className="ideas-row">{ideas.map((s) => <button key={s} className="chip mono" onClick={() => search(s)}>{s}</button>)}</div>
              </div>
            )}
          </>
        )}
        </>
        )}
      </section>

      {!results.length && (
        <>
          <LiveStrip />

          <ol className="steps3 reveal-children" ref={steps} aria-label="How it works">
            <Step n={1} t="Search" d="Type a name and see it on every extension at once." />
            <Step n={2} t="Sign once" d="Sign in with email or a wallet and confirm once. No gas fee, no waiting." />
            <Step n={3} t="Use it everywhere" d="Get paid to your name and point people at one profile." />
          </ol>

          <section className="benefits" ref={benefits}>
            <h2 className="reveal is-in">Made to be easy to keep</h2>
            <div className="ben-grid reveal-children">
              <Benefit icon="refresh" t="Renews itself" d="Turn on auto renew and never lose your name to a missed date." tech="Rialo reactive workflows" />
              <Benefit icon="badge" t="One profile to point at" d="Keep your X, GitHub and site next to your name, so people find the right account from one place." tech="Public checks are on the roadmap" />
              <Benefit icon="bot" t="Names for your agents" d="Give an AI agent its own name and a spending limit it can't break." tech="Latch guards" />
              <Benefit icon="lock" t="Private until it's yours" d="Nobody can see which name you're buying and grab it first." tech="Rialo REX privacy" />
            </div>
          </section>

          <section className="agent-band reveal" ref={agentSec}>
            <div className="ab-copy">
              <span className="eyebrow">Built for agents</span>
              <h2>Your agent gets a name, not your keys</h2>
              <p className="muted">Create <span className="mono">keeper.yourname.rialo</span>, say what it may do and how much it may spend in a year. Every call passes the Halo Gateway on Latch in secure hardware before Halo checks it against your limits.</p>
              <div className="ab-actions">
                <Link className="btn primary" to="/developers">See the tools</Link>
                <Link className="btn" to="/atlas.rialo?tab=agents">Look at a live agent</Link>
              </div>
            </div>
            {/* An invented policy, so it says so rather than passing for live data. */}
            <div className="ab-policy">
              <span className="ab-tag">Example policy</span>
              <ul className="ab-rules">
                <li><Icon name="check" size={16} />Renew names<span className="muted">allowed</span></li>
                <li><Icon name="check" size={16} />Edit profile records<span className="muted">allowed</span></li>
                <li className="no"><Icon name="x" size={16} />Register new names<span className="muted">refused</span></li>
                <li className="spend"><span>Left this year</span><b className="tnum">$45 of $50</b><i /></li>
              </ul>
            </div>
          </section>

          <section className="two" ref={bottom}>
            <div className="panel reveal is-in">
              <div className="panel-head"><h3>Names people picked</h3>{reg.mode === "api" && <span className="live-dot">Live</span>}</div>
              <div className="samples">
                <SampleProfile label="atlas" tld="rialo" />
                <SampleProfile label="nova" tld="halo" />
                <SampleProfile label="oracle" tld="rialo" />
                <SampleProfile label="ledger" tld="rlo" />
              </div>
              <HeroStats />
            </div>
            <div className="panel faq reveal is-in">
              <h3>Questions</h3>
              <Faq q="What does a name cost?" a="$5 a year for names with 5 or more characters. Short names are rarer: $80 for 4 characters and $320 for 3. Same price on every extension." />
              <Faq q="What if I forget to renew?" a="Turn on auto renew and it's handled. If a name does lapse, you still have 90 days to renew it before anyone else can register it." />
              <Faq q="Can I sell or give away a name?" a="Yes. Open the name, go to Settings and transfer it to any Rialo address." />
              <Faq q="Do I need a crypto wallet?" a="No. Sign in with your email, Google or a passkey and Halo creates a Rialo-ready account for you. If you already use a Rialo, Solana or Ethereum wallet, you can sign in with that instead." />
              {reg.mode === "demo" && <Faq q="Is this live on Rialo?" a="This is a preview. Names you register here are saved in your browser only, and nothing is charged." />}
            </div>
          </section>
        </>
      )}
    </>
  );
}

/** Many labels at once: one row per name, a dot per extension. */
function BulkResults({ labels, tlds }: { labels: string[]; tlds: Tld[] }) {
  const reg = useRegistry();
  const cart = useCart();
  const toast = useToast();
  const rows = labels.map((label) => {
    const err = validateLabel(label);
    const cells = err ? [] : tlds.map((t) => ({ t, look: reg.lookup(label, t) }));
    return { label, err, cells, open: cells.filter((c) => c.look.status === "available") };
  });
  const free = rows.flatMap((r) => r.open.map((c) => ({ label: r.label, tld: c.t })));
  const notYet = free.filter((f) => !cart.has(f.label, f.tld));
  const total = reg.quote(notYet.map((f) => ({ ...f, years: 1 }))).total;
  return (
    <div className="bulk">
      <div className="bulk-head">
        <b>{rows.length} names checked</b>
        <span className="muted small">{free.length} open on {tlds.length} {tlds.length === 1 ? "extension" : "extensions"}</span>
      </div>
      <ul className="bulk-list">
        {rows.map((r) => (
          <li key={r.label}>
            <span className="mono bulk-name">{r.label}</span>
            {r.err
              ? <span className="small err bulk-err">{r.err}</span>
              : <span className="bulk-cells">
                  {r.cells.map(({ t, look }) => {
                    const open = look.status === "available";
                    const inCart = cart.has(r.label, t);
                    return (
                      <button key={t} type="button" className={`bulk-cell${open ? " open" : ""}${inCart ? " in" : ""}`}
                        disabled={!open}
                        aria-label={`${r.label}.${t} ${open ? (inCart ? "in cart" : `available, ${usd(look.yearlyUsd)} a year`) : look.status}`}
                        onClick={() => { if (inCart) cart.remove(r.label, t); else { cart.add(r.label, t); toast(`${full(r.label, t)} added`); } }}>
                        <span className="mono">.{t}</span>
                        {open ? (inCart ? <Icon name="check" size={13} stroke={2.8} /> : <small className="tnum">{usd(look.yearlyUsd)}</small>) : <small>{look.status === "active" ? "taken" : look.status}</small>}
                      </button>
                    );
                  })}
                </span>}
          </li>
        ))}
      </ul>
      <div className="bulk-foot">
        <span className="muted small">Tap an extension to add it. Prices are per year.</span>
        <button className="btn primary" disabled={!notYet.length}
          onClick={() => { cart.addMany(notYet); cart.setOpen(true); }}>
          {notYet.length ? `Add ${notYet.length} available · ${usd(total)}` : "All added"}
        </button>
      </div>
    </div>
  );
}

function Step({ n, t, d }: { n: number; t: string; d: string }) {
  return <li className="step3"><span className="step-n">{n}</span><div><b>{t}</b><p>{d}</p></div></li>;
}

function Benefit({ icon, t, d, tech }: { icon: IconName; t: string; d: string; tech: string }) {
  return <div className="ben"><span className="ben-ic"><Icon name={icon} size={22} /></span><h3>{t}</h3><p>{d}</p><small>{tech}</small></div>;
}

function Faq({ q, a }: { q: string; a: string }) {
  return <details className="faq-item"><summary>{q}<Icon name="chevron" size={16} /></summary><p>{a}</p></details>;
}

function ResultRow({ r, index, me, inCart, onBuy, onAdd, onRemove, onHover }: {
  r: Lookup; index: number; me: string | null; inCart: boolean; onBuy(): void; onAdd(): void; onRemove(): void;
  onHover(t: Tld | null): void;
}) {
  const name = full(r.label, r.tld);
  const mine = !!me && r.record?.owner === me;
  const open = r.status === "available" || r.status === "premium";
  let detail: React.ReactNode = null;
  if (open) detail = r.status === "premium"
    ? <><b className="tnum">{usd(r.yearlyUsd + r.premiumUsd)}</b><span className="muted"> first year · price halves daily</span></>
    : <><b className="tnum">{usd(r.yearlyUsd)}</b><span className="muted"> / year</span></>;
  else if (r.status === "active" && r.record) detail = <span className="muted">{mine ? "You own this" : <>Owned by <span className="mono">{short(r.record.owner)}</span></>} · until {fmtDate(r.record.expires)}</span>;
  else if (r.status === "grace" && r.record) detail = <span className="muted">Expired · opens {fmtDate(r.record.expires + GRACE_MS)}</span>;
  else if (r.status === "reserved") detail = <span className="muted">Kept for its brand owner</span>;

  return (
    <li className={`res-row pop${open ? " open" : ""}`} style={{ animationDelay: `${Math.min(index, 5) * 45}ms` }}
      onMouseEnter={() => onHover(r.tld)} onMouseLeave={() => onHover(null)}>
      <div className="res-main">
        <span className="res-name mono">{r.label}<span className="tld">.{r.tld}</span></span>
        <div className="res-meta"><StatusPill status={r.status} mine={mine} /><span className="res-detail">{detail}</span></div>
      </div>
      <div className="res-act">
        {open && (inCart
          ? <button className="btn in-cart" onClick={onRemove} aria-label={`Remove ${name} from cart`}><Icon name="check" size={16} />In cart</button>
          : <>
              <button className="icon-btn bordered" onClick={onAdd} aria-label={`Add ${name} to cart`} title="Add to cart"><Icon name="plus" size={18} /></button>
              <button className="btn primary" onClick={onBuy}>Register</button>
            </>)}
        {(r.status === "active" || r.status === "grace") && <Link className="btn" to={`/${name}`} viewTransition>{mine ? "Manage" : "View"}</Link>}
      </div>
    </li>
  );
}
