/* Runs the insight coding in the background after an interview finishes, so the
   employee never waits for it. One at a time, retried with a pause; interviews
   left uncoded (a restart, an outage) are picked up again on start. An HR correction
   ("human" version) is never overwritten by a re-run unless asked for explicitly. */
const prisma = require("../db");
const coding = require("./coding");
const { buildFacts } = require("./facts");
const { hrFor } = require("../hr/lookup");

const queue = [];
let running = false;
let onCoded = () => {};

async function latestCoding(interviewId) {
  return prisma.exitCoding.findFirst({ where: { interviewId }, orderBy: { version: "desc" } });
}

/** Codes one interview now. mode: "full" (code + diagnose) or "diagnosis" (re-write the headline only). */
async function codeInterview(interviewId, { mode = "full", force = false, actor = null } = {}) {
  const interview = await prisma.interview.findUnique({ where: { id: interviewId } });
  if (!interview || interview.status !== "completed") return null;
  const prev = await latestCoding(interviewId);
  if (prev && prev.source === "human" && !force && mode === "full") return prev;

  await prisma.interview.update({ where: { id: interviewId }, data: { codingStatus: "running", codingError: null } });
  try {
    const hr = await hrFor(interview);
    let data;
    if (mode === "diagnosis" && prev) {
      data = { ...prev.data };
    } else {
      const messages = await prisma.message.findMany({ where: { interviewId }, orderBy: { createdAt: "asc" } });
      const { text, bySeq } = coding.transcriptFor(interview, messages);
      const result = await coding.codeTranscript(text, bySeq);
      if (!result.usable) throw new Error(`coding didn't check out: ${result.problems.slice(0, 3).join("; ")}`);
      data = { coding: result.coding, dropped: result.problems };
    }
    const f = buildFacts({ interview, coding: data.coding, ...hr });
    const firstName = String(interview.employeeName || "").split(/\s+/)[0] || null;
    data.diagnosis = await coding.writeDiagnosis(data.coding, f, firstName);
    data.diagnosisFacts = f.facts.map(x => x.text);
    const row = await prisma.exitCoding.create({
      data: {
        interviewId,
        version: (prev ? prev.version : 0) + 1,
        source: mode === "diagnosis" && prev ? prev.source : "ai",
        model: coding.activeModel(),
        promptVersion: coding.PROMPT_VERSION,
        data,
        createdBy: actor
      }
    });
    await prisma.interview.update({ where: { id: interviewId }, data: { codingStatus: "done", codingError: null } });
    console.log(`coded interview ${interviewId.slice(0, 8)} v${row.version} (${mode}, ${data.diagnosis.template ? "template headline" : "written headline"})`);
    return row;
  } catch (e) {
    await prisma.interview.update({ where: { id: interviewId }, data: { codingStatus: "failed", codingError: String(e.message).slice(0, 500) } });
    throw e;
  }
}

function enqueue(interviewId, opts = {}) {
  if (queue.some(j => j.interviewId === interviewId && j.opts.mode === opts.mode)) return;
  queue.push({ interviewId, opts, tries: 0 });
  if (!opts.silent) prisma.interview.update({ where: { id: interviewId }, data: { codingStatus: "pending" } }).catch(() => {});
  drain();
}

async function drain() {
  if (running) return;
  running = true;
  let codedAny = false;
  while (queue.length) {
    const job = queue[0];
    try {
      await codeInterview(job.interviewId, job.opts);
      codedAny = true;
      queue.shift();
    } catch (e) {
      job.tries += 1;
      console.error(`coding ${job.interviewId.slice(0, 8)} failed (try ${job.tries}): ${e.message}`);
      queue.shift();
      if (job.tries < 3) setTimeout(() => { queue.push(job); drain(); }, 30000 * job.tries);
    }
  }
  running = false;
  if (codedAny) Promise.resolve(onCoded()).catch(e => console.error("after-coding hook failed", e.message));
}

/** On start: finished interviews that never got coded, or whose coding failed. */
async function resumePending() {
  const rows = await prisma.interview.findMany({
    where: { status: "completed", OR: [{ codingStatus: null }, { codingStatus: { in: ["pending", "running", "failed"] } }] },
    select: { id: true }
  });
  rows.forEach(r => enqueue(r.id, { silent: true }));
  return rows.length;
}

module.exports = { codeInterview, enqueue, resumePending, latestCoding, setOnCoded: fn => (onCoded = fn) };
