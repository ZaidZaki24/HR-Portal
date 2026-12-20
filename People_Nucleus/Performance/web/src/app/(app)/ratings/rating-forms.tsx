"use client";

import { useActionState, useState, useTransition } from "react";
import { useWatch } from "react-hook-form";

import {
  ActionForm,
  ChoiceField,
  HiddenField,
  SelectField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import { initialFormState } from "@/lib/forms";
import {
  ACKNOWLEDGE_CHANGE_LABELS,
  ACKNOWLEDGE_LABELS,
  ADJUSTMENT_ANSWER_LABELS,
  ADJUSTMENT_LABELS,
  CLOSE_CONCERN_LABELS,
  CLOSE_FLAG_LABELS,
  CONCERN_LABELS,
  CONSULTATION_LABELS,
  DECISION_LABELS,
  DISPUTE_LABELS,
  EXCLUSION_LABELS,
  FLAG_OUTCOMES,
  FLAG_OUTCOME_LABELS,
  GIVE_LABELS,
  HANDOVER_LABELS,
  KPI_LEVELS,
  KPI_LEVEL_LABELS,
  LEAVE_KINDS,
  LEAVE_KIND_LABELS,
  LEAVE_LABELS,
  LEVEL_LABELS,
  OUTCOMES,
  OUTCOME_LABELS,
  PANEL_LABELS,
  RATING_CODES,
  REASON_CODES,
  REASON_CODE_LABELS,
  RULING_LABELS,
  SEND_BACK_LABELS,
  STATEMENT_LABELS,
  WITHDRAW_LABELS,
  acknowledgeChangeSchema,
  acknowledgeSchema,
  adjustmentAnswerSchema,
  adjustmentSchema,
  closeConcernSchema,
  closeFlagSchema,
  commentLengthText,
  concernSchema,
  consultationSchema,
  reasonCodesFor,
  rulingSchema,
  sendBackSchema,
  assessmentDefaults,
  assessmentLabels,
  assessmentSchema,
  decisionSchema,
  disputeSchema,
  exclusionSchema,
  giveSchema,
  handoverSchema,
  leaveSchema,
  levelSchema,
  panelSchema,
  statementSchema,
  withdrawSchema,
  type AdjustmentValues,
  type Assessment,
  type CloseFlagValues,
  type ConsultationValues,
  type Criteria,
  type DecisionValues,
  type ExclusionValues,
  type GiveValues,
  type LeaveValues,
  type PanelCandidates,
  type PanelValues,
  type RatingDetail,
  type RulingValues,
} from "@/lib/ratings";
import { cn } from "@/lib/utils";

import type { ActionResult } from "../scorecards/actions";
import {
  acknowledgeRating,
  acknowledgeRatingChange,
  answerConsultation,
  answerRatingChange,
  closeRatingConcern,
  closeRatingFlag,
  appointPanel,
  decideDispute,
  disputeRating,
  giveStatement,
  giveRating,
  lockRatings,
  markDepartmentCalibrated,
  markEltCalibrated,
  markUnitCalibrated,
  openEvidencePack,
  proposeRatingChange,
  raiseRatingConcern,
  recordLeave,
  ruleOnRatingChange,
  saveManagerAssessment,
  saveSelfAssessment,
  sendRatingBack,
  setExclusion,
  setKpiLevel,
  withdrawLeave,
  withdrawRatingChange,
  writeHandover,
  type AdjustmentState,
  type AnswersState,
  type CloseFlagState,
  type CommentState,
  type ConcernState,
  type ConsultationState,
  type DecisionState,
  type ExclusionState,
  type GiveState,
  type LeaveState,
  type LevelState,
  type NoteState,
  type PanelState,
  type ReasonState,
  type ResponseState,
  type RulingState,
  type StatementState,
} from "./actions";

/**
 * Rating forms (plan R3-2A). Each is offered only where the API's
 * `allowed_actions` says so; every change to a rating asks for its reason,
 * and the backend's checks are the ones that count.
 */

const CODE_CHOICES = RATING_CODES.map((code) => ({ value: code, label: code }));

function reasonChoices(codes: readonly (typeof REASON_CODES)[number][]) {
  return codes.map((code) => ({
    value: code,
    label: REASON_CODE_LABELS[code],
  }));
}

/**
 * The comment's length as it is typed. The minimum is the API's run-time
 * setting, shown as a hint; the backend's check is the one that counts.
 */
function CommentLength({ name, least }: { name: string; least?: number }) {
  const text = useWatch({ name }) as string | undefined;
  return (
    <p className="text-muted-foreground -mt-1 text-xs tabular-nums">
      {commentLengthText((text ?? "").trim().length, least)}
    </p>
  );
}

/** Propose, change or calibrate: a new version of the rating (A-313, A-316). */
export function GiveRatingForm({
  year,
  personRef,
  submitLabel,
  step,
  commentMin,
}: {
  year: number;
  personRef: string;
  submitLabel: string;
  step: RatingDetail["change_step"];
  commentMin?: number;
}) {
  const [state, action, pending] = useActionState(
    giveRating.bind(null, { year, personRef }),
    initialFormState({
      code: "",
      reason_code: "",
      reason: "",
    } satisfies GiveValues) as GiveState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={giveSchema}
      labels={GIVE_LABELS}
      idScope="give"
      submitLabel={submitLabel}
      pendingLabel="Saving…"
      aria-label={submitLabel}
    >
      <ChoiceField name="code" required choices={CODE_CHOICES} />
      <ChoiceField
        name="reason_code"
        required
        essential
        description={
          step === "proposal"
            ? "A proposal rests on the evidence or the role's scope."
            : undefined
        }
        choices={reasonChoices(reasonCodesFor(step))}
      />
      <TextareaField
        name="reason"
        required
        essential
        description="Kept with this version. The person sees it once the rating is released."
      />
      <CommentLength name="reason" least={commentMin} />
    </ActionForm>
  );
}

const YES_NO_CHOICES = (yes: string, no: string) => [
  { value: "true", label: yes },
  { value: "false", label: no },
];

/** A rating back to the stage below, with a comment (A-316). */
export function SendBackForm({
  year,
  personRef,
  description,
}: {
  year: number;
  personRef: string;
  description: string;
}) {
  const [state, action, pending] = useActionState(
    sendRatingBack.bind(null, { year, personRef }),
    initialFormState({ comment: "" }) as CommentState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={sendBackSchema}
      labels={SEND_BACK_LABELS}
      idScope="send-back"
      submitLabel="Send it back"
      pendingLabel="Sending…"
      aria-label="Send the rating back"
    >
      <TextareaField
        name="comment"
        required
        essential
        description={description}
      />
    </ActionForm>
  );
}

/** The manager's answer on the HOD's change to their team (A-316). */
export function ConsultationForm({
  year,
  personRef,
}: {
  year: number;
  personRef: string;
}) {
  const [state, action, pending] = useActionState(
    answerConsultation.bind(null, { year, personRef }),
    initialFormState({
      agree: "",
      comment: "",
    } satisfies ConsultationValues) as ConsultationState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={consultationSchema}
      labels={CONSULTATION_LABELS}
      idScope="consultation"
      submitLabel="Send my answer"
      pendingLabel="Sending…"
      aria-label="Answer the head of department"
    >
      <ChoiceField
        name="agree"
        required
        choices={YES_NO_CHOICES("I agree", "I do not agree")}
      />
      <TextareaField
        name="comment"
        essential
        description="Needed if you do not agree. It is kept with the change; the rating stays as the head of department set it."
      />
    </ActionForm>
  );
}

/** The CPO proposes a change at the leadership table (A-314). */
export function ProposeChangeForm({
  year,
  personRef,
  commentMin,
}: {
  year: number;
  personRef: string;
  commentMin?: number;
}) {
  const [state, action, pending] = useActionState(
    proposeRatingChange.bind(null, { year, personRef }),
    initialFormState({
      code: "",
      reason_code: "",
      comment: "",
    } satisfies AdjustmentValues) as AdjustmentState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={adjustmentSchema}
      labels={ADJUSTMENT_LABELS}
      idScope="adjustment"
      submitLabel="Propose the change"
      pendingLabel="Saving…"
      aria-label="Propose a change"
    >
      <ChoiceField name="code" required choices={CODE_CHOICES} />
      <ChoiceField
        name="reason_code"
        required
        choices={reasonChoices(REASON_CODES)}
      />
      <TextareaField
        name="comment"
        required
        essential
        description="The unit's CXO agrees or not; where they do not, the Group CEO rules."
      />
      <CommentLength name="comment" least={commentMin} />
    </ActionForm>
  );
}

/** The unit CXO's answer to the CPO's proposed change (A-314). */
export function ChangeAnswerForm({
  year,
  adjustmentId,
}: {
  year: number;
  adjustmentId: string;
}) {
  const [state, action, pending] = useActionState(
    answerRatingChange.bind(null, { year, adjustmentId }),
    initialFormState({
      agree: "",
      comment: "",
    } satisfies ConsultationValues) as ConsultationState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={adjustmentAnswerSchema}
      labels={ADJUSTMENT_ANSWER_LABELS}
      idScope={`answer-${adjustmentId}`}
      submitLabel="Send my answer"
      pendingLabel="Sending…"
      aria-label="Answer the proposed change"
    >
      <ChoiceField
        name="agree"
        required
        choices={YES_NO_CHOICES("Agree: make the change", "Do not agree")}
      />
      <TextareaField
        name="comment"
        essential
        description="Needed if you do not agree; the Group CEO then rules."
      />
    </ActionForm>
  );
}

/** The Group CEO's ruling, which is final (A-314). */
export function RulingForm({
  year,
  adjustmentId,
}: {
  year: number;
  adjustmentId: string;
}) {
  const [state, action, pending] = useActionState(
    ruleOnRatingChange.bind(null, { year, adjustmentId }),
    initialFormState({
      uphold: "",
      comment: "",
    } satisfies RulingValues) as RulingState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={rulingSchema}
      labels={RULING_LABELS}
      idScope={`ruling-${adjustmentId}`}
      submitLabel="Save the ruling"
      pendingLabel="Saving…"
      aria-label="Rule on the proposed change"
    >
      <ChoiceField
        name="uphold"
        required
        choices={YES_NO_CHOICES("Uphold: make the change", "Decline")}
      />
      <TextareaField
        name="comment"
        required
        essential
        description="Kept with both positions in the change log."
      />
    </ActionForm>
  );
}

/** The CPO takes back a proposed change still waiting (A-314). */
export function WithdrawChangeButton({
  year,
  adjustmentId,
}: {
  year: number;
  adjustmentId: string;
}) {
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        className="h-11 self-start md:h-9"
        disabled={pending}
        onClick={() =>
          startTransition(async () =>
            setOutcome(await withdrawRatingChange(year, adjustmentId)),
          )
        }
      >
        {pending ? "Withdrawing…" : "Withdraw the proposal"}
      </Button>
      <p
        role={outcome && !outcome.ok ? "alert" : "status"}
        className={cn(
          "text-sm empty:hidden",
          outcome && !outcome.ok && "text-destructive",
        )}
      >
        {outcome?.message ?? ""}
      </p>
    </div>
  );
}

/** The "how": a level and a comment per Manifesto criterion (A-191). */
function AssessmentForm({
  criteria,
  saved,
  action: send,
  submitLabel,
  label,
}: {
  criteria: Criteria;
  saved: Assessment | null | undefined;
  action: (previous: AnswersState, formData: FormData) => Promise<AnswersState>;
  submitLabel: string;
  label: string;
}) {
  const [state, action, pending] = useActionState(
    send,
    initialFormState({}) as AnswersState,
  );
  const levels = criteria.levels.map((l) => ({ value: l.code, label: l.name }));
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={assessmentSchema}
      defaultValues={assessmentDefaults(criteria, saved)}
      labels={assessmentLabels(criteria)}
      idScope={label}
      submitLabel={submitLabel}
      pendingLabel="Saving…"
      aria-label={label}
    >
      {criteria.criteria.map((criterion, i) => (
        <div
          key={criterion.code}
          className="border-border flex flex-col gap-3 border-t pt-4 first:border-0 first:pt-0"
        >
          <HiddenField name={`answers.${i}.criterion`} />
          {criterion.description ? (
            <p className="text-muted-foreground text-sm" dir="auto">
              {criterion.description}
            </p>
          ) : null}
          <ChoiceField name={`answers.${i}.level`} required choices={levels} />
          <TextareaField name={`answers.${i}.comment`} required rows={3} />
        </div>
      ))}
    </ActionForm>
  );
}

export function ManagerAssessmentForm({
  year,
  personRef,
  criteria,
  saved,
}: {
  year: number;
  personRef: string;
  criteria: Criteria;
  saved: Assessment | null | undefined;
}) {
  return (
    <AssessmentForm
      criteria={criteria}
      saved={saved}
      action={saveManagerAssessment.bind(null, {
        year,
        personRef,
        count: criteria.criteria.length,
      })}
      submitLabel="Save the how"
      label="The manager's how"
    />
  );
}

export function SelfAssessmentForm({
  year,
  criteria,
  saved,
}: {
  year: number;
  criteria: Criteria;
  saved: Assessment | null | undefined;
}) {
  return (
    <AssessmentForm
      criteria={criteria}
      saved={saved}
      action={saveSelfAssessment.bind(null, {
        year,
        count: criteria.criteria.length,
      })}
      submitLabel="Save my self-reflection"
      label="Your self-reflection"
    />
  );
}

const LEVEL_CHOICES = KPI_LEVELS.map((value) => ({
  value,
  label: KPI_LEVEL_LABELS[value],
}));

/** The manager's level for a qualitative KPI (A-190). */
export function KpiLevelForm({
  year,
  personRef,
  kpiId,
  kpiName,
}: {
  year: number;
  personRef: string;
  kpiId: string;
  kpiName: string;
}) {
  const [state, action, pending] = useActionState(
    setKpiLevel.bind(null, { year, personRef, kpiId }),
    initialFormState({ level: "", reason: "" }) as LevelState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={levelSchema}
      labels={LEVEL_LABELS}
      idScope={`level-${kpiId}`}
      submitLabel="Save the level"
      pendingLabel="Saving…"
      aria-label={`Level for ${kpiName}`}
    >
      <ChoiceField name="level" required choices={LEVEL_CHOICES} />
      <TextareaField name="reason" required rows={2} />
    </ActionForm>
  );
}

/** The HRBP leaves a person out of the year's ratings, or brings them back. */
export function ExclusionForm({
  year,
  personRef,
  exclude,
}: {
  year: number;
  personRef: string;
  exclude: boolean;
}) {
  const [state, action, pending] = useActionState(
    setExclusion.bind(null, { year, personRef }),
    initialFormState({
      excluded: exclude ? "true" : "false",
      reason: "",
    } satisfies ExclusionValues) as ExclusionState,
  );
  const label = exclude ? "Leave out of this year" : "Rate this year again";
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={exclusionSchema}
      labels={EXCLUSION_LABELS}
      idScope="exclusion"
      submitLabel={label}
      pendingLabel="Saving…"
      aria-label={label}
    >
      <HiddenField name="excluded" />
      <TextareaField name="reason" required rows={2} />
    </ActionForm>
  );
}

/** The person acknowledges their released rating (A-196). */
export function AcknowledgeForm({ year }: { year: number }) {
  const [state, action, pending] = useActionState(
    acknowledgeRating.bind(null, year),
    initialFormState({ response: "" }) as ResponseState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={acknowledgeSchema}
      labels={ACKNOWLEDGE_LABELS}
      idScope="acknowledge"
      submitLabel="Acknowledge"
      pendingLabel="Saving…"
      aria-label="Acknowledge your rating"
    >
      <TextareaField
        name="response"
        rows={3}
        essential
        description="Acknowledging says you have seen it, not that you agree. Your manager and HRBP read your response."
      />
    </ActionForm>
  );
}

function ReasonForm({
  send,
  labels,
  submitLabel,
  label,
  description,
}: {
  send: (previous: ReasonState, formData: FormData) => Promise<ReasonState>;
  labels: { reason: string };
  submitLabel: string;
  label: string;
  description?: string;
}) {
  const [state, action, pending] = useActionState(
    send,
    initialFormState({ reason: "" }) as ReasonState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={disputeSchema}
      labels={labels}
      idScope={label}
      submitLabel={submitLabel}
      pendingLabel="Sending…"
      aria-label={label}
    >
      <TextareaField
        name="reason"
        required
        rows={3}
        essential={Boolean(description)}
        description={description}
      />
    </ActionForm>
  );
}

/** The person disputes their rating (A-197, A-321). */
export function DisputeForm({ year }: { year: number }) {
  return (
    <ReasonForm
      send={disputeRating.bind(null, year)}
      labels={DISPUTE_LABELS}
      submitLabel="Raise a dispute"
      label="Dispute your rating"
      description="Say which evidence you think was missed. A panel of an HRBP and a senior leader, neither involved in your rating, hears you and your manager; its outcome is final. Your rating and pay stay frozen until then."
    />
  );
}

/** The CPO appoints the panel from the people the API lists (A-322). */
export function PanelForm({
  year,
  personRef,
  candidates,
}: {
  year: number;
  personRef: string;
  candidates: PanelCandidates;
}) {
  const [state, action, pending] = useActionState(
    appointPanel.bind(null, { year, personRef }),
    initialFormState({
      hrbp_ref: "",
      leader_ref: "",
    } satisfies PanelValues) as PanelState,
  );
  const group = (label: string, people: PanelCandidates["hrbps"]) => [
    {
      label,
      choices: people.map((p) => ({
        value: p.person_ref,
        label: p.display_name,
      })),
    },
  ];
  if (candidates.hrbps.length === 0 || candidates.leaders.length === 0) {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {candidates.hrbps.length === 0
          ? "No HRBP is free to sit: every HRBP covers this person's unit or took part in the rating."
          : "No senior leader is free to sit: every one is above this person or gave a version of the rating."}
      </p>
    );
  }
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={panelSchema}
      labels={PANEL_LABELS}
      idScope="dispute-panel"
      submitLabel="Appoint the panel"
      pendingLabel="Saving…"
      aria-label="Appoint the dispute panel"
    >
      <SelectField
        name="hrbp_ref"
        required
        essential
        description="Not an HRBP of the person's unit, and none who acknowledged a change or raised a concern on this rating. The HRBP records the outcome."
        groups={group("HRBPs", candidates.hrbps)}
      />
      <SelectField
        name="leader_ref"
        required
        essential
        description="ELT or a head of department, outside the person's reporting line and the rating."
        groups={group("Senior leaders", candidates.leaders)}
      />
    </ActionForm>
  );
}

/** The manager's statement for the panel, given once (the matrix's S8). */
export function StatementForm({
  year,
  personRef,
}: {
  year: number;
  personRef: string;
}) {
  const [state, action, pending] = useActionState(
    giveStatement.bind(null, { year, personRef }),
    initialFormState({ statement: "" }) as StatementState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={statementSchema}
      labels={STATEMENT_LABELS}
      idScope="dispute-statement"
      submitLabel="Give the statement"
      pendingLabel="Sending…"
      aria-label="Your statement for the panel"
    >
      <TextareaField
        name="statement"
        required
        rows={4}
        essential
        description="The panel reads it beside the evidence pack and the change log. It is given once."
      />
    </ActionForm>
  );
}

const OUTCOME_CHOICES = OUTCOMES.map((value) => ({
  value,
  label: OUTCOME_LABELS[value],
}));

/** The outcome, final: the panel's HRBP, or the Group CEO for a head of
 * department or above (A-321). */
export function DecisionForm({
  year,
  personRef,
  byGroupCeo,
}: {
  year: number;
  personRef: string;
  byGroupCeo: boolean;
}) {
  const [state, action, pending] = useActionState(
    decideDispute.bind(null, { year, personRef }),
    initialFormState({
      outcome: "",
      code: "",
      reason: "",
    } satisfies DecisionValues) as DecisionState,
  );
  const label = byGroupCeo ? "Decide the dispute" : "Record the outcome";
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={decisionSchema}
      labels={DECISION_LABELS}
      idScope="dispute-decision"
      submitLabel={label}
      pendingLabel="Saving…"
      aria-label={label}
    >
      <ChoiceField
        name="outcome"
        required
        essential
        description={
          byGroupCeo
            ? "Final. The person, their manager and the CPO are told."
            : "The panel's outcome, final. The person, their manager, the senior leader and the CPO are told."
        }
        choices={OUTCOME_CHOICES}
      />
      <ChoiceField
        name="code"
        essential
        description="Only when the rating is amended."
        choices={CODE_CHOICES}
      />
      <TextareaField name="reason" required rows={3} />
    </ActionForm>
  );
}

/** The old manager's hand-over note (A-198). */
export function HandoverForm({
  handoverId,
  note,
  personName,
}: {
  handoverId: string;
  note: string | null | undefined;
  personName: string;
}) {
  const [state, action, pending] = useActionState(
    writeHandover.bind(null, handoverId),
    initialFormState({ note: note ?? "" }) as NoteState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={handoverSchema}
      labels={HANDOVER_LABELS}
      idScope={`handover-${handoverId}`}
      submitLabel="Save the note"
      pendingLabel="Saving…"
      aria-label={`Hand-over note for ${personName}`}
    >
      <TextareaField name="note" required rows={4} />
    </ActionForm>
  );
}

const LEAVE_CHOICES = LEAVE_KINDS.map((value) => ({
  value,
  label: LEAVE_KIND_LABELS[value],
}));

/** The HRBP records long leave (A-199). */
export function LeaveForm({ personRef }: { personRef: string }) {
  const [state, action, pending] = useActionState(
    recordLeave,
    initialFormState({
      person_ref: personRef,
      kind: "",
      starts_on: "",
      ends_on: "",
      note: "",
    } satisfies LeaveValues) as LeaveState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={leaveSchema}
      labels={LEAVE_LABELS}
      idScope="leave"
      submitLabel="Record the leave"
      pendingLabel="Saving…"
      aria-label="Record long leave"
    >
      <HiddenField name="person_ref" />
      <ChoiceField name="kind" required choices={LEAVE_CHOICES} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="starts_on" type="date" required />
        <TextField name="ends_on" type="date" required />
      </div>
      <TextareaField name="note" rows={2} />
    </ActionForm>
  );
}

export function WithdrawLeaveForm({ leaveId }: { leaveId: string }) {
  const [state, action, pending] = useActionState(
    withdrawLeave.bind(null, leaveId),
    initialFormState({ reason: "" }) as ReasonState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={withdrawSchema}
      labels={WITHDRAW_LABELS}
      idScope={`withdraw-${leaveId}`}
      submitLabel="Withdraw"
      pendingLabel="Saving…"
      aria-label="Withdraw the leave"
    >
      <TextareaField name="reason" required rows={2} />
    </ActionForm>
  );
}

/**
 * A cycle step (a unit's calibration, the ELT's, the lock): a button with an
 * in-page confirmation that says what the step does. Offered only where the
 * API says the step may be taken now.
 */
export function CycleStep({
  step,
  year,
  unitRef,
  label,
  confirmText,
  confirmLabel,
}: {
  step: "department" | "unit" | "elt" | "lock";
  year: number;
  unitRef?: string;
  label: string;
  confirmText: string;
  confirmLabel: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    startTransition(async () => {
      const answer =
        step === "department"
          ? await markDepartmentCalibrated(year)
          : step === "unit"
            ? await markUnitCalibrated(year, unitRef ?? "")
            : step === "elt"
              ? await markEltCalibrated(year)
              : await lockRatings(year);
      setOutcome(answer);
      if (answer.ok) setConfirming(false);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {confirming ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">{confirmText}</p>
          <div className="flex flex-wrap gap-2">
            <Button className="h-11 md:h-9" disabled={pending} onClick={run}>
              {pending ? "Saving…" : confirmLabel}
            </Button>
            <Button
              variant="outline"
              className="h-11 md:h-9"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              Not now
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant={step === "lock" ? "default" : "outline"}
          className="h-11 self-start md:h-9"
          onClick={() => {
            setOutcome(null);
            setConfirming(true);
          }}
        >
          {label}
        </Button>
      )}
      <p
        role={outcome && !outcome.ok ? "alert" : "status"}
        className={cn(
          "text-sm empty:hidden",
          outcome && !outcome.ok && "text-destructive",
        )}
      >
        {outcome?.message ?? ""}
      </p>
    </div>
  );
}

// ---- the guardrails (plan R3-2D slice 2) ----------------------------------

/** Evidence before opinion: the proposer opens the pack, then proposes. */
export function OpenEvidenceButton({
  year,
  personRef,
}: {
  year: number;
  personRef: string;
}) {
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground text-sm">
        Read the evidence pack before you propose. It opens below the rating.
      </p>
      <Button
        className="h-11 self-start md:h-9"
        disabled={pending}
        onClick={() =>
          startTransition(async () =>
            setOutcome(await openEvidencePack({ year, personRef })),
          )
        }
      >
        {pending ? "Opening…" : "Open the evidence pack"}
      </Button>
      <p
        role={outcome && !outcome.ok ? "alert" : "status"}
        className={cn(
          "text-sm empty:hidden",
          outcome && !outcome.ok && "text-destructive",
        )}
      >
        {outcome && !outcome.ok ? outcome.message : ""}
      </p>
    </div>
  );
}

/** The HRBP acknowledges a change that needs it (8c); a comment is optional. */
export function AcknowledgeChangeForm({
  year,
  scrutinyId,
}: {
  year: number;
  scrutinyId: string;
}) {
  const [state, action, pending] = useActionState(
    acknowledgeRatingChange.bind(null, { year, scrutinyId }),
    initialFormState({ comment: "" }) as CommentState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={acknowledgeChangeSchema}
      labels={ACKNOWLEDGE_CHANGE_LABELS}
      idScope={`ack-${scrutinyId}`}
      submitLabel="Acknowledge"
      pendingLabel="Saving…"
      aria-label="Acknowledge the change"
    >
      <TextareaField
        name="comment"
        rows={2}
        description="Optional. The next stage closes only once you acknowledge."
      />
    </ActionForm>
  );
}

/** The HRBP records a concern; it travels to the next stage (8d). */
export function RaiseConcernForm({
  year,
  personRef,
}: {
  year: number;
  personRef: string;
}) {
  const [state, action, pending] = useActionState(
    raiseRatingConcern.bind(null, { year, personRef }),
    initialFormState({ concern: "" }) as ConcernState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={concernSchema}
      labels={CONCERN_LABELS}
      idScope="concern"
      submitLabel="Record the concern"
      pendingLabel="Saving…"
      aria-label="Record a concern"
    >
      <TextareaField
        name="concern"
        required
        description="It goes to the next stage, whose owner closes it with a note before that stage closes. The rating does not change."
      />
    </ActionForm>
  );
}

/** The owner of the stage a concern travelled to closes it with a note. */
export function CloseConcernForm({
  year,
  concernId,
}: {
  year: number;
  concernId: string;
}) {
  const [state, action, pending] = useActionState(
    closeRatingConcern.bind(null, { year, concernId }),
    initialFormState({ note: "" }) as NoteState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={closeConcernSchema}
      labels={CLOSE_CONCERN_LABELS}
      idScope={`concern-${concernId}`}
      submitLabel="Close the concern"
      pendingLabel="Saving…"
      aria-label="Close the concern"
    >
      <TextareaField name="note" required rows={2} />
    </ActionForm>
  );
}

const FLAG_OUTCOME_CHOICES = FLAG_OUTCOMES.map((value) => ({
  value,
  label: FLAG_OUTCOME_LABELS[value],
}));

/** Whoever holds the rating's stage closes a flag, with one line. */
export function CloseFlagForm({
  year,
  flagId,
}: {
  year: number;
  flagId: string;
}) {
  const [state, action, pending] = useActionState(
    closeRatingFlag.bind(null, { year, flagId }),
    initialFormState({
      outcome: "",
      note: "",
    } satisfies CloseFlagValues) as CloseFlagState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={closeFlagSchema}
      labels={CLOSE_FLAG_LABELS}
      idScope={`flag-${flagId}`}
      submitLabel="Close the flag"
      pendingLabel="Saving…"
      aria-label="Close the flag"
    >
      <ChoiceField name="outcome" required choices={FLAG_OUTCOME_CHOICES} />
      <TextField name="note" required />
    </ActionForm>
  );
}
