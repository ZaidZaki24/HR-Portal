const prisma = require("./db");
const tokens = require("./tokens");
const revocation = require("./revocation");
const sessions = require("./sessions");

/* Who may see what in the console. Every admin route, aggregate and (later) Ask
   Jazzmin tool goes through this file, so the rules live in one place:

     group_po  Group People & Organisation: every interview, and Access management.
               The addresses in ADMIN_EMAILS are built-in group_po and can't be
               removed from the console.
     hrbp      HR business partner: only interviews of the entities in entityCodes.
               Interviews not yet matched to an HR record have no entity, so only
               group_po sees them.
     er        Employee Relations: disclosures (Incident) only, no HR record.

   Disclosures (harassment, ethics, safety...) never reach group_po or hrbp: their
   messages are stored with visibility "er_only" and stripped by redactTranscript,
   and flagReason is replaced by a neutral line (DISCLOSURE_NOTE). */

const ROLES = ["group_po", "hrbp", "er"];
const ROLE_LABELS = { group_po: "Group P&O", hrbp: "HRBP", er: "Employee Relations" };
const DISCLOSURE_NOTE = "A disclosure was routed to Employee Relations";

/* Who may read disclosures (the Incidents tab, and the email when one is made):
     er       Employee Relations only (Tazeen's design; the default)
     console  for now, until Employee Relations is set up: Employee Relations plus
              everyone with HR console access (an HRBP for their own entities)
   Either way the exit record itself never shows a disclosure. */
const DISCLOSURE_ACCESS = String(process.env.DISCLOSURE_ACCESS || "er").trim().toLowerCase() === "console" ? "console" : "er";

// a stray full stop or space at the end ("name@jazz.com.pk.") is a typing slip, not a different address
const normEmail = s => String(s || "").trim().toLowerCase().replace(/[.\s]+$/, "");

/* A tight, named allowlist: specific people who may read disclosures without being
   given the Employee Relations role (which would hide the HR dashboard from them)
   and without opening disclosures to the whole console (DISCLOSURE_ACCESS=console,
   which the security assessment flagged). Scoped to exactly the addresses in
   DISCLOSURE_EMAILS — each one gets a Disclosures tab and can read Incident content;
   everyone else is unaffected. Empty by default, so this changes nothing until set. */
const DISCLOSURE_EMAILS = new Set(
  String(process.env.DISCLOSURE_EMAILS || "")
    .split(/[\s,;]+/)
    .map(normEmail)
    .filter(Boolean)
);

const canSeeDisclosures = user =>
  Boolean(user) &&
  (user.role === "er" || DISCLOSURE_EMAILS.has(user.email) || (DISCLOSURE_ACCESS === "console" && ["group_po", "hrbp"].includes(user.role)));
const DISCLOSURE_LINE = DISCLOSURE_ACCESS === "console" ? "A disclosure was recorded; it is under Incidents" : DISCLOSURE_NOTE;
const BUILT_IN = new Set(
  String(process.env.ADMIN_EMAILS || "")
    .split(/[\s,;]+/)
    .map(normEmail)
    .filter(Boolean)
);
if (!BUILT_IN.size) {
  throw new Error("ADMIN_EMAILS must list the HR admins' work email addresses, comma-separated");
}
const DOMAINS = String(process.env.ADMIN_EMAIL_DOMAINS || "jazz.com.pk")
  .split(/[\s,;]+/)
  .map(d => d.trim().toLowerCase().replace(/^@/, ""))
  .filter(Boolean);
const onAllowedDomain = email => DOMAINS.some(d => email.endsWith(`@${d}`));

// Entity codes are short upper-case keys, e.g. JAZZCASH, JAZZ_MOBILE
const normEntity = s => String(s || "").trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "");

// "alyan.naqvi@jazz.com.pk" -> "Alyan Naqvi", for the account menu
function nameFromEmail(email) {
  return email
    .split("@")[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map(w => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** The console user behind an email, or null if they have no access. */
async function consoleUser(email) {
  email = normEmail(email);
  if (!email) return null;
  if (BUILT_IN.has(email)) return { email, role: "group_po", entityCodes: [], builtIn: true };
  const row = await prisma.consoleUser.findUnique({ where: { email } });
  if (!row || !ROLES.includes(row.role)) return null;
  return { email, role: row.role, entityCodes: row.entityCodes || [], builtIn: false };
}

/* Checked on every request, so a removed or re-roled person is affected on their
   next click, not when their session ends. */
function requireConsole(...roles) {
  return async (req, res, next) => {
    const session = tokens.read("admin", tokens.bearer(req));
    let user = null;
    try {
      // a token that was signed out is refused until it would have expired anyway
      if (session && (await revocation.isRevoked(session.jti))) return res.status(401).json({ error: "unauthorized" });
      // a session idle past the inactivity window is expired on the server
      if (session && !(await sessions.active(session))) return res.status(401).json({ error: "session expired" });
      user = session && (await consoleUser(session.email));
    } catch (e) {
      console.error("console access check failed", e);
      return res.status(503).json({ error: "could not check the sign-in right now" });
    }
    if (!user) return res.status(401).json({ error: "unauthorized" });
    if (roles.length && !roles.includes(user.role)) return res.status(403).json({ error: "not available for your role" });
    req.session = session; // this token's own claims (jti, exp), for signing out
    req.user = user;
    req.admin = { email: user.email, name: nameFromEmail(user.email), role: user.role, roleLabel: ROLE_LABELS[user.role], entityCodes: user.entityCodes };
    console.log(`console ${user.email} (${user.role}) ${req.method} ${req.originalUrl}`);
    next();
  };
}

/* The interviews this user may see, as a Prisma filter. hrbp with no entities sees
   nothing; er sees no interviews at all (incidents only). */
function scopeWhere(user) {
  if (user.role === "group_po") return {};
  if (user.role === "hrbp") return { entityCode: { in: user.entityCodes.length ? user.entityCodes : ["__none__"] } };
  return { id: "__none__" };
}

function canView(user, interview) {
  if (!interview) return false;
  if (user.role === "group_po") return true;
  if (user.role === "hrbp") return Boolean(interview.entityCode) && user.entityCodes.includes(interview.entityCode);
  return false;
}

/* The exit record itself stays clean for everyone but Employee Relations — even for
   console users and the DISCLOSURE_EMAILS allowlist, who read disclosures in the
   dedicated Incidents/Disclosures view (the /incidents routes), never inline here. */

/** Messages HR may read: never a disclosure's messages. */
const redactTranscript = (user, messages) => (user.role === "er" ? messages : messages.filter(m => m.visibility !== "er_only"));

/** What HR sees about a flagged interview: that something was routed, never what. */
const flagLabel = (user, interview) => (!interview.isFlagged ? null : user.role === "er" ? interview.flagReason : DISCLOSURE_LINE);

/* Guards the disclosure (Incident) routes. Any signed-in console user passes the
   console check first; then only those canSeeDisclosures allows through — the ER
   role, the DISCLOSURE_EMAILS allowlist, or (in console mode) Group P&O / HRBP. */
function requireDisclosures(req, res, next) {
  requireConsole()(req, res, () => {
    if (!canSeeDisclosures(req.user)) return res.status(403).json({ error: "not available for your role" });
    next();
  });
}

/** Who did what. Best effort: a failed audit write never blocks the request. */
function audit(user, action, targetType = null, targetId = null, meta = null) {
  return prisma.auditLog
    .create({ data: { actorEmail: user.email, action, targetType, targetId, meta: meta || undefined } })
    .catch(e => console.error("audit write failed", e.message));
}

module.exports = {
  ROLES,
  ROLE_LABELS,
  DISCLOSURE_NOTE,
  DISCLOSURE_ACCESS,
  DISCLOSURE_EMAILS,
  DISCLOSURE_LINE,
  canSeeDisclosures,
  requireDisclosures,
  BUILT_IN,
  DOMAINS,
  normEmail,
  normEntity,
  nameFromEmail,
  onAllowedDomain,
  consoleUser,
  requireConsole,
  scopeWhere,
  canView,
  redactTranscript,
  flagLabel,
  audit
};
