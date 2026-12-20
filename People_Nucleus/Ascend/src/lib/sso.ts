import "server-only";

/**
 * Single sign-on hand-off from Nucleus (People Nucleus).
 *
 * The Nucleus hub mints a short-lived JWT (HS256) carrying the signed-in
 * person's identity and opens `/sso?t=<token>`. We verify it here — signed with
 * the secret we share only with Nucleus, issued by Nucleus, meant for Ascend,
 * not expired — and trust only what the token says, never anything on the URL.
 *
 * Verification uses Web Crypto (HMAC-SHA256) alone, the same primitive the
 * session layer uses (`auth.ts`), so there is no JWT dependency to add.
 *
 * Disabled until ASCEND_SSO_SECRET is set (must equal the value Nucleus signs
 * with). While disabled, nothing is trusted and the hand-off simply falls back
 * to the normal sign-in.
 */

export interface NucleusIdentity {
  email: string;
  name: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const fromBase64Url = (value: string) => {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

function secret(): string | null {
  const value = (process.env.ASCEND_SSO_SECRET || "").trim();
  // Short secrets are rejected rather than used — a weak shared secret is the
  // whole of this hand-off's security.
  return value.length >= 16 ? value : null;
}

/** True when the hand-off is configured (the shared secret is set). */
export function ssoEnabled(): boolean {
  return secret() !== null;
}

/**
 * The identity behind a Nucleus hand-off token, or null when the token is
 * missing, malformed, not from Nucleus, not for Ascend, expired, or the
 * signature doesn't match. The caller maps the email to an Ascend account.
 */
export async function verifyNucleusSso(token: string | undefined): Promise<NucleusIdentity | null> {
  const s = secret();
  if (!s || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(s),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(signatureB64),
      encoder.encode(`${headerB64}.${payloadB64}`),
    );
    if (!valid) return null;

    const header = JSON.parse(decoder.decode(fromBase64Url(headerB64))) as { alg?: string };
    if (header.alg !== "HS256") return null;

    const payload = JSON.parse(decoder.decode(fromBase64Url(payloadB64))) as {
      email?: string;
      name?: string;
      iss?: string;
      aud?: string;
      iat?: number;
      exp?: number;
    };
    if (payload.iss !== "nucleus" || payload.aud !== "ascend") return null;

    const now = Math.floor(Date.now() / 1000);
    // 30s clock tolerance each way; the token lives ~60s.
    if (typeof payload.exp !== "number" || payload.exp < now - 30) return null;
    if (typeof payload.iat === "number" && payload.iat > now + 30) return null;

    const email = String(payload.email || "").trim().toLowerCase();
    if (!email.includes("@")) return null;
    return { email, name: String(payload.name || "") };
  } catch {
    return null;
  }
}
