import type { Agent, AgentAction, Decision, Policy } from "./types";
import { YEAR_MS } from "../lib/names";

export const ACTION_LABEL: Record<AgentAction, string> = {
  register: "Register new names",
  renew: "Renew names",
  records: "Edit profile records",
};

/**
 * Pattern rules, kept deliberately small so owners can read them:
 *   "*"               any name
 *   "atlas.rialo"     exactly that name
 *   "*.atlas.rialo"   any subname of atlas.rialo
 *   "*.rialo"         any .rialo name (one label)
 */
export function matches(pattern: string, name: string): boolean {
  const p = pattern.trim().toLowerCase();
  const n = name.trim().toLowerCase();
  if (!p) return false;
  if (p === "*") return true;
  if (p.startsWith("*.")) {
    const suffix = p.slice(1); // ".atlas.rialo"
    if (!n.endsWith(suffix)) return false;
    const head = n.slice(0, -suffix.length);
    return head.length > 0 && !head.includes(".");
  }
  return p === n;
}

export function validatePattern(p: string): string | null {
  const v = p.trim().toLowerCase();
  if (v === "*") return null;
  const ok = /^\*\.([a-z0-9-]+\.)*(halo|rialo|rlo|ria)$/.test(v) || /^([a-z0-9-]+\.)+(halo|rialo|rlo|ria)$/.test(v);
  if (!ok) return `"${p}" isn't a name pattern. Try atlas.rialo, *.atlas.rialo or *.rialo.`;
  return null;
}

export interface Request {
  action: AgentAction;
  target: string;
  usd: number;
}

/** Budget left in the agent's current 365 day window. */
export function remaining(agent: Agent, now = Date.now()): number {
  const fresh = now - agent.spent.periodStart >= YEAR_MS;
  return Math.max(0, agent.policy.maxUsdPerYear - (fresh ? 0 : agent.spent.usd));
}

/** Halo's own check. Deny wins; anything not explicitly allowed is refused. */
export function evaluate(agent: Agent, req: Request, now = Date.now()): Omit<Decision, "at" | "by"> {
  const base = { action: req.action, target: req.target, usd: req.usd };
  if (agent.revoked) return { ...base, allow: false, reason: "This agent was revoked by its owner." };
  if (!agent.policy.actions.includes(req.action))
    return { ...base, allow: false, reason: `The policy doesn't allow "${ACTION_LABEL[req.action].toLowerCase()}".` };
  if (!agent.policy.targets.some((p) => matches(p, req.target)))
    return { ...base, allow: false, reason: `${req.target} is outside the names this agent may touch.` };
  const left = remaining(agent, now);
  if (req.usd > left)
    return { ...base, allow: false, reason: `Costs $${req.usd}, but only $${left} of the $${agent.policy.maxUsdPerYear} yearly budget is left.` };
  return { ...base, allow: true, reason: req.usd ? `Within policy. $${left - req.usd} left this year.` : "Within policy." };
}

export function describe(policy: Policy): string {
  const acts = policy.actions.map((a) => ACTION_LABEL[a].toLowerCase()).join(", ") || "nothing";
  const where = policy.targets.join(", ") || "no names";
  return `May ${acts} on ${where}, up to $${policy.maxUsdPerYear} a year.`;
}
