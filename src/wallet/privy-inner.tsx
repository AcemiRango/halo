/**
 * The Privy half, in its own chunk. PrivyGate imports it after first paint, so the
 * SDK never sits on the critical path; a returning visitor is still signed back in.
 */
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import { useCreateWallet, useSignMessage, useWallets } from "@privy-io/react-auth/solana";
import { base58 } from "../core/crypto";
import { useTheme } from "../state/theme";
import { PrivyCtx, type PrivyState } from "./privy";

const APP_ID = import.meta.env.VITE_PRIVY_APP_ID as string | undefined;
const CLIENT_ID = import.meta.env.VITE_PRIVY_CLIENT_ID as string | undefined;

export default function PrivyInner({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <PrivyProvider
      appId={APP_ID!}
      clientId={CLIENT_ID || undefined}
      config={{
        loginMethods: ["email", "google", "passkey"],
        appearance: { theme, accentColor: theme === "dark" ? "#7C8CFF" : "#3D5AFE", landingHeader: "Sign in to Halo", loginMessage: "Your name, no wallet needed. We create a Rialo-ready account for you.", showWalletLoginFirst: false },
        embeddedWallets: { solana: { createOnLogin: "all-users" }, ethereum: { createOnLogin: "off" } },
      }}
    >
      <Bridge>{children}</Bridge>
    </PrivyProvider>
  );
}

function Bridge({ children }: { children: ReactNode }) {
  const { ready, authenticated, login, logout, user } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { signMessage } = useSignMessage();
  const { createWallet } = useCreateWallet();
  const creating = useRef(false);

  const embedded = wallets.find((w) => (w.standardWallet as unknown as { isPrivyWallet?: boolean }).isPrivyWallet) ?? wallets[0] ?? null;

  // Older accounts may not have an embedded wallet yet: make one once.
  useEffect(() => {
    if (ready && authenticated && walletsReady && !embedded && !creating.current) {
      creating.current = true;
      createWallet().catch(() => {}).finally(() => { creating.current = false; });
    }
  }, [ready, authenticated, walletsReady, embedded, createWallet]);

  const value = useMemo<PrivyState>(() => ({
    available: true,
    reason: "on" as const,
    ready,
    authenticated,
    address: authenticated ? embedded?.address ?? null : null,
    label: user?.email?.address ?? user?.google?.email ?? (user?.linkedAccounts?.some((a) => a.type === "passkey") ? "Passkey account" : null),
    login: () => login(),
    logout: () => logout(),
    sign: async (message: string) => {
      if (!embedded) throw new Error("Your account has no wallet yet. Sign out, sign in again, and it will be created.");
      console.info("[halo] signing with the embedded wallet", embedded.address);
      // Privy decides whether to show its own confirmation. Suppressing it here would
      // hang forever on apps whose dashboard requires the wallet UI.
      const out = await Promise.race([
        signMessage({ message: new TextEncoder().encode(message), wallet: embedded }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Your account didn't confirm. If no Privy window appeared, the app still has \"require wallet UIs\" switched on, which blocks signing here.")), 60_000)),
      ]);
      return base58(out.signature);
    },
  }), [ready, authenticated, embedded, user, login, logout, signMessage]);

  return <PrivyCtx.Provider value={value}>{children}</PrivyCtx.Provider>;
}
