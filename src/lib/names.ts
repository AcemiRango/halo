// Naming rules shared by every TLD. The on-chain program enforces the same
// rules, so the app can never register something the chain would reject.

export const TLDS = ["halo", "rialo", "rlo", "ria"] as const;
export type Tld = (typeof TLDS)[number];

export const TLD_INFO: Record<Tld, { blurb: string }> = {
  halo: { blurb: "The Halo home extension" },
  rialo: { blurb: "Native to the Rialo network" },
  rlo: { blurb: "Short, named after the RLO token" },
  ria: { blurb: "The shortest one to type" },
};

export const MIN_LEN = 3;
export const MAX_LEN = 32;
export const YEAR_MS = 365 * 24 * 3600 * 1000;
export const DAY_MS = 24 * 3600 * 1000;
export const GRACE_MS = 90 * DAY_MS;
export const PREMIUM_MS = 21 * DAY_MS;
export const PREMIUM_START_USD = 10_000;
export const MAX_YEARS = 10;
export const BUNDLE_DISCOUNT = 0.15; // same label on 2+ TLDs in one checkout

// Names nobody can register at launch. Brand owners can claim them later.
export const RESERVED = new Set([
  "rialo", "subzero", "subzerolabs", "halo", "admin", "root", "wallet", "support",
  "official", "team", "security", "foundation", "network", "explorer", "faucet",
]);

/** USD per year by label length, the same shape ENS and Basenames use. */
export function yearlyUsd(label: string): number {
  const len = [...label].length;
  if (len === 3) return 320;
  if (len === 4) return 80;
  return 5;
}

/** Exponential decay over 21 days after the grace period ends. */
export function premiumUsd(expires: number, now = Date.now()): number {
  const start = expires + GRACE_MS;
  const elapsed = now - start;
  if (elapsed < 0 || elapsed >= PREMIUM_MS) return 0;
  const days = elapsed / DAY_MS;
  const v = PREMIUM_START_USD * Math.pow(0.5, days);
  return v < 1 ? 0 : Math.round(v);
}

export interface Parsed {
  label: string;
  tld: Tld | null; // set when the user typed an explicit extension
}

/** Lowercase, trim, strip spaces and a known extension. */
export function parseQuery(raw: string): Parsed {
  let v = raw.trim().toLowerCase().replace(/\s+/g, "");
  let tld: Tld | null = null;
  const dot = v.lastIndexOf(".");
  if (dot > 0) {
    const ext = v.slice(dot + 1);
    if ((TLDS as readonly string[]).includes(ext)) {
      tld = ext as Tld;
      v = v.slice(0, dot);
    }
  }
  return { label: v, tld };
}

export function validateLabel(label: string): string | null {
  if (!label) return "Type a name to search.";
  if (label.includes(".")) return "Subnames are created from a name you own. Search a single word.";
  if (!/^[a-z0-9-]+$/.test(label)) return "Use letters a to z, digits and hyphens.";
  if (label.startsWith("-") || label.endsWith("-")) return "A name can't start or end with a hyphen.";
  if (label.includes("--")) return "Two hyphens in a row aren't allowed.";
  const len = [...label].length;
  if (len < MIN_LEN) return `Names need at least ${MIN_LEN} characters.`;
  if (len > MAX_LEN) return `Names can be up to ${MAX_LEN} characters.`;
  return null;
}

export const full = (label: string, tld: Tld) => `${label}.${tld}`;

export function splitFull(name: string): { label: string; tld: Tld } | null {
  const p = parseQuery(name);
  if (!p.tld || validateLabel(p.label)) return null;
  return { label: p.label, tld: p.tld };
}

/** Ideas shown when the exact name is taken. */
export function suggestions(label: string): string[] {
  const base = label.replace(/-/g, "");
  const out = [
    `${base}hq`, `the${base}`, `${base}-labs`, `get${base}`, `${base}xyz`, `${base}0x`,
    `${base}-agent`, `${base}ria`,
  ];
  return [...new Set(out)].filter((s) => !validateLabel(s) && s !== label).slice(0, 6);
}
