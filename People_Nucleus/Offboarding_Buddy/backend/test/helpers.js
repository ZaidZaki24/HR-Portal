/* Shared set-up for the backend tests (node --test). They run against a real
   Postgres database that they wipe between tests, so DATABASE_URL must name a
   database with "test" in it (e.g. jazzmin_test): the helper refuses anything else.

     DATABASE_URL=postgresql://jazzmin:local-only@127.0.0.1:5433/jazzmin_test npm test
*/
process.env.ADMIN_EMAILS = process.env.ADMIN_EMAILS || "po.builtin@jazz.com.pk";
process.env.ADMIN_TOKEN_SECRET = process.env.ADMIN_TOKEN_SECRET || "test-only-token-secret-0123456789abcdef0123";
process.env.EMPLOYEE_SIGN_IN = "off";
process.env.SKIP_SENTIMENT_MODEL = "true";
process.env.NODE_ENV = "test";
delete process.env.SMTP_HOST; // codes and notices go to the log, never to a mail server
process.env.ER_EMAILS = process.env.ER_EMAILS || "er.inbox@jazz.com.pk";
process.env.DIRECT_URL = process.env.DIRECT_URL || process.env.DATABASE_URL;

if (!/test/i.test(process.env.DATABASE_URL || "")) {
  throw new Error("Set DATABASE_URL to a test database (its name must contain 'test'); the tests wipe it.");
}

const prisma = require("../src/db");
const tokens = require("../src/tokens");
const { createApp } = require("../src/app");

let server = null;
let base = null;

async function start() {
  if (server) return base;
  const app = createApp();
  await new Promise(resolve => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
  return base;
}

async function stop() {
  if (server) await new Promise(resolve => server.close(resolve));
  server = null;
  await prisma.$disconnect();
}

// Order matters: children before parents.
async function wipe() {
  await prisma.$transaction([
    prisma.exitCoding.deleteMany(),
    prisma.alert.deleteMany(),
    prisma.hrImportBatch.deleteMany(),
    prisma.hrEvent.deleteMany(),
    prisma.hrSeparation.deleteMany(),
    prisma.hrEmployee.deleteMany(),
    prisma.compCycle.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.outbox.deleteMany(),
    prisma.consentNote.deleteMany(),
    prisma.incident.deleteMany(),
    prisma.message.deleteMany(),
    prisma.deepdiveRating.deleteMany(),
    prisma.rankedReason.deleteMany(),
    prisma.farewellNote.deleteMany(),
    prisma.interview.deleteMany(),
    prisma.consoleUser.deleteMany(),
    prisma.adminCode.deleteMany(),
    prisma.revokedToken.deleteMany(),
    prisma.adminSession.deleteMany()
  ]);
}

const adminToken = email => tokens.issue("admin", { email }, 3600 * 1000);
const interviewToken = sid => tokens.issue("interview", { sid }, 3600 * 1000);

async function call(path, { method = "GET", body, token } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (e) {}
  return { status: r.status, json, text };
}

module.exports = { prisma, start, stop, wipe, adminToken, interviewToken, call };
