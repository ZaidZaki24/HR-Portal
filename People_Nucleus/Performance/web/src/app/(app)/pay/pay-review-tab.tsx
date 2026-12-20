import Link from "next/link";

import { EmptyState, LoadError } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { peopleText } from "@/lib/bonus";
import {
  formatDateTime,
  formatDay,
  formatMoney,
  formatPercent,
} from "@/lib/format";
import {
  SCOPE_LABELS,
  barFill,
  barState,
  barText,
  payReviewHref,
  waitingText,
  type PayReview,
  type PayReviewBar,
  type PayReviewLetter,
  type PayReviewSheet,
  type PayReviewSheetSummary,
  type PayReviewUnit,
} from "@/lib/pay-review";
import { cn } from "@/lib/utils";

import {
  AcknowledgeSalaryLetterForm,
  AdjustForm,
  ApproveSheetForm,
  CheckUnitStep,
  OpenDeskStep,
  PromotionForm,
  SendBackForm,
  SignOffForm,
  SubmitSheetStep,
  WithdrawPromotionForm,
} from "./pay-review-forms";
import { SheetBriefing } from "./briefing-panel";
import { PayExplainerPanel } from "./explain-panel";
import { PayReviewTable } from "./pay-review-table";

const PANEL = "glass flex flex-col gap-4 rounded-[14px] p-5";
const CHIP =
  "focus-visible:ring-ring/50 inline-flex min-h-11 items-center rounded-full border px-3 text-sm outline-none focus-visible:ring-3 md:min-h-8";
const LINK =
  "focus-visible:ring-ring/50 rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

/**
 * Pay > Pay review (plan R3-4B; plain BRD section 10; UX-06 and UX-10 *;
 * A-254 to A-258). Rewards opens the desk from the approved matrix; each
 * manager sets their people's final increases within the limit and submits
 * the sheet; the skip-level and the unit CXO approve it; Rewards checks
 * each unit; the CPO signs off the year and the Group CEO the ELT; the
 * person reads their letter from the pay release date. Who sees which
 * sheet and whose pay, and every figure, are the API's.
 */
export async function PayReviewTab({
  year,
  sheet,
  person,
}: {
  year: number;
  sheet?: string;
  person?: string;
}) {
  const api = await apiClient();
  const { data: review } = await api.GET(
    "/api/v1/pay/salary-review/{plan_year}/desk",
    { params: { path: { plan_year: year } } },
  );
  if (!review) {
    return (
      <LoadError title="The pay review could not be loaded">
        That plan year is not there, or not yours to see.
      </LoadError>
    );
  }
  const sheets = [
    ...review.my_sheets,
    ...review.waiting_for_me,
    ...review.other_sheets,
  ];
  const chosenId =
    sheets.find((s) => s.id === sheet)?.id ??
    (review.my_sheets.length === 1 ? review.my_sheets[0]?.id : undefined);
  const { data: shown } = chosenId
    ? await api.GET(
        "/api/v1/pay/salary-review/{plan_year}/desk/sheets/{sheet_id}",
        { params: { path: { plan_year: year, sheet_id: chosenId } } },
      )
    : { data: undefined };
  const nothing =
    !review.desk && !review.my_letter && !review.sees_all && !review.can_open;
  return (
    <div className="flex flex-col gap-6">
      <YearChips review={review} />
      {review.my_letter ? (
        <LetterPanel letter={review.my_letter} year={year} />
      ) : null}
      {review.my_letter ? (
        <PayExplainerPanel year={year} scope="salary" />
      ) : null}
      {review.sees_all || review.can_open ? (
        <DeskPanel review={review} />
      ) : null}
      {nothing ? (
        <EmptyState title="Nothing here yet" scene="inbox">
          Your sheet shows here once Rewards opens the pay review desk, and your
          salary letter once it is released.
        </EmptyState>
      ) : null}
      <SheetLists review={review} chosen={chosenId} />
      {chosenId && !shown ? (
        <LoadError title="That sheet could not be loaded" />
      ) : null}
      {shown ? <SheetView sheet={shown} person={person} /> : null}
      {review.sees_all && review.desk ? <UnitsTable review={review} /> : null}
      {review.sees_all && review.desk ? <BandsPanel review={review} /> : null}
      {review.desk && (review.sees_all || review.sign_offs.length) ? (
        <SignOffPanel review={review} />
      ) : null}
      {review.promotions.length || review.can_record_promotions ? (
        <PromotionsPanel review={review} />
      ) : null}
    </div>
  );
}

function YearChips({ review }: { review: PayReview }) {
  return review.years.length > 1 ? (
    <nav aria-label="Plan year" className="flex flex-wrap gap-2">
      {review.years.map((y) => (
        <Link
          key={y}
          href={payReviewHref(y)}
          aria-current={y === review.plan_year ? "page" : undefined}
          className={cn(
            CHIP,
            y === review.plan_year
              ? "border-brand text-foreground font-medium"
              : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          {y}
        </Link>
      ))}
    </nav>
  ) : (
    <p className="text-muted-foreground text-sm">
      Plan year {review.plan_year}
    </p>
  );
}

/** A live budget bar (UX-06 *): the API's amounts, share and state in words. */
function BudgetBar({ bar, label }: { bar: PayReviewBar; label?: string }) {
  return (
    <div className="flex max-w-xl flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
        <span className="font-medium" dir="auto">
          {label ?? bar.currency}
        </span>
        <span className="tabular-nums">
          {barText(bar)}
          {bar.used_percent ? ` (${formatPercent(bar.used_percent)})` : ""}
        </span>
      </div>
      <div
        className="bg-muted h-2 overflow-hidden rounded-full"
        role="img"
        aria-label={`${barText(bar)}. ${barState(bar)}.`}
      >
        <div
          className={cn(
            "h-full rounded-full",
            bar.over ? "bg-brand" : "bg-foreground/70",
          )}
          style={{ width: `${barFill(bar)}%` }}
        />
      </div>
      <span
        className={cn(
          "text-xs",
          bar.over ? "text-brand-strong font-medium" : "text-muted-foreground",
        )}
      >
        {barState(bar)}, {peopleText(bar.people)}
      </span>
    </div>
  );
}

/** Rewards opens the desk; everyone who reads it sees what it holds. */
function DeskPanel({ review }: { review: PayReview }) {
  const desk = review.desk;
  return (
    <section aria-labelledby="desk-heading" className={PANEL}>
      <div className="flex flex-col gap-1">
        <h2 id="desk-heading" className="title-section">
          {desk ? `Pay review desk ${desk.desk_no}` : "Pay review desk"}
          {review.signed_off ? ": signed off" : ""}
        </h2>
        {desk ? (
          <p className="text-muted-foreground text-sm">
            From build {desk.build_no}, opened by{" "}
            <span dir="auto">{desk.opened_by.display_name}</span>,{" "}
            <span className="tabular-nums">
              {formatDateTime(desk.opened_at)}
            </span>
            . {peopleText(desk.people)} on {desk.sheets} sheets. Managers may
            move a recommendation by up to {desk.adjustment_points} points.
          </p>
        ) : (
          <p className="text-muted-foreground text-sm">
            Not open yet. Rewards opens it once the CPO has approved an option
            for every budget of the newest final build.
          </p>
        )}
      </div>
      {desk?.left_out.length ? (
        <details>
          <summary className="cursor-pointer text-sm">
            Who is left out of the desk, and why
          </summary>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {desk.left_out.map((r) => (
              <li key={r.reason} className="tabular-nums">
                {r.words}: {peopleText(r.people)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {review.open_problems.length ? (
        <ul className="text-muted-foreground list-disc pl-5 text-sm">
          {review.open_problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {review.can_open ? <OpenDeskStep year={review.plan_year} /> : null}
      {review.totals.length ? (
        <div className="flex flex-col gap-3">
          {review.totals.map((bar) => (
            <BudgetBar
              key={bar.currency}
              bar={bar}
              label={`Everyone, ${bar.currency}`}
            />
          ))}
        </div>
      ) : null}
      {review.letter_counts ? (
        <p className="text-muted-foreground text-sm tabular-nums">
          Letters:{" "}
          {review.letter_counts.released
            ? `${review.letter_counts.shown} of ${review.letter_counts.letters} shown, ${review.letter_counts.kept_back} kept back, ${review.letter_counts.acknowledged} acknowledged.`
            : `${review.letter_counts.letters} ready; they show from the pay release date.`}
        </p>
      ) : null}
    </section>
  );
}

function SheetLists({
  review,
  chosen,
}: {
  review: PayReview;
  chosen?: string;
}) {
  const groups: [string, string, PayReviewSheetSummary[]][] = [
    ["mine", "Your sheet", review.my_sheets],
    ["waiting", "Waiting for you", review.waiting_for_me],
    ["others", "Other sheets", review.other_sheets],
  ];
  return (
    <>
      {groups
        .filter(([, , list]) => list.length)
        .map(([id, title, list]) => (
          <section
            key={id}
            aria-labelledby={`sheets-${id}`}
            className="flex flex-col gap-3"
            data-testid={`pay-review-${id}`}
          >
            <h2 id={`sheets-${id}`} className="title-section">
              {title}
            </h2>
            <ul className="glass divide-border divide-y rounded-[14px] text-sm">
              {list.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3"
                >
                  <span className="flex flex-col">
                    <Link
                      href={payReviewHref(review.plan_year, { sheet: s.id })}
                      aria-current={s.id === chosen ? "page" : undefined}
                      className={LINK}
                      dir="auto"
                    >
                      {s.manager.display_name}&apos;s sheet
                    </Link>
                    <span className="text-muted-foreground" dir="auto">
                      {s.unit_name}, {peopleText(s.people)}
                    </span>
                  </span>
                  <span className="flex flex-col items-end text-right">
                    <span>{waitingText(s)}</span>
                    {s.bars.map((bar) => (
                      <span
                        key={bar.currency}
                        className={cn(
                          "text-xs tabular-nums",
                          bar.over
                            ? "text-brand-strong font-medium"
                            : "text-muted-foreground",
                        )}
                      >
                        {barState(bar)}: {barText(bar)}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </>
  );
}

/** UX-06 *: one manager's sheet, its people, its bar and its steps. */
function SheetView({
  sheet,
  person,
}: {
  sheet: PayReviewSheet;
  person?: string;
}) {
  const selected = sheet.rows.find((r) => r.person.person_ref === person);
  return (
    <section
      aria-labelledby="sheet-heading"
      className={PANEL}
      data-testid="pay-review-sheet"
    >
      <div className="flex flex-col gap-1">
        <h2 id="sheet-heading" className="title-section" dir="auto">
          {sheet.manager.display_name}&apos;s sheet, {sheet.unit_name}
        </h2>
        <p className="text-sm">{waitingText(sheet)}</p>
        {sheet.next === "manager" && !sheet.window_open ? (
          <p className="text-muted-foreground text-sm">
            The salary-review window is closed: the sheet changes and is
            submitted only while it is open.
          </p>
        ) : null}
      </div>
      {sheet.sent_back_reason ? (
        <div
          className="border-brand/40 rounded-lg border p-3 text-sm"
          role="status"
        >
          <span className="font-medium">Sent back: </span>
          <span dir="auto">{sheet.sent_back_reason}</span>
        </div>
      ) : null}
      {sheet.bars.map((bar) => (
        <BudgetBar
          key={bar.currency}
          bar={bar}
          label={`This sheet, ${bar.currency}`}
        />
      ))}
      <SheetBriefing year={sheet.plan_year} sheetId={sheet.id} />
      <PayReviewTable
        rows={sheet.rows}
        year={sheet.plan_year}
        sheetId={sheet.id}
        selected={selected?.person.person_ref}
      />
      {sheet.hidden ? (
        <p className="text-muted-foreground text-sm">
          {peopleText(sheet.hidden)} on this sheet whose pay you may not see
          now.
        </p>
      ) : null}
      {selected && sheet.can_edit ? (
        <div className="border-border flex flex-col gap-3 border-t pt-4">
          <h3 className="text-sm font-medium" dir="auto">
            {selected.person.display_name}: recommended{" "}
            {formatPercent(selected.recommended_percent)}
          </h3>
          <AdjustForm
            key={selected.person.person_ref}
            year={sheet.plan_year}
            personRef={selected.person.person_ref}
            name={selected.person.display_name}
            percent={selected.final_percent}
            range={`${formatPercent(selected.low_percent)} and ${formatPercent(selected.high_percent)}`}
          />
        </div>
      ) : sheet.can_edit ? (
        <p className="text-muted-foreground text-sm">
          Choose a person to change their increase.
        </p>
      ) : null}
      {sheet.can_submit ? (
        <SubmitSheetStep year={sheet.plan_year} sheetId={sheet.id} />
      ) : null}
      {sheet.can_approve || sheet.can_send_back ? (
        <div className="border-border grid gap-6 border-t pt-4 md:grid-cols-2">
          {sheet.can_approve ? (
            <ApproveSheetForm year={sheet.plan_year} sheetId={sheet.id} />
          ) : null}
          {sheet.can_send_back ? (
            <SendBackForm year={sheet.plan_year} sheetId={sheet.id} />
          ) : null}
        </div>
      ) : null}
      {sheet.steps.length ? (
        <details>
          <summary className="cursor-pointer text-sm">
            What happened to this sheet
          </summary>
          <ol className="mt-2 flex flex-col gap-1 text-sm">
            {sheet.steps.map((step, i) => (
              <li key={`${step.step}-${i}`}>
                <span className="font-medium">{step.step_words}</span> by{" "}
                <span dir="auto">{step.by.display_name}</span>,{" "}
                <span className="tabular-nums">{formatDateTime(step.at)}</span>
                {step.reason ? (
                  <>
                    : <span dir="auto">{step.reason}</span>
                  </>
                ) : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}

/** Rewards' check (A-255, A-256): each unit's sheets, budgets and ordering flags. */
function UnitsTable({ review }: { review: PayReview }) {
  return (
    <section
      aria-labelledby="units-heading"
      className="flex flex-col gap-3"
      data-testid="pay-review-units"
    >
      <h2 id="units-heading" className="title-section">
        Units
      </h2>
      <ul className="flex flex-col gap-4">
        {review.units.map((unit) => (
          <UnitRow
            key={unit.unit_ref ?? "none"}
            unit={unit}
            year={review.plan_year}
          />
        ))}
      </ul>
    </section>
  );
}

function UnitRow({ unit, year }: { unit: PayReviewUnit; year: number }) {
  const state = unit.checked
    ? "Checked by Rewards"
    : unit.ready
      ? "Ready for Rewards' check"
      : `${unit.waiting} of ${unit.sheets} sheets not yet approved`;
  return (
    <li className={PANEL}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="font-medium" dir="auto">
          {unit.unit_name}
        </h3>
        <span className="text-sm">{state}</span>
      </div>
      {unit.bars.map((bar) => (
        <BudgetBar key={bar.currency} bar={bar} />
      ))}
      {unit.flags.length ? (
        <details>
          <summary className="cursor-pointer text-sm">
            {unit.flags.length} ordering{" "}
            {unit.flags.length === 1 ? "flag" : "flags"}
          </summary>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {unit.flags.map((flag) => (
              <li
                key={`${flag.lower.person_ref}-${flag.higher.person_ref}-${flag.why}`}
              >
                <span dir="auto">{flag.lower.display_name}</span> {flag.words} (
                <span dir="auto">{flag.higher.display_name}</span>).
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="text-muted-foreground text-sm">No ordering flags.</p>
      )}
      {unit.can_check ? (
        <CheckUnitStep
          year={year}
          unitRef={unit.unit_ref}
          unitName={unit.unit_name}
        />
      ) : null}
    </li>
  );
}

/** Each budget and grade band against the approved matrix's share (A-256). */
function BandsPanel({ review }: { review: PayReview }) {
  if (!review.bands.length) return null;
  return (
    <section aria-labelledby="bands-heading" className={PANEL}>
      <h2 id="bands-heading" className="title-section">
        Grade bands
      </h2>
      <div className="grid gap-4 md:grid-cols-2">
        {review.bands.map((bar) => (
          <BudgetBar
            key={`${bar.entity_ref}-${bar.currency}-${bar.grade_band}`}
            bar={bar}
            label={`${bar.entity_name}, ${bar.grade_band.replace("_", " to ")}, ${bar.currency}`}
          />
        ))}
      </div>
    </section>
  );
}

function SignOffPanel({ review }: { review: PayReview }) {
  return (
    <section aria-labelledby="sign-off-heading" className={PANEL}>
      <h2 id="sign-off-heading" className="title-section">
        Sign-off
      </h2>
      {review.sign_offs.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {review.sign_offs.map((s) => (
            <li key={s.scope}>
              <span className="font-medium">{SCOPE_LABELS[s.scope]}</span>{" "}
              signed off by <span dir="auto">{s.signed_by.display_name}</span>,{" "}
              <span className="tabular-nums">
                {formatDateTime(s.signed_at)}
              </span>
              {s.reason ? (
                <>
                  : <span dir="auto">{s.reason}</span>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">
          The CPO signs off the year once Rewards has checked every unit
          {review.needs_elt
            ? "; the Group CEO signs off the ELT members' increases"
            : ""}
          .
        </p>
      )}
      <div className="grid gap-6 md:grid-cols-2">
        {review.can_sign_off_year ? (
          <SignOffForm
            year={review.plan_year}
            scope="year"
            label="Sign off the year"
          />
        ) : null}
        {review.can_sign_off_elt ? (
          <SignOffForm
            year={review.plan_year}
            scope="elt"
            label="Sign off the ELT increases"
          />
        ) : null}
      </div>
    </section>
  );
}

/** Rewards records promotions before the final build (A-257). */
function PromotionsPanel({ review }: { review: PayReview }) {
  return (
    <section
      aria-labelledby="promotions-heading"
      className={PANEL}
      data-testid="pay-review-promotions"
    >
      <div className="flex flex-col gap-1">
        <h2 id="promotions-heading" className="title-section">
          Promotions
        </h2>
        <p className="text-muted-foreground text-sm">
          A promotion is its own line, outside the merit budget. The build, the
          compa-ratio, the matrix cell and the minimum use the new grade; merit
          follows the promotion.
        </p>
      </div>
      {review.promotions.length ? (
        <ul className="divide-border divide-y text-sm">
          {review.promotions.map((p) => (
            <li key={p.person.person_ref} className="flex flex-col gap-2 py-3">
              <span>
                <span className="font-medium" dir="auto">
                  {p.person.display_name}
                </span>{" "}
                to {p.new_grade}, {formatPercent(p.increase_percent)}.{" "}
                <span dir="auto">{p.reason}</span>
              </span>
              <span className="text-muted-foreground">
                Recorded by <span dir="auto">{p.recorded_by.display_name}</span>
                , {formatDateTime(p.recorded_at)}.{" "}
                {p.in_newest_build
                  ? "In the newest final build."
                  : "Counts from the next final build."}
              </span>
              {review.can_record_promotions ? (
                <details>
                  <summary className="cursor-pointer">Withdraw</summary>
                  <div className="mt-2">
                    <WithdrawPromotionForm
                      year={review.plan_year}
                      personRef={p.person.person_ref}
                      name={p.person.display_name}
                    />
                  </div>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {review.can_record_promotions ? (
        <details>
          <summary className="cursor-pointer text-sm">
            Record a promotion
          </summary>
          <div className="mt-3">
            <PromotionForm year={review.plan_year} />
          </div>
        </details>
      ) : null}
    </section>
  );
}

/** UX-10 *: the person's salary letter and how it was worked out (A-258). */
function LetterPanel({
  letter,
  year,
}: {
  letter: PayReviewLetter;
  year: number;
}) {
  const panel = letter.panel;
  const money = (minor: number) => formatMoney(minor, letter.currency);
  return (
    <section
      aria-labelledby="salary-letter-heading"
      className={PANEL}
      data-testid="salary-letter"
    >
      <h2 id="salary-letter-heading" className="title-section">
        Your {year} salary letter
      </h2>
      {panel.corrected_on ? (
        <p className="text-sm" data-testid="salary-letter-corrected">
          Corrected after your dispute, approved by the CPO on{" "}
          {formatDay(panel.corrected_on)}.
        </p>
      ) : null}
      <dl className="grid max-w-xl grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
        <dt>Monthly base now</dt>
        <dd className="text-right tabular-nums">
          {money(letter.monthly_base_minor)}
        </dd>
        {letter.promotion_grade ? (
          <>
            <dt>
              Promotion to {letter.promotion_grade},{" "}
              {formatPercent(letter.promotion_percent)}
            </dt>
            <dd className="text-right tabular-nums">
              {money(letter.promotion_minor)}
            </dd>
          </>
        ) : null}
        <dt>Increase, {formatPercent(letter.merit_percent)}</dt>
        <dd className="text-right tabular-nums">{money(letter.merit_minor)}</dd>
        <dt className="font-medium">New monthly base</dt>
        <dd className="text-right font-medium tabular-nums">
          {money(letter.new_monthly_base_minor)}
        </dd>
        {letter.effective_on ? (
          <>
            <dt>From</dt>
            <dd className="text-right tabular-nums">
              {formatDay(letter.effective_on)}
            </dd>
          </>
        ) : null}
      </dl>
      <details>
        <summary className="cursor-pointer text-sm">
          How this was calculated
        </summary>
        <dl className="mt-3 grid max-w-xl grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
          <dt>Your rating</dt>
          <dd className="text-right font-mono">{panel.rating}</dd>
          <dt>Your compa-ratio</dt>
          <dd className="text-right tabular-nums">{panel.cr}</dd>
          <dt>The matrix cell</dt>
          <dd className="text-right tabular-nums">
            {formatPercent(panel.cell_percent) || "None"}
          </dd>
          {panel.floor_percent ? (
            <>
              <dt>The minimum increase for you</dt>
              <dd className="text-right tabular-nums">
                {formatPercent(panel.floor_percent)}
              </dd>
            </>
          ) : null}
          <dt>Recommended</dt>
          <dd className="text-right tabular-nums">
            {formatPercent(panel.recommended_percent)}
          </dd>
          <dt>Your manager&apos;s change</dt>
          <dd className="text-right" dir="auto">
            {panel.changed ? (panel.change_reason ?? "Changed") : "None"}
          </dd>
          <dt className="font-medium">Final increase</dt>
          <dd className="text-right font-medium tabular-nums">
            {formatPercent(panel.final_percent)}
          </dd>
        </dl>
      </details>
      {letter.acknowledged_at ? (
        <p className="text-muted-foreground text-sm">
          Acknowledged {formatDateTime(letter.acknowledged_at)}
          {letter.response ? (
            <>
              : <span dir="auto">{letter.response}</span>
            </>
          ) : null}
          .
        </p>
      ) : (
        <AcknowledgeSalaryLetterForm year={year} />
      )}
    </section>
  );
}
