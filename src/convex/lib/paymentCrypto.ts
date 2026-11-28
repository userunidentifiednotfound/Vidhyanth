/**
 * Phase 16 — authenticated encryption for payment gateway credentials.
 *
 * Razorpay key secrets and webhook secrets must never be stored or returned in
 * plaintext. They are sealed with AES-256-GCM under a per-tenant key derived
 * (HKDF-SHA256) from a single deployment master key.
 *
 * Master key: the Convex deployment environment variable
 * `PAYMENT_CREDENTIALS_MASTER_KEY`, provided as base64-encoded 32 random bytes
 * (or 64 hex characters). It is read only inside Convex functions and is never
 * bundled into the browser. If it is absent, every credential operation fails
 * closed with `PAYMENT_CRYPTO_UNCONFIGURED` — there is no plaintext fallback.
 *
 * Envelopes are bound to the tenant scope (`platform` or `school:<id>`), so a
 * ciphertext copied onto another tenant's row cannot be decrypted there.
 *
 * Rotation: replacing `PAYMENT_CREDENTIALS_MASTER_KEY` changes the key
 * fingerprint, and stored rows continue to report that they were sealed with
 * the old key until re-saved. Rotating the master key therefore requires
 * re-entering each gateway secret (documented in PAYMENT_SECURITY_CHECKLIST.md).
 */
import { appError } from "./errors";

const MASTER_KEY_ENV = "PAYMENT_CREDENTIALS_MASTER_KEY";
const ENVELOPE_VERSION = 1;
const HKDF_SALT = "vidhyanth.payments.hkdf.v1";
const HKDF_INFO_PREFIX = "vidhyanth.payments.tenant.v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

export const PAYMENT_CRYPTO_UNCONFIGURED = "PAYMENT_CRYPTO_UNCONFIGURED";

export interface PaymentCryptoStatus {
  configured: boolean;
  fingerprint: string | null;
  message: string;
}

interface MasterKey {
  bytes: Uint8Array;
  fingerprint: string;
}

interface SecretEnvelope {
  v: number;
  alg: "A256GCM";
  iv: string;
  data: string;
  fp: string;
  scope: string;
}

/* -------------------------------------------------------------------------- */
/* Encoding                                                                    */
/* -------------------------------------------------------------------------- */

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]!);
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function hexToBytes(value: string): Uint8Array | null {
  if (!/^[0-9a-fA-F]+$/.test(value) || value.length % 2 !== 0) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < bytes.length; index += 1) {
    out += bytes[index]!.toString(16).padStart(2, "0");
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Master key                                                                  */
/* -------------------------------------------------------------------------- */

function readMasterKey(): MasterKey | null {
  const raw = (process.env[MASTER_KEY_ENV] ?? "").trim();
  if (!raw) return null;
  const bytes =
    raw.length === KEY_BYTES * 2 ? hexToBytes(raw) : base64ToBytes(raw);
  if (!bytes || bytes.length !== KEY_BYTES) return null;
  // Stable, one-way identifier so stored rows can report which key sealed them.
  const fingerprint = bytesToHex(bytes.slice(0, 8));
  return { bytes, fingerprint };
}

/** Safe to expose in admin UI: reports whether, not what, the key is. */
export function paymentCryptoStatus(): PaymentCryptoStatus {
  const raw = (process.env[MASTER_KEY_ENV] ?? "").trim();
  const master = readMasterKey();
  if (master) {
    return {
      configured: true,
      fingerprint: master.fingerprint,
      message:
        "Credential encryption is configured on this deployment. Enter the gateway credentials in the Vidhyanth platform configuration.",
    };
  }
  return {
    configured: false,
    fingerprint: null,
    message: raw
      ? `${MASTER_KEY_ENV} is set but is not a 32-byte base64 or 64-character hex key, so credentials cannot be sealed.`
      : `${MASTER_KEY_ENV} is not set on this Convex deployment. Credential storage is disabled until an operator provisions it (32 random bytes, base64). No plaintext fallback exists.`,
  };
}

function requireMasterKey(): MasterKey {
  const master = readMasterKey();
  if (!master) {
    throw appError(
      PAYMENT_CRYPTO_UNCONFIGURED,
      paymentCryptoStatus().message,
    );
  }
  return master;
}

/* -------------------------------------------------------------------------- */
/* Derivation                                                                  */
/* -------------------------------------------------------------------------- */

async function deriveTenantKey(
  master: Uint8Array,
  scopeKey: string,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    "raw",
    master as BufferSource,
    "HKDF",
    false,
    ["deriveKey"],
  );
  return await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(HKDF_SALT),
      info: new TextEncoder().encode(`${HKDF_INFO_PREFIX}:${scopeKey}`),
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/* -------------------------------------------------------------------------- */
/* Seal / open                                                                 */
/* -------------------------------------------------------------------------- */

export interface SealedSecret {
  cipher: string;
  fingerprint: string;
}

export async function sealSecret(
  scopeKey: string,
  plaintext: string,
): Promise<SealedSecret> {
  if (!plaintext) {
    throw appError("VALIDATION", "A credential value is required.");
  }
  const master = requireMasterKey();
  const key = await deriveTenantKey(master.bytes, scopeKey);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintext) as BufferSource,
  );
  const envelope: SecretEnvelope = {
    v: ENVELOPE_VERSION,
    alg: "A256GCM",
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(ciphertext)),
    fp: master.fingerprint,
    scope: scopeKey,
  };
  return { cipher: JSON.stringify(envelope), fingerprint: master.fingerprint };
}

export async function openSecret(
  scopeKey: string,
  cipher: string,
): Promise<string> {
  const master = requireMasterKey();
  let envelope: SecretEnvelope;
  try {
    envelope = JSON.parse(cipher) as SecretEnvelope;
  } catch {
    throw appError("PAYMENT_CREDENTIAL_INVALID", "Stored credentials are unreadable.");
  }
  if (
    envelope?.alg !== "A256GCM" ||
    envelope.v !== ENVELOPE_VERSION ||
    envelope.scope !== scopeKey
  ) {
    throw appError(
      "PAYMENT_CREDENTIAL_INVALID",
      "Stored credentials do not belong to this configuration.",
    );
  }
  const iv = base64ToBytes(envelope.iv);
  const data = base64ToBytes(envelope.data);
  if (!iv || !data) {
    throw appError("PAYMENT_CREDENTIAL_INVALID", "Stored credentials are unreadable.");
  }
  const key = await deriveTenantKey(master.bytes, scopeKey);
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      data as BufferSource,
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw appError(
      "PAYMENT_CREDENTIAL_INVALID",
      "Stored credentials could not be decrypted. Re-save the gateway credentials.",
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Hashing and signatures                                                      */
/* -------------------------------------------------------------------------- */

export async function sha256Hex(payload: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(payload) as BufferSource,
  );
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(
  secret: string,
  payload: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload) as BufferSource,
  );
  return bytesToHex(new Uint8Array(signature));
}

/** Constant-time comparison of two hex digests. */
export function signatureMatches(expected: string, received: string): boolean {
  if (typeof received !== "string" || expected.length !== received.length) {
    return false;
  }
  let mismatch = 0;
  for (let index = 0; index < expected.length; index += 1) {
    mismatch |= expected.charCodeAt(index) ^ received.charCodeAt(index);
  }
  return mismatch === 0;
}

/** Razorpay `X-Razorpay-Signature` over the raw request body. */
export async function verifyRazorpayWebhookSignature(
  webhookSecret: string,
  rawBody: string,
  signature: string,
): Promise<boolean> {
  const expected = await hmacSha256Hex(webhookSecret, rawBody);
  return signatureMatches(expected, signature.trim().toLowerCase());
}

/** Razorpay checkout handler signature over `${orderId}|${paymentId}`. */
export async function verifyRazorpayPaymentSignature(
  keySecret: string,
  orderId: string,
  paymentId: string,
  signature: string,
): Promise<boolean> {
  const expected = await hmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
  return signatureMatches(expected, signature.trim().toLowerCase());
}

/** Opaque scope key used for both encryption binding and row scoping. */
export function schoolScopeKey(schoolId: string): string {
  return `school:${schoolId}`;
}

export const PLATFORM_SCOPE_KEY = "platform";
