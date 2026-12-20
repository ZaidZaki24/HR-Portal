import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getCompetencies, getQuestions, getState, mutateState } from "@/lib/store";
import { getJobRoles } from "@/lib/people";
import { apiUser } from "@/lib/session";
import {
  MAX_SKILLS_PER_CHECKPOINT,
  nextDifficulty,
  planSitting,
  quotaFor,
  scoreCompetency,
} from "@/lib/assessment";
import { actorFor, myProfile, recordEvidence } from "@/lib/skills/adapter";
import { MIN_SCORED_FOR_LEVEL } from "@/lib/skills/rules";
import { closeMeasureRequests } from "@/lib/server/measure-requests";
import { getResources } from "@/lib/store";
import {
  PASS_SCORE,
  TIME_GRACE_SECONDS,
  describeAnswer,
  timeLimitFor,
  isWritten,
  revealFor,
  scoreAnswer,
  tierOf,
  toPublic,
  typeOf,
  writtenShare,
} from "@/lib/question-scoring";
import { resolveOrgDepartment } from "@/lib/org-departments";
import { ALL_KINDS, MAX_VIOLATIONS, SERIOUS, type IntegrityKind } from "@/lib/integrity";
import { INTERACTION } from "@/lib/question-types";
import { aiConfigured } from "@/lib/server/config";
import { markWritten } from "@/lib/server/question-gen";
import {
  isEvaluatingRun,
  isWriting,
  paperProgress,
  pump,
  retryIfProviderFixed,
  startEvaluation,
} from "@/lib/server/diagnostic-jobs";
import type {
  IntegrityRecord,
  ActiveDiagnostic,
  AssessmentResponse,
  AssessmentRun,
  ProficiencyLevel,
  QuestionAnswer,
} from "@/lib/types";
import { MAX_LEVEL } from "@/lib/types";
import { badJson, readJson } from "@/lib/server/request";

// Marking a written answer is one agent call inside the request.
export const maxDuration = 120;

const TENANT = process.env.ASCEND_TENANT_ID ?? "11111111-1111-1111-1111-111111111111";

/** The clock for a served question: its limit and what is left of it, by the server's time. */
function clockFor(item: Parameters<typeof timeLimitFor>[0], servedAt?: string) {
  const timeLimit = timeLimitFor(item);
  const elapsed = servedAt ? (Date.now() - Date.parse(servedAt)) / 1000 : 0;
  return { timeLimit, timeLeft: Math.max(0, Math.round(timeLimit - elapsed)) };
}

/** How long a candidate waits on an unwritten question before the bank is used. */
const BANK_AFTER_SECONDS = 45;

/**
 * POST /api/assessment
 *   { action: "start" }                         -> plans the paper and starts writing it
 *   { action: "status" }                        -> what is ready
 *   { action: "next", waited? }                 -> the next question (or the one still open)
 *   { action: "grade", itemId, answer, seconds } -> score, feedback and the reveal
 *   { action: "finish" }                        -> scored run
 *   { action: "evaluation", runId }             -> the agent's reading, when it lands
 *   { action: "abandon" }
 *
 * The competencies are NOT a parameter. They come from the job role the
 * administrator assigned, so a candidate cannot choose to be measured on
 * something easier than their role expects. Answers are recorded here as
 * they are graded, not sent back by the client at the end, so the score is
 * computed from what the server marked.
 */
/** Every skill the person's role assigns them, in profile order (critical first, then the biggest gaps). */
function sittingSkills(lines: { skillId: string; required: boolean }[], competencies: { id: string }[]): string[] {
  const known = new Set(competencies.map((c) => c.id));
  return lines.filter((l) => l.required && known.has(l.skillId)).map((l) => l.skillId);
}

export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  const body = await readJson<Record<string, unknown>>(request);
  if (!body) return badJson();
  const action = String(body.action ?? "");

  /* --------------------------- start ---------------------------- */
  if (action === "start") {
    // A paper already under way is resumed, not replaced. Otherwise reloading
    // the page would be a way to throw away a paper that was going badly —
    // and to shed its integrity warnings with it.
    const current = (await getState(user.id)).activeDiagnostic;
    if (current?.served?.length) {
      return NextResponse.json(
        {
          error: "You already have an assessment in progress. Resume it to continue.",
          resumable: true,
          answered: current.responses?.length ?? 0,
          total: current.total,
        },
        { status: 409 },
      );
    }

    const [roles, competencies, bank] = await Promise.all([getJobRoles(), getCompetencies(), getQuestions()]);
    const role = roles.find((r) => r.id === user.jobRoleId);

    // v2.0 C-32: nothing is measured until the person has confirmed their profile.
    const profile = await myProfile(user);
    if (!profile.person.profileConfirmedAt) {
      return NextResponse.json(
        { error: "Confirm your skills first. It takes a few minutes, and then you can measure them.", needsConfirmation: true },
        { status: 409 },
      );
    }

    const mode: "measure" | "checkpoint" = body.checkpoint ? "checkpoint" : "measure";
    let ids: string[] = [];
    let startLevels: Record<string, ProficiencyLevel> = {};
    const selfRatings: Record<string, ProficiencyLevel> = {};
    let checkpoint: ActiveDiagnostic["checkpoint"];

    if (mode === "checkpoint") {
      // v2.0 C-52 / R-36: a finished plan stage ends in a checkpoint on the
      // skills it covered, at the level its content was tagged for.
      const cp = body.checkpoint as { planId?: string; phase?: string };
      const state = await getState(user.id);
      const plan = state.plans.find((p) => p.id === cp.planId);
      const weeks = plan?.weeks.filter((w) => w.phase === cp.phase) ?? [];
      if (!plan || !weeks.length) return NextResponse.json({ error: "That plan stage does not exist." }, { status: 404 });
      if (weeks.some((w) => w.activities.some((x) => x.status !== "complete"))) {
        return NextResponse.json({ error: "Finish this stage's activities before its checkpoint." }, { status: 409 });
      }
      const library = await getResources();
      const levels: Record<string, ProficiencyLevel> = {};
      for (const w of weeks) {
        for (const act of w.activities) {
          const gap = plan.gapAnalysis.find((g) => g.competencyId === act.competencyId);
          const tagged = library.find((r) => r.id === act.resourceId)?.levelBand[1] ?? gap?.to ?? 3;
          const level = Math.min(gap?.to ?? 5, tagged) as ProficiencyLevel;
          levels[act.competencyId] = Math.max(levels[act.competencyId] ?? 1, level) as ProficiencyLevel;
        }
      }
      ids = Object.keys(levels)
        .filter((id) => competencies.some((c) => c.id === id))
        .sort((a, b) => levels[b] - levels[a])
        .slice(0, MAX_SKILLS_PER_CHECKPOINT);
      startLevels = Object.fromEntries(ids.map((id) => [id, levels[id]]));
      checkpoint = { planId: plan.id, phase: cp.phase as never, levels: startLevels };
    } else {
      // A sitting measures every skill the person's role assigns them — the
      // candidate does not pick skills (critical first, then the biggest gaps).
      ids = sittingSkills(profile.lines, competencies);
      // The candidate rates themselves on each skill before the sitting.
      const raw = (body.selfRatings ?? {}) as Record<string, unknown>;
      for (const id of ids) {
        const n = Math.round(Number(raw[id]));
        if (n >= 1 && n <= MAX_LEVEL) selfRatings[id] = n as ProficiencyLevel;
      }
      const unrated = ids.filter((id) => !selfRatings[id]);
      if (unrated.length) {
        return NextResponse.json(
          { error: "Rate yourself on each skill before you start.", needsSelfRating: unrated },
          { status: 400 },
        );
      }
      // R-30: start from the highest existing evidence level — at hire, validated or
      // a previous verified level; otherwise where the candidate rated themselves;
      // otherwise the role's target.
      for (const id of ids) {
        const line = profile.lines.find((l) => l.skillId === id);
        const evidenced = line && (line.tier === "verified" || line.tier === "validated") ? line.level : null;
        const target = role?.requirements.find((r) => r.competencyId === id)?.targetLevel;
        startLevels[id] = (evidenced ?? selfRatings[id] ?? target ?? 2) as ProficiencyLevel;
      }
    }

    if (!ids.length) {
      return NextResponse.json(
        {
          error:
            mode === "checkpoint"
              ? "This stage has no skills to check."
              : "No skills are assigned to you yet. Your job role sets them; ask an administrator if it is missing.",
          nothingToMeasure: true,
        },
        { status: 409 },
      );
    }
    if (!aiConfigured() && !bank.some((b) => ids.includes(b.competencyId))) {
      return NextResponse.json(
        {
          error:
            "Questions are written by the AI provider, which is not configured, and the approved bank has nothing for these skills yet. Ask an administrator.",
        },
        { status: 409 },
      );
    }

    const plan = planSitting(ids.length, mode);
    const { org, family: department } = resolveOrgDepartment({
      explicit: role?.department,
      roleText: `${role?.family ?? ""} ${role?.name ?? ""} ${role?.description ?? ""} ${user.jobTitle ?? ""}`,
      personDepartment: user.department,
    });

    const diagnostic: ActiveDiagnostic = {
      id: `diag-${randomUUID().slice(0, 8)}`,
      startedAt: new Date().toISOString(),
      competencyIds: ids,
      items: [],
      served: [],
      responses: [],
      perCompetency: plan.perCompetency,
      quota: Object.fromEntries(ids.map((id, i) => [id, plan.quotas[i]])),
      startLevels,
      selfRatings: Object.keys(selfRatings).length ? selfRatings : undefined,
      mode,
      checkpoint,
      total: plan.total,
      department: department.id,
      orgDepartment: org?.id,
      roleName: role?.name,
      pending: [],
      skipped: {},
      fellBackTo: [],
      preparing: [...ids],
      integrity: { events: [], violations: 0 },
    };
    await mutateState(user.id, (s) => {
      s.activeDiagnostic = diagnostic;
    });
    pump(user.id, { tenantId: TENANT });

    // The self-rating is the candidate's own claim on their skills profile
    // ("Declared"); the sitting then measures it.
    if (Object.keys(selfRatings).length) {
      const { writeEvidence } = await import("@/lib/skills/service");
      const actor = actorFor(user);
      await Promise.all(
        Object.entries(selfRatings).map(([skillId, level]) =>
          writeEvidence(actor, {
            kind: "declared",
            personId: user.id,
            skillId,
            level,
            reference: `self-rating:${diagnostic.id}:${skillId}`,
            note: "Self-rating before an assessment sitting.",
          }).catch((e) => console.error("[assessment] self-rating not recorded:", e instanceof Error ? e.message : e)),
        ),
      );
    }

    return NextResponse.json({
      diagnosticId: diagnostic.id,
      competencyIds: ids,
      preparing: ids,
      total: plan.total,
      perCompetency: plan.perCompetency,
      tiers: plan.tiers,
      department: org ? `${org.name} · ${org.division}` : department.name,
      mode,
      // How many more sittings a full role measure needs after this one (C-42).
      sittingsAfter: 0,
    });
  }

  /* -------------------------- abandon --------------------------- */
  if (action === "abandon") {
    // Only a paper no question has been shown from may be thrown away. Once
    // the candidate has seen questions, dropping the paper would also drop
    // its integrity record — and let a bad start be swapped for a fresh one.
    const current = (await getState(user.id)).activeDiagnostic;
    if (current?.served?.length) {
      return NextResponse.json(
        { error: "This assessment has started, so it can only be finished, not discarded.", resumable: true },
        { status: 409 },
      );
    }
    await mutateState(user.id, (s) => {
      delete s.activeDiagnostic;
    });
    return NextResponse.json({ ok: true });
  }

  /* ------------------------- evaluation ------------------------- */
  if (action === "evaluation") {
    const runId = String(body.runId ?? "");
    const state = await getState(user.id);
    const run = state.assessments.find((r) => r.id === runId);
    if (!run) return NextResponse.json({ error: "No such run." }, { status: 404 });
    return NextResponse.json({
      evaluation: run.evaluation ?? null,
      pending: isEvaluatingRun(user.id, runId),
      failed: Boolean(run.evaluationFailed),
    });
  }

  // A paper stopped by a provider failure tries again once in a while, so a
  // fixed key takes effect without the candidate starting over.
  if ((action === "status" || action === "next") && (await retryIfProviderFixed(user.id, { tenantId: TENANT }))) {
    await new Promise((r) => setTimeout(r, 250));
  }

  const state = await getState(user.id);
  const active = state.activeDiagnostic;

  /* ------------------------- integrity -------------------------- */
  if (action === "integrity" || action === "resume") {
    if (!active?.served) {
      return NextResponse.json({ error: "No assessment in progress.", expired: true }, { status: 409 });
    }
    // Resuming a paper that had already started means the page was left —
    // closed, reloaded or opened elsewhere — so it counts as leaving.
    const kind = (action === "resume" ? "reload" : String(body.kind ?? "")) as IntegrityKind;
    if (!ALL_KINDS.includes(kind)) return NextResponse.json({ error: "Unknown event." }, { status: 400 });

    let record: IntegrityRecord = active.integrity ?? { events: [], violations: 0 };
    const counts = !(action === "resume" && !active.served.length);
    await mutateState(user.id, (s) => {
      const a = s.activeDiagnostic;
      if (!a?.served || a.id !== active.id) return;
      const r: IntegrityRecord = a.integrity ?? { events: [], violations: 0 };
      const now = Date.now();
      // Leaving a tab fires several browser events at once (blur, hidden,
      // fullscreen exit). One departure is one violation.
      const recentSerious = r.events.some(
        (e) => SERIOUS.includes(e.kind) && now - Date.parse(e.at) < 2500,
      );
      if (counts && !r.terminated) {
        r.events = [...r.events, { kind, at: new Date(now).toISOString() }].slice(-100);
        if (SERIOUS.includes(kind) && !recentSerious) r.violations += 1;
        if (r.violations >= MAX_VIOLATIONS) r.terminated = true;
      }
      a.integrity = r;
      record = r;
    });

    return NextResponse.json({
      violations: record.violations,
      max: MAX_VIOLATIONS,
      terminated: Boolean(record.terminated),
      answered: active.responses?.length ?? 0,
      total: active.total,
    });
  }

  /* --------------------------- status --------------------------- */
  if (action === "status") {
    // A paper from before the tiered catalogue cannot be continued.
    if (!active?.served) return NextResponse.json({ active: false });
    // Nothing shown yet and set up for other skills than the role now assigns
    // (e.g. before every assigned skill went into one sitting): start afresh.
    if ((active.mode ?? "measure") === "measure" && !active.served.length && !(active.responses?.length)) {
      const want = sittingSkills((await myProfile(user)).lines, await getCompetencies());
      const same = want.length === active.competencyIds.length && want.every((id) => active.competencyIds.includes(id));
      if (!same) {
        await mutateState(user.id, (s) => {
          if (s.activeDiagnostic?.id === active.id) s.activeDiagnostic = undefined;
        });
        return NextResponse.json({ active: false });
      }
    }
    // Reservations orphaned by a restart are reissued by the pump.
    if ((active.pending?.length ?? 0) > 0 && !isWriting(user.id)) pump(user.id, { tenantId: TENANT });
    const progress = paperProgress(active);
    return NextResponse.json({
      active: true,
      diagnosticId: active.id,
      competencyIds: active.competencyIds,
      preparing: active.competencyIds.filter((id) => !progress.ready.includes(id)),
      ready: progress.ready,
      canBegin: progress.ready.length > 0 || progress.answered > 0,
      done: progress.done,
      fellBackTo: active.fellBackTo,
      error: active.error,
      total: progress.total,
      answered: progress.answered,
      started: active.served.length > 0,
      violations: active.integrity?.violations ?? 0,
      terminated: Boolean(active.integrity?.terminated),
      maxViolations: MAX_VIOLATIONS,
    });
  }

  if (!active?.served) {
    return NextResponse.json(
      { error: "That assessment is no longer open. Start a new one.", expired: true },
      { status: 409 },
    );
  }

  const responses = active.responses ?? [];
  const answeredIds = new Set(responses.map((r) => r.itemId));

  // Ended for integrity: nothing more can be answered; only finishing is left.
  if (active.integrity?.terminated && (action === "next" || action === "grade")) {
    return NextResponse.json(
      { error: "This assessment was ended because the window was left too many times.", terminated: true },
      { status: 409 },
    );
  }

  /* ---------------------------- next ---------------------------- */
  if (action === "next") {
    const progress = paperProgress(active);
    const asProgress = { answered: progress.answered, total: progress.total };

    // A question already put in front of the candidate and not yet answered
    // is served again — a refresh must not skip it or draw a fresh one.
    const open = active.served.find((id) => !answeredIds.has(id));
    const openItem = open ? active.items.find((i) => i.id === open) : undefined;
    // The clock kept running while they were away — it is not reset.
    if (openItem) {
      return NextResponse.json({
        item: toPublic(openItem),
        progress: asProgress,
        ...clockFor(openItem, active.servedAt?.[openItem.id]),
      });
    }

    if (progress.done) return NextResponse.json({ item: null, done: true, progress: asProgress });

    // Interleave: serve the competency furthest from complete, and on it the
    // ready question nearest the level its answers now point to.
    const servedIds = active.served;
    const served = new Set(servedIds);
    const owed = active.competencyIds
      .map((id) => ({
        id,
        done: servedIds.filter((s) => active.items.find((i) => i.id === s)?.competencyId === id).length,
        target: nextDifficulty(responses.filter((r) => r.competencyId === id), active.startLevels?.[id]),
        ready: active.items.filter((i) => i.competencyId === id && !served.has(i.id)),
      }))
      .filter((c) => c.done < quotaFor(active, c.id) - (active.skipped?.[c.id] ?? 0))
      .sort((a, b) => a.done - b.done);

    // The flow varies too: of the competencies due next, prefer a question
    // that is a different kind of task from the one just answered.
    const lastServed = active.items.find((i) => i.id === servedIds[servedIds.length - 1]);
    const lastKind = lastServed ? INTERACTION[typeOf(lastServed)] : undefined;
    const differs = (i: (typeof active.items)[number]) => INTERACTION[typeOf(i)] !== lastKind;
    const picks = owed
      .filter((c) => c.ready.length)
      .map((c) => ({
        c,
        item: [...c.ready].sort(
          (a, b) =>
            Math.abs(a.difficulty - c.target) - Math.abs(b.difficulty - c.target) ||
            Number(differs(b)) - Number(differs(a)),
        )[0],
      }));
    const due = picks[0]?.c.done ?? 0;
    const choice = picks.find((p) => p.c.done <= due + 1 && differs(p.item)) ?? picks[0];

    for (const { item } of choice ? [choice] : []) {
      await mutateState(user.id, (s) => {
        const a = s.activeDiagnostic;
        a?.served?.push(item.id);
        if (a) a.servedAt = { ...(a.servedAt ?? {}), [item.id]: new Date().toISOString() };
      });
      return NextResponse.json({ item: toPublic(item), progress: asProgress, ...clockFor(item) });
    }

    // Nothing ready. After a long wait, an approved bank question beats
    // making the candidate sit and watch a spinner.
    const waited = Number(body.waited ?? 0);
    if (waited >= BANK_AFTER_SECONDS && owed.length) {
      const bank = await getQuestions();
      const seen = new Set(active.items.map((i) => i.stem));
      for (const c of owed) {
        const fallback = bank
          .filter((b) => b.competencyId === c.id && !seen.has(b.stem))
          .sort((a, b) => Math.abs(a.difficulty - c.target) - Math.abs(b.difficulty - c.target))[0];
        if (!fallback) continue;
        const item = { ...fallback, id: `bank-${randomUUID().slice(0, 8)}`, source: "bank" as const };
        await mutateState(user.id, (s) => {
          const a = s.activeDiagnostic;
          if (!a?.served) return;
          a.items.push(item);
          a.served.push(item.id);
          a.servedAt = { ...(a.servedAt ?? {}), [item.id]: new Date().toISOString() };
          if (!a.fellBackTo.includes(c.id)) a.fellBackTo.push(c.id);
        });
        return NextResponse.json({ item: toPublic(item), progress: asProgress, ...clockFor(item) });
      }
    }

    // Writing has stopped (the provider is down) and nothing else is coming:
    // score what was answered, or say why there is nothing to answer.
    if (active.error && !isWriting(user.id) && !(active.pending?.length)) {
      if (progress.answered > 0) return NextResponse.json({ item: null, done: true, progress: asProgress });
      return NextResponse.json({ error: active.error }, { status: 503 });
    }

    if (!isWriting(user.id)) pump(user.id, { tenantId: TENANT });
    return NextResponse.json({ item: null, writing: true, progress: asProgress });
  }

  /* ---------------------------- grade --------------------------- */
  if (action === "grade") {
    const itemId = String(body.itemId ?? "");
    const item = active.items.find((i) => i.id === itemId);
    if (!item || !active.served.includes(itemId)) {
      return NextResponse.json({ error: "That question is not part of this paper." }, { status: 400 });
    }
    if (answeredIds.has(itemId)) {
      return NextResponse.json({ error: "That question has already been answered." }, { status: 409 });
    }

    const answer = (body.answer && typeof body.answer === "object" ? body.answer : {}) as QuestionAnswer;
    if (answer.text !== undefined && typeof answer.text !== "string") answer.text = String(answer.text);
    let score: number;
    let feedback: string | undefined;
    // Time is the server's: an answer arriving well after the limit (more
    // than the network grace) earns nothing. One submitted as the clock hit
    // zero is marked on whatever was done by then.
    const servedAt = active.servedAt?.[item.id];
    const limit = timeLimitFor(item);
    const elapsed = servedAt ? (Date.now() - Date.parse(servedAt)) / 1000 : 0;
    const late = elapsed > limit + TIME_GRACE_SECONDS;
    const timedOut = late || Boolean(body.timedOut);
    if (late) {
      score = 0;
      feedback = "Time ran out before this answer arrived, so it scores 0.";
    } else if (isWritten(item)) {
      const marked = await markWritten(item, answer.text ?? "", { tenantId: TENANT, userId: user.id }, answer);
      score = marked.score;
      feedback = marked.feedback;
    } else {
      try {
        // Formats with a written "why" send that part to the marker; the rest is arithmetic.
        if (writtenShare(item) > 0) {
          const marked = await markWritten(item, answer.text ?? "", { tenantId: TENANT, userId: user.id }, answer);
          score = scoreAnswer(item, answer, marked.score);
          feedback = marked.feedback;
        } else {
          score = scoreAnswer(item, answer);
        }
      } catch {
        return NextResponse.json({ error: "That answer could not be read." }, { status: 400 });
      }
    }
    let expected: string | undefined;
    try {
      expected = describeAnswer(item, answer).expected;
    } catch {
      return NextResponse.json({ error: "That answer could not be read." }, { status: 400 });
    }

    const response: AssessmentResponse = {
      itemId: item.id,
      competencyId: item.competencyId,
      difficulty: item.difficulty,
      selected: answer.selected ?? (answer.action ? [answer.action] : []),
      correct: score >= PASS_SCORE,
      score,
      answer,
      type: typeOf(item),
      tier: tierOf(item),
      feedback,
      timedOut: timedOut || undefined,
      seconds: Math.max(1, Math.round(servedAt ? Math.min(elapsed, limit) : Math.min(3600, Number(body.seconds) || 1))),
    };

    let duplicate = false;
    await mutateState(user.id, (s) => {
      const a = s.activeDiagnostic;
      if (!a?.served || a.id !== active.id) return;
      // Checked again inside the queue: of two submissions racing for one
      // question, the first stands.
      if ((a.responses ?? []).some((r) => r.itemId === item.id)) {
        duplicate = true;
        return;
      }
      a.responses = [...(a.responses ?? []), response];
    });
    if (duplicate) {
      return NextResponse.json({ error: "That question has already been answered." }, { status: 409 });
    }
    // The answer moves the level; top the buffers up from the new position.
    pump(user.id, { tenantId: TENANT });

    return NextResponse.json({
      score,
      correct: response.correct,
      feedback,
      reveal: revealFor(item),
      expected,
      timedOut,
      difficulty: item.difficulty,
      competencyId: item.competencyId,
    });
  }

  /* --------------------------- finish --------------------------- */
  if (action === "finish") {
    // A paper is scored when it is over: every question answered, ended for
    // integrity, or question-writing stopped with nothing more to come (the
    // same point at which "next" reports it done).
    const progress = paperProgress(active);
    const stalled = Boolean(active.error) && !isWriting(user.id) && !active.pending?.length;
    if (!progress.done && !active.integrity?.terminated && !stalled) {
      return NextResponse.json(
        { error: "Answer the remaining questions before finishing.", answered: progress.answered, total: progress.total },
        { status: 409 },
      );
    }

    const competencies = await getCompetencies();
    // Only competencies the candidate actually answered are scored. One whose
    // questions never landed must not be recorded as a measurement of zero —
    // that would read as a real weakness and send the planner after a gap
    // that was never tested.
    const answeredCompetencies = new Set(responses.map((r) => r.competencyId));
    const competencyIds = active.competencyIds.filter((id) => answeredCompetencies.has(id));
    const targeted = competencies.filter((c) => competencyIds.includes(c.id));

    if (!targeted.length && !active.integrity?.terminated) {
      return NextResponse.json(
        { error: "No answers were recorded, so there is nothing to score." },
        { status: 400 },
      );
    }

    const results = targeted.map((competency) =>
      scoreCompetency(competency, active.items, responses, quotaFor(active, competency.id)),
    );

    const roles = await getJobRoles();
    const role = roles.find((r) => r.id === user.jobRoleId);
    const targets = Object.fromEntries(
      (role?.requirements ?? []).map((r) => [r.competencyId, r.targetLevel]),
    ) as Record<string, ProficiencyLevel>;

    const servedItems = active.items.filter((i) => answeredIds.has(i.id));
    const run: AssessmentRun = {
      id: `run-${randomUUID().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
      competencyIds,
      responses,
      results,
      minutes: Math.max(1, Math.round(responses.reduce((s, r) => s + r.seconds, 0) / 60)),
      items: servedItems,
      fellBackTo: active.fellBackTo,
      integrity: active.integrity,
      selfRatings: active.selfRatings,
    };

    // v2.0 R-32 / R-33 / C-44: each skill writes verified evidence when the
    // sitting closes — only with at least three scored questions on it, and
    // once per attempt however often this is retried. A checkpoint writes
    // only when passed, at the level its content was tagged (C-52).
    run.kind = active.mode ?? "measure";
    run.checkpoint = active.checkpoint;
    run.evidence = [];
    for (const result of results) {
      const scored = responses.filter((r) => r.competencyId === result.competencyId).length;
      if (scored < MIN_SCORED_FOR_LEVEL) {
        run.evidence.push({
          skillId: result.competencyId,
          level: null,
          written: false,
          note: `Only ${scored} question${scored === 1 ? "" : "s"} scored on this skill; a level needs ${MIN_SCORED_FOR_LEVEL}. It stays due.`,
        });
        continue;
      }
      if (run.kind === "checkpoint") {
        const tagged = active.checkpoint?.levels[result.competencyId] ?? result.measuredLevel;
        const passed = result.measuredLevel >= tagged;
        if (passed) {
          const r = await recordEvidence({
            kind: "verified_checkpoint",
            personId: user.id,
            skillId: result.competencyId,
            level: tagged,
            reference: `checkpoint:${run.id}`,
            detail: { passed, planId: active.checkpoint?.planId, phase: active.checkpoint?.phase, scoredQuestions: scored },
          });
          run.evidence.push({ skillId: result.competencyId, level: tagged, written: !r.error, note: r.error ?? (r.queued ? "Queued; it will be recorded shortly." : `Checkpoint passed at P${tagged}.`) });
        } else {
          run.evidence.push({ skillId: result.competencyId, level: null, written: false, note: `Checkpoint not passed (needed P${tagged}); your level is unchanged.` });
        }
        continue;
      }
      const r = await recordEvidence({
        kind: "verified_sitting",
        personId: user.id,
        skillId: result.competencyId,
        level: result.measuredLevel,
        reference: `attempt:${run.id}`,
        detail: { scoredQuestions: scored, attemptId: run.id, terminated: Boolean(active.integrity?.terminated) },
      });
      run.evidence.push({
        skillId: result.competencyId,
        level: result.measuredLevel,
        written: !r.error,
        note: r.error ?? (r.queued ? "Queued; it will be recorded shortly." : `Verified at P${result.measuredLevel}.`),
      });
    }
    await closeMeasureRequests(user.id, run.evidence.filter((e) => e.written).map((e) => e.skillId), run.id);

    await mutateState(user.id, (s) => {
      s.assessments.unshift(run);
      const today = new Date().toISOString().slice(0, 10);
      s.activity[today] = (s.activity[today] ?? 0) + run.minutes;
      s.profile.points += results.length * 15;
      s.profile.pointsThisMonth += results.length * 15;
      delete s.activeDiagnostic;
    });

    // The agent's reading of the answers takes about forty seconds. It runs
    // after the response: the levels are already computed and are owed now.
    // An attempt ended before any answer still goes on record — the flag is
    // the point — but there is nothing to evaluate.
    if (targeted.length) startEvaluation(user.id, run.id, targeted, targets, TENANT);

    return NextResponse.json({ run, evaluating: targeted.length > 0 });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
