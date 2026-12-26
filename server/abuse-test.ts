/**
 * Abuse checks: every one of these should be refused by the server or the engine.
 * Run with the server up:  npx tsx server/abuse-test.ts
 */
import { demoKeypair, linkMessage, txMessage, randomAddress } from "../src/core/crypto";

const API = process.env.API || "http://localhost:8787";
const me = demoKeypair();
let fails = 0;
const ok = (c: boolean, m: string) => { console.log(c ? "PASS" : "FAIL", m); if (!c) fails++; };

/** One signed write. A 429 means the limiter is still warm from an earlier check, not
 *  that the server refused this on its merits, so it waits out the window and retries. */
async function tx(op: string, args: unknown, signer = me, retry = true): Promise<{ status: number; body: { error?: string } }> {
  const ts = Date.now();
  const r = await fetch(`${API}/api/tx`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ op, args, ts, signer: signer.address, signature: signer.sign(txMessage(op, args, ts)) }),
  });
  const out = { status: r.status, body: await r.json().catch(() => ({})) as { error?: string } };
  if (out.status === 429 && retry) { await coolDown(); return tx(op, args, signer, false); }
  return out;
}

async function coolDown() {
  console.log("   (rate limited: waiting 61s so the checks below answer on their own merits)");
  await new Promise((r) => setTimeout(r, 61_000));
}

const label = "abuse" + Math.floor(Math.random() * 1e6);
await tx("register", { items: [{ label, tld: "rialo", years: 1 }], primary: null, autoRenew: false });

// 1. an operation that isn't ours (prototype walking)
for (const op of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
  const r = await tx(op, {});
  ok(r.status >= 400, `rejects op "${op}" (${r.status})`);
}

// 2. unknown extension can't create a name
const r2 = await tx("register", { items: [{ label: label + "x", tld: "evil", years: 1 }], primary: null, autoRenew: false });
ok(r2.status >= 400, "rejects an unknown extension");

// 3. bulk registration is capped
const many = Array.from({ length: 60 }, (_, i) => ({ label: `${label}b${i}`, tld: "rialo", years: 1 }));
const r3 = await tx("register", { items: many, primary: null, autoRenew: false });
ok(r3.status >= 400, "caps how many names one call can register");

// 4. a name can't be pushed decades into the future
let far = false;
for (let i = 0; i < 4; i++) { const r = await tx("renew", { names: [{ label, tld: "rialo" }], years: 10 }); if (r.status >= 400) { far = true; break; } }
ok(far, "caps how far ahead a name can be renewed");

// 5. profile records can't carry scripts or odd schemes
const bad: [string, Record<string, string>][] = [
  ["javascript avatar", { avatar: "javascript:alert(1)" }],
  ["html data avatar", { avatar: "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==" }],
  ["css colour", { color: "red;background:url(http://x)" }],
  ["x handle with a path", { x: "evil.com/@someone" }],
  ["website with a script scheme", { url: "javascript:alert(1)" }],
];
for (const [what, patch] of bad) {
  const r = await tx("setRecords", { label, tld: "rialo", patch });
  ok(r.status >= 400, `refuses ${what}`);
}
// control: a normal profile still saves
const good = await tx("setRecords", { label, tld: "rialo", patch: { description: "fine", x: "halo_names", url: "halonames.xyz", avatar: "https://halonames.xyz/favicon.svg" } });
ok(good.status === 200, "accepts a normal profile");

// 6. somebody else can't edit my name
const other = demoKeypair();
const r6 = await tx("setRecords", { label, tld: "rialo", patch: { description: "taken over" } }, other);
ok(r6.status === 403, "refuses edits from another account");

// 7. a replayed signature is refused
{
  const ts = Date.now();
  const args = { label, tld: "rialo", on: true };
  const body = JSON.stringify({ op: "setAutoRenew", args, ts, signer: me.address, signature: me.sign(txMessage("setAutoRenew", args, ts)) });
  const a = await fetch(`${API}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body });
  const b = await fetch(`${API}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body });
  ok(a.status === 200 && b.status === 409, "refuses a replayed signature");
}

// 8. an oversized body is refused before it is parsed
const big = await fetch(`${API}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(200_000) });
ok(big.status === 413 || big.status === 400, `refuses an oversized body (${big.status})`);

// 9. the public snapshot never carries key hashes or private emails
const state = await (await fetch(`${API}/api/state`)).json() as { names: Record<string, { records: { email: string }; agents: { keyHash: string }[] }> };
const leaked = Object.values(state.names).some((n) => n.agents.some((a) => a.keyHash) || (n.records.email && n.records.email !== "private"));
ok(!leaked, "snapshot hides agent key hashes and private emails");

// 10. MCP refuses a made up key
const mcp = await fetch(`${API}/mcp`, { method: "POST", headers: { authorization: "Bearer halo_sk_made_up", "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
ok(mcp.status === 401, "MCP refuses an unknown agent key");

// 11. writes are rate limited per account
let limitedAt = 0;
for (let i = 0; i < 40; i++) {
  const r = await tx("setRecords", { label, tld: "rialo", patch: { description: "spam " + i } }, me, false);
  if (r.status === 429) { limitedAt = i; break; }
}
ok(limitedAt > 0, `rate limits a noisy account (after ${limitedAt} writes)`);
await coolDown(); // that loop used up this address's and this IP's budget for the minute

// 12. subname label rules are enforced
const r12 = await tx("createSubname", { label, tld: "rialo", sub: "-bad-", owner: randomAddress() });
ok(r12.status >= 400, "refuses an invalid subname");

// 13. linking another sign in needs both sides, and nobody can hijack one
{
  // a fresh account, so the earlier rate limit check doesn't bleed into this one
  const a = demoKeypair(), b = demoKeypair(), c = demoKeypair();
  const stale = Date.now() - 20 * 60_000;
  const r1 = await tx("linkAddress", { address: b.address, ts: stale, signature: b.sign(linkMessage(a.address, b.address, stale)) }, a);
  ok(r1.status >= 400, "refuses a stale link confirmation");

  const ts = Date.now();
  const r2 = await tx("linkAddress", { address: b.address, ts, signature: c.sign(linkMessage(a.address, b.address, ts)) }, a);
  ok(r2.status >= 400, "refuses a confirmation signed by someone else");

  const good = await tx("linkAddress", { address: b.address, ts, signature: b.sign(linkMessage(a.address, b.address, ts)) }, a);
  ok(good.status === 200, "accepts a properly confirmed link");

  const ts2 = Date.now();
  const stealer = demoKeypair();
  const r3 = await tx("linkAddress", { address: b.address, ts: ts2, signature: b.sign(linkMessage(stealer.address, b.address, ts2)) }, stealer);
  ok(r3.status >= 400, "refuses to move a sign in into another account");

  const r4 = await tx("unlinkAddress", { address: b.address }, c);
  ok(r4.status === 403, "a stranger can't unlink someone's sign in");

  const r5 = await tx("unlinkAddress", { address: a.address }, a);
  ok(r5.status >= 400, "the first sign in can't be removed");
}

console.log(fails ? `\n${fails} CHECK(S) FAILED` : "\nALL ABUSE CHECKS PASSED");
process.exitCode = fails ? 1 : 0;
