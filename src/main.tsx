import "./polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, HashRouter, Link, Route, Routes, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import { FrostProvider, createConfig } from "@rialo/frost";
import { clientConfig, env } from "./chain/rialo";
import { WalletProvider, useWallet } from "./wallet/WalletContext";
import { PrivyGate } from "./wallet/privy";
import { RegistryProvider, useAccountSync, useRegistry } from "./state/registry";
import { CartProvider } from "./state/cart";
import { ToastProvider, useToast } from "./state/toast";
import { Header } from "./components/Header";
import { CartDrawer } from "./components/CartDrawer";
import { WalletPicker } from "./components/WalletPicker";
import { CartBar } from "./components/CartBar";
import Home from "./pages/Home";
import Names from "./pages/Names";
import Profile from "./pages/Profile";
import How from "./pages/How";
import Developers from "./pages/Developers";
import "./styles.css";

const frostConfig = createConfig({ clientConfig: clientConfig(), autoConnect: true });

// The single-file preview has no server rewrites, so it routes with the hash.
const Router = import.meta.env.MODE === "singlefile" ? HashRouter : BrowserRouter;

function AccountSync() {
  const w = useWallet();
  useAccountSync(w.auth);
  return null;
}

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

function Footer() {
  const reg = useRegistry();
  const toast = useToast();
  // After a few seconds of silence, say so instead of spinning "connecting" forever.
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(t); }, []);
  return (
    <footer className="foot">
      {/* Rialo's own mark, served from this site, linking back to them. Halo is an
          independent project, so this says built on, never official. */}
      <a className="built-on" href="https://rialo.io" target="_blank" rel="noreferrer noopener">
        <img src="/rialo-mark.png" alt="" width="22" height="22" />
        <span>Built on <b>Rialo</b><span className="muted"> · {env.network}</span></span>
      </a>
      <span className="foot-state">
        {reg.mode === "demo" && <>Preview: names are saved in this browser only. <button className="link-btn" onClick={() => { reg.reset?.(); toast("Preview reset"); }}>Start over</button></>}
        {/* The registry is the only source of names, so when it is unreachable nothing
            works, search included. Saying otherwise sent people looking for a bug. */}
        {reg.mode === "api" && (reg.ready
          ? <><span className="state-dot ok" />Connected to the Halo server</>
          : slow || reg.error
            ? <><span className="state-dot bad" />Can’t reach the Halo server. Names can’t be checked or registered until it answers.</>
            : <><span className="state-dot" />Connecting to the Halo server…</>)}
      </span>
    </footer>
  );
}

function App() {
  return (
    <FrostProvider config={frostConfig}>
      <PrivyGate>
      <WalletProvider>
        <RegistryProvider>
          <CartProvider>
            <ToastProvider>
              <Router>
                <ScrollTop />
                <AccountSync />
                <a className="skip" href="#main">Skip to content</a>
                <Header />
                <main id="main" className="wrap">
                  <Routes>
                    <Route path="/" element={<Home />} />
                    <Route path="/names" element={<Names />} />
                    <Route path="/how" element={<How />} />
                    <Route path="/developers" element={<Developers />} />
                    <Route path="/:name" element={<Profile />} />
                    <Route path="*" element={<div className="page empty"><h3>Page not found</h3><Link className="btn" to="/">Go to search</Link></div>} />
                  </Routes>
                </main>
                <div className="wrap"><Footer /></div>
                <CartBar />
                <CartDrawer />
                <WalletPicker />
              </Router>
            </ToastProvider>
          </CartProvider>
        </RegistryProvider>
      </WalletProvider>
      </PrivyGate>
    </FrostProvider>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
