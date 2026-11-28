import { sha256 } from "@oslojs/crypto/sha2";
import { appError } from "./errors";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function assertValidEmail(value: unknown): string {
  const email = normalizeEmail(value);
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw appError("VALIDATION", "Enter a valid email address.");
  }
  return email;
}

/**
 * Password policy for new and reset passwords. Existing passwords are not
 * affected. Convex Auth hashes with Scrypt (memory-hard, salaried per hash).
 */
export function assertValidPassword(value: unknown): string {
  if (typeof value !== "string") {
    throw appError("VALIDATION", "Enter a password.");
  }
  if (value.length < 10) {
    throw appError("VALIDATION", "Use at least 10 characters.");
  }
  if (value.length > 200) {
    throw appError("VALIDATION", "Use 200 characters or fewer.");
  }
  if (!/[a-zA-Z]/.test(value) || !/[0-9]/.test(value)) {
    throw appError("VALIDATION", "Include at least one letter and one number.");
  }
  return value;
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

/** 32 bytes of CSPRNG entropy as a URL-safe hex token. */
export function generateToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

/** Only token hashes are stored, so a database read cannot mint a session. */
export function hashToken(token: string): string {
  return toHex(sha256(new TextEncoder().encode(token)));
}

export function hashIdentifier(value: string): string {
  return hashToken(value.trim().toLowerCase());
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "•••";
  const visible = local.slice(0, 1);
  return `${visible}${"•".repeat(Math.max(2, Math.min(6, local.length - 1)))}@${domain}`;
}

export function newCorrelationId(): string {
  return generateToken().slice(0, 24);
}

export function slugify(value: string, fallback = "school"): string {
  const slug = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || fallback;
}

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
