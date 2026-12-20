import "server-only";
import { randomUUID } from "node:crypto";
import { getCompetencies, getQuestions, getState, mutateState } from "../store";
import { evaluateRun } from "./diagnostic";
import { ProviderUnavailable, generateQuestion } from "./question-gen";
import { chooseTier, chooseType, nextDifficulty, paperPlanFor, quotaFor } from "../assessment";
import { departmentById, type QuestionTier } from "../question-types";
import { orgDepartmentById } from "../org-departments";
import { tierOf, typeOf } from "../question-scoring";
import type {
  ActiveDiagnostic,
  AssessmentItem,
  AssessmentRun,
  Competency,
  ProficiencyLevel,
} from "../types";

/* ==================================================================== *
 * Writing a candidate's paper while they sit it.
 *
 * Every question is written for this candidate, at the level their answers
 * so far point to, in a format chosen to balance the paper. Writing one
 * takes twenty seconds for a text question and a minute or more for a
 * simulation, so the paper cannot be written up front without a long wait,
 * and cannot be written on demand without a wait between every question.
 *
 * Instead a small buffer is kept per competency: one or two questions ready
 * ahead of the one being answered. Questions are interleaved across
 * competencies, so by the time a competency comes round again its next
 * question has usually landed. The level for each reserved slot is read from
 * the answers at the moment it is reserved — one question behind the
 * candidate, which is the price of not making them wait.
 *
 * In-process on purpose, and the piece to replace first when this goes
 * multi-instance: a second server would not see the jobs. A restart
 * mid-generation leaves reservations with nothing working on them; they are
 * detected as stale and re-issued on the next request.
 * ==================================================================== */

/** userId → reservation ids being written in this process. */
const running = new Map<string, Set<string>>();

/** Concurrent generations per candidate. More mostly buys throttling. */
const MAX_CONCURRENT = 4;

/** Unserved questions to keep ready per competency. */
const bufferDepth = (competencies: number) => (competencies <= 2 ? 2 : 1);

/** Share of chat replies asked for as written rather than picked. */
const WRITTEN_CHAT_SHARE = 0.35;

export const PROVIDER_ERROR =
  "Questions could not be written: the AI service rejected the platform's credentials. An administrator needs to update the AI provider keys. Your answers so far are kept.";

/** Seconds a paper stopped by a provider failure waits before trying again. */
const PROVIDER_RETRY_SECONDS = 20;

/**
 * A paper stopped because the provider rejected the credentials picks up
 * again on its own once they are fixed: the error is cleared and writing
 * restarts. If the provider still refuses, the error is back within seconds,
 * so the candidate sees no difference — and an administrator who fixes the
 * key does not have to tell everyone to start over.
 */
export async function retryIfProviderFixed(userId: string, ctx: PumpContext): Promise<boolean> {
  let retry = false;
  await mutateState(userId, (s) => {
    const a = s.activeDiagnostic;
    if (!a?.error || a.error !== PROVIDER_ERROR) return;
    const since = a.errorAt ? (Date.now() - Date.parse(a.errorAt)) / 1000 : Infinity;
    if (since < PROVIDER_RETRY_SECONDS) return;
    delete a.error;
    delete a.errorAt;
    retry = true;
  });
  if (retry) pump(userId, ctx);
  return retry;
}

export function isWriting(userId: string): boolean {
  return (running.get(userId)?.size ?? 0) > 0;
}

interface PumpContext {
  tenantId: string;
}

const tierCounts = (active: ActiveDiagnostic): Record<QuestionTier, number> => {
  const counts: Record<QuestionTier, number> = { text: 0, activity: 0, simulation: 0 };
  for (const item of active.items) counts[tierOf(item)]++;
  for (const p of active.pending ?? []) counts[p.tier]++;
  return counts;
};

/** The sub-skill probed least so far, so the paper spreads across the competency. */
function nextSubSkill(competency: Competency, active: ActiveDiagnostic): string {
  const skills = competency.subSkills.length ? competency.subSkills : [competency.name];
  const used = active.items.filter((i) => i.competencyId === competency.id).map((i) => i.subSkill);
  return [...skills].sort((a, b) => used.filter((u) => u === a).length - used.filter((u) => u === b).length)[0];
}

/**
 * Tops up every competency's buffer. Safe to call as often as you like: it
 * reserves only what is missing, and the reservations are made inside one
 * state mutation so two concurrent pumps cannot both claim the same slot.
 */
export function pump(userId: string, ctx: PumpContext): void {
  void pumpNow(userId, ctx).catch((error) =>
    console.error("[diagnostic] pump failed:", error instanceof Error ? error.message : error),
  );
}

async function pumpNow(userId: string, ctx: PumpContext): Promise<void> {
  const competencies = await getCompetencies();
  const mine = running.get(userId) ?? new Set<string>();
  running.set(userId, mine);

  const reserved: NonNullable<ActiveDiagnostic["pending"]> = [];
  let diagnosticId = "";

  await mutateState(userId, (s) => {
    const active = s.activeDiagnostic;
    // A provider failure stops writing; the candidate is told, not left waiting.
    if (!active?.served || !active.perCompetency || active.error) return;
    diagnosticId = active.id;

    // Reservations nobody in this process is working on were orphaned by a
    // restart. Drop them so the slots are reissued.
    active.pending = (active.pending ?? []).filter((p) => mine.has(p.id));

    const department = departmentById(active.department);
    const plan = paperPlanFor(active);
    const depth = bufferDepth(active.competencyIds.length);
    const responses = active.responses ?? [];
    let capacity = MAX_CONCURRENT - mine.size;

    const state = active.competencyIds.map((id) => {
      const items = active.items.filter((i) => i.competencyId === id);
      const pending = active.pending!.filter((p) => p.competencyId === id).length;
      const skipped = active.skipped?.[id] ?? 0;
      const unserved = items.filter((i) => !active.served!.includes(i.id)).length;
      return { id, need: quotaFor(active, id) - items.length - pending - skipped, buffer: unserved + pending };
    });

    // Emptiest buffers first, so no competency is starved while another fills up.
    for (const c of state.sort((a, b) => a.buffer - b.buffer)) {
      const competency = competencies.find((x) => x.id === c.id);
      if (!competency) continue;
      let launch = Math.min(c.need, depth - c.buffer);
      while (launch-- > 0 && capacity-- > 0) {
        const filled =
          active.items.length + active.pending!.length +
          Object.values(active.skipped ?? {}).reduce((sum, n) => sum + n, 0);
        // Starts at the role's target level for this competency, then adapts.
        const level = nextDifficulty(responses.filter((r) => r.competencyId === c.id), active.startLevels?.[c.id]);
        const tier = chooseTier({ level, plan, counts: tierCounts(active), slotsLeft: plan.total - filled });
        const used = [...active.items.map(typeOf), ...active.pending!.map((p) => p.type)];
        const type = chooseType({ tier, department, used });
        const reservation = {
          id: `q-${randomUUID().slice(0, 10)}`,
          competencyId: c.id,
          tier,
          type,
          difficulty: level,
          startedAt: new Date().toISOString(),
        };
        active.pending!.push(reservation);
        reserved.push(reservation);
      }
    }
  });

  for (const reservation of reserved) {
    mine.add(reservation.id);
    void write(userId, diagnosticId, reservation, ctx).finally(() => {
      mine.delete(reservation.id);
      pump(userId, ctx);
    });
  }
}

/** Writes one reserved question and files it — or a fallback — into the run. */
async function write(
  userId: string,
  diagnosticId: string,
  reservation: NonNullable<ActiveDiagnostic["pending"]>[number],
  ctx: PumpContext,
): Promise<void> {
  const [state, competencies, bank] = await Promise.all([getState(userId), getCompetencies(), getQuestions()]);
  const active = state.activeDiagnostic;
  const competency = competencies.find((c) => c.id === reservation.competencyId);
  if (!active || active.id !== diagnosticId || !competency) return;

  const department = departmentById(active.department);
  // Questions from this paper and from the candidate's earlier attempts: a
  // retake gets new questions, not the old ones reworded.
  const asked = [
    ...active.items.filter((i) => i.competencyId === competency.id),
    ...state.assessments.flatMap((r) => r.items ?? []).filter((i) => i.competencyId === competency.id),
  ].map((i) => i.stem);
  const request = {
    competency,
    department,
    orgDepartment: orgDepartmentById(active.orgDepartment),
    roleName: active.roleName,
    difficulty: reservation.difficulty,
    subSkill: nextSubSkill(competency, active),
    bank,
    avoid: [...new Set(asked)].slice(0, 30),
    seed: reservation.id.slice(2),
    id: reservation.id,
  };

  let providerDown: string | null = null;
  const attempt = async (input: Parameters<typeof generateQuestion>[0]) => {
    if (providerDown) return null;
    try {
      return await generateQuestion(input, { tenantId: ctx.tenantId, userId });
    } catch (error) {
      if (!(error instanceof ProviderUnavailable)) throw error;
      console.error("[diagnostic] AI provider rejected the request:", error.message);
      providerDown = error.message;
      return null;
    }
  };

  let item: AssessmentItem | null = await attempt({
    ...request,
    type: reservation.type,
    written: reservation.type === "chat_reply" && Math.random() < WRITTEN_CHAT_SHARE,
  });
  let fellBack = false;

  // First fallback: an approved bank question on this competency the
  // candidate has not seen, nearest in level, same tier where possible.
  if (!item) {
    const seen = new Set([...active.items.map((i) => i.stem), ...asked]);
    const candidates = bank
      .filter((b) => b.competencyId === competency.id && !seen.has(b.stem))
      .sort(
        (a, b) =>
          Math.abs(a.difficulty - reservation.difficulty) - Math.abs(b.difficulty - reservation.difficulty) ||
          Number(tierOf(b) === reservation.tier) - Number(tierOf(a) === reservation.tier),
      );
    if (candidates[0]) {
      item = { ...candidates[0], id: `${reservation.id}-bank`, source: "bank" };
      fellBack = true;
    }
  }

  // Second fallback: a plain single-best-answer, which almost never fails.
  if (!item && reservation.type !== "single_best") {
    item = await attempt({ ...request, type: "single_best", id: `${reservation.id}-sb` });
  }

  await mutateState(userId, (s) => {
    const current = s.activeDiagnostic;
    if (!current || current.id !== diagnosticId) return;
    current.pending = (current.pending ?? []).filter((p) => p.id !== reservation.id);
    if (providerDown && !item) {
      // Not a skipped slot: the slot is fine, the provider is not. Leave the
      // paper's length alone and stop, so it can be resumed once fixed.
      current.error = PROVIDER_ERROR;
      current.errorAt = new Date().toISOString();
      return;
    }
    if (item) {
      current.items.push(item);
      if (fellBack && !current.fellBackTo.includes(competency.id)) current.fellBackTo.push(competency.id);
    } else {
      // Nothing could fill the slot. The paper gets shorter rather than
      // stalling; the competency is still measured on what it did get.
      current.skipped = { ...(current.skipped ?? {}), [competency.id]: (current.skipped?.[competency.id] ?? 0) + 1 };
    }
  });
}

/** How the paper is going, for the status and next actions. */
export function paperProgress(active: ActiveDiagnostic) {
  const skippedTotal = Object.values(active.skipped ?? {}).reduce((s, n) => s + n, 0);
  const planned = active.competencyIds.reduce((sum, id) => sum + quotaFor(active, id), 0);
  const total = Math.max(0, planned - skippedTotal);
  const answered = active.responses?.length ?? 0;
  const served = new Set(active.served ?? []);
  const ready = active.competencyIds.filter((id) =>
    active.items.some((i) => i.competencyId === id && !served.has(i.id)),
  );
  return {
    total,
    answered,
    ready,
    pending: active.pending?.length ?? 0,
    // Every slot answered — or every slot that could be filled, if some could not.
    done: total > 0 ? answered >= total : answered > 0,
  };
}

/* ======================= Evaluating a finished run ==================== */

/**
 * The agent's reading of the answers takes about forty seconds. Blocking the
 * submit on it is the wrong trade: the candidate has just answered twenty
 * questions and is owed their levels immediately, and the levels do not
 * depend on the agent at all — they come from difficulty-weighted arithmetic
 * that has already run by this point.
 *
 * So the run is saved and returned first, and the sub-skill diagnosis is
 * patched in when it lands. The results screen shows the numbers straight
 * away and fills in the judgement underneath.
 */
const evaluating = new Set<string>();

export function isEvaluating(userId: string): boolean {
  return evaluating.has(userId);
}

export function startEvaluation(
  userId: string,
  runId: string,
  competencies: Competency[],
  roleTargets: Record<string, ProficiencyLevel>,
  tenantId: string,
): void {
  const key = `${userId}:${runId}`;
  if (evaluating.has(key)) return;
  evaluating.add(key);

  void (async () => {
    try {
      // Read the run back rather than taking it as an argument: it is
      // already persisted, and this keeps the job's view of the answers the
      // same as the one the candidate will see.
      const { getState } = await import("../store");
      const state = await getState(userId);
      const run = state.assessments.find((r) => r.id === runId);
      if (!run?.items) return;

      const evaluation = await evaluateRun(
        {
          competencies,
          items: run.items,
          responses: run.responses,
          results: run.results,
          roleTargets,
        },
        { tenantId, userId },
      );

      await mutateState(userId, (s) => {
        const target = s.assessments.find((r) => r.id === runId);
        if (target) target.evaluation = evaluation;
      });
    } catch (error) {
      // The measurement stands on its own — strengths and gaps are already
      // derived from the responses. Losing the agent's reading degrades the
      // diagnosis; it must not invalidate the result.
      console.warn(
        "[diagnostic] evaluation failed, the computed result stands:",
        error instanceof Error ? error.message : error,
      );
      await mutateState(userId, (s) => {
        const target = s.assessments.find((r) => r.id === runId);
        if (target) target.evaluationFailed = true;
      }).catch(() => {});
    } finally {
      evaluating.delete(key);
    }
  })();
}

/** True while this specific run is still being read by the agent. */
export function isEvaluatingRun(userId: string, runId: string): boolean {
  return evaluating.has(`${userId}:${runId}`);
}

export type { AssessmentRun };
