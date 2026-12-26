import { createEngine, type Engine } from "../core/registry";
import { txMessage } from "../core/crypto";
import type { Auth, HaloRegistry, State } from "../core/types";

type Send = (op: string, args: unknown, auth: Auth) => Promise<Record<string, unknown>>;

/** Wraps an engine (the read side) and a sender (the write side) as a HaloRegistry. */
export function makeRegistry(mode: HaloRegistry["mode"], engine: Engine, send: Send, listeners: Set<() => void>, isReady: () => boolean,
  getError: () => string | null = () => null, retry?: () => void): HaloRegistry {
  const w = async (op: string, args: unknown, auth: Auth) => send(op, args, auth);
  return {
    mode,
    get ready() { return isReady(); },
    get error() { return getError(); },
    retry,
    lookup: engine.lookup,
    get: engine.get,
    quote: engine.quote,
    namesOf: engine.namesOf,
    primaryOf: engine.primaryOf,
    resolve: engine.resolve,
    activity: engine.activity,
    total: engine.total,
    accountOf: engine.accountOf,
    rulesOn: engine.rulesOn,
    agentAt: engine.agentAt,
    register: async (auth, items, opts) => (await w("register", { items, ...opts }, auth)).tx as never,
    renew: async (auth, names, years) => (await w("renew", { names, years }, auth)).tx as never,
    setAutoRenew: async (auth, label, tld, on) => (await w("setAutoRenew", { label, tld, on }, auth)).tx as never,
    setRecords: async (auth, label, tld, patch) => (await w("setRecords", { label, tld, patch }, auth)).tx as never,
    verify: async (auth, label, tld, kind) => (await w("verify", { label, tld, kind }, auth)).tx as never,
    setPrimary: async (auth, name) => (await w("setPrimary", { name }, auth)).tx as never,
    transfer: async (auth, label, tld, to) => (await w("transfer", { label, tld, to }, auth)).tx as never,
    setManager: async (auth, label, tld, manager) => (await w("setManager", { label, tld, manager }, auth)).tx as never,
    createSubname: async (auth, label, tld, sub, owner) => (await w("createSubname", { label, tld, sub, owner }, auth)).tx as never,
    removeSubname: async (auth, label, tld, sub) => (await w("removeSubname", { label, tld, sub }, auth)).tx as never,
    createRule: async (auth, label, tld, input) => (await w("createRule", { label, tld, input }, auth)).tx as never,
    updateRule: async (auth, label, tld, ruleId, patch) => (await w("updateRule", { label, tld, ruleId, patch }, auth)).tx as never,
    removeRule: async (auth, label, tld, ruleId) => (await w("removeRule", { label, tld, ruleId }, auth)).tx as never,
    linkAddress: async (auth, other) => (await w("linkAddress", other, auth)).tx as never,
    unlinkAddress: async (auth, address) => (await w("unlinkAddress", { address }, auth)).tx as never,
    createAgent: async (auth, label, tld, input) => (await w("createAgent", { label, tld, input }, auth)) as never,
    updateAgent: async (auth, label, tld, agentId, patch) => (await w("updateAgent", { label, tld, agentId, patch }, auth)).tx as never,
    revokeAgent: async (auth, label, tld, agentId) => (await w("revokeAgent", { label, tld, agentId }, auth)).tx as never,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    reset: mode === "demo" ? () => engine.reset() : undefined,
  };
}

const STORAGE_KEY = "halo-demo-v3";

/** Everything in this browser. The wallet still signs each write, like it would on chain. */
export function createDemoRegistry(): HaloRegistry {
  const listeners = new Set<() => void>();
  let initial: State | null = null;
  try { const raw = localStorage.getItem(STORAGE_KEY); initial = raw ? JSON.parse(raw) : null; } catch { /* ignore */ }
  const engine = createEngine(initial, (s) => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* private mode */ }
    listeners.forEach((f) => f());
  });
  const send: Send = async (op, args, auth) => {
    await auth.sign(txMessage(op, args, Date.now()));
    await new Promise((r) => setTimeout(r, op === "register" ? 900 : 500));
    return engine.apply(op as never, auth.address, args as never) as Record<string, unknown>;
  };
  return makeRegistry("demo", engine, send, listeners, () => true);
}
