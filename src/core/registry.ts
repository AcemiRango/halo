/**
 * The Halo registry engine. Pure and synchronous, no DOM and no network, so the
 * browser demo and the Halo API server run the exact same rules. Every write
 * goes through `apply(op, actor, args)`, which checks who is allowed to do it.
 */
import {
  BUNDLE_DISCOUNT, DAY_MS, GRACE_MS, MAX_YEARS, PREMIUM_MS, RESERVED, TLDS, YEAR_MS, full, premiumUsd,
  splitFull, validateLabel, yearlyUsd, type Tld,
} from "../lib/names";
import { AVATAR_COLORS, isAccount, isEvmAddress, isRialoAddress } from "../lib/format";
import { hashKey, linkMessage, newApiKey, normAccount, randomAddress, randomId, randomSig, verifySignature } from "./crypto";
import { evaluate, validatePattern, type Request } from "./policy";
import type {
  Activity, Agent, AgentInput, CartItem, Decision, LinkedAddress, Lookup, NameRecord, Quote, Records, Rule, RuleStatus, State, TxResult, VerifyKind,
} from "./types";

const key = (label: string, tld: Tld) => full(label, tld);

/** Hard limits. The site never reaches them; they stop a crafted request from growing the state without bound. */
const MAX_ITEMS = 20;          // names in one register or renew call
const MAX_SUBNAMES = 250;
const MAX_AGENTS = 25;
const MAX_TARGETS = 24;        // policy patterns per agent
const MAX_LINKED = 6;          // sign ins sharing one account
const MAX_RULES = 20;          // standing rules per name
const LINK_WINDOW_MS = 10 * 60_000;
const MAX_TERM_MS = MAX_YEARS * YEAR_MS;   // a name can never be paid up further than this

const isTld = (t: unknown): t is Tld => typeof t === "string" && (TLDS as readonly string[]).includes(t);
const clean = (v: string, max: number) => v.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, max);
const isHexColor = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v);
const isHandle = (v: string) => /^[A-Za-z0-9_.-]{1,39}$/.test(v);
/** Only images we can show safely: https, or an inline image. Never javascript:, http: or data:text/html. */
const isSafeImage = (v: string) => /^https:\/\/[^\s"'<>]{3,280}$/.test(v) || /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]{16,}$/.test(v);
/** A site link the profile can open. Stored without a scheme is fine, the UI adds https. */
const isSafeUrl = (v: string) => /^(https?:\/\/)?[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}(\/[^\s"'<>]{0,200})?$/.test(v);
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export class HaloError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export const emptyRecords = (owner: string): Records => ({
  rialo: isEvmAddress(owner) ? null : owner, eth: isEvmAddress(owner) ? owner : "", description: "", color: pick(AVATAR_COLORS), avatar: "",
  x: "", github: "", url: "", email: "",
});

export function seedState(): State {
  const now = Date.now();
  const names: Record<string, NameRecord> = {};
  const activity: Activity[] = [];
  const add = (label: string, tld: Tld, agoMs: number, years: number, extra: Partial<Records> = {}, verified: NameRecord["verified"] = {}) => {
    const owner = randomAddress();
    const r: NameRecord = {
      label, tld, owner, manager: owner, registeredAt: now - agoMs, expires: now - agoMs + years * YEAR_MS,
      autoRenew: Math.random() > 0.5, records: { ...emptyRecords(owner), ...extra }, verified, subnames: [], agents: [], rules: [],
    };
    names[key(label, tld)] = r;
    activity.push({ name: key(label, tld), kind: "registered", actor: owner, at: r.registeredAt, tx: randomSig() });
    return r;
  };
  add("oracle", "rialo", 40 * DAY_MS, 2, { description: "Price feeds, fetched natively on Rialo", url: "oracle.example" });
  add("agent", "rialo", 12 * DAY_MS, 1, { description: "An autonomous trader with a readable name" });
  add("agent", "halo", 11 * DAY_MS, 1);
  add("ledger", "rlo", 6 * DAY_MS, 3);
  add("gm", "ria", 3 * DAY_MS, 1);
  const atlas = add("atlas", "rialo", 5 * 3600 * 1000, 1, { description: "RWA desk", x: "atlas_rwa", github: "atlas-rwa" }, { x: now - 3600_000 });
  const trader: Agent = {
    id: randomId(), label: "keeper", address: randomAddress(), latchGuard: "Istanbul AI Guard",
    policy: { actions: ["renew", "records"], maxUsdPerYear: 50, targets: ["atlas.rialo", "*.atlas.rialo"] },
    createdAt: now - 4 * 3600_000, spent: { periodStart: now - 4 * 3600_000, usd: 5 }, keyHash: "", revoked: false,
    decisions: [
      { at: now - 1200_000, action: "register", target: "atlasfund.rialo", usd: 5, allow: false, reason: "The policy doesn't allow \"register new names\".", by: "halo" },
      { at: now - 3000_000, action: "renew", target: "atlas.rialo", usd: 5, allow: true, reason: "Within policy. $45 left this year.", by: "halo" },
    ],
  };
  atlas.agents = [trader];
  atlas.subnames = [
    { label: "pay", owner: atlas.owner, createdAt: now - 3000_000 },
    { label: "treasury", owner: randomAddress(), createdAt: now - 2000_000 },
    { label: "keeper", owner: trader.address, createdAt: trader.createdAt, agentId: trader.id },
  ];
  add("nova", "halo", 50 * 60 * 1000, 2, { description: "Building on Rialo", github: "nova-builds" }, { github: now - 1800_000 });
  add("nova", "rialo", 49 * 60 * 1000, 2, { description: "Building on Rialo" });
  add("sunset", "rialo", 365 * DAY_MS + 20 * DAY_MS, 1); // in 90 day grace
  add("orbit", "halo", 365 * DAY_MS + GRACE_MS + 2 * DAY_MS, 1); // premium, day 2 of 21
  activity.sort((a, b) => b.at - a.at);
  return { v: 7, names, primary: {}, activity, links: {} };
}

export type Engine = ReturnType<typeof createEngine>;

/** Older stores had no links (v3) and no rules (v4). Keep the data, fill the gaps. */
function migrate(x: (Partial<State> & { v?: number }) | null): State | null {
  if (!x || typeof x.v !== "number" || x.v < 3 || x.v > 7) return null;
  const names: State["names"] = {};
  for (const [k, r] of Object.entries(x.names ?? {})) names[k] = { ...r, rules: r.rules ?? [] };
  // v7 drops the demo questions and their play credits; names, rules and links carry over.
  return { v: 7, names, primary: x.primary ?? {}, activity: x.activity ?? [], links: x.links ?? {} };
}

export function createEngine(initial: State | null, onChange: (s: State) => void = () => {}) {
  let s: State = migrate(initial) ?? seedState();

  const tx = (): TxResult => ({ signature: randomSig(), at: Date.now() });
  const log = (name: string, kind: Activity["kind"], actor: string, t: TxResult, note?: string) => {
    s.activity.unshift({ name, kind, actor, at: t.at, tx: t.signature, ...(note ? { note } : {}) });
    s.activity = s.activity.slice(0, 80);
  };
  const commit = () => onChange(s);

  /** The address an account is filed under: itself, or the one it was linked to. */
  const rootOf = (a: string) => s.links[a] ?? a;
  const membersOf = (a: string) => {
    const root = rootOf(a);
    return [root, ...Object.keys(s.links).filter((x) => s.links[x] === root && x !== root)];
  };
  /** Two sign ins of the same person. Ownership checks use this, not raw equality. */
  const sameAccount = (a: string, b: string) => a === b || rootOf(a) === rootOf(b);


  function lookup(label: string, tld: Tld, now = Date.now()): Lookup {
    const base = { label, tld, yearlyUsd: yearlyUsd(label), premiumUsd: 0, record: null as NameRecord | null };
    if (validateLabel(label)) return { ...base, status: "invalid" };
    const r = s.names[key(label, tld)] ?? null;
    if (r) {
      if (r.expires > now) return { ...base, record: r, status: "active" };
      if (r.expires + GRACE_MS > now) return { ...base, record: r, status: "grace" };
      if (r.expires + GRACE_MS + PREMIUM_MS > now) {
        const p = premiumUsd(r.expires, now);
        if (p > 0) return { ...base, record: r, status: "premium", premiumUsd: p };
      }
    }
    if (RESERVED.has(label)) return { ...base, status: "reserved" };
    return { ...base, status: "available" };
  }

  function quote(items: CartItem[]): Quote {
    const lines = items.map((i) => {
      const l = lookup(i.label, i.tld);
      return { name: key(i.label, i.tld), years: i.years, yearly: l.yearlyUsd, premium: l.premiumUsd, subtotal: l.yearlyUsd * i.years + l.premiumUsd };
    });
    const subtotal = lines.reduce((a, b) => a + b.subtotal, 0);
    const counts = new Map<string, number>();
    items.forEach((i) => counts.set(i.label, (counts.get(i.label) ?? 0) + 1));
    let bundleDiscount = 0;
    items.forEach((i, idx) => { if ((counts.get(i.label) ?? 0) > 1) bundleDiscount += lines[idx].yearly * i.years * BUNDLE_DISCOUNT; });
    bundleDiscount = Math.round(bundleDiscount * 100) / 100;
    return { lines, subtotal, bundleDiscount, total: Math.max(0, subtotal - bundleDiscount) };
  }

  const need = (label: string, tld: Tld) => {
    const r = s.names[key(label, tld)];
    if (!r) throw new HaloError(`${key(label, tld)} isn't registered.`, 404);
    return r;
  };
  const needOwner = (r: NameRecord, actor: string) => {
    if (!sameAccount(r.owner, actor)) throw new HaloError(`Only the owner of ${key(r.label, r.tld)} can do this.`, 403);
  };
  const needEditor = (r: NameRecord, actor: string) => {
    if (!sameAccount(r.owner, actor) && !sameAccount(r.manager, actor))
      throw new HaloError(`Only the owner or manager of ${key(r.label, r.tld)} can do this.`, 403);
  };
  const needAddress = (a: string, what = "address") => {
    if (!isAccount(a)) throw new HaloError(`That ${what} isn't a Rialo, Solana or EVM address.`);
  };
  /** A name "points back" to an account when its Rialo or Ethereum record is that account. */
  const pointsTo = (r: NameRecord, acct: string) => r.records.rialo === acct || (!!r.records.eth && r.records.eth.toLowerCase() === acct.toLowerCase());
  const needAgent = (r: NameRecord, id: string) => {
    const a = r.agents.find((x) => x.id === id);
    if (!a) throw new HaloError("That agent doesn't exist.", 404);
    return a;
  };
  const cleanPolicy = (p: Agent["policy"]): Agent["policy"] => {
    const targets = (Array.isArray(p.targets) ? p.targets : []).slice(0, MAX_TARGETS).map((t) => String(t).trim().toLowerCase().slice(0, 80)).filter(Boolean);
    if (!targets.length) throw new HaloError("An agent needs at least one name pattern.");
    for (const t of targets) { const e = validatePattern(t); if (e) throw new HaloError(e); }
    const actions = p.actions.filter((a) => a === "register" || a === "renew" || a === "records");
    const max = Math.max(0, Math.min(100_000, Math.round(Number(p.maxUsdPerYear) || 0)));
    return { actions, targets, maxUsdPerYear: max };
  };

  // ---------- writes ----------
  const ops = {
    register(actor: string, a: { items: CartItem[]; primary: string | null; autoRenew: boolean }) {
      if (!a.items?.length) throw new HaloError("Nothing to register.");
      if (a.items.length > MAX_ITEMS) throw new HaloError(`Register up to ${MAX_ITEMS} names at a time.`);
      const seenNames = new Set<string>();
      for (const i of a.items) {
        if (!isTld(i.tld)) throw new HaloError("Unknown extension.");
        const le = validateLabel(String(i.label)); if (le) throw new HaloError(le);
        if (seenNames.has(key(i.label, i.tld))) throw new HaloError(`${key(i.label, i.tld)} is in this order twice.`);
        seenNames.add(key(i.label, i.tld));
        const st = lookup(i.label, i.tld).status;
        if (st !== "available" && st !== "premium")
          throw new HaloError(`${key(i.label, i.tld)} is no longer available. Remove it and try again.`, 409);
        if (!(i.years >= 1 && i.years <= 10)) throw new HaloError("Registration is 1 to 10 years.");
      }
      const t = tx();
      for (const i of a.items) {
        s.names[key(i.label, i.tld)] = {
          label: i.label, tld: i.tld, owner: actor, manager: actor, registeredAt: t.at, expires: t.at + i.years * YEAR_MS,
          autoRenew: !!a.autoRenew, records: emptyRecords(actor), verified: {}, subnames: [], agents: [], rules: [],
        };
        log(key(i.label, i.tld), "registered", actor, t);
      }
      if (a.primary && a.items.some((i) => key(i.label, i.tld) === a.primary)) s.primary[actor] = a.primary;
      else if (!s.primary[actor]) s.primary[actor] = key(a.items[0].label, a.items[0].tld);
      return { tx: t };
    },
    renew(actor: string, a: { names: { label: string; tld: Tld }[]; years: number }) {
      if (!(a.years >= 1 && a.years <= MAX_YEARS)) throw new HaloError(`Renew for 1 to ${MAX_YEARS} years.`);
      if (!a.names?.length) throw new HaloError("Nothing to renew.");
      if (a.names.length > MAX_ITEMS) throw new HaloError(`Renew up to ${MAX_ITEMS} names at a time.`);
      const t = tx();
      for (const n of a.names) {
        if (!isTld(n.tld)) throw new HaloError("Unknown extension.");
        const r = need(n.label, n.tld);
        if (r.expires + GRACE_MS < t.at) throw new HaloError(`${key(n.label, n.tld)} is past its grace period.`, 409);
        if (r.expires + a.years * YEAR_MS > t.at + MAX_TERM_MS)
          throw new HaloError(`${key(n.label, n.tld)} can only be paid up ${MAX_YEARS} years ahead.`);
        r.expires += a.years * YEAR_MS;
        log(key(n.label, n.tld), "renewed", actor, t);
      }
      return { tx: t };
    },
    setAutoRenew(actor: string, a: { label: string; tld: Tld; on: boolean }) {
      const r = need(a.label, a.tld); needOwner(r, actor);
      r.autoRenew = !!a.on; return { tx: tx() };
    },
    setRecords(actor: string, a: { label: string; tld: Tld; patch: Partial<Records> }) {
      const r = need(a.label, a.tld); needEditor(r, actor);
      const p = a.patch;
      if (p.rialo && !isRialoAddress(p.rialo)) throw new HaloError("That Rialo address isn't valid.");
      if (p.eth && !isEvmAddress(p.eth)) throw new HaloError("The Ethereum address should be 0x followed by 40 hex characters.");
      if (p.color !== undefined && p.color !== "" && !isHexColor(p.color)) throw new HaloError("Pick one of the avatar colours.");
      if (p.avatar) { const v = clean(p.avatar, 300); if (!isSafeImage(v)) throw new HaloError("The avatar has to be an https image link."); }
      if (p.x) { const v = clean(p.x, 39).replace(/^@/, ""); if (!isHandle(v)) throw new HaloError("That X handle isn't valid."); }
      if (p.github) { const v = clean(p.github, 39); if (!isHandle(v)) throw new HaloError("That GitHub handle isn't valid."); }
      if (p.url) { const v = clean(p.url, 200); if (!isSafeUrl(v)) throw new HaloError("That website address isn't valid."); }
      const allowed: (keyof Records)[] = ["rialo", "eth", "description", "color", "avatar", "x", "github", "url", "email"];
      (["x", "github", "url"] as VerifyKind[]).forEach((k) => { if (p[k] !== undefined && p[k] !== r.records[k]) delete r.verified[k]; });
      for (const k of allowed) {
        if (p[k] === undefined) continue;
        const raw = p[k];
        if (typeof raw !== "string") { (r.records as unknown as Record<string, unknown>)[k] = raw; continue; }
        let v = clean(raw, k === "description" ? 300 : k === "email" ? 160 : 300);
        if (k === "x") v = v.replace(/^@/, "");
        (r.records as unknown as Record<string, unknown>)[k] = v;
      }
      return { tx: tx() };
    },
    verify(actor: string, a: { label: string; tld: Tld; kind: VerifyKind }) {
      const r = need(a.label, a.tld); needEditor(r, actor);
      if (!r.records[a.kind]) throw new HaloError("Add the handle first, then verify it.");
      const t = tx(); r.verified[a.kind] = t.at; log(key(a.label, a.tld), "verified", actor, t, a.kind);
      return { tx: t };
    },
    setPrimary(actor: string, a: { name: string | null }) {
      if (a.name) {
        const p = splitFull(a.name); if (!p) throw new HaloError("Not a Halo name.");
        const r = need(p.label, p.tld);
        if (!pointsTo(r, actor)) throw new HaloError(`${a.name} must point to your address before it can be your primary name.`, 403);
        s.primary[actor] = a.name;
      } else delete s.primary[actor];
      return { tx: tx() };
    },
    transfer(actor: string, a: { label: string; tld: Tld; to: string }) {
      a = { ...a, to: normAccount(a.to.trim()) };
      const r = need(a.label, a.tld); needOwner(r, actor); needAddress(a.to, "recipient");
      const t = tx();
      if (r.records.rialo === r.owner) r.records.rialo = isEvmAddress(a.to) ? null : a.to;
      if (r.records.eth && r.records.eth.toLowerCase() === r.owner.toLowerCase()) r.records.eth = isEvmAddress(a.to) ? a.to : "";
      if (isEvmAddress(a.to) && !r.records.eth) r.records.eth = a.to;
      if (s.primary[r.owner] === key(a.label, a.tld)) delete s.primary[r.owner];
      r.owner = a.to; r.manager = a.to;
      r.agents.forEach((g) => { g.revoked = true; }); // a new owner starts with no delegated agents
      log(key(a.label, a.tld), "transferred", a.to, t);
      return { tx: t };
    },
    setManager(actor: string, a: { label: string; tld: Tld; manager: string }) {
      a = { ...a, manager: normAccount(a.manager.trim()) };
      const r = need(a.label, a.tld); needOwner(r, actor); needAddress(a.manager, "manager address");
      r.manager = a.manager; return { tx: tx() };
    },
    createSubname(actor: string, a: { label: string; tld: Tld; sub: string; owner: string }) {
      a = { ...a, owner: normAccount(a.owner.trim()) };
      const r = need(a.label, a.tld); needEditor(r, actor);
      const e = validateLabel(a.sub); if (e) throw new HaloError(e);
      needAddress(a.owner);
      if (r.subnames.some((x) => x.label === a.sub)) throw new HaloError(`${a.sub}.${key(a.label, a.tld)} already exists.`, 409);
      if (r.subnames.length >= MAX_SUBNAMES) throw new HaloError(`A name can hold up to ${MAX_SUBNAMES} subnames.`);
      const t = tx(); r.subnames.push({ label: a.sub, owner: a.owner, createdAt: t.at });
      log(`${a.sub}.${key(a.label, a.tld)}`, "subname", actor, t);
      return { tx: t };
    },
    removeSubname(actor: string, a: { label: string; tld: Tld; sub: string }) {
      const r = need(a.label, a.tld); needEditor(r, actor);
      const sn = r.subnames.find((x) => x.label === a.sub);
      if (sn?.agentId) { const g = r.agents.find((x) => x.id === sn.agentId); if (g) g.revoked = true; }
      r.subnames = r.subnames.filter((x) => x.label !== a.sub);
      return { tx: tx() };
    },
    /** Adds another sign in to this account. Both sides sign: the actor this write, the other a proof. */
    linkAddress(actor: string, a: { address: string; ts: number; signature: string }) {
      const other = normAccount(String(a.address || "").trim());
      needAddress(other, "address");
      if (sameAccount(other, actor)) throw new HaloError("That sign in is already part of this account.", 409);
      if (s.links[other] || Object.values(s.links).includes(other)) throw new HaloError("That sign in already belongs to another account.", 409);
      if (typeof a.ts !== "number" || Math.abs(Date.now() - a.ts) > LINK_WINDOW_MS)
        throw new HaloError("That confirmation is too old. Start the link again.");
      if (!verifySignature(other, linkMessage(actor, other, a.ts), String(a.signature || "")))
        throw new HaloError("The other sign in didn't confirm this link.", 401);
      const root = rootOf(actor);
      if (membersOf(root).length >= MAX_LINKED) throw new HaloError(`An account can hold ${MAX_LINKED} sign ins.`);
      s.links[other] = root;
      // Deliberately not logged to the public feed: who signs in as whom is nobody's business.
      return { tx: tx() };
    },
    unlinkAddress(actor: string, a: { address: string }) {
      const other = normAccount(String(a.address || "").trim());
      if (!sameAccount(other, actor)) throw new HaloError("That sign in isn't part of this account.", 403);
      if (!s.links[other]) throw new HaloError("That is the account's first sign in, so it can't be removed. Remove the others instead.");
      // Anyone in the account can remove itself; the first sign in can remove any of them.
      if (other !== actor && rootOf(actor) !== actor) throw new HaloError("Only this sign in, or the account's first one, can remove it.", 403);
      delete s.links[other];
      return { tx: tx() };
    },
    createRule(actor: string, a: { label: string; tld: Tld; input: Omit<Rule, "id" | "createdAt" | "runs"> }) {
      const r = need(a.label, a.tld); needEditor(r, actor);
      if (r.rules.length >= MAX_RULES) throw new HaloError(`A name can hold ${MAX_RULES} rules.`);
      const i = a.input;
      if (i.kind !== "renew" && i.kind !== "catch") throw new HaloError("A rule is either renew or catch.");
      needAgent(r, i.agentId);
      const label = String(i.label || "").trim().toLowerCase();
      const le = validateLabel(label); if (le) throw new HaloError(le);
      const tlds = (Array.isArray(i.tlds) ? i.tlds : []).filter(isTld);
      if (!tlds.length) throw new HaloError("Pick at least one extension for the rule.");
      const rule: Rule = {
        id: randomId(), kind: i.kind, agentId: i.agentId, label, tlds,
        daysBefore: Math.max(1, Math.min(365, Math.round(Number(i.daysBefore) || 30))),
        years: Math.max(1, Math.min(MAX_YEARS, Math.round(Number(i.years) || 1))),
        maxUsd: Math.max(1, Math.min(100_000, Math.round(Number(i.maxUsd) || 0))),
        active: i.active !== false, createdAt: Date.now(), runs: [],
      };
      r.rules.push(rule);
      return { tx: tx(), rule };
    },
    updateRule(actor: string, a: { label: string; tld: Tld; ruleId: string; patch: Partial<Rule> }) {
      const r = need(a.label, a.tld); needEditor(r, actor);
      const rule = r.rules.find((x) => x.id === a.ruleId);
      if (!rule) throw new HaloError("That rule doesn't exist.", 404);
      const p = a.patch;
      if (p.active !== undefined) rule.active = !!p.active;
      if (p.daysBefore !== undefined) rule.daysBefore = Math.max(1, Math.min(365, Math.round(Number(p.daysBefore) || 30)));
      if (p.years !== undefined) rule.years = Math.max(1, Math.min(MAX_YEARS, Math.round(Number(p.years) || 1)));
      if (p.maxUsd !== undefined) rule.maxUsd = Math.max(1, Math.min(100_000, Math.round(Number(p.maxUsd) || 0)));
      if (p.tlds !== undefined) {
        const tlds = (Array.isArray(p.tlds) ? p.tlds : []).filter(isTld);
        if (!tlds.length) throw new HaloError("Pick at least one extension for the rule.");
        rule.tlds = tlds;
      }
      return { tx: tx() };
    },
    removeRule(actor: string, a: { label: string; tld: Tld; ruleId: string }) {
      const r = need(a.label, a.tld); needEditor(r, actor);
      if (!r.rules.some((x) => x.id === a.ruleId)) throw new HaloError("That rule doesn't exist.", 404);
      r.rules = r.rules.filter((x) => x.id !== a.ruleId);
      return { tx: tx() };
    },
    createAgent(actor: string, a: { label: string; tld: Tld; input: AgentInput }) {
      const r = need(a.label, a.tld); needEditor(r, actor);
      const sub = a.input.label.trim().toLowerCase();
      const e = validateLabel(sub); if (e) throw new HaloError(e);
      if (r.subnames.some((x) => x.label === sub)) throw new HaloError(`${sub}.${key(a.label, a.tld)} is already used.`, 409);
      if (r.agents.filter((x) => !x.revoked).length >= MAX_AGENTS) throw new HaloError(`A name can have up to ${MAX_AGENTS} live agents.`);
      if (r.subnames.length >= MAX_SUBNAMES) throw new HaloError(`A name can hold up to ${MAX_SUBNAMES} subnames.`);
      needAddress(a.input.address, "agent wallet");
      a.input.address = normAccount(a.input.address);
      const t = tx();
      const apiKey = newApiKey();
      const agent: Agent = {
        id: randomId(), label: sub, address: a.input.address, policy: cleanPolicy(a.input.policy),
        latchGuard: clean(String(a.input.latchGuard || ""), 120), createdAt: t.at, spent: { periodStart: t.at, usd: 0 },
        keyHash: hashKey(apiKey), revoked: false, decisions: [],
      };
      r.agents.push(agent);
      r.subnames.push({ label: sub, owner: agent.address, createdAt: t.at, agentId: agent.id });
      log(`${sub}.${key(a.label, a.tld)}`, "agent", actor, t, "agent created");
      return { tx: t, agent, apiKey };
    },
    updateAgent(actor: string, a: { label: string; tld: Tld; agentId: string; patch: Partial<Pick<Agent, "policy" | "latchGuard">> }) {
      const r = need(a.label, a.tld); needEditor(r, actor);
      const g = needAgent(r, a.agentId);
      if (a.patch.policy) g.policy = cleanPolicy(a.patch.policy);
      if (a.patch.latchGuard !== undefined) g.latchGuard = clean(String(a.patch.latchGuard), 120);
      return { tx: tx() };
    },
    revokeAgent(actor: string, a: { label: string; tld: Tld; agentId: string }) {
      const r = need(a.label, a.tld); needEditor(r, actor);
      const g = needAgent(r, a.agentId); g.revoked = true;
      r.subnames = r.subnames.filter((x) => x.agentId !== g.id);
      const t = tx(); log(`${g.label}.${key(a.label, a.tld)}`, "agent", actor, t, "agent revoked");
      return { tx: t };
    },
  };

  type Ops = typeof ops;
  function apply<K extends keyof Ops>(op: K, actor: string, args: Parameters<Ops[K]>[1]): ReturnType<Ops[K]> {
    if (!Object.prototype.hasOwnProperty.call(ops, op)) throw new HaloError(`Unknown operation ${String(op)}.`);
    const fn = ops[op] as (actor: string, args: unknown) => ReturnType<Ops[K]>;
    if (typeof fn !== "function") throw new HaloError(`Unknown operation ${String(op)}.`);
    const out = fn(actor, args);
    commit();
    return out;
  }

  /** What a rule would do right now, for the owner's screen and for the agent alike. */
  function status(parent: NameRecord, rule: Rule): RuleStatus {
    const now = Date.now();
    if (!rule.active) return { rule, due: false, reason: "Paused.", targets: [], usd: 0 };
    if (rule.kind === "renew") {
      const targets: string[] = [];
      let usd = 0, soonest = Infinity;
      for (const t of rule.tlds) {
        const rec = s.names[key(rule.label, t)];
        if (!rec || !sameAccount(rec.owner, parent.owner)) continue;
        const daysLeft = (rec.expires - now) / DAY_MS;
        soonest = Math.min(soonest, daysLeft);
        if (daysLeft <= rule.daysBefore && rec.expires + GRACE_MS > now) {
          targets.push(key(rule.label, t));
          usd += yearlyUsd(rule.label) * rule.years;
        }
      }
      if (!targets.length) {
        return { rule, due: false, reason: Number.isFinite(soonest)
          ? `${Math.max(0, Math.round(soonest))} days left, the rule runs under ${rule.daysBefore}.`
          : "This account doesn't own that name.", targets: [], usd: 0 };
      }
      if (usd > rule.maxUsd) return { rule, due: false, reason: `Renewing would cost ${Math.round(usd)} dollars, over the rule's limit.`, targets, usd };
      return { rule, due: true, reason: `Expires within ${rule.daysBefore} days.`, targets, usd };
    }
    // catch: take the name the moment it is free and cheap enough
    const targets: string[] = [];
    let usd = 0, why = "Taken.";
    for (const t of rule.tlds) {
      const l = lookup(rule.label, t, now);
      if (l.status === "available" || l.status === "premium") {
        const cost = l.yearlyUsd * rule.years + l.premiumUsd;
        if (cost <= rule.maxUsd) { targets.push(key(rule.label, t)); usd += cost; }
        else why = `Still ${Math.round(cost)} dollars, over the rule's limit.`;
      }
    }
    return targets.length
      ? { rule, due: true, reason: "Open now and within the limit.", targets, usd }
      : { rule, due: false, reason: why, targets: [], usd: 0 };
  }

  // ---------- agents acting over MCP ----------
  function findAgentByKey(apiKey: string) {
    const h = hashKey(apiKey);
    for (const r of Object.values(s.names)) {
      const g = r.agents.find((x) => x.keyHash === h && !x.revoked);
      if (g) return { parent: r, agent: g };
    }
    return null;
  }

  function recordDecision(parent: NameRecord, agent: Agent, d: Omit<Decision, "at">) {
    const dec: Decision = { ...d, at: Date.now() };
    agent.decisions.unshift(dec);
    agent.decisions = agent.decisions.slice(0, 25);
    if (dec.allow && dec.usd) {
      if (Date.now() - agent.spent.periodStart >= YEAR_MS) agent.spent = { periodStart: Date.now(), usd: 0 };
      agent.spent.usd += dec.usd;
    }
    log(`${agent.label}.${key(parent.label, parent.tld)}`, "agent", agent.address, tx(), `${dec.allow ? "allowed" : "denied"} ${dec.action} ${dec.target}`);
    commit();
    return dec;
  }

  /** Halo policy check only. The server adds the owner's Latch guard on top. */
  function check(agentRef: { parent: NameRecord; agent: Agent }, req: Request) {
    return evaluate(agentRef.agent, req);
  }

  return {
    get state() { return s; },
    replace(next: State) {
      const keepLinks = s.links ?? {};
      s = migrate(next) ?? seedState();
      // The public snapshot carries no links, so keep the ones this client was told about.
      s.links = { ...keepLinks, ...(next.links ?? {}) };
    },
    /** Replaces what this client knows about one account's sign ins. */
    setAccount(root: string, members: string[]) {
      for (const [a, r] of Object.entries(s.links)) if (r === root) delete s.links[a];
      for (const m of members) if (m !== root) s.links[m] = root;
      commit();
    },
    lookup: (label: string, tld: Tld) => lookup(label, tld),
    get: (label: string, tld: Tld) => s.names[key(label, tld)] ?? null,
    quote,
    namesOf(owner: string) {
      const now = Date.now();
      const mine = new Set(membersOf(owner));
      return Object.values(s.names).filter((r) => mine.has(r.owner) && r.expires + GRACE_MS > now).sort((a, b) => a.expires - b.expires);
    },
    rulesOn(label: string, tld: Tld): RuleStatus[] {
      const r = s.names[key(label, tld)];
      return r ? r.rules.map((rule) => status(r, rule)) : [];
    },
    accountOf(address: string): LinkedAddress[] {
      const root = rootOf(address);
      const t = Date.now();
      return membersOf(address).map((a) => ({ address: a, linkedAt: t, root: a === root }));
    },
    primaryOf(owner: string) {
      // Whichever sign in you used, you see the same primary name.
      for (const a of [owner, ...membersOf(owner).filter((x) => x !== owner)]) {
        const n = s.primary[a];
        const r = n ? s.names[n] : null;
        if (!r || r.expires <= Date.now()) continue;
        const pointsAtAccount = membersOf(owner).some((m) => r.records.rialo === m || (!!r.records.eth && r.records.eth.toLowerCase() === m.toLowerCase()));
        if (pointsAtAccount) return n;
      }
      return null;
    },
    resolve(name: string) {
      const parts = name.toLowerCase().split(".");
      if (parts.length === 3) {
        const r = s.names[`${parts[1]}.${parts[2]}`];
        const sn = r?.subnames.find((x) => x.label === parts[0]);
        return r && r.expires > Date.now() && sn ? sn.owner : null;
      }
      const r = s.names[name.toLowerCase()];
      return r && r.expires > Date.now() ? (r.records.rialo || r.records.eth || null) : null;
    },
    activity: (limit = 8) => s.activity.slice(0, limit),
    total() {
      const now = Date.now();
      let names = 0, agents = 0, subnames = 0;
      for (const r of Object.values(s.names)) {
        if (r.expires + GRACE_MS < now) continue;
        names++; subnames += r.subnames.length; agents += r.agents.filter((a) => !a.revoked).length;
      }
      return { names, agents, subnames };
    },
    agentAt(name: string) {
      const parts = name.toLowerCase().split(".");
      if (parts.length !== 3) return null;
      const parent = s.names[`${parts[1]}.${parts[2]}`];
      const sn = parent?.subnames.find((x) => x.label === parts[0] && x.agentId);
      const agent = sn && parent.agents.find((g) => g.id === sn.agentId);
      return parent && agent ? { parent, agent } : null;
    },
    apply,
    ruleStatus: status,
    rulesForAgent(parent: NameRecord, agentId: string) {
      return parent.rules.filter((r) => r.agentId === agentId).map((r) => status(parent, r));
    },
    recordRun(parent: NameRecord, rule: Rule, ok: boolean, note: string) {
      rule.runs.unshift({ at: Date.now(), ok, note });
      rule.runs = rule.runs.slice(0, 10);
      commit();
    },
    findAgentByKey,
    recordDecision,
    check,
    reset() { s = seedState(); commit(); },
  };
}
