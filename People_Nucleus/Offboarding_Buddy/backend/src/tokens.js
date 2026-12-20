const crypto = require("crypto");

/* Jazzmin's own sign-in tokens, "<payload>.<signature>", signed with
   ADMIN_TOKEN_SECRET. Two kinds that never stand in for each other:
     "admin"     an HR admin who entered the code we emailed them;
     "interview" one employee's one interview, issued when it starts.
   They can't be forged without the secret, expire on their own, and any replica
   can check them with no session store. */
const SECRET = process.env.ADMIN_TOKEN_SECRET;
if (!SECRET || SECRET.length < 32) {
  throw new Error(
    "ADMIN_TOKEN_SECRET must be set to a random string of at least 32 characters " +
      "(e.g. node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\")"
  );
}

function sign(payload) {
  return crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
}

function issue(kind, claims, ttlMs) {
  // jti identifies this one token, so a session can be ended on the server
  // (signing out) before it would expire on its own — see src/revocation.js.
  const payload = Buffer.from(JSON.stringify({ ...claims, kind, jti: crypto.randomUUID(), exp: Date.now() + ttlMs })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** The claims of a valid, unexpired token of this kind, or null. */
function read(kind, token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = Buffer.from(sign(parts[0]));
  const given = Buffer.from(parts[1]);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    return claims.kind === kind && claims.exp > Date.now() ? claims : null;
  } catch (e) {
    return null;
  }
}

function bearer(req) {
  const auth = req.headers.authorization || "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

/** Keyed hash for storing one-time codes: the database never holds a usable code. */
function digest(value) {
  return crypto.createHmac("sha256", SECRET).update(`code:${value}`).digest("hex");
}

// Hashing both sides first gives timingSafeEqual equal-length inputs.
function same(a, b) {
  const h = s => crypto.createHash("sha256").update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

module.exports = { issue, read, bearer, digest, same };
