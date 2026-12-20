const prisma = require("./db");

/* Jazzmin's bearer tokens are stateless: any replica verifies one with the
   shared secret and no session store (src/tokens.js). The cost is that signing
   out was only a client-side act — a token someone had already captured stayed
   usable until it expired on its own. This closes that gap. When a session is
   ended on purpose (POST /admin/logout), we record the token's jti until the
   moment it would have expired anyway, and requireConsole refuses it until then.
   The row is worthless once the token has expired, so we drop expired ones as we
   go. A short window remains valid between a token's own expiry and the purge,
   which is harmless: the token would be rejected by its exp regardless. */

/** End this token's session on the server: keep its jti until its own expiry. */
async function revoke(claims) {
  if (!claims || !claims.jti || !claims.exp) return;
  const expiresAt = new Date(claims.exp);
  await prisma.revokedToken.upsert({
    where: { jti: claims.jti },
    update: { expiresAt },
    create: { jti: claims.jti, expiresAt }
  });
  // keep the table to live sessions only; a failure here must not block sign-out
  prisma.revokedToken.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});
}

/** Was this token signed out? (false for tokens minted before jti existed.) */
async function isRevoked(jti) {
  if (!jti) return false;
  const row = await prisma.revokedToken.findUnique({ where: { jti }, select: { jti: true } });
  return Boolean(row);
}

module.exports = { revoke, isRevoked };
