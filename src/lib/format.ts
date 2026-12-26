// Demo exchange rate. On chain the price comes from a Rialo oracle feed.
export const RLO_USD = 0.5;

export const usd = (n: number) =>
  "$" + n.toLocaleString("en-US", { maximumFractionDigits: n < 10 && n % 1 ? 2 : 0 });

export const rlo = (usdAmount: number) =>
  (usdAmount / RLO_USD).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " RLO";

export const short = (a?: string | null, n = 4) =>
  a ? (a.length > n * 2 + 3 ? `${a.slice(0, n)}…${a.slice(-n)}` : a) : "";

export const fmtDate = (t: number) =>
  new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function ago(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function until(t: number): string {
  const d = Math.round((t - Date.now()) / 86400000);
  if (d < 0) return `${-d} days ago`;
  if (d === 0) return "today";
  if (d < 60) return `in ${d} days`;
  const m = Math.round(d / 30);
  if (m < 24) return `in ${m} months`;
  return `in ${Math.round(d / 365)} years`;
}

export const isRialoAddress = (a: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
export const isEvmAddress = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a);
/** Anything that can own a name: a Rialo (or Solana) address, or an EVM address. */
export const isAccount = (a: string) => isRialoAddress(a) || isEvmAddress(a);

/** The four extension hues plus two neutrals, so avatars sit inside the halo palette. */
export const AVATAR_COLORS = ["#3C6BFF", "#7B4DF0", "#0E97AC", "#0B8A5B", "#2B3550", "#5B4636"];
