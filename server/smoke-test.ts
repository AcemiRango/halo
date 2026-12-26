// End to end check: wallet writes, agent creation, MCP tools, policy and Latch.
// Run with the server up: npx tsx server/smoke-test.ts
import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { demoKeypair, linkMessage, txMessage, randomAddress } from "../src/core/crypto";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";

const API = process.env.API || "http://localhost:8787";
// A fake Latch proxy, shaped like onlatch.com/proxy: the agent sends its lat_ token,
// the proxy applies a payload filter (allowed MCP tools), injects the Halo key and
// forwards to the upstream with a request id header.
const latches = new Map<string, { haloKey: string; tools: string[]; passAgentKey?: boolean }>();
createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", async () => {
    const tok = (req.headers.authorization || "").replace(/^Bearer\s+/, "");
    const l = latches.get(tok);
    if (!l) { res.writeHead(401).end(JSON.stringify({ error: "Invalid token" })); return; }
    const body = b ? JSON.parse(b) : {};
    if (body.method === "tools/call" && !l.tools.includes(body.params?.name)) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Request denied by policy", deniedBy: "Halo tools", reason: `${body.params?.name} not in allowlist` })); return;
    }
    const path = (req.url || "").replace(/^\/proxy/, "");
    const up = await fetch(API + path, { method: req.method, body: b || undefined, headers: {
      "content-type": "application/json", accept: String(req.headers.accept || "application/json, text/event-stream"),
      authorization: `Bearer ${l.haloKey}`, ...(l.passAgentKey && req.headers["x-halo-agent-key"] ? { "x-halo-agent-key": String(req.headers["x-halo-agent-key"]) } : {}), "x-amzn-trace-id": "Root=1-" + Math.random().toString(16).slice(2, 10),
      ...(req.headers["mcp-protocol-version"] ? { "mcp-protocol-version": String(req.headers["mcp-protocol-version"]) } : {}) } });
    res.writeHead(up.status, { "content-type": up.headers.get("content-type") || "application/json" });
    res.end(await up.text());
  });
}).listen(8799);

const me = demoKeypair();
async function tx(op: string, args: unknown) {
  const ts = Date.now();
  const r = await fetch(`${API}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, args, ts, signer: me.address, signature: me.sign(txMessage(op, args, ts)) }) });
  const j = await r.json(); if (!r.ok) throw new Error(`${op}: ${j.error}`); return j;
}
const ok = (c: boolean, m: string) => { console.log(c ? "PASS" : "FAIL", m); if (!c) process.exitCode = 1; };

const label = "smoke" + Math.floor(Math.random() * 1e6);
await tx("register", { items: [{ label, tld: "rialo", years: 1 }], primary: null, autoRenew: false });
ok(true, `registered ${label}.rialo`);

// forged signature must fail
const bad = await fetch(`${API}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "setAutoRenew", args: { label, tld: "rialo", on: true }, ts: Date.now(), signer: me.address, signature: demoKeypair().sign("x") }) });
ok(bad.status === 401, "forged signature rejected");

const { apiKey } = await tx("createAgent", { label, tld: "rialo", input: { label: "bot", address: randomAddress(), latchGuard: "", policy: { actions: ["renew", "records", "register"], maxUsdPerYear: 12, targets: [`${label}.rialo`, "*.ria"] } } });
const { apiKey: guardedKey } = await tx("createAgent", { label, tld: "rialo", input: { label: "guarded", address: randomAddress(), latchGuard: "Istanbul AI Guard", policy: { actions: ["register"], maxUsdPerYear: 500, targets: ["*.ria"] } } });
ok(apiKey.startsWith("halo_sk_"), "agent key issued");

async function agent(key: string) {
  const c = new Client({ name: "smoke", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${API}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return c;
}
const call = async (c: Client, name: string, args: Record<string, unknown>) => {
  const r = await c.callTool({ name, arguments: args });
  return { err: !!r.isError, text: (r.content as { text: string }[]).map((x) => x.text).join(" ") };
};

const a = await agent(apiKey);
const tools = await a.listTools();
ok(tools.tools.length === 10, `${tools.tools.length} MCP tools listed`);
ok((await call(a, "halo_whoami", {})).text.includes(`bot.${label}.rialo`), "whoami");
ok(!(await call(a, "halo_renew", { names: [`${label}.rialo`], years: 1 })).err, "renew own name allowed ($5)");
ok(!(await call(a, "halo_set_records", { name: `${label}.rialo`, records: { description: "set by agent" } })).err, "records allowed");
let r = await call(a, "halo_register", { names: [`${label}.halo`], years: 1 });
ok(r.err && r.text.includes("outside"), "register outside targets denied: " + r.text);
r = await call(a, "halo_register", { names: [`${label}x.ria`], years: 2 });
ok(r.err && r.text.includes("budget"), "over budget denied: " + r.text);

// Behind Latch: the agent only has a lat_ token
latches.set("lat_test123", { haloKey: guardedKey, tools: ["halo_whoami", "halo_register"] });
async function viaLatch(token: string) {
  const c = new Client({ name: "smoke-latch", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL("http://localhost:8799/proxy/mcp"), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}
const g = await viaLatch("lat_test123");
ok((await call(g, "halo_whoami", {})).text.includes("Latch (Root=1-"), "whoami reached Halo through Latch");
r = await call(g, "halo_register", { names: [`${label}g.ria`], years: 1 });
ok(!r.err, "register through Latch allowed: " + r.text.slice(0, 60));
let latchDenied = false;
try { const x = await call(g, "halo_renew", { names: [`${label}g.ria`], years: 1 }); latchDenied = x.err; } catch { latchDenied = true; }
ok(latchDenied, "Latch payload filter blocked halo_renew before Halo");
// With LATCH_REQUIRE_MARKER=1 on the server, the raw key can't skip Latch
const direct = await agent(guardedKey).then(async (c) => (await call(c, "halo_whoami", {})).err).catch(() => true);
ok(direct, "direct call with the Halo key refused for a Latch agent");

// Shared Halo Gateway: one Latch for everyone, injects the gateway secret, agent key rides in X-Halo-Agent-Key
const GW = process.env.HALO_GATEWAY_SECRET || "";
if (GW) {
  const health = await (await fetch(`${API}/api/health`)).json();
  ok(health.gateway?.token?.startsWith("lat_"), "gateway announced in health");
  latches.set(health.gateway.token, { haloKey: GW, tools: ["halo_whoami", "halo_renew", "halo_register", "halo_set_records", "halo_search", "halo_resolve", "halo_reverse", "halo_quote"], passAgentKey: true });
  const { apiKey: gwKey } = await tx("createAgent", { label, tld: "rialo", input: { label: "gwbot", address: randomAddress(), latchGuard: "Halo Gateway", policy: { actions: ["renew"], maxUsdPerYear: 20, targets: [`${label}.rialo`] } } });
  const viaGw = async (agentKey: string) => {
    const c = new Client({ name: "smoke-gw", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL("http://localhost:8799/proxy/mcp"), { requestInit: { headers: { Authorization: `Bearer ${health.gateway.token}`, "X-Halo-Agent-Key": agentKey } } }));
    return c;
  };
  const gc = await viaGw(gwKey);
  ok((await call(gc, "halo_whoami", {})).text.includes("Halo Gateway on Latch"), "gateway agent reached Halo through the gateway");
  ok(!(await call(gc, "halo_renew", { names: [`${label}.rialo`], years: 1 })).err, "gateway agent renew allowed");
  const gr = await call(gc, "halo_register", { names: [`${label}zz.ria`], years: 1 });
  ok(gr.err, "gateway agent register refused by Halo policy");
  const gwDirect = await agent(gwKey).then(async (c) => (await call(c, "halo_whoami", {})).err).catch(() => true);
  ok(gwDirect, "gateway agent key refused when called directly");
  const other = await viaGw(apiKey).then(async (c) => !(await call(c, "halo_whoami", {})).err).catch(() => false);
  ok(other, "direct style agent can also use the gateway with its own key");
  const junk = await viaGw("halo_sk_nope").then(() => false).catch(() => true);
  ok(junk, "gateway with a bad agent key rejected");
}

// Standing rules: the owner writes them, the agent asks what is due and runs it
{
  // its own fresh name, so the one year term makes the window easy to reason about
  const rl = label + "r";
  await tx("register", { items: [{ label: rl, tld: "rialo", years: 1 }], primary: null, autoRenew: false });
  const { apiKey: rk } = await tx("createAgent", { label: rl, tld: "rialo", input: { label: "keeper", address: randomAddress(), latchGuard: "", policy: { actions: ["renew"], maxUsdPerYear: 40, targets: [`${rl}.rialo`] } } });
  const kc = await agent(rk);
  const agents = (await (await fetch(`${API}/api/state`)).json() as { names: Record<string, { agents: { id: string; label: string }[] }> }).names[`${rl}.rialo`].agents;
  const keeper = agents.find((a) => a.label === "keeper")!;

  // a rule that is not due yet
  await tx("createRule", { label: rl, tld: "rialo", input: { kind: "renew", agentId: keeper.id, label: rl, tlds: ["rialo"], daysBefore: 10, years: 1, maxUsd: 20, active: true } });
  let listed = await call(kc, "halo_rules", {});
  ok(listed.text.includes('"run_now": false'), "a rule that is not due reports why");

  const ruleId = JSON.parse(listed.text)[0].rule_id as string;
  let ran = await call(kc, "halo_run_rule", { rule_id: ruleId });
  ok(ran.err && /Not due/.test(ran.text), "a rule that is not due refuses to run");

  // widen the window so it becomes due, then run it
  await tx("updateRule", { label: rl, tld: "rialo", ruleId, patch: { daysBefore: 365 } });
  listed = await call(kc, "halo_rules", {});
  ok(listed.text.includes('"run_now": true'), "the rule reports itself due once the window covers it");
  ran = await call(kc, "halo_run_rule", { rule_id: ruleId });
  ok(!ran.err && /Renewed/.test(ran.text), "the agent runs the rule: " + ran.text.slice(0, 48));

  // a catch rule: the limit stops it first, the agent's policy stops it next
  const want = "cat" + Math.floor(Math.random() * 1e5);
  await tx("createRule", { label: rl, tld: "rialo", input: { kind: "catch", agentId: keeper.id, label: want, tlds: ["ria"], daysBefore: 30, years: 1, maxUsd: 1, active: true } });
  const catchId = (JSON.parse((await call(kc, "halo_rules", {})).text) as { rule_id: string; run_now: boolean; why: string }[]).find((x) => x.why.includes("limit"))?.rule_id;
  ok(!!catchId, "a catch rule over its limit says so");
  await tx("updateRule", { label: rl, tld: "rialo", ruleId: catchId!, patch: { maxUsd: 500 } });
  ran = await call(kc, "halo_run_rule", { rule_id: catchId! });
  ok(ran.err && /policy/i.test(ran.text), "a rule still cannot do what the agent's policy forbids");
  await tx("removeRule", { label: rl, tld: "rialo", ruleId: catchId! });

  // another agent cannot touch someone else's rule
  const other = await call(a, "halo_run_rule", { rule_id: ruleId });
  ok(other.err, "a rule belongs to one agent only");

  await tx("removeRule", { label: rl, tld: "rialo", ruleId });
  listed = await call(kc, "halo_rules", {});
  ok(/no rules/i.test(listed.text), "a rule can be removed again");
}

// Linked sign ins: a second wallet reaches the same names
{
  const second = demoKeypair();
  const ts = Date.now();
  const proof = second.sign(linkMessage(me.address, second.address, ts));
  const bad = await fetch(`${API}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
    op: "linkAddress", args: { address: second.address, ts, signature: demoKeypair().sign("nope") }, ts: Date.now(), signer: me.address, signature: me.sign(txMessage("linkAddress", { address: second.address, ts, signature: "x" }, Date.now())) }) });
  ok(bad.status >= 400, "link without the other side's confirmation is refused");

  await tx("linkAddress", { address: second.address, ts, signature: proof });
  ok(true, "second sign in linked");

  // the account endpoint only answers to the account itself
  const askTs = Date.now();
  const mine = await (await fetch(`${API}/api/account`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: me.address, ts: askTs, signature: me.sign(txMessage("account", { address: me.address }, askTs)) }) })).json() as { members: string[] };
  ok(mine.members.includes(second.address) && mine.members.includes(me.address), "account lists both sign ins");
  const forged = await fetch(`${API}/api/account`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: me.address, ts: askTs, signature: demoKeypair().sign("x") }) });
  ok(forged.status === 401, "account list refuses an unsigned ask");

  // the public snapshot must not reveal who is linked to whom
  const pub = await (await fetch(`${API}/api/state`)).json() as { links?: Record<string, string> };
  ok(!pub.links || Object.keys(pub.links).length === 0, "snapshot hides linked sign ins");

  // the second sign in can now manage the first one's name
  const ts2 = Date.now();
  const r2 = await fetch(`${API}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
    op: "setRecords", args: { label, tld: "rialo", patch: { url: "linked.example" } }, ts: ts2, signer: second.address, signature: second.sign(txMessage("setRecords", { label, tld: "rialo", patch: { url: "linked.example" } }, ts2)) }) });
  ok(r2.status === 200, "a linked sign in can manage the account's names");

  // a stranger still can't
  const third = demoKeypair();
  const ts3 = Date.now();
  const r3 = await fetch(`${API}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
    op: "setRecords", args: { label, tld: "rialo", patch: { url: "stranger.example" } }, ts: ts3, signer: third.address, signature: third.sign(txMessage("setRecords", { label, tld: "rialo", patch: { url: "stranger.example" } }, ts3)) }) });
  ok(r3.status === 403, "an unlinked account still can't");

  await tx("unlinkAddress", { address: second.address });
  const after = await (await fetch(`${API}/api/account`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: me.address, ts: Date.now(), signature: me.sign(txMessage("account", { address: me.address }, Date.now())) }) })).json() as { members: string[] };
  ok(!after.members.includes(second.address), "a sign in can be removed again");
}

const bogus = await fetch(`${API}/mcp`, { method: "POST", headers: { Authorization: "Bearer nope", "content-type": "application/json" }, body: "{}" });
ok(bogus.status === 401, "bad agent key rejected");

const state = await (await fetch(`${API}/api/state`)).json();
const rec = state.names[`${label}.rialo`];
ok(rec.records.description === "set by agent" && rec.agents.every((x: { keyHash: string }) => x.keyHash === ""), "state public and updated");
ok(rec.agents.find((x: { label: string }) => x.label === "bot").decisions.length >= 4, "decisions logged");
// EVM wallet (MetaMask style personal_sign) can own a name
const sk = secp256k1.utils.randomSecretKey();
const evmAddr = "0x" + Buffer.from(keccak_256(secp256k1.getPublicKey(sk, false).slice(1)).slice(12)).toString("hex");
const personalSign = (m: string) => {
  const b = new TextEncoder().encode(m);
  const h = keccak_256(new Uint8Array([...new TextEncoder().encode(`\x19Ethereum Signed Message:\n${b.length}`), ...b]));
  const r = secp256k1.sign(h, sk, { prehash: false, format: "recovered" });
  return "0x" + Buffer.from([...r.slice(1), r[0] + 27]).toString("hex");
};
{
  const ts = Date.now(); const args = { items: [{ label: label + "e", tld: "rlo", years: 1 }], primary: null, autoRenew: false };
  const r = await fetch(`${API}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "register", args, ts, signer: evmAddr.toUpperCase().replace("0X", "0x"), signature: personalSign(txMessage("register", args, ts)) }) });
  const st = await (await fetch(`${API}/api/state`)).json();
  ok(r.ok && st.names[`${label}e.rlo`]?.owner === evmAddr && st.names[`${label}e.rlo`].records.eth === evmAddr, "EVM wallet registered a name: " + r.status);
  ok(st.primary[evmAddr] === `${label}e.rlo`, "EVM primary name set");
}
process.exit();
