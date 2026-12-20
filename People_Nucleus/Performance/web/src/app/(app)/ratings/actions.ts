"use server";

import { refresh } from "next/cache";

import { apiClient } from "@/lib/api/server";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";
import type { components } from "@/lib/api/schema";
import {
  ADJUSTMENT_FIELDS,
  CLOSE_FLAG_FIELDS,
  CONSULTATION_FIELDS,
  DECISION_FIELDS,
  EXCLUSION_FIELDS,
  GIVE_FIELDS,
  LEAVE_FIELDS,
  LEVEL_FIELDS,
  PANEL_FIELDS,
  RULING_FIELDS,
  answersFrom,
  type AdjustmentValues,
  type CloseFlagValues,
  type ConsultationValues,
  type DecisionValues,
  type ExclusionValues,
  type GiveValues,
  type LeaveValues,
  type LevelValues,
  type PanelValues,
  type RulingValues,
} from "@/lib/ratings";

import type { ActionResult } from "../scorecards/actions";

/**
 * Rating writes (plans R3-2A and R3-2D). Who may propose, change, approve,
 * send back, answer, sign off, lock, assess, dispute or decide, and every
 * rule of each, are the backend's:
 * these send the answers with an Idempotency-Key (T-14) and turn a refusal
 * into messages. Every change to a rating carries its reason.
 */

type GiveBody = components["schemas"]["GiveIn"];
type AdjustmentBody = components["schemas"]["AdjustmentIn"];
type LevelBody = components["schemas"]["LevelIn"];
type DecisionBody = components["schemas"]["DecisionIn"];
type LeaveBody = components["schemas"]["LeaveIn"];
type CloseFlagBody = components["schemas"]["CloseFlagIn"];

export type GiveState = FormState<GiveValues>;
export type CommentState = FormState<{ comment: string }>;
export type ConsultationState = FormState<ConsultationValues>;
export type AdjustmentState = FormState<AdjustmentValues>;
export type RulingState = FormState<RulingValues>;
export type LevelState = FormState<LevelValues>;
export type ReasonState = FormState<{ reason: string }>;
export type DecisionState = FormState<DecisionValues>;
export type PanelState = FormState<PanelValues>;
export type StatementState = FormState<{ statement: string }>;
export type ExclusionState = FormState<ExclusionValues>;
export type LeaveState = FormState<LeaveValues>;
export type ResponseState = FormState<{ response: string }>;
export type NoteState = FormState<{ note: string }>;
export type AnswersState = FormState<Record<string, string>>;
export type ConcernState = FormState<{ concern: string }>;
export type CloseFlagState = FormState<CloseFlagValues>;

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

const UNREACHABLE: ActionResult = {
  ok: false,
  message: "The service is not responding. Try again in a few minutes.",
};

function refusal(error: unknown): ActionResult {
  const problem = error as
    { detail?: string | null; title?: string } | undefined;
  return {
    ok: false,
    message: problem?.detail || problem?.title || "That could not be done.",
  };
}

type Person = { year: number; personRef: string };

/** Propose, adjust or calibrate a rating: a new version, with its reason. */
export async function giveRating(
  target: Person,
  previous: GiveState,
  formData: FormData,
): Promise<GiveState> {
  const values = readValues(formData, GIVE_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/versions",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: {
          code: values.code as GiveBody["code"],
          reason_code: values.reason_code as GiveBody["reason_code"],
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { code: "", reason_code: "", reason: "" },
      `Saved: ${data.code} (version ${data.versions[0]?.version_no}).`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The manager's "how" against the Manifesto criteria (A-191). */
export async function saveManagerAssessment(
  target: Person & { count: number },
  previous: AnswersState,
  formData: FormData,
): Promise<AnswersState> {
  const answers = answersFrom(
    { get: (name) => String(formData.get(name) ?? "") },
    target.count,
  );
  try {
    const api = await apiClient();
    const { data, error } = await api.PUT(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/manager-assessment",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: { answers },
      },
    );
    if (!data) return formFailure(previous, previous.values, error);
    refresh();
    return formSuccess(previous, previous.values, "Saved.");
  } catch {
    return formUnreachable(previous, previous.values);
  }
}

/** The person's own "how" (A-191). */
export async function saveSelfAssessment(
  target: { year: number; count: number },
  previous: AnswersState,
  formData: FormData,
): Promise<AnswersState> {
  const answers = answersFrom(
    { get: (name) => String(formData.get(name) ?? "") },
    target.count,
  );
  try {
    const api = await apiClient();
    const { data, error } = await api.PUT(
      "/api/v1/ratings/{plan_year}/mine/self-assessment",
      {
        params: { path: { plan_year: target.year }, header: key() },
        body: { answers },
      },
    );
    if (!data) return formFailure(previous, previous.values, error);
    refresh();
    return formSuccess(
      previous,
      previous.values,
      "Saved. Your manager reads it when they rate you.",
    );
  } catch {
    return formUnreachable(previous, previous.values);
  }
}

/** The manager's level for a qualitative KPI, with a reason (A-190). */
export async function setKpiLevel(
  target: Person & { kpiId: string },
  previous: LevelState,
  formData: FormData,
): Promise<LevelState> {
  const values = readValues(formData, LEVEL_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.PUT(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/kpi-levels/{kpi_id}",
      {
        params: {
          path: {
            plan_year: target.year,
            person_ref: target.personRef,
            kpi_id: target.kpiId,
          },
          header: key(),
        },
        body: {
          level: values.level as LevelBody["level"],
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { ...values, reason: "" }, "Saved.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The HRBP leaves a person out of this year's ratings, or brings them back. */
export async function setExclusion(
  target: Person,
  previous: ExclusionState,
  formData: FormData,
): Promise<ExclusionState> {
  const values = readValues(formData, EXCLUSION_FIELDS);
  const excluded = values.excluded === "true";
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/exclusion",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: { excluded, reason: values.reason },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { ...values, reason: "" },
      excluded ? "Left out of this year's ratings." : "Rated again this year.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The person acknowledges their released rating, with an optional reply. */
export async function acknowledgeRating(
  year: number,
  previous: ResponseState,
  formData: FormData,
): Promise<ResponseState> {
  const values = readValues(formData, ["response"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/mine/acknowledge",
      {
        params: { path: { plan_year: year }, header: key() },
        body: { response: values.response.trim() ? values.response : null },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { response: "" }, "Acknowledged.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The person disputes their rating within the days allowed (A-197). */
export async function disputeRating(
  year: number,
  previous: ReasonState,
  formData: FormData,
): Promise<ReasonState> {
  const values = readValues(formData, ["reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/mine/dispute",
      {
        params: { path: { plan_year: year }, header: key() },
        body: { reason: values.reason },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { reason: "" },
      "Dispute raised. Your rating and pay are frozen until the outcome.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The CPO appoints the panel: an HRBP and a senior leader (A-321, A-322). */
export async function appointPanel(
  target: Person,
  previous: PanelState,
  formData: FormData,
): Promise<PanelState> {
  const values = readValues(formData, PANEL_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/dispute/panel",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: { hrbp_ref: values.hrbp_ref, leader_ref: values.leader_ref },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { hrbp_ref: "", leader_ref: "" },
      "Panel appointed. Both members and the person have been told.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The manager's statement for the panel, given once (the matrix's S8). */
export async function giveStatement(
  target: Person,
  previous: StatementState,
  formData: FormData,
): Promise<StatementState> {
  const values = readValues(formData, ["statement"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/dispute/statement",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: { statement: values.statement },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { statement: "" }, "Statement given.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The outcome, final: the panel's HRBP records it, or the Group CEO
 * decides for a head of department or above (A-321). */
export async function decideDispute(
  target: Person,
  previous: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const values = readValues(formData, DECISION_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/dispute/decide",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: {
          outcome: values.outcome as DecisionBody["outcome"],
          code: values.code ? (values.code as DecisionBody["code"]) : null,
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { outcome: "", code: "", reason: "" },
      "Outcome recorded. It is final; the person and their manager have been told.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The old manager's hand-over note (A-198). */
export async function writeHandover(
  handoverId: string,
  previous: NoteState,
  formData: FormData,
): Promise<NoteState> {
  const values = readValues(formData, ["note"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.PUT(
      "/api/v1/ratings/handovers/{handover_id}",
      {
        params: { path: { handover_id: handoverId }, header: key() },
        body: { note: values.note },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, values, "Saved.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The HRBP records long leave (A-199); the rule for it waits for Legal. */
export async function recordLeave(
  previous: LeaveState,
  formData: FormData,
): Promise<LeaveState> {
  const values = readValues(formData, LEAVE_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/ratings/leave", {
      params: { header: key() },
      body: {
        person_ref: values.person_ref,
        kind: values.kind as LeaveBody["kind"],
        starts_on: values.starts_on,
        ends_on: values.ends_on,
        note: values.note.trim() ? values.note : null,
      },
    });
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { ...values, kind: "", starts_on: "", ends_on: "", note: "" },
      "Leave recorded.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

export async function withdrawLeave(
  leaveId: string,
  previous: ReasonState,
  formData: FormData,
): Promise<ReasonState> {
  const values = readValues(formData, ["reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/leave/{leave_id}/withdraw",
      {
        params: { path: { leave_id: leaveId }, header: key() },
        body: { reason: values.reason },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { reason: "" }, "Withdrawn.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The unit CXO marks their unit calibrated (A-194). */
export async function markUnitCalibrated(
  year: number,
  unitRef: string,
): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/units/{unit_ref}/calibrate",
      {
        params: { path: { plan_year: year, unit_ref: unitRef }, header: key() },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: "Unit marked calibrated." };
  } catch {
    return UNREACHABLE;
  }
}

/** The HOD approves their department (S2, A-313). */
export async function markDepartmentCalibrated(
  year: number,
): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/department/calibrate",
      { params: { path: { plan_year: year }, header: key() } },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: "Department approved." };
  } catch {
    return UNREACHABLE;
  }
}

/** A rating back to the stage below, with a comment (A-316). */
export async function sendRatingBack(
  target: Person,
  previous: CommentState,
  formData: FormData,
): Promise<CommentState> {
  const values = readValues(formData, ["comment"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/send-back",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: { comment: values.comment },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { comment: "" }, "Sent back.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The manager's answer on the HOD's change to their team (A-316). */
export async function answerConsultation(
  target: Person,
  previous: ConsultationState,
  formData: FormData,
): Promise<ConsultationState> {
  const values = readValues(formData, CONSULTATION_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/consultation",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: {
          agree: values.agree === "true",
          comment: values.comment.trim() || null,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { agree: "", comment: "" }, "Answer saved.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The CPO proposes a change at the leadership table (A-314). */
export async function proposeRatingChange(
  target: Person,
  previous: AdjustmentState,
  formData: FormData,
): Promise<AdjustmentState> {
  const values = readValues(formData, ADJUSTMENT_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/adjustments",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: {
          code: values.code as AdjustmentBody["code"],
          reason_code: values.reason_code as AdjustmentBody["reason_code"],
          comment: values.comment,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { code: "", reason_code: "", comment: "" },
      "Change proposed.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

type Proposal = { year: number; adjustmentId: string };

/** The unit CXO agrees with the CPO's proposed change, or not (A-314). */
export async function answerRatingChange(
  target: Proposal,
  previous: ConsultationState,
  formData: FormData,
): Promise<ConsultationState> {
  const values = readValues(formData, CONSULTATION_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/adjustments/{adjustment_id}/answer",
      {
        params: {
          path: {
            plan_year: target.year,
            adjustment_id: target.adjustmentId,
          },
          header: key(),
        },
        body: {
          agree: values.agree === "true",
          comment: values.comment.trim() || null,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { agree: "", comment: "" }, "Answer saved.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The Group CEO's ruling on a change the unit CXO did not agree (A-314). */
export async function ruleOnRatingChange(
  target: Proposal,
  previous: RulingState,
  formData: FormData,
): Promise<RulingState> {
  const values = readValues(formData, RULING_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/adjustments/{adjustment_id}/ruling",
      {
        params: {
          path: {
            plan_year: target.year,
            adjustment_id: target.adjustmentId,
          },
          header: key(),
        },
        body: { uphold: values.uphold === "true", comment: values.comment },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { uphold: "", comment: "" }, "Ruling saved.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The CPO withdraws a proposed change still waiting (A-314). */
export async function withdrawRatingChange(
  year: number,
  adjustmentId: string,
): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/adjustments/{adjustment_id}/withdraw",
      {
        params: {
          path: { plan_year: year, adjustment_id: adjustmentId },
          header: key(),
        },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: "Proposed change withdrawn." };
  } catch {
    return UNREACHABLE;
  }
}

/** The Group CEO signs off the leadership table (S4, A-314). */
export async function markEltCalibrated(year: number): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/elt-calibrate",
      { params: { path: { plan_year: year }, header: key() } },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: "Signed off." };
  } catch {
    return UNREACHABLE;
  }
}

/** The CPO locks the year's ratings, once (A-195). */
export async function lockRatings(year: number): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/ratings/{plan_year}/lock", {
      params: { path: { plan_year: year }, header: key() },
    });
    if (!data) return refusal(error);
    refresh();
    return {
      ok: true,
      message: "Ratings locked. Each person sees theirs from the release date.",
    };
  } catch {
    return UNREACHABLE;
  }
}

/** Rewards or the CPO runs the four-fifths test on the ratings, or (plan
 * R3-4B, A-259) the pay review's increases, as they stand (plan R3-2C,
 * A-253). The backend keeps the report. */
export async function runFairnessTest(
  year: number,
  kind: "ratings" | "increments" = "ratings",
): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/fairness",
      {
        params: {
          path: { plan_year: year },
          query: { kind },
          header: key(),
        },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: "The fairness test has run." };
  } catch {
    return UNREACHABLE;
  }
}

// ---- the guardrails (plan R3-2D slice 2) ----------------------------------

/** Evidence before opinion: the proposer opens the person's evidence pack
 * before proposing; the backend keeps that they did. */
export async function openEvidencePack(target: Person): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/evidence/opened",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: "Evidence pack opened." };
  } catch {
    return UNREACHABLE;
  }
}

/** The HRBP covering the person acknowledges a change (8c), with an
 * optional comment; they cannot refuse it. */
export async function acknowledgeRatingChange(
  target: { year: number; scrutinyId: string },
  previous: CommentState,
  formData: FormData,
): Promise<CommentState> {
  const values = readValues(formData, ["comment"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/scrutiny/{scrutiny_id}/acknowledge",
      {
        params: {
          path: { plan_year: target.year, scrutiny_id: target.scrutinyId },
          header: key(),
        },
        body: { comment: values.comment.trim() || null },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { comment: "" }, "Acknowledged.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The HRBP records a concern; it travels to the next stage (8d). */
export async function raiseRatingConcern(
  target: Person,
  previous: ConcernState,
  formData: FormData,
): Promise<ConcernState> {
  const values = readValues(formData, ["concern"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/people/{person_ref}/concerns",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: { concern: values.concern },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    const stage = data.concerns[0]?.for_stage_words;
    return formSuccess(
      previous,
      { concern: "" },
      stage
        ? `Concern recorded for ${stage.toLowerCase()}.`
        : "Concern recorded.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The owner of the stage a concern travelled to closes it with a note. */
export async function closeRatingConcern(
  target: { year: number; concernId: string },
  previous: NoteState,
  formData: FormData,
): Promise<NoteState> {
  const values = readValues(formData, ["note"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/concerns/{concern_id}/close",
      {
        params: {
          path: { plan_year: target.year, concern_id: target.concernId },
          header: key(),
        },
        body: { note: values.note },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { note: "" }, "Concern closed.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Whoever holds the rating's stage closes a flag: acted on or dismissed,
 * with one line. */
export async function closeRatingFlag(
  target: { year: number; flagId: string },
  previous: CloseFlagState,
  formData: FormData,
): Promise<CloseFlagState> {
  const values = readValues(formData, CLOSE_FLAG_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/ratings/{plan_year}/flags/{flag_id}/close",
      {
        params: {
          path: { plan_year: target.year, flag_id: target.flagId },
          header: key(),
        },
        body: {
          outcome: values.outcome as CloseFlagBody["outcome"],
          note: values.note,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { outcome: "", note: "" }, "Flag closed.");
  } catch {
    return formUnreachable(previous, values);
  }
}
