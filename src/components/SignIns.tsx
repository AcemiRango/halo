import { useState } from "react";
import { useRegistry } from "../state/registry";
import { useWallet, type WalletOption } from "../wallet/WalletContext";
import { useTx } from "../state/tx";
import { linkMessage } from "../core/crypto";
import { short } from "../lib/format";
import { Copy, Modal, Pill } from "./ui";
import { Icon } from "./icons";

/**
 * Sign ins that share one account. A name stays owned by the address that
 * registered it; linking another sign in lets that same person reach it too.
 */
export function SignIns() {
  const reg = useRegistry();
  const w = useWallet();
  const { run, busy } = useTx();
  const [picking, setPicking] = useState(false);
  const [err, setErr] = useState("");
  if (!w.address) return null;

  const members = reg.accountOf(w.address);
  const others = members.filter((m) => m.address !== w.address);

  const link = async (target: { kind: "email" } | { option: WalletOption }, what: string) => {
    setErr("");
    const ts = Date.now();
    try {
      const proof = await w.proveWith(target, (address) => linkMessage(w.address!, address, ts));
      if (proof.address === w.address) { setErr("That is the sign in you are already using."); return; }
      setPicking(false);
      await run("link", (auth) => reg.linkAddress(auth, { address: proof.address, ts, signature: proof.signature }), `${what} is linked to this account`);
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      setErr(/reject|denied|cancel/i.test(m) ? "You cancelled it. Nothing changed." : m || "That sign in didn't confirm.");
    }
  };

  return (
    <section className="signins">
      <div className="si-head">
        <div>
          <b>Sign in methods</b>
          <p className="muted small">Link your email and your wallets to one account, then any of them opens the same names.</p>
        </div>
        <div className="si-actions">
          {w.email.available && <button className="btn sm" disabled={!!busy} onClick={() => link({ kind: "email" }, "Your email")}><Icon name="user" size={15} />Link email</button>}
          <button className="btn sm" disabled={!!busy} onClick={() => { setErr(""); setPicking(true); }}><Icon name="wallet" size={15} />Link a wallet</button>
        </div>
      </div>

      <ul className="si-list">
        <li>
          <span className="si-dot now" />
          <span className="mono">{short(w.address, 8)}</span>
          <Pill tone="acc">{w.kind === "email" ? "Email" : w.kind === "demo" ? "Demo" : w.walletName ?? "Wallet"}</Pill>
          <span className="muted small si-note">The one you are using now</span>
          <Copy text={w.address} />
        </li>
        {others.map((m) => (
          <li key={m.address}>
            <span className="si-dot" />
            <span className="mono">{short(m.address, 8)}</span>
            {m.root && <Pill tone="mute">First sign in</Pill>}
            <span className="muted small si-note">Linked</span>
            <button className="btn sm danger" disabled={!!busy}
              onClick={() => run("unlink" + m.address, (auth) => reg.unlinkAddress(auth, m.address), "Sign in removed")}>Remove</button>
          </li>
        ))}
      </ul>
      {err && <p className="err">{err}</p>}

      <Modal open={picking} onClose={() => setPicking(false)} title="Link a wallet">
        <p className="muted small">Pick a wallet and sign one message with it. It proves the wallet is yours, and nothing is charged.</p>
        <div className="wallet-list">
          {w.options.map((o) => (
            <button key={o.id} className="wallet-opt" disabled={!!busy} onClick={() => link({ option: o }, o.name)}>
              {o.icon ? <img src={o.icon} alt="" width={32} height={32} /> : <span className="wallet-ph"><Icon name="wallet" size={18} /></span>}
              <span><b>{o.name}</b><small>Detected</small></span>
              <Icon name="chevron" size={18} />
            </button>
          ))}
          {!w.options.length && <p className="muted small">No wallet extension detected in this browser.</p>}
        </div>
        {err && <p className="err">{err}</p>}
      </Modal>
    </section>
  );
}
