/**
 * Privy's Solana signing path calls Node's Buffer, which a browser bundle does not
 * have. Without this the sign promise rejects inside their code and our await never
 * settles, so checkout hangs on "waiting for your account to confirm".
 */
import { Buffer } from "buffer";

const g = globalThis as unknown as { Buffer?: unknown; global?: unknown; process?: { env: Record<string, string> } };
if (!g.Buffer) g.Buffer = Buffer;
if (!g.global) g.global = globalThis;
if (!g.process) g.process = { env: {} };
