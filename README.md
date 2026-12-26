# Halo

**Readable names for the Rialo network.** A wallet address is 44 characters nobody will
ever type. Halo turns it into `nova.rialo`, and gives AI agents a name of their own with
limits they cannot talk their way past.

Live: **[halonames.xyz](https://halonames.xyz)** · four extensions: `.halo` `.rialo` `.rlo` `.ria`

![The Halo home page](docs/home-light.jpg)

### What it does

- **Search and register a name** on four extensions at once, with one signature and no gas fee.
- **Sign in with a wallet or with email.** An email account gets a Rialo ready wallet created
  for it, and both sign ins can be linked to the same account, so either one shows the same names.
- **Point a name at things**: a receiving address, an avatar, a bio, X, GitHub, a website.
- **Give an agent a name** over MCP, with a written policy: what it may do, on which names,
  and how much it may spend a year. Every request is checked and logged.
- **Standing rules**: renew this name when it is close to expiring, or catch that one the
  moment it becomes free. The owner signs the rule once, the agent carries it out later.

| Night | Phone |
|---|---|
| ![Dark mode](docs/home-dark.jpg) | ![At phone width](docs/mobile.jpg) |

### How it is put together

```
Netlify (site)  ──signed writes, SSE──►  Halo API on your server  ◄──MCP──  AI agents
                                          │  same engine as the site (src/core)
                                          └─ agent writes: Halo policy → Latch guard → registry
```

The browser and the server run the **same registry engine** (`src/core`), so a name behaves
the same whether the site, an agent or a test is asking. Every write is signed by the owner's
key and checked again on the server; the server never holds a private key.

## Run locally

```bash
npm install
npm run server                          # API on :8787, data in ./data
VITE_HALO_API_URL=http://localhost:8787 npm run dev
LATCH_REQUIRE_MARKER=1 npm run server & npx tsx server/smoke-test.ts   # end to end check, includes a fake Latch proxy
```

Without `VITE_HALO_API_URL` the site runs a private demo in the browser.

The API loads four packages and nothing else (`@modelcontextprotocol/sdk`, `@noble/curves`,
`@noble/hashes`, `zod`, run by `tsx`). Everything the wallet and the bundler need is a dev
dependency, so a server installs with `npm ci --omit=dev`: about 100 packages instead of 900,
and `npm audit --omit=dev` comes back clean. Keeping it clean takes a short `overrides` block in
`package.json` that pins patched versions of packages nested inside the MCP SDK (`body-parser`,
`hono`, `@hono/node-server`, `fast-uri`, `ip-address`); check it whenever the SDK is bumped.
The advisories a full `npm install` reports are inside the browser wallet stack (Privy,
WalletConnect, Reown, wagmi, viem); they never reach the server, and forcing them would mean
downgrading Privy and breaking sign in.

## Deploy

### 1. API on the Ubuntu server

```bash
unzip halo-names.zip && cd halo
sudo bash server/deploy/install.sh        # user, /opt/halo, npm ci --omit=dev, systemd unit
sudo nano /etc/halo/halo.env              # ALLOWED_ORIGINS = your Netlify URL, LATCH_* below
sudo systemctl restart halo-api
```

Add `server/deploy/Caddyfile.snippet` to Caddy with your API domain (for example `api.halo.xyz`) and reload. Check: `curl https://api.halo.xyz/api/health`.

### 2. Site on Netlify

Set `VITE_HALO_API_URL=https://api.halo.xyz` in Site settings > Environment variables, then deploy (`netlify.toml` is included):

```bash
npx netlify-cli deploy --build --prod
```

## Sign in

| Option | How it works |
|---|---|
| Email, Google, passkey | Privy creates an embedded ed25519 (Solana format) wallet, which is a valid Rialo address. Set `VITE_PRIVY_APP_ID`. |
| Rialo wallets | `@rialo/frost` wallet standard discovery |
| Solana wallets | Wallet standard (`solana:signMessage`). Same address format as Rialo, since Rialo runs the SVM. |
| Ethereum wallets | EIP-6963 discovery, `personal_sign`. Names are owned by the 0x address (Rialo lists EVM on its roadmap). |

The server verifies ed25519 signatures for the first three and secp256k1 (EIP-191) for Ethereum. No Privy secret is needed on the server: the embedded wallet's own signature proves control.

Privy dashboard setup: login methods email, Google, passkey. Embedded wallets: Solana on, create on login for all users. Allowed origins: your site domains and `http://localhost:5173`.

## Latch

### Halo Gateway (default, nothing for users to set up)

One Latch, run by the Halo operator, fronts every agent:

```
Agent (public lat_ token + its own X-Halo-Agent-Key) -> onlatch.com/proxy/mcp -> Latch filters in a TEE -> injects HALO_GATEWAY_SECRET -> api.halonames.xyz/mcp -> agent's Halo policy -> registry
```

1. `openssl rand -hex 32`, save it as `HALO_GATEWAY_SECRET` in `/etc/halo/halo.env`.
2. In onlatch.com add that value as a Secret (inject as Bearer). Create a latch with upstream `https://api.halonames.xyz`, filters: POST only, endpoint `/mcp`, `$.method` allowlist, header requirement `X-Halo-Agent-Key` matches `^halo_sk_`, rate limit keyed by IP.
3. Put the latch's `lat_` token in `HALO_GATEWAY_LAT_TOKEN` and restart. `/api/health` announces it and the site offers "Halo Gateway" as the default when adding an agent.

The `lat_` token is public: without an agent key it gets nowhere. A gateway agent's key is refused when called directly, because only Latch knows the gateway secret. Halo limits gateway traffic per agent, since it all arrives from Latch's addresses.

### Your own Latch (advanced)

Latch is a proxy, not a yes/no oracle, so it sits in front of Halo:

```
Agent (lat_ token) -> https://onlatch.com/proxy/mcp -> Latch filters in a TEE -> injects Halo key -> https://api.halonames.xyz/mcp -> Halo policy -> registry
```

1. Create the agent on the name's Agents tab with "Put the agent behind Latch" on. Halo shows the key once.
2. In onlatch.com: add a Secret with that key (inject as Bearer), create a Latch with upstream `https://api.halonames.xyz` and the suggested filters (endpoint `/mcp`, POST only, allowed tool names, rate and daily spend limits).
3. Give the agent only the `lat_` token and the MCP config pointing at `https://onlatch.com/proxy/mcp`.

The agent never holds the Halo key, so it can't skip Latch. To also refuse direct calls at Halo, set `LATCH_REQUIRE_MARKER=1`. Latch forwards from AWS and adds `x-amzn-trace-id`, which is the default marker (confirmed with `LOG_MCP_HEADERS=1`).

Later, when the Halo program is on chain, Latch's `/proxy/rpc` route with a `rialo_tx_signers` filter can sign Rialo transactions for agents from a TEE.

## Agents over MCP

Create one from any name: open it, go to **Agents**, then **Add agent**. The site shows the API key once, together with an MCP config you can paste into Claude, Cursor or any MCP client.

Tools: `halo_whoami`, `halo_search`, `halo_resolve`, `halo_reverse`, `halo_quote`, `halo_register`, `halo_renew`, `halo_set_records`, `halo_rules`, `halo_run_rule`.

## Standing rules

A rule is a sentence the owner writes once and an agent carries out later. Open a name,
**Agents**, then **Rules**:

* **renew**: renew this name when it is within N days of expiring, for N years, up to $N.
* **catch**: register a name the moment it becomes free, on the chosen extensions, up to $N.

The owner signs the rule. Nothing runs on its own: the agent asks `halo_rules` what is due and
calls `halo_run_rule`, and every run still goes through the agent's policy and, when the agent is
set up that way, through Latch first. A rule can never do something the policy forbids, and each
rule belongs to exactly one agent. Every run is written to the agent's decision log.

## What Halo claims

The page only says what the running code does. A handle on a profile is the owner's own
claim, recorded with a date, and Halo never contacts X, GitHub or the site to check it, so
the badge reads **Owner claim** and the button reads **Mark as mine**. The on-chain program
is still in development, so every lookup answers from this server and the pages say so where
it matters. When the registry can't be reached, the search area says that and offers a retry
instead of showing skeletons that never resolve.

## API

| Route | |
|---|---|
| `GET /api/health` | liveness and Latch mode |
| `GET /api/state` | registry snapshot (key hashes and private emails removed) |
| `GET /api/events` | server-sent events, `changed` after each write |
| `POST /api/tx` | `{op, args, ts, signer, signature}`, ed25519 signed by the wallet, 5 minute window, replay protected |
| `POST /api/account` | signed by the account, lists its linked sign ins |
| `POST /mcp` | MCP Streamable HTTP, `Authorization: Bearer halo_sk_...` |

Writes accepted by `/api/tx`: `register`, `renew`, `setAutoRenew`, `setRecords`, `verify`,
`setPrimary`, `transfer`, `setManager`, `createSubname`, `removeSubname`, `createAgent`,
`updateAgent`, `revokeAgent`, `createRule`, `updateRule`, `removeRule`, `linkAddress`,
`unlinkAddress`.

## Design and motion

The brand is a halo, so the page is built on one: a ring whose four arcs are the four
extensions. An arc lights when its extension is in the search and brightens when the
matching result row is pointed at, so the diagram and the list are one object. The same
arc returns as an agent's budget meter.

The ring is one hue at four weights, not four colours, and that rule holds across the
site: colour carries meaning and nothing else. The accent marks what you can act on,
and only one action on a view wears it, so Register is blue while Sign in is an outline.
Green means available, red means refused, and a name that is simply owned stays neutral.
A profile's own colour belongs to its avatar; up in the banner it is a tint, not a block.

The mark is that halo seen at an angle, cut into its four arcs: `Ring` in
`src/components/ui.tsx`, the same four paths in `public/favicon.svg` and on the share card.
Large it reads as four parts of one ring; small it settles into a single ellipse.

| Piece | Where |
|---|---|
| The ring | `HaloRings` in `src/components/Hero.tsx`; `--halo-1..4` are one accent at four weights |
| The one load moment | `DecodeLine`: a wallet address resolves character by character into a name |
| Scroll reveals | `useReveal()` in `src/lib/motion.ts`, one shared IntersectionObserver, content ships visible and is only hidden once JS arms it |
| Route changes | React Router `viewTransition` with `::view-transition-*` rules |
| Premium decay | `src/components/Premium.tsx` draws the 21 day curve with today marked |
| Registry tape | the live strip under the hero, paused on hover |

Rialo's own mark sits in the footer and on **How it works**, served from `public/rialo-mark.png`
and linked to rialo.io. It says built on, never official: Halo is an independent service.

Type: Schibsted Grotesk for everything read, Martian Mono for names themselves, IBM Plex
Mono for data and code. Surfaces are hairlines drawn as shadows (`--hair`) with a top
light, not borders, so nothing shifts when a card lifts. Night keeps the same ring on a
deep blue black with a masked survey grid.

Motion tokens live at the top of `src/styles.css`: `--e-out` for entrances, `--e-soft`
for colour, `--e-expo` for the hero, with `--t-1` to `--t-4`, `--t-hero` and a shorter
`--t-exit`. Only transform and opacity animate, and
`prefers-reduced-motion: reduce` turns all of it off.

## One account, several sign ins

A name belongs to the address that registered it. Linking lets one person reach it from
any of their sign ins, without moving the name:

1. On **My names**, "Link email" or "Link a wallet".
2. The second sign in signs a short confirmation (`linkMessage`), the current one signs the write.
   Both signatures are checked, so neither side can be added without agreeing.
3. From then on, either sign in lists the same names, can renew and edit them, and sees the same
   primary name. Up to 6 sign ins per account.

Who is linked to whom is private: `/api/state` never carries the link map, and
`POST /api/account` answers only to a signature from that account. Removing a sign in needs the
sign in itself or the account's first one.

## Security

Checks that run on every build: `npx tsx server/abuse-test.ts` (26 abuse cases) and
`npx tsx server/smoke-test.ts` (34 end to end cases). Both expect the server up; the smoke
suite wants `LATCH_REQUIRE_MARKER=1` so it can check that a gateway key is refused on a
direct call.

| Area | What is enforced |
|---|---|
| Writes | ed25519 or EIP-191 signature, 5 minute window, replay list, 30 writes a minute per account, 96 KB body |
| Account links | both sides sign, 10 minute window, one account per sign in, 6 per account, link map never public |
| Engine | known operations only (no prototype walking), known extensions, 20 names per call, 10 year ceiling, 250 subnames and 25 live agents per name |
| Profile records | avatars must be https or an inline image, websites and handles are pattern checked, colours must be hex, control characters stripped |
| Reads | snapshot cached between writes, 120 reads a minute per address, agent key hashes and private emails removed |
| Rules | the owner signs them, each rule belongs to one agent, every run is re-checked against the agent policy and logged |
| Live updates | at most 400 connections, 6 per address |
| API responses | `nosniff`, `no-referrer`, `DENY` framing, no-store |
| Site | CSP, framing, referrer and permissions headers in `netlify.toml` |
| Agents | the gateway key lives only in Latch; a gateway agent calling Halo directly is refused |

## Structure

| Path | What it is |
|---|---|
| `src/core/registry.ts` | Registry engine with permission checks, shared by site and server |
| `src/core/policy.ts` | Agent policy: actions, name patterns, yearly budget |
| `src/core/crypto.ts` | Signing message format, ed25519 verify, API keys |
| `src/chain/api.ts` / `demo.ts` | Site adapters: Halo server or in-browser demo |
| `src/chain/rialo.ts` | On-chain program client (PDAs, instructions, sealed labels) for when the Halo program is deployed |
| `src/lib/motion.ts` | Reveal, typewriter and counter helpers, all reduced-motion aware |
| `src/components/Premium.tsx` | The premium decay curve shown on a reopened name |
| `server/` | API, MCP tools, Latch gate, deploy files |
| `server/abuse-test.ts` | Abuse checks: injection, caps, replay, rate limits, leakage |
| `public/llms.txt` | What Halo is, for AI agents and crawlers |

## Rialo features used

Frost wallet standard (connect and sign), ts-cdk (PDAs, transactions), REX (sealed names, private email), reactive workflows (auto renew), web calls (social verification), oracle registry and Stake for Service (pricing and fees), and Latch (agent guard).
