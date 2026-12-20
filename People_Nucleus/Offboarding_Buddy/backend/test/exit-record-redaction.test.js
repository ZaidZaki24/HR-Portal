/* GET /api/admin/exits/:id must not hand the browser backend implementation detail.
   Guards the assessment finding where the exit record exposed the exact AI model
   ("anthropic:claude-opus-5-5"), the internal prompt version ("coding-2026-11-v1")
   and the AI's own drafting commentary — which only helps craft model-specific
   prompt injection. HR still sees the coding version, whether it was AI- or
   human-reviewed, and the data-completeness notes. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma, start, stop, wipe, adminToken, call } = require("./helpers");
const { validateCoding } = require("../src/insights/coding");
const { buildRecord, redactForClient } = require("../src/insights/record");

const PO = "po.builtin@jazz.com.pk";
const MODEL = "anthropic:claude-opus-5-5";
const PROMPT_VERSION = "coding-2026-11-v1";

async function codedExit() {
  const iv = await prisma.interview.create({
    data: { status: "completed", completedAt: new Date(), startedAt: new Date(Date.now() - 20 * 60000), employeeName: "Ayesha Rahman" }
  });
  const q = await prisma.message.create({ data: { interviewId: iv.id, role: "ai", text: "Why are you leaving?" } });
  const a = await prisma.message.create({ data: { interviewId: iv.id, role: "employee", text: "Two Exceeds and nothing moved, so I stopped believing in the rating." } });
  const bySeq = new Map([[q.seq, { role: "ai", text: q.text }], [a.seq, { role: "employee", text: a.text }]]);
  const { coding } = validateCoding(
    { drivers: [{ code: "PROG", rank: 1, pushPull: "push", controllable: "yes", confidence: 0.9, summary: "stalled", evidence: [{ m: a.seq, quote: "Two Exceeds and nothing moved" }] }], managerSignal: { support: "low", read: "muted" }, wouldHaveStayed: { lever: "PROMOTION_PATH" } },
    bySeq
  );
  await prisma.exitCoding.create({
    // template:true makes buildRecord add the "the AI's draft didn't check out" note
    data: { interviewId: iv.id, version: 3, source: "ai", model: MODEL, promptVersion: PROMPT_VERSION, data: { coding, diagnosis: { headline: "Ayesha left over progression.", template: true } } }
  });
  return iv;
}

test.before(async () => { await start(); await wipe(); });
test.after(async () => { await wipe(); await stop(); });

test("the exit record the browser gets carries no AI model, prompt version or drafting commentary", async () => {
  const iv = await codedExit();
  const r = await call(`/admin/exits/${iv.id}`, { token: adminToken(PO) });
  assert.equal(r.status, 200);

  // nowhere in the whole response body
  assert.ok(!r.text.includes(MODEL), "AI model identifier must not reach the client");
  assert.ok(!r.text.includes(PROMPT_VERSION), "prompt version must not reach the client");
  assert.ok(!/the AI's draft/i.test(r.text), "AI drafting commentary must not reach the client");
  assert.ok(!r.text.includes("promptVersion"), "no promptVersion field at all");

  // the coding summary HR needs is still there, minus the internals
  assert.equal(r.json.record.coding.version, 3);
  assert.equal(r.json.record.coding.source, "ai");
  assert.equal(r.json.record.coding.model, undefined);
  assert.equal(r.json.record.coding.promptVersion, undefined);
  assert.equal(r.json.record.internalDataQuality, undefined, "the internal notes array is not sent");
});

test("redactForClient strips internals while the server-side record keeps them", async () => {
  const full = buildRecord({
    interview: { id: "iv", startedAt: new Date(), messages: [], consentNotes: [] },
    codingRow: { version: 3, source: "ai", model: MODEL, promptVersion: PROMPT_VERSION, createdAt: new Date(), data: { coding: null, diagnosis: { template: true }, dropped: ["x"] } },
    hr: {},
    alerts: []
  });
  // the server still has the full picture...
  assert.equal(full.coding.model, MODEL);
  assert.equal(full.coding.promptVersion, PROMPT_VERSION);
  assert.ok(full.internalDataQuality.some(s => /the AI's draft/i.test(s)));
  // ...the client copy does not
  const safe = redactForClient(full);
  assert.equal(safe.coding.model, undefined);
  assert.equal(safe.coding.promptVersion, undefined);
  assert.equal(safe.internalDataQuality, undefined);
  assert.ok(!JSON.stringify(safe).includes(MODEL));
});
