import { createContext, useContext, useEffect, useReducer, type ReactNode } from "react";
import { createDemoRegistry } from "../chain/demo";
import { createApiRegistry } from "../chain/api";
import { env } from "../chain/rialo";
import type { HaloRegistry } from "../core/types";

// With VITE_HALO_API_URL set, every visitor and every agent shares the server's
// registry. Without it, the site runs a private demo in this browser.
const registry: HaloRegistry = env.api ? createApiRegistry(env.api) : createDemoRegistry();

const Ctx = createContext<HaloRegistry>(registry);

export function RegistryProvider({ children }: { children: ReactNode }) {
  return <Ctx.Provider value={registry}>{children}</Ctx.Provider>;
}

/**
 * In api mode the public snapshot carries no links, so after signing in we ask the
 * server which sign ins share this account and keep the answer in this browser.
 */
export function useAccountSync(auth: { address: string; sign(m: string): Promise<string> } | null) {
  const r = useContext(Ctx);
  useEffect(() => {
    if (!auth || !r.loadAccount) return;
    let on = true;
    const run = () => { if (on) r.loadAccount!(auth).catch(() => {}); };
    run();
    return () => { on = false; };
  }, [r, auth?.address]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Returns the registry and re-renders the caller whenever its state changes. */
export function useRegistry(): HaloRegistry {
  const r = useContext(Ctx);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => r.subscribe(bump), [r]);
  useEffect(() => { const t = setInterval(bump, 60_000); return () => clearInterval(t); }, []);
  return r;
}
