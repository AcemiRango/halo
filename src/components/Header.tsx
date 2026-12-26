import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useWallet } from "../wallet/WalletContext";
import { useCart } from "../state/cart";
import { useRegistry } from "../state/registry";
import { useTheme } from "../state/theme";
import { useToast } from "../state/toast";
import { short } from "../lib/format";
import { splitFull } from "../lib/names";
import { Avatar, Ring } from "./ui";
import { Icon } from "./icons";

export function Header() {
  const w = useWallet();
  const cart = useCart();
  const reg = useRegistry();
  const { theme, toggle } = useTheme();
  const toast = useToast();
  const nav = useNavigate();
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const primary = w.address ? reg.primaryOf(w.address) : null;
  const p = primary ? splitFull(primary) : null;
  const rec = p ? reg.get(p.label, p.tld) : null;

  // The bar gains a hairline and a deeper blur once the page moves under it.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 6);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    document.addEventListener("click", f); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("click", f); document.removeEventListener("keydown", k); };
  }, []);

  const go = (to: string) => { setMenu(false); nav(to); };

  return (
    <header className={`top${scrolled ? " scrolled" : ""}`}>
      <div className="bar">
        <Link className="brand" to="/" aria-label="Halo home"><Ring />Halo</Link>
        <nav className="links" aria-label="Main">
          <NavLink to="/" end>Search</NavLink>
          <NavLink to="/names">My names</NavLink>
          <NavLink to="/how">How it works</NavLink>
          <NavLink to="/developers">Developers</NavLink>
        </nav>
        <div className="spacer" />
        <button className="icon-btn" onClick={toggle} aria-label={theme === "dark" ? "Switch to day mode" : "Switch to night mode"} title={theme === "dark" ? "Day mode" : "Night mode"}>
          <Icon name={theme === "dark" ? "sun" : "moon"} size={19} />
        </button>
        <button className="icon-btn cart-btn" onClick={() => cart.setOpen(true)} aria-label={`Cart, ${cart.items.length} ${cart.items.length === 1 ? "name" : "names"}`}>
          <Icon name="cart" size={19} />
          {cart.items.length > 0 && <span key={cart.items.length} className="badge tnum">{cart.items.length}</span>}
        </button>
        {w.address ? (
          <div className="acct" ref={ref}>
            <button className="btn acct-btn" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-haspopup="menu">
              {primary ? <Avatar rec={rec} label={primary} size={24} /> : <span className="acct-dot" />}
              <span className="mono acct-name">{primary ?? short(w.address)}</span>
            </button>
            {menu && (
              <div className="menu" role="menu">
                <div className="menu-head">
                  <small className="muted">{w.kind === "email" ? `Signed in as ${w.walletName}` : w.kind === "demo" ? "Demo wallet" : `${w.walletName} · ${w.kind === "evm" ? "Ethereum" : w.kind === "solana" ? "Solana" : "Rialo"}`}</small>
                  <span className="mono small">{short(w.address, 8)}</span>
                </div>
                <button role="menuitem" onClick={() => go("/names")}><Icon name="user" size={16} />My names</button>
                {primary && <button role="menuitem" onClick={() => go(`/${primary}`)}><Icon name="badge" size={16} />My profile</button>}
                <button role="menuitem" onClick={() => { navigator.clipboard?.writeText(w.address!); toast("Address copied"); setMenu(false); }}><Icon name="copy" size={16} />Copy address</button>
                <button role="menuitem" onClick={() => { setMenu(false); w.disconnect(); toast("Signed out"); }}><Icon name="x" size={16} />Sign out</button>
              </div>
            )}
          </div>
        ) : (
          // Not the page's primary action: on a page of results, Register is. This one
          // stays a quiet outline button so one blue button keeps meaning one thing.
          <button className="btn" onClick={w.openPicker} aria-label="Sign in"><Icon name="user" size={17} /><span className="hide-xs">Sign in</span></button>
        )}
      </div>
      <nav className="mobnav" aria-label="Main mobile">
        <NavLink to="/" end><Icon name="search" size={16} />Search</NavLink>
        <NavLink to="/names"><Icon name="user" size={16} />Names</NavLink>
        <NavLink to="/how"><Icon name="info" size={16} />How</NavLink>
        <NavLink to="/developers"><Icon name="code" size={16} />Build</NavLink>
      </nav>
    </header>
  );
}
