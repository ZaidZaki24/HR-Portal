import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { secrets } from "./config";

/* ==================================================================== *
 * Sealing per-tenant connector credentials.
 *
 * Every client brings its own Coursera / Udemy / Pluralsight / LinkedIn
 * Learning keys. Those keys sit in `content_source.credentials_encrypted`
 * as bytea, sealed here, so a database dump — or a read through a bug in a
 * query that forgot its tenant scope — yields ciphertext rather than a
 * client's live API credentials.
 *
 * AES-256-GCM: authenticated, so tampering fails to open rather than
 * decrypting to garbage that some connector then sends to a vendor.
 *
 * Two details matter more than the cipher choice:
 *
 *   · The tenant id is bound in as additional authenticated data. Moving a
 *     sealed blob from one tenant's row to another's makes it undecryptable
 *     instead of usable — so a row-level mix-up cannot become credential
 *     theft between two of our clients.
 *
 *   · Each tenant gets a derived subkey rather than the raw SECRETS_KEY, so
 *     the master key is never used directly to encrypt anything.
 *
 * Envelope layout: [version:1][iv:12][tag:16][ciphertext:…]
 * ==================================================================== */

const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/**
 * SECRETS_KEY is 32 bytes, base64. Generate with:
 *   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */
function masterKey(): Buffer {
  const raw = Buffer.from(secrets.data(), "base64");
  if (raw.length !== KEY_BYTES) {
    throw new Error(
      `SECRETS_KEY must decode to ${KEY_BYTES} bytes, got ${raw.length}. ` +
        `Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
    );
  }
  return raw;
}

const derived = new Map<string, Buffer>();

function tenantKey(tenantId: string): Buffer {
  const cached = derived.get(tenantId);
  if (cached) return cached;

  // HKDF with the tenant id as info: one compromised subkey does not
  // give up the others, and the master key never touches a cipher.
  const key = Buffer.from(
    hkdfSync("sha256", masterKey(), Buffer.alloc(0), `ascend:content-source:${tenantId}`, KEY_BYTES),
  );
  derived.set(tenantId, key);
  return key;
}

/** Seals a credential blob for one tenant. Returns bytea-ready bytes. */
export function seal(plaintext: string, tenantId: string): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", tenantKey(tenantId), iv);
  // Binds the ciphertext to this tenant AND this envelope version.
  cipher.setAAD(Buffer.from(`${VERSION}:${tenantId}`, "utf8"));

  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
}

/**
 * Opens a sealed blob. Throws if the tenant does not match, the key has
 * changed, or the bytes were altered — all three are indistinguishable to
 * the caller by design.
 */
export function open(sealed: Buffer, tenantId: string): string {
  if (sealed.length < 1 + IV_BYTES + TAG_BYTES) {
    throw new Error("Sealed credential is truncated.");
  }
  const version = sealed[0];
  if (version !== VERSION) {
    throw new Error(
      `Sealed credential is envelope version ${version}, this build writes ${VERSION}. ` +
        `Re-seal the affected content_source rows before upgrading.`,
    );
  }

  const iv = sealed.subarray(1, 1 + IV_BYTES);
  const tag = sealed.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES);
  const body = sealed.subarray(1 + IV_BYTES + TAG_BYTES);

  const decipher = createDecipheriv("aes-256-gcm", tenantKey(tenantId), iv);
  decipher.setAAD(Buffer.from(`${VERSION}:${tenantId}`, "utf8"));
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    // The underlying error is "Unsupported state or unable to authenticate
    // data", which tells an operator nothing about which of the three
    // causes applies. Neither does this, deliberately — but it at least
    // names the row they need to look at.
    throw new Error(
      `Could not open a sealed credential for tenant ${tenantId}. The blob belongs to ` +
        `another tenant, SECRETS_KEY has changed, or the bytes were altered.`,
    );
  }
}

/** Convenience for connectors that store a JSON credential object. */
export function sealJSON(value: unknown, tenantId: string): Buffer {
  return seal(JSON.stringify(value), tenantId);
}

export function openJSON<T>(sealed: Buffer, tenantId: string): T {
  return JSON.parse(open(sealed, tenantId)) as T;
}

/**
 * Constant-time compare, for verifying a webhook signature or an HRIS shared
 * secret. `===` on secrets leaks their prefix through timing.
 */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * What an admin screen may show. Never render a decrypted key — the point
 * of sealing it is that nobody, including our own operators, reads it back.
 */
export function maskedHint(plaintext: string): string {
  if (plaintext.length <= 4) return "••••";
  return `••••${plaintext.slice(-4)}`;
}
