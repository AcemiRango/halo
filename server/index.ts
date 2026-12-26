/**
 * Halo API server.
 *
 *   GET  /api/health         liveness
 *   GET  /api/state          full registry snapshot (agent key hashes removed)
 *   GET  /api/events         server-sent events, "changed" after every write
 *   POST /api/tx             a signed write from a wallet: { op, args, ts, signer, signature }
 *   POST /mcp                MCP (Streamable HTTP) for agents, Authorization: Bearer halo_sk_...
 *
 * Every write runs through the same engine as the site (src/core/registry.ts).
 * Agents can reach /mcp directly with their Halo key, or (recommended) through
 * the owner's Latch: the agent only holds a lat_ token, Latch enforces its own
 * filters in hardware and injects the Halo key on the way to this server.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { createEngine, HaloError, type Engine } from "../src/core/registry";
import { normAccount, txMessage, verifySignature } from "../src/core/crypto";
import { describe, remaining, type Request } from "../src/core/policy";
import { TLDS, full, splitFull, validateLabel } from "../src/lib/names";
import { GATEWAY, type Agent, type NameRecord, type Records, type State } from "../src/core/types";

const PORT = Number(process.env.PORT || 8787);
const DATA_DIR = process.env.DATA_DIR || join(process.cwd(), "data");
const ORIGINS = (process.env.ALLOWED_ORIGINS || "*").split(",").map((s) => s.trim()).filter(Boolean);
const SIG_WINDOW_MS = 5 * 60_000;
// Latch forwards requests to its upstream (this server). Once you've confirmed which
// marker header Latch adds (see LOG_MCP_HEADERS), set LATCH_REQUIRE_MARKER=1 to refuse
// direct calls for agents that are set up to go through Latch.
const LATCH_MARKER = (process.env.LATCH_MARKER_HEADER || "x-amzn-trace-id").toLowerCase();
const LATCH_REQUIRE = process.env.LATCH_REQUIRE_MARKER === "1";
const LOG_MCP_HEADERS = process.env.LOG_MCP_HEADERS === "1";
// Shared Halo Gateway: one Latch run by the Halo operator in front of every agent.
// Latch injects HALO_GATEWAY_SECRET as the bearer; each agent sends its own key in
// X-Halo-Agent-Key. The lat_ token is public (it's useless without an agent key), so
// the site reads it from /api/health and nobody has to set up Latch themselves.
const GATEWAY_SECRET = process.env.HALO_GATEWAY_SECRET || "";
const GATEWAY_TOKEN = process.env.HALO_GATEWAY_LAT_TOKEN || "";
const GATEWAY_URL = process.env.HALO_GATEWAY_URL || "https://onlatch.com/proxy/mcp";
const GATEWAY_ON = GATEWAY_SECRET.length >= 24 && GATEWAY_TOKEN.startsWith("lat_");
const sameSecret = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// ---------- storage ----------
mkdirSync(DATA_DIR, { recursive: true });
const FILE = join(DATA_DIR, "state.json");
let initial: State | null = null;
try { initial = JSON.parse(readFileSync(FILE, "utf8")); } catch { /* first run seeds */ }

const clients = new Set<ServerResponse>();
let saveTimer: NodeJS.Timeout | undefined;
const engine: Engine = createEngine(initial, (s) => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    writeFileSync(FILE + ".tmp", JSON.stringify(s));
    renameSync(FILE + ".tmp", FILE);
  }, 200);
  snapshot = null;
  for (const c of clients) c.write(`event: changed\ndata: ${Date.now()}\n\n`);
});
if (!initial) writeFileSync(FILE, JSON.stringify(engine.state));

// ---------- helpers ----------
const seen = new Map<string, number>();
setInterval(() => { const cut = Date.now() - 2 * SIG_WINDOW_MS; for (const [k, t] of seen) if (t < cut) seen.delete(k); }, 60_000).unref();

const hits = new Map<string, { n: number; at: number }>();
function limited(who: string, max = 60) {
  const now = Date.now(); const h = hits.get(who);
  if (!h || now - h.at > 60_000) { hits.set(who, { n: 1, at: now }); return false; }
  h.n++; return h.n > max;
}
// Buckets are per caller, so without this the map grows with every new address.
setInterval(() => { const cut = Date.now() - 120_000; for (const [k, h] of hits) if (h.at < cut) hits.delete(k); }, 60_000).unref();

const MAX_SSE = Number(process.env.MAX_SSE_CLIENTS || 400);
const MAX_SSE_PER_IP = Number(process.env.MAX_SSE_PER_IP || 6);

function cors(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  const origin = req.headers.origin || "";
  const ok = ORIGINS.includes("*") || ORIGINS.includes(origin);
  if (ok) res.setHeader("Access-Control-Allow-Origin", ORIGINS.includes("*") ? "*" : origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "content-type, authorization, mcp-session-id, mcp-protocol-version");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "mcp-session-id");
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage, limit = 64_000): Promise<unknown> {
  let size = 0; const chunks: Buffer[] = [];
  for await (const c of req) { size += (c as Buffer).length; if (size > limit) throw new HaloError("Request too large.", 413); chunks.push(c as Buffer); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw new HaloError("Body isn't valid JSON."); }
}

// The snapshot is rebuilt only after a write, so a burst of readers costs nothing.
let snapshot: { at: number; json: string } | null = null;
function publicJson(): string {
  if (!snapshot) snapshot = { at: Date.now(), json: JSON.stringify(publicState()) };
  return snapshot.json;
}

function publicState(): State {
  const s = engine.state;
  const names: State["names"] = {};
  for (const [k, r] of Object.entries(s.names)) {
    names[k] = { ...r, records: { ...r.records, email: r.records.email ? "private" : "" }, agents: r.agents.map((a) => ({ ...a, keyHash: "" })) };
  }
  // Which sign ins belong together is private: only the account itself can ask.
  return { ...s, names, links: {} };
}

const ip = (req: IncomingMessage) => (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0].trim() || req.socket.remoteAddress || "?";

// ---------- agent gate ----------
type Ref = { parent: NameRecord; agent: Agent };
const agentName = (ref: Ref) => `${ref.agent.label}.${full(ref.parent.label, ref.parent.tld)}`;

/** Latch already applied the owner's filters before forwarding; Halo adds its own name-level policy. */
async function gate(ref: Ref, req: Request, via: string | null) {
  const halo = engine.check(ref, req);
  return engine.recordDecision(ref.parent, ref.agent, { ...halo, by: via ? "latch" : "halo", ...(via ? { via } : {}) });
}

const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], isError });

function mcpFor(ref: Ref, via: string | null) {
  const server = new McpServer({ name: "halo", version: "0.2.0" });
  const owner = () => ref.parent.owner;

  server.registerTool("halo_whoami", {
    description: "Who this agent is on Halo: its name, owner, policy and the budget left this year.",
    inputSchema: {},
  }, async () => text(JSON.stringify({
    agent: agentName(ref), agent_address: ref.agent.address, operator_name: full(ref.parent.label, ref.parent.tld),
    policy: describe(ref.agent.policy), budget_left_usd: remaining(ref.agent), latch_guard: ref.agent.latchGuard || null,
    reached_through: via ? `${ref.agent.latchGuard === GATEWAY ? "Halo Gateway on Latch" : "Latch"} (${via})` : "direct",
  }, null, 2)));

  server.registerTool("halo_search", {
    description: "Check a name on every Halo extension (.halo, .rialo, .rlo, .ria): status and yearly price in USD.",
    inputSchema: { label: z.string().describe("The name without extension, e.g. nova") },
  }, async ({ label }) => {
    const l = label.trim().toLowerCase();
    const err = validateLabel(l); if (err) return text(err, true);
    return text(JSON.stringify(TLDS.map((t) => { const x = engine.lookup(l, t); return { name: full(l, t), status: x.status, yearly_usd: x.yearlyUsd, premium_usd: x.premiumUsd, expires: x.record ? new Date(x.record.expires).toISOString() : null }; }), null, 2));
  });

  server.registerTool("halo_resolve", {
    description: "Resolve a Halo name (or subname) to its Rialo address.",
    inputSchema: { name: z.string() },
  }, async ({ name }) => text(engine.resolve(name) ?? `${name} doesn't resolve.`));

  server.registerTool("halo_reverse", {
    description: "Find the primary Halo name of a Rialo address.",
    inputSchema: { address: z.string() },
  }, async ({ address }) => text(engine.primaryOf(address) ?? "No primary name."));

  server.registerTool("halo_quote", {
    description: "Price in USD to register these names for a number of years.",
    inputSchema: { names: z.array(z.string()).min(1).max(8), years: z.number().int().min(1).max(10) },
  }, async ({ names, years }) => {
    const items = names.map((n) => splitFull(n));
    if (items.some((x) => !x)) return text("Every name needs an extension: .halo, .rialo, .rlo or .ria.", true);
    return text(JSON.stringify(engine.quote(items.map((x) => ({ ...x!, years }))), null, 2));
  });

  server.registerTool("halo_register", {
    description: "Register names for this agent's operator. Each name is checked against the agent's Halo policy (Latch filters apply before the request gets here).",
    inputSchema: { names: z.array(z.string()).min(1).max(8), years: z.number().int().min(1).max(10) },
  }, async ({ names, years }) => {
    const items = names.map((n) => splitFull(n));
    if (items.some((x) => !x)) return text("Every name needs an extension: .halo, .rialo, .rlo or .ria.", true);
    const q = engine.quote(items.map((x) => ({ ...x!, years })));
    for (const line of q.lines) {
      const d = await gate(ref, { action: "register", target: line.name, usd: line.subtotal }, via);
      if (!d.allow) return text(`Refused: ${d.reason}`, true);
    }
    try {
      const r = engine.apply("register", owner(), { items: items.map((x) => ({ ...x!, years })), primary: null, autoRenew: false });
      return text(`Registered ${names.join(", ")} for ${years} year(s) to ${owner()}. Tx ${r.tx.signature}`);
    } catch (e) { return text(e instanceof Error ? e.message : "Registration failed.", true); }
  });

  server.registerTool("halo_renew", {
    description: "Renew names the operator owns. Checked against the agent's Halo policy.",
    inputSchema: { names: z.array(z.string()).min(1).max(8), years: z.number().int().min(1).max(10) },
  }, async ({ names, years }) => {
    const parsed = names.map((n) => splitFull(n));
    if (parsed.some((x) => !x)) return text("Every name needs an extension.", true);
    for (const p of parsed) {
      const d = await gate(ref, { action: "renew", target: full(p!.label, p!.tld), usd: engine.lookup(p!.label, p!.tld).yearlyUsd * years }, via);
      if (!d.allow) return text(`Refused: ${d.reason}`, true);
    }
    try {
      const r = engine.apply("renew", ref.agent.address, { names: parsed.map((p) => p!), years });
      return text(`Renewed ${names.join(", ")} by ${years} year(s). Tx ${r.tx.signature}`);
    } catch (e) { return text(e instanceof Error ? e.message : "Renewal failed.", true); }
  });

  server.registerTool("halo_rules", {
    description: "The standing rules the operator wrote for this agent, and whether each one should run right now.",
    inputSchema: {},
  }, async () => {
    const rules = engine.rulesForAgent(ref.parent, ref.agent.id);
    if (!rules.length) return text("This agent has no rules yet. The operator adds them on the name's Agents tab.");
    return text(JSON.stringify(rules.map((r) => ({
      rule_id: r.rule.id,
      does: r.rule.kind === "renew"
        ? `renew ${r.rule.label} on ${r.rule.tlds.join(", ")} for ${r.rule.years} year(s) when under ${r.rule.daysBefore} days are left`
        : `register ${r.rule.label} on ${r.rule.tlds.join(", ")} for ${r.rule.years} year(s) as soon as it is open`,
      run_now: r.due, why: r.reason, names: r.targets, cost_usd: r.usd,
      limit_usd: r.rule.maxUsd, last_run: r.rule.runs[0] ?? null,
    })), null, 2));
  });

  server.registerTool("halo_run_rule", {
    description: "Run one rule that halo_rules reported as due. Halo checks the condition again, then the agent's policy and budget.",
    inputSchema: { rule_id: z.string() },
  }, async ({ rule_id }) => {
    const rule = ref.parent.rules.find((r) => r.id === rule_id && r.agentId === ref.agent.id);
    if (!rule) return text("No rule with that id belongs to this agent.", true);
    const st = engine.ruleStatus(ref.parent, rule);
    if (!st.due) { engine.recordRun(ref.parent, rule, false, st.reason); return text(`Not due: ${st.reason}`, true); }

    const action = rule.kind === "renew" ? "renew" as const : "register" as const;
    const parsed = st.targets.map((n) => splitFull(n)).filter(Boolean) as { label: string; tld: typeof TLDS[number] }[];
    for (const p of parsed) {
      const usd = rule.kind === "renew"
        ? engine.lookup(p.label, p.tld).yearlyUsd * rule.years
        : engine.lookup(p.label, p.tld).yearlyUsd * rule.years + engine.lookup(p.label, p.tld).premiumUsd;
      const d = await gate(ref, { action, target: full(p.label, p.tld), usd }, via);
      if (!d.allow) { engine.recordRun(ref.parent, rule, false, d.reason); return text(`Refused: ${d.reason}`, true); }
    }
    try {
      if (rule.kind === "renew") engine.apply("renew", owner(), { names: parsed, years: rule.years });
      else engine.apply("register", owner(), { items: parsed.map((p) => ({ ...p, years: rule.years })), primary: null, autoRenew: true });
      const note = `${rule.kind === "renew" ? "Renewed" : "Registered"} ${st.targets.join(", ")} for ${rule.years} year(s), ${st.usd} dollars.`;
      engine.recordRun(ref.parent, rule, true, note);
      return text(note);
    } catch (e) {
      const m = e instanceof Error ? e.message : "The rule didn't run.";
      engine.recordRun(ref.parent, rule, false, m);
      return text(m, true);
    }
  });

  server.registerTool("halo_set_records", {
    description: "Update profile records (bio, website, X, GitHub, avatar URL) on a name the operator owns.",
    inputSchema: {
      name: z.string(),
      records: z.object({ description: z.string().max(160).optional(), url: z.string().max(200).optional(), x: z.string().max(15).optional(), github: z.string().max(39).optional(), avatar: z.string().max(300).optional() }),
    },
  }, async ({ name, records }) => {
    const p = splitFull(name); if (!p) return text("Not a Halo name.", true);
    const d = await gate(ref, { action: "records", target: name.toLowerCase(), usd: 0 }, via);
    if (!d.allow) return text(`Refused: ${d.reason}`, true);
    try {
      engine.apply("setRecords", owner(), { label: p.label, tld: p.tld, patch: records as Partial<Records> });
      return text(`Updated ${Object.keys(records).join(", ")} on ${name}.`);
    } catch (e) { return text(e instanceof Error ? e.message : "Update failed.", true); }
  });

  return server;
}

// ---------- http ----------
const server = createServer(async (req, res) => {
  cors(req, res);
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url || "/", "http://x");
  try {
    if (req.method === "GET" && url.pathname === "/api/health") return send(res, 200, { ok: true, latch: { markerHeader: LATCH_MARKER, requireMarker: LATCH_REQUIRE }, gateway: GATEWAY_ON ? { url: GATEWAY_URL, token: GATEWAY_TOKEN } : null });
    if (req.method === "GET" && url.pathname === "/api/state") {
      if (limited("state:" + ip(req), 120)) return send(res, 429, { error: "Too many requests." });
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return void res.end(publicJson());
    }
    if (req.method === "GET" && url.pathname === "/api/events") {
      const from = ip(req);
      if (clients.size >= MAX_SSE) return send(res, 503, { error: "Too many live connections right now. The site still works without them." });
      let perIp = 0;
      for (const c of clients) if ((c as ServerResponse & { haloIp?: string }).haloIp === from) perIp++;
      if (perIp >= MAX_SSE_PER_IP) return send(res, 429, { error: "Too many live connections from this address." });
      (res as ServerResponse & { haloIp?: string }).haloIp = from;
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write(": hi\n\n");
      clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    // Who shares this account. Signed, so nobody can map another person's sign ins.
    if (req.method === "POST" && url.pathname === "/api/account") {
      if (limited("acct:" + ip(req), 60)) return send(res, 429, { error: "Too many requests." });
      const b = (await readJson(req, 8_000)) as { address: string; ts: number; signature: string };
      if (typeof b.address !== "string" || typeof b.ts !== "number" || typeof b.signature !== "string")
        throw new HaloError("Missing address, ts or signature.");
      if (Math.abs(Date.now() - b.ts) > SIG_WINDOW_MS) throw new HaloError("That signature is too old. Try again.", 401);
      const addr = normAccount(b.address);
      if (!verifySignature(addr, txMessage("account", { address: addr }, b.ts), b.signature))
        throw new HaloError("The wallet signature doesn't match.", 401);
      const members = engine.accountOf(addr);
      return send(res, 200, { root: members.find((m) => m.root)?.address ?? addr, members: members.map((m) => m.address) });
    }

    if (req.method === "POST" && url.pathname === "/api/tx") {
      if (limited(ip(req))) return send(res, 429, { error: "Too many requests. Wait a minute and try again." });
      const b = (await readJson(req, 96_000)) as { op: string; args: unknown; ts: number; signer: string; signature: string };
      if (typeof b.op !== "string" || typeof b.signer !== "string" || typeof b.signature !== "string" || typeof b.ts !== "number")
        throw new HaloError("Missing op, signer, ts or signature.");
      if (b.signer.length > 64 || b.signature.length > 200 || b.op.length > 40) throw new HaloError("That request looks malformed.");
      if (limited("signer:" + normAccount(b.signer), 30)) throw new HaloError("Too many writes from this account. Wait a minute.", 429);
      if (Math.abs(Date.now() - b.ts) > SIG_WINDOW_MS) throw new HaloError("This signature is too old. Try again.", 401);
      if (seen.has(b.signature)) throw new HaloError("This transaction was already submitted.", 409);
      if (!verifySignature(b.signer, txMessage(b.op, b.args, b.ts), b.signature)) throw new HaloError("The wallet signature doesn't match.", 401);
      seen.set(b.signature, Date.now());
      const out = engine.apply(b.op as never, normAccount(b.signer), b.args as never);
      return send(res, 200, out);
    }
    if (url.pathname === "/mcp") {
      if (LOG_MCP_HEADERS) console.log("mcp headers:", Object.keys(req.headers).filter((h) => h !== "authorization" && h !== "x-halo-agent-key").join(", "));
      const bearer = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
      // Through the shared gateway the bearer is the gateway secret and the agent key rides along.
      const viaGateway = GATEWAY_ON && !!bearer && sameSecret(bearer, GATEWAY_SECRET);
      const agentHeader = req.headers["x-halo-agent-key"];
      const key = viaGateway ? (typeof agentHeader === "string" ? agentHeader : url.searchParams.get("agent_key") || "").trim() : bearer;
      // Every gateway call arrives from Latch's addresses, so those are limited per agent instead of per IP.
      if (!viaGateway && limited(ip(req), 120)) return send(res, 429, { error: "Too many requests." });
      const ref = key ? engine.findAgentByKey(key) : null;
      if (viaGateway && limited("agent:" + (ref?.agent.id ?? key.slice(0, 16)), 60)) return send(res, 429, { error: "Too many requests from this agent. Wait a minute." });
      if (!ref) return send(res, 401, { error: viaGateway
        ? "Add your agent's Halo key as the X-Halo-Agent-Key header. Copy the config from your name's Agents tab."
        : "Send the agent's Halo API key as Authorization: Bearer halo_sk_... or use the Halo Gateway config from the Agents tab." });
      const marker = req.headers[LATCH_MARKER];
      const traced = typeof marker === "string" && marker ? marker.slice(0, 80) : null;
      const via = viaGateway ? (traced || "gateway") : traced;
      // Gateway agents can only come in through the gateway: the secret proves it, headers can't be faked into it.
      if (ref.agent.latchGuard === GATEWAY && !viaGateway)
        return send(res, 403, { error: `This agent works through the Halo Gateway only. Use ${GATEWAY_URL} with the config from the Agents tab.` });
      if (LATCH_REQUIRE && ref.agent.latchGuard && !via)
        return send(res, 403, { error: `This agent must go through its Latch (${ref.agent.latchGuard}). Use https://onlatch.com/proxy/mcp with the lat_ token.` });
      if (req.method !== "POST") return send(res, 405, { error: "Use POST for MCP requests." });
      const body = await readJson(req, 256_000);
      const mcp = mcpFor(ref, via);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { transport.close(); mcp.close(); });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
      return;
    }
    send(res, 404, { error: "Not found." });
  } catch (e) {
    const status = e instanceof HaloError ? e.status : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) {
      // A body we stopped reading leaves bytes in flight, so close this connection
      // instead of letting the next request on it be reset.
      if (status === 413) {
        // Answer first, then drain what the client is still sending (without buffering it)
        // so it can read the response, and close the connection shortly after.
        res.setHeader("connection", "close");
        req.resume();
        // The socket may already be gone by the time either of these runs, so both
        // read it fresh and do nothing if it is: a timer that throws here would
        // take the whole server down.
        const sock = () => req.socket ?? res.socket ?? null;
        const cut = setTimeout(() => sock()?.destroy(), 2000);
        cut.unref?.();
        req.on("end", () => { clearTimeout(cut); sock()?.end(); });
        req.on("error", () => clearTimeout(cut));
      }
      send(res, status, { error: e instanceof Error ? e.message : "Server error." });
    }
  }
});

// A single bad socket or a stray rejection shouldn't take the registry offline.
// Writes are already on disk before a response goes out, so staying up is safe.
process.on("uncaughtException", (e) => console.error("uncaught:", e));
process.on("unhandledRejection", (e) => console.error("unhandled:", e));
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => { console.log(`\n${sig}: closing`); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
}

// Failing to take the port is fatal and must say so loudly, not be swallowed above.
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE"
    ? `Port ${PORT} is already in use. Stop the other Halo server, or start this one with PORT=<free port>.`
    : `Server error: ${e.message}`);
  process.exit(1);
});

server.listen(PORT, () => console.log(`Halo API on :${PORT}, data in ${DATA_DIR}, Latch marker ${LATCH_MARKER}${LATCH_REQUIRE ? " (required)" : ""}, gateway ${GATEWAY_ON ? "on" : "off"}`));
