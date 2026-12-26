import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  useActiveAccount, useActiveWallet, useConnectWallet, useDisconnectWallet, useSignMessage, useWallets,
} from "@rialo/frost";
import { base58, demoKeypair } from "../core/crypto";
import type { Auth } from "../core/types";
import { usePrivyState, type PrivyReason } from "./privy";
import { watchEvmWallets, watchSolanaWallets, type ExtWallet } from "./sources";

export type Kind = "email" | "rialo" | "solana" | "evm" | "demo";

export interface WalletOption { id: string; name: string; icon?: string; family: "rialo" | "solana" | "evm" }

interface WalletCtx {
  address: string | null;
  kind: Kind | null;
  walletName: string | null;
  options: WalletOption[];
  email: { available: boolean; ready: boolean; reason: PrivyReason };
  connecting: string | null;
  error: string | null;
  pickerOpen: boolean;
  auth: Auth | null;
  openPicker(): void;
  closePicker(): void;
  connectEmail(): void;
  connect(option: WalletOption): Promise<void>;
  connectDemo(): void;
  disconnect(): void;
  /** Signs a message with a second sign in, without giving up the current one. */
  proveWith(target: { kind: "email" } | { option: WalletOption }, message: (address: string) => string): Promise<{ address: string; signature: string }>;
}

const Ctx = createContext<WalletCtx | null>(null);
const DEMO_KEY = "halo-demo-key";
const LAST_KEY = "halo-last-wallet";
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del: (k: string) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

export function WalletProvider({ children }: { children: ReactNode }) {
  // Rialo wallets through Frost
  const frostWallets = useWallets();
  const account = useActiveAccount();
  const active = useActiveWallet();
  const { mutateAsync: frostConnect } = useConnectWallet();
  const { mutateAsync: frostDisconnect } = useDisconnectWallet();
  const { mutateAsync: frostSign } = useSignMessage();
  // Email, Google, passkey through Privy
  const privy = usePrivyState();
  // Solana and EVM wallets
  const [sol, setSol] = useState<ExtWallet[]>([]);
  const [evm, setEvm] = useState<ExtWallet[]>([]);
  const [ext, setExt] = useState<{ w: ExtWallet; address: string } | null>(null);
  const [demo, setDemo] = useState(() => { const s = store.get(DEMO_KEY); return s ? demoKeypair(s) : null; });

  const [pickerOpen, setPickerOpen] = useState(false);
  // While linking a second sign in, the active identity must not change under the user.
  const [pinned, setPinned] = useState<Kind | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailPending, setEmailPending] = useState(false);
  const tried = useRef(false);
  const privyRef = useRef(privy);
  privyRef.current = privy;
  const accountRef = useRef(account);
  accountRef.current = account;

  useEffect(() => watchSolanaWallets(setSol), []);
  useEffect(() => watchEvmWallets(setEvm), []);

  // Quietly reconnect the last Solana or EVM wallet after a reload.
  useEffect(() => {
    if (tried.current || ext) return;
    const last = store.get(LAST_KEY);
    const w = [...sol, ...evm].find((x) => x.id === last);
    if (!w) return;
    tried.current = true;
    w.connect(true).then((address) => setExt({ w, address })).catch(() => store.del(LAST_KEY));
  }, [sol, evm, ext]);

  // Close the picker once Privy finishes signing in.
  useEffect(() => {
    if (emailPending && privy.address) { setEmailPending(false); setPickerOpen(false); }
  }, [emailPending, privy.address]);

  const clearOthers = useCallback(async (keep: Kind) => {
    if (keep !== "rialo" && account) await frostDisconnect().catch(() => {});
    if (keep !== "email" && privy.authenticated) await privy.logout().catch(() => {});
    if (keep !== "solana" && keep !== "evm" && ext) { await ext.w.disconnect(); setExt(null); store.del(LAST_KEY); }
    if (keep !== "demo" && demo) { setDemo(null); store.del(DEMO_KEY); }
  }, [account, frostDisconnect, privy, ext, demo]);

  const connect = useCallback(async (o: WalletOption) => {
    setError(null); setConnecting(o.id);
    try {
      if (o.family === "rialo") {
        await clearOthers("rialo");
        await frostConnect({ walletName: o.name });
      } else {
        const w = [...sol, ...evm].find((x) => x.id === o.id);
        if (!w) throw new Error(`${o.name} isn't available anymore. Reload and try again.`);
        const address = await w.connect(false);
        await clearOthers(w.family);
        setExt({ w, address });
        store.set(LAST_KEY, w.id);
      }
      setPickerOpen(false);
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      setError(/reject|denied|cancel/i.test(m) ? "You cancelled in the wallet." : m || `${o.name} didn't connect. Open it and try again.`);
    } finally { setConnecting(null); }
  }, [clearOthers, frostConnect, sol, evm]);

  const connectEmail = useCallback(() => {
    setError(null);
    if (!privy.available) { setError("Email sign in isn't switched on for this site yet."); return; }
    // Our picker is a modal dialog; close it so Privy's own window can take focus.
    setPickerOpen(false);
    clearOthers("email").then(() => { setEmailPending(true); privy.login(); });
  }, [privy, clearOthers]);

  const connectDemo = useCallback(() => {
    const kp = demo ?? demoKeypair();
    clearOthers("demo").then(() => { setDemo(kp); store.set(DEMO_KEY, kp.secret); setPickerOpen(false); });
  }, [demo, clearOthers]);

  const disconnect = useCallback(() => {
    if (account) frostDisconnect().catch(() => {});
    if (privy.authenticated) privy.logout().catch(() => {});
    if (ext) { ext.w.disconnect(); setExt(null); store.del(LAST_KEY); }
    if (demo) { setDemo(null); store.del(DEMO_KEY); }
  }, [account, frostDisconnect, privy, ext, demo]);

  // One active identity, in order of how deliberate the choice was.
  const current = useMemo((): { kind: Kind; name: string; auth: Auth } | null => {
    const byKind: Partial<Record<Kind, { kind: Kind; name: string; auth: Auth }>> = {};
    if (account) byKind.rialo = { kind: "rialo", name: active?.name ?? "Rialo wallet", auth: { address: account.address, sign: async (m) => base58((await frostSign({ message: m })).signature) } };
    if (privy.address) byKind.email = { kind: "email", name: privy.label ?? "Email account", auth: { address: privy.address, sign: privy.sign } };
    if (ext) byKind[ext.w.family] = { kind: ext.w.family, name: ext.w.name, auth: { address: ext.address, sign: (m) => ext.w.sign(ext.address, m) } };
    if (demo) byKind.demo = { kind: "demo", name: "Demo wallet", auth: { address: demo.address, sign: async (m) => demo.sign(m) } };
    if (pinned && byKind[pinned]) return byKind[pinned]!;
    if (account) return { kind: "rialo", name: active?.name ?? "Rialo wallet", auth: { address: account.address, sign: async (m) => base58((await frostSign({ message: m })).signature) } };
    if (privy.address) return { kind: "email", name: privy.label ?? "Email account", auth: { address: privy.address, sign: privy.sign } };
    if (ext) return { kind: ext.w.family, name: ext.w.name, auth: { address: ext.address, sign: (m) => ext.w.sign(ext.address, m) } };
    if (demo) return { kind: "demo", name: "Demo wallet", auth: { address: demo.address, sign: async (m) => demo.sign(m) } };
    return null;
  }, [account, active, frostSign, privy, ext, demo, pinned]);

  const options = useMemo<WalletOption[]>(() => [
    ...frostWallets.map((w) => ({ id: `rialo:${w.name}`, name: w.name, icon: w.icon, family: "rialo" as const })),
    ...sol.map((w) => ({ id: w.id, name: w.name, icon: w.icon, family: "solana" as const })),
    ...evm.map((w) => ({ id: w.id, name: w.name, icon: w.icon, family: "evm" as const })),
  ], [frostWallets, sol, evm]);

  /**
   * Gets a signature out of a second sign in so it can be linked. The active
   * identity is pinned first, so connecting the other one doesn't swap it.
   */
  const proveWith = useCallback(async (target: { kind: "email" } | { option: WalletOption }, message: (address: string) => string) => {
    if (!current) throw new Error("Sign in first.");
    setPinned(current.kind);
    try {
      if ("kind" in target) {
        if (!privy.available) throw new Error("Email sign in isn't switched on for this site yet.");
        if (!privy.address) {
          privy.login();
          const until = Date.now() + 180_000;
          // Privy opens its own window; wait for the account it creates.
          while (!privyRef.current.address && Date.now() < until) await new Promise((r) => setTimeout(r, 400));
          if (!privyRef.current.address) throw new Error("Email sign in didn't finish.");
        }
        const address = privyRef.current.address!;
        return { address, signature: await privyRef.current.sign(message(address)) };
      }
      const o = target.option;
      if (o.family === "rialo") {
        await frostConnect({ walletName: o.name });
        const addr = accountRef.current?.address;
        if (!addr) throw new Error("That wallet didn't connect.");
        const sig = base58((await frostSign({ message: message(addr) })).signature);
        if (current.kind !== "rialo") await frostDisconnect().catch(() => {});
        return { address: addr, signature: sig };
      }
      const w = [...sol, ...evm].find((x) => x.id === o.id);
      if (!w) throw new Error(`${o.name} isn't available anymore. Reload and try again.`);
      const address = await w.connect(false);
      const signature = await w.sign(address, message(address));
      if (!(ext && ext.w.id === w.id)) await w.disconnect().catch(() => {});
      return { address, signature };
    } finally {
      setPinned(null);
    }
  }, [current, privy, sol, evm, ext, frostConnect, frostSign, frostDisconnect]);

  const value = useMemo<WalletCtx>(() => ({
    address: current?.auth.address ?? null,
    kind: current?.kind ?? null,
    walletName: current?.name ?? null,
    options,
    email: { available: privy.available, ready: privy.ready, reason: privy.reason },
    connecting: connecting ?? (emailPending ? "email" : null),
    error,
    pickerOpen,
    auth: current?.auth ?? null,
    openPicker: () => { setError(null); setPickerOpen(true); },
    closePicker: () => { setPickerOpen(false); setEmailPending(false); },
    connectEmail,
    connect,
    connectDemo,
    disconnect,
    proveWith,
  }), [current, options, privy.available, privy.ready, connecting, emailPending, error, pickerOpen, connectEmail, connect, connectDemo, disconnect, proveWith]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet must be used inside WalletProvider");
  return v;
}
