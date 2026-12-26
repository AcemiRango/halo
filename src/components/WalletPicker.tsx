import { useWallet, type WalletOption } from "../wallet/WalletContext";
import { usePrivyMethods } from "../wallet/privy";
import { useRegistry } from "../state/registry";
import { Modal } from "./ui";
import { Icon } from "./icons";

const GROUPS: { family: WalletOption["family"]; title: string; note: string }[] = [
  { family: "rialo", title: "Rialo wallets", note: "Native. Best for everything on Rialo." },
  { family: "solana", title: "Solana wallets", note: "Rialo runs the SVM, so your Solana address works as a Rialo address." },
  { family: "evm", title: "Ethereum wallets", note: "EVM support is on Rialo's roadmap. Names are owned by your 0x address." },
];

const SUGGEST: Record<WalletOption["family"], { name: string; url: string }[]> = {
  rialo: [],
  solana: [{ name: "Phantom", url: "https://phantom.com/download" }, { name: "Backpack", url: "https://backpack.app/download" }],
  evm: [{ name: "MetaMask", url: "https://metamask.io/download" }, { name: "Rabby", url: "https://rabby.io" }],
};

export function WalletPicker() {
  const w = useWallet();
  const reg = useRegistry();
  const none = w.options.length === 0;
  const m = usePrivyMethods();
  // The button says the action; which methods are on the other side belongs underneath.
  const extras = [m.google && "Google", m.passkey && "a passkey"].filter(Boolean) as string[];
  const methods = extras.length ? `Email, ${extras.join(" or ")}` : "Email";
  return (
    <Modal open={w.pickerOpen} onClose={w.closePicker} title="Sign in to Halo">
      <div className="signin-email">
        <button className="btn primary block lg" onClick={w.connectEmail} disabled={!w.email.available || w.connecting === "email"}>
          <Icon name="user" size={18} />Continue without a wallet
        </button>
        <p className="muted small center">
          {w.email.available ? `${methods}. No wallet or extension needed, Halo creates a Rialo ready account for you.`
            : w.email.reason === "loading" ? "Starting email sign in…"
            : w.email.reason === "failed" ? "Email sign in didn’t load, which a blocker or a wallet extension can cause. Reload the page, or pick a wallet below."
            : "Email sign in will be available once the site owner turns it on."}
        </p>
      </div>

      <div className="or"><span>or use a wallet</span></div>

      {GROUPS.map((g) => {
        const list = w.options.filter((o) => o.family === g.family);
        if (!list.length && (g.family === "rialo" || !none)) return null;
        return (
          <section key={g.family} className="wgroup">
            <div className="wgroup-head"><b>{g.title}</b><span className="muted tiny">{g.note}</span></div>
            <div className="wallet-list">
              {list.map((o) => (
                <button key={o.id} className="wallet-opt" onClick={() => w.connect(o)} disabled={!!w.connecting}>
                  {o.icon ? <img src={o.icon} alt="" width={32} height={32} /> : <span className="wallet-ph"><Icon name="wallet" size={18} /></span>}
                  <span><b>{o.name}</b><small>{w.connecting === o.id ? "Check your wallet…" : "Detected"}</small></span>
                  <Icon name="chevron" size={18} />
                </button>
              ))}
              {!list.length && SUGGEST[g.family].map((s) => (
                <a key={s.name} className="wallet-opt" href={s.url} target="_blank" rel="noreferrer">
                  <span className="wallet-ph"><Icon name="plus" size={16} /></span>
                  <span><b>Install {s.name}</b><small>Then reload this page</small></span>
                  <Icon name="arrow" size={16} />
                </a>
              ))}
            </div>
          </section>
        );
      })}

      {w.error && <p className="err">{w.error}</p>}

      {reg.mode === "demo" && (
        <button className="link-btn demo-link" onClick={w.connectDemo}>Just looking? Try with a demo wallet</button>
      )}
    </Modal>
  );
}
