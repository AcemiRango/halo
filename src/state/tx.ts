import { useCallback, useState } from "react";
import { useWallet } from "../wallet/WalletContext";
import { useToast } from "./toast";
import type { Auth } from "../core/types";

/**
 * Runs a write with the connected wallet. Opens the wallet picker when nobody
 * is connected, shows a toast on success and a readable message on failure.
 */
export function useTx() {
  const w = useWallet();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const run = useCallback(async <T,>(key: string, fn: (auth: Auth) => Promise<T>, done?: string): Promise<T | null> => {
    if (!w.auth) { w.openPicker(); return null; }
    setBusy(key);
    try {
      const out = await fn(w.auth);
      if (done) toast(done);
      return out;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "That didn't go through.";
      toast(/reject|denied|cancel/i.test(msg) ? "You cancelled in your wallet."
        // An older server than the site: say which side is behind instead of repeating its wording.
        : /unknown operation/i.test(msg) ? "This Halo server is older than the site and doesn't know that action yet."
        : msg);
      return null;
    } finally {
      setBusy(null);
    }
  }, [w, toast]);

  return { run, busy };
}
