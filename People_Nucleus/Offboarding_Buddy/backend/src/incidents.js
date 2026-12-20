const prisma = require("./db");
const outbox = require("./outbox");

/* Disclosures made in an interview (harassment, ethics, safety...). They belong to
   Employee Relations: the messages are marked er_only, an Incident holds them, and
   ER is emailed the same day. The HR record only ever says that something was
   routed (access.js DISCLOSURE_NOTE).

   ER recipients: ER_EMAILS (comma-separated) plus every console user with the
   role "er". */

const normEmail = s => String(s || "").trim().toLowerCase();

async function erRecipients() {
  const fromEnv = String(process.env.ER_EMAILS || "")
    .split(/[\s,;]+/)
    .map(normEmail)
    .filter(Boolean);
  const { DISCLOSURE_ACCESS, BUILT_IN } = require("./access");
  // for now (DISCLOSURE_ACCESS=console) Group P&O is told too, while there's no ER contact
  const roles = DISCLOSURE_ACCESS === "console" ? ["er", "group_po"] : ["er"];
  const users = await prisma.consoleUser.findMany({ where: { role: { in: roles } }, select: { email: true } }).catch(() => []);
  const builtIn = DISCLOSURE_ACCESS === "console" ? [...BUILT_IN] : [];
  return [...new Set([...fromEnv, ...users.map(u => u.email), ...builtIn])];
}

/* Adds messages to the interview's open incident, or opens one (and emails ER) the
   first time. `consoleOrigin` is the site the employee used, for the link. */
async function recordDisclosure({ interviewId, type, summary, messageIds, consoleOrigin, interviewDate }) {
  const existing = await prisma.incident.findFirst({ where: { interviewId, status: { not: "closed" } }, orderBy: { createdAt: "asc" } });
  if (existing) {
    const ids = [...new Set([...(existing.messageIds || []), ...messageIds])];
    if (ids.length !== (existing.messageIds || []).length) {
      await prisma.incident.update({ where: { id: existing.id }, data: { messageIds: ids } });
    }
    return existing;
  }
  const incident = await prisma.incident.create({
    data: { interviewId, type: type || "unclassified", summary: summary || "Disclosure made during the interview", messageIds }
  });
  const to = await erRecipients();
  if (!to.length) console.warn(`incident ${incident.id.slice(0, 8)}: no Employee Relations recipients (set ER_EMAILS or add an "er" user)`);
  const consoleUrl = /^https?:\/\/[^/\s]+$/.test(consoleOrigin || "") ? `${consoleOrigin}/admin` : null;
  const sent = await outbox.enqueue("incident", to, { incidentId: incident.id, type: incident.type, interviewDate, consoleUrl });
  await prisma.incident.update({ where: { id: incident.id }, data: { emailedTo: to, emailedAt: sent ? new Date() : null } }).catch(() => {});
  console.log(`incident ${incident.id.slice(0, 8)} opened for interview ${interviewId.slice(0, 8)} (${incident.type}), ER notified: ${to.length}`);
  return incident;
}

module.exports = { erRecipients, recordDisclosure };
