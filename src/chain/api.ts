import { createEngine } from "../core/registry";
import { txMessage } from "../core/crypto";
import type { Auth, HaloRegistry, State } from "../core/types";
import { makeRegistry } from "./demo";

/**
 * Talks to the Halo API server. Reads come from a local copy of the registry
 * that the server keeps fresh over server-sent events, so lookups stay instant.
 * Writes are signed by the wallet and checked again by the server.
 */
export function createApiRegistry(base: string): HaloRegistry {
  const url = base.replace(/\/$/, "");
  const listeners = new Set<() => void>();
  const engine = createEngine(null);
  let ready = false;
  let failed: string | null = null;
  const emit = () => listeners.forEach((f) => f());

  async function refresh() {
    const r = await fetch(`${url}/api/state`);
    if (!r.ok) throw new Error(`The Halo server answered ${r.status}.`);
    engine.replace((await r.json()) as State);
    ready = true;
    failed = null;
    emit();
  }

  /** A failed read is a state the page has to show, not something to swallow. */
  function attempt() {
    return refresh().catch((e: unknown) => {
      failed = e instanceof Error && /answered/.test(e.message) ? e.message : "The Halo server didn't answer.";
      emit();
    });
  }

  attempt();
  try {
    const es = new EventSource(`${url}/api/events`);
    es.addEventListener("changed", () => { attempt(); });
    es.onopen = () => { attempt(); };
    // The stream drops whenever the server restarts, so keep trying while it is down.
    es.onerror = () => { if (!ready) attempt(); };
  } catch {
    setInterval(() => { attempt(); }, 5000);
  }
  setInterval(() => { if (!ready) attempt(); }, 8000);

  const reg = makeRegistry("api", engine, async (op, args, auth) => {
    const ts = Date.now();
    const message = txMessage(op, args, ts);
    const signature = await Promise.race([
      auth.sign(message),
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error("Your wallet didn't answer. Open it, confirm the signature, and try again.")), 150_000)),
    ]);
    let r: Response;
    const stop = new AbortController();
    const cut = setTimeout(() => stop.abort(), 45_000);
    try {
      r = await fetch(`${url}/api/tx`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op, args, ts, signer: auth.address, signature }),
        signal: stop.signal,
      });
    } catch (e) {
      const timedOut = (e as { name?: string })?.name === "AbortError";
      throw new Error(timedOut
        ? "The Halo server took too long to answer. Nothing was charged. Try again in a moment."
        : "Can't reach the Halo server right now. Nothing was charged. Check your connection and try again.");
    } finally { clearTimeout(cut); }
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || `The Halo API refused this (${r.status}).`);
    await refresh();
    if (op === "linkAddress" || op === "unlinkAddress") await loadAccount(auth).catch(() => {});
    return body;
  }, listeners, () => ready, () => failed, attempt);

  /**
   * Asks the server which sign ins share this account. The public snapshot never
   * carries that, so the answer is signed for and kept to this browser.
   */
  async function loadAccount(auth: Auth) {
    const ts = Date.now();
    const address = auth.address;
    const signature = await auth.sign(txMessage("account", { address }, ts));
    const r = await fetch(`${url}/api/account`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ address, ts, signature }),
    });
    if (!r.ok) throw new Error("account lookup failed");
    const { root, members } = (await r.json()) as { root: string; members: string[] };
    engine.setAccount(root, members);
    emit();
  }

  reg.loadAccount = loadAccount;
  return reg;
}
