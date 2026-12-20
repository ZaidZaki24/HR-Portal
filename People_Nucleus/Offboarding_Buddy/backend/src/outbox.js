const prisma = require("./db");
const mailer = require("./mailer");

/* Email that must not be lost (today: a disclosure notice to Employee Relations).
   Each message is written to the Outbox table first and sent straight away; if the
   mail server is down, startOutbox()'s loop retries it until it goes out. Messages
   never carry interview text, only what's needed to open the console; the one
   exception is consented_line, the exact line a leaver chose to share with their
   manager. */

const RETRY_EVERY_MS = 60 * 1000;
const MAX_ATTEMPTS = 20;

const SENDERS = {
  incident: (to, p) => mailer.sendIncidentNotice(to, p),
  alert: (to, p) => mailer.sendAlertNotice(to, p),
  record_link: (to, p) => mailer.sendRecordLink(to, p),
  consented_line: (to, p) => mailer.sendConsentedLine(to, p)
};

async function deliver(row) {
  const send = SENDERS[row.kind];
  if (!send) throw new Error(`no sender for outbox kind "${row.kind}"`);
  if (!row.to.length) throw new Error("no recipients configured");
  await send(row.to, row.payload);
}

async function attempt(row) {
  try {
    await deliver(row);
    await prisma.outbox.update({ where: { id: row.id }, data: { sentAt: new Date(), attempts: { increment: 1 }, lastError: null } });
    return true;
  } catch (e) {
    await prisma.outbox
      .update({ where: { id: row.id }, data: { attempts: { increment: 1 }, lastError: String(e.message || e).slice(0, 500) } })
      .catch(() => {});
    console.error(`outbox ${row.kind} ${row.id.slice(0, 8)} not sent: ${e.message}`);
    return false;
  }
}

/** Queue an email and try it at once. Resolves to the row; never throws. */
async function enqueue(kind, to, payload) {
  try {
    const row = await prisma.outbox.create({ data: { kind, to, payload } });
    await attempt(row);
    return row;
  } catch (e) {
    console.error(`outbox ${kind} could not be queued: ${e.message}`);
    return null;
  }
}

async function retryPending() {
  const rows = await prisma.outbox.findMany({
    where: { sentAt: null, attempts: { lt: MAX_ATTEMPTS } },
    orderBy: { createdAt: "asc" },
    take: 20
  });
  for (const row of rows) await attempt(row);
}

let timer = null;
function startOutbox() {
  if (timer) return;
  timer = setInterval(() => retryPending().catch(e => console.error("outbox retry failed", e.message)), RETRY_EVERY_MS);
  timer.unref();
}

module.exports = { enqueue, retryPending, startOutbox };
