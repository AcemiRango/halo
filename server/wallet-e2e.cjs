// Browser test: a mock EVM wallet (EIP-6963) and a mock Solana wallet (wallet standard)
// sign real signatures from Node, and the Halo server accepts both.
const { chromium } = require("/home/claude/.npm-global/lib/node_modules/playwright");
(async () => {
  const { secp256k1 } = await import("@noble/curves/secp256k1.js");
  const { ed25519 } = await import("@noble/curves/ed25519.js");
  const { keccak_256 } = await import("@noble/hashes/sha3.js");
  const { base58 } = await import("./../src/core/crypto.ts").catch(() => ({}));
  const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const b58 = (bytes) => { let n = 0n; for (const b of bytes) n = (n << 8n) + BigInt(b); let o = ""; while (n > 0n) { o = B58[Number(n % 58n)] + o; n /= 58n; } for (const b of bytes) { if (b === 0) o = "1" + o; else break; } return o; };
  const esk = secp256k1.utils.randomSecretKey();
  const evmAddr = "0x" + Buffer.from(keccak_256(secp256k1.getPublicKey(esk, false).slice(1)).slice(12)).toString("hex");
  const ssk = ed25519.utils.randomSecretKey();
  const solAddr = b58(ed25519.getPublicKey(ssk));
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.exposeFunction("evmSign", (hex) => {
    const m = Buffer.from(hex.slice(2), "hex");
    const h = keccak_256(new Uint8Array([...Buffer.from("\x19Ethereum Signed Message:\n" + m.length), ...m]));
    const r = secp256k1.sign(h, esk, { prehash: false, format: "recovered" });
    return "0x" + Buffer.from([...r.slice(1), r[0] + 27]).toString("hex");
  });
  await ctx.exposeFunction("solSign", (arr) => Array.from(ed25519.sign(new Uint8Array(arr), ssk)));
  await ctx.addInitScript(({ evmAddr, solAddr }) => {
    const provider = { request: async ({ method, params }) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [evmAddr];
      if (method === "personal_sign") return window.evmSign(params[0]);
      return null; } };
    const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: "mock-evm", name: "MockMask", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "io.mock" }, provider }) }));
    window.addEventListener("eip6963:requestProvider", announce);
    const account = { address: solAddr, publicKey: new Uint8Array(32), chains: ["solana:mainnet"], features: ["solana:signMessage"] };
    const wallet = { version: "1.0.0", name: "MockSol", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", chains: ["solana:mainnet"], accounts: [account],
      features: { "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [account] }) },
        "standard:events": { version: "1.0.0", on: () => () => {} },
        "solana:signMessage": { version: "1.0.0", signMessage: async ({ message }) => [{ signedMessage: message, signature: new Uint8Array(await window.solSign(Array.from(message))) }] } } };
    const cb = ({ register }) => register(wallet);
    window.addEventListener("wallet-standard:app-ready", (e) => cb(e.detail));
    try { window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: cb })); } catch {}
  }, { evmAddr, solAddr });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  const L = "wtest" + Math.floor(Math.random() * 1e5);
  await p.goto("http://localhost:4174/?q=" + L); await p.waitForTimeout(1500);
  await p.click(".res-row >> nth=0 >> text=Register"); await p.waitForTimeout(300);
  await p.click(".drawer-foot .btn.primary"); await p.waitForTimeout(600);
  await p.screenshot({ path: "/home/claude/shots/20-picker.png" });
  await p.click(".wallet-opt:has-text('MockMask')"); await p.waitForTimeout(3000);
  const evmDone = await p.isVisible("text=is yours");
  await p.screenshot({ path: "/home/claude/shots/21-evm-done.png" });
  await p.click('button[aria-label="Close cart"]');
  await p.click(".acct-btn"); await p.click("text=Sign out"); await p.waitForTimeout(300);
  await p.goto("http://localhost:4174/?q=" + L + "s"); await p.waitForTimeout(1200);
  await p.click(".res-row >> nth=1 >> text=Register"); await p.waitForTimeout(300);
  await p.click(".drawer-foot .btn.primary"); await p.waitForTimeout(600);
  await p.click(".wallet-opt:has-text('MockSol')"); await p.waitForTimeout(3000);
  const solDone = await p.isVisible("text=is yours");
  const st = await (await fetch("http://localhost:8787/api/state")).json();
  console.log("EVM", evmDone, st.names[L + ".halo"]?.owner === evmAddr);
  console.log("SOL", solDone, st.names[L + "s.rialo"]?.owner === solAddr);
  console.log("ERR", JSON.stringify(errs.slice(0, 4)));
  await b.close();
})();
