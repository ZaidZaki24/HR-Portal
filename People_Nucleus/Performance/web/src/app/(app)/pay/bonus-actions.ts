"use server";

import { refresh } from "next/cache";

import { apiClient } from "@/lib/api/server";
import {
  ACKNOWLEDGEMENT_FIELDS,
  DECISION_FIELDS,
  EXCEPTION_FIELDS,
  LEAVER_FIELDS,
  RECOVERY_FIELDS,
  TARGET_FIELDS,
  peopleText,
  runLabel,
  type AcknowledgementValues,
  type DecisionValues,
  type ExceptionValues,
  type LeaverValues,
  type RecoveryValues,
  type RunMode,
  type TargetValues,
} from "@/lib/bonus";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";
import type { components } from "@/lib/api/schema";

import type { ActionResult } from "../scorecards/actions";

/**
 * Bonus writes (plan R3-3A). Who may take the snapshot, run the bonus,
 * bring someone in or leave them out, mark a leaver or set an own target,
 * and every rule of each, are the backend's: these send the answers with an
 * Idempotency-Key (T-14) and turn a refusal into messages. Every change to
 * a person's bonus carries its reason.
 */

type ExceptionBody = components["schemas"]["BonusExceptionIn"];
type LeaverBody = components["schemas"]["BonusLeaverIn"];
type DecisionBody = components["schemas"]["BonusDecisionIn"];
type RecoveryBody = components["schemas"]["BonusRecoveryIn"];

export type ExceptionState = FormState<ExceptionValues>;
export type LeaverState = FormState<LeaverValues>;
export type TargetState = FormState<TargetValues>;
export type DecisionState = FormState<DecisionValues>;
export type RecoveryState = FormState<RecoveryValues>;
export type AcknowledgementState = FormState<AcknowledgementValues>;

type Person = { year: number; personRef: string };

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

/** Rewards' eligibility snapshot of the year (A-201). */
export async function takeBonusSnapshot(year: number): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/snapshots",
      { params: { path: { plan_year: year }, header: key() } },
    );
    if (!data) return refusal(error);
    refresh();
    const waiting = data.waiting
      ? ` ${data.waiting} waiting for the HRBP.`
      : "";
    return {
      ok: true,
      message: `Snapshot ${data.snapshot_no} taken: ${data.eligible} of ${peopleText(data.people)} in the bonus.${waiting}`,
    };
  } catch {
    return UNREACHABLE;
  }
}

/** Rewards runs the bonus over the newest snapshot (A-211). */
export async function runBonus(
  year: number,
  mode: RunMode,
): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/runs",
      {
        params: { path: { plan_year: year }, header: key() },
        body: { mode },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return {
      ok: true,
      message: `${runLabel(data)} done: ${data.calculated} calculated, ${data.stopped} not calculated.`,
    };
  } catch {
    return UNREACHABLE;
  }
}

/** The HRBP brings the person in, leaves them out, or undoes it (A-208). */
export async function setBonusException(
  target: Person,
  previous: ExceptionState,
  formData: FormData,
): Promise<ExceptionState> {
  const values = readValues(formData, EXCEPTION_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/people/{person_ref}/exception",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: {
          effect: values.effect as ExceptionBody["effect"],
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { effect: "", reason: "" },
      "Saved. It counts from Rewards' next snapshot.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The HRBP marks a leaver a good leaver or resigned (A-206). */
export async function markBonusLeaver(
  target: Person,
  previous: LeaverState,
  formData: FormData,
): Promise<LeaverState> {
  const values = readValues(formData, LEAVER_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/people/{person_ref}/leaver",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: {
          kind: values.kind as LeaverBody["kind"],
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { kind: "", reason: "" },
      "Saved. It counts from Rewards' next snapshot.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Rewards sets the person's own target, or puts them back on the tier's (A-201). */
export async function setBonusTarget(
  target: Person,
  previous: TargetState,
  formData: FormData,
): Promise<TargetState> {
  const values = readValues(formData, TARGET_FIELDS);
  const percent = values.target_percent.trim();
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/people/{person_ref}/target",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: {
          target_percent: percent === "" ? null : percent,
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { target_percent: "", reason: "" },
      percent === ""
        ? "Saved: back on the tier's target from the next run."
        : "Saved. The next run uses it.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

// ---- plan R3-3C (A-247 to A-249) --------------------------------------------

/** A People Committee member approves or rejects the run that waits (A-247). */
export async function decideBonusRun(
  target: { year: number; runNo: number },
  previous: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const values = readValues(formData, DECISION_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/runs/{run_no}/decision",
      {
        params: {
          path: { plan_year: target.year, run_no: target.runNo },
          header: key(),
        },
        body: {
          decision: values.decision as DecisionBody["decision"],
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { decision: "", reason: "" },
      data.decision === "approved"
        ? `Run ${data.run_no} approved. Rewards and the CPO have been told.`
        : `Run ${data.run_no} rejected. Rewards and the CPO have been told.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The CPO decides whether an overpaid amount is recovered (A-249, D-I). */
export async function decideBonusRecovery(
  target: { year: number; runNo: number; personRef: string },
  previous: RecoveryState,
  formData: FormData,
): Promise<RecoveryState> {
  const values = readValues(formData, RECOVERY_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/runs/{run_no}/people/{person_ref}/recovery",
      {
        params: {
          path: {
            plan_year: target.year,
            run_no: target.runNo,
            person_ref: target.personRef,
          },
          header: key(),
        },
        body: {
          decision: values.decision as RecoveryBody["decision"],
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { decision: "", reason: "" },
      "Decision saved. It is a record: nothing is paid or taken back here.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The person acknowledges their bonus letter once (A-248). */
export async function acknowledgeBonusLetter(
  year: number,
  previous: AcknowledgementState,
  formData: FormData,
): Promise<AcknowledgementState> {
  const values = readValues(formData, ACKNOWLEDGEMENT_FIELDS);
  const response = values.response.trim();
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/letter/acknowledgement",
      {
        params: { path: { plan_year: year }, header: key() },
        body: { response: response === "" ? null : response },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { response: "" }, "Acknowledged.");
  } catch {
    return formUnreachable(previous, values);
  }
}
