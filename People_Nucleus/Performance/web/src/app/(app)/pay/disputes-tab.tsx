import { EmptyState, LoadError } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { formatDateTime, formatDay, formatMoney } from "@/lib/format";
import {
  CORRECTION_STATUS_LABELS,
  settledText,
  type PayCorrection,
  ELEMENT_LABELS,
  OUTCOME_LABELS,
  deadlineText,
  holdText,
  standing,
  type PayDispute,
} from "@/lib/pay-disputes";

import {
  CorrectionForm,
  DecideCorrectionForm,
  SettleBonusForm,
  CheckDisputeForm,
  DecideDisputeForm,
  EscalateDisputeForm,
  RaiseDisputeForm,
} from "./dispute-forms";

const PANEL = "glass flex flex-col gap-4 rounded-[14px] p-5";

/**
 * Pay > Disputes (plan R3-5B, second half; plain BRD section 13; A-282,
 * A-283, A-288 to A-291). A person disputes one element of their released
 * letters within the working days set; Rewards checks the inputs; the HRBP
 * covering the person decides; the person may take it to the CPO. A dispute
 * holds no figure: the letters show the figures. Who sees which dispute and
 * which move is theirs are the API's.
 */
export async function DisputesTab({
  year,
  person,
}: {
  year: number;
  person?: string;
}) {
  const api = await apiClient();
  const path = { params: { path: { plan_year: year } } };
  const [{ data: mine }, { data: list }] = await Promise.all([
    api.GET("/api/v1/pay/disputes/{plan_year}/mine", path),
    api.GET("/api/v1/pay/disputes/{plan_year}", path),
  ]);
  if (!mine || !list) {
    return (
      <LoadError title="The disputes could not be loaded">
        That plan year is not there.
      </LoadError>
    );
  }
  const deadline = deadlineText(mine);
  const own = mine.disputes.length > 0 || mine.can_dispute.length > 0;
  return (
    <div className="flex flex-col gap-6">
      {own ? (
        <section aria-labelledby="my-disputes" className={PANEL}>
          <h2 id="my-disputes" className="text-base font-semibold">
            Your {year} pay disputes
          </h2>
          {deadline ? (
            <p className="text-muted-foreground text-sm">{deadline}</p>
          ) : null}
          {mine.disputes.length > 0 ? (
            <ul className="divide-border flex flex-col divide-y">
              {mine.disputes.map((d) => (
                <li key={d.id} className="py-3 first:pt-0 last:pb-0">
                  <DisputeRow dispute={d} year={year} open own />
                </li>
              ))}
            </ul>
          ) : null}
          {mine.can_dispute.length > 0 ? (
            <RaiseDisputeForm year={year} elements={mine.can_dispute} />
          ) : null}
        </section>
      ) : null}
      {list.disputes.length > 0 ? (
        <section aria-labelledby="handled-disputes" className={PANEL}>
          <h2 id="handled-disputes" className="text-base font-semibold">
            Disputes you handle
          </h2>
          <ul className="divide-border flex flex-col divide-y">
            {list.disputes.map((d) => (
              <li key={d.id} className="py-3 first:pt-0 last:pb-0">
                <DisputeRow
                  dispute={d}
                  year={year}
                  open={d.person.person_ref === person}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {!own && list.disputes.length === 0 ? (
        <EmptyState title="No pay disputes" scene="inbox">
          Nobody has disputed a {year} pay letter that is yours to handle.
        </EmptyState>
      ) : null}
    </div>
  );
}

function DisputeRow({
  dispute: d,
  year,
  open,
  own = false,
}: {
  dispute: PayDispute;
  year: number;
  open: boolean;
  own?: boolean;
}) {
  const title = own
    ? ELEMENT_LABELS[d.element]
    : `${d.person.display_name}: ${ELEMENT_LABELS[d.element].toLowerCase()}`;
  const hold = holdText(d);
  return (
    <details open={open} className="group" data-testid={`dispute-${d.id}`}>
      <summary className="focus-visible:ring-ring/50 flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md outline-none focus-visible:ring-3">
        <span className="min-w-0 font-medium break-words">{title}</span>
        <span className="text-muted-foreground text-sm">{standing(d)}</span>
      </summary>
      <div className="mt-3 flex flex-col gap-4">
        {hold ? <p className="text-sm">{hold}</p> : null}
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[max-content_1fr]">
          <Step
            label={`Raised ${formatDateTime(d.raised_at)}`}
            text={d.reason}
          />
          {d.checked_at && d.checked_by ? (
            <Step
              label={`Checked by ${d.checked_by.display_name}, ${formatDateTime(d.checked_at)}`}
              text={d.check_note ?? ""}
            />
          ) : null}
          {d.decided_at && d.decided_by && d.outcome ? (
            <Step
              label={`${OUTCOME_LABELS[d.outcome]}: ${d.decided_by.display_name}, ${formatDateTime(d.decided_at)}`}
              text={d.decision_reason ?? ""}
            />
          ) : null}
          {d.escalated_at ? (
            <Step
              label={`Taken to the CPO ${formatDateTime(d.escalated_at)}`}
              text={d.escalation_reason ?? ""}
            />
          ) : null}
          {d.final_at && d.final_by && d.final_outcome ? (
            <Step
              label={`${OUTCOME_LABELS[d.final_outcome]}: ${d.final_by.display_name}, ${formatDateTime(d.final_at)}`}
              text={d.final_reason ?? ""}
            />
          ) : null}
        </dl>
        {d.corrections.length > 0 ? (
          <ul className="flex flex-col gap-2 text-sm" aria-label="Corrections">
            {d.corrections.map((c) => (
              <CorrectionRow key={c.id} correction={c} />
            ))}
          </ul>
        ) : null}
        {settledText(d) ? (
          <p className="text-sm" data-testid="dispute-settled">
            {settledText(d)} {d.settlement_note}
          </p>
        ) : null}
        {d.allowed_actions.includes("settle_bonus") ? (
          <SettleBonusForm year={year} person={d.person.person_ref} />
        ) : null}
        {d.allowed_actions.includes("correct") && d.element !== "bonus" ? (
          <CorrectionForm
            year={year}
            person={d.person.person_ref}
            element={d.element}
          />
        ) : null}
        {d.allowed_actions.includes("decide_correction") &&
        d.element !== "bonus" ? (
          <DecideCorrectionForm
            year={year}
            person={d.person.person_ref}
            element={d.element}
            lowered={d.corrections.some(
              (c) => c.status === "waiting" && c.lowered,
            )}
          />
        ) : null}
        {d.allowed_actions.includes("escalate") && d.escalate_by ? (
          <>
            <p className="text-muted-foreground text-sm">
              You may take this decision to the CPO until{" "}
              {formatDay(d.escalate_by)}.
            </p>
            <EscalateDisputeForm year={year} element={d.element} />
          </>
        ) : null}
        {d.allowed_actions.includes("check") ? (
          <CheckDisputeForm
            year={year}
            person={d.person.person_ref}
            element={d.element}
          />
        ) : null}
        {d.allowed_actions.includes("decide") ? (
          <DecideDisputeForm
            year={year}
            person={d.person.person_ref}
            element={d.element}
            final={false}
          />
        ) : null}
        {d.allowed_actions.includes("decide_escalation") ? (
          <DecideDisputeForm
            year={year}
            person={d.person.person_ref}
            element={d.element}
            final
          />
        ) : null}
      </div>
    </details>
  );
}

function Step({ label, text }: { label: string; text: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words whitespace-pre-line">{text}</dd>
    </>
  );
}

/** A correction's figures, when the API sends them (the person, Rewards, the CPO). */
function CorrectionRow({ correction: c }: { correction: PayCorrection }) {
  const money = (minor: number | null) =>
    minor === null || c.currency === null
      ? null
      : formatMoney(minor, c.currency);
  const merit =
    money(c.merit_was_minor) && money(c.merit_minor)
      ? `merit ${money(c.merit_was_minor)} to ${money(c.merit_minor)}`
      : null;
  const promotion =
    c.promotion_minor !== null &&
    c.promotion_was_minor !== null &&
    (c.promotion_minor > 0 || c.promotion_was_minor > 0)
      ? `promotion ${money(c.promotion_was_minor)} to ${money(c.promotion_minor)}`
      : null;
  const figures = [merit, promotion].filter(Boolean).join("; ");
  return (
    <li className="border-border rounded-lg border p-3">
      <p className="font-medium">
        Correction: {CORRECTION_STATUS_LABELS[c.status]}
        {c.overpaid ? ` (overpaid: ${c.overpaid})` : ""}
      </p>
      {c.promotion_grade ? (
        <p>
          Promotion line corrected to {c.promotion_grade},{" "}
          {Number(c.promotion_percent).toFixed(1)}%.
        </p>
      ) : null}
      {figures ? <p className="tabular-nums">{figures}</p> : null}
      <p className="text-muted-foreground break-words">
        {c.made_by.display_name}, {formatDateTime(c.made_at)}: {c.reason}
      </p>
      {c.decided_by && c.decided_at ? (
        <p className="text-muted-foreground break-words">
          {c.decided_by.display_name}, {formatDateTime(c.decided_at)}:{" "}
          {c.decision_reason}
        </p>
      ) : null}
    </li>
  );
}
