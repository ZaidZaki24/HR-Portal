import { ChevronLeft, ChevronRight, X } from "lucide-react";
import Link from "next/link";

import { TabTransition } from "@/components/app-shell/page-transition";
import { PastYears } from "@/components/history/past-years";
import { EmptyState, LoadError, PageHeader } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { formatDateTime, formatDay, formatPercent } from "@/lib/format";
import {
  MY_STAGE_LABELS,
  RATING_TABS,
  concernText,
  departmentStepText,
  disputeSummaryRows,
  giveLabel,
  myStageText,
  peopleText,
  scrutinyText,
  sendBackText,
  tabsFor,
  unitStepText,
  waitingTexts,
  windowText,
  yearText,
  type Adjustment,
  type Concern,
  type GuardrailReport,
  type GuardrailsWaiting,
  type PanelCandidates,
  type RatingDetail,
  type RatingTab,
  type RatingsOverview,
} from "@/lib/ratings";
import { getSession } from "@/lib/session";
import { cn } from "@/lib/utils";

import {
  AssessmentView,
  DisputeFacts,
  Fact,
  HandoverList,
  LeaveList,
  PANEL,
  VersionList,
  WhatTable,
} from "./rating-parts";
import {
  AcknowledgeChangeForm,
  AcknowledgeForm,
  ChangeAnswerForm,
  CloseConcernForm,
  ConsultationForm,
  CycleStep,
  DecisionForm,
  DisputeForm,
  ExclusionForm,
  GiveRatingForm,
  HandoverForm,
  LeaveForm,
  ManagerAssessmentForm,
  OpenEvidenceButton,
  PanelForm,
  ProposeChangeForm,
  RaiseConcernForm,
  RulingForm,
  SelfAssessmentForm,
  SendBackForm,
  StatementForm,
  WithdrawChangeButton,
} from "./rating-forms";
import {
  EvidencePackPanel,
  FairnessLiveView,
  FairnessReportView,
  SkewPanel,
} from "./calibration-agent-parts";
import { CalibrationRoom } from "./calibration-room";
import { FairnessRun } from "./fairness-run";
import {
  DisputesTable,
  RatingPeopleTable,
  RatingTotalsTable,
  TimeBoxesTable,
} from "./rating-tables";

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

const SUMMARY =
  "focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9";

/**
 * Ratings (plan R3-2A; plain BRD section 8; A-189 to A-200): a person's own
 * rating, the ratings they may see, the cycle's steps and disputes. Who is
 * rated, who may see or change what, the rating window and the release date
 * are the backend's: this page shows the tabs, rows and actions the API
 * returns, and every look at someone else's rating is logged by the backend.
 */
export default async function RatingsPage(props: PageProps<"/ratings">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const params = await props.searchParams;
  const askedYear = Number(first(params.year));
  const api = await apiClient();
  const { data: overview } = await api.GET("/api/v1/ratings", {
    params: {
      query:
        Number.isInteger(askedYear) && askedYear ? { year: askedYear } : {},
    },
  });
  if (!overview) return <LoadError title="Ratings could not be loaded" />;
  const year = overview.plan_year;
  const tabs = tabsFor(overview);
  const asked = first(params.tab) as RatingTab;
  const tab: RatingTab | undefined = tabs.includes(asked) ? asked : tabs[0];

  const header = (
    <PageHeader
      title="Ratings"
      description="The what comes from your KPIs, the how from the JazzWorld Manifesto. A person decides every rating, and every change keeps its reason."
    />
  );
  const status = (
    <div className="-mt-4 mb-6 flex flex-col gap-1 text-sm">
      <p data-testid="rating-year">{yearText(overview)}</p>
      <p className="text-muted-foreground" data-testid="rating-window">
        {windowText(overview)}
      </p>
    </div>
  );
  const years = <YearSwitch overview={overview} tab={tab} />;
  const waits = waitingTexts(overview);
  const waiting = waits.length ? (
    <section
      aria-labelledby="waiting-heading"
      className={cn(PANEL, "mb-6 gap-2")}
      data-testid="rating-waiting"
    >
      <h2 id="waiting-heading" className="text-sm font-medium">
        Waiting for you
      </h2>
      <ul className="flex flex-col gap-1 text-sm">
        {waits.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  ) : null;

  if (!overview.set_up || !tab) {
    return (
      <>
        {header}
        {status}
        {years}
        <Handovers overview={overview} />
        <EmptyState title="Nothing to show" scene="inbox">
          {!overview.set_up
            ? `Plan year ${year} is not set up yet.`
            : "You are not rated this year, and no one else's rating is yours to see."}
        </EmptyState>
      </>
    );
  }

  let body;
  const commentMin = overview.comment_min_chars;
  if (tab === "mine") body = await MineTab({ overview });
  else if (tab === "people") {
    body = await PeopleTab({ year, person: first(params.person), commentMin });
  } else if (tab === "cycle") body = await CycleTab({ year });
  else if (tab === "calibration") {
    body = await CalibrationTab({
      year,
      group: first(params.group),
      department: first(params.department),
      rating: first(params.rating),
    });
  } else if (tab === "fairness") {
    body = await FairnessTab({ year, unit: first(params.unit) });
  } else body = await DisputesTab({ year });

  const shown = RATING_TABS.filter((t) => tabs.includes(t.id));
  return (
    <>
      {header}
      {status}
      {years}
      <Handovers overview={overview} />
      {waiting}
      {shown.length > 1 ? (
        <nav
          aria-label="Ratings"
          className="border-border mb-6 flex gap-1 overflow-x-auto border-b"
        >
          {shown.map((t, index) => (
            <Link
              key={t.id}
              href={`/ratings?tab=${t.id}&year=${year}`}
              transitionTypes={[
                index > shown.findIndex((other) => other.id === tab)
                  ? "nav-lateral-right"
                  : "nav-lateral-left",
              ]}
              aria-current={t.id === tab ? "page" : undefined}
              className={cn(
                "focus-visible:ring-ring/50 -mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm outline-none focus-visible:ring-3 md:min-h-9",
                t.id === tab
                  ? "border-brand text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground border-transparent",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      ) : null}
      <TabTransition tab={tab}>{body}</TabTransition>
    </>
  );
}

/** The plan years that are set up, one step either way. */
function YearSwitch({
  overview,
  tab,
}: {
  overview: RatingsOverview;
  tab: RatingTab | undefined;
}) {
  const year = overview.plan_year;
  const earlier = overview.years.filter((y) => y < year).at(-1);
  const later = overview.years.find((y) => y > year);
  if (earlier === undefined && later === undefined) return null;
  const href = (y: number) => `/ratings?year=${y}${tab ? `&tab=${tab}` : ""}`;
  const link =
    "text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm outline-none focus-visible:ring-3 md:min-h-8";
  return (
    <nav aria-label="Plan year" className="-mt-3 mb-6 flex items-center gap-1">
      {earlier !== undefined ? (
        <Link href={href(earlier)} className={link}>
          <ChevronLeft aria-hidden className="size-4" />
          {earlier}
        </Link>
      ) : null}
      <span
        aria-current="page"
        className="bg-brand-tint text-brand-strong rounded-full px-2.5 py-1 text-sm font-medium tabular-nums"
      >
        Plan year {year}
      </span>
      {later !== undefined ? (
        <Link href={href(later)} className={link}>
          {later}
          <ChevronRight aria-hidden className="size-4" />
        </Link>
      ) : null}
    </nav>
  );
}

/** Notes this person is asked to write as someone's former manager (A-198). */
function Handovers({ overview }: { overview: RatingsOverview }) {
  const asked = overview.handovers_to_write;
  if (asked.length === 0) return null;
  return (
    <section
      aria-labelledby="handovers-heading"
      className={cn(PANEL, "mb-8")}
      data-testid="handovers-to-write"
    >
      <h2 id="handovers-heading" className="title-section">
        Hand-over notes to write
      </h2>
      <p className="text-muted-foreground text-sm">
        These people moved to a new manager. Your note is read as their rating
        is.
      </p>
      <ul className="flex flex-col gap-6">
        {asked.map((h) => (
          <li key={h.id} className="flex flex-col gap-2">
            <p className="text-sm">
              <span className="font-medium" dir="auto">
                {h.person.display_name}
              </span>
              <span className="text-muted-foreground">
                {" "}
                · {h.plan_year}
                {h.new_manager ? (
                  <>
                    {" "}
                    · now with{" "}
                    <span dir="auto">{h.new_manager.display_name}</span>
                  </>
                ) : null}
              </span>
            </p>
            <HandoverForm
              handoverId={h.id}
              note={h.note}
              personName={h.person.display_name}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ClosePanel({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex size-11 items-center justify-center rounded-md outline-none focus-visible:ring-3 md:size-8"
    >
      <X aria-hidden className="size-4" />
    </Link>
  );
}

async function MineTab({ overview }: { overview: RatingsOverview }) {
  const year = overview.plan_year;
  const api = await apiClient();
  const { data: mine } = await api.GET("/api/v1/ratings/{plan_year}/mine", {
    params: { path: { plan_year: year } },
  });
  if (!mine) return <LoadError title="Your rating could not be loaded" />;
  const can = (action: string) => mine.allowed_actions.includes(action);
  const shown = mine.stage === "released" || mine.stage === "acknowledged";
  // Your own evidence from the release date (plan R3-2D slice 2): no flags.
  const own = shown
    ? (
        await api.GET("/api/v1/ratings/{plan_year}/mine/evidence", {
          params: { path: { plan_year: year } },
        })
      ).data
    : undefined;
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="mine-heading" className={PANEL}>
        <div>
          <h2 id="mine-heading" className="title-section">
            Your {year} rating
          </h2>
          <p className="text-muted-foreground text-sm">
            {MY_STAGE_LABELS[mine.stage]}
          </p>
        </div>
        <p className="text-sm" data-testid="my-stage">
          {myStageText(mine, overview.release_on)}
        </p>
        {shown ? (
          <>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
              <Fact label="Rating">
                <span
                  className="text-2xl font-semibold"
                  data-testid="my-rating-code"
                >
                  {mine.code}
                </span>
              </Fact>
              <Fact label="What score">
                <span className="tabular-nums">
                  {formatPercent(mine.what_score) || "None"}
                </span>
              </Fact>
              {mine.dispute_by ? (
                <Fact label="May be disputed until">
                  <span className="tabular-nums">
                    {formatDay(mine.dispute_by)}
                  </span>
                </Fact>
              ) : null}
              {mine.acknowledgement ? (
                <Fact label="Acknowledged">
                  <span className="tabular-nums">
                    {formatDateTime(mine.acknowledgement.acknowledged_at)}
                  </span>
                </Fact>
              ) : null}
            </dl>
            {mine.acknowledgement?.response ? (
              <p className="text-sm break-words whitespace-pre-line" dir="auto">
                <span className="text-muted-foreground">Your response: </span>
                {mine.acknowledgement.response}
              </p>
            ) : null}
            <div>
              <h3 className="mb-2 text-sm font-medium">How it got here</h3>
              <VersionList versions={mine.versions} />
            </div>
            {mine.manager_assessment ? (
              <AssessmentView
                title="Your manager's how"
                assessment={mine.manager_assessment}
              />
            ) : null}
            {mine.handovers.length ? (
              <div>
                <h3 className="mb-2 text-sm font-medium">Hand-over notes</h3>
                <HandoverList handovers={mine.handovers} />
              </div>
            ) : null}
            {mine.leave.length ? (
              <div>
                <h3 className="mb-2 text-sm font-medium">Long leave</h3>
                <LeaveList leave={mine.leave} />
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      {own ? <EvidencePackPanel pack={own} own /> : null}

      {can("acknowledge") ? (
        <section aria-labelledby="ack-heading" className="flex flex-col gap-3">
          <h2 id="ack-heading" className="title-section">
            Acknowledge
          </h2>
          <AcknowledgeForm year={year} />
        </section>
      ) : null}

      {mine.dispute ? (
        <section aria-labelledby="dispute-heading" className={PANEL}>
          <h2 id="dispute-heading" className="title-section">
            Your dispute
          </h2>
          <DisputeFacts dispute={mine.dispute} />
        </section>
      ) : can("dispute") ? (
        <details>
          <summary className={SUMMARY}>Dispute your rating</summary>
          <div className="mt-3">
            <DisputeForm year={year} />
          </div>
        </details>
      ) : null}

      {mine.criteria && (can("self_assess") || mine.self_assessment) ? (
        <section aria-labelledby="self-heading" className="flex flex-col gap-4">
          <h2 id="self-heading" className="title-section">
            Your self-reflection
          </h2>
          {can("self_assess") ? (
            <SelfAssessmentForm
              year={year}
              criteria={mine.criteria}
              saved={mine.self_assessment}
            />
          ) : mine.self_assessment ? (
            <AssessmentView
              title="As you saved it"
              assessment={mine.self_assessment}
            />
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

async function PeopleTab({
  year,
  person,
  commentMin,
}: {
  year: number;
  person: string;
  commentMin: number;
}) {
  const api = await apiClient();
  const [{ data: list }, detail, past, evidence] = await Promise.all([
    api.GET("/api/v1/ratings/{plan_year}/people", {
      params: { path: { plan_year: year } },
    }),
    person
      ? api.GET("/api/v1/ratings/{plan_year}/people/{person_ref}", {
          params: { path: { plan_year: year, person_ref: person } },
        })
      : Promise.resolve(null),
    // Their past years from ENABLE (A-220, A-221), as far as the caller may
    // see them; the look is logged by the backend.
    person
      ? api.GET("/api/v1/history/people/{person_ref}", {
          params: { path: { person_ref: person } },
        })
      : Promise.resolve(null),
    // The Calibration Agent's evidence pack (plan R3-2C, A-250): only for
    // whoever has a step in the rating; anyone else gets none.
    person
      ? api.GET("/api/v1/ratings/{plan_year}/people/{person_ref}/evidence", {
          params: { path: { plan_year: year, person_ref: person } },
        })
      : Promise.resolve(null),
  ]);
  if (!list) return <LoadError title="The ratings could not be loaded" />;
  const rating = detail?.data;
  const history = past?.data;
  const pack = evidence?.data;
  // Who may sit on the panel (A-322), only when the CPO may appoint one.
  const candidates = rating?.dispute?.allowed_actions.includes("appoint_panel")
    ? (
        await api.GET(
          "/api/v1/ratings/{plan_year}/people/{person_ref}/dispute/panel-candidates",
          { params: { path: { plan_year: year, person_ref: person } } },
        )
      ).data
    : undefined;
  return (
    <div className="flex flex-col gap-6">
      {person && !rating ? (
        <p role="status" className="text-muted-foreground text-sm">
          That rating is not yours to see, or there is none.
        </p>
      ) : null}
      {rating ? (
        <PersonRating
          rating={rating}
          commentMin={commentMin}
          candidates={candidates}
        />
      ) : null}
      {rating && pack ? <EvidencePackPanel pack={pack} /> : null}
      {history ? <PastYears history={history} mine={false} /> : null}
      {list.people.length === 0 ? (
        <EmptyState title="No ratings to show" scene="inbox">
          You see the ratings of the people in your line, unit or role.
        </EmptyState>
      ) : (
        <RatingPeopleTable
          year={year}
          rows={list.people}
          selected={rating?.person.person_ref}
        />
      )}
    </div>
  );
}

function PersonRating({
  rating,
  commentMin,
  candidates,
}: {
  rating: RatingDetail;
  commentMin: number;
  candidates?: PanelCandidates;
}) {
  const year = rating.plan_year;
  const ref = rating.person.person_ref;
  const can = (action: string) => rating.allowed_actions.includes(action);
  return (
    <section
      aria-labelledby="rating-heading"
      className={PANEL}
      data-testid="rating-detail"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="rating-heading"
            className="title-section break-words"
            dir="auto"
          >
            {rating.person.display_name}
          </h2>
          <p className="text-muted-foreground text-sm" dir="auto">
            {[
              rating.unit_name,
              rating.manager ? `Manager ${rating.manager.display_name}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <ClosePanel
          href={`/ratings?tab=people&year=${year}`}
          label="Close the rating"
        />
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        <Fact label="Rating">
          <span className="text-2xl font-semibold" data-testid="rating-code">
            {rating.code ?? "None yet"}
          </span>
        </Fact>
        <Fact label="Stage">
          <span data-testid="rating-stage">{rating.stage_words}</span>
        </Fact>
        {rating.sits_words ? (
          <Fact label="With">
            <span data-testid="rating-sits">{rating.sits_words}</span>
          </Fact>
        ) : null}
        {rating.department_head ? (
          <Fact label="Head of department">
            <span dir="auto">{rating.department_head.display_name}</span>
          </Fact>
        ) : null}
        <Fact label="You see it as" wide>
          {rating.seen_as}
        </Fact>
      </dl>
      {rating.back_with_manager ? (
        <p className="text-sm" dir="auto" data-testid="rating-sent-back">
          {sendBackText(rating.back_with_manager)} by{" "}
          {rating.back_with_manager.sent_by.display_name}:{" "}
          {rating.back_with_manager.comment}
        </p>
      ) : null}
      {rating.exclusion ? (
        <p className="text-sm" dir="auto">
          Left out of this year&apos;s ratings: {rating.exclusion.reason}
          <span className="text-muted-foreground block text-xs">
            <span dir="auto">{rating.exclusion.set_by.display_name}</span>,{" "}
            <span className="tabular-nums">
              {formatDateTime(rating.exclusion.set_at)}
            </span>
          </span>
        </p>
      ) : null}

      {can("give") && can("open_evidence") ? (
        <div className="flex flex-col gap-2" data-testid="open-evidence">
          <h3 className="text-sm font-medium">
            {rating.code ? "Change the rating" : "Give a rating"}
          </h3>
          <OpenEvidenceButton year={year} personRef={ref} />
        </div>
      ) : can("give") ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            {rating.code ? "Change the rating" : "Give a rating"}
          </h3>
          <GiveRatingForm
            year={year}
            personRef={ref}
            submitLabel={giveLabel(rating.change_step)}
            step={rating.change_step}
            commentMin={commentMin}
          />
        </div>
      ) : null}

      {rating.consultation ? (
        <div className="flex flex-col gap-2" data-testid="rating-consultation">
          <h3 className="text-sm font-medium">The manager&apos;s answer</h3>
          <p className="text-sm" dir="auto">
            {rating.consultation.answer === null
              ? `Waiting for ${rating.consultation.manager.display_name} on the change to ${rating.consultation.code}.`
              : `${rating.consultation.manager.display_name} ${rating.consultation.answer === "agree" ? "agrees" : "does not agree"} with the change to ${rating.consultation.code}.`}
          </p>
          {rating.consultation.comment ? (
            <p className="text-sm break-words whitespace-pre-line" dir="auto">
              {rating.consultation.comment}
            </p>
          ) : null}
          {can("answer_consultation") ? (
            <ConsultationForm year={year} personRef={ref} />
          ) : null}
        </div>
      ) : null}

      {can("propose_change") ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Propose a change</h3>
          <ProposeChangeForm
            year={year}
            personRef={ref}
            commentMin={commentMin}
          />
        </div>
      ) : null}

      {rating.adjustments.length ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">Proposed changes</h3>
          <ol className="flex flex-col gap-4">
            {rating.adjustments.map((a) => (
              <AdjustmentItem key={a.id} year={year} adjustment={a} />
            ))}
          </ol>
        </div>
      ) : null}

      {rating.scrutiny.length ? (
        <div className="flex flex-col gap-3" data-testid="rating-scrutiny">
          <h3 className="text-sm font-medium">
            The HRBP&apos;s acknowledgement
          </h3>
          <ol className="flex flex-col gap-4 text-sm">
            {rating.scrutiny.map((row) => (
              <li
                key={row.id}
                className={cn(
                  "flex flex-col gap-1 border-l-2 pl-3",
                  row.acknowledged_at ? "border-border" : "border-warning",
                )}
              >
                <span>
                  Version {row.version_no} ({row.code}):{" "}
                  {row.reasons_words.join("; ")}
                </span>
                <span className="text-muted-foreground text-xs">
                  {scrutinyText(row)}
                  {row.acknowledged_at ? (
                    <>
                      {", "}
                      <span className="tabular-nums">
                        {formatDateTime(row.acknowledged_at)}
                      </span>
                    </>
                  ) : null}
                </span>
                {row.comment ? (
                  <span className="break-words whitespace-pre-line" dir="auto">
                    {row.comment}
                  </span>
                ) : null}
                {row.may_acknowledge ? (
                  <div className="mt-2">
                    <AcknowledgeChangeForm year={year} scrutinyId={row.id} />
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {rating.concerns.length ? (
        <div className="flex flex-col gap-3" data-testid="rating-concerns">
          <h3 className="text-sm font-medium">The HRBP&apos;s concerns</h3>
          <ol className="flex flex-col gap-4 text-sm">
            {rating.concerns.map((concern) => (
              <ConcernItem key={concern.id} year={year} concern={concern} />
            ))}
          </ol>
        </div>
      ) : null}
      {can("raise_concern") ? (
        <details>
          <summary className={SUMMARY}>Record a concern</summary>
          <div className="mt-3">
            <RaiseConcernForm year={year} personRef={ref} />
          </div>
        </details>
      ) : null}

      {can("send_back") ? (
        <details>
          <summary className={SUMMARY}>Send it back</summary>
          <div className="mt-3">
            <SendBackForm
              year={year}
              personRef={ref}
              description="Only this rating goes back to the stage below, with your comment."
            />
          </div>
        </details>
      ) : null}

      <div>
        <h3 className="mb-2 text-sm font-medium">Versions</h3>
        <VersionList versions={rating.versions} />
      </div>

      {rating.send_backs.length ? (
        <div>
          <h3 className="mb-2 text-sm font-medium">Sent back</h3>
          <ol className="flex flex-col gap-3 text-sm">
            {rating.send_backs.map((b) => (
              <li
                key={`${b.sent_at}-${b.to_stage}`}
                className="border-border flex flex-col gap-0.5 border-l-2 pl-3"
              >
                <span>{sendBackText(b)}</span>
                <span className="text-muted-foreground text-xs">
                  <span dir="auto">{b.sent_by.display_name}</span>,{" "}
                  <span className="tabular-nums">
                    {formatDateTime(b.sent_at)}
                  </span>
                </span>
                <span className="break-words whitespace-pre-line" dir="auto">
                  {b.comment}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      <div>
        <h3 className="mb-2 text-sm font-medium">What score</h3>
        <WhatTable what={rating.what} year={year} personRef={ref} />
      </div>

      {/* Folded away: a comment per criterion can run to 2,000 characters. */}
      {rating.self_assessment ? (
        <details>
          <summary className={SUMMARY}>Self-reflection</summary>
          <div className="mt-3">
            <AssessmentView
              title="As the person saved it"
              assessment={rating.self_assessment}
            />
          </div>
        </details>
      ) : null}
      {rating.manager_assessment && !can("assess") ? (
        <details>
          <summary className={SUMMARY}>The manager&apos;s how</summary>
          <div className="mt-3">
            <AssessmentView
              title="As the manager saved it"
              assessment={rating.manager_assessment}
            />
          </div>
        </details>
      ) : null}
      {can("assess") && rating.criteria ? (
        <details open={!rating.manager_assessment}>
          <summary className={SUMMARY}>
            {rating.manager_assessment
              ? "Change the manager's how"
              : "The manager's how"}
          </summary>
          <div className="mt-3">
            {rating.manager_assessment ? (
              <div className="mb-4">
                <AssessmentView
                  title="As saved"
                  assessment={rating.manager_assessment}
                />
              </div>
            ) : null}
            <ManagerAssessmentForm
              year={year}
              personRef={ref}
              criteria={rating.criteria}
              saved={rating.manager_assessment}
            />
          </div>
        </details>
      ) : null}

      {rating.handovers.length ? (
        <div>
          <h3 className="mb-2 text-sm font-medium">Hand-over notes</h3>
          <HandoverList handovers={rating.handovers} />
        </div>
      ) : null}

      {rating.dispute ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">Dispute</h3>
          <DisputeFacts dispute={rating.dispute} />
          {rating.dispute.allowed_actions.includes("appoint_panel") ? (
            candidates ? (
              <PanelForm year={year} personRef={ref} candidates={candidates} />
            ) : (
              <p role="status" className="text-muted-foreground text-sm">
                Who may sit on the panel could not be loaded.
              </p>
            )
          ) : null}
          {rating.dispute.allowed_actions.includes("give_statement") ? (
            <StatementForm year={year} personRef={ref} />
          ) : null}
          {rating.dispute.allowed_actions.includes("decide") ? (
            <DecisionForm
              year={year}
              personRef={ref}
              byGroupCeo={rating.dispute.decided_by_group_ceo}
            />
          ) : null}
        </div>
      ) : null}

      {rating.leave.length ? (
        <div>
          <h3 className="mb-2 text-sm font-medium">Long leave</h3>
          <LeaveList leave={rating.leave} />
        </div>
      ) : null}
      {can("record_leave") ? (
        <details>
          <summary className={SUMMARY}>Record long leave</summary>
          <div className="mt-3">
            <LeaveForm personRef={ref} />
          </div>
        </details>
      ) : null}
      {can("exclude") || can("include") ? (
        <details>
          <summary className={SUMMARY}>
            {can("exclude")
              ? "Leave out of this year's ratings"
              : "Rate this year again"}
          </summary>
          <div className="mt-3">
            <ExclusionForm
              year={year}
              personRef={ref}
              exclude={can("exclude")}
            />
          </div>
        </details>
      ) : null}
    </section>
  );
}

const PERSON_LINK =
  "focus-visible:ring-ring/50 rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

/** What waits for the caller before a stage closes (plan R3-2D slice 2):
 * each item opens the person's rating, where it is closed. */
function GuardrailsWaitingPanel({
  year,
  waiting,
}: {
  year: number;
  waiting: GuardrailsWaiting;
}) {
  const { acknowledgements, concerns, flags } = waiting;
  if (!acknowledgements.length && !concerns.length && !flags.length)
    return null;
  const href = (ref: string) =>
    `/ratings?tab=people&year=${year}&person=${encodeURIComponent(ref)}`;
  const group = (
    heading: string,
    items: { id: string; ref: string; name: string; what: string }[],
  ) =>
    items.length ? (
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">
          {heading} <span className="tabular-nums">({items.length})</span>
        </h3>
        <ul className="flex flex-col gap-2 text-sm">
          {items.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col gap-0.5">
              <Link href={href(item.ref)} className={PERSON_LINK} dir="auto">
                {item.name}
              </Link>
              <span className="text-muted-foreground break-words" dir="auto">
                {item.what}
              </span>
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <section
      aria-labelledby="guardrails-heading"
      className={cn(PANEL, "gap-4")}
      data-testid="guardrails-waiting"
    >
      <div>
        <h2 id="guardrails-heading" className="title-section">
          Before the stage closes
        </h2>
        <p className="text-muted-foreground text-sm">
          No stage closes while one of these is open.
        </p>
      </div>
      {group(
        "Changes to acknowledge",
        acknowledgements.map((a) => ({
          id: a.id,
          ref: a.person.person_ref,
          name: a.person.display_name,
          what: `Version ${a.version_no} (${a.code}): ${a.reasons_words.join("; ")}`,
        })),
      )}
      {group(
        "Concerns to close",
        concerns.map((c) => ({
          id: c.id,
          ref: c.person.person_ref,
          name: c.person.display_name,
          what: `${c.raised_by.display_name}: ${c.concern}`,
        })),
      )}
      {group(
        "Flags to close",
        flags.map((f) => ({
          id: f.id,
          ref: f.person.person_ref,
          name: f.person.display_name,
          what: `${f.kind_words}: ${f.words}`,
        })),
      )}
    </section>
  );
}

/** The CPO's reports (the matrix's 7 and 9): counts, never a rating. */
function GuardrailReportPanel({ report }: { report: GuardrailReport }) {
  return (
    <section
      aria-labelledby="report-heading"
      className={cn(PANEL, "gap-4")}
      data-testid="guardrail-report"
    >
      <h2 id="report-heading" className="title-section">
        Flags closed and DIST changes
      </h2>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Who closed flags</h3>
        {report.closers.length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {report.closers.map((c) => (
              <li key={c.person.person_ref} className="flex flex-wrap gap-x-2">
                <span dir="auto">{c.person.display_name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {c.acted_on} acted on, {c.dismissed} dismissed (
                  {c.dismissed_percent}% dismissed)
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">No flag closed yet.</p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">DIST changes by unit</h3>
        {!report.locked ? (
          <p className="text-muted-foreground text-sm">
            Shown once the year is locked.
          </p>
        ) : report.dist_by_unit.length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {report.dist_by_unit.map((u) => (
              <li key={u.unit_ref} className="flex flex-wrap gap-x-2">
                <span dir="auto">{u.unit_name ?? u.unit_ref}</span>
                <span className="text-muted-foreground tabular-nums">
                  {u.dist} of {u.changes} changes after the proposal
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            No change after a proposal.
          </p>
        )}
      </div>
    </section>
  );
}

/** The HRBP's concern: where it waits, who closed it and how (8d). */
function ConcernItem({ year, concern }: { year: number; concern: Concern }) {
  return (
    <li
      className={cn(
        "flex flex-col gap-1 border-l-2 pl-3",
        concern.closed_at ? "border-border" : "border-warning",
      )}
    >
      <span className="break-words whitespace-pre-line" dir="auto">
        {concern.concern}
      </span>
      <span className="text-muted-foreground text-xs">
        <span dir="auto">{concern.raised_by.display_name}</span>,{" "}
        <span className="tabular-nums">
          {formatDateTime(concern.raised_at)}
        </span>
        {" · "}
        {concernText(concern)}
      </span>
      {concern.close_note ? (
        <span className="break-words whitespace-pre-line" dir="auto">
          {concern.close_note}
        </span>
      ) : null}
      {concern.may_close ? (
        <div className="mt-2">
          <CloseConcernForm year={year} concernId={concern.id} />
        </div>
      ) : null}
    </li>
  );
}

const SEGMENTS = ["EE", "ME", "NI", "U", "none", "all"] as const;

/** The calibration room (plan R3-2B): the API decides the groups the person
 * calibrates, the distribution and who is listed; each look is logged. */
async function CalibrationTab({
  year,
  group,
  department,
  rating,
}: {
  year: number;
  group: string;
  department: string;
  rating: string;
}) {
  const api = await apiClient();
  const segment = SEGMENTS.find((s) => s === rating);
  const query = {
    group: group || undefined,
    department: department || undefined,
  };
  const [{ data: room }, { data: skew }] = await Promise.all([
    api.GET("/api/v1/ratings/{plan_year}/calibration", {
      params: {
        path: { plan_year: year },
        query: { ...query, rating: segment },
      },
    }),
    // Beside the room, never inside it (plan R3-2C): the room works the
    // same with the Calibration Agent off.
    api.GET("/api/v1/ratings/{plan_year}/calibration/skew", {
      params: { path: { plan_year: year }, query },
    }),
  ]);
  if (!room)
    return <LoadError title="The calibration room could not be loaded" />;
  return (
    <div className="flex flex-col gap-6">
      <CalibrationRoom
        key={`${room.group}|${room.department ?? ""}`}
        room={room}
      />
      {skew ? <SkewPanel skew={skew} /> : null}
    </div>
  );
}

/** One of the CPO's proposed changes, with what the reader may do (A-314). */
function AdjustmentItem({
  year,
  adjustment: a,
}: {
  year: number;
  adjustment: Adjustment;
}) {
  const can = (action: string) => a.allowed_actions.includes(action);
  return (
    <li
      className="border-border flex flex-col gap-2 border-l-2 pl-3 text-sm"
      data-testid="rating-adjustment"
    >
      <span>
        <span className="font-semibold">
          {a.from_code ? `${a.from_code} to ${a.code}` : a.code}
        </span>
        <span className="text-muted-foreground">
          {" "}
          · {a.status_words} · {a.reason_code_words}
        </span>
      </span>
      <span className="text-muted-foreground text-xs">
        <span dir="auto">{a.proposed_by.display_name}</span>,{" "}
        <span className="tabular-nums">{formatDateTime(a.proposed_at)}</span>
      </span>
      <span className="break-words whitespace-pre-line" dir="auto">
        {a.comment}
      </span>
      {a.unit_cxo_comment && a.unit_cxo ? (
        <span className="break-words whitespace-pre-line" dir="auto">
          {a.unit_cxo.display_name}: {a.unit_cxo_comment}
        </span>
      ) : null}
      {a.ruling_comment && a.ruled_by ? (
        <span className="break-words whitespace-pre-line" dir="auto">
          {a.ruled_by.display_name}: {a.ruling_comment}
        </span>
      ) : null}
      {can("agree") ? (
        <ChangeAnswerForm year={year} adjustmentId={a.id} />
      ) : null}
      {can("uphold") ? <RulingForm year={year} adjustmentId={a.id} /> : null}
      {can("withdraw") ? (
        <WithdrawChangeButton year={year} adjustmentId={a.id} />
      ) : null}
    </li>
  );
}

async function CycleTab({ year }: { year: number }) {
  const api = await apiClient();
  const path = { params: { path: { plan_year: year } } };
  const [{ data: cycle }, { data: waiting }, { data: report }] =
    await Promise.all([
      api.GET("/api/v1/ratings/{plan_year}/cycle", path),
      // What keeps a stage from closing, for the caller (plan R3-2D slice 2).
      api.GET("/api/v1/ratings/{plan_year}/guardrails/waiting", path),
      // The CPO's reports; anyone else gets none.
      api.GET("/api/v1/ratings/{plan_year}/guardrails/report", path),
    ]);
  if (!cycle) return <LoadError title="The cycle could not be loaded" />;
  const lastElt = cycle.elt_marks[0];
  return (
    <div className="flex flex-col gap-8">
      {waiting ? (
        <GuardrailsWaitingPanel year={year} waiting={waiting} />
      ) : null}
      {cycle.time_boxes.length ? (
        <section
          aria-labelledby="time-boxes-heading"
          className={cn(PANEL, "gap-3")}
          data-testid="time-boxes"
        >
          <div>
            <h2 id="time-boxes-heading" className="title-section">
              Time-boxes
            </h2>
            <p className="text-muted-foreground text-sm">
              Each stage has its working days. Past them the owner is told, and
              two working days later the next level and the CPO. Nothing is
              blocked.
            </p>
          </div>
          <TimeBoxesTable year={year} rows={cycle.time_boxes} />
        </section>
      ) : null}
      {cycle.departments.map((department) => (
        <section
          key={department.head.person_ref}
          aria-labelledby="department-heading"
          className={cn(PANEL, "gap-3")}
          data-testid="cycle-department"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="department-heading" className="title-section">
              Your department
            </h2>
            <p className="text-muted-foreground text-xs">
              {department.last_marked_at ? (
                <>
                  Approved{" "}
                  <span className="tabular-nums">
                    {formatDateTime(department.last_marked_at)}
                  </span>
                </>
              ) : (
                "Not approved yet"
              )}
            </p>
          </div>
          <p className="text-sm tabular-nums">
            {departmentStepText(department)}
          </p>
          {department.consultations_waiting ? (
            <p className="text-muted-foreground text-sm">
              {department.consultations_waiting === 1
                ? "One of your changes waits for the manager's answer."
                : `${department.consultations_waiting} of your changes wait for the manager's answer.`}
            </p>
          ) : null}
          {department.can_mark ? (
            <CycleStep
              step="department"
              year={year}
              label="Approve the department"
              confirmText="Every rating in your department waiting for you moves to division calibration, where the unit's CXO takes it from here."
              confirmLabel="Approve"
            />
          ) : null}
        </section>
      ))}
      <section aria-labelledby="units-heading" className="flex flex-col gap-3">
        <h2 id="units-heading" className="title-section">
          Units
        </h2>
        {cycle.units.length === 0 ? (
          <EmptyState title="No units to show" scene="inbox">
            Nobody you may see is rated this year.
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-3">
            {cycle.units.map((unit) => (
              <li
                key={unit.unit_ref}
                className={cn(PANEL, "gap-3")}
                data-testid="cycle-unit"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-medium break-words" dir="auto">
                    {unit.unit_name ?? unit.unit_ref}
                  </h3>
                  <p className="text-muted-foreground text-xs">
                    {unit.last_marked_at && unit.last_marked_by ? (
                      <>
                        Approved by{" "}
                        <span dir="auto">
                          {unit.last_marked_by.display_name}
                        </span>
                        ,{" "}
                        <span className="tabular-nums">
                          {formatDateTime(unit.last_marked_at)}
                        </span>
                      </>
                    ) : (
                      "Not approved yet"
                    )}
                  </p>
                </div>
                <p className="text-sm tabular-nums">{unitStepText(unit)}</p>
                {unit.can_mark ? (
                  <CycleStep
                    step="unit"
                    year={year}
                    unitRef={unit.unit_ref}
                    label="Approve the division"
                    confirmText={`Every rating in ${unit.unit_name ?? unit.unit_ref} waiting for you moves to the leadership table, where the Group CEO changes and signs off.`}
                    confirmLabel="Approve"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {cycle.totals.length ? (
        <section
          aria-labelledby="totals-heading"
          className="flex flex-col gap-3"
        >
          <h2 id="totals-heading" className="title-section">
            Counts by rating
          </h2>
          <RatingTotalsTable year={year} rows={cycle.totals} />
        </section>
      ) : null}

      <section aria-labelledby="year-heading" className={PANEL}>
        <h2 id="year-heading" className="title-section">
          Leadership table and lock
        </h2>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <Fact label="The Group CEO's sign-off">
            {lastElt ? (
              <>
                {peopleText(lastElt.people)} by{" "}
                <span dir="auto">{lastElt.marked_by.display_name}</span>,{" "}
                <span className="tabular-nums">
                  {formatDateTime(lastElt.marked_at)}
                </span>
              </>
            ) : (
              "Not marked yet"
            )}
          </Fact>
          <Fact label="Lock">
            <span data-testid="cycle-locked">
              {cycle.locked ? (
                <>
                  Locked: {peopleText(cycle.locked.people)} by{" "}
                  <span dir="auto">{cycle.locked.marked_by.display_name}</span>,{" "}
                  <span className="tabular-nums">
                    {formatDateTime(cycle.locked.marked_at)}
                  </span>
                </>
              ) : (
                "Not locked"
              )}
            </span>
          </Fact>
        </dl>
        {!cycle.locked && cycle.elt_waiting ? (
          <p className="text-muted-foreground text-sm">
            The leadership table waits for {peopleText(cycle.elt_waiting)} not
            yet past division calibration.
          </p>
        ) : null}
        {!cycle.locked && cycle.adjustments_waiting ? (
          <p className="text-muted-foreground text-sm">
            The sign-off waits for{" "}
            {cycle.adjustments_waiting === 1
              ? "one proposed change"
              : `${cycle.adjustments_waiting} proposed changes`}{" "}
            to be answered.
          </p>
        ) : null}
        {!cycle.locked && lastElt && cycle.lock_waiting ? (
          <p className="text-muted-foreground text-sm">
            The lock waits for {peopleText(cycle.lock_waiting)} not yet signed
            off.
          </p>
        ) : null}
        {cycle.can_mark_elt ? (
          <CycleStep
            step="elt"
            year={year}
            label="Sign off the ratings"
            confirmText="Every rating at the leadership table is signed off. The CPO then locks the year; nobody changes a rating after the sign-off."
            confirmLabel="Sign off"
          />
        ) : null}
        {cycle.can_lock ? (
          <CycleStep
            step="lock"
            year={year}
            label={`Lock the ${year} ratings`}
            confirmText={`Locking freezes every ${year} rating and its what score. After it, a rating changes only through a dispute. There is no unlock. People see their rating from the release date.`}
            confirmLabel={`Lock ${year}`}
          />
        ) : null}
      </section>
      {report ? <GuardrailReportPanel report={report} /> : null}
    </div>
  );
}

async function DisputesTab({ year }: { year: number }) {
  const api = await apiClient();
  const { data } = await api.GET("/api/v1/ratings/{plan_year}/disputes", {
    params: { path: { plan_year: year } },
  });
  if (!data) return <LoadError title="The disputes could not be loaded" />;
  const summary = data.summary ? (
    <section
      aria-labelledby="dispute-summary-heading"
      className={cn(PANEL, "gap-3")}
      data-testid="dispute-summary"
    >
      <h2 id="dispute-summary-heading" className="title-section">
        {year} disputes in total
      </h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
        {disputeSummaryRows(data.summary).map((row) => (
          <div key={row.label}>
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  ) : null;
  if (data.disputes.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        {summary}
        {data.summary ? null : (
          <EmptyState title="No disputes" scene="check">
            A person may dispute their rating within a set number of working
            days of its release.
          </EmptyState>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {summary}
      <DisputesTable year={year} rows={data.disputes} />
    </div>
  );
}

/** The four-fifths test (plan R3-2C, A-253; plan R3-2D slice 3, A-320):
 * counts by group, never a name. The People Committee, the CPO, the Group
 * CEO and Rewards read the reports; Rewards and the CPO run them; the CPO's
 * lock runs it on the locked ratings. The test as the ratings stand is shown
 * live to the CPO and the Group CEO (everyone), a unit CXO and an HRBP (their
 * units), and never kept. */
async function FairnessTab({ year, unit }: { year: number; unit: string }) {
  const api = await apiClient();
  const path = { plan_year: year };
  const [{ data }, { data: live }] = await Promise.all([
    api.GET("/api/v1/ratings/{plan_year}/fairness", { params: { path } }),
    api.GET("/api/v1/ratings/{plan_year}/fairness/live", {
      params: { path, query: unit ? { unit } : {} },
    }),
  ]);
  if (!data && !live) {
    return <LoadError title="The fairness test could not be loaded" />;
  }
  const [latest, ...earlier] = data?.reports ?? [];
  return (
    <div className="flex flex-col gap-6">
      {live ? (
        <section aria-labelledby="fairness-live-heading" className={PANEL}>
          <div>
            <h2 id="fairness-live-heading" className="title-section">
              As the ratings stand
            </h2>
            <p className="text-muted-foreground text-sm">
              A warning while units and the leadership table calibrate: a reason
              to look closer, never proof.
            </p>
          </div>
          <FairnessLiveView live={live} year={year} />
        </section>
      ) : null}
      {data ? (
        <section aria-labelledby="fairness-heading" className={PANEL}>
          <div>
            <h2 id="fairness-heading" className="title-section">
              Fairness test
            </h2>
            <p className="text-muted-foreground text-sm">
              The four-fifths rule on the rate of EE ratings, and the NI and U
              rate against the lowest group, by gender, age band, entity,
              location, grade, length of service, division and manager. It runs
              when the CPO locks the year, and on the increases (at or above the
              median, by the first four) when the CPO signs off the pay review.
            </p>
          </div>
          {data.can_run ? (
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <FairnessRun year={year} locked={data.locked} />
              {data.pay_review_open ? (
                <FairnessRun year={year} locked={false} kind="increments" />
              ) : null}
            </div>
          ) : null}
          {latest ? (
            <FairnessReportView report={latest} />
          ) : (
            <p role="status" className="text-muted-foreground text-sm">
              Not run for {year} yet.
            </p>
          )}
        </section>
      ) : null}
      {earlier.length ? (
        <details className={PANEL}>
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm font-medium">
            Earlier runs ({earlier.length})
          </summary>
          <div className="mt-4 flex flex-col gap-8">
            {earlier.map((report) => (
              <FairnessReportView key={report.id} report={report} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
