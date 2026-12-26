/**
 * Halo program client for Rialo.
 *
 * This file is the bridge to the real network. It derives the program
 * addresses (PDAs) and builds the Halo instructions with @rialo/ts-cdk, so
 * the only thing left to switch the app from the demo registry to chain is
 * a deployed program id (VITE_HALO_PROGRAM_ID) and the account decoders.
 *
 * Account layout (one PDA per name, Solana style, as the Rialo runtime uses):
 *   name      ["name", tld, label]            owner, manager, expires, auto_renew, records hash
 *   records   ["records", name_pda]           text records (Borsh map)
 *   reverse   ["reverse", owner]               primary name for an address
 *   subname   ["sub", name_pda, sub_label]     owner, created_at
 *   config    ["config"]                       prices, oracle feed, treasury, reserved list root
 *
 * Rialo features the program relies on:
 *   Sealed registration: the label is encrypted with encryptForRex to the
 *     network's secret sharing key, so nobody can read the name from a pending
 *     transaction and register it first. One signature, no commit and reveal.
 *   Reactive workflows: `EVERY year CALL renew` for auto renew and
 *     `AFTER expires CALL start_grace` for lifecycle, so no keeper bots.
 *   Web calls: verify_social does an HTTPS GET to X, GitHub or a website
 *     through the HttpCa111… builtin and stores the proof timestamp.
 *   Oracle registry: USD prices convert to RLO from an on-chain feed.
 *   REX: private records (email) stay encrypted and are only decrypted in the TEE.
 */
import {
  PublicKey, TransactionBuilder, createRialoClient, encryptForRex, getDefaultRialoClientConfig,
  type Instruction, type RialoClientConfig, type RialoNetwork,
} from "@rialo/ts-cdk";
import type { Tld } from "../lib/names";

export const env = {
  network: (import.meta.env.VITE_RIALO_NETWORK || "devnet") as RialoNetwork,
  rpcUrl: import.meta.env.VITE_RIALO_RPC_URL as string | undefined,
  programId: import.meta.env.VITE_HALO_PROGRAM_ID as string | undefined,
  explorer: import.meta.env.VITE_EXPLORER_URL as string | undefined,
  api: import.meta.env.VITE_HALO_API_URL as string | undefined,
};

export function clientConfig(): RialoClientConfig {
  const base = getDefaultRialoClientConfig(env.network);
  return env.rpcUrl ? { ...base, chain: { ...base.chain, rpcUrl: env.rpcUrl } } : base;
}

export const explorerTx = (sig: string) => (env.explorer ? `${env.explorer.replace(/\/$/, "")}/tx/${sig}` : null);

// ---------- minimal Borsh writer (matches the program's instruction enum) ----------
class W {
  private parts: number[] = [];
  u8(v: number) { this.parts.push(v & 0xff); return this; }
  bool(v: boolean) { return this.u8(v ? 1 : 0); }
  u16(v: number) { return this.u8(v).u8(v >> 8); }
  u32(v: number) { for (let i = 0; i < 4; i++) this.u8(v >>> (i * 8)); return this; }
  u64(v: bigint) { for (let i = 0n; i < 8n; i++) this.u8(Number((v >> (i * 8n)) & 0xffn)); return this; }
  bytes(b: Uint8Array) { this.u32(b.length); b.forEach((x) => this.u8(x)); return this; }
  str(s: string) { return this.bytes(new TextEncoder().encode(s)); }
  key(k: PublicKey) { k.toBytes().forEach((x) => this.u8(x)); return this; }
  done() { return new Uint8Array(this.parts); }
}

export enum Ix {
  Register = 0, Renew = 1, SetRecords = 2, SetPrimary = 3, Transfer = 4,
  SetManager = 5, SetAutoRenew = 6, VerifySocial = 7, CreateSubname = 8, RemoveSubname = 9,
}

export function pdas(programId: PublicKey) {
  const name = (tld: Tld, label: string) => PublicKey.findProgramAddress(["name", tld, label], programId)[0];
  return {
    config: () => PublicKey.findProgramAddress(["config"], programId)[0],
    name,
    records: (namePda: PublicKey) => PublicKey.findProgramAddress(["records", namePda.toBytes()], programId)[0],
    reverse: (owner: PublicKey) => PublicKey.findProgramAddress(["reverse", owner.toBytes()], programId)[0],
    sub: (namePda: PublicKey, sub: string) => PublicKey.findProgramAddress(["sub", namePda.toBytes(), sub], programId)[0],
  };
}

const TLD_INDEX: Record<Tld, number> = { halo: 0, rialo: 1, rlo: 2, ria: 3 };

/** Builds Halo instructions. Every method returns plain ts-cdk Instructions. */
export function haloInstructions(programIdStr: string) {
  const programId = PublicKey.fromString(programIdStr);
  const p = pdas(programId);
  const ix = (accounts: Instruction["accounts"], data: Uint8Array): Instruction => ({ programId, accounts, data });
  const m = (pubkey: PublicKey, isSigner = false, isWritable = true) => ({ pubkey, isSigner, isWritable });

  return {
    /** Sealed register: `sealedLabel` is the label encrypted with encryptForRex. */
    register(owner: PublicKey, tld: Tld, label: string, years: number, sealedLabel: Uint8Array, autoRenew: boolean, makePrimary: boolean) {
      const name = p.name(tld, label);
      return ix(
        [m(owner, true), m(p.config(), false, false), m(name), m(p.records(name)), m(p.reverse(owner))],
        new W().u8(Ix.Register).u8(TLD_INDEX[tld]).bytes(sealedLabel).u16(years).bool(autoRenew).bool(makePrimary).done(),
      );
    },
    renew(payer: PublicKey, tld: Tld, label: string, years: number) {
      return ix([m(payer, true), m(p.config(), false, false), m(p.name(tld, label))],
        new W().u8(Ix.Renew).u16(years).done());
    },
    setRecords(owner: PublicKey, tld: Tld, label: string, entries: [string, string][]) {
      const name = p.name(tld, label);
      const w = new W().u8(Ix.SetRecords).u32(entries.length);
      entries.forEach(([k, v]) => w.str(k).str(v));
      return ix([m(owner, true, false), m(name, false, false), m(p.records(name))], w.done());
    },
    setPrimary(owner: PublicKey, tld: Tld | null, label: string | null) {
      const w = new W().u8(Ix.SetPrimary);
      if (tld && label) w.u8(1).u8(TLD_INDEX[tld]).str(label); else w.u8(0);
      return ix([m(owner, true), m(p.reverse(owner))], w.done());
    },
    transfer(owner: PublicKey, tld: Tld, label: string, to: PublicKey) {
      return ix([m(owner, true, false), m(p.name(tld, label))], new W().u8(Ix.Transfer).key(to).done());
    },
    setManager(owner: PublicKey, tld: Tld, label: string, manager: PublicKey) {
      return ix([m(owner, true, false), m(p.name(tld, label))], new W().u8(Ix.SetManager).key(manager).done());
    },
    setAutoRenew(owner: PublicKey, tld: Tld, label: string, on: boolean) {
      return ix([m(owner, true), m(p.name(tld, label))], new W().u8(Ix.SetAutoRenew).bool(on).done());
    },
    verifySocial(owner: PublicKey, tld: Tld, label: string, kind: "x" | "github" | "url") {
      const name = p.name(tld, label);
      return ix([m(owner, true), m(name, false, false), m(p.records(name))],
        new W().u8(Ix.VerifySocial).u8(["x", "github", "url"].indexOf(kind)).done());
    },
    createSubname(owner: PublicKey, tld: Tld, label: string, sub: string, subOwner: PublicKey) {
      const name = p.name(tld, label);
      return ix([m(owner, true), m(name, false, false), m(p.sub(name, sub))],
        new W().u8(Ix.CreateSubname).str(sub).key(subOwner).done());
    },
    removeSubname(owner: PublicKey, tld: Tld, label: string, sub: string) {
      const name = p.name(tld, label);
      return ix([m(owner, true), m(name, false, false), m(p.sub(name, sub))],
        new W().u8(Ix.RemoveSubname).str(sub).done());
    },
  };
}

/** Wraps instructions in a transaction ready for the wallet to sign. */
export async function buildTransaction(payer: PublicKey, instructions: Instruction[]) {
  const client = createRialoClient(clientConfig());
  const prefix = await client.getConfigHashPrefix();
  return TransactionBuilder.create()
    .setPayer(payer)
    .setValidFrom(BigInt(Date.now()))
    .setConfigHashPrefix(prefix)
    .addInstructions(instructions)
    .build();
}

/** Seals a label so it can't be read from the pending transaction. */
export async function sealLabel(owner: PublicKey, label: string): Promise<Uint8Array> {
  const client = createRialoClient(clientConfig());
  const key = await client.getSecretSharingPubkey();
  return encryptForRex(new TextEncoder().encode(label), owner.toBytes(), key).toBorsh();
}
