/**
 * Session handling.
 *
 * Implemented with Web Crypto only, so the exact same code verifies a session
 * in middleware (Edge runtime) and in route handlers (Node runtime). Password
 * hashing lives in `passwords.ts` because scrypt is Node-only and is never
 * needed at the edge.
 */

export type UserRole = "admin" | "learner";

export interface SessionPayload {
  /** User id */
  sub: string;
  role: UserRole;
  name: string;
  /** Expiry, seconds since epoch */
  exp: number;
}

export const SESSION_COOKIE = "ascend_session";
const SESSION_DAYS = 7;

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (value && value.length >= 16) return value;
  // A fixed development secret keeps local sign-in working out of the box.
  // Set AUTH_SECRET before exposing this to anyone else.
  return "ascend-development-secret-do-not-use-in-production";
}

const encoder = new TextEncoder();

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const fromBase64Url = (value: string) => {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

async function key(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signSession(
  payload: Omit<SessionPayload, "exp"> & { exp?: number },
): Promise<string> {
  const full: SessionPayload = {
    ...payload,
    exp: payload.exp ?? Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400,
  };
  const body = toBase64Url(encoder.encode(JSON.stringify(full)));
  const signature = await crypto.subtle.sign("HMAC", await key(), encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifySession(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await key(),
      fromBase64Url(signature),
      encoder.encode(body),
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as SessionPayload;
    if (typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_DAYS * 86400,
  // Secure is set by the platform in production; locally the app is served over
  // http, where a Secure cookie would simply be dropped. A demo box served over
  // plain http (no TLS terminator in front) can set INSECURE_COOKIES=true so the
  // cookie survives — never set that on a real HTTPS deployment.
  secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "true",
};
