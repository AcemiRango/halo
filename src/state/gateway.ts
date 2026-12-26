import { useEffect, useState } from "react";
import { env } from "../chain/rialo";

/** The shared Halo Gateway (one Latch for every agent), announced by the Halo server. */
export interface Gateway { url: string; token: string }

let cached: Promise<Gateway | null> | null = null;

function load(): Promise<Gateway | null> {
  if (!env.api) return Promise.resolve(null);
  cached ??= fetch(`${env.api.replace(/\/$/, "")}/api/health`)
    .then((r) => r.json())
    .then((j) => (j?.gateway?.token ? (j.gateway as Gateway) : null))
    .catch(() => { cached = null; return null; });
  return cached;
}

export function useGateway() {
  const [gw, setGw] = useState<Gateway | null>(null);
  const [ready, setReady] = useState(!env.api);
  useEffect(() => { let on = true; load().then((g) => { if (on) { setGw(g); setReady(true); } }); return () => { on = false; }; }, []);
  return { gateway: gw, ready };
}

export function gatewayMcpConfig(g: Gateway, apiKey: string) {
  return JSON.stringify({ mcpServers: { halo: { type: "http", url: g.url, headers: { Authorization: `Bearer ${g.token}`, "X-Halo-Agent-Key": apiKey } } } }, null, 2);
}
