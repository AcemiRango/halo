/**
 * Wallets outside the Rialo wallet standard that can still own a Halo name.
 *
 *   Solana wallets (Phantom, Solflare, Backpack...): Rialo runs the SVM and uses
 *   the same 32 byte ed25519 base58 addresses, so a Solana account is a valid
 *   Rialo account and its signatures verify the same way.
 *
 *   EVM wallets (MetaMask, Rabby, Coinbase...): Rialo lists EVM compatibility on
 *   its roadmap. These sign with personal_sign and own names by 0x address.
 */
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { base58 } from "../core/crypto";

export interface ExtWallet {
  id: string;
  name: string;
  icon?: string;
  family: "solana" | "evm";
  connect(silent?: boolean): Promise<string>;
  sign(address: string, message: string): Promise<string>;
  disconnect(): Promise<void>;
}

// ---------- Solana, through the wallet standard ----------
type SolanaFeatures = {
  "standard:connect": { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly WalletAccount[] }> };
  "standard:disconnect"?: { disconnect(): Promise<void> };
  "solana:signMessage": { signMessage(...inputs: { account: WalletAccount; message: Uint8Array }[]): Promise<{ signature: Uint8Array }[]> };
};

const isSolana = (w: Wallet) =>
  w.chains.some((c) => c.startsWith("solana:")) &&
  !w.chains.some((c) => c.startsWith("rialo:")) && // Rialo wallets go through Frost
  "standard:connect" in w.features && "solana:signMessage" in w.features &&
  !/privy/i.test(w.name); // Privy's embedded wallet is the email option

function wrapSolana(w: Wallet): ExtWallet {
  const f = w.features as unknown as SolanaFeatures;
  let account: WalletAccount | null = null;
  return {
    id: `sol:${w.name}`,
    name: w.name,
    icon: w.icon,
    family: "solana",
    async connect(silent) {
      const { accounts } = await f["standard:connect"].connect(silent ? { silent: true } : undefined);
      account = accounts[0] ?? w.accounts[0] ?? null;
      if (!account) throw new Error(`${w.name} didn't share an account.`);
      return account.address;
    },
    async sign(address, message) {
      const acc = account?.address === address ? account : w.accounts.find((a) => a.address === address);
      if (!acc) throw new Error(`Reconnect ${w.name} to sign.`);
      const [out] = await f["solana:signMessage"].signMessage({ account: acc, message: new TextEncoder().encode(message) });
      return base58(out.signature);
    },
    async disconnect() { await f["standard:disconnect"]?.disconnect().catch(() => {}); account = null; },
  };
}

export function watchSolanaWallets(cb: (ws: ExtWallet[]) => void): () => void {
  const api = getWallets();
  const emit = () => cb(api.get().filter(isSolana).map(wrapSolana));
  emit();
  const offA = api.on("register", emit);
  const offB = api.on("unregister", emit);
  return () => { offA(); offB(); };
}

// ---------- EVM, through EIP-6963 ----------
interface Eip1193 { request(args: { method: string; params?: unknown[] }): Promise<unknown> }
interface Announce { info: { uuid: string; name: string; icon: string; rdns: string }; provider: Eip1193 }

const toHex = (s: string) => "0x" + [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, "0")).join("");

function wrapEvm(a: Announce): ExtWallet {
  return {
    id: `evm:${a.info.rdns || a.info.name}`,
    name: a.info.name,
    icon: a.info.icon,
    family: "evm",
    async connect(silent) {
      const accs = (await a.provider.request({ method: silent ? "eth_accounts" : "eth_requestAccounts" })) as string[];
      if (!accs?.[0]) throw new Error(`${a.info.name} didn't share an account.`);
      return accs[0].toLowerCase();
    },
    async sign(address, message) {
      return (await a.provider.request({ method: "personal_sign", params: [toHex(message), address] })) as string;
    },
    async disconnect() {
      await a.provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }).catch(() => {});
    },
  };
}

export function watchEvmWallets(cb: (ws: ExtWallet[]) => void): () => void {
  const found = new Map<string, ExtWallet>();
  const onAnnounce = (e: Event) => {
    const d = (e as CustomEvent<Announce>).detail;
    if (!d?.info || !d.provider) return;
    found.set(d.info.uuid, wrapEvm(d));
    cb([...found.values()]);
  };
  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  return () => window.removeEventListener("eip6963:announceProvider", onAnnounce);
}
