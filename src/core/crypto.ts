import { ed25519 } from "@noble/curves/ed25519.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) + BigInt(b);
  let out = "";
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b === 0) out = "1" + out; else break; }
  return out;
}

export function fromBase58(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error("Invalid base58");
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of s) { if (c === "1") bytes.unshift(0); else break; }
  return new Uint8Array(bytes);
}

export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
export const randomAddress = () => base58(randomBytes(32));
export const randomSig = () => base58(randomBytes(64));
export const randomId = () => base58(randomBytes(9));

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
export const hashKey = (key: string) => hex(sha256(new TextEncoder().encode(key)));
export const newApiKey = () => "halo_sk_" + base58(randomBytes(24));

/** What a second sign in signs to prove it agrees to join an account. */
export function linkMessage(owner: string, other: string, ts: number): string {
  return `Halo link\nowner: ${owner}\nthis: ${other}\nat: ${ts}`;
}

/** The exact text a wallet signs for every write. Same builder on both sides. */
export function txMessage(op: string, args: unknown, ts: number): string {
  return `Halo transaction\nop: ${op}\nts: ${ts}\nargs: ${JSON.stringify(args)}`;
}

const fromHex = (h: string) => new Uint8Array((h.replace(/^0x/, "").match(/../g) ?? []).map((b) => parseInt(b, 16)));
export const isEvm = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a);
/** Accounts are case sensitive base58 (Rialo, Solana) or lowercase 0x hex (EVM). */
export const normAccount = (a: string) => (isEvm(a) ? a.toLowerCase() : a);

/** EIP-191 personal_sign recovery: returns the lowercase 0x address that signed. */
export function recoverEvm(message: string, signatureHex: string): string | null {
  try {
    const sig = fromHex(signatureHex);
    if (sig.length !== 65) return null;
    const msg = new TextEncoder().encode(message);
    const hash = keccak_256(new Uint8Array([...new TextEncoder().encode(`\x19Ethereum Signed Message:\n${msg.length}`), ...msg]));
    const v = sig[64] >= 27 ? sig[64] - 27 : sig[64];
    const rec = new Uint8Array(65); rec[0] = v; rec.set(sig.slice(0, 64), 1);
    const pub = secp256k1.Point.fromBytes(secp256k1.recoverPublicKey(rec, hash, { prehash: false })).toBytes(false);
    return "0x" + [...keccak_256(pub.slice(1)).slice(12)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

/** ed25519 for Rialo and Solana wallets, secp256k1 personal_sign for EVM wallets. */
export function verifySignature(address: string, message: string, signature: string): boolean {
  if (isEvm(address)) return recoverEvm(message, signature) === address.toLowerCase();
  try {
    return ed25519.verify(fromBase58(signature), new TextEncoder().encode(message), fromBase58(address));
  } catch {
    return false;
  }
}

/** Demo wallets keep a real ed25519 key in the browser so the server can verify them. */
export function demoKeypair(secretB58?: string) {
  const secret = secretB58 ? fromBase58(secretB58) : ed25519.utils.randomSecretKey();
  const pub = ed25519.getPublicKey(secret);
  return {
    address: base58(pub),
    secret: base58(secret),
    sign: (msg: string) => base58(ed25519.sign(new TextEncoder().encode(msg), secret)),
  };
}
