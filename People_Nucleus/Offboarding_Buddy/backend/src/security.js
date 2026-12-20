const crypto = require("crypto");

/* Hardening shared by every route: response headers, who may call the API from
   another site, per-user request limits, and the address used in email links.
   Added after the VAPT pre-check (Nov 2026). */

const GENERIC_ERROR = "Something went wrong on the server. Please try again.";

/** Headers for API responses (nginx adds the same, and the page's CSP, for the site). */
function securityHeaders(req, res, next) {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Cache-Control": "no-store"
  });
  next();
}

/* The site and its API share one address (nginx forwards /api, Vite proxies it
   locally), so browsers never need cross-origin access. CORS_ORIGINS lists the
   exceptions, e.g. a frontend served from another address. */
function corsPolicy() {
  const allowed = String(process.env.CORS_ORIGINS || "")
    .split(",")
    .map(s => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return (req, res, next) => {
    const origin = req.get("origin");
    if (origin && allowed.includes(origin)) {
      res.set({
        "Access-Control-Allow-Origin": origin,
        Vary: "Origin",
        "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS"
      });
      if (req.method === "OPTIONS") return res.sendStatus(204);
    }
    next();
  };
}

/* The console's address for links in emails. CONSOLE_URL when it is set (always,
   in production); otherwise the caller's Origin only when it is this same site, so
   a forged Origin header can never put another site's link in a JazzWorld email. */
function consoleOrigin(req) {
  const fixed = String(process.env.CONSOLE_URL || "").trim().replace(/\/+$/, "");
  if (fixed) return fixed;
  const origin = req && typeof req.get === "function" ? req.get("origin") : null;
  if (!origin) return null;
  try {
    const u = new URL(origin);
    const host = req.get("x-forwarded-host") || req.get("host");
    if (u.host === host) return u.origin;
    // local development: the Vite dev server proxies to the API on another port
    if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(u.hostname)) return u.origin;
  } catch (e) {
    // not a URL
  }
  return null;
}

/* A small in-memory limiter (one API pod). Keys are per user or per interview,
   never per IP: behind the router every employee shares the proxy's address. */
function rateLimit({ name, windowMs, max, key }) {
  const hits = new Map();
  setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [k, times] of hits) {
      const kept = times.filter(t => t > cutoff);
      if (kept.length) hits.set(k, kept);
      else hits.delete(k);
    }
  }, windowMs).unref();
  return (req, res, next) => {
    const k = key(req);
    if (!k) return next();
    const now = Date.now();
    const times = (hits.get(k) || []).filter(t => t > now - windowMs);
    if (times.length >= max) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((times[0] + windowMs - now) / 1000))));
      console.warn(`rate limit ${name}: ${String(k).slice(0, 24)} reached ${max} per ${windowMs / 1000}s`);
      return res.status(429).json({ error: "Too many requests. Please wait a moment and try again." });
    }
    times.push(now);
    hits.set(k, times);
    next();
  };
}

// who is calling: a hash of their sign-in token (admin session, interview or Microsoft)
const caller = req => {
  const auth = req.headers.authorization || "";
  return auth.startsWith("Bearer ") ? crypto.createHash("sha256").update(auth.slice(7).trim()).digest("hex").slice(0, 32) : null;
};
const perInterview = req => (req.params && req.params.id) || caller(req);
const everyone = () => "all";

/* Generous for a person, tight for a script. An interview answer takes a minute or
   more to give, so 12 a minute is far above real use. */
const limits = {
  start: rateLimit({ name: "interview start", windowMs: 60e3, max: 10, key: caller }),
  answer: rateLimit({ name: "interview answer", windowMs: 60e3, max: 12, key: perInterview }),
  transcribe: rateLimit({ name: "speech-to-text", windowMs: 60e3, max: 20, key: caller }),
  complete: rateLimit({ name: "interview finish", windowMs: 60e3, max: 6, key: perInterview }),
  avatar: rateLimit({ name: "avatar token", windowMs: 60e3, max: 10, key: caller }),
  adminCode: rateLimit({ name: "sign-in code (all addresses)", windowMs: 60e3, max: 30, key: everyone }),
  adminVerify: rateLimit({ name: "sign-in verify (all addresses)", windowMs: 60e3, max: 60, key: everyone }),
  consoleAi: rateLimit({ name: "console AI", windowMs: 60e3, max: 20, key: caller }),
  console: rateLimit({ name: "console", windowMs: 60e3, max: 300, key: caller })
};

// Longest answer kept from one turn: roughly ten minutes of speech.
const MAX_ANSWER_CHARS = 8000;

/** Malformed JSON and oversized bodies: a short JSON answer, never a stack trace. */
function bodyErrors(err, req, res, next) {
  if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "The request body isn't valid JSON." });
  if (err && err.type === "entity.too.large") return res.status(413).json({ error: "The request is too large." });
  if (err) {
    console.error("unhandled error", err);
    return res.status(err.status && err.status < 500 ? err.status : 500).json({ error: GENERIC_ERROR });
  }
  next();
}

module.exports = { securityHeaders, corsPolicy, consoleOrigin, rateLimit, limits, MAX_ANSWER_CHARS, bodyErrors, GENERIC_ERROR };
