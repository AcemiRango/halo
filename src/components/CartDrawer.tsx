import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { cartName, useCart } from "../state/cart";
import { useRegistry } from "../state/registry";
import { useWallet } from "../wallet/WalletContext";
import { useToast } from "../state/toast";
import { rlo, short, usd } from "../lib/format";
import { explorerTx } from "../chain/rialo";
import { Pill, Stepper, Toggle } from "./ui";
import { Icon } from "./icons";

type Phase = "review" | "approve" | "seal" | "confirm" | "done" | "error";

export function CartDrawer() {
  const cart = useCart();
  const reg = useRegistry();
  const wallet = useWallet();
  const toast = useToast();
  const [autoRenew, setAutoRenew] = useState(true);
  const [primary, setPrimary] = useState<string>("");
  const [phase, setPhase] = useState<Phase>("review");
  const [err, setErr] = useState("");
  const [done, setDone] = useState<{ names: string[]; sig: string } | null>(null);
  const [resume, setResume] = useState(false);
  const [primaryTouched, setPrimaryTouched] = useState(false);

  const currentPrimary = wallet.address ? reg.primaryOf(wallet.address) : null;
  const q = reg.quote(cart.items);
  const unavailable = cart.items.filter((i) => {
    const s = reg.lookup(i.label, i.tld).status;
    return s !== "available" && s !== "premium";
  });

  // Default primary: first name in the cart when the wallet has none yet.
  useEffect(() => {
    if (!cart.items.length) { setPrimary(""); return; }
    if (primary && cart.items.some((i) => cartName(i) === primary)) return;
    if (primaryTouched && !primary) return;
    setPrimary(currentPrimary ? "" : cartName(cart.items[0]));
  }, [cart.items, currentPrimary, primary, primaryTouched]);

  useEffect(() => { if (cart.open && phase === "done" && cart.items.length) setPhase("review"); }, [cart.open]); // eslint-disable-line

  const close = () => { cart.setOpen(false); if (phase === "done" || phase === "error") setPhase("review"); };

  // The drawer covers the page, so it has to behave like a dialog: Escape closes it,
  // Tab stays inside it, and whatever opened it gets the focus back.
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!cart.open) {
      // Nothing to give back on first render: the page has not been taken over yet.
      if (!wasOpen.current) return;
      wasOpen.current = false;
      // The button that opened the drawer may have been replaced while it was open
      // (a row that now says "In cart"), so fall back to the cart button in the header.
      const kept = opener.current;
      const back = kept && kept !== document.body && document.contains(kept)
        ? kept
        : document.querySelector<HTMLElement>(".cart-btn");
      opener.current = null;
      // Marking the drawer inert blurs whatever was focused inside it, and that lands
      // after this effect, so the focus has to be set on the next frame to survive.
      requestAnimationFrame(() => requestAnimationFrame(() => back?.focus?.()));
      return;
    }
    wasOpen.current = true;
    // Only a real control is worth returning to; the body is not one.
    const from = document.activeElement as HTMLElement | null;
    if (from && from !== document.body && !panel.current?.contains(from)) opener.current = from;
    const box = panel.current;
    const focusable = () => [...(box?.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
    ) ?? [])].filter((el) => el.offsetParent !== null);
    focusable()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab") return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      const here = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (here === first || !box?.contains(here))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (here === last || !box?.contains(here))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [cart.open]); // eslint-disable-line

  // Set when the person stops waiting for their wallet. A signature that arrives
  // afterwards must not be sent: dropping it here is the only honest cancel there is.
  const abandoned = useRef(false);

  async function checkout() {
    if (!wallet.auth) { setResume(true); wallet.openPicker(); return; }
    setErr("");
    abandoned.current = false;
    try {
      setPhase("approve");
      const names = cart.items.map(cartName);
      const items = cart.items;
      // The steps follow the real work: waiting for the signature, then the network.
      const watched = {
        address: wallet.auth.address,
        sign: async (m: string) => {
          setPhase("approve");
          const sig = await wallet.auth!.sign(m);
          if (abandoned.current) throw new Error("You stopped before signing. Nothing was sent and nothing was charged.");
          setPhase("confirm");
          return sig;
        },
      };
      const t = await reg.register(watched, items, { primary: primary || null, autoRenew });
      setDone({ names, sig: t.signature });
      cart.clear();
      setPhase("done");
      toast(names.length > 1 ? `${names.length} names are yours` : `${names[0]} is yours`);
    } catch (e) {
      const m = e instanceof Error ? e.message : "The registration didn't go through.";
      setErr(/reject|denied|cancel/i.test(m) ? "You cancelled in your wallet. Nothing was charged." : m);
      setPhase("error");
    }
  }

  // Picked a wallet from the cart: carry straight on to checkout.
  useEffect(() => {
    if (resume && wallet.address && cart.items.length) { setResume(false); checkout(); }
    if (resume && !wallet.pickerOpen && !wallet.address && wallet.connecting !== "email") setResume(false);
  }, [resume, wallet.address, wallet.pickerOpen, wallet.connecting]); // eslint-disable-line

  const busy = phase === "approve" || phase === "seal" || phase === "confirm";
  const stepState = (p: Phase) => {
    const order: Phase[] = ["approve", "confirm", "done"];
    const i = order.indexOf(p), c = order.indexOf(phase);
    return c > i ? "done" : c === i ? "active" : "";
  };

  return (
    <>
      <div className={`scrim${cart.open ? " show" : ""}`} onClick={close} aria-hidden="true" />
      <aside ref={panel} className={`drawer${cart.open ? " open" : ""}`} role="dialog" aria-modal="true"
        aria-labelledby="cart-title" aria-hidden={!cart.open} inert={!cart.open}>
        <div className="drawer-head">
          <h2 id="cart-title">{phase === "done" ? "You're all set" : "Your cart"}</h2>
          <button className="icon-btn" onClick={close} aria-label="Close cart">×</button>
        </div>

        {phase === "done" && done ? (
          <div className="drawer-body">
            <div className="success-ring"><span>✓</span></div>
            <p className="center">These names now point to <span className="mono">{short(wallet.address, 6)}</span>.</p>
            <ul className="done-list">
              {done.names.map((n) => (
                <li key={n}><Link to={`/${n}`} onClick={close} className="mono">{n}</Link><Icon name="check" size={16} className="done-tick" /></li>
              ))}
            </ul>
            <p className="muted small center">
              Transaction <span className="mono">{short(done.sig, 8)}</span>
              {explorerTx(done.sig) && <> · <a href={explorerTx(done.sig)!} target="_blank" rel="noreferrer">View in explorer</a></>}
            </p>
            {autoRenew && <p className="muted small center">Auto renew is on. A Rialo workflow renews each name a month before it expires.</p>}
            <div className="done-acts">
              <Link className="btn primary block" to={`/${done.names[0]}?edit=1`} onClick={close}>Set up your profile</Link>
              <Link className="btn block" to="/names" onClick={close}>See all my names</Link>
            </div>
          </div>
        ) : cart.items.length === 0 ? (
          <div className="drawer-body empty-cart">
            <p><b>Your cart is empty.</b></p>
            <p className="muted">Search a name and add it on one or more extensions.</p>
          </div>
        ) : (
          <>
            <div className="drawer-body">
              <div className="cart-years">
                <span className="muted small">Period for all</span>
                {[1, 2, 3, 5].map((y) => (
                  <button key={y} className={`chip${cart.items.every((i) => i.years === y) ? " on" : ""}`} onClick={() => cart.setAllYears(y)} disabled={busy}>{y} yr</button>
                ))}
              </div>
              <ul className="cart-list">
                {cart.items.map((i, idx) => {
                  const line = q.lines[idx];
                  const bad = unavailable.includes(i);
                  return (
                    <li key={cartName(i)} className={bad ? "bad" : ""}>
                      <div className="ci-top">
                        <span className="mono ci-name">{i.label}<span className="tld">.{i.tld}</span></span>
                        <button className="link-btn" onClick={() => cart.remove(i.label, i.tld)} disabled={busy}>Remove</button>
                      </div>
                      <div className="ci-bot">
                        <Stepper value={i.years} onChange={(v) => cart.setYears(i.label, i.tld, v)} label={`Years for ${cartName(i)}`} />
                        <span className="tnum ci-price">{usd(line.subtotal)}</span>
                      </div>
                      {line.premium > 0 && <p className="small warn-text">Includes a {usd(line.premium)} premium that drops by half every day.</p>}
                      {bad && <p className="small err">Someone else registered this name. Remove it to continue.</p>}
                    </li>
                  );
                })}
              </ul>

              <div className="opt">
                <div>
                  <b>Primary name</b>
                  <p className="muted small">Wallets and apps show this instead of your long address.</p>
                </div>
                <select className="input sel" value={primary} onChange={(e) => { setPrimaryTouched(true); setPrimary(e.target.value); }} disabled={busy} aria-label="Primary name">
                  <option value="">{currentPrimary ? `Keep ${currentPrimary}` : "Don't set"}</option>
                  {cart.items.map((i) => <option key={cartName(i)} value={cartName(i)}>{cartName(i)}</option>)}
                </select>
              </div>
              <div className="opt">
                <div>
                  <b>Auto renew</b>
                  <p className="muted small">We renew it a month before it expires, so you never lose it. Turn off any time.</p>
                </div>
                <Toggle checked={autoRenew} onChange={setAutoRenew} label="Auto renew" disabled={busy} />
              </div>
            </div>

            <div className="drawer-foot">
              <div className="lines tnum">
                <div><span>Names ({cart.items.length})</span><span>{usd(q.subtotal)}</span></div>
                {q.bundleDiscount > 0 && <div className="save"><span>Bundle, same name on more extensions</span><span>−{usd(q.bundleDiscount)}</span></div>}
                <div><span>Network fee</span><span className="muted">Covered by Stake for Service</span></div>
                <div className="total"><span>Total</span><span>{usd(q.total)} <small className="muted">≈ {rlo(q.total)}</small></span></div>
              </div>

              {busy || phase === "error" ? (
                <div className="phases">
                  <div className={`ph ${stepState("approve")}`}>{wallet.kind === "email" ? "Waiting for your account to confirm" : "Confirm in your wallet"}</div>
                  <div className={`ph ${stepState("confirm")}`}>Registering on Rialo</div>
                  {phase === "approve" && wallet.kind === "email" && (
                    <p className="muted small">A Privy window should be open. If you can’t see one, check for a blocked popup, then cancel and try again.</p>
                  )}
                  {phase === "error" && <p className="err">{err}</p>}
                  {phase === "error" && <button className="btn primary block" onClick={checkout}>Try again</button>}
                  {/* Before signing there is nothing to undo, so leaving is safe. After it,
                      the request is already with the server and only its answer decides. */}
                  {phase === "approve" && (
                    <button className="btn block" onClick={() => { abandoned.current = true; setPhase("review"); setErr(""); }}>
                      Stop waiting
                    </button>
                  )}
                  {phase === "confirm" && (
                    <p className="muted small center">This is with the Halo server now, so it can't be called back. The result will show here.</p>
                  )}
                </div>
              ) : (
                <button className="btn primary block lg" onClick={checkout} disabled={unavailable.length > 0}>
                  {wallet.address ? `Register ${cart.items.length > 1 ? `${cart.items.length} names` : cartName(cart.items[0])}` : "Sign in to register"}
                </button>
              )}
              <p className="muted tiny center">One signature. No gas fee, no waiting.</p>
              {reg.mode === "demo" && <p className="center"><Pill tone="warn">Demo: nothing is charged</Pill></p>}
            </div>
          </>
        )}
      </aside>
    </>
  );
}
