const prisma = require("./db");

/* Admin console sessions, so the server can expire one, not just the browser.
   The bearer token already carries an 8-hour absolute expiry (src/tokens.js); this
   adds a server-enforced inactivity timeout on top. A session is opened when the
   token is issued (sign-in) and its last-seen time slides forward on each request;
   once it has been idle past the window, the server refuses the token even though it
   has not reached its absolute expiry. The row is kept until that absolute expiry
   (so an idle token keeps being refused) and purged after. */

const IDLE_MS = Number(process.env.ADMIN_IDLE_TIMEOUT_MS) || 60 * 60 * 1000; // 60 min of inactivity
const TOUCH_THROTTLE_MS = 60 * 1000; // slide last-seen at most once a minute, not every request

/** Record a session when an admin token is issued (sign-in). */
async function open(claims) {
  if (!claims || !claims.jti || !claims.exp) return;
  const now = new Date();
  await prisma.adminSession.upsert({
    where: { jti: claims.jti },
    update: { lastSeenAt: now, expiresAt: new Date(claims.exp), email: claims.email || null },
    create: { jti: claims.jti, email: claims.email || null, lastSeenAt: now, expiresAt: new Date(claims.exp) }
  });
}

/* Is this token's session still live? A token can only exist if it was issued at
   sign-in, which opens a session, so a missing row means a token from before this
   was deployed (or a test) — allowed, since its own 8h expiry still bounds it. A row
   that is past its absolute expiry, or idle beyond the window, is refused. */
async function active(claims) {
  if (!claims || !claims.jti) return true;
  const s = await prisma.adminSession.findUnique({ where: { jti: claims.jti } });
  if (!s) return true;
  const now = Date.now();
  if (s.expiresAt.getTime() <= now || now - s.lastSeenAt.getTime() > IDLE_MS) {
    // keep refusing an idle token until its absolute expiry; purge the dead ones then
    prisma.adminSession.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }).catch(() => {});
    return false;
  }
  if (now - s.lastSeenAt.getTime() > TOUCH_THROTTLE_MS) {
    await prisma.adminSession.update({ where: { jti: claims.jti }, data: { lastSeenAt: new Date(now) } }).catch(() => {});
  }
  return true;
}

/** End a session (sign-out). */
async function close(jti) {
  if (!jti) return;
  await prisma.adminSession.delete({ where: { jti } }).catch(() => {});
}

module.exports = { open, active, close, IDLE_MS };
