/* Hardening from the VAPT pre-check (Nov 2026): response headers, no open CORS,
   email links that can't be pointed elsewhere, generic errors, request limits,
   and the answer-length cap. No AI calls. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma, start, stop, wipe, adminToken, call } = require("./helpers");
const { consoleOrigin, rateLimit, MAX_ANSWER_CHARS } = require("../src/security");

const PO = "po.builtin@jazz.com.pk";
let base;

test.before(async () => {
  base = await start();
  await wipe();
});
test.after(stop);

test("API responses carry security headers and don't name the framework", async () => {
  const r = await fetch(`${base}/health`);
  assert.equal(r.headers.get("x-powered-by"), null);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'none'/);
});

test("another website gets no cross-origin access", async () => {
  const r = await fetch(`${base}/health`, { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } });
  assert.equal(r.headers.get("access-control-allow-origin"), null);
});

test("malformed JSON and unknown paths get short JSON answers, no stack trace", async () => {
  const bad = await fetch(`${base}/admin/code`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{oops" });
  assert.equal(bad.status, 400);
  assert.doesNotMatch(await bad.text(), /at .*\.js:\d+/);
  const nf = await call("/nope");
  assert.equal(nf.status, 404);
});

test("email links never come from a forged Origin header", () => {
  const req = (origin, host) => ({ get: h => ({ origin, host })[h.toLowerCase()] });
  const saved = process.env.CONSOLE_URL;
  process.env.CONSOLE_URL = "https://jazzmin.example/";
  assert.equal(consoleOrigin(req("https://evil.example", "jazzmin.example")), "https://jazzmin.example");
  delete process.env.CONSOLE_URL;
  assert.equal(consoleOrigin(req("https://evil.example", "jazzmin.example")), null);
  assert.equal(consoleOrigin(req("https://jazzmin.example", "jazzmin.example")), "https://jazzmin.example");
  if (saved !== undefined) process.env.CONSOLE_URL = saved;
});

test("'Send to HRBP' with a forged Origin queues no link to that site", async () => {
  await prisma.consoleUser.create({ data: { email: "hrbp.cash@jazz.com.pk", role: "hrbp", entityCodes: ["JAZZCASH"], addedBy: PO } });
  const iv = await prisma.interview.create({ data: { employeeName: "Link Test", status: "completed", entityCode: "JAZZCASH" } });
  const r = await fetch(`${base}/admin/exits/${iv.id}/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken(PO)}`, Origin: "https://evil.example" },
    body: JSON.stringify({ to: "hrbp.cash@jazz.com.pk" })
  });
  assert.equal(r.status, 200);
  const queued = await prisma.outbox.findMany();
  assert.ok(queued.length > 0);
  assert.ok(!JSON.stringify(queued).includes("evil.example"));
});

test("HR upload details are for Group P&O only", async () => {
  await prisma.consoleUser.upsert({ where: { email: "hrbp.cash@jazz.com.pk" }, create: { email: "hrbp.cash@jazz.com.pk", role: "hrbp", entityCodes: ["JAZZCASH"], addedBy: PO }, update: {} });
  const r = await call("/admin/hr/batches/anything", { token: adminToken("hrbp.cash@jazz.com.pk") });
  assert.equal(r.status, 403);
});

test("a limiter lets a person through and stops a script", () => {
  const limit = rateLimit({ name: "t", windowMs: 60e3, max: 3, key: () => "k" });
  const statuses = [];
  for (let i = 0; i < 5; i++) {
    const res = { status: c => ({ json: () => statuses.push(c) }), set: () => {} };
    limit({}, res, () => statuses.push(200));
  }
  assert.deepEqual(statuses, [200, 200, 200, 429, 429]);
});

test("the console stops one user after 300 requests a minute", async () => {
  const token = adminToken(PO);
  let limited = 0;
  for (let i = 0; i < 305; i++) if ((await call("/admin/me", { token })).status === 429) limited++;
  assert.equal(limited, 5);
});

test("an answer is capped before it reaches the AI", () => {
  assert.ok(MAX_ANSWER_CHARS >= 4000 && MAX_ANSWER_CHARS <= 10000);
});
