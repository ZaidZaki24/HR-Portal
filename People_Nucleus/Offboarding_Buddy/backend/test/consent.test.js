/* The consent gate and disclosure routing on the interview side: the two closing
   questions, the notes they create, the employee's share/decline choice, and the
   Employee Relations notice for a disclosure. None of these steps calls the AI. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma, start, stop, wipe, interviewToken, call } = require("./helpers");
const { recordDisclosure } = require("../src/incidents");

test.before(async () => {
  await start();
  await wipe();
});
test.after(stop);

async function atConsentQuestion(lang = "en") {
  const i = await prisma.interview.create({ data: { employeeName: "Consent Test", language: lang, employeeTenure: "3" } });
  await prisma.message.create({ data: { interviewId: i.id, role: "ai", text: "Why are you leaving?", categoryTag: "primary" } });
  await prisma.message.create({ data: { interviewId: i.id, role: "employee", text: "Growth." } });
  const q = await prisma.message.create({ data: { interviewId: i.id, role: "ai", text: "manager?", categoryTag: "consent_manager" } });
  return { i, q, token: interviewToken(i.id) };
}

test("the two consent questions, then the closing line", async () => {
  const { i, q, token } = await atConsentQuestion();
  const r1 = await call(`/interview/${i.id}/message`, { method: "POST", body: { answerText: "Please define what L4 takes, and tell people early.", replyTo: q.id }, token });
  assert.equal(r1.status, 200, r1.text);
  assert.equal(r1.json.done, false);
  assert.match(r1.json.nextQuestion, /leadership/i);
  const r2 = await call(`/interview/${i.id}/message`, { method: "POST", body: { answerText: "No, nothing for them.", replyTo: r1.json.questionId }, token });
  assert.equal(r2.json.done, true);
  assert.match(r2.json.nextQuestion, /Thank you/);
  const notes = await prisma.consentNote.findMany({ where: { interviewId: i.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(notes.map(n => [n.audience, n.status]), [["manager", "pending"], ["leadership", "pending"]]);
  assert.equal(notes[0].textOriginal, "Please define what L4 takes, and tell people early.");
  const last = await prisma.message.findFirst({ where: { interviewId: i.id, role: "ai" }, orderBy: { seq: "desc" } });
  assert.equal(last.categoryTag, "wrap_up");
});

test("consent questions are asked in the interview's language", async () => {
  const { i, q, token } = await atConsentQuestion("ur");
  const r = await call(`/interview/${i.id}/message`, { method: "POST", body: { answerText: "جی نہیں", replyTo: q.id }, token });
  assert.match(r.json.nextQuestion, /[؀-ۿ]/);
});

test("share or decline, and only notes with something to say are listed", async () => {
  const { i, token } = await atConsentQuestion();
  await prisma.consentNote.createMany({
    data: [
      { interviewId: i.id, audience: "manager", textOriginal: "um, define L4", text: "Define what L4 takes." },
      { interviewId: i.id, audience: "leadership", textOriginal: "no", status: "nothing" }
    ]
  });
  const list = await call(`/interview/${i.id}/consent`, { token });
  assert.deepEqual(list.json.notes, [{ audience: "manager", text: "Define what L4 takes.", status: "pending" }]);
  const share = await call(`/interview/${i.id}/consent`, { method: "POST", body: { audience: "manager", decision: "share" }, token });
  assert.equal(share.json.status, "shared");
  const change = await call(`/interview/${i.id}/consent`, { method: "POST", body: { audience: "manager", decision: "decline" }, token });
  assert.equal(change.json.status, "declined", "they can change their mind");
  assert.equal((await call(`/interview/${i.id}/consent`, { method: "POST", body: { audience: "leadership", decision: "share" }, token })).status, 404);
  assert.equal((await call(`/interview/${i.id}/consent`, { method: "POST", body: { audience: "ceo", decision: "share" }, token })).status, 400);
  assert.equal((await call(`/interview/${i.id}/consent`, {})).status, 401, "needs the interview's own token");
});

test("a disclosure opens one incident and emails Employee Relations once", async () => {
  const i = await prisma.interview.create({ data: { employeeName: "Disclosure Test" } });
  const m1 = await prisma.message.create({ data: { interviewId: i.id, role: "employee", text: "x", visibility: "er_only" } });
  const m2 = await prisma.message.create({ data: { interviewId: i.id, role: "employee", text: "y", visibility: "er_only" } });
  const args = { interviewId: i.id, type: "harassment", summary: "Harassment: x", consoleOrigin: "http://localhost:5173", interviewDate: "2026-11-05" };
  await recordDisclosure({ ...args, messageIds: [m1.id] });
  await recordDisclosure({ ...args, messageIds: [m2.id] });
  const incidents = await prisma.incident.findMany({ where: { interviewId: i.id } });
  assert.equal(incidents.length, 1);
  assert.deepEqual(incidents[0].messageIds.sort(), [m1.id, m2.id].sort());
  assert.deepEqual(incidents[0].emailedTo, ["er.inbox@jazz.com.pk"]);
  const mails = await prisma.outbox.findMany({ where: { kind: "incident" } });
  assert.equal(mails.length, 1, "one notice, not one per message");
  assert.ok(mails[0].sentAt, "sent (to the log in tests)");
  assert.ok(!JSON.stringify(mails[0].payload).includes("Harassment: x"), "the notice carries no interview text");
});
