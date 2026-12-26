import type { Tld } from "../lib/names";

export type NameStatus = "available" | "active" | "grace" | "premium" | "reserved" | "invalid";

export interface Records {
  rialo: string | null;        // addr.rialo, where payments go
  eth: string;                  // addr.eth, mirrored to EVM through REX when set
  description: string;
  color: string;                // avatar tint until an image is set
  avatar: string;               // https or data URI
  x: string;
  github: string;
  url: string;
  email: string;                // private: encrypted to the network key, readable only inside REX
}

export type VerifyKind = "x" | "github" | "url";

export interface Subname {
  label: string;
  owner: string;
  createdAt: number;
  agentId?: string;
}

/** latchGuard value for agents behind the shared Halo Gateway (one Latch run by Halo for everyone). */
export const GATEWAY = "Halo Gateway";

/** What an agent may do. Checked by Halo first, then by the owner's Latch guard. */
export type AgentAction = "register" | "renew" | "records";

export interface Policy {
  actions: AgentAction[];
  maxUsdPerYear: number;
  /** Name patterns: "atlas.rialo", "*.atlas.rialo", "*.rialo" or "*" */
  targets: string[];
}

export interface Decision {
  at: number;
  action: AgentAction;
  target: string;
  usd: number;
  allow: boolean;
  reason: string;
  by: "halo" | "latch";   // "latch": the request came through the owner's Latch
  via?: string;           // Latch request id when known
}

export interface Agent {
  id: string;
  label: string;               // subname label: trader.atlas.rialo
  address: string;             // the agent's own Rialo wallet
  policy: Policy;
  latchGuard: string;          // name of the owner's Latch that fronts this agent, empty if the agent calls Halo directly
  createdAt: number;
  spent: { periodStart: number; usd: number };
  keyHash: string;             // sha256 of the agent's API key; the key itself is shown once
  revoked: boolean;
  decisions: Decision[];       // newest first, capped
}

/**
 * A standing rule the owner writes once. The agent asks Halo what is due and runs it,
 * so the owner's Latch guard and the agent's policy still sit in front of every action.
 */
export type RuleKind = "renew" | "catch";

export interface Rule {
  id: string;
  kind: RuleKind;
  agentId: string;          // who may run it
  label: string;            // renew: this name's label. catch: the label to watch
  tlds: Tld[];              // which extensions the rule covers
  daysBefore: number;       // renew only: run when fewer days than this are left
  years: number;            // how long to renew or register for
  maxUsd: number;           // never spend more than this in one run
  active: boolean;
  createdAt: number;
  runs: { at: number; ok: boolean; note: string }[];
}

export interface RuleStatus {
  rule: Rule;
  due: boolean;
  reason: string;           // why it is due, or why not
  targets: string[];        // the names this run would touch
  usd: number;              // what a run would cost right now
}

export interface NameRecord {
  label: string;
  tld: Tld;
  owner: string;
  manager: string;
  registeredAt: number;
  expires: number;
  autoRenew: boolean;
  records: Records;
  verified: Partial<Record<VerifyKind, number>>;
  subnames: Subname[];
  agents: Agent[];
  rules: Rule[];
}

export interface Lookup {
  label: string;
  tld: Tld;
  status: NameStatus;
  record: NameRecord | null;
  yearlyUsd: number;
  premiumUsd: number;
}

export interface CartItem {
  label: string;
  tld: Tld;
  years: number;
}

export interface Quote {
  lines: { name: string; years: number; yearly: number; premium: number; subtotal: number }[];
  subtotal: number;
  bundleDiscount: number;
  total: number;
}

export interface Activity {
  name: string;
  kind: "registered" | "renewed" | "transferred" | "subname" | "verified" | "agent";
  actor: string;
  at: number;
  tx: string;
  note?: string;
}

export interface TxResult {
  signature: string;
  at: number;
}

export interface State {
  v: 7;
  names: Record<string, NameRecord>;
  primary: Record<string, string>;
  activity: Activity[];
  /** Every extra sign in mapped to the account it belongs to: address -> root address. */
  links: Record<string, string>;
}

/** One sign in that can act for an account. */
export interface LinkedAddress {
  address: string;
  linkedAt: number;
  root: boolean;
}

export interface AgentInput {
  label: string;
  address: string;
  policy: Policy;
  latchGuard: string;
}

/** The signed-in wallet. `sign` returns a base58 ed25519 signature of the message. */
export interface Auth {
  address: string;
  sign(message: string): Promise<string>;
}

/**
 * Everything the UI needs from the Halo registry. Three adapters implement it:
 * demo (in this browser), api (the Halo server, shared by every visitor and by
 * agents over MCP) and, later, rialo (the on-chain program).
 */
export interface HaloRegistry {
  readonly mode: "demo" | "api" | "rialo";
  ready: boolean;
  /** api mode: set when the last read of the registry failed, so pages can say so. */
  readonly error?: string | null;
  /** api mode: ask for the registry again after a failed read. */
  retry?(): void;
  lookup(label: string, tld: Tld): Lookup;
  get(label: string, tld: Tld): NameRecord | null;
  quote(items: CartItem[]): Quote;
  namesOf(owner: string): NameRecord[];
  primaryOf(owner: string): string | null;
  resolve(name: string): string | null;
  activity(limit?: number): Activity[];
  /** Every sign in that shares this account, the address itself included. */
  accountOf(address: string): LinkedAddress[];
  /** Every rule on a name, with whether it would run right now. */
  rulesOn(label: string, tld: Tld): RuleStatus[];
  /** How many names are registered right now, for the landing page counters. */
  total(): { names: number; agents: number; subnames: number };
  agentAt(name: string): { parent: NameRecord; agent: Agent } | null;

  register(auth: Auth, items: CartItem[], opts: { primary: string | null; autoRenew: boolean }): Promise<TxResult>;
  renew(auth: Auth, names: { label: string; tld: Tld }[], years: number): Promise<TxResult>;
  setAutoRenew(auth: Auth, label: string, tld: Tld, on: boolean): Promise<TxResult>;
  setRecords(auth: Auth, label: string, tld: Tld, patch: Partial<Records>): Promise<TxResult>;
  verify(auth: Auth, label: string, tld: Tld, kind: VerifyKind): Promise<TxResult>;
  setPrimary(auth: Auth, name: string | null): Promise<TxResult>;
  transfer(auth: Auth, label: string, tld: Tld, to: string): Promise<TxResult>;
  setManager(auth: Auth, label: string, tld: Tld, manager: string): Promise<TxResult>;
  createSubname(auth: Auth, label: string, tld: Tld, sub: string, owner: string): Promise<TxResult>;
  removeSubname(auth: Auth, label: string, tld: Tld, sub: string): Promise<TxResult>;
  /** Adds another sign in to this account. `proof` is that address signing linkMessage. */
  linkAddress(auth: Auth, other: { address: string; ts: number; signature: string }): Promise<TxResult>;
  unlinkAddress(auth: Auth, address: string): Promise<TxResult>;
  createAgent(auth: Auth, label: string, tld: Tld, input: AgentInput): Promise<{ agent: Agent; apiKey: string }>;
  createRule(auth: Auth, label: string, tld: Tld, input: Omit<Rule, "id" | "createdAt" | "runs">): Promise<TxResult>;
  updateRule(auth: Auth, label: string, tld: Tld, ruleId: string, patch: Partial<Pick<Rule, "active" | "daysBefore" | "years" | "maxUsd" | "tlds">>): Promise<TxResult>;
  removeRule(auth: Auth, label: string, tld: Tld, ruleId: string): Promise<TxResult>;
  updateAgent(auth: Auth, label: string, tld: Tld, agentId: string, patch: Partial<Pick<Agent, "policy" | "latchGuard">>): Promise<TxResult>;
  revokeAgent(auth: Auth, label: string, tld: Tld, agentId: string): Promise<TxResult>;

  subscribe(fn: () => void): () => void;
  reset?(): void;
  /** api mode only: fetch this account's linked sign ins after signing in. */
  loadAccount?(auth: Auth): Promise<void>;
}
