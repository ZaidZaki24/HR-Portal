import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { formatDay } from "./format";
import {
  apiSchema,
  optionalText,
  requiredChoice,
  requiredDate,
  requiredText,
} from "./form-rules";

/**
 * Ratings (plan R3-2A; plain BRD section 8; A-189 to A-200; plan R3-2D, the
 * Calibration Authority Matrix, A-313 to A-318). Who is rated, who may
 * propose, change, approve, send back, sign off, lock, see or dispute a
 * rating, the rating window, the comment's length, the release date and the
 * "what" score are the backend's: these screens show what the API returns
 * (`sees_*`, `can_*`, `allowed_actions`), and the forms check fixed rules
 * only (the reason codes are a fixed list). EE, ME, NI and U are never
 * expanded (CLAUDE.md).
 */

export type RatingsOverview = components["schemas"]["RatingsOverview"];
export type MyRating = components["schemas"]["MyRatingOut"];
export type RatingRow = components["schemas"]["RatingRowOut"];
export type RatingDetail = components["schemas"]["RatingDetailOut"];
export type RatingCycle = components["schemas"]["RatingCycle"];
export type RatingVersion = components["schemas"]["RatingVersionOut"];
export type Assessment = components["schemas"]["AssessmentOut"];
export type Criteria = components["schemas"]["CriteriaOut"];
export type WhatScore = components["schemas"]["WhatOut"];
export type KpiScore = components["schemas"]["KpiScoreOut"];
export type Dispute = components["schemas"]["DisputeOut"];
// Plan R3-2D slice 3 (A-319, A-321, A-322).
export type DisputeSummary = components["schemas"]["DisputeSummaryOut"];
export type PanelCandidates = components["schemas"]["PanelCandidatesOut"];
export type TimeBox = components["schemas"]["TimeBoxOut"];
export type Handover = components["schemas"]["HandoverOut"];
export type Leave = components["schemas"]["RatingLeaveOut"];
export type UnitStep = components["schemas"]["UnitOut"];
export type DepartmentStep = components["schemas"]["DepartmentOut"];
export type RatingTotal = components["schemas"]["RatingTotalOut"];
export type SendBack = components["schemas"]["SendBackOut"];
export type Consultation = components["schemas"]["ConsultationOut"];
export type Adjustment = components["schemas"]["AdjustmentOut"];
// The matrix's guardrails (plan R3-2D slice 2).
export type Scrutiny = components["schemas"]["ScrutinyOut"];
export type Concern = components["schemas"]["ConcernOut"];
export type GuardrailsWaiting = components["schemas"]["GuardrailsWaiting"];
export type GuardrailReport = components["schemas"]["GuardrailReport"];
type GiveBody = components["schemas"]["GiveIn"];
type SendBackBody = components["schemas"]["SendBackIn"];
type ConsultationBody = components["schemas"]["ConsultationIn"];
type AdjustmentBody = components["schemas"]["AdjustmentIn"];
type AdjustmentAnswerBody = components["schemas"]["AdjustmentAnswerIn"];
type RulingBody = components["schemas"]["AdjustmentRulingIn"];
type LevelBody = components["schemas"]["LevelIn"];
type ExclusionBody = components["schemas"]["ExclusionIn"];
type AcknowledgeBody = components["schemas"]["AcknowledgeIn"];
type DisputeBody = components["schemas"]["DisputeIn"];
type DecisionBody = components["schemas"]["DecisionIn"];
type PanelBody = components["schemas"]["PanelIn"];
type StatementBody = components["schemas"]["StatementIn"];
type HandoverBody = components["schemas"]["HandoverIn"];
type LeaveBody = components["schemas"]["LeaveIn"];
type WithdrawBody = components["schemas"]["WithdrawIn"];
type AssessmentBody = components["schemas"]["AssessmentIn"];
type AcknowledgeChangeBody = components["schemas"]["AcknowledgeChangeIn"];
type ConcernBody = components["schemas"]["ConcernIn"];
type CloseConcernBody = components["schemas"]["CloseConcernIn"];
type CloseFlagBody = components["schemas"]["CloseFlagIn"];

export type RatingCode = GiveBody["code"];
export type ReasonCode = GiveBody["reason_code"];
export type KpiLevel = LevelBody["level"];

export const REASON_MAX = 1000;
export const COMMENT_MAX = 2000;
export const RESPONSE_MAX = 2000;
export const HANDOVER_MAX = 4000;
export const NOTE_MAX = 1000;

export const RATING_TABS = [
  { id: "mine", label: "My rating" },
  { id: "people", label: "People" },
  { id: "cycle", label: "Cycle" },
  { id: "calibration", label: "Calibration" },
  { id: "disputes", label: "Disputes" },
  { id: "fairness", label: "Fairness" },
] as const;
export type RatingTab = (typeof RATING_TABS)[number]["id"];

/** The tabs this person may open, from the API's overview. */
export function tabsFor(overview: RatingsOverview): RatingTab[] {
  const tabs: RatingTab[] = [];
  if (overview.rated) tabs.push("mine");
  if (overview.sees_people) tabs.push("people");
  if (overview.sees_cycle) tabs.push("cycle");
  if (overview.sees_calibration) tabs.push("calibration");
  if (overview.sees_disputes) tabs.push("disputes");
  if (overview.sees_fairness) tabs.push("fairness");
  return tabs;
}

/** The rating window in words; open or closed comes from the API. */
export function windowText(overview: RatingsOverview): string {
  const window = overview.window;
  if (!window) return "The rating window is not set.";
  const dates = `${formatDay(window.opens)} to ${formatDay(window.closes)}`;
  return overview.window_open
    ? `Rating window open: ${dates}.`
    : `Rating window closed (${dates}).`;
}

/** Where the year stands: locked and released are the API's. */
export function yearText(overview: RatingsOverview): string {
  const year = overview.plan_year;
  if (!overview.set_up) return `Plan year ${year} is not set up.`;
  const release = overview.release_on
    ? overview.released
      ? `Released on ${formatDay(overview.release_on)}.`
      : `Release date ${formatDay(overview.release_on)}.`
    : "No release date yet.";
  return overview.locked
    ? `${year} ratings are locked. ${release}`
    : `${year} ratings are open. ${release}`;
}

export const RATING_CODES = ["EE", "ME", "NI", "U"] as const;

/**
 * The matrix's reason codes (section 8, A-316), in its order: a proposal
 * rests on the evidence or the role's scope; a change may also give
 * consistency with peers or the distribution. PROTECT and SENDBACK are set by
 * the system, never chosen.
 */
export const REASON_CODES = [
  "EVID-KPI",
  "EVID-HOW",
  "EVID-NEW",
  "CONSIST",
  "DIST",
  "SCOPE",
] as const satisfies readonly ReasonCode[];
export const PROPOSAL_REASON_CODES = [
  "EVID-KPI",
  "EVID-HOW",
  "EVID-NEW",
  "SCOPE",
] as const satisfies readonly ReasonCode[];
export const REASON_CODE_LABELS: Record<ReasonCode, string> = {
  "EVID-KPI": "Evidence: KPI results",
  "EVID-HOW": "Evidence: how the work was done",
  "EVID-NEW": "Evidence: new information",
  CONSIST: "Consistency with peers",
  DIST: "Distribution",
  SCOPE: "Scope of the role",
};

/** The reason codes a change at this step may give. */
export function reasonCodesFor(
  step: RatingDetail["change_step"],
): readonly ReasonCode[] {
  return step === "proposal" ? PROPOSAL_REASON_CODES : REASON_CODES;
}

/** "62 characters", with the API's minimum as a hint (the backend checks it). */
export function commentLengthText(count: number, least?: number): string {
  const typed = count === 1 ? "1 character" : `${count} characters`;
  return least ? `${typed}; at least ${least}` : typed;
}

export const MY_STAGE_LABELS: Record<MyRating["stage"], string> = {
  not_rated: "Not rated this year",
  in_progress: "In progress",
  released: "Released",
  acknowledged: "Acknowledged",
};

export const KPI_LEVELS = [
  "below_threshold",
  "threshold",
  "target",
  "stretch",
] as const;
export const KPI_LEVEL_LABELS: Record<KpiLevel, string> = {
  below_threshold: "Below threshold",
  threshold: "At threshold",
  target: "At target",
  stretch: "At stretch",
};

const KPI_STATUS_LABELS: Record<NonNullable<KpiScore["status"]>, string> = {
  scored: "Scored",
  no_actual: "No actual yet",
  levels_missing: "Threshold, target or stretch missing",
  level_missing: "Waiting for the manager's level",
};

/** A KPI's place in the "what" score, in words, never colour alone. */
export function kpiStatusLabel(kpi: KpiScore): string {
  return kpi.status ? KPI_STATUS_LABELS[kpi.status] : "Not counted";
}

/** The dispute's state in the API's words (A-321): waiting for a panel,
 * with the panel, with the Group CEO, or closed. */
export function disputeStatusLabel(dispute: Dispute): string {
  return dispute.status_words;
}

export const OUTCOMES = ["stands", "changed"] as const;
export const OUTCOME_LABELS: Record<(typeof OUTCOMES)[number], string> = {
  stands: "The rating is upheld",
  changed: "The rating is amended",
};

/** The year's disputes in total, never a name (the matrix 10c). */
export function disputeSummaryRows(
  summary: DisputeSummary,
): { label: string; value: number }[] {
  return [
    { label: "Raised", value: summary.raised },
    { label: "Waiting for a panel", value: summary.waiting_for_panel },
    { label: "With the panel", value: summary.with_panel },
    { label: "Upheld", value: summary.upheld },
    { label: "Amended", value: summary.amended },
    { label: "Decided by the Group CEO", value: summary.by_group_ceo },
  ];
}

const TIME_BOX_STATE_LABELS: Record<TimeBox["state"], string> = {
  on_time: "Within its time-box",
  overdue: "Past its time-box",
  escalated: "Two working days past: the next level and the CPO were told",
};

/** A stage's clock in words, never colour alone (A-319). */
export function timeBoxStateLabel(box: TimeBox): string {
  return TIME_BOX_STATE_LABELS[box.state];
}

export const LEAVE_KINDS = [
  "maternity",
  "paternity",
  "medical",
  "other",
] as const;
export const LEAVE_KIND_LABELS: Record<(typeof LEAVE_KINDS)[number], string> = {
  maternity: "Maternity",
  paternity: "Paternity",
  medical: "Medical",
  other: "Other",
};

/** The give form's button, by the step the API says the change is made at. */
export function giveLabel(step: RatingDetail["change_step"]): string {
  switch (step) {
    case "proposal":
      return "Propose the rating";
    case "department":
      return "Save at department calibration";
    case "unit":
      return "Save at division calibration";
    case "elt":
      return "Save at the leadership table";
    default:
      return "Save the rating";
  }
}

/** What My rating says about the stage; the release date is the API's. */
export function myStageText(
  mine: MyRating,
  releaseOn: string | null | undefined,
): string {
  switch (mine.stage) {
    case "not_rated":
      return "You are not rated this year.";
    case "in_progress":
      return releaseOn
        ? `Your rating is in progress. You see it from ${formatDay(releaseOn)}.`
        : "Your rating is in progress. You see it once the CPO releases it.";
    case "released":
      return "Your rating is released.";
    case "acknowledged":
      return "You have acknowledged your rating.";
  }
}

/** "108.00%" as the API sent it, or the words for no score. */
export function scoreText(score: string | null | undefined): string {
  return score ? `${score}%` : "No score yet";
}

/** "1 person" or "3 people", for the cycle's counts. */
export function peopleText(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}

/** The unit's step in words: its counts are the API's. */
export function unitStepText(unit: UnitStep): string {
  const parts = [`${peopleText(unit.rated)} rated`];
  if (unit.waiting) {
    parts.push(`${unit.waiting} with the manager or the head of department`);
  }
  if (unit.proposed) parts.push(`${unit.proposed} at division calibration`);
  if (unit.calibrated) parts.push(`${unit.calibrated} approved`);
  return parts.join(", ");
}

/** The department's step in words (S2, A-313): its counts are the API's. */
export function departmentStepText(department: DepartmentStep): string {
  const parts = [`${peopleText(department.rated)} rated`];
  if (department.waiting) {
    parts.push(`${department.waiting} with their manager`);
  }
  if (department.at_department) {
    parts.push(`${department.at_department} waiting for your approval`);
  }
  if (department.approved) parts.push(`${department.approved} approved`);
  return parts.join(", ");
}

/** What waits for this person in the year's ratings, in words; none: []. */
export function waitingTexts(overview: RatingsOverview): string[] {
  const waits = overview.waiting;
  const lines: string[] = [];
  const count = (n: number, one: string, many: string) =>
    lines.push(n === 1 ? one : `${n} ${many}`);
  if (waits.consultations) {
    count(
      waits.consultations,
      "A change by the head of department to your team waits for your answer.",
      "changes by the head of department to your team wait for your answer.",
    );
  }
  if (waits.sent_back) {
    count(
      waits.sent_back,
      "A rating was sent back to you.",
      "ratings were sent back to you.",
    );
  }
  if (waits.adjustments_to_answer) {
    count(
      waits.adjustments_to_answer,
      "A change the CPO proposed waits for your answer.",
      "changes the CPO proposed wait for your answer.",
    );
  }
  if (waits.adjustments_to_rule) {
    count(
      waits.adjustments_to_rule,
      "A proposed change waits for your ruling.",
      "proposed changes wait for your ruling.",
    );
  }
  if (waits.acknowledgements) {
    count(
      waits.acknowledgements,
      "A change waits for your acknowledgement as the HRBP.",
      "changes wait for your acknowledgement as the HRBP.",
    );
  }
  if (waits.concerns_to_close) {
    count(
      waits.concerns_to_close,
      "An HRBP's concern waits for you to close it.",
      "of the HRBP's concerns wait for you to close them.",
    );
  }
  if (waits.flags_to_close) {
    count(
      waits.flags_to_close,
      "A flag waits for you to close it.",
      "flags wait for you to close them.",
    );
  }
  if (waits.panels_to_appoint) {
    count(
      waits.panels_to_appoint,
      "A dispute waits for you to appoint its panel.",
      "disputes wait for you to appoint their panels.",
    );
  }
  if (waits.statements_to_give) {
    count(
      waits.statements_to_give,
      "A dispute waits for your statement as the manager.",
      "disputes wait for your statement as the manager.",
    );
  }
  if (waits.outcomes_to_record) {
    count(
      waits.outcomes_to_record,
      "A dispute waits for its outcome from you.",
      "disputes wait for their outcomes from you.",
    );
  }
  return lines;
}

/** "Waiting for Rabia Anwar's acknowledgement" or who acknowledged it. */
export function scrutinyText(row: Scrutiny): string {
  return row.acknowledged_by
    ? `Acknowledged by ${row.acknowledged_by.display_name}`
    : "Waiting for the HRBP's acknowledgement";
}

/** "For the division: open" or "Closed by Usman Tariq". */
export function concernText(concern: Concern): string {
  return concern.closed_by
    ? `Closed by ${concern.closed_by.display_name}`
    : `Waiting at ${concern.for_stage_words.toLowerCase()}`;
}

const SEND_BACK_TO_LABELS: Record<SendBack["to_stage"], string> = {
  proposal: "the manager",
  department: "the head of department",
  unit: "the unit's CXO",
};

/** "Sent back to the manager", for a return's line. */
export function sendBackText(back: SendBack): string {
  return `Sent back to ${SEND_BACK_TO_LABELS[back.to_stage]}`;
}

// ---- forms ----------------------------------------------------------------

const reason = requiredText(REASON_MAX);

export const GIVE_FIELDS = ["code", "reason_code", "reason"] as const;
export type GiveValues = Record<(typeof GIVE_FIELDS)[number], string>;
export const GIVE_LABELS: Record<keyof GiveValues, string> = {
  code: "Rating",
  reason_code: "Reason code",
  reason: "Comment",
};
export const giveSchema = apiSchema<GiveBody>()(
  z.object({
    code: requiredChoice(RATING_CODES),
    reason_code: requiredChoice(REASON_CODES),
    reason,
  }),
);

const comment = requiredText(REASON_MAX);
const optionalComment = optionalText(REASON_MAX);
/** Agree or not, uphold or not: a choice of "true" or "false". */
export const YES_NO = ["true", "false"] as const;
const yesNo = requiredChoice(YES_NO).transform((text) => text === "true");

export const SEND_BACK_LABELS = { comment: "Why it goes back" } as const;
export const sendBackSchema = apiSchema<SendBackBody>()(z.object({ comment }));

export const CONSULTATION_FIELDS = ["agree", "comment"] as const;
export type ConsultationValues = Record<
  (typeof CONSULTATION_FIELDS)[number],
  string
>;
export const CONSULTATION_LABELS: Record<keyof ConsultationValues, string> = {
  agree: "Your answer",
  comment: "Comment",
};
export const consultationSchema = apiSchema<ConsultationBody>()(
  z.object({ agree: yesNo, comment: optionalComment }),
);

export const ADJUSTMENT_FIELDS = ["code", "reason_code", "comment"] as const;
export type AdjustmentValues = Record<
  (typeof ADJUSTMENT_FIELDS)[number],
  string
>;
export const ADJUSTMENT_LABELS: Record<keyof AdjustmentValues, string> = {
  code: "Proposed rating",
  reason_code: "Reason code",
  comment: "Comment",
};
export const adjustmentSchema = apiSchema<AdjustmentBody>()(
  z.object({
    code: requiredChoice(RATING_CODES),
    reason_code: requiredChoice(REASON_CODES),
    comment,
  }),
);

export const ADJUSTMENT_ANSWER_LABELS = CONSULTATION_LABELS;
export const adjustmentAnswerSchema = apiSchema<AdjustmentAnswerBody>()(
  z.object({ agree: yesNo, comment: optionalComment }),
);

export const RULING_FIELDS = ["uphold", "comment"] as const;
export type RulingValues = Record<(typeof RULING_FIELDS)[number], string>;
export const RULING_LABELS: Record<keyof RulingValues, string> = {
  uphold: "Your ruling",
  comment: "Comment",
};
export const rulingSchema = apiSchema<RulingBody>()(
  z.object({ uphold: yesNo, comment }),
);

// ---- the guardrails (plan R3-2D slice 2) ----------------------------------

/** A flag's note is one line (the backend refuses a line break). */
export const FLAG_NOTE_MAX = 300;
const ONE_LINE = "One line.";

export const ACKNOWLEDGE_CHANGE_LABELS = { comment: "Comment" } as const;
export const acknowledgeChangeSchema = apiSchema<AcknowledgeChangeBody>()(
  z.object({ comment: optionalText(COMMENT_MAX) }),
);

export const CONCERN_LABELS = { concern: "Your concern" } as const;
export const concernSchema = apiSchema<ConcernBody>()(
  z.object({ concern: requiredText(COMMENT_MAX) }),
);

export const CLOSE_CONCERN_LABELS = { note: "How it was dealt with" } as const;
export const closeConcernSchema = apiSchema<CloseConcernBody>()(
  z.object({ note: requiredText(COMMENT_MAX) }),
);

export const FLAG_OUTCOMES = ["acted_on", "dismissed"] as const;
export const FLAG_OUTCOME_LABELS: Record<
  (typeof FLAG_OUTCOMES)[number],
  string
> = {
  acted_on: "Acted on",
  dismissed: "Dismissed",
};
export const CLOSE_FLAG_FIELDS = ["outcome", "note"] as const;
export type CloseFlagValues = Record<
  (typeof CLOSE_FLAG_FIELDS)[number],
  string
>;
export const CLOSE_FLAG_LABELS: Record<keyof CloseFlagValues, string> = {
  outcome: "Outcome",
  note: "One line on why",
};
export const closeFlagSchema = apiSchema<CloseFlagBody>()(
  z.object({
    outcome: requiredChoice(FLAG_OUTCOMES),
    note: requiredText(FLAG_NOTE_MAX).refine(
      (text) => !/[\r\n]/.test(text),
      ONE_LINE,
    ),
  }),
);

export const LEVEL_FIELDS = ["level", "reason"] as const;
export type LevelValues = Record<(typeof LEVEL_FIELDS)[number], string>;
export const LEVEL_LABELS: Record<keyof LevelValues, string> = {
  level: "Level reached",
  reason: "Reason",
};
export const levelSchema = apiSchema<LevelBody>()(
  z.object({ level: requiredChoice(KPI_LEVELS), reason }),
);

export const EXCLUSION_FIELDS = ["excluded", "reason"] as const;
export type ExclusionValues = Record<(typeof EXCLUSION_FIELDS)[number], string>;
export const EXCLUSION_LABELS: Record<keyof ExclusionValues, string> = {
  excluded: "Rated this year",
  reason: "Reason",
};
export const exclusionSchema = apiSchema<ExclusionBody>()(
  z.object({
    // A hidden field: "true" leaves the person out, "false" brings them back.
    excluded: z
      .string()
      .catch("")
      .transform((text) => text === "true"),
    reason,
  }),
);

export const ACKNOWLEDGE_LABELS = { response: "Your response" } as const;
export const acknowledgeSchema = apiSchema<AcknowledgeBody>()(
  z.object({ response: optionalText(RESPONSE_MAX) }),
);

export const DISPUTE_LABELS = { reason: "Why you dispute it" } as const;
export const disputeSchema = apiSchema<DisputeBody>()(z.object({ reason }));

export const STATEMENT_MAX = 4000;
export const STATEMENT_LABELS = { statement: "Your statement" } as const;
export const statementSchema = apiSchema<StatementBody>()(
  z.object({ statement: requiredText(STATEMENT_MAX) }),
);

export const PANEL_FIELDS = ["hrbp_ref", "leader_ref"] as const;
export type PanelValues = Record<(typeof PANEL_FIELDS)[number], string>;
export const PANEL_LABELS: Record<keyof PanelValues, string> = {
  hrbp_ref: "HRBP",
  leader_ref: "Senior leader",
};
// Who is eligible (A-322) is the backend's: the form offers only its list.
export const panelSchema = apiSchema<PanelBody>()(
  z.object({ hrbp_ref: requiredText(64), leader_ref: requiredText(64) }),
);

export const DECISION_FIELDS = ["outcome", "code", "reason"] as const;
export type DecisionValues = Record<(typeof DECISION_FIELDS)[number], string>;
export const DECISION_LABELS: Record<keyof DecisionValues, string> = {
  outcome: "Decision",
  code: "New rating",
  reason: "Reason",
};
export const decisionSchema = apiSchema<DecisionBody>()(
  z.object({
    outcome: requiredChoice(OUTCOMES),
    // Required when the rating changes: the backend's rule, not the browser's.
    code: z
      .string()
      .catch("")
      .refine(
        (text) =>
          text === "" || (RATING_CODES as readonly string[]).includes(text),
        "Choose one of the options.",
      )
      .transform((text) => (text === "" ? undefined : (text as RatingCode))),
    reason,
  }),
);

export const HANDOVER_LABELS = { note: "Hand-over note" } as const;
export const handoverSchema = apiSchema<HandoverBody>()(
  z.object({ note: requiredText(HANDOVER_MAX) }),
);

export const LEAVE_FIELDS = [
  "person_ref",
  "kind",
  "starts_on",
  "ends_on",
  "note",
] as const;
export type LeaveValues = Record<(typeof LEAVE_FIELDS)[number], string>;
export const LEAVE_LABELS: Record<keyof LeaveValues, string> = {
  person_ref: "Person",
  kind: "Kind of leave",
  starts_on: "First day",
  ends_on: "Last day",
  note: "Note",
};
export const leaveSchema = apiSchema<LeaveBody>()(
  z.object({
    person_ref: requiredText(64),
    kind: requiredChoice(LEAVE_KINDS),
    starts_on: requiredDate(),
    ends_on: requiredDate(),
    note: optionalText(NOTE_MAX),
  }),
);

export const WITHDRAW_LABELS = { reason: "Why it is withdrawn" } as const;
export const withdrawSchema = apiSchema<WithdrawBody>()(z.object({ reason }));

/**
 * The "how" form: one level and one comment per criterion, in the criteria's
 * order (A-191). Field names follow the body ("answers.0.level"), so the
 * backend's messages land on their fields.
 */
export function assessmentLabels(criteria: Criteria): Record<string, string> {
  const labels: Record<string, string> = {};
  criteria.criteria.forEach((criterion, i) => {
    labels[`answers.${i}.level`] = `${criterion.name}: level`;
    labels[`answers.${i}.comment`] = `${criterion.name}: comment`;
  });
  return labels;
}

/** The form's starting answers: the newest saved ones, or blank. */
export function assessmentDefaults(
  criteria: Criteria,
  saved: Assessment | null | undefined,
): { answers: { criterion: string; level: string; comment: string }[] } {
  const byCode = new Map(saved?.answers.map((a) => [a.criterion, a]) ?? []);
  return {
    answers: criteria.criteria.map((criterion) => {
      const found = byCode.get(criterion.code);
      // A saved level the criteria no longer offer starts blank.
      const level =
        found && criteria.levels.some((l) => l.code === found.level)
          ? found.level
          : "";
      return {
        criterion: criterion.code,
        level,
        comment: found?.comment ?? "",
      };
    }),
  };
}

export const assessmentSchema = apiSchema<AssessmentBody>()(
  z.object({
    answers: z.array(
      z.object({
        criterion: requiredText(32),
        level: requiredText(32),
        comment: requiredText(COMMENT_MAX),
      }),
    ),
  }),
);

/** The answers as the form sent them, for the request body. */
export function answersFrom(
  read: { get: (name: string) => string },
  count: number,
): AssessmentBody["answers"] {
  return Array.from({ length: count }, (_, i) => ({
    criterion: read.get(`answers.${i}.criterion`),
    level: read.get(`answers.${i}.level`),
    comment: read.get(`answers.${i}.comment`),
  }));
}
