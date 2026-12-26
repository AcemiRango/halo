/**
 * Email, Google and passkey sign in through Privy. Rialo's pitch is that real
 * users shouldn't need to know what a wallet is, so Privy creates an embedded
 * Solana-format (ed25519, base58) wallet on first login. That address is a
 * valid Rialo account, and it signs Halo writes exactly like any other wallet.
 */
import { Component, Suspense, createContext, lazy, useContext, useEffect, useState, type ReactNode } from "react";

/** Why email sign in isn't on offer, so the dialog can say something true. */
export type PrivyReason = "on" | "no-app" | "loading" | "failed";

export interface PrivyState {
  available: boolean;       // false when VITE_PRIVY_APP_ID isn't set
  reason: PrivyReason;
  ready: boolean;
  authenticated: boolean;
  address: string | null;   // embedded wallet address
  label: string | null;     // email or Google account shown in the menu
  login(): void;
  logout(): Promise<void>;
  sign(message: string): Promise<string>;
}

const off = (reason: PrivyReason): PrivyState => ({
  available: false, reason, ready: true, authenticated: false, address: null, label: null,
  login: () => {}, logout: async () => {}, sign: async () => { throw new Error("Email sign in isn't set up."); },
});
const unavailable = off("no-app");

/**
 * Which sign in methods the Privy app actually has switched on. The dashboard is the
 * source of truth, so the button never offers Google or a passkey when they are off.
 */
export interface PrivyMethods { email: boolean; google: boolean; passkey: boolean }
let methodsCache: Promise<PrivyMethods> | null = null;

export function usePrivyMethods(): PrivyMethods {
  const [m, setM] = useState<PrivyMethods>({ email: true, google: false, passkey: false });
  useEffect(() => {
    if (!APP_ID) return;
    methodsCache ??= fetch(`https://auth.privy.io/api/v1/apps/${APP_ID}`, { headers: { "privy-app-id": APP_ID } })
      .then((r) => r.json())
      .then((j: Record<string, unknown>) => ({ email: j.email_auth !== false, google: j.google_oauth === true, passkey: j.passkey_auth === true }))
      .catch(() => { methodsCache = null; return { email: true, google: false, passkey: false }; });
    let on = true;
    methodsCache.then((x) => { if (on) setM(x); });
    return () => { on = false; };
  }, []);
  return m;
}

export const PrivyCtx = createContext<PrivyState>(unavailable);
export const usePrivyState = () => useContext(PrivyCtx);

const PrivyInner = lazy(() => import("./privy-inner"));

const APP_ID = import.meta.env.VITE_PRIVY_APP_ID as string | undefined;

/** If Privy can't start (wrong app id, blocked network), the rest of the site keeps working. */
class PrivyBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn("Email sign in is off:", e instanceof Error ? e.message : e); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function PrivyGate({ children }: { children: ReactNode }) {
  const gate = (reason: PrivyReason) => <PrivyCtx.Provider value={off(reason)}>{children}</PrivyCtx.Provider>;
  // Load the SDK once the page is interactive, not before it has painted.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!APP_ID) return;
    const idle = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) { const id = idle(() => setReady(true), { timeout: 2500 }); return () => (window as unknown as { cancelIdleCallback?: (i: number) => void }).cancelIdleCallback?.(id); }
    const t = setTimeout(() => setReady(true), 600);
    return () => clearTimeout(t);
  }, []);
  if (!APP_ID) return gate("no-app");
  if (!ready) return gate("loading");
  return (
    <PrivyBoundary fallback={gate("failed")}>
      <Suspense fallback={gate("loading")}><PrivyInner>{children}</PrivyInner></Suspense>
    </PrivyBoundary>
  );
}

